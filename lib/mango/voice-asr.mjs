// 语音输入：浏览器录好一段 16 kHz 单声道 16 位 PCM，这里经百炼实时语音识别转成文字。
// 只有实时接口（WebSocket /api-ws/v1/realtime）认这个模型；普通对话接口对它只回空的 400。
// 录音只在这一次请求里经过，不落盘、不进日志。
const DEFAULT_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
const DEFAULT_MODEL = 'qwen-audio-3.0-realtime-plus';
const SAMPLE_RATE = 16000;
/** 最长 60 秒：16000 次/秒 × 2 字节。 */
export const MAX_SPEECH_BYTES = SAMPLE_RATE * 2 * 60;
const MIN_SPEECH_BYTES = SAMPLE_RATE * 2 * 0.3;
const CHUNK_BYTES = 6400;
const TIMEOUT_MS = 30000;

const failure = (status, message, code) => Object.assign(new Error(message), { status, code });

export function speechConfig(env = {}) {
  const key = String(env.BAILIAN_API_KEY || '').trim();
  const host = new URL(String(env.BAILIAN_BASE_URL || DEFAULT_BASE_URL).trim()).host;
  const model = String(env.BAILIAN_SPEECH_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  return { key, model, url: `https://${host}/api-ws/v1/realtime?model=${encodeURIComponent(model)}` };
}

/** Cloudflare Workers 的出站 WebSocket：带 Upgrade 头的 fetch，返回的 response.webSocket 要先 accept。 */
async function openWorkerSocket(url, key) {
  const response = await fetch(url, { headers: { Upgrade: 'websocket', Authorization: `Bearer ${key}` } });
  const socket = response.webSocket;
  if (!socket) throw failure(502, '语音识别暂时连不上，请再试一次。', 'SPEECH_CONNECT');
  socket.accept();
  return socket;
}

function base64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/**
 * @param {Uint8Array} pcm 16 kHz 单声道 16 位小端 PCM
 * @param {{ openSocket?: (url: string, key: string) => Promise<any> }} [options] 测试时换掉连接
 */
export async function transcribeSpeech(env, pcm, signal, options = {}) {
  const { key, url } = speechConfig(env);
  if (!key) throw failure(503, '语音输入还没配置好。', 'SPEECH_NOT_CONFIGURED');
  if (!(pcm instanceof Uint8Array) || pcm.length < MIN_SPEECH_BYTES) throw failure(400, '没听清，再多说一会儿试试。', 'SPEECH_TOO_SHORT');
  if (pcm.length > MAX_SPEECH_BYTES) throw failure(413, '一次最多说 60 秒，分几次说吧。', 'SPEECH_TOO_LONG');
  const socket = await (options.openSocket || openWorkerSocket)(url, key);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, text) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', abort);
      try { socket.close(); } catch { /* already closed */ }
      if (error) reject(error); else resolve({ text });
    };
    const abort = () => finish(failure(499, '已取消。', 'SPEECH_ABORTED'));
    const timer = setTimeout(() => finish(failure(504, '语音识别有点慢，请再试一次。', 'SPEECH_TIMEOUT')), TIMEOUT_MS);
    signal?.addEventListener?.('abort', abort);
    socket.addEventListener('message', event => {
      let message;
      try { message = JSON.parse(typeof event.data === 'string' ? event.data : new TextDecoder().decode(event.data)); } catch { return; }
      if (message.type === 'conversation.item.input_audio_transcription.completed') finish(null, String(message.transcript || '').trim());
      // 只记录错误代号，不记录可能带内容的原文。
      else if (message.type === 'error') {
        console.error(JSON.stringify({ event: 'speech_provider_error', code: String(message.error?.code || '').replace(/[^\w.-]/g, '').slice(0, 80) }));
        finish(failure(502, '语音识别暂时失败，请再试一次。', 'SPEECH_PROVIDER'));
      } else if (message.type === 'session.finished') finish(null, '');
    });
    socket.addEventListener('close', () => finish(failure(502, '语音识别连接断开了，请再试一次。', 'SPEECH_CLOSED')));
    socket.addEventListener('error', () => finish(failure(502, '语音识别暂时失败，请再试一次。', 'SPEECH_PROVIDER')));
    socket.send(JSON.stringify({ type: 'session.update', session: { modalities: ['text'], input_audio_format: 'pcm', sample_rate: SAMPLE_RATE, input_audio_transcription: { language: 'zh' }, turn_detection: null } }));
    for (let i = 0; i < pcm.length; i += CHUNK_BYTES) socket.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: base64(pcm.subarray(i, i + CHUNK_BYTES)) }));
    socket.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
    socket.send(JSON.stringify({ type: 'session.finish' }));
  });
}
