/* Decision Desk – engine/recount.js
   When is a race recounted, by whom, where and how – and how much a recount moves the count.

   THE LAW. Every state has its own rules. The table below follows them as they stood for the general election of
   November 2026 (MultiState's state-by-state survey of that year; the counting method, where the survey does not
   give one, is the state's usual practice):

     – about twenty states recount automatically when the margin is small enough, most often half a percent of
       the vote, sometimes a quarter, a tenth, or a fixed number of votes;
     – in most of the others the trailing candidate may ask for one, in some only inside a margin;
     – in a few (Illinois, Mississippi, Tennessee, and in practice Louisiana) a result can only be reopened in
       court, which is not modelled;
     – some states let the requester name the counties to be recounted, some recount by machine first and by
       hand only if it is still close, and in some the trailing candidate can wave an automatic recount away.

   THE NUMBERS. FairVote's survey of every statewide recount from 2000 to 2025 (37 of them in 7,437 elections)
   is the yardstick: a recount moves the margin by 0.03% of the vote on average and by about 0.01% in the
   typical case; three recounts in four add votes to a candidate's total, two in three to both; hand counts
   move more than machine counts; and only three results were overturned, each from a first margin of 0.06% or
   less.

   Pure data + pure functions; nothing here touches the game. */

"use strict";

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/* ---- the law ---- */

/* A margin test: the lead is within it if it is no more than `pct` of the base (and no more than `cap` votes,
   if there is a cap), or no more than `floor` votes whatever the percentage, or – `big` – under so many votes
   where at least so many ballots were cast. `base` is what the percentage is of: every vote cast for the office
   ("all", the default), the two leading candidates' votes ("top2") or the leader's ("winner"). */
const pct = (value, extra) => Object.assign({ pct: value }, extra || {});
const ANY = { any: true };

/* Rules can differ between statewide offices and district ones: { statewide, district } (and, where a state
   singles them out, stateSenate / stateHouse). A bare rule applies to both. `null` means no such recount. */
const RECOUNT_LAW = {
    AL: { auto: pct(0.005), waivable: true, request: ANY },
    AK: { request: ANY, free: pct(0.005, { floor: 20 }) },
    AZ: { auto: pct(0.005, { base: "top2" }) },
    AR: { request: ANY, partial: true },
    /* California: the governor may order a hand recount of a statewide race decided by 1,000 votes or 0.015%. */
    CA: { auto: { statewide: pct(0.00015, { cap: 1000 }), district: null }, autoMethod: "hand", request: ANY, partial: true },
    CO: { auto: pct(0.005, { base: "winner" }), request: ANY },
    CT: { auto: pct(0.005, { cap: 2000, floor: 20 }), waivable: true },
    DE: { auto: { statewide: null, district: pct(0.005, { cap: 1000, base: "top2" }) }, request: { statewide: pct(0.005, { cap: 1000, base: "top2" }), district: null } },
    DC: { request: ANY },
    FL: { auto: pct(0.005), manual: pct(0.0025), waivable: true },
    /* Georgia (SB 3EX, June 2026): an automatic hand recount of the first two state executive races on the
       ballot when they end inside half a percent – the governor's, here. Federal races, the presidential one
       included, are left out of it; there, as before, the trailing candidate may ask for a machine recount. */
    GA: { auto: { statewide: pct(0.005), district: null }, autoOffices: ["governor"], autoMethod: "hand", request: pct(0.005) },
    HI: { auto: pct(0.005, { cap: 100 }) },
    ID: { request: ANY, partial: true, free: pct(0.001, { floor: 5 }) },
    IL: { courts: true },
    IN: { request: ANY, partial: true },
    IA: { request: { statewide: pct(0.0015), district: pct(0.01, { cap: 50 }) }, partial: true },
    KS: { request: ANY, partial: true, free: pct(0.005) },
    KY: { auto: pct(0.005), request: pct(0.01) },
    LA: { courts: true },
    ME: { request: ANY, method: "hand", free: pct(0.01, { floor: 1000 }) },
    MD: { request: pct(0.05, { base: "top2" }), free: pct(0.0025) },
    MA: { request: { statewide: pct(0.005), district: ANY }, partial: true, method: "hand", free: ANY },
    MI: { auto: { statewide: pct(0.001), district: { floor: 25 }, stateSenate: { floor: 75 } }, waivable: true, request: ANY, partial: true, method: "hand" },
    /* Minnesota pays for a recount inside a quarter of a percent in federal and statewide races, half a percent
       in legislative ones (in November 2026 the loser of a U.S. House seat there, some three hundred votes
       behind, asked for one). */
    MN: { request: ANY, method: "hand", free: { statewide: pct(0.0025), district: pct(0.0025), stateSenate: pct(0.005), stateHouse: pct(0.005) } },
    MS: { courts: true },
    MO: { request: pct(0.005) },
    MT: { request: pct(0.005), free: pct(0.0025) },
    NE: { auto: pct(0.01, { base: "winner" }), request: ANY },
    NV: { request: ANY },
    NH: { request: pct(0.2), method: "hand" },
    NJ: { request: ANY, partial: true },
    NM: { auto: { statewide: pct(0.0025), district: pct(0.01, { floor: 5 }) }, request: ANY },
    NY: { auto: pct(0.005, { floor: 20, big: { votes: 5000, ballots: 1000000 } }), method: "hand" },
    NC: { request: { statewide: pct(0.005, { cap: 10000 }), district: pct(0.01) }, free: ANY },
    ND: { auto: pct(0.005, { base: "winner" }), request: pct(0.02) },
    OH: { auto: { statewide: pct(0.0025), district: pct(0.005) }, request: ANY, partial: true },
    OK: { request: ANY, partial: true },
    OR: { auto: pct(0.002, { base: "top2" }), request: ANY, partial: true, method: "hand" },
    /* Pennsylvania: candidates cannot ask; three voters in a district can, which is rare and not modelled. */
    PA: { auto: { statewide: pct(0.005), district: null }, waivable: true },
    /* Rhode Island's limit depends on the size of the race: see tiered(). */
    RI: { request: "tiered", free: ANY },
    SC: { auto: pct(0.01), waivable: true },
    SD: { request: { statewide: pct(0.0025), district: pct(0.02) }, free: ANY },
    TN: { courts: true },
    TX: { request: pct(0.1, { base: "winner" }), partial: true },
    UT: { request: pct(0.0025), free: ANY },
    VT: { request: { statewide: pct(0.02), district: pct(0.05) }, method: "hand", free: ANY },
    VA: { request: pct(0.01, { base: "top2" }), free: pct(0.005, { base: "top2" }) },
    /* Washington: a machine recount inside 2,000 votes and half a percent, a hand recount inside 1,000 votes and
       a quarter (150 votes in a district). */
    WA: { auto: pct(0.005, { cap: 2000, base: "top2" }), manual: { statewide: pct(0.0025, { cap: 1000, base: "top2" }), district: pct(0.0025, { cap: 150, base: "top2" }) }, request: ANY, partial: true },
    WV: { request: ANY, partial: true },
    WI: { request: pct(0.01), partial: true, free: pct(0.0025) },
    WY: { auto: pct(0.01, { base: "winner" }), request: ANY }
};

const DEFAULT_LAW = { request: ANY };
const STATEWIDE = ["president", "usSenate", "governor"];

/* Rhode Island: within 0.5% or 1,500 votes where more than 100,000 were cast, 1% or 500 up to that, 2% or 200
   in a race of 20,000 or fewer – whichever is less. */
const tiered = total => (total > 100000 ? pct(0.005, { cap: 1500 }) : total > 20000 ? pct(0.01, { cap: 500 }) : pct(0.02, { cap: 200 }));

const isRule = value => Boolean(value) && typeof value === "object" && (value.any === true || Number.isFinite(value.pct) || Number.isFinite(value.floor));
const cleanRule = value => {
    if(value === null || value === false) return null;
    if(value === true) return ANY;
    if(typeof value === "number" && Number.isFinite(value)) return value > 0 ? pct(clamp(value, 0, 0.5)) : null;
    return isRule(value) ? value : undefined;
};

/* The law for a state, with optional per-state overrides from config.json, e.g.
     { "PA": { "auto": 0.0025 }, "TX": { "auto": 0.005, "request": true, "partial": false, "method": "hand" } }
   A number is a percentage of the vote (0.005 = half a percent); true means "at any margin"; null or false, none. */
const lawFor = (stateId, overrides) => {
    const id = String(stateId || "").toUpperCase();
    const base = RECOUNT_LAW[id] || DEFAULT_LAW;
    const override = overrides && overrides[id];
    if(!override || typeof override !== "object") return base;
    const merged = Object.assign({}, base);
    ["auto", "manual", "request"].forEach(key => {
        if(!(key in override)) return;
        const rule = cleanRule(override[key]);
        if(rule !== undefined) merged[key] = rule;
    });
    if("auto" in override || "request" in override) delete merged.courts;
    if(typeof override.partial === "boolean") merged.partial = override.partial;
    if(typeof override.waivable === "boolean") merged.waivable = override.waivable;
    if(override.method === "hand" || override.method === "machine") { merged.method = override.method; delete merged.autoMethod; }
    return merged;
};

/* The rule of one kind ("auto", "manual", "request", "free") that applies to an office here, or null. */
const ruleFor = (law, kind, type, total) => {
    let rule = law ? law[kind] : null;
    if(rule === "tiered") return tiered(total);
    if(rule && typeof rule === "object" && ("statewide" in rule || "district" in rule)) {
        if(STATEWIDE.includes(type)) rule = rule.statewide;
        else rule = type in rule ? rule[type] : rule.district;
    }
    if(kind === "auto" && rule && law.autoOffices && !law.autoOffices.includes(type)) return null;
    return rule || null;
};

/* Who leads a set of vote totals and by how much. */
const marginOf = votes => {
    let winner = -1;
    let runnerUp = -1;
    let total = 0;
    votes.forEach((value, index) => {
        const count = Math.max(0, Number(value) || 0);
        total += count;
        if(winner === -1 || count > votes[winner]) { runnerUp = winner; winner = index; }
        else if(runnerUp === -1 || count > votes[runnerUp]) runnerUp = index;
    });
    const lead = winner !== -1 && runnerUp !== -1 ? votes[winner] - votes[runnerUp] : winner !== -1 ? votes[winner] : 0;
    return { winner, runnerUp, lead, total, share: total > 0 ? lead / total : 1,
        top2: runnerUp !== -1 ? votes[winner] + votes[runnerUp] : total, winnerVotes: winner !== -1 ? votes[winner] : 0 };
};

/* A lead as a share of what a rule measures it against: the vote, the two leading candidates' votes, or the
   leader's (so that "led by 0.67%" can be set beside "recount within 0.5% of the leader's votes"). */
const shareOn = (rule, votes) => {
    const margin = marginOf(votes);
    const base = rule && rule.base === "top2" ? margin.top2 : rule && rule.base === "winner" ? margin.winnerVotes : margin.total;
    return base > 0 && margin.runnerUp !== -1 ? margin.lead / base : 0;
};

/* Is a margin inside a rule? */
const within = (rule, margin) => {
    if(!rule || margin.runnerUp === -1) return false;
    if(rule.any) return true;
    const base = rule.base === "top2" ? margin.top2 : rule.base === "winner" ? margin.winnerVotes : margin.total;
    let inside = Number.isFinite(rule.pct) ? margin.lead <= rule.pct * base : false;
    if(inside && Number.isFinite(rule.cap)) inside = margin.lead <= rule.cap;
    if(!inside && Number.isFinite(rule.floor)) inside = margin.lead <= rule.floor;
    if(!inside && rule.big && margin.total >= rule.big.ballots) inside = margin.lead < rule.big.votes;
    return inside;
};

/* A rule in words: "0.5% of the vote", "0.5% of the vote and 2,000 votes", "25 votes". With `within`, each
   further test says so itself ("0.5% of the vote and within 2,000 votes"), for a sentence that begins
   "when the margin is within …". */
const ruleText = (rule, within) => {
    if(!rule) return "";
    if(rule.any) return "any margin";
    const of = rule.base === "top2" ? " of the two leading candidates' votes" : rule.base === "winner" ? " of the leader's votes" : " of the vote";
    const number = value => Math.round(value).toLocaleString("en-US");
    const share = value => String(Math.round(value * 1e6) / 1e4) + "%";
    let text = Number.isFinite(rule.pct) ? share(rule.pct) + of : "";
    if(Number.isFinite(rule.cap)) text += (text ? (within ? " and within " : " and ") : "") + number(rule.cap) + " votes";
    if(Number.isFinite(rule.floor)) text += (text ? (within ? ", or within " : ", or ") : "") + number(rule.floor) + " votes";
    return text;
};

/* A state's recount law for an office in a few words, for the Desk:
   "Automatic within 0.5% of the vote · on request within 1% of the vote". */
const lawText = (law, type) => {
    if(!law || law.courts) return "None outside the courts";
    const auto = ruleFor(law, "auto", type, 1e6);
    const manual = ruleFor(law, "manual", type, 1e6);
    const request = ruleFor(law, "request", type, 1e6);
    const hand = (law.autoMethod || law.method) === "hand";
    const parts = [];
    if(auto) parts.push("automatic" + (hand ? " by hand" : "") + " within " + ruleText(auto, true) + (manual ? ", by hand within " + ruleText(manual, true) : "") + (law.waivable ? " (can be declined)" : ""));
    /* (A right to ask that reaches no further than the automatic recount adds nothing worth saying.) */
    const further = request && !(auto && !request.any && Number.isFinite(request.pct) && Number.isFinite(auto.pct) && request.pct <= auto.pct && !request.floor && !auto.cap);
    if(request && further) parts.push("on request" + (request.any ? "" : " within " + ruleText(request, true)) + (law.partial ? ", in counties of the requester's choice" : ""));
    if(!parts.length) return "None for this office";
    const text = parts.join(" · ");
    return text.charAt(0).toUpperCase() + text.slice(1);
};

/* ---- who asks ---- */

/* How likely a trailing candidate is to ask for a recount the law allows, by the margin as a share of the vote.
   Inside a twentieth of a percent nearly everyone asks. At a tenth, two in three do; at a quarter of a percent
   one in five (John Thune let 0.15% stand in South Dakota in 2002, George Allen 0.39% in Virginia in 2006),
   rather more if the state pays; at half a percent one in twenty; beyond one percent it is a gesture
   (Wisconsin's of 2016, at 0.76%, was paid for by a candidate who had finished fourth).
   Each row: margin, chance, chance if it is free. */
const REQUEST_CHANCE = [[0, 0.98, 0.98], [0.0003, 0.95, 0.96], [0.0005, 0.9, 0.93], [0.001, 0.65, 0.8], [0.0025, 0.2, 0.45], [0.005, 0.05, 0.18], [0.01, 0.012, 0.03], [0.02, 0.003, 0.003], [0.025, 0, 0]];
const requestChance = (share, free) => {
    const column = free ? 2 : 1;
    if(!(share > 0)) return REQUEST_CHANCE[0][column];
    for(let i = 1; i < REQUEST_CHANCE.length; i += 1) {
        const to = REQUEST_CHANCE[i][0];
        if(share > to) continue;
        const from = REQUEST_CHANCE[i - 1][0];
        return REQUEST_CHANCE[i - 1][column] + (REQUEST_CHANCE[i][column] - REQUEST_CHANCE[i - 1][column]) * (share - from) / (to - from);
    }
    return 0;
};

/* How likely a trailing candidate is to wave away an automatic recount they are entitled to. */
const waiveChance = share => clamp((share - 0.002) / 0.006, 0, 0.6);

/* The counties a requester names when the law lets them choose: a handful of the biggest, either the other
   side's strongholds (hoping to find the leader's votes miscounted) or their own (hoping to find more of
   theirs). `counties` is [{ index, ballots, lean }] with lean > 0 where the requester ran ahead of their
   statewide share. */
const pickCounties = (counties, rng) => {
    const own = rng.chance(0.4);
    const pool = counties.filter(county => (own ? county.lean > 0 : county.lean < 0) && county.ballots > 0);
    const from = (pool.length >= 2 ? pool : counties.filter(county => county.ballots > 0)).slice().sort((a, b) => b.ballots - a.ballots);
    const wanted = clamp(Math.round(rng.range(1.6, 4.4)), 1, Math.max(1, Math.min(6, from.length - 1)));
    return { own, indexes: from.slice(0, wanted).map(county => county.index).sort((a, b) => a - b) };
};

/* Settle what becomes of one race once its count is in.

   The certified result is known – the game computed it before the night began – so what has to be found is a
   history that leads to it and obeys the law at every turn: the count a recount started from must have been
   inside the rule that set it off, and what each stage left must explain whether another one followed. The
   possibilities are tried in the order the law would take them: an automatic recount that the trailing
   candidate declines, an automatic recount of two stages, of one, a recount on request, and none at all.

     law, type  – lawFor() of the state; the office ("president", "usSenate", "governor", "usHouse", …)
     certified  – the final votes per candidate
     late       – (optional) votes per candidate that will only turn up while a recount is under way, whether or
                  not this race is recounted (ballots a county finds in the course of another race's recount)
     rng        – seeded Rng for this race; every draw is made up front, so the answer does not depend on which
                  possibilities end up being tried
     counties   – (optional) [{ index, ballots, lean }] for a requester's choice of counties; without it, or with
                  fewer than three, a recount is always of the whole race
     gains      – (method, scope, position, scale) → { total: votes[], … }: what one stage of a recount adds to
                  each candidate. method "machine" | "hand"; scope null (everywhere) or the counties' indexes;
                  position 0 for the first stage (which is also when `late` votes arrive) and 1 for a second;
                  scale 1 for the stage as it was drawn, less for one that finds that much less, 0 for one that
                  finds nothing of its own. The same question must always get the same answer.
   Returns null (no recount), or {
     kind: "automatic" | "requested", by (requested: who asked – the candidate trailing in the canvassed count),
     waived (an automatic recount declined: nothing is recounted), scope: "full" | "partial",
     counties: [indexes] | null, own (partial: they are the requester's own strongholds),
     method (of the first stage), stages: [{ method, total, … whatever gains() returned }],
     rule (the rule it came under), manual (the rule that decides whether a hand recount follows, if any),
     free (requested: at the public's expense), canvassed: votes[] (the count the recount starts from),
     margin (marginOf(canvassed)), exact (the recount confirms the count to the vote) }
   A recount as first drawn does not always fit: one that would have started from a margin outside the rule
   that set it off, say. Then a recount that found less is tried, and in the last resort one that found nothing. */
const settle = ({ law, type, certified, late, rng, counties, gains }) => {
    if(!law || law.courts) return null;
    const final = marginOf(certified);
    if(final.runnerUp === -1 || final.total <= 0) return null;
    /* The count as it stands when the question of a recount comes up. */
    const decided = late ? certified.map((value, c) => value - (late[c] || 0)) : certified.slice();
    const standing = marginOf(decided);
    if(standing.runnerUp === -1) return null;
    const auto = ruleFor(law, "auto", type, final.total);
    const manual = ruleFor(law, "manual", type, final.total);
    const request = ruleFor(law, "request", type, final.total);
    const freeRule = ruleFor(law, "free", type, final.total);
    const autoMethod = law.autoMethod || law.method || "machine";
    const askMethod = law.method || "machine";
    const twoStage = Boolean(manual) && autoMethod !== "hand";
    const draw = { waive: rng.next(), ask: rng.next(), partial: rng.next() };
    const pick = law.partial && Array.isArray(counties) && counties.length >= 3 ? pickCounties(counties, rng.fork("pick")) : null;
    const stage = (method, scope, position, scale) => Object.assign({ method }, gains(method, scope, position, scale));
    const less = (votes, part) => votes.map((value, c) => value - (part.total[c] || 0));
    const base = { by: null, waived: false, scope: "full", counties: null, own: false, manual: null, free: false, exact: false };

    /* An automatic recount that the trailing candidate declines: nothing is recounted and the canvass stands. */
    if(within(auto, standing) && law.waivable && draw.waive < waiveChance(standing.share)) {
        return Object.assign({}, base, { kind: "automatic", waived: true, method: autoMethod, stages: [], rule: auto, canvassed: decided, margin: standing });
    }
    /* Naming counties is what a requester does when the recount is theirs to pay for, or is a long shot. */
    const partial = Boolean(pick) && pick.indexes.length > 0 && pick.indexes.length < counties.length
        && draw.partial < (within(freeRule, standing) ? 0.12 : standing.share > 0.0025 ? 0.7 : 0.35);
    const attempt = scale => {
        if(auto) {
            const first = stage(autoMethod, null, 0, scale);
            if(twoStage) {
                const hand = stage("hand", null, 1, scale);
                const afterFirst = less(certified, hand);
                const canvassed = less(afterFirst, first);
                if(within(manual, marginOf(afterFirst)) && within(auto, marginOf(canvassed))) {
                    return Object.assign({}, base, { kind: "automatic", method: autoMethod, stages: [first, hand], rule: auto, manual, canvassed, margin: marginOf(canvassed) });
                }
            }
            const canvassed = less(certified, first);
            if(within(auto, marginOf(canvassed)) && !(twoStage && within(manual, final))) {
                return Object.assign({}, base, { kind: "automatic", method: autoMethod, stages: [first], rule: auto, manual: twoStage ? manual : null, canvassed, margin: marginOf(canvassed) });
            }
        }
        if(request) {
            const only = stage(askMethod, partial ? pick.indexes : null, 0, scale);
            const canvassed = less(certified, only);
            const margin = marginOf(canvassed);
            const free = within(freeRule, margin);
            if(margin.runnerUp !== -1 && !within(auto, margin) && within(request, margin) && draw.ask < requestChance(margin.share, free)) {
                return Object.assign({}, base, { kind: "requested", by: margin.runnerUp, method: askMethod, stages: [only], rule: request, free, canvassed, margin },
                    partial ? { scope: "partial", counties: pick.indexes, own: margin.runnerUp === standing.runnerUp ? pick.own : !pick.own } : {});
            }
        }
        return null;
    };
    const drawn = attempt(1);
    if(drawn) return drawn;
    const asks = within(request, standing) && draw.ask < requestChance(standing.share, within(freeRule, standing));
    if(!within(auto, standing) && !asks) return null;
    /* There has to have been a recount, and the one drawn cannot have been it: one that found less, then. */
    for(const scale of [0.6, 0.3, 0.1]) {
        const smaller = attempt(scale);
        if(smaller) return smaller;
    }
    /* In the last resort, one that confirmed the count to the vote (small races are often recounted without a
       single change). */
    if(within(auto, standing)) {
        const stages = [stage(autoMethod, null, 0, 0)];
        if(twoStage && within(manual, final)) stages.push(stage("hand", null, 1, 0));
        return Object.assign({}, base, { kind: "automatic", method: autoMethod, stages, rule: auto, manual: twoStage ? manual : null, canvassed: decided, margin: standing, exact: true });
    }
    return Object.assign({}, base, { kind: "requested", by: standing.runnerUp, method: askMethod, stages: [stage(askMethod, null, 0, 0)], rule: request,
        free: within(freeRule, standing), canvassed: decided, margin: standing, exact: true });
};

/* ---- what a recount finds ---- */

/* The share of a candidate's votes that a recount adds in a typical county: ballots the first count could not
   read or had set aside. A hand count finds about twice what a second machine count does. */
const RECOVERY = { machine: 0.00022, hand: 0.00042 };
/* However a recount turns out, no candidate gains more than this many times the typical share from it. */
const MOST_RECOVERED = 4.5;

/* One recount: how thorough it turns out to be, which way the recovered ballots lean (as log-odds towards the
   Democrats; they are not a sample of the electorate), and how each candidate fares beyond that. */
const recountMood = (rng, method, candidates) => ({
    base: RECOVERY[method] || RECOVERY.machine,
    rate: (RECOVERY[method] || RECOVERY.machine) * clamp(rng.logNormal(0.5), 0.3, 2.3),
    tilt: clamp(rng.normal() * 0.75, -1.5, 1.5),
    sway: Array.from({ length: Math.max(0, candidates || 0) }, () => clamp(rng.logNormal(0.55), 0.3, 2.8))
});

/* What one stage of a recount does to each candidate's votes in one place.
     votes  – that place's certified votes per candidate (the changes are part of these)
     sides  – +1 / -1 / 0 per candidate: which way `mood.tilt` pushes them (Democrat / Republican / other)
     signed – false: every candidate gains or stands still (a statewide race, which the game can only show
              growing); true: about one candidate in five ends up with fewer votes than the first count gave
              them, as in real recounts (ballots counted twice, or credited to the wrong candidate), and the
              changes are smaller, as they are in a single district
   Every figure is a whole number of votes, and no stage ever accounts for more than a quarter of anybody's
   votes anywhere. */
const recovered = (votes, sides, mood, rng, signed) => {
    const local = mood.rate * clamp(rng.logNormal(0.55), 0.2, 4);
    return votes.map((value, index) => {
        const count = Math.max(0, Math.floor(Number(value) || 0));
        if(count <= 0) return 0;
        /* One candidate's share of what is found can be several times another's, but only so much is ever found. */
        const lean = Math.min(Math.exp(0.5 * (sides[index] || 0) * (mood.tilt + rng.normal() * 0.25)) * ((mood.sway && mood.sway[index]) || 1),
            mood.base ? MOST_RECOVERED * mood.base / mood.rate : Infinity);
        let expected = count * local * lean * clamp(rng.logNormal(0.3), 0.4, 2.5);
        if(signed) expected *= 0.5 * (1 + 1.2 * rng.normal());
        /* A whole number of ballots: the expected figure, give or take the luck of a small pile. */
        const size = Math.abs(expected);
        const whole = Math.floor(size);
        const change = Math.min(whole + (rng.next() < size - whole ? 1 : 0), Math.floor(count / 4));
        return expected < 0 && change > 0 ? -change : change;
    });
};

module.exports = {
    RECOUNT_LAW, STATEWIDE, lawFor, ruleFor, marginOf, shareOn, within, ruleText, lawText, requestChance, waiveChance, pickCounties, settle,
    RECOVERY, recountMood, recovered, tiered
};
