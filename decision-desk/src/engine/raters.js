/* Decision Desk – engine/raters.js
   The race raters: the Cook Political Report, Sabato's Crystal Ball, Inside Elections.

   A rater puts every race in a category long before anybody votes, and moves it as the campaign goes on.
   What each of them does here is what they do in life:

     the scale     Cook: Solid, Likely, Lean, Toss Up. Crystal Ball: Safe, Likely, Leans, Toss-up – and no
                   Toss-ups in its final ratings ("lay our cards on the table"). Inside Elections: Solid,
                   Likely, Lean, Tilt, Toss-up.
     the calendar  first ratings early in the year before the election (Inside Elections the Senate in
                   January and the House in March, Cook both in February, the Crystal Ball in April); then in
                   batches – Cook every few weeks, an office at a time, Inside Elections every other week,
                   the Crystal Ball a few races in each weekly letter; final ratings in the last days.
     caution       a rating says less than the numbers would: across Cook's final ratings from 1984 to 2022
                   the favourite won 94% of its Leans and 97% of its Likelys. A rater's own doubt about a
                   race is half as large again as what the save's elections warrant.
     as it stands  a race is rated as things are, not as they might become: the doubt a rater works with is
                   the one there will be on the eve, in February as in October. What it does not yet know of
                   the year shows in the ratings moving, most of them late and towards one side.
     stickiness    a race moves once it is clearly over the line into the next category, a notch at a time
                   (two when it is far out of place).
     the member    a sitting member who runs again in the seat that elected them is not rated an underdog
                   before the last weeks of September – at worst a Toss-up – and then a category at a time.
                   (In 2022, 2024 and 2026 none of the three began with one; in their final ratings Cook had
                   3, 3 and 12.) A member whose lines were redrawn is rated like anybody else.
     an open seat  a member who turns out not to run – or one who does after all – makes it another race:
                   it is rated from scratch, as far as that takes it.
     the wave      where nobody has polled a race, a rater takes on only part of what the polled races say
                   about the year (in 2026 a literal reading of the three implied 215 Democratic House seats
                   in September and 228 on election day; the result was about 260). Their misses come on
                   one side.
     their own     each has its own sources: a small, lasting difference of opinion on every race.
     nobody else   a race only one side stands in – a candidate nobody opposes, two of a party out of a
                   top-two primary – is that side's: Solid, from the rater's next ratings on.

   A rating is a whole number: its sign is the side (+ Democratic, − Republican), its size how sure –
   0 Toss-up, 1 Tilt (Inside Elections only), 2 Lean, 3 Likely, 4 Solid.

   Pure functions; nothing here touches the game. */

"use strict";

const { Rng } = require("../util/rng.js");

const OFFICES = ["president", "usSenate", "governor", "usHouse"];
/* The week of a general election, and of the raters' last word before it. */
const ELECTION_WEEK = 45;
const FINAL_WEEK = 44;
/* The week from which a sitting member may be rated an underdog (late September). */
const LATE_WEEK = 38;
/* How much less sure of a race a rater is than the save's own elections say one may be. */
const CAUTION = 1.5;

/* cuts: the expected margin, in units of the rater's doubt about it, at which a race leaves Toss-up, (Tilt,)
   Lean and Likely. heed: how much of the year's mood it takes on where a race has no polls of its own;
   polled: how far it follows a race's polls away from what the seat alone would say. noise: its own read of
   a race (a standard deviation, as a share of its doubt about the race). hold: how far over a line a race has to be before it is
   moved. every: weeks between batches (in the year before the election, twice that); share: the part of the
   races due a move that a weekly letter gets round to. first: [years before the election, week] of its first
   ratings, per office. */
const RATERS = [
    { id: "cook", name: "Cook Political Report", short: "Cook", words: ["Toss Up", "", "Lean", "Likely", "Solid"], tilt: false,
        cuts: [0.45, 1.2, 1.9], heed: 0.8, polled: 0.95, noise: 0.12, hold: 0.16, every: 3, share: 1, finalTossUps: true,
        first: { usHouse: [1, 6], usSenate: [1, 7], governor: [1, 7], president: [1, 30] } },
    { id: "sabato", name: "Sabato's Crystal Ball", short: "Crystal Ball", words: ["Toss-up", "", "Leans", "Likely", "Safe"], tilt: false,
        cuts: [0.4, 1.15, 1.85], heed: 0.85, polled: 0.97, noise: 0.15, hold: 0.12, every: 1, share: 0.4, finalTossUps: false,
        first: { usHouse: [1, 15], usSenate: [1, 12], governor: [1, 12], president: [1, 26] } },
    { id: "ie", name: "Inside Elections", short: "Inside Elections", words: ["Toss-up", "Tilt", "Lean", "Likely", "Solid"], tilt: true,
        cuts: [0.25, 0.65, 1.25, 1.95], heed: 0.75, polled: 0.95, noise: 0.12, hold: 0.14, every: 2, share: 1, finalTossUps: true,
        first: { usSenate: [1, 3], usHouse: [1, 10], governor: [1, 10], president: [1, 40] } }
];
const raterOf = id => RATERS.find(rater => rater.id === id) || null;

/* A rater's ladder: the sizes it uses, least sure first. */
const sizesOf = rater => (rater.tilt ? [0, 1, 2, 3, 4] : [0, 2, 3, 4]);
/* A rating's place on the ladder, Republican end first: −3 … +3 (−4 … +4 with Tilt). */
const placeOf = (rater, code) => Math.sign(code) * Math.max(0, sizesOf(rater).indexOf(Math.abs(code)));
const codeAt = (rater, place) => { const sizes = sizesOf(rater); return Math.sign(place) * sizes[Math.min(sizes.length - 1, Math.abs(place))]; };
/* The line between a place and the next one up (towards the Democrats), in units of doubt. */
const lineAbove = (rater, place) => (place >= 0 ? rater.cuts[place] : -rater.cuts[-place - 1]);

/* Where a race belongs on a rater's ladder for an expected margin of `z` doubts. */
const placeFor = (rater, z) => {
    const size = Math.abs(z);
    let place = 0;
    while(place < rater.cuts.length && size >= rater.cuts[place]) place += 1;
    return Math.sign(z) * place;
};

/* A rating in words: "Lean D", "Toss Up", "Safe R". */
const labelOf = (rater, code) => {
    if(code === null || code === undefined) return "";
    const word = rater.words[Math.abs(code)] || rater.words[2];
    return code === 0 ? word : word + (code > 0 ? " D" : " R");
};
const sideOf = code => (code > 0 ? "D" : code < 0 ? "R" : "");

/* Has a rater begun to rate an office for the election of `cycle`? */
const begun = (rater, office, cycle, year, week) => {
    const first = rater.first[office];
    if(!first) return false;
    const from = (cycle - first[0]) * 100 + first[1];
    return year * 100 + week >= from && (year < cycle || (year === cycle && week <= FINAL_WEEK));
};
const isFinal = (cycle, year, week) => year === cycle && week === FINAL_WEEK;
/* Does a rater put out ratings of an office in a given week? (Cook's offices take turns.) */
const publishes = (rater, office, cycle, year, week) => {
    if(!begun(rater, office, cycle, year, week)) return false;
    if(isFinal(cycle, year, week)) return true;
    const first = rater.first[office];
    if(year * 100 + week === (cycle - first[0]) * 100 + first[1]) return true;
    const every = rater.every * (year < cycle ? 2 : 1);
    return (year * 52 + week + (rater.share < 1 ? 0 : OFFICES.indexOf(office))) % every === 0;
};

/* How a rater sees a race: { z } – the margin it expects, in units of its own doubt.
     seat = { key, margin, sigma, base, polled }   margin: what the evidence says (D − R); base: what the
                                                   seat and its candidates say, in an average year; sigma:
                                                   the doubt the save's elections warrant on the eve
     seed – the save's and the cycle's */
const perceive = (rater, seat, seed) => {
    const doubt = CAUTION * Math.max(0.005, seat.sigma);
    const own = rater.noise * doubt * Math.max(-2.2, Math.min(2.2, new Rng("rater|" + seed + "|" + rater.id + "|" + seat.key).normal()));
    const follow = seat.polled ? rater.polled : rater.heed;
    const margin = seat.base + follow * (seat.margin - seat.base) + own;
    return { margin, z: margin / doubt };
};

/* How far a rating may stand against a sitting member who runs again, as places from Toss-up – or null where
   nothing holds it back (nobody sits, the lines were redrawn, or it is the rater's last word). */
const againstMember = (seat, when, final) => {
    if(final || seat.redrawn === true || (seat.holder !== "D" && seat.holder !== "R")) return null;
    return when.year === when.cycle && when.week >= LATE_WEEK ? 1 : 0;
};

/* One week of one rater for one office.
     seats – [{ key, margin, sigma, base, polled, only ("D" | "R" where only that side stands),
                holder ("D" | "R": the side of a sitting member who runs again), redrawn (its lines are not
                the ones that elected them), fresh (it is another race than the one last rated) }]
     held  – { key: rating } as they stand (not changed)
     when  – { cycle, year, week, seed, catchUp }
   Returns { ratings: { key: rating }, changes: [{ key, from, to }], published } – `from` null for a first
   rating. Nothing changes in a week the rater does not publish – unless the ratings are only now being taken
   up (`catchUp`: a save that was played without them): then whoever has begun to rate the office says where
   it stands. */
const publish = (rater, office, seats, held, when) => {
    const ratings = Object.assign({}, held || {});
    const changes = [];
    if(!publishes(rater, office, when.cycle, when.year, when.week) && !(when.catchUp === true && begun(rater, office, when.cycle, when.year, when.week))) return { ratings, changes, published: false };
    const final = isFinal(when.cycle, when.year, when.week);
    seats.forEach(seat => {
        const before = Object.prototype.hasOwnProperty.call(ratings, seat.key) ? ratings[seat.key] : null;
        /* A race only one side stands in is that side's, as sure as the scale goes – whatever the seat. */
        if(seat.only === "D" || seat.only === "R") {
            const sure = codeAt(rater, (seat.only === "D" ? 1 : -1) * (sizesOf(rater).length - 1));
            if(sure !== before) { ratings[seat.key] = sure; changes.push({ key: seat.key, from: before, to: sure }); }
            return;
        }
        const seen = perceive(rater, seat, when.seed);
        let place;
        if(before === null || seat.fresh === true) place = placeFor(rater, seen.z);
        else {
            place = placeOf(rater, before);
            const wanted = placeFor(rater, seen.z);
            if(wanted !== place) {
                /* (a letter gets round to some of the races due a move, a full batch – and the final one – to all) */
                if(!final && rater.share < 1 && new Rng("letter|" + when.seed + "|" + rater.id + "|" + seat.key + "|" + when.year + "|" + when.week).next() > rater.share) return;
                const hold = final ? rater.hold / 2 : rater.hold;
                const far = Math.abs(wanted - place);
                let steps = final ? far : far >= 3 ? 2 : 1;
                const up = wanted > place;
                while(steps > 0 && (up ? seen.z >= lineAbove(rater, place) + hold : seen.z < lineAbove(rater, place - 1) - hold)) { place += up ? 1 : -1; steps -= 1; }
            }
        }
        /* The Crystal Ball's last word has no Toss-ups: every race is leant one way – the way it sees it. */
        if(final && !rater.finalTossUps && place === 0) place = seen.z > 0 ? 1 : seen.z < 0 ? -1 : (seat.base >= 0 ? 1 : -1);
        const limit = againstMember(seat, when, final);
        if(limit !== null) { const own = seat.holder === "D" ? 1 : -1; if(own * place < -limit) place = limit ? -own * limit : 0; }
        const code = codeAt(rater, place);
        if(code !== before) { ratings[seat.key] = code; changes.push({ key: seat.key, from: before, to: code }); }
    });
    return { ratings, changes, published: true };
};

/* A rater's record: its last ratings against the results.
     ratings – { key: rating }, results – { key: "D" | "R" | anything else for neither }
   Returns { rated, called (not Toss-up), right, tossUps: { D, R }, sizes: { 1..4: { n, held } }, missed: [keys] }. */
const score = (ratings, results) => {
    const out = { rated: 0, called: 0, right: 0, tossUps: { D: 0, R: 0 }, sizes: {}, missed: [] };
    Object.keys(ratings || {}).forEach(key => {
        const code = ratings[key], won = results ? results[key] : null;
        if(won !== "D" && won !== "R") return;
        out.rated += 1;
        if(code === 0) { out.tossUps[won] += 1; return; }
        out.called += 1;
        const size = Math.abs(code);
        if(!out.sizes[size]) out.sizes[size] = { n: 0, held: 0 };
        out.sizes[size].n += 1;
        if(sideOf(code) === won) { out.right += 1; out.sizes[size].held += 1; }
        else out.missed.push(key);
    });
    return out;
};

/* Seats by category for one rater: [Solid R … Toss-up … Solid D] as { code, n } – the categories it uses. */
const tally = (rater, ratings) => {
    const sizes = sizesOf(rater);
    const codes = sizes.slice(1).reverse().map(size => -size).concat([0]).concat(sizes.slice(1));
    const counts = new Map(codes.map(code => [code, 0]));
    Object.keys(ratings || {}).forEach(key => { if(counts.has(ratings[key])) counts.set(ratings[key], counts.get(ratings[key]) + 1); });
    return codes.map(code => ({ code, n: counts.get(code) }));
};

module.exports = { RATERS, OFFICES, ELECTION_WEEK, FINAL_WEEK, LATE_WEEK, CAUTION, raterOf, labelOf, sideOf, sizesOf, placeOf, placeFor, begun, publishes, isFinal, perceive, publish, score, tally };
