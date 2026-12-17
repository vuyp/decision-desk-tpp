/* Decision Desk – engine/geo/svg.js
   Reads the county maps that Better Election Maps ships (one SVG per state: a path per county, plus markers
   for the state's cities). Pure text in, plain numbers out – no page, no DOM – so it runs in tests as well.

   Only as much SVG as those files use is understood: paths made of lines (curves and arcs are flattened to
   a few straight pieces), and groups that are moved or scaled. */

"use strict";

const TOKEN = /[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;
const ARGS = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
/* A command is one letter. (A number may have a letter in it too: "9.8e-4", as drawing programs write a
   very small one. Read as a command, it ended the shape then and there – a borough of Alaska came out as
   the first stretch of its coast.) */
const isCommand = token => token.length === 1 && /[a-zA-Z]/.test(token);
/* Does a path's `d` have such a number in it? (READING, below.) */
const EXPONENT = /\d[eE][-+]?\d/;

/* A path's `d` as a list of rings (closed outlines), each a list of [x, y]. */
const parsePath = d => {
    const tokens = String(d || "").match(TOKEN) || [];
    const rings = [];
    let ring = null;
    let x = 0, y = 0, startX = 0, startY = 0;
    let command = null;
    let index = 0;
    const next = () => Number(tokens[index++]);
    const push = (px, py) => {
        if(!ring) { ring = [[startX, startY]]; rings.push(ring); }
        const last = ring[ring.length - 1];
        if(last[0] !== px || last[1] !== py) ring.push([px, py]);
    };
    const curve = (points, steps) => {
        /* A Bézier curve through `points` (control points included), cut into `steps` straight pieces. */
        for(let step = 1; step <= steps; step += 1) {
            const t = step / steps;
            let work = points.map(point => point.slice());
            while(work.length > 1) {
                const shorter = [];
                for(let k = 0; k + 1 < work.length; k += 1) shorter.push([work[k][0] + (work[k + 1][0] - work[k][0]) * t, work[k][1] + (work[k + 1][1] - work[k][1]) * t]);
                work = shorter;
            }
            push(work[0][0], work[0][1]);
        }
    };
    while(index < tokens.length) {
        if(isCommand(tokens[index])) command = tokens[index++];
        if(!command) break;
        const lower = command.toLowerCase();
        const relative = command === lower;
        const count = ARGS[lower];
        if(count === undefined) break;                                 // not a path command: give up quietly
        if(count > 0 && index + count > tokens.length) break;
        if(lower === "z") {
            x = startX; y = startY; ring = null;
            if(index < tokens.length && !isCommand(tokens[index])) break;
            continue;
        }
        const numbers = [];
        for(let k = 0; k < count; k += 1) numbers.push(next());
        if(numbers.some(value => !Number.isFinite(value))) break;
        const ax = relative ? x : 0, ay = relative ? y : 0;
        if(lower === "m") {
            x = ax + numbers[0]; y = ay + numbers[1];
            startX = x; startY = y;
            ring = [[x, y]];
            rings.push(ring);
            command = relative ? "l" : "L";                             // further pairs are lines
        } else if(lower === "l" || lower === "t") {
            x = ax + numbers[0]; y = ay + numbers[1]; push(x, y);
        } else if(lower === "h") {
            x = ax + numbers[0]; push(x, y);
        } else if(lower === "v") {
            y = ay + numbers[0]; push(x, y);
        } else if(lower === "c") {
            curve([[x, y], [ax + numbers[0], ay + numbers[1]], [ax + numbers[2], ay + numbers[3]], [ax + numbers[4], ay + numbers[5]]], 4);
            x = ax + numbers[4]; y = ay + numbers[5];
        } else if(lower === "s" || lower === "q") {
            curve([[x, y], [ax + numbers[0], ay + numbers[1]], [ax + numbers[2], ay + numbers[3]]], 3);
            x = ax + numbers[2]; y = ay + numbers[3];
        } else if(lower === "a") {
            /* The maps only use arcs to round corners by half a unit: the chord is close enough. */
            x = ax + numbers[5]; y = ay + numbers[6]; push(x, y);
        }
    }
    return rings.filter(points => points.length >= 3);
};

/* Transforms as [a, b, c, d, e, f]:  x' = a·x + c·y + e,  y' = b·x + d·y + f. */
const IDENTITY = [1, 0, 0, 1, 0, 0];
const multiply = (m, n) => [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]
];
const parseTransform = text => {
    let matrix = IDENTITY;
    const pattern = /(matrix|translate|scale)\s*\(([^)]*)\)/g;
    let match;
    while((match = pattern.exec(String(text || ""))) !== null) {
        const values = (match[2].match(TOKEN) || []).map(Number);
        let step = IDENTITY;
        if(match[1] === "matrix" && values.length === 6) step = values;
        else if(match[1] === "translate" && values.length >= 1) step = [1, 0, 0, 1, values[0], values[1] || 0];
        else if(match[1] === "scale" && values.length >= 1) step = [values[0], 0, 0, values.length > 1 ? values[1] : values[0], 0, 0];
        matrix = multiply(matrix, step);
    }
    return matrix;
};
const apply = (matrix, point) => [matrix[0] * point[0] + matrix[2] * point[1] + matrix[4], matrix[1] * point[0] + matrix[3] * point[1] + matrix[5]];

const attributes = text => {
    const out = {};
    const pattern = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let match;
    while((match = pattern.exec(text)) !== null) out[match[1]] = match[2] !== undefined ? match[2] : match[3];
    return out;
};

/* Walk the tags of an SVG file in order, keeping track of the groups each one sits in.
   visit({ tag, attrs, matrix, groups, text }) is called for every opening (or self-closing) tag; `text` is the
   text that follows the tag, up to the next tag. */
const walk = (source, visit) => {
    const pattern = /<(\/?)([A-Za-z][\w:.-]*)((?:[^<>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
    const stack = [{ tag: "", matrix: IDENTITY, attrs: {} }];
    let match;
    while((match = pattern.exec(source)) !== null) {
        const closing = match[1] === "/";
        const tag = match[2];
        if(closing) {
            for(let k = stack.length - 1; k > 0; k -= 1) if(stack[k].tag === tag) { stack.length = k; break; }
            continue;
        }
        const attrs = attributes(match[3]);
        const parent = stack[stack.length - 1];
        const matrix = attrs.transform ? multiply(parent.matrix, parseTransform(attrs.transform)) : parent.matrix;
        const after = source.indexOf("<", pattern.lastIndex);
        visit({ tag, attrs, matrix, groups: stack.slice(1), text: source.slice(pattern.lastIndex, after === -1 ? source.length : after) });
        if(match[4] !== "/") stack.push({ tag, matrix, attrs });
    }
};

const viewBoxOf = source => {
    const match = /<svg\b[^>]*?\bviewBox\s*=\s*["']([^"']*)["']/.exec(source);
    const values = match ? (match[1].match(TOKEN) || []).map(Number) : [];
    if(values.length === 4 && values.every(Number.isFinite) && values[2] > 0 && values[3] > 0) return values;
    const width = /<svg\b[^>]*?\bwidth\s*=\s*["']([\d.]+)/.exec(source);
    const height = /<svg\b[^>]*?\bheight\s*=\s*["']([\d.]+)/.exec(source);
    return width && height ? [0, 0, Number(width[1]), Number(height[1])] : null;
};

/* How shapes are read. 2: numbers written with an exponent are numbers. A map with such a number in one of
   its shapes was read wrongly before (Alaska: eight boroughs; Maryland: Prince George's County; Wisconsin:
   Outagamie County): `reading` says so, for whoever kept something that was laid out on the old shapes. */
const READING = 2;

/* A state's county map: { viewBox: [x, y, width, height], shapes: [{ id, rings }], cities: [{ x, y, level, name }],
   frame, reading }. Every path that carries an id counts as a shape (the caller matches them to counties by
   name); city markers are the groups Better Election Maps marks with class "city lvlN". All coordinates are
   the file's own (every group's shift or scaling applied); `frame` is the transform of the group the shapes
   sit in, for whoever needs to draw into that group. `reading`: 1 for a map every version read the same way,
   READING for one whose shapes are read differently now. */
const readCountyMap = source => {
    const text = String(source || "");
    const map = { viewBox: viewBoxOf(text), shapes: [], cities: [], frame: IDENTITY.slice(), reading: 1 };
    let framed = false;
    let city = null;
    walk(text, node => {
        const inCities = node.groups.some(group => group.attrs.id === "cities");
        if(node.tag === "path" && node.attrs.d && node.attrs.id && !inCities) {
            if(node.groups.some(group => group.tag === "defs" || group.tag === "clipPath" || group.tag === "mask")) return;
            const rings = parsePath(node.attrs.d).map(ring => ring.map(point => apply(node.matrix, point)));
            if(rings.length) map.shapes.push({ id: node.attrs.id, rings });
            if(EXPONENT.test(node.attrs.d)) map.reading = READING;
            if(rings.length && !framed) { framed = true; map.frame = (node.groups.length ? node.groups[node.groups.length - 1].matrix : IDENTITY).slice(); }
            return;
        }
        if(node.tag === "g" && /\bcity\b/.test(node.attrs.class || "")) {
            const level = /\blvl(\d)\b/.exec(node.attrs.class || "");
            const at = apply(node.matrix, [0, 0]);
            city = { x: at[0], y: at[1], level: level ? Number(level[1]) : 3, name: "" };
            if(Number.isFinite(city.x) && Number.isFinite(city.y)) map.cities.push(city);
            return;
        }
        if(node.tag === "text" && city && !city.name && node.groups.some(group => /\bcity\b/.test(group.attrs.class || ""))) {
            city.name = node.text.replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/\s+/g, " ").trim();
        }
    });
    return map;
};

/* County names differ a little between the game ("St. Louis County", "Anchorage Municipality") and the map
   files ("St_Louis", "Anchorage"): compare them by what is left when the differences are taken out. */
const KIND = /\b(county|parish|borough|municipality|census area|city and borough|municipio)\b/g;
const plainName = name => String(name || "").toLowerCase().replace(/_/g, " ").replace(/\./g, "").replace(/&/g, " and ").replace(/\bsaint\b/g, "st").replace(/\bsainte\b/g, "ste").trim();
const keyOf = name => plainName(name).replace(KIND, " ").replace(/[^a-z0-9]+/g, "");
const fullKeyOf = name => plainName(name).replace(/[^a-z0-9]+/g, "");

/* Which shape belongs to which county? Returns an array (one entry per county name) of shape indexes, -1
   where no shape was found. Exact names win; then names without "County"/"Parish"/…; a shape is used once. */
const matchCounties = (names, shapes) => {
    const used = new Set();
    const result = names.map(() => -1);
    const passes = [
        [fullKeyOf, fullKeyOf],
        [keyOf, fullKeyOf],
        [keyOf, keyOf],
        /* "Fairfax city" against a shape called "Fairfax_City", "Baltimore city" against "Baltimore_City" … */
        [name => fullKeyOf(name).replace(/city$/, ""), id => fullKeyOf(id).replace(/city$/, "")]
    ];
    passes.forEach(([nameKey, shapeKey]) => {
        const table = new Map();
        shapes.forEach((shape, index) => {
            if(used.has(index)) return;
            const key = shapeKey(shape.id);
            if(key && !table.has(key)) table.set(key, index);
        });
        names.forEach((name, position) => {
            if(result[position] !== -1) return;
            const key = nameKey(name);
            const index = key ? table.get(key) : undefined;
            if(index === undefined || used.has(index)) return;
            result[position] = index;
            used.add(index);
        });
    });
    return result;
};

/* The transform that undoes `matrix`. */
const invert = matrix => {
    const det = matrix[0] * matrix[3] - matrix[1] * matrix[2];
    if(!det) return IDENTITY.slice();
    return [matrix[3] / det, -matrix[1] / det, -matrix[2] / det, matrix[0] / det,
        (matrix[2] * matrix[5] - matrix[3] * matrix[4]) / det, (matrix[1] * matrix[4] - matrix[0] * matrix[5]) / det].map(value => value + 0);
};

module.exports = { parsePath, parseTransform, readCountyMap, matchCounties, keyOf, fullKeyOf, walk, viewBoxOf, invert, apply, READING };
