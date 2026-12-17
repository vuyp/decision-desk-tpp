/* Decision Desk – engine/districts/model.js
   Who lives in each unit of a state's mesh, and how they lean.

   The game gives every county a population and a party make-up (the shares of Democrats, Republicans and
   independents). A unit that is a whole county simply has the county's numbers. A cell of a big county has
   its share of the county's people, and a make-up of its own: big counties are not the same from one end to
   the other. Two things move a cell away from its county's average:

     · density – the denser parts of a county lean more Democratic than its edges. How strongly is not
       assumed: it is read off the state's own counties (how much more Democratic its dense counties are than
       its sparse ones), within sensible bounds;
     · place – a smooth pattern of neighbourhoods, fixed for each county, so that two cells of the same
       density are not identical.

   Whatever the cells are given, a county's cells always add up to exactly the county's own numbers.

   Pure: plain data in, plain data out. */

"use strict";

const { hashString } = require("../../util/rng.js");

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

const MIN_SLOPE = 0.12, MAX_SLOPE = 0.5;    // how much the Democratic/Republican odds grow per e-fold of density
/* The size of the neighbourhood pattern, in log-odds. The parts of a big city differ from each other far more
   than the parts of a small town do (the safest Democratic and Republican seats of a state are often carved
   out of the same metropolitan county), so the pattern grows with the county: from a quarter of a unit for a
   county of 50,000 to three quarters for one of several million. */
const placeSize = people => clamp(0.25 + 0.22 * Math.log10(Math.max(people, 1) / 50000), 0.25, 0.75);

/* A stable number in [0, 1) for a label. */
const unit01 = label => hashString(label) / 4294967296;

/* How much more Democratic are a state's denser counties? The slope of ln(D/R) on ln(people per km²) across
   its counties, each weighted by its population. */
const densitySlope = (mesh, counties) => {
    const area = counties.map(() => 0);
    mesh.units.forEach(unit => { area[unit.county] += unit.area; });
    let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    counties.forEach((county, index) => {
        const pop = Number(county.pop) || 0, dem = Number(county.demPop) || 0, rep = Number(county.repPop) || 0;
        if(!(pop > 0) || !(area[index] > 0) || !(dem > 0) || !(rep > 0)) return;
        const x = Math.log(pop / area[index]), y = Math.log(dem / rep);
        sw += pop; sx += pop * x; sy += pop * y; sxx += pop * x * x; sxy += pop * x * y;
    });
    if(!(sw > 0)) return (MIN_SLOPE + MAX_SLOPE) / 2;
    const variance = sxx / sw - (sx / sw) ** 2;
    if(!(variance > 1e-6)) return (MIN_SLOPE + MAX_SLOPE) / 2;
    return clamp((sxy / sw - (sx / sw) * (sy / sw)) / variance, MIN_SLOPE, MAX_SLOPE);
};

/* The neighbourhood pattern of a county: three gentle waves across it, the same every time. */
const pattern = (stateId, name, size) => {
    const waves = [1.25, 0.75, 0.45].map((factor, index) => {
        const angle = 2 * Math.PI * unit01(stateId + "|" + name + "|angle|" + index);
        const length = Math.max(2, size * factor);
        return { kx: 2 * Math.PI * Math.cos(angle) / length, ky: 2 * Math.PI * Math.sin(angle) / length, phase: 2 * Math.PI * unit01(stateId + "|" + name + "|phase|" + index) };
    });
    return (x, y) => waves.reduce((sum, wave) => sum + Math.sin(wave.kx * x + wave.ky * y + wave.phase), 0) / Math.sqrt(1.5);
};

/* People and party make-up per unit.
     counties  [{ name, pop, demPop, repPop, indPop }] in the mesh's order (shares as the game keeps them)
   Returns { pop, dem, rep, ind } as Float64Arrays of people per unit (dem + rep + ind = pop), and the slope
   used. */
const unitData = (mesh, counties) => {
    const count = mesh.units.length;
    const pop = new Float64Array(count), dem = new Float64Array(count), rep = new Float64Array(count), ind = new Float64Array(count);
    const slope = densitySlope(mesh, counties);
    mesh.countyUnits.forEach((list, index) => {
        const county = counties[index] || {};
        const people = Math.max(0, Number(county.pop) || 0);
        let d = Math.max(0, Number(county.demPop) || 0), r = Math.max(0, Number(county.repPop) || 0), i = Math.max(0, Number(county.indPop) || 0);
        const sum = d + r + i;
        if(sum > 0) { d /= sum; r /= sum; i /= sum; } else { d = 0.4; r = 0.4; i = 0.2; }
        if(!list.length) return;
        if(list.length === 1) {
            const unit = list[0];
            pop[unit] = people; dem[unit] = people * d; rep[unit] = people * r; ind[unit] = people * i;
            return;
        }
        /* The tilt of each cell: denser than the county's average → more Democratic, plus its neighbourhood. */
        const areaUnits = list.reduce((total, unit) => total + mesh.units[unit].area, 0) / (mesh.kmPerUnit * mesh.kmPerUnit);
        const wave = pattern(mesh.stateId, mesh.counties[index], Math.sqrt(Math.max(areaUnits, 1)));
        const logs = list.map(unit => Math.log(Math.max(mesh.units[unit].density, 0.5)));
        const mean = list.reduce((total, unit, k) => total + mesh.units[unit].share * logs[k], 0);
        const place = placeSize(people);
        const tilt = list.map((unit, k) => clamp(slope * (logs[k] - mean) + place * wave(mesh.units[unit].x, mesh.units[unit].y), -2.2, 2.2));
        /* Start from the tilted shares, then make the cells add up to the county (a few rounds of scaling
           the columns to the county's totals and the rows back to each cell's people). */
        const rows = list.map((unit, k) => {
            const cd = d * Math.exp(tilt[k] / 2), cr = r * Math.exp(-tilt[k] / 2), ci = i;
            const total = cd + cr + ci || 1;
            return [cd / total, cr / total, ci / total];
        });
        const shares = list.map(unit => mesh.units[unit].share);
        const target = [d, r, i];
        for(let round = 0; round < 12; round += 1) {
            const sums = [0, 0, 0];
            rows.forEach((row, k) => { sums[0] += shares[k] * row[0]; sums[1] += shares[k] * row[1]; sums[2] += shares[k] * row[2]; });
            rows.forEach(row => {
                for(let c = 0; c < 3; c += 1) row[c] = sums[c] > 0 ? row[c] * target[c] / sums[c] : target[c];
                const total = row[0] + row[1] + row[2] || 1;
                row[0] /= total; row[1] /= total; row[2] /= total;
            });
        }
        /* The last sliver of difference goes to the columns, so the county's totals are exact. */
        const sums = [0, 0, 0];
        rows.forEach((row, k) => { sums[0] += shares[k] * row[0]; sums[1] += shares[k] * row[1]; sums[2] += shares[k] * row[2]; });
        list.forEach((unit, k) => {
            const people = (Number(county.pop) || 0) * shares[k];
            const cd = sums[0] > 0 ? rows[k][0] * d / sums[0] : d, cr = sums[1] > 0 ? rows[k][1] * r / sums[1] : r, ci = sums[2] > 0 ? rows[k][2] * i / sums[2] : i;
            const total = cd + cr + ci || 1;
            pop[unit] = people; dem[unit] = people * cd / total; rep[unit] = people * cr / total; ind[unit] = people * ci / total;
        });
    });
    return { pop, dem, rep, ind, slope };
};

/* Totals per district for an assignment (unit → district index, -1 = unassigned). */
const districtTotals = (data, assign, districts) => {
    const pop = new Float64Array(districts), dem = new Float64Array(districts), rep = new Float64Array(districts), ind = new Float64Array(districts);
    for(let unit = 0; unit < assign.length; unit += 1) {
        const district = assign[unit];
        if(district < 0) continue;
        pop[district] += data.pop[unit]; dem[district] += data.dem[unit]; rep[district] += data.rep[unit]; ind[district] += data.ind[unit];
    }
    return { pop, dem, rep, ind };
};

/* The game sorts seats into five kinds by the gap between a district's Democrats and Republicans (as shares
   of everyone): within 5 points is competitive, 15 or more is safe, in between leans. */
const COMPETITIVE = 0.05, SAFE = 0.15;
/* (0.338 − 0.488 is −0.14999999999999997 to a computer: the gap is taken as the number it stands for.) */
const seatKind = gap => {
    const lean = Math.round(gap * 1e6) / 1e6;
    return lean >= SAFE ? "safeD" : lean > COMPETITIVE ? "leanD" : lean >= -COMPETITIVE ? "competitive" : lean > -SAFE ? "leanR" : "safeR";
};
const seatKinds = leans => {
    const out = { safeD: 0, leanD: 0, competitive: 0, leanR: 0, safeR: 0 };
    leans.forEach(lean => { out[seatKind(lean)] += 1; });
    return out;
};

module.exports = { unitData, districtTotals, densitySlope, seatKind, seatKinds, COMPETITIVE, SAFE };
