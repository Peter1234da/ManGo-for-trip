"use client";
import { useEffect, useRef, useState, type FormEvent } from 'react';
import styles from './PasswordForm.module.css';
import { readJson } from './travel/read-json';

type Mode = 'login' | 'register' | 'recover' | 'change' | 'bind';
export function PasswordForm({ initialMode, onComplete, onBack }: { initialMode: Mode; onComplete: () => void; onBack: () => void }) {
  const [mode, setMode] = useState(initialMode), [username, setUsername] = useState('');
  const [phone, setPhone] = useState(''), [code, setCode] = useState(''), [challengeId, setChallengeId] = useState('');
  const [password, setPassword] = useState(''), [newPassword, setNewPassword] = useState(''), [confirmation, setConfirmation] = useState('');
  const [developmentCode, setDevelopmentCode] = useState(''), [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false), [sending, setSending] = useState(false), [error, setError] = useState('');
  const working = useRef(false);
  const labels = { login: '密码登录', register: '注册账号', recover: '重设密码', change: '修改密码', bind: '绑定手机号' };
  const sms = mode === 'register' || mode === 'recover' || mode === 'bind';
  const hasNewPassword = mode !== 'login' && mode !== 'bind';
  const counting = wait > 0;
  useEffect(() => {
    if (!counting) return;
    const timer = window.setInterval(() => setWait(value => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [counting]);
  async function post(path: string, body: unknown) {
    const response = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await readJson<{ challengeId?: string; retryAfter?: number; developmentCode?: string }>(response);
    if (!response.ok) throw new Error(result.error || '操作未完成，请稍后重试。');
    return result;
  }
  async function sendCode() {
    if (working.current || counting || !/^1[3-9]\d{9}$/.test(phone)) return;
    working.current = true; setSending(true); setError('');
    try {
      const result = await post('/api/auth/code', { phone, purpose: mode === 'recover' ? 'reset' : mode });
      setChallengeId(result.challengeId || ''); setCode(''); setWait(result.retryAfter || 60); setDevelopmentCode(result.developmentCode || '');
    } catch (cause) { setError((cause as Error).message); }
    finally { working.current = false; setSending(false); }
  }
  async function submit(event: FormEvent) {
    event.preventDefault(); if (working.current) return;
    if (hasNewPassword && (mode === 'register' ? password : newPassword) !== confirmation) { setError('两次输入的密码不一致。'); return; }
    if (sms && !challengeId) { setError('请先获取短信验证码。'); return; }
    working.current = true; setBusy(true); setError('');
    try {
      await post(mode === 'bind' ? '/api/auth/phone/bind' : `/api/auth/password/${mode}`, { ...(mode === 'login' ? { username } : {}), phone, code, challengeId, password, newPassword });
      setPassword(''); setNewPassword(''); setConfirmation(''); setCode(''); onComplete();
    } catch (cause) { setError((cause as Error).message); }
    finally { working.current = false; setBusy(false); }
  }
  function switchMode(next: Mode) {
    setMode(next); setError(''); setPassword(''); setNewPassword(''); setConfirmation(''); setCode(''); setChallengeId(''); setDevelopmentCode('');
  }
  const disabled = busy || sending;
  return <form className={styles.form} onSubmit={event => void submit(event)}>
    <button type="button" className={styles.back} onClick={onBack} disabled={disabled}>{mode === 'bind' ? '退出当前账号' : '返回'}</button>
    <h1>{labels[mode]}</h1>
    {mode === 'register' && <p>验证手机号并设置密码，之后可用手机号登录。</p>}
    {mode === 'recover' && <p>验证已绑定的手机号后设置新密码，其他设备需要重新登录。</p>}
    {mode === 'bind' && <p>每个账号都需要绑定一个手机号。绑定后继续使用，原来的行程、头像和草稿会保留。</p>}
    {mode === 'login' && <label>手机号或原账号名<input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={event => setUsername(event.target.value)} required maxLength={32} placeholder="手机号或原账号名" disabled={disabled} /></label>}
    {sms && <>
      <label>手机号<input name="phone" type="tel" inputMode="numeric" autoComplete="tel-national" value={phone} onChange={event => { setPhone(event.target.value.replace(/\D/g, '').slice(0, 11)); setChallengeId(''); setCode(''); setDevelopmentCode(''); }} required pattern="1[3-9][0-9]{9}" maxLength={11} placeholder="中国大陆手机号" disabled={disabled} /></label>
      <div className={styles.smsRow}>
        <label>验证码<input name="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} required pattern="[0-9]{6}" maxLength={6} placeholder="6 位验证码" disabled={disabled} /></label>
        <button type="button" className={styles.smsButton} onClick={() => void sendCode()} disabled={disabled || counting || !/^1[3-9]\d{9}$/.test(phone)}>{sending ? '发送中…' : counting ? `${wait} 秒后重发` : '获取验证码'}</button>
      </div>
      {developmentCode && <p role="status" className={styles.note}>本地开发验证码：{developmentCode}（不会发送短信）</p>}
      {challengeId && !developmentCode && <p role="status" className={styles.note}>验证码已发送，5 分钟内有效。</p>}
    </>}
    {(mode === 'login' || mode === 'register' || mode === 'change') && <label>{mode === 'change' ? '当前密码' : '密码'}<input name="password" type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} value={password} onChange={event => setPassword(event.target.value)} required minLength={mode === 'register' ? 10 : undefined} maxLength={128} disabled={disabled} placeholder={mode === 'register' ? '至少 10 个字符' : ''} /></label>}
    {(mode === 'change' || mode === 'recover') && <label>新密码<input name="newPassword" type="password" autoComplete="new-password" value={newPassword} onChange={event => setNewPassword(event.target.value)} required minLength={10} maxLength={128} disabled={disabled} placeholder="至少 10 个字符" /></label>}
    {hasNewPassword && <label>确认密码<input name="confirmation" type="password" autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} required minLength={10} maxLength={128} disabled={disabled} /></label>}
    <p role="status" aria-live="polite" className={styles.error}>{error}</p>
    <button type="submit" disabled={disabled || (sms && !challengeId)}>{busy ? '正在处理…' : labels[mode]}</button>
    {mode === 'login' && <div className={styles.links}><button type="button" disabled={disabled} onClick={() => switchMode('register')}>注册账号</button><button type="button" disabled={disabled} onClick={() => switchMode('recover')}>忘记密码</button></div>}
    {mode === 'change' && <button type="button" disabled={disabled} className={styles.secondary} onClick={() => switchMode('recover')}>忘记密码，用短信重设</button>}
    {(mode === 'recover' || mode === 'register') && initialMode !== 'change' && initialMode !== 'recover' && <button type="button" disabled={disabled} className={styles.secondary} onClick={() => switchMode('login')}>已有账号，去登录</button>}
  </form>;
}
