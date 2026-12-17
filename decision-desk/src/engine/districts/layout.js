/* Decision Desk – engine/districts/layout.js
   Small tools shared by everything that works with a district plan.

   A plan is an assignment: for every unit of a state's mesh, the district it is in (0, 1, 2, … – district
   "1" of the game is index 0 here), or -1 for "not decided yet". These helpers store such an assignment as
   text, say what each district is made of, measure a plan, and keep district numbers attached to the same
   places from one plan to the next.

   Pure. */

"use strict";

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_";

/* An assignment as text: one character per unit (up to 64 districts), "." for undecided. */
const encode = assign => {
    let text = "";
    for(let unit = 0; unit < assign.length; unit += 1) text += assign[unit] >= 0 && assign[unit] < 64 ? ALPHABET[assign[unit]] : ".";
    return text;
};
const decode = (text, count) => {
    const assign = new Int16Array(count).fill(-1);
    const source = String(text || "");
    for(let unit = 0; unit < count && unit < source.length; unit += 1) assign[unit] = ALPHABET.indexOf(source[unit]);
    return assign;
};

/* What each district is made of: for every district a list of { county, share, cells, of } – the county's
   index, the share of the county's people that live in this district, and how many of the county's units
   are in it – biggest contribution of people first (`pops` are the counties' populations). */
const composition = (mesh, assign, districts, pops) => {
    const tables = [];
    for(let district = 0; district < districts; district += 1) tables.push(new Map());
    for(let unit = 0; unit < assign.length; unit += 1) {
        const district = assign[unit];
        if(district < 0 || district >= districts) continue;
        const county = mesh.units[unit].county;
        const entry = tables[district].get(county) || { county, share: 0, cells: 0, of: mesh.countyUnits[county].length };
        entry.share += mesh.units[unit].share;
        entry.cells += 1;
        tables[district].set(county, entry);
    }
    return tables.map(table => Array.from(table.values()).map(entry => {
        if(entry.cells === entry.of) entry.share = 1;               // the whole county, exactly
        return entry;
    }).sort((a, b) => (pops ? b.share * pops[b.county] - a.share * pops[a.county] : b.share - a.share) || a.county - b.county));
};

/* The connected pieces of one district (units joined by a shared border, or by water for islands):
   an array of arrays of units, biggest (by `weight`, default the number of units) first. */
const pieces = (mesh, assign, district, weight) => {
    const seen = new Uint8Array(assign.length);
    const found = [];
    for(let start = 0; start < assign.length; start += 1) {
        if(assign[start] !== district || seen[start]) continue;
        const piece = [start];
        seen[start] = 1;
        for(let head = 0; head < piece.length; head += 1) {
            const links = mesh.links[piece[head]];
            for(let k = 0; k < links.length; k += 1) {
                const other = links[k].to;
                if(assign[other] === district && !seen[other]) { seen[other] = 1; piece.push(other); }
            }
        }
        found.push(piece);
    }
    const size = piece => (weight ? piece.reduce((sum, unit) => sum + weight[unit], 0) : piece.length);
    return found.sort((a, b) => size(b) - size(a));
};

/* How a plan measures up. `data` is model.unitData's result.
   Returns { districts: [{ pop, deviation, lean, dem, rep, ind, compactness, pieces, area, perimeter }],
             maxDeviation, compactness (mean Polsby–Popper, 0–1: a circle is 1), splitCounties, countyPieces,
             contiguous } */
const measure = (mesh, data, assign, districts) => {
    const pop = new Float64Array(districts), dem = new Float64Array(districts), rep = new Float64Array(districts), ind = new Float64Array(districts);
    const area = new Float64Array(districts), perimeter = new Float64Array(districts);
    const perUnit = mesh.kmPerUnit * mesh.kmPerUnit;
    const inCounty = mesh.counties.map(() => new Set());
    for(let unit = 0; unit < assign.length; unit += 1) {
        const district = assign[unit];
        if(district < 0) continue;
        pop[district] += data.pop[unit]; dem[district] += data.dem[unit]; rep[district] += data.rep[unit]; ind[district] += data.ind[unit];
        area[district] += mesh.units[unit].area / perUnit;
        perimeter[district] += mesh.units[unit].edge;
        inCounty[mesh.units[unit].county].add(district);
        const links = mesh.links[unit];
        for(let k = 0; k < links.length; k += 1) if(assign[links[k].to] !== district) perimeter[district] += links[k].length;
    }
    let total = 0;
    for(let district = 0; district < districts; district += 1) total += pop[district];
    const ideal = total / Math.max(1, districts);
    const rows = [];
    let contiguous = true, worst = 0, compact = 0;
    for(let district = 0; district < districts; district += 1) {
        const parts = pieces(mesh, assign, district).length;
        if(parts > 1) contiguous = false;
        const deviation = ideal > 0 ? pop[district] / ideal - 1 : 0;
        worst = Math.max(worst, Math.abs(deviation));
        const compactness = perimeter[district] > 0 ? Math.min(1, 4 * Math.PI * area[district] / (perimeter[district] * perimeter[district])) : 0;
        compact += compactness;
        rows.push({
            pop: pop[district], deviation, dem: dem[district], rep: rep[district], ind: ind[district],
            lean: pop[district] > 0 ? (dem[district] - rep[district]) / pop[district] : 0,
            compactness, pieces: parts, area: area[district] * perUnit, perimeter: perimeter[district] * mesh.kmPerUnit
        });
    }
    let splitCounties = 0, countyPieces = 0;
    inCounty.forEach(set => { if(set.size > 1) { splitCounties += 1; countyPieces += set.size - 1; } });
    return { districts: rows, ideal, maxDeviation: worst, compactness: districts ? compact / districts : 0, splitCounties, countyPieces, contiguous };
};

/* The assignment problem: given a square table of costs, pick one column for every row so that the total
   is as small as possible (the "Hungarian" method). Returns the column chosen for each row. */
const assignment = cost => {
    const size = cost.length;
    if(!size) return [];
    const u = new Float64Array(size + 1), v = new Float64Array(size + 1);
    const match = new Int32Array(size + 1), way = new Int32Array(size + 1);
    for(let row = 1; row <= size; row += 1) {
        match[0] = row;
        let column = 0;
        const least = new Float64Array(size + 1).fill(Infinity);
        const used = new Uint8Array(size + 1);
        do {
            used[column] = 1;
            const current = match[column];
            let delta = Infinity, next = 0;
            for(let j = 1; j <= size; j += 1) {
                if(used[j]) continue;
                const reduced = cost[current - 1][j - 1] - u[current] - v[j];
                if(reduced < least[j]) { least[j] = reduced; way[j] = column; }
                if(least[j] < delta) { delta = least[j]; next = j; }
            }
            for(let j = 0; j <= size; j += 1) {
                if(used[j]) { u[match[j]] += delta; v[j] -= delta; } else least[j] -= delta;
            }
            column = next;
        } while(match[column] !== 0);
        do { const previous = way[column]; match[column] = match[previous]; column = previous; } while(column !== 0);
    }
    const result = new Array(size).fill(-1);
    for(let j = 1; j <= size; j += 1) if(match[j] > 0) result[match[j] - 1] = j - 1;
    return result;
};

/* Keep numbers attached to places: given a new assignment and, for every unit, the number its place had
   before (`home`, -1 for none), renumber the new districts so that as many people as possible keep their
   number. `bonus(index, number)` may add to a pairing's worth (in people). Returns { assign, order } where
   order[i] is the number given to the district that was index i. */
const renumber = (assign, home, districts, weight, bonus) => {
    const overlap = [];
    for(let i = 0; i < districts; i += 1) overlap.push(new Float64Array(districts));
    for(let unit = 0; unit < assign.length; unit += 1) {
        const now = assign[unit], before = home[unit];
        if(now >= 0 && before >= 0 && before < districts) overlap[now][before] += weight ? weight[unit] : 1;
    }
    if(bonus) for(let i = 0; i < districts; i += 1) for(let j = 0; j < districts; j += 1) overlap[i][j] += bonus(i, j) || 0;
    let top = 1;
    overlap.forEach(row => row.forEach(value => { if(value > top) top = value; }));
    /* A whisper of preference for keeping an index where nothing else decides (new seats take new numbers). */
    const cost = overlap.map((row, i) => Array.from(row, (value, j) => top - value + (i === j ? 0 : top * 1e-9)));
    const order = assignment(cost);
    const out = new Int16Array(assign.length);
    for(let unit = 0; unit < assign.length; unit += 1) out[unit] = assign[unit] >= 0 ? order[assign[unit]] : -1;
    return { assign: out, order };
};

/* Carry a plan over to another mesh of the same state (cells are laid out afresh when lines are redrawn):
   every unit of the new mesh joins the district that most of its squares were in. Both meshes must still
   have their grids (they may be of different fineness). Units that lay outside the old plan come back as -1. */
const transfer = (oldMesh, oldAssign, newMesh, districts) => {
    const a = oldMesh.grid, b = newMesh.grid;
    const out = new Int16Array(newMesh.units.length).fill(-1);
    if(!a || !b) return out;
    const votes = new Int32Array(newMesh.units.length * districts);
    const ratio = oldMesh.scale / newMesh.scale;
    for(let y = 0; y < b.height; y += 1) {
        const oy = Math.floor((y + 0.5 - b.pad) * ratio + a.pad);
        if(oy < 0 || oy >= a.height) continue;
        for(let x = 0; x < b.width; x += 1) {
            const unit = b.unitGrid[y * b.width + x];
            if(unit < 0) continue;
            const ox = Math.floor((x + 0.5 - b.pad) * ratio + a.pad);
            if(ox < 0 || ox >= a.width) continue;
            const old = a.unitGrid[oy * a.width + ox];
            if(old < 0) continue;
            const district = oldAssign[old];
            if(district >= 0 && district < districts) votes[unit * districts + district] += 1;
        }
    }
    for(let unit = 0; unit < out.length; unit += 1) {
        let best = -1, most = 0;
        for(let district = 0; district < districts; district += 1) {
            const value = votes[unit * districts + district];
            if(value > most) { most = value; best = district; }
        }
        out[unit] = best;
    }
    return out;
};

module.exports = { encode, decode, composition, pieces, measure, assignment, renumber, transfer, ALPHABET };
