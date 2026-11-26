"use client";

import { useRef, useState } from "react";
import { Icon } from "./Icon";
import { CHAT_MENU } from "./menus";
import { PopoverMenu, type MenuItem } from "./PopoverMenu";

/** Glass ⋯ button in a top bar; its menu grows out of it (screens/ChatEdit.dc.html). */
export function MoreMenuButton({ items = CHAT_MENU }: { items?: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="mg-icon-btn mg-press"
        aria-label="更多"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon name="more" />
      </button>
      <PopoverMenu anchor={button} open={open} onOpenChange={setOpen} items={items} label="更多" width={184} />
    </>
  );
}
