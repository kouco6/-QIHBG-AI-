import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PYTHON = process.env.PYTHON312 || '/Users/ebillyibai/.local/bin/python3.12'
const OUT_DIR = path.join(ROOT, 'artifacts/stitch-tmp/planning-center-workflow-20261211')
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
  const userDataDir = fs.mkdtempSync('/tmp/v2-pc-wf-chrome-')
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
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      runtimeErrors.push(msg.params?.exceptionDetails?.text || 'Runtime exception')
    }
    if (msg.method === 'Console.messageAdded' && msg.params?.message?.level === 'error') {
      runtimeErrors.push(`Console error: ${msg.params.message.text}`)
    }
  })

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Console.enable')
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })

  const evalJs = async expr => {
    const res = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) {
      throw new Error(`Eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`)
    }
    return res.result?.value
  }

  const waitFor = async (fnExpr, label, timeoutMs = 15000) => {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      const val = await evalJs(`Boolean(${fnExpr})`)
      if (val) return
      await sleep(150)
    }
    const text = await evalJs('document.body.innerText.slice(0, 600)')
    throw new Error(`Timeout waiting for ${label}. Body: ${text}`)
  }

  const shot = async fname => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(path.join(OUT_DIR, fname), Buffer.from(data, 'base64'))
  }

  const cleanup = () => {
    try { ws.close() } catch {}
    try { proc.kill('SIGTERM') } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }) } catch {}
  }

  return { send, evalJs, waitFor, shot, runtimeErrors, cleanup }
}

async function main() {
  const { proc: serverProc, fixture } = await startFixture()
  const chrome = await startChrome(1440, 900)
  const base = fixture.url

  try {
    // 1) Sign in via temporary test account
    await chrome.send('Page.navigate', { url: `${base}/#planning/tasks` })
    await chrome.waitFor("document.querySelector('input[type=\"password\"]')", 'login page')

    const loginRes = await chrome.evalJs(`(async () => {
      const r = await fetch('/platform/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login: ${JSON.stringify(fixture.admin.login)}, password: ${JSON.stringify(fixture.admin.password)}, remember: false })
      });
      return r.status;
    })()`)
    assert.equal(loginRes, 200, 'Temp account login failed')

    // 2) Reload to enter authenticated shell and verify '+' button on 企划任务 column
    await chrome.send('Page.reload', { ignoreCache: true })
    await chrome.waitFor("document.body.innerText.includes('任务进度') && document.querySelector('button[aria-label=\"新建企划任务\"]')", 'task progress page with create planning button')

    const created = await chrome.evalJs(`(async () => {
      const r = await fetch('/platform/v2/reviews/tasks', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: '新一代智慧无纸化会议系统企划',
          kind: 'planning',
          type: 'system',
          templateId: 'compact-single',
          themePackId: 'builtin-tech-blue'
        })
      });
      return { status: r.status, body: await r.json() };
    })()`)
    assert.equal(created.status, 201, `Create planning task failed: ${JSON.stringify(created)}`)
    const pid = created.body.project

    // Reload Task Progress to load newly created task card, then click it to open right detail drawer
    await chrome.send('Page.reload', { ignoreCache: true })
    await chrome.waitFor("document.body.innerText.includes('企划中 · 12页')", 'Kanban card for planning center')
    await chrome.evalJs("([...document.querySelectorAll('button, [role=\"button\"]')].find(el => el.innerText.includes('新一代智慧无纸化会议系统企划')) || document.body).click()")
    await chrome.waitFor("document.body.innerText.includes('进入企划工作台') && document.body.innerText.includes('平台企划稿')", 'task detail drawer for planning center')

    const tasksCheck = await chrome.evalJs(`(() => {
      const txt = document.body.innerText;
      return {
        hasPageCountBadge: txt.includes('企划中 · 12页'),
        noLegacy12Dim: !txt.includes('0/12维') && !txt.includes('0/12 维'),
        hasTemplate: txt.includes('精简单品快报'),
        hasOutput: txt.includes('平台企划稿'),
        overflow: document.documentElement.scrollWidth > window.innerWidth,
      };
    })()`)
    assert.equal(tasksCheck.hasPageCountBadge, true, `Expected '企划中 · 12页', got ${JSON.stringify(tasksCheck)}`)
    assert.equal(tasksCheck.noLegacy12Dim, true, `Unexpected 12-dim label: ${JSON.stringify(tasksCheck)}`)
    assert.equal(tasksCheck.hasTemplate, true)
    assert.equal(tasksCheck.hasOutput, true)
    assert.equal(tasksCheck.overflow, false, 'Horizontal overflow in light task progress')
    await chrome.shot('live-light-tasks-drawer.png')

    // Dark mode check on Task Progress drawer
    await chrome.evalJs("document.documentElement.classList.add('dark')")
    await sleep(200)
    await chrome.shot('live-dark-tasks-drawer.png')
    await chrome.evalJs("document.documentElement.classList.remove('dark')")

    // 3) Open Planning Center workspace, verify workflow topbar + open 企划输出 popover
    await chrome.send('Page.navigate', { url: `${base}/#planning/center/${pid}` })
    await chrome.waitFor("document.body.innerText.includes('发起评审') && document.querySelector('button[aria-label=\"企划输出设置\"]')", 'planning center workbench workflow topbar')

    await chrome.evalJs("document.querySelector('button[aria-label=\"企划输出设置\"]').click()")
    await chrome.waitFor("document.body.innerText.includes('平台企划稿（默认）') && document.body.innerText.includes('外部终版文件')", 'planning output popover open')
    const wsOverflow = await chrome.evalJs('document.documentElement.scrollWidth > window.innerWidth')
    assert.equal(wsOverflow, false, 'Horizontal overflow in workbench')
    await chrome.shot('live-light-workbench-output.png')

    // 4) Edit 1 slide, submit internal review, fail it (V1.0 -> V2.0) so nested history table appears!
    const wfResult = await chrome.evalJs(`(async () => {
      const p = await (await fetch('/platform/v2/planning-center/projects/${pid}', { credentials: 'same-origin' })).json();
      const s0 = p.sections[0];
      await fetch('/platform/v2/planning-center/projects/${pid}/sections/' + s0.id, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: s0.revision, contentModel: { headline: '全链路信创安全无纸化会议底座' } })
      });
      const p2 = await (await fetch('/platform/v2/planning-center/projects/${pid}', { credentials: 'same-origin' })).json();
      const info1 = await (await fetch('/platform/v2/reviews/subjects/${pid}', { credentials: 'same-origin' })).json();
      const rev1 = await (await fetch('/platform/v2/reviews/subjects/${pid}/submit', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          revision: info1.revision, level: 'internal', ready: true,
          projectRevision: p2.revision,
          sections: Object.fromEntries(p2.sections.map(s => [s.id, s.revision]))
        })
      })).json();
      // Fail internal review -> V2.0
      await fetch('/platform/v2/reviews/' + rev1.id, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'confirm', revision: rev1.revision,
          minutes: { date: '2026-12-11', attendees: '内审组', body: '补充竞品对比', outcome: 'fail', disposition: '', remediation: '补充竞品对比' }
        })
      });
      return { ok: true };
    })()`)
    assert.equal(wfResult.ok, true)

    // Visit Planning Center list (Scheme A nested table) and expand V1.0 history row
    await chrome.send('Page.navigate', { url: `${base}/#planning/center` })
    await chrome.waitFor("document.body.innerText.includes('新一代智慧无纸化会议系统企划') && document.body.innerText.includes('V2.0')", 'planning center Scheme A list')
    await chrome.evalJs("document.querySelector('button[aria-label^=\"展开历史版本\"]').click()")
    await chrome.waitFor("document.body.innerText.includes('查看历史稿') && document.body.innerText.includes('V1.0')", 'expanded V1.0 history sub-table')

    const libCheck = await chrome.evalJs(`(() => {
      const txt = document.body.innerText;
      return {
        hasGuideToTasks: txt.includes('前往任务进度新建企划'),
        noStandaloneCreate: ![...document.querySelectorAll('button')].some(b => b.innerText.trim() === '新建企划'),
        hasHistoryBtn: txt.includes('查看历史稿'),
        overflow: document.documentElement.scrollWidth > window.innerWidth,
      };
    })()`)
    assert.equal(libCheck.hasGuideToTasks, true)
    assert.equal(libCheck.noStandaloneCreate, true)
    assert.equal(libCheck.hasHistoryBtn, true)
    assert.equal(libCheck.overflow, false, 'Horizontal overflow in Planning Center list')
    await chrome.shot('live-light-library-nested.png')

    await chrome.evalJs("document.documentElement.classList.add('dark')")
    await sleep(200)
    await chrome.shot('live-dark-library-nested.png')
    await chrome.evalJs("document.documentElement.classList.remove('dark')")

    // 5) Pass V2.0 internal + final (establish) -> open Outputs 16:9 read-only slide gallery!
    const pubId = await chrome.evalJs(`(async () => {
      const p = await (await fetch('/platform/v2/planning-center/projects/${pid}', { credentials: 'same-origin' })).json();
      const info = await (await fetch('/platform/v2/reviews/subjects/${pid}', { credentials: 'same-origin' })).json();
      const rev = await (await fetch('/platform/v2/reviews/subjects/${pid}/submit', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          revision: info.revision, level: 'internal', ready: true,
          projectRevision: p.revision,
          sections: Object.fromEntries(p.sections.map(s => [s.id, s.revision]))
        })
      })).json();
      await fetch('/platform/v2/reviews/' + rev.id, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'confirm', revision: rev.revision,
          minutes: { date: '2026-12-11', attendees: '内审组', body: '内审通过', outcome: 'pass', disposition: 'final', remediation: '' }
        })
      });
      const info2 = await (await fetch('/platform/v2/reviews/subjects/${pid}', { credentials: 'same-origin' })).json();
      const frev = await (await fetch('/platform/v2/reviews/' + info2.reviews[0].id, { credentials: 'same-origin' })).json();
      await fetch('/platform/v2/reviews/' + frev.id, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'confirm', revision: frev.revision,
          minutes: { date: '2026-12-11', attendees: '终审委', body: '同意立项', outcome: 'pass', disposition: 'establish', remediation: '' }
        })
      });
      const pubs = await (await fetch('/platform/v2/reviews/publications', { credentials: 'same-origin' })).json();
      return pubs.items.find(i => i.project === '${pid}')?.id || '';
    })()`)
    assert.ok(pubId, 'Expected formal planning publication ID')

    await chrome.send('Page.navigate', { url: `${base}/#planning/outputs/${pubId}` })
    await chrome.waitFor("document.body.innerText.includes('下载固化 .pptx') && document.body.innerText.includes('幻灯片缩略图')", 'outputs 16:9 slide gallery drawer')
    const outOverflow = await chrome.evalJs('document.documentElement.scrollWidth > window.innerWidth')
    assert.equal(outOverflow, false, 'Horizontal overflow in outputs gallery')
    await chrome.shot('live-light-outputs-gallery.png')

    await chrome.evalJs("document.documentElement.classList.add('dark')")
    await sleep(200)
    await chrome.shot('live-dark-outputs-gallery.png')
    await chrome.evalJs("document.documentElement.classList.remove('dark')")

    assert.equal(chrome.runtimeErrors.length, 0, `Runtime errors: ${chrome.runtimeErrors.join('; ')}`)
    console.log(JSON.stringify({ passed: true, pid, pubId, runtimeErrors: 0 }))
  } finally {
    chrome.cleanup()
    try { serverProc.kill('SIGTERM') } catch {}
  }
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
