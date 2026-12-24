"""Fictional, editable comparison. The regular scorecard engine computes all points."""
import base64
import json
from pathlib import Path
from uuid import uuid4

from scorecard_document import blank

ASSETS = Path(__file__).parent / 'assets' / 'scorecard'
# Columns follow the same five vendors in both modes. Our product comes first.
STATES = {'+':'具备', '~':'部分具备', '-':'不具备', '?':'不确定'}


def _section(name, vendors, groups, smart, performance):
    rows = []

    def add(label, kind, category, values, parent=None, unit='', rule='手动', low=0, high=0):
        cells = {}
        for vendor, value in zip(vendors, values, strict=True):
            manual = kind == '性能' and rule == '手动'
            note = ''
            if kind != '性能':
                note = {'+':'可直接演示', '~':'需配合外部软件，按部分具备计分',
                        '-':'原生功能缺失，需另配设备', '?':'资料不足，待复测'}[value]
                value = STATES[value]
            elif manual:
                note = '五名试听员评分均值，采用手动分'
            cells[vendor['id']] = dict(value=value, score=value if manual else None, note=note,
                evidence=f"模拟测试 · {vendor['model']} · {label} · {value}{unit}")
        key = uuid4().hex
        rows.append(dict(id=key, name=label, kind=kind, parent=parent, category=category,
                         unit=unit, rule=rule, low=low, high=high, cells=cells))
        return key

    for kind, entries in [('功能', groups), ('AI智慧力', smart)]:
        for label, values, children in entries:
            parent = add(label, kind, '常规', values)
            for title, category, states in children:
                add(title, kind, category, states, parent)
    for label, unit, rule, low, high, values in performance:
        add(label, '性能', '应标', values, unit=unit, rule=rule, low=low, high=high)
    return dict(id=uuid4().hex, name=name, rows=rows, levels={'功能':[2], 'AI智慧力':[2], '性能':[1]})


def soundcard():
    data = json.loads((ASSETS / 'soundcard.json').read_text(encoding='utf-8'))
    features, smart, performance = data['features'], data['smart'], data['performance']
    doc = blank('single')
    profiles = {}
    for i, (brand, model, price, cost, sales, technology) in enumerate(data['products']):
        image = (ASSETS / (model + '.png')).read_bytes()
        key = uuid4().hex
        doc['single']['vendors'].append(dict(id=key, name=brand, model=model, ours=i == 0))
        doc['system']['vendors'].append(dict(id=uuid4().hex, name=brand, model=model+' 直播套装', ours=i == 0))
        profiles[key] = dict(model=model, image='data:image/png;base64,'+base64.b64encode(image).decode(),
                             bid=str(price-100), cost=str(cost), ecommerce=str(price),
                             sales='虚构样本 · '+sales, technology=technology)
    card = _section('单品', doc['single']['vendors'], features, smart, performance)
    card['profiles'] = profiles
    doc['single']['sections'] = [card]
    system = doc['system']
    system['sections'] = [
        _section('采集与监听', system['vendors'], (features[0], features[2]), (), performance[:4]),
        _section('混音与处理', system['vendors'], features[3:5], smart[:1], performance[10:12]),
        _section('推流与助播', system['vendors'], (features[1], features[5]), smart[1:], performance[12:14]),
    ]
    return doc
