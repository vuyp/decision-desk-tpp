/* Decision Desk – analysis/eve.js
   The eve of an election: what could be expected of each race before anybody voted.

   An upset is a result the people who follow elections did not see coming, and a rating is what they say of
   a race beforehand – so both are measured against what could be known beforehand, and nothing else:

     the seat          its party make-up and its last presidential vote, its incumbent and (for the U.S.
                       House) its state, by what the elections BEFORE this one say such things are worth
     the candidates    how far each of the two has run ahead of, or behind, their party before
                       (analysis/war.js: strength) – not the seat's last margin, which is theirs and not the
                       seat's, and which carries the last year's wave with it
     the year          how the races that are polled (the Senate's and the governors'; the presidency's own)
                       stand against their seats: the mood of the year as far as anybody could see it. The
                       races nobody polls share it – by as much as earlier years say they do – and the rest
                       of their year is a doubt they all share
     the kind of year  a midterm or a presidential year, and the White House: the president's party is marked
                       down on the day of a midterm (no poll shows it), does a little better than usual when
                       its president stands again and badly when the office comes open – by what years of
                       each kind have been worth before
     the polls         the race's own final polling average, by how far such averages have landed from
                       results before

   How sure it is, is measured the same way: how far results have landed from such expectations in the
   elections before, and how often by a lot – results miss by a little most of the time and by a great deal
   once in a while, so the chances come from a curve with tails as fat as the save has shown (Student's t).

   The same reading is made of races still to come (game/forecast.js: the raters), with the polls of the week.

   Pure functions; rows come from analysis/model.js. */

"use strict";

const { fitGroup, solve, OFFICES, TYPICAL, STATE_SHRINK } = require("./model.js");
const { fatLogDensity } = require("../util/stats.js");

/* What of a seat is known before the vote: its registration lean and its last presidential lean. */
const BEFORE = ["R", "B"];
/* Whose polls say what of the year: the presidency's own; the Senate's and the governors' for everybody else. */
const POLLED = { president: "president", usSenate: "other", governor: "other" };
const groupOf = family => (family === "president" ? "president" : "other");
/* How many polled races it takes to know half of the year's mood. */
const MOOD_HALF = 6;
/* How many election years it takes to know half of what an average year is: a save's first election is a year
   with a mood of its own, not the average. */
const AVERAGE_HALF = 3;
/* How much of the polled races' mood an office shares, until a save has shown it (and how firmly that is held:
   as many years, of a mood this size). A legislature follows the country less than Congress does. */
const SHARE = { president: 1, usSenate: 1, governor: 1, usHouse: 1, stateHouse: 0.4, stateSenate: 0.5, stateOffice: 0.8 };
const SHARE_YEARS = 4;
const SHARE_MOOD = 0.03;
/* How far an office's year has been from what the polls said of it, and from a year of its kind with no polls
   to go by – until a save has shown it. */
const MOOD_LEFT = 0.012;
const MOOD_FULL = { president: 0.03, other: 0.018 };
const MOOD_YEARS = 3;
/* The kind of year, as the things a year's mood is read by (each from the Democrats' side):
     level  1 – what the office runs ahead of its seats by, whatever the year
     kind   +1 a midterm, −1 a presidential year – how the two differ whoever is in office
     mid    a midterm: +1 with a Democrat in the White House, −1 with a Republican
     again  a presidential year in which the president stands again: the same sign
     open   a presidential year in which the president does not: the same sign */
const KIND = ["level", "kind", "mid", "again", "open"];
/* What each is worth to the margin until a save has shown it: what the game does, measured on fifty years of
   elections in one save (2030–2080) and checked on another. FULL: with no polls to go by. UNSEEN: what the
   year's polls do not show – the midterm's mark-down, made on the day; the House feeling an open White House
   more than the Senate's and the governors' polls say. OWN: what a race's own polls do not.
   The level is a save's own, and no starting value is given for it. */
const KIND_FULL = { president: [0, 0, 0, 0.012, -0.042], usSenate: [0, 0.012, -0.017, 0.016, -0.049], governor: [0, 0.015, -0.008, 0.025, -0.032], usHouse: [0, 0.016, -0.017, 0.022, -0.043],
    stateHouse: [0, 0.006, -0.003, 0.012, -0.010], stateSenate: [0, 0.001, 0, 0.011, -0.009], stateOffice: [0, 0.013, -0.012, 0.020, -0.040] };
const KIND_UNSEEN = { president: [0, 0, 0, 0, 0], usSenate: [0, 0.002, -0.012, -0.003, -0.003], governor: [0, 0.005, -0.006, 0.008, 0.010], usHouse: [0, 0.002, -0.016, 0, -0.010],
    stateHouse: [0, 0.002, -0.003, 0.005, 0.003], stateSenate: [0, 0, 0, 0, 0], stateOffice: [0, 0.002, -0.010, 0, 0] };
const KIND_OWN = { president: [0, 0, 0, 0, 0], other: [0, 0.002, -0.009, 0, 0] };
/* How firmly each starting value is held: as so many years of the kind. */
const KIND_HELD = [1, 3, 3, 3, 3];
/* The doubt about a seat's own expectation, until the save's elections have shown what it is. */
const SEAT_SIGMA = { president: 0.03, usSenate: 0.04, governor: 0.045, usHouse: 0.04, stateHouse: 0.045, stateSenate: 0.05, stateOffice: 0.035 };
const SEAT_WEIGHT = 8;
/* A seat nobody sits for is harder to read than one whose member runs again: from this many races of each,
   the two are measured apart. */
const SEAT_SPLIT = 40;
/* How far a final polling average lands from the result, until the save has shown it. */
const POLL_SIGMA = 0.03;
const POLL_WEIGHT = 8;
const POLL_RANGE = [0.012, 0.06];
/* The tails: the degrees of freedom tried, the one taken until a save has `TAILS_FROM` races of a kind to
   choose by. (None thinner than 10: a year's races miss together, so a run of quiet years looks more normal
   than elections are – and then a wave comes.) */
const TAILS = [3, 4, 5, 6, 8, 10];
const TAILS_PRIOR = 8;
const TAILS_FROM = 150;

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const dot = (beta, x) => beta.reduce((sum, value, j) => sum + value * x[j], 0);

/* A year as the things its mood is read by (KIND). house: { side: "D" | "R", again: true | false | null } –
   the president's party in the campaign, and whether the president stands again – or null if nobody knows. */
const kindOf = (year, house) => {
    const even = year % 2 === 0, presidential = year % 4 === 0;
    const side = house && house.side === "D" ? 1 : house && house.side === "R" ? -1 : 0;
    return [1, even ? (presidential ? -1 : 1) : 0, even && !presidential ? side : 0, presidential && house && house.again === true ? side : 0, presidential && house && house.again === false ? side : 0];
};

/* Least squares with a pull towards the usual: items [{ x: […], y }], the usual values, how firmly each is held. */
const ridge = (items, usual, firm) => {
    const a = usual.map((unused, j) => usual.map((unused2, k) => (j === k ? firm[j] : 0)));
    const b = usual.map((value, j) => firm[j] * value);
    items.forEach(item => { for(let j = 0; j < usual.length; j += 1) { b[j] += item.x[j] * item.y; for(let k = 0; k < usual.length; k += 1) a[j][k] += item.x[j] * item.x[k]; } });
    return solve(a, b) || usual.slice();
};

/* Everything the elections before `year` say about how to read a race of that year.
     rows        – [{ record: { stateId, … }, family, year, y (the margin), f: { R, B, I }, dem, rep (the two
                   candidates' keys), poll: { margin, polls } | null }] – every measured race of the save
     strengthsAt – year -> Map(candidate key -> { value, races }): strengths from the races before that year
     houseAt     – year -> { side, again } | null: the White House in that year's campaign (see `kindOf`)
   Returns { outlooks(races, given), tune(office), pollSigma }. */
const prepare = (rows, year, strengthsAt, houseAt) => {
    const earlier = rows.filter(row => row.year < year);
    const kinds = new Map();
    const kindAt = at => { if(!kinds.has(at)) kinds.set(at, kindOf(at, houseAt ? houseAt(at) : null)); return kinds.get(at); };
    const byOffice = new Map(OFFICES.map(office => [office, []]));
    earlier.forEach(row => { if(byOffice.has(row.family)) byOffice.get(row.family).push(row); });
    const knownOf = f => BEFORE.filter(key => f[key] !== null && f[key] !== undefined);

    /* The seat: fitted on the earlier races of which the same things were known. */
    const fits = new Map();
    const fitFor = (office, name) => {
        const id = office + "|" + name;
        if(!fits.has(id)) {
            const group = (byOffice.get(office) || []).filter(row => knownOf(row.f).join("") === name);
            const fit = group.length >= 4 ? fitGroup(group.map(row => ({ record: row.record, y: row.y, f: row.f })), name.split(""), office).fit : null;
            /* (the average year: the years seen, less what years of their kinds are worth – a save's first
               elections are a midterm under one president and that president's own, not a fair sample) */
            if(fit) { const usual = KIND_FULL[office] || KIND_FULL.stateOffice; fit.plain = fit.pooled - group.reduce((sum, row) => sum + dot(usual, kindAt(row.year)), 0) / group.length; }
            fits.set(id, fit);
        }
        return fits.get(id);
    };
    const strengthOf = (row, at) => {
        if(row.family === "president") return 0;
        const known = strengthsAt(at);
        const dem = row.dem !== null && row.dem !== undefined ? known.get(row.dem) : null, rep = row.rep !== null && row.rep !== undefined ? known.get(row.rep) : null;
        return (dem ? dem.value : 0) - (rep ? rep.value : 0);
    };
    /* A race in a year like the office's average: { margin, parts, known, fitted }, or null with nothing known. */
    const baseOf = (row, at) => {
        const office = row.family;
        let keys = knownOf(row.f);
        if(!keys.length) return null;
        let fit = fitFor(office, keys.join(""));
        if(!fit) {
            /* (no earlier race of which the same things were known: the most that both know) */
            const found = keys.filter(key => fitFor(office, key))[0];
            if(found) { keys = [found]; fit = fitFor(office, found); }
        }
        const typical = TYPICAL[office] || TYPICAL.usHouse;
        const terms = fit ? fit.terms : (office === "president" ? keys.slice() : keys.concat(["I"]));
        const beta = fit ? fit.beta : terms.map(key => (key === "I" ? typical.i : typical[key.toLowerCase()] / keys.length));
        const part = key => { const j = terms.indexOf(key); const value = row.f[key]; return j === -1 || value === null || value === undefined ? 0 : beta[j] * value; };
        const state = fit ? fit.byState.get(row.record.stateId) : null;
        const parts = { lean: part("R") + part("B"), incumbency: part("I"), state: state ? state.sum / (state.n + STATE_SHRINK) : 0,
            average: fit ? fit.plain * fit.moods.size / (fit.moods.size + AVERAGE_HALF) : 0, candidates: strengthOf(row, at) };
        return { margin: parts.lean + parts.incumbency + parts.state + parts.average + parts.candidates, parts, known: keys.join(""), open: !row.f.I, fitted: Boolean(fit) };
    };

    /* The earlier races as they would have been read: each one's seat, and how its result stood against it. */
    const read = [];
    earlier.forEach(row => { const base = baseOf(row, row.year); if(base) read.push({ row, base, miss: row.y - base.margin }); });

    /* What the polls said of each earlier year: the polled races against their seats. */
    const saidOf = items => {
        let sum = 0, n = 0;
        items.forEach(item => { sum += item.poll.margin - item.base; n += 1; });
        return { value: n ? sum / (n + MOOD_HALF) : 0, known: n / (n + MOOD_HALF), polls: n };
    };
    const polledBy = new Map();
    read.forEach(item => {
        const group = POLLED[item.row.family];
        if(!group || !item.row.poll) return;
        const id = group + "|" + item.row.year;
        if(!polledBy.has(id)) polledBy.set(id, []);
        polledBy.get(id).push({ poll: item.row.poll, base: item.base.margin });
    });
    const said = new Map();
    polledBy.forEach((items, id) => said.set(id, saidOf(items)));
    const NOTHING = { value: 0, known: 0, polls: 0 };
    const saidIn = (family, at) => said.get(groupOf(family) + "|" + at) || NOTHING;

    /* What a race's own polls have not shown, by the kind of year: the polled races' results against their
       final averages, a year at a time. */
    const shifts = new Map();
    const shiftOf = family => {
        const group = POLLED[family] || "other";
        if(!shifts.has(group)) {
            const years = new Map();
            earlier.forEach(row => {
                if(!row.poll || (POLLED[row.family] || "other") !== group) return;
                const entry = years.get(row.year) || { sum: 0, n: 0 };
                entry.sum += row.y - row.poll.margin; entry.n += 1;
                years.set(row.year, entry);
            });
            const items = [];
            years.forEach((entry, at) => { if(entry.n >= 3) items.push({ x: kindAt(at), y: entry.sum / entry.n }); });
            shifts.set(group, ridge(items, KIND_OWN[group] || KIND_OWN.other, KIND_HELD));
        }
        return shifts.get(group);
    };

    /* How far final polling averages have landed from results, read that way. */
    let pollSquares = 0, pollCount = 0;
    earlier.forEach(row => { if(row.poll) { const miss = row.poll.margin + dot(shiftOf(row.family), kindAt(row.year)) - row.y; pollSquares += miss * miss; pollCount += 1; } });
    const pollSigma = clamp(Math.sqrt((pollSquares + POLL_WEIGHT * POLL_SIGMA * POLL_SIGMA) / (pollCount + POLL_WEIGHT)), POLL_RANGE[0], POLL_RANGE[1]);

    /* An office: what a year of each kind is worth to it, how much of the polled races' mood it shares and what
       of the kind of year they do not show, how far its year has been from all that, and how far a race lands
       from its seat once the year is taken out. */
    const tunes = new Map();
    const tune = office => {
        if(tunes.has(office)) return tunes.get(office);
        const items = read.filter(item => item.row.family === office);
        const years = new Map();
        items.forEach(item => { const entry = years.get(item.row.year) || { sum: 0, n: 0 }; entry.sum += item.miss; entry.n += 1; years.set(item.row.year, entry); });
        const moods = [];
        years.forEach((entry, at) => { if(entry.n >= 3) moods.push({ year: at, mood: entry.sum / entry.n, said: saidIn(office, at), x: kindAt(at) }); });
        const held = KIND_HELD;
        /* (with no polls to go by: the kind of year in full) */
        const kind = ridge(moods.map(item => ({ x: item.x, y: item.mood })), KIND_FULL[office] || KIND_FULL.stateOffice, held);
        /* (with polls: their share of the mood, and the part of the kind of year that is not in them) */
        const polled = moods.filter(item => item.said.polls >= 3);
        const firm = SHARE_YEARS * SHARE_MOOD * SHARE_MOOD;
        const prior = SHARE[office] === undefined ? 1 : SHARE[office];
        const joint = ridge(polled.map(item => ({ x: [item.said.value].concat(item.x.map(value => item.said.known * value)), y: item.mood - (1 - item.said.known) * dot(kind, item.x) })),
            [prior].concat(KIND_UNSEEN[office] || KIND_UNSEEN.stateOffice), [firm].concat(held));
        const share = clamp(joint[0], 0, 1.5);
        const unseen = joint.slice(1);
        const expected = item => share * item.said.value + item.said.known * dot(unseen, item.x) + (1 - item.said.known) * dot(kind, item.x);
        const left = Math.sqrt((polled.reduce((sum, item) => sum + (item.mood - expected(item)) * (item.mood - expected(item)), 0) + MOOD_YEARS * MOOD_LEFT * MOOD_LEFT) / (polled.length + MOOD_YEARS));
        const usual = MOOD_FULL[office] || MOOD_FULL.other;
        const full = Math.sqrt((moods.reduce((sum, item) => sum + (item.mood - dot(kind, item.x)) * (item.mood - dot(kind, item.x)), 0) + MOOD_YEARS * usual * usual) / (moods.length + MOOD_YEARS));
        /* (a race's own miss, with its year's taken out – on races of which the same things were known; failing
           that, on all of the office's) */
        const moodOf = new Map(moods.map(item => [item.year, item.mood]));
        const sums = new Map();
        const all = { squares: 0, n: 0 };
        items.forEach(item => {
            if(!moodOf.has(item.row.year)) return;
            const own = item.miss - moodOf.get(item.row.year);
            [item.base.known, item.base.known + (item.base.open ? "|open" : "|held")].forEach(kind => {
                const entry = sums.get(kind) || { squares: 0, n: 0 };
                entry.squares += own * own; entry.n += 1;
                sums.set(kind, entry);
            });
            all.squares += own * own; all.n += 1;
        });
        const typical = SEAT_SIGMA[office] || 0.045;
        const seat = (known, open) => {
            const apart = sums.get(known + (open ? "|open" : "|held"));
            const entry = apart && apart.n >= SEAT_SPLIT ? apart : sums.get(known) || all;
            return Math.sqrt((entry.squares + SEAT_WEIGHT * typical * typical) / (entry.n + SEAT_WEIGHT));
        };
        const made = { share, kind, unseen, left, full, seat, years: moods.length, polledYears: polled.length, moods };
        tunes.set(office, made);
        return made;
    };

    /* One race, read: its seat, the year as the polls had it and the kind of year it is (`x`), its own polls.
       `drift`: the doubt added to a poll that is not the last one (weeks still to go). `settled` is the doubt
       there would be with the year as well known as polls ever make it – what is left on the eve, whatever
       the week (the raters' doubt: they rate a race as things stand, and move it as the year shows itself). */
    const reading = (office, base, poll, mood, drift, x) => {
        const tuned = tune(office);
        const yearPart = tuned.share * mood.value;
        /* (the kind of year: with polls, what they do not show of it; without, all of it – the sort of year it
           is, and the White House's part in it) */
        const worth = j => (mood.known * tuned.unseen[j] + (1 - mood.known) * tuned.kind[j]) * x[j];
        const kindPart = worth(0) + worth(1), housePart = worth(2) + worth(3) + worth(4);
        const unseen = Math.sqrt(mood.known * tuned.left * tuned.left + (1 - mood.known) * tuned.full * tuned.full);
        const fundamentals = base.margin + yearPart + kindPart + housePart;
        const seat = tuned.seat(base.known, base.open);
        const doubt = Math.hypot(seat, unseen), eve = Math.hypot(seat, tuned.left);
        if(!poll || !Number.isFinite(poll.margin)) return { margin: fundamentals, sigma: doubt, settled: eve, source: "fundamentals", fundamentals, year: yearPart, kind: kindPart, house: housePart };
        const pollDoubt = Math.hypot(pollSigma, drift || 0);
        const own = poll.margin + dot(shiftOf(office), x);
        const a = 1 / (pollDoubt * pollDoubt), b = 1 / (doubt * doubt);
        return { margin: (a * own + b * fundamentals) / (a + b), sigma: Math.sqrt(1 / (a + b)), settled: Math.sqrt(1 / (a + 1 / (eve * eve))), source: "polls and fundamentals", fundamentals, year: yearPart, kind: kindPart, house: housePart };
    };

    /* The tails: of the curves on offer, the one under which the earlier results – polled races and the others
       apart – were the least surprising. */
    const tails = new Map();
    const tailsOf = polled => {
        if(!tails.has(polled)) {
            const z = [];
            read.forEach(item => {
                if(Boolean(item.row.poll) !== polled) return;
                const made = reading(item.row.family, item.base, item.row.poll, saidIn(item.row.family, item.row.year), 0, kindAt(item.row.year));
                if(made.sigma > 0) z.push((item.row.y - made.margin) / made.sigma);
            });
            let best = TAILS_PRIOR;
            if(z.length >= TAILS_FROM) {
                let top = -Infinity;
                TAILS.forEach(df => { const fit = z.reduce((sum, value) => sum + fatLogDensity(value, df), 0); if(fit > top) { top = fit; best = df; } });
            }
            tails.set(polled, best);
        }
        return tails.get(polled);
    };

    /* The races of the year itself – held (walk-forward) or still to come.
         races – rows as above (y not needed); given.drift – see `reading`; given.house – the White House as
                 the game has it today (see `kindOf`), where that says more than the save's elections do
       Returns { races: Map(row -> { margin, sigma, settled, tails, source, base, fundamentals, parts, known,
       poll }), said: { president, other } } – base: the seat and its candidates in an average year;
       fundamentals: the same in the year as it is expected; parts: lean, incumbency, state, average,
       candidates, year (as the polls have it), and what a year of its kind adds to that – kind (a midterm or
       a presidential year) and house (the White House's part in it). */
    const outlooks = (races, given) => {
        const options = given || {};
        const x = options.house !== undefined ? kindOf(year, options.house) : kindAt(year);
        const bases = new Map();
        races.forEach(row => { const base = baseOf(row, year); if(base) bases.set(row, base); });
        const polled = { president: [], other: [] };
        races.forEach(row => { const group = POLLED[row.family]; if(group && row.poll && Number.isFinite(row.poll.margin) && bases.has(row)) polled[group].push({ poll: row.poll, base: bases.get(row).margin }); });
        const mood = { president: saidOf(polled.president), other: saidOf(polled.other) };
        const out = new Map();
        races.forEach(row => {
            const base = bases.get(row);
            if(!base) return;
            const poll = row.poll && Number.isFinite(row.poll.margin) ? row.poll : null;
            const made = reading(row.family, base, poll, mood[groupOf(row.family)], options.drift, x);
            out.set(row, { margin: made.margin, sigma: made.sigma, settled: made.settled, tails: tailsOf(Boolean(poll)), source: made.source, base: base.margin, fundamentals: made.fundamentals,
                parts: Object.assign({}, base.parts, { year: made.year, kind: made.kind, house: made.house }), known: base.known, poll });
        });
        return { races: out, said: mood };
    };

    return { outlooks, tune, pollSigma, tailsOf, shiftOf };
};

module.exports = { prepare, kindOf, BEFORE, MOOD_HALF, TAILS, KIND, USUAL: { SHARE, KIND_FULL, KIND_UNSEEN, KIND_OWN, KIND_HELD } };
