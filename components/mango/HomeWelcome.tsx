"use client";

import type { CSSProperties } from 'react';
import { ComposerPet } from './ComposerPet';
import { TravelScene } from './TravelScene';
import { Icon } from './Icon';
import { HOME_PHOTOS } from './home-photos';

type HomeMode = 'explore' | 'stay';
type Example = { title: string; detail: string; prompt: string; photo: keyof typeof HOME_PHOTOS };
type Mode = { label: string; title: string; mark: string; placeholder: string; examples: Example[] };

export const HOME_MODES: Record<HomeMode, Mode> = {
  explore: {
    label: '探索旅行', title: '想去哪儿', mark: '逛逛', placeholder: '去哪、玩几天、和谁去',
    examples: [
      { title: '云南慢游', detail: '玩 5 天，路上不赶时间', prompt: '云南 5 天不赶路路线', photo: 'dali-erhai' },
      { title: '南京过周末', detail: '看场演唱会，顺便逛两天', prompt: '周末去南京看演唱会顺便逛两天', photo: 'nanjing-confucius-temple' },
      { title: '桂林山水', detail: '带爸妈慢慢玩 4 天', prompt: '带爸妈去桂林慢慢玩 4 天', photo: 'guilin-li-river' },
    ],
  },
  stay: {
    label: 'Staycation', title: '这回去哪', mark: '歇着', placeholder: '城市、预算、想怎么歇',
    examples: [
      { title: '上海看江景', detail: '周末住一晚，泡个澡', prompt: '上海周末住一晚好酒店，想看江景、泡澡', photo: 'shanghai-the-bund' },
      { title: '江浙沪泡温泉', detail: '开车 2 小时，找家清静的酒店', prompt: '江浙沪 2 小时车程，找家安静的温泉酒店住一晚', photo: 'suzhou-zhouzhuang' },
      { title: '杭州住一晚', detail: '预算 1500 元，挑家好酒店', prompt: '杭州预算 1500，住一晚好酒店', photo: 'hangzhou-west-lake' },
    ],
  },
};

export function HomeModeSwitch({ mode, manual, onPick }: { mode: HomeMode; manual: boolean; onPick: (mode: HomeMode) => void }) {
  return <div className={`mg-home-mode${manual ? '' : ' is-auto'}`} data-mode={mode} role="radiogroup" aria-label="这次想怎么玩">
    <span className="mg-home-mode__thumb" aria-hidden="true" />
    {(['explore', 'stay'] as const).map(key => <button key={key} type="button" role="radio"
      aria-checked={mode === key} tabIndex={mode === key ? 0 : -1} className="mg-press" onClick={() => onPick(key)}
      onKeyDown={event => {
        if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const next = event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('[aria-checked="false"]');
        next?.focus();
        next?.click();
      }}>{HOME_MODES[key].label}</button>)}
  </div>;
}

export function HomeWelcome({ mode, onAsk, onFindHotels }: { mode: HomeMode; onAsk: (text: string) => void; onFindHotels: () => void }) {
  const spec = HOME_MODES[mode];
  return <div className="mg-home__welcome" data-mode={mode}>
    <div className="mg-home__intro">
      <h1 key={mode} className="mg-home__poster">{spec.title}<br /><mark className="mg-home__mark">{spec.mark}</mark>？</h1>
      <TravelScene mode={mode}><ComposerPet gear={mode} /></TravelScene>
    </div>
    <div key={mode} className="mg-home__examples" role="group" aria-label="可以这样说">
      {mode === 'stay' && <button type="button" className="mg-home__find mg-press" onClick={onFindHotels}><Icon name="search" size={18} />帮我挑几家好酒店</button>}
      {spec.examples.map(({ title, detail, prompt, photo }, index) =>
        <button key={photo} type="button" className="mg-home__example mg-press" style={{ '--i': index } as CSSProperties}
          title={prompt} onClick={() => onAsk(prompt)}>
          <span className="mg-home__photo">
            <img src={`/previews/home/${photo}.webp`} alt="" decoding="async" draggable={false} title={HOME_PHOTOS[photo].slice(0, 2).join(' · ')} />
          </span>
          <span className="mg-home__caption"><strong>{title}</strong><span>{detail}</span></span>
          <Icon name="chevron" size={17} />
        </button>)}
    </div>
  </div>;
}
