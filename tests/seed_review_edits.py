"""Synthetic legacy compatibility records for the disposable tests/serve.py fixture only."""
import json,sqlite3,sys,tempfile
from pathlib import Path
from urllib.request import build_opener,HTTPCookieProcessor,Request
f=json.loads(Path(sys.argv[1]).read_text());data=Path(f['data'])
assert data.name=='data' and data.parent.name.startswith('v2-independent-') and data.parent.parent.resolve()==Path(tempfile.gettempdir()).resolve()
opener=build_opener(HTTPCookieProcessor());base=f['url']
def post(url,body):
    req=Request(base+url,data=json.dumps(body).encode(),headers={'Content-Type':'application/json','Origin':base})
    return json.loads(opener.open(req).read())
post('/platform/login',f['planner']);api='/platform/v2/reviews';research='/platform/v2/research'
def create(name):
    p=post(research+'/projects',{'name':name,'type':'single'})
    p=post(research+'/projects/'+p['id']+'/tree',{'revision':0,'action':'create','title':'调研材料','parent':None});n=p['nodes'][0]
    post(research+'/nodes/'+n['id'],{'revision':0,'key':'edit-seed-'+p['id'],'title':n['title'],'content':{'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':'合成纪要编辑专项固定材料'}]}]}})
    return post(api+'/subjects/'+p['id']+'/submit',{'revision':0,'ready':True,'level':'internal','projectRevision':1,'nodes':{n['id']:1}})
minutes={'date':'2026-11-23','attendees':'合成负责人','body':'原始会议纪要正文','outcome':'pass','disposition':'final','remediation':''}
r=create('会议纪要编辑验收产品');done=post(api+'/'+r['id'],{'action':'confirm','revision':0,'minutes':minutes})
legacy=create('历史无效评审合成产品')
# Simulate a record produced by the previous release; never call a disabled business action.
with sqlite3.connect(data/'research.sqlite3') as db:
    db.execute("UPDATE wf_reviews SET status='withdrawn',draft=? WHERE id=?",(json.dumps({'body':'历史保留的纪要正文'},ensure_ascii=False),legacy['id']))
    db.execute("UPDATE wf_subjects SET state='content',minor=1 WHERE project=?",(legacy['project'],))
record={'submitted':done['id'],'project':done['project'],'legacy':legacy['id'],'legacyProject':legacy['project']}
(data.parent/'review-edits.json').write_text(json.dumps(record))
print(json.dumps({'seeded':True,'syntheticOnly':True}))
