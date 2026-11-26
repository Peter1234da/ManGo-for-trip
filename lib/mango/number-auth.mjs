import { aliyunRpc } from './aliyun-rpc.mjs';
import { TripError } from './trip-document.mjs';
export function numberAuthOptions(request, env) {
  if (env.AUTH_NUMBER_ENABLED !== '1' || !['ALIYUN_PNVS_ACCESS_KEY_ID', 'ALIYUN_PNVS_ACCESS_KEY_SECRET', 'ALIYUN_NUMBER_SCENE_CODE', 'ALIYUN_NUMBER_ORIGIN'].every(key => env[key]?.trim())) return false;
  try {
    const origin = new URL(env.ALIYUN_NUMBER_ORIGIN);
    const current = new URL(request.url);
    return origin.protocol === 'https:' && origin.origin === env.ALIYUN_NUMBER_ORIGIN && origin.host === current.host && (current.protocol === 'https:' || Boolean(env.TRUSTED_PROXY_HEADER));
  } catch { return false; }
}
async function call(env, action, parameters) {
  try { return await aliyunRpc('dypnsapi.aliyuncs.com', action, parameters, env.ALIYUN_PNVS_ACCESS_KEY_ID, env.ALIYUN_PNVS_ACCESS_KEY_SECRET); }
  catch { throw new TripError(502, '本机号码认证未完成，请使用短信登录。'); }
}
export async function numberAuthTokens(env) {
  const result = await call(env, 'GetAuthToken', { Url: `${env.ALIYUN_NUMBER_ORIGIN}/`, Origin: env.ALIYUN_NUMBER_ORIGIN, SceneCode: env.ALIYUN_NUMBER_SCENE_CODE, BizType: '1' });
  const info = result.TokenInfo;
  if (!info?.AccessToken || !info?.JwtToken) throw new TripError(502, '号码认证暂不可用，请使用短信登录。');
  return { accessToken: info.AccessToken, jwtToken: info.JwtToken };
}
export async function numberAuthPhone(env, spToken) {
  if (typeof spToken !== 'string' || !spToken || spToken.length > 10000) throw new TripError(400, '号码认证凭证无效。');
  const result = await call(env, 'GetPhoneWithToken', { SpToken: spToken });
  const phone = String(result.Data?.Mobile || '');
  if (!/^1[3-9]\d{9}$/.test(phone)) throw new TripError(502, '未能获取手机号，请使用短信登录。');
  return phone;
}
