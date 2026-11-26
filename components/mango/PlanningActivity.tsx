"use client";
import styles from './PlanningActivity.module.css';

/*
 * While a reply is being worked on: what is happening, in a quiet line in the thread, with three dots breathing after
 * it. 团团 does his thinking on the composer meanwhile (ComposerPet.tsx), so there is no second figure here.
 */
export function PlanningActivity({ reduced = false }: { label?: string; stage?: string; reduced?: boolean }) {
  // Just the thought, no stage wording: 团团 on the composer and its loading shimmer carry the rest.
  return <div className={styles.activity} data-reduced={reduced || undefined}>
    <span className={styles.label} role="status">团团在想<span className={styles.trail} aria-hidden="true"><i/><i/><i/></span></span>
  </div>;
}
