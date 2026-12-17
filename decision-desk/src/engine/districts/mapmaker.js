/* Decision Desk – engine/districts/mapmaker.js
   Who holds the pen, what they want from the map, and how well they go about it.

   The game decides who redistricts a state: an independent commission, or the legislature – where a party
   needs the votes to pass a plan and, in most states, a governor who will not veto it. This file reads that
   off the state's government (control) and then answers what the game leaves open (intent): a party that can
   draw the map alone does not always draw the same kind of map.

     aggressive   as many seats as the numbers can be made to give, each won by a little
     effective    nearly as many, each won by enough
     defensive    the seats the party has, made safe, and the map otherwise left alone
     restrained   a map close to what a commission would have drawn

   Which it is depends on what there is to gain, on how many seats there are to draw, and on whether the
   state's law forbids favouring a party (which a court can then be asked to enforce). How well it is done is
   a second matter: how long the mapmaker works at it, and how right its numbers are. A party that takes its
   best recent year for the electorate it will face draws seats it then loses.

   Where nobody can draw the map alone – a commission, a court, a legislature that is split, short of the
   votes or vetoed – the map is drawn without regard to parties.

   Pure. */

"use strict";

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/* How the game's own House elections go, measured on recorded games: the Democrat runs a few points ahead of
   the district's make-up (so a seat is even where Republicans lead by `even`), and a result lands about
   `spread` either side of what the make-up says – both as leans (Democrats minus Republicans, as shares of
   everyone). A save's own elections replace these once it has enough of them (electorateFrom). */
const ELECTORATE = { even: -0.035, spread: 0.045 };

/* [lean, margin] of past House elections → { even, spread, races }, blended with the usual values while
   there are few. */
const electorateFrom = rows => {
    const list = (rows || []).filter(row => Array.isArray(row) && Number.isFinite(row[0]) && Number.isFinite(row[1]));
    const n = list.length;
    if(n < 40) return Object.assign({ races: n }, ELECTORATE);
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    list.forEach(([x, y]) => { sx += x; sy += y; sxx += x * x; sxy += x * y; });
    const slope = (n * sxy - sx * sy) / Math.max(1e-9, n * sxx - sx * sx);
    if(!(slope > 0.3 && slope < 1.3)) return Object.assign({ races: n }, ELECTORATE);
    const base = (sy - slope * sx) / n;
    let miss = 0;
    list.forEach(([x, y]) => { const gap = y - base - slope * x; miss += gap * gap; });
    const trust = n / (n + 150);
    return {
        even: clamp(trust * (-base / slope) + (1 - trust) * ELECTORATE.even, -0.1, 0.1),
        spread: clamp(trust * (Math.sqrt(miss / n) / slope) + (1 - trust) * ELECTORATE.spread, 0.03, 0.08),
        races: n
    };
};

/* Who can draw a state's map alone.
     rules      the state's redistricting laws as the game keeps them: { type: "leg" | "ind", veto, margin }
     house, senate   { d, r } – seats held by each party's caucus
     governor   "D" | "R" | null (not known, or neither)
     consents   true when the governor is known to let the map pass (the player, who was asked and did)
   Returns { party: "D" | "R" | null, why } – why: "commission" (the state has one), "split" (the chambers
   are in different hands), "votes" (the majority is short of what the state asks for a plan), "veto" (the
   governor is of the other party and the majority cannot override), or for a party: "trifecta", "override",
   "no veto" (the governor has no say), "unknown" (the legislature's make-up could not be read: the party
   that leads the state is taken to hold it). */
const control = ({ rules, house, senate, governor, consents, leader }) => {
    const law = rules || {};
    if(law.type === "ind") return { party: null, why: "commission" };
    const share = chamber => { const d = Number(chamber && chamber.d) || 0, r = Number(chamber && chamber.r) || 0; return d + r > 0 ? d / (d + r) : null; };
    const h = share(house), s = share(senate);
    if(h === null || s === null) return { party: leader === "D" || leader === "R" ? leader : null, why: "unknown" };
    const of = (value, party) => (party === "D" ? value : 1 - value);
    const party = h > 0.5 && s > 0.5 ? "D" : h < 0.5 && s < 0.5 ? "R" : null;
    if(!party) return { party: null, why: "split" };
    const needed = clamp(Number(law.margin) || 0.5, 0.5, 1);
    if(needed > 0.5 && (of(h, party) < needed - 1e-9 || of(s, party) < needed - 1e-9)) return { party: null, why: "votes" };
    if(!law.veto) return { party, why: governor === party ? "trifecta" : "no veto" };
    if(governor === party || consents) return { party, why: "trifecta" };
    if(of(h, party) >= 2 / 3 - 1e-9 && of(s, party) >= 2 / 3 - 1e-9) return { party, why: "override" };
    return { party: null, why: "veto" };
};

/* The kinds of map a party draws when it can draw alone. `spread`: how big a lead it wants in a seat before
   it counts the seat as won (a range; see draw.js's `favor`). `worth`: what a seat is worth to it beside tidy
   lines. `weights`, `pieces`: what else it cares about, and between how many districts it will share a
   county out. */
const STYLES = {
    aggressive: { spread: [0.022, 0.036], worth: 40, pieces: 3, weights: { numbers: 1, compact: 0.2, counties: 0.6, communities: 0.15, change: 0.3, politics: 1 } },
    effective: { spread: [0.045, 0.065], worth: 34, pieces: 2, weights: { numbers: 1, compact: 0.3, counties: 0.9, communities: 0.2, change: 0.5, politics: 1 } },
    defensive: { spread: [0.08, 0.11], worth: 20, pieces: 2, weights: { numbers: 1, compact: 0.45, counties: 1.2, communities: 0.25, change: 2.5, politics: 1 } },
    restrained: { spread: [0.05, 0.08], worth: 4, pieces: 1, weights: { numbers: 1, compact: 1, counties: 2.5, communities: 0.5, change: 1.5, politics: 1 } }
};
/* How often each, to begin with … */
const ODDS = { aggressive: 0.36, effective: 0.26, defensive: 0.22, restrained: 0.16 };
/* … and what a map drawn without regard to parties cares about. */
const NEUTRAL = { numbers: 1, compact: 1.2, counties: 3, communities: 0.6, change: 0.8, politics: 0 };

/* What a mapmaker is after.
     by        "legislature" | "commission" | "court"
     party     the party that can draw alone ("D" | "R"), or null
     rules     the state's laws: noFavor, compete (and cmpct, intact, which draw.js's caller turns into weights)
     seats     how many districts
     lead      how far the party leads in the state, as a lean, counted from where a seat is even
     held      the share of the state's seats that lean its way now
     clean     true if the map in force was itself drawn without regard to parties
     push      true for a map redrawn between censuses: nobody reopens a map to leave it as it is
     roll      () → a number in [0, 1), the same sequence for the same state and round
   Returns { mode: "partisan", party, side, style, spread, bias, worth, weights, pieces, effort, tries } or
   { mode: "neutral", fresh, compete, weights, pieces }.
   `bias` is how much better the mapmaker thinks its party will do than it will (a lean; it can be negative);
   `effort` and `tries` how long it works at the map. */
const intent = ({ by, party, rules, seats, lead, held, clean, push, roll }) => {
    const law = rules || {};
    const next = typeof roll === "function" ? roll : Math.random;
    const normal = () => { const u = Math.max(1e-9, next()), v = next(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    if(by !== "legislature" || (party !== "D" && party !== "R") || !(seats >= 2)) {
        const weights = Object.assign({}, NEUTRAL);
        /* A court changes no more than it must – unless what it is replacing is somebody's gerrymander. */
        const fresh = !clean;
        if(fresh) weights.change = 0; else if(by === "court") weights.change = 3;
        const compete = by === "commission" && law.compete === true && seats >= 2;
        if(compete) weights.politics = 1;
        return { mode: "neutral", fresh, compete, weights, pieces: 1 };
    }
    const odds = Object.assign({}, ODDS);
    const scale = (key, factor) => { odds[key] *= factor; };
    /* Little to draw with: two or three seats leave a party few lines to move. */
    if(seats <= 3) { scale("aggressive", 0.5); scale("effective", 0.8); scale("restrained", 2); }
    /* A state the party has in hand anyway: there is the other side's last city to carve up, or not. */
    if(lead > 0.12) { scale("aggressive", 0.8); scale("defensive", 1.3); scale("restrained", 1.5); }
    /* A close state with seats to move is where it pays most – and where it is most often done. */
    if(Math.abs(lead) <= 0.06 && seats >= 5) { scale("aggressive", 1.25); scale("effective", 1.15); scale("restrained", 0.6); }
    /* Holding most of the seats already, a party has more to lose than to gain. */
    if(held >= 0.75) { scale("aggressive", 0.6); scale("defensive", 1.6); }
    /* A law against favouring a party is a court case waiting for the map. */
    if(law.noFavor) { scale("aggressive", 0.55); scale("effective", 0.8); scale("restrained", 2.2); }
    /* A map reopened in the middle of a decade is reopened for seats (Texas 2003 and 2025, California 2025). */
    if(push) { scale("aggressive", 2.4); scale("effective", 1.5); scale("defensive", 0); scale("restrained", 0); }
    const total = Object.keys(odds).reduce((sum, key) => sum + odds[key], 0);
    let pick = next() * total, style = "restrained";
    for(const key of Object.keys(odds)) { if(pick < odds[key]) { style = key; break; } pick -= odds[key]; }
    const kind = STYLES[style];
    const spread = kind.spread[0] + (kind.spread[1] - kind.spread[0]) * next();
    /* How wrong its numbers are: a couple of points either way – and those who draw for every last seat are
       the ones who believe their best year. */
    const bias = clamp((style === "aggressive" ? 0.012 : style === "effective" ? 0.004 : 0) + 0.018 * normal(), -0.04, 0.06);
    /* How long it works at the map. */
    const skill = clamp(Math.exp(0.35 * normal()), 0.5, 2.2);
    const effort = style === "restrained" ? 1 : round2(clamp(skill * (style === "defensive" ? 1 : 1.3), 0.6, 2.4));
    const tries = style === "restrained" || seats <= 3 ? 1 : skill > 1.25 ? 2 : 1;
    return { mode: "partisan", party, side: party === "D" ? 1 : -1, style, spread: round4(spread), bias: round4(bias), worth: kind.worth, weights: Object.assign({}, kind.weights), pieces: kind.pieces, effort, tries };
};
const round2 = value => Math.round(100 * value) / 100;
const round4 = value => Math.round(1e4 * value) / 1e4;

/* What draw.js is to be told the mapmaker wants (its `favor`), given how elections really go
   (`electorate`: { even, spread }). A party that thinks itself stronger than it is believes a seat is even
   where it is in fact behind. */
const favorOf = (plan, electorate) => {
    const real = electorate || ELECTORATE;
    if(plan.mode === "partisan") return { side: plan.side, even: real.even - plan.side * plan.bias, spread: plan.spread, worth: plan.worth };
    if(plan.compete) return { compete: true, even: real.even, spread: 0.05, worth: 6 };
    return null;
};

/* The chance that the Democrat wins a district of a given lean, and how many seats a list of leans comes to
   for one side (`side`: 1 Democrats, -1 Republicans; `swing`: a year that much better for the Democrats). */
const winChance = (lean, electorate) => { const real = electorate || ELECTORATE; return 1 / (1 + Math.exp(-1.702 * (lean - real.even) / real.spread)); };
const seatsFor = (leans, side, electorate, swing) => leans.reduce((sum, lean) => { const chance = winChance(lean + (swing || 0), electorate); return sum + (side > 0 ? chance : 1 - chance); }, 0);

module.exports = { control, intent, favorOf, electorateFrom, winChance, seatsFor, ELECTORATE, STYLES, ODDS, NEUTRAL };
