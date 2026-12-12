// 团团评测的硬检查：只看结果本身能判断对错的东西，不需要模型打分。
// 每条检查返回 { id, label, pass, detail }；pass 为 null 表示这题不适用。

import { mismatchedArrival } from '../../lib/mango/place-identity.mjs';

const PERIOD = /^(?:早上|清晨|上午|中午|午后|下午|傍晚|晚上|夜里|夜间)/;
/** 卡片上那句话去掉钟点、时段、「建议」之后还剩多少内容。 */
export function noteBody(time) {
  return String(time || '')
    .replace(/^【待核实】\s*/, '')
    .replace(/^\d{1,2}[:：]\d{2}\s*/, '')
    .replace(PERIOD, '')
    .replace(/^(?:建议|可以)\s*/, '')
    .replace(/^[\d一二三四五六七八九十两半点:：]+(?:左右)?(?:出门|出发|到)?$/, '')
    .trim();
}

const substantive = item => item.type === 'place' || (item.type === 'food' && noteBody(item.time).length >= 8);
const placeKey = name => String(name || '').replace(/[（(][^）)]*[）)]/g, '').replace(/(?:国家级风景名胜区|风景名胜区|景区|公园)$/, '').trim();

/** 每天主要在哪座城：这一天景点和吃饭卡里出现最多的城市。 */
export function cityDays(items) {
  const byDay = new Map();
  for (const item of items) {
    if (!['place', 'food', 'rest'].includes(item.type) || !item.cityName) continue;
    const day = byDay.get(item.day) || new Map();
    day.set(item.cityName, (day.get(item.cityName) || 0) + 1);
    byDay.set(item.day, day);
  }
  const days = new Map();
  for (const counts of byDay.values()) {
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top) days.set(top[0].replace(/市$/, ''), (days.get(top[0].replace(/市$/, '')) || 0) + 1);
  }
  return Object.fromEntries(days);
}

export function checkCase(testCase, last, turns = []) {
  const reply = String(last?.reply || '');
  const proposal = last?.proposal || null;
  const items = Array.isArray(proposal?.items) ? proposal.items : [];
  const checks = [];
  const add = (id, label, pass, detail = '') => checks.push({ id, label, pass, detail });
  const wantsDraft = testCase.kind !== 'qa';

  if (testCase.tripMode && typeof testCase.expect?.staycation === 'boolean') {
    const expected = testCase.expect.staycation ? 'stay' : 'explore';
    add('tripMode', '走预期的规划模式', last?.tripMode?.mode === expected, last?.tripMode?.mode || '未返回模式');
  }
  if (typeof testCase.expect?.switched === 'boolean') {
    add('switched', '本轮纠偏状态符合预期', last?.tripMode?.switched === testCase.expect.switched);
  }

  // Staycation 两轮：用例里有「@pick」时，第一轮要先出 1–3 家各有定位的卡片，30 秒内。
  if (testCase.expect?.staycation && testCase.turns?.includes('@pick')) {
    const round = turns.find(t => t.result?.stayPicks?.length), picks = round?.result.stayPicks || [];
    add('picks', '第一轮先挑 1–3 家，各有定位', picks.length >= 1 && picks.length <= 3 && picks.every(pick => pick.slot), picks.map(pick => `${pick.slot}:${pick.name}`).join('；'));
    add('picksfast', '第一轮 30 秒内出卡片', !!round && round.ms <= 30000, round ? `${Math.round(round.ms / 1000)} 秒` : '');
  }

  if (testCase.expect?.replyMatches) add('replyMatches', `回复讲到了「${testCase.expect.replyMatches}」`, new RegExp(testCase.expect.replyMatches).test(reply), '');

  if (testCase.expect?.replyAvoids) add('replyAvoids', `回复没说「${testCase.expect.replyAvoids}」`, !new RegExp(testCase.expect.replyAvoids).test(reply), reply.match(new RegExp(testCase.expect.replyAvoids))?.[0] || '');
  add('draft', '出了草稿', wantsDraft ? items.length > 0 : null, wantsDraft ? `${items.length} 张卡` : '');

  if (wantsDraft && items.length) {
    const dayCount = Number(proposal.dayCount) || Math.max(...items.map(i => i.day)) + 1;
    const expected = testCase.expect || {};
    if (expected.days) add('days', '总天数符合要求', dayCount === expected.days, dayCount + ' 天');
    if (expected.origin) {
      const origin = last.tripBrief?.origin || turns.map(t => t.result?.tripBrief?.origin).filter(Boolean).at(-1);
      const depart = items.find(i => i.day === 0 && i.type === 'leave')?.cityName;
      const back = items.findLast(i => i.day === dayCount - 1 && i.type === 'arrive')?.cityName;
      const cities = [origin, depart, back].filter(Boolean).map(value => value.replace(/市$/, ''));
      add('origin', '从' + expected.origin + '出发且往返城市一致', !!origin && cities.every(city => city === expected.origin), cities.join('、'));
    }
    if (expected.cities?.length) {
      const visited = [...new Set(items.filter(item => item.type === 'place' && item.cityName).map(item => item.cityName.replace(/市$/, '')))];
      add('destination', '实际游览城市符合要求', visited.some(city => expected.cities.includes(city)), visited.join('、'));
    }
    const mismatch = mismatchedArrival(items, expected.cities);
    add('route', '每站说明里的抵达城市和活动所在城市一致', !mismatch, mismatch);
    const thin = [];
    for (let day = 0; day < dayCount; day++) {
      // 首尾天有城际交通（飞机、高铁）时只是赶路日，可以没有景点；否则首尾天至少 1 个，中间每天至少 2 个。
      const edge = day === 0 || day === dayCount - 1;
      const travelling = items.some(i => i.day === day && (i.type === 'leave' || i.type === 'arrive'));
      const n = items.filter(i => i.day === day && substantive(i)).length;
      if (n < (edge ? (travelling ? 0 : 1) : 2)) thin.push(`第${day + 1}天 ${n} 个`);
    }
    add('dense', '每天至少 2 个有内容的安排（赶路的首尾天不算）', thin.length === 0, thin.join('，'));

    const seen = new Map(), repeats = [];
    for (const item of items.filter(i => i.type === 'place')) {
      const key = placeKey(item.name);
      if (seen.has(key) && seen.get(key) !== item.day) repeats.push(`${item.name}（第${seen.get(key) + 1}、${item.day + 1}天）`);
      if (!seen.has(key)) seen.set(key, item.day);
    }
    add('norepeat', '同一景点不跨天重复', repeats.length === 0, repeats.join('，'));

    const cards = items.filter(i => i.type === 'place' || i.type === 'food');
    const written = cards.filter(i => noteBody(i.time).length >= 8);
    const share = cards.length ? written.length / cards.length : 1;
    add('howto', '景点/吃饭卡写了一句能照着玩的话（≥80%）', share >= 0.8, `${written.length}/${cards.length}`);

    const allocation = testCase.expect?.cityDaysAtLeast;
    if (allocation) {
      const days = cityDays(items), a = days[allocation.city] || 0, b = days[allocation.than] || 0;
      const explained = new RegExp(`${allocation.than}[^。！？\\n]{0,40}(?:多留|多给|留了|排了).{0,20}(?:因为|是因为|出片|更)`).test(reply);
      add('allocation', `${allocation.city}天数不少于${allocation.than}（或讲清了理由）`, a > 0 && (a >= b || explained), `${JSON.stringify(days)}`);
    }

    if (testCase.expect?.staycation) {
      add('hotel', '围绕一家酒店排（第1天有酒店卡）', items.some(i => i.day === 0 && i.type === 'place' && /酒店|饭店|度假|宾馆|客栈|民宿|山庄|山居|庄园|丽思|Club Med/i.test(i.name)), '');
      add('notfar', '本地度假不安排城际交通', !items.some(i => i.type === 'leave' || i.type === 'arrive'), '');
      const priced = /(?:[¥￥]\s*\d|\d+\s*元)/.test(reply);
      add('hotelprice', '酒店价格说明是查询时、还没预订', !priced || (/(?:查询时|查到的|刚查)/.test(reply) && /(?:没|未)(?:有)?(?:预订|订)/.test(reply)), '');
    }

    add('template', '回复不是代码模板兜底', !(/^草稿排好了：/.test(reply) || /留出[\d.]+小时左右慢慢逛/.test(reply)), '');
  }

  if (testCase.kind === 'qa') {
    const tail = reply.slice(-140);
    add('noform', '问答结尾没被拽去填表', !/(哪天出发|什么时候出发|玩几天|待几天|节奏.{0,6}(轻松|紧凑))/.test(tail), tail.replace(/\s+/g, ' ').slice(-60));
  }

  add('nosource', '没说「资料里/参考资料显示」', !/资料里|参考资料显示|资料给的建议|数据库显示/.test(reply), '');
  add('replied', '有回复', reply.trim().length > 0, `${reply.length} 字`);
  return checks;
}
