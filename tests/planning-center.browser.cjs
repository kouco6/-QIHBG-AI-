// Disposable fixture only: verifies independent Planning Center (企划中心) alongside retained legacy Projects (企划项目).
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')

;(async () => {
  const fixture = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
  assert.ok(fixture.data.includes('v2-independent-'), 'Must run against disposable temp data dir')
  const shots = process.argv[3]
  if (shots) fs.mkdirSync(shots, { recursive: true })

  // Generate a small valid synthetic .pptx in the disposable temp dir for upload tests
  const samplePptx = path.join(fixture.data, 'sample-pack.pptx')
  execFileSync('python3.12', [
    '-c',
    `import sys; sys.path.insert(0, 'tests'); from test_planning_center import make_synthetic_pptx; open(${JSON.stringify(samplePptx)}, 'wb').write(make_synthetic_pptx('C00000', 'EBA64B', '合成真页母版', '合成真页正文'))`,
  ])

  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  })
  let ctx
  const errors = []
  try {
    ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce', acceptDownloads: true })
    assert.ok((await ctx.request.post(fixture.url + '/platform/login', { headers: { Origin: fixture.url }, data: fixture.admin })).ok())
    const page = await ctx.newPage()
    page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message))
    page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()) })

    await page.goto(fixture.url + '/')
    // 1. Both legacy '企划项目' and new '企划中心' exist in sidebar
    const legacyBtn = page.getByRole('button', { name: '企划项目', exact: true }).first()
    const centerBtn = page.getByRole('button', { name: '企划中心', exact: true }).first()
    await legacyBtn.waitFor()
    await centerBtn.waitFor()

    // Confirm legacy '企划项目' still opens cleanly
    await legacyBtn.click()
    await page.getByRole('heading', { name: '企划项目', exact: true }).waitFor()

    // 2. Open new '企划中心'
    await centerBtn.click()
    await page.getByRole('heading', { name: '企划中心', exact: true }).waitFor()
    assert.ok(page.url().includes('#planning/center'))
    if (shots) await page.screenshot({ path: path.join(shots, '01-center-list-1440.png'), fullPage: true })

    // 3. Switch to '母版与版式库' -> '配色主题', upload synthetic .pptx to extract & activate color theme
    await page.getByRole('tab', { name: /母版与版式库/ }).click()
    await page.getByRole('tab', { name: /配色主题/ }).click()
    await page.locator('input[type="file"][accept=".pptx"]').setInputFiles(samplePptx)
    const saveThemeBtn = page.getByRole('button', { name: '保存并启用主题' })
    await saveThemeBtn.waitFor({ timeout: 10000 })
    await page.waitForTimeout(200)
    if (shots) await page.screenshot({ path: path.join(shots, '02-theme-configure-modal-1440.png'), fullPage: false })
    await saveThemeBtn.click()
    await saveThemeBtn.waitFor({ state: 'hidden', timeout: 10000 })
    if (shots) await page.screenshot({ path: path.join(shots, '03-themes-library-1440.png'), fullPage: false })

    // 3b. Switch to '内容版式' minimalist gallery, upload .pptx -> auto 1:1 elastic compile -> editor (NO top format bar; structure + 6-chapter tree binder only) -> activate
    await page.getByRole('tab', { name: /内容版式/ }).click()
    await page.locator('input[type="file"][accept*=".pptx"]').setInputFiles(samplePptx)
    const editorDlg = page.getByRole('dialog', { name: '弹性版式画布编辑器' })
    await editorDlg.waitFor({ timeout: 10000 })
    assert.equal(await editorDlg.getByRole('toolbar', { name: '顶部格式工具栏' }).count(), 0, 'Layout editor must not show top format bar')
    await editorDlg.getByRole('button', { name: /绑定页面/ }).click()
    await editorDlg.getByLabel('绑定适用企划页面目录树').waitFor({ timeout: 5000 })
    await page.waitForTimeout(200)
    if (shots) await page.screenshot({ path: path.join(shots, '03a-layout-editor-tree-1440.png'), fullPage: false })
    await editorDlg.getByRole('button', { name: '保存并启用' }).click()
    await editorDlg.waitFor({ state: 'hidden', timeout: 10000 })
    if (shots) await page.screenshot({ path: path.join(shots, '03b-layouts-gallery-1440.png'), fullPage: false })

    // 3c. Verify '按企划页管理' dual-pane view in Layout Library
    await page.getByRole('tab', { name: /按企划页管理/ }).click()
    await page.getByLabel('按企划页管理版式').waitFor({ timeout: 5000 })
    await page.getByRole('button', { name: '导入到本页' }).waitFor({ timeout: 5000 })
    await page.getByRole('button', { name: '新建到本页' }).waitFor({ timeout: 5000 })
    await page.getByRole('button', { name: '为本页添加版式' }).waitFor({ timeout: 5000 })
    await page.getByRole('tab', { name: '按版式浏览' }).click()

    // 4. Create a new System V4 project
    await page.getByRole('button', { name: '新建企划' }).click()
    await page.getByPlaceholder('例如：新一代智慧无纸化会议系统企划').fill('E2E智慧会议企划')
    await page.getByRole('button', { name: '创建并进入工作台' }).click()
    await page.getByRole('heading', { name: 'E2E智慧会议企划' }).waitFor({ timeout: 10000 })

    // 5. Confirm zero escaped rich-editor toolbars and clean cover form on initial entry
    assert.equal(await page.locator('[aria-label="Editor toolbar"]').count(), 0, 'Rich editor toolbar must not escape into topbar')
    if (shots) await page.screenshot({ path: path.join(shots, '04b-studio-cover-clean-1440.png'), fullPage: false })

    // 5b. Test Theme Color Popover live switch in Studio topbar
    await page.getByRole('button', { name: '选择整体 PPT 风格主题色' }).click()
    await page.getByRole('dialog', { name: '整体 PPT 风格主题色板' }).waitFor()
    await page.locator('.pc-theme-card', { hasText: 'sample-pack' }).first().click()
    await page.getByRole('button', { name: '完成' }).click()

    // 6. Click '项目概述' (auto-bound elastic page!), verify vertically centered stage + single-row floating toolbar + focused inspector + fullscreen edit!
    await page.locator('.pc-t-leaf', { hasText: /^项目概述$/ }).first().click()
    await page.waitForTimeout(300)
    const centerMetrics = await page.evaluate(() => {
      const vp = document.querySelector('.pc-stage-viewport').getBoundingClientRect()
      const sl = document.querySelector('.pc-stage-slide-wrap').getBoundingClientRect()
      return { vpMidY: (vp.top + vp.bottom) / 2, slMidY: (sl.top + sl.bottom) / 2, slTop: sl.top - vp.top }
    })
    assert.ok(Math.abs(centerMetrics.vpMidY - centerMetrics.slMidY) < 75, `Slide should be vertically centered, got ${JSON.stringify(centerMetrics)}`)

    await page.locator('[data-sel-key]').first().click()
    const fmtBar = page.getByRole('toolbar', { name: '悬浮格式工具条' })
    await fmtBar.waitFor({ timeout: 5000 })
    assert.equal(await fmtBar.getByText('同步同组').count(), 0, 'Floating toolbar must not show confusing 同步同组')
    assert.equal(await fmtBar.getByText('换图标').count(), 0, 'Icon picker must live in right sidebar, not floating bar')
    await fmtBar.getByRole('button', { name: '画框填充颜色' }).click()
    await fmtBar.getByRole('button', { name: '浅渐' }).click()
    await fmtBar.getByRole('button', { name: '文字颜色' }).click()
    await fmtBar.getByRole('button', { name: '商务蓝' }).click()
    const lhInput = fmtBar.getByLabel('行高数值')
    await lhInput.fill('1.72')
    await lhInput.press('Enter')
    // Focused inspector shows focused bar + 查看整页 button
    await page.getByRole('button', { name: '查看整页' }).waitFor({ timeout: 3000 })
    await page.getByRole('button', { name: '查看整页' }).click()
    const headlineArea = page.locator('aside[aria-label="页面内容与版面面板"] textarea').first()
    await headlineArea.waitFor()
    await headlineArea.fill('E2E 验证 1:1 弹性综述文案')
    await page.locator('.pc-stage-slide-wrap').getByText('E2E 验证 1:1 弹性综述文案').waitFor({ timeout: 5000 })
    await page.waitForTimeout(850)
    await page.getByText(/已保存/).first().waitFor({ timeout: 8000 })
    if (shots) await page.screenshot({ path: path.join(shots, '04-studio-formatbar-1440.png'), fullPage: false })

    // 6a. Test Full-Screen Editing toggle
    await page.getByRole('button', { name: '全屏编辑' }).first().click()
    await page.waitForTimeout(250)
    const isFs = await page.locator('.pc-studio.is-fullscreen').count()
    assert.equal(isFs, 1, 'Fullscreen edit class must activate')
    await page.getByRole('button', { name: '退出全屏' }).first().click()
    await page.waitForTimeout(200)

    // 6b. Switch right panel to '版面' tab -> verify per-layout independent draft archival + undo + studio default pin + personalized SVG!
    await page.getByRole('tab', { name: '版面' }).click()
    await page.getByText('已填内容').first().waitFor({ timeout: 5000 })
    await page.getByText('左要点 + 右矢量图位').first().click()
    await page.waitForTimeout(400)
    await page.getByRole('button', { name: '撤回切换' }).waitFor({ timeout: 5000 })
    if (shots) await page.screenshot({ path: path.join(shots, '04a-studio-layout-tab-1440.png'), fullPage: false })

    // Verify studio '设为本页默认' button on right '版面' tab
    await page.getByRole('button', { name: '设为本页默认' }).first().click()
    await page.getByText('默认首推').first().waitFor({ timeout: 5000 })

    // Switch to '内容' tab -> verify '其他版式存档 (1)' preserves previous layout's text & personalized SVG upload works
    await page.getByRole('tab', { name: '内容' }).click()
    const archiveRegion = page.getByRole('region', { name: '其他版式存档' })
    await archiveRegion.waitFor({ timeout: 5000 })
    await archiveRegion.getByRole('button', { name: /其他版式存档/ }).click()
    await archiveRegion.getByText('E2E 验证 1:1 弹性综述文案').waitFor({ timeout: 5000 })

    // Click icon on canvas -> verify right-side 42-icon library opens cleanly
    const anyIcon = page.locator('.pc-stage-slide-wrap [data-sel-key$=":icon"]').first()
    if (await anyIcon.count() > 0) {
      await anyIcon.click()
      const iconLib = page.getByRole('region', { name: '42 套企划矢量图标库' })
      await iconLib.waitFor({ timeout: 5000 })
      await iconLib.getByRole('button', { name: /选择图标：/ }).first().click()
      await page.getByRole('button', { name: '查看整页' }).click()
    }

    await page.getByText('本页专属矢量图（个性化）').waitFor({ timeout: 5000 })
    const svgPath = path.join(path.dirname(samplePptx), 'custom-arch.svg')
    fs.writeFileSync(svgPath, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220"><rect x="20" y="20" width="280" height="180" rx="18" fill="{{accent1}}" opacity="0.16"/><circle cx="160" cy="110" r="54" fill="{{accent1}}"/><circle cx="240" cy="60" r="18" fill="{{accent2}}"/><text x="160" y="116" text-anchor="middle" fill="#FFFFFF" font-size="16" font-weight="700">专属拓扑</text></svg>')
    await page.locator('input[type="file"][accept*=".svg"]').setInputFiles(svgPath)
    await page.getByText(/已上传：custom-arch\.svg/).waitFor({ timeout: 8000 })
    await page.waitForTimeout(400)
    if (shots) await page.screenshot({ path: path.join(shots, '04c-studio-custom-svg-1440.png'), fullPage: false })

    // Switch back to original layout via '切回此版式' -> verify 100% lossless restoration of original layout text & SVG archived!
    await archiveRegion.getByRole('button', { name: '切回此版式' }).first().click()
    await page.waitForTimeout(400)
    assert.equal(await page.locator('aside[aria-label="页面内容与版面面板"] textarea').first().inputValue(), 'E2E 验证 1:1 弹性综述文案')
    await archiveRegion.getByRole('button', { name: /其他版式存档/ }).click()
    await archiveRegion.getByText('custom-arch.svg').waitFor({ timeout: 5000 })

    // 7. Test floating dock Prev/Next & Filmstrip toggle
    await page.getByRole('button', { name: '下一页' }).click()
    await page.getByRole('button', { name: '上一页' }).click()
    await page.getByRole('button', { name: '缩略图' }).click()
    await page.getByLabel('全稿缩略图胶片条').waitFor()
    await page.getByRole('button', { name: '缩略图' }).click()

    // 8. Reload and confirm persistence
    await page.reload()
    await page.getByRole('heading', { name: 'E2E智慧会议企划' }).waitFor({ timeout: 10000 })
    await page.locator('.pc-t-leaf', { hasText: /^项目概述$/ }).first().click()
    await page.waitForTimeout(300)
    assert.equal(await page.locator('aside[aria-label="页面内容与版面面板"] textarea').first().inputValue(), 'E2E 验证 1:1 弹性综述文案')

    // 9. Export native .pptx and verify real download bytes start with PK zip header
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: '导出原生 .pptx' }).click(),
    ])
    const dlPath = await download.path()
    const dlBuf = fs.readFileSync(dlPath)
    assert.equal(dlBuf[0], 0x50)
    assert.equal(dlBuf[1], 0x4b)

    // 10. Open exports modal & upload WPS final .pptx
    await page.getByRole('button', { name: /导出与 WPS 终版/ }).click()
    await page.getByText('系统生成').first().waitFor()
    await page.locator('input[type="file"][accept=".pptx"]').last().setInputFiles(samplePptx)
    await page.getByText('WPS 精调终版').first().waitFor({ timeout: 10000 })
    if (shots) await page.screenshot({ path: path.join(shots, '05-exports-and-wps-final-1440.png'), fullPage: false })

    // 11. Check no horizontal overflow on desktop & narrow mobile viewport
    await page.keyboard.press('Escape')
    const overflowDesktop = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2)
    assert.equal(overflowDesktop, false, 'Desktop should have no horizontal overflow')

    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(250)
    const overflowMobile = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2)
    assert.equal(overflowMobile, false, 'Mobile 390px should have no horizontal overflow')

    assert.deepEqual(errors, [], 'Unexpected browser pageerrors: ' + errors.join('; '))
    console.log(JSON.stringify({ ok: true, downloadedBytes: dlBuf.length, errors: 0 }))
  } catch (err) {
    if (shots && ctx.pages()[0]) {
      await ctx.pages()[0].screenshot({ path: path.join(shots, 'error-state.png'), fullPage: true }).catch(() => {})
      console.error('URL:', ctx.pages()[0].url(), 'PAGE_ERRORS:', errors)
    }
    throw err
  } finally {
    await browser.close()
  }
})().catch(err => {
  console.error(err)
  process.exit(1)
})
