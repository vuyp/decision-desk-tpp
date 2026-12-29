/* Decision Desk – engine/feed.js
   The night's running commentary: poll closings, states that are holding their results back, race calls,
   control of each chamber (whose call it is, who called it first, and any call that is taken back), lead
   changes in close races and the big batches that move them – and what goes
   wrong with the count and how it is put right: figures that turn out to be mistakes, what the canvass turns
   up, and recounts.

   Because a night is planned in full before it starts, the whole feed can be written up front and simply
   revealed as the clock passes each entry. Nothing here needs to watch the game.

   Pure functions; nothing here touches the game. */

"use strict";

const { METHOD_LABELS } = require("./profiles.js");
const { indexAt, displayed, roundTime } = require("./desk.js");
const raters = require("./raters.js");
const { ruleText, shareOn } = require("./recount.js");
const offices = require("./offices.js");

/* The game's clock (100 units an hour) as wall-clock text. On a general-election night zero is 6:00 PM
   Eastern, when the first polls close. A night planned from the states' own closing times (a primary, a
   runoff, an off-year election) begins shortly before the first of tonight's states closes, whenever that
   is: the night says how far after 6 PM its zero stands (Night.clockBase), and the text follows. */
let clockBase = 0;
const setClockBase = units => { clockBase = Number.isFinite(Number(units)) ? Math.max(0, Number(units)) : 0; };
const clockText = time => {
    const minutes = Math.round(18 * 60 + (clockBase + Math.max(0, time)) * 0.6) % (24 * 60);
    const hour24 = Math.floor(minutes / 60);
    const minute = minutes % 60;
    return ((hour24 + 11) % 12 + 1) + ":" + String(minute).padStart(2, "0") + " " + (hour24 >= 12 ? "PM" : "AM");
};

const sideOf = cand => {
    const party = String((cand && cand.party) || "").charAt(0).toUpperCase();
    if(party === "D" || party === "R") return party;
    return "O";
};
/* Which caucus a winner counts towards for chamber control. */
const caucusOf = cand => {
    const side = sideOf(cand);
    if(side !== "O") return side;
    const caucus = String((cand && cand.caucus) || "").charAt(0).toUpperCase();
    return caucus === "D" || caucus === "R" ? caucus : "O";
};
/* (A candidate whose party the game's lists do not say – a district's all-party primary – gets no letter.) */
const partyTag = cand => (cand && cand.noParty ? "" : sideOf(cand) === "O" ? "I" : sideOf(cand));
const lastName = cand => {
    const parts = String((cand && cand.name) || "").trim().split(/\s+/);
    return parts.length ? parts[parts.length - 1] : "";
};
const compact = value => {
    if(value >= 1e6) return (value / 1e6).toFixed(value >= 1e7 ? 1 : 2).replace(/\.?0+$/, "") + "M";
    if(value >= 1e3) return Math.round(value / 1e3) + "K";
    return String(Math.round(value));
};
const joinStates = ids => (ids.length <= 1 ? ids.join("") : ids.slice(0, -1).join(", ") + " and " + ids[ids.length - 1]);
const number = value => Math.round(value).toLocaleString("en-US");
const votesText = value => number(value) + (Math.round(Math.abs(value)) === 1 ? " vote" : " votes");
/* A margin as a share of the vote: "0.31%", or "0.004%" when two decimals would say nothing. */
const shareText = share => (share * 100).toFixed(share < 0.0005 ? 3 : 2) + "%";
const nameTag = cand => lastName(cand) + (partyTag(cand) ? " (" + partyTag(cand) + ")" : "");
/* Who leads a set of vote totals and by how much: { first, second, lead, total } (second -1 if nobody else). */
const leadOf = votes => {
    let first = -1;
    let second = -1;
    votes.forEach((value, index) => {
        if(first === -1 || value > votes[first]) { second = first; first = index; }
        else if(second === -1 || value > votes[second]) second = index;
    });
    const total = votes.reduce((sum, value) => sum + Math.max(0, value), 0);
    return { first, second, lead: first === -1 ? 0 : votes[first] - (second === -1 ? 0 : votes[second]), total };
};
const METHOD_TEXT = { machine: "machine recount", hand: "hand recount" };
const SLIP_TEXT = { extra: "A digit too many had been typed", swapped: "Two digits had been typed the wrong way round", dropped: "A digit had been left off" };

/* "Florida", "FL-11", "District 44" … */
const placeOf = race => {
    if(race.type === "usHouse") return race.stateId + "-" + race.district;
    if(race.type === "stateHouse" || race.type === "stateSenate") return "District " + race.district;
    if(race.type === "cityCouncil" || race.type === "schoolBoard") return "seat " + race.district;
    if(race.type === "mayor") return "";
    return race.stateName || race.stateId;
};
/* The office as a headline names it. A legislature is named with its state ("Florida State House"): a
   district number alone does not say whose it is. */
const officeOf = race => ((race.type === "stateHouse" || race.type === "stateSenate") && (race.stateName || race.stateId)
    ? (race.stateName || race.stateId) + " " + race.label : race.label);
/* "Florida" (the presidential race there), "U.S. Senate · Florida", "U.S. House · FL-11",
   "Florida State House · District 98", "Mayor". */
const capitalised = text => (text ? text.charAt(0).toUpperCase() + text.slice(1) : "");
/* The stage of a contest, where it is not simply the general election: "Democratic primary", "Runoff". */
const stageOf = race => {
    const stage = capitalised(offices.stageWords(race.stage, race.party));
    return race.special ? (stage ? "Special · " + stage : "Special") : stage;
};
const titleOf = race => {
    const place = placeOf(race);
    const stage = stageOf(race);
    return (race.type === "president" ? place : officeOf(race) + (place ? " · " + place : "")) + (stage ? " · " + stage : "");
};
/* The many small races: only the ones that change hands or go to the wire make the feed. A state's offices
   below the governor are among them (a state can elect seven on one night). */
const MINOR_TYPES = ["usHouse", "stateHouse", "stateSenate", "cityCouncil", "schoolBoard"].concat(offices.OFFICE_ORDER);
/* "Jaja", "Cornyn and Paxton", "Becerra, Hilton and Porter". */
const listNames = names => (names.length <= 1 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names[names.length - 1]);
/* How far out the desks' idea of a state's turnout has to be before the feed says so (a share of the vote:
   on a night when every state votes that is one state in eight or so). */
const TURNOUT_NEWS = 0.085;
/* Another desk's call of a race, made before the followed desk's: said in passing if it came this much earlier
   (clock units; 100 to the hour), and given an entry of its own at the time if it came well before – a quarter
   of an hour for the big races, three quarters for the many small ones. */
const AHEAD_SAID = 8;
const AHEAD_OWN = 25;
const AHEAD_OWN_MINOR = 75;

/* What happens to the count beyond the counting (see aftermath.js), as feed entries. Every time is read off
   the plan as it stands, so the entries are right again when the feed is rebuilt after a re-timing. */
const aftermathEntries = (night, push) => {
    const racesById = new Map(night.races.map(race => [race.id, race]));
    const boardAt = (race, time) => race.timeline.reported[indexAt(race.timeline, time)];
    const uncalledAt = (race, time) => !(race.analysis && time >= race.analysis.callTime);
    const firstTwo = (race, votes) => {
        const order = race.cands.map((cand, c) => c).sort((a, b) => race.timeline.final[b] - race.timeline.final[a]).slice(0, 2);
        return order.filter(c => votes[c] !== 0).map(c => lastName(race.cands[c]) + " " + (votes[c] > 0 ? "+" : "−") + number(Math.abs(votes[c]))).join(", ");
    };

    night.states.forEach(state => {
        if(!Array.isArray(state.counties)) return;
        const stateRaces = night.races.filter(race => race.stateId === state.id && race.countySources);
        const marks = state.marks;
        const markTime = index => (marks && index !== -1 ? marks.times[index] : null);
        state.counties.forEach((county, countyIndex) => {
            const trouble = county.trouble;
            if(!trouble) return;
            const where = county.name + ", " + state.id;

            /* ---- a figure that turns out to be a mistake ---- */
            const transient = trouble.transient;
            if(transient && Array.isArray(transient.contests) && transient.contests.length) {
                const at = county.plan.times[transient.step];
                const fixedAt = county.plan.times[transient.fixStep];
                const noticed = at + Math.min(6, 0.4 * (fixedAt - at));
                const item = transient.contests.find(entry => racesById.has(entry.raceId));
                const race = item ? racesById.get(item.raceId) : null;
                if(race) {
                    const base = { stateId: state.id, type: race.type, raceId: race.id };
                    /* Did the bad figures change who leads the state while they stood? */
                    const before = leadOf(boardAt(race, at)).first;
                    const during = leadOf(boardAt(race, at + 1e-6)).first;
                    const flipped = before !== -1 && during !== before && uncalledAt(race, at) ? " For a while the mistake put " + lastName(race.cands[during]) + " ahead statewide." : "";
                    const office = race.type === "president" ? "presidential" : race.label;
                    if(transient.type === "double") {
                        const votes = item.detail ? item.detail.votes : 0;
                        push(Object.assign({ t: noticed, kind: "error", text: where + ": the latest batch looks to have been counted twice", detail: "The " + office + " figures jumped by " + votesText(2 * votes) + " where about " + number(votes) + " were due.", weight: 2 }, base));
                        push(Object.assign({ t: fixedAt + 0.01, kind: "fix", text: where + ": a batch had been uploaded twice", detail: "Removes " + votesText(votes) + " from the " + office + " race and every other race on the ballot." + flipped, weight: flipped ? 3 : 2 }, base));
                    } else if(transient.type === "swap" && item.detail && item.detail.cands) {
                        const [a, b] = item.detail.cands.map(c => race.cands[c]);
                        push(Object.assign({ t: noticed, kind: "error", text: where + ": two candidates' totals look switched", detail: "The county's latest " + office + " figures have " + lastName(b) + " where every earlier report had " + lastName(a) + ".", weight: 2 }, base));
                        push(Object.assign({ t: fixedAt + 0.01, kind: "fix", text: where + ": " + lastName(a) + "'s and " + lastName(b) + "'s totals had been entered the wrong way round", detail: flipped.trim(), weight: flipped ? 3 : 2 }, base));
                    } else if(item.detail && Number.isInteger(item.detail.cand)) {
                        const cand = race.cands[item.detail.cand];
                        push(Object.assign({ t: noticed, kind: "error", text: where + ": a figure looks wrong", detail: "The county's latest report gives " + nameTag(cand) + " " + votesText(item.detail.wrong) + " in the " + office + " race.", weight: 2 }, base));
                        push(Object.assign({ t: fixedAt + 0.01, kind: "fix", text: where + ": " + lastName(cand) + " has " + number(item.detail.right) + " votes there, not " + number(item.detail.wrong), detail: (SLIP_TEXT[item.detail.form] || "The figure had been mistyped") + "." + flipped, weight: flipped ? 3 : 2 }, base));
                    }
                }
            }

            /* ---- ballots that were never counted ---- */
            const found = trouble.found;
            if(found && found.when !== null && found.when !== undefined) {
                const ballots = Math.max(1, Math.round(found.share * county.ballots));
                const step = (county.plan.post || []).find(entry => entry.phase === found.when);
                const reportedAt = step ? county.plan.times[step.step] : null;
                /* What it does to the first statewide race on the ballot here. */
                let effect = "";
                const top = stateRaces.find(race => race.post && race.post.phases.some(entry => entry.phase === found.when && entry.items.some(item => item.county === countyIndex)));
                if(top && found.when !== 0) {
                    const votes = top.post.phases.find(entry => entry.phase === found.when).items.find(item => item.county === countyIndex).votes;
                    const gains = firstTwo(top, votes);
                    if(gains) effect = " " + gains + " in the " + (top.type === "president" ? "presidential" : top.label) + " race.";
                }
                const base = { stateId: state.id, type: top ? top.type : null, raceId: top ? top.id : null };
                if(found.when === "canvass" && reportedAt !== null) {
                    push(Object.assign({ t: reportedAt + 0.01, kind: "canvass", text: where + ": the canvass adds " + number(ballots) + " ballots", detail: "They were " + found.text + "." + effect, weight: 2 }, base));
                } else if(found.when === "county" && reportedAt !== null) {
                    const announced = markTime(marks ? marks.canvass : -1);
                    if(announced !== null) push(Object.assign({ t: announced + 0.02, kind: "canvass", text: where + " will count every ballot again", detail: "More voters signed in than ballots were counted.", weight: 2 }, base));
                    push(Object.assign({ t: reportedAt + 0.01, kind: "canvass", text: where + ": the county's recount finds " + number(ballots) + " uncounted ballots", detail: "They were " + found.text + "." + effect, weight: 2 }, base));
                } else if(found.when === 0 && reportedAt !== null) {
                    push(Object.assign({ t: reportedAt + 0.01, kind: "canvass", text: where + ": the recount turns up " + number(ballots) + " uncounted ballots", detail: "They were " + found.text + ".", weight: 3 }, base));
                }
            }
        });
    });

    night.races.forEach(race => {
        const post = race.post;
        if(!post || !race.analysis || race.analysis.runnerUp === -1) return;
        const minor = MINOR_TYPES.includes(race.type);
        const title = titleOf(race);
        const base = { stateId: race.stateId, type: race.type, raceId: race.id };
        const timeline = race.timeline;

        /* ---- a slip in a district race's own reporting ---- */
        const slip = post.transient;
        if(slip && race.areaSource && Number.isInteger(slip.step)) {
            const at = race.areaSource.times[slip.step];
            const fixedAt = race.areaSource.times[slip.step + 1];
            if(slip.type === "swap" && slip.cands) {
                const [a, b] = slip.cands.map(c => race.cands[c]);
                push(Object.assign({ t: fixedAt + 0.01, kind: "fix", text: title + ": " + lastName(a) + "'s and " + lastName(b) + "'s totals had been entered the wrong way round", detail: "Wrong since the report of " + clockText(at) + ".", weight: 1 }, base));
            } else if(Number.isInteger(slip.cand)) {
                const cand = race.cands[slip.cand];
                push(Object.assign({ t: fixedAt + 0.01, kind: "fix", text: title + ": " + lastName(cand) + " had " + number(slip.right) + " votes, not " + number(slip.wrong), detail: (SLIP_TEXT[slip.form] || "The figure had been mistyped") + " in the report of " + clockText(at) + ".", weight: 1 }, base));
            }
        }

        /* ---- lead changes once the counting is over: the canvass, or a recount ---- */
        const lastIndex = timeline.times.length - 1;
        race.analysis.leadChanges.forEach(change => {
            if(!Number.isInteger(change.index) || change.index <= timeline.doneIndex || change.index >= lastIndex) return;
            const leader = race.cands[change.leader];
            const board = timeline.reported[change.index];
            const inRecount = post.recount && !post.recount.waived && Number.isFinite(post.recount.announcedAt) && change.t > post.recount.announcedAt;
            push(Object.assign({ t: change.t + 0.02, kind: "lead", tone: sideOf(leader), text: title + ": " + nameTag(leader) + " takes the lead " + (inRecount ? "in the recount" : "after the canvass"),
                detail: "By " + votesText(leadOf(board).lead) + (inRecount ? ", with counties still to report" : ", with the count still being checked"), weight: minor ? 3 : 5 }, base));
        });

        /* ---- the recount ---- */
        const recount = post.recount;
        if(!recount || !Number.isFinite(recount.announcedAt)) return;
        const start = leadOf(recount.canvassed);
        const leader = race.cands[start.first];
        const trailing = race.cands[start.second];
        if(!leader || !trailing) return;
        const marginText = start.lead === 0 ? "The canvass has " + lastName(leader) + " and " + lastName(trailing) + " tied"
            : nameTag(leader) + " leads by " + votesText(start.lead) + " (" + shareText(shareOn(recount.rule, recount.canvassed)) + ")";
        const stateName = race.stateName || race.stateId;
        const weight = race.type === "president" ? 5 : minor ? 2 : 4;
        if(recount.waived) {
            push(Object.assign({ t: recount.announcedAt, kind: "recount", tone: sideOf(leader), text: title + ": " + nameTag(trailing) + " declines the automatic recount",
                detail: marginText + ", within the " + ruleText(recount.rule) + " at which " + stateName + " recounts. The result stands.", weight: minor ? 2 : 3 }, base));
            return;
        }
        const method = METHOD_TEXT[recount.method] || "recount";
        if(recount.kind === "automatic") {
            push(Object.assign({ t: recount.announcedAt, kind: "recount", text: title + " goes to an automatic recount",
                detail: marginText + ". " + stateName + " recounts within " + ruleText(recount.rule) + (recount.method === "hand" ? ", by hand" : "") + ".", weight }, base));
        } else {
            const names = Array.isArray(recount.counties) && Array.isArray(night.states.get(race.stateId).counties)
                ? recount.counties.map(index => night.states.get(race.stateId).counties[index].name.replace(/ (County|Parish|Borough|Census Area|Municipality)$/i, "")) : null;
            const scope = names ? " in " + names.length + (names.length === 1 ? " county" : " counties") : "";
            const which = names ? " " + joinStates(names) + ": " + (recount.own ? lastName(trailing) + "'s own strongest counties" : lastName(leader) + "'s strongest counties") + "." : "";
            push(Object.assign({ t: recount.announcedAt, kind: "recount", text: title + ": " + nameTag(trailing) + " asks for a recount" + scope,
                detail: marginText + "." + which + " A " + method + (recount.free ? ", at the state's expense." : ", at the campaign's expense."), weight }, base));
        }
        /* Stage by stage. */
        const stages = post.phases.filter(entry => typeof entry.phase === "number");
        const finalLead = leadOf(timeline.final);
        const winner = race.cands[finalLead.first];
        stages.forEach((entry, s) => {
            const inScope = entry.items.filter(item => item.county === -1 || !recount.counties || recount.counties.includes(item.county));
            const times = inScope.map(item => item.times[item.step]).sort((a, b) => a - b);
            if(!times.length) return;
            const endsAt = times[times.length - 1];
            const stageMethod = METHOD_TEXT[(recount.stages[s] || {}).method] || "recount";
            /* Half-way through a statewide stage: where it stands. */
            if(!minor && times.length >= 8) {
                const half = times[Math.floor(times.length / 2)];
                if(half < endsAt - 2) {
                    const board = boardAt(race, half + 1e-6);
                    const now = leadOf(board);
                    push(Object.assign({ t: half + 0.01, kind: "recount", text: title + " " + stageMethod + ": " + (Math.floor(times.length / 2) + 1) + " of " + times.length + " counties in",
                        detail: (now.lead === 0 ? "The race is tied" : nameTag(race.cands[now.first]) + " leads by " + votesText(now.lead)) + " (" + lastName(leader) + " by " + number(start.lead) + " when the recount began)", weight: 1 }, base));
                }
            }
            if(s < stages.length - 1) {
                const board = boardAt(race, endsAt + 1e-6);
                const now = leadOf(board);
                push(Object.assign({ t: endsAt + 0.03, kind: "recount", text: title + ": " + stageMethod + " complete, " + (now.lead === 0 ? "the race tied" : nameTag(race.cands[now.first]) + " ahead by " + votesText(now.lead)),
                    detail: "Still within " + (recount.manual ? ruleText(recount.manual) : "the margin for a hand recount") + ": a hand recount follows.", weight: minor ? 2 : 3 }, base));
            } else if(race.analysis.callPhase !== "recount") {
                /* A race called before its recount ended gets the result of the recount on its own. */
                const moved = Math.abs(finalLead.lead - (recount.canvassed[finalLead.first] - recount.canvassed[finalLead.second]));
                push(Object.assign({ t: endsAt + 0.03, kind: "recount", tone: sideOf(winner), text: title + ": recount complete, " + nameTag(winner) + " wins by " + votesText(finalLead.lead),
                    detail: recount.exact || moved === 0 ? "The recount matched the first count exactly." : "The recount moved the margin by " + votesText(moved) + ".", weight: minor ? 2 : 3 }, base));
            }
        });
    });
};

/* Build the feed.
     night   – anything shaped like game/night.js Night: { states: Map, races: [], maxTime }
     context – { senateHoldovers: { D, R } | null, vicePresidentSide: "D" | "R" | null, senateSeats, houseMajority,
                 electoralMajority }
   Returns entries sorted by time: { t, kind, tone, text, detail, stateId, type, raceId, weight, desk } –
   `desk` is the id of the desk an entry is about (a call, a call taken back, a majority), or null. */
const buildFeed = (night, context) => {
    setClockBase(night.clockBase);
    const ctx = Object.assign({ senateHoldovers: null, vicePresidentSide: null, senateSeats: 100, houseMajority: 218, electoralMajority: 270 }, context || {});
    const entries = [];
    const push = entry => entries.push(Object.assign({ tone: null, detail: "", stateId: null, type: null, raceId: null, weight: 1, desk: null }, entry));

    /* ---- poll closings ---- */
    const closings = new Map();
    const lastClosings = new Map();               // states in two time zones: when their last polls close (pollhours.js)
    const twoStep = new Set();
    const heldBack = new Set();
    night.states.forEach(state => {
        /* Any contest counts, so primary nights (which the desk does not call) still get their closings. */
        const voting = Number.isFinite(state.contests) ? state.contests > 0 : night.races.some(race => race.stateId === state.id);
        if(!voting) return;
        const key = Math.round(state.start);
        if(!closings.has(key)) closings.set(key, []);
        closings.get(key).push(state.id);
        const hours = state.hours;
        /* Where nothing is released before the last polls have closed, the state begins with those. */
        if(hours && hours.split && hours.release === "last") heldBack.add(state.id);
        if(hours && hours.split && hours.release !== "last" && hours.lastClose > state.start + 1e-6) {
            /* Read off a race's own clock where there is one, so that it is right after a re-timing. */
            const held = night.races.find(race => race.stateId === state.id && race.countySources && Number.isInteger(race.callFromIndex));
            const last = Math.round(held ? held.timeline.times[held.callFromIndex] : hours.lastClose);
            if(!lastClosings.has(last)) lastClosings.set(last, []);
            lastClosings.get(last).push(state.id);
            twoStep.add(state.id);
        }
    });
    /* Up to three states are named in full; a longer list goes by postal code, and says how long it is. */
    const places = ids => (ids.length <= 3 ? joinStates(ids.map(id => { const state = night.states.get(id); return (state && state.name) || id; })) : joinStates(ids));
    closings.forEach((ids, time) => {
        ids.sort();
        const later = ids.filter(id => twoStep.has(id));
        /* Every state in the list closes in two steps (Indiana and Kentucky at 6): "most polls". */
        const alone = later.length === ids.length && ids.length <= 3;
        const count = ids.length > 3 ? ids.length + " states." : "";
        const split = !later.length ? ""
            : alone ? "Last polls an hour later; no calls before then."
            : places(later) + ": last polls an hour later; no calls before then.";
        /* Where nothing is released before the last polls have closed, this is the state's last closing. */
        const held = ids.filter(id => heldBack.has(id));
        const waited = !held.length ? ""
            : ids.length === 1 ? "Most of the state closed an hour ago; results start now."
            : "Most of " + places(held) + " closed an hour ago; results start now.";
        push({ t: time, kind: "close", text: (alone ? "Most polls close in " : held.length && ids.length === 1 ? "Last polls close in " : "Polls close in ") + places(ids),
            detail: [count, split, waited].filter(Boolean).join(" "), weight: 2 });
    });
    lastClosings.forEach((ids, time) => {
        ids.sort();
        push({ t: time, kind: "close", text: "Last polls close in " + places(ids), detail: (ids.length === 1 ? "The desks can now call the state." : "The desks can now call these states."), weight: 2 });
    });

    /* ---- states that release nothing for a while after their polls close ---- */
    night.states.forEach(state => {
        const voting = Number.isFinite(state.contests) ? state.contests > 0 : night.races.some(race => race.stateId === state.id);
        if(!voting || !(state.hold >= 20) || !Array.isArray(state.counties) || !state.counties.length) return;
        const first = Math.min(...state.counties.map(county => county.plan.times[1]));
        if(!Number.isFinite(first)) return;
        const rule = state.culture && Array.isArray(state.culture.hold) ? state.culture.hold : null;
        const name = state.name || state.id;
        let text = name + ": results held back";
        let detail = "Polling places are open late; first results around " + clockText(first) + ".";
        if(rule && rule[1] >= 150) { text = name + ": no results until the last voter in line has voted"; detail = ""; }
        else if(rule) { text = name + ": first results around " + clockText(first); detail = ""; }
        push({ t: state.start + 0.01, kind: "hold", text, detail, stateId: state.id, weight: 1 });
    });

    /* ---- turnout that is not what was expected ----
       Said once per state, when a third of its vote is in and the desks have moved their estimate of the
       total by enough to matter: more is still out than the count suggested, or less. */
    night.states.forEach(state => {
        const miss = Number(state.turnout) || 0;
        const voting = Number.isFinite(state.contests) ? state.contests > 0 : false;
        if(!voting || Math.abs(miss) < TURNOUT_NEWS || !Array.isArray(state.counties) || !state.counties.length) return;
        const race = night.races.find(item => item.stateId === state.id && item.countySources && item.timeline.total > 0 && !offices.isPrimaryStage(item.stage));
        if(!race) return;
        const timeline = race.timeline;
        let at = -1;
        for(let i = 1; i < timeline.times.length && i <= timeline.doneIndex; i += 1) {
            if(timeline.reported[i].reduce((sum, value) => sum + value, 0) >= 0.33 * timeline.total) { at = i; break; }
        }
        if(at === -1 || at >= timeline.doneIndex) return;
        const first = timeline.total * (1 + miss);
        const name = state.name || state.id;
        /* (the desks expected too many: turnout is below what they thought, and the other way round) */
        push({ t: timeline.times[at] + 0.02, kind: "turnout", stateId: state.id, weight: 1,
            text: name + ": turnout is running " + (miss < 0 ? "above" : "below") + " what was expected",
            detail: "The desks expected about " + compact(first) + " votes for " + (race.type === "president" ? "President" : race.label) + "." });
    });

    /* ---- race calls ----
       Several desks call the night's races (see desks.js), each in its own time. The feed follows one of them
       call by call – the one the game's own projections follow. Of the others it reports what is news: the
       first call of a race that matters when it comes well before that desk's, who gets to a majority first,
       and any call that has to be taken back. A night without desks of its own (a plain list of races with
       one analysis each) is reported as that one desk's. */
    const followId = night.followId || null;
    const deskName = id => { const found = (night.desks || []).find(desk => desk.id === id); return found ? found.name : id ? String(id).toUpperCase() : null; };
    const senateMajority = Math.floor(ctx.senateSeats / 2) + 1;
    const analysisOf = (race, deskId) => (deskId === followId || !deskId ? race.analysis : race.calls ? race.calls[deskId] || null : null);
    const primaryNight = race => offices.isPrimaryStage(race.stage);
    /* A call in a headline. `found` is the analysis it comes from (a contest from which several go on is
       called for all of them at once), or a candidate's index for a call made for one candidate. */
    const callText = (race, found) => {
        const analysis = found && typeof found === "object" ? found : null;
        if(analysis && analysis.kind === "advance") {
            const names = analysis.advancing.map(index => race.cands[index]).filter(Boolean);
            /* A general election nobody won outright: the parties matter. A primary: they are all of one. */
            if(!primaryNight(race)) return titleOf(race) + ": to a runoff, " + names.map(nameTag).join(" against ");
            return titleOf(race) + ": " + listNames(names.map(lastName)) + (analysis.runoff ? (names.length === 2 ? " head" : " go") + " to a runoff" : " advance");
        }
        const cand = race.cands[analysis ? analysis.winner : found];
        const place = placeOf(race);
        if(race.type === "president" && !stageOf(race)) return lastName(cand) + " wins " + place;
        if(primaryNight(race)) return titleOf(race) + ": " + lastName(cand) + " wins";
        return titleOf(race) + ": " + lastName(cand) + " (" + partyTag(cand) + ") " + (cand.incumbent === true ? "re-elected" : "wins");
    };
    /* A span of the night in words: "12 minutes", "an hour", "1 hour 42 minutes" (never "1.7 hours"). */
    const minutesText = units => {
        const minutes = Math.max(1, Math.round(units * 0.6));
        if(minutes < 60) return minutes + (minutes === 1 ? " minute" : " minutes");
        const hours = Math.floor(minutes / 60), rest = minutes % 60;
        return (hours === 1 && !rest ? "an hour" : hours + (hours === 1 ? " hour" : " hours")) + (rest ? " " + rest + (rest === 1 ? " minute" : " minutes") : "");
    };

    /* When one desk's calls add up to a President, a Senate, a House: [{ t, kind: "president" | "usSenate" |
       "usHouse", … }], and its calls in order. */
    const tally = deskId => {
        const list = night.races.map(race => ({ race, analysis: analysisOf(race, deskId) })).filter(item => item.analysis && item.race.cands.length > 0)
            .sort((a, b) => a.analysis.callTime - b.analysis.callTime);
        /* Only a general election that has a winner tonight adds to a party's seats or a candidate's electors:
           not a primary, and not a race that is going to a runoff. */
        const decides = item => !primaryNight(item.race) && item.analysis.kind !== "advance";
        const senate = ctx.senateHoldovers ? { D: ctx.senateHoldovers.D || 0, R: ctx.senateHoldovers.R || 0, done: false } : null;
        const house = { D: 0, R: 0, done: false };
        const electoral = new Map();
        const events = [];
        let president = null;
        list.filter(decides).forEach(({ race, analysis }) => {
            const winner = race.cands[analysis.winner];
            if(!winner) return;
            const time = analysis.callTime;
            if(race.type === "president") {
                race.cands.forEach(cand => {
                    const votes = Number(cand.electoralVotes) || 0;
                    if(votes > 0) electoral.set(cand.name, { cand, votes: ((electoral.get(cand.name) || {}).votes || 0) + votes });
                });
                if(!president) electoral.forEach(entry => { if(!president && entry.votes >= ctx.electoralMajority) { president = { t: time, cand: entry.cand, votes: entry.votes }; events.push(Object.assign({ kind: "president" }, president)); } });
            } else if(race.type === "usSenate" && senate && !senate.done) {
                const side = caucusOf(winner);
                if(side === "D" || side === "R") senate[side] += 1;
                ["D", "R"].forEach(side2 => { if(!senate.done && senate[side2] >= senateMajority) { senate.done = true; events.push({ kind: "usSenate", t: time, side: side2, seats: senate[side2] }); } });
            } else if(race.type === "usHouse" && !house.done) {
                const side = caucusOf(winner);
                if(side === "D" || side === "R") house[side] += 1;
                ["D", "R"].forEach(side2 => { if(!house.done && house[side2] >= ctx.houseMajority) { house.done = true; events.push({ kind: "usHouse", t: time, side: side2, seats: house[side2] }); } });
            }
        });
        return { list, events, senate, president };
    };
    const own = tally(followId);
    const calls = own.list.map(item => item.race);
    const presidentElect = own.president;
    const senate = own.senate;
    const others = (night.desks || []).filter(desk => desk.id !== followId).map(desk => desk.id);
    /* The earliest call of each race by any other desk: Map(race → { id, analysis }). */
    const firstElsewhere = new Map();
    if(others.length) night.races.forEach(race => {
        let best = null;
        others.forEach(id => { const analysis = race.calls ? race.calls[id] : null; if(analysis && (!best || analysis.callTime < best.analysis.callTime)) best = { id, analysis }; });
        if(best) firstElsewhere.set(race, best);
    });

    own.list.forEach(({ race, analysis }) => {
        const winner = race.cands[analysis.winner];
        if(!winner) return;
        const time = analysis.callTime;
        const through = analysis.kind === "advance" ? analysis.advancing : [analysis.winner];
        const loserIncumbent = race.cands.find((cand, index) => !through.includes(index) && cand.incumbent === true);
        /* (A president who loses a state has lost a state, not the office.) */
        const flip = Boolean(loserIncumbent) && race.type !== "president";
        const unopposed = analysis.runnerUp === -1;
        const text = callText(race, analysis);
        /* (In a state that closes in two steps the count is an hour old when the race can first be called.) */
        const closeText = found => (found.callCounted > 0.005 ? "as the last polls closed, with " + Math.round(found.callCounted * 100) + "% counted" : "as polls closed");
        const countedText = found => (found.calledAtClose ? closeText(found) : "with " + Math.round(found.callCounted * 100) + "% counted");
        let detail = "Called " + countedText(analysis);
        const recount = race.post && race.post.recount && !race.post.recount.waived ? race.post.recount : null;
        const finalLead = race.post && race.timeline ? leadOf(race.timeline.final) : null;
        if(unopposed) detail = "Unopposed";
        else if(analysis.kind === "ranked") {
            /* The last round is the news: its two figures, and whether it turned the first choices round. */
            const rounds = race.ranked.rounds, last = rounds[rounds.length - 1];
            /* (to as many places as it takes to tell the two apart: a round can end 50.01 to 49.99) */
            let places = 1;
            const figure = index => (100 * last.votes[index] / last.total).toFixed(places);
            while(places < 3 && last.total > 0 && analysis.runnerUp !== -1 && figure(analysis.winner) === figure(analysis.runnerUp)) places += 1;
            const share = index => (last.total > 0 && index !== -1 ? figure(index) + "%" : "");
            detail = "Round " + rounds.length + (analysis.runnerUp !== -1 ? ": " + share(analysis.winner) + " to " + share(analysis.runnerUp) : "")
                + (race.ranked.leader !== analysis.winner && race.cands[race.ranked.leader] ? " · " + lastName(race.cands[race.ranked.leader]) + " led on first choices" : "");
        } else if(race.rankedChoice && race.completeOnly) detail = "Decided by ranked-choice transfers once the count was complete";
        else if(analysis.callPhase === "recount" && recount && finalLead) {
            const before = leadOf(recount.canvassed);
            detail = "Called once the recount was complete: wins by " + votesText(finalLead.lead)
                + (before.lead === 0 ? ". The count had been tied before the recount"
                    : before.first !== finalLead.first ? ". The recount overturned a lead of " + votesText(before.lead) + " for " + lastName(race.cands[before.first])
                    : recount.exact || before.lead === finalLead.lead ? ". The recount matched the first count exactly" : " (" + votesText(before.lead) + " before it)");
        } else if(analysis.callPhase === "canvass" && finalLead) detail = "Called once the canvass was in: wins by " + votesText(finalLead.lead);
        else if(recount && Number.isInteger(analysis.callIndex) && analysis.callIndex >= race.timeline.doneIndex) detail = "Called with the count complete" + (Number.isFinite(recount.announcedAt) && time > recount.announcedAt ? ": the margin is too wide for a recount to overturn" : "");
        if(analysis.kind === "advance") {
            /* What the board showed is the news: how far short of winning outright, and who was left behind. */
            const shown = race.timeline ? race.timeline.reported[indexAt(race.timeline, time + 1e-6)] : null;
            const total = shown ? shown.reduce((sum, value) => sum + value, 0) : 0;
            const shares = total > 0 ? analysis.advancing.map(index => lastName(race.cands[index]) + " " + (100 * shown[index] / total).toFixed(1) + "%").join(", ") : "";
            detail = "Called with " + Math.round(analysis.callCounted * 100) + "% counted" + (shares ? " · " + shares : "")
                + (analysis.runoff && race.advance && Number.isFinite(race.advance.threshold) ? " · " + Math.round(race.advance.threshold * 100) + "% was needed to win outright" : "");
            if(flip) detail = loserIncumbent.name + ", the incumbent, is out · " + detail;
        } else if(flip) detail = "Defeats " + loserIncumbent.name + (primaryNight(race) ? ", the incumbent" : " (" + partyTag(loserIncumbent) + ")") + " · " + detail;

        /* Against the raters: most of those who rated the race had it leaning the other way, or further.
           The one who was surest is named. */
        let upset = false;
        const rated = typeof ctx.ratings === "function" && !primaryNight(race) && analysis.kind !== "advance" && !unopposed ? ctx.ratings(race) : null;
        const sign = sideOf(winner) === "D" ? 1 : sideOf(winner) === "R" ? -1 : 0;
        if(rated && sign) {
            const given = raters.RATERS.filter(rater => rated[rater.id] !== null && rated[rater.id] !== undefined);
            const against = given.filter(rater => Math.sign(rated[rater.id]) === -sign && Math.abs(rated[rater.id]) >= 2).sort((a, b) => Math.abs(rated[b.id]) - Math.abs(rated[a.id]));
            if(against.length * 2 > given.length) {
                upset = true;
                detail = against[0].short + " had it " + raters.labelOf(against[0], rated[against[0].id]) + " · " + detail;
            }
        }
        /* The House has hundreds of seats; only the ones that change hands, go to the wire or go against
           the ratings make the feed. */
        const minor = MINOR_TYPES.includes(race.type);
        const notable = !minor || flip || upset || (!unopposed && analysis.finalMargin < 0.04) || Boolean(race.post && race.post.recount);
        /* Somebody else got there first: by long enough to be worth saying, and (for the many small races)
           by long enough to be worth an entry of its own. */
        const first = firstElsewhere.get(race);
        const ahead = first && !unopposed ? time - first.analysis.callTime : 0;
        if(notable && first && ahead >= AHEAD_SAID) {
            if(ahead >= (minor ? AHEAD_OWN_MINOR : AHEAD_OWN)) {
                push({ t: first.analysis.callTime, kind: "call", desk: first.id, tone: sideOf(winner), text, detail: "First to call it, " + countedText(first.analysis),
                    stateId: race.stateId, type: race.type, raceId: race.id, weight: minor ? 1 : 2 });
            }
            detail += " · " + deskName(first.id) + " called it " + minutesText(ahead) + " earlier";
        }
        /* A ranked-choice race is first called as going to a tabulation. */
        if(analysis.kind === "ranked" && analysis.tab && analysis.tab.time < time) {
            const shown = race.timeline.reported[indexAt(race.timeline, analysis.tab.time + 1e-6)];
            const total = shown.reduce((sum, value) => sum + value, 0);
            const shares = total > 0 ? shown.map((votes, index) => index).sort((a, b) => shown[b] - shown[a]).slice(0, 3).map(index => lastName(race.cands[index]) + " " + (100 * shown[index] / total).toFixed(1) + "%").join(", ") : "";
            push({ t: analysis.tab.time, kind: "call", step: "tabulation", desk: race.calls && race.calls[followId] ? followId : null, text: titleOf(race) + ": to ranked-choice tabulation",
                detail: "Called with " + Math.round(analysis.tab.counted * 100) + "% counted" + (shares ? " · " + shares : ""), stateId: race.stateId, type: race.type, raceId: race.id, weight: minor ? 2 : 3 });
        }
        if(notable) {
            /* (A race the followed desk does not cover is called by the plain rule: nobody's name goes on it.) */
            push({ t: time, kind: "call", desk: race.calls && race.calls[followId] ? followId : null, tone: sideOf(winner), text, detail, stateId: race.stateId, type: race.type, raceId: race.id, weight: minor ? 2 : (flip ? 4 : 3) });
        }
    });

    /* The rounds of a ranked-choice tabulation, as the state publishes them: who is out, and how the rest
       stand. (The last round is the call's.) */
    night.races.forEach(race => {
        const ranked = race.ranked;
        if(!ranked || !Array.isArray(ranked.rounds)) return;
        for(let r = 1; r < ranked.rounds.length - 1; r += 1) {
            const at = roundTime(ranked, r);
            const round = ranked.rounds[r], gone = race.cands[ranked.order[r - 1]];
            if(!Number.isFinite(at) || !gone) continue;
            const standing = round.votes.map((votes, index) => index).filter(index => round.votes[index] !== null).sort((a, b) => round.votes[b] - round.votes[a]);
            push({ t: at, kind: "tabulation", text: titleOf(race) + ": " + nameTag(gone) + " eliminated",
                detail: "Round " + (r + 1) + " · " + standing.map(index => lastName(race.cands[index]) + " " + (100 * round.votes[index] / round.total).toFixed(1) + "%").join(", "),
                stateId: race.stateId, type: race.type, raceId: race.id, weight: MINOR_TYPES.includes(race.type) ? 1 : 2 });
        }
    });

    /* A call that had to be taken back, whoever made it and whatever the race. */
    night.races.forEach(race => {
        const ids = race.calls ? Object.keys(race.calls) : [];
        const seen = new Set();
        ids.concat(followId && !ids.includes(followId) ? [followId] : []).forEach(id => {
            const analysis = analysisOf(race, id);
            const wrong = analysis ? analysis.wrong : null;
            if(!wrong || seen.has(analysis) || !race.cands[wrong.cand]) return;
            seen.add(analysis);
            const minor = MINOR_TYPES.includes(race.type);
            const called = race.cands[wrong.cand];
            const name = deskName(id) || "The desk";
            const title = titleOf(race);
            /* (the board as it stands when the call is taken back, a little after the desk saw it had to be) */
            const board = race.timeline.reported[Math.max(Math.min(wrong.retractIndex, race.timeline.reported.length - 1), indexAt(race.timeline, wrong.retractTime + 1e-6))];
            const now = leadOf(board);
            const counted = race.timeline.total > 0 ? board.reduce((sum, value) => sum + value, 0) / race.timeline.total : 0;
            push({ t: wrong.time, kind: "call", desk: id, tone: sideOf(called), text: callText(race, wrong.cand), detail: wrong.index === 0 ? "Called as polls closed" : "Called with " + Math.round(wrong.counted * 100) + "% counted",
                stateId: race.stateId, type: race.type, raceId: race.id, weight: minor ? 2 : 3 });
            push({ t: wrong.retractTime, kind: "retract", desk: id, text: title + ": " + name + " withdraws its call for " + nameTag(called),
                detail: (now.first !== -1 && now.first !== wrong.cand ? nameTag(race.cands[now.first]) + " has moved ahead by " + votesText(now.lead) : "The lead is down to " + votesText(now.lead))
                    + " with " + Math.round(counted * 100) + "% counted. " + name + " had called the race " + minutesText(wrong.retractTime - wrong.time) + " earlier.",
                stateId: race.stateId, type: race.type, raceId: race.id, weight: minor ? 3 : 5 });
        });
    });

    /* Majorities, as the followed desk's calls add up to them – and as another desk's did first. */
    const controlText = event => (event.kind === "president" ? event.cand.name + " is elected President"
        : (event.side === "D" ? "Democrats" : "Republicans") + " will control the " + (event.kind === "usSenate" ? "Senate" : "House"));
    const controlDetail = event => (event.kind === "president" ? event.votes + " electoral votes and counting" : event.seats + " seats secured");
    const controlTone = event => (event.kind === "president" ? sideOf(event.cand) : event.side);
    own.events.forEach(event => {
        push({ t: event.t + 0.01, kind: "control", desk: followId, tone: controlTone(event), text: controlText(event), detail: controlDetail(event), type: event.kind, weight: event.kind === "president" ? 6 : 5 });
    });
    if(others.length) {
        const elsewhere = others.map(id => ({ id, events: tally(id).events }));
        ["president", "usSenate", "usHouse"].forEach(kind => {
            let first = null;
            elsewhere.forEach(item => { const event = item.events.find(entry => entry.kind === kind); if(event && (!first || event.t < first.event.t)) first = { id: item.id, event }; });
            const mine = own.events.find(entry => entry.kind === kind);
            if(!first || (mine && first.event.t > mine.t - 8)) return;
            push({ t: first.event.t + 0.01, kind: "control", desk: first.id, tone: controlTone(first.event), text: controlText(first.event),
                detail: "On " + deskName(first.id) + "'s calls: " + controlDetail(first.event) + (followId ? ". " + deskName(followId) + " has not called it." : ""), type: kind, weight: kind === "president" ? 5 : 4 });
        });
    }

    /* A Senate nobody has won tonight because seats are still to be filled in runoffs: said once the last
       of tonight's Senate races is called. (In January 2021 control of the Senate came down to two runoffs
       in Georgia, nine weeks after the election.) */
    if(senate && !senate.done) {
        const waiting = own.list.filter(item => item.race.type === "usSenate" && !primaryNight(item.race) && item.analysis.kind === "advance" && item.analysis.runoff);
        const reach = Math.max(senate.D, senate.R) + waiting.length;
        if(waiting.length && (reach >= senateMajority || (reach * 2 === ctx.senateSeats && Math.min(senate.D, senate.R) + waiting.length >= reach))) {
            const senateCalls = own.list.filter(item => item.race.type === "usSenate" && !primaryNight(item.race));
            const time = senateCalls.reduce((latest, item) => Math.max(latest, item.analysis.callTime), 0);
            const where = joinStates(waiting.map(item => item.race.stateName || item.race.stateId));
            /* (A side with half the seats and the Vice President's vote has the Senate whatever a runoff brings.) */
            const half = senate.D !== senate.R && Math.max(senate.D, senate.R) * 2 === ctx.senateSeats ? (senate.D > senate.R ? "D" : "R") : null;
            const breaker = calls.some(race => race.type === "president") ? (presidentElect ? sideOf(presidentElect.cand) : null) : ctx.vicePresidentSide;
            if(half && breaker === half) {
                push({ t: Math.max(time, presidentElect ? presidentElect.t : 0) + 0.03, kind: "control", desk: followId, tone: half, text: (half === "D" ? "Democrats" : "Republicans") + " will control the Senate",
                    detail: Math.max(senate.D, senate.R) + " seats and the Vice President's tie-breaking vote, whatever the runoff" + (waiting.length === 1 ? "" : "s") + " in " + where + (waiting.length === 1 ? " brings" : " bring"), type: "usSenate", weight: 5 });
            } else push({ t: time + 0.03, kind: "control", desk: followId, tone: null, text: "Control of the Senate rests on the runoff" + (waiting.length === 1 ? "" : "s") + " in " + where,
                detail: "Without " + (waiting.length === 1 ? "that seat" : "those " + waiting.length + " seats") + ": Democrats " + senate.D + ", Republicans " + senate.R + ". " + senateMajority + " make a majority.", type: "usSenate", weight: 5 });
        }
    }

    /* A Senate that ends level belongs to the Vice President's party: the one elected tonight if the
       presidency is on the ballot, otherwise the one in office. */
    if(senate && !senate.done && senate.D === senate.R && senate.D * 2 === ctx.senateSeats) {
        const senateCalls = calls.filter(race => race.type === "usSenate");
        if(senateCalls.length) {
            const lastCall = senateCalls[senateCalls.length - 1].analysis.callTime;
            const presidential = calls.some(race => race.type === "president");
            const name = side => (side === "D" ? "Democrats" : "Republicans");
            let side = null;
            let time = lastCall;
            let detail = "The Vice President's tie-breaking vote decides control";
            if(presidential) {
                const winnerSide = presidentElect ? sideOf(presidentElect.cand) : "O";
                if(winnerSide === "D" || winnerSide === "R") {
                    side = winnerSide;
                    time = Math.max(lastCall, presidentElect.t);
                    detail = name(side) + " will control it with the new Vice President's tie-breaking vote";
                }
            } else if(ctx.vicePresidentSide === "D" || ctx.vicePresidentSide === "R") {
                side = ctx.vicePresidentSide;
                detail = name(side) + " control it with the Vice President's tie-breaking vote";
            }
            push({ t: time + 0.02, kind: "control", desk: followId, tone: side, text: "The Senate is tied " + senate.D + "–" + senate.R, detail, type: "usSenate", weight: 5 });
        }
    }

    /* ---- lead changes and decisive batches in statewide races that are still open ---- */
    night.races.forEach(race => {
        if(!race.countySources || !race.analysis || race.analysis.runnerUp === -1) return;
        const analysis = race.analysis;
        const place = placeOf(race);
        const inParty = offices.isPrimaryStage(race.stage);
        const title = race.type === "president" && !stageOf(race) ? place : titleOf(race);
        /* Who leads, as far as a reader of the feed knows: a lead too short to report changes nothing, so
           whoever comes back in front after one has not "taken the lead" again. */
        const opening = analysis.leadChanges[0];
        let held = opening && Number.isInteger(opening.index) && opening.index > 0 ? leadOf(race.timeline.reported[opening.index - 1]).first : -1;
        analysis.leadChanges.forEach((change, index) => {
            /* Early see-sawing is noise: only report a lead that holds for a quarter of an hour. */
            const next = analysis.leadChanges[index + 1];
            const lasting = !(next && next.t - change.t < 25);
            const was = held;
            if(lasting) held = change.leader;
            if(change.t >= analysis.callTime || change.counted < 0.2) return;
            if(Number.isInteger(change.index) && change.index > race.timeline.doneIndex) return;      // after the count: see aftermathEntries
            if(!lasting || change.leader === was) return;
            const leader = race.cands[change.leader];
            push({ t: change.t, kind: "lead", tone: sideOf(leader), text: race.type === "president" && !stageOf(race) ? lastName(leader) + " takes the lead in " + place : title + ": " + lastName(leader) + (inParty ? "" : " (" + partyTag(leader) + ")") + " takes the lead",
                detail: Math.round(change.counted * 100) + "% counted", stateId: race.stateId, type: race.type, raceId: race.id, weight: 2 });
        });
    });

    /* One entry per big county batch, for states with a race worth watching (decided by under 10 points). */
    night.states.forEach(state => {
        const watched = night.races.filter(race => race.stateId === state.id && race.countySources && race.analysis && race.analysis.runnerUp !== -1 && race.analysis.finalMargin < 0.10);
        if(!watched.length) return;
        const lastCall = Math.max.apply(null, watched.map(race => race.analysis.callTime));
        const stateBallots = state.counties.reduce((sum, county) => sum + county.ballots, 0);
        const batches = [];
        state.counties.forEach(county => {
            for(let k = 1; k <= county.plan.visible; k += 1) {
                const share = county.ballots * (county.plan.mass[k] - county.plan.mass[k - 1]) / Math.max(1, stateBallots);
                if(share < 0.035 || county.plan.times[k] >= lastCall) continue;
                const delta = county.plan.release[k].map((value, m) => (value - county.plan.release[k - 1][m]) * county.shares[m]);
                const total = delta.reduce((sum, value) => sum + value, 0);
                let main = 0;
                for(let m = 1; m < 4; m += 1) if(delta[m] > delta[main]) main = m;
                const kind = total > 0 && delta[main] / total > 0.7 ? METHOD_LABELS[main] + " ballots" : "A mixed batch";
                batches.push({ t: county.plan.times[k], share, county: county.name, ballots: county.ballots * (county.plan.mass[k] - county.plan.mass[k - 1]), kind });
            }
        });
        batches.sort((a, b) => b.share - a.share).slice(0, 4).forEach(batch => {
            push({ t: batch.t, kind: "batch", text: state.name + ": " + batch.county + " reports " + compact(batch.ballots) + " votes",
                detail: batch.kind + " · " + Math.round(batch.share * 100) + "% of the state's vote", stateId: state.id, weight: 1 });
        });
    });

    /* A big county whose count is running late, once it shows: said for the counties that are a good part
       of their state, and only where a race is still open when it does. */
    night.states.forEach(state => {
        if(!Array.isArray(state.counties) || !state.counties.length) return;
        const stateBallots = state.counties.reduce((sum, county) => sum + county.ballots, 0);
        const open = night.races.filter(race => race.stateId === state.id && race.countySources && race.analysis && race.analysis.runnerUp !== -1);
        state.counties.forEach(county => {
            if(!county.fault || !(stateBallots > 0) || county.ballots / stateBallots < 0.04) return;
            const plan = county.plan;
            const last = Number.isInteger(plan.lastCount) ? Math.min(plan.lastCount, plan.times.length - 1) : plan.times.length - 1;
            if(last < 2) return;
            /* When a county of its size would have been half done. */
            const at = plan.times[1] + (plan.times[last] - plan.times[1]) * 0.5 / county.fault.factor;
            if(!open.some(race => race.analysis.callTime > at)) return;
            let step = 0;
            for(let k = 1; k < plan.times.length; k += 1) if(at > plan.times[k]) step = k;
            push({ t: at, kind: "delay", text: county.name + ", " + state.id + ": the count is running late", stateId: state.id, weight: 2,
                detail: county.fault.reason + " The county has " + Math.round(100 * county.ballots / stateBallots) + "% of the state's vote, and " + Math.round(100 * plan.mass[step]) + "% of its own is counted." });
        });
    });

    aftermathEntries(night, push);

    entries.sort((a, b) => a.t - b.t || b.weight - a.weight);
    return entries;
};

/* Entries visible at `time`, newest first. */
const visibleFeed = (entries, time) => {
    const out = [];
    for(let i = 0; i < entries.length; i += 1) {
        if(time > entries[i].t) out.push(entries[i]);
        else break;
    }
    return out.reverse();
};

/* The next poll closing after `time`: { t, text } or null. */
const nextClosing = (entries, time) => entries.find(entry => entry.kind === "close" && entry.t >= time) || null;

/* Current board of a race as tidy rows for display. */
const boardRows = (race, time) => {
    const index = indexAt(race.timeline, time);
    const reported = displayed(race, race.timeline.reported[index]);
    const counted = reported.reduce((sum, value) => sum + value, 0);
    /* Ties (including the empty board before any votes) keep ballot order, so the order never hints at the result. */
    return race.cands.map((cand, c) => ({
        name: cand.name, party: partyTag(cand), side: sideOf(cand), incumbent: cand.incumbent === true, index: c,
        votes: Math.round(reported[c]), share: counted > 0 ? reported[c] / counted : 0
    })).sort((a, b) => b.votes - a.votes || a.index - b.index);
};

module.exports = { buildFeed, visibleFeed, nextClosing, boardRows, clockText, setClockBase, sideOf, caucusOf, partyTag, lastName, compact, placeOf, titleOf, stageOf, listNames, leadOf, votesText, shareText, nameTag, METHOD_TEXT };
