/* Decision Desk – engine/estimate.js
   Where is this race going to finish? The estimate a desk works from, made the way a desk has to make it:
   from what has been counted, without knowing the result.

   At any moment of the night three things are known about a race:

     what was expected   the polls put the race somewhere before a vote was counted (and were off by their
                         usual few points), and an earlier election says how the counties usually differ
                         from one another (the county benchmarks, see benchmarks.js);
     what is counted     every county's votes so far, and how much of its vote that is;
     what kind it is     whether those votes are early votes, mail ballots or Election Day precincts, and
                         what kind is still out. Democrats vote early and by mail more than Republicans do,
                         so a county's first returns are not a sample of the county.

   From these every county is projected to its end: the votes it has counted are taken as they are; the
   ballots it has not counted are expected to split the way that county's counted ballots did, corrected for
   the kind of ballot they are. A county that has reported nothing is expected to do what its benchmark and
   the polls say, moved by however much the counties that have reported are running ahead of or behind
   theirs. The state is the sum of its counties – as the count has it. That account and the expectation
   are then weighed by how far each may be out, so that a first report that is all one kind of ballot,
   read through a gap between the kinds that nobody has seen yet, does not carry the estimate off.

   A race counted in one place (a district) has no counties to set against one another. There the projection
   from its returns and the expectation are weighed by how far each may be out, and the largest part of
   that, early on, is which precincts happen to be in: the first of them lean one way, and the rest of
   their kind the other.

   What the estimate does not know is exactly what a real one does not know: how far apart the parties are
   by kind of ballot tonight (it starts from a typical year and learns the night's own pattern as the
   country's count goes on – and reads the place's own gap off its returns once they hold a good part of
   both its early or mail ballots and its Election Day ballots), how the last ballots will break, and what
   the places that have said nothing will do. Its error is whatever those turn out to be; the range it gives is its own account of them.

   The result is a "read" of the race: for every moment of its count (every entry of its timeline) the
   estimated final margin between the two leading candidates, and the uncertainty of that estimate. The
   desks make their calls from it (desk.js), each with a reading of its own (desks.js).

   Pure functions; nothing here touches the game. */

"use strict";

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const logistic = value => 1 / (1 + Math.exp(-value));

const DEFAULTS = {
    /* How far off the pre-election expectation of a race's margin is, as a standard error: polls, and what
       is known of the place, taken together. (A desk asks for more than this before it calls a race on
       expectation alone – see closeSigma in desk.js.) */
    priorSigma: 0.045,
    /* The expectation is worth this much of the state's vote, counted: with that much in, the count and the
       expectation have an equal say in what the silent counties are expected to do. */
    priorWeight: 0.04,
    /* A county with this much of its vote in is believed half on its own returns, half on its benchmark.
       (A race counted in one place only – a district – has nothing else to set its returns against: there
       the returns and the expectation are weighed by how far each may be out, see below.) */
    countyTrust: 0.05,
    /* What a desk allows for a county departing from the statewide movement, and for whole groups of
       counties (the cities, the countryside) departing together. */
    countySigma: 0.03,
    regionSigma: 0.015,
    /* … and for the rest of a county's vote not following from the part of it that is counted, even with the
       kinds of ballot allowed for – and the same for a district, per share of it still out. */
    ownSigma: 0.055,
    aloneSigma: 0.06,
    /* How unsure a desk is of how far apart the parties are by kind of ballot, as a share of the gap: of the
       election's own pattern (until the night has shown it), and of the place's (which the night never
       shows in time: a state's is steadier than a single district's, where one county can be most of it).
       (How the last ballots may break is the state's own: `lean.lateSpread`.) */
    gapDoubt: 0.4,
    stateDoubt: 0.2,
    aloneDoubt: 0.33,
    /* … and of each county's own, which evens out over a state once many counties are in and does not while
       two or three of them are most of the count. */
    countyGap: 0.3,
    /* All of that is doubt about a gap nobody has seen yet. Once a place's returns hold a good part of both
       its early or mail ballots and its Election Day ballots, the gap can be read off them: with this share
       of a state showing both, the state's gap is taken as known (and three quarters of the doubt is gone). */
    gapShown: 0.25,
    /* Two more things about the kinds of ballot that a typical year does not say, as log-odds: where early
       in-person voters stand this election (it has ranged from level with Election Day voters to halfway
       to the mail), and each place's own quirks – which even out over a state's counties and do not over a
       single district. */
    earlyDoubt: 0.2,
    stateQuirk: 0.04,
    aloneQuirk: 0.2,
    /* The last ballots are where estimates have gone furthest wrong: what they could do is counted for more
       than its face value. */
    lateWeight: 1.7,
    /* Which precincts report first is not chance: a kind of ballot that is only partly counted is not a fair
       sample of itself, and the less of it is in the further off it can be. How far, as a margin: the
       place's own unevenness (the plan's `uneven`: how far apart its precincts are) times `skewShare` for
       every factor of e (2.7) still missing – at a seventh counted twice that, and three times that at a
       twentieth, beyond which a desk stops counting. Where a place is not known that well, `kindSkew`
       stands in. Where most of the vote is cast on the day, this is the main thing a district's first
       returns do not say. */
    skewShare: 0.8,
    kindSkew: 0.055,
    skewCap: 3,
    /* The smallest uncertainty an estimate admits to while votes are still out. */
    floor: 0.0015
};

/* How much of the night's own pattern of voting is known once this share of the country's vote is counted. */
const moodKnown = counted => clamp((Number(counted) - 0.03) / 0.3, 0, 0.9);

/* θ such that Σ w[m] · logistic(θ + s[m]) = x  (w sums to one; a few Newton steps from the plain logit). */
const solveBase = (w, s, x) => {
    const target = clamp(x, 1e-5, 1 - 1e-5);
    let shift = 0;
    for(let m = 0; m < 4; m += 1) shift += w[m] * s[m];
    let theta = Math.log(target / (1 - target)) - shift;
    for(let step = 0; step < 7; step += 1) {
        let value = 0, slope = 0;
        for(let m = 0; m < 4; m += 1) {
            if(!(w[m] > 0)) continue;
            const p = logistic(theta + s[m]);
            value += w[m] * p;
            slope += w[m] * p * (1 - p);
        }
        const error = value - target;
        if(Math.abs(error) < 1e-7 || !(slope > 1e-12)) break;
        theta = clamp(theta - error / slope, -16, 16);
    }
    return theta;
};

/* One place's lead at the end of its count (first candidate's votes minus the second's), projected from what
   it has counted.
     counted     [first, second, everybody] votes on the board
     total       all the votes the place will cast
     release     [per kind of ballot] the share of that kind counted so far
     shares      [per kind] the kind's share of the place's ballots
     pull        [per kind] how much likelier a ballot of that kind is to be the first candidate's than an
                 Election Day ballot is, as log-odds (0: no difference)
   Returns the projected lead in votes. */
const projectPlace = (counted, total, release, shares, pull) => {
    const first = counted[0], second = counted[1], all = counted[2];
    const left = Math.max(0, total - all);
    const two = first + second;
    if(left <= 0.5 || two <= 0 || all <= 0) return first - second;
    const inside = [0, 0, 0, 0], outside = [0, 0, 0, 0];
    let weightIn = 0, weightOut = 0;
    for(let m = 0; m < 4; m += 1) {
        const share = Math.max(0, shares[m]);
        const done = clamp(release[m], 0, 1);
        inside[m] = share * done; weightIn += inside[m];
        outside[m] = share * (1 - done); weightOut += outside[m];
    }
    let rest = first / two;                                   // the first candidate's share of the two sides' uncounted votes
    if(weightIn > 1e-9 && weightOut > 1e-9) {
        for(let m = 0; m < 4; m += 1) { inside[m] /= weightIn; outside[m] /= weightOut; }
        const theta = solveBase(inside, pull, first / two);
        rest = 0;
        for(let m = 0; m < 4; m += 1) if(outside[m] > 0) rest += outside[m] * logistic(theta + pull[m]);
    }
    return (first - second) + left * (two / all) * (2 * rest - 1);
};

/* Build the read of one race.
     timeline   the race's timeline (desk.js buildTimeline)
     pair       [first, second]: the two candidates the estimate is about (the two who finish on top)
     direction  how the first candidate's voters differ from the second's by kind of ballot: 1 for a Democrat
                against a Republican, −1 the other way round, 0 for no difference (see directionOf)
     places     [{ times, curves, votes, lastCount, release, shares, strength, expected }] the counties of a
                statewide race, or the one district of a district race:
                  times, curves, votes, lastCount   as in the timeline's sources
                  release, shares                   the place's plan by kind of ballot
                  strength                          how wide a desk expects the gap between kinds to be there
                  expected                          the place's expected final margin for the pair before any
                                                    vote (benchmark plus polls), or null: the polls alone
     lean       { typical: [per kind], actual: [per kind], lateSpread } the parties' leanings by kind of ballot,
                as log-odds: in a typical year, and tonight – and how far the last ballots' leaning can
                be from the typical, as a standard error
     known      time → how much of tonight's pattern has shown itself by then (0–1)
     prior      the pre-election expectation of the pair's final margin (a share of all votes)
     options    see DEFAULTS
   Returns { margin, sigma, counted } (Float32Arrays over the timeline's entries): the estimated final margin of
   the first candidate over the second, its standard error, and the share of the vote counted. */
const buildRead = ({ timeline, pair, direction, places, lean, known, prior, options }) => {
    const settings = Object.assign({}, DEFAULTS, options || {});
    const count = timeline.times.length;
    const margin = new Float32Array(count);
    const sigma = new Float32Array(count);
    const share = new Float32Array(count);
    const first = pair[0], second = pair[1];
    const total = timeline.total;
    for(let i = 0; i < count; i += 1) {
        const board = timeline.reported[i];
        let all = 0;
        for(let c = 0; c < board.length; c += 1) all += board[c];
        share[i] = total > 0 ? clamp(all / total, 0, 1) : 0;
    }
    const doneIndex = Number.isInteger(timeline.doneIndex) ? timeline.doneIndex : count - 1;
    const expected = Number.isFinite(prior) ? prior : 0;
    const boardMargin = index => {
        const board = timeline.reported[index];
        let all = 0;
        for(let c = 0; c < board.length; c += 1) all += board[c];
        return all > 0 ? (board[first] - board[second]) / all : expected;
    };
    if(!(total > 0) || !Array.isArray(places) || !places.length) {
        for(let i = 0; i < count; i += 1) { margin[i] = boardMargin(i); sigma[i] = i >= doneIndex ? 0 : settings.priorSigma; }
        return { margin, sigma, counted: share };
    }

    /* ---- what does not change during the night ---- */
    const size = places.length;
    const totals = new Float64Array(size);
    let allVotes = 0;
    places.forEach((place, c) => { let sum = 0; for(let k = 0; k < place.votes.length; k += 1) sum += Math.max(0, place.votes[k] || 0); totals[c] = sum; allVotes += sum; });
    if(!(allVotes > 0)) allVotes = 1;
    const weight = new Float64Array(size);
    const base = new Float64Array(size);
    let lateAll = 0;
    places.forEach((place, c) => {
        weight[c] = totals[c] / allVotes;
        base[c] = clamp(Number.isFinite(place.expected) ? place.expected : expected, -1, 1);
        lateAll += totals[c] * Math.max(0, place.shares[3]);
    });
    const typical = lean && Array.isArray(lean.typical) ? lean.typical : [0, 0, 0, 0];
    const actual = lean && Array.isArray(lean.actual) ? lean.actual : typical;
    const lateSpread = lean && Number.isFinite(lean.lateSpread) ? Math.max(0.05, lean.lateSpread) : 0.4;

    /* ---- the state of the count ---- */
    const step = new Int32Array(size);
    const fraction = new Float64Array(size);                    // share of the place's vote counted
    const leadIn = new Float64Array(size);                      // the first candidate's lead among the votes counted there
    const votesIn = new Float64Array(size);                     // all votes counted there
    /* Three projections of every place: as believed, with a wider gap between kinds of ballot, and with the
       last ballots breaking harder. The spread between them is what the desk admits it does not know. */
    const lead = [new Float64Array(size), new Float64Array(size), new Float64Array(size)];
    const skew = new Float64Array(size);                        // how far a place's projection may be out because of which precincts are in
    const counted = [0, 0, 0];
    const pull = [0, 0, 0, 0];
    let belief = null;                                         // the leanings believed at this moment
    let epoch = -1;
    let wider = 0, earlier = 0;                                // what is not known about them, at this moment
    let shown = 0;                                             // how far the returns themselves show the gap (0–1)
    const quirk = size === 1 ? settings.aloneQuirk : settings.stateQuirk;
    const project = c => {
        const place = places[c];
        const k = step[c];
        let all = 0;
        for(let cand = 0; cand < place.votes.length; cand += 1) all += Math.max(0, place.votes[cand] || 0) * place.curves[cand][k];
        counted[0] = Math.max(0, place.votes[first] || 0) * place.curves[first][k];
        counted[1] = Math.max(0, place.votes[second] || 0) * place.curves[second][k];
        counted[2] = all;
        fraction[c] = totals[c] > 0 ? clamp(all / totals[c], 0, 1) : 0;
        leadIn[c] = counted[0] - counted[1];
        votesIn[c] = all;
        const finished = Number.isInteger(place.lastCount) && k >= place.lastCount;
        skew[c] = 0;
        if(finished || !(all > 0)) {
            const value = counted[0] - counted[1];
            lead[0][c] = value; lead[1][c] = value; lead[2][c] = value;
            if(finished) fraction[c] = 1;
            return;
        }
        /* How wide the gap is taken to be here: as expected of the place, until returns that hold both kinds
           of ballot show what it is tonight. */
        const usual = Number.isFinite(place.strength) ? place.strength : 1;
        const strength = direction * (usual + shown * ((Number.isFinite(place.actual) ? place.actual : usual) - usual));
        const release = place.release[Math.min(k, place.release.length - 1)];
        /* What the partly counted kinds of ballot may be hiding. The place is taken to be like what it has
           counted, so a kind counts here for as much as it weighs among the counted ballots. */
        let inWeight = 0;
        for(let m = 0; m < 4; m += 1) inWeight += Math.max(0, place.shares[m]) * clamp(release[m], 0, 1);
        if(inWeight > 0) {
            let sum = 0;
            for(let m = 0; m < 4; m += 1) {
                const done = clamp(release[m], 0, 1);
                if(done <= 0 || done >= 1) continue;
                const voice = Math.max(0, place.shares[m]) * done / inWeight;
                const missing = Math.min(settings.skewCap, -Math.log(done));
                sum += voice * voice * missing * missing;
            }
            skew[c] = (Number.isFinite(place.uneven) ? settings.skewShare * Math.max(0, place.uneven) : settings.kindSkew) * Math.sqrt(sum);
        }
        for(let m = 0; m < 4; m += 1) pull[m] = strength * belief[m];
        lead[0][c] = projectPlace(counted, totals[c], release, place.shares, pull);
        /* … one standard error further apart than believed, in every way they can be … */
        const push = strength >= 0 ? quirk : -quirk;
        for(let m = 0; m < 4; m += 1) pull[m] = strength * ((1 + wider) * belief[m] + (m === 0 ? earlier : 0)) + (m === 2 ? 0 : push);
        lead[1][c] = projectPlace(counted, totals[c], release, place.shares, pull);
        for(let m = 0; m < 4; m += 1) pull[m] = strength * (m === 3 ? belief[m] + lateSpread : belief[m]);
        lead[2][c] = projectPlace(counted, totals[c], release, place.shares, pull);
    };
    const trustAt = settings.countyTrust;
    const ownSigma = settings.ownSigma;
    const priorVar = settings.priorSigma * settings.priorSigma;
    /* Where the expectation has the race as a whole (the polls; the benchmarks only say how the counties
       differ from one another). */
    let level = 0;
    for(let c = 0; c < size; c += 1) level += weight[c] * base[c];
    /* How far the returns show the gap between kinds of ballot in a place: nothing until a good part of its
       early or mail ballots AND of its Election Day ballots are in. */
    const showsGap = (place, row) => {
        const before = Math.max(0, place.shares[0]) + Math.max(0, place.shares[1]);
        const day = Math.max(0, place.shares[2]);
        if(before < 0.03 || day < 0.03) return 0;
        const beforeIn = (Math.max(0, place.shares[0]) * clamp(row[0], 0, 1) + Math.max(0, place.shares[1]) * clamp(row[1], 0, 1)) / before;
        return Math.min(clamp(beforeIn / 0.5, 0, 1), clamp(clamp(row[2], 0, 1) / 0.2, 0, 1));
    };
    /* A statewide timeline has an entry every time any county reports. Most of
       the others still have the same release and the same next report. */
    const next = new Float64Array(size);
    const late = new Float64Array(size);
    const gap = new Float64Array(size);
    const moved = [];
    const advance = (c, until) => {
        const place = places[c], times = place.times;
        let k = step[c];
        while(k + 1 < times.length && times[k + 1] <= until) k += 1;
        if(k !== step[c]) { step[c] = k; moved.push(c); }
        next[c] = k + 1 < times.length ? times[k + 1] : Infinity;
        const row = place.release[Math.min(k, place.release.length - 1)];
        late[c] = totals[c] * Math.max(0, place.shares[3]) * clamp(row[3], 0, 1);
        gap[c] = weight[c] * showsGap(place, row);
    };
    /* A county's weight in each projection, and its contribution to the
       uncertainty, change only on its own reports or a new statewide read. */
    const column = () => size > 1 ? new Float64Array(size) : null;
    const voice = column(), alonePart = column(), ownPart = column(), localPart = column();
    const aheadPart = column(), widePart = column(), latePart = column();
    const firm = column(), wideFirm = column(), lateFirm = column(), doubtShare = column(), ballotsLeft = column();
    const update = c => {
        project(c);
        if(size === 1) return;
        const f = fraction[c], w = weight[c], total = totals[c];
        const rest = w * (1 - f);
        const partial = f > 0 && f < 1;
        const part = partial ? rest * f / (f + trustAt) : 0;
        const v = f > 0 && total > 0 ? w * f : 0;
        const off = partial && total > 0 && wider > 1e-6 && shown < 1
            ? v / (f + trustAt) * (lead[1][c] - lead[0][c]) / total / wider * settings.countyGap * (1 - 0.75 * shown) : 0;
        voice[c] = v;
        alonePart[c] = rest * rest;
        ownPart[c] = part * part;
        localPart[c] = off * off;
        aheadPart[c] = v ? v * (lead[0][c] / total - base[c]) : 0;
        widePart[c] = v ? v * (lead[1][c] / total - base[c]) : 0;
        latePart[c] = v ? v * (lead[2][c] / total - base[c]) : 0;
        if(!(f > 0) || !(total > 0)) return;
        // Counted votes are fixed. Split the remainder between the
        // county's own returns and its benchmark plus the state swing.
        const trust = f >= 1 ? 1 : f / (f + trustAt);
        const votes = leadIn[c];
        firm[c] = votes + trust * (lead[0][c] - votes);
        wideFirm[c] = votes + trust * (lead[1][c] - votes);
        lateFirm[c] = votes + trust * (lead[2][c] - votes);
        doubtShare[c] = 1 - trust;
        ballotsLeft[c] = Math.max(0, total - votesIn[c]);
    };
    for(let i = 0; i < count; i += 1) {
        if(i >= doneIndex) {
            /* The counting is over: the estimate is the board (what a canvass or a recount will do to it is
               not for an estimate to say). */
            margin[i] = boardMargin(i);
            sigma[i] = 0;
            continue;
        }
        const time = timeline.times[i];
        /* Where every place has got to. */
        const until = time + 1e-9;
        moved.length = 0;
        let lateIn = 0, showing = 0;
        for(let c = 0; c < size; c += 1) {
            if(i === 0 || next[c] <= until) advance(c, until);
            lateIn += late[c];
            showing += gap[c];
        }
        /* What is believed about the kinds of ballot at this moment: a typical year, corrected by as much of
           tonight's pattern as the country's count has shown, and – for the last ballots – by as many of
           them as this state has counted. */
        const seen = clamp(Number(typeof known === "function" ? known(time) : 0) || 0, 0, 1);
        const lateSeen = lateAll > 0 ? clamp(lateIn / lateAll, 0, 1) : 1;
        const shownNow = size === 1 ? showing : clamp(showing / settings.gapShown, 0, 1);
        const stage = (Math.round(seen * 8) * 16 + Math.round(lateSeen * 6)) * 16 + Math.round(shownNow * 8);
        if(stage !== epoch) {
            epoch = stage;
            const a = Math.round(seen * 8) / 8, b = Math.round(lateSeen * 6) / 6;
            shown = Math.round(shownNow * 8) / 8;
            /* The night's pattern is known as far as the country has shown it – or this state has. */
            const told = Math.max(a, 0.9 * shown);
            belief = [typical[0] + told * (actual[0] - typical[0]), typical[1] + told * (actual[1] - typical[1]), typical[2] + told * (actual[2] - typical[2]), typical[3] + Math.max(a * 0.5, b) * (actual[3] - typical[3])];
            wider = Math.hypot(settings.gapDoubt * (1 - 0.9 * told), size === 1 ? settings.aloneDoubt : settings.stateDoubt) * (1 - 0.75 * shown);
            earlier = settings.earlyDoubt * (1 - 0.9 * told);
            for(let c = 0; c < size; c += 1) update(c);
        } else for(let k = 0; k < moved.length; k += 1) update(moved[k]);

        if(timeline.suspect && timeline.suspect[i] && i > 0) {
            /* Figures that look wrong are not believed until they have been checked. */
            margin[i] = margin[i - 1];
            sigma[i] = sigma[i - 1];
            continue;
        }
        if(size === 1) {
            /* A race counted in one place has nothing but its own returns to set against what was expected of
               it. The two are weighed by how far each may be out: the expectation by its usual error; the
               projection from the returns by what the kinds of ballot may do differently from what is
               believed, by which precincts happen to be in, and by whatever else the rest of the place may
               do. (Not "what is counted is counted, and the rest as expected": precincts that report first
               are a sample that leans one way, and the rest of their kind leans the other.) */
            if(!(totals[0] > 0) || !(fraction[0] > 0)) { margin[i] = clamp(base[0], -1, 1); sigma[i] = Math.max(settings.floor, settings.priorSigma); continue; }
            const projected = lead[0][0] / totals[0];
            if(fraction[0] >= 1) { margin[i] = clamp(projected, -1, 1); sigma[i] = settings.floor; continue; }
            const wide = (lead[1][0] - lead[0][0]) / totals[0];
            const late = (lead[2][0] - lead[0][0]) / totals[0] * (1 - lateSeen) * settings.lateWeight * Math.sqrt(1 + wider * wider);
            const rest = settings.aloneSigma * (1 - fraction[0]);
            const doubt = skew[0] * skew[0] + wide * wide + late * late + rest * rest;
            margin[i] = clamp(base[0] + priorVar / (priorVar + doubt) * (projected - base[0]), -1, 1);
            sigma[i] = Math.max(settings.floor, Math.sqrt(priorVar * doubt / (priorVar + doubt)));
            continue;
        }
        /* All three projections use the same county weights, turnout and trust.
           Sum them together, in county order, so each desk sees exactly the same
           numbers even in a close race. */
        let in_ = 0, alone = 0, own = 0, local = 0;
        let ahead = 0, wideAhead = 0, lateAhead = 0;
        for(let c = 0; c < size; c += 1) {
            in_ += voice[c];
            ahead += aheadPart[c];
            wideAhead += widePart[c];
            lateAhead += latePart[c];
            alone += alonePart[c];
            own += ownPart[c];
            local += localPart[c];
        }
        if(!(in_ > 0)) { margin[i] = clamp(level, -1, 1); sigma[i] = Math.max(settings.floor, settings.priorSigma); continue; }
        const out = Math.max(0, 1 - in_);
        /* A county that has yet to report starts at its benchmark plus the
           swing elsewhere. As returns come in, give its own vote more say. */
        const swing = ahead / in_, wideSwing = wideAhead / in_, lateSwing = lateAhead / in_;
        let estimate = 0, wideEstimate = 0, lateEstimate = 0;
        for(let c = 0; c < size; c += 1) {
            const total = totals[c], w = weight[c];
            if(!(total > 0)) continue;
            const fallback = clamp(base[c] + swing, -1, 1);
            const wideFallback = clamp(base[c] + wideSwing, -1, 1);
            const lateFallback = clamp(base[c] + lateSwing, -1, 1);
            if(!(fraction[c] > 0)) {
                estimate += w * fallback;
                wideEstimate += w * wideFallback;
                lateEstimate += w * lateFallback;
                continue;
            }
            const doubt = doubtShare[c], rest = ballotsLeft[c];
            estimate += w * (firm[c] + doubt * fallback * rest) / total;
            wideEstimate += w * (wideFirm[c] + doubt * wideFallback * rest) / total;
            lateEstimate += w * (lateFirm[c] + doubt * lateFallback * rest) / total;
        }
        const apart = wideEstimate - estimate;
        const later = (lateEstimate - estimate) * (1 - lateSeen) * settings.lateWeight * Math.sqrt(1 + wider * wider);
        /* How far out the count's own account of the race may be: the little it has to go on while few votes
           are in, what each county and each group of counties may do on its own, and how the kinds of ballot
           differ tonight. The estimate is that account and the expectation, each given its say by how far it
           may be out – so a first report that is all one kind of ballot, read through a gap nobody has seen
           yet, does not carry the estimate off. */
        const doubt = priorVar * settings.priorWeight / in_ * out * out
            + settings.countySigma * settings.countySigma * alone + settings.regionSigma * settings.regionSigma * out * out
            + ownSigma * ownSigma * own
            + apart * apart + later * later + local;
        margin[i] = clamp(level + priorVar / (priorVar + doubt) * (estimate - level), -1, 1);
        sigma[i] = Math.max(settings.floor, Math.sqrt(priorVar * doubt / (priorVar + doubt)));
    }
    return { margin, sigma, counted: share };
};

/* How the first candidate's voters differ from the second's by kind of ballot: 1 for a Democrat against a
   Republican, −1 for the reverse, in between for independents who lean one way, 0 for two of the same side.
   `sides` are { bloc: "D" | "R" | "O", lean: "D" | "R" | "" } as game/night.js gives them. */
const directionOf = (firstSide, secondSide) => {
    const value = side => (!side ? 0 : side.bloc === "D" ? 1 : side.bloc === "R" ? -1 : side.lean === "D" ? 0.35 : side.lean === "R" ? -0.35 : 0);
    return (value(firstSide) - value(secondSide)) / 2;
};

/* The chance that the first candidate wins, for an estimate and its standard error. */
const chanceOf = (margin, sigma) => {
    if(!(sigma > 0)) return margin > 0 ? 1 : margin < 0 ? 0 : 0.5;
    /* Normal distribution function (Abramowitz & Stegun 26.2.17). */
    const z = margin / sigma;
    const t = 1 / (1 + 0.2316419 * Math.abs(z));
    const tail = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI) * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return z >= 0 ? 1 - tail : tail;
};

/* The uncertainty to put in front of a reader. The desks work with `sigma`, which allows for the rare night
   on which everything about the uncounted vote is unusual at once. Measured over thousands of simulated races
   (in worlds with and without early voting), the range that holds the result nineteen times in twenty is
   narrower than that once returns are in: all of it before the count, when the only error is the
   expectation's own, about four fifths of it with a tenth of the vote counted, and about half at the end.
     counted – share of the race's vote counted · single – the race is counted in one place (a district) */
const SHOWN = {
    state: [[0, 1], [0.03, 0.9], [0.1, 0.82], [0.35, 0.72], [0.7, 0.6], [1, 0.52]],
    single: [[0, 1], [0.03, 0.92], [0.1, 0.87], [0.35, 0.78], [0.7, 0.62], [1, 0.45]]
};
const shownSigma = (sigma, counted, single) => {
    const share = clamp(Number(counted) || 0, 0, 1);
    const table = single ? SHOWN.single : SHOWN.state;
    let factor = table[table.length - 1][1];
    for(let k = 1; k < table.length; k += 1) {
        if(share <= table[k][0]) {
            const from = table[k - 1], to = table[k];
            factor = from[1] + (to[1] - from[1]) * (share - from[0]) / (to[0] - from[0]);
            break;
        }
    }
    return sigma * factor;
};

module.exports = { DEFAULTS, moodKnown, solveBase, projectPlace, buildRead, directionOf, chanceOf, shownSigma };
