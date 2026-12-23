"""Independent personal examples, versioned templates and atomic dossier imports."""
import hashlib
import json
from datetime import datetime, timedelta

from research_v2 import FORMAT, asset, encode, fields, referenced_assets, require, stamp, uid, validate
from research_v2_import import remap, unpack
from reviews import required
from task_dossiers import _budget, _canonical, _check, _previous, _ready, _record, _request

RECEIPTS = 'dossier_library_receipts'
ASSETS = 'dossier_library_assets'


def content(doc):
    return {k: doc[k] for k in ('summary', 'nodes', 'assets')}


def copy_content(db, doc, target, library=False, material=None):
    refs = validate(doc, stored_content=True)
    pid = doc['id']
    ids = remap(doc, refs)
    files = {}
    for aid, new_id in ids.items():
        if material:
            row = db.execute('SELECT payload FROM wf_files WHERE material=? AND id=?', (material, aid)).fetchone()
        else:
            table = ASSETS if library else 'research_dossier_assets'
            row = db.execute(f'SELECT payload FROM {table} WHERE project=? AND id=?', (pid, aid)).fetchone()
        require(row, '源图片缺失，未导入任何内容。', 409)
        files[new_id] = row[0]
    return install_content(target, doc, files)


def install_content(target, doc, files):
    table = ASSETS if target == 'library' else 'research_dossier_assets'
    value = content(doc)
    by_hash = {}
    duplicates = {}
    for a in value['assets']:
        data = files[a['id']]
        require(hashlib.sha256(data).hexdigest() == a['sha256'], '图片损坏。')
        if a['sha256'] in by_hash:
            duplicates[a['id']] = by_hash[a['sha256']]['id']
        else:
            by_hash[a['sha256']] = a
    if duplicates:
        for ref in validate(doc):
            ref['assetId'] = duplicates.get(ref['assetId'], ref['assetId'])
        value['assets'] = list(by_hash.values())
    return value, [(a, files[a['id']]) for a in value['assets']], table


def put(db, pid, result):
    value, pictures, table = result
    db.executemany(f'INSERT INTO {table} VALUES(?,?,?,?,?,?)',
                   ((pid, a['id'], a['sha256'], encode(a), data, stamp()) for a, data in pictures))
    return value


def seed_project(store, db, owner, pid, source, package):
    if package is not None:
        require(source is None)
        result = install_content('task', *unpack(package))
    else:
        fields(source, 'kind id revision')
        sid, kind = source['id'], source['kind']
        require(isinstance(sid, str))
        material = None
        if kind == 'version':
            from dossier_material import version
            store._owned(db, owner, sid)
            frozen = version(db, sid, source['revision'])
            doc, material = frozen['dossier'], frozen['material']
        else:
            require(kind in ('template', 'example'))
            row = entry(db, owner, sid, False)
            require(row['kind'] == kind)
            doc = document(db, row, owner, False)
            _check(source['revision'], doc['revision'])
            if kind == 'template':
                db.execute('UPDATE research_projects SET template_id=?,template_name=?,template_version=? WHERE id=?',
                           (sid, row['name'], str(row['active']), pid))
        result = copy_content(db, doc, 'task', kind != 'version', material)
    value = put(db, pid, result)
    meta, _ = store._owned(db, owner, pid)
    meta.pop('name_revision')
    validate(dict(meta, format=FORMAT, **value))
    if source and source['kind'] == 'template':
        from dossier_material import fingerprint
        store.store.event(db, pid, 'template_seed', dict(source, hash=fingerprint(value)))
    db.execute('UPDATE research_dossiers SET content=? WHERE project=?', (encode(value), pid))


def import_empty(store, owner, pid, body, package):
    fields(body, 'key revision')
    request = _request('import', pid, dict(body, digest=hashlib.sha256(package).hexdigest()))
    with store.store.db() as db:
        meta, _ = store._owned(db, owner, pid, write=True)
        old = _previous(db, owner, request)
        if old:
            return old
        _check(body['revision'], meta['revision'])
        doc = store.read(owner, pid)['project']
        require(not any(content(doc).values()) and not db.execute(
            'SELECT 1 FROM research_dossier_assets WHERE project=? LIMIT 1', (pid,)).fetchone(),
            '仅可导入没有正文和图片的空白项目。', 409)
        seed_project(store, db, owner, pid, None, package)
        db.execute('UPDATE research_projects SET revision=revision+1,updated=? WHERE id=?', (stamp(), pid))
        return _record(db, owner, request, pid, revision=meta['revision'] + 1)


def entry(db, owner, pid, admin, writing=False):
    _ready(db)
    row = db.execute('SELECT * FROM dossier_library WHERE id=?', (pid,)).fetchone()
    if not row or (row['kind'] == 'example' and row['owner'] != owner):
        require(False, '示例或模板不存在。', 404)
    if row['kind'] == 'template' and not admin:
        require(not writing and row['enabled'] and row['active'], '无权操作此模板。', 403)
    return row


def document(db, row, owner, draft, version=None):
    rev, raw = row['revision'], row['content']
    if row['kind'] == 'template' and not draft:
        rev = version or row['active']
        value = db.execute('SELECT content FROM dossier_library_versions WHERE project=? AND number=?',
                           (row['id'], rev)).fetchone()
        require(value, '模板版本不存在。', 404)
        raw = value[0]
    return dict(id=row['id'], owner=owner, revision=rev, name=row['name'], format=FORMAT,
                created_at=row['created'], updated_at=row['updated'], **json.loads(raw))


def catalog(db, owner, admin):
    _ready(db)
    rows = db.execute("""SELECT id,name,kind,revision,state_revision,enabled,preferred,active,updated
                        FROM dossier_library WHERE (kind='example' AND owner=?) OR
                        (kind='template' AND (? OR enabled=1)) ORDER BY preferred DESC,updated DESC,id""", (owner, admin))
    items = []
    for row in rows:
        item = dict(row)
        item['versions'] = [v[0] for v in db.execute(
            'SELECT number FROM dossier_library_versions WHERE project=? ORDER BY number DESC', (row['id'],))] if admin else []
        items.append(item)
    return items


def create_entry(store, owner, admin, body, package=None):
    fields(body, 'key kind', 'name project revision')
    kind = body['kind']
    require(kind == 'example' or kind == 'template' and admin, '仅管理员可以新建模板。', 403)
    require(kind != 'example' or package is None, '个人示例只允许使用内置示例包。')
    request = _request('library', None, dict(body, digest=hashlib.sha256(package).hexdigest() if package else ''))
    with store.store.db() as db:
        _ready(db)
        old = _previous(db, owner, request, RECEIPTS)
        if old:
            entry(db, owner, old['project'], admin)
            return old
        now, pid = stamp(), uid()
        if kind == 'example':
            existing = db.execute("""SELECT id,revision FROM dossier_library WHERE kind='example' AND owner=?
                                     ORDER BY updated DESC,id LIMIT 1""", (owner,)).fetchone()
            if existing:
                return _record(db, owner, request, existing['id'], RECEIPTS, revision=existing['revision'])
            path = store.store.path.parent / 'soundcard.dossier.zip'
            require(path.is_file(), '尚未安装声卡示例包，请联系管理员。', 503)
            with path.open('rb') as stream:
                from research_v2 import ARCHIVE
                package = stream.read(ARCHIVE + 1)
            name = '桌面直播声卡调研 · 示例'
        else:
            name = required(body.get('name'), '模板名称', 120)
        result = None
        if package is not None:
            result = install_content('library', *unpack(package))
        elif 'project' in body:
            require(isinstance(body['project'], str))
            doc = store.read(owner, body['project'])['project']
            _check(body.get('revision'), doc['revision'])
            result = copy_content(db, doc, 'library')
        value = result[0] if result else dict(nodes=[], assets=[], summary='')
        validate(dict(id=pid, owner=owner, name=name, format=FORMAT, revision=1, created_at=now, updated_at=now, **value))
        db.execute("""INSERT INTO dossier_library(id,kind,owner,name,content,revision,created,updated)
                      VALUES(?,?,?,?,?,1,?,?)""", (pid, kind, owner, name, encode(value), now, now))
        if result:
            put(db, pid, result)
        return _record(db, owner, request, pid, RECEIPTS, revision=1)


def manage(db, owner, admin, pid, body):
    fields(body, 'action revision state_revision', 'version applyNow name')
    row = entry(db, owner, pid, admin, True)
    _check(body['revision'], row['revision'])
    _check(body['state_revision'], row['state_revision'])
    action = body['action']
    if action == 'delete':
        require(not row['enabled'] and not row['preferred'], '请先取消默认并停用模板。', 409)
        db.execute('DELETE FROM dossier_library WHERE id=?', (pid,))
        return {}
    require(row['kind'] == 'template' and admin, '仅管理员可管理模板。', 403)
    active, enabled, preferred, name = row['active'], row['enabled'], row['preferred'], row['name']
    if action == 'publish':
        require(json.loads(row['content'])['nodes'], '请先创建模板章节。')
        number = db.execute('SELECT coalesce(max(number),0)+1 FROM dossier_library_versions WHERE project=?',
                            (pid,)).fetchone()[0]
        db.execute('INSERT INTO dossier_library_versions VALUES(?,?,?,?,?)', (pid, number, row['content'], owner, stamp()))
        if body.get('applyNow') is True:
            active = number
    elif action == 'apply':
        active = body.get('version')
        require(type(active) is int and db.execute(
            'SELECT 1 FROM dossier_library_versions WHERE project=? AND number=?', (pid, active)).fetchone(),
            '请选择已发布的版本。')
    elif action == 'enable':
        require(active, '请先应用一个发布版本。')
        enabled = 1
    elif action == 'disable':
        require(not preferred, '请先取消默认模板。')
        enabled = 0
    elif action == 'default':
        require(enabled and active, '请先启用模板。')
        db.execute('UPDATE dossier_library SET preferred=0,state_revision=state_revision+1 WHERE preferred=1')
        preferred = 1
    elif action == 'unset':
        preferred = 0
    elif action == 'rename':
        name = required(body.get('name'), '模板名称', 120)
    else:
        require(False, '无效的模板操作。')
    db.execute("""UPDATE dossier_library SET active=?,enabled=?,preferred=?,name=?,updated=?,
                  state_revision=state_revision+1 WHERE id=?""", (active, enabled, preferred, name, stamp(), pid))
    return {}


def collect_library_assets(db, pid, now):
    cutoff = (datetime.fromisoformat(now) - timedelta(days=90)).isoformat()
    db.execute("""DELETE FROM dossier_library_assets WHERE project=? AND created<? AND id NOT IN (
        SELECT json_extract(a.value,'$.id') FROM (
            SELECT content FROM dossier_library WHERE id=?
            UNION ALL SELECT content FROM dossier_library_versions WHERE project=?
        ) docs, json_each(docs.content,'$.assets') a)""", (pid, cutoff, pid, pid))


def edit_entry(db, owner, admin, pid, body, image=None):
    row = entry(db, owner, pid, admin, True)
    doc = document(db, row, owner, True)
    meta = {k: v for k, v in doc.items() if k not in ('format', 'nodes', 'summary', 'assets')}
    if image:
        _check(body, doc['revision'])
        item = asset(*image)
        collect_library_assets(db, pid, stamp())
        saved = db.execute('SELECT metadata FROM dossier_library_assets WHERE project=? AND sha256=?',
                           (pid, item['sha256'])).fetchone()
        if saved:
            db.execute('UPDATE dossier_library_assets SET created=? WHERE project=? AND sha256=?',
                       (stamp(), pid, item['sha256']))
            return json.loads(saved[0])
        _budget(db, pid, meta, content(doc), item, ASSETS)
        db.execute('INSERT INTO dossier_library_assets VALUES(?,?,?,?,?,?)',
                   (pid, item['id'], item['sha256'], encode(item), image[2], stamp()))
        return item
    fields(body, 'key revision summary nodes')
    request = _request('save', pid, body)
    old = _previous(db, owner, request, RECEIPTS)
    if old:
        return old
    _check(body['revision'], doc['revision'])
    ids = referenced_assets(doc['nodes'], doc['assets'], body['nodes'])
    value = dict(nodes=body['nodes'], summary=body['summary'], assets=[json.loads(r[1]) for r in db.execute(
        'SELECT id,metadata FROM dossier_library_assets WHERE project=? ORDER BY rowid', (pid,)) if r[0] in ids])
    validate(dict(meta, format=FORMAT, **value))
    if _canonical(value) != _canonical(content(doc)):
        meta.update(revision=doc['revision'] + 1, updated_at=stamp())
        db.executemany('UPDATE dossier_library_assets SET created=? WHERE project=? AND id=?',
                       ((meta['updated_at'], pid, a['id']) for a in doc['assets'] if a['id'] not in ids))
        db.execute('UPDATE dossier_library SET content=?,revision=?,updated=? WHERE id=?',
                   (encode(value), meta['revision'], meta['updated_at'], pid))
        collect_library_assets(db, pid, meta['updated_at'])
        _budget(db, pid, meta, value, table=ASSETS)
    return _record(db, owner, request, pid, RECEIPTS, revision=meta['revision'], updated_at=meta['updated_at'])
