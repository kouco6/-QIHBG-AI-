// Formal workbench interaction checks. Use only a fresh tests/serve.py --dossiers fixture.
const {test,before,after}=require("node:test")
const assert=require("node:assert/strict")
const fs=require("node:fs")
const path=require("node:path")
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||"playwright-core")
const fixture=fs.realpathSync(process.argv[2])
const {url,planner,data}=JSON.parse(fs.readFileSync(fixture))
const shots=process.argv[3],sample=path.join(data,"soundcard.dossier.zip")
assert.equal(path.dirname(fixture),fs.realpathSync(path.dirname(data)))
assert(path.basename(path.dirname(data)).startsWith("v2-independent-"))
assert.equal(path.basename(fixture),"fixture.json")
assert.equal(new URL(url).hostname,"127.0.0.1")
assert.equal(new URL(url).origin,url)
assert(new URL(url).port)
assert(fs.existsSync(sample),"正式长卷专项需要隔离夹具中的全量声卡包")
fs.mkdirSync(shots,{recursive:true})
const api=url+"/platform/v2/reviews/dossiers",name="回归验证长卷"+crypto.randomUUID().slice(0,8),summary="摘要唯一检索词"
const headers={Origin:url,"X-Account-Id":planner.id}
const key=()=>crypto.randomUUID()
const button=(page,name)=>page.getByRole("button",{name,exact:true})
const reader="[data-reader]",chapters=reader+" [data-chapter]"
let browser,session,endpoint,route,project,first,second
async function json(response,status=200){
  assert.equal(response.status(),status,new URL(response.url()).pathname)
  return response.json()
}
before(async()=>{
  browser=await chromium.launch({channel:"chrome"})
  const setup=await browser.newContext()
  const client=setup.request
  const login=await client.post(url+"/platform/login",{headers,data:{login:planner.login,password:planner.password}})
  assert.equal(login.status(),200)
  const options=encodeURIComponent(JSON.stringify({key:key(),type:"single",name}))
  const created=await json(await client.post(api+"/import",{
    headers:{...headers,"X-Import":options},data:fs.readFileSync(sample)
  }),201)
  endpoint=api+"/"+created.project
  route=url+"/#planning/research/"+created.project
  const read=async()=> (await json(await client.get(endpoint,{headers}))).project
  project=await read()
  assert.equal(project.nodes.length,52)
  assert.equal(project.assets.length,179)
  assert.equal(project.nodes.filter(n=>n.flag).length,17)
  assert(project.nodes.some(n=>n.title==="规划建议总结"&&n.flag))
  await json(await client.patch(endpoint,{headers,data:{revision:project.revision,nodes:project.nodes,summary,key:key()}}))
  project=await read()
  const checkpoint=async label=>(await json(await client.post(endpoint+"/history",{
    headers,data:{revision:project.revision,action:"manual",label,key:key()}
  }))).id
  first=await checkpoint("节点甲")
  second=await checkpoint("节点乙")
  assert(first&&second&&first!==second)
  session=await setup.storageState()
  await setup.close()
})
after(async()=>{await browser?.close()})

async function settle(page){
  await page.evaluate(async()=>{
    await document.fonts.ready
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
  })
}
async function open(page,suffix=""){
  await page.goto(route+suffix)
  await page.locator(chapters).first().waitFor({state:"attached"})
  await settle(page)
}
function scenario(id,title,run,{width=1440,touch=false,suffix=""}={}){
  test(id+" "+title,async()=>{
    const page=await browser.newPage({storageState:session,viewport:{width,height:900},hasTouch:touch,isMobile:touch,reducedMotion:"reduce"})
    page.setDefaultTimeout(7000)
    const errors=[]
    page.on("pageerror",e=>errors.push(e.name))
    try{
      await open(page,suffix)
      await run(page)
      assert.deepEqual(errors,[])
    }catch(e){
      await page.screenshot({path:path.join(shots,id+".png")}).catch(()=>console.warn(id+" 截图失败"))
      throw e
    }finally{await page.close()}
  })
}
async function edit(page){
  await button(page,"编辑").click()
  await page.locator('[data-mode="edit"]').waitFor()
  await settle(page)
}
async function search(page,term){
  const input=page.getByRole("combobox",{name:"搜索目录或正文"})
  await input.fill(term)
  await page.getByRole("listbox").waitFor()
  return page.getByRole("option")
}
const workspace=page=>page.locator("[data-mode]").filter({has:page.locator(reader)})
const flagSwitch=page=>page.getByRole("switch",{name:"只看红旗重点"})
const chapter=(page,title)=>page.locator('[data-chapter="'+project.nodes.find(n=>n.title===title).id+'"]')
async function comparison(page){
  const image=chapter(page,"竞品功能对比").locator("td img").first()
  await image.click()
  const light=page.locator("dialog[open]")
  await light.locator("img").evaluate(img=>img.decode())
  await settle(page)
  return light
}

for(const width of [1440,1024,390])for(const theme of ["light","dark"]){
  scenario("flag-"+theme+"-"+width,"已标红旗位于标题首行左侧",async page=>{
    await page.evaluate(dark=>document.documentElement.classList.toggle("dark",dark),theme==="dark")
    await settle(page)
    const positions=await page.locator('[data-heading]').evaluateAll(rows=>rows.flatMap(row=>{
      const icon=row.querySelector('[aria-label="红旗"][aria-pressed=true] svg')
      if(!icon)return []
      const range=document.createRange()
      range.selectNodeContents(row.querySelector("h2"))
      const text=range.getClientRects()[0],flag=icon.getBoundingClientRect()
      return [{title:range.toString(),gap:text.left-flag.right,visible:icon.checkVisibility({checkOpacity:true}),
        offset:Math.abs((flag.top+flag.bottom-text.top-text.bottom)/2),left:flag.left}]
    }))
    assert.equal(positions.length,project.nodes.filter(n=>n.flag).length)
    const flagged=page.locator('[data-heading]:has([aria-label="红旗"][aria-pressed=true])').first()
    await flagged.scrollIntoViewIfNeeded()
    await settle(page)
    await page.screenshot({path:path.join(shots,"flag-"+theme+"-"+width+".png")})
    const bad=positions.filter(v=>!v.visible||v.gap<0||v.left<0||v.offset>4)
    assert.equal(bad.length,0,JSON.stringify(bad[0]))
  },{width,touch:width===390})
}

scenario("read-edit","切换两态不移动首要点，整卷无页面横向溢出",async page=>{
  const point=page.locator("[data-point]").first()
  const before=await point.boundingBox()
  await edit(page)
  const now=await point.boundingBox()
  assert(before&&now,"首要点在阅读与编辑两态均应可见")
  assert(Math.abs(before.y-now.y)<2,"首要点纵向偏移 "+(now.y-before.y))
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
})

scenario("point-hover","从要点正文悬停发现本行添加入口并打开菜单",async page=>{
  await edit(page)
  const point=page.locator("[data-point]").first()
  await point.locator('[role="button"]').first().hover()
  await page.waitForTimeout(300)
  const box=await point.boundingBox()
  const buttons=page.getByRole("button",{name:/添加内容/})
  const index=await buttons.evaluateAll((items,rect)=>items.findIndex(el=>{
    const b=el.getBoundingClientRect()
    if(!b.width||b.y<rect.y||b.y>rect.y+rect.height+b.height)return false
    for(let p=el;p;p=p.parentElement)if(Number(getComputedStyle(p).opacity)<0.5)return false
    return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
  }),box)
  assert(index>=0,"移到要点正文后，未发现可点击的添加内容入口")
  const target=buttons.nth(index)
  const rect=await target.boundingBox()
  await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2,{steps:8})
  await settle(page)
  assert(await target.evaluate(el=>el.checkVisibility({checkOpacity:true})),"移动到添加入口时控件消失")
  await target.click()
  const popup=page.locator('[data-slot="popover-content"][data-state="open"]')
  await popup.waitFor()
  const options=popup.getByRole("button")
  assert.deepEqual(await options.allTextContents(),["要点","表格","画廊","图表","提示","指标"])
  const points=page.locator("[data-point]")
  const count=await points.count()
  await button(popup,"要点").click()
  await page.getByRole("textbox",{name:"要点正文"}).waitFor()
  assert.equal(await points.count(),count+1)
  assert(await point.evaluate(el=>!!el.closest("li").nextElementSibling?.querySelector(':scope > [data-point] [aria-label="要点正文"]')),"未插入同级要点")
  await button(workspace(page),"撤销").click()
  assert.equal(await points.count(),count)
})

scenario("chart","图表标题、单位与类型同排，添加操作有间隔",async page=>{
  await edit(page)
  const chart=page.locator('[data-content="chart"]').first()
  await chart.hover()
  await button(chart,"编辑块").click()
  const fields=await Promise.all(["图表标题","单位","图表类型"].map(label=>chart.getByLabel(label,{exact:true}).boundingBox()))
  const add=await button(chart,"添加一项").boundingBox()
  const series=await button(chart,"添加系列").boundingBox()
  const gap=series.x-add.x-add.width
  assert(fields.every(f=>Math.abs(f.y-fields[0].y)<3)&&gap>0,"控件纵坐标 "+fields.map(f=>f.y)+"，操作间距 "+gap)
})

for(const mode of ["read","edit"]){
  scenario("touch-"+mode,"触屏目录操作不遮住图片与表格计数",async page=>{
    if(mode==="edit")await edit(page)
    await button(page,"展开目录").tap()
    await button(page,"全部展开").tap()
    await settle(page)
    const collisions=await page.locator("[data-node] small").evaluateAll(counts=>{
      const overlaps=counts.filter(count=>{
        const box=count.getBoundingClientRect()
        return [...count.closest("[data-node]").querySelectorAll("button[aria-label]")].some(el=>{
          const b=el.getBoundingClientRect()
          return el.checkVisibility({checkOpacity:true})&&b.left<box.right&&b.right>box.left&&b.top<box.bottom&&b.bottom>box.top
        })
      })
      return {counts:counts.length,overlaps:overlaps.length}
    })
    assert(collisions.counts>0&&collisions.overlaps===0,JSON.stringify(collisions))
  },{width:390,touch:true})
}

scenario("touch-point","触屏点选要点后可打开操作菜单并退出",async page=>{
  await button(page,"编辑").tap()
  const point=page.locator("[data-point]").first()
  await point.locator('[role="button"]').first().tap()
  await button(point,"要点操作").tap()
  const menu=page.locator('[data-slot="popover-content"][data-state="open"]')
  await button(menu,"子要点").waitFor()
  await page.keyboard.press("Escape")
  await menu.waitFor({state:"hidden"})
},{width:390,touch:true})

scenario("keyboard","全屏用键盘打开长卷搜索、选择和取消",async page=>{
  await page.keyboard.press("Control+k")
  const field=page.getByRole("combobox",{name:"搜索目录或正文"})
  await page.waitForFunction(()=>document.activeElement?.getAttribute("aria-label")==="搜索目录或正文")
  await page.keyboard.type("SK600")
  const options=page.getByRole("option")
  await options.nth(1).waitFor()
  await page.keyboard.press("ArrowDown")
  assert.equal(await options.nth(1).getAttribute("aria-selected"),"true")
  await page.keyboard.press("Escape")
  assert.equal(await field.inputValue(),"")
  assert.equal(await page.getByRole("listbox").count(),0)
  assert.equal(await page.getByRole("dialog").count(),0)
})

scenario("flag-inside","红旗范围内搜索保留筛选且不提示退出",async page=>{
  const toggle=flagSwitch(page)
  await toggle.click()
  const results=await search(page,"规划建议总结")
  assert.match(await results.first().innerText(),/规划建议总结/)
  const warning=await results.first().innerText()
  await results.first().click()
  assert.deepEqual([await toggle.getAttribute("aria-checked"),warning.includes("退出红旗")],["true",false])
})
scenario("flag-outside","范围外命中才提示退出并回到全篇",async page=>{
  await flagSwitch(page).click()
  const results=await search(page,"好牧人SK600")
  const target=results.filter({hasText:"竞品功能对比"}).first()
  assert.match(await target.innerText(),/退出红旗/)
  await target.click()
  assert.equal(await flagSwitch(page).getAttribute("aria-checked"),"false")
  assert.equal(await page.locator(chapters).count(),52)
})
scenario("branch","单分支内搜索不扩大阅读范围",async page=>{
  const row=page.locator('[data-node]').filter({has:page.locator('button[title="总结"]')})
  await row.hover()
  await button(row,"只看此分支 总结").click()
  const count=await page.locator(chapters).count()
  assert(count>1&&count<52)
  await (await search(page,"规划建议总结")).first().click()
  assert.equal(await page.locator(chapters).count(),count)
})
for(const [id,term] of [["name",name],["summary",summary]]){
  scenario("search-"+id,"可从长卷搜索定位报告"+(id==="name"?"名称":"摘要"),async page=>{
    await page.locator(reader).evaluate(el=>el.scrollTop=2000)
    const results=await search(page,term)
    assert(await results.count()>0,"未匹配 "+term)
    await results.first().click()
    await page.waitForFunction(()=>document.querySelector("[data-reader]").scrollTop<100)
  })
}
scenario("model","按型号检索对比表时能辨认具体参数",async page=>{
  const results=await search(page,"SK600")
  const options=await results.allInnerTexts()
  for(const label of ["价格","无线蓝牙伴奏"])assert(options.some(v=>v.includes(label)&&v.includes("SK600")),"缺少型号对应的"+label)
})
scenario("path","比较表灯箱随切图更新参数和型号",async page=>{
  const light=await comparison(page)
  const paths=[await light.innerText()]
  await page.keyboard.press("ArrowRight")
  paths.push(await light.innerText())
  for(const [i,model] of ["好牧人SK600","森然ST10mini"].entries()){
    assert(paths[i].includes("竞品功能对比")&&paths[i].includes("产品外观")&&paths[i].includes(model),paths[i].split("\n")[0])
  }
})
scenario("light-control","比较表灯箱键盘切换、返回、关闭",async page=>{
  const light=await comparison(page)
  const image=light.locator("img")
  const initial=await image.getAttribute("src")
  await page.keyboard.press("ArrowRight")
  await image.evaluate(img=>img.decode())
  assert.notEqual(await image.getAttribute("src"),initial)
  await page.keyboard.press("ArrowLeft")
  assert.equal(await image.getAttribute("src"),initial)
  await page.keyboard.press("Escape")
  await light.waitFor({state:"hidden"})
})
scenario("fit","小图初始适应屏幕，原始大小和再次适应可逆",async page=>{
  const light=await comparison(page)
  const image=light.locator("img")
  const natural=await image.evaluate(img=>({width:img.naturalWidth,height:img.naturalHeight}))
  const frame=await light.locator("[data-stage]").boundingBox()
  const initial=await image.boundingBox()
  await button(light,"1:1").click()
  assert(Math.abs((await image.boundingBox()).width-natural.width)<2)
  await button(light,"适应屏幕").click()
  const fit=await image.boundingBox()
  const minWidth=Math.min(frame.width-24,(frame.height-24)*natural.width/natural.height)
  assert(minWidth>natural.width&&initial.width>=minWidth-2&&fit.width>=minWidth-2&&fit.width<=frame.width+1&&fit.height<=frame.height+1,
    "实际初始/再次适应 "+initial.width+"/"+fit.width+"，预计宽度至少 "+Math.round(minWidth))
})

scenario("gallery-title","已有无标题画廊可添加标题",async page=>{
  await edit(page)
  const gallery=chapter(page,"产品类型总结").locator('[data-content="gallery"]').first()
  await gallery.hover()
  const trigger=gallery.getByRole("button",{name:/画廊标题/})
  assert(await trigger.count()>0,"找不到画廊标题操作")
  await trigger.first().click()
  await gallery.getByRole("textbox",{name:"画廊标题"}).waitFor()
})
scenario("alt","画廊替代文本不直接显示文件摘要",async page=>{
  const alts=await page.locator('[data-content="gallery"] img').evaluateAll(items=>items.map(i=>i.alt))
  assert(alts.length>0)
  assert.equal(alts.filter(v=>!v.trim()||/^[a-f0-9]{32,}\.[a-z]+$/i.test(v)).length,0)
})
scenario("caption","阅读时相同的章节标题和表题只显示一次",async page=>{
  for(const title of ["电商销售情况","采购项目明细"]){
    const section=chapter(page,title)
    const labels=section.locator("[data-heading] h2,[data-matrix] strong,[data-matrix] h2")
    const values=await labels.allInnerTexts()
    assert.equal(values.filter(v=>v.trim()===title).length,1,title)
  }
})
scenario("return","从任务进度查看历史后仍能原路返回",async page=>{
  await viewHistory(page)
  const back=button(workspace(page),"任务进度")
  assert.equal(await back.count(),1,"历史页返回当前稿后丢失任务进度来源")
  await back.click()
  await page.waitForURL("**/#planning/tasks")
},{suffix:"?from=tasks"})
async function viewHistory(page){
  await button(page,"更多调研操作").click()
  await page.getByRole("menuitem",{name:"编辑历史"}).click()
  await button(page,"查看").first().click()
  await button(page,"返回当前稿").click()
  await button(page,"任务详情").waitFor()
}

scenario("list-return","从已筛选项目列表查看历史后返回保留搜索条件",async page=>{
  await page.goto(url+"/#planning/research")
  const query=page.getByLabel("搜索调研项目")
  await query.fill(name)
  await button(page,name).click()
  await page.locator(reader).waitFor()
  const token=new URLSearchParams(page.url().split("?")[1]).get("list")
  assert(token,"列表未建立返回标识")
  await viewHistory(page)
  await button(workspace(page),"项目列表").click()
  await query.waitFor()
  assert.equal(await query.inputValue(),name,"浏览编辑历史后丢失列表查询")
})
scenario("history","不同历史节点独立记忆阅读位置",async page=>{
  const pane=page.locator(reader)
  await open(page,"?history="+first)
  await pane.evaluate(el=>el.scrollTop=2500)
  await page.waitForTimeout(350)
  const y=await pane.evaluate(el=>el.scrollTop)
  assert(y>1000)
  await open(page,"?history="+second)
  const other=await pane.evaluate(el=>el.scrollTop)
  await open(page,"?history="+first)
  const restored=await pane.evaluate(el=>el.scrollTop)
  assert(other<2&&Math.abs(restored-y)<3,"首节点 "+y+"，另一节点 "+other+"，返回 "+restored)
})
scenario("blocked","正式正文冲突后可下载草稿，所有正文操作同步只读",async page=>{
  const create=await json(await page.request.post(api,{headers,data:{key:key(),name:"冲突验证",type:"single"}}),201)
  const target=api+"/"+create.project
  await page.goto(url+"/#planning/research/"+create.project+"?new=1")
  await button(page,"项目摘要").click()
  const remote={revision:1,summary:"先保存的内容",nodes:[],key:key()}
  await json(await page.request.patch(target,{headers,data:remote}))
  const conflict=page.waitForResponse(r=>r.url()===target&&r.request().method()==="PATCH")
  await page.getByRole("textbox",{name:"项目摘要"}).fill("本地稿")
  await page.keyboard.press("Escape")
  assert.equal((await conflict).status(),409)
  await page.getByText("只读",{exact:true}).waitFor()
  const download=page.waitForEvent("download")
  await button(page,"下载草稿").click()
  assert.equal(JSON.parse(fs.readFileSync(await (await download).path())).summary,"本地稿")
  const doc=await json(await page.request.get(target,{headers}))
  assert.equal(doc.project.summary,remote.summary)
  const writes=[]
  page.on("request",r=>{
    if(r.url().startsWith(target)&&["PATCH","POST","DELETE"].includes(r.method()))writes.push(r.method())
  })
  const controls=await workspace(page).getByRole("button",{name:/^(撤销|重做|项目摘要|新建章节|创建首个章节|添加内容)$/})
    .evaluateAll(items=>items.filter(el=>!el.disabled&&el.getAttribute("aria-disabled")!=="true").map(el=>el.ariaLabel||el.textContent))
  await page.keyboard.press("Control+z")
  await settle(page)
  const preserved=(await page.locator("article").innerText()).includes("本地稿")
  await page.keyboard.press("Control+s")
  await page.waitForTimeout(1500)
  assert.deepEqual({controls,preserved,writes},{controls:[],preserved:true,writes:[]})
})
scenario("hidden","鼠标未悬停时透明删除按钮不能接收点击",async page=>{
  await edit(page)
  const points=page.locator("[data-point]")
  const count=await points.count()
  assert(count>0)
  const remove=button(points.first(),"删除要点")
  await points.first().scrollIntoViewIfNeeded()
  await page.mouse.move(1,1)
  await page.waitForTimeout(300)
  const box=await remove.count()?await remove.boundingBox():null
  if(box){
    assert(!await remove.evaluate(el=>el.checkVisibility({checkOpacity:true})),"初始状态应隐藏")
    await page.mouse.click(box.x+box.width/2,box.y+box.height/2)
    await settle(page)
    const after=await points.count()
    assert.equal(after,count,"点击隐藏操作导致要点数量变化")
  }
  await points.first().hover()
  await page.waitForFunction(()=>document.querySelector('[data-point] [aria-label="删除要点"]')?.checkVisibility({checkOpacity:true}))
  await remove.click({trial:true})
})
