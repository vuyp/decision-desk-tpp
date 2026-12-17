/* Decision Desk – engine/leaders.js
   How a caucus chooses its leaders.

   The game fills the leadership of Congress and of the player's legislature after every election from short
   lists of its own. Here the caucus votes, the way caucuses do:

     the ladder    leaders move up: of the eleven Speakers from 1977 to 2027 seven were their party's floor
                   leader and one its whip; five of the Senate's last eleven leaders were the sitting whip.
                   A sitting leader who wants the post again is, as a rule, not opposed at all (the House
                   Democrats' slate was uncontested in 2022, 2024 and 2026; no sitting Senate leader has
                   ever lost a conference vote).
     going         leaders go when they lose the majority (House Republicans nearly always, Democrats and
                   senators seldom), when they have been at it long enough (a Speaker lasts four to five
                   years, a Senate leader ten, a state's leader four or five), or when they are old.
     a contest     an open post, or a caucus that has just lost seats and turns on its leader (Republicans
                   more readily). Members vote for their own: a candidate from the same state delegation is
                   27 points likelier to have a member's vote, one from the same wing likelier, one far
                   from the member's own views less likely (Green and Harris). Leaders stand between the
                   middle of their party and its own end. A ballot nobody wins by a majority drops the last
                   candidate and is held again (Thune 23, Cornyn 15, Scott 13 – then 29 to 24).
     the floor     the Speaker needs a majority of the whole House. Where more of the majority's own
                   members hold out than it has seats to spare, the vote goes to ballot after ballot
                   (fifteen in January 2023) until they give way – or the nominee does, and the caucus
                   turns to somebody with fewer enemies (October 2023). In a state's chamber a majority of
                   a seat or none can end with a Speaker elected across the aisle (Texas 2025, Ohio and
                   Pennsylvania 2023).
     the team      the second and third posts balance the first: another wing, another part of the country.
                   A leader who has been pushed out does not take the whip's job.
     the chair     a Speaker may be moved against in the middle of a Congress. For a century nobody was;
                   since 2015 three Republican Speakers have been, in six Congresses of theirs, and no
                   Democrat: in 2015 it never came to a vote, in 2023 it passed 216 to 210 (eight of the
                   majority with every member of the minority, nine months after an election of fifteen
                   ballots), in 2024 it was tabled 359 to 43 (the minority stood by the Speaker; eleven of
                   the majority would not).

   A member here is { id, state, region, age, lean (−2 far left … +2 far right), wing, years (in the
   chamber), top, second, third (the party posts held going in), chair (of a committee), appeal (−1 … 1),
   standing (0 … 1), terms (already served in the top post) }.

   Pure: the caller says who sits in the chamber and how the dice fall (`ctx.rng(key)`: a seeded generator,
   the same for the same key). */

"use strict";

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const POSTS = ["top", "second", "third"];
/* What it is worth in a member's vote that a candidate is of their own state delegation, or of their wing
   of the party, and what a point of distance between their views costs (in units of the chance noise). */
const SAME_STATE = 1.1;
const SAME_WING = 0.5;
const DISTANCE = 0.8;
const CHANCE = 0.9;
/* The most ballots a floor fight is told as (January 2023 took fifteen). */
const MOST_BALLOTS = 15;

/* The shape of a caucus: where its middle is, and which way its own end lies. */
const shapeOf = (members, party) => {
    const leans = members.map(member => member.lean).sort((a, b) => a - b);
    const middle = leans.length ? leans[Math.floor(leans.length / 2)] : 0;
    return { middle, side: party === "D" ? -1 : 1, size: members.length };
};

/* How strong a candidate a member is for a post, before anybody's own ties come into it. */
const meritOf = (member, shape, ctx, post, lead) => {
    let score = 0;
    /* the ladder: the post's own holder, then the rungs below the post */
    const rung = POSTS.indexOf(post);
    if(member[post]) score += 2.4;
    else if(rung > 0 && member[POSTS[rung - 1]]) score += 0.6;                 // (stepping down a rung is rare, but done)
    else if(rung < 2 && member[POSTS[rung + 1]]) score += 1.5;
    else if(rung === 0 && member.third) score += 0.9;
    if(member.chair) score += 0.5;
    /* service: the median Speaker had been seventeen years in the House – in a chamber where nobody has
       (a state with term limits) it is the longest-serving who lead */
    score += 1.1 * Math.min(1, member.years / Math.max(4, ctx.longService || 18));
    score -= member.age > 72 ? 0.12 * (member.age - 72) : member.age < 42 ? 0.06 * (42 - member.age) : 0;
    score -= 0.55 * Math.abs(member.lean - (shape.middle + 0.25 * shape.side));
    score += 0.5 * (Number(member.appeal) || 0) + 0.6 * (Number(member.standing) || 0);
    /* the team: not the leader's own wing and region over again */
    if(lead) {
        if(member.wing && lead.wing && member.wing !== lead.wing) score += 0.35;
        if(member.region && lead.region && member.region !== lead.region) score += 0.25;
        if(member.state && member.state === lead.state) score -= 0.3;
    }
    return score;
};

/* Does the holder of the top post want it again?
     ctx = { chamber: "usHouse" | "usSenate" | "stateHouse" | "stateSenate", party, lostMajority, rng } */
const quitOdds = (member, ctx) => {
    let odds = member.age >= 80 ? 0.8 : member.age >= 75 ? 0.25 : 0;
    if(ctx.lostMajority) odds = Math.max(odds, ctx.chamber === "usSenate" ? 0.1 : ctx.chamber === "usHouse" ? (ctx.party === "R" ? 0.75 : 0.3) : 0.5);
    const long = ctx.chamber === "usSenate" ? 5 : ctx.chamber === "usHouse" ? 3 : 2;
    const terms = Number(member.terms) || 0;
    if(terms >= long) odds = Math.max(odds, Math.min(0.85, (ctx.chamber === "usSenate" ? 0.15 : 0.3) + 0.2 * (terms - long)));
    return odds;
};
/* Is a leader who stands again challenged? Seldom – unless the caucus has just lost seats.
     ctx.lost: the seats the party lost at the election, as a share of the chamber */
const challengeOdds = ctx => clamp(0.05 + (ctx.lost >= 0.03 ? (ctx.party === "R" ? 0.45 : 0.2) * Math.min(1, ctx.lost / 0.06) : 0) + (ctx.chamber === "usSenate" ? -0.04 : 0), 0.01, 0.6);

/* One election of a caucus.
     members – the caucus; options: { post, lead (the leader the team is built round),
               exclude (ids who do not stand),
               also    (ids who stand of their own will, whatever the caucus would have done: a holder among
                        them wants the post again, anybody else is one more name on the ballot),
               abstain (ids whose vote is not counted here: it is cast somewhere else),
               cast    ({ voter id: candidate id }: votes that are the voters' own – for that candidate as
                        long as they are on the ballot) }
   Returns { winner, field: [{ id, merit }], rounds: [[{ id, votes }]], unopposed, ousted (the holder stood
   and lost), left (the holder did not stand) } – or null for an empty caucus. */
const elect = (members, ctx, options) => {
    const given = Object.assign({ post: "top", lead: null, exclude: [], also: [], abstain: [], cast: {} }, options || {});
    if(!members.length) return null;
    const shape = shapeOf(members, ctx.party);
    const key = ctx.chamber + "|" + ctx.party + "|" + given.post;
    const able = members.filter(member => !given.exclude.includes(member.id));
    if(!able.length) return null;
    const voters = members.filter(member => !given.abstain.includes(member.id));
    const scored = able.map(member => ({ member, merit: meritOf(member, shape, ctx, given.post, given.lead) + 0.3 * clamp(ctx.rng("merit|" + key + "|" + member.id).normal(), -2, 2) }))
        .sort((a, b) => b.merit - a.merit || (a.member.id < b.member.id ? -1 : 1));
    const holder = scored.find(item => item.member[given.post]) || null;
    const declared = scored.filter(item => given.also.includes(item.member.id));
    /* (the top post is given up for many reasons; a lower one, as a rule, only with age) */
    const stands = Boolean(holder) && (declared.includes(holder) || ctx.rng("stands|" + key).next() >= (given.post === "top" ? quitOdds(holder.member, ctx) : quitOdds({ age: holder.member.age, terms: 0 }, { chamber: ctx.chamber, party: ctx.party, lostMajority: false })));
    const others = scored.filter(item => item !== holder && !declared.includes(item));
    let field;
    if(holder && stands) {
        field = [holder];
        if(ctx.rng("challenge|" + key).next() < challengeOdds(ctx) && others.length) {
            /* The challenger: the strongest of the rest – and, from a caucus in revolt, somebody from its own end. */
            field.push(others[0]);
            const flank = others.slice(1).filter(item => (item.member.lean - shape.middle) * shape.side >= 0.75 && item.member.years >= 4)[0];
            if(flank && ctx.rng("flank|" + key).next() < 0.5) field.push(flank);
        }
    } else {
        const size = clamp(2 + Math.floor(ctx.rng("field|" + key).next() * 2.4), 2, Math.min(4, others.length || 1));
        field = others.slice(0, declared.length ? size : Math.max(1, size));
    }
    declared.forEach(item => { if(!field.includes(item)) field.push(item); });
    if(!field.length) return null;
    if(field.length === 1) {
        const only = field[0];
        return { winner: only.member, field: [{ id: only.member.id, merit: only.merit }], rounds: [[{ id: only.member.id, votes: voters.length }]], unopposed: true, ousted: false, left: Boolean(holder && !stands) };
    }
    /* The ballots: every member for the candidate nearest to them, the last one dropped until somebody has
       a majority of the caucus. */
    const rounds = [];
    let left = field.slice();
    const pull = (voter, item) => item.merit + (voter.id === item.member.id ? 9 : 0) + (given.cast[voter.id] === item.member.id ? 99 : 0) + (voter.state && voter.state === item.member.state ? SAME_STATE : 0)
        + (voter.wing && voter.wing === item.member.wing ? SAME_WING : 0) - DISTANCE * Math.abs(voter.lean - item.member.lean)
        + CHANCE * -Math.log(-Math.log(clamp(ctx.rng("vote|" + key + "|" + voter.id + "|" + item.member.id).next(), 1e-9, 1 - 1e-9)));
    const pulls = new Map(voters.map(voter => [voter.id, new Map(field.map(item => [item.member.id, pull(voter, item)]))]));
    for(let guard = 0; guard < 6; guard += 1) {
        const votes = new Map(left.map(item => [item.member.id, 0]));
        voters.forEach(voter => {
            let best = left[0];
            left.forEach(item => { if(pulls.get(voter.id).get(item.member.id) > pulls.get(voter.id).get(best.member.id)) best = item; });
            votes.set(best.member.id, votes.get(best.member.id) + 1);
        });
        const order = left.slice().sort((a, b) => votes.get(b.member.id) - votes.get(a.member.id) || b.merit - a.merit);
        rounds.push(order.map(item => ({ id: item.member.id, votes: votes.get(item.member.id) })));
        if(votes.get(order[0].member.id) * 2 > voters.length || order.length <= 2) { left = order; break; }
        left = order.slice(0, -1);
    }
    const winner = left[0].member;
    return { winner, field: field.map(item => ({ id: item.member.id, merit: item.merit })), rounds, unopposed: false, ousted: Boolean(holder && stands && winner.id !== holder.member.id), left: Boolean(holder && !stands) };
};

/* A party's whole team for a chamber.
     ctx.majority – it holds the chamber now; ctx.posts – how many posts it fills (3: the Speaker's party;
     2 otherwise); options.exclude – ids who stand for nothing
   Returns { top, second, third } (each as elect() returns it, `third` null where there is none). */
const slate = (members, ctx, options) => {
    const out = (options && options.exclude) || [];
    const top = elect(members, ctx, { post: "top", exclude: out });
    if(!top) return { top: null, second: null, third: null };
    /* (whoever held the top post and no longer does is out of the leadership) */
    const gone = members.filter(member => member.top && member.id !== top.winner.id).map(member => member.id).concat(out);
    const second = elect(members, ctx, { post: "second", lead: top.winner, exclude: gone.concat([top.winner.id]) });
    const third = second && (ctx.posts || 2) >= 3 ? elect(members, ctx, { post: "third", lead: top.winner, exclude: gone.concat([top.winner.id, second.winner.id]) }) : null;
    return { top, second, third };
};

/* The Speaker's election on the floor.
     majority – the majority's members; nominee – its choice; ctx.seats – the chamber's; ctx.minority – the
     other party's (where not given: every seat the majority does not hold); ctx.fresh – the nominee is new
     to the post; ctx.riven – the caucus has just lost its Speaker to a motion to vacate; ctx.barred – ids
     of members a floor fight is not to make Speaker (they did not stand, or moved the motion)
   Returns { speaker, ballots, fell (the nominee who withdrew, or null), coalition (elected with the other
   party's votes), tally: { needed, first, last } } – the count on the first ballot (null where there was
   one ballot) and on the last, each { votes (the nominee's, on the last ballot the Speaker's), other (the
   other party's nominee's – where the Speaker was elected across the aisle, the majority's own), stray (of
   the majority, for somebody else), present }. */
const floor = (majority, nominee, ctx) => {
    const key = ctx.chamber + "|floor";
    const needed = Math.floor(ctx.seats / 2) + 1;
    const spare = majority.length - needed;
    const shape = shapeOf(majority, ctx.party);
    const state = ctx.chamber !== "usHouse";
    const across = Number.isFinite(ctx.minority) ? ctx.minority : Math.max(0, ctx.seats - majority.length);
    const count = (out, present) => ({ votes: majority.length - out, other: across, stray: present ? 0 : out, present: present ? out : 0 });
    /* A majority of a seat or none in a state's chamber: now and then the Speaker is somebody the other
       party can live with, elected with its votes (Ohio 2023: 22 of the majority's 67 and all 32 of the
       minority). */
    if(state && spare <= 1 && ctx.rng("coalition|" + key).next() < 0.3) {
        const acceptable = majority.filter(member => member.id !== nominee.id && member.years >= 2 && !(ctx.barred || []).includes(member.id)).sort((a, b) => Math.abs(a.lean) - Math.abs(b.lean) || b.years - a.years)[0];
        if(acceptable) {
            const crossed = clamp(needed - across + Math.floor(ctx.rng("crossed|" + key).next() * 0.1 * majority.length), 1, Math.max(1, majority.length - 1));
            return { speaker: acceptable, ballots: 1, fell: nominee, coalition: true, tally: { needed, first: null, last: { votes: across + crossed, other: majority.length - crossed, stray: 0, present: 0 } } };
        }
    }
    /* How many of its own hold out: as a rule a handful (Pelosi lost five of 222 in 2021, Johnson three of
       220 in 2025), now and then a tenth of the caucus (twenty of 222 in January 2023) – Republicans about
       twice as many as Democrats, and more against a nominee who is new. */
    const rate = (ctx.party === "R" ? 0.015 : 0.007) * (ctx.fresh ? 1.6 : 1) * (ctx.riven ? 1.5 : 1) * (state ? 0.6 : 1) * Math.exp((ctx.party === "R" ? 1 : 0.9) * clamp(ctx.rng("holdouts|" + key).normal(), -2.5, 2.5));
    /* (ctx.out: members whose vote is their own, and not the nominee's) */
    const holdouts = Math.round(majority.length * rate) + (Number(ctx.out) || 0);
    if(holdouts <= Math.max(0, spare)) return { speaker: nominee, ballots: 1, fell: null, coalition: false, tally: { needed, first: null, last: count(holdouts, false) } };
    const ballots = clamp(2 + Math.floor(-Math.log(clamp(ctx.rng("ballots|" + key).next(), 1e-6, 1)) * 3), 2, MOST_BALLOTS);
    const first = count(holdouts, false);
    /* The last ballot. The nominee who outlasts them: most come round, and those who will not vote
       "present" where there are more of them than the majority can spare (in 2023 six of twenty did: 216
       to 212). Somebody new has nearly all of the caucus. */
    const draw = ctx.rng("left|" + key).next();
    const prevails = () => { const out = Math.max(0, Math.min(holdouts - 1, majority.length - across - 1, Math.round(draw * 7))); return count(out, out > Math.max(0, spare)); };
    if(ctx.rng("gives|" + key).next() < 0.72) return { speaker: nominee, ballots, fell: null, coalition: false, tally: { needed, first, last: prevails() } };
    /* The nominee gives way: somebody of standing with no rung on the ladder and few enemies. */
    const barred = new Set(ctx.barred || []);
    const other = majority.filter(member => member.id !== nominee.id && !member.top && !member.second && member.years >= 4 && !barred.has(member.id))
        .sort((a, b) => (Math.abs(a.lean - shape.middle) - 0.04 * Math.min(a.years, 20) - 0.5 * (a.appeal || 0)) - (Math.abs(b.lean - shape.middle) - 0.04 * Math.min(b.years, 20) - 0.5 * (b.appeal || 0)))[0];
    return other ? { speaker: other, ballots, fell: nominee, coalition: false, tally: { needed, first, last: count(Math.min(Math.max(0, spare), Math.round(draw * 2)), false) } }
        : { speaker: nominee, ballots, fell: null, coalition: false, tally: { needed, first, last: prevails() } };
};

/* How likely a Speaker is to be moved against in the course of a Congress (see "the chair" above).
     ctx = { party, spare (the majority's seats beyond a majority of the chamber), ballots (the Speaker's own
     election took) } */
const vacateOdds = ctx => clamp((ctx.party === "R" ? 0.25 : 0.04) * (ctx.ballots > 1 ? 2.2 : 1) * (ctx.spare <= 5 ? 1.5 : ctx.spare >= 25 ? 0.6 : 1), 0, 0.75);
/* The same for one week of the weeks a motion may come in. */
const vacateWeekly = (ctx, weeks) => 1 - Math.pow(1 - vacateOdds(ctx), 1 / Math.max(1, weeks));

/* A motion to vacate the chair is moved: the vote.
     majority – the Speaker's party's members; ctx.minority – the other party's seats; ctx.ballots;
     options.own: { majority (do they sit with the Speaker's party), vote: "yes" (remove) | "no" | "present" }
                  – a member whose vote is their own (the player's): not counted by the model
   Somebody at the party's own end moves it, and some of the majority are with them. What comes of it is the
   minority's to say: it votes with them, and the motion is voted on (it passes if more vote to remove than
   not) – or it stands by the Speaker, and the motion is tabled.
   Returns { mover, rebels, joined, tabled, yes, no, present, passed } – `yes`: to remove; of a motion that
   is tabled, to table it – or null where nobody is there to move it. */
const vacateVote = (majority, speaker, ctx, options) => {
    const key = ctx.chamber + "|vacate";
    const shape = shapeOf(majority, ctx.party);
    const own = options && options.own ? options.own : null;
    const across = (Number.isFinite(ctx.minority) ? ctx.minority : Math.max(0, ctx.seats - majority.length)) - (own && !own.majority ? 1 : 0);
    const able = majority.filter(member => member.id !== speaker.id && !member.top && !member.second && !member.third && !(own && own.id === member.id));
    const ends = able.slice().sort((a, b) => (b.lean - a.lean) * shape.side || b.years - a.years || (a.id < b.id ? -1 : 1));
    if(!ends.length) return null;
    const mover = ends[Math.floor(ctx.rng("mover|" + key).next() * Math.max(1, Math.round(ends.length / 10)))];
    const count = majority.length - (own && own.majority ? 1 : 0);
    const rate = (ctx.party === "R" ? 0.04 : 0.02) * (ctx.ballots > 1 ? 1.5 : 1) * Math.exp(0.5 * clamp(ctx.rng("rebels|" + key).normal(), -2, 2));
    const rebels = clamp(Math.round(count * rate), 1, Math.max(1, Math.floor(count / 4)));
    const joined = ctx.rng("joined|" + key).next() < 0.55;
    const mine = { yes: own && own.vote === "yes" ? 1 : 0, no: own && own.vote === "no" ? 1 : 0, present: own && own.vote === "present" ? 1 : 0 };
    if(joined) {
        const yes = across + rebels + mine.yes, no = count - rebels + mine.no;
        return { mover, rebels: rebels + (own && own.majority ? mine.yes : 0), joined, tabled: false, yes, no, present: mine.present, passed: yes > no };
    }
    /* (to table: the rest of the majority and most of the minority – 163 of its 213 in 2024) */
    const help = Math.round(across * (0.7 + 0.2 * ctx.rng("help|" + key).next()));
    return { mover, rebels: rebels + (own && own.majority ? mine.yes : 0), joined, tabled: true, yes: count - rebels + help + mine.no, no: rebels + across - help + mine.yes, present: mine.present, passed: false };
};

module.exports = { elect, slate, floor, vacateOdds, vacateWeekly, vacateVote, meritOf, shapeOf, quitOdds, challengeOdds, POSTS, SAME_STATE, SAME_WING, MOST_BALLOTS };
