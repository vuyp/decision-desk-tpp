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
const { ratingsMap } = require("./ratings-map");
/* How many weeks a move stays marked in the table. */
const FRESH_WEEKS = 4;

const view = { root: null, hooks: {}, finder: null, draw: null, chart:null, state: { cycle:null, office:null, all:false, changes:false, scope:"office", service:"all", rater:"cook", oldest:false, focus:null } };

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

const keyOf = value => value == null ? "" : String(value);
function filing(office, cycle, held) {
    const own = keyOf(env.playerId());
    if(!own || held || office === "president") return () => false;
    const player = env.get("player");
    const active = cycle === env.year() ? player?.[130] : null;
    const declared = typeof active === "string" && !["", "none"].includes(active) ? active : null;
    return seat => {
        // A current member may be retiring, running for a different office,
        // or have lost a primary. Prefer the actual ballot in all three cases.
        if(["usHouse","usSenate","governor","president"].includes(declared) && declared!==office)return false;
        if(seat.cands?.length) return seat.cands.some(c => keyOf(c.id) === own);
        if(declared !== office || env.playerStateId() !== seat.stateId) return false;
        return office !== "usHouse" || env.playerDistrict() === seat.district;
    };
}
function describeSeat(seat, office, own) {
    const holder = seat.holder;
    if(office === "president") return {status:"", field:[]};
    const left = holder && keyOf(holder.id) === own && env.get("player")?.[130];
    const vacating = left && left !== "none" && left !== office;
    const field = (seat.cands || []).map(c => ({...c, incumbent:c.incumbent ||
        !!(holder && keyOf(c.id) && keyOf(holder.id) === keyOf(c.id))}));
    let status="";
    if(field.length) {
        if(!field.some(c=>c.incumbent)) status="Open seat";
    } else if(seat.open || vacating) status="Open seat";
    return {status, field};
}

const whoCell = (office, seat, own) => {
    if(office === "president") {
        const votes = weightOf(office, seat);
        return h("td", { class:"dd-dim" }, votes ? votes+" electoral votes" : "");
    }
    const {status,field} = describeSeat(seat,office,own);
    const badge = label => h("span",{class:"dd-seat-note"},label);
    const person = (cand, current) => h("span",{class:"dd-candidate-line"},
        h("span",{class:"dd-mark "+sideClass(cand.independent?"O":cand.party)}),
        h(cand.incumbent?"strong":"span",null,cand.name),
        cand.incumbent ? badge("Inc.") : current ? badge("Holds seat") : null);
    if(!field.length) return h("td",null,status ? badge(status) : null,
        seat.holder && !status ? person(seat.holder,true) : seat.holder ? h("span",{class:"dd-dim"},seat.holder.name) : null);
    const order=c=>c.independent?2:c.party==="D"?0:c.party==="R"?1:2;
    const people=field.slice().sort((a,b)=>order(a)-order(b) || +b.incumbent-+a.incumbent);
    const important=c=>c.incumbent || (own && keyOf(c.id)===own);
    const shown=people.filter((c,i)=>i<2 || important(c));
    return h("td",{title:people.map(c=>c.name+(c.incumbent?" (incumbent)":"")).join(" · ")},
        h("div",{class:"dd-field"},status ? badge(status) : null,
            shown.map(c=>person(c,false)),
            field.length===1 ? h("span",{class:"dd-dim"},"Unopposed") : null,
            field.length>shown.length ? h("span",{class:"dd-dim"},"+"+(field.length-shown.length)) : null));
};

function movesPanel({found, office, keep, state, onRace}) {
    const controls=h("div",{class:"dd-log-tools"});
    const head=h("div",{class:"dd-map-heading"},h("strong",null,"Rating changes"),controls);
    const list=h("div",{class:"dd-move-list"});
    const footer=h("div",{class:"dd-log-nav"});
    const host=h("div",{class:"dd-log"},head,list,footer);
    const index=new Map();
    for(const [key, group] of Object.entries(found.offices)) {
        for(const seat of group.seats) index.set(key+"|"+seat.key,seat);
    }
    let start=0;
    const batch=24;
    const select=(title,choices,value,action)=>{
        const box=h("select",{class:"dd-select","aria-label":title,onchange:e=>{start=0;action(e.target.value);draw()}},
            choices.map(([id,name])=>h("option",{value:id,selected:value===id},name)));
        controls.appendChild(box);
    };
    select("Change history",[["office",OFFICE_LABELS[office]],["all","All offices"]],state.scope,x=>state.scope=x);
    select("Rating service",[["all","All raters"],...raters.RATERS.map(r=>[r.id,r.short])],state.service,x=>state.service=x);
    const sort=h("button",{class:"dd-link",onclick:()=>{state.oldest=!state.oldest;start=0;draw()}});
    const jump=(value,word,disabled)=>h("button",{class:"dd-btn",disabled,onclick:()=>{start=value;draw()}},word);
    function draw() {
        const moves=found.log.filter(item=>{
            if(state.scope!=="all" && item.office!==office || state.service!=="all" && item.rater!==state.service)return false;
            const seat=index.get(item.office+"|"+item.key);
            return keep(seat || {key:item.key, stateId:item.key.split("-")[0]});
        });
        if(!state.oldest)moves.reverse();
        if(start>=moves.length)start=0;
        clear(list);
        clear(footer);
        host.dataset.changes=String(moves.length);
        if(!moves.length){list.appendChild(h("p",{class:"dd-empty"},"No rating changes."));return}
        const rows=moves.slice(start,start+batch).map(item=>{
            const rater=raters.raterOf(item.rater);
            const seat=index.get(item.office+"|"+item.key);
            const note=item.office==="usHouse"?item.key:item.key+" "+(item.office==="governor"?"Gov":OFFICE_LABELS[item.office]);
            return h("tr",{dataset:{move:item.key}},
                h("td",{class:"dd-dim"},weekText(item.stamp)),
                h("td",null,rater.short),
                h("td",null,seat?h("button",{class:"dd-link",onclick:()=>onRace(item.key,item.office)},note):note),
                h("td",null,chip(rater,item.from),h("span",{class:"dd-moves-to","aria-label":"to"},"→"),chip(rater,item.to)));
        });
        list.appendChild(h("table",{class:"dd-table dd-moves"},h("tbody",null,rows)));
        list.scrollTop=0;
        sort.textContent=state.oldest?"Oldest first":"Newest first";
        footer.append(sort,h("span",null,(start+1)+"–"+(start+rows.length)+" of "+moves.length.toLocaleString()));
        if(moves.length>batch) footer.append(jump(start-batch,"Previous",!start),
            jump(start+batch,"Next",start+batch>=moves.length));
    }
    return {host, draw:()=>{start=0;draw()}};
}

function render() {
    if(!view.root) return;
    const refocus = view.finder.hold();
    view.chart?.stop();
    view.chart=null;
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
    const pick = (key,value) => {
        state[key]=value;state.all=false;state.focus=null;state.scope="office";view.finder.reset();render();
    };
    controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "Election"),
        h("select", { class: "dd-select", onchange: event => pick("cycle", Number(event.target.value)) }, cycles.map(cycle => h("option", { value: String(cycle), selected: cycle === state.cycle ? true : null }, String(cycle))))));
    if(!offices.length) { body.appendChild(h("div", { class: "dd-empty" }, h("p", null, h("strong", null, "No ratings yet.")))); return; }
    if(!offices.includes(state.office)) state.office = ["usSenate", "usHouse", "governor", "president"].find(office => offices.includes(office));
    const office = state.office;
    controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "Office"), segmented(offices.map(key => [key, OFFICE_LABELS[key]]), office, value => pick("office", value))));
    const data = found.offices[office];
    const rated = raters.RATERS.filter(rater => data.seats.some(seat => seat.ratings[rater.id] !== null));
    const isYours=filing(office,state.cycle,found.held);
    const own=found.held || state.cycle!==env.year() ? "" : keyOf(env.playerId());
    const competitive = seat => isYours(seat) || rated.some(rater => seat.ratings[rater.id] !== null && Math.abs(seat.ratings[rater.id]) < 4)
        || (found.held && rated.some(rater => seat.ratings[rater.id] !== null && seat.ratings[rater.id] !== 0 && raters.sideOf(seat.ratings[rater.id]) !== seat.won && (seat.won === "D" || seat.won === "R")));
    const some = data.seats.filter(competitive);
    const everything = state.all || some.length === data.seats.length;
    controls.appendChild(h("div",{class:"dd-control"},h("label",null,"View"),
        segmented([["races","Races"],["activity","Map & moves"]],state.changes?"activity":"races",v=>{
            state.changes=v==="activity";state.focus=null;body.scrollTop=0;render();
        })));
    if(!state.changes && some.length < data.seats.length) controls.appendChild(h("div", { class: "dd-control" }, h("label", null, "Show"),
        segmented([["some", "Competitive"], ["all", "All"]], state.all ? "all" : "some", value => { state.all = value === "all"; render(); })));
    /* Looking for a race: among all of them, whatever is shown otherwise. */
    const finder = view.finder;
    const statesOn = office === "usHouse" ? Array.from(new Set(data.seats.map(seat => seat.stateId))).map(id => [id, stateName(id)]).sort((a, b) => a[1].localeCompare(b[1])) : [];
    finder.controls({ states: statesOn, party: false }).forEach(node => controls.appendChild(node));
    const items = new Map();
    const keep = seat => {
        if(!items.has(seat)) items.set(seat, { text: [seat.key, stateName(seat.stateId), describeSeat(seat,office,own).status].concat((seat.cands || []).map(cand => cand.name), seat.holder ? [seat.holder.name] : []), stateId: seat.stateId });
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
                h("th", null, office === "president" ? "Electoral votes" : rows.some(seat => seat.cands?.length) ? "Candidates" : found.held ? "" : "Incumbent"),
                leans ? h("th", { class: "dd-num", title: "The seat alone, in an average year" }, "Lean") : null,
                rated.map(rater => h("th", null, rater.short)),
                polled ? h("th", { class: "dd-num" }, "Polls") : null,
                found.held ? h("th", null, "Won") : null)),
            h("tbody", null, rows.map(seat => h("tr", { dataset:{race:seat.key}, class: isYours(seat) || state.focus===seat.key ? "dd-row-you" : "" },
                h("td", null, h("strong", null, seatLabel(office, seat)), isYours(seat) ? h("span", { class: "dd-badge dd-badge-you" }, "you") : null),
                whoCell(office, seat, own),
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
    const chooseRace=(key,newOffice=office)=>{
        const seat=found.offices[newOffice]?.seats.find(s=>s.key===key);
        if(!seat)return;
        state.office=newOffice;
        state.changes=false;
        state.all=true;
        state.focus=key;
        finder.reset();
        if(newOffice==="usHouse")finder.state.stateId=seat.stateId;
        render();
        const hit=Array.from(body.querySelectorAll("tr[data-race]")).find(row=>row.dataset.race===key);
        hit?.scrollIntoView({block:"center"});
    };
    const onState=(id,key)=>{
        finder.state.stateId=id||"all";
        state.focus=key||null;
        state.all=true;
        render();
    };
    const history=movesPanel({found,office,keep,state,onRace:chooseRace});
    const provider=rated.find(r=>r.id===state.rater)||rated[0];
    const chart=ratingsMap({atlas:view.hooks.atlas?.(),env,cycle:state.cycle,held:found.held,office,
        focus:finder.state.stateId==="all"?null:finder.state.stateId, onRace:chooseRace,onState,
        rater:provider,rated,seats:data.seats,onRater:id=>{state.rater=id;render()}});
    view.chart=chart;
    const lower=h("div",{class:"dd-ratings-lower"},history.host,chart.box);
    body.appendChild(lower);
    view.draw=()=>{
        const pool=state.changes || everything || find.plain(finder.state.text)?data.seats:some;
        const rows=finder.active()?pool.filter(keep):pool;
        clear(holder);
        if(!state.changes)holder.appendChild(table());
        chart.update(rows,state.focus);
        history.draw();
    };
    view.draw();
    refocus();
}

const close = () => {
    if(!view.root) return;
    document.removeEventListener("keydown", onKey, true);
    view.chart?.stop();view.chart=null;view.draw=null;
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
    Object.assign(view.state,{all:false,changes:false,scope:"office",service:"all",oldest:false,focus:null,rater:"cook"});
    view.finder = find.create({ onText: () => { if(view.draw) view.draw(); }, onPick: () => render(), click: () => env.playClick() });
    view.root = h("div", { class: "dd-modal dd-root dd-rating-page", onmousedown: event => { if(event.target === view.root) close(); } },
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
