"""Administrator business service. Real owner checks are retained in ordinary APIs.

An authenticated management request grants only an internal, task-scoped context.
All business writes share the existing attached-database transaction and lock order.
"""
import base64
import hashlib
import json
import re
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone, timedelta, date
from pathlib import Path

from data_control_context import ADMIN, schema, move_to_trash
from research import Research, ResearchError, stamp, encode, unpack_version_content
from planning_center import PlanningCenterError
from review_schema import subject
from reviews import Reviews, ReviewError, reject_dossier, required
from unified_tasks import Tasks, TERMINAL, live, freeze_version
from task_progress import Progress, TZ

PREFIX = '/platform/v2/data-control'
UNSUPPORTED_DOSSIER = frozenset(('submit_review', 'withdraw_review', 'review_decision', 'review_correction',
                                 'revision_edit', 'output_replace', 'reopen', 'export_package', 'open_workbench'))
ACTIONS = ('edit_meta','pause','resume','archive','unarchive','submit_review',
           'withdraw_review','review_decision','review_correction','revision_edit',
           'output_replace','transfer','change_category','change_plan_date',
           'move_to_trash','restore_from_trash','purge_now','clean_process_export',
           'reopen','adopt','export_table','export_package','legacy_12dim_purge')
REASON_ACTIONS = {'review_correction','revision_edit','output_replace','transfer',
                  'move_to_trash','purge_now','reopen','adopt','legacy_12dim_purge'}
ACTION_LABELS={'edit_meta':'修改基础资料','pause':'暂停任务','resume':'恢复办理','archive':'归档任务','unarchive':'取消归档','submit_review':'代提交评审','withdraw_review':'代撤回评审','review_decision':'代办理评审','review_correction':'修改评审结论','revision_edit':'修订历史内容','output_replace':'修订正式成果','transfer':'转交任务','change_category':'修改产品类型','change_plan_date':'调整阶段计划','move_to_trash':'移入回收站','restore_from_trash':'恢复整条任务','purge_now':'彻底清理任务','clean_process_export':'清理过程文件','reopen':'直接重启任务','adopt':'纳入统一任务','export_table':'导出表格','export_package':'导出完整资料包','legacy_12dim_purge':'清理旧十二维资料','create_task':'代新建任务','view_detail':'查看详情','open_workbench':'打开业务工作台'}


def parse(value):
    return json.loads(value) if isinstance(value, str) else value


_HEX_ID_RE = re.compile(r'^[a-f0-9]{16,64}$', re.I)
_ISO_TS_RE = re.compile(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}')
_SKIP_KEYS = {
    'id', 'project', 'project_id', 'projectId', 'parent', 'parent_id', 'parentId',
    'position', 'revision', 'deleted', 'created', 'updated', 'createdAt', 'updatedAt',
    'payload', 'data', 'pptxBase64', 'media', 'assets', 'src', 'url', 'imageUrl',
    'type', 'kind', 'attrs', 'marks', 'code', 'layoutId', 'layoutType', 'pageEngine',
    'editorMode', 'v4SlideRef', 'guidance', 'defaultLayoutId', 'preset', 'templateId',
    'template_id', 'template_version', 'templateVersion', 'themePackId', 'chromeSpec',
    'icon', 'color', 'style', 'hash', 'owner', 'actor', 'planning_project_id', 'output',
    'outputMode', 'linkedPublication', 'externalFile', 'file', 'scope', 'mime', 'sizeBytes',
}


def _clean_line(s):
    s = re.sub(r'<[^>]+>', ' ', s or '')
    s = re.sub(r'\s+', ' ', s).strip()
    return s


def _prose_text(node):
    """Extract only human-written text from TipTap/ProseMirror JSON, skipping unfilled template tables."""
    if node is None:
        return ''
    if isinstance(node, str):
        return _clean_line(node)
    if isinstance(node, list):
        return ' '.join(p for p in (_prose_text(item) for item in node) if p)
    if not isinstance(node, dict):
        return ''
    ntype = node.get('type')
    if ntype == 'callout':
        attrs = node.get('attrs') if isinstance(node.get('attrs'), dict) else {}
        if attrs.get('researchInstructions') is True:
            snap = _clean_line(str(attrs.get('instructionSnapshot') or ''))
            inner = ' '.join(p for p in (_prose_text(child) for child in (node.get('content') or [])) if p)
            if not inner or (snap and inner == snap) or inner.startswith('填写要求'):
                return ''
            return inner
    if ntype == 'text':
        return _clean_line(node.get('text') or '')
    if ntype == 'table':
        rows = node.get('content') or []
        filled_rows = []
        for row in rows:
            if not isinstance(row, dict):
                continue
            cells = row.get('content') or []
            cell_texts = [_prose_text(c) for c in cells if isinstance(c, dict) and c.get('type') == 'tableCell']
            if any(cell_texts):
                all_texts = [_prose_text(c) for c in cells if isinstance(c, dict)]
                line = ' | '.join(t for t in all_texts if t)
                if line:
                    filled_rows.append(line)
        return '；'.join(filled_rows)
    if 'content' in node and isinstance(node['content'], list):
        parts = [_prose_text(child) for child in node['content']]
        return ' '.join(p for p in parts if p)
    return ''


def _planning_value_text(value):
    if isinstance(value, str):
        s = _clean_line(value)
        if not s or _HEX_ID_RE.match(s) or _ISO_TS_RE.match(s) or s.startswith(('http://', 'https://', 'data:', '/platform/')):
            return ''
        return s
    if isinstance(value, list):
        return ' '.join(p for p in (_planning_value_text(v) for v in value) if p)
    if isinstance(value, dict):
        parts = []
        for k, v in value.items():
            if k in _SKIP_KEYS:
                continue
            p = _planning_value_text(v)
            if p:
                parts.append(p)
        return ' '.join(parts)
    return ''


def _truncate(text_val, limit=120):
    s = _clean_line(text_val)
    return s if len(s) <= limit else s[:limit - 1].rstrip() + '…'


def summarize_content(raw, kind='research'):
    """Build clean structured overview + concise summaryText + clean full-text searchText."""
    if isinstance(raw, dict):
        from research_v2 import FORMAT
        if raw.get('kind') == 'dossier' or raw.get('format') == FORMAT:
            from dossier_material import chapter_text
            doc = raw.get('dossier', raw)
            chapters = list(chapter_text(doc))
            selected = next((f.get('name') for f in raw.get('attachments', [])
                             if f.get('id') == raw.get('artifact')), None)
            raw = dict(name=raw.get('name'), nodes=chapters)
            if selected and not any(n['content'] for n in chapters):
                raw['externalFile'] = dict(filename=selected)
        ext = raw.get('externalFile')
        if isinstance(ext, dict) and ext.get('filename'):
            fname = str(ext['filename'])
            return {
                'overview': {'unit': '文件', 'totalCount': 1, 'filledCount': 1,
                             'items': [{'title': fname, 'excerpt': '外部终版文件'}]},
                'summaryText': f'外部终版文件：{fname}',
                'searchText': fname,
            }
        if raw.get('file') and not raw.get('nodes') and not raw.get('slides') and not raw.get('sections'):
            fname = str(raw.get('filename') or raw.get('name') or '外部文件')
            return {
                'overview': {'unit': '文件', 'totalCount': 1, 'filledCount': 1,
                             'items': [{'title': fname, 'excerpt': '外部上传文件'}]},
                'summaryText': f'外部上传文件：{fname}',
                'searchText': fname,
            }
        if isinstance(raw.get('nodes'), list):
            nodes = raw['nodes']
            total = len(nodes)
            filled_items = []
            search_parts = []
            if raw.get('name'):
                search_parts.append(str(raw['name']))
            for n in nodes:
                if not isinstance(n, dict):
                    continue
                title = _clean_line(str(n.get('title') or ''))
                if title:
                    search_parts.append(title)
                body = _prose_text(n.get('content'))
                if body:
                    search_parts.append(body)
                    filled_items.append({'title': title or '未命名章节', 'excerpt': _truncate(body, 110)})
            filled = len(filled_items)
            if filled:
                preview = '；'.join(f"{it['title']}：{_truncate(it['excerpt'], 48)}" for it in filled_items[:3])
                summary = f'共 {total} 章，已填 {filled} 章 · {preview}'
            else:
                summary = f'共 {total} 章，暂无已填写正文。' if total else '暂无章节内容。'
            return {
                'overview': {'unit': '章', 'totalCount': total, 'filledCount': filled, 'items': filled_items[:5]},
                'summaryText': summary,
                'searchText': ' '.join(search_parts),
            }
        pages = raw.get('slides') if isinstance(raw.get('slides'), list) else raw.get('sections') if isinstance(raw.get('sections'), list) else None
        if pages is not None:
            active_pages = [p for p in pages if isinstance(p, dict) and p.get('enabled', True) is not False]
            total = len(active_pages)
            filled_items = []
            search_parts = []
            if raw.get('name'):
                search_parts.append(str(raw['name']))
            for p in active_pages:
                title = _clean_line(str(p.get('title') or p.get('chapter') or ''))
                if title:
                    search_parts.append(title)
                clone = {k: v for k, v in p.items() if k not in ('title', 'chapter', 'enabled')}
                body = _planning_value_text(clone)
                if body:
                    search_parts.append(body)
                    filled_items.append({'title': title or '未命名页面', 'excerpt': _truncate(body, 110)})
            filled = len(filled_items)
            if filled:
                preview = '；'.join(f"{it['title']}：{_truncate(it['excerpt'], 48)}" for it in filled_items[:3])
                summary = f'共 {total} 页，已填 {filled} 页 · {preview}'
            else:
                summary = f'共 {total} 页，暂无已填写正文。' if total else '暂无页面内容。'
            return {
                'overview': {'unit': '页', 'totalCount': total, 'filledCount': filled, 'items': filled_items[:5]},
                'summaryText': summary,
                'searchText': ' '.join(search_parts),
            }
    plain = _planning_value_text(raw)
    if plain:
        return {
            'overview': {'unit': '项', 'totalCount': 1, 'filledCount': 1,
                         'items': [{'title': '正文摘要', 'excerpt': _truncate(plain, 140)}]},
            'summaryText': _truncate(plain, 180),
            'searchText': plain,
        }
    return {
        'overview': {'unit': '章' if kind == 'research' else '页', 'totalCount': 0, 'filledCount': 0, 'items': []},
        'summaryText': '暂无已填写正文。',
        'searchText': '',
    }


def minutes_text(value):
    m = parse(value)
    if isinstance(m, dict):
        parts = [_clean_line(str(m.get(k) or '')) for k in ('body', 'attendees', 'date')]
        return ' '.join(p for p in parts if p)
    return _planning_value_text(m)


def text(value):
    return summarize_content(value)['summaryText']


def future(hours):
    return (datetime.now(timezone.utc)+timedelta(hours=hours)).isoformat()


class DataControl:
    def __init__(self, data, identity):
        self.data = Path(data)
        self.identity = identity
        self.store = Reviews(self.data)
        self.tasks = Tasks(self.store)
        self.research = Research(self.data/'research.sqlite3')
        with self.store.db() as db:
            schema(db)
            db.execute('CREATE TABLE IF NOT EXISTS pc.dc_project_assets(project TEXT NOT NULL,kind TEXT NOT NULL,asset TEXT NOT NULL,PRIMARY KEY(project,kind,asset))')
        from data_control_maintenance import Maintenance
        self.maintenance = Maintenance(self)

    def accounts(self, token):
        return {a['id']:a for a in self.identity.list_accounts(token)}

    def actor(self, aid):
        with self.identity.db() as db:
            row = db.execute('SELECT * FROM account WHERE id=?',(aid,)).fetchone()
            if not row: raise ReviewError('管理员身份已失效。',403)
            a = dict(row)
            if a['role']!='admin' or not a['active'] or a.get('must_change_password') or a.get('departed_at') or a.get('deleted_at'):
                raise ReviewError('管理员权限已撤销，未开始的操作已停止。',403)
            return self.identity.public(row)

    @contextmanager
    def scope(self, actor, projects):
        current = self.actor(actor['id'])
        token = ADMIN.set({'actor':current,'projects':set(projects)})
        try:
            with self.store.db() as db:
                yield db
        finally: ADMIN.reset(token)

    def owner(self, account):
        profile = account.get('profile') or {}
        status = 'unknown' if account.get('unmatched') else 'deleted' if account.get('deleted_at') else 'departed' if account.get('departed_at') else 'disabled' if not account.get('active') else 'active'
        return {'accountId':account['id'],'name':account['name'],'login':account.get('login',''),
                'department':'、'.join(d.get('path') or d['name'] for d in profile.get('departments',[])) or ('本地账号' if account.get('login_method')=='password' else '未记录'),
                'accountStatus':status,'qualifiedKinds':['research','planning'] if status=='active' and ('bg' in account.get('modules',[]) or account['role']=='admin') else []}

    def recipient(self, accounts, aid, kind):
        if aid not in accounts or kind not in self.owner(accounts[aid])['qualifiedKinds']:
            raise ReviewError('接收人须为正常且具备对应业务资格的账号。',422)
        return accounts[aid]

    def source(self, db, pid):
        if hasattr(self,'maintenance') and pid in self.maintenance.tombstones:
            raise ReviewError('该任务已彻底删除，不得从旧副本恢复。',410)
        s = subject(db,pid)
        if s:
            if s['kind']=='planning' and s.get('engine')!='planning_center':
                raise ReviewError('旧十二维仅允许专项清理，不纳入当前业务管理。',410)
            row = db.execute('SELECT * FROM research_projects WHERE id=?',(pid,)).fetchone() if s['kind']=='research' else db.execute('SELECT * FROM pc_projects WHERE id=?',(pid,)).fetchone()
            if not row: raise ReviewError('业务正文缺失，不能将不完整资料视为正常任务。',409)
            return s,dict(row)
        r = db.execute('SELECT * FROM research_projects WHERE id=?',(pid,)).fetchone()
        if r: return {'project':pid,'owner':r['owner'],'kind':'research','state':'content','major':1,'minor':0,'revision':r['revision'],'archived':0,'unified':False},dict(r)
        r = db.execute('SELECT * FROM pc_projects WHERE id=?',(pid,)).fetchone()
        if r: return {'project':pid,'owner':r['owner'],'kind':'planning','state':'content','major':1,'minor':0,'revision':r['revision'],'archived':r['archived'],'unified':False,'engine':'planning_center'},dict(r)
        raise ReviewError('任务不存在或已彻底删除。',404)

    def revision(self, db, pid):
        s,p = self.source(db,pid)
        parts = [s,p]
        if s.get('engine') == 'dossier':
            name_row = db.execute('SELECT name_revision FROM research_dossiers WHERE project=?', (pid,)).fetchone()
            if not name_row:
                raise ReviewError('调研正文缺失。')
            parts.append(name_row[0])
        for sql in (
            'SELECT id,revision,updated,deleted FROM research_nodes WHERE project=? ORDER BY id',
            'SELECT id,revision,updated FROM pc_sections WHERE project_id=? ORDER BY id',
            'SELECT id,revision,status,minutes,draft FROM wf_reviews WHERE project=? ORDER BY id',
            'SELECT * FROM wf_tasks WHERE project=?', 'SELECT * FROM dc_trash WHERE project=?',
            'SELECT stage,due,revision FROM wf_plans WHERE project=? ORDER BY stage',
            'SELECT id FROM dc_history WHERE project=? ORDER BY id',
            'SELECT p.id,r.number,o.invalid FROM wf_publications p LEFT JOIN dc_output_revisions r ON r.publication=p.id LEFT JOIN dc_output_state o ON o.publication=p.id WHERE p.project=? ORDER BY p.id,r.number',
        ):
            parts.append([dict(r) for r in db.execute(sql,(pid,))])
        return int(hashlib.sha256(encode(parts).encode()).hexdigest()[:13],16)

    def audit(self, db, actor, pid, action, reason='', before=None, after=None):
        db.execute('INSERT INTO dc_events VALUES(?,?,?,?,?,?,?,?,?)',
                   (secrets.token_hex(16),pid,actor['id'],action,reason,encode(before or {}),encode(after or {}),stamp(),'success'))

    def history(self, db, actor, pid, kind, oid, before, after, reason):
        hid = secrets.token_hex(16)
        db.execute('INSERT INTO dc_history VALUES(?,?,?,?,?,?,?,?,?)',
                   (hid,pid,kind,oid,encode(before),encode(after),actor['id'],reason,stamp()))
        return hid

    def content(self, db, s):
        if s.get('unified'): return live(self.store,db,s)
        if s['kind']=='research': return self.research.get(s['owner'],s['project'])
        return self.store.pc.get_project({'id':s['owner'],'role':'user'},s['project'])

    def task_record(self, db, pid, accounts):
        s,p = self.source(db,pid)
        a = accounts.get(s['owner'])
        if not a:a={'id':s['owner'],'name':'身份未匹配','login':'','role':'user','modules':[],'active':False,'unmatched':True}
        owner = self.owner(a)
        trash = db.execute('SELECT * FROM dc_trash WHERE project=?',(pid,)).fetchone()
        flow = db.execute('SELECT * FROM wf_flows WHERE id=?',(s.get('flow'),)).fetchone()
        archived = bool(db.execute('SELECT 1 FROM wf_research_archives WHERE project=? UNION ALL SELECT 1 FROM wf_planning_archives WHERE project=?',(pid,pid)).fetchone())
        stage = 'archived' if archived else 'paused' if s['archived'] else 'completed' if s['state'] in TERMINAL else {'internal':'internal_review','final':'final_review'}.get(s['state'],'researching' if s['kind']=='research' else 'planning')
        due = None
        if flow:
            event = db.execute("SELECT id FROM wf_events WHERE project=? AND action IN ('created','submit','decision','reopen','withdraw') ORDER BY created DESC,rowid DESC LIMIT 1",(pid,)).fetchone()
            plan = db.execute('SELECT due FROM wf_plans WHERE project=? AND stage=?',(pid,event[0] if event else 'initial')).fetchone()
            due = plan[0] if plan else None
        today = datetime.now(TZ).date()
        overdue = max(0,(today-date.fromisoformat(due)).days) if due and stage not in ('paused','archived','completed') and not trash else 0
        snapshots = []
        for r in db.execute('SELECT * FROM wf_business_versions WHERE project=? ORDER BY major DESC,minor DESC',(pid,)):
            ver_info = summarize_content(parse(r['content']), s['kind'])
            snapshots.append({'id':f"{pid}:{r['major']}.{r['minor']}",'businessVersion':f"V{r['major']}.{r['minor']}",'taskRound':r['round'],'isCurrent':False,'updatedAt':r['created'],'updatedBy':'历史未记录','adminRevised':False,'contentSummary':ver_info['summaryText'],'contentOverview':ver_info['overview']})
        if s.get('engine') == 'dossier':
            row = db.execute('SELECT content FROM research_dossiers WHERE project=?', (pid,)).fetchone()
            if not row:
                raise ReviewError('调研正文缺失。')
            current = parse(row[0])
            raw = dict(kind='dossier', name=p['name'], dossier=current)
        else:
            raw = self.content(db,s)
        cur_info = summarize_content(raw, s['kind'])
        snapshots.insert(0,{'id':pid+':current','businessVersion':f"V{s['major']}.{s['minor']}",'taskRound':s.get('round',1),'isCurrent':True,'updatedAt':p['updated'],'updatedBy':'未记录','adminRevised':False,'contentSummary':cur_info['summaryText'],'contentOverview':cur_info['overview']})
        meta = db.execute('SELECT * FROM dc_meta WHERE project=?',(pid,)).fetchone()
        def name(aid): return accounts.get(aid,{}).get('name','未记录')
        actions = list(ACTIONS[:])
        disabled = {}
        if trash: actions = ['restore_from_trash','purge_now','export_package']
        else:
            actions = [x for x in actions if x not in ('restore_from_trash','purge_now','legacy_12dim_purge')]
            actions.append('open_workbench')
            if stage!='paused': actions.remove('resume')
            if stage=='paused' or stage in ('completed','archived'): actions.remove('pause')
            if stage not in ('completed','archived'): actions.remove('archive'); actions.remove('reopen')
            if stage!='archived': actions.remove('unarchive')
            if s.get('unified'): actions.remove('adopt')
            else:
                for action in ('submit_review','withdraw_review','review_decision','reopen','change_plan_date','pause','resume','archive','unarchive'):
                    if action in actions: actions.remove(action)
                    disabled[action]='请先明确纳入统一任务，再办理此操作。'
            if s['state']!='content' or s['archived']:
                if 'submit_review' in actions:actions.remove('submit_review')
            pending=db.execute("SELECT level FROM wf_reviews WHERE project=? AND status='pending'",(pid,)).fetchone()
            if not pending or pending[0]!='internal' or s['archived']:
                if 'withdraw_review' in actions:actions.remove('withdraw_review')
            if not pending or s['archived']:
                if 'review_decision' in actions:actions.remove('review_decision')
        if s.get('engine') == 'dossier':
            actions = [action for action in actions if action not in UNSUPPORTED_DOSSIER]
            disabled.update(dict.fromkeys(UNSUPPORTED_DOSSIER, '此操作尚未适配正式长卷。'))
        counts = db.execute('SELECT count(*) FROM wf_publications WHERE project=?',(pid,)).fetchone()[0]
        last = db.execute('SELECT actor FROM dc_events WHERE project=? ORDER BY created DESC,rowid DESC LIMIT 1',(pid,)).fetchone()
        pin = db.execute('SELECT * FROM dc_pins WHERE project=?',(pid,)).fetchone()
        return {'id':pid,'title':flow['name'] if flow else p['name'],'kind':s['kind'],'category':flow['type'] if flow else 'single','unlinked':not bool(s.get('unified')),'unlinkedSourceLabel':'独立资料' if not s.get('unified') else None,'owner':owner,
                'creatorName':name(meta['creator']) if meta else '未记录','creatorStatus':'active' if meta and meta['creator'] in accounts else 'unknown','originalOwnerName':name(meta['original_owner']) if meta else '未记录','originalOwnerStatus':'active' if meta and meta['original_owner'] in accounts else 'unknown','lastActorName':name(last[0]) if last else '未记录',
                'stage':stage,'businessVersion':f"V{s['major']}.{s['minor']}",'taskRound':s.get('round',1),'concurrencyRevision':self.revision(db,pid),'planDate':due,'overdueDays':overdue,'createdAt':p['created'],'updatedAt':p['updated'],
                'linkedResearchTitle':_clean_line(str(parse(pin['snapshot']).get('name',''))) if pin else None,'linkedResearchId':pin['publication'] if pin else None,'outputCount':counts,'hasFormalOutput':bool(counts),'hasPostReviewEdit':bool(db.execute("SELECT 1 FROM wf_reviews WHERE project=? AND status='submitted' AND submitted<?",(pid,p['updated'])).fetchone()),
                'bodyExcerpt':cur_info['summaryText'],'contentOverview':cur_info['overview'],'searchableText':cur_info['searchText'],'minutesExcerpt':' '.join(p_txt for p_txt in (minutes_text(r[0]) for r in db.execute('SELECT minutes FROM wf_reviews WHERE project=? AND minutes IS NOT NULL',(pid,))) if p_txt), 'versions':snapshots,'allowedActions':actions,'disabledReasons':disabled}

    def review_record(self, db, r, tasks, accounts):
        t = tasks[r['project']]
        m = parse(r['minutes'] or r['draft'] or '{}')
        revisions = [{'id':h['id'],'editedAt':h['created'],'actorName':accounts.get(h['actor'],{}).get('name','未记录'),'scope':parse(h['after_content']).get('scope','history_only'),'beforeSummary':text(parse(h['before_content'])),'afterSummary':text(parse(h['after_content'])),'reason':h['reason']} for h in db.execute("SELECT * FROM dc_history WHERE object_type='review' AND object_id=? ORDER BY created",(r['id'],))]
        status = 'pending' if r['status']=='pending' else 'superseded' if r['status']=='superseded' else 'withdrawn' if r['status']!='submitted' else 'passed' if m.get('outcome')=='pass' else 'failed'
        return {'id':r['id'],'taskId':r['project'],'taskTitle':t['title'],'kind':t['kind'],'owner':t['owner'],'level':r['level'],'businessVersion':f"V{r['major']}.{r['minor']}",'taskRound':t['taskRound'],'concurrencyRevision':t['concurrencyRevision'],'status':status,'disposition':{'final':'to_final','planning':'to_planning'}.get(m.get('disposition'),m.get('disposition')),'reviewDate':m.get('date'),'submittedAt':r['submitted'],'isCurrentEffective':r['status'] in ('pending','submitted') and f"V{r['major']}.{r['minor']}"==t['businessVersion'],'supersededByOverride':r['status']=='superseded','adminCorrected':bool(revisions),'hasPostReviewEdit':t['hasPostReviewEdit'],'attendees':m.get('attendees',''),'minutesText':m.get('body',''),'materialLabel':'评审固化材料' if r['material'] else '对应业务版本','originalBasisNote':'历史办理依据及管理员更正在修改记录中分别保留。','revisions':revisions}

    def material(self, db, publication, number=None):
        r = db.execute('SELECT * FROM dc_output_revisions WHERE publication=?'+(' AND number=?' if number is not None else '')+' ORDER BY number DESC LIMIT 1', (publication,number) if number is not None else (publication,)).fetchone()
        p = db.execute('SELECT * FROM wf_publications WHERE id=?',(publication,)).fetchone()
        if not p: raise ReviewError('成果不存在。',404)
        mid = r['material'] if r else p['material']
        row = db.execute('SELECT content FROM wf_materials WHERE id=?',(mid,)).fetchone()
        if not row: raise ReviewError('成果材料缺失。',409)
        return dict(p),dict(r) if r else {'number':1,'material':mid,'reviewed':1,'created':p['created']},parse(row[0])

    def outputs(self, db, tasks, accounts):
        result=[]
        for p in db.execute('SELECT * FROM wf_publications ORDER BY created DESC'):
            if p['project'] not in tasks: continue
            t=tasks[p['project']];_,revision,raw=self.material(db,p['id'])
            from data_control_http import rewrite_resources
            raw=rewrite_resources(raw,t['id'])
            state=db.execute('SELECT invalid FROM dc_output_state WHERE publication=?',(p['id'],)).fetchone()
            latest_row=db.execute('SELECT id FROM wf_publications p WHERE project=? AND NOT EXISTS(SELECT 1 FROM dc_output_state o WHERE o.publication=p.id AND o.invalid=1) ORDER BY created DESC,rowid DESC LIMIT 1',(p['project'],)).fetchone()
            latest=latest_row[0] if latest_row else None
            refs=[]
            for pin in db.execute('SELECT * FROM dc_pins WHERE publication=?',(p['id'],)):
                ref=tasks.get(pin['project'])
                if ref: refs.append({'taskId':ref['id'],'taskTitle':ref['title'],'ownerName':ref['owner']['name'],'pinnedRevision':pin['number'],'hasNewerRevision':pin['number']<revision['number'],'sourceInvalidated':bool(state and state[0]),'sourceDeleted':pin['source_state']=='deleted'})
            from dossier_material import frozen_output
            external=frozen_output(db, revision['material'], raw) or raw.get('externalFile') or {}
            if not external and raw.get('file'):
                match=re.search(r'/files/([a-f0-9]{32})/',raw['file'])
                f=db.execute('SELECT * FROM wf_files WHERE id=? AND material=?',(match[1],revision['material'])).fetchone() if match else None
                if f:external={'id':f['id'],'filename':f['filename'],'mime':f['mime'],'sizeBytes':len(f['payload'])}
            if external:
                fmt = Path(external.get('filename', '')).suffix.lstrip('.').lower() or 'other'
            else:
                fmt = 'platform_research' if t['kind'] == 'research' else 'platform_planning'
            if fmt not in ('platform_research','platform_planning','pptx','pdf','docx','zip'):fmt='other'
            out_info = summarize_content(raw, t['kind'])
            result.append({'id':p['id'],'name':t['title'],'partition':'formal','kind':t['kind'],'taskId':t['id'],'taskTitle':t['title'],'owner':t['owner'],'format':fmt,'fileSizeLabel':str(external.get('sizeBytes','')),'businessVersion':f"V{p['major']}.{p['minor']}",'outputRevision':revision['number'],'concurrencyRevision':t['concurrencyRevision'],'validity':'invalidated' if state and state[0] else 'latest' if latest==p['id'] else 'historical','adminRevisedUnreviewed':not bool(revision['reviewed']),'publishedAt':p['created'],'updatedAt':revision['created'],'linkedReviewId':p['review'],'previewSummary':out_info['summaryText'],'contentOverview':out_info['overview'],'searchableText':out_info['searchText'],'revisionHistory':[{'revisionNumber':r['number'],'createdAt':r['created'],'actorName':accounts.get(r['actor'],{}).get('name','未记录'),'adminRevised':not bool(r['reviewed']),'reviewed':bool(r['reviewed']),'linkedReviewId':p['review'],'note':r['note']} for r in db.execute('SELECT * FROM dc_output_revisions WHERE publication=? ORDER BY number DESC',(p['id'],))],'references':refs,'snapshot':raw,'downloadUrl':PREFIX+'/outputs/'+p['id']+'/download'})
        for r in db.execute('SELECT * FROM pc_exports ORDER BY created DESC'):
            t=tasks.get(r['project_id'])
            if not t: continue
            result.append({'id':'process:'+r['id'],'name':r['filename'],'partition':'process','kind':'planning','taskId':t['id'],'taskTitle':t['title'],'owner':t['owner'],'format':Path(r['filename']).suffix.lstrip('.') or 'pptx','fileSizeLabel':str(r['size_bytes']),'businessVersion':t['businessVersion'],'outputRevision':1,'concurrencyRevision':t['concurrencyRevision'],'validity':'latest','adminRevisedUnreviewed':True,'publishedAt':None,'updatedAt':r['created'],'linkedReviewId':None,'previewSummary':r['note'],'revisionHistory':[],'references':[],'downloadUrl':PREFIX+'/outputs/process:'+r['id']+'/download'})
        for r in db.execute('SELECT f.*,n.project FROM research_files f JOIN research_nodes n ON n.id=f.node ORDER BY f.created DESC'):
            t=tasks.get(r['project'])
            if not t or Path(r['filename']).suffix.lower() in ('.png','.jpg','.jpeg','.svg','.webp','.gif','.avif'):continue
            fmt=Path(r['filename']).suffix.lower().lstrip('.')
            result.append({'id':'process:research:'+r['id'],'name':r['filename'],'partition':'process','kind':'research','taskId':t['id'],'taskTitle':t['title'],'owner':t['owner'],'format':fmt if fmt in ('pptx','pdf','docx','zip') else 'other','fileSizeLabel':str(r['size']),'businessVersion':t['businessVersion'],'outputRevision':1,'concurrencyRevision':t['concurrencyRevision'],'validity':'latest','adminRevisedUnreviewed':True,'publishedAt':None,'updatedAt':r['created'],'linkedReviewId':None,'previewSummary':'调研上传文件，是否正式发布以正式成果记录为准。','revisionHistory':[],'references':[],'downloadUrl':PREFIX+'/outputs/process:research:'+r['id']+'/download'})
        return result

    def snapshot(self, actor, accounts):
        ids=[]
        with self.store.db() as db:
            ids=[r[0] for r in db.execute("SELECT id FROM research_projects WHERE deleted=0 UNION SELECT id FROM pc_projects WHERE deleted=0") if r[0] not in self.maintenance.tombstones]
        with self.scope(actor,ids) as db:
            accounts=dict(accounts)
            for pid in ids:
                state,_=self.source(db,pid)
                if state['owner'] not in accounts:accounts[state['owner']]={'id':state['owner'],'name':'身份未匹配','login':'','role':'user','modules':[],'active':False,'unmatched':True}
            all_tasks={pid:self.task_record(db,pid,accounts) for pid in ids}
            recycled={r['project']:dict(r) for r in db.execute('SELECT * FROM dc_trash')}
            tasks={pid:t for pid,t in all_tasks.items() if pid not in recycled}
            reviews=[self.review_record(db,r,tasks,accounts) for r in db.execute('SELECT * FROM wf_reviews ORDER BY created DESC,rowid DESC') if r['project'] in tasks]
            outputs=self.outputs(db,tasks,accounts)
            trash=[{'id':pid,'taskId':pid,'originalTitle':t['title'],'kind':t['kind'],'hadFormalOutput':t['hasFormalOutput'],'owner':t['owner'],'deletedBy':accounts.get(recycled[pid]['actor'],{}).get('name','未记录'),'deletedAt':recycled[pid]['deleted'],'purgeAt':recycled[pid]['purge'],'remainingHours':max(0,(datetime.fromisoformat(recycled[pid]['purge'])-datetime.now(timezone.utc)).total_seconds()/3600),'deleteReason':recycled[pid]['reason'],'assetSummary':'整条任务、业务版本、评审、成果与专属附件','referenceImpactSummary':'其他独立任务保留自有内容及固定材料','cleanupStatus':'scheduled','executionId':None,'concurrencyRevision':t['concurrencyRevision']} for pid,t in all_tasks.items() if pid in recycled]
            events=self.events(db,accounts)
            executions=self.executions(db,accounts)
            legacy_ids={r[0] for r in db.execute("SELECT s.project FROM wf_subjects s LEFT JOIN wf_tasks t ON t.project=s.project WHERE s.kind='planning' AND coalesce(t.engine,'')<>'planning_center'")}|{r[0] for r in db.execute('SELECT id FROM planning.projects')}
            legacy=len(legacy_ids)
            run=db.execute('SELECT status FROM dc_legacy_runs ORDER BY created DESC LIMIT 1').fetchone()
            return {'mode':'real','loadedAt':stamp(),'owners':[self.owner(a) for a in accounts.values()],'tasks':list(tasks.values()),'reviews':reviews,'outputs':outputs,'trash':trash,'events':events,'executions':executions,'legacy12DimStatus':{'supported':True,'executed':bool(run and run[0]=='completed'),'count':legacy,'summary':f'待清理旧十二维资料 {legacy} 项' if legacy else '未发现待清理旧十二维资料','scopeNote':'独立一次性清理；当前企划中心资料不属于此范围。'},'capabilities':[], 'realNotice':''}

    def events(self,db,accounts):
        rows=[{'id':r['id'],'actorName':accounts.get(r['actor'],{}).get('name','未记录'),'targetId':r['project'],'targetLabel':(parse(r['before_content']).get('title') or parse(r['after_content']).get('title') or r['project']),'targetType':'task','action':r['action'],'actionLabel':ACTION_LABELS.get(r['action'],r['action']),'scopeLabel':'管理员受权操作','reason':r['reason'],'occurredAt':r['created'],'result':r['result'],'isMinimalPurgeReceipt':False,'beforeSummary':text(parse(r['before_content'])),'afterSummary':text(parse(r['after_content']))} for r in db.execute('SELECT * FROM dc_events ORDER BY created DESC,rowid DESC')]
        with sqlite3.connect(self.maintenance.ledger) as ledger:
            ledger.row_factory=sqlite3.Row
            for r in ledger.execute("SELECT * FROM receipts WHERE status='completed'"):
                rows.append({'id':'receipt:'+r['project'],'actorName':accounts.get(r['actor'],{}).get('name','未记录'),'targetId':r['project'],'targetLabel':r['project'],'targetType':'task','action':'purge_now','actionLabel':'彻底清理完成','scopeLabel':'最小清理凭证','reason':'','occurredAt':r['created'],'result':'success','isMinimalPurgeReceipt':True,'cleanedCount':1})
        return sorted(rows,key=lambda r:r['occurredAt'],reverse=True)

    def executions(self,db,accounts):
        result=[]
        for r in db.execute('SELECT * FROM dc_operations ORDER BY created DESC,rowid DESC'):
            payload=parse(r['payload']);res=parse(r['result'])
            result.append({'id':r['id'],'kind':'purge' if r['action']=='purge_now' else 'export_package' if r['action'] in ('export_package','export_table') else 'legacy_12dim' if r['action']=='legacy_12dim_purge' else 'batch','title':ACTION_LABELS.get(r['action'],r['action']),'targetSummary':str(len(payload.get('targets',[])))+'项','actorName':accounts.get(r['actor'],{}).get('name','系统'),'startedAt':r['created'],'updatedAt':r['updated'],'status':r['status'],'summaryText':res.get('message','已受理，等待执行'),'itemResults':res.get('items',[]),'canRetryFailed':r['status'] in ('failed','partial_failed'),'canRecheckUnknown':r['status'] in ('queued','running','unknown'),'serverCarriers':res.get('serverCarriers',[]),'clientCarriers':res.get('clientCarriers',[]),'downloadReady':bool(res.get('downloadUrl')),'downloadUrl':res.get('downloadUrl')})
        for cleanup in db.execute('SELECT * FROM dc_cleanup ORDER BY created DESC'):
            detail=parse(cleanup['detail']);status=cleanup['status']
            clients=[]
            for c in db.execute('SELECT c.* FROM dc_clients c JOIN dc_client_projects p ON p.client=c.id AND p.account=c.account WHERE p.project=?',(cleanup['project'],)):
                receipt=db.execute('SELECT 1 FROM dc_client_receipts WHERE client=? AND account=? AND project=?',(c['id'],c['account'],cleanup['project'])).fetchone()
                clients.append({'id':c['id'],'group':'client_local','label':'已知客户端','plainStatusNote':'已确认清理' if receipt else '待上线核对，不能确认本机副本已清除','status':'completed' if receipt else 'waiting_online','technicalDetail':''})
            result.append({'id':'cleanup:'+cleanup['project'],'kind':'purge','title':'整任务彻底清理','targetSummary':cleanup['project'],'actorName':accounts.get(cleanup['actor'],{}).get('name','系统'),'startedAt':cleanup['created'],'updatedAt':cleanup['created'],'status':status,'summaryText':detail.get('message','服务器及登记备份已核验；客户端确认独立显示。' if status=='completed' else '清理尚未完成。'),'itemResults':[{'targetId':cleanup['project'],'targetLabel':cleanup['project'],'status':'success' if status=='completed' else 'failed' if status=='failed' else 'unknown','message':detail.get('message','请核对分项状态。')}],'canRetryFailed':status=='failed','canRecheckUnknown':status in ('queued','running'),'serverCarriers':detail.get('serverCarriers',[]),'clientCarriers':clients,'technicalDiagnostics':'\n'.join(c.get('technicalDetail','') for c in detail.get('serverCarriers',[]) if c.get('technicalDetail'))})
        for operation in result:
            if operation['kind']=='purge' and not operation['id'].startswith('cleanup:'):
                op=db.execute('SELECT payload FROM dc_operations WHERE id=?',(operation['id'],)).fetchone()
                statuses=[db.execute('SELECT status FROM dc_cleanup WHERE project=?',(t['project'],)).fetchone() for t in parse(op[0]).get('targets',[])]
                if any(r and r[0]=='failed' for r in statuses):operation.update(status='failed',canRetryFailed=True,summaryText='至少一项彻底清理失败，请打开清理执行详情核对。')
                elif any(r and r[0] in ('queued','running') for r in statuses):operation.update(status='running',summaryText='已提交清理，在线资料与备份仍在核验。')
        for run in db.execute('SELECT * FROM dc_legacy_runs'):
            result.append({'id':'legacy:'+run['id'],'kind':'legacy_12dim','title':'旧十二维一次性清理','targetSummary':str(len(parse(run['targets'])))+'项','actorName':accounts.get(run['actor'],{}).get('name','未记录'),'startedAt':run['created'],'updatedAt':run['created'],'status':run['status'],'summaryText':'各目标的服务器、备份与客户端确认分别见清理详情。','itemResults':[{'targetId':pid,'targetLabel':pid,'status':'success' if db.execute("SELECT 1 FROM dc_cleanup WHERE project=? AND status='completed'",(pid,)).fetchone() else 'unknown','message':'见对应清理执行详情'} for pid in parse(run['targets'])],'canRetryFailed':run['status']=='failed','canRecheckUnknown':run['status'] in ('queued','running')})
        return sorted(result,key=lambda r:r['startedAt'],reverse=True)

    def create(self, actor, accounts, body):
        kind=body.get('kind');recipient=self.recipient(accounts,body.get('ownerId'),kind)
        with self.scope(actor,[]) as db:
            item=self.tasks.create(recipient['id'],{'name':body.get('title') or body.get('name'),'kind':kind,'type':body.get('category') or body.get('type','single'),**{k:v for k,v in body.items() if k in ('templateId','preset','link')}},account=recipient)
            pid=item.get('project') or item.get('id')
            db.execute('INSERT INTO dc_meta VALUES(?,?,?,?)',(pid,actor['id'],recipient['id'],stamp()))
            self.audit(db,actor,pid,'create_task',after={'title':body.get('title') or body.get('name')})
            if body.get('planDate'): self.apply(db,actor,accounts,pid,'change_plan_date',{'planDate':body['planDate']},'')
            return {'ok':True,'message':'任务已创建。','taskId':pid}

    def resolve_target(self,db,tid):
        if tid.startswith('process:research:'):
            r=db.execute('SELECT n.project FROM research_files f JOIN research_nodes n ON n.id=f.node WHERE f.id=?',(tid[17:],)).fetchone()
            if r:return r[0]
        for table in ('wf_reviews','wf_publications'):
            r=db.execute('SELECT project FROM '+table+' WHERE id=?',(tid,)).fetchone()
            if r:return r[0]
        if tid.startswith('process:'):
            r=db.execute('SELECT project_id FROM pc_exports WHERE id=?',(tid[8:],)).fetchone()
            if r:return r[0]
        return tid

    def preflight(self,actor,accounts,body):
        action=body.get('action')
        if action not in ACTIONS: raise ReviewError('管理操作无效。',422)
        targets=body.get('targets') or [{'id':x} for x in body.get('targetIds',[])]
        if not isinstance(targets,list) or not targets or len(targets)>10000: raise ReviewError('请选择操作对象。',422)
        if any(not isinstance(target,dict) or not isinstance(target.get('id'),str) or not target['id'] for target in targets):raise ReviewError('操作对象标识无效。',422)
        if len({x.get('id') for x in targets})!=len(targets): raise ReviewError('对象重复。',422)
        params=body.get('params') or body.get('extra') or {}
        out=[];bound=[]
        with self.store.db() as db:
            pids=[self.resolve_target(db,x['id']) for x in targets]
        with self.scope(actor,pids) as db:
            for target,pid in zip(targets,pids):
                try:
                    task=self.task_record(db,pid,accounts);rev=task['concurrencyRevision']
                    if db.execute('SELECT 1 FROM dc_trash WHERE project=?',(pid,)).fetchone() and action not in ('restore_from_trash','purge_now','export_package'):
                        raise ReviewError('回收中的业务资料整体冻结，请先恢复任务。')
                    if target.get('concurrencyRevision',rev)!=rev: raise ReviewError('内容或状态已变化，请重新核对。')
                    if action in UNSUPPORTED_DOSSIER:
                        reject_dossier(subject(db, pid) or {})
                    if action not in task['allowedActions'] and action not in ('review_correction','revision_edit','output_replace','clean_process_export','review_decision'):
                        raise ReviewError(task['disabledReasons'].get(action,'当前任务不支持此操作。'))
                    if action=='transfer':
                        self.recipient(accounts,params.get('recipientId'),task['kind'])
                        if params['recipientId']==task['owner']['accountId']:raise ReviewError('接收人已是当前负责人，无需转交。',422)
                    eligible=True;reason='';label=task['title']
                except ReviewError as err: eligible=False;reason=str(err);rev=0;label=target['id']
                out.append({'id':target['id'],'label':label,'ownerName':accounts.get(self.source(db,pid)[0]['owner'],{}).get('name','未记录') if eligible else '未记录','concurrencyRevision':rev,'eligible':eligible,'reason':reason,'afterSummary':ACTION_LABELS.get(action,action)})
                bound.append({'id':target['id'],'project':pid,'revision':rev,'eligible':eligible})
            pf=secrets.token_hex(16);expires=future(1/12)
            payload={'action':action,'targets':bound,'params':params}
            db.execute('INSERT INTO dc_preflights VALUES(?,?,?,?)',(pf,actor['id'],expires,encode(payload)))
        impacts={
            'transfer':['整条任务、内容、历史与附件一并转交。','原负责人失去普通业务入口和旧链接的访问及保存权限。','历史署名保留；已有固定引用继续使用原材料。'],
            'move_to_trash':['整条任务进入回收站，普通入口停止访问和保存。','管理员可在删除后168小时内整体恢复，计划日期不顺延。','原临时下载包失效；到期自动彻底清理。'],
            'restore_from_trash':['恢复删除前的负责人、阶段、内容、评审及成果。','保留原计划日期，回收期间不计实际办理等待时间。','其他来源当前已失效或删除时，保留本任务副本并如实提示。'],
            'purge_now':['清理开始后不可恢复，包含正文、附件、历史和相关日志副本。','核验在线资料、专属文件及登记备份；无法净化的载体明确报失败。','其他任务的自有内容与固定副本保留，客户端清理确认单独显示。'],
            'output_replace':['新增正式成果修订，并标记未经重新评审。','原成果及已存在的固定引用保留，不静默替换其他任务内容。','选择重新提审时，在原任务开启新轮次及下一大版本。'],
            'reopen':['原任务开启下一大版本和新轮次，从内容阶段继续办理。','已有成果、业务版本、评审记录与材料保留。','相关待处理重启申请结清，记录实际管理员和原因。'],
            'review_correction':(['只更正所选评审记录并保留原值。','当前阶段、办理依据和成果有效性保持原状。','修改原因与实际操作者留痕。'] if params.get('scope')=='history_only' else ['按明确选定的内容和结论重新判定当前办理进度。','后续待审记录标记被替代，失去通过依据的相关成果标记失效。','已有固定副本保留；重新通过时固化真实成果，不复用已发布业务版本号。']),
        }.get(action,['按所选范围处理，保留其他独立任务内容。','提交时再次校验权限、内容版本及关联资料。','结果及真实操作者留痕；失败不会显示为已完成。'])
        return {'preflightId':pf,'expiresAt':expires,'action':action,'targets':out,'impacts':impacts,'supported':True}

    def submit(self,actor,body):
        rid=body.get('requestId');pfid=body.get('preflightId') or (body.get('preflight') or {}).get('preflightId')
        if not isinstance(rid,str) or not 8<=len(rid)<=160: raise ReviewError('请求标识无效。',422)
        with self.store.db() as db:
            pf=db.execute('SELECT * FROM dc_preflights WHERE id=? AND actor=?',(pfid,actor['id'])).fetchone()
            old=db.execute('SELECT * FROM dc_operations WHERE id=?',(rid,)).fetchone()
            if not pf: raise ReviewError('预检不存在或不属于当前管理员。',409)
            payload=parse(pf['payload']);payload['reason']=body.get('reason','')
            # The values shown by the preflight are the only values that may execute.
            for key in ('recipientId','category','planDate'):
                if key in body and body[key]!=payload['params'].get(key): raise ReviewError('操作参数已变化，请重新预检。',409)
            if payload['action'] in REASON_ACTIONS: required(payload['reason'],'操作原因',2000)
            if old:
                if old['actor']!=actor['id'] or old['payload']!=encode(payload): raise ReviewError('请求标识已用于其他内容。',409)
                return {'ok':True,'message':'已查询原操作，不会重复提交。','executionId':rid}
            if pf['expires']<stamp(): raise ReviewError('预检已过期，请重新核对。',409)
            now=stamp();db.execute('INSERT INTO dc_operations VALUES(?,?,?,?,?,?,?,?)',(rid,actor['id'],payload['action'],encode(payload),'queued','{}',now,now))
        return {'ok':True,'message':'操作已受理，可在执行记录查看结果。','executionId':rid}

    def execute(self,rid):
        with self.store.db() as db:
            op=db.execute('SELECT * FROM dc_operations WHERE id=?',(rid,)).fetchone()
            if not op or op['status'] not in ('queued','running','unknown'): return
            payload=parse(op['payload']);previous=parse(op['result']).get('items',[])
            db.execute("UPDATE dc_operations SET status='running',updated=? WHERE id=?",(stamp(),rid))
        results=list(previous)
        if op['action'] in ('export_package','export_table') and not results:
            try:
                actor=self.actor(op['actor']);pids=[t['project'] for t in payload['targets']]
                with self.scope(actor,pids) as db:
                    for target in payload['targets']:
                        if not target['eligible'] or self.revision(db,target['project'])!=target['revision']:raise ReviewError('导出范围中有资料变化，请重新预检。')
                    exported=self.maintenance.export(db,actor,list(dict.fromkeys(pids)),{**payload['params'],'_recordIds':[t['id'] for t in payload['targets']]},op['action'])
                    items=[{'targetId':t['id'],'targetLabel':t['id'],'status':'success','message':'已完整加入资料包。'} for t in payload['targets']]
                    result={'items':items,'downloadUrl':PREFIX+'/exports/'+exported+'/download','message':'服务端导出已生成，七天内有效。'}
                    db.execute("UPDATE dc_operations SET status='completed',result=?,updated=? WHERE id=?",(encode(result),stamp(),rid))
                return
            except (ReviewError,ResearchError,PlanningCenterError,ValueError,KeyError,sqlite3.Error,OSError) as err:
                with self.store.db() as db:db.execute("UPDATE dc_operations SET status='failed',result=?,updated=? WHERE id=?",(encode({'items':[{'targetId':t['id'],'targetLabel':t['id'],'status':'failed','message':str(err)} for t in payload['targets']],'message':'导出未完成，原始资料保持不变。'}),stamp(),rid))
                return
        for target in payload['targets']:
            if any(r['targetId']==target['id'] and r['status']=='success' for r in results): continue
            result={'targetId':target['id'],'targetLabel':target['id'],'status':'failed','message':''}
            try:
                actor=self.actor(op['actor'])
                with self.identity.db() as idb:
                    from dingtalk_directory import profile_for
                    accounts={r['id']:self.identity.public(r)|{'profile':profile_for(idb,r['id'])} for r in idb.execute('SELECT * FROM account')}
                if not target['eligible']: raise ReviewError('预检未通过，此项未执行。')
                with self.scope(actor,[target['project']]) as db:
                    latest=parse(db.execute('SELECT result FROM dc_operations WHERE id=?',(rid,)).fetchone()[0]).get('items',[])
                    if any(r['targetId']==target['id'] and r['status']=='success' for r in latest):
                        results=latest
                        continue
                    results=latest
                    if self.revision(db,target['project'])!=target['revision']: raise ReviewError('内容已变化，请重新预检。')
                    self.apply(db,actor,accounts,target['id'],op['action'],payload['params'],payload['reason'])
                    # Success marker shares the mutation transaction, so a crash cannot repeat a write.
                    result.update(status='success',message='已完成。')
                    results=[r for r in results if r['targetId']!=target['id']]+[result]
                    db.execute('UPDATE dc_operations SET result=?,updated=? WHERE id=?',(encode({'items':results}),stamp(),rid))
            except (ReviewError,ResearchError,PlanningCenterError,ValueError,KeyError,sqlite3.Error,OSError) as err:
                result['message']=str(err) if isinstance(err,ReviewError) else '执行失败，资料状态尚未确认，请核对后重试。'
                results=[r for r in results if r['targetId']!=target['id']]+[result]
                with self.store.db() as db: db.execute('UPDATE dc_operations SET result=?,updated=? WHERE id=?',(encode({'items':results}),stamp(),rid))
        success=sum(r['status']=='success' for r in results)
        status='completed' if success==len(results) else 'partial_failed' if success else 'failed'
        with self.store.db() as db: db.execute('UPDATE dc_operations SET status=?,result=?,updated=? WHERE id=?',(status,encode({'items':results,'message':f'成功 {success} 项，未完成 {len(results)-success} 项。'}),stamp(),rid))

    def apply(self,db,actor,accounts,tid,action,params,reason):
        pid=self.resolve_target(db,tid);s,p=self.source(db,pid);owner=s['owner']
        if action in UNSUPPORTED_DOSSIER:
            reject_dossier(s)
        before={'title':p['name'],'state':s['state'],'version':f"V{s['major']}.{s['minor']}",'owner':owner}
        if action=='move_to_trash': move_to_trash(db,pid,actor['id'],reason)
        elif action=='restore_from_trash':
            if db.execute("SELECT 1 FROM dc_cleanup WHERE project=? AND status IN ('queued','running','completed')",(pid,)).fetchone(): raise ReviewError('彻底清理已开始，不能恢复。')
            if not db.execute('SELECT 1 FROM dc_trash WHERE project=?',(pid,)).fetchone(): raise ReviewError('任务已不在回收站。')
            db.execute('DELETE FROM dc_trash WHERE project=?',(pid,));self.store.event(db,pid,'restore',{'actor':actor['id']})
            db.execute('UPDATE wf_subjects SET revision=revision+1 WHERE project=?',(pid,))
        elif action=='purge_now':
            self.maintenance.request_purge(db,pid,actor['id'],retry=True)
        elif action=='transfer':
            recipient=self.recipient(accounts,params.get('recipientId'),s['kind']);new=recipient['id']
            if new==owner:raise ReviewError('接收人与当前负责人相同，无需转交。')
            db.execute('INSERT OR IGNORE INTO dc_meta VALUES(?,NULL,?,NULL)',(pid,owner))
            self.pin(db,pid)
            if s['kind']=='planning':
                # Transfer only the referenced assets, not the former owner's personal library.
                for sec in db.execute('SELECT * FROM pc_sections WHERE project_id=?',(pid,)):
                    if sec['layout_id']:db.execute('INSERT OR IGNORE INTO pc.dc_project_assets VALUES(?,?,?)',(pid,'layout',sec['layout_id']))
                    for key in ('background_override_id','header_override_id'):
                        if key in sec.keys() and sec[key]:db.execute('INSERT OR IGNORE INTO pc.dc_project_assets VALUES(?,?,?)',(pid,'chrome',sec[key]))
                for key in ('background_id','header_id'):
                    if p.get(key):db.execute('INSERT OR IGNORE INTO pc.dc_project_assets VALUES(?,?,?)',(pid,'chrome',p[key]))
                pack=db.execute('SELECT * FROM pc_style_packs WHERE id=?',(p['theme_pack_id'],)).fetchone()
                if pack and pack['scope']!='shared' and pack['owner']!=new:
                    clone=dict(pack);clone.update(id=secrets.token_hex(16),owner=new,pptx_relpath='',theme_xml_relpath='',layout_count=0,size_bytes=0)
                    columns=list(clone)
                    db.execute('INSERT INTO pc_style_packs('+','.join(columns)+') VALUES('+','.join('?' for _ in columns)+')',[clone[k] for k in columns])
                    db.execute('UPDATE pc_projects SET theme_pack_id=? WHERE id=?',(clone['id'],pid))
            for table,key in (('wf_subjects','project'),('wf_flows','id'),('wf_reviews','project'),('wf_requests','project'),('research_projects','id'),('pc_projects','id'),('pc_exports','project_id')):
                db.execute(f'UPDATE {table} SET owner=? WHERE {key}=?',(new,pid))
            for r in db.execute('SELECT * FROM wf_orders').fetchall():
                ids=[v for v in parse(r['ids']) if v.split(':')[0]!=pid]
                db.execute('UPDATE wf_orders SET ids=?,revision=revision+1 WHERE owner=? AND column_name=?',(encode(ids),r['owner'],r['column_name']))
            self.store.event(db,pid,'transfer',{'actor':actor['id'],'from':owner,'to':new})
            db.execute('UPDATE wf_subjects SET revision=revision+1 WHERE project=?',(pid,))
        elif action in ('reopen','adopt'):
            if action=='adopt' and s.get('unified'): raise ReviewError('任务已纳管。')
            if action=='reopen' and s['state'] not in TERMINAL: raise ReviewError('仅已完成任务可重启。')
            self.new_round(db,s,action)
        elif action in ('pause','resume','archive','unarchive'):
            if not s.get('unified'): raise ReviewError('请先纳管，再办理流程操作。')
            self.tasks.manage(owner,pid,{'action':action,'revision':s['revision']})
        elif action=='change_plan_date':
            row=Progress(self.store).detail(owner,s.get('flow',pid))
            Progress(self.store).plan(owner,row['id'],{'revision':s['revision'],'stage':row['stage'],'planRevision':row['planRevision'],'due':params.get('planDate') or None},actor['name'])
        elif action in ('edit_meta','change_category'):
            category=params.get('category');name=params.get('title')
            if category is not None:
                if category not in ('single','system'): raise ReviewError('业务分类无效。',422)
                db.execute('UPDATE wf_flows SET type=? WHERE id=?',(category,s.get('flow',pid)))
            if name is not None:
                name=required(name,'任务名称',120)
                if s.get('engine') == 'dossier':
                    from task_dossiers import rename_task
                    rename_task(self.store, db, pid, actor['id'], p['name'], name)
                    p['name'] = name
                else:
                    db.execute('UPDATE wf_flows SET name=? WHERE id=?',(name,s.get('flow',pid)))
                    db.execute('UPDATE '+('research_projects' if s['kind']=='research' else 'pc_projects')+' SET name=?,revision=revision+1,updated=? WHERE id=?',(name,stamp(),pid))
            if s.get('engine') != 'dossier' or category is not None:
                db.execute('UPDATE wf_subjects SET revision=revision+1,updated=? WHERE project=?',(stamp(),pid))
        elif action=='submit_review':
            ready={'level':params.get('level','internal'),'revision':s['revision'],'ready':True,'projectRevision':p['revision']}
            if s['kind']=='research': ready['nodes']={r['id']:r['revision'] for r in db.execute('SELECT id,revision FROM research_nodes WHERE project=? AND deleted=0',(pid,))}
            else: ready['sections']={r['id']:r['revision'] for r in db.execute('SELECT id,revision FROM pc_sections WHERE project_id=?',(pid,))}
            self.store.submit(owner,pid,ready)
        elif action in ('withdraw_review','review_decision'):
            review=db.execute("SELECT * FROM wf_reviews WHERE project=? AND status='pending'",(pid,)).fetchone()
            if not review: raise ReviewError('当前没有待评审记录。')
            body={'action':'withdraw' if action=='withdraw_review' else 'confirm','revision':review['revision']}
            if action=='review_decision': body['minutes']=params.get('minutes')
            self.store.act(owner,review['id'],body,actor_name=actor['name'])
        elif action=='review_correction': self.correct(db,actor,tid,params,reason)
        elif action=='revision_edit': self.revise(db,actor,pid,params,reason)
        elif action=='output_replace': self.replace(db,actor,tid,params,reason)
        elif action=='clean_process_export':
            if not tid.startswith('process:'): raise ReviewError('仅过程导出可单独清理。')
            eid=tid[8:]
            if tid.startswith('process:research:'):
                eid=tid[17:]
                if db.execute('SELECT 1 FROM wf_tasks WHERE artifact=?',(eid,)).fetchone() or db.execute('SELECT 1 FROM research_nodes WHERE project=? AND deleted=0 AND content LIKE ?',(pid,'%'+eid+'%')).fetchone():raise ReviewError('文件仍被正文或当前输出引用，不能单独清理。')
                db.execute('DELETE FROM research_files WHERE id=?',(eid,))
                db.execute('UPDATE research_projects SET revision=revision+1,updated=? WHERE id=?',(stamp(),pid))
                self.audit(db,actor,pid,action,reason,before,{'action':action})
                return
            if db.execute("SELECT 1 FROM wf_tasks WHERE artifact=?",('export:'+eid,)).fetchone(): raise ReviewError('此文件正作为当前输出使用，不能单独清理。')
            self.maintenance.remove_export(db,pid,eid)
        elif action in ('export_package','export_table'): self.maintenance.export(db,actor,[pid],params,action)
        else: raise ReviewError('操作不存在。',422)
        if action!='purge_now': self.audit(db,actor,pid,action,reason,before,{'title':p['name'],'action':action})

    def new_round(self,db,s,action):
        pid=s['project'];existing=subject(db,pid)
        if not existing:
            p=self.source(db,pid)[1];now=stamp()
            db.execute('INSERT INTO wf_flows VALUES(?,?,?,?,?,?)',(pid,s['owner'],p['name'],'single',pid if s['kind']=='planning' else None,now))
            db.execute('INSERT INTO wf_subjects(project,flow,owner,kind,updated) VALUES(?,?,?,?,?)',(pid,pid,s['owner'],s['kind'],now))
            db.execute('INSERT INTO wf_tasks(project,artifact,engine) VALUES(?,?,?)',(pid,'document','planning_center' if s['kind']=='planning' else ''))
        else:
            if s.get('unified'): freeze_version(self.store,db,s)
            maxima=db.execute('SELECT max(major) FROM (SELECT major FROM wf_subjects WHERE project=? UNION ALL SELECT major FROM wf_business_versions WHERE project=? UNION ALL SELECT major FROM wf_reviews WHERE project=?)',(pid,pid,pid)).fetchone()[0] or 0
            db.execute("UPDATE wf_reviews SET status='superseded',revision=revision+1 WHERE project=? AND status='pending'",(pid,))
            db.execute("UPDATE wf_subjects SET state='content',major=?,minor=0,archived=0,last_rejection=NULL,revision=revision+1,updated=? WHERE project=?",(maxima+1,stamp(),pid))
            db.execute("INSERT INTO wf_tasks(project,round,artifact,engine) VALUES(?,2,'document',?) ON CONFLICT(project) DO UPDATE SET round=round+1,artifact='document'",(pid,'planning_center' if s['kind']=='planning' else ''))
        for table in ('wf_research_archives','wf_planning_archives'): db.execute('DELETE FROM '+table+' WHERE project=?',(pid,))
        db.execute("UPDATE wf_requests SET status='approved',actor=?,decision='管理员直接办理',decided=? WHERE project=? AND status='pending'",(ADMIN.get()['actor']['id'],stamp(),pid))
        self.store.event(db,pid,'reopen' if existing else 'created',{'action':action,'actor':ADMIN.get()['actor']['id']})

    def pin(self,db,pid):
        task=db.execute('SELECT link FROM wf_tasks WHERE project=?',(pid,)).fetchone()
        if not task or not task[0] or db.execute('SELECT 1 FROM dc_pins WHERE project=?',(pid,)).fetchone(): return
        from unified_tasks import pin_publication
        pin_publication(db,pid,task[0])

    def correct(self,db,actor,rid,params,reason):
        r=db.execute('SELECT * FROM wf_reviews WHERE id=?',(rid,)).fetchone()
        if not r: raise ReviewError('评审不存在。',404)
        s,_=self.source(db,r['project']);before=dict(r);m=parse(r['minutes'] or r['draft'] or '{}')
        outcome=params.get('newStatus');scope=params.get('scope')
        if outcome not in ('passed','failed') or scope not in ('history_only','live_override'): raise ReviewError('请选择更正范围及结论。',422)
        disposition={'to_final':'final','to_planning':'planning','rework':None}.get(params.get('newDisposition'),params.get('newDisposition'))
        m.update(body=params.get('minutesText',m.get('body','')),outcome='pass' if outcome=='passed' else 'fail',disposition=disposition if outcome=='passed' else None)
        if 'reviewDate' in params:m['date']=params['reviewDate']
        if 'attendees' in params:m['attendees']=params['attendees']
        m=self.store.minutes(m,s,r['level'])
        self.history(db,actor,s['project'],'review',rid,before,{'minutes':m,'scope':scope},reason)
        if scope=='history_only':
            db.execute("UPDATE wf_reviews SET minutes=?,revision=revision+1 WHERE id=?",(encode(m),rid));return
        choice=params.get('contentChoice')
        if choice not in ('latest_edit','reviewed_material'): raise ReviewError('请明确选择本次采用的内容版本。',422)
        if choice=='reviewed_material':
            snap=db.execute('SELECT content FROM wf_materials WHERE id=?',(r['material'],)).fetchone() if r['material'] else db.execute('SELECT content FROM wf_business_versions WHERE project=? AND major=? AND minor=?',(s['project'],r['major'],r['minor'])).fetchone()
            if not snap: raise ReviewError('原评审材料缺失，不能用当前内容冒充。')
            previous_content=self.content(db,s)
            self.restore_content(db,s,parse(snap[0]))
            self.history(db,actor,s['project'],'displaced_working_copy',s['project'],previous_content,parse(snap[0]),reason)
        db.execute("UPDATE wf_reviews SET status='superseded',revision=revision+1 WHERE project=? AND (status='pending' OR (status='submitted' AND created>=?))",(s['project'],r['created']))
        db.execute("INSERT INTO dc_output_state SELECT p.id,1,'管理员改判，原通过依据被替代' FROM wf_publications p JOIN wf_reviews v ON v.id=p.review WHERE p.project=? AND v.created>=? ON CONFLICT(publication) DO UPDATE SET invalid=1,reason=excluded.reason",(s['project'],r['created']))
        db.execute("UPDATE dc_pins SET source_state='invalid' WHERE publication IN (SELECT p.id FROM wf_publications p JOIN dc_output_state o ON o.publication=p.id WHERE p.project=? AND o.invalid=1)",(s['project'],))
        for table in ('wf_research_archives','wf_planning_archives'):
            db.execute('DELETE FROM '+table+' WHERE project=?',(s['project'],))
        db.execute("UPDATE wf_requests SET status='superseded',actor=?,decision='管理员改判替代当前办理依据',decided=? WHERE project=? AND status='pending'",(actor['id'],stamp(),s['project']))
        # A published business number is never reused for a new passing basis.
        if m['outcome']=='pass' and db.execute('SELECT 1 FROM wf_publications WHERE project=? AND major=? AND minor=?',(s['project'],s['major'],s['minor'])).fetchone():
            freeze_version(self.store,db,s)
            maximum=db.execute('SELECT max(major) FROM (SELECT major FROM wf_subjects WHERE project=? UNION ALL SELECT major FROM wf_business_versions WHERE project=? UNION ALL SELECT major FROM wf_reviews WHERE project=?)',(s['project'],s['project'],s['project'])).fetchone()[0]
            db.execute('UPDATE wf_subjects SET major=?,minor=0 WHERE project=?',(maximum+1,s['project']))
        db.execute('UPDATE wf_subjects SET state=?,archived=0,revision=revision+1 WHERE project=?',(r['level'],s['project']))
        effective=subject(db,s['project'])
        effective_review=self.store.new_review(db,effective,r['level'],'')
        self.store.act(s['owner'],effective_review,{'action':'confirm','revision':0,'minutes':m},actor_name=actor['name'])

    def restore_content(self,db,s,raw):
        from data_control_http import overlay_version
        pid=s['project']
        if s['kind']=='planning' and raw.get('outputMode')=='external':
            file=raw.get('externalFile') or {}
            f=db.execute('SELECT f.* FROM wf_files f JOIN wf_materials m ON m.id=f.material WHERE m.project=? AND f.id=?',(pid,file.get('id'))).fetchone()
            if not f:raise ReviewError('所选历史终稿原文件缺失，不能采用不完整材料。')
            uploaded=self.store.pc.upload_final_pptx({'id':s['owner'],'role':'user'},pid,f['filename'],f['payload'],'管理员选用历史终稿')
            db.execute('UPDATE wf_tasks SET artifact=? WHERE project=?',('export:'+uploaded['id'],pid))
            return
        table='research_projects' if s['kind']=='research' else 'pc_projects'
        children='research_nodes' if s['kind']=='research' else 'pc_sections'
        key='project' if s['kind']=='research' else 'project_id'
        revision=db.execute('SELECT revision FROM '+table+' WHERE id=?',(pid,)).fetchone()[0]
        old={r['id']:r['revision'] for r in db.execute('SELECT id,revision FROM '+children+' WHERE '+key+'=?',(pid,))}
        overlay_version(self,db,s,raw,visual_assets=False)
        for row in db.execute('SELECT id,revision FROM '+children+' WHERE '+key+'=?',(pid,)).fetchall():
            db.execute('UPDATE '+children+' SET revision=?,updated=? WHERE id=?',(max(old.get(row['id'],-1),row['revision'])+1,stamp(),row['id']))
        db.execute('UPDATE '+table+' SET revision=?,updated=? WHERE id=?',(revision+1,stamp(),pid))
        if s['kind']=='planning':db.execute("UPDATE wf_tasks SET artifact='document' WHERE project=?",(pid,))

    def freeze_planning_revision(self,db,s,raw):
        """Render the selected snapshot using the existing exporter, without changing live content."""
        from data_control_http import overlay_version
        db.execute('SAVEPOINT management_formal_revision')
        try:
            overlay_version(self,db,s,raw)
            mid=self.store.freeze_pc_material(db,s,'document')
            frozen=db.execute('SELECT content FROM wf_materials WHERE id=?',(mid,)).fetchone()[0]
            files=[dict(r) for r in db.execute('SELECT * FROM wf_files WHERE material=?',(mid,))]
        finally:
            db.execute('ROLLBACK TO management_formal_revision');db.execute('RELEASE management_formal_revision')
        for f in files:db.execute('INSERT INTO wf_files VALUES(?,?,?,?,?)',(f['id'],mid,f['filename'],f['mime'],f['payload']))
        return mid,parse(frozen)

    def revise(self,db,actor,pid,params,reason):
        oid=params.get('versionId');s,_=self.source(db,pid)
        if oid==pid+':current': raise ReviewError('当前内容请使用原工作台保存，历史修订需选择具体版本。')
        match=re.fullmatch(re.escape(pid)+r':(\d+)\.(\d+)',str(oid))
        if not match: raise ReviewError('历史版本标识无效。',422)
        major,minor=map(int,match.groups());r=db.execute('SELECT content FROM wf_business_versions WHERE project=? AND major=? AND minor=?',(pid,major,minor)).fetchone()
        if not r: raise ReviewError('历史版本不存在。',404)
        before=parse(r[0]);after=params.get('content')
        if not isinstance(after,dict): raise ReviewError('须提交完整结构化版本内容，不能将摘要当作原稿。',422)
        from data_control_http import overlay_version
        db.execute('SAVEPOINT management_validate_revision')
        try:overlay_version(self,db,s,after)
        finally:
            db.execute('ROLLBACK TO management_validate_revision');db.execute('RELEASE management_validate_revision')
        self.history(db,actor,pid,'version',oid,before,after,reason)
        db.execute('UPDATE wf_business_versions SET content=? WHERE project=? AND major=? AND minor=?',(encode(after),pid,major,minor))
        if params.get('syncFormalOutput'):
            publications=db.execute('SELECT id FROM wf_publications WHERE project=? AND major=? AND minor=?',(pid,major,minor)).fetchall()
            if len(publications)!=1: raise ReviewError('请选择唯一对应正式成果进行同步修订。')
            self.replace(db,actor,publications[0][0],{'content':after,'note':reason},reason)

    def replace(self,db,actor,oid,params,reason):
        p,rev,before=self.material(db,oid);s,_=self.source(db,p['project'])
        after=params.get('content')
        file=params.get('file')
        if file:
            try: payload=base64.b64decode(file['base64'],validate=True)
            except (ValueError,KeyError): raise ReviewError('文件内容无效。',422) from None
            if not payload or len(payload)>150*1024*1024: raise ReviewError('文件为空或超出传输限制。',422)
            filename=Path(file['name']).name
            if Path(filename).suffix.lower() not in ('.pptx','.pdf','.docx'): raise ReviewError('请选择支持的终版文件。',422)
            mid=secrets.token_hex(16);fid=secrets.token_hex(16)
            mime={'.pptx':'application/vnd.openxmlformats-officedocument.presentationml.presentation','.pdf':'application/pdf','.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}[Path(filename).suffix.lower()]
            db.execute('INSERT INTO wf_files VALUES(?,?,?,?,?)',(fid,mid,filename,mime,payload))
            after={'name':before.get('name',''),'kind':s['kind'],'outputMode':'external','externalFile':{'id':fid,'filename':filename,'mime':mime,'sizeBytes':len(payload),'url':PREFIX+'/materials/'+mid+'/files/'+fid+'/'+filename},'attachments':[{'id':fid,'name':filename,'mime':mime,'url':PREFIX+'/materials/'+mid+'/files/'+fid+'/'+filename}]}
        else:
            if not isinstance(after,dict): raise ReviewError('请选择真实文件或提交完整平台成果内容。',422)
            if s['kind']=='planning' and isinstance(after.get('sections'),list):mid,after=self.freeze_planning_revision(db,s,after)
            else:mid=secrets.token_hex(16)
        db.execute('INSERT INTO wf_materials VALUES(?,?,?,?)',(mid,s['project'],encode(after),stamp()))
        if rev['number']==1: db.execute('INSERT OR IGNORE INTO dc_output_revisions VALUES(?,?,?,?,?,?,?)',(oid,1,p['material'],'','原始正式发布',1,p['created']))
        db.execute('INSERT INTO dc_output_revisions VALUES(?,?,?,?,?,?,?)',(oid,rev['number']+1,mid,actor['id'],params.get('note') or reason,0,stamp()))
        self.history(db,actor,s['project'],'output',oid,before,after,reason)
        if params.get('resubmitReview'):
            self.new_round(db,s,'reopen')
            if file:
                if s['kind']=='research':
                    node=db.execute('SELECT id FROM research_nodes WHERE project=? AND deleted=0 ORDER BY position LIMIT 1',(s['project'],)).fetchone()
                    if not node:raise ReviewError('请先为新轮次添加一个调研章节以收纳终稿。')
                    uploaded=self.research.upload(s['owner'],node[0],filename,mime,payload)
                    db.execute('UPDATE wf_tasks SET artifact=? WHERE project=?',(uploaded['id'],s['project']))
                else:
                    uploaded=self.store.pc.upload_final_pptx({'id':s['owner'],'role':'user'},s['project'],filename,payload,reason)
                    db.execute('UPDATE wf_tasks SET artifact=? WHERE project=?',('export:'+uploaded['id'],s['project']))
            else:self.restore_content(db,self.source(db,s['project'])[0],after)
