/* Decision Desk – settings.js
   Player-facing options.

   Defaults come from config.json next to main.js (edit it to change them for good, or to hand-tune states).
   Anything changed from the in-game Settings tab is remembered in the game's local storage on this computer
   and layered on top. */

"use strict";

const fs = require("fs");
const path = require("path");

const STORAGE_KEY = "decisionDesk.settings.v1";

const BUILT_IN = {
    /* Report results the way real counts unfold: by county, by ballot type, at each state's own pace. */
    realisticReporting: true,
    /* Let the decision desk call races (off = the base game's projections, and no recounts or reporting
       errors: the game's projections take a lead at face value). */
    realisticCalls: true,
    /* Close races go to a recount where the state's law provides one or the trailing candidate asks. */
    recounts: true,
    /* Mistakes in what counties report on the night, and ballots that turn up at the canvass. */
    reportingErrors: true,
    /* How often those happen: 1 as in real elections, 2 twice as often, 0 never. */
    errorRate: 1,
    /* Per-state recount law, e.g. { "TX": { "auto": 0.005 }, "PA": { "request": true, "partial": true } }
       (see src/engine/recount.js lawFor). */
    recountOverrides: {},
    /* How strongly the parties differ in how they vote: 0 not at all, 1 as in real U.S. elections, 2 twice
       that. (The engine varies the gap by election, state and county, and sizes it to each state's map.) */
    partisanSkew: 1,
    /* Unevenness between batches of the same ballot type (sized to each state's counties in the same way). */
    batchNoise: 0.1,
    /* Show the clock and headline strip on the election-night screen. */
    showTicker: true,
    /* Open the Desk panel automatically when election night starts (it is always one click away in the strip). */
    openDeskOnStart: false,
    /* Per-state counting culture overrides, e.g. { "PA": { "mail": "first", "pace": 0.9 } }. */
    stateOverrides: {},
    /* States whose polls close at two times (Florida, Texas, Michigan … see src/engine/pollhours.js):
       { "TX": false } gives a state one closing time again; an object replaces parts of its entry, e.g.
       { "KS": { "late": ["Greeley", "Hamilton"] } }. */
    pollHours: {},
    /* Decision-desk tuning (see src/engine/desk.js DEFAULTS). */
    desk: {},
    /* The desk whose calls the game's own projections follow (an id from src/engine/desks.js: "ap", "ddhq",
       "fox", "nbc", "abc", "cbs", "cnn" – or one of your own from `desks` below). */
    followDesk: "ap",
    /* Show the other desks beside it (their calls, who was first, what is taken back). */
    otherDesks: true,
    /* The desks at work, if not the built-in seven: a list of ids and/or objects – a built-in id with some
       numbers changed, or a desk of your own (see src/engine/desks.js for the fields). */
    desks: [],
    /* Built-in desks to leave out, by id. */
    deskOff: [],
    /* Tuning of the estimate the desks work from (see src/engine/estimate.js DEFAULTS). */
    estimate: {},
    /* How the game's own polls of a race are averaged (see src/engine/polls.js DEFAULTS). */
    polls: {},
    /* Congressional district maps (they need the county maps of Better Election Maps). */
    districtMaps: true,
    /* When the game redistricts, draw the new districts on the map and give each district the party make-up
       of the places it is made of (off = the game's own numbers stand; the map is fitted to them). */
    realisticRedistricting: true,
    /* Keep the game's list of counties per district in step with the map. */
    districtLists: true,
    /* How long the mapmaker searches: 1 normal, 2 twice as long (a little closer to the seat mix it is after). */
    districtEffort: 1,
    /* Use the maps of Better Election Maps' stand-alone redistricting tool instead of this mod's own (not
       recommended). The tool draws district shapes for a save and writes them as map files into that mod's
       data/states-house folder. With this on, this mod draws no districts and changes nothing in the game:
       the game redistricts by itself, Better Election Maps shows the tool's files, and this mod's own district
       pages follow them – or, for a state the tool has not drawn (yet), lay the game's districts out themselves. */
    toolMaps: false,
    /* The folder with the county maps ("counties" inside it); empty = Better Election Maps' data folder. */
    mapData: "",
    /* On a night the game starts at 6 PM in every state (a primary, an off-year election) or another mod puts
       together (a primary in its own week, a runoff): give each state its own poll-closing time, and the
       night the length that takes (src/game/night.js: CLOSING). Off = the game's own clock for such nights. */
    primaryHours: true,
    /* The race raters (Cook, Sabato's Crystal Ball, Inside Elections) and the Ratings page. */
    ratings: true,
    /* Redistricting between censuses: a court striking a map down, and – rarely – a party redrawing its
       states' maps before a midterm, with the other party answering (src/game/redraws.js). Needs Realistic
       redistricting. */
    midDecade: true,
    // Avoid preventable House pairings on a redraw. Never move the player.
    separateIncumbents: false,
    /* Leaders of Congress and of the state's legislature chosen the way their caucuses choose them
       (src/game/leaders.js); running mates chosen the way nominees choose them (src/game/tickets.js).
       Off = the game's own picks. */
    leadership: true,
    runningMates: true,
    /* The night's closest races, listed on the Desk's national picture. Another mod lists them too (Baconator
       Framework, on the button at the bottom left of the election-night screen): on = the Desk's lists, and
       that button opens them; off = that mod's list, and none on the Desk. */
    closestRaces: true
};

/* Options the Settings tab may change (everything else is config.json only). */
const ADJUSTABLE = ["realisticReporting", "realisticCalls", "recounts", "reportingErrors", "partisanSkew", "showTicker", "openDeskOnStart", "districtMaps", "realisticRedistricting", "toolMaps", "ratings", "midDecade", "separateIncumbents", "leadership", "runningMates", "closestRaces", "followDesk", "otherDesks"];

let fileConfig = {};
let stored = {};
const listeners = [];

const readStored = () => {
    try {
        const text = globalThis.localStorage && globalThis.localStorage.getItem(STORAGE_KEY);
        const parsed = text ? JSON.parse(text) : {};
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch(error) {
        return {};
    }
};

const settings = {
    ADJUSTABLE,

    /* Load config.json from the mod's folder (a missing or broken file just means built-in defaults). */
    load(modDirectory) {
        fileConfig = {};
        try {
            const text = fs.readFileSync(path.join(modDirectory, "config.json"), "utf8");
            const parsed = JSON.parse(text);
            if(parsed && typeof parsed === "object") fileConfig = parsed;
        } catch(error) {
            console.warn("[Decision Desk] config.json could not be read; using built-in defaults (" + error.message + ")");
        }
        stored = readStored();
    },

    get(key) {
        if(ADJUSTABLE.includes(key) && Object.prototype.hasOwnProperty.call(stored, key)) return stored[key];
        if(Object.prototype.hasOwnProperty.call(fileConfig, key)) return fileConfig[key];
        return BUILT_IN[key];
    },

    /* Everything the engine needs, as one plain object. */
    all() {
        const out = {};
        Object.keys(BUILT_IN).forEach(key => { out[key] = settings.get(key); });
        out.partisanSkew = Math.min(2, Math.max(0, Number(out.partisanSkew)));
        if(!Number.isFinite(out.partisanSkew)) out.partisanSkew = 1;
        return out;
    },

    set(key, value) {
        if(!ADJUSTABLE.includes(key)) return;
        stored[key] = value;
        try {
            if(globalThis.localStorage) globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
        } catch(error) { /* storage full or unavailable: the choice still holds for this session */ }
        listeners.forEach(listener => { try { listener(key, value); } catch(error) { console.error("[Decision Desk] settings listener failed", error); } });
    },

    onChange(listener) {
        listeners.push(listener);
    }
};

module.exports = settings;
