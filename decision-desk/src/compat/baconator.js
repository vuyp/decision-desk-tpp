/* Decision Desk – compat/baconator.js
   What Decision Desk needs to know about Baconator's Mod (by Ontari): Baconator Framework, Special Elections,
   Staggered Primaries and Statewide Executive. Everything here only reads what those mods expose; nothing of
   theirs is changed, and with none of them installed every function answers "no" or "nothing".

   What they do that matters to an election night (their v1.0 to v1.2):

     Staggered Primaries   Every state votes in its own week. For a week other than the game's own (19 for
                           primaries, 45 for generals) the mod keeps that week's results, and when the player
                           asks for the night's coverage it puts them into the game's lists (copies, marked
                           pcKey / pcWeek), builds reporting schedules for them, tells the game it is week 19
                           (or 45, for a runoff after the general) and opens the game's own election night.
                           primaryCalendar.coverageWeek() is the real week while that screen is open. Its
                           lists have one entry more than its schedules say, so the game's own cursor stops
                           one step short of the end.
                           Runoffs: a primary nobody wins outright (the state's threshold) is followed weeks
                           later by a runoff of the top two; in Georgia so is a general election. A general
                           that is going to a runoff is marked pcRunoff and its "projected" flag is locked.
                           Lists of seats (legislature, city) are padded with blanks marked pcPlaceholder.
     Statewide Executive   Lieutenant Governor, Attorney General, Secretary of State and the other elected
                           state offices. Their races are kept in that mod's own data (county results and
                           all). On election night they are shown by putting a list of copies into the
                           governor's list while one of their tabs is open; the copies are counted with the
                           state's schedule cursors, and are only marked as won at 100% counted.
     Special Elections     A Senate special held with the regular election is a second race in the same
                           state, added to the Senate list after the night has been set up. Other specials
                           have a night of their own, with races put into a list only while their tab shows.
     Framework             Lets those mods add tabs to the election-night screen (electionNightTabs) and
                           patches Better Election Maps in memory.

   And, since their v1.2, three things this mod does as well (the settings say which of the two mods does
   them): Statewide Executive now and then gives a presidential ticket a Lieutenant Governor or Attorney
   General as running mate, after the turn in which the nominee chose (game/tickets.js puts the nominee's
   choice back); Congressional Crazies holds leadership elections of its own (compat/crazies.js); and the
   Framework lists the night's closest races when the pointer is on Better Election Maps' button at the
   bottom left of the screen ("Closest Races", once theirs): read from the game's lists, which this mod's
   count is written into, so its figures are this mod's. The Desk's national picture has those lists too.
   On election night the Framework also adds each district's lean and a count of the seats each party leads
   to the legislature's pages, and Special Elections takes an event's Senate special out of the game's list
   while the game adds up the seats and puts it back afterwards.

   The game is reached through globals only (the mods publish their interfaces there). */

"use strict";

const root = () => (typeof globalThis !== "undefined" ? globalThis : {});
const attempt = (fn, fallback) => { try { const value = fn(); return value === undefined ? fallback : value; } catch(error) { return fallback; } };
const object = value => (value && typeof value === "object" ? value : null);
const upper = value => String(value || "").toUpperCase();

const calendar = () => object(root().primaryCalendar);
const statewide = () => object(root().lieutenantGovernor);
const specials = () => object(root().specialElectionCalendar);
const tabs = () => object(root().electionNightTabs);

/* Is any of it installed? */
const present = () => Boolean(root().ontariFramework || calendar() || statewide() || specials());
/* Does Statewide Executive put its officials on presidential tickets? (Its running-mates file is loaded.) */
const picksRunningMates = () => Boolean(statewide()) && attempt(() => Object.keys(require.cache).some(file => /[\\/]running-mates\.js$/i.test(file)), false);

/* Does the Framework list the night's closest races (v1.2)? Its handle says so; `closestButton` is the
   button the list hangs on – Better Election Maps' own, which that mod marks once it has taken it over. */
const CLOSEST_BUTTON = "bm-msnbc-election-btn";
const CLOSEST_TIP = "pcClosestRacesTip";
const listsClosest = () => attempt(() => { const api = root().baconatorClosestRaces; return Boolean(api && typeof api.rows === "function"); }, false);
const closestButton = node => Boolean(node && node.id === CLOSEST_BUTTON && node.classList && node.classList.contains("pcClosestB"));

/* The week the night on screen really belongs to, or null when no coverage night of theirs is open. */
const coverageWeek = () => {
    const cal = calendar();
    const week = cal && typeof cal.coverageWeek === "function" ? attempt(() => cal.coverageWeek(), null) : null;
    return week !== null && Number.isFinite(Number(week)) && Number(week) > 0 ? Number(week) : null;
};

/* ---------- reading a race in one of the game's lists ---------- */

const groupLists = race => (!race || typeof race !== "object" ? [] : Array.isArray(race.cands) ? [race.cands]
    : ["dem", "rep", "allCands"].map(key => race[key] && race[key].cands).filter(Array.isArray));
/* A blank standing in a seat's place (a seat that votes in another week), or a race nobody is in. */
const isBlank = race => !race || typeof race !== "object" || Boolean(race.pcPlaceholder) || groupLists(race).every(list => list.length === 0);
/* A race shown for completeness on a night that is not its own: decided, and counted in full from the start
   (the other November races on a runoff night – among them one whose runoff was called off because the
   runner-up withdrew: it keeps its runoff mark, and is decided all the same). */
const isSettled = race => Boolean(race && Array.isArray(race.cands) && race.pW === true
    && race.cands.every(cand => !cand || !Array.isArray(cand.updates) || cand.updates.length === 0 || cand.updates.every(value => Number(value) >= 1)));
/* A race the calendar has put on tonight's coverage night itself (its copies carry the week they belong to). */
const isTonights = race => {
    if(!race || typeof race !== "object" || race.pcWeek === undefined || race.pcWeek === null) return false;
    const week = coverageWeek();
    return week !== null && Number(race.pcWeek) === week;
};
/* A general election that nobody won outright and that goes to a runoff: no winner is to be called. (The
   mod that holds the runoff locks the race's flag at "not projected" until the runoff – or a withdrawal –
   decides it.) */
const runoffBound = race => Boolean(race && race.pcRunoff === true && race.pW !== true);
/* Another mod's list, put into one of the game's lists while one of its own tabs is on show. */
const isForeignList = elections => Array.isArray(elections) && elections.length > 0
    && elections.every(race => !race || typeof race !== "object" || race.pcLtGov === true || "bmRecord" in race);
const isOfficeRace = race => Boolean(race && race.pcLtGov === true);

/* ---------- the calendar's rules ---------- */

const rule = given => {
    const threshold = Number(given && given.threshold);
    const gap = Number(given && given.gap);
    return given && Number.isFinite(threshold) && threshold > 0 ? { threshold: threshold > 1 ? threshold / 100 : threshold, gap: Number.isFinite(gap) ? gap : null } : null;
};
/* A state's rule for primary runoffs: { threshold (share of the vote needed to win outright), gap (weeks) }. */
const primaryRunoffRule = (stateId, year) => {
    const cal = calendar();
    return cal && typeof cal.runoffRuleFor === "function" ? rule(attempt(() => cal.runoffRuleFor(upper(stateId), year), null)) : null;
};
/* … and for runoffs of general elections (Georgia). */
const generalRunoffRule = (stateId, year) => {
    const cal = calendar();
    return cal && typeof cal.generalRunoffRuleFor === "function" ? rule(attempt(() => cal.generalRunoffRuleFor(upper(stateId), year), null)) : null;
};
/* The calendar's own record of a unit ("usSenate:TX", "usHouse:TX-7"): its week, and its runoff if it has one. */
const unitOf = race => {
    const cal = calendar();
    if(!cal || !race || !race.pcKey || typeof cal.units !== "function") return null;
    const units = attempt(() => cal.units(), null);
    return object(units && units[race.pcKey]);
};
/* Which round of its election a race in tonight's lists is:
     { stage: "general" | "generalRunoff" | "primary" | "primaryRunoff", week } */
const roundOf = race => {
    if(!race || typeof race !== "object") return null;
    const week = Number(race.pcWeek);
    if(Array.isArray(race.cands)) return { stage: Number.isFinite(week) && week > 45 ? "generalRunoff" : "general", week: Number.isFinite(week) ? week : null };
    const unit = unitOf(race);
    const runoffWeek = unit && unit.runoff ? Number(unit.runoff.week) : NaN;
    return { stage: Number.isFinite(week) && Number.isFinite(runoffWeek) && week === runoffWeek && Number(unit.week) !== runoffWeek ? "primaryRunoff" : "primary", week: Number.isFinite(week) ? week : null };
};
/* When the runoff of a race decided tonight would be held: the week, or null. */
const runoffWeekAfter = (week, given) => (given && Number.isFinite(given.gap) && Number.isFinite(Number(week)) ? Number(week) + given.gap : null);
const dateOfWeek = week => {
    const cal = calendar();
    return cal && typeof cal.dateOfWeek === "function" && Number.isFinite(Number(week)) ? attempt(() => String(cal.dateOfWeek(Number(week)) || ""), "") : "";
};
/* The runoffs of general elections on record for this year and last: [{ office, state, week, finalists, names,
   winner, winnerId, done, night }]. */
const generalRunoffs = () => {
    const cal = calendar();
    if(!cal || typeof cal.generalRunoffs !== "function") return [];
    const now = attempt(() => cal.generalRunoffs(), null);
    const lists = [];
    if(now && Array.isArray(now.races)) lists.push({ year: Number(now.year), races: now.races });
    if(now && now.previous && Array.isArray(now.previous.races)) lists.push({ year: Number(now.previous.year), races: now.previous.races });
    return [].concat(...lists.map(item => item.races.filter(Boolean).map(race => Object.assign({ year: item.year }, race))));
};

/* ---------- the statewide executive offices ---------- */

/* Our names for their offices (a race type each), in ballot order. */
const OFFICE_TYPES = {
    ltGov: "ltGovernor", attorneyGeneral: "attorneyGeneral", secretaryOfState: "secretaryOfState", treasurer: "treasurer", auditor: "auditor",
    comptroller: "comptroller", superintendent: "superintendent", agricultureCommissioner: "agricultureCommissioner",
    insuranceCommissioner: "insuranceCommissioner", laborCommissioner: "laborCommissioner", landCommissioner: "landCommissioner"
};
const { OFFICE_LABELS, OFFICE_ORDER, isOfficeType } = require("../engine/offices.js");

/* The offices that mod has switched on: [{ key (theirs), type (ours), label, elections (their module) }]. */
const offices = () => {
    const lg = statewide();
    if(!lg) return [];
    const found = [];
    const add = (key, label, elections) => {
        if(!key || !object(elections) || !OFFICE_TYPES[key] || found.some(item => item.key === key)) return;
        found.push({ key, type: OFFICE_TYPES[key], label: OFFICE_LABELS[OFFICE_TYPES[key]] || String(label || key), elections });
    };
    add("ltGov", "Lt. Governor", lg.elections);
    add("attorneyGeneral", "Attorney General", lg.agElections);
    (Array.isArray(lg.statewide) ? lg.statewide : []).forEach(item => { if(item) add(item.key, item.label, item.elections); });
    return found.sort((a, b) => OFFICE_ORDER.indexOf(a.type) - OFFICE_ORDER.indexOf(b.type));
};

/* The races of those offices that are counted in a given week of a year, as that mod keeps them:
     [{ type, label, stateId, stage: "general" | "primary" | "primaryRunoff", party: "D" | "R" | "N" | null, key, race }]
   `race` is general-shaped whatever the stage ({ state, cands, counties }): a primary is one such race per party. */
const officeRaces = (year, week) => {
    const out = [];
    offices().forEach(office => {
        const data = attempt(() => (typeof office.elections.existingYear === "function" ? office.elections.existingYear(year) : office.elections.yearData(year)), null);
        const night = object(data && data.night);
        if(!night) return;
        Object.keys(night).forEach(key => {
            const race = night[key];
            if(!race || !Array.isArray(race.cands) || !race.cands.length || Number(race.week) !== Number(week)) return;
            const parts = key.split("|");
            const general = parts[1] === "general";
            const party = general ? null : parts[1] === "Democrat" ? "D" : parts[1] === "Republican" ? "R" : "N";
            out.push({ type: office.type, label: office.label, stateId: upper(parts[0] || race.state), stage: general ? "general" : parts[2] === "runoff" ? "primaryRunoff" : "primary", party, key, race });
        });
    });
    for(const added of require("../maps-bridge.js").offices(year,week)){
        if(!out.some(row=>row.type===added.type && row.stateId===added.stateId && row.party===added.party))out.push(added);
    }
    return out;
};

/* The general elections of those offices that have been held, as that mod keeps them (read from its own
   year-by-year data; nothing is asked of it that changes anything):
     [{ type, year, stateId, cands: [{ name, votes, party, caucus, incumbent, id }] }] for years `from` to `to`. */
const officeResults = (from, to) => {
    const out = [];
    const first = Math.max(Number(from) || 0, (Number(to) || 0) - 80);
    offices().forEach(office => {
        if(typeof office.elections.existingYear !== "function") return;
        for(let year = first; year <= to; year += 1) {
            const data = attempt(() => office.elections.existingYear(year), null);
            const states = object(data && data.states);
            if(!states) continue;
            Object.keys(states).forEach(key => {
                const general = object(states[key] && states[key].general);
                if(general && Array.isArray(general.cands) && general.cands.length) out.push({ type: office.type, year, stateId: upper(key), cands: general.cands });
            });
        }
    });
    return out;
};

/* Which of their offices is on show on the election-night screen right now: one of our types, "all" for
   their overview of every office, or null when none of their tabs is open. */
const shownOffice = () => {
    const maps = globalThis.bmStatewideOfficesUi?.nightState;
    if(maps?.active && isOfficeType(maps.office))return maps.office;
    const bar = tabs();
    if(!bar || typeof bar.isSelected !== "function") return null;
    if(attempt(() => bar.isSelected("ltgovNight"), false)) return "ltGovernor";
    if(attempt(() => bar.isSelected("agNight"), false)) return "attorneyGeneral";
    if(!attempt(() => bar.isSelected("swNight"), false)) return null;
    /* That tab has a picker for one office or all of them: a box that holds the list (and says, on itself,
       which office is open). */
    const value = attempt(() => {
        const box = typeof document !== "undefined" ? document.getElementById("pcOfficeNightPicker") : null;
        if(!box) return "";
        const list = String(box.tagName || "").toUpperCase() === "SELECT" ? box : typeof box.querySelector === "function" ? box.querySelector("select") : null;
        const picked = list ? String(list.value || "") : "";
        return picked || String((typeof box.getAttribute === "function" && box.getAttribute("data-open")) || "");
    }, "");
    if(OFFICE_TYPES[value]) return OFFICE_TYPES[value];
    return "all";
};

/* ---------- special elections ---------- */

/* What the Special Elections mod has on the election-night screen right now:
     { own (the whole night is its own: special elections only), tab (one of its tabs is on show: { office, stage }
       or null) }
   It counts those races itself, on a clock of its own (it sets the schedule's cursor from the night's clock
   right before every page is drawn), so the Desk does not plan or call them. */
const specialNight = () => {
    const mod = specials();
    const state = object(mod && mod.specialNight && mod.specialNight.state);
    const applied = object(state && state.applied);
    return { own: Boolean(state && state.session), tab: applied ? { office: String(applied.office || ""), stage: String(applied.stage || "") } : null };
};

/* ---------- Senate specials held with the regular election ---------- */

/* The other mod's own note of them: [{ state, year, senateClass, winnerName }]. */
const senateSpecials = nation => {
    const data = object(nation && nation._executiveGlobalModData);
    const mine = object(data && data["ontari-special-elections"]);
    return mine && Array.isArray(mine.senateSpecials) ? mine.senateSpecials.filter(Boolean) : [];
};

/* Tonight's Senate races as that mod keeps them – its list has a special at every moment, where the game's
   own is without it while the game adds up the seats. Null without the mod, or with nothing listed. */
const senateRaces = () => {
    const mod = specials();
    const all = mod && typeof mod.getSenateRaces === "function" ? attempt(() => mod.getSenateRaces(), null) : null;
    return Array.isArray(all) && all.length ? all.filter(race => race && typeof race === "object") : null;
};
/* The class of the seat a state fills in a special election in `year`, by that mod's note; null if none. */
const specialClass = (nation, stateId, year) => {
    const found = senateSpecials(nation).find(item => upper(item.state) === upper(stateId) && Number(item.year) === Number(year));
    const number = found ? Number(found.senateClass) : NaN;
    return [1, 2, 3].includes(number) ? number : null;
};

module.exports = {
    present, picksRunningMates, listsClosest, closestButton, CLOSEST_TIP, coverageWeek, isBlank, isSettled, isTonights, runoffBound, isForeignList, isOfficeRace,
    primaryRunoffRule, generalRunoffRule, unitOf, roundOf, runoffWeekAfter, dateOfWeek, generalRunoffs,
    OFFICE_TYPES, OFFICE_LABELS, OFFICE_ORDER, isOfficeType, offices, officeRaces, officeResults, shownOffice, specialNight, senateSpecials, senateRaces, specialClass
};
