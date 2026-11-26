#!/usr/bin/env python3
"""验收体验层交付：python3 evaluate.py yunnan/experience.json"""
import json, re, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
targets = {t['placeId']: t['name'] for t in json.loads((HERE / 'targets-yunnan.json').read_text())}
data = json.loads(Path(sys.argv[1]).read_text())
FIELDS = ['altitude', 'seasonality', 'walkingIntensity', 'food', 'onTheGround']
GATES = {'altitude': 1.0, 'seasonality': 0.9, 'walkingIntensity': 0.8, 'food': 0.8}
OFFICIAL = re.compile(r'gov\.cn|shilin\.com\.cn|chinastoneforest\.com|lijiang\.cn|daliwenlv\.com|xtbg\.ac\.cn|ynmuseum|xinhuanet\.com|yunnan\.cn|people\.com\.cn')
OPERATING = re.compile(r'[¥￥]|\d+(\.\d+)?\s*元|\d{1,2}[:：]\d{2}|末班|票价\s*\d')

ids = [d.get('placeId') for d in data]
problems, known = [], {f: 0 for f in FIELDS}
for d in data:
    pid = d.get('placeId')
    if pid not in targets: problems.append(f'{pid}: 不在目标名单')
    exp = d.get('experience', {})
    for f in FIELDS:
        v = exp.get(f)
        if v is None:
            if f != 'onTheGround': problems.append(f'{pid}.{f}: 缺字段')
            continue
        if v.get('classification') == 'unknown' or v.get('value') in ('', '未知', None): continue
        known[f] += 1
        if not v.get('sourceUrls'): problems.append(f'{pid}.{f}: 已知但无来源')
        if v.get('classification') == 'official' and not any(OFFICIAL.search(u) for u in v.get('sourceUrls', [])):
            problems.append(f'{pid}.{f}: 标official但无官方/政府来源，应改editorial')
        if not v.get('collectedAt'): problems.append(f'{pid}.{f}: 已知但无采集日期')
        if OPERATING.search(json.dumps(v, ensure_ascii=False)): problems.append(f'{pid}.{f}: 疑似运营数值')
        if f == 'seasonality' and (len(v.get('months', {})) != 12 or any(m in ('', None) for m in v.get('months', {}).values())):
            problems.append(f'{pid}.seasonality: 12个月未填全')
        if f == 'onTheGround' and len(v.get('sourceUrls', [])) < 2: problems.append(f'{pid}.onTheGround: ugc来源不足2个')

n = len(targets)
missing = set(targets) - set(ids)
dupes = len(ids) - len(set(ids))
print(f'记录 {len(data)}/{n}，缺 {len(missing)}，重复 {dupes}')
ok = not missing and not dupes and len(data) == n
for f in FIELDS:
    rate = known[f] / n
    gate = GATES.get(f)
    flag = '' if gate is None else ('✓' if rate >= gate else f'✗ 需≥{gate:.0%}')
    ok &= gate is None or rate >= gate
    print(f'{f:18s} 已知 {known[f]:>2}/{n} = {rate:.0%} {flag}')
print(f'问题 {len(problems)} 条'); [print(' -', p) for p in problems[:40]]
ok &= not problems
print('结论：', '通过，进入抽查' if ok else '未通过')
sys.exit(0 if ok else 1)
