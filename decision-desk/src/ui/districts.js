/* Decision Desk – ui/districts.js
   The Congressional Districts page: a full-screen view of a state's districts as they are drawn.

     the map        every district, coloured by its party make-up or by how a race went inside it – the
                    presidential, Senate or governor's vote counted district by district, or the House races
                    themselves – or by how one race ran against another (the Senate candidate against the top
                    of the ticket, the House incumbent against the district's make-up);
     the districts  a table of the same, one line per district;
     one district   what it is made of (which counties, and how much of each), who represents it, and how
                    every race on the ballot went inside it, side by side;
     the lines      who drew them and when, what they were after and what they got, and – after a
                    redistricting – where the old lines ran, and the old map itself.

   A result belongs to the lines it was fought on. After a redistricting the state has two maps: the one in
   force, and the one it replaced. An election from before the redistricting is shown on the map it was held
   on – that is where its House races were, and the only place where "the Senate candidate ran ahead of the
   House candidate" means anything. A statewide vote can also be counted within today's lines (what the new
   districts would have done); House races cannot, and are left out of that view rather than pinned to
   districts that merely have the same number.

   County results come from the mod's ledger, so they build up from the first election played with the mod;
   House results come from the game's own archive. */

"use strict";

const env = require("../game/env.js");
const { collectRecords, sideOf } = require("../analysis/records.js");
const bydistrict = require("../analysis/bydistrict.js");
const { seatKind, seatKinds } = require("../engine/districts/model.js");
const { h, clear, fmt, icon } = require("./dom.js");
const mapkit = require("./mapkit.js");

const OFFICE_NAMES = { president: "President", usSenate: "Senate", governor: "Governor", usHouse: "House", makeup: "Party make-up" };
const KIND_NAMES = { safeD: "Safe D", leanD: "Lean D", competitive: "Competitive", leanR: "Lean R", safeR: "Safe R" };
const KIND_ORDER = ["safeD", "leanD", "competitive", "leanR", "safeR"];
/* What the "Lines" control can be set to: today's map, today's map with the lines that moved, the old map. */
const LINES = { today: "Today's map", moved: "With the old lines", old: "The old map" };

const view = { root: null, hooks: {}, atlas: null, store: null, records: [], hiddenYear: null, map: null, mapKey: null, focus: false, tables: new Map(),
    state: { stateId: null, show: "makeup", year: null, colour: "margin", versus: null, lines: null, district: null } };

const shortName = name => { const parts = String(name || "").trim().split(/\s+/); return parts.length ? parts[parts.length - 1] : ""; };
const marginText = value => (value === null || value === undefined ? "—" : fmt.margin(value, "D", "R"));
const marginClass = value => (value === null || value === undefined ? "" : value > 0 ? "dd-text-d" : value < 0 ? "dd-text-r" : "");
const countyName = name => String(name || "").replace(/ (County|Parish)$/i, "");
const segmented = (options, current, onPick) => h("div", { class: "dd-seg" }, options.map(([key, label, disabled, title]) =>
    h("button", { class: "dd-seg-item" + (key === current ? " dd-seg-on" : ""), disabled: disabled ? true : null, title: title || null, onclick: () => { env.playClick(); onPick(key); } }, label)));
const card = (title, value, note, className) => h("div", { class: "dd-card" },
    h("div", { class: "dd-card-title" }, title), h("div", { class: "dd-card-value " + (className || "") }, value), note ? h("div", { class: "dd-card-note" }, note) : null);
const kindColour = kind => ({ safeD: mapkit.marginColour("D", 0.3), leanD: mapkit.marginColour("D", 0.08), competitive: "hsl(0, 0%, 62%)", leanR: mapkit.marginColour("R", 0.08), safeR: mapkit.marginColour("R", 0.3) })[kind];
const mixBar = kinds => {
    const total = KIND_ORDER.reduce((sum, kind) => sum + (kinds[kind] || 0), 0) || 1;
    return h("div", { class: "dd-mixbar", title: KIND_ORDER.map(kind => KIND_NAMES[kind] + ": " + (kinds[kind] || 0)).join("\n") },
        KIND_ORDER.filter(kind => kinds[kind]).map(kind => h("span", { style: { width: (100 * kinds[kind] / total) + "%", background: kindColour(kind) } }, kinds[kind] / total > 0.08 ? String(kinds[kind]) : "")));
};
const mixText = kinds => (kinds.safeD + kinds.leanD) + " D · " + kinds.competitive + " competitive · " + (kinds.safeR + kinds.leanR) + " R";
/* Why a state's lines are not the ones of its map file, with the redistricting tool's maps switched on. */
const FILE_REASONS = { none: "no file", count: "file has another seat count", numbers: "file numbered differently", cover: "file does not cover the state", lists: "file shows other districts", unreadable: "file unreadable" };
/* Who drew a map and what kind of map it is: "Legislature 2031 · Republican gerrymander". */
const PEN_WORDS = { aggressive: " gerrymander, aggressive", effective: " gerrymander", defensive: " map, defensive", restrained: " map, restrained" };
const PEN_WHY = { veto: "after a veto", split: "legislature split", votes: "legislature short of votes" };
const penText = plan => {
    const pen = plan.pen;
    if(!pen) return "";
    if(pen.mode === "partisan") return (pen.party === "D" ? "Democratic" : "Republican") + (PEN_WORDS[pen.style] || " map");
    return PEN_WHY[pen.why] || "";
};
const originText = plan => {
    if(plan.how === "drawn") {
        const more = penText(plan);
        /* (a map redrawn between censuses says so; one the voters let a party draw is theirs) */
        const who = plan.mid === "referendum" ? "Referendum" : { legislature: "Legislature", commission: "Commission", court: "Court", player: "You" }[plan.by] || "State";
        return who + " " + plan.year + (plan.mid ? " · mid-decade" : "") + (more ? " · " + more : "");
    }
    if(plan.how === "caught up") return "Refitted " + (plan.since || plan.year);
    if(plan.how === "imported") return "Redistricting Tool" + (plan.file ? " · " + plan.file : "");
    if(plan.how === "fitted") return "Game's lists" + (FILE_REASONS[plan.why] ? " · " + FILE_REASONS[plan.why] : "");
    return "Game's districts" + (plan.since ? " since " + plan.since : "");
};

/* ---------- what there is to show ---------- */

const leanOf = district => (Number(district.demPop) || 0) - (Number(district.repPop) || 0);

/* The statewide elections on file for a state: [{ office, klass, year, key, entry }], newest first. */
const statewide = stateId => {
    const store = view.store;
    if(!store || !store.seats) return [];
    const found = [];
    Object.keys(store.seats).forEach(key => {
        const [office, state, klass] = key.split("|");
        if(state !== stateId || !OFFICE_NAMES[office]) return;
        (store.seats[key] || []).forEach(entry => { if(entry && entry.y !== view.hiddenYear) found.push({ office, klass: klass || null, year: entry.y, key, entry }); });
    });
    return found.sort((a, b) => b.year - a.year || a.office.localeCompare(b.office));
};
/* An office's election in a year. Where a runoff followed (another mod holds them), the runoff: the vote
   that decided, and the one the results box on the map shows. */
const electionOf = (stateId, office, year) => {
    const found = statewide(stateId).filter(item => item.office === office && item.year === year);
    return found.find(item => item.entry.ro) || found[0] || null;
};
const isRunoff = (stateId, office, year) => { const item = OFFICE_NAMES[office] && office !== "usHouse" ? electionOf(stateId, office, year) : null; return Boolean(item && item.entry.ro); };
const houseRecords = stateId => view.records.filter(record => record.office === "usHouse" && record.stateId === stateId && !record.baseline && record.year !== view.hiddenYear);
/* Which of the state's two maps an election of that year was held on: "current", "previous", or null. */
const heldOn = (stateId, year) => { try { return view.atlas.linesAt(stateId, year); } catch(error) { return null; } };

/* A count kept as the Democrat, the Republican and everybody else: where the archive says the election had
   just one other candidate (two of one party, in a top-two state), "everybody else" is that candidate – and
   the districts they led are their side's. */
const named = (stateId, item, table) => {
    if(!table || !table.cands[2] || !table.cands[2].others) return table;
    const entry = item.entry;
    const record = view.records.find(found => found.office === item.office && found.stateId === stateId && found.year === item.year && (found.runoff === true) === Boolean(entry.ro)
        && found.cands.some(cand => cand.name === entry.dn || cand.name === entry.rn));
    const rest = record ? record.cands.filter(cand => cand.name !== entry.dn && cand.name !== entry.rn) : [];
    if(rest.length !== 1) return table;
    return Object.assign({}, table, { cands: [table.cands[0], table.cands[1], { name: rest[0].name, party: rest[0].party, side: sideOf(rest[0]) }] });
};

/* A statewide election by district, within one of the two maps: the count on file for it, made now if
   there is none yet (analysis/bydistrict.js keeps it with the election). */
const tableOf = (stateId, item, era) => {
    const key = stateId + "|" + item.key + "|" + item.year + "|" + (item.entry.ro ? "ro|" : "") + era;
    if(!view.tables.has(key)) {
        let table = null;
        try { table = bydistrict.electionByDistrict(view.atlas, stateId, view.store.names[stateId], item.entry, era); } catch(error) { console.error("[Decision Desk] could not count " + key + " by district", error); }
        view.tables.set(key, named(stateId, item, table));
    }
    return view.tables.get(key);
};

/* One line per district of the map on show for a subject: "makeup", a statewide election, or the House
   races of a year (those only on the map they were fought on). */
const linesFor = (stateId, shown, subject, year) => {
    const count = shown.districts.length;
    if(subject === "makeup") {
        const makeup = view.atlas.makeupOf(stateId, shown.era);
        return shown.districts.map((district, index) => {
            const own = makeup[index];
            if(!own || own.lean === null || own.lean === undefined) return null;
            return { margin: own.lean, leaderSide: own.lean >= 0 ? "D" : "R", lead: Math.abs(own.lean), total: district.people, counted: 1, makeup: own.dem === null ? null : { dem: own.dem, rep: own.rep, ind: own.ind } };
        });
    }
    if(subject === "usHouse") {
        if(heldOn(stateId, year) !== shown.era) return shown.districts.map(() => null);
        const records = houseRecords(stateId).filter(record => record.year === year);
        return shown.districts.map(district => bydistrict.houseLine(records.find(record => record.district === district.number) || null));
    }
    const item = electionOf(stateId, subject, year);
    const table = item ? tableOf(stateId, item, shown.era) : null;
    if(!table || table.districts.length !== count) return shown.districts.map(() => null);
    return shown.districts.map((district, index) => Object.assign(bydistrict.lineOf(table, index), { table, demName: table.cands[0].missing ? null : table.cands[0].name, repName: table.cands[1].missing ? null : table.cands[1].name }));
};
/* What was on the ballot in a state in a year, top of the ticket first – as far as it can be shown on the
   map in question: statewide races always, the House races only on their own lines. */
const ballot = (stateId, year, era) => {
    const offices = [];
    ["president", "usSenate", "governor"].forEach(office => { if(statewide(stateId).some(item => item.office === office && item.year === year)) offices.push(office); });
    if(heldOn(stateId, year) === era && houseRecords(stateId).some(record => record.year === year)) offices.push("usHouse");
    return offices;
};
/* The years there is something to show for a subject (House races: those whose lines are still on file). */
const yearsFor = (stateId, subject) => {
    if(subject === "makeup") return [];
    const years = subject === "usHouse" ? houseRecords(stateId).map(record => record.year).filter(year => heldOn(stateId, year) !== null) : statewide(stateId).filter(item => item.office === subject).map(item => item.year);
    return Array.from(new Set(years)).sort((a, b) => b - a);
};

const subjectLabel = (subject, year) => (subject === "makeup" ? "party make-up" : year + " " + OFFICE_NAMES[subject]);
const capital = text => text.charAt(0).toUpperCase() + text.slice(1);
const makeupText = makeup => "D " + fmt.pct(makeup.dem, 0) + " · I " + fmt.pct(makeup.ind, 0) + " · R " + fmt.pct(makeup.rep, 0);
const lineText = line => {
    if(!line) return "no result";
    if(line.margin === null || line.margin === undefined) {
        if(!line.winner) return "no two-party margin";
        const alone = !line.record || line.record.cands.length === 1;
        return shortName(line.winner) + " (" + line.winnerParty + ")" + (alone ? ", unopposed" : Number.isFinite(line.lead) ? " +" + (100 * line.lead).toFixed(1) : "");
    }
    return marginText(line.margin);
};
const aheadText = gap => (Math.abs(gap) < 0.0005 ? "even" : (gap > 0 ? "D+" : "R+") + (100 * Math.abs(gap)).toFixed(1));

/* ---------- the page ---------- */

function pick(key, value) {
    view.state[key] = value;
    render();
}

const fillFor = (lines, others, colour) => number => {
    const line = lines[number - 1];
    if(!line) return mapkit.NO_DATA;
    if(colour === "versus") {
        const gap = bydistrict.ahead(line, others ? others[number - 1] : null);
        return gap === null ? mapkit.NO_DATA : mapkit.tiltColour(gap, 3);
    }
    const side = line.leaderSide === "O" ? "I" : line.leaderSide;
    if(!side) return mapkit.NO_DATA;
    return colour === "winner" ? mapkit.partyColour(side) : mapkit.marginColour(side, line.lead === null || line.lead === undefined ? Math.abs(line.margin || 0) : line.lead);
};

const renderStates = body => {
    const atlas = view.atlas;
    const progress = atlas.progress();
    const rows = atlas.stateIds().map(stateId => {
        const districts = atlas.gameDistricts(stateId);
        const shown = districts.length >= 1 && progress.done >= progress.total ? atlas.view(stateId) : null;
        return { stateId, name: (env.state(stateId) || {}).name || stateId, seats: districts.length, kinds: seatKinds(districts.map(leanOf)), shown };
    }).sort((a, b) => b.seats - a.seats || a.name.localeCompare(b.name));
    const all = { safeD: 0, leanD: 0, competitive: 0, leanR: 0, safeR: 0 };
    rows.forEach(row => KIND_ORDER.forEach(kind => { all[kind] += row.kinds[kind]; }));
    const seats = rows.reduce((sum, row) => sum + row.seats, 0);
    /* The game's last redistricting, and the states whose map dates from it – whoever drew it. */
    const history = (Array.isArray(env.get("redistrictHistory")) ? env.get("redistrictHistory") : []).map(item => Number(item && item.year)).filter(value => Number.isFinite(value) && value <= env.year());
    const lastRound = history.length ? Math.max(...history) : null;
    const redrawn = lastRound === null ? 0 : rows.filter(row => row.seats > 1 && row.shown && row.shown.plan.since === lastRound).length;
    const mapped = progress.done >= progress.total;
    body.appendChild(h("div", { class: "dd-cards" },
        card("Seats", String(seats), rows.length + " states"),
        card("Seat mix", mixBar(all), mixText(all)),
        card("Last redistricting", lastRound ? String(lastRound) : "—", redrawn ? redrawn + (redrawn === 1 ? " state" : " states") : null),
        card("Counties split", mapped ? String(rows.reduce((sum, row) => sum + (row.shown ? row.shown.plan.splitCounties : 0), 0)) : "…")));
    if(progress.done < progress.total) body.appendChild(h("div", { class: "dd-banner" }, "Mapping districts: " + progress.done + " of " + progress.total + " states"));
    else if(atlas.followsFiles && atlas.followsFiles()) {
        const several = rows.filter(row => row.shown && row.seats > 1);
        const fromFile = several.filter(row => row.shown.plan.how === "imported").length;
        body.appendChild(h("div", { class: "dd-banner" }, "Redistricting Tool maps: " + fromFile + " of " + several.length + " states from files"));
    }
    body.appendChild(h("table", { class: "dd-table dd-table-big dd-districts-states" },
        h("thead", null, h("tr", null, h("th", null, "State"), h("th", { class: "dd-num" }, "Seats"), h("th", null, "Seat mix"), h("th", null, "Drawn by"), h("th", { class: "dd-num" }, "Counties split"))),
        h("tbody", null, rows.map(row => h("tr", { class: "dd-row-link", onclick: () => { env.playClick(); view.state.district = null; pick("stateId", row.stateId); } },
            h("td", null, h("b", null, row.name)),
            h("td", { class: "dd-num" }, String(row.seats)),
            h("td", { class: "dd-mixcell" }, mixBar(row.kinds)),
            h("td", null, row.shown ? originText(row.shown.plan) : h("span", { class: "dd-dim" }, "…")),
            h("td", { class: "dd-num" }, row.shown ? String(row.shown.plan.splitCounties) : ""))))));
};

const districtPanel = (shown, number, stateId) => {
    const old = shown.era === "previous";
    const district = shown.districts[number - 1];
    const own = view.atlas.makeupOf(stateId, shown.era)[number - 1] || { dem: null, rep: null, ind: null, lean: null };
    /* the House races fought in this district: on this map, by this number */
    const house = houseRecords(stateId).filter(record => record.district === number).sort((a, b) => b.year - a.year);
    const here = house.filter(record => heldOn(stateId, record.year) === shown.era);
    /* who sits for it: on the map in force, whoever last won the seat of this number (members keep their
       number through a redistricting); on the old map, whoever last won it on those lines */
    const last = old ? here[0] : house[0];
    /* (a special election the game has held since: its winner sits for the district now) */
    const since = !old && last ? view.specials.filter(record => record.office === "usHouse" && record.stateId === stateId && record.district === number && record.year === last.year && record.winner).pop() || null : null;
    const people = district.counties.reduce((sum, county) => sum + county.people, 0) || 1;
    const panel = h("div", { class: "dd-district" });
    panel.appendChild(h("div", { class: "dd-district-head" },
        h("button", { class: "dd-link", onclick: () => { env.playClick(); pick("district", null); } }, icon("back"), "All districts"),
        h("div", { class: "dd-district-title" }, stateId + "-" + number,
            old ? h("span", { class: "dd-badge dd-badge-old" }, "until " + shown.plan.until) : env.playerStateId() === stateId && env.playerDistrict() === number ? h("span", { class: "dd-badge dd-badge-you" }, "your district") : null),
        h("div", { class: "dd-district-sub" }, since
            ? ["Represented by ", h("b", null, since.winner.name), " (" + since.winner.party + "), special election after " + since.year]
            : last && last.winner
            ? [old ? "Last won by " : "Represented by ", h("b", null, last.winner.name), " (" + last.winner.party + ")" + (old ? " in " : ", elected ") + last.year]
            : "No House election on record")));
    /* make-up */
    if(own.lean !== null) {
        panel.appendChild(h("div", { class: "dd-district-block" },
            h("div", { class: "dd-block-title" }, old ? "Party make-up then" : "Party make-up", h("span", { class: "dd-block-side " + marginClass(own.lean) }, marginText(own.lean) + " · " + KIND_NAMES[seatKind(own.lean)])),
            own.dem === null ? null : h("div", { class: "dd-makeup" }, h("span", { class: "dd-side-d", style: { width: (100 * own.dem) + "%" } }, fmt.pct(own.dem, 0)), h("span", { class: "dd-side-o", style: { width: (100 * own.ind) + "%" } }, fmt.pct(own.ind, 0)), h("span", { class: "dd-side-r", style: { width: (100 * own.rep) + "%" } }, fmt.pct(own.rep, 0))),
            /* (the people of its counties and parts of counties, as listed below: today's on the map in force) */
            h("div", { class: "dd-note dd-note-plain" }, fmt.int(old ? district.people : Math.round(people)) + " people")));
    }
    /* what it is made of */
    const rows = district.counties.map(county => h("tr", {
        class: "dd-row-link",
        onmouseenter: () => { if(view.map) view.map.setHighlight(view.atlas.partOutline(stateId, county.index, number, shown.era)); },
        onmouseleave: () => { if(view.map) view.map.setHighlight(""); } },
        h("td", null, countyName(county.name), county.whole ? null : h("span", { class: "dd-tag dd-tag-part" }, "part")),
        h("td", { class: "dd-num" }, county.whole ? "all" : fmt.pct(county.share, county.share < 0.1 ? 1 : 0)),
        h("td", { class: "dd-num" }, fmt.compact(county.people)),
        h("td", { class: "dd-sharecell" }, h("div", { class: "dd-sharebar" }, h("span", { style: { width: Math.max(1, 100 * county.people / people) + "%" } })), h("span", { class: "dd-sharepct" }, fmt.pct(county.people / people, 0)))));
    const whole = district.counties.filter(county => county.whole).length;
    panel.appendChild(h("div", { class: "dd-district-block" },
        h("div", { class: "dd-block-title" }, "Made of", h("span", { class: "dd-block-side" }, whole + (whole === 1 ? " whole county" : " whole counties") + (district.counties.length > whole ? ", parts of " + (district.counties.length - whole) : ""))),
        h("table", { class: "dd-table dd-made" },
            h("thead", null, h("tr", null, h("th", null, "County"), h("th", { class: "dd-num" }, "Of county"), h("th", { class: "dd-num" }, "People"), h("th", null, "Of district"))),
            h("tbody", null, rows))));
    /* how it voted: on the old map, the elections held on it; on today's, every election on record – those
       held on other lines counted within today's, and without their House races */
    const candidates = Array.from(new Set(statewide(stateId).map(item => item.year).concat(here.map(record => record.year)))).sort((a, b) => b - a);
    const years = candidates.filter(year => !old || heldOn(stateId, year) === "previous").slice(0, 4);
    const voted = h("div", { class: "dd-district-block" }, h("div", { class: "dd-block-title" }, "How it voted"));
    if(!years.length) voted.appendChild(h("div", { class: "dd-note dd-note-plain" }, "No elections on record."));
    years.forEach(year => {
        const offices = ballot(stateId, year, shown.era);
        if(!offices.length) return;
        const top = offices[0];
        const byOffice = new Map(offices.map(office => [office, linesFor(stateId, shown, office, year)[number - 1]]));
        const topLine = byOffice.get(top);
        const elsewhere = heldOn(stateId, year) !== shown.era;
        voted.appendChild(h("div", { class: "dd-voted-year" }, String(year), elsewhere ? h("span", { class: "dd-voted-note" }, "counted in today's lines") : null));
        voted.appendChild(h("table", { class: "dd-table dd-voted" }, h("tbody", null, offices.map(office => {
            const line = byOffice.get(office);
            if(!line) return h("tr", null, h("td", null, OFFICE_NAMES[office]), h("td", { colspan: 3, class: "dd-dim" }, "no result"));
            const gap = office === top ? null : bydistrict.ahead(line, topLine);
            const share = (votes, total) => (votes === null || !total ? "—" : fmt.pct(votes / total));
            return h("tr", null,
                h("td", null, h("b", null, OFFICE_NAMES[office])),
                h("td", null, h("span", { class: "dd-text-d" }, (line.demName ? shortName(line.demName) + " " : "D ") + share(line.dem, line.total)), " · ", h("span", { class: "dd-text-r" }, (line.repName ? shortName(line.repName) + " " : "R ") + share(line.rep, line.total))),
                h("td", { class: "dd-num " + marginClass(line.margin) }, marginText(line.margin)),
                h("td", { class: "dd-num dd-ahead" },
                    gap === null ? "" : (Math.abs(gap) < 0.0005 ? "even" : [h("span", { class: marginClass(gap) }, aheadText(gap)), h("span", { class: "dd-dim" }, " vs. top")])));
        }))));
    });
    panel.appendChild(voted);
    return panel;
};

function render() {
    if(!view.root) return;
    const atlas = view.atlas;
    const state = view.state;
    const body = view.root.querySelector(".dd-modal-body");
    const controls = view.root.querySelector(".dd-modal-controls");
    /* the part of the map that was on show, to open the next map on (if it is the same map) */
    let seen = null;
    try { seen = view.map ? { key: view.mapKey, window: view.map.window() } : null; } catch(error) { seen = null; }
    clear(body); clear(controls);
    view.map = null;
    if(!atlas || !atlas.ready()) {
        body.appendChild(h("div", { class: "dd-empty" }, h("p", null, "District maps need Better Election Maps.")));
        return;
    }
    const ids = atlas.stateIds();
    if(state.stateId !== "US" && !ids.includes(state.stateId)) state.stateId = ids.includes(env.playerStateId()) ? env.playerStateId() : "US";
    const select = h("select", { class: "dd-select", onchange: event => { env.playClick(); view.state.district = null; pick("stateId", event.target.value); } },
        h("option", { value: "US", selected: state.stateId === "US" ? true : null }, "All states"),
        ids.map(stateId => ({ stateId, name: (env.state(stateId) || {}).name || stateId })).sort((a, b) => a.name.localeCompare(b.name))
            .map(item => h("option", { value: item.stateId, selected: item.stateId === state.stateId ? true : null }, item.name + " (" + atlas.seats(item.stateId) + ")")));
    controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "State"), select));
    if(state.stateId === "US") { renderStates(body); return; }

    const stateId = state.stateId;
    let today = null;
    try { today = atlas.view(stateId); } catch(error) { console.error("[Decision Desk] could not draw " + stateId, error); }
    if(!today) { body.appendChild(h("div", { class: "dd-empty" }, h("p", null, "Could not map this state."))); return; }

    /* what to show */
    const subjects = ["makeup", "president", "usSenate", "governor", "usHouse"].filter(subject => subject === "makeup" || yearsFor(stateId, subject).length);
    if(!subjects.includes(state.show)) state.show = "makeup";
    const years = yearsFor(stateId, state.show);
    if(state.show !== "makeup" && !years.includes(state.year)) state.year = years[0];
    const year = state.show === "makeup" ? null : state.year;

    /* … and on which map. An election is shown on the lines it was held on unless asked otherwise; House
       races cannot be shown on any other. */
    const held = state.show === "makeup" ? "current" : heldOn(stateId, year);
    const hasOld = Boolean(today.previous);
    const allowed = !hasOld ? ["today"] : state.show === "makeup" ? ["today", "moved", "old"] : held === "previous" ? (state.show === "usHouse" ? ["old"] : ["old", "today", "moved"]) : ["today", "moved"];
    let lines = allowed.includes(state.lines) ? state.lines : allowed[0];
    let shown = today;
    if(lines === "old") {
        let before = null;
        try { before = atlas.view(stateId, "previous"); } catch(error) { console.error("[Decision Desk] could not draw the old map of " + stateId, error); }
        if(before) shown = before; else lines = "today";
    }
    const old = shown.era === "previous";
    const count = shown.districts.length;
    if(state.district !== null && !(state.district >= 1 && state.district <= count)) state.district = null;
    const elsewhere = state.show !== "makeup" && held !== shown.era;          // a vote counted within lines it was not held on

    const others = state.show === "makeup" ? [] : ["makeup"].concat(ballot(stateId, year, shown.era)).filter(subject => subject !== state.show);
    if(state.versus !== null && !others.includes(state.versus)) state.versus = null;
    if(state.colour === "versus" && !others.length) state.colour = "margin";
    if(state.colour === "versus" && state.versus === null) state.versus = others.find(subject => subject !== "makeup") || others[0];
    const lineSet = linesFor(stateId, shown, state.show, year);
    const against = state.colour === "versus" || state.versus ? linesFor(stateId, shown, state.versus || others[0], year) : null;

    controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "Show"), segmented(subjects.map(subject => [subject, OFFICE_NAMES[subject]]), state.show, value => pick("show", value))));
    if(years.length) controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "Year"),
        h("select", { class: "dd-select", onchange: event => { env.playClick(); pick("year", Number(event.target.value)); } }, years.map(value => h("option", { value, selected: value === state.year ? true : null }, String(value))))));
    controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "Color by"), segmented([["winner", "Winner"], ["margin", "Margin"], ["versus", "Vs. another race", !others.length]], state.colour, value => pick("colour", value))));
    if(state.colour === "versus" && others.length) controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "Against"),
        h("select", { class: "dd-select", onchange: event => { env.playClick(); pick("versus", event.target.value); } }, others.map(subject => h("option", { value: subject, selected: subject === state.versus ? true : null }, subject === "makeup" ? "Party make-up" : year + " " + OFFICE_NAMES[subject])))));
    let previous = null;
    if(hasOld) {
        controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "Lines"),
            segmented(["today", "moved", "old"].map(key => [key, LINES[key], !allowed.includes(key)]), lines, value => pick("lines", value))));
        if(lines === "moved") { try { previous = atlas.previousView(stateId); } catch(error) { previous = null; } }
    }

    /* cards */
    const plan = shown.plan;
    const makeup = linesFor(stateId, shown, "makeup", null);
    const known = makeup.filter(Boolean);
    const kinds = seatKinds(known.map(line => line.margin));
    const origin = (old ? (plan.since ? plan.since + "–" : "Until ") + plan.until + " · " : "") + originText(plan);
    const drawn = plan.how === "drawn";
    const changes = old ? [] : [
        plan.born.length ? "new: " + plan.born.map(number => stateId + "-" + number).join(", ") : null,
        drawn && plan.from > count ? (plan.from - count) + " fewer" : null,
        drawn && plan.kept !== null && plan.kept !== undefined && count > 1 ? Math.round(100 * plan.kept) + "% kept their district" : null
    ].filter(Boolean);
    const cards = [card("Districts", String(count), changes.length ? [h("div", null, origin), h("div", null, changes.join(" · "))] : origin)];
    if(known.length) cards.push(card(old ? "Seat mix then" : "Seat mix", mixBar(kinds), mixText(kinds)));
    if(state.show === "makeup") {
        cards.push(card("Counties split", String(plan.splitCounties), count > 1 ? "of " + shown.counties.length + (plan.rules && plan.rules.whole ? " · none allowed" : "") : ""));
    } else {
        const withResult = lineSet.filter(line => line && line.leaderSide);
        const won = { D: withResult.filter(line => line.leaderSide === "D").length, R: withResult.filter(line => line.leaderSide === "R").length };
        const sample = lineSet.find(line => line && (line.demName || line.repName)) || {};
        /* (districts with votes whose leader the count on file cannot name: somebody other than the two) */
        const unknown = lineSet.filter(line => line && line.total > 0 && !line.leaderSide).length;
        cards.push(card(year + " " + OFFICE_NAMES[state.show] + (isRunoff(stateId, state.show, year) ? " runoff" : ""), h("span", null, h("span", { class: "dd-text-d" }, String(won.D)), " – ", h("span", { class: "dd-text-r" }, String(won.R))),
            (sample.demName && sample.repName && state.show !== "usHouse" ? shortName(sample.demName) + " – " + shortName(sample.repName) : "districts won") + (unknown ? " · " + unknown + " not known" : "")));
        /* split tickets: against the next race on the ballot, or failing that against the districts' make-up */
        const partner = state.versus || others.find(subject => subject !== "makeup") || (known.length ? "makeup" : null);
        const partnerLines = partner ? (partner === state.versus && against ? against : partner === "makeup" ? makeup : linesFor(stateId, shown, partner, year)) : null;
        /* (A race one of the two parties did not stand in splits no tickets.) */
        const twoSided = state.show === "usHouse" || Boolean(sample.demName && sample.repName);
        const splits = partnerLines && twoSided ? bydistrict.splitTickets(lineSet, partnerLines).filter(Boolean).length : null;
        cards.push(card(partner === "makeup" ? "Against make-up" : "Split tickets", splits === null ? "—" : String(splits), splits === null ? null : partner === "makeup" ? "districts" : "vs. " + OFFICE_NAMES[partner]));
    }
    body.appendChild(h("div", { class: "dd-cards" }, cards));

    /* what is being looked at, when it is not simply today's districts with a result of their own */
    let notice = null;
    if(old) notice = "Districts until " + plan.until;
    else if(elsewhere) notice = year + " vote counted in today's lines" + (houseRecords(stateId).some(record => record.year === year) ? " · House races left out" : "");

    /* the map */
    const label = number => {
        const line = lineSet[number - 1];
        const own = makeup[number - 1];
        const out = [stateId + "-" + number + (old ? " (until " + plan.until + ")" : "")];
        const makeupName = old ? "Party make-up then: " : "Party make-up: ";
        if(state.show === "makeup") {
            out.push(own ? makeupName + marginText(own.margin) + " · " + KIND_NAMES[seatKind(own.margin)] : "No make-up on record");
            if(own && own.makeup) out.push(makeupText(own.makeup));
        } else {
            out.push(subjectLabel(state.show, year) + ": " + lineText(line));
            if(line && line.winner) out.push(line.winner + " (" + line.winnerParty + ")" + (line.incumbent === line.winner ? ", incumbent" : ""));
            else if(line && line.total > 0 && (line.demName || line.repName)) out.push((line.demName ? shortName(line.demName) : "D") + " " + fmt.pct((line.dem || 0) / line.total) + " · " + (line.repName ? shortName(line.repName) : "R") + " " + fmt.pct((line.rep || 0) / line.total));
            const gap = against ? bydistrict.ahead(line, against[number - 1]) : null;
            if(gap !== null) out.push("Vs. " + subjectLabel(state.versus, year) + ": " + aheadText(gap));
            if(own) out.push(makeupName + marginText(own.margin));
        }
        return out.join("\n");
    };
    /* (a state's two maps are drawn on the same county map: going from one to the other keeps the place) */
    const mapKey = stateId;
    view.map = mapkit.districtMap({
        view: shown, fill: fillFor(lineSet, against, state.colour), label,
        selected: state.district, overlay: previous && previous.changed ? previous.changed : null,
        window: seen && seen.key === mapKey ? seen.window : null,
        onPick: number => { if(number === null) return; env.playClick(); pick("district", number === state.district ? null : number); }
    });
    view.mapKey = mapKey;
    const scale = state.colour === "versus"
        ? [[0.05, "D"], [0.02, "D"], [0.005, "D"], [0.005, "R"], [0.02, "R"], [0.05, "R"]].map(([value, side]) => ({ colour: mapkit.tiltColour(side === "D" ? value : -value, 3), label: side + "+" + (100 * value).toFixed(value < 0.01 ? 1 : 0) }))
        : state.colour === "winner" ? [{ colour: mapkit.partyColour("D"), label: "Democrat" }, { colour: mapkit.partyColour("R"), label: "Republican" }, { colour: mapkit.partyColour("I"), label: "Other" }]
        : [[0.3, "D"], [0.15, "D"], [0.05, "D"], [0.05, "R"], [0.15, "R"], [0.3, "R"]].map(([value, side]) => ({ colour: mapkit.marginColour(side, value), label: side + "+" + Math.round(100 * value) }));
    /* What the map shows. */
    const caption = state.colour === "versus" ? capital(subjectLabel(state.show, year)) + " vs. " + subjectLabel(state.versus, year)
        : state.show === "makeup" ? "Party make-up" : year + " " + OFFICE_NAMES[state.show] + (isRunoff(stateId, state.show, year) ? " runoff" : "");
    const left = h("div", { class: "dd-split-map" }, h("div", { class: "dd-chart-title" }, caption), view.map.node, mapkit.legend(scale),
        previous ? h("div", { class: "dd-note dd-map-key" }, h("i", { class: "dd-map-key-now" }), "Today's lines", h("i", { class: "dd-map-key-before" }),
            previous.changed ? "Lines until " + (today.plan.since || today.plan.year) : "No change") : null,
        old ? h("div", { class: "dd-note dd-map-key" }, h("i", { class: "dd-map-key-now" }), "Lines until " + plan.until) : null);

    /* the list, or one district */
    let right;
    if(state.district !== null) {
        right = districtPanel(shown, state.district, stateId);
    } else {
        const houseLines = state.show === "usHouse" || state.show === "makeup" || heldOn(stateId, year) !== shown.era ? null : linesFor(stateId, shown, "usHouse", year);
        const showHouse = houseLines && houseLines.some(Boolean);
        const head = [h("th", null, "District"), h("th", { class: "dd-num" }, old ? "Make-up then" : "Make-up")];
        if(state.show !== "makeup") head.push(h("th", null, state.show === "usHouse" ? "Winner" : OFFICE_NAMES[state.show]), h("th", { class: "dd-num" }, "Margin"));
        else head.push(h("th", null, "D · I · R"));
        if(showHouse) head.push(h("th", null, "House"), h("th", { class: "dd-num" }, "Margin"));
        if(against) head.push(h("th", { class: "dd-num" }, "Vs. " + (state.versus === "makeup" ? "make-up" : OFFICE_NAMES[state.versus])));
        const tableRows = shown.districts.map((district, index) => {
            const line = lineSet[index], own = makeup[index];
            const cells = [h("td", null, h("b", null, stateId + "-" + district.number), !old && env.playerStateId() === stateId && env.playerDistrict() === district.number ? h("span", { class: "dd-badge dd-badge-you" }, "you") : null),
                h("td", { class: "dd-num " + marginClass(own ? own.margin : null) }, own ? marginText(own.margin) : "—")];
            if(state.show === "makeup") {
                cells.push(h("td", null, own && own.makeup ? h("div", { class: "dd-makeup dd-makeup-small" }, h("span", { class: "dd-side-d", style: { width: (100 * own.makeup.dem) + "%" } }), h("span", { class: "dd-side-o", style: { width: (100 * own.makeup.ind) + "%" } }), h("span", { class: "dd-side-r", style: { width: (100 * own.makeup.rep) + "%" } })) : ""));
            } else if(state.show === "usHouse") {
                cells.push(h("td", null, line && line.winner ? [h("span", { class: "dd-dot dd-side-" + (line.leaderSide === "D" ? "d" : line.leaderSide === "R" ? "r" : "o") }), " " + shortName(line.winner) + (line.incumbent === line.winner ? "*" : "")] : "—"), h("td", { class: "dd-num " + marginClass(line ? line.margin : null) }, line ? marginText(line.margin) : "—"));
            } else {
                const share = (votes, total) => (votes === null || !total ? "—" : fmt.pct(votes / total, 0));
                cells.push(h("td", null, line ? [h("span", { class: "dd-text-d" }, share(line.dem, line.total)), " – ", h("span", { class: "dd-text-r" }, share(line.rep, line.total))] : "—"), h("td", { class: "dd-num " + marginClass(line ? line.margin : null) }, line ? marginText(line.margin) : "—"));
            }
            if(showHouse) {
                const house = houseLines[index];
                cells.push(h("td", null, house && house.winner ? [h("span", { class: "dd-dot dd-side-" + (house.leaderSide === "D" ? "d" : house.leaderSide === "R" ? "r" : "o") }), " " + shortName(house.winner)] : "—"), h("td", { class: "dd-num " + marginClass(house ? house.margin : null) }, house ? marginText(house.margin) : "—"));
            }
            if(against) {
                const gap = bydistrict.ahead(line, against[index]);
                cells.push(h("td", { class: "dd-num " + marginClass(gap) }, gap === null ? "—" : Math.abs(gap) < 0.0005 ? "Even" : (gap > 0 ? "D+" : "R+") + (100 * Math.abs(gap)).toFixed(1)));
            }
            return h("tr", { class: "dd-row-link", onclick: () => { env.playClick(); view.focus = true; pick("district", district.number); },
                onmouseenter: () => { if(view.map) view.map.setSelected(district.number); }, onmouseleave: () => { if(view.map) view.map.setSelected(null); } }, cells);
        });
        right = h("div", null, h("table", { class: "dd-table dd-table-big" }, h("thead", null, h("tr", null, head)), h("tbody", null, tableRows)),
            state.show === "usHouse" ? h("div", { class: "dd-note" }, "* incumbent") : null);
    }
    body.appendChild(h("div", { class: "dd-split dd-split-districts" }, left, h("div", { class: "dd-split-list" }, notice ? h("div", { class: "dd-banner" }, notice) : null, right)));
    if(state.district !== null && view.focus) setTimeout(() => { if(view.map) view.map.focus(state.district); }, 0);
    view.focus = false;
}

const close = () => {
    if(!view.root) return;
    document.removeEventListener("keydown", onKey, true);
    view.root.remove();
    view.root = null;
    view.map = null;
    view.mapKey = null;
    view.tables.clear();
    view.records = [];
};

function onKey(event) {
    if(event.key === "Escape") { close(); event.stopPropagation(); event.preventDefault(); }
}

/* Open the page.
     options.stateId, options.district – where to start
     options.show, options.year        – what to show ("president" | "usSenate" | "governor" | "usHouse" | "makeup")
     options.lines                     – "today" | "moved" | "old" to insist on a map (otherwise an election
                                         opens on the lines it was held on)
     options.hiddenYear                – a year whose results are still being revealed */
const open = options => {
    close();
    const given = options || {};
    view.atlas = view.hooks.atlas ? view.hooks.atlas() : null;
    view.store = view.hooks.ledgerStore ? view.hooks.ledgerStore() : null;
    view.records = []; view.specials = [];
    try { const data = collectRecords(env); view.records = data.records; view.specials = data.specials || []; } catch(error) { view.records = []; view.specials = []; }
    view.hiddenYear = Number.isFinite(given.hiddenYear) ? given.hiddenYear : null;
    if(given.stateId) { view.state.stateId = given.stateId; view.state.district = given.district || null; view.focus = Boolean(given.district); }
    else if(view.state.stateId === null) view.state.stateId = env.playerStateId() || "US";
    if(given.show) { view.state.show = given.show; view.state.lines = LINES[given.lines] ? given.lines : null; }
    if(Number.isFinite(given.year)) view.state.year = given.year;
    /* An election whose results are still being revealed cannot be shown: asked for one (a click on tonight's
       map), the page opens on the same districts' make-up – not on an earlier election, on other lines. */
    if(Number.isFinite(given.year) && given.year === view.hiddenYear) { view.state.show = "makeup"; view.state.lines = null; }
    view.root = h("div", { class: "dd-modal dd-root", onmousedown: event => { if(event.target === view.root) close(); } },
        h("div", { class: "dd-modal-window" },
            h("div", { class: "dd-modal-head" },
                h("div", null, h("div", { class: "dd-modal-title" }, "Congressional Districts")),
                h("button", { class: "dd-close", title: "Close (Esc)", "aria-label": "Close Congressional Districts", onclick: () => { env.playClick(); close(); } }, icon("cross"))),
            h("div", { class: "dd-modal-controls" }),
            h("div", { class: "dd-modal-body" })));
    document.body.appendChild(view.root);
    document.addEventListener("keydown", onKey, true);
    render();
};

module.exports = {
    /* hooks: { atlas(), ledgerStore() } */
    install(hooks) { view.hooks = hooks || {}; },
    open, close,
    isOpen: () => Boolean(view.root),
    refresh: () => { if(view.root) { view.tables.clear(); render(); } }
};
