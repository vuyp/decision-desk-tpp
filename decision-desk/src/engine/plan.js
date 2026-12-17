/* Decision Desk – engine/plan.js
   The reporting plan for one county: WHEN each batch of ballots is released and WHAT KIND of ballots are in it.

   A plan is a short list of batches. Each batch has a time (in the game's election-night clock, 100 units per
   hour, 0 = 6:00 PM Eastern) and says how much of the county's early, mail, Election Day and late-counted
   ballots it contains. Every contest on the ballot in that county shares the plan – a batch of ballots
   reports all of its races at once – so the plan belongs to the county, not to a race.

   The game gives every county a fixed number of result updates (7 to 14). The plan is fitted to exactly
   that many steps, so no array in the game ever changes length.

   Pure functions; nothing here touches the game. */

"use strict";

const { EARLY, MAIL, EDAY, LATE, timingFor } = require("./profiles.js");

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/* Two batches closer together than this are the same reporting moment. */
const SAME_MOMENT = 2.5;

/* Normalise positive weights to fractions summing to 1. */
const normalise = weights => {
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    return total > 0 ? weights.map(weight => weight / total) : weights.map(() => 1 / weights.length);
};

/* The batches an unconstrained county would report, before fitting to the game's step count.
   Each batch is { t, f: [early, mail, eday, late] } where f holds the fraction OF THAT BALLOT TYPE in the batch. */
const idealBatches = ({ start, maxTime, culture, shares, ballots, edayBatches, rng, key, lead }) => {
    const pace = culture.pace;
    /* A county whose own polls closed before its state's first results may appear (see pollhours.js) has been
       counting since: its batches are timed from its own closing, and whatever was ready before `start`
       comes out together, the moment results may be shown. */
    const origin = start - Math.max(0, Number(lead) || 0);
    const sizeLog = Math.log10(Math.max(0, ballots) / 1000 + 1);       // 0 for a hamlet … ~3.5 for 3 million ballots
    const earlyTiming = timingFor(culture.early, ballots, key);
    const mailTiming = timingFor(culture.mail, ballots, key);
    /* A state whose polls close late in the night has less of it left: its count is played faster. */
    const room = clamp((maxTime - start - 80) / 520, 0.35, 1);
    const batches = [];
    const add = (t, method, fraction) => {
        if(fraction <= 0) return;
        const f = [0, 0, 0, 0];
        f[method] = fraction;
        batches.push({ t, f });
    };

    /* Election Day precincts: a run of batches – quick to get going, then a long tail. A small county is done
       within a couple of hours; a metropolitan one is still bringing in precincts four or five hours after the
       polls close, which is why a state reaches half of its vote in an hour or two and nine tenths of it only
       around midnight (the Associated Press's record of the 2024 count: Georgia 3.4 hours to 90%, Pennsylvania
       4.8, Michigan and Virginia later still – and Florida, the quickest, a little over one). */
    const edStart = origin + (rng.range(14, 34) + 6 * sizeLog) * (0.5 + 0.5 * Math.min(1, pace));
    let edDuration = (80 + 95 * sizeLog) * pace * rng.range(0.8, 1.3) * room;
    /* Every cycle a few big counties are slow: a scanner that jams, a memory card that will not read, a
       polling place kept open late (see stateplan.js for what the county says about it). */
    let stretched = 1;
    if(ballots > 100000 && rng.chance(0.07)) { stretched = rng.range(1.4, 1.9); edDuration *= stretched; }
    const edCount = Math.max(1, edayBatches);
    const edTimes = [];
    for(let i = 0; i < edCount; i += 1) {
        const position = edCount === 1 ? 0.5 : Math.pow((i + 1) / edCount, 1.3) + (i < edCount - 1 ? rng.range(-0.25, 0.25) / edCount : 0);
        edTimes.push(edStart + edDuration * clamp(position, 0.02, 1));
    }
    edTimes.sort((a, b) => a - b);
    const edEnd = edTimes[edTimes.length - 1];
    const edWeights = normalise(edTimes.map((time, i) => {
        const bell = 0.6 + Math.sin(Math.PI * (i + 0.5) / edCount);
        return bell * rng.range(0.65, 1.35) * (i === edCount - 1 && edCount > 2 ? 0.6 : 1);
    }));
    edTimes.forEach((time, i) => add(time, EDAY, edWeights[i]));

    /* The moment a county that pre-processes ballots drops them all at once. Most have the totals ready and
       post them within a quarter of an hour; some take a good deal longer; and a small county often posts
       nothing until its first precincts are in, so that its opening report is a bit of everything – the more
       often the smaller the county, and the smaller the pile it has ready. Counties do not move as one, and
       the map is never made of nothing but one kind of ballot for long. */
    const ready = (earlyTiming === "first" ? shares[EARLY] : 0) + (mailTiming === "first" ? shares[MAIL] : 0);
    const prompt = rng.range(5, 18);
    const slow = rng.chance(0.3) ? rng.range(4, 45) : 0;
    const smallPile = ready < 0.08 ? 0.6 : ready < 0.15 ? 0.45 : ready < 0.25 ? 0.25 : 0;
    const together = rng.chance(clamp(0.46 - 0.14 * sizeLog + smallPile, 0.04, 0.9));
    const firstDrop = together ? edTimes[0] : origin + (prompt + slow) * (0.6 + 0.4 * pace) + 3 * sizeLog;
    /* When a county that must wait until the precincts are in gets to its centrally counted ballots. */
    const centralStart = edStart + edDuration * rng.range(0.55, 0.9) + rng.range(20, 70) * pace * room;

    if(shares[EARLY] > 0.003) {
        if(earlyTiming === "first") {
            const dropped = rng.range(0.88, 1);
            add(firstDrop, EARLY, dropped);
            add(edTimes[Math.min(1, edCount - 1)], EARLY, 1 - dropped);
        } else if(earlyTiming === "last") {
            const pieces = sizeLog > 1.6 ? 2 : 1;
            const split = pieces === 2 ? rng.range(0.45, 0.7) : 1;
            add(centralStart, EARLY, split);
            if(pieces === 2) add(centralStart + rng.range(40, 120) * pace * room, EARLY, 1 - split);
        } else {
            /* Folded into the first half of the precinct reports, front-loaded. */
            const span = Math.max(1, Math.ceil(edCount / 2));
            const weights = normalise(edTimes.slice(0, span).map((time, i) => (span - i) * rng.range(0.8, 1.2)));
            weights.forEach((weight, i) => add(edTimes[i], EARLY, weight));
        }
    }

    if(shares[MAIL] > 0.003) {
        if(mailTiming === "first") {
            const dropped = rng.range(0.72, 0.92);
            add(firstDrop, MAIL, dropped);
            add(edEnd + rng.range(30, 120) * pace * room, MAIL, 1 - dropped);   // ballots handed in on Election Day
        } else if(mailTiming === "last") {
            const pieces = clamp(Math.round(1 + 1.3 * sizeLog), 1, 5);
            const span = rng.range(80, 220) * pace * room * (0.5 + 0.35 * sizeLog);
            const weights = normalise(Array.from({ length: pieces }, () => rng.range(0.7, 1.3)));
            weights.forEach((weight, i) => {
                const position = pieces === 1 ? 0 : i / (pieces - 1);
                add(centralStart + span * position + (i > 0 ? rng.range(-8, 8) : 0), MAIL, weight);
            });
        } else {
            /* No rule here, so every county has its own habit: some run the envelopes through the scanner
               before the first precinct arrives, most count them alongside the precincts, and some leave
               them for the end of the night. */
            const habit = rng.next();
            const pieces = sizeLog > 1.5 ? 3 : 2;
            if(habit >= 0.3 && habit < 0.75) {
                const weights = normalise(edTimes.map((time, i) => edWeights[i] * rng.range(0.7, 1.3)));
                weights.forEach((weight, i) => add(edTimes[i], MAIL, weight));
            } else {
                const positions = habit < 0.3
                    ? (pieces === 3 ? [0.06, 0.4, 1.02] : [0.12, 0.9])
                    : (pieces === 3 ? [0.55, 0.9, 1.1] : [0.8, 1.08]);
                const sizes = habit < 0.3
                    ? (pieces === 3 ? [0.45, 0.35, 0.2] : [0.6, 0.4])
                    : (pieces === 3 ? [0.3, 0.4, 0.3] : [0.5, 0.5]);
                const weights = normalise(sizes.map(weight => weight * rng.range(0.85, 1.15)));
                weights.forEach((weight, i) => add(edStart + edDuration * positions[i] + rng.range(-6, 10), MAIL, weight));
            }
        }
    }

    /* Late-counted ballots: provisionals and late or cured mail. They arrive in the small hours – a multi-day
       canvass squeezed into the end of the night, because the game's night ends with a final result. */
    const lastSoFar = batches.reduce((latest, batch) => Math.max(latest, batch.t), origin);
    const tailEnd = maxTime - rng.range(12, 60);
    /* Where a big slice of the vote is late (the vote-by-mail states), the canvass is a long steady grind that
       starts as soon as the precincts are in; elsewhere it is a few provisional ballots in the small hours. */
    let tailStart = shares[LATE] > 0.08
        ? Math.max(edEnd + rng.range(20, 70), origin + 230)
        : Math.max(lastSoFar + rng.range(50, 110), origin + 430 + 40 * (pace - 1));
    if(tailStart > tailEnd - 20) tailStart = Math.max(Math.min(lastSoFar, tailEnd - 20) + 8, tailEnd - 20);
    const latePieces = shares[LATE] > 0.08 ? (sizeLog > 1.2 ? 3 : 2) : (sizeLog > 2 && shares[LATE] > 0.02 ? 2 : 1);
    if(latePieces === 1) {
        add(rng.range(tailStart, Math.max(tailStart, tailEnd)), LATE, 1);
    } else {
        const weights = normalise(Array.from({ length: latePieces }, (unused, i) => (latePieces - i * 0.4) * rng.range(0.8, 1.2)));
        weights.forEach((weight, i) => add(tailStart + (tailEnd - tailStart) * (i / (latePieces - 1)) + (i < latePieces - 1 ? rng.range(-10, 10) : 0), LATE, weight));
    }

    const floor = start + 2;
    const ceiling = maxTime - 6;
    batches.forEach(batch => { batch.t = clamp(batch.t, floor, Math.max(floor, ceiling)); });
    batches.sort((a, b) => a.t - b.t);
    batches.slow = stretched;
    return batches;
};

/* Fold batch b into batch a (results surface when the later of the two is ready). */
const mergeInto = (a, b) => {
    a.t = Math.max(a.t, b.t);
    for(let m = 0; m < 4; m += 1) a.f[m] += b.f[m];
};

/* How much of the county's ballots a batch holds. */
const massOf = (batch, shares) => batch.f[0] * shares[0] + batch.f[1] * shares[1] + batch.f[2] * shares[2] + batch.f[3] * shares[3];

/* Reduce (or keep) a sorted batch list to at most `steps` batches by merging the cheapest neighbours. */
const fitBatches = (batches, steps, shares) => {
    const list = [];
    batches.forEach(batch => {
        const previous = list[list.length - 1];
        if(previous && batch.t - previous.t < SAME_MOMENT) mergeInto(previous, batch);
        else list.push({ t: batch.t, f: batch.f.slice() });
    });
    while(list.length > steps) {
        let best = 0;
        let bestCost = Infinity;
        for(let i = 0; i < list.length - 1; i += 1) {
            const gap = list[i + 1].t - list[i].t;
            /* Merging loses "mass reported late by gap"; keeping the opening drop distinct matters most. */
            const cost = gap * (0.02 + Math.min(massOf(list[i], shares), massOf(list[i + 1], shares))) * (i === 0 ? 4 : 1);
            if(cost < bestCost) { bestCost = cost; best = i; }
        }
        mergeInto(list[best + 1], list[best]);
        list.splice(best, 1);
    }
    return list;
};

/* Build the plan for one county.
     start     – when the county may first report (the state's poll-closing time, plus any hold on results)
     maxTime   – when the night ends (everything must be in before this)
     culture   – the state's counting culture (see profiles.js)
     shares    – this county's ballot mix [early, mail, eday, late]
     ballots   – total ballots cast in the county
     steps     – number of result updates the game allows this county (array length minus one)
     rng       – a seeded Rng dedicated to this county
     key       – (optional) a name for the county that never changes, e.g. "WI|Milwaukee"
     lead      – (optional) how long the county has been counting when `start` comes: its own polls closed
                 that much earlier (clock units)
   Returns { times, release, mass, visible } where, for step k = 0..steps:
     times[k]   – when the step becomes visible (times[0] is `start`; nothing is in yet)
     release[k] – cumulative fraction of each ballot type counted, [early, mail, eday, late]
     mass[k]    – cumulative fraction of ALL the county's ballots counted
     visible    – number of distinct reporting moments (steps sharing a time surface together)
     slow       – 1, or by how much the county's Election Day count is stretched tonight (trouble at the office) */
const buildCountyPlan = ({ start, maxTime, culture, shares, ballots, steps, rng, key, lead }) => {
    const available = Math.max(1, Math.floor(steps));
    const sizeLog = Math.log10(Math.max(0, ballots) / 1000 + 1);
    const earlyTiming = timingFor(culture.early, ballots, key);
    const mailTiming = timingFor(culture.mail, ballots, key);
    /* Give Election Day as many batches as the county's size warrants, within what the step count leaves. */
    const otherBatches = 1                                                          // late-counted
        + (shares[EARLY] > 0.003 && earlyTiming !== "mixed" ? 1 : 0)
        + (shares[MAIL] > 0.003 ? (mailTiming === "mixed" ? 1 : 2) : 0);
    const sizeLimit = clamp(Math.round(1.5 + 3.2 * sizeLog), 1, 11);
    const edayBatches = clamp(Math.min(sizeLimit, available - otherBatches), 1, 11);

    const ideal = idealBatches({ start, maxTime, culture, shares, ballots, edayBatches, rng, key, lead });
    const fitted = fitBatches(ideal, available, shares);

    const times = [start];
    const release = [[0, 0, 0, 0]];
    const mass = [0];
    const running = [0, 0, 0, 0];
    fitted.forEach(batch => {
        for(let m = 0; m < 4; m += 1) running[m] = Math.min(1, running[m] + batch.f[m]);
        times.push(batch.t);
        release.push(running.slice());
        mass.push(Math.min(1, running[0] * shares[0] + running[1] * shares[1] + running[2] * shares[2] + running[3] * shares[3]));
    });
    /* Close out: everything is counted at the final real batch. */
    const lastIndex = release.length - 1;
    release[lastIndex] = [1, 1, 1, 1];
    mass[lastIndex] = 1;
    const visible = fitted.length;
    /* Pad to the game's step count with steps that share the final moment (they surface together with it). */
    while(times.length < available + 1) {
        times.push(times[lastIndex]);
        release.push([1, 1, 1, 1]);
        mass.push(1);
    }
    /* A ballot type nobody used has no batches; let it follow the overall count so it never reads as "0% in". */
    for(let m = 0; m < 4; m += 1) {
        if(shares[m] > 0.003) continue;
        for(let k = 0; k < release.length; k += 1) release[k][m] = mass[k];
    }
    return { times, release, mass, visible, slow: ideal.slow || 1 };
};

/* Index of the last step visible at `time` (0 = nothing yet). Steps become visible strictly after their time,
   matching the game's own "time > nextFreq" rule. */
const stepAt = (times, time) => {
    let index = 0;
    for(let k = 1; k < times.length; k += 1) {
        if(time > times[k]) index = k;
        else break;
    }
    return index;
};

module.exports = { buildCountyPlan, stepAt, idealBatches, fitBatches, SAME_MOMENT };
