/* Decision Desk – analysis/seats.js
   What is on file about a seat: the party make-up of the place, its presidential vote, its polls.

   The expectation model (analysis/model.js) asks these of every race – one already held (the Shifts & Upsets
   page) or one still to come (the ratings). They are answered from the game through `env`, and from what the
   mod noted down at each election (game/ledger.js).

     given = { env, ledger, store (the ledger's, or null), data: { records, index, redistrictYears },
               ahead: [races still to come, as records without a result] } */

"use strict";

const shifts = require("./shifts.js");
const { redrawnBetween } = require("./records.js");

const DISTRICT_LISTS = { usHouse: "usHouseDistricts", stateHouse: "stateHDistricts", stateSenate: "stateSDistricts" };

const lookups = given => {
    const { env, ledger, data } = given;
    const store = given.store || null;
    const ahead = Array.isArray(given.ahead) ? given.ahead : [];

    /* The party make-up of a state or district at the time of an election: as noted down by the mod that
       year; failing that – for elections from before it kept notes, and for those to come – as it stood at
       the nearest election the mod has notes of or as the game holds it now, whichever is the nearer in
       time, and a district's only where its lines were the same. { demPop, repPop, indPop } or null. */
    const notedYears = store && typeof ledger.makeupYears === "function" ? ledger.makeupYears(store) : [];
    const makeupOf = record => {
        const at = year => (store ? ledger.makeupFor(store, record.office, record.stateId, record.district, year) : null);
        const noted = at(record.year);
        if(noted) return noted;
        const key = DISTRICT_LISTS[record.office];
        const today = Math.abs(env.year() - record.year);
        let near = null;
        notedYears.forEach(year => {
            const gap = Math.abs(year - record.year);
            if(gap >= today || (near && gap >= near.gap)) return;
            if(key && redrawnBetween(data, record, Math.min(year, record.year), Math.max(year, record.year))) return;
            const found = at(year);
            if(found) near = { gap, found };
        });
        if(near) return near.found;
        const stats = env.state(record.stateId);
        if(!stats) return null;
        if(!key) return { demPop: stats.demPop, repPop: stats.repPop, indPop: stats.indPop };
        if(redrawnBetween(data, record, record.year, env.year())) return null;
        const list = Array.isArray(stats[key]) ? stats[key] : null;
        if(!list) return null;
        const district = record.office === "usHouse" ? list.find(item => Number(item.district) === record.district) : list[record.district - 1];
        return district ? { demPop: district.demPop, repPop: district.repPop, indPop: district.indPop } : null;
    };

    /* A district's registration mix, for estimating its presidential vote. */
    const districtComposition = record => (DISTRICT_LISTS[record.office] ? makeupOf(record) : null);

    /* Registered Democrats minus registered Republicans, as a share of everyone registered. */
    const leanOf = record => {
        const makeup = makeupOf(record);
        if(!makeup) return null;
        const dem = Number(makeup.demPop);
        const rep = Number(makeup.repPop);
        const total = dem + rep + (Number(makeup.indPop) || 0);
        return Number.isFinite(dem) && Number.isFinite(rep) && total > 0 ? (dem - rep) / total : null;
    };

    /* The seat's latest presidential margin (the same day's in a presidential year) relative to the nation's.
       (A state's House districts are estimated together, so that they add up to the state: analysis/shifts.js.) */
    const houseBase = new Map();
    const houseBaseline = (record, mode) => {
        if(record.office !== "usHouse") return null;
        if(!houseBase.has(record.year)) {
            const cycle = data.records.filter(item => item.year === record.year && !item.baseline).concat(ahead.filter(item => item.year === record.year));
            houseBase.set(record.year, { same: shifts.houseBaselines(data.index, cycle, "same", districtComposition), previous: shifts.houseBaselines(data.index, cycle, "previous", districtComposition) });
        }
        return houseBase.get(record.year)[mode].get(record) || null;
    };
    const relative = base => {
        if(!base) return null;
        const national = (data.index.get("president|US|") || []).find(item => item.year === base.year);
        return national && national.margin !== null ? { margin: base.margin - national.margin, year: base.year, estimated: base.estimated } : null;
    };
    const before = record => houseBaseline(record, "previous") || shifts.presidentialBaseline(data.index, record, "previous", districtComposition);
    const presLeanOf = record => relative(houseBaseline(record, "same") || shifts.presidentialBaseline(data.index, record, "same", districtComposition) || before(record));
    /* The same as it stood before the vote: the last presidential election's, in a presidential year too. */
    const presLeanBeforeOf = record => relative(before(record));

    /* (The polls on file for a state and year are the regular race's: not a special election's for the other seat.) */
    const pollOf = record => (record.special || !store ? null : ledger.pollFor(store, record.office, record.stateId, record.year));

    return { makeupOf, districtComposition, leanOf, presLeanOf, presLeanBeforeOf, pollOf };
};

module.exports = { lookups, DISTRICT_LISTS };
