"use strict";
const {h, clear} = require("./dom");
const {el} = require("./mapkit");
const {states, bounds} = require("./rating-map.json");
const mapData = require("../game/mapdata");
const raters = require("../engine/raters");
const path = require("path");

const geometry = new WeakMap();
const empty = "var(--dd-ground-2)";
function colour(code) {
    if(code == null) return empty;
    if(code === 0) return "var(--dd-rating-toss)";
    const ink = code > 0 ? "var(--dd-dem)" : "var(--dd-rep)";
    return "color-mix(in srgb, " + ink + " " + [0,20,39,67,100][Math.abs(code)] + "%, var(--dd-ground))";
}
function shapeQueue(options, groups, changed) {
    const {atlas, cycle, held, env, office, focus} = options;
    let worker, timer, active = true;
    const views = new Map(), jobs = [];
    const stop = () => {
        active = false;
        clearTimeout(timer);
        if(worker) worker.terminate();
    };
    if(office !== "usHouse" || !atlas?.savedLines || !mapData.available()) return {views,stop};
    for(const [id, seats] of groups) {
        if(seats.length < 2 || !states[id] || focus && id !== focus) continue;
        const ledger = env.nation()?._executiveGlobalModData?.["decision-desk"]?.ledger;
        const source = (held && ledger?.houseMaps?.[ledger?.houseYears?.[cycle]?.[id]?.map]) || atlas.savedLines(id,cycle,!held);
        if(!source || source.plan.n !== seats.length) continue;
        const cached = geometry.get(source.plan);
        if(cached && cached.assign === source.plan.assign && cached.key === source.key && cached.spec === source.spec) {
            views.set(id, cached.shape);
        } else jobs.push({ id, ...source });
    }
    function next() {
        if(!active) return;
        clearTimeout(timer);
        while(jobs.length) {
            const job = jobs.shift();
            const {id,plan,key,spec} = job;
            const text = mapData.countyFile(id);
            const names = job.names || env.state(id)?.counties?.map(c=>String(c.name));
            if(!names?.length || !text || !spec.cells) continue;
            worker.onmessage = event => {
                const {id:answered, shape} = event.data;
                if(!active || id !== answered) return;
                if(shape) {
                    views.set(id,shape);
                    geometry.set(plan,{key, spec, assign:job.assign, shape});
                    changed(id);
                }
                next();
            };
            job.assign = plan.assign;
            worker.postMessage({id,text,key,names,n:plan.n,assign:job.assign,guide:states[id],
                spec:{pops:spec.pops,cells:names.map((_,i)=>Number(spec.cells[i])||1),v:spec.v,seats:spec.seats}});
            timer = setTimeout(stop,18000);
            return;
        }
        stop();
    }
    if(jobs.length) {
        try {
            const folder = path.basename(path.resolve(__dirname,"../.."));
            const url = new URL("modFiles/" + encodeURIComponent(folder) + "/src/ui/ratings-worker.js", document.baseURI);
            worker = new Worker(url.href);
            worker.onerror = stop;
            worker.onmessage = e => e.data.ready ? next() : stop();
            timer = setTimeout(stop,14000);
        } catch { stop(); }
    }
    return {views,stop};
}

const label = (seat, rater) => {
    const code = seat.ratings[rater.id];
    return code == null ? "Unrated" : raters.labelOf(rater, code);
};
function ratingsMap(options) {
    const {office, focus, rater, seats, onState, onRace, onRater, rated} = options;
    const groups = new Map();
    for(const seat of seats) {
        if(!groups.has(seat.stateId)) groups.set(seat.stateId, []);
        groups.get(seat.stateId).push(seat);
    }
    const house = office === "usHouse";
    const canvas = h("div",{class:"dd-rate-canvas"});
    const readout = h("div",{class:"dd-map-reading","aria-live":"polite"});
    const provider = h("select",{class:"dd-select","aria-label":"Map ratings",onchange:e=>onRater(e.target.value)},
        rated.map(item=>h("option",{value:item.id,selected:item.id===rater.id},item.name)));
    const top = h("div",{class:"dd-map-heading"},provider,focus && house ?
        h("button",{class:"dd-link",onclick:()=>onState(null)},"All states") : null);
    const legend = h("div",{class:"dd-map-key"}, [4,3,2,...(rater.id==="ie"?[1]:[]),0,...(rater.id==="ie"?[-1]:[]),-2,-3,-4].map(code=>
        h("span",{style:{background:colour(code),color:Math.abs(code)>=4?"var(--dd-ground)":null}},raters.labelOf(rater,code))));
    const box = h("section",{class:"dd-ratings-map"},top,canvas,legend,readout);
    const bag = shapeQueue(options,groups, id=>{
        if(house && focus === id) paint();
        else if(!focus && layers.has(id)) drawState(id,layers.get(id));
    });
    let visible = new Set(), selected = null;
    const layers = new Map();
    function info(seat) {
        if(!seat) return;
        const name = house ? seat.key : states[seat.stateId]?.n || seat.key;
        const who = (seat.cands||[]).slice(0,2).map(c=>c.name).join(" · ");
        readout.textContent = [name, label(seat,rater), who || (seat.open ? "Open seat" : seat.holder?.name)].filter(Boolean).join("   ·   ");
    }
    function action(node,seat,click) {
        node.setAttribute("role","button");
        node.setAttribute("aria-label",seat.key+" • "+label(seat,rater));
        node.setAttribute("data-seat",seat.key);
        node.setAttribute("tabindex",visible.has(seat.key)?"0":"-1");
        node.addEventListener("mouseenter",()=>info(seat));
        node.addEventListener("focus",()=>info(seat));
        node.addEventListener("click",click);
        node.addEventListener("keydown",e=>{if(e.key==="Enter" || e.key===" "){e.preventDefault();click();}});
    }
    function shapeLine(d,seat,click,origin) {
        const show=visible.has(seat.key);
        const node=el("path",{d, class:"dd-rated-area"+(selected===seat.key?" dd-map-picked":""), "fill-rule":"evenodd",
            fill:show?colour(seat.ratings[rater.id]):empty, "vector-effect":"non-scaling-stroke"});
        node.appendChild(el("title",{},seat.key+" · "+label(seat,rater)));
        action(node,seat,click);
        if(!show) node.classList.add("dd-rate-muted");
        if(origin) node.setAttribute("data-outline",origin);
        return node;
    }
    function drawState(id, layer) {
        layer.replaceChildren();
        const list=groups.get(id)||[], state=states[id], detail=bag.views.get(id);
        if(house && detail) {
            for(const seat of list) {
                const d = detail.overview[seat.district-1];
                if(d) layer.appendChild(shapeLine(d,seat,()=>onState(id,seat.key),"plan"));
            }
        } else if(list.length===1) {
            const row=list[0];
            layer.appendChild(shapeLine(state.d,row,()=>onRace(row.key),"state"));
        } else if(list.length) {
            // Each stripe represents one seat, until the saved outlines arrive.
            // No guessed district boundary is ever used for a click.
            const gradient=el("linearGradient",{id:"dd-bars-"+id});
            const byRate=list.slice().sort((x,y)=>(y.ratings[rater.id]||0)-(x.ratings[rater.id]||0));
            byRate.forEach((seat,i)=>{
                const c=visible.has(seat.key)?colour(seat.ratings[rater.id]):empty;
                for(const at of [i,i+1]) gradient.appendChild(el("stop",{offset:at/list.length,"stop-color":c}));
            });
            layer.appendChild(gradient);
            const node=el("path",{d:state.d,class:"dd-rated-area",fill:"url(#dd-bars-"+id+")","fill-rule":"evenodd"});
            const caption=state.n+" · "+list.length+" seats";
            node.appendChild(el("title",{},caption));
            node.setAttribute("role","button");
            node.setAttribute("aria-label",caption);
            node.setAttribute("tabindex","0");
            node.addEventListener("click",()=>onState(id));
            node.addEventListener("keydown",e=>{if(e.key==="Enter" || e.key===" "){e.preventDefault();onState(id)}});
            node.addEventListener("mouseenter",()=>{readout.textContent=caption});
            layer.appendChild(node);
        }
        layer.appendChild(el("path",{d:state.d,fill:list.length?"none":"var(--dd-ground-2)",class:"dd-rate-outline","fill-rule":"evenodd","vector-effect":"non-scaling-stroke"}));
    }

    function paint() {
        layers.clear();
        clear(canvas);
        const state = focus && house ? states[focus] : null;
        const detail = state && bag.views.get(focus);
        const [x,y,w,hgt] = detail?.bounds || (state ? state.b : bounds);
        const pad = Math.max(w,hgt)*.013;
        const svg = el("svg", {viewBox:[x-pad,y-pad,w+pad*2,hgt+pad*2].join(" "),class:"dd-rating-usa",
            role:"group","aria-label":rater.name+" • "+(state?state.n:"United States")});
        if(state && !detail && groups.get(focus)?.length>1) {
            const grid=h("div",{class:"dd-seat-tiles"});
            for(const seat of groups.get(focus)) {
                if(!visible.has(seat.key))continue;
                const btn=h("button",{class:"dd-btn",style:{borderBottom:"0.35em solid "+colour(seat.ratings[rater.id])},
                    onclick:()=>onRace(seat.key),onmouseenter:()=>info(seat),onfocus:()=>info(seat)},seat.key);
                btn.title=label(seat,rater);
                grid.appendChild(btn);
            }
            canvas.appendChild(grid);
            return;
        }
        if(detail) {
            for(const seat of groups.get(focus)) {
                const d=detail.paths[seat.district-1];
                if(d) svg.appendChild(shapeLine(d,seat,()=>onRace(seat.key),"district"));
            }
        } else {
            for(const id of state?[focus]:Object.keys(states)) {
                const g=el("g",{"data-state":id});
                layers.set(id,g);
                svg.appendChild(g);
                drawState(id,g);
            }
        }
        canvas.appendChild(svg);
    }
    function update(rows, pick) {
        visible=new Set(rows.map(x=>x.key));
        selected=pick;
        paint();
        readout.textContent="";
        info(rows.find(s=>s.key===selected) || rows.find(s=>s.ratings[rater.id]===0) || rows[0]);
    }
    return {box,update,stop:bag.stop};
}

module.exports={ratingsMap};
