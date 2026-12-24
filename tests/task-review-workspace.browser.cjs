// Fresh tests/serve.py fixture only. All project, plan and minutes writes are temporary.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')

async function verify() {
  const f = JSON.parse(fs.readFileSync(process.argv[2]))
  assert.match(f.data, /v2-independent-[^/]+\/data$/)
  assert.equal(new URL(f.url).hostname, '127.0.0.1')
  const out = process.argv[3]
  if (out) fs.mkdirSync(out, { recursive: true })
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  })
  try {
    const c = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' })
    const headers = { Origin: f.url }
    assert.ok((await c.request.post(f.url + '/platform/login', { headers, data: f.planner })).ok())
    const base = '/platform/v2/reviews'
    const request = async (url, data) => {
      const response = await c.request.fetch(f.url + url, { headers, data, method: data ? 'POST' : 'GET' })
      assert.ok(response.ok(), url + ' ' + response.status())
      return response.json()
    }
    const api = (url, data) => request(base + url, data)
    const create = async (name, kind = 'research', type = 'single') =>
      (await api('/tasks', { name, kind, type, ...(kind === 'research' && { templateId: 'blank' }) })).project
    const date = offset => new Date(Date.now() + (8 + offset * 24) * 3600000).toISOString().slice(0, 10)
    const plan = async (id, offset) => {
      const { subject, planRevision, stage } = await api('/progress/' + id)
      await api('/progress/' + id + '/plan', { revision: subject.revision, planRevision, stage, due: date(offset) })
    }
    const minutes = {
      date: date(0), attendees: '产品组、工业设计组、研发组',
      body: '1. 确认模块化设计方向，采用磁吸连接结构。\n2. 核对样机承重和桌面空间利用率，补充不同使用场景的对比。\n3. 下轮评审前完成连接件耐久测试，提交测试记录。',
      outcome: 'pass', disposition: 'final', remediation: '',
    }
    async function submit(name, stage = 'internal') {
      const id = await create(name)
      const url = '/platform/v2/research/projects/' + id
      const node = (await request(url)).nodes[0]
      await request('/platform/v2/research/nodes/' + node.id, {
        revision: node.revision, title: node.title, key: 'review-input-' + id,
        content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: name + '的调研材料' }] }] },
      })
      const project = await request(url)
      const review = await api('/subjects/' + id + '/submit', {
        revision: (await api('/subjects/' + id)).revision, ready: true, level: 'internal',
        projectRevision: project.revision, nodes: Object.fromEntries(project.nodes.map(n => [n.id, n.revision])),
      })
      if (stage === 'internal') return review
      const confirm = (r, disposition) => api('/' + r.id, {
        action: 'confirm', revision: r.revision, minutes: { ...minutes, disposition },
      })
      await confirm(review, 'final')
      const next = await api('/' + (await api('/progress/' + id)).pending)
      if (stage === 'done') await confirm(next, 'end')
      return next
    }

    await plan(await create('全向麦克风市场调研'), 7)
    await create('户外便携电源竞品分析')
    await plan(await create('智能会议系统使用场景研究', 'research', 'system'), -2)
    await create('桌面空气净化器产品企划', 'planning')
    await plan(await create('家庭能源管理系统', 'planning', 'system'), 1)
    await submit('多屏协同办公系统', 'done')
    await submit('轻量化会议终端', 'done')
    await submit('智能环境监测终端', 'final')
    await submit('无线投屏设备', 'final')
    await submit('便携式无线会议音箱')
    const second = await submit('新一代桌面会议控制器')
    const current = await submit('模块化桌面收纳系统')
    await api('/' + current.id, { action: 'draft', revision: current.revision, minutes })
    const page = await c.newPage()
    page.setDefaultTimeout(8000)
    const errors = []
    const expectedFailures = new Set()
    const injectFailure = async url => {
      const target = f.url + base + url
      expectedFailures.add(target)
      await page.route(target, route => route.fulfill({
        status: 503, contentType: 'application/json', json: { error: '暂时无法读取' },
      }), { times: 1 })
    }
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', message => {
      if (message.type() !== 'error') return
      if (/^Failed to load resource: .*503/.test(message.text()) && expectedFailures.delete(message.location().url)) return
      errors.push(message.text())
    })
    const button = name => page.getByRole('button', { name, exact: true })
    const shot = async name => {
      await page.evaluate(async () => {
        await document.fonts.ready
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      })
      assert.equal(await page.locator('h1:visible').count(), 1)
      const overflow = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll(
        '.progress-card,.reviews-records,.reviews-paper,.reviews-form-actions,.reviews-page'
      )].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className))
      assert.deepEqual(overflow, [], name)
      if (out) await page.screenshot({ path: path.join(out, name + '.png'), animations: 'disabled' })
    }
    const matrix = async route => {
      for (const theme of ['light', 'dark']) {
        const dark = theme === 'dark'
        if (await page.locator('html.dark').count() !== Number(dark)) await button(dark ? '切换到深色' : '切换到浅色').click()
        for (const width of [1440, 1024, 390]) {
          await page.mouse.move(2, 2)
          await page.setViewportSize({ width, height: width === 390 ? 844 : 960 })
          await shot([route, theme, width].join('-'))
          if (route === 'reviews') {
            const bar = page.locator('.reviews-form-actions')
            const rect = await bar.boundingBox()
            assert.ok(rect.y + rect.height <= page.viewportSize().height)
            await page.locator('.reviews-paper').evaluate(e => { e.scrollTop = e.scrollHeight })
            assert.equal((await bar.boundingBox()).y, rect.y)
            await page.locator('.reviews-paper').evaluate(e => { e.scrollTop = 0 })
          }
        }
      }
      await page.setViewportSize({ width: 1440, height: 960 })
    }
    await page.goto(f.url + '/#planning/tasks')
    const cards = page.locator('[data-task-id]')
    await cards.first().waitFor()
    assert.equal(await page.locator('[data-task-column]').count(), 5)
    assert.equal(await cards.count(), 12)
    assert.equal(await page.locator('[data-status="timing.overdue"]').count(), 1)
    assert.equal(await page.locator('[data-status="timing.soon"]').count(), 1)
    await matrix('tasks')
    await page.mouse.move(2, 2)
    await injectFailure('/progress')
    await button('刷新').click()
    await button('重试').waitFor()
    assert.equal(await cards.count(), 0)
    await button('重试').click()
    await cards.first().waitFor()
    const research = page.locator('[data-task-column][aria-label=调研任务] [data-task-id]')
    const order = () => research.evaluateAll(entries => entries.map(e => e.dataset.taskId))
    const before = await order()
    await research.first().locator('[aria-roledescription]').focus()
    await page.keyboard.press('Space')
    await page.locator('[data-task-overlay]').waitFor()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(() => {
      const next = document.querySelector('[data-dragging]')?.nextElementSibling
      return next && new DOMMatrix(getComputedStyle(next).transform).m42 < 0
    })
    const saved = page.waitForResponse(r => r.url().endsWith('/progress/order'))
    await page.keyboard.press('Space')
    assert.ok((await saved).ok())
    await page.reload()
    await research.first().waitFor()
    assert.deepEqual(await order(), [before[1], before[0], ...before.slice(2)])
    const start = await research.first().boundingBox()
    const target = await page.locator('[data-task-column][aria-label=企划任务]').boundingBox()
    let moves = 0
    page.on('request', r => { if (r.url().endsWith('/progress/order')) moves++ })
    await page.mouse.move(start.x + 40, start.y + 35)
    await page.mouse.down()
    await page.mouse.move(target.x + 60, target.y + 70, { steps: 12 })
    await page.locator('[data-task-overlay]').waitFor()
    await page.mouse.up()
    await page.locator('[data-task-overlay]').waitFor({ state: 'hidden' })
    assert.equal(moves, 0)
    assert.deepEqual(await order(), [before[1], before[0], ...before.slice(2)])
    await button('列表').click()
    await page.getByLabel('搜索任务', { exact: true }).fill('模块化')
    await button('看板').click()
    assert.equal(await cards.count(), 1)
    await button('清除筛选').click()
    await button(current.name).click()
    await injectFailure('')
    await button('进入内部评审').click()
    await page.waitForURL('**#planning/reviews/' + current.id)
    await page.getByRole('alert').filter({ hasText: '评审列表读取失败' }).waitFor()
    await button('重试').click()
    const body = page.getByLabel('会议纪要正文', { exact: true })
    await body.waitFor()
    assert.equal(await body.inputValue(), minutes.body)
    await matrix('reviews')
    await button('预览评审材料').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText(current.name + '的调研材料', { exact: true }).first().waitFor()
    await page.keyboard.press('Escape')
    const routeTo = id => page.evaluate(id => { location.hash = 'planning/reviews/' + id }, id)
    const selected = r => page.getByRole('heading', { name: r.name, exact: true })
    const captureRoute = async name => {
      if (out) await page.screenshot({ path: path.join(out, 'route-' + name + '.png'), animations: 'disabled' })
    }
    const savedDraft = async (r, text) => {
      await selected(r).waitFor()
      assert.equal(new URL(page.url()).hash, '#planning/reviews/' + r.id)
      await body.fill(text)
      const write = page.waitForRequest(req => req.method() === 'POST' && req.url().includes(base + '/'))
      await button('保存纪要草稿').click()
      assert.equal((await write).url(), f.url + base + '/' + r.id)
      await page.getByText('纪要草稿已保存，流程未推进。', { exact: true }).waitFor()
      assert.equal((await api('/' + r.id)).draft.body, text)
    }
    // A failed switch must never leave the previous minutes writable at the new address.
    await injectFailure('')
    await routeTo(second.id)
    await button('重试').waitFor()
    assert.equal(await body.count(), 0)
    assert.equal(await button('保存纪要草稿').count(), 0)
    await captureRoute('failure')
    await button('重试').click()
    await savedDraft(second, '仅第二条评审')
    await button('确认纪要及结论').click({ trial: true, timeout: 1500 })
    await captureRoute('retry')
    assert.equal((await api('/' + current.id)).draft.body, minutes.body)
    await button('预览评审材料').click()
    await dialog.getByText(second.name + '的调研材料', { exact: true }).first().waitFor()
    await page.goBack()
    await selected(current).waitFor()
    await dialog.waitFor({ state: 'hidden' })
    await button('返回评审列表').click()
    await page.locator('.reviews-inbox button[aria-label="刷新列表"]:enabled').waitFor()
    await routeTo(current.id)
    await selected(current).waitFor()
    await button('预览评审材料').click()
    await dialog.waitFor()
    await page.goBack()
    await page.waitForURL('**#planning/reviews')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await body.count(), 0)
    await page.locator('.reviews-inbox button[aria-label="刷新列表"]:enabled').waitFor()
    await captureRoute('back-list')
    await routeTo(current.id)
    await selected(current).waitFor()
    assert.equal(await dialog.count(), 0)
    for (const action of ['确认纪要及结论', '撤回内部评审']) {
      await routeTo(second.id)
      await selected(second).waitFor()
      if (action === '撤回内部评审') await page.locator('.reviews-more-actions summary').click()
      await button(action).click()
      await dialog.getByText(second.name, { exact: false }).waitFor()
      if (action === '确认纪要及结论') await captureRoute('confirm')
      await page.goBack()
      await selected(current).waitFor()
      await dialog.waitFor({ state: 'hidden' })
      if (action === '确认纪要及结论') await captureRoute('back-record')
      assert.equal((await api('/' + current.id)).status, 'pending')
      assert.equal((await api('/' + second.id)).status, 'pending')
    }
    await body.fill('切换前的草稿')
    await page.evaluate(() => { location.hash = 'planning/tasks' })
    await button('继续编辑').click()
    await page.waitForURL('**#planning/reviews/' + current.id)
    assert.equal(await body.inputValue(), '切换前的草稿')
    await routeTo(second.id)
    await button('继续编辑').click()
    await page.waitForURL('**#planning/reviews/' + current.id)
    assert.equal(await body.inputValue(), '切换前的草稿')
    await routeTo(second.id)
    await button('保存草稿并离开').click()
    await selected(second).waitFor()
    assert.equal((await api('/' + current.id)).draft.body, '切换前的草稿')
    assert.equal(await body.inputValue(), '仅第二条评审')
    await injectFailure('/' + current.id)
    await routeTo(current.id)
    await button('重新读取服务器').waitFor()
    assert.equal(await body.count(), 0)
    await button('重新读取服务器').click()
    await selected(current).waitFor()
    assert.equal(await body.inputValue(), '切换前的草稿')
    await injectFailure('')
    await routeTo(second.id)
    await button('重试').waitFor()
    await button('刷新列表').click()
    await selected(second).waitFor()
    assert.equal(await body.inputValue(), '仅第二条评审')
    await routeTo(current.id)
    await selected(current).waitFor()
    await body.fill('最新纪要。')
    await button('返回评审列表').click()
    await button('继续编辑').click()
    assert.equal(await body.inputValue(), '最新纪要。')
    await button('保存纪要草稿').click()
    await page.getByText('纪要草稿已保存，流程未推进。', { exact: true }).waitFor()
    await page.reload()
    await body.waitFor()
    assert.equal(await body.inputValue(), '最新纪要。')
    await button('确认纪要及结论').click()
    await button('取消').click()
    assert.equal((await api('/' + current.id)).status, 'pending')
    await button('确认纪要及结论').click()
    await dialog.getByRole('button', { name: '确认', exact: true }).click()
    await button('编辑会议纪要').waitFor()
    assert.equal((await api('/subjects/' + current.project)).state, 'final')
    await button('任务进度').click()
    await cards.first().waitFor()
    await button('评审项目').click()
    await body.waitFor()
    await button('任务进度').click()
    await button('新建调研任务').click()
    const title = '会议终端兼容性验证' + 'LongName'.repeat(10)
    await dialog.getByLabel('调研名称', { exact: true }).fill(title)
    await button('创建并进入工作台').click()
    await button('创建首个章节').waitFor()
    await page.locator('main').getByRole('button', {name:'任务进度',exact:true}).click()
    await button(title).click()
    await dialog.getByRole('heading', { name: title + ' V1.0', exact: true }).waitFor()
    const created = (await api('/progress')).items.find(r => r.name === title)
    await page.goto(f.url + '/#planning/progress/' + created.id)
    await page.reload()
    await dialog.getByRole('heading', { name: title + ' V1.0', exact: true }).waitFor()
    await dialog.locator('summary').filter({ hasText: '更多设置' }).click()
    await button('调整计划').click()
    await page.getByLabel('计划完成日期', { exact: true }).fill(date(7))
    await button('保存计划').click()
    await page.getByLabel('计划完成日期', { exact: true }).waitFor({ state: 'hidden' })
    await button('关闭任务详情').click()
    await button(title).waitFor()
    assert.equal((await api('/progress/' + created.id)).due, date(7))
    assert.equal(await cards.count(), 13)
    assert.ok(await button(title).evaluate(e => e.clientWidth <= e.closest('li').clientWidth))
    const other = await browser.newContext()
    assert.equal((await other.request.get(f.url + base + '/progress')).status(), 401)
    assert.ok((await other.request.post(f.url + '/platform/login', { headers, data: f.designer })).ok())
    for (const route of ['tasks/' + current.project, 'reviews/' + current.id]) {
      const restricted = await other.newPage()
      await restricted.goto(f.url + '/#planning/' + route)
      await restricted.waitForLoadState('networkidle')
      assert.equal(await restricted.getByText(current.name, { exact: true }).count(), 0)
      await restricted.close()
    }
    await other.close()
    assert.deepEqual(errors, [])
    console.log('任务与评审联动、双主题布局、材料预览、草稿、离开保护及二次确认通过')
  } finally {
    await browser.close()
  }
}
verify().catch(error => { console.error(error); process.exitCode = 1 })
