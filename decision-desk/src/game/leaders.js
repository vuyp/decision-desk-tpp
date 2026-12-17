/* Decision Desk – game/leaders.js
   The leadership elections of Congress and of the player's legislature, held the way caucuses hold them
   (engine/leaders.js) – through the game's own machinery.

   After every election the game draws up short lists of nominees for each chamber and has them voted on
   (calcHouseLeaderNominee → houseSpeakerNomVote → houseSpeakerVote → houseLeaderVote; the Senate's and the
   state chambers' alike). Whoever is on those lists when the vote is taken is seated by the game itself, with
   everything that goes with it: the post, the line in the member's record, the entry in the post's history.
   So the caucuses vote here first, and the lists are rewritten to what they decided just before the game's
   vote: one name for each party's top post, one for the majority's floor leader.

   The whips the game picks by a rule of its own (as a rule the leader a party has just replaced). They are
   put right afterwards, with the same three things done by hand: the post, the record, the history.

   A CHAMBER THE PLAYER SITS IN the game does not settle at the turn. It draws up its lists and waits: the
   player is shown the nominees and asked whether they stand (their name is then added to their party's
   list), the vote function is called with a flag set and counts everybody's vote but theirs, they cast it,
   and the name with the most votes is seated; in a chamber with a Speaker the floor vote and the majority's
   floor leader follow the same way, and then the chamber's caucuses choose their chairs. The player's own
   part stays theirs here – whether to stand, and their vote. Everything round it is the caucus's:

     the lists    their party's shows who stands for the post (a sitting leader alone, as a rule); the other
                  party's its choice
     the count    behind the player's vote is the caucus's ballot (engine/leaders.js, with the player on
                  it if they stand: one more member, weighed like any other) – its first, for the game
                  takes one vote and seats whoever has the most
     the floor    the Speaker's election on the floor is the game's own single ballot there: the player
                  votes in it
     afterwards   the whips, as everywhere else – but the player and their protégés are never moved by hand

   The game waits for the player at every step, and may be saved and loaded again while it does. So what the
   caucuses knew going in – who led them, what the election cost them, the other party's choices – is kept in
   the save until the chamber's leaders are seated, and the plan is made again from it when it is needed.

   A player who plays on without voting is not waited for: with the next turn the game holds the votes that
   are left by itself. Their caucus then votes without them, as any other does – the player stands for
   nothing they did not put their name down for.

   Left to the game entirely: a list with one of the player's protégés on it, and a chamber split evenly
   between the parties – but for the Senate, which the Vice-President's party organises (`holding`).

   THE NEWS of a chamber's elections goes into the game's own News tab (Congress: the nation's; the player's
   legislature: the state's), with the counts – a caucus's ballots, the floor's – after the turn is played.

   A MOTION TO VACATE THE CHAIR may be moved against the Speaker of the U.S. House in the middle of a
   Congress (engine/leaders.js: "the chair"), if this mod's elections seated them – never against the player
   or a protégé of theirs. The House votes; where the player sits there they are asked (`ask`) how they vote
   – and, if the chair is vacated, whether they stand, whom their caucus should nominate and how they vote
   on the floor (not where they are the nominee themselves). Everything is settled before anything is
   changed, so a game loaded again in the middle of it begins it again; a player who plays on without
   answering is not waited for.

   ANOTHER MOD may hold leadership elections of its own (Baconator Congressional Crazies: compat/crazies.js).
   Which of the two does is the "leadership" setting. With this mod's switched on, a chamber the player sits
   in is left to the other mod all the same – it holds its ballots in the game's own menus there – and what
   the caucuses chose everywhere else is handed to it (`other.keep`), so that it keeps these leaders and
   elects none of its own over them. It keeps them by its own count of who has the majority, which in an
   evenly split Senate is not the Vice-President's party as a rule: the Senate is looked at again after every
   turn and when a game is loaded, and put in order (`order`) – whoever elected its leaders.

   The game is reached through `env` (get, put) and Executive's hooks. */

"use strict";

const engine = require("../engine/leaders.js");
const people = require("./people.js");
const { Rng } = require("../util/rng.js");

const TAG = "[Decision Desk]";
const LOG_KEEP = 40;

/* Each chamber: where its members are, the game's nominee lists, its posts, their histories and titles, and
   the game's functions – `lists`: called with the lists drawn up and the vote on the top post still to come;
   `leader`: the majority's floor leader is voted on; `done`: the outermost one, back when everything is
   seated (or, where the player sits, when the lists are drawn up and the player is to be asked). */
const CHAMBERS = {
    usHouse: { speaker: true, word: "U.S. Representative", job: "usHouse", members: ["usHouse"], lists: "houseParNominees",
        posts: { speaker: "usHouseSpeaker", majLeader: "usHouseMajLeader", majWhip: "usHouseMajWhip", minLeader: "usHouseMinLeader", minWhip: "usHouseMinWhip" },
        history: { speaker: "speakerHistory", majLeader: "usHMajLeadHistory", majWhip: "usHMajWhipHistory", minLeader: "usHMinLeadHistory", minWhip: "usHMinWhipHistory" },
        titles: { speaker: "Speaker of the House", majLeader: "House Majority Leader", majWhip: "House Majority Whip", minLeader: "House Minority Leader", minWhip: "House Minority Whip" },
        hooks: { lists: "houseSpeakerNomVote", leader: "houseLeaderVote", done: "calcHouseLeaderNominee" } },
    usSenate: { speaker: false, word: "U.S. Senator", job: "usSenate", members: ["usSenate1Array", "usSenate2Array", "usSenate3Array"], lists: "usSenateParNominees",
        posts: { majLeader: "usSenMajLeader", majWhip: "usSenMajWhip", minLeader: "usSenMinLeader", minWhip: "usSenMinWhip" },
        history: { majLeader: "usSMajLeadHistory", majWhip: "usSMajWhipHistory", minLeader: "usSMinLeadHistory", minWhip: "usSMinWhipHistory" },
        titles: { majLeader: "Senate Majority Leader", majWhip: "Senate Majority Whip", minLeader: "Senate Minority Leader", minWhip: "Senate Minority Whip" },
        hooks: { lists: "usSenateLeaderVote", done: "calcSenateLeadNominee" } },
    stateHouse: { speaker: true, word: "State Representative", job: "stateHouse", members: ["stateHouse"], lists: "stateHParNominees",
        posts: { speaker: "stateHouseSpeaker", majLeader: "stateHMajLeader", majWhip: "stateHMajWhip", minLeader: "stateHMinLeader", minWhip: "stateHMinWhip" },
        history: { speaker: "sSpeakerHistory", majLeader: "sHMajLeadHistory", majWhip: "sHMajWhipHistory", minLeader: "sHMinLeadHistory", minWhip: "sHMinWhipHistory" },
        titles: { speaker: "Speaker of the House (State House)", majLeader: "State House Majority Leader", majWhip: "State House Majority Whip", minLeader: "State House Minority Leader", minWhip: "State House Minority Whip" },
        hooks: { lists: "stateHSpeakerNomVote", leader: "stateHLeaderVote", done: "calcStateHLeadNominee" } },
    stateSenate: { speaker: false, word: "State Senator", job: "stateSenate", members: ["stateSenate"], lists: "stateSParNominees",
        posts: { majLeader: "stateSMajLeader", majWhip: "stateSMajWhip", minLeader: "stateSMinLeader", minWhip: "stateSMinWhip" },
        history: { majLeader: "sSMajLeadHistory", majWhip: "sSMajWhipHistory", minLeader: "sSMinLeadHistory", minWhip: "sSMinWhipHistory" },
        titles: { majLeader: "State Senate Majority Leader", majWhip: "State Senate Majority Whip", minLeader: "State Senate Minority Leader", minWhip: "State Senate Minority Whip" },
        hooks: { lists: "stateSLeaderVote", done: "calcStateSLeadNominee" } }
};
/* The game's functions that every chamber goes through, told which one by their first argument: the list of
   the majority's floor leader is drawn up; the chamber's leaders are seated and its caucuses come next. */
const SHARED = { second: "calcPartyLNominee", after: "calcCaucusNominee" };
/* The game's record of somebody who has held a post (what its history lists hold): 51 fields of the character's. */
const snapshotOf = character => [0, 1, 2, 3, 4, 5, 6, 7].map(at => character[at]).concat(character.slice(79, 105), [105, 106, 107, 125, 126, 127, 157, 158, 169, 170, 171, 172, 173, 134, 159, 111, 178].map(at => character[at]));
/* (where such a record has the character's id, and their lines) */
const SNAPSHOT_ID = 49, SNAPSHOT_LINES = 42;
/* A chamber without a Speaker: its two pairs of posts, the majority's first. */
const POST_PAIRS = [["majLeader", "minLeader"], ["majWhip", "minWhip"]];

/* The news of a chamber's elections, as the game's News tab takes it.
     told – what `tell` keeps of them (see there)
   Returns [{ scope: "nation" | "state", title, news, portrait (the name of the post whose holder is shown) }]. */
const PARTY_WORD = { D: "Democrats", R: "Republicans" };
const PARTY_ADJ = { D: "Democratic", R: "Republican" };
const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
const newsOf = told => {
    const def = CHAMBERS[told && told.chamber];
    if(!def || !told.posts) return [];
    const federal = told.chamber.indexOf("us") === 0;
    const story = told.story || {}, posts = told.posts;
    const top = def.speaker ? "speaker" : "majLeader";
    const lead = posts[top];
    if(!lead || (told.majority !== "D" && told.majority !== "R")) return [];
    const minority = told.majority === "D" ? "R" : "D";
    const tag = person => person.name + " (" + person.party + (federal && person.state ? "-" + person.state : "") + ")";
    const some = (n, party) => n + " " + (n === 1 ? PARTY_WORD[party].slice(0, -1) : PARTY_WORD[party]);
    const body = { usHouse: "the House", usSenate: "the Senate", stateHouse: "the State House", stateSenate: "the State Senate" }[told.chamber];
    /* (a caucus's last ballot: "29 to 24 over John Cornyn on the 2nd ballot"; with three or more still in
       it, "23 of 51 votes to John Cornyn's 15" – two figures alone would lose the rest of the room) */
    const ballot = party => {
        const rounds = story.caucus && story.caucus[party];
        const last = Array.isArray(rounds) && rounds.length ? rounds[rounds.length - 1] : null;
        if(!last || last.length < 2) return "";
        const round = rounds.length > 1 ? " on the " + ordinal(rounds.length) + " ballot" : "";
        if(last.length === 2) return last[0].votes + " to " + last[1].votes + " over " + last[1].name + round;
        return last[0].votes + " of " + last.reduce((sum, item) => sum + (Number(item.votes) || 0), 0) + " votes to " + last[1].name + "'s " + last[1].votes + round;
    };
    const parts = [];
    let title;
    if(def.speaker) {
        const floor = story.floor || null, last = floor ? floor.last : null;
        const post = "Speaker of " + body;
        const count = last ? ", " + last.votes + " to " + last.other : "";
        const rest = last ? (last.stray ? " " + some(last.stray, told.majority) + " voted for others." : "") + (last.present ? " " + last.present + " voted present." : "") : "";
        if(story.coalition) {
            title = lead.name + " Elected Speaker Across the Aisle";
            parts.push(tag(lead) + " was elected " + post + " with " + PARTY_ADJ[minority] + " votes" + count + (story.fell ? " over " + story.fell + ", the " + PARTY_WORD[told.majority] + "' nominee" : "") + ".");
        } else if(story.ballots > 1) {
            title = lead.name + " Elected Speaker on the " + ordinal(story.ballots) + " Ballot";
            parts.push(tag(lead) + " was elected " + post + " on the " + ordinal(story.ballots) + " ballot" + count + (last && posts.minLeader ? " over " + posts.minLeader.name : "") + "." + rest);
            if(story.fell) parts.push(story.fell + ", the " + PARTY_WORD[told.majority] + "' nominee, withdrew" + (floor && floor.first ? ": " + floor.first.votes + " on the first ballot, " + floor.needed + " needed" : "") + ".");
            else if(floor && floor.first) parts.push("The first ballot: " + floor.first.votes + ", " + some(floor.first.stray, told.majority) + " holding out.");
        } else {
            /* (the same Speaker as before – not a party's leader whom a new majority has made one) */
            const again = story.changed === false && !story.flipped;
            title = lead.name + (again ? " Re-elected Speaker" : " Elected Speaker");
            parts.push(tag(lead) + " was " + (again ? "re-elected " : "elected ") + post + count + (last && posts.minLeader ? " over " + posts.minLeader.name : "") + "." + rest);
        }
        if(story.vacated) parts.push("The chair had been vacated, " + story.vacated.yes + " to " + story.vacated.no + ".");
        if(story.nominee && ballot(told.majority)) parts.push(PARTY_WORD[told.majority] + " nominated " + story.nominee + ", " + ballot(told.majority) + ".");
        const team = [posts.majLeader ? "Majority Leader: " + posts.majLeader.name + "." : "", posts.majWhip ? "Whip: " + posts.majWhip.name + "." : ""].filter(Boolean).join(" ");
        if(team) parts.push(team);
    } else {
        const post = (told.chamber === "usSenate" ? "Senate" : "State Senate") + " Majority Leader";
        title = lead.name + (story.flipped ? " Becomes " : story.changed === false ? " Re-elected " : " Elected ") + post;
        parts.push(tag(lead) + " was " + (story.changed === false ? "re-elected" : "elected") + " leader of " + body + "'s " + PARTY_WORD[told.majority] + (ballot(told.majority) ? ", " + ballot(told.majority) : story.caucus ? " without opposition" : "") + "."
            + (story.flipped ? " " + PARTY_WORD[told.majority] + " take the majority." : ""));
        if(posts.majWhip) parts.push("Whip: " + posts.majWhip.name + ".");
    }
    /* (the other side of the chamber, by its leader's own party) */
    const across = posts.minLeader && PARTY_WORD[posts.minLeader.party] ? posts.minLeader.party : minority;
    if(posts.minLeader && !story.vacated) parts.push(PARTY_WORD[across] + ": Leader " + posts.minLeader.name + (ballot(across) ? " (" + ballot(across) + ")" : "") + (posts.minWhip ? ", Whip " + posts.minWhip.name : "") + ".");
    return [{ scope: federal ? "nation" : "state", title, news: parts.join(" "), portrait: top }];
};

/* given = { env, settings, store() (a corner of the save, or null), notify(event), log(message, error),
             other (optional: another mod with leadership elections of its own – { present(), writable(),
             keep(result) }),
             ask (optional: a question put to the player – ({ kind, title, text, choices: [{ id, label,
             tone ("yes" | "no" | "D" | "R", for the colour) }] }) → a promise of the chosen id) } */
const createLeaders = given => {
    const { env, settings } = given;
    const log = given.log || (() => {});
    const other = given.other || null;
    /* Does another mod hold leadership elections too? */
    const otherHolds = () => { try { return Boolean(other && typeof other.present === "function" && other.present()); } catch(error) { return false; } };
    /* This mod's elections are on – and, where another mod holds its own, can be handed over to it (if they
       cannot, two mods would both seat leaders: this one stands back). */
    const enabled = () => {
        if(settings.get("leadership") === false) return false;
        if(!otherHolds()) return true;
        try { return typeof other.writable !== "function" || other.writable() === true; } catch(error) { return false; }
    };
    const plans = {};
    /* (has the game taken the top post's vote itself in the turn that is being played?) */
    const voted = {};

    const book = () => {
        let data = null;
        try { data = given.store(); } catch(error) { data = null; }
        if(!data) return null;
        if(!data.leaders || typeof data.leaders !== "object") data.leaders = { salt: Math.floor(Math.random() * 4294967296), seats: {}, log: [] };
        return data.leaders;
    };
    /* What is kept of a chamber whose elections wait for the player (see `prepare`). */
    const keptFor = chamber => { const pages = book(); const found = pages && pages.pending ? pages.pending[chamber] : null; return found && typeof found === "object" ? found : null; };
    const forget = chamber => { const pages = book(); if(pages && pages.pending) delete pages.pending[chamber]; };
    const charactersOf = chamber => [].concat(...CHAMBERS[chamber].members.map(name => { const list = env.get(name); return Array.isArray(list) ? list.filter(people.isPerson) : []; }));
    const seatsOf = characters => { const out = { D: 0, R: 0 }; characters.forEach(character => { const party = people.letter(character[people.F.party]); if(party) out[party] += 1; }); return out; };
    /* The party a chamber is organised by: the one with more seats – and an evenly split Senate by the
       Vice-President's (the game takes the President's: at the turn of a presidency both are sworn in before
       the Senate votes). Any other even chamber is left to the game: null. */
    const holding = (chamber, seats) => {
        if(seats.D !== seats.R) return seats.D > seats.R ? "D" : "R";
        if(chamber !== "usSenate") return null;
        const breaker = ["vicePresident", "usPresident", "vicePresidentElect"].map(name => env.get(name)).find(people.isPerson);
        return breaker ? people.letter(breaker[people.F.party]) : null;
    };
    const playerSits = chamber => {
        const player = env.get("player");
        return people.isPerson(player) && people.officeId(player) === CHAMBERS[chamber].job;
    };
    const ownId = () => (env.playerId ? env.playerId() : null);
    const proteges = () => {
        const ids = new Set();
        const list = env.get("protegeArray");
        (Array.isArray(list) ? list : []).forEach(item => { const id = people.isPerson(item) ? people.idOf(item) : item && typeof item === "object" ? item.id : item; if(id !== null && id !== undefined) ids.add(id); });
        return ids;
    };
    const guarded = () => {
        const ids = proteges();
        const own = ownId();
        if(own !== null && own !== undefined) ids.add(own);
        return ids;
    };
    const listed = lists => {
        const ids = [];
        const gather = value => { if(Array.isArray(value)) value.forEach(entry => { if(entry && people.isPerson(entry.candidate)) ids.push(people.idOf(entry.candidate)); }); else if(value && typeof value === "object") Object.keys(value).forEach(key => gather(value[key])); };
        gather(lists);
        return ids;
    };

    /* After every turn: the Senate's posts are put in order where another mod keeps them (`order`); the news
       of the turn's elections goes into the News tab; how many seats each party holds is noted (after an
       election that says what a caucus lost); and a motion to vacate the chair may be moved – one the player
       left unanswered and played on from is held without them first. */
    const weekly = () => {
        try { order(); } catch(error) { log("could not put the Senate's posts in order", error); }
        flush();
        const pages = book();
        if(!pages || !enabled()) return;
        const week = env.week();
        if(week >= 2 && week <= 44) Object.keys(CHAMBERS).forEach(chamber => {
            const characters = charactersOf(chamber);
            if(characters.length) pages.seats[chamber] = Object.assign({ n: characters.length }, seatsOf(characters));
        });
        const failed = error => log("could not hold the vote on a motion to vacate", error);
        try {
            if(pages.motion && pages.motion.open && (pages.motion.year !== env.year() || pages.motion.week !== week)) {
                pages.motion.open = false;
                /* (the motion as it was moved: the same member, the same House) */
                const left = chair({ year: pages.motion.year, week: pages.motion.week });
                if(left && people.idOf(left.speaker) === pages.motion.speaker) motion(left, { absent: true }).catch(failed);
                return;
            }
            const found = moved();
            if(found) motion(found).catch(failed);
        } catch(error) { failed(error); }
    };

    /* A chamber as its caucuses see it: who sits, who led going in, and each party's members with what they
       bring to an election. Null where there is nothing to hold one with, or nobody has a majority.
       `going`: the chamber as it stood when its elections began, where they have begun already (kept in the
       save: by now the game may have seated some of the new leaders). */
    const setting = (chamber, going) => {
        const def = CHAMBERS[chamber];
        const characters = charactersOf(chamber);
        const lists = env.get(def.lists);
        if(characters.length < 5 || !lists || typeof lists !== "object") return null;
        const seats = seatsOf(characters);
        const majority = holding(chamber, seats);
        if(!majority) return null;
        const year = env.year();
        const pages = book();
        const salt = pages ? pages.salt : 0;
        const before = going ? going.before || null : pages && pages.seats[chamber] ? pages.seats[chamber] : null;
        const held = name => people.idOf(env.get(def.posts[name]));
        const partyOfPost = name => { const character = env.get(def.posts[name]); return people.isPerson(character) ? people.letter(character[people.F.party]) : null; };
        const wasMajority = going ? going.was || null : partyOfPost(def.speaker ? "speaker" : "majLeader");
        const parties = {};
        ["D", "R"].forEach(party => {
            /* The posts the party's leaders hold going in: in the majority the Speaker (where there is one),
               the floor leader and the whip; in the minority the leader and the whip. */
            const ladder = going ? Object.assign({ top: null, second: null, third: null }, going.ladders && going.ladders[party]) : wasMajority === party
                ? (def.speaker ? { top: held("speaker"), second: held("majLeader"), third: held("majWhip") } : { top: held("majLeader"), second: held("majWhip"), third: null })
                : { top: held("minLeader"), second: held("minWhip"), third: null };
            const topTitles = def.speaker ? [def.titles.speaker, def.titles.minLeader] : [def.titles.majLeader, def.titles.minLeader];
            const members = people.rankStanding(characters.filter(character => people.letter(character[people.F.party]) === party)
                .map(character => people.memberOf(character, { word: def.word, year, posts: ladder, titles: topTitles })));
            const longest = members.map(member => member.years).sort((a, b) => b - a)[Math.min(members.length - 1, Math.floor(members.length / 10))] || 0;
            const ctx = { chamber, party, majority: majority === party, posts: majority === party && def.speaker ? 3 : 2, lostMajority: wasMajority === party && majority !== party,
                lost: before && before.n > 0 ? Math.max(0, (before[party] - seats[party]) / before.n) : 0, longService: Math.max(6, Math.min(18, longest)),
                rng: key => new Rng("leaders|" + salt + "|" + year + "|" + key) };
            parties[party] = { members, ctx, ladder };
        });
        return { def, chamber, characters, lists, seats, majority, year, held, wasMajority, before, parties, byId: new Map(characters.map(character => [people.idOf(character), character])) };
    };

    /* The caucuses vote: what each party decides for a chamber. Returns the plan, or null where the game is
       left to itself (and where the player sits: there the caucuses vote as the game asks them, see below –
       unless the player has let the vote go by: `going`, what was kept of the chamber for them). */
    const decide = (chamber, going) => {
        const sits = playerSits(chamber);
        if(sits && !going) return null;
        const base = setting(chamber, going || null);
        if(!base) return null;
        const { def, characters, majority, held, wasMajority, byId, year } = base;
        const keep = guarded();
        if(listed(base.lists).some(id => keep.has(id))) return null;
        const out = { chamber, year, majority, picks: {}, story: {} };
        const slates = {};
        /* (a player who was not there stands for nothing) */
        const apart = sits ? [ownId()] : [];
        ["D", "R"].forEach(party => { slates[party] = Object.assign({ slate: engine.slate(base.parties[party].members, base.parties[party].ctx, { exclude: apart }) }, base.parties[party]); });
        const major = slates[majority], minor = slates[majority === "D" ? "R" : "D"];
        if(!major.slate.top || !minor.slate.top) return null;
        const pick = (name, member) => { if(member && byId.has(member.id)) out.picks[name] = byId.get(member.id); };
        if(def.speaker) {
            const nominee = major.slate.top.winner;
            const result = engine.floor(major.members, nominee, Object.assign({}, major.ctx, { seats: characters.length, minority: base.seats[majority === "D" ? "R" : "D"], fresh: !nominee.top, barred: apart }));
            pick("speaker", result.speaker);
            /* (a Speaker from outside the slate leaves the rest of it as it was elected) */
            const taken = new Set([result.speaker.id]);
            const next = [major.slate.second && major.slate.second.winner, major.slate.third && major.slate.third.winner, result.speaker.id !== nominee.id && !result.fell ? nominee : null].filter(member => member && !taken.has(member.id));
            pick("majLeader", next[0]);
            pick("majWhip", next[1]);
            out.story = { ballots: result.ballots, fell: result.fell ? result.fell.name : null, coalition: result.coalition, ousted: major.slate.top.ousted, changed: held("speaker") !== result.speaker.id,
                floor: result.tally, nominee: nominee.name };
        } else {
            pick("majLeader", major.slate.top.winner);
            pick("majWhip", major.slate.second && major.slate.second.winner);
            out.story = { ousted: major.slate.top.ousted, changed: (wasMajority === majority ? held("majLeader") : held("minLeader")) !== major.slate.top.winner.id };
        }
        pick("minLeader", minor.slate.top.winner);
        pick("minWhip", minor.slate.second && minor.slate.second.winner);
        out.story.minorityOusted = minor.slate.top.ousted;
        out.story.flipped = Boolean(wasMajority) && wasMajority !== majority;
        /* (the caucuses' own ballots for their top posts: null where nobody was opposed) */
        out.story.caucus = { [majority]: ballotsOf(major.slate.top, major.members), [majority === "D" ? "R" : "D"]: ballotsOf(minor.slate.top, minor.members) };
        return out;
    };

    /* A caucus's ballots as they are told: [[{ name, votes }]], a ballot a row – null where nobody was opposed. */
    const ballotsOf = (result, members) => {
        if(!result || result.unopposed) return null;
        const names = new Map(members.map(member => [member.id, member.name]));
        return result.rounds.map(round => round.map(item => ({ name: names.get(item.id) || "", votes: item.votes })));
    };
    const entryFor = character => ({ candidate: character, votes: 0, score: 0 });
    const side = party => (party === "D" ? "dem" : "rep");
    /* The names of a party's posts in a chamber, top first. */
    const postsOf = (def, majority) => (majority ? (def.speaker ? ["speaker", "majLeader", "majWhip"] : ["majLeader", "majWhip"]) : ["minLeader", "minWhip"]);

    /* ---------- where the player sits ---------- */

    /* The game has drawn up its lists and is about to ask the player. The other party's team is chosen as
       anywhere else; of the player's own, who stands for its top post – the player apart, who has not said. */
    const prepare = chamber => {
        const base = setting(chamber);
        if(!base) return null;
        const { def, majority, byId } = base;
        const player = env.get("player");
        const mine = people.isPerson(player) ? people.letter(player[people.F.party]) : null;
        const own = ownId();
        if(!mine || own === null || own === undefined || !byId.has(own)) return null;
        const wards = proteges();
        if(listed(base.lists).some(id => wards.has(id))) return null;
        const theirs = mine === "D" ? "R" : "D";
        const out = { live: true, chamber, year: base.year, majority, mine, theirs, own, base, picks: {}, story: {}, stage: {} };
        /* (No floor fight is told where the player votes on the floor: the game's one ballot is the election.) */
        const slate = engine.slate(base.parties[theirs].members, base.parties[theirs].ctx);
        if(!slate.top) return null;
        const names = postsOf(def, theirs === majority);
        [slate.top, slate.second, slate.third].forEach((result, at) => { if(result && names[at] && byId.has(result.winner.id)) out.picks[names[at]] = byId.get(result.winner.id); });
        out.story.minorityOusted = theirs !== majority && slate.top.ousted;
        /* (the other party's own ballot for its top post, for the news: null where nobody was opposed) */
        out.story.caucus = { [theirs]: ballotsOf(slate.top, base.parties[theirs].members) };
        if(def.speaker && theirs === majority) out.story.nominee = slate.top.winner.name;
        const field = engine.elect(base.parties[mine].members, base.parties[mine].ctx, { post: "top", exclude: [own] });
        if(!field) return null;
        const theirTop = out.picks[names[0]];
        if(!theirTop) return null;
        const entries = field.field.map(item => entryFor(byId.get(item.id)));
        if(def.speaker) {
            if(!base.lists.speaker) return null;
            base.lists.speaker[side(mine)] = entries;
            base.lists.speaker[side(theirs)] = [entryFor(theirTop)];
        } else {
            base.lists[side(mine) + "PartyLeader"] = entries;
            base.lists[side(theirs) + "PartyLeader"] = [entryFor(theirTop)];
        }
        /* Kept in the save until the leaders are seated: the game may be loaded again before the player votes. */
        const pages = book();
        if(pages) {
            if(!pages.pending || typeof pages.pending !== "object") pages.pending = {};
            out.kept = pages.pending[chamber] = { year: base.year, was: base.wasMajority, before: base.before ? Object.assign({}, base.before) : null,
                ladders: { D: Object.assign({}, base.parties.D.ladder), R: Object.assign({}, base.parties.R.ladder) },
                picks: Object.keys(out.picks).reduce((ids, name) => { ids[name] = people.idOf(out.picks[name]); return ids; }, {}), minorityOusted: Boolean(out.story.minorityOusted),
                caucus: slate.top.unopposed ? null : slate.top.rounds.map(round => round.map(item => [item.id, item.votes])), stood: null, last: false };
        }
        return out;
    };
    /* The same plan made again from what was kept: for a game loaded since the lists were drawn up. (The
       lists themselves are in the save as they stood.) */
    const revive = chamber => {
        const going = keptFor(chamber);
        if(!going || going.year !== env.year() || !playerSits(chamber) || otherHolds()) return null;
        const base = setting(chamber, going);
        if(!base) return null;
        const player = env.get("player");
        const mine = people.isPerson(player) ? people.letter(player[people.F.party]) : null;
        const own = ownId();
        if(!mine || own === null || own === undefined || !base.byId.has(own)) return null;
        const picks = {};
        Object.keys(going.picks || {}).forEach(name => { if(base.byId.has(going.picks[name])) picks[name] = base.byId.get(going.picks[name]); });
        const theirs = mine === "D" ? "R" : "D";
        const names = new Map(base.parties[theirs].members.map(member => [member.id, member.name]));
        const story = { minorityOusted: Boolean(going.minorityOusted), caucus: { [theirs]: Array.isArray(going.caucus) ? going.caucus.map(round => round.map(pair => ({ name: names.get(pair[0]) || "", votes: pair[1] }))) : null } };
        if(base.def.speaker && theirs === base.majority && picks.speaker) story.nominee = people.nameOf(picks.speaker);
        return { live: true, chamber, year: base.year, majority: base.majority, mine, theirs, own, base, picks, story, stage: {},
            kept: going, stood: Array.isArray(going.stood) ? going.stood : null, last: Boolean(going.last) };
    };
    /* Is a plan about the chamber as the game has it now? (Another save may have been loaded since.) */
    const current = plan => {
        const now = charactersOf(plan.chamber), then = plan.base.characters;
        return plan.year === env.year() && now.length === then.length && now[0] === then[0] && now[now.length - 1] === then[then.length - 1];
    };

    /* The list the player's party votes on at a stage: its top post, or (the majority of a chamber with a
       Speaker) its floor leader. */
    const stageList = (plan, post, entries) => {
        const lists = env.get(plan.base.def.lists);
        if(!lists) return null;
        const speakers = post === "top" && plan.base.def.speaker;
        const holder = speakers ? lists.speaker : lists, key = speakers ? side(plan.mine) : side(plan.mine) + "PartyLeader";
        if(!holder) return null;
        if(entries) holder[key] = entries;
        return Array.isArray(holder[key]) ? holder[key] : null;
    };
    /* Who leads the player's party now, as the model has them. */
    const leadOf = plan => {
        const def = plan.base.def;
        const character = env.get(def.posts[postsOf(def, plan.mine === plan.majority)[0]]);
        const members = plan.base.parties[plan.mine].members;
        return people.isPerson(character) ? members.find(member => member.id === people.idOf(character)) || null : null;
    };
    /* (whoever held the party's top post going in and does not hold it now is out of its leadership) */
    const goneOf = (plan, lead) => plan.base.parties[plan.mine].members.filter(member => member.top && (!lead || member.id !== lead.id)).map(member => member.id);

    /* The player's party is about to vote at a stage: the field is settled – the player in it if their name
       is on the list – and the list is the field. */
    const stageOpen = (plan, post) => {
        const list = stageList(plan, post);
        if(!list) return;
        const mine = plan.base.parties[plan.mine];
        let lead = null, out = [];
        if(post !== "top") {
            lead = leadOf(plan);
            if(!lead) return;
            out = goneOf(plan, lead).concat([lead.id]);
        }
        /* (the player stands if their name is on the list – whatever the caucus would have made of them
           otherwise; not for a post under the one they have just been given) */
        const stands = !(lead && lead.id === plan.own) && list.some(entry => entry && people.idOf(entry.candidate) === plan.own);
        out = out.filter(id => id !== plan.own).concat(stands ? [] : [plan.own]);
        const result = engine.elect(mine.members, mine.ctx, { post: post === "top" ? "top" : "second", lead, exclude: out, also: stands ? [plan.own] : [], abstain: [plan.own] });
        if(!result) return;
        const had = new Map(list.map(entry => [people.idOf(entry && entry.candidate), entry]));
        stageList(plan, post, result.field.filter(item => plan.base.byId.has(item.id)).map(item => had.get(item.id) || entryFor(plan.base.byId.get(item.id))));
        plan.stage[post] = result;
        /* (who stood for the top post: afterwards that says whether a sitting leader lost it) */
        if(post === "top") { plan.stood = result.field.map(item => item.id); if(plan.kept) plan.kept.stood = plan.stood; }
    };
    /* The game has counted everybody's vote but the player's: the count is the caucus's ballot. */
    const stageCount = (plan, post) => {
        const result = plan.stage[post], list = stageList(plan, post);
        if(!result || !list) return;
        const ballot = new Map(result.rounds[0].map(item => [item.id, item.votes]));
        list.forEach(entry => { const id = people.idOf(entry && entry.candidate); if(ballot.has(id)) entry.votes = ballot.get(id); });
    };
    /* The game holds a vote of the player's party without the player, who has played on: the caucus's choice
       is the one name on the list. (A list with the player's own name on it is left as it is.) */
    const only = (plan, post) => {
        const result = plan.stage[post], list = stageList(plan, post);
        if(!result || !list || list.some(entry => people.idOf(entry && entry.candidate) === plan.own)) return;
        const entry = list.find(item => people.idOf(item && item.candidate) === result.winner.id);
        if(entry) stageList(plan, post, [entry]);
    };
    /* The Speaker is elected: who stands for the majority's floor leader, where that is the player's party. */
    const stageSecond = plan => {
        const lead = leadOf(plan);
        if(!lead) return;
        const mine = plan.base.parties[plan.mine];
        const result = engine.elect(mine.members, mine.ctx, { post: "second", lead, exclude: goneOf(plan, lead).concat([lead.id, plan.own]) });
        if(result) stageList(plan, "second", result.field.filter(item => plan.base.byId.has(item.id)).map(item => entryFor(plan.base.byId.get(item.id))));
    };

    /* Put somebody in a post the game has just filled with somebody else: the post, the two records, the history. */
    const seat = (chamber, name, character) => {
        const def = CHAMBERS[chamber];
        const now = env.get(def.posts[name]);
        if(!people.isPerson(character) || (people.isPerson(now) && people.idOf(now) === people.idOf(character))) return false;
        if(people.isPerson(now) && guarded().has(people.idOf(now))) return false;
        const year = env.year(), title = def.titles[name];
        const holds = job => job && job.title === title;
        let entry = { title, start: year, end: year + 2 };
        if(people.isPerson(now) && Array.isArray(now[people.F.history])) {
            const theirs = now[people.F.history];
            const at = theirs.findIndex(job => holds(job) && Number(job.start) === year);
            if(at !== -1) entry = theirs.splice(at, 1)[0];
            else {
                /* (somebody the game kept on, their line run on into the new term: it ends here) */
                const kept = theirs.find(job => holds(job) && Number(job.start) < year && Number(job.end) > year);
                if(kept) { entry = { title, start: year, end: Number(kept.end) }; kept.end = year; }
            }
        }
        if(!Array.isArray(character[people.F.history])) character[people.F.history] = [];
        const lines = character[people.F.history];
        /* (somebody who held the post until now stays on: their line runs on, as the game writes it) */
        const running = lines.find(job => holds(job) && Number(job.start) < year && Number(job.end) === year);
        if(running) running.end = entry.end;
        else if(!lines.some(job => holds(job) && Number(job.start) === year)) lines.splice(Math.min(1, lines.length), 0, { title: entry.title, start: entry.start, end: entry.end });
        if(!env.put(def.posts[name], character)) return false;
        const history = env.get(def.history[name]);
        if(Array.isArray(history)) {
            const made = snapshotOf(character);
            if(people.isPerson(now) && history.length && history[0] && history[0][4] === now[people.F.first] && history[0][5] === now[people.F.last]) history[0] = made;
            else history.unshift(made);
        }
        return true;
    };

    /* The game's News tab: what is to go into it once the turn is played (the game clears its lists at the
       turn of a year, after the chambers have chosen). */
    let waiting = [];
    const NEWS_ORDER = ["stateSenate", "stateHouse", "usSenate", "usHouse"];
    const post = (scope, title, text, character, chamber) => { if(people.isPerson(character)) waiting.push({ scope, chamber: chamber || "usHouse", item: { title, news: text, portrait: character } }); };
    const flush = () => {
        const items = waiting.slice().sort((a, b) => NEWS_ORDER.indexOf(a.chamber) - NEWS_ORDER.indexOf(b.chamber));
        waiting = [];
        items.forEach(entry => {
            const list = env.get(entry.scope === "state" ? "stateNews" : "nationNews");
            if(Array.isArray(list)) list.unshift(Object.assign(entry.item, { week: env.week() }));
        });
    };

    /* What is told and kept of a chamber's elections. */
    const tell = (plan, whips, quietly) => {
        const def = CHAMBERS[plan.chamber];
        const pages = book();
        const told = { chamber: plan.chamber, year: plan.year, majority: plan.majority, story: plan.story,
            chosen: Object.keys(plan.picks).reduce((out, name) => { out[name] = people.nameOf(plan.picks[name]); return out; }, {}), whips,
            posts: Object.keys(def.posts).reduce((out, name) => { const character = env.get(def.posts[name]); out[name] = people.isPerson(character) ? { id: people.idOf(character), name: people.nameOf(character), party: people.letter(character[people.F.party]), state: String(character[people.F.state] || "").toUpperCase() } : null; return out; }, {}) };
        if(pages) { pages.log.push(told); if(pages.log.length > LOG_KEEP) pages.log = pages.log.slice(-LOG_KEEP); }
        try { newsOf(told).forEach(item => post(item.scope, item.title, item.news, env.get(def.posts[item.portrait]), plan.chamber)); } catch(error) { log("could not write the news of " + plan.chamber, error); }
        if(!quietly && typeof given.notify === "function") given.notify(told);
        return told;
    };

    /* Where the player sits, everybody is seated and the player has voted: the whips are put right – the
       other party's as it chose them, the player's own party's round whoever leads it now. */
    const finishLive = plan => {
        const def = CHAMBERS[plan.chamber];
        const { byId } = plan.base;
        const seated = name => people.idOf(env.get(def.posts[name]));
        const whips = {};
        const theirNames = postsOf(def, plan.theirs === plan.majority);
        if(plan.picks[theirNames[0]] && seated(theirNames[0]) === people.idOf(plan.picks[theirNames[0]])) {
            const whip = theirNames[theirNames.length - 1];
            if(plan.picks[whip]) whips[whip] = seat(plan.chamber, whip, plan.picks[whip]);
        }
        const lead = leadOf(plan);
        if(lead) {
            const mine = plan.base.parties[plan.mine], names = postsOf(def, plan.mine === plan.majority);
            const whip = names[names.length - 1];
            const out = goneOf(plan, lead).concat([lead.id], names.slice(1, -1).map(seated).filter(id => id !== null), Array.from(guarded()));
            const result = engine.elect(mine.members, mine.ctx, { post: names.length === 3 ? "third" : "second", lead, exclude: out });
            if(result && byId.has(result.winner.id)) whips[whip] = seat(plan.chamber, whip, byId.get(result.winner.id));
            const was = mine.ladder.top;
            plan.story = Object.assign(plan.story, { ousted: was !== null && was !== lead.id && Array.isArray(plan.stood) && plan.stood.includes(was), changed: was !== lead.id,
                flipped: Boolean(plan.base.wasMajority) && plan.base.wasMajority !== plan.majority });
        }
        /* (the floor's count is the game's own, the player's vote in it) */
        if(def.speaker) {
            const lists = env.get(def.lists);
            const votesOf = name => {
                const holder = env.get(def.posts[name]);
                if(!people.isPerson(holder) || !lists || !lists.speaker) return null;
                const entry = [].concat(lists.speaker.dem || [], lists.speaker.rep || []).find(item => item && people.isPerson(item.candidate) && people.idOf(item.candidate) === people.idOf(holder));
                return entry && Number.isFinite(Number(entry.votes)) ? Number(entry.votes) : null;
            };
            const votes = votesOf("speaker"), across = votesOf("minLeader"), seats = plan.base.characters.length;
            if(votes !== null && across !== null && votes > across && votes + across <= seats && votes + across >= seats - 2) plan.story.floor = { needed: Math.floor(seats / 2) + 1, first: null, last: { votes, other: across, stray: 0, present: 0 } };
        }
        /* (the player has just watched it on the game's own screens: kept, not announced) */
        tell(plan, whips, true);
        forget(plan.chamber);
        flush();
    };

    /* Another mod holds leadership elections of its own: it is told whom the chamber's caucuses chose –
       the people in the posts now – and keeps them.
         under – the party it gives the majority's posts to, where that has been seen (`order`) */
    const handOver = (chamber, under) => {
        if(!otherHolds() || typeof other.keep !== "function") return false;
        const def = CHAMBERS[chamber];
        const holder = name => env.get(def.posts[name]);
        const partyOf = name => (people.isPerson(holder(name)) ? people.letter(holder(name)[people.F.party]) : null);
        const majority = partyOf(def.speaker ? "speaker" : "majLeader"), minority = partyOf("minLeader");
        const parties = {};
        if(majority) parties[majority] = { leader: people.idOf(holder("majLeader")), deputy: people.idOf(holder("majWhip")) };
        if(minority && minority !== majority) parties[minority] = { leader: people.idOf(holder("minLeader")), deputy: people.idOf(holder("minWhip")) };
        /* (`majority`, `members`, `under`: it gives the majority's posts to the party it counts as the majority itself) */
        const given = { chamber, year: env.year(), speaker: def.speaker ? people.idOf(holder("speaker")) : null, parties, majority, members: charactersOf(chamber) };
        if(under) given.under = under;
        try { if(other.keep(given) === true) return true; log("the other mod's record could not be written: it may hold elections of its own in " + chamber); }
        catch(error) { log("could not hand the leadership elections of " + chamber + " to the other mod", error); }
        return false;
    };

    /* ---------- the Senate's posts, where another mod keeps them ---------- */

    /* Somebody is put in a post another holds: the post, the two records, the history.
         how.since – the year their time in the post began (in this Congress)
         how.stood – the holder's own time in it stands, and ends with this year. Otherwise it never was: their
                     line for it is taken out, and their entry in the post's history becomes the new holder's.
         how.left  – the id of whoever had the post before and has left the chamber: their time in it ends
                     with this year (in the post's history, where they are still to be found).
       An entry in a post's history is the game's copy of somebody as they were: whoever's time ends has the
       line ended there as well. And where nobody's does and the post has been the new holder's since the
       Congress began, an entry of this Congress at the head of the list is of somebody who never had it –
       the game's own choice, where another mod then seated its own – and becomes the new holder's. */
    const place = (chamber, name, character, how) => {
        const def = CHAMBERS[chamber];
        const now = env.get(def.posts[name]);
        if(!people.isPerson(character) || (people.isPerson(now) && people.idOf(now) === people.idOf(character))) return false;
        const year = env.year(), first = congressOf(year), end = first + 2, title = def.titles[name];
        const holds = job => job && job.title === title;
        const out = people.isPerson(now) ? now : null;
        if(out && Array.isArray(out[people.F.history])) {
            const theirs = out[people.F.history];
            if(how.stood) theirs.forEach(job => { if(holds(job) && Number(job.start) <= year && Number(job.end) > year) job.end = year; });
            /* (the line that runs on: begun in this Congress, it goes; an older one that was made to run on
               is of a time they did hold the post, and ends where this Congress began) */
            else for(let at = theirs.length - 1; at >= 0; at -= 1) {
                const job = theirs[at];
                if(!holds(job) || Number(job.end) <= year) continue;
                if(Number(job.start) >= first) theirs.splice(at, 1);
                else job.end = first;
            }
        }
        if(!Array.isArray(character[people.F.history])) character[people.F.history] = [];
        const lines = character[people.F.history];
        /* (a line of theirs for the post in this Congress – cut short, or begun late – is the one: it runs
           from `since` to the Congress's end. One that ended as this Congress began runs on, as the game writes
           a leader it keeps on.) */
        const own = lines.filter(job => holds(job) && Number(job.start) >= first && Number(job.end) >= Math.min(year, how.since));
        const kept = how.since === first ? lines.find(job => holds(job) && Number(job.start) < first && Number(job.end) === first) : null;
        if(own.length) {
            own[0].start = Math.min(Number(own[0].start), how.since);
            own[0].end = end;
            own.slice(1).forEach(job => lines.splice(lines.indexOf(job), 1));
        } else if(kept) kept.end = end;
        else lines.splice(Math.min(1, lines.length), 0, { title, start: how.since, end });
        if(!env.put(def.posts[name], character)) return false;
        const history = env.get(def.history[name]);
        if(Array.isArray(history)) {
            const over = how.stood && out ? people.idOf(out) : how.left;
            const ended = over !== null && over !== undefined;
            if(ended) {
                const gone = history.find(item => Array.isArray(item) && item[SNAPSHOT_ID] === over);
                (gone && Array.isArray(gone[SNAPSHOT_LINES]) ? gone[SNAPSHOT_LINES] : []).forEach(job => { if(holds(job) && Number(job.start) <= year && Number(job.end) > year) job.end = year; });
            }
            const made = snapshotOf(character);
            const head = Array.isArray(history[0]) ? history[0] : null;
            const of = person => Boolean(person) && Boolean(head) && head[SNAPSHOT_ID] === people.idOf(person);
            const never = Boolean(head) && !ended && how.since === first && Array.isArray(head[SNAPSHOT_LINES]) && head[SNAPSHOT_LINES].some(job => holds(job) && Number(job.end) > first);
            if(of(character) || (!how.stood && of(out)) || never) history[0] = made;
            else history.unshift(made);
        }
        return true;
    };

    /* Another mod that keeps the Senate's leaders in their posts gives the majority's two to the party it
       counts as the majority itself – in an evenly split Senate, as a rule of its own has it, not the
       Vice-President's. So the Senate is looked at again after every turn and when a game is loaded, whoever
       elected its leaders: each party's leader and whip belong in its own pair of posts, the majority's being
       the party the chamber is organised by (`holding`).

       Nothing is done unless all four posts are held by sitting members and are as the other mod's record has
       them, as far as the people in it still sit (it may be in the middle of elections of its own) – and
       nothing in a Senate one of whose four posts is the player's own. Then:
         – Two who hold each other's posts change places. Where they are back where they were when the posts
           were last in order, a mistake is put right: their lines run from when they took the posts, as if
           it had not happened. Where the chamber has changed hands, the old holder's line ends with this year
           and the new one's begins.
         – A party with nobody in either post of a pair (the other mod has filled a place that fell empty from
           the wrong caucus) elects: its caucus votes – not over a protégé of the player's who is in the post,
           and not where the player has a vote in that caucus. Of two of a party's members in a pair, whoever
           had the party's post when they were last in order is its own (not somebody who has crossed the
           floor with the other party's).
       What was changed the other mod is told, under the party it gives the majority's posts to – read off
       what it had done: the entry of its record whose people had the majority's posts. `pages.held` keeps who
       had the posts when they were last in order, and since when.
       Returns { moved: [posts], elected: [posts] } – null where there was nothing to look at. */
    const order = () => {
        const chamber = "usSenate", def = CHAMBERS[chamber];
        const pages = book();
        if(!pages || !enabled() || !otherHolds() || typeof other.kept !== "function" || typeof other.keep !== "function") return null;
        const year = env.year(), first = congressOf(year);
        const characters = charactersOf(chamber);
        const lead = holding(chamber, seatsOf(characters));
        if(!lead) return null;
        const across = lead === "D" ? "R" : "D";
        const names = Object.keys(def.posts);
        const byId = new Map(characters.map(character => [people.idOf(character), character]));
        const partyOf = character => (character ? people.letter(character[people.F.party]) : null);
        /* (a post's holder, if they sit in the chamber) */
        const at = name => { const id = people.idOf(env.get(def.posts[name])); return id !== null && id !== undefined && byId.has(id) ? byId.get(id) : null; };
        const idAt = name => people.idOf(at(name));
        if(names.some(name => !partyOf(at(name)))) return null;
        const mine = ownId();
        if(mine !== null && mine !== undefined && names.some(name => idAt(name) === mine)) return null;
        /* The other mod's record: each of its two entries has its people in one pair of posts – whoever of
           them still sits (it leaves a post alone whose member it cannot find). */
        let theirs = null;
        try { theirs = other.kept(chamber); } catch(error) { theirs = null; }
        if(!theirs || !theirs.D || !theirs.R) return null;
        const sides = {};
        let agreed = true;
        ["D", "R"].forEach(key => [["leader", "majLeader", "minLeader"], ["deputy", "majWhip", "minWhip"]].forEach(([field, major, minor]) => {
            const id = theirs[key][field];
            /* (not decided yet: it is in the middle of its elections) */
            if(id === undefined) { agreed = false; return; }
            if(id === null || !byId.has(id)) return;
            const side = idAt(major) === id ? "major" : idAt(minor) === id ? "minor" : null;
            if(!side || (sides[key] && sides[key] !== side)) agreed = false;
            sides[key] = side;
        }));
        if(!agreed || (!sides.D && !sides.R) || sides.D === sides.R) return null;
        const under = sides.D === "major" || sides.R === "minor" ? "D" : "R";
        if(!pages.held || typeof pages.held !== "object") pages.held = {};
        let last = pages.held[chamber];
        if(!last || last.congress !== first || !last.posts || !last.since) {
            /* (not looked at yet this Congress: as this mod's elections left the posts, if they were its) */
            const told = (Array.isArray(pages.log) ? pages.log : []).slice().reverse().find(item => item && item.chamber === chamber && item.year >= first && item.posts) || null;
            last = told ? { congress: first, majority: told.majority, posts: {}, since: {} } : null;
            if(last) names.forEach(name => { last.posts[name] = told.posts[name] ? told.posts[name].id : null; last.since[name] = told.year; });
        }
        const wards = guarded();
        /* (the caucus the player has a vote in) */
        const votes = playerSits(chamber) ? partyOf(env.get("player")) : null;
        /* (since when somebody has had a post, by their record: their line for it that runs on) */
        const began = (character, title, otherwise) => {
            const line = (Array.isArray(character[people.F.history]) ? character[people.F.history] : []).find(job => job && job.title === title && Number(job.start) <= year && Number(job.end) > year);
            return line ? Math.max(first, Number(line.start)) : otherwise;
        };
        const leaders = {};
        /* A caucus elects somebody for a post it has nobody in: its leader (kind 0), or the whip round the
           leader it has (kind 1). Nobody the player has under their wing. */
        const choose = (party, kind) => {
            const ladders = {};
            [lead, across].forEach(side => {
                const top = kind === 0 ? [at("majLeader"), at("minLeader")].find(character => partyOf(character) === side) || null : leaders[side] || null;
                const second = [at("majWhip"), at("minWhip")].find(character => partyOf(character) === side && character !== top) || null;
                ladders[side] = { top: people.idOf(top), second: people.idOf(second), third: null };
            });
            const base = setting(chamber, { before: null, was: lead, ladders });
            if(!base) return null;
            const caucus = base.parties[party];
            const ctx = Object.assign({}, caucus.ctx, { rng: key => new Rng("leaders|" + pages.salt + "|" + year + "|w" + env.week() + "|" + key) });
            const leader = kind === 1 ? caucus.members.find(member => member.id === people.idOf(leaders[party])) || null : null;
            if(kind === 1 && !leader) return null;
            const out = Array.from(wards).concat(leader ? [leader.id] : []);
            const result = engine.elect(caucus.members, ctx, kind === 0 ? { post: "top", exclude: out } : { post: "second", lead: leader, exclude: out });
            return result && byId.has(result.winner.id) ? byId.get(result.winner.id) : null;
        };
        /* How somebody comes to a post (see `place`) – asked before anything is changed. */
        const how = (move, twin) => {
            const now = env.get(def.posts[move.name]);
            if(last && last.posts[move.name] === people.idOf(move.person)) return { since: last.since[move.name], stood: false };
            /* (whoever had it when the posts were last in order, if they have left the Senate) */
            const left = last && last.posts[move.name] !== null && last.posts[move.name] !== undefined && !byId.has(last.posts[move.name]) ? last.posts[move.name] : null;
            if(move.fresh || last) return { since: year, stood: Boolean(last) && people.isPerson(now) && last.posts[move.name] === people.idOf(now), left };
            /* (posts that have not been in order this Congress: they have led their party in it for as long
               as their line for the other post of the pair says) */
            return { since: began(move.person, def.titles[twin], first), stood: false };
        };
        const done = { moved: [], elected: [] };
        let stuck = false;
        POST_PAIRS.forEach((pair, kind) => {
            if(stuck) return;
            const [major, minor] = pair;
            /* (somebody made leader a moment ago is not their party's whip as well) */
            const free = pair.map(at).filter(character => !(kind === 1 && leaders[partyOf(character)] === character));
            /* (did they have their party's post of the pair when the posts were last in order?) */
            const was = character => Boolean(last) && last.posts[last.majority === partyOf(character) ? major : minor] === people.idOf(character);
            const officer = party => { const own = free.filter(character => partyOf(character) === party); return own.find(was) || own[party === lead ? 0 : own.length - 1] || null; };
            const moves = [];
            [[major, lead], [minor, across]].forEach(([name, party]) => {
                if(stuck) return;
                const holder = at(name);
                let person = officer(party), fresh = false;
                if(!person) {
                    if(wards.has(people.idOf(holder)) || votes === party) { stuck = true; return; }
                    person = choose(party, kind);
                    fresh = true;
                    if(!person) { stuck = true; return; }
                }
                if(kind === 0) leaders[party] = person;
                if(person !== holder) moves.push({ name, person, fresh });
            });
            if(stuck) return;
            const hows = moves.map(move => how(move, move.name === major ? minor : major));
            moves.forEach((move, index) => { if(place(chamber, move.name, move.person, hows[index])) (move.fresh ? done.elected : done.moved).push(move.name); });
        });
        const changed = done.moved.length + done.elected.length > 0;
        /* (or it would change them back) */
        if(changed) handOver(chamber, under);
        /* In order now? Then that is how the posts are held. */
        let cleared = 0;
        if(!stuck && POST_PAIRS.every(([major, minor]) => partyOf(at(major)) === lead && partyOf(at(minor)) === across)) {
            /* And what others left behind is cleared. Where the player sits the game holds its own vote
               again a turn late, the other mod undoes it, and neither takes everything back: a line for
               a post runs on in the record of a member who does not hold it (it goes; one made to run on
               from an earlier Congress ends where this one began), the holder has it twice or not at
               all, and the post's history has entries, their time still running, of members who sit
               there and do not hold it – or none of the holder's, or the same time of theirs told
               twice. Whoever had the post when the posts were last in order did hold it: where the
               other mod has since given it to somebody else (the Senate changed hands, and by its count
               too), their line and their entry end with this year and stay. So does the entry of a
               member whose own record has the line ended in this Congress: the other mod's elections
               came to a save in the middle of one, and replaced a leader. (An entry made in this
               session is the member's record itself until the game is saved; any other is a copy. Only
               copies are taken out, and only of a holder new to the post in this Congress: one who was
               kept on has an entry for each.) */
            names.forEach(name => {
                const holder = at(name), id = people.idOf(holder), title = def.titles[name];
                const runs = job => job && job.title === title && Number(job.start) <= year && Number(job.end) > year;
                /* (was the post theirs when the posts were last in order? Then their time in it was real) */
                const had = of => Boolean(last) && of !== null && of !== undefined && last.posts[name] === of;
                /* The holder's own line: one. The other mod gives none where an older line of theirs ends
                   with the year the Congress began – that one runs on, as the game writes a leader it
                   keeps on. Of two, the one that goes back furthest stays. */
                if(!Array.isArray(holder[people.F.history])) holder[people.F.history] = [];
                const live = holder[people.F.history];
                const mine = live.filter(runs);
                if(!mine.length) {
                    const since = had(id) ? last.since[name] : last ? year : first;
                    const before = since === first ? live.find(job => job && job.title === title && Number(job.start) < first && Number(job.end) === first) : null;
                    if(before) before.end = first + 2;
                    else live.splice(Math.min(1, live.length), 0, { title, start: since, end: first + 2 });
                    cleared += 1;
                } else {
                    const longest = mine.reduce((best, job) => (Number(job.start) < Number(best.start) ? job : best));
                    mine.forEach(job => { if(job !== longest) { live.splice(live.indexOf(job), 1); cleared += 1; } });
                }
                characters.forEach(member => {
                    const lines = member[people.F.history];
                    if(member === holder || !Array.isArray(lines)) return;
                    const theirs = had(people.idOf(member));
                    for(let index = lines.length - 1; index >= 0; index -= 1) {
                        if(!runs(lines[index])) continue;
                        if(theirs) lines[index].end = year;
                        else if(Number(lines[index].start) >= first) lines.splice(index, 1);
                        else lines[index].end = first;
                        cleared += 1;
                    }
                });
                const history = env.get(def.history[name]);
                if(!Array.isArray(history)) return;
                const whose = item => (Array.isArray(item) ? item[SNAPSHOT_ID] : undefined);
                const claims = item => Array.isArray(item) && Array.isArray(item[SNAPSHOT_LINES]) && item[SNAPSHOT_LINES].some(runs);
                const until = (item, when) => item[SNAPSHOT_LINES].forEach(job => { if(runs(job)) job.end = when; });
                /* (the year a member's own line for the post ended, if it ended in this Congress: the other
                   mod ends the line of a holder it replaces – and takes it out if it began that year) */
                const ended = member => {
                    const line = (Array.isArray(member[people.F.history]) ? member[people.F.history] : []).find(job => job && job.title === title && Number(job.start) <= year && Number(job.end) > first && Number(job.end) <= year);
                    return line ? Number(line.end) : null;
                };
                /* (from the newest down to the first entry whose time is over: the rest is the past) */
                let index = 0;
                const own = [];
                while(index < history.length && claims(history[index])) {
                    const of = whose(history[index]);
                    if(of !== id && byId.has(of)) {
                        cleared += 1;
                        /* (theirs until now, or until their own record says: the entry stays, its time
                           over – or never theirs: it goes) */
                        const stood = had(of) ? year : ended(byId.get(of));
                        if(stood !== null) until(history[index], stood);
                        else history.splice(index, 1);
                        continue;
                    }
                    if(of === id) own.push(history[index]);
                    index += 1;
                }
                if(!own.length) {
                    /* (whoever is first there has left the Senate: until this year) */
                    history.slice(0, index).forEach(item => until(item, year));
                    history.unshift(snapshotOf(holder));
                    cleared += 1;
                    return;
                }
                const copy = item => item[SNAPSHOT_LINES] !== live;
                const kept = own.find(item => !copy(item)) || own[0];
                if(live.some(job => runs(job) && Number(job.start) >= first)) own.forEach(item => { if(item !== kept && copy(item)) { history.splice(history.indexOf(item), 1); cleared += 1; } });
                /* (a copy: as their record is now) */
                if(copy(kept) && JSON.stringify(kept[SNAPSHOT_LINES]) !== JSON.stringify(live)) history[history.indexOf(kept)] = snapshotOf(holder);
            });
            const held = { congress: first, majority: lead, posts: {}, since: {} };
            names.forEach(name => { const id = idAt(name); held.posts[name] = id; held.since[name] = last && last.posts[name] === id ? last.since[name] : began(at(name), def.titles[name], last ? year : first); });
            pages.held[chamber] = held;
        }
        if(changed) log("the Senate's posts put in order: " + done.moved.concat(done.elected).join(", "));
        else if(cleared) log("the Senate's records put in order: " + cleared + " cleared");
        return done;
    };

    /* ---------- a motion to vacate the chair ---------- */

    /* The weeks one may come in: from March of a Congress's first year to October of its second. */
    const MOTION = { from: 9, until: 40, weeks: 84 };
    const congressOf = year => (year % 2 === 1 ? year : year - 1);
    /* A post changes hands in the middle of a Congress: the post, the two records – the old holder's line
       ends with this year, the new one's runs to the end of the Congress – and the history. */
    const replace = (chamber, name, character) => {
        const def = CHAMBERS[chamber];
        const now = env.get(def.posts[name]);
        if(!people.isPerson(character) || (people.isPerson(now) && people.idOf(now) === people.idOf(character))) return false;
        const year = env.year(), title = def.titles[name];
        if(people.isPerson(now) && Array.isArray(now[people.F.history])) {
            const line = now[people.F.history].find(job => job && job.title === title && Number(job.start) <= year && Number(job.end) >= year);
            if(line) line.end = year;
        }
        if(!Array.isArray(character[people.F.history])) character[people.F.history] = [];
        character[people.F.history].splice(Math.min(1, character[people.F.history].length), 0, { title, start: year, end: congressOf(year) + 2 });
        if(!env.put(def.posts[name], character)) return false;
        const history = env.get(def.history[name]);
        if(Array.isArray(history)) history.unshift(snapshotOf(character));
        return true;
    };
    /* The House as a motion finds it: its Speaker – one this mod's elections seated this Congress, and
       neither the player nor a protégé of theirs – and the Speaker's party as it stands. Null where there is
       nobody to move against. `drawn`: the week a motion was moved in, where it is voted on later. */
    const chair = drawn => {
        const def = CHAMBERS.usHouse;
        const pages = book();
        const year = env.year(), week = env.week();
        const speaker = env.get(def.posts.speaker);
        if(!pages || !people.isPerson(speaker) || guarded().has(people.idOf(speaker))) return null;
        const told = pages.log.slice().reverse().find(item => item.chamber === "usHouse" && item.year >= congressOf(year)) || null;
        if(!told || !told.posts || !told.posts.speaker || told.posts.speaker.id !== people.idOf(speaker)) return null;
        const party = people.letter(speaker[people.F.party]);
        if(!party) return null;
        const across = party === "D" ? "R" : "D";
        const held = name => people.idOf(env.get(def.posts[name]));
        const base = setting("usHouse", { before: null, was: party, ladders: { [party]: { top: held("speaker"), second: held("majLeader"), third: held("majWhip") }, [across]: { top: held("minLeader"), second: held("minWhip"), third: null } } });
        if(!base || base.majority !== party) return null;
        const members = base.parties[party].members;
        const rng = key => new Rng("leaders|" + pages.salt + "|" + (drawn ? drawn.year : year) + "|w" + (drawn ? drawn.week : week) + "|" + key);
        const ctx = Object.assign({}, base.parties[party].ctx, { rng, seats: base.characters.length, minority: base.seats[across], ballots: (told.story && told.story.ballots) || 1 });
        return { def, base, speaker, party, other: across, told, ctx, members, year, week, sits: playerSits("usHouse"), spare: members.length - (Math.floor(base.characters.length / 2) + 1) };
    };
    /* Is one moved this week? */
    const moved = () => {
        const pages = book();
        if(!pages || !enabled()) return null;
        const year = env.year(), week = env.week();
        if(year % 2 === 1 ? week < MOTION.from : week > MOTION.until) return null;
        /* (not where another mod holds its own ballots in the chamber the player sits in) */
        if(playerSits("usHouse") && otherHolds()) return null;
        const found = chair();
        if(!found) return null;
        /* (one against a Speaker) */
        if(pages.motion && pages.motion.congress === congressOf(year) && pages.motion.speaker === people.idOf(found.speaker)) return null;
        return found.ctx.rng("moved").next() < engine.vacateWeekly({ party: found.party, spare: found.spare, ballots: found.ctx.ballots }, MOTION.weeks) ? found : null;
    };
    /* A motion is moved: the House votes, and – the chair vacated – elects again.
         found – the House (`chair`); options: { absent (the player is not asked: they have played on),
         outcome (for a trial: what is to come of the vote, over the model's count) } */
    const motion = async (found, options) => {
        const set = options || {};
        const { def, base, party, ctx, members, year, week } = found;
        const id = people.idOf(found.speaker);
        const pages = book();
        if(!pages) return null;
        const own = found.sits ? ownId() : null;
        const ownMajority = found.sits && members.some(member => member.id === own);
        const asked = found.sits && !set.absent && typeof given.ask === "function";
        pages.motion = { congress: congressOf(year), speaker: id, year, week, open: asked };
        /* (after every answer: is this still the game, the week and the Speaker the question was about?) */
        const still = () => { const now = book(); return Boolean(now && now.motion && now.motion.open && now.motion.speaker === id && now.motion.week === week && env.year() === year && env.week() === week && env.get(def.posts.speaker) === found.speaker); };
        const tagOf = member => member.name + " (" + party + (member.state ? "-" + member.state : "") + ")";
        const was = found.told.posts.speaker;
        const chairMember = members.find(member => member.id === id);
        if(!chairMember) return null;
        const count = vote => engine.vacateVote(members, chairMember, ctx, { own: found.sits ? { id: own, majority: ownMajority, vote } : null });
        let vote = null;
        if(asked) {
            /* (who moves it does not hang on the player's vote) */
            const first = count(null);
            if(!first) { pages.motion.open = false; return null; }
            vote = await given.ask({ kind: "vacate", title: "Motion to Vacate the Chair", text: tagOf(first.mover) + " moves to remove Speaker " + was.name,
                choices: [{ id: "yes", label: "Remove", tone: "yes" }, { id: "no", label: "Keep", tone: "no" }, { id: "present", label: "Present" }] });
            if(!still()) return null;
        }
        const counted = count(vote);
        if(!counted) { pages.motion.open = false; return null; }
        const result = Object.assign(counted, set.outcome || {});
        let plan = null;
        if(result.passed) {
            /* The caucus chooses again – not the Speaker it has just lost, nor whoever moved to remove them,
               nor anybody it is not for the model to move: the player stands if they say so, a protégé not
               at all. */
            let stands = false;
            const vacant = "Chair vacated, " + result.yes + " to " + result.no;
            if(asked && ownMajority) {
                stands = (await given.ask({ kind: "stand", title: vacant, text: "Stand for Speaker?", choices: [{ id: "yes", label: "Stand", tone: "yes" }, { id: "no", label: "Do not stand" }] })) === "yes";
                if(!still()) return null;
            }
            const out = [id, result.mover.id].concat(Array.from(proteges()), found.sits && !stands ? [own] : []);
            const terms = { post: "top", exclude: out, also: stands ? [own] : [], abstain: found.sits && ownMajority && !stands ? [own] : [] };
            let caucus = engine.elect(members, ctx, terms);
            if(caucus && asked && ownMajority && !stands && caucus.field.length > 1) {
                const names = new Map(members.map(member => [member.id, member.name]));
                const choice = await given.ask({ kind: "nominee", title: PARTY_ADJ[party] + " Nominee for Speaker", text: "", choices: caucus.field.map(item => ({ id: item.id, label: names.get(item.id), tone: party })) });
                if(!still()) return null;
                caucus = engine.elect(members, ctx, Object.assign({}, terms, { abstain: [], cast: { [own]: choice } }));
            }
            if(caucus) {
                const nominee = caucus.winner;
                const minLeader = env.get(def.posts.minLeader);
                let floorVote = null;
                /* (their own name is before the House: their vote is theirs without asking) */
                if(asked && nominee.id !== own) {
                    floorVote = await given.ask({ kind: "floor", title: "Speaker of the House", text: ownMajority ? "" : vacant,
                        choices: [{ id: "nominee", label: nominee.name, tone: party }].concat(people.isPerson(minLeader) ? [{ id: "other", label: people.nameOf(minLeader), tone: found.other }] : [], [{ id: "present", label: "Present" }]) });
                    if(!still()) return null;
                }
                /* (a member of the majority who does not vote for its nominee is one more holding out; a
                   vote the minority's nominee does not get is not counted for them) */
                const strays = found.sits && ownMajority && nominee.id !== own && floorVote !== "nominee" ? 1 : 0;
                const lent = found.sits && !ownMajority && floorVote !== "other" ? 1 : 0;
                const floor = engine.floor(members, nominee, Object.assign({}, ctx, { fresh: true, riven: true, out: strays, minority: ctx.minority - lent, barred: out }));
                plan = { caucus, nominee, floor };
            }
        }
        /* Nothing has been changed so far. Now: the news of the vote; the Speaker, and whoever moves up
           behind them; the record. */
        const mover = result.mover;
        if(result.tabled) post("nation", "Motion to Vacate Tabled", "The House tabled a motion by " + tagOf(mover) + " to remove Speaker " + was.name + ", " + result.yes + " to " + result.no + ".", found.speaker);
        else if(!result.passed) post("nation", "Motion to Vacate Fails", "The House voted " + result.no + " to " + result.yes + " against removing Speaker " + was.name + ". " + tagOf(mover) + " moved it.", found.speaker);
        else post("nation", "Speaker " + was.name + " Removed", "The House voted " + result.yes + " to " + result.no + " to vacate the chair: " + result.rebels + " " + (result.rebels === 1 ? PARTY_WORD[party].slice(0, -1) : PARTY_WORD[party]) + " with the " + PARTY_WORD[found.other] + ". " + tagOf(mover) + " moved it.", found.speaker);
        pages.motion.open = false;
        pages.motion.result = { tabled: result.tabled, passed: result.passed, yes: result.yes, no: result.no };
        if(!plan) {
            if(typeof given.notify === "function") given.notify({ chamber: "usHouse", year, motion: pages.motion.result, speaker: was });
            flush();
            return result;
        }
        const speaker = plan.floor.speaker;
        const story = { vacated: { yes: result.yes, no: result.no }, ballots: plan.floor.ballots, fell: plan.floor.fell ? plan.floor.fell.name : null, coalition: false, ousted: true, changed: true, flipped: false,
            floor: plan.floor.tally, nominee: plan.nominee.name, caucus: { [party]: ballotsOf(plan.caucus, members) } };
        const picks = {};
        if(base.byId.has(speaker.id) && replace("usHouse", "speaker", base.byId.get(speaker.id))) picks.speaker = base.byId.get(speaker.id);
        /* (a floor leader or whip who has become Speaker leaves a post behind: the caucus fills it, and the
           one below it in turn – not with whoever moved the motion) */
        const gone = [id, speaker.id, result.mover.id];
        let risen = speaker.id;
        ["majLeader", "majWhip"].forEach((name, at) => {
            const holder = env.get(def.posts[name]);
            if(!picks.speaker || !people.isPerson(holder) || people.idOf(holder) !== risen) return;
            const next = engine.elect(members, ctx, { post: at === 0 ? "second" : "third", lead: speaker, exclude: gone.concat(Array.from(guarded()), at === 0 ? [] : [people.idOf(env.get(def.posts.majLeader))]) });
            if(next && base.byId.has(next.winner.id) && replace("usHouse", name, base.byId.get(next.winner.id))) { picks[name] = base.byId.get(next.winner.id); risen = next.winner.id; gone.push(risen); }
        });
        tell({ chamber: "usHouse", year, majority: party, story, picks }, {}, false);
        handOver("usHouse");
        flush();
        return result;
    };
    /* A game is loaded: the Senate's posts are put in order (see `order`), and a motion the player had not
       answered is put to them again. */
    const resume = () => {
        try { order(); } catch(error) { log("could not put the Senate's posts in order", error); }
        const pages = book();
        if(!pages || !pages.motion || !pages.motion.open || !enabled() || pages.motion.year !== env.year() || pages.motion.week !== env.week()) return null;
        const found = chair();
        return found && people.idOf(found.speaker) === pages.motion.speaker ? motion(found) : null;
    };
    /* (for a trial, and for whoever wants one from the console: a motion now, whatever the week) */
    const move = options => { const found = chair(); return found ? motion(found, options) : Promise.resolve(null); };

    const install = () => {
        let available = new Set();
        try { available = new Set(Executive.symbols.functions); } catch(error) { return; }
        const pre = (name, hook) => { if(available.has(name)) Executive.functions.registerPreHook(name, hook); };
        const post = (name, hook) => { if(available.has(name)) Executive.functions.registerPostHook(name, hook); };
        /* The plan of a chamber the player sits in – made again from the save where the game has been loaded
           since it was made. */
        const live = chamber => {
            const plan = plans[chamber];
            if((plan && !plan.live) || !enabled()) return null;
            if(plan && current(plan)) return plan;
            plans[chamber] = null;
            try { plans[chamber] = revive(chamber); } catch(error) { console.error(TAG + " could not take up the leadership elections of " + chamber, error); }
            return plans[chamber];
        };
        const guard = (what, chamber, work) => { try { work(); } catch(error) { console.error(TAG + " could not " + what + " of " + chamber, error); } };
        /* (the last of a chamber's votes has been called: its top post where there is no Speaker, the
           majority's floor leader where there is one – the caucuses' chairs come next) */
        const closing = plan => { plan.last = true; if(plan.kept) plan.kept.last = true; };
        /* (is the game inside the function that draws up a chamber's lists – and, where nobody is waited
           for, votes on them at once?) */
        const inside = {};
        /* The game has seated a chamber's leaders as its caucuses chose them: the whips are put right, and the
           news is told. */
        const finish = (chamber, plan) => {
            const def = CHAMBERS[chamber];
            try {
                const seated = name => people.idOf(env.get(def.posts[name]));
                const ours = name => people.idOf(plan.picks[name]);
                /* (only where the game has seated the leaders as the caucuses chose them: otherwise it saw
                   the chamber differently, and its own choices stand) */
                const top = def.speaker ? "speaker" : "majLeader";
                if(seated(top) !== ours(top) || seated("minLeader") !== ours("minLeader")) { log("the game seated other leaders in " + chamber + " than the caucuses chose"); return; }
                const whips = {};
                ["majWhip", "minWhip"].forEach(name => { if(plan.picks[name]) whips[name] = seat(chamber, name, plan.picks[name]); });
                tell(plan, whips, false);
                handOver(chamber);
            } catch(error) {
                console.error(TAG + " could not finish the leadership elections of " + chamber, error);
            }
        };
        Object.keys(CHAMBERS).forEach(chamber => {
            const def = CHAMBERS[chamber];
            pre(def.hooks.done, () => { plans[chamber] = null; voted[chamber] = false; inside[chamber] = true; forget(chamber); });
            /* The game's lists are drawn up: the caucuses have voted, and the lists say so. */
            pre(def.hooks.lists, args => {
                /* (called for the player to vote in: their party's field is settled, with them or without) */
                if(args && args[0] === true) {
                    const plan = live(chamber);
                    if(!plan) return;
                    guard("draw up the ballot", chamber, () => stageOpen(plan, "top"));
                    if(!def.speaker) closing(plan);
                    return;
                }
                plans[chamber] = null;
                voted[chamber] = true;
                if(!enabled()) return;
                try {
                    /* (called outside the turn's own drawing-up, in a chamber the player sits in: they have
                       played on without voting, and the game holds the vote itself) */
                    const kept = !inside[chamber] && playerSits(chamber) ? keptFor(chamber) : null;
                    const plan = decide(chamber, kept && kept.year === env.year() ? kept : null);
                    if(!plan) return;
                    const lists = env.get(def.lists);
                    const minority = plan.majority === "D" ? "R" : "D";
                    if(def.speaker) {
                        if(!lists.speaker || !plan.picks.speaker || !plan.picks.minLeader) return;
                        lists.speaker[side(plan.majority)] = [entryFor(plan.picks.speaker)];
                        lists.speaker[side(minority)] = [entryFor(plan.picks.minLeader)];
                    } else {
                        if(!plan.picks.majLeader || !plan.picks.minLeader) return;
                        lists[side(plan.majority) + "PartyLeader"] = [entryFor(plan.picks.majLeader)];
                        lists[side(minority) + "PartyLeader"] = [entryFor(plan.picks.minLeader)];
                    }
                    plans[chamber] = plan;
                } catch(error) {
                    plans[chamber] = null;
                    console.error(TAG + " could not hold the leadership elections of " + chamber, error);
                }
            });
            post(def.hooks.lists, args => {
                if(args && args[0] === true) { const plan = live(chamber); if(plan) guard("count the ballot", chamber, () => stageCount(plan, "top")); return; }
                /* (voted on outside the turn's own drawing-up: everything is seated when the vote returns) */
                const plan = plans[chamber];
                if(!plan || plan.live || inside[chamber]) return;
                plans[chamber] = null;
                finish(chamber, plan);
                forget(chamber);
            });
            /* The majority's floor leader: the name its caucus chose – or, where the player votes on it, its field. */
            if(def.hooks.leader) pre(def.hooks.leader, args => {
                const plan = plans[chamber] && !plans[chamber].live ? plans[chamber] : live(chamber);
                if(!plan) return;
                try {
                    const party = people.letter(args && args[0]);
                    const lists = env.get(def.lists);
                    if(plan.live && party === plan.mine) {
                        stageOpen(plan, "second");
                        /* (held without the player, who has played on) */
                        if(args[1] !== true) only(plan, "second");
                    } else if(plan.picks.majLeader && party === plan.majority && lists) lists[side(party) + "PartyLeader"] = [entryFor(plan.picks.majLeader)];
                    if(plan.live && party === plan.majority) closing(plan);
                } catch(error) { console.error(TAG + " could not name the floor leader of " + chamber, error); }
            });
            if(def.hooks.leader) post(def.hooks.leader, args => {
                const plan = args && args[1] === true ? live(chamber) : null;
                if(plan && people.letter(args[0]) === plan.mine) guard("count the ballot", chamber, () => stageCount(plan, "second"));
            });
            /* Everything is seated: the whips are put right, and the news is told. Or the player sits here and
               nothing is seated yet: the lists are made the caucuses' for the game to show them. */
            post(def.hooks.done, () => {
                inside[chamber] = false;
                const plan = plans[chamber];
                if(!plan) {
                    /* (not where another mod holds its own ballots in the game's menus) */
                    if(!voted[chamber] && enabled() && playerSits(chamber) && !otherHolds()) guard("draw up the lists", chamber, () => { plans[chamber] = prepare(chamber); });
                    return;
                }
                if(plan.live) return;
                plans[chamber] = null;
                finish(chamber, plan);
            });
        });
        /* Where the player sits: the Speaker is elected and the majority's floor leader comes next … */
        post(SHARED.second, args => { const chamber = args && args[0], plan = CHAMBERS[chamber] ? live(chamber) : null; if(plan && plan.stood && plan.mine === plan.majority) guard("draw up the floor leader's list", chamber, () => stageSecond(plan)); });
        /* … and the leaders are all seated: the chamber's caucuses choose their chairs. */
        pre(SHARED.after, args => {
            const chamber = args && args[0], plan = CHAMBERS[chamber] ? live(chamber) : null;
            /* (not before the chamber's last vote is called: chairs may be chosen at other times too. Called
               for the player's own vote, it is followed by their click, which seats the winner and comes
               here; held without them, it seats first and comes here.) */
            if(!plan || !plan.last) return;
            plans[chamber] = null;
            guard("finish the leadership elections", chamber, () => finishLive(plan));
        });
    };

    return { install, weekly, resume, move, decide, prepare, seat, order, log: () => { const pages = book(); return pages ? pages.log.slice() : []; } };
};

module.exports = { createLeaders, newsOf, CHAMBERS, SHARED, snapshotOf };
