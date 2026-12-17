/* Decision Desk – game/env.js
   The one place that reaches into the game.

   The Political Process keeps its state in top-level `let`/`const` bindings. Those are visible by name to any
   code running in the page, but they are not properties of `window`, so they cannot be looked up dynamically
   the usual way. An indirect eval of the bare name reads one safely: if a future version of the game renames
   or removes it, we get `undefined` instead of a crash. */

"use strict";

const read = name => {
    try { return (0, eval)(name); } catch(error) { return undefined; }
};

const STATE_IDS = ["AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS",
    "KY", "LA", "MA", "ME", "MD", "MI", "MN", "MO", "MT", "MS", "NC", "ND", "NE", "NH", "NJ", "NM", "NV", "NY", "OH",
    "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VA", "VT", "WA", "WV", "WI", "WY"];

/* Where the player's array holds the number of their congressional district. */
const PLAYER_US_HOUSE_DISTRICT = 154;

/* Index of fields inside the game's character arrays (from Executive's enums, with the known values as fallback). */
const candidateIndex = field => {
    try {
        const value = Executive.enums.characterArray.candidate[field];
        if(Number.isInteger(value)) return value;
    } catch(error) { /* fall through */ }
    return { stateId: 127, firstName: 4, lastName: 5, candidateId: 111, party: 0 }[field];
};
const partyLetter = value => { const first = String(value || "").trim().charAt(0).toUpperCase(); return first === "D" || first === "R" ? first : null; };

const env = {
    get: read,
    /* Give one of the game's top-level variables another value; true if it took. (The value is handed over
       by way of a global of our own: an indirect eval sees the game's bindings, not ours.) */
    put: (name, value) => {
        if(!/^[A-Za-z_$][\w$]*$/.test(String(name))) return false;
        try {
            globalThis.__decisionDeskPut = value;
            (0, eval)(name + " = globalThis.__decisionDeskPut");
            return true;
        } catch(error) {
            return false;
        } finally {
            try { delete globalThis.__decisionDeskPut; } catch(error) { /* nothing to tidy */ }
        }
    },
    stateIds: STATE_IDS,

    /* The game's stats object for a state ("flStats" for FL), or undefined. */
    state: id => read(String(id || "").toLowerCase() + "Stats"),

    states: () => STATE_IDS.map(id => env.state(id)).filter(stats => stats && typeof stats === "object"),

    nation: () => read("nationStats"),

    playerStateId: () => {
        const player = read("player");
        const value = Array.isArray(player) ? player[candidateIndex("stateId")] : null;
        return typeof value === "string" ? value.toUpperCase() : null;
    },

    /* A state's legislature as the game keeps it for every state (its `stLegislatures`): the seats of each
       party's caucus in the two chambers, { house: { d, r }, senate: { d, r } } – or null. */
    legislatureOf: id => {
        const all = read("stLegislatures");
        const entry = Array.isArray(all) ? all.find(item => item && String(item.id || "").toUpperCase() === String(id || "").toUpperCase()) : null;
        const chamber = part => (part && typeof part === "object" ? { d: (Number(part.d) || 0) + (Number(part.iD) || 0), r: (Number(part.r) || 0) + (Number(part.iR) || 0) } : null);
        const house = entry ? chamber(entry.stH) : null, senate = entry ? chamber(entry.stS) : null;
        return house && senate && house.d + house.r > 0 && senate.d + senate.r > 0 ? { house, senate } : null;
    },

    /* A state's governor (from the game's `allGovernors`): { party: "D" | "R" | null, player (it is the
       player's own character) } – or null. */
    governorOf: id => {
        const all = read("allGovernors");
        const at = candidateIndex("stateId");
        const governor = Array.isArray(all) ? all.find(item => Array.isArray(item) && String(item[at] || "").toUpperCase() === String(id || "").toUpperCase()) : null;
        if(!governor) return null;
        const own = env.playerId();
        return { party: partyLetter(governor[candidateIndex("party")]), player: own !== null && governor[candidateIndex("candidateId")] === own };
    },

    /* The game's id for the player's character (the same id election archives give their candidates). */
    playerId: () => {
        const player = read("player");
        const value = Array.isArray(player) ? player[candidateIndex("candidateId")] : null;
        return value === undefined || value === null || value === "" ? null : value;
    },

    /* The player's home county sits right after the state id in the character array. */
    playerCountyName: () => {
        const player = read("player");
        const county = Array.isArray(player) ? player[candidateIndex("stateId") + 1] : null;
        return county && typeof county === "object" && typeof county.name === "string" ? county.name : null;
    },

    /* The number of the congressional district the player lives in (the game keeps the three districts of the
       player's home a little further along the same array: U.S. House, state house, state senate), or null. */
    playerDistrict: () => {
        const player = read("player");
        const value = Array.isArray(player) ? player[PLAYER_US_HOUSE_DISTRICT] : null;
        return Number.isInteger(value) && value >= 1 && value <= 99 ? value : null;
    },

    /* The week an election night belongs to. A mod that holds elections in weeks the game has none in can
       only open the game's election-night screen by telling the game it is a week it knows (Baconator's
       Staggered Primaries shows a March primary as "week 19", a December runoff as "week 45"); its calendar
       says which week it really is. */
    nightWeek: () => {
        try {
            const calendar = globalThis.primaryCalendar;
            const week = calendar && typeof calendar.coverageWeek === "function" ? calendar.coverageWeek() : null;
            if(week !== null && week !== undefined && Number.isFinite(Number(week)) && Number(week) > 0) return Number(week);
        } catch(error) { /* the game's own week will do */ }
        return env.week();
    },

    time: () => Number(read("electNightTime")) || 0,
    maxTime: () => Number(read("electNightMaxTime")) || 1200,
    /* Give the night on screen another length (in clock units). The game plays every night in the same real
       time whatever its length – only how far the clock moves at each tick changes – and reads the length
       afresh at every tick. Only done where the game keeps a length to begin with. */
    setMaxTime: value => {
        try {
            if(!Number.isFinite(value) || !(value > 0) || typeof read("electNightMaxTime") !== "number") return false;
            (0, eval)("electNightMaxTime = " + Number(value));
            return Number(read("electNightMaxTime")) === Number(value);
        } catch(error) { return false; }
    },
    year: () => Number(read("currentYear")) || 0,
    week: () => Number(read("weekNum")) || 0,
    /* Which race type the election-night screen is showing ("president", "usSenate", …). */
    openType: () => String(read("electNightOpen") || ""),
    /* The state the player has drilled into on the map ("US" when looking at the whole country). */
    activeMap: () => String(read("activeMap") || "US").toUpperCase(),

    playClick: () => { try { const play = read("playClick"); if(typeof play === "function") play(); } catch(error) { /* sound is optional */ } }
};

module.exports = env;
