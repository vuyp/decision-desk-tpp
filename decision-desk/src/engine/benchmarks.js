/* Decision Desk – engine/benchmarks.js
   County benchmarks: what a candidate has to do in each county to win the state.

   An early lead says little: the first counties to report are not the state. What analysts watch instead
   is each county against its benchmark. Take an earlier election in the same state, county by county; move
   every county by the same amount until the state as a whole is tied; what each county shows then is its
   benchmark – the margin at which the race is level. A candidate who beats the benchmarks in the counties
   that are in, by two points say, is on course to win the state by about two points, whatever the board
   shows, because the board is only the counties that happen to have counted first.

   A benchmark is a margin: a candidate's lead over their rival as a share of all votes cast in the county
   (the yardstick's third-party share is taken as it was). Counties are weighted by the votes they are
   expected to cast tonight, not by what they cast last time.

   Pure functions; nothing here touches the game. */

"use strict";

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/* A county counts as "in" for the comparison once this much of its vote is counted: what is left then is
   the last trickle (the late-counted ballots, as a rule), too little to move its margin by more than a
   fraction of a point. */
const COMPLETE = 0.95;

/* Build the benchmarks of one race.
     baseline  [{ d, r, t } | null] per county: the yardstick election's votes for the two sides and its total
               (null, or t = 0, for a county it has nothing for)
     weights   [votes expected tonight] per county
   The two sides are whichever the caller has lined up as `d` and `r` – for the benchmarks to mean anything
   they must be the sides of the race in hand (see sidesOf).
   Returns null if the yardstick covers less than half the state's vote, otherwise {
     margins   [per county] the yardstick's margin (d − r) / t, or null where it has nothing
     need      [per county] the benchmark: the first side's margin at which the state is tied, or null
     shift     how far every county was moved to tie the state (the yardstick's statewide margin, reversed)
     weights   [per county] share of the state's expected vote
     covered   share of the state's expected vote in counties the yardstick has
   } */
const buildBenchmarks = ({ baseline, weights }) => {
    const count = Math.min(Array.isArray(baseline) ? baseline.length : 0, Array.isArray(weights) ? weights.length : 0);
    if(!count) return null;
    let all = 0;
    for(let c = 0; c < count; c += 1) all += Math.max(0, Number(weights[c]) || 0);
    if(!(all > 0)) return null;
    const share = [];
    const margins = [];
    let covered = 0;
    let mean = 0;
    for(let c = 0; c < count; c += 1) {
        const weight = Math.max(0, Number(weights[c]) || 0) / all;
        const row = baseline[c];
        const total = row ? Number(row.t) : 0;
        share.push(weight);
        if(row && total > 0 && Number.isFinite(Number(row.d)) && Number.isFinite(Number(row.r))) {
            const margin = clamp((Number(row.d) - Number(row.r)) / total, -1, 1);
            margins.push(margin);
            covered += weight;
            mean += weight * margin;
        } else margins.push(null);
    }
    if(covered < 0.5) return null;
    /* Tie the state: the counties the yardstick has are moved by their own average; the others are taken to
       sit at it (their benchmark is level, which says nothing either way). */
    const shift = -mean / covered;
    const need = margins.map(margin => (margin === null ? null : clamp(margin + shift, -1, 1)));
    return { margins, need, shift, weights: share, covered };
};

/* Which two candidates of a race the yardstick's two sides stand for: the best-placed Democrat and the
   best-placed Republican. `cands` is [{ side: "D" | "R" | "O", votes }] (votes: any measure of standing).
   Returns [d, r] (indexes) or null when the race is not one between the two parties. */
const sidesOf = cands => {
    const best = side => (cands || []).reduce((pick, cand, index) => (cand && cand.side === side && (pick === -1 || (Number(cand.votes) || 0) > (Number(cands[pick].votes) || 0)) ? index : pick), -1);
    const d = best("D");
    const r = best("R");
    return d !== -1 && r !== -1 ? [d, r] : null;
};

/* The count so far against the benchmarks.
     bench   buildBenchmarks()'s result
     rows    [per county] { first, second, counted, expected }: votes counted for the two sides, all votes
             counted, and the votes the county is expected to cast
   Returns {
     counties  [per county] { margin (now, among what is counted; null with nothing in), need, ahead (margin −
               need; null without both), share (counted / expected), complete }
     complete  { counties, weight (their share of the state's expected vote), ahead (the first side's average
               lead over its benchmarks there, weighted by votes; null if none) }
     out       { weight (share of the state's expected vote still uncounted), need (the average benchmark of
               what is out, weighted by the votes still out; null if unknown) }
   }
   `complete.ahead` is the classic reading: positive, and the first side is on course to win by about that
   much; negative, to lose by it. `out.need` says whose ground the uncounted vote is. */
const readAgainst = (bench, rows) => {
    const counties = [];
    let doneWeight = 0, doneAhead = 0, doneVotes = 0, done = 0;
    let outVotes = 0, outNeed = 0, outKnown = 0, expectedAll = 0;
    for(let c = 0; c < rows.length; c += 1) {
        const row = rows[c] || {};
        const counted = Math.max(0, Number(row.counted) || 0);
        const expected = Math.max(counted, Number(row.expected) || 0);
        const need = bench && c < bench.need.length ? bench.need[c] : null;
        const margin = counted > 0 ? ((Number(row.first) || 0) - (Number(row.second) || 0)) / counted : null;
        const share = expected > 0 ? counted / expected : 0;
        const complete = share >= COMPLETE && counted > 0;
        const ahead = margin !== null && need !== null ? margin - need : null;
        counties.push({ margin, need, ahead, share, complete });
        expectedAll += expected;
        if(complete && ahead !== null) { done += 1; doneVotes += counted; doneAhead += counted * ahead; doneWeight += expected; }
        const left = Math.max(0, expected - counted);
        outVotes += left;
        if(need !== null) { outNeed += left * need; outKnown += left; }
    }
    return {
        counties,
        complete: { counties: done, weight: expectedAll > 0 ? doneWeight / expectedAll : 0, ahead: doneVotes > 0 ? doneAhead / doneVotes : null },
        out: { weight: expectedAll > 0 ? outVotes / expectedAll : 0, need: outKnown > 0 ? outNeed / outKnown : null }
    };
};

/* What the candidate who is behind needs from the vote that is still out: their share of the two sides'
   uncounted votes at which the race ends level.
     first, second   votes counted for the two sides
     out             votes still to be counted for the two of them together
   Returns { trailing (0 = the first side is behind, 1 = the second, -1 = level), share (0–1, or above 1 when
   what is out is not enough), sofar (the trailing side's share of the two sides' counted vote) }. */
const neededOfRest = (first, second, out) => {
    const a = Math.max(0, Number(first) || 0);
    const b = Math.max(0, Number(second) || 0);
    const rest = Math.max(0, Number(out) || 0);
    if(a === b) return { trailing: -1, share: 0.5, sofar: 0.5 };
    const deficit = Math.abs(a - b);
    const behind = a < b ? a : b;
    return { trailing: a < b ? 0 : 1, share: rest > 0 ? 0.5 + deficit / (2 * rest) : Infinity, sofar: a + b > 0 ? behind / (a + b) : 0.5 };
};

module.exports = { COMPLETE, buildBenchmarks, sidesOf, readAgainst, neededOfRest };
