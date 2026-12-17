/* Decision Desk – compat/better-maps.js
   Two things for players who also run Better Election Maps:
     1. its hover results are kept honest when a race is called for a candidate who is behind (below);
     2. its hover results are kept quick, by taking the page that lies hidden behind the election-night
        screen out of its search for portraits (see "The page behind the screen", further down).

   1. THE PROJECTED WINNER

   Better Election Maps draws its own results box when the player hovers over a state. On election night it
   lists the candidates by the votes counted so far and – once the game's "projected" flag is set – marks the
   one at the top as the projected winner. That is always right in the base game, which only ever projects
   the candidate in the lead. A decision desk, like a real one, will sometimes call a race for a candidate who
   is still behind on the board (the ballots that are out are known to be theirs), and the leader on the board
   can change after a call too. In those moments the box put its tick, its colour and its FLIP badge on the
   wrong candidate, while the same mod's map – which reads the final result – showed the right one.

   This file corrects the box after it has been drawn: the tick, the highlight and the stripe above the box
   move to the candidate the race was actually called for, and the FLIP badge is worked out for that
   candidate. The order of the rows and every number stay exactly as Better Election Maps drew them.

   It only reads the other mod's page elements (by the ids and classes it has used since v0.5.0) and touches
   nothing unless every one of them is where it is expected; with a different version, or without the mod,
   it does nothing at all. */

"use strict";

const TOOLTIP_ID = "better-maps-tooltip";
const ENTRIES_ID = "better-maps-tooltip-entries";
const TITLE_ID = "better-maps-tooltip-title";
const LINE_ID = "better-maps-tooltip-win-line";
const MESSAGE_ID = "better-maps-tooltip-projectedwinner";
/* The class Better Election Maps gives its results table, by office. */
const TABLE_TYPES = { president: "president", ussenate: "usSenate", governor: "governor" };
const WINNER_CLASSES = ["winner-r", "winner-d", "winner-i", "winner-id", "winner-ir"];
const PROJECTED_FILL = "hsl(0, 0%, 95%)";
const SVG = "http://www.w3.org/2000/svg";

const hooks = { night: () => null, previousSide: () => null };
let observer = null;
let watched = null;
let busy = false;

const letter = value => String(value || "").trim().charAt(0).toUpperCase();
/* Which side a candidate stands for: their party, or for independents the party they caucus with. */
const sideOf = cand => {
    const party = letter(cand && cand.party);
    if(party === "D" || party === "R") return party;
    const caucus = letter(cand && (cand.caucus || cand.caucusParty));
    return caucus === "D" || caucus === "R" ? "I" + caucus : "I";
};
const blocOf = side => (side === "D" || side === "ID" ? "D" : side === "R" || side === "IR" ? "R" : "O");

/* The heart of it, kept free of the page so it can be tested: given the game's candidates for a race (each
   with `votes`, the final count, and `currentVotes`, the count so far), say which row of the box holds the
   projected winner and which row was marked instead.
   Returns null when the box is already right; otherwise { winner, order } where order is the candidates as
   the box lists them and winner is the candidate the race was called for. */
const misplaced = (cands, winnerIndex) => {
    if(!Array.isArray(cands) || cands.length < 2) return null;
    const winner = cands[winnerIndex];
    if(!winner) return null;
    /* The same ordering Better Election Maps uses (a stable sort on the votes counted so far). */
    const order = cands.slice().sort((a, b) => (Number(b.currentVotes) || 0) - (Number(a.currentVotes) || 0));
    if(order[0] === winner) return null;
    return { winner, order, row: order.indexOf(winner) };
};

const lastWord = text => { const parts = String(text || "").trim().split(/\s+/); return parts.length ? parts[parts.length - 1].toLowerCase() : ""; };

/* The box names a state in capitals; the night knows its states by id. Worked out once per night – the box
   is looked at every time anything in it changes, which is many times a second while its numbers roll. */
const namesByNight = new WeakMap();
const stateIdFor = (night, name) => {
    if(!night || !night.states || typeof night.states.forEach !== "function") return null;
    let names = namesByNight.get(night);
    if(!names) {
        names = new Map();
        night.states.forEach((state, id) => names.set(String((state && state.name) || id).toUpperCase(), String(id).toUpperCase()));
        namesByNight.set(night, names);
    }
    return names.get(String(name || "").trim().toUpperCase()) || null;
};

const tick = () => {
    const icon = document.createElementNS(SVG, "svg");
    icon.setAttribute("viewBox", "0 0 14 14");
    icon.setAttribute("stroke-width", "2");
    icon.setAttribute("aria-hidden", "true");
    icon.classList.add("winner-icon");
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("fill", "none");
    path.setAttribute("d", "M12,3.5l-6.81,7L2,7.8");
    icon.appendChild(path);
    return icon;
};

const flipBadge = () => {
    const badge = document.createElement("div");
    badge.className = "flipProjectedWinner";
    const icon = document.createElementNS(SVG, "svg");
    icon.setAttribute("viewBox", "0 0 14 14");
    icon.setAttribute("stroke-width", "2");
    icon.setAttribute("aria-hidden", "true");
    icon.classList.add("winner-iconFLIP");
    [["7", "2", "7", "12"], ["2", "7", "12", "7"]].forEach(([x1, y1, x2, y2]) => {
        const line = document.createElementNS(SVG, "line");
        line.setAttribute("x1", x1); line.setAttribute("y1", y1); line.setAttribute("x2", x2); line.setAttribute("y2", y2);
        icon.appendChild(line);
    });
    badge.appendChild(icon);
    badge.appendChild(document.createTextNode(" FLIP"));
    return badge;
};

/* The colour Better Election Maps gave a candidate: it notes it on the little portrait in their row. */
const colourOf = cell => {
    const avatar = cell.querySelector("[data-candidate-colour]");
    return avatar && avatar.dataset.candidateColour ? avatar.dataset.candidateColour : "";
};

const setProjected = (cell, on, side) => {
    const colour = colourOf(cell);
    const wrapper = cell.querySelector(".candidate-wrapper") || cell;
    WINNER_CLASSES.forEach(name => cell.classList.remove(name));
    Array.from(cell.querySelectorAll("svg.winner-icon")).forEach(icon => icon.remove());
    if(on) {
        cell.classList.add("winner-" + side.toLowerCase());
        if(colour) cell.style.setProperty("background-color", colour, "important");
        cell.style.setProperty("color", "#fff", "important");
        wrapper.appendChild(tick());
    } else {
        cell.style.removeProperty("background-color");
        cell.style.removeProperty("color");
    }
    Array.from(cell.querySelectorAll("[data-candidate-colour]")).forEach(avatar => {
        const fill = on ? PROJECTED_FILL : (avatar.dataset.candidateColour || "");
        avatar.classList.toggle("bm-candidate-avatar-projected", on);
        avatar.style.setProperty("--bm-candidate-avatar-fill", fill);
        avatar.style.backgroundColor = fill;
        avatar.dataset.avatarFill = fill;
        avatar.dataset.projected = on ? "true" : "false";
    });
    cell.dataset.ddProjected = on ? "1" : "0";
};

/* Look at the box as it stands and put it right if it needs it. */
const correct = () => {
    const entries = watched;
    const night = hooks.night();
    if(!entries || !entries.isConnected || !night) return;
    const table = entries.querySelector("table.bm-general-results-table");
    if(!table || !table.tBodies || !table.tBodies[0]) return;
    const typeClass = Array.from(table.classList).find(name => name.indexOf("bm-general-results-table-") === 0);
    const type = typeClass ? TABLE_TYPES[typeClass.slice("bm-general-results-table-".length)] : null;
    if(!type) return;
    /* A state's box is headed "State" and carries the state's name in capitals (a county's does neither). */
    const header = table.querySelector("th.thState");
    const title = table.querySelector(".state-name") || document.getElementById(TITLE_ID);
    if(!header || header.textContent.trim() !== "State" || !title) return;
    const stateId = stateIdFor(night, title.textContent);
    if(!stateId) return;
    const race = night.raceFor(type, stateId);
    if(!race || !race.analysis || race.native.pW !== true || night.masked.includes(race)) return;
    const found = misplaced(race.native.cands, race.native.cands.indexOf(race.cands[race.analysis.winner]));
    const rows = Array.from(table.tBodies[0].rows).filter(row => !row.classList.contains("bm-total-reported-row"));
    const cells = rows.map(row => row.querySelector("td.cellCandidate"));
    if(!found) return;
    if(rows.length !== found.order.length || cells.some(cell => !cell)) return;
    /* Be sure each row is who we think it is before touching anything. */
    const leaderCell = cells[0];
    const winnerCell = cells[found.row];
    const shown = cell => lastWord((cell.querySelector(".bm-candidate-name-text") || cell).textContent.replace(/[*✓]/g, ""));
    if(shown(winnerCell) !== lastWord(found.winner.name) || shown(leaderCell) !== lastWord(found.order[0].name)) return;
    /* Already put right (the box changes many times a second while its numbers roll)? */
    const portraits = (cell, on) => Array.from(cell.querySelectorAll("[data-candidate-colour]")).every(avatar => avatar.dataset.projected === (on ? "true" : "false"));
    const marked = winnerCell.dataset.ddProjected === "1" && Boolean(winnerCell.querySelector("svg.winner-icon")) && portraits(winnerCell, true);
    const clear = !leaderCell.querySelector("svg.winner-icon") && !WINNER_CLASSES.some(name => leaderCell.classList.contains(name)) && portraits(leaderCell, false);
    if(marked && clear) return;

    const side = sideOf(found.winner);
    setProjected(leaderCell, false, sideOf(found.order[0]));
    setProjected(winnerCell, true, side);

    /* The stripe along the top of the box takes the projected winner's colour. */
    const line = document.getElementById(LINE_ID);
    const colour = colourOf(winnerCell);
    if(line && colour && line.style.backgroundColor) line.style.backgroundColor = colour;

    /* FLIP: has the seat (or the state's electoral votes) changed sides? Worked out for the real winner. */
    const message = document.getElementById(MESSAGE_ID);
    if(message && message.style.display !== "none") {
        const holder = message.querySelector(".candidate-wrapper") || message;
        Array.from(message.querySelectorAll(".flipProjectedWinner")).forEach(node => node.remove());
        let previous = null;
        try { previous = hooks.previousSide(race, found.winner); } catch(error) { previous = null; }
        const now = blocOf(side);
        if((previous === "D" || previous === "R") && (now === "D" || now === "R") && previous !== now) holder.appendChild(flipBadge());
    }
};

const run = () => {
    if(busy) return;
    busy = true;
    try { correct(); } catch(error) { console.warn("[Decision Desk] could not adjust Better Election Maps' results box", error); }
    /* Our own changes are not news. */
    if(observer) observer.takeRecords();
    busy = false;
};

/* 2. THE PAGE BEHIND THE SCREEN

   Before it draws a candidate's portrait for its results box, Better Election Maps looks for one that is
   already on the page: it goes through every image and canvas in the document and reads the text around each
   one, eight levels up, looking for the candidate's name. The election-night screen is not the whole document.
   The game opens it on top of an ordinary page – by election week that is the results page of the player's
   own legislature, one portrait for every candidate – and that page stays where it is, fully laid out,
   underneath. With a 120-seat chamber there are some 250 portraits under there, and the search reads the
   text of the whole page several thousand times: the first time a state is hovered, its box takes one to two
   seconds to appear and the game stands still meanwhile. (It finds nothing for its trouble: the portraits
   under there are legislators, not the candidates in the box. It then draws its own, and remembers them –
   which is why only the first hover of each state is slow, and why the President tab, with the same two
   candidates in every state, never is.)

   The search skips any image that is not visible, and what is underneath cannot be seen: the screen is
   opaque and fills the window. So while the screen is up, the images under it are marked fully transparent.
   Nothing changes on screen, no text is touched (the other mod reads the page's text for other things too),
   and the search is left with the handful of images that can actually be seen.

   It is done with one rule in the stylesheet, which applies only while the game's election-night element is
   in the page – the game removes that element when the screen is closed, so the rule cannot outlive it – and
   only once the check below has confirmed that the screen really does hide everything behind it. */
const SCREEN_ID = "electNightDiv";
const BEHIND_ID = "firstContainDiv";
const COVERED_CLASS = "dd-night-covers-page";

/* Is `colour` (a computed CSS colour) fully opaque? */
const opaque = colour => {
    const match = /^rgba?\(([^)]+)\)$/.exec(String(colour || "").trim());
    if(!match) return false;
    const parts = match[1].split(/[\s,/]+/).filter(Boolean);
    return parts.length === 3 || (parts.length === 4 && Number(parts[3]) >= 1);
};

/* Does the election-night screen hide the page behind it completely? Pure, so it can be tested: it is given
   what was measured. { screen: { left, top, right, bottom }, window: { width, height }, style } */
const hidesPage = measured => {
    if(!measured || !measured.screen || !measured.window || !measured.style) return false;
    const { screen, style } = measured;
    return screen.left <= 0.5 && screen.top <= 0.5
        && screen.right >= measured.window.width - 0.5 && screen.bottom >= measured.window.height - 0.5
        && style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) >= 1
        && style.position === "fixed" && opaque(style.backgroundColor);
};

const coverPage = () => {
    if(typeof document === "undefined" || !document.documentElement) return false;
    const root = document.documentElement;
    let covered = false;
    try {
        const screen = document.getElementById(SCREEN_ID);
        const behind = document.getElementById(BEHIND_ID);
        if(screen && behind && document.getElementById(TOOLTIP_ID) && screen.parentElement === document.body && behind.parentElement === document.body && !behind.contains(screen)) {
            const rect = screen.getBoundingClientRect();
            covered = hidesPage({
                screen: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
                window: { width: window.innerWidth, height: window.innerHeight },
                style: window.getComputedStyle(screen)
            });
        }
    } catch(error) { covered = false; }
    root.classList.toggle(COVERED_CLASS, covered);
    return covered;
};

/* 3. A STATE, OPENED FROM A LIST

   Better Election Maps draws the night's map as shapes of its own, one per state ("<state>-state-path-live"),
   and a click on one opens the state. From a state's own map the game's way back to the country comes first. */
const liveShape = stateId => (typeof document === "undefined" || !stateId ? null : document.getElementById(String(stateId).toLowerCase() + "-state-path-live"));
const wayBack = () => { const button = typeof document === "undefined" ? null : document.getElementById("eNightReturnB"); return button && button.isConnected ? button : null; };
const press = element => element.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, view: window }));

const compat = {
    misplaced, sideOf, blocOf, hidesPage, stateIdFor,

    /* Can a state be opened on the night's map from here? */
    canOpenState(stateId) {
        try { return Boolean(liveShape(stateId)); } catch(error) { return false; }
    },
    /* Open it, as a click on the map does. Returns whether there was a shape to click. */
    openState(stateId) {
        try {
            if(!liveShape(stateId)) return false;
            const back = wayBack();
            if(!back) { press(liveShape(stateId)); return true; }
            press(back);
            let tries = 40;
            const look = () => {
                const shape = liveShape(stateId);
                if(shape && !wayBack()) { press(shape); return; }
                tries -= 1;
                if(tries > 0) setTimeout(look, 50);
            };
            look();
            return true;
        } catch(error) { return false; }
    },

    /* hooks: { night(): the running Night or null,
                previousSide(race, winner): "D" | "R" | null – who held the seat (or won the state) before } */
    install(given) {
        Object.assign(hooks, given || {});
    },

    /* See whether the election-night screen hides the page behind it, and say so to the stylesheet (called
       when a night opens and as it goes on; without the other mod, or with a screen that does not cover the
       window, the mark is taken away again). Returns whether the page is covered. */
    cover() {
        return coverPage();
    },

    /* Start watching the box (called whenever an election night opens; harmless if the other mod is absent). */
    watch() {
        coverPage();
        const entries = typeof document !== "undefined" ? document.getElementById(ENTRIES_ID) : null;
        if(!entries || typeof MutationObserver === "undefined") return false;
        if(entries === watched && observer) return true;
        if(observer) observer.disconnect();
        watched = entries;
        observer = new MutationObserver(run);
        /* Portraits are swapped in a moment after the rows are drawn, so changes below the rows matter too. */
        observer.observe(entries, { childList: true, subtree: true });
        return true;
    },

    /* The box is drawn from the game's data; when a call is made while it is on screen, look again. */
    refresh() {
        coverPage();
        if(watched) run();
    },

    stop() {
        if(observer) observer.disconnect();
        observer = null;
        watched = null;
        if(typeof document !== "undefined" && document.documentElement) document.documentElement.classList.remove(COVERED_CLASS);
    }
};

module.exports = compat;
