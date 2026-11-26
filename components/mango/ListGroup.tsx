import type { CSSProperties, MouseEventHandler, ReactNode } from "react";
import { Icon } from "./Icon";
import { NavLink } from "./NavLink";

/** White rounded card holding rows (components/ListGroup/README.md); sits on bg-sheet. */
export function ListGroup({ children, style, label }: { children: ReactNode; style?: CSSProperties; label?: string }) {
  return <div className="mg-group" style={style} role={label ? "group" : undefined} aria-label={label}>{children}</div>;
}

type ListCellProps = {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Muted value on the right (取值). */
  value?: ReactNode;
  /** Leading element, such as an initials disc. */
  leading?: ReactNode;
  /** Trailing control, such as a Toggle; replaces the arrow. */
  trailing?: ReactNode;
  /** chevron for in-app links, external for links that leave the app. */
  arrow?: "chevron" | "external" | "none";
  href?: string;
  onClick?: MouseEventHandler<HTMLElement>;
  /** A tappable row whose action is wired later (renders a button). */
  tappable?: boolean;
  /** Destructive rows (退出登录, 清空) sit in their own group. */
  danger?: boolean;
  style?: CSSProperties;
  className?: string;
};

/**
 * One row: title and optional subtitle, then value / arrow / control. Rows with
 * href or onClick are tappable (button or link); others are plain rows.
 */
export function ListCell({ title, subtitle, value, leading, trailing, arrow, href, onClick, tappable, danger, style, className }: ListCellProps) {
  const cls = ["mg-cell", danger && "mg-cell--danger", className].filter(Boolean).join(" ");
  const shownArrow = arrow ?? (href || onClick || tappable ? "chevron" : "none");
  const body = (
    <>
      {leading}
      <span className="mg-cell__main">
        <span className="mg-cell__title">{title}</span>
        {subtitle != null && <span className="mg-cell__sub">{subtitle}</span>}
      </span>
      {value != null && <span className="mg-cell__value">{value}</span>}
      {trailing}
      {!trailing && shownArrow !== "none" && (
        <span className="mg-cell__chev"><Icon name={shownArrow} size={16} /></span>
      )}
    </>
  );
  if (href) return <NavLink className={cls} href={href} style={style} onClick={onClick}>{body}</NavLink>;
  if (onClick || tappable) return <button type="button" className={cls} style={style} onClick={onClick}>{body}</button>;
  return <div className={cls} style={style}>{body}</div>;
}
