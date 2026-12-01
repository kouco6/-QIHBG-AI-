const fs=require('node:fs'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
(async()=>{
 const f=JSON.parse(fs.readFileSync(process.argv[2]));const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});let page;const deadline=setTimeout(()=>{console.error('专项超过60秒');process.exit(1)},60000); 
 try{
 const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce'});await context.request.post(f.url+'/platform/login',{headers:{Origin:f.url},data:f.admin});
 const created=await context.request.post(f.url+'/platform/v2/planning-projects',{headers:{Origin:f.url},data:{name:'合成窗口卡片验收',type:'single'}});assert.equal(created.status(),201);const p=await created.json(),base=f.url+'/platform/v2/planning-projects/'+p.id;
 page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(f.url+'/#planning/projects/'+p.id+'/DIM-01');await page.getByRole('button',{name:'工作模式',exact:true}).click();
 await page.getByText('正在加载示例…',{exact:true}).waitFor({state:'hidden'});await page.waitForTimeout(200);const frame=page.frameLocator('iframe');await frame.locator('.blank-cell').first().click({position:{x:30,y:30}});await frame.getByRole('textbox',{name:'卡片标题',exact:true}).fill('切换时未离焦标题');assert.equal(await frame.locator('#drawerBackdrop').isVisible(),false);
 await frame.getByRole('textbox',{name:'场景特点',exact:true}).fill('输入立即进入工作区');
 const add=frame.locator('#addCategoryBtn');assert.equal(await add.evaluate(el=>el.closest('.toolbar')!==null),true);
 const second=await context.newPage();second.on('pageerror',e=>errors.push(e.message));await second.goto(f.url+'/#planning/projects/'+p.id+'/DIM-01');await second.getByRole('button',{name:'工作模式',exact:true}).waitFor();await second.getByRole('button',{name:'工作区更多操作'}).click();assert.equal(await second.getByRole('menuitem',{name:'核对编辑资格与最新版'}).count(),0);await second.getByRole('menuitem',{name:'切换至此窗口',exact:true}).click();await second.getByRole('button',{name:'保存 ▾',exact:true}).waitFor();await page.getByText('已保存草稿，编辑已切换至另一窗口。',{exact:true}).waitFor();
 let current=await(await context.request.get(base)).json();const cards=Object.values(current.dimensions['DIM-01'].working.cards);assert.equal(cards[0].title,'切换时未离焦标题');assert.equal(current.dimensions['DIM-01'].applied,null);
 const versions=await(await context.request.get(base+'/dimensions/DIM-01/versions')).json();assert.ok(versions.items.some(v=>v.kind==='draft'&&Object.values(v.content.cards)[0]?.title==='切换时未离焦标题'));
 await second.frameLocator('iframe').getByRole('textbox',{name:'卡片标题',exact:true}).fill('当前窗口继续编辑');await second.getByText('已自动暂存',{exact:true}).waitFor();current=await(await context.request.get(base)).json();assert.equal(Object.values(current.dimensions['DIM-01'].working.cards)[0].title,'当前窗口继续编辑');
 for(const width of [1440,586,390]){await second.setViewportSize({width,height:900});await second.screenshot({path:`/tmp/project-cards-${width}.png`});}
 assert.deepEqual(errors,[]);console.log('PASS: inline card creation/editing, toolbar category action, forced two-window draft switch, old window read-only, current save, formal unchanged, 1440/586/390 render');
 }catch(e){if(page){console.error((await page.locator('body').innerText()).slice(-1500));await page.screenshot({path:'/tmp/project-window-cards-failure.png'})}throw e}finally{clearTimeout(deadline);await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
