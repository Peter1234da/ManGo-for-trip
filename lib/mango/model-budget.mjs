import { limitSetting } from './api-limits.mjs';

// Attribute the whole request to its starting day in UTC+8, including retries.
export const budgetDay = (now = Date.now()) => Math.floor((now + 28800000) / 86400000) * 86400000 - 28800000;
export const dailyTokensSql = `(
  (SELECT COALESCE(SUM(total_tokens),0) FROM agent_jobs WHERE user_id=? AND created_at>=? AND created_at<?)
  + (SELECT COALESCE(SUM(total_tokens),0) FROM standalone_model_usage WHERE user_id=? AND day_start=?)
)`;
export const dailyTokensParams = (user, day) => [user, day, day + 86400000, user, day];

export async function checkModelBudget(env, user, day) {
  const { tokens } = await env.DB.prepare('SELECT ' + dailyTokensSql + ' AS tokens').bind(...dailyTokensParams(user, day)).first();
  if (tokens >= limitSetting(env, 'AGENT_TOKENS_PER_DAY', 500000)) {
    throw Object.assign(new Error('今日模型用量已达上限，请明天继续。'), { status: 429, code: 'AGENT_TOKEN_LIMIT' });
  }
}

// A job has its own cumulative snapshot in agent_jobs. Only calls made
// outside jobs enter this second, aggregate-only ledger.
export function standaloneMeter(env, user) {
  const day = budgetDay();
  return {
    before: () => checkModelBudget(env, user, day),
    async record({ stage, model, usageKnown }, usage) {
      await env.DB.prepare(`INSERT INTO standalone_model_usage
        (user_id,day_start,stage,model,calls,unknown_calls,prompt_tokens,completion_tokens,cache_hit_tokens,total_tokens,updated_at)
        VALUES (?,?,?,?,1,?,?,?,?,?,?)
        ON CONFLICT(user_id,day_start,stage,model) DO UPDATE SET
        calls=calls+1, unknown_calls=unknown_calls+excluded.unknown_calls,
        prompt_tokens=prompt_tokens+excluded.prompt_tokens, completion_tokens=completion_tokens+excluded.completion_tokens,
        cache_hit_tokens=cache_hit_tokens+excluded.cache_hit_tokens, total_tokens=total_tokens+excluded.total_tokens,
        updated_at=excluded.updated_at`).bind(user, day, stage, model, usageKnown ? 0 : 1, usage.prompt_tokens,
        usage.completion_tokens, usage.cache_hit_tokens, usage.total_tokens, Date.now()).run();
    },
  };
}
