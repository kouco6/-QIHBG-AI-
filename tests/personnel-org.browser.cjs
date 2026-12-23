/* Synthetic identities, isolated stores, mocked images. No production writes or real OAuth. */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {spawn}=require('node:child_process'),{once}=require('node:events'),{createInterface}=require('node:readline')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
;(async()=>{
 const fixture=spawn('python3.12',['-B',path.join(__dirname,'personnel_fixture.py')],{stdio:['ignore','pipe','inherit']});let browser
 const output=path.resolve(__dirname,'../artifacts/stitch-tmp/personnel-lifecycle-ui-20261211/implementation');fs.mkdirSync(output,{recursive:true})
 try{
  const lines=createInterface({input:fixture.stdout});const [line]=await Promise.race([once(lines,'line'),once(fixture,'exit').then(([code])=>{throw Error('fixture exited '+code)})]);const source=JSON.parse(line);assert.ok(source.data.includes('v2-personnel-browser-'))
  browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});const context=await browser.newContext({viewport:{width:1440,height:900}})
  assert.ok((await context.request.post(source.url+'/platform/login',{headers:{Origin:source.url},data:source.admin})).ok())
  const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message))
  await page.route('https://avatar.invalid/**',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#cadcf7"/><circle cx="32" cy="24" r="12" fill="#526e9a"/></svg>'}))
  await page.goto(source.url);await page.getByRole('button',{name:'人员管理',exact:true}).click()
  const table=page.getByRole('table',{name:'人员列表'}),sheet=page.locator('.personnel-profile-sheet')
  const accounts=async()=>(await(await context.request.get(source.url+'/platform/accounts')).json()).items
  const menu=async(name,action)=>{await page.getByRole('button',{name:'操作 '+name,exact:true}).click();await page.getByRole('menuitem',{name:action,exact:true}).click()}
  const view=async(name)=>{await page.getByRole('navigation',{name:'人员状态视图'}).getByRole('button',{name:new RegExp('^'+name)}).click()}
  const finish=async(confirm,reason)=>{const dialog=page.locator('.personnel-operation-dialog');await dialog.waitFor();if(reason)await dialog.getByRole('textbox',{name:'操作原因'}).fill(reason);if(confirm.includes('启用'))await dialog.getByRole('checkbox',{name:'确认已核对登录方式和权限'}).check();await dialog.getByRole('button',{name:confirm,exact:true}).click();await dialog.getByRole('heading',{name:'处理结果',exact:true}).waitFor();await dialog.getByRole('button',{name:'关闭',exact:true}).click();await dialog.waitFor({state:'hidden'})}
  await table.getByText('林若晨',{exact:true}).waitFor();assert.equal(await table.locator('tbody tr').count(),6)
  await page.getByRole('button',{name:'产品组 2',exact:true}).click();assert.equal(await table.locator('tbody tr').count(),2)
  await page.getByRole('button',{name:'查看 陈思远 资料',exact:true}).click();await sheet.waitFor();assert.ok((await sheet.innerText()).includes('尚未开通'));await sheet.getByRole('button',{name:'关闭人员资料'}).click()
  await page.getByRole('button',{name:/^全部人员 6$/}).click()
  await menu('林若晨','编辑平台权限');await sheet.getByRole('checkbox',{name:'产品',exact:true}).check();await sheet.getByRole('button',{name:'关闭人员资料'}).click()
  const guard=page.getByRole('dialog',{name:'有未保存的修改'});await guard.getByRole('button',{name:'继续编辑',exact:true}).click();assert.ok(await sheet.getByRole('checkbox',{name:'产品',exact:true}).isChecked())
  await sheet.getByRole('button',{name:'资料与账号',exact:true}).click();await guard.getByRole('button',{name:'放弃修改',exact:true}).click();await guard.waitFor({state:'hidden'});assert.equal(await sheet.getByRole('button',{name:'编辑姓名',exact:true}).count(),0);assert.ok((await sheet.innerText()).includes('示例业务部 / 产品组'))
  await page.screenshot({path:output+'/profile-light.png',animations:'disabled'});await sheet.getByRole('button',{name:'编辑平台权限',exact:true}).click();await sheet.getByRole('checkbox',{name:'产品',exact:true}).check();await sheet.getByRole('button',{name:'保存权限',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.personnel-profile-footer')?.textContent.includes('钉钉资料只读'))
  assert.ok((await accounts()).find(p=>p.login==='lrc').tags.includes('产品'));await sheet.getByRole('button',{name:'关闭人员资料'}).click()
  await page.getByRole('button',{name:'操作 林若晨',exact:true}).click();assert.equal(await page.getByRole('menuitem',{name:'重置密码',exact:true}).count(),0);await page.keyboard.press('Escape')
  await menu('陈思远','禁止开通');await finish('确认禁止开通','隔离限制测试');await view('禁止开通');assert.ok((await table.innerText()).includes('陈思远'));await menu('陈思远','解除禁止开通');await finish('解除禁止并保持未开通');await view('当前人员')
  await menu('林若晨','办理离职');await page.locator('.personnel-operation-dialog').getByRole('textbox',{name:'操作原因'}).fill('隔离离职测试');await page.screenshot({path:output+'/leave-light.png'});await finish('确认离职并停用','隔离离职测试');await view('已离职');assert.ok((await table.innerText()).includes('林若晨'))
  await menu('林若晨','删除账号');await finish('确认删除账号','隔离删除测试');await view('已删除');await menu('林若晨','恢复账号');await page.locator('.personnel-operation-dialog').getByText('恢复后仍为已离职、停用，需办理返岗并核对权限后才能启用。',{exact:true}).waitFor();await finish('恢复账号并保持停用');await view('已离职');await menu('林若晨','办理返岗');await finish('确认返岗并保持停用');await view('当前人员')
  assert.equal((await accounts()).find(p=>p.login==='lrc').active,false);await menu('林若晨','启用账号');await finish('核对并启用账号');assert.equal((await accounts()).find(p=>p.login==='lrc').active,true)
  await table.getByRole('checkbox',{name:'选择记录 林若晨',exact:true}).check();await table.getByRole('checkbox',{name:'选择记录 隔离管理员',exact:true}).check()
  await page.getByRole('button',{name:'停用账号',exact:true}).click();await page.locator('.personnel-operation-dialog').getByText('不可处理：不能停用、离职或删除自己的账号。',{exact:true}).waitFor();await finish('确认停用账号');assert.ok((await accounts()).find(p=>p.login==='fixture-admin').active)
  // Simulate an accepted write whose response is lost. Query the same request, never resubmit success.
  await page.route('**/platform/accounts/operations',async route=>{await route.fetch();await route.abort('failed')})
  await menu('林若晨','启用账号');const unknown=page.locator('.personnel-operation-dialog');await unknown.getByRole('checkbox',{name:'确认已核对登录方式和权限'}).check();await unknown.getByRole('button',{name:'核对并启用账号',exact:true}).click();await unknown.getByRole('button',{name:'查询处理结果',exact:true}).click();await unknown.getByRole('heading',{name:'处理结果',exact:true}).waitFor();await unknown.getByRole('button',{name:'关闭',exact:true}).click();await page.unroute('**/platform/accounts/operations')
  await menu('本地测试账号','重置密码');const reset=page.getByRole('dialog',{name:'重置本地密码'});await reset.getByLabel('新密码',{exact:true}).fill('synthetic-reset-password');await reset.getByLabel('确认新密码',{exact:true}).fill('synthetic-reset-password');await reset.getByRole('button',{name:'确认重置密码',exact:true}).click();await reset.waitFor({state:'hidden'})
  // Hold the read after PATCH to catch editing with the pre-save revision.
  const control=name=>sheet.getByRole('button',{name,exact:true})
  await page.getByRole('button',{name:'查看 本地测试账号 资料',exact:true}).click()
  await control('编辑姓名').click()
  await sheet.getByLabel('姓名',{exact:true}).fill('已更新的本地账号')
  let releaseRefresh
  const refreshGate=new Promise(resolve=>{releaseRefresh=resolve})
  await page.route('**/platform/accounts',async route=>{await refreshGate;await route.continue()},{times:1})
  const controls=['编辑姓名','编辑平台权限','资料与账号','平台权限','操作记录','关闭人员资料','关闭']
  try{
   await Promise.all([page.waitForRequest('**/platform/accounts'),control('保存姓名').click()])
   await control('编辑平台权限').waitFor()
   for(const name of controls)assert.ok(await control(name).isDisabled(),name+' must be disabled while refreshing')
  }finally{releaseRefresh()}
  await sheet.getByRole('heading',{name:/已更新的本地账号/}).waitFor()
  await page.waitForFunction(()=>!document.querySelector('.personnel-profile-footer button')?.disabled)
  for(const name of controls)assert.ok(await control(name).isEnabled(),name+' must be enabled after refresh')
  await control('关闭人员资料').click()
  await sheet.waitFor({state:'hidden'})
  await page.getByRole('button',{name:'操作记录',exact:true}).click();await page.locator('.personnel-audit-sheet').getByText('合成', {exact:false}).count();await page.screenshot({path:output+'/events-light.png'});await page.keyboard.press('Escape')
  await page.getByRole('button',{name:'同步钉钉',exact:true}).click();await page.getByRole('status').filter({hasText:'同步完成'}).waitFor()
  await page.route('**/platform/accounts/directory/sync-jobs',r=>r.fulfill({status:503,json:{message:'合成同步失败，保留原资料'}}));await page.getByRole('button',{name:'同步钉钉',exact:true}).click();await page.getByRole('alert').filter({hasText:'合成同步失败'}).waitFor();assert.ok((await table.innerText()).includes('林若晨'));assert.ok((await page.locator('.personnel-page').innerText()).includes('未查到钉钉身份'))
  for(const dark of [false,true]){await page.evaluate(d=>document.documentElement.classList.toggle('dark',d),dark);for(const width of [1440,1024,390]){await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`overflow ${width}`);await page.screenshot({path:output+`/people-${width}-${dark?'dark':'light'}.png`,animations:'disabled'})}}
  await page.setViewportSize({width:1440,height:900});await page.getByRole('button',{name:'查看 林若晨 资料',exact:true}).click();await page.screenshot({path:output+'/profile-dark.png',animations:'disabled'});assert.deepEqual(errors,[])
  fs.writeFileSync(output+'/validation.json',JSON.stringify({temporaryOnly:true,errors,themes:['light','dark'],widths:[1440,1024,390],checks:['department tree','full source path','unregistered member','read-only DingTalk profile','permissions draft stay/discard/save','DingTalk no password reset','ban/unban','leave/delete/restore/return/enable','self protection and mixed batch result','unknown response queries same operation','local password reset','audit','sync failure retains data']},null,2));console.log('Personnel lifecycle browser checks passed')
 }finally{if(browser)await browser.close();fixture.kill('SIGTERM');await once(fixture,'exit')}
})().catch(e=>{console.error(e);process.exit(1)})
