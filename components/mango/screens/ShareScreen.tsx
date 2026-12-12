"use client";

import { useEffect, useRef, useState } from "react";
import { Button, EmptyState, ListCell, ListGroup, NavLink, Screen, Sheet, SheetClose } from "@/components/mango";
import { useTravel } from "../travel/TravelProvider";
import { renderAiPosterPages, renderPosterPages, requirePosterOwner, waitForPosterOwner, type PosterPage } from "../travel/PosterRenderer";
import { getIdentitySnapshot, subscribeIdentity, useIdentity } from "../travel/identity";

type Links = { viewPath: string; editPath: string; privateSite?: boolean; localOnly?: boolean };
type Permission = "view" | "edit";

/** 分享只做两件事：把行程链接发给同行的人，或者做成海报图片发出去。 */
/** Copy that still works after an await: Safari and in-app browsers refuse the async clipboard once the tap's
 *  gesture has passed (the first tap waits for the links), but still honour the older execCommand copy. */
async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back below */ }
  try {
    const area = document.createElement("textarea");
    area.value = text; area.setAttribute("readonly", ""); area.style.position = "fixed"; area.style.opacity = "0";
    document.body.appendChild(area); area.select();
    const copied = document.execCommand("copy"); area.remove(); return copied;
  } catch { return false; }
}

export function ShareScreen() {
  const identity = useIdentity();
  const {state: {trip}} = useTravel();
  const view = JSON.stringify([identity.userId, trip?.id, trip?.revision]);
  return <AccountShareScreen key={view} ownerId={identity.userId} identityReady={identity.ready && identity.status === 'authenticated'} />;
}
function AccountShareScreen({ownerId, identityReady}: {ownerId: string | null; identityReady: boolean}) {
  const { state, request, saveDraft } = useTravel();
  const trip = state.trip, id = trip?.id, isOwner = state.role === "owner";
  const [links, setLinks] = useState<Links | null>(null);
  const [notice, setNotice] = useState(""), [busy, setBusy] = useState<Permission | null>(null);
  const [generating, setGenerating] = useState(false), [pages, setPages] = useState<PosterPage[]>([]);
  const pagesRef = useRef<PosterPage[]>([]);
  const operations = useRef(new Set<AbortController>());
  const generation = useRef(0);
  const revokePages = () => { pagesRef.current.forEach(page => URL.revokeObjectURL(page.url)); pagesRef.current = []; };
  const cancelOperations = () => { generation.current++; operations.current.forEach(controller => controller.abort(new Error("账户或行程已经变化，海报操作已取消。"))); operations.current.clear(); };
  useEffect(() => {
    const unsubscribe = subscribeIdentity(() => {
      const identity = getIdentitySnapshot();
      // A focus check keeps the same user's links and posters. A different identity drops them for good.
      if (identity.userId === ownerId && identity.status !== 'signed-out') return;
      cancelOperations(); revokePages(); setPages([]); setGenerating(false); setLinks(null);
    });
    return () => { unsubscribe(); cancelOperations(); revokePages(); };
  }, [ownerId]);

  // Two buttons, one per link: fetch both links the first time, then hand this one to the phone's share sheet, or copy it.
  const sendLink = async (permission: Permission) => {
    if (!id || !isOwner || busy) return;
    const token = generation.current;
    setBusy(permission); setNotice("");
    try {
      const ready = links ?? await request<Links>(`/api/trips/${encodeURIComponent(id)}/links`, { method: "POST", body: {} });
      if (token !== generation.current || getIdentitySnapshot().userId !== ownerId) return;
      setLinks(ready);
      const url = new URL(permission === "edit" ? ready.editPath : ready.viewPath, location.origin).href;
      if (navigator.share) {
        try { await navigator.share({ title: trip?.title || "旅行行程", url }); return; }
        catch (error) { if (error instanceof DOMException && error.name === "AbortError") return; }
      }
      const kind = permission === "edit" ? "协作链接" : "只读链接";
      if (await copyText(url)) setNotice(`${kind}已复制，发给同行的人吧。`);
      else setNotice(`复制没成功，可以手动复制${kind}：\n${url}`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "链接没能生成，请再试一次。"); }
    finally { setBusy(null); }
  };

  // The AI poster looks best; if it can't be made right now, fall back to the quick local one so the button always gives a poster.
  const makePoster = async () => {
    if (!trip || generating) return;
    let owner: string;
    try { if (!ownerId) throw new Error("请先登录，再制作旅行海报。"); owner = requirePosterOwner(ownerId); }
    catch (error) { setNotice((error as Error).message); return; }
    const controller = new AbortController(); operations.current.add(controller);
    setGenerating(true); setNotice("团团正在画海报…"); const token = ++generation.current;
    const options = { includeAccommodation: false, includeExactTimes: false, ownerId: owner, signal: controller.signal };
    let result: PosterPage[] = [], adopted = false;
    try {
      try { result = await renderAiPosterPages(trip, { ...options, onProgress: () => {} }); }
      catch (error) { if (controller.signal.aborted) throw error; result = await renderPosterPages(trip, options); }
      await waitForPosterOwner(owner, controller.signal);
      if (token !== generation.current || result.some(page => page.ownerId !== owner)) return;
      requirePosterOwner(owner);
      revokePages(); pagesRef.current = result; setPages(result); adopted = true;
      setNotice("");
    } catch (error) { if (token === generation.current && getIdentitySnapshot().userId === owner) setNotice(error instanceof Error ? error.message : "海报没做成，请再试一次。"); }
    finally { if (!adopted) result.forEach(page => URL.revokeObjectURL(page.url)); operations.current.delete(controller); if (token === generation.current) setGenerating(false); }
  };
  const pageOwner = (page: PosterPage) => {
    if (!ownerId || page.ownerId !== ownerId || !pagesRef.current.some(current => current.url === page.url)) throw new Error("这张海报已失效，请重新制作。");
    return requirePosterOwner(ownerId);
  };
  // Share the image where the phone allows it; otherwise save it so it can be sent from the photo album.
  const sendPage = async (page: PosterPage) => {
    const controller = new AbortController(); operations.current.add(controller);
    try {
      const owner = pageOwner(page), file = new File([page.blob], page.name, { type: "image/png" });
      if (navigator.canShare?.({ files: [file] }) && navigator.share) {
        await navigator.share({ files: [file], title: trip?.title }); await waitForPosterOwner(owner, controller.signal); return;
      }
      const anchor = document.createElement('a'); anchor.href = page.url; anchor.download = page.name; document.body.appendChild(anchor); anchor.click(); anchor.remove();
      setNotice("海报已保存，可以从相册或下载里发给朋友。");
    } catch (error) { if (!controller.signal.aborted && getIdentitySnapshot().userId === ownerId && !(error instanceof DOMException && error.name === "AbortError")) setNotice(error instanceof Error ? error.message : "图片没能分享，请再试一次。"); }
    finally { operations.current.delete(controller); }
  };

  const shown = identityReady ? pages.filter(page => page.ownerId === ownerId) : [];
  return <Screen name="share" className="mg-page--scrim">
    <Sheet label="分享行程" top={48} head={<><SheetClose /><span className="mg-sheet__title mg-ellipsis">{trip ? `分享“${trip.title}”` : "分享行程"}</span></>} headStyle={{ gap: 12 }} bodyStyle={{ paddingBottom: 32 }} closeHref="/trip">
      {!id ? <EmptyState title="先保存行程" hint="保存行程后，就能分享给同行的人。" action={<Button href="/trip" variant="primary">回到行程</Button>} /> : <>
        {state.draft && <>
          <p className="mg-note">还有没保存的调整，分享出去的是已保存的版本。</p>
          {/* Saving here first means the link or poster shows what the owner is looking at now. */}
          {state.role !== "viewer" && <Button variant="soft" disabled={state.saving || state.offline} onClick={() => { void saveDraft().catch(() => {}); }} style={{ width: "100%", marginTop: 8 }}>{state.saving ? "保存中…" : "先保存这些调整"}</Button>}
        </>}

        <div className="mg-section-label" style={{ paddingTop: 8 }}>发链接</div>
        {isOwner ? <ListGroup style={{ marginTop: 0 }}>
          <ListCell title={busy === "view" ? "正在准备…" : "只读链接"} subtitle="对方能看行程，改不了" onClick={() => { void sendLink("view"); }} />
          <ListCell title={busy === "edit" ? "正在准备…" : "协作链接"} subtitle="对方能一起改行程，只发给同行的人" onClick={() => { void sendLink("edit"); }} />
        </ListGroup> : <p className="mg-note">只有行程主人可以分享链接。</p>}

        <div className="mg-section-label">做成海报</div>
        {!shown.length && <Button variant="soft" disabled={generating} onClick={() => { void makePoster(); }} style={{ width: "100%" }}>{generating ? "正在制作…" : "生成海报"}</Button>}
        {shown.map(page => <div key={page.url} className="mg-card mg-poster">
          <img src={page.url} alt={page.text} />
          <Button variant="primary" onClick={() => { void sendPage(page); }} style={{ width: "100%" }}>分享这张</Button>
        </div>)}

        {!!notice && <p role="status" className="mg-note" style={{ padding: "12px 0", whiteSpace: "pre-wrap", textAlign: "center", overflowWrap: "anywhere", userSelect: "text" }}>{notice}</p>}
      </>}
      <NavLink href="/trip" className="mg-link" style={{ display: "block", textAlign: "center", padding: 16 }}>回到行程画布</NavLink>
    </Sheet>
  </Screen>;
}
