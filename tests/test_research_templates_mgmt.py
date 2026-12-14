"""Multiple research templates: draft/publish/apply separation, permissions and project isolation (disposable data)."""
import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'backend'))
from research import Research, ResearchError
from research_content import has_content
from research_template import instruction_callout
from research_templates import ResearchTemplates, ResearchTemplateError, normalize_nodes
from reviews import Reviews, ReviewError
from unified_tasks import Tasks
from planning_templates import Templates


def doc(text=''):
    return {'type': 'doc', 'content': [{'type': 'paragraph', **({'content': [{'type': 'text', 'text': text}]} if text else {})}]}


def node(i, title, parent=None, position=0, content=None):
    return {'id': i, 'parent': parent, 'position': position, 'title': title, 'content': content or doc()}


class ResearchTemplateManagementTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.data = Path(self.tmp.name)
        self.store = ResearchTemplates(self.data)
        self.reviews = Reviews(self.data); self.tasks = Tasks(self.reviews)

    def builtin(self):
        return self.store.detail('industry-research', True)

    def custom(self, name='自定义模版'):
        created = self.store.create({'name': name}, '管理员')
        return created['id']

    def publish_apply(self, tid, version='1.0', enable=True):
        d = self.store.detail(tid, True)
        self.store.publish(tid, {'version': version, 'draftRevision': d['draft']['revision']}, '管理员')
        d = self.store.detail(tid, True)
        return self.store.apply_version(tid, {'versionId': d['versions'][0]['id'], 'revision': d['revision'], 'enable': enable}, '管理员')

    def test_builtin_is_initialized_once_as_default_and_enabled(self):
        b = self.builtin()
        self.assertTrue(b['enabled'] and b['isDefault'] and b['builtin'])
        self.assertEqual(b['activeVersion'], '1.2'); self.assertEqual(len(b['activeNodes']), 81)
        ResearchTemplates(self.data)
        self.assertEqual(len(self.store.listing(True)['items']), 1)
        self.assertEqual(len(self.builtin()['versions']), 1)

    def test_new_template_stays_hidden_until_published_applied_and_enabled(self):
        tid = self.custom()
        self.assertEqual([i['id'] for i in self.store.listing(False)['items']], ['industry-research'])
        with self.assertRaises(ResearchTemplateError) as e: self.store.detail(tid, False)
        self.assertEqual(e.exception.status, 404)
        d = self.store.detail(tid, True)
        self.store.publish(tid, {'version': '1.0', 'draftRevision': d['draft']['revision']}, '管理员')
        published = self.store.detail(tid, True)
        self.assertIsNone(published['draft']); self.assertFalse(published['enabled']); self.assertIsNone(published['activeVersionId'])
        with self.assertRaises(ResearchTemplateError): self.store.change_status(tid, {'action': 'enable', 'revision': published['revision']}, '管理员')
        applied = self.store.apply_version(tid, {'versionId': published['versions'][0]['id'], 'revision': published['revision'], 'enable': True}, '管理员')
        self.assertTrue(applied['enabled'])
        self.assertIn(tid, [i['id'] for i in self.store.listing(False)['items']])
        self.assertNotIn('draft', self.store.listing(False)['items'][0]); self.assertIsNone(self.store.detail(tid, False)['draft'])

    def test_draft_edit_does_not_change_active_version_and_publish_is_immutable(self):
        tid = self.publish_apply(self.custom())['id']
        self.store.draft_action(tid, {'action': 'open'}, '管理员')
        d = self.store.detail(tid, True)
        edited = copy.deepcopy(d['draft']['nodes']); edited[0]['title'] = '改名后的章节'
        self.store.draft_action(tid, {'action': 'save', 'nodes': edited, 'draftRevision': d['draft']['revision']}, '管理员')
        self.assertEqual(self.store.detail(tid, False)['activeNodes'][0]['title'], '第一章')
        d = self.store.detail(tid, True)
        self.store.publish(tid, {'version': '1.1', 'draftRevision': d['draft']['revision']}, '管理员')
        d = self.store.detail(tid, True)
        self.assertEqual(self.store.detail(tid, False)['activeVersion'], '1.0')
        self.assertEqual(len(d['versions']), 2)
        old = next(v for v in d['versions'] if v['version'] == '1.0')
        self.assertEqual(self.store.get_version(tid, old['id'], False)['nodes'][0]['title'], '第一章')
        with self.assertRaises(ResearchTemplateError): self.store.publish(tid, {'version': '1.1', 'draftRevision': 1}, '管理员')

    def test_conflicts_and_rollback(self):
        tid = self.publish_apply(self.custom())['id']
        d = self.store.detail(tid, True)
        with self.assertRaises(ResearchTemplateError) as e: self.store.update_meta(tid, {'name': '过期', 'revision': d['revision'] - 1}, '管理员')
        self.assertEqual(e.exception.status, 409)
        self.store.draft_action(tid, {'action': 'open'}, '管理员')
        nodes = self.store.detail(tid, True)['draft']['nodes']
        with self.assertRaises(ResearchTemplateError) as e: self.store.draft_action(tid, {'action': 'save', 'nodes': nodes, 'draftRevision': 99}, '管理员')
        self.assertEqual(e.exception.status, 409)
        self.store.draft_action(tid, {'action': 'discard', 'draftRevision': 1}, '管理员')
        d = self.store.detail(tid, True)
        self.store.draft_action(tid, {'action': 'open'}, '管理员'); d2 = self.store.detail(tid, True)
        self.store.publish(tid, {'version': '2.0', 'draftRevision': d2['draft']['revision']}, '管理员')
        d = self.store.detail(tid, True)
        first = next(v for v in d['versions'] if v['version'] == '1.0')
        back = self.store.apply_version(tid, {'versionId': first['id'], 'revision': d['revision']}, '管理员')
        self.assertEqual(back['activeVersion'], '1.0')
        self.assertEqual([e['action'] for e in back['events']][:1], ['apply'])

    def test_instruction_snapshot_is_synchronized_for_new_projects(self):
        tid = self.custom()
        callout = instruction_callout('请核对来源\n注明期间')
        callout['attrs']['researchInstructionSource'] = '陈旧快照'
        n = [node('a', '章节', content={'type': 'doc', 'content': [callout, {'type': 'paragraph'}]})]
        d = self.store.detail(tid, True)
        self.store.draft_action(tid, {'action': 'save', 'nodes': n, 'draftRevision': d['draft']['revision']}, '管理员')
        self.publish_apply_existing(tid)
        project = self.tasks.create('owner', {'kind': 'research', 'type': 'single', 'name': '合成', 'templateId': tid}, None)['project']
        got = Research(self.data / 'research.sqlite3').get('owner', project)
        self.assertEqual(got['template_id'], tid); self.assertEqual(got['template_name'], '自定义模版'); self.assertEqual(got['template_version'], '1.0')
        self.assertEqual(len(got['nodes']), 1); self.assertFalse(has_content(got['nodes'][0]['content']))
        changed = copy.deepcopy(got['nodes'][0]['content']); changed['content'][0]['content'][1]['content'][0]['text'] = '用户改写'
        self.assertTrue(has_content(changed))

    def publish_apply_existing(self, tid):
        d = self.store.detail(tid, True)
        self.store.publish(tid, {'version': '1.0', 'draftRevision': d['draft']['revision']}, '管理员')
        d = self.store.detail(tid, True)
        self.store.apply_version(tid, {'versionId': d['versions'][0]['id'], 'revision': d['revision'], 'enable': True}, '管理员')

    def test_node_validation_rejects_bad_trees_and_content(self):
        for bad in ([], [node('a', 'x', parent='missing')], [node('a', 'x', parent='a')], [node('a', 'x'), node('a', 'y')],
                    [node('a', '', None)], [{'id': 'a', 'parent': None, 'position': 0, 'title': 'x', 'content': {'type': 'doc', 'content': [{'type': 'script'}]}}]):
            with self.assertRaises(ResearchTemplateError): normalize_nodes(bad)
        ordered = normalize_nodes([node('a', 'A', position=5), node('b', 'B', position=2)])
        self.assertEqual({n['id']: n['position'] for n in ordered}, {'a': 1, 'b': 0})

    def test_default_disable_delete_and_status_rules(self):
        b = self.builtin()
        with self.assertRaises(ResearchTemplateError) as e: self.store.change_status('industry-research', {'action': 'disable', 'revision': b['revision']}, '管理员')
        self.assertEqual(e.exception.status, 409)
        with self.assertRaises(ResearchTemplateError) as e: self.store.delete_template('industry-research', b['revision'])
        self.assertEqual(e.exception.status, 409)
        tid = self.custom('第二套')
        with self.assertRaises(ResearchTemplateError): self.store.change_status(tid, {'action': 'set_default', 'revision': 1}, '管理员')
        self.publish_apply_existing(tid)
        d = self.store.detail(tid, True)
        self.store.change_status(tid, {'action': 'set_default', 'revision': d['revision']}, '管理员')
        items = {i['id']: i for i in self.store.listing(True)['items']}
        self.assertTrue(items[tid]['isDefault']); self.assertFalse(items['industry-research']['isDefault'])
        b = self.builtin(); self.store.change_status('industry-research', {'action': 'disable', 'revision': b['revision']}, '管理员')
        self.assertEqual([i['id'] for i in self.store.listing(False, True)['items']], [tid])
        draft_only = self.custom('纯草稿'); d = self.store.detail(draft_only, True)
        self.assertEqual(self.store.delete_template(draft_only, d['revision']), {'deleted': True})
        with self.assertRaises(ResearchTemplateError): self.store.detail(draft_only, True)

    def test_duplicate_and_import_create_disabled_drafts(self):
        copy_id = self.store.create({'name': '内置副本', 'action': 'duplicate', 'sourceTemplateId': 'industry-research'}, '管理员')['id']
        d = self.store.detail(copy_id, True)
        self.assertFalse(d['enabled']); self.assertEqual(len(d['draft']['nodes']), 81)
        self.assertFalse({n['id'] for n in d['draft']['nodes']} & {n['id'] for n in self.builtin()['activeNodes']})
        imported = self.store.create({'name': '导入', 'action': 'import', 'nodes': [node('x', '导入章节')]}, '管理员')
        self.assertFalse(imported['enabled']); self.assertFalse(imported['isDefault'])
        self.assertEqual(self.store.detail('industry-research', True)['activeVersion'], '1.2')

    def test_new_research_selection_default_blank_disabled_and_existing_isolated(self):
        default = self.tasks.create('owner', {'kind': 'research', 'type': 'single', 'name': '默认'}, None)['project']
        got = Research(self.data / 'research.sqlite3').get('owner', default)
        self.assertEqual((len(got['nodes']), got['template_id'], got['template_name']), (81, 'industry-research', '行业调研模板'))
        blank = self.tasks.create('owner', {'kind': 'research', 'type': 'single', 'name': '空白', 'templateId': 'blank'}, None)['project']
        got = Research(self.data / 'research.sqlite3').get('owner', blank)
        self.assertEqual([n['title'] for n in got['nodes']], ['调研正文']); self.assertIsNone(got['template_id'])
        tid = self.custom('停用中')
        with self.assertRaises(ReviewError) as e: self.tasks.create('owner', {'kind': 'research', 'type': 'single', 'name': '拒绝', 'templateId': tid}, None)
        self.assertEqual(e.exception.status, 422)
        with self.assertRaises(ReviewError): self.tasks.create('owner', {'kind': 'research', 'type': 'single', 'name': '未知', 'templateId': 'missing'}, None)
        # Changing and disabling the template never rewrites an existing project.
        before = Research(self.data / 'research.sqlite3').get('owner', default)
        b = self.builtin(); self.store.draft_action('industry-research', {'action': 'open'}, '管理员')
        d = self.store.detail('industry-research', True)
        self.store.draft_action('industry-research', {'action': 'save', 'nodes': [node('z', '全部替换')], 'draftRevision': d['draft']['revision']}, '管理员')
        d = self.store.detail('industry-research', True)
        self.store.publish('industry-research', {'version': '1.3', 'draftRevision': d['draft']['revision']}, '管理员')
        d = self.store.detail('industry-research', True)
        self.store.apply_version('industry-research', {'versionId': d['versions'][0]['id'], 'revision': d['revision']}, '管理员')
        self.assertEqual(Research(self.data / 'research.sqlite3').get('owner', default)['nodes'], before['nodes'])
        newer = self.tasks.create('owner', {'kind': 'research', 'type': 'single', 'name': '新版'}, None)['project']
        got = Research(self.data / 'research.sqlite3').get('owner', newer)
        self.assertEqual((got['template_version'], [n['title'] for n in got['nodes']]), ('1.3', ['全部替换']))

    def test_no_default_falls_back_to_blank(self):
        b = self.builtin(); self.store.change_status('industry-research', {'action': 'unset_default', 'revision': b['revision']}, '管理员')
        pid = self.tasks.create('owner', {'kind': 'research', 'type': 'single', 'name': '无默认'}, None)['project']
        self.assertEqual([n['title'] for n in Research(self.data / 'research.sqlite3').get('owner', pid)['nodes']], ['调研正文'])

    def test_planning_registry_lists_activation_events(self):
        base = Path(__file__).resolve().parents[1]
        from planning_templates import archive
        baseline = lambda: archive({p.relative_to(base/'baseline').as_posix(): p.read_bytes() for p in (base/'baseline').rglob('*') if p.is_file()})
        registry = Templates(self.data/'planning-templates', base/'backend/template-contract', baseline)
        catalog = registry.listing()
        self.assertIn('events', catalog); self.assertEqual(catalog['events'], [])
        old = catalog['active']
        registry.apply(old, catalog['revision'], '管理员')
        self.assertEqual(registry.listing()['events'], [])

    def test_publish_apply_now_and_delete_disabled_builtin_not_reseeded(self):
        # Publish with applyNow=True sets active version immediately
        self.store.draft_action('industry-research', {'action': 'open'}, '管理员')
        d = self.store.detail('industry-research', True)
        pub = self.store.publish('industry-research', {'version': '1.3', 'note': '一步生效', 'draftRevision': d['draft']['revision'], 'applyNow': True}, '管理员')
        self.assertEqual(pub['activeVersion'], '1.3')
        self.assertTrue(pub['enabled'])

        # Enabled/default template cannot be deleted directly
        with self.assertRaises(ResearchTemplateError) as e:
            self.store.delete_template('industry-research', pub['revision'])
        self.assertEqual(e.exception.status, 409)

        # Unset default -> disable -> physical delete succeeds and does not re-seed on restart
        u = self.store.change_status('industry-research', {'action': 'unset_default', 'revision': pub['revision']}, '管理员')
        dis = self.store.change_status('industry-research', {'action': 'disable', 'revision': u['revision']}, '管理员')
        res = self.store.delete_template('industry-research', dis['revision'])
        self.assertTrue(res['deleted'])
        reloaded = ResearchTemplates(self.data)
        self.assertEqual(reloaded.listing(True)['items'], [])


if __name__ == '__main__':
    unittest.main()
