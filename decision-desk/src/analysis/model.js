/* Decision Desk – analysis/model.js
   What should have happened?

   To say a candidate ran ahead of their party, or to call a result an upset, you need to know what the race
   was "supposed" to look like. This file works that out for every general election in the save, the way
   election analysts do: a regression of the result on the things that are known about a seat, fitted to the
   save's own elections so that it reflects how this game world actually behaves.

   For every race between a Democrat and a Republican the model explains the margin (D − R, as a share of the
   vote) with:

     partisan lean     the seat's party registration (Democrats minus Republicans, as a share of registered
                       voters) and its presidential vote relative to the country's
     incumbency        which side, if either, has the incumbent on the ballot
     the year          one "national mood" figure per office and year, shared by every race of that office
     the state         for U.S. House races, how the state's districts as a group run

   Two questions are asked of it, and they are answered apart:

     afterwards  what would replacement-level candidates of each party have got here, in the year as it
                 turned out? (`generic`, the yardstick for WAR: the presidential vote is the same day's in a
                 presidential year, and the year's mood is the one the results show – the race itself left
                 out of it.)
     beforehand  what could be expected of the race on its eve? (`outlook`, the yardstick for upsets, made in
                 analysis/eve.js from the elections before it only: the seat, the two candidates' own
                 records, the year as the polls had it and the kind of year it was, the race's final polls.)

   Between the two stands what the first says of people: a candidate's STRENGTH (analysis/war.js), which the
   second counts on wherever a candidate has run before. A seat's own last margin is in neither: with other
   candidates in it, a seat does not repeat what it did against its lean – its candidates do.

   Not measured: a race without a Democrat and a Republican (or an independent standing in for one); a race
   decided in a last round the other side was not in; and a race in which candidates of neither took more
   than THREE_WAY of the vote – three-cornered fights say little of the two parties' strength in a place.

   Nothing is assumed about how big any effect is: the coefficients, each year's mood and the typical miss
   are all estimated from the save, with mild priors (typical values for the game) that only matter while a
   save has very few elections to learn from.

   Pure functions over records from analysis/records.js; the caller supplies the lookups that need the game. */

"use strict";

const { normalCdf, fatCdf, mean } = require("../util/stats.js");
const { familyOf, STATE_OFFICE } = require("./records.js");
const war = require("./war.js");

/* The kinds of race the model is fitted for. A state's other elected offices, where a mod adds them, are
   fitted together as one kind: there are few of each, and they behave alike. */
const OFFICES = ["president", "usSenate", "governor", "usHouse", "stateHouse", "stateSenate", STATE_OFFICE];

/* Typical values in the game, used as priors: the coefficient each measure of partisanship has when it is the
   only one in the model (r: registration lean; p: presidential lean, the same day's in a presidential year;
   b: presidential lean as it was known before the vote), the incumbency bonus (i) and the usual miss
   (sigma), in shares of the vote. */
const TYPICAL = {
    president:   { r: 0.70, p: 0.00, b: 0.90, i: 0.000, sigma: 0.030 },
    usSenate:    { r: 0.70, p: 0.86, b: 0.80, i: 0.012, sigma: 0.035 },
    governor:    { r: 0.76, p: 0.84, b: 0.82, i: 0.015, sigma: 0.036 },
    usHouse:     { r: 0.80, p: 0.62, b: 0.56, i: 0.008, sigma: 0.034 },
    stateHouse:  { r: 0.50, p: 0.70, b: 0.68, i: 0.060, sigma: 0.038 },
    stateSenate: { r: 0.55, p: 0.76, b: 0.74, i: 0.035, sigma: 0.044 },
    /* (Down the ballot a race follows the top of its ticket as closely as a governor's does.) */
    stateOffice: { r: 0.76, p: 0.82, b: 0.80, i: 0.025, sigma: 0.040 }
};

/* How many races' worth of evidence the priors are given. */
const PRIOR_WEIGHT = 12;
/* A year's mood is pulled towards the office's long-run average as if this many races had shown no mood. */
const YEAR_SHRINK = 3;
/* The same for a state's U.S. House delegation. */
const STATE_SHRINK = 4;
/* The prior on the usual miss counts as this many races. */
const SIGMA_WEIGHT = 8;
/* Polls: how far a final polling average usually lands from the result, until the save has shown otherwise. */
const POLL_SIGMA = 0.03;
/* The share of the vote for candidates of neither side from which a race is no measure of the two. (The
   game's third parties take up to a tenth; an independent with a following, a quarter and more.) */
const THREE_WAY = 0.15;

/* Solve A·x = b (A small and square) by elimination; null if it cannot be solved. */
const solve = (matrix, vector) => {
    const n = vector.length;
    const m = matrix.map((row, i) => row.concat([vector[i]]));
    for(let column = 0; column < n; column += 1) {
        let pivot = column;
        for(let row = column + 1; row < n; row += 1) if(Math.abs(m[row][column]) > Math.abs(m[pivot][column])) pivot = row;
        if(Math.abs(m[pivot][column]) < 1e-12) return null;
        const swap = m[column]; m[column] = m[pivot]; m[pivot] = swap;
        for(let row = 0; row < n; row += 1) {
            if(row === column) continue;
            const factor = m[row][column] / m[column][column];
            for(let k = column; k <= n; k += 1) m[row][k] -= factor * m[column][k];
        }
    }
    return m.map((row, i) => row[n] / row[i]);
};

/* Is a result a measure of the two parties in a place? (Not a race whose runoff is still to come: its result
   is not in yet.) */
const measurable = record => Boolean(record) && !record.baseline && record.stateId !== "US" && record.margin !== null && record.margin !== undefined && Boolean(record.dem) && Boolean(record.rep)
    && OFFICES.includes(familyOf(record.office)) && record.runoff !== "pending" && !(record.third >= THREE_WAY);

/* The White House, as the save's presidential elections tell it: (year, now) -> { side: "D" | "R", again } for
   that year's campaign – the president's party, and in a presidential year whether the president stands again
   (true | false; null in other years) – or null where nothing says who was in office.
   Once the election is held, its own candidates say whether the president stood. Until then it is the custom:
   a president stands for a second term – one who has succeeded to the office too – and nobody who has already
   won as the sitting president. `now` is the game's word on a campaign still to come, where it has one:
   { side, name (the sitting president's), standing: true | false | null (is the president running?) }. */
const whiteHouse = records => {
    const held = records.filter(record => record.office === "president" && record.stateId === "US" && record.dem && record.rep).sort((a, b) => a.year - b.year);
    const wonBy = record => {
        const dem = record.dem.electoralVotes || 0, rep = record.rep.electoralVotes || 0;
        return dem !== rep ? (dem > rep ? "D" : "R") : record.winnerSide === "D" || record.winnerSide === "R" ? record.winnerSide : null;
    };
    const sitting = record => (record.dem.incumbent ? "D" : record.rep.incumbent ? "R" : null);
    return (year, now) => {
        const own = held.find(record => record.year === year && !record.baseline) || null;
        const before = held.filter(record => record.year < year);
        const last = before.length ? before[before.length - 1] : null;
        const side = last ? wonBy(last) : null;
        if(own) return sitting(own) ? { side: sitting(own), again: true } : side ? { side, again: false } : null;
        const live = now && (now.side === "D" || now.side === "R") ? now : null;
        const party = live ? live.side : side;
        if(party) {
            if(year % 4 !== 0) return { side: party, again: null };
            if(live && typeof live.standing === "boolean") return { side: party, again: live.standing };
            const winner = last && side === party ? (side === "D" ? last.dem : last.rep) : null;
            const succeeded = Boolean(live && winner && live.name && winner.name && live.name !== winner.name);
            return { side: party, again: !(winner && sitting(last) === side && !succeeded) };
        }
        /* (before the save's first presidential election: its sitting president, if they stood in it) */
        const next = held.find(record => record.year > year && !record.baseline) || null;
        return next && next.year - year < 4 && sitting(next) ? { side: sitting(next), again: null } : null;
    };
};

/* What is known about a race.
     R  registration lean of the seat (D − R share of registered voters), or null
     P  its presidential margin relative to the nation's – the same day's in a presidential year – or null
     B  the same as it stood before the vote: the last presidential election's, or null
     I  +1 if the Democrat is the incumbent, −1 if the Republican is, 0 for an open seat
   (A presidential race has no P: every state has the same candidates, and their vote is the result itself.) */
const featuresOf = (record, context) => {
    const president = record.office === "president";
    const number = value => (Number.isFinite(value) ? value : null);
    const lean = context.lean ? context.lean(record) : null;
    const pres = president || !context.presLean ? null : context.presLean(record);
    const before = context.presLeanBefore ? context.presLeanBefore(record) : null;
    return {
        R: number(lean),
        P: pres ? number(pres.margin) : null,
        B: before ? number(before.margin) : null,
        /* Every state has the same presidential candidates, so incumbency there is part of the year's mood. */
        /* (Two sitting members can meet in one race after a redistricting: then neither side has the edge.) */
        I: president ? 0 : (record.dem && record.dem.incumbent ? 1 : 0) - (record.rep && record.rep.incumbent ? 1 : 0),
        presYear: pres ? pres.year : null, presEstimated: Boolean(pres && pres.estimated)
    };
};

/* Fit one group of races that share the same known measures (`keys`, e.g. ["R", "P"]).
   rows: [{ record, y, f }]. Returns Map(record -> expectation), with what was fitted in `.fit`. */
const fitGroup = (rows, keys, office) => {
    const typical = TYPICAL[office] || TYPICAL.usHouse;
    const terms = office === "president" ? keys.slice() : keys.concat(["I"]);
    const prior = terms.map(key => (key === "I" ? typical.i : typical[key.toLowerCase()] / keys.length));
    const x = rows.map(row => terms.map(key => row.f[key]));
    const lambda = terms.map((key, j) => {
        const column = x.map(values => values[j]);
        const centre = mean(column);
        const spread = mean(column.map(value => (value - centre) * (value - centre)));
        return PRIOR_WEIGHT * Math.max(spread, key === "I" ? 0.2 : 0.01);
    });
    const years = Array.from(new Set(rows.map(row => row.record.year)));
    const mood = new Map(years.map(year => [year, 0]));
    let beta = prior.slice();
    let raw = rows.map(() => 0);                  // result minus what the measures explain, before the year's mood
    let pooled = 0;
    const byYear = new Map();
    for(let pass = 0; pass < 30; pass += 1) {
        /* The coefficients, given each year's mood … */
        const a = terms.map((unused, j) => terms.map((unused2, k) => (j === k ? lambda[j] : 0)));
        const b = terms.map((unused, j) => lambda[j] * prior[j]);
        rows.forEach((row, i) => {
            const target = row.y - mood.get(row.record.year);
            for(let j = 0; j < terms.length; j += 1) {
                b[j] += x[i][j] * target;
                for(let k = 0; k < terms.length; k += 1) a[j][k] += x[i][j] * x[i][k];
            }
        });
        beta = solve(a, b) || beta;
        /* … then each year's mood, given the coefficients. */
        raw = rows.map((row, i) => row.y - terms.reduce((sum, unused, j) => sum + beta[j] * x[i][j], 0));
        pooled = mean(raw);
        byYear.clear();
        rows.forEach((row, i) => {
            const entry = byYear.get(row.record.year) || { sum: 0, n: 0 };
            entry.sum += raw[i]; entry.n += 1;
            byYear.set(row.record.year, entry);
        });
        byYear.forEach((entry, year) => mood.set(year, (entry.sum + YEAR_SHRINK * pooled) / (entry.n + YEAR_SHRINK)));
    }

    /* A state's U.S. House districts tend to miss in the same direction (its turnout habits, mostly). */
    const byState = new Map();
    if(office === "usHouse") {
        rows.forEach((row, i) => {
            const entry = byState.get(row.record.stateId) || { sum: 0, n: 0 };
            entry.sum += raw[i] - mood.get(row.record.year); entry.n += 1;
            byState.set(row.record.stateId, entry);
        });
    }

    const out = new Map();
    let squares = 0;
    rows.forEach((row, i) => {
        /* Leave this race out of its own yardstick. */
        const year = byYear.get(row.record.year);
        const yearMood = (year.sum - raw[i] + YEAR_SHRINK * pooled) / (year.n - 1 + YEAR_SHRINK);
        const state = byState.get(row.record.stateId);
        const stateEffect = state && state.n > 1 ? (state.sum - (raw[i] - mood.get(row.record.year))) / (state.n - 1 + STATE_SHRINK) : 0;
        const part = key => { const j = terms.indexOf(key); return j === -1 ? 0 : beta[j] * x[i][j]; };
        const parts = { lean: keys.reduce((sum, key) => sum + part(key), 0), incumbency: part("I"), environment: yearMood, state: stateEffect };
        const margin = parts.lean + parts.incumbency + parts.environment + parts.state;
        squares += (row.y - margin) * (row.y - margin);
        out.set(row.record, { margin, sigma: 0, parts, known: keys.join(""), races: rows.length });
    });
    const sigma = Math.sqrt((squares + SIGMA_WEIGHT * typical.sigma * typical.sigma) / (rows.length + SIGMA_WEIGHT));
    out.forEach(expectation => { expectation.sigma = sigma; });
    /* (what was fitted, for expectations of other races: analysis/eve.js) */
    out.fit = { terms, beta, pooled, moods: mood, byState, sigma };
    return out;
};

/* Fit the save.
     data    = { records, index, redistrictYears }       (from collectRecords + buildIndex)
     lookups = { lean(record)           -> registration lean of the seat at that election, or null
                 presLean(record)       -> { margin, year, estimated } – its latest presidential margin relative
                                           to the nation's (the same day's in a presidential year), or null
                 presLeanBefore(record) -> the same as it stood before the vote (the last election's), or null
                 poll(record)           -> { margin, polls } – the final polling average, or null }
   Returns {
     expect(record) -> null (not a race the model measures) or {
        features,
        generic:  { margin, sigma, parts, known, races } | null      what replacement-level candidates would get
        poll:     { margin, polls }                      | null
        outlook:  { margin, sigma, tails, source, parts, base } | null    the eve-of-election expectation (eve.js)
     },
     chance(record, side) -> the probability the outlook gave `side` ("D" | "R") of winning, or null
     strength(key, before) -> { value, races } – a candidate's strength from their races before the year
                              `before` (all of them without one), or null if they have none
     carry                -> the share of a candidate's figure in one race that shows again in the next
     year(year)           -> { president, other }: what the polls of that year said of it beforehand, each
                             { value, known, polls } (the presidency's own; the Senate's and governors', which
                             the other offices share)
     house(year, now)     -> the White House in that year's campaign: { side, again } (see `whiteHouse`) or null
     yearView(office, year) -> { expected, actual, said, kind, races, polls }: the year for an office's races as
                             it was expected on the eve and as the results showed it (D − R, against an
                             average year) – of the expectation, what the polls said and what a year of its
                             kind added – and how many polled races there were; or null where fewer than
                             half of the office's races could be read (a handful says nothing of a year)
     kindWorth(office, year) -> what a year of its kind is worth to an office's races (D − R) with nothing
                             else to go by
     ahead(year, races, given) -> the same outlook for races still to come (see eve.js `outlooks`)
     mood(office, year)   -> that year's national mood for the office as the results showed it (D − R), or null
     typicalMiss(office)  -> the generic model's usual miss for the office, or null
     pollMiss             -> how far final polling averages have landed from results in this save
   } */
const buildModel = (data, lookups) => {
    const look = lookups || {};
    const context = { lean: look.lean, presLean: look.presLean, presLeanBefore: look.presLeanBefore || look.presLean };
    const pollOf = look.poll ? look.poll : () => null;
    const features = new Map();
    const generic = new Map();
    const eligible = data.records.filter(measurable);
    eligible.forEach(record => features.set(record, featuresOf(record, context)));

    OFFICES.forEach(office => {
        /* A president is one candidate in every state at once, so there is no replacement to compare with. */
        if(office === "president") return;
        const groups = new Map();
        eligible.forEach(record => {
            if(familyOf(record.office) !== office) return;
            const f = features.get(record);
            const keys = ["R", "P"].filter(key => f[key] !== null);
            if(!keys.length) return;
            const name = keys.join("");
            if(!groups.has(name)) groups.set(name, { keys, rows: [] });
            groups.get(name).rows.push({ record, y: record.margin, f });
        });
        groups.forEach(group => fitGroup(group.rows, group.keys, office).forEach((expectation, record) => generic.set(record, expectation)));
    });

    /* How good have the polls been here? */
    const misses = [];
    const polls = new Map();
    eligible.forEach(record => {
        const poll = pollOf(record);
        if(!poll || !Number.isFinite(poll.margin)) return;
        polls.set(record, poll);
        misses.push(poll.margin - record.margin);
    });
    const pollMiss = misses.length >= 12
        ? Math.min(0.06, Math.max(0.012, Math.sqrt((misses.reduce((sum, miss) => sum + miss * miss, 0) + SIGMA_WEIGHT * POLL_SIGMA * POLL_SIGMA) / (misses.length + SIGMA_WEIGHT))))
        : POLL_SIGMA;

    /* The candidates: what each race left unexplained, by who was in it. */
    const results = [];
    generic.forEach((expectation, record) => results.push({ dem: war.candidateKey(record.dem), rep: war.candidateKey(record.rep), miss: record.margin - expectation.margin, year: record.year }));
    const carry = war.carryOf(results);
    const strengthAt = new Map();
    const strengthsBefore = year => {
        const key = Number.isFinite(year) ? year : Infinity;
        if(!strengthAt.has(key)) strengthAt.set(key, war.strengths(key === Infinity ? results : results.filter(result => result.year < key), carry));
        return strengthAt.get(key);
    };

    /* The eve of each election, worked out when it is first asked about. */
    const rows = eligible.map(record => ({ record, family: familyOf(record.office), year: record.year, y: record.margin, f: features.get(record),
        dem: war.candidateKey(record.dem), rep: war.candidateKey(record.rep), poll: polls.get(record) || null }));
    const eve = require("./eve.js");
    const houseAt = whiteHouse(data.records);
    const held = new Map();
    eligible.forEach(record => { const id = familyOf(record.office) + "|" + record.year; held.set(id, (held.get(id) || 0) + 1); });
    const stages = new Map();
    const stageFor = year => { if(!stages.has(year)) stages.set(year, eve.prepare(rows, year, strengthsBefore, houseAt)); return stages.get(year); };
    const eves = new Map();
    const eveOf = year => {
        if(!eves.has(year)) {
            const targets = rows.filter(row => row.year === year);
            const found = stageFor(year).outlooks(targets);
            const byRecord = new Map();
            targets.forEach(row => { if(found.races.has(row)) byRecord.set(row.record, found.races.get(row)); });
            eves.set(year, { races: byRecord, said: found.said });
        }
        return eves.get(year);
    };
    const outlookOf = record => eveOf(record.year).races.get(record) || null;

    const moods = new Map();
    const spreads = new Map();
    OFFICES.forEach(office => {
        const sums = new Map();
        generic.forEach((expectation, record) => {
            if(familyOf(record.office) !== office) return;
            const entry = sums.get(record.year) || { sum: 0, n: 0 };
            entry.sum += expectation.parts.environment; entry.n += 1;
            sums.set(record.year, entry);
            const spread = spreads.get(office) || { sum: 0, n: 0 };
            spread.sum += expectation.sigma; spread.n += 1;
            spreads.set(office, spread);
        });
        sums.forEach((entry, year) => moods.set(office + "|" + year, entry.sum / entry.n));
    });

    return {
        expect(record) {
            if(!features.has(record)) return null;
            const out = { features: features.get(record), generic: generic.get(record) || null, poll: polls.get(record) || null };
            /* (made for the whole of its year the first time any of them is asked for) */
            Object.defineProperty(out, "outlook", { enumerable: true, get: () => outlookOf(record) });
            return out;
        },
        chance(record, side) {
            const outlook = features.has(record) ? outlookOf(record) : null;
            if(!outlook || (side !== "D" && side !== "R") || !(outlook.sigma > 0)) return null;
            return fatCdf((side === "D" ? 1 : -1) * outlook.margin / outlook.sigma, outlook.tails);
        },
        strength(key, before) { return strengthsBefore(before).get(key) || null; },
        carry,
        year: year => eveOf(year).said,
        house: houseAt,
        yearView(office, year) {
            const family = familyOf(office);
            let polled = 0, kind = 0, actual = 0, n = 0;
            eveOf(year).races.forEach((outlook, record) => {
                if(familyOf(record.office) !== family) return;
                polled += outlook.parts.year;
                kind += outlook.parts.kind + outlook.parts.house;
                actual += record.margin - outlook.base;
                n += 1;
            });
            const said = eveOf(year).said[family === "president" ? "president" : "other"];
            return n >= 3 && 2 * n >= (held.get(family + "|" + year) || 0) ? { expected: (polled + kind) / n, actual: actual / n, said: polled / n, kind: kind / n, races: n, polls: said ? said.polls : 0 } : null;
        },
        kindWorth(office, year) {
            const worth = stageFor(year).tune(familyOf(office)).kind, x = eve.kindOf(year, houseAt(year));
            return worth.reduce((sum, value, j) => sum + value * x[j], 0);
        },
        ahead: (year, races, given) => stageFor(year).outlooks(races, given),
        features: record => featuresOf(record, context),
        strengths: strengthsBefore,
        mood: (office, year) => (moods.has(familyOf(office) + "|" + year) ? moods.get(familyOf(office) + "|" + year) : null),
        typicalMiss: office => (spreads.has(familyOf(office)) ? spreads.get(familyOf(office)).sum / spreads.get(familyOf(office)).n : null),
        pollMiss, pollsCompared: misses.length,
        coverage: { races: eligible.length, generic: generic.size, polled: polls.size }
    };
};

module.exports = { OFFICES, TYPICAL, STATE_SHRINK, THREE_WAY, buildModel, featuresOf, fitGroup, measurable, solve, normalCdf, whiteHouse };
