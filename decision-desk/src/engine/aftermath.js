/* Decision Desk – engine/aftermath.js
   What is wrong with a count while it is being made, and how it is put right.

   A real election night is reported by thousands of people typing, uploading and scanning in a hurry, and the
   numbers on the board are "unofficial" for a reason. Four things happen to them:

     1. MISTAKES ON THE NIGHT. Now and then a county posts a figure with a digit too many (Shiawassee County,
        Michigan, gave one candidate 153,710 votes instead of 15,371 in 2020), uploads a batch twice, or enters
        two candidates' totals the wrong way round. Somebody notices; a corrected report follows within the hour.
     2. THE CANVASS. When the counting is done, officials check it. Sometimes a county finds ballots that were
        never counted – a memory card left in a scanner, a tray of mail ballots, an early-voting machine whose
        results were not uploaded – and adds them.
     3. A COUNTY-WIDE RECOUNT. Sometimes the canvass simply does not add up (more voters signed in than ballots
        counted), and the county counts every ballot again, in every race on it.
     4. RECOUNTS OF A RACE. A race that is close enough is counted again (see recount.js for when, by whom and
        where). A recount reads ballots the first count could not, so nearly always both candidates gain a
        little and the margin moves by a hundredth of a percent or so – occasionally enough to change who
        leads. And a county that is being recounted sometimes finds its missing ballots only then (four
        Georgia counties did in 2020).

   The game has already decided every result before the night begins, and the mod never changes one. So the
   game's result is taken to be the CERTIFIED one, after the canvass and any recount, and everything shown
   before that is the unofficial count that leads up to it: it differs from the final figures by exactly the
   votes still waiting to be found. All of it is squeezed into the night, like the days-long count of late
   ballots is: the canvass and the recounts of a state play out in its last hour and a half.

   Three facts about the game shape what can be shown (found by experiment):
     – a statewide race is drawn as the sum of its counties; no candidate can be shown above their final total,
       and a candidate who is fewer than ten votes short of it is shown at it. So in a statewide race the
       unofficial count of every candidate is short of the certified one – by nothing, or by ten votes or more
       until the report that brings the last of them. (In real recounts about one candidate in four ends up
       with fewer votes than before; here that can only happen in a district.)
     – the game stops refreshing a statewide race once its first-listed candidate has all their votes. So
       whatever is still to come for anybody, the last report of it brings that candidate something too.
     – district races have no such rules.

   Pure functions; nothing here touches the game. */

"use strict";

const { marginOf, settle, recountMood, recovered } = require("./recount.js");

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const sum = list => list.reduce((total, value) => total + value, 0);
const whole = value => Math.max(0, Math.round(Number(value) || 0));

/* Chances per county per election night, with the setting at 1. Across the country's three thousand counties
   that is about a dozen visible mistakes a night and seven or eight counties whose canvass turns something up
   (a find of fewer than MIN_FIND ballots is not made anything of). */
const TRANSIENT_RATE = 0.004;
const FOUND_RATE = 0.003;
/* The same for a mistake in the reporting of one district race. */
const DISTRICT_TRANSIENT_RATE = 0.004;
/* Of the counties whose canvass turns something up: how many count everything again rather than just add the
   ballots, and how many would only notice if somebody else recounted them. */
const COUNTY_RECOUNT_SHARE = 0.3;
const LATE_FIND_SHARE = 0.5;
/* The game shows a candidate at their final total once they are fewer than this many votes short of it. So in
   a statewide race what is still to come for a candidate is always nothing, or at least this much – right up
   to the report that brings the last of it. */
const RESERVE = 10;
/* A canvass that turns up fewer ballots than this is not news (and could not be shown). */
const MIN_FIND = 30;
/* Races further apart than this are never looked at for a recount. */
const RECOUNT_HORIZON = 0.025;
/* How much of the night's end a state's aftermath takes up (clock units; 100 = an hour), by what it has to fit. */
const POST_WINDOW = { recount: 150, county: 60, canvass: 35 };

/* Which way a candidate is pushed by a lean towards the Democrats: +1, -1, or a little for an independent who
   caucuses with one side. */
const sideOf = cand => (cand.bloc === "D" ? 1 : cand.bloc === "R" ? -1 : cand.lean === "D" ? 0.35 : cand.lean === "R" ? -0.35 : 0);

/* Share `amount` (a whole number) between candidates in proportion to `weights`, as whole numbers that add up,
   never giving anyone more than `caps[i]`. */
const apportion = (amount, weights, caps) => {
    const total = sum(weights);
    const out = weights.map(() => 0);
    if(!(amount > 0) || !(total > 0)) return out;
    const raw = weights.map(weight => amount * weight / total);
    let left = Math.round(amount);
    raw.forEach((value, index) => { out[index] = Math.min(Math.floor(value), caps ? caps[index] : Infinity); left -= out[index]; });
    const order = raw.map((value, index) => index).sort((a, b) => (raw[b] - Math.floor(raw[b])) - (raw[a] - Math.floor(raw[a])));
    /* What rounding and the caps left over goes round, a vote at a time, to whoever still has room. */
    for(let room = true; left > 0 && room;) {
        room = false;
        order.forEach(index => { if(left > 0 && out[index] < (caps ? caps[index] : Infinity)) { out[index] += 1; left -= 1; room = true; } });
    }
    return out;
};

/* What uncounted ballots turn out to be, and which way each kind leans (towards the Democrats, in the units of
   the state's own gap between ballot types). */
const FOUND_KINDS = [
    { key: "card", weight: 0.45, text: "on a memory card that was never uploaded", lean: -0.2 },
    { key: "mail", weight: 0.35, text: "in a tray of mail ballots that had not been counted", lean: 0.6 },
    { key: "early", weight: 0.2, text: "on an early-voting machine whose results were left out", lean: 0.2 }
];

/* What goes wrong in one county tonight, if anything. */
const drawTroubles = (rng, rate) => {
    const out = { transient: null, found: null };
    if(rng.chance(TRANSIENT_RATE * rate)) {
        const roll = rng.next();
        out.transient = {
            type: roll < 0.45 ? "typo" : roll < 0.75 ? "double" : "swap",
            where: rng.range(0.12, 0.78),          // how far into the county's count the bad report is
            delay: rng.range(13, 75),              // how long until the corrected report (clock units)
            pick: rng.next(), form: rng.next(), digit: rng.int(1, 8)
        };
    }
    if(rng.chance(FOUND_RATE * rate)) {
        let roll = rng.next();
        const kind = FOUND_KINDS.find(entry => (roll -= entry.weight) < 0) || FOUND_KINDS[0];
        out.found = {
            share: clamp(0.012 * rng.logNormal(0.7), 0.002, 0.08), kind: kind.key, text: kind.text, tilt: kind.lean + rng.normal() * 0.3,
            recount: rng.chance(COUNTY_RECOUNT_SHARE),      // the county counts everything again
            late: rng.chance(LATE_FIND_SHARE),             // found only if somebody recounts the county
            when: null                                     // "canvass" | "county" | 0 (the first stage of a recount): set by planAftermath
        };
    }
    return out;
};

/* The ballots a county finds, as votes per candidate of one contest there (whole numbers; never more than a
   quarter of anybody's votes). `votes` are the county's certified votes in the contest – the find is part of them. */
const foundVotes = (votes, sides, found, strength) => {
    const total = sum(votes.map(whole));
    const ballots = Math.round(total * found.share);
    if(ballots < 1) return votes.map(() => 0);
    const weights = votes.map((value, index) => whole(value) * Math.exp(0.5 * (sides[index] || 0) * found.tilt * strength));
    return apportion(ballots, weights, votes.map(value => Math.floor(whole(value) / 4)));
};

/* Make a set of reports that add votes fit the game's display. For each candidate, the report that comes last
   (`holder`: a county's index, or -1 when all of them come at the same moment) has to bring at least RESERVE
   votes: where it brings fewer it is topped up to that, and where it cannot be (the candidate has hardly any
   votes there) the candidate is left out of the whole set. And if the set brings anybody anything, its last
   report brings the first-listed candidate something as well – or, where that cannot be, the set is dropped:
   the game would not show it. `rows` is [county] → votes[] | null and is changed in place; `votes` is the
   candidates' certified votes by county. */
const holdBack = (rows, votes, holder) => {
    const candidates = votes.length ? votes[0].length : 0;
    const totalOf = c => rows.reduce((total, row) => total + (row ? row[c] : 0), 0);
    for(let c = 0; c < candidates; c += 1) {
        const total = totalOf(c);
        if(total === 0) continue;
        if(holder === -1) { if(total >= RESERVE) continue; }
        else if(rows[holder] && rows[holder][c] >= RESERVE) continue;
        else if(Math.floor(votes[holder][c] / 4) >= RESERVE) {
            if(!rows[holder]) rows[holder] = votes[holder].map(() => 0);
            rows[holder][c] = RESERVE;
            continue;
        }
        rows.forEach(row => { if(row) row[c] = 0; });
    }
    /* The first-listed candidate. */
    if(!candidates || !rows.some(row => row && row.some(value => value > 0))) return;
    const drop = () => rows.forEach(row => { if(row) row.fill(0); });
    if(holder === -1) {
        const short = RESERVE - totalOf(0);
        if(short <= 0) return;
        let best = -1;
        rows.forEach((row, i) => { if(row && (best === -1 || votes[i][0] > votes[best][0])) best = i; });
        if(best !== -1 && Math.floor(votes[best][0] / 4) >= rows[best][0] + short) rows[best][0] += short;
        else drop();
    } else if(!(rows[holder] && rows[holder][0] >= RESERVE)) {
        if(Math.floor(votes[holder][0] / 4) >= RESERVE) {
            if(!rows[holder]) rows[holder] = votes[holder].map(() => 0);
            rows[holder][0] = RESERVE;
        } else drop();
    }
};

/* The rows of a pending table that belong to a phase ("canvass" | "county" | stage index). */
const phaseRows = (pending, phase) => (!pending ? null : phase === "canvass" ? pending.canvass : phase === "county" ? pending.county : pending.stages[phase] || null);

/* What the Desk needs to know about a recount (the engine's working figures are left behind). */
const publicRecount = choice => ({
    kind: choice.kind, by: choice.by, waived: choice.waived, scope: choice.scope, counties: choice.counties, own: choice.own,
    method: choice.method, stages: choice.stages.map(stage => ({ method: stage.method })), rule: choice.rule, manual: choice.manual,
    free: choice.free, exact: choice.exact, canvassed: choice.canvassed.slice(), margin: choice.margin
});

/* Plan everything that happens to one state's count beyond the counting itself.

     stateId
     counties       [{ name, ballots }]
     countyContests [{ id, type, primary, fixed, cands: [{ bloc, lean }], votes: [county][cand] }]
     areaContests   [{ id, type, primary, cands, votes: [cand], members: [county index] }]
                    (`fixed`: a contest whose count cannot be touched – one whose county figures do not add up to
                    its official result, as under ranked-choice voting)
     law            recount.js lawFor() of the state
     rng            seeded Rng for the state's aftermath
     options        { recounts: boolean, errorRate: number (0 = no mistakes, 1 = realistic) }
     strength       how strongly ballot types lean here tonight (the state's gap), for what a find is made of

   Returns {
     post          true if anything happens after the count (so the count has to make room for it)
     canvass       true if the state's canvass changes any figures
     countyRecount true if some county counts everything again
     stages        number of recount stages the state goes through (0, 1, or 2: machine, then hand)
     counties      [{ transient, found, phases: ["canvass" | "county" | stage index, …] in order }]
     county        per county contest: { recount, certified, unofficial,
                                         pending: { canvass: [county] → votes[] | null, county: likewise, stages: [stage][county] → votes[] | null },
                                         holders: { stage → [counties that must report last in it] },
                                         milestones: [{ phase: "count" | "canvass" | "county" | stage index, votes }] }
     area          per area contest:   the same, with pending.canvass / .county / .stages[stage] → votes[] | null, and `transient`
   }
   `pending` figures are votes NOT yet in the count before that moment: the unofficial count is the certified
   one less everything pending, and each phase adds its share. A county that takes part in a recount stage has
   a row for it even if nothing changes there. `milestones` is the count as it stands after each phase that
   touches the race, starting with the count as election night left it and ending with the certified result. */
const planAftermath = ({ stateId, counties, countyContests, areaContests, law, rng, options, strength }) => {
    const rate = options && Number.isFinite(options.errorRate) ? clamp(options.errorRate, 0, 5) : 1;
    const recounts = !options || options.recounts !== false;
    const lean = Number.isFinite(strength) ? clamp(strength, 0, 2) : 1;
    const blank = () => ({ recount: null, pending: null, milestones: null, certified: null, unofficial: null, transient: null });
    const out = {
        post: false, canvass: false, countyRecount: false, stages: 0,
        counties: counties.map(() => ({ transient: null, found: null, phases: [] })),
        county: countyContests.map(blank), area: areaContests.map(blank)
    };
    if(!countyContests.some(contest => !contest.primary) && !areaContests.some(contest => !contest.primary)) return out;   // primary nights are left alone

    /* ---- what goes wrong, county by county ---- */
    if(rate > 0) {
        counties.forEach((county, index) => {
            if(!(county.ballots >= 400)) return;
            const troubles = drawTroubles(rng.fork("trouble|" + county.name), rate);
            out.counties[index].transient = troubles.transient;
            out.counties[index].found = troubles.found && Math.round(troubles.found.share * county.ballots) >= MIN_FIND ? troubles.found : null;
        });
    }

    /* ---- each contest: its certified result, what its counties found, what a recount would find ---- */
    const countyEntries = countyContests.map(contest => {
        if(contest.primary || contest.fixed) return null;
        const rows = counties.map((county, i) => contest.cands.map((unused, c) => whole((contest.votes[i] || [])[c])));
        const certified = contest.cands.map((unused, c) => sum(rows.map(row => row[c])));
        const sides = contest.cands.map(sideOf);
        const found = counties.map((county, i) => (out.counties[i].found ? foundVotes(rows[i], sides, out.counties[i].found, lean) : null));
        return { contest, rows, certified, sides, found, local: rng.fork("recount|" + contest.id), drawn: {} };
    });
    const areaEntries = areaContests.map(contest => {
        if(contest.primary || contest.fixed) return null;
        const certified = contest.cands.map((unused, c) => whole(contest.votes[c]));
        const sides = contest.cands.map(sideOf);
        const members = (contest.members || []).filter(i => counties[i]);
        const memberBallots = sum(members.map(i => counties[i].ballots)) || 1;
        /* The district's share of what each of its counties found. */
        const found = new Map();
        members.forEach(i => {
            const trouble = out.counties[i].found;
            if(!trouble) return;
            const votes = foundVotes(certified, sides, Object.assign({}, trouble, { share: trouble.share * counties[i].ballots / memberBallots }), lean);
            if(sum(votes) > 0) found.set(i, votes);
        });
        return { contest, certified, sides, members, memberBallots, found, local: rng.fork("recount|" + contest.id), drawn: {} };
    });

    /* What one stage of a recount would find, drawn once per contest and kind of stage. */
    const drawnFor = (entry, method, position) => {
        const key = method + "|" + position;
        if(!entry.drawn[key]) {
            const mood = recountMood(entry.local.fork("mood|" + key), method, entry.certified.length);
            /* A statewide race can only be shown growing; a district race can lose votes in a recount too. */
            entry.drawn[key] = entry.rows
                ? counties.map((county, i) => recovered(entry.rows[i], entry.sides, mood, entry.local.fork(key + "|" + county.name), false))
                : recovered(entry.certified, entry.sides, mood, entry.local.fork(key + "|place"), true);
        }
        return entry.drawn[key];
    };

    /* A statewide race, county by county. `during` is the set of counties whose missing ballots turn up in the
       first stage of a recount: [county] → votes[] | null for one race, with the biggest of those counties
       reporting last (see holdBack). */
    const lateRows = (entry, during) => {
        if(!entry.late) entry.late = new Map();
        if(!entry.late.has(during)) {
            const rows = counties.map((county, i) => (during.has(i) && entry.found[i] && sum(entry.found[i]) > 0 ? entry.found[i].slice() : null));
            let holder = -1;
            rows.forEach((votes, i) => { if(votes && (holder === -1 || counties[i].ballots > counties[holder].ballots)) holder = i; });
            if(holder !== -1) holdBack(rows, entry.rows, holder);
            entry.late.set(during, { rows, holder, total: entry.certified.map((unused, c) => sum(rows.map(votes => (votes ? votes[c] : 0)))) });
        }
        return entry.late.get(during);
    };
    const countyStage = (entry, during) => (method, scope, position, scale) => {
        const inScope = i => !scope || scope.includes(i);
        const drawn = scale > 0 ? drawnFor(entry, method, position) : null;
        const rows = counties.map((county, i) => (inScope(i) ? (drawn ? drawn[i].map(value => Math.round(value * scale)) : entry.certified.map(() => 0)) : null));
        /* The biggest county of the stage reports last, with enough for every candidate who gains anything. */
        let holder = -1;
        counties.forEach((county, i) => { if(inScope(i) && (holder === -1 || county.ballots > counties[holder].ballots)) holder = i; });
        if(drawn && holder !== -1) holdBack(rows, entry.rows, holder);
        const holders = holder === -1 ? [] : [holder];
        if(position === 0) {
            const late = lateRows(entry, during);
            late.rows.forEach((votes, i) => { if(votes) rows[i] = (rows[i] || votes.map(() => 0)).map((value, c) => value + votes[c]); });
            if(late.holder !== -1) holders.push(late.holder);
        }
        return { total: entry.certified.map((unused, c) => sum(rows.map(votes => (votes ? votes[c] : 0)))), rows, holders };
    };
    const lateOfCounty = (entry, during) => (during.size ? lateRows(entry, during).total : null);

    /* A district race, as one figure per candidate. */
    const lateOfArea = (entry, during) => {
        let late = null;
        entry.found.forEach((votes, i) => { if(during.has(i)) late = (late || votes.map(() => 0)).map((value, c) => value + votes[c]); });
        return late ? late.map((value, c) => Math.min(value, Math.floor(entry.certified[c] / 4))) : null;
    };
    const areaStage = (entry, during) => (method, scope, position, scale) => {
        let total = scale > 0 ? drawnFor(entry, method, position).map(value => Math.round(value * scale)) : entry.certified.map(() => 0);
        if(scope) {
            /* A recount of some of a district's counties finds that share of what a full one would. */
            const part = clamp(sum(scope.map(i => counties[i].ballots)) / entry.memberBallots, 0.05, 1);
            total = total.map(value => Math.trunc(value * part));
        }
        const late = position === 0 ? lateOfArea(entry, during) : null;
        if(late) total = total.map((value, c) => value + late[c]);
        return { total };
    };

    const eligible = entry => {
        const final = marginOf(entry.certified);
        return recounts && law && !law.courts && final.runnerUp !== -1 && final.share <= RECOUNT_HORIZON ? final : null;
    };
    const settleCounty = (entry, during) => {
        const final = eligible(entry);
        if(!final) return null;
        const share = entry.certified.map(value => value / Math.max(1, final.total));
        return settle({
            law, type: entry.contest.type, certified: entry.certified, late: lateOfCounty(entry, during), rng: entry.local.fork("settle"),
            counties: counties.map((county, i) => {
                const all = sum(entry.rows[i]);
                return { index: i, ballots: all, lean: all > 0 ? entry.rows[i][final.runnerUp] / all - share[final.runnerUp] : 0 };
            }),
            gains: countyStage(entry, during)
        });
    };
    const settleArea = (entry, during) => {
        if(!eligible(entry)) return null;
        return settle({
            law, type: entry.contest.type, certified: entry.certified, late: lateOfArea(entry, during), rng: entry.local.fork("settle"),
            counties: entry.members.length >= 3 ? entry.members.map(i => ({ index: i, ballots: counties[i].ballots, lean: entry.local.fork("lean|" + i).range(-1, 1) })) : null,
            gains: areaStage(entry, during)
        });
    };
    const settleAll = during => ({
        county: countyEntries.map(entry => (entry ? settleCounty(entry, during) : null)),
        area: areaEntries.map(entry => (entry ? settleArea(entry, during) : null))
    });

    /* ---- recounts ----
       First with every county's missing ballots found before any recount begins. Then the counties that would
       only have found theirs because a statewide recount went through them are moved into that recount – if
       every race still comes out the same way (the missing ballots are no longer in the count a recount is
       decided on, which can change the decision; then they are found at the canvass after all). */
    let during = new Set();
    let chosen = settleAll(during);
    const recounted = new Set();
    counties.forEach((county, i) => {
        const found = out.counties[i].found;
        if(!found || !found.late) return;
        if(chosen.county.some(choice => choice && !choice.waived && !choice.exact && (!choice.counties || choice.counties.includes(i)))) recounted.add(i);
    });
    if(recounted.size) {
        const again = settleAll(recounted);
        const shape = result => JSON.stringify([result.county, result.area].map(list => list.map(choice => (choice ? [choice.kind, choice.waived, choice.exact, choice.stages.length, choice.counties] : null))));
        if(shape(again) === shape(chosen)) { chosen = again; during = recounted; }
    }
    counties.forEach((county, i) => {
        const found = out.counties[i].found;
        if(found) found.when = during.has(i) ? 0 : found.recount ? "county" : "canvass";
    });

    /* ---- pending votes, phase by phase ---- */
    const stageCount = Math.max(during.size ? 1 : 0, ...chosen.county.map(choice => (choice ? choice.stages.length : 0)), ...chosen.area.map(choice => (choice ? choice.stages.length : 0)));
    const stageRange = Array.from({ length: stageCount }, (unused, stage) => stage);
    countyEntries.forEach((entry, ci) => {
        if(!entry) return;
        const info = out.county[ci];
        const choice = chosen.county[ci];
        const pending = { canvass: counties.map(() => null), county: counties.map(() => null), stages: stageRange.map(() => counties.map(() => null)) };
        const holders = {};
        if(choice) choice.stages.forEach((stage, s) => {
            stage.rows.forEach((votes, i) => { if(votes) pending.stages[s][i] = votes.slice(); });
            holders[s] = stage.holders.slice();
        });
        /* Ballots found in the course of somebody else's recount (a race that is recounted itself already has
           them in its first stage). */
        if((!choice || !choice.stages.length) && during.size) {
            const late = lateRows(entry, during);
            late.rows.forEach((votes, i) => { if(votes) pending.stages[0][i] = votes.slice(); });
            if(late.holder !== -1) holders[0] = [late.holder];
        }
        /* What the canvass turns up, and what counties find that count everything again: each lot is published
           at one moment. */
        ["canvass", "county"].forEach(phase => {
            const rows = counties.map((county, i) => (out.counties[i].found && out.counties[i].found.when === phase && entry.found[i] && sum(entry.found[i]) > 0 ? entry.found[i].slice() : null));
            holdBack(rows, entry.rows, -1);
            pending[phase] = rows;
        });
        info.certified = entry.certified;
        info.pending = pending;
        info.holders = holders;
        info.recount = choice ? publicRecount(choice) : null;
    });
    areaEntries.forEach((entry, ai) => {
        if(!entry) return;
        const info = out.area[ai];
        const choice = chosen.area[ai];
        const pending = { canvass: null, county: null, stages: stageRange.map(() => null) };
        if(choice) choice.stages.forEach((stage, s) => { pending.stages[s] = stage.total.slice(); });
        /* Never more than a quarter of anybody's votes from what the canvass turns up. */
        const spare = entry.certified.map(value => Math.floor(value / 4));
        entry.found.forEach((votes, i) => {
            const when = out.counties[i].found.when;
            if(when === 0) {
                if(!choice || !choice.stages.length) pending.stages[0] = lateOfArea(entry, during);
                return;
            }
            const part = votes.map((value, c) => Math.min(value, spare[c]));
            if(sum(part) <= 0) return;
            part.forEach((value, c) => { spare[c] -= value; });
            pending[when] = pending[when] ? pending[when].map((value, c) => value + part[c]) : part;
        });
        info.certified = entry.certified;
        info.pending = pending;
        info.recount = choice ? publicRecount(choice) : null;
    });

    /* ---- the order of events in each county ---- */
    counties.forEach((county, i) => {
        const has = phase => countyEntries.some((entry, ci) => entry && phaseRows(out.county[ci].pending, phase)[i]);
        out.counties[i].phases = ["canvass", "county"].concat(stageRange).filter(has);
    });

    /* ---- the count as it stands after each phase ---- */
    const phaseOrder = ["canvass", "county"].concat(stageRange);
    countyEntries.forEach((entry, ci) => {
        if(!entry) return;
        const info = out.county[ci];
        const lists = phaseOrder.map(phase => ({ phase, rows: phaseRows(info.pending, phase) })).filter(item => item.rows.some(Boolean));
        let running = entry.certified.slice();
        const milestones = [];
        for(let k = lists.length - 1; k >= 0; k -= 1) {
            milestones.unshift({ phase: lists[k].phase, votes: running });
            running = running.map((value, c) => value - sum(lists[k].rows.map(votes => (votes ? votes[c] : 0))));
        }
        milestones.unshift({ phase: "count", votes: running });
        info.milestones = milestones;
        info.unofficial = running;
    });
    areaEntries.forEach((entry, ai) => {
        if(!entry) return;
        const info = out.area[ai];
        const lists = phaseOrder.map(phase => ({ phase, votes: phaseRows(info.pending, phase) })).filter(item => item.votes);
        let running = entry.certified.slice();
        const milestones = [];
        for(let k = lists.length - 1; k >= 0; k -= 1) {
            milestones.unshift({ phase: lists[k].phase, votes: running });
            running = running.map((value, c) => value - lists[k].votes[c]);
        }
        milestones.unshift({ phase: "count", votes: running });
        info.milestones = milestones;
        info.unofficial = running;
        /* A slip in the reporting of this one race, corrected at its next report. */
        const total = sum(entry.certified);
        const slip = entry.local.fork("slip");
        if(rate > 0 && total >= 400 && slip.chance(DISTRICT_TRANSIENT_RATE * rate)) {
            info.transient = { type: slip.chance(0.6) ? "typo" : "swap", where: slip.range(0.15, 0.75), pick: slip.next(), form: slip.next(), digit: slip.int(1, 8) };
        }
    });

    const anyRows = phase => out.county.some(info => info.pending && phaseRows(info.pending, phase).some(Boolean)) || out.area.some(info => info.pending && phaseRows(info.pending, phase));
    out.canvass = anyRows("canvass");
    out.countyRecount = anyRows("county");
    out.stages = stageRange.filter(anyRows).length ? Math.max(...stageRange.filter(anyRows)) + 1 : 0;
    out.post = out.canvass || out.countyRecount || out.stages > 0;
    return out;
};

/* ---- when it all happens ---- */

/* How long before the end of the night a state must have finished counting to fit its aftermath in. */
const postWindow = after => (after.stages > 0 ? POST_WINDOW.recount : after.countyRecount ? POST_WINDOW.county : POST_WINDOW.canvass);

/* The moments of a state's aftermath, given when its count ends and when the night does: the canvass is
   published, a county that is counting everything again reports, a recount is announced, and each stage of it
   runs its course. Returns { canvassAt, countyAt, announceAt, stages: [{ from, to }], end } – only what the
   state needs (the rest null), `end` being the last of them. */
const postTimes = ({ countEnd, maxTime, canvass, county, stages, rng }) => {
    /* States do not all finish at the same minute (where there is time to spare). */
    const end = maxTime - 8 - (stages > 0 ? rng.range(0, clamp(maxTime - 68 - countEnd, 0, 30)) : 0);
    const from = Math.min(countEnd, end - 30);
    const span = end - from;
    const out = { canvassAt: null, countyAt: null, announceAt: null, stages: [], end };
    let cursor = from;
    /* A county that is going to count everything again says so when the canvass is published. */
    if(canvass || county) { cursor = from + clamp(span * rng.range(0.07, 0.13), 4, 22); out.canvassAt = cursor; }
    if(county) { cursor += clamp(span * rng.range(0.12, 0.2), 8, 30); out.countyAt = cursor; }
    if(stages <= 0) { out.end = cursor; return out; }
    /* The recount is announced a little after the canvass, and each stage takes its share of what is left. */
    out.announceAt = cursor + clamp(span * 0.05, 3, 10);
    const first = out.announceAt + clamp(span * 0.07, 4, 14);
    const shares = stages === 1 ? [1] : [0.58, 0.42];
    const room = Math.max(4, end - first);
    const gap = Math.min(6, room * 0.08);
    let start = first;
    shares.forEach((share, s) => {
        const to = s === shares.length - 1 ? Math.max(end, start + 1) : start + room * share - gap;
        out.stages.push({ from: start, to });
        start = to + gap;
    });
    out.end = out.stages[out.stages.length - 1].to;
    return out;
};

/* When one county reports its recount within a stage: small counties early, big ones late, the one that
   keeps a race open last of all. */
const countyRecountTime = (window, sizeRank, isLast, rng) => {
    if(isLast) return window.to;
    const position = clamp(0.12 + 0.8 * sizeRank + rng.range(-0.1, 0.1), 0.05, 0.96);
    return window.from + (window.to - window.from) * position;
};

/* ---- the numbers on the board ---- */

/* The slips of the hand that turn `right` into something else, the likeliest for this draw first: a digit too
   many, two neighbouring digits the wrong way round, a digit dropped. Each is { form, wrong }; none of them
   gives the right figure back. */
const typos = (right, spec) => {
    const value = whole(right);
    const out = [{ form: "extra", wrong: value * 10 + ((spec.digit || 1) % 10) }];
    const digits = String(value).split("");
    for(let at = 0; at < digits.length - 1; at += 1) {
        const place = (Math.floor((spec.pick || 0) * 7919) + at) % (digits.length - 1);
        if(digits[place] === digits[place + 1]) continue;
        const swapped = digits.slice();
        swapped[place] = digits[place + 1];
        swapped[place + 1] = digits[place];
        if(swapped[0] !== "0") { out.push({ form: "swapped", wrong: Number(swapped.join("")) }); break; }
    }
    if(value >= 10) out.push({ form: "dropped", wrong: Math.floor(value / 10) });
    const first = spec.form < 0.45 ? "extra" : spec.form < 0.85 ? "swapped" : "dropped";
    return out.filter(item => item.wrong !== value).sort((a, b) => (a.form === first ? 0 : 1) - (b.form === first ? 0 : 1));
};

/* One candidate-by-step table of votes on the board for a place.
     certified – final votes per candidate
     clean     – curves[cand][step]: the share of the count reported at each step with nothing wrong (1 from the
                 last counting step on)
     lastCount – index of the last counting step
     pendings  – per later step, in order: votes[] added at that step (or null)
   Returns votes[cand][step] (whole numbers), ending exactly at `certified`. */
const boardVotes = (certified, clean, lastCount, pendings) => {
    const steps = clean[0].length;
    const held = certified.map((unused, c) => sum(pendings.map(votes => (votes ? votes[c] : 0))));
    return certified.map((total, c) => {
        const base = total - held[c];
        const row = new Array(steps);
        let remaining = held[c];
        for(let k = 0; k < steps; k += 1) {
            if(k <= lastCount) row[k] = k === lastCount ? base : Math.round(base * clean[c][k]);
            else {
                const votes = pendings[k - lastCount - 1];
                if(votes) remaining -= votes[c];
                row[k] = k === steps - 1 ? total : total - remaining;
            }
        }
        return row;
    });
};

/* Turn a table of votes into the fractions of the final vote that the game stores.
   A step that is exactly as planned keeps its three decimals; anything else is exact to the vote (a hair over,
   so that it never rounds down to one fewer). */
const fractions = (votes, certified, clean, exactFrom) => votes.map((row, c) => row.map((value, k) => {
    const total = certified[c];
    if(k === row.length - 1) return 1;
    if(!(total > 0)) return clean[c][k];
    if(value === total) return 1;
    if(k < exactFrom && value === Math.round(total * clean[c][k])) return clean[c][k];
    return (value + 1e-6) / total;
}));

module.exports = {
    TRANSIENT_RATE, FOUND_RATE, DISTRICT_TRANSIENT_RATE, COUNTY_RECOUNT_SHARE, LATE_FIND_SHARE, RESERVE, MIN_FIND, RECOUNT_HORIZON, POST_WINDOW, FOUND_KINDS,
    sideOf, apportion, drawTroubles, foundVotes, holdBack, phaseRows, planAftermath, postWindow, postTimes, countyRecountTime, typos, boardVotes, fractions
};
