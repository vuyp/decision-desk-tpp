"use strict";
// The full district totals live in the game's own archive. Keep enough of
// the election's geography to display *those* seats on a later map. Avoid
// retaining an entire mutable atlas or references to today's electorate.
const { hashString } = require("../util/rng.js");
const keep = 24;
const array = x => Array.isArray(x) ? x : [];
function snapshot(store, records, state, year, names) {
    const src=records?.[state], p=src?.plan;
    if(!store || !src?.spec || !p?.assign || !p.n || !p.parts?.length || p.parts.length!==names.length) return;
    const maps=store.houseMaps ||= {};
    const seasons=store.houseYears ||= {};
    const plan={n:p.n, how:p.how, year:p.year, voted:p.voted, assign:p.assign, parts:p.parts, census:p.census};
    const map={key:src.key, spec:src.spec, plan, names};
    const encoded=JSON.stringify(map);
    const id=state+"-"+hashString(encoded).toString(36)+"-"+encoded.length;
    // Every vintage is stored once, including in states that never redraw.
    if(!maps[id])maps[id]=JSON.parse(encoded);
    const edition=seasons[year] ||= {};
    if(edition[state]?.map !== id)edition[state]={map:id};
    for(const old of Object.keys(seasons).map(Number).sort((a,b)=>b-a).slice(keep))delete seasons[old];
    const live=new Set(Object.values(seasons).flatMap(rows=>Object.values(rows).map(r=>r.map)));
    for(const key of Object.keys(maps))if(!live.has(key))delete maps[key];
}
function capture(store,night,time,getRows) {
    if(!store?.houseYears || !night || !night.isComplete(time) || typeof getRows!=="function")return 0;
    const book=store.houseYears[night.year];
    if(!book)return 0;
    let saved=0;
    for(const race of night.racesByType.get("usHouse") || []) {
        const record=book[race.stateId], map=store.houseMaps?.[record?.map];
        if(!map || race.party || race.stage!=="general" || !race.district || !race.timeline || race.outside || race.rankedChoice)continue;
        const expected=night.board(race,time).reported.map(Math.round);
        if(!expected.some(x=>x>0))continue;
        const source=getRows(race);
        if(!source?.length) continue;
        const sum=expected.map(()=>0), cells=[], used=new Set();
        for(const area of source) {
            const {unit,name,votes}=area;
            if(!Number.isInteger(unit) || used.has(unit) || map.names[unit]!==name || votes.length!==expected.length)break;
            const part=map.plan.parts[unit], seat=+race.district-1;
            if(part!==seat && !array(part).some(piece=>piece[0]===seat))break;
            if(!votes.every(n=>Number.isSafeInteger(n)&&n>=0))break;
            votes.forEach((n,j)=>sum[j]+=n);
            cells.push([unit,...votes]);used.add(unit);
        }
        if(cells.length!==source.length||!expected.every((n,i)=>n===sum[i]))continue;
        const district=record.seats ||= {};
        district[race.district]={people:race.cands.map(c=>[c.id??null,c.name]), cells};
        saved++;
    }
    return saved;
}
module.exports={snapshot,capture};
