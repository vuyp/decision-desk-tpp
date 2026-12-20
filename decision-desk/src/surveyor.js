/* Decision Desk – surveyor.js
   Keeps the district maps in step with the game.

   Three jobs:

     1. After a save is loaded, map the districts the game has (game/atlas.js "adopted"). That is a few
        tenths of a second of work per state, so it is done one state at a time while the game is idle, and
        only once per save – the result is kept in the save file.

     2. When the game redistricts, draw the new maps. The game hands out seats (calcNewDistricts) and then
        goes through the states one by one (usHRedistrictLeg for a legislature, usHRedistrictComm for a
        commission, the same again when a court orders a new map); right after it has dealt with a state,
        that state's new map is drawn and written back, so that everything the game does next – its own
        analysis screens, the court challenges two weeks later – sees the districts as drawn.
        A map the player draws by hand (as governor or as a leader of the legislature) is finished in the
        game's own dialog, at no moment the mod is told about; the surveyor notices that the numbers have
        been set once the dialog is gone, and then draws the map that goes with them.

     3. Shortly before a redistricting year's maps are due, have every state's mesh ready in memory, so that
        drawing fifty maps in the middle of a turn takes about a second instead of ten.

   Everything here is defensive: a failure in any of it leaves the game's own districts exactly as they are. */

"use strict";

const TAG = "[Decision Desk]";
const SLICE_GAP = 350;                       // milliseconds between two slices of background work
const PLAYER_DIALOG = "playUSHRedistDiv";
const COUNTIES_DIALOG = "adjustCountDistDiv";    // the game's "Adjust District Counties" (Advanced Options)

let atlas = null, env = null, settings = null, notify = () => {};
let timer = null;
let busyUntil = 0;
let playerRound = null;                       // { stateId, year, leans } while the player's dialog may be open
const listeners = [];
const emit = (event, detail) => listeners.forEach(listener => { try { listener(event, detail); } catch(error) { console.error(TAG + " surveyor listener failed", error); } });

const enabled = () => settings.get("districtMaps") !== false && atlas && atlas.ready();
const nightOpen = () => typeof document !== "undefined" && Boolean(document.getElementById("electNightDiv"));

/* Is a redistricting coming up? (The game redistricts late in the year after each census year.) */
const roundNear = () => {
    const year = env.year(), week = env.week();
    return year % 10 === 1 && week >= 30 && week <= 47;
};

const drawsOf = stateId => { const round = atlas.round(); return round ? round.drawn.filter(id => id === stateId).length : 0; };
const leansOf = stateId => atlas.gameDistricts(stateId).map(district => (Number(district.demPop) || 0) - (Number(district.repPop) || 0));

/* One slice of background work; returns true if there may be more. */
const slice = () => {
    if(!enabled() || nightOpen() || Date.now() < busyUntil) return true;
    const before = atlas.progress();
    if(before.done < before.total) {
        const stateId = atlas.adoptNext();
        const after = atlas.progress();
        emit("progress", after);
        if(stateId && after.done >= after.total) {
            emit("mapped", after);
            console.log(TAG + " congressional districts mapped for " + after.total + " states");
        }
        return true;
    }
    if(roundNear()) return Boolean(atlas.warmNext());
    return false;
};

const schedule = delay => {
    if(timer !== null) return;
    timer = setTimeout(() => {
        timer = null;
        let more = false;
        try { more = slice(); } catch(error) { console.error(TAG + " background mapping failed", error); }
        if(more) schedule(SLICE_GAP);
    }, delay === undefined ? SLICE_GAP : delay);
};

/* The game's page of each district's counties. Its lists are the map's (atlas.ensure sees to that before the
   page draws them), and a change made there is dealt with at once where the mod's own map decides: the lists
   are put back. With the redistricting tool's maps the lists are the player's to change, and the districts
   are laid out again once the page has been closed. */
const edited = new Set();
let editWatch = null;
const countiesPage = stateId => {
    if(!atlas.followsFiles()) { atlas.ensure(stateId); return; }
    edited.add(stateId);
    if(editWatch !== null || typeof document === "undefined") return;
    editWatch = setInterval(() => {
        if(document.getElementById(COUNTIES_DIALOG)) return;
        clearInterval(editWatch);
        editWatch = null;
        const states = Array.from(edited);
        edited.clear();
        states.forEach(id => { try { atlas.ensure(id); } catch(error) { console.error(TAG + " could not lay out the districts of " + id, error); } });
        emit("redrawn", { states, by: null });
    }, 600);
};

/* The player's hand-drawn map: once the dialog is gone and the numbers differ, draw it. */
const settlePlayer = force => {
    if(!playerRound) return;
    const open = typeof document !== "undefined" && document.getElementById(PLAYER_DIALOG);
    if(open && !force) return;
    const round = playerRound;
    playerRound = null;
    try {
        const now = leansOf(round.stateId);
        const changed = now.length !== round.leans.length || now.some((value, index) => Math.abs(value - round.leans[index]) > 1e-9);
        /* If the game's own function has redrawn the state since the dialog opened, that map stands. */
        const drawnSince = drawsOf(round.stateId) > round.draws;
        if(changed && !drawnSince) {
            atlas.stateRedistricted(round.stateId, "player");
            emit("redrawn", { stateId: round.stateId, by: "player" });
        }
    } catch(error) {
        console.error(TAG + " could not draw the player's map", error);
    }
};

const surveyor = {
    on: listener => { listeners.push(listener); },

    install(given) {
        atlas = given.atlas; env = given.env; settings = given.settings; notify = given.notify || notify;
        const available = new Set(Executive.symbols.functions);
        const pre = (name, hook) => { if(available.has(name)) Executive.functions.registerPreHook(name, hook); return available.has(name); };
        const post = (name, hook) => { if(available.has(name)) Executive.functions.registerPostHook(name, hook); return available.has(name); };
        const stateOf = args => { const stats = args && args[0]; return stats && typeof stats === "object" && typeof stats.id === "string" ? stats.id.toUpperCase() : null; };

        const seats = require("./game/incumbents.js").protection(env,settings);
        let census = false;
        pre("calcNewDistricts", () => {
            census = true;
            seats.remember();
            if(!enabled()) return;
            busyUntil = Date.now() + 4000;
            const started = Date.now();
            atlas.beginRound();
            if(Date.now() - started > 1500) console.log(TAG + " mapped the remaining states before redistricting (" + (Date.now() - started) + " ms)");
        });
        post("calcNewDistricts", () => { census=false; seats.complete(); });
        // The game assigns incumbents during its own draw. Also cover
        // later court redraws without depending on the optional SVG maps.
        for(const fn of ["usHRedistrictLeg","usHRedistrictComm"]) {
            pre(fn, args=>{ const id=stateOf(args);if(id&&!census)seats.remember(id); });
        }
        const drawn = kind => args => {
            if(!enabled()) return;
            const stateId = stateOf(args);
            if(!stateId) return;
            const started = Date.now();
            const record = atlas.stateRedistricted(stateId, kind);
            if(record) {
                atlas.patchHistory(stateId);
                emit("redrawn", { stateId, by: record.plan.by, ms: Date.now() - started });
            }
        };
        post("usHRedistrictLeg", drawn("legislature"));
        post("usHRedistrictComm", drawn("commission"));
        for(const fn of ["usHRedistrictLeg","usHRedistrictComm"]) {
            post(fn, args=>{ const id=stateOf(args);if(id&&!census)seats.apply(id); });
        }
        atlas.on((event, detail) => {
            if(!census && event==="plan" && detail?.how==="drawn")seats.apply(detail.stateId);
        });
        /* Courts: whatever is redrawn while a challenge is being decided is the court's map. */
        ["calcGerryMandChall", "npcDistrictChall", "playDistrictChall"].forEach(name => {
            pre(name, () => { if(enabled()) atlas.courtSteps(true); });
            post(name, () => { if(enabled()) atlas.courtSteps(false); });
        });
        /* The player's own map: remember how things stood when the dialog opened. */
        pre("usHRedistrictPlayer", () => {
            if(!enabled()) return;
            const stateId = env.playerStateId();
            if(!stateId || !atlas.has(stateId)) return;
            playerRound = { stateId, year: env.year(), leans: leansOf(stateId), draws: drawsOf(stateId) };
            const watch = () => { if(!playerRound) return; settlePlayer(false); if(playerRound) setTimeout(watch, 700); };
            setTimeout(watch, 1500);
        });
        pre("adjustInnerCounties", args => {
            if(!enabled()) return;
            const stateId = stateOf(args);
            if(!stateId || !atlas.has(stateId)) return;
            try { countiesPage(stateId); } catch(error) { console.error(TAG + " could not bring the district lists of " + stateId + " up to date", error); }
        });
        pre("runNextTurn", () => { busyUntil = Date.now() + 2500; if(enabled()) settlePlayer(true); });
        post("runNextTurn", () => {
            if(!enabled()) return;
            setTimeout(() => {
                try {
                    const changed = atlas.settle();
                    if(changed.length) emit("redrawn", { states: changed, by: "catchUp" });
                    /* Tell of the maps drawn this turn: the round itself, and later – when a court has had its
                       say, or the player has drawn a map – the states that got another one. */
                    const round = atlas.round();
                    const told = round ? round.told || 0 : 0;
                    if(round && round.drawn.length > told) {
                        round.told = round.drawn.length;
                        emit("round", { year: round.year, states: Array.from(new Set(round.drawn.slice(told))), again: told > 0 });
                    }
                    /* Fifty meshes are only worth their memory while fifty maps are being drawn. */
                    if(!roundNear()) atlas.trim(12);
                } catch(error) { console.error(TAG + " could not bring the district maps up to date", error); }
                schedule();
            }, 0);
        });
        Executive.game.onGameLoad.registerListener(() => {
            census=false;seats.reset();
            playerRound = null;
            try { atlas.reset(); } catch(error) { /* nothing cached then */ }
            schedule(2500);
        });
        /* (whose maps are shown has changed: every state's plan is due for another look) */
        settings.onChange(key => {
            if(key === "toolMaps") { try { atlas.refreshFiles(); } catch(error) { /* nothing looked at yet */ } emit("source", { tool: settings.get("toolMaps") === true }); }
            if(key === "districtMaps" || key === "toolMaps") schedule(0);
        });
    },

    /* Start (or resume) the background work now. */
    nudge: () => schedule(0),
    /* For the Districts page: map everything that is still missing, right away, a state at a time. */
    busy: () => timer !== null
};

module.exports = surveyor;
