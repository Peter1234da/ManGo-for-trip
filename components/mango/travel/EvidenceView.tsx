import type { Evidence } from './types';
function link(value?:string){try{const u=new URL(value||'');return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href:'';}catch{return '';}}
const official=/(^|\.)(gov\.cn|org\.cn|ac\.cn|edu\.cn)$|(^|\.)(dpm\.org\.cn|unesco\.org|12306\.cn)$/i;
/** Where to double-check: the official pages behind the reply, one link per site page.
 * Our own notes and summaries are not shown; only pages the traveller can open and trust. */
export function EvidenceView({evidence}:{evidence?:Evidence}){
 const seen=new Set<string>(),links:{href:string;label:string}[]=[];
 for(const s of evidence?.sources||[]){
  const href=link(s.url);if(!href||seen.has(href))continue;
  const host=new URL(href).hostname;
  if(!(s.sourceType==='official'||s.sourceType==='operator'||official.test(host)))continue;
  seen.add(href);
  // "故宫博物院｜路线｜编辑建议" → "故宫博物院"; a page's own title is kept as is.
  const name=(s.title||'').split('｜')[0].trim();
  links.push({href,label:`${name||'官方页面'} · ${host.replace(/^www\./,'')}`});
 }
 if(!links.length)return null;
 return <details className="mg-evidence">
  <summary>官方链接 · {links.length}</summary>
  {links.slice(0,8).map(item=><a key={item.href} href={item.href} target="_blank" rel="noreferrer">{item.label}</a>)}
 </details>;
}
