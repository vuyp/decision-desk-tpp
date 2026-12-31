'use strict';
// Better Maps 0.6.0 moved several functions that the Framework integration
// used to find by their neighbours. Work only on the registered module and
// the matching local Framework patch. Don't touch the loader or either file.
const once=(text,anchor,replacement)=>{
 const at=text.indexOf(anchor);
 if(at<0||text.indexOf(anchor,at+anchor.length)!==-1)throw Error('Expected one '+anchor.trim().split('\n')[0].slice(0,55));
 return text.slice(0,at)+replacement+text.slice(at+anchor.length);
};
function attach(text,block,from,upTo,until=upTo){
 const at=block.replace.indexOf(from),end=block.replace.indexOf(until,at);
 if(at<0||end<=at)throw Error('Unknown Framework patch');
 return once(text,upTo,block.replace.slice(at,end)+upTo);
}
function repair(raw,blocks) {
 let text=raw.replace(/\r\n/g,'\n');
 for(const {find,replace} of blocks) {
  const pos=text.indexOf(find);
  if(pos>=0&&text.lastIndexOf(find)===pos){text=once(text,find,replace);continue}
  if(text.includes(replace))continue;
  if(replace.includes('const syncSpecialSenateInsets =')){
   text=attach(text,{replace},'    let senateRegularView', '    const renderMap = (canvasElem,');
  }else if(replace.includes('const updateMapInner =')){
   text=attach(text,{replace},'    const updateMap = (...args)', '    const updateMap = (svgMap,', '    const updateMapInner = (svgMap,');
   text=once(text,'    const updateMap = (svgMap,','    const updateMapInner = (svgMap,');
  }else if(replace.includes('const getCountyMarginColour =')){
   text=attach(text,{replace},'    const YAPMS_MARGIN_BANDS', '    const getElectionMarginColour = (baseColour,');
   text=once(text,'    const getElectionMarginColour = (baseColour, margin) => {\n        const normalizedMargin = normalizeElectionMargin(margin);',
      '    const getElectionMarginColour = (baseColour, margin) => {\n        const normalizedMargin = normalizeElectionMargin(margin);\n        const palette = getYapmsMarginColour(baseColour, normalizedMargin);\n        if(palette)return palette;');
  }else if(replace.includes('globalThis.baconatorOpenElectionPanel =')){
   // There are two creation paths in 0.6. Both refer to the same button.
   text=text.split('button.id = "bm-msnbc-election-btn";\n'+find).join('button.id = "bm-msnbc-election-btn";\n'+replace);
  }
 }
 for(const key of ['syncSpecialSenateInsets','syncSpecialSenateProgress','getCountyMarginColour','updateMapInner','renderNationalSenateTooltip']){
  if(!text.includes('const '+key+' ='))throw Error('Missing map function '+key);
 }
 return text;
}
module.exports={once,repair};

const ID='better-maps-nbc';
const KEY=Symbol.for('vuyp.tpp.maps');
const STORE='tpp:vuyp:maps:v1';
const path=require('path'),fs=require('fs');
const special=require('./compat/special-results');
const registry=()=>globalThis.Executive?.mods?.registry;
const current=()=>globalThis.Executive?.mods?.[KEY];
const prefers=key=>current()?.settings[key]==='maps';
function read(name){
 try{return (0,eval)(name)}catch{return undefined}
}
function preference(){
 // Respect an existing manual-open choice until the player changes it.
 let opening='native';
 try{if(JSON.parse(localStorage.getItem('tpp:big-board:1'))?.auto===false)opening='maps'}catch{}
 const fallback={opening,specialOpening:opening};
 try{
  const value=JSON.parse(localStorage.getItem(STORE));
  if(value&&typeof value==='object'&&!Array.isArray(value))return {...fallback,...value};
 }catch{}
 return fallback;
}
function loaded(entry,name='main.js'){
 if(!entry?._modPath)return;
 const file=path.resolve(entry._modPath,name);
 return require.cache[file]||Object.values(require.cache).find(m=>m?.filename===file);
}

// A legacy Framework patch scales a special to the regular race's turnout.
// Feed the map a read-only snapshot instead. Election results in the game
// and the arrays used by the other desks must never be rescaled.
function senateView(){
 const cache=new WeakMap(),snapshots=new WeakSet();
 const list=()=>{
  const actual=globalThis.specialElectionCalendar?.getSenateRaces?.()||read('electNightUSS')?.elections;
  if(!Array.isArray(actual))return [];
  const night=globalThis.DecisionDesk?.controller?.night?.();
  const time=Number(read('electNightTime'))||0;
  return actual.map(race=>{
   if(!race?.cands?.length||race.bmRecord||race.pcRunoff||race.cands[0]?.updates?.length&&!race.bmPrepared)return race;
   const previous=cache.get(race);
   if(previous&&previous.time===time&&previous.night===night&&previous.called===previous.contest?.called)return previous.copy;
   const state=String(race.state||'').toUpperCase();
   const contest=night?.racesByType?.get('usSenate')?.find(r=>r.special&&r.source===race);
   const sched=read('allStElectData')?.find(x=>x?.id===state);
   let reported,rows,winner,done;
   if(contest){
    const board=night.board(contest,time);
    reported=board.reported.map(Math.round);done=board.done;
    rows=night.countyRows(contest,time);
    winner=night.status(contest,time)==='called'?contest.analysis.winner:-1;
   }else{
    const max=Number(read('electNightMaxTime'))||500;
    const snapshot=night?.externalCount?.(race,'usSenate',race.cands,time)||
     special.read(read,race,'usSenate','cands',null,race.cands,time>=max,{},special.nativeClock(sched,time,max));
    if(!snapshot)return race;
    ({reported,rows,winner,done}=snapshot);
   }
   const named=new Map(rows.map(r=>[r.name,r]));
   const cands=race.cands.map((c,i)=>({...c,currentVotes:reported[i],pW:i===winner}));
   const cursor=new Map((sched?.counties||[]).map(co=>[co.name,co.indx]));
   const counties=(race.counties||[]).map(co=>{
    const row=named.get(co.name);
    return {...co,cands:(co.cands||[]).map((c,i)=>{
     const col=cands.findIndex(q=>c.id!=null&&q.id===c.id||q.name===c.name);
     const currentVotes=row?.votes[col<0?i:col]||0;
     // The new county panel reads a share at the current step, whereas
     // the inset reads a vote count. Publish both from this same snapshot.
     const k=Number(cursor.get(co.name));
     const updates=[];
     if(Number.isInteger(k)&&k>=0)updates[k]=c.votes>0?Math.min(1,currentVotes/c.votes):0;
     return {...c,currentVotes,updates:updates.length?updates:undefined};
    })};
   });
   const totalCurrVotes=reported.reduce((a,b)=>a+b,0);
   const totalVotes=cands.reduce((n,c)=>n+Math.round(Number(c.votes)||0),0);
   const copy={...race,cands,counties,totalVotes,totalCurrVotes,pW:winner>=0,bmPrepared:true,bmCountFinished:done};
   snapshots.add(copy);
   cache.set(race,{night,time,contest,called:contest?.called,copy});
   return copy;
  });
 };
 return {list,has:row=>snapshots.has(row)};
}
function senateProxy(original,view){
 return new Proxy(original,{get(target,prop){
  if(typeof prop!=='string')return undefined;
  const same=view.list().filter(r=>r?.state?.toLowerCase()===prop.toLowerCase());
  if(!same.length)return target[prop];
  const n=same.length>1?globalThis.bmSenateRaceIndexFor?.(prop.toLowerCase()):0;
  return same[n]||same[0];
 }});
}

// Only the two hooks that consume a Senate race need to know about the
// snapshot. Keep the Framework's inset shapes, labels and click handling.
function preserveVotes(text){
 text=text.replaceAll('globalThis.specialElectionCalendar?.getSenateRaces?.() || electNightUSS.elections || []','integration.senate.list()');
 // The 0.6 state page reads the race again after the map callback has
 // returned, when the Framework's temporary county flag is already clear.
 text=once(text,'if(senateCountyView) return selectedCountyRaceIsSpecial',
  'if(senateCountyView || (onCountyMap && lastMapElectionType === "usSenate" && stateKey === String(activeMap).toLowerCase())) return selectedCountyRaceIsSpecial');
 const caption='electionType: senateOverviewType, office: getOverviewLabels().office,';
 if(text.includes(caption))text=once(text,caption,caption.replace('getOverviewLabels().office',
  'senateOverviewType === "usSenate" && onCountyMap && integration.senate.has(getStatewideRaceForMap(senateOverviewType,activeMap)) ? "Senate Special Election" : getOverviewLabels().office'));
 const mark='const panelIndex = Number(options?.panelIndex ?? 1);';
 text=once(text,mark,mark+`
        if(integration.senate.has(secondRace)){
            updateSecondSenateRacePanel(secondRace, secondRace.totalVotes ? secondRace.totalCurrVotes/secondRace.totalVotes : 0, panelIndex);
            return;
        }`);
 const target='newCandObj.currentVotes = !countyElectData ?';
 return once(text,target,'newCandObj.currentVotes = integration.senate.has(currentStateRace) ? candObj.currentVotes : !countyElectData ?');
}

// Executive discovers every mod before calling any init function. The
// standard folder order puts Better Maps first. Prepare here at discovery
// and retry at init for players who renamed a folder.
function prepare(){
 const mods=globalThis.Executive?.mods,reg=mods?.registry,entry=reg?.[ID];
 if(!entry||mods[KEY])return;
 const v=entry.version;
 if(+v?.major!==0||+v?.revision!==0)return;
 // 0.5.0 is the baseline. Its Framework patch works as shipped. Only
 // share the opening view, never carry over a 0.6 simulator choice.
 if(+v.minor===5){
  if(reg['election-big-board']){
   const {opening,specialOpening}=preference();
   mods[KEY]={classic:true,ready:true,settings:{opening,specialOpening}};
  }
  return;
 }
 if(+v.minor!==6)return;
 const state={settings:preference(),ready:false,offices,runoff};
 const frame=reg['ontari-framework'];
 const patch=loaded(frame,'better-maps-patch.js')?.exports;
 const report=patch?.report?.()?.files?.['main.js'];
 const broken=report?.missing?.includes(6240);
 const owner=loaded(entry);
 if(!owner||owner.exports!==entry.exports)return;
 mods[KEY]=state;
 try{
  // With no conflicting simulator, the installed initializer is sufficient.
  // A newer Framework that already matches the map owns its own fixes.
  if(broken||!report&&(reg['ontari-staggered-primaries']||reg['ontari-statewide-executive']||reg['ontari-special-elections'])){
   const file=owner.filename;
   let text=fs.readFileSync(file,'utf8');
   const senate=senateView();
   const proxies=loaded(entry,'proxies.js')?.exports;
   if(broken){
    const local=path.join(path.dirname(loaded(frame).filename),'patches','better-maps.json');
    const data=JSON.parse(fs.readFileSync(local,'utf8'));
    // If either local file has also been edited, use the undivided
    // Better Maps module rather than leaving calls with no definitions.
    try{text=preserveVotes(repair(text,data.files['main.js']))}
    catch(error){state.plain=true;console.warn('[Election maps] Keeping stock Better Maps',error)}
   }
   const marker='const runModInitStage = (stage, callback) => {';
   text=once(text,marker,marker+' if (integration.skip(stage)) return;');
   const integration={senate,skip(stage){
    if(stage==='house-night-install')return !!reg['decision-desk']&&!prefers('house');
    if(['statewide-offices-install','statewide-office-gameplay-install'].includes(stage))
     return !!reg['ontari-statewide-executive']&&!prefers('statewide');
    if(['primary-runoffs-install','primary-runoff-night'].includes(stage))
     return !!reg['ontari-staggered-primaries']&&!prefers('calendar');
    if(['special-election-night-install','special-election-night-layers'].includes(stage))
     return !!reg['ontari-special-elections']&&!prefers('specials');
    return false;
   }};
   // Use the registered local module's require and path, so its own assets,
   // settings and save data stay under its ID. No global compiler hooks.
   const run=require('vm').compileFunction(text,['exports','require','module','__filename','__dirname','integration'],{filename:file});
   const next={exports:{}};
   run(next.exports,owner.require.bind(owner),next,file,path.dirname(file),integration);
   if(typeof next.exports?.init!=='function')throw Error('Missing Better Maps initializer');
   if(broken&&!state.plain&&proxies?.usSenate)proxies.usSenate=senateProxy(proxies.usSenate,senate);
   Object.assign(entry.exports,next.exports);
   state.adapted=true;
  }
  state.ready=true;
 }catch(err){
  state.settings={};
  console.warn('[Election maps] Unsupported map integration',err);
  return;
 }
 // Only an explicit change of provider can opt out of either simulator.
 // Do it before registration. Never change a mod folder, config or save.
 function exclusive(key,id,api){
  const other=reg[id];
  if(!state.adapted||!prefers(key)||!other?.exports?.init)return;
  const owned=globalThis[api];
  other.exports.init=()=>{
   if(owned&&globalThis[api]===owned)delete globalThis[api];
  };
 }
 exclusive('statewide','ontari-statewide-executive','lieutenantGovernor');
 exclusive('calendar','ontari-staggered-primaries','primaryCalendar');
}
function install(){
 prepare();
 const state=current(),reg=registry();
 if(!state?.ready||state.options)return;
 state.options=true;
 require('./maps-settings').install(state,STORE,preference,reg);
 if(state.classic)return;
 // On installations without the Framework use the House controller's
 // existing visibility test. The underlying state map stays available.
 if(reg['decision-desk']&&!prefers('house')&&globalThis.bmHouseNightTools){
  globalThis.bmHouseNightTools.isHouseTabOpen=()=>false;
 }
}


// The map's general panel exposes native-shaped races. For a primary,
// pass each already-decided candidate group through the same live reader.
// Keep its projection cache separate from the actual general election.
function primaryOffices(api,ui,year,week){
 if(typeof api.listRaces!=='function'||typeof ui.getLiveRace!=='function')return [];
 const choices=[];
 for(const seat of api.listRaces(year)||[]){
  const {primary,state,office:type}=seat;
  if(!primary?.decided||+seat.year!==year||+api.getStatePrimaryWeek(state)!==week)continue;
  for(const party of ['D','R','N']){
   const field=primary[party],areas=primary.counties?.[party];
   if(!field?.length||!areas?.length)continue;
   const id=seat.id+'|'+party,slots=party==='N'?(primary.electedOutright?1:primary.advance||2):1;
   const live=ui.getLiveRace({id:slots>1?id+'|board':id,state,office:type,nominees:field.map(c=>c.id),
    incumbentId:seat.incumbentId,general:{computed:true,winnerId:field[0].id,counties:areas,reportingSkew:primary.reportingSkew}});
   if(!live?.counties?.length)continue;
   const info=field.map(candidate=>{
    const character=api.getCharacter(candidate.id);
    return {id:candidate.id,name:api.getCharacterName(character),party:api.getCharacterParty(character),
     caucus:api.getCharacterCaucus(character),incumbent:String(seat.incumbentId)===String(candidate.id)};
   });
   if(info.some(x=>!x.name))continue;
   const counties=live.counties.map(row=>{
    const byId=new Map(row.cands.map(c=>[String(c.id),c]));
    return {name:row.name,cands:info.map(c=>{
     const item=byId.get(String(c.id));
     return {id:c.id,name:c.name,votes:item?.final||0,currentVotes:item?.votes||0};
    })};
   });
   const cands=info.map((person,i)=>({...person,win:i<slots,
    votes:counties.reduce((a,c)=>a+c.cands[i].votes,0),currentVotes:counties.reduce((a,c)=>a+c.cands[i].currentVotes,0)}));
   const race={state,cands,counties,week,bmOffice:type,pW:slots>1?live.final:live.projected};
   choices.push({race,type,state,stateId:state,party,key:'bm-'+id,stage:'primary',week,label:api.data.OFFICES[type].short});
  }
 }
 return choices;
}

// A plurality is not a nomination if the map has already scheduled
// a runoff. Match both candidate IDs in the actual contest first.
function runoff(year,type,state,district,party,candidates){
 const api=globalThis.bmPrimaryRunoffs;
 if(!api?.getRecord||!['D','R'].includes(party)||!candidates?.length)return null;
 try{
  const key=[year,type,state,...(type==='usHouse'?[+district]:[]),party].join('-');
  const record=api.getRecord(key);
  if(!record||record.kind!=='runoff'||!api.getRunoffMarkState(record)||record.finalists?.length!==2)return null;
  const slots=record.finalists.map(id=>candidates.findIndex(c=>c.id!=null&&String(c.id)===String(id)));
  if(slots.includes(-1)||slots[0]===slots[1])return null;
  return {slots,runoff:true,week:api.getRunoffWeek?.()||null,threshold:+record.threshold/100||.5};
 }catch{return null}
}

// These are the same snapshots the Better Maps results panel is showing.
// Never run an election just to populate a display or mix two slates.
function offices(year,week){
 const api=globalThis.bmStatewideOffices,ui=globalThis.bmStatewideOfficesUi;
 if(!api||!ui?.getPanelRaces||globalThis.specialElectionCalendar?.specialNight?.state?.session)return [];
 if(globalThis.lieutenantGovernor?.elections&&!prefers('statewide'))return [];
 const result=[];
 try{
  if(!api.isElectionNightOpen()||+year!==+api.getYear()||+week!==+api.getWeek())return [];
  if(+week!==+api.ELECTION_WEEK)return primaryOffices(api,ui,+year,+week);
  for(const type of api.data.OFFICE_ORDER){
   for(const ballot of ui.getPanelRaces(type)||[]){
    const stateId=ballot.stateCode||ballot.state;
    if(!/^[A-Z]{2}$/.test(stateId)||!ballot.cands?.length||!ballot.counties?.length)continue;
    const race={...ballot,state:stateId,district:null};
    result.push({race,type,stage:'general',party:null,stateId,state:stateId,week:+week,
     label:api.data.OFFICES[type].short,key:'bm-'+stateId+'-'+type});
   }
  }
 }catch(error){
  const state=current();
  if(state&&!state.warned){state.warned=true;console.warn('[Election maps] Statewide returns unavailable',error)}
 }
 return result;
}
module.exports={prepare,install,prefers,current,repair,offices,runoff};
