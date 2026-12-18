// Run only against tests/serve.py, with a temporary fixture and screenshot folder.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')

async function main() {
  const fixture = JSON.parse(fs.readFileSync(process.argv[2]))
  assert.ok(fixture.data.includes('v2-independent-'))
  const shots = process.argv[3]
  fs.mkdirSync(shots, { recursive: true })
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  })
  const failures = []
  try {
    for (const role of ['planner', 'designer', 'admin']) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' })
      const page = await context.newPage()
      page.setDefaultTimeout(10000)
      page.on('pageerror', error => failures.push(error.message))
      page.on('request', req => {
        const url = new URL(req.url())
        if (/^\/(?:v2\/)?(?:ai\/|platform\/runner\/|scheduler\.html)/.test(url.pathname)) failures.push(url.pathname)
      })
      const signedOut = page.waitForResponse(res => new URL(res.url()).pathname === '/platform/session')
      await page.goto(fixture.url + (role === 'designer' ? '/' : '/v2/#ai/worksite'))
      assert.equal((await signedOut).status(), 401)
      if (role === 'designer') {
        await page.evaluate(() => { location.hash = '#ai/runner' })
        page.on('request', req => {
          if (new URL(req.url()).pathname === '/platform/v2/work-overview') failures.push('unexpected planning request')
        })
      }
      await page.getByLabel('账号', { exact: true }).fill(fixture[role].login)
      await page.getByLabel('密码', { exact: true }).fill(fixture[role].password)
      await page.getByRole('button', { name: '登录', exact: true }).click()
      page.on('console', message => { if (message.type() === 'error') failures.push(message.text()) })
      const destination = role === 'designer' ? '#capabilities/table' : '#planning/overview'
      const heading = role === 'designer' ? '表格组件' : '数据总览'
      const check = async () => {
        await page.waitForURL(url => url.hash === destination)
        await page.getByRole('heading', { name: heading, exact: true, level: 1 }).waitFor()
        assert.equal(await page.locator('h1:visible').count(), 1)
        assert.equal(await page.locator('iframe').count(), 0)
        assert.doesNotMatch(await page.locator('body').innerText(), /AI\s*调度中心/)
      }
      await check()
      const session = await (await context.request.get(fixture.url + '/platform/session')).json()
      assert.ok(!session.modules.includes('ai'))
      for (const view of ['collab','artifacts','templates','runner','stats','settings']) {
        await page.evaluate(view => { location.hash = '#ai/' + view }, view)
        await check()
      }
      await page.goto(fixture.url + '/?legacy#ai/old')
      await check()
      await page.reload()
      await check()
      if (role === 'planner') {
        for (const dark of [false, true]) {
          if (dark) await page.getByRole('button', { name: '切换到深色' }).click()
          for (const width of [1440, 1024, 390]) {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 960 })
            await page.getByRole('button', { name: '刷新数据总览', disabled: false }).waitFor()
            await page.evaluate(() => document.fonts.ready)
            await page.waitForTimeout(350)
            assert.equal(await page.evaluate(() => document.documentElement.classList.contains('dark')), dark)
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
            await page.screenshot({ path: path.join(shots, (dark ? 'dark-' : 'light-') + width + '.png'), animations: 'disabled' })
          }
        }
        await page.setViewportSize({width:1440, height:960})
        await page.getByRole('radio', {name:'底层能力'}).click()
        await page.getByRole('heading', {name:'表格组件', level:1}).waitFor()
        await page.getByRole('radio', {name:'产品企划中心'}).click()
        await page.getByRole('button', {name:'能力广场', exact:true}).click()
        await page.waitForURL(url => url.hash === '#hub/square')
        await page.getByRole('button', {name:'任务进度', exact:true}).click()
        await page.waitForURL(url => url.hash === '#planning/tasks')
      }
      if (role === 'admin') {
        await page.getByRole('button', {name:'人员管理', exact:true}).click()
        await page.getByText('隔离管理员', {exact:true}).last().waitFor()
        await page.getByRole('button', {name:'新增本地账号', exact:true}).click()
        const dialog = page.getByRole('dialog')
        await dialog.waitFor()
        await dialog.getByText('企划', {exact:true}).click()
        assert.match(await dialog.innerText(), /产品企划中心、底层能力中心/)
        assert.doesNotMatch(await dialog.innerText(), /AI\s*调度中心/)
        await page.screenshot({path:path.join(shots, 'personnel.png'), animations:'disabled'})
        await dialog.getByLabel('姓名').fill('隔离未保存')
        const before = page.url()
        await page.evaluate(() => { location.hash = '#ai/runner' })
        await page.getByRole('button', {name:'继续编辑'}).click()
        await page.waitForURL(before)
        assert.equal(await dialog.getByLabel('姓名').inputValue(), '隔离未保存')
        await page.evaluate(() => { location.hash = '#ai/runner' })
        await page.getByRole('button', {name:'放弃修改'}).click()
        await check()
      }
      await context.close()
      console.log(role, destination, 'OK')
    }
    assert.deepEqual(failures, [])
    assert.ok(!fs.existsSync(path.join(fixture.data, 'ai')))
  } finally {
    await browser.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
