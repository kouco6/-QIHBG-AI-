"""Binary dossier transport. No extraction to the filesystem."""
import io
import stat
import zipfile
import zlib

from research_v2 import (ARCHIVE, BODY, IMAGE, TOTAL, DossierError, asset, decode,
                         encode, require, uid, validate)


def remap(p, refs):
    ids = {node['id']: uid() for node in p['nodes']}
    def visit(items):
        for b in items:
            b['id'] = uid()
            if b['type'] == 'details':
                visit(b['blocks'])
    for node in p['nodes']:
        node.update(id=ids[node['id']], parent=ids.get(node['parent']))
        visit(node['blocks'])
    assets = {a['id']: uid() for a in p['assets']}
    for a in p['assets']:
        a['id'] = assets[a['id']]
    for ref in refs:
        ref['assetId'] = assets[ref['assetId']]
    return assets


def unpack(raw):
    require(len(raw) <= ARCHIVE, '压缩包超过 128 MiB。', 413)
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            names = z.namelist()
            require('dossier.json' in names and len(set(names)) == len(names) <= 5000,
                    '缺少 dossier.json 或存在重复、过多文件。')
            require(sum(i.file_size for i in z.infolist()) <= TOTAL, '解压总计超过 150 MiB。', 413)
            for i in z.infolist():
                require(i.filename == i.orig_filename and not stat.S_ISLNK(i.external_attr >> 16)
                        and i.compress_type in (0, 8) and not i.flag_bits & 1, '不支持的压缩包条目。')
                require(i.file_size <= (BODY if i.filename == 'dossier.json' else IMAGE), '单文件超限。', 413)
            p = decode(z.read('dossier.json'))
            refs = validate(p)
            expected = {'assets/' + a['id'] for a in p['assets']}
            require(set(names) == expected | {'dossier.json'}, '附件路径或文件清单不符。')
            payloads = {}
            for a in p['assets']:
                buf = z.read('assets/' + a['id'])
                check = asset(a['filename'], a['mime'], buf)
                require(check['size'] == a['size'] and check['sha256'] == a['sha256'], '附件校验失败。')
                payloads[a['id']] = buf
    except (zipfile.BadZipFile, zlib.error, ValueError, EOFError, RuntimeError, OSError) as exc:
        raise DossierError('无法读取调研压缩包。') from exc
    ids = remap(p, refs)
    return p, {ids[k]: v for k,v in payloads.items()}


def import_archive(store, owner, raw):
    p, files = unpack(raw)
    return store.create(owner, p['name'], imported=(p, files))


def export_archive(store, owner, pid):
    p = store.get(owner, pid)
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr('dossier.json', encode(p))
        for a in p['assets']:
            z.writestr('assets/' + a['id'], store.binary(owner, a['id'])[1])
    require(out.tell() <= ARCHIVE, '导出包超过 128 MiB。', 413)
    return out.getvalue()
