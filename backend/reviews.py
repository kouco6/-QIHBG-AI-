"""Owner-only two-stage reviews; immutable materials, atomic dispositions and versions."""
import json
import logging
from research_content import has_content, material_node
import re
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import date
from research import Research, stamp, encode
from planning_projects import Projects, DIMS
from planning_center import PlanningCenter, LOCK as PC_LOCK, PlanningCenterError
from review_schema import LOCK, schema, subject
PREFIX = '/platform/v2/reviews'


class ReviewError(Exception):
    def __init__(self, message, status=409):
        super().__init__(message)
        self.status = status


def reject_dossier(subject):
    if subject.get('engine') == 'dossier':
        raise ReviewError('此操作尚未适配正式长卷，不能使用旧调研材料。')


def required(value, label, limit=100000):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ReviewError('请填写'+label+'。', 422)
    return value.strip()


def summary(s):
    if not s: return None
    return {**s, 'version': f"V{s['major']}.{s['minor']}",
            'entries': ['internal'] if s.get('unified') and s['state']=='content' and not s['archived'] else [] if s.get('unified') else ['internal', 'final'] if s['state']=='content' and s['last_rejection']=='final' else ['internal'] if s['state']=='content' else []}


class Reviews:
    def __init__(self, data):
        self.path = data / 'research.sqlite3'
        Research(self.path)
        Projects(data / 'planning-projects.sqlite3')
        self.pc = PlanningCenter(data)

    @contextmanager
    def db(self):
        from data_control_context import TRANSACTION
        active = TRANSACTION.get()
        if active is not None and active[0] == self.path.parent:
            yield active[1]
            return
        with LOCK:
            with PC_LOCK:
                db = sqlite3.connect(self.path, timeout=15)
                db.row_factory = sqlite3.Row
                db.execute('PRAGMA foreign_keys=ON')
                db.execute('ATTACH DATABASE ? AS planning', (str(self.path.parent/'planning-projects.sqlite3'),))
                db.execute('ATTACH DATABASE ? AS pc', (str(self.path.parent/'planning-center.sqlite3'),))
                try:
                    db.execute('BEGIN IMMEDIATE')
                    context_token = TRANSACTION.set((self.path.parent, db))
                    yield db
                    db.commit()
                except BaseException:
                    db.rollback()
                    raise
                finally:
                    if 'context_token' in locals(): TRANSACTION.reset(context_token)
                    db.close()

    def owned(self, db, owner, pid):
        from data_control_context import available
        available(db, pid, ReviewError)
        s = subject(db, pid)
        if not s or s['owner'] != owner: raise ReviewError('流程不存在或不可访问。', 404)
        return s

    def check(self, row, body):
        if type(body.get('revision')) is not int or row['revision'] != body['revision']:
            raise ReviewError('状态已更新，请刷新后核对；本次修改尚未保存。')

    def event(self, db, pid, action, body):
        db.execute('INSERT INTO wf_events VALUES(?,?,?,?,?)',(secrets.token_hex(16),pid,action,encode(body),stamp()))

    def info(self, owner, pid):
        with self.db() as db:
            s = self.owned(db, owner, pid)
            result = summary(s)
            result['na'] = {r['dim']:r['reason'] for r in db.execute('SELECT * FROM wf_na WHERE project=?',(pid,))}
            result['reviews'] = [dict(r) for r in db.execute('SELECT id,level,status,major,minor,created FROM wf_reviews WHERE project=? ORDER BY created DESC,rowid DESC',(pid,))]
            f = dict(db.execute('SELECT * FROM wf_flows WHERE id=?',(s['flow'],)).fetchone())
            result['flow'] = f
            if s.get('unified'):
                result['task']=dict(db.execute('SELECT * FROM wf_tasks WHERE project=?',(pid,)).fetchone())
            return result

    def listing(self, owner, project=None, version=None):
        with self.db() as db:
            # Select the latest valid review before any UI status/level filtering.
            # rowid breaks timestamp ties without relying on random review IDs.
            scope, params = '', [owner]
            if project:
                scope += ' AND r.project=?'
                params.append(project)
            if version is not None:
                if not project: raise ReviewError('查看指定版本评审需要项目。',422)
                scope += ' AND r.major=? AND r.minor=?'
                params.extend(version)
            records=db.execute("""SELECT r.id,r.project,r.level,r.major,r.minor,r.status,r.created,r.submitted,r.minutes,s.kind,s.flow,s.archived,f.name
                FROM wf_reviews r JOIN wf_subjects s ON s.project=r.project JOIN wf_flows f ON f.id=s.flow
                WHERE r.owner=? AND r.status IN ('pending','submitted') AND NOT EXISTS(SELECT 1 FROM dc_trash t WHERE t.project=r.project)""" + scope + ' ORDER BY r.created DESC,r.rowid DESC',params)
            rows, seen = [], set()
            for record in records:
                from data_control_context import available
                try:available(db,record['project'],ReviewError)
                except ReviewError as error:
                    if error.status==404:continue
                    raise
                if record['project'] in seen: continue
                seen.add(record['project'])
                rows.append(dict(record))
            for r in rows:
                minutes=json.loads(r.pop('minutes') or '{}')
                r.update(outcome=minutes.get('outcome'),disposition=minutes.get('disposition'))
            return rows

    def get(self, owner, rid):
        with self.db() as db: return self.detail(db, owner, rid)

    def detail(self, db, owner, rid):
        r = db.execute('SELECT * FROM wf_reviews WHERE id=? AND owner=?',(rid,owner)).fetchone()
        if not r: raise ReviewError('评审不存在或不可访问。',404)
        r = dict(r)
        s = self.owned(db, owner, r['project'])
        r.update(kind=s['kind'], flow=s['flow'], subject=summary(s))
        r['name'] = db.execute('SELECT name FROM wf_flows WHERE id=?',(s['flow'],)).fetchone()[0]
        for k in ('draft','minutes'): r[k] = json.loads(r[k]) if r[k] else None
        if s.get('unified') and not r['material']:
            from unified_tasks import live
            frozen=db.execute('SELECT content FROM wf_business_versions WHERE project=? AND major=? AND minor=?',(s['project'],r['major'],r['minor'])).fetchone()
            if not frozen and (r['major'],r['minor']) != (s['major'],s['minor']): raise ReviewError('该历史版本快照缺失，不能以当前内容替代。',404)
            r['snapshot']=json.loads(frozen[0]) if frozen else live(self,db,s)
            r['liveMaterial']=not bool(frozen)
        else:
            r['snapshot'] = json.loads(db.execute('SELECT content FROM wf_materials WHERE id=?',(r['material'],)).fetchone()[0])
        if s.get('unified'):
            from unified_tasks import writable_minutes
            r['minutesEditable']=writable_minutes(db,s,r)
            task_row=db.execute('SELECT artifact,engine,link FROM wf_tasks WHERE project=?',(s['project'],)).fetchone()
            r['artifact']=r['snapshot'].get('artifact', task_row['artifact'] if task_row else None)
            if s.get('engine') == 'dossier':
                from dossier_material import current_title
                current_title(r['snapshot'], r['name'])
            r['engine']=task_row['engine'] if task_row and 'engine' in task_row.keys() else ''
            if r['engine']=='planning_center':
                r['pcExports']=[dict(e) for e in db.execute("SELECT id,kind,filename,theme_name,slide_count,size_bytes,note,created FROM pc_exports WHERE project_id=? AND kind='wps_final' ORDER BY created DESC",(s['project'],))]
            if s['kind']=='research' and s['state'] in ('transferred','ended'):
                latest_pub=db.execute('SELECT id FROM wf_publications WHERE project=? ORDER BY created DESC LIMIT 1',(s['project'],)).fetchone()
                r['latestPublicationId']=latest_pub['id'] if latest_pub else None
        r['corrections'] = [dict(c) for c in db.execute('SELECT * FROM wf_corrections WHERE review=? ORDER BY created',(rid,))]
        r['history'] = [dict(v) for v in db.execute('SELECT id,level,status,major,minor,created FROM wf_reviews WHERE project=? ORDER BY created DESC,rowid DESC',(s['project'],))]
        for item in r['history']:
            item['edits'] = []
        by_id = {item['id']:item for item in r['history']}
        for row in db.execute('''SELECT e.* FROM wf_minutes_edits e JOIN wf_reviews v ON v.id=e.review WHERE v.project=? AND v.owner=? ORDER BY e.created DESC,e.id DESC''',(s['project'],owner)):
            edit=dict(row)
            edit['before']=json.loads(edit.pop('before_content'))
            edit['after']=json.loads(edit.pop('after_content'))
            by_id[edit['review']]['edits'].append(edit)
        return r

    def record_minutes(self, db, r, action, before, after, actor_name):
        if before == after and action != 'confirm': return
        from data_control_context import ADMIN
        actual = ADMIN.get()['actor']['id'] if ADMIN.get() else r['owner']
        db.execute('INSERT INTO wf_minutes_edits VALUES(?,?,?,?,?,?,?,?)',
                   (secrets.token_hex(16),r['id'],actual,actor_name or r['owner'],action,encode(before),encode(after),stamp()))
        self.event(db,r['project'],'minutes_'+action,{'review':r['id']})

    def draft_minutes(self, value):
        if not isinstance(value,dict) or len(encode(value))>120000: raise ReviewError('纪要草稿无效或过大。',422)
        limits={'date':10,'attendees':2000,'body':100000,'outcome':16,'disposition':16,'remediation':100000}
        if any(k not in limits or not isinstance(v,str) or len(v)>limits[k] for k,v in value.items()):
            raise ReviewError('纪要字段无效或过大。',422)
        return value

    def material(self, db, s, body):
        if s.get('engine') == 'dossier':
            from dossier_material import check_material, live_document
            if body.get('ready') is not True:
                raise ReviewError('请确认评审材料已保存。', 422)
            value = live_document(self, db, s)
            check_material(db, value, body)
            return value
        pid = s['project']
        if body.get('ready') is not True: raise ReviewError('请确认所有材料已保存并准备完成。',422)
        if s['kind']=='research':
            p = db.execute('SELECT * FROM research_projects WHERE id=?',(pid,)).fetchone()
            nodes = [dict(n) for n in db.execute('SELECT * FROM research_nodes WHERE project=? AND deleted=0 ORDER BY position,created,id',(pid,))]
            expected = body.get('nodes')
            if type(body.get('projectRevision')) is not int or body['projectRevision']!=p['revision'] or not isinstance(expected,dict) or any(type(v) is not int for v in expected.values()) or expected!={n['id']:n['revision'] for n in nodes}:
                raise ReviewError('调研目录或正文已更新，请刷新并确认保存后提交。')
            # Non-text media also constitutes substantive research material.
            files=db.execute('SELECT 1 FROM research_files f JOIN research_nodes n ON n.id=f.node WHERE n.project=? AND n.deleted=0',(pid,)).fetchone()
            if not any(has_content(json.loads(n['content'])) for n in nodes) and not (s.get('unified') and files): raise ReviewError('请先填写非空调研正文或上传成果文件。',422)
            return {'name':p['name'],'nodes':[material_node({**n,'content':json.loads(n['content'])}) for n in nodes]}
        if s.get('engine')=='planning_center':
            p = db.execute('SELECT * FROM pc_projects WHERE id=? AND deleted=0',(pid,)).fetchone()
            if not p or p['archived']: raise ReviewError('企划项目不存在或不可访问。')
            secs = [dict(sec) for sec in db.execute('SELECT id,revision,enabled FROM pc_sections WHERE project_id=? ORDER BY position ASC',(pid,))]
            expected = body.get('sections')
            if type(body.get('projectRevision')) is not int or body['projectRevision']!=p['revision'] or not isinstance(expected,dict) or any(type(v) is not int for v in expected.values()) or expected!={sec['id']:sec['revision'] for sec in secs}:
                raise ReviewError('企划页面或配置已更新，请刷新并确认保存后提交。')
            task_row = db.execute('SELECT artifact FROM wf_tasks WHERE project=?',(pid,)).fetchone()
            artifact = (task_row['artifact'] if task_row else None) or 'document'
            if artifact.startswith('export:'):
                eid = artifact.split(':',1)[1]
                erow = db.execute("SELECT * FROM pc_exports WHERE id=? AND project_id=? AND kind='wps_final'",(eid,pid)).fetchone()
                if not erow or not (self.pc.assets_dir / erow['file_relpath']).is_file():
                    raise ReviewError('指定的外部终版文件不存在或已失效，请重新上传或切换企划输出。',422)
            else:
                ok, msg = self.pc.has_substantive_content({'id':s['owner'],'role':'user'}, pid, db=db)
                if not ok:
                    raise ReviewError(msg, 422)
            return {'kind':'planning_center','name':p['name']}
        p = db.execute('SELECT * FROM planning.projects WHERE id=?',(pid,)).fetchone()
        if not p or p['archived']: raise ReviewError('请先恢复企划项目。')
        dims = [dict(d) for d in db.execute('SELECT * FROM planning.dimensions WHERE project=?',(pid,))]
        if any(d['token'] for d in dims): raise ReviewError('请先保存并结束所有维度编辑。')
        expected=body.get('dimensions')
        if not isinstance(expected,dict) or any(type(v) is not int for v in expected.values()) or expected!={d['dim']:d['revision'] for d in dims} or type(body.get('projectRevision')) is not int or body['projectRevision']!=p['revision']:
            raise ReviewError('企划材料已更新，请刷新后确认。')
        na = {r['dim']:r['reason'] for r in db.execute('SELECT * FROM wf_na WHERE project=?',(pid,))}
        missing = [d['dim'] for d in dims if not d['applied'] and not na.get(d['dim'])]
        if missing: raise ReviewError('尚缺正式内容或不适用原因：'+'、'.join(missing),422)
        return {'name':p['name'],'type':p['type'],'template':p['template'],'dimensions':{d['dim']:{'applied':json.loads(d['applied']) if d['applied'] and not na.get(d['dim']) else None,'na':na.get(d['dim'])} for d in dims}}

    def new_review(self, db, s, level, material):
        rid, now = secrets.token_hex(16), stamp()
        db.execute('INSERT INTO wf_reviews(id,project,owner,level,major,minor,material,created) VALUES(?,?,?,?,?,?,?,?)',(rid,s['project'],s['owner'],level,s['major'],s['minor'],material,now))
        db.execute('UPDATE wf_subjects SET state=?,revision=revision+1,updated=? WHERE project=?',(level,now,s['project']))
        self.event(db,s['project'],'submit',{'review':rid,'level':level,'material':material,'version':summary(s)['version']})
        return rid

    def freeze_pc_material(self, db, s, artifact):
        from urllib.parse import quote
        pid, owner = s['project'], s['owner']
        task_row = db.execute('SELECT link FROM wf_tasks WHERE project=?',(pid,)).fetchone()
        from unified_tasks import _linked_pub
        linked_pub = _linked_pub(db, owner, task_row['link'] if task_row else None, pid)
        mid = secrets.token_hex(16)
        if artifact and artifact.startswith('export:'):
            eid = artifact.split(':', 1)[1]
            erow = db.execute("SELECT * FROM pc_exports WHERE id=? AND project_id=? AND kind='wps_final'",(eid,pid)).fetchone()
            if not erow:
                raise ReviewError('指定的外部终版文件不存在，请核对企划输出。',422)
            fp = self.pc.assets_dir / erow['file_relpath']
            if not fp.is_file():
                raise ReviewError('指定的外部终版文件已丢失，请重新上传。',422)
            payload = fp.read_bytes()
            fname = erow['filename']
            mime = 'application/pdf' if fname.lower().endswith('.pdf') else 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
            fid = secrets.token_hex(16)
            db.execute('INSERT INTO wf_files VALUES(?,?,?,?,?)',(fid,mid,fname,mime,payload))
            file_url = PREFIX+'/materials/'+mid+'/files/'+fid+'/'+quote(fname,safe='')
            p_row = db.execute('SELECT name,preset,template_name,template_version FROM pc_projects WHERE id=?',(pid,)).fetchone()
            frozen = {
                'kind':'planning_center',
                'outputMode':'external',
                'name':p_row['name'] if p_row else '',
                'projectId':pid,
                'templateName':((p_row['template_name'] if 'template_name' in p_row.keys() else '') or p_row['preset']) if p_row else '',
                'templateVersion':(p_row['template_version'] if 'template_version' in p_row.keys() else '') if p_row else '',
                'linkedPublication':linked_pub,
                'externalFile':{
                    'id':fid,'exportId':eid,'filename':fname,'mime':mime,
                    'slideCount':erow['slide_count'],'sizeBytes':len(payload),'note':erow['note'],'url':file_url,
                },
                'attachments':[{'id':fid,'name':fname,'mime':mime,'url':file_url}],
            }
            db.execute('INSERT INTO wf_materials VALUES(?,?,?,?)',(mid,pid,encode(frozen),stamp()))
            return mid

        try:
            snapshot, freeze_files, url_rewrites = self.pc.build_deck_snapshot(
                {'id':owner,'role':'user'}, pid, include_pptx=True, linked_publication=linked_pub, db=db
            )
        except PlanningCenterError as err:
            raise ReviewError(str(err), err.status) from None
        if not snapshot.get('sections'):
            raise ReviewError('当前企划没有启用页面，无法固化发布。',422)
        for finfo in freeze_files.values():
            db.execute('INSERT INTO wf_files VALUES(?,?,?,?,?)',(finfo['id'],mid,finfo['filename'],finfo['mime'],finfo['payload']))
        raw = encode(snapshot)
        for old_url, fid in url_rewrites.items():
            finfo = freeze_files[fid]
            new_url = PREFIX+'/materials/'+mid+'/files/'+fid+'/'+quote(finfo['filename'],safe='')
            raw = raw.replace(old_url, new_url)
        frozen = json.loads(raw)
        attachments = []
        if frozen.get('pptxFile') and frozen['pptxFile'].get('id'):
            pf = frozen['pptxFile']
            pf_url = PREFIX+'/materials/'+mid+'/files/'+pf['id']+'/'+quote(pf['filename'],safe='')
            pf['url'] = pf_url
            attachments.append({'id':pf['id'],'name':pf['filename'],'mime':pf['mime'],'url':pf_url})
        frozen['attachments'] = attachments
        db.execute('INSERT INTO wf_materials VALUES(?,?,?,?)',(mid,pid,encode(frozen),stamp()))
        return mid

    def freeze_material(self, db, s, value, all_files=False):
        reject_dossier(s)
        mid=secrets.token_hex(16)
        raw=encode(value)
        attachments=[]
        from urllib.parse import quote
        file_ids=set(re.findall(r'/(?:platform/v2/research|api)/files/([a-f0-9]{32})/',raw))
        if all_files:
            file_ids.update(r[0] for r in db.execute('SELECT f.id FROM research_files f JOIN research_nodes n ON n.id=f.node WHERE n.project=? AND n.deleted=0',(s['project'],)))
        for fid in sorted(file_ids):
            f=db.execute('SELECT f.* FROM research_files f JOIN research_nodes n ON n.id=f.node WHERE f.id=? AND n.project=?',(fid,s['project'])).fetchone()
            if not f: raise ReviewError('成果引用的文件已不可访问。',422)
            db.execute('INSERT INTO wf_files VALUES(?,?,?,?,?)',(fid,mid,f['filename'],f['mime'],f['payload']))
            attachments.append({'id':fid,'name':f['filename'],'mime':f['mime'],'url':PREFIX+'/materials/'+mid+'/files/'+fid+'/'+quote(f['filename'],safe='')})
            raw=re.sub(r'/(?:platform/v2/research|api)/files/'+fid+r'/',PREFIX+'/materials/'+mid+'/files/'+fid+'/',raw)
        frozen=json.loads(raw);frozen['attachments']=attachments
        db.execute('INSERT INTO wf_materials VALUES(?,?,?,?)',(mid,s['project'],encode(frozen),stamp()))
        return mid

    def submit(self, owner, pid, body):
        with self.db() as db:
            s = self.owned(db,owner,pid)
            self.check(s,body)
            if s['state']!='content' or s['archived']: raise ReviewError('当前阶段不能提交评审。')
            level = body.get('level')
            if level not in summary(s)['entries']: raise ReviewError('当前仅允许进入内部评审。')
            value = self.material(db,s,body)
            if s.get('unified'):
                rid=self.new_review(db,s,level,'')
                return self.detail(db,owner,rid)
            mid = secrets.token_hex(16)
            raw=encode(value)
            attachments=[]
            for fid in set(re.findall(r'/(?:platform/v2/research|api)/files/([a-f0-9]{32})/', raw)):
                f=db.execute('SELECT f.* FROM research_files f JOIN research_nodes n ON n.id=f.node JOIN research_projects p ON p.id=n.project WHERE f.id=? AND p.owner=? AND p.deleted=0',(fid,owner)).fetchone()
                if not f: raise ReviewError('材料中引用的附件不可访问，请先核对。',422)
                db.execute('INSERT INTO wf_files VALUES(?,?,?,?,?)',(fid,mid,f['filename'],f['mime'],f['payload']))
                from urllib.parse import quote
                attachments.append({'id':fid,'name':f['filename'],'mime':f['mime'],'url':PREFIX+'/materials/'+mid+'/files/'+fid+'/'+quote(f['filename'],safe='')})
                raw=re.sub(r'/(?:platform/v2/research|api)/files/'+fid+r'/',PREFIX+'/materials/'+mid+'/files/'+fid+'/',raw)
            frozen=json.loads(raw)
            frozen['attachments']=attachments
            db.execute('INSERT INTO wf_materials VALUES(?,?,?,?)',(mid,pid,encode(frozen),stamp()))
            rid = self.new_review(db,s,level,mid)
            return self.detail(db,owner,rid)

    def minutes(self, value, s, level):
        if not isinstance(value,dict): raise ReviewError('会议纪要无效。',422)
        result = {k:required(value.get(k),label,limit) for k,label,limit in [('date','评审日期',10),('attendees','参会人员',2000),('body','会议纪要正文',100000)]}
        try: date.fromisoformat(result['date'])
        except ValueError: raise ReviewError('评审日期无效。',422)
        outcome, disposition = value.get('outcome'),value.get('disposition')
        if outcome not in ('pass','fail'): raise ReviewError('请选择评审结论。',422)
        allowed = ('final',) if level=='internal' else ('planning','end') if s['kind']=='research' else ('establish','end')
        if outcome=='pass' and disposition not in allowed: raise ReviewError('请选择通过后的处置。',422)
        # Kept for older minutes and clients; new reviews need no separate remediation field.
        remediation=value.get('remediation','') if outcome=='fail' else ''
        if not isinstance(remediation,str) or len(remediation)>100000: raise ReviewError('整改要求格式无效或过大。',422)
        result.update(outcome=outcome,disposition=disposition if outcome=='pass' else None,remediation=remediation.strip())
        return result

    def act(self, owner, rid, body, planning_factory=None, actor_name=None):
        from data_control_context import TRANSACTION
        active = TRANSACTION.get()
        nested = active is not None and active[0] == self.path.parent
        with self.db() as db:
            r = self.detail(db,owner,rid)
            self.check(r,body)
            s = self.owned(db,owner,r['project'])
            action = body.get('action')
            if action=='withdraw' and s.get('unified'):
                if r['status']!='pending' or r['level']!='internal' or s['state']!='internal' or s['archived']: raise ReviewError('仅当前内部待评审可以撤回。')
                db.execute("UPDATE wf_reviews SET status='withdrawn',revision=revision+1 WHERE id=?",(rid,))
                db.execute("UPDATE wf_subjects SET state='content',revision=revision+1 WHERE project=?",(s['project'],))
                self.event(db,s['project'],'withdraw',{'review':rid})
                return self.detail(db,owner,rid)
            if action=='withdraw':
                raise ReviewError('评审不支持撤回，请在评审中填写结论。')
            if action in ('edit','correct') and s.get('unified'):
                from unified_tasks import writable_minutes
                if not writable_minutes(db,s,r): raise ReviewError('暂停、历史版本及已完成任务的纪要只读。')
            if action=='edit':
                if r['status'] not in ('submitted','withdrawn'): raise ReviewError('待评审纪要请保存草稿。')
                before=r['minutes'] if r['status']=='submitted' else r['draft'] or {}
                if r['status']=='submitted':
                    incoming=body.get('minutes')
                    if not isinstance(incoming,dict): raise ReviewError('会议纪要无效。',422)
                    if any(incoming.get(k)!=before.get(k) for k in ('outcome','disposition')):
                        raise ReviewError('已生效的评审结论和处置不可修改。',422)
                    value=self.minutes(incoming,s,r['level'])
                    db.execute('UPDATE wf_reviews SET minutes=? WHERE id=?',(encode(value),rid))
                else:
                    value=self.draft_minutes(body.get('minutes'))
                    db.execute('UPDATE wf_reviews SET draft=? WHERE id=?',(encode(value),rid))
                self.record_minutes(db,r,action,before,value,actor_name)
            elif action=='correct':
                if r['status']!='submitted': raise ReviewError('只能追加更正已提交的纪要。')
                text = required(body.get('text'),'更正内容')
                db.execute('INSERT INTO wf_corrections VALUES(?,?,?,?,?)',(secrets.token_hex(16),rid,text,owner,stamp()))
            else:
                if r['status']!='pending' or s['state']!=r['level'] or s['archived']: raise ReviewError('评审状态已改变，不能修改。')
                if action=='draft':
                    value=self.draft_minutes(body.get('minutes'))
                    db.execute('UPDATE wf_reviews SET draft=? WHERE id=?',(encode(value),rid))
                    self.record_minutes(db,r,action,r['draft'] or {},value,actor_name)
                elif action=='confirm':
                    value=self.minutes(body.get('minutes'),s,r['level'])
                    if s.get('engine') == 'dossier':
                        from dossier_material import check_material
                        if body.get('subjectRevision') != s['revision']:
                            raise ReviewError('任务状态已变化，请刷新后重新确认。')
                        check_material(db, r['snapshot'], body, value['outcome'] == 'pass')
                    if r['level']=='final' and s['kind']=='research' and value['outcome']=='pass' and value['disposition']=='planning' and not s.get('unified'):
                        raise ReviewError('旧十二维「企划项目」已下线，历史非统一调研终审请选择「通过，任务结束」，后续企划请在「任务进度」新建。', 410)
                    if s.get('unified'):
                        from unified_tasks import is_task
                        if value['outcome']=='pass' and not is_task(db,s['project'])['artifact']: raise ReviewError('请先指定唯一最终成果，再进入或确认最终评审。',422)
                    self.record_minutes(db,r,action,r['draft'] or {},value,actor_name)
                    db.execute("UPDATE wf_reviews SET status='submitted',minutes=?,submitted=? WHERE id=?",(encode(value),stamp(),rid))
                    if value['outcome']=='fail':
                        if s.get('unified'):
                            from unified_tasks import freeze_version
                            freeze_version(self,db,s)
                            default_art='document' if (s['kind']=='research' or s.get('engine')=='planning_center') else None
                            db.execute('UPDATE wf_tasks SET artifact=? WHERE project=?',(default_art,s['project']))
                            if s.get('engine') == 'dossier':
                                from dossier_material import discard_replaced
                                discard_replaced(db, s['project'])
                        major=s['major']+1;minor=0
                        db.execute("UPDATE wf_subjects SET state='content',major=?,minor=?,last_rejection=?,revision=revision+1,updated=? WHERE project=?",(major,minor,r['level'],stamp(),s['project']))
                    elif r['level']=='internal':
                        self.new_review(db,s,'final',r['material'])
                    else:
                        disposition=value['disposition']
                        state='transferred' if disposition=='planning' else 'established' if disposition=='establish' else 'ended'
                        if s.get('unified'):
                            from unified_tasks import live,is_task
                            artifact=is_task(db,s['project'])['artifact']
                            if s.get('engine') == 'dossier':
                                from dossier_material import freeze
                                mid = freeze(self, db, s)
                            elif s.get('engine')=='planning_center':
                                if artifact=='document':
                                    ok, msg = self.pc.has_substantive_content({'id':s['owner'],'role':'user'}, s['project'], db=db)
                                    if not ok: raise ReviewError(msg, 422)
                                mid=self.freeze_pc_material(db,s,artifact)
                            else:
                                value_now=live(self,db,s)
                                if s['kind']=='planning' and db.execute('SELECT 1 FROM planning.dimensions WHERE project=? AND token IS NOT NULL',(s['project'],)).fetchone(): raise ReviewError('请先保存并结束维度编辑，再确认发布。')
                                if artifact=='document':
                                    if s['kind']=='research':
                                        if not any(has_content(n['content']) for n in value_now['nodes']): raise ReviewError('指定的平台文档为空，无法正式发布。',422)
                                    elif any(not d['applied'] and not d['na'] for d in value_now['dimensions'].values()): raise ReviewError('企划正式内容或不适用原因尚未齐备。',422)
                                if artifact!='document':
                                    f=db.execute('SELECT f.* FROM research_files f JOIN research_nodes n ON n.id=f.node WHERE f.id=? AND n.project=? AND n.deleted=0',(artifact,s['project'])).fetchone()
                                    if not f: raise ReviewError('指定成果文件已不可访问，请核对成果。')
                                    from urllib.parse import quote
                                    value_now={'name':value_now['name'],'nodes':[], 'file':'/platform/v2/research/files/'+f['id']+'/'+quote(f['filename'],safe='')}
                                mid=self.freeze_material(db,s,value_now)
                            db.execute('INSERT INTO wf_publications VALUES(?,?,?,?,?,?,?,?,?)',(secrets.token_hex(16),s['project'],s['major'],s['minor'],is_task(db,s['project'])['round'],rid,mid,artifact,stamp()))
                            db.execute('UPDATE wf_reviews SET material=? WHERE id=?',(mid,rid))
                            if disposition=='establish' and s['kind']=='planning':
                                try:
                                    from knowledge_ingest import enqueue_final
                                    enqueue_final(db,s,rid,mid,artifact,actor_name or '')
                                except Exception:
                                    logging.getLogger(__name__).exception('enqueue approved final for knowledge failed')
                                try:
                                    from planning_handoff import enqueue_handoff
                                    enqueue_handoff(db,s,rid,mid,artifact,actor_name or '',value.get('date',''))
                                except Exception:
                                    logging.getLogger(__name__).exception('enqueue approved final for planning handoff failed')
                        if disposition=='planning' and not s.get('unified'):
                            if not planning_factory: raise ReviewError('当前模版尚未准备好，无法转企划。')
                            f=dict(db.execute('SELECT * FROM wf_flows WHERE id=?',(s['flow'],)).fetchone())
                            if f['planning']: raise ReviewError('该流程已有关联企划。')
                            template,initial=planning_factory(f['name'])
                            pid,now=secrets.token_hex(16),stamp()
                            db.execute('INSERT INTO planning.projects(id,owner,name,type,template,created,updated) VALUES(?,?,?,?,?,?,?)',(pid,owner,f['name'],f['type'],template,now,now))
                            for dim in DIMS: db.execute('INSERT INTO planning.dimensions(project,dim,working) VALUES(?,?,?)',(pid,dim,encode(initial[dim])))
                            db.execute('INSERT INTO wf_subjects(project,flow,owner,kind,updated) VALUES(?,?,?,?,?)',(pid,s['flow'],owner,'planning',now))
                            db.execute('UPDATE wf_flows SET planning=? WHERE id=?',(pid,s['flow']))
                            db.execute('UPDATE research_projects SET planning_project_id=?,revision=revision+1 WHERE id=?',(pid,s['flow']))
                            self.event(db,pid,'created',{'research':s['flow'],'review':rid,'material':r['material']})
                        db.execute('UPDATE wf_subjects SET state=?,revision=revision+1,updated=? WHERE project=?',(state,stamp(),s['project']))
                    self.event(db,s['project'],'decision',{'review':rid,**value})
                else: raise ReviewError('评审操作无效。',422)
            db.execute('UPDATE wf_reviews SET revision=revision+1 WHERE id=?',(rid,))
            result = self.detail(db,owner,rid)
        if not nested:
            try:
                from knowledge_ingest import drain_outbox
                drain_outbox(self.path.parent)
            except Exception:
                logging.getLogger(__name__).exception('drain knowledge ingest outbox failed')
        return result

    def file(self, owner, mid, fid):
        with self.db() as db:
            f=db.execute('SELECT f.* FROM wf_files f JOIN wf_materials m ON m.id=f.material JOIN wf_subjects s ON s.project=m.project WHERE f.material=? AND f.id=? AND s.owner=?',(mid,fid,owner)).fetchone()
            if not f: raise ReviewError('材料附件不存在或不可访问。',404)
            from data_control_context import available
            project=db.execute('SELECT project FROM wf_materials WHERE id=?',(mid,)).fetchone()[0]
            available(db,project,ReviewError)
            return dict(f)

    def manage(self, owner, pid, body):
        with self.db() as db:
            managed=self.owned(db,owner,pid).get('unified')
        if managed and body.get('action')!='na':
            from unified_tasks import Tasks
            return Tasks(self).manage(owner,pid,body)
        with self.db() as db:
            s=self.owned(db,owner,pid);self.check(s,body)
            action=body.get('action')
            if action=='reopen':
                if s['state']!='ended' or s['archived']: raise ReviewError('仅未归档的调研结束或企划结束支持重启。')
                reason=required(body.get('reason'),'重启原因')
                db.execute("UPDATE wf_subjects SET state='content',major=major+1,minor=0,last_rejection=NULL WHERE project=?",(pid,))
                self.event(db,pid,'reopen',{'reason':reason})
            elif action in ('archive','unarchive'):
                if s['kind']=='planning' and db.execute('SELECT 1 FROM planning.dimensions WHERE project=? AND token IS NOT NULL',(pid,)).fetchone():
                    raise ReviewError('请先保存并结束所有维度编辑。')
                db.execute('UPDATE wf_subjects SET archived=? WHERE project=?',(int(action=='archive'),pid))
                if s['kind']=='planning': db.execute('UPDATE planning.projects SET archived=?,revision=revision+1 WHERE id=?',(int(action=='archive'),pid))
                self.event(db,pid,action,{})
            elif action=='na':
                if s['kind']!='planning' or s['state'] not in (('content','internal','final') if s.get('unified') else ('content',)) or s['archived'] or body.get('dim') not in DIMS: raise ReviewError('当前不能修改维度适用性。')
                if body.get('reason'):
                    reason=required(body.get('reason'),'不适用原因',2000)
                    db.execute('INSERT OR REPLACE INTO wf_na VALUES(?,?,?)',(pid,body['dim'],reason))
                else: db.execute('DELETE FROM wf_na WHERE project=? AND dim=?',(pid,body['dim']))
                self.event(db,pid,'na',{'dim':body['dim'],'reason':body.get('reason','')})
            else: raise ReviewError('流程操作无效。',422)
            db.execute('UPDATE wf_subjects SET revision=revision+1,updated=? WHERE project=?',(stamp(),pid))
        return self.info(owner,pid)
