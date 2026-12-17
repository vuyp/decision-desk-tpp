/* Decision Desk – engine/desk.js
   The decision desk: when is a race called, and how is an uncalled race described?

   The base game projects a winner from the lead on the board alone. That falls apart once ballots arrive in
   an order that favours one side: a candidate can lead by 15 points with a third of the vote in and still be
   headed for defeat. A real desk asks a different question – given what is still OUT, can the trailing
   candidate realistically catch up? – and that is the rule used here.

   On its own, the rule here knows the final result (the game computed it before the night began) and models
   how soon a careful desk could have been sure of it. Given a desk's own reading of the race (estimate.js,
   desks.js) it goes by that reading instead – and a desk that reads a race wrong can call it wrong, and has
   to take the call back.

   Pure functions; nothing here touches the game. */

"use strict";

/* Calibration. With these numbers a race is called, roughly:
       final margin 22+ pts → the moment polls close        17–22 pts → on the first tenth of the vote
       9 pts → about 60% counted                             5–6 pts → about 85% counted
       3 pts → about 92% counted                             1 pt    → about 97% counted
       under 0.5 pt → only when the count is complete
   which is close to how the major U.S. desks have behaved in recent cycles. (In 2026 Georgia's Senate race,
   won by 18 points, was called within the hour after the polls closed and North Carolina's, won by 20,
   minutes after its first results were posted – neither on the stroke of poll close.)
   These are the plain rule's numbers: what the game's flag goes by in a race the desk it follows does not
   cover (a legislature, when the game follows a network). The desks themselves (desks.js) each bring their
   own confidence, closeSigma, recountMargin, trailingMinCounted and recountSafe, and are readier to call a
   race as the polls close. */
const DEFAULTS = {
    /* Pre-election uncertainty about a race's final margin (a 6.5-point standard error, roughly what
       polls manage) once there are real votes to check it against. */
    priorSigma: 0.065,
    /* The same before a single vote is in: a desk calls a race the moment polls close only if it is safer
       than CONFIDENCE × this. The first tenth of the vote brings it down to priorSigma. */
    closeSigma: 0.085,
    /* A desk with an estimate of the race (estimate.js) knows how far out the expectation it starts from may
       be – and before a vote is counted allows for this many times that, on top of closeSigma: an
       expectation is not a count. A race polled thirty times is called at poll close on a lead that a race
       nobody polled is not. (On 3 November 2026 the AP called Pennsylvania's race for governor, Massachusetts'
       and Virginia's for the Senate within a minute or two of poll close; by 8 o'clock, when nine states
       with 79 House seats between them had been closed for half an hour or more, it had called 26 seats.) */
    closeDoubt: 2.3,
    /* priorSigma is what a desk allows for while it counts a race it knew no better than most going in. One
       it knew better – polled often, and the polls agreeing – it counts with less: this, together with
       closeDoubt times the expectation's own error (never more than priorSigma). With the game's polls at
       their best (an average good to a point and a half) that is three quarters of the usual patience, so a
       thirteen-point race that just missed being called as the polls closed is called on its first tenth of
       the vote, not on its fourth. */
    easeSigma: 0.034,
    /* Extra uncertainty, per uncounted ballot, that builds as the count goes on: the last ballots counted
       (big cities, mail, provisionals) look less and less like the ones already on the board. */
    lateSigma: 0.085,
    /* Standard errors of cushion required before calling (2.6 ≈ 99.5% sure). */
    confidence: 2.6,
    /* Inside this final margin the race is in recount territory: not called until the count is complete. */
    recountMargin: 0.005,
    /* A candidate who is BEHIND on the board is only called once this much is counted. */
    trailingMinCounted: 0.6,
    /* A race that is going to a recount is still called once the canvass is in if the lead is at least this
       share of the vote: no recount has ever moved a statewide margin that far (the Associated Press called
       Pennsylvania's Senate race of 2024 at 0.2% with a recount still to come, and held back on Florida's of
       2018 at 0.15%). Inside it, the desk waits for the recount to finish. */
    recountSafe: 0.002,
    /* A rule some desks keep for small races, off unless a desk brings it (desks.js: seatMargin, seatVotes):
       no call during the count while the race is expected to end inside this share of the vote, or this many
       votes. */
    holdMargin: 0,
    holdVotes: 0,
    /* How far a candidate's share of the vote still to be counted may differ from their share of the vote
       already in (one standard error), for the questions a margin does not answer: will the leader of a
       primary clear the state's threshold and win outright, or is it a runoff? In a field of several
       candidates each has a home ground, and the share on the board moves as other parts of the state report. */
    shareSigma: 0.07
};

/* Merge every source's steps into one sweep of the race.
     sources: [{ times: [k], curves: [cand][k], votes: [cand], lastCount, dirty, reports }]   (a county, or a whole district)
       lastCount – the source's last counting step (later steps belong to the canvass and recounts; default: its last)
       dirty     – a step whose figures are a mistake that the next step corrects (-1 or absent: none)
       reports   – steps after the count that are reports on this race (a county's part in its recount, say):
                   they are entries of the timeline even when they change nothing
     marks: optional moments that are entries of the timeline whatever is reported then (the closing of the
            last polls in a state that closes in two steps)
   Returns { times: [n], reported: [n][cand], total, final: [cand], doneIndex, suspect: [n] } with reported[i] =
   votes on the board once the clock has passed times[i]. times[0] = start with nothing reported. doneIndex is
   the first entry at which every source has finished counting; suspect[i] is true while some source's figures
   are a mistake waiting to be corrected. */
const buildTimeline = (start, candidateCount, sources, marks) => {
    const events = [];
    (Array.isArray(marks) ? marks : []).forEach(time => { if(Number.isFinite(time) && time > start) events.push({ t: time, delta: new Array(candidateCount).fill(0), done: 0, suspect: 0 }); });
    const final = new Array(candidateCount).fill(0);
    let counting = 0;
    sources.forEach(source => {
        for(let c = 0; c < candidateCount; c += 1) final[c] += Math.max(0, source.votes[c] || 0);
        const lastCount = Number.isInteger(source.lastCount) ? Math.min(source.lastCount, source.times.length - 1) : source.times.length - 1;
        const dirty = Number.isInteger(source.dirty) ? source.dirty : -1;
        if(lastCount >= 1) counting += 1;
        for(let k = 1; k < source.times.length; k += 1) {
            let any = false;
            const delta = new Array(candidateCount);
            for(let c = 0; c < candidateCount; c += 1) {
                const votes = Math.max(0, source.votes[c] || 0);
                delta[c] = votes * (source.curves[c][k] - source.curves[c][k - 1]);
                if(delta[c] !== 0) any = true;
            }
            const done = k === lastCount ? 1 : 0;
            const suspect = dirty >= 1 ? (k === dirty ? 1 : k === dirty + 1 ? -1 : 0) : 0;
            if(any || done || suspect || (Array.isArray(source.reports) && source.reports.includes(k))) events.push({ t: source.times[k], delta, done, suspect });
        }
    });
    events.sort((a, b) => a.t - b.t);
    const times = [start];
    const reported = [new Array(candidateCount).fill(0)];
    const suspect = [false];
    const running = new Array(candidateCount).fill(0);
    let wrong = 0;
    let doneIndex = counting === 0 ? 0 : -1;
    events.forEach(event => {
        for(let c = 0; c < candidateCount; c += 1) running[c] += event.delta[c];
        wrong += event.suspect;
        counting -= event.done;
        /* Reports that surface at the very same moment are one entry; anything later is its own, so that the
           board at any time is exactly what the game is showing then. */
        if(event.t - times[times.length - 1] < 1e-9 && times.length > 1) { reported[reported.length - 1] = running.slice(); suspect[suspect.length - 1] = wrong > 0; }
        else { times.push(event.t); reported.push(running.slice()); suspect.push(wrong > 0); }
        if(doneIndex === -1 && counting <= 0) doneIndex = times.length - 1;
    });
    if(doneIndex === -1) doneIndex = times.length - 1;
    const total = final.reduce((sum, value) => sum + value, 0);
    return { times, reported, total, final, doneIndex, suspect };
};

/* What the game itself puts on the board for a set of reported votes. In a statewide race – drawn as the sum of
   its counties – a candidate who is fewer than ten votes short of their final total is shown at it (found by
   experiment); everything else is shown as it is. The plan sees to it that this only ever matters in the last
   moments of a count (see aftermath.js). */
const GAME_SNAP = 10;
const displayed = (race, reported) => {
    if(!race.countySources || race.rankedChoice) return reported;
    return reported.map((value, c) => {
        const final = race.timeline.final[c];
        return final > value && final - Math.round(value) < GAME_SNAP ? final : value;
    });
};

/* Position in a timeline for a clock time (last entry whose time has passed). */
const indexAt = (timeline, time) => {
    let low = 0;
    let high = timeline.times.length - 1;
    if(time <= timeline.times[0]) return 0;
    while(low < high) {
        const mid = (low + high + 1) >> 1;
        if(time > timeline.times[mid]) low = mid;
        else high = mid - 1;
    }
    return low;
};

/* How uncertain the desk still is about the final margin with `counted` of the vote in.
   `gap` is how differently the uncounted ballots lean from the counted ones: when what is out looks nothing
   like what is in (a pile of mail ballots, a big city still silent) a desk waits longer. */
const marginUncertainty = (counted, gap, options) => {
    /* Before a vote is counted a desk goes by what it knew going in (`openSigma`: closeSigma together with
       what the race's own expectation may be out by, where the desk has one). */
    const open = Number.isFinite(options.openSigma) ? options.openSigma : Number.isFinite(options.closeSigma) ? options.closeSigma : options.priorSigma;
    if(!(counted > 0)) return open;
    const wariness = 1 + Math.min(1, Math.abs(gap) / 0.4);
    const atClose = Math.max(options.priorSigma, open);
    const prior = options.priorSigma + (atClose - options.priorSigma) * Math.max(0, 1 - counted / 0.1);
    return (1 - counted) * (prior + options.lateSigma * counted * counted * wariness);
};

/* A desk that has had to take a call back wants this much more cushion before it calls the race again. */
const BURNT = 1.5;

/* ---------- questions other than "who wins" ----------

   Some contests do not end with a winner on the night. Where a state requires a majority (or 30%, or 35%), a
   primary – and in Georgia a general election – that nobody wins outright goes to a runoff between the top
   two; in a top-two primary the first two go on to November whatever their shares. And a win in such a state
   is only a win if the leader also clears the threshold. A desk answers these the way the AP does: it says
   who advances once that is beyond what the uncounted vote could change, one question at a time –

     order     the last candidate to advance stays ahead of the first who does not;
     share     the leader's share ends above the threshold (an outright win) or below it (a runoff).

   Both are read off the board: in a primary the kinds of ballot do not lean one candidate's way as they do
   between the parties, so the board is the estimate. Each question is settled from the first report after
   which its answer never again comes into doubt (the plan knows the rest of the count; a desk that waited
   for certainty of this kind would have called it then). No call of this kind is ever taken back. */
/* When a round of a ranked-choice tabulation is published (round 0 is the count of first choices itself). */
const roundTime = (ranked, round) => (ranked && round > 0 && Array.isArray(ranked.marks) && Array.isArray(ranked.clock) ? ranked.clock[ranked.marks[Math.min(round, ranked.marks.length) - 1]] : NaN);
const countedAt = (timeline, index) => {
    const board = timeline.reported[index];
    let sum = 0;
    for(let c = 0; c < board.length; c += 1) sum += board[c];
    return sum;
};
/* What a call quotes is the count as it stood when the call was made public: a few minutes after the desk
   was sure, where the count was still going. (A call made as the polls closed says what was in then.) */
const quote = (analysis, timeline) => {
    const total = Number(timeline.total) || 0;
    const share = time => (total > 0 ? Math.max(0, Math.min(1, countedAt(timeline, indexAt(timeline, time + 1e-6)) / total)) : 0);
    if(Number.isInteger(analysis.callIndex) && !analysis.calledAtClose && analysis.lag > 0) analysis.callCounted = share(analysis.callTime);
    if(analysis.wrong && analysis.wrong.index > 0 && analysis.wrong.lag > 0) analysis.wrong.counted = share(analysis.wrong.time);
    return analysis;
};
/* Is candidate `a` ahead of `b` for good at entry `index`, as far as a desk with `need` standard errors of
   patience could say? */
const orderSafe = (timeline, index, a, b, need, options) => {
    const board = timeline.reported[index];
    const votes = countedAt(timeline, index);
    if(!(votes > 0) || (timeline.suspect && timeline.suspect[index])) return false;
    const out = Math.max(0, timeline.total - votes);
    if(board[a] > board[b] + out) return true;
    const counted = Math.min(1, votes / timeline.total);
    return (board[a] - board[b]) / votes >= need * marginUncertainty(counted, 0, options);
};
/* Will candidate `cand` end above (`above`) or below the share `threshold`? Before a vote is in a desk can
   only say so of a share it expects to be far from the line. */
const shareSafe = (timeline, index, cand, threshold, above, need, options) => {
    const total = timeline.total;
    if(!(total > 0)) return true;
    const board = timeline.reported[index];
    const votes = countedAt(timeline, index);
    const sign = above ? 1 : -1;
    if(!(votes > 0)) return sign * (timeline.final[cand] / total - threshold) >= need * 0.5 * (Number.isFinite(options.openSigma) ? options.openSigma : options.closeSigma);
    if(timeline.suspect && timeline.suspect[index]) return false;
    const out = Math.max(0, total - votes);
    if(above ? board[cand] >= threshold * total : board[cand] + out < threshold * total) return true;
    const counted = Math.min(1, votes / total);
    return sign * (board[cand] / votes - threshold) >= need * (1 - counted) * options.shareSigma;
};
/* The first entry from which a test holds to the end of the count (never before `opens`). */
const settledFrom = (timeline, opens, test) => {
    const last = timeline.times.length - 1;
    let from = last;
    for(let i = last - 1; i >= opens; i -= 1) {
        if(!test(i)) break;
        from = i;
    }
    return from;
};
const leadChangesOf = timeline => {
    const out = [];
    let leader = -1;
    for(let i = 0; i < timeline.times.length; i += 1) {
        const board = timeline.reported[i];
        const votes = countedAt(timeline, i);
        const counted = timeline.total > 0 ? votes / timeline.total : 0;
        if(counted < 0.02 || (timeline.suspect && timeline.suspect[i])) continue;
        let top = 0;
        for(let c = 1; c < board.length; c += 1) if(board[c] > board[top]) top = c;
        if(top !== leader) {
            if(leader !== -1) out.push({ t: timeline.times[i], index: i, leader: top, counted });
            leader = top;
        }
    }
    return out;
};

/* Analyse a contest from which several candidates advance.
     race.advance = { slots: [candidate indexes that advance, most votes first], runoff (true when they go to
                      a runoff because nobody won outright), threshold (the share that would have won outright;
                      null where the top finishers advance whatever their shares) }
   Returns an analysis like analyseRace's, with kind: "advance" and advancing: the slots. `winner` and
   `runnerUp` are the first two of them (so the words for a race still to be called work as they stand). */
const analyseAdvance = (race, userOptions, view) => {
    const options = Object.assign({}, DEFAULTS, userOptions || {});
    const { timeline, start } = race;
    const total = timeline.total;
    const lag = view && Number.isFinite(view.lag) ? Math.max(0, view.lag) : 0;
    const need = options.confidence * (Number.isFinite(race.caution) ? race.caution : 1) * (view && Number.isFinite(view.caution) ? view.caution : 1);
    const order = timeline.final.map((votes, index) => index).sort((a, b) => timeline.final[b] - timeline.final[a]);
    const slots = race.advance.slots.filter(index => index >= 0 && index < order.length);
    const rest = order.filter(index => !slots.includes(index));
    const lastIndex = timeline.times.length - 1;
    const doneIndex = Number.isInteger(timeline.doneIndex) ? Math.min(timeline.doneIndex, lastIndex) : lastIndex;
    const opens = Number.isInteger(race.callFromIndex) ? Math.max(0, Math.min(race.callFromIndex, lastIndex)) : 0;
    const result = { kind: "advance", advancing: slots.slice(), runoff: Boolean(race.advance.runoff), winner: slots[0], runnerUp: slots.length > 1 ? slots[1] : -1,
        finalMargin: total > 0 && slots.length > 1 ? (timeline.final[slots[0]] - timeline.final[slots[1]]) / total : 1,
        callTime: start, callIndex: null, lag: 0, calledAtClose: false, callCounted: 0, callPhase: "count", callTrailing: false, trailsAfterCall: false, wrong: null,
        leadChanges: leadChangesOf(timeline) };
    if(!(total > 0) || !slots.length) return result;
    const tests = [];
    if(rest.length) tests.push(index => orderSafe(timeline, index, slots[slots.length - 1], rest[0], need, options));
    const threshold = Number(race.advance.threshold);
    if(result.runoff && Number.isFinite(threshold) && threshold > 0 && threshold < 1) tests.push(index => shareSafe(timeline, index, slots[0], threshold, false, need, options));
    /* (With nothing in doubt – two candidates, both through – it is said once there are votes to show for it.) */
    let index = tests.length ? Math.max(...tests.map(test => settledFrom(timeline, opens, test))) : opens;
    while(index < lastIndex && !(countedAt(timeline, index) > 0)) index += 1;
    result.callIndex = index;
    result.lag = index < doneIndex ? lag : 0;
    result.callTime = Math.max(start, timeline.times[index]) + result.lag;
    result.callCounted = Math.max(0, Math.min(1, countedAt(timeline, index) / total));
    result.callPhase = index < doneIndex ? "count" : index > doneIndex ? "canvass" : "count";
    return quote(result, timeline);
};

/* Analyse a ranked-choice race that nobody wins on first choices.
     race.ranked = { rounds, order, finalists, winner, leader, clock, marks }   (engine/ranked.js; clock[marks[r]]
                   is the moment the round after round r + 1 is published)
   A desk says two things of such a race. First that it goes to a tabulation: once it is beyond what the
   uncounted vote could change that nobody ends with a majority of first choices – and never on less than
   half the vote. Then the winner, when the last round is out: until then the ballots still to be passed on
   outnumber any lead (from 2018 to 2026 the AP called no such race in Alaska or Maine before its tabulation;
   Maine's second district of 2026 it called on the day of the count, a week after the loser conceded).
   Neither call is ever taken back.
   Returns an analysis like analyseRace's, with kind: "ranked" and
     tab: { index, time, lag, counted }      the call that the race goes to a tabulation */
const TAB_MIN_COUNTED = 0.5;
/* (Reading the last round off takes a desk a minute or two: no more, however slow it is otherwise.) */
const RANKED_LAG = 4;
const analyseRanked = (race, userOptions, view) => {
    const options = Object.assign({}, DEFAULTS, userOptions || {});
    const { timeline, ranked } = race;
    const total = timeline.total;
    const lag = view && Number.isFinite(view.lag) ? Math.max(0, view.lag) : 0;
    const need = options.confidence * (Number.isFinite(race.caution) ? race.caution : 1) * (view && Number.isFinite(view.caution) ? view.caution : 1);
    const lastIndex = timeline.times.length - 1;
    const doneIndex = Number.isInteger(timeline.doneIndex) ? Math.min(timeline.doneIndex, lastIndex) : lastIndex;
    const opens = Number.isInteger(race.callFromIndex) ? Math.max(0, Math.min(race.callFromIndex, lastIndex)) : 0;
    const last = ranked.rounds[ranked.rounds.length - 1];
    const winner = ranked.winner;
    const runnerUp = ranked.finalists.length > 1 ? ranked.finalists[1] : -1;
    const result = { kind: "ranked", winner, runnerUp, finalMargin: runnerUp !== -1 && last.total > 0 ? (last.votes[winner] - last.votes[runnerUp]) / last.total : 1,
        callTime: race.start, callIndex: lastIndex, lag: Math.min(RANKED_LAG, 0.4 + 0.12 * lag), calledAtClose: false, callCounted: 1, callPhase: "tabulation",
        callTrailing: ranked.leader !== winner, trailsAfterCall: ranked.leader !== winner, wrong: null, leadChanges: leadChangesOf(timeline),
        tab: { index: lastIndex, time: race.start, lag: 0, counted: 1 } };
    let index = total > 0 ? settledFrom(timeline, opens, at => timeline.final.every((votes, cand) => shareSafe(timeline, at, cand, 0.5, false, need, options))) : lastIndex;
    while(index < doneIndex && countedAt(timeline, index) < TAB_MIN_COUNTED * total) index += 1;
    result.tab.index = index;
    result.tab.lag = index < doneIndex ? lag : 0;
    return syncTimes(race, result);
};

/* Analyse one race.
     race = { start, timeline, caution, post }     caution: per-race multiplier on the desk's patience (≈1);
                                                 post: what follows the count (see aftermath.js), if anything
     view = how one desk sees the race (desks.js), optional:
              margin(index)  the desk's own estimate of the final margin of the winner over the runner-up at an
                             entry of the timeline (negative: it has the runner-up ahead). Left out, the desk
                             is taken to know the margin, and what is modelled is only how soon it could be sure.
              sigma(index)   how unsure that estimate is by its own account
              lag            clock units between its being sure and its saying so
              caution        a further multiplier on its patience
   While votes are being counted the desk goes by its estimate: it calls the candidate it has ahead once that
   lead is `confidence` standard errors clear of what the uncounted vote could still do – where a standard
   error is the desk's patience at that stage of a count, or the estimate's own uncertainty if that is larger.
   A desk whose estimate has the wrong candidate that far ahead calls the race wrong, and takes the call back
   when the estimate (or the board, or the end of the count) no longer lets it stand. Once the counting is
   over, what is still to come is the canvass and perhaps a recount, and the rule is a different one: the race
   is called as soon as the leader on the board is the candidate who will be certified and stays so – unless a
   recount is coming and the lead is inside what a recount has been known to move, in which case the desk waits
   for the recount. After the count no desk gets a race wrong.
   Returns {
     winner, runnerUp,        candidate indexes by final votes (runnerUp = -1 if unopposed)
     finalMargin,             winner's margin over the runner-up as a share of all votes
     callTime,                clock time of the call (for the winner: the one that stands)
     callIndex,               the timeline entry the call was made on (null if there was nothing to wait for)
     lag,                     how long after that entry the call was announced
     calledAtClose,           true if called the moment polls closed
     callCounted,             share of the vote counted when called
     callPhase,               "close" | "count" | "canvass" | "recount": what the call waited for
     callTrailing,            true if the winner was behind on the board when called
     trailsAfterCall,         true if the winner is behind on the board at any point from the call onwards
     wrong,                   null, or the call the desk had to take back: { index, time, cand (whom it called),
                              counted, retractIndex, retractTime }
     leadChanges: [{ t, index, leader, counted }]   every time the leader on the board changed (after 2% counted)
   } */
const analyseRace = (race, userOptions, view) => {
    const options = Object.assign({}, DEFAULTS, userOptions || {});
    const { timeline, start } = race;
    const read = view && typeof view.margin === "function" ? view.margin : null;
    const doubt = view && typeof view.sigma === "function" ? view.sigma : null;
    const lag = view && Number.isFinite(view.lag) ? Math.max(0, view.lag) : 0;
    /* How much of the vote the desk believes is in (it works from an estimate of the turnout), where that is
       not simply what is. */
    const believedIn = view && typeof view.seen === "function" ? view.seen : null;
    /* A call made as the polls close is ready beforehand, and still takes a desk a moment to put out. */
    const closeLag = view && Number.isFinite(view.closeLag) ? Math.max(0, view.closeLag) : 0;
    if(doubt) options.openSigma = Math.hypot(options.closeSigma, options.closeDoubt * Math.max(0, doubt(0)));
    /* A race whose expectation is better than the general run of them (it was polled, and polled well) is
       counted with the patience that earned: see easeSigma, and below. */
    const known = doubt ? Math.hypot(options.easeSigma, options.closeDoubt * Math.max(0, doubt(0))) : Infinity;
    const eased = known < options.priorSigma ? Object.assign({}, options, { priorSigma: known }) : null;
    const order = timeline.final.map((votes, index) => index).sort((a, b) => timeline.final[b] - timeline.final[a]);
    /* The winner is normally whoever has the most votes on the final board. Where the official result is
       decided by something the board does not show (ranked-choice transfers), the caller names the winner. */
    const winner = Number.isInteger(race.winner) && race.winner >= 0 && race.winner < order.length ? race.winner : order[0];
    const others = order.filter(index => index !== winner);
    const runnerUp = others.length ? others[0] : -1;
    const total = timeline.total;
    const result = { winner, runnerUp, finalMargin: 1, callTime: start, callIndex: null, lag: 0, calledAtClose: true, callCounted: 0, callPhase: "close",
        callTrailing: false, trailsAfterCall: false, wrong: null, leadChanges: [] };
    if(runnerUp === -1 || total <= 0) return result;                 // unopposed: nothing to wait for

    const finalMargin = (timeline.final[winner] - timeline.final[runnerUp]) / total;
    result.finalMargin = finalMargin;
    const need = options.confidence * (Number.isFinite(race.caution) ? race.caution : 1) * (view && Number.isFinite(view.caution) ? view.caution : 1);
    const lastIndex = timeline.times.length - 1;
    const doneIndex = Number.isInteger(timeline.doneIndex) ? Math.min(timeline.doneIndex, lastIndex) : lastIndex;
    const recount = race.post && race.post.recount && !race.post.recount.waived ? race.post.recount : null;
    /* Is the recount one a desk would wait for? Not if the count it starts from already has the winner ahead by
       more than a recount has been known to move – and a recount of a few counties moves a good deal less than
       one of them all. Otherwise the desk waits until the recount is over: it does not call a race half-way
       through one because the margin has crept up. */
    const safeMargin = recount ? options.recountSafe * (recount.scope === "partial" ? 0.35 : 1) : 0;
    let recountMatters = Boolean(recount);
    if(recount && Array.isArray(recount.canvassed) && runnerUp !== -1) {
        const started = recount.canvassed.reduce((sum, value) => sum + Math.max(0, value), 0);
        recountMatters = !(started > 0 && (recount.canvassed[winner] - recount.canvassed[runnerUp]) / started >= safeMargin);
    }
    /* From which entry on the eventual winner leads the board for good. */
    let stableFrom = lastIndex;
    for(let i = lastIndex; i >= 0; i -= 1) {
        const board = timeline.reported[i];
        if(!board.every((votes, c) => c === winner || board[winner] > votes)) break;
        stableFrom = i;
    }
    /* Nothing is called before the last polls that take part in the race have closed (pollhours.js): the
       entry at which they do is the race's poll closing, as far as a desk is concerned. */
    const opens = Number.isInteger(race.callFromIndex) ? Math.max(0, Math.min(race.callFromIndex, lastIndex)) : 0;
    let called = false;
    let mistaken = false;                 // a call for the runner-up is standing
    let burnt = false;                    // one has been taken back
    let leader = -1;
    for(let i = 0; i < timeline.times.length; i += 1) {
        const board = timeline.reported[i];
        const countedVotes = board.reduce((sum, value) => sum + value, 0);
        const counted = Math.max(0, Math.min(1, countedVotes / total));

        /* Lead changes, once there is enough on the board to mean something – and not on figures that are a
           mistake about to be corrected. */
        if(counted >= 0.02 && !(timeline.suspect && timeline.suspect[i])) {
            let top = 0;
            for(let c = 1; c < board.length; c += 1) if(board[c] > board[top]) top = c;
            if(top !== leader) {
                if(leader !== -1) result.leadChanges.push({ t: timeline.times[i], index: i, leader: top, counted });
                leader = top;
            }
        }
        if(called) {
            /* Called, and behind on the board all the same: every other candidate's votes can still pass the
               winner's until the ballots that decide it are counted. */
            if(countedVotes > 0 && board.some((votes, c) => c !== winner && votes > board[winner])) result.trailsAfterCall = true;
            continue;
        }

        const outVotes = Math.max(0, total - countedVotes);
        const boardMargin = countedVotes > 0 ? (board[winner] - board[runnerUp]) / countedVotes : 0;
        const counting = i < doneIndex && i < lastIndex && race.completeOnly !== true;
        const suspect = Boolean(timeline.suspect && timeline.suspect[i]);
        /* What the desk makes of the race at this moment, while it is being counted. */
        const believed = counting ? (read ? read(i) : finalMargin) : finalMargin;
        const believedOut = outVotes > 0 ? (believed * total - (board[winner] - board[runnerUp])) / outVotes : boardMargin;
        /* The desk's patience goes by how much it believes is counted: a turnout estimate that is too low
           makes a count look further on than it is. */
        const share = counting && believedIn && counted > 0 ? Math.max(0.0001, Math.min(0.999, believedIn(i))) : counted;
        const patience = counting ? marginUncertainty(share, counted > 0 ? believedOut - boardMargin : 0, options) : 0;
        /* (As the polls close there is no count to be patient about: the desk's patience then is its
           caution about calling a race unseen, the expectation's own error included – see closeDoubt.) */
        let sigma = patience;
        if(counting && doubt && countedVotes > 0) {
            /* With votes in, the desk's patience is that of any count in progress, or its estimate's own
               uncertainty if that is larger. One exception: where it went in knowing the race better than
               the general figure allows for, and its estimate is still at least as sure as it was then,
               its patience is the smaller one that knowledge earned (easeSigma). (Otherwise a well-polled
               race that just missed being called at poll close would wait for half its vote, while one
               that just made it did not.) */
            const own = Math.max(0, doubt(i));
            const allowed = eased && own <= doubt(0) ? marginUncertainty(share, believedOut - boardMargin, eased) : patience;
            sigma = Math.max(own, allowed);
        }

        if(mistaken) {
            /* The call for the wrong candidate stands until the desk can no longer believe in it: the board
               has turned, its own estimate has, or the count is in. */
            const turned = !counting || board[winner] > board[runnerUp] + outVotes || (!suspect && believed > -0.25 * need * sigma);
            if(!turned) continue;
            result.wrong.retractIndex = i;
            result.wrong.retractTime = timeline.times[i] + result.wrong.lag;
            mistaken = false;
            burnt = true;
        }

        let ready;
        let towards = winner;
        if(i >= lastIndex) ready = true;                              // certified: nothing left to wait for
        else if(i < opens) ready = false;                             // polls are still open somewhere
        else if(race.completeOnly === true) ready = false;
        else if(i >= doneIndex) {
            /* The counting is over: only the canvass and a recount can still move the board. */
            ready = i >= stableFrom && (!recount || (Array.isArray(recount.canvassed) ? !recountMatters : boardMargin >= safeMargin));
        } else {
            if(Math.abs(believed) < options.recountMargin) ready = false;
            else if(suspect) ready = false;                           // not on figures that are about to be corrected
            /* A desk's rule for small races (the AP's for a legislative seat): not while the count is on and
               the race looks like ending inside so many points, or so many votes. */
            else if((options.holdMargin > 0 && Math.abs(believed) < options.holdMargin) || (options.holdVotes > 0 && Math.abs(believed) * total < options.holdVotes)) ready = false;
            else {
                if(believed < 0) towards = runnerUp;
                const size = Math.abs(believed);
                const bar = need * (burnt ? BURNT : 1);
                ready = size >= bar * sigma;
                /* Calling a candidate who is losing on the board takes more of the vote and more cushion. */
                const onBoard = towards === winner ? boardMargin : -boardMargin;
                if(ready && counted > 0 && onBoard < 0) ready = share >= options.trailingMinCounted && size >= bar * 1.4 * sigma;
                /* Mathematically out of reach is always enough. */
                if(board[winner] > board[runnerUp] + outVotes) { ready = true; towards = winner; }
            }
        }
        if(ready && towards !== winner) {
            /* The desk calls the race for the candidate who is going to lose it. (Only once: a desk that has
               been burnt in a race does not go out on the same limb again.) */
            if(!result.wrong && !burnt) {
                result.wrong = { index: i, time: Math.max(start, timeline.times[i]) + (i > opens ? lag : closeLag), lag: i > opens ? lag : closeLag, cand: runnerUp, counted, retractIndex: null, retractTime: null };
                mistaken = true;
            }
            continue;
        }
        if(ready) {
            called = true;
            result.callIndex = i;
            /* It takes a desk a few minutes to put its name to a call made on a count in progress. At poll
               close the call is ready beforehand, and once the count is over there is nothing left to weigh. */
            result.lag = i === opens ? closeLag : i < doneIndex ? lag : 0;
            result.callTime = Math.max(start, timeline.times[i]) + result.lag;
            result.calledAtClose = i === opens;
            result.callCounted = counted;
            result.callPhase = i === opens ? "close" : i < doneIndex ? "count" : i >= lastIndex && recount ? "recount" : i > doneIndex ? "canvass" : "count";
            result.callTrailing = countedVotes > 0 && board.some((votes, c) => c !== winner && votes > board[winner]);
            result.trailsAfterCall = result.callTrailing;
        }
    }
    if(!called) {                                                    // cannot happen (the last entry is complete) but stay safe
        result.callIndex = timeline.times.length - 1;
        result.callTime = timeline.times[result.callIndex];
        result.calledAtClose = false;
        result.callCounted = 1;
    }
    /* Where a win has to clear a threshold (a primary in a runoff state, with three candidates or more), the
       desk also has to be sure of that: the race is called when both things are. */
    const line = race.outright ? Number(race.outright.threshold) : NaN;
    if(Number.isFinite(line) && line > 0 && line < 1 && timeline.final.length > 2) {
        const cleared = settledFrom(timeline, opens, index => shareSafe(timeline, index, winner, line, true, need, options));
        if(cleared > (Number.isInteger(result.callIndex) ? result.callIndex : opens)) {
            result.callIndex = cleared;
            result.lag = cleared === opens ? closeLag : cleared < doneIndex ? lag : 0;
            result.callTime = Math.max(start, timeline.times[cleared]) + result.lag;
            result.calledAtClose = cleared === opens;
            result.callCounted = Math.max(0, Math.min(1, countedAt(timeline, cleared) / total));
            result.callPhase = cleared === opens ? "close" : cleared < doneIndex ? "count" : cleared > doneIndex ? "canvass" : "count";
            const board = timeline.reported[cleared];
            result.callTrailing = countedAt(timeline, cleared) > 0 && board.some((votes, c) => c !== winner && votes > board[winner]);
            result.trailsAfterCall = result.callTrailing;
            if(result.wrong && result.wrong.retractTime > result.callTime) result.wrong.retractTime = result.callTime;
        }
    }
    if(result.wrong && result.wrong.retractIndex === null) {         // nor can this, for the same reason
        result.wrong.retractIndex = result.callIndex;
        result.wrong.retractTime = result.callTime;
    }
    /* A call that is taken back is taken back before the race is called again. */
    if(result.wrong && result.wrong.retractTime > result.callTime) result.wrong.retractTime = result.callTime;
    return quote(result, timeline);
};

/* The times in an analysis are read off the race's timeline. When the timeline is re-timed (see tempo.js) the
   analysis follows: the same call on the same board, at the board's new moment. */
const syncTimes = (race, analysis) => {
    const times = race.timeline.times;
    const lag = Number(analysis.lag) || 0;
    if(analysis.kind === "ranked") {
        /* (the tabulation's own clock is re-timed with the state's: the winner is called off its last round) */
        const tab = analysis.tab;
        const total = Number(race.timeline.total) || 0;
        tab.time = Math.max(race.start, times[Math.min(tab.index, times.length - 1)]) + (Number(tab.lag) || 0);
        tab.counted = total > 0 ? Math.max(0, Math.min(1, countedAt(race.timeline, indexAt(race.timeline, tab.time + 1e-6)) / total)) : 1;
        const out = roundTime(race.ranked, race.ranked.rounds.length - 1);
        analysis.callTime = Math.max(tab.time, Number.isFinite(out) ? out : times[times.length - 1]) + lag;
        analysis.leadChanges.forEach(change => { if(Number.isInteger(change.index) && change.index < times.length) change.t = times[change.index]; });
        return analysis;
    }
    if(Number.isInteger(analysis.callIndex) && analysis.callIndex < times.length) analysis.callTime = Math.max(race.start, times[analysis.callIndex]) + lag;
    const wrong = analysis.wrong;
    if(wrong && Number.isInteger(wrong.index) && wrong.index < times.length) {
        const own = Number(wrong.lag) || 0;
        wrong.time = Math.max(race.start, times[wrong.index]) + own;
        if(Number.isInteger(wrong.retractIndex) && wrong.retractIndex < times.length) wrong.retractTime = Math.min(analysis.callTime, times[wrong.retractIndex] + own);
    }
    analysis.leadChanges.forEach(change => { if(Number.isInteger(change.index) && change.index < times.length) change.t = times[change.index]; });
    return quote(analysis, race.timeline);
};

/* Words a desk would use for a race at a given moment.
   Returns one of: "open" (polls still open), "early" (too early to call), "close" (too close to call),
   "recount" (counted, not called, and being recounted), "tabulation" (ranked choice: nobody has a majority of
   first choices, and the rankings are to be run), "called".
   With a desk's own view of the race (see analyseRace) "close" is its own judgement: it has the race within
   a few points. Without one it is the race's: it ends within a few points. A narrow lead on the board is
   "close" too, unless the desk's own reading says the race will not stay narrow: a desk that expects an
   eight-point win is waiting for votes, not looking at a close race. Either way half the vote has to be
   counted: before that a race is too early to call, however it looks. */
const describeStatus = (race, analysis, time, view) => {
    if(time > analysis.callTime) return "called";
    if(time <= race.start) return "open";
    if(analysis.kind === "ranked") return time > analysis.tab.time ? "tabulation" : "early";
    const index = indexAt(race.timeline, time);
    if(race.post && race.post.recount && !race.post.recount.waived && Number.isInteger(race.timeline.doneIndex) && index >= race.timeline.doneIndex
        && (!Number.isFinite(race.post.recount.announcedAt) || time > race.post.recount.announcedAt)) return "recount";
    const board = race.timeline.reported[index];
    const countedVotes = board.reduce((sum, value) => sum + value, 0);
    const counted = race.timeline.total > 0 ? countedVotes / race.timeline.total : 0;
    const read = view && typeof view.margin === "function" && index < race.timeline.doneIndex ? view.margin : null;
    const expected = read ? Math.abs(read(index)) : analysis.finalMargin;
    if(expected < 0.04 && counted >= 0.5) return "close";
    if(counted >= 0.5 && countedVotes > 0 && analysis.runnerUp !== -1
        && Math.abs(board[analysis.winner] - board[analysis.runnerUp]) / countedVotes < 0.03 && (!read || expected < 0.06)) return "close";
    return "early";
};

/* Where one desk stands on a race at a given moment, mistakes included.
   Returns { status, cand }: status as describeStatus gives it, or "wrong" while a call for the candidate who
   is going to lose is standing; cand is whom the desk has called (the index, or -1); `retracted` is true once
   it has taken a call back. */
const standingAt = (race, analysis, time, view) => {
    const wrong = analysis.wrong;
    const status = describeStatus(race, analysis, time, view);
    if(status === "called") return { status, cand: analysis.winner, retracted: Boolean(wrong) };
    if(wrong && time > wrong.time && !(time > wrong.retractTime)) return { status: "wrong", cand: wrong.cand, retracted: false };
    return { status, cand: -1, retracted: Boolean(wrong && time > wrong.retractTime) };
};

/* The desk's running estimate of where a race will finish, for the estimate needle in the Desk panel.
   The estimate is deliberately imperfect: it sits off the true final margin by `wobble` standard errors
   (the caller supplies a slowly drifting value around ±1), so it starts vague and homes in as ballots are
   counted – without ever handing the viewer the answer.
   Returns { counted, margin, band, boardMargin }: margins are the eventual winner's lead over the runner-up
   as a share of the vote (negative = the desk currently has the runner-up ahead); band is the ± range. */
const estimateAt = (race, analysis, time, wobble, userOptions) => {
    const options = Object.assign({}, DEFAULTS, userOptions || {});
    const index = indexAt(race.timeline, time);
    const board = race.timeline.reported[index];
    const total = race.timeline.total;
    const countedVotes = board.reduce((sum, value) => sum + value, 0);
    const counted = total > 0 ? Math.min(1, countedVotes / total) : 0;
    if(analysis.runnerUp === -1) return { counted, margin: 1, band: 0, boardMargin: 1 };
    const outVotes = total - countedVotes;
    const boardMargin = countedVotes > 0 ? (board[analysis.winner] - board[analysis.runnerUp]) / countedVotes : 0;
    const outMargin = outVotes > 0 ? ((race.timeline.final[analysis.winner] - board[analysis.winner]) - (race.timeline.final[analysis.runnerUp] - board[analysis.runnerUp])) / outVotes : boardMargin;
    /* A forecast band is tighter than the certainty a desk demands before it will put its name to a call. */
    const sigma = 0.5 * marginUncertainty(counted, counted > 0 ? outMargin - boardMargin : 0, options);
    return { counted, margin: analysis.finalMargin + (Number(wobble) || 0) * sigma, band: 1.96 * sigma, boardMargin };
};

module.exports = { DEFAULTS, GAME_SNAP, buildTimeline, indexAt, displayed, analyseRace, analyseAdvance, analyseRanked, roundTime, syncTimes, describeStatus, standingAt, estimateAt, marginUncertainty };
