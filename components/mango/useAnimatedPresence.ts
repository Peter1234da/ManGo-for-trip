"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motionMs, motionToken, reducedMotion, resumeAnimations, reverseAnimations } from "./motion";

/** Retain closing content until its entrance has played backwards. Reopening
 * resumes from the current frame instead of jumping to a fresh starting pose. */
export function useAnimatedPresence<T, E extends HTMLElement = HTMLDivElement>(value: T | null, direction: "right" | "up" = "up", onExit?: () => void) {
  const [presented, setPresented] = useState(value);
  const element = useRef<E>(null), entrance = useRef<Animation | null>(null);
  const afterExit = useRef(onExit);
  const open = value !== null;
  const hasContent = presented !== null;
  if (open && presented !== value) setPresented(value);
  useLayoutEffect(() => { afterExit.current = onExit; });
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) { entrance.current?.cancel(); entrance.current = null; return; }
    let active = true;
    if (open) {
      if (entrance.current) {
        resumeAnimations([entrance.current]);
      } else {
        entrance.current = node.animate([
          { opacity: 0, transform: reducedMotion() ? "none" : direction === "right" ? "translateX(100%)" : "translateY(16px)" },
          { opacity: 1, transform: "none" },
        ], { duration: motionMs("dur-base", 300), easing: motionToken("ease-out", "ease-out"), fill: "both" });
      }
    } else if (entrance.current) {
      void reverseAnimations([entrance.current]).then(() => {
        if (!active) return;
        // Keep the invisible final frame until React has removed the element.
        setPresented(null);
        afterExit.current?.();
      });
    }
    return () => { active = false; };
  }, [open, direction, hasContent]);
  useEffect(() => () => { entrance.current?.cancel(); }, []);
  return { value: presented, ref: element, closing: !open };
}
