/* Decision Desk – engine/districts/tally.js
   A statewide race, counted by congressional district.

   The game counts a race for President, Senator or Governor county by county. A district that is made of
   whole counties simply gets those counties' votes. A county that is shared between districts has to be
   divided, and not evenly: the part of Harris County that sits in a safely Democratic Houston seat did not
   vote like the part that sits in a Republican suburban one. So every part of a shared county is given its
   share of the county's votes according to

       how many of the county's people live in it, and
       how its party make-up differs from the county's as a whole,

   where the make-up of the parts is made to agree with both things the game does say: the make-up of each
   county, and the make-up of each district. A candidate's votes in a county always add up, to the vote, to
   what the game counted there – nothing is created or lost by looking at the same votes by district.

   A plan's "parts" are kept as plain data: parts[county] = [{ district, share, dem, rep }] – the share of
   the county's people in that district and the part's own Democratic and Republican shares when the lines
   were drawn (independents are the rest).

   Pure. */

"use strict";

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/* The parts of a plan, from the mesh it was drawn on. */
const partsOf = (mesh, data, assign) => {
    const tables = mesh.counties.map(() => new Map());
    for(let unit = 0; unit < assign.length; unit += 1) {
        const district = assign[unit];
        if(district < 0) continue;
        const table = tables[mesh.units[unit].county];
        const entry = table.get(district) || { district, share: 0, pop: 0, dem: 0, rep: 0, cells: 0 };
        entry.share += mesh.units[unit].share;
        entry.pop += data.pop[unit]; entry.dem += data.dem[unit]; entry.rep += data.rep[unit];
        entry.cells += 1;
        table.set(district, entry);
    }
    return tables.map((table, county) => {
        const list = Array.from(table.values()).sort((a, b) => a.district - b.district);
        const whole = list.length === 1;
        return list.map(entry => ({
            district: entry.district,
            share: whole ? 1 : Math.round(entry.share * 1e5) / 1e5,
            dem: entry.pop > 0 ? Math.round(1e4 * entry.dem / entry.pop) / 1e4 : 0,
            rep: entry.pop > 0 ? Math.round(1e4 * entry.rep / entry.pop) / 1e4 : 0,
            cells: entry.cells, of: mesh.countyUnits[county].length
        }));
    });
};

/* The make-up of every part today: start from what the parts were when the lines were drawn, then bring
   them into line with the counties (exactly) and the districts (as nearly as the counties allow) as the
   game has them now.
     parts       as above
     counties    [{ pop, demPop, repPop, indPop }] in the plan's county order
     districts   [{ demPop, repPop, indPop }] by district index (may be null to skip that side)
   Returns mix[county] = [{ district, people, dem, rep, ind }] with people per part and shares that sum to 1. */
const calibrate = (parts, counties, districts) => {
    const rows = [];
    const byCounty = parts.map((list, county) => {
        const info = counties[county] || {};
        const pop = Math.max(0, Number(info.pop) || 0);
        let d = Math.max(0, Number(info.demPop) || 0), r = Math.max(0, Number(info.repPop) || 0), i = Math.max(0, Number(info.indPop) || 0);
        const sum = d + r + i;
        if(sum > 0) { d /= sum; r /= sum; i /= sum; } else { d = 0.4; r = 0.4; i = 0.2; }
        const shareSum = list.reduce((total, part) => total + part.share, 0) || 1;
        return list.map(part => {
            const pd = clamp(part.dem, 0.001, 0.995), pr = clamp(part.rep, 0.001, 0.995 - pd + 0.001);
            const row = { county, district: part.district, people: pop * part.share / shareSum, mix: [pd, pr, Math.max(0.001, 1 - pd - pr)], target: [d, r, i] };
            rows.push(row);
            return row;
        });
    });
    const normalise = row => { const total = row.mix[0] + row.mix[1] + row.mix[2] || 1; row.mix[0] /= total; row.mix[1] /= total; row.mix[2] /= total; };
    /* One round of bringing every county's parts into line with the county; returns how far off the worst
       county was before it. */
    const fitCounties = () => {
        let worst = 0;
        byCounty.forEach(list => {
            if(!list.length) return;
            const sums = [0, 0, 0];
            let people = 0;
            list.forEach(row => { people += row.people; for(let c = 0; c < 3; c += 1) sums[c] += row.people * row.mix[c]; });
            if(!(people > 0)) return;
            for(let c = 0; c < 3; c += 1) worst = Math.max(worst, Math.abs(sums[c] / people - list[0].target[c]));
            list.forEach(row => {
                for(let c = 0; c < 3; c += 1) row.mix[c] = sums[c] > 0 ? row.mix[c] * (row.target[c] * people) / sums[c] : row.target[c];
                normalise(row);
            });
        });
        return worst;
    };
    const wanted = Array.isArray(districts) ? districts.map(item => {
        if(!item) return null;
        const d = Math.max(0, Number(item.demPop) || 0), r = Math.max(0, Number(item.repPop) || 0);
        let i = Math.max(0, Number(item.indPop) || 0);
        if(!(d + r > 0)) return null;
        if(!(i > 0)) i = Math.max(0, 1 - d - r);
        const sum = d + r + i;
        return [d / sum, r / sum, i / sum];
    }) : [];
    const fitDistricts = () => {
        const sums = new Map();
        rows.forEach(row => {
            if(!wanted[row.district]) return;
            const entry = sums.get(row.district) || [0, 0, 0, 0];
            entry[3] += row.people;
            for(let c = 0; c < 3; c += 1) entry[c] += row.people * row.mix[c];
            sums.set(row.district, entry);
        });
        rows.forEach(row => {
            const entry = sums.get(row.district), target = wanted[row.district];
            if(!entry || !target || !(entry[3] > 0)) return;
            for(let c = 0; c < 3; c += 1) if(entry[c] > 0) row.mix[c] *= target[c] * entry[3] / entry[c];
            normalise(row);
        });
    };
    fitCounties();
    if(wanted.some(Boolean)) for(let round = 0; round < 25; round += 1) { fitDistricts(); fitCounties(); }
    for(let round = 0; round < 200 && fitCounties() > 1e-10; round += 1) { /* the counties have the last word */ }
    return byCounty.map(list => list.map(row => ({ district: row.district, people: row.people, dem: row.mix[0], rep: row.mix[1], ind: row.mix[2], county: row.target })));
};

/* Whole numbers that add up: share `total` out in proportion to `weights` (largest remainders). */
const shareOut = (total, weights) => {
    const sum = weights.reduce((acc, value) => acc + Math.max(0, value), 0);
    if(!(sum > 0)) { const out = weights.map(() => 0); if(out.length) out[0] = total; return out; }
    const exact = weights.map(value => total * Math.max(0, value) / sum);
    const out = exact.map(Math.floor);
    let left = total - out.reduce((acc, value) => acc + value, 0);
    const order = exact.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest || a.index - b.index);
    for(let k = 0; k < order.length && left > 0; k += 1, left -= 1) out[order[k].index] += 1;
    return out;
};

/* Divide one county's votes among its parts.
     mix     calibrate()'s list for the county
     votes   [votes per candidate] in the county
     blocs   ["D" | "R" | "I" per candidate] – which party's voters the candidate draws on
   Returns [[votes per candidate] per part], whole numbers; every candidate's column sums to their county
   total. */
const splitCounty = (mix, votes, blocs) => {
    if(mix.length <= 1) return mix.length ? [votes.map(value => Math.max(0, Math.round(Number(value) || 0)))] : [];
    const people = mix.reduce((sum, part) => sum + part.people, 0) || 1;
    const column = bloc => (bloc === "D" ? 0 : bloc === "R" ? 1 : 2);
    /* Start: every candidate's votes spread by population, tilted by how the part's make-up compares with
       the county's for that candidate's side. */
    const table = mix.map(part => votes.map((value, index) => {
        const c = column(blocs[index]);
        const own = c === 0 ? part.dem : c === 1 ? part.rep : part.ind;
        const base = part.county[c] > 0 ? own / part.county[c] : 1;
        return Math.max(0, Number(value) || 0) * (part.people / people) * base;
    }));
    const all = votes.reduce((sum, value) => sum + Math.max(0, Number(value) || 0), 0);
    /* Each part casts votes in proportion to its people; each candidate's votes add up to the county's. */
    for(let round = 0; round < 30; round += 1) {
        mix.forEach((part, row) => {
            const sum = table[row].reduce((acc, value) => acc + value, 0);
            const wanted = all * part.people / people;
            if(sum > 0) for(let c = 0; c < votes.length; c += 1) table[row][c] *= wanted / sum;
        });
        for(let c = 0; c < votes.length; c += 1) {
            let sum = 0;
            for(let row = 0; row < mix.length; row += 1) sum += table[row][c];
            const wanted = Math.max(0, Number(votes[c]) || 0);
            if(sum > 0) for(let row = 0; row < mix.length; row += 1) table[row][c] *= wanted / sum;
        }
    }
    const out = mix.map(() => votes.map(() => 0));
    for(let c = 0; c < votes.length; c += 1) {
        const shared = shareOut(Math.max(0, Math.round(Number(votes[c]) || 0)), table.map(row => row[c]));
        shared.forEach((value, row) => { out[row][c] = value; });
    }
    return out;
};

/* A whole race by district.
     mixes      calibrate()'s result
     results    [{ county: index, votes: [per candidate] }] – the counties that have results
     blocs      per candidate
     districts  how many districts
   Returns { districts: [[votes per candidate] per district], split: Map(county → [[…] per part]) }. */
const tallyRace = (mixes, results, blocs, districts) => {
    const totals = [];
    for(let district = 0; district < districts; district += 1) totals.push(blocs.map(() => 0));
    const split = new Map();
    results.forEach(result => {
        const mix = mixes[result.county];
        if(!mix || !mix.length) return;
        const pieces = splitCounty(mix, result.votes, blocs);
        split.set(result.county, pieces);
        pieces.forEach((row, index) => {
            const district = mix[index].district;
            if(district < 0 || district >= districts) return;
            for(let c = 0; c < row.length; c += 1) totals[district][c] += row[c];
        });
    });
    return { districts: totals, split };
};

/* The same race while it is still being counted: each part has reported the same fraction of each
   candidate's votes as its county has. `split` is tallyRace's (from the final count), `finals` and `counted`
   are votes per candidate in one county. Fractions are kept; round the district totals, not the parts.

   The fraction is not held at one. A county in the middle of a reporting mistake (a digit too many, a batch
   uploaded twice: engine/aftermath.js) shows more for a candidate than they will end with, on the county's
   own map and in the state's total – so its districts show it too, until the county corrects itself. The
   districts of a state always add up to what its counties are showing. */
const countedSoFar = (pieces, finals, counted) => pieces.map(row => row.map((value, c) => {
    const final = Number(finals[c]) || 0;
    return final > 0 ? value * Math.max(0, (Number(counted[c]) || 0) / final) : 0;
}));

module.exports = { partsOf, calibrate, splitCounty, tallyRace, countedSoFar, shareOut };
