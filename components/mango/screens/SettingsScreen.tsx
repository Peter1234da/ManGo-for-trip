"use client";

import { useState, useSyncExternalStore } from "react";
import { canReplyHaptic } from "@/components/mango/travel/preferences";
import { Button, IconButton, ListCell, ListGroup, Screen, ScreenBody, Select, Toggle, TopBar } from "@/components/mango";
import { useTravel } from "@/components/mango/travel/TravelProvider";
import { APP_VERSION } from "@/components/mango/version";
import { HOME_PHOTOS } from '../home-photos';
import { PasswordForm } from '../PasswordForm';

const subscribeCapabilities = () => () => {};

/** The settings themselves, shared by /settings and the profile's 设置 panel. */
export function SettingsContent() {
  const { state, session, account, guest, updateSettings, signOut, deleteAccount, refreshSession } = useTravel(), settings = state.settings;
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [closing, setClosing] = useState<"" | "ask" | "busy">(""), [closeText, setCloseText] = useState(""), [closeError, setCloseError] = useState("");
  const leave = () => { if (leaving) return; setLeaving(true); void signOut().catch(() => setLeaving(false)); };
  const hapticAvailable = useSyncExternalStore(subscribeCapabilities, canReplyHaptic, () => false);
  const closeAccount = () => { if (closing === "busy" || closeText.trim() !== "注销") return; setClosing("busy"); setCloseError(""); deleteAccount().catch(error => { setClosing("ask"); setCloseError(error instanceof Error ? error.message : "注销没有完成，请稍后再试。"); }); };
  if (passwordOpen) return <PasswordForm initialMode={account?.hasPassword ? "change" : "recover"} onBack={() => setPasswordOpen(false)} onComplete={() => { setPasswordOpen(false); void refreshSession(); }} />;
  return (
    <>
      <div className="mg-section-label">团团怎么说话</div>
      <ListGroup style={{ marginTop: 0 }}>
        <ListCell title="回复语气" trailing={<Select label="回复语气" value={settings.tone} options={[{ value: "friendly", label: "自然亲切" }, { value: "gentle", label: "温柔平和" }, { value: "concise", label: "简洁直接" }, { value: "lively", label: "活泼轻快" }]} onChange={tone => updateSettings({ tone })} />} />
        <ListCell title="回复长度" trailing={<Select label="回复长度" value={settings.replyLength} options={[{ value: "brief", label: "简短" }, { value: "balanced", label: "适中" }, { value: "detailed", label: "详细" }]} onChange={replyLength => updateSettings({ replyLength })} />} />
        <ListCell title="使用表情" trailing={<Toggle label="使用表情" checked={settings.emoji} onChange={emoji => updateSettings({ emoji })} />} />
      </ListGroup>
      <div className="mg-section-label">阅读与外观</div>
      <ListGroup style={{ marginTop: 0 }}>
        <ListCell title="外观" trailing={<Select label="外观" value={settings.theme} options={[{ value: "system", label: "跟随系统" }, { value: "light", label: "浅色" }, { value: "dark", label: "深色" }]} onChange={theme => updateSettings({ theme })} />} />
        <ListCell title="字体" trailing={<Select label="字体" value={settings.font} options={[{ value: "sans", label: "清爽无衬线" }, { value: "serif", label: "阅读宋体" }]} onChange={font => updateSettings({ font })} />} />
        <ListCell title="字号" trailing={<Select label="字号" value={settings.textScale} options={[{ value: 1, label: "标准" }, { value: 1.35, label: "大" }, { value: 2, label: "特大" }]} onChange={textScale => updateSettings({ textScale })} />} />
        <ListCell title="减少动画" trailing={<Toggle label="减少动画" checked={settings.reduced} onChange={reduced => updateSettings({reduced})} />} />
      </ListGroup>
      <div className="mg-section-label">输入</div>
      <ListGroup style={{ marginTop: 0 }}>
        <ListCell title="回车键发送" subtitle={settings.enterToSend ? "Shift + 回车换行" : "点箭头发送"} trailing={<Toggle label="回车键发送" checked={settings.enterToSend} onChange={enterToSend => updateSettings({enterToSend})} />} />
        {hapticAvailable && <ListCell title="回复时轻微震动" trailing={<Toggle label="回复时轻微震动" checked={settings.replyHaptics} onChange={replyHaptics => updateSettings({replyHaptics})} />} />}
      </ListGroup>
      {session.userId && <ListGroup style={{ marginTop: 20 }}>
        {account?.debug ? <ListCell title="本地调试账号" subtitle="仅在本机开发环境使用，无需手机号" /> : <>
          <ListCell title="绑定手机号" subtitle={account?.phoneMasked || '尚未绑定'} />
          <ListCell title={account?.hasPassword ? '修改密码' : '设置密码'} subtitle={account?.hasPassword ? '忘记密码可通过短信验证码重设' : '验证手机号后设置登录密码'} onClick={() => setPasswordOpen(true)} />
        </>}
        <ListCell title={leaving ? "正在退出…" : guest ? "退出" : "退出登录"} danger onClick={leave} />
      </ListGroup>}
      {session.userId && (closing ? <div className="mg-card mg-settings__close" role="group" aria-label="注销账号">
        <p className="mg-settings__close-title">注销账号</p>
        <p className="mg-note">注销后，这个账号保存的行程、偏好记忆、头像和登录记录都会删除，不能恢复。别人发给你的分享链接不受影响。</p>
        <input className="mg-field" value={closeText} onChange={event => setCloseText(event.target.value)} placeholder="输入“注销”两个字确认" aria-label="输入注销确认" disabled={closing === "busy"} />
        {closeError && <p className="mg-note mg-note--danger" role="alert">{closeError}</p>}
        <div className="mg-settings__close-actions">
          <Button variant="soft" onClick={() => { setClosing(""); setCloseText(""); setCloseError(""); }} disabled={closing === "busy"}>先不注销</Button>
          <Button variant="primary" className="mg-settings__close-go" onClick={closeAccount} disabled={closing === "busy" || closeText.trim() !== "注销"}>{closing === "busy" ? "正在注销…" : "确认注销"}</Button>
        </div>
      </div> : <ListGroup style={{ marginTop: 20 }}><ListCell title="注销账号" subtitle="删除这个账号和它保存的全部内容" onClick={() => setClosing("ask")} /></ListGroup>)}
      <ListGroup style={{ marginTop: 20 }}>
        <ListCell title="用户协议" href="/terms" />
        <ListCell title="隐私政策" href="/privacy" />
        <details className="mg-photo-credits">
          <summary>首页照片来源</summary>
          <p>照片按比例缩小并压缩，点地名可查看原图和作者。</p>
          {Object.values(HOME_PHOTOS).map(([name, author, license, source]) => <p key={source}>
            <a href={`https://commons.wikimedia.org/wiki/File:${source}`} target="_blank" rel="noreferrer">{name} · {author}</a>
            {' '}<a href={`https://creativecommons.org/licenses/${license}/`} target="_blank" rel="noreferrer">CC {license.toUpperCase().replace('/', ' ')}</a>
          </p>)}
        </details>
      </ListGroup>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "32px 0 24px" }}><span className="mg-settings__wordmark" role="img" aria-label="ManGo！" /><span className="mg-settings__version">v{APP_VERSION}</span></div>
    </>
  );
}

export function SettingsScreen() {
  return (
    <Screen name="settings" tone="sheet">
      <TopBar lead={<IconButton label="返回个人主页" icon="back" href="/me" />} title="设置" />
      <ScreenBody>
        <SettingsContent />
      </ScreenBody>
    </Screen>
  );
}
