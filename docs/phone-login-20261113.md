# 手机号登录与 PNVS 配置

2026-11-15：新增可选 [号码认证 + 短信认证](number-and-sms-login-20261115.md)，下文短信绑定、找回与本地调试说明继续适用。

当前账号要求（2026-11-13）：一个账号绑定一个已验证的中国大陆手机号，一个手机号对应一个账号。正式短信供应商选择阿里云「短信认证 PNVS」。代码已接入；真实发送需要以下本机配置和实机联调。

## 已实现的流程

- 手机验证码登录/注册：新号码验证后创建账号；已有号码回到原账号。
- 手机号与密码：注册时验证手机号并设置密码；已有账号名仍可登录。
- 旧账号补绑：未绑定手机号的账号只能进入补绑流程；后端业务接口同样拒绝访问。补绑沿用原账号编号，保留行程、头像和本机工作区，不合并其他账号。
- 忘记密码：验证绑定手机的短信验证码后重设密码，撤销全部旧会话。只有手机登录的账号也可在设置中通过短信设置密码。
- 关闭新游客入口。历史游客/微信/本地旧账号记录保留，补绑后才能继续使用。
- 验证码按登录、注册、绑定、重设密码分别使用。绑定/注册还校验发起时的账号。有效期 5 分钟，单次使用，最多尝试 5 次；同一号码 60 秒后可重发，每小时 5 次。
- 设置页显示脱敏手机号；恢复码不再用于找回密码。

本地开发验证码仍仅在开发构建和 localhost 下可用，不发送短信、不证明手机号归属；其账号标识与真实手机号账号分离，公网会话不接受本地开发账号。不要将开发号码当作已经完成真实手机验证的用户。

## 本地调试入口

登录页提供「本地调试 · 无需手机号」；旧账号补绑页也能进入独立的本地调试账号。它保存自己的行程和草稿，多次进入仍使用同一账号。设置中明确显示「本地调试账号」。

调试入口要求开发构建和本机地址（localhost、127.0.0.1 或 IPv6 回环地址），后端也检查这两个条件，独立于 `AUTH_SMS_MODE`。公网和正式构建不开放该接口，也不接受调试账号会话。切换到 PNVS 模式后，本机仍可使用独立调试账号；旧的模拟手机号账号会话仅在 development 短信模式下接受。调试账号不绑定真实手机号；正式使用时退出并注册真实账号。现有个人账号和资料保持原样。

## 你需要准备的东西

1. 注册并完成阿里云实名认证，个人认证即可。打开[号码认证控制台](https://dypns.console.aliyun.com/)，按控制台提示开启短信认证及所需的融合认证功能。保持账户有余额。
2. 在「赠送签名」中选择一个系统签名；在「赠送模板」中分别复制登录/注册、绑定新手机号、重置密码的模板 CODE。无需提交企业资质或自行申请签名模板。平台签名不能自定义成 ManGo。
3. 为后端创建 RAM 用户 API 凭据，配置下面的发送权限。把 AccessKey ID 和 AccessKey Secret 填进本机 `.dev.vars`，不发到聊天，不提交 Git。
4. 填齐配置后，将 `AUTH_SMS_MODE` 从本地开发模式改为 `aliyun-pnvs`，重启后端。现有 `AUTH_SECRET` 保留，不需要重新生成。
5. 以自己的手机完成一次注册/登录、一次忘记密码的真实收发验证；此前不能把“静态检查通过”视作短信已到达。

依据：[PNVS 新手指引](https://help.aliyun.com/zh/pnvs/getting-started/sms-authentication-service-novice-guide)、[发送 API 与授权范围](https://help.aliyun.com/zh/pnvs/developer-reference/api-dypnsapi-2017-05-25-sendsmsverifycode)。

RAM 自定义策略：

```json
{
  "Version": "1",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["dypns:SendSmsVerifyCode"],
    "Resource": "*"
  }]
}
```

本机配置（空值请从你的控制台复制）：

```dotenv
AUTH_SMS_MODE=aliyun-pnvs
ALIYUN_PNVS_ACCESS_KEY_ID=
ALIYUN_PNVS_ACCESS_KEY_SECRET=
ALIYUN_PNVS_SIGN_NAME=
ALIYUN_PNVS_TEMPLATE_LOGIN=
ALIYUN_PNVS_TEMPLATE_BIND=
ALIYUN_PNVS_TEMPLATE_RESET=
```

本次沿用服务端随机生成的六位验证码，由 PNVS 的 `SendSmsVerifyCode` 发送，ManGo 校验摘要、用途、有效期和单次消费。官方允许通过 `TemplateParam` 传入自定义验证码，此方式不使用 `CheckSmsVerifyCode`，因此只需要发送权限。三个模板均使用官方 `code`、`min` 变量。

## 费用

核对时间：2026-11-13。PNVS 短信认证 API 按量每月不超过 1,000 次为 0.06 元/次；1,000 次套餐 54 元，5,000 次 260 元，1 万次 500 元，套餐有效期 12 个月。100 次按量约 6 元。先少量充值联调即可，实际按订购页面结算。

购买时选「号码认证服务 → 短信认证套餐」，不要购买「普通短信 SMS」或「一键登录」套餐，它们不能互相抵扣。[当前计费表](https://help.aliyun.com/zh/pnvs/product-overview/product-pricing)

## 实现与验证范围

- 迁移：`0011_phone_challenge_purpose.sql`，新增验证码用途、目标账号及索引。执行 `npm run db:local` 会先备份本地数据库。
- 后端：`auth.mjs`、`sms-aliyun.mjs`、`account-store.mjs`、`cloud-api.mjs`。
- 前端：登录页、`PasswordForm`、`TravelProvider` 与设置页。
- 以代码逻辑审阅、类型、语法和构建检查交付；不新增回归测试。不自动发送真实短信。
- 真实短信签名、手机到达及浏览器界面操作仍待配置后的验收。分享版未重新发布。
