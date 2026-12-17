/* Decision Desk – engine/geo/raster.js
   A state as a grid of small squares, each marked with the county (later: the piece of a county) it belongs
   to. Everything the district maps need – who borders whom, how long the shared border is, where the outline
   of a district runs – is read off this grid.

   A grid is an Int32Array of width × height labels, row by row; -1 means "nothing here". */

"use strict";

const EMPTY = -1;

const makeGrid = (width, height) => new Int32Array(width * height).fill(EMPTY);

/* Fill a shape (rings in grid coordinates, even-odd rule: a ring inside a ring is a hole) with `label`.
   A square belongs to the shape when its centre is inside. Returns the number of squares filled. */
const fillRings = (grid, width, height, rings, label) => {
    let top = Infinity, bottom = -Infinity;
    rings.forEach(ring => ring.forEach(point => { if(point[1] < top) top = point[1]; if(point[1] > bottom) bottom = point[1]; }));
    if(!(bottom > top)) return 0;
    const first = Math.max(0, Math.ceil(top - 0.5));
    const last = Math.min(height - 1, Math.floor(bottom - 0.5));
    if(last < first) return 0;
    const crossings = [];
    for(let row = first; row <= last; row += 1) crossings.push([]);
    rings.forEach(ring => {
        for(let k = 0; k < ring.length; k += 1) {
            const a = ring[k], b = ring[(k + 1) % ring.length];
            if(a[1] === b[1]) continue;
            const low = Math.min(a[1], b[1]), high = Math.max(a[1], b[1]);
            const from = Math.max(first, Math.ceil(low - 0.5));
            const to = Math.min(last, Math.ceil(high - 0.5) - 1);
            for(let row = from; row <= to; row += 1) {
                const y = row + 0.5;
                crossings[row - first].push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
            }
        }
    });
    let filled = 0;
    for(let row = first; row <= last; row += 1) {
        const list = crossings[row - first];
        if(list.length < 2) continue;
        list.sort((p, q) => p - q);
        const offset = row * width;
        for(let k = 0; k + 1 < list.length; k += 2) {
            const from = Math.max(0, Math.ceil(list[k] - 0.5));
            const to = Math.min(width - 1, Math.ceil(list[k + 1] - 0.5) - 1);
            for(let column = from; column <= to; column += 1) { grid[offset + column] = label; filled += 1; }
        }
    }
    return filled;
};

/* Distances on the grid, measured the cheap way (3 for a step along a side, 4 for a diagonal one), from every
   square where `source(index)` is true. With `labels`, each square also learns which labelled square it is
   nearest to. Returns an Int32Array of distances (in thirds of a square). */
const distances = (width, height, source, labels) => {
    const FAR = 1 << 29;
    const dist = new Int32Array(width * height);
    for(let index = 0; index < dist.length; index += 1) dist[index] = source(index) ? 0 : FAR;
    const relax = (index, other, cost) => {
        const through = dist[other] + cost;
        if(through < dist[index]) { dist[index] = through; if(labels) labels[index] = labels[other]; }
    };
    for(let y = 0; y < height; y += 1) {
        for(let x = 0; x < width; x += 1) {
            const index = y * width + x;
            if(dist[index] === 0) continue;
            if(x > 0) relax(index, index - 1, 3);
            if(y > 0) {
                relax(index, index - width, 3);
                if(x > 0) relax(index, index - width - 1, 4);
                if(x < width - 1) relax(index, index - width + 1, 4);
            }
        }
    }
    for(let y = height - 1; y >= 0; y -= 1) {
        for(let x = width - 1; x >= 0; x -= 1) {
            const index = y * width + x;
            if(dist[index] === 0) continue;
            if(x < width - 1) relax(index, index + 1, 3);
            if(y < height - 1) {
                relax(index, index + width, 3);
                if(x < width - 1) relax(index, index + width + 1, 4);
                if(x > 0) relax(index, index + width - 1, 4);
            }
        }
    }
    return dist;
};

/* The county shapes in the map files do not touch: there is a gap of about one map unit between neighbours.
   Close every gap up to 2 × `reach` squares wide by giving its squares to the nearest county, without
   letting the state grow outwards (a "closing": grow everything by `reach`, then shrink the result by the
   same amount – what was added and survives the shrinking lies between counties, not around them). */
const closeGaps = (grid, width, height, reach) => {
    const nearest = Int32Array.from(grid);
    const out = distances(width, height, index => grid[index] !== EMPTY, nearest);
    const limit = Math.round(reach * 3);
    /* How far is each square from the outside of the grown shape? (The edge of the grid counts as outside.) */
    const grown = index => out[index] <= limit;
    const inside = distances(width, height, index => {
        if(!grown(index)) return true;
        const x = index % width, y = (index - x) / width;
        return x === 0 || y === 0 || x === width - 1 || y === height - 1;
    }, null);
    let added = 0;
    for(let index = 0; index < grid.length; index += 1) {
        if(grid[index] !== EMPTY || !grown(index)) continue;
        if(inside[index] > limit) { grid[index] = nearest[index]; added += 1; }
    }
    return added;
};

/* Pin-holes: where three or four counties meet, the gap between them can be wider than a border's and stay
   open. Every pocket of empty squares that is closed in on all sides and no bigger than `largest` squares is
   shared out among the counties around it (a real lake is bigger, and stays). Returns the squares filled. */
const fillHoles = (grid, width, height, largest) => {
    const seen = new Uint8Array(grid.length);
    const queue = new Int32Array(grid.length);
    let filled = 0;
    for(let start = 0; start < grid.length; start += 1) {
        if(grid[start] !== EMPTY || seen[start]) continue;
        let head = 0, tail = 0, open = false;
        queue[tail++] = start; seen[start] = 1;
        while(head < tail) {
            const index = queue[head++];
            const x = index % width;
            if(x === 0 || x === width - 1 || index < width || index + width >= grid.length) open = true;
            if(x > 0 && !seen[index - 1] && grid[index - 1] === EMPTY) { seen[index - 1] = 1; queue[tail++] = index - 1; }
            if(x < width - 1 && !seen[index + 1] && grid[index + 1] === EMPTY) { seen[index + 1] = 1; queue[tail++] = index + 1; }
            if(index >= width && !seen[index - width] && grid[index - width] === EMPTY) { seen[index - width] = 1; queue[tail++] = index - width; }
            if(index + width < grid.length && !seen[index + width] && grid[index + width] === EMPTY) { seen[index + width] = 1; queue[tail++] = index + width; }
        }
        if(open || tail > largest) continue;
        /* Fill from the rim inwards: each round, every empty square of the pocket that touches a county joins it. */
        let left = tail;
        for(let round = 0; round < largest && left > 0; round += 1) {
            const joins = [];
            for(let k = 0; k < tail; k += 1) {
                const index = queue[k];
                if(grid[index] !== EMPTY) continue;
                const x = index % width;
                const label = x > 0 && grid[index - 1] !== EMPTY ? grid[index - 1]
                    : x < width - 1 && grid[index + 1] !== EMPTY ? grid[index + 1]
                    : index >= width && grid[index - width] !== EMPTY ? grid[index - width]
                    : index + width < grid.length && grid[index + width] !== EMPTY ? grid[index + width] : EMPTY;
                if(label !== EMPTY) joins.push(index, label);
            }
            if(!joins.length) break;
            for(let k = 0; k < joins.length; k += 2) grid[joins[k]] = joins[k + 1];
            left -= joins.length / 2;
            filled += joins.length / 2;
        }
    }
    return filled;
};

/* Connected pieces of the grid (squares joined along a side) under `same(a, b)`: returns { piece: Int32Array
   (piece number per square, -1 for empty squares), count, sizes, labelOf }. */
const pieces = (grid, width, height) => {
    const piece = new Int32Array(grid.length).fill(-1);
    const sizes = [];
    const labelOf = [];
    const queue = new Int32Array(grid.length);
    for(let start = 0; start < grid.length; start += 1) {
        if(grid[start] === EMPTY || piece[start] !== -1) continue;
        const label = grid[start];
        const id = sizes.length;
        let head = 0, tail = 0, size = 0;
        queue[tail++] = start; piece[start] = id;
        while(head < tail) {
            const index = queue[head++];
            size += 1;
            const x = index % width;
            if(x > 0 && piece[index - 1] === -1 && grid[index - 1] === label) { piece[index - 1] = id; queue[tail++] = index - 1; }
            if(x < width - 1 && piece[index + 1] === -1 && grid[index + 1] === label) { piece[index + 1] = id; queue[tail++] = index + 1; }
            if(index >= width && piece[index - width] === -1 && grid[index - width] === label) { piece[index - width] = id; queue[tail++] = index - width; }
            if(index + width < grid.length && piece[index + width] === -1 && grid[index + width] === label) { piece[index + width] = id; queue[tail++] = index + width; }
        }
        sizes.push(size);
        labelOf.push(label);
    }
    return { piece, count: sizes.length, sizes, labelOf };
};

/* Make every label one connected piece: of a label's pieces the biggest stays, and each smaller one is handed
   to whichever other label it shares the longest border with (if it touches none it is left alone – an
   island). `canTake(label, other)` may veto a hand-over. Returns the number of squares that changed hands. */
const mergeStrays = (grid, width, height, canTake) => {
    let moved = 0;
    for(let round = 0; round < 4; round += 1) {
        const found = pieces(grid, width, height);
        const biggest = new Map();
        for(let id = 0; id < found.count; id += 1) {
            const label = found.labelOf[id];
            if(!biggest.has(label) || found.sizes[id] > found.sizes[biggest.get(label)]) biggest.set(label, id);
        }
        const strays = [];
        for(let id = 0; id < found.count; id += 1) if(biggest.get(found.labelOf[id]) !== id) strays.push(id);
        if(!strays.length) break;
        const isStray = new Uint8Array(found.count);
        strays.forEach(id => { isStray[id] = 1; });
        const borders = new Map();                                // stray piece → Map(neighbouring label → length)
        const note = (a, b) => {
            const id = found.piece[a];
            if(id === -1 || !isStray[id]) return;
            const other = grid[b];
            if(other === EMPTY || other === grid[a]) return;
            if(canTake && !canTake(grid[a], other)) return;
            let map = borders.get(id);
            if(!map) { map = new Map(); borders.set(id, map); }
            map.set(other, (map.get(other) || 0) + 1);
        };
        for(let y = 0; y < height; y += 1) {
            for(let x = 0; x < width; x += 1) {
                const index = y * width + x;
                if(grid[index] === EMPTY) continue;
                if(x < width - 1) { note(index, index + 1); note(index + 1, index); }
                if(y < height - 1) { note(index, index + width); note(index + width, index); }
            }
        }
        const target = new Map();
        borders.forEach((map, id) => {
            let best = null, length = 0;
            map.forEach((value, label) => { if(value > length || (value === length && (best === null || label < best))) { best = label; length = value; } });
            if(best !== null) target.set(id, best);
        });
        if(!target.size) break;
        let changed = 0;
        for(let index = 0; index < grid.length; index += 1) {
            const id = found.piece[index];
            if(id !== -1 && target.has(id)) { grid[index] = target.get(id); changed += 1; }
        }
        moved += changed;
        if(!changed) break;
    }
    return moved;
};

module.exports = { EMPTY, makeGrid, fillRings, distances, closeGaps, fillHoles, pieces, mergeStrays };
