/* Decision Desk – game/mapdata.js
   Where the county maps are.

   Decision Desk draws its district maps on the county maps that Better Election Maps ships (one SVG file per
   state, in its data/counties folder). They are read from wherever that mod is installed, next to this one;
   nothing is copied, and nothing of that mod's is changed. Without those files there are no district maps –
   the rest of Decision Desk works as before.

   config.json may name another folder ("mapData": the folder that contains "counties"). */

"use strict";

const fs = require("fs");
const path = require("path");

/* The real file functions, kept before anything else in the mod wraps them. */
const readFileSync = fs.readFileSync.bind(fs);
const existsSync = fs.existsSync.bind(fs);
const readdirSync = fs.readdirSync.bind(fs);
const statSync = fs.statSync.bind(fs);

let folder;                                   // undefined = not looked for yet, null = not there
let colours = null;

/* A name inside a folder, whatever its capitals: a file system that tells "TX.svg" from "tx.svg" (Linux,
   outside Wine) would otherwise miss a file that Windows finds. */
const inside = (dir, name) => {
    const exact = path.join(dir, name);
    try {
        if(existsSync(exact)) return exact;
        const found = readdirSync(dir).find(entry => entry.toLowerCase() === name.toLowerCase());
        return found ? path.join(dir, found) : exact;
    } catch(error) { return exact; }
};

const hasCounties = dir => { try { const counties = inside(dir, "counties"); return existsSync(inside(counties, "tx.svg")) && existsSync(inside(counties, "ca.svg")); } catch(error) { return false; } };

/* Look for the county maps: the configured folder, Better Election Maps under its usual name, then any other
   mod folder that has them. `modDirectory` is Decision Desk's own folder. */
const locate = (modDirectory, configured) => {
    folder = null;
    colours = null;
    const mods = path.resolve(modDirectory, "..");
    const candidates = [];
    if(typeof configured === "string" && configured.trim()) candidates.push(path.resolve(modDirectory, configured.trim()));
    candidates.push(inside(inside(mods, "better-maps"), "data"));
    try { readdirSync(mods).forEach(name => candidates.push(inside(path.join(mods, name), "data"))); } catch(error) { /* no such folder */ }
    folder = candidates.find(hasCounties) || null;
    return folder;
};

const mapdata = {
    locate,
    folder: () => folder || null,
    available: () => Boolean(folder),

    /* A state's county map as text, or null. */
    countyFile(stateId) {
        if(!folder) return null;
        try {
            const file = inside(inside(folder, "counties"), String(stateId || "").toLowerCase() + ".svg");
            return existsSync(file) ? readFileSync(file, "utf8") : null;
        } catch(error) {
            return null;
        }
    },

    /* A state's House district map as Better Election Maps would show it: the first there is of
       <state-name>-house.svg (what its redistricting tool saves) and <st>-house.svg (what it ships) in its
       data/states-house folder. Returns { name, stamp (changes when the file does), read() → its text }, or
       null. The real file is read – not the map this mod may be answering that mod's requests with. */
    houseFile(stateId, stateName) {
        if(!folder) return null;
        const ids = [String(stateName || "").trim().toLowerCase().replace(/\s+/g, "-"), String(stateId || "").toLowerCase()].filter((id, index, list) => id && list.indexOf(id) === index);
        for(let k = 0; k < ids.length; k += 1) {
            try {
                const file = inside(inside(folder, "states-house"), ids[k] + "-house.svg");
                if(!existsSync(file)) continue;
                const info = statSync(file);
                if(!info.isFile() || !(info.size > 0)) continue;
                return { name: ids[k] + "-house.svg", stamp: info.size + "." + Math.round(info.mtimeMs), read: () => readFileSync(file, "utf8") };
            } catch(error) { /* the next name */ }
        }
        return null;
    },

    /* The party colours Better Election Maps is set to use (its config.json sits next to its data folder), as
       { D: { h, s, l }, R: {…}, I: { D, R, default } }; its defaults when the file cannot be read. */
    partyColours() {
        if(colours) return colours;
        colours = {
            D: { h: 205.2212, s: 96.5812, l: 45.8824 }, R: { h: 0, s: 72.5806, l: 51.3725 },
            I: { D: { h: 210, s: 50.6849, l: 71.3725 }, R: { h: 1.5584, s: 47.2393, l: 68.0392 }, default: { h: 0, s: 0, l: 80 } }
        };
        try {
            const parsed = folder ? JSON.parse(readFileSync(inside(path.join(folder, ".."), "config.json"), "utf8")) : null;
            const given = parsed && parsed.partyColours;
            const valid = colour => colour && [colour.h, colour.s, colour.l].every(Number.isFinite);
            if(given && valid(given.D)) colours.D = given.D;
            if(given && valid(given.R)) colours.R = given.R;
            if(given && given.I) ["D", "R", "default"].forEach(key => { if(valid(given.I[key])) colours.I[key] = given.I[key]; });
        } catch(error) { /* its defaults then */ }
        return colours;
    },

    /* The real file functions (compat/house-maps.js wraps the shared ones). */
    real: { readFileSync, existsSync }
};

module.exports = mapdata;
