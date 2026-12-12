import type { ReactNode } from 'react';

export function TravelScene({ mode, children }: { mode: 'explore' | 'stay'; children: ReactNode }) {
  return <div className="mg-travel-scene" aria-hidden="true">
    <svg viewBox="0 0 220 168" fill="none" focusable="false">
      <g stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 121C-9 59 73 100 72 53C71 28 36 44 57 62C86 88 127 6 179 25" strokeDasharray="4 7" />
        <circle cx="13" cy="124" r="5" strokeWidth="3" />
        {mode === 'explore'
          ? <path d="M183 22 211 10 201 39 196 28 183 22ZM196 28 211 10" fill="var(--mg-emphasis)" />
          : <path d="M204 11a14 14 0 1 0 9 21c-14 1-18-11-9-21Z" fill="var(--mg-emphasis)" />}
        <path d="M190 76v13m-6.5-6.5h13M85 15v8m-4-4h8" />
      </g>
    </svg>
    {children}
  </div>;
}
