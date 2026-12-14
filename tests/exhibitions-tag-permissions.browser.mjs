/* Disposable synthetic accounts & exhibitions only. No production data touched. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROOT = process.cwd()
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PYTHON = process.env.PYTHON312 || '/Users/ebillyibai/.local/bin/python3.12'
const OUT_DIR = path.join(ROOT, 'artifacts/stitch-tmp/exhibitions-tag-20261214')
fs.mkdirSync(OUT_DIR, { recursive: true })

const sleep = ms => new Promise(r => setTimeout(r, ms))

async function startFixture() {
  const infoPath = path.join(os.tmpdir(), `v2-exhibition-tag-info-${process.pid}-${Date.now()}.json`)
  const pyBin = fs.existsSync(PYTHON) ? PYTHON : 'python3.12'
  const proc = spawn(pyBin, ['-B', path.join(ROOT, 'tests/exhibitions_fixture.py'), infoPath], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  await new Promise((resolve, reject) => {
    let out = ''
    let err = ''
    const timer = setTimeout(() => reject(new Error(`fixture timeout: ${err}`)), 15000)
    proc.stdout.on('data', chunk => {
      out += chunk.toString()
      if (out.includes('\n')) {
        clearTimeout(timer)
        resolve()
      }
    })
    proc.stderr.on('data', chunk => { err += chunk.toString() })
    proc.on('exit', code => {
      clearTimeout(timer)
      reject(new Error(`fixture exited ${code}: ${err}`))
    })
  })
  const source = JSON.parse(fs.readFileSync(infoPath, 'utf8'))
  assert.ok(source.data.includes('v2-independent-exhibitions-'), 'Must run against isolated temp fixture')
  return { proc, source, infoPath }
}

async function startChrome(width = 1440, height = 900) {
  const userDataDir = fs.mkdtempSync('/tmp/v2-exhibitions-tag-chrome-')
  const proc = spawn(CHROME, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `--window-size=${width},${height}`,
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] })

  const wsUrl = await new Promise((resolve, reject) => {
    let err = ''
    const timer = setTimeout(() => reject(new Error(`Chrome CDP timeout: ${err}`)), 15000)
    proc.stderr.on('data', chunk => {
      err += chunk.toString()
      const m = err.match(/DevTools listening on (ws:\/\/[^\s]+)/)
      if (m) {
        clearTimeout(timer)
        resolve(m[1])
      }
    })
    proc.on('exit', code => {
      clearTimeout(timer)
      reject(new Error(`Chrome exited ${code}: ${err}`))
    })
  })

  const port = new URL(wsUrl).port
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  const pageTarget = targets.find(t => t.type === 'page') || targets[0]
  assert.ok(pageTarget?.webSocketDebuggerUrl)

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve)
    ws.addEventListener('error', reject)
  })

  let nextId = 1
  const pending = new Map()
  const runtimeErrors = []
  ws.addEventListener('message', ev => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message))
      else resolve(msg.result)
    } else if (msg.method === 'Runtime.exceptionThrown') {
      runtimeErrors.push(msg.params?.exceptionDetails?.text || JSON.stringify(msg.params))
    }
  })

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Network.enable')
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })

  const evalJs = async expression => {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) {
      throw new Error(`Eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`)
    }
    return res.result?.value
  }

  const waitFor = async (predicateExpr, timeoutMs = 12000) => {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      const ok = await evalJs(`Boolean(${predicateExpr})`)
      if (ok) return true
      await sleep(120)
    }
    throw new Error(`Timeout waiting for: ${predicateExpr}`)
  }

  const navigate = async url => {
    await send('Page.navigate', { url })
    await sleep(450)
  }

  const screenshot = async name => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(path.join(OUT_DIR, name), Buffer.from(data, 'base64'))
  }

  const setViewport = async (w, h = 900) => {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 })
    await sleep(180)
  }

  const setDark = async dark => {
    await evalJs(`document.documentElement.classList.toggle('dark', ${dark ? 'true' : 'false'})`)
    await sleep(150)
  }

  const checkOverflow = async label => {
    const res = await evalJs(`({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth })`)
    assert.ok(res.scrollWidth <= res.innerWidth + 1, `${label}: horizontal overflow ${res.scrollWidth} > ${res.innerWidth}`)
  }

  const login = async (url, creds) => {
    await navigate(url + '/')
    const status = await evalJs(`(async () => {
      const r = await fetch('/platform/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(${JSON.stringify(creds)}),
      })
      return r.status
    })()`)
    assert.equal(status, 200, `Login failed for ${creds.login}: ${status}`)
    await navigate('about:blank')
  }

  const logout = async () => {
    await evalJs(`fetch('/platform/logout', { method: 'POST' })`)
    await sleep(150)
  }

  const close = async () => {
    ws.close()
    const exited = new Promise(resolve => proc.once('exit', resolve))
    proc.kill('SIGTERM')
    await Promise.race([exited, sleep(3000)])
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }

  return { evalJs, waitFor, navigate, screenshot, setViewport, setDark, checkOverflow, login, logout, runtimeErrors, close }
}

async function setInputValue(chrome, selector, value) {
  const ok = await chrome.evalJs(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return false
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
    setter.call(el, ${JSON.stringify(value)})
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  })()`)
  assert.ok(ok, `Input not found: ${selector}`)
}

async function main() {
  const { proc, source, infoPath } = await startFixture()
  const chrome = await startChrome(1440, 900)
  try {
    // 1. Admin on /#planning/exhibitions
    await chrome.login(source.url, source.admin)
    await chrome.navigate(source.url + '/#planning/exhibitions')
    await chrome.waitFor(`document.querySelector('input[aria-label="展会月份"]')`)
    await setInputValue(chrome, 'input[aria-label="展会月份"]', '2026-12')
    await chrome.waitFor(`document.body.innerText.includes('合成展会01')`)

    const adminChecks = await chrome.evalJs(`(async () => {
      const header = document.querySelector('.planning-page header')
      const text = header ? header.innerText : ''
      const maintainersStatus = (await fetch('/platform/v2/exhibitions/maintainers')).status
      const templateStatus = (await fetch('/platform/v2/exhibitions/import-template')).status
      return {
        hasMaintainersBtn: text.includes('维护人员'),
        hasDownloadTemplate: text.includes('下载导入模板'),
        hasTopics: text.includes('专题管理'),
        hasImport: text.includes('导入 Excel'),
        hasCreate: text.includes('新增展会'),
        maintainersStatus,
        templateStatus,
      }
    })()`)
    assert.deepEqual(adminChecks, {
      hasMaintainersBtn: false,
      hasDownloadTemplate: true,
      hasTopics: true,
      hasImport: true,
      hasCreate: true,
      maintainersStatus: 404,
      templateStatus: 200,
    })

    for (const dark of [false, true]) {
      await chrome.setDark(dark)
      for (const w of [1440, 1024, 390]) {
        await chrome.setViewport(w, 900)
        await chrome.checkOverflow(`exhibitions-admin-${w}-${dark ? 'dark' : 'light'}`)
      }
      await chrome.setViewport(1440, 900)
      await chrome.screenshot(`exhibitions-admin-${dark ? 'dark' : 'light'}.png`)
    }
    await chrome.setDark(false)

    // 2. Ordinary planner (tags: ['企划']) on /#planning/exhibitions: pure read-only
    await chrome.logout()
    await chrome.login(source.url, source.reader)
    await chrome.navigate(source.url + '/#planning/exhibitions')
    await chrome.waitFor(`document.querySelector('input[aria-label="展会月份"]')`)
    await setInputValue(chrome, 'input[aria-label="展会月份"]', '2026-12')
    await chrome.waitFor(`document.body.innerText.includes('合成展会01')`)

    const readerChecks = await chrome.evalJs(`(async () => {
      const header = document.querySelector('.planning-page header')
      const text = header ? header.innerText : ''
      const templateStatus = (await fetch('/platform/v2/exhibitions/import-template')).status
      const hasSelectAll = Boolean(document.querySelector('[aria-label="选择当前页全部记录"]'))
      const hasDeleteBtn = Boolean(document.querySelector('button[aria-label^="删除展会"]'))
      return {
        hasMaintainersBtn: text.includes('维护人员'),
        hasDownloadTemplate: text.includes('下载导入模板'),
        hasTopics: text.includes('专题管理'),
        hasImport: text.includes('导入 Excel'),
        hasCreate: text.includes('新增展会'),
        hasSelectAll,
        hasDeleteBtn,
        templateStatus,
      }
    })()`)
    assert.deepEqual(readerChecks, {
      hasMaintainersBtn: false,
      hasDownloadTemplate: false,
      hasTopics: false,
      hasImport: false,
      hasCreate: false,
      hasSelectAll: false,
      hasDeleteBtn: false,
      templateStatus: 403,
    })
    await chrome.screenshot('exhibitions-reader-light.png')

    // 3. Admin in 人员管理: verify 展会 tag filter, grant 展会 to 合成查看者, create solo 展会 local account
    await chrome.logout()
    await chrome.login(source.url, source.admin)
    await chrome.navigate(source.url + '/#planning/overview')
    await chrome.waitFor(`Array.from(document.querySelectorAll('button')).some(b => b.textContent?.trim() === '人员管理')`)
    await chrome.evalJs(`Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === '人员管理').click()`)
    await chrome.waitFor(`document.body.innerText.includes('合成查看者')`)

    // Open 合成查看者 profile -> 平台权限 -> 编辑平台权限 -> check 展会 -> verify 展会管理 preview -> save
    await chrome.evalJs(`document.querySelector('button[aria-label="查看 合成查看者 资料"]').click()`)
    await chrome.waitFor(`document.querySelector('.personnel-profile-sheet')`)
    await chrome.evalJs(`Array.from(document.querySelectorAll('.personnel-profile-sheet button')).find(b => b.textContent?.trim() === '编辑平台权限').click()`)
    await chrome.waitFor(`Array.from(document.querySelectorAll('.personnel-profile-sheet label')).some(l => l.textContent?.trim() === '展会')`)
    await chrome.evalJs(`Array.from(document.querySelectorAll('.personnel-profile-sheet label')).find(l => l.textContent?.trim() === '展会').click()`)
    await chrome.waitFor(`document.querySelector('.personnel-profile-sheet').innerText.includes('展会管理')`)
    await chrome.screenshot('personnel-grant-tag-light.png')
    await chrome.setDark(true)
    await chrome.screenshot('personnel-grant-tag-dark.png')
    await chrome.setDark(false)

    await chrome.evalJs(`Array.from(document.querySelectorAll('.personnel-profile-sheet button')).find(b => b.textContent?.trim() === '保存权限').click()`)
    await chrome.waitFor(`document.querySelector('.personnel-profile-footer')?.textContent?.includes('平台本地账号')`)
    await chrome.evalJs(`document.querySelector('button[aria-label="关闭人员资料"]').click()`)
    await chrome.waitFor(`!document.querySelector('.personnel-profile-sheet')`)

    // Create a local account with ONLY 展会 tag and verify live preview
    await chrome.evalJs(`Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === '新增本地账号').click()`)
    await chrome.waitFor(`document.querySelector('[role="dialog"] input[aria-label="登录账号"]')`)
    await setInputValue(chrome, '[role="dialog"] input[aria-label="姓名"]', '合成展会专员')
    await setInputValue(chrome, '[role="dialog"] input[aria-label="登录账号"]', 'expo-only')
    await setInputValue(chrome, '[role="dialog"] input[aria-label="初始密码"]', 'ExpoPass#2026!')
    await chrome.evalJs(`(() => {
      const labels = Array.from(document.querySelectorAll('[role="dialog"] label'))
      const zh = labels.find(l => l.textContent?.trim() === '展会')
      if (zh) zh.click()
    })()`)
    await chrome.waitFor(`document.querySelector('[role="dialog"]').innerText.includes('产品企划中心、底层能力中心、AI调度中心、展会管理')`)
    await chrome.evalJs(`Array.from(document.querySelectorAll('[role="dialog"] button')).find(b => b.textContent?.trim() === '创建本地账号').click()`)
    await chrome.waitFor(`!document.querySelector('[role="dialog"]') && document.body.innerText.includes('合成展会专员')`)

    for (const dark of [false, true]) {
      await chrome.setDark(dark)
      for (const w of [1440, 1024, 390]) {
        await chrome.setViewport(w, 900)
        await chrome.checkOverflow(`people-${w}-${dark ? 'dark' : 'light'}`)
      }
    }
    await chrome.setDark(false)
    await chrome.setViewport(1440, 900)

    // 4. Upgraded ordinary user (企划 + 展会) re-logs in -> can download template, create & delete exhibition
    await chrome.logout()
    await chrome.login(source.url, source.reader)
    await chrome.navigate(source.url + '/#planning/exhibitions')
    await chrome.waitFor(`document.querySelector('input[aria-label="展会月份"]')`)
    await setInputValue(chrome, 'input[aria-label="展会月份"]', '2026-12')
    await chrome.waitFor(`document.body.innerText.includes('合成展会01')`)

    const mgrChecks = await chrome.evalJs(`(async () => {
      const header = document.querySelector('.planning-page header')
      const text = header ? header.innerText : ''
      const templateStatus = (await fetch('/platform/v2/exhibitions/import-template')).status
      return {
        hasMaintainersBtn: text.includes('维护人员'),
        hasDownloadTemplate: text.includes('下载导入模板'),
        hasTopics: text.includes('专题管理'),
        hasImport: text.includes('导入 Excel'),
        hasCreate: text.includes('新增展会'),
        templateStatus,
      }
    })()`)
    assert.deepEqual(mgrChecks, {
      hasMaintainersBtn: false,
      hasDownloadTemplate: true,
      hasTopics: true,
      hasImport: true,
      hasCreate: true,
      templateStatus: 200,
    })

    // Create exhibition via UI dialog
    await chrome.evalJs(`Array.from(document.querySelectorAll('.planning-page header button')).find(b => b.textContent?.includes('新增展会')).click()`)
    await chrome.waitFor(`document.querySelector('[role="dialog"] form')`)
    await chrome.evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]')
      const fill = (labelStartsWith, val) => {
        const label = Array.from(dlg.querySelectorAll('label')).find(l => l.textContent?.trim().startsWith(labelStartsWith))
        const input = label?.querySelector('input')
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(input, val)
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.dispatchEvent(new Event('change', { bubbles: true }))
      }
      fill('展会名称', '合成展会管理员新建展')
      fill('展会展馆', '深圳会展中心')
      fill('开始日期', '2026-12-18')
      fill('结束日期', '2026-12-20')
    })()`)
    await chrome.evalJs(`Array.from(document.querySelectorAll('[role="dialog"] button')).find(b => b.textContent?.trim() === '保存展会').click()`)
    await chrome.waitFor(`!document.querySelector('[role="dialog"]')`)
    await setInputValue(chrome, 'input[aria-label="搜索展会"]', '合成展会管理员新建展')
    await chrome.waitFor(`document.body.innerText.includes('合成展会管理员新建展')`)
    await chrome.screenshot('exhibitions-manager-light.png')

    // Delete exhibition via UI dialog
    await chrome.evalJs(`document.querySelector('button[aria-label="删除展会 合成展会管理员新建展"]').click()`)
    await chrome.waitFor(`Array.from(document.querySelectorAll('[role="dialog"] button')).some(b => b.textContent?.trim() === '确认删除')`)
    await chrome.evalJs(`Array.from(document.querySelectorAll('[role="dialog"] button')).find(b => b.textContent?.trim() === '确认删除').click()`)
    await chrome.waitFor(`!document.querySelector('[role="dialog"]') && !document.body.innerText.includes('合成展会管理员新建展')`)

    // 5. Solo 展会 tag user logs in, changes initial password, and accesses exhibitions with full management UI
    await chrome.logout()
    await chrome.login(source.url, { login: 'expo-only', password: 'ExpoPass#2026!' })
    await chrome.navigate(source.url + '/')
    const pwdStatus = await chrome.evalJs(`(async () => {
      const r = await fetch('/platform/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ old_password: 'ExpoPass#2026!', password: 'ExpoPass#2026!New' }),
      })
      return r.status
    })()`)
    assert.equal(pwdStatus, 200)
    await chrome.login(source.url, { login: 'expo-only', password: 'ExpoPass#2026!New' })
    await chrome.navigate(source.url + '/#planning/exhibitions')
    await chrome.waitFor(`document.querySelector('input[aria-label="展会月份"]')`)
    await setInputValue(chrome, 'input[aria-label="展会月份"]', '2026-12')
    await chrome.waitFor(`document.body.innerText.includes('合成展会01')`)
    const soloChecks = await chrome.evalJs(`(() => {
      const text = document.querySelector('.planning-page header')?.innerText || ''
      return {
        hasMaintainersBtn: text.includes('维护人员'),
        hasDownloadTemplate: text.includes('下载导入模板'),
        hasCreate: text.includes('新增展会'),
      }
    })()`)
    assert.deepEqual(soloChecks, { hasMaintainersBtn: false, hasDownloadTemplate: true, hasCreate: true })

    assert.deepEqual(chrome.runtimeErrors, [])
    const summary = {
      passed: true,
      temporaryOnly: true,
      errors: chrome.runtimeErrors,
      themes: ['light', 'dark'],
      widths: [1440, 1024, 390],
      checks: [
        'admin has no 维护人员 button and /maintainers returns 404',
        'ordinary planner is strictly read-only without 下载导入模板 (403)',
        'personnel profile edit & local account create support 展会 tag and 展会管理 preview',
        'upgraded user (企划+展会) downloads template (200), creates and deletes exhibition via UI',
        'solo 展会-tag user accesses 产品企划中心/展会情况 with full management controls',
        'light & dark themes zero horizontal overflow across 1440/1024/390',
      ],
    }
    fs.writeFileSync(path.join(OUT_DIR, 'validation.json'), JSON.stringify(summary, null, 2))
    console.log(JSON.stringify(summary))
  } finally {
    await chrome.close()
    proc.kill('SIGTERM')
    fs.rmSync(infoPath, { force: true })
  }
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
