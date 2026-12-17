/* Decision Desk – compat/house-maps.js
   Better Election Maps' U.S. House pages, with the districts as they are now.

   When a state is opened on Better Election Maps' House page (on election night or on the Elections page) it
   draws the state's districts from a file of its own: data/states-house/<state>-house.svg, the real-world
   map of the early 2020s, one shape per district number. That picture never changes. The game's districts
   do: its own lists of counties are not that map to begin with, and every redistricting moves the lines
   again; when a state gains or loses a seat the file no longer has the right number of shapes and the page
   falls back to a grid of hexagons.

   Decision Desk keeps a map of the districts as they actually are (game/atlas.js). This file hands that map
   to Better Election Maps in place of its own, in the same form – so its House pages show the current
   districts, with everything else about them (colours, hover boxes, zoom) exactly as that mod made it.

   How: that mod asks the file system two things, "does <state>-house.svg exist?" and "read it". Both
   questions are answered here for exactly those file names, and for nothing else; every other file request,
   from any mod or the game, goes straight through to the real file system, untouched. If anything at all
   goes wrong the real answer is given. No file on disk is created or changed.

   Turned off with "districtMaps": false in config.json. */

"use strict";

const fs = require("fs");

const HOUSE_FILE = /[\\/]states-house[\\/]([a-z][a-z .'-]*?)-house\.svg$/i;

let installed = false;
let provider = null;                           // { codeFor(fileId) → "TX" | null, has(code), svg(code) }
let realExists = null, realRead = null;

/* Which state is a file request about? ("…/states-house/tx-house.svg" → "TX"; null for any other path.) */
const stateOf = file => {
    if(typeof file !== "string" || file.length > 600 || file.indexOf("states-house") === -1) return null;
    const match = HOUSE_FILE.exec(file);
    if(!match || !provider) return null;
    try { return provider.codeFor(match[1].toLowerCase()) || null; } catch(error) { return null; }
};

const houseMaps = {
    stateOf,

    /* given: { codeFor(fileId), has(stateId), svg(stateId) } */
    install(given) {
        provider = given || null;
        if(installed) return;
        installed = true;
        realExists = fs.existsSync;
        realRead = fs.readFileSync;
        fs.existsSync = function(file) {
            try {
                const stateId = stateOf(file);
                if(stateId && provider.has(stateId)) return true;
            } catch(error) { /* the real answer below */ }
            return realExists.apply(this, arguments);
        };
        fs.readFileSync = function(file, options) {
            try {
                const stateId = stateOf(file);
                if(stateId && provider.has(stateId)) {
                    const text = provider.svg(stateId);
                    if(typeof text === "string" && text.length) {
                        const encoding = typeof options === "string" ? options : options && options.encoding;
                        return encoding ? text : Buffer.from(text, "utf8");
                    }
                }
            } catch(error) { /* the real file below */ }
            return realRead.apply(this, arguments);
        };
    },

    uninstall() {
        if(!installed) return;
        fs.existsSync = realExists;
        fs.readFileSync = realRead;
        installed = false;
        provider = null;
    }
};

module.exports = houseMaps;
