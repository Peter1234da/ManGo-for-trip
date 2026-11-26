"use client";

import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ActivityRun, ActivityStep } from './travel/types';
import styles from './ResearchActivity.module.css';
import { MangoBot } from './MangoBot';

function useNow(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [on]);
  return now;
}

/** Only when something is wrong: nothing heard for a while, or the network is gone. A healthy turn shows no caption. */
function TroubleLine({ run, signalAt, offline, now }: { run: ActivityRun; signalAt: number; offline: boolean; now: number }) {
  const quiet = Math.floor((now - (signalAt || run.startedAt)) / 1000);
  if (!offline && quiet < 20) return null;
  return <p className={styles.trouble} role="status">{offline ? '网断了，连上后团团会接着想' : '好一会儿没动静了，可能连接断了'}</p>;
}

// One step = one short sentence a traveller can skim, in plain words: what 团团 is
// doing now, or what he did. Internal detail (which store answered, raw excerpts,
// page lists) stays out of the chat. Each entry is [while running, once done];
// `t` is the topic ("广济桥", "广州南 到 潮汕北"), `n` how many look-ups it stands for.
type Say = (t: string, n: number) => string;
const many = (t: string, n: number, unit: string) => `${t}${n > 1 ? `等 ${n} ${unit}` : ''}`;
const stepWords: Record<string, [Say, Say]> = {
  search_web: [t => t ? `在网上查「${t}」` : '在网上查资料', (t, n) => t ? `在网上查了「${many(t, n, '项')}」` : '在网上查了资料'],
  research_destination: [t => t ? `在打听「${t}」` : '在打听目的地的情况', (t, n) => t ? `打听了「${many(t, n, '项')}」` : '打听了目的地的情况'],
  read_source: [() => '在读一篇相关的网页', (_, n) => n > 1 ? `读了 ${n} 篇相关的网页` : '读了一篇相关的网页'],
  search_travel_knowledge: [t => t ? `在翻旅行笔记找「${t}」` : '在翻旅行笔记', (t, n) => t ? `翻旅行笔记找了「${many(t, n, '项')}」` : '翻了翻旅行笔记'],
  search_knowledge_places: [t => `在确认${t || '景点'}是哪一处`, (t, n) => `确认了${many(t || '景点', n, '处')}是哪儿`],
  lookup_place_facts: [t => `在核对${t || '景点'}的看点和开放情况`, (t, n) => `核对了${many(t || '景点', n, '处')}的看点和开放情况`],
  read_knowledge_source: [() => '在细读一篇旅行笔记', (_, n) => n > 1 ? `细读了 ${n} 篇旅行笔记` : '细读了一篇旅行笔记'],
  search_places: [t => `在地图上找${t || '要去的地方'}`, (t, n) => `在地图上找了${many(t || '要去的地方', n, '处')}`],
  get_route: [t => `在查${t || '这段路'}怎么走`, (t, n) => `查了${many(t || '这段路', n, '段')}怎么走`],
  get_weather: [t => `在看${t || '那边'}这几天的天气`, (t, n) => `看了${many(t || '那边', n, '地')}这几天的天气`],
  search_card_library: [t => `在挑${t || '景点'}的照片`, (t, n) => `挑了${many(t || '景点', n, '处')}的照片`],
  search_material_library: [() => '在找吃的住的配图', () => '找了吃的住的配图'],
  calculate_budget: [() => '在算这趟大概花多少钱', () => '算了算这趟大概花多少钱'],
  remember_travel_sources: [() => '在记下有用的资料', () => '记下了有用的资料'],
  propose_itinerary: [() => '在检查行程草稿顺不顺', () => '检查了一遍行程草稿'],
  propose_changes: [() => '在检查要改的地方', () => '检查了一遍要改的地方'],
};
const quietOutcome: Record<string, string> = { empty: '，这次没找到', partial: '，拿到一部分', unavailable: '，没查成' };
function stepLine(step: ActivityStep, running: boolean, more = 0) {
  // "丽江 · 玉龙雪山 索道" → "玉龙雪山 索道"; "广州南 → 潮汕" → "广州南到潮汕". Long topics are trimmed, never wrapped.
  const topic = (step.query.split(' · ').pop() || '').replace(/\s*→\s*/gu, '到').trim();
  const t = topic.length > 18 ? topic.slice(0, 18) + '…' : topic;
  const say = stepWords[step.tool];
  if (!say) return step.label;
  if (running) return say[0](t, 1);
  const interrupted = step.status === 'running';
  return `${say[1](t, more + 1)}${interrupted ? '，中断了' : quietOutcome[step.status] || ''}`;
}

// Several look-ups of the same kind in a row read as one line ("在地图上找了丽江古城等 6 处").
function groupSteps(steps: ActivityStep[]) {
  const groups: { step: ActivityStep; more: number }[] = [];
  for (const step of steps) {
    const last = groups.at(-1);
    if (last && last.step.tool === step.tool && last.step.status === step.status && step.status !== 'running') last.more++;
    else groups.push({ step, more: 0 });
  }
  return groups;
}

const ResearchStep = memo(function ResearchStep({ step, active, more = 0 }: { step: ActivityStep; active: boolean; more?: number }) {
  const running = step.status === 'running' && active;
  return <li className={styles.step} data-status={running ? 'running' : step.status === 'running' ? 'interrupted' : step.status}>
    <span className={styles.line}>{stepLine(step, running, more)}{running ? '…' : ''}</span>
  </li>;
});

/** What 团团 has done and is doing, one line per kind of look-up, following the newest line while it grows.
 *  The thread shows it once he is done; while he works it opens from the thought bubbles beside him (ComposerPet). */
function ThinkingSteps({ run, active, className }: { run: ActivityRun; active: boolean; className?: string }) {
  const list = useRef<HTMLOListElement>(null), follow = useRef(true);
  const steps = run.steps;
  useLayoutEffect(() => { if (active && follow.current && list.current) list.current.scrollTop = list.current.scrollHeight; }, [steps, active]);
  return steps.length
    ? <ol ref={list} className={`${styles.steps}${className ? ` ${className}` : ''}`} tabIndex={0} aria-label="团团做了哪些事" onScroll={event => { const node = event.currentTarget; follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48; }}>
      {groupSteps(steps).map(({ step, more }) => <ResearchStep key={step.id} step={step} active={active} more={more}/>)}
    </ol>
    : <p className={styles.empty}>{active ? '刚开始，还在琢磨你的意思…' : '这次直接回答，没有额外查询。'}</p>;
}

/**
 * 团团's place in the thread while he works: a small 团团 in his thinking pose stands in for any words, with thought
 * bubbles rising beside him. Tapping the bubbles opens, upward, what he is thinking. Afterwards it folds to one quiet
 * line ("团团查了 12 处") that opens the whole list. No timers, no connection status unless something is actually wrong.
 */
export function ResearchActivity({ run, active, signalAt = 0, offline = false, reduced = false }: {
  run: ActivityRun; active: boolean; label?: string; stage?: string; signalAt?: number; offline?: boolean; reduced?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const now = useNow(active);
  const contentId = useId(), thinker = useRef<HTMLElement>(null);
  // While he thinks, a tap anywhere else folds his thoughts away again.
  useEffect(() => {
    if (!active || !open) return;
    const away = (event: PointerEvent) => { if (!thinker.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [active, open]);
  const steps = run.steps, done = steps.filter(step => step.status !== 'running').length;
  // A finished turn that looked nothing up has nothing to show.
  if (!active && !steps.length && run.status === 'complete') return null;
  const title = run.status === 'failed' ? '这次没想完' : run.status === 'complete' ? `团团查了 ${done} 处` : '已停止';
  if (active) return <section ref={thinker} className={styles.thinking} data-reduced={reduced || undefined} aria-label="团团在思考">
    {open && <div id={contentId} className={styles.thoughts} role="region" aria-label="团团在想什么">
      <b className={styles.thoughtsTitle}>团团在想</b>
      <ThinkingSteps run={run} active className={styles.thoughtsList} />
    </div>}
    <div className={styles.thinker}>
      <span className={styles.mini} role="status" aria-label="团团在思考"><MangoBot state="thinking" size={46} /></span>
      <button type="button" className={styles.ideas} data-open={open || undefined} aria-expanded={open} aria-controls={contentId} aria-label={open ? '收起团团在想什么' : '看看团团在想什么'} onClick={() => setOpen(!open)}>
        <i /><i /><i />
      </button>
    </div>
    <TroubleLine run={run} signalAt={signalAt} offline={offline} now={now}/>
  </section>;
  return <section className={styles.research} data-active={active || undefined} data-reduced={reduced || undefined} aria-label="团团的思考过程">
    <div className={styles.bubble}>
      <div className={styles.head}>
        {active
          ? <div className={styles.toggle}><span className={styles.headline} role="status">团团在思考<span className={styles.trail} aria-hidden="true"><i/><i/><i/></span></span></div>
          : <button type="button" className={styles.toggle} aria-expanded={open} aria-controls={contentId} onClick={() => setOpen(!open)}>
            <span className={styles.headline}>{title}</span>
            <span className={styles.chevron} data-open={open || undefined} aria-hidden="true">⌄</span>
          </button>}
      </div>
      {!active && <div id={contentId} className={styles.expand} data-open={open || undefined} aria-hidden={!open} inert={!open}>
        <div className={styles.clip}><ThinkingSteps run={run} active={false} /></div>
      </div>}
      {active && <TroubleLine run={run} signalAt={signalAt} offline={offline} now={now}/>}
    </div>
    {active && <span className={styles.tail} aria-hidden="true"><i/><i/></span>}
  </section>;
}
