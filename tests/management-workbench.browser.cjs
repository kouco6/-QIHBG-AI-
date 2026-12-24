// Run with an isolated tests/serve.py --dossiers fixture and PLAYWRIGHT_MODULE.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')

async function run(browser, fixture) {
  const { url } = fixture
  assert.ok(fixture.data.includes('v2-independent-') && /^http:\/\/127\.0\.0\.1:\d+$/.test(url))
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  await context.route('**/*', route => new URL(route.request().url()).origin === url ? route.continue() : route.abort())
  const headers = { Origin: url }
  async function login(client, account) {
    const { login, password } = fixture[account]
    assert.ok((await client.request.post(url + '/platform/login', { headers, data: { login, password, remember: false } })).ok())
  }
  const owner = await browser.newContext()
  await login(owner, 'planner')
  await login(context, 'admin')
  async function api(path, data, client = context) {
    const response = await client.request.fetch(url + '/platform/v2/' + path, { headers, method: data ? 'POST' : 'GET', data })
    assert.ok(response.ok(), path + ' ' + response.status())
    return response.json()
  }
  const label = '隔离企划' + Date.now()
  const { project } = await api('reviews/tasks', { name: label, kind: 'planning', type: 'single',
    templateId: 'system-v4', themePackId: 'builtin-tech-blue', link: null }, owner)
  const projectPath = 'planning-center/projects/' + project
  const page = await context.newPage()
  page.setDefaultTimeout(45000)
  const button = name => page.getByRole('button', { name, exact: true }).first()
  const click = name => page.getByText(name, { exact: true }).first().click()
  const back = button('返回数据管控')
  const stored = () => page.evaluate(() => sessionStorage.getItem('qihbg:data-control:workbench') !== null)
  const taskList = url + '/#management/data-control/tasks'
  async function edit() {
    await page.goto(taskList)
    await click(label)
    await button('打开内容编辑').click()
    await back.waitFor()
    await click('内容替换')
    const input = page.locator('.pc-flat-group').filter({ hasText: '页面标题' }).locator('input:visible').first()
    await input.waitFor()
    return input
  }
  const saves = []
  const isSave = r => r.method() === 'POST' && decodeURIComponent(r.url()).includes(projectPath + '/sections/')
  const proxy = '/data-control/workbench/' + project + '/proxy?'
  page.on('request', r => { if (isSave(r)) saves.push(r.url().includes(proxy)) })
  const input = await edit()
  const original = page.url()
  const retry = '隔离保存重试'
  await page.route('**/*', async route => {
    if (!isSave(route.request())) return route.fallback()
    await route.fulfill({ status: 503, json: { error: '隔离模拟保存失败' } })
  })
  await input.fill(retry)
  await back.click()
  await page.getByText('隔离模拟保存失败', { exact: false }).first().waitFor()
  assert.equal(page.url(), original)
  assert.equal(await input.inputValue(), retry)
  assert.ok(await stored() && await back.isVisible())
  await page.unroute('**/*')
  const gate = Promise.withResolvers()
  const sent = page.waitForRequest(isSave)
  await page.route('**/*', async route => {
    if (isSave(route.request())) await gate.promise
    await route.fallback()
  })
  await back.click()
  await sent
  await back.click()
  assert.equal(page.url(), original)
  assert.ok(await stored())
  gate.resolve()
  await page.locator('#dc-title').waitFor()
  assert.equal(await stored(), false)
  assert.deepEqual(saves, [true, true])
  const detail = await api(projectPath, undefined, owner)
  assert.ok(detail.sections.some(s => s.title === retry))
  console.log('PASS 保存失败留页、延迟重试、连点返回、负责人读取新稿')

  await edit()
  await page.reload()
  await back.waitFor()
  await click('内容替换')
  await input.fill('浏览器后退保存')
  const saved = page.waitForResponse(r => isSave(r.request()) && r.ok())
  await page.goBack()
  await saved
  await page.locator('#dc-title').waitFor()
  assert.ok(saves.every(Boolean))
  assert.equal(await stored(), false)
  assert.ok((await api(projectPath, undefined, owner)).sections.some(s => s.title === '浏览器后退保存'))
  console.log('PASS 同一管理员刷新、后退保存、退出管理')

  async function ordinaryReviews() {
    const response = page.waitForResponse(r => decodeURIComponent(r.url()).endsWith('/platform/v2/reviews'))
    await click('评审项目')
    const list = await response
    assert.equal(list.url(), url + '/platform/v2/reviews')
    assert.equal(list.status(), 200)
    assert.equal(await stored(), false)
    assert.equal(await back.count(), 0)
  }
  await edit()
  await click('竞品跑分表')
  await button('新建跑分表').waitFor()
  await ordinaryReviews()
  console.log('PASS 跨模块进入普通评审没有管理代理')

  await edit()
  await button('返回').click()
  await button('前往任务进度新建企划').waitFor()
  assert.equal(await stored(), false)
  await ordinaryReviews()
  console.log('PASS 编辑器内部返回清理管理状态')

  const historyLabel = '隔离历史' + Date.now()
  const { project: historyId } = await api('reviews/tasks', { name: historyLabel, kind: 'planning', type: 'single',
    templateId: 'blank', themePackId: 'builtin-tech-blue', link: null }, owner)
  const path = 'planning-center/projects/' + historyId
  async function title(text) {
    let current = await api(path, undefined, owner)
    if (!current.sections.length) current = await api(path + '/sections',
      { action: 'create', title: text, revision: current.revision }, owner)
    const section = current.sections[0]
    await api(path + '/sections/' + section.id, { title: text, revision: section.revision }, owner)
  }
  async function operate(action, params = {}) {
    const { preflightId } = await api('data-control/operations/preflight', { action, targetIds: [historyId], params })
    const { executionId } = await api('data-control/operations', { requestId: crypto.randomUUID(), preflightId, reason: '隔离验证' })
    for (let i = 0; i < 60; i++) {
      const { status } = await api('data-control/executions/' + executionId)
      if (status === 'completed') return
      assert.notEqual(status, 'failed', action)
      await page.waitForTimeout(250)
    }
    assert.fail('操作超时 ' + action)
  }
  await title('初始版本')
  await operate('submit_review')
  await page.goto(taskList)
  await click(historyLabel)
  await button('打开内容编辑').click()
  const scoped = page.waitForResponse(r => r.url().includes('/workbench/' + historyId + '/proxy?') &&
    /\/reviews\/[a-f0-9]+$/.test(decodeURIComponent(r.url())))
  await button('查看评审').click()
  assert.ok((await scoped).ok())
  assert.ok(await back.isVisible())
  await ordinaryReviews()
  console.log('PASS 任务内评审走指定任务代理，侧栏评审恢复普通身份')
  for (const disposition of ['final', 'end']) {
    await operate('review_decision', { minutes: { date: '2026-12-14', attendees: '临时评审',
      body: '隔离评审', outcome: 'pass', disposition } })
  }
  await operate('reopen')
  await title('新一轮当前稿')
  async function openHistory(sync) {
    await page.goto(taskList)
    await click(historyLabel)
    await click('内容与版本')
    await button('修改旧版本内容').click()
    await page.getByPlaceholder('说明为什么修改这个版本').fill('隔离历史修订')
    if (sync) await page.getByText('同时更新到正式成果', { exact: false }).first().click()
    const loaded = page.waitForResponse(r => r.url().includes('/workbench/' + historyId + '/proxy?') &&
      decodeURIComponent(r.url()).includes(path + '&versionId='))
    await button('保存修改').click()
    assert.equal((await (await loaded).json()).sections[0].title, '初始版本')
    await back.waitFor()
  }
  await openHistory(false)
  await ordinaryReviews()
  assert.equal((await api(path, undefined, owner)).sections[0].title, '新一轮当前稿')
  assert.equal((await api('reviews/progress/' + historyId, undefined, owner)).subject.version, 'V2.0')
  console.log('PASS 从历史编辑进入评审后，当前稿及 V2.0 不变')

  await openHistory(true)
  await click('内容替换')
  const edited = '仅修订第一版'
  await input.fill(edited)
  const revision = '**/data-control/versions/*/revise'
  await page.route(revision, route => route.fulfill({ status: 503, json: { error: '隔离模拟成果同步失败' } }), { times: 1 })
  await back.click()
  await page.getByText('隔离模拟成果同步失败').waitFor()
  assert.ok(await stored() && await back.isVisible())
  assert.equal(await input.inputValue(), edited)
  const historical = await api('data-control/workbench/' + historyId + '?versionId=' + historyId + ':1.0')
  assert.equal(historical.content.sections[0].title, edited)
  const submitted = page.waitForResponse(revision)
  await back.click()
  const result = await submitted
  assert.equal(result.status(), 202)
  assert.equal(result.request().postDataJSON().content.sections[0].title, edited)
  await page.locator('#dc-title').waitFor()
  assert.equal(await stored(), false)
  assert.equal((await api(path, undefined, owner)).sections[0].title, '新一轮当前稿')
  console.log('PASS 成果同步失败保留历史编辑，重试提交最新修订，不影响当前稿')

  const legacyLabel = '隔离旧调研' + Date.now()
  const { taskId } = await api('data-control/tasks', { requestId: crypto.randomUUID(),
    title: legacyLabel, ownerId: fixture.planner.id, kind: 'research', category: 'single' })
  await page.goto(taskList)
  await page.reload()
  await click(legacyLabel)
  await button('打开内容编辑').click()
  const editor = page.locator('[contenteditable="true"][role="textbox"]').first()
  await editor.click()
  await page.keyboard.insertText('隔离代管调研稿')
  await back.click()
  await page.locator('#dc-title').waitFor()
  assert.equal(await stored(), false)
  assert.ok(JSON.stringify((await api('data-control/workbench/' + taskId)).content).includes('隔离代管调研稿'))
  console.log('PASS 旧调研编辑后立即返回，管理员代存成功')

  await edit()
  await button('打开用户菜单').click()
  const signedOut = page.waitForResponse(url + '/platform/logout')
  await page.getByRole('menuitem', { name: '退出' }).click()
  assert.ok((await signedOut).ok())
  await page.getByRole('heading', { name: '登录', exact: true }).waitFor()
  assert.equal(await back.count(), 0)
  assert.equal(await stored(), false)
  await login(context, 'planner')
  await page.reload()
  await click('内容替换')
  assert.equal(await back.count(), 0)
  assert.equal(await stored(), false)
  console.log('PASS 退出登录、负责人重新登录无残留')
}

;(async () => {
  const fixture = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  try { await run(browser, fixture) } finally { await browser.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
