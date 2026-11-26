"use client";

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, MangoBot, Screen, type MangoBotHandle } from '@/components/mango';
import { loginReturnPath, useTravel } from '../travel/TravelProvider';
import { ONBOARDING_GROUPS } from '../../../lib/mango/onboarding.mjs';

type Group = keyof typeof ONBOARDING_GROUPS;
type Answers = Partial<Record<Group, string[]>>;
type Part = { group: Group; prompt?: string };

// One question per screen (the last one gathers the three food-and-fun questions), in 团团's own voice.
const SCREENS: { title: string; parts: Part[] }[] = [
  { title: '平时出去玩，一般跟谁一块儿？', parts: [{ group: 'companions', prompt: '可以多选' }] },
  { title: '花钱这块，你一般是哪种？', parts: [{ group: 'budgetLevel' }, { group: 'splurge', prompt: '愿意在哪儿多花点？可以多选' }] },
  { title: '住的地方，你偏爱哪种？', parts: [{ group: 'accommodation', prompt: '可以多选' }] },
  { title: '吃的玩的，也跟我说说', parts: [{ group: 'foodLikes', prompt: '爱吃什么' }, { group: 'foodAvoid', prompt: '有没有忌口' }, { group: 'weekend', prompt: '周末平时爱干嘛' }] },
];
const LAST = SCREENS.length - 1;

function Chips({ group, picked, onToggle, other }: { group: Group; picked: string[]; onToggle: (id: string) => void; other?: { on: boolean; toggle: () => void } }) {
  const spec = ONBOARDING_GROUPS[group];
  return <div className="mg-welcome__chips">
    {Object.entries(spec.options).map(([id, label]) => {
      const on = picked.includes(id);
      return <button key={id} type="button" className={`mg-chip mg-press${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => onToggle(id)}>{label}</button>;
    })}
    {other && <button type="button" className={`mg-chip mg-press${other.on ? ' is-on' : ''}`} aria-pressed={other.on} onClick={other.toggle}>其他</button>}
  </div>;
}

/**
 * First run, before home: four screens of taps that seed the profile. Every screen can be skipped, and
 * 以后再说 leaves straight away. Taps are saved as option ids; anything typed goes to 团团 as a chat message,
 * and he decides what to remember.
 */
export function WelcomeScreen() {
  const travel = useTravel(), router = useRouter(), bot = useRef<MangoBotHandle>(null);
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Answers>({});
  const [kept, setKept] = useState<Answers>({});
  const [avoidOther, setAvoidOther] = useState<string | null>(null);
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
  const typedText = () => [avoidOther?.trim() ? `我的忌口还有：${avoidOther.trim()}` : '', note.trim()].filter(Boolean).join('\n');
  const advance = (keep: boolean) => {
    const groups = screen.parts.map(part => part.group);
    const answers: Answers = { ...kept };
    for (const group of groups) { if (keep && draft[group]?.length) answers[group] = draft[group]; else delete answers[group]; }
    setKept(answers);
    if (keep) bot.current?.set('cheer');
    if (step < LAST) { setStep(step + 1); return; }
    void submit(answers, false, keep ? typedText() : '');
  };

  return <Screen name="welcome" className="mg-welcome">
    <header className="mg-welcome__top">
      <ol className="mg-welcome__dots" aria-label={`第 ${step + 1} 步，共 ${SCREENS.length} 步`}>
        {SCREENS.map((_, index) => <li key={index} data-on={index <= step || undefined}/>)}
      </ol>
      <Button variant="plain" disabled={saving} onClick={() => void submit(kept, true, '')}>以后再说</Button>
    </header>
    <div className="mg-welcome__body">
      <div className="mg-welcome__bot"><MangoBot ref={bot} size={88} greet={step === 0}/></div>
      {step === 0 && <p className="mg-welcome__lede">我是团团。先认识一下你，以后排行程就照着你的习惯来，每一屏都能跳过。</p>}
      <h1 className="mg-welcome__title">{screen.title}</h1>
      {screen.parts.map(part => <section key={part.group} className="mg-welcome__part">
        {part.prompt && <p className="mg-welcome__prompt">{part.prompt}</p>}
        <Chips group={part.group} picked={draft[part.group] || []} onToggle={id => toggle(part.group, id)}
          other={part.group === 'foodAvoid' ? { on: avoidOther !== null, toggle: () => setAvoidOther(avoidOther === null ? '' : null) } : undefined}/>
        {part.group === 'foodAvoid' && avoidOther !== null && <input className="mg-field mg-welcome__other" maxLength={40} autoFocus
          aria-label="其他忌口" placeholder="写一下，比如：不吃香菜" value={avoidOther} onChange={event => setAvoidOther(event.target.value)}/>}
      </section>)}
      {step === LAST && <section className="mg-welcome__part">
        <p className="mg-welcome__prompt">还有什么想让团团记住的？</p>
        <textarea className="mg-field mg-welcome__note" rows={3} maxLength={200} placeholder="比如：我怕人多，早上起不来"
          aria-label="还有什么想让团团记住的" value={note} onChange={event => setNote(event.target.value)}/>
      </section>}
      {error && <div role="alert" className="mg-welcome__error"><p className="mg-note mg-note--danger">{error}</p>
        <Button variant="soft" onClick={() => router.push(loginReturnPath())}>先进去看看，下次再说</Button></div>}
    </div>
    <footer className="mg-welcome__foot">
      <Button variant="plain" disabled={saving} onClick={() => advance(false)}>跳过</Button>
      <Button variant="primary" disabled={saving} onClick={() => advance(true)}>{saving ? '正在记下…' : step === LAST ? '好了' : '下一步'}</Button>
    </footer>
  </Screen>;
}
