// Disposable fixture only: verifies Batch 1 Dual-Mode V4.0 Studio (内容填写 ⇄ 排版画布),
// dynamic fields + lossless format switching, WPS 3-module P42 table -> P40 sync, GPT JSON backfill,
// 1-click Auto-Layout + eligible-only switcher, and native .pptx export.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')

;(async () => {
  const fixture = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
  assert.ok(fixture.data.includes('v2-independent-'), 'Must run against disposable temp data dir')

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
    await page.getByRole('button', { name: '企划中心', exact: true }).first().click()
    await page.getByRole('heading', { name: '企划中心', exact: true }).waitFor()

    // 1. Create a new System V4.0 project and confirm 52-section catalog (35 enabled, incl. 6 chapter dividers)
    await page.getByRole('button', { name: '新建企划' }).click()
    await page.getByPlaceholder('例如：新一代智慧无纸化会议系统企划').fill('V4双模式验收企划')
    await page.getByRole('button', { name: '创建并进入工作台' }).click()
    await page.getByRole('heading', { name: 'V4双模式验收企划' }).waitFor({ timeout: 10000 })
    const dirCountText = await page.locator('.pc-tree-head').innerText()
    assert.ok(dirCountText.includes('35/52'), `Expected 35/52 sections, got: ${dirCountText}`)
    await page.locator('.pc-t-leaf', { hasText: '过渡页 — 01 项目概述' }).first().click()
    await page.waitForTimeout(150)
    const divStageText = await page.locator('.pc-stage-slide-wrap').innerText()
    assert.ok(divStageText.includes('PART 01'), `Expected PART 01 divider preview, got: ${divStageText}`)

    // 2. Open '项目概述' (empty page) -> switch from 排版画布 to 内容填写 -> verify canvas layout schema sync + reset to V4.0 defaults!
    await page.locator('.pc-t-leaf', { hasText: /^项目概述$/ }).first().click()
    await page.getByRole('button', { name: '内容填写' }).click()
    const paper = page.getByLabel('V4.0 内容填写白纸区')
    await paper.waitFor({ timeout: 5000 })
    const syncedBannerText = await paper.innerText()
    assert.ok(syncedBannerText.includes('已按当前画布版式'), 'Empty page switching from canvas must sync layout schema')
    assert.ok(syncedBannerText.includes('恢复版式原文') && syncedBannerText.includes('清空重填') && syncedBannerText.includes('切回 V4.0 默认字段'), 'Must show restore, clear & V4 reset buttons')
    const firstBoxVal = await paper.locator('textarea').first().inputValue()
    assert.ok(firstBoxVal.trim().length > 0, `Layout text must be directly visible in Content mode textarea, got empty string`)

    // Verify GPT modal reflects canvas-synced keys first
    await paper.getByRole('button', { name: 'GPT 填内容' }).click()
    let gptDlg = page.getByRole('dialog')
    await gptDlg.waitFor({ timeout: 5000 })
    const syncedPromptPre = await gptDlg.locator('pre').innerText()
    assert.ok(syncedPromptPre.includes('headline') && syncedPromptPre.includes('items'), 'GPT prompt must follow canvas-synced keys')
    await gptDlg.getByRole('button', { name: '取消' }).click()
    await gptDlg.waitFor({ state: 'hidden', timeout: 5000 })

    // Switch back to V4.0 defaults & test GPT backfill
    await paper.getByRole('button', { name: '切回 V4.0 默认字段' }).click()
    await page.waitForTimeout(150)

    // 3. Test GPT 填内容 modal: dynamic prompt & JSON backfill
    await paper.getByRole('button', { name: 'GPT 填内容' }).click()
    gptDlg = page.getByRole('dialog')
    await gptDlg.waitFor({ timeout: 5000 })
    const promptPre = await gptDlg.locator('pre').innerText()
    assert.ok(promptPre.includes('source') && promptPre.includes('composition_highlights'), 'GPT prompt must lock live schema keys')
    await gptDlg.locator('textarea').nth(1).fill(JSON.stringify({
      source: '针对高校与政企无纸化会议国产化替代刚需，打造全栈自主可控的高并发协同平台。',
      composition_highlights: [
        { title: '全栈信创底座', metric: '100% 国产', desc: '完整适配麒麟、统信与主流国产芯片，满足高密级审计合规。' },
        { title: '毫秒级同屏互动', metric: '<80ms', desc: '支持 2000+ 终端弱网稳定并发与电子表决即时汇总。' },
        { title: '全链路零泄密', metric: '三员分立', desc: '动态水印、阅后即焚与会后涉密材料一键回收闭环。' },
      ],
      scenarios: ['党政常委会', '高校智慧教室', '国央企决策会'],
    }))
    await gptDlg.getByRole('button', { name: '填入本页字段' }).click()
    await gptDlg.waitFor({ state: 'hidden', timeout: 5000 })

    // 4. Test lossless format switch on '系统组成与核心亮点' (要点列表 -> 自由段落 -> 要点列表)
    const fmtSelect = paper.getByLabel('切换「系统组成与核心亮点」格式')
    await fmtSelect.selectOption('paragraph')
    await page.waitForTimeout(150)
    const paraText = await paper.locator('textarea').nth(1).inputValue()
    assert.ok(paraText.includes('全栈信创底座') && paraText.includes('毫秒级同屏互动'), 'Lossless switch to paragraph must retain content')
    await fmtSelect.selectOption('points')
    await page.waitForTimeout(150)

    // 5. Click '一键排版' -> switches to '排版画布' + activates eligible-only filter + renders synced text
    await paper.getByRole('button', { name: '一键排版' }).click()
    await page.locator('.pc-stage-slide-wrap').waitFor({ timeout: 8000 })
    await page.waitForTimeout(300)
    const stageText = await page.locator('.pc-stage-slide-wrap').innerText()
    assert.ok(stageText.includes('全栈信创底座'), `Stage should display synced GPT content, got: ${stageText.slice(0, 200)}`)
    const eligibleTab = page.locator('.pc-f-pill.is-active')
    assert.ok((await eligibleTab.innerText()).includes('匹配内容'), 'Right panel should focus eligible-only filter after 一键排版')

    // 5b. Switch to a structurally different layout (with photo slot!) -> verify Compare & Migration Modal (Cancel + Confirm Replace!)
    await page.locator('.pc-f-pill', { hasText: /本页可用/ }).click()
    await page.waitForTimeout(200)
    const photoLayoutCard = page.locator('.pc-inspector-col .group.relative.cursor-pointer', { hasText: '三阶段流程' }).first()
    await photoLayoutCard.click()
    const cmpDlg = page.getByRole('dialog', { name: '新旧版式内容对比与迁移' })
    await cmpDlg.waitFor({ timeout: 5000 })
    const cmpTxt = await cmpDlg.innerText()
    assert.ok(cmpTxt.includes('新版式新增配图位'), `Expected photo diff badge in compare modal, got: ${cmpTxt.slice(0, 200)}`)
    // Test Cancel keeps original layout
    await cmpDlg.getByRole('button', { name: '取消（保持原版式）' }).click()
    await cmpDlg.waitFor({ state: 'hidden', timeout: 5000 })
    // Open again and Confirm Replace Layout
    await photoLayoutCard.click()
    await cmpDlg.waitFor({ timeout: 5000 })
    await cmpDlg.getByRole('button', { name: '确认替换版式' }).click()
    await cmpDlg.waitFor({ state: 'hidden', timeout: 5000 })
    await page.waitForTimeout(300)
    const migratedStageText = await page.locator('.pc-stage-slide-wrap').innerText()
    assert.ok(migratedStageText.includes('全栈信创底座'), 'Migrated content must render on new layout after confirm replace')

    // 6. Switch to '人力周期评估' (P42) in 内容填写 mode: verify 3 modules, NO 主导 column, double-click edit, live 2000/day sum & sync to P40!
    await page.locator('.pc-t-leaf', { hasText: /^人力周期评估$/ }).first().click()
    await page.getByRole('button', { name: '内容填写' }).click()
    await paper.waitFor({ timeout: 5000 })
    const mpPaperText = await paper.innerText()
    assert.ok(mpPaperText.includes('项目阶段（企划）') && mpPaperText.includes('项目阶段（开发）') && mpPaperText.includes('项目阶段（收尾）'), 'P42 must render 3 separate stage modules')
    const tableHeadersText = await paper.locator('thead').allInnerTexts()
    assert.ok(!tableHeadersText.join(' ').includes('主导'), 'P42 tables must NOT contain 主导 column')

    // Double-click cell in first module (企划 row 0, col 4 = 人员投入人天) and enter 10
    const firstTable = paper.locator('table').first()
    const daysCell = firstTable.locator('tbody tr').first().locator('td').nth(5)
    await daysCell.dblclick()
    const activeInput = firstTable.locator('tbody input')
    await activeInput.fill('10')
    await activeInput.press('Enter')
    await page.waitForTimeout(200)
    // Total days = 10 (plan) + 7 (试产) = 17 人天 => 3.40 万元
    const updatedMpText = await paper.innerText()
    assert.ok(updatedMpText.includes('17 人天') && updatedMpText.includes('3.40 万元'), `Expected live 17 人天 / 3.40 万元, got summary in: ${updatedMpText.slice(-300)}`)

    // Sync P42 -> P40
    await paper.getByRole('button', { name: /同步到研发总成本/ }).click()
    await page.waitForTimeout(400)
    await page.locator('.pc-t-leaf', { hasText: /^研发总成本$/ }).first().click()
    await page.waitForTimeout(300)
    const costText = await paper.innerText()
    assert.ok(costText.includes('3.40 万元') && costText.includes('17 人天'), 'P40 cost page must reflect synced P42 manpower totals')

    // 6b. Cover smart-box-v4 bidirectional sync (Canvas direct edit -> Content form -> Edit + Delete/Restore field -> Canvas!)
    const coverCreated = await page.evaluate(async () => {
      const resp = await fetch('/platform/v2/planning-center/layouts/create-smart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          name: '试转封面 · 双向同步测试',
          scope: 'personal',
          alsoActivate: true,
          layoutType: 'cover-sync-test',
          recommendedSections: ['cover'],
          smartSpec: {
            engine: 'smart-box-v4',
            preset: 'custom',
            fullBleed: true,
            root: {
              id: 'p03_root',
              type: 'frame',
              direction: 'v',
              gapCqw: 1.5,
              paddingCqw: 4,
              children: [
                { id: 'p03_corp', type: 'text', label: '企业名称', text: '广东保伦电子股份有限公司', pt: 14 },
                { id: 'p03_title', type: 'text', label: '封面主标题', text: '24路数字调音台企划', pt: 36, bold: true },
                { id: 'p03_en', type: 'text', label: '英文产品全称', text: '24-Channel Mixing Console', pt: 14 },
                {
                  id: 'p03_depts',
                  type: 'frame',
                  direction: 'h',
                  gapCqw: 2,
                  children: [
                    { id: 'p03_d1', type: 'text', label: '部门一', text: '研发产品企划部', pt: 14 },
                    { id: 'p03_d2', type: 'text', label: '部门二', text: '专业音频BG', pt: 14 },
                  ],
                },
              ],
            },
          },
        }),
      })
      return { ok: resp.ok, status: resp.status, body: await resp.json() }
    })
    assert.ok(coverCreated.ok, `Create cover layout failed: ${JSON.stringify(coverCreated)}`)
    await page.reload({ waitUntil: 'networkidle' })
    await page.locator('.pc-studio').waitFor({ timeout: 10000 })
    await page.locator('.pc-t-leaf', { hasText: /^封面页$/ }).first().click()
    await page.getByRole('button', { name: '排版画布' }).click()
    await page.getByRole('tab', { name: '版面' }).click()
    await page.waitForTimeout(300)
    // Select our custom cover layout in right panel
    await page.locator('.pc-inspector-col .group.relative.cursor-pointer', { hasText: '试转封面 · 双向同步测试' }).first().click()
    await page.waitForTimeout(350)
    const covStage = page.locator('.pc-stage-slide-wrap')
    assert.ok((await covStage.innerText()).includes('专业音频BG'), 'Cover canvas should initially show 部门二 (专业音频BG)')

    // Edit 部门一 directly on 16:9 canvas (double-click the inline text span)
    const d1Span = covStage.getByText('研发产品企划部', { exact: true }).first()
    await d1Span.dblclick()
    const inlineEditor = covStage.locator('[contenteditable="true"]').first()
    await inlineEditor.waitFor({ timeout: 5000 })
    await page.keyboard.press('Meta+A').catch(() => {})
    await inlineEditor.evaluate(el => {
      el.textContent = '音频企划中心'
    })
    await inlineEditor.blur()
    await page.waitForTimeout(300)

    // Switch Canvas -> Content mode: verify canvas edit ("音频企划中心") is synced into 部门一!
    await page.getByRole('button', { name: '内容填写' }).click()
    await paper.waitFor({ timeout: 5000 })
    const d1Textarea = paper.locator('textarea').nth(3) // corp(0), title(1), en(2), d1(3)
    const d1Val = await d1Textarea.inputValue()
    assert.equal(d1Val, '音频企划中心', `Expected 部门一 synced from canvas ('音频企划中心'), got '${d1Val}'`)

    // Edit 封面主标题 in Content mode AND delete 部门二!
    await paper.locator('textarea').nth(1).fill('新一代32路数字调音台企划')
    await paper.getByRole('button', { name: '删除字段：部门二' }).click()
    await page.waitForTimeout(200)
    assert.ok((await paper.innerText()).includes('已删字段'), 'Deleted field strip must appear after deleting 部门二')

    // Switch Content -> Canvas mode: verify title edit + canvas edit BOTH show AND 部门二 is HIDDEN!
    await page.getByRole('button', { name: '排版画布' }).click()
    await covStage.waitFor({ timeout: 5000 })
    await page.waitForTimeout(250)
    const covAfterText = await covStage.innerText()
    assert.ok(covAfterText.includes('新一代32路数字调音台企划'), `Expected edited title on cover canvas, got: ${covAfterText}`)
    assert.ok(covAfterText.includes('音频企划中心'), `Expected 部门一 edit preserved on cover canvas, got: ${covAfterText}`)
    assert.ok(!covAfterText.includes('专业音频BG'), `Expected deleted 部门二 hidden on cover canvas, still found in: ${covAfterText}`)

    // Restore 部门二 in Content mode -> verify it reappears on Canvas!
    await page.getByRole('button', { name: '内容填写' }).click()
    await paper.waitFor({ timeout: 5000 })
    await paper.getByRole('button', { name: /部门二/ }).click()
    await page.waitForTimeout(200)
    await page.getByRole('button', { name: '排版画布' }).click()
    await covStage.waitFor({ timeout: 5000 })
    await page.waitForTimeout(250)
    assert.ok((await covStage.innerText()).includes('专业音频BG'), 'Restored 部门二 must reappear on cover canvas')

    // 7. Export native .pptx and confirm valid non-empty download
    const dlPromise = page.waitForEvent('download', { timeout: 25000 })
    await page.getByRole('button', { name: /导出原生 \.pptx/ }).click()
    const dl = await dlPromise
    const dlPath = await dl.path()
    const sizeBytes = fs.statSync(dlPath).size
    assert.ok(sizeBytes > 15000, `Exported .pptx too small: ${sizeBytes}`)

    assert.equal(errors.length, 0, `Browser errors: ${errors.join('; ')}`)
    console.log(JSON.stringify({
      ok: true,
      dualModeVerified: true,
      gptBackfillVerified: true,
      wps3ModuleAndCostSyncVerified: true,
      exportedBytes: sizeBytes,
      errors: errors.length,
    }))
  } finally {
    if (ctx) await ctx.close()
    await browser.close()
  }
})().catch(err => {
  console.error(err)
  process.exit(1)
})
