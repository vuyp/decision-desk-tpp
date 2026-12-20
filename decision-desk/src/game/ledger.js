/* Decision Desk – game/ledger.js
   A small history of county-level results, kept in the save file.

   The game archives every election at state and district level, but county results only survive until the
   next election overwrites them. To compare a county with "last time", the mod notes down each statewide
   contest's county results when they are generated: Democratic votes, Republican votes and total, per county.
   Only the three most recent results per seat are kept, so the save grows by a few hundred kilobytes at most.

   Stored (inside the mod's own save-data object) as:
     { v: 1,
       names: { FL: ["Alachua County", …] },                    county order, once per state
       seats: { "president|FL": [ { y, d: […], r: […], t: […], dn, rn }, … ],   newest first
                "usSenate|FL|3": […], "governor|FL": […] } }

   Since v1.1 two more things are noted down at each general election, for the expectation model behind the
   upsets and WAR (analysis/model.js). Saves from v1.0 simply do not have them yet:

       makeup: { "2030": { st: { FL: [dem, rep] },                      party registration (shares of registered
                           usHouse: { FL: [[dem, rep], …] },             voters) of every state and district as it
                           stateHouse: { FL: […] }, stateSenate: {…} } } was – district lines get redrawn
       polls:  { "2030": { "usSenate|FL": [margin, polls], … } }         the final polling average of each
                                                                         statewide race the game's pollsters surveyed

   Since v1.2 a row may also carry `bd`: the election counted by congressional district, kept so that it reads
   the same wherever and whenever it is shown (analysis/bydistrict.js, "counts that are kept").

   Since v1.3 a row may be marked `ro: 1`: the runoff of that year's election, where a mod holds one (a general
   election nobody won outright, in a state that then votes again). It is kept beside the first round, never
   in its place: every comparison with "last time" is with the election in which everybody stood.

   The game is reached only through `env`; the store is handed in by the caller. */

"use strict";

const { makeRecord } = require("../analysis/records.js");
const bydistrict = require("../analysis/bydistrict.js");
const baconator = require("../compat/baconator.js");

const KEEP = 3;
/* How many election years of make-up and polling are kept: the game holds some election every year, and a
   career is every race a candidate ran, so more than a lifetime – about a kilobyte of save file per year
   for polls and five for make-up. (Thirty until v1.4.1: a member's first races dropped out of their record
   as the save went on.) */
const KEEP_YEARS = 120;
/* The final polling average is taken over this many weeks up to the last poll. */
const POLL_WEEKS = 6;
const POLLED_OFFICES = ["president", "usSenate", "governor"];
const DISTRICT_LISTS = { usHouse: "usHouseDistricts", stateHouse: "stateHDistricts", stateSenate: "stateSDistricts" };
const SOURCES = [
    { office: "president", global: "electNightP" },
    { office: "usSenate", global: "electNightUSS" },
    { office: "governor", global: "electNightG" }
];

const emptyStore = () => ({ v: 1, names: {}, seats: {} });
const validStore = store => store && typeof store === "object" && store.v === 1 && store.names && store.seats;

const seatKey = (office, stateId, klass) => office + "|" + stateId + (office === "usSenate" ? "|" + (klass || 0) : "");

/* County-by-county D / R / total for one general-election race, or null if it is not one. */
const snapshotRace = (office, year, race, runoff) => {
    if(!race || !Array.isArray(race.cands) || !Array.isArray(race.counties) || !race.counties.length) return null;
    const stateId = String(race.state || "").toUpperCase();
    const record = makeRecord({ office, year, stateId, cands: race.cands });
    if(!record || !(record.total > 0)) return null;
    const demName = record.dem ? record.dem.name : null;
    const repName = record.rep ? record.rep.name : null;
    const names = [];
    const d = [];
    const r = [];
    const t = [];
    race.counties.forEach(county => {
        let dem = 0;
        let rep = 0;
        let total = 0;
        (county.cands || []).forEach(cand => {
            const votes = Math.max(0, Number(cand.votes) || 0);
            total += votes;
            if(cand.name === demName) dem = votes;
            else if(cand.name === repName) rep = votes;
        });
        names.push(county.name);
        d.push(Math.round(dem));
        r.push(Math.round(rep));
        t.push(Math.round(total));
    });
    const entry = { y: Number(year), d, r, t, dn: demName || "", rn: repName || "" };
    if(runoff) entry.ro = 1;
    return { stateId, names, entry, record };
};

const sameNames = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((name, index) => name === b[index]);

const insert = (store, key, snapshot) => {
    const known = store.names[snapshot.stateId];
    if(known && !sameNames(known, snapshot.names)) {
        /* The county list changed (it never should): older rows no longer line up, so start that state afresh. */
        Object.keys(store.seats).forEach(seat => { if(seat.split("|")[1] === snapshot.stateId) delete store.seats[seat]; });
    }
    store.names[snapshot.stateId] = snapshot.names;
    const round = entry => (entry && entry.ro ? 1 : 0);
    const fresh = snapshot.entry;
    const same = entry => entry.y === fresh.y && round(entry) === round(fresh);
    const onFile = (store.seats[key] || []).find(same);
    /* The very same result noted again (a night shown a second time): the row on file stays, with whatever
       has been kept with it since. */
    if(onFile && onFile.dn === fresh.dn && onFile.rn === fresh.rn && sameNames(onFile.t, fresh.t) && sameNames(onFile.d, fresh.d) && sameNames(onFile.r, fresh.r)) return;
    const list = (store.seats[key] || []).filter(entry => !same(entry));
    list.push(fresh);
    /* Newest first; a year's first round before its runoff. */
    list.sort((a, b) => b.y - a.y || round(a) - round(b));
    const years = Array.from(new Set(list.map(entry => entry.y))).slice(0, KEEP);
    store.seats[key] = list.filter(entry => years.includes(entry.y));
};

const upper = value => String(value || "").toUpperCase();
const round4 = value => Math.round(value * 10000) / 10000;
const section = (store, name) => {
    if(!store[name] || typeof store[name] !== "object") store[name] = {};
    return store[name];
};
/* Keep the most recent KEEP_YEARS years of a by-year section. */
const prune = byYear => {
    const years = Object.keys(byYear).map(Number).filter(Number.isFinite).sort((a, b) => b - a);
    years.slice(KEEP_YEARS).forEach(year => { delete byYear[String(year)]; });
};

/* Registered Democrats and Republicans as shares of everyone registered (the rest are independents). */
const makeupPair = place => {
    const dem = Number(place && place.demPop);
    const rep = Number(place && place.repPop);
    const ind = Number(place && place.indPop);
    const total = dem + rep + (Number.isFinite(ind) ? ind : 0);
    return Number.isFinite(dem) && Number.isFinite(rep) && total > 0 ? [round4(dem / total), round4(rep / total)] : null;
};
const fromPair = pair => (Array.isArray(pair) && Number.isFinite(pair[0]) && Number.isFinite(pair[1]) ? { demPop: pair[0], repPop: pair[1], indPop: round4(Math.max(0, 1 - pair[0] - pair[1])) } : null);

const initial = value => String(value || "").trim().charAt(0).toUpperCase();
/* Which side a polled candidate stands for: their party, or for independents the party they caucus with. */
const pollSide = cand => {
    const party = initial(cand && cand.party);
    if(party === "D" || party === "R") return party;
    const caucus = initial(cand && cand.caucus);
    return caucus === "D" || caucus === "R" ? caucus : "O";
};
/* One poll's Democratic-minus-Republican margin, as a share of everyone asked (undecided included). */
const pollMargin = poll => {
    if(!poll || !Array.isArray(poll.results)) return null;
    let total = Math.max(0, Number(poll.undecided) || 0);
    let dem = null;
    let rep = null;
    poll.results.forEach(cand => {
        const votes = Math.max(0, Number(cand && cand.votes) || 0);
        total += votes;
        const side = pollSide(cand);
        if(side === "D" && (dem === null || votes > dem)) dem = votes;
        if(side === "R" && (rep === null || votes > rep)) rep = votes;
    });
    return dem !== null && rep !== null && total > 0 ? (dem - rep) / total : null;
};

/* The final polling average of every statewide general-election race of `year` among `polls` (the game's
   list of published polls). Returns Map("office|ST" -> { margin, polls }). */
const pollAverages = (polls, year) => {
    const byRace = new Map();
    (Array.isArray(polls) ? polls : []).forEach(poll => {
        if(!poll || poll.category !== "general" || Number(poll.year) !== Number(year) || !POLLED_OFFICES.includes(poll.electType)) return;
        /* (Not the polls another mod takes of a runoff, or of a special election for the state's other seat
           held the same day: they are of other contests than the one the average is for.) */
        if(poll.runoff === true || poll.special === true) return;
        const margin = pollMargin(poll);
        const week = Number(poll.week);
        if(margin === null || !Number.isFinite(week)) return;
        const key = poll.electType + "|" + upper(poll.stateID);
        if(!byRace.has(key)) byRace.set(key, []);
        byRace.get(key).push({ week, margin });
    });
    const out = new Map();
    byRace.forEach((list, key) => {
        const last = list.reduce((latest, poll) => Math.max(latest, poll.week), -Infinity);
        const recent = list.filter(poll => poll.week > last - POLL_WEEKS);
        out.set(key, { margin: recent.reduce((sum, poll) => sum + poll.margin, 0) / recent.length, polls: recent.length });
    });
    return out;
};

/* Which Senate class an archive year elected, or null. */
const senateClassOf = (env, year) => {
    const archive = env.get("usSenateArchive");
    const entry = Array.isArray(archive) ? archive.find(item => item && item.category === "general" && Number(item.year) === Number(year)) : null;
    const klass = entry ? Number(entry.senateClass) : NaN;
    return [1, 2, 3].includes(klass) ? klass : null;
};

const ledger = {
    emptyStore, validStore, seatKey, pollAverages, pollMargin,

    /* Note down the county results the game has just generated for `year`.
       liveTypes: container types generated this time (so stale containers are left alone).
       A night may hold more than tonight's own races. Left out: a race shown again, decided, on a later night
       (it was noted on its own), and a second race for the same office in a state (a special election for
       its other Senate seat: the seat's row is the regular election's). A runoff is noted as one. */
    capture(env, store, liveTypes, year) {
        if(!validStore(store)) return 0;
        let written = 0;
        SOURCES.forEach(source => {
            if(!liveTypes.includes(source.office)) return;
            const container = env.get(source.global);
            if(!container || !Array.isArray(container.elections)) return;
            const klass = source.office === "usSenate" ? senateClassOf(env, year) : null;
            const seen = new Set();
            container.elections.forEach(race => {
                if(baconator.isSettled(race)) return;
                const round = baconator.roundOf(race);
                const snapshot = snapshotRace(source.office, year, race, Boolean(round && round.stage === "generalRunoff"));
                if(!snapshot || seen.has(snapshot.stateId)) return;
                seen.add(snapshot.stateId);
                insert(store, seatKey(source.office, snapshot.stateId, klass), snapshot);
                written += 1;
            });
        });
        return written;
    },

    /* Was what the game just generated a general election (as opposed to a primary)? A general-election race
       has one list of candidates; a primary has one per party. */
    isGeneral(env, liveTypes, containers) {
        return (containers || []).some(container => {
            if(!liveTypes.includes(container.type)) return false;
            const data = env.get(container.global);
            return Boolean(data && Array.isArray(data.elections) && data.elections.some(race => race && Array.isArray(race.cands)));
        });
    },

    /* Note down the party make-up of every state, and of the districts voting tonight, as it is now.
       liveTypes: container types generated this time. With `keep`, nothing already on file for the year is
       replaced; with `districtsOnly`, the states are left alone (see backfillMakeup). Returns how many
       places were noted. */
    captureMakeup(env, store, liveTypes, year, keep, districtsOnly) {
        if(!validStore(store) || !Number.isFinite(Number(year))) return 0;
        const byYear = section(store, "makeup");
        const known = Boolean(byYear[String(year)] && typeof byYear[String(year)] === "object");
        const entry = known ? byYear[String(year)] : {};
        if(!entry.st || typeof entry.st !== "object") entry.st = {};
        const home = upper(env.playerStateId());
        let written = 0;
        (env.states() || []).forEach(stats => {
            const id = upper(stats.id);
            const pair = makeupPair(stats);
            if(pair && !districtsOnly && !(keep && entry.st[id])) { entry.st[id] = pair; written += 1; }
            Object.keys(DISTRICT_LISTS).forEach(office => {
                if(!liveTypes.includes(office)) return;
                /* The game only holds legislative elections in the player's own state. */
                if(office !== "usHouse" && id !== home) return;
                if(keep && entry[office] && entry[office][id]) return;
                const list = stats[DISTRICT_LISTS[office]];
                if(!Array.isArray(list) || !list.length) return;
                const pairs = [];
                list.forEach((district, index) => {
                    const number = office === "usHouse" ? Number(district && district.district) : index + 1;
                    if(Number.isInteger(number) && number >= 1 && number <= 1000) pairs[number - 1] = makeupPair(district);
                });
                if(!entry[office] || typeof entry[office] !== "object") entry[office] = {};
                entry[office][id] = Array.from(pairs, pair2 => pair2 || null);
                written += pairs.length;
            });
        });
        if(!known && !written) return 0;                // (nothing to say of that year: no empty note)
        byYear[String(year)] = entry;
        prune(byYear);
        return written;
    },

    /* On loading a save: for elections from before the mod kept these notes, today's make-up is the best
       record there will ever be – provided the district lines they were fought on are still the lines the
       game holds. Note it down now, before the next redistricting takes it away. (A state has no lines to
       lose: where the mod has notes of an election nearer to that one than today is, the state is left to
       be read from those – analysis/seats.js.)
         records         – from collectRecords
         redistrictYears – years in which the lines were redrawn
         currentYear     – the game's year
       Returns how many election years were filled in. */
    backfillMakeup(env, store, records, redistrictYears, currentYear) {
        if(!validStore(store) || !Number.isFinite(Number(currentYear))) return 0;
        const offices = new Map();                    // election year -> the district offices that were on the ballot
        (records || []).forEach(record => {
            if(record.baseline || record.stateId === "US" || !(record.year <= currentYear)) return;
            if(!offices.has(record.year)) offices.set(record.year, new Set());
            if(DISTRICT_LISTS[record.office]) offices.get(record.year).add(record.office);
        });
        const noted = ledger.makeupYears(store);
        let filled = 0;
        Array.from(offices.keys()).sort((a, b) => b - a).slice(0, KEEP_YEARS).forEach(year => {
            const redrawnSince = (redistrictYears || []).some(redrawn => redrawn > year && redrawn <= currentYear);
            const types = redrawnSince ? [] : Array.from(offices.get(year));
            const nearer = noted.some(other => other !== year && Math.abs(other - year) < currentYear - year);
            if(ledger.captureMakeup(env, store, types, year, true, nearer) > 0) filled += 1;
        });
        return filled;
    },

    /* The election years the mod has notes of the make-up of, oldest first. */
    makeupYears(store) {
        if(!validStore(store) || !store.makeup || typeof store.makeup !== "object") return [];
        return Object.keys(store.makeup).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
    },

    /* The make-up of a state or district at the election of `year`, if it was noted down:
       { demPop, repPop, indPop } as shares, or null. */
    makeupFor(store, office, stateId, district, year) {
        if(!validStore(store) || !store.makeup) return null;
        const entry = store.makeup[String(year)];
        if(!entry) return null;
        if(DISTRICT_LISTS[office]) {
            const list = entry[office] && entry[office][upper(stateId)];
            return Array.isArray(list) && Number.isInteger(district) ? fromPair(list[district - 1]) : null;
        }
        return entry.st ? fromPair(entry.st[upper(stateId)]) : null;
    },

    /* Note down the final polling averages for the general election of `year`, from the game's published
       polls. Nothing already noted for a race is overwritten by a thinner sample. Returns how many races. */
    capturePolls(env, store, year) {
        if(!validStore(store) || !Number.isFinite(Number(year))) return 0;
        const averages = pollAverages(env.get("indPollResults"), year);
        if(!averages.size) return 0;
        const byYear = section(store, "polls");
        const entry = byYear[String(year)] && typeof byYear[String(year)] === "object" ? byYear[String(year)] : {};
        let written = 0;
        averages.forEach((average, key) => {
            const known = entry[key];
            if(Array.isArray(known) && known[1] >= average.polls) return;
            entry[key] = [round4(average.margin), average.polls];
            written += 1;
        });
        byYear[String(year)] = entry;
        prune(byYear);
        return written;
    },

    /* On loading a save (or opening the explorer): the game still lists the polls of the elections it has
       held this year. Note down the final averages of the ones that have been decided – a race that has a
       result on record – and leave the campaigns still under way alone. Returns how many races were added. */
    adoptPolls(env, store, records) {
        if(!validStore(store)) return 0;
        const polls = env.get("indPollResults");
        if(!Array.isArray(polls) || !polls.length) return 0;
        const decided = new Set();
        (records || []).forEach(record => { if(!record.baseline && POLLED_OFFICES.includes(record.office)) decided.add(record.year); });
        let written = 0;
        Array.from(new Set(polls.map(poll => Number(poll && poll.year)))).filter(year => decided.has(year)).forEach(year => {
            written += ledger.capturePolls(env, store, year);
        });
        return written;
    },

    /* The final polling average of a statewide race, if it was noted down: { margin, polls } or null. */
    pollFor(store, office, stateId, year) {
        if(!validStore(store) || !store.polls) return null;
        const entry = store.polls[String(year)];
        const pair = entry ? entry[office + "|" + upper(stateId)] : null;
        return Array.isArray(pair) && Number.isFinite(pair[0]) ? { margin: pair[0], polls: Number(pair[1]) || 0 } : null;
    },

    /* On loading a save: the game's containers still hold the last election of each kind. Work out which
       archived election each belongs to (by matching candidates) and note it down if it is not there yet,
       so the very first cycle after installing the mod already has a "last time" to compare with. */
    bootstrap(env, store, records) {
        if(!validStore(store)) return 0;
        let written = 0;
        SOURCES.forEach(source => {
            const container = env.get(source.global);
            if(!container || !Array.isArray(container.elections)) return;
            container.elections.forEach(race => {
                if(!race || !Array.isArray(race.cands) || !Array.isArray(race.counties)) return;
                if(!race.cands.some(cand => Number(cand.votes) > 0)) return;
                const stateId = String(race.state || "").toUpperCase();
                const names = race.cands.map(cand => cand.name).sort().join("|");
                const match = records.filter(record => record.office === source.office && record.stateId === stateId && !record.baseline
                    && record.cands.map(cand => cand.name).sort().join("|") === names).sort((a, b) => b.year - a.year)[0];
                if(!match) return;
                const key = seatKey(source.office, stateId, match.klass);
                if((store.seats[key] || []).some(entry => entry.y === match.year)) return;
                const snapshot = snapshotRace(source.office, match.year, race);
                if(!snapshot) return;
                insert(store, key, snapshot);
                written += 1;
            });
        });
        return written;
    },

    /* The row that holds a race's county results: the election the game's own race is, among the seats of
       its office in its state (a state has two Senate seats; the newest election wins). Null if none does. */
    entryForRace(store, office, race) {
        if(!validStore(store) || !race) return null;
        const stateId = upper(race.state);
        let found = null;
        Object.keys(store.seats).forEach(key => {
            const parts = key.split("|");
            if(parts[0] !== office || parts[1] !== stateId) return;
            (store.seats[key] || []).forEach(entry => { if(entry && (!found || entry.y > found.y) && bydistrict.sameElection(entry, race)) found = entry; });
        });
        return found;
    },

    /* Count by district every statewide race the game holds whose county results are on file – on the lines
       it was held on – and keep each count in its row. Done when the game generates an election and when a
       save is loaded, so that the count is made with the counties and districts as they were at the election
       (or, for a save from before v1.2, as they are when it is first loaded).
         atlas   – the district maps (game/atlas.js)
         budget  – milliseconds to spend at a go
         pass    – cursor owned by this run, never written to the save
       Only states whose map is on file and in step with the game are counted. A state waiting
       for a map will be visited again when the surveyor reports that the map is ready.
       Returns the number of races left to check. */
    keepCounts(env, store, atlas, budget, pass = {}) {
        if(!validStore(store) || !atlas || typeof atlas.planKey !== "function" || typeof atlas.settled !== "function") return 0;
        const lists = SOURCES.map(source => env.get(source.global)?.elections);
        if(pass.store !== store || lists.some((list, i) => list !== pass.lists[i] || list?.length !== pass.lengths[i])) {
            pass.store = store;
            pass.lists = lists;
            pass.lengths = lists.map(list => list?.length);
            pass.jobs = [];
            pass.index = 0;
            lists.forEach((list, i) => {
                if(Array.isArray(list)) list.forEach((_, index) => pass.jobs.push({ list, index, office: SOURCES[i].office }));
            });
        }
        // Resume at the next race. On slower machines, rechecking even the
        // finished races can use up the entire time allowance.
        const started = Date.now(), first = pass.index;
        while(pass.index < pass.jobs.length) {
            if(pass.index > first && Number.isFinite(budget) && Date.now() - started >= budget) break;
            const { list, index, office } = pass.jobs[pass.index++];
            const race = list[index];
            if(!race || !Array.isArray(race.cands) || !Array.isArray(race.counties) || !race.counties.length) continue;
            const stateId = upper(race.state);
            const entry = ledger.entryForRace(store, office, race);
            if(!entry || !atlas.settled(stateId)) continue;
            const lines = atlas.linesAt(stateId, entry.y);
            if(lines) bydistrict.raceByDistrict(atlas, stateId, race, entry, lines);
        }
        return pass.jobs.length - pass.index;
    },

    /* Rows for the county view of the explorer: every county of every state that voted for `office` in `year`,
       with the same seat's previous result and the last presidential result in the county (when known). */
    countyRows(store, office, year) {
        if(!validStore(store)) return [];
        const rows = [];
        Object.keys(store.seats).forEach(key => {
            const [keyOffice, stateId] = key.split("|");
            if(keyOffice !== office) return;
            const list = store.seats[key];
            const position = list.findIndex(entry => entry.y === year);
            if(position === -1) return;
            const now = list[position];
            const prev = list.slice(position + 1).find(entry => entry.y < year) || null;
            const presidential = (store.seats[seatKey("president", stateId)] || []).find(entry => entry.y < year) || null;
            const names = store.names[stateId] || [];
            /* A margin only means something when a Democrat faced a Republican (top-two primaries can send two
               candidates of one party to the general election). */
            const twoSided = entry => Boolean(entry && entry.dn && entry.rn);
            names.forEach((county, index) => {
                const at = entry => (entry && entry.t.length === names.length ? { year: entry.y, d: entry.d[index], r: entry.r[index], t: entry.t[index], twoSided: twoSided(entry) } : null);
                rows.push({ stateId, county, d: now.d[index], r: now.r[index], t: now.t[index], twoSided: twoSided(now), prev: at(prev), pres: at(presidential) });
            });
        });
        return rows;
    },

    /* Does the ledger hold county results for this office and year? */
    hasYear(store, office, year) {
        return validStore(store) && Object.keys(store.seats).some(key => key.split("|")[0] === office && store.seats[key].some(entry => entry.y === year));
    },

    /* For the Desk's live "completed counties" comparison: the last time this office was on the ballot in the
       state before `year`. Returns { label, byName: Map(county -> { d, r, t }) } or null. */
    baselineFor(store, office, stateId, year, klass) {
        if(!validStore(store)) return null;
        const names = store.names[stateId];
        if(!names) return null;
        let entry = null;
        if(office === "usSenate") {
            /* Either seat's last election will do as a yardstick; prefer the same seat. */
            const own = (store.seats[seatKey(office, stateId, klass)] || []).find(item => item.y < year);
            const any = Object.keys(store.seats).filter(key => key.startsWith("usSenate|" + stateId + "|"))
                .map(key => store.seats[key].find(item => item.y < year)).filter(Boolean).sort((a, b) => b.y - a.y)[0];
            entry = own || any || null;
        } else {
            entry = (store.seats[seatKey(office, stateId)] || []).find(item => item.y < year) || null;
        }
        const contest = { president: "presidential vote", usSenate: "Senate race", governor: "governor's race" };
        let label = entry ? "the " + entry.y + " " + contest[office] : "";
        if(!entry && office !== "president") {
            /* No earlier result for this office on file: the last presidential vote is the next best yardstick. */
            entry = (store.seats[seatKey("president", stateId)] || []).find(item => item.y < year) || null;
            if(entry) label = "the " + entry.y + " presidential vote";
        }
        if(!entry || entry.t.length !== names.length || !entry.dn || !entry.rn) return null;
        const byName = new Map(names.map((name, index) => [name, { d: entry.d[index], r: entry.r[index], t: entry.t[index] }]));
        return { label, year: entry.y, byName };
    }
};

module.exports = ledger;
