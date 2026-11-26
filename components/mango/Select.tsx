"use client";

import { useRef, useState } from "react";
import { Icon } from "./Icon";
import { PopoverMenu } from "./PopoverMenu";

type SelectProps<T extends string | number> = {
  /** Accessible name; the button shows only the current choice. */
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange(value: T): void;
};

/** A choice from a short list, opened the way the composer's + menu is: the menu grows out of the button and
 *  springs back into it, the current choice ticked. Replaces the native <select> in settings. */
export function Select<T extends string | number>({ label, value, options, onChange }: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const current = options.find(option => option.value === value);
  return (
    <>
      <button ref={button} type="button" className="mg-select mg-press" aria-label={`${label}：${current?.label ?? ""}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{current?.label}</span>
        <Icon name="chevron" size={14} className="mg-select__chev" />
      </button>
      <PopoverMenu anchor={button} open={open} onOpenChange={setOpen} label={label} width={148}
        items={options.map(option => ({ label: option.label, selected: option.value === value, onSelect: () => onChange(option.value) }))} />
    </>
  );
}
