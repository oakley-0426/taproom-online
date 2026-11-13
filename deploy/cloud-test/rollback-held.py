#!/usr/bin/python3
"""Undo only this held framework installation; never read or remove provider sources."""
import hashlib,json,os,pathlib,pwd,subprocess,sys

ROOT=pathlib.Path('/usr/local/lib/taproom-test-framework')
FILES={'/etc/systemd/system/taproom-test.service.d/20-full-services.conf','/etc/taproom-test/service-selection.example.json',str(ROOT/'nginx-ready.conf'),str(ROOT/'nginx-validation.conf'),str(ROOT/'framework-status.py'),str(ROOT/'rollback-held.py')}
ORIGINALS={'/etc/systemd/system/taproom-test.service','/etc/nginx/sites-available/taproom-test-private'}

def rollback():
    if sys.argv[1:]!=['--held-only'] or os.getuid()!=0:
        raise RuntimeError('Run as root with --held-only')
    p=ROOT/'installation.json';st=p.lstat()
    if not p.is_file() or p.is_symlink() or st.st_uid!=0 or st.st_mode&0o022:
        raise RuntimeError('Unsafe ownership record')
    r=json.loads(p.read_text())
    if r.get('schema')!='taproom-held-framework-v1' or {x['path'] for x in r['files']}!=FILES or {x['path'] for x in r['protectedOriginals']}!=ORIGINALS:
        raise RuntimeError('Unknown framework record')
    for name in ['/etc/taproom-test/release-ready','/etc/taproom-test/service-selection.json','/opt/taproom-test/current']:
        f=pathlib.Path(name)
        if f.exists() or f.is_symlink():raise RuntimeError('Framework has advanced beyond held phase')
    for name in ['taproom-test','taproom']:
        if subprocess.check_output(['systemctl','show',name,'-p','ActiveState','--value'],text=True).strip()!='inactive':
            raise RuntimeError('An application is active; held rollback refused')
    for item in r['files']+r['protectedOriginals']:
        f=pathlib.Path(item['path']);st=f.lstat()
        if not f.is_file() or f.is_symlink() or st.st_uid!=0 or hashlib.sha256(f.read_bytes()).hexdigest()!=item['sha256']:
            raise RuntimeError('A managed file changed; preserve it for review')
    for item in r['files']:pathlib.Path(item['path']).unlink()
    d=pathlib.Path('/etc/taproom-test/services')
    if d.is_dir() and not d.is_symlink() and d.stat().st_uid==pwd.getpwnam('taproom-test').pw_uid and not any(d.iterdir()):d.rmdir()
    r['rolledBack']=True;p.write_text(json.dumps(r,indent=2)+'\n')
    subprocess.run(['systemctl','daemon-reload'],check=True)
    subprocess.run(['nginx','-t'],check=True)
    print('Held framework removed; test/production applications, proxies, databases and credential sources were not started or changed.')

if __name__=='__main__':
    try:rollback()
    except Exception:
        print('Held framework rollback refused; preserve files and inspect the installation record. No credentials were read.',file=sys.stderr)
        sys.exit(1)
