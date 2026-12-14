import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PYTHON = process.env.PYTHON312 || '/Users/ebillyibai/.local/bin/python3.12'
const OUT_DIR = path.join(ROOT, 'artifacts/stitch-tmp/planning-directory-templates-20261211')
fs.mkdirSync(OUT_DIR, { recursive: true })

const sleep = ms => new Promise(r => setTimeout(r, ms))

async function startFixture() {
  const pyBin = fs.existsSync(PYTHON) ? PYTHON : 'python3.12'
  const proc = spawn(pyBin, [path.join(ROOT, 'tests/serve.py')], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const fixturePath = await new Promise((resolve, reject) => {
    let out = ''
    let err = ''
    const timer = setTimeout(() => reject(new Error(`serve.py timeout: ${err}`)), 15000)
    proc.stdout.on('data', chunk => {
      out += chunk.toString()
      const line = out.trim().split('\n')[0]
      if (line && line.endsWith('fixture.json')) {
        clearTimeout(timer)
        resolve(line.trim())
      }
    })
    proc.stderr.on('data', chunk => { err += chunk.toString() })
    proc.on('exit', code => {
      clearTimeout(timer)
      reject(new Error(`serve.py exited ${code}: ${err}`))
    })
  })
  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'))
  assert.ok(fixture.data.includes('v2-independent-'), 'Must run against isolated temp fixture')
  return { proc, fixture }
}

async function startChrome(width = 1440, height = 900) {
  const userDataDir = fs.mkdtempSync('/tmp/v2-dir-tpl-chrome-')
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
  assert.ok(pageTarget?.webSocketDebuggerUrl, 'No page target found')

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

  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })

  await cdp('Page.enable')
  await cdp('Runtime.enable')
  await cdp('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 2, mobile: false,
  })

  const evalJs = async expression => {
    const res = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text)
    }
    return res.result?.value
  }

  const waitFor = async (predicateJs, label, timeoutMs = 15000) => {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      const ok = await evalJs(predicateJs)
      if (ok) return ok
      await sleep(150)
    }
    throw new Error(`waitFor timeout: ${label}`)
  }

  const screenshot = async name => {
    const res = await cdp('Page.captureScreenshot', { format: 'png' })
    const fp = path.join(OUT_DIR, name)
    fs.writeFileSync(fp, Buffer.from(res.data, 'base64'))
    return fp
  }

  const close = () => {
    try { ws.close() } catch { /* ignore */ }
    try { proc.kill('SIGKILL') } catch { /* ignore */ }
    try { fs.rmSync(userDataDir, { recursive: true, force: true }) } catch { /* ignore */ }
  }

  return { cdp, evalJs, waitFor, screenshot, runtimeErrors, close }
}

async function run() {
  const { proc: srvProc, fixture } = await startFixture()
  const browser = await startChrome(1440, 900)
  try {
    const baseUrl = fixture.url

    // 1. Login as temp admin account
    await browser.cdp('Page.navigate', { url: `${baseUrl}/#planning/templates/planning` })
    await browser.waitFor(`Boolean(document.querySelector('input[type="password"]'))`, 'login form')
    const loggedIn = await browser.evalJs(`(async () => {
      const res = await fetch('/platform/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login: ${JSON.stringify(fixture.admin.login)}, password: ${JSON.stringify(fixture.admin.password)} }),
      });
      return res.status;
    })()`)
    assert.equal(loggedIn, 200, 'Admin login should succeed')

    // Reload to enter authenticated shell (Page.navigate to identical hash does not reload)
    await browser.cdp('Page.reload', { ignoreCache: true })
    await browser.waitFor(`document.body.innerText.includes('系统企划 V4.0')`, 'planning directory templates list')
    await sleep(400)

    // 2. Verify sidebar has removed "企划项目" and retains "企划中心" & "模版管理"
    const sidebarCheck = await browser.evalJs(`(() => {
      const navText = document.querySelector('[data-sidebar="sidebar"]')?.innerText || '';
      const overflow = document.documentElement.scrollWidth > window.innerWidth + 2;
      return {
        hasLegacyProjects: navText.includes('企划项目'),
        hasPlanningCenter: navText.includes('企划中心'),
        hasTemplates: navText.includes('模版管理'),
        overflow,
      };
    })()`)
    assert.equal(sidebarCheck.hasLegacyProjects, false, 'Sidebar must NOT contain 企划项目')
    assert.equal(sidebarCheck.hasPlanningCenter, true, 'Sidebar must contain 企划中心')
    assert.equal(sidebarCheck.hasTemplates, true, 'Sidebar must contain 模版管理')
    assert.equal(sidebarCheck.overflow, false, 'No horizontal overflow on list light mode')
    await browser.screenshot('live-light-list.png')

    // 3. Verify legacy #planning/projects hash redirects to #planning/center
    await browser.evalJs(`location.hash = '#planning/projects/fake123'`)
    await browser.waitFor(`location.hash === '#planning/center' && document.body.innerText.includes('新建企划')`, 'redirect legacy projects hash to planning center')

    // 4. Verify TaskProgress page no longer shows "+ 新建企划"
    await browser.evalJs(`location.hash = '#planning/tasks'`)
    await browser.waitFor(`document.body.innerText.includes('任务进度') && document.body.innerText.includes('调研任务')`, 'task progress page')
    const taskCheck = await browser.evalJs(`(() => {
      const btns = [...document.querySelectorAll('button')].map(b => (b.getAttribute('aria-label') || b.innerText || '').trim());
      return {
        hasCreatePlanning: btns.some(t => t.includes('新建企划')),
        hasCreateResearch: btns.some(t => t.includes('新建调研')),
      };
    })()`)
    assert.equal(taskCheck.hasCreatePlanning, false, 'TaskProgress must NOT offer 新建企划 (12-dim)')
    assert.equal(taskCheck.hasCreateResearch, true, 'TaskProgress must keep 新建调研')

    // 5. Open Planning Directory Template Draft Editor (Variant A)
    await browser.evalJs(`location.hash = '#planning/templates/planning/system-v4?mode=draft'`)
    await browser.waitFor(`document.body.innerText.includes('页面目录配置') && document.body.innerText.includes('绑定默认版式')`, 'Variant A draft detail workspace')
    await sleep(500)

    // Select "项目定位" page & inspect 16:9 preview
    await browser.evalJs(`(() => {
      const btn = [...document.querySelectorAll('.pdt-page-item')].find(el => el.innerText.includes('项目定位'));
      if (btn) btn.click();
    })()`)
    await sleep(400)
    const draftCheckLight = await browser.evalJs(`(() => {
      const overflow = document.documentElement.scrollWidth > window.innerWidth + 2;
      const hasPreviewBadge = document.body.innerText.includes('16:9 默认版式预览');
      const titleVal = document.querySelector('input[aria-label="页面标题"]')?.value || '';
      return { overflow, hasPreviewBadge, titleVal };
    })()`)
    assert.equal(draftCheckLight.overflow, false, 'No horizontal overflow on draft light mode')
    assert.equal(draftCheckLight.hasPreviewBadge, true, '16:9 layout preview must render')
    assert.equal(draftCheckLight.titleVal, '项目定位', 'Selected page title should bind to form')
    await browser.screenshot('live-light-draft-variantA.png')

    // 6. Toggle Dark Mode and verify both Draft Workspace and List Page
    await browser.evalJs(`document.documentElement.classList.add('dark')`)
    await sleep(300)
    const darkDraftOverflow = await browser.evalJs(`document.documentElement.scrollWidth > window.innerWidth + 2`)
    assert.equal(darkDraftOverflow, false, 'No horizontal overflow on draft dark mode')
    await browser.screenshot('live-dark-draft-variantA.png')

    // Switch back to list page in Dark Mode
    await browser.evalJs(`location.hash = '#planning/templates/planning'`)
    await browser.waitFor(`document.body.innerText.includes('精简单品快报')`, 'list page in dark mode')
    await sleep(300)
    const darkListOverflow = await browser.evalJs(`document.documentElement.scrollWidth > window.innerWidth + 2`)
    assert.equal(darkListOverflow, false, 'No horizontal overflow on list dark mode')
    await browser.screenshot('live-dark-list.png')

    // 7. Create a project in Planning Center using the dynamic directory templates dialog
    await browser.evalJs(`document.documentElement.classList.remove('dark'); location.hash = '#planning/center'`)
    await browser.waitFor(`document.body.innerText.includes('新建企划')`, 'planning center list')
    await browser.evalJs(`(() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.innerText.includes('新建企划'));
      if (btn) btn.click();
    })()`)
    await browser.waitFor(`document.body.innerText.includes('目录模版')`, 'create planning modal with directory template selector')
    await sleep(300)
    await browser.screenshot('live-light-pc-create-modal.png')

    assert.equal(browser.runtimeErrors.length, 0, `Zero JS runtime errors expected, got: ${browser.runtimeErrors.join('; ')}`)
    console.log(JSON.stringify({ passed: true, screenshotsDir: OUT_DIR }, null, 2))
  } finally {
    browser.close()
    try { srvProc.kill('SIGTERM') } catch { /* ignore */ }
  }
}

run().catch(err => {
  console.error(err)
  process.exit(1)
})
