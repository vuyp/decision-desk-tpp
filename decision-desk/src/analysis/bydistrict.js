/* Decision Desk – analysis/bydistrict.js
   Races by congressional district, and candidates against each other inside a district.

   Three kinds of numbers end up side by side here:

     · a statewide race (President, Senate, Governor) counted inside each district – from the game's county
       results as it holds them for the election in progress or just held, or from the county results the
       mod's ledger keeps of earlier elections (Democrat, Republican and everybody else per county);
     · the U.S. House race in the district itself, from the game's archive;
     · the district's party make-up.

   and from them the comparisons people make on election night: did the Senate candidate run ahead of the
   top of the ticket here, did the House incumbent outrun their party's presidential candidate, which
   districts split their tickets.

   A "table" is { cands: [{ name, party, side }], districts: [{ votes: [per candidate], total, counted }] } –
   `counted` is the share of the district's expected vote that is in (1 once the count is complete).

   An election is counted once on a map and the count is kept (see "counts that are kept" below): the pages
   that show an election by district all read the same figures, and go on reading them.

   The atlas (game/atlas.js) does the counting; nothing here touches the game or the page. */

"use strict";

const tally = require("../engine/districts/tally.js");

const letter = value => { const first = String(value || "").trim().charAt(0).toUpperCase(); return first === "D" || first === "R" ? first : "I"; };
/* Which side a candidate stands for (independents: the side they caucus with, if any). */
const sideOf = cand => { const party = letter(cand.party); if(party !== "I") return party; const caucus = letter(cand.caucus !== undefined ? cand.caucus : cand.caucusParty); return caucus === "I" ? "O" : caucus; };

const emptyRows = (districts, width) => { const rows = []; for(let k = 0; k < districts; k += 1) rows.push({ votes: new Array(width).fill(0), total: 0, counted: 1 }); return rows; };

/* The candidates of a race as the game holds it, each with the side they stand for, and each side's
   standard-bearer marked: its strongest candidate statewide – normally the party's nominee, sometimes an
   independent who caucuses with the party (analysis/records.js reads the archive the same way). */
const candidatesOf = race => {
    const cands = race.cands.map(cand => ({ name: String(cand.name || "").trim(), party: letter(cand.party), side: sideOf(cand) }));
    const statewide = race.cands.map(cand => Math.max(0, Number(cand.votes !== undefined ? cand.votes : cand.totVotes) || 0));
    ["D", "R"].forEach(side => {
        let best = -1;
        cands.forEach((cand, index) => { if(cand.side === side && (best === -1 || statewide[index] > statewide[best])) best = index; });
        if(best !== -1) cands[best].bearer = true;
    });
    return cands;
};
/* Whose voters a candidate draws on, when a county shared between districts is divided: a side's
   standard-bearer on that party's, everybody else on the independents. It is the reading the ledger keeps of
   an election – the Democrat, the Republican, everybody else (game/ledger.js) – so an election counted from
   the game's own race and the same election counted from the ledger come to the same figures. */
const blocsOf = cands => cands.map(cand => (cand.bearer ? cand.side : "I"));

/* A race as the game holds it: race.cands, and race.counties[].cands with each candidate's final `votes` and
   `updates`, the share of them reported at each step of the county's count.
   live: count only what has been reported so far – `steps` then says which step each county is at
   (Map: county name → step; the game keeps it in the county's schedule).
   lines: which of the state's two maps to count within – "current" (default) or "previous", the map an
   election from before the last redistricting was held on. Returns a table or null. */
const fromGameRace = (atlas, stateId, race, live, steps, lines) => {
    if(!race || !Array.isArray(race.cands) || !Array.isArray(race.counties) || !race.counties.length) return null;
    const cands = candidatesOf(race);
    if(cands.length < 1) return null;
    const blocs = blocsOf(cands);
    const position = new Map(cands.map((cand, index) => [cand.name, index]));
    const finals = [], counted = [];
    race.counties.forEach(county => {
        const final = new Array(cands.length).fill(0), now = new Array(cands.length).fill(0);
        (county.cands || []).forEach((cand, order) => {
            const index = position.has(String(cand.name || "").trim()) ? position.get(String(cand.name || "").trim()) : (order < cands.length ? order : -1);
            if(index === -1) return;
            final[index] = Math.max(0, Math.round(Number(cand.votes) || 0));
            let reported = 0;
            if(Number.isFinite(Number(cand.currentVotes)) && cand.currentVotes !== null) reported = Number(cand.currentVotes);
            else if(steps && Array.isArray(cand.updates) && cand.updates.length) {
                const step = Math.max(0, Math.min(cand.updates.length - 1, Number(steps.get(county.name)) || 0));
                reported = final[index] * (Number(cand.updates[step]) || 0);
            }
            /* (Not held at the final figure: a county that has posted a wrong one shows it on its own map
               and in the state's total, and so do its districts – tally.countedSoFar.) */
            now[index] = Math.max(0, reported);
        });
        finals.push({ county: county.name, votes: final });
        counted.push(now);
    });
    const result = atlas.countRace(stateId, finals, blocs, lines);
    const mix = atlas.mixOf(stateId, lines);
    if(!result || !mix) return null;
    const districts = result.districts.length;
    const rows = emptyRows(districts, cands.length);
    const expected = new Array(districts).fill(0);
    result.districts.forEach((votes, district) => { expected[district] = votes.reduce((sum, value) => sum + value, 0); });
    if(!live) {
        result.districts.forEach((votes, district) => { rows[district].votes = votes.slice(); rows[district].total = expected[district]; });
        return { cands, districts: rows };
    }
    /* What has been counted: every part of a county has reported the fraction its county has. */
    const index = atlas.countyIndex(stateId);
    finals.forEach((final, k) => {
        const county = index.get(final.county);
        const pieces = county === undefined ? null : result.split.get(county);
        if(!pieces) return;
        tally.countedSoFar(pieces, final.votes, counted[k]).forEach((row, part) => {
            const district = mix[county][part].district;
            if(district < 0 || district >= districts) return;
            for(let c = 0; c < row.length; c += 1) rows[district].votes[c] += row[c];
        });
    });
    rows.forEach((row, district) => {
        row.votes = row.votes.map(Math.round);
        row.total = row.votes.reduce((sum, value) => sum + value, 0);
        row.counted = expected[district] > 0 ? Math.min(1, row.total / expected[district]) : 0;
    });
    return { cands, districts: rows };
};

/* An earlier election from the mod's ledger: `names` is the ledger's county order for the state, `entry` one
   of its rows ({ y, d, r, t, dn, rn }). The candidates are the Democrat, the Republican and "Others".
   `lines` as above: the map to count within. */
const fromLedger = (atlas, stateId, names, entry, lines) => {
    if(!entry || !Array.isArray(names) || !Array.isArray(entry.t) || entry.t.length !== names.length) return null;
    const results = names.map((name, index) => {
        const d = Math.max(0, Number(entry.d[index]) || 0), r = Math.max(0, Number(entry.r[index]) || 0), t = Math.max(d + r, Number(entry.t[index]) || 0);
        return { county: name, votes: [d, r, t - d - r] };
    });
    const result = atlas.countRace(stateId, results, ["D", "R", "I"], lines);
    if(!result) return null;
    const cands = [{ name: entry.dn || "Democrat", party: "D", side: "D", missing: !entry.dn }, { name: entry.rn || "Republican", party: "R", side: "R", missing: !entry.rn }, { name: "Others", party: "I", side: "O", others: true }];
    return { cands, year: entry.y, districts: result.districts.map(votes => ({ votes: votes.slice(), total: votes.reduce((sum, value) => sum + value, 0), counted: 1 })) };
};

/* One district's line of a table, summed up: { dem, rep, total, margin (D − R over the total, null without both
   sides), leader (index), lead (the leader's margin over the runner-up as a share), counted }. */
const lineOf = (table, district) => {
    const row = table && table.districts[district];
    if(!row) return null;
    /* Each side by its standard-bearer where the table says who that is (the same candidate in every
       district, as on the Districts page); otherwise by whoever of that side has the most votes here. */
    let dem = null, rep = null;
    const better = (index, than) => than === null || (Boolean(table.cands[index].bearer) !== Boolean(table.cands[than].bearer) ? Boolean(table.cands[index].bearer) : row.votes[index] > row.votes[than]);
    table.cands.forEach((cand, index) => {
        if(cand.side === "D" && !cand.missing && better(index, dem)) dem = index;
        if(cand.side === "R" && !cand.missing && better(index, rep)) rep = index;
    });
    const order = row.votes.map((votes, index) => index).sort((a, b) => row.votes[b] - row.votes[a] || a - b);
    let leader = row.total > 0 ? order[0] : null;
    let leaderSide = leader === null ? null : table.cands[leader].side;
    let lead = leader !== null ? (row.votes[leader] - (order.length > 1 ? row.votes[order[1]] : 0)) / row.total : null;
    /* "Others" is everybody else added up, not a candidate. Where the count on file has every candidate
       (row.top), who led the district and by how much is known exactly. Where it has not, the others lead
       nowhere: a district they out-polled both parties in has no known leader, and a lead is one over the
       other party's candidate – or not known, where nobody stood for it. */
    const sum = table.cands.findIndex(cand => cand.others);
    if(row.top !== undefined) {
        leaderSide = row.top ? row.top.side : null;
        lead = row.top ? row.top.lead : null;
    } else if(leader !== null && sum !== -1) {
        const real = order.filter(index => index !== sum && !table.cands[index].missing);
        if(!real.length || row.votes[sum] > row.votes[real[0]]) { leader = null; leaderSide = null; lead = null; }
        else {
            leader = real[0];
            leaderSide = table.cands[leader].side;
            lead = real.length > 1 ? (row.votes[real[0]] - row.votes[real[1]]) / row.total : row.votes[sum] > 0 ? null : row.votes[real[0]] / row.total;
        }
    }
    return {
        dem: dem === null ? null : row.votes[dem], rep: rep === null ? null : row.votes[rep], total: row.total,
        margin: dem !== null && rep !== null && row.total > 0 ? (row.votes[dem] - row.votes[rep]) / row.total : null,
        leader, leaderSide, lead,
        counted: row.counted, demIndex: dem, repIndex: rep
    };
};

/* The whole state from a table (for "how did the district compare with the state"). */
const stateLine = table => {
    if(!table) return null;
    const total = { votes: table.cands.map(() => 0), total: 0, counted: 1 };
    table.districts.forEach(row => { row.votes.forEach((votes, index) => { total.votes[index] += votes; }); total.total += row.total; });
    return lineOf({ cands: table.cands, districts: [total] }, 0);
};

/* A House record (analysis/records.js) as a line of the same kind. */
const houseLine = record => {
    if(!record) return null;
    return {
        dem: record.dem ? record.dem.votes : null, rep: record.rep ? record.rep.votes : null, total: record.total,
        margin: record.margin, leaderSide: record.winnerSide, lead: record.winMargin, counted: 1,
        winner: record.winner ? record.winner.name : null, winnerParty: record.winner ? record.winner.party : null,
        incumbent: (record.cands.find(cand => cand.incumbent) || {}).name || null,
        demName: record.dem ? record.dem.name : null, repName: record.rep ? record.rep.name : null, record
    };
};

/* How one race ran against another in the same district: the difference of the two Democratic margins, in
   the first race's favour (+0.03: the first race's Democrat ran three points ahead of the second race's –
   and so its Republican three points behind). null when either has no two-sided margin. */
const ahead = (line, other) => (line && other && line.margin !== null && other.margin !== null && line.margin !== undefined && other.margin !== undefined ? line.margin - other.margin : null);

/* Districts that split their ticket between two races: different sides ahead. */
const splitTickets = (lines, others) => lines.map((line, index) => {
    const other = others[index];
    if(!line || !other || !line.leaderSide || !other.leaderSide) return false;
    const a = line.leaderSide === "O" ? null : line.leaderSide, b = other.leaderSide === "O" ? null : other.leaderSide;
    return Boolean(a && b && a !== b);
});

/* ---------- counts that are kept ----------

   A count by district depends on more than the votes. A county shared between districts is divided by how
   many people each part holds and by how each part's make-up compares with the county's (engine/districts/
   tally.js) – and both move on in the game, week by week. Counted afresh every time it is asked for, the same
   election would read a little differently on election night, a month later and five years later, and
   differently on two pages that happened to count it at different moments.

   So an election is counted once on a map, and the count is kept with the election's county results in the
   ledger (game/ledger.js):   entry.bd = [{ k, o, l, c, v }, …]

       k   the map it was counted on (atlas.planKey: it changes when the lines do)
       o   1 when those are the lines the election was held on
       l   1 when the columns are the ledger's three – the Democrat, the Republican, everybody else – and not
           every candidate (all there is to count for an election the game itself no longer holds)
       c   the candidates: [name, party, side] each
       v   votes per candidate, district by district

   Two at most per election: the count on its own lines, and the latest one made within other lines (after a
   redistricting: "what it would have been in today's districts"). A count on a map that is no longer on file
   can never be shown again and is dropped. */

const sumOf = list => list.reduce((sum, value) => sum + value, 0);

/* The count kept for an election on the map `key` stands for, or null. */
const keptCount = (entry, key) => {
    if(!entry || !key || !Array.isArray(entry.bd)) return null;
    return entry.bd.find(item => item && item.k === key && Array.isArray(item.c) && item.c.length > 0 && Array.isArray(item.v) && item.v.length > 0
        && item.v.every(row => Array.isArray(row) && row.length === item.c.length)) || null;
};

/* Keep a table as an election's count on a map. options: { own (the lines it was held on), ledger (the
   table has the ledger's three columns), alive (the keys of the maps on file) }. */
const keepCount = (entry, key, table, options) => {
    if(!entry || !key || !table || !Array.isArray(table.districts) || !table.districts.length) return null;
    const given = options || {};
    const item = { k: key, c: table.cands.map(cand => [cand.name, cand.party, cand.side]), v: table.districts.map(row => row.votes.map(value => Math.max(0, Math.round(Number(value) || 0)))) };
    if(given.own) item.o = 1;
    if(given.ledger) item.l = 1;
    const others = (Array.isArray(entry.bd) ? entry.bd : []).filter(old => old && old.k !== key && Boolean(old.o) !== Boolean(item.o)
        && (!Array.isArray(given.alive) || given.alive.includes(old.k)));
    entry.bd = (item.o ? [item].concat(others) : others.concat([item])).slice(0, 2);
    return item;
};

/* A kept count as the Districts page reads an election: the Democrat, the Republican, everybody else. Null
   when the count does not say who they were. */
const ledgerTable = (entry, kept) => {
    let dem = -1, rep = -1;
    if(kept.l) { dem = 0; rep = 1; }
    else {
        dem = entry.dn ? kept.c.findIndex(cand => cand[0] === entry.dn) : -1;
        rep = entry.rn ? kept.c.findIndex(cand => cand[0] === entry.rn) : -1;
        if((entry.dn && dem === -1) || (entry.rn && rep === -1)) return null;
    }
    const cands = [{ name: entry.dn || "Democrat", party: "D", side: "D", missing: !entry.dn }, { name: entry.rn || "Republican", party: "R", side: "R", missing: !entry.rn }, { name: "Others", party: "I", side: "O", others: true }];
    /* (a count with every candidate also says who led each district, whoever that was: `top`) */
    const sides = kept.l ? null : kept.c.map(cand => cand[2]);
    return { cands, year: entry.y, districts: kept.v.map(row => {
        const total = sumOf(row), d = dem === -1 ? 0 : row[dem], r = rep === -1 ? 0 : row[rep];
        const out = { votes: [d, r, Math.max(0, total - d - r)], total, counted: 1 };
        if(sides) {
            const order = row.map((votes, index) => index).sort((a, b) => row[b] - row[a] || a - b);
            out.top = total > 0 ? { side: sides[order[0]], lead: (row[order[0]] - (order.length > 1 ? row[order[1]] : 0)) / total } : null;
        }
        return out;
    }) };
};

/* A kept count as the results box reads an election: every candidate of the game's race, in the race's
   order. Null when the count does not have them all (it was made from the ledger, and somebody else ran). */
const raceTable = (entry, kept, race) => {
    const cands = candidatesOf(race);
    let columns = null;
    if(!kept.l) {
        columns = cands.map(cand => kept.c.findIndex(item => item[0] === cand.name));
        if(kept.c.length !== cands.length) return null;
    } else {
        columns = cands.map(cand => (entry.dn && cand.name === entry.dn ? 0 : entry.rn && cand.name === entry.rn ? 1 : -1));
        if(kept.v.some(row => row[2] > 0)) return null;
    }
    if(columns.includes(-1) || new Set(columns).size !== columns.length) return null;
    return { cands, districts: kept.v.map(row => { const votes = columns.map(column => row[column]); return { votes, total: sumOf(votes), counted: 1 }; }) };
};

/* Is this entry of the ledger the game's race? (The same counties with the same votes, and the same names.) */
const sameElection = (entry, race) => {
    if(!entry || !race || !Array.isArray(entry.t) || !Array.isArray(race.counties) || entry.t.length !== race.counties.length || !Array.isArray(race.cands)) return false;
    const names = race.cands.map(cand => String(cand.name || "").trim());
    if((entry.dn && !names.includes(entry.dn)) || (entry.rn && !names.includes(entry.rn))) return false;
    return race.counties.every((county, index) => Math.round(sumOf((county.cands || []).map(cand => Math.max(0, Number(cand.votes) || 0)))) === entry.t[index]);
};

const whichLines = lines => (lines === "previous" ? "previous" : "current");
const keeping = (atlas, stateId, year, lines) => ({
    own: atlas.linesAt(stateId, year) === whichLines(lines),
    alive: [atlas.planKey(stateId, "current"), atlas.planKey(stateId, "previous")].filter(Boolean)
});
const keyOf = (atlas, stateId, lines) => (atlas && typeof atlas.planKey === "function" ? atlas.planKey(stateId, whichLines(lines)) : null);

/* An election from the ledger by district, as it is on file – counted now, and kept, if it never was on this
   map. What the Districts page shows. (`names`, `entry`, `lines` as for fromLedger.) */
const electionByDistrict = (atlas, stateId, names, entry, lines) => {
    const kept = keptCount(entry, keyOf(atlas, stateId, lines));
    const read = kept ? ledgerTable(entry, kept) : null;
    if(read) return read;
    const table = fromLedger(atlas, stateId, names, entry, lines);
    const key = table ? keyOf(atlas, stateId, lines) : null;                 // (counting may have put the state on the map)
    if(key) keepCount(entry, key, table, Object.assign({ ledger: true }, keeping(atlas, stateId, entry.y, lines)));
    return table;
};

/* The game's own race by district once it is decided, with every candidate – the same count: read from the
   election's entry in the ledger (`entry`, when there is one and it is this race), or made now and kept
   there. What the results box on a state's map shows. */
const raceByDistrict = (atlas, stateId, race, entry, lines) => {
    const ours = sameElection(entry, race) ? entry : null;
    const kept = ours ? keptCount(ours, keyOf(atlas, stateId, lines)) : null;
    const read = kept ? raceTable(ours, kept, race) : null;
    if(read) return read;
    const table = fromGameRace(atlas, stateId, race, false, null, lines);
    const key = table && ours ? keyOf(atlas, stateId, lines) : null;
    if(key) keepCount(ours, key, table, keeping(atlas, stateId, ours.y, lines));
    return table;
};

module.exports = { fromGameRace, fromLedger, electionByDistrict, raceByDistrict, keptCount, keepCount, sameElection, candidatesOf, lineOf, stateLine, houseLine, ahead, splitTickets, sideOf };
