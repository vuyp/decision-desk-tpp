/* Decision Desk – engine/districts/midcycle.js
   Redistricting between censuses: who reopens a map, and when.

   A congressional map is drawn after the census and, as a rule, stands for ten years. Two things break the
   rule.

   COURTS. Of the 40 maps redrawn between censuses from 1970 to the summer of 2025, 36 were redrawn because a
   court said so: about seven a decade, two to six years after the map was passed. Here a party's own map can
   be struck down in any odd year once an election has been held on it – the harder it was drawn for seats,
   the likelier, and likelier still where the state's law forbids favouring a party – and the court then draws
   the state's map itself.

   THE PARTIES. A party reopening its own map for seats was next to unheard of (Texas and Colorado in 2003,
   Georgia in 2005) until 2025: a White House defending a House majority of 220 seats asked Texas for five
   more that summer, California answered with a referendum in November, and by the midterm nine states voted
   on new lines. That is the pattern here, and it is rare:

     the trigger     the year before a midterm, with the President's party holding the House by a handful
                     of seats – and then only now and then
     the first move  its largest state where it can pass a map alone and has seats to gain, in the summer
                     (a map it has already drawn for every seat has none left in it)
     its other states are pressed to follow; under half do (of some fifteen Republican states in 2025–26
                     seven passed maps: Indiana's Senate voted no, others never took it up)
     the answer      the other party's states: by their legislatures where they hold the pen, and where a
                     commission holds it by asking the voters to set it aside (California's Proposition 50
                     passed; such a vote can fail)
     the courts      a map passed in a hurry can be thrown out before anybody votes on it (Virginia's was, by
                     its supreme court; Missouri's was repealed by referendum): the old lines stand again

   What the maps then do is the mapmaker's business (mapmaker.js: a map reopened for seats is drawn for
   seats), and the voters': in the wave of 2026 the Republican maps aimed at some sixteen seats and won two.

   Pure: the caller says what the states and the country look like, and how the dice fall (`roll(key)`: a
   number in [0, 1), the same for the same key in the same year of the same save). */

"use strict";

const { seatsFor } = require("./mapmaker.js");

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/* The chance, in an odd year, that a court strikes down a party's map that has been voted on. */
const COURT_ODDS = { aggressive: 0.09, effective: 0.045, defensive: 0.01, restrained: 0.003 };
/* … and how much likelier where the state's law says a map must not favour a party. */
const NO_FAVOR = 2.2;
/* Courts do not strike down maps by the dozen: at most this many in a year. */
const COURT_MOST = 2;
/* A President's party is defending a thin majority if it has no more than this many seats to spare. */
const THIN = 7;
const WAR_ODDS = 0.35;
/* How many states of the party that starts it pass a map at the most (the first one included). */
const SIDE_MOST = 6;
const ANSWER_ODDS = 0.8;

/* The share of a state's seats a party reckons it can draw for itself at its most aggressive, by how far it
   leads there (as a lean, from where a seat is even): a little over three seats in four in an even state
   (North Carolina's map of 2025 was drawn for eleven of fourteen), slowly more where it is ahead (Ohio twelve
   of fifteen, Texas thirty of thirty-eight, Florida twenty-four of twenty-eight, New York in 2022 twenty-two
   of twenty-six, California forty-eight of fifty-two) – and soon very few where it is behind. */
const yieldShare = lead => (lead >= 0 ? clamp(0.77 + 0.45 * lead, 0.77, 0.92) : clamp(0.77 + 4 * lead, 0.15, 0.77));
/* How much of that is still to be had where the map in force is the party's own: nothing of a map it drew
   for every seat or has reopened once already (Illinois, at fourteen of seventeen, sat 2025 out), half of
   one drawn with a margin of safety. */
const leftIn = (map, party) => (!map || !map.partisan || map.party !== party ? 1 : map.mid || map.style === "aggressive" ? 0 : map.style === "effective" ? 0.5 : 1);
/* How many seats a party could expect to add in a state by redrawing it for itself.
     state = { seats, lead (towards the Democrats), leans: [the districts' as they are], electorate,
               map: { partisan, party, style, mid } (the map in force) } */
const gainOf = (state, party) => {
    const side = party === "D" ? 1 : -1;
    const now = seatsFor(state.leans || [], side, state.electorate);
    const more = state.seats * yieldShare(side * state.lead) - now;
    return more > 0 ? more * leftIn(state.map, party) : more;
};

/* The maps a court strikes down this year.
     states = [{ id, seats, noFavor, map: { partisan, style, year, voted } }]
   Returns [{ stateId, kind: "court", week }]. */
const courtRulings = (states, year, roll) => states.filter(state => {
    const map = state.map;
    if(!map || !map.partisan || !(state.seats >= 2)) return false;
    /* (a case takes two years and more to come to judgment, and is brought against a map that is in use) */
    if(!map.voted || year - map.year < 2) return false;
    return roll("court|" + state.id) < (COURT_ODDS[map.style] || 0) * (state.noFavor ? NO_FAVOR : 1);
}).sort((a, b) => roll("court-first|" + a.id) - roll("court-first|" + b.id)).slice(0, COURT_MOST)
    .map(state => ({ stateId: state.id, kind: "court", week: 8 + Math.floor(roll("court-week|" + state.id) * 30) }));

/* Is this a year in which the President's party reaches for its states' maps?
     nation = { year, president: "D" | "R", house: { D, R }, majority, approval (0–100, or null) } */
const warOdds = nation => {
    if((nation.year + 1) % 4 !== 2) return 0;                     // the year before a midterm
    if(nation.president !== "D" && nation.president !== "R") return 0;
    const spare = (Number(nation.house && nation.house[nation.president]) || 0) - nation.majority;
    if(spare < 0 || spare > THIN) return 0;
    return WAR_ODDS + (spare <= 3 ? 0.1 : 0) + (Number.isFinite(nation.approval) && nation.approval < 45 ? 0.15 : 0);
};

/* The parties' moves of such a year.
     states = [{ id, seats, lead, leans, electorate, noFavor, commission, holder: "D" | "R" | null (who can
                pass a map alone – or could, were it not for the commission), map }]
   Returns [] in most years, otherwise the moves in order:
     [{ stateId, kind: "party" | "referendum", party, week, passes (a referendum's result), first (the move
        that starts it), voidWeek (weeks later a court throws the map out, or null) }]
   Weeks run on past 52 into the election year. */
const partyMoves = (states, nation, roll) => {
    if(!(roll("war") < warOdds(nation))) return [];
    const own = nation.president, other = own === "D" ? "R" : "D";
    const usable = party => states.filter(state => state.holder === party && state.seats >= 3).map(state => Object.assign({ gain: gainOf(state, party) }, state));
    const mine = usable(own).filter(state => !state.commission);
    const first = mine.filter(state => state.gain >= 1.5 && state.seats >= 4).sort((a, b) => b.seats - a.seats || b.gain - a.gain)[0];
    if(!first) return [];
    const moves = [];
    const start = 28 + Math.floor(roll("war-week") * 6);
    const voided = (state, kind) => (roll("void|" + state.id) < (kind === "referendum" ? 0.05 : state.noFavor ? 0.3 : 0.1) ? 4 + Math.floor(roll("void-week|" + state.id) * 6) : null);
    const move = (state, kind, party, week, extra) => moves.push(Object.assign({ stateId: state.id, kind, party, week, passes: true, first: false, voidWeek: voided(state, kind) }, extra || {}));
    move(first, "party", own, start, { first: true });
    /* Its other states are pressed to follow: those with most to gain first. */
    mine.filter(state => state !== first && state.gain >= 1).sort((a, b) => b.gain - a.gain).slice(0, 12).forEach(state => {
        if(moves.length >= SIDE_MOST) return;
        if(roll("follow|" + state.id) < (state.noFavor ? 0.2 : state.gain >= 3 ? 0.6 : 0.45)) move(state, "party", own, start + 3 + Math.floor(roll("follow-week|" + state.id) * 12));
    });
    /* The other party answers – where it can pass a map, and where it would have to ask the voters first. */
    if(roll("answer") < ANSWER_ODDS) {
        const theirs = usable(other).filter(state => state.gain >= 1).sort((a, b) => b.seats - a.seats);
        theirs.filter(state => !state.commission).forEach(state => {
            if(roll("answer|" + state.id) < (state.noFavor ? 0.2 : 0.5)) move(state, "party", other, start + 4 + Math.floor(roll("answer-week|" + state.id) * 11));
        });
        theirs.filter(state => state.commission && state.gain >= 2).slice(0, 2).forEach(state => {
            if(!(roll("ask|" + state.id) < 0.4)) return;
            const side = other === "D" ? 1 : -1;
            /* (put to the voters on the November election day of the odd year) */
            move(state, "referendum", other, Math.max(45, start + 8), { passes: roll("vote|" + state.id) < clamp(0.52 + 1.6 * side * state.lead, 0.3, 0.8) });
        });
    }
    return moves.sort((a, b) => a.week - b.week || (a.first ? -1 : 1));
};

module.exports = { courtRulings, partyMoves, warOdds, gainOf, yieldShare, COURT_ODDS, NO_FAVOR, COURT_MOST, THIN, WAR_ODDS, SIDE_MOST };
