/* Decision Desk – analysis/records.js
   Reads the game's election archives into one uniform list of results.

   The game keeps a separate archive per office, each in its own shape. Here every general-election result –
   a state's presidential vote, a Senate seat, a governorship, a House or legislative district – becomes the
   same kind of record, so the rest of the analysis never has to care where a number came from.

   A record:
     { office, year, stateId, district, klass, baseline,
       gain,                true / false where the game itself marked the race as a seat that changed party (its
                            own book of who sat in the seat going in); null where it left no mark
       runoff,              true where the result on file is a runoff's (a mod holds one after a general election
                            nobody won outright); "pending" while that runoff is still to come
       special,             true for a special election held with the regular one (a state's other Senate seat)
       cands: [{ name, party, caucus, votes, incumbent, id }], total,
       dem, rep,            the two sides' standard-bearers (or null)
       margin,              (dem − rep) / total, positive = Democratic; null if a side is missing – or was
                            counted out before the last round of a ranked-choice count
       third,               the share of the vote that went to neither of the two (null with no margin)
       winner, winnerSide,  "D" | "R" | "O" (independents count for the side they caucus with)
       winMargin,           winner's lead over the runner-up as a share of the vote (1 if unopposed)
       groups }             presidential records only: how each party-registration group voted

   The game is reached only through `env` (game/env.js or a test double). */

"use strict";

const baconator = require("../compat/baconator.js");

const stateOffices = require("../engine/offices.js");

const OFFICES = ["president", "usSenate", "governor", "usHouse", "stateHouse", "stateSenate"];
/* A state's other elected offices (lieutenant governor, attorney general, …), where a mod adds them: each is
   an office of its own in a record, and together they are one family, "stateOffice", wherever races are
   grouped by kind (the explorer's filter, the expectation model). */
const STATE_OFFICE = "stateOffice";
const familyOf = office => (stateOffices.isOfficeType(office) ? STATE_OFFICE : office);
const OFFICE_LABELS = Object.assign({ president: "President", usSenate: "U.S. Senate", governor: "Governor", usHouse: "U.S. House", stateHouse: "State House", stateSenate: "State Senate" },
    stateOffices.OFFICE_LABELS, { [STATE_OFFICE]: "State offices" });

const letter = value => {
    const first = String(value || "").trim().charAt(0).toUpperCase();
    return first === "D" || first === "R" ? first : "I";
};

/* Which side a candidate stands for: their party, or for independents the party they caucus with. */
const sideOf = cand => (cand.party !== "I" ? cand.party : (cand.caucus === "D" || cand.caucus === "R" ? cand.caucus : "O"));

const seatKey = record => record.office + "|" + record.stateId + "|" + (record.district === null ? "" : record.district);

/* Turn a raw candidate list into a finished record. */
const makeRecord = ({ office, year, stateId, district, klass, baseline, cands, groups, runoff, special, gain }) => {
    const list = (cands || []).map(cand => ({
        name: String(cand.name || "").trim(),
        party: letter(cand.party),
        caucus: letter(cand.caucus !== undefined ? cand.caucus : cand.party),
        votes: Math.max(0, Number(cand.votes !== undefined ? cand.votes : cand.totVotes) || 0),
        incumbent: cand.incumbent === true,
        id: cand.id,
        byGroup: cand.byGroup || null,
        electoralVotes: Number(cand.electoralVotes !== undefined ? cand.electoralVotes : cand.delegates) || 0
    })).filter(cand => cand.name);
    if(!list.length) return null;
    const total = list.reduce((sum, cand) => sum + cand.votes, 0);
    const strongest = filter => list.filter(filter).sort((a, b) => b.votes - a.votes)[0] || null;
    /* Each side is represented by its strongest candidate: normally the party's nominee, but an independent
       who caucuses with the party stands for it when they out-poll the nominee (or there is none). */
    const dem = strongest(cand => sideOf(cand) === "D");
    const rep = strongest(cand => sideOf(cand) === "R");
    const ordered = list.slice().sort((a, b) => b.votes - a.votes);
    const winner = ordered[0];
    /* A ranked-choice count is archived as its last round: whoever was counted out before it has no votes
       on file. Where that is a side's standard-bearer the last round was fought within the other side, or
       against somebody of neither – and says nothing of the two parties' strength in the place. */
    const twoSided = Boolean(dem && rep && total > 0 && dem.votes > 0 && rep.votes > 0);
    return {
        office, year: Number(year), stateId, district: district === undefined || district === null ? null : Number(district),
        klass: klass === undefined || klass === null ? null : Number(klass), baseline: baseline === true,
        runoff: runoff === true || runoff === "pending" ? runoff : false, special: special === true,
        gain: gain === true ? true : gain === false ? false : null,
        cands: list, total, dem, rep,
        margin: twoSided ? (dem.votes - rep.votes) / total : null,
        third: twoSided ? Math.max(0, total - dem.votes - rep.votes) / total : null,
        winner, winnerSide: sideOf(winner),
        winMargin: ordered.length > 1 && total > 0 ? (winner.votes - ordered[1].votes) / total : 1,
        incumbentLost: list.some(cand => cand.incumbent && cand !== winner),
        groups: groups || null
    };
};

/* Read everything the game has archived. Returns { records, specials, stateNames, redistrictYears, houseRedraws,
   playerState }. */
const collectRecords = env => {
    const states = env.states() || [];
    const stateNames = new Map(states.map(stats => [String(stats.id).toUpperCase(), String(stats.name || stats.id)]));
    const idByName = new Map(states.map(stats => [String(stats.name || "").toLowerCase(), String(stats.id).toUpperCase()]));
    ["washington d.c.", "washington dc", "district of columbia", "d.c."].forEach(name => idByName.set(name, "DC"));
    const stateIdOf = text => idByName.get(String(text || "").trim().toLowerCase()) || (stateNames.has(String(text || "").trim().toUpperCase()) ? String(text).trim().toUpperCase() : null);
    const playerState = String(env.playerStateId() || "").toUpperCase();
    const records = [];
    const afterwards = [];                        // the game's own special elections, kept apart (see below)
    const add = raw => { const record = makeRecord(raw); if(record && record.stateId) records.push(record); };
    const addSpecial = raw => { const record = makeRecord(Object.assign({}, raw, { special: true, gain: null })); if(record && record.stateId) afterwards.push(record); };
    /* (Other mods lend entries of their own to the game's archives while one of the game's pages is drawn –
       a state's other elected offices to the governors', the presidential elections to them as well. They
       are marked, and are not that archive's elections.) */
    const generals = name => {
        const archive = env.get(name);
        return Array.isArray(archive) ? archive.filter(entry => entry && entry.category === "general" && !entry.ltGovernor && !entry.pcPresident) : [];
    };
    /* What a mod that holds runoffs leaves on a race in the archive: a mark while the runoff is still to come
       (the result on file is the first round's, and nobody has won), and another once it has been held (the
       result on file is then the runoff's). A runoff called off because the runner-up withdrew leaves the
       first round as the result. */
    const runoffOf = race => (race && race.runoff === true ? true : race && race.pcRunoff === true && !(race.cands || []).some(cand => cand && cand.win === true) && race.pW !== true ? "pending" : false);
    /* A special election for a state's other Senate seat, held with the regular one, is archived beside it
       with nothing to tell the two apart; the mod that holds it keeps a note of who won it. */
    const specials = baconator.senateSpecials(typeof env.nation === "function" ? env.nation() : null);
    /* The game's own special elections. A vacancy is filled by one in the last week of a year, and its result
       is filed under the last general election, as one more race at the end of that election's list: a second
       race of the same district (or a race in a state whose seat of that class was not up), held months later
       with a fraction of the turnout. Nothing marks it but what it lacks – the game's "gain" mark, which every
       race of the general election itself carries. It is no part of that election: it is kept apart, in
       `specials` (filed under that election's year, which it followed), for whoever asks who sits for a seat.
         keyOf(race, index) – the seat; regular(key) – for the Senate: does the state have a seat of this class? */
    const marked = race => Boolean(race) && (race.gain === true || race.gain === false);
    const lateSpecials = (entry, keyOf, regular) => {
        const late = new Set();
        const lastMarked = entry.elections.reduce((last, race, index) => (marked(race) ? index : last), -1);
        const seen = new Set();
        entry.elections.forEach((race, index) => {
            if(!race) return;
            const key = keyOf(race, index);
            if(key === null || key === undefined) return;
            if(!marked(race) && (seen.has(key) || (regular && lastMarked !== -1 && index > lastMarked && !regular(key)))) late.add(race);
            else seen.add(key);
        });
        return late;
    };
    /* The states with a Senate seat of a class, from the game's roster of sitting senators (null without one). */
    const rosters = new Map();
    const classStates = klass => {
        if(!rosters.has(klass)) {
            const senators = env.get("usSenate" + klass + "Array");
            const states = Array.isArray(senators) ? senators.map(senator => String((Array.isArray(senator) && senator[127]) || "").toUpperCase()).filter(Boolean) : [];
            rosters.set(klass, states.length ? new Set(states) : null);
        }
        return rosters.get(klass);
    };
    /* A few archives open with an entry describing the world before the game began ("Pre-2026 …"). */
    const isBaseline = entry => /^pre-/i.test(String(entry.title || ""));
    const yearOf = entry => (isBaseline(entry) ? Number(entry.year) - 1 : Number(entry.year));

    generals("presidentArchive").forEach(entry => {
        const poll = entry.exitPoll;
        const incumbentNames = new Set([entry.dem, entry.rep].filter(side => side && side.incumbent === true).map(side => side.name));
        if(poll && Array.isArray(poll.states)) {
            poll.states.forEach(state => {
                const stateId = stateIdOf(state.name);
                if(!stateId || !Array.isArray(state.candidates)) return;
                add({
                    office: "president", year: yearOf(entry), stateId, baseline: isBaseline(entry),
                    cands: state.candidates.map(cand => ({
                        name: cand.name, party: cand.party, votes: cand.totVotes, id: cand.id, delegates: cand.delegates, incumbent: incumbentNames.has(cand.name),
                        byGroup: { dem: Number(cand.demVotes) || 0, rep: Number(cand.repVotes) || 0, ind: Number(cand.indVotes) || 0 }
                    })),
                    groups: {
                        dem: { votes: Number(state.demVotes) || 0, voters: Number(state.demTotVoters) || 0 },
                        rep: { votes: Number(state.repVotes) || 0, voters: Number(state.repTotVoters) || 0 },
                        ind: { votes: Number(state.indVotes) || 0, voters: Number(state.indTotVoters) || 0 }
                    }
                });
            });
        }
        /* The national result, filed under the pseudo-state "US". */
        const sides = [["D", entry.dem], ["R", entry.rep]].filter(([unused, side]) => side && side.name);
        if(sides.length) {
            const record = makeRecord({
                office: "president", year: yearOf(entry), stateId: "US", baseline: isBaseline(entry),
                cands: sides.map(([party, side]) => ({ name: side.name, party, votes: side.votes, incumbent: side.incumbent === true, electoralVotes: side.electVotes }))
            });
            if(record) records.push(record);
        }
    });

    const addStatewide = (archiveName, office, classOf) => generals(archiveName).forEach(entry => {
        if(!Array.isArray(entry.elections)) return;
        const year = yearOf(entry);
        const late = office === "usSenate"
            ? lateSpecials(entry, race => stateIdOf(race.district), stateId => { const states = classStates(Number(classOf(entry))); return Boolean(states && states.has(stateId)); })
            : new Set();
        entry.elections.forEach(race => {
            if(!race) return;
            const stateId = stateIdOf(race.district);
            let klass = classOf ? classOf(entry) : null;
            let special = false;
            if(office === "usSenate" && stateId && specials.length) {
                const first = (Array.isArray(race.cands) ? race.cands.slice() : []).sort((a, b) => (Number(b && b.votes) || 0) - (Number(a && a.votes) || 0))[0];
                const note = first ? specials.find(item => String(item.state || "").toUpperCase() === stateId && Number(item.year) === year && item.winnerName && item.winnerName === String(first.name || "").trim()
                    && Number(item.senateClass) !== Number(klass)) : null;
                if(note) { special = true; klass = Number(note.senateClass); }
            }
            if(!special && late.has(race)) { addSpecial({ office, year, stateId, klass: null, cands: race.cands }); return; }
            /* (the game's mark was made for the first round: a runoff's result answers for itself) */
            add({ office, year, stateId, klass, baseline: isBaseline(entry), cands: race.cands, runoff: runoffOf(race), special, gain: runoffOf(race) ? null : race.gain });
        });
    });
    addStatewide("usSenateArchive", "usSenate", entry => entry.senateClass);
    addStatewide("allGovArchive", "governor", null);
    /* The player's own state also has a detailed governor archive; use it where the national one has a gap. */
    generals("governorArchive").forEach(entry => {
        const stateId = stateIdOf(entry.state);
        if(!stateId || !Array.isArray(entry.cands)) return;
        if(records.some(record => record.office === "governor" && record.stateId === stateId && record.year === Number(entry.year))) return;
        add({ office: "governor", year: entry.year, stateId, cands: entry.cands, gain: entry.gain });
    });

    generals("usHouseArchive").forEach(entry => {
        if(!Array.isArray(entry.elections)) return;
        const late = lateSpecials(entry, race => String(race.district || "").trim().toLowerCase() || null, null);
        /* Another mod's lists have been seen with a district's number twice in a state and another missing
           (the election after a reapportionment), and the game files them as they are: where the state's
           races otherwise come one per district and in order, the place in the list says which it is. */
        const ordinal = new Map();
        const blocks = new Map();
        entry.elections.forEach(race => {
            const found = /^(.*?)\s*-\s*District\s*(\d+)\s*$/i.exec(String((race && race.district) || ""));
            if(!found || late.has(race)) return;
            const key = found[1].trim().toLowerCase();
            if(!blocks.has(key)) blocks.set(key, []);
            blocks.get(key).push({ race, number: Number(found[2]) });
        });
        blocks.forEach(list => {
            const times = new Map();
            list.forEach(item => times.set(item.number, (times.get(item.number) || 0) + 1));
            if(list.some(item => times.get(item.number) > 1) && list.every((item, at) => item.number === at + 1 || times.get(item.number) > 1)) list.forEach((item, at) => ordinal.set(item.race, at + 1));
        });
        entry.elections.forEach(race => {
            const match = /^(.*?)\s*-\s*District\s*(\d+)\s*$/i.exec(String((race && race.district) || ""));
            if(!match) return;
            if(late.has(race)) { addSpecial({ office: "usHouse", year: yearOf(entry), stateId: stateIdOf(match[1]), district: Number(match[2]), cands: race.cands }); return; }
            add({ office: "usHouse", year: yearOf(entry), stateId: stateIdOf(match[1]), district: ordinal.has(race) ? ordinal.get(race) : Number(match[2]), baseline: isBaseline(entry), cands: race.cands, gain: race.gain });
        });
    });

    /* The other offices a state elects, where a mod adds them: kept by that mod, in the game's own format. */
    const thisYear = typeof env.year === "function" ? Number(env.year()) || 0 : 0;
    if(thisYear > 0) {
        let held = [];
        try { held = baconator.officeResults(thisYear - 80, thisYear); } catch(error) { held = []; }
        held.forEach(item => { if(stateNames.has(item.stateId)) add({ office: item.type, year: item.year, stateId: item.stateId, cands: item.cands }); });
    }

    /* Legislative archives belong to the state the player lives in. */
    [["stateHouseArchive", "stateHouse"], ["stateSenateArchive", "stateSenate"]].forEach(([archiveName, office]) => {
        generals(archiveName).forEach(entry => {
            if(!Array.isArray(entry.elections) || !playerState) return;
            const numberOf = (race, index) => (Number.isFinite(Number(race.district)) ? Number(race.district) : index + 1);
            const late = lateSpecials(entry, numberOf, null);
            entry.elections.forEach((race, index) => {
                if(!race) return;
                const district = numberOf(race, index);
                if(late.has(race)) { addSpecial({ office, year: yearOf(entry), stateId: playerState, district, cands: race.cands }); return; }
                add({ office, year: yearOf(entry), stateId: playerState, district, baseline: isBaseline(entry), cands: race.cands, gain: race.gain });
            });
        });
    });

    const history = env.get("redistrictHistory");
    const redistrictYears = Array.isArray(history) ? history.map(item => Number(item && item.year)).filter(Number.isFinite).sort((a, b) => a - b) : [];
    let between = {};
    try { between = (houseRedraws ? houseRedraws() : null) || {}; } catch(error) { between = {}; }
    return { records, specials: afterwards, stateNames, redistrictYears, houseRedraws: between, playerState };
};

/* The game redistricts every state after a census (`redistrictYears`). A state's congressional map can also
   be redrawn in between – by a court, or by a party (game/redraws.js) – and whoever keeps those years says
   so here: fn() → { stateId: [years] }. */
let houseRedraws = null;
const setHouseRedraws = fn => { houseRedraws = typeof fn === "function" ? fn : null; };
/* Were the lines of a record's seat redrawn after `from` and no later than `to`? (A map is first voted on
   the year after it is drawn.) `data`: { redistrictYears, houseRedraws }. */
const redrawnBetween = (data, record, from, to) => ((data && data.redistrictYears) || []).some(year => from < year && year <= to)
    || (record.office === "usHouse" && (((data && data.houseRedraws) || {})[record.stateId] || []).some(year => from < year && year <= to));

module.exports = { OFFICES, OFFICE_LABELS, STATE_OFFICE, familyOf, collectRecords, makeRecord, seatKey, sideOf, setHouseRedraws, redrawnBetween };
