// 声卡调研从空白创建至导出的隔离走查
// Run from any directory with node scripts/uat/dossier-soundcard-uat.cjs
const fs=require('node:fs')
const path=require('node:path')
const {spawn}=require('node:child_process')
const {once}=require('node:events')
const {createInterface}=require('node:readline')
const assert=require('node:assert/strict')
const {launch,record}=require('./recorder.cjs')
const root=path.resolve(__dirname,'../..')
const lab=process.env.SOUNDCARD_LAB||path.resolve(root,'../123训练/soundcard-presentation-lab')
const project='桌面直播声卡调研（业务走查）'
const market='市场规模', comparison='桌面声卡横评', correction='重复分组（待核对）'
// Source: 竞争格局 / 自主推算 / 75cdc42e…png, original total row in 万元.
const sales=[['好牧人',3370.4],['魅声',3168.3],['艾肯',1009.6]]
const raw=fs.readFileSync(path.join(lab,'data.js'),'utf8')
const {matrix}=JSON.parse(raw.replace(/^\s*window\.XMIND_DATA\s*=\s*/,'').trim().replace(/;$/,''))
const columns=matrix.columns
const row=name=>columns.map(model=>matrix.rows.find(r=>r.title===name).cells[model])
const files=row('产品外观').map(c=>{
  assert(/^\.\/assets\/[\w.-]+\.png$/.test(c.image))
  const file=path.resolve(lab,c.image)
  assert(fs.statSync(file).isFile())
  return file
})
assert.equal(columns.length,6)

// The platform's ordinary account creation requires 3+ characters. Bootstrap the
// two-letter login in a disposable instance and demote it before opening the port.
const fixture=`
import sys,json,tempfile,secrets,signal
from pathlib import Path
sys.path.insert(0,str(Path.cwd()/'backend'))
from identity import Identity
from http_server import Server
from runtime import Settings
with tempfile.TemporaryDirectory(prefix='uat-') as tmp:
    settings=Settings(0,Path(tmp))
    a=Identity(settings.data/'identity.sqlite3')
    initial,password,salt=secrets.token_urlsafe(24),secrets.token_urlsafe(24),secrets.token_hex(16)
    a.bootstrap("bg","企划走查",salt,a.password_hash(initial,salt),"v2-bg")
    token,_=a.login("bg",initial,False)
    a.change_password(token,initial,password)
    token,_=a.login("bg",password,False)
    uid=next(u["id"] for u in a.list_accounts(token) if u["login"]=="bg")
    a.create_account(token,dict(login="uat-admin",name="隔离管理",role="admin",tags=[],password=secrets.token_urlsafe(24)),settings.provision_account)
    user=a.update_account(token,uid,dict(role="user",tags=["企划"]),settings.provision_account)
    assert user["role"]=="user" and "bg" in user["modules"]
    with Server(settings,a) as server:
        print(json.dumps(dict(url=f"http://127.0.0.1:{server.server_port}",password=password)),flush=True)
        try: server.serve_forever()
        except KeyboardInterrupt: pass
`

async function main(){
  assert(fs.existsSync(path.join(root,'web/dist/index.html')),'缺少前端构建，请先执行 npm --prefix web run build')
  const server=spawn('python3.12',['-B','-c',fixture],{cwd:root,stdio:['ignore','pipe','inherit']})
  const closed=once(server,'close')
  const stop=()=>{if(server.exitCode===null&&!server.killed)server.kill('SIGINT')}
  process.once('SIGINT',stop)
  process.once('SIGTERM',stop)
  let browser
  try{
    const lines=createInterface({input:server.stdout})
    const line=await Promise.race([once(lines,'line'),closed.then(()=>{throw Error('隔离服务启动失败')})])
    const {url,password}=JSON.parse(line[0])
    const route=url+'/#planning/dossier'
    browser=await launch()
    const login=await browser.newPage()
    await login.goto(route)
    await login.getByPlaceholder('请输入账号').fill('bg')
    await login.getByPlaceholder('请输入密码').fill(password)
    await login.getByRole('button',{name:'登录',exact:true}).click()
    await login.getByRole('button',{name:'新建空白调研'}).waitFor()
    const storageState=await login.context().storageState()
    await login.close()
    await record({browser,storageState,slug:'dossier',title:'桌面直播声卡调研',run:tools=>scenario(route,tools)})
  }finally{
    stop()
    await Promise.all([closed,browser?.close()])
  }
}

async function scenario(url,{page,dir,step,moveClick:click,hover,moveTo,typeText:type,pressKey:key,wait,noteFriction:note}){
  const btn=(name,parent=page)=>parent.getByRole('button',{name,exact:true})
  const input=(name,i=0)=>page.locator('input[aria-label="'+name+'"],textarea[aria-label="'+name+'"]').nth(i)
  const block=t=>page.locator('[data-content="'+t+'"]')
  const tree=t=>page.locator('[data-node]').filter({hasText:t})
  const chapters=page.locator('[data-chapter]')
  const pane=page.locator('[data-reader]')
  const pop=page.locator('[data-slot=popover-content][data-state=open]')
  const saved=()=>page.getByText('已保存 ✓',{exact:true}).waitFor()
  async function add(name){
    await click(btn('添加内容',chapters.last()).last())
    await wait(380)
    await click(btn(name,pop))
    await wait(350)
  }
  async function title(text){
    const el=input('章节标题')
    await el.waitFor()
    assert(await el.evaluate(e=>document.activeElement===e&&!e.value))
    await type(el,text)
    await key('Enter')
    await wait(380)
  }
  async function child(name){
    await hover(tree(market))
    await click(btn('新建子章节',tree(market)))
    await wait(680)
    await title(name)
  }
  async function choose(control,file){
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click(control)])
    await chooser.setFiles(file)
    await page.getByText('上传中…',{exact:true}).waitFor({state:'hidden'})
    await wait(390)
  }
  await step('新建空白调研','用普通企划账号从空列表创建项目',async()=>{
    await page.goto(url)
    await btn('新建空白调研').waitFor()
    await wait(800)
    await click(btn('新建空白调研'))
    await type(input('项目名称'),project)
    await click(btn('创建项目'))
    await input('章节标题').waitFor()
    assert.equal(await chapters.count(),1)
    assert.equal(await page.locator('[data-content]').count(),0)
  })
  await step('首章与红旗','从自动聚焦的标题开始，标记规划重点',async()=>{
    await title('规划建议与核心结论')
    await hover(chapters.locator('h2'))
    await click(btn('红旗'))
    assert.equal(await btn('红旗').getAttribute('aria-pressed'),'true')
  })
  await step('写入结论','插入提示卡，记录销售额的集中度',async()=>{
    await add('提示')
    await type(input('提示标题'),'市场格局')
    await type(input('提示正文'),'好牧人和魅声合计占样本销售额的 40.22%，其余品牌较分散。')
    await key('Escape')
  })
  await step('逐张添加指标','从一张空卡开始，录入年销售额、集中度和月销售额',async()=>{
    await add('指标')
    assert.equal(await page.getByLabel('指标名').count(),1)
    for(const [i,[label,value]] of [['国内电商年销估算','3.70 亿元'],['前两品牌占比','40.22%'],['月销估算','3082.6 万元']].entries()){
      if(i)await click(btn('加指标'))
      await type(input('指标名',i),label)
      await key('Tab')
      await type(input('指标值',i),value)
    }
  })
  await step('删去重复口径','悬停第三张卡，移除月销，保留两项指标',async()=>{
    await hover(input('指标值',2))
    await click(btn('删除指标').last())
    assert.equal(await page.getByLabel('指标名').count(),2)
    await key('Escape')
  })
  await step('整理分层要点','回车换行，Tab 缩进，再悬停删除临时条目',async()=>{
    await add('要点')
    await type(input('要点正文'),'直播场景：优先验证多平台输出')
    await key('Enter')
    await type(input('要点正文'),'六款均支持多平台直播')
    await key('Tab')
    await key('Enter')
    await type(input('要点正文'),'待合并的重复记录')
    await hover(input('要点正文'))
    await click(btn('删除要点').last())
    await key('Escape')
    assert.equal(await block('bullets').locator('ul ul li').count(),1)
  })
  await step('新建市场章节','从左侧分支树添加一级章节，插入实时图表',async()=>{
    await click(btn('新建一级章节'))
    await wait(700)
    await title(market)
    await add('图表')
    await type(input('图表标题'),'京东与淘宝样本销售额')
    await type(input('单位'),'万元')
  })
  await step('录入三家品牌','按原始汇总表填写销售额，观察柱形高度变化',async()=>{
    for(const [i,[name,value]] of sales.entries()){
      if(i===2)await click(btn('添加一项'))
      await type(input('类别',i),name)
      await type(input('数值',i),value)
      await wait(300)
    }
    assert.equal(await block('chart').locator('.recharts-bar-rectangle').count(),3)
  })
  await step('增删数据系列','添加备用系列再删除，收起配置检查成品',async()=>{
    await click(btn('添加系列'))
    await type(input('系列名称',1),'备用')
    await click(btn('删除系列').last())
    await click(btn('完成'))
    await block('chart').locator('[data-config]').waitFor({state:'hidden'})
  })
  await step('建立横评子章','悬停市场规模，添加子章节与参数表',async()=>{
    await child(comparison)
    await add('表格')
  })
  const table=block('table')
  const scroller=table.locator('[data-slot=table-container]')
  const tr=i=>table.locator('tbody tr').nth(i)
  const col=j=>table.locator('th').nth(j)
  const cell=(i,j)=>tr(i).locator('td').nth(j)
  async function scrollX(dx){
    await hover(scroller)
    await page.mouse.wheel(dx,0)
    await wait(430)
  }
  async function reveal(j){
    if(!j)return
    const delta=await col(j).evaluate(e=>{
      const r=e.getBoundingClientRect(),p=e.closest('[data-slot=table-container]').getBoundingClientRect()
      return r.left<p.left+r.width-1?-1400:r.right>p.right+1?1400:0
    })
    if(delta)await scrollX(delta)
  }
  async function edit(el,name,value){
    await click(btn(name,el),name==="单元格"?{x:10,y:10}:undefined)
    await type(input(name),value)
    await key('Enter')
  }
  await step('扩展到六款型号','保留参数首列，追加四个产品列',async()=>{
    await hover(table)
    for(let i=0;i<4;i++)await click(btn('添加列'))
    assert.equal(await table.locator('th').count(),7)
    note('每次只能新增一列，六款型号需要连续追加四次。')
  })
  await step('填写型号','按原始对比矩阵的型号顺序逐列命名',async()=>{
    for(const [i,model] of columns.entries()){
      await reveal(i+1)
      await edit(col(i+1),'列名',model)
    }
  })
  await step('上传六款产品外观','逐格点配图图标，选择对应型号的原始 PNG',async()=>{
    await edit(cell(0,0),'单元格','产品外观')
    for(const [i,file] of files.entries()){
      await reveal(i+1)
      const target=cell(0,i+1)
      await hover(target)
      await choose(target.locator('label'),file)
      await target.locator('img').waitFor()
    }
    note('每张图需单独打开一次文件选择器，右侧型号还需要横向滚动。')
  })
  for(const [i,name] of ['智能降噪','48V幻象供电'].entries()){
    await step(i?'填写差异行':'填写相同行',name+' · 逐项核对六款型号的原始标记',async()=>{
      await click(btn('添加一行'))
      if(!i)note('最右侧单元格中央被行操作按钮覆盖，需点靠左区域才能编辑。')
      const values=[name,...row(name).map(v=>v.title)]
      for(const [j,v] of values.entries()){
        await reveal(j)
        await edit(cell(i+1,j),'单元格',v)
      }
    })
  }
  await step('多余行列返工','新增测试列和空白行，分别从表头及行尾删除',async()=>{
    await click(btn('添加列'))
    await scrollX(1400)
    await hover(col(7))
    await click(btn('删除列').last())
    await click(btn('添加一行'))
    await hover(cell(3,6))
    await click(btn('删除行').last())
    assert.equal(await table.locator('th').count(),7)
    assert.equal(await table.locator('tbody tr').count(),3)
  })
  await step('冻结与差异筛选','横滚检查首列固定，再过滤掉智能降噪这一相同行',async()=>{
    await scrollX(-1400)
    const before=await cell(1,0).boundingBox()
    await scrollX(450)
    assert(await scroller.evaluate(e=>e.scrollLeft>0))
    assert(Math.abs(before.x-(await cell(1,0).boundingBox()).x)<1)
    await scrollX(-1400)
    const toggle=table.getByRole('switch',{name:/仅看差异行/})
    await click(toggle)
    await table.getByText('显示 2 / 3 行').waitFor()
    await wait(600)
    await click(toggle)
  })
  const gallery=block('gallery'), photos=gallery.locator('img')
  await step('搭建产品画廊','连续选择四张原图，按上传顺序排列',async()=>{
    await add('画廊')
    for(const [i,file] of files.slice(0,4).entries()){
      await choose(gallery.locator('label'),file)
      await photos.nth(i).waitFor()
    }
  })
  await step('调序并删图','把首图右移，删除第四张，检查保留顺序',async()=>{
    const src=await photos.first().getAttribute('src')
    await hover(photos.first());await click(btn('右移图片').first())
    assert.equal(await photos.nth(1).getAttribute('src'),src)
    await hover(photos.last());await click(btn('删除图片').last())
    assert.equal(await photos.count(),3)
  })
  await step('沉浸看图','滚轮放大，方向键切换，点击遮罩空白处退出',async()=>{
    await click(photos.first())
    const dialog=page.getByRole('dialog',{name:'图片预览'}),image=dialog.locator('img')
    const src=await image.getAttribute('src')
    await hover(image);await page.mouse.wheel(0,-330);await wait(780)
    assert(!(await image.getAttribute('style')).includes('scale(1)'))
    await key('ArrowRight');assert.notEqual(await image.getAttribute('src'),src)
    await wait(650);await key('ArrowLeft');await wait(450)
    await moveTo(40,410);await wait(145);await page.mouse.click(40,410)
    await dialog.waitFor({state:'hidden'})
  })
  async function menu(action){
    await hover(tree(correction));await click(btn('章节操作',tree(correction)))
    await click(btn(action,pop));await wait(650)
  }
  await step('分支调序','新建错误子章，使用更多菜单先上移再下移',async()=>{
    await child(correction)
    await menu('上移章节')
    assert((await chapters.nth(2).innerText()).includes(correction))
    await menu('下移章节')
    assert((await chapters.last().innerText()).includes(correction))
  })
  await step('删除与撤销','确认删除错误分支，撤销后检查内容恢复',async()=>{
    await menu('删除章节')
    await click(btn('确认'))
    assert.equal(await chapters.count(),3)
    await click(btn('撤销'))
    assert.equal(await chapters.count(),4)
  })
  await step('自动保存与刷新','等待防抖写入，刷新后核对章节、图表和图片',async()=>{
    await saved()
    await wait(700)
    await page.reload()
    await tree(correction).waitFor()
    assert.equal(await chapters.count(),4)
    assert.equal(await btn('阅读').getAttribute('aria-pressed'),'true')
    assert.equal(await table.locator('img').count(),6)
    assert.equal(await photos.count(),3)
    assert.equal(await table.locator('th').count(),7)
    assert.equal(await block('chart').locator('.recharts-bar-rectangle').count(),3)
    assert((await block('metrics').innerText()).includes('40.22%'))
  })
  await step('通读专题长卷','沿阅读顺序滚动，检查标题、图表、横评和画廊',async()=>{
    await click(btn('阅读'))
    await hover(pane)
    for(let i=0;i<18;i++){
      if(await chapters.last().evaluate(e=>e.getBoundingClientRect().bottom<innerHeight-40))break
      for(let n=0;n<12;n++){await page.mouse.wheel(0,27);await wait(34)}
      await wait(770)
    }
    await page.locator('article img').evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode())))
  })
  await step('导出项目','下载调研包，保留撤销找回的分支供复查',async()=>{
    const [download]=await Promise.all([page.waitForEvent('download'),click(page.getByRole('link',{name:'导出',exact:true}))])
    const dest=path.join(dir,project+'.dossier.zip')
    await download.saveAs(dest)
    assert(fs.statSync(dest).size>0)
    await wait(900)
  })
}

main().catch(error=>{console.error(error);process.exitCode=1})
