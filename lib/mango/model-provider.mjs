// Provider transport only. Tool validation, source provenance and mutations stay
// in the existing agent. Each conversation owns its own Responses replay state.
import { readToolStream } from './model-stream.mjs';

const failure = (message, status = 502, code = 'AGENT_ERROR') => Object.assign(new Error(message), { status, code });
const modelDefaults = Object.freeze({ model: 'deepseek-flash', baseUrl: 'https://api.deepseek.com', maxTokens: 9000, timeoutMs: 120000 });
const openaiDefaults = Object.freeze({ model: 'gpt-6.1-sol', baseUrl: 'https://api.openai.com/v1', maxTokens: 9000, timeoutMs: 120000 });
// 火山方舟（豆包）：OpenAI 兼容的 chat/completions，与 DeepSeek 走同一条请求路径。
const doubaoDefaults = Object.freeze({ model: 'doubao-seed-2-1-pro-260915', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', maxTokens: 9000, timeoutMs: 120000 });
// 阿里云百炼（通义千问）：OpenAI 兼容的 chat/completions，思考开关写作 enable_thinking。
const bailianDefaults = Object.freeze({ model: 'qwen4-max', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', maxTokens: 9000, timeoutMs: 180000 });
const PROVIDER_PREFIX = Object.freeze({ deepseek: 'DEEPSEEK', openai: 'OPENAI', doubao: 'DOUBAO', bailian: 'BAILIAN' });
const PROVIDER_LABEL = Object.freeze({ deepseek: 'DeepSeek', openai: 'OpenAI', doubao: '豆包', bailian: '百炼' });

/** chat/completions 请求里“要不要思考”这一项，各家写法不同。 */
export function thinkingFields(provider, thinking) {
  return provider === 'bailian' ? { enable_thinking: Boolean(thinking) } : { thinking: { type: thinking ? 'enabled' : 'disabled' } };
}

/**
 * chat/completions 里“用哪个模型、要不要思考、要不要联网”这几项。
 * 百炼：要思考的一步用主模型并联网搜索；不思考的快活（读需求、写话、挑酒店）用 fastModel，不联网，
 * 免得写话时搜来的说法盖过飞猪查到的价格和事实。
 */
export function requestFields(config, thinking) {
  const fast = !thinking && config.fastModel;
  return {
    model: fast ? config.fastModel : config.model,
    ...thinkingFields(config.provider, thinking),
    ...(config.provider === 'bailian' && thinking && config.search ? { enable_search: true } : {}),
  };
}

function bounded(value, min, max, fallback) {
  const raw = typeof value === 'string' ? value.trim() : value;
  if (raw == null || raw === '') return fallback;
  const number = Number(raw);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
}

export function modelConfigFromEnv(env = {}) {
  // Existing deployments stay on DeepSeek until the owner explicitly switches.
  const provider = String(env.AGENT_PROVIDER || 'deepseek').trim().toLowerCase();
  const prefix = PROVIDER_PREFIX[provider] || 'DEEPSEEK';
  return {
    provider, key: env[`${prefix}_API_KEY`], model: env[`${prefix}_MODEL`],
    baseUrl: env[`${prefix}_BASE_URL`], maxTokens: env[`${prefix}_MAX_TOKENS`],
    timeoutMs: env.AGENT_TIMEOUT_MS, reasoningEffort: env.OPENAI_REASONING_EFFORT,
    // 深度思考默认打开（DeepSeek / 豆包）；只有明确写 AGENT_THINKING=disabled 才关。
    thinking: String(env.AGENT_THINKING || 'enabled').trim().toLowerCase() !== 'disabled',
    // 百炼没写快模型时默认 qwen3.8-flash（只配一个 Key 的本地体验也和线上一样快）；写成空字符串表示不用快模型。
    fastModel: env[`${prefix}_FAST_MODEL`] ?? (provider === 'bailian' ? 'qwen3.8-flash' : undefined),
    // 百炼联网搜索默认打开；只有明确写 BAILIAN_SEARCH=disabled 才关。
    search: provider === 'bailian' && String(env.BAILIAN_SEARCH || 'enabled').trim().toLowerCase() !== 'disabled',
    // 百炼的免费额度按模型算：这个模型用完时这一轮换百炼上的另一个模型，仍然走百炼。
    ...(provider === 'bailian' && !env.BAILIAN_NO_FALLBACK ? { fallback: modelConfigFromEnv({ ...env, BAILIAN_MODEL: env.BAILIAN_FALLBACK_MODEL || 'deepseek-v4.1-flash', BAILIAN_FAST_MODEL: '', BAILIAN_NO_FALLBACK: '1' }) } : {}),
  };
}

/** 百炼返回的“额度用完 / 欠费”错误代号。 */
export function isQuotaError(status, code = '') {
  return [400, 402, 403, 429].includes(status) && /quota|arrearage|insufficient|freetier/i.test(String(code));
}

export function resolveModelConfig(config = {}) {
  const provider = String(config.provider || 'deepseek').trim().toLowerCase();
  if (!Object.hasOwn(PROVIDER_PREFIX, provider)) throw failure('AGENT_PROVIDER 只支持 bailian、doubao、deepseek 或 openai。', 503, 'AGENT_NOT_CONFIGURED');
  const defaults = provider === 'openai' ? openaiDefaults : provider === 'doubao' ? doubaoDefaults : provider === 'bailian' ? bailianDefaults : modelDefaults;
  let endpoint;
  try { endpoint = new URL(String(config.baseUrl || defaults.baseUrl).trim()); }
  catch { throw failure('模型服务地址配置无效，需要完整的 https 地址。', 503, 'AGENT_NOT_CONFIGURED'); }
  if (!/^https?:$/.test(endpoint.protocol)) throw failure('模型服务地址只支持 http 或 https。', 503, 'AGENT_NOT_CONFIGURED');
  const effort = String(config.reasoningEffort || 'auto').trim();
  if (provider === 'openai' && !['auto', 'low', 'medium', 'high'].includes(effort)) throw failure('OPENAI_REASONING_EFFORT 请使用 auto、low、medium 或 high。', 503, 'AGENT_NOT_CONFIGURED');
  return {
    provider, providerLabel: PROVIDER_LABEL[provider],
    model: String(config.model || '').trim() || defaults.model,
    baseUrl: endpoint.toString().replace(/\/+$/, ''),
    maxTokens: bounded(config.maxTokens, 256, 32000, defaults.maxTokens),
    // Thinking adds about a minute to writing a whole draft (measured 52–64 s for that one call), so a turn
    // with thinking gets 240 s by default instead of 120 s; an explicit AGENT_TIMEOUT_MS still wins.
    timeoutMs: bounded(config.timeoutMs, 5000, 300000, config.thinking !== false && provider !== 'openai' ? 240000 : defaults.timeoutMs),
    reasoningEffort: effort,
    thinking: config.thinking !== false,
    fastModel: String(config.fastModel || '').trim(),
    search: config.search === true,
    ...(config.fallback?.key ? { fallback: { ...resolveModelConfig(config.fallback), key: config.fallback.key } } : {}),
  };
}

// cache_hit_tokens: the part of the prompt the provider served from its prompt
// cache (billed far cheaper). DeepSeek reports prompt_cache_hit_tokens; OpenAI
// and 豆包 report a cached_tokens detail.
export function normalizedUsage(usage = {}) {
  const input = Number(usage.input_tokens ?? usage.prompt_tokens) || 0;
  const output = Number(usage.output_tokens ?? usage.completion_tokens) || 0;
  const cached = Number(usage.prompt_cache_hit_tokens ?? usage.input_tokens_details?.cached_tokens ?? usage.prompt_tokens_details?.cached_tokens) || 0;
  return { prompt_tokens: input, completion_tokens: output, total_tokens: Number(usage.total_tokens) || input + output, cache_hit_tokens: Math.min(cached, input) };
}

// Capture usage as soon as a provider responds, before parsing tool calls,
// validation or a model fallback. Cached lookups never reach this point.
export async function beginModelCall(meter, { stage, round, provider, model, input, tools }) {
  if (!meter) return async () => {};
  try { await meter.before(); }
  catch (error) {
    if (error?.code === 'AGENT_TOKEN_LIMIT') throw error;
    throw failure('暂时无法核对今日模型用量，请稍后再试。', 503, 'AGENT_METERING');
  }
  const start = Date.now();
  return async (response, payload, headersMs) => {
    if (!response.ok && !payload?.usage) return;
    const raw = payload?.usage;
    const usageKnown = raw?.total_tokens != null || raw?.input_tokens != null || raw?.prompt_tokens != null;
    const calls = payload?.choices?.[0]?.message?.tool_calls || payload?.output || [];
    const entry = {
      stage, round: round ?? stage, model, usageKnown,
      ...(provider ? { provider } : {}),
      ...(!response.ok || !payload || payload.incomplete || payload.status === 'incomplete' ? { failed: true } : {}),
      inputChars: JSON.stringify(input || '').length, toolSchemaChars: tools ? JSON.stringify(tools).length : 0,
      tools: Array.isArray(calls) ? calls.map(call => call.function?.name || call.name).filter(Boolean) : [],
    };
    try { await meter.record(entry, normalizedUsage(raw || {}), { durationMs: Date.now() - start, headersMs }); }
    catch { throw failure('模型用量暂时无法保存，请稍后再试。', 503, 'AGENT_METERING'); }
  };
}

// Optional lookups may tolerate a provider outage, never a rejected budget
// check or a failed usage write. Retrying those would spend twice.
export function rethrowMeterError(error) {
  if (error?.code === 'AGENT_TOKEN_LIMIT' || error?.code === 'AGENT_METERING') throw error;
}

function serviceError(status, label, error) {
  const messages = {
    400: `${label} 未接受本次请求，请检查模型配置。`,
    401: `云端 ${label} 密钥无效，需要站点所有者更新配置。`,
    403: `${label} 项目暂时没有此模型或接口的访问权限。`,
    404: `${label} 模型或接口不可用，请检查配置。`,
    402: `${label} 账户额度不足，请到官方控制台处理。`,
    429: error?.code === 'insufficient_quota' ? `${label} 项目额度不足，请检查 API 账单及项目限额。` : `${label} 请求频率受限，请稍后再试。`,
  };
  // Upstream free-text errors can include user input: return only safe messages.
  return failure(messages[status] || `${label} 服务暂时失败（HTTP ${status}），请稍后重试。`, status === 429 ? 429 : 502, `AGENT_PROVIDER_${status}`);
}

export function createModelSession(config, key) {
  const replay = [];
  let fallbackSession = null;
  let consumed = 0;
  return {
    // options.thinking overrides the configured thinking mode for one call; options.toolName
    // forces that tool when thinking is off (DeepSeek rejects forced tools in thinking mode).
    async complete(messages, availableTools, signal, reasoningEffort, options = {}) {
      const openai = config.provider === 'openai';
      const thinking = typeof options.thinking === 'boolean' ? options.thinking : config.thinking;
      if (openai) {
        for (const message of messages.slice(consumed)) {
          if (message.role === 'tool') replay.push({ type: 'function_call_output', call_id: message.tool_call_id, output: message.content });
          // The original output (including encrypted reasoning) is already in replay.
          else if (!message.tool_calls) replay.push({ role: message.role === 'system' ? 'developer' : message.role, content: Array.isArray(message.content) ? message.content.map(part => part.type === 'image_url' ? { type: 'input_image', image_url: part.image_url.url, detail: 'auto' } : { type: 'input_text', text: part.text }) : message.content });
        }
        consumed = messages.length;
      }
      const stream = config.provider === 'bailian' && !thinking && typeof options.onArguments === 'function';
      const body = openai ? {
        model: config.model, input: replay, store: false,
        reasoning: { effort: reasoningEffort },
        tools: availableTools.map(({ function: fn }) => ({ type: 'function', ...fn, strict: false })),
        tool_choice: 'required', max_output_tokens: config.maxTokens,
      } : {
        // DeepSeek rejects tool_choice 'required' in thinking mode ("Thinking mode does not support this tool_choice"),
        // so with thinking on the tools are offered (auto) and agent.mjs nudges a step that answers in plain text.
        messages, tools: availableTools,
        tool_choice: thinking ? 'auto' : options.toolName ? { type: 'function', function: { name: options.toolName } } : 'required',
        // Thinking spends output tokens before the tool call, so the budget grows with it.
        ...requestFields(config, thinking), max_tokens: thinking ? Math.max(config.maxTokens, 16000) : config.maxTokens,
        stream, ...(stream ? { stream_options: { include_usage: true } } : {}),
      };
      const record = await beginModelCall(options.meter, { stage: options.stage, round: options.round, provider: config.providerLabel, model: body.model,
        input: body.messages || body.input, tools: body.tools });
      const startedAt = Date.now();
      let response, payload, headersMs;
      try {
        response = await fetch(`${config.baseUrl}/${openai ? 'responses' : 'chat/completions'}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
          body: JSON.stringify(body), signal,
        });
        headersMs = Date.now() - startedAt;
        payload = stream && response.ok && response.headers.get('content-type')?.includes('text/event-stream')
          ? await readToolStream(response.body, options.onArguments)
          : await response.json();
      } catch {
        if (response?.ok) await record(response, null, headersMs);
        // The caller's own deadline check reports a time-budget stop; reaching here
        // otherwise means the connection itself failed.
        throw failure('团团刚才没连上，你的行程没有动过，再发一次试试。', 504, 'AGENT_TIMEOUT');
      }
      await record(response, payload, headersMs);
      if (!response.ok) {
        // 只记录上游返回的错误代号（如 ModelNotOpen、insufficient_quota），不记录可能含用户输入的原文。
        const upstreamCode = String(payload?.error?.code || payload?.error?.type || '').replace(/[^\w.-]/g, '').slice(0, 80);
        console.error(JSON.stringify({ event: 'model_provider_error', provider: config.provider, model: body.model, status: response.status, upstreamCode }));
        if (config.fallback && isQuotaError(response.status, upstreamCode)) {
          fallbackSession ||= createModelSession(config.fallback, config.fallback.key);
          return fallbackSession.complete(messages, availableTools, signal, reasoningEffort, options);
        }
        throw serviceError(response.status, config.providerLabel, payload?.error);
      }
      if ((openai && payload.status !== 'completed') || (stream && payload.incomplete)) throw failure('模型回复未完成，请缩小本次规划范围后重试。', 502, 'AGENT_INCOMPLETE');
      if (openai) replay.push(...(payload.output || []));
      const message = openai ? {
        content: null,
        tool_calls: (payload.output || []).filter(item => item.type === 'function_call').map(item => ({
          id: item.call_id, type: 'function', function: { name: item.name, arguments: item.arguments },
        })),
      } : payload.choices?.[0]?.message;
      return {
        id: payload.id || null, model: body.model, message, usage: normalizedUsage(payload.usage || {}),
        incomplete: !openai && payload.choices?.[0]?.finish_reason === 'length',
        timing: { headersMs, durationMs: Date.now() - startedAt },
      };
    },
  };
}
