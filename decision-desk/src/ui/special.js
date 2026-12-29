"use strict";
const { h,fmt }=require("./dom");
const source=require("../compat/special-results");

function collect(env,night){
    const out=source.active(env.get);
    if(!night || globalThis.specialElectionCalendar?.specialNight?.state?.session)return out;
    const time=env.time?.()??night.visibleTime?.()??night.lastTime;
    for(const type of ["usSenate","usHouse"]) {
        for(const r of night.racesByType?.get(type)||[]) {
            if(!r.special)continue;
            const board=night.board(r,time);
            const reported=board.reported.map(Math.round);
            const called=night.status(r,time)==="called";
            out.push({id:r.id,type,stateId:r.stateId,district:r.district,party:r.party,cands:r.cands,
                reported,counted:board.counted,done:board.done,total:reported.reduce((a,b)=>a+b,0),
                winner:called?r.analysis.winner:-1,rows:night.countyRows(r,time)});
        }
        for(const r of night.outsideOf?.(type,time)||[]) {
            if(!r.source || r.bound || r.source.bmRecord)continue;
            if(r.reported) {
                out.push({...r,total:r.countedVotes,counted:r.result?.counted||0,rows:r.publicRows||[],
                    winner:r.result?.called?r.result.index:-1});
            } else {
                const item=source.read(env.get,r.source,type,"cands",null,r.cands,r.result?.counted>=1,r);
                if(item)out.push(item);
            }
        }
    }
    return out;
}
const title = r => {
    const office=r.type==="usSenate"?r.stateId+" Senate":r.stateId+"–"+r.district+" House";
    return office+(r.party?" · "+(r.party==="D"?"Democratic":r.party==="R"?"Republican":"Open")+" primary":"");
};
const classOf = c => {
    const p=String(c.party||"").toUpperCase()[0];
    return p==="D"?"dd-text-d":p==="R"?"dd-text-r":"";
};
function leaders(item,values) {
    return item.cands.map((c,i)=>({c,v:values[i],i})).sort((a,b)=>b.v-a.v || a.i-b.i);
}
function render(items,view,change) {
    if(!items.length)return h("p",{class:"dd-empty"},"Waiting for special election returns.");
    const first=items.find(r=>r.id===view.race)||items.find(r=>r.stateId===view.state)||items[0];
    if(first.id!==view.race){view.race=first.id;view.county=null}
    const card=h("div",{class:"dd-special",dataset:{special:first.id}});
    if(items.length>1) card.appendChild(h("select",{class:"dd-select dd-special-selector","aria-label":"Special election",
        onchange:e=>{view.race=e.target.value;view.county=null;change()}},
        items.map(r=>h("option",{value:r.id,selected:first.id===r.id},title(r)))));
    const area=first.rows.find(r=>r.name===view.county);
    const volume=area?.inVotes??first.total;
    const current=area?.votes||first.reported;
    const info=area?.name||title(first);
    if(area)card.appendChild(h("button",{class:"dd-link dd-special-back",onclick:()=>{view.county=null;change()}},
        "‹ "+title(first)));
    const progress=area?.counted??first.counted;
    card.appendChild(h("div",{class:"dd-special-place"},
        h("strong",null,info), h("span",null,fmt.counted(progress)+" in")));
    card.appendChild(h("div",{class:"dd-dim"},fmt.int(volume)+" votes"+(area?.estimated?" · Estimated local vote":"")));
    card.appendChild(h("table",{class:"dd-table"},h("tbody",null,leaders(first,current).map(({c,v,i})=>
        h("tr",null,h("td",{class:classOf(c)},c.name,!area&&first.winner===i?" ✓":""),
            h("td",{class:"dd-num"},fmt.int(v)),h("td",{class:"dd-num"},volume?fmt.pct(v/volume):"—"))))));
    if(area)return card;
    if(!first.rows.length){
        card.appendChild(h("div",{class:"dd-note"},"No local breakdown for this ballot."));
        return card;
    }
    const estimated=first.rows.some(r=>r.estimated);
    card.appendChild(h("div",{class:"dd-section-title"},estimated?"Est. vote by county":"County returns"));
    const rows=first.rows.slice().sort((a,b)=>a.name.localeCompare(b.name));
    card.appendChild(h("table",{class:"dd-table dd-special-counties"},
        h("thead",null,h("tr",null,h("th",null,"County"),h("th",{class:"dd-num"},"In"),h("th",null,"Leader"),h("th",{class:"dd-num"},"Votes"))),
        h("tbody",null,rows.map(row=>{
            const [a,b]=leaders(first,row.votes), ahead=a.v>(b?.v||0);
            const name=row.name.replace(/ County$/i,"")+(row.part?" (part)":"");
            return h("tr",{dataset:{county:row.name},onclick:()=>{view.county=row.name;change()}},
                h("td",null,h("button",{class:"dd-link"},name)),
                h("td",{class:"dd-num"},fmt.counted(row.counted)),
                h("td",{class:ahead?classOf(a.c):"dd-dim"},ahead?a.c.name.split(" ").at(-1):row.inVotes?"Tied":"—"),
                h("td",{class:"dd-num"},fmt.int(row.inVotes)));
        }))));
    return card;
}
module.exports={available:source.available,collect,render,title};
