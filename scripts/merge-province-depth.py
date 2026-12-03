#!/usr/bin/env python3
"""把一批省份的坐标、体验层、可排程字段合并进本地库。规则同云南两轮（merge-yunnan-geo-planning.py、merge-scenic-experience.py）。

用法：python3 scripts/merge-province-depth.py <资料目录>
资料目录里要有 targets-places.json、targets-profiles.json、geo.json、planning.json（已补坐标和车程）、experience-*.json。
任何一条身份或格式不对就整批不写；写之前把数据库备份到 <资料目录>/before.sqlite。
"""
import collections, datetime, hashlib, json, re, sqlite3, sys
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
DIR = Path(sys.argv[1]).resolve()
DB = ROOT / '.wrangler/state/v3/d1/miniflare-D1DatabaseObject/faaf2b0445ab934c3aac48ddf0cdfade8f9bac050be98993748742cdd2cb05fb.sqlite'
PROVINCE_ADCODE = {'北京': '11', '广东': '44', '湖北': '42', '湖南': '43', '四川': '51', '重庆': '50', '陕西': '61', '云南': '53'}
EXPERIENCE = ['altitude', 'seasonality', 'walkingIntensity', 'food', 'onTheGround']
TOD = {'early_morning', 'morning', 'midday', 'afternoon', 'sunset', 'evening', 'any'}
ROLES = {'main', 'ticket', 'visitor_center', 'transfer', 'exit', 'parking'}
OPERATING = re.compile(r'[¥￥]|\d+(?:\.\d+)?\s*元|\d{1,2}[:：]\d{2}|末班|票价\s*\d')
LABEL_PREFIX = re.compile(r'^\s*(?:编辑建议|官方资料摘要|游客经验)\s*[：:]\s*')
stamp = datetime.datetime.now(datetime.timezone.utc).isoformat()


def valid_date(v):
    return bool(re.match(r'^\d{4}-\d\d-\d\d', str(v or '')))


def valid_url(v):
    u = urlparse(v) if isinstance(v, str) else None
    return bool(u and u.scheme in ('https', 'http') and u.hostname and '.' in u.hostname and not u.username)


def in_china(lng, lat):
    return all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in (lng, lat)) and 73 < lng < 136 and 3 < lat < 54


def source_block(label, b, errs, classes=('official', 'editorial', 'unknown')):
    if not isinstance(b, dict): errs.append(f'{label}: 缺少对象'); return False
    cls = b.get('classification')
    if cls not in classes: errs.append(f'{label}: classification 无效 ({cls})'); return False
    if cls == 'unknown': return False
    if not b.get('sourceUrls') or not all(valid_url(u) for u in b['sourceUrls']): errs.append(f'{label}: 缺少有效 sourceUrls')
    if not valid_date(b.get('collectedAt')): errs.append(f'{label}: collectedAt 无效')
    if cls == 'official' and len(str(b.get('evidenceQuote') or '').strip()) < 8: errs.append(f'{label}: official 缺 evidenceQuote')
    body = {k: v for k, v in b.items() if k not in ('sourceUrls', 'evidenceQuote', 'collectedAt', 'computedAt')}
    if OPERATING.search(json.dumps(body, ensure_ascii=False)): errs.append(f'{label}: 疑似票价或时刻')
    return True


def strip_labels(obj):
    if isinstance(obj, dict): return {k: strip_labels(v) for k, v in obj.items()}
    if isinstance(obj, list): return [strip_labels(v) for v in obj]
    return LABEL_PREFIX.sub('', obj, count=1) if isinstance(obj, str) else obj


con = sqlite3.connect(DB, timeout=30)
con.row_factory = sqlite3.Row
places = {t['placeId']: t for t in json.loads((DIR / 'targets-places.json').read_text())}
profiles = {t['placeId']: t for t in json.loads((DIR / 'targets-profiles.json').read_text())}
# 可排程字段要等入口坐标和车程算完才有，没有 planning.json 时这一批先不合并它。
geo_bytes = (DIR / 'geo.json').read_bytes()
plan_bytes = (DIR / 'planning.json').read_bytes() if (DIR / 'planning.json').exists() else b'null'
geo, plan = json.loads(geo_bytes), json.loads(plan_bytes)
plan_pending = plan is None
plan = plan or []
exp = [r for f in sorted(DIR.glob('experience-*.json')) for r in json.loads(f.read_text())]
issues = collections.defaultdict(list)

for g in geo:
    pid, errs = g.get('placeId'), issues[('geo', g.get('placeId'))]
    t = places.get(pid)
    row = con.execute('SELECT name,city,province FROM knowledge_places WHERE id=?', (pid,)).fetchone()
    if not t or not row or (row['name'], row['city']) != (g.get('name'), g.get('city')) or (t['name'], t['city']) != (g.get('name'), g.get('city')):
        errs.append('身份和名单或库里对不上'); continue
    if g.get('status') == 'matched':
        if not in_china(g.get('lng'), g.get('lat')): errs.append('坐标缺失或越界')
        if g.get('crs') != 'GCJ-02' or not g.get('amapPoiId'): errs.append('crs 或 amapPoiId 不对')
        if not str(g.get('adcode') or '').startswith(PROVINCE_ADCODE[row['province']]): errs.append(f'adcode {g.get("adcode")} 不在{row["province"]}')
        if g.get('method') == 'fuzzy' and not g.get('note'): errs.append('fuzzy 没写理由')
    elif g.get('status') in ('ambiguous', 'not_found'):
        if g.get('lng') is not None: errs.append('未匹配却带坐标')
    else: errs.append(f'status 非法 {g.get("status")}')
# 坐标可以分几天查完，查过的先合并；没查过的不动。
geo_pending = len(set(places) - {g.get('placeId') for g in geo})

for label, data in (('experience', exp),) + ((('planning', plan),) if not plan_pending else ()):
    ids = [d.get('placeId') for d in data]
    if set(ids) != set(profiles) or len(ids) != len(set(ids)): issues[(label, '*')].append(f'和名单不一致：缺 {sorted(set(profiles) - set(ids))}，多 {sorted(set(ids) - set(profiles))}')
    for d in data:
        row = con.execute('SELECT name FROM scenic_profiles WHERE place_id=?', (d.get('placeId'),)).fetchone()
        if not row or row['name'] != d.get('name'): issues[(label, d.get('placeId'))].append('身份和 scenic_profiles 对不上')

for d in exp:
    errs = issues[('experience', d['placeId'])]
    for f in EXPERIENCE:
        if f in (d.get('experience') or {}):
            source_block(f, d['experience'][f], errs, ('official', 'editorial', 'ugc', 'unknown') if f == 'onTheGround' else ('official', 'editorial', 'unknown'))
        elif f != 'onTheGround': errs.append(f'{f}: 缺字段')

for d in plan:
    errs = issues[('planning', d['placeId'])]
    v = d.get('visit')
    if source_block('visit', v, errs):
        try:
            a, b, c = float(v['minHours']), float(v['typicalHours']), float(v['maxHours'])
            if not 0 < a <= b <= c <= 24 * max(1, int(v.get('spanDays') or 1)): raise ValueError
        except Exception: errs.append('visit 时长非法')
        tod = v.get('bestTimeOfDay') or []
        if not tod or not set(tod) <= TOD or (tod != ['any'] and not v.get('timeOfDayReason')): errs.append('visit.bestTimeOfDay 非法或缺理由')
    for i, e in enumerate(d.get('entrances') or []):
        if e.get('role') not in ROLES: errs.append(f'entrances[{i}].role 非法')
        if source_block(f'entrances[{i}]', e, errs) and e.get('lng') is not None and not in_china(e.get('lng'), e.get('lat')): errs.append(f'entrances[{i}] 坐标越界')
    ac = d.get('access')
    if source_block('access', ac, errs):
        if not isinstance(ac.get('driveMinutes'), (int, float)) or ac['driveMinutes'] < 0 or not ac.get('baseName'): errs.append('access 车程或住处缺失')
        if ac.get('transferRequired') and not ac.get('transferNote'): errs.append('access 需换乘却没写在哪换')

bad = {f'{k[0]}:{k[1]}': v for k, v in issues.items() if v}
if bad:
    print(json.dumps(bad, ensure_ascii=False, indent=1)[:6000])
    raise SystemExit(f'校验没通过（{len(bad)} 条），数据库没有改动。')

backup = DIR / 'before.sqlite'
if not backup.exists():
    with sqlite3.connect(backup) as dst: con.backup(dst)

counts = collections.Counter()
with con:
    for g in geo:
        if g['status'] == 'matched':
            con.execute('''UPDATE knowledge_places SET lng=?,lat=?,crs='GCJ-02',amap_poi_id=?,geo_status='matched',geo_checked_at=?,area_poi=0,
                           district=COALESCE(?,district),adcode=COALESCE(?,adcode),updated_at=? WHERE id=? AND name=? AND city=?''',
                        (g['lng'], g['lat'], g['amapPoiId'], g['queriedAt'], g.get('district') or None, g.get('adcode') or None, stamp, g['placeId'], g['name'], g['city']))
        else:
            con.execute('''UPDATE knowledge_places SET lng=NULL,lat=NULL,crs=NULL,amap_poi_id=NULL,geo_status=?,geo_checked_at=?,area_poi=0,updated_at=?
                           WHERE id=? AND name=? AND city=?''', (g['status'], g['queriedAt'], stamp, g['placeId'], g['name'], g['city']))
        counts['geo_' + g['status']] += 1
    for d in exp:
        con.execute('UPDATE scenic_profiles SET experience_json=?,merged_at=? WHERE place_id=? AND name=?',
                    (json.dumps(strip_labels(d['experience']), ensure_ascii=False), stamp, d['placeId'], d['name']))
        counts['experience'] += 1
    for d in plan:
        con.execute('UPDATE scenic_profiles SET planning_json=?,merged_at=? WHERE place_id=? AND name=?',
                    (json.dumps(strip_labels(d), ensure_ascii=False), stamp, d['placeId'], d['name']))
        counts['planning'] += 1

receipt = {'mergedAt': stamp, 'geoPending': geo_pending, 'planningPending': plan_pending, 'databaseBackup': str(backup.relative_to(ROOT)), 'counts': counts,
           'sha256': {'geo': hashlib.sha256(geo_bytes).hexdigest(), 'planning': hashlib.sha256(plan_bytes).hexdigest()},
           'afterMerge': dict(con.execute('''SELECT
               (SELECT COUNT(*) FROM knowledge_places WHERE geo_status='matched' AND lng IS NOT NULL) AS geoMatched,
               (SELECT COUNT(*) FROM scenic_profiles WHERE experience_json IS NOT NULL) AS experienceProfiles,
               (SELECT COUNT(*) FROM scenic_profiles WHERE planning_json IS NOT NULL) AS planningProfiles''').fetchone())}
(DIR / 'receipt.json').write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(receipt, ensure_ascii=False, indent=2))
