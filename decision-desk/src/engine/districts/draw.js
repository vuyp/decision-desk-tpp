/* Decision Desk – engine/districts/draw.js
   Drawing a state's congressional districts.

   Real maps are not drawn on a blank sheet. Whoever holds the pen starts from the map in force and changes
   it: the census has moved people around, so every district has to be brought back to the same population;
   a state that gained a seat needs room made for it where the growth was, one that lost a seat has to fold
   a district into its neighbours; and the pen is held by somebody – a legislature that wants its own party
   to win more seats, a commission told to keep counties whole and districts compact, a court that changes
   as little as it can.

   Nor are they drawn out of loose pieces. A district is built from whole counties, and a mapmaker moves
   counties: this one to the district next door, that one back in exchange. A county is only cut when there
   is a reason – it holds more people than a district may, or the numbers cannot be made equal with whole
   counties, or (in a gerrymander) there is a seat in it – and a county that is cut is cut once, along a line
   that keeps its towns together where it can. Some states go further and forbid cutting a county at all.

   That is what happens here. Starting from the current plan, ground is passed across district lines, each
   pass judged by what it does to the whole plan:

       numbers      every district within about half a per cent of the same population
       shape        compact districts (measured the usual way: area against the square of the perimeter)
       counties     as few counties cut as possible
       communities  where a county is cut, the line runs where few people live along it
       continuity   people stay in the district they were in unless there is a reason to move them
       politics     what the mapmaker is after: as many seats as it can get for its own party, each as
                    safe as it thinks a seat has to be; or as many close seats as it can make; or a given
                    mix of seats (so many safe, leaning and competitive ones for each side); or given
                    numbers for particular districts; or nothing at all

   and a district may never be cut into separate pieces. What is passed is one of three things: a single
   cell of a county that is (or thereby becomes) divided; everything a district holds of a county, at once –
   the only way a county that must stay whole can move; or a trade, one piece going over and another coming
   back, which is how numbers are evened out without anybody being pushed far off them on the way. How much
   each aim counts is up to the caller: that is where a gerrymander differs from a commission's map. The
   search is a simulated annealing: early on, passes that make the plan a little worse are sometimes
   accepted, so that it can work its way out of a poor arrangement; by the end only improvements are.

   Deterministic for a given seed. Pure. */

"use strict";

const { Rng } = require("../../util/rng.js");
const { pieces } = require("./layout.js");

const TOLERANCE = 0.005;                    // districts aim to be within half a per cent of the ideal population
const CLIP = 0.3;                           // beyond a 30-point gap a seat is as safe as it gets
const STEP = 0.05;                          // the yardstick for "politics": five points
const BLOCKS = 0.35;                        // how often what a district holds of a divided county is passed as one
const TRADES = 0.3;                         // how often a pass is a trade
const BEYOND = 4;                           // what one district too many in a county costs, in pieces
const FURTHER = 0.5;                        // what a piece of a county costs once the county is cut anyway
const BLOCK_MOST = 60;                      // a district's part of a divided county is passed as one only if it is no more cells than this
const DEFAULTS = { numbers: 1, compact: 0.5, counties: 2.5, communities: 0.5, change: 4, politics: 0.5 };

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/* drawPlan({
       mesh, data            the state's mesh and model.unitData's result for it
       start                 Int16Array: the district each unit is in now (-1 where unknown)
       districts             how many districts the new plan must have
       targets               optional leans (Democratic share minus Republican share, of everyone) the
                             mapmaker wants: one per new district
       byNumber              true: targets[i] is meant for district i; false (default): only the mix matters
       favor                 instead of targets, the seats themselves:
                             { side: 1 (Democrats) | -1 (Republicans), even, spread, worth } – a district
                             counts for what it is likely to be won by: next to nothing while the other side
                             leads in it, nearly `worth` once its own side leads by a couple of `spread`s
                             beyond `even` (the lean at which a seat is a toss-up), and never more than that
                             however far it leads – which is what makes packing the other side's voters into
                             a few districts pay. A mapmaker sure of its numbers (a small spread) makes many
                             seats with thin leads, a careful one (a big spread) fewer and safer ones.
                             { compete: true, even, spread, worth } – a district counts the more the nearer
                             it is to a toss-up.
       weights               { numbers, compact, counties, communities, change, politics } – how much each
                             aim counts. `counties` is the price of cutting a county (half that for every
                             further piece of one that is cut), on a scale where a district one tolerance
                             off its number costs 1; `communities` that of a line straight across a county
                             through ordinary country. (For experiments, `blocks` and `trades` – how often
                             a pass is everything a district holds of a county, and how often it is a
                             trade – can be given with them.)
       whole                 true: no county is divided, unless it holds more people than a district may
                             (the law of Iowa and West Virginia). The districts then come as close to equal
                             as whole counties allow.
       pieces                how many districts a county may be shared between, beyond what its size calls
                             for (default 1: a county smaller than a district is cut once at most)
       tolerance             how far from the ideal a district may be (default 0.5%)
       locks                 optional Uint8Array: units that must stay where they are
       seed                  anything; the same seed gives the same map
       effort                1 = normal; more passes with a bigger number
       trace                 optional, for development: called after each stage with its name and
                             { worst (furthest from equal), cut (county pieces beyond the first), made }
   }) → { assign, districts, born, gone, steps, made, from }
   `born` lists the indexes of districts that are new; `gone` the indexes (of the start plan) that were
   folded into their neighbours. With byNumber the indexes of the surviving districts are unchanged;
   otherwise the caller is expected to hand out numbers afterwards (layout.renumber). */
const drawPlan = ({ mesh, data, start, districts, targets, byNumber, favor: sought, weights, locks, seed, effort, whole, pieces: spare, tolerance, trace }) => {
    const units = mesh.units;
    const count = units.length;
    const countyCount = mesh.counties.length;
    const want = Object.assign({}, DEFAULTS, weights || {});
    const tol = Number.isFinite(tolerance) && tolerance > 0 ? tolerance : TOLERANCE;
    const blockRate = Number.isFinite(want.blocks) ? want.blocks : BLOCKS, tradeRate = Number.isFinite(want.trades) ? want.trades : TRADES;
    const rng = new Rng("draw|" + mesh.stateId + "|" + String(seed === undefined ? 0 : seed));
    const perUnit = mesh.kmPerUnit * mesh.kmPerUnit;
    const unitArea = new Float64Array(count);
    for(let unit = 0; unit < count; unit += 1) unitArea[unit] = units[unit].area / perUnit;
    let total = 0;
    for(let unit = 0; unit < count; unit += 1) total += data.pop[unit];

    const assign = Int16Array.from(start);
    let current = 0;
    for(let unit = 0; unit < count; unit += 1) if(assign[unit] + 1 > current) current = assign[unit] + 1;
    current = Math.max(current, 1);
    const most = Math.max(current, districts) + 1;

    const pop = new Float64Array(most), dem = new Float64Array(most), rep = new Float64Array(most);
    const area = new Float64Array(most), perimeter = new Float64Array(most), members = new Int32Array(most);
    const inCounty = new Int32Array(countyCount * most);
    const parts = new Int32Array(countyCount);                    // how many districts hold some of each county
    let countyPieces = 0;

    /* The units that lie on a district line (one of their neighbours is in another district): the only ones
       a pass can begin with, kept as a list so that the search does not have to look for them. */
    const edgeAt = new Int32Array(count).fill(-1), edgeList = new Int32Array(count);
    let edges = 0;
    const setEdge = unit => {
        const district = assign[unit];
        const links = mesh.links[unit];
        let now = false;
        for(let k = 0; k < links.length; k += 1) if(assign[links[k].to] !== district) { now = true; break; }
        const at = edgeAt[unit];
        if(now && at === -1) { edgeAt[unit] = edges; edgeList[edges++] = unit; }
        else if(!now && at !== -1) { const last = edgeList[--edges]; edgeList[at] = last; edgeAt[last] = at; edgeAt[unit] = -1; }
    };

    const tally = () => {
        pop.fill(0); dem.fill(0); rep.fill(0); area.fill(0); perimeter.fill(0); members.fill(0); inCounty.fill(0); parts.fill(0);
        countyPieces = 0;
        edges = 0; edgeAt.fill(-1);
        for(let unit = 0; unit < count; unit += 1) setEdge(unit);
        for(let unit = 0; unit < count; unit += 1) {
            const district = assign[unit];
            if(district < 0) continue;
            pop[district] += data.pop[unit]; dem[district] += data.dem[unit]; rep[district] += data.rep[unit];
            area[district] += unitArea[unit]; members[district] += 1;
            perimeter[district] += units[unit].edge;
            const links = mesh.links[unit];
            for(let k = 0; k < links.length; k += 1) if(assign[links[k].to] !== district) perimeter[district] += links[k].length;
            const at = units[unit].county * most + district;
            if(inCounty[at] === 0) { countyPieces += 1; parts[units[unit].county] += 1; }
            inCounty[at] += 1;
        }
    };

    /* The counties: which are made of cells, how many people each holds, and between how many districts each
       may be shared – as many as its size calls for and `pieces` more; with `whole`, no more than that. */
    const ideal0 = total / Math.max(1, districts) || 1;
    const extra = whole ? 0 : Math.max(0, Number.isFinite(spare) ? Math.round(spare) : 1);
    const celled = new Uint8Array(countyCount);
    const countyPop = new Float64Array(countyCount);
    const cap = new Int32Array(countyCount);
    for(let unit = 0; unit < count; unit += 1) countyPop[units[unit].county] += data.pop[unit];
    for(let county = 0; county < countyCount; county += 1) {
        celled[county] = mesh.countyUnits[county].length > 1 ? 1 : 0;
        cap[county] = Math.max(1, Math.ceil(countyPop[county] / (ideal0 * (1 + tol)) - 1e-9)) + extra;
    }

    /* What a district line drawn between two cells of one county divides: the length of their border, as a
       share of the county's own width, times how thickly settled the ground on either side is beside the
       county as a whole. A line straight across a county through ordinary country counts 1; one through
       the middle of its town counts several times that, one through its emptiest corner next to nothing. */
    const bond = new Array(count).fill(null);
    if(want.communities > 0) {
        const countyArea = new Float64Array(countyCount), countyKm = new Float64Array(countyCount);
        for(let unit = 0; unit < count; unit += 1) { countyArea[units[unit].county] += unitArea[unit]; countyKm[units[unit].county] += units[unit].area; }
        const dense = unit => (units[unit].area > 0 ? data.pop[unit] / units[unit].area : 0);
        for(let unit = 0; unit < count; unit += 1) {
            const county = units[unit].county;
            if(!celled[county] || !(countyPop[county] > 0) || !(countyArea[county] > 0)) continue;
            const usual = countyPop[county] / countyKm[county];
            const width = Math.sqrt(countyArea[county]);
            const links = mesh.links[unit];
            const row = new Float64Array(links.length);
            for(let k = 0; k < links.length; k += 1) {
                const other = links[k].to;
                if(units[other].county === county) row[k] = links[k].length / width * clamp(0.5 * (dense(unit) + dense(other)) / usual, 0.1, 4);
            }
            bond[unit] = row;
        }
    }

    /* 0. Units the old plan did not cover join the neighbour they share the longest border with. */
    for(let round = 0; round < count; round += 1) {
        let changed = false, left = false;
        for(let unit = 0; unit < count; unit += 1) {
            if(assign[unit] !== -1) continue;
            let best = -1, length = -1;
            mesh.links[unit].forEach(link => {
                const district = assign[link.to];
                if(district >= 0 && link.length > length) { length = link.length; best = district; }
            });
            if(best !== -1) { assign[unit] = best; changed = true; } else left = true;
        }
        if(!left) break;
        if(!changed) { for(let unit = 0; unit < count; unit += 1) if(assign[unit] === -1) assign[unit] = 0; break; }
    }
    tally();
    /* A county that is shared between more districts than that to begin with – the game lists its biggest
       counties for more districts than their size calls for, and so do real maps – may stay so: nobody is
       put out of a county, only kept from coming into one. (Not where counties may not be divided.) */
    if(!whole) for(let county = 0; county < countyCount; county += 1) if(parts[county] > cap[county]) cap[county] = parts[county];

    /* Would taking `unit` out of its district leave the district in more pieces than before? */
    const stamp = new Int32Array(count);
    const queue = new Int32Array(count);
    const around = new Int32Array(64);
    let tick = 0;
    const wanted = new Int32Array(count);
    const cuts = unit => {
        const district = assign[unit];
        const links = mesh.links[unit];
        let near = 0;
        for(let k = 0; k < links.length && near < 64; k += 1) if(assign[links[k].to] === district) around[near++] = links[k].to;
        if(near <= 1) return false;
        /* Its neighbours in the district are looked for from one of them, without passing through the unit:
           first among themselves (most of the time they touch one another, and that settles it), then as
           far through the district as it takes to find them all. */
        tick += 1;
        stamp[unit] = tick;
        for(let k = 1; k < near; k += 1) wanted[around[k]] = tick;
        let head = 0, tail = 0, left = near - 1;
        queue[tail++] = around[0]; stamp[around[0]] = tick;
        while(head < tail && left > 0) {
            const next = mesh.links[queue[head++]];
            for(let k = 0; k < next.length; k += 1) {
                const other = next[k].to;
                if(wanted[other] !== tick || stamp[other] === tick) continue;
                stamp[other] = tick;
                left -= 1;
                queue[tail++] = other;
            }
        }
        if(left === 0) return false;
        /* (everything found so far is the start of the wider search) */
        head = 0;
        while(head < tail && left > 0) {
            const next = mesh.links[queue[head++]];
            for(let k = 0; k < next.length; k += 1) {
                const other = next[k].to;
                if(assign[other] !== district || stamp[other] === tick) continue;
                stamp[other] = tick;
                if(wanted[other] === tick) left -= 1;
                queue[tail++] = other;
            }
        }
        return left > 0;
    };

    /* The same for a block of units (all in `district`) taken out together. */
    const mark = new Int32Array(count);
    const ring = new Int32Array(count);
    let markTick = 0;
    const cutsBlock = (buf, size, district) => {
        markTick += 1;
        for(let i = 0; i < size; i += 1) mark[buf[i]] = markTick;
        tick += 1;
        let near = 0;
        for(let i = 0; i < size; i += 1) {
            const links = mesh.links[buf[i]];
            for(let k = 0; k < links.length; k += 1) {
                const other = links[k].to;
                if(assign[other] !== district || mark[other] === markTick || stamp[other] === tick) continue;
                stamp[other] = tick;
                ring[near++] = other;
            }
        }
        if(near <= 1) return false;
        tick += 1;
        let head = 0, tail = 0;
        queue[tail++] = ring[0]; stamp[ring[0]] = tick;
        while(head < tail) {
            const links = mesh.links[queue[head++]];
            for(let k = 0; k < links.length; k += 1) {
                const other = links[k].to;
                if(assign[other] !== district || mark[other] === markTick || stamp[other] === tick) continue;
                stamp[other] = tick;
                queue[tail++] = other;
            }
        }
        for(let k = 1; k < near; k += 1) if(stamp[ring[k]] !== tick) return true;
        return false;
    };

    /* Everything the district of `unit` holds of the unit's county around it: the unit and whatever of the
       same county and district hangs together with it. Fills `buf`, returns how many. */
    const seen = new Int32Array(count);
    let seenTick = 0;
    const gather = (buf, unit) => {
        const county = units[unit].county, district = assign[unit];
        seenTick += 1;
        let size = 0;
        buf[size++] = unit; seen[unit] = seenTick;
        for(let head = 0; head < size; head += 1) {
            const links = mesh.links[buf[head]];
            for(let k = 0; k < links.length; k += 1) {
                const other = links[k].to;
                if(seen[other] === seenTick || assign[other] !== district || units[other].county !== county) continue;
                seen[other] = seenTick;
                buf[size++] = other;
            }
        }
        return size;
    };
    const lockedIn = (buf, size) => { for(let i = 0; i < size; i += 1) if(locks[buf[i]]) return true; return false; };

    const born = [], gone = [];

    /* 1a. A seat gained: make room where the surplus of people is greatest. */
    const carve = () => {
        const ideal = total / (current + 1);
        /* Candidate centres: every third unit of the most over-populated districts. */
        const order = [];
        for(let district = 0; district < current; district += 1) order.push(district);
        order.sort((a, b) => pop[b] - pop[a] || a - b);
        const crowded = new Set(order.slice(0, Math.max(3, Math.ceil(current / 4))));
        const taken = new Uint8Array(count);
        const kept = new Int32Array(most), out = new Float64Array(most);
        const grow = centre => {
            /* A compact, connected ball of units around `centre` holding one district's worth of people – of
               whole counties, where counties may not be divided. No district gives it the last of its ground. */
            const ball = [];
            taken.fill(0);
            kept.set(members);
            out.fill(0);
            let people = 0, gain = 0;
            const frontier = new Map();
            const worth = unit => { const district = assign[unit]; return data.pop[unit] * (pop[district] - ideal) / Math.max(1, pop[district]); };
            const reach = unit => mesh.links[unit].forEach(link => {
                if(taken[link.to] || (locks && locks[link.to])) return;
                if(!frontier.has(link.to)) frontier.set(link.to, Math.hypot(units[link.to].x - units[centre].x, units[link.to].y - units[centre].y) + (link.water ? 1e6 : 0));
            });
            const group = unit => (whole && celled[units[unit].county] && cap[units[unit].county] === 1 ? mesh.countyUnits[units[unit].county].filter(other => !taken[other] && !(locks && locks[other])) : [unit]);
            const weigh = list => list.reduce((sum, unit) => sum + data.pop[unit], 0);
            const spared = list => {
                list.forEach(unit => { kept[assign[unit]] -= 1; });
                if(list.every(unit => kept[assign[unit]] > 0)) return true;
                list.forEach(unit => { kept[assign[unit]] += 1; });
                return false;
            };
            const take = list => list.forEach(unit => { taken[unit] = 1; ball.push(unit); people += data.pop[unit]; out[assign[unit]] += data.pop[unit]; gain += worth(unit); frontier.delete(unit); });
            const first = group(centre);
            if(first.length && spared(first)) {
                take(first);
                first.forEach(reach);
            }
            while(people < 0.97 * ideal && frontier.size) {
                let next = -1, nearest = Infinity;
                frontier.forEach((distance, unit) => { if(distance < nearest || (distance === nearest && unit < next)) { nearest = distance; next = unit; } });
                frontier.delete(next);
                if(taken[next]) continue;
                const list = group(next);
                /* (With whole counties one county too many cannot be put right by moving the line a little.) */
                if(people + weigh(list) > 1.08 * ideal && (whole || people > 0.8 * ideal)) continue;
                if(!spared(list)) continue;
                take(list);
                list.forEach(reach);
            }
            /* How far from equal the plan would be with this district in it: every district's distance from
               its share, the new one's too. */
            let off = Math.abs(people - ideal);
            for(let district = 0; district < current; district += 1) off += Math.abs(pop[district] - out[district] - ideal);
            return { ball, people, gain, off };
        };
        /* The district that takes most of the surplus – or, of whole counties, the one that leaves the plan
           nearest to equal: there the search that follows has far fewer ways to put it right. */
        let best = null;
        let looked = 0;
        for(let unit = 0; unit < count; unit += 1) {
            if((!whole && !crowded.has(assign[unit])) || (locks && locks[unit])) continue;
            looked += 1;
            if(!whole && looked % 3 !== 0 && count > 60) continue;
            const result = grow(unit);
            if(result.people < 0.6 * ideal) continue;
            if(!best || (whole ? result.off < best.off : result.gain > best.gain)) best = result;
        }
        if(!best) {
            /* A very small state: start the new district on the most crowded district's densest unit – or on
               the next one that can spare it. */
            const centres = [];
            for(let unit = 0; unit < count; unit += 1) if(!(locks && locks[unit])) centres.push(unit);
            centres.sort((a, b) => pop[assign[b]] - pop[assign[a]] || units[b].density - units[a].density || a - b);
            for(let k = 0; k < centres.length && !(best && best.ball.length); k += 1) best = grow(centres[k]);
            if(!best) best = { ball: [] };
        }
        best.ball.forEach(unit => { assign[unit] = current; });
        born.push(current);
        current += 1;
        tally();
    };

    /* 1b. A seat lost: fold a district into its neighbours, emptiest neighbour first. */
    const dissolve = district => {
        for(let guard = 0; guard < count; guard += 1) {
            let pick = -1, into = -1, least = Infinity;
            for(let unit = 0; unit < count; unit += 1) {
                if(assign[unit] !== district) continue;
                const links = mesh.links[unit];
                for(let k = 0; k < links.length; k += 1) {
                    const other = assign[links[k].to];
                    if(other < 0 || other === district) continue;
                    const score = pop[other] - links[k].length;          // emptiest first; among equals the longer border
                    if(score < least) { least = score; pick = unit; into = other; }
                }
            }
            if(pick === -1) break;
            assign[pick] = into;
            pop[into] += data.pop[pick];
        }
        for(let unit = 0; unit < count; unit += 1) if(assign[unit] === district) assign[unit] = district === 0 ? 1 : 0;
        /* Close the gap in the numbering: the last district takes the freed index. */
        const last = current - 1;
        if(district !== last) for(let unit = 0; unit < count; unit += 1) if(assign[unit] === last) assign[unit] = district;
        current -= 1;
        tally();
        return last;
    };

    const original = current;
    const renamed = new Map();                                    // index now → index in the start plan
    for(let district = 0; district < current; district += 1) renamed.set(district, district);
    while(current < districts) carve();
    while(current > districts && current > 1) {
        let victim = current - 1;
        if(!byNumber) {
            victim = 0;
            for(let district = 1; district < current; district += 1) if(pop[district] < pop[victim]) victim = district;
        }
        gone.push(renamed.has(victim) ? renamed.get(victim) : victim);
        const last = dissolve(victim);
        if(victim !== last) renamed.set(victim, renamed.get(last));
        renamed.delete(last);
    }
    const n = current;
    const ideal = total / n;

    /* 1c. Where counties may not be divided, a county that is goes whole to the district that holds most
       of its people (or to the one that holds a locked unit of it). A district left without ground by that
       takes back the county it had most of. And a county too big for one district, shared between more
       districts than its size calls for, is left to those that hold most of it: every other cell of it
       joins whichever of them it lies against. */
    const heal = () => {
        let healed = 0;
        const claims = [];
        for(let district = 0; district < n; district += 1) claims.push([]);
        for(let county = 0; county < countyCount; county += 1) {
            if(cap[county] > 1 && parts[county] > cap[county]) {
                const list = mesh.countyUnits[county];
                const share = new Map();
                list.forEach(unit => { const district = assign[unit]; share.set(district, (share.get(district) || 0) + data.pop[unit] + (locks && locks[unit] ? total : 0)); });
                const keep = new Set(Array.from(share.entries()).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, cap[county]).map(entry => entry[0]));
                for(let round = 0; round < list.length; round += 1) {
                    let moved = false, left = false;
                    list.forEach(unit => {
                        if(keep.has(assign[unit])) return;
                        let into = -1, length = -1;
                        mesh.links[unit].forEach(link => { if(units[link.to].county === county && keep.has(assign[link.to]) && link.length > length) { length = link.length; into = assign[link.to]; } });
                        if(into === -1) { left = true; return; }
                        assign[unit] = into;
                        moved = true;
                    });
                    if(!left || !moved) break;
                }
                healed += 1;
                continue;
            }
            if(cap[county] !== 1 || parts[county] <= 1) continue;
            const list = mesh.countyUnits[county];
            const share = new Map();
            let keep = -1;
            list.forEach(unit => { const district = assign[unit]; share.set(district, (share.get(district) || 0) + data.pop[unit]); if(locks && locks[unit]) keep = district; });
            const fixed = keep !== -1;
            let top = -1;
            share.forEach((people, district) => {
                if(district >= 0 && district < n) claims[district].push({ county, people, fixed });
                if(!fixed && (people > top || (people === top && district < keep))) { top = people; keep = district; }
            });
            list.forEach(unit => { assign[unit] = keep; });
            healed += 1;
        }
        if(!healed) return 0;
        tally();
        for(let district = 0; district < n; district += 1) {
            if(members[district] > 0) continue;
            const claim = claims[district].filter(item => !item.fixed).sort((a, b) => b.people - a.people || a.county - b.county)[0];
            if(!claim) continue;
            mesh.countyUnits[claim.county].forEach(unit => { assign[unit] = district; });
            tally();
        }
        return healed;
    };
    if(whole) heal();

    /* 2. Mend districts that are in pieces: every piece but the biggest joins the neighbour it borders most. */
    const mend = () => {
        let mended = 0;
        for(let district = 0; district < n; district += 1) {
            const found = pieces(mesh, assign, district, data.pop);
            for(let k = 1; k < found.length; k += 1) {
                const part = found[k];
                if(locks && part.some(unit => locks[unit])) continue;
                const inside = new Set(part);
                const borders = new Map();
                part.forEach(unit => mesh.links[unit].forEach(link => {
                    const other = assign[link.to];
                    if(inside.has(link.to) || other < 0 || other === district) return;
                    borders.set(other, (borders.get(other) || 0) + link.length + 0.01);
                }));
                let into = -1, length = 0;
                borders.forEach((value, other) => { if(value > length || (value === length && other < into)) { length = value; into = other; } });
                if(into === -1) continue;
                part.forEach(unit => { assign[unit] = into; });
                mended += part.length;
            }
        }
        if(mended) { tally(); if(whole) heal(); }
        return mended;
    };
    mend();

    /* Where each unit starts from, for "continuity": units that were just handed to a new district, or out
       of a dissolved one, are free. */
    const anchor = Int16Array.from(assign);
    for(let unit = 0; unit < count; unit += 1) {
        const before = start[unit];
        const now = assign[unit];
        if(born.includes(now) || before < 0 || (renamed.has(now) ? renamed.get(now) : -2) !== before) anchor[unit] = -1;
    }

    /* The mix of seats to aim for. */
    const clip = value => clamp(value, -CLIP, CLIP);
    let aims = null;
    if(Array.isArray(targets) && targets.length) {
        if(byNumber) {
            aims = new Float64Array(n);
            for(let district = 0; district < n; district += 1) aims[district] = Number.isFinite(targets[district]) ? clip(targets[district]) : NaN;
        } else {
            /* Only the mix matters: n sorted values. If the list is of another length, stretch it. */
            const sorted = targets.filter(Number.isFinite).map(clip).sort((a, b) => a - b);
            if(sorted.length) {
                aims = new Float64Array(n);
                for(let k = 0; k < n; k += 1) aims[k] = sorted[Math.min(sorted.length - 1, Math.floor((k + 0.5) * sorted.length / n))];
            }
        }
    }
    /* … or the seats themselves: what a district of so many people, Democrats and Republicans is worth. */
    const favor = !aims && sought && sought.spread > 0 && Number.isFinite(sought.even) ? sought : null;
    const favorWorth = favor && Number.isFinite(favor.worth) ? favor.worth : 1;
    const favorSide = favor && favor.side < 0 ? -1 : 1;
    const seatWorth = favor ? (people, d, r) => {
        if(!(people > 0)) return 0;
        const z = ((d - r) / people - favor.even) / favor.spread;
        return favor.compete ? favorWorth * Math.exp(-0.5 * z * z) : favorWorth / (1 + Math.exp(-1.702 * favorSide * z));
    } : null;
    const leanOf = district => (pop[district] > 0 ? (dem[district] - rep[district]) / pop[district] : 0);
    /* Each district's (clipped) lean, and the same values in order – kept in step with every pass. */
    const clipped = new Float64Array(n), sortedNow = new Float64Array(n), sortedNext = new Float64Array(n + 2);
    const refreshSorted = () => {
        for(let district = 0; district < n; district += 1) { clipped[district] = clip(leanOf(district)); sortedNow[district] = clipped[district]; }
        sortedNow.sort();
    };
    const mixCost = values => { let sum = 0; for(let k = 0; k < n; k += 1) { const gap = (values[k] - aims[k]) / STEP; sum += gap * gap; } return sum; };
    /* The sorted list after two of its values change. */
    const resorted = (oldA, oldB, newA, newB) => {
        let low = newA, high = newB;
        if(low > high) { low = newB; high = newA; }
        let skipA = true, skipB = true, at = 0, putLow = false, putHigh = false;
        for(let k = 0; k < n; k += 1) {
            const value = sortedNow[k];
            if(skipA && value === oldA) { skipA = false; continue; }
            if(skipB && value === oldB) { skipB = false; continue; }
            if(!putLow && low <= value) { sortedNext[at++] = low; putLow = true; }
            if(!putHigh && high <= value) { sortedNext[at++] = high; putHigh = true; }
            sortedNext[at++] = value;
        }
        if(!putLow) sortedNext[at++] = low;
        if(!putHigh) sortedNext[at++] = high;
        return sortedNext;
    };

    /* How strict the search is about numbers changes as it goes: a unit can hold one per cent of a district
       (a whole county many times that), so a plan that had to stay within half a per cent at every step
       could hardly move at all. The search is given room at first and squeezed at the end. */
    let slack = tol;
    const numbersCost = people => {
        const deviation = (people / ideal - 1) / slack;
        const square = deviation * deviation;
        return square <= 1 ? square : 3 * square - 2;
    };
    const shapeCost = (length, space) => (space > 0 ? length * length / (4 * Math.PI * space) : 0);
    const numberCost = (district, people, d, r) => {
        if(!Number.isFinite(aims[district]) || !(people > 0)) return 0;
        const gap = (clip((d - r) / people) - aims[district]) / STEP;
        return gap * gap;
    };

    let mixNow = 0;
    if(aims && !byNumber) { refreshSorted(); mixNow = mixCost(sortedNow); }

    /* What passing a block of units (buf[0 … size-1], all of one county and of district `from`) to district
       `to` would do to the plan's score. Sharing a county between more districts than it may be costs several
       times the usual price of a piece – enough to keep it from happening for the sake of a neater line or
       a seat, not enough to leave a district without people – and where counties may not be divided at all
       it is not done (Infinity), unless `force`d: taking a pass back. Leaves what commit() needs. */
    let pPeople = 0, pDem = 0, pRep = 0, pSpace = 0, pFrom = 0, pTo = 0, pMix = 0, pLeanFrom = 0, pLeanTo = 0;
    const measure = (buf, size, from, to, use, force) => {
        const county = units[buf[0]].county;
        const at = county * most;
        const leaves = inCounty[at + from] === size;                    // the district gives up its last ground in the county
        const arrives = inCounty[at + to] === 0;
        const beyond = arrives && !leaves && parts[county] >= cap[county];
        if(beyond && whole && !force) return Infinity;
        markTick += 1;
        for(let i = 0; i < size; i += 1) mark[buf[i]] = markTick;
        let people = 0, d = 0, r = 0, space = 0, dFrom = 0, dTo = 0, bonds = 0, moved = 0;
        for(let i = 0; i < size; i += 1) {
            const unit = buf[i];
            people += data.pop[unit]; d += data.dem[unit]; r += data.rep[unit]; space += unitArea[unit];
            dFrom -= units[unit].edge; dTo += units[unit].edge;
            const links = mesh.links[unit];
            const ties = bond[unit];
            for(let k = 0; k < links.length; k += 1) {
                const other = links[k].to;
                if(mark[other] === markTick) continue;
                const where = assign[other], length = links[k].length;
                if(where === from) { dFrom += length; dTo += length; if(ties) bonds += ties[k]; }
                else if(where === to) { dFrom -= length; dTo -= length; if(ties) bonds -= ties[k]; }
                else { dFrom -= length; dTo += length; }
            }
            if(anchor[unit] >= 0) moved += data.pop[unit] * ((to !== anchor[unit] ? 1 : 0) - (from !== anchor[unit] ? 1 : 0));
        }
        pPeople = people; pDem = d; pRep = r; pSpace = space; pFrom = dFrom; pTo = dTo;
        let value = use.numbers * (numbersCost(pop[from] - people) + numbersCost(pop[to] + people) - numbersCost(pop[from]) - numbersCost(pop[to]));
        if(use.compact) {
            value += use.compact * (shapeCost(perimeter[from] + dFrom, area[from] - space) + shapeCost(perimeter[to] + dTo, area[to] + space)
                - shapeCost(perimeter[from], area[from]) - shapeCost(perimeter[to], area[to]));
        }
        /* (cutting a county counts in full; one more piece of a county that is cut already – another
           district in the metropolis – counts FURTHER of that) */
        if(use.counties && arrives !== leaves) {
            const had = parts[county];
            value += use.counties * (arrives ? (had <= 1 ? 1 : FURTHER) + (beyond ? BEYOND : 0) : -(had <= 2 ? 1 : FURTHER));
        }
        if(use.communities && bonds) value += use.communities * bonds;
        if(use.change && moved) value += use.change * n * moved / total;
        if(use.politics && aims) {
            if(byNumber) {
                value += use.politics * (numberCost(from, pop[from] - people, dem[from] - d, rep[from] - r) + numberCost(to, pop[to] + people, dem[to] + d, rep[to] + r)
                    - numberCost(from, pop[from], dem[from], rep[from]) - numberCost(to, pop[to], dem[to], rep[to]));
            } else {
                pLeanFrom = pop[from] - people > 0 ? clip(((dem[from] - d) - (rep[from] - r)) / (pop[from] - people)) : 0;
                pLeanTo = clip(((dem[to] + d) - (rep[to] + r)) / (pop[to] + people));
                pMix = mixCost(resorted(clipped[from], clipped[to], pLeanFrom, pLeanTo));
                value += use.politics * (pMix - mixNow);
            }
        } else if(use.politics && seatWorth) {
            value -= use.politics * (seatWorth(pop[from] - people, dem[from] - d, rep[from] - r) + seatWorth(pop[to] + people, dem[to] + d, rep[to] + r)
                - seatWorth(pop[from], dem[from], rep[from]) - seatWorth(pop[to], dem[to], rep[to]));
        }
        return value;
    };
    /* Make the pass measure() was just asked about. */
    const commit = (buf, size, from, to, use) => {
        const county = units[buf[0]].county;
        const at = county * most;
        if(inCounty[at + from] === size) { countyPieces -= 1; parts[county] -= 1; }
        if(inCounty[at + to] === 0) { countyPieces += 1; parts[county] += 1; }
        inCounty[at + from] -= size; inCounty[at + to] += size;
        pop[from] -= pPeople; pop[to] += pPeople;
        dem[from] -= pDem; dem[to] += pDem;
        rep[from] -= pRep; rep[to] += pRep;
        area[from] -= pSpace; area[to] += pSpace;
        perimeter[from] += pFrom; perimeter[to] += pTo;
        members[from] -= size; members[to] += size;
        for(let i = 0; i < size; i += 1) assign[buf[i]] = to;
        for(let i = 0; i < size; i += 1) {
            const links = mesh.links[buf[i]];
            setEdge(buf[i]);
            for(let k = 0; k < links.length; k += 1) setEdge(links[k].to);
        }
        if(use.politics && aims && !byNumber) {
            for(let k = 0; k < n; k += 1) sortedNow[k] = sortedNext[k];
            clipped[from] = pLeanFrom; clipped[to] = pLeanTo;
            mixNow = pMix;
        }
    };

    /* A piece that cannot be passed because the rest of its district hangs together through it – a neck of
       land, the mainland end of a chain of islands – is passed together with the ground it would strand,
       where that is little and the numbers plainly call for the pass. (Without this a district can be
       walled in: its only way to more people leads through such a piece.) Returns whether it was done. */
    const release = (buf, size, from, to, use) => {
        markTick += 1;
        for(let i = 0; i < size; i += 1) mark[buf[i]] = markTick;
        tick += 1;
        const groups = [];
        for(let i = 0; i < size; i += 1) {
            const links = mesh.links[buf[i]];
            for(let k = 0; k < links.length; k += 1) {
                const first = links[k].to;
                if(assign[first] !== from || mark[first] === markTick || stamp[first] === tick) continue;
                const group = { units: [first], people: 0 };
                stamp[first] = tick;
                for(let head = 0; head < group.units.length; head += 1) {
                    const current = group.units[head];
                    group.people += data.pop[current];
                    const next = mesh.links[current];
                    for(let j = 0; j < next.length; j += 1) {
                        const other = next[j].to;
                        if(assign[other] !== from || mark[other] === markTick || stamp[other] === tick) continue;
                        stamp[other] = tick;
                        group.units.push(other);
                    }
                }
                groups.push(group);
            }
        }
        if(groups.length < 2) return false;
        groups.sort((a, b) => b.people - a.people || b.units.length - a.units.length);
        const moving = [];
        let people = 0, stranded = 0;
        for(let i = 0; i < size; i += 1) { moving.push(buf[i]); people += data.pop[buf[i]]; }
        groups.slice(1).forEach(group => { group.units.forEach(unit => moving.push(unit)); people += group.people; stranded += group.people; });
        if(stranded > 0.2 * ideal || members[from] <= moving.length) return false;
        if(locks && moving.some(unit => locks[unit])) return false;
        if(numbersCost(pop[from] - people) + numbersCost(pop[to] + people) > numbersCost(pop[from]) + numbersCost(pop[to]) - 2) return false;
        /* Where counties may not be divided, the ground that goes is whole counties or it does not go. */
        if(whole) {
            const going = new Set(moving);
            if(moving.some(unit => cap[units[unit].county] === 1 && mesh.countyUnits[units[unit].county].some(other => assign[other] === from && !going.has(other)))) return false;
            /* (and a county too big for one district takes in no district beyond those its size calls for) */
            if(moving.some(unit => {
                const county = units[unit].county;
                return cap[county] > 1 && inCounty[county * most + to] === 0 && parts[county] >= cap[county] && mesh.countyUnits[county].some(other => assign[other] === from && !going.has(other));
            })) return false;
        }
        moving.forEach(unit => { assign[unit] = to; });
        tally();
        if(use.politics && aims && !byNumber) { refreshSorted(); mixNow = mixCost(sortedNow); }
        return true;
    };

    /* The search itself. `heat` falls from `warm` to `cool`; a pass that makes things worse by x is taken
       with probability exp(-x / heat). Returns the number of passes made. */
    const blockA = new Int32Array(count), blockB = new Int32Array(count);
    const search = (steps, warm, cool, use, loose, tight) => {
        if(n < 2 || steps <= 0) return 0;
        if(use.politics && aims && !byNumber) { refreshSorted(); mixNow = mixCost(sortedNow); }
        let made = 0;
        const ratio = Math.pow(cool / warm, 1 / steps);
        const squeeze = Math.pow((tight || tol) / (loose || tight || tol), 1 / steps);
        let heat = warm;
        slack = loose || tight || tol;
        const taken = change => !(change > 0 && rng.next() >= Math.exp(-change / heat));
        for(let step = 0; step < steps && edges > 0; step += 1) {
            heat *= ratio;
            slack *= squeeze;
            /* A unit on a district line, and one of the districts on the other side of it. */
            const unit = edgeList[Math.floor(rng.next() * edges)];
            const links = mesh.links[unit];
            const from = assign[unit];
            let link = null;
            for(let k = Math.floor(rng.next() * links.length), tried = 0; tried < links.length; tried += 1, k = (k + 1) % links.length) {
                if(assign[links[k].to] !== from && assign[links[k].to] >= 0) { link = links[k]; break; }
            }
            if(!link) continue;
            const to = assign[link.to];
            /* What is passed: the unit – or all that the district holds of the unit's county around it, which
               is the only way a county that may not be divided moves at all. */
            const county = units[unit].county;
            let sizeA = 1;
            blockA[0] = unit;
            if(celled[county] && (cap[county] === 1 || (inCounty[county * most + from] <= BLOCK_MOST && rng.next() < blockRate))) sizeA = gather(blockA, unit);
            if(members[from] <= sizeA || (locks && lockedIn(blockA, sizeA))) continue;
            const change = measure(blockA, sizeA, from, to, use, false);
            if(change === Infinity) continue;
            /* A trade: something of the other district's, from near the same stretch of the line, comes back
               for it, and the two are judged together. */
            let back = -1, sizeB = 0;
            if(rng.next() < tradeRate) {
                let cursor = link.to;
                for(let hop = 0; hop < 4 && back === -1; hop += 1) {
                    const near = mesh.links[cursor];
                    for(let k = 0; k < near.length; k += 1) {
                        const other = near[k].to;
                        if(assign[other] === from && mark[other] !== markTick) { back = cursor; break; }
                    }
                    if(back !== -1) break;
                    const next = near[Math.floor(rng.next() * near.length)].to;
                    if(assign[next] !== to) break;
                    cursor = next;
                }
                if(back !== -1) {
                    const countyB = units[back].county;
                    sizeB = 1;
                    blockB[0] = back;
                    if(celled[countyB] && (cap[countyB] === 1 || (inCounty[countyB * most + to] <= BLOCK_MOST && rng.next() < blockRate))) sizeB = gather(blockB, back);
                    if(members[to] + sizeA <= sizeB || (locks && lockedIn(blockB, sizeB))) back = -1;
                }
            }
            if(back === -1) {
                if(!taken(change)) continue;
                if(sizeA === 1 ? cuts(unit) : cutsBlock(blockA, sizeA, from)) {
                    if(change < -2 && release(blockA, sizeA, from, to, use)) made += 1;
                    continue;
                }
                /* (cuts() leaves what measure() prepared alone; cutsBlock() marks the same block again) */
                commit(blockA, sizeA, from, to, use);
                made += 1;
                continue;
            }
            if(sizeA === 1 ? cuts(unit) : cutsBlock(blockA, sizeA, from)) continue;
            commit(blockA, sizeA, from, to, use);
            const answer = measure(blockB, sizeB, to, from, use, false);
            if(answer !== Infinity && taken(change + answer) && !(sizeB === 1 ? cuts(back) : cutsBlock(blockB, sizeB, to))) {
                commit(blockB, sizeB, to, from, use);
                made += 2;
            } else {
                /* No trade: the first piece goes back where it was. */
                measure(blockA, sizeA, to, from, use, true);
                commit(blockA, sizeA, to, from, use);
            }
        }
        return made;
    };
    const worst = () => { let value = 0; for(let district = 0; district < n; district += 1) value = Math.max(value, Math.abs(pop[district] / ideal - 1)); return value; };

    /* Levelling. A search that passes ground between neighbours is slow to cure a whole region being short
       of people while another has too many: no single pass along the way improves anything. A mapmaker
       sees it at once and shifts a chain of districts, each taking from the one behind it and giving to the
       one ahead. So: join the districts up into a tree along their longest common borders; on a tree the
       number of people that must cross each border to make every district equal is settled (whatever the
       districts on one side of it have too many); and that many are passed across it, a piece at a time –
       the pieces that cost the plan least in shape, cut counties and divided towns. What is left over is
       less than a piece per border, and is the search's to finish. Returns the number of passes made. */
    const levelOut = use => {
        if(n < 2 || edges === 0) return 0;
        /* (what a pass does to everything but the numbers decides which piece is passed: the numbers are why) */
        const quiet = Object.assign({}, use, { numbers: 0 });
        if(quiet.politics && aims && !byNumber) { refreshSorted(); mixNow = mixCost(sortedNow); }
        /* How much border each pair of districts shares (in units that lie on it) – and, counting for far
           more, whether their line runs through a county somewhere: there people can be passed across it
           by moving the line a little, where between whole counties a county would have to be cut. */
        const shared = new Map();
        const THROUGH = 1e6;
        for(let k = 0; k < edges; k += 1) {
            const unit = edgeList[k], from = assign[unit];
            const links = mesh.links[unit];
            for(let j = 0; j < links.length; j += 1) {
                const to = assign[links[j].to];
                if(to < 0 || to === from) continue;
                const key = from < to ? from * n + to : to * n + from;
                const had = shared.get(key) || 0;
                shared.set(key, had + 1 + (had < THROUGH && units[links[j].to].county === units[unit].county ? THROUGH : 0));
            }
        }
        /* The tree: every district joined to the ones already in, across a line that runs through a county
           where there is one, and otherwise by the longest border on offer. */
        const parent = new Int32Array(n).fill(-1), order = [0], inTree = new Uint8Array(n);
        inTree[0] = 1;
        while(order.length < n) {
            let best = -1, into = -1, most = 0;
            shared.forEach((value, key) => {
                const a = Math.floor(key / n), b = key % n;
                if(inTree[a] === inTree[b]) return;
                if(value > most || (value === most && key < best)) { most = value; best = key; into = inTree[a] ? b : a; }
            });
            if(best === -1) break;                                 // a district that touches nobody (it cannot be helped here)
            const a = Math.floor(best / n), b = best % n;
            parent[into] = into === a ? b : a;
            inTree[into] = 1;
            order.push(into);
        }
        /* What each district and everything hanging from it has too many: that crosses to its parent. */
        const surplus = new Float64Array(n);
        for(let district = 0; district < n; district += 1) surplus[district] = inTree[district] ? pop[district] - ideal : 0;
        for(let k = order.length - 1; k >= 1; k -= 1) surplus[parent[order[k]]] += surplus[order[k]];
        const flow = new Float64Array(n);                           // people still to pass from each district to its parent (negative: the other way)
        for(let k = 1; k < order.length; k += 1) flow[order[k]] = surplus[order[k]];
        const block = new Int32Array(count);
        let passes = 0;
        /* Pass about `amount` people from district `from` to district `to`; returns how many went. */
        const shift = (from, to, amount) => {
            let left = amount;
            for(let guard = 0; guard < 400 && left > 0; guard += 1) {
                let best = -1, bestSize = 0, bestScore = Infinity, bestPeople = 0;
                for(let k = 0; k < edges; k += 1) {
                    const unit = edgeList[k];
                    if(assign[unit] !== from || (locks && locks[unit])) continue;
                    const links = mesh.links[unit];
                    let touches = false;
                    for(let j = 0; j < links.length; j += 1) if(assign[links[j].to] === to) { touches = true; break; }
                    if(!touches) continue;
                    const county = units[unit].county;
                    let size = 1;
                    block[0] = unit;
                    if(celled[county] && cap[county] === 1) size = gather(block, unit);
                    if(members[from] <= size || (size > 1 && locks && lockedIn(block, size))) continue;
                    let people = 0;
                    for(let i = 0; i < size; i += 1) people += data.pop[block[i]];
                    if(people > 1.5 * left) continue;                  // more than is wanted: a smaller piece, or the search, will do it
                    const cost = measure(block, size, from, to, quiet, false);
                    if(cost === Infinity) continue;
                    /* cheapest for the plan, counted per hundredth of a district moved; a bigger piece saves passes */
                    const score = cost / Math.max(people / (0.01 * ideal), 0.05);
                    if(score < bestScore && !(size === 1 ? cuts(unit) : cutsBlock(block, size, from))) { bestScore = score; best = unit; bestSize = size; bestPeople = people; }
                }
                if(best === -1) break;
                block[0] = best;
                if(bestSize > 1) gather(block, best);
                measure(block, bestSize, from, to, quiet, false);
                commit(block, bestSize, from, to, quiet);
                left -= bestPeople;
                passes += 1;
            }
            return amount - left;
        };
        /* A few rounds: a district can only pass on what it has, so a long chain takes more than one. */
        for(let round = 0; round < 4; round += 1) {
            let moved = 0;
            for(let k = 1; k < order.length; k += 1) {
                const district = order[k], up = parent[district];
                if(Math.abs(flow[district]) < 0.002 * ideal) continue;
                const giver = flow[district] > 0 ? district : up, taker = flow[district] > 0 ? up : district;
                /* (not so much at once that the giver is left far short while it waits for its own share) */
                const amount = Math.min(Math.abs(flow[district]), Math.max(0, pop[giver] - 0.9 * ideal));
                if(!(amount > 0)) continue;
                const went = shift(giver, taker, amount);
                flow[district] -= Math.sign(flow[district]) * went;
                moved += went;
            }
            if(!(moved > 0)) break;
        }
        return passes;
    };

    const scale = Math.max(0.25, Number(effort) || 1);
    let steps = 0, made = 0;
    const note = typeof trace === "function" ? label => {
        let held = 0;
        for(let county = 0; county < countyCount; county += 1) if(parts[county] > 0) held += 1;
        trace(label, { worst: worst(), cut: countyPieces - held, made });
    } : () => {};
    note("start");
    if(n >= 2) {
        /* 3. Numbers first: let people flow from crowded districts to empty ones until all are close. */
        const level = { numbers: 4 * want.numbers, compact: 0.5 * want.compact, counties: 0.5 * want.counties, communities: 0.5 * want.communities, change: 0.25 * want.change, politics: 0 };
        for(let round = 0; round < 12 && worst() > 0.04; round += 1) {
            const block = Math.round(Math.max(count * 6, 3000) * scale);
            made += search(block, 0.3, 0.3, level, 0.02, 0.02);
            steps += block;
        }
        mend();
        note("numbers");
        /* 4. Then everything at once, cooling down and tightening up. */
        const block = Math.round(clamp(count * 30, 20000, 130000) * scale);
        made += search(block, 0.6, 0.03, want, 0.05, Math.max(0.015, 1.5 * tol));
        steps += block;
        mend();
        note("all");
        /* 5. Levelling, then the squeeze: numbers above all, as close as the size of the pieces allows. */
        const polish = Math.round(Math.max(count * 8, 4000) * scale);
        const firm = Object.assign({}, want, { numbers: 3 * want.numbers });
        slack = tol;
        if(worst() > tol) { made += levelOut(want); note("level"); }
        for(let round = 0; round < 4 && (round === 0 || worst() > 1.1 * tol); round += 1) {
            if(round > 0) { slack = tol; made += levelOut(want); }
            made += search(polish, 0.05, 0.004, firm, tol, tol);
            steps += polish;
        }
        mend();
        note("squeeze");
        /* 6. Equal numbers are the law everywhere, whole counties only in a few states: where the districts
           are still not close, counties are cut more and more readily. (Not where counties may not be
           divided at all: there the districts are as equal as whole counties make them.) */
        if(!whole) {
            for(let round = 0; round < 3 && worst() > 1.5 * tol; round += 1) {
                const eased = Object.assign({}, firm, { counties: want.counties / (2 + 2 * round), communities: want.communities / (2 + 2 * round) });
                slack = tol;
                made += levelOut(eased);
                made += search(2 * polish, 0.08, 0.004, eased, tol, tol);
                steps += 2 * polish;
                note("eased " + (round + 1));
            }
            mend();
        }
    }

    const result = new Int16Array(count);
    for(let unit = 0; unit < count; unit += 1) result[unit] = assign[unit];
    return { assign: result, districts: n, born, gone, steps, made, from: original };
};

module.exports = { drawPlan, TOLERANCE, DEFAULTS };
