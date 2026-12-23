"""Reviewed long rolls, selected deliverables and immutable media copies."""
import hashlib
import json
import re
from urllib.parse import quote

from research_v2 import encode, stamp, uid
from reviews import PREFIX, ReviewError


def output(db, pid, artifact):
    row = db.execute("""SELECT f.id,f.filename,f.mime,f.material FROM wf_files f JOIN wf_materials m ON m.id=f.material
                        WHERE m.project=? AND f.id=? AND m.id=f.id AND json_extract(m.content,'$.kind')='dossier-file'""",
                     (pid, artifact)).fetchone()
    if not row:
        raise ReviewError('指定的成果文件不可访问。', 422)
    return dict(row)


def link(file, mid):
    return dict(id=file['id'], name=file['filename'], mime=file['mime'],
                url=f"{PREFIX}/materials/{mid}/files/{file['id']}/" + quote(file['filename'], safe='') + '?download=1')


def upload_output(store, owner, pid, revision, name, mime, data):
    if not data or not name.strip() or len(name) > 240 or re.search(r'[\x00-\x1f\x7f/\\]', name):
        raise ReviewError('请上传有效的成果文件，文件名不能含路径。', 422)
    if not re.fullmatch(r'[\w.+-]+/[\w.+-]+', mime):
        mime = 'application/octet-stream'
    with store.store.db() as db:
        store._owned(db, owner, pid, write=True)
        s = store.store.owned(db, owner, pid)
        if s['state'] not in ('content', 'internal') or revision != s['revision']:
            raise ReviewError('状态已变化，请在终审前设置成果。')
        fid = uid()
        db.execute('INSERT INTO wf_materials VALUES(?,?,?,?)',
                   (fid, pid, encode(dict(kind='dossier-file')), stamp()))
        db.execute('INSERT INTO wf_files VALUES(?,?,?,?,?)', (fid, fid, name, mime, data))
        return store.store.manage(owner, pid, dict(action='artifact', revision=revision, artifact=fid))


def live_document(store, db, s):
    from task_dossiers import TaskDossiers
    pid = s['project']
    doc = TaskDossiers(store).read(s['owner'], pid)['project']
    artifact = db.execute('SELECT artifact FROM wf_tasks WHERE project=?', (pid,)).fetchone()[0]
    files = [] if artifact == 'document' else [link(output(db, pid, artifact), artifact)]
    return dict(kind='dossier', dossier=doc, name=doc['name'], projectId=pid, attachments=files,
                outputMode='external' if files else 'document', artifact=artifact)


def meaningful(block):
    kind = block['type']
    if kind == 'details':
        return any(map(meaningful, block['blocks']))
    if kind == 'chart':
        return bool(block['data'])
    if kind == 'table':
        return any(c.strip() if isinstance(c, str) else c['text'].strip() or c.get('assetId')
                   for row in block['rows'] for c in row)
    if kind == 'gallery':
        return bool(block['items'])
    if kind == 'bullets':
        return any(item['text'].strip() or item.get('lead', '').strip() or meaningful(
            dict(type='bullets', items=item.get('children', []))) for item in block['items'])
    if kind == 'metrics':
        return any(item['value'].strip() for item in block['items'])
    return any(block.get(k, '').strip() for k in ('text', 'latex', 'code'))


def check_material(db, value, body, passing=True):
    doc = value['dossier']
    if type(body.get('projectRevision')) is not int or body['projectRevision'] != doc['revision']:
        raise ReviewError('正式长卷已更新，请重新打开并核对后再提交。')
    if value['artifact'] != body.get('artifact'):
        raise ReviewError('指定成果已变化，请刷新后重新确认。')
    if passing and value['outputMode'] == 'document':
        if not any(meaningful(b) for n in doc['nodes'] for b in n['blocks']):
            raise ReviewError('请填写调研正文或指定外部成果文件。', 422)
        source = db.execute("""SELECT body FROM wf_events WHERE project=? AND action='template_seed'""",
                            (doc['id'],)).fetchone()
        if source and json.loads(source[0])['hash'] == fingerprint(doc):
            raise ReviewError('模板引导尚未改写，请先填写实际调研内容。', 422)


def fingerprint(doc):
    from task_dossiers import _canonical
    def without_ids(block):
        value = {key: v for key, v in block.items() if key != 'id'}
        if block['type'] == 'details':
            value['blocks'] = [without_ids(b) for b in block['blocks'] if meaningful(b)]
        return value
    blocks = [without_ids(b) for n in doc['nodes'] for b in n['blocks'] if meaningful(b)]
    return hashlib.sha256(_canonical(sorted(blocks, key=_canonical))).hexdigest()


def version(db, pid, key):
    if not isinstance(key, str) or not re.fullmatch(r'[0-9]{1,9}\.[0-9]{1,9}', key):
        raise ReviewError('历史版本号无效。', 422)
    row = db.execute('SELECT content FROM wf_business_versions WHERE project=? AND major=? AND minor=?',
                     (pid, *map(int, key.split('.')))).fetchone()
    if not row:
        raise ReviewError('无法读取该历史版本。', 404)
    value = json.loads(row[0])
    if value.get('kind') != 'dossier' or not value.get('material'):
        raise ReviewError('历史长卷缺失。', 404)
    return value


def freeze(store, db, s):
    pid, mid = s['project'], uid()
    if s['state'] in ('ended', 'transferred'):
        return version(db, pid, f"{s['major']}.{s['minor']}")['material']
    value = live_document(store, db, s)
    value['material'] = mid
    for item in value['dossier']['assets']:
        row = db.execute('SELECT payload FROM research_dossier_assets WHERE project=? AND id=?',
                         (pid, item['id'])).fetchone()
        if not row or hashlib.sha256(row[0]).hexdigest() != item['sha256']:
            raise ReviewError('原图缺失或损坏，无法固化长卷。')
        db.execute('INSERT INTO wf_files VALUES(?,?,?,?,?)', (item['id'], mid, item['filename'], item['mime'], row[0]))
    if value['outputMode'] == 'external':
        file = output(db, pid, value['artifact'])
        db.execute('INSERT INTO wf_files SELECT id,?,filename,mime,payload FROM wf_files WHERE material=? AND id=?',
                   (mid, file['material'], file['id']))
        value['attachments'] = [link(file, mid)]
        payload = db.execute('SELECT payload FROM wf_files WHERE material=? AND id=?', (mid, file['id'])).fetchone()[0]
        value['outputDigest'] = hashlib.sha256(payload).hexdigest()
    raw, now = encode(value), stamp()
    db.execute('INSERT INTO wf_materials VALUES(?,?,?,?)', (mid, pid, raw, now))
    db.execute('INSERT INTO wf_business_versions VALUES(?,?,?,?,?,?)',
               (pid, s['major'], s['minor'], s['round'], raw, now))
    return mid
