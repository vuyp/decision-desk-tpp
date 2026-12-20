/* Decision Desk – game/forecast.js
   The ratings: what the raters know of the races to come, week by week, and what they make of it.

   Every week of a campaign each November race still ahead is read as it will be read on its eve
   (analysis/eve.js, through the model of the save's elections):

     the seat        its party make-up, its last presidential vote and its incumbent, by what the save's own
                     earlier elections say such things are worth
     the candidates  how far each has run ahead of, or behind, their party before – the sitting member's
                     record from the start, the challenger's once the game's lists are the coming election's
     the polls       the game's own, of the presidency, the Senate and the governors, from the week they begin
     the year        how the polled races are running against their seats: the mood of the year, which the
                     races nobody polls (the House) share

   and the raters (engine/raters.js) publish on their own calendars. The ratings are kept in the save:

     { v: 1, cycles: { "2046": {
         seats: { usHouse: ["AL-1", …], usSenate: ["AL", …], governor: […], president: […] },
         r:     { cook: { usHouse: [rating | null, …], … }, sabato: { … }, ie: { … } },
         b:     { cook: { usHouse: "0010…", … }, … } – was the seat open when the rater last rated it
         log:   [[stamp (year * 100 + week), rater (index), office (index), seat (index), from (9 = none), to], …],
         at:    stamp of the last week looked at,
         res:   { usHouse: "DR.D…", … } once the election is held: who won each seat ("." – nobody's)
         wait:  1 while a runoff of it is still to come (its seat is "." until then)
     } } }

   Each retained cycle keeps its changes, public candidate names and results.
   Older saves without ballot details still supply whatever they recorded.

   The game is reached only through `env`; the stores are handed in by the caller. */

"use strict";

const raters = require("../engine/raters.js");
const { collectRecords, redrawnBetween } = require("../analysis/records.js");
const shifts = require("../analysis/shifts.js");
const { buildModel, featuresOf } = require("../analysis/model.js");
const seatLookups = require("../analysis/seats.js");

const OFFICES = raters.OFFICES;
const POLLED = ["president", "usSenate", "governor"];
/* Keep the full change log for every retained cycle. Only temporary
   modelling inputs expire early. */
const KEEP_CYCLES = 4;
const KEEP_FINALS = 24;
const NONE = 9;
/* The week from which the game's lists of candidates are the coming election's (its primaries are in). */
const LISTS_WEEK = 20;
/* How much less a poll says for every week still to go. */
const POLL_DRIFT = 0.0013;
/* The last week of the year after an election in which a runoff of it is still waited for. */
const RUNOFF_WAIT = 12;

const emptyStore = () => ({ v: 1, cycles: {} });
const validStore = store => Boolean(store) && typeof store === "object" && store.v === 1 && store.cycles && typeof store.cycles === "object";

const letter = value => { const first = String(value || "").trim().charAt(0).toUpperCase(); return first === "D" || first === "R" ? first : "O"; };
const upper = value => String(value || "").toUpperCase();
const nameOf = character => (Array.isArray(character) ? String(character[4] || "").trim() + " " + String(character[5] || "").trim() : "").trim();
const stampOf = (year, week) => year * 100 + week;

/* given = { env, ledger, ledgerStore(), store() (the ratings', or null with no game loaded), log(message, error) } */
const createForecast = given => {
    const { env, ledger } = given;
    const log = given.log || (() => {});
    const listeners = [];
    const emit = (event, detail) => listeners.slice().forEach(listener => { try { listener(event, detail); } catch(error) { log("a ratings listener failed", error); } });
    /* What has been worked out about the seats of a cycle, until something they rest on changes. */
    let cache = { stamp: "", cycles: new Map(), data: null, model: null };

    const storeOf = () => { try { return given.store(); } catch(error) { return null; } };

    /* ---------- the seats of an election ---------- */

    /* Which Senate class is elected in `year`: the classes take turns, and the archive says whose turn it was. */
    const senateClass = year => {
        const archive = env.get("usSenateArchive");
        const known = (Array.isArray(archive) ? archive : []).filter(item => item && item.category === "general" && [1, 2, 3].includes(Number(item.senateClass)) && (year - Number(item.year)) % 2 === 0)
            .sort((a, b) => Math.abs(year - a.year) - Math.abs(year - b.year))[0];
        const from = known ? { year: Number(known.year), klass: Number(known.senateClass) } : { year: 2024, klass: 1 };
        return ((((from.klass - 1 + (year - from.year) / 2) % 3) + 3) % 3) + 1;
    };
    const governorUp = (stats, year) => {
        const info = stats && stats.electInfo && stats.electInfo.governor;
        const length = info ? Number(info.termLength) : NaN, ref = info ? Number(info.electRef) : NaN;
        return Number.isFinite(length) && length > 0 && Number.isFinite(ref) && (((year - ref) % length) + length) % length === 0;
    };
    const holderOf = character => (Array.isArray(character) ? { name: nameOf(character), party: letter(character[0]), id: character[111] } : null);

    /* Who stands as an independent in the elections of `cycle`: the game gives an independent the party they
       caucus with, and only the archive of the primaries says which of its candidates they are. */
    const independentsOf = cycle => {
        const ids = new Set();
        ["usHouseArchive", "usSenateArchive", "allGovArchive"].forEach(name => (Array.isArray(env.get(name)) ? env.get(name) : []).forEach(entry => {
            if(!entry || entry.category !== "primary" || Number(entry.year) !== cycle || !Array.isArray(entry.elections)) return;
            entry.elections.forEach(race => (race && Array.isArray(race.ind) ? race.ind : []).forEach(cand => { if(cand && cand.id !== undefined && cand.id !== null) ids.add(cand.id); }));
        }));
        return ids;
    };

    /* The game's lists of candidates, once they are the coming election's: Map(seat key → [{ name, party (the
       side they stand for), independent, incumbent, id }]) per office – or null while they still hold the
       last one's. */
    const listsFor = (cycle, year, week) => {
        if(year !== cycle || week < LISTS_WEEK || week > raters.ELECTION_WEEK) return null;
        const polls = env.get("indPollResults");
        if(!(Array.isArray(polls) && polls.some(poll => poll && poll.category === "general" && Number(poll.year) === cycle))) return null;
        const independents = independentsOf(cycle);
        const entryOf = item => (item && Array.isArray(item.candidate) ? { name: nameOf(item.candidate), party: letter(item.candidate[0]), independent: independents.has(item.candidate[111]), incumbent: item.incumbent === true, id: item.candidate[111] } : null);
        const stateOfRace = race => { const first = (race || []).find(item => item && Array.isArray(item.candidate)); return first ? upper(first.candidate[127]) : ""; };
        const out = { usSenate: new Map(), governor: new Map(), usHouse: new Map(), president: null };
        (Array.isArray(env.get("usSenateCands")) ? env.get("usSenateCands") : []).forEach(race => { const id = stateOfRace(race); if(id) out.usSenate.set(id, race.map(entryOf).filter(Boolean)); });
        [env.get("allGovCands"), env.get("governorCands")].forEach(list => (Array.isArray(list) ? list : []).forEach(race => { const id = stateOfRace(race); if(id && !out.governor.has(id)) out.governor.set(id, (Array.isArray(race) ? race : []).map(entryOf).filter(Boolean)); }));
        const holders = Array.isArray(env.get("usHouse")) ? env.get("usHouse") : [];
        (Array.isArray(env.get("usHouseCands")) ? env.get("usHouseCands") : []).forEach((race, at) => {
            const first = (race || []).find(item => item && Array.isArray(item.candidate));
            if(!first) return;
            // Reapportionment changes the order of the ballot before it
            // changes the sitting delegation. Their array indices need not
            // correspond, even for two people from the same state.
            const state = upper(first.candidate[127]);
            const numbers = race.map(x => x?.candidate).filter(c => Array.isArray(c) && upper(c[127]) === state)
                .map(c => Number(c[154])).filter(n => Number.isInteger(n) && n>0);
            const number = numbers.length && numbers.every(n => n===numbers[0]) ? numbers[0] :
                (upper(holders[at]?.[127])===state ? Number(holders[at]?.[154]) : numbers[0]);
            if(number>0 && !out.usHouse.has(state+"-"+number))out.usHouse.set(state+"-"+number, race.map(entryOf).filter(Boolean));
        });
        const nominee = name => { const list = env.get(name); return Array.isArray(list) && list.length === 1 && Array.isArray(list[0]) ? { name: nameOf(list[0]), party: letter(list[0][0]), incumbent: false, id: list[0][111] } : null; };
        const dem = nominee("presidentDemCands"), rep = nominee("presidentRepCands");
        if(dem && rep) out.president = [dem, rep];
        return out;
    };

    /* The side a race is certain to go to: the only one that stands in it – a candidate nobody opposes, two of
       a party out of a top-two primary, a nominee against an independent of their own side. Otherwise null. */
    const onlySide = cands => (Array.isArray(cands) && cands.length && (cands[0].party === "D" || cands[0].party === "R") && cands.every(cand => cand.party === cands[0].party) ? cands[0].party : null);

    /* Every seat a November election of `cycle` fills, as far as the game says today:
       { office: [{ key, office, stateId, district, klass, holder: { name, party } | null, cands, open, only }] } */
    const seatsOf = (cycle, year, week, records) => {
        const lists = listsFor(cycle, year, week);
        const out = { president: [], usSenate: [], governor: [], usHouse: [] };
        const states = env.states();
        const byState = new Map(states.map(stats => [upper(stats.id), stats]));
        const candsOf = (office, key) => (lists && lists[office] && lists[office].has(key) ? lists[office].get(key) : null);
        const seat = (office, key, stateId, district, klass, holder, cands, open) => ({ key, office, stateId, district, klass, holder, cands, open: cands ? !cands.some(cand => cand.incumbent) : Boolean(open), only: office === "president" ? null : onlySide(cands) });
        if(cycle % 4 === 0) env.stateIds.forEach(id => { if(byState.has(id) || id === "DC") out.president.push(seat("president", id, id, null, null, null, lists ? lists.president : null, true)); });
        if(cycle % 2 === 0) {
            const klass = senateClass(cycle);
            (Array.isArray(env.get("usSenate" + klass + "Array")) ? env.get("usSenate" + klass + "Array") : []).forEach(character => {
                const id = upper(character && character[127]);
                if(id && byState.has(id)) out.usSenate.push(seat("usSenate", id, id, null, klass, holderOf(character), candsOf("usSenate", id), false));
            });
            const house = Array.isArray(env.get("usHouse")) ? env.get("usHouse") : [];
            const sitting = new Map(house.filter(Array.isArray).map(character => [upper(character[127]) + "-" + Number(character[154]), character]));
            states.forEach(stats => {
                const id = upper(stats.id);
                (Array.isArray(stats.usHouseDistricts) ? stats.usHouseDistricts : []).forEach((district, at) => {
                    const number = Number(district && district.district) || at + 1;
                    const key = id + "-" + number;
                    out.usHouse.push(seat("usHouse", key, id, number, null, holderOf(sitting.get(key)), candsOf("usHouse", key), !sitting.has(key)));
                });
            });
        }
        const governors = Array.isArray(env.get("allGovernors")) ? env.get("allGovernors") : [];
        states.forEach(stats => {
            const id = upper(stats.id);
            /* (the game keeps a governor's calendar for the District of Columbia too: it has no governor) */
            if(id === "DC" || !governorUp(stats, cycle)) return;
            const holder = holderOf(governors.find(character => Array.isArray(character) && upper(character[127]) === id));
            /* (A governor at the limit of their terms cannot stand again: the last elections say how many they have had.) */
            const limit = Number(stats.electInfo.governor.termLimit);
            const won = records.filter(record => record.office === "governor" && record.stateId === id && !record.special && record.winner).sort((a, b) => b.year - a.year);
            let terms = 0;
            while(holder && terms < won.length && won[terms].winner.name === holder.name) terms += 1;
            out.governor.push(seat("governor", id, id, null, null, holder, candsOf("governor", id), Number.isFinite(limit) && limit > 0 && terms >= limit));
        });
        return out;
    };

    /* A seat as the expectation model wants a race: a record without a result. */
    const pendingOf = (seat, cycle) => {
        const side = party => (seat.cands ? seat.cands.some(cand => cand.party === party && cand.incumbent) : !seat.open && Boolean(seat.holder) && seat.holder.party === party);
        return { office: seat.office, year: cycle, stateId: seat.stateId, district: seat.district, klass: seat.klass, baseline: false, special: false, runoff: false, margin: null,
            dem: { incumbent: side("D") }, rep: { incumbent: side("R") } };
    };

    /* ---------- what the save's elections say ---------- */

    /* Who stands for a side in a race still to come, as the model knows people: the game's id for them. Until
       the lists are in, the sitting member – nobody knows the challenger. */
    const bearerOf = (seat, party) => {
        let found = null;
        if(seat.cands) {
            const own = seat.cands.filter(cand => cand.party === party);
            found = own.find(cand => cand.incumbent) || own.find(cand => !cand.independent) || own[0] || null;
        } else if(!seat.open && seat.holder && seat.holder.party === party) found = seat.holder;
        return found && found.id !== undefined && found.id !== null && found.id !== "" ? "id:" + found.id : null;
    };

    /* The save's elections, read once and again when another has been held – or a runoff of the last one,
       whose result a mod writes over the first round's. */
    const dataNow = () => {
        const archive = name => {
            const list = env.get(name);
            if(!Array.isArray(list)) return "0";
            let last = null;
            list.forEach(entry => { if(entry && entry.category === "general" && (!last || Number(entry.year) >= Number(last.year))) last = entry; });
            let waiting = 0, held = 0;
            if(last && Array.isArray(last.elections)) last.elections.forEach(race => { if(race && race.runoff === true) held += 1; else if(race && race.pcRunoff === true) waiting += 1; });
            return list.length + (waiting || held ? ":" + waiting + ":" + held : "");
        };
        const stamp = [env.playerId ? env.playerId() : "", archive("usHouseArchive"), archive("usSenateArchive"), archive("allGovArchive"), archive("governorArchive"), archive("presidentArchive")].join("|");
        if(cache.stamp !== stamp || !cache.data) {
            const data = collectRecords(env);
            data.index = shifts.buildIndex(data.records);
            cache = { stamp, cycles: new Map(), data, model: null };
        }
        return cache.data;
    };
    /* … and what they say such things are worth (analysis/model.js): fitted once for as long as they stand. */
    const modelNow = () => {
        const data = dataNow();
        if(!cache.model) {
            const look = seatLookups.lookups({ env, ledger, store: given.ledgerStore ? given.ledgerStore() : null, data });
            cache.model = buildModel(data, { lean: look.leanOf, presLean: look.presLeanOf, presLeanBefore: look.presLeanBeforeOf, poll: look.pollOf });
        }
        return cache.model;
    };

    /* The seats of a cycle as the game stands this week, each with what the model is asked about it. */
    const groundFor = (cycle, year, week) => {
        const data = dataNow();
        const stamp = stampOf(year, week);
        const had = cache.cycles.get(cycle);
        if(had && had.stamp === stamp) return had;
        const seats = seatsOf(cycle, year, week, data.records);
        const all = [].concat(...OFFICES.map(office => seats[office]));
        const pending = new Map(all.map(seat => [seat, pendingOf(seat, cycle)]));
        const look = seatLookups.lookups({ env, ledger, store: given.ledgerStore ? given.ledgerStore() : null, data, ahead: Array.from(pending.values()) });
        const context = { lean: look.leanOf, presLean: look.presLeanOf, presLeanBefore: look.presLeanBeforeOf };
        all.forEach(seat => {
            const record = pending.get(seat);
            seat.target = { record, family: seat.office, year: cycle, f: featuresOf(record, context), dem: bearerOf(seat, "D"), rep: bearerOf(seat, "R"), poll: null };
            /* (the side of a sitting member who runs again, and whether the lines are still the ones that
               elected them: engine/raters.js) */
            seat.member = record.dem.incumbent !== record.rep.incumbent ? (record.dem.incumbent ? "D" : "R") : null;
            seat.redrawn = seat.office === "usHouse" && redrawnBetween(data, record, cycle - 2, cycle);
        });
        const ground = { cycle, stamp, seats };
        cache.cycles.set(cycle, ground);
        return ground;
    };

    /* The White House in the campaign of `cycle`, as the game has it today (analysis/model.js: whiteHouse): its
       president and – once anybody runs for the party's nomination – whether the president is one of them. */
    const houseFor = cycle => {
        const model = modelNow();
        const president = env.get("usPresident");
        const side = Array.isArray(president) ? letter(president[0]) : null;
        if(side !== "D" && side !== "R") return model.house(cycle);
        let standing = null;
        if(cycle % 4 === 0) {
            const field = env.get(side === "D" ? "presidentDemCands" : "presidentRepCands");
            const running = (Array.isArray(field) ? field : []).map(item => (Array.isArray(item) ? item : item && Array.isArray(item.candidate) ? item.candidate : null)).filter(Boolean);
            if(running.length) standing = running.some(person => person[111] === president[111]);
        }
        return model.house(cycle, { side, name: nameOf(president), standing });
    };

    /* ---------- the evidence of a week ---------- */

    /* What is known of each seat this week, per office: [{ key, base, margin, sigma, odds, tails, polled, poll,
       only, holder, redrawn, open }] – margin: the expectation (D − R), base: the seat and its candidates in an
       average year; sigma: the doubt there will be on the eve (the raters'), odds: the doubt there is today. */
    const evidence = (ground, year, week) => {
        const cycle = ground.cycle;
        const polls = year === cycle ? ledger.pollAverages(env.get("indPollResults"), cycle) : new Map();
        const left = Math.max(0, (cycle - year) * 52 + raters.ELECTION_WEEK - week);
        const targets = [];
        OFFICES.forEach(office => ground.seats[office].forEach(seat => {
            if(seat.only) return;
            seat.target.poll = POLLED.includes(office) ? polls.get(office + "|" + seat.stateId) || null : null;
            targets.push(seat.target);
        }));
        let house;
        try { house = houseFor(cycle); } catch(error) { house = undefined; log("could not read the White House", error); }
        const found = modelNow().ahead(cycle, targets, house === undefined ? { drift: POLL_DRIFT * left } : { drift: POLL_DRIFT * left, house });
        const out = {};
        OFFICES.forEach(office => {
            out[office] = [];
            ground.seats[office].forEach(seat => {
                /* (a race only one side stands in is no question of margins) */
                if(seat.only) { out[office].push({ key: seat.key, base: null, margin: null, sigma: null, polled: false, poll: null, only: seat.only, open: seat.open }); return; }
                const outlook = found.races.get(seat.target);
                if(!outlook) return;
                out[office].push({ key: seat.key, base: outlook.base, margin: outlook.margin, sigma: outlook.settled, odds: outlook.sigma, tails: outlook.tails, parts: outlook.parts,
                    polled: Boolean(outlook.poll), poll: outlook.poll, holder: seat.member, redrawn: seat.redrawn, open: seat.open });
            });
        });
        out.said = found.said;
        out.house = house || null;
        return out;
    };

    /* ---------- the raters' week ---------- */

    const seedOf = cycle => String(env.playerId ? env.playerId() : "") + "|" + cycle;
    const blankCycle = () => ({ seats: {}, r: {}, log: [], at: 0, res: null });

    /* The elections ahead that are being rated in a given week: this year's until it is held, and next year's. */
    const cyclesAt = (year, week) => (week <= raters.ELECTION_WEEK ? [year, year + 1] : [year + 1]);

    /* Bring the ratings up to the game's week. Returns the changes made: [{ cycle, rater, office, key, from, to }]. */
    const update = () => {
        const store = storeOf();
        if(!validStore(store)) return [];
        const year = env.year(), week = env.week();
        if(!(year > 0) || !(week > 0)) return [];
        const stamp = stampOf(year, week);
        const changes = [];
        closeHeld(store, year, week);
        cyclesAt(year, week).forEach(cycle => {
            let ground;
            try { ground = groundFor(cycle, year, week); } catch(error) { log("could not look at the races of " + cycle, error); return; }
            if(!OFFICES.some(office => ground.seats[office].length)) return;
            const entry = store.cycles[cycle] && typeof store.cycles[cycle] === "object" ? store.cycles[cycle] : (store.cycles[cycle] = blankCycle());
            if(entry.res || entry.at >= stamp) return;
            const seen = evidence(ground, year, week);
            OFFICES.forEach((office, officeIndex) => {
                const keys = ground.seats[office].map(seat => seat.key);
                const place = new Map(keys.map((key, at) => [key, at]));
                const open = ground.seats[office].map(seat => (seat.open ? "1" : "0")).join("");
                if(!entry.b || typeof entry.b !== "object") entry.b = {};
                /* (Seats that are no longer the ones rated – the lines were redrawn – are rated afresh.) */
                const same = Array.isArray(entry.seats[office]) && entry.seats[office].length === keys.length && entry.seats[office].every((key, at) => key === keys[at]);
                if(!same && entry.seats[office]) {
                    // An index in an older log belongs to the old ordering.
                    for(const row of entry.log) if(row[2] === officeIndex) {
                        const id = row[6] || entry.seats[office][row[3]];
                        row[3] = place.has(id) ? place.get(id) : -1;
                        if(row[3] === -1 && id) row[6] = id;
                    }
                }
                if(cycle === year && week >= LISTS_WEEK && office !== "president") {
                    // Keep only public names, IDs and flags, never character arrays.
                    // Past races must not pick up a later incumbent from the roster.
                    if(!entry.ballot) entry.ballot = {};
                    const pack = c => c && [c.id, c.name, c.party, +!!c.incumbent, +!!c.independent];
                    if(ground.seats[office].some(s => s.cands?.length)) {
                        entry.ballot[office] = Object.fromEntries(ground.seats[office].map(s =>
                            [s.key, [pack(s.holder), s.cands?.map(pack) || null, +!!s.open]]));
                    }
                }
                if(!same) { entry.seats[office] = keys; raters.RATERS.forEach(rater => { if(entry.r[rater.id]) delete entry.r[rater.id][office]; if(entry.b[rater.id]) delete entry.b[rater.id][office]; }); }
                raters.RATERS.forEach((rater, raterIndex) => {
                    if(!entry.r[rater.id]) entry.r[rater.id] = {};
                    if(!entry.b[rater.id]) entry.b[rater.id] = {};
                    const list = Array.isArray(entry.r[rater.id][office]) && entry.r[rater.id][office].length === keys.length ? entry.r[rater.id][office] : keys.map(() => null);
                    const held = {};
                    keys.forEach((key, at) => { if(list[at] !== null && list[at] !== undefined) held[key] = list[at]; });
                    /* (a seat that has come open since this rater last rated it – or is open no longer – is another race) */
                    const based = entry.b[rater.id][office];
                    const races = typeof based === "string" && based.length === keys.length
                        ? seen[office].map(item => (based.charAt(place.get(item.key)) !== open.charAt(place.get(item.key)) ? Object.assign({}, item, { fresh: true }) : item)) : seen[office];
                    const result = raters.publish(rater, office, races, held, { cycle, year, week, seed: seedOf(cycle), catchUp: !entry.at });
                    if(result.published) entry.b[rater.id][office] = open;
                    entry.r[rater.id][office] = keys.map(key => (Object.prototype.hasOwnProperty.call(result.ratings, key) ? result.ratings[key] : null));
                    result.changes.forEach(change => {
                        const at = keys.indexOf(change.key);
                        /* (a first rating is not a change: the log is of moves) */
                        if(change.from !== null) entry.log.push([stamp, raterIndex, officeIndex, at, change.from, change.to]);
                        changes.push({ cycle, rater: rater.id, office, key: change.key, from: change.from, to: change.to });
                    });
                });
            });
            entry.at = stamp;
        });
        prune(store, year);
        if(changes.length) emit("changes", changes);
        return changes;
    };

    /* An election that has been held: its results are put beside the last ratings, and the cycle is closed.
       A race that has gone to a runoff has no winner yet: its place is filled in once the runoff is held. */
    const closeHeld = (store, year, week) => {
        Object.keys(store.cycles).forEach(name => {
            const cycle = Number(name), entry = store.cycles[name];
            if(!entry || (entry.res && !entry.wait) || !(cycle < year || (cycle === year && week > raters.ELECTION_WEEK))) return;
            let records;
            try { records = dataNow().records.filter(record => record.year === cycle && !record.baseline && !record.special); } catch(error) { return; }
            if(!records.length) return;
            const res = {};
            let waiting = false;
            OFFICES.forEach(office => {
                const won = new Map(), open = new Set();
                records.filter(record => record.office === office && record.stateId !== "US").forEach(record => {
                    const key = office === "usHouse" ? record.stateId + "-" + record.district : record.stateId;
                    if(record.runoff === "pending") { open.add(key); return; }
                    /* (a runoff's winner is the seat's; otherwise the election's own) */
                    if(!won.has(key) || record.runoff === true) won.set(key, record.winnerSide === "D" || record.winnerSide === "R" ? record.winnerSide : ".");
                });
                res[office] = (entry.seats[office] || []).map(key => { if(!won.has(key) && open.has(key)) waiting = true; return won.get(key) || "."; }).join("");
            });
            entry.res = res;
            /* (a runoff is held within weeks; one that never is leaves the seat nobody's) */
            if(waiting && (year === cycle || (year === cycle + 1 && week <= RUNOFF_WAIT))) entry.wait = 1; else delete entry.wait;
            cache.cycles.delete(cycle);
        });
    };

    const prune = (store, year) => {
        let kept = 0;
        Object.keys(store.cycles).map(Number).sort((a, b) => b - a).forEach(cycle => {
            const entry = store.cycles[cycle];
            /* (nothing is kept of an election so far ahead that it is no longer rated – a save loaded at an
               earlier date – nor of one never held) */
            if(!entry || cycle > year + 1 || kept >= KEEP_FINALS || (kept >= KEEP_CYCLES && !entry.res)) { delete store.cycles[cycle]; return; }
            if(kept >= KEEP_CYCLES) delete entry.b;
            kept += 1;
        });
    };

    /* ---------- what the pages ask ---------- */

    const ratedCycles = () => { const store = storeOf(); return validStore(store) ? Object.keys(store.cycles).map(Number).filter(cycle => OFFICES.some(office => (store.cycles[cycle].seats[office] || []).length)).sort((a, b) => b - a) : []; };

    /* One seat's ratings: { cook, sabato, ie } (each a rating or null), or null if it is not rated. */
    const ratingOf = (cycle, office, key) => {
        const store = storeOf();
        const entry = validStore(store) ? store.cycles[cycle] : null;
        const at = entry && Array.isArray(entry.seats[office]) ? entry.seats[office].indexOf(key) : -1;
        if(at === -1) return null;
        const out = {};
        let any = false;
        raters.RATERS.forEach(rater => {
            const list = entry.r[rater.id] && entry.r[rater.id][office];
            out[rater.id] = Array.isArray(list) && list[at] !== null && list[at] !== undefined ? list[at] : null;
            if(out[rater.id] !== null) any = true;
        });
        return any ? out : null;
    };

    /* Everything about a cycle, for the Ratings page:
       { cycle, held, at, offices: { office: { seats: [{ key, stateId, district, holder, cands, open, poll, lean,
         ratings: { rater: rating | null }, moved: { rater: { from, stamp } }, won }], tallies: { rater: [{ code, n }] },
         scores: { rater: score } | null } }, log: [{ stamp, rater, office, key, from, to }] }
       lean: what the seat alone says of the race, in an average year (D − R) – while it is still to be held. */
    const view = cycle => {
        const store = storeOf();
        const entry = validStore(store) ? store.cycles[cycle] : null;
        if(!entry) return null;
        const year = env.year(), week = env.week();
        const held = Boolean(entry.res);
        let ground = null;
        if(!held) { try { ground = groundFor(cycle, year, week); } catch(error) { ground = null; } }
        const seen = ground ? evidence(ground, year, week) : null;
        const offices = {};
        OFFICES.forEach((office, officeIndex) => {
            const keys = entry.seats[office] || [];
            if(!keys.length) return;
            const live = new Map(ground ? ground.seats[office].map(seat => [seat.key, seat]) : []);
            const polled = new Map(seen ? seen[office].map(item => [item.key, item]) : []);
            const moved = new Map();
            (entry.log || []).forEach(row => { if(row[2] === officeIndex) moved.set(row[1] + "|" + row[3], { from: row[4], stamp: row[0] }); });
            const seats = keys.map((key, at) => {
                const prior = held && entry.ballot?.[office]?.[key];
                const unpack = c => c && { id: c[0], name: c[1], party: c[2], incumbent: !!c[3], independent: !!c[4] };
                const seat = live.get(key) || (prior ? { holder: unpack(prior[0]), cands: prior[1]?.map(unpack), open: !!prior[2] } : null);
                const ratings = {}, moves = {};
                raters.RATERS.forEach((rater, raterIndex) => {
                    const list = entry.r[rater.id] && entry.r[rater.id][office];
                    ratings[rater.id] = Array.isArray(list) && list[at] !== null && list[at] !== undefined ? list[at] : null;
                    if(moved.has(raterIndex + "|" + at)) moves[rater.id] = moved.get(raterIndex + "|" + at);
                });
                const parts = key.split("-");
                const known = polled.has(key) ? polled.get(key).parts : null;
                return { key, stateId: parts[0], district: parts.length > 1 ? Number(parts[1]) : null, holder: seat ? seat.holder : null, cands: seat ? seat.cands : null, open: seat ? seat.open : false,
                    poll: polled.has(key) ? polled.get(key).poll : null, lean: known ? known.lean + known.state + known.average : null, ratings, moved: moves, won: held ? entry.res[office].charAt(at) : null };
            });
            const tallies = {}, scores = held ? {} : null;
            raters.RATERS.forEach(rater => {
                const ratings = {}, results = {};
                seats.forEach(seat => { if(seat.ratings[rater.id] !== null) ratings[seat.key] = seat.ratings[rater.id]; if(held) results[seat.key] = seat.won; });
                tallies[rater.id] = raters.tally(rater, ratings);
                if(held) scores[rater.id] = raters.score(ratings, results);
            });
            offices[office] = { seats, tallies, scores };
        });
        const logged = (entry.log || []).map(row => ({ stamp: row[0], rater: raters.RATERS[row[1]].id, office: OFFICES[row[2]], key: row[6] || (entry.seats[OFFICES[row[2]]] || [])[row[3]], from: row[4] === NONE ? null : row[4], to: row[5] }))
            .filter(item => item.key);
        return { cycle, held, at: entry.at, offices, log: logged };
    };

    /* States whose congressional districts have been redrawn: their House seats are other seats now, and are
       rated afresh the next time each rater publishes (not as moves: nothing is left to move from). */
    const redrawn = stateIds => {
        const store = storeOf();
        if(!validStore(store)) return;
        const prefixes = (Array.isArray(stateIds) ? stateIds : [stateIds]).map(id => upper(id) + "-");
        Object.keys(store.cycles).forEach(name => {
            const entry = store.cycles[name];
            if(!entry || entry.res || !Array.isArray(entry.seats.usHouse)) return;
            raters.RATERS.forEach(rater => {
                const list = entry.r[rater.id] && entry.r[rater.id].usHouse;
                if(Array.isArray(list)) entry.seats.usHouse.forEach((key, at) => { if(prefixes.some(prefix => key.startsWith(prefix))) list[at] = null; });
            });
        });
        cache.cycles.clear();
    };

    return {
        update, view, ratingOf, cycles: ratedCycles, cyclesAt, classUp: senateClass, redrawn,
        /* (for tests and tuning: the seats of a cycle as they stand, and the week's evidence about them) */
        peek(cycle) { const ground = groundFor(cycle, env.year(), env.week()); return { ground, evidence: evidence(ground, env.year(), env.week()) }; },
        on(listener) { if(typeof listener === "function") listeners.push(listener); },
        /* (a save was loaded: nothing worked out for another one is kept) */
        reset() { cache = { stamp: "", cycles: new Map(), data: null, model: null }; }
    };
};

module.exports = { createForecast, emptyStore, validStore, OFFICES };
