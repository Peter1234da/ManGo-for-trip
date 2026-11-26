import type { CSSProperties, ReactNode } from "react";
import { MangoBot } from "./MangoBot";

type ScreenProps = {
  /** Becomes the `mgs-<name>` class the screen's own rules hang on. */
  name: string;
  /** page: warm white, for conversation and content. sheet: mango cream, for grouped lists of white cards. */
  tone?: "page" | "sheet";
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
};

/** One phone-sized page: a column that fills the viewport, on one of the two grounds. */
export function Screen({ name, tone = "page", className, style, children }: ScreenProps) {
  const cls = ["mg mg-screen mg-page", tone === "sheet" && "mg-page--sheet", `mgs-${name}`, className].filter(Boolean).join(" ");
  return <div className={cls} style={style}>{children}</div>;
}

/** The scrolling middle of a Screen. */
export function ScreenBody({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return <div className={["mg-page__body", className].filter(Boolean).join(" ")} style={style}>{children}</div>;
}

/** The foot of a Screen, where its one Composer (or a closing note) sits. */
export function ScreenDock({ children }: { children: ReactNode }) {
  return <div className="mg-page__dock">{children}</div>;
}

type EmptyStateProps = {
  title: string;
  /** One more sentence, when the title alone does not say what to do next. */
  hint?: ReactNode;
  /** Usually a single Button. */
  action?: ReactNode;
  /** 团团 stands over the words unless the page already shows him. */
  mascot?: boolean;
  /** fill: centred in whatever room the parent has left. */
  fill?: boolean;
  role?: "status" | "alert";
};

/** Nothing here yet: 团团, one line, at most one way forward. Every empty page says it the same way. */
export function EmptyState({ title, hint, action, mascot = true, fill, role }: EmptyStateProps) {
  return (
    <div className={fill ? "mg-empty mg-empty--fill" : "mg-empty"} role={role}>
      {mascot && <MangoBot static size={72} />}
      <h2 className="mg-empty__title">{title}</h2>
      {hint && <p className="mg-empty__hint">{hint}</p>}
      {action && <div className="mg-empty__action">{action}</div>}
    </div>
  );
}
