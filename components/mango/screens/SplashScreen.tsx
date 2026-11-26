"use client";

import { useEffect, useState, type AnimationEvent } from "react";
import { reducedMotion } from "@/components/mango/motion";

/** How long the wordmark stands once it has arrived, so it reads as an opening and not a flicker. */
const HOLD_MS = 1100;
/** Never wait on the artwork longer than this; the white sheet alone still makes a splash. */
const ART_WAIT_MS = 1500;
/** In case the fade never reports its end, as in a tab that was hidden. Longer than mg-splash-fade in mango.css. */
const LEAVE_LIMIT_MS = 900;
/** After the splash has gone, how long the page beneath still needs to finish coming up (see --rise-from in mango.css). */
const RISE_LEFT_MS = 1100;

type Phase = "wait" | "show" | "leave" | "gone";

/**
 * The opening screen on a full page load: the coloured ManGo! wordmark alone, centred on white.
 * When the session has settled the whole sheet fades away, and the page beneath rises into view as it goes.
 *
 * <html data-mg-splash> is server-rendered, so from the first paint the page beneath holds its entrance back: "hold"
 * until the splash starts to leave, "leaving" until that entrance is over, then removed.
 */
export function SplashScreen({ settled }: { settled: boolean }) {
  const [phase, setPhase] = useState<Phase>("wait"), [held, setHeld] = useState(false);

  useEffect(() => {
    let live = true, holdTimer = 0, artTimer = 0;
    const image = new Image();
    image.src = "/login/wordmark.webp";
    void Promise.race([image.decode().catch(() => {}), new Promise(done => { artTimer = window.setTimeout(done, ART_WAIT_MS); })]).then(() => {
      if (!live) return;
      window.clearTimeout(artTimer);
      setPhase(now => now === "wait" ? "show" : now);
      holdTimer = window.setTimeout(() => setHeld(true), HOLD_MS);
    });
    return () => { live = false; window.clearTimeout(holdTimer); window.clearTimeout(artTimer); };
  }, []);

  useEffect(() => {
    if (!held || !settled || phase !== "show") return;
    document.documentElement.dataset.mgSplash = "leaving";
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the splash starts leaving once, when the session has settled.
    setPhase("leave");
  }, [held, settled, phase]);

  useEffect(() => {
    if (phase !== "leave") return;
    const timer = window.setTimeout(() => setPhase("gone"), LEAVE_LIMIT_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  useEffect(() => {
    if (phase !== "gone") return;
    const timer = window.setTimeout(() => { delete document.documentElement.dataset.mgSplash; }, reducedMotion() ? 0 : RISE_LEFT_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  if (phase === "gone") return null;
  const onLeft = (event: AnimationEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget && event.animationName === "mg-splash-fade") setPhase("gone");
  };
  return (
    <div className="mg-splash" data-phase={phase} aria-hidden="true" onAnimationEnd={onLeft}>
      <img className="mg-splash__word" src="/login/wordmark.webp" width={240} height={79} alt="" draggable={false} />
    </div>
  );
}
