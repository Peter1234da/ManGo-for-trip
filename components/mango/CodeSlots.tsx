"use client";

import { useEffect, useState, type ClipboardEvent, type CSSProperties, type KeyboardEvent, type MouseEvent, type Ref } from "react";
import { Icon } from "./Icon";

export type CodeStatus = "idle" | "error" | "success";

type CodeSlotsProps = {
  length?: number;
  /** The digits entered; set it to "" to clear the slots. */
  value: string;
  /** Every edit, as the digits in order; complete once it reaches `length`. */
  onChange(code: string): void;
  /** error drains the slots last to first in red, then calls onDrained; success merges them into one tick. */
  status?: CodeStatus;
  onDrained?(): void;
  /** Ignores input for now without losing focus, such as while the code is being checked. */
  busy?: boolean;
  label?: string;
  inputRef?: Ref<HTMLInputElement>;
};

const CASCADE_MS = 20, DRAIN_MS = 300;
const slotsOf = (code: string, length: number) => Array.from({ length }, (_, i) => code[i] ?? "");

/** One-time code input, after React Bits' Code Slots: each digit's fill springs up in its slot and the digit rises into
 *  it, the caret glides between slots, pasted or SMS-filled codes land in a cascade. Keeps its digits a beat after they
 *  are cleared, so they can animate out. */
export function CodeSlots({ length = 6, value, onChange, status = "idle", onDrained, busy = false, label = "验证码", inputRef }: CodeSlotsProps) {
  const [slots, setSlots] = useState(() => slotsOf(value, length));
  const [active, setActive] = useState(() => Math.min(value.length, length - 1));
  const [landFrom, setLandFrom] = useState(0), [focused, setFocused] = useState(false);
  // A change from outside, such as clearing after a failed check or a resend, replaces what is in the slots.
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value !== slots.join("")) { setSlots(slotsOf(value, length)); setActive(Math.min(value.length, length - 1)); setLandFrom(0); }
  }
  const locked = busy || status !== "idle";

  const commit = (next: string[]) => { setSlots(next); const code = next.join(""); setSeen(code); onChange(code); };
  const insert = (raw: string, from = active) => {
    const digits = raw.replace(/\D/g, "");
    if (!digits || locked) return;
    const next = [...slots];
    let i = from;
    for (const digit of digits) { if (i >= length) break; next[i] = digit; i += 1; }
    setLandFrom(from);
    setActive(Math.min(i, length - 1));
    commit(next);
  };
  const clear = (i: number) => { const next = [...slots]; next[i] = ""; commit(next); };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (locked || event.metaKey || event.ctrlKey || event.altKey) return;
    // 数字只从输入框的 onChange 收：iPhone Safari 在 keydown 里 preventDefault 拦不住随后的输入，两边都收就会一次点出两位。
    if (event.key === "Backspace") {
      event.preventDefault();
      if (slots[active]) clear(active);
      else if (active > 0) { setActive(active - 1); clear(active - 1); }
    }
    else if (event.key === "ArrowLeft") { event.preventDefault(); setActive(Math.max(active - 1, 0)); }
    else if (event.key === "ArrowRight") { event.preventDefault(); setActive(Math.min(active + 1, length - 1)); }
  };
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => { event.preventDefault(); insert(event.clipboardData.getData("text"), 0); };
  // A tap lands on the slot under it, but never past the first empty one.
  const onMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    if (locked) return;
    const box = event.currentTarget.getBoundingClientRect();
    const firstEmpty = slots.indexOf("");
    setActive(Math.min(Math.floor(((event.clientX - box.left) / box.width) * length), firstEmpty < 0 ? length - 1 : firstEmpty));
  };

  useEffect(() => {
    if (status !== "error") return;
    const timer = window.setTimeout(() => onDrained?.(), (length - 1) * CASCADE_MS + DRAIN_MS);
    return () => window.clearTimeout(timer);
  }, [status, length, onDrained]);

  const showCaret = focused && status === "idle" && !slots[active];
  return (
    <div className="mg-code" data-status={status} style={{ "--length": length } as CSSProperties} onMouseDown={onMouseDown}>
      {/* The real field is invisible and always empty: it brings up the keyboard and receives SMS autofill, a whole code at once. */}
      <input ref={inputRef} className="mg-code__input" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" aria-label={label} aria-invalid={status === "error" || undefined}
        readOnly={locked} value="" onKeyDown={onKeyDown} onPaste={onPaste} onChange={event => { const digits = event.target.value.replace(/\D/g, ""); insert(digits, digits.length > 1 ? 0 : active); }}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
      {slots.map((digit, i) => <Slot key={i} index={i} digit={digit} last={length - 1} active={focused && i === active} delay={Math.max(0, i - landFrom) * CASCADE_MS} />)}
      <span className="mg-code__wash" aria-hidden="true"><span className="mg-code__check"><Icon name="check" size={24} strokeWidth={2.2} /></span></span>
      <span className="mg-code__caret" aria-hidden="true" data-show={showCaret || undefined} style={{ "--at": active } as CSSProperties}><i key={active} /></span>
      <span className="mg-code__sr" aria-live="polite">{status === "success" ? "验证码正确" : `已输入 ${slots.filter(Boolean).length} 位，共 ${length} 位`}</span>
    </div>
  );
}

function Slot({ index, digit, last, active, delay }: { index: number; digit: string; last: number; active: boolean; delay: number }) {
  // Holds the last digit after it is cleared, so the slot has something to animate away.
  const [shown, setShown] = useState(digit);
  if (digit && digit !== shown) setShown(digit);
  return (
    <span className="mg-code__slot" data-filled={digit ? "" : undefined} data-active={active || undefined} aria-hidden="true"
      style={{ "--i": index, "--from-end": last - index, "--land": `${delay}ms` } as CSSProperties}>
      <span className="mg-code__fill" />
      <span className="mg-code__digit">{shown}</span>
    </span>
  );
}
