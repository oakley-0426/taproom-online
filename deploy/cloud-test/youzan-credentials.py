#!/usr/bin/python3
"""Store the single test shop's credentials encrypted and expose them only in tmpfs."""
import fcntl
import grp
import json
import os
from pathlib import Path
import ssl
import sys
import tempfile
import urllib.request
from urllib.error import HTTPError, URLError
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

STORE = Path('/etc/taproom-test/youzan-encrypted')
RUNTIME = Path('/run/taproom-youzan-test')
SHOP = '45713492'

def atomic(path, data, group=0, mode=0o600):
    fd, tmp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as out:
            out.write(data)
            os.fchown(out.fileno(), 0, group)
            os.fchmod(out.fileno(), mode)
            out.flush()
            os.fsync(out.fileno())
        os.replace(tmp, path)
        dfd = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(dfd)
        finally:
            os.close(dfd)
    finally:
        Path(tmp).unlink(missing_ok=True)

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError('有赞鉴权返回了意外重定向，现有配置已保留。')

def verify(config):
    params = dict(config, authorize_type='silent', refresh=False)
    req = urllib.request.Request('https://open.youzanyun.com/auth/token', data=json.dumps(params).encode(),
                                 headers={'Content-Type':'application/json'}, method='POST')
    opener = urllib.request.build_opener(NoRedirect, urllib.request.HTTPSHandler(context=ssl.create_default_context()))
    try:
        with opener.open(req, timeout=15) as res:
            result = json.load(res)
    except (HTTPError, URLError, TimeoutError):
        raise ValueError('测试服务器无法完成有赞鉴权，请检查网络或有赞侧 IP 白名单。') from None
    data = result.get('data') or {}
    if result.get('success') is not True or result.get('code') != 200:
        code = result.get('code')
        safe = str(code) if isinstance(code,int) else '未知'
        raise ValueError('有赞拒绝鉴权（错误码 '+safe+'），请核对应用凭据及正式店铺授权。')
    if str(data.get('authority_id')) != SHOP or not data.get('access_token'):
        raise ValueError('有赞返回的授权店铺与顽啤猴精酿不符，现有配置已保留。')

def main():
    if os.getuid() != 0 or sys.argv[1:] not in (['set'], ['load']):
        raise ValueError('请使用配置入口。')
    os.umask(0o077)
    STORE.mkdir(mode=0o700, exist_ok=True)
    with (STORE/'lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        bundle = STORE/'credentials.enc'
        keyfile = STORE/'key'
        if sys.argv[1] == 'load' and not bundle.exists():
            return
        if sys.argv[1] == 'set':
            config = json.loads(sys.stdin.buffer.read(4097))
            if (set(config) != {'client_id','client_secret','grant_id'} or config['grant_id'] != SHOP or
                any(not isinstance(v,str) or not 1 <= len(v) <= 256 or any(c.isspace() for c in v) for v in config.values())):
                raise ValueError('凭据格式不正确。')
            verify(config)
            if not keyfile.exists() and not bundle.exists():
                atomic(keyfile, AESGCM.generate_key(bit_length=256))
            clear = json.dumps(config).encode()
            nonce = os.urandom(12)
            encrypted = AESGCM(keyfile.read_bytes()).encrypt(nonce, clear, SHOP.encode())
            atomic(bundle, nonce+encrypted)
        blob = bundle.read_bytes()
        clear = AESGCM(keyfile.read_bytes()).decrypt(blob[:12], blob[12:], SHOP.encode())
        group = grp.getgrnam('taproom-test').gr_gid
        RUNTIME.mkdir(mode=0o750, exist_ok=True)
        os.chown(RUNTIME, 0, group)
        os.chmod(RUNTIME, 0o750)
        atomic(RUNTIME/'youzan.json', clear, group, 0o640)
        print('顽啤猴精酿的测试站凭据配置已生效。')
if __name__ == '__main__':
    try:
        main()
    except ValueError as exc:
        print(str(exc) if type(exc) is ValueError else '配置格式或服务响应不正确。', file=sys.stderr)
        sys.exit(1)
    except Exception:
        print('配置未能完成，请重试或检查测试站凭据服务。', file=sys.stderr)
        sys.exit(1)
