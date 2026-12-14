import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PYTHON = process.env.PYTHON312 || '/opt/homebrew/bin/python3.12'
const OUT_DIR = path.join(ROOT, 'artifacts/stitch-tmp/external-model-modal-20261211')
fs.mkdirSync(OUT_DIR, { recursive: true })

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms))
}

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
  const userDataDir = fs.mkdtempSync('/tmp/v2-gpt-modal-chrome-')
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

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })

  const evalJs = async expression => {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) {
      throw new Error(`Eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`)
    }
    return res.result?.value
  }

  const waitFor = async (predicateExpr, timeoutMs = 10000) => {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      const ok = await evalJs(`Boolean(${predicateExpr})`)
      if (ok) return true
      await sleep(120)
    }
    throw new Error(`Timeout waiting for: ${predicateExpr}`)
  }

  const screenshot = async filename => {
    await sleep(250)
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    const outPath = path.join(OUT_DIR, filename)
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'))
    return outPath
  }

  const close = async () => {
    try { ws.close() } catch {}
    try { proc.kill('SIGTERM') } catch {}
    await sleep(300)
    try { fs.rmSync(userDataDir, { recursive: true, force: true }) } catch {}
  }

  return { send, evalJs, waitFor, screenshot, runtimeErrors, close }
}

async function main() {
  const { proc: serverProc, fixture } = await startFixture()
  const chrome = await startChrome(1440, 900)
  try {
    const loginRes = await fetch(`${fixture.url}/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: fixture.url },
      body: JSON.stringify(fixture.planner),
    })
    assert.ok(loginRes.ok)
    const cookieHeader = (loginRes.headers.get('set-cookie') || '').split(';')[0]

    const api = async (subpath, body) => {
      const r = await fetch(`${fixture.url}/platform/v2/planning-center${subpath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: fixture.url, Cookie: cookieHeader },
        body: JSON.stringify(body),
      })
      assert.ok(r.ok, `${subpath} -> ${r.status}`)
      return r.json()
    }

    const project = await api('/projects', { name: 'macOS弹窗隔离回归项目', preset: 'system-v4' })
    const [cname, cval] = cookieHeader.split('=')
    await chrome.send('Network.enable')
    await chrome.send('Network.setCookie', { name: cname, value: cval, url: fixture.url, path: '/' })
    await chrome.send('Page.navigate', { url: `${fixture.url}/#planning/center/${project.id}` })
    await chrome.waitFor(`document.querySelector('.pc-studio') && document.querySelector('.pc-stage-slide-wrap')`, 15000)
    await chrome.evalJs(`document.fonts.ready`)
    await sleep(350)

    // Open modal
    await chrome.evalJs(`(() => {
      const btn = [...document.querySelectorAll('header button')].find(b => b.textContent.includes('生成内容指令'))
      btn?.click()
    })()`)
    await chrome.waitFor(`document.querySelector('[role="dialog"][aria-label="生成内容指令与导入内容"]')`)
    await sleep(250)

    // 1. Expand custom page picker & filter
    await chrome.evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"][aria-label="生成内容指令与导入内容"]')
      const customTab = [...dlg.querySelectorAll('[role="tab"]')].find(t => t.textContent.includes('自定义'))
      customTab?.click()
    })()`)
    await sleep(250)

    const expandedAudit = await chrome.evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"][aria-label="生成内容指令与导入内容"]')
      const searchInput = dlg.querySelector('input[aria-label="搜索页码或标题"]')
      const chapterToggle = [...dlg.querySelectorAll('button')].find(b => b.textContent.includes('取消本章'))
      const bgCompactBtn = [...dlg.querySelectorAll('button')].find(b => b.textContent.includes('补充项目背景或会议要点'))
      const rect = dlg.getBoundingClientRect()
      return {
        hasSearch: Boolean(searchInput),
        hasChapterToggle: Boolean(chapterToggle),
        hasCompactBgBar: Boolean(bgCompactBtn),
        withinViewport: rect.left >= 0 && rect.right <= window.innerWidth + 1 && rect.top >= 0 && rect.bottom <= window.innerHeight + 1,
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
      }
    })()`)
    assert.equal(expandedAudit.hasSearch, true)
    assert.equal(expandedAudit.hasChapterToggle, true)
    assert.equal(expandedAudit.hasCompactBgBar, true)
    assert.equal(expandedAudit.withinViewport, true)
    assert.ok(expandedAudit.overflowX <= 1)

    // Click "仅正文" filter pill
    await chrome.evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"][aria-label="生成内容指令与导入内容"]')
      const bodyBtn = [...dlg.querySelectorAll('button')].find(b => b.textContent.trim() === '仅正文')
      bodyBtn?.click()
    })()`)
    await sleep(200)

    // Screenshot light expanded state
    await chrome.screenshot('live-light-expanded.png')

    // Test search input + preview toggle + JSON error banner (technical only)
    const interactAudit = await chrome.evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"][aria-label="生成内容指令与导入内容"]')
      const searchInput = dlg.querySelector('input[aria-label="搜索页码或标题"]')
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(searchInput, '项目')
      searchInput.dispatchEvent(new Event('input', { bubbles: true }))
      const previewBtn = [...dlg.querySelectorAll('button')].find(b => b.textContent.includes('预览原文'))
      previewBtn?.click()
      const ta = dlg.querySelector('textarea')
      const taSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
      taSetter.call(ta, '{ invalid json')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    })()`)
    assert.equal(interactAudit, true)
    await sleep(200)

    const errorAndPreviewAudit = await chrome.evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"][aria-label="生成内容指令与导入内容"]')
      const pre = dlg.querySelector('pre')
      const alertBox = dlg.querySelector('[role="alert"]')
      return {
        hasPromptPreview: Boolean(pre && pre.textContent.length > 50),
        hasTechAlert: Boolean(alertBox && alertBox.textContent.length > 0),
        hasNoCapacityWarn: !dlg.textContent.includes('超出当前版式区块容量'),
      }
    })()`)
    assert.equal(errorAndPreviewAudit.hasPromptPreview, true)
    assert.equal(errorAndPreviewAudit.hasTechAlert, true)
    assert.equal(errorAndPreviewAudit.hasNoCapacityWarn, true)

    // Clear search & collapse preview & switch to Dark Mode (`html.dark`)
    await chrome.evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"][aria-label="生成内容指令与导入内容"]')
      const clearSearch = dlg.querySelector('button[aria-label="清除搜索"]')
      clearSearch?.click()
      const collapsePreview = [...dlg.querySelectorAll('button')].find(b => b.textContent.includes('收起原文'))
      collapsePreview?.click()
      document.documentElement.classList.add('dark')
    })()`)
    await sleep(300)
    await chrome.screenshot('live-dark-expanded.png')

    // Check 1280x800 narrow desktop viewport in Dark Mode
    await chrome.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await sleep(250)
    const narrowAudit = await chrome.evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"][aria-label="生成内容指令与导入内容"]')
      const rect = dlg.getBoundingClientRect()
      return {
        withinViewport: rect.left >= 0 && rect.right <= window.innerWidth + 1 && rect.top >= 0 && rect.bottom <= window.innerHeight + 1,
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
      }
    })()`)
    assert.equal(narrowAudit.withinViewport, true)
    assert.ok(narrowAudit.overflowX <= 1)
    assert.equal(chrome.runtimeErrors.length, 0, `Runtime errors: ${chrome.runtimeErrors.join('; ')}`)

    console.log(JSON.stringify({
      passed: true,
      expandedAudit,
      errorAndPreviewAudit,
      narrowAudit,
      runtimeErrors: chrome.runtimeErrors.length,
      screenshots: ['live-light-expanded.png', 'live-dark-expanded.png'],
    }, null, 2))
  } finally {
    await chrome.close()
    try { serverProc.kill('SIGTERM') } catch {}
  }
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
