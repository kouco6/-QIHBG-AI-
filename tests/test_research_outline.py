"""Additive completion on disposable legacy projects; never operates on live data."""
import hashlib
import sys
import tempfile
import unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT/'backend'),str(ROOT/'scripts')]
from complete_research_outline import complete, snapshot
from research import Research, ResearchError
from runtime import workspace_lock


class ResearchOutlineTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.data=Path(self.tmp.name);self.store=Research(self.data/'research.sqlite3')
        self.project=self.store.create('owner',{'standardFlow':True,'name':'合成旧项目','type':'single'})['id']
        # Reproduce legacy 27 nodes while keeping actual body, files and history.
        with self.store.db() as db:
            rows=[dict(n) for n in db.execute('SELECT * FROM research_nodes WHERE project=?',(self.project,))]
            roots={n['id'] for n in rows if n['parent'] is None}
            remove={n['id'] for n in rows if n['parent'] is not None and n['parent'] not in roots}
            for nid in remove:
                db.execute('DELETE FROM research_versions WHERE node=?',(nid,))
                db.execute('DELETE FROM research_nodes WHERE id=?',(nid,))
            db.execute("UPDATE research_projects SET template_version='1.0' WHERE id=?",(self.project,))
        for _ in range(2):
            p=self.store.get('owner',self.project);n=next(n for n in p['nodes'] if n['title']=='待填写企业名称')
            self.store.structure('owner',self.project,{'action':'duplicate','nodeId':n['id'],'revision':p['revision'],'nodes':{n['id']:n['revision']}})
        p=self.store.get('owner',self.project)
        self.store.structure('owner',self.project,{'action':'create','parent':None,'title':'自定义章节','revision':p['revision']})
        p=self.store.get('owner',self.project);n=p['nodes'][0]
        self.store.write('owner',n['id'],{'key':'synthetic-save','title':n['title'],'revision':n['revision'],'requirements':'自定义旧要求','content':{'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':'已有正文不得改写'}]}]}})
        self.store.upload('owner',n['id'],'synthetic.txt','text/plain',b'existing attachment bytes')
        self.store.create('other',{'name':'其他用户不得变更'})

    def test_plan_apply_preserves_all_original_rows_and_is_idempotent(self):
        with self.store.db() as db:before=snapshot(db)
        digest=hashlib.sha256(self.store.path.read_bytes()).hexdigest()
        p=complete(self.data,self.project)
        self.assertEqual((p['beforeCount'],p['addCount'],p['afterCount']),(30,82,112))
        self.assertEqual(hashlib.sha256(self.store.path.read_bytes()).hexdigest(),digest)
        result=complete(self.data,self.project,p['fingerprint'],True)
        self.assertTrue(result['existingRowsPreserved']);self.assertTrue(Path(result['backup']).is_file())
        with self.store.db() as db:
            after=snapshot(db)
            for table,rows in before.items():
                if table!='research_projects':self.assertTrue(rows.keys()<=after[table].keys(),table)
        p=complete(self.data,self.project);self.assertEqual(p['addCount'],0)
        self.assertEqual(self.store.get('owner',self.project)['template_version'],'1.0')
        self.assertTrue(complete(self.data,self.project,p['fingerprint'],True)['existingRowsPreserved'])

    def test_stale_plan_rejects_without_partial_insert(self):
        p=complete(self.data,self.project)
        with self.store.db() as db:db.execute('UPDATE research_projects SET revision=revision+1 WHERE id=?',(self.project,))
        with self.assertRaises(ValueError):complete(self.data,self.project,p['fingerprint'],True)
        self.assertEqual(len(self.store.get('owner',self.project)['nodes']),30)

    def test_running_instance_and_readonly_workflow_are_rejected(self):
        p=complete(self.data,self.project)
        with workspace_lock(self.data):
            with self.assertRaises(ValueError):complete(self.data,self.project,p['fingerprint'],True)
        with self.store.db() as db:db.execute("UPDATE wf_subjects SET state='internal' WHERE project=?",(self.project,))
        with self.assertRaises((ValueError,ResearchError)):complete(self.data,self.project)

    def test_ambiguous_sibling_does_not_guess_or_overwrite(self):
        with self.store.db() as db:
            row=dict(db.execute("SELECT * FROM research_nodes WHERE project=? AND title='行业概况'",(self.project,)).fetchone())
            row['id']='ambiguous-node'
            db.execute('INSERT INTO research_nodes('+','.join(row)+') VALUES('+','.join('?' for _ in row)+')',tuple(row.values()))
        with self.assertRaisesRegex(ValueError,'重名'):complete(self.data,self.project)


if __name__=='__main__':unittest.main()
