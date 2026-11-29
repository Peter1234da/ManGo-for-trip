import type { Trip, PlaceCard, Message, ActivityStep, TripBrief, StayPick, StayDatesForm } from './types';
import type { ProposalChange } from './proposal';
import { readJson } from './read-json';
type AgentResult = { reply:string; proposal?:Trip|null; proposalChange?:ProposalChange; cards?:PlaceCard[]; suggestions?:string[]; askLocation?:boolean; tripPreferences?:Record<string,boolean>; tripMode?:{mode:'explore'|'stay';manual:boolean;switched:boolean}; stayPicks?:StayPick[]; form?:StayDatesForm; tripBrief?:TripBrief; evidence?:Message['evidence']; profileMemory?:Message['profileMemory']; searchReports?:unknown[]; knowledgeImports?:unknown[] };
type AgentEvent = { type:string; stage?:string; activity?:ActivityStep; profileMemory?:Message['profileMemory']; result?:AgentResult; error?:string; code?:string };
type Options = {
  user: string; requestKey: string; resume: boolean; retryFailed: boolean; signal: AbortSignal;
  createInput: () => Promise<Record<string, unknown>>;
  onRequestKey: (key: string) => void; onEvent: (event: AgentEvent) => void;
};

/** Reconnect to stored progress first. Only an explicit retry starts a failed job again. */
export async function receiveAgentJob(options: Options): Promise<AgentResult> {
  let key = options.requestKey, shouldSubmit = !options.resume, result: AgentResult | undefined;
  const headers = { 'Content-Type': 'application/json', 'Accept': 'application/x-ndjson', 'X-Mango-Account': encodeURIComponent(options.user) };
  async function checked(response: Response) {
    if (response.ok) return response;
    const data = await readJson(response);
    throw Object.assign(new Error(data.error || '生成请求未完成。'), { status: response.status, body: data });
  }
  if (options.resume) {
    const response = await fetch(`/api/agent/jobs/${encodeURIComponent(key)}`, { headers, signal: options.signal, cache: 'no-store' });
    if (response.status === 404) shouldSubmit = true;
    else {
      await checked(response); const job = await response.json() as {status:string};
      if (['failed', 'cancelled'].includes(job.status) && options.retryFailed) {
        key = crypto.randomUUID(); options.onRequestKey(key); shouldSubmit = true;
      }
    }
  }
  let response: Response;
  if (shouldSubmit) {
    const input = await options.createInput();
    response = await checked(await fetch('/api/agent/chat', { method: 'POST', headers, body: JSON.stringify({ ...input, requestKey: key }), signal: options.signal }));
  } else response = await checked(await fetch(`/api/agent/jobs/${encodeURIComponent(key)}/events`, { headers, signal: options.signal, cache: 'no-store' }));
  // A browser connection can drop while the worker is still running. Reconnect with
  // the same key; replayed activities replace their existing ids in the workspace.
  for (let attempt = 0; attempt < 3; attempt++) {
    const reader = response.body!.getReader(), decoder = new TextDecoder(); let buffer = '', jobError: Error | undefined;
    const consume = (line: string) => {
      if (!line.trim()) return;
      const event = JSON.parse(line) as AgentEvent; options.onEvent(event);
      if (event.type === 'result') result = event.result;
      if (event.type === 'error') jobError = Object.assign(new Error(event.error), { code: event.code });
    };
    try {
      for (;;) {
        const { value, done } = await reader.read(); buffer += decoder.decode(value, { stream: !done });
        let end; while ((end = buffer.indexOf('\n')) >= 0) { consume(buffer.slice(0, end)); buffer = buffer.slice(end + 1); }
        if (done) { consume(buffer); break; }
      }
    } catch (error) { if (options.signal.aborted) throw error; }
    finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    if (jobError && (jobError as Error & {code?:string}).code !== 'JOB_CONNECTION_LOST') throw jobError;
    if (result) return result;
    options.signal.throwIfAborted();
    if (attempt < 2) {
      await new Promise(resolve => setTimeout(resolve, 1200));
      response = await checked(await fetch(`/api/agent/jobs/${encodeURIComponent(key)}/events`, { headers, signal: options.signal, cache: 'no-store' }));
    }
  }
  throw new Error('进度连接已断开。任务仍可在重新打开对话或点击重试后恢复。');
}
