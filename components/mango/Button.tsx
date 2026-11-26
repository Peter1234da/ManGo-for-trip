import type { CSSProperties, MouseEventHandler, ReactNode } from "react";
import { NavLink, type NavDirection } from "./NavLink";

type ButtonProps = {
  /** A 2–6 character verb phrase: 打开行程画布, 应用, 复制链接. */
  children: ReactNode;
  /** primary: mango, at most one per screen; soft: warm emphasis for the user's own actions; plain: the way back. */
  variant?: "primary" | "soft" | "plain";
  href?: string;
  direction?: NavDirection;
  onClick?: MouseEventHandler<HTMLElement>;
  type?: "button" | "submit";
  disabled?: boolean;
  style?: CSSProperties;
  className?: string;
};

/** 44px pill text button (components/Button/README.md). */
export function Button({ children, variant = "plain", href, direction, onClick, type = "button", disabled, style, className }: ButtonProps) {
  const cls = ["mg-btn", variant !== "plain" && `mg-btn--${variant}`, "mg-press", className].filter(Boolean).join(" ");
  if (href) return <NavLink href={href} direction={direction} className={cls} style={style} onClick={onClick}>{children}</NavLink>;
  return <button type={type} className={cls} style={style} onClick={onClick} disabled={disabled}>{children}</button>;
}
