/* Decision Desk – engine/ranked.js
   A ranked-choice count, round by round.

   Where a state votes by ranked choice and nobody has a majority of first choices, the candidate with the
   fewest is eliminated and their ballots go to whoever each of them ranked next, round after round, until two
   are left. The game decides such a race that way, and keeps the beginning and the end of it: the counties
   hold every candidate's first choices, and the candidates' own totals are the last round – nothing for
   anybody eliminated on the way.

   The rounds in between are worked out here. An eliminated candidate's ballots divide by who is still
   standing: most to a candidate of the same party, some across the aisle, an independent's by the party they
   caucus with (in Alaska and Maine, 2018 to 2026, a Republican's or Democrat's went 50 to 67% to the party-mate
   and 12 to 29% across; an independent's about 70 to 30). One tilt towards either finalist and one rate of
   ballots that rank nobody left are then fitted to all of it, so that the last round comes out as the game
   has it. The first round and the last are the game's own figures, to the vote.

   Pure; nothing here touches the game. */

"use strict";

const sum = list => list.reduce((total, value) => total + (value || 0), 0);
const major = cand => Boolean(cand) && (cand.bloc === "D" || cand.bloc === "R");
/* Whose voters a candidate's are closest to: their party's, or the party an independent caucuses with. */
const sideOf = cand => (major(cand) ? cand.bloc : (cand && cand.lean) || "");

/* How an eliminated candidate's ballots divide among those still standing, before anything is fitted. */
const affinity = (from, to) => {
    const a = sideOf(from), b = sideOf(to);
    if(a && a === b) return major(from) && major(to) ? 1 : 0.7;
    if(a && b) return major(from) && major(to) ? 0.25 : 0.3;
    return 0.4;
};

/* Play the eliminations in `order`, each pile divided by affinity, tilted by `tilt` towards the first
   finalist (and away from the second), `keep` of every pile going on to somebody. Returns the totals after
   each elimination: [[votes per candidate, null once eliminated], …]. */
const play = (first, cands, order, finalists, tilt, keep) => {
    const totals = first.slice();
    const standing = first.map(() => true);
    const [one, two] = finalists;
    const apart = finalists.length === 2 && sideOf(cands[one]) !== sideOf(cands[two]);
    const pull = index => {
        if(finalists.length !== 2) return 0;
        if(index === one || (apart && sideOf(cands[index]) && sideOf(cands[index]) === sideOf(cands[one]))) return 1;
        if(index === two || (apart && sideOf(cands[index]) && sideOf(cands[index]) === sideOf(cands[two]))) return -1;
        return 0;
    };
    const rounds = [];
    order.forEach(gone => {
        standing[gone] = false;
        const pile = totals[gone] * keep;
        const weights = totals.map((votes, index) => (standing[index] ? affinity(cands[gone], cands[index]) * Math.exp(tilt * pull(index)) : 0));
        const all = sum(weights);
        totals[gone] = null;
        if(all > 0) weights.forEach((weight, index) => { if(weight > 0) totals[index] += pile * weight / all; });
        rounds.push(totals.slice());
    });
    return rounds;
};

/* The order in which the candidates who do not reach the last round go out: the one with the fewest votes
   among them each time, as the piles fall. */
const orderOf = (first, cands, finalists, tilt, keep) => {
    const left = first.map((votes, index) => index).filter(index => !finalists.includes(index));
    const order = [];
    let totals = first.slice();
    while(left.length) {
        left.sort((a, b) => totals[a] - totals[b] || b - a);
        const gone = left.shift();
        order.push(gone);
        totals = play(first, cands, order, finalists, tilt, keep).pop();
    }
    return order;
};

const bisect = (low, high, test) => {
    for(let i = 0; i < 44; i += 1) {
        const mid = (low + high) / 2;
        if(test(mid)) high = mid;
        else low = mid;
    }
    return (low + high) / 2;
};

/* The rounds of a ranked-choice count.
     first    – first choices per candidate (the complete count)
     official – the game's result per candidate: the last round, 0 for anybody eliminated
     cands    – [{ bloc: "D" | "R" | "O", lean }]
   Returns null where there was nothing to tabulate (nobody was eliminated), otherwise
     { rounds: [{ votes: [per candidate, null once out], total, out (who goes out after it, -1 after the last),
                  inactive (ballots that rank nobody still standing) }],
       order (who went out, in turn), finalists (most votes first), winner, leader (of the first choices) } */
const tabulate = (first, official, cands) => {
    const count = first.length;
    if(count < 3 || official.length !== count) return null;
    const finalists = official.map((votes, index) => index).filter(index => official[index] > 0).sort((a, b) => official[b] - official[a] || a - b);
    const gone = first.map((votes, index) => index).filter(index => !finalists.includes(index));
    if(!finalists.length || !gone.some(index => first[index] > 0)) return null;
    const ballots = sum(first);
    if(!(ballots > 0)) return null;
    const last = sum(official);
    let tilt = 0, keep = Math.max(0.2, Math.min(1.5, 1 + (last - ballots) / Math.max(1, sum(gone.map(index => first[index])))));
    let order = orderOf(first, cands, finalists, tilt, keep);
    /* With two finalists and more than one elimination there is something to fit: the earlier piles are
       divided so that the last one, which has to make the game's result, divides the same way. */
    if(finalists.length === 2 && order.length > 1 && official[finalists[0]] >= first[finalists[0]] && official[finalists[1]] >= first[finalists[1]]) {
        const [one, two] = finalists;
        const want = official[one] / last;
        const ended = (theta, rate) => play(first, cands, order, finalists, theta, rate).pop();
        const tiltFor = rate => bisect(-9, 9, theta => { const end = ended(theta, rate); return end[one] / (end[one] + end[two]) >= want; });
        for(let pass = 0; pass < 3; pass += 1) {
            keep = bisect(0.2, 1.5, rate => { const end = ended(tiltFor(rate), rate); return end[one] + end[two] >= last; });
            tilt = tiltFor(keep);
            const again = orderOf(first, cands, finalists, tilt, keep);
            if(again.every((index, at) => index === order[at])) break;
            order = again;
        }
    }
    const played = play(first, cands, order, finalists, tilt, keep);
    const rounds = [{ votes: first.slice(), total: ballots, out: order[0], inactive: 0 }];
    played.forEach((totals, at) => {
        const final = at === played.length - 1;
        const before = rounds[rounds.length - 1].votes;
        /* (nobody ever has fewer votes than the round before, nor a finalist more than they end with) */
        const votes = totals.map((value, index) => (value === null ? null : final ? official[index]
            : Math.max(before[index], Math.min(official[index] > 0 ? official[index] : Infinity, Math.round(value)))));
        const total = sum(votes);
        rounds.push({ votes, total, out: final ? -1 : order[at + 1], inactive: Math.max(0, ballots - total) });
    });
    /* (no round shows more ballots lost than the one after it) */
    for(let r = rounds.length - 2; r > 0; r -= 1) rounds[r].inactive = Math.min(rounds[r].inactive, rounds[r + 1].inactive);
    let leader = 0;
    for(let c = 1; c < count; c += 1) if(first[c] > first[leader]) leader = c;
    return { rounds, order, finalists, winner: finalists[0], leader };
};

/* Can anybody still win a majority of first choices? `board` is what is counted, `out` what is not. */
const majorityOpen = (board, out) => {
    const total = sum(board) + Math.max(0, out);
    return board.some(votes => (votes + Math.max(0, out)) * 2 > total);
};

module.exports = { tabulate, play, orderOf, affinity, sideOf, majorityOpen };
