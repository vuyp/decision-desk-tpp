"use strict";
/*
 * The game's U.S. House roster still contains sitting members until the
 * next Congress is seated, even where reapportionment reduces a delegation.
 * Separate their new district numbers without changing their district maps,
 * offices, careers, party affiliations, or any previously recorded contest.
 */
const {assignment}=require("../engine/districts/layout.js");
const {F, isPerson, idOf}=require("./people.js");
const valid=(n,count)=>Number.isInteger(n)&&n>=1&&n<=count;

// Approximate shared constituents using county shares on the two plans.
// Where both maps split a county, value at most the smaller share.
function connection(oldNumber, district, record) {
    const prev=record?.prev, next=record?.plan;
    if(!prev?.parts || !next?.parts || prev.parts.length!==next.parts.length)return 0;
    const fraction=(part,id)=>{
        if(Number.isInteger(part))return part===id-1?1:0;
        const p=Array.isArray(part)?part.find(pair=>pair?.[0]===id-1):null;
        return p && Number.isFinite(p[1]) ? p[1] : 0;
    };
    let overlap=0, total=0;
    for(let i=0;i<next.parts.length;i++){
        const old=fraction(prev.parts[i],oldNumber);
        if(!(old>0)) continue;
        const pop=+next.census?.[i] || +record.spec?.pops?.[i] || 1;
        total+=pop*old;
        overlap+=pop*Math.min(old,fraction(next.parts[i],district));
    }
    return total?overlap/total:0;
}

function resolve(members, count, before, record, playerId) {
    if(!Number.isSafeInteger(count) || count<1 || count>435 || !members.length || members.length>435)return [];
    const taken=new Map();
    for(const m of members){
        const n=Number(m[F.district]);
        if(valid(n,count))taken.set(n,(taken.get(n)||0)+1);
    }
    const few=Math.floor(members.length/count), max=Math.ceil(members.length/count);
    if(taken.size===Math.min(count,members.length)&&[...taken.values()].every(n=>n>=few&&n<=max))return [];

    // The player's identity and the game's chosen home district are fixed.
    // Extra columns exist only where there are fewer seats than incumbents.
    const pinned=members.find(m=>playerId!=null && String(idOf(m))===String(playerId));
    if(pinned && !valid(Number(pinned[F.district]),count))return [];
    const others=members.filter(m=>m!==pinned);
    const choices=[];
    for(let round=0;round<max;round++)for(let n=1;n<=count;n++){
        if(!round&&pinned&&Number(pinned[F.district])===n)continue;
        choices.push({n,round});
    }
    const size=choices.length;
    const cost=Array.from({length:size},(_,i)=>{
        const m=others[i];
        if(!m)return choices.map(()=>0);
        const old=Number(before?.get(idOf(m))||m[F.district])||0;
        const current=Number(m[F.district]);
        const fits=new Map();
        return choices.map(({n,round})=>{
            if(!fits.has(n))fits.set(n,connection(old,n,record));
            // Fill every vacant district before pairing anybody. Minimise
            // changes, then prefer old constituents and the former number.
            return round*(size+1)*1000000+(n===current?0:10000)
                +Math.round(900*(1-fits.get(n)))+(n===old?0:Math.min(80,Math.abs((old||0)-n)+2));
        });
    });
    const seats=assignment(cost);
    return others.map((person,i)=>({person,district:choices[seats[i]].n}))
        .filter(change=>change.district!==Number(change.person[F.district]));
}

function protection(env,settings) {
    const previous=new Map();
    const enabled=()=>settings.get("separateIncumbents")===true;
    const holders=id=>(env.get("usHouse")||[]).filter(r=>isPerson(r)&&String(r[F.state]).toUpperCase()===id && idOf(r)!=null);
    const remember=id=>{
        if(!enabled())return;
        if(!id){
            previous.clear();
            for(const stats of env.states())if(stats.id) remember(String(stats.id).toUpperCase());
        } else previous.set(id,new Map(holders(id).map(c=>[idOf(c),c[F.district]])));
    };
    function apply(id) {
        if(!enabled()||!id)return 0;
        const list=env.state(id)?.usHouseDistricts;
        if(!Array.isArray(list)||!list.length)return 0;
        const members=holders(id);
        if(new Set(members.map(c=>idOf(c))).size!==members.length)return 0;
        const record=env.nation()?._executiveGlobalModData?.["decision-desk"]?.districts?.states?.[id];
        const fixes=resolve(members,list.length,previous.get(id),record,env.playerId());
        for(const {person,district} of fixes)person[F.district]=district;
        return fixes.length;
    }
    function complete(){
        if(enabled())for(const id of previous.keys())apply(id);
        previous.clear();
    }
    return {remember,apply,complete,reset:()=>previous.clear()};
}
module.exports={protection,resolve};
