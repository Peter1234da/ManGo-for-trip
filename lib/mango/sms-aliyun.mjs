import { aliyunRpc } from './aliyun-rpc.mjs';
import { TripError } from './trip-document.mjs';

export function smsConfigured(env) {
  const keys = env.AUTH_SMS_MODE === 'aliyun-pnvs'
    ? ['ALIYUN_PNVS_ACCESS_KEY_ID', 'ALIYUN_PNVS_ACCESS_KEY_SECRET', 'ALIYUN_PNVS_SIGN_NAME', 'ALIYUN_PNVS_TEMPLATE_LOGIN', 'ALIYUN_PNVS_TEMPLATE_BIND', 'ALIYUN_PNVS_TEMPLATE_RESET']
    : ['ALIYUN_SMS_ACCESS_KEY_ID', 'ALIYUN_SMS_ACCESS_KEY_SECRET', 'ALIYUN_SMS_SIGN_NAME', 'ALIYUN_SMS_TEMPLATE_CODE'];
  return keys.every(key => Boolean(env[key]?.trim()));
}
/** Both Aliyun RPC APIs use ACS3. PNVS accepts our random code; Mango owns purpose, expiry and one-time verification. */
export async function sendSms(env, phone, code, purpose = 'login') {
  if (!smsConfigured(env)) throw new TripError(503, '短信登录尚未配置。');
  const pnvs = env.AUTH_SMS_MODE === 'aliyun-pnvs';
  const prefix = pnvs ? 'ALIYUN_PNVS' : 'ALIYUN_SMS';
  const host = pnvs ? 'dypnsapi.aliyuncs.com' : 'dysmsapi.aliyuncs.com';
  const parameters = pnvs ? {
    PhoneNumber: phone, SignName: env.ALIYUN_PNVS_SIGN_NAME,
    TemplateCode: env[`ALIYUN_PNVS_TEMPLATE_${purpose === 'reset' ? 'RESET' : purpose === 'bind' ? 'BIND' : 'LOGIN'}`],
    TemplateParam: JSON.stringify({ code, min: '5' }),
    ValidTime: '300', Interval: '60', ReturnVerifyCode: 'false', AutoRetry: '0',
  } : { PhoneNumbers: phone, SignName: env.ALIYUN_SMS_SIGN_NAME, TemplateCode: env.ALIYUN_SMS_TEMPLATE_CODE, TemplateParam: JSON.stringify({ code }) };
  try {
    const result = await aliyunRpc(host, pnvs ? 'SendSmsVerifyCode' : 'SendSms', parameters, env[`${prefix}_ACCESS_KEY_ID`], env[`${prefix}_ACCESS_KEY_SECRET`]);
    if (pnvs && result.Success !== true) throw new Error('SMS rejected');
  } catch {
    // Do not expose provider credentials, phone numbers or raw upstream errors.
    throw new TripError(502, '短信发送暂未确认，请稍后重试。若已收到短信，请等待一分钟后重新获取。');
  }
}
