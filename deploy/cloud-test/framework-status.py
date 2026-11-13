#!/usr/bin/python3
"""Read-only held-framework check. Never open app.env or provider source files."""
import hashlib, json, os, pathlib, pwd, re, subprocess, sys, urllib.error, urllib.request

ROOT=pathlib.Path("/usr/local/lib/taproom-test-framework")
FILES={"/etc/systemd/system/taproom-test.service.d/20-full-services.conf","/etc/taproom-test/service-selection.example.json",str(ROOT/"nginx-ready.conf"),str(ROOT/"nginx-validation.conf"),str(ROOT/"framework-status.py"),str(ROOT/"rollback-held.py")}
ORIGINALS={"/etc/systemd/system/taproom-test.service","/etc/nginx/sites-available/taproom-test-private"}

def validate_record(record):
    if record.get("schema")!="taproom-held-framework-v1" or len(record.get("files",[]))!=len(FILES) or {x.get("path") for x in record["files"]}!=FILES or len(record.get("protectedOriginals",[]))!=len(ORIGINALS) or {x.get("path") for x in record["protectedOriginals"]}!=ORIGINALS:
        raise RuntimeError("Unknown framework paths")
    if not re.fullmatch(r"/opt/taproom-test/releases/[a-f0-9]{40}",record.get("release","")) or not re.fullmatch(r"[A-Za-z0-9_-]{1,200}",record.get("buildId","")) or not re.fullmatch(r"/opt/taproom/releases/[a-f0-9]{40}",record.get("productionTarget","")):
        raise RuntimeError("Invalid framework release identity")
    for item in record["files"]+record["protectedOriginals"]:
        if not re.fullmatch(r"[a-f0-9]{64}",item.get("sha256","")) or item.get("mode") not in [0o600,0o640,0o644,0o700,0o750,0o755]:
            raise RuntimeError("Invalid framework file identity")
    return record

def check():
    if sys.argv[1:] != ["--held-check"] or os.getuid() != 0:
        raise RuntimeError("Run as root with --held-check; no credentials are read")
    root=ROOT
    record_file=root/"installation.json";st=record_file.lstat()
    if not root.is_dir() or root.is_symlink() or root.stat().st_uid!=0 or root.stat().st_mode&0o022 or not record_file.is_file() or record_file.is_symlink() or st.st_uid!=0 or st.st_mode&0o022:
        raise RuntimeError("Unsafe framework ownership record")
    record=validate_record(json.loads(record_file.read_text()))
    checks={}
    for item in record["files"]+record["protectedOriginals"]:
        p=pathlib.Path(item["path"]);st=p.lstat()
        checks[item["path"]]=p.is_file() and not p.is_symlink() and st.st_uid==0 and (st.st_mode&0o777)==item["mode"] and hashlib.sha256(p.read_bytes()).hexdigest()==item["sha256"]
    d=pathlib.Path("/etc/taproom-test/services");st=d.lstat()
    checks["empty_restricted_sources"]=d.is_dir() and not d.is_symlink() and st.st_uid==pwd.getpwnam("taproom-test").pw_uid and (st.st_mode&0o777)==0o700 and not any(d.iterdir())
    for name in ["/etc/taproom-test/service-selection.json","/etc/taproom-test/release-ready","/opt/taproom-test/current"]:
        p=pathlib.Path(name);checks["absent:"+name]=not p.exists() and not p.is_symlink()
    for name in ["taproom-test","taproom"]:
        state=subprocess.check_output(["systemctl","show",name,"-p","ActiveState","--value"],text=True).strip()
        enabled=subprocess.check_output(["systemctl","show",name,"-p","UnitFileState","--value"],text=True).strip()
        checks[name+"_held"]=state=="inactive" and enabled=="disabled"
    release=pathlib.Path(record["release"])
    build_file=release/".next/BUILD_ID"
    safe_build=release.is_dir() and not release.is_symlink() and release.resolve()==release and (release/".next").is_dir() and not (release/".next").is_symlink() and build_file.is_file() and not build_file.is_symlink() and build_file.stat().st_size<=201
    checks["build_matches"]=safe_build and build_file.read_text().strip()==record["buildId"]
    checks["production_pointer_unchanged"]=str(pathlib.Path("/opt/taproom/current").resolve())==record["productionTarget"]
    listeners=subprocess.check_output(["ss","-H","-lnt"],text=True)
    checks["no_app_listener"]=not any(line.split()[3].rsplit(":",1)[-1] in ["3002","27103"] for line in listeners.splitlines())
    try:
        response=urllib.request.urlopen("http://127.0.0.1:3082/api/health",timeout=5)
    except urllib.error.HTTPError as e:
        response=e
    checks["test_private_hold"]=response.status==503 and response.headers.get("X-Taproom-Environment")=="test"
    print(json.dumps({"ok":all(checks.values()),"checks":checks,"applicationStarted":False,"credentialsRead":False,"providerVerified":False},ensure_ascii=False,indent=2))
    return 0 if all(checks.values()) else 1

if __name__=="__main__":
    try:
        sys.exit(check())
    except Exception:
        print("Held-framework check failed; inspect the fixed framework metadata. No credentials were read.",file=sys.stderr)
        sys.exit(1)
