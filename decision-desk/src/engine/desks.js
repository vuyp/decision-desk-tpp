/* Decision Desk – engine/desks.js
   The decision desks: who calls the races, and how each of them goes about it.

   On a real election night there is not one desk but several, and they do not move together. They work from
   the same count, but each has its own way of reading it, its own bar for being sure, and its own rules
   about what it will not do – so one desk calls a state before midnight and another holds out until the
   following afternoon, and now and then the quickest of them has to take a call back.

   A desk here is a set of numbers (see the fields below) for the rule in desk.js. The built-in ones are
   modelled on the public record of real desks, the 2026 midterms included:

     – what each says about how it calls races: the AP's "no path left for the trailing candidate" and its
       half-point recount zone, NBC's 99.5%;
     – how they have called against one another. By Decision Desk HQ's own count it was ahead of the AP in
       79% of races in the 2026 cycle, by 24 minutes on average and 18 in the typical case – a steady lead
       of a quarter of an hour, not an occasional one of hours – which is why most of the difference
       between the desks here is in how long each takes to put a call out, and less of it in how sure each
       wants to be. In a close race the gap opens up: Decision Desk HQ and Fox News had the 2024 presidency
       hours before the AP and the other networks, and Fox had Arizona in 2020;
     – calls at poll close: on 3 November 2026 the AP's came a minute or two after the hour (Massachusetts
       at 8:01), and it did not call at poll close two Senate races that ended 18 and 20 points apart
       (Georgia's and North Carolina's, both called within the hour);
     – how often a call has to be taken back: rarely. Decision Desk HQ counts four retractions in federal and
       statewide races since it was founded, the latest in a special primary in February 2026; the AP has
       had to do it too.

   Since November 2025 the AP, Fox News and the four networks share one survey of voters (the Voter Poll,
   run by SSRS), which replaced both AP VoteCast and the networks' exit poll; Decision Desk HQ is not part
   of it. They are simulations for a game: none of those organisations has anything to do with this mod,
   and what a desk does here on a given night is the roll of this game's dice, not a claim about what the
   real one would do.

   Every desk reads the same estimate of a race (estimate.js) and adds a reading of its own to it: a lean
   that stays with it for the race, and a drift that comes and goes during the count. How far a reading may
   stray is the desk's `spread`.

   Pure functions; nothing here touches the game. */

"use strict";

const { Rng } = require("../util/rng.js");

/* Offices by how widely they are covered. Every desk calls the races of the first group; the second and
   third only where a desk says so. */
const NATIONAL = ["president", "usSenate", "governor", "usHouse"];
/* The offices of a state that only the wire services call: its legislature, and the statewide offices below
   the governor (lieutenant governor, attorney general, secretary of state and so on, where a mod adds them).
   The networks' desks call the top of the ticket; the AP calls every contested race there is – about five
   thousand of them in November 2026 – and Decision Desk HQ most of them. */
const STATE = ["stateHouse", "stateSenate"].concat(require("./offices.js").OFFICE_ORDER);
const LOCAL = ["mayor", "cityCouncil", "schoolBoard"];

/* The built-in desks. Fields:
     id, name, full     how the desk is referred to: in settings, in a column heading, in a sentence
     confidence         standard errors of cushion it wants before calling (2.6 ≈ 99.5% sure)
     closeSigma         how wary it is of calling a race unseen: it calls a race the moment the polls close
                        only if the lead it expects is confidence × this, taken together with how far out
                        the expectation itself may be (see closeDoubt in desk.js; lower: it calls more
                        races at poll close). With the built-in numbers a race the game polled is called at
                        poll close from a lead of about 12 to 16 points; one nobody polled, a House seat,
                        from 23 to 33, coming down to 14 to 19 over the first tenth of its vote.
     closeLag           [from, to] minutes after poll close at which such a call is put out
     recountMargin      it does not call a race during the count while it expects the margin to end inside this
     trailingMinCounted how much must be counted before it calls a candidate who is behind on the board
     recountSafe        once the count is complete, it calls a race that is going to a recount only if the lead
                        is at least this share of the vote
     spread             how far its reading of a race strays from the common estimate, in standard errors of
                        that estimate
     lag                [from, to] minutes between its being sure and its saying so (most calls come near the
                        quick end of the range)
     covers             offices beyond the national ones that it calls: "state" (legislatures), "local"
     seatMargin,        a legislative seat is not called during the count while the desk expects it to end inside
     seatVotes          this share of the vote, or this many votes: a few hundred ballots found in a canvass turn
                        a district of twenty thousand voters around, and nobody is waiting on the call. (The AP
                        holds its calls of legislative races inside two points or 200 votes.) Left out: no such rule.
   A desk that asks for less cushion and strays further from the common estimate calls sooner – and is the
   one that, once in a while, calls a race for the candidate who goes on to lose it. */
const BUILT_IN = [
    {
        id: "ap", name: "AP", full: "The Associated Press",
        confidence: 2.6, closeSigma: 0.034, recountMargin: 0.005, trailingMinCounted: 0.6, recountSafe: 0.002,
        spread: 0.35, lag: [7, 28], closeLag: [1, 3], covers: ["state", "local"], seatMargin: 0.02, seatVotes: 200
    },
    {
        id: "ddhq", name: "DDHQ", full: "Decision Desk HQ",
        confidence: 2.12, closeSigma: 0.052, recountMargin: 0.003, trailingMinCounted: 0.5, recountSafe: 0.0015,
        spread: 0.8, lag: [2, 16], closeLag: [0, 0.5], covers: ["state"]
    },
    {
        id: "fox", name: "Fox News", full: "the Fox News Decision Desk",
        confidence: 2.25, closeSigma: 0.037, recountMargin: 0.004, trailingMinCounted: 0.5, recountSafe: 0.002,
        spread: 0.62, lag: [3, 16], closeLag: [0, 1], covers: []
    },
    {
        id: "nbc", name: "NBC News", full: "the NBC News Decision Desk",
        confidence: 2.6, closeSigma: 0.037, recountMargin: 0.005, trailingMinCounted: 0.6, recountSafe: 0.002,
        spread: 0.4, lag: [6, 26], closeLag: [0, 1], covers: []
    },
    {
        id: "abc", name: "ABC News", full: "the ABC News Decision Desk",
        confidence: 2.7, closeSigma: 0.037, recountMargin: 0.005, trailingMinCounted: 0.6, recountSafe: 0.002,
        spread: 0.4, lag: [7, 28], closeLag: [0, 1], covers: []
    },
    {
        id: "cbs", name: "CBS News", full: "the CBS News Decision Desk",
        confidence: 2.65, closeSigma: 0.037, recountMargin: 0.005, trailingMinCounted: 0.6, recountSafe: 0.002,
        spread: 0.4, lag: [7, 28], closeLag: [0, 1], covers: []
    },
    {
        id: "cnn", name: "CNN", full: "the CNN Decision Desk",
        confidence: 2.9, closeSigma: 0.044, recountMargin: 0.006, trailingMinCounted: 0.65, recountSafe: 0.0025,
        spread: 0.35, lag: [9, 32], closeLag: [0, 1.5], covers: []
    }
];

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const NUMBERS = ["confidence", "closeSigma", "recountMargin", "trailingMinCounted", "recountSafe", "spread"];

/* One desk, tidied: every number in range, anything missing taken from the desk it is based on (or the first
   built-in one). Returns null for something that is not a desk. */
const tidy = (given, base) => {
    if(!given || typeof given !== "object") return null;
    const id = String(given.id || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if(!id) return null;
    const from = base || BUILT_IN[0];
    const desk = { id, name: String(given.name || from.name || id).slice(0, 24), full: String(given.full || given.name || from.full || id).slice(0, 60) };
    NUMBERS.forEach(key => { desk[key] = Number.isFinite(Number(given[key])) && given[key] !== null && given[key] !== "" ? Number(given[key]) : from[key]; });
    desk.confidence = clamp(desk.confidence, 1, 5);
    desk.closeSigma = clamp(desk.closeSigma, 0.03, 0.3);
    desk.recountMargin = clamp(desk.recountMargin, 0, 0.03);
    desk.trailingMinCounted = clamp(desk.trailingMinCounted, 0, 1);
    desk.recountSafe = clamp(desk.recountSafe, 0, 0.02);
    desk.spread = clamp(desk.spread, 0, 1.5);
    const pair = (value, fallback) => (Array.isArray(value) && value.length === 2 && value.every(item => Number.isFinite(Number(item))) ? value.map(Number) : fallback);
    const lag = pair(given.lag, from.lag);
    desk.lag = [clamp(Math.min(lag[0], lag[1]), 0, 120), clamp(Math.max(lag[0], lag[1]), 0, 120)];
    const closeLag = pair(given.closeLag, from.closeLag || [0, 1]);
    desk.closeLag = [clamp(Math.min(closeLag[0], closeLag[1]), 0, 30), clamp(Math.max(closeLag[0], closeLag[1]), 0, 30)];
    desk.covers = (Array.isArray(given.covers) ? given.covers : from.covers || []).filter(value => value === "state" || value === "local");
    const own = (key, top) => { const value = given[key] !== undefined && given[key] !== null && given[key] !== "" ? Number(given[key]) : Number(from[key]); return Number.isFinite(value) ? clamp(value, 0, top) : 0; };
    desk.seatMargin = own("seatMargin", 0.1);
    desk.seatVotes = own("seatVotes", 5000);
    return desk;
};

/* The desks of a night.
     config.desks    optional: a list of desks, each either the id of a built-in one or an object – a built-in
                     id with some numbers changed, or a desk of the player's own (it then needs a name)
     config.deskOff  optional: ids left out
   Returns the list, never empty (AP alone if everything else was taken out). */
const resolveDesks = config => {
    const settings = config || {};
    const off = new Set((Array.isArray(settings.deskOff) ? settings.deskOff : []).map(id => String(id).toLowerCase()));
    const builtIn = new Map(BUILT_IN.map(desk => [desk.id, desk]));
    const wanted = Array.isArray(settings.desks) && settings.desks.length ? settings.desks : BUILT_IN.map(desk => desk.id);
    const out = [];
    const seen = new Set();
    wanted.forEach(entry => {
        const given = typeof entry === "string" ? { id: entry } : entry;
        const key = given && typeof given === "object" ? String(given.id || "").trim().toLowerCase() : "";
        const desk = tidy(given, builtIn.get(key));
        if(!desk || seen.has(desk.id) || off.has(desk.id) || out.length >= 12) return;
        seen.add(desk.id);
        out.push(desk);
    });
    if(!out.length) out.push(tidy(BUILT_IN[0], BUILT_IN[0]));
    return out;
};

/* Does a desk call races for this office? */
const covers = (desk, type) => NATIONAL.includes(type) || (STATE.includes(type) && desk.covers.includes("state")) || (LOCAL.includes(type) && desk.covers.includes("local"));

/* The numbers of a desk in the form desk.js takes them, on top of any general tuning. A `confidence` in the
   general tuning (config.json's `desk.confidence`; 2.6 unless changed) moves every desk together: 2.9 makes
   each of them about a tenth more patient, whatever its own bar. */
const BASE_CONFIDENCE = 2.6;
const SEATS = ["stateHouse", "stateSenate"];
/* `type`: the office of the race the numbers are for (a desk's rule for legislative seats applies to those). */
const optionsFor = (desk, tuning, type) => {
    const general = tuning || {};
    const asked = Number(general.confidence);
    const scale = Number.isFinite(asked) && asked > 0 ? asked / BASE_CONFIDENCE : 1;
    const seat = SEATS.includes(type);
    return Object.assign({}, general, {
        confidence: clamp(desk.confidence * scale, 1, 6), closeSigma: desk.closeSigma, recountMargin: desk.recountMargin,
        trailingMinCounted: desk.trailingMinCounted, recountSafe: desk.recountSafe,
        holdMargin: seat ? Number(desk.seatMargin) || 0 : 0, holdVotes: seat ? Number(desk.seatVotes) || 0 : 0
    });
};

/* One minute of the night in the game's clock units (100 an hour). */
const MINUTE = 100 / 60;

/* How one desk sees one race: what desk.js needs besides the desk's numbers.
     desk    a desk (resolveDesks)
     race    { id, timeline, read: { margin, sigma } | null }
     seed    the night's seed
   Returns { margin(index) → the desk's own estimate of the final margin at that entry of the timeline,
   sigma(index) → how unsure the common estimate is there (both null without a read: the desk then goes by
   the rule alone), lag (clock units between being sure and saying so), closeLag (the same for a call made
   as the polls close), caution (a multiplier on its patience in this race), seen(index) → the share of the
   vote the desk believes is counted (null where it knows: no estimate of turnout to be wrong about) }. */
const perceive = (desk, race, seed) => {
    const rng = new Rng("desk|" + (seed >>> 0) + "|" + desk.id + "|" + race.id);
    const lean = clamp(rng.normal(), -2, 2);                          // a view of the race that stays with the desk
    const phases = [rng.range(0, 6.283), rng.range(0, 6.283)];
    /* Most calls are put out near the quick end of a desk's range; now and then one takes it a good deal longer. */
    const lag = (desk.lag[0] + (desk.lag[1] - desk.lag[0]) * Math.pow(rng.next(), 1.6)) * MINUTE;
    const caution = clamp(rng.logNormal(0.07), 0.8, 1.25);
    const closeLag = (Array.isArray(desk.closeLag) ? rng.fork("close").range(desk.closeLag[0], desk.closeLag[1]) : 0) * MINUTE;
    const read = race.read;
    const times = race.timeline.times;
    const margin = read ? index => {
        const time = times[Math.min(index, times.length - 1)];
        /* Half of a desk's departure from the common estimate is its standing view, half comes and goes. */
        const drift = (0.9 * Math.sin(phases[0] + time / 170) + 0.5 * Math.sin(phases[1] + time / 61)) / 0.73;
        /* Before the count there is little for the desks to differ about: they have all read the same polls. */
        const own = desk.spread * (0.25 + 0.75 * Math.min(1, read.counted[index] / 0.05));
        return read.margin[index] + own * read.sigma[index] * clamp(0.7 * lean + 0.7 * drift, -1.8, 1.8);
    } : null;
    const sigma = read ? index => read.sigma[index] : null;
    /* How much of the race the desk thinks is counted: the votes in, as a share of the vote it expects – an
       estimate that starts off by the state's miss for the night and is corrected as the count goes on
       (night.js: the expected vote). */
    const miss = Number(race.turnout) || 0;
    const seen = read && miss ? index => {
        const counted = read.counted[index];
        return counted / (1 + miss * Math.pow(Math.max(0, 1 - counted), 1.3));
    } : null;
    return { margin, sigma, lag, caution, closeLag, seen };
};

module.exports = { BUILT_IN, NATIONAL, STATE, LOCAL, MINUTE, resolveDesks, covers, optionsFor, perceive, tidy };
