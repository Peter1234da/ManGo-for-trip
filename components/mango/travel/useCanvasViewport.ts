"use client";
import { useEffectEvent, useEffect, useLayoutEffect, useRef, type RefObject, type PointerEvent, type KeyboardEvent, type FocusEvent } from 'react';

type Point={x:number;y:number};
type Pinch={distance:number;zoom:number;world:Point};
/** Zoom runs from 25% (a whole trip at a glance) to 300% (one stop fills the screen). */
export const ZOOM_MIN=.25,ZOOM_MAX=3;
const clamp=(value:number)=>Math.max(ZOOM_MIN,Math.min(ZOOM_MAX,value));

/** Viewport gestures never change the itinerary or consume an undo step. */
export function useCanvasViewport(viewport:RefObject<HTMLDivElement|null>,zoom:number,setZoom:(value:number)=>void,enabled:boolean,cancelDrag:()=>void,storageKey:string){
  const scale=useRef(zoom),pointers=useRef(new Map<number,Point>()),pinch=useRef<Pinch|null>(null);
  const pending=useRef<Point|null>(null);
  const commitZoom=(value:number,anchor?:Point,world?:Point)=>{
    const element=viewport.current;if(!element)return;
    const next=clamp(value),at=anchor||{x:element.clientWidth/2,y:element.clientHeight/2};
    const origin=world||{x:(element.scrollLeft+at.x)/scale.current,y:(element.scrollTop+at.y)/scale.current};
    const scroll={x:origin.x*next-at.x,y:origin.y*next-at.y};
    if(next===scale.current){element.scrollTo(scroll.x,scroll.y);return;}
    pending.current=scroll;scale.current=next;setZoom(next);
  };
  const wheelZoom=useEffectEvent(commitZoom);
  useLayoutEffect(()=>{
    scale.current=zoom;
    const at=pending.current;
    if(at&&viewport.current){viewport.current.scrollTo(at.x,at.y);pending.current=null;}
  },[zoom,viewport]);
  const activeKey=useRef('');
  const persist=useEffectEvent((element:HTMLDivElement|null)=>{
    if(!element||activeKey.current!==storageKey||pending.current)return;
    try{localStorage.setItem(storageKey,JSON.stringify({zoom:scale.current,x:element.scrollLeft,y:element.scrollTop}));}
    catch{/* A viewport preference never changes the itinerary. */}
  });
  useEffect(()=>{
    const element=viewport.current;if(!enabled||!element)return;
    const changed=activeKey.current!==storageKey;activeKey.current=storageKey;
    try{
      const raw=localStorage.getItem(storageKey),saved=raw?JSON.parse(raw):null;
      if(saved&&[saved.zoom,saved.x,saved.y].every(Number.isFinite)&&saved.zoom>=ZOOM_MIN&&saved.zoom<=ZOOM_MAX){
        if(saved.zoom!==scale.current){pending.current={x:saved.x,y:saved.y};scale.current=saved.zoom;setZoom(saved.zoom);}
        else element.scrollTo(saved.x,saved.y);
      }else if(changed){element.scrollTo(0,0);if(scale.current!==1){scale.current=1;setZoom(1);}}
    }catch{/* Invalid viewport preferences are safe to ignore. */}
    let timer:number|undefined;
    const save=()=>{clearTimeout(timer);timer=window.setTimeout(()=>{timer=undefined;persist(element);},120);};
    const flush=()=>{if(timer!==undefined){clearTimeout(timer);timer=undefined;persist(element);}};
    element.addEventListener('scroll',save,{passive:true});
    window.addEventListener('pagehide',flush);
    return()=>{element.removeEventListener('scroll',save);window.removeEventListener('pagehide',flush);flush();};
  },[enabled,storageKey,viewport,setZoom]);
  useEffect(()=>{if(enabled)persist(viewport.current);},[zoom,enabled,viewport,storageKey]);

  useEffect(()=>{
    const element=viewport.current;if(!enabled||!element)return;
    const activePointers=pointers.current;
    const wheel=(event:WheelEvent)=>{if(!event.ctrlKey&&!event.metaKey)return;event.preventDefault();const rect=element.getBoundingClientRect();wheelZoom(scale.current*Math.exp(-event.deltaY*.005),{x:event.clientX-rect.left,y:event.clientY-rect.top});};
    element.addEventListener('wheel',wheel,{passive:false});
    return()=>{element.removeEventListener('wheel',wheel);activePointers.clear();pinch.current=null;};
  },[enabled,viewport]);
  const point=(event:PointerEvent<HTMLDivElement>)=>{const rect=event.currentTarget.getBoundingClientRect();return{x:event.clientX-rect.left,y:event.clientY-rect.top};};
  const pair=()=>{const [a,b]=[...pointers.current.values()];return a&&b?{distance:Math.max(1,Math.hypot(b.x-a.x,b.y-a.y)),mid:{x:(a.x+b.x)/2,y:(a.y+b.y)/2}}:null;};
  const beginPinch=()=>{const pairNow=pair(),element=viewport.current;if(pairNow&&element)pinch.current={distance:pairNow.distance,zoom:scale.current,world:{x:(element.scrollLeft+pairNow.mid.x)/scale.current,y:(element.scrollTop+pairNow.mid.y)/scale.current}};};
  const onPointerDown=(event:PointerEvent<HTMLDivElement>)=>{
    if(event.button!==0||(event.target as HTMLElement).closest('button,a,input,select,textarea'))return;
    // A mouse on a stop drags that stop, so the paper must not pan under it; a finger still pans until it holds.
    if(event.pointerType==='mouse'&&(event.target as HTMLElement).closest('[data-canvas-item]'))return;
    event.preventDefault();event.currentTarget.dataset.pointerFocus='true';event.currentTarget.focus({preventScroll:true});
    pointers.current.set(event.pointerId,point(event));event.currentTarget.setPointerCapture(event.pointerId);
    if(pointers.current.size===2)beginPinch();
  };
  const onPointerMove=(event:PointerEvent<HTMLDivElement>)=>{
    const previous=pointers.current.get(event.pointerId);if(!previous)return;
    event.preventDefault();const next=point(event);pointers.current.set(event.pointerId,next);
    const pairNow=pair();
    if(pairNow&&pinch.current)commitZoom(pinch.current.zoom*pairNow.distance/pinch.current.distance,pairNow.mid,pinch.current.world);
    else event.currentTarget.scrollBy(previous.x-next.x,previous.y-next.y);
  };
  const onPointerUp=(event:PointerEvent<HTMLDivElement>)=>{
    if(!pointers.current.delete(event.pointerId))return;
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
    pinch.current=null;if(pointers.current.size>=2)beginPinch();
  };
  // A long-pressed stop takes the pointer over for dragging; forget it so it cannot become half of a pinch.
  const onLostPointerCapture=(event:PointerEvent<HTMLDivElement>)=>{if(pointers.current.delete(event.pointerId))pinch.current=null;};
  // The focus ring belongs to keyboard use; a press focuses the canvas only so keys work afterwards.
  const onBlur=(event:FocusEvent<HTMLDivElement>)=>{delete event.currentTarget.dataset.pointerFocus;};
  const onKeyDown=(event:KeyboardEvent<HTMLDivElement>)=>{
    delete event.currentTarget.dataset.pointerFocus;
    if(event.key==='Escape'){cancelDrag();return;}
    if(event.target!==event.currentTarget)return;
    const element=event.currentTarget;
    if(['+','=','-','0'].includes(event.key)){event.preventDefault();commitZoom(event.key==='0'?1:scale.current*(event.key==='-'?.8:1.25));return;}
    const offsets:Record<string,Point>={ArrowLeft:{x:-80,y:0},ArrowRight:{x:80,y:0},ArrowUp:{x:0,y:-80},ArrowDown:{x:0,y:80},PageUp:{x:0,y:-element.clientHeight*.8},PageDown:{x:0,y:element.clientHeight*.8}};
    if(offsets[event.key]){event.preventDefault();const at=offsets[event.key];element.scrollBy(at.x,at.y);}
    if(event.key==='Home'){event.preventDefault();element.scrollTo(0,0);}
  };
  return{zoomTo:(value:number,anchor?:Point,world?:Point)=>commitZoom(value,anchor,world),bindings:{onPointerDown,onPointerMove,onPointerUp,onPointerCancel:onPointerUp,onLostPointerCapture,onBlur,onKeyDown}};
}
