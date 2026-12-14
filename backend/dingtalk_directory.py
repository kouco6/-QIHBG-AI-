"""Authorized directory snapshot only; account/external_identity remain the sole identity."""
import json
import re
import threading
import time
from urllib.parse import urlencode, urlsplit
from dingtalk import DingTalkError
from account_initials import available_login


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


def member(value):
    if not isinstance(value, dict) or not text(value.get('userid')) or not text(value.get('name')):
        raise DingTalkError('provider')
    if not isinstance(value.get('dept_id_list', []), list):
        raise DingTalkError('provider')
    return {'userid': text(value['userid']), 'subject': text(value.get('unionid'), 256),
            'name': text(value['name'], 64), 'avatar': avatar_url(value.get('avatar')),
            'title': text(value.get('title')), 'department_ids': [str(v) for v in value.get('dept_id_list', [])
                if str(v).isdigit()][:100], 'departments': []}


class Directory:
    def __init__(self, service):
        self.service = service
        self.lock = threading.Lock()

    def token(self):
        c = self.service.config
        if not c:
            raise DingTalkError('disabled')
        result = self.service.request_json('https://api.dingtalk.com/v1.0/oauth2/accessToken',
            {'appKey': c.client_id, 'appSecret': c.client_secret})
        token = result.get('accessToken')
        if not isinstance(token, str) or not 1 <= len(token) <= 8192:
            raise DingTalkError('provider')
        return token

    def call(self, token, endpoint, body=None):
        result = self.service.request_json('https://oapi.dingtalk.com/' + endpoint + '?' + urlencode({'access_token': token}), body)
        if result.get('errcode') != 0:
            raise DingTalkError('provider')
        value = result.get('result', result)
        if not isinstance(value, (dict, list)):
            raise DingTalkError('provider')
        return value

    def personal(self, subject):
        token = self.token()
        user = self.call(token, 'topapi/user/getbyunionid', {'unionid': subject})
        result = member(self.call(token, 'topapi/v2/user/get', {'userid': user.get('userid'), 'language': 'zh_CN'}))
        if result['subject'] != subject:
            raise DingTalkError('provider')
        for dept in result['department_ids']:
            try:
                value = self.call(token, 'topapi/v2/department/get', {'dept_id': int(dept), 'language': 'zh_CN'})
                if text(value.get('name')):
                    result['departments'].append({'id': dept, 'name': text(value['name']), 'parent_id': str(value.get('parent_id', ''))})
            except DingTalkError:
                pass  # An unreadable parent is not a fabricated department name.
        known = {d['id']: d for d in result['departments']}
        pending = [d['parent_id'] for d in result['departments']]
        attempted = set(known)
        while pending and len(attempted) < 100:
            parent = pending.pop()
            if parent in attempted or not parent.isdigit() or parent == '0':
                continue
            attempted.add(parent)
            try:
                value = self.call(token, 'topapi/v2/department/get', {'dept_id': int(parent), 'language': 'zh_CN'})
                if text(value.get('name')):
                    known[parent] = {'id': parent, 'name': text(value['name']), 'parent_id': str(value.get('parent_id', ''))}
                    pending.append(known[parent]['parent_id'])
            except DingTalkError:
                pass
        result['departments'] = with_paths(result['departments'], list(known.values()))
        return result

    def fetch(self):
        token = self.token()
        scopes = self.call(token, 'auth/scopes')
        scope = scopes.get('auth_org_scopes')
        if not isinstance(scope, dict):
            raise DingTalkError('provider')
        if any(not isinstance(scope.get(k, []), list) for k in ('authed_dept', 'authed_user', 'authed_role')):
            raise DingTalkError('provider')
        pending = list(scope.get('authed_dept', []))
        if scopes.get('auth_org_type') == 1:
            pending.append(1)
        departments, people = {}, {}
        while pending:
            dept = str(pending.pop(0))
            if dept in departments:
                continue
            if not dept.isdigit() or len(departments) >= 2000:
                raise DingTalkError('provider')
            body = {'dept_id': int(dept), 'language': 'zh_CN'}
            detail = self.call(token, 'topapi/v2/department/get', body)
            if not text(detail.get('name')):
                raise DingTalkError('provider')
            departments[dept] = {'id': dept, 'name': text(detail['name']), 'parent_id': str(detail.get('parent_id', ''))}
            children = self.call(token, 'topapi/v2/department/listsub', body)
            if not isinstance(children, list):
                raise DingTalkError('provider')
            pending.extend(c.get('dept_id') for c in children if isinstance(c, dict))
            cursor, seen = 0, set()
            while True:
                page = self.call(token, 'topapi/v2/user/list', body | {'cursor': cursor, 'size': 100})
                if not isinstance(page, dict) or not isinstance(page.get('list'), list):
                    raise DingTalkError('provider')
                for raw in page['list']:
                    person = member(raw)
                    old = people.get(person['userid'])
                    person['department_ids'] = list(dict.fromkeys((old or {}).get('department_ids', []) + person['department_ids'] + [dept]))
                    people[person['userid']] = person
                if not page.get('has_more'):
                    break
                cursor = page.get('next_cursor')
                if type(cursor) is not int or cursor in seen or len(seen) > 1000:
                    raise DingTalkError('provider')
                seen.add(cursor)
        for userid in scope.get('authed_user', []):
            if str(userid) not in people:
                person = member(self.call(token, 'topapi/v2/user/get', {'userid': str(userid), 'language': 'zh_CN'}))
                people[person['userid']] = person
        if scope.get('authed_role'):
            # Do not silently erase a role-authorized directory we did not enumerate.
            raise DingTalkError('provider')
        # Department lists can omit avatar/title. Read each unique member's official
        # detail once, retaining memberships discovered through all authorized pages.
        for userid, listed in list(people.items()):
            detail = member(self.call(token, 'topapi/v2/user/get', {'userid': userid, 'language': 'zh_CN'}))
            if detail['userid'] != userid or (listed['subject'] and detail['subject'] != listed['subject']):
                raise DingTalkError('provider')
            detail['department_ids'] = list(dict.fromkeys(detail['department_ids'] + listed['department_ids']))
            people[userid] = detail
        for department in departments.values():
            visited, current = set(), department['id']
            while current in departments:
                if current in visited:
                    raise DingTalkError('provider')
                visited.add(current)
                current = departments[current]['parent_id']
        # Only readable nodes are named. Missing ancestors remain multiple roots.
        for person in people.values():
            person['departments'] = with_paths([departments[d] for d in person['department_ids'] if d in departments], list(departments.values()))
        return {'departments': list(departments.values()), 'members': list(people.values())}


def with_paths(memberships, departments):
    lookup = {str(d['id']): d for d in departments}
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
            current = str(item.get('parent_id', '0'))
        result.append(department | {'path': ' / '.join(parts), 'incomplete': current not in ('', '0')})
    return result


def schema(db):
    db.executescript('''CREATE TABLE IF NOT EXISTS dingtalk_directory (
        corp TEXT NOT NULL, client TEXT NOT NULL, snapshot TEXT NOT NULL,
        synced INTEGER NOT NULL, error TEXT NOT NULL DEFAULT '', PRIMARY KEY(corp,client));
        CREATE TABLE IF NOT EXISTS dingtalk_login_rename (
        account TEXT PRIMARY KEY REFERENCES account(id), previous TEXT NOT NULL,
        current TEXT NOT NULL, created INTEGER NOT NULL);''')


def profile_for(db, account):
    row = db.execute('SELECT * FROM account WHERE id=?', (account,)).fetchone()
    profile = json.loads(row['profile']) if row else {}
    if not profile and db.execute("SELECT 1 FROM external_identity WHERE provider='dingtalk' AND account=?", (account,)).fetchone():
        profile = {'source': 'dingtalk', 'avatar': '', 'title': '', 'departments': [], 'department_ids': []}
    result = {k: v for k, v in profile.items() if k in {'source', 'avatar', 'title', 'department_ids', 'departments', 'synced'}}
    departments = result.get('departments', [])
    if row and not row['deleted_at'] and not row['departed_at']:
        ext = db.execute("SELECT corp,client FROM external_identity WHERE provider='dingtalk' AND account=? LIMIT 1", (account,)).fetchone()
        cached = db.execute('SELECT snapshot FROM dingtalk_directory WHERE corp=? AND client=?', tuple(ext)).fetchone() if ext else None
        if cached:
            departments = json.loads(cached['snapshot']).get('departments', [])
    if result:
        result['departments'] = with_paths(result.get('departments', []), departments)
    return result


def save_profile(db, corp, client, person):
    row = db.execute("SELECT account FROM external_identity WHERE provider='dingtalk' AND corp=? AND client=? AND subject=?",
                     (corp, client, person['subject'])).fetchone()
    if row:
        account = db.execute('SELECT * FROM account WHERE id=?', (row['account'],)).fetchone()
        if account['deleted_at'] or account['departed_at']:
            return
        value = {k: person[k] for k in ('avatar', 'title', 'department_ids', 'departments')}
        value.update(source='dingtalk', corp=corp, client=client, synced=int(time.time()))
        previous = json.loads(account['profile'])
        changed = account['name'] != person['name'] or any(previous.get(k) != value.get(k) for k in ('avatar', 'title', 'department_ids', 'departments'))
        db.execute('UPDATE account SET name=?,profile=?,revision=revision+? WHERE id=?', (person['name'], json.dumps(value), int(changed), row['account']))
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
        identity._admin(db, cookie)
        c = service.config
        row = db.execute('SELECT * FROM dingtalk_directory WHERE corp=? AND client=?', (c.corp_id, c.client_id)).fetchone() if c else None
        result = json.loads(row['snapshot']) if row else {'departments': [], 'members': []}
        from personnel import upsert_member, member_id
        for person in result['members']:
            mapped = db.execute("SELECT account FROM external_identity WHERE provider='dingtalk' AND corp=? AND client=? AND subject=?",
                                (c.corp_id, c.client_id, person['subject'])).fetchone() if c else None
            person['account_id'] = mapped['account'] if mapped else None
            person['departments'] = with_paths(person.get('departments', []), result['departments'])
            ledger = db.execute('SELECT * FROM personnel_member WHERE corp=? AND client=? AND subject=? AND (?!=\'\' OR userid=?) LIMIT 1', (c.corp_id, c.client_id, person.get('subject', ''), person.get('subject', ''), person['userid'])).fetchone() if c else None
            person.update(member_id=ledger['id'] if ledger else '', revision=ledger['revision'] if ledger else 0, banned=bool(ledger['banned']) if ledger else False, directory_missing=bool(ledger['missing']) if ledger else False)
            person.pop('subject', None)
        present = {p['member_id'] for p in result['members']}
        if c:
            for ledger in db.execute('SELECT * FROM personnel_member WHERE corp=? AND client=? AND missing=1', (c.corp_id, c.client_id)).fetchall():
                if ledger['id'] not in present:
                    mapped = db.execute("SELECT account FROM external_identity WHERE provider='dingtalk' AND corp=? AND client=? AND subject=?", (c.corp_id, c.client_id, ledger['subject'])).fetchone()
                    result['members'].append({'userid': ledger['userid'], 'member_id': ledger['id'], 'name': ledger['name'], **json.loads(ledger['profile']), 'account_id': mapped['account'] if mapped else None, 'revision': ledger['revision'], 'banned': bool(ledger['banned']), 'directory_missing': True})
        summary = db.execute('SELECT summary FROM personnel_sync WHERE corp=? AND client=?', (c.corp_id, c.client_id)).fetchone() if c else None
        result['summary'] = json.loads(summary['summary']) if summary else None
        return result | {'enabled': bool(c), 'synced': row['synced'] if row else None, 'error': row['error'] if row else ''}


def sync(identity, service, cookie):
    with identity.db() as db:
        identity._admin(db, cookie)
    directory = service.directory
    if not directory.lock.acquire(blocking=False):
        raise ValueError('正在同步钉钉，请稍后刷新。')
    try:
        snapshot = directory.fetch()
        c = service.config
        with identity.db() as db:
            db.execute('BEGIN IMMEDIATE')
            actor = identity._admin(db, cookie)  # Recheck live privileges after network I/O.
            from personnel import upsert_member, member_id, audit, encode
            previous = {r['id']: dict(r) for r in db.execute('SELECT * FROM personnel_member WHERE corp=? AND client=?', (c.corp_id, c.client_id))}
            db.execute('UPDATE personnel_member SET missing=1 WHERE corp=? AND client=?', (c.corp_id, c.client_id))
            summary = {'departments': len(snapshot['departments']), 'members': len(snapshot['members']), 'new_members': 0, 'changed_members': 0, 'missing_members': 0, 'returned_members': 0, 'frozen_skipped': 0}
            found = set()
            for p in snapshot['members']:
                p['departments'] = with_paths(p.get('departments', []), snapshot['departments'])
                mid = upsert_member(db, c.corp_id, c.client_id, p, int(time.time())); found.add(mid)
                old = previous.get(mid)
                summary['new_members'] += int(old is None)
                summary['returned_members'] += int(bool(old and old['missing']))
                summary['changed_members'] += int(bool(old and (old['name'] != p['name'] or any(json.loads(old['profile']).get(k) != p.get(k) for k in ('avatar', 'title', 'departments')))))
            summary['missing_members'] = len(set(previous) - found)
            subjects = {p['subject'] for p in snapshot['members'] if p['subject']}
            for a in db.execute("SELECT a.*,e.subject FROM account a JOIN external_identity e ON a.id=e.account WHERE e.provider='dingtalk' AND e.corp=? AND e.client=?", (c.corp_id, c.client_id)).fetchall():
                missing = int(a['subject'] not in subjects)
                if missing != a['directory_missing']:
                    db.execute('UPDATE account SET directory_missing=?,revision=revision+1 WHERE id=?', (missing, a['id']))
                summary['frozen_skipped'] += int(bool(a['deleted_at'] or a['departed_at']))
            db.execute('INSERT INTO dingtalk_directory VALUES (?,?,?,?,?) ON CONFLICT(corp,client) DO UPDATE SET snapshot=excluded.snapshot,synced=excluded.synced,error=excluded.error',
                       (c.corp_id, c.client_id, json.dumps(snapshot), int(time.time()), ''))
            for person in snapshot['members']:
                if person['subject']:
                    save_profile(db, c.corp_id, c.client_id, person)
            migrate_logins(db)
            db.execute('INSERT INTO personnel_sync VALUES (?,?,?) ON CONFLICT(corp,client) DO UPDATE SET summary=excluded.summary', (c.corp_id, c.client_id, encode(summary)))
            audit(db, actor, {'id': 'directory', 'name': '钉钉通讯录', 'login': ''}, '同步通讯录', {}, summary)
    except DingTalkError:
        if service.config:
            with identity.db() as db:
                c = service.config
                db.execute('UPDATE dingtalk_directory SET error=? WHERE corp=? AND client=?',
                           ('本次同步失败，已保留上次成功资料。请检查通讯录权限和数据范围后重试。', c.corp_id, c.client_id))
                from personnel import audit
                actor = identity._admin(db, cookie)
                audit(db, actor, {'id': 'directory', 'name': '钉钉通讯录', 'login': ''}, '同步通讯录失败', {}, {'result': '保留上次成功资料'}, result='失败')
        raise
    finally:
        directory.lock.release()
    return read(identity, service, cookie)
