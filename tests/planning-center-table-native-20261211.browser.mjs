import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PYTHON_CANDIDATES = [
  process.env.PYTHON312,
  '/Users/ebillyibai/.local/bin/python3.12',
  '/opt/homebrew/bin/python3.12',
  'python3.12',
].filter(Boolean)

const OUT_DIR = path.join(ROOT, 'artifacts/stitch-tmp/planning-center-table-20261211')
fs.mkdirSync(OUT_DIR, { recursive: true })

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms))
}

async function startFixture() {
  const pyBin = PYTHON_CANDIDATES.find(p => p === 'python3.12' || fs.existsSync(p)) || 'python3.12'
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
  const userDataDir = fs.mkdtempSync('/tmp/v2-table-regression-chrome-')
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
    } else if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
      runtimeErrors.push(msg.params.entry.text)
    }
  })

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Log.enable')
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 2,
    mobile: false,
  })

  const evalJs = async expression => {
    const res = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (res.exceptionDetails) {
      throw new Error(`Eval error: ${res.exceptionDetails.text} ${JSON.stringify(res.exceptionDetails.exception || {})}`)
    }
    return res.result?.value
  }

  const screenshot = async name => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    const out = path.join(OUT_DIR, name)
    fs.writeFileSync(out, Buffer.from(data, 'base64'))
    return out
  }

  return { proc, ws, send, evalJs, screenshot, runtimeErrors, userDataDir }
}

async function waitFor(evalJs, expr, timeoutMs = 15000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const val = await evalJs(expr)
    if (val) return val
    await sleep(180)
  }
  throw new Error(`waitFor timeout: ${expr}`)
}

async function run() {
  const { proc: srvProc, fixture } = await startFixture()
  const chrome = await startChrome(1440, 900)
  const report = { checks: {}, screenshots: [] }

  try {
    const base = fixture.url

    // Login as isolated admin to seed synthetic rating-matrix & ordinary table layouts
    const loginRes = await fetch(`${base}/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify(fixture.admin),
    })
    assert.ok(loginRes.ok, `Admin login failed: ${loginRes.status}`)
    const cookieHeader = (loginRes.headers.get('set-cookie') || '').split(';')[0]
    assert.ok(cookieHeader, 'Missing session cookie')

    const api = async (subpath, body) => {
      const r = await fetch(`${base}/platform/v2/planning-center${subpath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: base, Cookie: cookieHeader },
        body: JSON.stringify(body),
      })
      if (!r.ok) throw new Error(`${subpath} -> ${r.status} ${await r.text()}`)
      return r.json()
    }

    const project = await api('/projects', { name: '原生PPT表格验证项目-20261211', preset: 'system-v4' })
    const stdSec = project.sections.find(s => s.code === 'standards') || project.sections[0]
    const customSec = project.sections.find(
      s => s.code !== 'standards' && s.code !== 'cover' && s.code !== 'toc' && !s.code.startsWith('divider-'),
    ) || project.sections[1]

    const ratingSpec = {
      engine: 'smart-box-v4',
      preset: 'custom',
      root: {
        id: 'root_std',
        type: 'vstack',
        children: [
          {
            id: 'tbl_std',
            type: 'table',
            label: '产品竞争力12大维度评定标准',
            headers: ['维度', '评定等级:D', '评定等级:C', '评定等级:B', '评定等级:A', '等级评估'],
            rows: [
              ['产品线齐全', '覆盖1-2个主力型号', '初具规模覆盖主流', '产品线丰富满足定制', '体系完善生态布局', 'C'],
              ['行业应用场景', '场景适配性弱', '具备部分适应性', '灵活应用于多行业', '快速部署标杆案例', 'B'],
              ['证书资质全', '/', '拥有1~2项认证', '主流行业认证', '全面资质及荣誉', 'C'],
              ['技术先进', '/', '自主改进部分领先', '核心知识产权专利', '国内/国际领先', 'C'],
              ['功能强', '基础功能', '功能较全对标一线', '功能丰富高度集成', '模块化智能化生态', 'B'],
              ['性能稳', '/', '/', '稳定性高24H运行', '7*24H冗余自检', 'B'],
            ],
          },
        ],
      },
    }
    const stdLayRes = await api('/layouts/create-smart', {
      name: '测试-12维评定表版式',
      scope: 'shared',
      alsoActivate: true,
      recommendedSections: ['standards'],
      smartSpec: ratingSpec,
    })
    const stdLay = stdLayRes.layout || stdLayRes

    const ordSpec = {
      engine: 'smart-box-v4',
      preset: 'custom',
      root: {
        id: 'root_ord',
        type: 'vstack',
        children: [
          {
            id: 'tbl_ord',
            type: 'table',
            label: '核心指标对比表',
            headers: ['指标项', '当前版本', '规划目标'],
            rows: [
              ['启动耗时', '2.8s', '1.2s'],
              ['并发容量', '500', '2000'],
            ],
          },
        ],
      },
    }
    const ordLayRes = await api('/layouts/create-smart', {
      name: '测试-普通数据表版式',
      scope: 'shared',
      alsoActivate: true,
      recommendedSections: [customSec.code],
      smartSpec: ordSpec,
    })
    const ordLay = ordLayRes.layout || ordLayRes

    await api(`/projects/${project.id}/sections/${stdSec.id}`, {
      revision: stdSec.revision,
      layoutId: stdLay.id,
      enabled: true,
    })
    await api(`/projects/${project.id}/sections/${customSec.id}`, {
      revision: customSec.revision,
      layoutId: ordLay.id,
      enabled: true,
    })

    const seedRes = { projectId: project.id, stdTitle: stdSec.title, ordTitle: customSec.title }

    // Inject cookie into Chrome and open Planning Center workspace directly
    const [cname, cval] = cookieHeader.split('=')
    await chrome.send('Network.enable')
    await chrome.send('Network.setCookie', {
      name: cname,
      value: cval,
      url: base,
      path: '/',
    })
    await chrome.send('Page.navigate', { url: `${base}/#planning/center/${project.id}` })
    await waitFor(chrome.evalJs, `Boolean(document.querySelector('.pc-studio') && document.querySelector('.pc-stage-slide-wrap'))`)
    await chrome.evalJs(`document.fonts.ready.then(() => true)`)
    await sleep(400)

    // Collapse outer platform sidebar for clean spacious studio view
    await chrome.evalJs(`(() => {
      const btn = document.querySelector('[data-sidebar="trigger"]')
      if (btn) btn.click()
    })()`)
    await sleep(300)

    // 1. Navigate to 12-dimension standards table page
    await chrome.evalJs(`(() => {
      const leaf = [...document.querySelectorAll('.pc-t-leaf')].find(el => (el.querySelector('.pc-t-leaf-title')?.textContent || '').trim() === ${JSON.stringify(seedRes.stdTitle)})
      if (leaf) leaf.click()
    })()`)
    await waitFor(chrome.evalJs, `document.querySelector('.pc-stage-slide-wrap [data-canvas-table-id="tbl_std"]') !== null`)
    await sleep(300)

    // Switch right panel to「内容替换」and check compact Table Summary Card
    await chrome.evalJs(`(() => {
      const tab = [...document.querySelectorAll('[role="tab"]')].find(el => el.textContent && el.textContent.includes('内容替换'))
      if (tab) tab.click()
    })()`)
    await sleep(250)

    const summaryCardCheck = await chrome.evalJs(`(() => {
      const panel = document.querySelector('.pc-inspector-col')
      const txt = panel ? panel.innerText : ''
      const hasNestedTable = panel ? panel.querySelectorAll('table').length > 0 : false
      return {
        hasKindBadge: txt.includes('12 维评定业务表'),
        hasFixedCols: txt.includes('固定列'),
        hasExpandBtn: txt.includes('展开大表编辑'),
        hasNestedTable,
        preview: txt.slice(0, 320),
      }
    })()`)
    report.checks.rightPanelSummaryCard = summaryCardCheck
    assert.equal(summaryCardCheck.hasKindBadge, true, `Missing 12-dim business badge: ${summaryCardCheck.preview}`)
    assert.equal(summaryCardCheck.hasFixedCols, true, `Missing fixed column display: ${summaryCardCheck.preview}`)
    assert.equal(summaryCardCheck.hasExpandBtn, true, 'Missing 展开大表编辑 button')
    assert.equal(summaryCardCheck.hasNestedTable, false, 'Right narrow panel must NOT embed a cramped mini-table')

    // 2. Click a cell on canvas -> contextual floating toolbar appears, click grade pill -> pick 'A'
    await chrome.evalJs(`(() => {
      const cell = document.querySelector('[data-canvas-table-id="tbl_std"] [data-cell-coord="0:2"]')
      if (cell) cell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })()`)
    await sleep(200)
    const toolbarVisible = await chrome.evalJs(`document.querySelector('[data-canvas-table-toolbar="true"]') !== null`)
    report.checks.canvasFloatingToolbar = toolbarVisible
    assert.equal(toolbarVisible, true, 'Floating table action bar should appear when cell is clicked')

    // Click grade pill on row 0 -> open A/B/C/D picker -> select 'A'
    await chrome.evalJs(`(() => {
      const pill = document.querySelector('[data-canvas-table-id="tbl_std"] [data-grade-pill="0"]')
      if (pill) pill.click()
    })()`)
    await waitFor(chrome.evalJs, `document.querySelector('[data-grade-picker="true"]') !== null`)
    report.screenshots.push(await chrome.screenshot('01-canvas-rating-picker-light.png'))

    await chrome.evalJs(`(() => {
      const optA = document.querySelector('[data-grade-picker="true"] [data-grade-option="A"]')
      if (optA) optA.click()
    })()`)
    await sleep(250)
    const gradeUpdated = await chrome.evalJs(`(() => {
      const pill = document.querySelector('[data-canvas-table-id="tbl_std"] [data-grade-pill="0"]')
      return pill ? pill.textContent.trim() : ''
    })()`)
    report.checks.oneClickRatingUpdate = gradeUpdated
    assert.equal(gradeUpdated, 'A', `Expected grade pill updated to A, got ${gradeUpdated}`)

    // 3. Open Wide Expanded Table Modal from canvas toolbar
    await chrome.evalJs(`(() => {
      const btn = document.querySelector('[data-expand-table-btn="true"]')
      if (btn) btn.click()
    })()`)
    await waitFor(chrome.evalJs, `document.querySelector('[role="dialog"]') !== null && document.querySelector('[role="dialog"]').innerText.includes('产品竞争力12大维度评定标准')`)
    await sleep(250)
    report.screenshots.push(await chrome.screenshot('02-expanded-table-modal-light.png'))

    // Add a row inside wide modal and close
    const rowsBeforeAdd = await chrome.evalJs(`document.querySelectorAll('.pc-stage-slide-wrap [data-canvas-table-id="tbl_std"] tbody tr').length`)
    await chrome.evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]')
      const addRowBtn = [...dlg.querySelectorAll('button')].find(b => b.textContent && b.textContent.includes('末尾增行'))
      if (addRowBtn) addRowBtn.click()
    })()`)
    await sleep(250)
    const rowCountAfterAdd = await chrome.evalJs(`document.querySelectorAll('.pc-stage-slide-wrap [data-canvas-table-id="tbl_std"] tbody tr').length`)
    report.checks.modalAddRowSyncedToCanvas = { before: rowsBeforeAdd, after: rowCountAfterAdd }
    assert.equal(rowCountAfterAdd, rowsBeforeAdd + 1, `Expected ${rowsBeforeAdd + 1} rows after adding 1 row, got ${rowCountAfterAdd}`)

    // Close modal
    await chrome.evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]')
      const doneBtn = [...dlg.querySelectorAll('button')].find(b => b.textContent && b.textContent.includes('完成并返回画布'))
      if (doneBtn) doneBtn.click()
    })()`)
    await sleep(250)

    // 4. Switch to Ordinary Table page -> test +右列 (dynamic col insert), +下行, and Dark Mode screenshot
    await chrome.evalJs(`(() => {
      const leaf = [...document.querySelectorAll('.pc-t-leaf')].find(el => (el.querySelector('.pc-t-leaf-title')?.textContent || '').trim() === ${JSON.stringify(seedRes.ordTitle)})
      if (leaf) leaf.click()
    })()`)
    await waitFor(chrome.evalJs, `document.querySelector('.pc-stage-slide-wrap [data-canvas-table-id="tbl_ord"]') !== null`)
    await sleep(250)
    await chrome.evalJs(`(() => {
      const cell = document.querySelector('.pc-stage-slide-wrap [data-canvas-table-id="tbl_ord"] [data-cell-coord="0:1"]')
      if (cell) cell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })()`)
    await waitFor(chrome.evalJs, `document.querySelector('.pc-stage-slide-wrap [data-canvas-table-id="tbl_ord"] [data-canvas-table-toolbar="true"]') !== null`)
    await chrome.evalJs(`(() => {
      const tb = document.querySelector('.pc-stage-slide-wrap [data-canvas-table-id="tbl_ord"] [data-canvas-table-toolbar="true"]')
      const addColBtn = [...tb.querySelectorAll('button')].find(b => b.textContent && b.textContent.includes('+右列'))
      if (addColBtn) addColBtn.click()
    })()`)
    await sleep(250)
    const ordColCount = await chrome.evalJs(`document.querySelectorAll('.pc-stage-slide-wrap [data-canvas-table-id="tbl_ord"] thead th').length`)
    report.checks.ordinaryTableInsertCol = ordColCount
    assert.equal(ordColCount, 4, `Expected 4 columns after +右列, got ${ordColCount}`)

    // Switch to Dark Mode and capture both canvas toolbar + expanded modal
    await chrome.evalJs(`document.documentElement.classList.add('dark')`)
    await sleep(250)
    report.screenshots.push(await chrome.screenshot('03-ordinary-table-canvas-dark.png'))

    // Verify native .pptx export succeeds after table edits
    await sleep(900) // wait for debounced autosave
    const exportCheck = await chrome.evalJs(`(async () => {
      const r = await fetch('/platform/v2/planning-center/projects/${seedRes.projectId}/export-pptx', { method: 'POST' })
      const meta = await r.json()
      const rec = meta.export || meta
      const dl = await fetch('/platform/v2/planning-center/projects/${seedRes.projectId}/exports/' + rec.id + '/download')
      const buf = await dl.arrayBuffer()
      const bytes = new Uint8Array(buf)
      return { createStatus: r.status, downloadStatus: dl.status, size: bytes.length, isZip: bytes[0] === 0x50 && bytes[1] === 0x4b }
    })()`)
    report.checks.pptxExportAfterTableEdits = exportCheck
    assert.equal(exportCheck.createStatus, 201, `Export create failed: ${JSON.stringify(exportCheck)}`)
    assert.equal(exportCheck.downloadStatus, 200, `Export download failed: ${JSON.stringify(exportCheck)}`)
    assert.equal(exportCheck.isZip, true, 'Exported PPTX must have valid PK ZIP header')

    assert.equal(chrome.runtimeErrors.length, 0, `Runtime errors detected: ${chrome.runtimeErrors.join('; ')}`)
    report.passed = true
    console.log(JSON.stringify(report, null, 2))
  } finally {
    try { chrome.ws.close() } catch {}
    try { chrome.proc.kill('SIGTERM') } catch {}
    try { srvProc.kill('SIGTERM') } catch {}
    try { fs.rmSync(chrome.userDataDir, { recursive: true, force: true }) } catch {}
  }
}

run().catch(err => {
  console.error(err)
  process.exit(1)
})
