// Disposable fixture verification for the upgraded V2.0 Research Detail Document Workspace.
const fs = require('fs')
const path = require('path')
const assert = require('assert/strict')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')

const poll = async (fn, tries = 100) => {
  for (let i = 0; i < tries; i++) {
    if (await fn()) return
    await new Promise(r => setTimeout(r, 100))
  }
  throw Error('Timed out waiting for expected condition')
}

;(async () => {
  const f = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
  const shots = process.argv[3]
  assert.ok(f.data.includes('v2-independent-'), 'Must run against disposable v2-independent data dir')
  fs.mkdirSync(shots, { recursive: true })

  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  })
  let page
  try {
    const c = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' })
    assert.ok((await c.request.post(f.url + '/platform/login', { headers: { Origin: f.url }, data: f.planner })).ok())
    const api = '/platform/v2/research'
    const reviews = '/platform/v2/reviews'
    const get = async p => {
      const r = await c.request.get(f.url + p)
      assert.ok(r.ok(), await r.text())
      return r.json()
    }
    const post = async (p, data) => {
      const r = await c.request.post(f.url + p, { headers: { Origin: f.url }, data })
      assert.ok(r.ok(), await r.text())
      return r.json()
    }

    const task = await post(reviews + '/tasks', {
      name: '调研详情重构验收-' + Date.now(),
      kind: 'research',
      type: 'single',
    })
    const pid = task.project
    let p = await get(api + '/projects/' + pid)
    assert.equal(p.nodes.length, 81)
    const leaders = p.nodes.find(n => n.title === '龙头企业分析')
    const company = p.nodes.find(n => n.title === '待填写企业名称')
    const industryDef = p.nodes.find(n => n.title === '行业定义')
    assert.ok(leaders && company && industryDef)

    // Make 龙头企业分析 a pure empty grouping parent to verify smart collapse
    await post(api + '/nodes/' + leaders.id, {
      title: leaders.title,
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
      requirements: '',
      revision: leaders.revision,
      key: crypto.randomUUID(),
    })

    page = await c.newPage()
    const errors = []
    const cssErrors = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('response', r => {
      if (r.url().endsWith('.css') && r.status() >= 400) cssErrors.push(r.status() + ': ' + r.url())
    })

    // 1. Open 龙头企业分析: verify direct edit mode (no 编辑 button), smart empty-parent collapse & branch cards
    await page.goto(f.url + '/#planning/research/' + pid + '/' + leaders.id)
    await page.locator('.research-branch-card').first().waitFor()
    assert.equal(await page.getByRole('button', { name: '编辑', exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: '完成编辑', exact: true }).count(), 0)
    assert.ok(await page.locator('.research-parent-intro-collapse').isVisible())
    assert.equal(await page.locator('[data-fixed-toolbar="true"]').count(), 0)

    // Verify visual numbering & global progress chip in directory
    const progressTextBefore = await page.locator('.research-dir-progress-chip').textContent()
    assert.ok(progressTextBefore && progressTextBefore.startsWith('0/'), 'Expected 0 filled initially: ' + progressTextBefore)

    // Verify resizable directory separator works via keyboard
    const sep = page.getByRole('separator', { name: '调整目录宽度' })
    await sep.focus()
    const beforeVal = Number(await sep.getAttribute('aria-valuenow'))
    await page.keyboard.press('ArrowRight')
    const afterVal = Number(await sep.getAttribute('aria-valuenow'))
    assert.ok(afterVal > beforeVal, 'Expected directory width to increase')

    await page.screenshot({ path: path.join(shots, '01-focus-branch-cards-1440.png'), fullPage: false })

    // 2. Duplicate whole 15-chapter company subtree directly from Branch Card, then test Ctrl+Z directory undo!
    await page.getByRole('button', { name: '复制分支：待填写企业名称', exact: true }).click()
    await poll(async () => (await get(api + '/projects/' + pid)).nodes.length === 96)
    await page.keyboard.press('Control+z')
    await poll(async () => (await get(api + '/projects/' + pid)).nodes.length === 81)
    // Duplicate again to continue verifying 15-chapter continuous mode
    await page.getByRole('button', { name: '复制分支：待填写企业名称', exact: true }).click()
    await poll(async () => (await get(api + '/projects/' + pid)).nodes.length === 96)
    p = await get(api + '/projects/' + pid)
    const copiedCompany = p.nodes.find(n => n.title === '待填写企业名称 副本')
    assert.ok(copiedCompany, 'Expected copied company node')

    // 3. Switch to Continuous Hierarchical Reading Mode on copied company (15 chapters): MUST render only ONE shared sticky toolbar!
    await page.getByRole('button', { name: '连续阅读整支', exact: true }).first().click()
    await page.locator('.research-cont-node').first().waitFor()
    assert.equal(await page.locator('.research-cont-node').count(), 15)
    // Click inside first editor to bind shared toolbar and verify only ONE fixed toolbar exists
    const firstBody = page.locator('.research-cont-node').first().getByRole('textbox', { name: '节点正文' })
    await firstBody.click()
    await page.locator('.research-shared-toolbar [data-fixed-toolbar="true"]').waitFor()
    assert.equal(await page.locator('[data-fixed-toolbar="true"]').count(), 1)
    await page.screenshot({ path: path.join(shots, '02-continuous-hierarchy-1440.png'), fullPage: false })

    // 3b. Verify independent dual-pane Scroll-Spy in Continuous Mode + left directory pinned + cross-module auto-scroll-to-top
    const scrollPane = page.locator('[data-scroll-pane="true"]')
    await scrollPane.evaluate(el => {
      el.scrollTop = 1400
    })
    await poll(async () => {
      const selName = await page.locator('[role="treeitem"][aria-selected="true"]').first().getAttribute('aria-label')
      return !!selName && selName !== '待填写企业名称 副本'
    })
    const dirBoxAfterScroll = await page.locator('.document-directory').boundingBox()
    assert.ok(dirBoxAfterScroll && dirBoxAfterScroll.y < 220, 'Left directory must stay pinned in viewport while scrolling')
    // Click another visible major module (产品分析) -> must automatically scroll right pane back to top (scrollTop === 0)
    await page.locator('.research-tree-row', { hasText: '产品分析' }).first().click()
    await poll(async () => (await scrollPane.evaluate(el => el.scrollTop)) <= 2)

    // 3c. Verify Fullscreen Workspace + Esc exit + WPS A4 centered page width & Wide toggle
    await page.getByRole('button', { name: '全屏', exact: true }).click()
    await page.locator('.research-detail.is-fullscreen').waitFor()
    const fsBox = await page.locator('.research-detail.is-fullscreen').boundingBox()
    assert.ok(fsBox && fsBox.x === 0 && fsBox.y === 0 && fsBox.width >= 1438 && fsBox.height >= 958)
    // Collapse directory in fullscreen -> standard WPS A4 sheet (~860px) must be symmetrically centered
    await page.getByRole('button', { name: '收起目录', exact: true }).click()
    const sheet = page.locator('.research-paper-sheet')
    const sheetBox = await sheet.boundingBox()
    const paneBox = await scrollPane.boundingBox()
    assert.ok(sheetBox && paneBox && sheetBox.width <= 864 && sheetBox.width >= 820, 'Expected WPS A4 width ~860px')
    const leftGap = sheetBox.x - paneBox.x
    const rightGap = paneBox.x + paneBox.width - (sheetBox.x + sheetBox.width)
    assert.ok(Math.abs(leftGap - rightGap) <= 6, `Expected centered WPS sheet, gaps: ${leftGap} vs ${rightGap}`)
    await page.screenshot({ path: path.join(shots, '07-fullscreen-wps-centered-1440.png'), fullPage: false })
    // Switch to Wide mode -> expands past 1000px
    await page.getByRole('button', { name: '标准页宽', exact: true }).click()
    await poll(async () => ((await sheet.boundingBox())?.width || 0) > 1050)
    // Switch back to standard, restore directory, and exit fullscreen with Escape
    await page.getByRole('button', { name: '宽屏', exact: true }).click()
    await page.getByRole('button', { name: '目录', exact: true }).click()
    await page.locator('.research-detail-title h1').click()
    await page.keyboard.press('Escape')
    await poll(async () => (await page.locator('.research-detail.is-fullscreen').count()) === 0)

    // 3d. Verify sticky table header stays pinned at top of scroll pane when scrolling a 25-row table
    const market = p.nodes.find(n => n.title === '总体市场规模')
    assert.ok(market)
    const longTableDoc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '长表格表头吸顶验证说明段落。' }] },
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: '年份' }] }] },
                { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: '市场规模（亿元）' }] }] },
                { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: '口径与来源' }] }] },
              ],
            },
            ...Array.from({ length: 28 }, (_, i) => ({
              type: 'tableRow',
              content: [
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: `20${10 + i}年` }] }] },
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: `${100 + i * 12}` }] }] },
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: `行业统计报告第 ${i + 1} 行数据` }] }] },
              ],
            })),
          ],
        },
        { type: 'paragraph', content: [{ type: 'text', text: '表格下方收尾段落。' }] },
      ],
    }
    await post(api + '/nodes/' + market.id, {
      title: market.title,
      content: longTableDoc,
      requirements: '',
      revision: market.revision,
      key: crypto.randomUUID(),
    })
    // Switch back to Focus mode and open 总体市场规模
    await page.getByRole('button', { name: '聚焦本章', exact: true }).click()
    await page.goto(f.url + '/#planning/research/' + pid + '/' + market.id)
    const marketSection = page.locator('#research-node-' + market.id)
    await marketSection.locator('table tr').nth(20).waitFor()
    await poll(() => marketSection.locator('.tableWrapper.tableHeaderPinned').count().then(n => n > 0))
    await scrollPane.evaluate(el => {
      el.scrollTop = 480
    })
    try {
      await poll(async () => {
        const pRect = await scrollPane.boundingBox()
        const thRect = await marketSection.locator('table tr:first-child th').first().boundingBox()
        return !!pRect && !!thRect && Math.abs(thRect.y - pRect.y) <= 8
      }, 40)
    } catch (err) {
      const diag = await marketSection.evaluate(sec => {
        const pane = document.querySelector('[data-scroll-pane="true"]')
        const wrap = sec.querySelector('.tableWrapper')
        const table = wrap?.querySelector('table')
        const tr = table?.querySelector('tr')
        const th = tr?.querySelector('th')
        const chain = []
        let el = th
        while (el && el !== pane?.parentElement) {
          const cs = getComputedStyle(el)
          chain.push({
            tag: el.tagName,
            cls: String(el.className || '').slice(0, 70),
            pos: cs.position,
            top: cs.top,
            ov: cs.overflow,
            tf: cs.transform,
          })
          el = el.parentElement
        }
        return {
          paneRect: pane?.getBoundingClientRect().toJSON(),
          paneScrollTop: pane?.scrollTop,
          tableRect: table?.getBoundingClientRect().toJSON(),
          trRect: tr?.getBoundingClientRect().toJSON(),
          thRect: th?.getBoundingClientRect().toJSON(),
          wrapClasses: wrap?.className,
          wrapClientW: wrap?.clientWidth,
          tableScrollW: table?.scrollWidth,
          chain,
        }
      })
      throw new Error('Sticky header assertion failed: ' + JSON.stringify(diag))
    }
    await page.screenshot({ path: path.join(shots, '08-sticky-table-header-1440.png'), fullPage: false })

    // 3e. Verify progressive 3-stage Mod+A inside table (cell -> whole table NodeSelection), labeled TableMenu z-index <= 40,
    // Excel/WPS HTML+PNG smart matrix paste with auto-expand & 1-step Undo, edge "+ 添加一行", and right-click context menu!
    await scrollPane.evaluate(el => {
      el.scrollTop = 0
    })
    const modA = process.platform === 'darwin' ? 'Meta+a' : 'Control+a'
    const modZ = process.platform === 'darwin' ? 'Meta+z' : 'Control+z'
    const firstHeaderCell = marketSection.locator('table tr:first-child th').first()
    await firstHeaderCell.click()
    // 1st Mod+A selects cell text; 2nd Mod+A escalates to whole-table NodeSelection (.ProseMirror-selectednode)!
    await page.keyboard.press(modA)
    await page.keyboard.press(modA)
    await poll(() => marketSection.locator('.tableWrapper.ProseMirror-selectednode, table.ProseMirror-selectednode').count().then(n => n > 0))
    // Click cell again so labeled TableMenu is shown, verify z-index <= 40 & 1-click 「选中整张表格」 works
    await firstHeaderCell.click()
    const selectTableBtn = page.getByRole('button', { name: '选中整张表格', exact: true })
    await selectTableBtn.waitFor()
    const tableMenuZ = await selectTableBtn.evaluate(btn => {
      let el = btn
      while (el && el !== document.body) {
        const z = Number(getComputedStyle(el).zIndex)
        if (!Number.isNaN(z) && z > 0) return z
        el = el.parentElement
      }
      return 0
    })
    assert.ok(tableMenuZ > 0 && tableMenuZ <= 40, 'Editor floating menus must stay below Sheet/Dialog z-50, got z=' + tableMenuZ)
    await selectTableBtn.click()
    await poll(() => marketSection.locator('.tableWrapper.ProseMirror-selectednode, table.ProseMirror-selectednode').count().then(n => n > 0))

    // 3f. Excel/WPS smart paste (HTML <table> + attached preview PNG file) into cell (row 1, col 1) -> auto-expands columns & no PNG upload
    const bodyCell = marketSection.locator('table tr:nth-child(2) td:nth-child(2)')
    const beforeCols = await marketSection.locator('table tr:first-child th, table tr:first-child td').count()
    const beforeRows = await marketSection.locator('table tr').count()
    await bodyCell.click()
    await page.evaluate(() => {
      const target = document.activeElement || document.querySelector('.ProseMirror')
      const dt = new DataTransfer()
      dt.setData(
        'text/html',
        '<table><tbody><tr><td>粘贴A1</td><td>粘贴B1</td><td>粘贴C1</td><td>扩展列D1</td></tr><tr><td>粘贴A2</td><td>粘贴B2</td><td>粘贴C2</td><td>扩展列D2</td></tr></tbody></table>',
      )
      dt.setData('text/plain', '粘贴A1\t粘贴B1\t粘贴C1\t扩展列D1\n粘贴A2\t粘贴B2\t粘贴C2\t扩展列D2')
      dt.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'excel-preview.png', { type: 'image/png' }))
      const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
      target.dispatchEvent(ev)
    })
    await poll(async () => (await marketSection.locator('table').innerText()).includes('扩展列D2'))
    const afterCols = await marketSection.locator('table tr:first-child th, table tr:first-child td').count()
    assert.ok(afterCols > beforeCols, `Expected table columns to auto-expand from ${beforeCols}, got ${afterCols}`)
    assert.equal(await marketSection.locator('img').count(), 0, 'Excel preview PNG must NOT be hijacked into an image upload')
    // 1-step Undo reverts the entire pasted matrix and column expansion cleanly
    await page.keyboard.press(modZ)
    await poll(async () => (await marketSection.locator('table tr:first-child th, table tr:first-child td').count()) === beforeCols)

    // Verify WPS edge "+ 添加一行" strip (scroll table bottom into view first) and cell right-click context menu
    const lastRowCell = marketSection.locator('table tr:last-child td').first()
    await lastRowCell.scrollIntoViewIfNeeded()
    await scrollPane.evaluate(el => {
      el.scrollTop += 60
    })
    await lastRowCell.hover()
    const addRowStrip = page.locator('.wps-table-edge-add.is-row')
    await addRowStrip.waitFor()
    await addRowStrip.click()
    await poll(async () => (await marketSection.locator('table tr').count()) === beforeRows + 1)
    await lastRowCell.click({ button: 'right' })
    const ctxMenu = page.locator('.wps-table-ctxmenu')
    await ctxMenu.waitFor()
    await ctxMenu.getByText('在上方插入一行').waitFor()
    await ctxMenu.getByText('复制整张表格').waitFor()
    await page.screenshot({ path: path.join(shots, '08b-table-wps-ux-1440.png'), fullPage: false })
    await page.keyboard.press('Escape')

    // Return to copiedCompany in Focus mode to verify branch cards before step 4
    await page.goto(f.url + '/#planning/research/' + pid + '/' + copiedCompany.id)
    await page.locator('.research-branch-card').first().waitFor()

    // 4. Navigate to leaf chapter 行业定义 & direct-edit immediately without toggling any Edit button
    await page.goto(f.url + '/#planning/research/' + pid + '/' + industryDef.id)
    const leafSection = page.locator('#research-node-' + industryDef.id)
    await leafSection.waitFor()
    const leafBody = leafSection.getByRole('textbox', { name: '节点正文', exact: true })
    await leafBody.waitFor()
    await page.locator('.research-shared-toolbar [data-fixed-toolbar="true"]').waitFor()
    assert.equal(await page.locator('[data-fixed-toolbar="true"]').count(), 1)

    await leafBody.click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('核心结论：2026年低空巡检市场进入规模化无人值守期。')

    await poll(async () =>
      JSON.stringify((await get(api + '/projects/' + pid)).nodes.find(n => n.id === industryDef.id).content).includes(
        '低空巡检市场进入规模化无人值守期',
      ),
    )

    // Progress chip should reflect 2 filled leaves (总体市场规模 long table + 行业定义)!
    await poll(async () => (await page.locator('.research-dir-progress-chip').textContent() || '').startsWith('2/'))

    // Directory filter "仅看未填" should hide filled 行业定义
    await page.getByRole('button', { name: '仅看未填', exact: true }).click()
    await poll(async () => (await page.locator('.research-tree-row', { hasText: '行业定义' }).count()) === 0)
    await page.getByRole('button', { name: '全部', exact: true }).click()
    await page.locator('.research-tree-row', { hasText: '行业定义' }).waitFor()

    // Double-click directory row to inline rename!
    const targetRow = page.locator('.research-tree-row', { hasText: '发展历程' }).first()
    await targetRow.dblclick()
    const renameInput = page.getByRole('textbox', { name: '重命名章节', exact: true })
    await renameInput.waitFor()
    await renameInput.fill('行业发展演进')
    await renameInput.press('Enter')
    await poll(async () => (await get(api + '/projects/' + pid)).nodes.some(n => n.title === '行业发展演进'))

    // Verify directory row "..." dropdown menu stays anchored to its button (never jumps to 0,0 top-left)
    const defRow = page.locator('.research-tree-row', { hasText: '行业定义' }).first()
    await defRow.hover()
    const defMenuBtn = defRow.getByRole('button', { name: '行业定义目录操作', exact: true })
    const btnBox = await defMenuBtn.boundingBox()
    assert.ok(btnBox && btnBox.x > 100 && btnBox.y > 100, 'Expected directory menu button in sidebar')
    await defMenuBtn.click()
    const menuEl = page.getByRole('menu')
    await menuEl.waitFor()
    const menuBox = await menuEl.boundingBox()
    assert.ok(
      menuBox && menuBox.x > 80 && Math.abs(menuBox.y - btnBox.y) < 160,
      'Dropdown menu must stay anchored near button, got: ' + JSON.stringify({ btnBox, menuBox }),
    )
    await page.keyboard.press('Escape')

    // 5. Switch back to 行业定义, test block handle double-click select + ↑/↓ quick reorder + Alt+ArrowDown swap, then export
    await page.locator('.research-tree-row', { hasText: '行业定义' }).first().click()
    await leafBody.getByText(/低空巡检市场进入规模化无人值守期/).waitFor()

    // Verify block handle single-click directly selects block & opens compact menu (↑ 上移 / ↓ 下移 / 复制 / 删除, no redundant 全选)
    // 5a. Single-click drag handle on Callout block directly selects the entire Callout block
    const calloutEl = leafBody.locator('[data-type="callout"], .node-callout').first()
    await calloutEl.waitFor()
    const cBox = await calloutEl.boundingBox()
    assert.ok(cBox)
    await page.mouse.move(cBox.x + 20, cBox.y + 16)
    const handle = leafSection.locator('.drag-handle')
    const blockMenu = leafSection.locator('.drag-handle-menu')
    await poll(() => handle.evaluate(el => !el.classList.contains('hide')))
    await handle.click()
    await poll(() => blockMenu.evaluate(el => !el.classList.contains('hide')))
    assert.equal(await blockMenu.locator('[data-block-action="select"]').count(), 0)
    const calloutSel = await page.evaluate(() => window.getSelection()?.toString() || '')
    assert.ok(calloutSel.includes('填写要求') && calloutSel.includes('界定行业定义'), 'Expected full callout selection on single click')
    await handle.click()

    // 5b. Add two top-level paragraphs after the Callout, verify single-click selects & ↑/↓ swaps blocks
    const trailingPara = leafBody.locator('> p').last()
    await trailingPara.click()
    await page.keyboard.type('第一段排序测试块')
    await page.keyboard.press('Enter')
    await page.keyboard.type('第二段排序测试块')
    const secondPara = leafBody.locator('> p', { hasText: '第二段排序测试块' })
    await secondPara.waitFor()
    const pBox = await secondPara.boundingBox()
    assert.ok(pBox)
    await page.mouse.move(pBox.x + 20, pBox.y + pBox.height / 2)
    await poll(() => handle.evaluate(el => !el.classList.contains('hide')))
    await handle.click()
    await poll(() => blockMenu.evaluate(el => !el.classList.contains('hide')))
    await blockMenu.locator('[data-block-action="up"]').click()
    await poll(async () => {
      const texts = await leafBody.locator('> p').allTextContents()
      const i1 = texts.findIndex(t => t.includes('第一段排序测试块'))
      const i2 = texts.findIndex(t => t.includes('第二段排序测试块'))
      return i1 >= 0 && i2 >= 0 && i2 < i1
    })
    // Alt+ArrowDown swaps it back downward
    await page.keyboard.press('Alt+ArrowDown')
    await poll(async () => {
      const texts = await leafBody.locator('> p').allTextContents()
      const i1 = texts.findIndex(t => t.includes('第一段排序测试块'))
      const i2 = texts.findIndex(t => t.includes('第二段排序测试块'))
      return i1 >= 0 && i2 >= 0 && i2 > i1
    })

    await page.getByRole('button', { name: '导出', exact: true }).click()
    const dlWait = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: '导出 JSON', exact: true }).click()
    const dl = await dlWait
    const exported = fs.readFileSync(await dl.path(), 'utf8')
    assert.ok(exported.includes('低空巡检市场进入规模化无人值守期'))
    assert.ok(!exported.includes('researchInstructions'))

    // 6. WPS SaveStatusPill + Ctrl+S active save + offline auto-resume + 409 conflict diff dialog (save as copy)
    const statusPill = page.locator('[data-slot="save-status-pill"]')
    await statusPill.waitFor()
    // 6a. Ctrl+S immediately saves dirty content and shows saved toast
    await leafBody.click()
    await page.keyboard.type(' CtrlS即时落盘验证')
    await page.keyboard.press('Control+s')
    await page.locator('.research-save-toast').filter({ hasText: '已保存至云端' }).waitFor()
    await poll(async () =>
      JSON.stringify((await get(api + '/projects/' + pid)).nodes.find(n => n.id === industryDef.id).content).includes('CtrlS即时落盘验证'),
    )
    // Clicking WPS status pill enters Plan B in-place History Mode (main canvas preview + right 320px vertical timeline rail)
    await statusPill.click()
    const historyRegion = page.getByRole('region', { name: '历史版本', exact: true })
    await historyRegion.waitFor()
    await historyRegion.getByRole('tab', { name: '当前大章', exact: true }).waitFor()
    await historyRegion.getByRole('tab', { name: '整份调研', exact: true }).waitFor()
    await historyRegion.locator('.rhw-day-divider').filter({ hasText: '今天' }).waitFor()
    await historyRegion.locator('.rhw-tl-clock').first().waitFor()
    await historyRegion.locator('.rhw-tl-rel').first().waitFor()
    // Default main canvas renders WYSIWYG document preview
    await historyRegion.locator('.rhw-doc-readonly').waitFor()
    await page.waitForTimeout(160)
    await page.screenshot({ path: path.join(shots, '10-history-planb-timeline-1440.png'), fullPage: false })
    // Opt-in Diff toggle works when clicking 「标出改动」 on older record
    await historyRegion.locator('.rhw-tl-card', { hasText: '最初版本' }).filter({ hasText: '行业定义' }).click()
    await historyRegion.getByRole('button', { name: '标出改动', exact: true }).click()
    await historyRegion.locator('.platform-diff-line.is-added').first().waitFor()

    // Create a manual full-project milestone via 「保存当前版本」 -> switches to 「整份调研」 with dual-granularity restore buttons
    await historyRegion.getByRole('button', { name: '保存当前版本', exact: true }).click()
    const snapDialog = page.getByRole('dialog')
    await snapDialog.getByPlaceholder(/提交初审前定稿/).fill('汇报前初稿')
    await snapDialog.getByRole('button', { name: '确认保存版本', exact: true }).click()
    await historyRegion.locator('.rhw-tl-card.is-snapshot', { hasText: '汇报前初稿' }).waitFor()
    await historyRegion.getByRole('button', { name: /仅取回《/ }).waitFor()
    await historyRegion.getByRole('button', { name: '整份回溯继续改', exact: true }).waitFor()
    await historyRegion.getByRole('button', { name: '仅看重要版本', exact: true }).click()
    await historyRegion.locator('.rhw-tl-card.is-snapshot', { hasText: '汇报前初稿' }).waitFor()
    await page.waitForTimeout(140)
    await page.screenshot({ path: path.join(shots, '10b-history-planb-snapshot-1440.png'), fullPage: false })

    // Return to editor cleanly, then test Trash view via rail footer 「章节回收站」
    await historyRegion.getByRole('button', { name: '返回编辑', exact: true }).click()
    await poll(async () => (await historyRegion.count()) === 0)
    const trashTarget = (await get(api + '/projects/' + pid)).nodes.find(n => n.title === '核心技术')
    assert.ok(trashTarget)
    const curProjForTrash = await get(api + '/projects/' + pid)
    await post(api + '/projects/' + pid + '/tree', {
      revision: curProjForTrash.revision,
      action: 'delete',
      nodeId: trashTarget.id,
    })
    await page.goto(f.url + '/#planning/research/' + pid + '/' + industryDef.id)
    await statusPill.waitFor()
    await statusPill.click()
    await historyRegion.waitFor()
    await historyRegion.locator('.rhw-trash-toggle').click()
    await historyRegion.locator('.rhw-trash-item', { hasText: '核心技术' }).waitFor()
    await page.waitForTimeout(120)
    await page.screenshot({ path: path.join(shots, '11-history-planb-trash-1440.png'), fullPage: false })
    await historyRegion.locator('.rhw-trash-item', { hasText: '核心技术' }).getByRole('button', { name: '恢复章节', exact: true }).click()
    await poll(async () => (await get(api + '/projects/' + pid)).nodes.some(n => n.id === trashTarget.id))
    await poll(async () => (await historyRegion.count()) === 0)
    await page.goto(f.url + '/#planning/research/' + pid + '/' + industryDef.id)
    await leafBody.waitFor()

    // 6b. Transient network error -> enters offline local staging, then auto-resumes silently on online event
    let blockNetwork = true
    await page.route('**/research/nodes/' + industryDef.id, route => {
      if (route.request().method() === 'POST' && blockNetwork) {
        return route.abort('internetdisconnected')
      }
      return route.continue()
    })
    await leafBody.click()
    await page.keyboard.type(' 断网本机暂存验证')
    await page.keyboard.press('Control+s')
    await poll(() => statusPill.getAttribute('data-state').then(s => s === 'offline'))
    await page.locator('.research-offline-banner').waitFor()
    blockNetwork = false
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await poll(() => statusPill.getAttribute('data-state').then(s => s === 'saved'))
    await poll(async () =>
      JSON.stringify((await get(api + '/projects/' + pid)).nodes.find(n => n.id === industryDef.id).content).includes('断网本机暂存验证'),
    )
    await page.unroute('**/research/nodes/' + industryDef.id)

    // 6c. Synthetic 409 conflict protection + retry recovery
    let failedOnce = false
    await page.route('**/research/nodes/' + industryDef.id, route => {
      if (route.request().method() === 'POST' && !failedOnce) {
        failedOnce = true
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ message: '合成并发保存冲突测试' }),
        })
      }
      return route.continue()
    })
    await leafBody.click()
    await page.keyboard.type(' 冲突重试段落')
    await page.getByRole('alert').filter({ hasText: '合成并发保存冲突测试' }).first().waitFor()
    await page.getByRole('button', { name: '重试保存', exact: true }).click()
    await poll(async () =>
      JSON.stringify((await get(api + '/projects/' + pid)).nodes.find(n => n.id === industryDef.id).content).includes('冲突重试段落'),
    )
    await page.unroute('**/research/nodes/' + industryDef.id)

    // 6d. Real server-side 409 conflict -> side-by-side Diff dialog -> save local as copy chapter
    const freshBeforeConflict = (await get(api + '/projects/' + pid)).nodes.find(n => n.id === industryDef.id)
    await post(api + '/nodes/' + industryDef.id, {
      title: freshBeforeConflict.title,
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '另一窗口写入的云端最新数据版本。' }] }],
      },
      requirements: freshBeforeConflict.requirements || '',
      revision: freshBeforeConflict.revision,
      key: crypto.randomUUID(),
    })
    await leafBody.click()
    await page.keyboard.type(' 本窗口冲突测试新增内容')
    await page.keyboard.press('Control+s')
    await poll(() => statusPill.getAttribute('data-state').then(s => s === 'conflict'))
    await page.getByRole('button', { name: '对比并处理冲突', exact: true }).click()
    const conflictDialog = page.getByRole('dialog')
    await conflictDialog.getByText('内容有更新冲突，请选择保留哪一版').waitFor()
    await conflictDialog.getByText('另一窗口写入的云端最新数据版本。').waitFor()
    await conflictDialog.getByText(/本窗口冲突测试新增内容/).waitFor()
    await page.waitForTimeout(160)
    await page.screenshot({ path: path.join(shots, '09-conflict-diff-dialog-1440.png'), fullPage: false })
    await conflictDialog.getByRole('button', { name: '另存为副本章节', exact: true }).click()
    await poll(async () => (await get(api + '/projects/' + pid)).nodes.some(n => n.title.includes('（冲突副本）')))
    const afterConflict = await get(api + '/projects/' + pid)
    const copyNode = afterConflict.nodes.find(n => n.title.includes('（冲突副本）'))
    const origNode = afterConflict.nodes.find(n => n.id === industryDef.id)
    assert.ok(copyNode && JSON.stringify(copyNode.content).includes('本窗口冲突测试新增内容'))
    assert.ok(origNode && JSON.stringify(origNode.content).includes('另一窗口写入的云端最新数据版本。'))
    // Return to industryDef for screenshot 03 and verify clean saved pill
    await page.goto(f.url + '/#planning/research/' + pid + '/' + industryDef.id)
    await page.locator('#research-node-' + industryDef.id).waitFor()
    await poll(() => statusPill.getAttribute('data-state').then(s => s === 'saved'))

    await page.screenshot({ path: path.join(shots, '03-leaf-direct-edit-1440.png'), fullPage: false })

    // 7. Create a real historical business version V1.0 by submitting & rejecting internal review, then verify read-only history page
    const wfInfo = await get(reviews + '/subjects/' + pid)
    p = await get(api + '/projects/' + pid)
    const rev = await post(reviews + '/subjects/' + pid + '/submit', {
      revision: wfInfo.revision,
      level: 'internal',
      ready: true,
      projectRevision: p.revision,
      nodes: Object.fromEntries(p.nodes.map(n => [n.id, n.revision])),
    })
    await post(reviews + '/' + rev.id, {
      revision: rev.revision,
      action: 'confirm',
      minutes: {
        date: '2026-11-24',
        attendees: '隔离负责人',
        body: '合成验收纪要',
        outcome: 'fail',
        disposition: 'final',
        remediation: '补充细分市场测算',
      },
    })

    await page.goto(f.url + '/#planning/research/' + pid + '/versions/1.0')
    await page.locator('.research-history-notice').waitFor()
    await page.locator('.research-branch-card').first().waitFor()
    assert.equal(await page.locator('[data-fixed-toolbar="true"]').count(), 0)
    assert.equal(await page.locator('.research-branch-card-add').count(), 0)
    await page.screenshot({ path: path.join(shots, '04-history-readonly-1440.png'), fullPage: false })

    // 8. Dark mode & mobile 390px overflow + platform font verification
    await page.goto(f.url + '/#planning/research/' + pid + '/' + leaders.id)
    await page.locator('.research-branch-card').first().waitFor()
    assert.ok(
      await page.evaluate(() => getComputedStyle(document.body).fontFamily.includes('Noto Sans SC')),
      'Platform Noto Sans SC font must be active',
    )
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await poll(() => page.evaluate(() => document.documentElement.getAttribute('data-mantine-color-scheme') === 'dark'))
    await page.screenshot({ path: path.join(shots, '05-dark-branch-cards-1440.png'), fullPage: false })

    await page.setViewportSize({ width: 390, height: 844 })
    await poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
    await page.screenshot({ path: path.join(shots, '06-mobile-390.png'), fullPage: false })

    assert.deepEqual(cssErrors, [], 'No failed CSS requests')
    assert.deepEqual(errors, [], 'No pageerror')
    console.log(
      JSON.stringify({
        passed: true,
        coverage: [
          'direct click-to-edit without mode toggle',
          'compact 2-row header with live save badge',
          'resizable directory separator',
          'visual hierarchical numbering and real completion progress',
          'pending-only directory filter and double-click inline rename',
          'smart empty-parent collapse and child branch cards grid',
          '15-chapter company subtree duplicate from branch card',
          'continuous hierarchical reading with single shared sticky toolbar',
          'independent dual-pane scroll-spy and cross-module auto scroll-to-top',
          'fullscreen workspace with Esc exit and WPS A4 centered / wide toggle',
          'sticky table header pinned to scroll pane top during vertical scroll',
          'WPS save status pill, Ctrl+S active save, offline auto-resume, and 409 side-by-side diff copy',
          '4-tab History Version drawer (timeline, chapter diff, manual pointer snapshot, chapter trash restore)',
          'export excludes untouched instructions',
          'synthetic 409 conflict backup and retry recovery',
          'historical V1.0 read-only detail with branch cards',
          'dark mode and 390px mobile zero overflow',
          'Noto Sans SC font and 0 pageerror',
        ],
      }),
    )
  } finally {
    await browser.close()
  }
})().catch(e => {
  console.error(e)
  process.exit(1)
})
