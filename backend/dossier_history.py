"""Editable checkpoints. Business versions live in wf_business_versions separately."""
import json
from datetime import datetime, timedelta

from research_v2 import FORMAT, DossierError, asset, fields, require, stamp, uid, validate
from reviews import required
from task_dossiers import _check, _previous, _record, _request


def snapshot(db, pid, revision, kind, label, now):
    sid = uid()
    db.execute("""INSERT INTO research_dossier_history
                  SELECT project,?,?,?,?,content,? FROM research_dossiers WHERE project=?""",
               (sid, revision, kind, label, now, pid))
    db.execute('UPDATE research_dossiers SET checkpoint_revision=?,checkpoint_at=? WHERE project=?',
               (revision, now, pid))
    return sid


def collect(db, pid, now):
    # Allow pending uploads, undo and local recovery a grace period. Frozen files are independent.
    cutoff = (datetime.fromisoformat(now) - timedelta(days=90)).isoformat()
    db.execute("DELETE FROM research_dossier_history WHERE project=? AND kind='auto' AND created<?", (pid, cutoff))
    db.execute("""DELETE FROM research_dossier_assets WHERE project=? AND created<? AND id NOT IN (
                  SELECT json_extract(item.value,'$.id') FROM (
                    SELECT content FROM research_dossiers WHERE project=?
                    UNION ALL SELECT content FROM research_dossier_history WHERE project=?
                    UNION ALL SELECT content FROM wf_business_versions WHERE project=? AND json_type(content,'$.format')='text'
                  ) AS docs,json_each(docs.content,'$.assets') AS item)""", (pid, cutoff, pid, pid, pid))


def checkpoint(db, pid, revision, now):
    rev, at = db.execute('SELECT checkpoint_revision,checkpoint_at FROM research_dossiers WHERE project=?',
                         (pid,)).fetchone()
    if revision > rev and datetime.fromisoformat(now) - datetime.fromisoformat(at) >= timedelta(minutes=10):
        snapshot(db, pid, revision, 'auto', '自动保存', now)
        collect(db, pid, now)


def check_restore(db, meta, raw):
    try:
        value = json.loads(raw)
        fields(value, 'nodes summary assets')
        project = {k: v for k, v in meta.items() if k != 'name_revision'}
        validate(dict(project, format=FORMAT, **value), stored_content=True)
        for item in value['assets']:
            row = db.execute('SELECT metadata,sha256,payload FROM research_dossier_assets WHERE project=? AND id=?',
                             (meta['id'], item['id'])).fetchone()
            require(row and item == json.loads(row[0]) and row[1] == item['sha256']
                    and dict(asset(item['filename'], item['mime'], row[2]), id=item['id']) == item)
    except (DossierError, ValueError, KeyError, TypeError, RecursionError) as exc:
        raise DossierError('历史节点内容或图片不完整，当前正文未变更。', 409) from exc


def timeline(store, owner, pid, body=None):
    with store.store.db() as db:
        meta, _ = store._owned(db, owner, pid, write=body is not None)
        rev, now = meta['revision'], stamp()
        if body is None:
            cutoff = (datetime.fromisoformat(now) - timedelta(days=90)).isoformat()
            return [dict(r) for r in db.execute("""SELECT id,label,revision,kind,created FROM research_dossier_history
                        WHERE project=? AND (kind<>'auto' OR created>=?) ORDER BY created DESC,rowid DESC""", (pid, cutoff))]
        fields(body, 'action key revision', 'label id')
        request = _request('history', pid, body)
        old = _previous(db, owner, request)
        if old:
            return old
        _check(body['revision'], rev)
        if body['action'] == 'auto':
            checkpoint(db, pid, rev, now)
            return dict(project=pid, revision=rev)
        if body['action'] == 'manual':
            sid = snapshot(db, pid, rev, 'manual', required(body.get('label'), '历史节点名称', 120), now)
        else:
            sid = body.get('id')
            require(isinstance(sid, str))
            row = db.execute('SELECT * FROM research_dossier_history WHERE project=? AND id=?', (pid, sid)).fetchone()
            cutoff = (datetime.fromisoformat(now) - timedelta(days=90)).isoformat()
            require(row and (row['kind'] != 'auto' or row['created'] >= cutoff), '该历史节点不存在。', 404)
            if body['action'] == 'delete':
                require(row['kind'] == 'manual', '仅可删除手动创建的节点。')
                db.execute('DELETE FROM research_dossier_history WHERE project=? AND id=?', (pid, sid))
            else:
                require(body['action'] == 'restore')
                check_restore(db, meta, row['content'])
                snapshot(db, pid, rev, 'before-restore', '恢复前的正文', now)
                rev += 1
                db.execute('UPDATE research_dossiers SET content=?,checkpoint_revision=? WHERE project=?',
                           (row['content'], rev, pid))
                db.execute('UPDATE research_projects SET revision=?,updated=? WHERE id=?', (rev, now, pid))
        collect(db, pid, now)
        return _record(db, owner, request, pid, revision=rev, id=sid)


def historical(store, owner, pid, key, business):
    with store.store.db() as db:
        result = store.read(owner, pid)
        if business:
            from dossier_material import version
            frozen = version(db, pid, key)
            doc = frozen['dossier']
            result.update(material=frozen['material'], output=frozen.get('attachments', []))
        else:
            cutoff = (datetime.fromisoformat(stamp()) - timedelta(days=90)).isoformat()
            row = db.execute("""SELECT content FROM research_dossier_history WHERE project=? AND id=?
                                AND (kind<>'auto' OR created>=?)""", (pid, key, cutoff)).fetchone()
            require(row, '编辑历史不存在。', 404)
            doc = json.loads(row[0])
        result['project'].update({k: doc[k] for k in ('summary', 'nodes', 'assets')})
        result.update(writable=False, kind='version' if business else 'history')
        return result
