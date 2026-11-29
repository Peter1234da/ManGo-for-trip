import { CITY_COORDS } from './trip-feasibility.mjs';
import { cardLibrary } from './agent-catalog.mjs';

export const modeSwitchNotice = {
  explore: '看你这次想逛的地方挺多，先按「探索旅行」帮你排了；想纯放松，回首页切到 Staycation 就行。',
  stay: '看你这次主要想找个好地方歇着，先按「Staycation」帮你排了；想多逛几个地方，回首页切到探索旅行就行。',
};

export function parseTripMode(value) {
  if ((value?.mode === 'stay' || value?.mode === 'explore') && typeof value.manual === 'boolean') {
    return { mode: value.mode, manual: value.manual };
  }
  return { mode: 'explore', manual: false };
}

// 只认「酒店本身就是目的」的说法。点名酒店、私汤、温泉酒店、好酒店、住一晚都不算：
// 用户可能白天出去玩、晚上回好酒店歇着，那是探索旅行，酒店只是住处。
export function hasStaySignal(text) {
  return /不想出门|哪(?:儿|里)?也不(?:想)?去|就在酒店(?:里)?(?:待|呆|躺)|酒店里(?:待|呆|躺)着|待在酒店|躺平|补觉|睡到(?:自然醒|周日|中午)/.test(String(text || ''));
}

const placeNames = new Map(Object.keys(CITY_COORDS).map(city => [city, city]));
for (const card of cardLibrary) {
  for (const name of [card.name, ...card.aliases]) {
    if (/^[\p{Script=Han}a-zA-Z0-9·]{2,}$/u.test(name)) placeNames.set(name, card.name);
  }
}
// 长名称优先，避免把“丽江古城”同时算成一座城和一个景点。
const knownPlaces = new RegExp([...placeNames.keys()].sort((a, b) => b.length - a.length).join('|'), 'gu');
const placeSuffix = /^[\p{Script=Han}]{1,12}(?:公园|博物馆|古镇|古城|影城|乐园|广场|步行街|景区|胡同|山|湖|寺|塔|宫|院|园|坛|滩|桥|路|街|谷|峰|岛|村|门)$/u;

function namesThreePlaces(text) {
  const names = new Set();
  for (const part of text.split(/[、，,。！？；;\n]/u)) {
    const listed = part.trim().replace(/^.*(?:想去|想看|游览|参观|去逛|先去|再去|去)/u, '').replace(/(?:走走|看看|逛逛)$/, '');
    // 目录以外，也接受以常见地点后缀结尾的独立列举项。
    const known = [...part.matchAll(knownPlaces)];
    if (known.length) {
      for (const match of known) names.add(placeNames.get(match[0]));
    } else if (placeSuffix.test(listed) && !/^(?:我|想|要|喜欢|找个|附近|随便)/.test(listed)) {
      names.add(listed);
    }
    if (names.size >= 3) return true;
  }
  return false;
}

// 没有强信号的自动态留到读需求之后；手动选择和强信号都可以在调用前定下来。
export function tripModeFromSignals(requested, text = '') {
  const { mode, manual } = parseTripMode(requested);
  const stay = hasStaySignal(text);
  const explore = /特种兵|打卡|攻略|逛遍|全逛|都要去/.test(text) || namesThreePlaces(text);
  if (manual) {
    const switched = mode === 'stay' ? explore && !stay : stay && !explore;
    return { mode: switched ? (stay ? 'stay' : 'explore') : mode, manual, switched, reason: switched ? 'conflict' : 'manual' };
  }
  if (!stay && !explore) return null;
  return { mode: stay ? 'stay' : 'explore', manual, switched: false, reason: 'strong-signal' };
}

export function tripModeFromHint(hint) {
  return { mode: hint === 'stay' ? 'stay' : 'explore', manual: false, switched: false, reason: ['stay', 'explore'].includes(hint) ? 'model' : 'default' };
}

export function resolveTripMode({ requested, text, modelHint }) {
  return tripModeFromSignals(requested, text) ?? tripModeFromHint(modelHint);
}
