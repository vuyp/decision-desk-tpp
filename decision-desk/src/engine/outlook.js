/* Decision Desk – engine/outlook.js
   Where is the whole thing heading? The running estimate of a chamber, or of the electoral college, that a
   network shows beside its calls: so many seats for each party, give or take so many, and each side's chance
   of a majority. (NBC News put the House at 220 Republican seats, plus or minus ten, the morning after the
   2022 election, and narrowed it over the following week to 221 plus or minus two; the result was 222. The
   New York Times' needle gives the chance of control and the expected seats the same way.)

   It is made from what every race's own estimate says at that moment (estimate.js) – nothing here knows a
   result. A race a desk has called counts for the side it was called for. A race still open counts for each
   side by its chance; and because estimates miss together on a night (one party beats its polls nearly
   everywhere, or falls short of them nearly everywhere), the open races are not treated as so many separate
   coin tosses: the night's common swing is tried at each of a range of sizes, the races are added up under
   each, and the results are averaged. That is what makes the range honest early in the night – twenty close
   seats do not split ten and ten – and what lets it narrow once the country's count has shown which way the
   night is leaning.

   Pure functions; nothing here touches the game. */

"use strict";

const { chanceOf } = require("./estimate.js");

/* The common swing, in standard errors, at the middle of each of fifteen equally likely slices. */
const SWINGS = [-1.8339, -1.2816, -0.9674, -0.7279, -0.5244, -0.3407, -0.1679, 0, 0.1679, 0.3407, 0.5244, 0.7279, 0.9674, 1.2816, 1.8339];
/* How much of a race's own uncertainty is its own at the least, whatever the night's common swing is put at. */
const OWN_FLOOR = 0.35;
/* The range given is the one the result falls inside nine times in ten. */
const RANGE = 1.645;

const SIDES = ["D", "R"];

/* The picture of one body.
     units   – one per race: { weight (seats: 1; electors: the state's), called: "D" | "R" | "O" (the side a desk has
               called it for) | "pending" (decided, but not tonight: a runoff) } for a race that is settled, or
               { weight, a, b (the sides of its two leading candidates: "D" | "R" | "O"), margin (the first one's
               estimated final lead, as a share of the vote), sigma (how unsure that is), tilt (how much of a
               swing to the Democrats is a swing to the first candidate: 1, −1, or in between) } for one that is open
               Maine and Nebraska divide their electors: `lesser` is how many of a unit's weight go to the
               candidate who loses it (0 as a rule), and on a settled unit `lesserSide` says whose side that is.
     options – { base: { D, R } seats that are not at stake tonight, majority (how many win it; half of
               everything plus one if left out), shared (the size of the night's common swing, as a margin) }
   Returns { total, majority, open (how many races are not settled), pending (how many units wait for another day),
     D: { held (base + called), expected, low, high, chance }, R: { … },
     neither (the chance that nobody reaches the majority tonight) } – or null with nothing to add up. */
const outlook = (units, options) => {
    const list = (Array.isArray(units) ? units : []).filter(unit => unit && unit.weight > 0);
    if(!list.length) return null;
    const settings = options || {};
    const base = { D: Math.max(0, Number(settings.base && settings.base.D) || 0), R: Math.max(0, Number(settings.base && settings.base.R) || 0) };
    const total = base.D + base.R + list.reduce((sum, unit) => sum + unit.weight, 0) + Math.max(0, Number(settings.others) || 0);
    const majority = Number.isFinite(settings.majority) && settings.majority > 0 ? settings.majority : Math.floor(total / 2) + 1;
    const shared = Math.max(0, Number(settings.shared) || 0);
    const held = { D: base.D, R: base.R };
    const open = [];
    let pending = 0;
    list.forEach(unit => {
        if(unit.called === "pending") { pending += 1; return; }
        const lesser = Math.max(0, Math.min(unit.weight, Number(unit.lesser) || 0));
        if(unit.called) {
            if(unit.called === "D" || unit.called === "R") held[unit.called] += unit.weight - lesser;
            if(lesser > 0 && (unit.lesserSide === "D" || unit.lesserSide === "R")) held[unit.lesserSide] += lesser;
            return;
        }
        const sigma = Math.max(1e-5, Number(unit.sigma) || 0);
        /* What is left of the race's uncertainty once the common swing is taken out of it. */
        const own = Math.sqrt(Math.max(sigma * sigma - shared * shared, OWN_FLOOR * OWN_FLOOR * sigma * sigma));
        open.push({ weight: unit.weight, lesser, a: unit.a, b: unit.b, margin: Number(unit.margin) || 0, own, tilt: Math.max(-1, Math.min(1, Number(unit.tilt) || 0)) });
    });
    const reach = { D: held.D, R: held.R };              // the most each side could still get to
    open.forEach(unit => SIDES.forEach(side => { if(unit.a === side || unit.b === side) reach[side] += unit.weight - unit.lesser; }));

    const sums = { D: { mean: 0, square: 0, spread: 0, chance: 0 }, R: { mean: 0, square: 0, spread: 0, chance: 0 } };
    let neither = 0;
    SWINGS.forEach(swing => {
        const mean = { D: held.D, R: held.R };
        const variance = { D: 0, R: 0 };
        open.forEach(unit => {
            const first = chanceOf(unit.margin + unit.tilt * shared * swing, unit.own);
            SIDES.forEach(side => {
                if(unit.a !== side && unit.b !== side) return;
                /* The chance this side carries it; carrying it is worth all but the lesser part, and losing
                   it to the other of the two the lesser part. */
                const share = (unit.a === side ? first : 0) + (unit.b === side ? 1 - first : 0);
                const stake = unit.weight - 2 * unit.lesser;
                mean[side] += unit.lesser + stake * share;
                variance[side] += stake * stake * share * (1 - share);
            });
        });
        const won = {};
        SIDES.forEach(side => {
            const sd = Math.sqrt(variance[side]);
            /* (Seats come whole: the chance of at least `majority` is that of more than majority − ½. A side
               that already holds a majority has one, and one that cannot reach it has not, whatever a
               bell curve says about the tails.) */
            won[side] = held[side] >= majority ? 1 : reach[side] < majority ? 0
                : sd > 1e-9 ? chanceOf(mean[side] - (majority - 0.5), sd) : mean[side] >= majority - 0.5 ? 1 : 0;
            sums[side].mean += mean[side];
            sums[side].square += mean[side] * mean[side];
            sums[side].spread += variance[side];
            sums[side].chance += won[side];
        });
        neither += Math.max(0, 1 - won.D - won.R);
    });
    const count = SWINGS.length;
    const out = { total, majority, open: open.length, pending, neither: Math.max(0, Math.min(1, neither / count)) };
    SIDES.forEach(side => {
        const expected = sums[side].mean / count;
        const sd = Math.sqrt(Math.max(0, sums[side].spread / count + sums[side].square / count - expected * expected));
        out[side] = {
            held: held[side], expected,
            low: Math.max(held[side], Math.min(reach[side], Math.round(expected - RANGE * sd))),
            high: Math.max(held[side], Math.min(reach[side], Math.round(expected + RANGE * sd))),
            chance: Math.max(0, Math.min(1, sums[side].chance / count))
        };
    });
    return out;
};

/* The tipping point: the state – or the seat – that put the winning side over the top. Its wins are set in
   order from the widest to the narrowest, behind whatever it holds that was not at stake, and added up: the
   one with which it reaches what it needs is the tipping point. (Wisconsin in 2016 and in 2020 – carried by
   0.63 points that year, while the country was carried by 4.5 – and Pennsylvania in 2024.) A chamber has one
   too: the seat that made the majority.
     units   – one per race decided: { weight, side ("D" | "R": who carried it; anything else counts for
               nobody), margin (the winner's lead, as a share of the vote), lesser, lesserSide (see `outlook`) }
     options – { base: { D, R } (not at stake), needs: { D, R } (what each side needs: the majority – or, for the
               side a tie is broken for, half), majority (for both, where `needs` is left out) }
   Returns { side, unit, reached (what the side had with that unit), needs, total (what it ended with) } – or
   null when neither side got there on these races (nobody did, both did, or one held enough already).
   The part of a divided state's electors that went to the side that lost the state (Maine, Nebraska) is
   counted for that side before any of its states: no race here says by how much it was carried. */
const tippingPoint = (units, options) => {
    const settings = options || {};
    const list = (Array.isArray(units) ? units : []).filter(unit => unit && unit.weight > 0);
    if(!list.length) return null;
    const start = { D: Math.max(0, Number(settings.base && settings.base.D) || 0), R: Math.max(0, Number(settings.base && settings.base.R) || 0) };
    const won = { D: [], R: [] };
    let all = start.D + start.R;
    list.forEach(unit => {
        all += unit.weight;
        const lesser = Math.max(0, Math.min(unit.weight, Number(unit.lesser) || 0));
        if(lesser > 0 && (unit.lesserSide === "D" || unit.lesserSide === "R")) start[unit.lesserSide] += lesser;
        if(unit.side === "D" || unit.side === "R") won[unit.side].push({ unit, worth: unit.weight - lesser, margin: Number.isFinite(unit.margin) ? unit.margin : 0 });
    });
    const majority = Number.isFinite(settings.majority) && settings.majority > 0 ? settings.majority : Math.floor(all / 2) + 1;
    const needOf = side => { const given = Number(settings.needs && settings.needs[side]); return Number.isFinite(given) && given > 0 ? given : majority; };
    const totalOf = side => start[side] + won[side].reduce((sum, item) => sum + item.worth, 0);
    const over = SIDES.filter(side => totalOf(side) >= needOf(side));
    if(over.length !== 1) return null;
    const side = over[0];
    const needs = needOf(side);
    if(start[side] >= needs) return null;
    /* (widest first; equal margins stay in the order given) */
    const ordered = won[side].map((item, at) => ({ item, at })).sort((a, b) => b.item.margin - a.item.margin || a.at - b.at).map(entry => entry.item);
    let reached = start[side];
    for(let i = 0; i < ordered.length; i += 1) {
        reached += ordered[i].worth;
        if(reached >= needs) return { side, unit: ordered[i].unit, reached, needs, total: totalOf(side) };
    }
    return null;
};

module.exports = { outlook, tippingPoint, SWINGS };
