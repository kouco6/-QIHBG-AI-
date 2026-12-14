"""Synthetic four-card canvas, installed exclusively in tests/serve.py's disposable data."""
import json
import sqlite3
import sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))
from planning_center import PlanningCenter

fixture_path = Path(sys.argv[1])
fixture = json.loads(fixture_path.read_text())
data = Path(fixture['data'])
assert data.parent.name.startswith('v2-independent-')
with sqlite3.connect(data / 'identity.sqlite3') as db:
    account_id = db.execute("SELECT id FROM account WHERE login=?", (fixture['admin']['login'],)).fetchone()[0]
account = {'id': account_id, 'role': 'admin', 'modules': ['bg']}
store = PlanningCenter(data)
cards = []
for i, label in enumerate(['核心能力', '系统组成', '研发价值', '应用场景'], 1):
    cards.append({'id': f'card{i}', 'type': 'frame', 'label': label, 'direction': 'v', 'heightMode': 'fill',
                  'paddingCqw': 1, 'skin': {'bg': 'soft', 'borderColor': 'border', 'borderWidthPx': 1},
                  'children': [
                      {'id': f'icon{i}', 'type': 'shape', 'label': label + '矢量图', 'shapeKind': 'circle', 'iconId': 'network', 'widthCqw': 3, 'heightCqw': 3},
                      {'id': f'title{i}', 'type': 'text', 'label': label + '标题', 'text': label + '合成标题', 'pt': 16, 'bold': True},
                      {'id': f'body{i}', 'type': 'text', 'label': label + '正文', 'text': label + '合成正文，用于隔离验证文字与图标盒子同步。', 'pt': 12},
                  ]})
spec = {'engine': 'smart-box-v4', 'preset': 'custom', 'root': {
    'id': 'root', 'type': 'frame', 'direction': 'v', 'gapCqw': 1, 'children': [
        {'id': 'summary', 'type': 'banner', 'label': '核心摘要', 'semanticRole': 'summary', 'text': '合成项目的完整元素同步验收。'},
        {'id': 'row', 'type': 'frame', 'direction': 'h', 'heightMode': 'fill', 'gapCqw': 1, 'children': cards},
    ]}}
layout = store.create_smart_layout(account, {'name': '四卡片全元素同步隔离版式', 'smartSpec': spec, 'alsoActivate': True})
project = store.create_project(account, {'name': '四卡片同步隔离验收', 'preset': 'system-v4'})
section = next(s for s in project['sections'] if s['code'] == 'overview')
store.save_section(account, project['id'], section['id'], {'enabled': True, 'layoutId': layout['id'], 'contentModel': {
    'freeItems': [
        {'id': 'line1', 'kind': 'line', 'label': '独立装饰线', 'xPct': 5, 'yPct': 88, 'wPct': 20, 'hPct': 1},
        {'id': 'empty-shape', 'kind': 'shape', 'label': '独立空形状', 'xPct': 80, 'yPct': 88, 'wPct': 8, 'hPct': 5},
        {'id': 'copy1', 'kind': 'text', 'label': '同名副本', 'text': '副本甲', 'xPct': 10, 'yPct': 80, 'wPct': 15},
        {'id': 'copy2', 'kind': 'text', 'label': '同名副本', 'text': '副本乙', 'xPct': 30, 'yPct': 80, 'wPct': 15},
    ],
}})
fixture['elements'] = {'projectId': project['id'], 'sectionId': section['id'], 'layoutId': layout['id']}
fixture_path.write_text(json.dumps(fixture))
print('Synthetic four-card fixture ready')
