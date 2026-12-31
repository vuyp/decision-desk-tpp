/* Decision Desk – controller.js
   Ties the engine to the game's election-night lifecycle through Executive hooks.

   The game's flow, and where the mod steps in:

     determineElection()          every turn; on an election week it calls updateElectData() and fills the
       ├ updateElectData()        electNight* containers with final results   → we note which containers are new
       └ electionNightMenu()      the election-night screen opens and the     → we plan the night (once)
                                  night's clock is reset to zero

   A night can also reach the screen another way. A mod that holds elections in weeks of its own (Baconator's
   staggered primaries, runoffs and special elections) keeps each week's results, and when the player asks
   for that night's coverage it puts them into the game's containers, builds schedules for them and calls
   electionNightMenu() itself; when the screen is closed it puts back what was there. And a turn's results may
   never be shown at all, while a later night is. So what was seen being generated is only a note: when the
   screen opens, the note is checked against what is actually in the containers, and where it does not fit,
   the night is read off the containers themselves (night.js: countable).
     every 5 seconds while it runs (a "tick"; the clock moves on by an amount set by the speed the player picked):
       electNightUpdateData()     advances the reporting schedule              → we fit the plan to the clock's pace
                                                                                 and position the schedule ourselves
       eNight<Type>ProjectW()     projects winners for the open tab            → we apply the desk's calls instead
       eNight<Type>Update()       redraws the open tab from the data           (untouched)

   The clock stops at the first tick that reaches the night's length, and the game's countdown to that moment
   runs in seconds in between. So that every result is in before the countdown hits zero, the count is
   complete a tick or two before the end – see Night.retime().

   Only hooks are used – no game function is replaced – so this cannot collide with another mod's
   replacements, and removing the mod leaves nothing behind. */

"use strict";

const env = require("./game/env.js");
const settings = require("./settings.js");
const { buildNight, countable, senateHoldovers, vicePresidentSide, CONTAINERS, FAVORITES_PROJECT } = require("./game/night.js");
const { hashString } = require("./util/rng.js");
const baconator = require("./compat/baconator.js");

const TAG = "[Decision Desk]";

/* Functions that (re)draw an election-night tab; the interface refreshes after any of them. */
const VIEW_FUNCTIONS = ["electNightPresFunc", "electNightUSSFunc", "electNightUSHFunc", "electNightGovFunc", "electNightStHFunc",
    "electNightStSFunc", "electNightMayorFunc", "electNightCCFunc", "electNightSBFunc", "electNightFavFunc", "electNightPPFunc",
    "electNightSummary"];

const listeners = { data: [], start: [], open: [], tick: [], calls: [], view: [], retime: [] };
const emit = (name, ...args) => {
    listeners[name].forEach(listener => {
        try { listener(...args); } catch(error) { console.error(TAG + " listener for '" + name + "' failed", error); }
    });
};

let night = null;            // the planned night, once the screen has opened
let pending = null;          // { seed, liveTypes, year, week }: results exist, night not planned yet
let snapshot = null;         // container identities before the game regenerated them
let schedulesFresh = false;  // updateElectData ran since the snapshot
let shown = null;            // the containers as they stood when a screen last opened on them
let planned = null;          // what the night on screen was planned from: { from (the note), extras (how many) }
let opening = false;         // the game is inside electionNightMenu()
let idle = null;             // why the screen that just opened has no plan: { reason: "off" | "failed" | "none", detail }
let lastTick = null;         // where the clock stood at the previous tick of this night
let lastStep = null;         // how far it had moved to get there
let installed = false;
let baseline = null;         // (office, stateId) → an earlier election here, county by county, for the benchmarks
let polls = null;            // (office, stateId) → the game's polls of the race
let ratings = null;          // (office, stateId, district, year) → the raters' ratings of the race

/* How the game's clock runs: it ticks every TICK_SECONDS, and a night takes the same real time whatever its
   length in clock units: NIGHT_SPEEDS times `electNightSpeed` seconds (the speed is 1800 at very slow … 300
   at normal … 30 at very fast, or the player's own figure, and 0 while paused – twelve minutes at normal).
   So the clock of a 1200-unit night moves 8.33 units at each tick at normal speed, and that of a 500-unit
   night 3.47. */
const TICK_SECONDS = 5;
const NIGHT_SPEEDS = 2.4;

/* Clock units per tick at the speed in force, or null if that cannot be told. `time` is the clock at a tick.
   Should a version of the game keep its speed some other way, the pace is read off the clock itself: two
   ticks in a row that moved it by the same amount. */
const paceAt = time => {
    const step = lastTick !== null && time > lastTick ? time - lastTick : null;
    const steady = step !== null && lastStep !== null && Math.abs(step - lastStep) <= 0.01 * step;
    if(step !== null) lastStep = step;
    const speed = Number(env.get("electNightSpeed"));
    if(Number.isFinite(speed) && speed > 0) return TICK_SECONDS * env.maxTime() / (NIGHT_SPEEDS * speed);
    return steady ? step : null;
};

/* The night's clock. The game only resets its clock while it opens the screen, so until that has finished the
   value it holds is where the previous night ended – and a night that is just opening is at its start. */
const clock = () => (opening ? 0 : env.time());

const identities = () => CONTAINERS.map(container => {
    const data = env.get(container.global);
    return data && typeof data === "object" ? data.elections : undefined;
});

/* Work out which containers the game just regenerated, and remember that a night is waiting to be planned. */
const finalisePending = () => {
    if(!schedulesFresh) return;
    const before = snapshot || [];
    const now = identities();
    const liveTypes = CONTAINERS.filter((container, index) => Array.isArray(now[index]) && now[index].length && now[index] !== before[index])
        .map(container => container.type);
    snapshot = null;
    schedulesFresh = false;
    night = null;
    pending = { seed: (Math.random() * 4294967296) >>> 0, liveTypes, year: env.year(), week: env.week(), lists: now };
    emit("data", pending);
};

/* As the screen opens: are the results we noted the ones about to be shown? If not – they were swapped for
   another week's, or made in a turn whose night nobody watched – the note is dropped, and the night is read
   off the containers: every kind of race that tonight's schedules can count. Such a night gets the same seed
   every time it is opened, so that closing the screen and coming back shows the same night again. */
const adoptNight = () => {
    const now = identities();
    if(pending && !CONTAINERS.every((container, index) => !pending.liveTypes.includes(container.type) || now[index] === pending.lists[index])) pending = null;
    if(pending && pending.liveTypes.length) return;
    if(night && stillCurrent()) return;
    /* Results that have been on the screen before had their one chance then – planned, or left to the game
       (see ensureNight) – and a night is not planned once it is under way. */
    if(shown && now.every((list, index) => list === shown[index])) return;
    let liveTypes = [];
    try { liveTypes = countable(env); } catch(error) { liveTypes = []; }
    if(!liveTypes.length) return;
    const year = env.year(), week = env.nightWeek();
    let size = 0;
    CONTAINERS.forEach((container, index) => { if(liveTypes.includes(container.type) && Array.isArray(now[index])) size += now[index].length; });
    pending = { seed: hashString("night|" + year + "|" + week + "|" + liveTypes.join("+") + "|" + size), liveTypes, year, week, lists: now, adopted: true };
    emit("data", pending);
};

/* Is `night` still the one the game is showing? New results always arrive in new containers. (A list that
   another mod has put in a container's place while one of its own tabs is on show – the statewide offices in
   the governors' list – is not new results: the night's own list is back the moment that tab is left.) */
const stillCurrent = () => night.containers.every(container => {
    const data = env.get(container.global);
    if(data && data !== container.data && baconator.isForeignList(data.elections)) return true;
    return data === container.data && data.elections === container.elections;
});

/* The offices another mod counts tonight (the statewide offices below the governor), if any. */
const extrasFor = plannedFor => { try { return baconator.officeRaces(plannedFor.year, plannedFor.week); } catch(error) { return []; } };
const plan = (plannedFor, extras) => buildNight(env, {
    seed: plannedFor.seed, config: settings.all(), liveTypes: plannedFor.liveTypes, time: 0,
    year: plannedFor.year, week: plannedFor.week, extras,
    context: { senateHoldovers: senateHoldovers(env), vicePresidentSide: vicePresidentSide(env),
        /* (what the raters made of a general-election race going in, where they rated it) */
        ratings: ratings ? race => { try { return race.stage === "general" && !race.special ? ratings(race.type, race.stateId, race.district, plannedFor.year) : null; } catch(error) { return null; } } : null },
    baseline: baseline ? (office, stateId) => baseline(office, stateId, plannedFor.year) : null,
    polls: polls ? (office, stateId, race) => polls(office, stateId, plannedFor.year, race) : null
});

/* A night is planned as its screen opens, and the game opens it in the middle of a turn. Another mod may only
   get to some of its races when the turn is over (the statewide offices of a state that elects no governor
   that night). Nothing has been shown by then – the clock stands at zero – so those races are added to the
   plan: the states they are in are planned again, and the rest of the night stands as it was. */
const replan = () => {
    if(!night || !planned || opening || env.time() > 0 || night.lastTime > 0 || !stillCurrent()) return;
    const extras = extrasFor(planned.from);
    if(extras.length <= planned.extras) return;
    const started = Date.now();
    let added = 0;
    try {
        added = night.extend(extras);
    } catch(error) {
        /* Half a change is no plan: start over with everything that is there now. */
        console.error(TAG + " could not add the races that came after the screen had opened; planning the night afresh.", error);
        let again = null;
        try { again = plan(planned.from, extras); } catch(failure) { again = null; }
        if(!again) { night.unmask(); night = null; idle = { reason: "failed", detail: String((error && error.message) || error) }; emit("open", null); return; }
        added = again.races.length - night.races.length;
        again.year = planned.from.year;
        again.week = planned.from.week;
        night = again;
    }
    planned.extras = extras.length;
    if(!added) return;
    console.log(TAG + " added " + added + " races that came after the screen had opened (" + night.races.length + " races now) in " + (Date.now() - started) + "ms");
    lastTick = null;
    lastStep = null;
    const time = env.time();
    const pace = paceAt(time);
    if(pace !== null) night.retime(time, pace);
    night.drive(time);
    emit("start", night);
    emit("open", night);
};

/* Called as the screen opens. A set of results gets exactly one chance to be planned – here, before anything
   has been shown – so a night is never re-planned once it is under way. */
const ensureNight = () => {
    if(night) {
        /* Results we did not see being generated: last night's plan must not be applied to them. */
        if(pending || !stillCurrent()) { night.unmask(); night = null; }
        else return;
    }
    /* (A night of special elections alone is another mod's, counted on that mod's own clock.) */
    idle = { reason: baconator.specialNight().own ? "special" : "none", detail: "" };
    if(!pending) return;
    const plannedFor = pending;
    pending = null;
    planned = null;
    if(require("./maps-bridge.js").prefers("count")) { idle = { reason: "maps", detail: "" }; return; }
    if(settings.get("realisticReporting") === false) { idle = { reason: "off", detail: "" }; return; }
    if(!plannedFor.liveTypes.length) return;
    const started = Date.now();
    try {
        const extras = extrasFor(plannedFor);
        night = plan(plannedFor, extras);
        planned = { from: plannedFor, extras: extras.length };
    } catch(error) {
        night = null;
        idle = { reason: "failed", detail: String((error && error.message) || error) };
        console.error(TAG + " could not plan this election night; the base game's reporting will be used.", error);
    }
    if(night) {
        idle = null;
        lastTick = null;
        lastStep = null;
        night.year = plannedFor.year;
        night.week = plannedFor.week;
        console.log(TAG + " planned election night " + plannedFor.year + ": " + night.states.size + " states, " + night.races.length
            + " races, " + night.entities.length + " schedules in " + (Date.now() - started) + "ms (seed " + night.seed + ")");
        emit("start", night);
    }
};

const tickBefore = () => {
    if(!night) return;
    const time = clock();
    /* The player may have changed the speed since the last tick: fit what is left of the plan to the new pace. */
    const pace = paceAt(time);
    if(pace !== null && night.retime(time, pace)) emit("retime", night, time);
    lastTick = time;
    night.drive(time);
};

/* While another mod shows its own copies of races the night follows (the statewide offices, put into the
   governors' list while one of their tabs is open): give the copies the count planned for them and the
   followed desk's calls. The first time a copy is seen its curves change under a page already drawn, so the
   page is drawn again – by the game's own function, a moment later, as that mod does itself. */
let redraw = null;
const dressOffices = () => {
    if(!night) return;
    try {
        const data = env.get("electNightG");
        const list = data && Array.isArray(data.elections) ? data.elections : null;
        if(!list || !baconator.isForeignList(list) || !list.some(baconator.isOfficeRace)) return;
        const changed = night.dress(list, clock());
        if(changed > 0 && redraw === null && typeof setTimeout === "function") {
            redraw = setTimeout(() => {
                redraw = null;
                try { const draw = env.get("eNightGovUpdate"); if(night && typeof draw === "function" && typeof document !== "undefined" && document.getElementById("electNightDiv")) draw(); } catch(error) { /* that page is the other mod's */ }
            }, 0);
        }
    } catch(error) {
        console.error(TAG + " could not hand a count to another mod's election-night tab", error);
    }
};

const tickAfter = () => {
    if(!night) return;
    const time = clock();
    /* (Another mod may move its own schedules in its hook, which runs before this one: the cursors are put
       where the plan has them once more.) */
    if(time === night.lastTime) night.drive(time);
    const fresh = night.applyCalls(time);
    if(fresh.length) emit("calls", fresh, time);
    dressOffices();
    emit("tick", time);
};

const projectBefore = type => () => {
    if(!night) return;
    const time = clock();
    /* "Skip to End" jumps the clock without a tick, so position and call here as well. */
    if(time !== night.lastTime) night.drive(time);
    const fresh = night.applyCalls(time);
    if(fresh.length) emit("calls", fresh, time);
    /* The game creates its House seat counters when that tab is first drawn; keep them in step with the calls. */
    if(night.callsEnabled && (type === "usHouse" || type === null)) night.syncHouseCounters();
    night.mask(type);
};

const projectAfter = () => {
    if(night) night.unmask();
};

const controller = {
    /* Subscribe to: "data" (results generated), "start" (night planned), "open" (screen opened),
       "tick" (clock advanced), "calls" (races called), "view" (a tab was redrawn),
       "retime" (the rest of the plan was fitted to a new pace). */
    on(name, listener) {
        if(listeners[name]) listeners[name].push(listener);
    },

    night: () => night,
    pending: () => pending,
    /* Where the county benchmarks get their yardstick: fn(office, stateId, year) → { label, year, byName:
       Map(county → { d, r, t }) } for the last time the office was on the ballot there before `year`, or null. */
    setBaseline(fn) { baseline = typeof fn === "function" ? fn : null; },
    /* Where the estimates get the polls from: fn(office, stateId, year) → the game's poll records of that
       race's general election ([{ week, year, results: [{ id, votes }], undecided }]), or nothing. */
    setPolls(fn) { polls = typeof fn === "function" ? fn : null; },
    /* Where the raters' last word on a race comes from: fn(office, stateId, district, year) → { cook, sabato,
       ie } (each a rating of engine/raters.js, or null), or nothing. */
    setRatings(fn) { ratings = typeof fn === "function" ? fn : null; },
    /* Why the election-night screen that is open has no plan (null while one is running):
       { reason: "off" (realistic reporting is switched off) | "failed" | "none" (nothing the mod reports), detail } */
    idle: () => (night ? null : idle),

    /* Bring the night up to the clock. "Skip to End" moves the clock without a tick; on a general-election
       night the game then projects its winners, and the mod's calls are made in that moment. On a night the
       game projects nothing for (a primary) no function of the game's that the mod listens to runs again:
       whoever is looking at the night asks for this instead (the Desk does, a few times a second). */
    sync() {
        if(!night || opening) return false;
        const time = clock();
        if(time === night.lastTime) return false;
        night.drive(time);
        const fresh = night.applyCalls(time);
        if(fresh.length) emit("calls", fresh, time);
        dressOffices();
        return true;
    },

    /* Forget the current night (new game loaded, or the player turned realistic reporting off). */
    reset() {
        if(night) night.unmask();
        night = null;
        pending = null;
        snapshot = null;
        schedulesFresh = false;
        shown = null;
        planned = null;
        opening = false;
        idle = null;
        lastTick = null;
        lastStep = null;
    },

    install() {
        if(installed) return;
        installed = true;
        const available = new Set(Executive.symbols.functions);
        const pre = (name, hook) => { if(available.has(name)) Executive.functions.registerPreHook(name, hook); return available.has(name); };
        const post = (name, hook) => { if(available.has(name)) Executive.functions.registerPostHook(name, hook); return available.has(name); };

        pre("determineElection", () => { snapshot = identities(); schedulesFresh = false; });
        pre("updateElectData", () => { if(!snapshot) snapshot = identities(); schedulesFresh = true; });
        post("determineElection", finalisePending);

        pre("electionNightMenu", () => {
            opening = true;
            /* Should the game's function fail before our post-hook runs, do not stay "opening" for good. */
            setTimeout(() => { opening = false; }, 0);
            finalisePending();
            adoptNight();
            ensureNight();
            shown = identities();
        });
        post("electionNightMenu", () => {
            opening = false;
            if(night) {
                /* A night planned from the states' own closing times runs as long as that takes (night.js:
                   CLOSING), and the game is told so; any other runs as long as the game has just decided,
                   and the plan was made for the length it announced. */
                if(night.ownLength && env.maxTime() !== night.maxTime) env.setMaxTime(night.maxTime);
                const length = env.maxTime();
                if(length !== night.maxTime) {
                    console.warn(TAG + " the night runs to " + length + ", not " + night.maxTime + " as planned; the count is fitted to the length it has.");
                    night.maxTime = length;
                }
                /* The clock has been reset by now, and the game has settled on a speed: fit the plan to it, and
                   make sure every cursor agrees with the clock before anything is shown. */
                const time = env.time();
                const pace = paceAt(time);
                if(pace !== null) night.retime(time, pace);
                night.drive(time);
            }
            emit("open", night);
            // The new map publishes its slate only after the night screen exists.
            if(night && globalThis.bmStatewideOfficesUi) setTimeout(replan, 0);
        });

        const ticking = pre("electNightUpdateData", tickBefore);
        post("electNightUpdateData", tickAfter);

        CONTAINERS.forEach(container => {
            pre(container.project, projectBefore(container.type));
            post(container.project, projectAfter);
        });
        pre(FAVORITES_PROJECT, projectBefore(null));
        post(FAVORITES_PROJECT, projectAfter);

        post("runNextTurn", replan);
        VIEW_FUNCTIONS.forEach(name => post(name, () => { dressOffices(); emit("view", name); }));
        post("eNightGovUpdate", dressOffices);

        Executive.game.onGameLoad.registerListener(() => controller.reset());
        settings.onChange(key => {
            if(key === "realisticCalls" && night) {
                night.unmask();
                /* A night whose counts get corrected or recounted keeps the desk's calls to its end: the game's
                   own projections take a lead at face value, and would call a race for a candidate whom the
                   canvass or a recount is about to put behind. The change then applies from the next night. */
                if(!night.aftermath || settings.get("realisticCalls") !== false) night.callsEnabled = settings.get("realisticCalls") !== false;
            }
        });
        if(!ticking) console.warn(TAG + " this version of the game has no electNightUpdateData; election nights will use the base game's reporting.");
    }
};

module.exports = controller;
