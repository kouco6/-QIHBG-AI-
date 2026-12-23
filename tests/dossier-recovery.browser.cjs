// Offline draft recovery, checkpoint rollback and empty-target import on an isolated fixture.
const assert=require("node:assert/strict"),fs=require("node:fs")
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||"playwright-core")
const {url,planner,data}=JSON.parse(fs.readFileSync(process.argv[2]))
const headers={Origin:url,"X-Account-Id":planner.id}
async function verify(){
  const browser=await chromium.launch({channel:"chrome"})
  try{
    const page=await browser.newPage()
    const errors=[]
    page.on("pageerror",e=>errors.push(e.message))
    page.setDefaultTimeout(8500)
    const click=async name=>page.getByRole("button",{name,exact:true}).first().click()
    const service=url+"/platform/v2/reviews/dossiers"
    const auth=await page.request.post(url+"/platform/login",{headers,data:{login:planner.login,password:planner.password}})
    assert.equal(auth.status(),200)
    const open=async()=>{
      const res=await page.request.post(service,{headers,data:{type:"single",name:"恢复测试",key:crypto.randomUUID()}})
      assert.equal(res.status(),201)
      const {project}=await res.json()
      await page.goto(url+"/#planning/research/"+project+"?new=1")
      await page.locator("[data-reader]").waitFor()
      return service+"/"+project
    }
    const endpoint=await open()
    const get=async()=> (await (await page.request.get(endpoint,{headers})).json()).project
    const summary=async text=>{
      await click("项目摘要")
      await page.locator('textarea[aria-label="项目摘要"],input[aria-label="项目摘要"]').fill(text)
      await page.keyboard.press("Escape")
    }
    const history=async()=>{
      await click("更多调研操作")
      await page.getByRole("menuitem",{name:"编辑历史"}).click()
    }
    await page.context().setOffline(true)
    await summary("断网时的第一稿")
    await page.getByText("重试保存").waitFor()
    page.once("dialog",d=>d.accept())
    await page.route(endpoint,route=>route.request().method()==="PATCH"?route.abort():route.continue())
    await page.context().setOffline(false)
    await page.reload()
    await page.unroute(endpoint)
    assert.equal((await get()).summary,"")
    await click("恢复草稿")
    await page.getByText("已保存 ✓",{exact:true}).waitFor()
    assert.equal((await get()).summary,"断网时的第一稿")
    await history()
    await page.getByLabel("历史节点名称").fill("可恢复的稿件")
    await click("保存节点")
    await page.getByText("可恢复的稿件",{exact:true}).waitFor()
    await page.keyboard.press("Escape")
    await summary("恢复前的第二稿")
    await page.getByText("已保存 ✓",{exact:true}).waitFor()
    await history()
    await click("恢复")
    await click("确认")
    await page.locator("article").getByText("断网时的第一稿",{exact:true}).waitFor()
    assert.equal((await get()).summary,"断网时的第一稿")
    await history()
    await page.getByText("恢复前的正文",{exact:true}).waitFor()
    await page.keyboard.press("Escape")
    if(fs.existsSync(data+"/soundcard.dossier.zip")){
      const blank=await open()
      await page.getByLabel("导入空白项目").setInputFiles(data+"/soundcard.dossier.zip")
      await page.locator("article img").first().waitFor({state:"attached"})
      const doc=await (await page.request.get(blank,{headers})).json()
      assert.equal(doc.project.assets.length,179)
    }
    await open()
    await click("任务详情")
    const upload=page.waitForResponse(r=>r.url().endsWith("/output"))
    await page.getByLabel("选择成果文件").setInputFiles({name:"报告.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-test")})
    assert.equal((await upload).status(),201)
    await page.getByText(/已指定外部文件/).waitFor()
    await click("提交内部评审")
    await page.getByRole("checkbox").last().check()
    await click("确认提交评审")
    await click("预览评审材料")
    await page.getByRole("link",{name:/报告.pdf/}).waitFor()
    assert.deepEqual(errors,[])
    console.log("PASS offline recovery, checkpoint restore, automatic preservation and empty import")
  }finally{await browser.close()}
}
verify().catch(e=>{console.error(e.message.slice(0,320),e.stack.split("\n").find(l=>l.includes(".cjs:")));process.exitCode=1})
