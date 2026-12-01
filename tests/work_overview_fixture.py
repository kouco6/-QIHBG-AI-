"""Disposable local server for work-overview.browser.cjs; synthetic facts only."""
import json
import secrets
import sqlite3
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend'))
from identity import Identity
from reviews import Reviews
from http_server import Server


def main():
    with tempfile.TemporaryDirectory(prefix='v2-independent-overview-') as folder:
        data=Path(folder)
        identity=Identity(data/'identity.sqlite3')
        initial,password=secrets.token_urlsafe(20),secrets.token_urlsafe(20)
        salt=secrets.token_hex(16)
        identity.bootstrap('overview-test','合成总览验收',salt,identity.password_hash(initial,salt),'synthetic')
        token,_=identity.login('overview-test',initial,False)
        identity.change_password(token,initial,password)
        token,_=identity.login('overview-test',password,False)
        owner=identity.current(token)['id']
        Reviews(data)
        with sqlite3.connect(data/'research.sqlite3') as db:
            def task(number,name,created,events,due=None):
                pid=f'{number:032x}'
                stamp=lambda day:day+'T04:00:00+00:00'
                state=events[-1][1]
                actual='ended' if state=='done' else 'content' if state in ('research','paused') else state
                db.execute('INSERT INTO wf_flows(id,owner,name,type,created) VALUES(?,?,?,?,?)',(pid,owner,name,'single',stamp(created)))
                db.execute('INSERT INTO wf_subjects(project,flow,owner,kind,state,archived,updated) VALUES(?,?,?,?,?,?,?)',(pid,pid,owner,'research',actual,int(state=='paused'),stamp(events[-1][0])))
                db.execute("INSERT INTO wf_tasks(project,artifact) VALUES(?,'document')",(pid,))
                for i,(day,stage) in enumerate(events):
                    action='created' if i==0 else 'decision' if stage=='done' else 'pause' if stage=='paused' else 'submit'
                    body={'version':'V1.0','kind':'research'} if action=='created' else {'level':stage,'version':'V1.0'} if action=='submit' else {}
                    if stage=='done':
                        rid=pid+'review';mid=pid+'material';pub=pid+'pub'
                        db.execute("INSERT INTO wf_materials VALUES(?,?,?,?)",(mid,pid,json.dumps({'name':name+'报告'},ensure_ascii=False),stamp(day)))
                        db.execute("INSERT INTO wf_reviews(id,project,owner,level,major,minor,material,status,created) VALUES(?,?,?,'final',1,0,?,'submitted',?)",(rid,pid,owner,mid,stamp(day)))
                        db.execute("INSERT INTO wf_publications VALUES(?,?,1,0,1,?,?,?,?)",(pub,pid,rid,mid,'document',stamp(day)))
                        body={'review':rid,'outcome':'pass','disposition':'end'}
                    eid=pid+str(i)
                    db.execute('INSERT INTO wf_events VALUES(?,?,?,?,?)',(eid,pid,action,json.dumps(body),stamp(day)))
                if due:
                    db.execute('INSERT INTO wf_events VALUES(?,?,?,?,?)',(pid+'plan',pid,'plan',json.dumps({'stage':pid+str(len(events)-1),'before':None,'after':due}),stamp(events[-1][0])))
                return pid
            task(1,'合成十月服务机器人','2026-10-03',[('2026-10-03','research'),('2026-10-12','internal'),('2026-10-14','done')])
            task(2,'合成工业机器人','2026-11-10',[('2026-11-10','research'),('2026-11-20','internal'),('2026-11-23','final'),('2026-11-24','done')])
            task(3,'合成园区能源','2026-11-18',[('2026-11-18','research'),('2026-11-21','internal'),('2026-11-26','final')],'2026-11-28')
            task(4,'合成具身智能','2026-11-12',[('2026-11-12','research')],'2026-11-26')
            task(5,'合成仓储机器人','2026-11-13',[('2026-11-13','research')],'2026-11-25')
            task(6,'合成医疗机器人','2026-11-14',[('2026-11-14','research'),('2026-11-22','internal'),('2026-11-24','paused')],'2026-11-25')
            task(7,'合成新能源','2026-11-24',[('2026-11-24','research')])
        with sqlite3.connect(data/'planning-center.sqlite3') as db:
            db.executescript('CREATE TABLE pc_projects(id,name,owner);CREATE TABLE pc_exports(id,project_id,owner,kind,filename,slide_count,created);')
            db.execute('INSERT INTO pc_projects VALUES(?,?,?)',('c'*32,'合成企划作品',owner))
            db.execute('INSERT INTO pc_exports VALUES(?,?,?,?,?,?,?)',('export-test','c'*32,owner,'wps_final','synthetic.pptx',18,'2026-11-27T04:00:00Z'))
        settings=SimpleNamespace(port=0,data=data)
        with Server(settings,identity,None) as server:
            fixture={'url':f'http://127.0.0.1:{server.server_port}','data':folder,'admin':{'login':'overview-test','password':password}}
            target=Path(sys.argv[1]);target.write_text(json.dumps(fixture));target.chmod(0o600)
            print('合成总览验收服务已就绪',flush=True)
            server.serve_forever()

if __name__=='__main__':main()
