'use strict';
// Use the calendar's current ballot without selecting a tab or advancing time.
const {reportedRows,align}=require('./county-results');
const list=x=>Array.isArray(x)?x:[];
const votes=n=>Math.max(0,Math.round(Number(n)||0));
const final=c=>c.votes??c.finalVotes??c.currentVotes;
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
// Before a map has been drawn the save can still list the counties
// belonging to each district. Only use those names. Estimate a split
// from the people each seat needs after its whole counties are counted.
function portions(counties,seats,district){
 const seat=seats.find(d=>+d.district===district);
 if(!seat||!list(seat.counties).length)return null;
 const members=new Map(),names=new Set(seat.counties);
 const pop=new Map(counties.map(c=>[c.name,Math.max(0,+c.pop||0)]));
 if([...names].some(name=>!pop.has(name)))return null;
 for(const d of seats)for(const name of new Set(list(d.counties))){
  if(!members.has(name))members.set(name,[]);
  members.get(name).push(d);
 }
 const share=new Map();
 for(const d of seats){
  let left=+d.pop||0,shared=0;
  for(const name of list(d.counties)){
   if(members.get(name)?.length===1)left-=pop.get(name)||0;
   else shared+=pop.get(name)||0;
  }
  share.set(d,left>0&&shared>0?Math.min(1,left/shared):0);
 }
 const result=new Map();
 for(const name of names){
  const pieces=members.get(name);
  const total=sum(pieces.map(d=>share.get(d)));
  const fraction=total&&pieces.every(d=>share.get(d)>0)?share.get(seat)/total:1/pieces.length;
  result.set(name,{fraction,part:pieces.length>1});
 }
 return result;
}
function units(get,state,district){
 const stats=get(state.toLowerCase()+'Stats');
 const saved=district?get('nationStats')?._executiveGlobalModData?.['decision-desk']?.districts?.states?.[state]?.plan:null;
 const counties=list(stats?.counties);
 if(!counties.length)return [];
 const seats=list(stats.usHouseDistricts);
 const plan=saved?.parts?.length===counties.length&&(!saved.n||!seats.length||saved.n===seats.length)?saved:null;
 const fallback=district&&!plan&&!(district===1&&seats.length===1);
 const portionsByName=fallback?portions(counties,seats,district):null;
 if(fallback&&!portionsByName)return [];
 const out=[];
 for(const [i,c] of counties.entries()){
  if(!c?.name)continue;
  const p=plan?.parts?.[i]??0;
  let fraction=1, d=limit(c.demPop), r=limit(c.repPop), part=false;
  if(portionsByName){
   const entry=portionsByName.get(c.name);
   if(!entry)continue;
   ({fraction,part}=entry);
  }else if(district){
   if(typeof p==='number'){
    if(p!==district-1)continue;
   }else{
    const pieces=list(p),piece=pieces.find(x=>x?.[0]===district-1);
    if(!piece)continue;
    fraction=limit(piece[1]/sum(pieces.map(a=>Math.max(0,+a[1]||0))));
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
// Event-run Senate races can have county totals but no update lists. In
// particular, TPP keeps fractional ballots in these races. Round one column
// at a time so a candidate's counties add up to the displayed state total.
function countyMatrix(source,key,cands,names){
 const counties=list(source?.counties);
 if(!cands?.length||!counties.length||counties.length!==names.length)return null;
 const byName=new Map(counties.map(c=>[c?.name,c]));
 if(byName.size!==counties.length||new Set(names).size!==names.length)return null;
 const raw=[];
 for(const name of names){
  const county=byName.get(name);
  const row=align(cands,(key==='cands'?county:county?.[key])?.cands);
  if(!name||!row||row.some(c=>!Number.isFinite(+c.votes)||+c.votes<0))return null;
  raw.push(row.map(c=>+c.votes));
 }
 const columns=[];
 for(const [j,c] of cands.entries()){
  const weights=raw.map(row=>row[j]),target=votes(final(c));
  const total=sum(weights);
  if((target>0&&!(total>0))||Math.abs(total-target)>counties.length*.5+.001)return null;
  columns.push(divide(target,weights));
 }
 return raw.map((_,i)=>columns.map(col=>col[i]));
}
function roundRows(rows,reported){
 if(!rows.length)return rows;
 const columns=reported.map((total,j)=>divide(votes(total),rows.map(r=>Math.max(0,r.votes[j]||0))));
 return rows.map((row,i)=>{
  const values=columns.map(col=>col[i]),inside=sum(values);
  const total=row.done?inside:Math.max(inside,votes(row.total));
  return {...row,votes:values,total,inVotes:inside,outVotes:total-inside};
 });
}

// For a late entry the regular plan may already be running. Read its
// public county progress, without moving the clock or writing game flags.
function onClock(source,key,cands,clock,completed){
 const counties=list(source.counties);
 const matrix=countyMatrix(source,key,cands,counties.map(c=>c?.name));
 const fraction=completed?1:limit(clock.counted);
 if(!matrix)return {reported:cands.map(c=>votes(final(c)*fraction)),rows:[]};
 const byName=new Map(list(clock.rows).map(row=>[row.name,row]));
 const reported=cands.map(()=>0);
 const rows=matrix.map((values,i)=>{
  const name=counties[i].name,row=byName.get(name);
  const done=completed||!!row?.done;
  const counted=done?1:limit(row?.counted??fraction);
  const current=values.map((v,j)=>{
   const now=votes(v*counted);reported[j]+=now;return now;
  });
  const total=sum(values),inVotes=sum(current);
  return {...row,name,index:i,votes:current,total,inVotes,outVotes:total-inVotes,counted,done};
 });
 return {reported,rows};
}
function nativeClock(schedule,time,max){
 const progress=timeline=>{
  if(max>0&&time>=max)return 1;
  const start=Math.max(+schedule?.start||0,+timeline?.start||0);
  if(!(time>start))return 0;
  if(+timeline?.updates>1&&Number.isFinite(+timeline.indx))return limit(timeline.indx/(timeline.updates-1));
  return max>start?limit((time-start)/(max-start)):0;
 };
 const rows=list(schedule?.counties).map(c=>{
  const counted=progress(c);
  return {name:c.name,counted,done:counted>=1};
 });
 return {rows,counted:progress(schedule)};
}
function read(get,source,type,key,party,cands,completed=false,info={},clock=null){
 if(!cands?.length || cands.some(c=>!c?.name))return;
 const record=source.bmRecord;
 const stateId=String(source.state||info.stateId||record?.state||'').toUpperCase();
 if(!/^[A-Z]{2}$/.test(stateId))return;
 const district=type==='usHouse'?+(source.district||info.district||record?.district)||null:null;
 const published=cands.map(c=>votes(completed?final(c):c.currentVotes));
 const fallback=clock&&(completed||!published.some(Boolean))?onClock(source,key,cands,clock,completed):null;
 const reported=fallback?.reported||published;
 const total=sum(reported);
 const ballots=Math.max(total,sum(cands.map(c=>votes(final(c)))));
 const done=!!completed || ballots>0 && total===ballots;
 const counted=done?1:ballots?limit(total/ballots):0;
 const places=fallback?.rows?.length?fallback.rows:reportedRows(source,key,cands,reported,done);
 const sorted=reported.map((v,i)=>({v,i})).sort((a,b)=>b.v-a.v||a.i-b.i);
 const lead=total>0 && sorted[0].v>(sorted[1]?.v||0)?sorted[0].i:-1;
 const stage=info.stage||record?.stage||(party?'primary':'general');
 const id=info.id||[type,stateId,district||0,record?.key||'special',key].join(':');
 const winner=cands.findIndex(c=>c.pW===true || party&&done&&c.win===true);
 const called=total>0&&(source.pW===true||done);
 const item={id,source,type,stateId,district,cands,reported,groupKey:key,party,stage,special:true,outside:true,lead,done,
   ballots,total,counted,called,winner:called?(winner>=0?winner:lead):-1};
 item.rows=places.length?places:estimatedRows(get,item);
 item.countySources=item.rows.length>0;
 return item;
}
// The selected tab is only a view. The calendar keeps one list for
// each office and round, and may not have opened all of them yet.
function heldWeek(get,api){
 const state=api?.state;
 return Number(state?.session?.week??state?.applied?.previousWeek??api?.heldWeek?.()??
  globalThis.primaryCalendar?.coverageWeek?.()??get('weekNum'));
}
function ballot(get,api){
 const year=Number(get('currentYear')),week=heldWeek(get,api);
 const current=record=>(!year||record?.year==null||+record.year===year)&&
  (!week||record?.week==null||+record.week===week);
 const records=list(get('nationStats')?._executiveGlobalModData?.['ontari-special-elections']?.specialNightVotes)
  .filter(r=>r&&['usSenate','usHouse'].includes(r.office)&&['general','primary'].includes(r.stage)&&current(r));
 return {current,records};
}
function available(get,calendar=globalThis.specialElectionCalendar){
 const api=calendar?.specialNight;
 if(!api?.state)return false;
 return !!(api.state.applied||api.state.session||api.state.cache?.size||ballot(get,api).records.length);
}
function active(get,calendar=globalThis.specialElectionCalendar){
 const api=calendar?.specialNight,state=api?.state;
 if(!state)return [];
 const tab=state.applied,{current,records}=ballot(get,api);
 const time=Number(get('electNightTime')),max=Number(get('electNightMaxTime'));
 const completed=!!state.skipped||max>0&&time>=max;
 const tabs=new Map();
 function include(office,stage,key='special-'+office+'-'+stage){
  if(['usSenate','usHouse'].includes(office)&&['general','primary'].includes(stage))tabs.set(key,{office,stage});
 }
 if(tab)include(tab.office,tab.stage,tab.key);
 for(const record of records)include(record.office,record.stage);
 if(state.cache?.entries)for(const [key,entry] of state.cache.entries()){
  const record=entry?.races?.[0]?.bmRecord;
  if(record&&current(record))include(record.office,record.stage,key);
 }
 const sources=new Map();
 let created=false;
 for(const [id,{office,stage}] of tabs){
  let entry=state.cache?.get?.(id);
  // listFor is Baconator's own constructor for the races that are on
  // this ballot. It does not switch tabs or change the game week.
  if(!entry&&typeof api.listFor==='function'&&records.some(r=>r.office===office&&r.stage===stage)){
   try{entry=api.listFor(office,stage);created=created||!!entry?.races?.length}catch{}
  }
  const table=tab?.key===id?get(office==='usHouse'?'electNightUSH':'electNightUSS'):null;
  for(const source of list(entry?.races||table?.elections)){
   if(!source||!source.bmRecord&&!entry&&!state.session)continue;
   if(source.bmRecord&&!current(source.bmRecord))continue;
   sources.set(source,office);
  }
 }
 // Bring any newly opened lists to the *current* cursor, even if paused.
 if(created&&typeof api.count==='function')try{api.count()}catch{}
 const out=[];
 for(const [source,type] of sources){
  for(const [key,party,cands] of publicGroups(source)){
   const item=read(get,source,type,key,party,cands,completed);
   if(item)out.push(item);
  }
 }
 return out;
}
module.exports={active,available,read,estimatedRows,publicGroups,countyMatrix,roundRows,nativeClock,heldWeek};
