"""Version 1 of the scorecard document. The two comparison modes never share rows."""
import math
import re
from uuid import uuid4


class ScorecardError(Exception):
    def __init__(self, message, status=422):
        super().__init__(message)
        self.status = status


def check(condition, message='跑分表内容无效。', status=422):
    if not condition:
        raise ScorecardError(message, status)


def text(value, limit=120, optional=False):
    check(isinstance(value, str) and len(value) <= limit and (optional or value.strip())
          and '\0' not in value, f'请检查文本内容，最多 {limit} 个字符。')
    return value.strip()


def shape(value, keys, optional=''):
    required = set(keys.split())
    check(type(value) is dict and required <= set(value) <= required.union(optional.split()), '字段缺失或包含不支持的字段。')


def blank(mode):
    def section(name):
        return {'id': uuid4().hex, 'name': name, 'rows': []}
    return dict(mode=mode, weights=dict(控标=5, 应标=3, 常规=1),
                single=dict(vendors=[], sections=[section('单品')]),
                system=dict(vendors=[], sections=[section('子系统 1')]))


def entities(items, limit):
    check(isinstance(items, list) and len(items) <= limit, f'列表上限为 {limit} 项。')
    ids = set()
    for item in items:
        check(isinstance(item, dict) and isinstance(item.get('id'), str)
              and re.fullmatch('[a-f0-9]{32}', item['id']) and item['id'] not in ids, '标识无效或重复。')
        ids.add(item['id'])
        text(item.get('name'))
    return ids


def number(n):
    return type(n) in (float, int) and -1e12 <= n <= 1e12 and math.isfinite(n)


def points(n, maximum=10):
    check(number(n) and 0 <= n <= maximum and round(n, 1) == n, f'分数须在 0 到 {maximum} 之间，最多一位小数。')


def validate_row(row, vendors, weights):
    shape(row, 'id name parent kind category unit rule low high cells')
    kind = row['kind']
    check(kind in ('功能', '性能', 'AI智慧力') and row['category'] in tuple(weights))
    text(row['unit'], 24, True)
    rule = row['rule']
    check(rule in ('手动', '越大越好', '越小越好', '≥', '≤') and (kind == '性能' or rule == '手动'))
    check(number(row['low']) and number(row['high']))
    if rule in ('越大越好', '越小越好'):
        check(row['low'] < row['high'], '上限必须大于下限。')
    cells = row['cells']
    check(isinstance(cells, dict) and cells.keys() <= vendors, '竞品不存在。')
    for cell in cells.values():
        shape(cell, 'value score note', 'category evidence')
        check(cell.get('category', row['category']) in tuple(weights))
        text(cell.get('evidence', ''), 2000, True)
        text(cell['note'], 2000, True)
        v = cell['value']
        if kind == '性能':
            check(v is None or number(v), '请输入有效的性能数值。')
        else:
            check(v in ('具备', '部分具备', '不具备', '不确定'))
        if cell['score'] is not None:
            check(kind == '性能' or v == '部分具备')
            points(cell['score'], 10 if kind == '性能' else weights[cell.get('category', row['category'])])


def validate_settings(section, vendors):
    shape(section, 'id name rows', 'profiles levels')
    profiles = section.get('profiles', {})
    check(isinstance(profiles, dict) and profiles.keys() <= vendors)
    for profile in profiles.values():
        shape(profile, '', 'model image bid cost ecommerce sales technology')
        for key, value in profile.items():
            text(value, 3000000 if key == 'image' else 100 if key == 'model' else 2000, key != 'image')
    levels = section.get('levels', {})
    check(isinstance(levels, dict) and levels.keys() <= {'功能', '性能', 'AI智慧力'})
    for subset in levels.values():
        check(type(subset) is list and 1 <= len(subset) <= 5
              and all(type(i) is int and 1 <= i <= 5 for i in subset)
              and len(set(subset)) == len(subset), '每个维度至少选择一个计分层级。')


def validate(doc):
    shape(doc, 'mode weights single system')
    check(doc['mode'] in ('single', 'system'))
    shape(doc['weights'], '控标 应标 常规')
    for value in doc['weights'].values():
        points(value)
    for mode in ('single', 'system'):
        group = doc[mode]
        shape(group, 'vendors sections', 'treeWidth defaultState')
        if 'treeWidth' in group:
            check(type(group['treeWidth']) is int and 200 <= group['treeWidth'] <= 600)
        check(group.get('defaultState', '不确定') in ('具备', '部分具备', '不具备', '不确定'))
        vendors = entities(group['vendors'], 60)
        for item in group['vendors']:
            shape(item, 'id name model ours', 'logo width')
            if 'logo' in item:
                text(item['logo'], 3000000)
            if 'width' in item:
                check(type(item['width']) is int and 144 <= item['width'] <= 600)
            text(item['model'], 100, True)
            check(type(item['ours']) is bool)
        check(sum(v['ours'] for v in group['vendors']) == int(bool(vendors)), '请选择一家作为我方。')
        sections = group['sections']
        check(entities(sections, 1 if mode == 'single' else 50), '请保留至少一个分组。')
        seen = set()
        for section in sections:
            validate_settings(section, vendors)
            ids = entities(section['rows'], 3000)
            check(not seen.intersection(ids))
            seen.update(ids)
            check(len(seen) <= 3000, '每种模式最多 3000 项指标。')
            # Preorder means a parent must still be on the current ancestor path.
            path = []
            for row in section['rows']:
                validate_row(row, vendors, doc['weights'])
                parent = row['parent']
                if parent is None:
                    path = []
                else:
                    check((parent, row['kind']) in path, '父项不在当前分组或层级无效。')
                    path = path[:path.index((parent, row['kind'])) + 1]
                check(len(path) < 5, '指标最多五级。')
                path.append((row['id'], row['kind']))
    return doc
