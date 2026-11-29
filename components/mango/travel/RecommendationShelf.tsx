"use client";
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button,IconButton } from '../index';
import { CardDeck } from '../CardDeck';
import { useTravel } from './TravelProvider';
import { cardPhoto,useTravelCatalog,currentLibraryCard } from './catalog';
import type { PlaceCard } from './types';

/** 团团推荐的几个地方：照片当封面叠放，左右滑动换一张，点卡片看详情；收藏、围绕这里规划放在卡片下面。 */
export function RecommendationShelf({cards}:{cards:PlaceCard[]}){
 useTravelCatalog();
 const travel=useTravel(),router=useRouter(),[index,setIndex]=useState(0);
 const shown=cards.map(card=>currentLibraryCard(card)).filter((card):card is PlaceCard=>!!card);
 if(!shown.length)return null;
 const position=Math.min(index,shown.length-1),card=shown[position];
 const favorite=travel.state.favorites.some(c=>c.id===card.id);
 const open=(i:number)=>router.push(`/place?card=${encodeURIComponent(shown[i].id)}`);
 const items=shown.map(item=>({key:item.id,cover:(cardPhoto(item.id)||cardPhoto(item.imageKey||''))?.src||undefined,title:item.title,
  body:<>
   <span className="mg-stay__meta mg-ellipsis">{[item.cityName,item.subtitle].filter(Boolean).join(' · ')}</span>
   {item.description&&<span className="mg-deck__text">{item.description}</span>}
  </>}));
 return <section className="mg-reco-deck" aria-label="推荐地点">
  <CardDeck items={items} index={position} onIndex={setIndex} onOpen={open} label="推荐地点"/>
  <div className="mg-deck__actions">
   <IconButton label={favorite?'取消收藏':'收藏'} variant="solid" icon="heart" className={favorite?'mg-heart is-on':'mg-heart'} aria-pressed={favorite} onClick={()=>travel.toggleFavorite(card)}/>
   <Button variant="soft" disabled={travel.state.busy||travel.state.role==='viewer'} onClick={()=>void travel.send(`想去${card.cityName}，请围绕${card.title}帮我规划行程。`).catch(()=>{})}>围绕这里规划</Button>
  </div>
 </section>;
}
