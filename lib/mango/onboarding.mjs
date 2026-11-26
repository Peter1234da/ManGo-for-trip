// First-run onboarding: four screens of taps that seed the traveller profile.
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
    shoestring: '穷游', value: '性价比', comfort: '舒适', lavish: '不差钱' } },
  splurge: { key: 'budget.splurge', category: 'budget', multi: true, options: {
    stay: '住', food: '吃', fun: '玩', transport: '交通' } },
  accommodation: { key: 'accommodation.style', category: 'accommodation', multi: true, options: {
    boutique: '精品酒店', chain: '连锁酒店', luxury: '高档酒店', heritage: '特色民宿·老宅', apartment: '公寓酒店', hostel: '青旅', resort: '度假村' } },
  foodLikes: { key: 'food.likes', category: 'food', multi: true, options: {
    street: '本地小吃', oldbrand: '老字号', cafe: '咖啡甜品', seafood: '海鲜', veggie: '素食友好', fine: '精致餐厅' } },
  // 「其他」 is free text, so the page sends it to 团团 as a chat message instead.
  foodAvoid: { key: 'food.avoid', category: 'food', multi: true, options: {
    no_spicy: '不吃辣', vegetarian: '素食', halal: '清真', seafood_allergy: '海鲜过敏' } },
  weekend: { key: 'interests.weekend', category: 'interests', multi: true, options: {
    outdoors: '户外', museums: '逛展看博物馆', shopping: '逛街', photo: '拍照', cafes: '泡咖啡馆', sports: '运动' } },
};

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
