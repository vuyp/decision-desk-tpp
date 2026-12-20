"use strict";
// Read the already loaded map's *visible* primary returns. Count labels and
// candidate order can differ across mods, so join by ID, then unique name.
// Reject half-populated snapshots and earlier/later batches as a whole.
const normal = text => String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const identity = c => String(c?.id ?? c?.candidateId ?? "");
const vote = v => Number.isFinite(+v) && +v >= 0 ? Math.round(+v) : -1;

function align(candidates, row) {
    if(!Array.isArray(row) || row.length !== candidates.length) return null;
    const seen = new Set();
    const matches = [];
    for(const c of candidates) {
        const id = identity(c), name = normal(c.name);
        const exact = id && row.filter(q => identity(q) === id);
        const options = exact?.length === 1 ? exact : row.filter(q =>
            q && (!id || !identity(q) || id === identity(q)) && name && normal(q.name) === name);
        if(options.length !== 1 || !options[0] || seen.has(options[0])) return null;
        seen.add(options[0]);
        matches.push(options[0]);
    }
    return matches;
}

function provider() {
    // Do not load a mod, mutate its config, or depend on its directory name.
    try {
        const cache = require.cache || {};
        for(const key of Object.keys(cache)) {
            if(!/(?:^|[\\/])primary-counties\.js$/i.test(key)) continue;
            const api = cache[key]?.exports;
            if(typeof api?.buildPrimaryCountyResults === "function") return api;
        }
    } catch { /* optional map mod */ }
    return null;
}
const snapshots = new WeakMap();
function primaryRows(race, totals, rows, done, options = {}) {
    if(!race?.party || race.district != null || !["usSenate","governor","president"].includes(race.type) ||
       !Array.isArray(rows) || !rows.length || !Array.isArray(totals) || !totals.some(n=>n>0) || race.cands.length !== totals.length) return rows;
    const state = race.stateId, party = race.party;
    try {
        const signature = totals.map(vote).join(",") + ":" + done;
        let cache = snapshots.get(race);
        const old = cache?.get(signature);
        if(old && old.length === rows.length && old.every((r,i)=>r.name === rows[i].name)) return old;
        if(options.review) return rows;
        const api = options.provider || provider();
        if(!api) return rows;
        const result = api.buildPrimaryCountyResults(state,party,race.type);
        if(!result || result.stateId !== state || result.party !== party || result.counties?.length !== rows.length) return rows;
        const parent = align(race.cands,result.cands);
        if(!parent || !parent.every((c,i)=>vote(c.currentVotes) === vote(totals[i]))) return rows;
        const groups = new Map(result.counties.map(c=>[normal(c.name),c]));
        if(groups.size !== rows.length) return rows;
        const count = Array(totals.length).fill(0);
        const changed = [];
        for(const row of rows) {
            const key = normal(row.name);
            const county = groups.get(key);
            if(!county) return rows;
            groups.delete(key);
            const match = align(race.cands, county.cands);
            if(!match) return rows;
            const votes = match.map(c=>vote(c.currentVotes));
            if(votes.some(x=>x<0)) return rows;
            const inside = votes.reduce((n,x,i)=>{count[i]+=x;return n+x},0);
            // Never put early votes into a county whose polls are open.
            if(!done && ((inside && options.closed?.(row) === false) || row.suspect)) return rows;
            const remaining = Number.isFinite(row.outVotes) ? row.outVotes : Number(row.total) - row.votes.reduce((s,v)=>s+v,0);
            const expected = done ? inside : inside + Math.max(0, Math.round(remaining) || 0);
            const counted = done ? 1 : expected ? Math.min(1,inside/expected) : 0;
            changed.push({...row,votes,total:expected,inVotes:inside,outVotes:expected-inside,
                counted,done:!!done || !!row.done && inside===expected, mapPrimary:true});
        }
        if(count.some((v,i)=>v!==vote(totals[i]))) return rows;
        if(!cache) snapshots.set(race, cache=new Map());
        cache.set(signature,changed);
        if(cache.size>64) cache.delete(cache.keys().next().value);
        return changed;
    } catch { return rows; }
}

// Some special elections are tallied by the calendar mod itself. A county
// is usable only if the winners and totals are from this exact ballot.
function reportedRows(source, key, cands, totals, finished) {
    const list = source?.counties;
    if(!Array.isArray(list) || !list.length || !cands?.length || !Array.isArray(totals) || totals.length !== cands.length) return [];
    const seen = new Set(), sum = Array(cands.length).fill(0), rows = [];
    for(const county of list) {
        const name = county?.name, code = normal(name);
        if(!code || seen.has(code)) return [];
        seen.add(code);
        const group = key && key!=="cands" ? county[key] : county;
        const candidates = align(cands,group?.cands);
        if(!candidates) return [];
        const votes = candidates.map(c=>vote(finished ? c.votes ?? c.currentVotes ?? 0 : c.currentVotes ?? 0));
        if(votes.some(v=>v<0)) return [];
        const actual = votes.reduce((n,x,i)=>{sum[i]+=x; return n+x},0);
        const total = finished ? actual : Math.max(actual,candidates.reduce((s,c)=>s+Math.max(0,vote(c.votes)),0));
        const done = finished || total>0 && actual===total;
        rows.push({name,index:rows.length,votes,inVotes:actual,total,outVotes:total-actual,done,
            counted:done?1:total?actual/total:0,nextTime:null,later:null});
    }
    // The calendar and the game sometimes round independently. Correct a
    // small difference across already reporting counties, at most one
    // ballot per row per candidate. Never seed an unreported county.
    for(let i=0;i<sum.length;i++) {
        const difference=vote(totals[i])-sum[i];
        if(!difference)continue;
        if(Math.abs(difference)>Math.ceil(rows.length/2))return [];
        const sign=Math.sign(difference);
        const available=rows.filter(r=>r.votes[i]>0 && (sign<0 || !r.done))
            .sort((a,b)=>b.votes[i]-a.votes[i]||a.index-b.index);
        if(available.length<Math.abs(difference))return [];
        for(let j=0;j<Math.abs(difference);j++) {
            const r=available[j];
            r.votes[i]+=sign;
            r.inVotes+=sign;
            r.total=finished?r.inVotes:Math.max(r.inVotes,r.total);
            r.outVotes=r.total-r.inVotes;
            r.done=finished || r.total>0 && r.outVotes===0;
            r.counted=r.done?1:r.total?r.inVotes/r.total:0;
            r.adjusted=true;
        }
    }
    return rows;
}
module.exports = {align, primaryRows, reportedRows};
