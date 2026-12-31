/* Decision Desk – ui/desk.js
   What the player sees on election night:

     – a strip in the tab bar with the Eastern-time clock and the latest headline (click it to open the Desk);
       it and everything below is set the way a newspaper sets a results page (styles/decision-desk.css):
       the serif for what is news, the sans for what is reference, hairlines and no boxes, a party as a
       square of its colour, a call as a tick;
     – the Desk, a movable panel with six views:
         Feed      the night as a running commentary
         State     the race in the state selected on the map: what is counted, by ballot type, and what is still
                   out; where it is heading (an estimate made from the count, not from the result); every
                   county against its benchmark; and which desks have called it
         Races     every race of the type being viewed, with its status
         Desks     the decision desks side by side: what each has called, who was first, what was taken back
         Recounts  every recount of the night – why, where, how far along, the count before and after – and
                   what has had to be corrected
         Settings  the mod's options

   On a night the mod is not reporting (realistic reporting switched off, or a night it could not plan) the
   strip says so and the Desk offers just the Settings, so there is always a way back.

   Everything shown is what a viewer could know at that moment: boards and margins are votes reported so far,
   a county that has finished counting shows as complete whatever its canvass will turn up, and a recount is
   only spoken of once it has been announced.
   The interface lives inside the game's own election-night element, so it disappears with it. */

"use strict";

const env = require("../game/env.js");
const settings = require("../settings.js");
const controller = require("../controller.js");
const desk = require("../engine/desk.js");
const { METHOD_LABELS, METHOD_SHORT, countingTags } = require("../engine/profiles.js");
const { visibleFeed, nextClosing, boardRows, clockText, sideOf, caucusOf, partyTag, lastName, placeOf, titleOf, stageOf, listNames, leadOf, votesText, shareText, nameTag, METHOD_TEXT } = require("../engine/feed.js");
const { closeRows, bandsText } = require("../engine/closest.js");
const offices = require("../engine/offices.js");
const baconator = require("../compat/baconator.js");
const crazies = require("../compat/crazies.js");
const { ruleText, lawText, shareOn } = require("../engine/recount.js");
const { readAgainst, neededOfRest } = require("../engine/benchmarks.js");
const { chanceOf } = require("../engine/estimate.js");
const raters = require("../engine/raters.js");
const { h, clear, fmt, icon } = require("./dom.js");
const find = require("./find.js");
const specialResults = require("./special.js");
const { setClockBase } = require("../engine/feed.js");

const PREFS_KEY = "decisionDesk.ui.v1";
const METHOD_KEYS = ["early", "mail", "eday", "late"];
/* The races counted county by county: the game's three, and the statewide offices another mod may add. */
const COUNTY_TYPES = ["president", "usSenate", "governor"].concat(offices.OFFICE_ORDER);
const TYPE_LABELS = Object.assign({
    president: "President", usSenate: "U.S. Senate", governor: "Governor", usHouse: "U.S. House", stateHouse: "State House",
    stateSenate: "State Senate", mayor: "Mayor", cityCouncil: "City Council", schoolBoard: "School Board", all: "Statewide offices"
}, offices.OFFICE_LABELS);

/* The kind of race on show: the game's open tab – or, while another mod has a tab of its own open for a
   statewide office (Lt. Governor, Attorney General …), that office; "all" for its overview of every office. */
const shownType = () => {
    const type = baconator.shownOffice() || env.openType();
    if(!ui.night || !specialTab() || ui.night.racesByType.has(type)) return type;
    // A calendar tab can be on top of a regular off-year ballot. Keep
    // State and Races on a regular office that is actually up tonight.
    return ["president","governor","usSenate","usHouse"].find(key => ui.night.racesByType.has(key))
        || ui.night.races[0]?.type || type;
};
const racesShown = type => (!ui.night ? [] : type === "all" ? [].concat(...offices.OFFICE_ORDER.map(key => ui.night.racesByType.get(key) || [])) : ui.night.racesByType.get(type) || []);
const isPrimary = race => offices.isPrimaryStage(race.stage);
/* A call in a few words: "Jaja wins", "Cornyn and Paxton to a runoff", "Becerra and Hilton advance". */
const outcomeText = (race, analysis) => {
    const found = analysis || race.analysis;
    if(found.kind === "advance") return listNames(found.advancing.map(index => lastName(race.cands[index]))) + (found.runoff ? " to a runoff" : " advance");
    return lastName(race.cands[found.winner]) + " wins";
};
/* The candidates a call is for (one, or everyone who advances). */
const calledFor = (race, analysis) => ((analysis || race.analysis).kind === "advance" ? (analysis || race.analysis).advancing : [(analysis || race.analysis).winner]);
/* "U.S. Senate", "U.S. Senate · Democratic primary", "Governor · Runoff". */
const contestLabel = race => { const stage = race.special ? "Special" : stageOf(race); return (TYPE_LABELS[race.type] || race.label) + (stage ? " · " + stage : ""); };
/* A contest's place in a table: "Texas", "TX-7"; on a primary night with its party, "Texas (D)"; a Senate
   special another mod counts (Night.outsideOf), "Montana (special)". */
const placeLabel = (race, byDistrict) => {
    const place = byDistrict ? placeOf(race) || (TYPE_LABELS[race.type] || race.label) : race.stateName;
    return (shownType() === "all" ? (TYPE_LABELS[race.type] || race.label) + " · " : "") + place + (race.party ? " (" + (race.party === "N" ? "all" : race.party) + ")" : "") + (race.stage === "generalRunoff" ? " · runoff" : "")
        + (race.special || race.outside && race.type === "usSenate" ? " (special)" : "");
};
const STATUS_TEXT = { open: "Polls open", early: "Too early to call", close: "Too close to call", recount: "Recount", tabulation: "Ranked-choice tabulation", called: "Projected" };
/* The word in front of a feed entry. A call and a majority are a desk's, and the word is the desk's name
   (where more than one desk is at work); any other report is named by its kind. */
const FEED_KICKERS = { retract: "Withdrawn", recount: "Recount", fix: "Correction", error: "Checking", canvass: "Canvass", delay: "Delayed", turnout: "Turnout", tabulation: "Tabulation" };
const ALERT_KINDS = ["retract", "error", "delay"];          // what needs watching
const NEWS_KINDS = ["call", "control", "retract", "recount", "tabulation"];   // what a desk or a state decides: set as a headline
const LOG_KINDS = ["fix", "error", "canvass"];              // what the Recounts view lists as corrections
const deskOf = id => (ui.night && Array.isArray(ui.night.desks) ? ui.night.desks.find(desk => desk.id === id) || null : null);
const deskLabel = id => { const desk = deskOf(id); return desk ? desk.name : id ? String(id).toUpperCase() : ""; };
const shortDesk = name => String(name || "").replace(/ News$/, "");
const kickerFor = entry => {
    const several = Boolean(ui.night && ui.night.desks.length > 1);
    const own = !entry.desk || !ui.night || entry.desk === ui.night.followId;
    const words = (entry.kind === "call" || entry.kind === "control") ? (entry.desk && several ? deskLabel(entry.desk) : "") : FEED_KICKERS[entry.kind] || "";
    if(!words) return null;
    return h("span", { class: "dd-kicker" + (ALERT_KINDS.includes(entry.kind) ? " dd-kicker-alert" : own ? " dd-kicker-own" : "") }, words);
};

const ui = {
    night: null, idle: null, host: null, ticker: null, panel: null, hint: null, body: null, tabs: null, clock: null, sub: null,
    view: "feed", open: false, position: null, hintSeen: false, showAllCounties: false, countySort: "out", showAllBench: false,
    showAllOpen: false, showAllResults: false, pin: null, fit: "full",
    lastSignature: "", lastHeadline: null, poll: null, observer: null, layoutObserver: null, hooks: {}, finder: null
};

const loadPrefs = () => {
    try {
        const parsed = JSON.parse((globalThis.localStorage && globalThis.localStorage.getItem(PREFS_KEY)) || "{}");
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch(error) { return {}; }
};
const savePrefs = () => {
    try {
        if(globalThis.localStorage) globalThis.localStorage.setItem(PREFS_KEY, JSON.stringify({ view: ui.view, position: ui.position, hintSeen: ui.hintSeen }));
    } catch(error) { /* preferences are a nicety */ }
};

/* ---------- small building blocks ---------- */

const partyClass = side => "dd-side-" + (side === "D" ? "d" : side === "R" ? "r" : "o");

/* The desk whose calls the game follows, where several are at work: its short name, or null. */
const followedDesk = () => {
    const night = ui.night;
    const desk = night && Array.isArray(night.desks) && night.desks.length > 1 ? deskOf(night.followId) : null;
    return desk ? shortDesk(desk.name) : null;
};
/* Where a race stands, in words; a call gets a tick in the winner's colour. The verdict is one desk's, the
   one the game follows: `named` puts its name in front (a table says it once, in the column's heading). */
const statusChip = (race, time, named) => {
    const status = ui.night.status(race, time);
    const desk = followedDesk();
    const who = named && desk && status !== "open" && race.calls && race.calls[ui.night.followId] ? h("span", { class: "dd-status-desk" }, desk) : null;
    if(status === "called") {
        const winner = race.cands[race.analysis.winner];
        return h("span", { class: "dd-status dd-status-called " + partyClass(sideOf(winner)) }, who, icon("tick"), outcomeText(race));
    }
    if(status === "open") return h("span", { class: "dd-status dd-status-open" }, "Polls close " + clockText(race.start));
    return h("span", { class: "dd-status dd-status-" + status }, who, STATUS_TEXT[status]);
};

const bar = (fraction, className) => h("div", { class: "dd-bar" }, h("div", { class: "dd-bar-fill " + (className || ""), style: { width: Math.max(0, Math.min(100, fraction * 100)).toFixed(1) + "%" } }));

const section = (title, aside) => h("div", { class: "dd-section-title" }, h("span", null, title), aside ? h("span", { class: "dd-section-aside" }, aside) : null);

/* Leader and margin on the board right now, as text: "Uberti (R) +2.4". */
const leadText = rows => {
    if(!rows.length || rows[0].votes <= 0) return "No votes yet";
    const tag = row => (row.party ? " (" + row.party + ")" : "");
    if(rows.length === 1) return lastName(rows[0]) + tag(rows[0]) + " unopposed";
    const margin = rows[0].share - rows[1].share;
    if(margin < 0.0005) return "Tied";
    return lastName(rows[0]) + tag(rows[0]) + " +" + (margin * 100).toFixed(1);
};

/* Whose list of the night's closest races: the Desk's, unless another mod lists them too and the player has
   chosen that one (settings: closestRaces). */
const ownClosest = () => !baconator.listsClosest() || settings.get("closestRaces") !== false;
/* The tabs with a national picture, which is where the Desk's lists are. */
const hasPicture = type => type === "all" || type === "usHouse" || COUNTY_TYPES.includes(type);
/* Is the Desk the one listing the closest races of what is on show? */
const listsHere = () => Boolean(ui.night) && ownClosest() && !specialTab() && hasPicture(shownType()) && racesShown(shownType()).length > 0;

/* A race's place as a link that opens its state on the map, where the map can be opened from here (the
   shapes Better Election Maps draws): the State view then shows the race. Plain text otherwise. */
const openPlace = race => {
    env.playClick();
    ui.pin = null;
    if(ui.view !== "state") { ui.view = "state"; savePrefs(); }
    if(env.activeMap() !== race.stateId && ui.hooks.openState) { try { ui.hooks.openState(race.stateId); } catch(error) { /* the map stays where it is */ } }
    render(true);
};
const placeCell = (race, label) => {
    let can = false;
    try {
        can = Boolean(race.stateId && ui.hooks.canOpenState && shownType() !== "all" && !STATE_ONLY_TYPES.includes(race.type)
            && !(env.activeMap() === race.stateId && ui.view === "state" && !ui.pin) && ui.hooks.canOpenState(race.stateId));
    } catch(error) { can = false; }
    return can ? h("button", { class: "dd-link dd-place", onclick: () => openPlace(race) }, label) : label;
};

/* Did a called race change the seat's side? Against whoever held it going in (main.js: the incumbent's side,
   or the seat's last winner's; for the presidency, whoever carried the state last time). */
const heldSides = new WeakMap();
const flipped = race => {
    if(!ui.hooks.heldBy || isPrimary(race) || race.analysis.kind === "advance") return false;
    if(!heldSides.has(race)) { let side = null; try { side = ui.hooks.heldBy(race) || null; } catch(error) { side = null; } heldSides.set(race, side); }
    const before = heldSides.get(race);
    return before !== null && before !== caucusOf(race.cands[race.analysis.winner]);
};

/* ---------- views ---------- */

const feedList = entries => h("div", { class: "dd-feed" }, entries.map(entry => {
    const news = NEWS_KINDS.includes(entry.kind);
    /* Another desk's call than the one the game follows is a headline too, a quieter one; so is the call of
       a House or legislative seat (the feed gives those a weight of 2 at most). */
    const other = news && ((entry.desk && ui.night && entry.desk !== ui.night.followId) || (entry.kind === "call" && entry.weight <= 2));
    return h("div", { class: "dd-feed-item dd-feed-" + entry.kind + (news ? " dd-feed-news" : "") + (other ? " dd-feed-other" : "") },
        h("div", { class: "dd-feed-time" }, clockText(entry.t)),
        h("div", { class: "dd-feed-main" },
            h("div", { class: "dd-feed-text" }, entry.tone ? h("span", { class: "dd-mark " + partyClass(entry.tone) }) : null, kickerFor(entry), entry.text),
            entry.detail ? h("div", { class: "dd-feed-detail" }, entry.detail) : null));
}));

const renderFeed = (time) => {
    const all = visibleFeed(ui.night.feed, ui.night.moment(time));
    const entries = all.slice(0, 160);
    if(!entries.length) {
        const next = nextClosing(ui.night.feed, time);
        return h("div", { class: "dd-empty" },
            h("p", null, h("strong", null, "No results yet.")),
            next ? h("p", null, "First polls close " + clockText(next.t) + " ET.") : null);
    }
    return all.length > entries.length ? h("div", null, feedList(entries), h("p", { class: "dd-note" }, "Latest " + entries.length + " of " + all.length + ".")) : feedList(entries);
};

const renderBoard = (race, time) => {
    const rows = boardRows(race, time);
    const top = rows.length ? Math.max(rows[0].share, 0.0001) : 1;
    /* The winner gets a tick once the desk the game follows has called the race (and so does everyone who
       advances, where a contest ends that way). */
    const called = ui.night.status(race, time) === "called" ? calledFor(race) : [];
    const tickTitle = race.analysis.kind === "advance" ? (race.analysis.runoff ? "To the runoff" : "Advances") : "Projected winner";
    return h("div", { class: "dd-board" }, rows.map(row => h("div", { class: "dd-board-row" },
        h("div", { class: "dd-board-name" },
            /* A candidate's party is a square of its colour before the name; the winner's turns into a tick. */
            called.includes(row.index) ? h("span", { class: "dd-board-won " + partyClass(row.side) }, icon("tick", tickTitle)) : h("span", { class: "dd-mark " + partyClass(row.side) }),
            row.name, h("span", { class: "dd-board-party" }, [row.party, row.incumbent ? "incumbent" : ""].filter(Boolean).join(" · "))),
        h("div", { class: "dd-board-votes" }, fmt.int(row.votes)),
        h("div", { class: "dd-board-share" }, row.votes > 0 ? fmt.pct(row.share) : "—"),
        h("div", { class: "dd-board-bar" }, bar(row.share / Math.max(top, 0.5), partyClass(row.side))))));
};

/* A chance, as a forecast states one: never surer than 95%. (An estimate can be all but certain long before a
   desk is ready to put its name to a call; the last few per cent are the desks' business, not the estimate's.) */
const percentText = value => (value > 0.95 ? ">95%" : value < 0.05 ? "<5%" : Math.round(value * 100) + "%");
const chanceWidth = value => (100 * Math.max(0.03, Math.min(0.97, value))).toFixed(1) + "%";

/* Which of two candidates is drawn on the left: the Democrat of a two-party pair, otherwise whoever comes
   first in the alphabet. (Never the one who is going to win: the picture must not give the result away.) */
const orderPair = (race, pair) => {
    const a = race.cands[pair[0]], b = race.cands[pair[1]];
    const left = sideOf(a) === "D" && sideOf(b) !== "D" ? 0 : sideOf(b) === "D" && sideOf(a) !== "D" ? 1
        : sideOf(a) === "R" && sideOf(b) !== "R" ? 1 : sideOf(b) === "R" && sideOf(a) !== "R" ? 0
        : lastName(a).localeCompare(lastName(b)) <= 0 ? 0 : 1;
    return { left: pair[left], right: pair[1 - left], turn: left === 0 ? -1 : 1 };       // turn: the pair's margin, seen from the right-hand candidate
};

/* Where the race is heading: the estimate of its final margin, the range it could still end in, each
   candidate's chance, and what the candidate behind needs from the vote that is out. All of it is made from
   the count as it stands (engine/estimate.js), so it can be wrong, and early in a count often is. */
const renderEstimate = (race, time) => {
    const analysis = race.analysis;
    if(analysis.runnerUp === -1) return null;
    const estimate = ui.night.estimateAt(race, time);
    if(!estimate) return null;
    const order = orderPair(race, estimate.pair);
    const left = race.cands[order.left], right = race.cands[order.right];
    const label = text => h("span", { class: "dd-estimate-label" }, text);
    /* Once the counting is over the result is still unofficial: a canvass, and perhaps a recount, come first. */
    if(estimate.done) {
        if(ui.night.isComplete(time)) return h("div", { class: "dd-estimate" }, h("strong", null, "Final result"));
        /* A race whose canvass or recount has run its course in public has its final result; any other is
           simply counted, and nothing is said about what may still come. */
        const told = race.post && race.post.milestones ? ui.night.milestonesAt(race, time) : null;
        if(told && told.length === race.post.milestones.length && told.length > 1) {
            return h("div", { class: "dd-estimate" }, h("strong", null, "Final result"), label(race.post.recount && !race.post.recount.waived ? " after recount" : " after canvass"));
        }
        return h("div", { class: "dd-estimate" }, h("strong", null, "Count complete"), label(" · not yet certified"));
    }
    const sigma = estimate.shown;                                // the range a reader is shown (narrower than the desks' own caution)
    const centre = order.turn * estimate.margin;                 // the right-hand candidate's lead
    const low = centre - 1.96 * sigma, high = centre + 1.96 * sigma;
    /* Whole points while the range is wide, tenths once it has narrowed to a couple of points. */
    const places = sigma < 0.008 ? 1 : 0;
    const points = value => Math.abs(value * 100).toFixed(places);
    /* (An end of the range that rounds to nothing is "even", not somebody's "+0".) */
    const nil = value => Number(points(value)) === 0;
    const name = value => (nil(value) ? "even" : (value >= 0 ? lastName(right) : lastName(left)) + " +" + points(value));
    const rangeText = nil(low) && nil(high) ? "Even"
        : low >= 0 && !nil(low) ? lastName(right) + " +" + points(low) + " to +" + points(high)
        : high <= 0 && !nil(high) ? lastName(left) + " +" + points(high) + " to +" + points(low)
        : capital(name(low) + " to " + name(high));
    const rightChance = chanceOf(centre, sigma);
    const before = time <= race.start || estimate.counted <= 0;
    /* What the game's own polls of the race said, where it was polled. */
    const polled = race.polls && race.polls.pair[0] === estimate.pair[0] && race.polls.pair[1] === estimate.pair[1] ? race.polls : null;
    const pollLead = polled ? order.turn * polled.margin : 0;
    const pollText = !polled ? "" : Math.abs(pollLead) < 0.0005 ? "tied" : (pollLead > 0 ? lastName(right) : lastName(left)) + " +" + Math.abs(pollLead * 100).toFixed(1);
    const pollCount = !polled ? "" : polled.count + (polled.count === 1 ? " poll" : " polls");
    /* A little gauge: the range on a ±25-point scale centred on a tie, the estimate marked in it. */
    const scale = value => Math.max(0, Math.min(100, 50 + value * 200));
    const from = Math.min(scale(low), scale(high));
    const width = Math.max(1.5, Math.abs(scale(high) - scale(low)));
    /* (Where two go on – a top-two primary, a race bound for a runoff – who of the first two finishes ahead
       decides nothing: only what the leader needs to win outright is said.) */
    const parts = race.advance ? [] : [
        !before ? h("div", null, label("Estimate: "), h("strong", null, rangeText))
            : polled ? [h("div", null, label("Polls: "), h("strong", null, pollText), label(" (" + pollCount + ")")),
                h("div", null, label("Estimate: "), h("strong", null, rangeText))]
            : h("div", null, label("Estimate: "), h("strong", null, rangeText)),
        h("div", { class: "dd-gauge", role: "img", "aria-label": "Estimated final margin: " + rangeText },
            h("div", { class: "dd-gauge-mid" }),
            h("div", { class: "dd-gauge-band", style: { left: from.toFixed(1) + "%", width: width.toFixed(1) + "%" } }),
            h("div", { class: "dd-gauge-mark", style: { left: scale(centre).toFixed(1) + "%" } })),
        h("div", { class: "dd-gauge-ends" }, h("span", null, lastName(left) + " +25"), h("span", null, "Even"), h("span", null, lastName(right) + " +25")),
        h("div", { class: "dd-chance" },
            h("span", { class: "dd-chance-side " + partyClass(sideOf(left)) }, lastName(left) + " " + percentText(1 - rightChance)),
            h("div", { class: "dd-chance-bar" }, h("div", { class: "dd-chance-fill " + partyClass(sideOf(left)), style: { width: chanceWidth(1 - rightChance) } }), h("div", { class: "dd-chance-fill " + partyClass(sideOf(right)), style: { width: chanceWidth(rightChance) } })),
            h("span", { class: "dd-chance-side " + partyClass(sideOf(right)) }, percentText(rightChance) + " " + lastName(right)))
    ];
    if(!before && polled && !race.advance) parts.push(h("div", { class: "dd-needs" }, label("Polls: "), h("strong", null, pollText), label(" (" + pollCount + ")")));
    /* Where a share of the vote wins the contest outright: what the leader needs from the rest to get there. */
    const line = thresholdOf(race);
    if(!before && line !== null) {
        const board = ui.night.board(race, time);
        const first = board.reported.reduce((best, votes, index) => (votes > board.reported[best] ? index : best), 0);
        const left = Math.max(0, board.total - board.countedVotes);
        const share = left > 0.5 ? (line * board.total - board.reported[first]) / left : null;
        const who = lastName(race.cands[first]);
        const mark = Math.round(line * 100) + "%";
        if(share !== null && board.countedVotes > 0) {
            parts.push(h("div", { class: "dd-needs" }, share > 1
                ? [h("strong", null, who), label(" cannot reach " + mark)]
                : share <= 0 ? [h("strong", null, who), label(" has reached " + mark)]
                : [h("strong", null, who), label(" needs " + fmt.pct(share) + " of the rest to reach " + mark + " (" + fmt.pct(board.reported[first] / board.countedVotes) + " so far)")]));
        }
    }
    /* What the candidate behind on the board needs from the rest. */
    if(!before && !race.advance) {
        const board = ui.night.board(race, time);
        const a = board.reported[order.left], b = board.reported[order.right];
        const two = a + b;
        const out = Math.max(0, board.total - board.countedVotes) * (board.countedVotes > 0 ? two / board.countedVotes : 1);
        const need = neededOfRest(a, b, out);
        if(need.trailing !== -1 && out > 0.5 && two > 0) {
            const behind = need.trailing === 0 ? left : right;
            const other = need.trailing === 0 ? right : left;
            /* In the board's own terms: the lead to make up, and the margin that takes among everything still
               out (the other candidates keeping the share they have). */
            const share = board.countedVotes > 0 ? two / board.countedVotes : 1;
            const trails = board.countedVotes > 0 ? Math.abs(a - b) / board.countedVotes : 0;
            parts.push(h("div", { class: "dd-needs" }, need.share > 1
                ? [h("strong", null, lastName(behind)), label(" cannot catch " + lastName(other))]
                : [h("strong", null, lastName(behind)), label(" must win the rest by " + (100 * (2 * need.share - 1) * share).toFixed(1) + " to catch " + lastName(other) + " (trails by " + (100 * trails).toFixed(1) + ")")]));
        }
    }
    return parts.length ? h("div", { class: "dd-estimate" }, parts) : null;
};

const renderMethods = (progress) => h("div", { class: "dd-methods" }, [0, 1, 2, 3].filter(m => progress.shares[m] >= 0.004).map(m => h("div", { class: "dd-method" },
    h("div", { class: "dd-method-name" }, METHOD_LABELS[m]),
    h("div", { class: "dd-method-share" }, Math.round(progress.shares[m] * 100) + "% of vote"),
    h("div", { class: "dd-method-bar" }, bar(progress.counted[m], "dd-m-" + METHOD_KEYS[m])),
    h("div", { class: "dd-method-counted" }, fmt.counted(progress.counted[m]) + " in"))));

/* Which ballot types a county still has a meaningful amount of out, as short text. */
const outstandingKinds = row => {
    const left = [0, 1, 2, 3].map(m => row.shares[m] * (1 - row.release[m]));
    const kinds = [];
    for(let m = 0; m < 4; m += 1) if(left[m] >= 0.02) kinds.push(METHOD_SHORT[m]);
    if(!kinds.length) {
        let most = 0;
        for(let m = 1; m < 4; m += 1) if(left[m] > left[most]) most = m;
        kinds.push(METHOD_SHORT[most]);
    }
    return kinds.join(", ");
};

/* "8:56" – the short clock used inside tables. */
const shortClock = time => clockText(time).replace(/ (AM|PM)$/, "");

/* What a county that has finished counting is known to be doing next, in words – or null. Only what has been
   made public counts: a county's own recount once it has said so, its part in a recount of this race once that
   has been announced. */
const awaitedFrom = (race, row, time) => {
    if(!race || !row.done || row.later === null || row.later === "canvass") return null;
    const state = ui.night.states.get(race.stateId);
    const moment = ui.night.moment(time);
    if(row.later === "county") return state.marks && state.marks.canvass !== -1 && moment > state.marks.times[state.marks.canvass] ? "its own recount" : null;
    const recount = race.post && race.post.recount;
    if(!recount || recount.waived || !(moment > recount.announcedAt) || (recount.counties && !recount.counties.includes(row.index))) return null;
    return METHOD_TEXT[(recount.stages[row.later] || {}).method] || "recount";
};

/* County by county: for one race, or (race = null) for the state's count as a whole on a night without one. */
const renderCountyTable = (race, time, stateId, label) => {
    const rows = ui.night.countyRows(race, time, stateId);
    rows.forEach(row => { row.awaited = awaitedFrom(race, row, time); });
    const recounting = rows.filter(row => row.awaited).length;
    const cands = race ? race.cands : [];
    const d = cands.findIndex(cand => sideOf(cand) === "D");
    const r = cands.findIndex(cand => sideOf(cand) === "R");
    const marginOf = row => {
        if(row.inVotes <= 0) return "—";
        if(d >= 0 && r >= 0) return fmt.margin((row.votes[d] - row.votes[r]) / row.inVotes, "D", "R");
        const order = row.votes.map((votes, index) => index).sort((a, b) => row.votes[b] - row.votes[a]);
        return lastName(race.cands[order[0]]) + " +" + (((row.votes[order[0]] - (row.votes[order[1]] || 0)) / row.inVotes) * 100).toFixed(1);
    };
    const marginClass = row => {
        if(row.inVotes <= 0 || d < 0 || r < 0) return "";
        return row.votes[d] > row.votes[r] ? "dd-text-d" : row.votes[r] > row.votes[d] ? "dd-text-r" : "";
    };
    const totalOut = rows.reduce((sum, row) => sum + row.outVotes, 0);
    const totalAll = rows.reduce((sum, row) => sum + row.total, 0);
    const sorted = rows.slice().sort(ui.countySort === "name" ? (a, b) => a.name.localeCompare(b.name) : (a, b) => b.outVotes - a.outVotes || (b.awaited ? 1 : 0) - (a.awaited ? 1 : 0) || b.total - a.total);
    const shown = ui.showAllCounties ? sorted : sorted.filter(row => row.outVotes > 0.5 || row.awaited).slice(0, 7);
    const sortButton = (key, label) => h("button", { class: "dd-link" + (ui.countySort === key ? " dd-link-on" : ""), onclick: () => { ui.countySort = key; render(true); } }, label);
    /* Without a race the ballot totals are only an estimate, so speak in shares rather than votes. */
    const title = (label ? label + " · " : "") + (totalOut <= 0.5 ? (recounting ? "Recount: " + recounting + (recounting === 1 ? " county" : " counties") + " left" : "All counties complete")
        : race ? "Uncounted: about " + fmt.compact(totalOut) + " votes"
        : "Uncounted: about " + Math.max(1, Math.round(totalOut / Math.max(1, totalAll) * 100)) + "%");
    return h("div", null,
        section(title, [sortButton("out", "Most uncounted"), "  ", sortButton("name", "A to Z")]),
        shown.length ? h("table", { class: "dd-table" },
            h("thead", null, h("tr", null, h("th", null, "County"), h("th", { class: "dd-num" }, "In"),
                h("th", { class: "dd-num" }, "Uncounted"),
                race ? h("th", { class: "dd-num" }, "Margin") : null,
                h("th", null, "Waiting on"), h("th", { class: "dd-num" }, "Next"))),
            h("tbody", null, shown.map(row => h("tr", { class: row.done && !row.awaited ? "dd-row-done" : "" },
                h("td", null, row.name.replace(/ (County|Parish|Borough|Census Area|Municipality)$/i, ""),
                    row.suspect ? h("span", { class: "dd-tag dd-tag-warn" }, "checking") : null,
                    row.corrected ? h("span", { class: "dd-tag" }, "corrected") : null),
                h("td", { class: "dd-num" }, h("div", { class: "dd-mini", title: METHOD_LABELS.map((label, m) => label + ": " + fmt.counted(row.release[m])).join("\n") },
                    [0, 1, 2, 3].filter(m => row.shares[m] >= 0.004).map(m => h("span", { class: "dd-mini-seg dd-m-" + METHOD_KEYS[m], style: { flexGrow: String(Math.max(0.04, row.shares[m])), opacity: String(0.22 + 0.78 * row.release[m]) } }))), fmt.counted(row.counted)),
                h("td", { class: "dd-num" }, row.outVotes <= 0.5 ? "—" : race ? fmt.compact(row.outVotes) : (row.outVotes / Math.max(1, totalAll) * 100).toFixed(1) + "%"),
                race ? h("td", { class: "dd-num " + marginClass(row) }, marginOf(row)) : null,
                h("td", { class: "dd-dim" }, row.awaited || (row.done ? "complete" : outstandingKinds(row))),
                h("td", { class: "dd-num dd-dim" }, (row.done && !row.awaited) || !row.nextTime ? "" : "~" + shortClock(row.nextTime))))))
            : null,
        h("button", { class: "dd-link dd-more", onclick: () => { ui.showAllCounties = !ui.showAllCounties; render(true); } },
            ui.showAllCounties ? "Show fewer" : "Show all " + rows.length + " counties"));
};

/* The county benchmarks (engine/benchmarks.js): what each county has to show for the state to be level, and
   how the counties that have finished counting are doing against that. */
const renderBenchmarks = (race, time) => {
    const bench = race.bench;
    if(!bench) return null;
    const [d, r] = bench.sides;
    const dem = race.cands[d], rep = race.cands[r];
    const rows = ui.night.countyRows(race, time);
    const read = readAgainst(bench, rows.map(row => ({ first: row.votes[d], second: row.votes[r], counted: row.inVotes, expected: row.total })));
    const margin = value => fmt.margin(value, "D", "R");
    const tone = value => (value > 0.0005 ? "dd-text-d" : value < -0.0005 ? "dd-text-r" : "");
    const parts = [];
    const done = read.complete;
    if(done.counties > 0 && done.ahead !== null && done.weight < 0.05) {
        /* A couple of small counties are not a trend. */
        parts.push(h("div", { class: "dd-swing dd-dim" }, done.counties + (done.counties === 1 ? " county" : " counties") + " done (" + fmt.counted(done.weight) + " of the vote): too few to judge"));
    } else if(done.counties > 0 && done.ahead !== null) {
        const leader = done.ahead >= 0 ? dem : rep;
        parts.push(h("div", { class: "dd-swing" },
            h("strong", { class: tone(done.ahead) }, Math.abs(done.ahead) < 0.0005 ? "Even with the benchmarks" : nameTag(leader) + " +" + (100 * Math.abs(done.ahead)).toFixed(1) + " vs. benchmarks"),
            h("span", { class: "dd-dim" }, " · " + done.counties + (done.counties === 1 ? " county" : " counties") + " done (" + fmt.counted(done.weight) + " of the vote)")));
    } else parts.push(h("div", { class: "dd-swing dd-dim" }, time <= race.start ? "Polls open" : "No county 95% counted yet"));
    if(read.out.need !== null && read.out.weight > 0.005 && read.out.weight < 0.995) {
        parts.push(h("div", { class: "dd-swing" }, h("span", { class: "dd-estimate-label" }, "Benchmark of the uncounted vote: "),
            h("strong", { class: tone(read.out.need) }, margin(read.out.need))));
    }
    /* County by county, biggest first. */
    const list = rows.map((row, index) => ({ row, item: read.counties[index], weight: bench.weights[index] || 0 })).filter(entry => entry.item.need !== null).sort((a, b) => b.weight - a.weight);
    const shown = ui.showAllBench ? list : list.slice(0, 8);
    parts.push(h("table", { class: "dd-table dd-bench" },
        h("thead", null, h("tr", null, h("th", null, "County"), h("th", { class: "dd-num" }, "Of vote"), h("th", { class: "dd-num" }, "In"),
            h("th", { class: "dd-num", title: "The margin here that would leave the state tied" }, "Benchmark"), h("th", { class: "dd-num" }, "Margin"),
            h("th", { class: "dd-num" }, "Vs."))),
        h("tbody", null, shown.map(entry => h("tr", { class: entry.item.complete ? "" : "dd-row-open" },
            h("td", null, shortCounty(entry.row.name)),
            h("td", { class: "dd-num dd-dim" }, (100 * entry.weight).toFixed(entry.weight < 0.0995 ? 1 : 0) + "%"),
            h("td", { class: "dd-num" }, fmt.counted(entry.item.share)),
            h("td", { class: "dd-num " + tone(entry.item.need) }, margin(entry.item.need)),
            h("td", { class: "dd-num " + (entry.item.margin === null ? "dd-dim" : tone(entry.item.margin)) }, entry.item.margin === null ? "—" : margin(entry.item.margin)),
            h("td", { class: "dd-num " + (entry.item.complete ? tone(entry.item.ahead) : "dd-dim") },
                entry.item.complete && entry.item.ahead !== null ? h("strong", null, margin(entry.item.ahead)) : "—"))))));
    if(list.length > 8) parts.push(h("button", { class: "dd-link dd-more", onclick: () => { ui.showAllBench = !ui.showAllBench; render(true); } }, ui.showAllBench ? "Show fewer" : "Show all " + list.length + " counties"));
    return h("div", { class: "dd-benchmarks" }, parts);
};

/* Which desks have called a race, and when: a column a desk, its name over its call. */
const WAITING = { close: "too close", early: "too early", recount: "recount", tabulation: "tabulation", open: "—" };
const renderCallers = (race, time) => {
    const night = ui.night;
    if(!night.desks || night.desks.length < 2) return null;
    const cells = night.desks.map(desk => {
        const standing = night.standing(race, desk.id, time);
        if(!standing) return null;
        const follows = desk.id === night.followId;
        const analysis = race.calls[desk.id];
        let state = "", mark, more;
        if(standing.status === "called") {
            const cand = race.cands[standing.cand];
            state = " dd-call-made " + partyClass(sideOf(cand));
            mark = [icon("tick"), shortClock(analysis.callTime)];
            more = (analysis.kind === "advance" ? outcomeText(race, analysis) : cand.name) + " · " + clockText(analysis.callTime) + (analysis.calledAtClose ? " · at poll close" : " · " + Math.round(analysis.callCounted * 100) + "% in");
        } else if(standing.status === "wrong") {
            const cand = race.cands[standing.cand];
            state = " dd-call-made " + partyClass(sideOf(cand));
            /* (shown like any other call: while it stands, nothing says that it will not) */
            mark = [icon("tick"), shortClock(analysis.wrong.time)];
            more = cand.name + " · " + clockText(analysis.wrong.time) + (analysis.wrong.index === 0 ? " · at poll close" : " · " + Math.round((Number(analysis.wrong.counted) || 0) * 100) + "% in");
        } else if(standing.retracted) {
            state = " dd-call-alert";
            mark = "withdrew";
            more = "Withdrawn " + clockText(analysis.wrong.retractTime);
        } else {
            mark = WAITING[standing.status] || "—";
            more = STATUS_TEXT[standing.status] + (standing.status === "tabulation" && analysis.tab ? " · " + clockText(analysis.tab.time) + " · " + Math.round(analysis.tab.counted * 100) + "% in" : "");
        }
        return h("div", { class: "dd-call" + (follows ? " dd-call-own" : "") + state, title: desk.name + " · " + more },
            h("div", { class: "dd-call-desk" }, shortDesk(desk.name)), h("div", { class: "dd-call-mark" }, mark));
    }).filter(Boolean);
    return cells.length ? h("div", { class: "dd-calls" }, cells) : null;
};

/* ---------- after the count: the canvass and recounts ---------- */

const PHASE_TEXT = { count: "Election night", canvass: "Canvass", county: "County recount" };
const phaseLabel = (race, phase) => {
    if(PHASE_TEXT[phase]) return PHASE_TEXT[phase];
    const stage = race.post.recount && !race.post.recount.waived ? race.post.recount.stages[phase] : null;
    return stage ? capital(METHOD_TEXT[stage.method]) : "Ballots found";
};
const sideText = cand => (sideOf(cand) === "D" ? "dd-text-d" : sideOf(cand) === "R" ? "dd-text-r" : "");
const marginCell = (race, votes) => {
    const lead = leadOf(votes);
    if(lead.second === -1) return h("td", { class: "dd-num" }, "—");
    if(lead.lead === 0) return h("td", { class: "dd-num" }, "Tied");
    return h("td", { class: "dd-num " + sideText(race.cands[lead.first]) }, lastName(race.cands[lead.first]) + " +" + fmt.int(lead.lead));
};
const capital = text => text.charAt(0).toUpperCase() + text.slice(1);
const shortCounty = name => name.replace(/ (County|Parish|Borough|Census Area|Municipality)$/i, "");

/* What a race has been through since its count ended, as far as is public at `time`: its recount (why, where,
   how, how far along) and the count as it stood after each step. Null if there is nothing to tell yet. */
const renderAftermath = (race, time) => {
    const post = race.post;
    if(!post || race.analysis.runnerUp === -1) return null;
    const night = ui.night;
    const moment = night.moment(time);
    const milestones = night.milestonesAt(race, time);
    const recount = post.recount && Number.isFinite(post.recount.announcedAt) && moment > post.recount.announcedAt ? post.recount : null;
    if(!recount && !(milestones && milestones.length > 1)) return null;
    const state = night.states.get(race.stateId);
    const parts = [];
    let progress = null;
    if(recount) {
        const start = leadOf(recount.canvassed);
        const leader = race.cands[start.first];
        const trailing = race.cands[start.second];
        const standing = start.lead === 0 ? "The canvass had " + lastName(leader) + " and " + lastName(trailing) + " tied"
            : nameTag(leader) + " led by " + votesText(start.lead) + " (" + shareText(shareOn(recount.rule, recount.canvassed)) + ") after the canvass";
        if(recount.waived) {
            parts.push(h("div", { class: "dd-after-line" }, h("strong", null, nameTag(trailing) + " declined the automatic recount")),
                h("div", { class: "dd-after-sub" }, standing + " (recount margin: " + ruleText(recount.rule) + ")"));
        } else {
            progress = night.recountProgress(race, time);
            const stageNow = progress ? progress.stage : 0;
            const methodNow = METHOD_TEXT[(recount.stages[stageNow] || recount.stages[0]).method] || "recount";
            let what = recount.kind === "automatic" ? "Automatic recount" : "Recount requested by " + nameTag(trailing);
            if(recount.counties) what += " in " + recount.counties.length + " of " + state.counties.length + " counties";
            /* A second stage is only spoken of as a possibility until the first has made it a fact. */
            let how = methodNow;
            if(stageNow > 0 && recount.manual) how += ", after the " + METHOD_TEXT[recount.stages[0].method] + " left the race within " + ruleText(recount.manual);
            else if(recount.manual && recount.stages[0].method !== "hand" && !(progress && progress.finished)) how += "; by hand next if it is still within " + ruleText(recount.manual);
            if(recount.kind === "requested") how += recount.free ? " · state pays" : " · campaign pays";
            parts.push(h("div", { class: "dd-after-line" }, h("strong", null, what), h("span", { class: "dd-dim" }, " · " + how)));
            if(recount.counties) {
                parts.push(h("div", { class: "dd-after-sub" }, recount.counties.map(index => shortCounty(state.counties[index].name)).join(", ")
                    + ": " + (recount.own ? lastName(trailing) + "'s own strongest counties" : lastName(leader) + "'s strongest counties")));
            }
            parts.push(h("div", { class: "dd-after-sub" }, standing + (recount.kind === "automatic" ? " (recount margin: " + ruleText(recount.rule) + ")" : "")));
            if(progress) {
                const unit = race.countySources ? (progress.total === 1 ? " county" : " counties") : (progress.total === 1 ? " report" : " reports");
                let outcome = "";
                if(progress.finished) {
                    const end = leadOf(race.timeline.final);
                    const moved = Math.abs(end.lead - (recount.canvassed[end.first] - recount.canvassed[end.second]));
                    outcome = start.lead === 0 ? ": it broke the tie, and " + lastName(race.cands[end.first]) + " wins by " + votesText(end.lead)
                        : end.first !== start.first ? ": it overturned the count, and " + lastName(race.cands[end.first]) + " wins by " + votesText(end.lead)
                        : recount.exact || moved === 0 ? ": it matched the first count exactly"
                        : ": " + lastName(race.cands[end.first]) + " wins by " + votesText(end.lead) + ", the margin moved by " + fmt.int(moved);
                }
                parts.push(h("div", { class: "dd-after-progress" },
                    h("div", { class: "dd-after-sub" }, progress.finished
                        ? h("strong", null, "Recount complete" + outcome)
                        : [h("strong", null, capital(methodNow)), ": " + progress.done + " of " + progress.total + unit + " in"]),
                    progress.finished ? null : bar(progress.total > 0 ? progress.done / progress.total : 0, "dd-bar-accent")));
            }
        }
    }
    if(milestones && milestones.length) {
        const first = leadOf(milestones[0].votes);
        const columns = [first.first, first.second].filter(index => index !== -1);
        const row = (label, votes, className) => h("tr", { class: className || "" }, h("td", null, label),
            columns.map(index => h("td", { class: "dd-num" }, fmt.int(votes[index]))), marginCell(race, votes));
        const rows = milestones.map((entry, index) => row(phaseLabel(race, entry.phase)
            + (index === milestones.length - 1 && index > 0 && night.isComplete(time) ? " · certified" : ""), entry.votes));
        /* Part-way through a stage: where the count stands at this moment. */
        const board = night.board(race, time).reported;
        const last = milestones[milestones.length - 1].votes;
        if(columns.some(index => Math.round(board[index]) !== last[index])) rows.push(row("Now", board.map(value => Math.round(value)), "dd-after-now"));
        parts.push(h("table", { class: "dd-table dd-after-table" },
            h("thead", null, h("tr", null, h("th", null, ""), columns.map(index => h("th", { class: "dd-num" }, lastName(race.cands[index]) + " (" + partyTag(race.cands[index]) + ")")), h("th", { class: "dd-num" }, "Margin"))),
            h("tbody", null, rows)));
    }
    return h("div", { class: "dd-after" }, parts);
};

/* How many counties have sent in anything at all ("reporting" would sound like "finished"). */
const startedText = progress => (progress.countiesStarted <= 0 ? "no county yet"
    : progress.countiesStarted >= progress.counties ? (progress.counties === 1 ? "votes from its one county" : "votes from all " + progress.counties + " counties")
    : "votes from " + progress.countiesStarted + " of " + progress.counties + " counties");

/* The share of the vote that wins a contest outright where the state has a runoff rule, or null. */
const thresholdOf = race => {
    const line = Number((race.advance && race.advance.threshold) || (race.outright && race.outright.threshold));
    return Number.isFinite(line) && line > 0 && line < 1 ? line : null;
};
/* How a contest that does not simply end with one winner is decided, in a sentence – or nothing. Until the
   followed desk has called it, only the rule is given: whether a runoff follows is the night's own news. */
const advanceNote = (race, time) => {
    const advance = race.advance;
    const outright = race.outright && !race.outright.ranked ? race.outright : null;
    if(!advance && !outright) return null;
    const line = thresholdOf(race);
    if(line === null) return h("p", { class: "dd-note" }, h("strong", null, isPrimary(race) ? "All-party primary. " : "Top two. "), "Top " + advance.slots.length + " advance.");
    const need = Math.round(line * 100) + "%";
    const week = Number((advance || outright).week);
    const when = Number.isFinite(week) && week > 0 ? baconator.dateOfWeek(week) : "";
    const called = ui.night.status(race, time) === "called";
    if(called && advance && advance.runoff) return h("p", { class: "dd-note" }, h("strong", null, "Runoff" + (when ? " " + when : "") + ". "), "Nobody reached " + need + ".");
    return h("p", { class: "dd-note" }, h("strong", null, "Runoff" + (when ? " " + when : "") + " "), "if nobody reaches " + need + ".");
};

/* What the desks think is still to come in a race, in a line: their estimate of the uncounted vote and the
   range they would put on it – and, where they have had to move their idea of the turnout, that they have.
   Nothing before the count has got going, or once it is over. */
const expectedNote = (race, time, board) => {
    if(board.done || !(board.counted >= 0.05) || !(race.timeline.total > 0)) return null;
    let found = null;
    try { found = ui.night.expectedAt(race, time); } catch(error) { found = null; }
    if(!found || !(found.out > 0)) return null;
    /* (The page counts in the game's own totals; the desks only have an estimate of them. Its figures would
       sit beside the real ones and contradict them: what is said is how far the desks have had to move it.) */
    if(!(Math.abs(found.revised) >= 0.03 && board.counted >= 0.25)) return null;
    return h("p", { class: "dd-note" }, "Desks' turnout estimate " + (found.revised > 0 ? "up " : "down ") + Math.round(Math.abs(found.revised) * 100) + "%.");
};

/* What the raters made of a race going in: a rating each. */
const renderRatings = race => {
    const context = ui.night && ui.night.context;
    const rated = context && typeof context.ratings === "function" ? context.ratings(race) : null;
    if(!rated) return null;
    const given = raters.RATERS.filter(rater => rated[rater.id] !== null && rated[rater.id] !== undefined);
    if(!given.length) return null;
    return h("div", { class: "dd-rated" }, given.map(rater => h("span", { class: "dd-rated-one" }, h("span", { class: "dd-dim" }, rater.short + " "), raters.labelOf(rater, rated[rater.id]))));
};

/* A ranked-choice race: its rounds as far as they are out, a column each – before that, only what the board is. */
const renderRounds = (race, time) => {
    if(!race.ranked && !race.rankedLaw) return null;
    const found = race.ranked ? ui.night.roundsAt(race, time) : null;
    if(!found || found.shown < 2) return h("p", { class: "dd-note" }, h("strong", null, "Ranked choice. "), "First choices shown.");
    const rounds = race.ranked.rounds.slice(0, found.shown);
    const latest = rounds[rounds.length - 1];
    const gone = race.ranked.order;
    /* Whoever is still in, by the latest round; then those eliminated, the last to go first. */
    const rows = race.cands.map((cand, index) => index).sort((a, b) => {
        const inA = latest.votes[a] !== null, inB = latest.votes[b] !== null;
        if(inA !== inB) return inA ? -1 : 1;
        return inA ? latest.votes[b] - latest.votes[a] || a - b : gone.indexOf(b) - gone.indexOf(a);
    });
    const won = found.shown === race.ranked.rounds.length ? race.ranked.winner : -1;
    const lost = rounds.some(round => round.inactive > 0);
    /* (a round is given to as many places as it takes to tell its first two apart) */
    const places = rounds.map(round => {
        const top = round.votes.filter(votes => votes !== null).sort((a, b) => b - a);
        let digits = 1;
        while(digits < 3 && top.length > 1 && round.total > 0 && (100 * top[0] / round.total).toFixed(digits) === (100 * top[1] / round.total).toFixed(digits)) digits += 1;
        return digits;
    });
    return h("table", { class: "dd-table dd-rounds" },
        h("thead", null, h("tr", null, h("th", null, "Ranked choice"), rounds.map((round, r) => h("th", { class: "dd-num" }, "Round " + (r + 1))))),
        h("tbody", null,
            rows.map(index => h("tr", null,
                h("td", null, h("span", { class: "dd-mark " + partyClass(sideOf(race.cands[index])) }), lastName(race.cands[index])),
                rounds.map((round, r) => {
                    const votes = round.votes[index];
                    if(votes === null) return h("td", { class: "dd-num dd-dim" }, "");
                    const text = fmt.pct(round.total > 0 ? votes / round.total : 0, places[r]);
                    return h("td", { class: "dd-num" + (round.out === index ? " dd-dim" : ""), title: fmt.int(votes) + " votes" }, index === won && r === rounds.length - 1 ? h("strong", null, text) : text);
                }))),
            lost ? h("tr", { class: "dd-dim" }, h("td", null, "No choice left"), rounds.map(round => h("td", { class: "dd-num" }, round.inactive > 0 ? fmt.int(round.inactive) : ""))) : null));
};

/* One contest in a state: who is ahead, who has called it, where it is heading. */
const renderContest = (race, time, progress) => {
    const state = ui.night.states.get(race.stateId);
    const board = ui.night.board(race, time);
    const aftermath = renderAftermath(race, time);
    return [
        h("div", { class: "dd-race-head" },
            h("div", { class: "dd-race-title" }, state.name, h("span", { class: "dd-race-office" }, contestLabel(race))),
            statusChip(race, time, true)),
        h("div", { class: "dd-counted" },
            h("div", { class: "dd-counted-text" }, h("strong", null, fmt.counted(board.counted)), " counted",
                progress ? h("span", { class: "dd-dim" }, " · " + startedText(progress)) : null),
            bar(board.counted, "dd-bar-neutral")),
        expectedNote(race, time, board),
        renderBoard(race, time),
        renderCallers(race, time),
        renderRatings(race),
        renderRounds(race, time),
        advanceNote(race, time),
        renderEstimate(race, time),
        aftermath ? [section("After the count"), aftermath] : null,
        race.bench ? [section("County benchmarks", race.bench.source === "makeup" ? "from registration" : "from " + race.bench.label), renderBenchmarks(race, time)] : null
    ];
};

/* A state on a tab whose races are counted county by county: its contest – or contests, on a primary night
   one per party – and then how the state's count is going, which they share. */
const renderStateRace = (given, time) => {
    const races = Array.isArray(given) ? given : [given];
    const race = races[0];
    const state = ui.night.states.get(race.stateId);
    const progress = ui.night.stateProgress(race.stateId, time);
    const general = races.find(item => !isPrimary(item) && !item.rankedChoice);
    return h("div", { class: "dd-state" },
        races.map((item, index) => renderContest(item, time, index === 0 ? progress : null)),
        section("Vote by type"),
        renderMethods(progress),
        stateFacts(state, general ? lawText(state.recountLaw, offices.isOfficeType(general.type) ? "governor" : general.type) : null, progress.shares),
        renderCountyTable(race, time, undefined, races.length > 1 ? contestLabel(race) : null));
};

/* What there is to know about a state's count, a line each: how it counts, when its polls close where they
   close at two times (engine/pollhours.js), and its recount law. */
const stateFacts = (state, recount, shares, districts) => {
    const rows = [];
    const counting = countingTags(state.laws, state.culture, shares);
    if(counting) rows.push(["Counting", counting]);
    const hours = state.hours;
    if(hours && hours.split) {
        rows.push(["Polls close", clockText(hours.firstClose) + ", " + hours.where + " " + clockText(hours.lastClose)
            /* (a statewide race waits for the last polls; a district's is called once its own have closed) */
            + (hours.release === "last" ? " · no results before " + clockText(hours.lastClose) : districts ? "" : " · no call before " + clockText(hours.lastClose))]);
    }
    if(recount) rows.push(["Recount", recount]);
    return rows.length ? h("div", { class: "dd-facts" }, rows.map(([label, value]) => h("div", { class: "dd-fact" }, h("span", { class: "dd-fact-label" }, label), h("span", null, value)))) : null;
};

/* A state's count by ballot type with no single race in view; `extra` is whatever belongs underneath. */
const renderStateCount = (stateId, title, time, extra) => {
    const state = ui.night.states.get(stateId);
    const progress = ui.night.stateProgress(stateId, time);
    return h("div", { class: "dd-state" },
        h("div", { class: "dd-race-head" }, h("div", { class: "dd-race-title" }, state.name, h("span", { class: "dd-race-office" }, title)),
            time <= state.start ? h("span", { class: "dd-status dd-status-open" }, "Polls close " + clockText(state.start)) : null),
        h("div", { class: "dd-counted" },
            h("div", { class: "dd-counted-text" }, h("strong", null, fmt.counted(progress.fraction)), " counted",
                h("span", { class: "dd-dim" }, " · " + startedText(progress))),
            bar(progress.fraction, "dd-bar-neutral")),
        section("Vote by type"),
        renderMethods(progress),
        stateFacts(state, null, progress.shares),
        extra);
};

/* A state selected on a tab whose races are districts: the state's count by type, then its districts. */
const renderStateDistricts = (stateId, type, time) => {
    const races = racesShown(type).filter(race => race.stateId === stateId).sort((a, b) => a.district - b.district || String(a.party || "").localeCompare(String(b.party || "")));
    /* (District races are counted on the state's own schedule, not county by county: the share counted
       over them is their own, and the counties' is not said beside it.) */
    const state = ui.night.states.get(stateId);
    let ballots = 0, counted = 0;
    races.forEach(race => { const board = ui.night.board(race, time); ballots += board.total; counted += board.countedVotes; });
    const fraction = ballots > 0 ? counted / ballots : 0;
    return h("div", { class: "dd-state" },
        h("div", { class: "dd-race-head" }, h("div", { class: "dd-race-title" }, state.name, h("span", { class: "dd-race-office" }, TYPE_LABELS[type] || type)),
            time <= state.start ? h("span", { class: "dd-status dd-status-open" }, "Polls close " + clockText(state.start)) : null),
        h("div", { class: "dd-counted" }, h("div", { class: "dd-counted-text" }, h("strong", null, fmt.counted(fraction)), " counted"), bar(fraction, "dd-bar-neutral")),
        stateFacts(state, null, ui.night.stateProgress(stateId, time).shares, true),
        races.length ? [section(races.length + (races.length === 1 ? " race" : " races")), renderRaceTable(races, time, true)] : null);
};

const STATE_ONLY_TYPES = ["stateHouse", "stateSenate", "mayor", "cityCouncil", "schoolBoard"];

const renderPrimaryState = (type, time) => {
    const selected = env.activeMap();
    const own = String(env.playerStateId() || "").toUpperCase();
    const stateId = selected !== "US" && ui.night.states.has(selected) ? selected : (STATE_ONLY_TYPES.includes(type) && ui.night.states.has(own) ? own : null);
    if(!stateId) {
        return h("div", { class: "dd-empty" },
            h("p", null, h("strong", null, "No contested race tonight.")),
            h("p", null, "Select a state on the map."));
    }
    if(!(ui.night.states.get(stateId).contests > 0)) {
        return h("div", { class: "dd-empty" }, h("p", null, "No count in " + ui.night.states.get(stateId).name + " tonight."));
    }
    return renderStateCount(stateId, "Tonight's count", time, renderCountyTable(null, time, stateId));
};

/* How many of the desks that call a race have called it: "3/7", or null where only one desk is at work. */
const calledBy = (race, time) => {
    const night = ui.night;
    if(!night.desks || night.desks.length < 2) return null;
    let all = 0, called = 0;
    const names = [];
    night.desks.forEach(desk => {
        const standing = night.standing(race, desk.id, time);
        if(!standing) return;
        all += 1;
        if(standing.status === "called" || standing.status === "wrong") { called += 1; names.push(desk.name); }
    });
    return all ? { all, called, names } : null;
};

const renderRaceTable = (races, time, byDistrict) => h("table", { class: "dd-table" },
    h("thead", null, h("tr", null, h("th", null, byDistrict ? "Seat" : "State"), h("th", { class: "dd-num" }, "In"), h("th", null, "Leader"),
        followedDesk() ? h("th", null, followedDesk()) : h("th", null, "Status"),
        ui.night.desks.length > 1 ? h("th", { class: "dd-num" }, "Called by") : null)),
    h("tbody", null, races.map(race => {
        /* (A race somebody else counts: the game's own board, and no desk's word on it.) */
        if(race.outside) {
            const ahead = race.cands[race.result.index];
            const tone = sideOf(ahead);
            return h("tr", null,
                h("td", null, placeCell(race, placeLabel(race, byDistrict))),
                h("td", { class: "dd-num" }, fmt.counted(race.result.counted)),
                h("td", { class: tone === "D" ? "dd-text-d" : tone === "R" ? "dd-text-r" : "" }, race.result.margin < 0.0005 ? "Tied" : nameTag(ahead) + " +" + (race.result.margin * 100).toFixed(1)),
                h("td", { class: "dd-dim" }, "Another mod's count"),
                ui.night.desks.length > 1 ? h("td", null, "") : null);
        }
        const board = ui.night.board(race, time);
        const rows = boardRows(race, time);
        const status = ui.night.status(race, time);
        const lead = leadText(rows);
        const leader = rows.length && rows[0].votes > 0 && lead !== "Tied" ? rows[0] : null;
        const place = placeLabel(race, byDistrict);
        return h("tr", { class: status === "called" ? "dd-row-done" : "" },
            h("td", null, placeCell(race, place)),
            h("td", { class: "dd-num" }, fmt.counted(board.counted)),
            h("td", { class: leader ? (leader.side === "D" ? "dd-text-d" : leader.side === "R" ? "dd-text-r" : "") : "dd-dim" }, lead),
            h("td", null, statusChip(race, time)),
            (() => { const by = calledBy(race, time); return ui.night.desks.length > 1 ? h("td", { class: "dd-num dd-dim", title: by && by.called ? by.names.join(", ") : null }, by ? by.called + "/" + by.all : "") : null; })());
    })));

/* A winner's lead as it is set in a table: "+3.4", "+0.07" under a tenth of a point, "by 312 votes" under a
   two-hundredth – and "−1.2" for a winner the board still has behind. */
const leadWords = found => {
    const size = Math.abs(found.margin);
    if(found.margin >= 0 && size < 0.00005 && found.votes > 0) return " by " + votesText(found.votes);
    return " " + (found.margin < 0 ? "\u2212" : "+") + (size * 100).toFixed(size < 0.001 ? 2 : 1);
};

/* The called races that are close – or, once a tab has nothing left to call, its narrowest results: as the
   board has them, with when the desk felt able to call each. A seat that changes hands is marked. */
const renderClosestResults = (rows, byDistrict) => {
    const partial = rows.some(item => item.found.counted < 0.9995);
    return h("table", { class: "dd-table" },
        h("thead", null, h("tr", null, h("th", null, byDistrict ? "Seat" : "State"), partial ? h("th", { class: "dd-num" }, "In") : null, h("th", null, "Result"), h("th", { class: "dd-num" }, "Called"))),
        h("tbody", null, rows.map(({ race, found }) => {
            const winner = race.cands[found.index];
            const side = sideOf(winner);
            const lead = leadWords(found);
            return h("tr", null,
                h("td", null, placeCell(race, placeLabel(race, byDistrict))),
                partial ? h("td", { class: "dd-num" }, fmt.counted(found.counted)) : null,
                h("td", { class: side === "D" ? "dd-text-d" : side === "R" ? "dd-text-r" : "" }, race.analysis.kind === "advance" ? outcomeText(race) + " (" + lastName(winner) + lead + ")"
                    : (isPrimary(race) ? lastName(winner) : nameTag(winner)) + lead,
                    flipped(race) ? h("span", { class: "dd-tag" }, "flip") : null),
                h("td", { class: "dd-num dd-dim" }, race.outside ? "" : clockText(race.analysis.callTime)));
        })));
};

/* Once every race of a body is called: the state, or the seat, that put the winner over the top
   (engine/outlook.js: tippingPoint). */
const renderTipping = (type, time, byDistrict) => {
    let found = null;
    try { found = ui.night.tippingAt(type, time); } catch(error) { found = null; }
    if(!found) return null;
    const winner = found.race.cands[found.race.analysis.winner];
    const seats = Number((ui.night.context || {}).senateSeats) || 100;
    const goal = type === "president" ? found.needs + " to win" : type === "usSenate" && found.needs * 2 === seats ? found.needs + " and the Vice President" : found.needs + " for a majority";
    return [section("Tipping point", goal),
        h("div", { class: "dd-estimate" }, h("div", { class: "dd-needs" }, h("span", { class: "dd-mark " + partyClass(found.side) }),
            h("strong", null, placeCell(found.race, placeLabel(found.race, byDistrict))),
            h("span", { class: "dd-estimate-label" }, " \u00b7 " + nameTag(winner) + leadWords({ margin: found.margin, votes: 0 }))))];
};

/* Where a body is heading (engine/outlook.js): each side's expected seats or electoral votes, the range they
   are likely to end in, and each side's chance of a majority. An estimate from the count, like the ones the
   networks show beside their calls – not a call. Nothing once every race is called. */
const renderOutlook = (type, time) => {
    let found = null;
    try { found = ui.night.outlookAt(type, time); } catch(error) { found = null; }
    if(!found || !found.open) return null;
    const president = type === "president";
    const nameOf = side => {
        if(president) {
            const races = ui.night.racesByType.get("president") || [];
            for(let i = 0; i < races.length; i += 1) { const cand = races[i].cands.find(item => sideOf(item) === side); if(cand) return lastName(cand); }
        }
        return side === "D" ? "Democrats" : "Republicans";
    };
    const dim = text => h("span", { class: "dd-estimate-label" }, text);
    /* (A side's seats include the independents who caucus with it: the tally above lists those apart.) */
    const independents = side => (president ? 0 : (ui.night.racesByType.get(type) || []).filter(race => !isPrimary(race) && race.analysis.kind !== "advance" && ui.night.status(race, time) === "called"
        && sideOf(race.cands[race.analysis.winner]) === "O" && caucusOf(race.cands[race.analysis.winner]) === side).length);
    const row = side => {
        const part = found[side];
        const range = part.low !== part.high ? ", likely " + part.low + " to " + part.high : "";
        const own = independents(side);
        return h("div", { class: "dd-needs" }, h("span", { class: "dd-mark " + partyClass(side) }), h("strong", null, nameOf(side) + ": " + Math.round(part.expected)),
            dim((president ? " electoral votes" : " seats") + range + " · " + part.held + (type === "usSenate" ? " held or called" : " called") + (own ? " (" + own + (own === 1 ? " independent)" : " independents)") : "")));
    };
    /* (A majority already in hand is no forecast – and nor is the other side's chance then.) */
    const clinched = side => found[side].held >= found.majority;
    const sure = side => (clinched(side) ? "100%" : clinched(side === "D" ? "R" : "D") ? "0%" : percentText(found[side].chance));
    const goal = president ? found.majority + " to win" : found.majority + " for a majority";
    return [section("Outlook", goal),
        h("div", { class: "dd-estimate" },
            row("D"), row("R"),
            h("div", { class: "dd-chance" },
                h("span", { class: "dd-chance-side " + partyClass("D") }, nameOf("D") + " " + sure("D")),
                h("div", { class: "dd-chance-bar" }, h("div", { class: "dd-chance-fill " + partyClass("D"), style: { width: chanceWidth(found.D.chance / Math.max(1e-6, found.D.chance + found.R.chance)) } }),
                    h("div", { class: "dd-chance-fill " + partyClass("R"), style: { width: chanceWidth(found.R.chance / Math.max(1e-6, found.D.chance + found.R.chance)) } })),
                h("span", { class: "dd-chance-side " + partyClass("R") }, sure("R") + " " + nameOf("R"))),
            found.neither >= 0.03 ? h("div", { class: "dd-needs" }, dim("Neither reaches " + found.majority + (found.pending ? " tonight (" + found.pending + (found.pending === 1 ? " runoff" : " runoffs") + " pending): " : ": ")), h("strong", null, percentText(found.neither))) : null)];
};

const OPEN_SHOWN = 12;
const RESULTS_SHOWN = 10;
const renderOverview = (type, time, note) => {
    const races = racesShown(type);
    if(!races.length) return h("div", { class: "dd-empty" }, h("p", null, "No contested race."));
    let ballots = 0;
    let counted = 0;
    /* Seats called for each side – in general elections. A primary's winner adds to nobody's seats, and nor
       does a race that is going to a runoff: those are counted as contests decided. */
    const tally = { D: 0, R: 0, O: 0 };
    let settled = 0;
    let uncalled = 0;
    let recounting = 0;
    const partisan = races.some(race => !isPrimary(race));
    races.forEach(race => {
        const board = ui.night.board(race, time);
        ballots += board.total;
        counted += board.countedVotes;
        const status = ui.night.status(race, time);
        if(status !== "called") uncalled += 1;
        else if(isPrimary(race) || race.analysis.kind === "advance") settled += 1;
        else tally[sideOf(race.cands[race.analysis.winner])] += 1;
        if(status === "recount") recounting += 1;
    });
    /* A seat of the chamber that somebody else counts tonight (a Senate special: Night.outsideOf) is in the
       picture as the game has it: for its winner once the game shows one. */
    let outside = [];
    try { outside = partisan && type !== "all" ? ui.night.outsideOf(type) : []; } catch(error) { outside = []; }
    outside.forEach(race => {
        ballots += race.ballots;
        counted += race.countedVotes;
        if(!race.result || !race.result.called) uncalled += 1;
        else if(race.analysis.kind === "advance") settled += 1;
        else tally[sideOf(race.cands[race.analysis.winner])] += 1;
    });
    /* The closest races, where the Desk is the one listing them: those still open, by the lead on the board;
       and those called, by the winner's – the close ones while the night goes on, the narrowest of all once
       nothing is left to call. */
    const own = ownClosest();
    const found = own ? closeRows(races.map(race => ({ race, found: ui.night.resultAt(race, time), started: time > race.start, contested: race.analysis.runnerUp !== -1 }))
        .concat(outside.map(race => ({ race, found: race.result, started: true, contested: race.analysis.runnerUp !== -1 })))) : { open: [], close: [], decided: [] };
    const open = (ui.showAllOpen ? found.open : found.open.slice(0, OPEN_SHOWN)).map(item => item.race);
    const pool = uncalled ? found.close : found.decided;
    const results = pool.slice(0, ui.showAllResults ? Math.max(RESULTS_SHOWN, found.close.length) : RESULTS_SHOWN);
    const more = (key, all, noun) => (all > (key === "showAllOpen" ? OPEN_SHOWN : RESULTS_SHOWN)
        ? h("button", { class: "dd-link dd-more", onclick: () => { ui[key] = !ui[key]; render(true); } }, ui[key] ? "Show fewer" : "Show all " + all + " " + noun) : null);
    const byDistrict = type !== "president" && type !== "all" && !COUNTY_TYPES.includes(type);
    return h("div", { class: "dd-state" },
        note || null,
        h("div", { class: "dd-race-head" }, h("div", { class: "dd-race-title" }, TYPE_LABELS[type] || type, h("span", { class: "dd-race-office" }, partisan ? "National picture" : "Tonight's contests"))),
        h("div", { class: "dd-counted" }, h("div", { class: "dd-counted-text" }, h("strong", null, fmt.counted(ballots > 0 ? counted / ballots : 0)), " counted"), bar(ballots > 0 ? counted / ballots : 0, "dd-bar-neutral")),
        h("div", { class: "dd-tally" },
            partisan ? h("div", { class: "dd-tally-cell dd-side-d" }, h("strong", null, String(tally.D)), " Democratic") : null,
            partisan ? h("div", { class: "dd-tally-cell dd-side-r" }, h("strong", null, String(tally.R)), " Republican") : null,
            tally.O ? h("div", { class: "dd-tally-cell dd-side-o" }, h("strong", null, String(tally.O)), " other") : null,
            settled ? h("div", { class: "dd-tally-cell" }, h("strong", null, String(settled)), partisan ? " to a runoff" : " called") : null,
            h("div", { class: "dd-tally-cell" }, h("strong", null, String(uncalled)), " uncalled" + (recounting ? " · " + recounting + " in recount" : ""))),
        partisan && uncalled ? renderOutlook(type, time) : null,
        own && partisan && !uncalled ? renderTipping(type, time, byDistrict) : null,
        open.length ? [section("Closest open races"), renderRaceTable(open, time, byDistrict), more("showAllOpen", found.open.length, "open races")] : null,
        results.length ? [section("Closest results", bandsText(found.decided.map(item => item.found.margin))), renderClosestResults(results, byDistrict), more("showAllResults", found.close.length, "within 10 points")] : null);
};

/* A state selected on the map whose race on this tab the Desk does not follow: a Senate special another mod
   added to the night after it was planned, and counts itself. Said in a line and no more: its figures are on
   that mod's own panel beside this one (and move only while that mod draws them: no copy of them here that
   could fall behind). */
const specialNote = (type, stateId) => {
    try {
        if(type !== "usSenate" || !ui.night.states.has(stateId)) return null;
        const year = Number(ui.night.year) || env.year();
        const theirs = ui.night.outsideOf(type).some(item => item.stateId === stateId)
            || baconator.senateSpecials(env.nation()).some(item => String(item.state || "").toUpperCase() === stateId && Number(item.year) === year);
        return theirs ? h("p", { class: "dd-note" }, ui.night.states.get(stateId).name + " special election: counted by the Special Elections mod.") : null;
    } catch(error) { return null; }
};

const NO_RACE_HERE = "No contested race on this tab.";
const renderStateView = (time) => {
    const type = shownType();
    const stateId = env.activeMap();
    /* (the national picture asked for by name – another mod's "Closest Races" button, taken over – stays
       until the map or the tab moves on) */
    if(ui.pin && (ui.pin.map !== stateId || ui.pin.type !== type)) ui.pin = null;
    if(!ui.night.races.length) return renderPrimaryState(type, time);
    if(!racesShown(type).length) return h("div", { class: "dd-empty" }, h("p", null, NO_RACE_HERE));
    if(!ui.pin && stateId !== "US" && ui.night.states.has(stateId)) {
        if(type === "all" || COUNTY_TYPES.includes(type)) {
            /* A general election is one contest; a primary night has one per party; the overview of every
               statewide office has them all. */
            const contests = type === "all" ? racesShown(type).filter(race => race.stateId === stateId) : ui.night.racesOf(type, stateId);
            if(contests.length) return renderStateRace(contests, time);
        } else if(racesShown(type).some(race => race.stateId === stateId)) {
            return renderStateDistricts(stateId, type, time);
        }
    }
    /* District tabs tied to the player's own state have no map selection: show that state. */
    const races = racesShown(type);
    if(races.length && type !== "all" && !COUNTY_TYPES.includes(type) && type !== "usHouse") return renderStateDistricts(races[0].stateId, type, time);
    return renderOverview(type, time, !ui.pin && stateId !== "US" && !races.some(race => race.stateId === stateId) ? specialNote(type, stateId) : null);
};

/* Looking for a race among a tab's: one search field, the same one from redraw to redraw. */
const seeker = () => {
    if(!ui.finder) {
        ui.finder = find.create({ onText: () => render(true), onPick: () => render(true) });
        ui.finder.input.setAttribute("placeholder", "Search");
    }
    return ui.finder;
};
const sought = new WeakMap();
const soughtBy = race => {
    if(!sought.has(race)) sought.set(race, { text: [race.stateName, placeOf(race) || "", TYPE_LABELS[race.type] || race.label || ""].concat(race.cands.map(cand => cand.name)), stateId: race.stateId });
    return sought.get(race);
};

const renderRaces = (time) => {
    const type = shownType();
    const races = racesShown(type).slice();
    if(!ui.night.races.length) return h("div", { class: "dd-empty" }, h("p", null, h("strong", null, "No contested race tonight.")));
    if(!races.length) return h("div", { class: "dd-empty" }, h("p", null, NO_RACE_HERE));
    const rank = race => ({ recount: 0, tabulation: 0, close: 1, early: 2, open: 3, called: 4 })[ui.night.status(race, time)];
    races.sort((a, b) => rank(a) - rank(b) || a.stateName.localeCompare(b.stateName) || (a.district || 0) - (b.district || 0));
    const called = races.filter(race => ui.night.status(race, time) === "called").length;
    const many = races.length > 80;
    const open = many ? races.filter(race => ui.night.status(race, time) !== "called" && time > race.start) : [];
    /* Words in the search field find a race whatever its state: called ones too. */
    const seek = seeker();
    seek.know(Array.from(new Set(races.map(race => race.stateId))));
    const found = seek.active() ? races.filter(race => seek.test(soughtBy(race))) : null;
    const listed = found ? found.slice(0, 60) : many ? open.slice(0, 60) : races;
    const aside = found ? (found.length > listed.length ? listed.length + " of " + found.length + " found" : found.length + " found")
        : called + " of " + races.length + " called" + (!many ? "" : open.length > listed.length ? " · " + listed.length + " of " + open.length + " open races shown" : " · open races shown");
    return h("div", null,
        races.length > 12 ? h("div", { class: "dd-find" }, seek.input) : null,
        section(TYPE_LABELS[type] || type, aside),
        listed.length ? renderRaceTable(listed, time, type !== "all" && !COUNTY_TYPES.includes(type))
            : h("div", { class: "dd-empty" }, h("p", null, found ? "No match." : called >= races.length ? "All races called." : races.some(race => time > race.start) ? "No open race at the moment." : "No votes yet.")));
};

/* The desks side by side: what each has called so far, how often it was first, what it has had to take back –
   and, race by race, who has called the ones that are still open somewhere. */
const DESK_TALLY = [["president", "President", "electoral votes"], ["usSenate", "Senate", "seats"], ["usHouse", "House", "seats"], ["governor", "Governor", "states"]];
const renderDesks = (time) => {
    const night = ui.night;
    if(!night.races.length) return h("div", { class: "dd-empty" }, h("p", null, h("strong", null, "No contested race tonight.")));
    const desks = night.desks;
    /* Seats and electoral votes add up in general elections only (see renderOverview). */
    const adds = (race, analysis) => !isPrimary(race) && analysis.kind !== "advance";
    const types = DESK_TALLY.filter(([type]) => (night.racesByType.get(type) || []).some(race => !isPrimary(race)));
    const moment = night.moment(time);
    /* Per desk: seats (or electoral votes) called for each side by office, calls made, firsts, calls taken back. */
    const firstTimes = new Map();
    night.races.forEach(race => {
        let first = Infinity;
        Object.keys(race.calls).forEach(id => { if(race.calls[id].runnerUp !== -1 && race.calls[id].callTime < first) first = race.calls[id].callTime; });
        firstTimes.set(race, first);
    });
    const rows = desks.map(desk => {
        const row = { desk, by: {}, made: 0, covered: 0, first: 0, withdrawn: 0, standing: 0 };
        types.forEach(([type]) => { row.by[type] = { D: 0, R: 0, O: 0 }; });
        night.races.forEach(race => {
            const analysis = race.calls[desk.id];
            if(!analysis) return;
            row.covered += 1;
            const standing = night.standing(race, desk.id, time);
            if(analysis.wrong && moment > analysis.wrong.retractTime) row.withdrawn += 1;
            if(standing.status === "wrong") row.standing += 1;
            if(standing.status !== "called" && standing.status !== "wrong") return;
            row.made += 1;
            const cand = race.cands[standing.cand];
            if(standing.status === "called" && analysis.runnerUp !== -1 && analysis.callTime <= firstTimes.get(race) + 1e-6) row.first += 1;
            const tally = row.by[race.type];
            if(!tally || !adds(race, analysis)) return;
            if(race.type !== "president") { tally[sideOf(cand)] += 1; return; }
            /* A state's electors go to whoever the game gives them to – Maine and Nebraska divide theirs. (A
               call standing for the wrong candidate counts as the desk made it: the two change places.) */
            race.cands.forEach((other, index) => {
                const from = index === standing.cand ? analysis.winner : index === analysis.winner ? standing.cand : index;
                tally[sideOf(other)] += Number((race.cands[from] || {}).electoralVotes) || 0;
            });
        });
        return row;
    });
    const cell = tally => [h("span", { class: "dd-text-d" }, String(tally.D)), "–", h("span", { class: "dd-text-r" }, String(tally.R)), tally.O ? ["–", h("span", { class: "dd-dim" }, String(tally.O))] : null];
    /* (A column of noughts says nothing: calls withdrawn get a column on the nights there are any.) */
    const anyBack = rows.some(row => row.withdrawn);
    const board = h("table", { class: "dd-table dd-desks" },
        h("thead", null, h("tr", null, h("th", null, "Desk"), types.map(([type, label, unit]) => h("th", { class: "dd-num", title: "D – R (" + unit + ")" }, label)),
            h("th", { class: "dd-num" }, "Called"), h("th", { class: "dd-num" }, "First"),
            anyBack ? h("th", { class: "dd-num" }, "Withdrawn") : null)),
        h("tbody", null, rows.map(row => h("tr", { class: row.desk.id === night.followId ? "dd-row-own" : "" },
            h("td", null, shortDesk(row.desk.name)),
            types.map(([type]) => h("td", { class: "dd-num" }, cell(row.by[type]))),
            h("td", { class: "dd-num" }, row.made + "/" + row.covered),
            h("td", { class: "dd-num" }, String(row.first)),
            anyBack ? h("td", { class: "dd-num " + (row.withdrawn ? "dd-text-warn" : "dd-dim") }, String(row.withdrawn)) : null))));

    /* The races of the tab in view on which the desks differ at this moment, closest first by the estimate. */
    const type = shownType();
    const typed = racesShown(type);
    const differing = typed.map(race => {
        const stands = desks.map(desk => night.standing(race, desk.id, time));
        const covering = stands.filter(Boolean);
        const called = covering.filter(item => item.status === "called" || item.status === "wrong").length;
        const estimate = night.estimateAt(race, time);
        return { race, stands, called, covering: covering.length, lean: estimate && !estimate.done ? Math.abs(estimate.margin) : 1, wrong: covering.some(item => item.status === "wrong") };
    }).filter(item => time > item.race.start && item.covering > 0 && item.called > 0 && item.called < item.covering)
        .sort((a, b) => a.lean - b.lean);
    const split = differing.slice(0, 14);
    const mark = (race, desk, standing) => {
        if(!standing) return h("td", { class: "dd-num dd-dim" }, "");
        const analysis = race.calls[desk.id];
        if(standing.status === "called" || standing.status === "wrong") {
            const cand = race.cands[standing.cand];
            const at = standing.status === "wrong" ? analysis.wrong.time : analysis.callTime;
            return h("td", { class: "dd-num " + (sideOf(cand) === "D" ? "dd-text-d" : sideOf(cand) === "R" ? "dd-text-r" : ""), title: cand.name }, shortClock(at));
        }
        return h("td", { class: "dd-num " + (standing.retracted ? "dd-text-warn" : "dd-dim"), title: standing.retracted ? "Withdrawn" : STATUS_TEXT[standing.status] }, standing.retracted ? icon("cross", "Call withdrawn") : "—");
    };
    const byDistrict = type !== "president" && type !== "all" && !COUNTY_TYPES.includes(type);
    return h("div", { class: "dd-state" },
        section("Desks", deskOf(night.followId) && desks.length > 1 ? "game follows " + shortDesk(deskOf(night.followId).name) : null),
        board,
        typed.length ? [section((TYPE_LABELS[type] || type) + ": split calls", !differing.length ? null : differing.length > split.length ? split.length + " of " + differing.length : String(differing.length)),
            split.length ? h("table", { class: "dd-table dd-desks" },
                h("thead", null, h("tr", null, h("th", null, byDistrict ? "Seat" : "State"), desks.map(desk => h("th", { class: "dd-num" }, shortDesk(desk.name))))),
                h("tbody", null, split.map(item => h("tr", null, h("td", null, placeLabel(item.race, byDistrict)),
                    desks.map((desk, index) => mark(item.race, desk, item.stands[index]))))))
                : h("p", { class: "dd-note" }, night.isComplete(time) ? "All called." : "None.")] : null);
};

/* Every recount of the night that has been announced, most important first, and what has had to be corrected. */
const STATEWIDE_ORDER = ["president", "usSenate", "governor"];
const renderRecounts = (time) => {
    const night = ui.night;
    if(!night.races.length) return h("div", { class: "dd-empty" }, h("p", null, "No recounts on primary nights."));
    const moment = night.moment(time);
    const rank = race => { const index = STATEWIDE_ORDER.indexOf(race.type); return index === -1 ? STATEWIDE_ORDER.length : index; };
    const recounts = night.races.filter(race => race.post && race.post.recount && Number.isFinite(race.post.recount.announcedAt) && moment > race.post.recount.announcedAt)
        .sort((a, b) => rank(a) - rank(b) || a.post.recount.announcedAt - b.post.recount.announcedAt);
    const logged = visibleFeed(night.feed, moment).filter(entry => LOG_KINDS.includes(entry.kind));
    const log = logged.slice(0, 60);
    const none = "None.";
    return h("div", null,
        section("Recounts", recounts.length ? recounts.length + " announced" : null),
        recounts.length ? recounts.map(race => h("div", { class: "dd-recount" },
            h("div", { class: "dd-race-head" }, h("div", { class: "dd-recount-title" }, titleOf(race) || (TYPE_LABELS[race.type] || race.label)), statusChip(race, time, true)),
            renderAftermath(race, time))) : h("p", { class: "dd-note" }, none),
        section("Corrections", !logged.length ? null : logged.length > log.length ? log.length + " of " + logged.length : String(logged.length)),
        log.length ? feedList(log) : h("p", { class: "dd-note" }, "None."));
};

const renderSettings = () => {
    const toggle = (key, title, note) => h("label", { class: "dd-setting" },
        h("input", { type: "checkbox", checked: settings.get(key) !== false, onchange: event => { settings.set(key, event.target.checked); env.playClick(); render(true); } }),
        h("span", null, h("strong", null, title), note ? h("span", { class: "dd-setting-note" }, note) : null));
    /* (an option that is off unless switched on) */
    const optIn = (key, title, note) => h("label", { class: "dd-setting" },
        h("input", { type: "checkbox", checked: settings.get(key) === true, onchange: event => { settings.set(key, event.target.checked === true); env.playClick(); render(true); } }),
        h("span", null, h("strong", null, title), note ? h("span", { class: "dd-setting-note" }, note) : null));
    /* (something another mod does too: this mod's, or that mod's) */
    const choice = (key, title, theirs) => h("label", { class: "dd-setting dd-setting-select" },
        h("span", null, h("strong", null, title)),
        h("select", { class: "dd-select", onchange: event => { settings.set(key, event.target.value === "own"); env.playClick(); render(true); } },
            [["own", "Decision Desk"], ["theirs", theirs]].map(([value, label]) => h("option", { value, selected: (settings.get(key) !== false) === (value === "own") ? true : null }, label))));
    const skew = Number(settings.get("partisanSkew"));
    return h("div", { class: "dd-settings" },
        ui.hooks?.mapsBridge?.current()?.show ? h("button", {class:"dd-link", onclick:ui.hooks.mapsBridge.current().show}, "Election coverage…") : null,
        ui.hooks?.mapsBridge?.prefers('count') ? null : toggle("realisticReporting", "Realistic reporting", "From the next election night."),
        toggle("realisticCalls", "Decision desk calls", "Off: no recounts or reporting errors either."),
        h("label", { class: "dd-setting dd-setting-select" },
            h("span", null, h("strong", null, "The game follows")),
            h("select", { class: "dd-select", onchange: event => { settings.set("followDesk", event.target.value); env.playClick(); render(true); } },
                deskChoices().map(desk => h("option", { value: desk.id, selected: desk.id === String(settings.get("followDesk") || "ap").toLowerCase() ? true : null }, desk.name)))),
        toggle("otherDesks", "Other decision desks"),
        toggle("recounts", "Recounts"),
        toggle("reportingErrors", "Reporting errors and canvass"),
        h("label", { class: "dd-setting dd-setting-range" },
            h("span", null, h("strong", null, "Partisan gap between ballot types"), h("span", { class: "dd-setting-note" }, "0 none · 1 real · 2 double")),
            h("input", { type: "range", min: "0", max: "2", step: "0.1", value: String(Number.isFinite(skew) ? Math.min(2, Math.max(0, skew)) : 1), oninput: event => { settings.set("partisanSkew", Number(event.target.value)); event.target.nextSibling.textContent = Number(event.target.value).toFixed(1); } }),
            h("span", { class: "dd-setting-value" }, (Number.isFinite(skew) ? Math.min(2, Math.max(0, skew)) : 1).toFixed(1))),
        toggle("districtMaps", "Congressional district maps", "Needs Better Election Maps."),
        toggle("realisticRedistricting", "Realistic redistricting", "Off: the game's own numbers."),
        optIn("toolMaps", "Use the Redistricting Tool's maps", "Not recommended: this mod then draws no districts."),
        toggle("midDecade", "Mid-decade redistricting", "Needs Realistic redistricting."),
        optIn("separateIncumbents", "Keep House incumbents apart", "After a redraw. A state losing seats may still have to pair members."),
        toggle("ratings", "Race ratings"),
        crazies.present() ? choice("leadership", "Leadership elections", "Baconator") : toggle("leadership", "Realistic leadership elections", "Off: the game's own."),
        baconator.picksRunningMates() ? choice("runningMates", "Running mates", "Baconator") : toggle("runningMates", "Realistic running mates", "Off: the game's own."),
        baconator.listsClosest() ? choice("closestRaces", "Closest races", "Baconator") : null,
        toggle("showTicker", "Clock and headline strip"),
        toggle("openDeskOnStart", "Open the Desk when the night starts", "Or press D."),
        h("p", { class: "dd-note" }, "Decision Desk v" + (ui.hooks.version || "") + " · more in config.json · not affiliated with any news organization"));
};

/* The desks there are to choose from: tonight's, or (with no night running) the ones the settings give. */
function deskChoices() {
    if(ui.night && Array.isArray(ui.night.allDesks) && ui.night.allDesks.length) return ui.night.allDesks;
    try { return require("../engine/desks.js").resolveDesks(Object.assign({}, settings.all(), { otherDesks: true })); } catch(error) { return [{ id: "ap", name: "AP" }]; }
}

/* A night the mod is not reporting: say why, and keep the settings within reach. */
const IDLE_TEXT = {
    maps: ["Better Maps is reporting tonight", "Change the count in Election coverage."],
    off: ["Realistic reporting is off", "Switch it on below for the next election night."],
    failed: ["Decision Desk could not start tonight", "The game is reporting the results itself."],
    none: ["Not reporting tonight", ""],
    special: ["Special election night", "Counted by the Special Elections mod."]
};
/* While a tab of the Special Elections mod is on show, the page is that mod's race, not one of the night's. */
const specialTab = () => { try { return baconator.specialNight().tab; } catch(error) { return null; } };
const idleText = () => {
    const reason = (ui.idle && ui.idle.reason) || "none";
    /* Switched back on during the night: it is too late for tonight, but say that it has been heard. */
    if(reason === "off" && settings.get("realisticReporting") !== false) {
        return ["Realistic reporting resumes next election night", ""];
    }
    return IDLE_TEXT[reason] || IDLE_TEXT.none;
};

const renderIdle = () => {
    const [title, text] = idleText();
    return h("div", null,
        h("div", { class: "dd-empty dd-idle" },
            h("p", null, h("strong", null, title)),
            text ? h("p", null, text) : null,
            ui.idle && ui.idle.reason === "failed" && ui.idle.detail ? h("p", { class: "dd-dim" }, "Details: " + ui.idle.detail) : null),
        renderSettings());
};

/* ---------- frame ---------- */

const VIEWS = [["feed", "Feed"], ["state", "State"], ["races", "Races"], ["desks", "Desks"], ["recounts", "Recounts"], ["settings", "Settings"]];

const signature = time => [Math.round(time * 100), shownType(), specialTab() ? "special" : "", env.activeMap(), ui.view, ui.open, ui.countySort, ui.showAllCounties, ui.showAllBench,
    ui.showAllOpen, ui.showAllResults, ui.pin ? "pin" : ""].join("|");

/* What the strip leads with: the latest story, unless a bigger one broke in the last quarter of an hour
   (a Senate call is not bumped by a state-house seat a minute later). */
const HEADLINE_HOLD = 25;
const headlineAt = time => {
    const entries = visibleFeed(ui.night.feed, ui.night.moment(time));
    let headline = null;
    for(let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        if(entry.weight < 2) continue;
        if(!headline) { headline = entry; continue; }
        if(time - entry.t > HEADLINE_HOLD) break;
        if(entry.weight > headline.weight) headline = entry;
    }
    return headline;
};

/* How much of the strip there is room for (layoutTicker): all of it; without the headline; its name alone;
   nothing. */
const FIT_CLASS = { full: "", tight: " dd-ticker-tight", slim: " dd-ticker-tight dd-ticker-slim", none: " dd-ticker-none" };
const renderTicker = (time) => {
    if(!ui.ticker) return;
    setClockBase(ui.night ? ui.night.clockBase : 0);          // the wall-clock time the night's clock starts at
    const show = settings.get("showTicker") !== false;
    if(!ui.night) {
        clear(ui.ticker);
        ui.ticker.className = "dd-ticker dd-root dd-ticker-idle" + (ui.open ? " dd-ticker-on" : "") + (show ? "" : " dd-ticker-min") + (FIT_CLASS[ui.fit] || "");
        ui.ticker.appendChild(h("span", { class: "dd-ticker-brand" }, "Desk"));
        if(show) ui.ticker.appendChild(h("span", { class: "dd-ticker-text" }, h("span", null, idleText()[0])));
        return;
    }
    const headline = headlineAt(time);
    const over = ui.night.isComplete(time);
    const next = nextClosing(ui.night.feed, time);
    let text = over ? "All results in" : headline ? headline.text : next ? "First polls close " + clockText(next.t) + " ET" : "";
    let tone = headline && !over ? headline.tone : null;
    clear(ui.ticker);
    ui.ticker.className = "dd-ticker dd-root" + (ui.open ? " dd-ticker-on" : "") + (show ? "" : " dd-ticker-min") + (FIT_CLASS[ui.fit] || "");
    ui.ticker.appendChild(h("span", { class: "dd-ticker-brand" }, "Desk"));
    if(show) {
        ui.ticker.appendChild(h("span", { class: "dd-ticker-clock" }, clockText(Math.min(time, ui.night.maxTime)) + " ET"));
        ui.ticker.appendChild(h("span", { class: "dd-ticker-text" + (tone ? " " + partyClass(tone) : "") }, tone ? h("span", { class: "dd-mark " + partyClass(tone) }) : null, headline && !over ? kickerFor(headline) : null, h("span", null, text)));
    }
    if(headline && ui.lastHeadline !== headline && ui.lastHeadline !== null && (headline.kind === "call" || headline.kind === "control" || headline.kind === "recount" || headline.kind === "retract")) {
        ui.ticker.classList.add("dd-ticker-flash");
        setTimeout(() => { if(ui.ticker) ui.ticker.classList.remove("dd-ticker-flash"); }, 600);
    }
    ui.lastHeadline = headline || ui.lastHeadline;
};

/* Which tab is in view: its name in ink, and the marker under it (which slides there). */
const markTab = view => {
    let on = null;
    Array.from(ui.tabs.children).forEach(node => {
        if(!node.dataset || !node.dataset.view) return;
        const is = node.dataset.view === view;
        node.classList.toggle("dd-tab-on", is);
        node.setAttribute("aria-selected", is ? "true" : "false");
        if(is) on = node;
    });
    if(ui.body && on) ui.body.setAttribute("aria-label", on.textContent.trim());
    const marker = ui.tabs.querySelector(".dd-tab-ind");
    if(marker && on && on.offsetWidth > 0) {
        marker.style.setProperty("--dd-x", on.offsetLeft + "px");
        marker.style.setProperty("--dd-w", String(on.offsetWidth));
    }
};

/* Another mod's overview of every statewide office is laid over the whole screen below the tabs, and stacked
   above where the Desk's panel is. While it is on show, the panel is lifted just above it. (Looked at every
   time the Desk looks at the page: that overview is put up a moment after its tab is opened.) */
const lift = () => {
    if(!ui.panel) return;
    try {
        const cover = document.getElementById("pcAllPositions");
        const level = cover && cover.getClientRects().length ? Number(getComputedStyle(cover).zIndex) : NaN;
        const wanted = Number.isFinite(level) ? String(level + 1) : "";
        if(ui.panel.style.zIndex !== wanted) ui.panel.style.zIndex = wanted;
    } catch(error) { /* the panel stays where it is stacked */ }
};

function render(force) {
    if(!ui.host || !ui.host.isConnected) return;
    lift();
    if(ui.pin && ui.view !== "state") ui.pin = null;
    try { document.documentElement.classList.toggle("dd-closest-own", listsHere()); } catch(error) { /* the other mod's list stays */ }
    setClockBase(ui.night ? ui.night.clockBase : 0);
    const time = env.time();
    const activeTab = specialTab();
    const activeId = activeTab ? activeTab.office + "-" + activeTab.stage : "";
    const key = signature(time) + "|" + activeId;
    if(activeId !== ui.specialTab) {
        if(activeId) {
            if(ui.view !== "special") ui.previousTab = ui.view;
            ui.view = "special";
        } else if(ui.night && ui.view === "special") ui.view = ui.previousTab || "state";
        ui.specialTab = activeId;
        ui.specialSelection = {};
        ui.body.scrollTop = 0;
    }
    if(!force && key === ui.lastSignature) return;
    ui.lastSignature = key;
    const dedicated = ui.idle?.reason === "special" || !ui.night && !!activeId;
    const specials = ui.tabs.querySelector('[data-view="special"]');
    const canShow = dedicated || !!activeId || specialResults.available(env.get) ||
        !!ui.night && ["usSenate","usHouse"].some(type =>
            ui.night.racesByType.get(type)?.some(r=>r.special) || ui.night.outsideOf(type,time).some(r=>!r.bound));
    if(specials) specials.style.display = canShow ? "" : "none";
    if(!canShow && ui.view==="special")ui.view=ui.night?"state":"settings";
    renderTicker(time);
    if(dedicated){
        const text=ui.ticker.querySelector(".dd-ticker-text");
        if(text)text.textContent="Special election";
    }
    ui.panel.classList.toggle("dd-hidden", !ui.open);
    if(!ui.open) return;
    if(canShow && ui.view === "special") {
        ui.clock.textContent = clockText(time)+" ET";
        ui.sub.textContent = "Special election";
        markTab("special");
        const scroll = ui.body.scrollTop;
        const current = specialResults.collect(env,ui.night);
        ui.specialSelection.state=env.activeMap();
        const next = specialResults.render(current,ui.specialSelection,()=>{ui.body.scrollTop=0;render(true)});
        clear(ui.body).appendChild(next);
        ui.body.scrollTop=scroll;
        shield(ui.body);
        return;
    }
    if(!ui.night) {
        ui.clock.textContent = "";
        ui.sub.textContent = dedicated ? "Special election" : "Not reporting tonight";
        markTab("settings");
        const top = ui.body.scrollTop;
        clear(ui.body);
        ui.body.appendChild(renderIdle());
        ui.body.scrollTop = top;
        return;
    }
    const next = nextClosing(ui.night.feed, time);
    ui.clock.textContent = clockText(Math.min(time, ui.night.maxTime)) + " ET";
    ui.sub.textContent = ui.night.isComplete(time) ? "Election night " + (ui.night.year || "") + " · final results"
        : next ? "Next closing " + clockText(next.t) + " · " + next.text.replace(/^Polls close in /, "").replace(/^Most polls close in /, "most of ").replace(/^Last polls close in /, "the last in ") : "All polls closed";
    markTab(ui.view);
    const scroll = ui.body.scrollTop;
    /* (the search field is taken out and put back with the rest: the cursor stays in it) */
    const refocus = ui.finder ? ui.finder.hold() : null;
    clear(ui.body);
    let content;
    try {
        content = ui.view === "feed" ? renderFeed(time) : ui.view === "state" ? renderStateView(time) : ui.view === "races" ? renderRaces(time)
            : ui.view === "desks" ? renderDesks(time) : ui.view === "recounts" ? renderRecounts(time) : renderSettings();
    } catch(error) {
        console.error("[Decision Desk] could not draw the " + ui.view + " view", error);
        content = h("div", { class: "dd-empty" }, h("p", null, "This view could not be drawn."));
    }
    ui.body.appendChild(content);
    ui.body.scrollTop = scroll;
    if(refocus) refocus();
    shield(ui.body);
}

/* While one of its tabs is open, the mod that adds the statewide offices relabels the governor's page it
   borrows: every "Governor" in a heading, a cell or a button anywhere on the election-night screen becomes
   its office's name – the Desk's own words included ("Governor" at the head of a column would read
   "Attorney General"). A word joiner inside the word is invisible and keeps the Desk's words its own.
   The mod that holds runoffs does something similar with names: wherever on the page an element holds
   nothing but the surname of a candidate who is in a runoff, it puts a "RUNOFF" tag into it – a name set in
   bold in the middle of one of the Desk's sentences included. A word joiner after a word that stands alone
   in its element keeps those out as well. */
const shield = node => {
    if(!node || !baconator.present() || typeof document === "undefined" || typeof document.createTreeWalker !== "function") return;
    const walker = document.createTreeWalker(node, 4);             // text nodes
    let found = walker.nextNode();
    while(found) {
        const value = found.nodeValue;
        if(value && /Governor|Gubernatorial/.test(value) && !/Lt\. Gov|Lieutenant/.test(value)) found.nodeValue = value.replace(/Gover(?=nor)/g, "Gover\u2060").replace(/Guber(?=natorial)/g, "Guber\u2060");
        else if(value && found.parentNode && found.parentNode.childNodes.length === 1 && /^\s*[^\s\u2060]*[A-Za-z\u00c0-\u024f][^\s\u2060]*\s*$/.test(value)) found.nodeValue = value.replace(/(\s*)$/, "\u2060$1");
        found = walker.nextNode();
    }
};

/* The widest free stretch of one of the game's rows, whatever other mods have put into it:
   { left, right, top, bottom } – or null for a row that is not on the page. */
const freeStretch = row => {
    if(!row) return null;
    const bar = row.getBoundingClientRect();
    if(!(bar.width > 0) || !(bar.height > 0)) return null;
    const boxes = Array.from(row.children).filter(child => child !== ui.ticker).map(child => child.getBoundingClientRect())
        .filter(box => box.width > 0 && box.height > 0 && box.bottom > bar.top && box.top < bar.bottom).sort((a, b) => a.left - b.left);
    let best = null;
    let edge = bar.left;
    boxes.concat([{ left: bar.right, right: bar.right }]).forEach(box => {
        if(box.left - edge > (best ? best.right - best.left : 0)) best = { left: edge, right: box.left };
        edge = Math.max(edge, box.right);
    });
    return best ? { left: best.left, right: best.right, top: bar.top, bottom: bar.bottom } : null;
};
/* What the strip needs: all of it, its name and the clock, its name. */
const FIT_ROOM = { full: 330, tight: 170, slim: 60 };
const fitFor = room => (room >= FIT_ROOM.full ? "full" : room >= FIT_ROOM.tight ? "tight" : room >= FIT_ROOM.slim ? "slim" : "none");

/* Fit the strip into the free space of the game's tab bar, whatever tabs other mods have added – or, where
   those leave it no room for the clock, into the row below, beside the page's title. */
const layoutTicker = () => {
    if(!ui.ticker || !ui.host) return;
    const roomOf = stretch => (stretch ? stretch.right - stretch.left - 24 : -1);
    const tabs = freeStretch(ui.host.querySelector("#electNightTabDiv"));
    if(!tabs) return;
    const title = roomOf(tabs) >= FIT_ROOM.full ? null : freeStretch(ui.host.querySelector("#electNightTitleDiv"));
    const at = title && roomOf(title) > roomOf(tabs) && roomOf(title) >= FIT_ROOM.tight ? title : tabs;
    const room = roomOf(at);
    const base = ui.host.getBoundingClientRect();
    ui.ticker.style.left = (at.left + 12 - base.left) + "px";
    ui.ticker.style.top = (at.top - base.top) + "px";
    ui.ticker.style.height = (at.bottom - at.top) + "px";
    ui.ticker.style.maxWidth = Math.max(0, room) + "px";
    const fit = fitFor(room);
    if(fit !== ui.fit) {
        ui.fit = fit;
        ["dd-ticker-tight", "dd-ticker-slim", "dd-ticker-none"].forEach(name => ui.ticker.classList.toggle(name, (FIT_CLASS[fit] || "").split(" ").includes(name)));
    }
    if(ui.hint) {
        ui.hint.style.left = (fit === "none" ? 12 : at.left + 12 - base.left) + "px";
        ui.hint.style.top = (at.bottom - base.top + 10) + "px";
        const words = ui.hint.querySelector(".dd-hint-text");
        if(words) words.textContent = fit === "none" ? "Press D." : "Click the strip above or press D.";
    }
};

const dismissHint = () => {
    if(ui.hint) ui.hint.remove();
    ui.hint = null;
    if(!ui.hintSeen) { ui.hintSeen = true; savePrefs(); }
};

const applyPosition = () => {
    if(!ui.panel) return;
    if(!ui.position) {
        /* Docked: down the right-hand side, starting below the game's title row so its speed controls stay free. */
        ui.panel.style.left = ""; ui.panel.style.right = ""; ui.panel.style.bottom = "";
        const content = ui.host && (ui.host.querySelector("#electNightContent") || ui.host.querySelector("#electNightInnerTop"));
        const top = content ? content.getBoundingClientRect().top : 0;
        ui.panel.style.top = top > 0 && top < window.innerHeight * 0.5 ? Math.round(top) + "px" : "";
        ui.panel.classList.add("dd-docked");
        return;
    }
    ui.panel.classList.remove("dd-docked");
    const box = ui.panel.getBoundingClientRect();
    const left = Math.max(0, Math.min(window.innerWidth - Math.min(box.width, window.innerWidth), ui.position.x * window.innerWidth));
    const top = Math.max(0, Math.min(window.innerHeight - 60, ui.position.y * window.innerHeight));
    ui.panel.style.left = left + "px";
    ui.panel.style.top = top + "px";
    ui.panel.style.right = "auto";
    ui.panel.style.bottom = "auto";
};

const startDrag = event => {
    if(event.button !== 0 || event.target.closest("button")) return;
    const box = ui.panel.getBoundingClientRect();
    const offsetX = event.clientX - box.left;
    const offsetY = event.clientY - box.top;
    let moved = false;
    const move = moveEvent => {
        if(!moved && Math.abs(moveEvent.clientX - event.clientX) + Math.abs(moveEvent.clientY - event.clientY) < 5) return;
        moved = true;
        ui.position = { x: (moveEvent.clientX - offsetX) / window.innerWidth, y: (moveEvent.clientY - offsetY) / window.innerHeight };
        applyPosition();
    };
    const stop = () => {
        document.removeEventListener("mousemove", move, true);
        document.removeEventListener("mouseup", stop, true);
        if(moved) savePrefs();
    };
    document.addEventListener("mousemove", move, true);
    document.addEventListener("mouseup", stop, true);
    event.preventDefault();
};

const setOpen = open => {
    ui.open = open;
    if(ui.ticker) ui.ticker.setAttribute("aria-expanded", open ? "true" : "false");
    if(open) dismissHint();
    render(true);
    if(open) applyPosition();
};

const onKey = event => {
    if(document.getElementById("tpp-election-coverage"))return;
    if(!ui.host || !ui.host.isConnected) return;
    const target = event.target;
    if(target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
    if(event.ctrlKey || event.altKey || event.metaKey) return;
    if(event.key === "d" || event.key === "D") { setOpen(!ui.open); event.preventDefault(); }
};

/* Another mod's "Closest Races" button (Better Election Maps' button, taken over by the Baconator Framework):
   where the Desk is the one listing them, the button opens the Desk's national picture and that mod's list
   stays shut. Heard on the way down to the button, before that mod's own listeners. */
const onTheirButton = event => {
    try {
        if(!baconator.closestButton(event.target) || !listsHere()) return;
        event.stopPropagation();
        if(event.type !== "click") return;
        event.preventDefault();
        env.playClick();
        ui.view = "state";
        ui.pin = { map: env.activeMap(), type: shownType() };
        savePrefs();
        setOpen(true);
    } catch(error) { /* that mod's list opens as it would */ }
};

const unmount = () => {
    if(ui.poll) clearInterval(ui.poll);
    document.removeEventListener("click", onTheirButton, true);
    document.removeEventListener("mouseenter", onTheirButton, true);
    try { document.documentElement.classList.remove("dd-closest-own"); } catch(error) { /* nothing to take back */ }
    if(ui.observer) ui.observer.disconnect();
    if(ui.layoutObserver) ui.layoutObserver.disconnect();
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", onResize);
    if(ui.ticker) ui.ticker.remove();
    if(ui.panel) ui.panel.remove();
    if(ui.hint) ui.hint.remove();
    ui.night = null; ui.idle = null; ui.host = null; ui.ticker = null; ui.panel = null; ui.hint = null; ui.body = null; ui.poll = null; ui.observer = null; ui.layoutObserver = null;
    ui.lastSignature = ""; ui.lastHeadline = null; ui.pin = null; ui.fit = "full";
};

function onResize() {
    layoutTicker();
    applyPosition();
}

const mount = night => {
    unmount();
    const hosts = document.querySelectorAll("#electNightDiv");
    const host = hosts.length ? hosts[hosts.length - 1] : null;
    if(!host) return;
    ui.night = night || null;
    ui.idle = night ? null : (controller.idle() || { reason: "none", detail: "" });
    ui.host = host;
    const prefs = loadPrefs();
    ui.specialTab="";
    ui.specialSelection={};
    ui.previousTab=null;
    ui.view = !night ? (ui.idle?.reason==="special"?"special":"settings") : VIEWS.some(([key]) => key === prefs.view) && prefs.view !== "settings" ? prefs.view : "feed";
    ui.position = prefs.position && Number.isFinite(prefs.position.x) && Number.isFinite(prefs.position.y) ? prefs.position : null;
    ui.hintSeen = prefs.hintSeen === true;
    ui.open = Boolean(night || ui.idle?.reason==="special") && settings.get("openDeskOnStart") === true;
    ui.showAllCounties = false;
    ui.showAllBench = false;
    ui.showAllOpen = false;
    ui.showAllResults = false;

    ui.ticker = h("button", { class: "dd-ticker dd-root", title: "Decision Desk (D)", onclick: () => { env.playClick(); setOpen(!ui.open); } });
    ui.clock = h("div", { class: "dd-head-clock" });
    ui.sub = h("div", { class: "dd-head-sub" });
    const pages=VIEWS.slice();
    pages.splice(1,0,["special","Specials"]);
    ui.tabs = h("div", { class: "dd-tabs", role: "tablist" }, pages.filter(([key]) => night || key === "settings" || key==="special").map(([key, label]) => h("button", { class: "dd-tab", role: "tab", dataset: { view: key }, onclick: () => {
        env.playClick();
        ui.view=key;
        ui.body.scrollTop=0;
        if(ui.night && key!=="special") savePrefs();
        render(true);
    } }, label)),
        ui.hooks.openShifts ? h("button", { class: "dd-tab dd-tab-link dd-link", onclick: () => { env.playClick(); ui.hooks.openShifts(); } }, "Shifts & upsets") : null,
        h("span", { class: "dd-tab-ind" }));
    ui.body = h("div", { class: "dd-body", role: "tabpanel" });
    ui.panel = h("div", { class: "dd-panel dd-root dd-docked dd-hidden" },
        h("div", { class: "dd-head", onmousedown: startDrag, ondblclick: () => { ui.position = null; applyPosition(); savePrefs(); } },
            h("div", { class: "dd-head-main" }, h("div", { class: "dd-head-title" }, "Decision Desk"), ui.sub),
            ui.clock,
            h("button", { class: "dd-close", title: "Close (D key)", "aria-label": "Close the Desk", onclick: () => { env.playClick(); setOpen(false); } }, icon("cross"))),
        ui.tabs, ui.body);
    host.appendChild(ui.ticker);
    host.appendChild(ui.panel);
    /* The first time the mod runs, point out where the Desk lives. */
    if(night && !ui.hintSeen && !ui.open) {
        ui.hint = h("div", { class: "dd-hint dd-root" },
            h("div", { class: "dd-hint-title" }, "Decision Desk"),
            h("div", { class: "dd-hint-text" }, "Click the strip above or press D."),
            h("div", { class: "dd-hint-actions" },
                h("button", { class: "dd-btn dd-btn-primary", onclick: () => { env.playClick(); setOpen(true); } }, "Open"),
                h("button", { class: "dd-link", onclick: () => { env.playClick(); dismissHint(); } }, "Dismiss")));
        host.appendChild(ui.hint);
    }

    /* The night screen is removed when the player closes it; tidy up when that happens. */
    ui.observer = new MutationObserver(() => { if(ui.host && !ui.host.isConnected) unmount(); });
    ui.observer.observe(document.body, { childList: true });
    const tabBar = host.querySelector("#electNightTabDiv");
    if(tabBar) {
        ui.layoutObserver = new MutationObserver(layoutTicker);
        ui.layoutObserver.observe(tabBar, { childList: true });
    }
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("click", onTheirButton, true);
    document.addEventListener("mouseenter", onTheirButton, true);
    window.addEventListener("resize", onResize);
    /* The map selection changes without any game function we can hook; a light poll keeps the State view in
       step – and the strip, which may sit beside a title that changes with the page. */
    ui.poll = setInterval(() => { try { controller.sync(); } catch(error) { /* the next tick does it */ } try { layoutTicker(); } catch(error) { /* it stays where it is */ } render(false); }, 400);
    layoutTicker();
    applyPosition();
    render(true);
    setTimeout(() => { layoutTicker(); applyPosition(); }, 300);
};

module.exports = {
    /* hooks: { openShifts(), version, heldBy(race) (who held the seat going in: "D" | "R" | "O" | null),
                canOpenState(stateId), openState(stateId) (the night's map, opened at a state) } – optional links
       to the rest of the mod. */
    install(hooks) {
        ui.hooks = hooks || {};
        controller.on("open", night => mount(night));
        controller.on("tick", () => render(false));
        controller.on("calls", () => render(true));
        controller.on("view", () => { layoutTicker(); render(false); });
        settings.onChange(() => render(true));
    },
    /* Is an election-night screen showing (whether or not the mod is reporting it)? */
    isOpen: () => Boolean(ui.host && ui.host.isConnected),
    refresh: () => render(true)
};
