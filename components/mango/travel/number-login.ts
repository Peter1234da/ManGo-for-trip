"use client";
type Result = { code?: string | number; spToken?: string };
type NumberServer = {
  checkLoginAvailable(options: { accessToken: string; jwtToken: string; success: (result: Result) => void; error: () => void }): void;
  getLoginToken(options: { success: (result: Result) => void; error: () => void; watch: (status: number) => void; authPageOption: Record<string, unknown> }): void;
  closeLoginPage(): void;
};
declare global { interface Window { PhoneNumberServer?: new () => NumberServer } }
let loading: Promise<void> | undefined;
function loadSdk() {
  if (window.PhoneNumberServer) return Promise.resolve();
  if (!loading) loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/aliyun-number-auth/numberAuth-web-sdk-2.1.15.js';
    script.onload = () => window.PhoneNumberServer ? resolve() : reject(new Error('号码认证暂不可用。'));
    script.onerror = () => { script.remove(); reject(new Error('号码认证加载失败。')); };
    document.head.appendChild(script);
  }).catch(error => { loading = undefined; throw error; });
  return loading;
}
export async function numberLogin(post: <T>(path: string, body?: unknown) => Promise<T>) {
  await loadSdk();
  const tokens = await post<{accessToken:string;jwtToken:string}>('/api/auth/number/start');
  const server = new window.PhoneNumberServer!();
  try {
    const spToken = await new Promise<string>((resolve, reject) => {
      let completed = false;
      const fail = () => { if (!completed) { completed = true; reject(new Error('本机号码认证未完成，可以改用短信验证码。')); } };
      server.checkLoginAvailable({ ...tokens, error: fail, success: result => {
        if (String(result.code) !== '600000') { fail(); return; }
        server.getLoginToken({ authPageOption: { navText: '本机号码登录', btnText: '确认登录', isDialog: true, manualClose: true }, error: fail,
          watch: status => { if (Number(status) === 2) fail(); },
          success: result => { if (String(result.code) !== '600000' || !result.spToken) { fail(); return; } completed = true; resolve(result.spToken); },
        });
      } });
    });
    await post('/api/auth/number/verify', { spToken });
  } finally { server.closeLoginPage(); }
}
