/* Decision Desk – game/atlas.js
   The congressional district maps of a save.

   The game knows a district as a list of counties and a party make-up. The atlas keeps, for every state, a
   "plan": which piece of the state's map belongs to which district. From a plan come the things the rest of
   the mod shows – the outline of each district, the counties and parts of counties it is made of, how a
   statewide race went inside it.

   A plan comes into being in one of three ways:

     adopted   The first time a save is seen, the districts the game already has are put on the map: its
               county lists are followed (engine/districts/fit.js), and then the lines are adjusted until
               every district has the same number of people, which the game's lists alone do not ensure.
     drawn     When the game redistricts, the atlas draws the new map (engine/districts/draw.js): from the
               map in force, with the census's populations and seat count, towards the mix of safe, leaning
               and competitive seats the game's own redistricting arrived at for the state – or, where the
               player set the districts' numbers by hand, towards exactly those numbers.
     caught up If the number of seats changed while the mod was not looking, the map is redrawn the same way
               but the game's numbers are left alone.

   Or the player may prefer the maps of Better Election Maps' own redistricting tool, a program that draws
   district shapes for a save and writes them as map files into that mod's folder ("toolMaps" in the
   settings). Then nothing is drawn here and nothing is written back to the game: the game redistricts by
   itself, as it does without this mod, and a state's plan is

     imported  the lines of the state's map file, laid over the mesh (engine/districts/overlay.js) – where
               there is a file for the state and it shows the districts the game has; or
     fitted    the game's districts laid out here after all, where there is no such file (yet): the lines
               this mod already has for them, or else their county lists put on the map and evened out –
               but written back nowhere.

   What is written back to the game: each district's list of counties, always (it is what the game shows on
   its own district pages, and it now says what the map says); and, for a map the game's legislatures,
   commissions or courts drew, each district's party make-up, registration and turnout as they follow from
   the places the district is actually made of. The game's own figures for such a map are a roll of the dice
   around a county average; the mix of seats it was after is kept, the particular numbers are replaced by
   ones a map can deliver. A map the player drew keeps the player's numbers.

   Kept in the save (inside the mod's own data): per state the specification of the mesh, the plan as one
   character per unit, and what each county contributes to each district – enough to redraw the outlines
   and to count votes by district without redoing any of the work.

   When a map is redrawn, the one it replaces is kept as well (one map back), with what the game said its
   districts' make-up was. Results belong to the lines they were fought on: an election held before the
   redistricting is shown, and counted, in the districts of its day (view, countRace and the rest take
   "previous" for that map; linesAt says which map an election of a given year was held on).

   The game is reached through `env`; the map files through `readCountyFile`. Nothing here touches the page. */

"use strict";

const svg = require("../engine/geo/svg.js");
const { buildMesh, outlines, borders, cellCounts, CELLS_PER_DISTRICT, LAYOUT } = require("../engine/geo/mesh.js");
const model = require("../engine/districts/model.js");
const layout = require("../engine/districts/layout.js");
const { fitPlan } = require("../engine/districts/fit.js");
const { drawPlan } = require("../engine/districts/draw.js");
const { freshPlan } = require("../engine/districts/fresh.js");
const mapmaker = require("../engine/districts/mapmaker.js");
const overlayKit = require("../engine/districts/overlay.js");
const tally = require("../engine/districts/tally.js");
const { hashString, Rng } = require("../util/rng.js");

const VERSION = 1;
/* Goes into the key a plan is stored under. A plan says "unit 412 is in district 7", which only means
   something on the very mesh it was drawn on: if a later version of the mod builds its meshes differently,
   this number changes with it and the stored plans are fitted again from the lists the game holds. */
const MESH_VERSION = 1;
/* Which generation of the mapmaker made a plan (kept with it as `rev`). Maps taken over from the game's lists
   by the first generation cut into counties merely to even out numbers: such a map is taken over afresh, once,
   the first time a later version meets it – and in the states that may not divide a county at all, a map the
   first generation drew at a redistricting is put right. */
const REVISION = 2;
/* A map file is taken for a state's districts if it covers (this much of) the state and keeps to the game's
   own lists of counties: no more than this share of the state's people in a district the game does not list
   for their county (a little is allowed for: a file's lines and this mod's map pieces never quite coincide). */
const FILE_COVER = 0.9, FILE_STRAY = 0.03;
/* … and if its districts can be equal in people at all (see `rake`): none further from the average than this. */
const FILE_UNEQUAL = 0.1;
/* The kinds of plan that are somebody else's lines (see the top of the file). */
const followed = how => how === "imported" || how === "fitted";
const MESH_CACHE = 60;                       // meshes kept in memory at once (every state's; the biggest take a megabyte or two)
const OLD_MESH_CACHE = 4;                    // … and of replaced maps that need a mesh of their own (few do)
/* What each kind of mapmaker cares about (engine/districts/draw.js says what the numbers mean). A legislature
   draws for seats and cuts a county where there is one to be had; a commission and a court keep counties and
   towns together and cut only for the sake of equal numbers; taking a map over from the game's lists changes
   as little as it can. */
const WEIGHTS = {
    adopt: { numbers: 1, compact: 1, counties: 3, communities: 0.5, change: 6, politics: 0.35 },
    legislature: { numbers: 1, compact: 0.45, counties: 1.2, communities: 0.25, change: 1.5, politics: 2.2 },
    commission: { numbers: 1, compact: 1.2, counties: 3, communities: 0.6, change: 0.8, politics: 1.2 },
    court: { numbers: 1, compact: 1.2, counties: 3, communities: 0.6, change: 3, politics: 0.6 },
    player: { numbers: 1, compact: 0.45, counties: 1.2, communities: 0.25, change: 1.5, politics: 2.5 },
    catchUp: { numbers: 1, compact: 1, counties: 2.5, communities: 0.5, change: 4, politics: 0.5 }
};
/* States whose constitutions build congressional districts out of whole counties: Iowa ("no county shall be
   divided in forming a congressional district", Art. III §37) and West Virginia (districts "formed of
   contiguous counties", Art. I §4). Neither has ever divided one. */
const WHOLE_COUNTIES = { IA: true, WV: true };
const WHOLE_TOLERANCE = 0.0025, WHOLE_EFFORT = 3, WHOLE_TRIES = 3, WHOLE_MOST = 12;

/* The districts of a map somebody else drew are equal in people: that is what a map of the game's districts
   is (the game gives every district of a state the same number). Where such a map cuts a county, this mod
   knows where the line runs but not how many people live on either side of it – its own picture of where a
   county's people live is a guess, good enough to draw lines by, not to be told somebody else's lines by. So
   the shares are worked out the other way round: every divided county is shared out between its districts
   so that the districts come as close to equal as can be, each county still adding up to itself.
     parts      per county, [{ district, share, … }] as tally.partsOf gives them (shares by this mod's guess)
     pops       the counties' people
   Returns { parts (the same, with the shares put right), people (per district), worst (the district furthest
   from the average, as a share of it: what whole counties alone leave unequal) }. */
const rake = (parts, pops, districts) => {
    const ideal = pops.reduce((sum, value) => sum + value, 0) / Math.max(1, districts) || 1;
    const rows = parts.map(list => list.map(part => Object.assign({}, part)));
    const people = () => {
        const totals = new Float64Array(districts);
        rows.forEach((list, county) => list.forEach(part => { if(part.district >= 0 && part.district < districts) totals[part.district] += part.share * pops[county]; }));
        return totals;
    };
    for(let pass = 0; pass < 120; pass += 1) {
        const totals = people();
        rows.forEach(list => {
            if(list.length < 2) return;
            list.forEach(part => { if(totals[part.district] > 0) part.share = Math.max(1e-4, part.share * ideal / totals[part.district]); });
            const sum = list.reduce((all, part) => all + part.share, 0) || 1;
            list.forEach(part => { part.share /= sum; });
        });
    }
    rows.forEach(list => { if(list.length > 1) list.forEach(part => { part.share = Math.round(part.share * 1e5) / 1e5; }); });
    const totals = people();
    let worst = 0;
    totals.forEach(value => { worst = Math.max(worst, Math.abs(value / ideal - 1)); });
    return { parts: rows, people: Array.from(totals), worst };
};

/* How a state's map is drawn: by whom (`by`: a key of WEIGHTS), under the state's redistricting laws as the
   game has them (`rules`: its redistrictRules) – and under its constitution, where that settles something
   the game's laws do not. Returns what engine/districts/draw.js takes – { weights, whole, pieces, tolerance,
   effort } – and `tries`: how many maps are drawn, of which the most equal is kept (see draw below).
     whole counties      (Iowa, West Virginia) no county is divided. The districts are then as equal as whole
                         counties can make them, which takes a longer search, and more than one: Iowa's own
                         law asks for districts within one per cent of each other, and its mapmakers – who
                         put several plans before the legislature – do far better.
     compact districts   the shape of the districts counts twice as much
     intact districts    "cities, counties and other recognizable communities" are not divided if it can be
                         helped: a county is cut for equal numbers only, never between more districts than
                         its size calls for, and the line through it keeps to where few people live
   `plan` (optional) is what the mapmaker is after (engine/districts/mapmaker.js: intent): its own weights in
   place of the usual ones for `by`, how long it works at the map, and – as `favor` in what is returned – the
   seats it wants, given how elections go in this game (`electorate`). The laws bind it like anybody else. */
const penFor = (stateId, by, rules, plan, electorate) => {
    const law = rules || {};
    const weights = Object.assign({}, plan && plan.weights ? plan.weights : WEIGHTS[by] || WEIGHTS.legislature);
    let pieces = plan && plan.pieces ? plan.pieces : by === "legislature" || by === "player" ? 2 : 1;
    if(law.cmpct) weights.compact *= 2;
    if(law.intact) {
        weights.counties = Math.max(4, 1.6 * weights.counties);
        weights.communities = Math.max(1, 2 * weights.communities);
        pieces = 1;
    }
    const whole = WHOLE_COUNTIES[String(stateId || "").toUpperCase()] === true;
    return {
        weights, whole, pieces, tolerance: whole ? WHOLE_TOLERANCE : undefined,
        effort: (whole ? WHOLE_EFFORT : 1) * (plan && plan.effort > 0 ? plan.effort : 1),
        tries: Math.max(whole ? WHOLE_TRIES : 1, plan && plan.tries > 0 ? plan.tries : 1),
        favor: plan ? mapmaker.favorOf(plan, electorate) : null
    };
};

/* Draw a map with a pen (what penFor returned): drawPlan's own result – of several goes, where the pen asks
   for them, the one whose districts are closest to equal (and, between two as close, the more compact; or,
   for a mapmaker who is after seats, the one that by its own reckoning gives it most). Of whole counties a
   go is quick and often not equal enough: more of them follow until one is, up to WHOLE_MOST. */
const draw = (pen, options) => {
    const tries = Math.max(1, Math.round(Number(pen.tries) || 1));
    const most = pen.whole ? Math.max(tries, WHOLE_MOST) : tries;
    const favor = pen.favor && !options.targets ? pen.favor : undefined;
    let best = null, bestScore = Infinity, bestWorst = Infinity;
    for(let k = 0; k < most; k += 1) {
        const drawn = drawPlan(Object.assign({ favor }, options, { weights: pen.weights, whole: pen.whole, pieces: pen.pieces, tolerance: pen.tolerance,
            effort: (Number(pen.effort) || 1) * (Number(options.effort) || 1), seed: k === 0 ? options.seed : options.seed + "|" + k }));
        if(most === 1) return drawn;
        const measured = layout.measure(options.mesh, options.data, drawn.assign, drawn.districts);
        let score = Math.round(1e4 * measured.maxDeviation) - 0.5 * measured.compactness;
        if(favor && !favor.compete && !pen.whole) {
            const seats = mapmaker.seatsFor(measured.districts.map(row => row.lean), favor.side, favor);
            score = 50 * Math.max(0, Math.round(1e4 * measured.maxDeviation) - 75) - seats;
        }
        if(score < bestScore) { bestScore = score; best = drawn; bestWorst = measured.maxDeviation; }
        if(k + 1 >= tries && !(pen.whole && bestWorst > (pen.tolerance || WHOLE_TOLERANCE))) break;
    }
    return best;
};

/* Has every district of a plan some ground? */
const everySeat = (assign, districts) => {
    const seen = new Uint8Array(districts);
    let found = 0;
    for(let unit = 0; unit < assign.length; unit += 1) {
        const district = assign[unit];
        if(district >= 0 && district < districts && !seen[district]) { seen[district] = 1; found += 1; }
    }
    return found === districts;
};

const round = (value, places) => { const factor = Math.pow(10, places); return Math.round(value * factor) / factor; };
const leanOf = district => (Number(district.demPop) || 0) - (Number(district.repPop) || 0);

/* What else the game keeps of a district beside its parties: who lives there (percentages). */
/* How many seats a map redrawn between censuses has to be worth to the party drawing it, as it counts them. */
const PUSH_WORTH = 0.5;
const PEOPLE_FIELDS = ["caucasian", "african", "hispanic", "asian", "native", "mixed", "midEast", "japanese", "chinese", "vietnamese", "filipino", "korean", "indian", "otherAsian", "pakistani", "bangladeshi"];

const emptyStore = () => ({ v: VERSION, states: {} });
const validStore = store => Boolean(store && typeof store === "object" && store.v === VERSION && store.states && typeof store.states === "object");

/* What each county gives to each district, in a form small enough for the save: a number for a county that is
   wholly in one district, a list of [district, share, dem, rep, cells, of] for one that is shared. */
const packParts = parts => parts.map(list => (list.length === 1 ? list[0].district : list.map(part => [part.district, part.share, part.dem, part.rep, part.cells, part.of])));
const unpackParts = (packed, counties) => (packed || []).map((entry, county) => {
    const info = counties[county] || {};
    const sum = (Number(info.demPop) || 0) + (Number(info.repPop) || 0) + (Number(info.indPop) || 0) || 1;
    if(typeof entry === "number") return [{ district: entry, share: 1, dem: (Number(info.demPop) || 0) / sum, rep: (Number(info.repPop) || 0) / sum, cells: 1, of: 1 }];
    return (entry || []).map(row => ({ district: row[0], share: row[1], dem: row[2], rep: row[3], cells: row[4], of: row[5] }));
});

const createAtlas = ({ env, readCountyFile, readHouseFile, hasMapData, store, settings, log, electorate, random }) => {
    const say = log || (() => {});
    const option = key => (settings && typeof settings.get === "function" ? settings.get(key) : undefined);
    /* The player would rather have the redistricting tool's maps than this mod's. */
    const toolMode = () => option("toolMaps") === true;
    const houseFiles = new Map();                // state → { at (the week it was looked at), file: { name, stamp, read } | null }
    const maps = new Map();                      // state → parsed county map (or null)
    const meshes = new Map();                    // state → { key, mesh }
    const oldMeshes = new Map();                 // state → { key, mesh } for a replaced map whose cells were laid out differently
    const views = new Map();                     // state (or state + "|previous") → { stamp, view }
    const mixes = new Map();                     // state (or state + "|previous") → { stamp, mix }
    const failed = new Map();                    // state → when its map could not be drawn (not tried again that week)
    const listeners = [];
    const emit = (event, detail) => listeners.forEach(listener => { try { listener(event, detail); } catch(error) { say("listener failed", error); } });
    let round_ = null;                           // a redistricting in progress: { year, before: Map(state → snapshot), court }

    const gameState = stateId => {
        const stats = env.state(stateId);
        if(!stats || !Array.isArray(stats.counties) || !stats.counties.length || !Array.isArray(stats.usHouseDistricts) || !stats.usHouseDistricts.length) return null;
        return stats;
    };
    /* The game's districts with district 1 first (the order the game keeps them in, unless it ever does not). */
    const seatsOf = stats => {
        const list = stats.usHouseDistricts;
        const numbered = list.every((district, index) => district && Number(district.district) === index + 1);
        if(numbered) return list;
        const valid = list.every(district => district && Number.isInteger(Number(district.district)) && Number(district.district) >= 1 && Number(district.district) <= list.length)
            && new Set(list.map(district => Number(district.district))).size === list.length;
        return valid ? list.slice().sort((a, b) => Number(a.district) - Number(b.district)) : list;
    };
    const records = () => { const data = store(); return validStore(data) ? data : null; };

    /* The county map of a state, matched to the game's counties. */
    const countyMap = stateId => {
        if(maps.has(stateId)) return maps.get(stateId);
        let result = null;
        try {
            const stats = env.state(stateId);
            const text = stats && Array.isArray(stats.counties) ? readCountyFile(stateId) : null;
            if(text) {
                const parsed = svg.readCountyMap(text);
                const names = stats.counties.map(county => county.name);
                const match = svg.matchCounties(names, parsed.shapes);
                const found = match.filter(index => index !== -1).length;
                /* A map that is missing more than a few counties is not this state's map. */
                if(parsed.viewBox && found >= Math.max(1, Math.ceil(names.length * 0.9))) {
                    result = {
                        viewBox: parsed.viewBox, cities: parsed.cities, frame: parsed.frame,
                        shapes: match.map(index => (index === -1 ? null : parsed.shapes[index].rings)),
                        shapeIds: match.map(index => (index === -1 ? null : parsed.shapes[index].id)),
                        /* (a map whose shapes this version reads differently says so in its key: see `reread`) */
                        key: hashString(text).toString(36) + "." + hashString(names.join("|")).toString(36) + "." + MESH_VERSION + (parsed.reading > 1 ? "." + parsed.reading : "")
                    };
                }
            }
        } catch(error) {
            say("could not read the county map of " + stateId, error);
        }
        maps.set(stateId, result);
        return result;
    };

    const listsOf = stats => {
        const index = new Map(stats.counties.map((county, position) => [county.name, position]));
        return seatsOf(stats).map(district => (Array.isArray(district.counties) ? district.counties : []).map(name => (index.has(name) ? index.get(name) : -1)).filter(position => position !== -1));
    };
    const listsKey = stats => hashString(seatsOf(stats).map(district => (Array.isArray(district.counties) ? district.counties.join(",") : "")).join(";")).toString(36);

    /* How a state's mesh is to be laid out: which counties are cut into cells, and into how many. (`shared`:
       false to leave the game's lists out of it – when the lines are about to be drawn afresh, a county is
       not given cells merely because the old lists had it in two districts.) */
    const makeSpec = (stats, seats, stateId, shared) => {
        const lists = shared === false ? [] : listsOf(stats);
        const listed = stats.counties.map((county, index) => lists.filter(list => list.includes(index)).length);
        const counts = cellCounts(stats.counties, seats, listed, { layout: LAYOUT, whole: WHOLE_COUNTIES[String(stateId || stats.id || "").toUpperCase()] === true });
        const cells = {};
        counts.forEach((count, index) => { if(count > 1) cells[index] = count; });
        return { pops: stats.counties.map(county => Math.round(Number(county.pop) || 0)), cells, seats, v: LAYOUT };
    };
    /* (A mesh of the first layout is known by the three things it always was; later layouts say which they are.) */
    const specKey = spec => hashString(JSON.stringify(Number(spec.v) >= 2 ? [spec.pops, spec.cells, spec.seats, Number(spec.v)] : [spec.pops, spec.cells, spec.seats])).toString(36);

    const meshFor = (stateId, spec, keepGrid) => {
        const key = specKey(spec);
        const cached = meshes.get(stateId);
        if(cached && cached.key === key && (!keepGrid || cached.mesh.grid)) {
            meshes.delete(stateId); meshes.set(stateId, cached);              // most recently used last
            return cached.mesh;
        }
        const map = countyMap(stateId);
        const stats = env.state(stateId);
        if(!map || !stats) return null;
        const cells = stats.counties.map((county, index) => Number(spec.cells[index]) || 1);
        const mesh = buildMesh({ map, counties: stats.counties.map(county => ({ name: county.name })), spec: { pops: spec.pops, cells, seats: spec.seats, v: spec.v }, stateId });
        if(!keepGrid) delete mesh.grid;
        meshes.set(stateId, { key, mesh });
        while(meshes.size > MESH_CACHE) meshes.delete(meshes.keys().next().value);
        return mesh;
    };

    /* The player's own district must go on holding (part of) the player's home county. */
    const homeOf = (stateId, mesh, assign, data) => {
        try {
            if(env.playerStateId() !== stateId) return null;
            const number = Number(env.playerDistrict && env.playerDistrict());
            const name = env.playerCountyName();
            const county = mesh.counties.indexOf(name);
            if(!(number >= 1) || county === -1) return null;
            let best = -1;
            mesh.countyUnits[county].forEach(unit => { if(assign[unit] === number - 1 && (best === -1 || data.pop[unit] > data.pop[best])) best = unit; });
            return best === -1 ? null : { unit: best, district: number - 1 };
        } catch(error) { return null; }
    };

    /* Everything that is kept about a finished plan. */
    const censusOf = (mesh, data) => {
        const people = new Array(mesh.counties.length).fill(0);
        for(let unit = 0; unit < mesh.units.length; unit += 1) people[mesh.units[unit].county] += data.pop[unit];
        return people.map(Math.round);
    };
    const finish = (stateId, mesh, data, assign, districts, info) => {
        const measured = layout.measure(mesh, data, assign, districts);
        const parts = tally.partsOf(mesh, data, assign);
        return Object.assign({
            n: districts, rev: REVISION,
            /* when it was made: the year, and the week as hundredths (2031.47) */
            at: round(env.year() + (typeof env.week === "function" ? Math.min(99, Number(env.week()) || 0) : 0) / 100, 2),
            assign: layout.encode(assign),
            parts: packParts(parts),
            /* the counties' people as the map was made (its own census: what it is described by once it is
               the old map, however long ago its cells were laid out) */
            census: censusOf(mesh, data),
            stats: {
                compactness: round(measured.compactness, 3), maxDeviation: round(measured.maxDeviation, 4),
                splitCounties: measured.splitCounties, contiguous: measured.contiguous,
                leans: measured.districts.map(row => round(row.lean, 4)),
                pops: measured.districts.map(row => Math.round(row.pop)),
                shapes: measured.districts.map(row => round(row.compactness, 3))
            }
        }, info);
    };

    /* What the map says each district is, in the game's own terms. */
    const describe = (stats, mesh, data, assign, districts) => {
        const pops = stats.counties.map(county => Number(county.pop) || 0);
        const made = layout.composition(mesh, assign, districts, pops);
        const totals = model.districtTotals(data, assign, districts);
        return made.map((list, district) => {
            const people = totals.pop[district] || 1;
            const weighted = field => {
                let sum = 0, weight = 0;
                list.forEach(entry => { const value = Number(stats.counties[entry.county][field]); if(Number.isFinite(value)) { const w = entry.share * pops[entry.county]; sum += value * w; weight += w; } });
                return weight > 0 ? sum / weight : null;
            };
            const dem = round(totals.dem[district] / people, 3), rep = round(totals.rep[district] / people, 3);
            const more = {};
            PEOPLE_FIELDS.forEach(field => { more[field] = weighted(field); });
            return {
                counties: list.map(entry => stats.counties[entry.county].name),
                demPop: dem, repPop: rep, indPop: round(Math.max(0, 1 - dem - rep), 3),
                regVoters: weighted("regVoters"), generalTurnout: weighted("generalTurnout"), midTermTurnout: weighted("midTermTurnout"),
                pop: Math.round(totals.pop[district] || 0), more
            };
        });
    };
    /* (`full`: everything else the game keeps of a district too – its people and who they are. At a census
       the game works those out itself before the map is drawn; between censuses nobody else does.) */
    const writeBack = (stats, described, numbers, full) => {
        seatsOf(stats).forEach((district, index) => {
            const info = described[index];
            if(!info || !district) return;
            if(info.counties.length) district.counties = info.counties.slice();
            if(!numbers) return;
            district.demPop = info.demPop; district.repPop = info.repPop; district.indPop = info.indPop;
            ["regVoters", "generalTurnout", "midTermTurnout"].forEach(field => { if(info[field] !== null && typeof district[field] === "number") district[field] = round(info[field], 2); });
            if(!full) return;
            if(info.pop > 0 && typeof district.pop === "number") district.pop = info.pop;
            PEOPLE_FIELDS.forEach(field => { const value = info.more ? info.more[field] : null; if(value !== null && value !== undefined && typeof district[field] === "number") district[field] = round(value, 1); });
        });
    };

    const forget = stateId => { [stateId, stateId + "|previous"].forEach(key => { views.delete(key); mixes.delete(key); }); oldMeshes.delete(stateId); };

    /* What is kept of a map that is being replaced: elections were held on it, and their results belong to
       its lines. With it goes what the game said its districts were, where that was noted in time. */
    const retired = (record, when) => {
        const before = round_ && round_.year === when && round_.before ? round_.before.get(record.stateId) : null;
        return {
            n: record.plan.n, assign: record.plan.assign, parts: record.plan.parts, year: record.plan.year, how: record.plan.how, by: record.plan.by || null,
            spec: record.spec, stats: record.plan.stats, until: when, raked: record.plan.raked || undefined,
            pen: record.plan.pen || undefined, mid: record.plan.mid || undefined, voted: record.plan.voted || undefined,
            /* (caught up with a redistricting nobody saw: its lines are older than the year it was fitted in) */
            unseen: record.plan.unseen === true ? true : undefined,
            census: Array.isArray(record.plan.census) ? record.plan.census : undefined,
            /* (a map taken from a file is dated by when the file was read: the year its districts came in is kept beside it) */
            since: Number.isFinite(record.plan.since) ? record.plan.since : undefined,
            makeup: before && before.n === record.plan.n && Array.isArray(before.makeup) ? before.makeup : null,
            people: before && before.n === record.plan.n && Array.isArray(before.people) ? before.people : undefined
        };
    };

    /* The state's map file as Better Election Maps would show it, looked for once a week (and again whenever
       somebody asks for the files to be looked at afresh): { name, stamp, read } or null. */
    const houseFileOf = (stateId, stats) => {
        if(typeof readHouseFile !== "function") return null;
        const known = houseFiles.get(stateId);
        const now = env.year() + "." + env.week();
        if(known && known.at === now) return known.file;
        let file = null;
        try { file = readHouseFile(stateId, stats && stats.name) || null; } catch(error) { file = null; }
        houseFiles.set(stateId, { at: now, file });
        return file;
    };

    /* The redistricting tool's map of a state as the state's plan – or, where there is no file that shows
       the districts the game has, those districts laid out from the game's own lists of counties (the lines
       this mod already has for them, if it has; else the lists put on the map and evened out, as when a save
       is first seen). Nothing of the game's is changed either way. */
    const follow = stateId => {
        const stats = gameState(stateId);
        const map = stats && countyMap(stateId);
        const data_ = records();
        if(!stats || !map || !data_) return null;
        const districts = stats.usHouseDistricts.length;
        const file = districts > 1 ? houseFileOf(stateId, stats) : null;
        const lists = listsOf(stats);
        const known = data_.states[stateId];
        const pops = stats.counties.map(county => Number(county.pop) || 0);
        /* The file is read before anything is built to lay it on: one that shows another number of districts
           than the state has (last decade's, or the real-life map of a state that has gained a seat since)
           is no map of these districts, whatever its lines. */
        let shapes = null, why = null;
        if(districts > 1 && !file) why = "none";
        else if(file) {
            try {
                shapes = overlayKit.readDistrictMap(file.read());
                if(shapes.districts.length !== districts) why = "count";
                else if(shapes.districts.some((district, index) => district.number !== index + 1)) why = "numbers";
            } catch(error) {
                say("could not read the map file of " + stateId, error);
                why = "unreadable";
            }
            if(why) shapes = null;
        }
        /* Are these very districts on the map already? Then their lines stand wherever no file shows them. */
        const given = listsKey(stats);                           // the game's lists, as they are asked to be shown
        const stands = Boolean(known && known.plan && known.spec && known.key === map.key && known.plan.n === districts && known.plan.lists === given);
        let spec = !shapes && stands ? known.spec : makeSpec(stats, districts, stateId);
        let mesh = meshFor(stateId, spec, Boolean(shapes));
        if(!mesh) return null;
        let data = model.unitData(mesh, stats.counties);
        let assign = null, raked = null;
        if(districts === 1) assign = new Int16Array(mesh.units.length);
        else if(shapes) {
            try {
                const laid = overlayKit.overlay(mesh, shapes, districts);
                if(!laid) why = "numbers";
                else if(laid.covered < FILE_COVER) why = "cover";
                else {
                    overlayKit.fillGaps(mesh, laid.assign);
                    const held = new Int32Array(districts);
                    laid.assign.forEach(district => { if(district >= 0) held[district] += 1; });
                    if(held.some(value => value === 0)) why = "cover";
                    else if(overlayKit.stray(mesh, data, laid.assign, lists) > FILE_STRAY) why = "lists";
                    else {
                        raked = rake(tally.partsOf(mesh, data, laid.assign), pops, districts);
                        if(raked.worst > FILE_UNEQUAL) { why = "lists"; raked = null; } else assign = laid.assign;
                    }
                }
            } catch(error) {
                say("could not read the map file of " + stateId, error);
                why = "unreadable";
            }
            delete mesh.grid;
        }
        if(!assign && stands) {
            if(spec !== known.spec) {
                const same = meshFor(stateId, known.spec);
                if(same) { spec = known.spec; mesh = same; data = model.unitData(mesh, stats.counties); }
            }
            if(spec === known.spec) assign = layout.decode(known.plan.assign, mesh.units.length);
        }
        if(!assign) {
            const targets = seatsOf(stats).map(leanOf);
            const fitted = fitPlan({ mesh, data, lists, targets });
            const pen = penFor(stateId, "adopt", stats.redistrictRules);
            assign = draw(pen, { mesh, data, start: fitted.assign, districts, targets, byNumber: true, effort: Number(option("districtEffort")) || 1, seed: stateId + "|adopt" }).assign;
        }
        const plan = finish(stateId, mesh, data, assign, districts, {
            how: why ? "fitted" : "imported", year: env.year(), by: null,
            /* the file that was looked at, and – where its lines are not the plan's – why not */
            file: file ? { name: file.name, stamp: file.stamp } : null, why: why || undefined
        });
        plan.lists = given;
        /* Lines the mod laid out itself are its own account of what each district is made of: the game's lists
           are made to say the same, so that the game's page of a district's counties shows the map's. (A
           file's lines are the tool's, and the lists that go with them are left as they are.) */
        if(why && districts > 1 && option("districtLists") !== false) {
            writeBack(stats, describe(stats, mesh, data, assign, districts), false);
            plan.lists = listsKey(stats);
            plan.listed = true;
        }
        if(raked) {
            /* (what each county gives each district, and so the districts' people, by the file's own account) */
            plan.parts = packParts(raked.parts);
            plan.stats.pops = raked.people.map(Math.round);
            plan.stats.maxDeviation = round(raked.worst, 4);
            plan.raked = true;
        }
        const old = known;
        const record = { key: map.key, spec, plan };
        if(old && old.plan && old.key === map.key) {
            /* The same districts as before (another file, or the first time their lines are taken from one):
               the map before them stays what it was, and so does the year they have been in force since.
               Other districts: the game has redistricted, and the map that was in force is the one before –
               unless that one only ever stood for a moment of this very round (a veto, a court's new map).
               (Only the year the districts came in tells: a plan is dated anew whenever a file is read.) */
            const same = old.plan.lists === given && old.plan.n === plan.n;
            const moment = !same && Boolean(old.prev) && (followed(old.plan.how) ? old.plan.since === plan.year : old.plan.how === "drawn" && old.plan.year === plan.year);
            /* Other lists for the same number of districts, with no redistricting since the plan was made:
               somebody changed a district's counties by hand (the game's "Adjust District Counties"). They are
               the same districts, laid out again – not a map that replaces another. */
            const edited = !same && !moment && old.plan.n === plan.n && !redistrictedSince(old.plan, stateId);
            if(same || moment || edited) {
                if(old.prev) record.prev = old.prev;
                const since = moment ? plan.year : Number.isFinite(old.plan.since) ? old.plan.since : sinceOf(old.plan);
                if(Number.isFinite(since)) plan.since = since;
                if(edited && old.plan.voted) plan.voted = old.plan.voted;
            } else {
                record.prev = retired(Object.assign({ stateId }, old), plan.year);
                plan.since = plan.year;                              // these districts came with this year's redistricting
            }
        }
        data_.states[stateId] = record;
        forget(stateId);
        emit("plan", { stateId, how: plan.how });
        return record;
    };

    /* Has the game redistricted since a plan was made? By its own record of the years it did (a round comes
       in week 47), and – with the tool's maps, where a round's states are only noted – by the round's note. */
    const redistrictedSince = (plan, stateId) => {
        if(round_ && round_.year === env.year() && round_.drawn.includes(stateId) && toolMode()) return true;
        const made = Number.isFinite(plan.at) ? plan.at
            : followed(plan.how) && Number.isFinite(plan.since) ? plan.since + 0.47
            : plan.year + (plan.how === "drawn" || plan.how === "caught up" ? 0.47 : 0);
        const year = Math.floor(made + 1e-9), week = Math.round((made - year) * 100);
        return redrawYears().some(value => value <= env.year() && (value > year || (value === year && week < 47)));
    };
    /* Make the game's lists say what the map on file says. Returns whether it could be done. */
    const restate = (stateId, record, stats) => {
        if(record.plan.n < 2) return true;
        const mesh = meshFor(stateId, record.spec);
        if(!mesh) return false;
        const data = model.unitData(mesh, stats.counties);
        writeBack(stats, describe(stats, mesh, data, layout.decode(record.plan.assign, mesh.units.length), record.plan.n), false);
        record.plan.lists = listsKey(stats);
        record.plan.listed = true;
        return true;
    };

    /* Put the game's current districts on the map. */
    const adopt = stateId => {
        if(toolMode()) return follow(stateId);
        const stats = gameState(stateId);
        const map = stats && countyMap(stateId);
        const data_ = records();
        if(!stats || !map || !data_) return null;
        const districts = stats.usHouseDistricts.length;
        const spec = makeSpec(stats, districts, stateId);
        const mesh = meshFor(stateId, spec);
        if(!mesh) return null;
        const data = model.unitData(mesh, stats.counties);
        /* (a map that is only being taken over afresh keeps the map before it) */
        const old = data_.states[stateId];
        const keep = old && old.prev && old.plan && old.key === map.key && old.plan.n === districts && old.plan.lists === listsKey(stats) ? old.prev : null;
        let assign;
        let home = null;
        if(districts === 1) {
            assign = new Int16Array(mesh.units.length);
        } else {
            const targets = seatsOf(stats).map(leanOf);
            const fitted = fitPlan({ mesh, data, lists: listsOf(stats), targets });
            home = homeOf(stateId, mesh, fitted.assign, data);
            const locks = home ? new Uint8Array(mesh.units.length) : null;
            if(home) locks[home.unit] = 1;
            const pen = penFor(stateId, "adopt", stats.redistrictRules);
            assign = draw(pen, { mesh, data, start: fitted.assign, districts, targets, byNumber: true, effort: Number(option("districtEffort")) || 1, locks, seed: stateId + "|adopt" }).assign;
        }
        const pen = penFor(stateId, "adopt", stats.redistrictRules);
        const plan = finish(stateId, mesh, data, assign, districts, { how: "adopted", year: env.year(), by: null, rules: pen.whole ? { whole: true } : undefined });
        if(option("districtLists") !== false) writeBack(stats, describe(stats, mesh, data, assign, districts), false);
        plan.lists = listsKey(stats);
        data_.states[stateId] = keep ? { key: map.key, spec, plan, prev: keep } : { key: map.key, spec, plan };
        forget(stateId);
        emit("plan", { stateId, how: "adopted" });
        return data_.states[stateId];
    };

    /* Should the cells be laid out afresh? (When a state with one seat gets a second, when the cells have
       drifted far from the size the new districts call for – or when the mesh is of an earlier layout, with
       cells too coarse to make districts equal without cutting into more counties than need be.) */
    const outgrown = (record, stats, districts) => {
        if(districts < 2) return false;
        if(!(Number(record.spec.v) >= LAYOUT)) return true;
        if(!Object.keys(record.spec.cells || {}).length) return !WHOLE_COUNTIES[String(stats.id || "").toUpperCase()] || stats.counties.some(county => (Number(county.pop) || 0) > 1.01 * stats.counties.reduce((sum, item) => sum + (Number(item.pop) || 0), 0) / districts);
        const before = record.spec.pops.reduce((sum, value) => sum + value, 0) / Math.max(1, record.spec.seats || 1);
        const now = stats.counties.reduce((sum, county) => sum + (Number(county.pop) || 0), 0) / districts;
        const ratio = now / Math.max(1, before);
        return ratio < 0.6 || ratio > 1.7;
    };

    /* How House elections go in this save (see mapmaker.js): asked once per round of redistricting. */
    const electorateNow = () => {
        if(round_ && round_.electorate) return round_.electorate;
        let found = null;
        try { found = typeof electorate === "function" ? electorate() : null; } catch(error) { found = null; }
        const real = found && Number.isFinite(found.even) && found.spread > 0 ? { even: found.even, spread: found.spread } : { even: mapmaker.ELECTORATE.even, spread: mapmaker.ELECTORATE.spread };
        if(round_) round_.electorate = real;
        return real;
    };
    /* Who can draw a state's map alone, when its legislature redistricts: read off the legislature and the
       governor as the game has them (mapmaker.js: control). */
    const holder = (stateId, stats, lean, real) => {
        let seats = null, governor = null;
        try { seats = typeof env.legislatureOf === "function" ? env.legislatureOf(stateId) : null; } catch(error) { seats = null; }
        try { governor = typeof env.governorOf === "function" ? env.governorOf(stateId) : null; } catch(error) { governor = null; }
        return mapmaker.control({
            rules: stats.redistrictRules || {}, house: seats && seats.house, senate: seats && seats.senate, governor: governor ? governor.party : null,
            /* (the player as governor was asked, and the game is going by the legislature's map) */
            consents: Boolean(governor && governor.player), leader: lean - real.even >= 0 ? "D" : "R"
        });
    };

    /* Redraw a state's map from the plan in force.
         by        "legislature" | "commission" | "court" | "player" | "catchUp"
         numbers   write the districts' make-up back to the game (not for the player's own map, nor when
                   catching up)
         targets   the leans to aim for (the player's map and a catching-up; default: the districts' numbers
                   as the game has them now). What a legislature, a commission or a court is after is worked
                   out here: mapmaker.js. */
    const redraw = (stateId, { by, numbers, targets, year, push, party, mid, full }) => {
        const stats = gameState(stateId);
        const map = stats && countyMap(stateId);
        const data_ = records();
        if(!stats || !map || !data_) return null;
        reread(stateId, map, stats);
        const record = data_.states[stateId];
        if(!record || record.key !== map.key || !record.plan) return adopt(stateId);
        const districts = stats.usHouseDistricts.length;
        const when = year || env.year();
        /* A second go in the same round (a veto, a court; or the round's own map after one fitted to the game's
           lists in passing) starts again from the map that was in force: the one in between was never voted on. */
        const again = (record.plan.how === "drawn" || record.plan.how === "caught up") && record.plan.year === when && record.prev && record.prev.until === when;
        const base = again ? record.prev : record.plan;
        const baseSpec = again ? record.prev.spec || record.spec : record.spec;
        let spec = baseSpec;
        let mesh, start;
        if(outgrown({ spec: baseSpec }, stats, districts)) {
            const old = meshFor(stateId, baseSpec, true);
            if(!old) return null;
            const oldAssign = layout.decode(base.assign, old.units.length);
            meshes.delete(stateId);
            spec = makeSpec(stats, districts, stateId, false);
            mesh = meshFor(stateId, spec, true);
            if(!mesh) return null;
            start = layout.transfer(old, oldAssign, mesh, base.n);
            delete mesh.grid;
        } else {
            mesh = meshFor(stateId, spec);
            if(!mesh) return null;
            start = layout.decode(base.assign, mesh.units.length);
        }
        const data = model.unitData(mesh, stats.counties);
        const byNumber = by === "player" || by === "catchUp";
        const aims = byNumber ? targets || seatsOf(stats).map(leanOf) : null;
        const rules = stats.redistrictRules || {};
        /* Who is drawing, and what for. A legislature that cannot pass a map of its own – its chambers in
           different hands, the majority short of the votes the state asks for, a governor who vetoes – leaves
           the map to a commission, as the game has it. */
        let want = null, who = null, drawer = by;
        if(!byNumber && districts > 1) {
            const real = electorateNow();
            let people = 0, lean = 0;
            stats.counties.forEach(county => { const pop = Number(county.pop) || 0; people += pop; lean += pop * ((Number(county.demPop) || 0) - (Number(county.repPop) || 0)); });
            lean = people > 0 ? lean / people : 0;
            /* (`party`: the voters have handed it the pen themselves, over the state's commission) */
            who = by !== "legislature" ? { party: null, why: by } : party === "D" || party === "R" ? { party, why: "referendum" } : holder(stateId, stats, lean, real);
            if(by === "legislature" && !who.party) drawer = "commission";
            const side = who.party === "D" ? 1 : -1;
            const before = round_ && round_.before ? round_.before.get(stateId) : null;
            const leans = before && Array.isArray(before.leans) && before.leans.length ? before.leans : (base.stats && base.stats.leans) || [];
            const dice = new Rng("mapmaker|" + stateId + "|" + when + "|" + (round_ && round_.salt !== undefined ? round_.salt : 0) + "|" + (round_ ? round_.drawn.filter(id => id === stateId).length : 0));
            want = mapmaker.intent({
                by: drawer, party: who.party, rules, seats: districts, lead: who.party ? side * (lean - real.even) : 0,
                held: who.party && leans.length ? leans.filter(value => side * (value - real.even) > 0).length / leans.length : 0,
                clean: Boolean(base.pen && base.pen.mode === "neutral"), push: Boolean(push), roll: () => dice.next()
            });
        }
        const pen = want ? penFor(stateId, drawer, rules, want, electorateNow()) : penFor(stateId, by, rules);
        const home = homeOf(stateId, mesh, start, data);
        const locks = home ? new Uint8Array(mesh.units.length) : null;
        if(home) locks[home.unit] = 1;
        let assign, born = [], gone = [];
        if(districts === 1) {
            assign = new Int16Array(mesh.units.length);
        } else {
            /* A map drawn without regard to parties, where the one before it was not, starts from a clean sheet.
               (So does one that will not come out of the old map with ground for every seat.) */
            let sheet = Boolean(want && want.mode === "neutral" && want.fresh);
            const go = from => draw(pen, { mesh, data, start: from, districts, targets: aims || undefined, byNumber, locks, seed: stateId + "|" + when, effort: Number(option("districtEffort")) || 1 });
            let drawn = go(sheet ? freshPlan({ mesh, data, districts }) : start);
            if(!sheet && !byNumber && !everySeat(drawn.assign, districts)) { sheet = true; drawn = go(freshPlan({ mesh, data, districts })); }
            assign = drawn.assign;
            born = drawn.born; gone = drawn.gone;
            if(!byNumber) {
                /* Numbers stay with places; a new seat takes a new number; the player's seat keeps its own. */
                const fresh = new Set(sheet ? [] : drawn.born);
                const numbered = layout.renumber(drawn.assign, start, districts, data.pop, (index, number) => {
                    let worth = 0;
                    if(fresh.has(index)) worth += number >= base.n ? 1e9 : -1e9;
                    if(home && drawn.assign[home.unit] === index) worth += number === home.district ? 1e12 : -1e12;
                    return worth;
                });
                assign = numbered.assign;
                born = sheet ? [] : drawn.born.map(index => numbered.order[index]);
                if(sheet) {
                    /* (on a clean sheet the seats with new numbers are the new ones, and a seat is lost where
                       the people of an old district were scattered furthest) */
                    for(let number = base.n; number < districts; number += 1) born.push(number);
                    gone = [];
                    if(districts < base.n) {
                        const share = [];
                        for(let old = 0; old < base.n; old += 1) {
                            const into = new Float64Array(districts);
                            let people = 0;
                            for(let unit = 0; unit < assign.length; unit += 1) if(start[unit] === old) { people += data.pop[unit]; if(assign[unit] >= 0) into[assign[unit]] += data.pop[unit]; }
                            share.push({ old, most: people > 0 ? Math.max(...into) / people : 0 });
                        }
                        gone = share.sort((a, b) => a.most - b.most || b.old - a.old).slice(0, base.n - districts).map(item => item.old);
                    }
                }
            }
        }
        let same = 0, all = 0;
        for(let unit = 0; unit < assign.length; unit += 1) { all += data.pop[unit]; if(assign[unit] === start[unit]) same += data.pop[unit]; }
        const described = describe(stats, mesh, data, assign, districts);
        /* A map reopened for seats is passed only if it brings its party some: nobody goes through all that
           for the map they have. */
        if(push && want && want.mode === "partisan") {
            const real = electorateNow();
            const had = mapmaker.seatsFor((base.stats && base.stats.leans) || [], want.side, real), has = mapmaker.seatsFor(described.map(leanOf), want.side, real);
            if(!(has - had >= PUSH_WORTH)) { if(spec !== baseSpec) meshes.delete(stateId); return null; }
        }
        const plan = finish(stateId, mesh, data, assign, districts, {
            how: by === "catchUp" ? "caught up" : "drawn", year: when, by: by === "catchUp" ? null : drawer,
            /* caught up with a redistricting that was not seen as it happened: the lines are older than this */
            unseen: by === "catchUp" && !year ? true : undefined,
            born: born.map(index => index + 1), gone: gone.map(index => index + 1), from: base.n,
            kept: all > 0 ? round(same / all, 3) : 1,
            aim: aims ? model.seatKinds(aims) : undefined,
            /* who drew it, and how: a party ("D" | "R") and the kind of map it went for, or nobody in
               particular – and why not the legislature, where it was the legislature's to draw */
            pen: want ? (want.mode === "partisan" ? { mode: "partisan", party: want.party, style: want.style } : Object.assign({ mode: "neutral" }, by === "legislature" ? { why: who.why } : null, want.fresh ? { sheet: true } : null)) : districts === 1 && !byNumber ? { mode: "neutral" } : undefined,
            rules: { cmpct: Boolean(rules.cmpct), intact: Boolean(rules.intact), noFavor: Boolean(rules.noFavor), compete: Boolean(rules.compete), whole: pen.whole || undefined },
            /* redrawn between censuses: "court" | "party" | "referendum" */
            mid: mid || undefined
        });
        if(option("districtLists") !== false) writeBack(stats, described, Boolean(numbers), Boolean(full));
        else if(numbers && full) { const lists = seatsOf(stats).map(district => district.counties); writeBack(stats, described, true, true); seatsOf(stats).forEach((district, index) => { district.counties = lists[index]; }); }
        plan.lists = listsKey(stats);
        if(!again) record.prev = retired(Object.assign({ stateId }, record), when);
        record.spec = spec;
        record.plan = plan;
        forget(stateId);
        emit("plan", { stateId, how: plan.how, by: plan.by });
        return record;
    };

    /* A map drawn before this mod knew that a state may not divide its counties (Iowa, West Virginia), put
       right where it stands: every divided county goes whole to the district that has most of it, and the
       districts are evened out again with whole counties. It stays the map it was – drawn when, by whom. */
    const repair = stateId => {
        const stats = gameState(stateId);
        const map = stats && countyMap(stateId);
        const data_ = records();
        const record = stats && map && data_ ? data_.states[stateId] : null;
        if(!record || !record.plan || !record.spec) return null;
        const mesh = meshFor(stateId, record.spec);
        if(!mesh) return null;
        const districts = record.plan.n;
        const data = model.unitData(mesh, stats.counties);
        const start = layout.decode(record.plan.assign, mesh.units.length);
        const pen = penFor(stateId, "catchUp", stats.redistrictRules);
        const home = homeOf(stateId, mesh, start, data);
        const locks = home ? new Uint8Array(mesh.units.length) : null;
        if(home) locks[home.unit] = 1;
        const assign = districts === 1 ? start : draw(pen, { mesh, data, start, districts, targets: seatsOf(stats).map(leanOf), byNumber: true, effort: Number(option("districtEffort")) || 1, locks, seed: stateId + "|repair" }).assign;
        const was = record.plan;
        const plan = finish(stateId, mesh, data, assign, districts, {
            how: was.how, year: was.year, by: was.by || null, unseen: was.unseen, born: was.born, gone: was.gone, from: was.from, kept: was.kept, aim: was.aim, voted: was.voted,
            pen: was.pen, mid: was.mid,
            rules: Object.assign({}, was.rules || {}, { whole: pen.whole || undefined })
        });
        if(option("districtLists") !== false) writeBack(stats, describe(stats, mesh, data, assign, districts), false);
        plan.lists = listsKey(stats);
        record.plan = plan;
        forget(stateId);
        emit("plan", { stateId, how: plan.how, by: plan.by });
        return record;
    };

    /* A plan made on the same map file, whose shapes this version reads differently (svg.js: READING –
       Alaska, where boroughs were missing from the map; Maryland and Wisconsin, a county each). The plan
       stands: its units are the same counties and cells, and it stays the map it was – drawn when, by whom.
       It is taken on to the shapes as they are; only where that leaves a district in pieces is it evened out
       again where it stands. Returns whether there was such a plan. */
    const reread = (stateId, map, stats) => {
        const data_ = records();
        const record = data_ && data_.states[stateId];
        if(!record || !record.plan || !record.spec || typeof record.key !== "string" || record.key === map.key || map.key.indexOf(record.key + ".") !== 0) return false;
        record.key = map.key;
        forget(stateId);
        try {
            const mesh = meshFor(stateId, record.spec);
            if(!mesh) return true;
            const districts = record.plan.n;
            /* (Should the shapes as they are give the state other units than the plan counts: its districts are
               put on the map again from the game's lists of them – and are still the map they were.) */
            if(String(record.plan.assign || "").length !== mesh.units.length) {
                const was = record.plan, before = record.prev;
                const again = toolMode() ? follow(stateId) : adopt(stateId);
                if(again && again.plan && !toolMode()) {
                    ["how", "year", "by", "unseen", "born", "gone", "from", "kept", "aim", "voted", "pen", "mid", "since", "at"].forEach(key => { if(was[key] !== undefined) again.plan[key] = was[key]; });
                    if(before && !again.prev) again.prev = before;
                    forget(stateId);
                }
                return true;
            }
            const measured = layout.measure(mesh, model.unitData(mesh, stats.counties), layout.decode(record.plan.assign, mesh.units.length), districts);
            if(districts > 1 && !measured.contiguous && districts === stats.usHouseDistricts.length) { if(toolMode()) follow(stateId); else repair(stateId); }
            else if(record.plan.stats) Object.assign(record.plan.stats, { compactness: round(measured.compactness, 3), contiguous: measured.contiguous, shapes: measured.districts.map(row => round(row.compactness, 3)) });
        } catch(error) {
            say("could not take the districts of " + stateId + " on to its map as it is read now", error);
        }
        return true;
    };

    /* The plan of a state, made or brought up to date if need be. */
    const stamp = () => env.year() + "." + env.week();
    /* Does the plan on file still fit the map files and the game's districts? */
    const upToDate = (record, stats) => record.plan.n === stats.usHouseDistricts.length && (option("districtLists") === false || record.plan.lists === listsKey(stats));
    /* … and is it the kind of plan that is wanted now? Returns what is to be done about it, or null:
         "follow"  the player wants the redistricting tool's maps: this one is not (or not that file's)
         "adopt"   it is the tool's, and the player wants this mod's own again; or it was taken over from the
                   game's lists by an earlier generation of the mapmaker
         "repair"  an earlier generation drew it with divided counties, in a state that may not divide them */
    const overdue = (stateId, record, stats) => {
        const plan = record.plan;
        if(toolMode()) {
            if(!followed(plan.how)) return "follow";
            /* (other districts than the plan shows: the game has redistricted since) */
            if(plan.n !== stats.usHouseDistricts.length || plan.lists !== listsKey(stats)) return "follow";
            if(plan.n < 2) return null;
            const file = houseFileOf(stateId, stats);
            return (file ? file.stamp : null) === (plan.file ? plan.file.stamp : null) ? null : "follow";
        }
        if(followed(plan.how)) return "adopt";
        if(Number(plan.rev) >= REVISION || plan.n < 2) return null;
        if(plan.how === "adopted") return "adopt";
        return WHOLE_COUNTIES[stateId] && plan.stats && plan.stats.splitCounties > 0 ? "repair" : null;
    };
    /* Is a state's map on file and in step with the game – so that asking about it draws nothing? (Not so
       while a redistricting is under way and the state's turn has not come, or before its first mapping.) */
    const settled = stateId => {
        const stats = gameState(stateId);
        const map = stats && countyMap(stateId);
        const data_ = records();
        const record = stats && map && data_ ? data_.states[stateId] : null;
        return Boolean(record && record.key === map.key && record.plan && record.spec && upToDate(record, stats) && !overdue(stateId, record, stats));
    };
    const ensure = stateId => {
        const stats = gameState(stateId);
        const map = stats && countyMap(stateId);
        const data_ = records();
        if(!stats || !map || !data_) return null;
        reread(stateId, map, stats);
        const record = data_.states[stateId];
        const current = record && record.key === map.key && record.plan && record.spec;
        const fits = current && upToDate(record, stats);
        const due = current ? overdue(stateId, record, stats) : null;
        const lists = option("districtLists") !== false;
        if(fits && !due) {
            /* (lines laid out from the game's lists by an earlier version, which left the lists as they were) */
            if(lists && record.plan.how === "fitted" && !record.plan.listed) { try { restate(stateId, record, stats); } catch(error) { say("could not write the district lists of " + stateId, error); } }
            return record;
        }
        /* The game's lists were changed and nothing else was – as many districts, no redistricting since the
           map was made: somebody edited them by hand (the game's "Adjust District Counties"). The mod's own
           map stands, and the lists are put back as it has them. (With the tool's maps the lists are the
           game's to say, and the districts are laid out again: see follow.) */
        if(current && !fits && !due && !toolMode() && lists && record.plan.n === stats.usHouseDistricts.length && !redistrictedSince(record.plan, stateId)) {
            let done = false;
            try { done = restate(stateId, record, stats); } catch(error) { say("could not write the district lists of " + stateId, error); }
            if(done) { emit("lists", { stateId }); return record; }
        }
        /* A map that could not be drawn is not attempted again and again in the same week (the one on file,
           if there is one, serves meanwhile). */
        if(failed.get(stateId) === stamp()) return fits ? record : null;
        let result = null;
        try {
            if(toolMode() || due === "adopt") result = adopt(stateId);
            else if(current && record.plan.n !== stats.usHouseDistricts.length) result = redraw(stateId, { by: "catchUp", numbers: false });
            else if(fits && due === "repair") result = repair(stateId);
            else result = adopt(stateId);
        } catch(error) {
            say("could not draw the districts of " + stateId, error);
        }
        if((!result || !result.plan) && fits) { failed.set(stateId, stamp()); return record; }
        if(!result || !result.plan) { failed.set(stateId, stamp()); return null; }
        failed.delete(stateId);
        return result;
    };

    /* ---------- the two maps on file ----------

       A state has its map in force ("current") and, after a redistricting, the one it replaced ("previous").
       Results belong to the lines they were fought on: a House race of 2040 was fought in the districts of
       2040, and a statewide race of 2040 "by district" means by those districts. So everything below can be
       asked for either map. */

    const sameLines = lines => (lines === "previous" ? "previous" : "current");

    /* One of the two maps with the mesh it is drawn on: { record, stats, map, mesh, plan, spec, previous }. */
    const planOn = (stateId, lines) => {
        const record = ensure(stateId);
        const stats = record && gameState(stateId);
        const map = stats && countyMap(stateId);
        if(!stats || !map) return null;
        if(sameLines(lines) === "current") {
            const mesh = meshFor(stateId, record.spec);
            return mesh ? { record, stats, map, mesh, plan: record.plan, spec: record.spec, previous: false } : null;
        }
        const prev = record.prev;
        if(!prev || !prev.assign) return null;
        const spec = prev.spec || record.spec;
        const key = specKey(spec);
        let mesh = null;
        if(key === specKey(record.spec)) mesh = meshFor(stateId, record.spec);
        else {
            /* The cells were laid out afresh when the lines were redrawn: the old map needs its own mesh. */
            const cached = oldMeshes.get(stateId);
            if(cached && cached.key === key) mesh = cached.mesh;
            else {
                const cells = stats.counties.map((county, index) => Number(spec.cells[index]) || 1);
                mesh = buildMesh({ map, counties: stats.counties.map(county => ({ name: county.name })), spec: { pops: spec.pops, cells, seats: spec.seats, v: spec.v }, stateId });
                delete mesh.grid;
                oldMeshes.delete(stateId);
                oldMeshes.set(stateId, { key, mesh });
                while(oldMeshes.size > OLD_MESH_CACHE) oldMeshes.delete(oldMeshes.keys().next().value);
            }
        }
        return mesh ? { record, stats, map, mesh, plan: prev, spec, previous: true } : null;
    };

    /* The years the game has redistricted in, by its own record. */
    const redrawYears = () => {
        const history = env.get ? env.get("redistrictHistory") : null;
        return Array.isArray(history) ? history.map(item => Number(item && item.year)).filter(Number.isFinite) : [];
    };
    /* The year a map's lines came into force. A map this mod drew knows its year. One it took over from the
       game (adopted – or caught up with, when the redistricting itself went unseen) dates from the game's
       last redistricting before it; `before` leaves out rounds from that year on (for the map before). */
    const sinceOf = (plan, before) => {
        if(plan.how === "drawn" || (plan.how === "caught up" && plan.unseen !== true)) return plan.year;
        if(followed(plan.how) && Number.isFinite(plan.since) && (before === undefined || plan.since < before)) return plan.since;
        const years = redrawYears().filter(value => value <= plan.year && (before === undefined || value < before));
        return years.length ? Math.max(...years) : (plan.how === "adopted" || followed(plan.how) ? -Infinity : plan.year);
    };
    /* Which of the two maps an election of `year` was held on: "current", "previous", or null when it was
       held on lines that are no longer on file. (The game redistricts late in a year ending in 1, after
       that year's elections: a map dated 2041 is first voted on in 2042.) */
    const linesAt = (stateId, year) => {
        const record = ensure(stateId);
        const when = Number(year);
        if(!record || !record.plan || !Number.isFinite(when)) return null;
        const start = sinceOf(record.plan);
        if(when > start) return "current";
        const prev = record.prev;
        if(!prev || !prev.assign) return null;
        return when > sinceOf(prev, start) ? "previous" : null;
    };
    /* The years a map was (or has been) in force: { from, until } – `from` null when it is not known, `until`
       null for the map in force. */
    const spanOf = (stateId, lines) => {
        const data_ = records();
        const record = data_ && data_.states[stateId];
        if(!record || !record.plan) return null;
        const start = sinceOf(record.plan);
        if(sameLines(lines) === "current") return { from: Number.isFinite(start) ? start : null, until: null };
        if(!record.prev) return null;
        const from = sinceOf(record.prev, start);
        return { from: Number.isFinite(from) ? from : null, until: Number.isFinite(start) ? start : record.plan.year };
    };

    /* What identifies one of a state's two maps: when it was drawn, how, how many districts, and where every
       line runs. A count of votes made on a map holds for as long as this stays the same, and is kept under
       it (analysis/bydistrict.js). Null for a map that is not on file – nothing is drawn to answer this. */
    // A view of the saved geometry only. Reading a rating or an archive
    // must never draw a plan, reapportion a district, or rewrite a save.
    const savedLines = (stateId, year, upcoming = false) => {
        const record = records()?.states?.[stateId];
        if(!record?.plan || !Number.isFinite(year)) return null;
        const from = sinceOf(record.plan);
        const previous = !upcoming && year <= from;
        const plan = previous ? record.prev : record.plan;
        if(!plan?.assign || (previous && year <= sinceOf(plan, from))) return null;
        const spec = plan.spec || record.spec;
        if(!spec) return null;
        return { plan, spec, key:record.key, previous };
    };

    const planKey = (stateId, lines) => {
        const data_ = records();
        const record = data_ && data_.states[stateId];
        if(!record || !record.plan || !record.plan.assign) return null;
        const plan = sameLines(lines) === "current" ? record.plan : record.prev;
        if(!plan || !plan.assign) return null;
        return [plan.year, plan.how, plan.n, hashString(String(plan.assign)).toString(36)].join(".");
    };

    /* The party make-up of each district of one of the two maps, as the game had it: [{ dem, rep, ind, lean }].
       For the map in force that is what the game says today. For the one before, what the game said when it
       was replaced – or, where that was not seen, only the lean the map itself measured (the rest is null). */
    const makeupOf = (stateId, lines) => {
        if(sameLines(lines) === "current") {
            const stats = gameState(stateId);
            return stats ? seatsOf(stats).map(district => {
                const dem = Number(district.demPop) || 0, rep = Number(district.repPop) || 0;
                return { dem, rep, ind: Math.max(0, 1 - dem - rep), lean: dem - rep };
            }) : [];
        }
        const data_ = records();
        const prev = data_ && data_.states[stateId] ? data_.states[stateId].prev : null;
        if(!prev) return [];
        const out = [];
        for(let index = 0; index < prev.n; index += 1) {
            const row = Array.isArray(prev.makeup) ? prev.makeup[index] : null;
            if(Array.isArray(row)) out.push({ dem: row[0], rep: row[1], ind: Math.max(0, 1 - row[0] - row[1]), lean: row[0] - row[1] });
            else {
                const lean = prev.stats && Array.isArray(prev.stats.leans) && Number.isFinite(prev.stats.leans[index]) ? prev.stats.leans[index] : null;
                out.push({ dem: null, rep: null, ind: null, lean });
            }
        }
        return out;
    };

    /* What each county gives each district, in today's numbers – or, for the map before, in the numbers of
       its own time as far as they are known (the counties' populations then; the districts' make-up then). */
    const mixOf = (stateId, lines) => {
        const which = sameLines(lines);
        if(which === "current") {
            const record = ensure(stateId);
            const stats = record && gameState(stateId);
            if(!stats) return null;
            const now = stamp() + "|" + record.plan.assign.length + "|" + record.plan.year + "|" + record.plan.how;
            const cached = mixes.get(stateId);
            if(cached && cached.stamp === now) return cached.mix;
            const mix = tally.calibrate(unpackParts(record.plan.parts, stats.counties), stats.counties, seatsOf(stats));
            mixes.set(stateId, { stamp: now, mix });
            return mix;
        }
        const record = ensure(stateId);
        const stats = record && gameState(stateId);
        const prev = record && record.prev;
        if(!stats || !prev || !prev.assign) return null;
        const now = stamp() + "|" + prev.assign.length + "|" + prev.year + "|" + prev.how;
        const cached = mixes.get(stateId + "|previous");
        if(cached && cached.stamp === now) return cached.mix;
        const spec = prev.spec || record.spec;
        const census = Array.isArray(prev.census) && prev.census.length === stats.counties.length ? prev.census : spec.pops;
        const counties = stats.counties.map((county, index) => ({ pop: Number(census[index]) || Number(county.pop) || 0, demPop: county.demPop, repPop: county.repPop, indPop: county.indPop }));
        let packed = prev.parts;
        if(!packed) {
            /* A map kept by an earlier version came without its parts: work them out again from its mesh. */
            const on = planOn(stateId, "previous");
            if(!on) return null;
            packed = packParts(tally.partsOf(on.mesh, model.unitData(on.mesh, stats.counties), layout.decode(prev.assign, on.mesh.units.length)));
        }
        const targets = Array.isArray(prev.makeup) && prev.makeup.length === prev.n ? prev.makeup.map(row => ({ demPop: row[0], repPop: row[1], indPop: row[2] })) : null;
        const mix = tally.calibrate(unpackParts(packed, counties), counties, targets);
        mixes.set(stateId + "|previous", { stamp: now, mix });
        return mix;
    };

    /* Everything a page needs to show a state's districts – the map in force, or (`lines`: "previous") the
       one it replaced. */
    const view = (stateId, lines) => {
        const which = sameLines(lines);
        const on = planOn(stateId, which);
        if(!on) return null;
        const { record, stats, map, mesh, plan } = on;
        const span = spanOf(stateId, which) || { from: null, until: null };
        /* (the map in force is described in today's people, which move on from week to week) */
        const now = which + "|" + (which === "current" ? stamp() + "|" : "") + plan.year + "|" + plan.how + "|" + (plan.lists || "") + "|" + hashString(plan.assign) + "|" + (record.prev ? record.prev.year : "") + "|" + record.plan.year + "|" + span.from + "|" + span.until;
        const cacheKey = which === "current" ? stateId : stateId + "|previous";
        const cached = views.get(cacheKey);
        if(cached && cached.stamp === now) return cached.view;
        const assign = layout.decode(plan.assign, mesh.units.length);
        const districts = plan.n;
        const paths = outlines(mesh, unit => assign[unit], districts);
        const countyPaths = outlines(mesh, unit => mesh.units[unit].county, mesh.counties.length);
        /* the counties' people: today's for the map in force, those of its own census for the map before */
        const census = on.previous ? (Array.isArray(plan.census) && plan.census.length === stats.counties.length ? plan.census : on.spec.pops) : null;
        const pops = stats.counties.map((county, index) => (census && Number(census[index]) > 0 ? Number(census[index]) : Number(county.pop) || 0));
        const made = layout.composition(mesh, assign, districts, pops);
        /* (a map somebody else drew says itself what each county gives each district: see `rake`) */
        if(plan.raked && plan.parts) {
            const told = unpackParts(plan.parts, stats.counties);
            made.forEach((list, district) => list.forEach(entry => { const part = (told[entry.county] || []).find(item => item.district === district); if(part) entry.share = part.share; }));
            made.forEach(list => list.sort((a, b) => b.share * pops[b.county] - a.share * pops[a.county] || a.county - b.county));
        }
        const measured = plan.stats || {};
        const cut = new Map();
        made.forEach(list => list.forEach(entry => cut.set(entry.county, (cut.get(entry.county) || 0) + 1)));
        const result = {
            stateId, name: stats.name, viewBox: map.viewBox.slice(), cities: map.cities,
            /* which map this is: "current" or "previous" */
            era: which,
            /* for drawing into Better Election Maps' own picture of the state: the transform of the group its
               county shapes sit in, and the names it gives those shapes */
            frame: map.frame.slice(), shapeIds: map.shapeIds.slice(),
            districts: paths.map((d, index) => ({
                number: index + 1, d,
                people: Array.isArray(measured.pops) ? measured.pops[index] : Math.round(made[index].reduce((sum, entry) => sum + entry.share * pops[entry.county], 0)),
                shape: Array.isArray(measured.shapes) ? measured.shapes[index] : null,
                /* county, the share of the county's people that is in the district, and whether that is all of it */
                counties: made[index].map(entry => ({ name: stats.counties[entry.county].name, index: entry.county, share: entry.share, whole: entry.cells === entry.of, people: entry.share * pops[entry.county] }))
            })),
            counties: countyPaths.map((d, index) => ({ name: stats.counties[index].name, d })),
            /* for drawing lines (each border once): the districts' lines, and the county lines */
            lines: { districts: borders(mesh, unit => assign[unit]), counties: borders(mesh, unit => mesh.units[unit].county) },
            plan: { how: plan.how, year: plan.year, by: plan.by || null, born: plan.born || [], gone: plan.gone || [], from: plan.from || districts,
                /* for a plan that follows somebody else's lines: the map file looked at, and why its lines are not the plan's (if they are not) */
                file: plan.file ? plan.file.name : null, why: plan.why || null,
                /* which generation of the mapmaker made it, and which layout of cells it is on (for whoever looks into a map's past) */
                rev: Number(plan.rev) || 1, layout: Number(on.spec.v) || 1, units: mesh.units.length,
                kept: plan.kept === undefined ? null : plan.kept, aim: plan.aim || null, pen: plan.pen || null, rules: plan.rules || null, mid: plan.mid || null,
                compactness: Number.isFinite(measured.compactness) ? measured.compactness : null,
                splitCounties: Number.isFinite(measured.splitCounties) ? measured.splitCounties : Array.from(cut.values()).filter(count => count > 1).length,
                maxDeviation: Number.isFinite(measured.maxDeviation) ? measured.maxDeviation : null, leans: measured.leans || null,
                /* the years this map was in force: `since` null when not known, `until` null for the map in force */
                since: span.from, until: on.previous ? span.until || record.plan.year : null },
            previous: !on.previous && record.prev ? { year: record.prev.year, n: record.prev.n, how: record.prev.how } : null
        };
        views.set(cacheKey, { stamp: now, view: result });
        return result;
    };

    /* The outline of the part of one county that lies in one district (for the "what is it made of" view). */
    const partOutline = (stateId, countyIndex, district, lines) => {
        const on = planOn(stateId, lines);
        if(!on) return "";
        const assign = layout.decode(on.plan.assign, on.mesh.units.length);
        return outlines(on.mesh, unit => (on.mesh.units[unit].county === countyIndex && assign[unit] === district - 1 ? 0 : -1), 1)[0];
    };

    /* The map that was in force before the last redistricting: its outlines, and where its lines ran. */
    const previousView = stateId => {
        const on = planOn(stateId, "previous");
        if(!on) return null;
        const { record, mesh, plan } = on;
        const assign = layout.decode(plan.assign, mesh.units.length);
        /* Where the old lines ran and today's do not (each once, without the state's own edge). On the same
           mesh that is exact; if the cells were laid out afresh since, all of the old lines are given. */
        const same = specKey(on.spec) === specKey(record.spec);
        const now = same ? layout.decode(record.plan.assign, mesh.units.length) : null;
        const changed = borders(mesh, unit => assign[unit], now ? { outer: false, except: unit => now[unit] } : { outer: false });
        return { year: plan.year, n: plan.n, changed, exact: Boolean(now),
            districts: outlines(mesh, unit => assign[unit], plan.n).map((d, index) => ({ number: index + 1, d, lean: plan.stats && plan.stats.leans ? plan.stats.leans[index] : null })) };
    };

    /* A statewide race by district. `results`: [{ county: name or index, votes: [per candidate] }], `blocs`:
       "D" | "R" | "I" per candidate; `lines`: which of the two maps to count within (default: the one in
       force). Returns { districts: [[votes per candidate]], split } or null. */
    const countRace = (stateId, results, blocs, lines) => {
        const which = sameLines(lines);
        const mix = mixOf(stateId, which);
        const stats = mix && gameState(stateId);
        if(!stats) return null;
        const data_ = records();
        const record = data_ && data_.states[stateId];
        const districts = which === "previous" ? (record && record.prev ? record.prev.n : 0) : stats.usHouseDistricts.length;
        if(!districts) return null;
        const index = new Map(stats.counties.map((county, position) => [county.name, position]));
        const rows = [];
        results.forEach(result => {
            const county = typeof result.county === "number" ? result.county : index.get(result.county);
            if(county !== undefined && county >= 0 && county < stats.counties.length) rows.push({ county, votes: result.votes });
        });
        return tally.tallyRace(mix, rows, blocs, districts);
    };

    /* For Better Election Maps' House pages: the districts as an SVG file of the kind it ships.
       Its pages show House results, and results belong to the lines they were fought on: from a
       redistricting until the first House election on the new lines, the results on show are the old
       districts', so it is the old map that is handed over (`lines`: "current" or "previous" to insist). */
    const houseSvg = (stateId, lines) => {
        const current = view(stateId);
        if(!current) return null;
        const data_ = records();
        const record = data_ && data_.states[stateId];
        const old = lines === "previous" || (lines !== "current" && record && record.prev && record.plan.how !== "adopted" && !record.plan.voted);
        const before = old ? previousView(stateId) : null;
        const shown = before ? { viewBox: current.viewBox, districts: before.districts } : current;
        if(shown.districts.length < 2) return null;
        const box = shown.viewBox;
        const shapes = shown.districts.map(district => "<path id=\"district-" + district.number + "\" data-district=\"" + district.number + "\" d=\"" + district.d + "\" fill=\"#cccccc\" stroke=\"#ffffff\" stroke-width=\"1.4\" fill-rule=\"evenodd\"/>").join("");
        return "<svg xmlns=\"http://www.w3.org/2000/svg\" version=\"1.1\" width=\"" + box[2] + "\" height=\"" + box[3] + "\" viewBox=\"" + box.join(" ") + "\" preserveAspectRatio=\"xMidYMid meet\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><g id=\"district-shapes\">" + shapes + "</g></svg>";
    };

    /* A state's districts as the game has them at this moment (taken before it redistricts: afterwards the
       game no longer knows what the old districts' numbers were). */
    const snapshot = (stats, people) => ({
        /* (`people`: each district's population and who lives there as well – for a map that may be put back) */
        people: people ? seatsOf(stats).map(district => [district.pop].concat(PEOPLE_FIELDS.map(field => district[field]))) : undefined,
        n: stats.usHouseDistricts.length, leans: seatsOf(stats).map(leanOf), lists: listsKey(stats),
        makeup: seatsOf(stats).map(district => [round(Number(district.demPop) || 0, 4), round(Number(district.repPop) || 0, 4), round(Number(district.indPop) || 0, 4)])
    });

    /* Is a state still to be mapped – for the first time, or again because its plan is overdue (see above)?
       (Not one whose lists the game has just changed: that is a redistricting's business, or a turn's –
       except with the redistricting tool's maps, when nothing is drawn in a redistricting's turn and the
       new districts are put on the map afterwards, a state at a time: see stateRedistricted.) */
    const pending = (stateId, data_) => {
        if(failed.has(stateId)) return false;
        const record = data_.states[stateId];
        const map = countyMap(stateId);
        if(!record || !record.plan || !map || record.key !== map.key) return true;
        const stats = gameState(stateId);
        if(!stats) return false;
        if(toolMode()) return Boolean(overdue(stateId, record, stats));
        return Boolean(upToDate(record, stats) && overdue(stateId, record, stats));
    };

    /* A round of redistricting: the year, what the game's districts were before it, whether a court is at
       work, the states drawn so far – and a number of its own, so that the same state in the same year is not
       bound to get the same mapmaker in another game. */
    const newRound = () => ({ year: env.year(), before: new Map(), court: false, drawn: [], salt: Math.floor((typeof random === "function" ? random() : Math.random()) * 4294967296) });

    const atlas = {
        /* Is there anything to work with? (A save is loaded and the county maps are on this computer.) */
        ready: () => Boolean(records() && (hasMapData ? hasMapData() : true) && env.states().length > 0),
        /* The game's districts of a state, district 1 first. */
        gameDistricts: stateId => { const stats = gameState(stateId); return stats ? seatsOf(stats) : []; },
        stateIds: () => env.stateIds.filter(stateId => gameState(stateId) && countyMap(stateId)),
        has: stateId => Boolean(gameState(stateId) && countyMap(stateId)),
        seats: stateId => { const stats = gameState(stateId); return stats ? stats.usHouseDistricts.length : 0; },
        /* A House election has been held on the state's current lines (from then on they are the lines of
           the results the game has on show). */
        markVoted(stateId, year) {
            const data_ = records();
            const record = data_ && data_.states[stateId];
            if(!record || !record.plan || record.plan.voted) return false;
            record.plan.voted = Number(year) || env.year();
            return true;
        },
        /* County name → its place in the game's list for the state. */
        countyIndex: stateId => { const stats = env.state(stateId); return new Map(stats && Array.isArray(stats.counties) ? stats.counties.map((county, position) => [county.name, position]) : []); },
        ensure, settled, view, previousView, partOutline, mixOf, countRace, houseSvg, linesAt, savedLines, makeupOf, spanOf, planKey,
        on: listener => { listeners.push(listener); },

        /* How far along is the first mapping of this save? { done, total } */
        progress() {
            const data_ = records();
            const ids = atlas.stateIds();
            return { total: ids.length, done: data_ ? ids.filter(stateId => !pending(stateId, data_)).length : 0 };
        },
        /* Map one state that has no plan yet; returns its id, or null when all are done. */
        adoptNext() {
            const data_ = records();
            if(!data_) return null;
            const next = atlas.stateIds().find(stateId => pending(stateId, data_));
            if(!next) return null;
            if(!ensure(next)) failed.set(next, stamp());
            return next;
        },
        /* Have the meshes of the states with plans ready in memory (one per call); returns the state built. */
        warmNext() {
            const data_ = records();
            if(!data_) return null;
            const next = atlas.stateIds().find(stateId => data_.states[stateId] && data_.states[stateId].spec && !(meshes.get(stateId) && meshes.get(stateId).key === specKey(data_.states[stateId].spec)));
            if(!next || meshes.size >= MESH_CACHE) return null;
            meshFor(next, data_.states[next].spec);
            return next;
        },

        /* --- redistricting, as the game goes through it --- */

        /* The census has been taken and seats are about to be handed out. */
        beginRound() {
            round_ = newRound();
            atlas.stateIds().forEach(stateId => { const stats = gameState(stateId); if(stats) round_.before.set(stateId, snapshot(stats)); });
            /* Every state with a plan must have it before the game changes its lists. */
            atlas.stateIds().forEach(stateId => { try { ensure(stateId); } catch(error) { say("could not map " + stateId, error); } });
        },
        /* The game has redistricted one state (`kind`: "legislature" | "commission" | "player"). */
        stateRedistricted(stateId, kind) {
            if(option("districtMaps") === false || !atlas.has(stateId)) return null;
            if(!round_ || round_.year !== env.year()) round_ = newRound();
            /* With the redistricting tool's maps the game's own redistricting stands as it is, and nothing is
               drawn in its turn. Districts whose counties the game left as they were (it rolled new numbers
               for them, no more) are on the map already, and the tool's file for them shows them as well as
               it did. A state that got other districts is noted here and put on the map from its lists
               afterwards, in the background (pending, adoptNext) or when it is first asked for – until the
               tool has drawn them. */
            if(toolMode()) {
                const stats = gameState(stateId);
                const data_ = records();
                const known = data_ && data_.states[stateId];
                const stands = Boolean(known && known.plan && known.plan.n === stats.usHouseDistricts.length && known.plan.lists === listsKey(stats));
                if(!stands) round_.drawn.push(stateId);
                return null;
            }
            const by = round_.court ? "court" : kind;
            const realistic = option("realisticRedistricting") !== false;
            const record = redraw(stateId, { by: realistic || by === "player" ? by : "catchUp", numbers: realistic && by !== "player", year: round_.year });
            if(record) round_.drawn.push(stateId);
            return record;
        },
        /* A court is looking at the maps: whatever is redrawn from here on in this round is the court's.
           (The challenges come two weeks after the maps. If the save was loaded in between, nothing is
           remembered of the round: it is taken up again here, or the court's map would pass for the work of
           whoever the game's function is named after.) */
        courtSteps(inCourt) {
            if(inCourt && (!round_ || round_.year !== env.year())) round_ = newRound();
            if(round_) round_.court = Boolean(inCourt);
        },
        round: () => round_,
        /* After a turn: bring every state whose seats changed without a redraw into line. Returns those states. */
        settle() {
            /* (with the redistricting tool's maps that is the background's work: see stateRedistricted) */
            if(toolMode()) return [];
            const changed = [];
            atlas.stateIds().forEach(stateId => {
                const data_ = records();
                const record = data_ && data_.states[stateId];
                const stats = gameState(stateId);
                if(record && record.plan && stats && record.plan.n !== stats.usHouseDistricts.length) { try { if(ensure(stateId)) changed.push(stateId); } catch(error) { say("could not redraw " + stateId, error); } }
            });
            return changed;
        },

        /* The game's record of a redistricting counts each state's seats by kind; put our numbers there. */
        patchHistory(stateId) {
            try {
                const history = env.get("redistrictHistory");
                const stats = gameState(stateId);
                const entry = Array.isArray(history) && stats ? history.find(item => item && Number(item.year) === env.year()) : null;
                const row = entry && Array.isArray(entry.states) ? entry.states.find(item => item && item.id === stateId) : null;
                if(!row) return false;
                const kinds = model.seatKinds(seatsOf(stats).map(leanOf));
                const next = { d: kinds.safeD + kinds.leanD, r: kinds.safeR + kinds.leanR, c: kinds.competitive };
                ["d", "r", "c"].forEach(key => { if(typeof entry[key] === "number" && typeof row[key] === "number") entry[key] += next[key] - row[key]; row[key] = next[key]; });
                return true;
            } catch(error) { return false; }
        },

        /* --- redistricting between censuses (game/redraws.js) --- */

        /* What is on file of a state's map, without drawing anything: { n, how, by, year, pen, mid, voted,
           leans } – or null. */
        planInfo(stateId) {
            const data_ = records();
            const record = data_ && data_.states[stateId];
            const plan = record && record.plan;
            return plan ? { n: plan.n, how: plan.how, by: plan.by || null, year: plan.year, pen: plan.pen || null, mid: plan.mid || null, voted: plan.voted || null,
                leans: plan.stats && Array.isArray(plan.stats.leans) ? plan.stats.leans.slice() : [], hasPrevious: Boolean(record.prev && record.prev.assign) } : null;
        },
        /* Who could draw a state's map alone today, and how the state leans: { party, why, lead (the lean of
           the state from where a seat is even, towards the Democrats), commission (the state has one; `party`
           is then who would hold the pen without it) }. */
        holderOf(stateId) {
            const stats = gameState(stateId);
            if(!stats) return null;
            const real = electorateNow();
            let people = 0, lean = 0;
            stats.counties.forEach(county => { const pop = Number(county.pop) || 0; people += pop; lean += pop * ((Number(county.demPop) || 0) - (Number(county.repPop) || 0)); });
            lean = people > 0 ? lean / people : 0;
            const rules = stats.redistrictRules || {};
            const commission = rules.type === "ind";
            const found = commission ? holder(stateId, Object.assign({}, stats, { redistrictRules: Object.assign({}, rules, { type: "leg" }) }), lean, real) : holder(stateId, stats, lean, real);
            return { party: found.party, why: found.why, lead: lean - real.even, commission, noFavor: Boolean(rules.noFavor), electorate: real };
        },
        /* Redraw a state's map now, between censuses.
             by     "court" (a court has struck the map down and draws its own) | "legislature"
             party  for a map the voters have let a party draw over the state's commission ("D" | "R")
             mid    what to call it: "court" | "party" | "referendum"
           Returns the state's record, or null where nothing was drawn (no map on file, the tool's maps in
           use, nobody with the votes to pass a map, a party's map that would gain it nothing). */
        midDecade(stateId, { by, party, mid }) {
            if(option("districtMaps") === false || option("realisticRedistricting") === false || toolMode() || !atlas.has(stateId)) return null;
            const stats = gameState(stateId);
            if(!stats || stats.usHouseDistricts.length < 2 || !ensure(stateId)) return null;
            const data_ = records();
            if(!data_.states[stateId] || !data_.states[stateId].plan) return null;
            if(by === "legislature" && !party && !atlas.holderOf(stateId).party) return null;
            if(by === "legislature" && !party && atlas.holderOf(stateId).commission) return null;
            if(!round_ || round_.year !== env.year()) round_ = newRound();
            round_.before.set(stateId, snapshot(stats, true));
            const record = redraw(stateId, { by, numbers: true, year: env.year(), push: by === "legislature", party, mid: mid || (by === "court" ? "court" : "party"), full: true });
            if(!record) { round_.before.delete(stateId); return null; }
            /* (told by whoever asked for it, not as part of a census round) */
            round_.drawn.push(stateId);
            round_.told = round_.drawn.length;
            if(!data_.mid || typeof data_.mid !== "object") data_.mid = {};
            data_.mid[stateId] = Array.from(new Set((Array.isArray(data_.mid[stateId]) ? data_.mid[stateId] : []).concat([env.year()]))).sort((a, b) => a - b);
            return record;
        },
        /* A map redrawn between censuses is thrown out before anybody has voted on it: the one before it is
           in force again, with the districts as the game had them then. Returns the record, or null. */
        revert(stateId) {
            const data_ = records();
            const record = data_ && data_.states[stateId];
            const stats = gameState(stateId);
            const prev = record && record.prev;
            if(!record || !record.plan || !record.plan.mid || record.plan.voted || !prev || !prev.assign || !stats || prev.n !== stats.usHouseDistricts.length) return null;
            const spec = prev.spec || record.spec;
            meshes.delete(stateId);
            const mesh = meshFor(stateId, spec);
            if(!mesh) return null;
            const assign = layout.decode(prev.assign, mesh.units.length);
            const data = model.unitData(mesh, stats.counties);
            const described = describe(stats, mesh, data, assign, prev.n);
            /* (the districts' make-up as it was noted when the map was replaced, where it was) */
            if(Array.isArray(prev.makeup) && prev.makeup.length === prev.n) prev.makeup.forEach((row, index) => { described[index].demPop = row[0]; described[index].repPop = row[1]; described[index].indPop = row[2]; });
            const lists = seatsOf(stats).map(district => district.counties);
            writeBack(stats, described, true, true);
            if(option("districtLists") === false) seatsOf(stats).forEach((district, index) => { district.counties = lists[index]; });
            /* (… and their people, to the number) */
            if(Array.isArray(prev.people) && prev.people.length === prev.n) seatsOf(stats).forEach((district, index) => {
                const row = prev.people[index];
                if(typeof row[0] === "number") district.pop = row[0];
                PEOPLE_FIELDS.forEach((field, at) => { if(typeof row[at + 1] === "number") district[field] = row[at + 1]; });
            });
            const plan = finish(stateId, mesh, data, assign, prev.n, { how: prev.how, year: prev.year, by: prev.by || null, pen: prev.pen, mid: prev.mid, since: prev.since, unseen: prev.unseen, raked: prev.raked,
                voted: prev.voted || prev.until, restored: env.year() });
            plan.lists = listsKey(stats);
            record.spec = spec;
            record.plan = plan;
            record.prev = null;
            if(data_.mid && Array.isArray(data_.mid[stateId])) data_.mid[stateId] = data_.mid[stateId].filter(year => year !== env.year());
            forget(stateId);
            emit("plan", { stateId, how: plan.how, by: plan.by });
            return record;
        },
        /* The years in which states redrew their congressional maps between censuses: { stateId: [years] }. */
        houseRedraws() {
            const data_ = records();
            const out = {};
            if(data_ && data_.mid && typeof data_.mid === "object") Object.keys(data_.mid).forEach(stateId => { if(Array.isArray(data_.mid[stateId]) && data_.mid[stateId].length) out[stateId] = data_.mid[stateId].slice(); });
            return out;
        },

        /* Is the redistricting tool's map being followed instead of this mod's own? */
        followsFiles: () => toolMode(),
        /* Look at the map files again (the player may have saved new ones from the tool). */
        refreshFiles() { houseFiles.clear(); failed.clear(); },
        /* Let go of all but the most recently used meshes (they are rebuilt on demand). */
        trim(keep) { while(meshes.size > Math.max(0, keep || 0)) meshes.delete(meshes.keys().next().value); },
        reset() { maps.clear(); meshes.clear(); oldMeshes.clear(); views.clear(); mixes.clear(); failed.clear(); houseFiles.clear(); round_ = null; },
        /* for tests */
        _adopt: adopt, _redraw: redraw, _repair: repair
    };
    return atlas;
};

module.exports = { createAtlas, emptyStore, validStore, packParts, unpackParts, penFor, draw, rake, freshPlan, WEIGHTS, WHOLE_COUNTIES, CELLS_PER_DISTRICT, REVISION };
