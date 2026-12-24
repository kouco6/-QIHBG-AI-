import sys,json,secrets,tempfile,threading,unittest,http.client,io,zipfile
from pathlib import Path
from types import SimpleNamespace
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend'))
from identity import Identity
from http_server import Server
from planning_templates import archive

class BackendTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix='v2-backend-')
        data=Path(self.tmp.name)
        self.identity=Identity(data/'identity.sqlite3')
        self.initial,self.password=secrets.token_urlsafe(20),secrets.token_urlsafe(20)
        salt=secrets.token_hex(16)
        self.identity.bootstrap('test-admin','测试管理员',salt,self.identity.password_hash(self.initial,salt),'v2-admin')
        token,_=self.identity.login('test-admin',self.initial,False)
        self.identity.change_password(token,self.initial,self.password)
        self.token,_=self.identity.login('test-admin',self.password,False)
        settings=SimpleNamespace(port=0,data=data,provision_account=lambda login,name,previous:previous or 'v2-'+login)
        self.server=Server(settings,self.identity,None)
        self.thread=threading.Thread(target=self.server.serve_forever,daemon=True);self.thread.start()
    def tearDown(self):
        self.server.shutdown();self.server.server_close();self.thread.join();self.tmp.cleanup()
    def req(self,path,method='GET',data=None,token=True,origin=True,raw=False):
        h={}
        if token:h['Cookie']='bg_platform_session='+self.token
        if origin:h['Origin']=f'http://127.0.0.1:{self.server.server_port}'
        if data is not None:
            h['Content-Type']='application/octet-stream' if raw else 'application/json'
            data=data if raw else json.dumps(data)
        c=http.client.HTTPConnection('127.0.0.1',self.server.server_port,timeout=20)
        c.request(method,path,body=data,headers=h);r=c.getresponse();b=r.read();headers=dict(r.getheaders());status=r.status;c.close()
        return status,b,headers
    def test_personnel_crud_and_live_session_authority(self):
        status,body,_=self.req('/platform/accounts','POST',{'login':'member','name':'测试人员','role':'user','tags':['企划'],'password':self.initial})
        self.assertEqual(status,201);person=json.loads(body)
        self.assertEqual(self.req('/platform/accounts/'+person['id'],'PATCH',{'name':'更新姓名'})[0],200)
        self.assertEqual(self.req('/platform/accounts/'+person['id'],'PATCH',{'active':False})[0],200)
        self.assertEqual(self.req('/platform/accounts/'+person['id'],'DELETE')[0],405)
        self.assertEqual(self.req('/platform/accounts','POST',{},origin=False)[0],403)
        self.assertNotIn('experience',json.loads(self.req('/platform/session')[1]))
    def test_twelve_dimension_baseline_and_sandbox(self):
        status,body,_=self.req('/platform/v2/planning-templates');self.assertEqual(status,200,body)
        cat=json.loads(body);version=next(v for v in cat['items'] if v['id']==cat['active'])
        self.assertEqual(len(version['dimensions']),12)
        for value in version['dimensions'].values():
            url='/platform/v2/planning-templates/preview/'+cat['previewTicket']+'/'+cat['active']+'/'+value['entry']
            code,html,headers=self.req(url,token=False)
            self.assertEqual(code,200);self.assertIn('sandbox allow-scripts',headers['Content-Security-Policy']);self.assertIn(b'v2-theme',html)
        self.assertEqual(len(json.loads(self.req('/platform/v2/planning-templates/samples')[1])),12)
    def test_template_import_apply_and_rollback(self):
        _,body,_=self.req('/platform/v2/planning-templates');cat=json.loads(body)
        files={p.relative_to(ROOT/'baseline').as_posix():p.read_bytes() for p in (ROOT/'baseline').rglob('*') if p.is_file()}
        m=json.loads(files['manifest.json']);m['version']='2.0.0-test';files['manifest.json']=json.dumps(m).encode()
        status,b,_=self.req('/platform/v2/planning-templates/import','POST',archive(files),raw=True);self.assertEqual(status,201,b)
        new=json.loads(b)
        status,b,_=self.req('/platform/v2/planning-templates/apply','POST',{'id':new['id'],'revision':cat['revision']});self.assertEqual(status,200,b)
        current=json.loads(b)
        self.assertEqual(self.req('/platform/v2/planning-templates/apply','POST',{'id':cat['active'],'revision':current['revision']})[0],200)
    def test_removed_interfaces_and_asset_authorization(self):
        for path in ['/work/bg','/bg/','/experience/','/portal/index.html','/platform/planning-templates']:
            self.assertEqual(self.req(path)[0],404,path)
        self.assertEqual(self.req('/v2/../backend/identity.py')[0],400)
    def test_management_admin_and_reviewer_boundaries(self):
        path = '/platform/v2/management?dataset=weekly'
        self.assertEqual(self.req(path, token=False)[0], 401)
        self.assertEqual(self.req(path)[0], 200)
        status, body, _ = self.req('/platform/accounts', 'POST', {
            'login': 'report-member', 'name': '测试审核员', 'role': 'user',
            'tags': ['企划'], 'password': self.initial,
        })
        self.assertEqual(status, 201)
        member = json.loads(body)
        result = self.req('/platform/hub/reviewers/appoint', 'POST', {
            'account_id': member['id'], 'display_name': member['name'],
        })
        self.assertEqual(result[0], 200)
        session, _ = self.identity.login(member['login'], self.initial, False)
        self.identity.change_password(session, self.initial, self.password)
        self.token, _ = self.identity.login(member['login'], self.password, False)
        self.assertTrue(json.loads(self.req('/platform/hub/session')[1])['can_review'])
        self.assertNotIn('management', json.loads(self.req('/platform/session')[1])['modules'])
        self.assertEqual(self.req(path)[0], 403)
        self.assertEqual(self.req(path, 'POST', {})[0], 403)

    def test_scheduler_retired_without_revoking_sessions(self):
        from runtime import Settings
        from unittest.mock import patch
        with patch('subprocess.Popen', side_effect=AssertionError('Unexpected process')):
            settings = Settings(0, self.tmp.name)
            for path in ['/ai', '/ai/', '/ai/scaffold.html', '/ai/login', '/ai/api/tasks',
                         '/scheduler.html', '/v2/scheduler.html', '/platform/runner']:
                for logged_in in (True, False):
                    self.assertEqual(self.req(path, token=logged_in)[0], 410, path)
            self.assertEqual(self.req('/ai/api/tasks', 'POST', {})[0], 410)
            account = json.loads(self.req('/platform/session')[1])
            self.assertEqual(account['role'], 'admin')
            self.assertEqual(set(account['modules']), {'bg', 'capabilities', 'management'})
            self.assertNotIn('ai', account['modules'])
            for action in ('bootstrap', 'claim', 'heartbeat', 'finish'):
                url = f"/platform/runner/{account['id']}/api/runner/{action}"
                self.assertEqual(self.req(url, 'POST', {}, token=False, origin=False)[0], 410)
            self.assertFalse((settings.data / 'ai').exists())
        reopened = Identity(settings.data / 'identity.sqlite3')
        self.assertEqual(reopened.current(self.token)['id'], account['id'])
        with reopened.db() as db:
            self.assertIsNotNone(db.execute("SELECT 1 FROM grant_module WHERE account=? AND module='ai'",
                                            (account['id'],)).fetchone())

    def test_launcher_checks_retirement_even_with_matching_frontend(self):
        from unittest.mock import patch
        from scripts.launch import running_v2
        url = f'http://127.0.0.1:{self.server.server_port}/'
        dist = Path(self.tmp.name) / 'web/dist'
        dist.mkdir(parents=True)
        (dist / 'index.html').write_text('synthetic', encoding='utf8')
        (dist / 'scheduler.html').write_text('obsolete', encoding='utf8')
        with patch('scripts.launch.ROOT', Path(self.tmp.name)), patch('http_server.ROOT', Path(self.tmp.name)):
            self.assertTrue(running_v2(url))
            self.assertEqual(self.req('/v2/scheduler.html')[0], 410)
            with patch('http_server.Handler._dispatch', lambda handler: handler._file(dist / 'index.html')):
                with self.assertRaises(RuntimeError):
                    running_v2(url)

    def test_builtin_import_is_separate_and_old_packages_readable(self):
        api='/platform/v2/planning-templates'
        cat=json.loads(self.req(api)[1])
        files={p.relative_to(ROOT/'baseline').as_posix():p.read_bytes() for p in (ROOT/'baseline').rglob('*') if p.is_file()}
        manifest=json.loads(files['manifest.json']);manifest.pop('projectWorkspace',None);manifest['version']='old-compatible-test'
        files['manifest.json']=json.dumps(manifest).encode()
        status,body,_=self.req(api+'/import','POST',archive(files),raw=True);self.assertEqual(status,201)
        old=json.loads(body)['id']
        self.assertEqual(self.req(api+'/apply','POST',{'id':old,'revision':cat['revision']})[0],200)
        status,body,_=self.req(api+'/import-builtin','POST');self.assertEqual(status,201)
        current=json.loads(self.req(api)[1]);self.assertEqual(current['active'],old)
        self.assertEqual(self.req('/platform/v2/planning-projects','POST',{'name':'合成项目','type':'single'})[0],410)
        self.assertEqual(self.req(api+'/apply','POST',{'id':cat['active'],'revision':current['revision']})[0],200)
        self.assertEqual(self.req('/platform/v2/planning-projects','POST',{'name':'合成项目','type':'single'})[0],410)  # standard flows now originate in research
if __name__=='__main__':unittest.main()
