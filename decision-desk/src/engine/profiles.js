/* Decision Desk – engine/profiles.js
   How each state votes and counts.

   Two things decide what an election night looks like in a state:

   1. HOW PEOPLE VOTE – the mix of early in-person, mail, Election Day and late-counted ballots.
      This is read from the election laws *in the current save* (early voting and its number of days,
      universal mail-in voting, absentee voting and whether it needs an excuse, ballot curing, same-day
      registration, voter ID). Pass a vote-by-mail law in the game and that state's nights change. How much
      a state's voters make of what the law allows is a habit of the state (see "use" below).

   2. HOW OFFICIALS COUNT – the order in which those ballots are tabulated and how fast. The game has no
      laws for that, so each state carries a small fixed "counting culture" below, modelled on how the real
      state has reported in recent cycles, the 2026 midterms included. It can be overridden per state in
      config.json.

   Pure data + pure functions; nothing here touches the game. */

"use strict";

const { stableUnit } = require("../util/rng.js");

/* Ballot types, in the order used by every 4-element array in the engine. */
const EARLY = 0;
const MAIL = 1;
const EDAY = 2;
const LATE = 3;
const METHODS = ["early", "mail", "eday", "late"];
const METHOD_LABELS = ["Early in-person", "Mail", "Election Day", "Late-counted"];
const METHOD_SHORT = ["Early", "Mail", "E-Day", "Late"];

/* Counting culture per state.
     early : when early in-person votes are released  – "first" (one big drop after poll close),
             "mixed" (folded into precinct reports), "last" (tabulated centrally, late), "central" (the big
             counties tabulate them centrally and late, the rest fold them into their precinct reports).
     mail  : when mail ballots are tabulated          – "first" (pre-processed, released after poll close),
             "mixed" (no rule: every county has its own habit), "last" (cannot be processed early: counted
             after the precincts), "central" (as above).
     pace  : how long the count takes (1 = typical: nine tenths of the vote in about four hours after the
             polls close; lower is faster).
     tail  : share of all ballots that are still uncounted when election night proper ends in a state
             where most people vote by mail (late-arriving, signature-checked and cured ballots). It is
             scaled down automatically where fewer people vote by mail.
     hold  : [from, to] – how long after the polls close nothing at all is released, in clock units
             (100 = an hour). Arizona waits an hour by law; Nevada waits for the last voter in line, which
             took more than three hours in 2026; North Carolina may not tabulate its early votes until the
             polls have closed, and its first results came 45 minutes after that in 2026.
     earlyUse, mailUse : how much the state's voters use early in-person voting and no-excuse mail voting
             where the law allows them, against the national norm (1). In November 2026 North Carolina and
             Georgia cast 64% and 63% of their votes early in person and 3 or 4% by mail, and Texas three
             quarters of its votes early; Michigan cast 16% early and more than a third by mail, and
             Pennsylvania, which has no early voting, a little over a fifth by mail (down from 2024).
     gap, earlyGap : how partisan the choice of ballot type is in the state, and the choice of early
             in-person voting in particular, against the national norm (1); see stateGap. Given here only
             for states whose 2026 results by ballot type are on record (North Carolina and Pennsylvania
             above the norm, Michigan and Ohio below; early voting as Democratic a habit as anywhere in North
             Carolina, less so in Georgia and Michigan, least in Texas, and nobody's in particular in Nevada,
             Arizona and Florida). The others keep a built-in trait of their own.

   Sources for the timings: the Associated Press's record of the 2024 count (when each state reached half and
   nine tenths of its vote: Florida 97% by 9 PM Eastern, Michigan under half at midnight), the 2026 count
   where it is on record (a seven-point Senate race in Michigan was not called until after 1 AM; Arizona had
   83% counted the next morning), and state rules as they stood in November 2026 – Kansas, North Dakota,
   Ohio and Utah no longer count mail that arrives after Election Day. */
const COUNTING_CULTURE = {
    AL: { early: "mixed", mail: "mixed", pace: 0.95, tail: 0.02, mailUse: 0.3 },
    AK: { early: "mixed", mail: "last",  pace: 1.40, tail: 0.25, mailUse: 0.9 },
    AZ: { early: "first", mail: "first", pace: 1.25, tail: 0.22, hold: [97, 103], earlyUse: 0.4, mailUse: 4.0, gap: 0.95, earlyGap: 0.5 },
    AR: { early: "first", mail: "mixed", pace: 1.00, tail: 0.02, earlyUse: 1.7, mailUse: 0.2 },
    CA: { early: "first", mail: "first", pace: 1.40, tail: 0.38 },
    CO: { early: "first", mail: "first", pace: 1.00, tail: 0.10 },
    CT: { early: "mixed", mail: "mixed", pace: 1.15, tail: 0.04, mailUse: 0.6 },
    DE: { early: "first", mail: "first", pace: 0.85, tail: 0.02, earlyUse: 0.7, mailUse: 0.5 },
    DC: { early: "first", mail: "first", pace: 1.00, tail: 0.10 },
    FL: { early: "first", mail: "first", pace: 0.40, tail: 0.02, mailUse: 1.7, earlyGap: 0.5 },
    GA: { early: "first", mail: "mixed", pace: 0.85, tail: 0.03, earlyUse: 2.25, mailUse: 0.25, gap: 0.8, earlyGap: 0.9 },
    HI: { early: "first", mail: "first", pace: 1.00, tail: 0.06 },
    ID: { early: "first", mail: "mixed", pace: 1.00, tail: 0.02, earlyUse: 0.9, mailUse: 0.9 },
    IL: { early: "first", mail: "mixed", pace: 1.00, tail: 0.07, mailUse: 0.8 },
    IN: { early: "mixed", mail: "mixed", pace: 0.90, tail: 0.02, earlyUse: 1.5, mailUse: 0.5 },
    IA: { early: "first", mail: "first", pace: 1.00, tail: 0.02, earlyUse: 0.7, mailUse: 1.4 },
    KS: { early: "first", mail: "first", pace: 1.40, tail: 0.02, earlyUse: 1.1, mailUse: 0.8 },
    KY: { early: "mixed", mail: "mixed", pace: 0.80, tail: 0.02, mailUse: 0.4 },
    LA: { early: "first", mail: "first", pace: 0.90, tail: 0.02, earlyUse: 1.3, mailUse: 0.4 },
    ME: { early: "mixed", mail: "mixed", pace: 2.40, tail: 0.03, mailUse: 1.5 },
    MD: { early: "first", mail: "first", pace: 1.10, tail: 0.15, earlyUse: 0.9, mailUse: 1.5 },
    MA: { early: "mixed", mail: "mixed", pace: 1.25, tail: 0.04, earlyUse: 0.6, mailUse: 1.5 },
    MI: { early: "mixed", mail: "mixed", pace: 2.30, tail: 0.03, earlyUse: 0.75, mailUse: 2.1, gap: 0.9, earlyGap: 0.7 },
    MN: { early: "mixed", mail: "mixed", pace: 1.70, tail: 0.02, earlyUse: 0.6, mailUse: 1.4 },
    MS: { early: "mixed", mail: "mixed", pace: 1.10, tail: 0.03, mailUse: 0.4 },
    MO: { early: "mixed", mail: "mixed", pace: 0.95, tail: 0.02, mailUse: 0.5 },
    MT: { early: "first", mail: "first", pace: 1.20, tail: 0.04, earlyUse: 0.5, mailUse: 3.5 },
    NE: { early: "first", mail: "first", pace: 1.60, tail: 0.04, earlyUse: 0.6, mailUse: 1.8 },
    NV: { early: "first", mail: "first", pace: 1.25, tail: 0.16, hold: [90, 240], earlyUse: 1.2, earlyGap: 0.3 },
    NH: { early: "mixed", mail: "mixed", pace: 1.70, tail: 0.02, mailUse: 0.6 },
    NJ: { early: "first", mail: "mixed", pace: 1.10, tail: 0.08, earlyUse: 0.8, mailUse: 1.4 },
    NM: { early: "first", mail: "first", pace: 1.00, tail: 0.03, earlyUse: 1.6, mailUse: 0.6 },
    NY: { early: "first", mail: "first", pace: 0.95, tail: 0.06, earlyUse: 0.9, mailUse: 0.5 },
    NC: { early: "first", mail: "first", pace: 1.20, tail: 0.03, hold: [25, 65], earlyUse: 2.25, mailUse: 0.2, gap: 1.2, earlyGap: 1.1 },
    ND: { early: "first", mail: "first", pace: 0.90, tail: 0.02, earlyUse: 0.6, mailUse: 1.6 },
    OH: { early: "first", mail: "first", pace: 1.05, tail: 0.02, earlyUse: 0.6, mailUse: 0.9, gap: 0.7, earlyGap: 1.0 },
    OK: { early: "first", mail: "first", pace: 0.75, tail: 0.02, earlyUse: 0.5, mailUse: 0.4 },
    OR: { early: "first", mail: "first", pace: 1.10, tail: 0.15 },
    PA: { early: "mixed", mail: "mixed", pace: 1.25, tail: 0.04, mailUse: 1.05, gap: 1.2 },
    RI: { early: "first", mail: "first", pace: 0.90, tail: 0.03 },
    SC: { early: "first", mail: "first", pace: 1.30, tail: 0.02, earlyUse: 1.6, mailUse: 0.4 },
    SD: { early: "mixed", mail: "mixed", pace: 0.90, tail: 0.02, earlyUse: 0.6, mailUse: 0.9 },
    TN: { early: "first", mail: "first", pace: 0.85, tail: 0.02, earlyUse: 2.0, mailUse: 0.3 },
    TX: { early: "first", mail: "first", pace: 1.50, tail: 0.03, earlyUse: 2.7, mailUse: 0.3, earlyGap: 0.6 },
    UT: { early: "first", mail: "first", pace: 1.20, tail: 0.14 },
    VT: { early: "mixed", mail: "mixed", pace: 1.00, tail: 0.03 },
    VA: { early: "central", mail: "central", pace: 1.60, tail: 0.04, earlyUse: 1.2, mailUse: 0.6 },
    WA: { early: "first", mail: "first", pace: 1.20, tail: 0.33 },
    WV: { early: "first", mail: "mixed", pace: 1.40, tail: 0.02, earlyUse: 1.2, mailUse: 0.3 },
    WI: { early: "central", mail: "central", pace: 1.20, tail: 0.02, mailUse: 1.1 },
    WY: { early: "mixed", mail: "mixed", pace: 0.90, tail: 0.02 }
};

const DEFAULT_CULTURE = { early: "mixed", mail: "mixed", pace: 1.0, tail: 0.03 };
const TIMINGS = ["first", "mixed", "last", "central"];
/* Where the state's culture is "central", the bigger a county the likelier it is one of those that count
   their absentee ballots in one room, late: none below 100,000 ballots, nine in ten from half a million up.
   Which counties they are is fixed for good (it is a habit of the place, not of the night). */
const CENTRAL_COUNT_BALLOTS = 300000;
const centralChance = ballots => clamp((Number(ballots) - 100000) / 400000, 0, 0.9);

/* What a culture's timing means for one county. `key` names the county ("WI|Milwaukee"); without one, the
   counties above CENTRAL_COUNT_BALLOTS are the central ones. */
const timingFor = (timing, ballots, key) => {
    if(timing !== "central") return timing;
    const central = key ? stableUnit("central|" + key) < centralChance(ballots) : ballots >= CENTRAL_COUNT_BALLOTS;
    return central ? "last" : "mixed";
};

/* Counting culture for a state, with optional per-state overrides from config.json. */
const getCulture = (stateId, overrides) => {
    const base = COUNTING_CULTURE[String(stateId || "").toUpperCase()] || DEFAULT_CULTURE;
    const override = overrides && overrides[String(stateId || "").toUpperCase()];
    const merged = Object.assign({}, base, override || {});
    if(!TIMINGS.includes(merged.early)) merged.early = base.early;
    if(!TIMINGS.includes(merged.mail)) merged.mail = base.mail;
    merged.pace = clamp(Number(merged.pace) || base.pace, 0.4, 2.5);
    merged.tail = clamp(Number.isFinite(Number(merged.tail)) ? Number(merged.tail) : base.tail, 0, 0.45);
    /* gap, earlyGap: how partisan the choice of ballot type is in this state (1 = typical). Left out, the
       state keeps its built-in trait (see stateGap). */
    ["gap", "earlyGap"].forEach(key => {
        if(merged[key] !== undefined && merged[key] !== null && merged[key] !== "" && Number.isFinite(Number(merged[key]))) merged[key] = clamp(Number(merged[key]), 0, 3);
        else delete merged[key];
    });
    /* hold: a number (always that long) or [from, to]. */
    const hold = Array.isArray(merged.hold) ? merged.hold.map(Number) : [Number(merged.hold), Number(merged.hold)];
    if(hold.length === 2 && hold.every(Number.isFinite)) merged.hold = [clamp(Math.min(hold[0], hold[1]), 0, 300), clamp(Math.max(hold[0], hold[1]), 0, 300)];
    else delete merged.hold;
    ["earlyUse", "mailUse"].forEach(key => {
        merged[key] = Number.isFinite(Number(merged[key])) && merged[key] !== null && merged[key] !== "" ? clamp(Number(merged[key]), 0.1, 5) : 1;
    });
    return merged;
};

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

/* The in-game election laws that matter to the count, with federal mandates folded in.
   `state` and `nation` are the game's stats objects (or plain objects with the same fields). */
const readLaws = (state, nation) => {
    const either = key => Boolean((state && state[key]) || (nation && nation[key]));
    const days = Number((state && state.earlyVote ? state.earlyVoteWeeks : null)
        ?? (nation && nation.earlyVote ? nation.earlyVoteWeeks : null)
        ?? (state && state.earlyVoteWeeks) ?? 15);
    const stateAbsentee = Boolean(state && state.absenteeVote);
    return {
        earlyVote: either("earlyVote"),
        /* The game calls this field "weeks" but stores (and labels) it as days of early voting. */
        earlyVoteDays: clamp(Number.isFinite(days) ? days : 15, 1, 60),
        mailVote: either("mailVote"),
        absenteeVote: either("absenteeVote"),
        /* An excuse requirement only bites where the state itself set the rule, or where absentee voting
           exists purely because of a federal mandate that carries the requirement. */
        absenteeExcuse: stateAbsentee ? Boolean(state.absenteeExcuse) : Boolean(nation && nation.absenteeVote && nation.absenteeExcuse),
        absenteeSig: stateAbsentee ? Boolean(state.absenteeSig) : Boolean(nation && nation.absenteeVote && nation.absenteeSig),
        ballotCure: either("ballotCure"),
        sameDayReg: either("sameDayReg"),
        voterIDLaw: either("voterIDLaw")
    };
};

/* Statewide share of ballots cast by each method: [early, mail, eday, late], summing to 1.
   `stateId` only adds a small permanent per-state wobble so two states with identical laws still differ;
   the culture's earlyUse and mailUse say how much the state's voters make of what the law allows. */
const methodShares = (stateId, laws, culture) => {
    const wobble = stableUnit("shares|" + stateId);          // 0..1, fixed for the state forever
    const earlyUse = Number.isFinite(culture.earlyUse) ? culture.earlyUse : 1;
    const mailUse = Number.isFinite(culture.mailUse) ? culture.mailUse : 1;
    let mail;
    if(laws.mailVote) mail = 0.74 + 0.10 * wobble;           // a ballot in every letterbox: few vote any other way
    else if(laws.absenteeVote) {
        mail = laws.absenteeExcuse
            ? 0.05 + 0.03 * wobble                            // an excuse is an excuse wherever you live
            : clamp((0.13 + 0.09 * wobble) * mailUse, 0.02, 0.72);
        if(laws.absenteeSig) mail *= 0.85;
    } else mail = 0.015;                                      // military and overseas ballots only

    let early = 0;
    if(laws.earlyVote) {
        /* (Texas cast three quarters of its votes early in person in 2026: that is about as far as it goes.) */
        early = clamp((0.10 + 0.012 * laws.earlyVoteDays) * earlyUse * (0.9 + 0.2 * stableUnit("early|" + stateId)), 0.05, 0.78);
        if(laws.mailVote) early *= 0.22;                      // where everyone gets a mail ballot, few vote early in person
        else early *= 1 - 0.75 * Math.max(0, mail - 0.2);     // and the more who vote by mail, the fewer are left to
    }

    /* Late-counted: provisionals, plus mail that arrives or is cured after Election Day – a slice that grows
       with the share of the vote cast by mail. */
    const mailTail = culture.tail * clamp(mail / 0.62, 0.05, 1);
    let late = 0.010 + mailTail
        + (laws.sameDayReg ? 0.008 : 0)
        + (laws.voterIDLaw ? 0.004 : 0)
        + (laws.ballotCure && (laws.mailVote || laws.absenteeVote) ? 0.006 + 0.01 * mail : 0);
    late = clamp(late, 0.008, 0.42);
    mail = Math.max(0.01, mail - mailTail);                   // those late ballots were mail ballots

    let eday = 1 - early - mail - late;
    if(eday < 0.06) {                                         // always leave a real Election Day vote
        const scale = (1 - 0.06) / (early + mail + late);
        early *= scale; mail *= scale; late *= scale;
        eday = 0.06;
    }
    return [early, mail, eday, late];
};

/* County-level variation: bigger places vote by mail and early a little more, small rural ones turn out
   on the day – and so do places by how they vote: a county more Democratic than its state casts more of its
   ballots before Election Day, a more Republican one fewer. `urbanity` is -0.5 (tiny) .. 1 (metro); `lean`
   is the county's Democratic margin minus the state's (a fraction, 0 if unknown); `rng` adds local noise.
   Returns a new 4-array. */
const countyShares = (stateShares, urbanity, rng, lean) => {
    const tilt = clamp(Number.isFinite(lean) ? lean : 0, -0.6, 0.6);
    const early = stateShares[EARLY] * (1 + 0.10 * urbanity) * Math.exp(0.5 * tilt) * rng.range(0.9, 1.1);
    const mail = stateShares[MAIL] * (1 + 0.22 * urbanity) * Math.exp(1.1 * tilt) * rng.range(0.88, 1.12);
    const late = stateShares[LATE] * (1 + 0.15 * urbanity) * Math.exp(0.8 * tilt) * rng.range(0.85, 1.15);
    let eday = 1 - early - mail - late;
    const out = [early, mail, eday, late];
    if(eday < 0.05) {
        const scale = (1 - 0.05) / (early + mail + late);
        out[EARLY] *= scale; out[MAIL] *= scale; out[LATE] *= scale;
        out[EDAY] = 0.05;
    }
    return out;
};

/* -0.5 for a hamlet, 0 around 20k people, 1 for a metro county of 2 million or more. */
const urbanityOf = population => clamp(Math.log10(Math.max(1, Number(population) || 0) / 20000) / 2, -0.5, 1);

/* ---- How differently the two parties vote ----

   Who votes how is the engine of an election night. Measured as odds – how much likelier a ballot of one type
   is to be a Democrat's rather than a Republican's than a ballot cast on Election Day – results by ballot
   type give the figures below (natural logs; 0 means no difference). They are counted votes from the states'
   own returns, except the national line, which is Pew's study of validated voters, and Georgia's, whose
   Election Day side is the exit poll's:

                                        early in person      mail
     North Carolina 2022, U.S. Senate         0.5            1.4
     United States 2024 (Pew)                 0.0            0.8
     North Carolina 2024, President           0.2            0.8
     North Carolina 2026, U.S. Senate         0.6            1.2
     Pennsylvania 2026, Governor               –             1.2
     Michigan 2026, U.S. Senate               0.4         0.7 to 0.9
     Georgia 2026, Senate and Governor        0.5             –
     Texas 2026, U.S. Senate                  0.3             –
     United States 2026 (the Voter Poll)      0.6            0.9

   So mail voters are always well to the left of Election Day voters, by an amount that swings from one
   election to the next; and early in-person voters sit somewhere between the two – almost on top of the
   Election Day voters in 2024, halfway to the mail voters in 2022, and in 2026 two thirds of the way: in
   the 2026 midterms early in-person voters were more Democratic than in any recent election (59 to 40
   for the House nationally, against 67 to 32 by mail and 45 to 54 on the day), while the mail vote was no
   more lopsided than usual. In North Carolina's Senate race of 2026 the Democrat won the early
   vote by 29 points and lost Election Day by 1; in Texas's, by 15 against a tie. Ballots counted after
   the night (provisional ballots, late mail) lean the same way as mail, about half as far, and not every
   time.

   TYPICAL_LEAN is the middle of that record: [early, mail, Election Day, late]. */
const TYPICAL_LEAN = [0.38, 1.0, 0, 0.5];

/* The mood of one election, shared by every state that night:
     mail  – the size of the mail gap against a typical year (2024 about 0.8, 2022 about 1.3, 2026 about 1)
     early – the lean of early in-person voters, as log-odds (2024 about 0.1, 2022 about 0.5, 2026 about 0.6)
   The two mostly move together – an election that sorts voters by ballot type sorts all of them – but not
   always: in 2026 early voting was more Democratic than it had been while the mail gap was an ordinary one. */
const nightMood = nightRng => {
    const rng = nightRng.fork("gap|year");
    const sorting = rng.normal();
    return {
        mail: clamp(Math.exp(0.24 * sorting), 0.65, 1.5),
        early: clamp(TYPICAL_LEAN[EARLY] + 0.17 * sorting + 0.13 * rng.normal(), 0.02, 0.7)
    };
};

/* How strongly each side of the aisle favours each ballot type (relative propensities, not shares).
     strength – 0 removes the effect, 1 gives `profile` as it stands, above 1 widens it
     tilt     – (optional) a place's own leaning per ballot type, added as log-odds: in one county the early
                voters are the retirees, in the next the students
     profile  – (optional) the leanings in force, as log-odds per ballot type; a typical year if left out
   Independents behave a little like the side they caucus with. */
const affinityFor = (bloc, lean, strength, tilt, profile) => {
    const scale = Number.isFinite(strength) ? strength : 1;
    const base = Array.isArray(profile) && profile.length === 4 ? profile : TYPICAL_LEAN;
    const side = bloc === "D" ? 1 : bloc === "R" ? -1 : bloc === "O" && lean === "D" ? 0.35 : bloc === "O" && lean === "R" ? -0.35 : 0;
    return base.map((value, method) => {
        const local = tilt && Number.isFinite(tilt[method]) ? tilt[method] : 0;
        return Math.exp(side * (scale * value + local) / 2);
    });
};

/* ---- How wide the gap is, place by place ----

   The gap above is a fact about voters. What a viewer sees is what it does to the map: when a county's early
   and mail ballots are counted before its precincts, the county looks more Democratic than it is, and it
   shows the wrong leader if that push is larger than its final margin. In real elections that happens to the
   close counties and to few others, because the typical county is carried by something like 40 points.

   The game's counties are not like that. Their margins sit much closer to even (a typical county is carried
   by 15 to 20 points, and in some states by fewer than 10), so a gap of the real size, applied as it stands,
   pushes nearly every county in a state past 50% at once: every county turns the same colour when the mail
   comes in, and turns back when the precincts do.

   So the gap is sized to the place – where the game's map differs from the real one. That is in the small
   counties: a real rural county is carried by 40 or 50 points and keeps its colour whatever is counted first,
   the game's by 15, and it would not. Each state's gap is therefore scaled by how far its own counties are
   from even, compared with real counties: in full in its small counties, less and less as they grow, and not
   at all in the big ones, where the votes are. The map keeps its colours except in the close counties, and
   the statewide count – which is mostly the big counties' doing – moves by as many points as a real one.
   On top of that the gap differs the way it really does: from election to election, from state to state, and
   from county to county. */

/* Median margin by which a real county is carried (two-party, recent presidential elections). */
const REAL_COUNTY_MARGIN = 0.38;
/* Used for a state with no county results to measure tonight (close to what the game produces). */
const USUAL_COUNTY_MARGIN = 0.19;
/* How much of the difference between the game's counties and real ones the gap gives way to (1 = all of it,
   0 = none), by the size of the county: in full up to SMALL_COUNTY ballots, not at all from BIG_COUNTY up. */
const SMALL_COUNTY = 20000;
const BIG_COUNTY = 300000;
const geographyPower = ballots => {
    const size = Math.log10(Math.max(1, Number(ballots) || 0));
    return clamp((Math.log10(BIG_COUNTY) - size) / (Math.log10(BIG_COUNTY) - Math.log10(SMALL_COUNTY)), 0, 1);
};

/* How far a map's counties are from even, against real counties (1 = as far): what the gap gives way to.
   `typical` is typicalMargin() of the map; null or missing means nothing could be measured. */
const geographyOf = typical => clamp((Number.isFinite(typical) && typical !== null ? typical : USUAL_COUNTY_MARGIN) / REAL_COUNTY_MARGIN, 0.2, 1.15);

/* How far a set of counties is from even: the median of |D − R| / (D + R) over counties with both.
   `rows` is [[dem, rep], ...]. Returns null when there is nothing to measure. */
const typicalMargin = rows => {
    const margins = [];
    (rows || []).forEach(row => {
        const dem = Math.max(0, Number(row && row[0]) || 0);
        const rep = Math.max(0, Number(row && row[1]) || 0);
        if(dem + rep > 0) margins.push(Math.abs(dem - rep) / (dem + rep));
    });
    if(!margins.length) return null;
    margins.sort((a, b) => a - b);
    const middle = margins.length >> 1;
    return margins.length % 2 ? margins[middle] : (margins[middle - 1] + margins[middle]) / 2;
};

/* The gap for one state on one night.
     stateId  – for the state's lasting trait
     strength – the player's setting (1 = as in real elections)
     typical  – typicalMargin() of the state's counties tonight (null = unknown)
     nightRng – the night's Rng (the election's mood is shared by every state)
     stateRng – the state's Rng for the night
     trait    – optional fixed trait for the state (its culture's `gap`), instead of the built-in one
     earlyTrait – the same for early in-person voting alone (its culture's `earlyGap`)
     laws     – the state's laws (where everyone votes by mail, the first mail counted is the mail that came
                back early, from older voters; the late mail carries the lean)
   Returns { year, early, trait, geography, full, strength, lean, expect }:
     year      – the size of the election's mail gap against a typical year
     early     – the lean of early in-person voters here tonight, as log-odds
     lean      – the leanings in force here tonight, as log-odds per ballot type
     geography – how far the state's counties are from even, against real counties (1 = as far)
     full      – how much of `lean` the state's big counties show; strength – a middling county
     expect    – { full, lean, lateSpread }: the same two things as anybody would expect them before the night, from
                 the state's habits and a typical year – without the election's mood, the state's movement
                 this time, or the way its last ballots will break (what an estimate starts from, see
                 estimate.js) */
const stateGap = ({ stateId, strength, typical, nightRng, stateRng, trait, earlyTrait, laws }) => {
    const setting = Number.isFinite(strength) ? Math.max(0, strength) : 1;
    const mood = nightMood(nightRng);
    /* A lasting trait: where voting by mail is long established both parties use it; elsewhere it is the
       habit of one side. Fixed for the state, with a little movement from one election to the next. */
    const lasting = Number.isFinite(trait) ? clamp(trait, 0, 3) : 0.6 + 0.6 * stableUnit("gap|" + stateId);
    /* Early in-person voting is a Democratic habit in some states and nobody's in particular in others. */
    const earlyHabit = Number.isFinite(earlyTrait) ? clamp(earlyTrait, 0, 3) : 0.5 + 0.9 * stableUnit("gap-early|" + stateId);
    const local = stateRng.fork("gap|state");
    const wobble = clamp(local.logNormal(0.15), 0.75, 1.3);
    const geography = geographyOf(typical);
    const mail = TYPICAL_LEAN[MAIL] * mood.mail;
    /* The widest gap on record is North Carolina's of 2022, where a mail ballot was about four times as
       likely to be a Democrat's as an Election Day one (log-odds 1.45), and for early in-person ballots its
       gap of 2026 (0.63): a state's trait and the election's mood do not stack beyond those unless the player
       asks for it. */
    const widest = Number.isFinite(trait) && trait > 1.35 ? 3 : Math.min(1.35, 1.5 / mail);
    const habit = clamp(lasting * wobble, 0, widest);
    const early = Math.min(clamp(mood.early * earlyHabit + 0.06 * local.normal(), 0, 0.85), 0.66 / Math.max(0.5, habit));
    /* Which way the last ballots break is the one thing nobody knows on the night: usually the way the mail
       did, about half as far; sometimes harder; now and then the other way. */
    const breaks = local.normal();
    const universal = Boolean(laws && laws.mailVote);
    /* Where every voter is sent a ballot, mail voters are nearly everybody: the few who still vote in person
       lean Republican, the mail that came back early is mostly from older voters, and what lean there is
       sits in the ballots that come back last (California counts 38% of its vote after election night, and
       those ballots have usually, not always, moved its races towards the Democrats). */
    const lean = universal
        ? [early, 0.3 * mail, 0, (0.42 + 0.25 * breaks) * mail]
        : [early, mail, 0, (TYPICAL_LEAN[LATE] + 0.4 * breaks) * mail];
    const full = setting * habit;
    /* The same in an ordinary year, as far as the state's lasting habits say. */
    const usualHabit = clamp(lasting, 0, Number.isFinite(trait) && trait > 1.35 ? 3 : 1.35);
    const usualEarly = Math.min(clamp(TYPICAL_LEAN[EARLY] * earlyHabit, 0, 0.85), 0.66 / Math.max(0.5, usualHabit));
    const usualMail = TYPICAL_LEAN[MAIL];
    const expect = {
        full: setting * usualHabit,
        lean: universal ? [usualEarly, 0.3 * usualMail, 0, 0.42 * usualMail] : [usualEarly, usualMail, 0, TYPICAL_LEAN[LATE] * usualMail],
        /* how far the last ballots' leaning can be from that, as a standard error (see `breaks` above) */
        lateSpread: (universal ? 0.25 : 0.4) * usualMail
    };
    return { year: mood.mail, early, trait: lasting, geography, full, strength: full * Math.sqrt(geography), lean, expect };
};

/* One county's version of its state's gap: sized to the county (see above), wider or narrower than its
   neighbours', and with leanings of its own. `ballots` is the county's size; left out, a middling county. */
const countyGap = (state, rng, ballots) => {
    const full = Number.isFinite(state.full) ? state.full : state.strength;
    const geography = Number.isFinite(state.geography) ? state.geography : 1;
    const sized = full * Math.pow(geography, Number.isFinite(ballots) ? geographyPower(ballots) : 0.5);
    const strength = sized * clamp(rng.logNormal(0.3), 0.45, 2.2);
    const spread = 0.18 * Math.min(1.5, sized * (Number.isFinite(state.year) ? state.year : 1));
    return { strength, tilt: [rng.normal() * spread, rng.normal() * spread, rng.normal() * spread, rng.normal() * spread], lean: state.lean || null };
};

/* The gap of an area made of several counties: theirs, weighted by ballots. */
const blendGaps = (gaps, weights) => {
    let total = 0;
    let strength = 0;
    let lean = null;
    const tilt = [0, 0, 0, 0];
    gaps.forEach((gap, index) => {
        const weight = Math.max(0, weights[index] || 0);
        total += weight;
        strength += weight * gap.strength;
        for(let m = 0; m < 4; m += 1) tilt[m] += weight * gap.tilt[m];
        if(!lean && gap.lean) lean = gap.lean;
    });
    if(total <= 0) return null;
    return { strength: strength / total, tilt: tilt.map(value => value / total), lean };
};

/* How a state reports, in a few words for the Desk: "Mail first · 9% arrives late". */
const countingTags = (laws, culture, shares) => {
    const tags = [];
    const order = { first: "first", last: "last", central: "late in big counties" };
    const kinds = [[EARLY, culture.early, "early vote"], [MAIL, culture.mail, "mail"]].filter(([method, timing]) => shares[method] > 0.04 && order[timing]);
    Object.keys(order).forEach(timing => { const names = kinds.filter(kind => kind[1] === timing).map(kind => kind[2]); if(names.length) tags.push(names.join(" and ") + " " + order[timing]); });
    if(Array.isArray(culture.hold) && culture.hold[1] >= 20) {
        const minutes = Math.round((culture.hold[0] + culture.hold[1]) / 2 * 0.6 / 5) * 5;
        tags.push(culture.hold[1] >= 150 ? "nothing released until all have voted" : "nothing for " + (minutes >= 50 && minutes <= 70 ? "an hour" : minutes + " min") + " after polls close");
    }
    if(shares[LATE] > 0.08) tags.push(Math.round(shares[LATE] * 100) + "% arrives late");
    const text = tags.join(" · ");
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
};

module.exports = {
    EARLY, MAIL, EDAY, LATE, METHODS, METHOD_LABELS, METHOD_SHORT,
    COUNTING_CULTURE, CENTRAL_COUNT_BALLOTS, centralChance, timingFor, getCulture, readLaws, methodShares, countyShares, urbanityOf,
    TYPICAL_LEAN, nightMood, affinityFor, countingTags,
    REAL_COUNTY_MARGIN, USUAL_COUNTY_MARGIN, geographyPower, geographyOf, typicalMargin, stateGap, countyGap, blendGaps
};
