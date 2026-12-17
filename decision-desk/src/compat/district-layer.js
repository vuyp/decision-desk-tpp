/* Decision Desk – compat/district-layer.js
   "Districts" on Better Election Maps' state maps.

   When a state is opened on Better Election Maps' map for a presidential, Senate or governor's race – on
   election night or on the Elections page – it shows the state county by county, with buttons to switch
   between "Winner" and "Margin" (and, once a state's count is complete, "Precincts"). This adds one more
   button to that group: "Districts". With it on, the same race is shown by congressional district instead:
   the state's districts as Decision Desk has them drawn, each coloured the way that mod colours a county
   (the leader's colour, or deeper the wider the margin – whichever of its two buttons is on), counted from
   the very county results on screen. On election night the districts fill in as their counties report.

   Hovering a district shows that mod's own results box with the district's numbers, plus two things only a
   district has: its U.S. House race, and how the race on screen is running against it. Clicking a district
   opens it on Decision Desk's Districts page.

   A result belongs to the lines of its day. On the Elections page the race on screen may be older than the
   state's map: an election from before the last redistricting is shown in the districts it was held in
   (the atlas keeps that map), with the House races that were fought there. Only when those lines are no
   longer on file is the vote counted within today's, and then without a House race beside it.

   About "Precincts": that button is the other mod's, and it decides when to offer it – for a state whose
   count is complete (99.9% of the expected vote), or once the night's clock has run out, and for finished
   elections on the Elections page. Until then its group holds "Winner" and "Margin" only, and ours.

   Rules this file keeps to:
     · Everything is drawn inside that mod's picture of the state (so its zoom and its city names go on
       working) and removed again without trace when the button is switched off.
     · The other mod's buttons are never touched: not their order, not their size, not what they do. Ours is
       added after them and sized to match. While its precinct view is open, ours is not there at all.
     · Its results box is borrowed, not taken: what it holds is hidden while a district's numbers are shown
       and put back exactly as it was the moment the pointer leaves the district.
     · It only reads the other mod's page elements, by the names it has used since v0.5.0; if one is not
       where it is expected, the button simply does not appear.

   The pointer and the box (what "Keeping the box", further down, is for). Two things used to go wrong while
   the districts were on screen, both because the counties are still there underneath:
     · A county would pop in over the districts, with its own numbers in the box. The other mod answers a
       pointer entering a county by showing that county's box and by bringing the county to the front – and
       the pointer could reach a county: their outlines stick out half a pixel beyond the districts all along
       a state's border, and a county map newly drawn lay bare for a moment before the districts were put on
       it. Having heard from a county once, the other mod went on refreshing that county's numbers into the
       box at every update. So now a pane lies under the districts and takes the pointer wherever a district
       does not; the layer is put on a new map at once and kept above every county; and when the districts
       take the box over, the other mod is told – in the one way it listens for, the pointer entering its
       box – to put away what it was showing and forget it.
     · The box vanished at every update of the count. The other mod tidies up its precinct view then, which
       shares the box, and puts the box away; it puts a county's box back itself, but knows nothing of ours.
       A pointer at rest sends no event to say it is still there, so the layer keeps note of where the
       pointer is and, whenever the box is put away or the map redrawn beneath it, puts the district's
       numbers back in the same breath – before the page is painted, so nothing is seen to blink. */

"use strict";

const bydistrict = require("../analysis/bydistrict.js");
const ledger = require("../game/ledger.js");
const mapkit = require("../ui/mapkit.js");
const svgTools = require("../engine/geo/svg.js");
const baconator = require("./baconator.js");

const SVG = "http://www.w3.org/2000/svg";
const HOST = ".bm-county-map-host";
const CONTROLS_ID = "bm-primary-county-view-controls";
const PRECINCTS_ID = "eNightPrecinctsB";
const BUTTON_ID = "dd-districts-toggle";
const LAYER_ID = "dd-district-layer";
const TOOLTIP_ID = "better-maps-tooltip";
const ENTRIES_ID = "better-maps-tooltip-entries";
const TURNOUT_ID = "better-maps-tooltip-turnout";
const NIGHT_ID = "electNightDiv";
const MINE = "data-dd-district";               // marks what this file put into the other mod's box
const LOOK = ["font", "padding", "border", "border-radius", "background", "color", "box-shadow"];
const CONTAINERS = { president: "electNightP", usSenate: "electNightUSS", governor: "electNightG" };
const OFFICE_NAMES = { president: "President", usSenate: "Senate", governor: "Governor" };
/* The office of the race on the map. Another mod shows a state's other elected offices in the governor's
   place (compat/baconator.js): the race is then that office's, and is named as such. */
const foreignOffice = type => {
    if(type !== "governor") return null;
    try {
        const container = hooks.env.get(CONTAINERS.governor);
        if(!container || !baconator.isForeignList(container.elections)) return null;
        const shown = baconator.shownOffice();
        return shown && shown !== "all" ? shown : "office";
    } catch(error) { return null; }
};
const officeName = type => { const other = foreignOffice(type); return other ? baconator.OFFICE_LABELS[other] || "State office" : OFFICE_NAMES[type]; };

/* The shades the framework mod gives Better Election Maps' counties: a band for each range of the margin
   (under 1 point, 1–5, 5–10, 10–18, 18–25, 25–35, 35–45, 45 and over). Where the counties on the map are
   shaded this way, so are the districts drawn over them. */
const BANDS = [0.01, 0.05, 0.10, 0.18, 0.25, 0.35, 0.45];
const BAND_SHADES = {
    D: ["#E1EFFF", "#D3E7FF", "#B9D7FF", "#86B6F2", "#4389E3", "#1666CB", "#0645B4", "#002B84"],
    R: ["#FFDFE1", "#FFCCD0", "#F2B3BE", "#E27F90", "#CC2F4A", "#D40000", "#AA0000", "#800000"]
};
const bandOf = lead => BANDS.filter(threshold => (Number(lead) || 0) >= threshold - 1e-9).length;
const rgbOf = text => {
    const hex = /^#([0-9a-f]{6})$/i.exec(String(text || "").trim());
    if(hex) return [0, 2, 4].map(at => parseInt(hex[1].slice(at, at + 2), 16));
    const found = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(String(text || "").trim());
    return found ? [Number(found[1]), Number(found[2]), Number(found[3])] : null;
};
const SHADE_RGB = BAND_SHADES.D.concat(BAND_SHADES.R).map(rgbOf);
let banded = false;                           // once seen on a map, the bands are the look of this game
const countiesBanded = svg => {
    if(banded) return true;
    try {
        const paths = Array.from(svg.querySelectorAll("path[id$=\"-state-path-live\"], path[id$=\"-state-path\"]")).slice(0, 40);
        banded = paths.some(path => {
            const colour = rgbOf(getComputedStyle(path).fill);
            return Boolean(colour) && SHADE_RGB.some(shade => Math.abs(shade[0] - colour[0]) <= 2 && Math.abs(shade[1] - colour[1]) <= 2 && Math.abs(shade[2] - colour[2]) <= 2);
        });
    } catch(error) { banded = false; }
    return banded;
};
const TABLE_CLASS = { president: "president", usSenate: "ussenate", governor: "governor" };

const hooks = { atlas: () => null, env: null, settings: null, night: () => null, records: () => [], ledger: () => null, openDistricts: () => {} };
let on = false;                               // the player's choice, kept while the game runs
let timer = null;
let current = null;                           // what is on screen: { svg, host, stateId, type, key, table, lines, layer }
let hovered = null;
let borrowed = null;                          // the other mod's results box as it was before we used it
let filled = null;                            // what our numbers in the box were made from: the count's key and the district
let pointer = null;                           // where the pointer last was in the window, while the button is on: { x, y }
let tracking = false;
let observer = null;
let observed = null;
let scheduled = false;
let tipObserver = null;                       // watches the box being put away, or refilled, behind our back
let tipObserved = null;

const visible = node => Boolean(node && node.getClientRects().length);
const number = value => Math.round(Number(value) || 0).toLocaleString("en-US");
const lastName = name => { const parts = String(name || "").trim().split(/\s+/); return parts.length ? parts[parts.length - 1] : ""; };
const escapeHtml = text => String(text === null || text === undefined ? "" : text).replace(/[&<>"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[char]);
const marginText = value => (value === null || value === undefined ? "—" : Math.abs(value) < 0.0005 ? "Even" : (value > 0 ? "D+" : "R+") + (100 * Math.abs(value)).toFixed(1));

/* The map Better Election Maps has on screen for a statewide race, if any: { svg, host, stateId, type }.
   (While its precinct view is open, its county map is hidden and this finds nothing.) */
const findMap = () => {
    const hosts = Array.from(document.querySelectorAll(HOST)).filter(visible);
    for(const host of hosts) {
        const svg = host.querySelector("svg.better-maps-container");
        if(!svg || !visible(svg)) continue;
        const type = svg.dataset.type;
        const source = /counties[\\/]([a-z]{2})\.svg$/i.exec(String(svg.dataset.source || ""));
        if(!CONTAINERS[type] || !source) continue;
        return { svg, host, stateId: source[1].toUpperCase(), type };
    }
    return null;
};

/* The game's own data for the race on screen (a general election with county results), or null. */
const raceOf = (type, stateId) => {
    const container = hooks.env.get(CONTAINERS[type]);
    const list = container && Array.isArray(container.elections) ? container.elections : null;
    if(!list) return null;
    return list.find(race => race && String(race.state || "").toUpperCase() === stateId && Array.isArray(race.cands) && race.cands.length && Array.isArray(race.counties) && race.counties.length) || null;
};
const live = () => Boolean(document.getElementById(NIGHT_ID));
/* Is tonight's count over? From then on a race is shown as it is on file, like any other decided election. */
const decided = () => {
    const night = hooks.night();
    const time = hooks.env.time();
    return night ? night.isComplete(time) : time >= hooks.env.maxTime();
};

/* Does the picture on the page line up with ours? (A county's box there against the same county here.) */
const linedUp = (svg, shown, inverse) => {
    let checked = 0;
    for(let index = 0; index < shown.counties.length && checked < 3; index += 1) {
        const id = shown.shapeIds[index];
        const node = id ? svg.querySelector("[id=\"" + String(id).toLowerCase().replace(/"/g, "") + "-state-path\"]") : null;
        if(!node || node.getAttribute("transform") || typeof node.getBBox !== "function") continue;
        const numbers = (shown.counties[index].d.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
        if(numbers.length < 6) continue;
        let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
        for(let k = 0; k + 1 < numbers.length; k += 2) {
            const point = svgTools.apply(inverse, [numbers[k], numbers[k + 1]]);
            left = Math.min(left, point[0]); right = Math.max(right, point[0]); top = Math.min(top, point[1]); bottom = Math.max(bottom, point[1]);
        }
        let box;
        try { box = node.getBBox(); } catch(error) { continue; }
        if(!(box.width > 0)) continue;
        checked += 1;
        if(Math.abs(box.x + box.width / 2 - (left + right) / 2) > 4 || Math.abs(box.y + box.height / 2 - (top + bottom) / 2) > 4) return false;
    }
    return true;
};

/* ---------- the results box ---------- */

/* Tell the other mod that nothing of its own is hovered any more, in the one way it listens for: when the
   pointer enters its box, it puts the box away and forgets which state or county the box was showing. Without
   this it goes on refreshing a county's numbers into the box at every update, at the place the pointer was
   when the county last heard from it – over the districts. (A version of it that does not listen for this
   simply does not hear it.) */
const quietTheirs = () => {
    const tip = document.getElementById(TOOLTIP_ID);
    if(!tip || typeof MouseEvent === "undefined") return;
    try { tip.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false, cancelable: false })); } catch(error) { /* nothing lost */ }
};

/* The parts of the box that are the other mod's and can be seen: what a district's numbers must not sit beside. */
const theirsShown = () => {
    const tip = document.getElementById(TOOLTIP_ID);
    const entries = document.getElementById(ENTRIES_ID);
    const turnout = document.getElementById(TURNOUT_ID);
    if(!tip || !entries || !turnout) return false;
    const seen = node => node && node.style && !node.hasAttribute(MINE) && node.style.getPropertyValue("display") !== "none";
    return Array.from(tip.children).some(child => child !== entries && child !== turnout && seen(child))
        || Array.from(entries.children).some(seen) || Array.from(turnout.children).some(seen);
};

/* Hide what the other mod's box holds (remembering how each part was shown), so that ours can be put in.
   Gone through every time ours is put in: whatever it has drawn into the box since is hidden as well. */
const borrow = () => {
    const tip = document.getElementById(TOOLTIP_ID);
    const entries = document.getElementById(ENTRIES_ID);
    const turnout = document.getElementById(TURNOUT_ID);
    if(!tip || !entries || !turnout) return false;
    if(!borrowed) {
        quietTheirs();
        borrowed = { parts: [], seen: new Set(), turnoutClass: turnout.className };
    } else if(theirsShown()) quietTheirs();       // it has drawn into the box behind our back: it thinks a county is hovered
    const stash = borrowed;
    const remember = node => {
        if(stash.seen.has(node)) return;
        stash.seen.add(node);
        stash.parts.push([node, node.style.getPropertyValue("display"), node.style.getPropertyPriority("display")]);
    };
    const hide = node => {
        if(!node || !node.style || node.hasAttribute(MINE)) return;
        remember(node);
        if(node.style.getPropertyValue("display") !== "none" || node.style.getPropertyPriority("display") !== "important") node.style.setProperty("display", "none", "important");
    };
    /* Everything in the box but the two parts we fill … */
    Array.from(tip.children).forEach(child => { if(child !== entries && child !== turnout) hide(child); });
    /* … and inside those two, everything that is there now. */
    Array.from(entries.children).forEach(hide);
    Array.from(turnout.children).forEach(hide);
    remember(turnout);
    remember(entries);
    return true;
};

/* Take ours out and show everything as it was. */
const giveBack = () => {
    if(!borrowed) return;
    const stash = borrowed;
    borrowed = null;
    filled = null;
    document.querySelectorAll("#" + TOOLTIP_ID + " [" + MINE + "]").forEach(node => node.remove());
    stash.parts.forEach(([node, value, priority]) => {
        if(value) node.style.setProperty("display", value, priority); else node.style.removeProperty("display");
    });
    const turnout = document.getElementById(TURNOUT_ID);
    if(turnout) turnout.className = stash.turnoutClass;
};

const hideTip = () => {
    if(hovered === null && !borrowed) return;
    hovered = null;
    giveBack();
    const tip = document.getElementById(TOOLTIP_ID);
    if(tip) tip.style.display = "none";
};

const partyClass = cand => (cand.party === "D" ? "d" : cand.party === "R" ? "r" : "i");

/* "64% in", said the way the other mod says it for a county in the same box: whole per cent, tenths from 99
   up, and 100 only when everything is in (kept free of the page, so it can be tested). */
const reportingText = counted => {
    const share = Math.max(0, Number(counted) || 0);
    if(share >= 0.9995) return "100% in";
    const percent = Math.min(100, 100 * share);
    return (percent >= 99 ? (Math.floor(Math.min(99.9, percent) * 10) / 10).toFixed(1) : String(Math.round(percent))) + "% in";
};

const fillTip = districtNumber => {
    if(!current || !current.table) return false;
    const row = current.table.districts[districtNumber - 1];
    const line = current.lines[districtNumber - 1];
    if(!row || !borrow()) return false;
    const entries = document.getElementById(ENTRIES_ID);
    const turnout = document.getElementById(TURNOUT_ID);
    document.querySelectorAll("#" + TOOLTIP_ID + " [" + MINE + "]").forEach(node => node.remove());

    turnout.className = "state-turnout bm-turnout-has-office";
    turnout.style.setProperty("display", "flex");
    entries.style.removeProperty("display");
    [["bm-turnout-office", officeName(current.type).toUpperCase() + " · BY DISTRICT"], ["bm-turnout-rate", current.stateId + "-" + districtNumber]].forEach(([className, text]) => {
        const span = document.createElement("span");
        span.className = className;
        span.setAttribute(MINE, "");
        span.textContent = text;
        turnout.appendChild(span);
    });

    const order = current.table.cands.map((cand, index) => index).filter(index => row.votes[index] > 0 || current.table.cands.length <= 4).sort((a, b) => row.votes[b] - row.votes[a] || a - b);
    const extras = [];
    if(line && line.total > 0 && order.length > 1) extras.push("Margin: " + number(row.votes[order[0]] - row.votes[order[1]]) + " (" + (100 * (row.votes[order[0]] - row.votes[order[1]]) / row.total).toFixed(2) + "%)");
    const house = current.house ? current.house[districtNumber - 1] : null;
    if(house && house.text) extras.push(house.text);
    if(house && house.line && line) {
        const gap = bydistrict.ahead(line, house.line);
        if(gap !== null && Math.abs(gap) >= 0.0005) extras.push((gap > 0 ? "D+" : "R+") + (100 * Math.abs(gap)).toFixed(1) + " vs. House race");
    }
    const makeup = current.makeup ? current.makeup[districtNumber - 1] : null;
    if(makeup !== null && makeup !== undefined) extras.push("Make-up" + (current.era === "previous" ? " then" : "") + ": " + marginText(makeup));
    if(current.era === "previous") extras.push("Districts of " + current.year + (current.until ? " (until " + current.until + ")" : ""));
    if(current.oldLines) extras.push("Counted in today's lines");
    const reporting = reportingText(current.live ? row.counted : 1);
    const info = "<td class=\"stateCell\" rowspan=\"" + (order.length + 1) + "\" style=\"text-align: left; vertical-align: top;\"><div class=\"state-info\" style=\"margin:0; padding:0; text-align: left;\">"
        + "<div class=\"state-name\">" + escapeHtml(current.stateId + "-" + districtNumber) + "</div><div class=\"state-electors\"></div><div class=\"state-reporting\">" + reporting + "</div>"
        + "<div class=\"state-extras\" style=\"margin-top: 6px; display: grid; gap: 4px;\">" + extras.map(text => "<div class=\"state-difference\" style=\"font-size: 12px; opacity: 0.85; display: block;\">" + escapeHtml(text) + "</div>").join("") + "</div></div></td>";
    const rows = order.map((index, position) => {
        const cand = current.table.cands[index];
        return "<tr>" + (position === 0 ? info : "")
            + "<td class=\"cellCandidate\"><span class=\"candidate-wrapper bm-candidate-name-wrapper\"><span class=\"bm-candidate-name-text\">" + escapeHtml(lastName(cand.name)) + "</span></span></td>"
            + "<td class=\"party-" + partyClass(cand) + "\"><div class=\"letter-party-" + partyClass(cand) + "\">" + escapeHtml(cand.party) + "</div></td>"
            + "<td class=\"cellVotes\">" + number(row.votes[index]) + "</td>"
            + "<td class=\"cellPct\"><span class=\"bm-pct-value\">" + (row.total > 0 ? (100 * row.votes[index] / row.total).toFixed(2) : "0.00") + "%</span></td></tr>";
    });
    const table = document.createElement("table");
    table.className = "bm-table-results bm-general-results-table bm-general-results-table-" + TABLE_CLASS[current.type];
    table.setAttribute(MINE, "");
    table.innerHTML = "<colgroup><col style=\"width: 132px;\"><col style=\"width: auto;\"><col style=\"width: 56px;\"><col style=\"width: 96px;\"><col style=\"width: 72px;\"></colgroup>"
        + "<thead><tr><th class=\"thState\">District</th><th>Candidate</th><th style=\"text-align: center;\">Party</th><th style=\"text-align: right;\">Votes</th><th style=\"text-align: right;\">Pct.</th></tr></thead>"
        + "<tbody>" + rows.join("") + "<tr class=\"bm-total-reported-row\"><td class=\"bm-total-reported-label\">Total reported</td><td class=\"bm-total-reported-empty\"></td><td class=\"bm-total-reported-value\">" + number(row.total) + "</td><td class=\"bm-total-reported-empty\"></td></tr></tbody>";
    entries.appendChild(table);
    filled = current.key + "|" + districtNumber;
    return true;
};

const placeTip = event => {
    const tip = document.getElementById(TOOLTIP_ID);
    if(!tip) return;
    if(tip.style.getPropertyValue("display") !== "flex" || tip.style.getPropertyPriority("display") !== "important") tip.style.setProperty("display", "flex", "important");
    const box = tip.getBoundingClientRect();
    let left = event.clientX + 18, top = event.clientY + 18;
    if(left + box.width > window.innerWidth - 8) left = Math.max(8, event.clientX - box.width - 18);
    if(top + box.height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - box.height - 8);
    if(tip.style.left !== left + "px") tip.style.left = left + "px";
    if(tip.style.top !== top + "px") tip.style.top = top + "px";
};

/* ---------- keeping the box ---------- */

/* What to do with the box, given what lies under the pointer (kept free of the page, so it can be tested):
     "show"   a district is under the pointer: its numbers go in the box, whatever the box holds or wherever
              it has got to (put away at an update, filled with a county's numbers, never shown yet);
     "hide"   no district is under it, and the box holds a district's numbers: they are taken out;
     "leave"  no district is under it and the box is not ours to touch.
   given: { on (the button), layer (the districts are on the map), under (district number or null),
            ours (the box holds a district's numbers, or a district counts as hovered) } */
const boxPlan = given => {
    if(!given || !given.on || !given.layer) return given && given.ours ? "hide" : "leave";
    if(given.under !== null && given.under !== undefined) return "show";
    return given.ours ? "hide" : "leave";
};

/* The pane under the districts, as a rectangle around everything the other mod has drawn of the state, with
   room to spare (also free of the page): from that picture's bounding box { x, y, width, height }. */
const paneOver = box => {
    if(!box || !(box.width > 0) || !(box.height > 0)) return null;
    const room = Math.max(6, 0.04 * Math.max(box.width, box.height));
    return { x: box.x - room, y: box.y - room, width: box.width + 2 * room, height: box.height + 2 * room };
};

/* Which district lies under a point of the window, if the pointer there would reach it (the other mod's city
   names, drawn above the layer, let the pointer through; a panel, a button or the box itself does not). */
const districtAt = point => {
    const layer = current && current.layer;
    if(!point || !layer || !layer.isConnected || typeof document.elementFromPoint !== "function") return null;
    const top = document.elementFromPoint(point.x, point.y);
    if(!top || !top.dataset || !top.dataset.district || !layer.contains(top)) return null;
    return Number(top.dataset.district);
};

/* Put the box where the pointer rests – or take ours out of it, if the pointer is no longer on a district.
   Called after every look at the page and whenever somebody else changes how the box is shown. */
const keepTip = () => {
    const layer = current && current.layer && current.layer.isConnected ? current.layer : null;
    /* (While a button is held the map is being dragged about, and the box stays out of the way.) */
    const under = layer && pointer && !pointer.held ? districtAt(pointer) : null;
    const plan = boxPlan({ on, layer: Boolean(layer), under, ours: hovered !== null || Boolean(borrowed) });
    if(plan === "hide") { hideTip(); return; }
    if(plan !== "show") return;
    const tip = document.getElementById(TOOLTIP_ID);
    /* Still there, still right? Then there is nothing to do (this is looked at several times a second). */
    const intact = tip && borrowed && hovered === under && filled === current.key + "|" + under
        && tip.style.getPropertyValue("display") === "flex" && Boolean(tip.querySelector("table[" + MINE + "]")) && !theirsShown();
    if(!intact) {
        if(!fillTip(under)) return;
        hovered = under;
    }
    placeTip({ clientX: pointer.x, clientY: pointer.y });
};

/* Where the pointer is, kept while the button is on (a pointer at rest sends nothing; see the top of the file). */
const onPointerMove = event => { pointer = { x: event.clientX, y: event.clientY, held: Boolean(event.buttons) }; };
const onPointerOut = event => {
    if(event.relatedTarget) return;               // only when it leaves the window altogether
    pointer = null;
    if(hovered !== null || borrowed) hideTip();
};
/* A button let go (a drag of the map is over), or the wheel turned (the map has grown or shrunk under the
   pointer): what lies under the pointer may have changed without the pointer moving. Look when the other mod
   has done its part. */
const onPointerSettled = event => {
    if(pointer && event.type === "mouseup") pointer = { x: event.clientX, y: event.clientY, held: Boolean(event.buttons) };
    if(!current || !current.layer) return;
    const look = () => { try { if(on && current && current.layer) keepTip(); } catch(error) { /* the box is the other mod's */ } if(tipObserver) tipObserver.takeRecords(); };
    if(typeof requestAnimationFrame === "function") requestAnimationFrame(look); else setTimeout(look, 0);
};
const track = wanted => {
    if(wanted === tracking || typeof document === "undefined") return;
    tracking = wanted;
    if(wanted) {
        document.addEventListener("mousemove", onPointerMove, true);
        document.addEventListener("mouseout", onPointerOut, true);
        document.addEventListener("mouseup", onPointerSettled, true);
        document.addEventListener("wheel", onPointerSettled, { capture: true, passive: true });
    } else {
        document.removeEventListener("mousemove", onPointerMove, true);
        document.removeEventListener("mouseout", onPointerOut, true);
        document.removeEventListener("mouseup", onPointerSettled, true);
        document.removeEventListener("wheel", onPointerSettled, { capture: true });
        pointer = null;
    }
};

/* Watch how the box is shown. When the other mod puts it away (at every update of the count), or shows a
   county in it, while the pointer rests on a district, ours is put back at once – in the same turn of the
   page, before anything is painted. */
const watchTip = () => {
    if(typeof MutationObserver === "undefined") return;
    const tip = document.getElementById(TOOLTIP_ID);
    if(!tip || (tipObserved === tip && tipObserver)) return;
    if(tipObserver) tipObserver.disconnect();
    tipObserver = new MutationObserver(() => {
        try { if(on && current && current.layer) keepTip(); } catch(error) { /* the box is the other mod's: if it has changed, leave it be */ }
        /* What we just did to the box is not news. */
        if(tipObserver) tipObserver.takeRecords();
    });
    tipObserver.observe(tip, { attributes: true, attributeFilter: ["style"] });
    tipObserved = tip;
};
const unwatchTip = () => {
    if(tipObserver) tipObserver.disconnect();
    tipObserver = null;
    tipObserved = null;
};

/* ---------- the layer ---------- */

const removeLayer = () => {
    const layer = document.getElementById(LAYER_ID);
    if(layer) layer.remove();
    hideTip();
    unwatchTip();
    if(current) current.layer = null;
};

/* The other mod brings a county to the front when the pointer enters it: it attaches the county again after
   everything else in the picture, and its city names after that. A county that got that far would lie on top
   of the districts – so the layer is kept where it belongs, above every county and just below the names. */
const keepOnTop = () => {
    const layer = current && current.layer;
    const group = layer ? layer.parentNode : null;
    if(!group) return;
    const cities = Array.from(group.children).find(node => node.getAttribute && node.getAttribute("id") === "cities") || null;
    if(layer.nextElementSibling === cities) return;
    if(cities) group.insertBefore(layer, cities); else group.appendChild(layer);
};

/* The House race of each district, for the results box: on election night as it stands, afterwards as it ended. */
const houseLines = (stateId, count, year) => {
    const out = [];
    const night = hooks.night();
    const records = live() ? [] : hooks.records().filter(record => record.office === "usHouse" && record.stateId === stateId && record.year === year);
    for(let district = 1; district <= count; district += 1) {
        let entry = null;
        try {
            if(live() && night) {
                const race = night.raceFor("usHouse", stateId, district);
                const cands = race && Array.isArray(race.cands) ? race.cands : null;
                if(cands && cands.length) {
                    /* The desk's own board for the race: the game only keeps the tab that is open up to date. */
                    const board = night.board(race, hooks.env.time());
                    /* (A candidate is named with their own party, as everywhere else: an independent is "(I)"
                       whichever party they caucus with, on the night and after it.) */
                    const list = bydistrict.candidatesOf({ cands }).map((cand, index) => ({ name: cand.name, party: cand.party, side: cand.side, votes: Number(board.reported[index]) || 0 })).sort((a, b) => b.votes - a.votes);
                    const total = list.reduce((sum, cand) => sum + cand.votes, 0);
                    const dem = list.find(cand => cand.side === "D"), rep = list.find(cand => cand.side === "R");
                    const margin = dem && rep && total > 0 ? (dem.votes - rep.votes) / total : null;
                    const share = board.counted;
                    entry = { line: share >= 0.3 ? { margin, leaderSide: total > 0 ? list[0].side : null } : null,
                        text: total > 0 ? "House: " + lastName(list[0].name) + " (" + list[0].party + ")" + (list.length > 1 ? " +" + (100 * (list[0].votes - list[1].votes) / total).toFixed(1) : "") + ", " + reportingText(share) : "House: no votes yet" };
                }
            } else {
                const record = records.find(item => item.district === district);
                if(record) {
                    const line = bydistrict.houseLine(record);
                    entry = { line, text: "House: " + lastName(line.winner) + " (" + line.winnerParty + ")" + (record.cands.length > 1 ? " +" + (100 * line.lead).toFixed(1) : " unopposed") };
                }
            }
        } catch(error) { entry = null; }
        out.push(entry);
    }
    return out;
};

const colourOf = (line, mode) => {
    if(!line || !(line.total > 0) || !line.leaderSide) return mapkit.NO_DATA;
    const cand = current.table.cands[line.leader];
    const side = cand.party === "D" ? "D" : cand.party === "R" ? "R" : cand.side === "D" ? "ID" : cand.side === "R" ? "IR" : "I";
    if(mode !== "winner" && BAND_SHADES[side] && countiesBanded(current.svg)) return BAND_SHADES[side][bandOf(line.lead)];
    return mode === "winner" ? mapkit.partyColour(side) : mapkit.marginColour(side, line.lead || 0);
};

const paint = () => {
    if(!current || !current.layer) return;
    const mode = current.svg.dataset.bmCountyMapMode === "winner" ? "winner" : "margin";
    current.layer.querySelectorAll("path[data-district]").forEach(path => {
        const fill = colourOf(current.lines[Number(path.dataset.district) - 1], mode);
        if(path.getAttribute("fill") !== fill) path.setAttribute("fill", fill);
    });
};

/* Count the race on screen by district (again, if the count has moved on). */
const count = () => {
    const atlas = hooks.atlas();
    const race = raceOf(current.type, current.stateId);
    if(!atlas || !race) { current.table = null; return false; }
    const onNight = live();
    const isLive = onNight && !decided();
    /* A decided race has its county results on file in the ledger, and with them its count by district:
       the one the Districts page shows too. */
    let entry = null;
    if(!isLive && !foreignOffice(current.type)) { try { entry = ledger.entryForRace(hooks.ledger(), current.type, race); } catch(error) { entry = null; } }
    /* The election on screen: tonight's, or (on the Elections page) the last one held for this office here. */
    let year = hooks.env.year();
    if(entry) year = entry.y;
    else if(!onNight) {
        const held = hooks.records().filter(record => record.office === current.type && record.stateId === current.stateId && !record.baseline).map(record => record.year);
        if(held.length) year = Math.max(...held);
    }
    /* … and the map it was held on. A result belongs to the lines of its day: an election from before the
       last redistricting is shown in the districts as they were then (which is also where its House races
       were). Only when those lines are no longer on file is it counted within today's instead. */
    const held = isLive ? "current" : atlas.linesAt(current.stateId, year);
    const era = held === "previous" ? "previous" : "current";
    /* (Whose race it is belongs to the key: the governor's tab can hold another office's race for the same
       state, with as many candidates.) */
    const who = (foreignOffice(current.type) || "") + ":" + String((race.cands[0] && (race.cands[0].id !== undefined ? race.cands[0].id : race.cands[0].name)) || "");
    const key = current.stateId + "|" + current.type + "|" + who + "|" + (isLive ? hooks.env.time() : "final") + "|" + race.cands.length + "|" + year + "|" + era;
    if(current.key === key && current.table) return true;
    /* How far each county's count has got: the game keeps a cursor per county in its schedule for the state. */
    let steps = null;
    if(isLive) {
        const schedules = hooks.env.get("allStElectData");
        const schedule = Array.isArray(schedules) ? schedules.find(item => item && String(item.id || "").toUpperCase() === current.stateId) : null;
        steps = new Map(schedule && Array.isArray(schedule.counties) ? schedule.counties.map(county => [county.name, Number(county.indx) || 0]) : []);
    }
    const table = isLive ? bydistrict.fromGameRace(atlas, current.stateId, race, true, steps, era) : bydistrict.raceByDistrict(atlas, current.stateId, race, entry, era);
    if(!table) { current.table = null; return false; }
    current.key = key;
    current.live = isLive;
    current.table = table;
    current.lines = table.districts.map((row, index) => bydistrict.lineOf(table, index));
    current.year = year;
    current.era = era;
    current.until = era === "previous" ? ((atlas.spanOf(current.stateId, "previous") || {}).until || null) : null;
    /* Held on lines that are gone: counted within today's, and its House races (fought elsewhere) left out. */
    current.oldLines = !isLive && held === null;
    current.house = current.oldLines ? null : houseLines(current.stateId, table.districts.length, year);
    current.makeup = atlas.makeupOf(current.stateId, era).map(item => item.lean);
    return true;
};

const buildLayer = () => {
    const atlas = hooks.atlas();
    const shown = atlas.view(current.stateId, current.era);
    const first = current.svg.querySelector(".better-maps-state-path");
    const group = first ? first.parentNode : null;
    current.single = Boolean(shown && shown.districts.length < 2);
    if(!shown || !group || shown.districts.length < 2) return false;
    current.layerEra = current.era;
    const inverse = svgTools.invert(shown.frame);
    if(!linedUp(current.svg, shown, inverse)) return false;
    const layer = document.createElementNS(SVG, "g");
    layer.setAttribute("id", LAYER_ID);
    /* Under the districts, a pane over the whole picture of the state: it shows nothing and takes the pointer
       wherever no district does (the half-pixel of county outline along the state's border, a sliver of
       coast), so that no county underneath ever hears from the pointer while the districts are on. It is
       in the other mod's own measure; the districts above it are in ours. */
    let pane = null;
    try { pane = paneOver(group.getBBox()); } catch(error) { pane = null; }
    if(pane) {
        const rect = document.createElementNS(SVG, "rect");
        rect.setAttribute("class", "dd-layer-pane");
        ["x", "y", "width", "height"].forEach(name => rect.setAttribute(name, pane[name]));
        rect.setAttribute("fill", "none");
        rect.setAttribute("stroke", "none");
        rect.setAttribute("pointer-events", "all");
        layer.appendChild(rect);
    }
    const shapes = document.createElementNS(SVG, "g");
    shapes.setAttribute("class", "dd-layer-shapes");
    shapes.setAttribute("transform", "matrix(" + inverse.join(" ") + ")");
    layer.appendChild(shapes);
    /* The shapes carry the colour; the lines between them are drawn once, on top (a border belongs to two
       districts, and stroking both shapes would draw it twice). */
    shown.districts.forEach(district => {
        const path = document.createElementNS(SVG, "path");
        path.setAttribute("d", district.d);
        path.setAttribute("fill-rule", "evenodd");
        path.setAttribute("data-district", district.number);
        path.setAttribute("class", "dd-layer-district");
        path.setAttribute("stroke", "none");
        path.style.cursor = "pointer";
        path.addEventListener("mousemove", event => {
            pointer = { x: event.clientX, y: event.clientY, held: Boolean(event.buttons) };
            /* A button held down is the map being dragged: the box stays out of the way until it is let go. */
            if(pointer.held) { if(hovered !== null || borrowed) hideTip(); return; }
            if(hovered !== district.number || filled !== current.key + "|" + district.number || theirsShown()) {
                if(!fillTip(district.number)) return;
                hovered = district.number;
            }
            placeTip(event);
            /* (Moving the box along with the pointer is our doing: nothing for the watch on the box to look into.) */
            if(tipObserver) tipObserver.takeRecords();
        });
        /* Leaving for another district is no reason to put the box away and take it out again: the next
           district's own move fills it. Only a pointer that has left the districts hides it. */
        path.addEventListener("mouseleave", event => {
            const next = event.relatedTarget;
            if(next && next.dataset && next.dataset.district && layer.contains(next)) return;
            hideTip();
        });
        path.addEventListener("click", event => {
            event.stopPropagation();
            hideTip();
            /* (The Districts page keeps the three offices the game counts by county; another mod's office
               opens the district itself.) */
            try { hooks.env.playClick(); hooks.openDistricts(foreignOffice(current.type) ? { stateId: current.stateId, district: district.number } : { stateId: current.stateId, district: district.number, show: current.type, year: current.year }); } catch(error) { /* the page is optional */ }
        });
        shapes.appendChild(path);
    });
    const lines = document.createElementNS(SVG, "path");
    lines.setAttribute("d", shown.lines.districts);
    lines.setAttribute("class", "dd-layer-lines");
    lines.setAttribute("fill", "none");
    lines.setAttribute("stroke", "#ffffff");
    lines.setAttribute("stroke-width", "1.4");
    lines.setAttribute("stroke-linejoin", "round");
    lines.setAttribute("stroke-linecap", "round");
    lines.setAttribute("pointer-events", "none");
    shapes.appendChild(lines);
    const cities = Array.from(group.children).find(node => node.getAttribute && node.getAttribute("id") === "cities");
    if(cities) group.insertBefore(layer, cities); else group.appendChild(layer);
    current.layer = layer;
    return true;
};

/* ---------- the button ---------- */

/* Make the button look like the other mod's and sit after them. Their group is laid out in one of two ways –
   a single column (Winner, Margin), or, once precincts are offered, a grid with Precincts on the left – and it
   changes from one to the other while the page is open, so this is gone through every time we look. Nothing
   of theirs is changed: only our own button is styled, and it is only ever added at the end. */
const dress = (button, controls) => {
    const model = controls.querySelector("button[data-map-mode=\"winner\"]") || controls.querySelector("button[data-map-mode]:not(#" + PRECINCTS_ID + ")");
    if(!model || !visible(model)) return false;
    const precincts = controls.querySelector("#" + PRECINCTS_ID);
    const grid = controls.classList.contains("bm-has-precincts") && precincts && visible(precincts);
    const look = LOOK.map(property => model.style.getPropertyValue(property)).join("|");
    if(button.dataset.ddLook !== look) {
        LOOK.forEach(property => {
            const value = model.style.getPropertyValue(property);
            if(value) button.style.setProperty(property, value); else button.style.removeProperty(property);
        });
        button.dataset.ddLook = look;
    }
    const set = (property, value, priority) => {
        if(button.style.getPropertyValue(property) !== value || button.style.getPropertyPriority(property) !== (priority || "")) button.style.setProperty(property, value, priority || "");
    };
    const clear = property => { if(button.style.getPropertyValue(property)) button.style.removeProperty(property); };
    if(grid) {
        /* Their grid: Precincts top left, Winner and Margin (and a third, some nights) on the right. Ours goes
           under Precincts, as wide as it is. */
        const taken = controls.querySelector("[data-map-mode=\"flip-counties\"]");
        const rect = precincts.getBoundingClientRect();
        set("grid-column", "1");
        set("grid-row", taken ? "3" : "2");
        if(rect.width > 0) set("width", Math.round(rect.width * 100) / 100 + "px", "important");
        set("margin", "0px 0px 0px " + (getComputedStyle(precincts).marginLeft || "0px"), "important");
    } else {
        const rect = model.getBoundingClientRect();
        clear("grid-column");
        clear("grid-row");
        clear("margin");
        if(rect.width > 0) set("width", Math.round(rect.width * 100) / 100 + "px", "important");
    }
    if(controls.lastElementChild !== button) controls.appendChild(button);
    return true;
};

const ensureButton = found => {
    const controls = document.getElementById(CONTROLS_ID);
    if(!controls || !found.host.contains(controls) || !visible(controls)) return null;
    let button = document.getElementById(BUTTON_ID);
    if(button && button.parentNode !== controls) { button.remove(); button = null; }
    if(!button) {
        button = document.createElement("button");
        button.type = "button";
        button.id = BUTTON_ID;
        button.textContent = "Districts";
        button.title = "By congressional district";
        button.addEventListener("click", event => {
            event.preventDefault(); event.stopPropagation();
            try { hooks.env.playClick(); } catch(error) { /* sound is optional */ }
            on = !on;
            sync();
        });
    }
    if(!dress(button, controls)) { button.remove(); return null; }
    return button;
};

const setButton = (button, active) => {
    if(button.classList.contains("bm-primary-county-view-active") !== active) button.classList.toggle("bm-primary-county-view-active", active);
    if(button.getAttribute("aria-pressed") !== (active ? "true" : "false")) button.setAttribute("aria-pressed", active ? "true" : "false");
};

/* ---------- keeping up with the other mod ---------- */

/* It redraws its map and rebuilds its buttons whenever it likes. Watch the map's holder for that – parts
   added or taken away, and the two attributes that say which view is on – and look again at once. (County
   colours change through `style`, which is not watched: a count in progress does not set this off.)
   "At once" is meant: the first look comes in the same turn of the page as the change, so that a map newly
   drawn is never left bare under the pointer (a county that hears from the pointer shows its own box and
   comes to the front). That look may catch the other mod half-way through its drawing, so it gives nothing
   up; a second look, when the page has settled, has the last word. */
const watch = found => {
    if(typeof MutationObserver === "undefined") return;
    if(observed === found.host) return;
    if(observer) observer.disconnect();
    observer = new MutationObserver(records => {
        /* (Only parts added or taken away call for the first look; a change of view, or of zoom, can wait a frame.) */
        if(on && records.some(record => record.type === "childList")) sync(true);
        if(scheduled) return;
        scheduled = true;
        const run = () => { scheduled = false; sync(); };
        if(typeof requestAnimationFrame === "function") requestAnimationFrame(run); else setTimeout(run, 0);
    });
    observer.observe(found.host, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "data-bm-county-map-mode"] });
    observed = found.host;
};
const unwatch = () => {
    if(observer) observer.disconnect();
    observer = null;
    observed = null;
};

/* `early`: a first look, taken the moment the other mod changes its map (see `watch`). */
function sync(early) {
    try {
        /* Where the pointer is matters for as long as the button is on (see "Keeping the box"). */
        track(on);
        const atlas = hooks.atlas();
        const found = hooks.settings.get("districtMaps") !== false && atlas && atlas.ready() ? findMap() : null;
        const usable = found && atlas.has(found.stateId) && atlas.seats(found.stateId) >= 2 && raceOf(found.type, found.stateId);
        if(!usable) {
            /* A map caught half-drawn is not a map gone: the second look decides. */
            if(early && current && current.layer) return;
            /* No statewide map on screen (or the other mod's precinct view is): nothing of ours stays behind. */
            const stray = document.getElementById(BUTTON_ID);
            if(stray) stray.remove();
            if(document.getElementById(LAYER_ID) || borrowed) removeLayer();
            current = null;
            if(!document.querySelector(HOST)) unwatch();
            return;
        }
        watch(found);
        const button = ensureButton(found);
        if(!button) { if(early) return; if(document.getElementById(LAYER_ID)) removeLayer(); return; }
        setButton(button, on);
        if(!current || current.svg !== found.svg || current.stateId !== found.stateId || current.type !== found.type) {
            removeLayer();
            current = { svg: found.svg, host: found.host, stateId: found.stateId, type: found.type, key: null, table: null, lines: [], layer: null };
        }
        if(!on) { if(current.layer || document.getElementById(LAYER_ID)) removeLayer(); return; }
        if(!count()) { removeLayer(); return; }
        /* The election on screen has changed to one held on the other map: draw that one. */
        if(current.layer && current.layerEra !== current.era) removeLayer();
        if(!current.layer || !current.layer.isConnected) {
            const stale = document.getElementById(LAYER_ID);
            if(stale) stale.remove();
            if(!buildLayer()) {
                if(early) return;
                on = false;
                track(false);
                setButton(button, false);
                button.title = current.single ? "One district at the time" : "No district lines for this map";
                return;
            }
            button.title = "By congressional district";
            /* Whatever county the other mod was showing in its box now lies under the districts. */
            if(!borrowed) quietTheirs();
        }
        keepOnTop();
        watchTip();
        paint();
        keepTip();
    } catch(error) {
        console.error("[Decision Desk] the districts layer failed", error);
        try { removeLayer(); } catch(inner) { /* nothing to remove */ }
    } finally {
        /* What we just did to the page is not news. */
        if(observer) observer.takeRecords();
        if(tipObserver) tipObserver.takeRecords();
    }
}

/* A click may open a state's map (that is how one is opened), and the other mod draws it a moment later, not
   in the same turn of the page. With the button on, look for it over the next few frames, so that the districts
   are on the new map well before the twice-a-second look below would get to it. */
const lookSoon = () => {
    const look = () => { if(on && (document.querySelector(HOST) || current)) sync(); };
    if(typeof requestAnimationFrame === "function") requestAnimationFrame(() => { look(); requestAnimationFrame(look); });
    [60, 160, 320].forEach(delay => setTimeout(look, delay));
};

const layer = {
    /* given: { atlas(), env, settings, night(), records(), ledger(), openDistricts(options) } */
    install(given) {
        Object.assign(hooks, given || {});
        if(timer !== null || typeof document === "undefined") return;
        /* The watch above catches the other mod's changes as they happen; looking twice a second as well
           catches a map that has only just appeared, and costs nothing while no state map is on screen. */
        timer = setInterval(() => { if(document.querySelector(HOST) || document.getElementById(BUTTON_ID) || current) sync(); }, 500);
        /* Opening the other mod's precinct view is leaving ours. (Listened for on the page, not on their
           button, so that nothing is ever attached to an element of theirs.) */
        document.addEventListener("click", event => {
            const target = event.target && event.target.closest ? event.target.closest("#" + PRECINCTS_ID) : null;
            if(target && on) { on = false; removeLayer(); track(false); return; }
            if(on) lookSoon();
        }, true);
    },
    /* Look again now (after a tick of election night, a redrawn map, a change of settings). */
    refresh: () => { if(typeof document !== "undefined" && (document.querySelector(HOST) || current)) sync(); },
    isOn: () => on,
    set: value => { on = Boolean(value); sync(); },
    /* (for the tests) */
    boxPlan, paneOver, reportingText
};

module.exports = layer;
