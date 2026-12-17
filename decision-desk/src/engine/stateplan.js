/* Decision Desk – engine/stateplan.js
   Plans a whole state's night: a reporting plan for every county, the curves for every contest counted in
   those counties, and matching curves for contests that the game tracks only at a coarser level (U.S. House
   and legislative districts, city races), derived from the counties each one covers – and then what happens
   to the count beyond the counting: mistakes in what is reported, the canvass, and recounts (aftermath.js).

   Input is a plain "bundle" describing the state (see planState). Output is plain arrays. The game adapter
   (game/night.js) builds bundles from the game's data and copies the results back.

   Pure functions; nothing here touches the game. */

"use strict";

const { getCulture, readLaws, methodShares, countyShares, urbanityOf, affinityFor, typicalMargin, stateGap, countyGap, blendGaps, geographyOf, geographyPower } = require("./profiles.js");
const { buildCountyPlan, stepAt: stepAtTime } = require("./plan.js");
const { pollHours } = require("./pollhours.js");
const { splitByMethod, candidateCurves, curveAt, round3 } = require("./curves.js");
const { lawFor } = require("./recount.js");
const { planAftermath, postWindow, postTimes, countyRecountTime, typos, boardVotes, fractions, phaseRows, RESERVE } = require("./aftermath.js");

/* A mistaken report never brings a candidate's statewide count closer to their final total than this many votes
   (or 0.4% of it): the game shows nobody above their final total, and shows them at it when they are within ten. */
const HEADROOM = 48;

/* Width of the buckets used when condensing county batch times into coarser steps. */
const GRID_BUCKET = 4;

/* A ranked-choice tabulation (clock units; 100 = an hour): how much of the night's end it is given beyond its
   rounds, and how far apart the rounds come out. In life it is held days later – Alaska's on the fifteenth
   day, Maine's in the week after – and then takes minutes: Alaska ran 15 races in 24 minutes in 2026. Like
   the canvass and the recounts it is squeezed into the night. */
const TAB_WINDOW = 55;
const TAB_STEP = 5;

/* Choose the times of a set of coarse steps ("grid").
   Every county batch is an event (time, ballots). The grid gets `steps` update moments; we keep the moments
   that lose the least "ballots × delay" when all other events are deferred to the next kept moment.
   Returns times[0..steps] with times[0] = start. */
const buildGrid = (events, steps, start) => {
    const buckets = new Map();
    let latest = start;
    events.forEach(event => {
        const key = Math.ceil(event.t / GRID_BUCKET) * GRID_BUCKET;
        buckets.set(key, (buckets.get(key) || 0) + event.weight);
        if(event.t > latest) latest = event.t;
    });
    let points = Array.from(buckets.entries()).map(([t, weight]) => ({ t: Math.max(t, start + 1), weight })).sort((a, b) => a.t - b.t);
    if(points.length === 0) points = [{ t: start + 30, weight: 1 }];
    points[points.length - 1].t = Math.max(points[points.length - 1].t, latest);
    while(points.length > steps) {
        let best = 0;
        let bestCost = Infinity;
        for(let i = 0; i < points.length - 1; i += 1) {                // the final moment is never dropped
            const cost = points[i].weight * (points[i + 1].t - points[i].t);
            if(cost < bestCost) { bestCost = cost; best = i; }
        }
        points[best + 1].weight += points[best].weight;
        points.splice(best, 1);
    }
    const times = [start].concat(points.map(point => point.t));
    while(times.length < steps + 1) times.push(times[times.length - 1]);   // surplus steps surface with the last one
    return times;
};

/* Affinities for a contest's candidates in one place. General elections use party, at that place's own gap
   between ballot types (see profiles.js); primaries (everyone is on the same side) get a small permanent
   per-candidate quirk instead, e.g. one candidate does better with early voters. */
const contestAffinities = (contest, rng, skew, gap) => contest.cands.map((cand, index) => {
    if(contest.primary) {
        const quirk = rng.fork("quirk|" + contest.id + "|" + index);
        return [0, 1, 2, 3].map(() => quirk.logNormal(0.16 * Math.min(1.5, Math.max(0, skew))));
    }
    return affinityFor(cand.bloc, cand.lean, gap ? gap.strength : skew, gap ? gap.tilt : null, gap ? gap.lean : null);
});

/* Two candidates' votes per county, [[a, b], ...], from the contest that says most about how far this state's
   counties are from even: the first general election counted by county that has both a Democrat and a
   Republican (the top of the ticket) – or, on a night without one (a primary), the two leading candidates of
   the first contest counted by county. Null if nothing is counted by county here tonight. */
const totalsOf = contest => contest.cands.map((unused, c) => contest.votes.reduce((sum, row) => sum + Math.max(0, (row && row[c]) || 0), 0));
const pairOf = (contest, a, b) => contest.votes.map(row => [(row && row[a]) || 0, (row && row[b]) || 0]);
/* One contest's Democrat against its Republican, county by county (marked `partisan`), or null. */
const partyPair = contest => {
    if(contest.primary) return null;
    const totals = totalsOf(contest);
    const best = bloc => contest.cands.reduce((pick, cand, c) => (cand.bloc === bloc && totals[c] > 0 && (pick === -1 || totals[c] > totals[pick]) ? c : pick), -1);
    const dem = best("D");
    const rep = best("R");
    return dem !== -1 && rep !== -1 ? Object.assign(pairOf(contest, dem, rep), { partisan: true }) : null;
};
/* One contest's two leading candidates, county by county, or null. */
const leadersPair = contest => {
    const totals = totalsOf(contest);
    const order = totals.map((unused, c) => c).sort((a, b) => totals[b] - totals[a]);
    return order.length >= 2 && totals[order[1]] > 0 ? pairOf(contest, order[0], order[1]) : null;
};
const countyPairs = bundle => {
    const contests = bundle.countyContests || [];
    for(const contest of contests) {
        const pair = partyPair(contest);
        if(pair) return pair;
    }
    for(const contest of contests) {
        const pair = leadersPair(contest);
        if(pair) return pair;
    }
    return null;
};

/* How much more Democratic (+) or Republican (−) each county is than its state, as a difference of two-party
   margins, read off the same contest – or null when nothing on the ballot tonight says (a primary). */
const countyLeans = pairs => {
    if(!pairs || !pairs.partisan) return null;
    let dem = 0;
    let rep = 0;
    pairs.forEach(row => { dem += Math.max(0, row[0]); rep += Math.max(0, row[1]); });
    if(dem + rep <= 0) return null;
    const state = (dem - rep) / (dem + rep);
    return pairs.map(row => (row[0] + row[1] > 0 ? (row[0] - row[1]) / (row[0] + row[1]) - state : 0));
};

/* Put one county's bad report into its plan: the step that carries it, and a step of its own a little later
   for the corrected figures. Returns false (and leaves the plan alone) if the county's night has no room. */
const placeTransient = (plan, transient) => {
    let step = -1;
    for(let k = 1; k < plan.lastCount; k += 1) {
        if(plan.times[k + 1] - plan.times[k] < 6) continue;                 // the next batch is on its heels: no time for a correction
        if(plan.mass[k] >= transient.where && plan.mass[k] - plan.mass[k - 1] >= 0.02) { step = k; break; }
    }
    if(step === -1) return false;
    const fixAt = Math.min(plan.times[step] + transient.delay, plan.times[step + 1] - 2);
    plan.times.splice(step + 1, 0, fixAt);
    plan.release.splice(step + 1, 0, plan.release[step].slice());
    plan.mass.splice(step + 1, 0, plan.mass[step]);
    plan.lastCount += 1;
    Object.assign(transient, { step, fixStep: step + 1, at: plan.times[step], fixedAt: fixAt });
    return true;
};

/* Plan one state.

   bundle = {
     id,                                    state id
     start,                                 poll-closing time
     laws,                                  object with the game's election-law fields for this state
     counties: [{ name, pop, steps }],      steps = that county's step count
     grids: [{ key, start, steps, counties }]   coarse step sets; counties = names covered (null = whole state).
                                            A grid with key "all" must exist: it is the state-level one.
     countyContests: [{ id, type, primary, fixed, rounds, cands: [{ bloc, lean }], votes: [county][cand] }],
     areaContests:   [{ id, type, primary, grid, cands: [{ bloc, lean }], votes: [cand], counties: [names] | null }]
   }                                        (`fixed`: a contest whose county figures do not add up to its official
                                            result – ranked-choice voting – and so is left out of the aftermath;
                                            `rounds`: how many rounds of a ranked-choice tabulation follow its
                                            count, if any)
   ctx = { rng, maxTime, nation, config }   rng: seeded Rng for the night; nation: federal law fields

   Returns {
     laws, culture, shares,
     gap: { year, early, trait, geography, strength, lean }   how far apart the parties are by ballot type here tonight
     hold                                         how long after the polls close nothing is released
     counties: [{ shares, ballots, plan, gap: { strength, tilt, lean }, expect, noise }],   each county's own version of it
                 (expect: how wide the gap would be expected to be there, before the night – see estimate.js)
                 plan.lastCount is the county's last counting step; plan.post lists the later ones, which belong
                 to the canvass and recounts: [{ phase: "canvass" | "county" | stage index, step, t }]
     grids: { key: { times, countSteps, later: [{ phase, part, step }], release: [k][method], mass: [k], shares } }   progress of the covered counties
     countyContests: [{ county: [countyIdx][cand][k], state: [cand][k], dirty: [countyIdx] → step | -1, post, expect: [countyIdx] }],
     start                                        when the state's first results can appear (see `hours`)
     hours: { split, anchor, release, gap, where, opens, firstClose, lastClose, late: [county names], weight }
                 the state's poll hours where they are not one (pollhours.js): `late` are the counties of the
                 later time zone, `weight` their share of the state's ballots, `lastClose` the moment from
                 which the state can be called, `release` whether results come from the first closing or
                 only from the last
     areaContests:   [{ curves: [cand][k], shares, release: [k][method], mass: [k], countSteps, dirty, post, expect, uneven, closes }]
                 closes: when the last polls of the district close
                 uneven: how far apart the district's precincts are taken to be (the size of the unevenness in
                 the order its ballots are counted in)
                 expect: the width of the gap between ballot types a desk would expect in this race, per
                 county (a race is sized to its own map) or for the district
                 post: what aftermath.js planned for the contest (its recount, pending votes and milestones)
     aftermath: { law, post, canvass, countyRecount, stages, moments, counties: [{ transient, found, phases }] }
                 mistakes, the canvass and recounts (aftermath.js); moments as postTimes() returns them, or null
     tabulation: null, or { from, contests: [per county contest: null, or the time of each round after the first] }
                 the state's ranked-choice tabulation: one sitting, some while after its count is complete
   } */
/* What holds a county's count up: the kind of trouble county offices reported on the night of 3 November
   2026 (Lubbock County, Texas, rescanned ballots after a machine error; Rice County, Kansas, counted part of
   its vote by hand when scanners failed; Comanche County, Oklahoma, keyed its results in by hand for hours;
   elsewhere a memory stick would not read). */
const FAULTS = [
    "A scanner fault: ballots are being read again.",
    "Scanners failed at several polling places; those ballots are counted by hand.",
    "A memory card would not read; its results are coming in on paper.",
    "A fault in the tally room: totals are being keyed in by hand.",
    "Totals are being checked against the poll books."
];

const planState = (bundle, ctx) => {
    const config = ctx.config || {};
    const skew = Number.isFinite(config.partisanSkew) ? config.partisanSkew : 1;
    const noise = Number.isFinite(config.batchNoise) ? config.batchNoise : 0.1;
    const stateRng = ctx.rng.fork("state|" + bundle.id);
    const laws = readLaws(bundle.laws, ctx.nation);
    const culture = getCulture(bundle.id, config.stateOverrides);
    const shares = methodShares(bundle.id, laws, culture);
    /* How far apart the parties are by ballot type here tonight, sized to this state's own counties. */
    const pairs = countyPairs(bundle);
    const leans = countyLeans(pairs);
    const gap = stateGap({ stateId: bundle.id, strength: skew, typical: typicalMargin(pairs), nightRng: ctx.rng, stateRng, trait: culture.gap, earlyTrait: culture.earlyGap, laws });
    const unevenScale = Math.max(0.3, Math.sqrt(gap.geography));
    /* Some states release nothing for a while after the polls close (see profiles.js); and now and then any
       state does, because a few precincts were kept open late and nothing is published until they close. */
    const holdRng = stateRng.fork("hold");
    const hold = culture.hold ? holdRng.range(culture.hold[0], culture.hold[1]) : (holdRng.chance(0.03) ? holdRng.range(40, 90) : 0);
    /* A state in two time zones closes in two steps (pollhours.js): some counties close an hour after the
       rest – or, where nothing is released before the last polls close, have an hour's counting behind them
       when the state's first results appear. The count is planned from the moment those can appear: a
       caller that has worked the hours out already (game/night.js) gives them with `start` set to it;
       otherwise `start` is the game's closing time and the hours are read off the table here. */
    const hours = bundle.hours || pollHours(bundle.id, bundle.counties.map(county => county.name), bundle.start, config.pollHours, ctx.clockBase);
    const opens = bundle.hours ? bundle.start : hours.opens;
    const firstReport = Math.min(opens + hold, Math.max(opens, ctx.maxTime - 200));

    /* Ballots per county: the biggest contest on the ballot there, or a population estimate if the state has
       no statewide contest tonight. */
    const ballotsOf = countyIndex => {
        let most = 0;
        bundle.countyContests.forEach(contest => {
            const row = contest.votes[countyIndex] || [];
            const total = row.reduce((sum, value) => sum + Math.max(0, value || 0), 0);
            if(total > most) most = total;
        });
        return most > 0 ? most : Math.max(50, (Number(bundle.counties[countyIndex].pop) || 0) * 0.38);
    };
    const ballotList = bundle.counties.map((unused, index) => ballotsOf(index));
    const indexByName = new Map(bundle.counties.map((county, index) => [county.name, index]));
    const allCounties = bundle.counties.map((unused, index) => index);
    const resolveMembers = names => {
        const found = Array.from(new Set((names || []).map(name => indexByName.get(name)).filter(index => index !== undefined)));
        return found.length ? found : allCounties;
    };
    const typeOf = contest => contest.type || String(contest.id || "").split("|")[0];
    const areaMembers = bundle.areaContests.map(contest => resolveMembers(contest.counties && contest.counties.length ? contest.counties : null));

    /* ---- what happens beyond the counting: mistakes, the canvass, recounts (aftermath.js) ----
       Left to the desk's own calls: the game's projections take a lead at face value, and a count that is
       corrected afterwards would have them call races for the wrong candidate. */
    const deskCalls = config.realisticCalls !== false;
    const errorRate = config.reportingErrors === false ? 0 : (Number.isFinite(config.errorRate) ? config.errorRate : 1);
    const law = lawFor(bundle.id, config.recountOverrides);
    const after = planAftermath({
        stateId: bundle.id,
        counties: bundle.counties.map((county, index) => ({ name: county.name, ballots: ballotList[index] })),
        countyContests: bundle.countyContests.map(contest => ({ id: contest.id, type: typeOf(contest), primary: contest.primary, fixed: contest.fixed === true, cands: contest.cands, votes: contest.votes })),
        areaContests: bundle.areaContests.map((contest, index) => ({ id: contest.id, type: typeOf(contest), primary: contest.primary, cands: contest.cands, votes: contest.votes, members: areaMembers[index] })),
        law, rng: stateRng.fork("aftermath"),
        options: { recounts: deskCalls && config.recounts !== false, errorRate: deskCalls ? errorRate : 0 },
        strength: gap.full
    });
    /* A state with a canvass to publish or a recount to run finishes counting earlier, to leave room. So does
       one with a ranked-choice tabulation to hold: the rankings are only run once every first choice is in. */
    const tabRounds = bundle.countyContests.map(contest => Math.max(0, Math.round(Number(contest.rounds) || 0)));
    const tabTotal = tabRounds.reduce((sum, value) => sum + value, 0);
    const reserved = Math.max(after.post ? postWindow(after) : 0, tabTotal ? TAB_WINDOW + TAB_STEP * tabTotal : 0);
    const countEnd = reserved ? Math.max(Math.min(firstReport + 150, ctx.maxTime - 60), ctx.maxTime - reserved) : ctx.maxTime;

    const counties = bundle.counties.map((county, countyIndex) => {
        const rng = stateRng.fork("county|" + county.name);
        const ballots = ballotList[countyIndex];
        const localShares = countyShares(shares, urbanityOf(county.pop), rng, leans ? leans[countyIndex] * Math.min(1, Math.max(0, skew)) : 0);
        /* Steps set aside for a corrected report and for the county's part in the canvass and recounts. */
        const trouble = after.counties[countyIndex];
        if(trouble.transient && county.steps - trouble.phases.length - 1 < 4) trouble.transient = null;
        const reserved = trouble.phases.length + (trouble.transient ? 1 : 0);
        const countSteps = Math.max(1, county.steps - reserved);
        const plan = buildCountyPlan({ start: Math.min(firstReport + hours.delay[countyIndex], Math.max(firstReport, countEnd - 120)), maxTime: countEnd, culture, shares: localShares, ballots, steps: countSteps, rng,
            key: bundle.id + "|" + county.name, lead: hours.lead[countyIndex] });
        plan.lastCount = countSteps;
        if(trouble.transient && !placeTransient(plan, trouble.transient)) trouble.transient = null;
        /* Unevenness between batches of one ballot type: a batch from a small county is a handful of
           precincts and can look like anything; a batch from a big one is hundreds and looks like the county.
           Like the gap, it is sized to how far this state's counties are from even. */
        const sizeLog = Math.log10(Math.max(0, ballots) / 1000 + 1);
        const unevenness = noise * unevenScale * Math.min(1.25, Math.max(0.4, 1.25 - 0.3 * sizeLog));
        /* A county whose count is running late tonight, and what its office says is the matter. */
        const fault = plan.slow > 1 ? { factor: plan.slow, reason: FAULTS[Math.floor(stateRng.fork("fault|" + county.name).next() * FAULTS.length) % FAULTS.length] } : null;
        return { shares: localShares, ballots, plan, gap: countyGap(gap, stateRng.fork("gap|" + county.name), ballots), noise: unevenness,
            expect: gap.expect.full * Math.pow(gap.geography, geographyPower(ballots)), fault };
    });

    /* The biggest county is the last to finish counting, and its last report brings every candidate of every
       race at least a handful of votes (see `clean` below). The game shows a candidate who is fewer than ten
       votes short of their final total as having it, and stops refreshing a statewide race once its
       first-listed candidate has all their votes – so if a small county were last, with next to nothing for
       that candidate, the game's board would stop a few votes short of the result until the night was over. */
    const anchor = counties.reduce((best, info, index) => (best === -1 || info.ballots > counties[best].ballots ? index : best), -1);
    if(anchor !== -1) {
        const plan = counties[anchor].plan;
        const latest = counties.reduce((time, info) => Math.max(time, info.plan.times[info.plan.lastCount]), plan.times[plan.lastCount]);
        for(let k = plan.lastCount; k < plan.times.length; k += 1) plan.times[k] = Math.max(plan.times[k], latest);
    }

    /* ---- the canvass and the recounts, in time ---- */
    const lastCountTime = counties.reduce((latest, info) => Math.max(latest, info.plan.times[info.plan.lastCount]), firstReport);
    const moments = after.post ? postTimes({ countEnd: lastCountTime, maxTime: ctx.maxTime, canvass: after.canvass, county: after.countyRecount, stages: after.stages, rng: stateRng.fork("post") }) : null;
    if(moments) {
        const bySize = allCounties.slice().sort((a, b) => ballotList[a] - ballotList[b]);
        const rank = new Map(bySize.map((index, position) => [index, bySize.length > 1 ? position / (bySize.length - 1) : 1]));
        counties.forEach((info, countyIndex) => {
            const plan = info.plan;
            plan.post = [];
            after.counties[countyIndex].phases.forEach(phase => {
                let time = phase === "county" ? moments.countyAt : moments.canvassAt;
                if(typeof phase === "number") {
                    const carriesReserve = after.county.some(contest => contest.holders && (contest.holders[phase] || []).includes(countyIndex));
                    time = countyRecountTime(moments.stages[phase], rank.get(countyIndex), carriesReserve, stateRng.fork("recount-time|" + phase + "|" + bundle.counties[countyIndex].name));
                }
                time = Math.max(time, plan.times[plan.times.length - 1] + 1);
                plan.post.push({ phase, step: plan.times.length, t: time });
                plan.times.push(time);
                plan.release.push([1, 1, 1, 1]);
                plan.mass.push(1);
            });
        });
    }
    /* ---- the ranked-choice tabulation, in time ----
       One sitting for all of the state's ranked races, once the count is complete and the canvass published:
       each race's rounds come out a few minutes apart, one race after another. */
    let tabulation = null;
    if(tabTotal) {
        const tabRng = stateRng.fork("tabulation");
        const settled = Math.max(lastCountTime, moments && moments.canvassAt !== null ? moments.canvassAt : -Infinity, moments && moments.countyAt !== null ? moments.countyAt : -Infinity);
        const room = Math.max(4, ctx.maxTime - 8 - settled);
        const step = Math.max(1.5, Math.min(TAB_STEP, room / (tabTotal + 3)));
        const from = settled + Math.max(Math.min(3, room / 4), Math.min(tabRng.range(0.45, 0.8) * TAB_WINDOW, room - step * tabTotal - 2));
        let cursor = from;
        tabulation = { from, contests: tabRounds.map(rounds => {
            if(!rounds) return null;
            const times = [];
            for(let r = 0; r < rounds; r += 1) { times.push(cursor); cursor += step; }
            return times;
        }) };
    }
    counties.forEach((info, countyIndex) => {
        const plan = info.plan;
        if(!plan.post) plan.post = [];
        plan.visible = plan.post.length ? plan.times.length - 1 : plan.visible + (after.counties[countyIndex].transient ? 1 : 0);
        /* Pad to the game's step count with steps that share the final moment. */
        const wanted = bundle.counties[countyIndex].steps + 1;
        while(plan.times.length < wanted) {
            plan.times.push(plan.times[plan.times.length - 1]);
            plan.release.push([1, 1, 1, 1]);
            plan.mass.push(1);
        }
    });

    /* Progress of each ballot type across a set of counties at each step of a grid.
       The area trails its counties by `lag` (so districts sharing a county do not move in lockstep); from
       step `fullFrom` on, everything has been counted. */
    const aggregate = (members, lag, times, fullFrom) => {
        const lastStep = times.length - 1;
        const complete = Number.isInteger(fullFrom) ? Math.min(fullFrom, lastStep) : lastStep;
        const weight = [0, 0, 0, 0];
        members.forEach(index => { for(let m = 0; m < 4; m += 1) weight[m] += counties[index].ballots * counties[index].shares[m]; });
        const totalWeight = weight[0] + weight[1] + weight[2] + weight[3];
        const release = times.map((time, k) => {
            if(k === 0) return [0, 0, 0, 0];
            if(k >= complete) return [1, 1, 1, 1];
            const row = [0, 0, 0, 0];
            members.forEach(index => {
                const county = counties[index];
                let step = 0;                                   // county steps already out when this step surfaces
                for(let s = 1; s < county.plan.times.length; s += 1) {
                    if(county.plan.times[s] <= time - lag) step = s;
                    else break;
                }
                for(let m = 0; m < 4; m += 1) row[m] += county.ballots * county.shares[m] * county.plan.release[step][m];
            });
            return row.map((value, m) => (weight[m] > 0 ? Math.min(1, value / weight[m]) : 0));
        });
        for(let k = 1; k < release.length; k += 1) for(let m = 0; m < 4; m += 1) release[k][m] = Math.max(release[k][m], release[k - 1][m]);
        const areaShares = totalWeight > 0 ? weight.map(value => value / totalWeight) : shares.slice();
        const mass = release.map(row => Math.min(1, row[0] * areaShares[0] + row[1] * areaShares[1] + row[2] * areaShares[2] + row[3] * areaShares[3]));
        for(let k = complete; k <= lastStep; k += 1) mass[k] = 1;
        return { release, shares: areaShares, mass };
    };

    /* Coarse step sets. The last steps of a grid are kept for what its races go through after the count:
       the canvass, one or two reports from each stage of a recount, and the final result. */
    const gridSpecs = (bundle.grids && bundle.grids.length ? bundle.grids : [{ key: "all", start: opens, steps: 10, counties: null }]);
    const stateGridKey = gridSpecs.some(spec => spec.key === "all") ? "all" : gridSpecs[0].key;
    const gridKeyOf = contest => (gridSpecs.some(spec => spec.key === contest.grid) ? contest.grid : stateGridKey);
    const grids = {};
    gridSpecs.forEach(spec => {
        const members = resolveMembers(spec.counties);
        const events = [];
        members.forEach(index => {
            const county = counties[index];
            for(let k = 1; k <= county.plan.lastCount; k += 1) {
                const weight = county.ballots * (county.plan.mass[k] - county.plan.mass[k - 1]);
                if(weight > 0 || k === county.plan.lastCount) events.push({ t: county.plan.times[k], weight });
            }
        });
        const steps = Math.max(1, spec.steps);
        const later = [];
        if(moments) {
            const pendings = bundle.areaContests.map((contest, index) => (gridKeyOf(contest) === spec.key ? after.area[index].pending : null)).filter(Boolean);
            if(pendings.some(pending => pending.canvass) && moments.canvassAt !== null) later.push({ t: moments.canvassAt, phase: "canvass" });
            if(pendings.some(pending => pending.county) && moments.countyAt !== null) later.push({ t: moments.countyAt, phase: "county" });
            moments.stages.forEach((window, stage) => {
                if(!pendings.some(pending => pending.stages[stage])) return;
                later.push({ t: window.from + (window.to - window.from) * 0.55, phase: stage, part: "half" });
                later.push({ t: window.to, phase: stage, part: "rest" });
            });
            /* The state's own clock runs to the end of its aftermath even if no district race here has one. */
            if(!later.length || later[later.length - 1].t < moments.end) later.push({ t: moments.end, phase: "end" });
            /* Not enough steps for all of it: the half-way reports go first, then the earliest of the rest
               (what they would have brought then comes with the next report). */
            const room = () => steps - later.length;
            while(room() < Math.min(4, steps - 1) && later.some(item => item.part === "half")) later.splice(later.map(item => item.part).lastIndexOf("half"), 1);
            while(room() < Math.min(4, steps - 1) && later.length > 1) later.shift();
        }
        const countSteps = Math.max(1, steps - later.length);
        /* (a grid said to begin with the state's closing begins when the state's first results can appear) */
        const times = buildGrid(events, countSteps, Number.isFinite(spec.start) && spec.start !== bundle.start ? spec.start : opens);
        later.forEach(item => { item.step = times.length; times.push(Math.max(item.t, times[times.length - 1] + 1)); });
        while(times.length < steps + 1) times.push(times[times.length - 1]);
        grids[spec.key] = Object.assign({ times, members, countSteps, later }, aggregate(members, 0, times, later.length ? countSteps : undefined));
    });
    const stateGrid = grids[stateGridKey];

    /* Contests counted county by county (president, U.S. Senate, governor). */
    const votesIn = (contest, countyIndex) => contest.cands.map((unused, c) => Math.max(0, Math.round((contest.votes[countyIndex] || [])[c] || 0)));
    const countyContests = bundle.countyContests.map((contest, contestIndex) => {
        const rng = stateRng.fork("contest|" + contest.id);
        const post = after.county[contestIndex];
        /* Every race has a map of its own. A governor's race can be close in counties the presidential race
           carries by thirty points; the small counties' gap gives way to the map of the race in hand. */
        const own = contest.primary ? null : typicalMargin(partyPair(contest) || leadersPair(contest));
        const resize = own === null ? 1 : geographyOf(own) / gap.geography;
        const clean = [];
        const tables = [];                                     // votes on the board per county, where they differ from the plan
        counties.forEach((info, countyIndex) => {
            const votes = contest.votes[countyIndex] || contest.cands.map(() => 0);
            const sized = resize === 1 ? info.gap : Object.assign({}, info.gap, { strength: info.gap.strength * Math.pow(resize, geographyPower(info.ballots)) });
            const mix = splitByMethod(votes, contestAffinities(contest, stateRng, skew, sized), info.shares);
            const curves = candidateCurves(mix, info.plan.release, rng.fork("county|" + countyIndex), info.noise);
            /* The biggest county keeps a few of everybody's votes for its last report. */
            if(countyIndex === anchor) {
                const whole = votesIn(contest, countyIndex);
                curves.forEach((curve, c) => {
                    if(whole[c] < 4 * RESERVE) return;
                    const most = Math.floor(1000 * (whole[c] - RESERVE - 2) / whole[c]) / 1000;
                    for(let k = 1; k < info.plan.lastCount; k += 1) curve[k] = Math.min(curve[k], most);
                });
            }
            clean.push(curves);
            /* What this county still owes the race at each step after its count. */
            const pendings = info.plan.post.map(step => (post.pending ? phaseRows(post.pending, step.phase)[countyIndex] : null));
            tables.push(pendings.some(Boolean) ? boardVotes(votesIn(contest, countyIndex), clean[countyIndex], info.plan.lastCount, pendings) : null);
        });
        return { clean, tables, post, dirty: counties.map(() => -1), expect: counties.map(info => info.expect * (resize === 1 ? 1 : Math.pow(resize, geographyPower(info.ballots)))),
            actual: counties.map(info => info.gap.strength * (resize === 1 ? 1 : Math.pow(resize, geographyPower(info.ballots)))) };
    });

    /* A county's bad report: which races it touches and by how much.
         a typing slip – one candidate's county total in one race, with a digit too many, two swapped or one dropped;
         swapped columns – the two leading candidates' county totals in one race, the wrong way round;
         a batch uploaded twice – the county's latest batch counted again, in every race on the ballot.
       It must not lift any candidate's statewide count to within sight of their final total at any time before
       the corrected report (the game would show the race as over), so a slip that would is made a smaller one,
       and a report that cannot be made safe is not made at all. */
    const general = bundle.countyContests.map((contest, index) => index).filter(index => !bundle.countyContests[index].primary && bundle.countyContests[index].fixed !== true);
    counties.forEach((info, countyIndex) => {
        const transient = after.counties[countyIndex].transient;
        if(!transient) return;
        const step = transient.step;
        const tableOf = contestIndex => countyContests[contestIndex].tables[countyIndex]
            || boardVotes(votesIn(bundle.countyContests[contestIndex], countyIndex), countyContests[contestIndex].clean[countyIndex], info.plan.lastCount, info.plan.post.map(() => null));
        /* How far each candidate's statewide count can be lifted here without coming within sight of the final one. */
        const headroom = contestIndex => {
            const contest = bundle.countyContests[contestIndex];
            const entry = countyContests[contestIndex];
            return contest.cands.map((unused, c) => {
                let standing = 0;
                let final = 0;
                counties.forEach((other, otherIndex) => {
                    const total = Math.max(0, Math.round((contest.votes[otherIndex] || [])[c] || 0));
                    final += total;
                    if(otherIndex === countyIndex) return;
                    const k = stepAtTime(other.plan.times, transient.fixedAt);          // what is on the board just before the correction
                    standing += entry.tables[otherIndex] ? entry.tables[otherIndex][c][k] : total * entry.clean[otherIndex][c][k];
                });
                return final - Math.max(HEADROOM, 0.004 * final) - standing;
            });
        };
        const changes = [];
        if(transient.type === "double") {
            general.forEach(contestIndex => {
                const table = tableOf(contestIndex);
                const delta = table.map(row => row[step] - row[step - 1]);
                if(delta.some(value => value > 0)) changes.push({ contestIndex, table, delta, detail: { votes: delta.reduce((sum, value) => sum + value, 0) } });
            });
            /* A batch is uploaded twice in every race or in none. */
            if(changes.some(change => { const room = headroom(change.contestIndex); return change.delta.some((value, c) => change.table[c][step] + value > room[c]); })) changes.length = 0;
        } else if(general.length) {
            const contestIndex = general[Math.min(general.length - 1, Math.floor(transient.pick * general.length))];
            const table = tableOf(contestIndex);
            const now = table.map(row => row[step]);
            const order = now.map((unused, c) => c).sort((a, b) => now[b] - now[a]);
            const room = headroom(contestIndex);
            const delta = now.map(() => 0);
            let detail = null;
            if(transient.type === "swap" && order.length >= 2 && now[order[0]] !== now[order[1]] && now[order[0]] <= room[order[1]]) {
                delta[order[0]] = now[order[1]] - now[order[0]];
                delta[order[1]] = now[order[0]] - now[order[1]];
                detail = { cands: [order[0], order[1]] };
            } else if(order.length) {
                const cand = order[(transient.pick * 13) % 1 < 0.6 || order.length < 2 ? 0 : 1];
                const slip = now[cand] >= 10 ? typos(now[cand], transient).find(item => item.wrong <= room[cand]) : null;
                if(slip) {
                    delta[cand] = slip.wrong - now[cand];
                    detail = { cand, right: now[cand], wrong: slip.wrong, form: slip.form };
                    transient.type = "typo";
                }
            }
            if(detail) changes.push({ contestIndex, table, delta, detail });
        }
        if(!changes.length) { after.counties[countyIndex].transient = null; return; }
        changes.forEach(change => {
            const entry = countyContests[change.contestIndex];
            change.table.forEach((row, c) => { row[step] += change.delta[c]; });
            entry.tables[countyIndex] = change.table;
            entry.dirty[countyIndex] = step;
        });
        transient.contests = changes.map(change => ({ index: change.contestIndex, id: bundle.countyContests[change.contestIndex].id, delta: change.delta, detail: change.detail }));
    });

    countyContests.forEach((entry, contestIndex) => {
        const contest = bundle.countyContests[contestIndex];
        entry.county = counties.map((info, countyIndex) => (entry.tables[countyIndex]
            ? fractions(entry.tables[countyIndex], votesIn(contest, countyIndex), entry.clean[countyIndex], info.plan.lastCount)
            : entry.clean[countyIndex]));
        /* The same contest seen at state level: exactly the sum of its counties at each state step. */
        const lastStep = stateGrid.times.length - 1;
        const adjusted = entry.tables.some(Boolean);
        const totals = contest.cands.map((unused, c) => counties.reduce((sum, info, countyIndex) => sum + Math.max(0, (contest.votes[countyIndex] || [])[c] || 0), 0));
        entry.state = contest.cands.map((unused, c) => stateGrid.times.map((time, k) => {
            if(k === 0) return 0;
            if(k === lastStep) return 1;
            if(totals[c] <= 0) return 0;
            let counted = 0;
            counties.forEach((info, countyIndex) => {
                const votes = Math.max(0, (contest.votes[countyIndex] || [])[c] || 0);
                if(votes > 0) counted += votes * curveAt(entry.county[countyIndex][c], info.plan.times, time + 1e-9);
            });
            return round3(adjusted ? counted / totals[c] : Math.min(1, counted / totals[c]));
        }));
        /* A count that is being corrected can go down; one that is not never does. */
        if(!adjusted) entry.state.forEach(curve => { for(let k = 1; k < curve.length; k += 1) curve[k] = Math.max(curve[k], curve[k - 1]); });
        delete entry.clean;
    });

    /* Contests the game tracks only at a coarse level: built from the counties they cover. */
    const areaContests = bundle.areaContests.map((contest, contestIndex) => {
        const rng = stateRng.fork("area|" + contest.id);
        const grid = grids[gridKeyOf(contest)];
        const members = areaMembers[contestIndex];
        const wholeGrid = members.length === grid.members.length;
        const lag = wholeGrid ? 0 : rng.range(-4, 16);
        const area = wholeGrid ? grid : aggregate(members, lag, grid.times, grid.later.length ? grid.countSteps : undefined);
        /* A district votes the way its counties do. */
        const areaGap = blendGaps(members.map(index => counties[index].gap), members.map(index => counties[index].ballots)) || { strength: gap.full, tilt: null, lean: gap.lean };
        const mix = splitByMethod(contest.votes, contestAffinities(contest, stateRng, skew, areaGap), area.shares);
        const uneven = noise * unevenScale * 0.8;
        const clean = candidateCurves(mix, area.release, rng, uneven);
        const post = after.area[contestIndex];
        const memberBallots = members.reduce((sum, index) => sum + counties[index].ballots, 0);
        const expect = memberBallots > 0 ? members.reduce((sum, index) => sum + counties[index].ballots * counties[index].expect, 0) / memberBallots : gap.expect.full;
        /* A district with a county in the later time zone is not called before those polls close. */
        const closes = members.some(index => hours.delay[index] > 0) ? hours.lastClose : opens;
        const result = { curves: clean, shares: area.shares, release: area.release, mass: area.mass, times: grid.times, countSteps: grid.later.length ? grid.countSteps : grid.times.length - 1, dirty: -1, post, expect, actual: areaGap.strength, uneven, closes };
        const certified = contest.cands.map((unused, c) => Math.max(0, Math.round(contest.votes[c] || 0)));
        const held = post.pending && (post.pending.canvass || post.pending.county || post.pending.stages.some(Boolean));
        if(!held && !post.transient) return result;
        /* What the district still owes at each of the grid's later steps: each part with the report made for it
           (or, if the grid had no room for that one, with the next), half of a stage's finds half-way through it. */
        const pendings = grid.later.map(() => null);
        const give = (step, votes) => { if(votes) pendings[step] = pendings[step] ? pendings[step].map((value, c) => value + votes[c]) : votes.slice(); };
        result.reports = [];                                    // which of the grid's later steps carries which part: [{ phase, part, step }]
        if(held && grid.later.length) {
            const order = phase => (phase === "canvass" ? 0 : phase === "county" ? 1 : phase === "end" ? Infinity : 2 + phase);
            const slot = phase => { const index = grid.later.findIndex(item => order(item.phase) >= order(phase)); return index === -1 ? grid.later.length - 1 : index; };
            const report = (phase, part, index, votes) => { give(index, votes); result.reports.push({ phase, part, step: grid.later[index].step, votes }); };
            if(post.pending.canvass) report("canvass", null, slot("canvass"), post.pending.canvass);
            if(post.pending.county) report("county", null, slot("county"), post.pending.county);
            post.pending.stages.forEach((votes, stage) => {
                if(!votes) return;
                const half = grid.later.findIndex(item => item.phase === stage && item.part === "half");
                const rest = grid.later.findIndex(item => item.phase === stage && item.part === "rest");
                const last = rest !== -1 ? rest : slot(stage);
                if(half !== -1) {
                    const first = votes.map(value => Math.floor(value * 0.5));
                    report(stage, "half", half, first);
                    report(stage, "rest", last, votes.map((value, c) => value - first[c]));
                } else report(stage, "rest", last, votes);
            });
        }
        const table = boardVotes(certified, clean, result.countSteps, pendings);
        /* A slip in one report of this race, put right at the next – so only where the next is not long in coming.
           The figures never add up to more than the race's whole vote. */
        if(post.transient) {
            const spec = post.transient;
            let step = -1;
            for(let k = 1; k < result.countSteps; k += 1) {
                const wait = grid.times[k + 1] - grid.times[k];
                if(area.mass[k] >= spec.where && area.mass[k] - area.mass[k - 1] >= 0.02 && wait >= 6 && wait <= 80) { step = k; break; }
            }
            if(step !== -1) {
                const now = table.map(row => row[step]);
                const order = now.map((unused, c) => c).sort((a, b) => now[b] - now[a]);
                const all = now.reduce((sum, value) => sum + value, 0);
                const total = certified.reduce((sum, value) => sum + value, 0);
                if(spec.type === "swap" && order.length >= 2 && now[order[0]] !== now[order[1]] && now[order[0]] >= 10) {
                    table[order[0]][step] = now[order[1]];
                    table[order[1]][step] = now[order[0]];
                    Object.assign(spec, { step, cands: [order[0], order[1]] });
                    result.dirty = step;
                } else if(order.length >= 2) {
                    const cand = order[spec.pick < 0.6 ? 0 : 1];
                    const slip = now[cand] >= 10 ? typos(now[cand], spec).find(item => all - now[cand] + item.wrong <= total) : null;
                    if(slip) {
                        table[cand][step] = slip.wrong;
                        Object.assign(spec, { type: "typo", step, cand, right: now[cand], wrong: slip.wrong, form: slip.form });
                        result.dirty = step;
                    }
                }
            }
            if(result.dirty === -1) post.transient = null;
        }
        result.curves = fractions(table, certified, clean, result.countSteps);
        return result;
    });

    countyContests.forEach(entry => { delete entry.tables; });
    return {
        laws, culture, shares, gap, hold: firstReport - opens, start: opens, counties, grids, countyContests, areaContests,
        hours: { split: hours.split, anchor: hours.anchor, release: hours.release, gap: hours.gap, where: hours.where, opens, firstClose: hours.split ? hours.firstClose : opens, lastClose: hours.lastClose,
            late: hours.late.map(index => bundle.counties[index].name),
            weight: hours.late.reduce((sum, index) => sum + ballotList[index], 0) / Math.max(1, ballotList.reduce((sum, value) => sum + value, 0)) },
        aftermath: { law, post: after.post, canvass: after.canvass, countyRecount: after.countyRecount, stages: after.stages, moments, counties: after.counties.map(county => ({ transient: county.transient, found: county.found, phases: county.phases })) },
        tabulation
    };
};

module.exports = { planState, buildGrid };
