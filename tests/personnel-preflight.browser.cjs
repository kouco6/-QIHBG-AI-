/* Slow/cancelled preflight races. Temporary identities and synthetic provider only. */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {spawn}=require('node:child_process'),{once}=require('node:events'),{createInterface}=require('node:readline')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
;(async()=>{
 const root=path.resolve(__dirname,'..'),out=path.join(root,'artifacts/stitch-tmp/personnel-preflight-20261212')
 const fixture=spawn('python3.12',['-B',path.join(__dirname,'personnel_fixture.py')],{stdio:['ignore','pipe','inherit']});let browser
 const jobs=[];let arrived
 const nextJob=()=>jobs.length?Promise.resolve(jobs.shift()):new Promise(resolve=>{arrived=resolve})
 try{
  const lines=createInterface({input:fixture.stdout});const [line]=await Promise.race([once(lines,'line'),once(fixture,'exit').then(([code])=>{throw Error('fixture exited '+code)})]);const source=JSON.parse(line);assert.ok(source.data.includes('v2-personnel-browser-'))
  browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'no-preference'})
  const headers={Origin:source.url};assert.ok((await context.request.post(source.url+'/platform/login',{headers,data:source.admin})).ok())
  const accounts=async()=>(await(await context.request.get(source.url+'/platform/accounts')).json()).items
  const before=await accounts();const targets=before.filter(p=>['lrc','zm'].includes(p.login));assert.equal(targets.length,2)
  const pre=await(await context.request.post(source.url+'/platform/accounts/operations/preflight',{headers,data:{request_id:crypto.randomUUID(),action:'delete',targets:targets.map(p=>({id:p.id,revision:p.revision}))}})).json()
  assert.ok((await context.request.post(source.url+'/platform/accounts/operations',{headers,data:{request_id:pre.request_id,reason:'隔离慢预检测试准备'}})).ok())
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('https://avatar.invalid/**',r=>r.abort())
  let writes=0;page.on('request',r=>{if(new URL(r.url()).pathname==='/platform/accounts/operations'&&r.method()==='POST')writes++})
  await page.route('**/platform/accounts/operations/preflight',async route=>{
   const body=route.request().postDataJSON();const response=await context.request.post(source.url+'/platform/accounts/operations/preflight',{headers,data:body});const data=await response.json()
   let release;const hold=new Promise(resolve=>{release=resolve});let done;const finished=new Promise(resolve=>{done=resolve});const job={body,data,status:response.status(),release,finished}
   if(arrived){const resolve=arrived;arrived=null;resolve(job)}else jobs.push(job)
   await hold;try{await route.fulfill({status:job.status,json:job.data})}catch{/* The user may have aborted the browser request. */}finally{done()}
  })
  await page.goto(source.url);await page.getByRole('button',{name:'人员管理',exact:true}).click();const nav=page.getByRole('navigation',{name:'人员状态视图'});await nav.getByRole('button',{name:/^已删除/}).click();const table=page.getByRole('table',{name:'人员列表'});await table.getByText('林若晨',{exact:true}).waitFor()
  const dialog=page.locator('.personnel-operation-dialog');const open=async name=>{await page.getByRole('button',{name:'操作 '+name,exact:true}).click();const start=performance.now();await page.getByRole('menuitem',{name:'恢复账号',exact:true}).click();await dialog.getByRole('heading',{name:'恢复账号',exact:true}).waitFor({timeout:1000});return performance.now()-start}
  const openMs=await open('林若晨');const first=await nextJob();assert.ok((await dialog.getByRole('status').innerText()).includes('正在核对账号状态'));assert.ok(await dialog.getByRole('button',{name:'正在预检…',exact:true}).isDisabled());assert.equal(writes,0)
  const ring=dialog.locator('.status-mark__ring').first();await ring.waitFor()
  const offset=await ring.getAttribute('stroke-dashoffset')
  await page.waitForFunction(value=>document.querySelector('.personnel-operation-dialog .status-mark__ring')?.getAttribute('stroke-dashoffset')!==value,offset)
  assert.equal(await dialog.locator('[data-slot=loading-indicator]').count(),2)
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.waitForFunction(()=>Number(document.querySelector('.personnel-operation-dialog .status-mark__ring')?.getAttribute('stroke-dashoffset'))===0)
  assert.equal(await ring.evaluate(el=>getComputedStyle(el).animationName),'none')
  await page.emulateMedia({reducedMotion:'no-preference'})
  fs.mkdirSync(out,{recursive:true});await page.screenshot({path:out+'/loading-light.png',animations:'disabled'});await page.evaluate(()=>document.documentElement.classList.add('dark'));await page.screenshot({path:out+'/loading-dark.png',animations:'disabled'})
  for(const width of [1024,390]){await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:out+`/loading-${width}-dark.png`,animations:'disabled'})}await page.setViewportSize({width:1440,height:900})
  await dialog.getByRole('button',{name:'取消',exact:true}).click();await dialog.waitFor({state:'hidden'});assert.equal(writes,0)
  await open('周沐');const second=await nextJob();first.release();await first.finished;assert.ok((await dialog.innerText()).includes('周沐'));assert.ok(!(await dialog.innerText()).includes('林若晨'));assert.ok(await dialog.getByRole('button',{name:'正在预检…',exact:true}).isDisabled())
  second.release();await second.finished;await dialog.getByRole('button',{name:'恢复账号并保持停用',exact:true}).waitFor();await dialog.getByRole('button',{name:'取消',exact:true}).click();await dialog.waitFor({state:'hidden'});assert.equal(writes,0)
  await open('林若晨');const failure=await nextJob();failure.status=503;failure.data={message:'合成预检失败'};failure.release();await failure.finished;await dialog.getByRole('alert').filter({hasText:'合成预检失败'}).waitFor();assert.ok(await dialog.getByRole('button',{name:'重试预检',exact:true}).isEnabled());assert.equal(writes,0)
  await dialog.getByRole('button',{name:'重试预检',exact:true}).click();const retried=await nextJob();assert.notEqual(retried.body.request_id,failure.body.request_id);retried.release();await retried.finished;await dialog.getByRole('button',{name:'恢复账号并保持停用',exact:true}).click();await dialog.getByRole('heading',{name:'处理结果',exact:true}).waitFor();assert.equal(writes,1)
  const after=await accounts();const lin=after.find(p=>p.login==='lrc'),zhou=after.find(p=>p.login==='zm');assert.equal(lin.id,targets.find(p=>p.login==='lrc').id);assert.equal(lin.active,false);assert.equal(lin.deleted_at,null);assert.ok(zhou.deleted_at);assert.deepEqual(errors,[])
  fs.writeFileSync(out+'/validation.json',JSON.stringify({passed:true,temporaryOnly:true,openMs,preflightHeldUntilAfterDialogOpened:true,confirmedWrites:writes,errors,checks:['immediate dialog before response','loading and disabled confirmation','cancel makes no state change','late response cannot replace new person','failure stays in dialog with retry','retry uses new request','only explicit confirmation restores original disabled account','light/dark and narrow screens','shared StatusMark ring animates while waiting','button uses compact animation','reduced-motion preference stops animation']},null,2));console.log(JSON.stringify({passed:true,openMs,writes,errors}))
 }finally{for(const j of jobs)j.release();if(browser)await browser.close();fixture.kill('SIGTERM');await once(fixture,'exit')}
})().catch(e=>{console.error(e);process.exit(1)})
