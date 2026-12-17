/* Decision Desk – compat/crazies.js
   Living with Baconator Congressional Crazies (by Ontari), which holds leadership elections of its own.

   What that mod does (as of its v1.2.0): after the game has chosen a Congress's leaders it holds the
   Speaker's election on the House floor again, ballot by ballot, and elects each party's leader and whip in
   Congress and in the player's legislature by ballots of its own. What it decided it keeps: whoever else
   holds one of those posts is replaced, every couple of seconds, for the whole Congress. In a chamber the
   player sits in it takes the game's own menus over and holds its ballots in them.

   Two mods cannot both elect the same Speaker. Which one does is the player's choice (the "leadership"
   setting):

     this mod's elections   are held as everywhere (game/leaders.js) – except in a chamber the player sits in,
                            which is left to that mod's own menus – and their results are written into that
                            mod's record of the Congress, the way it writes its own. It then finds its
                            elections held, and keeps these leaders in place of others.
     that mod's elections   this mod holds none.

   The record is that mod's corner of the save (Executive keeps every mod's under the nation's
   _executiveGlobalModData): speakerRaces = { congress, settled, speakerId, raced, weakened, tallyPrint,
   leaders: { congress, races: { "house:dem": { leader, deputy }, … } } } – ids throughout. It is written to
   only as far as this file knows its shape; a record that looks different is left alone, and this mod's
   elections then stand back altogether (present() says so).

   WHICH PARTY HOLDS A CHAMBER that mod counts for itself, every couple of seconds: the one with more members
   has the majority's two posts, the other one the minority's, each filled from its entry in the record. Of
   two parties the same size it takes the one whose member is first on the chamber's list (in the Senate:
   whoever sits for Arizona). The game and this mod give an evenly split Senate to the Vice-President's party.
   So an entry is written under the party that mod will give the posts to, which in an even Senate need not
   be the leaders' own: otherwise it puts the other party's leaders in the majority's posts. Which party that
   is, is read off what it has done wherever it can be (`under`: the entry whose leader has the majority's
   post); before it has done anything, at an election, it is worked out by its rule as it stands (`sideOf`). */

"use strict";

const MOD_ID = "ontari-congressional-crazies";
const CHAMBER_KEYS = { usHouse: "house", usSenate: "senate", stateHouse: "stateHouse", stateSenate: "stateSenate" };
const PARTY_KEYS = { D: "dem", R: "rep" };

const root = () => (typeof globalThis !== "undefined" ? globalThis : {});
const object = value => (value && typeof value === "object" && !Array.isArray(value) ? value : null);
/* (that mod counts a Congress by the odd year it begins in) */
const congressOf = year => (year % 2 === 1 ? year : year - 1);

/* Is that mod installed, with its elections? (It publishes its leadership scores for them.) */
const present = () => { const shared = object(root().congressionalCrazies); return Boolean(shared && typeof shared.leaderScores === "function"); };

/* Its record – made, where it has none yet, as it makes it itself – or null where it is not the record this
   file knows. */
const recordOf = (nation, make) => {
    const all = object(nation && nation._executiveGlobalModData);
    if(!all) return null;
    if(all[MOD_ID] === undefined && make) all[MOD_ID] = {};
    const mine = object(all[MOD_ID]);
    if(!mine) return null;
    if(mine.speakerRaces === undefined && make) mine.speakerRaces = { congress: null, settled: true, weakened: null };
    const record = object(mine.speakerRaces);
    if(!record) return null;
    const known = (record.congress === null || record.congress === undefined || Number.isFinite(record.congress))
        && (record.leaders === undefined || record.leaders === null || (object(record.leaders) && object(record.leaders.races)));
    return known ? record : null;
};
/* Can its record be written to? (Asked before this mod holds an election it would have to hand over.) */
const writable = nation => Boolean(recordOf(nation, true));

/* The game's tally of its last Speaker vote, as that mod takes its print of it. */
const tallyPrint = nominees => {
    const speaker = object(nominees) && object(nominees.speaker);
    if(!speaker) return null;
    return ["dem", "rep"].map(key => (Array.isArray(speaker[key]) ? speaker[key] : []).map(entry => (entry && Array.isArray(entry.candidate) && entry.candidate.length > 170 ? entry.candidate[111] : "?") + ":" + (entry && entry.votes)).join(",")).join("|");
};

/* The party that mod takes for a chamber's majority, by its own count: the one with the most members – of
   parties the same size, the one that comes first on the chamber's list.
     characters – the chamber's members in the game's own order
   "D" | "R", or null where it is neither of the two (or nobody sits). */
const sideOf = characters => {
    const counts = {};
    const seen = new Set();
    (Array.isArray(characters) ? characters : []).forEach(person => {
        if(!Array.isArray(person) || person.length <= 170 || seen.has(person[111])) return;
        seen.add(person[111]);
        counts[person[0]] = (counts[person[0]] || 0) + 1;
    });
    const most = String(Object.keys(counts).sort((left, right) => counts[right] - counts[left])[0]);
    return /^dem/i.test(most) ? "D" : /^rep/i.test(most) ? "R" : null;
};

/* Tell it whom a chamber's caucuses elected.
     given = { chamber ("usHouse" …), year, speaker (the Speaker's id; null for a chamber without one),
               parties: { D: { leader, deputy }, R: { leader, deputy } } (ids; a party left out is not told),
               majority ("D" | "R": the party whose leaders hold the majority's posts) – with it the entries
               are written under the party that mod itself gives those posts to (see the top of this file):
               `under` ("D" | "R") where that is known, otherwise worked out from `members` (the chamber's,
               in the game's order),
               tally (the game's houseParNominees, for the U.S. House) }
   Returns whether it was told. */
const keep = (nation, given) => {
    const key = CHAMBER_KEYS[given && given.chamber];
    const year = Number(given && given.year);
    if(!key || !Number.isFinite(year)) return false;
    const record = recordOf(nation, true);
    if(!record) return false;
    const congress = congressOf(year);
    const teams = {};
    Object.keys(PARTY_KEYS).forEach(party => {
        const team = object(given.parties) && object(given.parties[party]);
        if(team && team.leader !== null && team.leader !== undefined) teams[party] = { leader: team.leader, deputy: team.deputy === undefined ? null : team.deputy };
    });
    const sided = given.majority === "D" || given.majority === "R";
    const theirs = !sided ? null : given.under === "D" || given.under === "R" ? given.under : sideOf(given.members);
    const turned = Boolean(theirs) && theirs !== given.majority;
    /* (turned round, the two entries change places: one alone would leave the same people under both) */
    if(turned && !(teams.D && teams.R)) return false;
    if(!object(record.leaders) || record.leaders.congress !== congress) record.leaders = { congress, races: {} };
    Object.keys(teams).forEach(party => { record.leaders.races[key + ":" + PARTY_KEYS[turned ? (party === "D" ? "R" : "D") : party]] = teams[party]; });
    /* The Speaker of the U.S. House: elected, on the floor, this Congress – nothing for it to hold again, and
       no Speaker weakened by a floor fight of its own for it to move against. */
    if(given.chamber === "usHouse" && given.speaker !== null && given.speaker !== undefined) {
        record.congress = congress;
        record.settled = true;
        record.speakerId = given.speaker;
        record.raced = congress;
        record.weakened = null;
        const print = tallyPrint(given.tally);
        if(print) record.tallyPrint = print;
    }
    return true;
};

/* What it has on record for a chamber this Congress, entry by entry – D: its "dem" entry, whoever is in it:
   { D: { leader, deputy }, R: … } or null. */
const kept = (nation, chamber, year) => {
    const record = recordOf(nation, false);
    const key = CHAMBER_KEYS[chamber];
    if(!record || !key || !object(record.leaders) || record.leaders.congress !== congressOf(Number(year))) return null;
    const out = {};
    Object.keys(PARTY_KEYS).forEach(party => { const race = object(record.leaders.races[key + ":" + PARTY_KEYS[party]]); if(race) out[party] = { leader: race.leader, deputy: race.deputy }; });
    return out;
};

module.exports = { MOD_ID, present, writable, keep, kept, sideOf, recordOf, tallyPrint, congressOf };
