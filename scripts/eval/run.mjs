// 团团自动评测：像用户一样把题目发给本地开发版，收齐结果，跑硬检查，写报告。
// 用法：node scripts/eval/run.mjs [--base http://localhost:5173] [--only id1,id2] [--label 说明]
// 只对着独立数据的开发版跑（launch.json 的 mango-dev-isolated），用本地调试账号，不碰分享版和真实账号。
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCase } from './checks.mjs';
import { createJudge } from './judge.mjs';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..', '..');
const arg = name => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const base = (arg('base') || 'http://localhost:5173').replace(/\/$/, '');
const only = arg('only')?.split(',').map(s => s.trim()).filter(Boolean);
const label = arg('label') || '';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('评测只对本机开发版跑。');

const { cases } = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8'));
const picked = only ? cases.filter(c => only.includes(c.id)) : cases;

let cookie = '';
async function call(path, options = {}) {
  const response = await fetch(base + path, { ...options, headers: { 'Content-Type': 'application/json', Origin: base, ...(cookie ? { Cookie: cookie } : {}), ...options.headers } });
  const set = response.headers.getSetCookie?.() || [];
  if (set.length) cookie = set.map(c => c.split(';')[0]).join('; ');
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error || `${response.status}`), { status: response.status, body });
  return body;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 发一句话，等这一轮做完，返回结果和耗时。 */
async function ask(text, history, draft, tripMode, stayChoice = null) {
  const started = Date.now();
  const job = await call('/api/agent/chat', { method: 'POST', body: JSON.stringify({
    input: text, messageId: randomUUID(), images: [], messages: history,
    context: { tripMode, proposalContractVersion: 1, trip: null, draft, candidateCards: [], recentEvidence: [], selectedDestination: draft ? { city: draft.city, cityName: draft.cityName } : null, lastEvents: [], ...(stayChoice ? { stayChoice } : {}) },
  }) });
  for (;;) {
    const state = await call(`/api/agent/jobs/${job.id}`);
    if (['completed', 'failed', 'cancelled'].includes(state.status)) {
      return { jobId: job.id, status: state.status, error: state.error, ms: Date.now() - started, tokens: state.result?.usage?.total_tokens ?? state.totalTokens ?? null, cacheHit: state.result?.usage?.cache_hit_tokens ?? null, prompt: state.result?.usage?.prompt_tokens ?? null, result: state.result || null, metrics: state.metrics || null };
    }
    // The server's own time budget is 240 s per message plus queueing; wait past it so a slow answer is scored, not dropped.
    if (Date.now() - started > 420000) return { jobId: job.id, status: 'timeout', ms: Date.now() - started, result: null };
    await sleep(300);
  }
}

async function runCase(testCase) {
  const history = [], turns = [];
  let draft = null, tripMode = testCase.tripMode, picks = [];
  for (const step of testCase.turns) {
    // 「@pick」= 在第一轮的酒店卡片上点第一家「就住这家」，和页面上一样把这家带给团团。
    const choice = step === '@pick' ? picks[0] || null : null;
    if (step === '@pick' && !choice) {
      turns.push({ input: '选择酒店', status: 'missing_choice', error: '没有可选的酒店卡片。', ms: 0, result: null });
      break;
    }
    const text = choice ? `就住「${choice.name}」，帮我排这趟 Staycation。` : step;
    let turn;
    for (let attempt = 0; ; attempt++) {
      try { turn = await ask(text, history, draft, tripMode, choice); break; }
      catch (error) { if (error.status === 429 && attempt < 4) { await sleep(20000); continue; } turn = { status: 'error', error: error.message, result: null, ms: 0 }; break; }
    }
    turns.push({ input: text, ...turn });
    history.push({ id: randomUUID(), role: 'user', text });
    if (turn.result?.reply) history.push({ id: randomUUID(), role: 'agent', text: turn.result.reply, draftProposed: Boolean(turn.result.proposal) });
    if (turn.result?.tripMode) tripMode = turn.result.tripMode;
    if (turn.result?.proposal) draft = turn.result.proposal;
    if (turn.result?.stayPicks?.length) picks = turn.result.stayPicks;
    if (turn.status !== 'completed') break;
  }
  return score(testCase, { id: testCase.id, title: testCase.title, kind: testCase.kind, turns });
}

/** 按当前检查规则给一题打分。重新打分（--rescore）也走这里，所以改了规则不用重问团团。 */
function score(testCase, result) {
  const turns = result.turns.map(t => ({ ...t, tokens: t.result?.usage?.total_tokens ?? t.tokens ?? null }));
  const draft = turns.map(t => t.result?.proposal).filter(Boolean).at(-1) || null;
  const last = turns.at(-1)?.result || {};
  const failed = turns.filter(t => t.status !== 'completed');
  const checks = [{ id: 'turns', label: '每一轮都正常完成', pass: failed.length === 0, detail: failed.map(t => `「${t.input.slice(0, 12)}」${t.error || t.status}`).join('；') },
    ...checkCase(testCase, { ...last, proposal: last.proposal || draft }, turns).filter(c => !(failed.length && c.id === 'replied'))];
  return { ...result, turns, checks };
}

const rescore = arg('rescore');
const stamp = rescore || new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/[: ]/g, '-').slice(0, 16);
const outDir = join(root, 'artifacts', 'evals', stamp);
mkdirSync(outDir, { recursive: true });

const results = [];
const judge = createJudge(root);
if (rescore) {
  // 不问团团，只按现在的规则把这一次存下的结果重新判一遍。
  for (const testCase of picked) {
    const file = join(outDir, `${testCase.id}.json`);
    if (!existsSync(file)) continue;
    const result = score(testCase, JSON.parse(readFileSync(file, 'utf8')));
    writeFileSync(file, JSON.stringify(result, null, 2));
    results.push(result);
  }
} else {
  await call('/api/auth/debug', { method: 'POST', body: '{}' });
  for (const testCase of picked) {
    process.stdout.write(`· ${testCase.id} … `);
    const result = await runCase(testCase);
    const last = result.turns.at(-1);
    if (judge && last?.result?.reply) result.readfeel = await judge(result.turns.map(turn => turn.input).join('\n'), last.result.reply).catch(() => null);
    writeFileSync(join(outDir, `${testCase.id}.json`), JSON.stringify(result, null, 2));
    const scored = result.checks.filter(c => c.pass !== null), passed = scored.filter(c => c.pass).length;
    console.log(`${passed}/${scored.length} 项通过，${Math.round(result.turns.reduce((s, t) => s + (t.ms || 0), 0) / 1000)} 秒`);
    results.push(result);
  }
}

// 和上一次评测比，标出退步。
const previous = readdirSync(join(root, 'artifacts', 'evals')).filter(d => d < stamp && existsSync(join(root, 'artifacts', 'evals', d, 'summary.json'))).sort().at(-1);
const before = previous ? JSON.parse(readFileSync(join(root, 'artifacts', 'evals', previous, 'summary.json'), 'utf8')) : null;
const summary = { stamp, label: label || (rescore && existsSync(join(outDir, 'summary.json')) ? JSON.parse(readFileSync(join(outDir, 'summary.json'), 'utf8')).label : ''), base, cases: results.map(r => ({ id: r.id, checks: Object.fromEntries(r.checks.filter(c => c.pass !== null).map(c => [c.id, c.pass])), seconds: Math.round(r.turns.reduce((s, t) => s + (t.ms || 0), 0) / 1000), tokens: r.turns.reduce((s, t) => s + (t.tokens || 0), 0),
  prompt: r.turns.reduce((s, t) => s + (t.prompt ?? t.result?.usage?.prompt_tokens ?? 0), 0), cacheHit: r.turns.reduce((s, t) => s + (t.cacheHit ?? t.result?.usage?.cache_hit_tokens ?? 0), 0),
  unknownUsageCalls: r.turns.reduce((s, t) => s + ((t.result?.metrics || t.metrics)?.unknownUsageCalls || 0), 0),
  stages: r.turns.flatMap(t => (t.result?.metrics || t.metrics)?.modelRounds || []).map(m => ({
    stage: m.stage, model: m.model, ms: m.durationMs, tokens: m.usageKnown === false ? null : m.usage?.total_tokens ?? null,
  })),
  modelCalls: r.turns.reduce((s, t) => s + (t.result?.metrics?.modelCalls || t.metrics?.modelCalls || 0), 0), readfeel: r.readfeel?.average ?? null })) };
writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));

const label2 = label || (rescore ? JSON.parse(readFileSync(join(outDir, 'summary.json'), 'utf8')).label : '');
const lines = [`# 团团评测 ${stamp}${label2 ? ` · ${label2}` : ''}`, '', previous ? `对比上一次：${previous}` : '第一次跑，作为基线。', '', '| 题目 | 通过 | 没过的项 | 耗时 | 模型调用 | 输入+输出 token | 缓存命中 | 读感（5分） |', '| --- | --- | --- | --- | --- | --- | --- | --- |'];
let total = 0, passedAll = 0;
for (const r of results) {
  const scored = r.checks.filter(c => c.pass !== null), ok = scored.filter(c => c.pass);
  total += scored.length; passedAll += ok.length;
  const old = before?.cases.find(c => c.id === r.id)?.checks || {};
  const failed = scored.filter(c => !c.pass).map(c => `${old[c.id] === true ? '**退步** ' : ''}${c.label}${c.detail ? `（${c.detail}）` : ''}`);
  const s = summary.cases.find(c => c.id === r.id);
  lines.push(`| ${r.title} | ${ok.length}/${scored.length} | ${failed.join('；') || '—'} | ${s.seconds}s | ${s.modelCalls || '—'} | ${s.tokens ? `${Math.round(s.tokens / 1000)}k` : '—'} | ${s.prompt ? `${Math.round(100 * s.cacheHit / s.prompt)}%` : '—'} | ${s.readfeel ?? '—'}${r.readfeel?.note ? `（${r.readfeel.note}）` : ''} |`);
}
const feels = summary.cases.map(c => c.readfeel).filter(Number.isFinite);
lines.push('', `合计 ${passedAll}/${total} 项通过${feels.length ? `，读感平均 ${Math.round(feels.reduce((a, b) => a + b, 0) / feels.length * 10) / 10} 分` : ''}。读感是模型照说话规范打的分，不算进通过项。每题的问答、草稿和检查明细在同目录的 JSON 里。`);
writeFileSync(join(outDir, 'report.md'), lines.join('\n') + '\n');
console.log(`\n合计 ${passedAll}/${total}。报告：${join(outDir, 'report.md')}`);
