/* Decision Desk – engine/curves.js
   Turns a reporting plan into the numbers the game actually stores: for every candidate, the cumulative
   fraction of their final vote that has been reported after each step.

   The interesting part is that candidates do not share one curve. A Democrat whose voters lean on mail
   ballots sees most of their vote arrive with the mail batches; a Republican's arrives with Election Day
   precincts. Feeding different curves to different candidates is what produces "mirages" on the map –
   leads that melt as a different kind of ballot is counted.

   Pure functions; nothing here touches the game. */

"use strict";

/* Split each candidate's votes across ballot types so that
     – every candidate's pieces add up to their vote total, and
     – every ballot type's pieces add up to that type's share of all ballots,
   while staying as close as possible to the given affinities (iterative proportional fitting).
     votes      – final votes per candidate
     affinities – per candidate, relative propensity for each of the 4 ballot types
     shares     – ballot mix of the place, [early, mail, eday, late]
   Returns mix[c][m]: the fraction of candidate c's votes cast by method m (each row sums to 1). */
const splitByMethod = (votes, affinities, shares) => {
    const count = votes.length;
    const total = votes.reduce((sum, value) => sum + Math.max(0, value || 0), 0);
    if(count === 0) return [];
    if(total <= 0) return votes.map(() => shares.slice());
    const cell = votes.map((value, c) => shares.map((share, m) => Math.max(0, value || 0) * share * Math.max(1e-6, affinities[c][m])));
    for(let iteration = 0; iteration < 24; iteration += 1) {
        for(let c = 0; c < count; c += 1) {                       // rows: each candidate's total
            const row = cell[c][0] + cell[c][1] + cell[c][2] + cell[c][3];
            const target = Math.max(0, votes[c] || 0);
            const scale = row > 0 ? target / row : 0;
            for(let m = 0; m < 4; m += 1) cell[c][m] *= scale;
        }
        let worst = 0;
        for(let m = 0; m < 4; m += 1) {                           // columns: each ballot type's total
            let column = 0;
            for(let c = 0; c < count; c += 1) column += cell[c][m];
            const target = shares[m] * total;
            const scale = column > 0 ? target / column : 0;
            worst = Math.max(worst, Math.abs(scale - 1));
            for(let c = 0; c < count; c += 1) cell[c][m] *= scale;
        }
        if(worst < 1e-7) break;
    }
    return cell.map((row, c) => {
        const sum = row[0] + row[1] + row[2] + row[3];
        return sum > 0 ? row.map(value => value / sum) : shares.slice();
    });
};

/* Round to 3 decimals: a tenth of a percent of a county is finer than anyone can see, and keeps saves small. */
const round3 = value => Math.round(value * 1000) / 1000;

/* Cumulative reported fraction per candidate per step.
     mix     – from splitByMethod
     release – plan.release: cumulative fraction of each ballot type counted at each step
     rng     – seeded Rng; adds the precinct-to-precinct unevenness real counts have
     noise   – size of that unevenness (0 disables it)
   Returns curves[c][k], k = 0..steps, non-decreasing, curves[c][0] = 0 and curves[c][steps] = 1. */
const candidateCurves = (mix, release, rng, noise) => {
    const steps = release.length - 1;
    return mix.map(row => {
        /* A candidate's ballots of one type run a little ahead of or behind that type's overall pace. */
        const bend = row.map(() => (noise > 0 ? rng.logNormal(noise) : 1));
        const curve = new Array(steps + 1);
        curve[0] = 0;
        let previous = 0;
        for(let k = 1; k <= steps; k += 1) {
            let value = 0;
            for(let m = 0; m < 4; m += 1) {
                const counted = release[k][m];
                value += row[m] * (counted <= 0 ? 0 : counted >= 1 ? 1 : Math.pow(counted, bend[m]));
            }
            value = round3(Math.min(1, Math.max(previous, value)));
            curve[k] = value;
            previous = value;
        }
        curve[steps] = 1;
        return curve;
    });
};

/* Value of a step curve at an arbitrary time, given the step times it was built on. */
const curveAt = (curve, times, time) => {
    let value = 0;
    for(let k = 1; k < times.length; k += 1) {
        if(time > times[k]) value = curve[k];
        else break;
    }
    return value;
};

module.exports = { splitByMethod, candidateCurves, curveAt, round3 };
