"use client";
import { useSyncExternalStore } from 'react';

export type AccountProfile={id:string;kind:'guest'|'member';displayName:string;username?:string|null;hasPassword:boolean;phoneBound:boolean;requiresPhoneBinding:boolean;phoneMasked:string|null;development:boolean;debug:boolean;canSave?:boolean;avatar:{kind:'preset';preset:string}|{kind:'custom';url:string}};
export type AvatarInput={kind:'preset';preset:string}|{kind:'custom';dataUrl:string};
export type AccountSession={status:'checking'|'authenticated'|'signed-out'|'unavailable';userId:string|null};
type IdentitySnapshot=AccountSession & {ready:boolean};
const empty:IdentitySnapshot={status:'checking',userId:null,ready:false};
let snapshot=empty;
const listeners=new Set<()=>void>();
export function getIdentitySnapshot(){return snapshot;}
export function subscribeIdentity(listener:()=>void){listeners.add(listener);return ()=>{listeners.delete(listener);};}
export function useIdentity(){return useSyncExternalStore(subscribeIdentity,getIdentitySnapshot,()=>empty);}

/** Only the Provider publishes identities returned by /api/session. Offline hints are not authentication. */
export function publishIdentity(session:AccountSession){
 const ready=session.status==='authenticated'||session.status==='signed-out';
 if(snapshot.status===session.status&&snapshot.userId===session.userId&&snapshot.ready===ready)return;
 snapshot={...session,ready};
 if(typeof localStorage!=='undefined')try{
  if(session.status==='authenticated'&&session.userId){
   const record=JSON.stringify({userId:session.userId,confirmedAt:new Date().toISOString()});
   localStorage.setItem('mango-active-account-v1',record);
   localStorage.setItem('mango-last-confirmed-account-v1',record);
  }else if(session.status==='signed-out')localStorage.setItem('mango-active-account-v1','null');
 }catch{/* Private state can still work in this tab without persistent browser storage. */}
 listeners.forEach(listener=>listener());
}
