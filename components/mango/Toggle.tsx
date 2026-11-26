"use client";

import { useState, type CSSProperties } from "react";

type ToggleProps = {
  /** Accessible name; the switch has no visible text of its own. */
  label: string;
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean) => void;
  style?: CSSProperties;
};

/** Switch (mango-ui.js `toggle()`): mango track when on, the knob springs across. */
export function Toggle({ label, checked, defaultChecked = false, onChange, style }: ToggleProps) {
  const [own, setOwn] = useState(defaultChecked);
  const on = checked ?? own;
  return (
    <button
      type="button"
      className="mg-toggle"
      role="switch"
      aria-checked={on}
      aria-label={label}
      style={style}
      onClick={() => {
        setOwn(!on);
        onChange?.(!on);
      }}
    />
  );
}
