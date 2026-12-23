"""Isolated personnel UI fixture; synthetic directory and temporary accounts only."""
import json
import os
import time
from pathlib import Path
import signal
import sys
import tempfile
from types import SimpleNamespace
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend'))
from identity import Identity
from dingtalk import Config,DingTalk
from dingtalk_directory import member,sync
from http_server import Server

def stop(*_): raise KeyboardInterrupt

if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='v2-personnel-browser-') as tmp:
        identity=Identity(Path(tmp)/'identity.sqlite3')
        provision=lambda login,name,old:old or 'opaque-'+login
        password='synthetic-password'
        salt='00'*16
        identity.bootstrap('fixture-admin','隔离管理员',salt,identity.password_hash(password,salt),'opaque-admin')
        with identity.db() as db:
            db.execute('UPDATE account SET must_change_password=0')
            admin=db.execute('SELECT id FROM account').fetchone()[0]
        cookie=identity.issue_session(admin)
        departments=[{'id':'10','parent_id':'99','name':'示例业务部'},{'id':'12','parent_id':'10','name':'产品组'},{'id':'13','parent_id':'10','name':'设计组'},{'id':'30','parent_id':'88','name':'运营组'}]
        raw=[('lin','林若晨','产品经理',12),('chen','陈思远','企划专员',12),('su','苏予安','体验设计师',13),('zhou','周沐','运营专员',30)]
        people=[]
        for key,name,title,dept in raw:
            person=member({'userid':key,'unionid':key+'-union','name':name,'title':title,'avatar':'https://avatar.invalid/'+key+'.svg','dept_id_list':[dept]})
            person['departments']=[d for d in departments if d['id']==str(dept)]
            people.append(person)
            if key not in {'admin','chen'}:
                token=identity.dingtalk_login('corp','client',person['subject'],name,'企划',provision,profile=person)
                if key=='su':
                    with identity.db() as db: db.execute('UPDATE account SET active=0 WHERE id=?',(identity.current(token)['id'],))
        identity.create_account(cookie,{'login':'local-user','name':'本地测试账号','role':'user','tags':['UI'],'password':password},provision)
        settings=SimpleNamespace(port=0,data=Path(tmp),provision_account=provision)
        with Server(settings,identity,None) as server:
            url=f'http://127.0.0.1:{server.server_port}'
            server.dingtalk=DingTalk(Config('corp','client','synthetic',url+'/api/auth/dingtalk/callback'))
            def fetch(progress=None):
                selected=people
                if progress:
                    if os.environ.get('PERSONNEL_REVIEW') and fetch.count>=5:
                        selected=people[:2]
                    fetch.count+=1
                    progress('departments',departments=len(departments),members=0)
                    progress('members',departments=len(departments),members=len(selected))
                    time.sleep(float(os.environ.get('PERSONNEL_SYNC_DELAY','0.8')))
                return {'departments':departments,'members':selected}
            fetch.count=0
            server.dingtalk.directory.fetch=fetch
            server.dingtalk.directory.personal=lambda subject:next(p for p in people if p['subject']==subject)
            sync(identity,server.dingtalk,cookie)
            print(json.dumps({'url':url,'data':tmp,'admin':{'login':'fixture-admin','password':password}}),flush=True)
            for name in ['SIGTERM','SIGINT']: signal.signal(getattr(signal,name),stop)
            try:server.serve_forever()
            except KeyboardInterrupt:pass
