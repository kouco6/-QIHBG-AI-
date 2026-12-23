"""Prepare a standalone, vetted example for offline installation in a data directory."""
import argparse
import io
import re
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from research_v2 import encode, require
from research_v2_import import unpack


def prepare(raw):
    p, images = unpack(raw)
    p.update(id='example', owner='example', revision=1, name='桌面直播声卡调研',
             created_at='2026-01-01', updated_at='2026-01-01')
    require(len(p['nodes']) == 52 and len(images) == 179, '需要全量声卡示例包。')
    for index, item in enumerate(p['assets'], 1):
        item['filename'] = f"image-{index}." + item['mime'].split('/')[1].split('+')[0]
    data = encode(p)
    require(not re.search(r'file:|/Users/|localhost|127\.0\.0\.1|/platform/|password|access.token|api.key|@', data, re.I),
            '发现本机路径或疑似敏感信息，请先人工脱敏。')
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED) as package:
        package.writestr('dossier.json', data)
        for aid, payload in images.items():
            package.writestr('assets/' + aid, payload)
    result = out.getvalue()
    unpack(result)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('source', type=Path)
    parser.add_argument('directory', type=Path)
    args = parser.parse_args()
    example = prepare(args.source.read_bytes())
    with (args.directory / 'soundcard.dossier.zip').open('xb') as file:
        file.write(example)
