"""Multiple immutable Planning Center directory templates with separate drafts and explicit activation.

Stored inside data/planning-center.sqlite3 so project instantiation, layout validation,
and section catalog aggregation share one atomic SQLite database.
Existing planning-center projects keep their own copied pc_sections; template edits never rewrite them.
"""
import copy
import json
import os
import re
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from planning_center_template import SYSTEM_V4_SECTIONS, build_preset_sections

PREFIX = '/platform/v2/planning-directory-templates'
MAX_SECTIONS = 200
MAX_BYTES = 4 * 1024 * 1024
ALLOWED_ENGINES = {'frame', 'fixed', 'fixed-form', 'dynamic'}
ALLOWED_MODES = {'slots', 'rich', 'table'}


class PlanningDirectoryTemplateError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def stamp():
    return datetime.now(timezone.utc).isoformat()


def new_id():
    return secrets.token_hex(16)


def _clean(value, label, low, high, blank=False):
    if value is None and blank:
        value = ''
    if not isinstance(value, str) or not low <= len(value.strip()) <= high:
        raise PlanningDirectoryTemplateError(
            f'请填写{label}（{low}至{high}字）。' if low else f'{label}不能超过{high}字。',
            422,
        )
    return value.strip()


def _sanitize_code(raw, used):
    text = str(raw or '').strip()
    text = re.sub(r'[^A-Za-z0-9_-]+', '-', text).strip('-_')[:64]
    if not text or text in used:
        base = text or 'custom'
        while True:
            cand = f'{base[:48]}-{secrets.token_hex(4)}'
            if cand not in used:
                return cand
    return text


def _normalize_table(raw):
    if raw is None or raw == {}:
        return None
    if not isinstance(raw, dict):
        return None
    headers = raw.get('headers')
    rows = raw.get('rows')
    if not isinstance(headers, list) or not all(isinstance(h, str) for h in headers):
        return None
    clean_rows = []
    if isinstance(rows, list):
        for r in rows[:200]:
            if isinstance(r, list):
                clean_rows.append([str(c) if c is not None else '' for c in r[:30]])
    return {'headers': [h.strip() for h in headers[:30]], 'rows': clean_rows}


def _clean_str_list(raw, limit=60):
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw[:limit]:
        if isinstance(item, str) and item.strip():
            out.append(item.strip()[:120])
    return out


def normalize_sections(raw):
    """Validate and normalize an ordered list of chapter-grouped planning directory pages."""
    if not isinstance(raw, list) or not 1 <= len(raw) <= MAX_SECTIONS:
        raise PlanningDirectoryTemplateError(f'目录模版须包含 1 至 {MAX_SECTIONS} 页。', 422)
    used_ids = set()
    used_codes = set()
    out = []
    for idx, item in enumerate(raw):
        if not isinstance(item, dict):
            raise PlanningDirectoryTemplateError(f'第 {idx + 1} 页数据结构无效。', 422)
        sid = str(item.get('id') or '').strip()
        if not sid or len(sid) > 64 or sid in used_ids:
            sid = new_id()
        used_ids.add(sid)

        chapter = _clean(item.get('chapter'), '所属章节', 1, 80)
        title = _clean(item.get('title'), '页面标题', 1, 120)
        code = _sanitize_code(item.get('code'), used_codes)
        used_codes.add(code)

        enabled = bool(item.get('enabled', True))
        required = bool(item.get('required', False))
        if required:
            enabled = True

        page_engine = str(item.get('pageEngine') or 'dynamic').strip()
        if page_engine not in ALLOWED_ENGINES:
            page_engine = 'dynamic'

        editor_mode = str(item.get('editorMode') or 'rich').strip()
        if editor_mode not in ALLOWED_MODES:
            editor_mode = 'rich'

        layout_type = str(item.get('layoutType') or 'hero-summary').strip()[:64] or 'hero-summary'
        default_layout_id = str(item.get('defaultLayoutId') or '').strip()[:128]
        guidance = _clean(item.get('guidance', ''), '本页表达目标与填写说明', 0, 2000, True)
        v4_ref = str(item.get('v4SlideRef') or '').strip()[:32]
        default_table = _normalize_table(item.get('defaultTable'))
        ai_fields = _clean_str_list(item.get('aiFieldSchema'))
        keywords = _clean_str_list(item.get('researchKeywords'))

        entry = {
            'id': sid,
            'chapter': chapter,
            'code': code,
            'title': title,
            'enabled': enabled,
            'required': required,
            'pageEngine': page_engine,
            'editorMode': editor_mode,
            'layoutType': layout_type,
            'defaultLayoutId': default_layout_id,
            'guidance': guidance,
            'v4SlideRef': v4_ref,
            'aiFieldSchema': ai_fields,
            'researchKeywords': keywords,
        }
        if default_table is not None:
            entry['defaultTable'] = default_table
        out.append(entry)

    if len(json.dumps(out, ensure_ascii=False).encode('utf-8')) > MAX_BYTES:
        raise PlanningDirectoryTemplateError('目录模版内容过大，请精简后重试。', 422)
    return out


def section_stats(sections):
    chapters = []
    seen = set()
    enabled = 0
    for s in sections:
        ch = s.get('chapter') or ''
        if ch and ch not in seen:
            seen.add(ch)
            chapters.append(ch)
        if s.get('enabled', True):
            enabled += 1
    return len(sections), enabled, len(chapters)


def _preset_to_sections(preset_id):
    raw = build_preset_sections(preset_id)
    prepared = []
    for idx, sec in enumerate(raw):
        item = copy.deepcopy(sec)
        item['id'] = f'builtin_{preset_id}_{idx + 1:02d}_{item["code"]}'
        item.setdefault('defaultLayoutId', '')
        prepared.append(item)
    return normalize_sections(prepared)


def ensure_directory_template_schema(db):
    """Idempotently create directory template tables and seed built-in V4.0 & Compact templates."""
    for stmt in (
        '''CREATE TABLE IF NOT EXISTS pc_dir_templates(
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            enabled INTEGER NOT NULL DEFAULT 0,
            is_default INTEGER NOT NULL DEFAULT 0,
            active_version_id TEXT,
            revision INTEGER NOT NULL DEFAULT 1,
            builtin INTEGER NOT NULL DEFAULT 0,
            preset_key TEXT NOT NULL DEFAULT '',
            created TEXT NOT NULL,
            updated TEXT NOT NULL,
            actor TEXT NOT NULL
        )''',
        '''CREATE TABLE IF NOT EXISTS pc_dir_template_versions(
            id TEXT PRIMARY KEY,
            template_id TEXT NOT NULL REFERENCES pc_dir_templates(id) ON DELETE CASCADE,
            version TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            sections_json TEXT NOT NULL,
            section_count INTEGER NOT NULL,
            enabled_count INTEGER NOT NULL,
            chapter_count INTEGER NOT NULL,
            created TEXT NOT NULL,
            actor TEXT NOT NULL,
            UNIQUE(template_id, version)
        )''',
        '''CREATE TABLE IF NOT EXISTS pc_dir_template_drafts(
            template_id TEXT PRIMARY KEY REFERENCES pc_dir_templates(id) ON DELETE CASCADE,
            base_version_id TEXT,
            sections_json TEXT NOT NULL,
            revision INTEGER NOT NULL DEFAULT 1,
            updated TEXT NOT NULL,
            actor TEXT NOT NULL
        )''',
        '''CREATE TABLE IF NOT EXISTS pc_dir_template_events(
            id TEXT PRIMARY KEY,
            template_id TEXT NOT NULL,
            action TEXT NOT NULL,
            previous_version TEXT,
            next_version TEXT,
            note TEXT NOT NULL DEFAULT '',
            actor TEXT NOT NULL,
            created TEXT NOT NULL
        )''',
        '''CREATE TABLE IF NOT EXISTS pc_dir_meta(
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )''',
    ):
        db.execute(stmt)
    if db.execute("SELECT value FROM pc_dir_meta WHERE key='builtin_seeded'").fetchone():
        return
    if db.execute('SELECT 1 FROM pc_dir_templates LIMIT 1').fetchone():
        db.execute("INSERT OR REPLACE INTO pc_dir_meta(key, value) VALUES('builtin_seeded', '1')")
        return

    now = stamp()
    seeds = [
        (
            'system-v4',
            '系统企划 V4.0',
            '严格对齐《系统企划模板 V4.0》00 卷首至 07 卷尾共 52 个标准板块（含 6 大章过渡页，默认纳入 35 页、17 页按需开启）。',
            1,
            1,
            'system-v4',
            '1.0',
            '内置系统企划 V4.0 标准目录初始化',
        ),
        (
            'compact-single',
            '精简单品快报',
            '聚焦概述、市场、竞品、功能、性能、场景、营销与研发成本的 12 页核心干货目录。',
            1,
            0,
            'compact-single',
            '1.0',
            '内置精简单品快报目录初始化',
        ),
    ]
    for tid, name, desc, enabled, is_default, preset_key, ver, note in seeds:
        sections = _preset_to_sections(preset_key)
        total, en_cnt, ch_cnt = section_stats(sections)
        vid = new_id()
        db.execute(
            '''INSERT INTO pc_dir_templates(id,name,description,enabled,is_default,active_version_id,revision,builtin,preset_key,created,updated,actor)
               VALUES(?,?,?,?,?,?,1,1,?,?,?,?)''',
            (tid, name, desc, enabled, is_default, vid, preset_key, now, now, '系统初始化'),
        )
        db.execute(
            '''INSERT INTO pc_dir_template_versions(id,template_id,version,note,sections_json,section_count,enabled_count,chapter_count,created,actor)
               VALUES(?,?,?,?,?,?,?,?,?,?)''',
            (vid, tid, ver, note, json.dumps(sections, ensure_ascii=False), total, en_cnt, ch_cnt, now, '系统初始化'),
        )
        db.execute(
            '''INSERT INTO pc_dir_template_events(id,template_id,action,previous_version,next_version,note,actor,created)
               VALUES(?,?,?,?,?,?,?,?)''',
            (new_id(), tid, 'init', None, ver, note, '系统初始化', now),
        )
    db.execute("INSERT OR REPLACE INTO pc_dir_meta(key, value) VALUES('builtin_seeded', '1')")


def resolve_directory_template_for_project(db, template_id=None, preset=None):
    """Resolve sections + provenance metadata for creating a new planning center project.

    Returns dict: {template_id, template_name, template_version, preset, sections}.
    """
    ensure_directory_template_schema(db)
    raw_tid = str(template_id or '').strip()
    raw_preset = str(preset or '').strip()

    if raw_tid == 'blank' or (not raw_tid and raw_preset == 'blank'):
        return {
            'template_id': '',
            'template_name': '空白企划',
            'template_version': '',
            'preset': 'blank',
            'sections': build_preset_sections('blank'),
        }

    row = None
    if raw_tid:
        row = db.execute('SELECT * FROM pc_dir_templates WHERE id=?', (raw_tid,)).fetchone()
        if not row or not row['enabled'] or not row['active_version_id']:
            raise PlanningDirectoryTemplateError('所选企划目录模版不可用或已停用，请重新选择。', 422)
    elif raw_preset:
        row = db.execute(
            'SELECT * FROM pc_dir_templates WHERE (id=? OR preset_key=?) AND enabled=1 AND active_version_id IS NOT NULL',
            (raw_preset, raw_preset),
        ).fetchone()
        if not row:
            if raw_preset in ('system-v4', 'compact-single'):
                return {
                    'template_id': '',
                    'template_name': '系统企划 V4.0' if raw_preset == 'system-v4' else '精简单品快报',
                    'template_version': '',
                    'preset': raw_preset,
                    'sections': build_preset_sections(raw_preset),
                }
            raise PlanningDirectoryTemplateError('企划模板预设无效。', 422)
    else:
        row = db.execute(
            'SELECT * FROM pc_dir_templates WHERE is_default=1 AND enabled=1 AND active_version_id IS NOT NULL'
        ).fetchone()
        if not row:
            row = db.execute(
                'SELECT * FROM pc_dir_templates WHERE enabled=1 AND active_version_id IS NOT NULL ORDER BY updated DESC LIMIT 1'
            ).fetchone()
        if not row:
            return {
                'template_id': '',
                'template_name': '空白企划',
                'template_version': '',
                'preset': 'blank',
                'sections': build_preset_sections('blank'),
            }

    version = db.execute(
        'SELECT * FROM pc_dir_template_versions WHERE id=? AND template_id=?',
        (row['active_version_id'], row['id']),
    ).fetchone()
    if not version:
        raise PlanningDirectoryTemplateError('所选企划目录模版生效版本缺失。', 422)
    return {
        'template_id': row['id'],
        'template_name': row['name'],
        'template_version': version['version'],
        'preset': row['preset_key'] or row['id'],
        'sections': json.loads(version['sections_json']),
    }


def build_dynamic_section_catalog(db):
    """Merge sections from enabled directory templates (default first) with canonical V4.0 fallback."""
    ensure_directory_template_schema(db)
    rows = db.execute(
        '''SELECT t.id, t.is_default, v.sections_json
           FROM pc_dir_templates t
           JOIN pc_dir_template_versions v ON v.id = t.active_version_id
           WHERE t.enabled = 1 AND t.active_version_id IS NOT NULL
           ORDER BY t.is_default DESC, t.updated DESC'''
    ).fetchall()

    catalog = []
    seen_codes = set()

    def add_item(sec):
        code = str(sec.get('code') or '').strip()
        if not code or code in seen_codes:
            return
        seen_codes.add(code)
        catalog.append({
            'chapter': sec.get('chapter', ''),
            'code': code,
            'title': sec.get('title', ''),
            'layoutType': sec.get('layoutType', 'hero-summary'),
            'required': bool(sec.get('required', False)),
            'defaultEnabled': bool(sec.get('enabled', True)),
            'pageEngine': sec.get('pageEngine', 'dynamic'),
            'editorMode': sec.get('editorMode', 'rich'),
            'v4SlideRef': sec.get('v4SlideRef', ''),
            'guidance': sec.get('guidance', ''),
            'defaultLayoutId': sec.get('defaultLayoutId', ''),
        })

    for r in rows:
        try:
            sections = json.loads(r['sections_json'])
        except ValueError:
            continue
        if isinstance(sections, list):
            for s in sections:
                if isinstance(s, dict):
                    add_item(s)

    for s in SYSTEM_V4_SECTIONS:
        add_item(s)
    return catalog


class PlanningDirectoryTemplates:
    def __init__(self, data, lock):
        data = Path(data)
        self.db_path = data / 'planning-center.sqlite3'
        self._lock = lock
        data.mkdir(parents=True, exist_ok=True)
        with self.db() as db:
            ensure_directory_template_schema(db)
        if self.db_path.exists():
            os.chmod(self.db_path, 0o600)

    @contextmanager
    def db(self):
        with self._lock:
            db = sqlite3.connect(self.db_path, timeout=15, isolation_level=None)
            db.row_factory = sqlite3.Row
            db.execute('PRAGMA foreign_keys=ON')
            db.execute('BEGIN IMMEDIATE')
            try:
                yield db
                db.execute('COMMIT')
            except BaseException:
                db.execute('ROLLBACK')
                raise
            finally:
                db.close()

    def _event(self, db, tid, action, previous, following, note, actor):
        db.execute(
            '''INSERT INTO pc_dir_template_events(id,template_id,action,previous_version,next_version,note,actor,created)
               VALUES(?,?,?,?,?,?,?,?)''',
            (new_id(), tid, action, previous, following, note, actor, stamp()),
        )

    def _template(self, db, tid):
        row = db.execute('SELECT * FROM pc_dir_templates WHERE id=?', (tid,)).fetchone() if isinstance(tid, str) else None
        if not row:
            raise PlanningDirectoryTemplateError('企划目录模版不存在。', 404)
        return row

    def _version_number(self, db, vid):
        row = db.execute('SELECT version FROM pc_dir_template_versions WHERE id=?', (vid,)).fetchone() if vid else None
        return row['version'] if row else None

    @staticmethod
    def _check(row, revision):
        if type(revision) is not int or revision != row['revision']:
            raise PlanningDirectoryTemplateError('模版已被其他管理员更新，请刷新后重试。', 409)

    @staticmethod
    def _visible(row, can_manage):
        return can_manage or bool(row['enabled'] and row['active_version_id'])

    def _summary(self, db, row, can_manage):
        active = (
            db.execute(
                'SELECT section_count, enabled_count, chapter_count FROM pc_dir_template_versions WHERE id=?',
                (row['active_version_id'],),
            ).fetchone()
            if row['active_version_id']
            else None
        )
        draft = db.execute('SELECT * FROM pc_dir_template_drafts WHERE template_id=?', (row['id'],)).fetchone()
        if active:
            sec_cnt, en_cnt, ch_cnt = active['section_count'], active['enabled_count'], active['chapter_count']
        elif draft:
            sec_cnt, en_cnt, ch_cnt = section_stats(json.loads(draft['sections_json']))
        else:
            sec_cnt, en_cnt, ch_cnt = 0, 0, 0

        item = {
            'id': row['id'],
            'name': row['name'],
            'description': row['description'],
            'enabled': bool(row['enabled']),
            'isDefault': bool(row['is_default']),
            'builtin': bool(row['builtin']),
            'presetKey': row['preset_key'],
            'revision': row['revision'],
            'created': row['created'],
            'updated': row['updated'],
            'actor': row['actor'],
            'activeVersionId': row['active_version_id'],
            'activeVersion': self._version_number(db, row['active_version_id']),
            'versionCount': db.execute('SELECT count(*) FROM pc_dir_template_versions WHERE template_id=?', (row['id'],)).fetchone()[0],
            'sectionCount': sec_cnt,
            'enabledCount': en_cnt,
            'chapterCount': ch_cnt,
        }
        if can_manage:
            item.update({
                'hasDraft': bool(draft),
                'draftRevision': draft['revision'] if draft else None,
                'draftUpdated': draft['updated'] if draft else None,
            })
        return item

    def listing(self, can_manage, selectable_only=False):
        with self.db() as db:
            rows = db.execute('SELECT * FROM pc_dir_templates').fetchall()
            show_all = can_manage and not selectable_only
            items = [
                self._summary(db, r, can_manage)
                for r in rows
                if (show_all or (r['enabled'] and r['active_version_id']))
            ]
        items.sort(key=lambda i: i['updated'], reverse=True)
        items.sort(key=lambda i: (not i['isDefault'], not i['enabled']))
        return {'items': items, 'canManage': bool(can_manage)}

    def detail(self, tid, can_manage):
        with self.db() as db:
            row = self._template(db, tid)
            if not self._visible(row, can_manage):
                raise PlanningDirectoryTemplateError('企划目录模版不存在。', 404)
            result = self._summary(db, row, can_manage)
            result['versions'] = [
                {
                    'id': v['id'],
                    'version': v['version'],
                    'note': v['note'],
                    'sectionCount': v['section_count'],
                    'enabledCount': v['enabled_count'],
                    'chapterCount': v['chapter_count'],
                    'created': v['created'],
                    'actor': v['actor'],
                }
                for v in db.execute(
                    'SELECT * FROM pc_dir_template_versions WHERE template_id=? ORDER BY created DESC, rowid DESC',
                    (tid,),
                )
            ]
            result['events'] = [
                {
                    'action': e['action'],
                    'previousVersion': e['previous_version'],
                    'nextVersion': e['next_version'],
                    'note': e['note'],
                    'actor': e['actor'],
                    'created': e['created'],
                }
                for e in db.execute(
                    'SELECT * FROM pc_dir_template_events WHERE template_id=? ORDER BY created DESC, rowid DESC LIMIT 50',
                    (tid,),
                )
            ]
            active = (
                db.execute('SELECT sections_json FROM pc_dir_template_versions WHERE id=?', (row['active_version_id'],)).fetchone()
                if row['active_version_id']
                else None
            )
            result['activeSections'] = json.loads(active['sections_json']) if active else None
            result['draft'] = None
            if can_manage:
                draft = db.execute('SELECT * FROM pc_dir_template_drafts WHERE template_id=?', (tid,)).fetchone()
                if draft:
                    result['draft'] = {
                        'revision': draft['revision'],
                        'baseVersionId': draft['base_version_id'],
                        'updated': draft['updated'],
                        'actor': draft['actor'],
                        'sections': json.loads(draft['sections_json']),
                    }
            return result

    def get_version(self, tid, vid, can_manage):
        with self.db() as db:
            row = self._template(db, tid)
            if not self._visible(row, can_manage):
                raise PlanningDirectoryTemplateError('企划目录模版不存在。', 404)
            version = db.execute(
                'SELECT * FROM pc_dir_template_versions WHERE id=? AND template_id=?',
                (vid, tid),
            ).fetchone()
            if not version:
                raise PlanningDirectoryTemplateError('模版版本不存在。', 404)
            return {
                'id': version['id'],
                'version': version['version'],
                'note': version['note'],
                'sectionCount': version['section_count'],
                'enabledCount': version['enabled_count'],
                'chapterCount': version['chapter_count'],
                'created': version['created'],
                'actor': version['actor'],
                'sections': json.loads(version['sections_json']),
            }

    def _insert_template(self, db, name, description, sections, actor, action, source=None):
        tid, now = new_id(), stamp()
        db.execute(
            '''INSERT INTO pc_dir_templates(id,name,description,enabled,is_default,active_version_id,revision,builtin,preset_key,created,updated,actor)
               VALUES(?,?,?,0,0,NULL,1,0,'',?,?,?)''',
            (tid, name, description, now, now, actor),
        )
        db.execute(
            '''INSERT INTO pc_dir_template_drafts(template_id,base_version_id,sections_json,revision,updated,actor)
               VALUES(?,NULL,?,1,?,?)''',
            (tid, json.dumps(sections, ensure_ascii=False), now, actor),
        )
        self._event(db, tid, action, None, None, source or '', actor)
        return tid

    @staticmethod
    def _reid(sections):
        return [{**s, 'id': new_id()} for s in sections]

    def create(self, body, actor):
        name = _clean(body.get('name'), '模版名称', 1, 120)
        description = _clean(body.get('description'), '模版说明', 0, 500, True)
        action = body.get('action', 'create')
        with self.db() as db:
            if action == 'create':
                starter = normalize_sections([
                    {
                        'id': new_id(),
                        'chapter': '00 卷首',
                        'code': 'cover',
                        'title': '封面页',
                        'enabled': True,
                        'required': True,
                        'pageEngine': 'frame',
                        'editorMode': 'slots',
                        'layoutType': 'cover',
                        'guidance': '自动读取项目名称、汇报部门与年月，展示核心亮点标签。',
                    },
                    {
                        'id': new_id(),
                        'chapter': '01 项目概述',
                        'code': 'overview',
                        'title': '项目概述',
                        'enabled': True,
                        'required': True,
                        'pageEngine': 'dynamic',
                        'editorMode': 'rich',
                        'layoutType': 'hero-summary',
                        'guidance': '简述需求来源、一句话综述、核心亮点与典型应用场景。',
                    },
                ])
                tid = self._insert_template(db, name, description, starter, actor, 'create')
            elif action == 'duplicate':
                source = self._template(db, body.get('sourceTemplateId'))
                vid = body.get('sourceVersionId') or source['active_version_id']
                if vid:
                    row = db.execute(
                        'SELECT sections_json FROM pc_dir_template_versions WHERE id=? AND template_id=?',
                        (vid, source['id']),
                    ).fetchone()
                else:
                    row = db.execute(
                        'SELECT sections_json FROM pc_dir_template_drafts WHERE template_id=?',
                        (source['id'],),
                    ).fetchone()
                if not row:
                    raise PlanningDirectoryTemplateError('来源模版没有可复制的内容。', 422)
                sections = normalize_sections(self._reid(json.loads(row['sections_json'])))
                tid = self._insert_template(db, name, description, sections, actor, 'duplicate', '复制自 ' + source['name'])
            elif action == 'import':
                sections = normalize_sections(body.get('sections'))
                tid = self._insert_template(db, name, description, sections, actor, 'import', '导入为新模版')
            else:
                raise PlanningDirectoryTemplateError('创建方式无效。', 422)
            return self._summary(db, self._template(db, tid), True)

    def update_meta(self, tid, body, actor):
        with self.db() as db:
            row = self._template(db, tid)
            self._check(row, body.get('revision'))
            name = _clean(body.get('name', row['name']), '模版名称', 1, 120)
            description = _clean(body.get('description', row['description']), '模版说明', 0, 500, True)
            db.execute(
                'UPDATE pc_dir_templates SET name=?,description=?,revision=revision+1,updated=?,actor=? WHERE id=?',
                (name, description, stamp(), actor, tid),
            )
            return self._summary(db, self._template(db, tid), True)

    def draft_action(self, tid, body, actor):
        action = body.get('action')
        with self.db() as db:
            row = self._template(db, tid)
            draft = db.execute('SELECT * FROM pc_dir_template_drafts WHERE template_id=?', (tid,)).fetchone()
            now = stamp()
            if action == 'open':
                if not draft:
                    vid = body.get('versionId') or row['active_version_id']
                    source = (
                        db.execute(
                            'SELECT sections_json FROM pc_dir_template_versions WHERE id=? AND template_id=?',
                            (vid, tid),
                        ).fetchone()
                        if vid
                        else None
                    )
                    if not source:
                        raise PlanningDirectoryTemplateError('没有可用于创建草稿的版本。', 422)
                    db.execute(
                        '''INSERT INTO pc_dir_template_drafts(template_id,base_version_id,sections_json,revision,updated,actor)
                           VALUES(?,?,?,1,?,?)''',
                        (tid, vid, source['sections_json'], now, actor),
                    )
                    db.execute('UPDATE pc_dir_templates SET updated=? WHERE id=?', (now, tid))
            elif action in ('save', 'import'):
                sections = normalize_sections(body.get('sections'))
                encoded = json.dumps(sections, ensure_ascii=False)
                if draft:
                    if type(body.get('draftRevision')) is not int or body['draftRevision'] != draft['revision']:
                        raise PlanningDirectoryTemplateError('草稿已被其他窗口或管理员更新，请保留本机副本后刷新。', 409)
                    db.execute(
                        'UPDATE pc_dir_template_drafts SET sections_json=?,revision=revision+1,updated=?,actor=? WHERE template_id=?',
                        (encoded, now, actor, tid),
                    )
                elif action == 'import' or body.get('draftRevision') is None:
                    db.execute(
                        '''INSERT INTO pc_dir_template_drafts(template_id,base_version_id,sections_json,revision,updated,actor)
                           VALUES(?,?,?,1,?,?)''',
                        (tid, row['active_version_id'], encoded, now, actor),
                    )
                else:
                    raise PlanningDirectoryTemplateError('草稿已不存在，请刷新。', 409)
                db.execute('UPDATE pc_dir_templates SET updated=? WHERE id=?', (now, tid))
                if action == 'import':
                    self._event(db, tid, 'import', None, None, '导入到草稿', actor)
            elif action == 'discard':
                if not draft:
                    raise PlanningDirectoryTemplateError('草稿已不存在。', 409)
                if not db.execute('SELECT 1 FROM pc_dir_template_versions WHERE template_id=?', (tid,)).fetchone():
                    raise PlanningDirectoryTemplateError('尚未发布过版本的模版不能只丢弃草稿，请直接删除模版。', 409)
                if type(body.get('draftRevision')) is not int or body['draftRevision'] != draft['revision']:
                    raise PlanningDirectoryTemplateError('草稿已被更新，请刷新后重试。', 409)
                db.execute('DELETE FROM pc_dir_template_drafts WHERE template_id=?', (tid,))
                self._event(db, tid, 'discard', None, None, '放弃草稿', actor)
            else:
                raise PlanningDirectoryTemplateError('草稿操作无效。', 422)
        return self.detail(tid, True)

    def publish(self, tid, body, actor):
        version = _clean(body.get('version'), '版本号', 1, 60)
        note = _clean(body.get('note'), '版本说明', 0, 2000, True)
        with self.db() as db:
            row = self._template(db, tid)
            draft = db.execute('SELECT * FROM pc_dir_template_drafts WHERE template_id=?', (tid,)).fetchone()
            if not draft:
                raise PlanningDirectoryTemplateError('没有可发布的草稿。', 409)
            if type(body.get('draftRevision')) is not int or body['draftRevision'] != draft['revision']:
                raise PlanningDirectoryTemplateError('草稿已被更新，请刷新后重试。', 409)
            if db.execute('SELECT 1 FROM pc_dir_template_versions WHERE template_id=? AND version=?', (tid, version)).fetchone():
                raise PlanningDirectoryTemplateError('该版本号已被使用，请更换版本号。', 409)
            sections = normalize_sections(json.loads(draft['sections_json']))
            total, en_cnt, ch_cnt = section_stats(sections)
            now = stamp()
            vid = new_id()
            db.execute(
                '''INSERT INTO pc_dir_template_versions(id,template_id,version,note,sections_json,section_count,enabled_count,chapter_count,created,actor)
                   VALUES(?,?,?,?,?,?,?,?,?,?)''',
                (vid, tid, version, note, json.dumps(sections, ensure_ascii=False), total, en_cnt, ch_cnt, now, actor),
            )
            db.execute('DELETE FROM pc_dir_template_drafts WHERE template_id=?', (tid,))
            apply_now = body.get('applyNow') is True
            if apply_now:
                previous = self._version_number(db, row['active_version_id'])
                next_enabled = 1 if (body.get('enable') is True or not row['active_version_id']) else row['enabled']
                db.execute(
                    'UPDATE pc_dir_templates SET active_version_id=?,enabled=?,revision=revision+1,updated=?,actor=? WHERE id=?',
                    (vid, next_enabled, now, actor, tid),
                )
                self._event(db, tid, 'publish', None, version, note, actor)
                self._event(db, tid, 'apply', previous, version, '发布并立即设为当前生效版', actor)
            else:
                db.execute('UPDATE pc_dir_templates SET revision=revision+1,updated=? WHERE id=?', (now, tid))
                self._event(db, tid, 'publish', None, version, note, actor)
        return self.detail(tid, True)

    def apply_version(self, tid, body, actor):
        with self.db() as db:
            row = self._template(db, tid)
            self._check(row, body.get('revision'))
            version = db.execute(
                'SELECT * FROM pc_dir_template_versions WHERE id=? AND template_id=?',
                (body.get('versionId'), tid),
            ).fetchone()
            if not version:
                raise PlanningDirectoryTemplateError('模版版本不存在。', 404)
            previous = self._version_number(db, row['active_version_id'])
            db.execute(
                'UPDATE pc_dir_templates SET active_version_id=?,enabled=?,revision=revision+1,updated=?,actor=? WHERE id=?',
                (version['id'], 1 if body.get('enable') is True else row['enabled'], stamp(), actor, tid),
            )
            self._event(db, tid, 'apply', previous, version['version'], '', actor)
        return self.detail(tid, True)

    def change_status(self, tid, body, actor):
        action = body.get('action')
        with self.db() as db:
            row = self._template(db, tid)
            self._check(row, body.get('revision'))
            now = stamp()
            if action == 'enable':
                if not row['active_version_id']:
                    raise PlanningDirectoryTemplateError('请先发布并应用一个版本后再启用。', 422)
                db.execute('UPDATE pc_dir_templates SET enabled=1,revision=revision+1,updated=?,actor=? WHERE id=?', (now, actor, tid))
            elif action == 'disable':
                if row['is_default']:
                    raise PlanningDirectoryTemplateError('默认模版不可直接停用，请先将其他模版设为默认或取消默认。', 409)
                db.execute('UPDATE pc_dir_templates SET enabled=0,revision=revision+1,updated=?,actor=? WHERE id=?', (now, actor, tid))
            elif action == 'set_default':
                if not (row['enabled'] and row['active_version_id']):
                    raise PlanningDirectoryTemplateError('只有已启用且有生效版本的模版可设为默认。', 422)
                db.execute('UPDATE pc_dir_templates SET is_default=0 WHERE id<>?', (tid,))
                db.execute('UPDATE pc_dir_templates SET is_default=1,revision=revision+1,updated=?,actor=? WHERE id=?', (now, actor, tid))
            elif action == 'unset_default':
                db.execute('UPDATE pc_dir_templates SET is_default=0,revision=revision+1,updated=?,actor=? WHERE id=?', (now, actor, tid))
            else:
                raise PlanningDirectoryTemplateError('状态操作无效。', 422)
            self._event(db, tid, action, None, None, '', actor)
        return self.detail(tid, True)

    def delete_template(self, tid, revision):
        with self.db() as db:
            row = self._template(db, tid)
            self._check(row, revision)
            if row['is_default'] or row['enabled']:
                raise PlanningDirectoryTemplateError('已启用或默认模版不可直接删除，请先取消默认并停用后再删除。', 409)
            for table in ('pc_dir_template_drafts', 'pc_dir_template_events', 'pc_dir_template_versions'):
                db.execute(f'DELETE FROM {table} WHERE template_id=?', (tid,))
            db.execute('DELETE FROM pc_dir_templates WHERE id=?', (tid,))
        return {'deleted': True}
