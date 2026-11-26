"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { EmptyState, IconButton, ListCell, ListGroup, Screen, ScreenBody, TopBar } from "@/components/mango";
import { useTravel } from "../travel/TravelProvider";
import type { LocalWorkspace } from "../travel/account-storage";

/** Shared by /chats and the profile's expanding 对话记录 panel. */
export function ConversationsContent({ onLeave }: { onLeave?(href: string): void }) {
  const { state, listWorkspaces, openWorkspace } = useTravel(), router = useRouter();
  const [records, setRecords] = useState<LocalWorkspace[] | null>(null);
  const [opening, setOpening] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    if (!state.ready) return;
    const frame = requestAnimationFrame(() => {
      try { setRecords(listWorkspaces().filter(record => record.savedAt).sort((a, b) => b.savedAt!.localeCompare(a.savedAt!))); }
      catch { setError("暂时无法读取对话记录，请稍后再试。"); }
    });
    return () => cancelAnimationFrame(frame);
  }, [state.ready, listWorkspaces]);

  const open = async (key: string) => {
    if (opening) return;
    setOpening(true); setError("");
    try { const href = await openWorkspace(key); onLeave?.(href); router.push(href); }
    catch (error) { setError((error as Error).message); setOpening(false); }
  };
  return <>
      <p className="mg-note" style={{ margin: "0 4px 18px" }}>保存在此设备，随时接着聊。</p>
      {error && <p role="alert" className="mg-note mg-note--danger">{error}</p>}
      {!records && !error && <p role="status" className="mg-note">正在读取…</p>}
      {records?.length === 0 && <EmptyState title="还没有保存的对话" hint="跟团团聊过的内容会自动留在这里，随时接着聊。" />}
      {!!records?.length && <ListGroup label="已保存的对话">{records.map(record => <ListCell key={record.key}
        title={<span className="mg-ellipsis">{record.label}</span>}
        subtitle={new Date(record.savedAt!).toLocaleString("zh-CN", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" })}
        onClick={() => { void open(record.key); }} />)}</ListGroup>}
      {opening && <p role="status" className="mg-note">正在打开对话…</p>}
  </>;
}

export function ConversationsScreen() {
  return <Screen name="conversations" tone="sheet">
    <TopBar lead={<IconButton label="返回个人主页" icon="back" href="/me" />} title="对话记录" />
    <ScreenBody style={{ paddingTop: 16 }}><ConversationsContent /></ScreenBody>
  </Screen>;
}
