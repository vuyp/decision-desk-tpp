/* Decision Desk – ui/find.js
   Narrowing a long list: a search field, a state, a party.

   A page makes one finder when it opens and puts its controls beside its own. They are the same elements
   every time the page is redrawn, so a redraw does not take the cursor out of the search field.

     const finder = find.create({ onText() – the words changed: redraw the list;
                                  onPick() – a state or a party was picked: redraw the page });
     finder.controls({ states: [[id, name]], party: true })   → the controls, as ".dd-control" elements
     finder.test({ text: ["Ann Lee", "FL-11", "Florida"], stateId: "FL" | states: ["FL", "GA"], side: "D" })
     finder.active()   is anything narrowed down?
     finder.input      the search field itself, for a page that wants nothing else of it (finder.know(ids) then
                       says which states are on its list)
     finder.reset()

   The words are looked for in everything an entry is known by, in any order, without regard to capitals or
   accents. Two letters that are a state on the list ("fl") mean that state. */

"use strict";

const { h, clear } = require("./dom.js");

const plain = value => String(value === null || value === undefined ? "" : value).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/* Is an entry among what is being looked for?
     query = { text, stateId ("all" or one), side ("all" | "D" | "R"), known (the list's state ids, lower case) }
     item  = { text: [what it is known by], stateId | states: [ids], side } */
const matches = (query, item) => {
    if(query.stateId !== "all" && !(item.stateId === query.stateId || (Array.isArray(item.states) && item.states.includes(query.stateId)))) return false;
    if(query.side !== "all" && item.side !== query.side) return false;
    const words = plain(query.text).split(" ").filter(Boolean);
    if(!words.length) return true;
    const where = (Array.isArray(item.states) ? item.states : [item.stateId]).map(id => String(id || "").toLowerCase());
    const hay = item.hay || (item.hay = plain((item.text || []).join(" | ")));
    return words.every(word => (word.length === 2 && query.known && query.known.has(word) ? where.includes(word) : hay.includes(word)));
};

/* given = { onText, onPick, click() (the game's click sound, if any) } */
const create = given => {
    const state = { text: "", stateId: "all", side: "all" };
    const sound = () => { if(typeof given.click === "function") given.click(); };
    let known = new Set();
    const input = h("input", { class: "dd-search", type: "search", spellcheck: "false", autocomplete: "off", "aria-label": "Search",
        oninput: event => { state.text = event.target.value; given.onText(); },
        /* (what is typed here is nobody else's shortcut; Escape empties the field) */
        onkeydown: event => {
            if(event.key !== "Escape") { event.stopPropagation(); return; }
            if(!input.value) return;
            input.value = ""; state.text = ""; given.onText();
            event.stopPropagation(); event.preventDefault();
        } });
    const select = h("select", { class: "dd-select", "aria-label": "State", onchange: event => { state.stateId = event.target.value; given.onPick(); } });
    const search = h("div", { class: "dd-control dd-control-find" }, h("label", null, "Search"), input);
    const place = h("div", { class: "dd-control" }, h("label", null, "State"), select);
    const party = h("div", { class: "dd-control" }, h("label", null, "Party"), h("div", { class: "dd-seg" }));

    /* The controls for a list. options: { states: [[id, name]] (a menu where there is more than one),
       party: offer the parties } */
    const controls = options => {
        const settings = options || {};
        const states = Array.isArray(settings.states) ? settings.states : [];
        known = new Set(states.map(item => String(item[0]).toLowerCase()));
        if(state.stateId !== "all" && !states.some(item => item[0] === state.stateId)) state.stateId = "all";
        const out = [search];
        if(input.value !== state.text) input.value = state.text;
        if(states.length > 1) {
            clear(select);
            [["all", "All"]].concat(states).forEach(([id, name]) => select.appendChild(h("option", { value: id, selected: id === state.stateId ? true : null }, name)));
            select.value = state.stateId;
            out.push(place);
        } else state.stateId = "all";
        if(settings.party) {
            const holder = clear(party.lastChild);
            [["all", "All"], ["D", "D"], ["R", "R"]].forEach(([key, label]) => holder.appendChild(h("button", { class: "dd-seg-item" + (key === state.side ? " dd-seg-on" : ""), onclick: () => { sound(); state.side = key; given.onPick(); } }, label)));
            out.push(party);
        } else state.side = "all";
        return out;
    };

    const test = item => matches({ text: state.text, stateId: state.stateId, side: state.side, known }, item);

    return {
        state, controls, test, input,
        active: () => Boolean(plain(state.text)) || state.stateId !== "all" || state.side !== "all",
        /* (for a list with no state menu: the states whose two letters mean the state) */
        know(ids) { known = new Set((ids || []).map(id => String(id).toLowerCase())); },
        reset() { state.text = ""; state.stateId = "all"; state.side = "all"; input.value = ""; },
        /* Escape in a search field with words in it empties it; the page is not closed. Returns true if it did. */
        escape(event) { if(event.target !== input || !input.value) return false; input.value = ""; state.text = ""; given.onText(); return true; },
        /* (a redraw moves the controls: whichever of them had the cursor has it again) */
        hold() { const held = [input, select].find(node => node === document.activeElement) || null; const range = held === input ? [input.selectionStart, input.selectionEnd] : null; return () => { if(!held || !held.isConnected) return; held.focus(); if(range) { try { input.setSelectionRange(range[0], range[1]); } catch(error) { /* not a text field any more */ } } }; }
    };
};

module.exports = { create, matches, plain };
