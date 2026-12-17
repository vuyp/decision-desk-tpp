/* Decision Desk – ui/shifts.js
   The Shifts & Upsets explorer: a full-screen view of where a cycle moved, what was not supposed to happen,
   and which candidates made the difference.

   Pick a year and an office, then one of three views:

     Biggest shifts  – every race ranked by how far it moved against a yardstick: the last result for the same
                       seat, the last presidential result in the same place, or (in presidential years) the
                       presidential result on the same ballot. For statewide offices, county by county too.
     Biggest upsets  – the wins that were not supposed to happen, rated by the chance the winner was given
                       going in: the seat, the candidates' records, the year in the polls, the race's own
                       final polls – and nothing only the results showed.
     Candidate WAR   – wins above replacement: how far each candidate ran ahead of, or behind, a generic
                       candidate of their party in the same seat and year – for one election, or over
                       careers, with what a record says of the next race (strength).

   Every list can be narrowed: by words (a name, a state, a district), a state, a party (ui/find.js). An
   entry keeps the place it has in the whole list; the cards are of the whole list too.

   It reads the game's own archives, so it covers every past cycle in a save, including ones played before
   the mod was installed. County results, district make-up and polling averages come from the mod's ledger
   and build up from the first election played with the mod. */

"use strict";

const env = require("../game/env.js");
const { collectRecords, OFFICES, OFFICE_LABELS, STATE_OFFICE, familyOf } = require("../analysis/records.js");
const shifts = require("../analysis/shifts.js");
const { buildModel } = require("../analysis/model.js");
const seats = require("../analysis/seats.js");
const war = require("../analysis/war.js");
const raters = require("../engine/raters.js");
const ledger = require("../game/ledger.js");
const { h, clear, fmt, icon } = require("./dom.js");
const find = require("./find.js");

const SVG = "http://www.w3.org/2000/svg";
const COUNTY_OFFICES = ["president", "usSenate", "governor"];
const BASELINE_LABELS = { seat: "Same seat, last time", pres: "Last presidential result", same: "This year's presidential result" };
const BASIS_LABELS = { "polls and fundamentals": "polls and fundamentals", fundamentals: "fundamentals", polls: "polls", history: "past results" };
const LIST_LIMIT = 60;
/* The chart's two off-diagonal corners, where a race is set against a presidential vote. */
const SPLIT_CORNERS = { quadD: "D here, R for president", quadR: "R here, D for president" };

const view = { root: null, data: null, store: null, model: null, playerKey: null, hooks: {}, hiddenYear: null, latestSeen: null, rows: [], cycles: new Map(), light: new Map(), finder: null, draw: null,
    state: { year: null, office: "all", mode: "shifts", geo: "races", baseline: "seat", small: false, all: false, warScope: "year", warSort: "best", careerSort: "strength" } };

const svg = (tag, attrs, ...children) => {
    const node = document.createElementNS(SVG, tag);
    Object.keys(attrs || {}).forEach(key => node.setAttribute(key, String(attrs[key])));
    children.forEach(child => { if(child !== null && child !== undefined) node.appendChild(typeof child === "string" ? document.createTextNode(child) : child); });
    return node;
};

const sideClass = side => "dd-side-" + (side === "D" ? "d" : side === "R" ? "r" : "o");
const marginClass = margin => (margin === null || margin === undefined ? "" : margin > 0 ? "dd-text-d" : margin < 0 ? "dd-text-r" : "");
const marginText = margin => shifts.marginText(margin);
const shiftText = value => (value === null || value === undefined ? "—" : Math.abs(value) < 0.0005 ? "no change" : (value > 0 ? "D+" : "R+") + Math.abs(value * 100).toFixed(1));
/* The year of the election a race is compared with: a result from before the game began has none. */
const baseYear = base => (base.baseline ? "Before " + (base.year + 1) : String(base.year));
/* (Never rounded up: a win given 39.7% is under the 40% that makes an upset, and says so.) */
const chanceText = chance => (chance === null || chance === undefined ? "?" : chance < 0.01 ? "<1%" : Math.floor(chance * 100 + 1e-9) + "%");
/* A lead in points: to a tenth, or finer where a tenth would say "0.0". */
const leadPoints = share => { const points = Math.abs(share * 100); return points >= 0.05 ? points.toFixed(1) : points >= 0.005 ? points.toFixed(2) : "<0.01"; };

/* ---------- what the game knows about a seat ---------- */

/* The seat's party make-up, presidential vote and polls: asked of the data on show (analysis/seats.js). */
const makeupOf = record => view.look.makeupOf(record);
const districtComposition = record => view.look.districtComposition(record);
const leanOf = record => view.look.leanOf(record);
const presLeanOf = record => view.look.presLeanOf(record);
const presLeanBeforeOf = record => view.look.presLeanBeforeOf(record);
const pollOf = record => view.look.pollOf(record);

/* The raters' last word on a race before it was held, where the ratings of its year are still on file. */
const RATER_NAMES = { cook: "Cook", ie: "Inside Elections", sabato: "the Crystal Ball" };
const ratedBy = record => {
    if(!view.hooks.ratingOf || record.special || record.stateId === "US" || !raters.OFFICES.includes(record.office)) return null;
    let found = null;
    try { found = view.hooks.ratingOf(record.year, record.office, record.office === "usHouse" ? record.stateId + "-" + record.district : record.stateId); } catch(error) { found = null; }
    if(!found) return null;
    return raters.RATERS.filter(rater => found[rater.id] !== null && found[rater.id] !== undefined).map(rater => ({ name: RATER_NAMES[rater.id] || rater.short, label: raters.labelOf(rater, found[rater.id]), code: found[rater.id] }));
};

/* Every race of a year, analysed (kept, since careers look at every year). `light`: without the upsets –
   careers have no use for them, and they take the eve of every election to work out. */
const cycleRows = (year, light) => {
    const real = row => row.record.stateId !== "US";
    if(light && !view.cycles.has(year)) {
        if(!view.light.has(year)) view.light.set(year, shifts.analyseCycle(view.data, { year, districtComposition, model: view.model, upsets: false }).filter(real));
        return view.light.get(year);
    }
    if(!view.cycles.has(year)) view.cycles.set(year, shifts.analyseCycle(view.data, { year, districtComposition, model: view.model, ratings: ratedBy }).filter(real));
    return view.cycles.get(year);
};

/* ---------- pieces ---------- */

const segmented = (options, current, onPick) => h("div", { class: "dd-seg" }, options.map(([key, label, disabled, title]) =>
    h("button", { class: "dd-seg-item" + (key === current ? " dd-seg-on" : ""), disabled: disabled ? true : null, title: title || null, onclick: () => { env.playClick(); onPick(key); } }, label)));

/* A bar growing left (Republican) or right (Democratic) from a centre line. */
const shiftBar = (value, scale) => {
    if(value === null || value === undefined) return h("div", { class: "dd-shiftbar" });
    const width = Math.min(50, Math.abs(value) / scale * 50);
    return h("div", { class: "dd-shiftbar" },
        h("div", { class: "dd-shiftbar-mid" }),
        h("div", { class: "dd-shiftbar-fill " + (value > 0 ? "dd-side-d" : "dd-side-r"), style: value > 0 ? { left: "50%", width: width + "%" } : { right: "50%", width: width + "%" } }));
};

/* A bar growing right (ahead of a replacement) or left (behind one), in the candidate's own colour. */
const warBar = (value, scale, side) => {
    const width = Math.min(50, Math.abs(value) / scale * 50);
    return h("div", { class: "dd-shiftbar" },
        h("div", { class: "dd-shiftbar-mid" }),
        h("div", { class: "dd-shiftbar-fill " + sideClass(side) + (value < 0 ? " dd-shiftbar-under" : ""), style: value >= 0 ? { left: "50%", width: width + "%" } : { right: "50%", width: width + "%" } }));
};

const card = (title, value, note, className) => h("div", { class: "dd-card" },
    h("div", { class: "dd-card-title" }, title),
    h("div", { class: "dd-card-value " + (className || "") }, value),
    note ? h("div", { class: "dd-card-note" }, note) : null);

/* How many seats changed hands (states, for the presidency), and to whom; "of N" where none did – N being
   the races in which anything says who held the seat. */
const flippedCard = (summary, states) => {
    const flips = summary.flips;
    const total = flips.D + flips.R + flips.O;
    const note = total ? [flips.D + " D", flips.R + " R", flips.O ? flips.O + " I" : null].filter(Boolean).join(" · ")
        : summary.seatsKnown ? "of " + fmt.int(summary.seatsKnown) + (states ? " states" : " races") : "nothing earlier on record";
    return card(states ? "States flipped" : "Seats flipped", summary.seatsKnown ? String(total) : "—", note);
};

const officeTag = office => h("span", { class: "dd-tag" }, OFFICE_LABELS[office] || office);
/* Is a race's office said beside its name? Where the list mixes offices: all of them, or a state's several. */
const tagged = () => view.state.office === "all" || view.state.office === STATE_OFFICE;
/* Is a race of the kind the filter is set to? */
const ofKind = (office, kind) => kind === "all" || (kind === STATE_OFFICE ? familyOf(office) === STATE_OFFICE : office === kind);

const pending = record => record.runoff === "pending";
const winnerLine = record => [
    h("span", { class: "dd-dot " + (pending(record) ? "dd-side-o" : sideClass(record.winnerSide)) }),
    record.winner.name + " (" + record.winner.party + ")",
    record.winMargin >= 1 ? " unopposed" : (pending(record) ? " leads by " : " by ") + leadPoints(record.winMargin)
];

/* ---------- chart: one margin against another ---------- */

const scatter = (points, labels) => {
    /* Room for the scales on the left and underneath; next to none above and on the right. */
    const pad = 46, padTop = 8, padRight = 18, span = 340;
    const width = pad + span + padRight, height = padTop + span + pad;
    const extent = Math.min(0.7, Math.max(0.2, points.reduce((most, point) => Math.max(most, Math.abs(point.x), Math.abs(point.y)), 0) * 1.08));
    const sx = value => pad + (Math.max(-extent, Math.min(extent, value)) + extent) / (2 * extent) * span;
    const sy = value => padTop + (extent - Math.max(-extent, Math.min(extent, value))) / (2 * extent) * span;
    const node = svg("svg", { viewBox: "0 0 " + width + " " + height, class: "dd-scatter", role: "img", "aria-label": labels.x + " (across) against " + labels.y + " (up)" });
    /* Quadrants where the two margins disagree about who is ahead. */
    node.appendChild(svg("rect", { x: pad, y: padTop, width: span / 2, height: span / 2, class: "dd-quad dd-quad-d" }));
    node.appendChild(svg("rect", { x: pad + span / 2, y: padTop + span / 2, width: span / 2, height: span / 2, class: "dd-quad dd-quad-r" }));
    node.appendChild(svg("rect", { x: pad, y: padTop, width: span, height: span, class: "dd-plot" }));
    const step = extent > 0.45 ? 0.2 : 0.1;
    for(let tick = -Math.floor(extent / step) * step; tick <= extent + 1e-9; tick += step) {
        const text = Math.abs(tick) < 1e-9 ? "Even" : (tick > 0 ? "D+" : "R+") + Math.round(Math.abs(tick) * 100);
        node.appendChild(svg("line", { x1: sx(tick), y1: padTop, x2: sx(tick), y2: padTop + span, class: Math.abs(tick) < 1e-9 ? "dd-axis" : "dd-grid" }));
        node.appendChild(svg("line", { x1: pad, y1: sy(tick), x2: pad + span, y2: sy(tick), class: Math.abs(tick) < 1e-9 ? "dd-axis" : "dd-grid" }));
        node.appendChild(svg("text", { x: sx(tick), y: padTop + span + 14, class: "dd-tick", "text-anchor": "middle" }, text));
        node.appendChild(svg("text", { x: pad - 6, y: sy(tick) + 3, class: "dd-tick", "text-anchor": "end" }, text));
    }
    node.appendChild(svg("line", { x1: sx(-extent), y1: sy(-extent), x2: sx(extent), y2: sy(extent), class: "dd-diagonal" }));
    node.appendChild(svg("text", { x: pad + span / 2, y: height - 6, class: "dd-axis-label", "text-anchor": "middle" }, labels.x));
    node.appendChild(svg("text", { x: 12, y: padTop + span / 2, class: "dd-axis-label", "text-anchor": "middle", transform: "rotate(-90 12 " + (padTop + span / 2) + ")" }, labels.y));
    node.appendChild(svg("text", { x: pad + 6, y: padTop + 13, class: "dd-quad-label dd-text-d" }, labels.quadD || "Flipped to Democrats"));
    node.appendChild(svg("text", { x: pad + span - 6, y: padTop + span - 7, class: "dd-quad-label dd-text-r", "text-anchor": "end" }, labels.quadR || "Flipped to Republicans"));
    const most = points.reduce((best, point) => Math.max(best, point.weight || 0), 1);
    points.slice().sort((a, b) => (b.weight || 0) - (a.weight || 0)).forEach(point => {
        const radius = 2.4 + 5 * Math.sqrt((point.weight || 0) / most);
        const dot = svg("circle", { cx: sx(point.x), cy: sy(point.y), r: radius.toFixed(1), class: "dd-point " + sideClass(point.side) + (point.flip ? " dd-point-flip" : "") },
            svg("title", {}, point.title));
        dot.addEventListener("mouseenter", () => highlight(point.id, false));
        dot.addEventListener("mouseleave", () => highlight(null, false));
        dot.dataset.id = point.id;
        node.appendChild(dot);
    });
    return node;
};

function highlight(id, fromList) {
    if(!view.root) return;
    view.root.querySelectorAll(".dd-point-on").forEach(node => node.classList.remove("dd-point-on"));
    view.root.querySelectorAll(".dd-row-on").forEach(node => node.classList.remove("dd-row-on"));
    if(id === null) return;
    const point = view.root.querySelector(".dd-point[data-id=\"" + id + "\"]");
    if(point) { point.classList.add("dd-point-on"); point.parentNode.appendChild(point); }
    const rows = view.root.querySelectorAll("[data-row=\"" + id + "\"]");
    rows.forEach((row, index) => { row.classList.add("dd-row-on"); if(!fromList && index === 0) row.scrollIntoView({ block: "nearest" }); });
}

/* ---------- views ---------- */

const rowId = row => row.record.office + "-" + row.record.stateId + "-" + (row.record.district === null ? "s" : row.record.district) + "-" + (row.record.klass || 0) + "-" + row.record.year;

const moreButton = (total, noun) => (total > LIST_LIMIT
    ? h("button", { class: "dd-link dd-more", onclick: () => { view.state.all = !view.state.all; if(view.draw) view.draw(); } }, view.state.all ? "Show the top " + LIST_LIMIT : "Show all " + fmt.int(total) + " " + noun)
    : null);
/* A list as it is searched: every entry keeps the place it has among all of them. */
const ranked = (sorted, keep) => sorted.map((item, at) => ({ item, rank: at + 1 })).filter(entry => !keep || keep(entry.item));
const noMatch = () => h("div", { class: "dd-empty" }, h("p", null, "No match."));
const narrowed = (kept, total, noun) => (kept < total ? h("p", { class: "dd-note" }, fmt.int(kept) + " of " + fmt.int(total) + " " + noun) : null);

const renderRaceShifts = (rows, baseline, keep) => {
    /* A district whose lines were redrawn is not the same seat any more, so it sits out the seat comparison. */
    const comparable = row => shifts.shiftOf(row, baseline) !== null && !(baseline === "seat" && row.redrawn);
    const measured = rows.filter(comparable).sort((a, b) => Math.abs(shifts.shiftOf(b, baseline)) - Math.abs(shifts.shiftOf(a, baseline)));
    const redrawn = baseline === "seat" ? rows.filter(row => row.redrawn).length : 0;
    if(!measured.length) {
        return h("div", { class: "dd-empty" }, h("p", null, redrawn ? "No comparable race: the districts were redrawn." : "No comparable race."));
    }
    const scale = Math.max(0.05, Math.abs(shifts.shiftOf(measured[0], baseline)));
    const kept = ranked(measured, keep);
    if(!kept.length) return noMatch();
    const shown = view.state.all ? kept : kept.slice(0, LIST_LIMIT);
    return h("div", null,
        h("table", { class: "dd-table dd-table-big" },
            h("thead", null, h("tr", null, h("th", { class: "dd-num" }, "#"), h("th", null, "Race"), h("th", null, "Winner"), h("th", { class: "dd-num" }, "Now"), h("th", { class: "dd-num" }, "Then"), h("th", { class: "dd-shiftcol" }, h("span", { class: "dd-shifthead" }, h("span", null, "To Republicans"), h("span", null, "To Democrats"))), h("th", { class: "dd-num" }, "Shift"))),
            h("tbody", null, shown.map(({ item: row, rank }) => {
                const base = shifts.baseOf(row, baseline);
                const value = shifts.shiftOf(row, baseline);
                const id = rowId(row);
                return h("tr", { dataset: { row: id }, onmouseenter: () => highlight(id, true), onmouseleave: () => highlight(null, true) },
                    h("td", { class: "dd-num dd-dim" }, String(rank)),
                    h("td", null, h("strong", null, row.label), tagged() ? officeTag(row.office) : null,
                        row.flip ? h("span", { class: "dd-badge dd-badge-flip " + sideClass(row.record.winnerSide) }, "flip") : null),
                    h("td", null, winnerLine(row.record)),
                    h("td", { class: "dd-num " + marginClass(row.record.margin) }, marginText(row.record.margin)),
                    h("td", { class: "dd-num " + marginClass(base.margin), title: baseYear(base) + (base.estimated ? " (estimate)" : "") }, marginText(base.margin), h("span", { class: "dd-dim" }, (base.baseline ? " pre-’" + String(base.year + 1).slice(-2) : " ’" + String(base.year).slice(-2)) + (base.estimated ? "*" : ""))),
                    h("td", { class: "dd-shiftcol" }, shiftBar(value, scale)),
                    h("td", { class: "dd-num " + marginClass(value) }, h("strong", null, shiftText(value))));
            }))),
        moreButton(kept.length, "races"), narrowed(kept.length, measured.length, "races"),
        redrawn || measured.some(row => (shifts.baseOf(row, baseline) || {}).estimated) ? h("p", { class: "dd-note" }, [redrawn ? redrawn + " redrawn districts left out" : null, measured.some(row => (shifts.baseOf(row, baseline) || {}).estimated) ? "* estimate" : null].filter(Boolean).join(" · ")) : null);
};

const renderUpsets = (rows, keep) => {
    const upsets = rows.filter(row => row.upset).sort((a, b) => b.upset.score - a.upset.score);
    if(!upsets.length) return h("div", { class: "dd-empty" }, h("p", null, "No upsets."));
    const kept = ranked(upsets, keep);
    if(!kept.length) return noMatch();
    const shown = view.state.all ? kept : kept.slice(0, LIST_LIMIT);
    return h("div", { class: "dd-upsets" },
        shown.map(({ item: row, rank }) => {
            const id = rowId(row);
            const upset = row.upset;
            const expected = upset.expected === null || upset.expected === undefined ? null
                : (upset.expected < 0 ? "expected to lose by " : "expected to win by ") + Math.abs(upset.expected * 100).toFixed(1);
            return h("div", { class: "dd-upset " + sideClass(row.record.winnerSide), dataset: { row: id }, onmouseenter: () => highlight(id, true), onmouseleave: () => highlight(null, true) },
                h("div", { class: "dd-upset-rank" }, String(rank)),
                h("div", { class: "dd-upset-main" },
                    h("div", { class: "dd-upset-title" }, h("strong", null, row.label), officeTag(row.office),
                        row.flip ? h("span", { class: "dd-badge dd-badge-flip " + sideClass(row.record.winnerSide) }, "flip") : null,
                        h("span", { class: "dd-badge dd-badge-tier" }, String(upset.tier).toLowerCase())),
                    h("div", { class: "dd-upset-winner" }, winnerLine(row.record), expected ? h("span", { class: "dd-dim" }, " · " + expected) : null),
                    h("ul", { class: "dd-upset-why" }, upset.reasons.map(reason => h("li", null, reason.text)))),
                h("div", { class: "dd-upset-score" },
                    h("strong", null, chanceText(upset.chance)), h("span", null, "chance"), h("span", { class: "dd-upset-basis" }, BASIS_LABELS[upset.basis] || "")));
        }),
        moreButton(kept.length, "upsets"), narrowed(kept.length, upsets.length, "upsets"));
};

const renderCountyShifts = (countyRows, baseline, keep) => {
    const measured = countyRows.filter(row => row.shift !== null).sort((a, b) => Math.abs(b.shift) - Math.abs(a.shift));
    if(!measured.length) {
        return h("div", { class: "dd-empty" }, h("p", null, "No county results to compare yet."));
    }
    const scale = Math.max(0.05, Math.abs(measured[0].shift));
    const kept = ranked(measured, keep);
    if(!kept.length) return noMatch();
    const shown = view.state.all ? kept : kept.slice(0, LIST_LIMIT);
    return h("div", null,
        h("table", { class: "dd-table dd-table-big" },
            h("thead", null, h("tr", null, h("th", { class: "dd-num" }, "#"), h("th", null, "County"), h("th", { class: "dd-num" }, "Votes"), h("th", { class: "dd-num" }, "Now"), h("th", { class: "dd-num" }, "Then"), h("th", { class: "dd-shiftcol" }, h("span", { class: "dd-shifthead" }, h("span", null, "To Republicans"), h("span", null, "To Democrats"))), h("th", { class: "dd-num" }, "Shift"), h("th", { class: "dd-num" }, "Turnout"))),
            h("tbody", null, shown.map(({ item: row, rank }) => {
                const id = "c-" + row.stateId + "-" + row.county.replace(/[^A-Za-z0-9]/g, "");
                return h("tr", { dataset: { row: id }, onmouseenter: () => highlight(id, true), onmouseleave: () => highlight(null, true) },
                    h("td", { class: "dd-num dd-dim" }, String(rank)),
                    h("td", null, h("strong", null, row.county.replace(/ (County|Parish)$/i, "")), h("span", { class: "dd-dim" }, ", " + row.stateId), row.flip ? h("span", { class: "dd-badge dd-badge-flip " + (row.margin > 0 ? "dd-side-d" : "dd-side-r") }, baseline === "pres" ? "split" : "flip") : null),
                    h("td", { class: "dd-num dd-dim" }, fmt.compact(row.total)),
                    h("td", { class: "dd-num " + marginClass(row.margin) }, marginText(row.margin)),
                    h("td", { class: "dd-num " + marginClass(row.base.margin) }, marginText(row.base.margin), h("span", { class: "dd-dim" }, " ’" + String(row.base.year).slice(-2))),
                    h("td", { class: "dd-shiftcol" }, shiftBar(row.shift, scale)),
                    h("td", { class: "dd-num " + marginClass(row.shift) }, h("strong", null, shiftText(row.shift))),
                    h("td", { class: "dd-num dd-dim" }, row.turnout === null ? "" : (Math.round(row.turnout * 100) === 0 ? "" : row.turnout > 0 ? "+" : "−") + Math.abs(row.turnout * 100).toFixed(0) + "%"));
            }))),
        moreButton(kept.length, "counties"), narrowed(kept.length, measured.length, "counties"));
};

/* "FL-11", "Florida U.S. Senate", "FL State House 12" … for a candidate's race where no office stands beside
   it, with the year when several are in view. (A bare "Florida Senate" would read as the state's own.) */
const raceName = (entry, withYear) => (withYear ? entry.record.year + " " : "")
    + (entry.record.office === "stateHouse" || entry.record.office === "stateSenate" ? String(entry.row.label).replace(/ (House|Senate) /, " State $1 ") : entry.row.label)
    + (entry.record.office === "usSenate" ? " U.S. Senate" : entry.record.office === "governor" ? " Governor"
        : familyOf(entry.record.office) === STATE_OFFICE && OFFICE_LABELS[entry.record.office] ? " " + OFFICE_LABELS[entry.record.office] : "");

const youBadge = entry => (view.playerKey !== null && entry.key === view.playerKey ? h("span", { class: "dd-badge dd-badge-you" }, "you") : null);

/* The terms the tables are built on. */
const WAR_IN_SHORT = "WAR: points ahead of a generic candidate of the same party.";
const STRENGTH_IN_SHORT = "Strength: the WAR to expect of them next time.";
/* What the careers are ranked by. */
const CAREER_SORTS = { strength: { label: "Strength", head: "Ahead, expected", of: career => career.strength },
    total: { label: "Career total", head: "Ahead, in total", of: career => career.total },
    average: { label: "Average per race", head: "Ahead, per race", of: career => career.average } };
const careerSort = () => CAREER_SORTS[view.state.careerSort] || CAREER_SORTS.strength;

const renderWarRaces = (entries, keep) => {
    if(!entries.length) {
        return h("div", { class: "dd-empty" }, h("p", null, view.state.office === "president" ? "No WAR for presidential races." : "No rated candidates."));
    }
    const best = view.state.warSort !== "worst";
    const sorted = entries.slice().sort((a, b) => (best ? b.war - a.war : a.war - b.war));
    const scale = Math.max(0.03, entries.reduce((most, entry) => Math.max(most, Math.abs(entry.war)), 0));
    const kept = ranked(sorted, keep);
    if(!kept.length) return noMatch();
    const shown = view.state.all ? kept : kept.slice(0, LIST_LIMIT);
    return h("div", null,
        h("table", { class: "dd-table dd-table-big" },
            h("thead", null, h("tr", null, h("th", { class: "dd-num" }, "#"), h("th", null, "Candidate"), h("th", null, "Race"), h("th", { class: "dd-num" }, "Result"),
                h("th", { class: "dd-num" }, "Replacement"),
                h("th", { class: "dd-shiftcol" }, h("span", { class: "dd-shifthead" }, h("span", null, "Behind"), h("span", null, "Ahead"))), h("th", { class: "dd-num" }, "WAR"))),
            h("tbody", null, shown.map(({ item: entry, rank }) => {
                const id = rowId(entry.row);
                return h("tr", { class: view.playerKey !== null && entry.key === view.playerKey ? "dd-row-you" : "", dataset: { row: id }, onmouseenter: () => highlight(id, true), onmouseleave: () => highlight(null, true) },
                    h("td", { class: "dd-num dd-dim" }, String(rank)),
                    h("td", null, h("span", { class: "dd-nowrap" }, h("span", { class: "dd-dot " + sideClass(entry.side) }), h("strong", null, entry.cand.name), " (" + entry.cand.party + ")"),
                        entry.cand.incumbent ? h("span", { class: "dd-dim", title: "Incumbent" }, " *") : null, youBadge(entry),
                        entry.above ? h("span", { class: "dd-badge dd-badge-above " + sideClass(entry.side) }, "decided the seat") : null,
                        entry.below ? h("span", { class: "dd-badge" }, "cost the seat") : null),
                    h("td", null, h("span", { class: "dd-nowrap" }, entry.row.label), tagged() ? officeTag(entry.record.office) : null),
                    h("td", { class: "dd-num" }, (entry.won ? "Won by " : "Lost by ") + leadPoints(entry.result)),
                    h("td", { class: "dd-num dd-dim" }, (entry.expected >= 0 ? "wins by " : "loses by ") + Math.abs(entry.expected * 100).toFixed(1)),
                    h("td", { class: "dd-shiftcol" }, warBar(entry.war, scale, entry.side)),
                    h("td", { class: "dd-num" }, h("strong", { class: war.isUp(entry.war) ? "dd-war-up" : "dd-war-down" }, war.warText(entry.war))));
            }))),
        moreButton(kept.length, "candidates"), narrowed(kept.length, sorted.length, "candidates"));
};

const renderWarCareers = (list, keep) => {
    if(!list.length) return h("div", { class: "dd-empty" }, h("p", null, view.state.careerSort === "average" ? "No candidate has two rated races." : "No careers yet."));
    const sort = careerSort();
    const scale = Math.max(0.03, list.reduce((most, career) => Math.max(most, Math.abs(sort.of(career))), 0));
    const kept = ranked(list, keep);
    if(!kept.length) return noMatch();
    const shown = view.state.all ? kept : kept.slice(0, LIST_LIMIT);
    return h("div", null,
        h("table", { class: "dd-table dd-table-big" },
            h("thead", null, h("tr", null, h("th", { class: "dd-num" }, "#"), h("th", null, "Candidate"), h("th", { class: "dd-num" }, "Races"), h("th", null, "Years"),
                h("th", { class: "dd-shiftcol" }, h("span", { class: "dd-shifthead" }, h("span", null, "Behind"), h("span", null, sort.head))),
                h("th", { class: "dd-num", title: STRENGTH_IN_SHORT }, "Strength"), h("th", { class: "dd-num" }, "Total"), h("th", { class: "dd-num" }, "Average"),
                h("th", { class: "dd-num" }, "Seats decided"), h("th", null, "Best race"))),
            h("tbody", null, shown.map(({ item: career, rank }) => h("tr", { class: view.playerKey !== null && career.key === view.playerKey ? "dd-row-you" : "",
                title: career.entries.map(entry => raceName(entry, true) + ": " + war.warText(entry.war) + (entry.won ? " (won)" : " (lost)")).join("\n") },
                h("td", { class: "dd-num dd-dim" }, String(rank)),
                h("td", { class: "dd-nowrap" }, h("span", { class: "dd-dot " + sideClass(career.side) }), h("strong", null, career.name), " (" + career.party + ")", view.playerKey !== null && career.key === view.playerKey ? h("span", { class: "dd-badge dd-badge-you" }, "you") : null),
                h("td", { class: "dd-num dd-nowrap" }, career.races + " ", h("span", { class: "dd-dim" }, "(" + career.wins + "–" + (career.races - career.wins) + ")")),
                h("td", { class: "dd-dim dd-nowrap" }, career.firstYear === career.lastYear ? String(career.firstYear) : career.firstYear + "–" + String(career.lastYear).slice(-2)),
                h("td", { class: "dd-shiftcol" }, warBar(sort.of(career), scale, career.side)),
                h("td", { class: "dd-num" }, career.strength === null ? h("span", { class: "dd-dim" }, "–") : h("strong", { class: war.isUp(career.strength) ? "dd-war-up" : "dd-war-down" }, war.warText(career.strength))),
                h("td", { class: "dd-num" }, war.warText(career.total)),
                h("td", { class: "dd-num" }, war.warText(career.average)),
                h("td", { class: "dd-num" }, career.above ? String(career.above) : h("span", { class: "dd-dim" }, "–")),
                h("td", { class: "dd-dim dd-wrap" }, raceName(career.best, true) + " " + war.warText(career.best.war))))),
            ),
        moreButton(kept.length, "candidates"), narrowed(kept.length, list.length, "candidates"));
};

/* ---------- frame ---------- */

const availableYears = () => Array.from(new Set(view.data.records.filter(record => !record.baseline).map(record => record.year)))
    .filter(year => year !== view.hiddenYear).sort((a, b) => b - a);

function render() {
    if(!view.root) return;
    const state = view.state;
    const refocus = view.finder.hold();
    const years = availableYears();
    const body = view.root.querySelector(".dd-modal-body");
    const controls = view.root.querySelector(".dd-modal-controls");
    clear(body);
    clear(controls);
    if(!years.length) {
        body.appendChild(h("div", { class: "dd-empty" }, h("p", null, "No general elections yet.")));
        return;
    }
    if(!years.includes(state.year)) state.year = years[0];
    const careersView = state.mode === "war" && state.warScope === "careers";

    const all = cycleRows(state.year, careersView);
    const everyRow = careersView ? years.reduce((list, year) => list.concat(cycleRows(year, true)), []) : all;
    const officesHere = OFFICES.concat([STATE_OFFICE]).filter(office => everyRow.some(row => ofKind(row.office, office)) && !(state.mode === "war" && office === "president"));
    if(state.office !== "all" && !officesHere.includes(state.office)) state.office = "all";
    const rows = all.filter(row => ofKind(row.office, state.office));
    const presidentialYear = all.some(row => row.office === "president");
    const hasSame = presidentialYear && state.office !== "president" && rows.some(row => row.same);
    if(state.baseline === "same" && !hasSame) state.baseline = "seat";
    if(state.office === "president" && state.baseline !== "seat") state.baseline = "seat";
    const countyCapable = COUNTY_OFFICES.includes(state.office) && state.mode === "shifts";
    if(!countyCapable) state.geo = "races";
    if(state.geo === "counties" && state.baseline === "same") state.baseline = "seat";

    /* County results only exist from the first election played with the mod, so a yardstick may have nothing
       behind it yet. Offer the ones that do, and say so when the player's choice had to change. */
    let countyRows = null;
    let countyNote = null;
    const countyHas = { seat: true, pres: true };
    if(state.geo === "counties") {
        const stored = ledger.countyRows(view.store, state.office, state.year);
        const minimum = state.small ? 0 : 1000;
        const measure = baseline => shifts.countyShifts(stored, baseline, minimum);
        const usable = baseline => shifts.countyShifts(stored, baseline, 0).some(row => row.shift !== null);
        countyHas.seat = usable("seat");
        countyHas.pres = state.office !== "president" && usable("pres");
        if(!countyHas[state.baseline]) {
            const other = state.baseline === "seat" ? "pres" : "seat";
            if(countyHas[other]) {
                countyNote = state.baseline === "seat" ? "Compared with the last presidential vote." : "Compared with the seats' last election.";
                state.baseline = other;
            }
        }
        countyRows = measure(state.baseline);
    }

    const pick = (key, value) => { state[key] = value; state.all = false; render(); };
    controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "Election"),
        h("select", { class: "dd-select", disabled: careersView ? true : null, onchange: event => pick("year", Number(event.target.value)) },
            years.map(year => h("option", { value: String(year), selected: year === state.year ? true : null }, String(year))))));
    controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "Office"),
        segmented([["all", "All"]].concat(officesHere.map(office => [office, OFFICE_LABELS[office]])), state.office, value => pick("office", value))));
    controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "Show"),
        segmented([["shifts", "Biggest shifts"], ["upsets", "Biggest upsets"], ["war", "Candidate WAR"]], state.mode, value => pick("mode", value))));
    if(countyCapable) controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "By"),
        segmented([["races", "State"], ["counties", "County"]], state.geo, value => pick("geo", value))));
    if(state.mode === "shifts") {
        const options = [["seat", state.office === "president" ? "Last presidential election" : BASELINE_LABELS.seat, !countyHas.seat && countyHas.pres]];
        if(state.office !== "president") options.push(["pres", BASELINE_LABELS.pres, !countyHas.pres && countyHas.seat]);
        if(hasSame && state.geo === "races") options.push(["same", BASELINE_LABELS.same]);
        controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "Compared with"), segmented(options, state.baseline, value => pick("baseline", value))));
    }
    if(state.mode === "war") {
        controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "For"),
            segmented([["year", "This election"], ["careers", "Careers"]], state.warScope, value => pick("warScope", value))));
        controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "Rank by"), careersView
            ? segmented(Object.keys(CAREER_SORTS).map(key => [key, CAREER_SORTS[key].label]), CAREER_SORTS[state.careerSort] ? state.careerSort : "strength", value => pick("careerSort", value))
            : segmented([["best", "Best"], ["worst", "Worst"]], state.warSort, value => pick("warSort", value))));
    }
    /* Narrowing the list: words, a state (of those on it), a party. */
    const stateName = id => view.data.stateNames.get(id) || id;
    const finder = view.finder;
    /* (the states that have something on the list that is shown) */
    const statesOn = new Set();
    const items = new Map();
    const keeper = make => item => { if(!items.has(item)) items.set(item, make(item)); return finder.test(items.get(item)); };
    const keepRow = keeper(row => ({ text: [row.label, stateName(row.record.stateId), OFFICE_LABELS[row.office] || ""].concat(row.record.cands.map(cand => cand.name)), stateId: row.record.stateId, side: row.record.winnerSide }));
    const keepEntry = keeper(entry => ({ text: [entry.cand.name, entry.row.label, stateName(entry.record.stateId), OFFICE_LABELS[entry.record.office] || ""], stateId: entry.record.stateId, side: entry.side }));
    const keepCareer = keeper(career => ({ text: [career.name].concat(career.entries.map(entry => entry.row.label + " " + stateName(entry.record.stateId))), states: Array.from(new Set(career.entries.map(entry => entry.record.stateId))), side: career.side }));
    const keepCounty = keeper(row => ({ text: [row.county, stateName(row.stateId)], stateId: row.stateId, side: row.margin > 0 ? "D" : row.margin < 0 ? "R" : "O" }));

    if(view.hiddenYear !== null) body.appendChild(h("div", { class: "dd-banner" }, view.hiddenYear + " appears after election night"));

    /* What is under the cards: the list and its chart, made again whenever the list is narrowed. */
    let content;
    if(state.mode === "war") {
        const selected = (careersView ? everyRow : all).filter(row => ofKind(row.office, state.office));
        const entries = war.raceWar(selected);
        const summary = war.summarise(entries);
        const mine = view.playerKey === null ? [] : entries.filter(entry => entry.key === view.playerKey);
        const moodOffices = state.office !== "all" ? [state.office] : ["usHouse", "usSenate", "governor", "stateHouse", "stateSenate", STATE_OFFICE].filter(office => officesHere.includes(office));
        const moodOffice = view.model && !careersView ? moodOffices.find(office => view.model.mood(office, state.year) !== null) || null : null;
        const mood = moodOffice ? view.model.mood(moodOffice, state.year) : null;
        if(careersView) {
            const everyCareer = war.careers(entries, key => (view.model ? view.model.strength(key) : null));
            const sort = careerSort();
            const byAverage = sort === CAREER_SORTS.average;
            /* (an average of one race is that race; a strength is of everything a candidate has run in) */
            const careers = (byAverage ? everyCareer.filter(career => career.races >= 2) : sort === CAREER_SORTS.strength ? everyCareer.filter(career => career.strength !== null) : everyCareer)
                .slice().sort((a, b) => sort.of(b) - sort.of(a) || b.total - a.total);
            const longest = careers.slice().sort((a, b) => b.races - a.races || b.total - a.total)[0] || null;
            const since = entries.reduce((first, entry) => Math.min(first, entry.record.year), Infinity);
            const myCareer = view.playerKey === null ? null : everyCareer.find(career => career.key === view.playerKey) || null;
            body.appendChild(h("div", { class: "dd-cards" },
                card(sort === CAREER_SORTS.strength ? "Strongest candidate" : "Best career", careers.length ? careers[0].name : "—", careers.length ? war.warText(sort.of(careers[0])) + (byAverage ? " a race" : sort === CAREER_SORTS.strength ? " expected" : " in total") + " · " + careers[0].races + (careers[0].races === 1 ? " race" : " races") : ""),
                card("Candidates rated", fmt.int(byAverage ? careers.length : new Set(entries.map(entry => entry.key)).size),
                    byAverage ? "with two races or more" : fmt.int(summary.races) + (summary.races === 1 ? " race" : " races") + (Number.isFinite(since) ? " since " + since : "")),
                card("Seats decided", String(summary.above.D + summary.above.R), summary.above.D + " D · " + summary.above.R + " R"),
                myCareer ? card("Your career", war.warText(myCareer.total), myCareer.races + (myCareer.races === 1 ? " race" : " races") + ", " + war.warText(myCareer.average) + " a race" + (myCareer.strength === null ? "" : " · strength " + war.warText(myCareer.strength)), war.isUp(myCareer.total) ? "dd-war-up" : "dd-war-down")
                    : card("Longest record", longest ? longest.name : "—", longest ? longest.races + (longest.races === 1 ? " race, " : " races, ") + war.warText(longest.total) + " in total" : "")));
            careers.forEach(career => career.entries.forEach(entry => statesOn.add(entry.record.stateId)));
            content = () => ({ list: renderWarCareers(careers, keepCareer), points: [], chartTitle: "WAR" });
        } else {
            body.appendChild(h("div", { class: "dd-cards" },
                card("Best candidate", summary.best ? summary.best.cand.name : "—", summary.best ? war.warText(summary.best.war) + " · " + raceName(summary.best, false) : ""),
                card("Seats decided", String(summary.above.D + summary.above.R), summary.above.D + summary.above.R ? summary.above.D + " D · " + summary.above.R + " R" : null),
                card("Candidate effect", summary.spread === null ? "—" : "±" + (summary.spread * 100).toFixed(1), "typical, in points"),
                mine.length ? card("Your WAR", war.warText(mine[0].war), raceName(mine[0], false) + " · " + (mine[0].won ? "won" : "lost") + " by " + leadPoints(mine[0].result), war.isUp(mine[0].war) ? "dd-war-up" : "dd-war-down")
                    : card("The year", mood === null ? "—" : marginText(mood), mood === null ? "" : (OFFICE_LABELS[moodOffice] || "") + " races", marginClass(mood))));
            entries.forEach(entry => statesOn.add(entry.record.stateId));
            content = () => {
                /* One dot per race: what replacements would have produced against what the candidates did. */
                const seen = new Set(), points = [];
                entries.filter(keepEntry).forEach(entry => {
                    if(seen.has(entry.record)) return;
                    seen.add(entry.record);
                    const generic = entry.row.expect.generic.margin;
                    const above = Math.sign(generic) !== Math.sign(entry.record.margin);
                    points.push({ id: rowId(entry.row), x: generic, y: entry.record.margin, weight: entry.record.total, side: entry.record.winnerSide, flip: above,
                        title: entry.row.label + " – " + OFFICE_LABELS[entry.record.office] + "\nReplacements: " + marginText(generic) + "\nResult: " + marginText(entry.record.margin) + "\n" + entry.record.dem.name + " (" + entry.record.dem.party + ") " + war.warText(entry.record.margin - generic) + ", " + entry.record.rep.name + " (" + entry.record.rep.party + ") " + war.warText(generic - entry.record.margin) });
                });
                return { list: renderWarRaces(entries, keepEntry), points, axis: { x: "Replacement", y: "Result in " + state.year, quadD: "Democrat decided", quadR: "Republican decided" }, chartTitle: "Replacement vs. result", chartNote: WAR_IN_SHORT };
            };
        }
    } else if(state.geo === "counties") {
        if(countyNote) body.appendChild(h("div", { class: "dd-banner" }, countyNote));
        const measured = countyRows.filter(row => row.shift !== null);
        const flips = measured.filter(row => row.flip);
        const typical = shifts.median(measured.map(row => row.shift));
        const swung = measured.slice().sort((a, b) => Math.abs(b.shift) - Math.abs(a.shift))[0] || null;
        body.appendChild(h("div", { class: "dd-cards" },
            card("Counties compared", fmt.int(measured.length), ledger.hasYear(view.store, state.office, state.year) ? "with at least " + (state.small ? "one vote" : "1,000 votes") : "no county data for this year"),
            card("Typical county", typical === null ? "—" : shiftText(typical), "median shift", marginClass(typical)),
            /* (Against the presidential vote a county that changed sides has split its ticket, not flipped.) */
            card(state.baseline === "pres" ? "Counties split" : "Counties flipped", String(flips.length), flips.length ? flips.filter(row => row.margin > 0).length + " D · " + flips.filter(row => row.margin < 0).length + " R" : ""),
            card("Biggest swing", swung ? swung.county.replace(/ (County|Parish)$/i, "") + ", " + swung.stateId : "—", swung ? shiftText(swung.shift) : "")));
        const axis = { x: (state.baseline === "pres" ? "Last presidential margin" : "Margin last time"), y: "Margin in " + state.year };
        if(state.baseline === "pres" && state.office !== "president") Object.assign(axis, SPLIT_CORNERS);
        measured.forEach(row => statesOn.add(row.stateId));
        content = () => ({
            list: h("div", null, renderCountyShifts(countyRows, state.baseline, keepCounty),
                h("label", { class: "dd-check" }, h("input", { type: "checkbox", checked: state.small ? true : null, onchange: event => pick("small", event.target.checked) }), " Include counties under 1,000 votes")),
            points: measured.filter(keepCounty).map(row => ({ id: "c-" + row.stateId + "-" + row.county.replace(/[^A-Za-z0-9]/g, ""), x: row.base.margin, y: row.margin, weight: row.total, side: row.margin > 0 ? "D" : "R", flip: row.flip,
                title: row.county + ", " + row.stateId + "\n" + row.base.year + ": " + marginText(row.base.margin) + "\n" + state.year + ": " + marginText(row.margin) + "\nShift: " + shiftText(row.shift) })),
            axis, chartTitle: "Then against now" });
    } else {
        /* (The yardstick is picked on the shifts tab: the upsets tab's cards go by the seats' last time.) */
        const yardstick = state.mode === "upsets" ? "seat" : state.baseline;
        const summary = shifts.summarise(rows, yardstick);
        const top = summary.topUpset;
        /* (on the upsets tab: the year as it turned out beside the year the polls had let expect – a wave
           nobody saw is where most upsets come from) */
        let yearCard = null;
        if(state.mode === "upsets" && view.model) {
            const kinds = state.office !== "all" ? [state.office] : ["usHouse", "usSenate", "governor", "president", "stateHouse", "stateSenate", STATE_OFFICE];
            for(let at = 0; at < kinds.length && !yearCard; at += 1) {
                let seen = null;
                try { seen = view.model.yearView(kinds[at], state.year); } catch(error) { seen = null; }
                if(seen) yearCard = card("The year", marginText(seen.actual), (Math.abs(seen.kind) >= 0.0005 ? "expected " + marginText(seen.expected) + (seen.polls ? ", polls " + marginText(seen.said) : "") : seen.polls ? "polls said " + marginText(seen.expected) : "no polls on file") + (state.office === "all" ? " · " + OFFICE_LABELS[kinds[at]] : ""), marginClass(seen.actual));
            }
        }
        body.appendChild(h("div", { class: "dd-cards" },
            flippedCard(summary, state.office === "president"),
            card("Overall shift", summary.average === null ? "—" : shiftText(summary.average), summary.average === null ? "" : (summary.measured < summary.races ? fmt.int(summary.measured) + " of " + fmt.int(summary.races) : fmt.int(summary.measured)) + " races, by votes", marginClass(summary.average)),
            yearCard || card("Biggest shift", summary.biggest ? summary.biggest.label : "—", summary.biggest ? shiftText(shifts.shiftOf(summary.biggest, yardstick)) + (tagged() ? " · " + OFFICE_LABELS[summary.biggest.office] : "") : ""),
            card("Biggest upset", top ? top.label : "—", top ? top.record.winner.name + " (" + top.record.winner.party + "), given " + chanceText(top.upset.chance) + (tagged() ? " · " + OFFICE_LABELS[top.office] : "") : "none")));
        if(state.mode === "upsets") {
            rows.forEach(row => { if(row.upset) statesOn.add(row.record.stateId); });
            /* What was expected against what happened. */
            content = () => ({ list: renderUpsets(rows, keepRow),
                points: rows.filter(row => row.record.margin !== null && row.expect && row.expect.outlook && keepRow(row)).map(row => ({
                    id: rowId(row), x: row.expect.outlook.margin, y: row.record.margin, weight: row.record.total, side: row.undecided ? "O" : row.record.winnerSide, flip: Boolean(row.upset),
                    title: row.label + " – " + OFFICE_LABELS[row.office] + "\nExpected: " + marginText(row.expect.outlook.margin) + " (" + (BASIS_LABELS[row.expect.outlook.source] || "") + ")\nResult: " + marginText(row.record.margin)
                        + (row.upset ? "\n" + row.upset.tier + ": the winner was given " + chanceText(row.upset.chance) : "") })),
                axis: { x: "Expected margin", y: "Result in " + state.year, quadD: "Democratic upsets", quadR: "Republican upsets" }, chartTitle: "Expected vs. result" });
        } else {
            const axis = { x: (state.baseline === "pres" ? "Last presidential margin here" : state.baseline === "same" ? "Presidential margin here in " + state.year : "Margin last time"), y: "Margin in " + state.year };
            /* (Against a presidential vote the corners hold split tickets, not seats that changed hands.) */
            if(state.baseline !== "seat") Object.assign(axis, SPLIT_CORNERS);
            rows.forEach(row => { if(shifts.shiftOf(row, state.baseline) !== null && !(state.baseline === "seat" && row.redrawn)) statesOn.add(row.record.stateId); });
            content = () => ({ list: renderRaceShifts(rows, state.baseline, keepRow),
                points: rows.filter(row => row.record.margin !== null && !(state.baseline === "seat" && row.redrawn) && shifts.baseOf(row, state.baseline) && shifts.baseOf(row, state.baseline).margin !== null && keepRow(row)).map(row => {
                    const base = shifts.baseOf(row, state.baseline);
                    return { id: rowId(row), x: base.margin, y: row.record.margin, weight: row.record.total, side: row.undecided ? "O" : row.record.winnerSide, flip: row.flip,
                        title: row.label + " – " + OFFICE_LABELS[row.office] + "\n" + baseYear(base) + ": " + marginText(base.margin) + (base.estimated ? " (est.)" : "") + "\n" + state.year + ": " + marginText(row.record.margin) + "\nShift: " + shiftText(row.record.margin - base.margin) };
                }),
                axis, chartTitle: "Then against now" });
        }
    }
    view.rows = rows;
    finder.controls({ states: Array.from(statesOn).filter(Boolean).map(id => [id, stateName(id)]).sort((a, b) => a[1].localeCompare(b[1])), party: true }).forEach(node => controls.appendChild(node));
    const listHolder = h("div", { class: "dd-split-list" }), chartHolder = h("div", { class: "dd-split-chart" });
    body.appendChild(h("div", { class: "dd-split" + (careersView ? " dd-split-text" : "") }, listHolder, chartHolder));
    view.draw = () => {
        const made = content();
        clear(listHolder).appendChild(made.list);
        clear(chartHolder).appendChild(h("div", { class: "dd-chart-title" }, made.chartTitle));
        if(careersView) { chartHolder.appendChild(h("p", { class: "dd-note dd-note-plain" }, WAR_IN_SHORT)); chartHolder.appendChild(h("p", { class: "dd-note dd-note-plain" }, STRENGTH_IN_SHORT)); }
        else {
            chartHolder.appendChild(made.points.length ? scatter(made.points, made.axis) : h("div", { class: "dd-empty" }, h("p", null, "Nothing to chart.")));
            if(made.chartNote) chartHolder.appendChild(h("p", { class: "dd-note" }, made.chartNote));
        }
    };
    view.draw();
    refocus();
}

const close = () => {
    if(!view.root) return;
    document.removeEventListener("keydown", onKey, true);
    view.root.remove();
    view.root = null;
    view.data = null;
    view.model = null;
    view.cycles.clear();
    view.light.clear();
    view.look = null;
    view.draw = null;
};

function onKey(event) {
    if(event.key !== "Escape") return;
    /* (in the search field with words in it, Escape empties the field) */
    if(!(view.finder && view.finder.escape(event))) close();
    event.stopPropagation();
    event.preventDefault();
}

/* Open the explorer.
     options.hiddenYear – a year to leave out because its results are still being revealed (or null)
     options.year       – year to start on */
const open = options => {
    close();
    const settings = options || {};
    try {
        view.data = collectRecords(env);
        view.data.index = shifts.buildIndex(view.data.records);
    } catch(error) {
        console.error("[Decision Desk] could not read the election archives", error);
        return;
    }
    view.store = view.hooks.ledgerStore ? view.hooks.ledgerStore() : null;
    view.cycles.clear();
    view.light.clear();
    view.look = seats.lookups({ env, ledger, store: view.store, data: view.data });
    /* The game still lists the polls of its last campaign: make sure their final averages are on file. */
    try { if(view.store) ledger.adoptPolls(env, view.store, view.data.records); } catch(error) { /* polls are a refinement */ }
    try {
        view.model = buildModel(view.data, { lean: leanOf, presLean: presLeanOf, presLeanBefore: presLeanBeforeOf, poll: pollOf });
    } catch(error) {
        console.error("[Decision Desk] could not fit the expectation model; upsets fall back to past results and WAR is unavailable", error);
        view.model = null;
    }
    const playerId = typeof env.playerId === "function" ? env.playerId() : null;
    view.playerKey = playerId === null || playerId === undefined ? null : "id:" + playerId;
    /* Only a year that has results can be held back (on a primary night there is nothing to hide yet). */
    view.hiddenYear = Number.isFinite(settings.hiddenYear) && view.data.records.some(record => !record.baseline && record.year === settings.hiddenYear)
        ? settings.hiddenYear : null;
    view.state.all = false;
    view.finder = find.create({ onText: () => { view.state.all = false; if(view.draw) view.draw(); }, onPick: () => { view.state.all = false; render(); }, click: () => env.playClick() });
    /* Keep the player's place between visits, but lead with a new election the first time it can be shown. */
    const latest = availableYears()[0];
    if(Number.isFinite(settings.year)) view.state.year = settings.year;
    else if(latest !== undefined && latest !== view.latestSeen) view.state.year = latest;
    view.latestSeen = latest === undefined ? null : latest;
    view.root = h("div", { class: "dd-modal dd-root", onmousedown: event => { if(event.target === view.root) close(); } },
        h("div", { class: "dd-modal-window" },
            h("div", { class: "dd-modal-head" },
                h("div", null, h("div", { class: "dd-modal-title" }, "Shifts & Upsets")),
                h("button", { class: "dd-close", title: "Close (Esc)", "aria-label": "Close Shifts & Upsets", onclick: () => { env.playClick(); close(); } }, icon("cross"))),
            h("div", { class: "dd-modal-controls" }),
            h("div", { class: "dd-modal-body" })));
    document.body.appendChild(view.root);
    document.addEventListener("keydown", onKey, true);
    render();
};

module.exports = {
    /* hooks: { ledgerStore(), ratingOf(year, office, seat key) – the raters' last ratings of a race, or null } */
    install(hooks) { view.hooks = hooks || {}; },
    open, close,
    isOpen: () => Boolean(view.root)
};
