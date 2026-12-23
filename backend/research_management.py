"""Research management projections reuse workflow identities, versions and reviews."""
import json
from reviews import ReviewError, summary


class ResearchManagement:
    def __init__(self, store):
        self.store = store

    def listing(self, owner, *, dossiers=False):
        with self.store.db() as db:
            rows = db.execute('''SELECT p.*,
                EXISTS(SELECT 1 FROM wf_research_archives a WHERE a.project=p.id) AS library_archived,
                max(p.updated,s.updated,coalesce((SELECT max(f.created) FROM research_files f
                    JOIN research_nodes n ON n.id=f.node WHERE n.project=p.id AND n.deleted=0),p.updated)) AS management_updated,
                (SELECT count(*) FROM wf_business_versions v WHERE v.project=p.id
                    AND (v.major<>s.major OR v.minor<>s.minor)) AS history_count
                FROM research_projects p JOIN wf_subjects s ON s.project=p.id
                JOIN wf_tasks t ON t.project=p.id
                WHERE p.owner=? AND coalesce(t.engine='dossier',0)=? AND p.deleted=0 AND s.archived=0 AND NOT EXISTS(SELECT 1 FROM dc_trash d WHERE d.project=p.id)
                ORDER BY management_updated DESC,p.id''', (owner, dossiers)).fetchall()
            result = []
            for record in rows:
                from data_control_context import available
                try:available(db,record['id'],ReviewError)
                except ReviewError as error:
                    if error.status==404:continue
                    raise
                row = dict(record)
                row['updated'] = row.pop('management_updated')
                row['workflow'] = summary(self.store.owned(db, owner, row['id']))
                if dossiers:
                    meta = db.execute('''SELECT d.name_revision FROM research_dossiers d
                                         JOIN wf_flows f ON f.id=d.project
                                         WHERE d.project=? AND f.owner=? AND f.name=?''',
                                      (row['id'], owner, row['name'])).fetchone()
                    if not meta or row['workflow']['flow'] != row['id']:
                        raise ReviewError('调研任务与正文信息不一致，请联系管理员。', 503)
                    row['nameRevision'] = meta[0]
                row['review_id'] = db.execute('''SELECT id FROM wf_reviews WHERE project=? AND major=? AND minor=?
                    AND status<>'withdrawn' ORDER BY created DESC,rowid DESC LIMIT 1''',
                    (row['id'], row['workflow']['major'], row['workflow']['minor'])).fetchone()
                row['review_id'] = row['review_id'][0] if row['review_id'] else None
                result.append(row)
            return result

    def versions(self, owner, pid):
        with self.store.db() as db:
            s = self.store.owned(db, owner, pid)
            if s['kind'] not in ('research', 'planning'):
                raise ReviewError('项目不存在。', 404)
            result = []
            for v in db.execute('''SELECT major,minor,round,created FROM wf_business_versions
                WHERE project=? AND (major<>? OR minor<>?) ORDER BY major DESC,minor DESC''',
                (pid, s['major'], s['minor'])):
                row = dict(v)
                r = db.execute('''SELECT id,level,status,minutes,submitted,created FROM wf_reviews
                    WHERE project=? AND major=? AND minor=? AND status<>'withdrawn'
                    ORDER BY coalesce(submitted,created) DESC,rowid DESC LIMIT 1''',
                    (pid, v['major'], v['minor'])).fetchone()
                row['review'] = {**dict(r), 'minutes': json.loads(r['minutes']) if r['minutes'] else None} if r else None
                result.append(row)
            return result

    def version(self, owner, pid, major, minor):
        with self.store.db() as db:
            s = self.store.owned(db, owner, pid)
            row = db.execute('SELECT * FROM wf_business_versions WHERE project=? AND major=? AND minor=?',
                             (pid, major, minor)).fetchone()
            if not row or (major, minor) == (s['major'], s['minor']):
                raise ReviewError('历史版本不存在。', 404)
            content = json.loads(row['content'])
            if s.get('engine') == 'dossier':
                from dossier_material import current_title
                current_title(content, db.execute('SELECT name FROM research_projects WHERE id=?', (pid,)).fetchone()[0])
            return {**dict(row), 'content': content}
