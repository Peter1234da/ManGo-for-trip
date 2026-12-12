"use client";
import { useRouter, useSearchParams } from 'next/navigation';
import { IconButton, ListCell, ListGroup, Screen, Sheet, SheetClose } from '@/components/mango';
import { SheetAction } from '../Sheet';
import { useTravel } from '../travel/TravelProvider';
import { useTravelCatalog,currentLibraryCard,cardPhoto,sourceUrl } from '../travel/catalog';
import { CatalogSources } from '../travel/CatalogSources';
import { EvidenceView } from '../travel/EvidenceView';
import { navigationForItem } from '../travel/navigation';
import { itemTime, tripTimes } from '../travel/time';
export function PlaceScreen(){
 const {cards:libraryCards,library}=useTravelCatalog();
 const travel=useTravel(),router=useRouter(),searchParams=useSearchParams(),params={card:searchParams.get('card')||'',item:searchParams.get('item')||''};
 const trip=travel.state.draft||travel.state.trip,item=trip?.items.find(i=>i.id===params.item),card=[...travel.state.cards,...travel.state.messages.slice().reverse().flatMap(message=>message.cards||[]),...travel.state.favorites,...libraryCards].map(currentLibraryCard).find(c=>c.id===params.card),title=item?.name||card?.title||'地点详情',photo=cardPhoto(params.card||String(item?.cardId||item?.assetId||'')),evidence=item?.evidence||card?.evidence;
 // Cards saved from earlier replies keep old copy; the catalog's current wording wins.
 const description=libraryCards.find(c=>c.id===card?.id)?.description||card?.description;
 const when=item?`第 ${item.day+1} 天 · ${itemTime(item, tripTimes(trip))}`:card?.cityName;
 const credit=[photo?.attribution?.author,photo?.attribution?.license].filter(Boolean).join(' · '),creditUrl=sourceUrl(photo?.attribution?.sourceUrl);
 const ask=()=>{void travel.send(`介绍一下${item?.cityName||card?.cityName||''}的${title}：开放时间、要不要预约、什么时候去合适。`).catch(()=>{});router.push(travel.chatHref());};
 const nav=item?navigationForItem(trip,item):null;
 const favorite=!!card&&travel.state.favorites.some(c=>c.id===card.id);
 return <Screen name="place" className="mg-page--scrim"><Sheet label={title} top={56} closeHref={item?'/trip':'/discover'} head={<><SheetClose/>{card&&<IconButton icon="heart" variant="plain" className={favorite?'mg-heart is-on':'mg-heart'} aria-pressed={favorite} label={favorite?'取消收藏':'收藏'} onClick={()=>travel.toggleFavorite(card)}/>}</>} headStyle={{justifyContent:'space-between'}} footer={<div className="mg-sheet__foot"><SheetAction variant="soft" onAction={ask} disabled={travel.state.busy||travel.state.role==='viewer'}>问问团团</SheetAction>{nav&&<a className="mg-btn mg-btn--primary mg-press" href={nav.url} title={nav.note} target="_blank" rel="noreferrer">{nav.label}</a>}</div>}>
  <div className="mg-stack">
   <header><h1 className="mg-h1">{title}</h1>{when&&<p className="mg-lede" style={{marginTop:4}}>{when}</p>}</header>
   {photo?.src&&<figure className="mg-place__photo"><img src={photo.src} alt={title}/>{(credit||creditUrl)&&<figcaption>{credit}{creditUrl&&<> <a href={creditUrl} target="_blank" rel="noreferrer">图片出处</a></>}</figcaption>}</figure>}
   {item?.location?.address&&<ListGroup><ListCell title="地址" subtitle={item.location.address}/></ListGroup>}
   {description&&<p className="mg-card mg-prose">{description}</p>}
   <EvidenceView evidence={evidence}/>
   <CatalogSources value={library.getCard(params.card||String(item?.cardId||''))?.factualSources}/><CatalogSources value={photo?.factualSources}/>
  </div>
 </Sheet></Screen>;
}
