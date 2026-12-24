"""Minimal DingTalk AI table (多维表) record client on the standard library.

Only the record operations needed by the management module are covered:
list, create, update and delete. Credentials stay inside this process.
"""
import json
import time
import urllib.error
import urllib.parse
import urllib.request

from dingtalk_directory import TOKEN_URL

BASE_URL = urllib.parse.urljoin(TOKEN_URL, '../notable/bases')
PAGE_LIMIT = 100
MAX_PAGES = 200


class DingTalkError(RuntimeError):
    pass


class Client:
    def __init__(self, app_key, app_secret, timeout=20):
        if not app_key or not app_secret:
            raise DingTalkError('请先填写钉钉应用 AppKey 与 AppSecret。')
        self.app_key, self.app_secret, self.timeout = app_key, app_secret, timeout
        self._cache_token, self._cache_expires = '', 0.0

    def _token(self):
        if self._cache_token and time.time() < self._cache_expires:
            return self._cache_token
        body = json.dumps({'appKey': self.app_key, 'appSecret': self.app_secret}).encode()
        request = urllib.request.Request(TOKEN_URL, data=body, method='POST',
                                         headers={'Content-Type': 'application/json'})
        payload = self._open(request)
        token, expire = payload.get('accessToken'), payload.get('expireIn')
        if not isinstance(token, str) or not token:
            raise DingTalkError('钉钉未返回访问令牌，请核对应用凭证。')
        self._cache_token = token
        self._cache_expires = time.time() + (int(expire) if isinstance(expire, (int, float)) else 7200) - 120
        return token

    def _open(self, request):
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                raw = response.read(4 * 1024 * 1024 + 1)
        except urllib.error.HTTPError as error:
            detail = ''
            try:
                value = json.loads(error.read(64 * 1024))
                detail = str(value.get('message') or value.get('code') or '')
            except (ValueError, OSError):
                pass
            raise DingTalkError('钉钉接口返回 ' + str(error.code) + ('：' + detail if detail else '。'))
        except (urllib.error.URLError, OSError, TimeoutError):
            raise DingTalkError('无法连接钉钉开放平台，请检查网络后重试。')
        if len(raw) > 4 * 1024 * 1024:
            raise DingTalkError('钉钉接口响应过大。')
        try:
            value = json.loads(raw)
        except ValueError:
            raise DingTalkError('钉钉接口响应格式无效。')
        if not isinstance(value, dict):
            raise DingTalkError('钉钉接口响应格式无效。')
        return value

    def _call(self, method, base_id, sheet, action='', body=None, query=None):
        path = '/%s/sheets/%s/records%s' % (urllib.parse.quote(base_id, safe=''),
                                            urllib.parse.quote(sheet, safe=''), action)
        url = BASE_URL + path + ('?' + urllib.parse.urlencode(query) if query else '')
        headers = {'x-acs-dingtalk-access-token': self._token(), 'Content-Type': 'application/json'}
        data = json.dumps(body, ensure_ascii=False).encode() if body is not None else None
        return self._open(urllib.request.Request(url, data=data, method=method, headers=headers))

    def list_records(self, base_id, sheet):
        records, token = [], None
        cursors = set()
        for _ in range(MAX_PAGES):
            query = {'maxResults': str(PAGE_LIMIT)}
            if token:
                query['nextToken'] = token
            payload = self._call('GET', base_id, sheet, query=query)
            page = payload.get('records')
            if not isinstance(page, list):
                raise DingTalkError('钉钉多维表未返回记录列表，请核对数据表标识。')
            more, token = payload.get('hasMore'), payload.get('nextToken')
            if type(more) is not bool or (not more and token not in (None, '')):
                raise DingTalkError('钉钉多维表分页状态不明确，已停止该表同步。')
            if not page and (more or cursors):
                raise DingTalkError('钉钉多维表分页不完整，已停止该表同步。')
            records.extend(page)
            if not more:
                return records
            if not isinstance(token, str) or not token.strip() or token in cursors:
                raise DingTalkError('钉钉多维表分页不完整，已停止该表同步。')
            cursors.add(token)
        raise DingTalkError('钉钉多维表记录过多，单次同步最多读取 20000 条。')

    def create_records(self, base_id, sheet, records):
        return self._call('POST', base_id, sheet, body={'records': records}).get('records') or []

    def update_records(self, base_id, sheet, records):
        return self._call('PUT', base_id, sheet, body={'records': records})

    def delete_records(self, base_id, sheet, record_ids):
        return self._call('DELETE', base_id, sheet, body={'recordIds': record_ids})
