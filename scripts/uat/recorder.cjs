// 通用浏览器走查录制、耗时打点与离线复盘
// Browser-only UAT. Pass a logged-in storageState in memory, never write cookies to a run.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {pathToFileURL} = require('node:url')
const {spawnSync} = require('node:child_process')
const assert = require('node:assert/strict')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const viewport = {width:1440, height:900}
const tenth = n => Math.round(n*10)/10
const pace={move:650,aim:450,feedback:600,character:90,key:500}
const rates=[0.25,0.5,0.75,1,1.5,2]

function launch() {
  const runtime = path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules')
  const roots = [__dirname, path.resolve(__dirname,'../../web'), runtime]
  let playwright
  for (const name of [process.env.PLAYWRIGHT_MODULE,'playwright','playwright-core'].filter(Boolean)) {
    try { playwright = require(require.resolve(name,{paths:roots})); break }
    catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error }
  }
  assert(playwright,'找不到已有 Playwright，请设置 PLAYWRIGHT_MODULE')
  const {chromium} = playwright
  return chromium.launch({headless:true,channel:fs.existsSync(chromium.executablePath())?undefined:'chrome'})
}

// A closed shadow tree keeps styling and selectors isolated even in native modal dialogs.
function overlay() {
  if (window.top !== window) return
  const host = document.createElement('div')
  host.style.cssText='position:fixed;inset:0;z-index:2147483647;pointer-events:none;overflow:hidden'
  const layer = host.attachShadow({mode:'closed'})
  layer.innerHTML = `<style>
    *{pointer-events:none;font:500 15px/1.5 system-ui,sans-serif}
    div,svg,i{position:absolute}
    svg{filter:drop-shadow(0 2px 3px #36152150);transition:transform 28ms linear}
    i{width:20px;height:20px;border:3px solid #ff4358;border-radius:50%;background:#ff43582b}
    div{bottom:14px;background:#0d172eda;color:white;padding:8px 17px;border:1px solid #ffffff25;border-radius:14px;white-space:nowrap;box-shadow:0 4px 20px #0002}
    #sub{left:50%;transform:translateX(-50%);max-width:84%;overflow:hidden;text-overflow:ellipsis}
    #key{left:24px;bottom:76px;background:#11244ef5;font-size:20px;font-weight:700}
    #aim{position:absolute;box-sizing:border-box;border:3px solid #ff4055;border-radius:8px;box-shadow:0 0 0 2px white,0 0 0 6px #ff405530}
    span{color:#a9d4ff;font-variant-numeric:tabular-nums;margin-right:12px}
    strong{font-weight:700}
  </style><aside id="aim" hidden></aside><div id="sub" hidden><span></span><strong></strong><b></b></div><div id="key" hidden></div>
  <svg width="29" height="34" viewBox="0 0 29 34"><path fill="#ff354d" stroke="white" stroke-width="2" stroke-linejoin="round" d="M2 2L25 18L15 19L20 29L14 32L9 21L2 28Z"/></svg>`
  const get = q=>layer.querySelector(q)
  const sub=get('#sub'), key=get('#key')
  const aim=get('#aim')
  window.__uatAim=rect=>{
    aim.hidden=!rect
    if(!rect)return
    Object.assign(aim.style,{left:rect.x-4+'px',top:rect.y-4+'px',
      width:rect.width+8+'px',height:rect.height+8+'px'})
  }
  let clock, hide
  function mount(){
    const parent=document.querySelector('dialog[open]')||document.documentElement
    if(parent && host.parentNode!==parent)parent.append(host)
  }
  document.addEventListener('DOMContentLoaded',mount)
  new MutationObserver(mount).observe(document,{subtree:true,attributes:true,attributeFilter:['open'],childList:true})
  window.__uatCaption=({epoch,name,desc})=>{
    mount()
    sub.hidden=false
    get('strong').textContent=name
    get('b').textContent=' · '+desc
    const tick=()=>{
      const s=Math.max(0,Math.floor((Date.now()-epoch)/1000))
      get('span').textContent='['+[Math.floor(s/60),s%60].map(x=>String(x).padStart(2,'0')).join(':')+']'
    }
    clearInterval(clock);tick();clock=setInterval(tick,150)
  }
  addEventListener('pointermove',e=>{
    aim.hidden=true
    get('svg').style.transform='translate('+(e.clientX-2)+'px,'+(e.clientY-2)+'px)'
    sub.style.bottom=e.clientY>innerHeight-78?'auto':'14px'
    sub.style.top=e.clientY>innerHeight-78?'12px':'auto'
  },true)
  // A label forwards a second trusted click to its file input. Count physical presses once.
  addEventListener('pointerdown',e=>{
    if(!e.isTrusted||!e.isPrimary||e.button!==0)return
    window.__uatClick()
    aim.hidden=true
    const ring=document.createElement('i')
    ring.style.left=(e.clientX-13)+'px';ring.style.top=(e.clientY-13)+'px'
    layer.append(ring)
    ring.animate([{transform:'scale(.35)'},{transform:'scale(1.55)',opacity:1},{transform:'scale(3)',opacity:0}],600).onfinish=()=>ring.remove()
  },true)
  addEventListener('keydown',e=>{
    const label=e.key==='Tab'&&e.shiftKey?'Shift + Tab':
      (e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s'?(e.metaKey?'⌘':'Ctrl')+' + S':
      ['Tab','Enter','Escape','ArrowLeft','ArrowRight','Backspace'].includes(e.key)?e.key:''
    if(!label)return
    key.textContent=label==='Escape'?'Esc':label;key.hidden=false
    clearTimeout(hide);hide=setTimeout(()=>key.hidden=true,850)
  },true)
}

async function record({browser,storageState,slug,title,run,dirRoot=path.resolve(__dirname,'../../.runtime/uat-runs')}) {
  assert(/^[\w-]+$/.test(slug))
  const dir=path.join(dirRoot,new Date().toISOString().replace(/[:.]/g,'-')+'-'+slug)
  fs.mkdirSync(dir,{recursive:true})
  console.log(dir)
  const ctx=await browser.newContext({storageState,viewport,recordVideo:{dir,size:viewport}})
  const steps=[], issues=[]
  let current, caption, page, video, epoch
  let x=0,y=0
  const now=()=>tenth((Date.now()-epoch)/1000)
  function issue(kind,msg){
    if(current)current[kind]++
    issues.push({at:now(),kind,message:msg.slice(0,300)})
  }
  async function step(name,desc,fn){
    current={name,desc,startSec:now(),clicks:0,consoleErrors:0,networkErrors:0,friction:[]}
    steps.push(current)
    console.log(current.startSec,name)
    caption={epoch,name,desc}
    await page.evaluate(v=>window.__uatCaption?.(v),caption)
    try {await wait(430);await fn();await wait(500)}
    finally {
      current.endSec=now()
      current.durationSec=tenth(current.endSec-current.startSec)
    }
  }
  async function moveTo(a,b){
    const ox=x,oy=y, start=performance.now()
    for(let i=1;i<=32;i++){
      await wait(Math.max(0,start+pace.move*i/32-performance.now()))
      const k=(1-Math.cos(Math.PI*i/32))/2
      await page.mouse.move(ox+(a-ox)*k,oy+(b-oy)*k)
    }
    x=a;y=b
  }
  async function hover(locator,position){
    await locator.waitFor({state:'visible'})
    await locator.scrollIntoViewIfNeeded()
    await wait(80)
    const box=await locator.boundingBox()
    assert(box,'未找到目标位置 '+locator)
    await moveTo(box.x+(position?.x??box.width/2),box.y+(position?.y??box.height/2))
    await page.evaluate(rect=>window.__uatAim(rect),await locator.boundingBox())
    await wait(pace.aim)
  }
  async function clickPoint(x,y){
    await moveTo(x,y)
    await page.evaluate(rect=>window.__uatAim(rect),{x:x-12,y:y-12,width:24,height:24})
    await wait(pace.aim)
    await page.mouse.click(x,y)
    await wait(pace.feedback)
  }
  async function moveClick(locator,position){
    await hover(locator,position)
    // Playwright rechecks hit targets after hover menus open and layout changes.
    await locator.click({position})
    await wait(pace.feedback)
  }
  async function typeText(locator,text){
    if(!await locator.evaluate(el=>el===document.activeElement))await moveClick(locator)
    await locator.selectText()
    for(const c of String(text)){
      await page.keyboard.insertText(c)
      await wait(pace.character)
    }
    assert.equal(await locator.inputValue(),String(text))
    await wait(210)
  }
  async function pressKey(k){await page.keyboard.press(k);await wait(pace.key)}
  function noteFriction(msg){current.friction.push(msg)}
  try{
    await ctx.exposeBinding('__uatClick',()=>{if(current)current.clicks++})
    await ctx.addInitScript(overlay)
    page=await ctx.newPage()
    epoch=Date.now()
    video=page.video()
    page.setDefaultTimeout(8500)
    page.on('domcontentloaded',()=>{if(caption)void page.evaluate(v=>window.__uatCaption?.(v),caption).catch(()=>{})})
    page.on('pageerror',e=>issue('consoleErrors',e.message))
    page.on('console',m=>{if(m.type()==='error')issue('consoleErrors',m.text())})
    page.on('response',r=>{if(r.status()>=400)issue('networkErrors',r.status()+' '+new URL(r.url()).pathname)})
    page.on('requestfailed',r=>issue('networkErrors',r.failure().errorText+' '+new URL(r.url()).pathname))
    await run({page,step,moveClick,clickPoint,hover,moveTo,typeText,pressKey,noteFriction,dir,wait})
  }catch(e){
    if(page)await page.screenshot({path:path.join(dir,'failure.png')}).catch(()=>{})
    fs.writeFileSync(path.join(dir,'failed.json'),JSON.stringify({steps,issues},null,2))
    throw e
  }finally{await ctx.close()}
  const webm=path.join(dir,'recording.webm')
  fs.renameSync(await video.path(),webm)
  const mp4=spawnSync('ffmpeg',['-nostdin','-loglevel','error','-i',webm,'-an','-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-movflags','+faststart',path.join(dir,'recording.mp4')])
  const file=mp4.status===0?'recording.mp4':'recording.webm'
  const report={title,file,viewport,pace,clickMetric:'primary pointerdown',steps,issues,totalClicks:steps.reduce((n,s)=>n+s.clicks,0)}
  const review=path.join(dir,'review.html')
  const probe=await browser.newPage({viewport})
  try{
    fs.writeFileSync(review,'<video muted preload="auto" src="./'+file+'"></video>')
    await probe.goto(pathToFileURL(review).href)
    await probe.waitForFunction(()=>document.querySelector('video').readyState>=2,null,{timeout:15000})
    const meta=await probe.locator('video').evaluate(v=>({duration:v.duration,width:v.videoWidth,height:v.videoHeight}))
    assert.equal(meta.width,viewport.width);assert.equal(meta.height,viewport.height)
    assert(Number.isFinite(meta.duration)&&Math.abs(meta.duration-steps.at(-1).endSec)<2,'视频时间轴异常 '+JSON.stringify(meta))
    report.durationSec=tenth(meta.duration)
    fs.writeFileSync(path.join(dir,'timeline.json'),JSON.stringify(report,null,2))
    fs.writeFileSync(review,renderReview(report))
    await probe.reload()
    await probe.waitForFunction(()=>document.querySelector('video').readyState>=2)
    const checked=await probe.evaluate(async starts=>{
      const v=document.querySelector('video')
      const buttons=document.querySelectorAll('nav button')
      for(let i=starts.length-1;i>=0;i--){
        const sought=new Promise(resolve=>v.addEventListener('seeked',resolve,{once:true}))
        buttons[i].click()
        v.pause()
        await sought
        if(Math.abs(v.currentTime-starts[i])>.1||buttons[i].getAttribute('aria-current')!=='true')return i
      }
      return -1
    },steps.map(s=>s.startSec))
    assert.equal(checked,-1,'时间轴跳播或高亮失败')
    await probe.locator('nav button').last().click()
    await probe.waitForFunction(t=>Math.abs(document.querySelector('video').currentTime-t)<1&&!document.querySelector('video').seeking,steps.at(-1).startSec)
    for(const rate of rates){
      await probe.locator('[data-rate="'+rate+'"]').click()
      assert.equal(await probe.locator('video').evaluate(v=>v.playbackRate),rate)
    }
    assert.deepEqual(issues,[])
    console.log('已验证离线跳播、倍速和视频尺寸',report.durationSec,report.totalClicks)
    return report
  }finally{await probe.close()}
}
module.exports={launch,record,renderReview}


function renderReview(report){
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>业务走查 · 录像复盘</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f6fa;color:#152439;font:14px/1.55 system-ui,"PingFang SC",sans-serif}
header,footer,.bar,.line{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header{padding:22px 3vw;background:white;border-bottom:1px solid #dfe6ee}
h1,h2,p{margin:0}h1{font-size:21px}h2{font-size:16px}small,footer,p{color:#5e7087}
.mark{color:#2862ce;font-weight:700;letter-spacing:2px;border-right:1px solid #dae0e8;padding-right:15px}
main{display:grid;grid-template-columns:minmax(0,1fr) minmax(350px,28vw);gap:22px;padding:24px 3vw}
video{background:#111a2e;display:block;width:100%;aspect-ratio:8/5;border-radius:12px}
button{font:inherit;cursor:pointer;color:inherit;border:0;background:transparent}button:hover{background:#ebf2fd}
.bar{padding:12px 16px;margin:12px 0;border:1px solid #dfe6ee;background:white;border-radius:12px}
.bar button{padding:5px 11px;border-radius:7px;font-variant-numeric:tabular-nums}
.bar [aria-pressed=true]{background:#245dd7;color:white}
aside{background:white;border:1px solid #dfe6ee;border-radius:14px;overflow:hidden;display:flex;flex-direction:column;height:calc(100dvh - 130px)}
aside h2{padding:15px 18px;border-bottom:1px solid #e7ebf3}nav{overflow:auto;overscroll-behavior:contain}
nav button{display:block;width:100%;border-bottom:1px solid #eef1f7;border-left:3px solid transparent;padding:14px 16px;text-align:left}
nav button[aria-current=true]{background:#edf4ff;border-left-color:#2563dd}time{font:600 13px monospace;color:#2563dd}
.line{margin-bottom:6px}p{font-size:13px}.badges{display:flex;gap:5px;flex-wrap:wrap;margin-top:9px}em{font:500 12px system-ui;background:#edf0f5;color:#53647b;padding:3px 7px;border-radius:6px}
.warn{background:#fff0d6;color:#905010}.flag{background:#ffe8e7;color:#ab302a}
.note{color:#a13d26;margin-top:7px;font-size:13px}
#info,#speed{margin-left:auto}#info{font-variant-numeric:tabular-nums;color:#61718a}footer{font-size:12px}
@media(max-width:950px){main{display:block}aside{margin-top:16px;height:60vh}#info{margin-left:0}header{padding:12px}#speed{margin:0}}
</style><header><span class="mark">业务走查</span><h1></h1><span id="info"></span></header>
<main><section><video controls playsinline preload="auto" src="./${report.file}"></video>
<div class="bar"><strong id="now">选择步骤开始回放</strong><div id="speed"></div></div>
<p id="description" style="margin-bottom:10px"></p><footer>点击右侧步骤可定位回放。耗时与点击数包含演示停顿和返工操作。橙色标出各项前五，红色标出操作摩擦与异常。</footer></section>
<aside><h2>步骤时间轴</h2><nav></nav></aside></main>
<script>
const data=${JSON.stringify(report).replace(/</g,'\\u003c')}
const $=s=>document.querySelector(s),v=$('video'),steps=data.steps
const stamp=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+(n%60).toFixed(1).padStart(4,'0')
$('h1').textContent=data.title
$('#info').textContent=[stamp(data.durationSec),steps.length+' 步',data.totalClicks+' 次点击',data.issues.length+' 异常'].join('　 /　')
function el(parent,tag,text,cls=''){
  const item=document.createElement(tag);item.className=cls;item.textContent=text;parent.append(item);return item
}
const rankFive=key=>new Set([...steps].sort((a,b)=>b[key]-a[key]).slice(0,5))
const slow=rankFive('durationSec'),many=rankFive('clicks')
let active=-1
const buttons=steps.map((s,i)=>{
  const b=el($('nav'),'button',''),line=el(b,'div','','line')
  el(line,'time',stamp(s.startSec));el(line,'strong',s.name)
  el(b,'p',s.desc)
  const tags=el(b,'div','','badges')
  el(tags,'em',s.durationSec.toFixed(1)+' 秒'+(slow.has(s)?' · 耗时偏长':''),slow.has(s)?'warn':'')
  el(tags,'em',s.clicks+' 次点击'+(many.has(s)?' · 点击偏多':''),many.has(s)?'warn':'')
  if(s.consoleErrors+s.networkErrors)el(tags,'em','异常 '+(s.consoleErrors+s.networkErrors),'flag')
  if(s.friction.length)el(tags,'em','摩擦','flag')
  s.friction.forEach(m=>el(b,'p',m,'note'))
  b.onclick=()=>{v.currentTime=s.startSec;v.play().catch(()=>{});sync()}
  return b
})
function sync(){
  const i=Math.max(0,steps.findLastIndex(s=>s.startSec<=v.currentTime+0.00001))
  if(i===active)return
  buttons[active]?.removeAttribute('aria-current');active=i
  const b=buttons[i];b.setAttribute('aria-current','true')
  const nav=$('nav')
  if(b.offsetTop-nav.offsetTop<nav.scrollTop||b.offsetTop-nav.offsetTop+b.offsetHeight>nav.scrollTop+nav.clientHeight)
    nav.scrollTo({top:b.offsetTop-nav.offsetTop-nav.clientHeight/3,behavior:'smooth'})
  $('#description').textContent=steps[i].desc
  $('#now').textContent=(i+1)+' / '+steps.length+'　'+steps[i].name
}
v.ontimeupdate=sync;v.onseeked=sync;sync()
for(const rate of ${JSON.stringify(rates)}){
  const b=el($('#speed'),'button',rate+'x');b.dataset.rate=rate;b.setAttribute('aria-pressed',rate===1)
  b.onclick=()=>{v.playbackRate=rate;for(const x of $('#speed').children)x.setAttribute('aria-pressed',x===b)}
}
</script></html>`
}
