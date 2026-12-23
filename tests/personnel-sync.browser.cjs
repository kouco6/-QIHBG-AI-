/* Deliberately held responses and temporary fixture stores; no real DingTalk or personnel writes. */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {spawn}=require('node:child_process'),{once}=require('node:events'),{createInterface}=require('node:readline')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}}
;(async()=>{
 const out=path.resolve(__dirname,'../artifacts/stitch-tmp/dingtalk-sync-20261223/validation');fs.mkdirSync(out,{recursive:true})
 const fixture=spawn('python3.12',['-B',path.join(__dirname,'personnel_fixture.py')],{env:{...process.env,PERSONNEL_REVIEW:'1',PERSONNEL_SYNC_DELAY:'1.5'},stdio:['ignore','pipe','inherit']})
 const syncGate=deferred(),readGate=deferred(),readArrived=deferred(),sessionGate=deferred(),sessionArrived=deferred();let browser
 try{
  const lines=createInterface({input:fixture.stdout});const [line]=await Promise.race([once(lines,'line'),once(fixture,'exit').then(([code])=>{throw Error('fixture exited '+code)})]);const source=JSON.parse(line);assert.ok(source.data.includes('v2-personnel-browser-'))
  browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'})
  const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'no-preference'})
  assert.ok((await context.request.post(source.url+'/platform/login',{headers:{Origin:source.url},data:source.admin})).ok())
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('https://avatar.invalid/**',r=>r.abort())
  let mode='held',readMode='normal',writes=0
  await page.route('**/platform/accounts/directory/sync-jobs',async route=>{
   writes++
   if(mode==='held')await syncGate.promise
   if(mode==='fail')return route.fulfill({status:503,json:{message:'合成同步失败，已保留上次成功资料。'}})
   if(mode==='lost'){await route.fetch();return route.abort('failed')}
   await route.continue()
  })
  await page.route('**/platform/accounts',async route=>{
   if(route.request().method()!=='GET')return route.continue()
   if(readMode==='held'){readArrived.resolve();await readGate.promise}
   if(readMode==='fail'){readMode='normal';return route.fulfill({status:503,json:{message:'合成列表读取失败'}})}
   await route.continue()
  })
  await page.goto(source.url);await page.getByRole('button',{name:'人员管理',exact:true}).click()
  const table=page.getByRole('table',{name:'人员列表'});await table.getByText('林若晨',{exact:true}).waitFor()
  const panel=page.getByRole('region',{name:'钉钉同步状态'}),timer=panel.locator('[data-sync-elapsed]')
  const phase=async value=>{await page.waitForFunction(v=>document.querySelector('[aria-label="钉钉同步状态"]')?.getAttribute('data-phase')===v,value)}
  const start=performance.now();readMode='held';await page.getByRole('button',{name:'同步钉钉',exact:true}).click();await phase('syncing');const feedbackMs=performance.now()-start
  assert.equal(writes,1);assert.ok(await page.getByRole('button',{name:'同步中…',exact:true}).isDisabled());assert.equal(await panel.getByText('开始时间',{exact:true}).count(),1)
  assert.equal(await panel.getByRole('listitem').count(),5);await panel.getByText('核对授权',{exact:true}).waitFor()
  const ring=panel.locator('.status-mark__ring'),offset=await ring.getAttribute('stroke-dashoffset')
  await page.waitForFunction(value=>document.querySelector('[aria-label="钉钉同步状态"] .status-mark__ring')?.getAttribute('stroke-dashoffset')!==value,offset)
  await page.waitForFunction(()=>document.querySelector('[data-sync-elapsed]')?.textContent!=='00:00')
  for(const dark of [false,true]){await page.evaluate(d=>document.documentElement.classList.toggle('dark',d),dark);for(const width of [1440,1024,390]){await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:out+`/running-${width}-${dark?'dark':'light'}.png`,animations:'disabled'})}}
  await page.setViewportSize({width:1440,height:900});await page.evaluate(()=>document.documentElement.classList.remove('dark'))
  mode='normal';syncGate.resolve()
  await panel.getByText('已读取 4 个部门 · 4 人').waitFor()
  await panel.locator('[aria-current="step"]').filter({hasText:'读取成员'}).waitFor()
  await page.screenshot({path:out+'/members-light.png',animations:'disabled'})
  await readArrived.promise;await phase('refreshing');assert.ok(await page.getByRole('button',{name:'刷新列表中…',exact:true}).isDisabled());assert.equal(await panel.getByText('完成时间',{exact:true}).count(),0)
  await page.screenshot({path:out+'/refreshing-light.png',animations:'disabled'});readMode='normal';readGate.resolve();await phase('complete')
  assert.equal(writes,1);assert.equal(await panel.locator('[data-slot="loading-indicator"][data-status="done"]').count(),1);await panel.getByLabel('同步统计').waitFor()
  const frozen=await timer.innerText();await page.waitForTimeout(1100);assert.equal(await timer.innerText(),frozen);assert.equal(await panel.getByText('完成时间',{exact:true}).count(),1)
  await page.screenshot({path:out+'/complete-light.png',animations:'disabled'});await page.evaluate(()=>document.documentElement.classList.add('dark'));await page.screenshot({path:out+'/complete-dark.png',animations:'disabled'})
  mode='fail';await page.getByRole('button',{name:'同步钉钉',exact:true}).click();await phase('failed');await panel.getByRole('alert').filter({hasText:'合成同步失败'}).waitFor();assert.ok((await table.innerText()).includes('林若晨'))
  await page.screenshot({path:out+'/failed-dark.png',animations:'disabled'});mode='normal';await panel.getByRole('button',{name:'重新同步',exact:true}).click();await phase('complete');assert.equal(writes,3)
  readMode='fail';await page.getByRole('button',{name:'同步钉钉',exact:true}).click();await phase('refresh-failed');assert.equal(writes,4);await panel.getByText('同步已完成，页面刷新未完成',{exact:true}).waitFor()
  const originalStart=await panel.locator('dd').first().innerText();await page.screenshot({path:out+'/refresh-failed-dark.png',animations:'disabled'})
  await panel.getByRole('button',{name:'重试刷新列表',exact:true}).click();await phase('complete');assert.equal(writes,4,'refresh retry must never issue another sync POST');assert.equal(await panel.locator('dd').first().innerText(),originalStart)
  mode='lost';await page.getByRole('button',{name:'同步钉钉',exact:true}).click();await phase('unknown');assert.equal(writes,5);await panel.getByText('未能确认同步结果',{exact:true}).waitFor();assert.equal(await panel.getByLabel('同步统计').count(),0)
  await panel.getByRole('button',{name:'刷新当前资料',exact:true}).click();await table.getByText('林若晨',{exact:true}).waitFor();assert.equal(writes,5)
  await panel.getByRole('button',{name:'查询同步结果',exact:true}).click();await phase('complete');assert.equal(writes,5)
  mode='normal'
  const posted=page.waitForResponse(r=>r.url().endsWith('/sync-jobs')&&r.status()===202)
  await page.getByRole('button',{name:'同步钉钉',exact:true}).click();await posted
  await page.getByRole('button',{name:'数据总览',exact:true}).click();await panel.waitFor({state:'hidden'})
  await page.getByRole('button',{name:'人员管理',exact:true}).click();await phase('syncing');await phase('complete');assert.equal(writes,6)
  await page.getByRole('button',{name:'同步钉钉',exact:true}).click();await phase('review')
  await panel.getByRole('alert').filter({hasText:'成员 4 → 2'}).waitFor()
  await page.getByRole('button',{name:'数据总览',exact:true}).click();await panel.waitFor({state:'hidden'})
  await page.getByRole('button',{name:'人员管理',exact:true}).click();await phase('review')
  await panel.getByText(/^上次成功同步 /).waitFor()
  await page.screenshot({path:out+'/review-dark.png',animations:'disabled'})
  await panel.getByRole('button',{name:'确认范围并重新同步',exact:true}).click();await phase('complete');assert.equal(writes,8)
  await panel.getByLabel('同步统计').getByText('成员 2',{exact:true}).waitFor()
  await panel.getByRole('button',{name:'关闭同步结果',exact:true}).click();await panel.waitFor({state:'hidden'});assert.deepEqual(errors,[])
  await page.route('**/platform/session',async route=>{
   const response=await route.fetch()
   assert.equal(response.status(),200)
   sessionArrived.resolve();await sessionGate.promise;await route.fulfill({response})
  },{times:1})
  await page.getByRole('button',{name:'同步钉钉',exact:true}).click();await phase('refreshing');await sessionArrived.promise
  await page.getByRole('button',{name:'打开用户菜单'}).click();await page.getByRole('menuitem',{name:'退出',exact:true}).click()
  const login=page.getByRole('button',{name:'登录',exact:true});await login.waitFor()
  await page.evaluate(()=>{
   window.staleAdmin=false
   new MutationObserver(()=>{if(document.querySelector('.personnel-page'))window.staleAdmin=true}).observe(document.body,{childList:true,subtree:true})
  })
  const delivered=page.waitForResponse(r=>r.url().endsWith('/platform/session')&&r.status()===200)
  sessionGate.resolve();await (await delivered).finished();await page.waitForTimeout(350)
  assert.ok(await login.isVisible(),'delayed session response must not restore signed out admin')
  assert.equal(await page.evaluate(()=>window.staleAdmin),false)
  assert.equal(await page.getByRole('button',{name:'人员管理',exact:true}).count(),0)
  assert.equal((await context.request.get(source.url+'/platform/session')).status(),401)
  assert.deepEqual(errors,[])
  fs.writeFileSync(out+'/validation.json',JSON.stringify({passed:true,temporaryOnly:true,feedbackMs,writes,errors,checks:['immediate feedback before response','real ring animation','elapsed clock advances then freezes','start/end timestamps','sync then real list refresh stages','summary and done animation','failure retains rows and retries','refresh retry reads only','lost response is unknown and never auto resubmitted','resume across navigation','lost response recovered by GET','shrink requires confirmation','review restores latest sync time','no stale login after logout','dismiss result','1440/1024/390 light and dark without overflow']},null,2));console.log(JSON.stringify({passed:true,feedbackMs,writes,errors}))
 }finally{syncGate.resolve();readGate.resolve();sessionGate.resolve();if(browser)await browser.close();fixture.kill('SIGTERM');await once(fixture,'exit')}
})().catch(e=>{console.error(e);process.exit(1)})
