/* Disposable isolated temp data & accounts only. Verifies all 5 UX polish items + light/dark layouts. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PYTHON = process.env.PYTHON312 || '/Users/ebillyibai/.local/bin/python3.12'
const OUT_DIR = path.join(ROOT, 'artifacts/stitch-tmp/ux-polish-20261214')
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
  const userDataDir = fs.mkdtempSync('/tmp/v2-ux-polish-chrome-')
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

  const close = async () => {
    ws.close()
    const exited = new Promise(resolve => proc.once('exit', resolve))
    proc.kill('SIGTERM')
    await Promise.race([exited, sleep(3000)])
    try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch {}
  }

  return { evalJs, waitFor, navigate, screenshot, setViewport, setDark, checkOverflow, runtimeErrors, close }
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
  const { proc, fixture } = await startFixture()
  const chrome = await startChrome(1440, 900)
  try {
    // Login as admin
    await chrome.navigate(fixture.url + '/')
    const loginStatus = await chrome.evalJs(`(async () => {
      const r = await fetch('/platform/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(${JSON.stringify(fixture.admin)}),
      })
      return r.status
    })()`)
    assert.equal(loginStatus, 200)

    // Seed a real research task with ProseMirror content + unfilled table via API, plus submit & confirm internal review!
    const seeded = await chrome.evalJs(`(async () => {
      const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json())
      const t = await post('/platform/v2/reviews/tasks', { name: '合成调研验收项', kind: 'research', type: 'single', templateId: 'industry-research' })
      const proj = await fetch('/platform/v2/research/projects/' + t.project).then(r => r.json())
      const node = proj.nodes.find(n => n.title === '行业定义') || proj.nodes[0]
      const w = await fetch('/platform/v2/research/nodes/' + node.id, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: 'save-ux-polish-' + Date.now(),
          title: node.title,
          revision: node.revision,
          content: {
            type: 'doc',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: '这是经过清洗后应当清晰呈现的真实行业定义核心正文内容。' }] },
              { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: '空表头不应刷屏' }] }] }] }] }
            ]
          }
        })
      })
      if (!w.ok) throw new Error('Node write failed: ' + w.status)
      const proj2 = await fetch('/platform/v2/research/projects/' + t.project).then(r => r.json())
      const info = await fetch('/platform/v2/reviews/subjects/' + t.project).then(r => r.json())
      const sub = await post('/platform/v2/reviews/subjects/' + t.project + '/submit', {
        revision: info.revision,
        level: 'internal',
        ready: true,
        projectRevision: proj2.revision,
        nodes: Object.fromEntries(proj2.nodes.map(n => [n.id, n.revision])),
      })
      await post('/platform/v2/reviews/' + sub.id, {
        action: 'confirm',
        revision: sub.revision,
        minutes: { date: '2026-12-14', attendees: '测试评委', body: '初审通过', outcome: 'pass', disposition: 'final', remediation: '' },
      })
      return { project: t.project, reviewId: sub.id }
    })()`)
    assert.ok(seeded.project)

    // 1. Check Item 1: Clean template dropdown labels in 任务进度
    await chrome.navigate('about:blank')
    await chrome.navigate(fixture.url + '/#planning/tasks')
    await chrome.waitFor(`document.body.innerText.includes('任务进度')`)
    await chrome.evalJs(`Array.from(document.querySelectorAll('button')).find(b => b.getAttribute('aria-label')?.includes('新建企划') || b.textContent?.includes('新建企划'))?.click()`)
    await chrome.waitFor(`document.querySelector('button[aria-label="企划目录模版"]')`)
    const pcLabel = await chrome.evalJs(`document.querySelector('button[aria-label="企划目录模版"]')?.textContent?.trim()`)
    assert.ok(pcLabel && !pcLabel.includes('V4.0 V1.0'), `Expected clean planning template label, got: ${pcLabel}`)
    assert.equal(pcLabel, '系统企划 V4.0（默认）')
    await chrome.screenshot('template-dropdown-clean-light.png')

    // 2. Check Items 2, 3, 4 in 数据管控
    await chrome.navigate('about:blank')
    await chrome.navigate(fixture.url + '/#management/data-control/tasks')
    await chrome.waitFor(`document.body.innerText.includes('合成调研验收项')`)

    const dcPageCheck = await chrome.evalJs(`(() => {
      const text = document.body.innerText
      const isoMatches = text.match(/\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}/g) || []
      const dateMatches = text.match(/\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}/g) || []
      return {
        hasRealModeText: text.includes('真实服务模式'),
        hasApiListBtn: text.includes('查看接口清单'),
        hasDemoBtn: text.includes('进入隔离演示') || text.includes('切换隔离演示'),
        isoCount: isoMatches.length,
        cleanDateCount: dateMatches.length,
      }
    })()`)
    assert.deepEqual({
      hasRealModeText: dcPageCheck.hasRealModeText,
      hasApiListBtn: dcPageCheck.hasApiListBtn,
      hasDemoBtn: dcPageCheck.hasDemoBtn,
      isoCount: dcPageCheck.isoCount,
    }, {
      hasRealModeText: false,
      hasApiListBtn: false,
      hasDemoBtn: false,
      isoCount: 0,
    })
    assert.ok(dcPageCheck.cleanDateCount >= 1, 'Expected formatted YYYY-MM-DD HH:mm timestamps in table')
    await chrome.screenshot('data-control-clean-light.png')

    // 3. Open Task Detail Drawer -> check clean ContentOverviewCard (zero UUIDs, zero ProseMirror type dumps!)
    await chrome.evalJs(`Array.from(document.querySelectorAll('table button')).find(b => b.textContent?.includes('合成调研验收项')).click()`)
    await chrome.waitFor(`document.querySelector('[role="dialog"]')?.innerText.includes('内容与版本')`)
    const drawerCheck = await chrome.evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]')
      const text = dlg ? dlg.innerText : ''
      return {
        hasCleanBody: text.includes('这是经过清洗后应当清晰呈现的真实行业定义核心正文内容'),
        hasParagraphDump: /\\bparagraph\\b|\\btableRow\\b|\\btableHeader\\b/.test(text),
        hasHexUuid: /[a-f0-9]{32}/.test(text),
        hasIso: /\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}/.test(text),
      }
    })()`)
    assert.deepEqual(drawerCheck, {
      hasCleanBody: true,
      hasParagraphDump: false,
      hasHexUuid: false,
      hasIso: false,
    })
    await chrome.screenshot('data-control-drawer-summary-light.png')
    await chrome.setDark(true)
    await chrome.screenshot('data-control-drawer-summary-dark.png')
    await chrome.setDark(false)

    // Close drawer, switch to 评审任务 -> open 修改结论 -> submit -> verify animated ActionToast appears!
    await chrome.evalJs(`document.querySelector('[role="dialog"] button[aria-label="Close"], [role="dialog"] button[data-slot="sheet-close"]')?.click() || document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await sleep(300)
    await chrome.evalJs(`Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('评审任务')).click()`)
    await chrome.waitFor(`Array.from(document.querySelectorAll('table button')).some(b => b.textContent?.trim() === '修改结论')`)
    await chrome.evalJs(`Array.from(document.querySelectorAll('table button')).find(b => b.textContent?.trim() === '修改结论').click()`)
    await chrome.waitFor(`document.querySelector('[role="dialog"] textarea')`)
    await chrome.waitFor(`!Array.from(document.querySelectorAll('[role="dialog"] button')).find(b => b.textContent?.includes('确认修改'))?.disabled`)
    await chrome.evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]')
      const fill = (labelText, val) => {
        const label = Array.from(dlg.querySelectorAll('label')).find(l => l.textContent?.includes(labelText))
        const input = label?.querySelector('input')
        if (!input || input.value) return
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(input, val)
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.dispatchEvent(new Event('change', { bubbles: true }))
      }
      fill('评审日期', '2026-12-14')
      fill('参会人员', '测试评委')
    })()`)
    await setInputValue(chrome, '[role="dialog"] textarea[placeholder*="说明为什么修改"]', '测试改判评审动效与全局完成通知')
    await chrome.evalJs(`Array.from(document.querySelectorAll('[role="dialog"] button')).find(b => b.textContent?.includes('确认修改')).click()`)
    await chrome.waitFor(`document.querySelector('[data-slot="action-toast"][data-kind="success"]')`)
    await chrome.screenshot('action-toast-success-light.png')
    await chrome.setDark(true)
    await chrome.screenshot('action-toast-success-dark.png')
    await chrome.setDark(false)

    // Overflow checks across 1440 / 1024 / 390 light & dark
    for (const dark of [false, true]) {
      await chrome.setDark(dark)
      for (const w of [1440, 1024, 390]) {
        await chrome.setViewport(w, 900)
        await chrome.checkOverflow(`dc-${w}-${dark ? 'dark' : 'light'}`)
      }
    }

    assert.deepEqual(chrome.runtimeErrors, [])
    const summary = {
      passed: true,
      temporaryOnly: true,
      errors: chrome.runtimeErrors,
      pcLabel,
      dcPageCheck,
      drawerCheck,
      toastVerified: true,
      themes: ['light', 'dark'],
      widths: [1440, 1024, 390],
    }
    fs.writeFileSync(path.join(OUT_DIR, 'validation.json'), JSON.stringify(summary, null, 2))
    console.log(JSON.stringify(summary))
  } finally {
    await chrome.close()
    proc.kill('SIGTERM')
  }
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
