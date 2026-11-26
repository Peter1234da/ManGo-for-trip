// The tags under the chat title ("厦门 · 11/28–29 · 两天 · 独自 · 轻松 · 性价比"):
// which facts show, how they read, and what each tag's menu sends to 团团.
import type { Trip, TripBrief } from './types';
import { addDays } from '../../../lib/mango/calendar-date.mjs';

export type TagKind = 'destination' | 'dates' | 'days' | 'origin' | 'companions' | 'intensity' | 'style' | 'budget';
export type TripTag = { kind: TagKind; label: string };
export type TagChoices = { companions?: string; budget?: string };
/** One menu row: send a sentence for the user, put a sentence start in the composer, or locate. */
export type TagOption = { label: string; selected?: boolean; send?: string; prefill?: string; locate?: boolean; choice?: { key: keyof TagChoices; value: string } };
export type TagFacts = Omit<TripBrief, 'dayCount'> & { dayCount?: number };

export const TAG_NAMES: Record<TagKind, string> = {
  destination: '目的地', dates: '日期', days: '天数', origin: '出发地', companions: '同行', intensity: '节奏', style: '风格', budget: '预算',
};

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const dateOnly = (value: unknown): value is string => typeof value === 'string' && DATE.test(value) && !Number.isNaN(Date.parse(value + 'T00:00:00Z'));
const words = (value: unknown, max = 40) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;


/** "2026-11-28", 2 → "11/28–29"; across a month → "11/30–12/1". */
export function dateRange(start: string, dayCount = 1): string {
  const from = DATE.exec(start);
  if (!from) return '';
  const head = `${Number(from[2])}/${Number(from[3])}`;
  if (dayCount <= 1) return head;
  const to = DATE.exec(addDays(start, dayCount - 1))!;
  return `${head}–${to[2] === from[2] ? Number(to[3]) : `${Number(to[2])}/${Number(to[3])}`}`;
}

const NUMBERS = ['', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十'];
export function dayWord(count: number): string {
  return count >= 1 && count <= 10 ? `${NUMBERS[count]}天` : `${count} 天`;
}

/** What is known. The draft (or saved trip) wins for city, date and length; tag picks win for companions and budget. */
export function tagFacts(brief: TripBrief | null | undefined, trip: Trip | null | undefined, choices: TagChoices = {}): TagFacts {
  const days = (value: unknown) => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 21 ? value as number : undefined;
  const facts: TagFacts = {
    destination: words(trip?.cityName) || words(brief?.destination),
    startDate: dateOnly(trip?.startDate) ? trip.startDate : dateOnly(brief?.startDate) ? brief.startDate : undefined,
    dayCount: trip ? days(trip.dayCount) : days(brief?.dayCount),
    origin: words(brief?.origin, 20),
    companions: words(choices.companions) || words(brief?.companions),
    intensity: words(brief?.intensity, 10),
    style: words(brief?.style),
    budget: words(choices.budget) || words(brief?.budget),
  };
  return Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined)) as TagFacts;
}

/** Only known items, in reading order. Never a placeholder. */
export function tripTags(facts: TagFacts): TripTag[] {
  const tags: TripTag[] = [];
  const add = (kind: TagKind, label: string | undefined) => { if (label) tags.push({ kind, label }); };
  add('destination', facts.destination);
  add('dates', facts.startDate ? dateRange(facts.startDate, facts.dayCount || 1) : undefined);
  add('days', facts.dayCount ? dayWord(facts.dayCount) : undefined);
  add('origin', facts.origin ? `${facts.origin}出发` : undefined);
  add('companions', facts.companions);
  add('intensity', facts.intensity);
  add('style', facts.style && facts.style.length > 10 ? facts.style.slice(0, 10) + '…' : facts.style);
  add('budget', facts.budget);
  return tags;
}

const COMPANIONS: [string, string][] = [
  ['独自', '这次我一个人去'], ['情侣', '这次是和对象两个人去'], ['家人', '这次和家人一起去'],
  ['带娃', '这次要带娃'], ['带长辈', '这次要带长辈'], ['朋友', '这次和朋友一起去'],
];
const pick = (values: string[], current: string | undefined, send: (value: string) => string, key?: keyof TagChoices): TagOption[] =>
  values.map(value => ({ label: value, selected: value === current, send: send(value), ...(key ? { choice: { key, value } } : {}) }));

/**
 * Changing the length of a trip already on screen is an edit, not a redo: the
 * sentence says what to keep, so 团团 adjusts the draft instead of rebuilding it.
 */
export function dayCountText(count: number, current: number | undefined, hasPlan: boolean): string {
  if (!hasPlan || !current || count === current) return `天数改成 ${count} 天`;
  return count > current ? `天数改成 ${count} 天，前面排好的保留，多出来的天你来补` : `天数改成 ${count} 天，放不下的挪到剩下几天，实在放不下就去掉，回复里说一下去掉了哪些`;
}

/**
 * The little menu under one tag. `today` is YYYY-MM-DD in China, so a date cannot move into the past.
 * `hasPlan`: a draft or saved trip is on screen.
 */
export function tagOptions(kind: TagKind, facts: TagFacts, today: string, hasPlan = false): TagOption[] {
  switch (kind) {
    case 'destination':
      return [{ label: '换个目的地…', prefill: '目的地换成' }, { label: '再加一个城市…', prefill: '再加一个城市：' }];
    case 'dates': {
      const days = facts.dayCount || 1, start = facts.startDate!;
      const moves: [string, number][] = [['提前一天', -1], ['推后一天', 1], ['推后一周', 7]];
      return [
        ...moves.map(([name, delta]) => ({ name, date: addDays(start, delta) })).filter(move => move.date >= today)
          .map(move => ({ label: `${move.name}（${dateRange(move.date, days)}）`, send: `日期改成 ${dateRange(move.date, days)}` })),
        { label: '换个日期…', prefill: '出发日期改成' },
      ];
    }
    case 'days': {
      const counts = [1, 2, 3, 4, 5, 6, 7];
      if (facts.dayCount && !counts.includes(facts.dayCount)) counts.push(facts.dayCount);
      return counts.map(count => ({ label: dayWord(count), selected: count === facts.dayCount, send: dayCountText(count, facts.dayCount, hasPlan) }));
    }
    case 'origin':
      return [{ label: '用我的位置', locate: true }, { label: '换个出发地…', prefill: '出发地改成' }];
    case 'companions':
      return COMPANIONS.map(([value, send]) => ({ label: value, selected: value === facts.companions, send, choice: { key: 'companions', value } }));
    case 'intensity':
      return pick(['轻松', '适中', '紧凑'], facts.intensity, value => `节奏改成${value}`);
    case 'style': {
      const styles = ['热门打卡', '人少体验好'];
      return [...pick(styles, facts.style, value => `风格改成${value}`), { label: '换个说法…', prefill: '风格改成' }];
    }
    case 'budget':
      return pick(['穷游', '性价比', '舒适', '不差钱'], facts.budget, value => `这次预算改成${value}`, 'budget');
  }
}
