/* Decision Desk – analysis/war.js
   WAR – wins above replacement – for candidates.

   Borrowed from baseball by election analysts: how much better (or worse) did a candidate do than a
   replacement-level candidate of the same party would have been expected to do in the same seat, in the same
   year? "Replacement level" is the generic expectation from analysis/model.js: the seat's partisan lean,
   whether the candidate was the incumbent, the national mood that year and, for U.S. House seats, how the
   rest of the state ran. What is left over once those are accounted for is credited to the candidate.

     WAR = the candidate's margin over their major-party opponent − the margin a replacement would be expected to get

   and is measured in points of margin: +4.0 means the candidate ran four points ahead of a generic candidate
   of their party. A race is zero-sum, so the two major-party candidates' figures mirror each other.

   Three things follow from it:
     – a WIN above replacement is a seat a candidate won that a replacement would have been expected to lose
       (and a loss below replacement is the reverse): the seats that candidates, rather than partisanship,
       decided;
     – a career: the same person's figures over every race they have run;
     – a candidate's STRENGTH: what those figures say of their next race. One race says little – the other
       side's candidate and plain luck are in the same figure – so each race is read with the opponent's own
       strength given back, and the whole is pulled towards nothing by as much as the save's own elections
       say such figures fail to repeat. (Where half of a figure carries over, a candidate who ran four points
       ahead once is expected to run two ahead next time; one who has done it five times, three and a half.)
       A figure far outside the usual run is something that happened once – a scandal, a collapse – and says
       no more of anybody's standing than a figure three times the usual size.

   Presidential races are left out – a nominee is the same person in every state, so there is no replacement
   to measure against – as are races without both a Democrat and a Republican (or an independent standing in
   for one).

   Pure functions over analysed rows from analysis/shifts.js (which carry the model's expectations). */

"use strict";

/* One person across elections: the game's own id for them where the archive has it. */
const candidateKey = cand => (cand.id !== undefined && cand.id !== null && cand.id !== "" ? "id:" + cand.id : "name:" + cand.name + "|" + cand.party);

/* The figures for both major-party candidates of every race in `rows` that the generic model covers.
   Returns entries: {
     key, cand, side ("D" | "R"), row, record,
     margin,        the candidate's margin over the other side (+ ahead, − behind), share of the vote
     result,        how the race ended for them: their lead over the runner-up (+) or how far behind the winner (−)
     expected,      the margin a replacement-level candidate of their party would be expected to get
     war,           margin − expected
     won,
     above,         won a race a replacement would have been expected to lose
     below,         lost a race a replacement would have been expected to win
     spread         how far results of this kind usually land from the expectation (for scale)
   } */
const raceWar = rows => {
    const entries = [];
    rows.forEach(row => {
        const expectation = row.expect && row.expect.generic;
        const record = row.record;
        if(!expectation || record.margin === null || !record.dem || !record.rep || record.runoff === "pending") return;
        [["D", record.dem, 1], ["R", record.rep, -1]].forEach(([side, cand, sign]) => {
            const margin = sign * record.margin;
            const expected = sign * expectation.margin;
            const won = record.winner === cand;
            const lostToOtherSide = !won && record.winner === (side === "D" ? record.rep : record.dem);
            const result = won ? record.winMargin : record.total > 0 ? -(record.winner.votes - cand.votes) / record.total : 0;
            entries.push({
                key: candidateKey(cand), cand, side, row, record, margin, result, expected, war: margin - expected, won,
                above: won && expected < 0, below: lostToOtherSide && expected > 0, spread: expectation.sigma
            });
        });
    });
    return entries;
};

/* Headline numbers for a set of entries. */
const summarise = entries => {
    const sorted = entries.slice().sort((a, b) => b.war - a.war);
    const above = { D: 0, R: 0 };
    entries.forEach(entry => { if(entry.above) above[entry.side] += 1; });
    const races = new Set(entries.map(entry => entry.record)).size;
    /* The spread of candidates' figures: how much candidates, as opposed to seats, moved results. */
    const spread = entries.length ? Math.sqrt(entries.reduce((sum, entry) => sum + entry.war * entry.war, 0) / entries.length) : null;
    return { races, best: sorted[0] || null, worst: sorted[sorted.length - 1] || null, above, spread };
};

/* ---------- strength ---------- */

/* How much of a candidate's figure in one race shows again in their next (the correlation of the two), until
   a save has enough candidates with two races to say: about a quarter in the game, about half in life. */
const CARRY_PRIOR = 0.25;
const CARRY_PRIOR_PAIRS = 150;
const CARRY_TYPICAL = 0.035;

/* How many times the usual size a figure may be before the rest of it is put down to the occasion. */
const FREAK = 3;

const sidesOf = result => [[result.dem, result.miss, result.rep], [result.rep, -result.miss, result.dem]].filter(([key]) => key !== null && key !== undefined);
/* The results with the freaks among them cut down to size. */
const tamed = results => {
    const cap = FREAK * Math.sqrt(results.reduce((sum, result) => sum + result.miss * result.miss, 0) / Math.max(1, results.length));
    return cap > 0 && results.some(result => Math.abs(result.miss) > cap) ? results.map(result => (Math.abs(result.miss) > cap ? Object.assign({}, result, { miss: Math.sign(result.miss) * cap }) : result)) : results;
};

/* results: [{ dem, rep, miss, year }] – the two candidates' keys, and the result against what replacements
   would have been expected to get (D − R). Returns the share of a figure that carries over, 0 … 1. */
const carryOf = results => {
    const own = new Map();
    tamed(results).slice().sort((a, b) => a.year - b.year).forEach(result => sidesOf(result).forEach(([key, miss]) => {
        if(!own.has(key)) own.set(key, []);
        own.get(key).push(miss);
    }));
    let cross = 0, squares = 0;
    own.forEach(list => { for(let i = 1; i < list.length; i += 1) { cross += list[i - 1] * list[i]; squares += (list[i - 1] * list[i - 1] + list[i] * list[i]) / 2; } });
    const prior = CARRY_PRIOR_PAIRS * CARRY_TYPICAL * CARRY_TYPICAL;
    return Math.max(0, Math.min(0.6, (cross + CARRY_PRIOR * prior) / (squares + prior)));
};

/* How many races' worth of "nothing" a candidate's record is weighed against: with both candidates' strength
   in every result, a figure that carries over by `carry` is that much signal in (1 − 2 × carry) of noise. */
const anchorOf = carry => Math.max(1, Math.min(8, (1 - 2 * carry) / Math.max(0.05, carry)));

/* Every candidate's strength from a set of results (those before the race it is wanted for).
   Returns Map(key -> { value, races }). */
const strengths = (results, carry) => {
    const anchor = anchorOf(carry);
    const own = new Map();
    tamed(results).forEach(result => sidesOf(result).forEach(([key, miss, other]) => {
        if(!own.has(key)) own.set(key, []);
        own.get(key).push({ miss, other });
    }));
    const value = new Map();
    /* (each candidate in turn, given the others: it settles within a few rounds) */
    for(let round = 0; round < 10; round += 1) {
        own.forEach((list, key) => value.set(key, list.reduce((sum, item) => sum + item.miss + (value.get(item.other) || 0), 0) / (list.length + anchor)));
    }
    const out = new Map();
    own.forEach((list, key) => out.set(key, { value: value.get(key), races: list.length }));
    return out;
};

/* Careers: every candidate's races, oldest first, with their totals.
     strengthOf(key) – the candidate's strength today (optional): { value, races } or null
   Returns [{ key, name, party, entries, races, wins, total, average, strength, best, above, below, offices,
   firstYear, lastYear }] sorted by total WAR. */
const careers = (entries, strengthOf) => {
    const byCandidate = new Map();
    entries.forEach(entry => {
        if(!byCandidate.has(entry.key)) byCandidate.set(entry.key, []);
        byCandidate.get(entry.key).push(entry);
    });
    const list = [];
    byCandidate.forEach((own, key) => {
        own.sort((a, b) => a.record.year - b.record.year);
        const latest = own[own.length - 1];
        const total = own.reduce((sum, entry) => sum + entry.war, 0);
        list.push({
            key, name: latest.cand.name, party: latest.cand.party, side: latest.side, entries: own, races: own.length,
            wins: own.filter(entry => entry.won).length, total, average: total / own.length,
            strength: strengthOf && strengthOf(key) ? strengthOf(key).value : null,
            best: own.reduce((top, entry) => (entry.war > top.war ? entry : top), own[0]),
            above: own.filter(entry => entry.above).length, below: own.filter(entry => entry.below).length,
            offices: Array.from(new Set(own.map(entry => entry.record.office))),
            firstYear: own[0].record.year, lastYear: latest.record.year
        });
    });
    return list.sort((a, b) => b.total - a.total || b.average - a.average);
};

/* (A figure that rounds to nothing is not behind: "+0.0", never "−0.0".) */
const isUp = value => Math.round(value * 1000) >= 0;
const warText = value => (value === null || value === undefined || !Number.isFinite(value) ? "n/a" : (isUp(value) ? "+" : "−") + Math.abs(value * 100).toFixed(1));

module.exports = { candidateKey, raceWar, summarise, careers, carryOf, anchorOf, strengths, warText, isUp, FREAK };
