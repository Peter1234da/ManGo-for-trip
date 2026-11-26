"use client";

import { useRef, useState } from 'react';
import { PopoverMenu } from '@/components/mango';
import { TAG_NAMES, tagOptions, tripTags, type TagFacts, type TagOption, type TripTag } from './trip-tags';

function Tag({ tag, options, disabled, onPick }: { tag: TripTag; options: TagOption[]; disabled: boolean; onPick: (option: TagOption) => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={button} type="button" className="mg-chip mg-trip-tag mg-press" aria-haspopup="menu" aria-expanded={open}
      aria-label={`${TAG_NAMES[tag.kind]}：${tag.label}，点按修改`} disabled={disabled} onClick={() => setOpen(!open)}>{tag.label}</button>
    <PopoverMenu anchor={button} open={open} onOpenChange={setOpen} label={`修改${TAG_NAMES[tag.kind]}`}
      items={options.map(option => ({ label: option.label, selected: option.selected, onSelect: () => onPick(option) }))}/>
  </>;
}

/**
 * One row of small tags under the chat title: what 团团 already knows about this trip.
 * Unknown items are simply absent. The row scrolls sideways instead of wrapping.
 * Read-only shares show the tags without menus.
 */
export function TripTags({ facts, today, hasPlan, readOnly, disabled, onPick }: {
  facts: TagFacts; today: string; hasPlan: boolean; readOnly: boolean; disabled: boolean; onPick: (option: TagOption) => void;
}) {
  const tags = tripTags(facts);
  if (!tags.length) return null;
  if (readOnly) return <ul className="mg-trip-tags" aria-label="这趟行程">
    {tags.map(tag => <li key={tag.kind} className="mg-chip mg-trip-tag is-static" aria-label={`${TAG_NAMES[tag.kind]}：${tag.label}`}>{tag.label}</li>)}
  </ul>;
  return <div className="mg-trip-tags" role="group" aria-label="这趟行程，点标签可以修改">
    {tags.map(tag => <Tag key={tag.kind} tag={tag} options={tagOptions(tag.kind, facts, today, hasPlan)} disabled={disabled} onPick={onPick}/>)}
  </div>;
}
