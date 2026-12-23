"""Isolated browser fixture with synthetic provider responses; no outbound API calls."""
import json
from pathlib import Path
import signal
import sys
import tempfile
import threading
from html import escape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))
from dingtalk import Config, DingTalk, DingTalkError, PREFIX
from http_server import Server
from identity import Identity


class SyntheticDingTalk(DingTalk):
    def begin(self, remember=False):
        url, cookie = super().begin(remember)
        parsed = urlsplit(url)
        return self.provider_origin + parsed.path + '?' + parsed.query, cookie

    def request_json(self, url, payload=None, token=None):
        if url.endswith('/accessToken'):
            raise DingTalkError('provider')
        if payload is not None:
            return {'corpId': 'foreign-corp' if payload['code'] == 'foreign-code' else 'corp-test',
                    'accessToken': 'synthetic-user-token'}
        return {'unionId': 'synthetic-browser-user', 'nick': '隔离钉钉人员'}


class SyntheticProvider(BaseHTTPRequestHandler):
    def do_GET(self):
        query = parse_qs(urlsplit(self.path).query)
        if 'redirect_uri' not in query or 'state' not in query:
            self.send_response(404)
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        callback = query['redirect_uri'][0] + '?' + urlencode({
            'state': query['state'][0], 'authCode': 'synthetic-code'})
        body = ('<a id="continue" href="' + escape(callback, quote=True) + '">继续隔离授权</a>').encode()
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


def stop(*_):
    raise KeyboardInterrupt


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='v2-dingtalk-browser-') as tmp:
        data = Path(tmp)
        identity = Identity(data / 'identity.sqlite3')
        salt = '00' * 16
        identity.bootstrap('fixture-admin', '隔离管理员', salt,
                           identity.password_hash('fixture-old-password', salt), 'fixture-admin')
        token, _ = identity.login('fixture-admin', 'fixture-old-password', False)
        identity.change_password(token, 'fixture-old-password', 'fixture-new-password')
        settings = SimpleNamespace(port=0, data=data, provision_account=lambda login, name, old: old or 'v2-' + login)
        with Server(settings, identity, None) as server:
            url = f'http://127.0.0.1:{server.server_port}'
            server.dingtalk = SyntheticDingTalk(Config('corp-test', 'client-test', 'synthetic-secret', url + PREFIX + '/callback'))
            server.dingtalk.directory.personal = lambda subject, **options: {'subject': subject, 'userid': 'browser-user',
                'name': '隔离钉钉人员', 'avatar': '', 'title': '', 'departments': [], 'department_ids': []}
            with ThreadingHTTPServer(('127.0.0.1', 0), SyntheticProvider) as provider:
                provider.daemon_threads = True
                server.dingtalk.provider_origin = f'http://localhost:{provider.server_port}'
                worker = threading.Thread(target=provider.serve_forever, daemon=True)
                worker.start()
                print(json.dumps({'url': url, 'provider': server.dingtalk.provider_origin, 'data': tmp}), flush=True)
                for name in ['SIGINT', 'SIGTERM']:
                    signal.signal(getattr(signal, name), stop)
                try:
                    server.serve_forever()
                except KeyboardInterrupt:
                    pass
                finally:
                    provider.shutdown()
                    worker.join()
