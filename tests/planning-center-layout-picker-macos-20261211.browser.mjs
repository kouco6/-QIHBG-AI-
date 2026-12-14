import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PYTHON = process.env.PYTHON312 || '/opt/homebrew/bin/python3.12'
const OUT_DIR = path.join(ROOT, 'artifacts/stitch-tmp/layout-picker-macos-20261211')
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
  const userDataDir = fs.mkdtempSync('/tmp/v2-layout-picker-chrome-')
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

    const project = await api('/projects', { name: 'macOS版式挑选隔离回归项目', preset: 'system-v4' })
    const bodySec = project.sections.find(s => s.title === '项目概述') || project.sections[4]
    const [cname, cval] = cookieHeader.split('=')
    await chrome.send('Network.enable')
    await chrome.send('Network.setCookie', { name: cname, value: cval, url: fixture.url, path: '/' })
    await chrome.send('Page.navigate', { url: `${fixture.url}/#planning/center/${project.id}` })
    await chrome.waitFor(`document.querySelector('.pc-studio') && document.querySelector('.pc-stage-slide-wrap')`, 15000)
    await chrome.evalJs(`document.fonts.ready`)
    await sleep(350)

    // Switch to a body page so applicable layouts list is rich
    await chrome.evalJs(`(() => {
      const leaf = [...document.querySelectorAll('.pc-t-leaf')].find(el => (el.querySelector('.pc-t-leaf-title')?.textContent || '').trim() === ${JSON.stringify(bodySec.title)})
      leaf?.click()
    })()`)
    await sleep(450)

    // 1. Audit strictly 2 tabs ("适用版式", "收藏"), NO "全部", NO 7 category pills, NO select dropdown, NO "查看全部正文版式"
    const structureAudit = await chrome.evalJs(`(() => {
      const aside = document.querySelector('aside[aria-label="本页版式与内容替换面板"]')
      const tabs = [...aside.querySelectorAll('[role="tablist"][aria-label="版式分类"] [role="tab"]')].map(t => t.textContent.trim())
      const hasSelect = Boolean(aside.querySelector('select'))
      const hasLegacyPills = aside.textContent.includes('概述要点') || aside.textContent.includes('对比矩阵') || aside.textContent.includes('查看全部正文版式')
      const hasAllTab = tabs.some(t => t.includes('全部'))
      const starBtns = [...aside.querySelectorAll('button[aria-label^="收藏版式"], button[aria-label^="取消收藏"]')]
      const firstStarOpacity = starBtns[0] ? getComputedStyle(starBtns[0]).opacity : null
      const hasPager = Boolean(aside.querySelector('[aria-label="版式分页"]'))
      return {
        tabs,
        tabCount: tabs.length,
        hasSelect,
        hasLegacyPills,
        hasAllTab,
        starBtnCount: starBtns.length,
        firstStarOpacity,
        hasPager,
      }
    })()`)
    assert.equal(structureAudit.tabCount, 2, `Expected exactly 2 tabs, got ${JSON.stringify(structureAudit.tabs)}`)
    assert.equal(structureAudit.hasSelect, false)
    assert.equal(structureAudit.hasLegacyPills, false)
    assert.equal(structureAudit.hasAllTab, false)
    assert.ok(structureAudit.starBtnCount > 0, 'Cards must have always-visible favorite buttons')
    assert.equal(structureAudit.firstStarOpacity, '1', 'Favorite button must be visible at rest (opacity 1)')
    assert.equal(structureAudit.hasPager, true)

    // 2. Click favorite star button on first card and verify count increments & starred tab displays it
    const favAudit = await chrome.evalJs(`(() => {
      const aside = document.querySelector('aside[aria-label="本页版式与内容替换面板"]')
      const starBtn = aside.querySelector('button[aria-label^="收藏版式"]')
      starBtn?.click()
      return true
    })()`)
    assert.equal(favAudit, true)
    await sleep(200)

    const afterStar = await chrome.evalJs(`(() => {
      const aside = document.querySelector('aside[aria-label="本页版式与内容替换面板"]')
      const starTab = [...aside.querySelectorAll('[role="tablist"][aria-label="版式分类"] [role="tab"]')][1]
      return {
        starTabText: starTab?.textContent?.trim(),
        hasUnstarBtn: Boolean(aside.querySelector('button[aria-label^="取消收藏"]')),
      }
    })()`)
    assert.ok(afterStar.starTabText.includes('(1)'), `Expected starred count (1), got ${afterStar.starTabText}`)
    assert.equal(afterStar.hasUnstarBtn, true)

    // Screenshot Light Single-column with starred state visible
    await chrome.screenshot('live-light-single.png')

    // Switch to 2-column Keynote grid and capture screenshot
    await chrome.evalJs(`(() => {
      document.querySelector('button[aria-label="双列速览网格"]')?.click()
    })()`)
    await sleep(200)
    await chrome.screenshot('live-light-grid.png')

    // Test switching to "收藏" tab and unfavoriting cleanly
    await chrome.evalJs(`(() => {
      const aside = document.querySelector('aside[aria-label="本页版式与内容替换面板"]')
      const starTab = [...aside.querySelectorAll('[role="tablist"][aria-label="版式分类"] [role="tab"]')][1]
      starTab?.click()
    })()`)
    await sleep(200)
    const starredViewCount = await chrome.evalJs(`document.querySelectorAll('aside[aria-label="本页版式与内容替换面板"] .pc-inspector-scroll [role="button"]').length`)
    assert.equal(starredViewCount, 1)

    await chrome.evalJs(`(() => {
      document.querySelector('button[aria-label^="取消收藏"]')?.click()
    })()`)
    await sleep(200)
    const afterUnstarEmpty = await chrome.evalJs(`document.querySelector('aside[aria-label="本页版式与内容替换面板"]').textContent.includes('暂无收藏版式')`)
    assert.equal(afterUnstarEmpty, true)

    // Switch back to applicable + single column + star one + Dark Mode (`html.dark`)
    await chrome.evalJs(`(() => {
      const aside = document.querySelector('aside[aria-label="本页版式与内容替换面板"]')
      const appTab = [...aside.querySelectorAll('[role="tablist"][aria-label="版式分类"] [role="tab"]')][0]
      appTab?.click()
      document.querySelector('button[aria-label="单列大预览"]')?.click()
    })()`)
    await sleep(200)
    await chrome.evalJs(`(() => {
      document.querySelector('button[aria-label^="收藏版式"]')?.click()
      document.documentElement.classList.add('dark')
    })()`)
    await sleep(300)
    await chrome.screenshot('live-dark-single.png')

    // Check 1280x800 narrow viewport zero horizontal overflow
    await chrome.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await sleep(250)
    const overflowX = await chrome.evalJs(`document.documentElement.scrollWidth - window.innerWidth`)
    assert.ok(overflowX <= 1, `overflowX: ${overflowX}`)
    assert.equal(chrome.runtimeErrors.length, 0, `Runtime errors: ${chrome.runtimeErrors.join('; ')}`)

    console.log(JSON.stringify({
      passed: true,
      structureAudit,
      afterStar,
      starredViewCount,
      afterUnstarEmpty,
      overflowX,
      runtimeErrors: chrome.runtimeErrors.length,
      screenshots: ['live-light-single.png', 'live-light-grid.png', 'live-dark-single.png'],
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
