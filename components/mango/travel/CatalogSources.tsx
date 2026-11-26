"use client";
import "./LibraryScreen.css";
import { factualSources, sourceUrl } from "./catalog";
export function CatalogSources({value}:{value:unknown}){const sources=factualSources(value);return sources.length?<details className="mg-library-sources"><summary>资料依据 · {sources.length}</summary><ul>{sources.map((source,index)=><li key={`${source.url}-${index}`}><a href={sourceUrl(source.url)!} target="_blank" rel="noreferrer">{source.title||'原始资料'}</a>{source.claim&&<p>{source.claim}</p>}<small>发布：{source.publishedAt||'未提供'} · 检索：{source.retrievedAt||'未提供'}</small></li>)}</ul><p>资料依据用于说明信息来源，与图片版权分开；不等于当天营业、价格或路况已核实。</p></details>:null;}
