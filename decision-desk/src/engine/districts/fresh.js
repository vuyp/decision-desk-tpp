/* Decision Desk – engine/districts/fresh.js
   A map from a clean sheet.

   A commission that draws without regard to the map before it, or a court replacing a gerrymander, does not
   move the old lines about: it starts over. This gives it the first sketch – the state halved by the
   shortest line that leaves the right share of people on either side, each half halved again, down to
   single districts – which is blind to parties and to the old map alike. Counties are kept whole wherever
   the numbers let them. The sketch is then finished like any other plan (draw.js): numbers made equal,
   lines tidied along county borders.

   Pure. */

"use strict";

const ANGLES = 8;                             // the directions a dividing line is tried in
const KEEP_WHOLE = 0.5;                       // a county of up to half a district is not cut by a first line …
const GIVE = 0.04;                            // … if that leaves the two sides within this much of a district of their shares

/* freshPlan({ mesh, data, districts }) → Int16Array: the district (0 … districts-1) of every unit. */
const freshPlan = ({ mesh, data, districts }) => {
    const units = mesh.units, count = units.length;
    const assign = new Int16Array(count).fill(0);
    if(!(districts >= 2) || count < 2) return assign;
    let total = 0;
    for(let unit = 0; unit < count; unit += 1) total += data.pop[unit];
    const ideal = total / districts || 1;
    const countyPop = new Float64Array(mesh.counties.length);
    for(let unit = 0; unit < count; unit += 1) countyPop[units[unit].county] += data.pop[unit];

    const side = new Int32Array(count);           // a running mark: which half a unit is on in the split at hand
    const seen = new Int32Array(count);
    let mark = 0, tick = 0, next = 0;

    /* The connected pieces of the units marked `label`, biggest (in people) first. */
    const piecesOf = (list, label) => {
        const found = [];
        tick += 1;
        list.forEach(start => {
            if(side[start] !== label || seen[start] === tick) return;
            const piece = [start];
            let people = 0;
            seen[start] = tick;
            for(let head = 0; head < piece.length; head += 1) {
                people += data.pop[piece[head]];
                const links = mesh.links[piece[head]];
                for(let k = 0; k < links.length; k += 1) {
                    const other = links[k].to;
                    if(side[other] === label && seen[other] !== tick) { seen[other] = tick; piece.push(other); }
                }
            }
            found.push({ units: piece, people });
        });
        return found.sort((a, b) => b.people - a.people || b.units.length - a.units.length);
    };

    const split = (list, seats) => {
        if(seats <= 1 || list.length < 2) {
            const district = Math.min(districts - 1, next);
            next += Math.max(1, seats);
            list.forEach(unit => { assign[unit] = district; });
            return;
        }
        const a = Math.floor(seats / 2), b = seats - a;
        let people = 0;
        list.forEach(unit => { people += data.pop[unit]; });
        const want = people * a / seats;
        let best = null;
        for(let k = 0; k < ANGLES; k += 1) {
            const angle = Math.PI * k / ANGLES, cos = Math.cos(angle), sin = Math.sin(angle);
            const order = list.slice().sort((p, q) => (units[p].x * cos + units[p].y * sin) - (units[q].x * cos + units[q].y * sin) || p - q);
            /* Where along the line the first side ends: at a county's edge if that is near enough the mark. */
            let run = 0, at = -1, off = Infinity, atAny = -1, offAny = Infinity;
            for(let i = 1; i < order.length; i += 1) {
                run += data.pop[order[i - 1]];
                if(i < a || order.length - i < b) continue;
                const miss = Math.abs(run - want);
                if(miss < offAny) { offAny = miss; atAny = i; }
                const before = units[order[i - 1]].county, after = units[order[i]].county;
                if((before !== after || countyPop[before] > KEEP_WHOLE * ideal) && miss < off) { off = miss; at = i; }
            }
            if(atAny === -1) continue;
            if(at === -1 || off > GIVE * ideal) at = atAny;
            mark += 2;
            for(let i = 0; i < order.length; i += 1) side[order[i]] = i < at ? mark : mark + 1;
            /* The line's length, and what it leaves in pieces. */
            let length = 0;
            for(let i = 0; i < at; i += 1) {
                const links = mesh.links[order[i]];
                for(let j = 0; j < links.length; j += 1) if(side[links[j].to] === mark + 1) length += links[j].length + 1e-6;
            }
            const loose = piecesOf(order, mark).length + piecesOf(order, mark + 1).length - 2;
            const score = length * (1 + loose);
            if(!best || score < best.score - 1e-9) best = { score, order, at };
        }
        if(!best) { split(list, 1); next += seats - 1; return; }
        mark += 2;
        const first = mark, second = mark + 1;
        best.order.forEach((unit, i) => { side[unit] = i < best.at ? first : second; });
        /* A side in pieces keeps its biggest; the rest goes over, where it touches the other side. */
        [[first, second, a], [second, first, b]].forEach(([label, other, least]) => {
            const found = piecesOf(best.order, label);
            let left = found.reduce((sum, piece) => sum + piece.units.length, 0);
            found.slice(1).forEach(piece => {
                if(left - piece.units.length < least) return;
                if(!piece.units.some(unit => mesh.links[unit].some(link => side[link.to] === other))) return;
                piece.units.forEach(unit => { side[unit] = other; });
                left -= piece.units.length;
            });
        });
        const one = best.order.filter(unit => side[unit] === first), two = best.order.filter(unit => side[unit] === second);
        if(one.length < a || two.length < b) { split(list, 1); next += seats - 1; return; }
        split(one, a);
        split(two, b);
    };

    const all = [];
    for(let unit = 0; unit < count; unit += 1) all.push(unit);
    split(all, districts);
    /* (Should a corner of the state have had too few pieces for its seats, the districts that came of it are
       numbered without gaps: whoever finishes the plan makes room for the missing ones.) */
    const used = new Int16Array(districts).fill(-1);
    let made = 0;
    for(let unit = 0; unit < count; unit += 1) if(used[assign[unit]] === -1) used[assign[unit]] = 0;
    for(let district = 0; district < districts; district += 1) if(used[district] === 0) used[district] = made++;
    if(made < districts) for(let unit = 0; unit < count; unit += 1) assign[unit] = used[assign[unit]];
    return assign;
};

module.exports = { freshPlan };
