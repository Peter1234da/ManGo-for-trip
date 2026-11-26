"use client";

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import { motionMs, motionToken, reducedMotion } from "./motion";
import { NavLink } from "./NavLink";

type MessageBubbleProps = {
  from: "bot" | "user";
  children?: ReactNode;
  /** Three-dot "thinking" bubble; when it turns false the same bubble grows into the reply. */
  typing?: boolean;
  /** Play the entrance (grows from the bottom corner on its side). Off for history. */
  enter?: boolean;
  style?: CSSProperties;
};

/** Assistant or user bubble (components/MessageBubble/README.md). */
export function MessageBubble({ from, children, typing = false, enter = false, style }: MessageBubbleProps) {
  const el = useRef<HTMLDivElement>(null);
  const size = useRef<{ w: number; h: number } | null>(null);
  const wasTyping = useRef(typing);

  // Typing → reply: animate from the dots bubble's size to the reply's, in place.
  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return;
    if (wasTyping.current && !typing && size.current) {
      const from = size.current, to = { w: node.offsetWidth, h: node.offsetHeight };
      if (!reducedMotion()) {
        node.animate([{ width: `${from.w}px`, height: `${from.h}px` }, { width: `${to.w}px`, height: `${to.h}px` }],
          { duration: motionMs("dur-base", 300), easing: motionToken("ease-sheet", "ease-out") });
      }
      node.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: motionMs("dur-base", 300), easing: motionToken("ease-out", "ease-out") });
    }
    wasTyping.current = typing;
    size.current = typing ? { w: node.offsetWidth, h: node.offsetHeight } : null;
  }, [typing]);

  const cls = ["mg-bubble", `mg-bubble--${from}`, enter && "mg-enter"].filter(Boolean).join(" ");
  return (
    <div ref={el} className={cls} style={style} aria-label={typing ? "ManGo 正在思考" : undefined} aria-busy={typing || undefined}>
      {typing ? <span className="mg-typing"><i /><i /><i /></span> : children}
    </div>
  );
}

type NoticeProps = {
  /** A past fact, naming the object in quotes: 已创建行程“大理 2 天”. */
  children: ReactNode;
  icon?: IconName;
  href?: string;
  enter?: boolean;
  style?: CSSProperties;
};

/** System notice in the thread: caption text with a small icon, centred. */
export function Notice({ children, icon = "clock", href, enter = false, style }: NoticeProps) {
  const cls = enter ? "mg-notice mg-enter-fade" : "mg-notice";
  const body = <><Icon name={icon} /><span>{children}</span></>;
  return href
    ? <NavLink href={href} className={cls} style={style}>{body}</NavLink>
    : <div className={cls} style={style}>{body}</div>;
}
