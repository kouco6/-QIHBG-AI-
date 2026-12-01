const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
function syntheticPng(){const zlib=require('node:zlib');const chunk=(type,data)=>{const t=Buffer.from(type),len=Buffer.alloc(4);len.writeUInt32BE(data.length);let crc=0xffffffff;for(const byte of Buffer.concat([t,data])){crc^=byte;for(let k=0;k<8;k++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}const sum=Buffer.alloc(4);sum.writeUInt32BE((crc^0xffffffff)>>>0);return Buffer.concat([len,t,data,sum])};const header=Buffer.alloc(13);header.writeUInt32BE(64,0);header.writeUInt32BE(48,4);header[8]=8;header[9]=2;const rows=[];for(let i=0;i<48;i++)rows.push(Buffer.concat([Buffer.from([0]),Buffer.alloc(64*3,120)]));return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(Buffer.concat(rows))),chunk('IEND',Buffer.alloc(0))])}

(async()=>{
 const fixture=JSON.parse(fs.readFileSync(process.argv[2])),shots=process.argv[3];if(shots)fs.mkdirSync(shots,{recursive:true});
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});let page;
 try{
 const context=await browser.newContext({viewport:{width:1440,height:1100},reducedMotion:'reduce'});
 const login=await context.request.post(fixture.url+'/platform/login',{headers:{Origin:fixture.url},data:fixture.admin});assert.ok(login.ok());
 page=await context.newPage();const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.log('pageerror',e.message)});page.on('framenavigated',f=>{if(f===page.mainFrame())console.log('navigation',f.url())});page.on('response',r=>{if(r.status()>=400)console.log('http-failure',r.status(),r.url())});
 await page.goto(fixture.url+'/#planning/research');await page.getByRole('button',{name:'新建调研项目',exact:true}).click();
 const projectName='合成调研专项-'+Date.now();await page.getByLabel('调研项目名称',{exact:true}).fill(projectName);await page.getByRole('button',{name:'创建调研项目',exact:true}).click();
 const add=async(name,parent)=>{await page.getByRole('button',{name:parent?'添加子节点：'+parent:'新增根节点',exact:true}).click();await page.getByLabel('新节点标题',{exact:true}).fill(name);await page.getByRole('button',{name:'创建节点',exact:true}).click();await page.getByRole('textbox',{name:'节点正文',exact:true}).waitFor()};
 await add('合成父节点');await page.getByRole('textbox',{name:'节点正文',exact:true}).fill('父节点独立正文');await page.getByRole('button',{name:'保存节点',exact:true}).click();
 await add('合成子节点','合成父节点');await page.getByRole('textbox',{name:'节点正文',exact:true}).fill('子节点独立正文');await page.getByRole('button',{name:'保存节点',exact:true}).click();
 await page.getByRole('treeitem',{name:'合成父节点',exact:true}).click();await page.getByRole('region',{name:'节点：合成父节点',exact:true}).waitFor();assert.equal(await page.getByRole('textbox',{name:'节点正文',exact:true}).count(),2);
 const parent=page.getByRole('region',{name:'节点：合成父节点',exact:true}),child=page.getByRole('region',{name:'节点：合成子节点',exact:true});
 await parent.getByRole('textbox',{name:'节点正文',exact:true}).press('ControlOrMeta+End');
 await parent.getByRole('button',{name:'表格',exact:true}).click();await parent.locator('table').waitFor();
 const cell=parent.locator('th').first();await cell.click();await page.keyboard.insertText('合成表格单元格');
 await parent.getByRole('button',{name:'保存节点',exact:true}).click();assert.equal(await child.locator('table').count(),0);
 const pid=page.url().match(/research\/([a-f0-9]+)/)[1];let data=await(await context.request.get(fixture.url+'/platform/v2/research/projects/'+pid)).json();assert.ok(JSON.stringify(data.nodes.find(n=>n.title==='合成父节点').content).includes('合成表格单元格'));assert.ok(JSON.stringify(data.nodes.find(n=>n.title==='合成子节点').content).includes('子节点独立正文'));
 // Keep the native slash menu, including keyboard selection, scoped to one editor.
 const childBody=child.getByRole('textbox',{name:'节点正文',exact:true});await childBody.press('ControlOrMeta+End');await childBody.press('Enter');await page.keyboard.type('/quote');await page.getByRole('listbox',{name:'斜杠命令',exact:true}).waitFor().catch(async()=>{await page.getByRole('listbox').last().waitFor()});await page.keyboard.press('Enter');await child.locator('blockquote').waitFor();await page.keyboard.insertText('原生快捷菜单引用');
 // Original upstream media picker -> platform attachment adapter.
 await childBody.press('ControlOrMeta+End');await childBody.press('ArrowDown');await childBody.press('Enter');
 await child.getByRole('button',{name:'插入媒体',exact:true}).click();
 const chooser=page.waitForEvent('filechooser');await page.getByRole('menuitem',{name:'图片',exact:true}).click();await(await chooser).setFiles({name:'synthetic.png',mimeType:'image/png',buffer:syntheticPng()});await child.locator('img[src*="/research/files/"]').waitFor();
 await child.getByRole('button',{name:'保存节点',exact:true}).click();
 await page.getByLabel('搜索调研内容',{exact:true}).fill('独立正文');await page.getByRole('button',{name:'搜索',exact:true}).last().click();await page.locator('.research-search-results').getByRole('button',{name:'合成子节点',exact:true}).click();
 assert.equal(await page.locator('.research-node').count(),1);await page.getByRole('treeitem',{name:'合成父节点',exact:true}).click();
 await page.getByRole('button',{name:'切换预览模式',exact:true}).click();assert.equal(await page.locator('.research-node [contenteditable=true]').count(),0);
 await page.reload();await page.getByText('合成表格单元格',{exact:true}).waitFor();await page.getByText('原生快捷菜单引用',{exact:true}).waitFor();await page.locator('img[src*="/research/files/"]').waitFor();
 assert.equal(await page.locator('.research-node').count(),2);assert.equal(await page.locator('.research-node [contenteditable=true]').count(),0);
 if(shots)await page.screenshot({path:path.join(shots,'原生连续预览-1440.png'),fullPage:true});
 await page.getByRole('button',{name:'进入工作模式',exact:true}).click();
 // History preview uses a separate read-only editor; restoring keeps the old version.
 await parent.getByRole('button',{name:'历史版本',exact:true}).click();await page.locator('.research-version-list button').last().click();await page.getByRole('button',{name:'恢复此版本',exact:true}).click();await parent.getByRole('textbox',{name:'节点正文',exact:true}).waitFor();assert.equal(await parent.locator('table').count(),0);
 const [zip]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'导出 ZIP',exact:true}).click()]);const zipPath=await zip.path();assert.ok(fs.statSync(zipPath).size>200);
 // The full archive includes attachment bytes, and imports under the selected parent.
 const imported=page.waitForEvent('filechooser');await page.getByRole('button',{name:'导入到当前节点下',exact:true}).click();await(await imported).setFiles({name:'roundtrip.research.zip',mimeType:'application/zip',buffer:fs.readFileSync(zipPath)});await page.getByText(/已导入2个节点及其附件/).waitFor();
 data=await(await context.request.get(fixture.url+'/platform/v2/research/projects/'+pid)).json();assert.equal(data.nodes.length,4);
 // A different platform account (including admin bypass attempts in server tests) cannot read the project.
 const other=await browser.newContext();await other.request.post(fixture.url+'/platform/login',{headers:{Origin:fixture.url},data:fixture.planner});assert.equal((await other.request.get(fixture.url+'/platform/v2/research/projects/'+pid)).status(),404);await other.close();
 for(const width of [727,390]){await page.setViewportSize({width,height:1000});await page.waitForTimeout(150);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));if(shots)await page.screenshot({path:path.join(shots,'原生工作区-'+width+'.png'),fullPage:true})}
 await page.evaluate(()=>document.documentElement.classList.add('dark'));await page.waitForTimeout(100);if(shots)await page.screenshot({path:path.join(shots,'原生深色-390.png'),fullPage:true});
 assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,project:pid,coverage:['UI create/edit/save/reload','parent/child independent editors','native table cells','slash command','image upload','search jump','preview read-only','history preview/restore','ZIP attachments round trip','account isolation','727/390 layout','dark theme']}));
 }catch(error){if(page){console.log((await page.locator('body').innerText()).slice(-5000));if(shots)await page.screenshot({path:path.join(shots,'诊断.png'),fullPage:true})}throw error}finally{await browser.close()}
})().catch(error=>{console.error(error);process.exit(1)});
