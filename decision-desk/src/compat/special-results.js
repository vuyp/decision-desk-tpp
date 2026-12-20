'use strict';
// The calendar owns special election results. Consume its published race
// objects; never open a tab, advance its clock or make a new projection.
const {reportedRows}=require('./county-results');
const list=x=>Array.isArray(x)?x:[];
const votes=n=>Math.max(0,Math.round(Number(n)||0));
const sum=a=>a.reduce((v,x)=>v+x,0);
const limit=n=>Math.max(0,Math.min(1,Number(n)||0));

function divide(total,weights){
 const full=sum(weights);
 const exact=weights.map(w=>full?total*w/full:total/weights.length);
 const counts=exact.map(Math.floor);
 const order=exact.map((x,i)=>({i,rem:x-counts[i]})).sort((a,b)=>b.rem-a.rem||a.i-b.i);
 for(let i=0,n=total-sum(counts);i<n;i++)counts[order[i].i]++;
 return counts;
}
function publicGroups(source){
 if(Array.isArray(source?.cands))return [['cands',null,source.cands]];
 return [['dem','D',source?.dem?.cands],['rep','R',source?.rep?.cands],['allCands','N',source?.allCands?.cands]];
}
function units(get,state,district){
 const stats=get(state.toLowerCase()+'Stats');
 const plan=district?get('nationStats')?._executiveGlobalModData?.['decision-desk']?.districts?.states?.[state]?.plan:null;
 const counties=list(stats?.counties);
 if(!counties.length)return [];
 if(district && plan?.parts?.length!==counties.length && !(district===1 && stats.usHouseDistricts?.length===1))return [];
 const out=[];
 for(const [i,c] of counties.entries()){
  if(!c?.name)continue;
  const p=plan?.parts?.[i]??0;
  let fraction=1, d=limit(c.demPop), r=limit(c.repPop), part=false;
  if(district){
   if(typeof p==='number'){
    if(p!==district-1)continue;
   }else{
    const pieces=list(p),piece=pieces.find(x=>x?.[0]===district-1);
    if(!piece)continue;
    fraction=limit(piece[1]/sum(pieces.map(a=>limit(a[1]))));
    part=pieces.length>1;
    if(Number.isFinite(piece[2])&&Number.isFinite(piece[3])){d=limit(piece[2]);r=limit(piece[3])}
   }
  }
  if(!fraction)continue;
  const ind=limit(1-d-r);
  const weight=Math.max(0,c.pop||plan?.census?.[i]||1)*fraction*limit(c.regVoters||.6)*limit(c.generalTurnout||.7);
  out.push({name:c.name,unit:i,fraction,part,weight,D:.04+.92*d+.46*ind,R:.04+.92*r+.46*ind,I:.12+ind});
 }
 return out;
}
function estimatedRows(get,ballot){
 const {stateId,district,cands,reported,done,counted,party,type}=ballot;
 if(type!=='usHouse' && type!=='usSenate')return [];
 if(type==='usHouse' && !district)return [];
 const zones=units(get,stateId,district);
 if(!zones.length)return [];
 const aligned=cands.map(c=>String(party||c.party||'I')[0]?.toUpperCase());
 const columns=reported.map((n,j)=>divide(n,zones.map(z=>z.weight*(z[aligned[j]]||1))));
 const rows=zones.map((z,i)=>{
  const values=columns.map(col=>col[i]), inside=sum(values);
  const total=done||!counted?inside:Math.max(inside,Math.round(inside/counted));
  return {index:i,name:z.name,votes:values,total,inVotes:inside,outVotes:total-inside,counted,done,
   estimated:zones.length>1,unit:z.unit,part:z.part,fraction:z.fraction,houseLocal:type==='usHouse',nextTime:null};
 });
 return rows;
}
function read(get,source,type,key,party,cands,completed=false,info={}){
 if(!cands?.length || cands.some(c=>!c?.name))return;
 const record=source.bmRecord;
 const stateId=String(source.state||info.stateId||record?.state||'').toUpperCase();
 if(!/^[A-Z]{2}$/.test(stateId))return;
 const district=+(source.district||info.district||record?.district)||null;
 const reported=cands.map(c=>votes(completed?c.votes??c.currentVotes:c.currentVotes));
 const total=sum(reported);
 const ballots=Math.max(total,sum(cands.map(c=>votes(c.votes))));
 const done=!!completed || ballots>0 && total===ballots;
 const counted=done?1:ballots?limit(total/ballots):0;
 const places=reportedRows(source,key,cands,reported,done);
 const sorted=reported.map((v,i)=>({v,i})).sort((a,b)=>b.v-a.v||a.i-b.i);
 const lead=total>0 && sorted[0].v>(sorted[1]?.v||0)?sorted[0].i:-1;
 const stage=party?'primary':'general';
 const id=info.id||[type,stateId,district||0,record?.key||'special',key].join(':');
 const winner=cands.findIndex(c=>c.pW===true || party&&done&&c.win===true);
 const called=source.pW===true || done;
 const item={id,source,type,stateId,district,cands,reported,groupKey:key,party,stage,special:true,outside:true,lead,done,
   ballots,total,counted,called,winner:called?(winner>=0?winner:lead):-1};
 item.rows=places.length?places:estimatedRows(get,item);
 item.countySources=item.rows.length>0;
 return item;
}
function active(get,calendar=globalThis.specialElectionCalendar){
 const state=calendar?.specialNight?.state, tab=state?.applied;
 if(!tab || !['usSenate','usHouse'].includes(tab.office))return [];
 const type=tab.office;
 const table=get(type==='usHouse'?'electNightUSH':'electNightUSS');
 const rows=list(state.cache?.get?.(tab.key)?.races || table?.elections);
 const completed=!!state.skipped || Number(get('electNightMaxTime'))>0 && Number(get('electNightTime'))>=Number(get('electNightMaxTime'));
 const out=[];
 for(const source of rows){
  if(!source?.bmRecord && !state.session && !state.cache?.has?.(tab.key))continue;
  for(const [key,party,cands] of publicGroups(source)){
   const item=read(get,source,type,key,party,cands,completed);
   if(item)out.push(item);
  }
 }
 return out;
}
module.exports={active,read,estimatedRows,publicGroups};
