/* Decision Desk – engine/districts/fit.js
   A map for the districts the game already has.

   The game describes a congressional district by the counties it touches: "TX-13: Armstrong County, Bailey
   County, …", "TX-7: Harris County". Where a county is listed for one district only, that is the whole
   story. Where a county is listed for several (Harris County is in ten), the game does not say who gets
   which part – so this works it out the way a mapmaker handed the same list would:

     · every district must end up with about the same number of people;
     · a district should be in one piece, joined to the rest of its counties;
     · the part of a shared county that goes to a district should be the part that votes like the district
       does (the game knows each district's party make-up; a strongly Democratic Houston seat belongs in the
       middle of Houston, not in its outer suburbs);
     · and the lines should be no longer than they need to be.

   The lists are followed to the letter: a unit is only ever given to a district whose list names its
   county, and a district keeps a foothold in every county it is listed for wherever it can reach that
   county without being cut in two. Where the lists make equal numbers impossible – the game's own lists
   are rough in places – the districts simply come out unequal; nothing is invented.

   Pure. */

"use strict";

const fitPlan = ({ mesh, data, lists, targets }) => {
    const units = mesh.units;
    const count = units.length;
    const districts = lists.length;
    const countyCount = mesh.counties.length;
    const assign = new Int16Array(count).fill(-1);
    if(!districts) return { assign, missing: [], loose: 0 };

    const allowed = [];
    for(let county = 0; county < countyCount; county += 1) allowed.push([]);
    lists.forEach((list, district) => (list || []).forEach(county => {
        if(county >= 0 && county < countyCount && !allowed[county].includes(district)) allowed[county].push(district);
    }));
    const can = (unit, district) => { const list = allowed[units[unit].county]; return list.length === 0 || list.includes(district); };

    let total = 0;
    for(let unit = 0; unit < count; unit += 1) total += data.pop[unit];
    const ideal = total / districts || 1;
    const lean = new Float64Array(count);
    for(let unit = 0; unit < count; unit += 1) lean[unit] = data.pop[unit] > 0 ? (data.dem[unit] - data.rep[unit]) / data.pop[unit] : 0;
    const want = district => (targets && Number.isFinite(targets[district]) ? targets[district] : null);

    const pop = new Float64Array(districts), dem = new Float64Array(districts), rep = new Float64Array(districts);
    const sumX = new Float64Array(districts), sumY = new Float64Array(districts), members = new Int32Array(districts);
    const inCounty = new Int32Array(countyCount * districts);            // units of county c in district d
    const put = (unit, district) => {
        assign[unit] = district;
        pop[district] += data.pop[unit]; dem[district] += data.dem[unit]; rep[district] += data.rep[unit];
        sumX[district] += units[unit].x; sumY[district] += units[unit].y; members[district] += 1;
        inCounty[units[unit].county * districts + district] += 1;
    };
    const take = unit => {
        const district = assign[unit];
        pop[district] -= data.pop[unit]; dem[district] -= data.dem[unit]; rep[district] -= data.rep[unit];
        sumX[district] -= units[unit].x; sumY[district] -= units[unit].y; members[district] -= 1;
        inCounty[units[unit].county * districts + district] -= 1;
        assign[unit] = -1;
    };

    /* Counties that belong to one district only. */
    for(let unit = 0; unit < count; unit += 1) {
        const list = allowed[units[unit].county];
        if(list.length === 1) put(unit, list[0]);
    }

    /* The size of a county on the map (for judging distances inside it) and of the state. */
    const countySize = mesh.countyUnits.map(list => Math.sqrt(Math.max(1, list.reduce((sum, unit) => sum + units[unit].area, 0)) / (mesh.kmPerUnit * mesh.kmPerUnit)));
    const stateSize = Math.sqrt(Math.max(1, units.reduce((sum, unit) => sum + unit.area, 0)) / (mesh.kmPerUnit * mesh.kmPerUnit));

    /* Districts that own nothing yet live entirely in shared counties: give each a first unit – the free one
       that votes most like the district, kept apart from the other districts' ground. The most partisan
       districts choose first. (Not a unit out at sea, if there is any other: a district that starts on a
       county's islands has nowhere to grow. "Out at sea" is ground that hangs together by land, within its
       county, with less than a tenth of a district's people.) */
    const open = new Uint8Array(count);
    {
        const group = new Int32Array(count).fill(-1);
        for(let first = 0; first < count; first += 1) {
            if(group[first] !== -1) continue;
            const members = [first];
            group[first] = first;
            let people = 0;
            for(let head = 0; head < members.length; head += 1) {
                const unit = members[head];
                people += data.pop[unit];
                mesh.links[unit].forEach(link => {
                    if(link.water || group[link.to] !== -1 || units[link.to].county !== units[first].county) return;
                    group[link.to] = first;
                    members.push(link.to);
                });
            }
            /* (a county that is all there is of its piece of land – most counties – is judged with its neighbours: open) */
            const whole = members.length === mesh.countyUnits[units[first].county].length;
            if(whole || people >= 0.1 * ideal) members.forEach(unit => { open[unit] = 1; });
        }
    }
    const homeless = [];
    for(let district = 0; district < districts; district += 1) if(members[district] === 0) homeless.push(district);
    homeless.sort((a, b) => Math.abs(want(b) === null ? 0 : want(b)) - Math.abs(want(a) === null ? 0 : want(a)) || a - b);
    homeless.forEach(district => {
        let best = -1, bestScore = -Infinity;
        (lists[district] || []).forEach(county => {
            if(county < 0 || county >= countyCount) return;
            const here = mesh.countyUnits[county];
            const taken = here.filter(unit => assign[unit] !== -1);
            here.forEach(unit => {
                if(assign[unit] !== -1) return;
                let apart = countySize[county];
                taken.forEach(other => { apart = Math.min(apart, Math.hypot(units[unit].x - units[other].x, units[unit].y - units[other].y)); });
                const target = want(district);
                const score = (target === null ? 0 : -40 * (lean[unit] - target) * (lean[unit] - target)) + 0.6 * apart / countySize[county] + 1e-7 * data.pop[unit] / ideal - (open[unit] ? 0 : 5);
                if(score > bestScore) { bestScore = score; best = unit; }
            });
        });
        if(best !== -1) put(best, district);
    });

    /* Grow: the emptiest district that can still reach a free unit takes the one that suits it best. */
    const perimeter = units.map((unit, index) => unit.edge + mesh.links[index].reduce((sum, link) => sum + link.length, 0) || 1);
    const border = new Float64Array(districts);
    const touched = [];
    let free = 0;
    for(let unit = 0; unit < count; unit += 1) if(assign[unit] === -1) free += 1;
    const bestUnit = new Int32Array(districts), bestScore = new Float64Array(districts);
    while(free > 0) {
        bestUnit.fill(-1); bestScore.fill(-Infinity);
        for(let unit = 0; unit < count; unit += 1) {
            if(assign[unit] !== -1) continue;
            const links = mesh.links[unit];
            touched.length = 0;
            for(let k = 0; k < links.length; k += 1) {
                const district = assign[links[k].to];
                if(district < 0 || !can(unit, district)) continue;
                if(border[district] === 0) touched.push(district);
                border[district] += links[k].length + 0.01;
            }
            for(let k = 0; k < touched.length; k += 1) {
                const district = touched[k];
                const cx = sumX[district] / members[district], cy = sumY[district] / members[district];
                const target = want(district);
                const score = 1.5 * border[district] / perimeter[unit]
                    - 0.5 * Math.hypot(units[unit].x - cx, units[unit].y - cy) / stateSize
                    - (target === null ? 0 : 1.5 * Math.abs(lean[unit] - target))
                    + (inCounty[units[unit].county * districts + district] > 0 ? 0.15 : 0);
                if(score > bestScore[district]) { bestScore[district] = score; bestUnit[district] = unit; }
                border[district] = 0;
            }
        }
        let chosen = -1;
        for(let district = 0; district < districts; district += 1) {
            if(bestUnit[district] === -1) continue;
            if(chosen === -1 || pop[district] < pop[chosen]) chosen = district;
        }
        if(chosen !== -1) { put(bestUnit[chosen], chosen); free -= 1; continue; }
        /* Nothing is in reach: a shared county none of whose districts has arrived yet (or a county in no
           list at all). Hand one unit to the nearest district that may have it and carry on from there. */
        let unit = -1, district = -1, nearest = Infinity;
        for(let candidate = 0; candidate < count; candidate += 1) {
            if(assign[candidate] !== -1) continue;
            for(let d = 0; d < districts; d += 1) {
                if(!can(candidate, d) || members[d] === 0) continue;
                const distance = Math.hypot(units[candidate].x - sumX[d] / members[d], units[candidate].y - sumY[d] / members[d]);
                if(distance < nearest) { nearest = distance; unit = candidate; district = d; }
            }
        }
        if(unit === -1) {
            /* Only districts that own nothing are allowed here: start one of them on the spot. */
            for(let candidate = 0; candidate < count && unit === -1; candidate += 1) {
                if(assign[candidate] !== -1) continue;
                const list = allowed[units[candidate].county];
                unit = candidate; district = list.length ? list[0] : 0;
            }
        }
        if(unit === -1) break;
        put(unit, district);
        free -= 1;
    }

    /* Would taking `unit` out of its district cut the district in two? */
    const stamp = new Int32Array(count);
    let tick = 0;
    const queue = new Int32Array(count);
    const splits = unit => {
        const district = assign[unit];
        const links = mesh.links[unit];
        const around = [];
        for(let k = 0; k < links.length; k += 1) if(assign[links[k].to] === district) around.push(links[k].to);
        if(around.length <= 1) return false;
        tick += 1;
        stamp[unit] = tick;
        let head = 0, tail = 0, left = around.length - 1;
        queue[tail++] = around[0]; stamp[around[0]] = tick;
        const wanted = new Set(around.slice(1));
        while(head < tail && left > 0) {
            const current = queue[head++];
            const next = mesh.links[current];
            for(let k = 0; k < next.length; k += 1) {
                const other = next[k].to;
                if(assign[other] !== district || stamp[other] === tick) continue;
                stamp[other] = tick;
                if(wanted.has(other)) left -= 1;
                queue[tail++] = other;
            }
        }
        return left > 0;
    };

    /* Tidy: move units across district lines while that makes the plan better – more equal, closer to each
       district's own politics, shorter lines – without breaking a district apart or pushing it out of a
       county it is listed for. */
    const listed = new Uint8Array(countyCount * districts);
    lists.forEach((list, district) => (list || []).forEach(county => { if(county >= 0 && county < countyCount) listed[county * districts + district] = 1; }));
    let leanWeight = 0, lineWeight = 8;
    const popCost = district => { const deviation = pop[district] / ideal - 1; return 400 * deviation * deviation; };
    const leanCost = (district, people, d, r) => {
        const target = want(district);
        if(target === null || !(people > 0) || !leanWeight) return 0;
        const value = (d - r) / people - target;
        return leanWeight * value * value;
    };
    /* First for numbers alone, then with each district's politics and the length of the lines counting too. */
    for(let pass = 0; pass < 140; pass += 1) {
        if(pass === 60) { leanWeight = 60; lineWeight = 40; }
        let moved = 0;
        for(let unit = 0; unit < count; unit += 1) {
            const from = assign[unit];
            const county = units[unit].county;
            if(from < 0 || allowed[county].length === 1 || members[from] <= 1) continue;
            if(listed[county * districts + from] && inCounty[county * districts + from] <= 1) continue;
            const links = mesh.links[unit];
            let best = -1, gain = -1e-9, checked = false, cuts = false;
            for(let k = 0; k < links.length; k += 1) {
                const to = assign[links[k].to];
                if(to < 0 || to === from || !can(unit, to)) continue;
                let seen = false;
                for(let j = 0; j < k; j += 1) if(assign[links[j].to] === to) { seen = true; break; }
                if(seen) continue;
                const people = data.pop[unit];
                let delta = -popCost(from) - popCost(to) - leanCost(from, pop[from], dem[from], rep[from]) - leanCost(to, pop[to], dem[to], rep[to]);
                pop[from] -= people; pop[to] += people;
                delta += popCost(from) + popCost(to)
                    + leanCost(from, pop[from], dem[from] - data.dem[unit], rep[from] - data.rep[unit])
                    + leanCost(to, pop[to], dem[to] + data.dem[unit], rep[to] + data.rep[unit]);
                pop[from] += people; pop[to] -= people;
                let line = 0;
                for(let j = 0; j < links.length; j += 1) {
                    const other = assign[links[j].to];
                    if(other === from) line += links[j].length; else if(other === to) line -= links[j].length;
                }
                delta += lineWeight * line / stateSize;
                if(delta < gain) {
                    if(!checked) { cuts = splits(unit); checked = true; }
                    if(!cuts) { gain = delta; best = to; }
                }
            }
            if(best !== -1) { take(unit); put(unit, best); moved += 1; }
        }
        if(!moved) { if(pass < 60) pass = 59; else break; }
    }

    /* Footholds: a district listed for a county should hold something there if the county has units to spare. */
    const missing = [];
    lists.forEach((list, district) => (list || []).forEach(county => {
        if(county < 0 || county >= countyCount || inCounty[county * districts + district] > 0) return;
        const here = mesh.countyUnits[county];
        let best = -1, bestScore = -Infinity;
        here.forEach(unit => {
            const holder = assign[unit];
            if(holder < 0 || inCounty[county * districts + holder] <= 1 || members[holder] <= 1) return;
            let touching = 0;
            mesh.links[unit].forEach(link => { if(assign[link.to] === district) touching += link.length + 0.01; });
            if(!(touching > 0)) return;                              // not at the price of an exclave
            const score = touching / perimeter[unit] - data.pop[unit] / ideal;
            if(score > bestScore && !splits(unit)) { bestScore = score; best = unit; }
        });
        if(best !== -1) { take(best); put(best, district); } else missing.push({ district, county });
    }));

    let loose = 0;
    for(let unit = 0; unit < count; unit += 1) if(assign[unit] === -1) loose += 1;
    return { assign, missing, loose };
};

module.exports = { fitPlan };
