import { TripError } from './trip-document.mjs';
import { BRIEF_FIELDS, normalizeBriefValue } from './planning-brief.mjs';

const categories = new Set(['crowd', 'pace', 'schedule', 'budget', 'transport', 'accommodation', 'food', 'interests', 'loyalty', 'other']);
const preferenceKeys = {
  'crowd.avoid': ['avoidCrowds', 'crowd'],
  'pace.easy': ['easyPace', 'pace'],
  'budget.low': ['lowBudget', 'budget'],
  'transport.fewer_moves': ['fewerMoves', 'transport'],
};
const emptyProfile = () => ({ revision: 0, updatedAt: null, entries: [] });

function profileError(status, code, message, details = {}) {
  const error = new TripError(status, message, { code, ...details });
  error.code = code;
  return error;
}

function requiredText(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    throw profileError(400, 'INVALID_PROFILE_CHANGE', `${label}不完整或过长，请根据用户本次原话重新整理。`);
  }
  return value.trim();
}

export function quoteComparable(value) {
  return String(value).normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '');
}

function normalizeChanges(changes, userText) {
  if (!Array.isArray(changes) || !changes.length || changes.length > 12 || typeof userText !== 'string') {
    throw profileError(400, 'INVALID_PROFILE_CHANGE', '每次可以更新 1 至 12 条旅行记忆。');
  }
  const keys = new Set();
  return changes.map(change => {
    if (!change || !['set', 'forget'].includes(change.action) || typeof change.key !== 'string' || !/^[a-z][a-z0-9_.-]{0,79}$/.test(change.key) || keys.has(change.key)) {
      throw profileError(400, 'INVALID_PROFILE_CHANGE', '旅行记忆需要有效且不重复的编号。');
    }
    keys.add(change.key);
    const quote = requiredText(change.quote, 400, '记忆依据');
    // Only this authenticated user's current utterance may authorize a write.
    // Search results, earlier assistant replies and client-supplied profiles do not.
    // 比较时忽略标点、空格与全半角差异（模型常把"，"写成","），文字内容仍须逐字一致。
    const quoteKey = quoteComparable(quote);
    if (quoteKey.length < 2 || !quoteComparable(userText).includes(quoteKey)) {
      throw profileError(400, 'INVALID_PROFILE_QUOTE', '记忆依据必须逐字来自用户本次消息，不能从助手回复或网页资料中补写。');
    }
    if (change.action === 'forget') return { action: 'forget', key: change.key, quote };
    const value = requiredText(change.value, 240, '旅行偏好');
    const brief = BRIEF_FIELDS[change.key];
    if (brief) {
      // Trip essentials have a fixed category and format so the planning gate
      // can read them back without guessing.
      const normalized = normalizeBriefValue(change.key, value);
      if (normalized.error) throw profileError(400, 'INVALID_PROFILE_CHANGE', normalized.error);
      return { action: 'set', key: change.key, category: brief.category, value: normalized.value, quote };
    }
    if (!categories.has(change.category)) throw profileError(400, 'INVALID_PROFILE_CHANGE', '旅行记忆分类不正确。');
    const preference = preferenceKeys[change.key];
    if (preference && (change.category !== preference[1] || !['true', 'false'].includes(value))) {
      throw profileError(400, 'INVALID_PROFILE_CHANGE', '这条旅行取向需要对应分类与明确的 true 或 false 值。');
    }
    return { action: 'set', key: change.key, category: change.category, value, quote };
  });
}

function publicProfile(row) {
  if (!row) return emptyProfile();
  const entries = JSON.parse(row.entries);
  if (!Array.isArray(entries)) throw profileError(503, 'PROFILE_UNAVAILABLE', '旅行记忆暂时无法读取，请稍后再试。');
  return { revision: row.revision, updatedAt: row.updated_at, entries };
}

// Unstated preferences remain neutral. Product defaults are not personal facts.
// A budget level from onboarding (精打细算/追求性价比) counts as budget.low=true unless
// the profile also has an explicit budget.low, which always wins. 穷游/性价比 are what
// accounts that went through onboarding before 2026-11-28 have saved.
const LOW_BUDGET_LEVELS = new Set(['精打细算', '追求性价比', '穷游', '性价比']);
export function profilePreferences(profile) {
  const result = { avoidCrowds: false, easyPace: false, lowBudget: false, fewerMoves: false };
  const entries = Array.isArray(profile?.entries) ? profile.entries : [];
  const level = entries.find(entry => entry?.key === 'budget.level');
  if (level && LOW_BUDGET_LEVELS.has(level.value)) result.lowBudget = true;
  for (const entry of entries) {
    const preference = preferenceKeys[entry?.key];
    if (preference && ['true', 'false'].includes(entry.value)) result[preference[0]] = entry.value === 'true';
  }
  return result;
}

export function createTravelProfileStore(db, user) {
  if (!db) throw profileError(503, 'PROFILE_UNAVAILABLE', '旅行记忆库尚未就绪。');
  if (!user) throw profileError(401, 'PROFILE_UNAUTHENTICATED', '请先登录，再查看或保存自己的旅行记忆。');
  async function get() {
    const row = await db.prepare('SELECT entries, revision, updated_at FROM travel_profiles WHERE user_id = ?').bind(user).first();
    return publicProfile(row);
  }
  async function conflict() {
    throw profileError(409, 'PROFILE_REVISION_CONFLICT', '旅行记忆已有更新，请结合最新档案重新整理本次变化。', { profile: await get() });
  }
  return {
    get,
    async forget(input) {
      const previous = await get();
      if (!Number.isInteger(input?.expectedRevision) || input.expectedRevision < 0) throw profileError(400, 'INVALID_PROFILE_REVISION', '请提供当前档案版本。');
      if (previous.revision !== input.expectedRevision) return conflict();
      if (typeof input.key !== 'string' || !previous.entries.some(entry => entry.key === input.key)) throw profileError(404, 'PROFILE_ENTRY_NOT_FOUND', '这条记忆已不存在。');
      const entries = previous.entries.filter(entry => entry.key !== input.key);
      const updatedAt = new Date().toISOString();
      const receipt = await db.prepare('UPDATE travel_profiles SET entries = ?, revision = revision + 1, updated_at = ? WHERE user_id = ? AND revision = ?').bind(JSON.stringify(entries), updatedAt, user, previous.revision).run();
      if (!receipt.meta.changes) return conflict();
      return { entries, revision: previous.revision + 1, updatedAt };
    },
    async update(input, userText) {
      if (!Number.isInteger(input?.expectedRevision) || input.expectedRevision < 0) {
        throw profileError(400, 'INVALID_PROFILE_REVISION', '更新旅行记忆需要当前档案版本。');
      }
      const changes = normalizeChanges(input.changes, userText);
      const previous = await get();
      if (previous.revision !== input.expectedRevision) return conflict();
      const entries = new Map(previous.entries.map(entry => [entry.key, entry]));
      const updatedAt = new Date().toISOString();
      for (const change of changes) {
        if (change.action === 'forget') entries.delete(change.key);
        else entries.set(change.key, { key: change.key, category: change.category, value: change.value, quote: change.quote, updatedAt });
      }
      if (entries.size > 80) throw profileError(400, 'PROFILE_CAPACITY', '旅行记忆已满，请先合并或忘掉不再适用的偏好。');
      const profile = { revision: previous.revision + 1, updatedAt, entries: [...entries.values()] };
      const document = JSON.stringify(profile.entries);
      // One row holds the whole profile. A single compare-and-swap statement
      // makes every batch atomic and prevents cross-tab/device lost updates.
      const result = previous.revision === 0
        ? await db.prepare('INSERT INTO travel_profiles (user_id, entries, revision, updated_at) VALUES (?, ?, 1, ?) ON CONFLICT(user_id) DO NOTHING').bind(user, document, updatedAt).run()
        : await db.prepare('UPDATE travel_profiles SET entries = ?, revision = revision + 1, updated_at = ? WHERE user_id = ? AND revision = ?').bind(document, updatedAt, user, input.expectedRevision).run();
      if (!result.meta.changes) return conflict();
      return profile;
    },
  };
}
