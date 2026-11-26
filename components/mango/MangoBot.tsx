"use client";

import { useCallback, useEffect, useId, useImperativeHandle, useRef, useState, type CSSProperties, type Ref } from "react";
import { reducedMotion } from "./motion";

/*
 * 团团, the product's mascot (2026-11-10): a simple flat figure, a slightly tilted mango-yellow block with two oval eyes,
 * a small smile, two arms and two short legs. Everything is one inline SVG, so he is crisp at any size and needs no
 * image to load. The parts are separate groups so CSS (.mg-tt in mango.css) can blink the eyes, wave the arms and
 * hop or sway the body for each state.
 *
 * 2026-11-15: more of a life of his own.
 *  - Idle, he now and then does a little something by himself (data-fidget): looks around, stretches, marks time on
 *    his feet, gives a small bounce.
 *  - Left alone for a while he dozes off (sleepy, with floating z's) and wakes with a stretch when anyone moves.
 *  - Tap him and he squishes and giggles (poke); keep tapping and he gives you a flat look with a sweat drop (meh).
 *  - New states for callers: wave (hello), cheer (both arms up and a hop), listening (leans in and nods while you type).
 */

export type MangoState =
  | "idle" | "thinking" | "listening" | "sleepy" | "talking"
  | "happy" | "surprised" | "arrived" | "wave" | "cheer" | "poke" | "meh";

export type MangoBotHandle = {
  /** Enter a state now, even if it is the one already showing; replays a one-shot from its start. */
  set(state: MangoState): void;
};

type MangoBotProps = {
  state?: MangoState;
  /** No blinking, breathing, waving or looking around: for avatars and lists. */
  static?: boolean;
  /** Kept for older callers; the figure is flat already. */
  flat?: boolean;
  /** Wave hello once when he first appears (after the splash, if one is showing). */
  greet?: boolean;
  /** Dress him for one of the home page's two modes; leave it out everywhere else. */
  gear?: MangoGear;
  /** CSS width; height follows the 5:6 box. */
  size?: number | string;
  className?: string;
  style?: CSSProperties & { [custom: `--${string}`]: string | number };
  /** Fires on every state change, including the return to idle after a one-shot. */
  onStateChange?: (state: MangoState) => void;
  ref?: Ref<MangoBotHandle>;
};

/** One-shot states and how long each holds before settling back to the state the caller asked for. */
const ONE_SHOTS: Partial<Record<MangoState, number>> = {
  surprised: 1400, happy: 1800, arrived: 2600, wave: 1700, cheer: 1900, poke: 900, meh: 2200,
};
/** How far the eyes slide toward the pointer, in the figure's units (the box is 100 × 120). */
const LOOK_REACH = 2.4;

/** Little things he does by himself while idle, and how long each takes (matches the CSS animations). */
type Fidget = "look" | "stretch" | "march" | "bob" | "hum";
const FIDGETS: Record<Fidget, number> = { look: 2600, stretch: 2200, march: 1500, bob: 1000, hum: 2400 };
/** Quiet time between fidgets, in ms: somewhere in [min, min + spread]. */
const FIDGET_GAP = { min: 6000, spread: 7000 };
/** Nobody has touched the page for this long: he dozes off. */
const DOZE_AFTER = 45000;
/** This many taps inside the window and he has had enough. */
const POKES_TO_MEH = 5, POKE_WINDOW = 2500;

export type MangoGear = "explore" | "stay";

/**
 * Two outfits for the home page's two modes. 探索旅行: a backpack (behind him, straps in front) and a suitcase on the
 * ground at his left. Staycation: a towel wrapped round his head and a steaming cup on the ground. Things on the ground
 * stay outside his body so they do not bob or wave with him; only the outfit named by data-gear is shown.
 */
function Gear({ part }: { part: "ground" | "back" | "front" | "head" }) {
  if (part === "ground") return <>
    <g className="mg-tt__gear mg-tt__gear--explore mg-tt__gear--case">
      <path className="mg-tt__case-handle" d="M-2 80 V68 H8 V80" />
      <rect className="mg-tt__case" x="-9" y="79" width="24" height="25" rx="5" />
      <path className="mg-tt__case-line" d="M-2 84 V99 M8 84 V99" />
      <circle className="mg-tt__wheel" cx="-4" cy="105.5" r="2" /><circle className="mg-tt__wheel" cx="10" cy="105.5" r="2" />
    </g>
    <g className="mg-tt__gear mg-tt__gear--stay mg-tt__gear--cup">
      <rect className="mg-tt__cup" x="-1" y="91" width="13" height="14" rx="3.5" />
      <path className="mg-tt__cup-handle" d="M12 94 Q17.5 97.5 12 101" />
      <rect className="mg-tt__cup-band" x="0.5" y="94" width="10" height="3" rx="1.5" />
      <g className="mg-tt__steam"><path d="M3 87 Q1 84 3 81" /><path d="M8 87 Q6 84 8 81" /></g>
    </g>
  </>;
  if (part === "back") return <g className="mg-tt__gear mg-tt__gear--explore mg-tt__gear--pack">
    <rect className="mg-tt__pack" x="66" y="34" width="22" height="44" rx="8" />
    <rect className="mg-tt__pack-pocket" x="69" y="52" width="16" height="14" rx="4" />
    <path className="mg-tt__pack-loop" d="M72 34 Q77 27 82 34" />
  </g>;
  if (part === "front") return <g className="mg-tt__gear mg-tt__gear--explore">
    <path className="mg-tt__straps" d="M24 30 V80 M72 30 V80" transform="rotate(-4 48 56)" />
  </g>;
  return <g className="mg-tt__gear mg-tt__gear--stay mg-tt__gear--towel">
    <g transform="rotate(-4 48 56)">
      <path className="mg-tt__towel" d="M14 34 Q14 14 48 12 Q82 14 82 34 Q66 28 48 29 Q30 28 14 34 Z" />
      <path className="mg-tt__towel-fold" d="M22 26 Q48 20 74 26" />
      <ellipse className="mg-tt__towel" cx="70" cy="13" rx="9" ry="6.5" />
    </g>
  </g>;
}

function Figure({ gear }: { gear: boolean }) {
  // Each figure clips its own tongue, so the id has to be unique on a page with several of him.
  const mouthClip = `mg-tt-mouth-${useId().replace(/:/g, "")}`;
  return (
    <svg className="mg-tt__svg" viewBox="0 0 100 120" aria-hidden="true" focusable="false">
      <ellipse className="mg-tt__ground" cx="47" cy="106.5" rx="22" ry="3" />
      {gear && <Gear part="ground" />}
      <g className="mg-tt__body">
        {gear && <Gear part="back" />}
        <g className="mg-tt__legs">
          <rect x="30" y="84" width="9" height="22" rx="4.5" />
          <rect x="55" y="84" width="9" height="22" rx="4.5" />
        </g>
        <path className="mg-tt__arm mg-tt__arm--left" d="M20 62 L9 72" />
        <path className="mg-tt__arm mg-tt__arm--right" d="M77 58 L89 47" />
        <rect className="mg-tt__block" x="16" y="22" width="64" height="68" rx="16" transform="rotate(-4 48 56)" />
        {gear && <Gear part="front" />}
        <g className="mg-tt__face">
          <g className="mg-tt__blush"><ellipse cx="30" cy="57" rx="4.6" ry="2.6" /><ellipse cx="65" cy="54.5" rx="4.6" ry="2.6" /></g>
          <g className="mg-tt__look">
            <g className="mg-tt__eyes">
              <ellipse cx="38" cy="48" rx="4.2" ry="6.2" />
              <ellipse cx="57" cy="46.5" rx="4.2" ry="6.2" />
            </g>
            <g className="mg-tt__joy"><path d="M33.5 49 Q38 43 42.5 49" /><path d="M52.5 47.5 Q57 41.5 61.5 47.5" /></g>
            {/* Poked: squeezed shut, > < */}
            <g className="mg-tt__squint"><path d="M34 44.5 L41 48 L34 51.5" /><path d="M61 43 L54 46.5 L61 50" /></g>
            {/* Asleep, or eyes shut mid-stretch: two downward arcs. */}
            <g className="mg-tt__shut"><path d="M33.5 47 Q38 51.5 42.5 47" /><path d="M52.5 45.5 Q57 50 61.5 45.5" /></g>
            {/* Had enough: flat half-lidded eyes. */}
            <g className="mg-tt__meh"><path d="M33.5 48.5 H42.5" /><path d="M52.5 47 H61.5" /><circle cx="38" cy="50.5" r="1.8" /><circle cx="57" cy="49" r="1.8" /></g>
            {/* Mouths (2026-11-15): drawn on the same slight tilt as the eyes; only one shows at a time and they swap
                with a small pop rather than a hard cut. */}
            <g className="mg-tt__mouth mg-tt__mouth--smile">
              <path d="M41.3 60.6 Q47.6 66.4 53.8 59.8" />
              <path className="mg-tt__dimple" d="M40.2 59.4 Q40.9 60.1 41.6 60.9 M53.4 60.3 Q54.1 59.4 54.9 58.7" />
            </g>
            <path className="mg-tt__mouth mg-tt__mouth--flat" d="M42.8 62 Q45.2 62.9 47.6 61.9 Q50 61 52.4 61.6" />
            <ellipse className="mg-tt__mouth mg-tt__mouth--open" cx="47.6" cy="62.2" rx="3.1" ry="3.7" />
            <g className="mg-tt__mouth mg-tt__mouth--laugh">
              <clipPath id={mouthClip}><path d="M40.6 59.3 Q47.6 58.4 54.6 58.6 Q54 68.2 47.7 68.4 Q41.3 68.6 40.6 59.3 Z" /></clipPath>
              <path className="mg-tt__laugh-shape" d="M40.6 59.3 Q47.6 58.4 54.6 58.6 Q54 68.2 47.7 68.4 Q41.3 68.6 40.6 59.3 Z" />
              <ellipse className="mg-tt__tongue" clipPath={`url(#${mouthClip})`} cx="48.4" cy="67.6" rx="4.2" ry="3" />
            </g>
          </g>
        </g>
        {gear && <Gear part="head" />}
        <path className="mg-tt__sweat" d="M73 28 Q76.5 33.5 75.5 36 A2.9 2.9 0 0 1 70.4 34.6 Q70.6 31.5 73 28 Z" />
        {/* Thinking: the right hand comes round in front of him, up to his chin. */}
        <g className="mg-tt__chin"><path d="M80 73 Q73 76 67 72" /><circle cx="63.5" cy="69.5" r="5" /></g>
      </g>
      <g className="mg-tt__dots"><circle cx="72" cy="12" r="2.6" /><circle cx="80" cy="8" r="2.6" /><circle cx="88" cy="12" r="2.6" /></g>
      <g className="mg-tt__zzz"><path d="M70 16 h5 l-5 6 h5" /><path d="M79 8 h6.5 l-6.5 8 h6.5" /></g>
    </svg>
  );
}

export function MangoBot({ state = "idle", static: still = false, greet = false, gear, size = 168, className, style, onStateChange, ref }: MangoBotProps) {
  const root = useRef<HTMLSpanElement>(null), settle = useRef<number | undefined>(undefined);
  const [current, setCurrent] = useState<MangoState>(state);
  const [fidget, setFidget] = useState<Fidget | null>(null);
  /** The ongoing state the caller asked for; one-shots settle back to it. */
  const base = useRef<MangoState>(ONE_SHOTS[state] ? "idle" : state);
  const notify = useRef(onStateChange);
  useEffect(() => { notify.current = onStateChange; });

  const show = useCallback((next: MangoState) => { setCurrent(next); notify.current?.(next); }, []);
  const enter = useCallback((next: MangoState) => {
    window.clearTimeout(settle.current);
    setFidget(null);
    // The same one-shot asked for again starts over: restart its animations.
    root.current?.querySelectorAll("svg *").forEach(node => node.getAnimations().forEach(animation => { animation.currentTime = 0; }));
    show(next);
    const hold = ONE_SHOTS[next];
    if (hold) settle.current = window.setTimeout(() => show(base.current), hold);
  }, [show]);

  useImperativeHandle(ref, () => ({ set: enter }), [enter]);
  useEffect(() => {
    if (!ONE_SHOTS[state]) base.current = state;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the prop is an external request to enter a state, which then runs its own timer.
    enter(state);
  }, [state, enter]);
  useEffect(() => () => window.clearTimeout(settle.current), []);

  // Look toward the pointer.
  useEffect(() => {
    if (still) return;
    let frame = 0;
    const track = (event: PointerEvent) => {
      if (frame || reducedMotion()) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const node = root.current, box = node?.getBoundingClientRect();
        if (!node || !box?.width) return;
        const dx = event.clientX - (box.left + box.width / 2), dy = event.clientY - (box.top + box.height * .45);
        const reach = Math.hypot(dx, dy) || 1, pull = Math.min(1, reach / 260) * LOOK_REACH;
        node.style.setProperty("--look-x", `${(dx / reach * pull).toFixed(2)}px`);
        node.style.setProperty("--look-y", `${(dy / reach * pull).toFixed(2)}px`);
      });
    };
    window.addEventListener("pointermove", track, { passive: true });
    return () => { window.removeEventListener("pointermove", track); cancelAnimationFrame(frame); };
  }, [still]);

  // Idle fidgets: every so often, one small thing, never the same twice running.
  useEffect(() => {
    if (still || current !== "idle") return;
    let timer = 0, last: Fidget | null = null;
    const next = () => {
      timer = window.setTimeout(() => {
        if (document.hidden || reducedMotion()) { next(); return; }
        const choices = (Object.keys(FIDGETS) as Fidget[]).filter(name => name !== last);
        const pick = choices[Math.floor(Math.random() * choices.length)];
        last = pick;
        setFidget(pick);
        timer = window.setTimeout(() => { setFidget(null); next(); }, FIDGETS[pick]);
      }, FIDGET_GAP.min + Math.random() * FIDGET_GAP.spread);
    };
    next();
    return () => { window.clearTimeout(timer); setFidget(null); };
  }, [still, current]);

  // Dozing off when nobody is around, and waking with a stretch.
  const currentRef = useRef(current);
  useEffect(() => { currentRef.current = current; });
  useEffect(() => {
    if (still) return;
    let timer = 0;
    const doze = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { if (currentRef.current === "idle" && !reducedMotion()) show("sleepy"); }, DOZE_AFTER);
    };
    const stir = () => {
      if (currentRef.current === "sleepy") {
        show(base.current);
        setFidget("stretch");
        window.setTimeout(() => setFidget(null), FIDGETS.stretch);
      }
      doze();
    };
    const events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"] as const;
    events.forEach(name => window.addEventListener(name, stir, { passive: true, capture: true }));
    doze();
    return () => { window.clearTimeout(timer); events.forEach(name => window.removeEventListener(name, stir, { capture: true })); };
  }, [still, show]);

  // Wave hello once, after the splash has let go of the screen.
  useEffect(() => {
    if (!greet || still) return;
    let timer = 0;
    const wait = () => {
      const splash = document.documentElement.dataset.mgSplash;
      timer = window.setTimeout(splash ? wait : () => enter("wave"), splash ? 250 : 700);
    };
    wait();
    return () => window.clearTimeout(timer);
  }, [greet, still, enter]);

  // Tap him: a squish and a giggle. Too many taps in a row: a flat look.
  const pokes = useRef<number[]>([]);
  const poke = useCallback(() => {
    if (still) return;
    const now = Date.now();
    pokes.current = [...pokes.current.filter(at => now - at < POKE_WINDOW), now];
    if (pokes.current.length >= POKES_TO_MEH) { pokes.current = []; enter("meh"); }
    else enter("poke");
  }, [still, enter]);

  return (
    <span ref={root} className={className ? `mg-tt ${className}` : "mg-tt"} data-state={current} data-fidget={fidget ?? undefined} data-static={still ? "" : undefined} data-gear={gear} onPointerDown={still ? undefined : poke} style={{ width: size, ...style }}>
      <Figure gear={!!gear} />
    </span>
  );
}
