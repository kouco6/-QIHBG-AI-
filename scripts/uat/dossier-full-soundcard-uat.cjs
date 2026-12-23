// 从空项目实录。仅用页面控件写入，下载的两个包只读核对。
const fs = require('node:fs')
const path = require('node:path')
const {spawn,execFileSync} = require('node:child_process')
const {once} = require('node:events')
const {createInterface} = require('node:readline')
const {randomBytes,createHash} = require('node:crypto')
const assert = require('node:assert/strict')
const {launch,record,renderReview} = require('./recorder.cjs')
const root = path.resolve(__dirname,'../..')
const lab = process.env.SOUNDCARD_LAB || path.resolve(root,'../123训练/soundcard-presentation-lab')
const raw = fs.readFileSync(path.join(lab,'data.js'),'utf8')
const {root:source,matrix} = JSON.parse(raw.slice(raw.indexOf('{')).trim().replace(/;$/,''))
const children = n => Object.values(n.children||{}).flat()
const walk = n => [n,...children(n).flatMap(walk)]
const nodes = walk(source)
const index = n => nodes.indexOf(n)
const kids = i => children(nodes[i]).map(index)
const sub = i => walk(nodes[i]).map(index)
const t = i => nodes[i].title || ''
const flag = i => !!nodes[i].markers?.some(m=>m.markerId==='flag-red')
const images = i => sub(i).filter(j=>nodes[j].image)
function png(i){
  const src=nodes[i].image.src
  assert(/^\.\/assets\/[\w.-]+\.png$/.test(src))
  return path.resolve(lab,src)
}
const hash = i => createHash('sha256').update(fs.readFileSync(png(i))).digest('hex')
assert.equal(nodes.length,724)
assert.equal(nodes.map(n=>n.title||'').join('').length,10229)
assert.equal(images(0).length,183)
assert.equal(new Set(images(0).map(hash)).size,179)
assert.equal(nodes.filter((_,i)=>flag(i)).length,17)
assert.equal(matrix.rows.length,22)
const rows=matrix.rows.map(r=>[r.title,...matrix.columns.map(model=>{
  const cell=r.cells[model], i=nodes.findIndex(n=>n.id===cell.id)
  assert(nodes[i].labels.includes(model) && t(i)===cell.title)
  return cell.image?{picture:i}:t(i)
})])
// 第 204 号原图逐格转录，最后一列为“其他”。金额统一用万元，原图总额另保留。
assert(path.basename(png(204)).startsWith('75cdc42e'))
const brands=[
  ['好牧人',3198.6,171.8,3370.4,'20.73%'],['魅声',2962.6,205.7,3168.3,'19.49%'],
  ['艾肯',467.1,542.4,1009.6,'6.21%'],['金运',258.7,522.4,781.1,'4.80%'],
  ['索爱',186.4,352.7,'539.0','3.32%'],['闪客',449.4,61.2,510.6,'3.14%'],
  ['十盏灯',389.5,54.2,443.7,'2.73%'],['客所思',84.4,62.9,147.2,'0.91%'],
  ['其他',4178.9,2109.6,6288.4,'38.68%']
]
// 单独的明细章节承载原稿中 11 个同级项目，不改变原始节点。
nodes.push({title:'采购项目明细'})
const join = ids=>ids.map(t).filter(Boolean).join('\n')
const stats={uploads:[],requests:[],checks:{},chapters:[],tables:[]}
const ms = start=>Math.round((performance.now()-start)*10)/10
const write = (dir,name,data)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(data,null,2))
async function main(){
  const runs=path.join(root,'.runtime/uat-runs')
  fs.mkdirSync(runs,{recursive:true})
  const tmp=fs.mkdtempSync(path.join(runs,'.new-'))
  const server=spawn('python3.12',['-B','scripts/run.py','--port','0','--data-dir',path.join(tmp,'data')],{cwd:root,stdio:['ignore','pipe','inherit']})
  const closed=once(server,'close')
  const stop=()=>{if(server.exitCode===null&&!server.killed)server.kill('SIGINT')}
  process.once('SIGINT',stop)
  process.once('SIGTERM',stop)
  let browser,dir
  try{
    let initial,route
    for await(const line of createInterface({input:server.stdout})){
      if(line.includes('临时密码：'))initial=line.split('临时密码：')[1].split('；')[0]
      if(line.startsWith('V2.0 ')){route=line.split(' ')[1]+'#planning/dossier';break}
    }
    assert(initial&&route,'隔离实例启动失败')
    browser=await launch()
    const login=await browser.newPage()
    login.setDefaultTimeout(10000)
    await login.goto(route)
    const password=randomBytes(20).toString('hex')
    await login.getByPlaceholder('请输入账号').fill('bg')
    await login.getByPlaceholder('请输入密码').fill(initial)
    await login.getByRole('button',{name:'登录',exact:true}).click()
    await login.locator('[autocomplete=new-password]').fill(password)
    await login.getByRole('button',{name:'修改密码并登录'}).click()
    await login.getByRole('button',{name:'新建空白调研'}).waitFor()
    fs.writeFileSync(path.join(tmp,'login.txt'),'bg\n'+password+'\n',{mode:0o600})
    const storageState=await login.context().storageState()
    await login.close()
    await record({browser,storageState,slug:'dossier-full',title:t(0)+' · 全量走查',run:async tools=>{
      dir=tools.dir
      await scenario(route,tools)
    }})
  }finally{
    stop()
    await Promise.all([closed,browser?.close()])
    if(dir){
      for(const item of fs.readdirSync(tmp))fs.renameSync(path.join(tmp,item),path.join(dir,item))
      fs.rmdirSync(tmp)
      const preview=path.join(root,'.runtime/dossier-full-preview')
      if(stats.checks.roundTrip&&!fs.existsSync(preview)){
        fs.renameSync(path.join(dir,'data'),preview)
        fs.symlinkSync(path.relative(dir,preview),path.join(dir,'data'))
      }
      write(dir,'audit.json',stats)
      const file=path.join(dir,'timeline.json')
      if(fs.existsSync(file)){
        const report=JSON.parse(fs.readFileSync(file))
        Object.assign(report,{uploads:stats.uploads,totalUploads:stats.uploads.length,requests:stats.requests})
        for(const step of report.steps)step.uploads=stats.uploads.filter(u=>u.step===step.name).length
        write(dir,'timeline.json',report)
        review(dir,report,stats)
      }
    }
  }
}
async function scenario(route,tools){
  const {page,dir,moveClick,hover,wait,noteFriction:note}=tools
  // Passive browser telemetry. No mutation of the application or its requests.
  await page.addInitScript(()=>{
    if(!PerformanceObserver.supportedEntryTypes.includes('longtask'))return
    const list=[]
    window.__longTasks=list
    new PerformanceObserver(batch=>{
      for(const e of batch.getEntries())list.push([Math.round(e.startTime),e.duration])
    }).observe({type:'longtask',buffered:true})
  })
  const epoch=performance.now()
  const now=()=>Math.round(ms(epoch)/100)/10
  let phase,chapter,slow=false
  const refs=new Map(), pending=new Map()
  page.on('request',r=>{
    if(r.url().includes('/dossier/')&&['PATCH','POST'].includes(r.method())){
      pending.set(r,{step:phase,startSec:now(),start:performance.now(),kind:r.method()==='PATCH'?'save':r.url().split('/').pop()})
    }
  })
  page.on('requestfinished',r=>{
    const req=pending.get(r)
    if(!req)return
    pending.delete(r)
    const {start,...data}=req
    stats.requests.push({...data,ms:ms(start),bytes:r.postDataBuffer()?.length})
  })
  const step=(name,desc,fn)=>tools.step(name,desc,async()=>{
    phase=name
    await fn()
    write(dir,'audit.json',stats)
  })
  const btn=(name,scope=page)=>scope.getByRole('button',{name,exact:true})
  const field=(label,i=0)=>page.locator('input[aria-label="'+label+'"],textarea[aria-label="'+label+'"]').nth(i)
  const fill=(label,v,i)=>field(label,i).fill(String(v))
  const click=(l,pos)=>slow?moveClick(l,pos):l.click({position:pos})
  const key=k=>page.keyboard.press(k)
  const pane=page.locator('[data-reader]')
  const chapters=pane.locator('[data-chapter]')
  const tree=i=>page.locator('[data-node="'+refs.get(i)+'"]')
  const section=i=>page.locator('[data-chapter="'+refs.get(i)+'"]')
  const content=(type,scope=chapter)=>scope.locator('[data-content="'+type+'"]').last()
  const save=()=>page.getByText('已保存 ✓',{exact:true}).waitFor({timeout:20000})
  const pop=page.locator('[data-slot=popover-content][data-state=open]')
  async function make(i,parent){
    if(i!==1){
      if(parent){
        if(!await tree(parent).count())await click(btn('全部',page.locator('aside').filter({hasText:'分支目录'})))
        await tree(parent).hover()
        await click(btn('新建子章节',tree(parent)))
      }else await click(btn('新建一级章节'))
    }
    const title=field('章节标题')
    await title.waitFor()
    assert(await title.evaluate(e=>document.activeElement===e&&!e.value))
    if(slow)await tools.typeText(title,t(i))
    else await title.fill(t(i))
    const idAtFocus=await title.evaluate(el=>el.closest('[data-chapter]').dataset.chapter)
    await title.press('Tab')
    chapter=pane.locator('[data-chapter="'+idAtFocus+'"]')
    const id=await chapter.getAttribute('data-chapter')
    refs.set(i,id)
    stats.chapters.push({i,parent,id,title:t(i),flag:flag(i)})
    if(flag(i))await click(btn('红旗',chapter))
    // Only populated branches offer the focus action.
    if(parent&&await chapters.count()>6){
      await tree(parent).hover()
      await click(btn('只看此分支 '+t(parent),tree(parent)))
    }
    assert.equal(await btn('章节标题',chapter).innerText(),t(i))
  }
  async function add(kind,scope=chapter){
    await click(btn('添加内容',scope).last())
    await click(btn(kind,pop))
    slow=false
  }
  async function prose(text){
    await add('要点')
    await fill('要点正文',text)
    await key('Escape')
  }
  async function callout(title,text){
    await add('提示')
    await fill('提示标题',title)
    await fill('提示正文',text)
    await key('Escape')
  }
  async function points(ids){
    const lines=[]
    function append(i,depth){
      if(!t(i))return
      lines.push([i,depth])
      kids(i).forEach(j=>append(j,depth+1))
    }
    ids.forEach(i=>append(i,0))
    await add('要点')
    let previous=0
    for(const [n,[i,depth]] of lines.entries()){
      if(n)await key('Enter')
      for(let j=previous;j<depth;j++)await key('Tab')
      for(let j=depth;j<previous;j++)await key('Shift+Tab')
      await fill('要点正文',t(i))
      previous=depth
    }
    await key('Escape')
    assert.equal(await content('bullets').locator('li').count(),lines.length)
  }
  async function upload(control,target,i,ordinal){
    const startSec=now(),begin=performance.now()
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click(control)])
    const start=performance.now()
    await chooser.setFiles(png(i))
    await target.waitFor({state:'attached',timeout:15000})
    stats.uploads.push({step:phase,startSec,ordinal,node:i,filename:path.basename(png(i)),ms:ms(start),withChooserMs:ms(begin)})
  }
  async function gallery(ids,scope=chapter,groups=[]){
    if(!ids.length)return
    await add('画廊',scope)
    const g=content('gallery',scope)
    if(groups.length===1){
      await click(btn('画廊标题',g))
      await fill('画廊标题',t(groups[0]))
      await key('Enter')
    }
    const startSec=now(),begin=performance.now(),offset=stats.requests.length
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click(g.locator('label'))])
    assert(chooser.isMultiple())
    const start=performance.now()
    await chooser.setFiles(ids.map(png))
    await g.locator('img').nth(ids.length-1).waitFor({state:'attached',timeout:30000})
    const requests=stats.requests.slice(offset).filter(r=>r.kind==='assets')
    assert.equal(requests.length,ids.length)
    ;(stats.batches??=[]).push({step:phase,size:ids.length,ms:ms(start),withChooserMs:ms(begin)})
    for(const [j,i] of ids.entries()){
      stats.uploads.push({step:phase,startSec:requests[j].startSec??startSec,ordinal:j+1,node:i,filename:path.basename(png(i)),ms:requests[j].ms})
      if(groups.length<2)continue
      const group=groups.find(k=>images(k).includes(i))
      if(group!==undefined){
        const siblings=images(group)
        await click(btn('图片说明',g).nth(j))
        await fill('图片说明',t(group)+' · '+(siblings.indexOf(i)+1)+' / '+siblings.length)
        await key('Enter')
      }
    }
  }
  async function table(caption,headers,body){
    await add('表格')
    const grid=content('table'), scroller=grid.locator('[data-slot=table-container]')
    async function edit(target,name,v){
      const button=target.locator('button[aria-label="'+name+'"]')
      await click(button)
      await fill(name,String(v))
      await key('Enter')
    }
    await edit(grid,'表格标题',caption)
    for(let j=3;j<headers.length;j++)await click(btn('添加列',grid))
    async function reveal(cell,j){
      if(!j||headers.length<=4)return
      const dx=await cell.evaluate(e=>{
        const box=e.closest('[data-slot=table-container]').getBoundingClientRect()
        const r=e.getBoundingClientRect()
        return r.left<box.left+r.width-1?-1600:r.right>box.right+1?1600:0
      })
      if(dx){
        await scroller.hover()
        await page.mouse.wheel(dx,0)
        await wait(100)
      }
    }
    for(const [j,col] of headers.entries()){
      const th=grid.locator('th').nth(j)
      await reveal(th,j)
      await edit(th,'列名',col)
    }
    const start=performance.now()
    const encode=v=>v.picture!==undefined?'':'"'+String(v).replace(/"/g,'""')+'"'
    const text=body.map(row=>row.map(encode).join('\t')).join('\n')
    await click(grid.locator('[data-cell="0:0"] button').first())
    await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin:new URL(route).origin})
    await page.evaluate(value=>navigator.clipboard.writeText(value),text)
    await key(process.platform==='darwin'?'Meta+v':'Control+v')
    await grid.locator('tbody tr').nth(body.length-1).waitFor()
    for(const [i,row] of body.entries()){
      assert.equal(row.length,headers.length)
      for(const [j,v] of row.entries()){
        if(v.picture===undefined)continue
        const cell=grid.locator('[data-cell="'+i+':'+j+'"]')
        await reveal(cell,j)
        await cell.hover()
        await upload(cell.locator('label'),cell.locator('img'),v.picture,j)
      }
    }
    stats.tables.push({caption,headers,rows:body.length,ms:ms(start)})
    await key('Escape')
  }
  await step('从空白创建','隔离登录后，检查首章焦点与空画布',async()=>{
    await page.goto(route)
    await moveClick(btn('新建空白调研'))
    await tools.typeText(field('项目名称'),t(0))
    await moveClick(btn('创建项目'))
    await field('章节标题').waitFor()
    stats.route=new URL(page.url()).hash
    assert.equal(await chapters.count(),1)
    assert.equal(await chapterCount(),0)
    slow=true
    await make(1)
    await callout(t(9),t(10))
    await click(content('callout').locator('p'))
    const fieldText=field('提示正文')
    await fieldText.focus()
    await key('Home')
    for(let j=0;j<11;j++)await key('Shift+ArrowRight')
    await moveClick(btn('加粗'))
    await moveClick(btn('主色'))
    await key('Escape')
    assert(await content('callout').locator('p [data-ink=primary] strong').count())
    await add('指标')
    for(const [i,[label,v]] of [['2024 年国内市场预估','18.9亿元'],['桌面 · 国内年均', '3.7亿元'],['手机 · 国内年均','7909.1万元']].entries()){
      if(i)await click(btn('加指标'))
      await fill('指标名',label,i)
      await fill('指标值',v,i)
    }
    await key('Escape')
  })
  function chapterCount(){return pane.locator('[data-content]').count()}
  await step('规划建议','优势、风险与建议逐级录入，补全产品生态',async()=>{
    await make(2,1)
    await points([3,6,9])
    await make(11,2)
    await table('定位与功能建议',['维度','子项','建议'],[12,14,16,20,27].flatMap(i=>kids(i).map(j=>[t(i),kids(j).length?t(j):'',kids(j).length?join(kids(j)):t(j)])))
    for(const i of [20,27]){await make(i,11);await points(kids(i))}
  })
  await step('市场分析总结','逐个点亮重点章节，录入分类与市场份额图',async()=>{
    await make(30,1)
    for(const i of kids(30)){
      await make(i,30)
      if([40,50].includes(i))await points(kids(i))
      else await prose(join(kids(i)))
      if(images(i).length)await gallery(images(i))
    }
  })
  await step('竞品分析总结','渠道、企业动态、九款产品评价、销量与功能',async()=>{
    await make(61,1)
    for(const i of kids(61)){
      await make(i,61)
      await points(kids(i))
    }
    await save()
  })
  await step('行业与分类','定义、桌面和领夹式实拍对照',async()=>{
    slow=true
    await make(107)
    await make(108,107)
    await prose(join(kids(108)))
    await make(111,107)
    await points(kids(111))
    await gallery(images(111),chapter,kids(111))
  })
  await step('核心技术与音频链路','按原层级保留 OTG 和 DSP 要点',async()=>{
    await make(118,107)
    await points(kids(118))
  })
  await step('两份政策原文','录入发布信息，画廊收纳两份政策截图',async()=>{
    await make(125,107)
    for(const i of kids(125))await callout(t(i),join(kids(i)))
    await gallery(images(125),chapter,kids(125))
  })
  await step('市场规模','输入中研网、艾媒、前瞻原文与三张截图',async()=>{
    slow=true
    await make(136)
    await make(137,136)
    await points(kids(137))
    await gallery(images(137))
  })
  await step('电商分渠道测算','桌面与手机，逐格填写月销、年销和五年销售额',async()=>{
    await make(150,136)
    const data=[]
    for(const product of kids(150)){
      await callout(t(product)+' · '+t(product+1),join(kids(product+1)))
      for(const area of kids(product).slice(1)){
        for(const channel of kids(area)){
          const text=t(channel+1)
          const values=text.split('\n').slice(-3).map(s=>s.split('：').at(-1))
          data.push([t(product),t(area)+' · '+t(channel),...(values.length===3?values:[text,'',''])])
        }
      }
    }
    await table(t(150),['产品','渠道','月销售额','年销售额','五年销售额'],data)
    note('手机京东的月销与五年销售额算术不一致，保留源稿数值。')
    for(const product of kids(150))await prose(join(sub(product)))
  })
  await step('市场现状与历程','全球收入、直播应用、亚太份额与发展历程图',async()=>{
    for(const i of [194,199]){
      await make(i,136)
      await prose(join(sub(i).slice(1)))
      await gallery(images(i))
    }
  })
  await step('品牌销售份额','按自主推算原图录入八个具名品牌及其他',async()=>{
    await make(202,136)
    await points(kids(202))
    await gallery(images(202))
    await table('年销售额 · 万元',['品牌','京东','淘宝','合计','占比'],brands)
  })
  await step('交互条形图','九个分类，核对原图合计值',async()=>{
    await add('图表')
    await fill('图表标题','淘宝与京东年销售额')
    await fill('单位','万元')
    await fill('系列名称','合计')
    await click(page.locator('[data-config] [role=combobox]'))
    await click(page.getByRole('option',{name:'条形',exact:true}))
    for(const [j,row] of brands.entries()){
      if(j>=2)await click(btn('添加一项'))
      await fill('类别',row[0],j)
      await fill('数值',row[3],j)
    }
    await click(btn('完成'))
    await make(210,136)
    await prose(join(sub(210).slice(1)))
    await gallery(images(210))
    await save()
  })
  await step('六款横评 · 22 行','按标签匹配 132 格，区域粘贴并上传六款外观',async()=>{
    slow=true
    await make(214)
    await make(215,214)
    await make(216,215)
    await table(t(217),['参数',...matrix.columns],rows)
    await save()
  })
  for(const group of [215,528]){
    for(const i of kids(group).filter(i=>i!==216)){
      const ids=images(i)
      await step(t(i),'价格与销量，分组批传 '+ids.length+' 张原始产品图',async()=>{
        if(i===529)await make(528,214)
        await make(i,group)
        const [sales,...groups]=kids(i)
        await prose(join(sub(sales)))
        const summary=[79,82,84,87,89,91,94,96,98][[372,397,417,449,475,505,529,547,569].indexOf(i)]
        await callout('产品评价',join(kids(summary)))
        for(const group of groups)await gallery(images(group),chapter,[group])

        if(i===417)note('横评表和单品原文对京东价格、销量的记录不同，两处按源稿分别保留。')
        await save()
      })
    }
  }
  await step('龙头公司对照','逐行录入两家公司的六项基础资料',async()=>{
    slow=true
    await make(585)
    await table('公司信息',['项目',t(586),t(614)],kids(587).map((i,j)=>[t(i),t(i+1),t(kids(615)[j]+1)]))
  })
  for(const i of kids(585)){
    await step(t(i)+' · 企业动态','官网、营销渠道、合作动态及原图',async()=>{
      await make(i,585)
      const info=i+1
      await prose(join(sub(info)))
      await points(kids(i).slice(1))
      await gallery(images(i))
    })
  }
  const tenders=kids(637).slice(1)
  await step('标书分析总结','保留剑鱼标讯原图与结论',async()=>{
    slow=true
    await make(637)
    await make(638,637)
    await callout(t(638),join([639,640]))
    await gallery(images(638))
  })
  await step('11 个采购项目','客户类型、成交金额和采购需求逐行填表',async()=>{
    await make(724,637)
    const columns=['客户类型','成交金额','采购需求']
    await table('采购项目明细',['项目',...columns],tenders.map(i=>{
      const data=Object.fromEntries(kids(i).map(j=>[t(j),join(kids(j))||'见原图']))
      return [t(i),...columns.map(k=>data[k]||'')]
    }))
    for(const i of tenders){
      await prose(join(sub(i)))
      await gallery(images(i),chapter,[i])
    }
    note('总结原文写深入分析 10 份标书，实际列表有 11 个项目、10 张需求截图。')
  })
  await step('资料索引','八篇报告保留完整标题与原始外链',async()=>{
    slow=true
    await make(706)
    for(const i of kids(706)){
      await prose('['+t(i)+']('+t(i+1)+')')
      slow=false
    }
    await make(723)
    await callout("红旗索引","打开顶部「只看红旗重点」，可沿目录查看原稿标注的 17 处重点及其下级内容。")
    await save()
    assert.equal(stats.uploads.length,183)
  })
  const checks=stats.checks
  const sidebar=page.locator('aside').filter({hasText:'分支目录'})
  const shot=name=>page.screenshot({path:path.join(dir,name+'.png'),style:'div[style*="2147483647"]{visibility:hidden!important}'})
  async function jump(i){
    const target=tree(i).locator('button[title]').first()
    await moveClick(target,{x:18,y:14})
    const start=performance.now()
    let arrived=false
    for(let trial=0;trial<36;trial++){
      await wait(100)
      const delta=await section(i).evaluate(e=>Math.abs(e.offsetTop-e.closest('[data-reader]').scrollTop))
      if(delta<2&&await tree(i).getAttribute('aria-current')==='true'){arrived=true;break}
    }
    ;(checks.jumps??=[]).push({i,arrived,afterClickMs:ms(start)})
    if(!arrived)note('滚动结束后章节与目录未对齐：'+t(i))
    await wait(380)
  }
  await step('保存后重开','刷新项目，核对章节、内容块、标旗与图片引用',async()=>{
    if(await btn('返回全篇长卷').count())await moveClick(btn('返回全篇长卷'))
    await save()
    const before=await chapterCount()
    stats.editLongTasks=await page.evaluate(()=>window.__longTasks)
    await page.reload()
    await section(1).waitFor()
    assert.equal(await btn('阅读').getAttribute('aria-pressed'),'true')
    assert.equal(await chapters.count(),refs.size)
    assert.equal(await chapterCount(),before)
    assert.equal(await chapters.locator('img[src*="/assets/"]').count(),183)
    assert.equal(await chapters.locator('[aria-label=红旗]').count(),17)
    await moveClick(btn('阅读'))
    await wait(700)
    await shot('reading')
    await moveClick(btn('全屏'))
    await shot('fullscreen-reading')
  })
  await step('分支树与红旗','切换层级、核对 17 面红旗',async()=>{
    checks.levels={}
    for(const name of ['2层','3层','全部','仅看红旗 (17)']){
      await moveClick(btn(name,sidebar))
      checks.levels[name]=await sidebar.locator('[data-node]').count()
    }
    assert.equal(await chapters.locator('[aria-label=红旗]').count(),17)
    for(const i of [57,59,77,100,104])assert.equal(await section(i).count(),1)
    assert.equal(await section(214).count(),0)
    await shot('flags')
    await moveClick(btn('仅看红旗 (17)',sidebar))
  })
  await step('搜索定位','检索防啸叫、48V、学校并检查定位粒度',async()=>{
    const search=sidebar.locator('input[type=search]')
    checks.search={}
    for(const [term,id] of [['防啸叫',216],['48V',216],['学校',724]]){
      await tools.typeText(search,term)
      const hits=page.getByRole('option').filter({hasText:t(id)})
      checks.search[term]=await hits.count()
      await hits.first().click()
      await page.mouse.move(8,8)
      await wait(800)
      assert(await section(id).evaluate(el=>{
        const ranges=CSS.highlights.get('dossier-match')
        return ranges&&Array.from(ranges).some(r=>el.contains(r.startContainer))
      }))
      await shot('search-'+term)
      if(term==='48V')await shot('search-highlight')
    }
  })
  await step('聚焦与调宽','只看十盏灯 G10，再恢复全篇并拖宽目录',async()=>{
    await moveClick(btn('全部',sidebar))
    await hover(tree(417))
    await moveClick(btn('只看此分支 '+t(417),tree(417)))
    assert.equal(await chapters.count(),1)
    await shot('focus')
    await moveClick(btn('返回全篇长卷'))
    await wait(1600)
    const handle=page.getByRole('separator',{name:'调整目录宽度'})
    await hover(handle)
    const {x,y,height}=await handle.boundingBox()
    await page.mouse.down()
    await page.mouse.move(x+62,y+height/2,{steps:20})
    await page.mouse.up()
    checks.resize=(await handle.boundingBox()).x-x
    assert(checks.resize>25)
  })
  await step('长卷巡读','从总结到行业、市场测算、条形图与产业链图',async()=>{
    await jump(1)
    for(const i of [2,36,77,111,118,125,137,150,194,202,210]){
      await tree(i).locator('button[title]').first().click({position:{x:14,y:12}})
      await wait(1370)
      if([2,77,118,202].includes(i))await shot('chapter-'+i)
    }
    const chart=content('chart',section(202))
    assert.equal(await chart.locator('.recharts-bar-rectangle').count(),9)
    await chart.evaluate(el=>el.scrollIntoView({block:'center'}))
    await wait(550)
    assert.equal(await chart.locator('.recharts-yAxis .recharts-cartesian-axis-tick').count(),9)
    assert.equal(await chart.locator('.recharts-label-list text').count(),9)
    assert.equal(await chart.locator('.recharts-legend-wrapper').count(),0)
    await page.mouse.move(8,8)
    await shot('chart-9brands')
    await shot('chart')
  })
  const comparison=content('table',section(216))
  const frame=comparison.locator('[data-slot=table-container]')
  const rowCount=()=>comparison.locator('tbody tr').count()
  await step('矩阵双向滚动','先滚到底，再检查首列、表头与交汇格位置',async()=>{
    await jump(216)
    await comparison.evaluate(el=>el.scrollIntoView({block:"center"}))
    await wait(400)
    await hover(page.locator('h1'))
    await moveClick(btn('收起目录'))
    await moveClick(btn('展开目录'))
    await wait(400)
    assert(await frame.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await page.mouse.move(8,8)
    await shot('fullscreen-matrix-6cols')
    await moveClick(btn('退出全屏'))
    await frame.scrollIntoViewIfNeeded()
    await wait(500)
    const xy=()=>frame.evaluate(e=>{
      const cell=e.querySelector('tbody td').getBoundingClientRect()
      const head=e.querySelector('thead th').getBoundingClientRect()
      return {x:cell.left,y:head.top,left:e.scrollLeft,top:e.scrollTop,maxLeft:e.scrollWidth-e.clientWidth,maxTop:e.scrollHeight-e.clientHeight}
    })
    checks.before=await xy()
    await hover(frame)
    await page.mouse.wheel(1700,0)
    await wait(700)
    await page.mouse.wheel(0,1800)
    await wait(800)
    checks.after=await xy()
    const {before:a,after:b}=checks
    checks.sticky=b.left>0&&b.top>0&&Math.abs(b.left-b.maxLeft)<2&&Math.abs(b.y-a.y)<2&&Math.abs(b.x-a.x)<2
    if(!checks.sticky)note('滚动实测有偏移，详见 audit.json 前后坐标。')
    await shot('sticky')
    await page.mouse.wheel(-1600,0)
    await page.mouse.wheel(0,-1500)
    await wait(600)
  })
  await step('排序与差异筛选','逐行比较六个型号，核对筛选结果和提示',async()=>{
    assert.equal(await rowCount(),22)
    const labels=()=>comparison.locator('tbody tr td:first-child').allTextContents()
    const expected=rows.filter(r=>new Set(r.slice(1).map(v=>JSON.stringify(v))).size>1).map(r=>r[0])
    const sort=btn('排序 参数',comparison)
    await moveClick(sort)
    const ascending=await labels()
    await moveClick(sort)
    assert.deepEqual(await labels(),[ascending[0],...ascending.slice(1).reverse()])
    await moveClick(sort)
    assert.deepEqual(await labels(),rows.map(r=>r[0]))
    await moveClick(btn('全屏'))
    const toggle=comparison.getByRole('switch',{name:/仅看差异行/})
    await moveClick(toggle)
    checks.diff=await labels()
    assert.deepEqual([...checks.diff].sort(),expected.sort())
    await comparison.getByText('显示 '+expected.length+' / 22 行').waitFor()
    await shot('diff')
    await wait(800)
    await moveClick(toggle)
  })
  await step('24 张实拍横廊','按外观、功能、亮点和参数分组浏览',async()=>{
    await jump(417)
    const groups=section(417).locator('[data-content="gallery"]')
    checks.gallery=await groups.evaluateAll(gs=>gs.map(g=>g.querySelectorAll('img').length))
    assert.deepEqual(checks.gallery,[1,14,7,2])
    await groups.first().evaluate(el=>el.scrollIntoView({block:'start'}))
    await page.mouse.move(8,8)
    await wait(450)
    await shot('fullscreen-g10-grouped-gallery')
    await moveClick(btn('下一张原图',groups.nth(1)))
    await wait(550)
    assert(await groups.nth(1).locator('figure').first().evaluate(f=>f.parentElement.scrollLeft>0))
    const photos=groups.last().locator('img')
    await moveClick(btn('下一张原图',groups.last()))
    await wait(500)
    await shot('gallery')
    await moveClick(photos.last())
    await wait(600)
  })
  await step('灯箱看参数','放大小字，左右切图，再点击遮罩关闭',async()=>{
    const modal=page.getByRole('dialog',{name:'图片预览'})
    const img=modal.locator('img')
    await hover(img)
    const first=await img.getAttribute('src')
    await page.mouse.wheel(0,-520)
    await wait(850)
    await shot('lightbox-safe-zoom')
    await shot('zoom')
    for(const key of ['ArrowLeft','ArrowLeft','ArrowRight','ArrowRight']){
      await tools.pressKey(key)
      await wait(380)
      if(key==='ArrowLeft')assert.notEqual(await img.getAttribute('src'),first)
    }
    assert.equal(await img.getAttribute('src'),first)
    await tools.moveTo(20,354)
    await page.mouse.click(20,354)
    await modal.waitFor({state:'hidden'})
  })
  await step('原图与测算','依次查看政策、渠道测算和标书原图',async()=>{
    for(const [id,count] of [[125,2],[150,0],[724,10]]){
      await jump(id)
      const box=section(id)
      assert.equal(await box.locator('img').count(),count)
      await box.locator(count?'img':'table').first().scrollIntoViewIfNeeded()
      await wait(700)
      await shot('evidence-'+id)
    }
  })
  await step('企业与报告外链','点击三条外链并核对新标签请求，拦在出网前',async()=>{
    // No third-party traffic or remote content in the test session.
    const ctx=page.context()
    for(const i of [586,614,706]){
      await jump(i)
      const links=section(i).locator('a[target="_blank"]')
      assert.equal(await links.count(),i===706?8:1)
      const a=links.first(),url=await a.getAttribute('href')
      const match=u=>u.href===new URL(url).href
      const sent=ctx.waitForEvent('request',{predicate:r=>match(new URL(r.url())),timeout:8000})
      await ctx.route(match,r=>r.abort('blockedbyclient'),{times:1})
      const [popup]=await Promise.all([page.waitForEvent('popup'),moveClick(a),sent])
      await popup.close()
      await shot('links-'+i)
    }
    note('资料索引末两篇标题不同，原始网址相同；点击已核对请求目标，不验证外站内容。')
  })
  const output=path.join(dir,t(0)+'-全量实战版.dossier.zip')
  async function download(file){
    const link=page.getByRole('link',{name:'导出',exact:true})
    await hover(link)
    const start=performance.now()
    const [d]=await Promise.all([page.waitForEvent('download',{timeout:90000}),link.click()])
    await d.saveAs(file)
    return ms(start)
  }
  await step('全量导出','从阅读态下载项目，保留全部原始附件',async()=>{
    stats.readLongTasks=await page.evaluate(()=>window.__longTasks)
    checks.exportMs=await download(output)
    checks.zipBytes=fs.statSync(output).size
  })
  await step('首次回导','只选择刚才由界面导出的完整项目包',async()=>{
    await moveClick(btn('项目列表'))
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),moveClick(btn('导入 .dossier.zip'))])
    const start=performance.now()
    await chooser.setFiles(output)
    await chapters.first().waitFor({timeout:90000})
    checks.importMs=ms(start)
    assert.notEqual(new URL(page.url()).hash,stats.route)
    assert.equal(await chapters.count(),refs.size)
    await shot('imported')
  })
  await step('回导后再导出','下载新项目，校验结构、原文、图序与全部文件摘要',async()=>{
    const second=path.join(dir,'roundtrip.dossier.zip')
    checks.secondMs=await download(second)
    verify(output,second)
    await wait(600)
  })
}

// Read-only offline audit. Compare generated IDs by their references, never by UUID.
function inspect(file){
  const data=execFileSync('python3.12',['-B','-c',String.raw`
import sys, json, zipfile, hashlib
with zipfile.ZipFile(sys.argv[1]) as z:
    raw=z.read('dossier.json')
    d=json.loads(raw)
    assert len(z.namelist())==len(d['assets'])+1
    for a in d['assets']:
        image=z.read('assets/'+a['id'])
        assert len(image)==a['size'] and hashlib.sha256(image).hexdigest()==a['sha256']
    print(json.dumps([len(raw),d],ensure_ascii=False))
`,file],{maxBuffer:12*1024**2})
  const [size,p]=JSON.parse(data)
  const ids=new Map(p.nodes.map((n,i)=>[n.id,i]))
  const digests=new Map(p.assets.map(a=>[a.id,a.sha256]))
  const order=[]
  function blocks(list){
    return list.map(({id,...b})=>{
      if(b.blocks)b.blocks=blocks(b.blocks)
      const cells=b.type==='table'?b.rows.flat():b.type==='gallery'?b.items:[]
      for(const cell of cells)if(cell.assetId){
        cell.assetId=digests.get(cell.assetId)
        order.push(cell.assetId)
      }
      return b
    })
  }
  const content=p.nodes.map(({id,parent,...n})=>({...n,parent:parent===null?null:ids.get(parent),blocks:blocks(n.blocks)}))
  const normalized={name:p.name,summary:p.summary,format:p.format,content,assets:p.assets.map(({id,...a})=>a)}
  return {size,normalized,order}
}
const plain=text=>text.replace(/\*\*\{primary:([^}]+)\}\*\*/g,'$1')
function verify(a,b){
  const first=inspect(a),second=inspect(b)
  const c=stats.checks
  assert.deepEqual(second.normalized,first.normalized)
  const {name,content,assets}=first.normalized
  assert.equal(name,t(0))
  assert.equal(content.length,stats.chapters.length)
  c.jsonBytes=first.size
  c.roundTripBytes=second.size
  c.uniqueImages=assets.length
  c.references=first.order.length
  assert.deepEqual(first.order,stats.uploads.map(u=>hash(u.node)))
  assert.deepEqual([...first.order].sort(),images(0).map(hash).sort())
  assert.deepEqual(assets.map(a=>a.sha256).sort(),[...new Set(images(0).map(hash))].sort())
  c.types={}
  const text=[]
  const flags=[]
  const add=v=>{if(typeof v==='string')text.push(plain(v))}
  function scan(v){
    if(typeof v==='string')add(v)
    else if(v&&typeof v==='object'){
      if(v.type)c.types[v.type]=(c.types[v.type]||0)+1
      if(v.lead)add(v.lead+'：'+v.text)
      Object.values(v).forEach(scan)
    }
  }
  scan(name)
  const chap=i=>content[stats.chapters.findIndex(r=>r.i===i)]
  for(const [k,n] of content.entries()){
    const expected=stats.chapters[k]
    assert.equal(n.title,expected.title)
    assert.equal(n.parent,expected.parent===undefined?null:stats.chapters.findIndex(x=>x.i===expected.parent))
    if(n.flag)flags.push(expected.i)
    scan(n)
  }
  assert.deepEqual(flags,nodes.flatMap((_,i)=>flag(i)?[i]:[]))
  c.flags=flags.length
  c.blocks=Object.values(c.types).reduce((a,b)=>a+b,0)
  assert.deepEqual(Object.keys(c.types).sort(),['bullets','callout','chart','gallery','metrics','table'])
  for(const [parent,ids] of [[30,[50,57,59]],[61,[62,77,100,104]]]){
    for(const i of ids)assert.equal(chap(i).parent,stats.chapters.findIndex(c=>c.i===parent))
  }
  assert.match(chap(1).blocks[0].text,/\*\*\{primary:/)
  assert(chap(723).blocks.length)
  const m=chap(216).blocks.find(b=>b.type==='table')
  assert.deepEqual(m.columns.slice(1),matrix.columns)
  assert.equal(m.rows.length,22)
  rows.forEach((row,i)=>row.forEach((v,j)=>{
    if(v.picture!==undefined)assert.equal(m.rows[i][j].assetId,hash(v.picture))
    else assert.equal(m.rows[i][j],String(v))
  }))
  assert.deepEqual(chap(706).blocks.map(b=>b.items[0].text),kids(706).map(i=>'['+t(i)+']('+t(i+1)+')'))
  const chart=chap(202).blocks.find(b=>b.type==='chart')
  assert.equal(chart.chartType,'hbar')
  assert.deepEqual(chart.data.map(r=>[r[chart.xKey],Number(r[chart.series[0].key])]),brands.map(r=>[r[0],Number(r[3])]))
  // Count duplicate occurrences too. Repeated headings may be column headers shared by multiple rows.
  const strings=nodes.slice(0,724).map(n=>n.title||'').filter(Boolean)
  c.missing=[...new Set(strings)].filter(s=>!text.some(v=>v.includes(s)))
  c.titleCount=strings.length
  c.sourceChars=strings.join('').length
  c.titleShortfalls=[...new Set(strings)].filter(s=>text.reduce((sum,v)=>sum+v.split(s).length-1,0)<strings.filter(x=>x===s).length)
  c.roundTrip=true
  console.log('原包与回导包核对',JSON.stringify(c))
}
// Rebuild the offline review after a run without opening or altering its database.
// Each source title consumes a distinct span of visible content within its own
// mapped chapter. This catches missing repeats even when other chapters match.
function trace(dir,audit){
  const original=inspect(path.join(dir,t(0)+'-全量实战版.dossier.zip'))
  const {content,name}=original.normalized
  const sections=new Map([[0,[name]]])
  const locations=new Map()
  const sourceIds=walk(source)
  function collect(v,fields){
    if(typeof v==='string')fields.push(plain(v))
    if(!v||typeof v!=='object')return
    if(v.lead){
      fields.push(v.lead+'：'+v.text)
      collect(v.children,fields)
      return
    }
    for(const [key,value] of Object.entries(v)){
      if(!['id','parent','type','assetId','alt','code','latex'].includes(key))collect(value,fields)
    }
  }
  audit.chapters.forEach(({i},k)=>{
    const fields=[]
    collect(content[k],fields)
    sections.set(i,fields)
  })
  function assign(node,chapter){
    const i=index(node)
    if(sections.has(i))chapter=i
    if(i>=641&&i<=705)chapter=724
    locations.set(i,chapter)
    children(node).forEach(n=>assign(n,chapter))
  }
  assign(source,0)
  const mapping=sourceIds.map((n,i)=>({i,id:n.id,section:locations.get(i),characters:[...t(i)].length}))
  for(const item of [...mapping].sort((a,b)=>b.characters-a.characters)){
    const {i,section}=item
    if(nodes[i].image){
      const pos=audit.uploads.findIndex(u=>u.node===i)
      assert.equal(original.order[pos],hash(i))
      item.imageRef=pos
    }
    if(!t(i))continue
    const fields=sections.get(section)
    const slot=fields.findIndex(v=>v.includes(t(i)))
    assert(slot>=0,'未在对应章节找到原文 '+i)
    fields[slot]=fields[slot].replace(t(i),'\u0000')
    item.field=slot
  }
  write(dir,'source-map.json',mapping)
}
function review(dir,report,audit){
  const c=audit.checks
  if(!c.roundTrip)return
  trace(dir,audit)
  const saves=report.requests.filter(r=>r.kind==='save')
  const mean=v=>(v.reduce((a,b)=>a+b,0)/v.length).toFixed(1)
  const peak=v=>Math.max(...v)
  const mb=n=>(n/1024**2).toFixed(2)
  const saveTimes=saves.map(r=>r.ms)
  const uploadTimes=report.uploads.map(r=>r.ms)
  const stamp=s=>String(Math.floor(s/60)).padStart(2,'0')+':'+(s%60).toFixed(1).padStart(4,'0')
  const items=[
    ['核验','六款横评 · 22 行','电子表格粘贴，保留逐格换行。'],
    ['核验',t(417),'外观、功能、亮点、参数分四组批传。'],
    ['核验','长卷巡读','展示全部九个品牌分类及数值。'],
    ['核验','搜索定位','从浮层跳到正文内命中位置。'],
    ['核验','排序与差异筛选','三态排序，首行产品图保持原位。']
  ]
  if(!c.sticky)items.unshift(['P1','矩阵双向滚动','实测冻结位置有变化，详见滚动前后的坐标。'])
  const lines=items.map(([priority,label,msg])=>{
    const i=report.steps.findIndex(s=>s.name===label),s=report.steps[i]
    const jump=label==='长卷巡读'?Math.max(s.startSec,s.endSec-1):s.startSec
    return '<tr><td><em class="'+(priority==='P1'?'flag':'warn')+'">'+priority+'</em></td><td><button onclick="buttons['+i+'].click();v.currentTime='+jump+';window.scrollTo(0,0)"><time>▶ '+stamp(jump)+'</time></button></td><td>'+msg+'</td></tr>'
  }).join('')
  const shots=[['prototype-reading','reading','首屏'],['prototype-matrix','diff','矩阵与筛选'],['prototype-g10','focus','十盏灯 G10']]
  const pairs=shots.filter(([a,b])=>[a,b].every(f=>fs.existsSync(path.join(dir,f+'.png')))).map(([a,b,name])=>
    '<h3>'+name+'　·　左侧原型，右侧平台</h3><div style="display:flex;gap:1%">'+[a,b].map(f=>'<a style="width:49%" href="./'+f+'.png"><img loading="lazy" width="100%" src="./'+f+'.png"></a>').join('')+'</div>').join('')
  const body=[
    '<section id="audit" style="margin:0 3vw 32px;background:white;padding:24px;border-radius:12px"><h1>全量深度体检报告</h1>',
    '<h3>从空白到两次导出</h3>',
    audit.chapters.length+' 个章节 · '+c.blocks+' 个块 · '+Object.keys(c.types).length+' 种类型 · '+c.flags+' 面红旗 · '+c.uniqueImages+' 张唯一图 · '+c.references+' 次引用',
    '<p>原图 SHA-256、引用顺序、回导后的正文和附件均已比对。原稿 '+c.titleCount+' 个非空标题，缺失文本 '+c.missing.length+' 项，出现次数不足 '+c.titleShortfalls.length+' 项。多行内容在要点及单元格中直接保留。</p>',
    '<h3>本机计时</h3>',
    '<p>上传计时（批传按单次网络请求，独立配图按选择至显示）平均 '+mean(uploadTimes)+' ms，最慢 '+peak(uploadTimes)+' ms。共 '+report.totalUploads+' 次上传。</p>',
    '<p>'+saves.length+' 次自动保存，从请求发出至响应接收完成平均 '+mean(saveTimes)+' ms，最慢 '+peak(saveTimes)+' ms，不含防抖。最大 PATCH 正文 '+peak(saves.map(r=>r.bytes))+' B。</p>',
    '<p>dossier.json '+c.jsonBytes+' B · 归档 '+mb(c.zipBytes)+' MiB · 导出 '+c.exportMs+' ms · 回导至项目显示 '+c.importMs+' ms。</p>',
    '<p>矩阵保留 '+c.diff.length+' / 22 行差异。冻结首列与吸顶表头'+(c.sticky?'通过坐标复核':'需复核')+'。编辑阶段浏览器主线程长任务 '+audit.editLongTasks.length+' 次，最长 '+Math.max(0,...audit.editLongTasks.map(t=>t[1]))+' ms。</p>',
    '<h3>交互核验 · 点击时间回放</h3><table style="width:100%;border-spacing:0 12px;text-align:left">'+lines+'</table>',
    '<p>外链只核对新标签的请求目标，未连接第三方网站。表格和文件选择计时包含自动化开销，不能代表人工完成时间。</p>',
    pairs,'</section>'
  ].join('')
  const html=renderReview(report).replace('</header>','<a href="#audit">全量体检 ↓</a></header>')
    .replace('</main>','</main>'+body)
    .replace('if(s.friction.length)',"if(s.uploads)el(tags,'em',s.uploads+' 次上传');if(s.friction.length)")
  fs.writeFileSync(path.join(dir,'review.html'),html)
}
// Copy a verified UI-built report into the preserved instance through its own
// import dialog. Keep the original project, credentials and recording untouched.
async function preview(dir){
  const home=path.join(root,'.runtime/dossier-full-preview')
  const runs=path.dirname(dir)
  const existing=fs.readdirSync(runs).filter(n=>n.endsWith('-dossier-full')).map(n=>path.join(runs,n))
    .find(d=>fs.existsSync(path.join(d,'data'))&&fs.realpathSync(path.join(d,'data'))===fs.realpathSync(home))
  assert(existing,'未找到保留实例的原始走查记录')
  const audit=JSON.parse(fs.readFileSync(path.join(dir,'audit.json')))
  const file=path.join(dir,t(0)+'-全量实战版.dossier.zip')
  assert(audit.checks.roundTrip&&audit.checks.references===183&&audit.checks.uniqueImages===179)
  trace(dir,audit)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'timeline.json'))).issues,[])
  const [account,password]=fs.readFileSync(path.join(existing,'login.txt'),'utf8').trim().split(/\r?\n/)
  const prior=JSON.parse(fs.readFileSync(path.join(existing,'audit.json'))).route
  const backup=path.join(dir,'before-preview')
  if(!fs.existsSync(backup)){
    const staging=fs.mkdtempSync(backup+'-partial-')
    for(const name of fs.readdirSync(home)){
      if(name.endsWith('-wal')||name.endsWith('-shm')||name==='.instance.lock')continue
      if(!name.endsWith('.sqlite3')){
        fs.cpSync(path.join(home,name),path.join(staging,name),{recursive:true})
        continue
      }
      execFileSync('python3.12',['-B','-c',
        'import sqlite3,sys,pathlib; src=sqlite3.connect(pathlib.Path(sys.argv[1]).as_uri()+"?mode=ro",uri=True); dst=sqlite3.connect(sys.argv[2]); src.backup(dst); assert dst.execute("PRAGMA integrity_check").fetchone()[0]=="ok"; dst.close();src.close()',
        path.join(home,name),path.join(staging,name)])
    }
    fs.renameSync(staging,backup)
  }
  const port=Number(process.argv[4])
  assert(Number.isInteger(port)&&port>0&&port<65536)
  const base='http://127.0.0.1:'+port+'/'
  const browser=await launch()
  try{
    const page=await browser.newPage({viewport:{width:1440,height:900}})
    const btn=name=>page.getByRole('button',{name,exact:true})
    await page.goto(base+'#planning/dossier')
    await page.getByPlaceholder('请输入账号').fill(account)
    await page.getByPlaceholder('请输入密码').fill(password)
    await btn('登录').click()
    const old=page.locator('a[href$="/'+prior.split('/').at(-1)+'/export"]')
    await old.waitFor()
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    page.on('response',r=>{if(r.status()>=400)errors.push(r.status())})
    if(!audit.previewRoute){
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),btn('导入 .dossier.zip').click()])
      await chooser.setFiles(file)
      await page.locator('[data-reader]').waitFor()
      audit.previewRoute=new URL(page.url()).hash
      assert.notEqual(audit.previewRoute,prior)
      write(dir,'audit.json',audit)
    }
    await page.goto(base+audit.previewRoute)
    await page.reload()
    await btn('全屏').waitFor()
    assert.equal(await page.locator('[data-chapter]').count(),audit.chapters.length)
    assert.equal(await page.locator('[data-chapter] img[src*="/assets/"]').count(),183)
    const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('link',{name:'导出',exact:true}).click()])
    const copy=path.join(dir,'preview-export.dossier.zip')
    await download.saveAs(copy)
    assert.deepEqual(inspect(copy).normalized,inspect(file).normalized)
    await btn('全屏').click()
    const sections=page.locator('[data-chapter]')
    const section=i=>sections.nth(audit.chapters.findIndex(c=>c.i===i))
    const sides=page.locator('aside').filter({hasText:'分支目录'})
    const artifact=path.join(dir,'preview')
    fs.mkdirSync(artifact,{recursive:true})
    const shot=async name=>{
      await page.mouse.move(8,8)
      await page.waitForTimeout(450)
      await page.screenshot({path:path.join(artifact,name+'.png')})
    }
    await page.evaluate(()=>document.fonts.ready)
    await shot('fullscreen-reading')
    await page.evaluate(()=>document.documentElement.classList.add('dark'))
    await shot('dark-reading')
    await page.evaluate(()=>document.documentElement.classList.remove('dark'))
    await page.getByRole('switch',{name:'只看红旗重点'}).click()
    await shot('top-flags')
    assert.equal(await sides.getByRole('button',{name:'仅看红旗 (17)'}).getAttribute('aria-pressed'),'true')
    await sides.getByRole('button',{name:'仅看红旗 (17)'}).click()
    await sides.getByRole('button',{name:'全部',exact:true}).click()
    const badges=async i=>sides.locator('[data-node]').nth(audit.chapters.findIndex(c=>c.i===i)).locator('small').textContent()
    assert.equal(await badges(214),'152')
    assert.equal(await badges(215),'115')
    assert((await badges(216)).includes('6×22'))
    const font=el=>getComputedStyle(el).fontSize
    assert.equal(await page.locator('article header h2').evaluate(font),'36px')
    assert.deepEqual(await Promise.all([1,2,11,20].map(i=>section(i).locator('h2').evaluate(font))),['30px','22px','19px','17px'])
    const go=async i=>{
      await sides.locator('[data-node]').nth(audit.chapters.findIndex(c=>c.i===i)).locator('button[title]').first().click()
      await page.waitForTimeout(1050)
    }
    const center=el=>el.scrollIntoView({block:'center'})
    const chart=section(202).locator('[data-content=chart]')
    await go(11);await shot('nested')
    const indent=async i=>section(i).evaluate(e=>parseFloat(getComputedStyle(e).paddingInlineStart))
    assert.deepEqual(await Promise.all([1,2,11,20].map(indent)),[0,0,24,48])
    assert.equal(await section(57).getAttribute('data-depth'),await section(50).getAttribute('data-depth'))
    assert.equal(await section(77).getAttribute('data-depth'),await section(62).getAttribute('data-depth'))
    await go(2)
    const row=sides.locator('[data-nav-point]').filter({hasText:t(4)}).first()
    await row.click()
    await page.waitForTimeout(200)
    assert.equal(await row.getAttribute('aria-current'),'true')
    assert.equal(await row.locator('[aria-label="章节操作"]').count(),0)
    assert.equal(await page.locator('[data-point]').filter({hasText:t(4)}).evaluate(el=>el.getAnimations().length),1)
    await shot('point-highlight')
    await go(202);await chart.evaluate(center)
    await shot('chart-9brands')
    assert.equal(await chart.locator('.recharts-label-list text').count(),9)
    await go(216)
    await page.mouse.move(8,8)
    assert(await sides.locator('[data-node][aria-current=true] small').isVisible())
    const matrix=section(216).locator('[data-content=table]')
    await matrix.evaluate(center)
    const frame=matrix.locator('[data-slot=table-container]')
    assert(await frame.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    assert.equal(await matrix.locator('tr').first().locator('th').count(),7)
    await shot('fullscreen-matrix-6cols')
    await page.keyboard.press('/')
    const search=sides.locator('input[type=search]')
    await search.fill('48V')
    await page.getByRole('option').filter({hasText:t(216)}).first().click()
    await page.waitForTimeout(350)
    await shot('search-highlight')
    await go(417)
    const groups=section(417).locator('[data-content=gallery]')
    await groups.first().evaluate(el=>el.scrollIntoView({block:'start'}))
    await shot('fullscreen-g10-grouped-gallery')
    assert.deepEqual(await groups.evaluateAll(gs=>gs.map(g=>g.querySelectorAll('img').length)),[1,14,7,2])
    await groups.last().locator('img').last().click()
    const modal=page.getByRole('dialog',{name:'图片预览'})
    await modal.locator('img').hover()
    await page.mouse.wheel(0,-520)
    await shot('lightbox-safe-zoom')
    await page.keyboard.press('Escape')
    await go(724)
    assert.equal(await section(724).locator('img').count(),10)
    await shot('tenders')
    assert.deepEqual(errors,[])
    console.log('保留实例与原始录入包一致',base+audit.previewRoute)
  }finally{await browser.close()}
}
if(process.argv[2]==='--preview'){
  preview(path.resolve(process.argv[3])).catch(e=>{console.error(e);process.exitCode=1})
}else if(process.argv[2]==='--review'){
  const dir=path.resolve(process.argv[3])
  const read=name=>JSON.parse(fs.readFileSync(path.join(dir,name)))
  review(dir,read('timeline.json'),read('audit.json'))
}else main().catch(e=>{console.error(e);process.exitCode=1})
