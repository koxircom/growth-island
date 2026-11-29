"""Parent-home-access bridge service for router TV control, Synology MediaServer, and NAS TV firewall."""
import fcntl
import hashlib
import hmac
import json
import os
import socket
import socketserver
import stat
import subprocess
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler

ROUTER = 'admin@192.168.50.1'
SSH = '/usr/bin/ssh'
SYNOPKG = '/usr/syno/bin/synopkg'
SYNOSYSTEMCTL = '/usr/syno/bin/synosystemctl'
IPTABLES = '/sbin/iptables'
DEFAULT_TV_GUARD_URL = 'http://127.0.0.1:8880'
DEFAULT_TV_GUARD_KEY = '/usr/local/video-time-guard/bridge-state/hmac.key'
DLNA_PORTS = (('192.168.50.75', 50001), ('127.0.0.1', 50001))


def run(argv, timeout):
    try:
        result = subprocess.run(argv, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=timeout, check=False)
        return result.returncode, result.stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return None, ''


def probe_dlna_port(targets=DLNA_PORTS, timeout=1.5):
    for host, port in targets:
        try:
            with socket.create_connection((host, port), timeout=timeout):
                return True
        except OSError:
            continue
    return False


class Router:
    def __init__(self, key, known_hosts, runner=run):
        if not (os.path.isabs(key) and os.path.isabs(known_hosts)):
            raise ValueError('absolute key and trust paths required')
        self.key, self.known_hosts, self.runner = key, known_hosts, runner

    def call(self, action):
        if action not in ('status', 'open', 'close'):
            raise ValueError('unsupported action')
        return self.runner([SSH, '-T', '-i', self.key, '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes',
                            '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=5',
                            '-o', 'ClearAllForwardings=yes', '-o', 'UserKnownHostsFile='+self.known_hosts,
                            ROUTER, action], 12)

    def read(self):
        code, output = self.call('status')
        if code != 0: return None
        return {'open': True, 'blocked': False}.get(output)

    def open(self):
        self.call('open')

    def close(self):
        self.call('close')


class Dlna:
    def __init__(self, runner=run, port_probe=probe_dlna_port):
        self.runner = runner
        self.port_probe = port_probe

    def read(self):
        _, output = self.runner([SYNOPKG, 'status', 'MediaServer'], 8)
        try: status = json.loads(output).get('status')
        except (ValueError, AttributeError): return None
        mapped = {'running': True, 'stopped': False, 'stop': False}.get(status)
        if mapped is False:
            return False if not self.port_probe() else None
        if mapped is True:
            _, unit_out = self.runner([SYNOSYSTEMCTL, 'get-active-status', 'pkg-MediaServer-synodms.service'], 5)
            if unit_out == 'active' and self.port_probe():
                return True
            return None
        return None

    def open(self):
        self.runner([SYNOPKG, 'start', 'MediaServer'], 25)
        deadline = time.monotonic() + 15.0
        while time.monotonic() < deadline:
            if self.read() is True:
                return
            time.sleep(0.5)

    def close(self):
        self.runner([SYNOPKG, 'stop', 'MediaServer'], 25)
        deadline = time.monotonic() + 10.0
        while time.monotonic() < deadline:
            if self.read() is False:
                return
            time.sleep(0.5)


class TvFirewall:
    def __init__(self, base_url=DEFAULT_TV_GUARD_URL, key_path=DEFAULT_TV_GUARD_KEY, runner=run):
        self.base_url = base_url.rstrip('/')
        self.key_path = key_path
        self.runner = runner

    def _key(self):
        with open(self.key_path, 'rb') as f:
            return f.read().strip()

    def _call(self, method, path, payload=None, timeout=8):
        key = self._key()
        body = b'' if payload is None else json.dumps(payload, separators=(',', ':')).encode('utf-8')
        ts = str(int(time.time()))
        digest = hashlib.sha256(body).hexdigest()
        canonical = f'{ts}\n{method}\n{path}\n{digest}'.encode('utf-8')
        sig = hmac.new(key, canonical, hashlib.sha256).hexdigest()
        headers = {'X-TV-Timestamp': ts, 'X-TV-Signature': sig}
        if payload is not None:
            headers['Content-Type'] = 'application/json'
        req = urllib.request.Request(self.base_url + path, data=(body if payload is not None else None), method=method, headers=headers)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            resp_sig = resp.headers.get('X-TV-Response-Signature', '')
            expected = hmac.new(key, f'{sig}\n{resp.status}\n{hashlib.sha256(raw).hexdigest()}'.encode('utf-8'), hashlib.sha256).hexdigest()
            if not resp_sig or not hmac.compare_digest(expected, resp_sig):
                raise RuntimeError('invalid_tv_guard_signature')
            return json.loads(raw.decode('utf-8'))

    def read_detail(self):
        try:
            st = self._call('GET', '/api/v1/status')
        except (OSError, ValueError, RuntimeError, urllib.error.URLError):
            return 'unknown', 'unknown'
        allowed = st.get('firewall_allowed')
        mode = st.get('firewall_mode')
        if allowed is False:
            return 'blocked', 'blocked'
        if allowed is True:
            code, rules = self.runner([IPTABLES, '-S', 'KIDS_VIDEO_CONTROL'], 5)
            if code != 0:
                code, rules = self.runner(['iptables', '-S', 'KIDS_VIDEO_CONTROL'], 5)
            if code == 0 and 'GROWTH_TV_ALLOW' in rules:
                norm_mode = mode if mode in ('parent_open', 'timed_session') else 'parent_open'
                return 'open', norm_mode
            return 'unknown', 'unknown'
        return 'unknown', 'unknown'

    def open(self):
        self._call('POST', '/api/v1/parent-open', {})
        deadline = time.monotonic() + 3.0
        while time.monotonic() < deadline:
            state, _ = self.read_detail()
            if state == 'open':
                return
            time.sleep(0.25)

    def close(self):
        self._call('POST', '/api/v1/parent-close', {})
        deadline = time.monotonic() + 3.0
        while time.monotonic() < deadline:
            state, _ = self.read_detail()
            if state == 'blocked':
                return
            time.sleep(0.25)


def combine_dlna(dlna_service, tv_firewall):
    if tv_firewall is None:
        return dlna_service
    if dlna_service == 'open' and tv_firewall == 'open':
        return 'open'
    if dlna_service == 'blocked' or tv_firewall == 'blocked':
        return 'blocked'
    return 'unknown'


def read_state(driver):
    try:
        current = driver.read()
        if current is True: return 'open'
        if current is False: return 'blocked'
        return 'unknown'
    except Exception:
        return 'unknown'


def ensure_open(driver):
    try:
        before = driver.read()
        if before is True: return 'open'
        if before is not False: return 'unknown'
        driver.open()
        return 'open' if driver.read() is True else 'unknown'
    except Exception:
        return 'unknown'


def ensure_closed(driver):
    try:
        before = driver.read()
        if before is False: return 'blocked'
        if before is not True: return 'unknown'
        driver.close()
        return 'blocked' if driver.read() is False else 'unknown'
    except Exception:
        return 'unknown'


def read_firewall_detail(tv_firewall):
    if tv_firewall is None:
        return None
    try:
        return tv_firewall.read_detail()
    except Exception:
        return ('unknown', 'unknown')


def ensure_firewall_open(tv_firewall):
    if tv_firewall is None:
        return None
    try:
        state, mode = tv_firewall.read_detail()
        if state == 'open':
            return (state, mode)
        if state != 'blocked':
            return ('unknown', 'unknown')
        tv_firewall.open()
        return tv_firewall.read_detail()
    except Exception:
        return ('unknown', 'unknown')


def ensure_firewall_closed(tv_firewall):
    if tv_firewall is None:
        return None
    try:
        state, mode = tv_firewall.read_detail()
        if state == 'blocked':
            return (state, mode)
        tv_firewall.close()
        return tv_firewall.read_detail()
    except Exception:
        return ('unknown', 'unknown')


def build_response(network, dlna_service, fw_detail, combine=True):
    if fw_detail is None:
        return {'network': network, 'dlna': dlna_service}
    fw_state, fw_mode = fw_detail
    combined = combine_dlna(dlna_service, fw_state) if combine else dlna_service
    return {
        'network': network,
        'dlna': combined,
        'dlna_service': dlna_service,
        'tv_firewall': fw_state,
        'tv_firewall_mode': fw_mode,
    }


def status_both(router, dlna, tv_firewall=None):
    with ThreadPoolExecutor(max_workers=3) as pool:
        network = pool.submit(read_state, router)
        media = pool.submit(read_state, dlna)
        fw = pool.submit(read_firewall_detail, tv_firewall) if tv_firewall is not None else None
        return build_response(network.result(), media.result(), fw.result() if fw else None, combine=True)


def open_both(router, dlna, tv_firewall=None, include_firewall=False):
    with ThreadPoolExecutor(max_workers=3) as pool:
        network = pool.submit(ensure_open, router)
        media = pool.submit(ensure_open, dlna)
        if tv_firewall is None:
            fw = None
        elif include_firewall:
            fw = pool.submit(ensure_firewall_open, tv_firewall)
        else:
            fw = pool.submit(read_firewall_detail, tv_firewall)
        return build_response(network.result(), media.result(), fw.result() if fw else None, combine=include_firewall)


def close_both(router, dlna, tv_firewall=None):
    with ThreadPoolExecutor(max_workers=3) as pool:
        network = pool.submit(ensure_closed, router)
        media = pool.submit(ensure_closed, dlna)
        fw = pool.submit(ensure_firewall_closed, tv_firewall) if tv_firewall is not None else None
        return build_response(network.result(), media.result(), fw.result() if fw else None, combine=True)


class UnixServer(socketserver.UnixStreamServer):
    allow_reuse_address = False
    def __init__(self, path, router, dlna, tv_firewall=None):
        self.router, self.dlna, self.tv_firewall = router, dlna, tv_firewall
        super().__init__(path, Handler)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def do_POST(self):
        try:
            length = int(self.headers.get('Content-Length', '-1'))
            if self.path not in ('/status', '/open', '/close', '/parent-open', '/parent-close') or length != 2 or self.rfile.read(length) != b'{}':
                self.send_error(400); return
            if self.path == '/status':
                result = status_both(self.server.router, self.server.dlna, self.server.tv_firewall)
            elif self.path == '/open':
                result = open_both(self.server.router, self.server.dlna, self.server.tv_firewall, include_firewall=False)
            elif self.path == '/parent-open':
                result = open_both(self.server.router, self.server.dlna, self.server.tv_firewall, include_firewall=True)
            else:
                result = close_both(self.server.router, self.server.dlna, self.server.tv_firewall)
            body = json.dumps(result, separators=(',', ':')).encode()
            self.send_response(200); self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
        except (OSError, ValueError):
            self.close_connection = True


def main():
    path = os.environ['HOME_ACCESS_SOCKET']
    key, known = os.environ['HOME_ROUTER_KEY'], os.environ['HOME_ROUTER_KNOWN_HOSTS']
    gid = int(os.environ['HOME_ACCESS_SOCKET_GID'])
    if os.geteuid() != 0 or gid <= 0: raise RuntimeError('unsafe service identity')
    if not os.path.isabs(path) or os.path.realpath(path) != path:
        raise RuntimeError('unsafe socket path')
    parent = os.lstat(os.path.dirname(path))
    if not stat.S_ISDIR(parent.st_mode) or parent.st_uid != 0 or parent.st_mode & 0o022:
        raise RuntimeError('unsafe socket directory')
    for filename, forbidden_mode in ((key, 0o077), (known, 0o022)):
        if not os.path.isabs(filename) or os.path.realpath(filename) != filename:
            raise RuntimeError('unsafe credential path')
        info = os.lstat(filename)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & forbidden_mode:
            raise RuntimeError('unsafe credential permissions')
    # The lock prevents overlapping service instances; only a root-owned stale
    # socket in this protected directory can be removed after an unclean exit.
    lockfd = os.open(path+'.lock', os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    fcntl.flock(lockfd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    if os.path.lexists(path):
        info = os.lstat(path)
        if not stat.S_ISSOCK(info.st_mode) or info.st_uid != 0:
            raise RuntimeError('unsafe stale socket')
        probe = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            probe.settimeout(1)
            if probe.connect_ex(path) == 0: raise RuntimeError('socket already active')
        finally: probe.close()
        os.unlink(path)
    tv_url = os.environ.get('HOME_TV_GUARD_URL', DEFAULT_TV_GUARD_URL)
    tv_key = os.environ.get('HOME_TV_GUARD_KEY', DEFAULT_TV_GUARD_KEY)
    tv_firewall = TvFirewall(tv_url, tv_key) if os.path.isfile(tv_key) else None
    router, dlna = Router(key, known), Dlna()
    with UnixServer(path, router, dlna, tv_firewall=tv_firewall) as server:
        os.chown(path, 0, gid); os.chmod(path, 0o660)
        original = os.lstat(path)
        try: server.serve_forever()
        finally:
            # Remove only the socket created by this process.
            try:
                info = os.lstat(path)
                if stat.S_ISSOCK(info.st_mode) and (info.st_dev, info.st_ino) == (original.st_dev, original.st_ino):
                    os.unlink(path)
            except FileNotFoundError:
                pass


if __name__ == '__main__': main()
