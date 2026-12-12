import { buildTripTiming, formatMinute } from '../../packages/travel-kit/src/canvas.mjs';
import { addDays } from './calendar-date.mjs';
import { parseSpokenDays } from './planning-brief.mjs';

const periods = ['上午', '下午', '傍晚'];
const clean = value => String(value || '').replace(/[\r\n]+/g, ' ').trim();

// The period is already a group heading. Remove only the model's redundant label,
// never an instruction such as “下午从南门进” or “第2天再取行李”.
export function stopDescription(note) {
  return String(note || '').replace(/^\s*(?:第\s*[一二三四五六七八九十两\d]+\s*天\s*)?(?:清晨|早上|上午|中午|午后|下午|傍晚|晚上|夜间)\s*[|｜]\s*(?=\S)/u, '');
}

// Current cards, including food, rest and transport, in their actual order.
// Never infer a time, visit length or booking from a stop's name.
export function dayLines(trip, day, times) {
  const date = trip.startDate && addDays(trip.startDate, day);
  const lines = ['第' + (day + 1) + '天' + (date ? ' · ' + Number(date.slice(5, 7)) + '月' + Number(date.slice(8)) + '日' : '')];
  const receipts = new Map(), arrivals = new Set();
  const stops = new Map(trip.items.filter(item => item.day === day).map(item => [item.id, item]));
  for (const leg of trip.extras?.connections || []) {
    const from = stops.get(leg.fromId), to = stops.get(leg.toId);
    if (leg.status !== 'ready' || !leg.candidate || !leg.schedule?.departure || !leg.schedule.arrival ||
        from?.type !== 'leave' || to?.type !== 'arrive') continue;
    const { trainNo, departure, arrival } = leg.schedule;
    const line = '· ' + clean(from.name) + ' → ' + clean(to.name) + '｜可以坐' +
      (trainNo ? ' ' + clean(trainNo) + ' 这班，' : leg.mode === 'flight' ? '飞机，' : '火车，') +
      departure + ' 出发，' + arrival + ' 到。这是查到的候选班次，还没订票。';
    receipts.set(from.id, line);
    arrivals.add(to.id);
  }
  for (const [period, label] of periods.entries()) {
    const items = [...stops.values()].filter(item => item.period === period && !arrivals.has(item.id));
    if (!items.length) continue;
    lines.push(label);
    for (const item of items) {
      const route = receipts.get(item.id);
      if (route) { lines.push(route); continue; }
      const minute = times?.get(item.id)?.startMinute ?? item.timing?.startMinute;
      const time = Number.isFinite(minute) ? formatMinute(minute) : '';
      const note = stopDescription(clean(item.time)).replace(/^【待核实】/, '还要再确认一下，')
        .replace(/（自动顺延；前段预留\d+分钟机动，交通待核实）$/, '')
        .replace(/^\d{1,2}[:：]\d{2}(?=\s+\S)/u, old => time || old);
      const words = !note || /^[0-9:： ]+$/.test(note)
        ? (time || note ? '暂时排在' + (time || note) + '，时间还可以调。' : '具体时间还没定，先按这个顺序来。')
        : (time && !/\d{1,2}[:：]\d\d/.test(note) ? time + ' ' : '') + note + (/[。！？.!?]$/.test(note) ? '' : '。');
      lines.push('· ' + clean(item.name) + '｜' + words);
    }
  }
  return lines.length === 1 ? '第' + (day + 1) + '天还空着，暂时没排活动。' : lines.join('\n');
}

// Match only complete, unambiguous requests. New constraints, photos and
// questions about why an item was chosen still go through the normal agent.
export function localAnswer(input, context, scope) {
  if (context.hasImages || context.intent || context.stayChoice) return null;
  const text = input.trim().replace(/[。！!？?～~]+$/u, '').replace(/\s+/g, '');
  const trip = context.draft || context.trip;
  if (/^(?:你好呀?|嗨|哈喽|在吗|团团(?:你好|在吗)?|hi|hello)$/iu.test(text)) {
    const reply = trip ? '我在呢。想看看哪一天，还是有个地方想换掉？'
      : context.tripMode.mode === 'stay' ? '我在呢。想在哪座城市歇两天？' : '你好呀，我是团团。想好去哪儿玩了吗？还没定的话，跟我说说你有几天假，咱们一起挑。';
    return { kind: 'greeting', reply };
  }
  if (/^(?:谢谢(?:你|团团|啦|了|哦)?|多谢|辛苦了|谢啦)$/u.test(text)) return { kind: 'thanks', reply: '不客气，想到什么再来找我就好。' };
  if (!trip) return null;
  // A repeated origin is a confirmation only if both ends of this draft
  // independently agree. An actual change must still go through planning.
  const confirm = text.match(/^(?:对[，,]?|就)?([一二两三四五六七八九十\d]{1,3})天[，,、]?(?:我)?从?([\p{Script=Han}]{2,8}?)市?出发$/u);
  if (confirm && context.draft && !/[?？]/.test(input) && !scope.itemIds.length && !scope.days.length &&
      parseSpokenDays(confirm[1]) === trip.dayCount) {
    const start = trip.items.find(item => item.type === 'leave' && item.day === 0);
    const end = trip.items.findLast(item => item.type === 'arrive' && item.day === trip.dayCount - 1);
    const origin = confirm[2];
    if ([start, end].every(item => item?.cityName?.replace(/市$/, '') === origin)) {
      return { kind: 'confirmed_route', reply: '这版就是从' + origin + '出发，玩' + confirm[1] + '天，最后回到' + origin + '。草稿给你留着，觉得合适再点确认。' };
    }
  }
  const read = text.match(/^(?:帮我|给我|再)?(?:看一下|看看|看下|说说)?第([一二两三四五六七八九十\d]{1,3})[天日](?:都)?(?:有哪些安排|安排了什么|安排了啥|怎么安排的|去了哪里|去哪儿|去哪|的安排|的行程|行程是什么|有什么安排)$/u);
  if (read) {
    const day = parseSpokenDays(read[1]) - 1;
    if (!Number.isInteger(day) || day < 0 || day >= trip.dayCount) return null;
    // After a drag, the editor keeps the requested time and calculates a later
    // arrival from the new legs. Read the same value the user sees on the canvas.
    const connections = trip.extras?.connections;
    const times = connections?.length ? buildTripTiming({ trip, connections }).byId : undefined;
    const reply = dayLines(trip, day, times);
    return reply.length <= 8000 ? { kind: 'read_day', reply } : null;
  }
  if (/[?？]/.test(input) || scope.itemIds.length || scope.days.length !== 1 || scope.protectedDays?.length || scope.protectedIds?.length) return null;
  const change = text.match(/^(?:请)?(?:帮我|给我)?(?:把|将)?第([一二两三四五六七八九十\d]{1,3})[天日](上午|下午|傍晚)(?:的安排|的行程)?(?:改成|改为|换成|换为)自由活动$/u);
  if (!change) return null;
  const number = parseSpokenDays(change[1]), period = periods.indexOf(change[2]);
  if (number - 1 !== scope.days[0] || number > trip.dayCount) return null;
  const old = trip.items.filter(item => item.day === number - 1 && item.period === period);
  // Transport, fixed appointments, hotels and mixed slots require a judgment.
  if (old.length !== 1 || old[0].type !== 'place' || old[0].timing?.locked || /酒店|宾馆|民宿|入住|退房|航站|车站|机场|预订|已订|已预约/.test(old[0].name + old[0].time)) return null;
  const time = '这段时间留给你，临时想去哪儿都行，想歇一会儿也不用赶。';
  return {
    kind: 'free_period',
    reply: '第' + number + '天' + change[2] + '就留给你自由活动，原来安排的' + old[0].name + '先拿掉，其他安排都保留。看看这版草稿，合适就点下方确认。',
    operations: [{ type: 'remove', id: old[0].id }, { type: 'add', item: {
      dayNumber: number, period, name: '自由活动', time, type: 'rest', cityName: old[0].cityName || trip.cityName,
    } }],
  };
}
