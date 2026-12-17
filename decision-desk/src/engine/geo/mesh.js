/* Decision Desk – engine/geo/mesh.js
   A state cut into the pieces congressional districts are built from.

   A district map is a way of sharing out a state's people, and the game knows where people live only county
   by county. Small counties are therefore used whole. Counties that are too big for that (a district has
   about three quarters of a million people; Harris County has five million) are cut into "cells" of a few
   tens of thousands of people each, so that a district line can run through them the way real lines do.

   Where the people of a big county live is not something the game says, so it is modelled: the county's
   people are spread around its cities (the map files mark them) with the density falling away from each
   centre the way it does around real cities, plus a thin rural population everywhere else. Cells are small
   where the model puts many people and large where it puts few.

   The result – the "mesh" – is everything else's foundation:
       units      every whole county and every cell: which county, what share of its people, where, how dense
       links      which units border which, and for how long (islands are tied to the nearest land)
       arcs       the border lines between units, each drawn once, so that any group of units (a district, a
                  county, the state) can be outlined exactly, with neighbours sharing the very same line

   Building it is deterministic: the same map file and the same specification give the same mesh, cell for
   cell, which is what allows a saved plan ("unit 412 is in district 7") to be read back later.

   Pure: text and numbers in, plain data out. */

"use strict";

const { EMPTY, makeGrid, fillRings, distances, closeGaps, fillHoles, mergeStrays } = require("./raster.js");
const { hashString } = require("../../util/rng.js");

const PAD = 3;                              // empty squares around the state
/* About how many squares a state's grid gets: more for states with many districts (their cities have to be
   cut finely), fewer for states with a handful (building a grid takes time in proportion to its size). */
const targetSquares = seats => Math.min(2000000, 700000 + 30000 * Math.max(1, Number(seats) || 1));
const MIN_SCALE = 1.2, MAX_SCALE = 2.6;     // squares per map unit
/* How finely big counties are cut. A plan is kept as "unit 412 is in district 7", so a mesh has to come out
   the same every time it is built for a plan: the first maps this mod drew were laid out in cells of a
   fortieth of a district, none smaller than eight squares of the grid, and are still read that way. Maps
   laid out since (`spec.v` 2) have cells of a hundredth of a district, down to three squares – small enough
   that passing one across a line moves a district by about one per cent, which is what lets districts be
   made equal by moving a line a little instead of cutting into another county. */
const MIN_CELL_SQUARES = 8;                 // a cell is never smaller than this …
const FINE_CELL_SQUARES = 3;                // … or, in a mesh laid out since, than this
const CELLS_PER_DISTRICT = 40;
const FINE_CELLS_PER_DISTRICT = 100;
const WHOLE_BELOW = 0.045;                  // a county with less than this share of a district's people is never cut
const LAYOUT = 2;                           // what `spec.v` is for a mesh laid out now
const CORNER = 0.06, CORNER_FROM = 12;     // a border shorter than this share of the narrower unit's width is a corner (units of fewer squares than CORNER_FROM keep every border)
const SIMPLIFY = 0.8;                       // how far (in squares) a drawn border may stray from the grid's

/* Land area of the states in thousands of km² (rounded; only used to judge how big a city is on the map). */
const AREA = { AL: 131, AK: 1478, AZ: 294, AR: 135, CA: 404, CO: 268, CT: 12.5, DE: 5, DC: 0.16, FL: 139, GA: 149, HI: 16.6,
    ID: 214, IL: 144, IN: 93, IA: 145, KS: 212, KY: 102, LA: 112, ME: 80, MD: 25, MA: 20, MI: 147, MN: 206, MS: 122, MO: 178,
    MT: 377, NE: 199, NV: 284, NH: 23, NJ: 19, NM: 314, NY: 122, NC: 126, ND: 179, OH: 106, OK: 178, OR: 249, PA: 116, RI: 2.7,
    SC: 78, SD: 196, TN: 107, TX: 677, UT: 213, VT: 24, VA: 102, WA: 172, WV: 62, WI: 140, WY: 251 };

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/* How many cells should each county be cut into? `counties`: [{ pop }], `districts`: how many seats the state
   has, `shared`: per county, how many districts the game lists it in (a county the game shares between
   districts needs cells even when it is small).
     options.layout   which layout the mesh is for (default: the first one; LAYOUT for a mesh laid out now)
     options.whole    counties are never divided in this state: only one that holds more people than a
                      district (or that the game itself shares out) gets cells
   Returns an array of counts (1 = used whole). */
const cellCounts = (counties, districts, shared, options) => {
    const settings = options || {};
    const fine = Number(settings.layout) >= 2;
    const total = counties.reduce((sum, county) => sum + (Number(county.pop) || 0), 0);
    if(!(total > 0) || !(districts >= 2)) return counties.map(() => 1);
    const ideal = total / districts;
    const cellPop = ideal / (fine ? FINE_CELLS_PER_DISTRICT : CELLS_PER_DISTRICT);
    const least = settings.whole ? 1.01 * ideal : fine ? WHOLE_BELOW * ideal : 1.8 * cellPop;
    return counties.map((county, index) => {
        const pop = Number(county.pop) || 0;
        let count = pop >= least ? Math.round(pop / cellPop) : 1;
        const parts = shared ? Number(shared[index]) || 0 : 0;
        if(parts >= 2) count = Math.max(count, 3 * parts);
        return clamp(count, 1, 1200);
    });
};

/* Ramer–Douglas–Peucker on a flat array of lattice points [x0, y0, x1, y1, …]: which points to keep. */
const simplify = (points, tolerance) => {
    const count = points.length / 2;
    if(count <= 2) return points;
    const keep = new Uint8Array(count);
    keep[0] = 1; keep[count - 1] = 1;
    const stack = [0, count - 1];
    const limit = tolerance * tolerance;
    while(stack.length) {
        const last = stack.pop(), first = stack.pop();
        if(last - first < 2) continue;
        const ax = points[first * 2], ay = points[first * 2 + 1];
        const bx = points[last * 2], by = points[last * 2 + 1];
        const dx = bx - ax, dy = by - ay;
        const length = dx * dx + dy * dy;
        let worst = -1, far = 0;
        for(let k = first + 1; k < last; k += 1) {
            const px = points[k * 2] - ax, py = points[k * 2 + 1] - ay;
            let distance;
            if(length === 0) distance = px * px + py * py;
            else {
                const t = clamp((px * dx + py * dy) / length, 0, 1);
                const ex = px - t * dx, ey = py - t * dy;
                distance = ex * ex + ey * ey;
            }
            if(distance > far) { far = distance; worst = k; }
        }
        if(worst !== -1 && far > limit) {
            keep[worst] = 1;
            stack.push(first, worst, worst, last);
        }
    }
    const out = [];
    for(let k = 0; k < count; k += 1) if(keep[k]) out.push(points[k * 2], points[k * 2 + 1]);
    return out;
};

/* Step 1: the counties on a grid. */
const rasterise = (shapes, viewBox, scale) => {
    const width = Math.ceil(viewBox[2] * scale) + 2 * PAD;
    const height = Math.ceil(viewBox[3] * scale) + 2 * PAD;
    const grid = makeGrid(width, height);
    const toGrid = point => [(point[0] - viewBox[0]) * scale + PAD, (point[1] - viewBox[1]) * scale + PAD];
    const sizes = shapes.map(() => 0);
    /* Bigger shapes first, so that a city drawn inside a county ends up on top of it. */
    const order = shapes.map((shape, index) => index).filter(index => shapes[index]);
    const boxArea = rings => {
        let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
        rings.forEach(ring => ring.forEach(point => { left = Math.min(left, point[0]); right = Math.max(right, point[0]); top = Math.min(top, point[1]); bottom = Math.max(bottom, point[1]); }));
        return (right - left) * (bottom - top);
    };
    const areas = new Map(order.map(index => [index, boxArea(shapes[index])]));
    order.sort((a, b) => areas.get(b) - areas.get(a) || a - b);
    order.forEach(index => { fillRings(grid, width, height, shapes[index].map(ring => ring.map(toGrid)), index); });
    for(let k = 0; k < grid.length; k += 1) if(grid[k] !== EMPTY) sizes[grid[k]] += 1;
    /* A shape too small to catch a square's centre still gets one square. */
    order.forEach(index => {
        if(sizes[index] > 0) return;
        const ring = shapes[index][0];
        const centre = toGrid([ring.reduce((sum, point) => sum + point[0], 0) / ring.length, ring.reduce((sum, point) => sum + point[1], 0) / ring.length]);
        const x = clamp(Math.floor(centre[0]), 0, width - 1), y = clamp(Math.floor(centre[1]), 0, height - 1);
        const at = y * width + x;
        if(grid[at] !== EMPTY) sizes[grid[at]] -= 1;
        grid[at] = index;
        sizes[index] = 1;
    });
    return { grid, width, height, toGrid };
};

/* Step 2: where a county's people live. Returns a Float64Array of weights (people per square, summing to the
   county's population used for the model) and the modelled density's building blocks. */
const settle = ({ grid, width, height, scale, counties, pops, cities, kmPerUnit, toGrid, stateId }) => {
    const squareKm = kmPerUnit / scale;                          // the side of a square in km
    const count = counties.length;
    const squares = counties.map(() => 0);
    for(let k = 0; k < grid.length; k += 1) if(grid[k] !== EMPTY) squares[grid[k]] += 1;

    /* How deep inside its county is each square? (Used to put a town in counties the map marks none in.) */
    const depth = distances(width, height, index => {
        const label = grid[index];
        if(label === EMPTY) return true;
        const x = index % width;
        return (x > 0 && grid[index - 1] !== label) || (x < width - 1 && grid[index + 1] !== label)
            || (index >= width && grid[index - width] !== label) || (index + width < grid.length && grid[index + width] !== label)
            || x === 0 || x === width - 1 || index < width || index + width >= grid.length;
    }, null);

    /* The centres: the map's city markers, each credited to the county it stands in … */
    const centres = counties.map(() => []);
    (cities || []).forEach(city => {
        const at = toGrid([city.x, city.y]);
        const cx = Math.round(at[0] - 0.5), cy = Math.round(at[1] - 0.5);
        let found = -1, best = Infinity;
        for(let dy = -6; dy <= 6; dy += 1) {
            for(let dx = -6; dx <= 6; dx += 1) {
                const x = cx + dx, y = cy + dy;
                if(x < 0 || y < 0 || x >= width || y >= height) continue;
                const label = grid[y * width + x];
                const distance = dx * dx + dy * dy;
                if(label !== EMPTY && distance < best) { best = distance; found = label; }
            }
        }
        if(found === -1) return;
        centres[found].push({ x: at[0], y: at[1], weight: city.level === 1 ? 4 : city.level === 2 ? 2 : 1 });
    });
    /* … and, for a county without one, its own seat: somewhere well inside it. */
    const deepest = counties.map(() => 0);
    for(let k = 0; k < grid.length; k += 1) if(grid[k] !== EMPTY && depth[k] > deepest[grid[k]]) deepest[grid[k]] = depth[k];
    const seats = counties.map(() => null);
    const picks = counties.map((county, index) => hashString(stateId + "|seat|" + county.name) % 997);
    const seen = counties.map(() => 0);
    for(let k = 0; k < grid.length; k += 1) {
        const label = grid[k];
        if(label === EMPTY || centres[label].length || depth[k] < 0.72 * deepest[label]) continue;
        /* Of the squares deep enough, one picked by the county's name (the same one every time). */
        seen[label] += 1;
        if(seats[label] === null || (hashString(picks[label] + "|" + seen[label]) % seen[label]) === 0) seats[label] = k;
    }
    seats.forEach((square, index) => {
        if(square === null || centres[index].length) return;
        centres[index].push({ x: (square % width) + 0.5, y: Math.floor(square / width) + 0.5, weight: 1 });
    });

    /* Each centre gets its share of the county's "town" population, and a reach that grows with it. */
    const urbanShare = pops.map(pop => clamp(0.3 + 0.27 * Math.log10(Math.max(pop, 1) / 20000), 0.25, 0.92));
    const field = new Float64Array(grid.length);
    centres.forEach((list, index) => {
        const weights = list.reduce((sum, centre) => sum + centre.weight, 0);
        list.forEach(centre => {
            const people = urbanShare[index] * pops[index] * centre.weight / weights;
            if(!(people > 0)) return;
            const reachKm = clamp(3.2 * Math.pow(people / 100000, 0.38), 1.5, 17);
            const reach = Math.max(1.2, reachKm / squareKm);                 // in squares
            const peak = people / (2 * Math.PI * reach * reach);
            const radius = Math.ceil(reach * 6);
            const x0 = Math.max(0, Math.floor(centre.x - radius)), x1 = Math.min(width - 1, Math.ceil(centre.x + radius));
            const y0 = Math.max(0, Math.floor(centre.y - radius)), y1 = Math.min(height - 1, Math.ceil(centre.y + radius));
            for(let y = y0; y <= y1; y += 1) {
                for(let x = x0; x <= x1; x += 1) {
                    const at = y * width + x;
                    if(grid[at] === EMPTY) continue;
                    const distance = Math.hypot(x + 0.5 - centre.x, y + 0.5 - centre.y);
                    if(distance <= radius) field[at] += peak * Math.exp(-distance / reach);
                }
            }
        });
    });

    /* Inside each county: its towns' pull plus an even rural share, scaled to the county's population. */
    const sums = new Float64Array(count);
    for(let k = 0; k < grid.length; k += 1) if(grid[k] !== EMPTY) sums[grid[k]] += field[k];
    const weight = new Float64Array(grid.length);
    const totals = new Float64Array(count);
    for(let k = 0; k < grid.length; k += 1) {
        const label = grid[k];
        if(label === EMPTY) continue;
        const mean = sums[label] / squares[label];
        const rural = mean > 0 ? mean * (1 - urbanShare[label]) / urbanShare[label] : 1;
        weight[k] = rural + field[k];
        totals[label] += weight[k];
    }
    for(let k = 0; k < grid.length; k += 1) {
        const label = grid[k];
        if(label !== EMPTY) weight[k] = totals[label] > 0 ? weight[k] * pops[label] / totals[label] : 0;
    }
    return { weight, squares, squareKm };
};

/* Step 3: cut the big counties into cells. Returns the unit grid and the list of units. */
const cut = ({ grid, width, height, counts, weight, pops, squares, least }) => {
    const unitGrid = makeGrid(width, height);
    const smallest = least || MIN_CELL_SQUARES;
    /* The squares of each county that is to be cut, gathered once. */
    const lists = counts.map((count, index) => (count > 1 && squares[index] >= 2 * smallest ? [] : null));
    for(let k = 0; k < grid.length; k += 1) {
        const label = grid[k];
        if(label !== EMPTY && lists[label]) lists[label].push(k);
    }
    const units = [];                                             // { county }
    counts.forEach((wanted, county) => {
        const list = lists[county];
        if(!list) {
            if(squares[county] > 0) units.push({ county, base: units.length, single: true });
            return;
        }
        const size = list.length;
        const cells = clamp(Math.min(wanted, Math.floor(size / smallest)), 2, 1200);
        const xs = new Float32Array(size), ys = new Float32Array(size), pull = new Float64Array(size);
        /* A cell should hold about the same number of people as the next – but not be smaller than the
           grid can show, so the pull of the very densest squares is capped. */
        const cap = (pops[county] / cells) / smallest;
        for(let k = 0; k < size; k += 1) {
            xs[k] = list[k] % width; ys[k] = Math.floor(list[k] / width);
            pull[k] = Math.min(weight[list[k]], cap) + 1e-9;
        }
        /* Seeds: start where the pull is strongest; each further seed goes where the most (capped) people
           are still far from every seed. */
        const seedX = new Float32Array(cells), seedY = new Float32Array(cells);
        const near = new Float32Array(size).fill(Infinity);
        let pick = 0;
        for(let k = 1; k < size; k += 1) if(pull[k] > pull[pick]) pick = k;
        for(let cell = 0; cell < cells; cell += 1) {
            seedX[cell] = xs[pick]; seedY[cell] = ys[pick];
            let next = 0, best = -1;
            for(let k = 0; k < size; k += 1) {
                const dx = xs[k] - seedX[cell], dy = ys[k] - seedY[cell];
                const distance = dx * dx + dy * dy;
                if(distance < near[k]) near[k] = distance;
                const score = near[k] * pull[k];
                if(score > best) { best = score; next = k; }
            }
            pick = next;
        }
        /* Two rounds of settling: every square joins its nearest seed, every seed moves to the middle of
           the people it gathered. */
        const owner = new Int32Array(size);
        const assign = () => {
            for(let k = 0; k < size; k += 1) {
                let best = Infinity, cell = 0;
                for(let c = 0; c < cells; c += 1) {
                    const dx = xs[k] - seedX[c], dy = ys[k] - seedY[c];
                    const distance = dx * dx + dy * dy;
                    if(distance < best) { best = distance; cell = c; }
                }
                owner[k] = cell;
            }
        };
        for(let round = 0; round < 2; round += 1) {
            assign();
            const sx = new Float64Array(cells), sy = new Float64Array(cells), sw = new Float64Array(cells);
            for(let k = 0; k < size; k += 1) { sx[owner[k]] += xs[k] * pull[k]; sy[owner[k]] += ys[k] * pull[k]; sw[owner[k]] += pull[k]; }
            for(let c = 0; c < cells; c += 1) if(sw[c] > 0) { seedX[c] = sx[c] / sw[c]; seedY[c] = sy[c] / sw[c]; }
        }
        assign();
        const base = units.length;
        for(let c = 0; c < cells; c += 1) units.push({ county, base });
        for(let k = 0; k < size; k += 1) unitGrid[list[k]] = base + owner[k];
    });
    /* Whole counties take their unit number now. */
    const whole = new Int32Array(counts.length).fill(-1);
    units.forEach((unit, index) => { if(unit.single) whole[unit.county] = index; });
    for(let k = 0; k < grid.length; k += 1) {
        const label = grid[k];
        if(label !== EMPTY && unitGrid[k] === EMPTY && whole[label] !== -1) unitGrid[k] = whole[label];
    }
    /* A cell must be in one piece: stray bits go to the neighbouring cell of the same county. */
    const countyOf = units.map(unit => unit.county);
    mergeStrays(unitGrid, width, height, (label, other) => countyOf[label] === countyOf[other] && !units[label].single);
    return { unitGrid, countyOf };
};

/* Step 4: the border lines. Walks the corners of the grid's squares; returns arcs with lattice coordinates. */
const trace = (unitGrid, width, height) => {
    const columns = width + 1;
    const label = (x, y) => (x < 0 || y < 0 || x >= width || y >= height ? EMPTY : unitGrid[y * width + x]);
    /* Edges of the lattice that separate two different labels. East edge of corner (x, y): between the square
       above it (x, y-1) and the one below (x, y). South edge: between the square to the left (x-1, y) and the
       one to the right (x, y). */
    const east = new Uint8Array(columns * (height + 1));
    const south = new Uint8Array(columns * (height + 1));
    for(let y = 0; y <= height; y += 1) {
        for(let x = 0; x <= width; x += 1) {
            const at = y * columns + x;
            if(x < width && label(x, y - 1) !== label(x, y)) east[at] = 1;
            if(y < height && label(x - 1, y) !== label(x, y)) south[at] = 1;
        }
    }
    /* Directions: 0 east, 1 south, 2 west, 3 north. */
    const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
    const has = (x, y, direction) => {
        if(direction === 0) return x < width && east[y * columns + x] === 1;
        if(direction === 1) return y < height && south[y * columns + x] === 1;
        if(direction === 2) return x > 0 && east[y * columns + x - 1] === 1;
        return y > 0 && south[(y - 1) * columns + x] === 1;
    };
    const take = (x, y, direction) => {
        if(direction === 0) east[y * columns + x] = 2;
        else if(direction === 1) south[y * columns + x] = 2;
        else if(direction === 2) east[y * columns + x - 1] = 2;
        else south[(y - 1) * columns + x] = 2;
    };
    const degree = (x, y) => {
        let total = 0;
        if(x < width && east[y * columns + x]) total += 1;
        if(y < height && south[y * columns + x]) total += 1;
        if(x > 0 && east[y * columns + x - 1]) total += 1;
        if(y > 0 && south[(y - 1) * columns + x]) total += 1;
        return total;
    };
    /* Which labels lie to the left and right of a step from (x, y) in `direction`? (y grows downwards, so
       facing east the left hand points up.) */
    const sides = (x, y, direction) => {
        if(direction === 0) return [label(x, y - 1), label(x, y)];
        if(direction === 1) return [label(x, y), label(x - 1, y)];
        if(direction === 2) return [label(x - 1, y), label(x - 1, y - 1)];
        return [label(x - 1, y - 1), label(x, y - 1)];
    };
    const arcs = [];
    const follow = (startX, startY, direction, closedLoop) => {
        const points = [startX, startY];
        const [left, right] = sides(startX, startY, direction);
        const first = direction;
        let x = startX, y = startY, heading = direction, steps = 0;
        for(;;) {
            take(x, y, heading);
            x += DX[heading]; y += DY[heading];
            steps += 1;
            points.push(x, y);
            if(closedLoop ? (x === startX && y === startY) : degree(x, y) !== 2) break;
            /* Exactly one way on (not back the way we came). */
            let next = -1;
            for(let turn = 0; turn < 4; turn += 1) {
                if(turn === ((heading + 2) & 3)) continue;
                if(has(x, y, turn)) { next = turn; break; }
            }
            if(next === -1) break;
            heading = next;
        }
        arcs.push({ left, right, lattice: points, first, last: heading, steps, closed: x === startX && y === startY });
    };
    /* Arcs that start at a meeting point of three or more borders … */
    for(let y = 0; y <= height; y += 1) {
        for(let x = 0; x <= width; x += 1) {
            if(degree(x, y) < 3) continue;
            for(let direction = 0; direction < 4; direction += 1) if(has(x, y, direction)) follow(x, y, direction, false);
        }
    }
    /* … and the loops that meet nobody (an island, a county wholly inside another). */
    for(let y = 0; y <= height; y += 1) {
        for(let x = 0; x <= width; x += 1) {
            for(let direction = 0; direction < 2; direction += 1) if(has(x, y, direction)) follow(x, y, direction, true);
        }
    }
    return arcs;
};

/* Step 5: tie pieces of land that touch no other land (islands, peninsulas the grid cut off) to the nearest
   land, so that the whole state hangs together. Returns extra links [{ a, b, gap }] (gap in squares). */
const bridge = (unitGrid, width, height, unitCount, landLinks) => {
    const parent = new Int32Array(unitCount);
    for(let k = 0; k < unitCount; k += 1) parent[k] = k;
    const find = k => { while(parent[k] !== k) { parent[k] = parent[parent[k]]; k = parent[k]; } return k; };
    landLinks.forEach(link => { parent[find(link.a)] = find(link.b); });
    const groups = new Set();
    for(let k = 0; k < unitCount; k += 1) groups.add(find(k));
    if(groups.size <= 1) return [];
    /* Every empty square learns its nearest unit; where the territories of two units from different pieces
       meet, the water between them is as narrow as it gets nearby. */
    const nearest = Int32Array.from(unitGrid);
    const dist = distances(width, height, index => unitGrid[index] !== EMPTY, nearest);
    const candidates = new Map();
    const consider = (a, b) => {
        const ua = nearest[a], ub = nearest[b];
        if(ua === EMPTY || ub === EMPTY || ua === ub || find(ua) === find(ub)) return;
        const gap = (dist[a] + dist[b]) / 3 + 1;
        const key = ua < ub ? ua * unitCount + ub : ub * unitCount + ua;
        const known = candidates.get(key);
        if(known === undefined || gap < known) candidates.set(key, gap);
    };
    for(let y = 0; y < height; y += 1) {
        for(let x = 0; x < width; x += 1) {
            const index = y * width + x;
            if(x < width - 1) consider(index, index + 1);
            if(y < height - 1) consider(index, index + width);
        }
    }
    const sorted = Array.from(candidates.entries()).map(([key, gap]) => ({ a: Math.floor(key / unitCount), b: key % unitCount, gap })).sort((p, q) => p.gap - q.gap || p.a - q.a || p.b - q.b);
    const added = [];
    sorted.forEach(link => {
        const ra = find(link.a), rb = find(link.b);
        if(ra === rb) return;
        parent[ra] = rb;
        added.push(link);
    });
    return added;
};

/* Build a state's mesh.
     map       what svg.readCountyMap returned, with shapes already matched: { viewBox, shapes: [rings | null per county], cities }
     counties  [{ name }] in the game's order
     spec      { pops: [population per county the cells were sized for], cells: [how many cells per county],
                 seats: how many districts the mesh is meant for (sets how fine the grid is),
                 v: which layout (absent: the first; 2: finer cells – see the top of the file) }
     stateId   "TX" */
const buildMesh = ({ map, counties, spec, stateId }) => {
    const viewBox = map.viewBox;
    const scale = clamp(Math.sqrt(targetSquares(spec.seats) / (viewBox[2] * viewBox[3])), MIN_SCALE, MAX_SCALE);
    const { grid, width, height, toGrid } = rasterise(map.shapes, viewBox, scale);
    closeGaps(grid, width, height, 0.75 * scale + 0.5);
    fillHoles(grid, width, height, Math.round(30 * scale * scale));
    let land = 0;
    for(let k = 0; k < grid.length; k += 1) if(grid[k] !== EMPTY) land += 1;
    const areaKm = (AREA[stateId] || 100) * 1000;
    const kmPerUnit = Math.sqrt(areaKm / Math.max(1, land)) * scale;
    const pops = counties.map((county, index) => Math.max(0, Number(spec.pops[index]) || 0));
    const settled = settle({ grid, width, height, scale, counties, pops, cities: map.cities, kmPerUnit, toGrid, stateId });
    const { unitGrid, countyOf } = cut({ grid, width, height, counts: spec.cells, weight: settled.weight, pops, squares: settled.squares,
        least: Number(spec.v) >= 2 ? FINE_CELL_SQUARES : MIN_CELL_SQUARES });

    /* Renumber the units so that only those that kept at least one square remain. */
    const kept = new Int32Array(countyOf.length).fill(-1);
    const size = new Int32Array(countyOf.length);
    for(let k = 0; k < unitGrid.length; k += 1) if(unitGrid[k] !== EMPTY) size[unitGrid[k]] += 1;
    let total = 0;
    for(let unit = 0; unit < countyOf.length; unit += 1) if(size[unit] > 0) kept[unit] = total++;
    for(let k = 0; k < unitGrid.length; k += 1) if(unitGrid[k] !== EMPTY) unitGrid[k] = kept[unitGrid[k]];

    /* What each unit is. */
    const units = [];
    for(let unit = 0; unit < countyOf.length; unit += 1) {
        if(kept[unit] === -1) continue;
        units.push({ county: countyOf[unit], squares: 0, people: 0, x: 0, y: 0, left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity });
    }
    for(let k = 0; k < unitGrid.length; k += 1) {
        const id = unitGrid[k];
        if(id === EMPTY) continue;
        const unit = units[id];
        const x = k % width, y = (k - x) / width;
        const people = settled.weight[k];
        unit.squares += 1; unit.people += people;
        unit.x += (x + 0.5) * people; unit.y += (y + 0.5) * people;
        unit.cx = (unit.cx || 0) + x + 0.5; unit.cy = (unit.cy || 0) + y + 0.5;
    }
    const toMap = (gx, gy) => [(gx - PAD) / scale + viewBox[0], (gy - PAD) / scale + viewBox[1]];
    const countyPeople = new Float64Array(counties.length);
    units.forEach(unit => { countyPeople[unit.county] += unit.people; });
    const countyUnits = counties.map(() => []);
    const out = units.map((unit, index) => {
        const centre = unit.people > 0 ? toMap(unit.x / unit.people, unit.y / unit.people) : toMap(unit.cx / unit.squares, unit.cy / unit.squares);
        countyUnits[unit.county].push(index);
        const area = unit.squares * settled.squareKm * settled.squareKm;      // km²
        return {
            county: unit.county,
            /* this unit's share of its county's people */
            share: countyPeople[unit.county] > 0 ? unit.people / countyPeople[unit.county] : 1 / Math.max(1, countyUnits[unit.county].length),
            x: Math.round(centre[0] * 100) / 100, y: Math.round(centre[1] * 100) / 100,
            area: Math.round(area * 10) / 10,
            /* people per km² when the cells were laid out (how urban the unit is) */
            density: area > 0 ? unit.people / area : 0
        };
    });
    /* Shares of a county's units sum to exactly 1. */
    countyUnits.forEach(list => {
        const sum = list.reduce((acc, index) => acc + out[index].share, 0);
        if(list.length && sum > 0) list.forEach(index => { out[index].share /= sum; });
    });

    /* Borders. */
    const traced = trace(unitGrid, width, height);
    const arcs = traced.map(arc => {
        let lattice = arc.lattice;
        if(arc.closed && lattice.length >= 10) {
            /* A loop has no natural ends: split it at the point farthest from its start so that both halves
               are simplified between fixed points. */
            let far = 0, best = -1;
            for(let k = 2; k < lattice.length - 2; k += 2) {
                const distance = (lattice[k] - lattice[0]) ** 2 + (lattice[k + 1] - lattice[1]) ** 2;
                if(distance > best) { best = distance; far = k; }
            }
            const head = simplify(lattice.slice(0, far + 2), SIMPLIFY);
            const tail = simplify(lattice.slice(far), SIMPLIFY);
            lattice = head.concat(tail.slice(2));
        } else {
            lattice = simplify(lattice, SIMPLIFY);
        }
        const points = new Float32Array(lattice.length);
        for(let k = 0; k < lattice.length; k += 2) {
            const point = toMap(lattice[k], lattice[k + 1]);
            points[k] = point[0]; points[k + 1] = point[1];
        }
        const raw = arc.lattice;
        return {
            left: arc.left, right: arc.right, points, closed: arc.closed,
            from: raw[1] * (width + 1) + raw[0], to: raw[raw.length - 1] * (width + 1) + raw[raw.length - 2],
            first: arc.first, last: arc.last,
            length: arc.steps / scale                                // in map units
        };
    });

    /* Who borders whom. */
    const table = new Map();
    arcs.forEach(arc => {
        if(arc.left === EMPTY || arc.right === EMPTY) return;
        const a = Math.min(arc.left, arc.right), b = Math.max(arc.left, arc.right);
        const key = a * out.length + b;
        table.set(key, (table.get(key) || 0) + arc.length);
    });
    /* Units that meet at a corner only – a border of a square or two, next to nothing beside their own width –
       are not neighbours: no district hangs together by a point. (Land that this leaves on its own is tied
       back in below, like an island.) */
    const landLinks = Array.from(table.entries()).map(([key, length]) => ({ a: Math.floor(key / out.length), b: key % out.length, length })).filter(link => {
        const least = Math.min(units[link.a].squares, units[link.b].squares);
        return least < CORNER_FROM || link.length * scale > Math.max(1, CORNER * Math.sqrt(least)) + 1e-6;
    });
    const water = bridge(unitGrid, width, height, out.length, landLinks);
    const links = out.map(() => []);
    landLinks.forEach(link => {
        links[link.a].push({ to: link.b, length: link.length, water: false });
        links[link.b].push({ to: link.a, length: link.length, water: false });
    });
    water.forEach(link => {
        links[link.a].push({ to: link.b, length: 0, water: true, gap: link.gap / scale });
        links[link.b].push({ to: link.a, length: 0, water: true, gap: link.gap / scale });
    });
    links.forEach(list => list.sort((p, q) => p.to - q.to));
    /* How much of each unit's edge is the state's own edge (coast or state line). */
    const edge = new Float64Array(out.length);
    arcs.forEach(arc => {
        if(arc.left === EMPTY && arc.right !== EMPTY) edge[arc.right] += arc.length;
        if(arc.right === EMPTY && arc.left !== EMPTY) edge[arc.left] += arc.length;
    });
    out.forEach((unit, index) => { unit.edge = Math.round(edge[index] * 100) / 100; });

    return {
        stateId, viewBox: viewBox.slice(), scale, kmPerUnit,
        counties: counties.map(county => county.name),
        units: out, countyUnits, links, arcs,
        /* handy for tests and pictures; not kept by callers that only need the above */
        grid: { width, height, unitGrid, pad: PAD }
    };
};

/* The outline of each group of units, as SVG path data. `groupOf(unit)` gives a group number (0 … groups-1)
   or -1 to leave a unit out. Neighbouring groups share exactly the same border points.
   Returns an array of strings (an empty string for a group with no units). */
const outlines = (mesh, groupOf, groups, digits) => {
    const group = mesh.units.map((unit, index) => groupOf(index));
    const starts = [];                                           // per group: Map(corner → [directed arcs])
    for(let g = 0; g < groups; g += 1) starts.push(new Map());
    const add = (g, arc, forward) => {
        const from = forward ? arc.from : arc.to;
        const map = starts[g];
        let list = map.get(from);
        if(!list) { list = []; map.set(from, list); }
        list.push({ arc, forward, used: false });
    };
    mesh.arcs.forEach(arc => {
        const left = arc.left === EMPTY ? -1 : group[arc.left];
        const right = arc.right === EMPTY ? -1 : group[arc.right];
        if(left === right) return;
        if(left >= 0) add(left, arc, true);                       // the group lies to the left going forward
        if(right >= 0) add(right, arc, false);
    });
    const places = digits === undefined ? 1 : digits;
    const number = value => { const text = value.toFixed(places); return text.indexOf(".") === -1 ? text : text.replace(/\.?0+$/, ""); };
    const result = [];
    for(let g = 0; g < groups; g += 1) {
        const map = starts[g];
        const parts = [];
        map.forEach(list => {
            list.forEach(start => {
                if(start.used) return;
                const ring = [];
                let current = start;
                for(let guard = 0; guard < 100000 && current && !current.used; guard += 1) {
                    current.used = true;
                    const points = current.arc.points;
                    if(current.forward) for(let k = 0; k < points.length - 2; k += 2) ring.push(points[k], points[k + 1]);
                    else for(let k = points.length - 2; k >= 2; k -= 2) ring.push(points[k], points[k + 1]);
                    const end = current.forward ? current.arc.to : current.arc.from;
                    const heading = current.forward ? current.arc.last : (current.arc.first + 2) & 3;
                    const options = (map.get(end) || []).filter(option => !option.used);
                    if(!options.length) break;
                    if(options.length === 1) { current = options[0]; continue; }
                    /* A pinch: keep hold of the same piece by turning left first, then straight, then right. */
                    const order = [(heading + 3) & 3, heading, (heading + 1) & 3, (heading + 2) & 3];
                    let chosen = options[0], rank = 9;
                    options.forEach(option => {
                        const leaving = option.forward ? option.arc.first : (option.arc.last + 2) & 3;
                        const position = order.indexOf(leaving);
                        if(position < rank) { rank = position; chosen = option; }
                    });
                    current = chosen;
                }
                if(ring.length >= 6) {
                    let text = "M" + number(ring[0]) + " " + number(ring[1]);
                    for(let k = 2; k < ring.length; k += 2) text += "L" + number(ring[k]) + " " + number(ring[k + 1]);
                    parts.push(text + "Z");
                }
            });
        });
        result.push(parts.join(""));
    }
    return result;
};

/* The border lines of a grouping of units, each drawn exactly once, as SVG path data.
   An outline (above) belongs to one group; where two groups meet, both outlines run along the same line. For
   filling shapes that is what is wanted. For drawing lines it is not: the border would be drawn twice, and a
   dashed line drawn twice with its dashes out of step is no longer a dashed line. Here every border is one
   line, and pieces that follow one another are joined, so that a dash pattern runs along the whole of it.
     options.outer    false: leave out the state's own edge (coast and state line)
     options.except   another grouping (unit → group): leave out every border that is a border there too
   Units given -1 are outside every group. */
const borders = (mesh, groupOf, options) => {
    const settings = options || {};
    const group = mesh.units.map((unit, index) => groupOf(index));
    const other = typeof settings.except === "function" ? mesh.units.map((unit, index) => settings.except(index)) : null;
    const side = (list, unit) => (unit === EMPTY ? -2 : list[unit]);
    const picked = [];
    mesh.arcs.forEach(arc => {
        if(side(group, arc.left) === side(group, arc.right)) return;
        if(settings.outer === false && (arc.left === EMPTY || arc.right === EMPTY)) return;
        if(other && side(other, arc.left) !== side(other, arc.right)) return;
        picked.push({ arc, used: false });
    });
    /* Which lines meet at which corner. */
    const corners = new Map();
    const meet = (corner, entry) => { const list = corners.get(corner); if(list) list.push(entry); else corners.set(corner, [entry]); };
    picked.forEach(entry => { meet(entry.arc.from, entry); if(entry.arc.to !== entry.arc.from) meet(entry.arc.to, entry); });
    const places = settings.digits === undefined ? 1 : settings.digits;
    const number = value => { const text = value.toFixed(places); return text.indexOf(".") === -1 ? text : text.replace(/\.?0+$/, ""); };
    const parts = [];
    /* Follow a line from `corner` along `entry`, through every corner where exactly two lines meet. */
    const follow = (corner, entry) => {
        const points = [];
        let at = corner, current = entry, closed = false;
        while(current && !current.used) {
            current.used = true;
            const arc = current.arc, list = arc.points;
            const forward = arc.from === at;
            if(forward) for(let k = points.length ? 2 : 0; k < list.length; k += 2) points.push(list[k], list[k + 1]);
            else for(let k = list.length - 2 - (points.length ? 2 : 0); k >= 0; k -= 2) points.push(list[k], list[k + 1]);
            at = forward ? arc.to : arc.from;
            if(at === corner) { closed = true; break; }
            const here = corners.get(at) || [];
            current = here.length === 2 ? here.find(item => !item.used) : null;
        }
        if(points.length < 4) return;
        let text = "M" + number(points[0]) + " " + number(points[1]);
        const last = closed ? points.length - 2 : points.length;
        for(let k = 2; k < last; k += 2) text += "L" + number(points[k]) + " " + number(points[k + 1]);
        parts.push(text + (closed ? "Z" : ""));
    };
    /* Lines that end somewhere (at a meeting of three or more, or at a loose end) start there … */
    corners.forEach((list, corner) => { if(list.length !== 2) list.forEach(entry => { if(!entry.used) follow(corner, entry); }); });
    /* … and what is left are rings. */
    picked.forEach(entry => { if(!entry.used) follow(entry.arc.from, entry); });
    return parts.join("");
};

module.exports = { buildMesh, outlines, borders, cellCounts, simplify, AREA, CELLS_PER_DISTRICT, FINE_CELLS_PER_DISTRICT, LAYOUT };
