/* Decision Desk – engine/pollhours.js
   States whose polls do not all close at the same moment.

   Most states close their polls at one time. A dozen lie across two time zones (or let towns choose), and
   there the night has two beginnings: most of the state stops voting and starts counting, and an hour later
   the rest does. Three things follow, and all three shape a real election night:

     – No desk calls a statewide race until the LAST polls in the state have closed, however lopsided it is.
       Texas is never called before 9 PM Eastern, Michigan and Kansas neither, Indiana and Kentucky not
       before 7, Florida not before 8.
     – In most of these states the counties that have closed do not wait for the rest. Kentucky's and
       Indiana's first counties are on the board a few minutes after 6 PM Eastern, an hour before their
       western counties close (the Associated Press had Kentucky's first votes at 6:05 in 2024, 6:09 in 2022
       and 6:16 in 2020); Florida's peninsula reports from 7, Texas from 8 with El Paso still voting.
     – A few states release nothing at all until their last polling place has closed: South Dakota by law
       (SDCL 12-20-17), Idaho and Alaska by their election offices' practice. There the first results come an
       hour after most of the state stopped voting, with an hour of counting already in them.

   The game gives every state a single closing time. For some of these states that is the first closing
   (Texas at 8, Indiana at 6), for others the last (Florida at 8, Kentucky at 7). The table says which, which
   counties are in the later zone, and when the first results are released:

     anchor "first"    the game's time is when most of the state closes; the listed counties close `gap` later.
     anchor "last"     the game's time is when the last polls close; every county NOT listed closed `gap` earlier.
     release "first"   (the default) results are published from the first closing: the counties that close
                       later simply report later, and nothing is called until they have closed.
     release "last"    nothing is published before the last closing; the counties that closed earlier have
                       `gap` of counting behind them when the state's first results appear.

   `at` is the game's closing time the entry was written for (clock units, 100 an hour, 0 = 6 PM Eastern): a
   game that has the state closing at another time is left alone. County names are given without "County".

   (Not covered: Oregon, where the one county on Mountain time holds its results until the rest of the state
   has closed, so that the state has one beginning after all; Tennessee and Nebraska, which lie across two
   time zones but close everywhere at the same moment.)

   Pure data + pure functions; nothing here touches the game. */

"use strict";

const HOUR = 100;

const SPLIT_HOURS = {
    /* Florida: the nine counties (and a bit of a tenth) west of the Apalachicola are on Central time. The
       peninsula's counties post their early and mail votes within minutes of 7 PM Eastern (the state's own
       results page waits for 8; the counties, and the desks that collect from them, do not). */
    FL: { anchor: "last", at: 200, gap: HOUR, where: "the Panhandle",
        late: ["Bay", "Calhoun", "Escambia", "Holmes", "Jackson", "Okaloosa", "Santa Rosa", "Walton", "Washington"] },
    /* Kentucky: the western third of the state (41 of its 120 counties) is on Central time. */
    KY: { anchor: "last", at: 100, gap: HOUR, where: "western Kentucky",
        late: ["Adair", "Allen", "Ballard", "Barren", "Breckinridge", "Butler", "Caldwell", "Calloway", "Carlisle", "Christian", "Clinton", "Crittenden",
            "Cumberland", "Daviess", "Edmonson", "Fulton", "Graves", "Grayson", "Green", "Hancock", "Hart", "Henderson", "Hickman", "Hopkins", "Livingston",
            "Logan", "Lyon", "McCracken", "McLean", "Marshall", "Metcalfe", "Monroe", "Muhlenberg", "Ohio", "Russell", "Simpson", "Todd", "Trigg", "Union",
            "Warren", "Webster"] },
    /* Alaska: all but the western Aleutians close at midnight Eastern, and nothing is posted until the last
       polling place there has closed an hour later. */
    AK: { anchor: "last", at: 700, gap: HOUR, release: "last", where: "the western Aleutians", late: ["Aleutians West"] },
    /* New Hampshire: towns choose. Most polling places close at 7, the rest by 8, and a town reports when it
       has counted. No county is wholly late. */
    NH: { anchor: "last", at: 200, gap: HOUR, where: "the last towns", late: [] },
    /* North Dakota: most of the state closes at 8 PM Eastern, its south-west corner (on Mountain time) at 9. */
    ND: { anchor: "last", at: 300, gap: HOUR, where: "the south-west of the state",
        late: ["Adams", "Billings", "Bowman", "Golden Valley", "Grant", "Hettinger", "Slope", "Stark"] },
    /* Indiana: the north-west corner (Chicago's suburbs) and the south-west (Evansville) are on Central time. */
    IN: { anchor: "first", at: 0, gap: HOUR, where: "the north-west and south-west corners",
        late: ["Gibson", "Jasper", "Lake", "LaPorte", "La Porte", "Newton", "Perry", "Porter", "Posey", "Spencer", "Starke", "Vanderburgh", "Warrick"] },
    /* Texas: El Paso and Hudspeth are on Mountain time. */
    TX: { anchor: "first", at: 200, gap: HOUR, where: "El Paso", late: ["El Paso", "Hudspeth"] },
    /* Michigan: four counties of the Upper Peninsula on the Wisconsin border are on Central time. */
    MI: { anchor: "first", at: 200, gap: HOUR, where: "the western Upper Peninsula", late: ["Dickinson", "Gogebic", "Iron", "Menominee"] },
    /* Kansas: four counties on the Colorado border are on Mountain time. */
    KS: { anchor: "first", at: 200, gap: HOUR, where: "four counties on the Colorado border", late: ["Greeley", "Hamilton", "Sherman", "Wallace"] },
    /* South Dakota: the half west of the Missouri is on Mountain time, and state law forbids releasing any
       result before every polling place in the state has closed. */
    SD: { anchor: "first", at: 200, gap: HOUR, release: "last", where: "the west of the state",
        late: ["Bennett", "Butte", "Corson", "Custer", "Dewey", "Fall River", "Haakon", "Harding", "Jackson", "Lawrence", "Meade", "Oglala Lakota", "Shannon",
            "Pennington", "Perkins", "Ziebach"] },
    /* Idaho: the Panhandle is on Pacific time, and no county's results are released before it has closed. */
    ID: { anchor: "first", at: 400, gap: HOUR, release: "last", where: "the Panhandle",
        late: ["Benewah", "Bonner", "Boundary", "Clearwater", "Idaho", "Kootenai", "Latah", "Lewis", "Nez Perce", "Shoshone"] }
};

/* "Santa Rosa County" → "santa rosa"; parishes, boroughs and census areas likewise. */
const plain = name => String(name || "").toLowerCase().replace(/\s+(county|parish|borough|census area|municipality|city and borough)$/i, "").replace(/[^a-z]/g, "");

/* The poll hours of a state.
     stateId      "FL"
     countyNames  the state's counties, as the game names them
     start        the game's closing time for the state, on the night's own clock
     overrides    optional { FL: false } to switch a state's entry off, or an entry of the same form to replace it
     base         how far after 6 PM Eastern the night's clock starts (0 on a November night; a night with a
                  clock of its own – a primary, a runoff – starts later)
   Returns { split, anchor, release, gap, where, opens, lead: [per county], delay: [per county], firstClose,
             lastClose, late: [county indexes] }, all times on the night's clock:
     opens      when the state's first results can appear: its first closing, or (release "last") its last
     lead[i]    how long county i has been counting by then (0 for most states)
     delay[i]   how long after `opens` county i's polls close (0 for most)
     lastClose  when the last polls in the state close: no statewide race is called before */
const pollHours = (stateId, countyNames, start, overrides, base) => {
    const id = String(stateId || "").toUpperCase();
    const names = Array.isArray(countyNames) ? countyNames : [];
    const none = { split: false, anchor: null, release: null, gap: 0, where: "", opens: start, lead: names.map(() => 0), delay: names.map(() => 0), firstClose: start, lastClose: start, late: [] };
    const given = overrides && Object.prototype.hasOwnProperty.call(overrides, id) ? overrides[id] : undefined;
    if(given === false || given === null) return none;
    const entry = given && typeof given === "object" ? Object.assign({}, SPLIT_HOURS[id] || {}, given) : SPLIT_HOURS[id];
    if(!entry || (entry.anchor !== "first" && entry.anchor !== "last")) return none;
    const shift = Number(base) || 0;
    if(Number.isFinite(entry.at) && Math.abs(Number(start) + shift - entry.at) > 1) return none;        // not the closing time this was written for
    const gap = Math.max(0, Math.min(200, Number(entry.gap) || HOUR));
    const lateNames = new Set((Array.isArray(entry.late) ? entry.late : []).map(plain));
    const late = [];
    names.forEach((name, index) => { if(lateNames.has(plain(name))) late.push(index); });
    const isLate = new Set(late);
    /* Nothing to do where the game's time is the first closing and it has none of the late counties. */
    if(entry.anchor === "first" && !late.length) return none;
    /* (A night's clock cannot show a moment before it starts: a first closing before that is the start.) */
    const firstClose = entry.anchor === "first" ? Number(start) : Math.max(0, Number(start) - gap);
    const lastClose = entry.anchor === "first" ? Number(start) + gap : Number(start);
    const span = lastClose - firstClose;
    const held = entry.release === "last";
    return {
        split: true, anchor: entry.anchor, release: held ? "last" : "first", gap: span, where: String(entry.where || ""),
        opens: held ? lastClose : firstClose,
        lead: names.map((unused, index) => (held && !isLate.has(index) ? span : 0)),
        delay: names.map((unused, index) => (!held && isLate.has(index) ? span : 0)),
        firstClose, lastClose, late
    };
};

module.exports = { SPLIT_HOURS, HOUR, pollHours, plain };
