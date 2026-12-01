// Every dimension is populated through visible controls; no content POST is used to seed it.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
(async()=>{
 const fixture=JSON.parse(fs.readFileSync(process.argv[2]));
 const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 let page;
 const action=async(scope,name)=>{await scope.getByRole('button',{name:['保存草稿','保存并应用'].includes(name)?'保存 ▾':'工作区更多操作',exact:true}).click();await scope.getByRole('menuitem',{name,exact:true}).click()};
 try{
  const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
  await context.request.post(fixture.url+'/platform/login',{headers:{Origin:fixture.url},data:fixture.admin});
  page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(fixture.url);await page.getByRole('button',{name:'企划项目',exact:true}).click();
  await page.getByRole('button',{name:'新建企划项目',exact:true}).click();
  const name='合成逐维界面-'+Date.now();await page.getByLabel('产品名称',{exact:true}).fill(name);await page.getByRole('button',{name:'下一步',exact:true}).click();
  await page.getByRole('combobox',{name:'产品类型',exact:true}).click();await page.getByRole('option',{name:'系统',exact:true}).click();await page.getByRole('button',{name:'下一步',exact:true}).click();await page.getByRole('button',{name:'确认创建项目',exact:true}).click();
  await page.getByRole('button',{name:'进入维度',exact:true}).first().waitFor();
  const projects=await(await context.request.get(fixture.url+'/platform/v2/planning-projects')).json(),pid=projects.items.find(p=>p.name===name).id;
  const image={name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/m8AAAAASUVORK5CYII=','base64')};
  const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
  let failedSchema=false;
  await page.route('**/versions/*/samples/dim03.json',async route=>{if(!failedSchema){failedSchema=true;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'合成条目结构读取失败'})})}else await route.continue()});
  async function fill(scope){
   const fields=scope.getByRole('textbox');for(let i=0;i<await fields.count();i++)await fields.nth(i).fill('合成内容'+i);
   const numbers=scope.locator('input[type=number]');for(let i=0;i<await numbers.count();i++)await numbers.nth(i).fill('1');
   const files=scope.locator('input[type=file]');for(let i=0;i<await files.count();i++)await files.nth(i).setInputFiles(image);
  }
  async function maintain(title,actions){if(!await button(page,'维护'+title).isVisible())await page.locator('.workspace-records summary').click();await button(page,'维护'+title).click();const dialog=page.getByRole('dialog',{name:'维护'+title,exact:true});if(actions)await actions(dialog);await fill(dialog);await button(dialog,'更新工作区').click();}
  for(let n=1;n<=12;n++){
   console.log('editing DIM-'+String(n).padStart(2,'0'));
   await button(page,'进入维度').nth(n-1).click();await button(page,'工作模式').click();await page.locator('iframe').waitFor();await page.getByText('正在加载示例…',{exact:true}).waitFor({state:'hidden'});
   if(n===3){await button(page,'重试读取条目结构').waitFor();await button(page,'重试读取条目结构').click()}
   if(n===1){await maintain('产品形态分类');await maintain('产品分类',async d=>{await button(d,'新增产品分类').click();await button(d,'新增产品').click()})}
   if(n===2){await maintain('章节启用',async d=>{await d.getByRole('combobox',{name:'大场景章节',exact:true}).click();await page.getByRole('option',{name:'否',exact:true}).click()});await maintain('细分场景',async d=>{await button(d,'新增细分场景').click();for(const label of ['功能项','需求','痛点','设计目标'])await button(d,'新增'+label).click()})}
   if([3,4,6,7].includes(n))await maintain('记录',async d=>{await button(d,'新增记录').click()});
   if(n===5){await maintain('范围');await maintain('功能模块',async d=>{await button(d,'新增功能模块').click();await button(d,'新增功能项').click()})}
   if(n===8){await maintain('单台材料成本');await maintain('材料BOM',async d=>{await button(d,'新增材料BOM').click()})}
   if(n===9)await maintain('参数主题',async d=>{await button(d,'新增参数主题').click();await button(d,'新增甲').click()});
   if(n===10){await maintain('参数主题',async d=>{await button(d,'新增参数主题').click()});await maintain('原始参数',async d=>{await button(d,'新增原始参数').click();await d.getByRole('combobox',{name:'关联主题',exact:true}).click();await page.getByRole('option').last().click();await d.getByRole('combobox',{name:'品牌',exact:true}).click();await page.getByRole('option',{name:'A',exact:true}).click()})}
   if(n===11)await maintain('产品',async d=>{await button(d,'新增产品').click()});
   if(n===12){const frame=await page.locator('iframe').contentFrame();for(let i=0;i<18;i++){await frame.locator(`[data-metric="${i}"]`).click();if(i===15){const input=frame.locator('textarea').filter({visible:true});await input.fill('合成运维说明');await input.press('Control+Enter')}else await frame.locator('[data-status=yes]').click()}}
   await action(page,'保存草稿');await page.getByText('草稿已保存',{exact:true}).waitFor();
   await action(page,'保存并应用');await page.getByText('已保存并应用',{exact:true}).waitFor();
   const p=await(await context.request.get(fixture.url+'/platform/v2/planning-projects/'+pid)).json();assert.ok(p.dimensions['DIM-'+String(n).padStart(2,'0')].applied,'UI must apply '+n);
   await action(page,'结束编辑并交接');await button(page,'返回项目').click();
  }
  await button(page,'企划报告').click();assert.ok((await page.getByRole('article',{name:'企划报告'}).innerText()).includes('合成运维说明'));assert.deepEqual(errors,[]);
  console.log('PASS: all 12 dimensions populated from blank via UI, draft, apply, readback and report');
 }catch(e){if(page){console.error((await page.locator('body').innerText()).slice(-2200));await page.screenshot({path:'/tmp/project-editors-failure.png'})}throw e}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
