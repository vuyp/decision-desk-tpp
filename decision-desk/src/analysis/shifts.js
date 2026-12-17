/* Decision Desk – analysis/shifts.js
   Where did a cycle move, and what were its upsets?

   Every race is measured against two yardsticks:
     1. the last result for the SAME SEAT (the same Senate seat six years on, the same district two years on…)
     2. the last PRESIDENTIAL result in the same place – the state's own, or for a district an estimate built
        from how each party-registration group voted for president in that state.

   A "shift" is the change in the Democratic-minus-Republican margin, in points: positive is a move towards
   the Democrats.

   An "upset" is a win that was not supposed to happen: the winner went into election day as the underdog.
   How much of an underdog is taken from what could be known on the eve (analysis/eve.js) – the seat's
   partisan lean, incumbency, the two candidates' own records, the year as the polls had it and, where the
   race was polled, its final polling average – and expressed as the chance the winner was given. Nothing
   that only the results showed is in it: a wave nobody saw coming makes upsets, as it does in life. Where a
   race cannot be modelled (no record of the seat's make-up at the time), the two yardsticks above stand in
   for it.

   Pure functions over records from analysis/records.js; nothing here touches the game. */

"use strict";

const { seatKey, sideOf, OFFICE_LABELS, redrawnBetween } = require("./records.js");
const { normalCdf } = require("../util/stats.js");

const DISTRICT_OFFICES = ["usHouse", "stateHouse", "stateSenate"];

const buildIndex = records => {
    const index = new Map();
    records.forEach(record => {
        const key = seatKey(record);
        if(!index.has(key)) index.set(key, []);
        index.get(key).push(record);
    });
    index.forEach(list => list.sort((a, b) => b.year - a.year));
    return index;
};

/* The previous election for the same seat, or null. A state has two Senate seats, so those are matched by
   class (or, failing that, by the six-year rhythm). */
/* How far back "last time" may be before it stops being a fair comparison (one skipped election at most). */
const MAX_GAP = { president: 8, usSenate: 12, governor: 8, usHouse: 4, stateHouse: 8, stateSenate: 8 };

const previousSameSeat = (index, record) => {
    const list = index.get(seatKey(record)) || [];
    for(let i = 0; i < list.length; i += 1) {
        const candidate = list[i];
        if(candidate.year >= record.year) continue;
        /* (A special election fills the rest of a term: the seat's rhythm is that of its regular elections,
           which is what a regular election is compared with. A special is compared with whatever came last.) */
        if(candidate.special && !record.special && record.office === "usSenate" && (record.year - candidate.year) % 6 !== 0) continue;
        if(record.year - candidate.year > (MAX_GAP[record.office] || 8)) return null;
        if(record.office === "usSenate") {
            if(record.klass !== null && candidate.klass !== null) { if(candidate.klass !== record.klass) continue; }
            else if((record.year - candidate.year) % 6 !== 0) continue;
        }
        return candidate;
    }
    return null;
};

/* Estimate a district's presidential margin from the state's result.
   The state's exit poll says how registered Democrats, Republicans and independents each split and how many
   of each turned out; apply those rates to the district's own mix of the three groups.
     pres        – the state's presidential record (needs .groups and candidates' .byGroup)
     composition – { demPop, repPop, indPop }: the district's share of each registration group */
const estimateDistrict = (pres, composition) => {
    if(!pres || !pres.groups || !pres.dem || !pres.rep || !composition) return null;
    const keys = ["dem", "rep", "ind"];
    const share = { dem: Number(composition.demPop) || 0, rep: Number(composition.repPop) || 0, ind: Number(composition.indPop) || 0 };
    let electorate = 0;
    let demVotes = 0;
    let repVotes = 0;
    for(let i = 0; i < keys.length; i += 1) {
        const group = pres.groups[keys[i]];
        if(!group || !(group.voters > 0) || !(group.votes > 0)) continue;
        const weight = share[keys[i]] * (group.votes / group.voters);       // the group's slice of the district's electorate
        electorate += weight;
        if(pres.dem.byGroup) demVotes += weight * (pres.dem.byGroup[keys[i]] || 0) / group.votes;
        if(pres.rep.byGroup) repVotes += weight * (pres.rep.byGroup[keys[i]] || 0) / group.votes;
    }
    return electorate > 0 ? { margin: (demVotes - repVotes) / electorate, weight: electorate } : null;
};
const estimateDistrictMargin = (pres, composition) => { const found = estimateDistrict(pres, composition); return found ? found.margin : null; };

/* A state's own presidential vote is known; its districts' are estimates, and estimates made one by one do
   not add up to it. So the U.S. House districts of a state (all of them vote every time) are moved together
   until they do – which also gives a state with a single district its own result, as a fact.
   Returns Map(record -> { year, margin, estimated }) for the House records of one cycle. */
const houseBaselines = (index, records, mode, districtComposition) => {
    const out = new Map();
    const byState = new Map();
    records.forEach(record => { if(record.office === "usHouse") byState.set(record.stateId, (byState.get(record.stateId) || []).concat([record])); });
    byState.forEach((list, stateId) => {
        const year = list[0].year;
        const pres = (index.get("president|" + stateId + "|") || []).find(candidate => (mode === "same" ? candidate.year === year : candidate.year < year));
        if(!pres || pres.margin === null) return;
        if(list.length === 1) { out.set(list[0], { year: pres.year, margin: pres.margin, estimated: false }); return; }
        const found = list.map(record => estimateDistrict(pres, districtComposition ? districtComposition(record) : null));
        if(found.some(item => !item)) return;                    // (some district's make-up is not on file: each stands as it is)
        const weight = found.reduce((sum, item) => sum + item.weight, 0);
        const shift = weight > 0 ? pres.margin - found.reduce((sum, item) => sum + item.weight * item.margin, 0) / weight : 0;
        list.forEach((record, at) => out.set(record, { year: pres.year, margin: Math.max(-1, Math.min(1, found[at].margin + shift)), estimated: true }));
    });
    return out;
};

/* The presidential yardstick for a record.
     mode "previous": the last presidential election before this one; "same": the one held the same day.
   Returns { year, margin, estimated } or null. */
const presidentialBaseline = (index, record, mode, districtComposition) => {
    if(record.stateId === "US") return null;
    const list = index.get("president|" + record.stateId + "|") || [];
    const pres = list.find(candidate => (mode === "same" ? candidate.year === record.year : candidate.year < record.year));
    if(!pres || pres === record) return null;
    if(record.district === null) return pres.margin === null ? null : { year: pres.year, margin: pres.margin, estimated: false };
    const composition = districtComposition ? districtComposition(record) : null;
    const margin = estimateDistrictMargin(pres, composition);
    return margin === null ? null : { year: pres.year, margin, estimated: true };
};

/* How to name a race in a table. A special election (for a state's other Senate seat, held the same day as
   the regular one) and a runoff say what they are: the state alone would name two races, or the wrong vote. */
const raceLabel = (record, stateNames) => {
    const state = (stateNames && stateNames.get(record.stateId)) || record.stateId;
    if(record.stateId === "US") return "United States";
    const place = record.office === "president" ? state
        : record.office === "usHouse" ? record.stateId + "-" + record.district
        : record.office === "stateHouse" ? record.stateId + " House " + record.district
        : record.office === "stateSenate" ? record.stateId + " Senate " + record.district
        : state;
    return place + (record.special ? " (special)" : "") + (record.runoff === true ? " (runoff)" : record.runoff === "pending" ? " (to a runoff)" : "");
};

const points = fraction => Math.abs(fraction * 100).toFixed(1);
const marginText = fraction => (fraction === null || fraction === undefined ? "n/a" : Math.abs(fraction) < 0.0005 ? "Even" : (fraction > 0 ? "D+" : "R+") + points(fraction));
const partyName = side => (side === "D" ? "Democrats" : side === "R" ? "Republicans" : "independents");
const partyAdjective = side => (side === "D" ? "Democratic" : side === "R" ? "Republican" : "independent");
/* When an earlier election was held. (A result from before the game began has no year of its own: the game
   files every governor's last election, whenever it was, under one "Pre-2025" heading.) */
const whenOf = record => (record.baseline ? "before " + (record.year + 1) : "in " + record.year);
/* The kind of year an election fell in, in words – the White House's part in it where that is the larger, and
   runs the way it does: against the president's party at a midterm and when the president steps down, for it
   when the president stands again (analysis/eve.js; house: { side, again } | null, parts: an outlook's). */
const kindWords = (year, house, parts) => {
    const party = house && house.side === "D" ? "Democratic" : house && house.side === "R" ? "Republican" : null;
    const side = house && house.side === "D" ? 1 : house && house.side === "R" ? -1 : 0;
    const way = year % 4 !== 0 || (house && house.again === false) ? -side : house && house.again === true ? side : 0;
    const led = Boolean(party) && way * (parts.house || 0) > 0 && Math.abs(parts.house || 0) >= Math.abs(parts.kind || 0);
    if(year % 2 !== 0) return "an off year";
    if(year % 4 !== 0) return led ? "a midterm under a " + party + " president" : "a midterm";
    if(led && house.again === true) return "a " + party + " president standing again";
    if(led && house.again === false) return "a " + party + " president stepping down";
    return "a presidential year";
};

/* A win counts as an upset when the winner had less than this chance going in. */
const UPSET_LIMIT = 0.4;
const UPSET_TIERS = [[0.1, "Major upset"], [0.25, "Upset"], [UPSET_LIMIT, "Mild upset"]];
/* Where the model cannot read a race (nothing on file about its seat; three candidates in it), the old
   yardsticks are a crude guide: the seat's last margin and its last presidential vote. This is how far such a
   guide misses, by office (shares of the vote) – half as far again as it does in the years it can be checked,
   for the years it cannot. */
const CRUDE_MISS = { president: 0.06, usSenate: 0.06, governor: 0.06, usHouse: 0.06, stateHouse: 0.08, stateSenate: 0.08 };
/* (A legislature's seats run well apart from their presidential vote: there the seat's own last margin is the
   guide wherever there is one.) */
const CRUDE_SEAT_FIRST = ["stateHouse", "stateSenate"];

/* Analyse every race of one year.
     data = { records, stateNames, redistrictYears }   (from collectRecords)
     options = { year, districtComposition(record), model, upsets, ratings(record) }
                 model: from analysis/model.js (optional); upsets: false to leave them out (the shifts and
                 the model's expectations only); ratings: the raters' last word on a race before it was
                 held, where it is on file – [{ name, label, code (+ Democratic, − Republican, 0 Toss-up) }]
   Returns rows: {
     record, label, office,
     prev, prevShift, redrawn,        same seat last time (redrawn: district lines changed in between)
     pres, presShift,                 last presidential result here
     same, sameShift,                 this year's presidential result here (ticket-splitting), if any
     flip,                            the seat changed sides
     held,                            the side that held it going in ("D" | "R" | "O"), or null if nothing says
     seatKnown,                       whether anything says who held it (a race that is not, cannot be a flip)
     streak,                          how many straight elections the losing side had held the seat
     expect,                          the model's expectation for the race (see model.js), or null
     upset: {
        chance,                       the chance the winner was given going in (0..1)
        expected,                     the margin the winner's side was expected to win (+) or lose (−) by
        basis,                        "polls and fundamentals" | "fundamentals" | "polls" | "history"
        tier,                         "Major upset" | "Upset" | "Mild upset"
        score,                        1 − chance: bigger is more of a shock
        reasons: [{ kind, points, text }]
     } | null
   } */
const analyseCycle = (data, options) => {
    const index = data.index || buildIndex(data.records);
    const redistrictYears = data.redistrictYears || [];
    const model = options.model || null;
    const rows = [];
    const cycle = data.records.filter(record => record.year === options.year && !record.baseline);
    /* (for the crude guide: the nation's presidential margins, and the year as it was expected for an office) */
    const nations = new Map();
    data.records.forEach(record => { if(record.office === "president" && record.stateId === "US" && record.margin !== null && record.margin !== undefined) nations.set(record.year, record.margin); });
    const expectedYears = new Map();
    const expectedYear = office => {
        if(!expectedYears.has(office)) {
            let value = 0;
            if(model) { try { const seen = model.yearView(office, options.year); value = seen ? seen.expected : model.kindWorth ? model.kindWorth(office, options.year) : 0; } catch(error) { value = 0; } }
            expectedYears.set(office, Number.isFinite(value) ? value : 0);
        }
        return expectedYears.get(office);
    };
    const moodIn = (office, year) => { let value = null; if(model) { try { value = model.mood(office, year); } catch(error) { value = null; } } return Number.isFinite(value) ? value : 0; };
    const housePres = houseBaselines(index, cycle, "previous", options.districtComposition);
    const houseSame = houseBaselines(index, cycle, "same", options.districtComposition);
    cycle.forEach(record => {
        const district = DISTRICT_OFFICES.includes(record.office);
        const prev = previousSameSeat(index, record);
        const redrawn = Boolean(district && prev && redrawnBetween(data, record, prev.year, record.year));
        const pres = housePres.get(record) || presidentialBaseline(index, record, "previous", options.districtComposition);
        const same = record.office === "president" ? null : houseSame.get(record) || presidentialBaseline(index, record, "same", options.districtComposition);
        const shiftFrom = margin => (record.margin === null || margin === null || margin === undefined ? null : record.margin - margin);
        /* A race that is going to a runoff has been voted on, and has moved; but nobody has won it yet. */
        const undecided = record.runoff === "pending";
        /* Did the seat change hands? The game marks most races it archives as a gain or not, by its own book
           of who sat in the seat – which also answers in a save's first election, where "the same seat last
           time" cannot. Where it leaves no mark (a state's presidential vote, another mod's offices, the
           open seats of a redistricting year), an incumbent who ran answers, and failing that the seat's
           last winner. A district is the same seat by its number, redrawn or not: that is how the game seats
           its members, and how a chamber's numbers add up. A change within one side – an independent who
           caucuses with a party taking over from that party's member, or the other way round – is no flip. */
        const won = record.winnerSide;
        const lastSide = prev ? prev.winnerSide : null;
        const beaten = Array.from(new Set(record.cands.filter(cand => cand.incumbent && cand !== record.winner).map(sideOf).filter(side => side !== won)));
        const within = record.cands.some(cand => cand.incumbent && cand !== record.winner && sideOf(cand) === won)
            || (!beaten.length && prev !== null && prev.winnerSide === won && prev.winner.party !== record.winner.party);
        let held = null;
        let flip = false;
        if(undecided) {
            /* (nobody has won it) */
        } else if(record.gain === true && !within) {
            flip = true;
            held = beaten.length === 1 ? beaten[0] : lastSide !== null && lastSide !== won ? lastSide : null;
        } else if(record.gain !== null) {
            held = won;
        } else if(record.office !== "president" && beaten.length === 1) {
            held = beaten[0];
            flip = true;
        } else if(record.office !== "president" && record.winner.incumbent) {
            held = won;
        } else if(lastSide !== null) {
            held = lastSide;
            flip = lastSide !== won;
        }
        const row = {
            record, office: record.office, label: raceLabel(record, data.stateNames),
            prev, prevShift: prev ? shiftFrom(prev.margin) : null, redrawn,
            pres, presShift: pres ? shiftFrom(pres.margin) : null,
            same, sameShift: same ? shiftFrom(same.margin) : null,
            flip, held, seatKnown: !undecided && (flip || held !== null),
            streak: 0, upset: null, undecided
        };

        /* How long had the other side held this seat, and when did the winner's side last take it? (Only
           where the seat's earlier elections are the same seat's.) */
        row.lastWin = null;
        if(row.flip && prev && !redrawn && prev.winnerSide !== won) {
            let cursor = prev;
            let guard = 0;
            while(cursor && cursor.winnerSide === prev.winnerSide && guard < 80) {
                row.streak += 1;
                const before = previousSameSeat(index, cursor);
                if(before && district && redrawnBetween(data, cursor, before.year, cursor.year)) { cursor = null; break; }
                cursor = before;
                guard += 1;
            }
            if(cursor && cursor.winnerSide === record.winnerSide) row.lastWin = cursor.baseline ? "before " + (cursor.year + 1) : cursor.year;
        }

        /* Upset: the winner went in as the underdog. */
        const side = record.winnerSide;
        row.expect = model ? model.expect(record) : null;
        /* Nobody is surprised by the winner of a race nobody else entered, wherever it was. */
        const contested = record.cands.length > 1;
        if(undecided || options.upsets === false) {
            /* (no winner, so no upset – or none asked for) */
        } else if((side === "D" || side === "R") && contested) {
            const sign = side === "D" ? 1 : -1;
            const other = side === "D" ? "R" : "D";
            const reasons = [];
            const expect = row.expect;
            const twoSided = record.margin !== null;
            const place = record.office === "president" ? "state" : "seat";
            if(expect && expect.poll && sign * expect.poll.margin < 0) {
                reasons.push({ kind: "polls", points: -sign * expect.poll.margin, text: "Trailed by " + points(expect.poll.margin) + " in the final polling average (" + expect.poll.polls + (expect.poll.polls === 1 ? " poll)" : " polls)") });
            }
            const outlook = expect ? expect.outlook : null;
            if(outlook && sign * outlook.fundamentals < 0) {
                const parts = outlook.parts;
                const bits = [(record.office === "president" ? "the state's lean " : "the seat's lean ") + marginText(parts.lean + parts.state + parts.average)];
                if(Math.abs(parts.incumbency) >= 0.0005) bits.push("incumbency " + marginText(parts.incumbency));
                if(Math.abs(parts.candidates) >= 0.0005) bits.push("the candidates' records " + marginText(parts.candidates));
                if(Math.abs(parts.year) >= 0.0005) bits.push("the year in the polls " + marginText(parts.year));
                const kind = (parts.kind || 0) + (parts.house || 0);
                if(Math.abs(kind) >= 0.0005) bits.push(kindWords(record.year, model.house(record.year), parts) + " " + marginText(kind));
                reasons.push({ kind: "model", points: -sign * outlook.fundamentals, text: "The fundamentals made this a " + marginText(outlook.fundamentals) + " race (" + bits.join(", ") + ")" });
            }
            /* The raters' last word, where they had the other side ahead. */
            const rated = options.ratings ? options.ratings(record) : null;
            const against = Array.isArray(rated) ? rated.filter(item => item && sign * item.code < 0) : [];
            if(against.length) {
                const words = new Map();
                against.forEach(item => words.set(item.label, (words.get(item.label) || []).concat([item.name])));
                const listed = names => (names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names[names.length - 1] : names[0]);
                reasons.push({ kind: "ratings", points: 0, text: "Rated " + Array.from(words.entries()).map(([label, names]) => label + " by " + listed(names)).join(", ") });
            }
            if(row.flip && !(prev && !redrawn && prev.winnerSide !== won)) {
                /* (no earlier election of this very seat to quote: who held it is all there is to say – and
                   an incumbent's defeat, below, says it already) */
                if(!record.incumbentLost) reasons.push({ kind: "seat", points: 0, text: row.held ? "Flipped a " + place + " " + partyName(row.held) + " held" : "Flipped the " + place });
            } else if(row.flip) {
                /* (a seat an independent held: the two parties' margin there says nothing of them) */
                if(prev.winnerSide !== other) reasons.push({ kind: "seat", points: 0, text: "Flipped a " + place + " " + partyName(prev.winnerSide) + " held" });
                /* (nobody stood against them then: there is no margin to go by) */
                else if(prev.margin === null) reasons.push({ kind: "seat", points: 0, text: "Won a " + place + " " + partyName(other) + " held without a contest " + whenOf(prev) });
                else {
                    const lostBy = Math.max(0, -sign * prev.margin);
                    reasons.push({ kind: "seat", points: lostBy, text: "Flipped a " + place + " " + partyName(other) + " won by " + points(lostBy) + " " + whenOf(prev) });
                }
                if(row.streak >= 3) {
                    reasons.push({ kind: "streak", points: 0, text: row.lastWin
                        ? "First " + partyAdjective(side) + " win here since " + row.lastWin + " (" + row.streak + " straight losses)"
                        : "First " + partyAdjective(side) + " win here on record (" + row.streak + " straight losses)" });
                }
            }
            /* (A presidential yardstick measures a race between the two parties; and a state's own last
               presidential vote is its last time, said above.) */
            if(pres && twoSided && record.office !== "president" && sign * pres.margin < 0) {
                reasons.push({ kind: "pres", points: -sign * pres.margin, text: "Won where the " + pres.year + " presidential vote was " + marginText(pres.margin) + (pres.estimated ? " (est.)" : "") });
            }
            if(same && twoSided && sign * same.margin < 0) {
                reasons.push({ kind: "split", points: -sign * same.margin, text: "Won while the top of the ticket lost here by " + points(-sign * same.margin) + (same.estimated ? " (est.)" : "") });
            }
            /* (A president who loses a state has lost a state, not the office.) */
            if(record.incumbentLost && record.office !== "president") {
                const beaten = record.cands.find(cand => cand.incumbent && cand !== record.winner);
                reasons.push({ kind: "incumbent", points: 0, text: "Defeated incumbent " + (beaten ? beaten.name + " (" + beaten.party + ")" : "") });
            }
            if(record.winner.party === "I") reasons.push({ kind: "independent", points: 0, text: "Won as an independent" });

            /* The chance the winner was given: from the model where it covers the race, otherwise from the old
               yardsticks as they stood before the vote (a much blunter instrument, and treated as one): the
               seat's last margin without the year it was won in, its last presidential vote without the
               nation's – and the year as it was expected. Never the same day's vote: nobody had seen it. */
            let chance = null;
            let expected = null;
            let basis = null;
            if(outlook) {
                chance = model.chance(record, side);
                expected = sign * outlook.margin;
                basis = outlook.source;
            } else if(twoSided) {
                const seat = prev && !redrawn && prev.margin !== null && prev.margin !== undefined && (prev.winnerSide === "D" || prev.winnerSide === "R") ? prev.margin - moodIn(prev.office, prev.year) : null;
                const lean = pres && record.office !== "president" && pres.margin !== null && pres.margin !== undefined ? pres.margin - (nations.get(pres.year) || 0) : null;
                const sticks = (CRUDE_SEAT_FIRST.includes(record.office) && seat !== null ? [seat] : [seat, lean]).filter(value => value !== null);
                if(sticks.length) {
                    expected = sign * (sticks.reduce((sum, value) => sum + value, 0) / sticks.length + expectedYear(record.office));
                    chance = normalCdf(expected / (CRUDE_MISS[record.office] || 0.08));
                    basis = "history";
                }
            }
            if(chance !== null && chance < UPSET_LIMIT) {
                const tier = UPSET_TIERS.find(([limit]) => chance < limit)[1];
                row.upset = { chance, expected, basis, tier, score: 1 - chance, reasons };
            }
        } else if(side === "O" && record.winner.incumbent !== true && contested) {
            /* An independent who answers to neither party and beat both: no model needed to call that a shock. */
            row.upset = { chance: 0.05, expected: null, basis: "history", tier: "Major upset", score: 0.95,
                reasons: [{ kind: "independent", points: 0, text: record.dem && record.rep ? "Won as an independent, against both parties" : "Won as an independent" }] };
        }
        rows.push(row);
    });
    return rows;
};

/* The shift to rank by, for a chosen yardstick: "seat" | "pres" | "same". */
const shiftOf = (row, baseline) => (baseline === "pres" ? row.presShift : baseline === "same" ? row.sameShift : row.prevShift);
const baseOf = (row, baseline) => {
    if(baseline === "pres") return row.pres ? { year: row.pres.year, margin: row.pres.margin, estimated: row.pres.estimated } : null;
    if(baseline === "same") return row.same ? { year: row.same.year, margin: row.same.margin, estimated: row.same.estimated } : null;
    return row.prev ? { year: row.prev.year, margin: row.prev.margin, estimated: false, baseline: row.prev.baseline === true } : null;
};

const median = values => {
    if(!values.length) return null;
    const sorted = values.slice().sort((a, b) => a - b);
    const middle = sorted.length >> 1;
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/* Headline numbers for a set of rows against one yardstick. */
const summarise = (rows, baseline) => {
    const measured = rows.filter(row => shiftOf(row, baseline) !== null && !(baseline === "seat" && row.redrawn));
    const shifts = measured.map(row => shiftOf(row, baseline));
    let weight = 0;
    let weighted = 0;
    measured.forEach(row => { weight += row.record.total; weighted += row.record.total * shiftOf(row, baseline); });
    /* Seats that changed hands: a state's presidential vote is not a seat, and counts only where nothing
       else is in the list. */
    const seats = rows.some(row => row.office !== "president") ? rows.filter(row => row.office !== "president") : rows;
    const flips = { D: 0, R: 0, O: 0 };
    seats.forEach(row => { if(row.flip) flips[row.record.winnerSide === "D" || row.record.winnerSide === "R" ? row.record.winnerSide : "O"] += 1; });
    const biggest = measured.slice().sort((a, b) => Math.abs(shiftOf(b, baseline)) - Math.abs(shiftOf(a, baseline)))[0] || null;
    const upsets = rows.filter(row => row.upset).sort((a, b) => b.upset.score - a.upset.score);
    return {
        races: rows.length, measured: measured.length, seats: seats.length, seatsKnown: seats.filter(row => row.seatKnown).length,
        median: median(shifts), average: weight > 0 ? weighted / weight : null,
        towardD: shifts.filter(value => value > 0.0005).length, towardR: shifts.filter(value => value < -0.0005).length,
        flips, biggest, topUpset: upsets[0] || null, upsets: upsets.length
    };
};

/* County-level shifts from ledger rows: [{ stateId, county, d, r, t, prev, pres }] (see game/ledger.js). */
const countyShifts = (countyRows, baseline, minimumVotes) => countyRows.map(row => {
    const base = baseline === "pres" ? row.pres : row.prev;
    const margin = row.t > 0 && row.twoSided !== false ? (row.d - row.r) / row.t : null;
    const baseMargin = base && base.t > 0 && base.twoSided !== false ? (base.d - base.r) / base.t : null;
    return {
        stateId: row.stateId, county: row.county, total: row.t, margin,
        base: base ? { year: base.year, margin: baseMargin, total: base.t } : null,
        shift: margin !== null && baseMargin !== null ? margin - baseMargin : null,
        flip: margin !== null && baseMargin !== null && margin * baseMargin < 0,
        turnout: base && base.t > 0 ? row.t / base.t - 1 : null
    };
}).filter(row => row.total >= (minimumVotes || 0));

module.exports = {
    DISTRICT_OFFICES, UPSET_LIMIT, buildIndex, previousSameSeat, presidentialBaseline, estimateDistrictMargin, houseBaselines, analyseCycle,
    shiftOf, baseOf, summarise, countyShifts, raceLabel, marginText, partyName, median, OFFICE_LABELS
};
