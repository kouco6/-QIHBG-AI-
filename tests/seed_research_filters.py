"""Synthetic legacy/flow research records, restricted to tests/serve.py temporary data."""
import json
from pathlib import Path
import sqlite3
import sys
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend'))
from research import Research
from reviews import Reviews
from planning_projects import Projects
from project_content import blank_content
fixture=Path(sys.argv[1]).resolve();value=json.loads(fixture.read_text());data=Path(value['data']).resolve()
assert data.parent==fixture.parent and data.parent.name.startswith('v2-independent-')
assert value['admin']['login']=='ai-admin' and 'filterSeed' not in value
with sqlite3.connect(data/'identity.sqlite3') as db:
    owner=db.execute('SELECT id FROM account WHERE login=?',(value['admin']['login'],)).fetchone()[0]
samples={f'DIM-{i:02}':json.loads((ROOT/f'baseline/samples/dim{i:02}.json').read_text()) for i in range(1,13)}
planning=Projects(data/'planning-projects.sqlite3').create(owner,'合成关联企划','single','synthetic-filter-template',blank_content(samples,'合成关联企划'))
store=Research(data/'research.sqlite3')
linked=[store.create(owner,{'name':name,'planningProjectId':planning['id']}) for name in ['合成关联访谈','合成关联竞品']]
independent=[store.create(owner,{'name':f'合成独立资料{i:02}'}) for i in range(1,12)]
archived=store.create(owner,{'name':'合成已归档调研','type':'single','standardFlow':True})
reviews=Reviews(data);info=reviews.info(owner,archived['id']);reviews.manage(owner,archived['id'],{'action':'archive','revision':info['revision']})
deleted=store.create(owner,{'name':'合成已删除调研'});store.manage(owner,deleted['id'],{'action':'delete','revision':deleted['revision']})
value['filterSeed']={'linked':linked,'independent':independent,'archived':archived,'deleted':deleted}
fixture.write_text(json.dumps(value));fixture.chmod(0o600)
print('Seeded temporary research: 2 linked to one planning project, 11 independent, 1 archived, 1 deleted.')
