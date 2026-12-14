"""Owner-scoped, read-only facts for the work retrospective.

No schema initialization, mutable content, credentials, or artifact payloads are
returned. Historical workflow state comes from audit events, never today's row.
"""
import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

TZ = timezone(timedelta(hours=8))
STAGES = {'research': '调研中', 'planning': '企划中', 'internal': '内部评审',
          'final': '最终评审', 'done': '已完成', 'paused': '已暂停', 'unknown': '历史待核实'}
NAMES = {'created': '创建任务', 'submit': '提交评审', 'decision': '确认评审结论',
         'withdraw': '撤回内部评审', 'reopen': '审核重启任务', 'pause': '暂停任务',
         'resume': '恢复任务', 'plan': '调整阶段计划', 'artifact': '指定最终成果',
         'link': '关联调研成果', 'research_archive': '归档已完成调研',
         'research_unarchive': '恢复已完成调研', 'planning_archive': '归档已完成企划',
         'planning_unarchive': '恢复已完成企划'}
KEY_ACTIONS = {'created', 'submit', 'decision', 'withdraw', 'reopen', 'resume'}
TRANSITIONS = {'created', 'submit', 'decision', 'withdraw', 'reopen'}


def local_date(value):
    return datetime.fromisoformat(value.replace('Z', '+00:00')).astimezone(TZ).date().isoformat()


@contextmanager
def readonly(path):
    db = sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)
    db.row_factory = sqlite3.Row
    try:
        db.execute('PRAGMA query_only=ON')
        db.execute('BEGIN')
        yield db
    finally:
        db.close()


def tables(db, required):
    present = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if not required <= present:
        raise sqlite3.DatabaseError('工作记录表尚未就绪')


def replay(kind, events, reviews):
    state, version, paused, stage, plans = 'unknown', 'V1.0', False, 'initial', {}
    result = []
    for e in events:
        action, body = e['action'], json.loads(e['body'])
        review = reviews.get(body.get('review'), {})
        if action == 'created':
            state, version = kind, body.get('version', 'V1.0')
        elif action == 'submit':
            state, version = body['level'], body.get('version', version)
        elif action == 'decision':
            if body.get('outcome') == 'fail':
                state, version = kind, f"V{int(review['major']) + 1}.0"
            elif review.get('level') == 'internal':
                state = 'final'
            elif review.get('level') == 'final':
                state = 'done'
            else:
                state = 'unknown'
        elif action == 'withdraw':
            state = kind
        elif action == 'reopen':
            state, paused = kind, False
            version = f"V{int(version[1:].split('.')[0]) + 1}.0"
        elif action in ('pause', 'resume'):
            paused = action == 'pause'
        elif action == 'plan':
            plans[body['stage']] = body.get('after')
        if action in TRANSITIONS:
            stage = e['id']
        if action not in NAMES:
            continue
        label = NAMES[action]
        if action == 'submit':
            label = ('内部' if body['level'] == 'internal' else '最终') + '评审提交'
        elif action == 'decision':
            label = ('内部' if review.get('level') == 'internal' else '最终') + '评审' + ('通过' if body.get('outcome') == 'pass' else '未通过')
        result.append({'at': e['created'], 'date': local_date(e['created']),
                       'action': action, 'label': label, 'key': action in KEY_ACTIONS,
                       'stage': 'paused' if paused else state, 'version': version,
                       'due': plans.get(stage), 'known': state != 'unknown'})
    return result


def work_overview(data, owner, now=None):
    now = now or datetime.now(timezone.utc)
    result = {'today': now.astimezone(TZ).date().isoformat(), 'asOf': now.isoformat(),
              'timezone': 'Asia/Shanghai', 'tasks': [], 'publications': [], 'production': [],
              'scope': '本人现存统一任务及全部正式发布版本；制作留档独立统计。',
              'limitations': ['彻底删除且未发布的任务不再保留历史；正文保存不计阶段推进。',
                              '历史名称使用现存任务名称，阶段、版本和计划按当时记录还原。']}
    research = data / 'research.sqlite3'
    excluded=set()
    ledger=data/'data-control'/'deletion-ledger.sqlite3'
    if ledger.is_file():
        with readonly(ledger) as db:excluded.update(row[0] for row in db.execute('SELECT project FROM receipts'))
    if research.exists():
        with readonly(research) as db:
            tables(db, {'wf_tasks', 'wf_subjects', 'wf_flows', 'wf_events', 'wf_reviews', 'wf_publications', 'wf_materials'})
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='dc_trash'").fetchone():excluded.update(row[0] for row in db.execute('SELECT project FROM dc_trash'))
            subjects = db.execute('SELECT s.project,s.kind,s.flow,f.name,f.type,f.created FROM wf_tasks t JOIN wf_subjects s ON s.project=t.project JOIN wf_flows f ON f.id=s.flow WHERE s.owner=? AND f.owner=? ORDER BY f.created DESC', (owner, owner)).fetchall()
            for s in subjects:
                pid = s['project']
                if pid in excluded:continue
                events = db.execute('SELECT * FROM wf_events WHERE project=? ORDER BY created,rowid', (pid,)).fetchall()
                reviews = {r['id']: dict(r) for r in db.execute('SELECT id,level,major,minor FROM wf_reviews WHERE project=?', (pid,))}
                history = replay(s['kind'], events, reviews)
                result['tasks'].append({'id': pid, 'flow': s['flow'], 'name': s['name'], 'kind': s['kind'], 'type': s['type'],
                                        'created': local_date(s['created']), 'history': history})
            for p in db.execute('SELECT p.*,f.name,s.kind,m.content FROM wf_publications p JOIN wf_subjects s ON s.project=p.project JOIN wf_flows f ON f.id=s.flow JOIN wf_materials m ON m.id=p.material WHERE s.owner=? AND f.owner=? ORDER BY p.created DESC,p.id', (owner, owner)):
                if p['project'] in excluded:continue
                content = json.loads(p['content'])
                fmt = '平台企划稿' if (p['artifact'] == 'document' and content.get('kind') == 'planning_center') else ('平台文档' if p['artifact'] == 'document' else '外部文档')
                result['publications'].append({'id': p['id'], 'project': p['project'], 'name': content.get('name') or p['name'],
                                               'taskName': p['name'], 'kind': p['kind'], 'version': f"V{p['major']}.{p['minor']}",
                                               'round': p['round'], 'date': local_date(p['created']), 'at': p['created'],
                                               'format': fmt, 'review': p['review']})
    planning = data / 'planning-center.sqlite3'
    if planning.exists():
        with readonly(planning) as db:
            tables(db, {'pc_projects', 'pc_exports'})
            for p in db.execute('SELECT e.id,e.project_id,e.filename,e.kind,e.slide_count,e.created,p.name FROM pc_exports e JOIN pc_projects p ON p.id=e.project_id WHERE e.owner=? AND p.owner=? ORDER BY e.created DESC,e.id', (owner, owner)):
                if p['project_id'] in excluded:continue
                result['production'].append({'id': p['id'], 'project': p['project_id'], 'name': p['name'], 'filename': p['filename'],
                                             'kind': p['kind'], 'pages': p['slide_count'], 'date': local_date(p['created'])})
    return result
