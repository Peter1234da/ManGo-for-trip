"use client";

import { useEffect, useRef, useState } from "react";
import { Button, IconButton, ListCell, ListGroup, Screen, ScreenBody, TopBar } from "@/components/mango";
import { ApiError, useTravel } from "@/components/mango/travel/TravelProvider";

type Entry = { key: string; category: string; value: string; quote?: string; updatedAt?: string };
type Profile = { revision: number; updatedAt: string | null; entries: Entry[] };
const categories: Record<string, string> = { crowd: "人流", pace: "节奏", schedule: "作息", budget: "预算", transport: "交通", loyalty: "会员", accommodation: "住宿", food: "饮食", interests: "兴趣", other: "其他" };
const labels: Record<string, [string, string]> = { "crowd.avoid": ["喜欢避开人群", "不特别避开人群"], "pace.easy": ["喜欢轻松的节奏", "不特别要求轻松节奏"], "budget.low": ["优先节省预算", "不特别要求低预算"], "transport.fewer_moves": ["喜欢少换地方", "不特别限制移动次数"] };
const tripFields: Record<string, (value: string) => string> = { "trip.origin": v => `出发地：${v}`, "trip.start_date": v => `出发日期：${v}`, "trip.day_count": v => `行程天数：${v}天`, "trip.style": v => `旅行风格：${v}`, "trip.intensity": v => `旅行强度：${v}`,
  // Keys seeded by first-run onboarding.
  "companions.usual": v => `平时和谁出行：${v}`, "budget.level": v => `预算档次：${v}`, "budget.splurge": v => `愿意多花钱在：${v}`, "accommodation.style": v => `住宿偏好：${v}`, "food.likes": v => `爱吃：${v}`, "food.avoid": v => `忌口：${v}`, "interests.weekend": v => `平时爱：${v}` };
function entryText(entry: Entry) { if (tripFields[entry.key]) return tripFields[entry.key](entry.value); return labels[entry.key] && ["true", "false"].includes(entry.value) ? labels[entry.key][entry.value === "true" ? 0 : 1] : entry.value; }
const ONBOARDING_QUOTE = "首次引导：";
function entrySource(entry: Entry) { return entry.quote?.startsWith(ONBOARDING_QUOTE) ? "来自首次引导" : entryDate(entry.updatedAt); }
function entryDate(value?: string) { if (!value) return "来自对话"; const date = new Date(value); return Number.isNaN(date.getTime()) ? "来自对话" : `来自 ${date.toLocaleDateString("zh-CN")} 的对话`; }

export function MemoryScreen() {
  const { state, session, request } = useTravel(), api = useRef(request);
  useEffect(() => { api.current = request; });
  const canRead = state.ready && !!session.userId;
  const [profile, setProfile] = useState<Profile | null>(null), [error, setError] = useState(""), [loading, setLoading] = useState(canRead), [removing, setRemoving] = useState("");
  const [refresh, setRefresh] = useState(0);
  // A new account, readiness or a manual refresh starts from a clean slate (adjusted during render, not in an effect).
  const readKey = `${canRead}|${session.userId}|${refresh}`, [shownKey, setShownKey] = useState(readKey);
  if (shownKey !== readKey) { setShownKey(readKey); setProfile(null); setError(""); setRemoving(""); setLoading(canRead); }
  useEffect(() => { if (!canRead) return; let active = true; const controller = new AbortController();
    api.current<{ profile: Profile }>("/api/profile", { signal: controller.signal }).then(data => { if (active) { setProfile(data.profile); setError(""); } }, e => { if (active) { setProfile(null); setError(e.message); } }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [canRead, session.userId, refresh]);
  async function forget(entry: Entry) {
    if (!session.userId || !profile || removing) return; setRemoving(entry.key); setError("");
    try { const data = await request<{ profile: Profile }>("/api/profile", { method: "POST", body: { key: entry.key, expectedRevision: profile.revision } }); setProfile(data.profile); }
    catch (e) { const failure = e as ApiError; setError(failure.message); if (failure.status === 409) { setLoading(true); setRefresh(value => value + 1); } }
    finally { setRemoving(""); }
  }
  return (
    <Screen name="memory" tone="sheet">
      <TopBar lead={<IconButton label="返回个人主页" icon="back" href="/me" />} title="偏好记忆" />
      <ScreenBody>
        <ListGroup><ListCell title="从对话中记住你" subtitle="告诉助手你的长期习惯，它会记下并在回复中告知。临时要求只用于这次旅行。" /></ListGroup>
        {!session.userId && <ListGroup><ListCell title="登录后查看自己的旅行记忆" trailing={<Button variant="soft" href="/login?return_to=/memory">登录</Button>} /></ListGroup>}
        {loading && <p role="status" className="mg-note" style={{ padding: "12px 4px" }}>正在读取旅行记忆…</p>}
        {error && <div role="alert" style={{ padding: "12px 4px" }}><p className="mg-note mg-note--danger" style={{ marginBottom: 8 }}>{error}</p><Button variant="soft" onClick={() => { setLoading(true); setRefresh(value => value + 1); }}>重新读取</Button></div>}
        {!loading && profile?.entries.length === 0 && <ListGroup><ListCell title="还没有旅行记忆" subtitle="比如在对话里说“不爱早起”，以后规划时就能照顾到这个习惯。" /></ListGroup>}
        {Object.entries(categories).map(([category, label]) => { const entries = profile?.entries.filter(entry => entry.category === category) || []; if (!entries.length) return null; return <section key={category}>
          <div className="mg-section-label">{label}</div><ListGroup style={{ marginTop: 0 }}>{entries.map(entry => <ListCell key={entry.key} title={entryText(entry)} subtitle={<>{entrySource(entry)}{entry.quote && !entry.quote.startsWith(ONBOARDING_QUOTE) && <><br />“{entry.quote}”</>}</>} trailing={<IconButton label={`忘记这条：${entryText(entry)}`} icon="close" variant="plain" size="sm" aria-disabled={!!removing} onClick={() => void forget(entry)} />} />)}</ListGroup>
        </section>; })}
        {removing && <p role="status" className="mg-note" style={{ padding: "12px 4px 0" }}>正在忘记这条偏好…</p>}
        <Button variant="soft" href="/" style={{ marginTop: 16 }}>去对话里补充或纠正</Button>
      </ScreenBody>
    </Screen>
  );
}
