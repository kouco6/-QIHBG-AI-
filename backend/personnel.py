"""Personnel lifecycle in the existing identity database; no business ownership writes."""
import hashlib
import json
import re
import sqlite3
import time
from datetime import date, datetime
from zoneinfo import ZoneInfo

ACTIONS = {'enable': '启用账号', 'disable': '停用账号', 'leave': '办理离职',
           'return': '办理返岗', 'delete': '删除账号', 'restore': '恢复账号',
           'ban': '禁止开通', 'unban': '解除禁止开通'}
MISSING_LABEL = '未查到钉钉身份'


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


class Conflict(ValueError):
    pass


def schema(db):
    columns = {r[1] for r in db.execute('PRAGMA table_info(account)')}
    for name, definition in {
        'created_at': 'INTEGER', 'last_login_at': 'INTEGER',
        'login_method': "TEXT NOT NULL DEFAULT 'password'", 'deleted_at': 'INTEGER',
        'departed_at': 'INTEGER', 'departure_date': 'TEXT', 'departure_reason': 'TEXT',
        'frozen_at': 'INTEGER', 'directory_missing': 'INTEGER NOT NULL DEFAULT 0',
        'revision': 'INTEGER NOT NULL DEFAULT 0', 'profile_error': "TEXT NOT NULL DEFAULT ''",
    }.items():
        if name not in columns:
            db.execute(f'ALTER TABLE account ADD COLUMN {name} {definition}')
    db.executescript('''
        CREATE TABLE IF NOT EXISTS personnel_member(
          id TEXT PRIMARY KEY,corp TEXT NOT NULL,client TEXT NOT NULL,userid TEXT NOT NULL,
          subject TEXT NOT NULL,name TEXT NOT NULL,profile TEXT NOT NULL,
          banned INTEGER NOT NULL DEFAULT 0,missing INTEGER NOT NULL DEFAULT 0,
          revision INTEGER NOT NULL DEFAULT 0,synced INTEGER);
        CREATE INDEX IF NOT EXISTS personnel_member_subject ON personnel_member(corp,client,subject);
        CREATE TABLE IF NOT EXISTS personnel_event(
          id INTEGER PRIMARY KEY AUTOINCREMENT,actor TEXT,actor_name TEXT NOT NULL,
          target TEXT NOT NULL,target_name TEXT NOT NULL,login TEXT NOT NULL,
          action TEXT NOT NULL,before_json TEXT NOT NULL,after_json TEXT NOT NULL,
          reason TEXT NOT NULL,created INTEGER NOT NULL,result TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS personnel_operation(
          id TEXT PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,
          targets TEXT NOT NULL,request_hash TEXT NOT NULL,payload_hash TEXT,
          state TEXT NOT NULL,results TEXT NOT NULL DEFAULT '[]',created INTEGER NOT NULL,
          updated INTEGER NOT NULL,stopped TEXT NOT NULL DEFAULT '');
        CREATE TABLE IF NOT EXISTS personnel_sync(corp TEXT NOT NULL,client TEXT NOT NULL,
          summary TEXT NOT NULL,PRIMARY KEY(corp,client));
    ''')
    # Preserve existing opaque IDs/events; remove the early userid uniqueness rule.
    # Registration restrictions belong to the verified subject even if userid changes.
    for index in db.execute('PRAGMA index_list(personnel_member)').fetchall():
        if index['origin'] == 'u' and [r['name'] for r in db.execute('PRAGMA index_info("' + index['name'].replace('"', '""') + '")')] == ['corp', 'client', 'userid']:
            db.execute('''CREATE TABLE personnel_member_upgraded(
              id TEXT PRIMARY KEY,corp TEXT NOT NULL,client TEXT NOT NULL,userid TEXT NOT NULL,
              subject TEXT NOT NULL,name TEXT NOT NULL,profile TEXT NOT NULL,
              banned INTEGER NOT NULL DEFAULT 0,missing INTEGER NOT NULL DEFAULT 0,
              revision INTEGER NOT NULL DEFAULT 0,synced INTEGER)''')
            db.execute('INSERT INTO personnel_member_upgraded SELECT * FROM personnel_member')
            db.execute('DROP TABLE personnel_member')
            db.execute('ALTER TABLE personnel_member_upgraded RENAME TO personnel_member')
            db.execute('CREATE INDEX personnel_member_subject ON personnel_member(corp,client,subject)')
            break
    # Existing linked accounts become scan-only; no password/owner/permission rewrite.
    db.execute("UPDATE account SET login_method='dingtalk',must_change_password=0 WHERE id IN (SELECT account FROM external_identity WHERE provider='dingtalk')")
    for row in db.execute('SELECT * FROM dingtalk_directory').fetchall():
        members = json.loads(row['snapshot']).get('members', [])
        for p in members:
            upsert_member(db, row['corp'], row['client'], p, row['synced'], initial=True)
        if 'directory_missing' not in columns:
            subjects = {p.get('subject') for p in members if p.get('subject')}
            for linked in db.execute("SELECT account,subject FROM external_identity WHERE provider='dingtalk' AND corp=? AND client=?", (row['corp'], row['client'])).fetchall():
                db.execute('UPDATE account SET directory_missing=? WHERE id=?', (int(linked['subject'] not in subjects), linked['account']))


def profile_value(person, synced=None):
    return {k: person.get(k, '' if k in ('avatar', 'title') else []) for k in
            ('avatar', 'title', 'department_ids', 'departments')} | {
                'source': 'dingtalk', 'synced': int(synced or time.time())}


def member_id(corp, client, userid, subject=''):
    return 'member-' + hashlib.sha256(encode([corp, client, 'subject' if subject else 'userid', subject or userid]).encode()).hexdigest()[:32]


def upsert_member(db, corp, client, p, synced, initial=False):
    uid = str(p.get('userid', ''))
    if not uid:
        return
    subject = p.get('subject', '')
    old = db.execute('SELECT * FROM personnel_member WHERE corp=? AND client=? AND subject=? AND (?!=\'\' OR userid=?) LIMIT 1', (corp, client, subject, subject, uid)).fetchone()
    mid = old['id'] if old else member_id(corp, client, uid, subject)
    if initial and old:
        return mid
    value = encode(profile_value(p, synced))
    changed = bool(old and (old['name'] != p['name'] or json.loads(old['profile']) != json.loads(value) or old['missing']))
    db.execute('''INSERT INTO personnel_member(id,corp,client,userid,subject,name,profile,synced)
      VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET subject=excluded.subject,
      userid=excluded.userid,name=excluded.name,profile=excluded.profile,synced=excluded.synced,missing=0,
      revision=personnel_member.revision+?''',
      (mid, corp, client, uid, p.get('subject', ''), p['name'], value, synced, int(changed)))
    return mid


def audit(db, actor, target, action, before, after, reason='', result='成功'):
    db.execute('''INSERT INTO personnel_event(actor,actor_name,target,target_name,login,action,
      before_json,after_json,reason,created,result) VALUES (?,?,?,?,?,?,?,?,?,?,?)''',
      (actor['id'] if actor else None, actor['name'] if actor else '系统', target['id'],
       target['name'], target.get('login', ''), action, encode(before), encode(after),
       reason, int(time.time()), result))


def account_public(identity, db, row):
    from dingtalk_directory import profile_for
    return identity.public(row) | {'profile': profile_for(db, row['id'])}


def lookup(identity, db, target):
    if target.startswith('member-'):
        r = db.execute('SELECT * FROM personnel_member WHERE id=?', (target,)).fetchone()
        if not r:
            raise LookupError('未找到目录人员，请刷新。')
        linked = db.execute("SELECT account FROM external_identity WHERE provider='dingtalk' AND corp=? AND client=? AND subject=?", (r['corp'], r['client'], r['subject'])).fetchone() if r['subject'] else None
        if linked:
            raise Conflict('该成员已开通，请刷新后处理现有账号。')
        return {'id': r['id'], 'name': r['name'], 'login': '', 'unregistered': True,
                'banned': bool(r['banned']), 'directory_missing': bool(r['missing']),
                'revision': r['revision'], 'profile': json.loads(r['profile']),
                'role': 'user', 'tags': [], 'modules': [], 'active': False,
                'login_method': 'dingtalk', 'must_change_password': False}
    r = db.execute('SELECT * FROM account WHERE id=?', (target,)).fetchone()
    if not r:
        raise LookupError('未找到平台账号。')
    return account_public(identity, db, r)


def denied(db, actor, p, action):
    if p.get('unregistered'):
        if action not in ('ban', 'unban'):
            return '尚未开通平台账号。'
        if bool(p.get('banned')) == (action == 'ban'):
            return '当前注册限制状态已变化，请刷新。'
        row = db.execute('SELECT subject FROM personnel_member WHERE id=?', (p['id'],)).fetchone()
        return '' if row and row['subject'] else '缺少可验证的钉钉身份，请重新同步。'
    if action in ('ban', 'unban'):
        return '该成员已开通，请处理现有账号。'
    if action == 'restore':
        return '' if p.get('deleted_at') else '账号未删除。'
    if p.get('deleted_at'):
        return '请先恢复已删除账号。'
    if action in ('disable', 'leave', 'delete'):
        if actor['id'] == p['id']:
            return '不能停用、离职或删除自己的账号。'
        if p['active'] and p['role'] == 'admin' and db.execute("SELECT count(*) FROM account WHERE role='admin' AND active=1 AND deleted_at IS NULL AND departed_at IS NULL").fetchone()[0] <= 1:
            return '不能停用、离职或删除最后一名启用管理员。'
    if action == 'enable':
        if p.get('departed_at'):
            return '请先办理返岗。'
        if p['active']:
            return '账号已启用。'
        if p['role'] == 'user' and not p['tags']:
            return '普通人员至少需要一个岗位标签。'
    if action == 'disable' and not p['active']:
        return '账号已停用。'
    if action == 'leave' and p.get('departed_at'):
        return '已办理离职。'
    if action == 'return' and not p.get('departed_at'):
        return '该账号未标记离职。'
    return ''


def business_summary(directory, account):
    """Only bounded owner counts. Missing/unsupported stores are never reported as zero."""
    specs = [('调研项目', 'research.sqlite3', 'research_projects'),
             ('企划中心项目', 'planning-center.sqlite3', 'pc_projects'),
             ('历史企划', 'planning-projects.sqlite3', 'projects'),
             ('统一任务', 'research.sqlite3', 'wf_tasks'),
             ('评审记录', 'research.sqlite3', 'wf_reviews'),
             ('正式产出', 'research.sqlite3', 'wf_publications')]
    items = []
    for label, filename, table in specs:
        path = directory / filename
        item = {'label': label, 'count': None, 'states': {}, 'error': '暂无法获取'}
        try:
            with sqlite3.connect(path.as_uri() + '?mode=ro', uri=True, timeout=2) as con:
                con.execute('PRAGMA query_only=ON')
                columns = {r[1] for r in con.execute(f'PRAGMA table_info({table})')}
                if table in ('wf_tasks', 'wf_publications'):
                    if not columns:
                        raise ValueError('unsupported')
                    item['count'] = con.execute(f'SELECT count(*) FROM {table} t JOIN wf_subjects s ON s.project=t.project WHERE s.owner=?', (account,)).fetchone()[0]
                    item['states'] = {str(r[0]): r[1] for r in con.execute(f'SELECT s.state,count(*) FROM {table} t JOIN wf_subjects s ON s.project=t.project WHERE s.owner=? GROUP BY s.state', (account,))}
                    item['error'] = ''
                    items.append(item)
                    continue
                if 'owner' not in columns:
                    raise ValueError('unsupported')
                item['count'] = con.execute(f'SELECT count(*) FROM {table} WHERE owner=?', (account,)).fetchone()[0]
                status = next((c for c in ('stage', 'status', 'state') if c in columns), None)
                if status:
                    item['states'] = {str(r[0]): r[1] for r in con.execute(f'SELECT {status},count(*) FROM {table} WHERE owner=? GROUP BY {status}', (account,))}
                item['error'] = ''
        except (sqlite3.Error, ValueError, OSError):
            pass
        items.append(item)
    return {'items': items, 'at': int(time.time()), 'note': '类别可能关联，不累加；仅数量和状态。未纳入 AI 调度实例，业务保留且未转交。'}


def operation_public(row):
    return {'request_id': row['id'], 'action': row['action'], 'state': row['state'],
            'targets': [{k: v for k, v in t.items() if not k.startswith('_')} for t in json.loads(row['targets'])],
            'results': json.loads(row['results']), 'stopped': row['stopped']}


def prepare(identity, service, token, data):
    rid, action, targets = data.get('request_id'), data.get('action'), data.get('targets')
    if not isinstance(rid, str) or not re.fullmatch(r'[a-zA-Z0-9_-]{16,80}', rid) or action not in ACTIONS or not isinstance(targets, list) or not 1 <= len(targets) <= 200:
        raise ValueError('操作请求无效。')
    if any(not isinstance(t, dict) or set(t) != {'id', 'revision'} or not isinstance(t['id'], str) or type(t['revision']) is not int for t in targets) or len({t['id'] for t in targets}) != len(targets):
        raise ValueError('人员清单或版本无效。')
    fingerprint = hashlib.sha256(encode([action, targets]).encode()).hexdigest()
    with identity.db() as db:
        actor = identity._admin(db, token)
        old = db.execute('SELECT * FROM personnel_operation WHERE id=?', (rid,)).fetchone()
        if old:
            if old['actor'] != actor['id'] or old['request_hash'] != fingerprint:
                raise Conflict('请求标识已被其他操作使用。')
            return operation_public(old)
        gathered = []
        for t in targets:
            try:
                p = lookup(identity, db, t['id'])
                error = denied(db, actor, p, action)
                if p['revision'] != t['revision']:
                    error = '资料状态已变化，请刷新核对。'
                entry = dict(t) | {'person': p, 'eligible': not error, 'error': error}
                if action in ('restore', 'return') and not error and p['login_method'] == 'dingtalk':
                    e = db.execute("SELECT subject FROM external_identity WHERE provider='dingtalk' AND account=? ORDER BY rowid LIMIT 1", (p['id'],)).fetchone()
                    entry['_subject'] = e['subject'] if e else ''
                gathered.append(entry)
            except (LookupError, Conflict) as exc:
                gathered.append(dict(t) | {'person': {'id': t['id'], 'name': '人员状态已变化', 'login': ''}, 'eligible': False, 'error': str(exc)})
    # Network and business reads take place outside the identity write transaction.
    for entry in gathered:
        if action in ('leave', 'delete') and entry['eligible']:
            entry['business'] = business_summary(identity.path.parent.resolve(), entry['id'])
        if '_subject' in entry:
            try:
                from dingtalk import DingTalkError
                if not service.config or not entry['_subject']:
                    raise DingTalkError('disabled')
                preview = service.directory.personal(entry['_subject'])
                if preview.get('subject') != entry['_subject']:
                    raise DingTalkError('provider')
                entry['_preview'] = preview
                entry['preview'] = profile_value(preview) | {'name': preview['name']}
                entry['preview_error'] = ''
            except (DingTalkError, KeyError):
                entry['preview_error'] = '当前钉钉资料暂无法读取，保留原档案并标记“未查到钉钉身份”。'
    now = int(time.time())
    with identity.db() as db:
        db.execute('BEGIN IMMEDIATE')
        actor = identity._admin(db, token)
        old = db.execute('SELECT * FROM personnel_operation WHERE id=?', (rid,)).fetchone()
        if old:
            if old['actor'] != actor['id'] or old['request_hash'] != fingerprint:
                raise Conflict('请求标识冲突。')
            return operation_public(old)
        db.execute('INSERT INTO personnel_operation(id,actor,action,targets,request_hash,state,created,updated) VALUES (?,?,?,?,?,?,?,?)', (rid, actor['id'], action, encode(gathered), fingerprint, 'prepared', now, now))
        return operation_public(db.execute('SELECT * FROM personnel_operation WHERE id=?', (rid,)).fetchone())


def execute(identity, token, data):
    rid, reason = data.get('request_id'), data.get('reason', '')
    if not isinstance(rid, str) or not isinstance(reason, str) or len(reason) > 1000:
        raise ValueError('操作参数无效。')
    reason = reason.strip()
    payload = hashlib.sha256(encode([reason, data.get('date'), data.get('acknowledged')]).encode()).hexdigest()
    with identity.db() as db:
        db.execute('BEGIN IMMEDIATE')
        actor = identity._admin(db, token)
        op = db.execute('SELECT * FROM personnel_operation WHERE id=? AND actor=?', (rid, actor['id'])).fetchone()
        if not op:
            raise LookupError('操作预检不存在，请重新核对。')
        if op['payload_hash'] and op['payload_hash'] != payload:
            raise Conflict('相同请求不能修改操作内容。')
        if op['state'] == 'complete':
            return operation_public(op)
        if op['state'] == 'prepared' and time.time() - op['created'] > 600:
            raise Conflict('操作预览已过期，请重新核对。')
        action = op['action']
        if action in ('delete', 'leave', 'ban') and not reason:
            raise ValueError('请填写操作原因。')
        if action == 'enable' and data.get('acknowledged') is not True:
            raise ValueError('请先核对登录方式及权限。')
        if action == 'leave':
            try:
                day = date.fromisoformat(data.get('date', ''))
                if day > datetime.now(ZoneInfo('Asia/Shanghai')).date():
                    raise ValueError()
            except (TypeError, ValueError):
                raise ValueError('请输入合法的实际离职日期，不支持预约生效。') from None
        db.execute("UPDATE personnel_operation SET payload_hash=?,state='running',updated=? WHERE id=?", (payload, int(time.time()), rid))
    targets = json.loads(op['targets'])
    for index, t in enumerate(targets):
        with identity.db() as db:
            db.execute('BEGIN IMMEDIATE')
            current = db.execute('SELECT * FROM personnel_operation WHERE id=?', (rid,)).fetchone()
            results = json.loads(current['results'])
            if len(results) > index:
                continue
            try:
                actor = identity._admin(db, token)
            except PermissionError:
                db.execute("UPDATE personnel_operation SET state='complete',stopped=?,updated=? WHERE id=?", ('登录或管理员权限失效，后续人员未执行。', int(time.time()), rid))
                break
            p = t['person']
            result = {'id': t['id'], 'name': p['name'], 'login': p.get('login', '')}
            try:
                live = lookup(identity, db, t['id'])
                error = denied(db, actor, live, action)
                if not t['eligible']:
                    result |= {'status': 'skipped', 'message': t['error']}
                elif live['revision'] != t['revision']:
                    result |= {'status': 'failed', 'message': '状态已变化，请刷新核对后重试。'}
                elif error:
                    result |= {'status': 'failed', 'message': error}
                else:
                    apply(identity, db, actor, live, action, t, reason, data.get('date'))
                    result |= {'status': 'success', 'message': '已完成；恢复或返岗不会自动启用。' if action in ('restore', 'return') else '已完成。'}
            except (LookupError, Conflict) as exc:
                result |= {'status': 'failed', 'message': str(exc)}
            results.append(result)
            db.execute('UPDATE personnel_operation SET results=?,updated=? WHERE id=?', (encode(results), int(time.time()), rid))
    with identity.db() as db:
        db.execute("UPDATE personnel_operation SET state='complete',updated=? WHERE id=?", (int(time.time()), rid))
        return operation_public(db.execute('SELECT * FROM personnel_operation WHERE id=?', (rid,)).fetchone())


def apply(identity, db, actor, p, action, prepared, reason, day):
    now = int(time.time())
    if p.get('unregistered'):
        db.execute('UPDATE personnel_member SET banned=?,revision=revision+1 WHERE id=?', (int(action == 'ban'), p['id']))
    else:
        changes = {'active': int(action == 'enable')}
        if action == 'delete':
            changes |= {'deleted_at': now, 'frozen_at': p.get('frozen_at') or now, 'profile': encode(p['profile'])}
        if action == 'restore':
            changes['deleted_at'] = None
            if not p.get('departed_at'):
                changes['frozen_at'] = None
        if action == 'leave':
            changes |= {'departed_at': now, 'departure_date': day, 'departure_reason': reason, 'frozen_at': p.get('frozen_at') or now, 'profile': encode(p['profile'])}
        if action == 'return':
            changes |= {'departed_at': None, 'departure_date': None, 'departure_reason': None, 'frozen_at': None}
        if action in ('restore', 'return') and p['login_method'] == 'dingtalk':
            preview = prepared.get('_preview')
            if preview:
                changes |= {'name': preview['name'], 'profile': encode(profile_value(preview)), 'directory_missing': 0, 'profile_error': ''}
            else:
                changes['directory_missing'] = 1
        db.execute('UPDATE account SET ' + ','.join(k + '=?' for k in changes) + ',revision=revision+1 WHERE id=?', (*changes.values(), p['id']))
        db.execute('DELETE FROM session WHERE account=?', (p['id'],))
    after = lookup(identity, db, p['id'])
    audit(db, actor, p, ACTIONS[action], p, after, reason)


def read_operation(identity, token, rid):
    with identity.db() as db:
        actor = identity._admin(db, token)
        row = db.execute('SELECT * FROM personnel_operation WHERE id=? AND actor=?', (rid, actor['id'])).fetchone()
        if not row:
            raise LookupError('未找到本人的操作请求。')
        return operation_public(row)


def events(identity, token, params):
    with identity.db() as db:
        identity._admin(db, token)
        conditions, args = [], []
        for key, column in [('target', 'target'), ('action', 'action')]:
            value = params.get(key, [''])[0]
            if value:
                conditions.append(column + '=?'); args.append(value)
        q = params.get('q', [''])[0][:100]
        if q:
            conditions.append('(target_name LIKE ? OR login LIKE ? OR actor_name LIKE ?)'); args.extend(['%' + q + '%'] * 3)
        for key, operator in [('from', '>='), ('to', '<=')]:
            value = params.get(key, [''])[0]
            if value:
                try:
                    start = datetime.combine(date.fromisoformat(value), datetime.min.time(), ZoneInfo('Asia/Shanghai')).timestamp()
                except ValueError:
                    raise ValueError('日期格式无效。') from None
                conditions.append('created' + operator + '?'); args.append(start + (86399 if key == 'to' else 0))
        try:
            page = max(1, min(100000, int(params.get('page', ['1'])[0])))
        except ValueError:
            raise ValueError('页码无效。') from None
        where = ' WHERE ' + ' AND '.join(conditions) if conditions else ''
        total = db.execute('SELECT count(*) FROM personnel_event' + where, args).fetchone()[0]
        rows = db.execute('SELECT * FROM personnel_event' + where + ' ORDER BY id DESC LIMIT 30 OFFSET ?', (*args, (page - 1) * 30)).fetchall()
        return {'items': [dict(r) | {'before': json.loads(r['before_json']), 'after': json.loads(r['after_json'])} for r in rows], 'total': total, 'page': page}
