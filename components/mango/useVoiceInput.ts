"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

export type VoiceState = 'idle' | 'recording' | 'transcribing';
const SAMPLE_RATE = 16000;
const MAX_SECONDS = 60;

/** 浏览器录下的一段话（webm / mp4 都行）解码后重采样成 16 kHz 单声道 16 位 PCM，交给 /api/voice/transcribe。 */
async function toPcm16k(blob: Blob): Promise<ArrayBuffer> {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    const frames = Math.max(1, Math.ceil(decoded.duration * SAMPLE_RATE));
    const offline = new OfflineAudioContext(1, frames, SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const samples = (await offline.startRendering()).getChannelData(0);
    const pcm = new DataView(new ArrayBuffer(samples.length * 2));
    for (let i = 0; i < samples.length; i++) {
      const value = Math.max(-1, Math.min(1, samples[i]));
      pcm.setInt16(i * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true);
    }
    return pcm.buffer;
  } finally { void context.close(); }
}

const noSubscription = () => () => {};
const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;

/** 点一下开始说，再点一下结束；识别出的文字交给 onText，由调用方填进输入框，不会自动发送。 */
export function useVoiceInput(onText: (text: string) => void) {
  const [state, setState] = useState<VoiceState>('idle');
  const [error, setError] = useState('');
  const recorder = useRef<MediaRecorder | null>(null);
  const stopTimer = useRef<number | undefined>(undefined);
  const textRef = useRef(onText);
  useEffect(() => { textRef.current = onText; }, [onText]);
  // 录音只能在安全的网页（https 或本机）里用；不支持时不显示话筒。服务端渲染时先当作不支持。
  const supported = useSyncExternalStore(noSubscription, canRecord, () => false);
  useEffect(() => () => { window.clearTimeout(stopTimer.current); recorder.current?.stream.getTracks().forEach(track => track.stop()); }, []);

  const transcribe = useCallback(async (blob: Blob) => {
    setState('transcribing');
    try {
      const response = await fetch('/api/voice/transcribe', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: await toPcm16k(blob),
      });
      const data = await response.json().catch(() => null) as { text?: string; error?: string } | null;
      if (!response.ok) throw new Error(data?.error || '语音识别暂时失败，请再试一次。');
      if (data?.text) textRef.current(data.text);
      else setError('没听清，再说一次试试。');
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : '语音识别暂时失败，请再试一次。');
    } finally { setState('idle'); }
  }, []);

  const start = useCallback(async () => {
    setError('');
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }); }
    catch { setError('没拿到话筒权限，可以在浏览器设置里允许使用话筒。'); return; }
    const chunks: Blob[] = [];
    const next = new MediaRecorder(stream);
    next.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    next.onstop = () => {
      window.clearTimeout(stopTimer.current);
      stream.getTracks().forEach(track => track.stop());
      recorder.current = null;
      void transcribe(new Blob(chunks, { type: next.mimeType || 'audio/webm' }));
    };
    recorder.current = next;
    next.start();
    setState('recording');
    stopTimer.current = window.setTimeout(() => { if (next.state === 'recording') next.stop(); }, MAX_SECONDS * 1000);
  }, [transcribe]);

  const toggle = useCallback(() => {
    if (state === 'recording') { if (recorder.current?.state === 'recording') recorder.current.stop(); return; }
    if (state === 'idle') void start();
  }, [state, start]);

  return { supported, state, error, toggle };
}
