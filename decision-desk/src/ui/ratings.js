/* Decision Desk – ui/ratings.js
   The Ratings page: every race of the coming November as the Cook Political Report, Sabato's Crystal Ball and
   Inside Elections rate it this week – and, once it has been held, what each of them got right.

   Pick an election and an office. Each rater's card is its count of the body: the seats it gives each side,
   and the Toss-ups between them (electoral votes for the presidency; for the Senate and the governors with
   the seats not up).
   The table lists the races, most Democratic first, each with its seat's lean (what the seat alone says of
   the race in an average year); the moves below it are the latest changes. The search field finds a race
   among all of them, competitive or not; for the House a state can be picked (ui/find.js).

   The ratings themselves are made week by week in game/forecast.js. */

"use strict";

const env = require("../game/env.js");
const raters = require("../engine/raters.js");
const { h, clear, icon } = require("./dom.js");
const find = require("./find.js");

const OFFICE_LABELS = { president: "President", usSenate: "Senate", governor: "Governors", usHouse: "House" };
const MOVES_SHOWN = 14;
/* How many weeks a move stays marked in the table. */
const FRESH_WEEKS = 4;

const view = { root: null, hooks: {}, finder: null, draw: null, state: { cycle: null, office: null, all: false } };

const sideClass = side => "dd-side-" + (side === "D" ? "d" : side === "R" ? "r" : "o");
const rateClass = code => (code === null || code === undefined ? "" : code === 0 ? "dd-rate-0" : "dd-rate-" + (code > 0 ? "d" : "r") + Math.abs(code));
const weeksBetween = (from, to) => (Math.floor(to / 100) - Math.floor(from / 100)) * 52 + (to % 100) - (from % 100);
const weekText = stamp => "Week " + (stamp % 100) + (Math.floor(stamp / 100) !== env.year() ? ", " + Math.floor(stamp / 100) : "");
const stateName = id => (id === "DC" ? "District of Columbia" : (env.state(id) || {}).name || id);
const seatLabel = (office, seat) => (office === "usHouse" ? seat.key : stateName(seat.stateId));
const marginText = margin => (Math.abs(margin) < 0.0005 ? "Even" : (margin > 0 ? "D+" : "R+") + Math.abs(margin * 100).toFixed(1));

const segmented = (options, current, onPick) => h("div", { class: "dd-seg" }, options.map(([key, label]) =>
    h("button", { class: "dd-seg-item" + (key === current ? " dd-seg-on" : ""), onclick: () => { env.playClick(); onPick(key); } }, label)));

const chip = (rater, code, extra) => (code === null || code === undefined ? h("span", { class: "dd-rate dd-rate-none" }, "—")
    : h("span", Object.assign({ class: "dd-rate " + rateClass(code) + (extra && extra.className ? " " + extra.className : "") }, extra && extra.title ? { title: extra.title } : null), raters.labelOf(rater, code)));

/* What a seat counts for in its body: a seat – or, for the presidency, its electoral votes. */
const weightOf = (office, seat) => (office === "president" ? Math.max(0, Number((env.state(seat.stateId) || {}).electoralNum) || (seat.stateId === "DC" ? 3 : 0)) : 1);

/* The seats of a body that are not up, by the party holding them: the Senate's other two classes, the
   governors of the states that do not vote. */
const holdovers = (office, cycle, seats) => {
    const out = { D: 0, R: 0 };
    const add = character => { const party = String((Array.isArray(character) && character[0]) || "").charAt(0).toUpperCase(); if(party === "D" || party === "R") out[party] += 1; };
    if(office === "usSenate" && view.hooks.forecast) {
        const up = view.hooks.forecast().classUp(cycle);
        [1, 2, 3].filter(klass => klass !== up).forEach(klass => { const list = env.get("usSenate" + klass + "Array"); (Array.isArray(list) ? list : []).forEach(add); });
    } else if(office === "governor") {
        const up = new Set(seats.map(seat => seat.stateId));
        const list = env.get("allGovernors");
        (Array.isArray(list) ? list : []).forEach(character => { if(Array.isArray(character) && !up.has(String(character[127] || "").toUpperCase())) add(character); });
    }
    return out;
};

/* A rater's count of the body: the seats (or electoral votes) on each side, and the Toss-ups. */
const countOf = (office, seats, raterId, base) => {
    const out = { D: base.D, R: base.R, toss: 0, rated: 0 };
    seats.forEach(seat => {
        const code = seat.ratings[raterId];
        if(code === null) return;
        const weight = weightOf(office, seat);
        out.rated += 1;
        if(code > 0) out.D += weight; else if(code < 0) out.R += weight; else out.toss += weight;
    });
    return out;
};

/* The spread of a rater's ratings: a bar from the safest Democratic seats to the safest Republican ones. */
const spreadBar = (rater, tally) => {
    const total = tally.reduce((sum, item) => sum + item.n, 0);
    if(!total) return null;
    return h("div", { class: "dd-ratebar", role: "img", "aria-label": tally.filter(item => item.n).map(item => item.n + " " + raters.labelOf(rater, item.code)).join(", ") },
        tally.slice().reverse().filter(item => item.n > 0).map(item => h("span", { class: rateClass(item.code), style: { flex: String(item.n) }, title: item.n + " " + raters.labelOf(rater, item.code) })));
};

const card = (title, value, note, extra) => h("div", { class: "dd-card" },
    h("div", { class: "dd-card-title" }, title),
    h("div", { class: "dd-card-value" }, value),
    extra || null,
    note ? h("div", { class: "dd-card-note" }, note) : null);

const isYours = seat => {
    const own = typeof env.playerId === "function" ? env.playerId() : null;
    if(own === null || own === undefined) return false;
    return Boolean((seat.holder && seat.holder.id === own) || (seat.cands || []).some(cand => cand.id === own));
};

/* Who is in a race, in a few words: the candidates once the game lists them, before that whoever holds the seat. */
const whoCell = (office, seat) => {
    if(office === "president") { const votes = weightOf(office, seat); return h("td", { class: "dd-dim" }, votes ? votes + " electoral votes" : ""); }
    const named = (seat.cands || []).filter(cand => cand.party === "D" || cand.party === "R");
    if(named.length) {
        /* Each side's own: its incumbent, else its nominee, else the independent who stands for it. Where only
           one side stands, its first two – or the one nobody opposes. */
        const first = party => { const own = named.filter(cand => cand.party === party); return own.find(cand => cand.incumbent) || own.find(cand => !cand.independent) || own[0] || null; };
        const pair = [first("D"), first("R")].filter(Boolean);
        if(pair.length === 1) { const rest = named.filter(cand => cand !== pair[0]); const second = rest.find(cand => !cand.independent) || rest[0]; if(second) pair.push(second); }
        return h("td", null, pair.map((cand, at) => [at ? h("span", { class: "dd-dim" }, " · ") : null, h("span", { class: "dd-mark " + sideClass(cand.independent ? "O" : cand.party) }), cand.incumbent ? h("strong", null, cand.name) : cand.name]),
            pair.length === 1 ? h("span", { class: "dd-dim" }, " unopposed") : null);
    }
    if(!seat.holder) return h("td", { class: "dd-dim" }, seat.won ? "" : "Open");
    return h("td", null, h("span", { class: "dd-mark " + sideClass(seat.holder.party) }), seat.open ? h("span", { class: "dd-dim" }, "Open") : seat.holder.name);
};

function render() {
    if(!view.root) return;
    const refocus = view.finder.hold();
    view.draw = null;
    const forecast = view.hooks.forecast ? view.hooks.forecast() : null;
    const body = view.root.querySelector(".dd-modal-body");
    const controls = view.root.querySelector(".dd-modal-controls");
    clear(body);
    clear(controls);
    const cycles = forecast ? forecast.cycles() : [];
    const state = view.state;
    if(!cycles.length) { body.appendChild(h("div", { class: "dd-empty" }, h("p", null, h("strong", null, "No ratings yet.")))); return; }
    if(!cycles.includes(state.cycle)) {
        /* The next election first: the nearest one that has not been held. */
        const ahead = cycles.filter(cycle => cycle > env.year() || (cycle === env.year() && env.week() <= raters.ELECTION_WEEK)).sort((a, b) => a - b);
        state.cycle = ahead.length ? ahead[0] : cycles[0];
    }
    const found = forecast.view(state.cycle);
    const offices = found ? raters.OFFICES.filter(office => found.offices[office] && found.offices[office].seats.some(seat => raters.RATERS.some(rater => seat.ratings[rater.id] !== null))) : [];
    const pick = (key, value) => { state[key] = value; if(key !== "all") state.all = false; render(); };
    controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "Election"),
        h("select", { class: "dd-select", onchange: event => pick("cycle", Number(event.target.value)) }, cycles.map(cycle => h("option", { value: String(cycle), selected: cycle === state.cycle ? true : null }, String(cycle))))));
    if(!offices.length) { body.appendChild(h("div", { class: "dd-empty" }, h("p", null, h("strong", null, "No ratings yet.")))); return; }
    if(!offices.includes(state.office)) state.office = ["usSenate", "usHouse", "governor", "president"].find(office => offices.includes(office));
    const office = state.office;
    controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "Office"), segmented(offices.map(key => [key, OFFICE_LABELS[key]]), office, value => pick("office", value))));
    const data = found.offices[office];
    const rated = raters.RATERS.filter(rater => data.seats.some(seat => seat.ratings[rater.id] !== null));
    const competitive = seat => isYours(seat) || rated.some(rater => seat.ratings[rater.id] !== null && Math.abs(seat.ratings[rater.id]) < 4)
        || (found.held && rated.some(rater => seat.ratings[rater.id] !== null && seat.ratings[rater.id] !== 0 && raters.sideOf(seat.ratings[rater.id]) !== seat.won && (seat.won === "D" || seat.won === "R")));
    const some = data.seats.filter(competitive);
    const everything = state.all || some.length === data.seats.length;
    if(some.length < data.seats.length) controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "Show"),
        segmented([["some", "Competitive"], ["all", "All"]], state.all ? "all" : "some", value => { state.all = value === "all"; render(); })));
    /* Looking for a race: among all of them, whatever is shown otherwise. */
    const finder = view.finder;
    const statesOn = office === "usHouse" ? Array.from(new Set(data.seats.map(seat => seat.stateId))).map(id => [id, stateName(id)]).sort((a, b) => a[1].localeCompare(b[1])) : [];
    finder.controls({ states: statesOn, party: false }).forEach(node => controls.appendChild(node));
    const items = new Map();
    const keep = seat => {
        if(!items.has(seat)) items.set(seat, { text: [seat.key, stateName(seat.stateId)].concat((seat.cands || []).map(cand => cand.name), seat.holder ? [seat.holder.name] : []), stateId: seat.stateId });
        return finder.test(items.get(seat));
    };

    /* ---- each rater's count, or its record ---- */
    const base = holdovers(office, state.cycle, data.seats);
    const yours = data.seats.find(isYours) || null;
    const cards = rated.map(rater => {
        if(found.held) {
            const score = data.scores[rater.id];
            const toss = score.tossUps.D + score.tossUps.R;
            return card(rater.short, score.right + " of " + score.called, (score.missed.length ? score.missed.length + " missed" : "None missed") + (toss ? " · " + raters.labelOf(rater, 0) + "s " + score.tossUps.D + " D, " + score.tossUps.R + " R" : ""),
                spreadBar(rater, data.tallies[rater.id]));
        }
        const count = countOf(office, data.seats, rater.id, base);
        return card(rater.short, [h("span", { class: "dd-text-d" }, "D " + count.D), h("span", { class: "dd-dim" }, " · "), h("span", { class: "dd-text-r" }, "R " + count.R)],
            !count.toss ? "No " + raters.labelOf(rater, 0) + "s" : office === "president" ? raters.labelOf(rater, 0) + " " + count.toss : count.toss + " " + raters.labelOf(rater, 0) + (count.toss === 1 ? "" : "s"),
            spreadBar(rater, data.tallies[rater.id]));
    });
    if(yours && !found.held) {
        const codes = rated.map(rater => yours.ratings[rater.id]).filter(code => code !== null);
        const middle = codes.slice().sort((a, b) => a - b)[Math.floor(codes.length / 2)];
        cards.push(card("Your race", codes.length ? raters.labelOf(raters.RATERS[0], middle) : "—", seatLabel(office, yours)));
    }
    body.appendChild(h("div", { class: "dd-cards" + (cards.length === 3 ? " dd-cards-3" : "") }, cards));

    /* ---- the races ---- */
    const average = seat => { const codes = rated.map(rater => seat.ratings[rater.id]).filter(code => code !== null); return codes.length ? codes.reduce((sum, code) => sum + code, 0) / codes.length : 0; };
    /* (within a rating: the states by name, a state's districts by number) */
    const byPlace = (a, b) => (office === "usHouse" ? (a.stateId < b.stateId ? -1 : a.stateId > b.stateId ? 1 : (a.district || 0) - (b.district || 0)) : seatLabel(office, a).localeCompare(seatLabel(office, b)));
    const holder = h("div", null);
    body.appendChild(holder);
    const table = () => {
        /* (words look through every race; a state narrows what is shown, competitive or all) */
        const pool = everything || find.plain(finder.state.text) ? data.seats : some;
        const rows = (finder.active() ? pool.filter(keep) : pool).slice().sort((a, b) => average(b) - average(a) || byPlace(a, b));
        if(!rows.length) return h("div", { class: "dd-empty" }, h("p", null, "No match."));
        const polled = !found.held && rows.some(seat => seat.poll);
        const leans = !found.held && rows.some(seat => Number.isFinite(seat.lean));
        const sided = margin => (margin > 0.0005 ? "dd-text-d" : margin < -0.0005 ? "dd-text-r" : "");
        return h("div", null, h("table", { class: "dd-table dd-table-big dd-ratings" },
            h("thead", null, h("tr", null,
                h("th", null, office === "usHouse" ? "District" : "State"),
                h("th", null, office === "president" || found.held ? "" : rows.some(seat => seat.cands && seat.cands.length) ? "Candidates" : "Incumbent"),
                leans ? h("th", { class: "dd-num", title: "The seat alone, in an average year" }, "Lean") : null,
                rated.map(rater => h("th", null, rater.short)),
                polled ? h("th", { class: "dd-num" }, "Polls") : null,
                found.held ? h("th", null, "Won") : null)),
            h("tbody", null, rows.map(seat => h("tr", { class: isYours(seat) ? "dd-row-you" : "" },
                h("td", null, h("strong", null, seatLabel(office, seat)), isYours(seat) ? h("span", { class: "dd-badge dd-badge-you" }, "you") : null),
                whoCell(office, seat),
                leans ? h("td", { class: "dd-num " + (Number.isFinite(seat.lean) ? sided(seat.lean) : "dd-dim") }, Number.isFinite(seat.lean) ? marginText(seat.lean) : "") : null,
                rated.map(rater => {
                    const code = seat.ratings[rater.id];
                    const move = seat.moved[rater.id];
                    const fresh = move && !found.held && weeksBetween(move.stamp, found.at) <= FRESH_WEEKS;
                    const missed = found.held && code !== null && code !== 0 && (seat.won === "D" || seat.won === "R") && raters.sideOf(code) !== seat.won;
                    return h("td", null, chip(rater, code, { className: missed ? "dd-rate-miss" : fresh ? "dd-rate-moved" : "", title: missed ? "Missed" : move ? "Was " + raters.labelOf(rater, move.from) + " until " + weekText(move.stamp).toLowerCase() : "" }));
                }),
                polled ? h("td", { class: "dd-num " + (seat.poll ? sided(seat.poll.margin) : "dd-dim") }, seat.poll ? marginText(seat.poll.margin) : "") : null,
                found.held ? h("td", null, seat.won === "D" || seat.won === "R" ? [h("span", { class: "dd-mark " + sideClass(seat.won) }), seat.won] : "") : null)))),
            rows.length < data.seats.length ? h("p", { class: "dd-note" }, rows.length + " of " + data.seats.length + " " + (office === "president" ? "states" : "seats") + ".") : null);
    };
    view.draw = () => { clear(holder).appendChild(table()); };
    view.draw();

    /* ---- the latest moves ---- */
    const moves = found.log.filter(item => item.office === office).slice(-MOVES_SHOWN).reverse();
    if(moves.length) {
        const byKey = new Map(data.seats.map(seat => [seat.key, seat]));
        body.appendChild(h("div", { class: "dd-section-title" }, "Latest moves"));
        body.appendChild(h("table", { class: "dd-table dd-moves" }, h("tbody", null, moves.map(item => {
            const rater = raters.raterOf(item.rater);
            return h("tr", null,
                h("td", { class: "dd-dim" }, weekText(item.stamp)),
                h("td", null, rater.short),
                h("td", null, h("strong", null, byKey.has(item.key) ? seatLabel(office, byKey.get(item.key)) : item.key)),
                h("td", null, chip(rater, item.from), h("span", { class: "dd-dim dd-moves-to" }, "to"), chip(rater, item.to)));
        }))));
    }
    refocus();
}

const close = () => {
    if(!view.root) return;
    document.removeEventListener("keydown", onKey, true);
    view.root.remove();
    view.root = null;
};

function onKey(event) {
    if(event.key !== "Escape") return;
    if(!(view.finder && view.finder.escape(event))) close();
    event.stopPropagation();
    event.preventDefault();
}

/* Open the page. options: { cycle, office } to start on. */
const open = options => {
    close();
    const settings = options || {};
    if(Number.isFinite(settings.cycle)) view.state.cycle = settings.cycle;
    if(settings.office) view.state.office = settings.office;
    view.state.all = false;
    view.finder = find.create({ onText: () => { if(view.draw) view.draw(); }, onPick: () => render(), click: () => env.playClick() });
    view.root = h("div", { class: "dd-modal dd-root", onmousedown: event => { if(event.target === view.root) close(); } },
        h("div", { class: "dd-modal-window" },
            h("div", { class: "dd-modal-head" },
                h("div", null, h("div", { class: "dd-modal-title" }, "Ratings")),
                h("button", { class: "dd-close", title: "Close (Esc)", "aria-label": "Close Ratings", onclick: () => { env.playClick(); close(); } }, icon("cross"))),
            h("div", { class: "dd-modal-controls" }),
            h("div", { class: "dd-modal-body" })));
    document.body.appendChild(view.root);
    document.addEventListener("keydown", onKey, true);
    render();
};

module.exports = {
    /* hooks: { forecast() } */
    install(hooks) { view.hooks = hooks || {}; },
    open, close,
    refresh: () => { if(view.root) render(); },
    isOpen: () => Boolean(view.root)
};
