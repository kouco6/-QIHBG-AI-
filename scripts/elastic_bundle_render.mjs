#!/usr/bin/env node
/**
 * Official Headless Chrome renderer for Elastic Bundle Kit:
 *  1) html-shots <jobs.json>         -> renders 1280x720 crisp Chinese HTML slide previews to PNG
 *  2) qa-layouts <layoutsDir> <out>  -> renders real SmartBoxCanvas layouts via Vite + runs DOM/overflow/placeholder/elastic checks
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..')
const require = createRequire(import.meta.url)

function findPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_MODULE,
    path.join(REPO_ROOT, 'web/node_modules/playwright-core'),
    path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core'),
    'playwright-core',
    'playwright',
  ].filter(Boolean)
  for (const mod of candidates) {
    try {
      return require(mod)
    } catch {
      // keep searching
    }
  }
  throw new Error('未找到 playwright-core。请设置 PLAYWRIGHT_MODULE 或安装 playwright-core。')
}

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean)
  for (const p of candidates) {
    if (fs.existsSync(p)) return p
  }
  return undefined
}

async function runHtmlShots(jobsJsonPath) {
  const jobs = JSON.parse(fs.readFileSync(jobsJsonPath, 'utf8'))
  const { chromium } = findPlaywright()
  const execPath = findChromeExecutable()
  const browser = await chromium.launch({
    headless: true,
    ...(execPath ? { executablePath: execPath } : {}),
  })
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
    const page = await context.newPage()
    for (const job of jobs) {
      fs.mkdirSync(path.dirname(job.pngPath), { recursive: true })
      const url = 'file://' + path.resolve(job.htmlPath)
      await page.goto(url, { waitUntil: 'load' })
      await page.evaluate(() => document.fonts ? document.fonts.ready : Promise.resolve())
      await page.locator('img').evaluateAll(imgs =>
        Promise.all(imgs.map(i => (i.complete ? Promise.resolve() : new Promise(r => { i.onload = r; i.onerror = r })))),
      )
      await page.screenshot({ path: job.pngPath, type: 'png' })
    }
    console.log(JSON.stringify({ ok: true, rendered: jobs.length }))
  } finally {
    await browser.close()
  }
}

async function runQaLayouts(layoutsDir, outDir, themeArg) {
  const { createServer } = await import(path.join(REPO_ROOT, 'web/node_modules/vite/dist/node/index.js'))
  const absLayouts = path.resolve(layoutsDir)
  const absOut = path.resolve(outDir)
  const renderedDir = path.join(absOut, 'rendered')
  fs.mkdirSync(renderedDir, { recursive: true })

  const defaultTheme = {
    isDark: false,
    canvasBg: 'FFFFFF',
    cardBg: 'FFFFFF',
    divider: 'DCE3EC',
    titleText: '1E293B',
    bodyText: '334155',
    mutedText: '64748B',
    accentPrimary: '2563EB',
    accentSecondary: '0EA5E9',
    accentSoft: 'EFF6FF',
    tableHeaderBg: '1E3A8A',
    tableHeaderText: 'FFFFFF',
  }
  const themeOverride = themeArg && fs.existsSync(themeArg) ? JSON.parse(fs.readFileSync(themeArg, 'utf8')) : {}
  const activeTheme = { ...defaultTheme, ...themeOverride }

  const folders = fs
    .readdirSync(absLayouts, { withFileTypes: true })
    .filter(d => d.isDirectory() && fs.existsSync(path.join(absLayouts, d.name, 'elastic.json')))
    .map(d => d.name)
    .sort()

  const qaHtmlPath = '/__elastic_qa__.html'
  const qaEntryPath = '/__elastic_qa_entry__.tsx'

  const qaHtml = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 1280px; height: 720px; overflow: hidden; background: #FFFFFF; font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif; }
  #slide-shell { width: 1280px; height: 720px; display: flex; flex-direction: column; container-type: inline-size; background: #FFFFFF; position: relative; }
  #slide-header { height: 14.2%; padding: 0 3.4cqw; display: flex; align-items: flex-end; padding-bottom: 1.0cqw; border-bottom: 1px solid #E2E8F0; flex-shrink: 0; }
  #slide-title { font-size: 2.15cqw; font-weight: 800; color: #1E293B; line-height: 1.2; }
  #root { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  #slide-footer { height: 5.5%; padding: 0 3.4cqw; display: flex; align-items: center; justify-content: space-between; font-size: 0.85cqw; color: #94A3B8; flex-shrink: 0; }
</style>
</head>
<body>
  <div id="slide-shell">
    <div id="slide-header"><div id="slide-title">版式视觉验收</div></div>
    <div id="root"></div>
    <div id="slide-footer"><span>企划中心 · smart-box-v4 实机渲染验收</span><span id="slide-meta"></span></div>
  </div>
  <script type="module" src="${qaEntryPath}"></script>
</body>
</html>`

  const qaEntry = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { SmartBoxCanvas } from '/底层能力/交互组件/src/ui/ppt-box-tree.tsx'

const BASE_THEME = ${JSON.stringify(activeTheme)}
declare global {
  interface Window {
    qaRender: (folder: string, spec: any, title?: string, overrides?: any) => void
    qaSpec: any
    qaReady: boolean
  }
}
const rootEl = document.getElementById('root')!
const root = createRoot(rootEl)
window.qaReady = false
window.qaRender = (folder, spec, title = '', overrides = {}, manifest = window.qaManifest || {}) => {
  window.qaSpec = spec
  window.qaManifest = manifest
  const tEl = document.getElementById('slide-title')
  const mEl = document.getElementById('slide-meta')
  const hEl = document.getElementById('slide-header')
  const fEl = document.getElementById('slide-footer')
  const merged = { ...BASE_THEME, ...overrides }
  const ltype = String(manifest?.layoutType || '')
  const secs = Array.isArray(manifest?.recommendedSections) ? manifest.recommendedSections.map(String) : []
  const isFullBleed =
    ltype.startsWith('cover') ||
    ltype === 'toc' ||
    ltype === 'divider' ||
    ltype === 'ending' ||
    secs.some(s => s === 'cover' || s === 'toc' || s === 'ending' || s === 'divider' || s.startsWith('divider-'))
  if (hEl) hEl.style.display = isFullBleed ? 'none' : 'flex'
  if (fEl) fEl.style.display = isFullBleed ? 'none' : 'flex'
  if (tEl) {
    tEl.textContent = title || folder
    tEl.style.color = '#' + String(merged.accentPrimary || '2563EB').replace(/^#/, '')
  }
  if (mEl) mEl.textContent = folder
  root.render(
    React.createElement(SmartBoxCanvas, {
      root: spec.root,
      theme: merged,
      layoutId: folder,
      assetBaseUrl: '/qa-assets',
      isEditor: false,
      readOnly: true,
      fullBleed: isFullBleed,
    })
  )
  requestAnimationFrame(() => { window.qaReady = true })
}
const params = new URLSearchParams(location.search)
const folder = params.get('folder')
if (folder) {
  Promise.all([
    fetch('/qa-meta/' + encodeURIComponent(folder) + '/elastic.json').then(r => r.json()),
    fetch('/qa-meta/' + encodeURIComponent(folder) + '/manifest.json').then(r => (r.ok ? r.json() : {})).catch(() => ({})),
  ]).then(([spec, manifest]) => {
    window.qaRender(folder, spec, manifest?.name || folder, {}, manifest)
  })
}
`

  const server = await createServer({
    configFile: false,
    root: REPO_ROOT,
    logLevel: 'error',
    optimizeDeps: {
      noDiscovery: true,
      include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
    },
    resolve: {
      alias: {
        react: path.join(REPO_ROOT, 'web/node_modules/react'),
        'react-dom': path.join(REPO_ROOT, 'web/node_modules/react-dom'),
      },
    },
    plugins: [
      {
        name: 'elastic-qa-virtual',
        resolveId(id) {
          if (id === qaEntryPath) return qaEntryPath
          return null
        },
        load(id) {
          if (id === qaEntryPath) return qaEntry
          return null
        },
        configureServer(s) {
          s.middlewares.use((req, res, next) => {
            const urlObj = new URL(req.url || '/', 'http://127.0.0.1')
            if (urlObj.pathname === qaHtmlPath) {
              res.setHeader('Content-Type', 'text/html; charset=utf-8')
              res.end(qaHtml)
              return
            }
            const metaMatch = urlObj.pathname.match(/^\/qa-meta\/([^/]+)\/(elastic\.json|manifest\.json)$/)
            if (metaMatch) {
              const fp = path.join(absLayouts, decodeURIComponent(metaMatch[1]), metaMatch[2])
              if (!fs.existsSync(fp)) {
                res.statusCode = 404
                res.end()
                return
              }
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.end(fs.readFileSync(fp))
              return
            }
            const assetMatch = urlObj.pathname.match(/^\/qa-assets\/layouts\/([^/]+)\/elastic-asset\/(.+)$/)
            if (assetMatch) {
              const fp = path.join(absLayouts, decodeURIComponent(assetMatch[1]), 'assets', decodeURIComponent(assetMatch[2]))
              if (!fs.existsSync(fp)) {
                res.statusCode = 404
                res.end()
                return
              }
              let buf = fs.readFileSync(fp)
              if (fp.endsWith('.svg')) {
                res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8')
                const t1 = '#' + (urlObj.searchParams.get('tint') || activeTheme.accentPrimary).replace(/^#/, '')
                const t2 = '#' + (urlObj.searchParams.get('accent2') || activeTheme.accentSecondary).replace(/^#/, '')
                const dk = '#' + (urlObj.searchParams.get('dark') || activeTheme.titleText).replace(/^#/, '')
                buf = Buffer.from(
                  buf
                    .toString('utf8')
                    .replace(/\{\{accent1\}\}|\{\{ACCENT1\}\}/g, t1)
                    .replace(/\{\{accent2\}\}|\{\{ACCENT2\}\}/g, t2)
                    .replace(/\{\{dk1\}\}|\{\{DK1\}\}/g, dk),
                )
              } else if (fp.endsWith('.png')) {
                res.setHeader('Content-Type', 'image/png')
              } else {
                res.setHeader('Content-Type', 'image/jpeg')
              }
              res.end(buf)
              return
            }
            next()
          })
        },
      },
    ],
    server: {
      host: '127.0.0.1',
      port: 0,
      watch: { ignored: ['**/web/dist/**', '**/artifacts/**', '**/data/**'] },
    },
  })

  await server.listen()
  const port = server.httpServer.address().port
  const baseUrl = `http://127.0.0.1:${port}`

  const { chromium } = findPlaywright()
  const execPath = findChromeExecutable()
  const browser = await chromium.launch({
    headless: true,
    ...(execPath ? { executablePath: execPath } : {}),
  })

  const PLACEHOLDER_LEAKS = ['输入核心规格/要点', '点击输入文字', '输入卡片副标题', '输入本阶段要点']
  const pageErrors = []
  const results = []
  let elasticCheck = null

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
    const page = await context.newPage()
    page.on('pageerror', e => pageErrors.push(e.message))

    for (const folder of folders) {
      await page.goto(`${baseUrl}${qaHtmlPath}?folder=${encodeURIComponent(folder)}`, { waitUntil: 'load' })
      await page.waitForFunction(() => window.qaReady === true, { timeout: 15000 })
      await page.waitForTimeout(160)
      await page.locator('img').evaluateAll(imgs =>
        Promise.all(imgs.map(i => (i.complete ? Promise.resolve() : new Promise(r => { i.onload = r; i.onerror = r })))),
      )

      const audit = await page.evaluate(leaks => {
        const rootEl = document.querySelector('#root')
        const canvas = document.querySelector('[data-smart-engine="smart-box-v4"]')
        const text = rootEl ? rootEl.innerText : ''
        const foundLeaks = leaks.filter(s => text.includes(s))
        const imgs = [...document.images].map(i => ({
          src: i.src,
          loaded: i.complete && i.naturalWidth > 0,
          w: i.naturalWidth,
          h: i.naturalHeight,
        }))
        const overflows = []
        if (canvas && canvas.scrollHeight > canvas.clientHeight + 8) {
          overflows.push({ id: 'canvas-root', type: 'canvas', ch: canvas.clientHeight, sh: canvas.scrollHeight })
        }
        for (const el of document.querySelectorAll('[data-smart-block-id]')) {
          const bt = el.getAttribute('data-smart-block-type') || ''
          const id = el.getAttribute('data-smart-block-id') || ''
          if (el.scrollHeight > el.clientHeight + 10 || el.scrollWidth > el.clientWidth + 10) {
            overflows.push({ id, type: bt, cw: el.clientWidth, sw: el.scrollWidth, ch: el.clientHeight, sh: el.scrollHeight })
          }
          // Check table inside table block for clipping
          if (bt === 'table') {
            const tbl = el.querySelector('table')
            if (tbl && tbl.getBoundingClientRect().height > el.getBoundingClientRect().height + 10) {
              overflows.push({
                id: id + ':table',
                type: 'table-inner',
                ch: Math.round(el.getBoundingClientRect().height),
                sh: Math.round(tbl.getBoundingClientRect().height),
              })
            }
          }
        }
        const canvasRect = canvas ? canvas.getBoundingClientRect() : null
        let minL = Infinity, minT = Infinity, maxR = -Infinity, maxB = -Infinity
        for (const el of document.querySelectorAll('[data-smart-block-id]')) {
          const r = el.getBoundingClientRect()
          if (r.width > 4 && r.height > 4) {
            minL = Math.min(minL, r.left)
            minT = Math.min(minT, r.top)
            maxR = Math.max(maxR, r.right)
            maxB = Math.max(maxB, r.bottom)
          }
        }
        const fillWidthPct = canvasRect && canvasRect.width > 0 && maxR > minL
          ? Number((((maxR - minL) / canvasRect.width) * 100).toFixed(1))
          : 0
        const fillHeightPct = canvasRect && canvasRect.height > 0 && maxB > minT
          ? Number((((maxB - minT) / canvasRect.height) * 100).toFixed(1))
          : 0
        return {
          textChars: text.replace(/\s+/g, '').length,
          placeholderLeaks: foundLeaks,
          images: imgs,
          brokenImages: imgs.filter(i => !i.loaded).length,
          overflows,
          cardCount: document.querySelectorAll('[data-box-card-idx]').length,
          fillWidthPct,
          fillHeightPct,
        }
      }, PLACEHOLDER_LEAKS)

      const shotPath = path.join(renderedDir, `${folder}.png`)
      await page.screenshot({ path: shotPath, type: 'png' })
      results.push({ folder, shotPath, ...audit })

      // Run elastic reflow + red-theme test on first body folder with a 1-row 3~4-card repeat or tier-cards block
      if (!elasticCheck) {
        const hasElasticTarget = await page.evaluate(() => {
          const secs = Array.isArray(window.qaManifest?.recommendedSections) ? window.qaManifest.recommendedSections : []
          if (secs.some(s => s === 'cover' || s === 'toc' || s === 'ending' || String(s).startsWith('divider'))) return false
          const find = n => {
            if (!n) return null
            if (n.type === 'repeat' && (n.direction || 'row') === 'row' && (n.children || []).length >= 3 && (n.children || []).length <= 4) return n
            if (n.type === 'tier-cards' && (!n.columns || n.columns >= (n.items || []).length) && (n.items || []).length >= 3 && (n.items || []).length <= 4) return n
            for (const c of n.children || []) {
              const hit = find(c)
              if (hit) return hit
            }
            return null
          }
          return Boolean(find(window.qaSpec?.root))
        })
        if (hasElasticTarget) {
          const before = await page.evaluate(() => {
            const find = n => {
              if (!n) return null
              if (n.type === 'repeat' && (n.direction || 'row') === 'row' && (n.children || []).length >= 3) return n
              if (n.type === 'tier-cards' && (!n.columns || n.columns >= (n.items || []).length) && (n.items || []).length >= 3) return n
              for (const c of n.children || []) { const h = find(c); if (h) return h }
              return null
            }
            const t = find(window.qaSpec.root)
            const wrap = document.querySelector(`[data-smart-block-id="${t.id}"]`)
            return [...wrap.querySelectorAll(':scope > div > [data-box-card-idx]')].map(e => e.getBoundingClientRect().width)
          })
          await page.evaluate(f => {
            const cloned = structuredClone(window.qaSpec)
            const find = n => {
              if (!n) return null
              if (n.type === 'repeat' && (n.direction || 'row') === 'row' && (n.children || []).length >= 3) return n
              if (n.type === 'tier-cards' && (!n.columns || n.columns >= (n.items || []).length) && (n.items || []).length >= 3) return n
              for (const c of n.children || []) { const h = find(c); if (h) return h }
              return null
            }
            const t = find(cloned.root)
            if (t.type === 'repeat') t.children.pop()
            else t.items.pop()
            window.qaReady = false
            window.qaRender(f, cloned, f + ' · 删卡弹性 + 红金换肤', {
              accentPrimary: 'C00000',
              accentSecondary: 'EBA64B',
              accentSoft: 'FEF2F2',
              tableHeaderBg: '991B1B',
            })
          }, folder)
          await page.waitForFunction(() => window.qaReady === true, { timeout: 10000 })
          await page.waitForTimeout(160)
          const afterInfo = await page.evaluate(() => {
            const find = n => {
              if (!n) return null
              if (n.type === 'repeat' && (n.direction || 'row') === 'row' && (n.children || []).length >= 2) return n
              if (n.type === 'tier-cards' && (n.items || []).length >= 2) return n
              for (const c of n.children || []) { const h = find(c); if (h) return h }
              return null
            }
            const t = find(window.qaSpec.root)
            const wrap = document.querySelector(`[data-smart-block-id="${t.id}"]`)
            const widths = [...wrap.querySelectorAll(':scope > div > [data-box-card-idx]')].map(e => e.getBoundingClientRect().width)
            const redCount = [...document.querySelectorAll('#slide-shell *')].filter(el => {
              const cs = getComputedStyle(el)
              return cs.color === 'rgb(192, 0, 0)' || cs.backgroundColor === 'rgb(192, 0, 0)' || cs.borderColor === 'rgb(192, 0, 0)'
            }).length
            return { widths, redCount }
          })
          const elasticShot = path.join(absOut, 'qa-elastic-red-theme.png')
          await page.screenshot({ path: elasticShot, type: 'png' })
          const ratio = before.length && afterInfo.widths.length ? afterInfo.widths[0] / before[0] : 0
          elasticCheck = {
            folder,
            before,
            after: afterInfo.widths,
            ratio: Number(ratio.toFixed(3)),
            equalWidths: afterInfo.widths.every(w => Math.abs(w - afterInfo.widths[0]) < 2.0),
            redThemeElements: afterInfo.redCount,
            shotPath: elasticShot,
            passed: afterInfo.widths.length === before.length - 1 && ratio > 1.2 && afterInfo.redCount > 0,
          }
        }
      }
    }

    const report = {
      layoutsDir: absLayouts,
      count: results.length,
      pageErrors,
      results,
      elasticCheck,
    }
    fs.writeFileSync(path.join(absOut, 'browser-audit.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify({ ok: true, count: results.length, pageErrors: pageErrors.length, elasticPassed: elasticCheck?.passed ?? true }))
  } finally {
    await browser.close()
    await server.close()
  }
}

const [, , cmd, ...rest] = process.argv
if (cmd === 'html-shots' && rest[0]) {
  runHtmlShots(rest[0]).catch(err => {
    console.error(err)
    process.exit(1)
  })
} else if (cmd === 'qa-layouts' && rest[0] && rest[1]) {
  runQaLayouts(rest[0], rest[1], rest[2]).catch(err => {
    console.error(err)
    process.exit(1)
  })
} else {
  console.error('Usage: elastic_bundle_render.mjs <html-shots jobs.json | qa-layouts layoutsDir outDir [themeJson]>')
  process.exit(2)
}
