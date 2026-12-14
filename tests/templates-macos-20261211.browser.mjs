import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PYTHON = process.env.PYTHON312 || '/Users/ebillyibai/.local/bin/python3.12'
const OUT_DIR = path.join(ROOT, 'artifacts/stitch-tmp/templates-macos-20261211')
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
  const userDataDir = fs.mkdtempSync('/tmp/v2-templates-nested-chrome-')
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
      body: JSON.stringify(fixture.admin),
    })
    assert.ok(loginRes.ok)
    const cookieHeader = (loginRes.headers.get('set-cookie') || '').split(';')[0]
    const [cname, cval] = cookieHeader.split('=')

    const api = async (urlPath, method = 'POST', body = {}) => {
      const res = await fetch(`${fixture.url}${urlPath}`, {
        method,
        headers: { 'Content-Type': 'application/json', Origin: fixture.url, Cookie: cookieHeader },
        body: method === 'GET' ? undefined : JSON.stringify(body),
      })
      if (!res.ok) throw new Error(`${method} ${urlPath} -> ${res.status} ${await res.text()}`)
      return res.json()
    }

    // Seed multi-version state on both research & planning directory templates inside isolated temp DB
    const rd = await api('/platform/v2/research-templates/industry-research/draft', 'POST', { action: 'open' })
    await api('/platform/v2/research-templates/industry-research/publish', 'POST', {
      version: '1.3',
      note: '补充 AI 终端评测与海外认证维度',
      draftRevision: rd.draft.revision,
    })
    await api('/platform/v2/research-templates', 'POST', {
      action: 'create',
      name: '2026 新产品立项调研方案',
      description: '用于新产品立项前期的市场空间验证与可行性评估。',
    })

    const pd = await api('/platform/v2/planning-directory-templates/system-v4/draft', 'POST', { action: 'open' })
    await api('/platform/v2/planning-directory-templates/system-v4/publish', 'POST', {
      version: '1.1',
      note: '补齐 12 维产品竞争力评定与资源投入默认版式',
      draftRevision: pd.draft.revision,
    })

    await chrome.send('Network.enable')
    await chrome.send('Network.setCookie', { name: cname, value: cval, url: fixture.url, path: '/' })

    // 1. Research Templates Nested List (Light Mode)
    await chrome.send('Page.navigate', { url: `${fixture.url}/#planning/templates/research` })
    await chrome.waitFor(`document.querySelector('.templates-window') && document.body.innerText.includes('行业调研模板')`, 15000)
    await chrome.evalJs(`document.fonts.ready`)
    await sleep(300)

    const listAudit = await chrome.evalJs(`(() => {
      const win = document.querySelector('.templates-window')
      return {
        hasDuplicateDefaultStrip: Boolean(win.querySelector('.templates-default-strip')),
        hasDraftText: win.innerText.includes('含草稿'),
        hasUnpublishedLabel: win.innerText.includes('未发布'),
        hasEditBtn: [...win.querySelectorAll('button')].some(b => b.textContent.trim() === '编辑'),
        statusBadgeCount: win.querySelectorAll('[data-slot="status-badge"]').length,
        hasExpandBtn: Boolean(win.querySelector('button[aria-label*="展开历史版本：行业调研模板"]')),
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
      }
    })()`)
    assert.equal(listAudit.hasDuplicateDefaultStrip, false, 'Must NOT show duplicate top default strip')
    assert.equal(listAudit.hasDraftText, false, 'Must NOT display 含草稿')
    assert.equal(listAudit.hasUnpublishedLabel, true, 'Must label draft-only template as 未发布')
    assert.equal(listAudit.hasEditBtn, true, 'Must simplify 编辑草稿 to 编辑')
    assert.equal(listAudit.statusBadgeCount, 0)
    assert.equal(listAudit.hasExpandBtn, true)
    assert.ok(listAudit.overflowX <= 1)

    // Expand nested versions table on 行业调研模板
    await chrome.evalJs(`document.querySelector('button[aria-label*="展开历史版本：行业调研模板"]')?.click()`)
    await chrome.waitFor(`document.body.innerText.includes('补充 AI 终端评测与海外认证维度')`, 10000)
    await sleep(250)

    const subTableAudit = await chrome.evalJs(`(() => {
      const nested = document.querySelector('.templates-nested-card')
      const txt = nested?.innerText || ''
      return {
        hasV13: txt.includes('V1.3'),
        hasSetActive: txt.includes('设为当前生效'),
        hasEditFromVer: txt.includes('基于此版编辑'),
        hasPreview: txt.includes('预览'),
      }
    })()`)
    assert.equal(subTableAudit.hasV13, true)
    assert.equal(subTableAudit.hasSetActive, true)
    assert.equal(subTableAudit.hasEditFromVer, true)
    assert.equal(subTableAudit.hasPreview, true)
    await chrome.screenshot('live-light-nested-research.png')

    // Dark Mode nested list screenshot
    await chrome.evalJs(`document.documentElement.classList.add('dark')`)
    await sleep(250)
    await chrome.screenshot('live-dark-nested-research.png')
    await chrome.evalJs(`document.documentElement.classList.remove('dark')`)
    await sleep(150)

    // 2. Click "预览" on V1.3 sub-row -> verify clean minimal detail bar + hidden outer PageHeader
    await chrome.evalJs(`(() => {
      const nested = document.querySelector('.templates-nested-card')
      const btn = [...nested.querySelectorAll('button')].find(b => b.textContent.trim() === '预览')
      btn?.click()
    })()`)
    await chrome.waitFor(`document.querySelector('.templates-detail-bar') && document.body.innerText.includes('历史版本')`, 15000)
    await sleep(300)

    const detailAudit = await chrome.evalJs(`(() => {
      const bar = document.querySelector('.templates-detail-bar')
      const hasOuterHeader = Boolean(document.querySelector('.templates-heading'))
      return {
        hasOuterHeader,
        hasDetailBar: Boolean(bar),
        barBadgeCount: bar?.querySelectorAll('[data-slot="status-badge"]').length || 0,
        barDotCount: bar?.querySelectorAll('[data-slot="status-dot"]').length || 0,
        hasSetActiveBtn: [...document.querySelectorAll('button')].some(b => b.textContent.includes('设为当前生效')),
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
      }
    })()`)
    assert.equal(detailAudit.hasOuterHeader, false, 'Outer 模版管理 header must be hidden inside detail page')
    assert.equal(detailAudit.hasDetailBar, true)
    assert.equal(detailAudit.barBadgeCount, 0, 'Detail bar must NOT pile rainbow StatusBadges')
    assert.equal(detailAudit.barDotCount, 1)
    assert.equal(detailAudit.hasSetActiveBtn, true)
    assert.ok(detailAudit.overflowX <= 1)
    await chrome.screenshot('live-light-detail-research.png')

    // Click "基于此版编辑" -> open publish dialog -> verify default-unchecked "发布后立即设为当前生效版" checkbox
    await chrome.evalJs(`(() => {
      const btn = [...document.querySelectorAll('.templates-detail-bar button')].find(b => b.textContent.includes('编辑'))
      btn?.click()
    })()`)
    await chrome.waitFor(`[...document.querySelectorAll('.templates-detail-bar button')].some(b => b.textContent.includes('发布新版本'))`, 10000)
    await sleep(250)
    await chrome.evalJs(`(() => {
      const btn = [...document.querySelectorAll('.templates-detail-bar button')].find(b => b.textContent.includes('发布新版本'))
      btn?.click()
    })()`)
    await chrome.waitFor(`document.querySelector('[role="dialog"]') && document.querySelector('[role="dialog"]').innerText.includes('发布后立即设为当前生效版')`, 10000)
    const publishCheckboxDefault = await chrome.evalJs(`(() => {
      const cb = document.querySelector('[role="dialog"] input[type="checkbox"]')
      return { exists: Boolean(cb), checked: Boolean(cb?.checked) }
    })()`)
    assert.equal(publishCheckboxDefault.exists, true)
    assert.equal(publishCheckboxDefault.checked, false, 'applyNow checkbox must default to unchecked')

    // 3. Planning Directory Templates Nested List (Light Mode)
    await chrome.send('Page.navigate', { url: `${fixture.url}/#planning/templates/planning` })
    await chrome.waitFor(`document.querySelector('.templates-window') && document.body.innerText.includes('系统企划 V4.0')`, 15000)
    await sleep(300)
    await chrome.evalJs(`document.querySelector('button[aria-label*="展开历史版本：系统企划 V4.0"]')?.click()`)
    await chrome.waitFor(`document.body.innerText.includes('补齐 12 维产品竞争力评定')`, 10000)
    await sleep(250)
    await chrome.screenshot('live-light-nested-planning.png')

    assert.equal(chrome.runtimeErrors.length, 0, `Runtime errors: ${chrome.runtimeErrors.join('; ')}`)
    console.log(JSON.stringify({
      passed: true,
      listAudit,
      subTableAudit,
      detailAudit,
      publishCheckboxDefault,
      runtimeErrors: chrome.runtimeErrors.length,
      screenshots: [
        'live-light-nested-research.png',
        'live-dark-nested-research.png',
        'live-light-detail-research.png',
        'live-light-nested-planning.png',
      ],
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
