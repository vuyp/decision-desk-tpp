/* Decision Desk – engine/tickets.js
   How a presidential nominee chooses a running mate.

   The game takes the first name on a list of its own. Here the nominee chooses the way the nineteen nominees
   who had a choice did from 1976 to 2024:

     Washington   eleven of the nineteen picked a senator, three a governor, two a member of the House, three
                  somebody who had served in an administration – and every nominee who was a governor or
                  had never held federal office picked somebody who had
     seasoned     the median running mate had been fifteen years in elected office
     the ages     a nominee of sixty or more always picked somebody at least nine years younger; a younger
                  nominee picked somebody older, or of the same age, six times in eight
     the map      never the nominee's own state, and sixteen times in nineteen another part of the country;
                  a swing state seldom decided it (five in nineteen), and is worth little when it does
     balance      about half the picks balanced the ticket: a different wing of the party, or a ticket that
                  is not two of the same
     a short list ten to twenty-five names are looked at, three to six seriously; among those the choice
                  is the nominee's own, and not always the first name on paper

   A sitting President keeps the Vice-President (eight times in nine): that is left as the game has it.

   A person here is { id, state, region, age, lean (−2 … +2), gender, group (ethnicity), office ("senate" |
   "governor" | "house" | "executive" | "other"), federal (has held federal office), years (in elected
   office), stature (0 … 1), swing (their state is closely fought) }.

   Pure: `rng(key)` is a seeded generator, the same for the same key. */

"use strict";

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

const OFFICE = { senate: 1, governor: 0.45, house: 0.3, executive: 0.4, other: 0.05 };
/* How many names are looked at seriously. */
const FINALISTS = [3, 6];

/* How well somebody suits a nominee, on paper. */
const fitOf = (person, nominee, party) => {
    if(!person || person.id === nominee.id || (person.state && person.state === nominee.state)) return -Infinity;
    let score = 2 * (OFFICE[person.office] !== undefined ? OFFICE[person.office] : OFFICE.other);
    /* A nominee from outside Washington needs somebody from inside it. */
    if(!nominee.federal) score += person.federal ? 1.2 : -1.2;
    score += 0.9 * Math.min(1, (Number(person.years) || 0) / 15);
    /* the ages */
    const gap = nominee.age - person.age;
    if(nominee.age >= 60) score += gap >= 9 ? 0.9 : gap >= 4 ? 0 : -1.4;
    else score += gap <= 0 && person.age <= 68 ? 0.6 : gap > 12 ? -0.6 : 0;
    if(person.age > 70) score -= 0.25 * (person.age - 70);
    if(person.age < 40) score -= 0.3 * (40 - person.age);
    /* the map */
    if(person.region && nominee.region) score += person.region !== nominee.region ? 0.6 : -0.5;
    if(person.swing) score += 0.2;
    /* balance: towards the party's middle from an ideologue, a little towards its own end from a moderate */
    const side = party === "D" ? -1 : 1;
    const own = nominee.lean * side;                                  // how far towards the party's own end the nominee stands
    const want = own >= 1.5 ? nominee.lean - side * 0.9 : own <= 0.5 ? nominee.lean + side * 0.7 : nominee.lean;
    score -= 0.4 * Math.abs(person.lean - want);
    if(person.gender && nominee.gender && person.gender !== nominee.gender) score += 0.3;
    if(person.group && nominee.group && person.group !== nominee.group) score += 0.25;
    score += 0.8 * (Number(person.stature) || 0);
    return score;
};

/* The nominee's choice from a pool.
   Returns { pick, shortlist: [{ id, fit }] (the names looked at seriously, best on paper first) } – or null
   where nobody in the pool will do. */
const choose = (pool, nominee, party, rng) => {
    const rated = (pool || []).map(person => ({ person, fit: fitOf(person, nominee, party) })).filter(item => Number.isFinite(item.fit))
        .sort((a, b) => b.fit - a.fit || (a.person.id < b.person.id ? -1 : 1));
    if(!rated.length) return null;
    const size = clamp(FINALISTS[0] + Math.floor(rng("shortlist").next() * (FINALISTS[1] - FINALISTS[0] + 1)), 1, rated.length);
    const shortlist = rated.slice(0, size);
    /* Among the finalists it is a matter of the nominee's own judgement: the better on paper the likelier. */
    const weights = shortlist.map(item => Math.exp((item.fit - shortlist[0].fit) / 0.6));
    const total = weights.reduce((sum, value) => sum + value, 0);
    let at = rng("choice").next() * total, pick = shortlist[0];
    for(let i = 0; i < shortlist.length; i += 1) { if(at < weights[i]) { pick = shortlist[i]; break; } at -= weights[i]; }
    return { pick: pick.person, shortlist: shortlist.map(item => ({ id: item.person.id, fit: item.fit })) };
};

/* The four parts of the country the Census Bureau divides the states into. */
const REGIONS = {
    northeast: ["CT", "ME", "MA", "NH", "RI", "VT", "NJ", "NY", "PA"],
    midwest: ["IL", "IN", "MI", "OH", "WI", "IA", "KS", "MN", "MO", "NE", "ND", "SD"],
    south: ["DE", "FL", "GA", "MD", "NC", "SC", "VA", "DC", "WV", "AL", "KY", "MS", "TN", "AR", "LA", "OK", "TX"],
    west: ["AZ", "CO", "ID", "MT", "NV", "NM", "UT", "WY", "AK", "CA", "HI", "OR", "WA"]
};
const regionOf = stateId => Object.keys(REGIONS).find(region => REGIONS[region].includes(String(stateId || "").toUpperCase())) || null;

module.exports = { choose, fitOf, regionOf, REGIONS, OFFICE, FINALISTS };
