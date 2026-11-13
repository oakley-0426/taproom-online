from pathlib import Path
from copy import deepcopy
import re
import unittest

namespace={"__name__":"cloud_framework_status_test_module"}
exec(compile((Path(__file__).parents[1]/"deploy/cloud-test/framework-status.py").read_text(),"framework-status.py","exec"),namespace)
validate=namespace["validate_record"]

def record():
    def item(path):return {"path":path,"mode":0o644,"sha256":"a"*64}
    return {"schema":"taproom-held-framework-v1","files":[item(p) for p in namespace["FILES"]],"protectedOriginals":[item(p) for p in namespace["ORIGINALS"]],"release":"/opt/taproom-test/releases/"+"b"*40,"productionTarget":"/opt/taproom/releases/"+"c"*40,"buildId":"synthetic-build"}

class Scope(unittest.TestCase):
    def test_expected_paths(self):self.assertEqual(validate(record())["buildId"],"synthetic-build")
    def test_provider_and_database_files_rejected_before_any_read(self):
        for path in ["/etc/taproom-test/app.env","/etc/taproom-test/services/model.conf","/etc/taproom/database-secrets.json"]:
            r=record();r["files"][0]["path"]=path
            with self.assertRaises(RuntimeError):validate(r)
    def test_duplicate_and_missing_paths(self):
        for duplicate in [True,False]:
            r=record()
            if duplicate:r["files"][0]=deepcopy(r["files"][1])
            else:r["files"].pop()
            with self.assertRaises(RuntimeError):validate(r)
    def test_arbitrary_release_paths(self):
        for path in ["/etc/taproom-test/services","/opt/taproom-test/releases/../services","/opt/taproom/releases/"+"b"*40]:
            r=record();r["release"]=path
            with self.assertRaises(RuntimeError):validate(r)
    def test_malformed_metadata(self):
        r=record();r["files"][0]["sha256"]="untrusted"
        with self.assertRaises(RuntimeError):validate(r)
        r=record();r["buildId"]="../../private"
        with self.assertRaises(RuntimeError):validate(r)


def nginx_locations(text):
    """Read balanced candidate location blocks without loading nginx or a server."""
    clean=re.sub(r"#.*", "", text)
    result={}
    for match in re.finditer(r"\blocation\s+([^{}]+)\{", clean):
        depth=1;end=match.end()
        while depth and end<len(clean):
            if clean[end]=="{":depth+=1
            elif clean[end]=="}":depth-=1
            end+=1
        if depth:raise ValueError("Unclosed candidate nginx location")
        result[" ".join(match.group(1).split())]=clean[match.end():end-1]
    return clean, result


class FontCacheScope(unittest.TestCase):
    def setUp(self):
        candidate=Path(__file__).parents[1]/"deploy/cloud-test/nginx-ready.conf"
        self.config,self.locations=nginx_locations(candidate.read_text())

    def test_only_bundled_font_prefix_gets_public_cache(self):
        self.assertEqual(set(self.locations),{"^~ /posters/fonts/","= /api/lifecycle","= /api/supplier/library/import","/"})
        font=self.locations["^~ /posters/fonts/"]
        self.assertIn("proxy_hide_header Cache-Control;",font)
        self.assertIn("add_header Cache-Control $taproom_test_font_cache_control always;",font)
        mapping=re.search(r'map\s+\$status\s+\$taproom_test_font_cache_control\s*\{([^{}]+)\}',self.config)
        self.assertIsNotNone(mapping)
        entries=dict(re.findall(r'(default|\d{3})\s+"([^"]+)"\s*;',mapping.group(1)))
        self.assertEqual(entries,{"default":"no-store","200":"public, max-age=3600","206":"public, max-age=3600","304":"public, max-age=3600"})
        for status in [401,403,404,429,500,502,503]:
            self.assertEqual(entries.get(str(status),entries["default"]),"no-store")
        # Location-level add_header overrides inheritance. Explicitly preserve
        # the test marker and give even proxy-generated font errors no-store.
        self.assertIn("add_header X-Taproom-Environment test always;",font)
        self.assertIn("proxy_pass http://127.0.0.1:3002;",font)

    def test_apis_keep_no_store_and_poster_upload_limit(self):
        server=self.config[:self.config.index("location")]
        self.assertIn("add_header Cache-Control no-store always;",server)
        for name in ["= /api/lifecycle","= /api/supplier/library/import","/"]:
            body=self.locations[name]
            self.assertNotIn("proxy_hide_header",body)
            self.assertNotIn("add_header",body)
            self.assertNotIn("$taproom_test_font_cache_control",body)
            self.assertIn("proxy_pass http://127.0.0.1:3002;",body)
        self.assertEqual(self.config.count("$taproom_test_font_cache_control"),2,"Map is referenced only by bundled font responses")
        self.assertIn("client_max_body_size 172m;",self.locations["= /api/lifecycle"])
        self.assertIn("client_max_body_size 68m;",self.locations["= /api/supplier/library/import"])

    def test_font_location_cannot_disable_permissions_or_expose_files(self):
        font=self.locations["^~ /posters/fonts/"]
        directives=[line.strip().split()[0] for line in font.splitlines() if line.strip()]
        self.assertEqual(directives,["proxy_hide_header","add_header","add_header","proxy_pass"])
        self.assertNotRegex(self.config,r"\b(?:alias|root|auth_basic\s+off|satisfy\s+any)\b")
        self.assertIn("listen 127.0.0.1:3082;",self.config)
        self.assertIn("proxy_set_header Host $http_host;",self.config)

if __name__=="__main__":unittest.main()
