#!/usr/bin/env python3
"""Local D1 merge for scenic experience profiles. Backs up SQLite before writing."""
import copy
import datetime
import hashlib
import json
from pathlib import Path
import re
import sqlite3
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
HANDOFF = ROOT / 'artifacts/scenic-experience-20261114'
SOURCE_FILE = HANDOFF / 'yunnan/experience.json'
TARGETS_FILE = HANDOFF / 'targets-yunnan.json'
OUT = HANDOFF / 'coordinator'
OUT.mkdir(parents=True, exist_ok=True)
DB = ROOT / '.wrangler/state/v3/d1/miniflare-D1DatabaseObject/faaf2b0445ab934c3aac48ddf0cdfade8f9bac050be98993748742cdd2cb05fb.sqlite'
MIGRATION = ROOT / 'drizzle/0012_scenic_experience.sql'

FIELDS = ['altitude', 'seasonality', 'walkingIntensity', 'food', 'onTheGround']
CLASSIFICATIONS = {'official', 'editorial', 'ugc', 'unknown'}
OPERATING_RE = re.compile(r'[¥￥]|\d+(?:\.\d+)?\s*元|\d{1,2}[:：]\d{2}|末班|票价\s*\d')
LEADING_LABEL_PREFIX_RE = re.compile(r'^\s*(?:编辑建议|官方资料摘要|游客经验)\s*[：:]\s*')
stamp = datetime.datetime.now(datetime.timezone.utc).isoformat()


def valid_date(value):
    try:
        datetime.datetime.fromisoformat(str(value).replace('Z', '+00:00'))
        return bool(re.match(r'^\d{4}-\d\d-\d\d', str(value)))
    except (ValueError, TypeError, AttributeError):
        return False


def valid_url(value):
    if not isinstance(value, str):
        return False
    u = urlparse(value)
    return u.scheme in ('https', 'http') and bool(u.hostname) and '.' in u.hostname and not u.username


targets = {t['placeId']: t for t in json.loads(TARGETS_FILE.read_text())}
raw_bytes = SOURCE_FILE.read_bytes()
records = json.loads(raw_bytes)
if not isinstance(records, list):
    raise ValueError('experience.json 须为数组')

con = sqlite3.connect(DB, timeout=30)
con.execute('PRAGMA foreign_keys=ON')
con.row_factory = sqlite3.Row

seen = set()
issues = []
accepted = []
for entry in records:
    pid = entry.get('placeId')
    errs = []
    if not pid or pid not in targets:
        errs.append('placeId 不在目标名单')
    elif entry.get('name') != targets[pid]['name']:
        errs.append('名称与 targets-yunnan.json 不一致')
    if pid in seen:
        errs.append('重复 placeId')
    seen.add(pid)
    catalog = con.execute('SELECT id,name,province FROM knowledge_places WHERE id=?', (pid,)).fetchone()
    profile = con.execute('SELECT place_id,name,province FROM scenic_profiles WHERE place_id=?', (pid,)).fetchone()
    if not catalog or catalog['name'] != entry.get('name'):
        errs.append('目录身份不符 knowledge_places')
    if not profile or profile['name'] != entry.get('name'):
        errs.append('静态资料表身份不符 scenic_profiles')
    exp = entry.get('experience')
    if not isinstance(exp, dict):
        errs.append('缺少 experience 对象')
    else:
        for field in FIELDS:
            val = exp.get(field)
            if val is None:
                if field != 'onTheGround':
                    errs.append(f'{field}: 缺少字段')
                continue
            cls = val.get('classification')
            text = val.get('value')
            if cls not in CLASSIFICATIONS:
                errs.append(f'{field}: classification 无效 ({cls})')
            if not isinstance(text, str) or not text.strip():
                errs.append(f'{field}: value 为空')
            elif text != '未知' and cls != 'unknown':
                urls = val.get('sourceUrls') or []
                if not urls or not all(valid_url(u) for u in urls):
                    errs.append(f'{field}: 缺少有效 sourceUrls')
                if not valid_date(val.get('collectedAt')):
                    errs.append(f'{field}: collectedAt 日期无效')
                if field == 'onTheGround' and cls == 'ugc' and len(urls) < 2:
                    errs.append('onTheGround: ugc 来源不足 2 个')
            if OPERATING_RE.search(json.dumps(val, ensure_ascii=False)):
                errs.append(f'{field}: 疑似混入动态票价或时刻')
    if errs:
        issues.append({'placeId': pid, 'name': entry.get('name'), 'errors': errs})
    else:
        accepted.append(copy.deepcopy(entry))

missing_ids = sorted(set(targets) - seen)
if missing_ids:
    issues.append({'placeId': ','.join(missing_ids), 'errors': ['目标名单缺失记录']})
if issues:
    con.close()
    raise SystemExit('校验未通过，未写入数据库：' + json.dumps(issues, ensure_ascii=False))

backup_dir = ROOT / '.wrangler/local-migrations/backups'
backup_dir.mkdir(parents=True, exist_ok=True)
backup_path = backup_dir / f"before-experience-merge-{stamp[:19].replace(':', '-')}.sqlite"
with sqlite3.connect(backup_path) as destination:
    con.backup(destination)

existing_cols = {row['name'] for row in con.execute('PRAGMA table_info(scenic_profiles)')}
with con:
    if 'experience_json' not in existing_cols:
        con.executescript(MIGRATION.read_text())
    con.execute("INSERT OR IGNORE INTO d1_migrations(name) VALUES('0012_scenic_experience.sql')")
    for entry in accepted:
        for field in FIELDS:
            f_val = entry.get('experience', {}).get(field)
            if isinstance(f_val, dict) and isinstance(f_val.get('value'), str):
                f_val['value'] = LEADING_LABEL_PREFIX_RE.sub('', f_val['value'], count=1)
        con.execute(
            'UPDATE scenic_profiles SET experience_json=?, merged_at=? WHERE place_id=?',
            (json.dumps(entry['experience'], ensure_ascii=False), stamp, entry['placeId']),
        )

merged_count = con.execute('SELECT COUNT(*) FROM scenic_profiles WHERE experience_json IS NOT NULL').fetchone()[0]
total_profiles = con.execute('SELECT COUNT(*) FROM scenic_profiles').fetchone()[0]
con.close()

report = {
    'mergedAt': stamp,
    'sourceFile': str(SOURCE_FILE.relative_to(ROOT)),
    'sha256': hashlib.sha256(raw_bytes).hexdigest(),
    'databaseBackup': str(backup_path.relative_to(ROOT)),
    'targetCount': len(targets),
    'acceptedCount': len(accepted),
    'experienceProfileCount': merged_count,
    'totalProfileCount': total_profiles,
    'issues': issues,
}
(OUT / 'merge-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(report, ensure_ascii=False))
