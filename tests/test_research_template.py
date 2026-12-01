"""Industry template, transactional copies and material isolation on disposable data."""
import copy
import io
import json
import secrets
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'backend'))
from research import Research, ResearchError
from research_content import has_content
from research_transfer import export_archive, import_archive
from research_template import SECTIONS, TEMPLATE_VERSION
from reviews import Reviews, ReviewError
from unified_tasks import Tasks


class IndustryTemplateTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.data=Path(self.tmp.name);self.reviews=Reviews(self.data)
        self.store=Research(self.data/'research.sqlite3');self.tasks=Tasks(self.reviews)
        self.pid=self.tasks.create('owner',{'kind':'research','type':'single','name':'合成模板验收'},None)['project']

    def get(self): return self.store.get('owner',self.pid)
    def write(self,n,**values):
        return self.store.write('owner',n['id'],{'key':secrets.token_hex(16),'title':n['title'],'content':n['content'],'revision':n['revision'],**values})
    def duplicate(self,n,**values):
        p=self.get()
        return self.store.structure('owner',self.pid,{'action':'duplicate','nodeId':n['id'],'revision':p['revision'],'nodes':{r['id']:r['revision'] for r in p['nodes']},**values})
    def submit(self):
        p=self.get();s=self.reviews.info('owner',self.pid)
        return self.reviews.submit('owner',self.pid,{'revision':s['revision'],'level':'internal','ready':True,'projectRevision':p['revision'],'nodes':{n['id']:n['revision'] for n in p['nodes']}})

    def test_new_project_gets_exact_independent_versioned_structure(self):
        p=self.get();roots=sorted((n for n in p['nodes'] if n['parent'] is None),key=lambda n:n['position'])
        self.assertEqual([n['title'] for n in roots],[name for name,_ in SECTIONS])
        self.assertEqual(len(p['nodes']),81)
        self.assertEqual(p['template_version'],TEMPLATE_VERSION)
        self.assertTrue(all(n['requirements']=='' and n['content']['content'][0]['attrs']['researchInstructions'] is True for n in p['nodes']))
        for n in p['nodes']: self.assertFalse(has_content(n['content']),n['title'])
        second=self.store.create('owner',{'standardFlow':True,'name':'合成另一入口','type':'single'})
        self.assertEqual(len(second['nodes']),81)
        self.assertFalse({n['id'] for n in p['nodes']} & {n['id'] for n in second['nodes']})
        self.assertIsNone(self.store.create('owner',{'name':'历史协议资料'})['template_version'])

    def test_instructions_and_scaffolding_cannot_pass_empty_material_check(self):
        n=self.get()['nodes'][0];self.write(n,requirements='说明即使非空也不属于成果')
        with self.assertRaises(ReviewError): self.submit()
        n=next(n for n in self.get()['nodes'] if n['title']=='总体市场规模');doc=copy.deepcopy(n['content'])
        next(b for b in doc['content'] if b['type']=='table')['content'][1]['content'][2]['content'][0]['content']=[{'type':'text','text':'12.5'}]
        self.assertTrue(has_content(doc));self.write(n,content=doc)
        r=self.submit()
        self.assertTrue(all('requirements' not in n for n in r['snapshot']['nodes']))
        self.assertNotIn('说明即使非空也不属于成果',json.dumps(r['snapshot'],ensure_ascii=False))

    def test_requirements_share_revisions_idempotency_history_and_restore(self):
        n=self.get()['nodes'][0];old=self.store.history('owner',n['id'])[0]
        value=self.write(n,requirements='本项目自定义要求')
        with self.assertRaises(ResearchError):self.write(n,requirements='陈旧修改')
        restored=self.write(value,restore=old['id'])
        self.assertEqual(restored['requirements'],n['requirements'])
        reopened=Research(self.data/'research.sqlite3').get('owner',self.pid)
        self.assertEqual(next(x for x in reopened['nodes'] if x['id']==n['id'])['requirements'],n['requirements'])

    def test_copy_preserves_tree_instructions_data_and_independent_attachment(self):
        p=self.get();root=next(n for n in p['nodes'] if n['parent'] is None and n['title']=='行业概况')
        child=next(n for n in p['nodes'] if n['parent']==root['id'])
        f=self.store.upload('owner',child['id'],'sample.txt','text/plain',b'synthetic')
        doc={'type':'doc','content':[{'type':'attachment','attrs':{'src':'/platform/v2/research/files/'+f['id']+'/sample.txt','attachmentId':f['id'],'name':'sample.txt'}}]}
        self.write(child,content=doc,requirements='独立复制要求')
        before=self.get();result=self.duplicate(root);copied=next(n for n in result['nodes'] if n['id']==result['selectedNodeId'])
        self.assertEqual(len(result['nodes']),95);self.assertEqual(copied['parent'],root['parent'])
        self.assertEqual(copied['position'],root['position']+1)
        children=[n for n in result['nodes'] if n['parent']==copied['id']]
        c=next(n for n in children if n['requirements']=='独立复制要求');fid=c['content']['content'][0]['attrs']['attachmentId']
        self.assertNotEqual(fid,f['id']);self.assertEqual(self.store.file('owner',fid)['payload'],b'synthetic')
        self.write(c,requirements='仅副本修改')
        original=next(n for n in self.get()['nodes'] if n['id']==child['id']);self.assertEqual(original['requirements'],'独立复制要求')
        self.assertEqual(original['content'],doc)
        self.assertEqual(next(n for n in before['nodes'] if n['id']==root['id'])['content'],copied['content'])

    def test_copy_rejects_stale_structure_content_foreign_owner_and_rolls_back(self):
        n=self.get()['nodes'][0];p=self.get();self.write(n,requirements='并发编辑')
        with self.assertRaises(ResearchError):self.duplicate(n,nodes={x['id']:x['revision'] for x in p['nodes']})
        with self.assertRaises(ResearchError):self.duplicate(n,revision=-1)
        with self.assertRaises(ResearchError):self.store.structure('other',self.pid,{'action':'duplicate','nodeId':n['id'],'revision':0})
        self.assertEqual(len(self.get()['nodes']),81)

    def test_official_archive_omits_instructions_and_remains_importable(self):
        payload=export_archive(self.store,'owner',self.pid)
        with zipfile.ZipFile(io.BytesIO(payload)) as z:
            manifest=json.loads(z.read('research.json'))
        self.assertTrue(all('requirements' not in n for n in manifest['nodes']))
        self.assertNotIn('researchInstructions',json.dumps(manifest))
        self.assertNotIn('填写要求',json.dumps(manifest,ensure_ascii=False))
        target=self.store.create('owner',{'name':'合成归档目标'})
        result=import_archive(self.store,'owner',target['id'],None,0,payload)
        self.assertEqual(len(result['nodes']),81)
        self.assertTrue(all(n['requirements']=='' for n in result['nodes']))

    def test_failure_freezes_body_without_requirements_and_history_stays_immutable(self):
        n=self.get()['nodes'][0]
        self.write(n,content={'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':'合成真实正文'}]}]},requirements='内部写作指导')
        r=self.submit();self.reviews.act('owner',r['id'],{'action':'confirm','revision':r['revision'],'minutes':{'date':'2026-11-24','attendees':'合成人员','body':'合成退回','outcome':'fail','remediation':'补充证据','disposition':''}})
        with self.reviews.db() as db:
            frozen=json.loads(db.execute('SELECT content FROM wf_business_versions WHERE project=?',(self.pid,)).fetchone()[0])
        self.assertNotIn('requirements',json.dumps(frozen))
        self.assertIn('合成真实正文',json.dumps(frozen,ensure_ascii=False))
        self.assertNotIn('内部写作指导',json.dumps(frozen,ensure_ascii=False))

    def test_native_instruction_edit_delete_restore_and_filtering(self):
        n=next(n for n in self.get()['nodes'] if n['title']=='行业定义')
        original=copy.deepcopy(n['content'])
        modified=copy.deepcopy(original)
        modified['content'][0]['content'][1]['content']=[{'type':'text','text':'合成改写的原生要求'}]
        edited=self.write(n,content=modified,requirements='')
        self.assertTrue(has_content(edited['content']))
        old=next(v for v in self.store.history('owner',n['id']) if v['revision']==edited['revision'] and v['kind']=='save')
        deleted=self.write(edited,content={'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':'保留实际正文'}]}]},requirements='')
        self.assertNotIn('合成改写的原生要求',json.dumps(deleted,ensure_ascii=False))
        restored=self.write(deleted,restore=old['id'])
        self.assertIn('合成改写的原生要求',json.dumps(restored['content'],ensure_ascii=False))
        body=copy.deepcopy(restored['content']);body['content'].append({'type':'paragraph','content':[{'type':'text','text':'真实成果合成内容'}]})
        self.write(restored,content=body,requirements='')
        review=self.submit()
        snapshot=json.dumps(review['snapshot'],ensure_ascii=False)
        self.assertIn('合成改写的原生要求',snapshot)
        self.assertNotIn('researchInstructions',snapshot)
        self.assertIn('真实成果合成内容',snapshot)

    def test_reinitialization_does_not_reseed_existing_projects(self):
        p=self.get();n=p['nodes'][0];self.write(n,requirements='保留我的修改')
        saved=self.get();Research(self.data/'research.sqlite3');self.assertEqual(self.get(),saved)

    def test_detailed_directory_preserves_semantic_subsections_without_repeated_placeholders(self):
        nodes=self.get()['nodes'];lookup={n['id']:n for n in nodes}
        def path(n):
            return (*path(lookup[n['parent']]),n['title']) if n['parent'] else (n['title'],)
        paths={path(n) for n in nodes}
        required=[
            '行业概况/资质认证/公司资质','行业概况/资质认证/产品认证',
            '行业概况/发展趋势/技术需求','行业概况/发展趋势/市场趋势',
            '行业概况/政策背景/利好政策','行业概况/政策背景/利空政策',
            '市场分析/市场规模/总体市场规模','市场分析/市场规模/细分市场规模',
            '市场分析/市场供求/供应侧','市场分析/市场供求/需求侧',
            '市场分析/产业链/上游','市场分析/产业链/中游','市场分析/产业链/下游',
            '市场分析/竞争态势/竞争格局','市场分析/竞争态势/主要玩家','市场分析/竞争态势/行业集中度',
            '招投标分析/项目案例/待填写项目名称',
            '龙头企业分析/待填写企业名称/技术能力/相关专利',
            '龙头企业分析/待填写企业名称/市场范围/主要销售渠道',
            '龙头企业分析/待填写企业名称/产品布局/产品线布局',
            '龙头企业分析/待填写企业名称/经营情况/近三年营业情况',
            '龙头企业分析/待填写企业名称/经营情况/产品毛利',
            '产品分析/待填写产品名称/产品特点/价格层面',
            '产品分析/待填写产品名称/产品特点/服务层面',
            '产品分析/待填写产品名称/核心功能/基础功能',
            '产品分析/待填写产品名称/核心功能/亮点功能',
            '总结/可行性分析/建议入局/待填写入局方向/成本分析',
            '总结/可行性分析/建议入局/待填写入局方向/风险分析',
            '总结/可行性分析/不建议入局/核心壁垒','总结/可行性分析/不建议入局/入局风险',
        ]
        self.assertTrue(set(tuple(p.split('/')) for p in required)<=paths)
        self.assertEqual(max(map(len,paths)),5)
        for title in ['待填写企业名称','待填写产品名称','待填写项目名称','待填写入局方向']:
            self.assertEqual(sum(n['title']==title for n in nodes),1)
        self.assertFalse(any(n['title'].startswith('细分主题') or n['title']=='……' for n in nodes))

    def test_deep_company_copy_keeps_all_descendants_independent(self):
        original=self.get();company=next(n for n in original['nodes'] if n['title']=='待填写企业名称')
        copied=self.duplicate(company);copy_root=copied['selectedNodeId']
        def subtree(nodes,root):
            ids={root}
            while True:
                more={n['id'] for n in nodes if n['parent'] in ids}
                if more<=ids:return [n for n in nodes if n['id'] in ids]
                ids|=more
        before=subtree(original['nodes'],company['id']);after=subtree(copied['nodes'],copy_root)
        self.assertEqual(len(before),15);self.assertEqual(len(after),15)
        self.assertFalse({n['id'] for n in before}&{n['id'] for n in after})
        self.assertEqual(sorted((n['title'],json.dumps(n['content'],sort_keys=True)) for n in before if n['id']!=company['id']),
                         sorted((n['title'],json.dumps(n['content'],sort_keys=True)) for n in after if n['id']!=copy_root))

if __name__=='__main__':unittest.main()
