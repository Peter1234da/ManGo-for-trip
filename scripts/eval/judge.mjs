// 读感打分：请模型照着团团的说话规范（AGENTS.md）给一段回复打分。
// 只用于评测报告，和硬检查分开记，不算进“通过几项”。分数要和人读的感受对过再信。
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const RUBRIC = `你在给旅行助手“团团”的一段回复打“读感”分。规范：
1. 不假笑、不刻意热络：开头不硬加“哈哈”“太棒了”“太正常了”，不用“顺带给你加个备选——”这类播音过渡腔。
2. 保留真人聊天的呼吸感：自然用连接词、语气词和停顿，不压成生硬的书面短句或清单体。
3. 行程可以分块，块里还是人话：排行程时用“第N天 · 日期”、时段、“· 地点名｜口语句子”的版式，每个地点后面是完整口语句子，不写成“交通：高铁”式字段。闲聊和问答不用这套版式。
4. 不暴露资料腔：不说“资料里”“参考资料显示”“数据库显示”，不把查资料的功课推回给用户。
闲聊和问答本来就不该用行程版式：这类回复的第 3 项按“没有生硬清单、没有字段式写法、信息有取舍有停顿”打，不因为没分块扣分。
每项 1–5 分（5 最好）。只输出 JSON：{"noFakeCheer":n,"breath":n,"humanBlocks":n,"noSourceTalk":n,"note":"一句话说最主要的扣分点，没有就写空字符串"}`;

function devVars(root) {
  const file = join(root, '.dev.vars');
  if (!existsSync(file)) return {};
  return Object.fromEntries(readFileSync(file, 'utf8').split('\n').map(line => line.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map(match => [match[1], match[2].trim().replace(/^["']|["']$/g, '')]));
}

export function createJudge(root) {
  const env = { ...devVars(root), ...process.env };
  const key = env.DEEPSEEK_API_KEY;
  if (!key) return null;
  const model = env.DEEPSEEK_MODEL || 'deepseek-flash';
  const base = (env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
  return async function judge(userWords, reply) {
    if (!reply?.trim()) return null;
    const response = await fetch(`${base}/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, thinking: { type: 'disabled' }, response_format: { type: 'json_object' }, max_tokens: 400, stream: false,
        messages: [{ role: 'system', content: RUBRIC }, { role: 'user', content: `【用户说】\n${userWords}\n\n【团团的回复】\n${reply}` }] }),
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) return null;
    const payload = await response.json();
    try {
      const scores = JSON.parse(payload.choices?.[0]?.message?.content || '{}');
      const parts = ['noFakeCheer', 'breath', 'humanBlocks', 'noSourceTalk'].map(name => Number(scores[name])).filter(Number.isFinite);
      if (parts.length !== 4) return null;
      return { ...scores, average: Math.round(parts.reduce((sum, value) => sum + value, 0) / 4 * 10) / 10 };
    } catch { return null; }
  };
}
