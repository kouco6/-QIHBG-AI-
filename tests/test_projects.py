import json
import copy
import sys
import tempfile
import unittest
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend'))
from planning_projects import Projects, ProjectError
from project_content import blank_content, validate


class ProjectsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.now = 1000
        self.store = Projects(Path(self.tmp.name)/'projects.db',lambda:self.now)
        samples = {f'DIM-{i:02}':json.loads((ROOT/f'baseline/samples/dim{i:02}.json').read_text()) for i in range(1,13)}
        self.initial = blank_content(samples,'合成产品')
        self.samples = samples
        self.p = self.store.create('owner','合成产品','single','template',self.initial)
        self.pid = self.p['id']

    def acquire(self,dim='DIM-03',window='window-a'):
        return self.store.lease('owner',self.pid,dim,{'action':'acquire','window':window})

    def payload(self,lease,**kw):
        return {'window':'window-a','token':lease['token'],'revision':lease['revision'],'key':'request-0001',
                'action':'autosave','content':self.initial['DIM-03'],**kw}

    def test_blank_schemas(self):
        for dim,v in self.initial.items():
            self.assertEqual(validate(dim,v),[],dim)
            self.assertTrue(validate(dim,v,True),dim)

    def test_private_even_admin(self):
        self.assertEqual(self.store.listing('admin'),[])
        with self.assertRaises(ProjectError):
            self.store.get('admin',self.pid)
        with self.assertRaises(ProjectError):
            self.store.lease('admin',self.pid,'DIM-03',{'action':'acquire','window':'window-a'})

    def test_parallel_dimensions_and_takeover_fence(self):
        a = self.acquire()
        self.acquire('DIM-04','window-b')
        with self.assertRaises(ProjectError):
            self.acquire('DIM-03','window-b')
        r = self.store.write('owner',self.pid,'DIM-03',self.payload(a),validate)
        self.assertEqual(r['revision'],1)
        self.now += 121
        self.acquire('DIM-03','window-b')
        with self.assertRaises(ProjectError):
            self.store.write('owner',self.pid,'DIM-03',self.payload(a,key='request-0002',revision=1),validate)

    def test_idempotency_and_conflict(self):
        a = self.acquire()
        body = self.payload(a)
        first = self.store.write('owner',self.pid,'DIM-03',body,validate)
        self.assertEqual(self.store.write('owner',self.pid,'DIM-03',body,validate)['revision'],first['revision'])
        with self.assertRaises(ProjectError):
            self.store.write('owner',self.pid,'DIM-03',self.payload(a,key='request-0002'),validate)

    def test_apply_restore_and_history_delete(self):
        a = self.acquire()
        value = {'format':'v5','rows':[{'id':'cert-1','name':'合成资质','grade':'待核实','expiry':'待核实','owned':'待核实','difficulty':'待核实','barrier':'待核实'}]}
        self.store.write('owner',self.pid,'DIM-03',self.payload(a,action='apply',content=value),validate)
        old = self.store.history('owner',self.pid,'DIM-03')[0]
        edited=copy.deepcopy(value);edited['rows'][0]['name']='合成新工作内容'
        self.store.write('owner',self.pid,'DIM-03',self.payload(a,content=edited,key='request-edit',revision=1),validate)
        restored=self.store.write('owner',self.pid,'DIM-03',self.payload(a,action='restore',version=old['id'],key='request-0002',revision=2),validate)
        self.assertEqual(restored['working'],value)
        undone=self.store.write('owner',self.pid,'DIM-03',self.payload(a,action='restore',version=restored['undoVersion'],key='request-undo',revision=3),validate)
        self.assertEqual(undone['working'],edited)
        self.store.history('owner',self.pid,'DIM-03',old['id'])
        self.assertEqual(self.store.get('owner',self.pid)['dimensions']['DIM-03']['applied'],value)

    def test_archive_and_delete_barrier(self):
        a = self.acquire()
        with self.assertRaises(ProjectError):
            self.store.manage('owner',self.pid,{'action':'archive','revision':0})
        self.store.lease('owner',self.pid,'DIM-03',{'action':'release','window':'window-a','token':a['token'],'revision':0})
        self.store.manage('owner',self.pid,{'action':'archive','revision':0})
        with self.assertRaises(ProjectError):
            self.acquire()
        self.store.manage('owner',self.pid,{'action':'delete','revision':1,'confirmation':'确认删除'})
        with self.assertRaises(ProjectError):
            self.store.get('owner',self.pid)

    def test_handoff_and_persisted_readback(self):
        a = self.acquire()
        r = self.store.write('owner',self.pid,'DIM-03',self.payload(a),validate)
        b = self.store.lease('owner',self.pid,'DIM-03',{'action':'request','window':'window-b'})
        self.assertEqual(b['working'], r['working'])
        self.assertEqual(self.store.history('owner',self.pid,'DIM-03')[0]['kind'], 'draft')
        self.assertIsNone(self.store.get('owner',self.pid)['dimensions']['DIM-03']['applied'])
        with self.assertRaises(ProjectError):
            self.store.lease('owner',self.pid,'DIM-03',{'action':'heartbeat','window':'window-a','token':a['token']})
        self.assertNotEqual(a['token'],b['token'])
        with self.assertRaises(ProjectError):
            self.store.write('owner',self.pid,'DIM-03',self.payload(a,revision=1,key='stale-inflight'),validate)
        reopened=Projects(self.store.path,lambda:self.now)
        self.assertEqual(reopened.get('owner',self.pid)['dimensions']['DIM-03']['revision'],1)

    def test_invalid_apply_retains_work_and_formal(self):
        a=self.acquire()
        with self.assertRaises(ProjectError):
            self.store.write('owner',self.pid,'DIM-03',self.payload(a,action='apply'),validate)
        self.assertEqual(self.store.get('owner',self.pid)['dimensions']['DIM-03']['revision'],0)
        self.assertIsNone(self.store.get('owner',self.pid)['dimensions']['DIM-03']['applied'])

    def test_upgrade_has_snapshot_and_barrier(self):
        a=self.acquire()
        with self.assertRaises(ProjectError):
            self.store.manage('owner',self.pid,{'action':'upgrade','revision':0,'template':'new'},lambda *args:None)
        self.store.lease('owner',self.pid,'DIM-03',{'action':'release','window':'window-a','token':a['token'],'revision':0})
        self.store.manage('owner',self.pid,{'action':'upgrade','revision':0,'template':'new'},lambda *args:None)
        p=self.store.get('owner',self.pid)
        self.assertEqual(p['template'],'new')
        self.assertEqual(p['dimensions']['DIM-03']['revision'],1)
        with self.store.db() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM snapshots').fetchone()[0],1)

    def test_twelve_synthetic_releases(self):
        data=copy.deepcopy(self.initial)
        image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/m8AAAAASUVORK5CYII='
        for i,c in enumerate(data['DIM-01']['cols']):c['name']=f'合成分类{i}'
        data['DIM-01']['cards']={'r0|c0':{'title':'合成产品','status':'project','values':{f['id']:'合成说明' for f in data['DIM-01']['fields']}}}
        data['DIM-02'].update(enabled={'large':True,'scenes':False},largeName='合成场景',largeImage=image,systems=[{'id':'sys','name':'合成系统','devices':[{'id':'dev','name':'合成设备','status':'planned','image':''}]}])
        data['DIM-03']['rows']=[dict(id='cert',name='合成资质',grade='待核实',expiry='待核实',owned='待核实',difficulty='待核实',barrier='待核实')]
        data['DIM-04']['rows']=[dict(id='tech',**{k:'合成待核实' for k in ('name','source','maturity','leading','barrier','value','company','industry')},aiInitial=False,companyTouched=True)]
        five=data['DIM-05'];module=copy.deepcopy(self.samples['DIM-05']['inventory'][0]);module.update(internal_id='module',module_name='合成功能模块',feature_count=1)
        feature=module['features'][0];feature.update(internal_id='feature',feature_name='合成功能',module_internal_id='module',module_name='合成功能模块',original_research_anchor='合成说明')
        for product in feature['products'].values():
            for key in product:product[key]='合成待核实'
        module['features']=[feature];five['inventory']=[module]
        five['architecture']['pillars']=[{'title':'合成模块','module_internal_ids':['module']}]
        for p in five['scope']['products']:p.update(name='合成产品',label='合成产品')
        data['DIM-06']['rows']=[dict(id='performance',**{k:'合成指标' for k in ('category','product','function','functional','design','test','competitor','experience')})]
        data['DIM-07']['rows']=[{k:'合成功能待核实' for k in data['DIM-07']['fields']}]
        data['DIM-08'].update(ownCost=1,bom=[{'name':'合成物料','count':1,'unit':1}])
        data['DIM-09']['topics']=[dict(id='topic',cat='性能',title='合成主题',clauses={'甲':[['clause','合成要求','待核实']],'乙':[],'丙':[]},mine='合成目标',myStatus='待核实',opp='')]
        data['DIM-10'].update(original=[dict(id='clause',b='A',cat='合成类别',t='topic',req='合成要求',s='none')],topics=[dict(id='topic',cat='合成类别',name='合成主题')])
        data['DIM-11']['products']=[dict(id='appearance',index='01',name='合成外观',model='合成型号',kind='合成类别',svg='',imageUrl=image,fields=[dict(label=f['label'],value='合成设计信息') for f in self.samples['DIM-11']['products'][0]['fields']])]
        data['DIM-12']['values']=['合成运维说明' if f['type']!='state' else 'yes' for f in data['DIM-12']['fields']]
        for dim,value in data.items():
            self.assertEqual(validate(dim,value,True),[],dim)
            lease=self.acquire(dim)
            body=self.payload(lease,content=value,action='apply')
            self.store.write('owner',self.pid,dim,body,validate)
        self.synthetic=data
        reloaded=self.store.get('owner',self.pid)
        self.assertEqual(sum(d['applied'] is not None for d in reloaded['dimensions'].values()),12)

    def test_reject_malformed_and_unsafe_fields(self):
        malformed=copy.deepcopy(self.initial['DIM-07']);malformed['rows']=[{'extra':'不能新增字段'}]
        self.assertTrue(validate('DIM-07',malformed))
        unsafe=copy.deepcopy(self.initial['DIM-12']);unsafe['values'][0]='随意状态'
        self.assertTrue(validate('DIM-12',unsafe))
        unsafe=copy.deepcopy(self.initial['DIM-08']);unsafe['ownCost']=-1
        self.assertTrue(validate('DIM-08',unsafe))

    def test_function_products_can_change_without_stale_feature_keys(self):
        self.test_twelve_synthetic_releases()
        value=copy.deepcopy(self.synthetic['DIM-05'])
        value['scope']['products']=[{'key':'product-new','name':'合成新产品','label':'合成新产品'}]
        feature=value['inventory'][0]['features'][0]
        feature['products']={'product-new':copy.deepcopy(next(iter(feature['products'].values())))}
        self.assertEqual(validate('DIM-05',value,True),[])
        feature['products']['stale-product']=copy.deepcopy(feature['products']['product-new'])
        self.assertTrue(validate('DIM-05',value))


if __name__ == '__main__':
    unittest.main()
