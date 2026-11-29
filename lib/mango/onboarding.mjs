// First-run onboarding: four screens of taps and one note that seed the traveller profile.
//
// The profile store only accepts memories backed by the user's own words (a
// `quote` found in `userText`). Taps have no words, so the browser sends option
// ids only, and this module turns them into fixed Chinese values. Each entry's
// quote reads 「首次引导：<选项>」 so the 记忆 page can show where it came from.
// What the user already said in chat is never overwritten: chat words win.

const ONBOARDING_SOURCE = '首次引导';
export const ONBOARDED_KEY = 'meta.onboarded';

export const ONBOARDING_GROUPS = {
  companions: { key: 'companions.usual', category: 'other', multi: true, options: {
    solo: '独自', couple: '情侣', family: '家人', kids: '带娃', elders: '带长辈', friends: '朋友' } },
  budgetLevel: { key: 'budget.level', category: 'budget', multi: false, options: {
    shoestring: '精打细算', value: '追求性价比', comfort: '舒适一点', lavish: '不差这点钱💰' } },
  splurge: { key: 'budget.splurge', category: 'budget', multi: true, options: {
    stay: '住', food: '吃', fun: '玩', transport: '交通' } },
  // 住宿按档次问，一档一选；括号里的说明一起存下，团团挑酒店时能直接对上星级。
  accommodation: { key: 'accommodation.style', category: 'accommodation', multi: false, options: {
    budget: '经济实惠（连锁快捷）', comfort: '舒适型（三星、精品）', upscale: '高档型（四星）', luxury: '豪华型（五星、度假村）' } },
  // 酒店会员：先点品牌，卡片翻过来再点等级。一个品牌记一条（loyalty.<品牌>），值是官网的等级名，排 Staycation 时按它讲权益。
  // 叫法和 lib/mango/loyalty.mjs 一致，由测试守着。
  loyalty: { key: 'loyalty', category: 'loyalty', multi: true, options: {} },
};

/** 问卷里的会员品牌和等级：[页面上的短名, 官网等级名]，从低到高。 */
export const LOYALTY_BRANDS = [
  { id: 'fliggy', name: '飞猪', tiers: ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'].map(tier => [tier, tier]) },
  { id: 'huazhu', name: '华住', tiers: [['银会员', '银会员'], ['金会员', '金会员'], ['铂金', '铂金会员']] },
  { id: 'marriott', name: '万豪', tiers: [['银卡', '尊贵银卡会员'], ['金卡', '尊贵金卡会员'], ['白金', '尊贵白金卡会员'], ['钛金', '尊贵钛金卡会员'], ['大使', '尊贵大使会员']] },
  { id: 'hilton', name: '希尔顿', tiers: [['银卡', '银会籍'], ['金卡', '金会籍'], ['钻石', '钻石会籍'], ['曜钻', '曜钻会籍']] },
  { id: 'ihg', name: '洲际', tiers: [['银卡', '银卡精英会员'], ['金卡', '金卡精英会员'], ['白金', '白金卡精英会员'], ['钻石', '钻石卡精英会员']] },
  { id: 'hyatt', name: '凯悦', tiers: [['探索者', '探索者'], ['冒险家', '冒险家'], ['环球客', '环球客']] },
  { id: 'accor', name: '雅高', tiers: [['银卡', '银卡'], ['金卡', '金卡'], ['白金', '白金卡'], ['钻石', '钻石卡']] },
  { id: 'shangrila', name: '香格里拉', tiers: [['翡翠', '翡翠级'], ['钻石', '钻石级'], ['帝星', '帝星级']] },
];
/** 选项编号（品牌_第几档）→ [档案编号, 官网等级名]。 */
export const LOYALTY_TIERS = Object.fromEntries(LOYALTY_BRANDS.flatMap(brand => brand.tiers.map(([, tier], i) => [`${brand.id}_${i}`, [`loyalty.${brand.id}`, tier]])));
for (const brand of LOYALTY_BRANDS) brand.tiers.forEach(([short], i) => { ONBOARDING_GROUPS.loyalty.options[`${brand.id}_${i}`] = `${brand.name}${short}`; });

function invalid(message) {
  return Object.assign(new Error(message), { status: 400, code: 'INVALID_ONBOARDING' });
}

/** Option ids → profile changes. Any unknown group or id is a 400; nothing free-form gets through. */
export function onboardingChanges(answers, { skipped = false } = {}) {
  if (answers != null && (typeof answers !== 'object' || Array.isArray(answers))) throw invalid('引导选项格式不正确。');
  const changes = [];
  for (const [group, picked] of Object.entries(answers || {})) {
    const spec = ONBOARDING_GROUPS[group];
    if (!spec) throw invalid('引导里有不认识的问题。');
    if (picked == null) continue;
    const ids = spec.multi ? picked : [picked];
    if (!Array.isArray(ids) || (!spec.multi && typeof picked !== 'string') || ids.length > Object.keys(spec.options).length) throw invalid('引导选项格式不正确。');
    const values = [...new Set(ids)].map(id => {
      if (typeof id !== 'string' || !Object.hasOwn(spec.options, id)) throw invalid('引导里有不认识的选项。');
      return spec.options[id];
    });
    if (!values.length) continue;
    if (group === 'loyalty') {
      const byKey = new Map();
      for (const id of Object.keys(spec.options).filter(id => ids.includes(id))) byKey.set(LOYALTY_TIERS[id][0], [LOYALTY_TIERS[id][1], spec.options[id]]);
      for (const [key, [tier, label]] of byKey) changes.push({ action: 'set', key, category: spec.category, value: tier, quote: `${ONBOARDING_SOURCE}：${label}` });
      continue;
    }
    const value = values.join('、');
    changes.push({ action: 'set', key: spec.key, category: spec.category, value, quote: `${ONBOARDING_SOURCE}：${value}` });
  }
  const done = skipped && !changes.length ? '跳过' : '完成';
  changes.push({ action: 'set', key: ONBOARDED_KEY, category: 'other', value: done, quote: `${ONBOARDING_SOURCE}：${done}` });
  return changes;
}

/** Someone with any memory, or any saved trip, has been here before. Guests are just looking around. */
export function needsOnboarding(profile, tripCount, accountKind) {
  if (accountKind === 'guest') return false;
  return !(Array.isArray(profile?.entries) && profile.entries.length) && !(tripCount > 0);
}

/** Bookkeeping entries (meta.*) are for the app, not memories: hidden from 团团 and the 记忆 page. */
export function withoutMeta(profile) {
  if (!profile || !Array.isArray(profile.entries)) return profile;
  return { ...profile, entries: profile.entries.filter(entry => !String(entry?.key || '').startsWith('meta.')) };
}

/**
 * Writes the answers through the normal profile store. Keys the user already has
 * (from chat, or an earlier run) are left alone. One retry on a revision race.
 */
export async function saveOnboarding(store, answers, options = {}) {
  const wanted = onboardingChanges(answers, options);
  for (let attempt = 0; ; attempt++) {
    const profile = await store.get();
    const existing = new Set(profile.entries.map(entry => entry.key));
    const changes = wanted.filter(change => !existing.has(change.key));
    const kept = wanted.filter(change => existing.has(change.key)).map(change => change.key);
    if (!changes.length) return { profile, saved: [], kept };
    const userText = changes.map(change => change.quote).join('\n');
    try {
      return { profile: await store.update({ expectedRevision: profile.revision, changes }, userText), saved: changes.map(change => change.key), kept };
    } catch (error) {
      if (error?.code !== 'PROFILE_REVISION_CONFLICT' || attempt) throw error;
    }
  }
}
