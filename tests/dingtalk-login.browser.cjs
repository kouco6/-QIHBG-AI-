/* Synthetic provider + isolated accounts only; no real DingTalk authorization. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { once } = require('node:events')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')

;(async () => {
  const fixture = spawn(process.env.PYTHON || 'python3.12', ['-B', path.join(__dirname, 'dingtalk_fixture.py')], { stdio: ['ignore', 'pipe', 'inherit'] })
  let browser
  const output = path.resolve(__dirname, '../artifacts/dingtalk-login-20261211')
  fs.mkdirSync(output, { recursive: true })
  try {
    const lines = createInterface({ input: fixture.stdout })
    const [line] = await Promise.race([
      once(lines, 'line'),
      once(fixture, 'exit').then(([code]) => { throw new Error('Fixture exited: ' + code) }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Fixture timeout')), 20000).unref()),
    ])
    const source = JSON.parse(line)
    assert.ok(source.data.includes('v2-dingtalk-browser-'))
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    let mode = 'cancelled', visits = 0, lastCallback = ''
    const authorize = async () => {
      await page.locator('#continue').waitFor()
      visits++
      const url = new URL(page.url())
      assert.equal(url.origin, source.provider)
      assert.equal(url.searchParams.get('scope'), 'openid corpid')
      assert.equal(url.searchParams.get('corpId'), 'corp-test')
      const callback = new URL(url.searchParams.get('redirect_uri'))
      callback.searchParams.set('state', url.searchParams.get('state'))
      if (mode === 'cancelled') callback.searchParams.set('error', 'access_denied')
      else callback.searchParams.set('authCode', mode === 'foreign' ? 'foreign-code' : 'synthetic-code')
      lastCallback = callback.href
      await page.locator('#continue').evaluate((element, href) => { element.href = href }, callback.href)
      await page.locator('#continue').click()
    }
    await page.goto(source.url)
    const scan = page.getByRole('button', { name: '钉钉扫码登录', exact: true })
    await scan.waitFor()
    for (const dark of [false, true]) {
      await page.evaluate(value => document.documentElement.classList.toggle('dark', value), dark)
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 })
        assert.ok(await scan.isVisible())
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        const colors = await scan.evaluate(element => {
          const css = getComputedStyle(element)
          return { fg: css.color, bg: css.backgroundColor }
        })
        assert.notEqual(colors.fg, colors.bg)
        await page.screenshot({ path: output + '/login-' + width + '-' + (dark ? 'dark' : 'light') + '.png' })
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 })
    await scan.focus()
    assert.ok(await scan.evaluate(element => element === document.activeElement))
    await scan.press('Enter')
    await authorize()
    await page.getByRole('alert').filter({ hasText: '已取消钉钉授权' }).waitFor()
    assert.ok(!page.url().includes('dingtalk_error'))
    mode = 'foreign'
    await scan.click()
    await authorize()
    await page.getByRole('alert').filter({ hasText: '请使用本企业' }).waitFor()
    mode = 'success'
    await page.getByRole('checkbox', { name: '保持登录' }).check()
    let sessionReads = 0
    const countSession = request => { if (new URL(request.url()).pathname === '/platform/session') sessionReads++ }
    page.on('request', countSession)
    await scan.click()
    await authorize()
    await page.locator('#work-overview h1').waitFor({ state: 'visible' })
    page.off('request', countSession)
    assert.equal(sessionReads, 1)
    const account = await (await context.request.get(source.url + '/platform/session')).json()
    assert.equal(account.role, 'user')
    assert.deepEqual(account.tags, ['企划'])
    assert.equal(account.must_change_password, false)
    const cookie = (await context.cookies()).find(cookie => cookie.name === 'bg_platform_session')
    assert.ok(cookie.httpOnly)
    assert.ok(cookie.expires > Date.now() / 1000 + 6 * 24 * 60 * 60)
    assert.equal((await context.request.get(source.url + '/platform/accounts')).status(), 403)
    assert.equal((await context.request.post(source.url + '/platform/logout', { headers: { Origin: source.url } })).status(), 200)
    await page.goto(lastCallback)
    await page.getByRole('alert').filter({ hasText: '已过期或校验失败' }).waitFor()
    assert.equal((await context.request.get(source.url + '/platform/session')).status(), 401)
    await scan.click()
    await authorize()
    await page.waitForFunction(async () => (await fetch('/platform/session')).ok)
    const repeated = await (await context.request.get(source.url + '/platform/session')).json()
    assert.equal(repeated.id, account.id)
    assert.equal((await context.request.post(source.url + '/platform/logout', { headers: { Origin: source.url } })).status(), 200)
    await page.goto(source.url)
    await page.getByRole('textbox', { name: '账号', exact: true }).fill('fixture-admin')
    await page.getByLabel('密码', { exact: true }).fill('fixture-new-password')
    const passwordLogin = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/platform/login')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    const passwordResult = await passwordLogin
    assert.equal(passwordResult.status(), 200, await passwordResult.text())
    await page.waitForFunction(async () => (await (await fetch('/platform/session')).json()).login === 'fixture-admin')
    const original = await (await context.request.get(source.url + '/platform/session')).json()
    assert.equal(original.login, 'fixture-admin')
    assert.equal(original.role, 'admin')
    assert.equal(visits, 4)
    assert.deepEqual(errors, [])
    console.log(JSON.stringify({ passed: true, provider: 'synthetic', viewports: [1440, 390], themes: ['light', 'dark'], coverage: ['keyboard', 'cancel', 'foreign corporation', 'real browser OAuth state cookie', 'registration', 'remember login', 'normal permissions', 'replay rejected', 'same account reused', 'original password login'] }))
  } finally {
    if (browser) await browser.close()
    fixture.kill('SIGTERM')
    if (fixture.exitCode === null) await once(fixture, 'exit')
  }
})().catch(error => { console.error(error); process.exitCode = 1 })
