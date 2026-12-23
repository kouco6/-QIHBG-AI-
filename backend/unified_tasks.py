"""Unified-task protocol, additive to historical workflow storage.

Current content remains editable in review; only ended business versions and
published artifacts are frozen. Old workflow rows are never silently migrated.
"""
import json
import secrets
from research import stamp, encode
from review_schema import subject
from research_content import material_node
from reviews import ReviewError, reject_dossier, required, summary
from planning_projects import DIMS
from planning_center import PlanningCenterError, PREFIX as PC_PREFIX

TERMINAL=('ended','established','transferred')

def is_task(db, pid):
    return db.execute('SELECT * FROM wf_tasks WHERE project=?',(pid,)).fetchone()

def pin_publication(db, project, publication):
    if not publication:
        db.execute('DELETE FROM dc_pins WHERE project=?',(project,));return
    row=db.execute('SELECT p.*,f.name FROM wf_publications p JOIN wf_subjects s ON s.project=p.project JOIN wf_flows f ON f.id=s.flow WHERE p.id=?',(publication,)).fetchone()
    if not row or db.execute('SELECT 1 FROM dc_trash WHERE project=?',(row['project'],)).fetchone() or db.execute('SELECT 1 FROM dc_output_state WHERE publication=? AND invalid=1',(publication,)).fetchone():raise ReviewError('来源成果不可作为新的有效引用。',422)
    revision=db.execute('SELECT number,material FROM dc_output_revisions WHERE publication=? ORDER BY number DESC LIMIT 1',(publication,)).fetchone()
    number=revision['number'] if revision else 1;mid=revision['material'] if revision else row['material']
    raw=db.execute('SELECT content FROM wf_materials WHERE id=?',(mid,)).fetchone()[0]
    copied=secrets.token_hex(16)
    raw=raw.replace('/materials/'+mid+'/','/materials/'+copied+'/')
    value=json.loads(raw)
    if value.get('kind') == 'dossier':
        value['material'] = copied
    value['sourcePublication']={'id':publication,'project':row['project'],'major':row['major'],'minor':row['minor'],'name':row['name'],'created':row['created']}
    db.execute('INSERT INTO wf_materials VALUES(?,?,?,?)',(copied,project,encode(value),stamp()))
    for f in db.execute('SELECT * FROM wf_files WHERE material=?',(mid,)).fetchall():db.execute('INSERT INTO wf_files VALUES(?,?,?,?,?)',(f['id'],copied,f['filename'],f['mime'],f['payload']))
    db.execute("INSERT INTO dc_pins VALUES(?,?,?,?, 'valid') ON CONFLICT(project) DO UPDATE SET publication=excluded.publication,number=excluded.number,snapshot=excluded.snapshot,source_state='valid'",(project,publication,number,encode(value)))


def _linked_pub(db, owner, pub_id, project=None):
    if project and db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='dc_pins'").fetchone():
        pin=db.execute('SELECT p.* FROM dc_pins p JOIN wf_subjects s ON s.project=p.project WHERE p.project=? AND s.owner=?',(project,owner)).fetchone()
        if pin:
            raw=json.loads(pin['snapshot']);meta=raw.get('sourcePublication') or {}
            latest=db.execute('SELECT max(number) FROM dc_output_revisions WHERE publication=?',(pin['publication'],)).fetchone()[0] or 1
            unavailable=bool(db.execute('SELECT 1 FROM dc_trash WHERE project=?',(meta.get('project'),)).fetchone())
            return {**meta,'id':pin['publication'],'name':raw.get('name',meta.get('name','')),'outputRevision':pin['number'],'newRevisionAvailable':latest>pin['number'],'sourceUnavailable':unavailable,'sourceDeleted':pin['source_state']=='deleted','sourceInvalidated':pin['source_state']=='invalid','snapshot':raw}
    if not pub_id:
        return None
    row = db.execute(
        '''SELECT p.id, p.project, p.major, p.minor, p.created, f.name
           FROM wf_publications p JOIN wf_subjects s ON s.project=p.project
           JOIN wf_flows f ON f.id=s.flow
           WHERE p.id=? AND s.owner=?''',
        (pub_id, owner),
    ).fetchone()
    return dict(row) if row else None

def live(store, db, s):
    if s.get('engine') == 'dossier':
        from dossier_material import live_document
        return live_document(store, db, s)
    pid=s['project']
    if s['kind']=='research':
        p=db.execute('SELECT * FROM research_projects WHERE id=?',(pid,)).fetchone()
        nodes=[material_node({**dict(n),'content':json.loads(n['content'])}) for n in db.execute('SELECT * FROM research_nodes WHERE project=? AND deleted=0 ORDER BY position,created,id',(pid,))]
        return {'name':p['name'],'nodes':nodes,'project':{k:p[k] for k in ('created','planning_project_id')},'output':is_task(db,pid)['artifact']}
    if s.get('engine')=='planning_center':
        task = is_task(db, pid)
        artifact = (task['artifact'] if task else None) or 'document'
        linked_pub = _linked_pub(db, s['owner'], task['link'] if task else None, pid)
        if artifact.startswith('export:'):
            eid = artifact.split(':', 1)[1]
            erow = db.execute("SELECT * FROM pc_exports WHERE id=? AND project_id=? AND kind='wps_final'", (eid, pid)).fetchone()
            p_row = db.execute('SELECT name,preset,template_name,template_version FROM pc_projects WHERE id=?', (pid,)).fetchone()
            fname = erow['filename'] if erow else ''
            mime = 'application/pdf' if fname.lower().endswith('.pdf') else 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
            dl_url = f'{PC_PREFIX}/projects/{pid}/exports/{eid}/download' if erow else ''
            return {
                'kind': 'planning_center',
                'outputMode': 'external',
                'name': p_row['name'] if p_row else '',
                'projectId': pid,
                'templateName': ((p_row['template_name'] if 'template_name' in p_row.keys() else '') or p_row['preset']) if p_row else '',
                'templateVersion': (p_row['template_version'] if 'template_version' in p_row.keys() else '') if p_row else '',
                'linkedPublication': linked_pub,
                'externalFile': {
                    'id': eid, 'exportId': eid, 'filename': fname, 'mime': mime,
                    'slideCount': erow['slide_count'] if erow else 0,
                    'sizeBytes': erow['size_bytes'] if erow else 0,
                    'note': erow['note'] if erow else '',
                    'url': dl_url,
                } if erow else None,
                'attachments': [{'id': eid, 'name': fname, 'mime': mime, 'url': dl_url}] if erow else [],
            }
        snap, _, _ = store.pc.build_deck_snapshot({'id': s['owner'], 'role': 'user'}, pid, include_pptx=False, linked_publication=linked_pub, db=db)
        return snap
    p=db.execute('SELECT * FROM planning.projects WHERE id=?',(pid,)).fetchone()
    na={r['dim']:r['reason'] for r in db.execute('SELECT * FROM wf_na WHERE project=?',(pid,))}
    return {'name':p['name'],'type':p['type'],'template':p['template'],'dimensions':{r['dim']:{'applied':json.loads(r['applied']) if r['applied'] else None,'working':json.loads(r['working']),'na':na.get(r['dim'])} for r in db.execute('SELECT * FROM planning.dimensions WHERE project=?',(pid,))}}

def freeze_version(store, db, s):
    if s.get('engine') == 'dossier':
        from dossier_material import freeze
        return freeze(store, db, s)
    task=is_task(db,s['project'])
    if s.get('engine')=='planning_center':
        artifact = (task['artifact'] if task else None) or 'document'
        mid = store.freeze_pc_material(db, s, artifact)
        snapshot = json.loads(db.execute('SELECT content FROM wf_materials WHERE id=?',(mid,)).fetchone()[0])
        snapshot['material'] = mid
        db.execute('INSERT INTO wf_business_versions VALUES(?,?,?,?,?,?)',(s['project'],s['major'],s['minor'],task['round'],encode(snapshot),stamp()))
        return
    snapshot=live(store,db,s)
    if s['kind']=='research':
        mid=store.freeze_material(db,s,snapshot,all_files=True)
        snapshot=json.loads(db.execute('SELECT content FROM wf_materials WHERE id=?',(mid,)).fetchone()[0])
        snapshot['material']=mid
    db.execute('INSERT INTO wf_business_versions VALUES(?,?,?,?,?,?)',(s['project'],s['major'],s['minor'],task['round'],encode(snapshot),stamp()))

def writable_minutes(db,s,r):
    if s['archived'] or s['state'] in TERMINAL: return False
    if (s['kind']=='research' or s.get('engine')=='planning_center') and (r['major'],r['minor']) != (s['major'],s['minor']): return False
    closed=db.execute('SELECT 1 FROM wf_publications WHERE project=? AND round=(SELECT round FROM wf_business_versions WHERE project=? AND major=? AND minor=?)',(s['project'],s['project'],r['major'],r['minor'])).fetchone()
    # A current version has not yet been stored as a closed business version.
    return not closed

class Tasks:
    def __init__(self, store): self.store=store

    def start(self, db, pid, owner, name, kind, product, now, engine, link=None):
        """Insert common workflow rows in the same transaction as the selected editor's content."""
        planning = kind == 'planning'
        db.execute('INSERT INTO wf_flows(id,owner,name,type,planning,created) VALUES(?,?,?,?,?,?)',
                   (pid, owner, name, product, pid if planning else None, now))
        db.execute('INSERT INTO wf_subjects(project,flow,owner,kind,updated) VALUES(?,?,?,?,?)',
                   (pid, pid, owner, kind, now))
        db.execute("INSERT INTO wf_tasks(project,artifact,link,engine) VALUES(?,'document',?,?)",
                   (pid, link if planning else None, engine))
        if not planning:
            db.execute('INSERT INTO research_projects(id,owner,name,created,updated) VALUES(?,?,?,?,?)',
                       (pid, owner, name, now, now))
        self.store.event(db, pid, 'created', {'kind': kind, 'version': 'V1.0', 'engine': engine})

    def create(self, owner, body, factory=None, account=None):
        name=required(body.get('name'),'120字以内的任务标题',120)
        kind, product=body.get('kind'),body.get('type')
        if kind not in ('research','planning') or product not in ('single','system'): raise ReviewError('请选择任务类型和产品类型。',422)
        pc_seed = None
        if kind=='planning':
            acct = account or {'id': owner, 'role': 'user'}
            try:
                pc_seed = self.store.pc.resolve_project_seed(acct, body)
            except PlanningCenterError as err:
                raise ReviewError(str(err), err.status) from None
        pid,now=secrets.token_hex(16),stamp()
        link_pub = body.get('link') or None
        with self.store.db() as db:
            linked_name = ''
            if kind=='planning' and link_pub:
                prow = db.execute(
                    '''SELECT p.id, p.major, p.minor, f.name
                       FROM wf_publications p JOIN wf_subjects s ON s.project=p.project
                       JOIN wf_flows f ON f.id=s.flow
                       WHERE p.id=? AND s.owner=? AND s.kind='research' ''',
                    (link_pub, owner),
                ).fetchone()
                if not prow:
                    raise ReviewError('请选择可访问的正式调研成果。', 422)
                linked_name = f"{prow['name']} V{prow['major']}.{prow['minor']}"
            engine = 'planning_center' if kind == 'planning' else ''
            self.start(db, pid, owner, name, kind, product, now, engine, link_pub)
            if kind=='research':
                from research_template import seed
                from research_templates import ResearchTemplateError
                try: seed(db,pid,now,self.store.path.parent,body.get('templateId'))
                except ResearchTemplateError as error: raise ReviewError(str(error),error.status) from None
            else:
                resolved = pc_seed['resolved']
                db.execute(
                    '''INSERT INTO pc.pc_projects(id,owner,name,preset,template_id,template_name,template_version,
                       research_project_id,research_project_name,research_publication_id,has_user_edits,
                       theme_pack_id,custom_theme_json,created,updated)
                       VALUES(?,?,?,?,?,?,?,?,?,?,0,?,'{}',?,?)''',
                    (
                        pid, owner, name, resolved['preset'],
                        resolved['template_id'], resolved['template_name'], resolved['template_version'],
                        '', linked_name, link_pub or '', pc_seed['theme_pack_id'], now, now,
                    ),
                )
                for sec in pc_seed['sections']:
                    db.execute(
                        '''INSERT INTO pc.pc_sections(id,project_id,chapter,code,title,position,enabled,editor_mode,layout_type,
                           layout_id,guidance,ai_field_schema_json,slots_json,table_json,rich_content_json,content_model_json,revision,updated)
                           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?, ?,?,?,0,?)''',
                        (
                            sec['id'], pid, sec['chapter'], sec['code'], sec['title'], sec['position'],
                            sec['enabled'], sec['editor_mode'], sec['layout_type'], sec['layout_id'], sec['guidance'],
                            sec['ai_field_schema_json'], '{}', sec['table_json'], sec['rich_content_json'],
                            sec['content_model_json'], now,
                        ),
                    )
            if link_pub: pin_publication(db,pid,link_pub)
        return self.store.info(owner,pid)

    def manage(self, owner, pid, body):
        cleanup_pc_pid = None
        with self.store.db() as db:
            s=self.store.owned(db,owner,pid);self.store.check(s,body)
            task=is_task(db,pid)
            if not task: raise ReviewError('历史流程按原协议保留，暂不自动迁移。')
            is_pc = s.get('engine')=='planning_center'
            action=body.get('action')
            if action in ('archive','unarchive'):
                if s['kind']=='research':
                    archived=db.execute('SELECT 1 FROM wf_research_archives WHERE project=?',(pid,)).fetchone()
                    if s['state'] not in TERMINAL or s['archived'] or bool(archived)!=(action=='unarchive'):
                        raise ReviewError('仅已完成的调研项目可归档或取消归档，请刷新后重试。')
                    if action=='archive': db.execute('INSERT INTO wf_research_archives VALUES(?,?)',(pid,stamp()))
                    else: db.execute('DELETE FROM wf_research_archives WHERE project=?',(pid,))
                    db.execute('UPDATE wf_subjects SET revision=revision+1 WHERE project=?',(pid,))
                    self.store.event(db,pid,'research_'+action,{})
                elif is_pc:
                    archived=db.execute('SELECT 1 FROM wf_planning_archives WHERE project=?',(pid,)).fetchone()
                    if s['state'] not in TERMINAL or s['archived'] or bool(archived)!=(action=='unarchive'):
                        raise ReviewError('仅已完成的企划项目可归档或取消归档，请刷新后重试。')
                    if action=='archive': db.execute('INSERT INTO wf_planning_archives VALUES(?,?)',(pid,stamp()))
                    else: db.execute('DELETE FROM wf_planning_archives WHERE project=?',(pid,))
                    db.execute('UPDATE wf_subjects SET revision=revision+1 WHERE project=?',(pid,))
                    self.store.event(db,pid,'planning_'+action,{})
                else:
                    raise ReviewError('仅已完成的调研或企划项目可归档或取消归档。')
            elif action in ('pause','resume'):
                if s['state'] in TERMINAL or bool(s['archived'])!=(action=='resume'): raise ReviewError('任务状态已改变，请刷新。')
                if s['kind']=='planning' and not is_pc and db.execute('SELECT 1 FROM planning.dimensions WHERE project=? AND token IS NOT NULL',(pid,)).fetchone(): raise ReviewError('请先保存并结束维度编辑。')
                db.execute('UPDATE wf_subjects SET archived=?,revision=revision+1 WHERE project=?',(int(action=='pause'),pid))
                if s['kind']=='planning' and not is_pc: db.execute('UPDATE planning.projects SET archived=?,revision=revision+1 WHERE id=?',(int(action=='pause'),pid))
                self.store.event(db,pid,action,{})
            elif action=='delete':
                if db.execute('SELECT 1 FROM wf_publications WHERE project=?',(pid,)).fetchone(): raise ReviewError('任务曾发布正式成果，永久禁止删除。')
                if body.get('confirmation')!=s['flow']: raise ReviewError('请确认彻底删除任务及全部历史，无法恢复。',422)
                if s['kind']=='planning' and not is_pc and db.execute('SELECT 1 FROM planning.dimensions WHERE project=? AND token IS NOT NULL',(pid,)).fetchone(): raise ReviewError('请先保存并结束维度编辑。')
                from data_control_context import move_to_trash
                move_to_trash(db,pid,owner)
            elif action=='reopen_request':
                if s['state'] not in TERMINAL or s['archived']: raise ReviewError('仅已完成任务可以申请重新开启。')
                reason=required(body.get('reason'),'申请原因',2000)
                if db.execute("SELECT 1 FROM wf_requests WHERE project=? AND status='pending'",(pid,)).fetchone(): raise ReviewError('已有待审核申请。')
                db.execute('INSERT INTO wf_requests(id,project,owner,kind,reason,created) VALUES(?,?,?,?,?,?)',(secrets.token_hex(16),pid,owner,'reopen',reason,stamp()))
                db.execute('UPDATE wf_subjects SET revision=revision+1 WHERE project=?',(pid,))
                self.store.event(db,pid,action,{'reason':reason})
            elif action=='artifact':
                if s['state'] not in ('content','internal') or s['archived']: raise ReviewError('请在进入最终评审前指定最终成果。')
                artifact=body.get('artifact')
                if artifact!='document':
                    if s.get('engine') == 'dossier':
                        from dossier_material import output
                        if not isinstance(artifact, str):
                            raise ReviewError('成果标识无效。', 422)
                        output(db, pid, artifact)
                    elif s['kind']=='research':
                        if not isinstance(artifact,str) or not db.execute('SELECT 1 FROM research_files f JOIN research_nodes n ON n.id=f.node WHERE n.project=? AND f.id=? AND n.deleted=0',(pid,artifact)).fetchone():
                            raise ReviewError('最终成果不可访问。',422)
                    elif is_pc:
                        if not isinstance(artifact,str) or not artifact.startswith('export:'):
                            raise ReviewError('请选择有效的外部终版文件。',422)
                        eid = artifact.split(':',1)[1]
                        erow = db.execute("SELECT file_relpath FROM pc_exports WHERE id=? AND project_id=? AND kind='wps_final'",(eid,pid)).fetchone()
                        if not erow or not (self.store.pc.assets_dir / erow['file_relpath']).is_file():
                            raise ReviewError('所选外部终版文件不存在或已失效。',422)
                    else:
                        raise ReviewError('最终成果不可访问。',422)
                db.execute('UPDATE wf_tasks SET artifact=? WHERE project=?',(artifact,pid))
                db.execute('UPDATE wf_subjects SET revision=revision+1 WHERE project=?',(pid,))
                if s.get('engine') == 'dossier':
                    from dossier_material import discard_replaced
                    discard_replaced(db, pid)
                self.store.event(db,pid,action,{'artifact':artifact})
            elif action=='link':
                if s['kind']!='planning' or s['state'] in TERMINAL or s['archived']: raise ReviewError('当前不能修改调研关联。')
                publication=body.get('publication')
                linked_name = ''
                if publication is not None:
                    prow = db.execute("SELECT p.id, p.major, p.minor, f.name FROM wf_publications p JOIN wf_subjects s ON s.project=p.project JOIN wf_flows f ON f.id=s.flow WHERE p.id=? AND s.owner=? AND s.kind='research'",(publication,owner)).fetchone()
                    if not prow: raise ReviewError('请选择可访问的正式调研成果。',422)
                    linked_name = f"{prow['name']} V{prow['major']}.{prow['minor']}"
                db.execute('UPDATE wf_tasks SET link=? WHERE project=?',(publication,pid))
                pin_publication(db,pid,publication)
                if is_pc:
                    db.execute('UPDATE pc.pc_projects SET research_publication_id=?,research_project_name=?,updated=? WHERE id=?',(publication or '',linked_name,stamp(),pid))
                db.execute('UPDATE wf_subjects SET revision=revision+1 WHERE project=?',(pid,))
                self.store.event(db,pid,action,{'publication':publication})
            else: raise ReviewError('任务操作无效。',422)
        if cleanup_pc_pid:
            self.store.pc.cleanup_project_assets(cleanup_pc_pid)
            return {'deleted':True}
        if body.get('action')=='delete': return {'id':pid,'deleted':True,'recycled':True}
        return self.store.info(owner,pid)

    def delete(self,db,s):
        pid=s['project']
        # Dossiers use whole-task recycling and ledger-aware scrub only.
        reject_dossier(subject(db, pid) or s)
        for table,key in [('wf_minutes_edits','review'),('wf_corrections','review')]:
            db.execute(f'DELETE FROM {table} WHERE {key} IN (SELECT id FROM wf_reviews WHERE project=?)',(pid,))
        db.execute('DELETE FROM wf_files WHERE material IN (SELECT id FROM wf_materials WHERE project=?)',(pid,))
        for table in ('wf_reviews','wf_materials','wf_events','wf_plans','wf_na','wf_business_versions','wf_requests','wf_research_archives','wf_planning_archives','wf_tasks','wf_subjects'):
            db.execute(f'DELETE FROM {table} WHERE project=?',(pid,))
        if s['kind']=='research':
            for table,key in [('research_versions','node'),('research_receipts','node'),('research_files','node')]: db.execute(f'DELETE FROM {table} WHERE {key} IN (SELECT id FROM research_nodes WHERE project=?)',(pid,))
            db.execute('DELETE FROM research_nodes WHERE project=?',(pid,));db.execute('DELETE FROM research_projects WHERE id=?',(pid,))
        elif s.get('engine')=='planning_center':
            db.execute('DELETE FROM pc.pc_exports WHERE project_id=?',(pid,))
            db.execute('DELETE FROM pc.pc_sections WHERE project_id=?',(pid,))
            db.execute('DELETE FROM pc.pc_projects WHERE id=?',(pid,))
        else:
            for table in ('dimensions','versions','receipts','snapshots'): db.execute(f'DELETE FROM planning.{table} WHERE project=?',(pid,))
            db.execute('DELETE FROM planning.projects WHERE id=?',(pid,))
        db.execute('DELETE FROM wf_flows WHERE id=?',(s['flow'],))

    def publications(self, owner):
        with self.store.db() as db:
            return [dict(r) for r in db.execute('SELECT p.*,f.name,s.kind,f.type FROM wf_publications p JOIN wf_subjects s ON s.project=p.project JOIN wf_flows f ON f.id=s.flow WHERE s.owner=? AND NOT EXISTS(SELECT 1 FROM dc_trash t WHERE t.project=p.project) AND NOT EXISTS(SELECT 1 FROM dc_output_state o WHERE o.publication=p.id AND o.invalid=1) ORDER BY p.created DESC',(owner,))]

    def requests(self):
        with self.store.db() as db:
            return [dict(r) for r in db.execute('SELECT r.*,f.name,s.kind AS task_kind FROM wf_requests r JOIN wf_subjects s ON s.project=r.project JOIN wf_flows f ON f.id=s.flow WHERE NOT EXISTS(SELECT 1 FROM dc_trash d WHERE d.project=r.project) ORDER BY r.created DESC')]

    def decide(self, actor, rid, body):
        with self.store.db() as db:
            r=db.execute("SELECT * FROM wf_requests WHERE id=? AND status='pending'",(rid,)).fetchone()
            if not r: raise ReviewError('申请已处理或不存在。')
            decision=body.get('decision')
            if decision not in ('approved','rejected'): raise ReviewError('审核结论无效。',422)
            s=self.store.owned(db,r['owner'],r['project'])
            if s['state'] not in TERMINAL: raise ReviewError('任务状态已经改变。')
            if decision=='approved':
                freeze_version(self.store,db,s)
                db.execute('DELETE FROM wf_research_archives WHERE project=?',(s['project'],))
                db.execute('DELETE FROM wf_planning_archives WHERE project=?',(s['project'],))
                db.execute("UPDATE wf_subjects SET state='content',major=major+1,minor=0,last_rejection=NULL,revision=revision+1,updated=? WHERE project=?",(stamp(),s['project']))
                default_art = 'document' if (s['kind']=='research' or s.get('engine')=='planning_center') else None
                db.execute('UPDATE wf_tasks SET round=round+1,artifact=? WHERE project=?',(default_art,s['project']))
                if s.get('engine') == 'dossier':
                    from dossier_material import discard_replaced
                    discard_replaced(db, s['project'])
                self.store.event(db,s['project'],'reopen',{'request':rid,'actor':actor,'reason':r['reason']})
            db.execute('UPDATE wf_requests SET status=?,actor=?,decision=?,decided=? WHERE id=?',(decision,actor,str(body.get('note',''))[:2000],stamp(),rid))
        return {'status':decision}
