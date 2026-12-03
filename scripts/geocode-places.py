#!/usr/bin/env python3
"""给资料库地点补高德坐标（GCJ-02），规则沿用云南那一轮：只认景点主体、行政区要对得上、分不清就不硬选。

用法：python3 scripts/geocode-places.py <targets-places.json> <输出 geo.json>
可以随时停，再跑会接着上次的进度（进度存在输出文件旁边的 geo-progress.json）。
"""
import json, os, re, sys, time, datetime, math, threading, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
targets_path, out_path = Path(sys.argv[1]), Path(sys.argv[2])
progress_path = out_path.with_name('geo-progress.json')
KEY = next(l.split('=', 1)[1].strip().strip('"\'') for l in (ROOT / '.dev.vars').read_text().splitlines() if l.startswith('AMAP_SERVICE_KEY='))
TODAY = datetime.date.today().isoformat()

BAD_TYPE = re.compile(r'停车场|公交|地铁站|火车站|长途汽车站|住宿服务|宾馆|酒店|餐饮服务|汽车服务|道路名|通行设施|售票处|商务住宅|交通设施服务')
GOOD_TYPE = re.compile(r'风景名胜|科教文化服务|公园广场|特色商业街|体育休闲服务')
SUB_FACILITY = re.compile(r'办公室|管理处|管委会|管理局|公司|山庄|酒店|民宿|农家乐|宾馆|停车场|售票|游客中心|游客服务中心|入口|出口|[东南西北]门|[东南西北]大门|码头|索道|站$|分店|服务区|卫生间|厕所')
SUFFIX = re.compile(r'(?:国家级|国家|省级)?(?:生态|文化|文旅|休闲|风景|历史文化)?(?:旅游度假区|旅游景区|风景名胜区|旅游区|风景区|景区|景点|旅游点)$')
ADMIN = re.compile(r'^[\u4e00-\u9fa5]{1,5}?(?:自治县|县|区|市)')
PUNCT = re.compile(r'[\s•·\-—_()（）\[\]【】「」“”"\'、,，.。:：/]')

# 同时发几个请求，但总共每秒不超过 3 次。
last, gate = 0.0, threading.Lock()
# 这把钥匙线上团团也在用，每天的搜索额度有限：一次最多用 MAX_REQUESTS 次（默认 3000），给线上留出余量。
budget = int(os.environ.get('MAX_REQUESTS', '3000'))
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # 直连高德，绕过本机代理（走代理每次要等好几秒）
def amap(path, **params):
    global last
    params['key'] = KEY
    url = f'https://restapi.amap.com{path}?{urllib.parse.urlencode(params)}'
    global budget
    for attempt in range(6):
        with gate:
            if budget <= 0: raise SystemExit('这次的请求上限用完了，进度已保存，下次再跑会接着来。')
            budget -= 1
            wait = 0.34 - (time.time() - last)
            if wait > 0: time.sleep(wait)
            last = time.time()
        try:
            with opener.open(url, timeout=15) as res:
                data = json.load(res)
        except Exception:
            time.sleep(2 * (attempt + 1)); continue
        code = data.get('infocode')
        if code == '10000': return data
        if code in ('10021', '10019', '10020'): time.sleep(3 * (attempt + 1)); continue
        if code in ('10044', '10003'):
            budget = 0
            raise SystemExit(f'高德今日额度用完（{code}），进度已保存，明天再跑会接着来。')
        raise RuntimeError(f'高德返回 {code} {data.get("info")}')
    raise RuntimeError('高德连续失败')

def strip_region(s, city, province):
    """依次去掉开头的省名、市名（「湖北省武汉市东湖」→「东湖」）。"""
    for group in ((province + '省', province + '市', province), (city + '市', city + '州', city + '区', city)):
        for prefix in group:
            if prefix and s.startswith(prefix) and len(s) > len(prefix) + 1: s = s[len(prefix):]; break
    return s

def norm(name, city='', province=''):
    s = strip_region(PUNCT.sub('', name or ''), city, province)
    m = ADMIN.match(s)
    if m and len(s) - m.end() >= 3: s = s[m.end():]
    prev = None
    while prev != s:
        prev = s; t = SUFFIX.sub('', s)
        if len(t) >= 2: s = t
    return s

city_codes = {}
def city_prefix(city, province):
    key = (province, city)
    if key in city_codes: return city_codes[key]
    if city in ('北京', '重庆', '上海', '天津'):
        data = amap('/v3/config/district', keywords=city, subdistrict=0)
        code = data['districts'][0]['adcode'][:2]
    else:
        data = amap('/v3/config/district', keywords=city, subdistrict=0)
        ds = data.get('districts') or []
        prov = amap('/v3/config/district', keywords=province, subdistrict=0)['districts'][0]['adcode'][:2]
        ds = [d for d in ds if d['adcode'].startswith(prov)]
        city_level = [d for d in ds if d['level'] == 'city']
        pick = (city_level or ds or [None])[0]
        # 杨凌示范区这类高德不认的「城市」，退回到按省份限定范围。
        code = pick['adcode'][:4] if pick else prov
    city_codes[key] = code
    return code

def candidates(keywords, region, prefix):
    data = amap('/v3/place/text', keywords=keywords, city=region, citylimit='true', offset=10, page=1, extensions='all')
    out = []
    for p in data.get('pois') or []:
        ad, typ = str(p.get('adcode') or ''), p.get('type') or ''
        if not ad.startswith(prefix): continue
        if BAD_TYPE.search(typ) and not GOOD_TYPE.search(typ): continue
        if not p.get('location') or not p.get('id'): continue
        lng, lat = map(float, p['location'].split(','))
        out.append({'id': p['id'], 'name': p['name'], 'type': typ, 'address': p.get('address') if isinstance(p.get('address'), str) else '',
                    'adcode': ad, 'district': p.get('adname') or '', 'lng': lng, 'lat': lat})
    return out

def km(a, b):
    return math.hypot((a['lng'] - b['lng']) * 111 * math.cos(math.radians(a['lat'])), (a['lat'] - b['lat']) * 111)

def record(t, status, method='', poi=None, cands=(), note=''):
    r = {'placeId': t['placeId'], 'name': t['name'], 'city': t['city'], 'status': status, 'method': method if status == 'matched' else '',
         'amapPoiId': None, 'amapName': None, 'amapType': None, 'address': None, 'adcode': None, 'district': None,
         'lng': None, 'lat': None, 'crs': None, 'candidates': [], 'queriedAt': TODAY, 'note': note}
    if poi:
        r.update(amapPoiId=poi['id'], amapName=poi['name'], amapType=poi['type'], address=poi['address'], adcode=poi['adcode'],
                 district=poi['district'], lng=poi['lng'], lat=poi['lat'], crs='GCJ-02')
    if status == 'ambiguous':
        r['candidates'] = [{k: c[k] for k in ('id', 'name', 'address', 'lng', 'lat')} for c in list(cands)[:3]]
    return r

def county_of(name, city, province):
    """名字里写明的区县（如「兴文县僰人巨石阵」里的兴文），没有就是空。"""
    s = strip_region(PUNCT.sub('', name), city, province)
    m = ADMIN.match(s)
    return re.sub(r'(?:自治县|县|区|市)$', '', m.group(0))[:2] if m and len(s) - m.end() >= 3 else ''

def checked(t, method, poi, note=''):
    county = county_of(t['name'], t['city'], t['province'])
    if county and not (poi['district'] or '').startswith(county) and county not in (poi['address'] or ''):
        return record(t, 'ambiguous', cands=[poi], note=f'名称里写的是{county}，高德结果在{poi["district"]}，需人工判断')
    return record(t, 'matched', method, poi, note=note)

def resolve(t):
    prefix = city_prefix(t['city'], t['province'])
    region = t['city'] if t['city'] in ('北京', '重庆') else t['city']
    wanted = norm(t['name'], t['city'], t['province'])
    parts = [norm(x, t['city'], t['province']) for x in re.split(r'[-—–•·]', strip_region(t['name'], t['city'], t['province'])) if x.strip()]
    if len(parts) > 1: t = {**t, 'aliases': t['aliases'] + [parts[0]]}
    aliases = {norm(a, t['city'], t['province']) for a in t['aliases']} - {wanted, ''}
    seen = []
    queries = [t['name']] + [a for a in t['aliases'] if a != t['name']] + ([wanted] if wanted != t['name'] and len(wanted) >= 3 else [])
    for query, scope in [(q, region) for q in dict.fromkeys(queries)] + [(t['name'], t['province'])]:
        cs = candidates(query, scope, prefix)
        seen += [c for c in cs if c['id'] not in {s['id'] for s in seen}]
        exact = [c for c in cs if norm(c['name'], t['city'], t['province']) == wanted or c['name'] == t['name']]
        alias = [c for c in cs if norm(c['name'], t['city'], t['province']) in aliases]
        for method, hits in (('exact', exact), ('alias', alias)):
            if not hits: continue
            scenic = [c for c in hits if GOOD_TYPE.search(c['type'])] or hits
            if all(km(scenic[0], c) <= 3 for c in scenic): return checked(t, method, scenic[0])
            national = [c for c in scenic if '国家级景点' in c['type']]
            if len(national) == 1: return checked(t, method, national[0], note='同名多条，取高德标为国家级景点的那条')
            return record(t, 'ambiguous', cands=scenic, note='同城有多个同名地点，相距超过3公里')
    # 名称只是部分一致：库里的名字被高德名字完整包含（或反过来），且不是停车场、售票处这类附属点。
    fuzzy = []
    for c in seen:
        n = norm(c['name'], t['city'], t['province'])
        if SUB_FACILITY.search(c['name']) and not SUB_FACILITY.search(t['name']): continue
        if len(wanted) >= 2 and wanted in n and len(n) - len(wanted) <= 4: fuzzy.append(c)
        elif len(n) >= 3 and n in wanted and len(n) / len(wanted) >= 0.6: fuzzy.append(c)
    if fuzzy:
        scenic = [c for c in fuzzy if GOOD_TYPE.search(c['type'])] or fuzzy
        if all(km(scenic[0], c) <= 3 for c in scenic):
            return checked(t, 'fuzzy', scenic[0], note=f'名称部分一致：库内「{t["name"]}」↔ 高德「{scenic[0]["name"]}」，行政区与类型对得上')
        return record(t, 'ambiguous', cands=scenic, note='只有名称部分一致的候选，且彼此相距超过3公里')
    return record(t, 'not_found', note='本市（含别名、放宽到全省）未找到名称对得上的景点主体')

targets = json.loads(targets_path.read_text())
done = json.loads(progress_path.read_text()) if progress_path.exists() else {}
todo = [t for t in targets if t['placeId'] not in done]
def work(t):
    try: done[t['placeId']] = resolve(t)
    except SystemExit: raise
    except Exception as e: print(f'跳过 {t["name"]}：{e!r}（下次再跑会重试）', flush=True)
try:
    for t in {(t['province'], t['city']): t for t in todo}.values(): city_prefix(t['city'], t['province'])
    with ThreadPoolExecutor(3) as pool:
        for i, _ in enumerate(pool.map(work, todo)):
            if i % 20 == 0:
                progress_path.write_text(json.dumps(dict(done), ensure_ascii=False))
                print(f'{len(done)}/{len(targets)}', flush=True)
finally:
    # 没跑完也把已查好的写出来，合并时只合并查过的。
    progress_path.write_text(json.dumps(dict(done), ensure_ascii=False))
    out = [done[t['placeId']] for t in targets if t['placeId'] in done]
    out_path.write_text(json.dumps(out, ensure_ascii=False, indent=1))
from collections import Counter
print('完成', len(out), '/', len(targets), Counter(r['status'] for r in out), Counter(r['method'] for r in out if r['method']))
