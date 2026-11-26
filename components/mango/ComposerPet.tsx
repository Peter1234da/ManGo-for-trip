"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { MangoBot, type MangoBotHandle, type MangoGear } from "./MangoBot";
import { useTravel } from "./travel/TravelProvider";

/*
 * 团团 standing on the chat composer. While the reply is worked on he thinks (chin in hand, eyes up, three dots over his
 * head); when it arrives he is pleased, when it fails he is startled. Reading back up the conversation, he ducks
 * behind the composer so he never sits over the messages being read. While you type he leans in and nods along
 * (listening); while the reply is being revealed he talks it out (talking). He can be tapped like everywhere else.
 */
export function ComposerPet({ bar, gear }: { bar: RefObject<HTMLDivElement | null>; input?: RefObject<HTMLTextAreaElement | null>; gear?: MangoGear }) {
  const { state } = useTravel();
  const seat = useRef<HTMLDivElement>(null), bot = useRef<MangoBotHandle>(null);
  const thinking = state.busy && !state.replyReveal;
  const [focused, setFocused] = useState(false);
  const listening = !state.busy && focused && !!state.composerDraft?.trim();

  // Whether the composer's input has focus, so he only listens while someone is actually typing to him.
  useEffect(() => {
    const node = bar.current;
    if (!node) return;
    const sync = () => setFocused(node.contains(document.activeElement));
    node.addEventListener("focusin", sync);
    node.addEventListener("focusout", sync);
    sync();
    return () => { node.removeEventListener("focusin", sync); node.removeEventListener("focusout", sync); };
  }, [bar]);

  useEffect(() => {
    const thread = seat.current?.closest(".mg-screen")?.querySelector<HTMLElement>(".mg-thread");
    if (!thread) return;
    let frame = 0;
    const check = () => {
      frame = 0;
      const below = thread.scrollHeight - thread.scrollTop - thread.clientHeight;
      seat.current?.classList.toggle("is-tucked", below > 96);
    };
    const later = () => { if (!frame) frame = requestAnimationFrame(check); };
    thread.addEventListener("scroll", later, { passive: true });
    const grow = new ResizeObserver(later);
    grow.observe(thread);
    check();
    return () => { thread.removeEventListener("scroll", later); grow.disconnect(); cancelAnimationFrame(frame); };
  }, [bar]);

  // When the work ends: pleased if it answered, startled if it failed.
  const wasBusy = useRef(state.busy);
  useEffect(() => {
    const before = wasBusy.current;
    wasBusy.current = state.busy;
    if (state.busy || !before) return;
    const asked = state.messages.findLast(message => message.role === "user")?.status;
    if (asked === "failed") bot.current?.set("surprised");
    else if (asked !== "cancelled") bot.current?.set("happy");
  }, [state.busy, state.messages]);

  return (
    <div ref={seat} className="mg-composer-pet" aria-hidden="true">
      <MangoBot ref={bot} gear={gear} state={thinking ? "thinking" : state.replyReveal ? "talking" : listening ? "listening" : "idle"} size="100%" />
    </div>
  );
}
