"""Blank project schemas and validation, separate from immutable template samples."""
import copy
import json
import re
from pathlib import Path
from planning_templates import validators

ROOT = Path(__file__).resolve().parents[1]
CHECKS = validators(ROOT / 'backend/template-contract')


def blank_content(samples, name):
    d = copy.deepcopy(samples)
    d['DIM-01']['cards'] = {}
    d['DIM-01']['groups'] = []
    for col in d['DIM-01']['cols']:
        col['name'] = ''
    d['DIM-02'] = {'enabled': {'large': True, 'scenes': True}, 'largeName': '', 'largeImage': '', 'systems': [], 'scenes': []}
    d['DIM-03'] = {'format': 'v5', 'rows': []}
    d['DIM-04'] = {'format': 'v1.1', 'rows': [], 'analysis': {}, 'evidence': {}}
    five = d['DIM-05']
    five.update(subject=name, report_key='', research_date='', inventory=[], highlight_features=[], comparisons=[])
    five['scope'] = {'products': [{'key':p['key'],'name':'','label':''} for p in five['scope']['products']], 'study_basis': '', 'external_competitor': ''}
    five['architecture'] = {'pillars': []}
    five['stats'] = {'module_count': 0, 'researched_feature_count': 0, 'product_family_count': 0, 'status_count_by_product': {}, 'caveat': ''}
    d['DIM-06'].update(rows=[], merges=[])
    d['DIM-06'].pop('rowHeights', None)
    d['DIM-07']['rows'] = []
    d['DIM-08'] = {'product': name, 'ownCost': 0, 'competitors': [], 'bom': []}
    d['DIM-09'] = {'topics': [], 'points': []}
    d['DIM-10'] = {'original': [], 'topics': []}
    d['DIM-11'] = {'products': []}
    d['DIM-12']['product'] = name
    d['DIM-12']['values'] = ['' if field['type'] != 'state' else 'pending' for field in d['DIM-12']['fields']]
    return d


def validate(dim, value, release=False):
    if not isinstance(value, dict):
        return [f'{dim}：内容结构无效']
    try:
        raw = json.dumps(value, allow_nan=False)
    except (ValueError, TypeError):
        return [f'{dim}：内容不能保存']
    if len(raw.encode()) > 12 * 1024 * 1024:
        return [f'{dim}：内容过大，请缩小图片']
    def safe(v, depth=0):
        if depth > 24:
            return False
        if isinstance(v, dict):
            return len(v) <= 4000 and all(isinstance(k, str) and k not in ('__proto__', 'prototype', 'constructor') and safe(x, depth+1) for k,x in v.items())
        if isinstance(v, list):
            return len(v) <= 4000 and all(safe(x, depth+1) for x in v)
        if isinstance(v, str):
            return len(v) <= (800000 if v.startswith('data:image/') else 10000)
        return v is None or type(v) in (str, bool, int, float)
    if not safe(value):
        return [f'{dim}：字段结构不允许']
    n = int(dim[-2:])
    if n <= 4 or n == 6:
        fn = CHECKS['valid_dim01_snapshot'] if n == 1 else CHECKS[f'valid_dim{n:02}_v1_snapshot'] if n == 2 else CHECKS[f'valid_dim{n:02}_snapshot'] if n in (3,4) else lambda v: CHECKS['valid_dim_multi_snapshot'](dim,v)
        try:
            valid = fn(value)
        except (TypeError, KeyError, ValueError):
            valid = False
        if not valid:
            return [f'{dim}：字段不符合固定架构']
    else:
        sample = json.loads((ROOT / 'baseline/samples' / f'dim{n:02}.json').read_text())
        if set(value) != set(sample):
            return [f'{dim}：顶层字段不符合固定架构']
        if n in (7,12) and value.get('fields') != sample['fields']:
            return [f'{dim}：固定字段不可修改']
        if n == 12 and (value.get('groups') != sample['groups'] or value.get('categories') != sample['categories'] or len(value.get('values',[])) != 18):
            return [f'{dim}：指标架构不可修改']
        if n == 5:
            scope=value.get('scope')
            if not isinstance(scope,dict) or set(scope)!=set(sample['scope']) or not isinstance(scope.get('products'),list) or len(scope['products'])>100:
                return [dim+'/产品定义：字段架构无效']
            products=scope['products']
            if any(not isinstance(p,dict) or set(p)!={'key','name','label'} or not isinstance(p['key'],str) or not 1<=len(p['key'])<=120 or not isinstance(p['name'],str) or not isinstance(p['label'],str) for p in products):
                return [dim+'/产品定义：请保留产品标识、名称和显示名称']
            if len({p['key'] for p in products})!=len(products):
                return [dim+'/产品定义：产品标识重复']
        def shape(actual, model, path=()):
            if isinstance(model, dict):
                if n==5 and path[-1:]==('products',):
                    ids={p.get('key') for p in value.get('scope',{}).get('products',[]) if isinstance(p,dict)}
                    return isinstance(actual,dict) and set(actual)==ids and all(shape(v,next(iter(model.values())),path+('product',)) for v in actual.values())
                return isinstance(actual,dict) and set(actual)==set(model) and all(shape(actual[k],v,path+(k,)) for k,v in model.items())
            if isinstance(model, list):
                if not isinstance(actual,list):
                    return False
                if not model:
                    return not actual
                if all(not isinstance(x,(list,dict)) for x in model):
                    return len(actual)==len(model) and all(shape(a,b,path+(i,)) for i,(a,b) in enumerate(zip(actual,model)))
                return all(shape(item,model[0],path+(i,)) for i,item in enumerate(actual))
            return type(actual) is type(model)
        collections = {5:['inventory','highlight_features','comparisons'],7:['rows'],8:['competitors','bom'],9:['topics','points'],10:['original','topics'],11:['products']}
        for key in collections.get(n,[]):
            if not shape(value.get(key),sample[key],(key,)):
                return [f'{dim}/{key}：条目字段不符合固定架构']
        def check_values(v,path=''):
            if isinstance(v,dict):
                for k,item in v.items():
                    where=path+'/'+k
                    if k in ('price','unit','count','ownCost') and (type(item) not in (int,float) or item<0):
                        return where+'：金额或数量无效'
                    if k=='s' and item not in ('full','low','high','none'):
                        return where+'：应标状态无效'
                    if k=='imageUrl' and item and not re.fullmatch(r'data:image/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+',item):
                        return where+'：请使用本机图片'
                    if k=='svg' and item:
                        return where+'：项目图片不能包含可执行矢量代码'
                    error=check_values(item,where)
                    if error:return error
            elif isinstance(v,list):
                for i,item in enumerate(v):
                    error=check_values(item,path+f'/第{i+1}条')
                    if error:return error
            return ''
        error=check_values(value)
        if error:return [dim+error]
        if n==12 and any(field['type']=='state' and value['values'][i] not in ('yes','no','pending') for i,field in enumerate(value['fields'])):
            return [dim+'：规划状态不在允许范围']
    if not release:
        return []
    errors = []
    if n == 1 and not CHECKS['valid_dim01_snapshot'](value, release=True):
        errors.append('矩阵/产品：请填写分类、卡片必填字段及至少一项产品内容')
    elif n == 2 and not CHECKS['valid_dim02_v1_release'](value):
        errors.append('场景：请完成启用章节的场景名、主图、系统和设备等必填项')
    elif n in (3,4,6,7):
        rows = value.get('rows', [])
        if not rows:
            errors.append('记录表：请至少新增一条有效记录')
        fields = {3: ['name','grade','expiry','owned','difficulty','barrier'],4:['name','source','maturity','leading','barrier','value','company','industry'],6:['functional','design'],7:value.get('fields',[])}[n]
        for i,row in enumerate(rows):
            for field in fields:
                if n == 4 and field == 'company' and row.get('aiInitial') and not row.get('companyTouched'):
                    continue
                if not isinstance(row.get(field), str) or not row[field].strip():
                    errors.append(f'第{i+1}条/{field}：必填')
    elif n == 5:
        if not value['scope']['products'] or any(not p['name'].strip() for p in value['scope']['products']):
            errors.append('产品定义：请至少维护一款产品，并填写各产品名称')
        if not value.get('inventory'):
            errors.append('功能清单：请至少新增一个功能模块')
        for i,module in enumerate(value.get('inventory',[])):
            if not module.get('module_name','').strip() or not module.get('features'):
                errors.append(f'功能模块第{i+1}项：请填写模块名及至少一项功能')
            for j,feature in enumerate(module.get('features',[])):
                if not feature.get('feature_name','').strip():
                    errors.append(f'模块{i+1}/功能{j+1}：功能名称必填')
    elif n == 8 and not value.get('bom'):
        errors.append('材料BOM：请至少新增一条物料')
    elif n == 9 and not value.get('topics'):
        errors.append('原始参数：请至少新增一个主题')
    elif n == 10 and not value.get('original'):
        errors.append('原始参数：请至少新增一条参数')
    elif n == 11 and not value.get('products'):
        errors.append('外观画廊：请至少新增一款产品')
    elif n == 12:
        for i,field in enumerate(value['fields']):
            v = value['values'][i]
            if field['type'] == 'state' and v not in ('yes','no') or field['type'] != 'state' and (not isinstance(v,str) or not v.strip()):
                errors.append(f'{field["label"]}：尚未选择或填写')
    required = {8: {'bom':['name']},9:{'topics':['title']},10:{'original':['req']},11:{'products':['name','model','kind','imageUrl']}}
    for collection,fields in required.get(n,{}).items():
        for i,row in enumerate(value.get(collection,[])):
            for field in fields:
                if not isinstance(row.get(field),str) or not row[field].strip():
                    errors.append(f'{collection}/第{i+1}条/{field}：必填')
    return [f'{dim}/{e}' for e in errors]
