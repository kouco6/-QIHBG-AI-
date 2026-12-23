"""Small public OAuth surface; all authorization still comes from Identity."""
from http.cookies import CookieError, SimpleCookie
import sqlite3
from time import perf_counter
from urllib.parse import parse_qs, urlsplit
from dingtalk import DingTalkError, ERRORS, PREFIX, STATE_COOKIE, STATE_AGE
from identity import REMEMBER_AGE


def state_cookie(value='', age=0):
    return ('Set-Cookie', f'{STATE_COOKIE}={value}; Path={PREFIX}; HttpOnly; SameSite=Lax; Max-Age={age}')


def handle(handler, parsed):
    service = handler.server.dingtalk
    if handler.command != 'GET':
        return handler._error(405, '钉钉登录仅支持 GET 请求。')
    if parsed.path == PREFIX + '/status':
        origin = urlsplit(service.config.redirect_uri) if service.config else None
        return handler._json(200, {'enabled': bool(service.config),
            'loginUrl': f'{origin.scheme}://{origin.netloc}{PREFIX}/login' if origin else '',
            'defaultTag': service.config.default_tag if service.config else ''})
    if parsed.path not in {PREFIX + '/login', PREFIX + '/callback'}:
        return handler._error(404, '钉钉登录入口不存在。')
    try:
        if not service.config:
            raise DingTalkError('disabled')
        if handler.headers.get('Host') != urlsplit(service.config.redirect_uri).netloc:
            return handler._error(403, '请从钉钉回调地址对应的平台入口登录。')
        query = parse_qs(parsed.query, keep_blank_values=True, max_num_fields=16)
        if any(len(values) != 1 for values in query.values()):
            raise DingTalkError('state')
        if parsed.path == PREFIX + '/login':
            site = handler.headers.get('Sec-Fetch-Site')
            origin = handler.headers.get('Origin')
            if site == 'cross-site' or (origin and origin != 'http://' + handler.headers.get('Host')):
                return handler._error(403, '请从平台登录页发起钉钉登录。')
            url, browser = service.begin(query.get('remember', ['0'])[0] == '1')
            return handler._headers(303, None, 0, (('Location', url), state_cookie(browser, STATE_AGE)))
        cookies = SimpleCookie()
        try:
            cookies.load(handler.headers.get('Cookie', ''))
        except CookieError:
            raise DingTalkError('state') from None
        browser = cookies[STATE_COOKIE].value if STATE_COOKIE in cookies else ''
        remember = service.consume(query.get('state', [''])[0], browser)
        if 'error' in query:
            raise DingTalkError('cancelled')
        started = perf_counter()
        subject, name = service.profile(query.get('authCode', [''])[0])
        authenticated = perf_counter()
        config = service.config
        identity = handler.server.identity
        with identity.db() as db:
            linked = identity.dingtalk_account(db, config.corp_id, config.client_id, subject)
            if not linked and identity.dingtalk_banned(db, config.corp_id, config.client_id, subject):
                raise DingTalkError('account')
        profile = None if linked else service.directory.personal(subject, resolve=False)
        verified = perf_counter()
        try:
            token = identity.dingtalk_login(config.corp_id, config.client_id, subject,
                name, config.default_tag, handler.server.settings.provision_account, remember, profile,
                directory=service.directory)
        except PermissionError:
            raise DingTalkError('account') from None
        previous = handler._token()
        if previous:
            identity.logout(previous)
        timing = (f'oauth;dur={(authenticated-started)*1000:.1f}, '
                  f'verify;dur={(verified-authenticated)*1000:.1f}, session;dur={(perf_counter()-verified)*1000:.1f}')
        return handler._headers(303, None, 0, (('Location', '/'), state_cookie(),
            ('Server-Timing', timing),
            *handler._cookie(token, REMEMBER_AGE if remember else None)))
    except DingTalkError as error:
        if parsed.path.endswith('/callback'):
            return handler._headers(303, None, 0, (('Location', '/?dingtalk_error=' + error.code), state_cookie()))
        return handler._error(503, ERRORS[error.code])
    except ValueError:
        return handler._error(400, '钉钉登录请求格式无效。')
    except (sqlite3.Error, OSError):
        return handler._headers(303, None, 0, (('Location', '/?dingtalk_error=storage'), state_cookie()))
