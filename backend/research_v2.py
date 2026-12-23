"""Standalone owner-scoped dossier storage and protocol validation."""
import hashlib
import json
import re
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone

FORMAT = 'qihbg-dossier-v1'
BODY, IMAGE, ARCHIVE, TOTAL = [n * 1024**2 for n in (8, 50, 128, 150)]
META = 'id owner name summary format revision created_at updated_at'


class DossierError(Exception):
    def __init__(self, message, status=422):
        super().__init__(message)
        self.status = status


def require(ok, message='调研数据格式无效。', status=422):
    if not ok:
        raise DossierError(message, status)


def uid():
    return secrets.token_hex(16)


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def decode(raw):
    def unique(pairs):
        result = dict(pairs)
        require(len(result) == len(pairs), 'JSON 字段重复。')
        return result
    try:
        obj = json.loads(raw.decode('utf-8'), object_pairs_hook=unique)
        encode(obj).encode()
        return obj
    except (ValueError, RecursionError) as exc:
        raise DossierError('JSON 编码或嵌套层级无效。') from exc


def string(v, limit=None):
    require(isinstance(v, str) and (not limit or (v.strip() and len(v) <= limit)), '文本为空、过长或类型错误。')
    return v


def array(v):
    require(isinstance(v, list))
    return v


def integer(v):
    require(type(v) is int and abs(v) <= 9007199254740991)
    return v


def fields(obj, required, optional=''):
    keys = set(required.split())
    require(isinstance(obj, dict) and keys <= obj.keys() <= keys.union(optional.split()),
            '字段不完整或包含未知字段。请检查 ' + required)
    for key, v in obj.items():
        if key in ('title','summary','text','code','latex','label','lead','note','value','badge','unit','alt','caption'):
            string(v)
        elif key in ('tone','badgeTone'):
            require(v in ('info','warning','success','danger'))
        elif key in ('sortable','diffToggle','defaultOpen','flag'):
            require(type(v) is bool)
        elif key == 'url':
            require(re.fullmatch(r'https?://[^/\\\s?#]+[^\s\\]*', string(v), re.I), '请输入完整 HTTP 或 HTTPS 网址。')


def bullets(items, level=1):
    require(level <= 16, '要点最多 16 层。')
    for item in array(items):
        fields(item, 'text', 'lead badge badgeTone children')
        if 'children' in item:
            bullets(item['children'], level + 1)


def chart(b):
    require(b['chartType'] in ('bar','grouped_bar','hbar','line','pie'))
    keys = {string(b['xKey'], 160)}
    require(array(b['series']))
    for s in b['series']:
        fields(s, 'key label', 'color')
        require(string(s['key'], 160) not in keys)
        keys.add(s['key'])
        if 'color' in s:
            require(re.fullmatch(r'#[a-fA-F0-9]{6}|[a-zA-Z]+', string(s['color'])))
    for row in array(b['data']):
        require(isinstance(row, dict) and keys <= row.keys(), '图表数据缺少字段。')
        for v in row.values():
            require(isinstance(v,str) or (type(v) in (int,float) and abs(v) <= 9007199254740991))


SHAPES = {
    'paragraph': ('text', 'links'), 'callout': ('tone text', 'title'),
    'metrics': ('items', ''), 'bullets': ('items', ''),
    'chart': ('chartType title xKey series data', 'unit'),
    'gallery': ('items', 'caption'), 'table': ('rows columns', 'caption sortable diffToggle'),
    'mermaid': ('code', 'caption'), 'math': ('latex', 'caption'),
    'details': ('summary blocks', 'defaultOpen'),
}


def blocks(items, seen, refs, depth=0):
    for b in array(items):
        require(isinstance(b,dict) and isinstance(b.get('type'),str) and b['type'] in SHAPES, '未知内容块。')
        kind = b['type']
        required, optional = SHAPES[kind]
        fields(b, 'id type ' + required, optional)
        require(string(b['id'], 160) not in seen, '内容块 ID 重复。')
        seen.add(b['id'])
        if kind == 'details':
            require(depth < 4, '折叠块最多四层。')
            blocks(b['blocks'], seen, refs, depth+1)
        elif kind == 'paragraph':
            for item in array(b.get('links', [])):
                fields(item, 'label url')
        elif kind == 'chart':
            chart(b)
        elif kind == 'bullets':
            bullets(b['items'])
        elif kind == 'metrics':
            for item in array(b['items']):
                fields(item, 'label value', 'note tone')
        elif kind == 'gallery':
            for item in array(b['items']):
                fields(item, 'assetId', 'alt caption')
                refs.append(item)
        elif kind == 'table':
            require(array(b['columns']))
            for col in b['columns']:
                string(col)
            for row in array(b['rows']):
                require(len(array(row)) == len(b['columns']), '表格列数不一致。')
                for cell in row:
                    if not isinstance(cell,str):
                        fields(cell, 'text', 'badge badgeTone assetId')
                        if 'assetId' in cell:
                            refs.append(cell)


def referenced_assets(previous, assets, current):
    """Preserve imported originals, remove detached pictures and exclude abandoned uploads."""
    def references(nodes):
        seen, refs = set(), []
        for node in array(nodes):
            require(isinstance(node, dict))
            blocks(node.get('blocks'), seen, refs)
        return {string(ref['assetId']) for ref in refs}

    originals = {a['id'] for a in assets} - references(previous)
    return originals | references(current)


def validate(p, *, stored_content=False):
    fields(p, META + ' nodes assets')
    require(p['format'] == FORMAT and integer(p['revision']) >= 1)
    for k in ('id','owner','created_at','updated_at','name'):
        string(p[k],160)
    assets, seen, parents, refs = set(), set(), {}, []
    for a in array(p['assets']):
        fields(a, 'id filename mime size sha256')
        require(re.fullmatch('[a-f0-9]{32}',string(a['id'])) and a['id'] not in assets)
        assets.add(a['id'])
        string(a['filename'],255)
        string(a['mime'],128)
        require(0 < integer(a['size']) <= IMAGE and re.fullmatch('[a-f0-9]{64}', string(a['sha256'])))
    for n in array(p['nodes']):
        fields(n, 'id parent position title flag tags sources blocks')
        key = string(n['id'],160)
        require(key not in parents, '章节 ID 重复。')
        parents[key] = None if n['parent'] is None else string(n['parent'],160)
        integer(n['position'])
        string(n['title'],160)
        for tag in array(n['tags']):
            string(tag)
        for source in array(n['sources']):
            fields(source,'title url','note')
        blocks(n['blocks'],seen,refs)
    done = set()
    for key in parents:
        path = set()
        while key is not None and key not in done:
            require(key in parents and key not in path, '章节存在循环或父节点不存在。')
            path.add(key)
            key = parents[key]
        done.update(path)
    for ref in refs:
        require(string(ref['assetId']) in assets, '图片不存在或无权引用。')
    # Historical rows contain only these fields. Current display metadata can change independently.
    measured = {k: p[k] for k in ('summary', 'nodes', 'assets')} if stored_content else p
    size = len(encode(measured).encode())
    require(size <= BODY and size + sum(a['size'] for a in p['assets']) <= TOTAL, '正文或附件超限。',413)
    return refs


def asset(filename, mime, raw):
    string(filename,255)
    require(filename not in ('.', '..') and not re.search(r'[\x00-\x1f\x7f/\\]', filename), '图片文件名无效。')
    require(isinstance(raw, bytes) and 0 < len(raw) <= IMAGE)
    signatures = {'image/png': b'\x89PNG\r\n\x1a\n', 'image/jpeg': b'\xff\xd8\xff',
                  'image/gif': b'GIF8', 'image/webp': b'RIFF', 'image/svg+xml': b'<svg'}
    data = raw.lstrip() if mime == 'image/svg+xml' else raw
    require(isinstance(mime, str) and mime in signatures and data.startswith(signatures[mime])
            and (mime != 'image/webp' or raw[8:12] == b'WEBP'), '图片格式与内容不符。')
    return dict(id=uid(), filename=filename, mime=mime, size=len(raw), sha256=hashlib.sha256(raw).hexdigest())


def stamp():
    return datetime.now(timezone.utc).isoformat()


class Dossiers:
    def __init__(self, path):
        self.path = path
        with self.db() as db:
            db.executescript("""
            CREATE TABLE IF NOT EXISTS dossier_projects(
                id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT, summary TEXT,
                format TEXT, revision INTEGER, created_at TEXT, updated_at TEXT, deleted INTEGER DEFAULT 0);
            CREATE INDEX IF NOT EXISTS dossier_owner ON dossier_projects(owner,deleted,updated_at);
            CREATE TABLE IF NOT EXISTS dossier_nodes(
                project TEXT, id TEXT, ordinal INTEGER, content TEXT, PRIMARY KEY(project,id));
            CREATE TABLE IF NOT EXISTS dossier_assets(
                id TEXT PRIMARY KEY, project TEXT, sha256 TEXT, metadata TEXT, payload BLOB);
            CREATE INDEX IF NOT EXISTS dossier_hash ON dossier_assets(project,sha256);
            CREATE TABLE IF NOT EXISTS dossier_revisions(
                project TEXT, revision INTEGER, snapshot TEXT, PRIMARY KEY(project,revision));
            """)

    @contextmanager
    def db(self, write=False):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            with db:
                db.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
                yield db
        finally:
            db.close()

    def listing(self, owner):
        with self.db() as db:
            return [dict(r) for r in db.execute('SELECT ' + ','.join(META.split()) +
                ' FROM dossier_projects WHERE owner=? AND deleted=0 ORDER BY updated_at DESC', (owner,))]

    def _read(self, db, owner, pid):
        row = db.execute('SELECT * FROM dossier_projects WHERE id=? AND owner=? AND deleted=0',
                         (pid, owner)).fetchone()
        require(row, '调研不存在或不可访问。', 404)
        p = {k: row[k] for k in META.split()}
        p['nodes'] = [json.loads(r[0]) for r in db.execute(
            'SELECT content FROM dossier_nodes WHERE project=? ORDER BY ordinal', (pid,))]
        # Uploads are staged. Only the saved revision determines the downloadable manifest.
        snapshot = db.execute('SELECT snapshot FROM dossier_revisions WHERE project=? AND revision=?',
                              (pid,p['revision'])).fetchone()
        p['assets'] = json.loads(snapshot[0])['assets']
        return p

    def get(self, owner, pid):
        with self.db() as db:
            return self._read(db, owner, pid)

    def _snapshot(self, db, p):
        validate(p)
        db.execute('INSERT INTO dossier_revisions VALUES(?,?,?)', (p['id'], p['revision'], encode(p)))
        db.execute('DELETE FROM dossier_nodes WHERE project=?', (p['id'],))
        db.executemany('INSERT INTO dossier_nodes VALUES(?,?,?,?)',
                       [(p['id'], n['id'], i, encode(n)) for i,n in enumerate(p['nodes'])])

    def create(self, owner, name, template='blank', imported=None):
        require(template in ('blank','demo'))
        now = stamp()
        p = dict(id=uid(), owner=owner, name=string(name,160), summary='', format=FORMAT,
                 revision=1, created_at=now, updated_at=now, nodes=[], assets=[])
        files = {}
        if imported:
            source, files = imported
            p.update({k: source[k] for k in ('summary','nodes','assets')})
        elif template == 'demo':
            files = demo(p)
        with self.db(True) as db:
            self._snapshot(db,p)
            db.execute('INSERT INTO dossier_projects VALUES(?,?,?,?,?,?,?,?,0)', [p[k] for k in META.split()])
            saved = set()
            for a in p['assets']:
                self._insert(db,p['id'],a,None if a['sha256'] in saved else files[a['id']])
                saved.add(a['sha256'])
        return p

    def _insert(self, db, pid, a, raw):
        db.execute('INSERT INTO dossier_assets VALUES(?,?,?,?,?)', (a['id'],pid,a['sha256'],encode(a),raw))

    def change(self, owner, pid, body, delete=False):
        require(isinstance(body,dict) and type(body.get('revision')) is int, '缺少版本。',409)
        fields(body, 'revision', '' if delete else 'nodes name summary')
        with self.db(True) as db:
            p = self._read(db,owner,pid)
            require(body['revision'] == p['revision'], '版本冲突，请保留本地修改并重新加载。',409)
            if 'nodes' in body:
                needed = referenced_assets(p['nodes'], p['assets'], body['nodes'])
                p['assets'] = [json.loads(row['metadata']) for row in db.execute(
                    'SELECT id,metadata FROM dossier_assets WHERE project=? ORDER BY rowid', (pid,))
                    if row['id'] in needed]
            p.update(body)
            p.update(updated_at=stamp(), revision=p['revision']+1)
            self._snapshot(db,p)
            db.execute('UPDATE dossier_projects SET name=?,summary=?,updated_at=?,revision=?,deleted=? WHERE id=? AND owner=?',
                       (p['name'],p['summary'],p['updated_at'],p['revision'],delete,pid,owner))
        return p

    def upload(self, owner, pid, filename, mime, raw, revision):
        with self.db(True) as db:
            p = self._read(db,owner,pid)
            require(str(p['revision']) == revision, '图片上传时版本已变化。',409)
            a = asset(filename,mime,raw)
            old = db.execute('SELECT metadata FROM dossier_assets WHERE project=? AND sha256=?',
                             (pid,a['sha256'])).fetchone()
            if old:
                return json.loads(old[0])
            p['assets'].append(a)
            validate(p)
            self._insert(db,pid,a,raw)
            return a

    def binary(self, owner, aid):
        with self.db() as db:
            r = db.execute('''SELECT a.metadata,b.payload FROM dossier_assets a JOIN dossier_projects p
                ON a.project=p.id JOIN dossier_assets b ON a.project=b.project AND a.sha256=b.sha256
                WHERE p.owner=? AND a.id=? AND p.deleted=0 AND b.payload IS NOT NULL''', (owner,aid)).fetchone()
            require(r, '图片不可访问。',404)
            return json.loads(r[0]), r[1]


def demo(p):
    files = {}
    p['summary'] = '内置全组件示例 · 以下型号与参数均为演示数据'
    for index, color in enumerate(('slategray', 'steelblue', 'darkslategray', 'indigo')):
        knobs = ''.join(f'<circle cx="{x}" cy="104" r="22" fill="silver"/><path d="M{x} 85v13" stroke="black" stroke-width="3"/>' for x in range(104, 360, 96))
        raw = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 260" width="960" height="520">'
               f'<rect width="480" height="260" fill="whitesmoke"/><rect x="34" y="40" width="412" height="180" rx="20" fill="{color}"/>'
               f'{knobs}<text x="80" y="180" fill="white" font-size="21">STUDIO  /  0{index+1}</text>'
               '<circle cx="388" cy="172" r="12" fill="black" stroke="silver" stroke-width="4"/></svg>').encode()
        a = asset(f'Studio-{index+1}.svg', 'image/svg+xml', raw)
        p['assets'].append(a)
        files[a['id']] = raw

    def block(kind, **values):
        return dict(type=kind, id=uid(), **values)

    def node(title, parent, *content, flag=False):
        n = dict(id=uid(), parent=parent, position=len(p['nodes']), title=title, flag=flag,
                 tags=[], sources=[], blocks=list(content))
        p['nodes'].append(n)
        return n['id']

    items = [dict(assetId=a['id'], caption='型号 ' + letter) for letter, a in zip('ABCD', p['assets'])]
    summary = node('总结', None, block('callout', tone='info', title='调研结论', text='四款机型都支持幻象供电，主要差异在接口和独立耳返。'),
                   block('metrics', items=[dict(label='对比机型', value='4 款'), dict(label='参考起价', value='699 元'), dict(label='独立耳返', value='2 款')]))
    node('选型建议', summary, block('bullets', items=[dict(lead='双人直播', text='优先选择独立耳返。', children=[dict(text='分别调节两位主播的音量。')]), dict(text='移动直播还需核对手机直连协议。')]), flag=True)
    market = node('市场分析', None, block('chart', title='样本报价', chartType='bar', unit='元', xKey='model',
                  series=[dict(key='price', label='价格')], data=[dict(model=i['caption'], price=v) for i,v in zip(items,[699,1299,1899,2499])]))
    node('采样说明', market, block('paragraph', text='价格用于展示，实际采购前请重新询价。'))
    parent = node('桌面直播声卡', node('竞品分析', None))
    node('竞品功能对比', parent,
         block('callout', tone='info', text='四款的幻象供电均为 48V。双人直播可重点比较输入路数和独立耳返。'),
         block('metrics', items=[dict(label='对比机型', value='4 款'), dict(label='价格区间', value='699 – 2499 元'), dict(label='共同配置', value='48V')]),
         block('table', caption='核心参数对比矩阵', sortable=True, diffToggle=True,
         columns=['参数']+[x['caption'] for x in items], rows=[
             ['产品外观']+[dict(text=x['caption'], assetId=x['assetId']) for x in items],
             ['参考价格','699','1299','1899','2499'], ['麦克风输入','1 路','2 路','2 路','4 路'],
             ['独立耳返','否','是','是','否'], ['幻象供电']+['48V']*4, ['降噪','基础','双级','AI','自适应']]),
         block('gallery', caption='外观与接口', items=items), flag=True)
    node('音频链路', parent, block('mermaid', code='flowchart LR\n  A[麦克风] --> B[声卡] --> C[直播终端]'))
    node('计算依据', None, block('details', summary='展开计算公式', defaultOpen=True,
        blocks=[block('math', latex=r'P_{\mathrm{avg}}=\frac{1}{n}\sum_{i=1}^n P_i', caption='样本平均价')]))
    return files
