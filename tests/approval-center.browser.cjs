// Run with tests/serve.py's temporary fixture. The empty queue uses the isolated
// backend. Intercept only the following request scenarios, including decisions.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')

async function verify() {
  const fixture = JSON.parse(fs.readFileSync(process.argv[2]))
  assert.ok(fixture.data.includes('v2-independent-'))
  const output = process.argv[3]
  if (output) fs.mkdirSync(output, { recursive: true })
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  })
  try {
    const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })
    const login = await context.request.post(fixture.url + '/platform/login', {
      headers: { Origin: fixture.url }, data: fixture.admin,
    })
    assert.ok(login.ok())
    const page = await context.newPage()
    const errors = []
    let injectedFailureUrl
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (message.type() !== 'error') return
      // Chromium reports the single injected HTTP 503 as a resource error.
      if (injectedFailureUrl && message.location().url === injectedFailureUrl &&
          /^Failed to load resource: .*\b503\b/.test(message.text())) {
        injectedFailureUrl = undefined
        return
      }
      errors.push(message.text())
    })
    page.setDefaultTimeout(8000)
    const button = name => page.getByRole('button', { name, exact: true })
    const gallery = async name => {
      for (const dark of [false, true]) {
        await page.evaluate(value => document.documentElement.classList.toggle('dark', value), dark)
        for (const width of [1440, 1024, 390]) {
          await page.setViewportSize({ width, height: width === 390 ? 960 : 900 })
          await page.evaluate(() => { window.scrollTo(0, 0) })
          await page.evaluate(() => document.fonts.ready)
          await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth)
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
          assert.equal(await page.locator('h1:visible').count(), 1)
          if (name === 'demo' && width > 640) {
            const actions = page.locator('.approval-decision-buttons')
            assert.ok(await actions.evaluate(el => el.scrollWidth <= el.clientWidth))
          }
          if (output) await page.screenshot({
            path: path.join(output, name + '-' + (dark ? 'dark' : 'light') + '-' + width + '.png'),
            animations: 'disabled',
          })
        }
      }
    }
    await page.goto(fixture.url)
    await button('审核中心').click()
    await page.getByText('暂无任务重启申请').waitFor()
    const items = ['模块化收纳系统调研', '桌面照明产品企划', '轻量出行装备调研', '户外系列配色企划', '居家办公场景调研', '儿童家具系列企划'].map((name, index) => ({
      id: String(index), name, owner_label: { name: ['林乔', '陈昕', '周亦宁'][index % 3] },
      task_kind: index % 2 ? 'planning' : 'research',
      reason: index % 2 ? '更新材料清单和样品规格，补充设计说明。' : '新增用户访谈材料，需要复核原有结论并更新调研报告。',
      created: '2026-12-15T08:00:00Z',
      status: index < 4 ? 'pending' : index === 4 ? 'approved' : 'rejected',
    }))
    const decisions = []
    let failRead = true
    await page.route('**/platform/v2/reviews/requests*', route => {
      if (failRead) {
        failRead = false
        injectedFailureUrl = route.request().url()
        return route.fulfill({ status: 503, json: { message: '合成读取失败' } })
      }
      return route.fulfill({ json: { items } })
    })
    await page.route('**/platform/v2/reviews/requests/*', route => {
      const body = route.request().postDataJSON()
      decisions.push(body)
      items[Number(route.request().url().split('/').pop())].status = body.decision
      return route.fulfill({ json: {} })
    })
    await button('刷新申请').click()
    await page.getByText('合成读取失败').waitFor()
    injectedFailureUrl = undefined
    await button('重试').click()
    await page.getByText('待处理 4').waitFor()
    await gallery('approval')
    await page.setViewportSize({ width: 1440, height: 900 })
    await button('批准').first().click()
    await button('取消').click()
    assert.equal(decisions.length, 0)
    for (const label of ['批准', '驳回']) {
      await button(label).first().click()
      await page.getByRole('dialog').getByRole('textbox').fill('隔离验证')
      await button('确认').click()
      await page.getByText(label === '批准' ? '待处理 3' : '待处理 2').waitFor()
    }
    await button('其他事项演示').click()
    await page.getByText('工作队列').waitFor()
    await page.locator('.capability-action-toast').first().waitFor({ state: 'hidden' })
    await gallery('demo')
    await page.locator('.approval-list-item').first().click()
    await button('退回补充').click()
    await page.getByRole('dialog').getByRole('textbox').fill('补充示例材料')
    await button('确认退回补充').click()
    await button('返回事项列表').click()
    await page.setViewportSize({ width: 1440, height: 900 })
    const search = page.getByLabel('搜索事项、申请人或编号')
    await search.fill('没有匹配的合成事项')
    await button('清除筛选').click()
    await page.locator('.approval-detail-title-line').waitFor()
    await button('任务重启审核').click()
    await page.getByText('待处理 2').waitFor()
    assert.deepEqual(decisions, ['approved', 'rejected'].map(decision => ({ decision, note: '隔离验证' })))
    assert.deepEqual(errors, [])
    console.log('审核中心通过，隔离空队列、合成异常与决策、演示隔离、双主题三宽度')
  } finally {
    await browser.close()
  }
}

verify().catch(error => { console.error(error); process.exitCode = 1 })
