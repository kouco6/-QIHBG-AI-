// Requires the disposable --dossiers fixture with the installed soundcard example.
const fs=require("node:fs"),assert=require("node:assert/strict")
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||"playwright-core")
const {url,planner,admin,data}=JSON.parse(fs.readFileSync(process.argv[2]))
const folder=process.argv[3],root=url+"/#planning/",api=url+"/platform/v2/reviews"
const key=Date.now().toString().slice(-6)
async function exercise(){
  const browser=await chromium.launch({channel:"chrome"})
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  const errors=[]
  page.on("pageerror",e=>errors.push(e.message))
  page.on("console",e=>{if(e.type()==="error")errors.push(e.text().slice(0,150))})
  page.setDefaultTimeout(12000)
  const button=(name,host=page)=>host.getByRole("button",{name,exact:true}).first()
  const click=(name,host)=>button(name,host).click()
  const field=name=>page.getByLabel(name,{exact:true}).first()
  const dialog=page.getByRole("dialog").last()
  const select=async(label,value)=>{
    await field(label).click()
    await page.getByRole("option",{name:value,exact:true}).click()
  }
  async function login(user){
    const result=await page.request.post(url+"/platform/login",{headers:{Origin:url},data:{login:user.login,password:user.password}})
    assert.equal(result.status(),200)
  }
  async function matrix(prefix){
    for(const theme of ["light","dark"]){
      await page.evaluate(dark=>document.documentElement.classList.toggle("dark",dark),theme==="dark")
      for(const width of [1440,1024,390]){
        await page.setViewportSize({width,height:width===390?844:900})
        await page.waitForTimeout(380)
        const name=prefix+"-"+theme+width
        if(["review","output","example"].includes(prefix)){
          const rect=await page.locator("[data-reader]").first().boundingBox()
          assert(rect?.height>240&&rect.width>200,name+" 正文尺寸异常")
          assert(await page.locator("article img").evaluateAll(images=>images.some(i=>i.naturalWidth>0)),name)
        }
        await page.screenshot({path:folder+"/"+name+".png"})
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name)
      }
    }
    await page.evaluate(()=>document.documentElement.classList.remove("dark"))
    await page.setViewportSize({width:1440,height:900})
    console.log(prefix)
  }
  const saved=()=>page.getByText("已保存 ✓",{exact:true}).waitFor()
  async function chapter(){
    await click("创建首个章节")
    await page.locator('input[aria-label="章节标题"],textarea[aria-label="章节标题"]').first().fill("市场需求")
    await page.keyboard.press("Tab")
    await click("输入要点…")
    await field("要点正文").fill("初步结论与验证样本")
    await page.keyboard.press("Escape")
    await saved()
  }
  try{
    await login(planner)
    await page.goto(root+"research")
    await click("导入示例项目")
    await page.getByText("52 章节 · 179 原图",{exact:true}).first().waitFor({state:"attached"})
    await page.waitForFunction(()=>[...document.querySelectorAll("article img")].some(i=>i.naturalWidth))
    await matrix("example")
    await click("另存为新项目")
    await field("调研名称").fill("评审走查 "+key)
    await click("创建并进入工作台")
    await click("更多调研操作")
    await page.getByRole("menuitem",{name:"编辑历史"}).click()
    await field("历史节点名称").fill("初版记录")
    await click("保存节点")
    await page.getByText("初版记录",{exact:true}).waitFor()
    await matrix("history")
    await page.keyboard.press("Escape")
    const pid=page.url().split("/").pop().split("?")[0]
    await click("任务详情")
    await click("提交内部评审")
    await page.getByRole("checkbox").last().check()
    await click("确认提交评审")
    await click("预览评审材料")
    await dialog.locator("article").waitFor()
    assert.equal(await button("编辑",dialog).count(),0)
    await matrix("review")
    await page.keyboard.press("Escape")
    async function approve(final){
      await field("参会人员").fill("隔离企划")
      await field("会议纪要正文").fill("本轮材料复核通过")
      await select("评审结论","通过")
      if(final)await select("通过后处置","通过，任务结束")
      await click("确认纪要及结论")
      const response=page.waitForResponse(r=>r.url().startsWith(api+"/")&&r.request().method()==="POST")
      await click("确认",dialog)
      const result=await response
      assert.equal(result.status(),200)
      await dialog.waitFor({state:"hidden"})
    }
    await approve(false)
    const info=await (await page.request.get(api+"/subjects/"+pid)).json()
    await page.goto(root+"reviews/"+info.reviews.find(r=>r.level==="final").id)
    await approve(true)
    const pubs=await (await page.request.get(api+"/publications")).json()
    const pub=pubs.items.find(p=>p.project===pid)
    await page.goto(root+"outputs/"+pub.id)
    await page.waitForFunction(()=>[...document.querySelectorAll("article img")].some(i=>i.naturalWidth))
    await matrix("output")
    await page.goto(root+"research")
    await button("新建调研").waitFor()
    await matrix("library")
    await field("选择调研项目包").setInputFiles(data+"/soundcard.dossier.zip")
    await field("调研名称").fill("导入 "+key)
    await click("创建并进入工作台")
    await page.locator("article").waitFor()
    await click("阅读")
    await page.getByText("52 章节 · 179 原图",{exact:true}).first().waitFor({state:"attached"})
    await login(admin)
    await page.goto(root+"templates/research")
    await page.reload()
    await click("新建调研模板")
    const template="样板 "+key
    await field("模板名称").fill(template)
    await click("创建草稿")
    await chapter()
    await click("模板列表")
    const card=page.locator("section").filter({has:page.getByRole("heading",{name:template,exact:true})}).last()
    await click("发布新版本",card)
    await click("应用此版",card)
    await click("启用",card)
    await click("设为默认",card)
    await card.getByText(/默认 · 已启用/).waitFor()
    await matrix("templates")
    await click("预览与试填",card)
    await click("临时试填")
    await page.getByText("试填不保存").waitFor()
    await page.goto(root+"research")
    await click("新建调研")
    await field("调研模板").getByText(template+" · V1").waitFor()
    await field("调研名称").fill("模板创建 "+key)
    await click("创建并进入工作台")
    await page.locator("article").getByText("市场需求",{exact:true}).first().waitFor()
    assert.deepEqual(errors,[])
    console.log("示例、建项、节点、内审终审、正式成果、导入与模板通过")
  }catch(e){
    console.error(page.url().split("#")[1],errors.slice(0,3),await page.getByRole("alert").allTextContents())
    if(await page.locator("article, .capability-page").count())await page.screenshot({path:folder+"/failure.png"})
    throw e
  }finally{await browser.close()}
}
exercise().catch(e=>{console.error(e.message.slice(0,400),e.stack.split("\n").find(l=>l.includes(".cjs:")));process.exitCode=1})
