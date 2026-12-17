/* Decision Desk – ui/dom.js
   Small helpers for building the interface without a framework. */

"use strict";

/* h("div", { class: "x", onclick: fn, style: { width: "3em" }, title: "…" }, child, "text", [more]) */
const h = (tag, props, ...children) => {
    const node = document.createElement(tag);
    if(props) {
        Object.keys(props).forEach(key => {
            const value = props[key];
            if(value === null || value === undefined || value === false) return;
            if(key === "class") node.className = value;
            else if(key === "style" && typeof value === "object") Object.assign(node.style, value);
            else if(key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value);
            else if(key === "dataset") Object.assign(node.dataset, value);
            else node.setAttribute(key, value === true ? "" : String(value));
        });
    }
    const append = child => {
        if(child === null || child === undefined || child === false) return;
        if(Array.isArray(child)) child.forEach(append);
        else node.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
    };
    children.forEach(append);
    return node;
};

/* A small drawn glyph, in the colour of the words beside it. With a `label` it is read out; without one it
   is decoration beside words that already say it. */
const ICONS = {
    tick: "M2.5 8.6l3.6 3.6L13.5 4",
    cross: "M3.5 3.5l9 9M12.5 3.5l-9 9",
    back: "M10 3.2L5.2 8l4.8 4.8"
};
const icon = (name, label) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "dd-icon");
    svg.setAttribute("viewBox", "0 0 16 16");
    if(label) { svg.setAttribute("role", "img"); svg.setAttribute("aria-label", label); }
    else svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", ICONS[name] || "");
    svg.appendChild(path);
    return svg;
};

const clear = node => {
    while(node.firstChild) node.removeChild(node.firstChild);
    return node;
};

const wholeNumber = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

const fmt = {
    int: value => wholeNumber.format(Math.round(Number(value) || 0)),

    /* 1234567 -> "1.23M", 45600 -> "46K" */
    compact: value => {
        const number = Math.abs(Number(value) || 0);
        if(number >= 1e6) return (number / 1e6).toFixed(number >= 1e7 ? 1 : 2).replace(/\.?0+$/, "") + "M";
        if(number >= 1e4) return Math.round(number / 1e3) + "K";
        if(number >= 1e3) return (number / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
        return String(Math.round(number));
    },

    /* 0.4567 -> "45.7%"; digits defaults to 1 */
    pct: (fraction, digits) => (100 * (Number(fraction) || 0)).toFixed(digits === undefined ? 1 : digits) + "%",

    /* "Estimated vote in": never claim 100% until it really is, never show 0% once something is in. */
    counted: fraction => {
        const value = Number(fraction) || 0;
        if(value <= 0) return "0%";
        if(value >= 0.9995) return "100%";
        if(value < 0.01) return "<1%";
        if(value > 0.99) return ">99%";
        return Math.round(value * 100) + "%";
    },

    /* A margin in points, labelled with whoever is ahead: (0.032, "D", "R") -> "D+3.2" */
    margin: (fraction, positiveLabel, negativeLabel, digits) => {
        const points = 100 * (Number(fraction) || 0);
        const places = digits === undefined ? 1 : digits;
        if(Math.abs(points) < Math.pow(10, -places) / 2) return "Even";
        return (points > 0 ? positiveLabel : negativeLabel) + "+" + Math.abs(points).toFixed(places);
    }
};

module.exports = { h, clear, fmt, icon };
