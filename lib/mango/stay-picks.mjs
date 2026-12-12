// Staycation 第一轮：按城市、预算、日期从飞猪查候选，市中心高端五星排前面，再按三个定位各挑一家，
// 带上两条提醒（装修超过 10 年、周六比周五贵 40% 以上）。首页「帮我挑几家好酒店」和对话里的第一轮共用这一份。
import { searchStaycationHotels, searchFlyaiPackages } from './flyai.mjs';
import { pickStayHotels, packageFor, rankStayCandidates } from './staycation.mjs';
import { addDays } from './calendar-date.mjs';

const OLD_AFTER_YEARS = 10, WEEKEND_PREMIUM = 0.4;

/** 入住那一周的周五和周六（入住日是周日就看前两天）；已经过去就顺延一周。 */
export function weekendNights(checkIn, today) {
  const day = new Date(`${checkIn}T00:00:00Z`).getUTCDay();
  let friday = addDays(checkIn, day === 0 ? -2 : 5 - day);
  if (today && friday < today) friday = addDays(friday, 7);
  return { friday, saturday: addDays(friday, 1) };
}

/** 两条提醒，只用飞猪查到的真实数字；查不到就不提。 */
export function stayWarnings(hotel, weekend, year) {
  const warnings = [];
  const built = Number(String(hotel.renovated || '').slice(0, 4));
  if (built && year - built > OLD_AFTER_YEARS) warnings.push({ kind: 'old', text: `装修于 ${built} 年，设施可能偏旧` });
  const { fri, sat } = weekend || {};
  if (fri && sat && sat >= fri * (1 + WEEKEND_PREMIUM)) {
    warnings.push({ kind: 'weekend', text: `周六比周五贵约 ${Math.round((sat / fri - 1) * 100)}%（¥${Math.round(sat)} 对 ¥${Math.round(fri)}），能改周五住更划算` });
  }
  return warnings;
}

// Same city, filters, dates and hotel ID only. Fetch the two comparable
// nights while the model chooses, then query just the missing IDs.
async function weekendRates(first, input, flyai, signal, today) {
  if (!input.checkIn || !first.places?.length) return [];
  const { friday, saturday } = weekendNights(input.checkIn, today);
  return Promise.all([friday, saturday].map(async checkIn => {
    const checkOut = addDays(checkIn, 1);
    const sameStay = input.checkIn === checkIn && input.checkOut === checkOut;
    const found = sameStay ? first : await searchStaycationHotels({ ...input, checkIn, checkOut }, flyai, signal).catch(() => null);
    const byId = new Map((found?.places || []).map(place => [place.id, place.cost]));
    return async hotel => {
      if (byId.has(hotel.id) || !found || signal?.aborted) return byId.get(hotel.id) ?? null;
      const exact = await searchStaycationHotels({ city: input.city, hotel: hotel.name, checkIn, checkOut }, flyai, signal).catch(() => null);
      return exact?.places?.find(place => place.id === hotel.id)?.cost ?? null;
    };
  }));
}

/**
 * @param {{ city: string, budget?: number|null, checkIn?: string, checkOut?: string, mood?: string, keyword?: string }} input
 * @param {{ flyai: object, model: object|null, signal?: AbortSignal, today?: string }} deps
 */
export async function buildStayPicks(input, { flyai, model, signal, today = new Date().toISOString().slice(0, 10) }) {
  const found = await searchStaycationHotels(input, flyai, signal);
  const ranked = rankStayCandidates(found.places, input.city, input.mood);
  const [picks, rates] = await Promise.all([
    pickStayHotels({ places: ranked, mood: input.mood || '', budget: Number(input.budget) || null, model }),
    weekendRates(found, input, flyai, signal, today),
  ]);
  const [packages, weekends] = await Promise.all([
    Promise.all(picks.map(pick => searchFlyaiPackages(`${pick.name.replace(/[（(].*$/, '')} 套餐`, flyai, signal).catch(() => []))),
    Promise.all(picks.map(async hotel => {
      const [fri, sat] = await Promise.all(rates.map(price => price(hotel)));
      return { fri, sat };
    })),
  ]);
  const year = Number(today.slice(0, 4));
  return {
    ...found, places: ranked,
    picks: picks.map((pick, i) => ({ ...pick, package: packageFor(pick, packages.at(i), found.places), warnings: stayWarnings(pick, weekends.at(i), year) })),
  };
}
