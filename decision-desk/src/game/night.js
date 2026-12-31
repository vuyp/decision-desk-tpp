/* Decision Desk – game/night.js
   One election night, as the mod sees it.

   buildNight() reads the game's freshly generated election-night data, asks the engine for a reporting plan,
   and writes the plan back into the game's own structures. From then on the Night object:
     – drives the game's reporting schedule (which batch is visible when),
     – decides when each race is called, and keeps the game's "projected winner" flags in step,
     – answers questions for the user interface (what is in, what is out, by ballot type, by county).

   What the desks follow. Every contested race the night counts, whatever its stage: general elections,
   each party's primaries, and the runoffs of either. A general election has a flag in the game (`pW`) that
   the followed desk's call sets. A primary has none (the game shows no projection for one), and neither has
   a general election that is going to a runoff (the mod that holds the runoff locks its flag): those are
   called in the Desk alone. Other mods can add offices of their own to a night: they are handed in as
   `extras` (compat/baconator.js reads them), planned and called like a governor's race, and their curves
   and calls are written into that mod's own copies when it shows them (Night.dress).

   What is written to the game is deliberately minimal and always valid on its own:
     – numbers inside existing `updates` arrays (never their length),
     – the schedule cursors `indx` / `nextFreq` / `freq`,
     – the `pW` projected-winner flags and the U.S. House seat counters.
   If the mod were removed mid-night, the base game would simply carry on from that data.

   How many reports a count is planned in is read off the lists themselves: a schedule is given as many steps
   as the shortest list it paces has room for. In the base game that is the schedule's own figure (every list
   is exactly as long as its schedule says). A night another mod has put together may not be so tidy – its
   lists can be longer than its schedules say, and of different lengths in one county – and then the game's
   own cursor would stop short of the last entry and the count would never finish. The plan uses every list
   to its shortest common length and holds the longer ones at their final value from there on.

   The plan is fitted to the clock as it actually runs (see retime): the game's clock moves in ticks whose
   size depends on the speed the player picks, and the count has to be complete before the game's countdown
   reaches zero at any speed.

   The game is reached only through `env` (see game/env.js), so this file also runs under Node with a recorded
   night for tests. */

"use strict";

const { Rng } = require("../util/rng.js");
const { planState } = require("../engine/stateplan.js");
const { pollHours } = require("../engine/pollhours.js");
const { stepAt } = require("../engine/plan.js");
const desk = require("../engine/desk.js");
const { buildFeed } = require("../engine/feed.js");
const { Tempo } = require("../engine/tempo.js");
const estimate = require("../engine/estimate.js");
const { averagePolls } = require("../engine/polls.js");
const deskList = require("../engine/desks.js");
const { buildBenchmarks, sidesOf } = require("../engine/benchmarks.js");
const baconator = require("../compat/baconator.js");
const countyResults = require("../compat/county-results.js");
const specialResults = require("../compat/special-results.js");
const mapCoverage = require("../maps-bridge.js");
const offices = require("../engine/offices.js");
const { outlook, tippingPoint } = require("../engine/outlook.js");
const { SETTLED } = require("../engine/closest.js");
const ranked = require("../engine/ranked.js");

/* How many ticks of the game's clock before its end the count must be complete. With two, every result is in
   while the game's countdown still shows five to ten seconds, whatever speed the night is played at. */
const GUARD_TICKS = 2;
/* The plan's last batch lands this far (in clock units) ahead of that point. */
const END_MARGIN = 1;
/* How many reporting steps a county is planned with when the game has given it no schedule of its own. */
const UNSCHEDULED_STEPS = 10;

/* The game's election-night containers.
     level "county": statewide contests with county results (their state-level arrays mirror the county sum)
     level "area"  : contests tracked at one level only; `schedule` names the schedule object that paces them
   `project` is the game's function that projects winners for the type. */
const CONTAINERS = [
    { type: "president",   label: "President",     global: "electNightP",   level: "county", project: "eNightPresProjectW" },
    { type: "usSenate",    label: "U.S. Senate",   global: "electNightUSS", level: "county", project: "eNightUSSProjectW" },
    { type: "governor",    label: "Governor",      global: "electNightG",   level: "county", project: "eNightGovProjectW" },
    { type: "usHouse",     label: "U.S. House",    global: "electNightUSH", level: "area", schedule: "all",   districts: "usHouseDistricts", project: "eNightUSHProjectW" },
    { type: "stateHouse",  label: "State House",   global: "electNightStH", level: "area", schedule: "state", districts: "stateHDistricts",  project: "eNightStHProjectW" },
    { type: "stateSenate", label: "State Senate",  global: "electNightStS", level: "area", schedule: "state", districts: "stateSDistricts",  project: "eNightStSProjectW" },
    { type: "mayor",       label: "Mayor",         global: "electNightM",   level: "area", schedule: "city",  project: "eNightMProjectW" },
    { type: "cityCouncil", label: "City Council",  global: "electNightCC",  level: "area", schedule: "city",  project: "eNightCCProjectW" },
    { type: "schoolBoard", label: "School Board",  global: "electNightSB",  level: "area", schedule: "city",  project: "eNightSBProjectW" }
];
/* The Favorites tab re-projects races that live in the containers above. */
const FAVORITES_PROJECT = "eNightFavProjectW";

const isSchedule = value => Boolean(value) && typeof value === "object" && Number.isFinite(Number(value.updates)) && Number(value.updates) >= 2;
const usable = (array, length) => Array.isArray(array) && array.length === length && length >= 2;
/* A list a count can be written into: at least a start and an end. */
const fillable = array => Array.isArray(array) && array.length >= 2;
/* Does a list go with a schedule? The game makes them the same length; a night put together by another mod
   may run a step or two over. (Lists left from an earlier night are of that night's lengths.) `marked`: the
   race is one another mod has itself put on tonight's night – then a list of any greater length goes with
   the schedule (a runoff counted at November's pace and shown on a schedule made afresh can be half as long
   again). */
const paced = (array, sched, marked) => fillable(array) && array.length >= Number(sched.updates) && (marked === true || array.length <= Number(sched.updates) + 2);
/* Has a schedule still got its night ahead of it? (One left from an earlier night stands at its end.) */
const unspent = sched => isSchedule(sched) && (Number(sched.indx) || 0) < Number(sched.updates) - 1;

/* A general-election race has one list of candidates; a primary has one per party plus the unaffiliated. */
const groupsOf = race => {
    if(!race || typeof race !== "object") return [];
    if(Array.isArray(race.cands)) return [{ key: "cands", cands: race.cands, primary: false }];
    const groups = [];
    ["dem", "rep", "allCands"].forEach(key => {
        const list = race[key] && race[key].cands;
        if(Array.isArray(list) && list.length) groups.push({ key, cands: list, primary: true });
    });
    return groups;
};
const countyGroup = (county, key) => (key === "cands" ? county.cands : county[key] && county[key].cands);

/* Which of the game's containers hold races that tonight's schedules can count – the kinds of race a night
   can be planned for, read off the data itself.

   The game makes a night's results and its reporting schedules together: every candidate's `updates` list is
   as long as the schedule that paces it. So a container whose races fit tonight's schedules is tonight's,
   and one left over from an earlier night is not (its races are in states with no schedule tonight, or their
   lists have another night's length). This does not depend on having seen the results being made, which is
   what it is for: a night that another mod puts on the screen from results it kept, or a save loaded with
   the night already generated. */
const countable = env => {
    const allSchedules = env.get("allStElectData");
    if(!Array.isArray(allSchedules)) return [];
    const byState = new Map();
    allSchedules.forEach(sched => { if(unspent(sched)) byState.set(String(sched.id || "").toUpperCase(), sched); });
    const stateSchedule = env.get("stateElectData");
    const citySchedule = env.get("cityElectData");
    /* The player's state's own schedule tonight. A state or city schedule that was never played (its night
       was skipped) still stands at its start a year later: it is tonight's only where it opens when the
       state does tonight – and not at all on a night the state does not vote. */
    const homeId = typeof env.playerStateId === "function" ? String(env.playerStateId() || "").toUpperCase() : "";
    const home = homeId ? byState.get(homeId) || null : undefined;
    const scheduleFor = (container, race) => {
        if(container.level === "county" || container.schedule === "all") return byState.get(String((race && race.state) || "").toUpperCase()) || null;
        const sched = container.schedule === "state" ? stateSchedule : citySchedule;
        if(!unspent(sched)) return null;
        if(home === null || (home && Number.isFinite(Number(sched.start)) && Number.isFinite(Number(home.start)) && Number(sched.start) !== Number(home.start))) return null;
        return sched;
    };
    return CONTAINERS.filter(container => {
        const data = env.get(container.global);
        /* (Blanks that hold a seat's place, and races shown already decided on a night that is not theirs,
           are not tonight's and say nothing either way.) */
        const races = data && Array.isArray(data.elections) ? data.elections.filter(race => race && typeof race === "object" && !baconator.isBlank(race) && !baconator.isSettled(race)) : [];
        if(!races.length) return false;
        let fit = 0;
        races.forEach(race => {
            const sched = scheduleFor(container, race);
            const marked = baconator.isTonights(race);
            if(sched && groupsOf(race).some(group => group.cands.some(cand => cand && paced(cand.updates, sched, marked)))) fit += 1;
        });
        return fit >= Math.max(1, Math.ceil(0.8 * races.length));
    }).map(container => container.type);
};

/* When each state's polls close in a general election, as the game has it (clock units: 100 an hour, 0 is
   6 PM Eastern). The game uses these in November of an even year only. On a primary night, and in an
   off-year election, it starts every state at 6 PM, and the mods that hold elections in other weeks start
   theirs at six or a little after; a state's primary, runoff or special election closes when its polls always
   close, so on such a night the count is planned from these.

   Such a night gets a clock of its own. It begins a few minutes before the first of tonight's states closes
   (there is nothing to watch before that: a Texas primary starts just before 8 PM Eastern, a California one
   just before 11), and it lasts until five hours after the last one has closed – as long as the game gives
   every state on a primary night. The game plays a night in the same real time whatever its length in clock
   units (twelve minutes at Normal speed), so a longer night costs the player nothing. */
const OWN_LEAD = 10;             // clock units before the first closing at which such a night begins
const OWN_COUNT = 500;           // … and how long after the last closing it runs
const OWN_SHORTEST = 500;
const OWN_LONGEST = 1200;
const CLOSING = {
    AK: 700, AL: 200, AR: 250, AZ: 300, CA: 500, CO: 300, CT: 200, DC: 200, DE: 200, FL: 200, GA: 100, HI: 600, IA: 400, ID: 400, IL: 200, IN: 0, KS: 200,
    KY: 100, LA: 300, MA: 200, MD: 200, ME: 200, MI: 200, MN: 300, MO: 200, MS: 200, MT: 400, NC: 150, ND: 300, NE: 200, NH: 200, NJ: 200, NM: 300, NV: 400,
    NY: 300, OH: 150, OK: 200, OR: 500, PA: 200, RI: 200, SC: 100, SD: 200, TN: 200, TX: 200, UT: 400, VA: 100, VT: 100, WA: 500, WI: 300, WV: 150, WY: 300
};

/* Which side of the aisle a candidate's voters behave like. */
const blocOf = cand => {
    const party = String((cand && cand.party) || "").charAt(0).toUpperCase();
    if(party === "D" || party === "R") return { bloc: party, lean: party };
    const caucus = String((cand && cand.caucus) || "").charAt(0).toUpperCase();
    return { bloc: "O", lean: caucus === "D" || caucus === "R" ? caucus : "" };
};

/* Write a planned curve into one of the game's lists. A list longer than the curve is held at the curve's
   last value from there on (so whatever index is read from it, it is a moment of the plan). */
const copyInto = (target, source) => {
    if(!fillable(target) || target.length < source.length) return false;
    for(let i = 0; i < source.length; i += 1) target[i] = source[i];
    for(let i = source.length; i < target.length; i += 1) target[i] = source[source.length - 1];
    return true;
};
/* How many steps a schedule can be planned in: one fewer than the shortest of the lists it paces (and, with
   none to go by, what the schedule itself says) – and never more than the schedule's own number of updates:
   a cursor is not moved past the step at which whoever reads the schedule takes the count for complete. */
const stepsFor = (lists, sched, fallback) => {
    let shortest = Infinity;
    lists.forEach(list => { if(fillable(list) && list.length < shortest) shortest = list.length; });
    if(Number.isFinite(shortest)) return isSchedule(sched) ? Math.min(shortest - 1, Math.max(1, Number(sched.updates))) : shortest - 1;
    return isSchedule(sched) ? Number(sched.updates) - 1 : fallback;
};

/* How strongly a county's party registration carries over into its vote in this game (the slope of county
   margins against registration leans, measured on recorded elections: 0.66 to 0.73 for President and Senate,
   about 0.6 for governors). Used where no earlier election is on file to measure the counties against. */
const MAKEUP_SLOPE = { president: 0.69, usSenate: 0.68, governor: 0.6 };

/* The share of the whole night's vote that is counted at each moment, as the plan has it: { times, counted }. */
const progressOf = night => {
    const events = [];
    let all = 0;
    night.states.forEach(state => state.counties.forEach(county => {
        const plan = county.plan;
        const last = Number.isInteger(plan.lastCount) ? Math.min(plan.lastCount, plan.times.length - 1) : plan.times.length - 1;
        all += county.ballots;
        for(let k = 1; k <= last; k += 1) {
            const part = county.ballots * (plan.mass[k] - plan.mass[k - 1]);
            if(part > 0) events.push([plan.times[k], part]);
        }
    }));
    events.sort((a, b) => a[0] - b[0]);
    const times = [];
    const counted = [];
    let sum = 0;
    events.forEach(event => { sum += event[1]; times.push(event[0]); counted.push(all > 0 ? sum / all : 0); });
    return { times, counted };
};
const progressAt = (progress, time) => {
    const times = progress.times;
    let low = -1;
    let high = times.length - 1;
    while(low < high) {
        const mid = (low + high + 1) >> 1;
        if(times[mid] <= time) low = mid;
        else high = mid - 1;
    }
    return low === -1 ? 0 : progress.counted[low];
};

/* The expected vote. How much of a race is "in" is a share of the vote the desks expect, and what they
   expect is an estimate made before the election – from past turnout, registration and the advance vote –
   and revised through the night as counties finish and show what turnout really was. (The AP's own example:
   an expected vote of 1.0 million, revised to 1.2 million, makes the share counted fall. Two calls that had
   to be taken back in 2024 and 2025, the AP's of a Montana legislative seat and Decision Desk HQ's of
   Seattle's mayor, were both misjudgements of how much was still out: 71,000 ballots thought to remain in
   Seattle when about 100,000 did.) Here every state gets a miss of its own for the
   night – this many per cent, as a standard error – which fades as its count goes on (TURNOUT_FADE: with
   half the vote in, about two fifths of the miss is left). A desk that expects more votes than there are
   thinks more is still out than is, and waits; one that expects fewer is readier than it should be. */
const TURNOUT_SIGMA = 0.055;
const TURNOUT_LIMIT = 0.14;
const TURNOUT_FADE = 1.3;
/* The share of a first estimate's miss that is still in the estimate with `counted` of the vote in. */
const turnoutLeft = counted => Math.pow(Math.max(0, 1 - Math.max(0, Math.min(1, Number(counted) || 0))), TURNOUT_FADE);

/* How much of an unpolled race's expectation error is the night's own, shared by every race (a standard
   error, as a share of the vote; the whole of it is estimate.js's priorSigma). */
const MISS_SHARED = 0.03;
/* How much less is known of a primary going in than of a general election (see settleRace). */
const PRIMARY_DOUBT = 2.4;
/* … and how much less its first returns say about the rest of the state. Between the parties a county that
   has not reported can be expected to do what it usually does, moved by how the others are running. Inside a
   party there is no "usually": a candidate's vote is where they come from and where they campaigned, and the
   counties still out can be another candidate's ground entirely. What a desk allows for one county, and for
   whole groups of them, departing from the ones already in (shares of the vote; a general election's are a
   third and a seventh of these). */
const PRIMARY_COUNTY = 0.1;
const PRIMARY_REGION = 0.1;

/* What a ranked-choice race's outcome may still be out by before its rankings are run, per unit of the vote
   that is to be passed on (a standard error of the two sides' margin). */
const TRANSFER_DOUBT = 0.3;

/* Once every state is planned: the estimate of a race, and every desk's calls of it.
     tuning  – { desk, estimate }: the general tuning from the settings
     pollsOf – race → the game's own polls of it (engine/polls.js), or nothing */
const settleRace = (night, race, tuning, known, pollsOf) => {
    const timeline = race.timeline;
    const order = timeline.final.map((votes, index) => index).sort((a, b) => timeline.final[b] - timeline.final[a]);
    const winner = Number.isInteger(race.winner) && race.winner >= 0 && race.winner < order.length ? race.winner : order[0];
    const runnerUp = order.find(index => index !== winner);
    race.read = null;
    race.prior = null;
    race.polls = null;
    if(runnerUp !== undefined && timeline.total > 0 && !race.rankedChoice && Array.isArray(race.places) && race.places.length) {
        const sides = race.cands.map(blocOf);
        const finalMargin = (timeline.final[winner] - timeline.final[runnerUp]) / timeline.total;
        const settings = Object.assign({}, estimate.DEFAULTS, tuning.estimate || {});
        /* What was expected of the race before a vote was counted. Where the game has polled it, that is the
           average of its polls, whatever they were worth. Where it has not (it polls the big races only), a
           desk still goes in with an idea of the race – the result, missed the way such expectations miss. */
        const polled = pollsOf ? averagePolls(pollsOf(race), race.cands[winner] && race.cands[winner].id, race.cands[runnerUp] && race.cands[runnerUp].id, tuning.polls) : null;
        const inParty = offices.isPrimaryStage(race.stage);
        /* What is known of a primary going in is worth far less than what is known of a general election:
           the polls of primaries miss by two to three times as much (eight to thirteen points on the margin
           between the first two, cycle after cycle), a fifth of the voters have not made up their minds, and
           there is no party line to fall back on. */
        let prior, sigma = settings.priorSigma * (inParty ? PRIMARY_DOUBT : 1);
        if(polled) {
            race.polls = { pair: [winner, runnerUp], margin: polled.margin, shares: polled.shares, undecided: polled.undecided, count: polled.count, sigma: polled.sigma * (inParty ? PRIMARY_DOUBT : 1), latest: polled.latest };
            prior = inParty ? finalMargin + race.polls.sigma * Math.max(-2.2, Math.min(2.2, new Rng("primary|" + night.seed + "|" + race.id).normal())) * 0.6 + 0.4 * (polled.margin - finalMargin) : polled.margin;
            sigma = race.polls.sigma;
        } else if(inParty) {
            /* (No party's night to share in: a primary's expectation misses on its own.) */
            prior = finalMargin + sigma * Math.max(-2.2, Math.min(2.2, new Rng("prior|" + night.seed + "|" + race.id).normal()));
        } else {
            /* Expectations miss together: in the 2026 midterms the polling averages had the Democrats too
               low by two points or more in 21 of 27 races for Senate and governor. Part of every unpolled
               race's miss is the night's own, in one party's favour everywhere; the rest is the race's.
               The night's own is no secret for long: where the polls close late, a desk has seen how the
               states before are running, and goes in with an expectation that allows for it. */
            const toward = estimate.directionOf(sides[winner], sides[runnerUp]);
            const shared = MISS_SHARED * Math.max(-2, Math.min(2, new Rng("miss|" + night.seed).normal()));
            const own = Math.sqrt(Math.max(0, sigma * sigma - MISS_SHARED * MISS_SHARED)) * Math.max(-2.2, Math.min(2.2, new Rng("prior|" + night.seed + "|" + race.id).normal()));
            const learned = typeof known === "function" ? Math.max(0, Math.min(1, Number(known(race.start)) || 0)) : 0;
            prior = finalMargin + toward * shared * (1 - learned) + own;
        }
        /* The better the expectation, the longer it has a say against the count (see priorWeight). */
        const options = Object.assign({}, settings, { priorSigma: sigma, priorWeight: settings.priorWeight * Math.pow(settings.priorSigma / Math.max(0.005, sigma), 2) },
            inParty ? { countySigma: Math.max(settings.countySigma, PRIMARY_COUNTY), regionSigma: Math.max(settings.regionSigma, PRIMARY_REGION) } : null);
        const bench = race.bench;
        const turn = bench ? (winner === bench.sides[0] && runnerUp === bench.sides[1] ? 1 : winner === bench.sides[1] && runnerUp === bench.sides[0] ? -1 : 0) : 0;
        race.places.forEach((place, index) => { place.expected = turn && bench.need[index] !== null ? turn * bench.need[index] + prior : null; });
        race.prior = prior;
        race.read = estimate.buildRead({ timeline, pair: [winner, runnerUp], direction: estimate.directionOf(sides[winner], sides[runnerUp]), places: race.places, lean: race.lean, known, prior, options });
        race.pair = [winner, runnerUp];
    }
    race.calls = {};
    race.views = {};
    /* A contest from which several go on is analysed as such (who advances); every other as a race to win. */
    const analyse = race.advance ? desk.analyseAdvance : race.ranked ? desk.analyseRanked : desk.analyseRace;
    night.desks.forEach(profile => {
        if(!deskList.covers(profile, race.type)) return;
        const view = deskList.perceive(profile, race, night.seed);
        const seen = { margin: view.margin, sigma: view.sigma, lag: view.lag, caution: view.caution, closeLag: view.closeLag };
        race.views[profile.id] = seen;
        race.calls[profile.id] = analyse(race, deskList.optionsFor(profile, tuning.desk, race.type), seen);
    });
    /* The game's own flag follows one desk; a race that desk does not cover is called by the plain rule. */
    race.analysis = race.calls[night.followId] || analyse(race, tuning.desk);
};

/* When a race's recount is made public: with the state's announcement if it has one, otherwise a moment after
   the canvass, or after the race's count is complete. Read off the clocks, so it is right again after every
   re-timing. */
const refreshPost = race => {
    const post = race.post;
    if(!post || !post.recount) return;
    const marks = post.marks;
    const done = post.timeline.times[Math.min(post.timeline.doneIndex, post.timeline.times.length - 1)];
    /* (after the canvass and after a county's own recount, whichever comes last: the figures given are then on the board) */
    const settled = marks ? Math.max(marks.canvass !== -1 ? marks.times[marks.canvass] : -Infinity, Number.isInteger(marks.county) && marks.county !== -1 ? marks.times[marks.county] : -Infinity) : -Infinity;
    post.recount.announcedAt = marks && marks.announce !== -1 ? marks.times[marks.announce]
        : Number.isFinite(settled) ? settled + 3 : done + 2;
};

class Night {
    constructor() {
        this.seed = 0;
        this.maxTime = 1200;
        this.states = new Map();          // state id -> { id, name, sched, start, laws, culture, shares, gap, hold, counties, grid, contests }
        this.races = [];                  // general-election races the desk follows
        this.racesByType = new Map();     // type -> races
        this.entities = [];               // schedule objects the mod drives: { sched, times }
        this.liveTypes = [];
        this.containers = [];
        this.masked = [];
        this.lastTime = -1;
        this.callsEnabled = true;
        this.houseData = null;
        this.planEnd = 0;                 // when the plan's last batch was first timed for
        this.finishAt = Infinity;         // when its last batch is timed for now (after any re-timing)
        this.pace = null;                 // clock units per tick the plan is currently fitted to
        this.guard = 0;                   // how long before the clock runs out the count is complete
        this.context = null;              // what the feed needs to know about the world outside the night
        this.aftermath = false;           // does any count of the night get corrected, canvassed or recounted?
        this.feed = [];
        this.desks = [];                  // the desks calling tonight's races (engine/desks.js)
        this.allDesks = [];               // … and every desk there is to choose from
        this.followId = null;             // the one whose calls the game's own flags follow
        this.progress = { times: [], counted: [] };
        this.ownHours = false;            // planned from the states' own closing times (a primary, a runoff, an off-year night)
        this.ownLength = false;           // … and running for as long as that takes, rather than as long as the game said
        this.clockBase = 0;               // how far after 6 PM Eastern the night's clock starts (clock units)
    }

    /* Every analysis of a race: one per desk that covers it, and the one the game follows. */
    analysesOf(race) {
        const list = Object.keys(race.calls || {}).map(id => race.calls[id]);
        if(race.analysis && !list.includes(race.analysis)) list.push(race.analysis);
        return list;
    }

    /* Move every schedule cursor to where the plan says it should be at `time`. */
    drive(time) {
        const moment = this.moment(time);
        for(let i = 0; i < this.entities.length; i += 1) {
            const entity = this.entities[i];
            const index = stepAt(entity.times, moment);
            entity.sched.indx = index;
            entity.sched.nextFreq = entity.times[Math.min(index + 1, entity.times.length - 1)];
        }
        // Some primary tabs only update candidate counters while that tab
        // is visible. Keep the public statewide counters on the same clock
        // when a different office or Big Board is on screen. Final votes,
        // primary winners and delegate allocations are never changed here.
        for(const type of ["president","usSenate","governor"]) {
            for(const race of this.racesByType.get(type) || []) {
                if(!race.party || !race.countySources || race.extra || race.outside || !race.members?.length) continue;
                const group = race.source?.[race.groupKey];
                if(!group || group.cands?.length !== race.members.length) continue;
                const reported = this.board(race,time).reported;
                if(!reported || reported.length !== race.members.length) continue;
                let sum = 0;
                for(let j = 0; j < reported.length; j++) {
                    const votes = Math.max(0, Math.round(reported[j]));
                    if(race.members[j].currentVotes !== votes) race.members[j].currentVotes = votes;
                    sum += votes;
                }
                if(group.totalCurrVotes !== sum) group.totalCurrVotes = sum;
            }
        }
        this.lastTime = time;
    }

    /* Has the clock run out (or been skipped to the end)? */
    isOver(time) {
        return time >= this.maxTime;
    }

    /* Is the count complete? It is once the plan's last batch has been reported – and in any case once the
       clock is within its last ticks: the plan is fitted to finish just before that (see retime), and should
       anything still be out it is in from here on. The night never ends, and the game's countdown never
       reaches zero, with votes missing. */
    isComplete(time) {
        return time >= this.maxTime || time > this.finishAt || (this.guard > 0 && time >= this.maxTime - this.guard - 1e-6);
    }

    /* The point of the plan that `time` stands for. */
    moment(time) {
        return this.isComplete(time) ? Infinity : time;
    }

    /* Fit what is left of the plan to the clock as it is running now.
         now  – the clock
         pace – how far the clock moves per tick at the speed in force
       Each state's remaining batches are played a little faster (or, if the player slows the night down
       again, slower) so that its last one lands just before the completion point. Nothing already reported
       moves, and nothing ever comes in before its state's polls close. Returns true if anything was re-timed. */
    retime(now, pace) {
        if(!Number.isFinite(pace) || !(pace > 0)) return false;
        this.pace = pace;
        this.guard = GUARD_TICKS * pace;
        const target = Math.min(this.planEnd, this.maxTime - this.guard - END_MARGIN);
        let moved = false;
        this.states.forEach(state => {
            /* (Where the last polls close an hour after the first, that hour is left on the plan's own clock:
               the second closing is a time on the wall like the first.) */
            const closed = state.hours && state.hours.split && state.hours.lastClose > state.start ? state.hours.lastClose : state.start;
            const anchor = Math.max(now, closed);
            if(Math.abs(state.tempo.gameAt(this.planEnd) - Math.max(target, anchor)) < 0.25) return;      // already fits
            if(!state.tempo.bend(anchor, this.planEnd, target)) return;                                     // nothing left to move
            for(let c = 0; c < state.clocks.length; c += 1) {
                const clock = state.clocks[c];
                for(let i = 0; i < clock.times.length; i += 1) {
                    const value = state.tempo.gameAt(clock.orig[i]);
                    clock.times[i] = value < clock.floor ? clock.floor : value;
                }
            }
            moved = true;
        });
        if(!moved) return false;
        this.finishAt = this.lastBatch();
        for(let i = 0; i < this.races.length; i += 1) {
            const race = this.races[i];
            refreshPost(race);
            this.analysesOf(race).forEach(analysis => desk.syncTimes(race, analysis));
        }
        /* The commentary is written from the plan, so it is written again – keeping what has already been said. */
        const said = this.feed.filter(entry => entry.t <= now);
        this.feed = said.concat(buildFeed(this, this.context).filter(entry => entry.t > now)).sort((a, b) => a.t - b.t || b.weight - a.weight);
        return true;
    }

    /* When the last batch of the whole night is timed for, as the plan stands. */
    lastBatch() {
        let latest = -Infinity;
        this.states.forEach(state => state.clocks.forEach(clock => {
            const last = clock.times[clock.times.length - 1];
            if(last > latest) latest = last;
        }));
        return Number.isFinite(latest) ? latest : Infinity;
    }

    /* Set the game's projected-winner flag for every race the desk has called by `time`.
       Returns the races newly called by this pass. */
    applyCalls(time) {
        const fresh = [];
        const over = this.isComplete(time);
        let houseChanged = false;
        for(let i = 0; i < this.races.length; i += 1) {
            const race = this.races[i];
            /* (With the desk's calls switched off the game calls its own races. A contest it has no flag for
               – a primary, a race bound for a runoff, another mod's office – has only the mod's.) */
            if(!this.callsEnabled && race.flagged !== false) continue;
            if(!race.analysis) continue;
            if(race.native.pW === true) {
                if(!race.called) { race.called = true; race.calledAt = race.calledAt === null ? Math.min(time, race.analysis.callTime) : race.calledAt; }
                continue;
            }
            /* (A contest without a flag in the game – a primary, a race bound for a runoff, an office another
               mod adds – is called on a flag of the mod's own, which is set here like any other.) */
            if(over || time > race.analysis.callTime) {
                race.native.pW = true;
                race.called = true;
                race.calledAt = over && time < race.analysis.callTime ? time : race.analysis.callTime;
                fresh.push(race);
                if(race.type === "usHouse") houseChanged = true;
            }
        }
        if(houseChanged) this.syncHouseCounters();
        return fresh;
    }

    /* The game keeps running seat totals for the U.S. House; recount them from the flags. */
    syncHouseCounters() {
        const data = this.houseData;
        if(!data || !Array.isArray(data.elections)) return;
        let dem = 0;
        let rep = 0;
        let ind = 0;
        let projectedDem = 0;
        let projectedRep = 0;
        data.elections.forEach(race => {
            if(race.pW !== true || !Array.isArray(race.cands) || !race.cands.length) return;
            const winner = race.cands.reduce((best, cand) => ((Number(cand.votes) || 0) > (Number(best.votes) || 0) ? cand : best), race.cands[0]);
            const side = blocOf(winner);
            if(side.bloc === "D") { dem += 1; projectedDem += 1; }
            else if(side.bloc === "R") { rep += 1; projectedRep += 1; }
            else {
                ind += 1;
                if(side.lean === "D") projectedDem += 1;
                else if(side.lean === "R") projectedRep += 1;
            }
        });
        const total = Number(data.totalSeats) || data.elections.length;
        if("democratSeats" in data) data.democratSeats = dem;
        if("republicanSeats" in data) data.republicanSeats = rep;
        if("independentSeats" in data) data.independentSeats = ind;
        if("undecidedSeats" in data) data.undecidedSeats = Math.max(0, total - dem - rep - ind);
        if("projectedDemocratSeats" in data) data.projectedDemocratSeats = projectedDem;
        if("projectedRepublicanSeats" in data) data.projectedRepublicanSeats = projectedRep;
    }

    /* While the game's own projection routine runs, make every race the desk has not called look already
       settled, so the routine leaves it alone. unmask() puts the flags back. */
    mask(type) {
        if(!this.callsEnabled) return;
        const races = type ? (this.racesByType.get(type) || []) : this.races;
        for(let i = 0; i < races.length; i += 1) {
            const race = races[i];
            if(race.flagged === false) continue;                 // nothing of the game's to hide
            if(race.native.pW === false) {
                race.native.pW = true;
                this.masked.push(race);
            }
        }
    }

    unmask() {
        for(let i = 0; i < this.masked.length; i += 1) this.masked[i].native.pW = false;
        this.masked.length = 0;
    }

    /* ---- questions the interface asks ---- */

    raceFor(type, stateId, district) {
        return this.racesOf(type, stateId, district)[0] || null;
    }

    /* Every contest of one office in a state (and district) tonight: a general election is one, a primary
       night has one per party. The general election comes first, then Democrats before Republicans. */
    racesOf(type, stateId, district) {
        const list = this.racesByType.get(type) || [];
        const wanted = String(stateId || "").toUpperCase();
        const rank = race => (offices.isPrimaryStage(race.stage) ? 1 : 0) * 10 + (race.party === "D" ? 0 : race.party === "R" ? 1 : 2);
        return list.filter(race => race.stateId === wanted && (district === undefined || district === null || Number(race.district) === Number(district)))
            .sort((a, b) => rank(a) - rank(b));
    }

    /* Another mod is showing its own copies of races this night follows (the statewide offices, in the
       governors' list while one of their tabs is open). Give each copy the count the night planned for it –
       once – and the followed desk's call, when it has made one. `list` is that mod's list of race objects;
       returns how many copies were newly given their curves (the caller may want the page drawn again). */
    dress(list, time) {
        if(!Array.isArray(list) || !list.length) return 0;
        if(!this.dressed) this.dressed = new WeakSet();
        let fresh = 0;
        const keyOf = cand => (cand && cand.id !== undefined && cand.id !== null ? "#" + cand.id : String((cand && cand.name) || ""));
        const mine = this.races.filter(race => race.extra && race.curves);
        const groupsIn = holder => (Array.isArray(holder.cands) ? [[null, holder.cands]] : ["dem", "rep", "allCands"].map(key => [key, holder[key] && holder[key].cands]).filter(pair => Array.isArray(pair[1]) && pair[1].length));
        list.forEach(copy => {
            if(!copy || typeof copy !== "object") return;
            const stateId = String(copy.state || "").toUpperCase();
            groupsIn(copy).forEach(([groupKey, cands]) => {
                const names = new Set(cands.map(keyOf));
                const race = mine.find(found => found.stateId === stateId && found.cands.length === cands.length && found.cands.every(cand => names.has(keyOf(cand))));
                if(!race) return;
                /* (by id, or – a county's candidates carry none – by name) */
                const columnOf = cand => {
                    const byId = cand && cand.id !== undefined && cand.id !== null ? race.cands.findIndex(found => found.id === cand.id) : -1;
                    return byId !== -1 ? byId : race.cands.findIndex(found => String(found.name || "") === String((cand && cand.name) || ""));
                };
                const holder = groupKey === null ? copy : copy[groupKey];
                if(!this.dressed.has(holder)) {
                    this.dressed.add(holder);
                    fresh += 1;
                    cands.forEach(cand => { const column = columnOf(cand); if(column !== -1 && Array.isArray(cand.updates)) copyInto(cand.updates, race.curves.state[column]); });
                    const countyIndex = new Map(race.curves.names.map((name, index) => [name, index]));
                    (Array.isArray(copy.counties) ? copy.counties : []).forEach(county => {
                        const index = county ? countyIndex.get(county.name) : undefined;
                        const local = county && (groupKey === null ? county.cands : county[groupKey] && county[groupKey].cands);
                        if(index === undefined || !Array.isArray(local)) return;
                        local.forEach(cand => { const column = columnOf(cand); if(column !== -1 && Array.isArray(cand.updates)) copyInto(cand.updates, race.curves.county[index][column]); });
                    });
                }
                /* The call: a general election's on the copy itself, as that mod marks one it has counted in full. */
                if(groupKey === null && race.called && !race.advance && holder.pW !== true) {
                    const winner = cands.find(cand => keyOf(cand) === keyOf(race.cands[race.analysis.winner]));
                    try { holder.pW = true; if(winner) winner.pW = true; } catch(error) { /* a flag that will not be set is that mod's business */ }
                }
            });
        });
        return fresh;
    }

    /* Votes on the board for a race at `time`. Once every county has finished counting the count is complete
       as far as anybody can know, whatever a canvass or a recount will add to it. */
    board(race, time) {
        const index = desk.indexAt(race.timeline, this.moment(time));
        const reported = desk.displayed(race, race.timeline.reported[index]);
        const countedVotes = reported.reduce((sum, value) => sum + value, 0);
        const done = index >= race.timeline.doneIndex;
        return { reported, countedVotes, total: race.timeline.total, done,
            counted: done ? 1 : race.timeline.total > 0 ? Math.min(1, countedVotes / race.timeline.total) : 0 };
    }

    /* "open" | "early" (too early to call) | "close" (too close to call) | "recount" | "tabulation" | "called". The game's
       flag is the authority on "called", so this stays right even when the desk's own calls are switched off. */
    status(race, time) {
        if(race.native.pW === true && !this.masked.includes(race)) return "called";
        const words = desk.describeStatus(race, race.analysis, this.moment(time), race.views ? race.views[this.followId] : null);
        return words === "called" ? (race.ranked ? "tabulation" : "early") : words;
    }

    /* Where one desk stands on a race at `time`: { status, cand, retracted } (see desk.standingAt), or null
       for a desk that does not call races of this kind. For the desk the game follows, the game's flag is the
       authority on "called", as above. */
    standing(race, deskId, time) {
        const analysis = race.calls ? race.calls[deskId] : null;
        if(!analysis) return null;
        const standing = desk.standingAt(race, analysis, this.moment(time), race.views[deskId]);
        if(deskId === this.followId && analysis === race.analysis) {
            if(race.native.pW === true && !this.masked.includes(race)) return { status: "called", cand: analysis.winner, retracted: Boolean(analysis.wrong) };
            if(standing.status === "called") standing.status = race.ranked ? "tabulation" : "early";
        }
        return standing;
    }

    /* The estimate of a race at `time`: { margin, sigma, shown, chance, counted } for its two leading
       candidates (`pair`: [first, second]; margin and chance are the first one's), or null for a race without
       one. `sigma` is the uncertainty the desks work with, `shown` the one to tell a reader (see
       estimate.shownSigma), and the chance goes with that. */
    estimateAt(race, time) {
        if(!race.read || !race.pair) return null;
        const index = desk.indexAt(race.timeline, this.moment(time));
        const margin = race.read.margin[index];
        const sigma = race.read.sigma[index];
        const board = race.timeline.reported[index];
        const countedVotes = board.reduce((sum, value) => sum + value, 0);
        const counted = race.timeline.total > 0 ? Math.min(1, countedVotes / race.timeline.total) : 0;
        const shown = estimate.shownSigma(sigma, counted, race.places.length === 1);
        return { pair: race.pair, margin, sigma, shown, chance: estimate.chanceOf(margin, shown), index, counted, done: index >= race.timeline.doneIndex };
    }

    /* The vote the desks expect a race to end with, as they have it at `time`, and what that leaves to count:
         { first (the estimate they went in with), total (the estimate now), revised (how far it has moved from
           the first, as a share), out (votes they think are still to come), low, high (the range they would
           give for that), done }
       The estimate starts off by the state's miss for the night and closes in on the truth as the count goes
       on; it is never below what is already counted. */
    expectedAt(race, time) {
        const board = this.board(race, time);
        const actual = race.timeline.total;
        const miss = Number(race.turnout) || 0;
        const left = board.done ? 0 : turnoutLeft(board.counted);
        const first = actual * (1 + miss);
        const total = board.done ? board.countedVotes : Math.max(board.countedVotes, actual * (1 + miss * left));
        const out = Math.max(0, total - board.countedVotes);
        /* What the desks would say they do not know about it: four fifths of the time the truth is inside. */
        const doubt = board.done ? 0 : 1.28 * TURNOUT_SIGMA * left * actual;
        return { first, total, revised: first > 0 ? total / first - 1 : 0, out, low: Math.max(0, out - doubt), high: out + doubt, done: board.done };
    }

    /* How far a race's ranked-choice tabulation has got at `time`: { shown (rounds that are out, the count of
       first choices being the first), rounds, next (when the next one comes, or null) } – or null for a race
       without one. */
    roundsAt(race, time) {
        const found = race.ranked;
        if(!found) return null;
        const moment = this.moment(time);
        let shown = 1;
        while(shown < found.rounds.length && moment > desk.roundTime(found, shown)) shown += 1;
        return { shown, rounds: found.rounds.length, next: shown < found.rounds.length ? desk.roundTime(found, shown) : null };
    }

    /* Where a whole body is heading at `time` (engine/outlook.js): the presidency by electoral votes, the
       Senate and the House by seats. Null on a night that does not fill the body (a primary), or when the
       seats that are not on the ballot are not known. Every race counts as the followed desk has it –
       called – or, while it is open, as its estimate has it; a race that is settled but not decided tonight
       (it goes to a runoff) counts for nobody. */
    outlookAt(type, time) {
        if(type !== "president" && type !== "usSenate" && type !== "usHouse") return null;
        const races = (this.racesByType.get(type) || []).filter(race => !offices.isPrimaryStage(race.stage));
        if(!races.length) return null;
        const base = type === "usSenate" ? (this.context && this.context.senateHoldovers) || null : { D: 0, R: 0 };
        if(!base) return null;
        /* What makes a majority is the chamber's, whatever is on the ballot or on file tonight: a Senate seat
           held by nobody's caucus, or filled in a special election, is still one of a hundred. And a night
           with a handful of House seats (a runoff) says nothing of the House. */
        const context = this.context || {};
        if(type === "usHouse" && races.length < (Number(context.houseMajority) || 218)) return null;
        const majority = type === "usSenate" ? Math.floor((Number(context.senateSeats) || 100) / 2) + 1 : type === "usHouse" ? Number(context.houseMajority) || 218 : undefined;
        const sideOf = cand => { const side = blocOf(cand); return side.bloc === "O" ? side.lean || "O" : side.bloc; };
        /* How much of the night's common swing is still unknown: all of it before a vote is counted, little
           once a third of the country's vote is in. */
        const shared = MISS_SHARED * (1 - estimate.moodKnown(progressAt(this.progress, this.moment(time))));
        const units = races.map(race => {
            const electors = type === "president" ? race.cands.map(cand => Math.max(0, Number(cand && cand.electoralVotes) || 0)) : null;
            const weight = electors ? electors.reduce((sum, votes) => sum + votes, 0) : 1;
            if(!(weight > 0)) return null;
            const analysis = race.analysis;
            /* Maine and Nebraska divide their electors: the game gives some to the candidate who loses the
               state. Whoever carries it gets the winner's part, and the other one the rest. */
            const lesser = electors && analysis.kind !== "advance" ? Math.max(0, weight - electors[analysis.winner]) : 0;
            let second = -1;
            if(lesser > 0) electors.forEach((votes, index) => { if(index !== analysis.winner && votes > 0 && (second === -1 || votes > electors[second])) second = index; });
            const lesserSide = second === -1 ? null : sideOf(race.cands[second]);
            if(this.status(race, time) === "called") return { weight, lesser, lesserSide, called: analysis.kind === "advance" ? "pending" : sideOf(race.cands[analysis.winner]) };
            /* (Nobody else is standing: the seat is sure, and is "called" when the desk calls it, like any other.) */
            if(analysis.runnerUp === -1) return { weight, lesser, a: sideOf(race.cands[analysis.winner]), b: "O", margin: 1, sigma: 1e-4, tilt: 0 };
            const found = this.estimateAt(race, time);
            if(found) {
                return { weight, lesser, a: sideOf(race.cands[found.pair[0]]), b: sideOf(race.cands[found.pair[1]]), margin: found.margin, sigma: found.done ? 1e-4 : Math.max(found.shown, 1e-4),
                    tilt: estimate.directionOf(blocOf(race.cands[found.pair[0]]), blocOf(race.cands[found.pair[1]])) };
            }
            /* A race without an estimate of its own (ranked-choice voting): the board by side – transfers stay
               mostly within one – and a count's usual doubt. Before a vote is in, the sides standing are level. */
            const board = this.board(race, time);
            const votes = new Map();
            race.cands.forEach((cand, index) => { const side = sideOf(cand); votes.set(side, (votes.get(side) || 0) + (board.reported[index] || 0)); });
            const rank = side => (side === "D" ? 0 : side === "R" ? 1 : 2);
            const sides = Array.from(votes.keys()).sort((a, b) => votes.get(b) - votes.get(a) || rank(a) - rank(b));
            if(sides.length < 2) return { weight, lesser, a: sides[0], b: "O", margin: 1, sigma: 1e-4, tilt: 0 };
            const margin = board.countedVotes > 0 ? (votes.get(sides[0]) - votes.get(sides[1])) / board.countedVotes : 0;
            /* (Until the rankings are run, what is to be passed on is in doubt too: about a quarter of it
               crosses from one side to the other.) */
            const tops = new Map();
            race.cands.forEach((cand, index) => { const side = sideOf(cand); tops.set(side, Math.max(tops.get(side) || 0, board.reported[index] || 0)); });
            const loose = race.ranked && board.countedVotes > 0 ? Math.max(0, 1 - ((tops.get(sides[0]) || 0) + (tops.get(sides[1]) || 0)) / board.countedVotes) : 0;
            return { weight, lesser, a: sides[0], b: sides[1], margin, sigma: Math.max(1e-4, desk.marginUncertainty(board.counted, 0, desk.DEFAULTS), TRANSFER_DOUBT * loose), tilt: 0 };
        }).filter(Boolean);
        return outlook(units, { base, shared, majority });
    }

    /* What the count says at `time` of whoever a race has been called for – or, while it is open, of whoever
       leads it: { index (the candidate), margin (their lead over the best of the others, as a share of the
       vote counted; below nought for a winner who is behind on the board), votes (that lead in votes),
       counted, called }. A ranked-choice race whose last round is out is given by that round. A race nobody
       else stands in has a margin of 1. Null before a vote is counted. */
    resultAt(race, time) {
        const called = this.status(race, time) === "called";
        const analysis = race.analysis;
        if(called && analysis.kind === "ranked" && race.ranked) {
            const last = race.ranked.rounds[race.ranked.rounds.length - 1];
            const other = analysis.runnerUp !== -1 ? last.votes[analysis.runnerUp] || 0 : 0;
            return { index: analysis.winner, margin: analysis.finalMargin, votes: analysis.runnerUp !== -1 ? (last.votes[analysis.winner] || 0) - other : last.votes[analysis.winner] || 0, counted: 1, called };
        }
        const board = this.board(race, time);
        if(called && analysis.runnerUp === -1) return { index: analysis.winner, margin: 1, votes: board.reported[analysis.winner] || 0, counted: board.counted, called };
        if(!(board.countedVotes > 0)) return null;
        let index = called ? analysis.winner : -1;
        if(index === -1) board.reported.forEach((votes, at) => { if(index === -1 || votes > board.reported[index]) index = at; });
        let other = -1;
        board.reported.forEach((votes, at) => { if(at !== index && (other === -1 || votes > board.reported[other])) other = at; });
        if(other === -1) return { index, margin: 1, votes: board.reported[index] || 0, counted: board.counted, called };
        const lead = (board.reported[index] || 0) - (board.reported[other] || 0);
        return { index, margin: lead / board.countedVotes, votes: lead, counted: board.counted, called };
    }

    // Entries added after planning can still follow the local clocks.
    // A provider's published running count takes precedence.
    externalCount(race, type, cands, time) {
        const state = String(race.state || "").toUpperCase();
        const complete = this.isComplete(time);
        const live = cands.some(c => Number(c.currentVotes) > 0);
        let clock = null;
        if(!baconator.runoffBound(race) && (complete || !live)) {
            const progress = this.stateProgress(state,time);
            clock = { counted: progress?.fraction ?? 0, rows: complete ? [] : this.scheduledRows(null,time,state) };
        }
        return specialResults.read(this.readGame || (() => null),race,type,"cands",null,cands,complete,{},clock);
    }

    /* The races of a chamber tonight that no desk here follows: a Senate special, which another mod sets up
       once the night is planned and counts itself. Each as the game's own list has it now, in the shape of a
       race as far as a table needs one:
         { outside: true, id, type, stateId, stateName, district, source, cands, stage: "general",
           bound (it goes to a runoff: nobody's tonight), ballots, countedVotes,
           analysis: { kind: "outside", winner, runnerUp } – or, bound, { kind: "advance", advancing, runoff },
           result: { index, margin, votes, counted, called (the game shows its winner) } – as resultAt gives
                   it; null before a vote is in }
       No desk calls them and no forecast has them: they are in the sums that need every seat (the tally of
       the national picture, the tipping point) and in the lists of the closest races. */
    outsideOf(type, time = this.visibleTime?.() ?? this.lastTime) {
        if(type !== "usSenate" && type !== "usHouse") return [];
        const container = (this.containers || []).find(item => item.type === type);
        if(!container || !Array.isArray(container.elections)) return [];
        const followed = new Set((this.racesByType.get(type) || []).map(race => race.source));
        /* (The other mod's own list has a special at every moment; the game's is without it while the game
           adds up the seats.) */
        const listed = container.elections.slice();
        const theirs = type === "usSenate" ? baconator.senateRaces() : null;
        if(theirs) theirs.forEach(race => { if(!listed.includes(race)) listed.push(race); });
        const number = value => Math.max(0, Number(value) || 0);
        const out = [];
        const ids = new Map();
        listed.forEach(race => {
            if(!race || typeof race !== "object" || !Array.isArray(race.cands) || race.bmRecord || followed.has(race) || (container.settled && container.settled.has(race)) || baconator.isBlank(race)) return;
            const cands = race.cands.filter(cand => cand && typeof cand === "object");
            const stateId = String(race.state || "").toUpperCase();
            if(!cands.length || !/^[A-Z]{2}$/.test(stateId)) return;
            const final = cands.map(cand => number(cand.votes));
            const live = this.externalCount(race, type, cands, time);
            const now = live?.reported || cands.map(cand => number(cand.currentVotes));
            const total = live?.ballots ?? final.reduce((sum, value) => sum + value, 0);
            const counted = now.reduce((sum, value) => sum + value, 0);
            const top = (list, skip) => { let best = -1; list.forEach((value, at) => { if(at !== skip && (best === -1 || value > list[best])) best = at; }); return best; };
            const share = total > 0 ? Math.min(1, counted / total) : counted > 0 ? 1 : 0;
            /* (A race that goes to a runoff is never shown as won: it is over when its count is in.) */
            const bound = baconator.runoffBound(race);
            const called = race.pW === true || live?.done || (bound && share >= 0.9995);
            /* (The winner is whoever the final count has ahead; while it is open, whoever leads the board.) */
            const winner = top(final, -1);
            const runnerUp = top(final, winner);
            const index = called || !(counted > 0) ? winner : top(now, -1);
            const other = top(now, index);
            let result = null;
            if(counted > 0) {
                const lead = now[index] - (other === -1 ? 0 : now[other]);
                result = { index, margin: other === -1 ? 1 : lead / counted, votes: lead, counted: share, called };
            }
            const district = type === "usHouse" && Number.isFinite(Number(race.district)) ? Number(race.district) : null;
            const key = type + ":" + stateId + (district !== null ? "-" + district : "") + ":outside";
            const ordinal = (ids.get(key) || 0) + 1;
            ids.set(key, ordinal);
            out.push({ outside: true, id: ordinal === 1 ? key : key + "-" + ordinal, type, label: container.label,
                stateId, stateName: this.states.get(stateId)?.name || stateId, district, reported: now, publicRows: live?.rows,
                source: race, cands, stage: "general", party: null, bound, ballots: total, countedVotes: counted,
                analysis: bound && runnerUp !== -1 ? { kind: "advance", winner, runnerUp, advancing: [winner, runnerUp], runoff: true } : { kind: "outside", winner, runnerUp }, result });
        });
        return out;
    }

    /* The tipping point of a body once every one of its races is called (engine/outlook.js): the state that
       gave the President-elect a majority of the electors, the seat that made a chamber's majority –
         { side, race, margin (the winner's lead there, on the board at `time`), reached, needs, total }
       Null on a night that does not fill the body, while a race is open or a count is not yet as good as in
       (the order of the margins is not settled before that), and when no side gets to what it needs on
       tonight's races (a Senate hanging on a runoff; a majority that was not on the ballot). A
       Senate of an even number of seats is won with half of them by the side the Vice President breaks ties
       for: the one elected tonight where the presidency is on the ballot, otherwise the one in office. A
       seat somebody else counts tonight (outsideOf) is one of the chamber's all the same: it counts once the
       game shows its winner, and until then there is no tipping point to name. */
    tippingAt(type, time) {
        if(type !== "president" && type !== "usSenate" && type !== "usHouse") return null;
        const races = (this.racesByType.get(type) || []).filter(race => !offices.isPrimaryStage(race.stage));
        if(!races.length) return null;
        const context = this.context || {};
        const base = type === "usSenate" ? context.senateHoldovers || null : { D: 0, R: 0 };
        if(!base) return null;
        if(type === "usHouse" && races.length < (Number(context.houseMajority) || 218)) return null;
        if(races.some(race => this.status(race, time) !== "called")) return null;
        const sideOf = cand => { const side = blocOf(cand); return side.bloc === "O" ? side.lean || "O" : side.bloc; };
        const units = races.map(race => {
            const analysis = race.analysis;
            if(analysis.kind === "advance") return null;                 // decided another day
            const electors = type === "president" ? race.cands.map(cand => Math.max(0, Number(cand && cand.electoralVotes) || 0)) : null;
            const weight = electors ? electors.reduce((sum, votes) => sum + votes, 0) : 1;
            if(!(weight > 0)) return null;
            const lesser = electors ? Math.max(0, weight - electors[analysis.winner]) : 0;
            let second = -1;
            if(lesser > 0) electors.forEach((votes, index) => { if(index !== analysis.winner && votes > 0 && (second === -1 || votes > electors[second])) second = index; });
            const found = this.resultAt(race, time);
            return { race, weight, lesser, lesserSide: second === -1 ? null : sideOf(race.cands[second]), side: sideOf(race.cands[analysis.winner]), margin: found ? found.margin : 0,
                settled: analysis.runnerUp === -1 || Boolean(found && found.counted >= SETTLED) };
        }).filter(Boolean);
        this.outsideOf(type).forEach(race => {
            if(race.bound) return;                                       // decided another day
            const found = race.result;
            units.push({ race, weight: 1, lesser: 0, lesserSide: null, side: sideOf(race.cands[race.analysis.winner]), margin: found ? found.margin : 0,
                settled: Boolean(found && found.called && (race.analysis.runnerUp === -1 || found.counted >= SETTLED)) });
        });
        if(units.some(unit => !unit.settled)) return null;
        const options = { base };
        if(type === "president") { if(Number(context.electoralMajority) > 0) options.majority = Number(context.electoralMajority); }
        else if(type === "usHouse") options.majority = Number(context.houseMajority) || 218;
        else {
            const seats = Number(context.senateSeats) || 100;
            options.majority = Math.floor(seats / 2) + 1;
            let breaker = context.vicePresidentSide || null;
            const college = (this.racesByType.get("president") || []).filter(race => !offices.isPrimaryStage(race.stage));
            if(college.length) { const elect = this.tippingAt("president", time); breaker = elect ? elect.side : null; }
            if(seats % 2 === 0 && (breaker === "D" || breaker === "R")) options.needs = { D: options.majority, R: options.majority, [breaker]: seats / 2 };
        }
        const found = tippingPoint(units, options);
        return found ? { side: found.side, race: found.unit.race, margin: found.unit.margin, reached: found.reached, needs: found.needs, total: found.total } : null;
    }

    /* Where a race's recount stands at `time`, for the interface: null if the race has none (or it was waived
       or is not yet public), otherwise
         { recount, stage (index of the stage under way, or the number of stages once all are done), stages,
           done, total (counties – or, for a district, reports – in so far in the stage under way), finished } */
    recountProgress(race, time) {
        const post = race.post;
        if(!post || !post.recount || post.recount.waived) return null;
        const moment = this.moment(time);
        if(!(moment > post.recount.announcedAt)) return null;
        const scope = post.recount.counties;
        const stages = post.phases.filter(entry => typeof entry.phase === "number")
            .map(entry => entry.items.filter(item => item.county === -1 || !scope || scope.includes(item.county)));
        let stage = 0;
        let done = 0;
        let total = 0;
        for(; stage < stages.length; stage += 1) {
            total = stages[stage].length;
            done = stages[stage].filter(item => moment > item.times[item.step]).length;
            if(done < total) break;
        }
        const finished = stage >= stages.length;
        const methods = post.recount.stages;
        return { recount: post.recount, stage: Math.min(stage, Math.max(0, stages.length - 1)), stages: stages.length, done, total, finished,
            method: methods.length ? methods[Math.min(stage, methods.length - 1)].method : post.recount.method };
    }

    /* The count of a race as it stood after each phase that has happened by `time`: the election-night count,
       then the canvass, a county's own recount, and each stage of a recount – [{ phase, votes, at }], or null
       while the race is still counting (or has nothing after its count). */
    milestonesAt(race, time) {
        const post = race.post;
        if(!post || !post.milestones) return null;
        const moment = this.moment(time);
        const timeline = race.timeline;
        const doneAt = timeline.times[Math.min(timeline.doneIndex, timeline.times.length - 1)];
        if(!(moment > doneAt)) return null;
        const out = [{ phase: "count", votes: post.milestones[0].votes, at: doneAt }];
        for(let k = 1; k < post.milestones.length; k += 1) {
            const entry = post.phases.find(item => item.phase === post.milestones[k].phase);
            const at = entry && entry.items.length ? Math.max(...entry.items.map(item => item.times[item.step])) : null;
            if(at === null || !(moment > at)) break;
            out.push({ phase: post.milestones[k].phase, votes: post.milestones[k].votes, at });
        }
        return out;
    }

    /* Statewide progress by ballot type at `time`: fraction of each type counted, and each type's share. */
    stateProgress(stateId, time) {
        const state = this.states.get(String(stateId || "").toUpperCase());
        if(!state) return null;
        const counted = [0, 0, 0, 0];
        const weight = [0, 0, 0, 0];
        let ballots = 0;
        let ballotsIn = 0;
        let countiesStarted = 0;
        let countiesDone = 0;
        const moment = this.moment(time);
        state.counties.forEach(county => {
            const step = stepAt(county.plan.times, moment);
            if(step > 0) countiesStarted += 1;
            if(county.plan.mass[step] >= 0.9995) countiesDone += 1;
            ballots += county.ballots;
            ballotsIn += county.ballots * county.plan.mass[step];
            for(let m = 0; m < 4; m += 1) {
                const size = county.ballots * county.shares[m];
                weight[m] += size;
                counted[m] += size * county.plan.release[step][m];
            }
        });
        return {
            shares: weight.map(value => (ballots > 0 ? value / ballots : 0)),
            counted: counted.map((value, m) => (weight[m] > 0 ? value / weight[m] : 0)),
            ballots, ballotsIn,
            fraction: ballots > 0 ? ballotsIn / ballots : 0,
            counties: state.counties.length, countiesStarted, countiesDone
        };
    }

    /* Per-county picture at `time`: of one county-level race, or (race = null) of the state's count as a
       whole, where "votes" are the county's expected ballots. */
    countyRows(race, time, stateId) {
        if(race?.outside) return this.externalCount(race.source, race.type, race.cands, time)?.rows || [];
        const rows = this.scheduledRows(race, time, stateId);
        if(race?.special && rows.length) return specialResults.roundRows(rows, this.board(race,time).reported);
        if(!race?.party || !rows.length || race.district != null || !race.timeline) return rows;
        const board = this.board(race, time);
        const hours = this.states.get(race.stateId)?.hours;
        return countyResults.primaryRows(race, board.reported, rows, board.done, {
            review: !!this.visibleTime && time !== this.visibleTime(),
            closed: row => !hours || time >= (hours.split && hours.late?.includes(row.name) ? hours.lastClose : hours.opens)
        });
    }

    scheduledRows(race, time, stateId) {
        const state = this.states.get(race ? race.stateId : String(stateId || "").toUpperCase());
        if(!state || (race && !race.countySources)) return [];
        const moment = this.moment(time);
        return state.counties.map((county, index) => {
            const source = race ? race.countySources[index] : null;
            const step = stepAt(county.plan.times, moment);
            const votes = source ? source.votes.map((value, c) => value * source.curves[c][step]) : [];
            const inVotes = source ? votes.reduce((sum, value) => sum + value, 0) : (race ? 0 : county.ballots * county.plan.mass[step]);
            /* A county that has finished counting has nothing left as far as anybody knows: what its canvass
               or a recount will add is not "out", and is not shown as such. */
            const finished = Number.isInteger(county.plan.lastCount) && step >= county.plan.lastCount;
            const total = source ? (finished ? inVotes : source.votes.reduce((sum, value) => sum + value, 0)) : (race ? 0 : county.ballots);
            let nextTime = null;
            for(let k = step + 1; k < county.plan.times.length; k += 1) {
                if(county.plan.times[k] > time) { nextTime = county.plan.times[k]; break; }
            }
            /* What the county still has to report once its count is in: its canvass, or its part in a recount. */
            const later = (county.plan.post || []).find(entry => entry.step > step);
            const dirty = source && Number.isInteger(source.dirty) ? source.dirty : -1;
            return {
                name: county.name, index, step, votes, total, inVotes, outVotes: Math.max(0, total - inVotes),
                counted: total > 0 ? inVotes / total : county.plan.mass[step],
                release: county.plan.release[step], shares: county.shares, nextTime,
                done: county.plan.mass[step] >= 0.9995,
                later: later ? later.phase : null,
                suspect: dirty >= 1 && step === dirty, corrected: dirty >= 1 && step > dirty
            };
        });
    }
}

/* Read the game's data for a new night, plan it, and write the plan back.
     env     – game access (game/env.js or a test double)
     options – { seed, config, liveTypes, time, context }
               liveTypes: container types generated for this night
               time:      where the night's clock stands (0 when the screen is just opening; the game's own
                          clock is only read if this is left out)
   Returns a Night, or null if there is nothing to plan. */
const buildNight = (env, options) => {
    const allSchedules = env.get("allStElectData");
    if(!Array.isArray(allSchedules) || !allSchedules.some(isSchedule)) return null;
    const config = options.config || {};
    const buildStarted = Date.now();
    const timing = { plan: 0, settle: 0, feed: 0, all: 0 };          // milliseconds: the states' plans, the desks' calls, the commentary
    const night = new Night();
    night.readGame = env.get;
    night.visibleTime = () => Number(env.get("electNightTime")) || 0;
    night.seed = options.seed >>> 0;
    night.maxTime = Number(env.get("electNightMaxTime")) || 1200;
    night.liveTypes = options.liveTypes.slice();
    night.callsEnabled = config.realisticCalls !== false;
    /* The desks at work tonight; with the others switched off, the one the game follows on its own. */
    night.allDesks = deskList.resolveDesks(config);
    night.followId = (night.allDesks.find(profile => profile.id === String(config.followDesk || "").toLowerCase()) || night.allDesks[0]).id;
    night.desks = config.otherDesks === false ? night.allDesks.filter(profile => profile.id === night.followId) : night.allDesks;
    const baselineFor = typeof options.baseline === "function" ? options.baseline : () => null;
    const pollsFor = typeof options.polls === "function" ? options.polls : null;
    const rng = new Rng(night.seed);
    const nation = env.nation() || {};
    const statsById = new Map((env.states() || []).map(stats => [String(stats.id).toUpperCase(), stats]));
    const playerState = String(env.playerStateId() || "").toUpperCase();
    const playerCounty = env.playerCountyName();
    const stateSchedule = env.get("stateElectData");
    const citySchedule = env.get("cityElectData");
    /* Races another mod adds to the night (see the top of the file): [{ type, label, stateId, stage, party, race }]. */
    const usableExtra = item => item && item.race && Array.isArray(item.race.cands);
    const extraKey = item => String(item.type) + "|" + String(item.key || (String(item.stateId || "").toUpperCase() + "|" + item.stage + "|" + (item.party || "")));
    let extras = Array.isArray(options.extras) ? options.extras.filter(usableExtra) : [];
    const containers = CONTAINERS
        .filter(container => night.liveTypes.includes(container.type))
        .map(container => Object.assign({ data: env.get(container.global) }, container))
        .filter(container => container.data && Array.isArray(container.data.elections) && container.data.elections.length)
        .map(container => Object.assign(container, { elections: container.data.elections,          // their identity tells these results from later ones
            /* (the races shown already decided as the night opens: another night's) */
            settled: new Set(container.data.elections.filter(race => baconator.isSettled(race))) }));
    night.containers = containers;

    /* A night the game starts at 6 PM everywhere (a primary, an off-year election), or one another mod has put
       together from results it kept (a primary in its own week, a runoff): each state is given its own
       closing time, and the night a clock to match (see CLOSING). The states that count for it are the ones
       with something to count tonight. */
    const upperId = value => String(value || "").toUpperCase();
    const countyNamesOf = id => { const stats = statsById.get(id); return stats && Array.isArray(stats.counties) ? stats.counties.map(county => (county ? county.name : "")) : []; };
    const flatStart = config.primaryHours !== false
        && (baconator.coverageWeek() !== null || allSchedules.filter(isSchedule).every(sched => !(Number(sched.start) > 0)));
    let clockBase = 0;
    if(flatStart) {
        const active = new Set();
        containers.forEach(container => container.data.elections.forEach(race => {
            if(!race || typeof race !== "object" || baconator.isBlank(race) || baconator.isSettled(race)) return;
            if(container.level === "county" || container.schedule === "all") active.add(upperId(race.state));
            else if(playerState) active.add(playerState);
        }));
        extras.forEach(item => active.add(upperId(item.stateId)));
        /* (A state in two time zones begins with its first closing – Kentucky at 6, not at 7 – or, where
           nothing is released before the last polls close, with that: pollhours.js.) */
        const spans = allSchedules.filter(isSchedule).map(sched => upperId(sched.id)).filter(id => active.has(id) && Number.isFinite(CLOSING[id]))
            .map(id => ({ closing: CLOSING[id], opens: pollHours(id, countyNamesOf(id), CLOSING[id], config.pollHours, 0).opens }));
        if(spans.length) {
            clockBase = Math.max(0, Math.min(...spans.map(span => span.opens)) - OWN_LEAD);
            night.maxTime = Math.max(OWN_SHORTEST, Math.min(OWN_LONGEST, Math.ceil((Math.max(...spans.map(span => Math.max(span.closing, span.opens))) - clockBase + OWN_COUNT) / 10) * 10));
            night.ownLength = true;
        }
    }
    night.clockBase = clockBase;
    const startOf = sched => {
        const own = Number(sched && sched.start) || 0;
        const usual = CLOSING[upperId(sched && sched.id)];
        return flatStart && Number.isFinite(usual) ? Math.max(0, usual - clockBase) : own;
    };
    night.ownHours = flatStart;
    const house = containers.find(container => container.type === "usHouse");
    night.houseData = house ? house.data : null;

    const planOne = sched => {
        if(!isSchedule(sched) || !Array.isArray(sched.counties)) return;
        const id = String(sched.id || "").toUpperCase();
        const stats = statsById.get(id) || {};
        const popByName = new Map((stats.counties || []).map(county => [county.name, Number(county.pop) || 0]));
        let counties = sched.counties.filter(isSchedule).map(countySched => ({
            name: countySched.name, pop: popByName.get(countySched.name) || 0, steps: countySched.updates - 1, sched: countySched, lists: []
        }));
        /* The game only gives a state's counties schedules when something is counted county by county there
           (president, U.S. Senate, governor). A state can still be counting without that – the player's own
           legislature or city in an off-year – and its count is planned all the same, over its counties as
           the game knows them; there is simply no county schedule to drive. */
        const unscheduled = !counties.length;
        if(unscheduled) {
            counties = (Array.isArray(stats.counties) ? stats.counties : []).filter(county => county && typeof county.name === "string" && county.name)
                .map(county => ({ name: county.name, pop: Number(county.pop) || 0, steps: UNSCHEDULED_STEPS, sched: null }));
        }
        if(!counties.length) return;
        const isPlayerState = id === playerState;

        /* The state's closing time as the game has it, and what that means where the polls close in two steps
           (pollhours.js): the count is planned from the moment the state's first results can appear – its
           first closing, or its last where nothing is released before that. */
        const gameClosing = startOf(sched);
        const hours = pollHours(id, counties.map(county => county.name), gameClosing, config.pollHours, clockBase);
        const closing = hours.opens;
        /* The game has the state closing later than its first counties report (Kentucky: 7 PM for a state
           most of which closes at 6): its schedules are told, or the game would sit on those reports. */
        const moved = closing < gameClosing - 1e-9;
        const ownStart = flatStart || moved;
        const grids = [{ key: "all", start: closing, steps: sched.updates - 1, counties: null, sched, lists: [] }];
        if(isPlayerState && isSchedule(stateSchedule)) grids.push({ key: "state", start: (ownStart ? 0 : Number(stateSchedule.start)) || closing, steps: stateSchedule.updates - 1, counties: null, sched: stateSchedule, lists: [] });
        if(isPlayerState && isSchedule(citySchedule)) grids.push({ key: "city", start: (ownStart ? 0 : Number(citySchedule.start)) || closing, steps: citySchedule.updates - 1, counties: playerCounty ? [playerCounty] : null, sched: citySchedule, lists: [] });
        const gridOf = key => grids.find(grid => grid.key === key) || null;

        /* A ranked-choice count that went beyond first choices: the counties' figures against the candidates'
           own (the last round). Null for any other contest. */
        const tabulationOf = (members, votes) => {
            const official = members.map(member => Math.max(0, Number(member.votes) || 0));
            if(members.length < 3 || !official.some(value => value > 0)) return null;
            const first = members.map((member, c) => votes.reduce((sum, row) => sum + row[c], 0));
            if(!official.some((value, c) => value === 0 && first[c] > 0)) return null;
            return ranked.tabulate(first, official, members.map(blocOf));
        };
        const countyContests = [];
        const areaContests = [];
        const countyTargets = [];        // parallel to countyContests: where the results go
        const areaTargets = [];          // parallel to areaContests

        containers.forEach(container => {
            if(container.level === "county") {
                if(unscheduled) return;
                /* (Not the races shown already decided on a night that is not theirs: the other November races on
                   the night of a runoff.) */
                const race = container.data.elections.find(entry => entry && String(entry.state || "").toUpperCase() === id && !baconator.isSettled(entry)
                    && (container.type !== "usSenate" || (!entry.bmRecord && !entry.bmPrepared && !entry.bmEventPrimary && groupsOf(entry).some(group =>
                        group.cands.some(c => c && paced(c.updates, sched, baconator.isTonights(entry)))))));
                if(!race || !Array.isArray(race.counties)) return;
                const raceCountyByName = new Map(race.counties.map(county => [county.name, county]));
                const marked = baconator.isTonights(race);
                groupsOf(race).forEach(group => {
                    const members = group.cands.filter(cand => cand && paced(cand.updates, sched, marked));
                    if(!members.length) return;
                    members.forEach(member => gridOf("all").lists.push(member.updates));
                    const entries = counties.map(county => {
                        const list = raceCountyByName.has(county.name) ? countyGroup(raceCountyByName.get(county.name), group.key) : null;
                        return members.map(member => {
                            if(!Array.isArray(list)) return null;
                            const position = group.cands.indexOf(member);
                            const entry = list[position] && list[position].name === member.name ? list[position] : list.find(item => item && item.name === member.name);
                            if(!entry || !fillable(entry.updates) || entry.updates.length < county.sched.updates) return null;
                            county.lists.push(entry.updates);
                            return entry;
                        });
                    });
                    const votes = entries.map(row => row.map(entry => (entry ? Math.max(0, Number(entry.votes) || 0) : 0)));
                    /* Where the counties do not add up to the official result (ranked-choice voting: the counties
                       hold first preferences) the count is reported as it is, with no aftermath. */
                    const fixed = members[0] !== group.cands[0] || members.some((member, c) => {
                        const official = Number(member.votes);
                        return !Number.isInteger(official) || official !== votes.reduce((sum, row) => sum + row[c], 0);
                    });
                    /* … and where somebody was eliminated on the way to it, the rounds are worked out (engine/ranked.js). */
                    const tab = fixed ? tabulationOf(members, votes) : null;
                    countyContests.push({ id: container.type + "|" + group.key, type: container.type, primary: group.primary, fixed, rounds: tab ? tab.rounds.length - 1 : 0, cands: members.map(blocOf), votes });
                    countyTargets.push({ container, race, group, members, entries, tab });
                });
            } else {
                if(container.schedule !== "all" && !isPlayerState) return;
                const grid = gridOf(container.schedule);
                if(!grid) return;
                const districts = Array.isArray(stats[container.districts]) ? stats[container.districts] : null;
                /* A district's number. Another mod's lists have been seen with a number twice in a state and
                   another missing (the election after a reapportionment): where the state's races otherwise
                   come one per district and in order, the place in the list says which district it is. */
                const ordinal = new Map();
                if(container.schedule === "all" && districts) {
                    const own = container.data.elections.filter(item => item && typeof item === "object" && String(item.state || "").toUpperCase() === id && !baconator.isBlank(item));
                    const times = new Map();
                    own.forEach(item => times.set(Number(item.district), (times.get(Number(item.district)) || 0) + 1));
                    if(own.length === districts.length && own.some(item => times.get(Number(item.district)) > 1)
                        && own.every((item, at) => Number(item.district) === at + 1 || times.get(Number(item.district)) > 1)) own.forEach((item, at) => ordinal.set(item, at + 1));
                }
                const numberOf = race => (ordinal.has(race) ? ordinal.get(race) : race.district);
                container.data.elections.forEach((race, raceIndex) => {
                    if(!race || baconator.isBlank(race) || baconator.isSettled(race)) return;
                    if(container.schedule === "all" && String(race.state || "").toUpperCase() !== id) return;
                    let covered = null;
                    if(container.schedule === "city") covered = playerCounty ? [playerCounty] : null;
                    else if(districts) {
                        const district = container.schedule === "all"
                            ? districts.find(entry => Number(entry.district) === Number(numberOf(race)))
                            : districts[raceIndex];
                        covered = district && Array.isArray(district.counties) ? district.counties : null;
                    }
                    const marked = baconator.isTonights(race);
                    groupsOf(race).forEach(group => {
                        const members = group.cands.filter(cand => cand && paced(cand.updates, grid.sched, marked));
                        if(!members.length) return;
                        members.forEach(member => grid.lists.push(member.updates));
                        areaContests.push({
                            id: container.type + "|" + (numberOf(race) !== undefined ? numberOf(race) : raceIndex) + "|" + group.key,
                            type: container.type,
                            primary: group.primary,
                            grid: container.schedule,
                            cands: members.map(blocOf),
                            votes: members.map(cand => Math.max(0, Number(cand.votes) || 0)),
                            counties: covered
                        });
                        areaTargets.push({ container, race, raceIndex, group, members, number: numberOf(race) });
                    });
                });
            }
        });

        /* Event-run Senate specials have county totals but often no update
           lists. Baconator takes them out of the regular count. Give each
           contest its own read on this state's clocks without writing to
           the game's flags, update arrays or candidate records. */
        const senate = containers.find(container => container.type === "usSenate");
        if(senate) {
            let number = 0;
            for(const race of senate.elections) {
                if(!race || race.bmRecord || upperId(race.state) !== id || baconator.isBlank(race) ||
                    baconator.isSettled(race) || baconator.runoffBound(race) ||
                    countyTargets.some(target => target.race === race)) continue;
                if(!Array.isArray(race.cands) && !race.bmEventPrimary) continue;
                const key = "special" + (++number === 1 ? "" : "-" + number);
                for(const group of groupsOf(race)) {
                    const { cands: members, primary } = group;
                    if(members.some(c => !c?.name || Number(c.currentVotes) > 0)) continue;
                    const votes = specialResults.countyMatrix(race, group.key, members, counties.map(c => c.name));
                    if(!votes?.some(row => row.some(n => n > 0))) continue;
                    const party = primary ? {dem:"D", rep:"R", allCands:"N"}[group.key] : null;
                    countyContests.push({ id: "usSenate|" + key + "|" + group.key, type: "usSenate", primary, fixed: true,
                        rounds: 0, cands: members.map(blocOf), votes });
                    countyTargets.push({ container: senate, race, group, members, entries: [], virtual: true,
                        extra: { stage: primary ? "primary" : "general", party, special: key }, tab: null });
                }
            }
        }

        /* The offices another mod adds: counted county by county like a governor's race, in lists of that
           mod's own. Nothing of the game's is filled for them (`virtual`); the curves are kept with the race. */
        // An off-year statewide office may be the only contest in its state.
        // In that case the local clocks above still cover the state's counties.
        extras.filter(item => String(item.stateId || "").toUpperCase() === id).forEach(item => {
            const members = item.race.cands.filter(cand => cand && typeof cand === "object" && String(cand.name || "").trim());
            if(!members.length) return;
            const byName = new Map((Array.isArray(item.race.counties) ? item.race.counties : []).map(county => [county && county.name, county]));
            const votes = counties.map(county => {
                const list = byName.has(county.name) && Array.isArray(byName.get(county.name).cands) ? byName.get(county.name).cands : [];
                return members.map(member => {
                    const entry = list.find(found => found && ((member.id !== undefined && member.id !== null && found.id === member.id) || found.name === member.name));
                    return entry ? Math.max(0, Number(entry.votes) || 0) : 0;
                });
            });
            if(!votes.some(row => row.some(value => value > 0))) return;
            const primary = offices.isPrimaryStage(item.stage);
            const tab = tabulationOf(members, votes);
            countyContests.push({ id: item.type + "|" + (item.party || "cands") + "|" + item.stage, type: item.type, primary, fixed: true, rounds: tab ? tab.rounds.length - 1 : 0, cands: members.map(blocOf), votes });
            countyTargets.push({ container: { type: item.type, label: item.label || offices.labelOf(item.type) }, race: item.race, group: { key: "cands", cands: item.race.cands, primary },
                members, entries: counties.map(() => members.map(() => null)), virtual: true, extra: item, tab });
        });

        if(unscheduled && !areaContests.length && !countyContests.length) return;                 // nothing of this state is being counted tonight

        /* How many reports each schedule is planned in: what its lists have room for (see the top of the file). */
        grids.forEach(grid => { grid.steps = stepsFor(grid.lists, grid.sched, grid.steps); });
        counties.forEach(county => { if(county.sched) county.steps = stepsFor(county.lists, county.sched, county.steps); });

        const planStarted = Date.now();
        const plan = planState({ id, start: closing, hours, laws: stats, counties, grids, countyContests, areaContests },
            { rng, maxTime: night.maxTime, nation, config, clockBase });
        timing.plan += Date.now() - planStarted;

        /* ---- write the plan into the game's arrays ---- */
        countyTargets.forEach((target, contestIndex) => {
            const result = plan.countyContests[contestIndex];
            if(target.virtual) return;
            target.members.forEach((member, c) => copyInto(member.updates, result.state[c]));
            target.entries.forEach((row, countyIndex) => row.forEach((entry, c) => { if(entry) copyInto(entry.updates, result.county[countyIndex][c]); }));
        });
        areaTargets.forEach((target, contestIndex) => {
            const result = plan.areaContests[contestIndex];
            target.members.forEach((member, c) => copyInto(member.updates, result.curves[c]));
        });

        /* ---- schedule objects the mod will drive ---- */
        const registerEntity = (schedule, times, late) => {
            if(!isSchedule(schedule) || !Array.isArray(times) || times.length < 2) return;
            const span = times[times.length - 1] - times[1];
            schedule.freq = Math.max(1, span / Math.max(1, times.length - 2)) || 1;     // a sane pace should the base game ever take over
            schedule.indx = 0;
            schedule.nextFreq = times[1];
            /* (On a night given its own closing times – and in a state whose first counties report before the
               time the game has for it – the schedules say so too: whoever reads them – the game, another
               mod – sees the polls close when they do. Where nothing is released before the last polls have
               closed, that is still the state's first closing.) */
            if(ownStart) schedule.start = Math.min(gameClosing, closing) + (moved ? Number(late) || 0 : 0);
            night.entities.push({ sched: schedule, times, state: id });
        };
        registerEntity(sched, plan.grids.all.times);
        counties.forEach((county, index) => registerEntity(county.sched, plan.counties[index].plan.times, hours.delay[index]));
        if(isPlayerState && plan.grids.state) registerEntity(stateSchedule, plan.grids.state.times);
        if(isPlayerState && plan.grids.city) registerEntity(citySchedule, plan.grids.city.times);

        /* Every list of times the state's plan is made of, each with its original, so that the plan can be
           re-timed (a grid shared by several contests is listed once). */
        const clocks = [];
        const listed = new Set();
        const addClock = times => {
            if(!Array.isArray(times) || !times.length || listed.has(times)) return;
            listed.add(times);
            clocks.push({ times, orig: times.slice(), floor: times[0] });
        };
        Object.keys(plan.grids).forEach(key => addClock(plan.grids[key].times));
        plan.counties.forEach(county => addClock(county.plan.times));
        plan.areaContests.forEach(contest => addClock(contest.times));
        /* The moments of the state's canvass and recounts, kept as a clock of their own so that they are
           re-timed with everything else: [poll close, canvass, recount announced, stage 1 from, to, …, end]. */
        const moments = plan.aftermath.moments;
        const marks = { times: [closing], canvass: -1, county: -1, announce: -1, stages: [], end: -1, rounds: null };
        const mark = value => { marks.times.push(value); return marks.times.length - 1; };
        if(moments) {
            if(moments.canvassAt !== null) marks.canvass = mark(moments.canvassAt);
            if(moments.countyAt !== null) marks.county = mark(moments.countyAt);
            if(moments.announceAt !== null) marks.announce = mark(moments.announceAt);
            moments.stages.forEach(window => marks.stages.push([mark(window.from), mark(window.to)]));
            marks.end = mark(moments.end);
        }
        /* (… and the rounds of a ranked-choice tabulation, per county contest) */
        if(plan.tabulation) marks.rounds = plan.tabulation.contests.map(times => (times ? times.map(mark) : null));
        if(moments || plan.tabulation) addClock(marks.times);

        const state = {
            id, name: stats.name || id, sched, start: closing,
            /* how far out the desks' expectation of the state's turnout is tonight (a share: +0.05 = they expect 5% too many) */
            turnout: Math.max(-TURNOUT_LIMIT, Math.min(TURNOUT_LIMIT, TURNOUT_SIGMA * new Rng("turnout|" + night.seed + "|" + id).normal())),
            tempo: new Tempo(closing), clocks,
            laws: plan.laws, culture: plan.culture, shares: plan.shares, gap: plan.gap, hold: plan.hold, hours: plan.hours,
            recountLaw: plan.aftermath.law, marks, aftermath: { post: plan.aftermath.post, canvass: plan.aftermath.canvass, countyRecount: plan.aftermath.countyRecount, stages: plan.aftermath.stages },
            counties: counties.map((county, index) => ({ name: county.name, pop: county.pop, ballots: plan.counties[index].ballots, shares: plan.counties[index].shares, plan: plan.counties[index].plan, gap: plan.counties[index].gap,
                fault: plan.counties[index].fault || null,
                trouble: plan.aftermath.counties[index] })),
            grid: plan.grids.all,
            contests: countyTargets.length + areaTargets.length          // how many contests the state reports tonight
        };
        night.states.set(id, state);

        /* ---- the races the desks follow ---- */
        const follow = (target, timelineSources, extra) => {
            const given = target.extra || null;                              // an office another mod added
            const round = given ? { stage: given.stage } : baconator.roundOf(target.race) || { stage: target.group.primary ? "primary" : "general" };
            const stage = offices.STAGES.includes(round.stage) ? round.stage : target.group.primary ? "primary" : "general";
            const primary = offices.isPrimaryStage(stage);
            if(!primary && !given && typeof target.race.pW !== "boolean") return null;
            /* A candidate with nobody against them is nominated without a count worth following. */
            if(primary && target.members.length < 2) return null;
            const party = !primary ? null : given ? given.party || "N" : target.group.key === "dem" ? "D" : target.group.key === "rep" ? "R" : "N";
            /* In the game's lists a primary candidate carries no party. A party's list says it; in a list of
               every party (a top-two primary, the unaffiliated) the same candidate's entry in a county does,
               where the race is counted by county – and where nothing says it, none is shown. */
            const partyIn = at => {
                const rows = Array.isArray(target.entries) ? target.entries : [];
                for(let k = 0; k < rows.length; k += 1) { const entry = rows[k] && rows[k][at]; if(entry && entry.party) return { party: entry.party, caucus: entry.caucus !== undefined ? entry.caucus : entry.party }; }
                return null;
            };
            const cands = !primary || given ? target.members : target.members.map((member, at) => {
                const found = party !== "N" ? { party, caucus: party } : member.party ? { party: member.party, caucus: member.caucus !== undefined ? member.caucus : member.party } : partyIn(at);
                return { name: member.name, id: member.id, incumbent: member.incumbent === true, party: found ? found.party : "", caucus: found ? found.caucus : "", noParty: !found || undefined, votes: member.votes, native: member };
            });
            /* Where part of the race's ground votes an hour longer than the rest, the count starts with the
               first closing and the race can be called from the last. */
            const closes = Number.isFinite(extra.closes) && extra.closes > state.start + 1e-6 ? extra.closes : null;
            const timeline = desk.buildTimeline(state.start, target.members.length, timelineSources, closes === null ? null : [closes]);
            addClock(timeline.times);
            const raceId = target.container.type + ":" + id + (extra.district !== null ? "-" + extra.district : "") + (party ? ":" + party : "") + (stage === "primaryRunoff" || stage === "generalRunoff" ? ":runoff" : "")
                + (given?.special ? ":" + given.special : "");
            const caution = rng.fork("desk|" + raceId).logNormal(0.1);
            /* The game's own flag for the race, where it has one that can be set. */
            const bound = !primary && !given && baconator.runoffBound(target.race);
            const flagged = !primary && !given && !bound;
            const race = {
                id: raceId, type: target.container.type, label: target.container.label, stateId: id, stateName: state.name,
                district: extra.district, native: flagged ? target.race : { pW: false }, flagged, source: target.race, cands,
                /* the game's own candidate objects (whose lists the plan filled), and which of the race's lists they are */
                members: target.members, groupKey: target.group.key,
                stage, party, extra: Boolean(given && !given.special), special: Boolean(given?.special),
                start: extra.start, timeline, caution, turnout: state.turnout,
                callFromIndex: closes === null ? null : Math.max(0, timeline.times.findIndex(time => time >= closes - 1e-9)),
                countySources: extra.countySources || null, areaSource: extra.areaSource || null,
                called: flagged && target.race.pW === true, calledAt: flagged && target.race.pW === true ? extra.start : null,
                rankedChoice: false, ranked: null, rankedLaw: false, analysis: null, post: extra.post || null, advance: null, outright: null,
                /* for the estimate (engine/estimate.js): the places the race is counted in, and how the
                   parties differ by kind of ballot here – as expected, and as it is tonight */
                places: extra.countySources || (extra.areaSource ? [extra.areaSource] : null),
                lean: { typical: plan.gap.expect.lean, actual: plan.gap.lean, lateSpread: plan.gap.expect.lateSpread * Math.max(1, plan.gap.year) },
                bench: extra.bench || null, read: null, polls: null, calls: {}, views: {},
                curves: extra.curves || null
            };
            if(race.post) { race.post.marks = marks; race.post.timeline = timeline; refreshPost(race); }
            /* How the contest ends, where it is not simply "one winner":
                 – a general election that nobody won outright, in a state that then holds a runoff;
                 – a primary from which two (or more) go on: to a runoff, or straight to November where the
                   primary is a top-two. The game and the mods mark everyone who goes on (`win`); where there
                   is no mark, the state's threshold says whether the leader made it.
               And a win that had to clear a threshold is only called once that is sure as well. */
            const order = timeline.final.map((votes, index) => index).sort((a, b) => timeline.final[b] - timeline.final[a]);
            const year = Number(options.year) || (typeof env.year === "function" ? env.year() : 0);
            const week = Number(options.week) || null;
            if(bound) {
                const rule = baconator.generalRunoffRule(id, year);
                race.advance = { slots: order.slice(0, 2), runoff: true, threshold: rule ? rule.threshold : 0.5, week: baconator.runoffWeekAfter(week, rule) };
            } else if(primary) {
                const rule = stage === "primary" && party !== "N" ? baconator.primaryRunoffRule(id, year) : null;
                const marked = target.members.map((member, index) => (member.win === true ? index : -1)).filter(index => index !== -1).sort((a, b) => timeline.final[b] - timeline.final[a]);
                const share = timeline.total > 0 ? timeline.final[order[0]] / timeline.total : 1;
                let slots = marked.length >= 2 ? marked : null;
                if(!slots && !marked.length && rule && order.length >= 2 && share < rule.threshold) slots = order.slice(0, 2);
                if(!slots && !marked.length && party === "N" && stage === "primary" && order.length > 2) slots = order.slice(0, 2);       // an all-party primary sends two on
                const scheduled = !race.special && stage === "primary" && mapCoverage.runoff(year,race.type,id,race.district,party,race.cands);
                if(scheduled) race.advance = scheduled;
                else if(slots) race.advance = { slots, runoff: Boolean(rule) && share < rule.threshold, threshold: rule ? rule.threshold : null, week: rule ? baconator.runoffWeekAfter(week, rule) : null };
                else if(rule && order.length >= 3) race.outright = { threshold: rule.threshold, week: baconator.runoffWeekAfter(week, rule) };
            } else if(!given && (target.container.type === "usSenate" || target.container.type === "governor") && order.length >= 3) {
                /* A general election won outright in a state that would otherwise have held a runoff: the
                   win is only called once it is sure that the winner clears the state's threshold too. */
                const rule = baconator.generalRunoffRule(id, year);
                if(rule) race.outright = { threshold: rule.threshold, week: baconator.runoffWeekAfter(week, rule) };
            }
            /* Ranked-choice states (the game's `rankChoiceVoteLaw`): the counties report first choices. With a
               majority of them the race is won, and the official result is the counties' sum. Without one
               the official result (the candidates' own totals) is the last round after transfers, with
               nothing for anybody eliminated: the race goes to a tabulation (engine/ranked.js) and is called
               off its last round. Any other contest whose counties do not add up to its official result is
               called for the official winner once its count is complete. */
            const official = target.members.map(cand => Math.max(0, Number(cand.votes) || 0));
            const officialTotal = official.reduce((sum, value) => sum + value, 0);
            const difference = official.reduce((sum, value, c) => sum + Math.abs(value - timeline.final[c]), 0);
            let winner = 0;
            for(let c = 1; c < official.length; c += 1) if(official[c] > official[winner]) winner = c;
            /* (Small transfers can turn a close race round without moving the totals much: the official
               winner is the winner whenever the counties' own leader is somebody else.) */
            /* (The game ranks choices in general elections only: its primaries are won by the most votes.) */
            const lawful = stats.rankChoiceVoteLaw === true && stage === "general" && Boolean(extra.countySources) && target.members.length >= 3;
            if(!race.advance && target.tab && Array.isArray(extra.rounds) && extra.rounds.length === target.tab.rounds.length - 1) {
                /* Nobody won on first choices: the race goes to a tabulation, and is called off its last round. */
                race.rankedChoice = true;
                race.winner = target.tab.winner;
                race.ranked = Object.assign({}, target.tab, { clock: marks.times, marks: extra.rounds });
                race.outright = null;
                race.rankedLaw = true;
            } else if(!race.advance && extra.countySources && officialTotal > 0 && (difference > 0.02 * officialTotal || winner !== order[0])) {
                race.rankedChoice = true;
                race.winner = winner;
                race.completeOnly = !(timeline.final[winner] > 0.5 * timeline.total);
            } else if(lawful && !race.advance && !race.outright && timeline.final[winner] > 0.5 * timeline.total) {
                /* Won on first choices: called once it is sure that the leader ends with a majority of them. */
                race.outright = { threshold: 0.5, ranked: true };
                race.rankedLaw = true;
            }
            night.races.push(race);
            if(!night.racesByType.has(race.type)) night.racesByType.set(race.type, []);
            night.racesByType.get(race.type).push(race);
            return race;
        };
        /* What a race goes through after its count, in the shape the desk, the feed and the interface use:
             recount     the recount, if any (aftermath.js)
             milestones  the count as it stood after each phase that touches the race: [{ phase, votes }]
             phases      which reports carry each phase: [{ phase: "canvass" | "county" | stage index,
                         items: [{ county (index, or -1 for a district's own report), times, step, votes, part }] }]
             transient   a slip in a district race's own reporting (a county's is kept with the county) */
        const postFor = (info, itemsOf) => {
            if(!info || !info.pending) return null;
            const phases = [];
            ["canvass", "county"].concat(info.pending.stages.map((unused, stage) => stage)).forEach(phase => {
                const items = itemsOf(phase);
                if(items.length) phases.push({ phase, items });
            });
            if(!info.recount && !phases.length && !info.transient) return null;
            return { recount: info.recount, milestones: info.milestones, certified: info.certified, unofficial: info.unofficial, phases, transient: info.transient || null };
        };
        const rowsOf = (pending, phase) => (phase === "canvass" ? pending.canvass : phase === "county" ? pending.county : pending.stages[phase]);
        const countyRaces = countyTargets.map((target, contestIndex) => {
            const result = plan.countyContests[contestIndex];
            const sources = counties.map((county, countyIndex) => ({
                times: plan.counties[countyIndex].plan.times,
                curves: result.county[countyIndex],
                votes: countyContests[contestIndex].votes[countyIndex],
                lastCount: plan.counties[countyIndex].plan.lastCount,
                dirty: result.dirty[countyIndex],
                release: plan.counties[countyIndex].plan.release,
                shares: plan.counties[countyIndex].shares,
                strength: result.expect[countyIndex],
                actual: result.actual[countyIndex]
            }));
            /* The county benchmarks of a race between the two parties: every county against an earlier
               election here – or, with none on file, against its party registration. */
            let bench = null;
            if(!target.group.primary && typeof target.race.pW === "boolean") {
                const sides = sidesOf(target.members.map(member => ({ side: blocOf(member).bloc, votes: Number(member.votes) || 0 })));
                if(sides) {
                    let yardstick = null;
                    try { yardstick = baselineFor(target.container.type, id); } catch(error) { yardstick = null; }
                    let rows = yardstick && yardstick.byName ? counties.map(county => yardstick.byName.get(county.name) || null) : null;
                    let label = yardstick ? yardstick.label : "";
                    let source = "election";
                    if(!rows || rows.filter(Boolean).length < counties.length * 0.5) {
                        const slope = MAKEUP_SLOPE[target.container.type] || 0.68;
                        const makeup = new Map((stats.counties || []).map(county => [county.name, county]));
                        rows = counties.map(county => {
                            const info = makeup.get(county.name);
                            const dem = Number(info && info.demPop), rep = Number(info && info.repPop);
                            if(!Number.isFinite(dem) || !Number.isFinite(rep)) return null;
                            const lean = Math.max(-1, Math.min(1, slope * (dem - rep)));
                            return { d: 0.5 + lean / 2, r: 0.5 - lean / 2, t: 1 };
                        });
                        label = "party registration";
                        source = "makeup";
                    }
                    const built = buildBenchmarks({ baseline: rows, weights: countyContests[contestIndex].votes.map(row => row.reduce((sum, value) => sum + Math.max(0, value || 0), 0)) });
                    if(built) bench = Object.assign(built, { sides, label, source, year: yardstick && source === "election" ? yardstick.year : null });
                }
            }
            const stepOf = (countyIndex, phase) => { const entry = plan.counties[countyIndex].plan.post.find(item => item.phase === phase); return entry ? entry.step : -1; };
            const post = postFor(result.post, phase => rowsOf(result.post.pending, phase)
                .map((votes, countyIndex) => (votes ? { county: countyIndex, times: plan.counties[countyIndex].plan.times, step: stepOf(countyIndex, phase), votes, part: null } : null))
                .filter(item => item && item.step !== -1));
            /* A county's report on this race is a moment of the race even when it changes nothing. */
            if(post) post.phases.forEach(entry => entry.items.forEach(item => { (sources[item.county].reports = sources[item.county].reports || []).push(item.step); }));
            return follow(target, sources, { district: null, start: state.start, countySources: sources, post, bench, closes: plan.hours.lastClose,
                rounds: marks.rounds ? marks.rounds[contestIndex] : null,
                curves: target.virtual && !target.extra?.special ? { state: result.state, county: result.county, names: counties.map(county => county.name) } : null });
        });
        areaTargets.forEach((target, contestIndex) => {
            const result = plan.areaContests[contestIndex];
            const source = { times: result.times, curves: result.curves, votes: areaContests[contestIndex].votes, release: result.release, shares: result.shares, mass: result.mass,
                lastCount: result.countSteps, dirty: result.dirty, strength: result.expect, actual: result.actual, uneven: result.uneven };
            const district = target.container.schedule === "all" ? Number(target.number !== undefined ? target.number : target.race.district) : target.raceIndex + 1;
            const post = postFor(result.post, phase => (result.reports || []).filter(item => item.phase === phase)
                .map(item => ({ county: -1, times: result.times, step: item.step, votes: item.votes, part: item.part })));
            if(post) source.reports = [].concat(...post.phases.map(entry => entry.items.map(item => item.step)));
            follow(target, [source], { district, start: result.times[0], areaSource: source, post, closes: result.closes });
        });
        /* A county's bad report names the races it touched by their place in the plan; the feed wants the races. */
        state.counties.forEach(county => {
            const transient = county.trouble && county.trouble.transient;
            if(transient && Array.isArray(transient.contests)) transient.contests.forEach(item => { item.raceId = countyRaces[item.index] ? countyRaces[item.index].id : null; });
        });
    };
    allSchedules.forEach(planOne);

    if(!night.states.size) return null;
    const tuning = { desk: config.desk, estimate: config.estimate, polls: config.polls };
    const pollsOf = pollsFor ? race => { try { return pollsFor(race.type, race.stateId, race); } catch(error) { return null; } } : null;
    night.context = options.context || null;
    /* With every state planned: how much of the country's vote is in at each moment (an estimate learns the
       night's pattern from it), then the estimate of each race and every desk's calls, and the commentary.
       `only`: the states whose races are new (all of them, the first time). */
    const finish = only => {
        night.planEnd = 0;
        night.states.forEach(state => state.clocks.forEach(clock => {
            const last = clock.orig[clock.orig.length - 1];
            if(last > night.planEnd) night.planEnd = last;
        }));
        night.finishAt = night.lastBatch();
        night.progress = progressOf(night);
        const known = time => estimate.moodKnown(progressAt(night.progress, time));
        const settleStarted = Date.now();
        night.races.forEach(race => { if(!only || only.has(race.stateId)) settleRace(night, race, tuning, known, pollsOf); });
        timing.settle = Date.now() - settleStarted;
        night.aftermath = night.races.some(race => race.post !== null)
            || Array.from(night.states.values()).some(state => state.aftermath.post || state.counties.some(county => county.trouble && (county.trouble.transient || county.trouble.found)));
        const feedStarted = Date.now();
        night.feed = buildFeed(night, night.context);
        timing.feed = Date.now() - feedStarted;
    };
    finish(null);
    timing.all = Date.now() - buildStarted;
    night.timing = timing;

    /* More races for a night that is planned but has not begun: another mod may only get to some of its
       races once the screen is open (controller.js: replan). The states they are in are planned afresh –
       every state's plan is its own, drawn from the night's seed and the state's name, so the rest of the
       night stands as it was – and only their races are analysed again. Returns how many races were added. */
    night.extend = more => {
        const have = new Set(extras.map(extraKey));
        const fresh = (Array.isArray(more) ? more : []).filter(item => usableExtra(item) && !have.has(extraKey(item)));
        if(!fresh.length) return 0;
        const available = new Set(allSchedules.filter(isSchedule).map(sched => upperId(sched.id)));
        const touched = new Set(fresh.map(item => upperId(item.stateId)).filter(id => available.has(id)));
        if(!touched.size) return 0;
        const started = Date.now();
        const before = night.races.length;
        night.unmask();
        extras = extras.concat(fresh);
        timing.plan = 0;
        const order = new Map();
        allSchedules.forEach((sched, index) => { if(isSchedule(sched)) order.set(String(sched.id || "").toUpperCase(), index); });
        touched.forEach(id => {
            night.states.delete(id);
            night.races = night.races.filter(race => race.stateId !== id);
            night.entities = night.entities.filter(entity => entity.state !== id);
        });
        allSchedules.forEach(sched => { if(isSchedule(sched) && touched.has(String(sched.id || "").toUpperCase())) planOne(sched); });
        /* (in the order a night planned in one go has them) */
        const place = id => (order.has(id) ? order.get(id) : Infinity);
        night.states = new Map(Array.from(night.states.entries()).sort((a, b) => place(a[0]) - place(b[0])));
        night.races = night.races.map((race, index) => [race, index]).sort((a, b) => place(a[0].stateId) - place(b[0].stateId) || a[1] - b[1]).map(pair => pair[0]);
        night.racesByType = new Map();
        night.races.forEach(race => {
            if(!night.racesByType.has(race.type)) night.racesByType.set(race.type, []);
            night.racesByType.get(race.type).push(race);
        });
        finish(touched);
        timing.all = Date.now() - started;
        night.lastTime = -1;
        return night.races.length - before;
    };

    night.drive(Number.isFinite(options.time) ? options.time : Number(env.get("electNightTime")) || 0);
    return night;
};

/* Seats that are not on the ballot tonight, by caucus – needed to say when a party has won the Senate.
   Returns { D, R } or null if the game's data is not what we expect.

   With mods that hold other elections two things are allowed for. A seat of another class that is being
   filled tonight by a special election is not a holdover: whoever sits in it now, tonight decides it (and
   nobody here calls that race, so the seat is simply left out of the count: control is only ever called on
   seats that are certain). And on the night of a runoff, the seats November decided – shown again, settled,
   in tonight's list – are seats that are no longer on the ballot. */
const senateHoldovers = env => {
    try {
        const archive = env.get("usSenateArchive");
        const latest = Array.isArray(archive) ? archive.find(entry => entry && entry.category === "general") : null;
        if(!latest || Number(latest.year) !== env.year()) return null;
        const classUp = Number(latest.senateClass);
        if(![1, 2, 3].includes(classUp)) return null;
        const count = { D: 0, R: 0 };
        const year = env.year();
        /* (The winner of a special election held in November is seated in week 48: from then on the seat's
           holder is whoever won it, and it is a holdover like any other.) */
        const week = typeof env.nightWeek === "function" ? env.nightWeek() : typeof env.week === "function" ? env.week() : 0;
        const specials = week >= 48 ? [] : baconator.senateSpecials(typeof env.nation === "function" ? env.nation() : null)
            .filter(item => Number(item.year) === year && Number(item.senateClass) !== classUp);
        const stateAt = 127;                                              // where a character's array holds their state
        [1, 2, 3].filter(number => number !== classUp).forEach(number => {
            const senators = env.get("usSenate" + number + "Array");
            if(!Array.isArray(senators)) throw new Error("no class " + number);
            senators.forEach(senator => {
                const caucus = String((Array.isArray(senator) && senator[0]) || "").charAt(0).toUpperCase();
                const home = String((Array.isArray(senator) && senator[stateAt]) || "").toUpperCase();
                if(home && specials.some(item => Number(item.senateClass) === number && String(item.state || "").toUpperCase() === home)) return;
                if(caucus === "D" || caucus === "R") count[caucus] += 1;
            });
        });
        const tonight = env.get("electNightUSS");
        const seen = new Set();
        (tonight && Array.isArray(tonight.elections) ? tonight.elections : []).forEach(race => {
            const stateId = String((race && race.state) || "").toUpperCase();
            if(!stateId || seen.has(stateId)) return;                     // (a state's second race is a special election: see above)
            seen.add(stateId);
            if(!baconator.isSettled(race)) return;
            const winner = race.cands.reduce((best, cand) => ((Number(cand && cand.votes) || 0) > (Number(best && best.votes) || 0) ? cand : best), race.cands[0]);
            const side = blocOf(winner);
            const caucus = side.bloc === "O" ? side.lean : side.bloc;
            if(caucus === "D" || caucus === "R") count[caucus] += 1;
        });
        return count;
    } catch(error) {
        return null;
    }
};

/* The sitting Vice President's party ("D" / "R"), which settles a tied Senate; null if the game's data is
   not what we expect. */
const vicePresidentSide = env => {
    const holder = env.get("vicePresident");
    const side = String((Array.isArray(holder) && holder[0]) || "").charAt(0).toUpperCase();
    return side === "D" || side === "R" ? side : null;
};

module.exports = { CONTAINERS, CLOSING, FAVORITES_PROJECT, GUARD_TICKS, MAKEUP_SLOPE, TURNOUT_SIGMA, turnoutLeft, Night, buildNight, countable, senateHoldovers, vicePresidentSide, groupsOf, blocOf, isSchedule };
