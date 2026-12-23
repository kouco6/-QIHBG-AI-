"""Browser OAuth for the configured DingTalk organization; no independent accounts."""
import json
import os
import secrets
import threading
import time
from dataclasses import dataclass, field
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

PREFIX = '/api/auth/dingtalk'
STATE_COOKIE = 'bg_dingtalk_state'
STATE_AGE = 300
ERRORS = {
    'disabled': '钉钉登录尚未配置。',
    'state': '钉钉登录已过期或校验失败，请重新扫码。',
    'cancelled': '已取消钉钉授权，可重新登录。',
    'provider': '钉钉授权暂不可用，请重试或联系管理员检查应用权限。',
    'organization': '请使用本企业的钉钉账号登录。',
    'account': '平台账号已停用或需要先完成密码修改，请联系管理员。',
    'busy': '登录请求较多，请稍后重试。',
    'storage': '平台账号存储暂不可用，请稍后重新登录。',
}


class DingTalkError(Exception):
    def __init__(self, code, *, retryable=False):
        self.code = code
        self.retryable = retryable
        super().__init__(ERRORS[code])


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


@dataclass(frozen=True)
class Config:
    corp_id: str
    client_id: str
    client_secret: str = field(repr=False)
    redirect_uri: str
    default_tag: str = '企划'

    @classmethod
    def load(cls, data, port):
        path = data / 'dingtalk.local.json'
        try:
            private = json.loads(path.read_text()) if path.is_file() else {}
            if not isinstance(private, dict):
                raise ValueError()
            keys = ('CORP_ID', 'CLIENT_ID', 'CLIENT_SECRET', 'REDIRECT_URI', 'DEFAULT_TAG')
            values = {key: os.environ.get('DINGTALK_' + key, private.get('DINGTALK_' + key, '')) for key in keys}
            if not any(values[key] for key in keys[:3]):
                return None
            if any(not isinstance(value, str) for value in values.values()):
                raise ValueError()
            if not all(values[key].strip() for key in keys[:3]):
                raise ValueError()
            redirect = values['REDIRECT_URI'] or f'http://127.0.0.1:{port}{PREFIX}/callback'
            parsed = urlsplit(redirect)
            if (parsed.scheme != 'http' or parsed.hostname not in {'127.0.0.1', 'localhost'}
                    or parsed.port != port or parsed.path != PREFIX + '/callback'
                    or parsed.query or parsed.fragment or parsed.username or parsed.password):
                raise ValueError()
            tag = values['DEFAULT_TAG'] or '企划'
            if tag not in {'企划', '产品', 'UI', '体验'}:
                raise ValueError()
            return cls(values['CORP_ID'], values['CLIENT_ID'], values['CLIENT_SECRET'], redirect, tag)
        except (OSError, ValueError, TypeError):
            raise ValueError('钉钉私有配置无效，请检查企业、应用凭据、岗位标签和本机回调地址。') from None


class DingTalk:
    def __init__(self, config, clock=time.time):
        self.config = config
        self.clock = clock
        self.pending = {}
        self.lock = threading.Lock()
        from dingtalk_directory import Directory
        self.directory = Directory(self)

    def begin(self, remember=False):
        if not self.config:
            raise DingTalkError('disabled')
        now = self.clock()
        with self.lock:
            self.pending = {k: v for k, v in self.pending.items() if v[0] > now}
            if len(self.pending) >= 1024:
                raise DingTalkError('busy')
            state, browser = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
            self.pending[state] = (now + STATE_AGE, browser, remember)
        query = urlencode({'client_id': self.config.client_id, 'redirect_uri': self.config.redirect_uri,
                           'response_type': 'code', 'scope': 'openid corpid',
                           'corpId': self.config.corp_id, 'state': state, 'prompt': 'consent'})
        return 'https://login.dingtalk.com/oauth2/auth?' + query, browser

    def consume(self, state, browser):
        if not self.config:
            raise DingTalkError('disabled')
        if not isinstance(state, str) or not isinstance(browser, str) or len(state) > 128 or len(browser) > 128:
            raise DingTalkError('state')
        with self.lock:
            entry = self.pending.get(state)
            if not entry or entry[0] <= self.clock() or not secrets.compare_digest(entry[1], browser):
                raise DingTalkError('state')
            del self.pending[state]
        return entry[2]

    @staticmethod
    def request_json(url, payload=None, token=None):
        headers = {'Accept': 'application/json'}
        if payload is not None:
            headers['Content-Type'] = 'application/json'
        if token:
            headers['x-acs-dingtalk-access-token'] = token
        request = Request(url, data=json.dumps(payload).encode() if payload is not None else None, headers=headers)
        try:
            with build_opener(NoRedirect()).open(request, timeout=8) as response:
                raw = response.read(131073)
                if len(raw) > 131072:
                    raise ValueError()
                value = json.loads(raw)
                if not isinstance(value, dict):
                    raise ValueError()
                return value
        except HTTPError as error:
            raise DingTalkError('provider', retryable=error.code in (429, 500, 502, 503, 504)) from None
        except (URLError, OSError):
            raise DingTalkError('provider', retryable=True) from None
        except ValueError:
            # Provider bodies and exceptions can contain tokens or personal data.
            raise DingTalkError('provider') from None

    def profile(self, code):
        if not self.config:
            raise DingTalkError('disabled')
        if not isinstance(code, str) or not 1 <= len(code) <= 4096:
            raise DingTalkError('provider')
        tokens = self.request_json('https://api.dingtalk.com/v1.0/oauth2/userAccessToken', {
            'clientId': self.config.client_id, 'clientSecret': self.config.client_secret,
            'code': code, 'grantType': 'authorization_code'})
        if tokens.get('corpId') != self.config.corp_id:
            raise DingTalkError('organization')
        token = tokens.get('accessToken')
        if not isinstance(token, str) or not 1 <= len(token) <= 8192:
            raise DingTalkError('provider')
        profile = self.request_json('https://api.dingtalk.com/v1.0/contact/users/me', token=token)
        subject, name = profile.get('unionId'), profile.get('nick')
        if not isinstance(subject, str) or not 1 <= len(subject) <= 256:
            raise DingTalkError('provider')
        name = name.strip()[:64] if isinstance(name, str) else ''
        return subject, name or '钉钉用户'
