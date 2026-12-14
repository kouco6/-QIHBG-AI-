const assert = require('node:assert/strict')
const fs = require('node:fs')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')

;(async () => {
  const fixture = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
  assert.ok(fixture.data.includes('v2-independent-'), 'Use an isolated tests/serve.py fixture')
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  })
  try {
    const context = await browser.newContext({ viewport: { width: 1550, height: 970 }, reducedMotion: 'reduce' })
    const headers = { Origin: fixture.url }
    assert.ok((await context.request.post(`${fixture.url}/platform/login`, { headers, data: fixture.admin })).ok())
    const api = '/platform/v2/planning-center'
    const post = async (path, data) => {
      const response = await context.request.post(fixture.url + api + path, { headers, data })
      assert.ok(response.ok(), `${path}: ${response.status()} ${await response.text()}`)
      return response.json()
    }
    const project = await post('/projects', { name: '画布选区专项验收', preset: 'system-v4' })
    const section = project.sections.find(item => item.title === '项目定位')
    assert.ok(section)
    const layout = await post('/layouts/create-smart', {
      name: '选区测试版式',
      alsoActivate: true,
      recommendedSections: [section.code],
      smartSpec: {
        engine: 'smart-box-v4', preset: 'custom', fullBleed: true,
        root: {
          id: 'root', type: 'frame', direction: 'v', paddingCqw: 4,
          children: [{ id: 'title', type: 'text', text: '验收版式标题', pt: 19 }],
        },
      },
    })
    await post(`/projects/${project.id}/sections/${section.id}`, {
      enabled: true, layoutId: layout.id, layoutLocked: true, revision: section.revision,
      contentModel: {
        freeItems: [
          { id: 'one', kind: 'text', text: '自由文字一', xPct: 24, yPct: 45, wPct: 18, hPct: 13 },
          { id: 'two', kind: 'shape', text: '自由形状二', xPct: 59, yPct: 45, wPct: 18, hPct: 13 },
        ],
      },
    })

    const page = await context.newPage()
    const pageErrors = []
    page.on('pageerror', error => pageErrors.push(error.message))
    await page.goto(`${fixture.url}/#planning/center/${project.id}`)
    const stage = page.locator('.pc-stage-slide-wrap')
    const viewport = page.locator('.pc-stage-viewport')
    const handles = stage.locator('div[title^="拖动调整"]')
    const marquee = stage.locator('div.pointer-events-none.absolute.rounded-sm.border.border-primary')
    const selectSection = name => page.locator('.pc-t-leaf').filter({ hasText: new RegExp(`^${name}$`) }).first().click()
    const item = key => stage.locator(`[data-sel-key="${key}"]`)
    const selected = () => stage.locator('[data-sel-active=true], [data-sel-multi=true]')
      .evaluateAll(elements => elements.map(element => element.dataset.selKey).sort())
    const rect = async locator => {
      const bounds = await locator.boundingBox()
      assert.ok(bounds, `Bounds missing for ${locator}`)
      return bounds
    }
    const assertSelectionBounds = async key => {
      await handles.first().waitFor()
      assert.equal(await handles.count(), 8)
      assert.deepEqual(await selected(), [key])
      const actual = await rect(handles.first().locator('..'))
      const expected = await rect(item(key))
      const maxError = Math.max(...['x', 'y', 'width', 'height'].map(property => Math.abs(actual[property] - expected[property])))
      assert.ok(maxError < .25, `${key}: selection box differs from the object by ${maxError}px`)
    }
    const dragTo = async (start, finish, expected, { outside = true } = {}) => {
      assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.classList.contains('pc-stage-viewport'), start), outside)
      await page.mouse.move(...start)
      await page.mouse.down()
      await page.mouse.move(...finish, { steps: 10 })
      await marquee.waitFor()
      const outline = await rect(marquee)
      assert.ok(Math.abs(outline.x - Math.min(start[0], finish[0])) < 2)
      assert.ok(Math.abs(outline.y - Math.min(start[1], finish[1])) < 2)
      await page.mouse.up()
      await marquee.waitFor({ state: 'detached' })
      assert.deepEqual(await selected(), [...expected].sort())
    }

    await selectSection('项目概述')
    await stage.getByRole('textbox', { name: /编辑卡片 1 标题/ }).click()
    await assertSelectionBounds('sub:b_cols:0:title')
    await selectSection('项目定位')
    const one = item('free:one')
    const two = item('free:two')
    await one.click()
    await assertSelectionBounds('free:one')
    await one.getByRole('textbox').click()
    await one.locator('[contenteditable=true]').waitFor()
    await assertSelectionBounds('free:one')
    await page.keyboard.press('Escape')

    const checkMarquee = async () => {
      const slide = await rect(stage)
      const visible = await rect(viewport)
      const first = await rect(one)
      const second = await rect(two)
      const below = slide.y + slide.height + 8
      assert.ok(below < visible.y + visible.height)
      await page.mouse.click(first.x - 8, below)
      assert.deepEqual(await selected(), [])
      await dragTo([first.x - 8, below], [first.x + first.width + 8, first.y - 6], ['free:one'])
      await assertSelectionBounds('free:one')
      await dragTo([slide.x - 6, first.y - 8], [second.x + second.width + 8, second.y + second.height + 8], ['free:one', 'free:two'])
      await dragTo([first.x - 8, first.y - 8], [second.x + second.width + 8, second.y + second.height + 8], ['free:one', 'free:two'], { outside: false })
    }
    await checkMarquee()
    await page.getByRole('button', { name: '切换到深色', exact: true }).click()
    await page.locator('html.dark').waitFor({ state: 'attached' })
    await checkMarquee()
    await page.getByRole('button', { name: '全屏编辑', exact: true }).first().click()
    await page.locator('.pc-studio.is-fullscreen').waitFor()
    await checkMarquee()

    const slide = await rect(stage)
    const beforeMove = await rect(one)
    const other = await rect(two)
    await page.mouse.click(slide.x + 5, slide.y - 8)
    const moveX = beforeMove.x + 16
    const moveY = beforeMove.y + 13
    await page.keyboard.down('Alt')
    await page.mouse.move(moveX, moveY)
    await page.mouse.down()
    await page.mouse.move(moveX + 24, moveY + 18, { steps: 8 })
    assert.equal(await marquee.count(), 0)
    await page.mouse.up()
    await page.keyboard.up('Alt')
    await assertSelectionBounds('free:one')
    const moved = await rect(one)
    assert.ok(Math.abs(moved.x - beforeMove.x - 24) < 1)
    assert.ok(Math.abs(moved.y - beforeMove.y - 18) < 1)
    assert.deepEqual(await rect(two), other)

    const rightGrip = await rect(stage.getByTitle('拖动调整宽度', { exact: true }).first())
    const gripX = rightGrip.x + rightGrip.width / 2
    const gripY = rightGrip.y + rightGrip.height / 2
    await page.mouse.move(gripX, gripY)
    await page.mouse.down()
    await page.mouse.move(gripX + 32, gripY, { steps: 8 })
    assert.equal(await marquee.count(), 0)
    await page.mouse.up()
    await assertSelectionBounds('free:one')
    assert.ok(Math.abs((await rect(one)).width - moved.width - 32) < 1)
    assert.deepEqual(pageErrors, [])
    console.log('PASS: aligned text selection and handles, gray-workspace and in-slide marquee, light/dark and fullscreen, move and resize.')
  } finally {
    await browser.close()
  }
})().catch(error => {
  console.error(error)
  process.exitCode = 1
})
