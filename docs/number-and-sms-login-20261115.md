# 号码认证 + 短信认证

ManGo 使用独立 H5 号码认证和 PNVS 短信认证，不使用融合认证 SDK。

## 行为

配置完成后，登录页优先显示「本机号码登录 / 注册」，同时保留短信、密码、本地调试入口。号码认证失败或用户关闭授权页时进入短信输入页，由用户点击发送验证码。忘记密码、旧账号补绑继续通过短信完成。

前端使用官方 H5 SDK 2.1.15，按 checkLoginAvailable → getLoginToken 顺序唤起官方授权页；用户确认协议并补齐号码中间四位后，后端调用 GetPhoneWithToken 取号。后端只认可供应商返回的号码，与短信使用相同的 sms:手机号账号标识，不创建两套用户。

## 需要配置

1. 在阿里云号码认证服务创建 **H5 一键登录方案**，填写 ManGo 实际访问的 HTTPS 域名，取得方案 Code。页面地址填 `https://你的域名/`，源地址填 `https://你的域名`。域名需要与实际打开页面一致。
2. 原 PNVS RAM 凭据增加 `dypns:GetAuthToken`、`dypns:GetPhoneWithToken` 权限，保留 `dypns:SendSmsVerifyCode`，Resource 为 `*`。
3. 在本机 `.dev.vars` 填写以下配置。已有密钥继续使用 `ALIYUN_PNVS_ACCESS_KEY_ID` / `ALIYUN_PNVS_ACCESS_KEY_SECRET`。

```dotenv
AUTH_NUMBER_ENABLED=1
ALIYUN_NUMBER_SCENE_CODE=你的H5方案Code
ALIYUN_NUMBER_ORIGIN=https://你的域名
```

短信配置沿用 [PNVS 配置说明](phone-login-20261113.md)，真实短信需要 `AUTH_SMS_MODE=aliyun-pnvs` 及签名、三个模板。号码认证开关与短信模式独立；未配置号码认证时保持现有登录流程。

本机调试入口要求开发构建和本机地址，独立于短信模式；开启真实 PNVS 后仍可使用，公网和正式构建不开放调试入口，也不接受调试账号会话。公网测试需使用已绑定域名及真机移动网络；电脑、Wi-Fi 或运营商不支持的情况使用短信登录。

## 套餐与开通

分别使用号码认证和短信认证的额度，无需购买融合认证解决方案套餐。可以先按量付费，确认真实收发和取号正常再购买对应套餐。

## 官方依据

- [H5 一键登录 SDK、授权页和接口配对](https://help.aliyun.com/zh/pnvs/developer-reference/h5-client-access)
- [GetAuthToken：BizType=1、域名与方案 Code](https://help.aliyun.com/zh/pnvs/developer-reference/api-dypnsapi-2017-05-25-getauthtoken)
- [GetPhoneWithToken：H5 授权后取号](https://help.aliyun.com/zh/pnvs/developer-reference/api-dypnsapi-2017-05-25-getphonewithtoken)
- [独立产品计费](https://help.aliyun.com/zh/pnvs/product-overview/product-pricing)

SDK 来源：官方文档链接的 npm 包 aliyun_numberauthsdk_web@2.1.15。静态资源位于 public/vendor/aliyun-number-auth，已校验 npm sha512 完整性，来源元数据随资源保存。没有执行供应商安装脚本。

## 验证边界

只做代码逻辑审阅、类型与编译检查，不新增回归测试。尚未配置实际 H5 方案、域名和真实凭据，因此没有实际取号、发送短信或浏览器/真机验收，未发布分享版。
