import type { CSSProperties, ReactNode } from "react";

type TopBarProps = {
  /** Left: usually a back IconButton. */
  lead?: ReactNode;
  /** Middle: a title pill, plain text (set as the page title), or nothing. */
  title?: ReactNode;
  /** Right: usually a MoreMenuButton. */
  trail?: ReactNode;
  style?: CSSProperties;
};

/** Top bar of three separate glass pieces, no full-width background (components/TopBar/README.md). */
export function TopBar({ lead, title, trail, style }: TopBarProps) {
  return (
    <div className="mg-topbar" style={style}>
      <div className="mg-topbar__lead">{lead}</div>
      {typeof title === "string" ? <h1 className="mg-topbar__title">{title}</h1> : title ?? <span />}
      <div className="mg-topbar__trail">{trail}</div>
    </div>
  );
}
