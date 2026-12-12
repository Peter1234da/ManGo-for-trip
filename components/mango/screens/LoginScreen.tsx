"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { IconButton, MangoBot, type MangoBotHandle } from "@/components/mango";
import { CodeSlots, type CodeStatus } from "@/components/mango/CodeSlots";
import { NavLink, transitionTo } from "@/components/mango/NavLink";
import { reducedMotion } from "@/components/mango/motion";
import { loginReturnPath, useTravel } from "@/components/mango/travel/TravelProvider";
import { numberLogin } from '../travel/number-login';
import { PasswordForm } from '../PasswordForm';
import { TravelScene } from '../TravelScene';
import { readJson } from '../travel/read-json';

type Step = "welcome" | "phone" | "code" | "done" | "password";
const CODE_LENGTH = 6;
/** How long the merged tick holds after a correct code, before the slots give way to the finished state. */
const ACCEPT_HOLD_MS = 560;
type LoginOptions = {number?:{enabled:boolean};phone:{enabled:boolean;mode:"development"|"sms"};wechat:{enabled:boolean};guest:{enabled:boolean};password:{enabled:boolean};debug:{enabled:boolean}};
/** How long the finished state holds, so the tick and the mascot's joy read before home takes over. */
const DONE_HOLD_MS = 900;

/** 团团 hiding behind the phone field: only the top of his head and his eyes, looking down at the number. */
function PeekingTuan() {
  return (
    <svg className="mg-in__peek" viewBox="0 0 100 120" aria-hidden="true">
      <rect x="16" y="22" width="64" height="68" rx="16" transform="rotate(-4 48 56)" fill="#ffb21f" />
      <g className="mg-in__peek-eyes" fill="#3a2306"><ellipse cx="33" cy="47" rx="4.2" ry="6.2" /><ellipse cx="52" cy="45.5" rx="4.2" ry="6.2" /></g>
    </svg>
  );
}

/** 团团 covering his eyes while the code goes in: he isn't looking. Hands a shade deeper so they read in front. */
function CoveringTuan() {
  return (
    <svg className="mg-in__cover" viewBox="0 0 100 120" aria-hidden="true">
      <g fill="#ffb21f"><rect x="32" y="84" width="9" height="22" rx="4.5" transform="rotate(6 36 84)" /><rect x="53" y="84" width="9" height="22" rx="4.5" transform="rotate(-6 57 84)" /></g>
      <rect x="16" y="22" width="64" height="68" rx="16" transform="rotate(-4 48 56)" fill="#ffb21f" />
      <path d="M44 62 Q50 69 57 61" fill="#3a2306" />
      <g fill="none" stroke="#f5a20f" strokeWidth={7} strokeLinecap="round"><path d="M19 70 Q12 56 33 48" /><path d="M78 66 Q87 52 66 46" /></g>
      <g fill="#f5a20f"><circle cx="38" cy="46" r="8" /><circle cx="61" cy="44.5" r="8" /></g>
    </svg>
  );
}

const spaced = (digits: string) => [digits.slice(0, 3), digits.slice(3, 7), digits.slice(7)].filter(Boolean).join(" ");

/** Keep the original staged animation; only verified backend results can reach the finished state. */
export function LoginScreen() {
  const router = useRouter(), { refreshSession, account, signOut } = useTravel();
  const [step, setStep] = useState<Step>("welcome"), [mode, setMode] = useState<"login" | "register">("login");
  const [codeStatus, setCodeStatus] = useState<CodeStatus>("idle");
  const [phone, setPhone] = useState(""), [code, setCode] = useState(""), [wait, setWait] = useState(0);
  const [options, setOptions] = useState<LoginOptions | null>(null);
  // Bumped on every way into the password pane, so its form starts fresh each time while the pane itself stays mounted.
  const [passVisit, setPassVisit] = useState(0);
  const openPassword = (next: "login" | "register") => { setNotice(''); setMode(next); setPassVisit(n => n + 1); setStep('password'); };
  const [notice, setNotice] = useState(""), [busy, setBusy] = useState(false), [developmentCode, setDevelopmentCode] = useState("");
  const challenge = useRef(""), working = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    const wechatFailed = new URLSearchParams(location.search).get('auth_error') === 'wechat';
    void fetch('/api/auth/options', { cache: 'no-store', signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('登录方式暂时无法读取，请刷新重试。');
      const data = await response.json() as LoginOptions;
      // 本机号码认证 reads the SIM over mobile data; on a computer it can only fail after a long wait.
      const handset = /Android|iPhone|iPad|iPod|HarmonyOS|Mobile/i.test(navigator.userAgent);
      setOptions(handset ? data : { ...data, number: { enabled: false } });
      if (new URLSearchParams(location.search).get('mode') === 'register') { setMode('register'); setPassVisit(n => n + 1); setStep('password'); }
      if (wechatFailed) setNotice('微信登录没有完成，请重新扫码，或使用手机登录。');
    }).catch(error => { if (!controller.signal.aborted) setNotice(error.message); });
    return () => controller.abort();
  }, []);
  const post = async <T,>(path: string, body?: unknown): Promise<T> => {
    const response = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await readJson<T>(response);
    if (!response.ok) throw new Error(data.error || '登录暂未完成，请再试一次。');
    return data;
  };
  const bot = useRef<MangoBotHandle>(null), welcomeBot = useRef<MangoBotHandle>(null), phoneField = useRef<HTMLInputElement>(null), codeField = useRef<HTMLInputElement>(null);
  const leaving = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(leaving.current), []);
  const counting = wait > 0;
  useEffect(() => {
    if (!counting) return;
    const timer = window.setInterval(() => setWait(left => Math.max(0, left - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [counting]);

  // The step renders before focusing, inside the tap itself: iOS opens the keyboard only for focus made during a gesture.
  const go = (next: Step, field?: HTMLInputElement | null) => { flushSync(() => setStep(next)); field?.focus({ preventScroll: true }); };
  const finish = () => {
    (document.activeElement as HTMLElement | null)?.blur();
    setNotice(""); setDevelopmentCode(""); setStep("done"); bot.current?.set("cheer"); welcomeBot.current?.set("cheer");
    const target = loginReturnPath();
    // Asked during the done-hold, so a first-time account goes to /welcome without an extra wait.
    // If the check fails, the usual destination wins: onboarding can wait for the next login.
    const onboarding = fetch('/api/profile/onboarding', { cache: 'no-store', credentials: 'same-origin' })
      .then(response => response.ok ? response.json() as Promise<{ needed?: boolean }> : null)
      .then(data => data?.needed === true, () => false);
    const enter = async () => {
      try { if (!await refreshSession()) throw new Error('登录状态已失效，请重新登录。'); }
      catch (error) { setStep('welcome'); setNotice((error as Error).message); throw error; }
    };
    leaving.current = window.setTimeout(() => {
      void onboarding.then(needed => {
        const destination = needed ? `/welcome?return_to=${encodeURIComponent(target)}` : target;
        if (reducedMotion()) void enter().then(() => router.push(destination), () => {});
        else transitionTo(router, destination, "mgLogin", enter);
      });
    }, DONE_HOLD_MS);
  };
  const sendCode = async (event?: FormEvent) => {
    event?.preventDefault();
    if (working.current || counting || !/^1[3-9]\d{9}$/.test(phone)) return;
    if (!options?.phone?.enabled) { setNotice('短信服务尚未开通，请稍后再试。'); return; }
    working.current = true; setBusy(true); setNotice('');
    try {
      const data = await post<{ challengeId: string; retryAfter: number; developmentCode?: string }>('/api/auth/code', { phone, purpose: 'login' });
      challenge.current = data.challengeId;
      setCode(''); setWait(data.retryAfter); setDevelopmentCode(data.developmentCode || '');
      go('code', codeField.current);
    } catch (error) { setNotice((error as Error).message); }
    finally { working.current = false; setBusy(false); }
  };
  const enterCode = async (value: string) => {
    if (working.current) return;
    const digits = value.replace(/\D/g, "").slice(0, CODE_LENGTH);
    setCode(digits);
    if (digits) setNotice('');
    if (digits.length !== CODE_LENGTH) return;
    working.current = true; setBusy(true); setNotice('');
    try {
      await post('/api/auth/verify', { challengeId: challenge.current, code: digits });
      setCodeStatus('success');
      leaving.current = window.setTimeout(finish, ACCEPT_HOLD_MS);
    }
    catch (error) { setNotice((error as Error).message); setCodeStatus('error'); }
    finally { working.current = false; setBusy(false); }
  };
  // The wrong code has finished draining from its slots; ready for another try.
  const afterRejected = useCallback(() => { setCode(''); setCodeStatus('idle'); codeField.current?.focus({ preventScroll: true }); }, []);
  const enterDebug = async () => {
    if (working.current) return;
    working.current = true; setBusy(true); setNotice('');
    try { await post('/api/auth/debug'); finish(); }
    catch (error) { setNotice((error as Error).message); }
    finally { working.current = false; setBusy(false); }
  };
  const enterNumber = async () => {
    if (working.current) return;
    working.current = true; setBusy(true); setNotice('');
    try { await numberLogin(post); finish(); }
    catch (error) { setNotice((error as Error).message); setMode('login'); go('phone', phoneField.current); }
    finally { working.current = false; setBusy(false); }
  };
  // 登录 and 注册 share one phone-and-code flow: a number new to the backend becomes an account on verification.
  const start = (next: "login" | "register") => { setNotice(''); setMode(next); go("phone", phoneField.current); };
  const back = () => {
    if (working.current) return;
    setNotice(''); setDevelopmentCode('');
    if (step === "code") { setCode(""); setCodeStatus("idle"); go("phone", phoneField.current); return; }
    (document.activeElement as HTMLElement | null)?.blur();
    go("welcome");
  };
  const status = notice || (busy ? '正在处理…' : developmentCode ? `本地开发验证码：${developmentCode}（不会发送短信）` : '');
  const head = step === "code" ? ["输入验证码", `${developmentCode ? '本地验证码已生成' : '已发送至'} ${phone.slice(0, 3)} **** ${phone.slice(7)}`]
    : step === "done" ? ["登录好了", "马上带你进去"] : mode === "register" ? ["注册", "用手机号接收验证码"] : ["登录", "用手机号接收验证码"];
  const phoneReady = /^1[3-9]\d{9}$/.test(phone);

  if (account?.requiresPhoneBinding && step !== 'done') return <div className="mg mg-screen mgs-login" style={{ overflowY: 'auto' }}><PasswordForm key={account.id} initialMode="bind" onBack={() => void signOut().catch(error => setNotice(error.message))} onComplete={finish} />{options?.debug?.enabled && <div className="mg-in__bind-debug"><button type="button" className="mg-in__btn mg-in__btn--quiet" disabled={busy} onClick={() => void enterDebug()}>本地调试 · 无需手机号</button></div>}<p className="mg-in__status" role="status">{notice}</p></div>;

  return (
    <div className="mg mg-screen mgs-login" data-step={step} aria-busy={busy} style={{ overflow: "hidden", fontFamily: "var(--mg-font-sans)" }}>
      {/* 第一屏：团团和字标在中间，登录方式在底部。 */}
      <section className="mg-in__pane mg-in__welcome" inert={step !== "welcome"}>
        <div className="mg-in__brand">
          <div className="mg-in__brand-bot">
            <TravelScene mode="explore">
              <span className="mg-home__pet"><MangoBot ref={welcomeBot} size="100%" gear="explore" greet /></span>
            </TravelScene>
          </div>
          <img className="mg-in__word" src="/login/wordmark.webp" width={228} height={75} alt="ManGo!" draggable={false} />
        </div>
        <div className="mg-in__actions">
          <p className="mg-in__status" role="status" aria-live="polite">{step === "welcome" ? status : ""}</p>
          {options?.number?.enabled && <button type="button" className="mg-in__btn mg-press" disabled={busy} onClick={() => void enterNumber()}>本机号码登录 / 注册</button>}
          <button type="button" className="mg-in__btn mg-press" disabled={busy || !options?.phone?.enabled} onClick={() => start('login')}>{options?.number?.enabled ? '短信验证码登录 / 注册' : '手机号登录 / 注册'}</button>
          <button type="button" className="mg-in__btn mg-in__btn--soft mg-press" disabled={busy || !options?.password?.enabled} onClick={() => openPassword('login')}>密码登录</button>
          {options?.debug?.enabled && <button type="button" className="mg-in__btn mg-in__btn--quiet mg-press" disabled={busy} onClick={() => void enterDebug()}>本地调试 · 无需手机号</button>}
          {options && !options.phone?.enabled && <p className="mg-in__status">短信服务尚未开通，暂时无法注册或找回密码。</p>}
          <p className="mg-in__terms">继续即表示同意<NavLink href="/terms">用户协议</NavLink>和<NavLink href="/privacy">隐私政策</NavLink></p>
        </div>
      </section>

      {/* 密码登录 / 注册：和手机号那一屏一样从右边滑进来，返回时滑回去。 */}
      <section className="mg-in__pane mg-in__pass" inert={step !== "password"}>
        <PasswordForm key={passVisit} initialMode={mode} onBack={() => { (document.activeElement as HTMLElement | null)?.blur(); setStep('welcome'); }} onComplete={finish} />
      </section>

      {/* 第二屏：手机号 → 验证码 → 完成。输手机号时团团躲在输入框后偷看；输验证码时他在底部捂住眼睛。 */}
      <section className="mg-in__pane mg-in__form" inert={step === "welcome" || step === "password"}>
        <div className="mg-in__back" inert={step === "done"}><IconButton label="返回" icon="back" onClick={back} /></div>
        <div className="mg-in__head">
          <h1 className="mg-in__title">{head[0]}</h1>
          <p className="mg-in__sub">{head[1]}</p>
        </div>
        <div className="mg-in__field-area">
          <PeekingTuan />
          <form id="mg-in-phone" className="mg-in__layer mg-in__phone" inert={step !== "phone"} onSubmit={event => void sendCode(event)}>
            <span className="mg-in__prefix">+86</span>
            <input ref={phoneField} className="mg-in__field" type="tel" inputMode="numeric" autoComplete="tel-national" aria-label="手机号" placeholder="手机号" disabled={busy} value={spaced(phone)} onChange={e => setPhone(e.target.value.replace(/\D/g, "").slice(0, 11))} />
          </form>
          <div className="mg-in__layer mg-in__code" inert={step !== "code"}>
            <CodeSlots inputRef={codeField} value={code} status={codeStatus} busy={busy} onChange={digits => void enterCode(digits)} onDrained={afterRejected} />
          </div>
          <span className="mg-in__hand mg-in__hand--left" aria-hidden="true" />
          <span className="mg-in__hand mg-in__hand--right" aria-hidden="true" />
        </div>
        <div className="mg-in__below">
          <p className="mg-in__status" role="status" aria-live="polite">{step !== "welcome" ? status : ""}</p>
          {step === "code" && <p className="mg-in__hint"><button type="button" className="mg-in__resend" disabled={counting || busy} onClick={() => void sendCode()}>{counting ? `${wait} 秒后可重新发送` : "重新发送"}</button></p>}
        </div>
        <button type="submit" form="mg-in-phone" className="mg-in__btn mg-in__submit mg-press" inert={step !== "phone"} disabled={busy || counting || !options || !phoneReady} onPointerDown={e => e.preventDefault()}>获取验证码</button>
        <div className="mg-in__foot" aria-hidden="true">
          <CoveringTuan />
          <div className="mg-in__foot-bot"><MangoBot ref={bot} size={80} /></div>
        </div>
      </section>
    </div>
  );
}
