const fs=require('node:fs'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
(async()=>{
 const fixture=JSON.parse(fs.readFileSync(process.argv[2]));
 let diagnostic;
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 const action=async(scope,name)=>{await scope.getByRole('button',{name:['保存草稿','保存并应用'].includes(name)?'保存 ▾':'工作区更多操作',exact:true}).click();await scope.getByRole('menuitem',{name,exact:true}).click()};
 try{
  const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
  await context.request.post(fixture.url+'/platform/login',{headers:{Origin:fixture.url},data:fixture.admin});
  const page=await context.newPage(),errors=[];diagnostic=page;page.on('pageerror',e=>errors.push(e.message));
  await page.goto(fixture.url);await page.getByRole('button',{name:'企划项目',exact:true}).click();
  await page.getByRole('button',{name:'新建企划项目',exact:true}).click();
  const createdName='合成企划项目-'+Date.now();await page.getByLabel('产品名称',{exact:true}).fill(createdName);await page.getByRole('button',{name:'下一步',exact:true}).click();
  await page.getByRole('combobox',{name:'产品类型',exact:true}).click();await page.getByRole('option',{name:'单品',exact:true}).click();
  await page.getByRole('button',{name:'下一步',exact:true}).click();await page.getByRole('button',{name:'确认创建项目',exact:true}).click();
  await page.getByRole('button',{name:'进入维度',exact:true}).first().waitFor();
  const list=await(await context.request.get(fixture.url+'/platform/v2/planning-projects')).json();const created=list.items.find(p=>p.name===createdName);assert.ok(created);const pid=created.id;
  for(let i=0;i<12;i++){
   await page.getByRole('button',{name:'进入维度',exact:true}).nth(i).click();
   await page.getByRole('button',{name:'工作模式',exact:true}).click();
   await page.locator('iframe').waitFor();await page.getByText('正在加载示例…',{exact:true}).waitFor({state:'hidden'});await page.waitForTimeout(150);
   const frame=await page.locator('iframe').contentFrame();assert.ok((await frame.locator('body').innerText()).length>10);
   await action(page,'保存草稿');await page.getByText('草稿已保存',{exact:true}).waitFor();
   await action(page,'结束编辑并交接');await page.getByRole('button',{name:'工作模式',exact:true}).waitFor();
   await page.getByRole('button',{name:'返回项目',exact:true}).click();await page.getByRole('button',{name:'进入维度',exact:true}).first().waitFor();
  }
  await page.getByRole('button',{name:'进入维度',exact:true}).nth(2).click();await page.getByRole('button',{name:'工作模式',exact:true}).click();
  if(!await page.getByRole('button',{name:'维护记录',exact:true}).isVisible())await page.locator('.workspace-records summary').click();await page.getByRole('button',{name:'维护记录',exact:true}).click();await page.getByRole('button',{name:'新增记录',exact:true}).click();
  for(const name of ['名称','有效期'])await page.getByRole('textbox',{name,exact:true}).fill('合成待核实');
  await page.getByRole('button',{name:'更新工作区',exact:true}).click();await action(page,'保存并应用');await page.getByText('已保存并应用',{exact:true}).waitFor();
  await action(page,'结束编辑并交接');await page.getByRole('button',{name:'返回项目',exact:true}).click();await page.getByRole('button',{name:'企划报告',exact:true}).click();await page.getByRole('article',{name:'企划报告'}).waitFor();
  assert.ok((await page.getByRole('article',{name:'企划报告'}).innerText()).includes('合成待核实'));
  // Same dimension permits only one writer; switching saves a draft and fences the old window.
  await page.getByRole('button',{name:'返回项目概览',exact:true}).click();
  await page.getByRole('button',{name:'进入维度',exact:true}).nth(2).click();await page.getByRole('button',{name:'工作模式',exact:true}).click();
  const second=await context.newPage();await second.goto(fixture.url+'/#planning/projects/'+pid+'/DIM-03');
  await second.getByRole('button',{name:'工作模式',exact:true}).click();await second.getByRole('alert').filter({hasText:'另一窗口'}).waitFor();
  assert.equal(await second.locator('iframe').count(),1);
  await action(second,'切换至此窗口');await second.getByRole('button',{name:'保存 ▾',exact:true}).waitFor();
  await page.getByText('已保存草稿，编辑已切换至另一窗口。',{exact:true}).waitFor();
  await action(second,'结束编辑并交接');await second.close();
  if(process.argv[3]){
   const synthetic=JSON.parse(fs.readFileSync(process.argv[3]));
   for(const [dim,content] of Object.entries(synthetic)){
    const base=fixture.url+'/platform/v2/planning-projects/'+pid+'/dimensions/'+dim,window='synthetic-browser-fixture';
    const lease=await(await context.request.post(base+'/lease',{headers:{Origin:fixture.url},data:{action:'acquire',window}})).json();
    const response=await context.request.post(base,{headers:{Origin:fixture.url},data:{action:'apply',key:'synthetic-apply-'+dim,window,token:lease.token,revision:lease.revision,content}});
    assert.equal(response.status(),200,dim+': '+await response.text());const saved=await response.json();
    await context.request.post(base+'/lease',{headers:{Origin:fixture.url},data:{action:'release',window,token:lease.token,revision:saved.revision}});
   }
   await page.goto(fixture.url+'/#planning/projects/'+pid);
   await page.getByRole('button',{name:'进入维度',exact:true}).first().waitFor();
   for(let i=0;i<12;i++){
    await page.getByRole('button',{name:'进入维度',exact:true}).nth(i).click();await page.locator('iframe').waitFor();
    await page.getByText('正在加载示例…',{exact:true}).waitFor({state:'hidden'});await page.waitForTimeout(150);
    await page.getByRole('button',{name:'返回项目',exact:true}).click();
   }
  }
  if(await page.getByRole('button',{name:'返回项目',exact:true}).isVisible())await page.getByRole('button',{name:'返回项目',exact:true}).click();
  await page.getByRole('button',{name:'企划报告',exact:true}).click();
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'导出单文件HTML',exact:true}).click()]);
  await download.saveAs('/tmp/projects-offline-report.html');const exported=fs.readFileSync('/tmp/projects-offline-report.html','utf8');assert.ok(exported.includes('<style>'));assert.ok(exported.includes('合成'));
  if(process.argv[3])assert.ok(exported.includes('data:image/png;base64,'));
  const offline=await browser.newContext({offline:true});const op=await offline.newPage();await op.goto('file:///tmp/projects-offline-report.html');assert.equal(await op.locator('article section').count(),12);await offline.close();
  // Force one genuine HTTP conflict response: autosave must stop, retain a local copy, and recover explicitly.
  await page.goto(fixture.url+'/#planning/projects/'+pid+'/DIM-03');await page.reload();
  await page.getByRole('button',{name:'工作模式',exact:true}).click();
  let rejected=0;const pattern='**/platform/v2/planning-projects/'+pid+'/dimensions/DIM-03';
  await page.route(pattern,async route=>{if(route.request().method()==='POST'){rejected++;await route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:'合成冲突：请核对最新版'})})}else await route.continue()});
  if(!await page.getByRole('button',{name:'维护记录',exact:true}).isVisible())await page.locator('.workspace-records summary').click();await page.getByRole('button',{name:'维护记录',exact:true}).click();await page.getByRole('textbox',{name:'名称',exact:true}).first().fill('合成冲突保留内容');await page.getByRole('button',{name:'更新工作区',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'合成冲突'}).waitFor();await page.waitForTimeout(3200);assert.equal(rejected,1,'conflict must not cause a retry loop');
  await page.unroute(pattern);await page.getByRole('button',{name:'工作模式',exact:true}).click();
  await page.getByRole('dialog',{name:'发现本机恢复副本',exact:true}).waitFor();await page.getByRole('button',{name:'恢复到工作区',exact:true}).click();
  await action(page,'保存草稿');await page.getByText('草稿已保存',{exact:true}).waitFor();await action(page,'结束编辑并交接');
  if(await page.getByRole('button',{name:'返回项目',exact:true}).isVisible())await page.getByRole('button',{name:'返回项目',exact:true}).click();
  await page.getByRole('button',{name:'企划报告',exact:true}).click();
  fs.mkdirSync('/tmp/projects-acceptance',{recursive:true});await page.screenshot({path:'/tmp/projects-acceptance/report.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});await page.evaluate(()=>{scrollTo(0,0);return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'mobile report must not overflow the page');await page.screenshot({path:'/tmp/projects-acceptance/report-mobile.png'});
  const member=await browser.newContext();await member.request.post(fixture.url+'/platform/login',{headers:{Origin:fixture.url},data:fixture.planner});
  assert.equal((await member.request.get(fixture.url+'/platform/v2/planning-projects/'+pid)).status(),404);
  const privateProject=await(await member.request.post(fixture.url+'/platform/v2/planning-projects',{headers:{Origin:fixture.url},data:{name:'合成普通用户私有项目',type:'single'}})).json();
  assert.equal((await context.request.get(fixture.url+'/platform/v2/planning-projects/'+privateProject.id)).status(),404,'administrator must not bypass project ownership');
  assert.deepEqual(errors,[]);console.log('PASS: creation, 12 blank workspaces, drafts, apply, explicit two-window handoff, structured report/export, owner isolation');
  await member.close();await context.close();
 }catch(e){if(diagnostic){console.error('DIAGNOSTIC', (await diagnostic.locator('body').innerText()).slice(0,2500));await diagnostic.screenshot({path:'/tmp/projects-failure.png',fullPage:true})}throw e}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
