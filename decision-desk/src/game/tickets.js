/* Decision Desk – game/tickets.js
   Running mates, chosen the way nominees choose them (engine/tickets.js).

   When a party's presidential nominee is settled (the game's selectPresNominee) the game makes a list of the
   party's senators and governors, puts whoever stands closest to the nominee – in ideology, then in policy
   after policy – at its head, and takes that name: every ticket is two of a kind. In the same breath it
   writes the news of it ("… has selected … to be his running mate"), and the line in the running mate's
   record.

   So the nominee chooses here first, from the game's own list as it stands, and for as long as the game is
   choosing, the one chosen holds the nominee's own views: the game's list puts that name first and the game
   takes it – with its own news, its own record line, everything it does about a running mate saying the
   same name. The views are given back as soon as it has.

   Should the game take somebody else all the same, that is the ticket, and nothing is said here.

   Another mod may give the ticket a different running mate after the turn (Baconator Statewide Executive:
   a Lieutenant Governor or Attorney General, now and then). With this mod's running mates switched on the
   nominee's choice stands: the ticket is put back, record line and all, before anything is told.

   Left to the game: the player's own ticket, a ticket the game has put the player or one of their protégés
   on, and a sitting President (who is renominated without any of this, and keeps the Vice-President). */

"use strict";

const engine = require("../engine/tickets.js");
const people = require("./people.js");
const { Rng } = require("../util/rng.js");

const TAG = "[Decision Desk]";
const VARS = { D: { mate: "demRunningMate", pool: "potentDemVicePres" }, R: { mate: "repRunningMate", pool: "potentRepVicePres" } };
const OFFICE_WORDS = { senate: "Senator", governor: "Governor", house: "Representative", executive: "", other: "" };
/* The line the game writes into a running mate's record. */
const LINE = { D: "Democratic Nominee for Vice-President", R: "Republican Nominee for Vice-President" };
/* What the game goes by when it ranks its list: the two ideologies, and the policy positions. */
const VIEWS = [6, 7].concat(Array.from({ length: 43 }, (unused, index) => 8 + index));
/* A state is closely fought if its parties are within this of each other (as shares of everybody registered). */
const SWING = 0.05;

/* given = { env, settings, salt() (a number of the save's own), notify(event), log(message, error), later(work)
   (run once everybody's turn hooks are through; default: a timer of no length) } */
const createTickets = given => {
    const { env, settings } = given;
    const enabled = () => settings.get("runningMates") !== false;
    const later = typeof given.later === "function" ? given.later : work => setTimeout(work, 0);
    /* (the views lent for the length of the game's choice: { mate, kept: [[field, value]], party, nominee, prospect }) */
    let lent = null;
    /* (a choice the game has taken, still to be told: party → { nominee, mate, prospect, year }) */
    const chosen = {};
    /* (is the game in the middle of a turn? Then what was chosen is looked at when the turn is through.) */
    let turning = false;

    const guarded = () => {
        const ids = new Set();
        const own = env.playerId ? env.playerId() : null;
        if(own !== null && own !== undefined) ids.add(own);
        const proteges = env.get("protegeArray");
        (Array.isArray(proteges) ? proteges : []).forEach(item => { const id = people.isPerson(item) ? people.idOf(item) : item && typeof item === "object" ? item.id : item; if(id !== null && id !== undefined) ids.add(id); });
        return ids;
    };
    const swing = stateId => { const stats = env.state(stateId); return Boolean(stats) && Math.abs((Number(stats.demPop) || 0) - (Number(stats.repPop) || 0)) < SWING; };

    /* The nominee's choice. Returns { party, nominee, mate (the game's characters), prospect } or null where
       the game's own pick stands. */
    const choose = nominee => {
        if(!people.isPerson(nominee)) return null;
        const party = people.letter(nominee[people.F.party]);
        if(!party) return null;
        const keep = guarded();
        if(keep.has(people.idOf(nominee))) return null;
        const president = env.get("usPresident");
        if(people.isPerson(president) && people.idOf(president) === people.idOf(nominee)) return null;
        const now = env.get(VARS[party].mate);
        if(people.isPerson(now) && keep.has(people.idOf(now))) return null;
        const pool = env.get(VARS[party].pool);
        const characters = (Array.isArray(pool) ? pool : []).filter(character => people.isPerson(character) && people.letter(character[people.F.party]) === party && !keep.has(people.idOf(character)));
        if(characters.length < 2) return null;
        const year = env.year();
        const most = characters.reduce((best, character) => Math.max(best, Number(character[people.F.recognition]) || 0), Number(nominee[people.F.recognition]) || 0);
        const prospects = characters.map(character => people.prospectOf(character, year, swing, most));
        const salt = typeof given.salt === "function" ? given.salt() : 0;
        const found = engine.choose(prospects, people.prospectOf(nominee, year, swing, most), party, key => new Rng("ticket|" + salt + "|" + year + "|" + party + "|" + key));
        if(!found) return null;
        const mate = characters.find(character => people.idOf(character) === found.pick.id);
        return mate ? { party, nominee, mate, prospect: found.pick, shortlist: found.shortlist } : null;
    };

    /* The views given back (also if the game never came out of its choice). */
    const release = () => {
        const was = lent;
        lent = null;
        if(was) was.kept.forEach(([field, value]) => { was.mate[field] = value; });
        return was;
    };

    /* The record line of this year's running mate: taken from somebody, given to somebody. */
    // The live ticket, the shortlist and the roster can hold different
    // copies of one person. Match their stable ID, never a surname.
    const historyOf = (person, party, year, elected) => {
        if(!people.isPerson(person)) return;
        const field = people.F.history;
        if(!Array.isArray(person[field])) {
            if(!elected || person[field] != null && person[field] !== "none") return;
            person[field] = [];
        }
        const jobs = person[field];
        let found = false;
        for(let i = 0; i < jobs.length; ) {
            const job = jobs[i];
            if(!job || job.title !== LINE[party] || Number(job.start) !== year) { i++; continue; }
            if(!elected || found) { jobs.splice(i, 1); continue; }
            job.end = year;
            found = true;
            i++;
        }
        if(elected && !found) jobs.unshift({ title: LINE[party], start: year, end: year });
    };
    const syncHistory = (person, party, year, elected) => {
        const id = people.idOf(person);
        if(id == null || id === "" || guarded().has(id)) return;
        const copies = new Set([person]);
        for(const key of [VARS[party].mate, VARS[party].pool, "allGovernors", "usHouse",
                "usSenate1Array", "usSenate2Array", "usSenate3Array", "allLtGovernors",
                "allAttorneyGenerals", "cabinetArray", "retiredPoliticians"]) {
            const list = env.get(key);
            if(!Array.isArray(list)) continue;
            if(key === VARS[party].mate) copies.add(list);
            else for(const c of list) if(people.isPerson(c) && people.idOf(c) === id) copies.add(c);
        }
        for(const copy of copies) if(people.idOf(copy) === id) historyOf(copy, party, year, elected);
    };

    /* Once the turn is through: is the nominee's choice still the ticket? Put back if not; then told. */
    const settle = () => {
        Object.keys(chosen).forEach(party => {
            const made = chosen[party];
            delete chosen[party];
            try {
                if(!enabled() || made.year !== env.year()) return;
                const now = env.get(VARS[party].mate);
                if(people.isPerson(now) && guarded().has(people.idOf(now))) return;
                if(!people.isPerson(now) || people.idOf(now) !== people.idOf(made.mate)) {
                    if(!env.put(VARS[party].mate, made.mate)) return;
                    if(people.isPerson(now)) syncHistory(now, party, made.year, false);
                    if(typeof given.log === "function") given.log("the " + (party === "D" ? "Democratic" : "Republican") + " ticket was given another running mate after the nominee had chosen: " + people.nameOf(made.mate) + " is back on it");
                }
                // This also runs when the game accepted the recommendation as-is.
                syncHistory(made.mate, party, made.year, true);
                if(typeof given.notify === "function") given.notify({ party, nominee: people.nameOf(made.nominee), mate: people.nameOf(made.mate), state: made.prospect.state, office: OFFICE_WORDS[made.prospect.office] || "" });
            } catch(error) {
                console.error(TAG + " could not settle the running mate", error);
            }
        });
    };

    const install = () => {
        let available = new Set();
        try { available = new Set(Executive.symbols.functions); } catch(error) { return; }
        if(!available.has("selectPresNominee")) return;
        Executive.functions.registerPreHook("selectPresNominee", args => {
            release();
            if(!enabled()) return;
            try {
                const found = choose(args && args[0]);
                if(!found) return;
                const kept = VIEWS.map(field => [field, found.mate[field]]);
                VIEWS.forEach(field => { found.mate[field] = found.nominee[field]; });
                lent = { mate: found.mate, kept, party: found.party, nominee: found.nominee, prospect: found.prospect };
                /* (should the game not come back from its choice, the views go home all the same) */
                const mine = lent;
                later(() => { if(lent === mine) release(); });
            } catch(error) {
                release();
                console.error(TAG + " could not choose a running mate", error);
            }
        });
        Executive.functions.registerPostHook("selectPresNominee", () => {
            const was = release();
            if(!was) return;
            try {
                const now = env.get(VARS[was.party].mate);
                /* (the game took somebody else: that is the ticket) */
                if(!people.isPerson(now) || people.idOf(now) !== people.idOf(was.mate)) return;
                chosen[was.party] = { nominee: was.nominee, mate: was.mate, prospect: was.prospect, year: env.year() };
                if(!turning) later(settle);
            } catch(error) {
                console.error(TAG + " could not note the running mate", error);
            }
        });
        /* (another mod's turn hook may run after this one: looked at when all of them are through) */
        if(available.has("runNextTurn")) {
            Executive.functions.registerPreHook("runNextTurn", () => { turning = true; });
            Executive.functions.registerPostHook("runNextTurn", () => { turning = false; if(Object.keys(chosen).length) later(settle); });
        }
    };

    const reset = () => {
        release();
        turning = false;
        for(const party of Object.keys(chosen)) delete chosen[party];
    };
    return { install, choose, settle, reset };
};

module.exports = { createTickets, VARS, LINE, VIEWS };
