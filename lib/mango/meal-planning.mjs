import { randomUUID } from 'node:crypto';
import { periodOf } from './calendar-date.mjs';
import { normalizeCityName } from './trip-feasibility.mjs';

const textOf = item => (item.name || '') + ' ' + (item.time || '');
const lunchWords = /午[饭餐](?!后)|中饭|中午.{0,7}吃/;

// Use one definition for the creation check, day summary and reply.
// A named lunch moved to late afternoon no longer fills the midday slot.
export function isLunch(item) {
  const words = textOf(item);
  const named = item.activityKind === 'lunch' || lunchWords.test(words);
  if (item.type !== 'food' && !(named && item.type === 'rest')) return false;
  if (!named && /早餐|早饭|晚饭|晚餐|下午茶|夜宵/.test(words)) return false;
  const start = item.timing?.startMinute;
  return Number.isFinite(start) ? start >= 630 && start < 900 : named;
}

const declinesMeals = words => /不(?:用|想|需要|要|必)?(?:给我|帮我)?(?:安排|排|吃|推荐)?.{0,6}(?:餐|吃|午饭|晚饭|美食)|(?:吃饭|餐饮|三餐|午饭|午餐|晚饭|晚餐).{0,5}(?:不用|不排|自理|自带|自己|随意)|不排别的|只(?:要|排|看)景点|不加别的|留白|断食|禁食/.test(words);

// A local sightseeing day has no assumed train or flight at either end.
// Leave part-days, fixed plans and explicitly free time up to the traveller.
export function fullLocalDays(plan, words) {
  return !plan.stay && !plan.transport && !plan.lodging && plan.cities.length === 1 &&
    Boolean(plan.brief.origin) && normalizeCityName(plan.brief.origin) === normalizeCityName(plan.cities[0]) && !declinesMeals(words) && !hasFixedTime(words) &&
    !/半天|半日|只能|只(?:想|要|有)?(?:去|逛|玩|安排|排|上午|下午|晚上)|只休息|整天休息|自由活动|赶车|赶飞机|赶路|回程|返程|出站|接机|离开|有事|结束|开会|午后回|[点时]前/.test(words);
}

const mealMinutes = 60;
const margin = 30;
const lunchStart = end => Math.max(720, end + margin);
const fixedTime = /预约|预订|已订|订好|固定|入场|开场|门票|闭馆|关门|打烊|限时|开演|演出|日出|日落|航班|接送|赶车|返程|最晚|最早|准时|(?:[0-9一二两三四五六七八九十]+)\s*(?:点|时(?!间|长))|\d{1,2}\s*[:：]\s*\d{2}/;

// “轻松一点” describes pace. “下午一点” is a clock.
const hasFixedTime = text => fixedTime.test(text.replace(/(?:轻松|宽松|悠闲|舒服|随意|紧凑|慢|快)一点(?=儿|吧|啊|呀|[，。？！、\s,.!?]|$)/g, ''));

// A walk is often submitted as a rest card. A nap or a break stays put.
function isWalk(item) {
  const words = textOf(item);
  return item.type === 'rest' && /漫步|散步|溜达|慢走|闲逛/.test(words) && !/休息|午休|午睡|歇|坐|留白|放空/.test(words);
}

// A full local day can have back-to-back suggestions on either side of
// lunch. Only adjust a new, flexible draft. Check the whole tail first.
function makeLunchRoom(items, ends, words) {
  if (hasFixedTime(words) || /休息|午休|午睡|歇脚|留白/.test(words) ||
      items.some(item => item.timing.locked || hasFixedTime(textOf(item)) || item.type === 'rest' && !isWalk(item))) return -1;
  const index = ends.findIndex((end, i) => items[i].type === 'place' && end >= 660 && lunchStart(end) <= 810 &&
    items[i + 1]?.timing.startMinute >= 750 && (items[i + 1].type === 'place' || isWalk(items[i + 1])));
  if (index < 0) return -1;
  let earliest = lunchStart(ends[index]) + mealMinutes + margin;
  const moves = [];
  for (let i = index + 1; i < items.length; i++) {
    const item = items[i];
    const { startMinute, durationMinutes } = item.timing;
    if (startMinute >= earliest) break;
    if (earliest - startMinute > 90 || earliest + durationMinutes > (item.type === 'food' ? 1200 : 1080)) return -1;
    moves.push([item, earliest]);
    earliest += durationMinutes + margin;
  }
  for (const [item, startMinute] of moves) {
    item.timing = { ...item.timing, startMinute };
    item.period = periodOf(startMinute);
  }
  return index;
}

// Transport, rest breaks and unknown times cannot be moved to fit a meal.
// Never infer a specific restaurant, route duration or opening hours.
export function suggestMealInGap(trip, words, localDays = false) {
  if (declinesMeals(words)) return;
  for (let day = 0; day < trip.dayCount && trip.items.length < 210; day++) {
    const items = trip.items.filter(item => item.day === day);
    const visits = items.filter(item => item.type === 'place');
    const lateMeal = item => localDays && item.type === 'food' && item.timing?.startMinute >= 900;
    if (!visits.length || items.some(item => (!['place', 'rest'].includes(item.type) && !lateMeal(item)) ||
        !Number.isFinite(item.timing?.startMinute) || !Number.isFinite(item.timing?.durationMinutes) ||
        item.cityName !== visits[0].cityName || /酒店|旅馆|民宿|住宿|留白|自由活动/.test(item.name))) continue;
    items.sort((a, b) => a.timing.startMinute - b.timing.startMinute);
    const ends = items.map(({ timing }) => timing.startMinute + timing.durationMinutes);
    if (ends.some((end, i) => i + 1 < items.length && end > items[i + 1].timing.startMinute)) continue;
    const notes = items.map(textOf).join(' ');
    let lunchAt = -1;
    if (!lunchWords.test(notes) && !items.some(isLunch)) {
      lunchAt = ends.findIndex((end, index) => {
        const start = lunchStart(end);
        const next = items[index + 1];
        if (!next) return localDays && end >= 630 && start <= 810 && !items.some(item => item.timing.locked);
        return start <= 810 && next.timing.startMinute >= start + mealMinutes + margin;
      });
      if (lunchAt < 0 && localDays) lunchAt = makeLunchRoom(items, ends, words);
    }
    const lunch = lunchAt >= 0;
    const end = ends.at(-1);
    // On arrival and departure days only use a gap between two activities.
    // Dinner after a long visit is safe only on an interior day.
    if (!lunch && (day === 0 || day === trip.dayCount - 1 || visits.length !== 1 || items.some(lateMeal) ||
        end < 900 || end > 1200 || /晚餐|晚饭|晚宴|夜宵/.test(notes))) continue;
    const startMinute = lunch ? lunchStart(ends[lunchAt]) : Math.max(1080, end + margin);
    const lunchNote = lunchAt === items.length - 1
      ? '逛完就在附近找家小馆子慢慢吃，下午的时间先留给你自己安排。'
      : '就在上午逛的地方附近找家小馆子，吃完歇会儿，下午再接着走。';
    trip.items.push({
      id: 'item-' + randomUUID(), day, period: lunch ? 1 : 2, cityName: visits[0].cityName, type: 'food', routeRole: 'context',
      name: lunch ? '就近吃午饭' : '逛完吃晚饭',
      time: lunch ? lunchNote : '玩够了就在回去的路上找家小馆子坐下来吃，别为了赶饭点提前走。',
      timing: { startMinute, durationMinutes: mealMinutes }, evidence: { facts: [], sources: [] },
    });
  }
}
