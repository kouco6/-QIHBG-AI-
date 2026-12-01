const fs=require('node:fs'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
(async()=>{
 const fixture=JSON.parse(fs.readFileSync(process.argv[2]));
 const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});let page;
 const action=async(scope,name)=>{await scope.getByRole('button',{name:['保存草稿','保存并应用'].includes(name)?'保存 ▾':'工作区更多操作',exact:true}).click();await scope.getByRole('menuitem',{name,exact:true}).click()};
 try{
  const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
  await context.request.post(fixture.url+'/platform/login',{headers:{Origin:fixture.url},data:fixture.admin});
  const api='/platform/v2/planning-projects';const items=await(await context.request.get(fixture.url+api)).json();const project=items.items.find(p=>p.name.startsWith('合成逐维界面-'));assert.ok(project,'run projects-editors first');
  const get=async()=>await(await context.request.get(fixture.url+api+'/'+project.id)).json();
  page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(fixture.url+'/#planning/projects/'+project.id+'/DIM-03');const button=name=>page.getByRole('button',{name,exact:true});
  await button('工作模式').click();
  if(!await button('维护记录').isVisible())await page.locator('.workspace-records summary').click();await button('维护记录').click();await page.getByRole('textbox',{name:'名称',exact:true}).first().fill('合成恢复前工作稿');await button('更新工作区').click();await action(page,'保存草稿');await page.getByText('草稿已保存',{exact:true}).waitFor();
  await action(page,'版本管理');await button('恢复到工作区').last().click();await page.getByText('已自动暂存',{exact:true}).waitFor();
  assert.notEqual((await get()).dimensions['DIM-03'].working.rows[0].name,'合成恢复前工作稿');
  await action(page,'撤销本次恢复');await page.getByText('已自动暂存',{exact:true}).waitFor();assert.equal((await get()).dimensions['DIM-03'].working.rows[0].name,'合成恢复前工作稿');
  await action(page,'保存草稿');await action(page,'结束编辑并交接');await button('返回项目').click();
  await button('项目管理').click();await page.getByRole('menuitem',{name:'归档项目',exact:true}).click();await button('确认').click();await page.getByRole('region',{name:'当前项目信息'}).waitFor();assert.equal((await get()).archived,1);
  await button('进入维度').nth(2).click();assert.equal(await button('工作模式').count(),0);await button('返回项目').click();
  await button('项目管理').click();await page.getByRole('menuitem',{name:'恢复项目',exact:true}).click();await button('确认').click();await page.getByRole('region',{name:'当前项目信息'}).waitFor();assert.equal((await get()).archived,0);
  // Simulate a compatible platform template release; import and activation remain separate API operations.
  const template='/platform/v2/planning-templates';let cat=await(await context.request.get(fixture.url+template)).json();
  const pkg=await(await context.request.get(fixture.url+template+'/versions/'+cat.active+'/package.zip')).body();
  fs.writeFileSync('/tmp/project-lifecycle-template.zip',pkg);
  const {execFileSync}=require('node:child_process');execFileSync('python3.12',['-c',"import zipfile,io,json; p='/tmp/project-lifecycle-template.zip'; z=zipfile.ZipFile(p); f={n:z.read(n) for n in z.namelist()}; m=json.loads(f['manifest.json']); m['version']='lifecycle-compatible'; f['manifest.json']=json.dumps(m).encode(); z.close(); z=zipfile.ZipFile(p,'w',zipfile.ZIP_DEFLATED); [z.writestr(n,v) for n,v in f.items()]; z.close()"]);
  const imported=await(await context.request.post(fixture.url+template+'/import',{headers:{Origin:fixture.url,'Content-Type':'application/zip'},data:fs.readFileSync('/tmp/project-lifecycle-template.zip')})).json();
  await context.request.post(fixture.url+template+'/apply',{headers:{Origin:fixture.url},data:{id:imported.id,revision:cat.revision}});
  await page.reload();await page.getByRole('region',{name:'当前项目信息'}).waitFor();await button('项目管理').click();await page.getByRole('menuitem',{name:'查看新版模版并升级',exact:true}).click();await button('确认').click();
  await page.getByRole('dialog').waitFor({state:'hidden'});assert.equal((await get()).template,imported.id);
  await button('项目管理').click();await page.getByRole('menuitem',{name:'归档项目',exact:true}).click();await button('确认').click();await button('项目管理').click();await page.getByRole('menuitem',{name:'永久删除',exact:true}).click();await page.getByRole('textbox',{name:'输入确认删除',exact:true}).fill('确认删除');await button('确认').click();
  await button('新建企划项目').waitFor();assert.equal((await context.request.get(fixture.url+api+'/'+project.id)).status(),404);assert.deepEqual(errors,[]);
  console.log('PASS: UI historical restore/undo, archive read-only, restore, compatible template upgrade and permanent deletion');
 }catch(e){if(page){console.error((await page.locator('body').innerText()).slice(-1800));await page.screenshot({path:'/tmp/project-lifecycle-failure.png'})}throw e}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
