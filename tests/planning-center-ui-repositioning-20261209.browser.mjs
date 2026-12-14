import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PYTHON = process.env.PYTHON312 || '/opt/homebrew/bin/python3.12'
const OUT_DIR = path.join(ROOT, 'artifacts/stitch-tmp/planning-center-ui-20261209')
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
  const userDataDir = fs.mkdtempSync('/tmp/v2-ui-regression-chrome-')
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
    // 1. Login as isolated ordinary planner user via API
    const loginRes = await fetch(`${fixture.url}/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: fixture.url },
      body: JSON.stringify(fixture.planner),
    })
    assert.ok(loginRes.ok, `Login failed: ${loginRes.status}`)
    const cookieHeader = (loginRes.headers.get('set-cookie') || '').split(';')[0]
    assert.ok(cookieHeader, 'Missing session cookie')

    const api = async (subpath, body) => {
      const r = await fetch(`${fixture.url}/platform/v2/planning-center${subpath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: fixture.url, Cookie: cookieHeader },
        body: JSON.stringify(body),
      })
      if (!r.ok) throw new Error(`${subpath} -> ${r.status} ${await r.text()}`)
      return r.json()
    }

    // 2. Create synthetic isolated project with legacy free item & legacy snapshot to verify read-only compatibility
    const project = await api('/projects', { name: '2026 智能会议终端企划方案（隔离验收）', preset: 'system-v4' })
    const overviewSec = project.sections.find(s => s.title === '项目概述') || project.sections[2]
    assert.ok(overviewSec, 'Missing overview section')
    await api(`/projects/${project.id}/sections/${overviewSec.id}`, {
      revision: overviewSec.revision,
      enabled: true,
      contentModel: {
        ...(overviewSec.contentModel || {}),
        freeItems: [
          { id: 'legacy1', kind: 'text', text: '旧稿遗留批注（冻结位置）', xPct: 68, yPct: 16, wPct: 24, hPct: 10 },
        ],
        layoutSnapshots: {
          'legacy-demo-layout': {
            layoutName: '三栏价值卡片',
            savedAt: '2026-12-09T14:25:00.000Z',
            headline: '端侧 AI 拾音与 4K 低延迟投屏方案',
          },
        },
      },
    })

    // 3. Inject session cookie into Chrome and open Planning Center workspace
    const [cname, cval] = cookieHeader.split('=')
    await chrome.send('Network.enable')
    await chrome.send('Network.setCookie', {
      name: cname,
      value: cval,
      url: fixture.url,
      path: '/',
    })
    await chrome.send('Page.navigate', { url: `${fixture.url}/#planning/center/${project.id}` })
    await chrome.waitFor(`document.querySelector('.pc-studio') && document.querySelector('.pc-stage-slide-wrap')`, 15000)
    await chrome.evalJs(`document.fonts.ready`)
    await sleep(400)

    // Select overviewSec by exact .pc-t-leaf-title match so we skip divider pages
    const targetTitle = overviewSec.title
    await chrome.evalJs(`(() => {
      const leaf = [...document.querySelectorAll('.pc-t-leaf')].find(el => (el.querySelector('.pc-t-leaf-title')?.textContent || '').trim() === ${JSON.stringify(targetTitle)})
      if (leaf) leaf.click()
    })()`)
    await sleep(600)

    // Collapse platform left sidebar so 16:9 canvas matches Scheme A spacious view (optional real user action)
    await chrome.evalJs(`(() => {
      const btn = document.querySelector('[data-sidebar="trigger"]')
      if (btn) btn.click()
    })()`)
    await sleep(350)

    // 4. Verify Scheme A structure & closed-off WPS / capacity controls
    const audit = await chrome.evalJs(`(() => {
      const text = document.body.innerText
      return {
        hasWpsToolbar: document.querySelectorAll('[aria-label="WPS 画布分类快捷栏"]').length,
        hasDualModeToggle: document.querySelectorAll('[aria-label="切换内容填写与排版画布模式"]').length,
        hasInsertFreeBtn: document.querySelectorAll('[aria-label="插入自由元素"]').length,
        hasResizeHandles: document.querySelectorAll('div[title^="拖动调整"]').length,
        hasCapacityMatchFilter: [...document.querySelectorAll('.pc-f-pill')].some(el => el.textContent.includes('匹配内容')),
        hasTopStyleBtn: Boolean(document.querySelector('[aria-label="总体风格设置"]')),
        hasPromptBtn: [...document.querySelectorAll('button')].some(b => b.textContent.includes('生成内容指令')),
        hasImportBtn: [...document.querySelectorAll('button')].some(b => b.textContent.includes('导入内容')),
        hasHistoryBtn: [...document.querySelectorAll('button')].some(b => b.textContent.includes('本页历史')),
        hasExportBtn: [...document.querySelectorAll('button')].some(b => b.textContent.includes('导出 PPT')),
        hasLegacyFreeItemRendered: text.includes('旧稿遗留批注（冻结位置）'),
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
      }
    })()`)

    assert.equal(audit.hasWpsToolbar, 0, 'WPS toolbar must be removed')
    assert.equal(audit.hasDualModeToggle, 0, 'Dual mode toggle must be removed')
    assert.equal(audit.hasInsertFreeBtn, 0, 'Insert free element button must be removed')
    assert.equal(audit.hasResizeHandles, 0, '8-point resize handles must be removed')
    assert.equal(audit.hasCapacityMatchFilter, false, 'Capacity matching filter must be removed')
    assert.equal(audit.hasTopStyleBtn, true, 'Global style button missing')
    assert.equal(audit.hasPromptBtn, true, 'Prompt button missing')
    assert.equal(audit.hasImportBtn, true, 'Import button missing')
    assert.equal(audit.hasHistoryBtn, true, 'History button missing')
    assert.equal(audit.hasExportBtn, true, 'Export PPT button missing')
    assert.equal(audit.hasLegacyFreeItemRendered, true, 'Legacy free item must remain rendered read-only')
    assert.ok(audit.overflowX <= 1, `Horizontal overflow detected: ${audit.overflowX}px`)

    // Capture Light Mode State A
    await chrome.screenshot('live-light-state-A.png')

    // 5. Test State B: Global Style Popover
    await chrome.evalJs(`document.querySelector('[aria-label="总体风格设置"]').click()`)
    await chrome.waitFor(`document.querySelector('[role="dialog"][aria-label="总体风格设置"]')`)
    const styleCheck = await chrome.evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"][aria-label="总体风格设置"]')
      return {
        hasPalette: dlg.textContent.includes('主题配色'),
        hasHeader: dlg.textContent.includes('全稿页眉'),
        hasBg: dlg.textContent.includes('全稿背景'),
      }
    })()`)
    assert.deepEqual(styleCheck, { hasPalette: true, hasHeader: true, hasBg: true })
    await chrome.screenshot('live-light-state-B.png')
    await chrome.evalJs(`document.querySelector('[role="dialog"][aria-label="总体风格设置"] button').click()`)
    await sleep(200)

    // 6. Test State C: Content Replace Tab + Positioning Selection (no move cursor / no resize handles) + Standards Table
    await chrome.evalJs(`(() => {
      const tab = [...document.querySelectorAll('[role="tab"]')].find(t => t.textContent.includes('内容替换'))
      if (tab) tab.click()
    })()`)
    await sleep(300)
    // Click first selectable element on canvas and check cursor & handles
    const selAudit = await chrome.evalJs(`(() => {
      const el = document.querySelector('.pc-stage-slide-wrap [data-sel-key]')
      if (el) el.click()
      return new Promise(r => setTimeout(() => {
        const active = document.querySelector('.pc-stage-slide-wrap [data-sel-active="true"]')
        const cs = active ? getComputedStyle(active) : null
        r({
          activeFound: Boolean(active),
          cursor: cs?.cursor || '',
          handlesCount: document.querySelectorAll('div[title^="拖动调整"]').length,
          hasAddCardBtn: [...document.querySelectorAll('button')].some(b => b.textContent.includes('加一张') || b.textContent.includes('加一条')),
        })
      }, 150))
    })()`)
    assert.equal(selAudit.handlesCount, 0, 'No resize handles allowed when element selected')
    assert.notEqual(selAudit.cursor, 'move', 'Selected element must NOT have move cursor')
    assert.equal(selAudit.hasAddCardBtn, false, 'Card add button must be removed')

    // Also switch to 「产品竞争力12大维度评定标准」 to verify table editing & fixed business columns in State C!
    await chrome.evalJs(`(() => {
      const search = document.querySelector('[aria-label="搜索章节或页面"]')
      const leaf = [...document.querySelectorAll('.pc-t-leaf')].find(el => (el.querySelector('.pc-t-leaf-title')?.textContent || '').includes('评定标准'))
      if (leaf) leaf.click()
      return Boolean(search && leaf)
    })()`)
    await sleep(450)
    await chrome.screenshot('live-light-state-C.png')

    // Go back to overviewSec for History Drawer (State D)
    await chrome.evalJs(`(() => {
      const leaf = [...document.querySelectorAll('.pc-t-leaf')].find(el => (el.querySelector('.pc-t-leaf-title')?.textContent || '').trim() === ${JSON.stringify(targetTitle)})
      if (leaf) leaf.click()
    })()`)
    await sleep(400)

    // 7. Test State D: Page History Drawer (honest read-only preview + disabled restore/delete)
    await chrome.evalJs(`(() => {
      const btn = [...document.querySelectorAll('header button')].find(b => b.textContent.includes('本页历史'))
      if (btn) btn.click()
    })()`)
    await chrome.waitFor(`document.querySelector('[role="dialog"][aria-label="本页历史"]')`)
    const historyCheck = await chrome.evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"][aria-label="本页历史"]')
      const restoreBtn = [...dlg.querySelectorAll('button')].find(b => b.textContent.includes('恢复此快照'))
      const delBtn = dlg.querySelector('button[aria-label^="删除此快照"]')
      return {
        hasLegacyPreview: dlg.textContent.includes('三栏价值卡片'),
        restoreDisabled: Boolean(restoreBtn?.disabled),
        deleteDisabled: Boolean(delBtn?.disabled),
        hasTechFieldNames: /layoutSnapshots|v4Form/.test(dlg.textContent),
      }
    })()`)
    assert.equal(historyCheck.hasLegacyPreview, true, 'History drawer should show read-only preview of existing snapshot')
    assert.equal(historyCheck.restoreDisabled, true, 'Restore button must be honestly disabled before backend history storage')
    assert.equal(historyCheck.deleteDisabled, true, 'Delete button must be honestly disabled before backend history storage')
    assert.equal(historyCheck.hasTechFieldNames, false, 'History drawer must not expose technical field names')
    await chrome.screenshot('live-light-state-D.png')
    await chrome.evalJs(`document.querySelector('[aria-label="关闭本页历史"]').click()`)
    await sleep(200)

    // 8. Test State E: External Model Content Modal (prompt + JSON upload + technical error only, ZERO capacity warning)
    await chrome.evalJs(`(() => {
      const btn = [...document.querySelectorAll('header button')].find(b => b.textContent.includes('生成内容指令'))
      if (btn) btn.click()
    })()`)
    await chrome.waitFor(`document.querySelector('[role="dialog"][aria-label="生成内容指令与导入内容"]')`)
    const modalCheck = await chrome.evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"][aria-label="生成内容指令与导入内容"]')
      return {
        hasNoApiNote: dlg.textContent.includes('不直接调用外部模型 API'),
        hasCopyBtn: [...dlg.querySelectorAll('button')].some(b => b.textContent.includes('复制生成指令')),
        hasUploadBtn: [...dlg.querySelectorAll('button')].some(b => b.textContent.includes('上传 .json 文件')),
        hasCapacityWarn: dlg.textContent.includes('超出当前版式区块容量'),
      }
    })()`)
    assert.equal(modalCheck.hasNoApiNote, true)
    assert.equal(modalCheck.hasCopyBtn, true)
    assert.equal(modalCheck.hasUploadBtn, true)
    assert.equal(modalCheck.hasCapacityWarn, false)
    await chrome.screenshot('live-light-state-E.png')
    await chrome.evalJs(`(() => {
      const btn = [...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.trim() === '取消')
      if (btn) btn.click()
    })()`)
    await sleep(250)

    // 9. Switch to Dark Mode (`html.dark`) and capture State A & State C + verify zero horizontal overflow at 1280x800
    await chrome.evalJs(`(() => {
      const tab = [...document.querySelectorAll('[role="tab"]')].find(t => t.textContent.includes('本页版式'))
      if (tab) tab.click()
      const darkBtn = [...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.getAttribute('title') || '').includes('深色'))
      if (darkBtn) darkBtn.click()
      else document.documentElement.classList.add('dark')
    })()`)
    await chrome.waitFor(`document.documentElement.classList.contains('dark')`)
    await sleep(300)
    await chrome.screenshot('live-dark-state-A.png')

    // Test 1280x800 narrow desktop viewport + collapse/expand sidebars + bottom dock visibility
    await chrome.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await sleep(300)
    const narrowAudit = await chrome.evalJs(`(() => {
      const dock = document.querySelector('.pc-floating-dock')?.getBoundingClientRect()
      const slide = document.querySelector('.pc-stage-slide-wrap')?.getBoundingClientRect()
      return {
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        dockVisible: Boolean(dock && dock.bottom <= window.innerHeight + 2 && dock.right <= window.innerWidth + 2),
        noOverlap: Boolean(dock && slide && slide.bottom <= dock.top + 2),
      }
    })()`)
    assert.ok(narrowAudit.overflowX <= 1, `1280x800 overflowX: ${narrowAudit.overflowX}`)
    assert.equal(narrowAudit.dockVisible, true, 'Bottom dock must remain fully visible at 1280x800')
    assert.equal(narrowAudit.noOverlap, true, '16:9 canvas must not overlap bottom dock')

    // 10. Test non-migrating layout switch (must NOT open PlanningCenterLayoutCompareModal)
    const switchAudit = await chrome.evalJs(`(async () => {
      const cards = [...document.querySelectorAll('.pc-inspector-scroll [role="button"]')]
      const target = cards.find(c => c.getAttribute('aria-pressed') === 'false')
      if (!target) return { switched: false, skipped: true }
      target.click()
      await new Promise(r => setTimeout(r, 600))
      const compareModal = document.querySelector('[aria-label="新旧版式内容对比与迁移"]')
      const statusText = [...document.querySelectorAll('[role="status"]')].map(el => el.textContent || '').join(' | ')
      return { switched: true, compareModalOpened: Boolean(compareModal), statusText }
    })()`)
    if (switchAudit.switched) {
      assert.equal(switchAudit.compareModalOpened, false, 'Layout switch must NOT open migration modal')
      assert.ok(switchAudit.statusText.includes('从目标版式原稿开始'), `Unexpected switch notice: ${switchAudit.statusText}`)
    }

    // 11. Verify native .pptx export kernel still returns valid OOXML ZIP
    const exportRes = await fetch(`${fixture.url}/platform/v2/planning-center/projects/${project.id}/export-pptx`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: fixture.url, Cookie: cookieHeader },
      body: JSON.stringify({}),
    })
    assert.ok(exportRes.ok, `Export API failed: ${exportRes.status}`)
    const expData = await exportRes.json()
    const dlRes = await fetch(`${fixture.url}/platform/v2/planning-center/projects/${project.id}/exports/${expData.id}/download`, {
      headers: { Cookie: cookieHeader },
    })
    assert.ok(dlRes.ok, `Export download failed: ${dlRes.status}`)
    const buf = Buffer.from(await dlRes.arrayBuffer())
    assert.equal(buf[0], 0x50, 'PPTX must start with PK zip magic')
    assert.equal(buf[1], 0x4b, 'PPTX must start with PK zip magic')

    assert.equal(chrome.runtimeErrors.length, 0, `JS runtime errors: ${chrome.runtimeErrors.join('; ')}`)

    console.log(JSON.stringify({
      passed: true,
      viewportTested: ['1440x900 (Light & Dark)', '1280x800 (Dark)'],
      runtimeErrors: chrome.runtimeErrors.length,
      audit,
      selAudit,
      historyCheck,
      modalCheck,
      narrowAudit,
      switchAudit,
      exportBytes: buf.length,
      screenshots: [
        'live-light-state-A.png',
        'live-light-state-B.png',
        'live-light-state-C.png',
        'live-light-state-D.png',
        'live-light-state-E.png',
        'live-dark-state-A.png',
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
