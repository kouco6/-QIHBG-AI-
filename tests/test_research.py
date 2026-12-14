import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
import sqlite3
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT/'backend'), str(ROOT/'scripts')]
from research import Research, ResearchError, EMPTY
from research_backup import copy_database, verify
import test_backend


class ResearchStorageTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name)/'research.sqlite3'
        self.store = Research(self.path)
        self.p = self.store.create('owner', {'name':'合成调研'})
        self.pid = self.p['id']

    def node(self, parent=None, name='合成节点'):
        self.p = self.store.structure('owner', self.pid, {'revision':self.p['revision'],'action':'create','title':name,'parent':parent})
        return next(n for n in self.p['nodes'] if n['id']==self.p['selectedNodeId'])

    def save(self, node, **override):
        body = {'key':'test-request-0001','title':node['title'],'content':node['content'],'revision':node['revision'],**override}
        return self.store.write('owner',node['id'],body)

    def test_isolation_even_administrator_and_stale_revision(self):
        n = self.node()
        self.assertEqual(self.store.listing('admin'), [])
        for action in [lambda:self.store.get('admin',self.pid),lambda:self.store.history('admin',n['id']),lambda:self.store.write('admin',n['id'],{})]:
            with self.assertRaises(ResearchError): action()
        self.save(n)
        with self.assertRaises(ResearchError): self.save(n,key='test-request-stale')

    def test_idempotent_retry_and_body_collision(self):
        n = self.node()
        a = self.save(n)
        self.assertEqual(a,self.save(n))
        with self.assertRaises(ResearchError): self.save(n,title='different')
        self.assertEqual(len([v for v in self.store.history('owner',n['id']) if v['kind']=='save']),1)

    def test_tree_moves_preserve_children_and_refuse_cycles(self):
        a = self.node(); b = self.node(a['id']); c = self.node(b['id']); other = self.node()
        with self.assertRaises(ResearchError): self.store.structure('owner',self.pid,{'revision':self.p['revision'],'action':'move','nodeId':a['id'],'parent':c['id'],'index':0})
        self.p=self.store.structure('owner',self.pid,{'revision':self.p['revision'],'action':'move','nodeId':b['id'],'parent':other['id'],'index':0})
        self.assertEqual(next(n for n in self.p['nodes'] if n['id']==c['id'])['parent'],b['id'])
        with self.assertRaises(ResearchError): self.store.structure('owner',self.pid,{'revision':0,'action':'delete','nodeId':a['id']})
        self.p=self.store.structure('owner',self.pid,{'revision':self.p['revision'],'action':'delete','nodeId':other['id']})
        self.assertEqual([n['id'] for n in self.p['nodes']],[a['id']])
        self.assertTrue(self.store.history('owner',c['id']))

    def test_independent_nodes_search_history_and_restore(self):
        a=self.node(name='父节点');b=self.node(a['id'],name='子节点')
        old=self.store.history('owner',a['id'])[0]
        value={'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':'合成搜索关键词'}]}]}
        current=self.save(a,content=value)
        self.save(b,key='test-second-node')
        self.assertEqual(self.store.search('owner',self.pid,'搜索关键词')[0]['id'],a['id'])
        restored=self.save(current,restore=old['id'],key='test-restore-0001')
        self.assertEqual(restored['content'],EMPTY)
        self.assertTrue(any(v['kind']=='before-restore' for v in self.store.history('owner',a['id'])))
        reopened=Research(self.path).get('owner',self.pid)
        self.assertEqual(reopened['nodes'][0]['content'],EMPTY)

    def test_immutable_attachment_revision_and_cross_owner(self):
        n=self.node();a=self.store.upload('owner',n['id'],'drawing.svg','image/svg+xml',b'<svg/>')
        b=self.store.upload('owner',n['id'],'drawing.svg','image/svg+xml',b'<svg>new</svg>',a['id'])
        self.assertNotEqual(a['id'],b['id']);self.assertEqual(self.store.file('owner',a['id'])['payload'],b'<svg/>')
        with self.assertRaises(ResearchError):self.store.file('admin',a['id'])
        with self.assertRaises(ResearchError):self.store.upload('owner',n['id'],'../bad','text/plain',b'bad')

    def test_backup_restore_includes_versions_and_attachment_bytes(self):
        n=self.node();self.save(n);f=self.store.upload('owner',n['id'],'file.txt','text/plain',b'attachment')
        backup=Path(self.tmp.name)/'backup.sqlite3';restored=Path(self.tmp.name)/'restored.sqlite3'
        a=copy_database(self.path,backup);copy_database(backup,restored)
        self.assertEqual(a['counts'],verify(restored));self.assertEqual(Research(restored).file('owner',f['id'])['payload'],b'attachment')
        with self.assertRaises(ValueError):copy_database(backup,restored)
        with self.store.db() as db:db.execute('UPDATE research_files SET payload=?',(b'tampered',))
        with self.assertRaises(ValueError):verify(self.path)

    def test_invalid_document_is_atomic(self):
        n=self.node();value=copy.deepcopy(EMPTY);value['content'][0]['attrs']={'src':'javascript:bad()'}
        with self.assertRaises(ResearchError):self.save(n,content=value)
        self.assertEqual(self.store.get('owner',self.pid)['nodes'][0]['revision'],0)


    def test_archive_round_trip_remaps_tree_and_preserves_drawing(self):
        from research_transfer import export_archive, import_archive
        a=self.node(); b=self.node(a['id'])
        f=self.store.upload('owner',b['id'],'diagram.svg','image/svg+xml',b'<svg/>')
        value={'type':'doc','content':[{'type':'image','attrs':{'src':'/platform/v2/research/files/'+f['id']+'/diagram.svg','attachmentId':f['id']}}]}
        self.save(b,content=value)
        payload=export_archive(self.store,'owner',self.pid,a['id'])
        target=self.store.create('owner',{'name':'合成归档恢复'})
        restored=import_archive(self.store,'owner',target['id'],None,0,payload)
        self.assertEqual(restored['importedCount'],2)
        child=next(n for n in restored['nodes'] if n['parent'])
        self.assertNotEqual(child['content']['content'][0]['attrs']['attachmentId'],f['id'])
        self.assertEqual(self.store.file('owner',child['content']['content'][0]['attrs']['attachmentId'])['payload'],b'<svg/>')

    def test_archive_invalid_and_conflict_are_atomic(self):
        from research_transfer import export_archive, import_archive
        self.node(); target=self.store.create('owner',{'name':'归档目标'})
        payload=export_archive(self.store,'owner',self.pid)
        with self.assertRaises(ResearchError):import_archive(self.store,'owner',target['id'],None,4,payload)
        with self.assertRaises(ResearchError):import_archive(self.store,'owner',target['id'],None,0,b'not a zip')
        self.assertEqual(self.store.get('owner',target['id'])['nodes'],[])

    def test_archive_depth_includes_destination_ancestors(self):
        from research_transfer import export_archive, import_archive
        self.node();payload=export_archive(self.store,'owner',self.pid)
        target=self.store.create('owner',{'name':'目录深度目标'});parent=None
        for _ in range(80):
            target=self.store.structure('owner',target['id'],{'revision':target['revision'],'action':'create','title':'层级','parent':parent})
            parent=target['selectedNodeId']
        with self.assertRaises(ResearchError):import_archive(self.store,'owner',target['id'],parent,target['revision'],payload)
        self.assertEqual(len(self.store.get('owner',target['id'])['nodes']),80)

    def test_project_delete_recycles_and_preserves_content_history_and_files(self):
        a=self.node();b=self.node(a['id']);self.save(b,key='preserved-node-save')
        file=self.store.upload('owner',b['id'],'preserved.txt','text/plain',b'preserved attachment')
        before=self.store.get('owner',self.pid);history=self.store.history('owner',b['id'])
        with self.assertRaises(ResearchError):self.store.manage('foreign',self.pid,{'action':'delete','revision':before['revision']})
        with self.assertRaises(ResearchError):self.store.manage('owner',self.pid,{'action':'delete','revision':-1})
        result=self.store.manage('owner',self.pid,{'action':'delete','revision':before['revision']})
        self.assertEqual(self.store.listing('owner'),[])
        self.assertTrue(result['recycled'])
        self.assertEqual(self.store.listing('owner',deleted=True),[])
        for operation in [lambda:self.store.get('owner',self.pid),lambda:self.store.history('owner',b['id']),lambda:self.save(b,key='deleted-node-save'),lambda:self.store.file('owner',file['id']),lambda:self.store.upload('owner',b['id'],'new.txt','text/plain',b'new')]:
            with self.assertRaises(ResearchError) as error:operation()
            self.assertEqual(error.exception.status,404)
        with self.assertRaises(ResearchError):self.store.manage('owner',self.pid,{'action':'restore','revision':result['revision']})
        with self.store.db() as db:
            self.assertEqual(db.execute('SELECT payload FROM research_files WHERE id=?',(file['id'],)).fetchone()[0],b'preserved attachment')
            self.assertEqual(db.execute('SELECT count(*) FROM research_versions WHERE node=?',(b['id'],)).fetchone()[0],len(history))
            self.assertEqual(db.execute('SELECT deleted FROM research_projects WHERE id=?',(self.pid,)).fetchone()[0],0)

    def test_existing_database_migration_is_additive_and_repeatable(self):
        legacy=Path(self.tmp.name)/'legacy.sqlite3'
        with sqlite3.connect(legacy) as db:
            db.execute('CREATE TABLE research_projects(id TEXT PRIMARY KEY,owner TEXT NOT NULL,name TEXT NOT NULL,planning_project_id TEXT,revision INTEGER NOT NULL DEFAULT 0,created TEXT NOT NULL,updated TEXT NOT NULL)')
            db.execute("INSERT INTO research_projects VALUES('preserved','owner','原调研项目',NULL,3,'2026-11-20','2026-11-20')")
        for _ in range(2):
            store=Research(legacy);row=store.listing('owner')[0]
            self.assertEqual((row['name'],row['revision'],row['deleted']),('原调研项目',3,0))

    def test_save_avoids_duplicate_before_save_compacts_history_and_prunes_receipts(self):
        n=self.node(name='防膨胀验证节点')
        last_key=''
        prev=n
        for i in range(1,26):
            last_key=f'compact-save-key-{i:04d}'
            prev=n
            n=self.save(n,title=f'版本{i}',key=last_key)
        history=self.store.history('owner',n['id'])
        # Normal saves must not double-write before-save when baseline exists; create milestone is preserved.
        self.assertFalse(any(v['kind']=='before-save' for v in history))
        self.assertTrue(any(v['kind']=='create' for v in history))
        saves=[v for v in history if v['kind']=='save']
        # 25 rapid saves within one 5-min window keep 3 immutable recent fine saves + 1 coalesced older bucket = 4 in DB,
        # while the user-facing timeline collapses same-5-min auto-saves into 1 clean card!
        self.assertEqual(len(saves),4)
        self.assertEqual([v['revision'] for v in saves[:3]],[25,24,23])
        tl_saves=[e for e in self.store.timeline('owner',self.pid) if e['entryType']=='version' and e['kind']=='save']
        self.assertEqual(len(tl_saves),1)
        self.assertEqual(tl_saves[0]['revision'],25)
        # Multi-window saves across 24 distinct 5-minute buckets are capped at MAX_SAVE_VERSIONS (20).
        for bucket in range(1,25):
            fake_iso=f'2025-10-{(bucket%28)+1:02d}T{(bucket%23):02d}:00:00+00:00'
            with patch('research.stamp',return_value=fake_iso):
                n=self.save(n,title=f'时段版本{bucket}',key=f'bucket-key-{bucket:04d}')
        saves_after=[v for v in self.store.history('owner',n['id']) if v['kind']=='save']
        self.assertEqual(len(saves_after),20)
        # Idempotency receipts are pruned to at most 20 per node while latest key remains replayable.
        with self.store.db() as db:
            receipt_count=db.execute('SELECT count(*) FROM research_receipts WHERE node=?',(n['id'],)).fetchone()[0]
        self.assertEqual(receipt_count,20)
        latest_key='bucket-key-0024'
        replayed=self.store.write('owner',n['id'],{'key':latest_key,'title':'时段版本24','content':n['content'],'revision':n['revision']-1})
        self.assertEqual(replayed['revision'],n['revision'])

    def test_noop_save_skips_redundant_version_and_create_supports_copy_content(self):
        n=self.node(name='去重与副本验证')
        doc={'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':'第一版有效正文'}]}]}
        saved=self.save(n,content=doc,key='noop-save-0001')
        self.assertEqual(saved['revision'],1)
        # Saving identical title/content/requirements with a new key must not emit redundant save revisions.
        noop=self.save(saved,content=doc,key='noop-save-0002')
        self.assertEqual(noop['revision'],1)
        saves=[v for v in self.store.history('owner',n['id']) if v['kind']=='save']
        self.assertEqual(len(saves),1)
        # Atomic copy-chapter creation places new node immediately after source with full content.
        other=self.node(name='后续章节')
        self.p=self.store.structure('owner',self.pid,{
            'revision':self.p['revision'],
            'action':'create',
            'title':'去重与副本验证（冲突副本）',
            'parent':None,
            'afterNodeId':n['id'],
            'content':doc,
            'requirements':'保留要求',
        })
        copied=next(item for item in self.p['nodes'] if item['id']==self.p['selectedNodeId'])
        self.assertEqual(copied['content'],doc)
        self.assertEqual(copied['requirements'],'保留要求')
        order=[item['id'] for item in self.p['nodes']]
        self.assertEqual(order.index(copied['id']),order.index(n['id'])+1)
        self.assertGreater(order.index(other['id']),order.index(copied['id']))

    def test_zlib_compression_pointer_snapshot_pinning_timeline_and_trash(self):
        parent=self.node(name='龙头企业分析')
        child=self.node(parent['id'],name='企业A')
        leaf=self.node(child['id'],name='核心技术')
        big_text='低空经济巡检无人机市场规模测算数据与口径说明。'*40
        doc_v1={'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':big_text}]}]}
        saved_leaf=self.save(leaf,content=doc_v1,key='zlib-save-0001')
        # Verify zlib compression is used in research_versions for substantial content and reads back cleanly.
        with self.store.db() as db:
            raw_stored=db.execute("SELECT content FROM research_versions WHERE node=? AND kind='save' ORDER BY rowid DESC LIMIT 1",(leaf['id'],)).fetchone()['content']
        self.assertTrue(raw_stored.startswith('z:'))
        hist=self.store.history('owner',leaf['id'])
        v1_detail=self.store.history('owner',leaf['id'],hist[0]['id'])
        self.assertEqual(v1_detail['content'],doc_v1)

        # Create manual project pointer snapshot at v1.
        snap=self.store.create_snapshot('owner',self.pid,{'label':'汇报前初稿','note':'保留企业A核心技术原始数据'})
        self.assertEqual(snap['nodeCount'],3)
        snap_detail=self.store.get_snapshot('owner',self.pid,snap['id'])
        pinned_vid=next(e['version'] for e in snap_detail['manifest'] if e['node']==leaf['id'])

        # Run 20 more saves on leaf; compaction must NEVER drop the snapshot-pinned version.
        cur=saved_leaf
        for i in range(2,22):
            cur=self.save(cur,content={'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':f'后续改稿第{i}版'}]}]},key=f'post-snap-{i:04d}')
        remaining_ids={v['id'] for v in self.store.history('owner',leaf['id'])}
        self.assertIn(pinned_vid,remaining_ids)

        # Timeline includes both manual snapshots and chapter versions, and hides untouched template create noise.
        tl=self.store.timeline('owner',self.pid)
        self.assertTrue(any(e['entryType']=='snapshot' and e['id']==snap['id'] for e in tl))
        self.assertTrue(any(e['entryType']=='version' and e['nodeId']==leaf['id'] for e in tl))
        self.assertFalse(any(e['entryType']=='version' and e['kind']=='create' for e in tl))
        # Chapter-scoped timeline (root=parent) groups edited descendants under the top-level chapter and excludes untouched siblings.
        ch_tl=self.store.timeline('owner',self.pid,root_node_id=parent['id'])
        self.assertTrue(any(e['nodeId']==leaf['id'] and e['kind']=='save' for e in ch_tl))
        self.assertFalse(any(e['nodeId']==child['id'] and e['kind']=='create' for e in ch_tl))

        # Delete child subtree (child + leaf) -> Trash groups into 1 root entry with descendantCount=1.
        self.p=self.store.get('owner',self.pid)
        self.p=self.store.structure('owner',self.pid,{'revision':self.p['revision'],'action':'delete','nodeId':child['id']})
        trash_items=self.store.trash('owner',self.pid)
        self.assertEqual(len(trash_items),1)
        self.assertEqual(trash_items[0]['id'],child['id'])
        self.assertEqual(trash_items[0]['descendantCount'],1)
        self.assertEqual(trash_items[0]['parentTitle'],'龙头企业分析')

        # Purging a subtree referenced by a manual snapshot is refused (409) to protect snapshot integrity.
        with self.assertRaises(ResearchError) as err:
            self.store.purge_trash('owner',self.pid,{'revision':self.p['revision'],'nodeId':child['id']})
        self.assertEqual(err.exception.status,409)

        # Restore subtree from Trash -> both child and leaf return cleanly.
        self.p=self.store.restore_trash('owner',self.pid,{'revision':self.p['revision'],'nodeId':child['id']})
        self.assertEqual(self.store.trash('owner',self.pid),[])
        self.assertTrue(any(n['id']==leaf['id'] for n in self.p['nodes']))

        # Add a post-snapshot chapter, then restore full project snapshot -> leaf reverts to v1, safety backup is auto-created, AND post-snapshot chapter stays!
        extra=self.node(name='快照后新增章节')
        self.p=self.store.get('owner',self.pid)
        restored=self.store.restore_snapshot('owner',self.pid,snap['id'],{'revision':self.p['revision']})
        restored_leaf=next(n for n in restored['nodes'] if n['id']==leaf['id'])
        self.assertEqual(restored_leaf['content'],doc_v1)
        self.assertTrue(any(n['id']==extra['id'] for n in restored['nodes']))
        snaps_after=self.store.list_snapshots('owner',self.pid)
        self.assertEqual(len(snaps_after),2)
        self.assertTrue(any('自动备份' in s['label'] for s in snaps_after))

        # Delete snapshots releases pins; deleting extra and purging trash succeeds.
        for s in snaps_after:
            self.store.delete_snapshot('owner',self.pid,s['id'])
        self.assertEqual(self.store.list_snapshots('owner',self.pid),[])
        self.p=self.store.get('owner',self.pid)
        self.p=self.store.structure('owner',self.pid,{'revision':self.p['revision'],'action':'delete','nodeId':extra['id']})
        purged=self.store.purge_trash('owner',self.pid,{'revision':self.p['revision'],'nodeId':extra['id']})
        self.assertEqual(purged['purgedCount'],1)
        self.assertEqual(self.store.trash('owner',self.pid),[])

    def test_dual_granularity_snapshot_and_business_version_recall(self):
        ch1=self.node(name='1 行业概况')
        sub1=self.node(ch1['id'],name='1.1 行业定义')
        ch2=self.node(name='2 市场分析')
        doc_ch1_v1={'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':'行业定义V1'}]}]}
        doc_ch2_v1={'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':'市场分析V1'}]}]}
        doc_ch1_v2={'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':'行业定义V2改动'}]}]}
        doc_ch2_v2={'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':'市场分析V2最新结论'}]}]}
        sub1=self.store.write('owner',sub1['id'],{'key':'recall-sub1-v1','revision':sub1['revision'],'title':sub1['title'],'content':doc_ch1_v1})
        ch2=self.store.write('owner',ch2['id'],{'key':'recall-ch2-v1','revision':ch2['revision'],'title':ch2['title'],'content':doc_ch2_v1})
        snap=self.store.create_snapshot('owner',self.pid,{'label':'里程碑一'})

        # Simulate frozen V1.0 business version in wf_business_versions
        proj_v1=self.store.get('owner',self.pid)
        with self.store.db() as db:
            db.execute('CREATE TABLE IF NOT EXISTS wf_business_versions(project TEXT NOT NULL,major INTEGER NOT NULL,minor INTEGER NOT NULL,round INTEGER NOT NULL,content TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(project,major,minor))')
            db.execute('INSERT INTO wf_business_versions VALUES(?,?,?,?,?,?)',(self.pid,1,0,1,json.dumps({'name':proj_v1['name'],'nodes':proj_v1['nodes']},ensure_ascii=False),'2026-11-25T10:00:00+08:00'))

        # Edit both chapters to V2 and add a new chapter after V1.0
        sub1=self.store.write('owner',sub1['id'],{'key':'recall-sub1-v2','revision':sub1['revision'],'title':sub1['title'],'content':doc_ch1_v2})
        ch2=self.store.write('owner',ch2['id'],{'key':'recall-ch2-v2','revision':ch2['revision'],'title':ch2['title'],'content':doc_ch2_v2})
        later_ch=self.node(name='3 新增章节')

        # Enriched snapshot preview scoped to ch1 includes content only for ch1 subtree
        preview=self.store.get_snapshot('owner',self.pid,snap['id'],include_content=True,root_node_id=ch1['id'])
        preview_ids={m['node'] for m in preview['manifest']}
        self.assertEqual(preview_ids,{ch1['id'],sub1['id']})
        self.assertEqual(next(m for m in preview['manifest'] if m['node']==sub1['id'])['content'],doc_ch1_v1)

        # Single top-level chapter restore from snapshot reverts ch1 ONLY and leaves ch2 untouched
        cur=self.store.get('owner',self.pid)
        res=self.store.restore_snapshot('owner',self.pid,snap['id'],{'revision':cur['revision'],'rootNodeId':ch1['id']})
        self.assertEqual(next(n for n in res['nodes'] if n['id']==sub1['id'])['content'],doc_ch1_v1)
        self.assertEqual(next(n for n in res['nodes'] if n['id']==ch2['id'])['content'],doc_ch2_v2)

        # Timeline surfaces frozen V1.0 business version alongside snapshots and auto-saves
        tl=self.store.timeline('owner',self.pid)
        self.assertTrue(any(item['entryType']=='business' and item['version']=='V1.0' for item in tl))

        # Re-edit ch1 back to V2, then pull ONLY ch1 from V1.0 -> ch2 stays V2!
        sub1_cur=next(n for n in res['nodes'] if n['id']==sub1['id'])
        self.store.write('owner',sub1['id'],{'key':'recall-sub1-v2b','revision':sub1_cur['revision'],'title':sub1_cur['title'],'content':doc_ch1_v2})
        bv_ch1=self.store.get_business_version('owner',self.pid,1,0,root_node_id=ch1['id'])
        self.assertEqual({n['id'] for n in bv_ch1['nodes']},{ch1['id'],sub1['id']})
        cur=self.store.get('owner',self.pid)
        res_bv_ch1=self.store.restore_business_version('owner',self.pid,1,0,{'revision':cur['revision'],'rootNodeId':ch1['id']})
        self.assertEqual(next(n for n in res_bv_ch1['nodes'] if n['id']==sub1['id'])['content'],doc_ch1_v1)
        self.assertEqual(next(n for n in res_bv_ch1['nodes'] if n['id']==ch2['id'])['content'],doc_ch2_v2)

        # Full-project recall from V1.0: auto-creates backup snapshot, restores ch2 to V1, keeps later_ch, and preserves V1.0 archive untouched
        cur=self.store.get('owner',self.pid)
        res_bv_full=self.store.restore_business_version('owner',self.pid,1,0,{'revision':cur['revision']})
        self.assertEqual(next(n for n in res_bv_full['nodes'] if n['id']==ch2['id'])['content'],doc_ch2_v1)
        self.assertTrue(any(n['id']==later_ch['id'] for n in res_bv_full['nodes']))
        self.assertTrue(any('V1.0' in s['label'] and '自动备份' in s['label'] for s in self.store.list_snapshots('owner',self.pid)))
        # Frozen V1.0 remains intact
        bv_full=self.store.get_business_version('owner',self.pid,1,0)
        self.assertEqual(bv_full['version'],'V1.0')
        self.assertEqual(next(n for n in bv_full['nodes'] if n['id']==ch2['id'])['content'],doc_ch2_v1)


class ResearchHttpTests(unittest.TestCase):
    setUp=test_backend.BackendTests.setUp
    tearDown=test_backend.BackendTests.tearDown
    req=test_backend.BackendTests.req

    def test_live_session_origin_permissions_and_file_headers(self):
        base='/platform/v2/research'
        self.assertEqual(self.req(base+'/projects',token=False)[0],401)
        self.assertEqual(self.req(base+'/projects','POST',{'name':'test'},origin=False)[0],403)
        status,body,_=self.req(base+'/projects','POST',{'name':'合成HTTP调研','type':'single'});self.assertEqual(status,201,body);p=json.loads(body)
        status,body,_=self.req(base+'/projects/'+p['id']+'/tree','POST',{'revision':0,'action':'create','title':'节点','parent':None});self.assertEqual(status,200,body);n=json.loads(body)['nodes'][0]
        status,body,_=self.req(base+'/nodes/'+n['id']+'/files','POST',b'<script>bad()</script>',raw=True);self.assertEqual(status,201,body);f=json.loads(body)
        status,body,headers=self.req(base+'/files/'+f['id']+'/attachment');self.assertEqual(status,200);self.assertIn('attachment',headers['Content-Disposition']);self.assertIn('sandbox',headers['Content-Security-Policy'])
        self.identity.logout(self.token)
        self.assertEqual(self.req(base+'/files/'+f['id']+'/attachment')[0],401)

    def test_foreign_planning_project_cannot_be_linked(self):
        self.assertEqual(self.req('/platform/v2/research/projects','POST',{'name':'test','planningProjectId':'missing'})[0],404)

    def test_project_delete_restore_api_and_platform_legal_offer(self):
        base='/platform/v2/research'
        self.req(base+'/projects')
        project=self.server.research.create(self.identity.current(self.token)['id'],{'name':'合成项目删除'})
        route=base+'/projects/'+project['id']+'/manage'
        self.assertEqual(self.req(route,'POST',{'action':'delete','revision':0},origin=False)[0],403)
        status,body,_=self.req(route,'POST',{'action':'delete','revision':0});self.assertEqual(status,200)
        self.assertEqual(self.req(base+'/projects/'+project['id'])[0],404)
        self.assertTrue(json.loads(body)['recycled'])
        self.assertEqual(len(json.loads(self.req(base+'/projects?deleted=1')[1])['items']),0)
        self.assertEqual(self.req(route,'POST',{'action':'restore','revision':json.loads(body)['revision']})[0],404)
        current=self.identity.current(self.token)
        with patch.object(self.identity,'current',return_value={**current,'modules':['ai']}):
            self.assertEqual(self.req(base+'/license')[0],200)
            self.assertEqual(self.req(base+'/projects')[0],403)
        self.assertEqual(self.req(base+'/license',token=False)[0],401)

    def test_stage2_timeline_snapshots_and_trash_http_routes(self):
        base='/platform/v2/research'
        status,body,_=self.req(base+'/projects','POST',{'name':'阶段2HTTP验收','type':'single'});self.assertEqual(status,201,body)
        p=json.loads(body);pid=p['id']
        n=p['nodes'][0]
        # Same-origin guard on POST snapshot
        self.assertEqual(self.req(base+f'/projects/{pid}/snapshots','POST',{'label':'无来源拦截'},origin=False)[0],403)
        status,body,_=self.req(base+f'/projects/{pid}/snapshots','POST',{'label':'HTTP手动版本','note':'备注测试'})
        self.assertEqual(status,201,body);sid=json.loads(body)['id']
        status,body,_=self.req(base+f'/projects/{pid}/snapshots')
        self.assertEqual(status,200);self.assertEqual(len(json.loads(body)['items']),1)
        status,body,_=self.req(base+f'/projects/{pid}/snapshots/{sid}?includeContent=1')
        self.assertEqual(status,200);snap_data=json.loads(body)
        self.assertTrue(len(snap_data['manifest'])>=1 and 'content' in snap_data['manifest'][0])
        status,body,_=self.req(base+f'/projects/{pid}/timeline')
        self.assertEqual(status,200);self.assertTrue(any(i['entryType']=='snapshot' for i in json.loads(body)['items']))
        # Missing business version returns 404 cleanly
        self.assertEqual(self.req(base+f'/projects/{pid}/business-versions/1/0')[0],404)
        # Delete a node -> visible in /trash -> restore via /trash/restore
        status,body,_=self.req(base+f'/projects/{pid}/tree','POST',{'revision':p['revision'],'action':'delete','nodeId':n['id']})
        self.assertEqual(status,200);p2=json.loads(body)
        status,body,_=self.req(base+f'/projects/{pid}/trash')
        self.assertEqual(status,200);self.assertTrue(any(i['id']==n['id'] for i in json.loads(body)['items']))
        status,body,_=self.req(base+f'/projects/{pid}/trash/restore','POST',{'revision':p2['revision'],'nodeId':n['id']})
        self.assertEqual(status,200)
        status,body,_=self.req(base+f'/projects/{pid}/snapshots/{sid}/delete','POST',{})
        self.assertEqual(status,200)


if __name__=='__main__':unittest.main()
