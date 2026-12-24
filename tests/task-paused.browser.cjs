// Disposable tests/serve.py data only. Historical timestamps below are synthetic fixtures.
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),{execFileSync}=require('child_process');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
(async()=>{const f=JSON.parse(fs.readFileSync(process.argv[2])),shots=process.argv[3];assert.ok(f.data.includes('v2-independent-'));assert.ok(!f.url.endsWith(':8793'));fs.mkdirSync(shots,{recursive:true});const b=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});try{
const c=await b.newContext({viewport:{width:1024,height:900}});assert.ok((await c.request.post(f.url+'/platform/login',{headers:{Origin:f.url},data:f.planner})).ok());
const api='/platform/v2/reviews',get=async p=>{const r=await c.request.get(f.url+api+p);assert.ok(r.ok(),await r.text());return r.json()},post=async(p,data)=>{const r=await c.request.post(f.url+api+p,{headers:{Origin:f.url},data});assert.ok(r.ok(),await r.text());return r.json()},manage=async(id,action)=>{const r=await get('/subjects/'+id);return post('/subjects/'+id+'/manage',{action,revision:r.revision})};
for(const r of (await get('/progress')).items.filter(r=>['重复暂停日期验证','当日暂停验证'].includes(r.name))){assert.ok(!r.published);await post('/subjects/'+r.subject.project+'/manage',{action:'delete',revision:r.subject.revision,confirmation:r.subject.flow});}
const first=await post('/tasks',{name:'重复暂停日期验证',kind:'research',type:'single'});await manage(first.project,'pause');await manage(first.project,'resume');await manage(first.project,'pause');
const second=await post('/tasks',{name:'当日暂停验证',kind:'planning',type:'single'});await manage(second.project,'pause');
execFileSync('python3.12',['-c',`import sqlite3,sys
from pathlib import Path
data=Path(sys.argv[1]);assert 'v2-independent-' in str(data)
with sqlite3.connect(data/'research.sqlite3') as db:
 rows=db.execute("SELECT id FROM wf_events WHERE project=? AND action='pause' ORDER BY rowid",(sys.argv[2],)).fetchall()
 assert len(rows)==2
 db.execute('UPDATE wf_events SET created=? WHERE id=?',('2026-11-01T00:00:00+00:00',rows[0][0]))
 db.execute('UPDATE wf_events SET created=? WHERE id=?',('2026-11-23T15:59:00+00:00',rows[1][0]))
 db.execute("UPDATE wf_events SET created='2026-11-23T16:01:00+00:00' WHERE project=? AND action='pause'",(sys.argv[3],))
`,f.data,first.project,second.project]);
const page=await c.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.clock.install({time:new Date('2026-11-24T00:05:00+08:00')});await page.goto(f.url+'/#planning/tasks');await page.getByRole('button',{name:'暂停任务（2）',exact:true}).click();const dialog=page.getByRole('dialog'),table=dialog.getByRole('table',{name:'暂停任务列表',exact:true});const row=name=>table.getByRole('row').filter({hasText:name});
await row('重复暂停日期验证').getByText('2026/11/23',{exact:true}).waitFor();assert.ok(await row('重复暂停日期验证').getByText('已暂停 1 天',{exact:true}).isVisible());assert.ok(await row('当日暂停验证').getByText('2026/11/24',{exact:true}).isVisible());assert.ok(await row('当日暂停验证').getByText('已暂停 0 天',{exact:true}).isVisible());
assert.ok(await row('重复暂停日期验证').getByRole('button',{name:'恢复',exact:true}).evaluate(e=>{const r=e.getBoundingClientRect(),d=e.closest('[role=dialog]').getBoundingClientRect();return r.right<=d.right}));await page.screenshot({path:path.join(shots,'暂停日期-1024.png'),fullPage:true});await page.setViewportSize({width:390,height:844});assert.ok(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1));await page.screenshot({path:path.join(shots,'暂停日期-390.png'),fullPage:true});
// Keep the open list past Shanghai midnight: duration refreshes without reopening.
await page.clock.fastForward(24*60*60*1000);await row('重复暂停日期验证').getByText('已暂停 2 天',{exact:true}).waitFor();
await row('重复暂停日期验证').getByRole('button',{name:'恢复',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});const restored=await get('/subjects/'+first.project);assert.equal(restored.archived,0);assert.equal(restored.version,'V1.0');
await manage(first.project,'pause');
// The server uses wall time, independent of the browser clock. Pin the new event too.
execFileSync('python3.12',['-c',`import sqlite3,sys
from pathlib import Path
data=Path(sys.argv[1])
assert data.name=='data' and data.parent.name.startswith('v2-independent-')
with sqlite3.connect(data/'research.sqlite3') as db:
 db.execute("UPDATE wf_events SET created='2026-11-24T08:00:00+00:00' WHERE rowid=(SELECT max(rowid) FROM wf_events WHERE project=? AND action='pause')",(sys.argv[2],))
`,f.data,first.project]);
await page.reload();await page.getByRole('button',{name:'暂停任务（2）',exact:true}).click();await row('重复暂停日期验证').getByText('2026/11/24',{exact:true}).waitFor();await row('重复暂停日期验证').getByText('已暂停 1 天',{exact:true}).waitFor();
// Read failure is explicit and cannot become a fabricated pause date or duration.
await page.keyboard.press('Escape');await page.route('**/progress/'+first.project,r=>r.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'合成读取失败'})}));await page.getByRole('button',{name:'暂停任务（2）',exact:true}).click();await row('重复暂停日期验证').getByText('读取失败',{exact:true}).waitFor();assert.equal(await row('重复暂停日期验证').getByText(/已暂停/).count(),0);assert.deepEqual(errors,[]);
console.log(JSON.stringify({passed:true,coverage:['Shanghai date format YYYY/MM/DD','latest pause rather than old pause','cross-midnight 6 minutes counts one calendar day','same day zero days','open list duration refresh','restore preserves state and version','pause again resets date','read failure has no fabricated dates','1024/390 layout','no pageerror']}));
}finally{await b.close()}})().catch(e=>{console.error(e);process.exit(1)});
