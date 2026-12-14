import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PYTHON = process.env.PYTHON312 || '/Users/ebillyibai/.local/bin/python3.12'
const OUT_DIR = path.join(ROOT, 'artifacts/stitch-tmp/data-control-20261212')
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
  const userDataDir = fs.mkdtempSync('/tmp/v2-data-control-chrome-')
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

  const clickButtonByText = async (text, exact = false) => {
    const clicked = await evalJs(`(() => {
      const btns = Array.from(document.querySelectorAll('main button, [role="dialog"] button, [role="menuitem"]'))
      const target = btns.find(b => {
        const label = (b.textContent || '').trim()
        return !b.disabled && (${exact ? `label === ${JSON.stringify(text)}` : `label.includes(${JSON.stringify(text)})`})
      })
      if (!target) return false
      target.click()
      return true
    })()`)
    assert.ok(clicked, `Expected clickable button ${exact ? 'matching' : 'containing'} "${text}"`)
    await sleep(220)
  }

  const screenshot = async filename => {
    await sleep(260)
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    const outPath = path.join(OUT_DIR, filename)
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'))
    return outPath
  }

  const setViewport = async (w, h, mobile = false) => {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile })
    await sleep(200)
  }

  const checkOverflow = async label => {
    const metrics = await evalJs(`({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth })`)
    assert.ok(
      metrics.scrollWidth <= metrics.innerWidth + 1,
      `Horizontal overflow at ${label}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`
    )
    return metrics
  }

  const close = async () => {
    try { ws.close() } catch {}
    try { proc.kill('SIGTERM') } catch {}
    await sleep(300)
    try { fs.rmSync(userDataDir, { recursive: true, force: true }) } catch {}
  }

  return { send, evalJs, waitFor, clickButtonByText, screenshot, setViewport, checkOverflow, runtimeErrors, close }
}

async function loginCookie(url, creds) {
  const res = await fetch(`${url}/platform/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: url },
    body: JSON.stringify(creds),
  })
  assert.ok(res.ok, `Login failed for ${creds.login}`)
  const cookieHeader = (res.headers.get('set-cookie') || '').split(';')[0]
  const [name, value] = cookieHeader.split('=')
  return { name, value }
}

async function main() {
  const { proc: serverProc, fixture } = await startFixture()
  const chrome = await startChrome(1440, 900)
  const report = { passed: false, checks: {} }

  try {
    // 1. Verify normal user cannot access #management/data-control/tasks
    if (fixture.user || fixture.planner) {
      const userCookie = await loginCookie(fixture.url, fixture.user || fixture.planner)
      await chrome.send('Network.setCookie', {
        name: userCookie.name,
        value: userCookie.value,
        url: fixture.url,
      })
      await chrome.send('Page.navigate', { url: `${fixture.url}/#management/data-control/tasks` })
      await chrome.waitFor(`document.querySelector('header') !== null`)
      await sleep(500)
      const userCheck = await chrome.evalJs(`({
        hasDataControlHeading: Boolean(document.getElementById('dc-title')),
        hasSidebarEntry: Array.from(document.querySelectorAll('aside button')).some(b => (b.textContent || '').includes('数据管控')),
      })`)
      assert.equal(userCheck.hasDataControlHeading, false, 'Normal user must NOT see Data Control page')
      assert.equal(userCheck.hasSidebarEntry, false, 'Normal user must NOT see Data Control sidebar item')
      report.checks.normalUserBlocked = true
    }

    // 2. Login as admin and navigate directly to #management/data-control/tasks
    const adminCookie = await loginCookie(fixture.url, fixture.admin)
    // Changing a cookie does not refresh an already-mounted session. Navigate
    // away first so the admin page boots with its own authenticated session.
    await chrome.send('Page.navigate', { url: 'about:blank' })
    await chrome.waitFor(`location.href === 'about:blank'`)
    await chrome.send('Network.clearBrowserCookies')
    await chrome.send('Network.setCookie', {
      name: adminCookie.name,
      value: adminCookie.value,
      url: fixture.url,
    })
    await chrome.send('Page.navigate', { url: `${fixture.url}/#management/data-control/tasks` })
    await chrome.waitFor(`Boolean(document.getElementById('dc-title'))`)
    await sleep(400)

    await chrome.waitFor(`document.body.innerText.includes('所有业务操作记录实际操作者')`, 20000)

    // Verify default real mode & zero count badge on 操作管理
    const realState = await chrome.evalJs(`(() => {
      const text = document.body.innerText
      const opsBtn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes('操作管理'))
      return {
        isRealMode: text.includes('真实服务模式'),
        hasGapNotice: text.includes('所有业务操作记录实际操作者'),
        opsText: (opsBtn?.textContent || '').trim(),
      }
    })()`)
    assert.equal(realState.isRealMode, true, 'Must default to real mode, never auto-demo')
    assert.equal(realState.hasGapNotice, true, 'Must display connected real-service notice')
    assert.equal(/\d/.test(realState.opsText), false, `操作管理 must have NO count number, got: ${realState.opsText}`)
    report.checks.realModeDefaultAndOpsNoCount = true
    await chrome.screenshot('live-01-real-mode-light.png')

    // Real backend integration: UI-created task and original workbench transport.
    await chrome.clickButtonByText('代新建任务')
    await chrome.waitFor(`Boolean(document.querySelector('[role="dialog"] input'))`)
    await chrome.evalJs(`(() => {
      const root = document.querySelector('[role="dialog"]')
      const kind = root.querySelectorAll('select')[0]
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(kind, 'research')
      kind.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    await sleep(250)
    await chrome.evalJs(`(() => {
      const root = document.querySelector('[role="dialog"]')
      const title = root.querySelector('input')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(title, '后端联调真实调研')
      title.dispatchEvent(new Event('input', { bubbles: true }))
      const owner = root.querySelectorAll('select')[2]
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(owner, ${JSON.stringify(fixture.planner.id)})
      owner.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    await chrome.clickButtonByText('确认创建', true)
    await chrome.waitFor(`!document.querySelector('[role="dialog"]') && document.body.innerText.includes('后端联调真实调研')`, 20000)
    const created = await chrome.evalJs(`(async () => {
      const response = await fetch('/platform/v2/data-control/tasks?q=' + encodeURIComponent('后端联调真实调研'))
      return (await response.json()).items[0]
    })()`)
    assert.equal(created.owner.accountId, fixture.planner.id)
    await chrome.clickButtonByText('后端联调真实调研')
    await chrome.clickButtonByText('打开内容编辑')
    await chrome.waitFor(`document.body.innerText.includes('管理员正在管理') && location.hash.includes('planning/research/')`, 20000)
    await chrome.waitFor(`Boolean(document.querySelector('[contenteditable="true"][role="textbox"]'))`, 20000)
    await chrome.evalJs(`(() => {
      const editor = document.querySelector('[contenteditable="true"][role="textbox"]')
      editor.focus()
      const range = document.createRange(); range.selectNodeContents(editor); range.collapse(false)
      const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range)
    })()`)
    await chrome.send('Input.insertText', { text: '浏览器真实管理员保存验证' })
    let realSaved = false
    for (let attempt = 0; attempt < 30; attempt++) {
      realSaved = await chrome.evalJs(`(async () => {
        const response = await fetch('/platform/v2/data-control/workbench/${created.id}')
        return JSON.stringify(await response.json()).includes('浏览器真实管理员保存验证')
      })()`)
      if (realSaved) break
      await sleep(250)
    }
    assert.equal(realSaved, true, 'Original editor must save real content through authorized management transport')
    report.checks.realCreateAndOriginalEditorSave = true
    await chrome.screenshot('backend-real-workbench.png')
    await chrome.clickButtonByText('返回数据管控', true)
    await chrome.waitFor(`Boolean(document.getElementById('dc-title'))`, 20000)

    // 3. Explicitly switch to Isolated Demo mode
    await chrome.clickButtonByText('切换隔离演示')
    await chrome.waitFor(`document.body.innerText.includes('2027 春季旗舰智能厨电产品企划案')`)

    // Verify pure minimal columns & pure V2.0 version (no 轮次 text in main table)
    const tableCheck = await chrome.evalJs(`(() => {
      const headers = Array.from(document.querySelectorAll('thead th')).map(th => (th.textContent || '').trim()).filter(Boolean)
      const bodyText = document.querySelector('tbody')?.innerText || ''
      return {
        headers,
        hasVersionV2: bodyText.includes('V2.0'),
        hasNoRoundNoise: !bodyText.includes('第2轮') && !bodyText.includes('第1轮'),
      }
    })()`)
    assert.deepEqual(tableCheck.headers, ['任务名称', '负责人', '当前阶段', '业务版本', '完成预期', '更新时间', '操作'])
    assert.equal(tableCheck.hasVersionV2, true, 'Expected pure V2.0 version')
    assert.equal(tableCheck.hasNoRoundNoise, true, 'Version column must NOT include round text')
    report.checks.pureMinimalTaskColumns = tableCheck.headers
    await chrome.screenshot('live-02-global-tasks-light.png')

    // 4. Open Task Detail Drawer (simplified plain Chinese)
    await chrome.clickButtonByText('2027 春季旗舰智能厨电产品企划案')
    await chrome.waitFor(`document.body.innerText.includes('修改旧版本内容')`)
    await chrome.screenshot('live-03-task-drawer-light.png')
    await chrome.evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await sleep(250)

    // 5. Switch to 评审任务 tab & open Review Conclusion Modal (plain Chinese)
    await chrome.clickButtonByText('评审任务')
    await chrome.waitFor(`document.body.innerText.includes('修改结论')`)
    const reviewHeaders = await chrome.evalJs(
      `Array.from(document.querySelectorAll('thead th')).map(th => (th.textContent || '').trim()).filter(Boolean)`
    )
    assert.deepEqual(reviewHeaders, ['任务名称', '负责人', '当前阶段', '业务版本', '评审状态', '评审日期', '操作'])
    await chrome.clickButtonByText('修改结论')
    await chrome.waitFor(`document.body.innerText.includes('只改记录，不影响现在') && document.body.innerText.includes('确认后会同步产生以下变化')`)
    await chrome.screenshot('live-04-review-modal-light.png')
    await chrome.clickButtonByText('取消')

    // 6. Switch to 人员任务管理 (Option P3) & verify 5 minimalist metrics + inline expanded panel
    await chrome.clickButtonByText('人员任务管理')
    await chrome.waitFor(`document.body.innerText.includes('进行中调研') && document.body.innerText.includes('一键批量转交名下任务')`)
    const peopleHeaders = await chrome.evalJs(
      `Array.from(document.querySelectorAll('table[aria-label="人员任务管理列表"] > thead th')).map(th => (th.textContent || '').trim()).filter(Boolean)`
    )
    assert.deepEqual(peopleHeaders, ['人员', '部门', '账号状态', '进行中调研', '进行中企划', '当前待评审', '逾期数', '操作'])
    report.checks.peopleP3Columns = peopleHeaders
    await chrome.screenshot('live-05-people-p3-light.png')

    // 7. Switch to 全局成果管理 & verify 5 pure columns + Output Detail Drawer (16:9 slide preview)
    await chrome.clickButtonByText('全局成果管理')
    await chrome.waitFor(`document.body.innerText.includes('正式成果') && document.body.innerText.includes('2026Q4 智能净饮机系列企划案')`)
    const outputHeaders = await chrome.evalJs(
      `Array.from(document.querySelectorAll('thead th')).map(th => (th.textContent || '').trim()).filter(Boolean)`
    )
    assert.deepEqual(outputHeaders, ['成果名称', '负责人', '文件格式', '业务版本', '更新时间', '操作'])
    report.checks.pureOutputColumns = outputHeaders
    await chrome.clickButtonByText('预览')
    await chrome.waitFor(`document.body.innerText.includes('16:9 幻灯片只读预览') && document.body.innerText.includes('谁引用了这份成果')`)
    await chrome.screenshot('live-06-output-drawer-light.png')
    await chrome.evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await sleep(250)

    // 8. Click external 回收站 & open 彻底删除进度 drawer + retry failed item
    await chrome.clickButtonByText('回收站')
    await chrome.waitFor(`document.body.innerText.includes('旧十二维历史资料一次性清理')`)
    await chrome.clickButtonByText('进度', true)
    await chrome.waitFor(`document.body.innerText.includes('彻底删除进度') && document.body.innerText.includes('平台服务器与备份') && document.body.innerText.includes('员工电脑 / 浏览器本地')`)
    await chrome.screenshot('live-07-purge-progress-light.png')
    await chrome.clickButtonByText('重试失败项')
    await chrome.waitFor(`document.body.innerText.includes('重试后已删净并核验通过')`)
    await chrome.evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await sleep(250)

    // 9. Dark mode + responsive overflow checks (1440 / 1024 / 390)
    await chrome.clickButtonByText('全局任务管理')
    await sleep(250)
    await chrome.evalJs(`document.documentElement.classList.add('dark')`)
    await sleep(260)
    await chrome.checkOverflow('1440-dark-tasks')
    await chrome.screenshot('live-08-global-tasks-dark.png')

    await chrome.clickButtonByText('人员任务管理')
    await sleep(260)
    await chrome.checkOverflow('1440-dark-people')
    await chrome.screenshot('live-09-people-p3-dark.png')

    await chrome.setViewport(1024, 800, false)
    await chrome.checkOverflow('1024-dark-people')

    await chrome.setViewport(390, 844, true)
    await chrome.checkOverflow('390-dark-people')
    await chrome.evalJs(`document.documentElement.classList.remove('dark')`)
    await sleep(200)
    await chrome.checkOverflow('390-light-people')
    await chrome.screenshot('live-10-mobile-390-light.png')

    assert.equal(chrome.runtimeErrors.length, 0, `JS runtime errors: ${chrome.runtimeErrors.join('; ')}`)
    report.checks.jsErrors = 0
    report.checks.responsiveWidths = [1440, 1024, 390]
    report.checks.lightDark = true
    report.passed = true
    console.log(JSON.stringify(report, null, 2))
  } catch (error) {
    console.error('BROWSER STATE:', await chrome.evalJs(`({ url: location.href, text: document.body.innerText.slice(0, 5000) })`))
    console.error('RUNTIME ERRORS:', chrome.runtimeErrors)
    await chrome.screenshot('backend-failure.png')
    throw error
  } finally {
    await chrome.close()
    try { serverProc.kill('SIGTERM') } catch {}
  }
}

main().catch(err => {
  console.error('BROWSER TEST FAILED:', err)
  process.exit(1)
})
