const fs=require('node:fs'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
(async()=>{
 const f=JSON.parse(fs.readFileSync(process.argv[2]));const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});let page;
 try{
  const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce'});await context.request.post(f.url+'/platform/login',{headers:{Origin:f.url},data:f.admin});page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const button=n=>page.getByRole('button',{name:n,exact:true});const more=async n=>{await button('工作区更多操作').click();await page.getByRole('menuitem',{name:n,exact:true}).click()};
  const save=async()=>{await button('保存 ▾').click();await page.getByRole('menuitem',{name:'保存草稿',exact:true}).click()};
  await page.goto(f.url+'/#planning/projects');await button('新建企划项目').click();assert.equal(await page.locator('.stepper').count(),1);await page.getByLabel('产品名称',{exact:true}).fill('合成界面整改项目');await button('下一步').click();await page.getByRole('combobox',{name:'产品类型'}).click();await page.getByRole('option',{name:'单品',exact:true}).click();await button('下一步').click();await button('确认创建项目').click();await page.getByRole('region',{name:'当前项目信息'}).waitFor();
  const items=await(await context.request.get(f.url+'/platform/v2/planning-projects')).json();const pid=items.items.find(p=>p.name==='合成界面整改项目').id;
  fs.mkdirSync('/tmp/project-redesign',{recursive:true});
  for(const width of [1440,586,390])for(const dark of [false,true]){await page.setViewportSize({width,height:900});await page.evaluate(d=>document.documentElement.classList.toggle('dark',d),dark);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:`/tmp/project-redesign/overview-${width}-${dark?'dark':'light'}.png`})}
  await page.setViewportSize({width:586,height:900});await button('进入维度').nth(2).click();await button('工作模式').click();await page.locator('iframe').waitFor();
  await page.locator('.workspace-records summary').click();await button('维护记录').click();await button('新增记录').click();await page.getByRole('textbox',{name:'名称',exact:true}).fill('合成资质');await page.getByRole('textbox',{name:'有效期',exact:true}).fill('待核实');await button('更新工作区').click();
  await button('返回项目').click();const leave=page.getByRole('dialog',{name:'保留当前修改'});await leave.waitFor();await button('继续编辑').click();await leave.waitFor({state:'hidden'});assert.ok(page.url().endsWith('/DIM-03'));
  await button('返回项目').click();await leave.waitFor();await button('保存草稿并离开').click();await page.getByRole('region',{name:'当前项目信息'}).waitFor();
  let project=await(await context.request.get(f.url+'/platform/v2/planning-projects/'+pid)).json();assert.equal(project.dimensions['DIM-03'].working.rows[0].name,'合成资质');assert.equal(project.dimensions['DIM-03'].holder,null);
  await button('进入维度').nth(2).click();await button('工作模式').click();await page.locator('.workspace-records summary').click();await button('维护记录').click();await page.getByRole('textbox',{name:'名称',exact:true}).fill('合成失败后保留');await button('更新工作区').click();await page.getByText('已自动暂存',{exact:true}).waitFor();
  let rejected=0;await page.route('**/planning-projects/'+pid+'/dimensions/DIM-03',async route=>{if(route.request().method()==='POST'&&route.request().postDataJSON().action==='draft'){rejected++;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'合成保存失败'})})}else await route.continue()});
  await button('返回项目').click();await leave.waitFor();await button('保存草稿并离开').click();await leave.getByRole('alert').waitFor();assert.equal(rejected,1);assert.ok(page.url().endsWith('/DIM-03'));await button('继续编辑').click();await page.unroute('**/planning-projects/'+pid+'/dimensions/DIM-03');await button('工作模式').click();
  await button('返回项目').click();await leave.waitFor();await button('保存草稿并离开').dblclick();await page.getByRole('region',{name:'当前项目信息'}).waitFor();
  await button('进入维度').first().click();assert.equal(await button('切换至此窗口').count(),0);await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:'/tmp/project-redesign/workspace-586.png'});await page.getByRole('combobox',{name:'切换企划维度'}).click();await page.getByRole('option',{name:'02 行业应用场景',exact:true}).click();await page.waitForURL(/DIM-02$/);assert.deepEqual(errors,[]);
  console.log('PASS: Stepper, overview cards, 1440/586/390 light/dark, concise toolbar, save-and-leave success/failure/cancel/repeated click and dimension switch');
 }catch(e){if(page){console.error((await page.locator('body').innerText()).slice(-2000));await page.screenshot({path:'/tmp/project-redesign-failure.png'})}throw e}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
