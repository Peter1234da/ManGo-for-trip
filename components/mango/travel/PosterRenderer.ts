import { buildPosterModel, type PosterAsset, type TripDocument } from "./CanvasKit";
import { ensureTravelCatalog, getTravelLibrary } from "./catalog";
import { getIdentitySnapshot, subscribeIdentity } from "./identity";
import type { Trip, TripItem } from "./types";

type PosterSource = { title: string; url: string; publishedAt: string | null; queriedAt: string | null };
export type PosterEvidence = { sourced: number; publishedRules: number; pending: number; sources: PosterSource[]; latestQueryAt: string | null };
export type PosterPage = { ownerId: string; name: string; blob: Blob; url: string; day: number; text: string; evidence: PosterEvidence };
export function requirePosterOwner(ownerId?: string | null): string {
  const identity = getIdentitySnapshot();
  if (ownerId && identity.userId !== ownerId) throw new Error("登录账户已变化，旧海报已取消，请重新制作。");
  if (!identity.ready || identity.status !== "authenticated" || !identity.userId) throw new Error("请等候账户确认后再制作或下载海报。");
  return identity.userId;
}
export function waitForPosterOwner(ownerId: string, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let unsubscribe = () => {}; let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (error?: Error) => { unsubscribe(); if (timer) clearTimeout(timer); signal?.removeEventListener("abort", abort); error ? reject(error) : resolve(); };
    const abort = () => finish(signal?.reason instanceof Error ? signal.reason : new Error("海报操作已取消。"));
    const inspect = () => {
      if (signal?.aborted) { abort(); return; }
      const identity = getIdentitySnapshot();
      if (identity.userId !== ownerId || identity.status === "signed-out") { finish(new Error("登录账户已变化，旧海报已取消。")); return; }
      if (identity.ready && identity.status === "authenticated") finish();
    };
    unsubscribe = subscribeIdentity(inspect); signal?.addEventListener("abort", abort, { once: true });
    timer = setTimeout(() => finish(new Error("账户确认尚未完成，请确认登录后重试。")), 15000); inspect();
  });
}
function awaitPosterOperation<T>(promise: PromiseLike<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason instanceof Error ? signal.reason : new Error("海报操作已取消。"));
    if (signal.aborted) { abort(); return; }
    signal.addEventListener("abort", abort, { once: true });
    Promise.resolve(promise).then(value => { signal.removeEventListener("abort", abort); resolve(value); }, error => { signal.removeEventListener("abort", abort); reject(error); });
  });
}
function posterAccountRun(ownerId: string, revoke: () => void, external?: AbortSignal) {
  const controller = new AbortController(); let version = 0;
  const cancel = () => { controller.abort(new Error("海报操作已取消，账户或行程已经变化。")); revoke(); };
  const unsubscribe = subscribeIdentity(() => { version++; const identity = getIdentitySnapshot(); if (identity.userId !== ownerId || identity.status === "signed-out") cancel(); });
  external?.addEventListener("abort", cancel, { once: true }); if (external?.aborted) cancel();
  const assert = () => { if (controller.signal.aborted) throw controller.signal.reason; const identity = getIdentitySnapshot(); if (identity.userId !== ownerId || identity.status === 'signed-out') throw new Error("账户已变化，海报操作已取消。"); };
  return { signal: controller.signal, version: () => version, assert, check: () => waitForPosterOwner(ownerId, controller.signal), dispose: () => { unsubscribe(); external?.removeEventListener("abort", cancel); } };
}
function publicSourceUrl(value?: string) {
  try { const url = new URL(value || ""); return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null; } catch { return null; }
}
function validDate(value?: string) { return value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null; }
function collectEvidence(items: TripItem[]): PosterEvidence {
  const sources = new Map<string, PosterSource>();
  let sourced = 0, publishedRules = 0, pending = 0;
  for (const item of items) {
    const known = new Map((item.evidence?.sources || []).flatMap(source => {
      const url = publicSourceUrl(source.url);
      return source.id && url ? [[source.id, { title: source.title || new URL(url).hostname, url,
        publishedAt: validDate(source.publishedAt), queriedAt: validDate(source.queriedAt || source.retrievedAt) }] as const] : [];
    }));
    const facts = item.evidence?.facts || [];
    if (!facts.length && ["place", "food"].includes(item.type)) pending++;
    for (const fact of facts) {
      const refs = (fact.sourceIds || []).map(id => known.get(id)).filter((source): source is PosterSource => !!source);
      const published = fact.status === "published_rule" || (fact.status === "sourced" && fact.execution?.basis === "published_rule");
      if ((!published && fact.status !== "sourced") || !refs.length) { pending++; continue; }
      if (published) publishedRules++; else sourced++;
      refs.forEach(source => sources.set(source.url, source));
    }
  }
  const list = [...sources.values()];
  const queried = list.map(source => source.queriedAt).filter((value): value is string => !!value).sort();
  return { sourced, publishedRules, pending, sources: list, latestQueryAt: queried.at(-1) || null };
}
function rounded(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number, color: string) {
  ctx.fillStyle = color; ctx.beginPath(); ctx.roundRect(x, y, width, height, radius); ctx.fill();
}
function lines(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const result: string[] = []; let line = "";
  for (const letter of text) {
    if (letter === "\n" || (line && ctx.measureText(line + letter).width > width)) { result.push(line); line = letter === "\n" ? "" : letter; }
    else line += letter;
  }
  if (line) result.push(line);
  return result.length ? result : [""];
}
async function image(asset: PosterAsset | null, signal: AbortSignal): Promise<HTMLImageElement | null> {
  if (!asset?.src) return null;
  // Imported raster data is local. Other artwork must share the app origin to keep exports readable.
  const url = new URL(asset.src, location.href);
  if (url.origin !== location.origin && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(asset.src)) return null;
  return new Promise((resolve, reject) => {
    const img = new Image(); let timer: ReturnType<typeof setTimeout>;
    const clean = () => { clearTimeout(timer); img.onload = null; img.onerror = null; signal.removeEventListener("abort", abort); };
    const abort = () => { clean(); img.src = ""; reject(signal.reason instanceof Error ? signal.reason : new Error("海报制作已取消。")); };
    if (signal.aborted) { abort(); return; }
    timer = setTimeout(() => { clean(); img.src = ""; resolve(null); }, 8000);
    img.onload = () => { clean(); resolve(img); }; img.onerror = () => { clean(); resolve(null); };
    signal.addEventListener("abort", abort, { once: true }); img.src = url.href;
  });
}
function drawArt(ctx: CanvasRenderingContext2D, asset: PosterAsset, img: HTMLImageElement, x: number, y: number, size: number) {
  ctx.save(); ctx.beginPath(); ctx.roundRect(x, y, size, size, 20); ctx.clip();
  if (asset.sprite) {
    const { columns, rows, index } = asset.sprite, width = img.naturalWidth / columns, height = img.naturalHeight / rows;
    ctx.drawImage(img, (index % columns) * width, Math.floor(index / columns) * height, width, height, x, y, size, size);
  } else {
    const scale = Math.max(size / img.naturalWidth, size / img.naturalHeight);
    ctx.drawImage(img, x + (size - img.naturalWidth * scale) / 2, y + (size - img.naturalHeight * scale) / 2, img.naturalWidth * scale, img.naturalHeight * scale);
  }
  ctx.restore();
}

function base64ToBlob(base64: string, mimeType = "image/png"): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

/**
 * Generates AI travel posters via /api/poster/generate using the saved document
 * and the package's privacy projection (< 8 days in 1 poster, >= 8 days in 2+ grid posters).
 */
export async function renderAiPosterPages(
  trip: Trip,
  options: {
    includeAccommodation: boolean;
    includeExactTimes: boolean;
    ownerId?: string;
    signal?: AbortSignal;
    onProgress?: (message: string) => void;
  },
): Promise<PosterPage[]> {
  if (!trip.revision || !trip.id) throw new Error("先确认并保存行程，再制作分享海报。");
  const ownerId = requirePosterOwner(options.ownerId), pages: PosterPage[] = [];
  const revoke = () => pages.forEach(page => URL.revokeObjectURL(page.url));
  const run = posterAccountRun(ownerId, revoke, options.signal);
  try {
    let version: number;
    do { await run.check(); run.assert(); version = run.version(); await awaitPosterOperation(ensureTravelCatalog(), run.signal); await run.check(); run.assert(); } while (version !== run.version());
    const library = getTravelLibrary();
    const model = buildPosterModel(
      { trip: trip as TripDocument, revision: trip.revision, extras: trip.extras as Parameters<typeof buildPosterModel>[0]["extras"] },
      { library, includeAccommodation: options.includeAccommodation, includeExactTimes: options.includeExactTimes },
    );

    const posterPayload = {
      title: model.title,
      cityName: trip.cityName || "",
      dayCount: model.dayCount,
      demoNotice: model.demoNotice || null,
      days: model.days.map(day => ({
        day: day.day,
        label: day.label,
        stops: day.stops.map((stop, index) => {
          const next = day.stops[index + 1];
          const leg = next
            ? day.connections.find(edge => edge.toId === next.id && (edge.category === "road" || edge.category === "scheduled") && edge.mode !== "unknown")
            : undefined;
          return {
            id: stop.id,
            name: stop.name,
            periodLabel: stop.periodLabel,
            ...(stop.startMinute !== undefined ? { startMinute: stop.startMinute } : {}),
            ...(leg?.label ? { legLabel: leg.label } : {}),
          };
        }),
      })),
    };

    const pageCount = model.dayCount < 8 ? 1 : Math.max(2, Math.ceil(model.days.length / 6));
    const perPage = model.dayCount < 8 ? model.days.length : Math.ceil(model.days.length / pageCount);

    for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
      await run.check(); run.assert();
      options.onProgress?.(pageCount > 1 ? `正在制作第 ${pageIndex + 1}/${pageCount} 张 AI 海报…` : "正在制作 AI 旅行海报…");

      const response = await fetch("/api/poster/generate", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          "x-mango-account": encodeURIComponent(ownerId),
        },
        body: JSON.stringify({ poster: posterPayload, pageIndex }),
        signal: run.signal,
      });

      const data = await response.json().catch(() => null) as {
        error?: string;
        imageBase64?: string;
        mimeType?: string;
        dayStart?: number;
        dayEnd?: number;
        placeTitle?: string;
      } | null;
      if (!response.ok || !data?.imageBase64) {
        throw new Error(data?.error || `AI 海报制作失败（${response.status}）。`);
      }

      await run.check(); run.assert();
      const sliceDays = model.days.slice(pageIndex * perPage, (pageIndex + 1) * perPage);
      const visibleIds = new Set(sliceDays.flatMap(day => day.stops.map(stop => stop.id)));
      const evidence = collectEvidence(trip.items.filter(item => visibleIds.has(item.id)));
      const text = [
        `${data.placeTitle || model.title}${pageCount > 1 ? ` · 第 ${pageIndex + 1}/${pageCount} 张` : ""}`,
        ...(model.demoNotice ? [model.demoNotice] : []),
        ...sliceDays.map(day =>
          `Day ${day.day + 1}：${day.stops.map(stop => stop.name).join(" · ") || "自由漫步"}`,
        ),
      ].join("\n");

      const blob = base64ToBlob(data.imageBase64, data.mimeType || "image/png");
      const name = pageCount > 1
        ? `ManGo-${data.placeTitle || "旅行"}-第${pageIndex + 1}张.png`
        : `ManGo-${data.placeTitle || "旅行"}海报.png`;
      pages.push({
        ownerId,
        name,
        blob,
        url: URL.createObjectURL(blob),
        day: sliceDays[0]?.day ?? pageIndex,
        text,
        evidence,
      });
    }

    await run.check(); run.assert(); requirePosterOwner(ownerId);
    return pages;
  } catch (error) { revoke(); throw error; }
  finally { run.dispose(); }
}

/** Uses the saved document only, with the package's privacy projection. */
export async function renderPosterPages(trip: Trip, options: { includeAccommodation: boolean; includeExactTimes: boolean; ownerId?: string; signal?: AbortSignal }): Promise<PosterPage[]> {
  if (!trip.revision || !trip.id) throw new Error("先确认并保存行程，再制作分享海报。");
  const ownerId = requirePosterOwner(options.ownerId), pages: PosterPage[] = [];
  const revoke = () => pages.forEach(page => URL.revokeObjectURL(page.url));
  const run = posterAccountRun(ownerId, revoke, options.signal);
  try {
    await awaitPosterOperation(document.fonts.ready, run.signal); await run.check(); run.assert();
    // A same-account session check may restart catalogue loading. Wait for a stable confirmed read.
    let version: number;
    do { await run.check(); run.assert(); version = run.version(); await awaitPosterOperation(ensureTravelCatalog(), run.signal); await run.check(); run.assert(); } while (version !== run.version());
    const library = getTravelLibrary();
    const model = buildPosterModel({ trip: trip as TripDocument, revision: trip.revision, extras: trip.extras as Parameters<typeof buildPosterModel>[0]["extras"] }, { library, includeAccommodation: options.includeAccommodation, includeExactTimes: options.includeExactTimes });
    for (const day of model.days) {
      await run.check(); run.assert();
      const chunks = Math.max(1, Math.ceil(day.stops.length / 4));
      for (let chunk = 0; chunk < chunks; chunk++) {
        await run.check(); run.assert();
        const stops = day.stops.slice(chunk * 4, chunk * 4 + 4);
        // The privacy projection determines the allowed IDs first. Do not read
        // whole-trip evidence: it may mention a hidden hotel or private stop.
        const visibleIds = new Set(stops.map(stop => stop.id));
        const evidence = collectEvidence(trip.items.filter(item => visibleIds.has(item.id)));
        const text = [`${model.title} · 第 ${day.day + 1} 天${chunks > 1 ? `（${chunk + 1}/${chunks}）` : ""}`,
          ...(model.demoNotice ? [model.demoNotice] : []),
          ...stops.map(stop => `${stop.periodLabel}${stop.startMinute === undefined ? "" : ` · ${String(Math.floor(stop.startMinute / 60)).padStart(2, "0")}:${String(stop.startMinute % 60).padStart(2, "0")}`} · ${stop.name}`),
          ...(!stops.length ? ["这一天没有可分享的安排。"] : [])].join("\n");
        const estimatedCards = stops.reduce((height, stop) => height + Math.max(118, 69 + Math.ceil(stop.name.length / 20) * 36) + 54, 0);
        const estimatedCredits = stops.reduce((height, stop) => height + (stop.asset?.attribution ? (Math.ceil(JSON.stringify(stop.asset.attribution).length / 100) + 1) * 18 : 0), 0);
        const canvas = document.createElement("canvas"); canvas.width = 1080; canvas.height = Math.max(1600, 560 + estimatedCards + estimatedCredits + (model.demoNotice ? 80 : 0));
        const ctx = canvas.getContext("2d"); if (!ctx) throw new Error("当前浏览器暂不支持海报导出。");
        ctx.fillStyle = "#f7f4eb"; ctx.fillRect(0, 0, canvas.width, canvas.height);
        rounded(ctx, 56, 54, 190, 56, 28, "#ffca51"); ctx.fillStyle = "#302b20"; ctx.font = "600 25px sans-serif"; ctx.fillText("ManGo! 走你", 78, 91);
        ctx.font = "600 44px sans-serif";
        const titleLines = lines(ctx, model.title, 950); titleLines.forEach((line, i) => ctx.fillText(line, 60, 184 + i * 54));
        const dayY = 184 + titleLines.length * 54 + 30;
        ctx.font = "26px sans-serif"; ctx.fillStyle = "#7b766c";
        ctx.fillText(`第 ${day.day + 1} 天${chunks > 1 ? ` · ${chunk + 1}/${chunks}` : ""}   /   ${model.dayCount} 天的旅行`, 60, dayY);
        let y = dayY + 45;
        if (model.demoNotice) {
          ctx.font = "600 25px sans-serif"; ctx.fillStyle = "#5b4828";
          const noticeLines = lines(ctx, model.demoNotice, 950);
          noticeLines.forEach((line, index) => ctx.fillText(line, 60, y + index * 32));
          y += noticeLines.length * 32 + 24;
        }
        const credits: string[] = [];
        for (let i = 0; i < stops.length; i++) {
          await run.check(); run.assert();
          const stop = stops[i], art = await image(stop.asset, run.signal);
          await run.check(); run.assert();
          const textX = art ? 195 : 86, textWidth = art ? 780 : 900;
          ctx.font = "500 30px sans-serif";
          const title = lines(ctx, stop.name, textWidth);
          const cardHeight = Math.max(118, 69 + title.length * 36);
          rounded(ctx, 56, y, 968, cardHeight, 26, "#ffffff");
          if (art && stop.asset) {
            drawArt(ctx, stop.asset, art, 78, y + 18, 94);
            const attribution = stop.asset.attribution;
            // The project's own illustrations need no credit line; licensed photos keep theirs.
            if (attribution && attribution.license !== "project-generated") credits.push([attribution.author, attribution.license, attribution.sourceUrl].filter(Boolean).join(" · "));
          }
          ctx.fillStyle = "#302b20"; title.forEach((line, j) => ctx.fillText(line, textX, y + 48 + j * 36));
          ctx.font = "22px sans-serif"; ctx.fillStyle = "#8c8371";
          const clock = stop.startMinute === undefined ? "" : ` · ${String(Math.floor(stop.startMinute / 60)).padStart(2, "0")}:${String(stop.startMinute % 60).padStart(2, "0")}`;
          ctx.fillText(`${stop.periodLabel}${clock}`, textX, y + cardHeight - 21);
          y += cardHeight;
          const next = stops[i + 1];
          if (next) {
            // As on the canvas, a leg is labelled above the stop it leads to; legs to or from a meal note carry no label.
            const leg = day.connections.find(edge => edge.toId === next.id && (edge.category === "road" || edge.category === "scheduled") && edge.mode !== "unknown");
            ctx.strokeStyle = "#b9ad93"; ctx.setLineDash([6, 8]); ctx.beginPath(); ctx.moveTo(104, y + 4); ctx.lineTo(104, y + 44); ctx.stroke(); ctx.setLineDash([]);
            if (leg) { ctx.font = "20px sans-serif"; ctx.fillStyle = "#8c8371"; ctx.fillText(leg.label, 130, y + 30); }
          }
          y += 54;
        }
        if (!stops.length) { ctx.font = "30px sans-serif"; ctx.fillStyle = "#8c8371"; ctx.fillText("留一段空白，慢慢走。", 70, 420); }
        // Artwork attribution stays on the exported page, wrapping full source URLs.
        ctx.font = "14px sans-serif"; ctx.fillStyle = "#8c8371";
        let creditY = Math.max(y + 12, canvas.height - estimatedCredits - 70);
        for (const credit of [...new Set(credits)]) for (const line of lines(ctx, credit, 950)) { ctx.fillText(line, 60, creditY); creditY += 18; }
        const blob = await awaitPosterOperation(new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("海报导出失败，请重试。")), "image/png")), run.signal);
        await run.check(); run.assert();
        pages.push({ ownerId, name: `ManGo-第${day.day + 1}天${chunks > 1 ? `-${chunk + 1}` : ""}.png`, blob, url: URL.createObjectURL(blob), day: day.day, text, evidence });
      }
    }
    await run.check(); run.assert(); requirePosterOwner(ownerId); return pages;
  } catch (error) { revoke(); throw error; }
  finally { run.dispose(); }
}
