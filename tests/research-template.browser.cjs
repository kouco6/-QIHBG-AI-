// Disposable fixture only. Native instructions are editable document blocks, not a separate panel.
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const poll=async fn=>{for(let i=0;i<100;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100))}throw Error('Expected saved state did not appear')};
(async()=>{
 const f=JSON.parse(fs.readFileSync(process.argv[2])),shots=process.argv[3];assert.ok(f.data.includes('v2-independent-'));fs.mkdirSync(shots,{recursive:true});
 const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});let page;
 try{
 const c=await browser.newContext({viewport:{width:1600,height:1000},reducedMotion:'reduce'});assert.ok((await c.request.post(f.url+'/platform/login',{headers:{Origin:f.url},data:f.planner})).ok());
 const api='/platform/v2/research',reviews='/platform/v2/reviews';
 const get=async p=>{const r=await c.request.get(f.url+p);assert.ok(r.ok(),await r.text());return r.json()};
 const post=async(p,data)=>{const r=await c.request.post(f.url+p,{headers:{Origin:f.url},data});assert.ok(r.ok(),await r.text());return r.json()};
 const t=await post(reviews+'/tasks',{name:'原生正文合成验收-'+Date.now(),kind:'research',type:'single'}),pid=t.project;
 let p=await get(api+'/projects/'+pid);assert.equal(p.nodes.length,81);assert.equal(p.template_version,'1.2');assert.ok(p.nodes.every(n=>n.requirements===''&&n.content.content[0].attrs.researchInstructions===true));
 const market=p.nodes.find(n=>n.title==='总体市场规模'),legacy=p.nodes.find(n=>n.title==='行业定义');
 const evidence={type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'合成原有正文应保留'}]}]};
 // Simulate a prior V1.0 chapter with separate requirements; loading it must not write.
 await post(api+'/nodes/'+legacy.id,{title:legacy.title,content:evidence,requirements:'旧填写要求：注明研究边界。',revision:legacy.revision,key:crypto.randomUUID()});
 page=await c.newPage();const errors=[],cssErrors=[];page.on('response',r=>{if(r.url().endsWith('.css')&&r.status()>=400)cssErrors.push(r.status()+': '+r.url())});page.on('pageerror',e=>errors.push(e.message));let saves=0;page.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/research/nodes/'))saves++});
 await page.goto(f.url+'/#planning/research/'+pid+'/'+legacy.id);const body=()=>page.getByRole('textbox',{name:'节点正文',exact:true});await body().getByText('旧填写要求：注明研究边界。',{exact:true}).waitFor();assert.equal(saves,0);assert.equal(await page.getByRole('region',{name:'章节填写要求',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'修改填写要求',exact:true}).count(),0);
 assert.ok(await body().getByText('合成原有正文应保留',{exact:true}).isVisible());
 await page.getByRole('button',{name:'编辑',exact:true}).click();
 const toolbar=page.locator('.research-node [data-fixed-toolbar=true]');await toolbar.waitFor();assert.ok(await body().evaluate(el=>el.closest('.research-native-editor').contains(el.closest('.research-native-editor').querySelector('[data-fixed-toolbar]'))));
 const editorSchemaCount=await body().evaluate((el,nodes)=>{for(const n of nodes)el.editor.schema.nodeFromJSON(n.content).check();return nodes.length},p.nodes);assert.equal(editorSchemaCount,81);
 await body().getByText('旧填写要求：注明研究边界。',{exact:true}).click();await page.keyboard.press('End');await page.keyboard.type(' 修改后');
 await poll(async()=>{const n=(await get(api+'/projects/'+pid)).nodes.find(n=>n.id===legacy.id);return n.requirements===''&&JSON.stringify(n.content).includes('修改后')});
 await body().getByText('填写要求',{exact:true}).click();await page.getByRole('button',{name:'行业定义章节操作',exact:true}).click();await page.getByRole('menuitem',{name:'删除当前内容块',exact:true}).click();
 await poll(async()=>{const n=(await get(api+'/projects/'+pid)).nodes.find(n=>n.id===legacy.id);return !JSON.stringify(n.content).includes('researchInstructions')&&n.requirements===''});
 await page.reload();await body().getByText('合成原有正文应保留',{exact:true}).waitFor();assert.equal(await body().getByText('填写要求',{exact:true}).count(),0);
 // New template: instructions are below the toolbar, alongside genuine native tables.
 await page.goto(f.url+'/#planning/research/'+pid+'/'+market.id);await body().getByText('填写要求',{exact:true}).waitFor();await page.getByRole('button',{name:'编辑',exact:true}).click();
 const cell=body().locator('table tbody tr').nth(1).locator('td').nth(2);await cell.click();await page.keyboard.type('123.45');
 await poll(async()=>JSON.stringify((await get(api+'/projects/'+pid)).nodes.find(n=>n.id===market.id).content).includes('123.45'));
 const rowCount=await body().locator('tr').count();await page.getByRole('button',{name:'在下方插入行',exact:true}).click();assert.equal(await body().locator('tr').count(),rowCount+1);
 await page.getByRole('button',{name:'完成编辑',exact:true}).click();
 for(const format of ['JSON','MD','HTML']){await page.getByRole('button',{name:'导出',exact:true}).click();const wait=page.waitForEvent('download');await page.getByRole('menuitem',{name:'导出 '+format,exact:true}).click();const d=await wait,raw=fs.readFileSync(await d.path(),'utf8');assert.ok(raw.includes('123.45'));assert.ok(!raw.includes('填写要求'),format+': '+raw.slice(0,1500));assert.ok(!raw.includes('researchInstructions'))}
 // A synthetic save failure must preserve inline instructions and stop completion until retry.
 await page.getByRole('button',{name:'编辑',exact:true}).click();let failed=false;
 await page.route('**/research/nodes/'+market.id,route=>{if(route.request().method()==='POST'&&!failed){failed=true;return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({message:'合成原生要求保存失败'})})}return route.continue()});
 await body().getByText('填写要求',{exact:true}).click();await page.keyboard.press('End');await page.keyboard.type('（合成修改）');
 await page.getByRole('alert').filter({hasText:'合成原生要求保存失败'}).first().waitFor();const backups=await page.evaluate(()=>Object.entries(localStorage).filter(([k])=>k.startsWith('qihbg:research:')&&!k.includes(':tree:')).map(([,v])=>v));assert.ok(backups.some(v=>v.includes('合成修改')));
 await page.getByRole('button',{name:'完成编辑',exact:true}).click();assert.ok(await page.getByRole('button',{name:'完成编辑',exact:true}).isVisible());await page.getByRole('button',{name:'重试保存',exact:true}).click();await poll(async()=>JSON.stringify((await get(api+'/projects/'+pid)).nodes.find(n=>n.id===market.id).content).includes('合成修改'));await page.unroute('**/research/nodes/'+market.id);await page.getByRole('button',{name:'完成编辑',exact:true}).click();
 await page.getByRole('button',{name:'导出',exact:true}).click();const changedDownload=page.waitForEvent('download');await page.getByRole('menuitem',{name:'导出 JSON',exact:true}).click();const changedRaw=fs.readFileSync(await (await changedDownload).path(),'utf8');assert.ok(changedRaw.includes('合成修改'));assert.ok(!changedRaw.includes('researchInstructionSource'));
 // Revision history renders the same editable-document structure in read-only mode.
 await page.getByRole('button',{name:'总体市场规模章节操作',exact:true}).click();await page.getByRole('menuitem',{name:'章节修订记录',exact:true}).click();const dialog=page.getByRole('dialog',{name:'章节修订记录',exact:true});await dialog.getByRole('button',{name:/查看修订/}).first().click();await dialog.getByRole('textbox',{name:'节点正文',exact:true}).getByText(/合成修改/).waitFor();assert.equal(await dialog.getByRole('region',{name:'章节填写要求',exact:true}).count(),0);await dialog.getByRole('button',{name:'关闭',exact:true}).click();
 // Copy the entire section with its instruction block using the existing directory shortcut.
 await page.getByRole('button',{name:'编辑',exact:true}).click();await page.getByRole('treeitem',{name:'总体市场规模',exact:true}).focus();await page.keyboard.press('Control+d');await poll(async()=>(await get(api+'/projects/'+pid)).nodes.length===82);p=await get(api+'/projects/'+pid);const copied=p.nodes.find(n=>n.title==='总体市场规模 副本');assert.ok(copied.content.content[0].attrs.researchInstructions);assert.ok(JSON.stringify(copied.content).includes('123.45'));await page.getByRole('button',{name:'完成编辑',exact:true}).click();
 // A copied company contains all 15 nested chapters in the native workspace.
 const company=p.nodes.find(n=>n.title==='待填写企业名称');
 await page.goto(f.url+'/#planning/research/'+pid+'/'+company.id);await page.getByRole('textbox',{name:'节点正文',exact:true}).first().waitFor();
 await poll(async()=>await page.getByRole('textbox',{name:'节点正文',exact:true}).count()===15);
 await page.getByRole('button',{name:'编辑',exact:true}).click();await page.getByRole('treeitem',{name:'待填写企业名称',exact:true}).focus();await page.keyboard.press('Control+d');
 await poll(async()=>(await get(api+'/projects/'+pid)).nodes.length===97);
 p=await get(api+'/projects/'+pid);const copiedCompany=p.nodes.find(n=>n.title==='待填写企业名称 副本');assert.ok(copiedCompany);
 const descendants=new Set([copiedCompany.id]);for(let i=0;i<5;i++)for(const n of p.nodes)if(descendants.has(n.parent))descendants.add(n.id);assert.equal(descendants.size,15);
 await page.getByRole('button',{name:'完成编辑',exact:true}).click();
 const direction=p.nodes.find(n=>n.title==='方向建议');await page.goto(f.url+'/#planning/research/'+pid+'/'+direction.id);await page.locator('#research-node-'+direction.id).getByRole('textbox',{name:'节点正文',exact:true}).getByText('填写要求',{exact:true}).waitFor();await poll(async()=>await body().count()===1);
 assert.ok(await page.evaluate(()=>getComputedStyle(document.body).fontFamily.includes('Noto Sans SC')),'platform stylesheet and font must remain applied');assert.deepEqual(cssErrors,[]);
 await page.screenshot({path:path.join(shots,'inline-instructions-1600.png'),fullPage:true});await page.evaluate(()=>document.documentElement.classList.add('dark'));await page.screenshot({path:path.join(shots,'inline-instructions-dark.png'),fullPage:true});await page.setViewportSize({width:390,height:1000});await poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:path.join(shots,'inline-instructions-390.png'),fullPage:true});
 assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,coverage:['81 native instruction documents pass editor schema','no separate requirement region or edit button','instructions live below toolbar in actual editor','legacy view is read-only and preserves body','legacy first save clears old field','native text edit','rewritten guidance is preserved as actual content in export','native delete block saves and stays deleted after reload','native table input/add row','JSON/MD/HTML strip instruction blocks','synthetic409 pause/local backup/complete guard/retry','revision preview inside native document','Control+D copies instruction and research data','15-chapter nested company copy','fifth-level direction opens and renders','desktop/mobile/dark without page overflow','platform theme stylesheet and font applied','no failed CSS requests','no pageerror']}));
 }catch(e){if(page){await page.screenshot({path:path.join(shots,'failure.png'),fullPage:true});console.error((await page.locator('body').innerText()).slice(-2500))}throw e}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
