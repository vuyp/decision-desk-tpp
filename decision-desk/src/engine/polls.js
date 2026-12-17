/* Decision Desk – engine/polls.js
   What the polls said. The game runs polls of its own for the big races (President, U.S. Senate, Governor)
   and keeps every one of them; a desk goes into the night with their average, the way a real one does: it is
   where the estimate of a race starts before a vote is counted (estimate.js), and what "the polls had it"
   means in the Desk.

   A polling average, not a single poll: every poll of the race from its last weeks, the newest counting
   most. How far such an average can be from the result is part of what comes back – a race polled once is
   known less well than one polled thirty times, and no number of polls makes an average exact.

   Pure functions; nothing here touches the game. */

"use strict";

const DEFAULTS = {
    /* A poll this many weeks older than the newest one counts half as much; one older than `window` weeks
       is not used at all. */
    halfLife: 2,
    window: 8,
    /* What a polling average is off by however many polls go into it (the pollsters share their mistakes),
       and what a single poll is off by on top of that when there are too few polls to measure their spread.
       (Measured in the game: the average of a race's last polls misses the result by about a point and a
       half, whether the race was polled five times or thirty.) */
    house: 0.012,
    single: 0.03,
    /* No average is trusted beyond this, or doubted beyond that. */
    floor: 0.015,
    cap: 0.07
};

const number = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
/* Weeks from the start of time, so that polls of different years line up. */
const stamp = poll => number(poll.year) * 53 + number(poll.week);

/* The average of a race's polls for two of its candidates.
     polls              [{ week, year, results: [{ id, votes }], undecided }] the game's records, in any order
     firstId, secondId  the two candidates' ids
   Returns null if no poll has both, otherwise
     { margin    the first candidate's lead over the second, as a share of everybody who named a candidate
                 (those who had not made up their minds are left out, as on election night they are)
       shares    [first, second] their shares on the same footing
       undecided the share of those asked who had not decided
       count     polls used
       sigma     how far the average may be from the result, as a standard error
       latest    { week, year } of the newest poll used } */
const averagePolls = (polls, firstId, secondId, options) => {
    const settings = Object.assign({}, DEFAULTS, options || {});
    if(!Array.isArray(polls) || firstId === undefined || secondId === undefined || firstId === null || secondId === null) return null;
    const rows = [];
    polls.forEach(poll => {
        if(!poll || !Array.isArray(poll.results)) return;
        let first = null, second = null, named = 0;
        poll.results.forEach(item => {
            if(!item) return;
            const votes = Math.max(0, number(item.votes));
            named += votes;
            if(String(item.id) === String(firstId)) first = votes;
            else if(String(item.id) === String(secondId)) second = votes;
        });
        if(first === null || second === null || !(named > 0)) return;
        const asked = named + Math.max(0, number(poll.undecided));
        rows.push({ when: stamp(poll), week: number(poll.week), year: number(poll.year), first: first / named, second: second / named, undecided: asked > 0 ? 1 - named / asked : 0 });
    });
    if(!rows.length) return null;
    const newest = rows.reduce((top, row) => Math.max(top, row.when), -Infinity);
    const used = rows.filter(row => newest - row.when <= settings.window);
    let weight = 0, squares = 0, first = 0, second = 0, undecided = 0;
    used.forEach(row => {
        row.weight = Math.pow(0.5, (newest - row.when) / Math.max(0.25, settings.halfLife));
        weight += row.weight;
        squares += row.weight * row.weight;
        first += row.weight * row.first;
        second += row.weight * row.second;
        undecided += row.weight * row.undecided;
    });
    first /= weight; second /= weight; undecided /= weight;
    const margin = first - second;
    /* The polls' own spread: what they show of it, weighed against what a single poll is usually off by – a
       handful of polls that happen to agree are not proof that polls agree. */
    const effective = weight * weight / squares;
    let spread = settings.single;
    if(used.length >= 2) {
        let variance = 0;
        used.forEach(row => { const off = row.first - row.second - margin; variance += row.weight * off * off; });
        const shown = variance / weight * used.length / (used.length - 1);
        spread = Math.sqrt((shown * used.length + settings.single * settings.single * 4) / (used.length + 4));
    }
    const sigma = Math.min(settings.cap, Math.max(settings.floor, Math.hypot(settings.house, spread / Math.sqrt(effective))));
    const last = used.reduce((top, row) => (row.when > top.when ? row : top), used[0]);
    return { margin, shares: [first, second], undecided, count: used.length, sigma, latest: { week: last.week, year: last.year } };
};

module.exports = { DEFAULTS, averagePolls };
