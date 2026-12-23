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
async function importProject(client,title){
  const options=encodeURIComponent(JSON.stringify({key:key(),type:"single",name:title}))
  const created=await json(await client.post(api+"/import",{
    headers:{...headers,"X-Import":options},data:fs.readFileSync(sample)
  }),201)
  return created.project
}
before(async()=>{
  browser=await chromium.launch({channel:"chrome"})
  const setup=await browser.newContext()
  const client=setup.request
  const login=await client.post(url+"/platform/login",{headers,data:{login:planner.login,password:planner.password}})
  assert.equal(login.status(),200)
  const id=await importProject(client,name)
  endpoint=api+"/"+id
  route=url+"/#planning/research/"+id
  const read=async()=> (await json(await client.get(endpoint,{headers}))).project
  project=await read()
  assert.equal(project.nodes.length,52)
  assert.equal(project.assets.length,179)
  assert.equal(project.nodes.filter(n=>n.flag).length,17)
  assert(project.nodes.some(n=>n.title==="规划建议总结"&&n.flag))
  async function update(text){
    await json(await client.patch(endpoint,{headers,data:{revision:project.revision,nodes:project.nodes,summary:text,key:key()}}))
    project=await read()
    assert.equal(project.summary,text)
  }
  const checkpoint=async label=>(await json(await client.post(endpoint+"/history",{
    headers,data:{revision:project.revision,action:"manual",label,key:key()}
  }))).id
  await update("甲节点专属摘要")
  first=await checkpoint("节点甲")
  await update("乙节点专属摘要")
  second=await checkpoint("节点乙")
  await update(summary)
  assert(first&&second&&first!==second)
  session=await setup.storageState()
  await setup.close()
})
after(async()=>{
  try{
    if(session){
      const context=await browser.newContext({storageState:session})
      const current=await json(await context.request.get(endpoint,{headers}))
      assert.deepEqual(current.project,project,"共享项目被场景改写")
    }
  }finally{await browser?.close()}
})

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
function scenario(id,title,run,{width=1440,touch=false,suffix="",autoOpen=true}={}){
  test(id+" "+title,async()=>{
    const page=await browser.newPage({storageState:session,viewport:{width,height:900},hasTouch:touch,isMobile:touch,reducedMotion:"reduce"})
    page.setDefaultTimeout(7000)
    const errors=[]
    page.on("pageerror",e=>errors.push(e.name))
    // Setup uses APIRequestContext. No browser interaction may mutate the shared fixture.
    await page.route(endpoint+"**",route=>{
      const method=route.request().method()
      return ["GET","HEAD"].includes(method)?route.continue():route.abort()
    })
    try{
      if(autoOpen)await open(page,suffix)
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
      const walker=document.createTreeWalker(row.querySelector("h2"),NodeFilter.SHOW_TEXT)
      let node
      while((node=walker.nextNode())&&!node.textContent.trim()){}
      if(!node)return [{visible:false}]
      range.selectNodeContents(node)
      const text=range.getClientRects()[0],flag=icon.getBoundingClientRect()
      const pane=row.closest("[data-reader]"),edge=pane.getBoundingClientRect().left+pane.clientLeft
      return [{title:range.toString(),gap:text.left-flag.right,visible:icon.checkVisibility({checkOpacity:true}),
        offset:Math.abs((flag.top+flag.bottom-text.top-text.bottom)/2),left:flag.left-Math.max(0,edge)}]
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

for(const width of [1440,1024,390]){
  scenario("read-edit-"+width,"顶部与中途双向切换保持要点位置，阅读区无横向溢出",async page=>{
    const pane=page.locator(reader),points=pane.locator("[data-point]")
    const problems=[]
    async function measure(point,stage){
      const state=await point.evaluate(el=>{
        const pane=el.closest("[data-reader]"),work=pane.closest("[data-mode]")
        const overflow=[document.documentElement,work,pane,pane.firstElementChild].map(n=>n.scrollWidth-n.clientWidth)
        return {y:el.getBoundingClientRect().top-pane.getBoundingClientRect().top,overflow}
      })
      if(state.overflow.some(w=>w>1))problems.push({stage,overflow:state.overflow})
      return state.y
    }
    for(const index of [0,20]){
      const point=points.nth(index)
      if(index){
        await point.evaluate(el=>{
          const pane=el.closest("[data-reader]")
          pane.scrollTop+=el.getBoundingClientRect().top-pane.getBoundingClientRect().top+1
        })
        await settle(page)
        assert(await pane.evaluate(el=>el.scrollTop>0))
      }
      const y=await measure(point,"阅读"+index)
      await edit(page)
      const editing=await measure(point,"编辑"+index)
      await button(workspace(page),"阅读").click()
      await page.locator('[data-mode="read"]').waitFor()
      await settle(page)
      const back=await measure(point,"返回"+index)
      if(Math.abs(editing-y)>=2||Math.abs(back-y)>=2)problems.push({index,y,editing,back})
    }
    assert.deepEqual(problems,[])
  },{width,touch:width===390})
}

scenario("desktop-nav","鼠标跳转后计数恢复，键盘聚焦可操作",async page=>{
  await edit(page)
  const item=page.locator("[data-node]:has(small)").first()
  const title=item.locator("button[title]:has(small)")
  await title.click()
  await page.mouse.move(1,1)
  await settle(page)
  const tools=item.locator(":scope > div")
  await tools.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
  assert(await title.locator("small").isVisible())
  assert(await tools.evaluate(el=>getComputedStyle(el).opacity==="0"&&[...el.querySelectorAll("button")].every(btn=>{
    const r=btn.getBoundingClientRect()
    return r.width>0&&!btn.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
  })))
  await title.focus()
  await page.keyboard.press("Tab")
  await settle(page)
  assert(await tools.evaluate(el=>el.contains(document.activeElement)&&el.checkVisibility({checkOpacity:true})&&getComputedStyle(el).pointerEvents==="auto"))
  await page.screenshot({animations:"disabled",path:path.join(shots,"desktop-nav.png")})
})
scenario("picker-gap","透明插入条不抢点击，悬停后可插入",async page=>{
  await edit(page)
  const gap=page.locator('[data-picker][data-empty=false]').first()
  await gap.evaluate(el=>el.scrollIntoView({block:"center"}))
  await page.mouse.move(1,1)
  await settle(page)
  const add=button(gap,"添加内容")
  assert(await add.evaluate(el=>{
    const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
    return hit&&!el.contains(hit)&&!el.checkVisibility({checkOpacity:true})
  }))
  await gap.hover()
  await add.click()
  await button(page.locator('[data-slot="popover-content"]'),"要点").waitFor()
})
for(const point of [false,true]){
  scenario("diagonal-"+(point?"point":"block"),"斜移到上方工具栏时保持可见和可点击",async page=>{
    await edit(page)
    const host=point?page.locator("[data-point]").first():page.locator('[data-content="table"],[data-content="callout"],[data-content="chart"]').nth(1)
    await host.evaluate(el=>{
      const pane=el.closest("[data-reader]")
      pane.scrollTop+=el.getBoundingClientRect().top-pane.getBoundingClientRect().top-pane.clientHeight/3
    })
    await settle(page)
    const tool=button(host,point?"在此要点添加内容":"删除块")
    const box=await host.boundingBox(),b=await tool.boundingBox()
    await page.mouse.move(box.x+box.width*.25,box.y+12)
    await settle(page)
    await page.mouse.move(box.x+box.width*.45,box.y-13,{steps:6})
    await page.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:10})
    await settle(page)
    assert(await tool.evaluate(el=>{
      const r=el.getBoundingClientRect()
      return el.checkVisibility({checkOpacity:true})&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
    }))
    await tool.click({trial:true})
    await page.screenshot({animations:"disabled",path:path.join(shots,point?"diagonal-point.png":"diagonal-block.png")})
  })
}

scenario("point-hover","从要点正文悬停发现本行添加入口并打开菜单",async page=>{
  await edit(page)
  const point=page.locator("[data-point]").first()
  // Check the original subtree, including its parent, even if the component remounts.
  const subtree=()=>point.evaluate(el=>[...el.closest("li").querySelectorAll("[data-point]")].map(row=>({
    id:row.dataset.point,text:row.querySelector(':scope > [role="button"]')?.textContent
  })))
  const original=await subtree()
  assert(original.length>1&&original.every(row=>row.text),"夹具须包含带子要点的首行")
  const text=point.locator('[role="button"]').first()
  await text.hover()
  const handle=await page.waitForFunction(()=>{
    const point=document.querySelector("[data-point]")
    const rect=point.getBoundingClientRect()
    return [...document.querySelectorAll("button")].find(el=>{
      if(!/添加内容/.test(el.ariaLabel||el.textContent)||!el.checkVisibility({checkOpacity:true}))return false
      const b=el.getBoundingClientRect(),center=b.y+b.height/2
      if(!b.width||!b.height||center<rect.top-b.height||center>rect.bottom+b.height)return false
      if(el.closest("[data-point]")&&el.closest("[data-point]")!==point)return false
      return el.contains(document.elementFromPoint(b.x+b.width/2,center))
    })
  },null,{timeout:1800}).catch(error=>{
    if(error.name!=="TimeoutError")throw error
    assert.fail("移到要点正文后，未发现可点击的添加内容入口")
  })
  const target=handle.asElement()
  const rect=await target.boundingBox()
  await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2,{steps:8})
  await settle(page)
  assert(await target.evaluate(el=>el.checkVisibility({checkOpacity:true})),"移动到添加入口时控件消失")
  await text.hover({position:{x:12,y:12}})
  await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2,{steps:20})
  await settle(page)
  assert(await target.evaluate(el=>{
    const box=el.getBoundingClientRect()
    return el.checkVisibility({checkOpacity:true})&&el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))
  }),"从要点最左侧移向入口时被其他控件遮挡")
  await page.screenshot({animations:"disabled",path:path.join(shots,"point-hover.png")})
  await target.click()
  const popup=page.locator('[data-slot="popover-content"][data-state="open"]')
  await popup.waitFor()
  const options=popup.getByRole("button")
  assert.deepEqual(await options.allTextContents(),["要点","表格","画廊","图表","提示","指标"])
  await page.screenshot({animations:"disabled",path:path.join(shots,"point-menu.png")})
  const points=page.locator("[data-point]")
  const count=await points.count()
  await button(popup,"要点").click()
  await page.getByRole("textbox",{name:"要点正文"}).waitFor()
  assert.equal(await points.count(),count+1)
  const sibling=await point.evaluate(el=>el.closest("li").nextElementSibling?.querySelector(':scope > [data-point] [aria-label="要点正文"]')!=null)
  assert(sibling,"未紧接当前要点插入同级要点")
  assert.deepEqual(await subtree(),original,"插入同级要点改变了原有子要点归属")
  await button(workspace(page),"撤销").click()
  assert.equal(await points.count(),count)
  assert.deepEqual(await subtree(),original,"撤销后原有要点层级未恢复")
})

scenario("chart","图表标题、单位与类型同排，添加操作有间隔",async page=>{
  await edit(page)
  const chart=page.locator('[data-content="chart"]').first()
  await chart.hover()
  await button(chart,"编辑块").click()
  const fields=["图表标题","单位","图表类型"].map(label=>chart.getByLabel(label,{exact:true}))
  const controls=[...fields,button(chart,"添加一项"),button(chart,"添加系列")]
  await Promise.all(controls.map(control=>control.waitFor({state:"visible"})))
  await settle(page)
  // Read all five rectangles in one frame, even while the viewport is scrolling.
  const handles=await Promise.all(controls.map(control=>control.elementHandle()))
  const {centers,gap}=await page.evaluate(elements=>{
    const rects=elements.map(el=>el.getBoundingClientRect())
    if(rects.some(r=>!r.width||!r.height))throw Error("图表编辑控件不可见")
    return {centers:rects.slice(0,3).map(r=>r.y+r.height/2),gap:rects[4].left-rects[3].right}
  },handles)
  await page.screenshot({path:path.join(shots,"chart.png")})
  assert(centers.every(y=>Math.abs(y-centers[0])<3)&&gap>0,"控件中心纵坐标 "+centers+"，操作间距 "+gap)
})

for(const mode of ["read","edit"]){
  scenario("touch-"+mode,"触屏目录操作不遮住图片与表格计数",async page=>{
    if(mode==="edit")await edit(page)
    await button(page,"展开目录").tap()
    await button(page,"全部展开").tap()
    await settle(page)
    const collisions=await page.locator("[data-node] small").evaluateAll(counts=>{
      const hidden=counts.filter(el=>{
        const box=el.getBoundingClientRect()
        return !el.checkVisibility({checkOpacity:true})||!box.width||!box.height||!el.textContent.trim()
      })
      const overlaps=counts.filter(count=>{
        const box=count.getBoundingClientRect()
        return [...count.closest("[data-node]").querySelectorAll("button[aria-label]")].some(el=>{
          const b=el.getBoundingClientRect()
          return el.checkVisibility({checkOpacity:true})&&b.left<box.right&&b.right>box.left&&b.top<box.bottom&&b.bottom>box.top
        })
      })
      return {counts:counts.length,hidden:hidden.length,overlaps:overlaps.length}
    })
    await page.screenshot({path:path.join(shots,"touch-"+mode+".png")})
    assert.deepEqual(collisions,{counts:33,hidden:0,overlaps:0})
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
  const heading=chapter(page,"规划建议总结").locator("[data-heading] h2")
  const position=()=>heading.evaluate(el=>{
    const pane=el.closest("[data-reader]"),area=pane.getBoundingClientRect(),box=el.getBoundingClientRect()
    return {scroll:pane.scrollTop,above:box.bottom<area.top,inside:box.top>=area.top&&box.bottom<=area.bottom}
  })
  await page.locator(reader).evaluate(el=>el.scrollTop=el.scrollHeight)
  await settle(page)
  await page.keyboard.press("Control+k")
  await field.fill("规划建议总结")
  await options.first().waitFor()
  assert.match(await options.first().innerText(),/规划建议总结/)
  const before=await position()
  assert(before.above,"回车前目标应完全在阅读区上方")
  await field.press("Enter")
  await page.getByRole("listbox").waitFor({state:"hidden"})
  assert.equal(await field.inputValue(),"")
  await settle(page)
  const after=await position()
  assert(after.inside&&after.scroll<before.scroll,"回车未滚动定位到目标章节 "+JSON.stringify({before,after}))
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
  await page.screenshot({path:path.join(shots,"model.png")})
  for(const label of ["价格","无线蓝牙伴奏"])assert(options.some(v=>v.includes(label)&&v.includes("SK600")),"缺少型号对应的"+label)
})
for(const param of ["价格","无线蓝牙伴奏"]){
  scenario("context-"+param,"同一列型号和行参数组合定位",async page=>{
    const results=await search(page,"SK600 "+param)
    const match=results.filter({hasText:"竞品功能对比"}).filter({hasText:param})
    assert(await match.count()>0)
    await page.screenshot({animations:"disabled",path:path.join(shots,"context-"+param+".png")})
    await match.first().click()
    await settle(page)
    const table=chapter(page,"竞品功能对比").locator("[data-matrix]").first()
    assert(await table.evaluate((el,param)=>{
      const head=[...el.querySelectorAll("th[data-cell]")].find(h=>h.textContent.includes("SK600"))
      const row=[...el.querySelectorAll("tbody tr")].find(r=>r.cells[0].textContent.includes(param))
      const target=row?.cells[head?.cellIndex]
      const marked=[...CSS.highlights.get("dossier-match")||[]]
      return !!target&&marked.some(range=>head.contains(range.startContainer))&&marked.some(range=>row.cells[0].contains(range.startContainer))&&
        target.getBoundingClientRect().top>=el.closest("[data-reader]").getBoundingClientRect().top&&target.getBoundingClientRect().bottom<=el.closest("[data-reader]").getBoundingClientRect().bottom
    },param))
  })
}
scenario("matrix-alt","表格缩略图说明含行与列",async page=>{
  const labels=await chapter(page,"竞品功能对比").locator("td img").evaluateAll(images=>images.map(img=>img.alt))
  assert(labels.length>=2)
  for(const [index,name] of ["好牧人SK600","森然ST10mini"].entries()){
    assert(labels[index].includes("产品外观")&&labels[index].includes(name),labels[index])
  }
})
async function switchPhoto(page,light,key){
  const image=light.locator("img")
  const old=await image.getAttribute("src")
  await page.keyboard.press(key)
  await page.waitForFunction(previous=>{
    const next=document.querySelector("dialog[open] [data-stage] img")
    return next?.getAttribute("src")&&next.getAttribute("src")!==previous&&next.complete&&next.naturalWidth>0
  },old)
  await image.evaluate(img=>img.decode())
  await settle(page)
  return image.getAttribute("src")
}
scenario("path","比较表灯箱随切图更新参数和型号",async page=>{
  const light=await comparison(page)
  const paths=[await light.innerText()]
  await switchPhoto(page,light,"ArrowRight")
  paths.push(await light.innerText())
  for(const [i,model] of ["好牧人SK600","森然ST10mini"].entries()){
    assert(paths[i].includes("竞品功能对比")&&paths[i].includes("产品外观")&&paths[i].includes(model),paths[i].split("\n")[0])
  }
})
scenario("light-control","比较表灯箱键盘切换、返回、关闭",async page=>{
  const light=await comparison(page)
  const image=light.locator("img")
  const initial=await image.getAttribute("src")
  assert.notEqual(await switchPhoto(page,light,"ArrowRight"),initial)
  assert.equal(await switchPhoto(page,light,"ArrowLeft"),initial)
  await page.keyboard.press("Escape")
  await light.waitFor({state:"hidden"})
})
scenario("fit","小图初始适应屏幕，原始大小和再次适应可逆",async page=>{
  const light=await comparison(page)
  const image=light.locator("img")
  async function size(){
    await settle(page)
    return image.evaluate(img=>{
      const stage=img.closest("[data-stage]"),rect=img.getBoundingClientRect()
      const style=getComputedStyle(img),frame=getComputedStyle(stage)
      const inner=(el,css)=>[
        el.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight),
        el.clientHeight-parseFloat(css.paddingTop)-parseFloat(css.paddingBottom)
      ]
      const [w,h]=inner(img,style),[fw,fh]=inner(stage,frame)
      const nw=img.naturalWidth,nh=img.naturalHeight
      const contain=Math.min(w/nw,h/nh)
      const scale={contain,"scale-down":Math.min(1,contain),none:1,cover:Math.max(w/nw,h/nh)}[style.objectFit]
      const width=(scale===undefined?w:nw*scale)*rect.width/img.offsetWidth
      const height=(scale===undefined?h:nh*scale)*rect.height/img.offsetHeight
      return {width,height,nw,nh,fw,fh}
    })
  }
  const initial=await size()
  await page.screenshot({path:path.join(shots,"fit.png")})
  await button(light,"1:1").click()
  const original=await size()
  await button(light,"缩小").click()
  const reduced=await size()
  assert(reduced.width<original.width,JSON.stringify(reduced))
  await button(light,"1:1").click()
  await image.hover()
  await page.mouse.wheel(0,100)
  await page.waitForFunction(()=>document.querySelector("[data-stage] img").getBoundingClientRect().width<280)
  await button(light,"1:1").click()
  await page.setViewportSize({width:390,height:844})
  const phone=await size()
  assert(Math.abs(phone.width-phone.nw)<2)
  for(const label of ["关闭","上一张","下一张"]){
    const box=await button(light,label).boundingBox()
    assert(box&&box.x>=0&&box.x+box.width<=390)
  }
  await page.screenshot({path:path.join(shots,"phone-light.png")})
  await page.setViewportSize({width:1440,height:900})
  assert(Math.abs((await size()).width-original.width)<2)
  await button(light,"适应屏幕").click()
  const fit=await size()
  assert(Math.abs(original.width-original.nw)<2&&Math.abs(original.height-original.nh)<2,JSON.stringify(original))
  for(const box of [initial,fit]){
    const {width,height,nw,nh,fw,fh}=box
    const available=Math.min(fw/nw,fh/nh)
    assert(available>1&&width>nw+1&&height>nh+1,"小图未放大 "+JSON.stringify(box))
    assert(width<=fw+2&&height<=fh+2&&Math.abs(height-width*nh/nw)<2,"溢出或变形 "+JSON.stringify(box))
    // Compare the painted content, allowing padding or a 2x cap on small originals.
    assert(width>=nw*Math.min(2,available*.9)-2,"未充分利用舞台 "+JSON.stringify(box))
  }
  assert(Math.abs(initial.width-fit.width)<2&&Math.abs(initial.height-fit.height)<2,"再次适应未还原")
})

scenario("phone-groups","窄屏长路径图组可浏览整章和关闭",async page=>{
  const group=chapter(page,"采购项目明细").locator('[data-content="gallery"]').first()
  await group.locator("img").first().click()
  const light=page.locator("dialog[open]")
  await light.locator("img").evaluate(img=>img.decode())
  await settle(page)
  for(const name of ["浏览整章","仅看本组","关闭"]){
    const action=button(light,name)
    const r=await action.boundingBox()
    assert(r&&r.x>=0&&r.x+r.width<=390&&r.y>=0)
    if(name==="浏览整章")await page.screenshot({path:path.join(shots,"phone-groups.png")})
    await action.tap()
  }
  await light.waitFor({state:"hidden"})
},{width:390,touch:true})
scenario("gallery-save","补标题后保存重载，清空不影响另一组",async page=>{
  const {read}=await createSample(page,{id:key(),type:"gallery",items:[]})
  const content=page.locator('[data-content="gallery"]')
  await page.locator("[data-picker]").last().hover()
  await button(page,"添加内容").last().click()
  await button(page.locator("[data-slot=popover-content]"),"画廊").click()
  await page.keyboard.press("Escape")
  for(const [i,title] of [[1,"保留标题"],[0,"临时标题"],[0,""]]){
    const gallery=content.nth(i)
    await gallery.getByRole("button",{name:/画廊标题/}).click()
    const input=gallery.getByRole("textbox",{name:"画廊标题"})
    await input.fill(title)
    await input.press("Enter")
    await page.keyboard.press("Control+s")
    await page.getByText("已保存 ✓",{exact:true}).waitFor()
    const blocks=(await read()).nodes[0].blocks
    assert.equal(blocks[i].caption??"",title)
    assert.equal(blocks[1].caption,"保留标题")
    await page.reload()
    await content.nth(1).getByText("保留标题",{exact:true}).waitFor()
    if(title)await content.nth(i).getByText(title,{exact:true}).waitFor()
    else assert.equal(await content.first().locator("strong").count(),0)
    await edit(page)
  }
},{autoOpen:false})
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
  function photosOf(blocks){
    return blocks.flatMap(b=>b.type==="details"?photosOf(b.blocks):b.type==="gallery"?b.items:[])
  }
  const items=project.nodes.flatMap(n=>photosOf(n.blocks))
  const photos=await page.locator('[data-content="gallery"] img').evaluateAll(list=>list.map(img=>({
    id:new URL(img.src).pathname.split("/").at(-1),alt:img.alt.trim()
  })))
  assert.equal(photos.length,177)
  assert.deepEqual(photos.map(v=>v.id).sort(),items.map(v=>v.assetId).sort())
  const named=items.filter(v=>v.caption?.trim())
  assert(named.length>0,"缺少带说明的图片")
  const generic=/^(?:查看图片|图片|原图|image|photo|img|[a-f0-9]{32,})[ _-]*[0-9]*(?:\.[a-z0-9]+)?$/i
  const unreadable=photos.filter(v=>!v.alt||generic.test(v.alt)).length
  const missing=named.filter(v=>!photos.some(pic=>pic.id===v.assetId&&pic.alt.includes(v.caption.trim()))).length
  assert.deepEqual({unreadable,missing},{unreadable:0,missing:0})
})
scenario("caption","阅读时相同的章节标题和表题只显示一次",async page=>{
  for(const title of ["电商销售情况","采购项目明细"]){
    const section=chapter(page,title)
    const labels=section.locator("[data-heading] h2,[data-matrix] strong,[data-matrix] h2")
    const values=await labels.allInnerTexts()
    assert.equal(values.filter(v=>v.trim()===title).length,1,title)
    const results=await search(page,title)
    const labelsFound=results.filter({has:page.locator("mark",{hasText:title})})
    const exact=await labelsFound.evaluateAll((list,title)=>list.filter(el=>el.querySelector("span").textContent.endsWith(" / "+title)&&el.textContent.slice(el.querySelector("span").textContent.length)===title).length,title)
    assert.equal(exact,1,title)
    await labelsFound.first().click()
    await settle(page)
    assert(await section.evaluate(el=>[...CSS.highlights.get("dossier-match")||[]].some(r=>el.querySelector("h2").contains(r.startContainer))))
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
},{autoOpen:false})
async function openHistory(page,id,expected){
  const response=page.waitForResponse(r=>r.url()===endpoint+"/history/"+id&&r.request().method()==="GET")
  await page.goto(route+"?history="+id)
  const snapshot=await json(await response)
  assert.equal(snapshot.project.summary,expected)
  await page.locator(reader+" [data-summary]").getByText(expected,{exact:true}).waitFor({state:"attached",timeout:4000}).catch(error=>{
    if(error.name!=="TimeoutError")throw error
    assert.fail("历史接口已返回 "+expected+"，页面未切换到对应正文")
  })
  await settle(page)
}
for(const reload of [false,true]){
  scenario(reload?"history-position":"history",(reload?"重新打开":"同页切换")+"历史节点时正文与阅读位置独立",async page=>{
    const pane=page.locator(reader)
    await openHistory(page,first,"甲节点专属摘要")
    await pane.evaluate(el=>el.scrollTop=2500)
    const y=await pane.evaluate(el=>el.scrollTop)
    assert(y>1000)
    await page.waitForFunction(y=>Object.keys(localStorage).some(k=>k.startsWith("dossier:position:")&&Number(localStorage[k])===y),y)
    if(reload)await page.goto("about:blank")
    await openHistory(page,second,"乙节点专属摘要")
    const other=await pane.evaluate(el=>el.scrollTop)
    if(reload)await page.goto("about:blank")
    await openHistory(page,first,"甲节点专属摘要")
    const restored=await pane.evaluate(el=>el.scrollTop)
    assert(other<2&&Math.abs(restored-y)<3,"首节点 "+y+"，另一节点 "+other+"，返回 "+restored)
  },{autoOpen:false})
}
for(const populated of [false,true])for(const redo of [false,true]){
  const scenarioId=(populated?"blocked":"blocked-empty")+(redo?"-redo":"")
  const shortcut=redo?"Control+Shift+z":"Control+z"
  scenario(scenarioId,"冲突后可下载草稿，正文、目录与"+(redo?"重做":"撤销")+"同步只读",async page=>{
    const id=populated?await importProject(page.request,"冲突验证长卷"):
      (await json(await page.request.post(api,{headers,data:{key:key(),name:"空稿冲突",type:"single"}}),201)).project
    const target=api+"/"+id
    const {project:base}=await json(await page.request.get(target,{headers}))
    await page.goto(url+"/#planning/research/"+id+(populated?"":"?new=1"))
    if(populated)await edit(page)
    const editor=workspace(page)
    // The blank project starts in edit mode only if its initial read still sees revision one.
    await button(editor,"项目摘要").waitFor()
    const remote={revision:base.revision,summary:"先保存的内容",nodes:base.nodes,key:key()}
    await json(await page.request.patch(target,{headers,data:remote}))
    // Hold the first save until the intended history entries exist, even on slow machines.
    const ready=Promise.withResolvers()
    await page.route(target,async route=>{
      if(route.request().method()==="PATCH")await ready.promise
      await route.continue()
    },{times:1})
    async function changeSummary(value){
      await button(editor,"项目摘要").click()
      await page.getByRole("textbox",{name:"项目摘要"}).fill(value)
      await page.keyboard.press("Escape")
    }
    const currentSummary=()=>page.locator(reader+" [data-summary]").innerText()
    try{
      await changeSummary("本地稿")
      if(redo){
        await changeSummary("重做候选稿")
        await button(editor,"撤销").click()
        assert.equal(await currentSummary(),"本地稿","撤销应回到有修改的草稿")
        assert(await button(editor,"重做").isEnabled(),"冲突前必须存在可重做的修改")
      }else assert(await button(editor,"撤销").isEnabled(),"冲突前必须存在可撤销的修改")
    }catch(error){
      ready.resolve()
      throw error
    }
    const conflict=page.waitForResponse(r=>r.url()===target&&r.request().method()==="PATCH")
    ready.resolve()
    await page.keyboard.press("Control+s")
    assert.equal((await conflict).status(),409)
    const writes=[]
    await page.route(target+"**",route=>{
      const method=route.request().method()
      if(["GET","HEAD"].includes(method))return route.continue()
      writes.push(method+" "+new URL(route.request().url()).pathname)
      return route.abort()
    })
    await page.getByText("只读",{exact:true}).waitFor()
    await page.screenshot({path:path.join(shots,scenarioId+".png")})
    const download=page.waitForEvent("download")
    await button(page,"下载草稿").click()
    const draft=JSON.parse(fs.readFileSync(await (await download).path()))
    assert.equal(draft.summary,"本地稿")
    assert.deepEqual(draft.nodes,base.nodes)
    const controls=await editor.evaluate(root=>{
      const changes=/^(撤销|重做|项目摘要|新建一级章节|新建子章节|章节操作|创建首个章节|添加内容|在此要点添加内容|添加画廊标题|章节标题|修改调研名称|红旗|删除要点|删除块|编辑块|上传图片|配图|图片说明|画廊标题|删除列|删除行|添加一行|添加列|添加标签|删除标签|子要点|上移要点|下移要点)$/
      const active=[...root.querySelectorAll('button,input,textarea,[role="button"]')].filter(el=>
        !el.matches(":disabled,[readonly]")&&!el.closest('[inert],[aria-disabled="true"]')&&el.getClientRects().length)
      return [...new Set(active.map(el=>{
        if(el.matches('[data-point] > [role="button"]'))return "要点正文"
        if(el.matches('input[type=file]'))return el.ariaLabel||"文件上传"
        const label=el.ariaLabel||el.textContent.trim()
        return changes.test(label)?label:null
      }).filter(Boolean))].sort()
    })
    if(populated){
      assert.equal(await page.locator(chapters).count(),52)
      const gallery=page.locator('[data-content="gallery"]').first()
      const file=gallery.locator('input[type="file"]:enabled').first()
      const buffer=await page.locator(reader).screenshot()
      await gallery.evaluate((el,bytes)=>{
        const transfer=new DataTransfer()
        transfer.items.add(new File([Uint8Array.from(bytes)],"拖入.png",{type:"image/png"}))
        const drop=el.querySelector("label")||el
        for(const type of ["dragover","drop"])drop.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:transfer}))
      },Array.from(buffer))
      if(await file.count())await file.setInputFiles({name:"上传.png",mimeType:"image/png",buffer})
      await page.locator("[data-point]").first().click()
      await settle(page)
      if(await page.getByRole("textbox",{name:"要点正文"}).count())controls.push("点击仍可编辑要点")
      await page.keyboard.press("Escape")
    }
    assert.equal(await currentSummary(),"本地稿","快捷键测试前草稿已变化")
    await page.keyboard.press(shortcut)
    await settle(page)
    const afterShortcut=await currentSummary()
    await page.keyboard.press("Control+s")
    await page.waitForTimeout(1500)
    const doc=await json(await page.request.get(target,{headers}))
    assert.equal(doc.project.summary,remote.summary)
    assert.deepEqual(doc.project.nodes,remote.nodes)
    assert.deepEqual({controls,afterShortcut,writes},{controls:[],afterShortcut:"本地稿",writes:[]})
  },{autoOpen:false})
}

for(const [id,selector,label] of [["hidden","[data-point]","删除要点"],["hidden-block",'[data-content="bullets"]',"删除块"]]){
  scenario(id,"未悬停时不能命中透明的"+label+"，悬停后可操作",async page=>{
    await edit(page)
    const items=page.locator(selector),item=items.first()
    const count=await items.count()
    assert(count>0)
    const remove=button(item,label)
    await item.evaluate(el=>{
      const pane=el.closest("[data-reader]")
      // The toolbar sits above the first line, even when the block spans many screens.
      pane.scrollTop+=el.getBoundingClientRect().top-pane.getBoundingClientRect().top-pane.clientHeight/4
    })
    await page.mouse.move(1,1)
    await settle(page)
    await item.evaluate(async el=>{
      await Promise.allSettled(el.getAnimations({subtree:true}).filter(a=>a instanceof CSSTransition).map(a=>a.finished))
    })
    // Hit-test before moving the pointer. Moving first can legitimately reveal the toolbar.
    const hit=await remove.evaluateAll(items=>items.map(el=>{
      const box=el.getBoundingClientRect()
      if(!box.width||!box.height)return "隐藏"
      if(el.checkVisibility({checkOpacity:true}))return "未悬停即显示"
      const x=box.x+box.width/2,y=box.y+box.height/2
      const pane=el.closest("[data-reader]").getBoundingClientRect()
      if(x<Math.max(0,pane.left)||x>=Math.min(innerWidth,pane.right)||
          y<Math.max(0,pane.top)||y>=Math.min(innerHeight,pane.bottom))return "按钮中心在阅读区外，无法验证"
      const target=document.elementFromPoint(x,y)
      if(!target)return "视口内未取得命中目标"
      if(!el.contains(target))return "隐藏"
      target.dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true}))
      return "透明时仍命中"
    }).filter(v=>v!=="隐藏"))
    await settle(page)
    const after=await items.count()
    await item.hover({position:{x:12,y:8}})
    await remove.click({trial:true})
    assert(await remove.evaluate(el=>el.checkVisibility({checkOpacity:true})),"悬停后操作仍不可见")
    assert.deepEqual({hit,after},{hit:[],after:count},"隐藏操作命中结果与数量")
  })
}


async function createSample(page,block){
  const id=(await json(await page.request.post(api,{headers,data:{key:key(),name:"插入验证"+key().slice(0,8),type:"single"}}),201)).project
  const target=api+"/"+id
  const read=async()=>(await json(await page.request.get(target,{headers}))).project
  const chapter={id:key(),title:"窄屏标题换行时，红旗仍应贴近第一行并且不遮挡章节标题",flag:true,
    parent:null,position:0,sources:[],tags:[],blocks:[block]}
  await json(await page.request.patch(target,{headers,data:{key:key(),nodes:[chapter],revision:(await read()).revision,summary:""}}))
  await page.goto(url+"/#planning/research/"+id)
  await page.locator(chapters).waitFor()
  await edit(page)
  return {id,target,read}
}

for(const touch of [false,true]){
  const label=touch?"point-touch":"point-keyboard"
  scenario(label,"嵌套要点同级插入，独立表格紧跟整个顶层子树，保存重载与撤销",async page=>{
    const items=[{text:"甲",children:[{text:"甲一",children:[{text:"甲一子"}]},{text:"甲二"}]},{text:"乙"}]
    const block={id:key(),type:"bullets",items}
    const {read}=await createSample(page,block)
    const row=page.locator("[data-point]").nth(1)
    if(touch){
      const firstLine=await page.locator("[data-heading] h2").evaluate(h=>{
        const range=document.createRange()
        range.selectNodeContents(h.querySelector('[aria-label="章节标题"]').firstChild)
        const rects=range.getClientRects(),icon=h.querySelector("svg").getBoundingClientRect()
        return rects.length>1&&icon.right<=rects[0].left&&Math.abs(icon.y+icon.height/2-rects[0].y-rects[0].height/2)<=4
      })
      assert(firstLine,"多行章节标题红旗未对齐首行")
    }
    const menu=page.locator('[data-slot="popover-content"][data-state="open"]')
    async function pick(name){
      if(touch)await row.locator(':scope > [role="button"]').tap()
      const trigger=button(row,"在此要点添加内容")
      if(touch){
        const box=await trigger.boundingBox()
        const field=await row.locator("textarea").boundingBox()
        assert(box.height>=32&&box.width>=32&&box.x>=field.x+field.width-1&&box.x+box.width<=390)
        await page.screenshot({animations:"disabled",path:path.join(shots,"point-touch-tools.png")})
        await trigger.tap()
      }
      else{
        await row.locator(':scope > [role="button"]').focus()
        await page.keyboard.press("Tab")
        assert(await trigger.evaluate(el=>el===document.activeElement))
        await page.keyboard.press("Enter")
      }
      await menu.waitFor()
      await page.screenshot({animations:"disabled",path:path.join(shots,label+".png")})
      if(touch)await button(menu,name).tap()
      else await button(menu,name).press("Enter")
      await menu.waitFor({state:"hidden"})
    }
    await pick("要点")
    await page.getByRole("textbox",{name:"要点正文"}).fill("新增同级")
    await page.keyboard.press("Escape")
    const save=async()=>{
      await page.keyboard.press("Control+s")
      await page.getByText("已保存 ✓",{exact:true}).waitFor()
      return (await read()).nodes[0].blocks
    }
    const [saved]=await save()
    const expected=structuredClone(block)
    expected.items[0].children.splice(1,0,{text:"新增同级"})
    assert.deepEqual(saved,expected)
    await pick("表格")
    await page.locator("[data-matrix]").waitFor()
    await button(workspace(page),"撤销").click()
    await page.locator("[data-matrix]").waitFor({state:"hidden"})
    assert.deepEqual(await save(),[expected])
    await button(workspace(page),"重做").click()
    const blocks=await save()
    assert.deepEqual(blocks.map(b=>b.type),["bullets","table","bullets"])
    assert.deepEqual(blocks[0],{...expected,items:expected.items.slice(0,1)})
    assert.deepEqual(blocks[2].items,[items[1]])
    assert.equal(new Set(blocks.map(b=>b.id)).size,3)
    await page.reload()
    await page.locator("[data-matrix]").waitFor()
    assert.deepEqual(await page.locator("[data-content]").evaluateAll(list=>list.map(el=>el.dataset.block)),blocks.map(b=>b.id))
    assert.equal(await row.locator("xpath=..").getByText("甲一子",{exact:true}).count(),1)
  },{autoOpen:false,width:touch?390:1440,touch})
}

for(const [kind,label] of Object.entries({chart:"图表",gallery:"画廊",callout:"提示",metrics:"指标"})){
  scenario("insert-"+kind,"从子要点插入"+label+"，保留上下文并能撤销",async page=>{
    const items=[{text:"首项",children:[{text:"子项"}]},{text:"次项"}]
    const block={id:key(),type:"bullets",items}
    const {read}=await createSample(page,block)
    const row=page.locator("[data-point]").nth(1)
    await row.hover()
    const add=button(row,"在此要点添加内容")
    await add.click()
    const menu=page.locator('[data-slot=popover-content][data-state=open]')
    await button(menu,label).click()
    await page.locator('[data-content="'+kind+'"]').waitFor()
    await page.keyboard.press("Control+s")
    await page.getByText("已保存 ✓",{exact:true}).waitFor()
    const saved=(await read()).nodes[0].blocks
    assert.deepEqual(saved.map(b=>b.type),["bullets",kind,"bullets"])
    assert.equal(new Set(saved.map(b=>b.id)).size,3)
    assert.deepEqual(saved[0].items,[items[0]])
    assert.deepEqual(saved[2].items,[items[1]])
    await button(workspace(page),"撤销").click()
    await page.keyboard.press("Control+s")
    await page.getByText("已保存 ✓",{exact:true}).waitFor()
    assert.deepEqual((await read()).nodes[0].blocks,[block])
  },{autoOpen:false})
}
scenario("hidden-default","折叠块隐藏开关不可命中，悬停后可切换",async page=>{
  await createSample(page,{id:key(),type:"details",summary:"折叠测试",blocks:[{id:key(),type:"paragraph",text:"备注"}]})
  const control=page.getByRole("switch",{name:"默认展开"})
  await page.mouse.move(1,1)
  await settle(page)
  assert(await control.evaluate(el=>{
    const box=el.getBoundingClientRect(),hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)
    return box.width>0&&hit&&!el.contains(hit)&&!el.checkVisibility({checkOpacity:true})
  }))
  await page.locator("summary").first().hover()
  await control.click()
  assert.equal(await control.getAttribute("aria-checked"),"true")
},{autoOpen:false})
scenario("denied-confirm","转交时取消未决的删除确认，保留原有章节",async page=>{
  const {id,read}=await createSample(page,{id:key(),type:"paragraph",text:"保留正文"})
  const node=page.locator("[data-node]").first()
  await node.hover()
  await button(node,"章节操作").click()
  await button(page,"删除章节").click()
  await button(page,"确认").waitFor()
  await page.evaluate(id=>window.dispatchEvent(new CustomEvent("platform-business-invalidated",{detail:[id]})),id)
  await page.getByText("只读",{exact:true}).waitFor()
  await button(page,"确认").waitFor({state:"hidden"})
  assert.equal(await page.locator(chapters).count(),1)
  assert.equal((await read()).nodes[0].blocks[0].text,"保留正文")
},{autoOpen:false})

scenario("late-upload","任务转交时丢弃迟到的上传结果，停止其余上传与保存",async page=>{
  const {id,target,read}=await createSample(page,{id:key(),type:"gallery",items:[]})
  const initial=await read(),ready=Promise.withResolvers(),release=Promise.withResolvers()
  const writes=[]
  await page.route(target+"**",async route=>{
    const request=route.request()
    if(request.method()==="GET")return route.continue()
    writes.push(request.method())
    if(writes.length!==1||!request.url().endsWith("/assets"))return route.abort()
    const response=await route.fetch()
    ready.resolve(response.status())
    await release.promise
    await route.fulfill({response})
  })
  const buffer=await page.locator("h1").screenshot()
  try{
    await page.getByLabel("上传图片").setInputFiles(["甲","乙"].map(name=>({name:name+".png",mimeType:"image/png",buffer})))
    let timeout
    try{
      const status=await Promise.race([ready.promise,new Promise((_,reject)=>{
        timeout=setTimeout(()=>reject(Error("未接到上传回执")),7000)
      })])
      assert([200,201].includes(status))
    }finally{clearTimeout(timeout)}
    await page.evaluate(id=>window.dispatchEvent(new CustomEvent("platform-business-invalidated",{detail:[id]})),id)
    await page.getByText("只读",{exact:true}).waitFor()
  }finally{release.resolve()}
  await page.locator("[data-mode]:not([inert])").waitFor()
  await page.keyboard.press("Control+s")
  await settle(page)
  assert.deepEqual(writes,["POST"])
  assert.equal(await page.locator(reader+" img").count(),0)
  assert.equal(await button(page,"下载草稿").count(),0)
  const current=await read()
  assert.equal(current.revision,initial.revision)
  assert.deepEqual(current.nodes,initial.nodes)
},{autoOpen:false})


for(const status of [401,403,404]){
  scenario("denied-"+status,"模拟保存拒绝后不再写入或显示冲突下载",async page=>{
    const {target,read}=await createSample(page,{id:key(),type:"bullets",items:[{text:"服务端原稿"}]})
    const base=await read(),writes=[]
    await page.route(target+"**",route=>{
      const method=route.request().method()
      if(method==="GET")return route.continue()
      writes.push(method)
      return route.fulfill({status,json:{error:"当前项目已无法写入"}})
    })
    await button(page,"项目摘要").click()
    await page.getByRole("textbox",{name:"项目摘要"}).fill("未发送的修改")
    await page.keyboard.press("Control+s")
    await page.getByText("只读",{exact:true}).waitFor()
    assert.equal(await button(page,"下载草稿").count(),0)
    assert.equal(await button(page,"编辑").count(),0)
    assert.equal(await page.locator("[data-point] [role=button]").count(),0)
    await page.keyboard.press("Control+s")
    await page.evaluate(()=>window.dispatchEvent(new Event("online")))
    await page.waitForTimeout(1300)
    assert.deepEqual(writes,["PATCH"])
    assert.deepEqual(await read(),base)
  },{autoOpen:false})
}
