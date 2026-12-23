"""Image payloads travel with a document. Snapshots store project-local immutable keys."""
import base64
import hashlib
import re

from scorecard_document import check

IMAGE_LIMIT = 2 * 1024 * 1024
TOTAL_LIMIT = 16 * 1024 * 1024


def images(doc):
    for mode in ('single', 'system'):
        group = doc[mode]
        for vendor in group['vendors']:
            if vendor.get('logo'):
                yield vendor, 'logo'
        for section in group['sections']:
            for profile in section.get('profiles', {}).values():
                if profile.get('image'):
                    yield profile, 'image'


def extract(doc):
    assets = {}
    size = 0
    for obj, key in images(doc):
        header, _, encoded = obj[key].partition(',')
        match = re.fullmatch('data:(image/(png|jpeg));base64', header)
        check(match, '图片仅支持 PNG 和 JPEG。')
        data = base64.b64decode(encoded, validate=True)
        size += len(data)
        check(len(data) <= IMAGE_LIMIT and size <= TOTAL_LIMIT, '单张图片最多 2 MB，整表最多 16 MB。', 413)
        if match[2] == 'png':
            valid = data.startswith(b'\x89PNG\r\n\x1a\n\0\0\0\rIHDR') and data.endswith(b'IEND\xaeB\x60\x82')
        else:
            # Some cameras pad the JPEG after EOI. Keep all bytes for hashing and quota.
            valid = data.startswith(b'\xff\xd8\xff') and data.rstrip(b'\0').endswith(b'\xff\xd9')
        check(valid, '图片格式与内容不符。')
        digest = hashlib.sha256(data).hexdigest()
        obj[key] = digest
        assets[digest] = (match[1], data)
    return assets


def hydrate(db, pid, doc):
    for obj, key in images(doc):
        asset = db.execute('SELECT mime,data FROM scorecard_assets WHERE project=? AND id=?',
                           (pid, obj[key])).fetchone()
        check(asset, '历史图片缺失，请核对备份。', 503)
        obj[key] = 'data:' + asset['mime'] + ';base64,' + base64.b64encode(asset['data']).decode()
    return doc
