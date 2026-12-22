import copy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import test_backend
from research_v2 import DossierError, Dossiers, validate
from research_v2_http import PREFIX


class DossierTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / 'research_v2.sqlite3'
        self.store = Dossiers(self.path)
        self.p = self.store.create('owner','测试','demo')
        self.pid = self.p['id']

    def test_isolation(self):
        self.assertFalse((self.path.parent / 'research.sqlite3').exists())
        self.assertEqual(self.store.listing('other'), [])
        for fn in (lambda: self.store.get('other',self.pid),
                   lambda: self.store.change('other',self.pid,{'revision':1}),
                   lambda: self.store.binary('other',self.p['assets'][0]['id'])):
            with self.assertRaises(DossierError) as ctx:
                fn()
            self.assertEqual(ctx.exception.status,404)

    def test_versions_and_deletion(self):
        saved = self.store.change('owner',self.pid,dict(revision=1,name='修订'))
        self.assertEqual(saved['revision'],2)
        for rev in [1, True, 2.0, '2']:
            with self.assertRaises(DossierError) as ctx:
                self.store.change('owner',self.pid,dict(revision=rev),True)
            self.assertEqual(ctx.exception.status,409)
        self.store.change('owner',self.pid,dict(revision=2),True)
        self.assertEqual(self.store.listing('owner'),[])
        with self.store.db() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM dossier_revisions').fetchone()[0],3)
        with self.assertRaises(DossierError):
            self.store.binary('owner',self.p['assets'][0]['id'])

    def test_invalid_tree_and_blocks(self):
        for key,value in [('title',' '),('title','字'*161),('position',False),('parent','bad'),
                          ('parent',self.p['nodes'][0]['id']),('flag',1),
                          ('sources',[dict(title='x',url='javascript:alert(1)')]),
                          ('blocks',[dict(id='x',type='gallery',items=[{'assetId':'bad'}])]),
                          ('blocks',[dict(id='x',type='table',columns=['a'],rows=[[]])]),
                          ('blocks',[dict(id='x',type='other')])]:
            p = copy.deepcopy(self.p)
            p['nodes'][0][key] = value
            with self.subTest(key=key),self.assertRaises(DossierError):
                validate(p)

    def test_depth(self):
        n = self.p['nodes'][0]
        for i in range(5):
            n['blocks'] = [dict(type='details',summary='',id=str(i),blocks=n['blocks'])]
            if i < 4:
                validate(self.p)
        with self.assertRaises(DossierError):
            validate(self.p)

    def test_unsaved_upload_not_exported(self):
        from research_v2_import import export_archive
        p = self.store.create('owner','空白')
        a,raw = self.store.binary('owner',self.p['assets'][0]['id'])
        staged = self.store.upload('owner',p['id'],'x',a['mime'],raw,'1')
        self.assertNotIn(staged['id'].encode(),export_archive(self.store,'owner',p['id']))
        self.assertEqual(self.store.get('owner',p['id']),p)
        n = self.p['nodes'][0]
        n['blocks'] = [dict(id='album',type='gallery',items=[dict(assetId=staged['id'])])]
        committed = self.store.change('owner',p['id'],dict(revision=1,nodes=[n]))
        self.assertEqual(committed['assets'],[staged])
        removed = self.store.change('owner',p['id'],dict(revision=2,nodes=[]))
        self.assertEqual(removed['assets'],[])

    def test_duplicate_upload(self):
        a,raw = self.store.binary('owner',self.p['assets'][0]['id'])
        self.assertEqual(self.store.upload('owner',self.pid,'x',a['mime'],raw,'1'),a)
        self.assertEqual(self.store.get('owner',self.pid),self.p)


class DossierHTTPTests(unittest.TestCase):
    setUp = test_backend.BackendTests.setUp
    tearDown = test_backend.BackendTests.tearDown
    req = test_backend.BackendTests.req

    def test_access_and_crud(self):
        url = PREFIX+'/projects'
        self.assertEqual(self.req(url,token=False)[0],401)
        self.assertEqual(self.req(url,'POST',{},origin=False)[0],403)
        with patch.object(self.identity,'current',return_value=dict(id='other',modules=[],must_change_password=False)):
            self.assertEqual(self.req(url)[0],403)
        code,body,_ = self.req(url,'POST',dict(name='空白'))
        self.assertEqual(code,201)
        p = json.loads(body)
        url += '/'+p['id']
        self.assertEqual(self.req(url,'PATCH',dict(revision=1,owner='other'))[0],422)
        self.assertEqual(self.req(url,'PATCH',dict(revision=1,summary='x'*9000))[0],200)
        self.assertEqual(self.req(url,'PATCH',dict(revision=1))[0],409)
        self.assertEqual(self.req(url,'DELETE',dict(revision=2))[0],200)
        self.assertEqual(self.req(url)[0],404)
