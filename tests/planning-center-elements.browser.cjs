const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
;(async () => {
  const f = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
  assert.ok(f.data.includes('v2-independent-'))
  const out = process.argv[3]
  fs.mkdirSync(out, { recursive: true })
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1120 }, reducedMotion: 'reduce' })
    const headers = { Origin: f.url }
    assert.ok((await context.request.post(f.url + '/platform/login', { headers, data: f.admin })).ok())
    const projectPath = f.url + '/platform/v2/planning-center/projects/' + f.elements.projectId
    const read = async () => (await (await context.request.get(projectPath)).json()).sections.find(s => s.id === f.elements.sectionId)
    const wait = async predicate => {
      for (let i = 0; i < 40; i++) { const s = await read(); if (predicate(s.contentModel)) return s; await new Promise(r => setTimeout(r, 100)) }
      assert.fail('Expected model did not save')
    }
    const page = await context.newPage()
    page.setDefaultTimeout(6000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    const goto = async () => {
      await page.goto(f.url + '/#planning/center/' + f.elements.projectId)
      await page.locator('.pc-t-leaf').filter({ hasText: /^项目概述$/ }).first().click()
      await page.getByRole('button', { name: '内容填写', exact: true }).click()
      await page.getByLabel('内容填写实时预览').waitFor()
    }
    await goto()
    const paper = page.getByLabel('V4.0 内容填写白纸区')
    const group = key => paper.locator('[data-content-group="' + key + '"]')
    const expand = async key => {
      const toggle = group(key).locator('h2 button')
      if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
    }
    const restore = label => paper.getByLabel('已移除元素').locator('div').filter({ has: page.locator('span', { hasText: label }) }).getByRole('button', { name: '恢复整组', exact: true }).first()
    const preview = page.getByLabel('内容填写实时预览')
    await expand('card1')
    assert.ok((await group('card1').innerText()).includes('核心能力矢量图'))
    await group('card1').getByRole('button', { name: '定位画布', exact: true }).click()
    assert.equal(await preview.getByLabel('预览选中范围').isVisible(), true)
    await group('card1').getByRole('button', { name: '删除元素：核心能力矢量图', exact: true }).click()
    await wait(cm => cm.hiddenBlocks?.icon1)
    await group('card1').getByRole('button', { name: '删除整组', exact: true }).click()
    await wait(cm => cm.hiddenBlocks?.card1 && cm.hiddenBlocks?.title1 && cm.hiddenBlocks?.body1)
    assert.equal(await preview.getByText('核心能力合成标题', { exact: true }).count(), 0)
    await restore('核心能力 ·').click()
    await wait(cm => !cm.hiddenBlocks?.card1 && cm.hiddenBlocks?.icon1)
    await expand('card1')
    assert.equal(await group('card1').getByRole('button', { name: '恢复元素：核心能力矢量图', exact: true }).count(), 1)
    await group('card1').getByRole('button', { name: '恢复元素：核心能力矢量图', exact: true }).click()
    await wait(cm => !cm.hiddenBlocks?.icon1)
    console.log('PASS whole card removal/recovery preserves prior individual icon deletion')
    // Removing appearance must not hide its children; state survives JSON persistence.
    await group('card1').getByRole('button', { name: '移除背景', exact: true }).click()
    await wait(cm => cm.backgroundSnapshots?.card1 && !cm.hiddenBlocks?.card1)
    await page.reload()
    await page.locator('.pc-t-leaf').filter({ hasText: /^项目概述$/ }).first().click()
    await page.getByRole('button', { name: '内容填写', exact: true }).click()
    await expand('card1')
    await group('card1').getByRole('button', { name: '恢复背景', exact: true }).click()
    await wait(cm => !cm.backgroundSnapshots?.card1)
    await group('card1').getByRole('button', { name: '清空文字', exact: true }).click()
    await wait(cm => cm.blocks?.title1?.text === '' && cm.blocks?.body1?.text === '')
    assert.equal(await preview.getByText('核心能力合成标题', { exact: true }).count(), 0)
    assert.equal(await preview.locator('[data-smart-block-id="icon1"]').count(), 1)
    console.log('PASS clear text keeps the icon/container and background recovery survives refresh')
    // All four cards can be removed independently, including the one with blank text.
    for (let i = 1; i <= 4; i++) {
      await expand('card' + i)
      await group('card' + i).getByRole('button', { name: '删除整组', exact: true }).click()
    }
    await wait(cm => [1, 2, 3, 4].every(i => cm.hiddenBlocks?.['card' + i]))
    assert.equal(await preview.locator('[data-smart-block-id^="icon"]').count(), 0)
    await page.reload()
    await page.locator('.pc-t-leaf').filter({ hasText: /^项目概述$/ }).first().click()
    await page.getByRole('button', { name: '内容填写', exact: true }).click()
    assert.equal(await preview.locator('[data-smart-block-id^="icon"]').count(), 0)
    await page.getByRole('button', { name: '排版画布', exact: true }).click()
    assert.equal(await page.locator('.pc-stage-slide-wrap [data-smart-block-id^="card"]').count(), 0)
    await page.getByRole('button', { name: '放映', exact: true }).click()
    assert.equal(await page.locator('.pc-present-overlay [data-smart-block-id^="card"]').count(), 0)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '内容填写', exact: true }).click()
    console.log('PASS four cards stay fully removed after mode changes and refresh')
    // Free lines and empty shapes have real object controls.
    await expand('free:line1')
    await group('free:line1').getByRole('button', { name: '删除整组', exact: true }).click()
    await wait(cm => !cm.freeItems?.some(i => i.id === 'line1'))
    await page.getByRole('button', { name: '撤销', exact: true }).click()
    await wait(cm => cm.freeItems?.some(i => i.id === 'line1'))
    await page.getByRole('button', { name: '重做', exact: true }).click()
    await wait(cm => !cm.freeItems?.some(i => i.id === 'line1'))
    await restore('独立装饰线 ·').click()
    await wait(cm => cm.freeItems?.some(i => i.id === 'line1'))
    await expand('free:empty-shape')
    assert.ok((await group('free:empty-shape').innerText()).includes('独立空形状'))
    await expand('free:copy1')
    await group('free:copy1').getByRole('button', { name: '删除整组', exact: true }).click()
    await wait(cm => !cm.freeItems.some(i => i.id === 'copy1') && cm.freeItems.some(i => i.id === 'copy2'))
    await restore('同名副本 ·').click()
    await wait(cm => cm.freeItems.some(i => i.id === 'copy1'))
    console.log('PASS free line recovery, empty shapes and identical-label copies remain independent')
    // Native export must consume the visible state rather than archived object data.
    const exportInfo = await (await context.request.post(projectPath + '/export-pptx', { headers, data: {} })).json()
    const download = await context.request.get(projectPath + '/exports/' + exportInfo.id + '/download')
    assert.ok(download.ok())
    fs.writeFileSync(path.join(out, 'removed-cards.pptx'), await download.body())
    // Restore three cards for a representative visual state, keeping one recoverable card.
    for (const label of ['核心能力 ·', '系统组成 ·', '研发价值 ·']) await restore(label).click()
    await expand('card2')
    await group('card2').getByRole('button', { name: '定位画布', exact: true }).click()
    // Responsive/theme checks, using the real platform shell.
    for (const theme of ['light', 'dark']) {
      await page.evaluate(t => document.documentElement.classList.toggle('dark', t === 'dark'), theme)
      for (const width of [1920, 1280, 1024, 768]) {
        await page.setViewportSize({ width, height: 1120 })
        const dims = await page.evaluate(() => ({ viewport: innerWidth, doc: document.documentElement.scrollWidth }))
        assert.ok(dims.doc <= dims.viewport + 1, theme + ' horizontal overflow at ' + width)
      }
      await page.setViewportSize({ width: 1920, height: 1120 })
      await paper.screenshot({ path: path.join(out, 'react-' + theme + '.png') })
    }
    assert.deepEqual(errors, [])
    console.log('PASS native export download, light/dark and 768/1024/1280/1920px without document overflow')
  } finally { await browser.close() }
})().catch(e => { console.error(e); process.exit(1) })
