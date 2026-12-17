/* Decision Desk – ui/mapkit.js
   Colours and a small map widget for the district maps.

   The colours are Better Election Maps' own: its party colours (read from its config.json, so a player who
   changed them there sees the same colours here) and its scale from pale to deep as a margin grows. A
   district coloured here looks like a county coloured there. */

"use strict";

const mapdata = require("../game/mapdata.js");

const SVG = "http://www.w3.org/2000/svg";
const NO_DATA = "#cccccc";

/* Better Election Maps' margin scale (lightness and saturation against the margin, 0–1). */
const SATURATION = [[0, 0.78], [0.001, 0.80], [0.005, 0.84], [0.01, 0.87], [0.03, 0.91], [0.05, 0.94], [0.10, 0.98], [0.15, 0.99], [0.20, 1], [0.30, 1.02], [0.45, 1.04], [0.60, 1.06], [0.75, 1.07], [0.90, 1.08], [1, 1.09]];
const LIGHTNESS = [[0, 90], [0.001, 84], [0.005, 75], [0.01, 73], [0.03, 70], [0.05, 66], [0.10, 61], [0.15, 57], [0.20, 50], [0.30, 44], [0.45, 40], [0.60, 37], [0.75, 34], [0.90, 30], [1, 26]];
const ramp = (margin, table) => {
    const value = Math.min(1, Math.max(0, Math.abs(Number(margin) || 0)));
    for(let index = 1; index < table.length; index += 1) {
        if(value > table[index][0]) continue;
        const [low, from] = table[index - 1], [high, to] = table[index];
        return from + (to - from) * (high === low ? 1 : (value - low) / (high - low));
    }
    return table[table.length - 1][1];
};
const text = colour => "hsl(" + colour.h + ", " + colour.s + "%, " + colour.l + "%)";

/* The base colour of a side: "D", "R", or an independent ("ID"/"IR" by caucus, "O"/"I" otherwise). */
const base = side => {
    const colours = mapdata.partyColours();
    if(side === "D") return colours.D;
    if(side === "R") return colours.R;
    if(side === "ID") return colours.I.D;
    if(side === "IR") return colours.I.R;
    return colours.I.default;
};
const partyColour = side => text(base(side));
/* A side's colour for a margin (a share, 0–1): pale when close, deep when not. */
const marginColour = (side, margin) => {
    const colour = base(side);
    return text({ h: colour.h, s: Math.min(100, colour.s * ramp(margin, SATURATION)), l: ramp(margin, LIGHTNESS) });
};
/* A two-sided value (positive = Democratic) on the same scale; `stretch` makes small values visible. */
const tiltColour = (value, stretch) => (value === null || value === undefined || !Number.isFinite(value) ? NO_DATA : marginColour(value >= 0 ? "D" : "R", Math.abs(value) * (stretch || 1)));

const el = (tag, attrs, ...children) => {
    const node = document.createElementNS(SVG, tag);
    Object.keys(attrs || {}).forEach(key => { if(attrs[key] !== null && attrs[key] !== undefined) node.setAttribute(key, String(attrs[key])); });
    children.forEach(child => { if(child !== null && child !== undefined) node.appendChild(typeof child === "string" ? document.createTextNode(child) : child); });
    return node;
};

/* A district map that can be zoomed and dragged.
     view         atlas.view()'s result
     fill         district number → colour
     label        district number → text for the box shown while the pointer is over the district (the first
                  line is its heading; further lines follow a line break)
     onPick       called with a district number when one is clicked (null for the background)
     selected     a district number to outline, or null
     overlay      optional path data to draw dashed on top (where the lines ran before)
     highlight    optional path data to pick out (a county's part of a district)
     window       optional part of the map to start on ([x, y, width, height], as window() gives it)
     hint         optional words for the corner of the map (how to use it)
   Returns { node, setFills(fill, label), setSelected(number), setHighlight(d), focus(number), window() }. */
const districtMap = ({ view, fill, label, onPick, selected, overlay, highlight, window: start, hint }) => {
    const box = view.viewBox;
    const pad = 6;
    const full = [box[0] - pad, box[1] - pad, box[2] + 2 * pad, box[3] + 2 * pad];
    let window_ = Array.isArray(start) && start.length === 4 && start.every(Number.isFinite) && start[2] > 0 && start[3] > 0 ? start.slice() : full.slice();
    const svg = el("svg", { class: "dd-map-svg", viewBox: full.join(" "), preserveAspectRatio: "xMidYMid meet", "stroke-linejoin": "round", "stroke-linecap": "round" });
    const shapes = new Map();
    const districts = el("g", { class: "dd-map-districts" });
    let labelOf = label || (number => view.stateId + "-" + number);
    let drag = null, dragged = false;

    /* The box that follows the pointer. It lives inside the map's own frame and keeps clear of its edges. */
    const tip = document.createElement("div");
    tip.className = "dd-map-tip";
    tip.style.display = "none";
    let tipFor = null;
    const hideTip = () => { tipFor = null; tip.style.display = "none"; };
    const showTip = (event, number) => {
        if(drag && dragged) { hideTip(); return; }
        if(tipFor !== number) {
            tipFor = number;
            while(tip.firstChild) tip.removeChild(tip.firstChild);
            String(labelOf(number) || "").split("\n").forEach((line, index) => {
                const row = document.createElement("div");
                row.className = index === 0 ? "dd-map-tip-head" : "dd-map-tip-line";
                row.textContent = line;
                tip.appendChild(row);
            });
        }
        tip.style.display = "block";
        const frame = svg.getBoundingClientRect();
        const width = tip.offsetWidth, height = tip.offsetHeight;
        let left = event.clientX - frame.left + 16, top = event.clientY - frame.top + 16;
        if(left + width > frame.width - 6) left = Math.max(6, event.clientX - frame.left - width - 12);
        if(top + height > frame.height - 6) top = Math.max(6, event.clientY - frame.top - height - 12);
        tip.style.left = left + "px";
        tip.style.top = top + "px";
    };

    view.districts.forEach(district => {
        const path = el("path", { d: district.d, "fill-rule": "evenodd", class: "dd-map-district", "data-district": district.number, fill: fill(district.number) });
        path.addEventListener("click", event => { event.stopPropagation(); if(!dragged && onPick) onPick(district.number); });
        path.addEventListener("mousemove", event => showTip(event, district.number));
        path.addEventListener("mouseleave", hideTip);
        shapes.set(district.number, { path });
        districts.appendChild(path);
    });
    /* Lines are drawn from path data that has every border once (two districts share a border, and a border
       drawn twice is twice as heavy – or, dashed, a mess). */
    const counties = el("g", { class: "dd-map-counties" }, el("path", { d: view.lines.counties }));
    const lines = el("g", { class: "dd-map-lines" }, el("path", { d: view.lines.districts }));
    const before = el("g", { class: "dd-map-before" }, overlay ? el("path", { d: overlay }) : null);
    const chosen = el("path", { class: "dd-map-selected", "fill-rule": "evenodd", d: "" });
    const marked = el("path", { class: "dd-map-highlight", "fill-rule": "evenodd", d: highlight || "" });
    const cities = el("g", { class: "dd-map-cities" });
    const cityNodes = (view.cities || []).map(city => {
        const dot = el("circle", { cx: city.x, cy: city.y, r: 2.2, class: "dd-map-city-dot" });
        const name = el("text", { x: city.x + 4, y: city.y + 2, class: "dd-map-city-name" }, city.name);
        const group = el("g", { class: "dd-map-city dd-map-city-" + city.level }, dot, name);
        cities.appendChild(group);
        return { city, group, dot, name };
    });
    svg.appendChild(districts); svg.appendChild(counties); svg.appendChild(lines); svg.appendChild(before); svg.appendChild(marked); svg.appendChild(chosen); svg.appendChild(cities);

    /* Labels and dots keep their size on screen; smaller towns appear as the map is zoomed in. A name that
       would run off the right-hand side of what is shown is written to the left of its dot instead, and so
       is a name that would run into a bigger city's (Fort Worth, beside Dallas). A town whose name fits on
       neither side waits for a closer look. */
    const refresh = () => {
        svg.setAttribute("viewBox", window_.join(" "));
        const zoom = full[2] / window_[2];
        const unit = (1 / zoom) * (box[2] / 620);
        const edge = window_[0] + window_[2];
        const size = 11.5 * unit;
        const taken = [];
        const clear = area => !taken.some(other => area.x0 < other.x1 && area.x1 > other.x0 && area.y0 < other.y1 && area.y1 > other.y0);
        cityNodes.slice().sort((a, b) => a.city.level - b.city.level).forEach(({ city, group, dot, name }) => {
            const width = String(city.name).length * size * 0.6;
            const areaOf = left => ({ x0: left ? city.x - 5 * unit - width : city.x + 5 * unit, x1: left ? city.x - 5 * unit : city.x + 5 * unit + width, y0: city.y + 4 * unit - size, y1: city.y + 4 * unit + 0.3 * size });
            const mark = { x0: city.x - 3.5 * unit, x1: city.x + 3.5 * unit, y0: city.y - 3.5 * unit, y1: city.y + 3.5 * unit };
            let shown = city.level === 1 || (city.level === 2 && zoom >= 1.8) || zoom >= 3.2;
            let flip = city.x + 5 * unit + width > edge - 2 * unit && city.x < edge;
            if(shown && !(clear(areaOf(flip)) && clear(mark))) {
                const other = !flip && city.x - 5 * unit - width > window_[0] + 2 * unit;      // room on the left
                if(other && clear(areaOf(true)) && clear(mark)) flip = true;
                else shown = false;
            }
            group.style.display = shown ? "" : "none";
            if(!shown) return;
            taken.push(areaOf(flip), mark);
            dot.setAttribute("r", 2.6 * unit);
            name.setAttribute("font-size", size);
            name.setAttribute("text-anchor", flip ? "end" : "start");
            name.setAttribute("x", flip ? city.x - 5 * unit : city.x + 5 * unit);
            name.setAttribute("y", city.y + 4 * unit);
            name.setAttribute("stroke-width", 2.6 * unit);
        });
    };
    const zoomAt = (factor, cx, cy) => {
        const width = Math.min(full[2], Math.max(full[2] / 24, window_[2] / factor));
        const scale = width / window_[2];
        const x = cx - (cx - window_[0]) * scale, y = cy - (cy - window_[1]) * scale;
        window_ = [x, y, width, window_[3] * scale];
        clampWindow();
        refresh();
    };
    const clampWindow = () => {
        window_[0] = Math.min(full[0] + full[2] - window_[2] * 0.25, Math.max(full[0] - window_[2] * 0.75, window_[0]));
        window_[1] = Math.min(full[1] + full[3] - window_[3] * 0.25, Math.max(full[1] - window_[3] * 0.75, window_[1]));
    };
    const toMap = event => {
        const rect = svg.getBoundingClientRect();
        /* The picture is fitted inside the element ("meet"): work out where it actually sits. */
        const scale = Math.min(rect.width / window_[2], rect.height / window_[3]) || 1;
        const left = rect.left + (rect.width - window_[2] * scale) / 2, top = rect.top + (rect.height - window_[3] * scale) / 2;
        return [window_[0] + (event.clientX - left) / scale, window_[1] + (event.clientY - top) / scale, scale];
    };
    svg.addEventListener("wheel", event => {
        event.preventDefault();
        hideTip();
        const at = toMap(event);
        zoomAt(event.deltaY < 0 ? 1.25 : 0.8, at[0], at[1]);
    }, { passive: false });
    svg.addEventListener("mousedown", event => { if(event.button === 0) { drag = { x: event.clientX, y: event.clientY, origin: window_.slice(), scale: toMap(event)[2] }; dragged = false; } });
    const move = event => {
        if(!drag) return;
        const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
        if(Math.abs(dx) + Math.abs(dy) > 4) dragged = true;
        if(!dragged) return;
        hideTip();
        window_[0] = drag.origin[0] - dx / drag.scale; window_[1] = drag.origin[1] - dy / drag.scale;
        clampWindow();
        refresh();
    };
    const up = () => { drag = null; setTimeout(() => { dragged = false; }, 0); };
    svg.addEventListener("mousemove", move);
    svg.addEventListener("mouseup", up);
    svg.addEventListener("mouseleave", () => { up(); hideTip(); });
    svg.addEventListener("click", () => { if(!dragged && onPick) onPick(null); });

    const button = (textContent, title, action) => {
        const node = document.createElement("button");
        node.className = "dd-map-zoom";
        node.type = "button";
        node.textContent = textContent;
        node.title = title;
        node.setAttribute("aria-label", title);
        node.addEventListener("click", event => { event.stopPropagation(); action(); });
        return node;
    };
    const controls = document.createElement("div");
    controls.className = "dd-map-controls";
    controls.appendChild(button("+", "Zoom in", () => zoomAt(1.5, window_[0] + window_[2] / 2, window_[1] + window_[3] / 2)));
    controls.appendChild(button("−", "Zoom out", () => zoomAt(1 / 1.5, window_[0] + window_[2] / 2, window_[1] + window_[3] / 2)));
    controls.appendChild(button("Reset", "Show the whole state", () => { window_ = full.slice(); refresh(); }));
    const node = document.createElement("div");
    node.className = "dd-map";
    node.appendChild(svg);
    if(hint) {
        const words = document.createElement("div");
        words.className = "dd-map-hint";
        words.textContent = hint;
        node.appendChild(words);
    }
    node.appendChild(controls);
    node.appendChild(tip);

    const api = {
        node,
        setFills(next, nextLabel) {
            shapes.forEach((shape, number) => { shape.path.setAttribute("fill", next(number)); });
            if(nextLabel) { labelOf = nextLabel; hideTip(); }
        },
        /* The part of the map on show (to open the next map on the same part). */
        window: () => window_.slice(),
        setSelected(number) {
            const district = view.districts.find(item => item.number === number);
            chosen.setAttribute("d", district ? district.d : "");
        },
        setHighlight(d) { marked.setAttribute("d", d || ""); },
        /* Bring a district into view. */
        focus(number) {
            const shape = shapes.get(number);
            if(!shape || typeof shape.path.getBBox !== "function") return;
            try {
                const bounds = shape.path.getBBox();
                const size = Math.min(full[2], Math.max(bounds.width, bounds.height * full[2] / full[3]) * 2.4, full[2]);
                if(size >= full[2] * 0.85) { window_ = full.slice(); refresh(); return; }
                window_ = [bounds.x + bounds.width / 2 - size / 2, bounds.y + bounds.height / 2 - size * full[3] / full[2] / 2, size, size * full[3] / full[2]];
                clampWindow();
                refresh();
            } catch(error) { /* not laid out yet */ }
        }
    };
    api.setSelected(selected === undefined ? null : selected);
    clampWindow();
    refresh();
    return api;
};

/* A legend strip for a margin scale: [{ colour, label }]. */
const legend = items => {
    const node = document.createElement("div");
    node.className = "dd-map-legend";
    items.forEach(item => {
        const entry = document.createElement("span");
        entry.className = "dd-map-legend-item";
        const swatch = document.createElement("i");
        swatch.style.background = item.colour;
        entry.appendChild(swatch);
        entry.appendChild(document.createTextNode(item.label));
        node.appendChild(entry);
    });
    return node;
};

module.exports = { partyColour, marginColour, tiltColour, districtMap, legend, NO_DATA, el };
