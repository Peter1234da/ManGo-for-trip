"use client";
import { Button } from '../Button';
import { useTravel } from './TravelProvider';
export function ConflictPanel(){
 const {state,acceptRemote,resolveConflict}=useTravel();
 if(!state.conflict)return null;
 const waiting=state.busy||state.saving||!!state.loadingTrip;
 return <section role="status" className="mg-card mg-card--quiet mg-conflict">
  <p>同行的人保存了新版本。你的草稿已保留，合并后再确认保存。</p>
  {!!state.conflictDetails?.length&&<><p>以下内容两边都有修改，请选择这些冲突采用哪一边；其他改动会一起保留。</p><ul>{state.conflictDetails.map(detail=><li key={detail}>{detail}</li>)}</ul></>}
  {waiting&&<p>当前操作完成后可以比较并合并。</p>}
  <div className="mg-row">{state.conflictDetails?.length?<><Button variant="soft" disabled={waiting} onClick={()=>resolveConflict('mine')}>冲突处保留我的修改</Button><Button variant="soft" disabled={waiting} onClick={()=>resolveConflict('remote')}>冲突处采用同行修改</Button></>:<Button variant="soft" disabled={waiting} onClick={acceptRemote}>比较并合并新版本</Button>}</div>
 </section>;
}
