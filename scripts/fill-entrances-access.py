#!/usr/bin/env python3
"""给资料员交回的 planning 补入口坐标和「从住处开车过去多久」，规则同云南那一轮。

用法：python3 scripts/fill-entrances-access.py <交付目录> <geo.json> <输出 planning.json>
读取交付目录里所有 planning-*.json；入口按 amapQuery 在高德上找，必须在本市、离景点不超过 30 公里；
车程用高德驾车路线，从下面固定的住处算到主入口或游客中心（没有就算到景点坐标）。
"""
import json, math, re, sys, datetime
from pathlib import Path

folder, geo_path, out_path = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
src = (Path(__file__).resolve().parent / 'geocode-places.py').read_text().split('targets = json.loads')[0]
sys.argv = [sys.argv[0], '/dev/null', str(out_path)]
exec(src)  # 复用 amap()、city_prefix()、km() 和类型规则

TARGETS = {t['placeId']: t for t in json.loads((folder / 'targets-profiles.json').read_text())} if (folder / 'targets-profiles.json').exists() else {}
geo = {g['placeId']: g for g in json.loads(geo_path.read_text())}

# 住处：多数城市用市中心或游客最常住的片区，同一城市的景点可以互相比较；离城很远、游客会住在景区边上的单独写。
BASE = {
    '北京': '王府井', '成都': '春熙路', '乐山': '乐山站', '南充': '南充北站', '巴中': '巴中站', '广元': '广元站', '广安': '广安南站',
    '绵阳': '绵阳站', '雅安': '雅安站', '甘孜': '康定市人民政府', '阿坝': '茂县人民政府', '重庆': '解放碑',
    '广州': '北京路步行街', '深圳': '深圳北站', '佛山': '佛山祖庙', '中山': '中山站', '惠州': '惠州站', '梅州': '梅州西站',
    '江门': '江门站', '河源': '河源东站', '清远': '清远站', '肇庆': '肇庆站', '阳江': '阳江站', '韶关': '韶关站',
    '武汉': '江汉路步行街', '宜昌': '宜昌东站', '恩施': '恩施站', '十堰': '武当山站', '咸宁': '赤壁北站', '神农架': '木鱼镇',
    '荆门': '荆门站', '襄阳': '襄阳东站', '黄冈': '麻城北站',
    '长沙': '五一广场', '岳阳': '岳阳东站', '常德': '常德站', '张家界': '张家界西站', '株洲': '株洲西站', '湘潭': '韶山南站',
    '湘西': '吉首站', '衡阳': '衡山西站', '邵阳': '新宁县人民政府', '郴州': '郴州西站',
    '西安': '钟楼', '咸阳': '钟楼', '商洛': '商洛站', '宝鸡': '宝鸡南站', '延安': '延安站', '渭南': '华山北站',
}
BASE_CITY = {'咸阳': '西安'}
OVERRIDE = {  # 景区在远郊、游客通常住在景区边上的
    '阿坝州九寨沟景区': '漳扎镇', '阿坝州黄龙风景名胜区': '川主寺镇', '阿坝州四姑娘山景区': '日隆镇', '阿坝州汶川特别旅游区': '汶川县人民政府',
    '甘孜州海螺沟景区': '磨西古镇', '甘孜州稻城亚丁旅游景区': '香格里拉镇', '乐山市峨眉山景区': '峨眉山站',
    '湘西州凤凰古城旅游区': '凤凰古城', '张家界市武陵源-天门山旅游区': '张家界西站',
}

TODAY = datetime.date.today().isoformat()
base_cache = {}

def place_poi(query, city, province, near=None, limit_km=30):
    prefix = city_prefix(city, province)
    for c in candidates(query, BASE_CITY.get(city, city), prefix if city not in BASE_CITY else city_prefix(BASE_CITY[city], province)):
        if near and km(c, near) > limit_km: continue
        return c
    return None

def base_of(t):
    name = OVERRIDE.get(t['name']) or BASE[t['city']]
    key = (t['city'], name)
    if key not in base_cache:
        base_cache[key] = place_poi(name, t['city'], t['province'])
        if base_cache[key]: base_cache[key]['label'] = name
    return base_cache[key]

def drive(a, b):
    data = amap('/v3/direction/driving', origin=f'{a["lng"]:.6f},{a["lat"]:.6f}', destination=f'{b["lng"]:.6f},{b["lat"]:.6f}', strategy=0)
    path = (data.get('route') or {}).get('paths') or []
    if not path: return None
    return round(int(path[0]['duration']) / 60), round(int(path[0]['distance']) / 1000, 1)

records, misses = [], []
for f in sorted(folder.glob('planning-*.json')):
    for p in json.loads(f.read_text()):
        t = TARGETS[p['placeId']]
        g = geo.get(p['placeId'])
        anchor = g if g and g.get('lng') is not None else None
        for e in p.get('entrances') or []:
            if e.get('classification') == 'unknown': continue
            poi = None
            for q in dict.fromkeys([e.get('amapQuery'), e.get('name')]):
                if q and (poi := place_poi(q, t['city'], t['province'], near=anchor)): break
            if poi:
                e.update(amapPoiId=poi['id'], lng=poi['lng'], lat=poi['lat'], amapName=poi['name'])
            else:
                e.update(amapPoiId=None, lng=None, lat=None)
                misses.append(f'{t["name"]}：入口「{e.get("name")}」在高德上没找到（查过 {e.get("amapQuery")}）')
        main = next((e for e in p.get('entrances') or [] if e.get('role') in ('main', 'visitor_center', 'ticket') and e.get('lng') is not None), None)
        target = main or anchor
        base = base_of(t)
        access = {'classification': 'unknown'}
        if target and base:
            res = drive(base, target)
            if res:
                minutes, dist = res
                if dist < 0.6: minutes, dist = 0, 0.0
                hubs = [e for e in p.get('entrances') or [] if e.get('role') == 'transfer'
                        or (e.get('role') == 'visitor_center' and re.search(r'换乘|观光车|环保车|摆渡|接驳', e.get('note') or ''))]
                transfer = bool(hubs)
                access = {'baseName': base['label'], 'baseAmapPoiId': base['id'], 'driveMinutes': minutes, 'driveKm': dist,
                          'computedBy': 'amap_driving', 'computedAt': TODAY, 'target': (main or {}).get('name') or t['name'],
                          'transferRequired': transfer,
                          'classification': 'editorial', 'sourceUrls': ['https://lbs.amap.com/api/webservice/guide/api/direction'], 'collectedAt': TODAY}
                if transfer:
                    access['transferNote'] = f'开车或打车先到{hubs[0]["name"]}，再换景区交通进去'
        if access['classification'] == 'unknown':
            misses.append(f'{t["name"]}：车程没算出来（住处 {bool(base)}，目的地 {bool(target)}）')
        p['access'] = access
        records.append(p)

out_path.write_text(json.dumps(records, ensure_ascii=False, indent=1))
print(f'写入 {len(records)} 条到 {out_path}')
print(f'问题 {len(misses)} 条'); [print(' -', m) for m in misses]
