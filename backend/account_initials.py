"""Offline, deterministic login initials. Dictionary provenance: assets/pinyin/SOURCE.md."""
import hashlib
import json
import re
import unicodedata
from functools import lru_cache
from pathlib import Path


@lru_cache(maxsize=1)
def dictionary():
    return json.loads((Path(__file__).parent / 'assets/pinyin/initials.json').read_text())


def initials(name, subject=''):
    name = re.split(r'[（(]', name, maxsplit=1)[0].strip()
    # Family-name pronunciations override the dictionary's first general reading.
    surnames = {'曾': 'z', '单': 's', '解': 'x', '仇': 'q', '查': 'z', '区': 'o',
                '朴': 'p', '翟': 'z', '乐': 'y', '折': 's', '尉': 'y', '秘': 'b'}
    compound = {'单于': 'cy', '尉迟': 'yc', '长孙': 'zs', '万俟': 'mq'}
    result = ''
    for surname, value in compound.items():
        if name.startswith(surname):
            result, name = value, name[len(surname):]
            break
    else:
        if name[:1] in surnames:
            result, name = surnames[name[0]], name[1:]
    # Latin words contribute one initial each; Chinese characters contribute one each.
    for part in re.findall(r'[A-Za-zÀ-ž]+|[^\W\d_]', name, re.UNICODE):
        if part.isascii() or ord(part[0]) < 0x250:
            first = unicodedata.normalize('NFKD', part)[0].lower()
            result += first if 'a' <= first <= 'z' else ''
        else:
            result += dictionary().get(str(ord(part)), '')
    return result[:48] or 'user' + hashlib.sha256((subject or name).encode()).hexdigest()[:8]


def available_login(db, name, subject):
    base = initials(name, subject)
    login, suffix = base, 1
    while db.execute('SELECT 1 FROM account WHERE login=?', (login,)).fetchone():
        suffix += 1
        login = base + str(suffix)
    return login
