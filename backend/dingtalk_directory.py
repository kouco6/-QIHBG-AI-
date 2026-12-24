"""Authorized directory snapshot only; account/external_identity remain the sole identity."""
import json
import re
import threading
import time
from urllib.parse import urlencode, urlsplit
from dingtalk import DingTalkError
from dingtalk_refresh import ProfileRefresh
from dingtalk_sync_jobs import SyncJobs, _check_scope
from account_initials import available_login


TOKEN_URL = 'https://api.dingtalk.com/v1.0/oauth2/accessToken'


def text(value, limit=128):
    return value.strip()[:limit] if isinstance(value, str) else ''


def avatar_url(value):
    value = text(value, 4096)
    try:
        p = urlsplit(value)
        return value if (p.scheme == 'https' and p.hostname and not p.username and not p.password
                         and not any(ord(c) < 32 for c in value)) else ''
    except ValueError:
        return ''


def member(value, *, require_name=True):
    if not isinstance(value, dict) or not text(value.get('userid')) or (require_name and not text(value.get('name'))):
        raise DingTalkError('provider')
    if not isinstance(value.get('dept_id_list', []), list):
        raise DingTalkError('provider')
    ids = (str(v) for v in value.get('dept_id_list', []))
    departments = list(dict.fromkeys(v for v in ids if v.isdecimal() and v.strip('0')))[:100]
    return {'userid': text(value['userid']), 'subject': text(value.get('unionid'), 256),
            'name': text(value.get('name'), 64), 'avatar': avatar_url(value.get('avatar')),
            'title': text(value.get('title')), 'department_ids': departments, 'departments': []}


def _parent_id(department):
    parent = department.get('parent_id')
    return '' if parent is None else str(parent)


class _TokenFailure(DingTalkError):
    """An application credential failure affects every remaining department."""


class Directory:
    def __init__(self, service):
        self.service = service
        self.lock = threading.Lock()
        self._token_lock = threading.Lock()
        self._cached = None
        self.refresh = ProfileRefresh(self)
        self.jobs = SyncJobs(self)

    def token(self, rejected=None):
        c = self.service.config
        if not c:
            raise DingTalkError('disabled')
        # The application credential is scoped to this immutable configuration.
        # Never use the directory sync lock or the browser state lock for network I/O.
        with self._token_lock:
            now = time.monotonic()
            if self._cached:
                config, token, deadline = self._cached
                if config == c and token != rejected and now < deadline:
                    return token
                self._cached = None
            result = self.service.request_json(TOKEN_URL,
                {'appKey': c.client_id, 'appSecret': c.client_secret})
            token = result.get('accessToken')
            if not isinstance(token, str) or not 1 <= len(token) <= 8192:
                raise DingTalkError('provider')
            ttl = result.get('expireIn')
            if type(ttl) is int and 0 < ttl <= 86400:
                self._cached = (c, token, now + ttl - min(300, ttl / 10))
            return token

    def call(self, token, endpoint, body=None):
        for attempt in range(2):
            try:
                if attempt:
                    token = self.token(rejected=token)
                elif self._cached:
                    token = self.token()
            except DingTalkError as error:
                raise _TokenFailure(error.code) from None
            result = self.service.request_json('https://oapi.dingtalk.com/' + endpoint + '?' + urlencode({'access_token': token}), body)
            if result.get('errcode') not in (40014, 42001):
                break
            if attempt:
                with self._token_lock:
                    if self._cached and self._cached[1] == token:
                        self._cached = None
                raise _TokenFailure('provider')
        if result.get('errcode') != 0:
            raise DingTalkError('provider', retryable=result.get('errcode') in (-1, 88, 429, 130101))
        value = result.get('result', result)
        if not isinstance(value, (dict, list)):
            raise DingTalkError('provider')
        return value

    def personal(self, subject, *, resolve=True, previous=None):
        token = self.token()
        user = self.call(token, 'topapi/user/getbyunionid', {'unionid': subject})
        userid = text(user.get('userid')) if isinstance(user, dict) else ''
        if not userid:
            raise DingTalkError('provider')
        raw = self.call(token, 'topapi/v2/user/get', {'userid': userid, 'language': 'zh_CN'})
        result = member(raw)
        if raw.get('unionid') != subject or raw.get('userid') != userid or user['userid'] != userid:
            raise DingTalkError('provider')
        if previous:
            # Absent keys may be permission-filtered. An explicit empty value clears the field.
            for key in ('avatar', 'title'):
                if key not in raw:
                    result[key] = previous.get(key, '')
            if 'dept_id_list' not in raw:
                result['department_ids'] = previous.get('department_ids', [])
        return self.resolve_departments(result, token) if resolve else result

    def resolve_departments(self, person, token=None, known=None):
        known = dict(known or {})
        pending = list(reversed(person['department_ids']))
        attempted = set()
        while pending and len(attempted) < 100:
            dept = pending.pop()
            if dept in attempted or not dept.isdigit() or dept == '0':
                continue
            attempted.add(dept)
            if dept not in known:
                token = token or self.token()
                try:
                    value = self.call(token, 'topapi/v2/department/get', {'dept_id': int(dept), 'language': 'zh_CN'})
                except _TokenFailure:
                    raise
                except DingTalkError:
                    continue  # Only readable nodes can contribute names to the path.
                if not isinstance(value, dict) or not text(value.get('name')):
                    continue
                known[dept] = {'id': dept, 'name': text(value['name']), 'parent_id': _parent_id(value)}
            pending.insert(0, known[dept]['parent_id'])
        memberships = [known[d] for d in person['department_ids'] if d in known]
        return person | {'departments': with_paths(memberships, list(known.values()))}

    def fetch(self, progress=None):
        from dingtalk_fetch import DirectoryFetch
        return DirectoryFetch(self, progress).run()


def with_paths(memberships, departments):
    if all(d.get('path') for d in memberships):
        return memberships
    lookup = departments if isinstance(departments, dict) else {str(d['id']): d for d in departments}
    result = []
    for department in memberships:
        if department.get('path'):
            result.append(department)
            continue
        parts, seen, current = [], set(), str(department['id'])
        while current in lookup and current not in seen:
            seen.add(current)
            item = lookup[current]
            parts.insert(0, item['name'])
            current = _parent_id(item)
        result.append(department | {'path': ' / '.join(parts), 'incomplete': current not in ('', '0')})
    return result


def schema(db):
    db.executescript('''CREATE TABLE IF NOT EXISTS dingtalk_directory (
        corp TEXT NOT NULL, client TEXT NOT NULL, snapshot TEXT NOT NULL,
        synced INTEGER NOT NULL, error TEXT NOT NULL DEFAULT '', PRIMARY KEY(corp,client));
        CREATE TABLE IF NOT EXISTS dingtalk_login_rename (
        account TEXT PRIMARY KEY REFERENCES account(id), previous TEXT NOT NULL,
        current TEXT NOT NULL, created INTEGER NOT NULL);''')


class ProfileReader:
    """Request-local indexes. No account, permission or profile survives this read."""
    def __init__(self, db, *, batch=False):
        self.db = db
        self.departments = {}
        self.links = None
        if batch:
            self.links = {}
            for link in db.execute("SELECT account,corp,client FROM external_identity WHERE provider='dingtalk' ORDER BY rowid"):
                self.links.setdefault(link['account'], (link['corp'], link['client']))

    def profile(self, row, profile):
        if profile and (row['deleted_at'] or row['departed_at']):
            nodes = profile.get('departments', [])
            return profile | {'departments': with_paths(nodes, nodes)}
        if profile and all(d.get('path') for d in profile.get('departments', [])):
            return profile
        if self.links is None:
            link = self.db.execute("SELECT corp,client FROM external_identity WHERE provider='dingtalk' "
                                   "AND account=? ORDER BY rowid LIMIT 1", (row['id'],)).fetchone()
            key = tuple(link) if link else None
        else:
            key = self.links.get(row['id'])
        if not profile:
            return {'source': 'dingtalk', 'avatar': '', 'title': '', 'departments': [], 'department_ids': []} if key else {}
        if key and key not in self.departments:
            cached = self.db.execute('SELECT snapshot FROM dingtalk_directory WHERE corp=? AND client=?', key).fetchone()
            self.departments[key] = {str(d['id']): d for d in json.loads(cached['snapshot']).get('departments', [])} if cached else None
        lookup = self.departments.get(key)
        nodes = profile.get('departments', [])
        return profile | {'departments': with_paths(nodes, lookup if lookup is not None else nodes)}


def profile_for(db, account):
    row = db.execute('SELECT * FROM account WHERE id=?', (account,)).fetchone()
    if not row:
        return {}
    profile = json.loads(row['profile'])
    safe = {k: v for k, v in profile.items() if k in {'source', 'avatar', 'title', 'department_ids', 'departments', 'synced'}}
    return ProfileReader(db).profile(row, safe)


def save_profile(db, corp, client, person, *, pending_departments=False):
    row = db.execute("SELECT account FROM external_identity WHERE provider='dingtalk' AND corp=? AND client=? AND subject=?",
                     (corp, client, person['subject'])).fetchone()
    if row:
        account = db.execute('SELECT * FROM account WHERE id=?', (row['account'],)).fetchone()
        if account['deleted_at'] or account['departed_at']:
            return
        value = {k: person[k] for k in ('avatar', 'title', 'department_ids', 'departments')}
        value.update(source='dingtalk', corp=corp, client=client)
        if not pending_departments:
            value['synced'] = int(time.time())
        previous = json.loads(account['profile'])
        changed = account['name'] != person['name'] or any(previous.get(k) != value.get(k) for k in ('avatar', 'title', 'department_ids', 'departments'))
        db.execute("UPDATE account SET name=?,profile=?,profile_error='',revision=revision+? WHERE id=?", (person['name'], json.dumps(value), int(changed), row['account']))
        if changed:
            from personnel import audit
            audit(db, None, {'id': account['id'], 'name': person['name'], 'login': account['login']}, '同步人员资料', {'name': account['name'], 'profile': {k: v for k, v in previous.items() if k not in ('corp', 'client')}}, {'name': person['name'], 'profile': {k: v for k, v in value.items() if k not in ('corp', 'client')}})


def migrate_logins(db):
    changes = []
    for row in db.execute("SELECT DISTINCT a.* FROM account a JOIN external_identity e ON a.id=e.account WHERE e.provider='dingtalk' ORDER BY a.rowid").fetchall():
        if re.fullmatch(r'dt_[a-f0-9]{32}', row['login']):
            login = available_login(db, row['name'], row['id'])
            db.execute('UPDATE account SET login=? WHERE id=?', (login, row['id']))
            db.execute('INSERT OR IGNORE INTO dingtalk_login_rename VALUES (?,?,?,?)', (row['id'], row['login'], login, int(time.time())))
            changes.append({'id': row['id'], 'previous': row['login'], 'current': login})
    return changes


def read(identity, service, cookie):
    with identity.db() as db:
        db.execute('BEGIN')
        identity._admin(db, cookie)
        c = service.config
        row = db.execute('SELECT * FROM dingtalk_directory WHERE corp=? AND client=?', (c.corp_id, c.client_id)).fetchone() if c else None
        result = json.loads(row['snapshot']) if row else {'departments': [], 'members': []}
        mapped, ledger_by_key = {}, {}
        if c:
            key = (c.corp_id, c.client_id)
            mapped = {r['subject']: r['account'] for r in db.execute(
                "SELECT subject,account FROM external_identity WHERE provider='dingtalk' AND corp=? AND client=?", key)}
            for ledger in db.execute('SELECT * FROM personnel_member WHERE corp=? AND client=? ORDER BY rowid', key):
                ledger_by_key.setdefault((ledger['subject'], '' if ledger['subject'] else ledger['userid']), ledger)
        nodes = {str(d['id']): d for d in result['departments']}
        present = set()
        for person in result['members']:
            subject = person.pop('subject', '')
            person['account_id'] = mapped.get(subject) if subject else None
            person['departments'] = with_paths(person.get('departments', []), nodes)
            ledger = ledger_by_key.get((subject, '' if subject else person['userid']))
            person.update(member_id=ledger['id'] if ledger else '', revision=ledger['revision'] if ledger else 0,
                          banned=bool(ledger and ledger['banned']), directory_missing=bool(ledger and ledger['missing']))
            present.add(person['member_id'])
        for ledger in ledger_by_key.values():
            if ledger['missing'] and ledger['id'] not in present:
                result['members'].append({'userid': ledger['userid'], 'member_id': ledger['id'], 'name': ledger['name'],
                    **json.loads(ledger['profile']), 'account_id': mapped.get(ledger['subject']) if ledger['subject'] else None,
                    'revision': ledger['revision'], 'banned': bool(ledger['banned']), 'directory_missing': True})
        summary = db.execute('SELECT summary FROM personnel_sync WHERE corp=? AND client=?', (c.corp_id, c.client_id)).fetchone() if c else None
        result['summary'] = json.loads(summary['summary']) if summary else None
        return result | {'enabled': bool(c), 'synced': row['synced'] if row else None, 'error': row['error'] if row else ''}


def sync(identity, service, cookie, *, protect_scope=False):
    with identity.db() as db:
        identity._admin(db, cookie)
    directory = service.directory
    c = service.config
    if not c:
        raise DingTalkError('disabled')
    if not directory.lock.acquire(blocking=False):
        raise ValueError('正在同步钉钉，请稍后刷新。')
    try:
        _sync_locked(identity, service, cookie, c, protect_scope=protect_scope)
    finally:
        directory.lock.release()
    return read(identity, service, cookie)


def _linked_accounts(db, config):
    return db.execute("""SELECT a.id,a.revision,a.profile,a.directory_missing,a.deleted_at,a.departed_at,e.subject
                         FROM account a JOIN external_identity e ON a.id=e.account
                         WHERE e.provider='dingtalk' AND e.corp=? AND e.client=?""", (config.corp_id, config.client_id))


def _sync_locked(identity, service, cookie, c, progress=None, accepted=None, *, protect_scope=True):
    try:
        directory = service.directory
        if c != service.config:
            raise DingTalkError('provider')
        # Read versions without holding a transaction across DingTalk requests.
        with identity.db() as db:
            versions = {a['subject']: ProfileRefresh._guard(a) for a in _linked_accounts(db, c)}
        snapshot = directory.fetch(progress=progress) if progress else directory.fetch()
        if progress:
            progress('saving', departments=len(snapshot['departments']), members=len(snapshot['members']))
        with identity.db() as db:
            db.execute('BEGIN IMMEDIATE')
            if c != service.config:
                raise DingTalkError('provider')
            actor = identity._admin(db, cookie)  # Recheck live privileges after network I/O.
            if protect_scope:
                _check_scope(db, c, snapshot, accepted)
            from personnel import upsert_member, audit, encode
            previous = {r['id']: dict(r) for r in db.execute('SELECT * FROM personnel_member WHERE corp=? AND client=?', (c.corp_id, c.client_id))}
            verified = {row['subject']: row for row in previous.values() if row['subject']}
            known_ids = {row['userid'] for row in verified.values()}
            db.execute('UPDATE personnel_member SET missing=1 WHERE corp=? AND client=?', (c.corp_id, c.client_id))
            summary = {'departments': len(snapshot['departments']), 'members': len(snapshot['members']), 'new_members': 0, 'changed_members': 0, 'missing_members': 0, 'returned_members': 0, 'frozen_skipped': 0}
            nodes = {d['id']: d for d in snapshot['departments']}
            found = set()
            for p in snapshot['members']:
                if not p['subject'] and p['userid'] in known_ids:
                    raise DingTalkError('provider')
                absent = p.pop('_absent', ())
                if absent and p['subject']:
                    linked = identity.dingtalk_account(db, c.corp_id, c.client_id, p['subject'])
                    saved = linked or verified.get(p['subject'])
                    if saved:
                        fields = json.loads(saved['profile'])
                        for field in absent:
                            p[field] = fields.get(field, '')
                p['departments'] = with_paths(p.get('departments', []), nodes)
                mid = upsert_member(db, c.corp_id, c.client_id, p, int(time.time())); found.add(mid)
                old = previous.get(mid)
                summary['new_members'] += int(old is None)
                summary['returned_members'] += int(bool(old and old['missing']))
                summary['changed_members'] += int(bool(old and (old['name'] != p['name'] or any(json.loads(old['profile']).get(k) != p.get(k) for k in ('avatar', 'title', 'departments')))))
            summary['missing_members'] = len(set(previous) - found)
            subjects = {p['subject'] for p in snapshot['members'] if p['subject']}
            unchanged = set()
            for a in _linked_accounts(db, c).fetchall():
                summary['frozen_skipped'] += int(bool(a['deleted_at'] or a['departed_at']))
                if versions.get(a['subject']) != ProfileRefresh._guard(a):
                    continue
                unchanged.add(a['subject'])
                missing = int(a['subject'] not in subjects)
                if missing != a['directory_missing']:
                    db.execute('UPDATE account SET directory_missing=?,revision=revision+1 WHERE id=?', (missing, a['id']))
            db.execute('INSERT INTO dingtalk_directory VALUES (?,?,?,?,?) ON CONFLICT(corp,client) DO UPDATE SET snapshot=excluded.snapshot,synced=excluded.synced,error=excluded.error',
                       (c.corp_id, c.client_id, json.dumps(snapshot), int(time.time()), ''))
            for person in snapshot['members']:
                if person['subject'] in unchanged:
                    save_profile(db, c.corp_id, c.client_id, person)
            migrate_logins(db)
            db.execute('INSERT INTO personnel_sync VALUES (?,?,?) ON CONFLICT(corp,client) DO UPDATE SET summary=excluded.summary', (c.corp_id, c.client_id, encode(summary)))
            if c != service.config:
                raise DingTalkError('provider')
            audit(db, actor, {'id': 'directory', 'name': '钉钉通讯录', 'login': ''}, '同步通讯录', {}, summary)
    except DingTalkError:
        if c == service.config:
            with identity.db() as db:
                db.execute('UPDATE dingtalk_directory SET error=? WHERE corp=? AND client=?',
                           ('本次同步失败，已保留上次成功资料。请检查通讯录权限和数据范围后重试。', c.corp_id, c.client_id))
                from personnel import audit
                actor = identity._admin(db, cookie)
                audit(db, actor, {'id': 'directory', 'name': '钉钉通讯录', 'login': ''}, '同步通讯录失败', {}, {'result': '保留上次成功资料'}, result='失败')
        raise
    return summary
