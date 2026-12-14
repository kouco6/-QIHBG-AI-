import assert from 'node:assert/strict'
import { createServer } from '../web/node_modules/vite/dist/node/index.js'
const server = await createServer({ root: new URL('../web', import.meta.url).pathname, server: { middlewareMode: true, ws: false }, appType: 'custom' })
try {
  const { applyCanvasElementAction: act, collectCanvasElements: collect, groupCanvasElements: groups } = await server.ssrLoadModule('/src/lib/planning-center-elements.ts')
  const { projectV4FormToSlide: project, syncCanvasEditsBackToV4Form: sync } = await server.ssrLoadModule('/src/lib/planning-center-v4-content.ts')
  const { switchLayoutContentState: switchLayout } = await server.ssrLoadModule('/src/lib/planning-center-drafts.ts')
  const card = id => ({ id, type: 'frame', label: '同名卡片', skin: { bg: 'card' }, children: [{ id: id + '_title', type: 'text', text: '标题' }, { id: id + '_body', type: 'text', text: '模板正文' }, { id: id + '_icon', type: 'graphic' }] })
  const layout = { id: 'test-layout', smartSpec: { engine: 'smart-box-v4', preset: 'custom', root: { id: 'root', type: 'frame', children: [card('a'), card('b')] } } }
  const line = { id: 'line', kind: 'line', xPct: 1, yPct: 2, wPct: 20, skin: { rotation: 25 } }
  const form = { version: 1, sectionCode: 'overview', schemaSource: 'layout', fields: [
    { id: 'a-title', sourceNodeId: 'a_title', label: '标题', format: 'paragraph', text: '正文' },
    { id: 'a-body', sourceNodeId: 'a_body', label: '描述', format: 'paragraph', text: '模板正文' },
    { id: 'free', freeItemId: 'text', label: '复制文本', format: 'paragraph', text: '独立副本' },
  ] }
  let cm = { v4Form: form, freeItems: [line, { id: 'text', kind: 'text', xPct: 20, yPct: 30, wPct: 20, text: '独立副本' }] }
  assert.equal(groups(cm, layout).filter(g => g.label === '同名卡片').length, 2)
  cm = act(cm, { type: 'remove', key: 'element:a_icon', keys: ['a_icon'], label: '单个图标' }, layout)
  cm = act(cm, { type: 'remove', key: 'group:a', keys: ['a'], label: '整组' }, layout)
  assert.ok(collect(cm, layout).filter(e => e.key.startsWith('a')).every(e => e.hidden))
  assert.ok(!collect(cm, layout).find(e => e.key === 'b').hidden)
  cm = act(cm, { type: 'restore', key: 'group:a' }, layout)
  assert.ok(cm.hiddenBlocks.a_icon)
  assert.ok(!cm.hiddenBlocks.a)
  assert.equal(cm.v4Form.fields[0].deleted, false)
  cm = act(cm, { type: 'restore', key: 'element:a_icon' }, layout)
  assert.ok(!cm.hiddenBlocks.a_icon)
  // Runtime children replace the template, and ancestor hiding reaches their fields.
  cm.blocks = { a: { children: [{ id: 'runtime', type: 'text', text: '动态' }] } }
  assert.ok(collect(cm, layout).some(e => e.key === 'runtime'))
  assert.ok(!collect(cm, layout).some(e => e.key === 'a_title'))
  cm.hiddenBlocks.a = true
  const dynamicForm = { ...form, fields: [{ id: 'runtime-field', sourceNodeId: 'runtime', format: 'paragraph', label: '动态', text: '动态' }] }
  assert.ok(sync(cm, {}, layout, dynamicForm).fields[0].deleted)
  delete cm.hiddenBlocks.a
  cm = act(cm, { type: 'remove', key: 'line', label: '线条', keys: ['free:line'] }, layout)
  cm = JSON.parse(JSON.stringify(cm))
  assert.ok(!cm.freeItems.some(f => f.id === 'line'))
  cm = act(cm, { type: 'restore', key: 'line' }, layout)
  assert.deepEqual(cm.freeItems[0], line)
  cm.groups = { mixed: ['b', 'free:line', 'free:text'] }
  cm = act(cm, { type: 'remove', key: 'single', label: '先删文本', keys: ['free:text'] }, layout)
  cm = act(cm, { type: 'remove', key: 'mixed', label: '混合组合', keys: ['b', 'free:line', 'free:text'] }, layout)
  cm = act(cm, { type: 'restore', key: 'mixed' }, layout)
  assert.ok(!cm.freeItems.some(f => f.id === 'text'))
  assert.ok(cm.freeItems.some(f => f.id === 'line'))
  assert.deepEqual(cm.groups.mixed, ['b', 'free:line', 'free:text'])
  const restored = switchLayout(switchLayout(cm, {}, layout, { id: 'other' }).nextCm, {}, { id: 'other' }, layout)
  assert.deepEqual(restored.nextCm.elementRemovals, cm.elementRemovals)
  assert.deepEqual(restored.nextCm.groups, cm.groups)
  const blank = project({ ...form, fields: [{ ...form.fields[0], text: '' }, { id: 'body', sourceNodeId: 'a_body', format: 'paragraph', text: '' }] }, {}, {}, layout)
  assert.equal(blank.nextCm.blocks.a_title.text, '')
  assert.deepEqual(blank.nextCm.blocks.a_title.runs, [])
  const legacyLayout = { id: 'legacy', smartSpec: { preset: 'three-cols', defaultContent: { headline: '旧综述', items: [{ title: '旧卡片', iconId: 'network' }] } } }
  const legacyForm = { version: 1, sectionCode: 'overview', fields: [{ id: 'headline', sourceNodeId: 'headline', format: 'paragraph', text: '' }, { id: 'items', sourceNodeId: 'items', format: 'points', preserveEmptyItems: true, items: [{ id: 'point', title: '', desc: '', metric: '' }] }] }
  const legacy = project(legacyForm, {}, {}, legacyLayout).nextCm
  assert.equal(legacy.headline, '')
  assert.equal(legacy.items[0].title, '')
  const removedLegacy = act({ v4Form: legacyForm }, { type: 'remove', key: 'legacy-cards', label: '卡片组件', keys: ['b_cols'] }, legacyLayout)
  assert.ok(removedLegacy.v4Form.fields[1].deleted)
  assert.ok(removedLegacy.hiddenBlocks.b_cols)
  const compoundLayout = { id: 'compound', smartSpec: { preset: 'custom', root: { id: 'root', type: 'frame', children: [{ id: 'cards', type: 'tier-cards', items: [{ title: '原文', iconId: 'network' }] }] } } }
  const compound = project({ ...legacyForm, fields: [{ ...legacyForm.fields[1], sourceNodeId: 'cards' }] }, {}, {}, compoundLayout).nextCm
  assert.equal(compound.blocks.cards.items[0].iconId, 'network')
  assert.equal(compound.blocks.cards.items[0].title, '')
  const bg = act({}, { type: 'background', key: 'a', remove: true }, layout)
  assert.equal(JSON.parse(JSON.stringify(bg)).blockSkins.a.gradient.from, 'transparent')
  assert.deepEqual(act(bg, { type: 'background', key: 'a', remove: false }, layout).blockSkins.a, {})
  const freeDeleted = project({ ...form, fields: [{ ...form.fields[2], deleted: true }] }, { freeItems: [{ id: 'text', kind: 'text', xPct: 1, yPct: 2, wPct: 4, text: '独立副本' }] }, {}, layout).nextCm
  assert.ok(freeDeleted.elementRemovals['field:free'])
  assert.ok(sync(freeDeleted, {}, layout).fields[0].deleted)
  assert.equal(project({ ...form, fields: [form.fields[2]] }, freeDeleted, {}, layout).nextCm.freeItems[0].text, '独立副本')
  console.log('PASS identity, complete subtree, individual/group recovery, dynamic children, free line and mixed group, layout snapshot, explicit blank, background and free-field persistence')
} finally {
  await server.close()
}
