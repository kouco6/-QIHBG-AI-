// 慢速审片：在保留实例的隔离副本演示编辑，再只读巡览全量报告。
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {spawn}=require('node:child_process')
const {once}=require('node:events')
const {createInterface}=require('node:readline')
const {launch,record}=require('./recorder.cjs')

const root=path.resolve(__dirname,'../..')
const runtime=path.join(root,'.runtime')
const source=path.join(runtime,'dossier-full-preview')
const runs=path.join(runtime,'uat-runs')
const full=fs.readdirSync(runs).filter(n=>n.endsWith('-dossier-full')).sort().reverse()
  .map(n=>path.join(runs,n)).find(d=>fs.existsSync(path.join(d,'data'))&&fs.realpathSync(path.join(d,'data'))===fs.realpathSync(source))
assert(full,'未找到与保留库关联的全量走查记录')
const meta=JSON.parse(fs.readFileSync(path.join(full,'audit.json')))
const lab=process.env.SOUNDCARD_LAB||path.resolve(root,'../123训练/soundcard-presentation-lab')
const pictures=meta.uploads.filter(u=>[219,221].includes(u.node)).map(u=>path.join(lab,'assets',u.filename))
assert(pictures.length===2&&pictures.every(f=>fs.existsSync(f)))

async function main(){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'dossier-slow-'))
  const data=path.join(temp,'data')
  let browser,server,closed
  const stop=()=>{if(server&&server.exitCode===null&&!server.killed)server.kill('SIGINT')}
  try{
    fs.cpSync(source,data,{recursive:true,filter:f=>path.basename(f)!=='.instance.lock'})
    server=spawn('python3.12',['-B','scripts/run.py','--port','0','--data-dir',data],{cwd:root,stdio:['ignore','pipe','inherit']})
    closed=once(server,'close')
    process.once('SIGINT',stop)
    process.once('SIGTERM',stop)
    const lines=createInterface({input:server.stdout})
    const [line]=await Promise.race([once(lines,'line'),closed.then(()=>{throw Error('隔离副本启动失败')})])
    assert(line.startsWith('V2.0 '))
    const base=line.split(' ')[1]
    const [account,password]=fs.readFileSync(path.join(full,'login.txt'),'utf8').trim().split(/\r?\n/)
    browser=await launch()
    const login=await browser.newPage()
    await login.goto(base+'#planning/dossier')
    await login.getByPlaceholder('请输入账号').fill(account)
    await login.getByPlaceholder('请输入密码').fill(password)
    await login.getByRole('button',{name:'登录',exact:true}).click()
    await login.getByRole('button',{name:'新建空白调研'}).waitFor()
    const storageState=await login.context().storageState()
    await login.close()
    const report=await record({browser,storageState,slug:'dossier-slow',title:'桌面直播声卡调研 · 慢速审片',run:tools=>scenario(base,tools)})
    assert(report.durationSec>=180&&report.durationSec<=240,'录像超出 3–4 分钟')
  }finally{
    stop()
    await Promise.all([closed,browser?.close()])
    // Only the private scratch directory returned by mkdtemp belongs to this run.
    fs.rmSync(temp,{recursive:true,force:true})
  }
}

async function scenario(base,{page,step,moveClick:click,clickPoint,hover,moveTo,typeText:type,pressKey:key,noteFriction:note,wait,dir}){
  const btn=(name,scope=page)=>scope.getByRole('button',{name,exact:true})
  const field=(name,i=0)=>page.locator('input[aria-label="'+name+'"],textarea[aria-label="'+name+'"]').nth(i)
  const block=(type,scope=page)=>scope.locator('[data-content="'+type+'"]')
  const chapters=page.locator('[data-chapter]')
  const menu=page.locator('[data-slot=popover-content][data-state=open]')
  const tree=name=>page.locator('[data-node]').filter({has:page.locator('button[title="'+name+'"]')})
  const shot=name=>page.screenshot({path:path.join(dir,name+'.png')})
  const title=async name=>{
    await type(field('章节标题'),name)
    await key('Enter')
  }
  const insert=async name=>{
    await click(btn('添加内容',chapters.last()).last())
    if(name==='提示'){
      assert.equal(await menu.getByRole('button').count(),10)
      await wait(650)
    }
    await click(btn(name,menu))
  }
  async function action(name,op){
    await hover(tree(name))
    await click(btn('章节操作',tree(name)))
    await click(btn(op,menu))
  }
  async function scroll(dx,dy,frames){
    for(let i=1;i<=frames;i++){
      const part=d=>Math.round(d*i/frames)-Math.round(d*(i-1)/frames)
      await page.mouse.wheel(part(dx),part(dy))
      await wait(37)
    }
    await wait(480)
  }
  async function zoom(){
    const dialog=page.getByRole('dialog',{name:'图片预览'})
    const image=dialog.locator('img')
    await hover(image)
    await scroll(0,-315,13)
    assert(!(await image.getAttribute('style')).includes('scale(1)'))
    await wait(930)
    await clickPoint(24,420)
    await dialog.waitFor({state:'hidden'})
  }

  await step('01　从空白开始','在临时副本中创建一份声卡评审草稿',async()=>{
    await page.goto(base+'#planning/dossier')
    await click(btn('新建空白调研'))
    await type(field('项目名称'),'声卡选型演示')
    await click(btn('创建项目'))
    assert(await field('章节标题').evaluate(el=>el===document.activeElement))
    await title('选型建议')
    await click(btn('红旗'))
    assert.equal(await btn('红旗').getAttribute('aria-pressed'),'true')
  })
  await step('插入提示','在十种内容块中选择提示，直接写入结论',async()=>{
    await insert('提示')
    await type(field('提示标题'),'产品定位')
    await type(field('提示正文'),'建议从中低端直播声卡入手。')
    await key('Escape')
  })
  await step('增删指标','逐张添加市场指标，再删除第二张',async()=>{
    await insert('指标')
    for(const [i,[label,value]] of [['市场规模','18.9亿元'],['桌面年销','3.7亿元']].entries()){
      if(i)await click(btn('加指标'))
      await type(field('指标名',i),label)
      await key('Tab')
      await type(field('指标值',i),value)
    }
    await hover(field('指标值',1))
    await click(btn('删除指标').last())
    assert.equal(await page.getByLabel('指标值').count(),1)
    await key('Escape')
  })
  await step('多级要点','回车换行，Tab 缩进，再用鼠标删去临时条目',async()=>{
    await insert('要点')
    await type(field('要点正文'),'核心功能')
    await key('Enter')
    await type(field('要点正文'),'智能降噪')
    await key('Tab')
    await key('Enter')
    await type(field('要点正文'),'待核实')
    await hover(field('要点正文'))
    await click(btn('删除要点').last())
    await key('Escape')
    assert.equal(await block('bullets').locator('ul ul li').count(),1)
  })
  await step('新建分支','从目录加子章，再通过更多菜单建立同级章节',async()=>{
    await hover(tree('选型建议'))
    await click(btn('新建子章节',tree('选型建议')))
    await title('销量对比')
    await action('销量对比','新建同级')
    await title('备选方案')
  })
  await step('调序与撤销','上移备选方案，确认删除，再撤销找回',async()=>{
    await action('备选方案','上移章节')
    assert((await chapters.nth(1).innerText()).includes('备选方案'))
    await action('备选方案','删除章节')
    await click(btn('确认'))
    assert.equal(await chapters.count(),2)
    await click(btn('撤销'))
    assert.equal(await chapters.count(),3)
    await click(tree('销量对比').locator('button[title="销量对比"]'),{x:14,y:15})
  })
  await step('实时图表','在下方修改销售额，观察上方两根柱子随数值变化',async()=>{
    await insert('图表')
    await type(field('图表标题'),'销售额（万元）')
    for(const [i,[name,v]] of [['好牧人','3370.4'],['魅声','3168.3']].entries()){
      await type(field('类别',i),name)
      await type(field('数值',i),v)
    }
    await wait(750)
    await shot('chart-edit')
    await click(btn('完成'))
  })
  const table=block('table')
  const row=i=>table.locator('tbody tr').nth(i)
  await step('表格扩展','添加一列和一行，填入两个参数名',async()=>{
    await insert('表格')
    await click(btn('添加列',table))
    for(const [i,v] of ['价格','销量'].entries()){
      if(i)await click(btn('添加一行',table))
      await click(btn('单元格',row(i)).first())
      await type(field('单元格'),v)
      await key('Enter')
    }
    assert.equal(await table.locator('th').count(),4)
    const grip=page.getByRole('separator',{name:'调整目录宽度'})
    await hover(grip)
    const r=await grip.boundingBox()
    await page.mouse.down()
    await moveTo(r.x+155,r.y+r.height/2)
    await page.mouse.up()
    await wait(600)
  })
  await step('复现末列遮挡','点击「销量」末格中心，实际触发行上移，再撤销',async()=>{
    const cell=btn('单元格',row(1)).last()
    await hover(cell)
    const target=await cell.evaluate(el=>{
      const r=el.getBoundingClientRect()
      return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')?.ariaLabel
    })
    await shot('overlap')
    assert.equal(target,'上移行')
    note('末列中心落在「上移行」按钮上。本次真实点击改变了行序。')
    await wait(1000)
    // Click the real pointer position, not the covered button locator.
    const box=await cell.boundingBox()
    await page.mouse.click(box.x+box.width/2,box.y+box.height/2)
    await wait(1350)
    assert((await row(0).innerText()).includes('销量'))
    await click(btn('撤销'))
    assert((await row(0).innerText()).includes('价格'))
  })
  await step('缩减表格','从行尾删除一行，再从表头删除一列',async()=>{
    await hover(row(1).locator('td').last())
    await click(btn('删除行',row(1)))
    await hover(table.locator('th').last())
    await click(btn('删除列',table).last())
    assert.equal(await table.locator('th').count(),3)
    assert.equal(await table.locator('tbody tr').count(),1)
  })
  const gallery=block('gallery')
  await step('上传与删图','连续添加两张产品图，悬停删除第二张',async()=>{
    await insert('画廊')
    for(const [i,file] of pictures.entries()){
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click(gallery.locator('label'))])
      await chooser.setFiles(file)
      await gallery.locator('img').nth(i).waitFor()
      await wait(650)
    }
    await hover(gallery.locator('img').last())
    await click(btn('删除图片').last())
    assert.equal(await gallery.locator('img').count(),1)
  })
  await step('高清看图','点击图片放大，滚轮缩放后点黑色空白处关闭',async()=>{
    await click(gallery.locator('img'))
    await zoom()
    await page.getByText('已保存 ✓',{exact:true}).waitFor()
  })

  const sidebar=page.locator('aside').filter({hasText:'分支目录'})
  const ref=i=>meta.chapters.find(n=>n.i===i)
  const section=i=>page.locator('[data-chapter="'+ref(i).id+'"]')
  const branch=i=>sidebar.locator('[data-node="'+ref(i).id+'"]')
  async function jump(i){
    await click(branch(i).locator('button[title]').first(),{x:14,y:13})
    await page.waitForFunction(id=>{
      const el=document.getElementById('chapter-'+id)
      return el&&Math.abs(el.offsetTop-el.closest('[data-reader]').scrollTop)<2
    },ref(i).id)
    await wait(380)
  }
  await step('02　全量长卷','切换到原始全量项目，50 章、179 张独立原图',async()=>{
    await click(btn('项目列表'))
    const original=page.locator('a[href$="/'+meta.route.split('/').at(-1)+'/export"]').locator('../..')
    await click(btn('桌面直播声卡调研',original))
    await section(1).waitFor()
    assert.equal(new URL(page.url()).hash,meta.route)
    assert.equal(await chapters.count(),50)
    const encoded=await chapters.locator('img[src*="/assets/"]').evaluateAll(list=>list.map(e=>e.src))
    assert.equal(encoded.length,183)
    assert.equal(new Set(encoded).size,179)
    assert.equal(await btn('阅读').getAttribute('aria-pressed'),'true')
    await wait(1250)
  })
  await step('目录层级','切换二层、三层和全部，筛出 17 面红旗',async()=>{
    for(const label of ['2层','3层','全部','仅看红旗 (17)']){
      await click(btn(label,sidebar))
      assert.equal(await sidebar.locator('[data-node]').count(),meta.checks.levels[label])
    }
    await wait(670)
    await click(btn('仅看红旗 (17)',sidebar))
  })
  await step('关键词定位','搜索防啸叫，跳到竞品横评所在章节',async()=>{
    const search=sidebar.locator('input[type=search]')
    await type(search,'防啸叫')
    await jump(217)
    note('关键字定位到了整个章节，表格中仍需自行寻找命中行。')
    await click(btn('全部',sidebar))
  })
  await step('单品聚焦','只看十盏灯 G10 的销量、评价与图集，再回到全篇',async()=>{
    await hover(branch(417))
    await click(btn('只看此分支 '+ref(417).title,branch(417)))
    assert.equal(await chapters.count(),1)
    await wait(1600)
    await click(btn('返回全篇长卷'))
    await wait(1250)
  })
  await step('六款横评','缓慢横滚至最右端，观察冻结首列与可见型号数量',async()=>{
    await jump(217)
    const grid=block('table',section(217))
    const frame=grid.locator('[data-slot=table-container]')
    assert.equal(await grid.locator('tbody tr').count(),22)
    const first=grid.locator('tbody td').first()
    await hover(frame)
    const x=(await first.boundingBox()).x
    await scroll(110,0,27)
    await wait(450)
    await scroll(160,0,35)
    assert(await frame.evaluate(e=>e.scrollLeft>0&&e.scrollLeft+e.clientWidth>=e.scrollWidth-2))
    assert(Math.abs((await first.boundingBox()).x-x)<1)
    const toggle=grid.getByRole('switch',{name:/仅看差异行/})
    await click(toggle)
    await grid.getByText('显示 14 / 22 行').waitFor()
    await wait(1150)
    await click(toggle)
  })
  await step('九类销售额','停看纵轴，九根条形只显示部分分类名称',async()=>{
    await jump(202)
    const chart=block('chart',section(202))
    await hover(chart.locator('strong'))
    await chart.scrollIntoViewIfNeeded()
    assert.equal(await chart.locator('.recharts-bar-rectangle').count(),9)
    const labels=await chart.locator('.recharts-yAxis .recharts-cartesian-axis-tick').count()
    note('9 根数据条，纵轴实际显示 '+labels+' 个分类标签。')
    await shot('chart-labels')
    await wait(2200)
  })
  await step('24 张图慢览','从外观、功能和产品亮点横滑到末尾参数图',async()=>{
    await jump(417)
    const photos=block('gallery',section(417)).locator('img')
    assert.equal(await photos.count(),24)
    await hover(photos.nth(1))
    for(let i=0;i<4;i++)await scroll(1210,0,28)
    const left=await photos.last().evaluate(e=>e.parentElement.parentElement.parentElement.scrollLeft)
    assert(left>4000,'画廊未滑到参数区')
    await wait(650)
  })
  await step('放大参数','打开第 24 张原图，放大查看参数小字',async()=>{
    await click(block('gallery',section(417)).locator('img').last())
    await zoom()
  })
  await step('标书原图','打开折叠区，查看十份原始采购需求截图',async()=>{
    await jump(724)
    const box=section(724).locator('details').filter({hasText:'标书原图'})
    await click(box.locator('summary'))
    const evidence=box.locator('img')
    assert.equal(await evidence.count(),10)
    await hover(evidence.first())
    await wait(950)
    await click(evidence.first())
    await page.getByRole('dialog',{name:'图片预览'}).locator('img').waitFor()
    await wait(2700)
    await key('Escape')
    await wait(750)
  })
}
main().catch(error=>{console.error(error);process.exitCode=1})
