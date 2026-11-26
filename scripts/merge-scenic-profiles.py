"""Coordinator-only local merge. No network, cloud writes or source deletion."""
import datetime
import copy
import hashlib
import json
from pathlib import Path
import re
import sqlite3
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
HANDOFF = ROOT / 'artifacts/province-handoff-20261110'
OUT = HANDOFF / 'coordinator'
OUT.mkdir(exist_ok=True)
DB = ROOT / '.wrangler/state/v3/d1/miniflare-D1DatabaseObject/faaf2b0445ab934c3aac48ddf0cdfade8f9bac050be98993748742cdd2cb05fb.sqlite'
FIELDS = ['introduction', 'highlights', 'suggestedDuration', 'entrances', 'routes', 'suitability']
TOPICS = {'opening', 'reservation', 'price', 'lastDeparture', 'closure'}
LEADING_LABEL_PREFIX_RE = re.compile(r'^\s*(?:编辑建议|官方资料摘要|游客经验)\s*[：:]\s*')
scope = json.loads((HANDOFF / 'scope-500.json').read_text())['places']
targets = {x['id']: x for x in scope}
threads = json.loads((HANDOFF / 'threads.json').read_text())['threads']
stamp = datetime.datetime.now(datetime.timezone.utc).isoformat()

def valid_date(value):
    try:
        datetime.datetime.fromisoformat(value.replace('Z', '+00:00'))
        return bool(re.match(r'^\d{4}-\d\d-\d\d', value))
    except (ValueError, TypeError, AttributeError):
        return False

def valid_url(value):
    if not isinstance(value, str):
        return False
    u = urlparse(value)
    return u.scheme in ('https', 'http') and '.' in u.hostname and not u.username if u.hostname else False

def errors_for(p, province):
    errors = []
    t = targets.get(p.get('placeId'))
    if not t or t['province'] != province or p.get('province') != province or t['name'] != p.get('name'):
        errors.append('ID、省份或名称不匹配冻结清单')
    if p.get('schemaVersion') != 2 or p.get('completionStatus') != 'ready':
        errors.append('需要schemaVersion=2且ready')
    for key in FIELDS:
        f = p.get('static', {}).get(key, {})
        v = f.get('value')
        if not isinstance(v, str) or not v.strip():
            errors.append(key + ': 缺少文本')
        elif v == '未知':
            if f.get('classification') != 'unknown' or not f.get('note'):
                errors.append(key + ': 未知需classification=unknown和说明')
        elif f.get('classification') not in ('official', 'editorial') or not f.get('sourceUrls') or not all(valid_url(u) for u in f['sourceUrls']) or not valid_date(f.get('collectedAt')):
            errors.append(key + ': 已知字段缺分类、有效来源或日期')
        # Only flag concrete operational values, not suggested hours or historic dates.
        if isinstance(v, str) and (re.search(r'[¥￥]|\d+(?:\.\d+)?\s*元|\d{1,2}[:：]\d{2}', v) or re.search(r'(?:每日|每天|周[一二三四五六日天]).{0,12}(?:开放|闭馆|闭园|放票)|(?:无需|不需|必须|需要|免|免费)(?:预约|门票)|(?:末班|停止售票|停止入园).{0,10}\d', v)):
            errors.append(key + ': 请人工审阅动态数值/规则混入')
    refs = p.get('dynamicReferences', [])
    if not isinstance(refs, list) or not TOPICS.issubset({r.get('topic') for r in refs}):
        errors.append('缺少五类动态引用')
    else:
        for r in refs:
            if r.get('officialUrl') != '未知' and not valid_url(r.get('officialUrl')):
                errors.append('动态引用URL无效')
            if r.get('lastCheckedAt') is not None and not valid_date(r['lastCheckedAt']):
                errors.append('动态引用核对日期无效')
            metadata = ' '.join(str(v) for k, v in r.items() if k not in ('officialUrl', 'lastCheckedAt'))
            if re.search(r'[¥￥]|\d+(?:\.\d+)?\s*元|\d{1,2}[:：]\d{2}', metadata):
                errors.append('动态引用含运营数值')
    return errors

accepted = []
progress = []
issues = []
inputs = []
seen = set()
for task in threads:
    province = task['province']
    f = HANDOFF / province / 'profiles.json'
    profiles = []
    if f.exists():
        raw = f.read_bytes()
        data = json.loads(raw)
        profiles = data if isinstance(data, list) else data['profiles']
        inputs.append({'province': province, 'sha256': hashlib.sha256(raw).hexdigest()})
    good = []
    for p in profiles:
        problems = errors_for(p, province)
        if p.get('placeId') in seen:
            problems.append('重复目标ID')
        seen.add(p.get('placeId'))
        if problems:
            issues.append({'province': province, 'placeId': p.get('placeId'), 'errors': problems})
        else:
            good.append(p)
    accepted.extend(good)
    progress.append({'province': province, 'threadId': task['threadId'], 'targetCount': sum(t['province'] == province for t in scope), 'submitted': len(profiles), 'ready': len(good), 'merged': 0})

con = sqlite3.connect(DB, timeout=30)
con.execute('PRAGMA foreign_keys=ON')
con.row_factory = sqlite3.Row
archive = OUT / 'legacy-archive'
archive.mkdir(exist_ok=True)
archive_manifest = archive / 'manifest.json'
if not archive_manifest.exists():
    backup = archive / 'before-static-separation.sqlite'
    with sqlite3.connect(backup) as destination:
        con.backup(destination)
    counts = {}
    for table in ('knowledge_sources', 'knowledge_facts', 'knowledge_source_places'):
        count = 0
        with (archive / (table + '.jsonl')).open('w') as file:
            for row in con.execute('SELECT * FROM ' + table):
                file.write(json.dumps(dict(row), ensure_ascii=False) + '\n')
                count += 1
        counts[table] = count
    archive_manifest.write_text(json.dumps({'archivedAt': stamp, 'usage': '历史资料，禁止作为当前静态知识或执行规则。原始文件与数据库均保全。', 'databaseBackup': str(backup.relative_to(ROOT)), 'counts': counts}, ensure_ascii=False, indent=2) + '\n')

# Additive schema; legacy content remains intact. Only this coordinator writes DB.
con.executescript((ROOT / 'drizzle/0009_scenic_static_profiles.sql').read_text())
merged_profiles = []
with con:
    con.execute('UPDATE knowledge_sources SET is_current=0 WHERE is_current=1')
    con.execute("INSERT OR REPLACE INTO knowledge_settings(key,value,updated_at) VALUES ('scenic_storage_policy','static_profiles_v2',?)", (stamp,))
    for original in accepted:
        p = copy.deepcopy(original)
        for key in FIELDS:
            f_val = p.get('static', {}).get(key)
            if isinstance(f_val, dict) and isinstance(f_val.get('value'), str):
                f_val['value'] = LEADING_LABEL_PREFIX_RE.sub('', f_val['value'], count=1)
        # Scope annotations travel with isolated lookups, without rewriting a
        # province's original deliverable or merging distinct regional IDs.
        if p.get('scopeNote'):
            f = p['static']['introduction']
            f['note'] = (f.get('note', '') + ' ' + p['scopeNote']).strip()
        if '壶口' in p['name']:
            for r in p['dynamicReferences']:
                if r.get('officialUrl') != '未知':
                    r['scope'] = '仅山西侧官网线索，不覆盖陕西侧' if p['province'] == '山西' else '旧目录入口，岸别未核；不得当两岸通用入口'
        merged_profiles.append(p)
        catalog = con.execute('SELECT name,province FROM knowledge_places WHERE id=?', (p['placeId'],)).fetchone()
        if not catalog or catalog['name'] != p['name'] or catalog['province'] != p['province']:
            raise ValueError('目录身份不符：' + p['placeId'])
        con.execute('INSERT INTO scenic_profiles VALUES(?,?,?,?,?,?,?) ON CONFLICT(place_id) DO UPDATE SET schema_version=excluded.schema_version,province=excluded.province,name=excluded.name,static_json=excluded.static_json,updated_at=excluded.updated_at,merged_at=excluded.merged_at', (p['placeId'], 2, p['province'], p['name'], json.dumps(p['static'], ensure_ascii=False), p['updatedAt'], stamp))
        con.execute('DELETE FROM scenic_dynamic_references WHERE place_id=?', (p['placeId'],))
        for index, r in enumerate(p['dynamicReferences']):
            metadata = {k: v for k, v in r.items() if k not in ('topic', 'officialUrl', 'lastCheckedAt')}
            con.execute('INSERT INTO scenic_dynamic_references VALUES(?,?,?,?,?,?)', (p['placeId'], index, r['topic'], None if r['officialUrl'] == '未知' else r['officialUrl'], r.get('lastCheckedAt'), json.dumps(metadata, ensure_ascii=False)))
    con.execute("INSERT OR IGNORE INTO d1_migrations(name) VALUES('0009_scenic_static_profiles.sql')")

merged_ids = {r[0] for r in con.execute('SELECT place_id FROM scenic_profiles')}
for row in progress:
    row['merged'] = sum(t['province'] == row['province'] and t['id'] in merged_ids for t in scope)
counts = {table: con.execute('SELECT COUNT(*) FROM ' + table).fetchone()[0] for table in ('scenic_profiles', 'scenic_dynamic_references', 'knowledge_places')}
counts['legacyCurrentSourceCount'] = con.execute('SELECT COUNT(*) FROM knowledge_sources WHERE is_current=1').fetchone()[0]
con.close()
report = {'updatedAt': stamp, 'targetCount': len(scope), 'scopeVersion': 2, 'submitted': sum(p['submitted'] for p in progress), 'ready': len(accepted), 'merged': len(merged_ids), 'counts': counts, 'provinces': progress, 'issues': issues, 'inputHashes': inputs, 'archiveManifest': str(archive_manifest.relative_to(ROOT)), 'complete': len(merged_ids) == len(scope) and not issues}
(OUT / 'progress.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
(OUT / 'profiles-merged.json').write_text(json.dumps({'schemaVersion': 2, 'mergedAt': stamp, 'profiles': merged_profiles}, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({k: report[k] for k in ('submitted', 'ready', 'merged', 'counts', 'issues', 'complete')}, ensure_ascii=False))
