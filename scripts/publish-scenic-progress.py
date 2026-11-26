"""Publish current scope and merge evidence above preserved historical ledgers."""
import collections
import json
from pathlib import Path
import sqlite3

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / 'artifacts/province-handoff-20261110'
OUT = BASE / 'coordinator'
progress = json.loads((OUT / 'progress.json').read_text())
scope = json.loads((BASE / 'scope-500.json').read_text())['places']
con = sqlite3.connect(ROOT / '.wrangler/state/v3/d1/miniflare-D1DatabaseObject/faaf2b0445ab934c3aac48ddf0cdfade8f9bac050be98993748742cdd2cb05fb.sqlite')
con.row_factory = sqlite3.Row
profiles = {r['place_id']: dict(r) for r in con.execute('SELECT * FROM scenic_profiles')}
references = [dict(r) for r in con.execute('SELECT * FROM scenic_dynamic_references ORDER BY place_id,reference_index')]
con.close()
labels = {'introduction': '介绍', 'highlights': '看点', 'suggestedDuration': '建议停留', 'entrances': '入口', 'routes': '路线', 'suitability': '适合人群'}
classification = {'official': '官方资料摘要', 'editorial': '编辑建议', 'unknown': '未知'}
totals = collections.Counter()
unknowns = collections.Counter()
for row in profiles.values():
    for key, field in json.loads(row['static_json']).items():
        totals[field['classification']] += 1
        if field['classification'] == 'unknown':
            unknowns[key] += 1
known_refs = sum(bool(r['official_url']) for r in references)
checked = sum(bool(r['last_checked_at']) for r in references)
done = progress['complete']
state = '完成' if done else '进行中'
summary = f"本轮{state}：500目标中，省级模板已交付 {progress['submitted']}，合格 ready {progress['ready']}，实际合并入库 {progress['merged']}。本地目录仍为16366条，其余{16366-len(profiles)}条仅目录。"
shared = f"""更新时间：{progress['updatedAt']}。{summary}

固定六项静态模板；未知可交付。已知字段均保留来源链接、采集日期与官方资料摘要/编辑建议分类。静态字段合计{sum(totals.values())}项，其中官方资料摘要{totals['official']}、编辑建议{totals['editorial']}、未知{totals['unknown']}。

动态引用{len(references)}项：{known_refs}项有官方URL、{len(references)-known_refs}项URL未知；{checked}项有实际链接核对日期。核对日期只说明入口访问，不证明规则正文、当天开放、票价或名额已核。动态值不进长期静态库；出行日确定后由 `lookup_place_facts → dynamicSources → read_source` 实时查，入口缺失则公开搜索。

旧资料已完整保全到[历史归档清单](../artifacts/province-handoff-20261110/coordinator/legacy-archive/manifest.json)，当前精确查询、词项检索和字段回读只使用新静态表。旧ks来源不可作为当前事实或执行规则；没有删除原始资料、行程或账户。

证据：[合并台账](../artifacts/province-handoff-20261110/coordinator/progress.json) · [冻结500目标](../artifacts/province-handoff-20261110/scope-500.json) · [已合并模板](../artifacts/province-handoff-20261110/coordinator/profiles-merged.json) · [模板审阅](../artifacts/province-handoff-20261110/coordinator/template-review.md)。
"""
province_table = '| 省份 | 目标 | 主文件交付 | 合格ready | 实际入库 |\n|---|---:|---:|---:|---:|\n'
for p in progress['provinces']:
    province_table += f"| {p['province']} | {p['targetCount']} | {p['submitted']} | {p['ready']} | {p['merged']} |\n"
tasks = '# 首轮500景点执行清单（静动态分离 v2）\n\n' + shared + '\n'
for checked_state, task in [(True, '冻结500条原ID：359条已有正式5A地域记录＋141条编辑选取的热门城市目标。'), (progress['ready'] == 500, '31省按固定六静态字段交付；未知不阻塞ready，已知附来源、日期与分类。'), (progress['merged'] == 500, '合格模板实际合并入本地独立静态表，目录保留。'), (True, '动态入口分表；旧库备份及可读归档，旧动态退出当前检索与执行。'), (True, '现有精确查询、静态检索、字段回读及按出行日实时查询入口衔接。')]:
    tasks += f"- [{'x' if checked_state else ' '}] {task}\n"
tasks += '\n' + province_table + '\n验收采用字段/ID/来源/计数的轻量核对和少量实际读取、代码逻辑审阅，未编写或运行回归测试。未部署云端、未重启替代本地服务、未改前端。\n'
checklist = '# 首轮500景点逐项完成清单\n\n' + shared + '\n| 省份 | 景点 | 原ID | 六字段状态 | 已知/未知 |\n|---|---|---|---|---:|\n'
details = '# 首轮500景点静态资料明细\n\n' + shared + '\n以下是当前独立静态库的逐目标六项摘要。原网页链接是依据；表中文字是整理摘要或编辑建议，不是逐字原文。父子、组合和两岸地域记录保留原ID，不能互相继承动态运营规则。\n\n'
def cell(value):
    return str(value).replace('|', '／').replace('\n', ' ')
for target in scope:
    row = profiles.get(target['id'])
    fields = json.loads(row['static_json']) if row else {}
    known = sum(f['classification'] != 'unknown' for f in fields.values())
    checklist += f"| {target['province']} | {cell(target['name'])} | `{target['id']}` | {'[x] 已合并ready' if row else '[ ] 待交付'} | {known}/{6-known} |\n"
    details += f"## {target['province']} · {target['name']}\n\nID：`{target['id']}`；状态：{'已合并ready' if row else '待交付'}；入选依据：{target['selectionReason']}。\n\n"
    if not row:
        continue
    details += '| 字段 | 内容 | 分类 | 采集日期 | 来源 |\n|---|---|---|---|---|\n'
    for key, label in labels.items():
        f = fields[key]
        sources = '、'.join(f'[来源{i+1}]({url})' for i, url in enumerate(f.get('sourceUrls', []))) or '未知'
        details += f"| {label} | {cell(f['value'])} | {classification[f['classification']]} | {f.get('collectedAt') or '未知'} | {sources} |\n"
        if f.get('note'):
            details += f"| 说明 | {cell(f['note'])} | | | |\n"
    refs = [r for r in references if r['place_id'] == target['id']]
    details += '\n动态官方入口（仅链接与核对日期，运营内容按出行日实时查）：\n\n'
    for r in refs:
        link = f"[官方入口]({r['official_url']})" if r['official_url'] else '未知'
        metadata = json.loads(r['metadata_json'])
        note = '；'.join(str(metadata[k]) for k in ('scope', 'note') if metadata.get(k))
        details += f"- {r['topic']}：{link}；最后核对：{r['last_checked_at'] or '未核对'}{('；'+note) if note else ''}。\n"
    details += '\n'

marker = '<!-- SCENIC_V2_CURRENT_END -->'
historic = '以下全部为旧任务历史归档，旧勾选、partial、动态数值和全目录补全门槛不适用于本轮；不得把旧价格、班次、时段作为当前推荐。'
for filename, current in [('scenic-knowledge-tasks.md', tasks), ('scenic-place-checklist.md', checklist), ('scenic-place-details.md', details)]:
    file = ROOT / 'docs' / filename
    before = file.read_text()
    if marker in before:
        before = before.split(marker, 1)[1].split('<summary>历史任务台账（仅归档）</summary>', 1)[-1].removeprefix('\n\n')
        if before.endswith('\n</details>\n'):
            before = before[:-len('\n</details>\n')]
    elif filename == 'scenic-knowledge-tasks.md':
        # Preserve the exact old current section as well as the older ledger.
        pass
    archive_file = OUT / ('before-v2-' + filename)
    if not archive_file.exists():
        archive_file.write_text(file.read_text())
    file.write_text(current + '\n' + marker + '\n\n---\n\n> ' + historic + '\n\n<details>\n<summary>历史任务台账（仅归档）</summary>\n\n' + before + '\n</details>\n')
report_shared = shared.replace('../artifacts/province-handoff-20261110/coordinator/', '').replace('../artifacts/province-handoff-20261110/', '../')
report = '# 全国500景点合并结果\n\n' + report_shared + '\n' + province_table
report += '\n未知字段分布：' + '、'.join(f'{labels[key]}{value}' for key, value in unknowns.items()) + '。\n'
report += '\n验证：[少量本地接口实际读取](readback.json)；修改代码已作逻辑审阅和语法检查。未运行回归测试，未进行浏览器、云端或完整模型对话验收。\n'
(OUT / 'RESULT.md').write_text(report)
print(json.dumps({'complete': done, 'merged': len(profiles), 'fields': dict(totals), 'unknownByField': dict(unknowns), 'dynamicReferences': len(references), 'knownDynamicUrls': known_refs, 'checkedReferences': checked}, ensure_ascii=False))
