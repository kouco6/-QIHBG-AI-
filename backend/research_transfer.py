"""Atomic research archives. Markdown/HTML conversion stays in Docmost editor-ext."""
import hashlib
import io
import json
from pathlib import PurePosixPath
import re
import secrets
import zipfile
import zlib
from research import ResearchError, content, encode, stamp, title
from review_schema import guard
from research_content import material_node


def export_archive(store, owner, pid, root=None):
    with store.db() as db:
        project = store.owned(db, owner, pid)
        all_nodes = [dict(r) for r in db.execute('SELECT * FROM research_nodes WHERE project=? AND deleted=0 ORDER BY position,created,id', (pid,))]
        nodes = all_nodes
        if root:
            ids = [root]
            if not any(n['id'] == root for n in all_nodes):
                raise ResearchError('节点不存在。', 404)
            for nid in ids:
                ids.extend(n['id'] for n in all_nodes if n['parent'] == nid)
            nodes = [n for n in all_nodes if n['id'] in ids]
        packed = [material_node(store.pack(n)) for n in nodes]
        ids = {n['id'] for n in nodes}
        for n in packed:
            if n['parent'] not in ids:
                n['parent'] = None
        file_ids = set(re.findall(r'/(?:platform/v2/research|api)/files/([a-f0-9]{32})/', encode(packed)))
        # Include every referenced historical image even if originally uploaded in another node.
        files = []
        for fid in file_ids:
            f = db.execute('SELECT f.* FROM research_files f JOIN research_nodes n ON n.id=f.node JOIN research_projects p ON p.id=n.project WHERE f.id=? AND p.owner=? AND p.deleted=0', (fid, owner)).fetchone()
            if not f:
                raise ResearchError('正文引用的附件不可访问，无法生成完整归档。', 422)
            files.append(dict(f))
        total = sum(f['size'] for f in files) + sum(len(n['content'].encode()) for n in nodes)
        if total > 150 * 1024 * 1024:
            raise ResearchError('归档超过150MB，请分节点导出。', 422)
        manifest = {'format':'qihbg-research-archive-v1','name':project['name'],'nodes':packed,'files':[{k:v for k,v in f.items() if k != 'payload'} for f in files]}
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, 'w', zipfile.ZIP_DEFLATED) as z:
            z.writestr('research.json', encode(manifest))
            for f in files:
                z.writestr('files/'+f['id'], f['payload'])
        return stream.getvalue()


def import_archive(store, owner, pid, parent, revision, payload):
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as z:
            entries = z.infolist()
            names = [e.filename for e in entries]
            if len(entries)>5000 or len(names)!=len(set(names)) or sum(e.file_size for e in entries)>150*1024*1024:
                raise ValueError()
            if any(PurePosixPath(n).is_absolute() or '..' in PurePosixPath(n).parts or '\\' in n for n in names):
                raise ValueError()
            if z.getinfo('research.json').file_size > 8*1024*1024:
                raise ValueError()
            manifest = json.loads(z.read('research.json'))
            if manifest['format'] != 'qihbg-research-archive-v1':
                raise ValueError()
            nodes, files = manifest['nodes'], manifest['files']
            if not isinstance(nodes,list) or not 1<=len(nodes)<=1000 or not isinstance(files,list):
                raise ValueError()
            original_ids = [n['id'] for n in nodes]
            if len(set(original_ids)) != len(original_ids):
                raise ValueError()
            node_map = {nid:secrets.token_hex(16) for nid in original_ids}
            file_map = {f['id']:secrets.token_hex(16) for f in files}
            if len(file_map) != len(files):
                raise ValueError()
            for node in nodes:
                title(node['title']);content(node['content'])
                if type(node.get('position',0)) is not int or not 0<=node.get('position',0)<=100000:
                    raise ValueError()
                ancestor, seen = node.get('parent'), {node['id']}
                while ancestor is not None:
                    if ancestor not in node_map or ancestor in seen or len(seen)>80:
                        raise ValueError()
                    seen.add(ancestor)
                    ancestor = next(n.get('parent') for n in nodes if n['id']==ancestor)
            prepared=[]
            for f in files:
                raw=z.read('files/'+f['id'])
                if len(raw)>50*1024*1024 or len(raw)!=f['size'] or hashlib.sha256(raw).hexdigest()!=f['sha256']:
                    raise ValueError()
                if not isinstance(f['filename'],str) or not f['filename'] or len(f['filename'])>240 or any(c in f['filename'] for c in '\r\n/\\\x00'):
                    raise ValueError()
                prepared.append((f,raw))
    except (ValueError,TypeError,KeyError,StopIteration,zipfile.BadZipFile,RuntimeError,UnicodeError,zlib.error,OverflowError):
        raise ResearchError('调研归档无效、超限或校验失败；未写入数据。', 422)
    with store.db() as db:
        p=store.owned(db,owner,pid);guard(db,pid,ResearchError);store.check(p,revision)
        if parent:
            n=store.node(db,owner,parent)
            if n['project']!=pid:
                raise ResearchError('导入位置不可访问。',404)
        parent_depth=0
        ancestor=parent
        while ancestor:
            parent_depth+=1
            ancestor=store.node(db,owner,ancestor)['parent']
        parents={n['id']:n.get('parent') for n in nodes}
        for node in nodes:
            depth=1;ancestor=node.get('parent')
            while ancestor:
                depth+=1;ancestor=parents[ancestor]
            if parent_depth+depth>80:
                raise ResearchError('导入后目录超过80层；未写入数据。',422)
        count=db.execute('SELECT count(*) FROM research_nodes WHERE project=? AND deleted=0',(pid,)).fetchone()[0]
        if count+len(nodes)>1000:
            raise ResearchError('导入后节点数超过1000。',422)
        existing_size=db.execute('SELECT coalesce(sum(length(cast(content as blob))),0) FROM research_nodes WHERE project=? AND deleted=0',(pid,)).fetchone()[0]
        if existing_size+sum(len(encode(n['content']).encode()) for n in nodes)>32*1024*1024:
            raise ResearchError('导入后项目正文超过32MB。',422)
        start=db.execute('SELECT coalesce(max(position),-1)+1 FROM research_nodes WHERE project=? AND parent IS ?',(pid,parent)).fetchone()[0]
        now=stamp()
        for i,node in enumerate(nodes):
            raw=encode(node['content'])
            for old,new in file_map.items():
                raw=raw.replace(old,new)
            raw,plain=content(json.loads(raw))
            destination_parent=node_map[node['parent']] if node.get('parent') else parent
            db.execute('INSERT INTO research_nodes(id,project,parent,position,title,content,plain,created,updated) VALUES(?,?,?,?,?,?,?,?,?)',(node_map[node['id']],pid,destination_parent,(start+i) if not node.get('parent') else node.get('position',i),title(node['title']),raw,plain,now,now))
            store.version(db,dict(db.execute('SELECT * FROM research_nodes WHERE id=?',(node_map[node['id']],)).fetchone()),'import')
        for f,raw in prepared:
            nid=node_map.get(f['node'],node_map[nodes[0]['id']])
            db.execute('INSERT INTO research_files VALUES(?,?,?,?,?,?,?,?)',(file_map[f['id']],nid,f['filename'],f['mime'],len(raw),f['sha256'],raw,now))
        db.execute('UPDATE research_projects SET revision=revision+1,updated=? WHERE id=?',(now,pid))
    result=store.get(owner,pid)
    result['importedCount']=len(nodes)
    return result
