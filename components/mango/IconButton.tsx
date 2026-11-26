import type { AriaAttributes, CSSProperties, MouseEventHandler, ReactNode, Ref } from "react";
import { Icon, type IconName } from "./Icon";
import { NavLink, type NavDirection } from "./NavLink";

type IconButtonProps = AriaAttributes & {
  /** Accessible name; required because the button shows only an icon. */
  label: string;
  /** Icon by name, or pass a custom <svg> as children. */
  icon?: IconName;
  children?: ReactNode;
  /** glass: floats over content (default); solid: the screen's one main action; plain: inside a bar. */
  variant?: "glass" | "solid" | "plain";
  /** sm (32px) is only for the composer's + button. */
  size?: "md" | "sm";
  href?: string;
  direction?: NavDirection;
  /** With href: return to the previous page of ours when there is one (see NavLink). */
  historyBack?: boolean;
  onClick?: MouseEventHandler<HTMLElement>;
  style?: CSSProperties;
  className?: string;
  ref?: Ref<HTMLButtonElement>;
};

/** 40px round icon button (components/IconButton/README.md). */
export function IconButton({ label, icon, children, variant = "glass", size = "md", href, direction, historyBack, onClick, style, className, ref, ...aria }: IconButtonProps) {
  const cls = ["mg-icon-btn", variant !== "glass" && `mg-icon-btn--${variant}`, size === "sm" && "mg-icon-btn--sm", "mg-press", className]
    .filter(Boolean).join(" ");
  const body = icon ? <Icon name={icon} /> : children;
  if (href) {
    return <NavLink href={href} direction={direction} historyBack={historyBack} className={cls} aria-label={label} style={style} onClick={onClick} {...aria}>{body}</NavLink>;
  }
  return <button ref={ref} type="button" className={cls} aria-label={label} style={style} onClick={onClick} {...aria}>{body}</button>;
}
