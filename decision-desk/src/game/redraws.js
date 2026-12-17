/* Decision Desk – game/redraws.js
   Redistricting between censuses, as the game's weeks go by.

   Early in every odd year the year's court rulings are settled, and in the summer of the year before a
   midterm whether the parties reopen their maps (engine/districts/midcycle.js decides both, from the states'
   maps and governments and the country's House and President as the game has them). What was decided is
   kept in the save and carried out week by week: a state's map is redrawn (game/atlas.js: midDecade), a
   referendum is won or lost, a hurried map is thrown out again (revert).

   It all happens in odd years – a map dated 2045 is first voted on in 2046, like one drawn after a census –
   except that a court can still throw a new map out in the first weeks of the election year.

   Kept in the districts' corner of the save:
     redraws: { salt, year (the odd year the book is of), court, war (settled yet?), events: [{ year, week,
                stateId, kind: "court" | "party" | "referendum" | "void", party, passes, done }],
                log: [{ year, week, stateId, kind, party, result }] } */

"use strict";

const midcycle = require("../engine/districts/midcycle.js");
const { Rng } = require("../util/rng.js");

/* The week by which the year's court rulings are settled, and the parties' summer. */
const COURT_WEEK = 4;
const WAR_WEEK = 26;
/* A map thrown out has to be thrown out before the campaign is under way. */
const LAST_VOID_WEEK = 14;
const LOG_KEEP = 60;

const letter = value => { const first = String(value || "").trim().charAt(0).toUpperCase(); return first === "D" || first === "R" ? first : null; };

/* given = { env, atlas, settings, store() (the districts' store, or null), notify(event), log(message, error) } */
const createRedraws = given => {
    const { env, atlas, settings } = given;
    const log = given.log || (() => {});
    const notify = event => { try { if(typeof given.notify === "function") given.notify(event); } catch(error) { log("could not tell of a redrawn map", error); } };
    const enabled = () => settings.get("midDecade") !== false && settings.get("districtMaps") !== false && settings.get("realisticRedistricting") !== false && settings.get("toolMaps") !== true && atlas.ready();

    const book = () => {
        let data = null;
        try { data = given.store(); } catch(error) { data = null; }
        if(!data) return null;
        if(!data.redraws || typeof data.redraws !== "object" || !Array.isArray(data.redraws.events)) {
            data.redraws = { salt: Math.floor(Math.random() * 4294967296), year: 0, court: false, war: false, events: [], log: [] };
        }
        return data.redraws;
    };

    /* The states as the decisions want them. */
    const statesNow = () => atlas.stateIds().map(stateId => {
        const info = atlas.planInfo(stateId), hold = atlas.holderOf(stateId);
        if(!info || !hold) return null;
        const pen = info.pen || {};
        return { id: stateId, seats: atlas.seats(stateId), lead: hold.lead, leans: info.leans, electorate: hold.electorate, noFavor: hold.noFavor, commission: hold.commission, holder: hold.party,
            map: { partisan: info.how === "drawn" && pen.mode === "partisan", party: pen.mode === "partisan" ? pen.party || null : null, style: pen.style || null, year: info.year, voted: Boolean(info.voted), mid: info.mid } };
    }).filter(Boolean);
    const nationNow = () => {
        const house = { D: 0, R: 0 };
        const members = env.get("usHouse");
        (Array.isArray(members) ? members : []).forEach(member => { const party = letter(Array.isArray(member) ? member[0] : null); if(party) house[party] += 1; });
        const seats = Array.isArray(members) && members.length ? members.length : 435;
        const president = env.get("usPresident");
        const polls = (env.get("presApprovalPoll") || {}).polls;
        const last = Array.isArray(polls) && polls.length ? Number(polls[polls.length - 1].t) : NaN;
        return { year: env.year(), president: letter(Array.isArray(president) ? president[0] : null), house, majority: Math.floor(seats / 2) + 1, approval: Number.isFinite(last) ? last : null };
    };

    const record = (pages, event, result) => {
        pages.log.push({ year: env.year(), week: env.week(), stateId: event.stateId, kind: event.kind, party: event.party || null, result });
        if(pages.log.length > LOG_KEEP) pages.log = pages.log.slice(-LOG_KEEP);
        notify({ stateId: event.stateId, kind: event.kind, party: event.party || null, result });
    };

    /* Carry out what is due. */
    const carryOut = (pages, year, week) => {
        const due = pages.events.filter(event => !event.done && (event.year < year || (event.year === year && event.week <= week))).sort((a, b) => a.year - b.year || a.week - b.week);
        due.forEach(event => {
            event.done = true;
            try {
                if(event.kind === "court") {
                    record(pages, event, atlas.midDecade(event.stateId, { by: "court", mid: "court" }) ? "drawn" : "none");
                } else if(event.kind === "party") {
                    /* (the party still has to have the votes when the day comes) */
                    const hold = atlas.holderOf(event.stateId);
                    const drawn = hold && hold.party === event.party && !hold.commission ? atlas.midDecade(event.stateId, { by: "legislature", mid: "party" }) : null;
                    if(drawn) record(pages, event, "drawn");
                    else pages.events.forEach(other => { if(other.kind === "void" && other.stateId === event.stateId && !other.done) other.done = true; });
                } else if(event.kind === "referendum") {
                    if(!event.passes) record(pages, event, "rejected");
                    else if(atlas.midDecade(event.stateId, { by: "legislature", party: event.party, mid: "referendum" })) record(pages, event, "drawn");
                } else if(event.kind === "void") {
                    if(atlas.revert(event.stateId)) record(pages, event, "voided");
                }
            } catch(error) {
                log("could not carry out a redistricting in " + event.stateId, error);
            }
        });
        pages.events = pages.events.filter(event => !event.done);
    };

    /* One week. Returns true if a map changed. */
    const weekly = () => {
        if(!enabled()) return false;
        const pages = book();
        const year = env.year(), week = env.week();
        if(!pages || !(year > 0) || !(week > 0)) return false;
        const before = pages.log.length;
        if(year % 2 === 1) {
            if(pages.year !== year) { pages.year = year; pages.court = false; pages.war = false; }
            const roll = key => new Rng("redraws|" + pages.salt + "|" + year + "|" + key).next();
            /* (Not in the year of a census round: every map is about to be drawn again anyway.) */
            if(!pages.court && week >= COURT_WEEK) {
                pages.court = true;
                (year % 10 === 1 ? [] : midcycle.courtRulings(statesNow(), year, roll)).forEach(found => { if(found.week >= week) pages.events.push({ year, week: found.week, stateId: found.stateId, kind: "court" }); });
            }
            if(!pages.war && week >= WAR_WEEK) {
                pages.war = true;
                const moves = year % 10 === 1 ? [] : midcycle.partyMoves(statesNow(), nationNow(), roll);
                const taken = new Set(pages.events.map(event => event.stateId));
                moves.filter(found => found.week >= week && !taken.has(found.stateId)).forEach(found => {
                    const at = { year: year + (found.week > 52 ? 1 : 0), week: found.week > 52 ? found.week - 52 : found.week };
                    pages.events.push({ year: at.year, week: at.week, stateId: found.stateId, kind: found.kind, party: found.party, passes: found.passes !== false });
                    if(found.passes !== false && found.voidWeek !== null) {
                        const total = found.week + found.voidWeek;
                        const when = { year: year + (total > 52 ? 1 : 0), week: total > 52 ? total - 52 : total };
                        if(when.year === year || when.week <= LAST_VOID_WEEK) pages.events.push({ year: when.year, week: when.week, stateId: found.stateId, kind: "void", party: found.party });
                    }
                });
            }
        }
        carryOut(pages, year, week);
        return pages.log.length > before;
    };

    return {
        weekly,
        /* What has happened between censuses in this save: [{ year, week, stateId, kind, party, result }]. */
        log: () => { const pages = book(); return pages ? pages.log.slice() : []; },
        /* (for tests and tuning: what is still to come, and a way to put something on the calendar by hand –
           { year, week, stateId, kind, party, passes }) */
        pending: () => { const pages = book(); return pages ? pages.events.slice() : []; },
        schedule: event => { const pages = book(); if(!pages || !event || !event.stateId || !event.kind) return false; pages.events.push(Object.assign({ year: env.year(), week: env.week(), passes: true }, event)); return true; },
        statesNow, nationNow
    };
};

module.exports = { createRedraws, COURT_WEEK, WAR_WEEK };
