import { ICON_PATHS, type IconName } from "./icon-paths";

export type { IconName };

type IconProps = {
  name: IconName;
  className?: string;
  /** 1.8 everywhere except the send arrow, which the design draws at 2. */
  strokeWidth?: number;
  size?: number;
};

/** ManGo icon (mango-ui.js `icon()`): decorative, sized by .mg-icon unless `size` is given. */
export function Icon({ name, className, strokeWidth = 1.8, size }: IconProps) {
  return (
    <svg
      className={className ? `mg-icon ${className}` : "mg-icon"}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={size ? { width: size, height: size } : undefined}
      // Trusted constant paths from the design package.
      dangerouslySetInnerHTML={{ __html: ICON_PATHS[name] }}
    />
  );
}

/* Close (×) and back (‹) drawn from the same two strokes. Each stroke of the × already lies at the angle of one
   arm of the ‹, so turning one into the other only slides and shortens the strokes — no rotation, no redraw. */
const CLOSE_BACK = {
  close: [[12, 12, 45, 1], [12, 12, -45, 1]],
  back: [[11.5, 15.5, 45, 0.582], [11.5, 8.5, -45, 0.582]],
} as const;

/** The close / back icon that morphs between the two, for a top-left button whose job changes in place. */
export function CloseBackIcon({ back, size }: { back: boolean; size?: number }) {
  return (
    <svg className="mg-icon mg-closeback" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" aria-hidden="true" style={size ? { width: size, height: size } : undefined}>
      {CLOSE_BACK[back ? "back" : "close"].map(([x, y, angle, length], i) => (
        <line key={i} x1={-8.5} y1={0} x2={8.5} y2={0} vectorEffect="non-scaling-stroke"
          style={{ transform: `translate(${x}px, ${y}px) rotate(${angle}deg) scaleX(${length})` }} />
      ))}
    </svg>
  );
}
