/* Decision Desk – main.js
   Entry point, loaded by the Executive mod loader.

   Decision Desk does three things:
     1. Election night – results come in the way real counts do (county by county, by ballot type, on each
        state's own timetable); races are called the way decision desks call them, by several desks of
        differing patience working from an estimate made from the count; every statewide race has county
        benchmarks; primaries and runoffs are called as what they are; and the count is put right the way
        real counts are: mistaken reports corrected, a canvass, and recounts under each state's own law.
     2. Shifts & Upsets – an explorer for where each cycle moved, which wins were not supposed to happen,
        and which candidates ran ahead of their party (WAR).
     3. Congressional districts – the game's districts drawn on the map (on Better Election Maps' county
        maps), every race counted by district, and the lines redrawn realistically when the game
        redistricts: whole counties moved, a county cut only where it must be, each state's laws kept.
        (Or, where the player prefers them, the maps of Better Election Maps' redistricting tool followed.)

   Layout of the source:
     src/engine/        the model – pure functions, no game access (profiles, pollhours, plan, curves,
                        recount, aftermath, stateplan, polls, benchmarks, estimate, desks, desk, outlook,
                        offices, feed, tempo; geo/
                        for county maps and the mesh of counties and cells, districts/ for fitting,
                        drawing, laying somebody else's map over the mesh, and counting by district)
     src/game/          the adapter between the model and the game's data (env, night, ledger, atlas,
                        mapdata)
     src/controller.js  hooks into the game's election-night lifecycle
     src/surveyor.js    hooks into the game's redistricting, and maps a save's districts in the background
     src/analysis/      results history (records), shifts and upsets (shifts), the expectation model behind
                        the upsets and WAR (model), candidate WAR (war), races by district (bydistrict)
     src/compat/        adjustments for Better Election Maps (better-maps, house-maps, district-layer) and
                        what is read from Baconator's Mod: its primary weeks, runoffs, special elections and
                        statewide offices (baconator)
     src/ui/            the Desk panel and strip (desk), the Shifts & Upsets explorer (shifts), the
                        Districts page (districts) and its map widget (mapkit)
     config.json        defaults you can edit */

{
    const mapsBridge = require("./src/maps-bridge.js");
    mapsBridge.prepare();
    const VERSION = "1.5.4";
    const TAG = "[Decision Desk]";
    const mod = {};
    let initialised = false;

    mod.init = () => {
        if(initialised) return;
        initialised = true;
        mapsBridge.install();
        const env = require("./src/game/env.js");
        const settings = require("./src/settings.js");
        const controller = require("./src/controller.js");
        const ledger = require("./src/game/ledger.js");
        const { CONTAINERS } = require("./src/game/night.js");
        const { collectRecords, setHouseRedraws } = require("./src/analysis/records.js");
        const shifts = require("./src/analysis/shifts.js");
        const betterMaps = require("./src/compat/better-maps.js");
        const deskUi = require("./src/ui/desk.js");
        const shiftsUi = require("./src/ui/shifts.js");
        const mapdata = require("./src/game/mapdata.js");
        const { createAtlas, emptyStore: emptyDistricts, validStore: validDistricts } = require("./src/game/atlas.js");
        const surveyor = require("./src/surveyor.js");
        const { electorateFrom } = require("./src/engine/districts/mapmaker.js");
        const houseMaps = require("./src/compat/house-maps.js");
        const districtsUi = require("./src/ui/districts.js");
        const districtLayer = require("./src/compat/district-layer.js");
        const forecasting = require("./src/game/forecast.js");
        const { createRedraws } = require("./src/game/redraws.js");
        const { createLeaders } = require("./src/game/leaders.js");
        const { createTickets } = require("./src/game/tickets.js");
        const raters = require("./src/engine/raters.js");
        const ratingsUi = require("./src/ui/ratings.js");
        settings.load(__dirname);

        /* Stylesheets: one for layout, one pair of palettes that follows the game's light/dark theme. */
        Executive.styles.registerStyle("styles/decision-desk.css");
        Executive.styles.registerThemeAwareStyle("styles/light.css", "styles/dark.css");

        /* The county-results ledger lives in the mod's corner of the save file. (Executive hands that out
           based on which file asks, so this accessor has to stay in a file inside the mod's folder.) */
        const ledgerStore = () => {
            try {
                const data = Executive.mods.saveData;
                if(!ledger.validStore(data.ledger)) data.ledger = ledger.emptyStore();
                return data.ledger;
            } catch(error) {
                return null;                                   // no game loaded
            }
        };

        controller.install();

        /* Whenever the game generates a general election, note down what it does not keep itself: county
           results, the party make-up of the places that voted, and the final polling averages. */
        controller.on("data", pending => {
            try {
                const store = ledgerStore();
                if(!store) return;
                ledger.capture(env, store, pending.liveTypes, pending.year);
                /* (Not for results that were made in an earlier turn and are only now put on the screen – a
                   runoff night, a night watched late: the make-up and the polls are the election's own, and
                   were noted when it was held.) */
                if(!pending.adopted && ledger.isGeneral(env, pending.liveTypes, CONTAINERS)) {
                    ledger.captureMakeup(env, store, pending.liveTypes, pending.year);
                    ledger.capturePolls(env, store, pending.year);
                }
            } catch(error) {
                console.error(TAG + " could not record the election's details", error);
            }
        });

        /* Each statewide race is counted by congressional district once, and the count kept with its county
           results: when the game generates the election, and for the elections it still holds when a save is
           loaded. The counties' people and the districts' make-up move on from week to week, and a count made
           afresh for every page would move with them. (A few races at a time, so that nothing stalls.) */
        let atlasForCounts = null;
        let countsTimer = null;
        let mapsTimer = null;
        const keepCounts = (pass = {}) => {
            if(countsTimer) { clearTimeout(countsTimer); countsTimer = null; }
            try {
                const store = ledgerStore();
                if(!store || !atlasForCounts || !atlasForCounts.ready()) return;
                if(ledger.keepCounts(env, store, atlasForCounts, 4, pass) > 0) countsTimer = setTimeout(() => keepCounts(pass), 40);
            } catch(error) {
                console.error(TAG + " could not keep the elections' counts by district", error);
            }
        };

        /* After a save is loaded, adopt whatever county results the game still holds from its last elections. */
        const bootstrap = attempt => {
            try {
                const store = ledgerStore();
                if(!store || !Array.isArray(env.get("presidentArchive"))) {
                    if(attempt < 10) setTimeout(() => bootstrap(attempt + 1), 1000);
                    return;
                }
                const data = collectRecords(env);
                const records = data.records;
                const added = ledger.bootstrap(env, store, records);
                /* District lines get redrawn: keep the make-up of the seats past elections were fought in. */
                ledger.backfillMakeup(env, store, records, data.redistrictYears, env.year());
                if(added) console.log(TAG + " recorded county results for " + added + " earlier contests");
                /* The game still lists the polls of its last campaign: keep their final averages too. */
                const polled = ledger.adoptPolls(env, store, records);
                if(polled) console.log(TAG + " recorded final polling averages for " + polled + " earlier races");
                keepCounts();
            } catch(error) {
                console.error(TAG + " could not read earlier county results", error);
            }
        };
        Executive.game.onGameLoad.registerListener(() => {
            clearTimeout(countsTimer);
            clearTimeout(mapsTimer);
            countsTimer = mapsTimer = null;
            setTimeout(() => bootstrap(0), 500);
        });

        /* The explorer hides the current year while its results are still being revealed on screen
           (by the mod or, with realistic reporting off, by the game). */
        const openShifts = () => {
            const night = controller.night();
            const live = deskUi.isOpen() && (night ? !night.isComplete(env.time()) : env.time() < env.maxTime());
            shiftsUi.open({ hiddenYear: live ? env.year() : null });
        };
        shiftsUi.install({ ledgerStore });

        /* Congressional district maps: drawn on Better Election Maps' county maps, kept in the save, redrawn
           when the game redistricts (src/game/atlas.js, src/surveyor.js). */
        mapdata.locate(__dirname, settings.get("mapData"));
        const districtStore = () => {
            try {
                const data = Executive.mods.saveData;
                if(!validDistricts(data.districts)) data.districts = emptyDistricts();
                return data.districts;
            } catch(error) {
                return null;                                   // no game loaded
            }
        };
        /* How this save's House elections have followed a district's party make-up (what a mapmaker counts
           a seat as safe by): from the game's archive and the make-up the ledger noted at each election. */
        const electorate = () => {
            const store = ledgerStore();
            if(!store) return null;
            const rows = [];
            collectRecords(env).records.forEach(record => {
                if(record.office !== "usHouse" || record.margin === null || record.special || record.runoff || record.baseline) return;
                const was = ledger.makeupFor(store, "usHouse", record.stateId, record.district, record.year);
                if(was) rows.push([was.demPop - was.repPop, record.margin]);
            });
            return electorateFrom(rows);
        };
        const atlas = createAtlas({
            env, readCountyFile: mapdata.countyFile, readHouseFile: mapdata.houseFile, hasMapData: mapdata.available, store: districtStore, settings, electorate,
            log: (message, error) => console.warn(TAG + " " + message, error || "")
        });
        surveyor.install({ atlas, env, settings });
        /* (see keepCounts above: after the ledger has noted an election's county results – its listener was
           registered first – and whenever a state is put on the map or redrawn) */
        atlasForCounts = atlas;
        controller.on("data", () => keepCounts());
        /* (not in the middle of the surveyor's own work: a moment later) */
        surveyor.on(event => {
            if(event !== "mapped" && event !== "redrawn" && event !== "source") return;
            // A newly mapped state may already have had its turn in this pass.
            clearTimeout(mapsTimer);
            mapsTimer = setTimeout(() => { mapsTimer = null; keepCounts(); }, 800);
        });
        /* When the game generates a House election, the states voting in it are voting on their current
           lines: from then on Better Election Maps' House pages get the current map for them (until then,
           after a redistricting, the results on show are still the old districts'). */
        controller.on("data", pending => {
            try {
                if(!pending || !Array.isArray(pending.liveTypes) || !pending.liveTypes.includes("usHouse") || !atlas.ready()) return;
                const house = env.get("electNightUSH");
                const races = house && Array.isArray(house.elections) ? house.elections : [];
                const counts = new Map();
                races.forEach(race => { const stateId = String((race && race.state) || "").toUpperCase(); if(stateId) counts.set(stateId, (counts.get(stateId) || 0) + 1); });
                /* (A special election for one seat is not the state voting on its new map.) */
                counts.forEach((count, stateId) => {
                    if(count < Math.max(1, Math.ceil(atlas.seats(stateId) / 2))) return;
                    atlas.markVoted(stateId, pending.year);
                    if(races.some(r => r?.state === stateId && Array.isArray(r.cands) && !r.bmRecord)) {
                        const names = (env.state(stateId)?.counties || []).map(c => c.name);
                        require("./src/game/house-book").snapshot(ledgerStore(), districtStore()?.states, stateId, pending.year, names);
                    }
                });
            } catch(error) {
                console.error(TAG + " could not note which states have voted on their new lines", error);
            }
        });
        districtsUi.install({ atlas: () => atlas, ledgerStore });
        /* Like the explorer, the page leaves out a year whose results are still being revealed on screen. */
        const openDistricts = options => {
            const night = controller.night();
            const live = deskUi.isOpen() && (night ? !night.isComplete(env.time()) : env.time() < env.maxTime());
            districtsUi.open(Object.assign({ hiddenYear: live ? env.year() : null }, options || {}));
        };
        surveyor.on(event => { if(event === "redrawn" || event === "mapped" || event === "source") districtsUi.refresh(); });
        /* A word when new maps have been drawn (a click opens them). */
        const toast = (title, text, action) => {
            const old = document.getElementById("dd-toast");
            if(old) old.remove();
            const node = document.createElement("div");
            node.id = "dd-toast";
            node.className = "dd-root dd-toast";
            const head = document.createElement("b"); head.textContent = title;
            const sub = document.createElement("span"); sub.className = "dd-toast-sub"; sub.textContent = text;
            node.appendChild(head); node.appendChild(sub);
            node.addEventListener("click", () => { node.remove(); if(action) action(); });
            document.body.appendChild(node);
            setTimeout(() => { if(node.isConnected) node.remove(); }, 15000);
        };
        /* A district's counties were changed by hand in the game (its "Adjust District Counties"): the map
           stood, and the lists were put back as it has them. */
        atlas.on((event, detail) => {
            if(event !== "lists" || !detail) return;
            toast("District counties follow the map", (env.state(detail.stateId) || {}).name || detail.stateId, () => openDistricts({ stateId: detail.stateId }));
            /* (the page may be the one that asked about the map: drawn again once it has finished) */
            setTimeout(() => districtsUi.refresh(), 0);
        });
        surveyor.on((event, detail) => {
            if(event !== "round" || !detail || !detail.states.length) return;
            const states = detail.states.filter(stateId => atlas.seats(stateId) > 1);
            if(!states.length) return;
            const home = env.playerStateId();
            /* With the redistricting tool's maps (settings: toolMaps) nothing was drawn here. The states named
               are those the game gave other districts (a seat more or fewer): theirs stand as the game's
               county lists until the tool has been run on them. */
            if(atlas.followsFiles()) {
                toast("New congressional districts", (states.length === 1 ? ((env.state(states[0]) || {}).name || states[0]) + " has" : states.length + " states have") + " new districts. Run the Redistricting Tool again for their maps.",
                    () => openDistricts({ stateId: states.length === 1 ? states[0] : home && states.includes(home) ? home : "US" }));
                return;
            }
            /* One state (a court's new map, as a rule): say which, and who drew it; open that state. */
            if(states.length === 1) {
                const stateId = states[0];
                let by = null;
                try { by = (atlas.view(stateId) || { plan: {} }).plan.by; } catch(error) { by = null; }
                const who = { legislature: "the legislature", commission: "a commission", court: "the courts", player: "you" }[by];
                toast("New congressional map", ((env.state(stateId) || {}).name || stateId) + (who ? ", drawn by " + who : ""), () => openDistricts({ stateId }));
                return;
            }
            toast("New congressional districts", (detail.again ? "" : "Redistricting " + detail.year + ": ") + states.length + " states have new maps",
                () => openDistricts({ stateId: home && (detail.again ? states.includes(home) : true) ? home : detail.again ? states[0] : "US" }));
        });
        /* Redistricting between censuses (src/game/redraws.js): a court's ruling, or the parties reopening
           their maps before a midterm. Every analysis that compares a seat with "last time" is told which
           states' lines changed in between. */
        setHouseRedraws(() => atlas.houseRedraws());
        const REDRAW_WORDS = {
            court: detail => ["Court orders a new map", "congressional districts redrawn"],
            party: detail => ["New map, mid-decade", "drawn by the " + (detail.party === "D" ? "Democratic" : "Republican") + " legislature"],
            referendum: detail => (detail.result === "rejected" ? ["Voters reject a new map", "the commission's districts stand"] : ["Voters approve a new map", "drawn by the " + (detail.party === "D" ? "Democrats" : "Republicans")]),
            void: detail => ["Court voids the new map", "the old districts stand"]
        };
        const redraws = createRedraws({
            env, atlas, settings, store: districtStore, log: (message, error) => console.warn(TAG + " " + message, error || ""),
            notify: detail => {
                const words = (REDRAW_WORDS[detail.kind] || REDRAW_WORDS.party)(detail);
                toast(((env.state(detail.stateId) || {}).name || detail.stateId) + ": " + words[0].charAt(0).toLowerCase() + words[0].slice(1), words[1], () => openDistricts({ stateId: detail.stateId }));
                if(detail.result !== "rejected") setTimeout(() => { try { forecast.redrawn([detail.stateId]); } catch(error) { /* the ratings catch up by themselves */ } }, 0);
                setTimeout(() => { districtsUi.refresh(); keepCounts(); }, 0);
            }
        });

        /* Leaders chosen the way caucuses choose them, and running mates the way nominees do
           (src/game/leaders.js, src/game/tickets.js). What they need to remember is in the save. */
        const politicsStore = () => {
            try {
                const data = Executive.mods.saveData;
                if(!data.politics || typeof data.politics !== "object") data.politics = { salt: Math.floor(Math.random() * 4294967296) };
                return data.politics;
            } catch(error) {
                return null;                                   // no game loaded
            }
        };
        const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
        /* (Several chambers choose in the same turn: one word, about the most important of them.) */
        let leaderNews = [];
        const tellLeaders = () => {
            const news = leaderNews;
            leaderNews = [];
            /* (a motion to vacate that left the Speaker in the chair) */
            const kept = news.find(item => item.motion);
            if(kept) { toast("Motion to vacate " + (kept.motion.tabled ? "tabled" : "fails"), "Speaker " + kept.speaker.name + " · " + kept.motion.yes + "–" + kept.motion.no); return; }
            const found = ["usHouse", "usSenate", "stateHouse", "stateSenate"].map(chamber => news.find(item => item.chamber === chamber)).filter(Boolean).map(told => {
                const story = told.story || {}, speaker = told.posts.speaker, leader = told.posts.majLeader;
                const where = { usHouse: "", usSenate: "Senate ", stateHouse: "State House ", stateSenate: "State Senate " }[told.chamber];
                const tag = person => person.name + " (" + person.party + (told.chamber.indexOf("us") === 0 ? "-" + person.state : "") + ")";
                if(speaker && story.vacated) return ["Speaker: " + tag(speaker), "Chair vacated " + story.vacated.yes + "–" + story.vacated.no + (story.ballots > 1 ? " · " + ordinal(story.ballots) + " ballot" : "")];
                if(speaker && (story.changed || story.ballots > 1 || story.coalition)) {
                    return [where + "Speaker: " + tag(speaker), story.coalition ? "Elected across the aisle" : story.ballots > 1 ? "On the " + ordinal(story.ballots) + " ballot" + (story.fell ? " · " + story.fell + " withdrew" : "")
                        : story.ousted ? "The caucus replaced its leader" : ""];
                }
                if(!speaker && leader && story.changed) return [where + "Majority Leader: " + tag(leader), story.ousted ? "The caucus replaced its leader" : ""];
                return null;
            }).filter(Boolean)[0];
            if(found) toast(found[0], found[1]);
        };
        /* A question put to the player, in the game's own vote pop-up (its ids, for its look: it covers the
           screen until it is answered). A choice's `tone` colours its button – "yes" or "D" blue, "no" or "R"
           red, grey without one. Resolves with the id of the choice. */
        const ASK_TONE = { yes: "complVPlaySupB", D: "complVPlaySupB", no: "complVPlayOppB", R: "complVPlayOppB" };
        /* (a question nobody is waiting on any more – the week has gone by, or another game is loaded – is
           taken down; a menu of the game's that was open underneath is still open) */
        const dropAsk = () => {
            const stale = Array.from(document.querySelectorAll("[data-dd-ask]"));
            if(!stale.length) return null;
            const under = stale[0].getAttribute("data-dd-under") === "1";
            stale.forEach(node => node.remove());
            env.put("menuIsOpen", under);
            return under;
        };
        const ask = question => new Promise(resolve => {
            const before = dropAsk();
            const under = before === null ? env.get("menuIsOpen") === true : before;
            const pop = document.createElement("div");
            pop.id = "complVPlayPopDiv";
            pop.setAttribute("data-dd-ask", question.kind || "");
            pop.setAttribute("data-dd-under", under ? "1" : "0");
            pop.style.zIndex = "2147483000";
            const box = document.createElement("div");
            box.id = "complVPlayPFolder2";
            box.style.cssText = "height:auto;max-height:70vh;margin-top:34vh;padding:10px 0 14px;";
            const head = document.createElement("h2"); head.textContent = question.title; box.appendChild(head);
            if(question.text) { const line = document.createElement("p"); line.style.cssText = "font-size:26px;margin:6px 20px 0;"; line.textContent = question.text; box.appendChild(line); }
            const row = document.createElement("div");
            question.choices.forEach(choice => {
                const button = document.createElement("button");
                button.id = ASK_TONE[choice.tone] || "complVPlayAbsB";
                button.style.cssText = "width:auto;min-width:200px;padding:5px 16px;";
                button.textContent = choice.label;
                button.addEventListener("click", event => { event.stopPropagation(); env.playClick(); pop.remove(); env.put("menuIsOpen", under); resolve(choice.id); });
                row.appendChild(button);
            });
            box.appendChild(row);
            pop.appendChild(box);
            document.body.appendChild(pop);
            env.put("menuIsOpen", true);
        });
        const crazies = require("./src/compat/crazies.js");
        const leaders = createLeaders({
            env, settings, store: politicsStore, log: (message, error) => console.warn(TAG + " " + message, error || ""), ask,
            /* (Baconator Congressional Crazies, where it is installed: see src/compat/crazies.js) */
            other: { present: crazies.present, writable: () => crazies.writable(env.nation()), keep: result => crazies.keep(env.nation(), Object.assign({ tally: env.get("houseParNominees") }, result)),
                kept: chamber => crazies.kept(env.nation(), chamber, env.year()) },
            notify: told => { leaderNews.push(told); setTimeout(() => { if(leaderNews.length) tellLeaders(); }, 50); }
        });
        leaders.install();
        const tickets = createTickets({
            env, settings, salt: () => { const data = politicsStore(); return data && Number.isFinite(data.salt) ? data.salt : 0; },
            log: message => console.log(TAG + " " + message),
            notify: told => toast(told.nominee + " picks " + told.mate, [told.office, (env.state(told.state) || {}).name || told.state].filter(Boolean).join(", "))
        });
        tickets.install();

        /* The race raters (src/game/forecast.js, src/engine/raters.js): their week comes after every turn of
           the game's, and when a save is loaded. Their ratings live in the mod's corner of the save. */
        const ratingsStore = () => {
            try {
                const data = Executive.mods.saveData;
                if(!forecasting.validStore(data.ratings)) data.ratings = forecasting.emptyStore();
                return data.ratings;
            } catch(error) {
                return null;                                   // no game loaded
            }
        };
        const forecast = forecasting.createForecast({ env, ledger, ledgerStore, store: ratingsStore, log: (message, error) => console.warn(TAG + " " + message, error || "") });
        ratingsUi.install({ forecast: () => forecast, atlas: () => atlas });
        /* (the upsets page quotes the raters' last word on a race) */
        shiftsUi.install({ ledgerStore, ratingOf: (year, office, key) => (settings.get("ratings") === false ? null : forecast.ratingOf(year, office, key)) });
        /* (… and go with their races into an election night: the Desk shows them, and the feed says when a
           result goes against them) */
        controller.setRatings((office, stateId, district, year) => (settings.get("ratings") === false ? null
            : forecast.ratingOf(year, office, office === "usHouse" ? String(stateId).toUpperCase() + "-" + Number(district) : String(stateId).toUpperCase())));
        const openRatings = options => ratingsUi.open(options);
        /* (districts that have been redrawn – after a census, or in between – are rated afresh) */
        surveyor.on((event, detail) => { if(event === "round" && detail && Array.isArray(detail.states)) { try { forecast.redrawn(detail.states); } catch(error) { /* the ratings catch up by themselves */ } } });
        const rateWeek = () => {
            if(settings.get("ratings") === false) return;
            try {
                forecast.update();
                ratingsUi.refresh();
            } catch(error) {
                console.error(TAG + " could not bring the ratings up to date", error);
            }
        };
        /* A rater moves the player's own race: a word about it (a click opens the page). */
        forecast.on((event, changes) => {
            if(event !== "changes" || !Array.isArray(changes)) return;
            const own = env.playerId();
            if(own === null || own === undefined) return;
            const moved = changes.filter(change => change.from !== null);
            if(!moved.length) return;
            const cycle = moved[0].cycle;
            let found = null;
            try { found = forecast.view(cycle); } catch(error) { found = null; }
            if(!found) return;
            const mine = moved.filter(change => change.cycle === cycle).map(change => {
                const seat = found.offices[change.office] ? found.offices[change.office].seats.find(item => item.key === change.key) : null;
                return seat && ((seat.holder && seat.holder.id === own) || (seat.cands || []).some(cand => cand.id === own)) ? change : null;
            }).filter(Boolean);
            if(!mine.length) return;
            const change = mine[0], rater = raters.raterOf(change.rater);
            toast(rater.short + ": " + raters.labelOf(rater, change.to), "Your race, from " + raters.labelOf(rater, change.from), () => openRatings({ cycle, office: change.office }));
        });

        /* The same race by district on Better Election Maps' own state maps (src/compat/district-layer.js). */
        let archiveStamp = null, archive = [];
        const archivedRecords = () => {
            const stamp = env.year() + "." + env.week();
            if(stamp !== archiveStamp) {
                archiveStamp = stamp;
                try { archive = collectRecords(env).records; } catch(error) { archive = []; }
            }
            return archive;
        };
        if(mapdata.available()) {
            districtLayer.install({ atlas: () => atlas, env, settings, night: () => controller.night(), records: archivedRecords, ledger: ledgerStore, openDistricts });
            controller.on("tick", () => districtLayer.refresh());
            controller.on("view", () => districtLayer.refresh());
            surveyor.on(event => { if(event === "redrawn" || event === "mapped" || event === "source") districtLayer.refresh(); });
        }
        if(mapdata.available() && !mapsBridge.prefers('house')) {
            /* Better Election Maps asks for a state's House map by the state's name or its two letters. */
            let codes = null;
            const codeFor = fileId => {
                if(/^[a-z]{2}$/.test(fileId)) return fileId.toUpperCase();
                if(!codes) {
                    codes = new Map();
                    env.states().forEach(stats => { if(stats && stats.name && stats.id) codes.set(String(stats.name).trim().toLowerCase().replace(/\s+/g, "-"), String(stats.id).toUpperCase()); });
                    if(!codes.size) { codes = null; return null; }
                }
                return codes.get(fileId) || null;
            };
            houseMaps.install({
                codeFor,
                /* (not while the player has the redistricting tool's maps shown instead: then that mod reads its own files) */
                has: stateId => settings.get("districtMaps") !== false && settings.get("toolMaps") !== true && atlas.ready() && atlas.has(stateId) && atlas.seats(stateId) >= 2 && (!globalThis.bmHouseNight?.night?.active || atlas.settled(stateId)),
                svg: stateId => atlas.houseSvg(stateId)
            });
        } else if(!mapdata.available()) {
            console.log(TAG + " no county maps found next to this mod: district maps are off (they are drawn on Better Election Maps' county maps)");
        }

        /* The yardstick for the county benchmarks: the last time the office was on the ballot in the state,
           county by county, from the ledger (the night's own results are already in it by the time the night
           is planned; `baselineFor` only looks at earlier years). */
        controller.setBaseline((office, stateId, year) => {
            try {
                const store = ledgerStore();
                if(!store) return null;
                const archive = env.get("usSenateArchive");
                const entry = office === "usSenate" && Array.isArray(archive) ? archive.find(item => item && item.category === "general" && Number(item.year) === Number(year)) : null;
                return ledger.baselineFor(store, office, stateId, year, entry ? Number(entry.senateClass) : null);
            } catch(error) {
                return null;
            }
        });
        /* What the polls said: the game runs polls of its own for President, U.S. Senate and Governor and
           keeps them all (`indPollResults`). Sorted by office and state once per night. */
        let pollIndex = null;
        controller.setPolls((office, stateId, year, race) => {
            try {
                const all = env.get("indPollResults");
                if(!Array.isArray(all) || !all.length) return null;
                if(!pollIndex || pollIndex.source !== all || pollIndex.size !== all.length || pollIndex.year !== Number(year)) {
                    const byRace = new Map();
                    all.forEach(poll => {
                        if(!poll || (poll.category !== "general" && poll.category !== "primary") || Number(poll.year) !== Number(year) || !poll.stateID || !Array.isArray(poll.results)) return;
                        /* A race is given the polls of its own stage: a party's primary those of the primary
                           season, a general election its own – and a runoff, or a special election held on the
                           same day as the regular one (other mods poll both, and mark them), only its own. */
                        const kind = poll.category === "primary" ? "primary" : poll.runoff === true ? "runoff" : poll.special === true ? "special" : "general";
                        const key = String(poll.electType) + "|" + String(poll.stateID).toUpperCase() + "|" + kind;
                        if(!byRace.has(key)) byRace.set(key, []);
                        byRace.get(key).push(poll);
                    });
                    pollIndex = { source: all, size: all.length, year: Number(year), byRace };
                }
                const stage = race && race.stage ? race.stage : "general";
                const kind = stage === "primary" || stage === "primaryRunoff" ? "primary" : stage === "generalRunoff" ? "runoff" : "general";
                const found = pollIndex.byRace.get(String(office) + "|" + String(stateId).toUpperCase() + "|" + kind) || null;
                /* (A runoff nobody polled again goes by the polls of the first round that named both finalists.) */
                return found || (kind === "runoff" ? pollIndex.byRace.get(String(office) + "|" + String(stateId).toUpperCase() + "|general") || null : null);
            } catch(error) {
                return null;
            }
        });
        /* Who held a seat going into the night ("D" | "R" | "O", or null where nothing says): the incumbent's
           side if one is running, otherwise the side that won the seat last time – a district by its number,
           as the Shifts page has it. A state's electoral votes "belong" to the party that carried the state
           last time, whoever is President. */
        const seatIndexes = new WeakMap();
        const previousSide = race => {
            const listed = (race.source && Array.isArray(race.source.cands) ? race.source.cands : null) || (race.native && Array.isArray(race.native.cands) ? race.native.cands : null) || race.cands || [];
            const incumbent = race.type === "president" ? null : listed.find(cand => cand && cand.incumbent === true);
            if(incumbent) return betterMaps.blocOf(betterMaps.sideOf(incumbent));
            const night = controller.night();
            if(!night) return null;
            if(!seatIndexes.has(night)) seatIndexes.set(night, shifts.buildIndex(collectRecords(env).records));
            const archive = env.get("usSenateArchive");
            const entry = race.type === "usSenate" && Array.isArray(archive) ? archive.find(item => item && item.category === "general" && Number(item.year) === night.year) : null;
            const district = race.district === null || race.district === undefined || !Number.isFinite(Number(race.district)) ? null : Number(race.district);
            /* (A Senate special another mod counts fills a seat of another class: that mod's note says which.) */
            const special = race.outside && race.type === "usSenate" ? require("./src/compat/baconator.js").specialClass(env.nation(), race.stateId, night.year) : null;
            if(race.outside && race.type === "usSenate" && special === null) return null;
            const last = shifts.previousSameSeat(seatIndexes.get(night), { office: race.type, stateId: race.stateId, district, klass: special !== null ? special : entry ? Number(entry.senateClass) : null, year: night.year, special: special !== null });
            return last ? last.winnerSide : null;
        };
        deskUi.install({ mapsBridge, version: VERSION, openShifts, heldBy: previousSide, canOpenState: stateId => betterMaps.canOpenState(stateId), openState: stateId => betterMaps.openState(stateId) });

        /* Better Election Maps' hover box marks whoever leads the count as the projected winner; when the desk
           has called a race for a candidate who is behind, put the mark where it belongs (see the file). */
        betterMaps.install({ night: () => controller.night(), previousSide });
        controller.on("open", () => betterMaps.watch());
        controller.on("calls", () => betterMaps.refresh());
        controller.on("tick", () => betterMaps.refresh());
        /* It also searches the whole page for portraits, including the page hidden behind the election-night
           screen, which made the first hover over each state take a second or two; keep that page out of
           the search for as long as the screen covers it (see the file). */
        controller.on("view", () => betterMaps.cover());

        /* Ways into the explorer and the districts page from the game's Elections page, next to its own tabs. */
        const addElectionsTab = () => {
            const anchor = document.getElementById("electTabPolls") || document.getElementById("electTabArch");
            if(!anchor || !anchor.parentNode) return;
            const add = (id, text, title, action, after) => {
                if(document.getElementById(id)) return document.getElementById(id);
                const button = document.createElement("button");
                button.id = id;
                button.className = "electTabClosed";
                button.textContent = text;
                button.title = title;
                button.addEventListener("click", () => { env.playClick(); action(); });
                after.parentNode.insertBefore(button, after.nextSibling);
                return button;
            };
            const shiftsTab = add("dd-elect-shifts", "Shifts", "Shifts & Upsets", () => openShifts(), anchor);
            if(mapdata.available() && settings.get("districtMaps") !== false) add("dd-elect-districts", "Districts", "Congressional Districts", () => openDistricts(), shiftsTab);
            else if(document.getElementById("dd-elect-districts")) document.getElementById("dd-elect-districts").remove();
            if(settings.get("ratings") !== false) add("dd-elect-ratings", "Ratings", "Race Ratings", () => openRatings(), document.getElementById("dd-elect-districts") || shiftsTab);
            else if(document.getElementById("dd-elect-ratings")) document.getElementById("dd-elect-ratings").remove();
        };
        const available = new Set(Executive.symbols.functions);
        if(available.has("runNextTurn")) Executive.functions.registerPostHook("runNextTurn", () => setTimeout(() => {
            /* (the maps first: a race is rated on the lines it will be run on) */
            try { redraws.weekly(); } catch(error) { console.error(TAG + " could not see to the redistricting between censuses", error); }
            try { dropAsk(); leaders.weekly(); } catch(error) { console.error(TAG + " could not note the chambers' seats", error); }
            rateWeek();
        }, 0));
        Executive.game.onGameLoad.registerListener(() => {
            tickets.reset();
            forecast.reset();
            setTimeout(rateWeek, 2500);
            /* (a question of another game's is gone with it) */
            if(dropAsk() !== null) env.put("menuIsOpen", false);
            /* (a motion to vacate the player had not answered when the game was saved is put to them again –
               now, before a turn can be played) */
            try { const again = leaders.resume(); if(again && typeof again.catch === "function") again.catch(error => console.error(TAG + " could not take up the motion to vacate", error)); } catch(error) { console.error(TAG + " could not take up the motion to vacate", error); }
        });
        ["electionPage", "fedElectPage", "stateElectPage", "cityElectPage", "archiveElectPage", "customElectPage", "favoriteElectPage", "indPollsPage"]
            .filter(name => available.has(name))
            .forEach(name => Executive.functions.registerPostHook(name, addElectionsTab));

        /* One namespaced global: handy from the console, and a stable handle for other mods. */
        mod.version = VERSION;
        mod.controller = controller;
        mod.settings = settings;
        mod.openShifts = openShifts;
        mod.openDistricts = openDistricts;
        mod.openRatings = openRatings;
        mod.forecast = forecast;
        mod.redraws = redraws;
        mod.leaders = leaders;
        mod.tickets = tickets;
        mod.ledger = ledgerStore;
        const recorded = new WeakSet();
        mod.canRecordHouse = night => Boolean(night && controller.night() === night && !recorded.has(night)
            && night.isComplete(env.time()) && ledgerStore()?.houseYears?.[night.year]);
        mod.recordHouse = (night, rows) => {
            if(!mod.canRecordHouse(night)) return;
            const kept = require("./src/game/house-book").capture(ledgerStore(), night, env.time(), rows);
            if(kept) recorded.add(night);
            return kept;
        };
        mod.atlas = atlas;
        mod.mapdata = mapdata;
        mod.surveyor = surveyor;
        globalThis.DecisionDesk = mod;
        console.log(TAG + " v" + VERSION + " ready");
    };

    module.exports = mod;
}
