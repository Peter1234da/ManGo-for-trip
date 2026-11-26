"use client";

import { Fragment, useMemo, type ReactNode } from "react";
import { MessageBubble } from "./MessageBubble";

/** A paragraph that opens a day ("第1天 11月20日：", "第二天，") gets its lead set
 * in bold so a multi-day plan can be skimmed by day. */
const dayLead = /^(第\s*[0-9一二三四五六七八九十两]+\s*天(?:\s*[0-9]{1,2}月[0-9]{1,2}[日号])?)\s*([：:，,]?)/u;

/* The small plain-text vocabulary the agent may use for itineraries and
 * recommendation lists (see `reply` in lib/mango/agent.mjs). No Markdown. */
/** A line that is only a day: "第1天 · 12月5日", "第二天（周六）". */
const dayHeading = /^第\s*[0-9一二三四五六七八九十两]+\s*天(?:\s*[·・\-—|｜]?\s*[^。！？，,：:]{0,16})?$/u;
/** A line that is only a time of day: "傍晚", "中午（慢启动）". */
const periodLabel = /^(?:早上|清晨|上午|中午|午后|下午|傍晚|晚上|夜里|深夜|全天|白天)(?:\s*[（(][^）)]{1,12}[）)])?\s*[：:]?$/u;
/** A stop: "· 西街｜从钟楼那头往里走……" — the name before ｜ is set bold. */
const stopLine = /^[·•・\-]\s*(.+)$/u;
/** A practical reminder, gathered into one box at its position: "※ 车次还没出票……". */
const tipLine = /^[※]\s*(.+)$/u;

type Block =
  | { kind: "day" | "period" | "para"; text: string }
  | { kind: "stop"; name: string; body: string }
  | { kind: "tips"; items: string[] };

function parse(lines: string[]): Block[] {
  const blocks: Block[] = [];
  for (const line of lines) {
    const tip = tipLine.exec(line);
    if (tip) {
      const last = blocks[blocks.length - 1];
      if (last?.kind === "tips") last.items.push(tip[1]);
      else blocks.push({ kind: "tips", items: [tip[1]] });
      continue;
    }
    if (dayHeading.test(line)) { blocks.push({ kind: "day", text: line }); continue; }
    if (periodLabel.test(line)) { blocks.push({ kind: "period", text: line.replace(/\s*[：:]$/u, "") }); continue; }
    const stop = stopLine.exec(line);
    if (stop) {
      const cut = stop[1].search(/[｜|]/u);
      blocks.push(cut > 0 && cut <= 24
        ? { kind: "stop", name: stop[1].slice(0, cut).trim(), body: stop[1].slice(cut + 1).trim() }
        : { kind: "stop", name: "", body: stop[1] });
      continue;
    }
    blocks.push({ kind: "para", text: line });
  }
  return blocks;
}

function paragraph(text: string): ReactNode {
  const lead = dayLead.exec(text);
  return lead ? <><b>{lead[1]}</b>{lead[2]}{text.slice(lead[0].length)}</> : text;
}

/** The whole answer as one block of prose. Chat stays a bubble; an itinerary or
 * list written with the vocabulary above is laid out full width by day, time of
 * day and stop. `visibleEnd` reveals it progressively. */
export function AssistantReply({ text, visibleEnd = text.length }: { text: string; visibleEnd?: number }) {
  const blocks = useMemo(() => parse(text.slice(0, visibleEnd).split(/\n+/u).map(part => part.trim()).filter(Boolean)), [text, visibleEnd]);
  // Decide the layout from the full text so the reveal doesn't jump from bubble to flat.
  const structured = useMemo(() => parse(text.split(/\n+/u).map(part => part.trim()).filter(Boolean)).some(block => block.kind !== "para"), [text]);
  if (!blocks.length) return null;
  if (!structured) {
    return <MessageBubble from="bot">
      <div className="mg-reply-prose">{blocks.map((block, index) => <p key={index}>{block.kind === "para" ? paragraph(block.text) : null}</p>)}</div>
    </MessageBubble>;
  }
  return <div className="mg-reply-flat mg-reply-prose">{blocks.map((block, index) => <Fragment key={index}>{
    block.kind === "day" ? <h3 className="mg-reply-day">{block.text}</h3>
    : block.kind === "period" ? <div className="mg-reply-period">{block.text}</div>
    : block.kind === "stop" ? <p className="mg-reply-stop">{block.name ? <><b>{block.name}</b>{block.body ? <span className="mg-reply-gap" /> : null}</> : null}{block.body}</p>
    : block.kind === "tips" ? <div className="mg-reply-tips">{block.items.map((item, i) => <p key={i}>{item}</p>)}</div>
    : <p>{paragraph(block.text)}</p>
  }</Fragment>)}</div>;
}
