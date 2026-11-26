import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transcribeSpeech, speechConfig, MAX_SPEECH_BYTES } from '../lib/mango/voice-asr.mjs';

// 假的百炼实时连接：记下发出去的事件，收到 session.finish 后按 reply 回话。
function fakeSocket(reply) {
  const listeners = {}, sent = [];
  const socket = {
    sent, closed: false,
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
    send: data => { sent.push(JSON.parse(data)); if (sent.at(-1).type === 'session.finish') queueMicrotask(() => reply(event => listeners.message?.forEach(fn => fn({ data: JSON.stringify(event) })))); },
    close: () => { socket.closed = true; },
  };
  return socket;
}
const env = { BAILIAN_API_KEY: 'sk-sp-test', BAILIAN_BASE_URL: 'https://token-plan.example.com/compatible-mode/v1' };
const speech = new Uint8Array(16000 * 2);

test('speech: realtime endpoint on the same host as the key, transcript comes back', async () => {
  assert.equal(speechConfig(env).url, 'https://token-plan.example.com/api-ws/v1/realtime?model=qwen-audio-3.0-realtime-plus');
  let socket, opened;
  const result = await transcribeSpeech(env, speech, undefined, {
    openSocket: async (url, key) => { opened = { url, key }; socket = fakeSocket(emit => emit({ type: 'conversation.item.input_audio_transcription.completed', transcript: ' 杭州泡温泉的酒店 ' })); return socket; },
  });
  assert.deepEqual(result, { text: '杭州泡温泉的酒店' });
  assert.equal(opened.key, 'sk-sp-test');
  assert.equal(socket.sent[0].type, 'session.update');
  assert.equal(socket.sent[0].session.sample_rate, 16000);
  assert.equal(socket.sent.filter(event => event.type === 'input_audio_buffer.append').length, Math.ceil(speech.length / 6400));
  assert.deepEqual(socket.sent.slice(-2).map(event => event.type), ['input_audio_buffer.commit', 'session.finish']);
  assert.equal(socket.closed, true);
});

test('speech: too short, too long and unconfigured are refused before connecting', async () => {
  const openSocket = async () => { throw new Error('should not connect'); };
  await assert.rejects(transcribeSpeech(env, new Uint8Array(100), undefined, { openSocket }), error => error.code === 'SPEECH_TOO_SHORT');
  await assert.rejects(transcribeSpeech(env, new Uint8Array(MAX_SPEECH_BYTES + 2), undefined, { openSocket }), error => error.code === 'SPEECH_TOO_LONG' && error.status === 413);
  await assert.rejects(transcribeSpeech({}, speech, undefined, { openSocket }), error => error.code === 'SPEECH_NOT_CONFIGURED');
});

test('speech: a provider error logs only its code', async () => {
  const originalError = console.error, logged = [];
  console.error = line => logged.push(String(line));
  try {
    await assert.rejects(transcribeSpeech(env, speech, undefined, {
      openSocket: async () => fakeSocket(emit => emit({ type: 'error', error: { code: 'InvalidParameter', message: '用户说：我想去大理' } })),
    }), error => error.code === 'SPEECH_PROVIDER');
    assert.match(logged[0], /InvalidParameter/);
    assert.ok(!logged[0].includes('大理'));
  } finally { console.error = originalError; }
});
