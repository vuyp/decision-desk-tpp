/* Decision Desk – game/people.js
   A politician of the game as the mod's own models want one.

   The game keeps a character as a long list of fields. What the leadership elections (engine/leaders.js) and
   the choice of running mates (engine/tickets.js) need of one is read here: where they stand, how long they
   have served, what they have been. */

"use strict";

const { regionOf } = require("../engine/tickets.js");

/* Places in the game's character list. */
const F = { party: 0, gender: 1, age: 2, group: 3, first: 4, last: 5, fiscal: 6, social: 7, wing: 96, id: 111, traits: 122, state: 127, jobs: 129, points: 134, recognition: 146, district: 154, committees: 160, history: 169 };
const LEANS = { ultralib: -2, liberal: -1, moderate: 0, conservative: 1, ultracon: 2, libertarian: 0.5 };
/* Traits that draw colleagues to somebody, and traits that put them off. */
const DRAWS = ["charismatic", "inspiring", "clever", "calculating", "ambitious", "reliable", "jovial", "empathetic", "moral", "objective", "confident", "diplomatic", "eloquent", "decisive", "hardworking", "honest", "witty", "charming", "tactful", "persuasive", "wise", "loyal"];
const REPELS = ["dull", "unreliable", "crazy", "odd", "illogical", "neurotic", "disheveled", "simple", "abrasive", "arrogant", "lazy", "dishonest", "rude", "erratic", "corrupt", "timid", "reckless", "vindictive", "forgetful", "petty"];
const ELECTED = /Representative|Senator|Governor|Mayor|Council|President|Attorney General|Secretary of State|Treasurer|Commissioner|Auditor|Superintendent|School Board/i;
const FEDERAL = /^U\.S\. |President|Secretary of (?!State \()|Ambassador|Cabinet|Administrator|Attorney General of the United States/i;

const isPerson = value => Array.isArray(value) && value.length > 120;
const letter = value => { const first = String(value || "").trim().charAt(0).toUpperCase(); return first === "D" || first === "R" ? first : null; };
const idOf = character => (isPerson(character) ? character[F.id] : null);
const nameOf = character => (isPerson(character) ? (String(character[F.first] || "").trim() + " " + String(character[F.last] || "").trim()).trim() : "");
const leanOf = character => {
    const part = value => { const found = LEANS[String(value || "").replace(/[^a-z]/gi, "").toLowerCase()]; return found === undefined ? 0 : found; };
    return (part(character[F.fiscal]) + part(character[F.social])) / 2;
};
const appealOf = character => {
    const traits = Array.isArray(character[F.traits]) ? character[F.traits].map(trait => String(trait).toLowerCase()) : [];
    const up = traits.filter(trait => DRAWS.includes(trait)).length, down = traits.filter(trait => REPELS.includes(trait)).length;
    return Math.max(-1, Math.min(1, (up - down) / 2));
};
const jobsOf = character => (Array.isArray(character[F.history]) ? character[F.history].filter(job => job && typeof job.title === "string") : []);
const officeId = character => { const jobs = character[F.jobs]; return jobs && jobs.job1 && typeof jobs.job1.id === "string" ? jobs.job1.id : ""; };

/* How long somebody has sat in the chamber they sit in: from their record of the office (`word`: how its
   title begins – "U.S. Representative", "State Senator" …). */
const yearsIn = (character, word, year) => {
    const terms = jobsOf(character).filter(job => job.title.indexOf(word) === 0 && Number(job.end) >= year);
    const start = terms.reduce((first, job) => Math.min(first, Number(job.start)), Infinity);
    return Number.isFinite(start) ? Math.max(0, year - start) : 0;
};
/* The years somebody has held elected office, all told. */
const yearsElected = (character, year) => jobsOf(character).filter(job => ELECTED.test(job.title))
    .reduce((sum, job) => sum + Math.max(0, Math.min(Number(job.end) || year, year) - (Number(job.start) || year)), 0);
/* How many terms somebody has already served under a title ("Speaker of the House"). */
const termsAs = (character, titles, year) => jobsOf(character).filter(job => titles.includes(job.title) && Number(job.start) < year).length;
const chairs = character => (Array.isArray(character[F.committees]) ? character[F.committees] : []).some(item => item && /\((Chair|Ranking Member)\)/.test(String(item.name || "")));

/* The office somebody is known for, as a running mate's: "senate" | "governor" | "house" | "executive" | "other". */
const officeOf = character => {
    const id = officeId(character);
    if(id === "usSenate") return "senate";
    if(id === "governor") return "governor";
    if(id === "usHouse") return "house";
    const held = jobsOf(character).map(job => job.title);
    if(held.some(title => /^U\.S\. Senator/.test(title))) return "senate";
    if(held.some(title => /^Governor/.test(title))) return "governor";
    if(held.some(title => /Secretary of (?!State \()|Vice-President|Ambassador|Administrator/.test(title))) return "executive";
    if(held.some(title => /^U\.S\. Representative/.test(title))) return "house";
    return "other";
};
const federalOf = character => ["usSenate", "usHouse"].includes(officeId(character)) || jobsOf(character).some(job => FEDERAL.test(job.title));

/* A member of a caucus, for a leadership election. `posts`: { top, second, third } – the ids of the party's
   leaders going in; `titles`: the top post's titles (for the terms already served). */
const memberOf = (character, given) => ({
    id: idOf(character), name: nameOf(character), state: String(character[F.state] || "").toUpperCase(), region: regionOf(character[F.state]), age: Number(character[F.age]) || 50,
    lean: leanOf(character), wing: typeof character[F.wing] === "string" ? character[F.wing] : "", years: yearsIn(character, given.word, given.year),
    top: given.posts.top === idOf(character), second: given.posts.second === idOf(character), third: given.posts.third === idOf(character),
    chair: chairs(character), appeal: appealOf(character), standing: 0, points: Number(character[F.points]) || 0,
    terms: termsAs(character, given.titles || [], given.year)
});
/* (standing: where a member's political capital puts them among their own, 0 … 1) */
const rankStanding = members => {
    const order = members.slice().sort((a, b) => a.points - b.points);
    order.forEach((member, at) => { member.standing = order.length > 1 ? at / (order.length - 1) : 0.5; });
    return members;
};

/* Somebody who might be put on a ticket. `swing`: stateId → is the state closely fought? */
const prospectOf = (character, year, swing, most) => ({
    id: idOf(character), name: nameOf(character), state: String(character[F.state] || "").toUpperCase(), region: regionOf(character[F.state]), age: Number(character[F.age]) || 50,
    lean: leanOf(character), gender: character[F.gender], group: character[F.group], office: officeOf(character), federal: federalOf(character), years: yearsElected(character, year),
    stature: most > 0 ? Math.max(0, Math.min(1, Math.log10(1 + (Number(character[F.recognition]) || 0)) / Math.log10(1 + most))) : 0,
    swing: typeof swing === "function" ? Boolean(swing(String(character[F.state] || "").toUpperCase())) : false
});

module.exports = { F, isPerson, letter, idOf, nameOf, leanOf, appealOf, jobsOf, officeId, yearsIn, yearsElected, termsAs, chairs, officeOf, federalOf, memberOf, rankStanding, prospectOf };
