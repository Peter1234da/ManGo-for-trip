#!/usr/bin/env python3
"""Local D1 merge for Yunnan place geo coordinates and scenic planning fields.

Backs up SQLite to artifacts/yunnan-geo-merge-20261118/before.sqlite before writing,
verifies placeId/name/city identity against knowledge_places & scenic_profiles (aborting
on any mismatch), writes matched geo coordinates & area_poi (recording only geo_status
without coordinates for not_found/ambiguous), writes full planning_json records, and
outputs artifacts/yunnan-geo-merge-20261118/receipt.json.
"""
import argparse
import collections
import copy
import datetime
import hashlib
import json
from pathlib import Path
import re
import sqlite3
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
SOURCE_DIR = ROOT / 'artifacts/yunnan-geo-planning-20261117'
DEFAULT_GEO = SOURCE_DIR / 'yunnan/geo.json'
DEFAULT_PLANNING = SOURCE_DIR / 'yunnan/planning.json'
DEFAULT_TARGETS_PLACES = SOURCE_DIR / 'targets-places.json'
DEFAULT_TARGETS_PROFILES = SOURCE_DIR / 'targets-profiles.json'
MERGE_DIR = ROOT / 'artifacts/yunnan-geo-merge-20261118'
DEFAULT_BACKUP = MERGE_DIR / 'before.sqlite'
DEFAULT_RECEIPT = MERGE_DIR / 'receipt.json'
DEFAULT_DB = ROOT / '.wrangler/state/v3/d1/miniflare-D1DatabaseObject/faaf2b0445ab934c3aac48ddf0cdfade8f9bac050be98993748742cdd2cb05fb.sqlite'
MIGRATION = ROOT / 'drizzle/0014_place_geo_planning.sql'

CITY_PREFIX = {
    '昆明': '5301', '曲靖': '5303', '玉溪': '5304', '保山': '5305',
    '昭通': '5306', '丽江': '5307', '普洱': '5308', '临沧': '5309',
    '楚雄': '5323', '红河': '5325', '文山': '5326', '西双版纳': '5328',
    '大理': '5329', '德宏': '5331', '怒江': '5333', '迪庆': '5334',
}
GEO_STATUSES = {'matched', 'ambiguous', 'not_found'}
CLASSIFICATIONS = {'official', 'editorial', 'unknown'}
TOD_VALUES = {'early_morning', 'morning', 'midday', 'afternoon', 'sunset', 'evening', 'any'}
ROLES = {'main', 'ticket', 'visitor_center', 'transfer', 'exit', 'parking'}
OPERATING_RE = re.compile(r'[¥￥]|\d+(?:\.\d+)?\s*元|\d{1,2}[:：]\d{2}|末班|票价\s*\d')
LEADING_LABEL_PREFIX_RE = re.compile(r'^\s*(?:编辑建议|官方资料摘要|游客经验)\s*[：:]\s*')

KNOWLEDGE_PLACES_DDL = [
    ('lng', 'ALTER TABLE knowledge_places ADD COLUMN lng REAL'),
    ('lat', 'ALTER TABLE knowledge_places ADD COLUMN lat REAL'),
    ('crs', 'ALTER TABLE knowledge_places ADD COLUMN crs TEXT'),
    ('amap_poi_id', 'ALTER TABLE knowledge_places ADD COLUMN amap_poi_id TEXT'),
    ('geo_status', 'ALTER TABLE knowledge_places ADD COLUMN geo_status TEXT'),
    ('geo_checked_at', 'ALTER TABLE knowledge_places ADD COLUMN geo_checked_at TEXT'),
    ('area_poi', 'ALTER TABLE knowledge_places ADD COLUMN area_poi INTEGER DEFAULT 0'),
]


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


def coord_in_yunnan(lng, lat):
    return (
        isinstance(lng, (int, float)) and not isinstance(lng, bool)
        and isinstance(lat, (int, float)) and not isinstance(lat, bool)
        and 97 < lng < 107 and 21 < lat < 30
    )


def check_source_block(label, block, errs):
    if not isinstance(block, dict):
        errs.append(f'{label}: 缺少对象')
        return
    cls = block.get('classification')
    if cls not in CLASSIFICATIONS:
        errs.append(f'{label}: classification 无效 ({cls})')
        return
    if cls == 'unknown':
        return
    urls = block.get('sourceUrls') or []
    if not urls or not all(valid_url(u) for u in urls):
        errs.append(f'{label}: 缺少有效 sourceUrls')
    if not valid_date(block.get('collectedAt')):
        errs.append(f'{label}: collectedAt 日期无效')
    if cls == 'official' and len(str(block.get('evidenceQuote') or '').strip()) < 8:
        errs.append(f'{label}: 标 official 但缺少不少于 8 字的 evidenceQuote')
    if OPERATING_RE.search(json.dumps(block, ensure_ascii=False)):
        errs.append(f'{label}: 疑似混入动态票价或时刻')


def parse_args():
    parser = argparse.ArgumentParser(description='Merge Yunnan geo and planning JSON into D1 SQLite.')
    parser.add_argument('--db', type=Path, default=DEFAULT_DB)
    parser.add_argument('--geo', type=Path, default=DEFAULT_GEO)
    parser.add_argument('--planning', type=Path, default=DEFAULT_PLANNING)
    parser.add_argument('--targets-places', type=Path, default=DEFAULT_TARGETS_PLACES)
    parser.add_argument('--targets-profiles', type=Path, default=DEFAULT_TARGETS_PROFILES)
    parser.add_argument('--backup', type=Path, default=DEFAULT_BACKUP)
    parser.add_argument('--receipt', type=Path, default=DEFAULT_RECEIPT)
    parser.add_argument('--skip-target-files', action='store_true')
    return parser.parse_args()


def rel_or_str(path: Path) -> str:
    try:
        return str(path.resolve().relative_to(ROOT.resolve()))
    except ValueError:
        return str(path)


def main():
    args = parse_args()
    stamp = datetime.datetime.now(datetime.timezone.utc).isoformat()

    geo_bytes = args.geo.read_bytes()
    plan_bytes = args.planning.read_bytes()
    geo_records = json.loads(geo_bytes)
    plan_records = json.loads(plan_bytes)
    if not isinstance(geo_records, list) or not isinstance(plan_records, list):
        raise SystemExit('geo.json 与 planning.json 均须为数组')

    target_places = None
    target_profiles = None
    if not args.skip_target_files:
        target_places = {t['placeId']: t for t in json.loads(args.targets_places.read_text(encoding='utf-8'))}
        target_profiles = {t['placeId']: t for t in json.loads(args.targets_profiles.read_text(encoding='utf-8'))}

    if not args.db.exists():
        raise SystemExit(f'数据库文件不存在：{args.db}')

    con = sqlite3.connect(args.db, timeout=30)
    con.execute('PRAGMA foreign_keys=ON')
    con.row_factory = sqlite3.Row

    identity_mismatches = []
    validation_issues = []

    # 1. Validate geo records
    seen_geo = set()
    accepted_geo = []
    for entry in geo_records:
        pid = entry.get('placeId')
        errs = []
        id_errs = []
        if not pid or not isinstance(pid, str):
            id_errs.append('缺少有效 placeId')
        elif pid in seen_geo:
            errs.append('重复 placeId')
        seen_geo.add(pid)

        if target_places is not None:
            if pid not in target_places:
                id_errs.append('placeId 不在 targets-places.json')
            else:
                tp = target_places[pid]
                if entry.get('name') != tp['name'] or entry.get('city') != tp['city']:
                    id_errs.append(f"与 targets-places.json 名称或城市不一致 ({entry.get('name')}/{entry.get('city')} vs {tp['name']}/{tp['city']})")

        cat = con.execute('SELECT id,name,city,province FROM knowledge_places WHERE id=?', (pid,)).fetchone() if pid else None
        if not cat:
            id_errs.append('knowledge_places 未找到该 placeId')
        elif cat['name'] != entry.get('name') or cat['city'] != entry.get('city'):
            id_errs.append(
                f"与 knowledge_places 名称或城市不符 (输入 {entry.get('name')}/{entry.get('city')} vs 库内 {cat['name']}/{cat['city']})"
            )

        status = entry.get('status')
        if status not in GEO_STATUSES:
            errs.append(f'非法 status: {status}')
        elif status == 'matched':
            if not coord_in_yunnan(entry.get('lng'), entry.get('lat')):
                errs.append('matched 坐标缺失或超出云南边界')
            if entry.get('crs') != 'GCJ-02':
                errs.append(f"crs 须为 GCJ-02 (实际 {entry.get('crs')})")
            if not entry.get('amapPoiId'):
                errs.append('matched 缺少 amapPoiId')
            adcode = str(entry.get('adcode') or '')
            city = entry.get('city') or ''
            if not adcode.startswith('53'):
                errs.append(f'adcode 不在云南: {adcode}')
            elif city in CITY_PREFIX and not adcode.startswith(CITY_PREFIX[city]):
                errs.append(f'adcode {adcode} 与城市 {city} 不符')
            if not valid_date(entry.get('queriedAt')):
                errs.append('queriedAt 日期无效')
        else:
            if entry.get('lng') is not None or entry.get('lat') is not None:
                errs.append(f'{status} 记录不应携带坐标')

        if id_errs:
            identity_mismatches.append({'scope': 'geo', 'placeId': pid, 'name': entry.get('name'), 'city': entry.get('city'), 'errors': id_errs})
        if errs:
            validation_issues.append({'scope': 'geo', 'placeId': pid, 'name': entry.get('name'), 'errors': errs})
        if not id_errs and not errs:
            accepted_geo.append(copy.deepcopy(entry))

    if target_places is not None:
        missing_geo = sorted(set(target_places) - seen_geo)
        if missing_geo:
            validation_issues.append({'scope': 'geo', 'placeId': ','.join(missing_geo), 'errors': ['targets-places.json 存在缺失记录']})

    # 2. Validate planning records
    seen_plan = set()
    accepted_plan = []
    for entry in plan_records:
        pid = entry.get('placeId')
        errs = []
        id_errs = []
        if not pid or not isinstance(pid, str):
            id_errs.append('缺少有效 placeId')
        elif pid in seen_plan:
            errs.append('重复 placeId')
        seen_plan.add(pid)

        if target_profiles is not None:
            if pid not in target_profiles:
                id_errs.append('placeId 不在 targets-profiles.json')
            elif entry.get('name') != target_profiles[pid]['name']:
                id_errs.append('与 targets-profiles.json 名称不一致')

        cat = con.execute('SELECT id,name,city FROM knowledge_places WHERE id=?', (pid,)).fetchone() if pid else None
        prof = con.execute('SELECT place_id,name FROM scenic_profiles WHERE place_id=?', (pid,)).fetchone() if pid else None
        if not cat or cat['name'] != entry.get('name') or ('city' in entry and entry.get('city') != cat['city']):
            id_errs.append('目录身份不符 knowledge_places')
        if not prof or prof['name'] != entry.get('name'):
            id_errs.append('静态资料表身份不符 scenic_profiles')

        v = entry.get('visit')
        check_source_block('visit', v, errs)
        if isinstance(v, dict) and v.get('classification') != 'unknown':
            try:
                mn, typ, mx = float(v['minHours']), float(v['typicalHours']), float(v['maxHours'])
                span = max(1, int(v.get('spanDays') or 1))
                if not (0 < mn <= typ <= mx <= 24 * span):
                    errs.append('visit 时长不满足 0 < min <= typical <= max')
            except Exception:
                errs.append('visit 时长数值缺失或非法')
            tod = v.get('bestTimeOfDay') or []
            if not tod or not set(tod) <= TOD_VALUES:
                errs.append(f'visit.bestTimeOfDay 非法: {tod}')
            elif tod != ['any'] and not str(v.get('timeOfDayReason') or '').strip():
                errs.append('visit 非 any 须提供 timeOfDayReason')

        ents = entry.get('entrances')
        if not isinstance(ents, list) or not ents:
            errs.append('entrances 须为非空数组')
        else:
            for idx, e in enumerate(ents):
                check_source_block(f'entrances[{idx}]', e, errs)
                if isinstance(e, dict):
                    if e.get('role') not in ROLES:
                        errs.append(f"entrances[{idx}].role 非法: {e.get('role')}")
                    if e.get('classification') != 'unknown' and not coord_in_yunnan(e.get('lng'), e.get('lat')):
                        errs.append(f'entrances[{idx}] 坐标缺失或越界')

        ac = entry.get('access')
        check_source_block('access', ac, errs)
        if isinstance(ac, dict) and ac.get('classification') != 'unknown':
            dm = ac.get('driveMinutes')
            if not isinstance(dm, (int, float)) or isinstance(dm, bool) or dm < 0:
                errs.append('access.driveMinutes 缺失或非法')
            if not str(ac.get('baseName') or '').strip() or not valid_date(ac.get('computedAt')):
                errs.append('access 缺少 baseName 或有效 computedAt')
            if ac.get('transferRequired') and not str(ac.get('transferNote') or '').strip():
                errs.append('access.transferRequired=true 但缺少 transferNote')

        if id_errs:
            identity_mismatches.append({'scope': 'planning', 'placeId': pid, 'name': entry.get('name'), 'errors': id_errs})
        if errs:
            validation_issues.append({'scope': 'planning', 'placeId': pid, 'name': entry.get('name'), 'errors': errs})
        if not id_errs and not errs:
            accepted_plan.append(copy.deepcopy(entry))

    if target_profiles is not None:
        missing_plan = sorted(set(target_profiles) - seen_plan)
        if missing_plan:
            validation_issues.append({'scope': 'planning', 'placeId': ','.join(missing_plan), 'errors': ['targets-profiles.json 存在缺失记录']})

    if identity_mismatches or validation_issues:
        con.close()
        payload = {'identityMismatches': identity_mismatches, 'validationIssues': validation_issues}
        raise SystemExit('校验未通过，已中止且未写入数据库：' + json.dumps(payload, ensure_ascii=False))

    # 3. Backup SQLite before schema migration or data write
    args.backup.parent.mkdir(parents=True, exist_ok=True)
    backup_created = False
    if not args.backup.exists():
        with sqlite3.connect(args.backup) as destination:
            con.backup(destination)
        backup_created = True

    # 4. Ensure 0014 migration columns exist and apply merge atomically
    kp_cols = {row['name'] for row in con.execute('PRAGMA table_info(knowledge_places)')}
    sp_cols = {row['name'] for row in con.execute('PRAGMA table_info(scenic_profiles)')}
    has_migrations_table = bool(
        con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='d1_migrations'").fetchone()
    )

    coords_written = 0
    area_poi_written = 0
    type_exception_count = 0
    skipped_by_reason = collections.Counter()

    with con:
        for col_name, ddl in KNOWLEDGE_PLACES_DDL:
            if col_name not in kp_cols:
                con.execute(ddl)
        if 'planning_json' not in sp_cols:
            con.execute('ALTER TABLE scenic_profiles ADD COLUMN planning_json TEXT')
        if has_migrations_table:
            con.execute("INSERT OR IGNORE INTO d1_migrations(name) VALUES('0014_place_geo_planning.sql')")

        for entry in accepted_geo:
            pid = entry['placeId']
            name = entry['name']
            city = entry['city']
            status = entry['status']
            checked_at = entry.get('queriedAt') or stamp[:10]
            if status == 'matched':
                area_flag = 1 if entry.get('areaPoi') is True else 0
                district = (entry.get('district') or '').strip() or None
                adcode = (str(entry.get('adcode') or '')).strip() or None
                cur = con.execute(
                    '''
                    UPDATE knowledge_places
                    SET lng=?, lat=?, crs=?, amap_poi_id=?, geo_status='matched',
                        geo_checked_at=?, area_poi=?,
                        district=COALESCE(?, district), adcode=COALESCE(?, adcode),
                        updated_at=?
                    WHERE id=? AND name=? AND city=?
                    ''',
                    (
                        float(entry['lng']),
                        float(entry['lat']),
                        entry['crs'],
                        entry['amapPoiId'],
                        checked_at,
                        area_flag,
                        district,
                        adcode,
                        stamp,
                        pid,
                        name,
                        city,
                    ),
                )
                if cur.rowcount != 1:
                    raise RuntimeError(f'更新 knowledge_places 异常: {pid}')
                coords_written += 1
                area_poi_written += area_flag
                if entry.get('typeException'):
                    type_exception_count += 1
            else:
                cur = con.execute(
                    '''
                    UPDATE knowledge_places
                    SET lng=NULL, lat=NULL, crs=NULL, amap_poi_id=NULL,
                        geo_status=?, geo_checked_at=?, area_poi=0, updated_at=?
                    WHERE id=? AND name=? AND city=?
                    ''',
                    (status, checked_at, stamp, pid, name, city),
                )
                if cur.rowcount != 1:
                    raise RuntimeError(f'更新非匹配状态异常: {pid}')
                skipped_by_reason[status] += 1

        for entry in accepted_plan:
            pl = entry.get('planning') if isinstance(entry.get('planning'), dict) else {}
            if isinstance(pl.get('visit'), dict) and isinstance(pl['visit'].get('timeOfDayReason'), str):
                pl['visit']['timeOfDayReason'] = LEADING_LABEL_PREFIX_RE.sub('', pl['visit']['timeOfDayReason'], count=1)
            for ent in pl.get('entrances') or []:
                if isinstance(ent, dict) and isinstance(ent.get('note'), str):
                    ent['note'] = LEADING_LABEL_PREFIX_RE.sub('', ent['note'], count=1)
            if isinstance(pl.get('access'), dict) and isinstance(pl['access'].get('transferNote'), str):
                pl['access']['transferNote'] = LEADING_LABEL_PREFIX_RE.sub('', pl['access']['transferNote'], count=1)
            cur = con.execute(
                'UPDATE scenic_profiles SET planning_json=?, merged_at=? WHERE place_id=? AND name=?',
                (json.dumps(entry, ensure_ascii=False), stamp, entry['placeId'], entry['name']),
            )
            if cur.rowcount != 1:
                raise RuntimeError(f"更新 scenic_profiles.planning_json 异常: {entry['placeId']}")

    db_matched = con.execute(
        "SELECT COUNT(*) FROM knowledge_places WHERE geo_status='matched' AND lng IS NOT NULL AND lat IS NOT NULL"
    ).fetchone()[0]
    db_not_found = con.execute(
        "SELECT COUNT(*) FROM knowledge_places WHERE geo_status='not_found' AND lng IS NULL AND lat IS NULL"
    ).fetchone()[0]
    db_ambiguous = con.execute(
        "SELECT COUNT(*) FROM knowledge_places WHERE geo_status='ambiguous' AND lng IS NULL AND lat IS NULL"
    ).fetchone()[0]
    db_area_poi = con.execute('SELECT COUNT(*) FROM knowledge_places WHERE area_poi=1').fetchone()[0]
    db_planning = con.execute('SELECT COUNT(*) FROM scenic_profiles WHERE planning_json IS NOT NULL').fetchone()[0]
    con.close()

    receipt = {
        'mergedAt': stamp,
        'migration': '0014_place_geo_planning.sql',
        'databaseBackup': rel_or_str(args.backup),
        'backupCreatedInThisRun': backup_created,
        'identityMismatchCount': 0,
        'geo': {
            'sourceFile': rel_or_str(args.geo),
            'sha256': hashlib.sha256(geo_bytes).hexdigest(),
            'totalRecords': len(accepted_geo),
            'writtenCoordinatesCount': coords_written,
            'areaPoiCount': area_poi_written,
            'typeExceptionCount': type_exception_count,
            'skippedCoordinatesCount': sum(skipped_by_reason.values()),
            'skippedByReason': {
                k: {
                    'count': skipped_by_reason[k],
                    'reason': (
                        '高德未收录独立景区主体POI（仅写 geo_status=not_found，坐标留 NULL）'
                        if k == 'not_found'
                        else '同城存在多个相距较远的相似候选主体POI，不硬选（仅写 geo_status=ambiguous，坐标留 NULL）'
                    ),
                }
                for k in sorted(skipped_by_reason)
            },
        },
        'planning': {
            'sourceFile': rel_or_str(args.planning),
            'sha256': hashlib.sha256(plan_bytes).hexdigest(),
            'totalRecords': len(accepted_plan),
            'writtenCount': len(accepted_plan),
            'skippedCount': 0,
            'skippedByReason': {},
        },
        'databaseTotalsAfterMerge': {
            'matchedCoordinatesCount': db_matched,
            'notFoundNullCoordinatesCount': db_not_found,
            'ambiguousNullCoordinatesCount': db_ambiguous,
            'areaPoiCount': db_area_poi,
            'planningProfilesCount': db_planning,
        },
    }

    args.receipt.parent.mkdir(parents=True, exist_ok=True)
    args.receipt.write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(receipt, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
