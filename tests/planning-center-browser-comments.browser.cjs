const assert = require('node:assert/strict')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')

;(async () => {
  const fixture = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
  assert.match(fixture.data, /v2-independent-/)
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  })
  try {
    const context = await browser.newContext({ viewport: { width: 2215, height: 2442 } })
    const headers = { Origin: fixture.url }
    const api = async (path, data) => {
      const response = data
        ? await context.request.post(fixture.url + path, { headers, data })
        : await context.request.get(fixture.url + path)
      assert.ok(response.ok(), `${path}: ${response.status()} ${await response.text()}`)
      return response
    }
    await api('/platform/login', fixture.admin)
    const prefix = '/platform/v2/planning-center'
    const request = async (path, data) => (await api(prefix + path, data)).json()
    const createLayout = (code, root) => request('/layouts/create-smart', {
      name: `浏览器标注回归 ${code}`,
      scope: 'personal',
      alsoActivate: true,
      layoutType: code === 'cover' ? 'cover-browser-regression' : 'table-multi',
      recommendedSections: [code],
      smartSpec: { engine: 'smart-box-v4', preset: 'custom', fullBleed: code === 'cover', root },
    })
    const cover = await createLayout('cover', {
      id: 'root_cover', type: 'frame', direction: 'v', pad: [3, 3, 3, 3], gapCqw: 3,
      children: [{
        id: 'cover_body', type: 'frame', label: '中部大标题区', direction: 'v', gapCqw: 1, children: [
          { id: 'cover_heading', type: 'text', label: '封面主标题', text: '合成企划封面', pt: 36 },
          { id: 'cover_departments', type: 'frame', direction: 'h', gapCqw: 2, children: [
            { id: 'dept_one', type: 'text', label: '部门一', text: '合成企划部', pt: 14 },
            { id: 'dept_two', type: 'text', label: '部门二', text: '合成产品组', pt: 14 },
          ] },
        ],
      }],
    })
    const layoutHeaders = ['维度', '评定等级:D', '评定等级:C', '评定等级:B', '评定等级:A', '等级评估']
    const rows = Array.from({ length: 12 }, (_, i) => [
      `合成维度 ${i + 1}`, '基础方案满足核心应用场景', '产品系列初具规模能覆盖主流应用',
      '主流应用完整支持并可按市场要求规模量产', '可支持行业全部核心需求并完成跨区域多场景的规模化部署', 'C',
    ])
    const matrix = await createLayout('standards', {
      id: 'root_matrix', type: 'frame', direction: 'v', pad: [0.1, 0.1, 0.1, 0.1],
      children: [{ id: 'matrix', label: '12大维度评定矩阵', type: 'table', heightMode: 'fill',
        headers: layoutHeaders, rows, colWidths: [11, 16, 19, 21, 25, 8] }],
    })
    const project = await request('/projects', { name: '三条画布标注测试', preset: 'system-v4' })
    const projectPath = `/projects/${project.id}`
    const sections = Object.fromEntries(project.sections.map(section => [section.code, section]))
    const savedOrder = [0, 5, 1, 2, 3, 4]
    const save = (code, patch) => request(`${projectPath}/sections/${sections[code].id}`, {
      revision: sections[code].revision, enabled: true, ...patch,
    })
    await save('cover', { layoutId: cover.id, contentModel: { defaultCoverObjects: true } })
    await save('standards', {
      layoutId: matrix.id,
      table: {
        headers: savedOrder.map(i => layoutHeaders[i]),
        rows: rows.map(row => savedOrder.map(i => row[i])),
      },
      contentModel: { blockSkins: { matrix: { heightPct: 94, offsetXPct: -1.7, offsetYPct: 1.41 } } },
    })

    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(5000)
    await page.goto(`${fixture.url}/#planning/center/${project.id}`)
    const stage = page.locator('.pc-stage-slide-wrap')
    const present = page.locator('.pc-present-overlay')
    const slide = (name) => page.locator('.pc-t-leaf').filter({ hasText: name }).first().click()
    const button = name => page.getByRole('button', { name, exact: true }).first()
    const matrixPage = /产品竞争力12大维度评定标准/
    const table = stage.locator('[data-sel-key="matrix"] table')
    const read = async code => (await request(projectPath)).sections.find(section => section.code === code)
    const waitForSave = async (code, predicate) => {
      for (let i = 0; i < 24; i++) {
        if (predicate(await read(code))) return
        await page.waitForTimeout(180)
      }
      assert.fail(`${code} did not save expected values`)
    }
    const geometry = async (tableLocator, canvas) => {
      const [box, bounds] = await Promise.all([tableLocator.boundingBox(), canvas.boundingBox()])
      const last = await tableLocator.locator('tbody tr').last().locator('td').last().boundingBox()
      assert.ok(box.x >= bounds.x && box.y >= bounds.y, JSON.stringify({ box, bounds }))
      assert.ok(last.x + last.width <= bounds.x + bounds.width && last.y + last.height < bounds.y + bounds.height, JSON.stringify({ last, bounds }))
      assert.equal(await tableLocator.locator('thead th').count(), 6)
      assert.equal(await tableLocator.locator('tbody tr').count(), 12)
      assert.ok(await tableLocator.evaluate(node => {
        const clip = node.parentElement.getBoundingClientRect()
        const rect = node.getBoundingClientRect()
        return rect.right <= clip.right + 1 && rect.bottom <= clip.bottom + 1
      }), 'Table and all cells fit in the object frame')
    }

    await slide(/^封面页$/)
    const dock = page.getByRole('toolbar', { name: '幻灯片翻页与预览控制' })
    assert.equal(await dock.getByRole('button', { name: /放映/ }).count(), 1)
    await button('放映').click()
    await present.getByText('合成企划封面', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await present.waitFor({ state: 'hidden' })

    const dept = stage.locator('[data-sel-key="dept_one"]')
    const other = stage.locator('[data-sel-key="dept_two"]')
    const deptText = dept.getByText('合成企划部', { exact: true })
    await deptText.hover()
    assert.equal(await deptText.evaluate(node => getComputedStyle(node).cursor), 'default')
    assert.equal(await stage.locator('[data-hovered-sel], [data-sel-active="true"]').count(), 0)
    await deptText.click()
    assert.equal(await dept.getAttribute('data-sel-active'), 'true')
    assert.equal(await deptText.evaluate(node => getComputedStyle(node).cursor), 'move')
    await other.getByText('合成产品组', { exact: true }).hover()
    assert.equal(await dept.getAttribute('data-sel-active'), 'true')
    assert.equal(await other.getAttribute('data-sel-active'), null)
    const text = await deptText.boundingBox()
    await page.mouse.move(text.x + 8, text.y + text.height / 2)
    await page.mouse.down()
    await page.mouse.move(text.x + 88, text.y + text.height / 2 + 24, { steps: 8 })
    await page.mouse.up()
    await waitForSave('cover', section => section.contentModel.blockSkins?.dept_one?.offsetXPct > 1)
    console.log('PASS 唯一放映入口，封面略过、单选、移动')

    await slide(matrixPage)
    await geometry(table, stage)
    assert.equal(await table.locator('thead th').nth(1).innerText(), '等级评估')
    const cells = table.locator('tbody tr').last().locator('td')
    const edit = async (column, value) => {
      await cells.nth(column).getByRole('textbox').dblclick()
      const editor = cells.nth(column).locator('[contenteditable="true"]')
      await editor.fill(value)
      await editor.press('Enter')
    }
    await edit(5, '修改后的末行 A 级评定标准')
    await edit(1, 'A')
    await waitForSave('standards', section => section.contentModel.v4Form?.ratings?.['合成维度 12'] === 'A' &&
      section.contentModel.blocks?.matrix?.rows?.[11]?.[5] === '修改后的末行 A 级评定标准')
    await page.reload()
    await slide(matrixPage)
    await cells.nth(5).getByText('修改后的末行 A 级评定标准', { exact: true }).waitFor()
    await button('内容填写').click()
    await page.getByText('修改后的末行 A 级评定标准', { exact: true }).waitFor()
    assert.equal(await page.getByLabel('合成维度 12评级').inputValue(), 'A')
    await page.getByLabel('合成维度 12评级').selectOption('B')
    await waitForSave('standards', section => section.contentModel.blocks?.matrix?.rows?.[11]?.[1] === 'B')
    await button('排版画布').click()
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await geometry(table, stage)
    assert.equal(await dock.getByRole('button', { name: /放映/ }).count(), 1)
    const [dockBounds, buttonBounds] = await Promise.all([dock.boundingBox(), button('放映').boundingBox()])
    assert.ok(buttonBounds.x >= dockBounds.x && buttonBounds.x + buttonBounds.width <= dockBounds.x + dockBounds.width)
    await button('放映').click()
    const showTable = present.getByRole('table').first()
    await showTable.getByText('修改后的末行 A 级评定标准', { exact: true }).waitFor()
    await geometry(showTable, present.locator('.pc-present-stage > *').first())
    await page.keyboard.press('Escape')
    assert.deepEqual(errors, [])

    const file = await request(projectPath + '/export-pptx', {})
    const download = await api(prefix + projectPath + `/exports/${file.id}/download`)
    execFileSync('python3.12', ['-c', `
import io, sys, zipfile, xml.etree.ElementTree as ET
ns = {'a': 'http://schemas.openxmlformats.org/drawingml/2006/main'}
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as deck:
    for name in deck.namelist():
        if not name.startswith('ppt/slides/slide') or not name.endswith('.xml'):
            continue
        for table in ET.fromstring(deck.read(name)).findall('.//a:tbl', ns):
            rows = [[ ''.join(cell.itertext()).strip() for cell in row.findall('a:tc', ns)] for row in table.findall('a:tr', ns)]
            if rows and '修改后的末行 A 级评定标准' in rows[-1][-1]:
                assert len(rows) == 13 and all(len(row) == 6 for row in rows)
                assert 'B' in rows[-1][1]
                sys.exit(0)
    sys.exit('Editable standards matrix is missing from the PPTX')
`], { input: await download.body() })
    console.log('PASS 矩阵完整显示，画布编辑、刷新、内容填写、放映及原生 PPTX 保留 12×6 数据')
  } finally {
    await browser.close()
  }
})().catch(error => {
  console.error(error)
  process.exitCode = 1
})
