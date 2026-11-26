"use client";
import { useState, type PointerEvent } from 'react';
import { Button,IconButton,NavLink } from '../index';
import { useTravel } from './TravelProvider';
import { cardPhoto,useTravelCatalog,currentLibraryCard } from './catalog';
import { EvidenceView } from './EvidenceView';
import type { PlaceCard } from './types';
export function RecommendationShelf({cards}:{cards:PlaceCard[]}){
 useTravelCatalog();
 const travel=useTravel(),[index,setIndex]=useState(0),[flipped,setFlipped]=useState(false),[start,setStart]=useState<number|null>(null);
 const position=Math.min(index,cards.length-1),card=cards[position]?currentLibraryCard(cards[position]):undefined;if(!card)return null;
 const photo=cardPhoto(card.id)||cardPhoto(card.imageKey||'');
 const move=(offset:number)=>{setIndex(Math.max(0,Math.min(cards.length-1,position+offset)));setFlipped(false);};
 const swipe=(event:PointerEvent)=>{if(start!==null&&Math.abs(event.clientX-start)>40)move(event.clientX<start?1:-1);setStart(null);};
 const favorite=travel.state.favorites.some(c=>c.id===card.id);
 return <section role="region" aria-label="推荐地点卡片" className="mg-card mg-reco" tabIndex={0} onKeyDown={e=>{if(e.target!==e.currentTarget)return;if(e.key==='ArrowLeft'){e.preventDefault();move(-1);}if(e.key==='ArrowRight'){e.preventDefault();move(1);}}}>
  <div className="mg-reco__face" onPointerDown={e=>setStart(e.clientX)} onPointerUp={swipe} onPointerCancel={()=>setStart(null)}>
   <div className="mg-row mg-row--between"><p className="mg-lede">推荐地点 {position+1} / {cards.length}</p><IconButton label={favorite?'取消收藏':'收藏'} variant="plain" icon="heart" className={favorite?'mg-heart is-on':'mg-heart'} aria-pressed={favorite} onClick={()=>travel.toggleFavorite(card)}/></div>
   <h2 aria-live="polite">{card.title}</h2><p className="mg-lede">{[card.cityName,card.subtitle].filter(Boolean).join(' · ')}</p>
   {!!card.fit?.reasons?.length&&<ul className="mg-reco__reasons" aria-label="推荐理由">{card.fit.reasons.map((reason,i)=><li key={i}>{reason}</li>)}</ul>}
   {!flipped&&photo?.src&&<img className="mg-reco__photo" src={photo.src} alt={card.title} loading="lazy"/>}
   {flipped?<div className="mg-reco__text"><p className="mg-prose" style={{fontSize:14,lineHeight:'22px',marginBottom:8}}>{card.description||'问问团团，了解更多。'}</p><EvidenceView evidence={card.evidence}/></div>:<p className="mg-reco__text">{card.description?.slice(0,110)}</p>}
   <div className="mg-row"><button type="button" className="mg-chip mg-press" onClick={()=>setFlipped(!flipped)} aria-expanded={flipped}>{flipped?'回到正面':'翻面看资料'}</button><NavLink href={`/place?card=${encodeURIComponent(card.id)}`} className="mg-link">打开详情</NavLink></div>
  </div>
  <div className="mg-reco__nav"><Button disabled={position===0} onClick={()=>move(-1)}>上一张</Button><Button variant="soft" disabled={travel.state.busy||travel.state.role==='viewer'} onClick={()=>void travel.send(`想去${card.cityName}，请围绕${card.title}帮我规划行程。`).catch(()=>{})}>围绕这里规划</Button><Button disabled={position===cards.length-1} onClick={()=>move(1)}>下一张</Button></div>
 </section>;
}
