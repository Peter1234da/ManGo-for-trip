import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modelConfigFromEnv, resolveModelConfig, createModelSession } from '../lib/mango/model-provider.mjs';

test('doubao: reads DOUBAO_* settings and resolves to the Ark endpoint', () => {
  const config = modelConfigFromEnv({ AGENT_PROVIDER: 'doubao', DOUBAO_API_KEY: 'ark-test', DEEPSEEK_API_KEY: 'ds-test' });
  assert.equal(config.key, 'ark-test');
  const resolved = resolveModelConfig(config);
  assert.equal(resolved.providerLabel, '豆包');
  assert.equal(resolved.baseUrl, 'https://ark.cn-beijing.volces.com/api/v3');
  assert.equal(resolved.model, 'doubao-seed-2-1-pro-260915');
  assert.equal(resolveModelConfig(modelConfigFromEnv({ AGENT_PROVIDER: 'doubao', DOUBAO_MODEL: 'doubao-seed-2-1-turbo-260628' })).model, 'doubao-seed-2-1-turbo-260628');
});

test('deepseek stays the default and unknown providers are rejected', () => {
  assert.equal(resolveModelConfig(modelConfigFromEnv({})).providerLabel, 'DeepSeek');
  assert.throws(() => resolveModelConfig({ provider: 'qwen' }), /只支持/);
});

test('doubao: sends an OpenAI-compatible chat/completions request with tools', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let seen;
  globalThis.fetch = async (url, init) => {
    seen = { url: String(url), init, body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ id: 'r1', choices: [{ message: { role: 'assistant', content: null, tool_calls: [] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 3, completion_tokens: 2 } }), { status: 200 });
  };
  const resolved = resolveModelConfig({ provider: 'doubao' });
  const result = await createModelSession(resolved, 'ark-test').complete([{ role: 'user', content: '你好' }], [{ type: 'function', function: { name: 'reply_to_user', parameters: { type: 'object' } } }]);
  assert.equal(seen.url, 'https://ark.cn-beijing.volces.com/api/v3/chat/completions');
  assert.equal(seen.init.headers.Authorization, 'Bearer ark-test');
  assert.equal(seen.body.model, 'doubao-seed-2-1-pro-260915');
  assert.equal(seen.body.tools[0].function.name, 'reply_to_user');
  assert.equal(result.usage.total_tokens, 5);
});

test('provider errors log only the upstream code, never the upstream message', async t => {
  const originalFetch = globalThis.fetch, originalError = console.error;
  const logged = [];
  t.after(() => { globalThis.fetch = originalFetch; console.error = originalError; });
  console.error = line => logged.push(String(line));
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 'ModelNotOpen', message: '用户原话：我想去大理' } }), { status: 404 });
  const resolved = resolveModelConfig({ provider: 'doubao' });
  await assert.rejects(createModelSession(resolved, 'ark-test').complete([{ role: 'user', content: '我想去大理' }], []), error => error.code === 'AGENT_PROVIDER_404');
  assert.equal(logged.length, 1);
  assert.match(logged[0], /"upstreamCode":"ModelNotOpen"/);
  assert.ok(!logged[0].includes('大理'));
});

test('bailian: Qwen on the compatible endpoint, thinking as enable_thinking, forced tool by name', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const bodies = [];
  globalThis.fetch = async (url, init) => {
    bodies.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ id: 'r1', choices: [{ message: { role: 'assistant', content: null, tool_calls: [] }, finish_reason: 'tool_calls' }], usage: {} }), { status: 200 });
  };
  const config = modelConfigFromEnv({ AGENT_PROVIDER: 'bailian', BAILIAN_API_KEY: 'sk-test' });
  assert.equal(config.key, 'sk-test');
  const resolved = resolveModelConfig(config);
  assert.equal(resolved.providerLabel, '百炼');
  const tools = [{ type: 'function', function: { name: 'submit_itinerary', parameters: { type: 'object' } } }];
  await createModelSession(resolved, 'sk-test').complete([{ role: 'user', content: '你好' }], tools, undefined, 'auto', { thinking: true });
  await createModelSession(resolved, 'sk-test').complete([{ role: 'user', content: '你好' }], tools, undefined, 'auto', { thinking: false, toolName: 'submit_itinerary' });
  assert.equal(bodies[0].url, 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
  assert.equal(bodies[0].body.model, 'qwen4-max');
  assert.equal(bodies[0].body.enable_thinking, true);
  assert.equal(bodies[0].body.thinking, undefined);
  assert.equal(bodies[0].body.tool_choice, 'auto');
  assert.equal(bodies[1].body.enable_thinking, false);
  assert.deepEqual(bodies[1].body.tool_choice, { type: 'function', function: { name: 'submit_itinerary' } });
});

test('bailian: thinking steps use the main model with web search; quick steps use the fast model without it', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const bodies = [];
  globalThis.fetch = async (url, init) => {
    bodies.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ id: 'r1', choices: [{ message: { role: 'assistant', content: null, tool_calls: [] }, finish_reason: 'tool_calls' }], usage: {} }), { status: 200 });
  };
  const base = 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1';
  const resolved = resolveModelConfig(modelConfigFromEnv({ AGENT_PROVIDER: 'bailian', BAILIAN_API_KEY: 'sk-sp-test', BAILIAN_BASE_URL: base, BAILIAN_FAST_MODEL: 'qwen3.8-flash' }));
  const tools = [{ type: 'function', function: { name: 'submit_itinerary', parameters: { type: 'object' } } }];
  await createModelSession(resolved, 'sk-sp-test').complete([{ role: 'user', content: '你好' }], tools, undefined, 'auto', { thinking: true });
  await createModelSession(resolved, 'sk-sp-test').complete([{ role: 'user', content: '你好' }], tools, undefined, 'auto', { thinking: false, toolName: 'submit_itinerary' });
  assert.equal(bodies[0].url, `${base}/chat/completions`);
  assert.equal(bodies[0].body.model, 'qwen4-max');
  assert.equal(bodies[0].body.enable_search, true);
  assert.equal(bodies[1].body.model, 'qwen3.8-flash');
  assert.equal(bodies[1].body.enable_search, undefined);
  // 额度替补不带快模型：替补的每一步都用替补模型本身。
  assert.equal(resolved.fallback.fastModel, '');
  const off = resolveModelConfig(modelConfigFromEnv({ AGENT_PROVIDER: 'bailian', BAILIAN_API_KEY: 'k', BAILIAN_SEARCH: 'disabled' }));
  assert.equal(off.search, false);
});

test('bailian: when one model\'s free quota runs out, the same call goes to another 百炼 model', async t => {
  const originalFetch = globalThis.fetch, originalError = console.error;
  t.after(() => { globalThis.fetch = originalFetch; console.error = originalError; });
  console.error = () => {};
  const models = [];
  globalThis.fetch = async (url, init) => {
    const { model } = JSON.parse(init.body);
    models.push(model);
    if (model === 'qwen4-max') return new Response(JSON.stringify({ error: { code: 'AllocationQuota.FreeTierOnly', message: 'free tier used up' } }), { status: 403 });
    return new Response(JSON.stringify({ id: 'r2', choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage: {} }), { status: 200 });
  };
  const resolved = resolveModelConfig(modelConfigFromEnv({ AGENT_PROVIDER: 'bailian', BAILIAN_API_KEY: 'sk-b' }));
  const events = [];
  const meter = { before: () => events.push('check'), record: entry => events.push([entry.provider, entry.model, entry.usageKnown]) };
  const result = await createModelSession(resolved, 'sk-b').complete([{ role: 'user', content: '你好' }], [], undefined, 'auto', { meter });
  assert.equal(result.message.content, 'ok');
  assert.deepEqual(models, ['qwen4-max', 'deepseek-v4.1-flash']);
  assert.deepEqual(events, ['check', 'check', ['百炼', 'deepseek-v4.1-flash', false]]);
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 'AllocationQuota.FreeTierOnly' } }), { status: 403 });
  await assert.rejects(createModelSession(resolved, 'sk-b').complete([{ role: 'user', content: '你好' }], []), error => error.code === 'AGENT_PROVIDER_403');
});

test('百炼没写 BAILIAN_FAST_MODEL 时默认 qwen3.8-flash；写成空就不用快模型', async () => {
  const { modelConfigFromEnv } = await import('../lib/mango/model-provider.mjs');
  assert.equal(modelConfigFromEnv({ AGENT_PROVIDER: 'bailian', BAILIAN_API_KEY: 'k' }).fastModel, 'qwen3.8-flash');
  assert.equal(modelConfigFromEnv({ AGENT_PROVIDER: 'bailian', BAILIAN_API_KEY: 'k', BAILIAN_FAST_MODEL: '' }).fastModel, '');
  assert.equal(modelConfigFromEnv({ AGENT_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'k' }).fastModel, undefined);
});

test('百炼分段工具调用跨字节合并，在最后的空选择事件计量一次，断流不交稿', async t => {
  const cfg = resolveModelConfig({ provider: 'bailian', fastModel: 'flash' });
  const session = createModelSession(cfg, 'test');
  const usage = { prompt_tokens: 5, completion_tokens: 9, total_tokens: 14 };
  const seen = [], calls = [], bodies = [];
  const meter = { async before() {}, async record(entry, stats) { calls.push({ ...entry, stats }); } };
  const call = (name, text) => 'data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [
    { index: 0, ...(name && { id: 'one' }), function: { name, arguments: text } },
  ] } }] }) + '\r\n\r\n';
  const prefix = ': keep-alive\r\n' + call('submit_itinerary', '{"items":["西湖"]') + call(null, '}');
  const end = 'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n' +
    'data: ' + JSON.stringify({ choices: [], usage }) + '\n\ndata: [DONE]';
  let data = prefix + end;
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    bodies.push(JSON.parse(init.body));
    const bytes = new TextEncoder().encode(data);
    const split = bytes.indexOf(0xe8) + 1; // Split 西 in the middle of its UTF-8 bytes.
    return new Response(new ReadableStream({ start(c) {
      c.enqueue(bytes.slice(0, split)); c.enqueue(bytes.slice(split)); c.close();
    } }), { headers: { 'content-type': 'text/event-stream;charset=utf-8' } });
  });
  const run = () => session.complete([], [], undefined, 'auto', {
    thinking: false, meter, stage: 'schedule', onArguments: (name, args) => seen.push([name, args]),
  });
  const result = await run();
  assert.equal(bodies[0].stream, true);
  assert.deepEqual(bodies[0].stream_options, { include_usage: true });
  assert.deepEqual(seen[0], ['submit_itinerary', '{"items":["西湖"]']);
  assert.equal(result.message.tool_calls[0].function.arguments, '{"items":["西湖"]}');
  assert.equal(result.message.tool_calls[0].id, 'one');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].stats.total_tokens, 14);
  assert.deepEqual(calls[0].tools, ['submit_itinerary']);
  data = prefix;
  await assert.rejects(run(), { code: 'AGENT_INCOMPLETE' });
  assert.equal(calls[1].usageKnown, false);
  assert.equal(calls[1].failed, true);
  data = prefix + 'data: {bad\n';
  await assert.rejects(run(), { code: 'AGENT_TIMEOUT' });
  assert.equal(calls.length, 3);
  assert.equal(calls[2].usageKnown, false);
  assert.equal(calls[2].failed, true);
});
