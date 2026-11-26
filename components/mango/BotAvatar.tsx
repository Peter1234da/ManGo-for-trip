import type { CSSProperties } from "react";
import { Icon } from "./Icon";
import { MangoBot } from "./MangoBot";

type BotAvatarProps = {
  /** Box size in px. Below 40px use the disc: a live mascot that small only looks jittery. */
  size?: number;
  /** live: a static 团团 in the box (bot cards); disc: the cream PNG (title pill, lists). */
  kind?: "live" | "disc";
  /** Mango spark badge marking "this is the bot". */
  badge?: boolean;
  style?: CSSProperties;
};

/** Assistant avatar (components/BotAvatar/README.md). Only one live mascot per screen. */
export function BotAvatar({ size = 64, kind = size < 40 ? "disc" : "live", badge = false, style }: BotAvatarProps) {
  const box = { "--mg-avatar": `${size}px`, ...style } as CSSProperties;
  return (
    <span className={kind === "disc" ? "mg-avatar mg-avatar--disc" : "mg-avatar"} style={box} aria-hidden="true">
      {kind === "disc"
        ? <img src={size > 48 ? "/mascot/tuan-avatar-128.png" : "/mascot/tuan-avatar-64.png"} alt="" draggable={false} />
        : <MangoBot static size={size} />}
      {badge && <span className="mg-avatar__badge"><Icon name="spark" /></span>}
    </span>
  );
}
