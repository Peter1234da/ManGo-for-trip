"use client";

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { Button, MangoBot, Screen, type MangoBotHandle } from '@/components/mango';
import { loginReturnPath, useTravel } from '../travel/TravelProvider';
import { ONBOARDING_GROUPS } from '../../../lib/mango/onboarding.mjs';

type Group = keyof typeof ONBOARDING_GROUPS;
type Answers = Partial<Record<Group, string[]>>;
type Part = { group: Group; prompt?: string };

// One question per screen in 团团's own voice; the last screen is a free note that goes to 团团 as a chat message.
const SCREENS: { title: string; parts: Part[] }[] = [
  { title: '平时出去玩，一般跟谁一块儿？', parts: [{ group: 'companions' }] },
  { title: '花钱这块，你一般是哪种？', parts: [{ group: 'budgetLevel' }, { group: 'splurge', prompt: '愿意在哪儿多花点？可以多选' }] },
  { title: '住宿，一般住哪一档？', parts: [{ group: 'accommodation' }] },
  { title: '吃的玩的，也跟我说说', parts: [] },
];
const LAST = SCREENS.length - 1;
/** Columns per question: two across, so the tiles stay close to square; the four splurges share one row. */
const COLUMNS: Partial<Record<Group, number>> = { companions: 2, budgetLevel: 2, splurge: 4, accommodation: 2 };
const ICONS: Record<Group, Record<string, string>> = {
  companions: { solo: '🎒', couple: '💑', family: '🏡', kids: '🧒', elders: '👵', friends: '🙌' },
  budgetLevel: { shoestring: '🧮', value: '👍', comfort: '🛋️', lavish: '✨' },
  splurge: { stay: '🛏️', food: '🍜', fun: '🎡', transport: '🚄' },
  accommodation: { budget: '🏠', comfort: '🏨', upscale: '🌟', luxury: '👑' },
};

function Options({ group, picked, onToggle }: { group: Group; picked: string[]; onToggle: (id: string) => void }) {
  const spec = ONBOARDING_GROUPS[group], entries = Object.entries(spec.options), columns = COLUMNS[group] || 2;
  // Rows share the panel's height by count, so a one-row question is not stretched as tall as a two-row one.
  return <div className="mg-welcome__options" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, flexGrow: Math.ceil(entries.length / columns) }}>
    {entries.map(([id, label], index) => {
      // 住宿档次存的是「舒适型（三星、精品）」：大字写档次，小字写括号里的星级。
      const on = picked.includes(id), [, name = label, sub] = /^(.*?)（(.*)）$/.exec(label) || [];
      return <button key={id} type="button" className={`mg-welcome__option mg-press${on ? ' is-on' : ''}`} aria-pressed={on} style={{ '--i': index } as CSSProperties} onClick={() => onToggle(id)}>
        <span className="mg-welcome__icon" aria-hidden="true">{ICONS[group][id]}</span>
        <b>{name}</b>{sub && <small>{sub}</small>}
      </button>;
    })}
  </div>;
}

/**
 * First run, before home: three screens of taps and one note that seed the profile. A mango-coloured block on top
 * holds the question and 团团; the options fill the sheet below, so nothing leaves a blank half-screen. Moving on
 * slides the new question in from the right, 上一题 from the left. 以后再说 leaves straight away. Taps are saved as
 * option ids; anything typed goes to 团团 as a chat message, and he decides what to remember.
 */
export function WelcomeScreen() {
  const travel = useTravel(), router = useRouter(), bot = useRef<MangoBotHandle>(null);
  const [step, setStep] = useState(0), [direction, setDirection] = useState<'next' | 'back'>('next');
  const [draft, setDraft] = useState<Answers>({});
  const [kept, setKept] = useState<Answers>({});
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false), [error, setError] = useState('');

  useEffect(() => {
    if (travel.session.status === 'signed-out') router.replace('/login?return_to=/welcome');
  }, [travel.session.status, router]);

  const screen = SCREENS[step];
  const toggle = (group: Group, id: string) => setDraft(current => {
    const picked = current[group] || [];
    const next = ONBOARDING_GROUPS[group].multi ? (picked.includes(id) ? picked.filter(value => value !== id) : [...picked, id]) : (picked[0] === id ? [] : [id]);
    return { ...current, [group]: next };
  });

  async function submit(answers: Answers, skipped: boolean, typed: string) {
    if (saving) return;
    setSaving(true); setError('');
    const body = Object.fromEntries(Object.entries(answers).filter(([, ids]) => ids?.length)
      .map(([group, ids]) => [group, ONBOARDING_GROUPS[group as Group].multi ? ids : ids![0]]));
    try {
      await travel.request('/api/profile/onboarding', { method: 'POST', body: { answers: body, skipped } });
    } catch (e) { setError((e as Error).message || '没存上，再试一次？'); setSaving(false); return; }
    const target = loginReturnPath();
    if (typed) {
      const href = travel.newConversation();
      if (href) { void travel.send(typed).catch(() => {}); router.push(travel.chatHref()); return; }
      travel.setComposerDraft(typed); router.push('/'); return;
    }
    router.push(target);
  }

  // What was typed on the last screen goes to 团团 in plain words.
  const typedText = () => note.trim();
  const advance = (keep: boolean) => {
    const groups = screen.parts.map(part => part.group);
    const answers: Answers = { ...kept };
    for (const group of groups) { if (keep && draft[group]?.length) answers[group] = draft[group]; else delete answers[group]; }
    setKept(answers);
    if (keep) bot.current?.set('cheer');
    if (step < LAST) { setDirection('next'); setStep(step + 1); return; }
    void submit(answers, false, keep ? typedText() : '');
  };

  const back = () => { setDirection('back'); setStep(step - 1); };

  return <Screen name="welcome" className="mg-welcome">
    <header className="mg-welcome__hero">
      <div className="mg-welcome__top">
        <ol className="mg-welcome__dots" aria-label={`第 ${step + 1} 步，共 ${SCREENS.length} 步`}>
          {SCREENS.map((_, index) => <li key={index} data-on={index === step || undefined}/>)}
        </ol>
        <button type="button" className="mg-welcome__later mg-press" disabled={saving} onClick={() => void submit(kept, true, '')}>以后再说</button>
      </div>
      <div key={step} className="mg-welcome__ask" data-dir={direction}>
        <p>{step === 0 ? '我是团团，想认识一下你。' : '团团想知道'}</p>
        <h1>{screen.title}</h1>
      </div>
      <div className="mg-welcome__bot"><MangoBot ref={bot} size={72} greet={step === 0}/></div>
    </header>
    <div key={step} className="mg-welcome__panel" data-dir={direction}>
      {screen.parts.map(part => <section key={part.group} className="mg-welcome__part" style={{ flexGrow: Math.ceil(Object.keys(ONBOARDING_GROUPS[part.group].options).length / (COLUMNS[part.group] || 2)) }}>
        {part.prompt && <p className="mg-welcome__prompt">{part.prompt}</p>}
        <Options group={part.group} picked={draft[part.group] || []} onToggle={id => toggle(part.group, id)}/>
      </section>)}
      {step === LAST && <textarea className="mg-welcome__note" maxLength={300} placeholder="爱吃的、不爱吃的、喜欢干什么...都可以告诉我哦！"
        aria-label="想让团团知道的" value={note} onChange={event => setNote(event.target.value)}/>}
      {error && <div role="alert" className="mg-welcome__error"><p className="mg-note mg-note--danger">{error}</p>
        <Button variant="soft" onClick={() => router.push(loginReturnPath())}>先进去看看，下次再说</Button></div>}
    </div>
    <footer className="mg-welcome__foot">
      {step > 0 ? <button type="button" className="mg-welcome__back mg-press" disabled={saving} onClick={back}>上一题</button>
        : <button type="button" className="mg-welcome__back mg-press" disabled={saving} onClick={() => advance(false)}>跳过</button>}
      <button type="button" className="mg-welcome__next mg-press" disabled={saving} onClick={() => advance(true)}>{saving ? '正在记下…' : step === LAST ? '好了' : '下一步'}</button>
    </footer>
  </Screen>;
}
