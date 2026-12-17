/* Decision Desk – engine/districts/overlay.js
   A district map somebody else drew, laid over a state's mesh.

   Better Election Maps shows a state's congressional districts from a map file: one shape per district,
   numbered, in the coordinates of the state's county map. It ships the real-life maps of the early 2020s,
   and its stand-alone redistricting tool writes files of the same kind for the districts of a game in
   progress. A player who would rather have those maps than the ones this mod draws can say so – and then
   everything this mod does by district (its own Districts pages, counting a statewide race by district)
   has to follow the lines of that file.

   That is done here. The file's shapes are painted onto the grid the state's mesh was built on, and every
   unit of the mesh goes to the district whose shape covers most of it. Whole counties come out exactly; a
   line that runs through a county is followed as closely as the county's cells allow.

   Pure: text and plain data in, plain data out. */

"use strict";

const svg = require("../geo/svg.js");
const { EMPTY, makeGrid, fillRings } = require("../geo/raster.js");

/* The districts of a map file: { viewBox, districts: [{ number, rings }] } in the order of their numbers.
   A shape's number is what the file says it is (data-district, as Better Election Maps and its tool write
   it), or the digits its id ends in. A district drawn as several shapes is all of them together. */
const readDistrictMap = source => {
    const text = String(source || "");
    const found = new Map();
    svg.walk(text, node => {
        if(node.tag !== "path" || !node.attrs.d) return;
        if(node.groups.some(group => group.tag === "defs" || group.tag === "clipPath" || group.tag === "mask")) return;
        const named = node.attrs["data-district"] !== undefined ? node.attrs["data-district"] : node.attrs["data-district-number"];
        const tail = /(\d+)\s*$/.exec(String(node.attrs.id || ""));
        const number = Number(named !== undefined && String(named).trim() !== "" ? named : tail ? tail[1] : NaN);
        if(!Number.isInteger(number) || number < 1 || number > 99) return;
        const rings = svg.parsePath(node.attrs.d).map(ring => ring.map(point => svg.apply(node.matrix, point))).filter(ring => ring.length >= 3);
        if(!rings.length) return;
        if(!found.has(number)) found.set(number, []);
        rings.forEach(ring => found.get(number).push(ring));
    });
    return { viewBox: svg.viewBoxOf(text), districts: Array.from(found.entries()).sort((a, b) => a[0] - b[0]).map(([number, rings]) => ({ number, rings })) };
};

/* Lay the districts of a map file over a mesh (one that still has its grid).
     map        what readDistrictMap returned
     districts  how many districts the state has: the file must number its shapes 1 … districts
   Returns { assign (district index per unit, -1 where no shape reaches), covered (the share of the state's
   land that lies inside some district's shape), sure (the share of the land whose unit went to the district
   that covers that very spot: how well the mesh can follow the file's lines) } – or null where the file
   cannot be this state's map: other numbers than the state's districts, or no grid to lay it on. */
const overlay = (mesh, map, districts) => {
    const grid = mesh && mesh.grid;
    if(!grid || !map || !Array.isArray(map.districts) || !(districts >= 1)) return null;
    if(map.districts.length !== districts || map.districts.some((district, index) => district.number !== index + 1)) return null;
    const { width, height, unitGrid, pad } = grid;
    /* The file's coordinates on the county map's: the same, unless the file frames the state differently. */
    const from = map.viewBox || mesh.viewBox, to = mesh.viewBox;
    const same = from.every((value, index) => Math.abs(value - to[index]) < 1e-6);
    const place = same ? point => point : point => [(point[0] - from[0]) / from[2] * to[2] + to[0], (point[1] - from[1]) / from[3] * to[3] + to[1]];
    const toGrid = point => { const at = place(point); return [(at[0] - to[0]) * mesh.scale + pad, (at[1] - to[1]) * mesh.scale + pad]; };
    const drawn = makeGrid(width, height);
    map.districts.forEach((district, index) => { fillRings(drawn, width, height, district.rings.map(ring => ring.map(toGrid)), index); });
    const count = mesh.units.length;
    const votes = new Int32Array(count * districts);
    let land = 0, inside = 0;
    for(let k = 0; k < unitGrid.length; k += 1) {
        const unit = unitGrid[k];
        if(unit === EMPTY) continue;
        land += 1;
        if(drawn[k] === EMPTY) continue;
        inside += 1;
        votes[unit * districts + drawn[k]] += 1;
    }
    const assign = new Int16Array(count).fill(-1);
    let agreed = 0;
    for(let unit = 0; unit < count; unit += 1) {
        let best = -1, most = 0;
        for(let district = 0; district < districts; district += 1) {
            const value = votes[unit * districts + district];
            if(value > most) { most = value; best = district; }
        }
        assign[unit] = best;
        agreed += most;
    }
    return { assign, covered: land > 0 ? inside / land : 0, sure: land > 0 ? agreed / land : 0 };
};

/* Units no shape reached (a sliver of coast, an island the file leaves out) join the neighbour they share the
   longest border with; whatever is still loose after that goes to district 1. In place; returns the count. */
const fillGaps = (mesh, assign) => {
    let filled = 0;
    for(let round = 0; round < assign.length; round += 1) {
        let changed = false, left = false;
        for(let unit = 0; unit < assign.length; unit += 1) {
            if(assign[unit] !== -1) continue;
            let best = -1, length = -1;
            mesh.links[unit].forEach(link => {
                const district = assign[link.to];
                if(district >= 0 && link.length > length) { length = link.length; best = district; }
            });
            if(best !== -1) { assign[unit] = best; changed = true; filled += 1; } else left = true;
        }
        if(!left) break;
        if(!changed) { for(let unit = 0; unit < assign.length; unit += 1) if(assign[unit] === -1) { assign[unit] = 0; filled += 1; } break; }
    }
    return filled;
};

/* How far a plan strays from the game's lists of counties per district: the share of the state's people who
   live where the plan has them in a district that the game does not list for their county. The game's lists
   say which districts a county is in (not who gets which part of it), and a map of the game's districts –
   the redistricting tool's, say – puts nobody in a district that has no part of their county. A map of other
   districts (the real-life one of another decade, last decade's export) does, all over the state.
   `lists`: per district, the indexes of its counties. Counties in no list at all are left out of it. */
const stray = (mesh, data, assign, lists) => {
    const listed = mesh.counties.map(() => new Set());
    lists.forEach((list, district) => (list || []).forEach(county => { if(listed[county]) listed[county].add(district); }));
    let all = 0, out = 0;
    for(let unit = 0; unit < assign.length; unit += 1) {
        const allowed = listed[mesh.units[unit].county];
        if(!allowed || !allowed.size) continue;
        all += data.pop[unit];
        if(!allowed.has(assign[unit])) out += data.pop[unit];
    }
    return all > 0 ? out / all : 0;
};

module.exports = { readDistrictMap, overlay, fillGaps, stray };
