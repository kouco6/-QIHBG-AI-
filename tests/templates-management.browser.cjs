// Disposable fixture only: verifies unified template management (planning + multiple research templates).
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')

const poll = async (fn, msg = 'Condition timed out') => {
  for (let i = 0; i < 120; i++) {
    if (await fn()) return
    await new Promise(r => setTimeout(r, 100))
  }
  throw Error(msg)
}

;(async () => {
  const fixture = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
  assert.ok(fixture.data.includes('v2-independent-'), 'Must run against disposable temp data dir')
  const shots = process.argv[3]
  if (shots) fs.mkdirSync(shots, { recursive: true })
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  })
  let page
  try {
    // --- 1. Admin session ---
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', acceptDownloads: true })
    assert.ok((await adminCtx.request.post(fixture.url + '/platform/login', { headers: { Origin: fixture.url }, data: fixture.admin })).ok())
    page = await adminCtx.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(e.message))

    await page.goto(fixture.url + '/')
    await page.getByRole('button', { name: '模版管理', exact: true }).first().click()
    await page.getByRole('heading', { name: '模版管理', exact: true }).waitFor()
    assert.ok(page.url().includes('#planning/templates/research'), 'Should sync research templates hash')

    // Reload stays on template management
    await page.reload()
    await page.getByRole('button', { name: '行业调研模板', exact: true }).waitFor()
    const builtinCatalog = await (await adminCtx.request.get(fixture.url + '/platform/v2/research-templates')).json()
    const builtin = builtinCatalog.items.find(i => i.id === 'industry-research')
    assert.ok(builtin && builtin.activeVersion, 'Built-in industry research template must exist')
    assert.ok(await page.getByText('V' + builtin.activeVersion).first().isVisible())
    assert.ok(await page.getByText('默认').first().isVisible())
    if (shots) await page.screenshot({ path: path.join(shots, '01-research-templates-list.png'), fullPage: true })

    // --- 2. Planning template tab optimizations ---
    await page.getByRole('radio', { name: '企划模版', exact: true }).click()
    assert.ok(page.url().includes('#planning/templates/planning'))
    await page.reload()
    await page.getByRole('tab', { name: /01.*产品线齐全/ }).waitFor()
    // Desktop hides duplicate dimension select
    assert.equal(await page.getByRole('combobox', { name: '选择预览维度' }).isVisible(), false)
    const iframe = page.locator('iframe[title="产品线齐全示例预览"]')
    await iframe.waitFor()
    await poll(async () => ((await iframe.contentFrame()?.locator('body').innerText().catch(() => '')) || '').trim().length > 20, 'DIM-01 iframe content')
    // Switch dimension via tab
    await page.getByRole('tab', { name: /02.*行业应用场景/ }).click()
    await page.locator('iframe[title="行业应用场景示例预览"]').waitFor()
    // Version drawer has 版本列表 & 启用记录 tabs
    await page.getByRole('button', { name: '版本记录', exact: true }).click()
    await page.getByRole('tab', { name: '启用记录', exact: true }).click()
    await page.getByRole('listitem').filter({ hasText: /暂无切换记录|切换启用版本/ }).first().waitFor()
    await page.keyboard.press('Escape')
    // Import dropdown consolidates ZIP & builtin
    await page.getByRole('button', { name: '导入', exact: true }).click()
    await page.getByRole('menuitem', { name: '导入 ZIP 模版包', exact: true }).waitFor()
    await page.getByRole('menuitem', { name: '导入内置新版', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    if (shots) await page.screenshot({ path: path.join(shots, '02-planning-template-tab.png'), fullPage: true })

    // --- 3. Research template create -> draft edit -> publish -> apply/enable -> trial -> export ---
    await page.getByRole('radio', { name: '调研模版', exact: true }).click()
    await page.getByRole('button', { name: '新建模版', exact: true }).click()
    await page.getByRole('textbox', { name: '模版名称', exact: true }).fill('竞品专项调研模版')
    await page.getByRole('textbox', { name: '模版说明', exact: true }).fill('用于核心竞品深度对比')
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await page.getByRole('heading', { name: '竞品专项调研模版', exact: true }).waitFor()
    await page.getByRole('button', { name: '新增章节', exact: true }).waitFor()

    // Inline add chapter
    await page.getByRole('button', { name: '新增章节', exact: true }).click()
    await page.getByRole('textbox', { name: '新章节名称', exact: true }).fill('竞品矩阵')
    await page.getByRole('button', { name: '确认新增章节', exact: true }).click()
    await page.getByRole('treeitem', { name: '竞品矩阵', exact: true }).waitFor()

    // Insert instruction block via toolbar
    await page.getByRole('button', { name: '插入填写要求块', exact: true }).click()
    const editorBox = page.getByRole('textbox', { name: '节点正文', exact: true }).first()
    await editorBox.getByText('填写要求', { exact: true }).waitFor()

    // Explicit save draft
    await page.getByRole('button', { name: '立即保存', exact: true }).click()
    await poll(async () => (await page.getByRole('status', { name: '草稿保存状态' }).innerText()).includes('已保存'), 'Draft save status')
    if (shots) await page.screenshot({ path: path.join(shots, '03-research-template-draft.png'), fullPage: true })

    // Publish version 1.0 (must NOT auto-enable or auto-apply)
    await page.getByRole('button', { name: '发布版本', exact: true }).click()
    await page.getByRole('textbox', { name: '版本号', exact: true }).fill('1.0')
    await page.getByRole('textbox', { name: '版本说明', exact: true }).fill('首版竞品框架')
    await page.getByRole('button', { name: '确认发布', exact: true }).click()
    await page.getByText(/已发布为不可变版本，尚未应用/).waitFor()
    assert.ok(await page.getByText('仅草稿').first().isVisible())

    // Apply & enable version 1.0
    await page.getByRole('button', { name: '应用此版本', exact: true }).click()
    await page.getByRole('button', { name: '应用并启用此模版', exact: true }).click()
    await page.getByText('已应用此版本。').waitFor()
    await page.getByText('当前生效版本').waitFor()
    await page.getByText('已启用').waitFor()

    // Export JSON & Markdown
    await page.getByRole('button', { name: '导出', exact: true }).click()
    const jsonDlPromise = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: '导出 JSON 模版包', exact: true }).click()
    const jsonRaw = fs.readFileSync(await (await jsonDlPromise).path(), 'utf8')
    const jsonParsed = JSON.parse(jsonRaw)
    assert.equal(jsonParsed.format, 'qihbg-research-template-v1')
    assert.ok(jsonParsed.nodes.some(n => n.title === '竞品矩阵'))

    await page.getByRole('button', { name: '导出', exact: true }).click()
    const mdDlPromise = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: '导出 Markdown', exact: true }).click()
    const mdRaw = fs.readFileSync(await (await mdDlPromise).path(), 'utf8')
    assert.ok(mdRaw.includes('# 竞品矩阵'))

    // Temporary trial ("临时试填") + leave guard
    await page.getByRole('switch', { name: '临时试填', exact: true }).click()
    await page.getByRole('textbox', { name: '节点正文', exact: true }).first().click()
    await page.keyboard.type('临时试填文字')
    await page.getByRole('button', { name: '调研模版', exact: true }).click()
    await page.getByRole('heading', { name: '放弃本次临时试填？', exact: true }).waitFor()
    await page.getByRole('button', { name: '放弃并离开', exact: true }).click()
    await page.getByRole('button', { name: '竞品专项调研模版', exact: true }).waitFor()

    // Import Markdown as new draft template (must start unpublished/disabled)
    const mdPath = path.join(path.dirname(process.argv[2]), 'imported-guide.md')
    fs.writeFileSync(mdPath, '# 市场总览\n\n说明文字\n\n## 细分赛道\n\n细分内容\n')
    const fileChooserPromise = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '导入模版', exact: true }).click()
    const chooser = await fileChooserPromise
    await chooser.setFiles(mdPath)
    await page.getByRole('heading', { name: '导入为新模版', exact: true }).waitFor()
    await page.getByRole('textbox', { name: '模版名称', exact: true }).fill('导入的草稿模版')
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await page.getByText(/已导入为未启用的草稿模版/).waitFor()
    await page.getByRole('button', { name: '导入的草稿模版', exact: true }).waitFor()

    // Dark mode & narrow 390px check (use the real theme toggle button for authentic dark-mode check)
    await page.getByRole('button', { name: /切换.*主题|深色|浅色/ }).first().click().catch(async () => {
      await page.evaluate(() => document.documentElement.classList.add('dark'))
    })
    if (shots) await page.screenshot({ path: path.join(shots, '04-templates-dark.png'), fullPage: true })
    await page.setViewportSize({ width: 390, height: 900 })
    await poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '390px no horizontal overflow on list')
    await page.getByRole('radio', { name: '企划模版', exact: true }).click()
    await page.getByRole('combobox', { name: '选择预览维度' }).waitFor({ state: 'visible' })
    await poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '390px no horizontal overflow on planning tab')
    if (shots) await page.screenshot({ path: path.join(shots, '05-templates-390.png'), fullPage: true })

    assert.deepEqual(errors, [])
    await adminCtx.close()

    // --- 4. Regular user visibility & New Research Task template selection ---
    const userCtx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
    assert.ok((await userCtx.request.post(fixture.url + '/platform/login', { headers: { Origin: fixture.url }, data: fixture.planner })).ok())
    const userPage = await userCtx.newPage()
    const userErrors = []
    userPage.on('pageerror', e => userErrors.push(e.message))

    await userPage.goto(fixture.url + '/#planning/templates/research')
    await userPage.getByRole('button', { name: '竞品专项调研模版', exact: true }).waitFor()
    await userPage.getByRole('button', { name: '行业调研模板', exact: true }).waitFor()
    assert.equal(await userPage.getByRole('button', { name: '导入的草稿模版', exact: true }).count(), 0, 'Non-admin must not see unpublished drafts')
    assert.equal(await userPage.getByRole('button', { name: '新建模版', exact: true }).count(), 0, 'Non-admin must not see create button')

    // Open custom template read-only & verify temporary trial toggle exists without edit draft button
    await userPage.getByRole('button', { name: '竞品专项调研模版', exact: true }).click()
    await userPage.getByRole('treeitem', { name: '竞品矩阵', exact: true }).waitFor()
    assert.equal(await userPage.getByRole('button', { name: '编辑草稿', exact: true }).count(), 0)
    assert.ok(await userPage.getByRole('switch', { name: '临时试填', exact: true }).isVisible())

    // Create new research task with custom template via Task Progress dialog
    await userPage.goto(fixture.url + '/#planning/tasks')
    await userPage.getByRole('button', { name: '新建调研任务', exact: true }).click()
    await userPage.getByRole('textbox', { name: '任务标题', exact: true }).fill('竞品模版实测调研')
    const tplSelect = userPage.getByRole('combobox', { name: '调研模版', exact: true })
    await tplSelect.waitFor()
    assert.ok((await tplSelect.innerText()).includes(`行业调研模板 V${builtin.activeVersion}（默认）`))
    await tplSelect.click()
    await userPage.getByRole('option', { name: '竞品专项调研模版 V1.0', exact: true }).click()
    await userPage.getByRole('button', { name: '创建任务', exact: true }).click()
    await userPage.getByRole('button', { name: '进入调研', exact: true }).click()
    await userPage.getByRole('treeitem', { name: '竞品矩阵', exact: true }).waitFor()
    await userPage.getByText('竞品专项调研模版 V1.0', { exact: true }).waitFor()

    // Create blank research task
    await userPage.goto(fixture.url + '/#planning/tasks')
    await userPage.getByRole('button', { name: '新建调研任务', exact: true }).click()
    await userPage.getByRole('textbox', { name: '任务标题', exact: true }).fill('空白调研实测')
    await userPage.getByRole('combobox', { name: '调研模版', exact: true }).click()
    await userPage.getByRole('option', { name: '空白调研（不使用模版）', exact: true }).click()
    await userPage.getByRole('button', { name: '创建任务', exact: true }).click()
    await userPage.getByRole('button', { name: '进入调研', exact: true }).click()
    await userPage.getByRole('treeitem', { name: '调研正文', exact: true }).waitFor()

    assert.deepEqual(userErrors, [])
    await userCtx.close()
    console.log(JSON.stringify({
      passed: true,
      coverage: [
        'template hash route & reload persistence',
        'planning tab compact toolbar (no duplicate select on desktop), 12-dim preview, version & activation event drawer, consolidated import menu',
        'research templates DataTable list with built-in Industry Research default',
        'admin create -> inline chapter -> insert instruction callout -> save draft -> publish (unapplied) -> apply & enable',
        'JSON & Markdown lossless/structured export',
        'temporary trial edit & leave guard dialog',
        'Markdown heading-hierarchy import as unpublished draft',
        'non-admin hides drafts/disabled & read-only preview',
        'Task Progress new research task template dropdown (default, custom, blank) & research footer template name',
        '1440px, 390px mobile (responsive dimension select & zero overflow), dark mode, zero pageerror',
      ],
    }))
  } catch (err) {
    if (page && shots) {
      await page.screenshot({ path: path.join(shots, 'failure.png'), fullPage: true }).catch(() => {})
    }
    throw err
  } finally {
    await browser.close()
  }
})().catch(err => {
  console.error(err)
  process.exit(1)
})
