# Decision Desk

Decision Desk adds county-by-county reporting, race calls and pre-election ratings to **The Political Process**. You can also change how the game draws House districts, elects party leaders and picks running mates.

- **The count** comes in county by county and by ballot type (early, mail, Election Day, late), on each
  state's own timetable.
- **Seven decision desks** (AP, DDHQ, Fox, NBC, ABC, CBS, CNN) call every race in their own time. Now and
  then one is wrong and withdraws a call.
- **Estimates** of where each race will finish, county benchmarks, an outlook for the presidency, the
  Senate and the House, and the night's closest races.
- **Recounts**, the canvass and reporting errors, under each state's own recount law.
- **Primaries and runoffs** are called too.
- **Ranked choice**: a race nobody wins on first choices is called as going to a tabulation, tabulated round
  by round later in the night, and called off the last round.
- **Ratings**: the Cook Political Report, Sabato's Crystal Ball and Inside Elections rate every November
  race from the year before, and are scored afterwards.
- **Shifts & Upsets**: every race against the last one for the same seat, the upsets by the chance the
  winner was given, and WAR for every candidate and career.
- **Congressional districts** on the map, and a redistricting that draws real lines: gerrymanders of
  varying quality where one party controls the map, clean maps where nobody does. Now and then a map is
  redrawn between censuses.
- **Leaders and running mates**: caucuses elect their leaders, and nominees choose their running mates.

An election night never changes who wins or by how much. Redistricting does change what the new districts
are made of, and the leadership and running-mate options change who holds those posts; each has its switch.

## Requirements

| Component | What you need |
| --- | --- |
| [The Political Process](https://store.steampowered.com/app/1184770/The_Political_Process/) | Tested on **v0.409**. Earlier releases also supported v0.406 and v0.407. On Linux use the Windows game through Steam Play (Proton). |
| [Executive](https://github.com/Xoraurea/tpp-executive/releases/tag/b0.1.2-v0.31x-v0.40x) | **Required.** Use **b0.1.2** for TPP v0.40x or a newer compatible build. The v0.40x package includes the updated game page. |
| [Juanma’s Better Maps (NBC) v0.5.0](https://github.com/juanma-games/my-tpp-mods/releases/tag/v0.5.0) | Recommended with Baconator. District maps need the county data in `modFiles/better-maps`. The count works without it. |
| Ontari’s Baconator + AdvOp | Recommended alongside the map mod. Decision Desk supports Baconator **v1.0.x–v1.2.x**, including Congressional Crazies, Statewide Executive, Runoffs or Staggered Primaries, and Special Elections. Use the matching Framework. |
| [Big Board](https://github.com/vuyp/big-board-tpp) | **Optional.** Use **v1.1.4 or newer** to follow regular and special elections on the same board. |
| Redistricting Tool | Optional. **v1.0.0** is supported for importing maps. |

## Install or update

1. Close The Political Process. Install [Executive b0.1.2 for TPP v0.40x](https://github.com/Xoraurea/tpp-executive/releases/tag/b0.1.2-v0.31x-v0.40x) first. If you already have it, check for **Running Executive** on the main menu.
2. Extract [decision-desk.zip](https://github.com/vuyp/decision-desk-tpp/releases/latest/download/decision-desk.zip). Open the **decision-desk** folder.
3. **Windows** — double-click **Install Decision Desk.bat**. **Linux / Steam Deck** — in Desktop Mode, open a terminal in that folder and run `sh install.sh`.
4. Restart the game. Watch an election night. Click the Desk strip or press **D** to open it. If Big Board is open, press **B** first.

The installer checks Steam libraries, including additional drives. If prompted, use **Steam → The Political Process → Manage → Browse local files** and supply that folder. On Linux choose the game’s Steam folder, outside the Proton prefix.

You can continue an existing save. The installer keeps your existing `config.json` byte for byte. Preferences saved in the game stay in place. When replacing an older copy, the installer moves it to a dated folder in `modFiles/TPP Backups/`. Executive ignores these nested backups.

### Manual installation

Use [decision-desk-lite.zip](https://github.com/vuyp/decision-desk-tpp/releases/latest/download/decision-desk-lite.zip) for the same mod without installer scripts. Move any previous copy outside `modFiles`, extract the ZIP and place **decision-desk** directly under **modFiles**. The final path should be `modFiles/decision-desk/manifest.json`. Copy back your previous `config.json`. On a fresh Lite install, copy `config.example.json` to `config.json` for an editable set of defaults.

### Remove or roll back

With the game closed, move `decision-desk` outside `modFiles`. To go back to an older build, put the saved `decision-desk` folder in its place. Changes that have already happened in a campaign, such as a completed redistricting or a leadership election, remain part of that save.

## Election night

A strip at the top of the election-night screen shows the clock and the latest headline. Click it, or press
**D**, for the Desk.

| View | |
| --- | --- |
| Feed | Calls, poll closings, lead changes, corrections. |
| Specials | Available for supported Baconator specials. Choose a race, then a county for its candidate totals. |
| State | The state or race you have open: count, desks' calls, estimate, county benchmarks, vote by type, what is still uncounted. |
| Races | Every race on the open tab, with a search field. |
| Desks | Each desk's tally, and the races they split on. |
| Recounts | Recounts and corrections. |

The game's own projections follow one desk: the AP, unless you pick another.

**Closest races.** With no state selected, the State view is the national picture: seats called, the
outlook, the closest open races and the closest results: how many were decided by under 1, 5 and 10
points, which seats flipped, when each was called. Once everything is called it names the tipping point.
Click a race to open it on the map.

**Ranked choice.** Where a state has the game's ranked-choice law, a general election is won on first
choices only with a majority of them. Otherwise the desks call it as going to a tabulation; the rounds are
published once the count is complete, and the winner is called off the last one. The first round and the
last are the game's own figures; the rounds between are worked out. House and legislative races show the
last round only: the game keeps no first choices for them.

## Shifts & Upsets, Districts, Ratings

Three buttons on the game's Elections page.

**Shifts & Upsets** lists a general election's biggest shifts, down to county level, its upsets, and each
candidate's WAR: points ahead of a generic candidate of the same party. An upset is rated by the chance
the winner was given before the vote: by the seat, both candidates' records, the kind of year, the polls.
WAR is shown for one election or over careers, with each candidate's strength: the WAR to expect of them
next time. Left out: special elections, races where candidates of neither party took 15% or more, and
ranked-choice races whose last round one party was not in. Every list can be searched (a name, a state, a
district) and narrowed to a state or a party.

**Districts** shows each state's congressional map: who drew it, the seat mix, the counties it splits, and
any statewide race counted by district, on today's lines or the old ones. On election night the same maps
are on Better Election Maps' House pages and behind a "Districts" button on its state maps.

**Ratings** shows the assessments of Cook, Sabato’s Crystal Ball and Inside Elections. **Inc.** marks a candidate seeking re-election. **Open seat** means the sitting member is absent from the ballot. **Your race** follows the contest you enter, including when you leave the House to run for governor.

Choose **Map & moves** to see the map and change log. Pick a rating service above the map. In the House, click a state for its districts, then a seat to find it in the table. If no district plan is available, stripes show the mix of ratings in that state. Each stripe stands for one seat. The state view then lists the districts by number.

The log covers the full cycle. Use **All offices** to combine the races or narrow it to one rater. Click the sort order to start at the other end. Older versions kept only the most recent changes. Any entries already discarded are unavailable.

The first ratings appear in the year before the vote. Cook publishes in batches, Inside Elections usually every other week, and the Crystal Ball a few seats at a time. After the election, Ratings scores each service against the result.

## Redistricting

The game decides when a state redistricts and whether its legislature, a commission or a court does it.
With **Realistic redistricting** on, Decision Desk draws the lines, and each district gets the make-up of
the places it is made of.

**Keep House incumbents apart** is off by default. Turn it on in **Desk → Settings** before a redraw. When several sitting members land in one district, the mod fills the other districts first. It favours the members’ former constituencies, keeps the player in place and never moves anyone across state lines. A state losing seats still has to pair some members. The option leaves voting patterns, district populations and map boundaries alone.

**Who holds the pen.** A legislature draws its own map only if one party has both chambers with the share
of votes the state asks for, and no governor of the other party vetoes it (two thirds override a veto).
Otherwise a commission draws the map, as in the game.

**A party's map** is one of four kinds.

| Kind | What it does | How often |
| --- | --- | --- |
| Aggressive gerrymander | As many seats as it can get, by thin margins. Can collapse in a bad year. | about 1 in 5 |
| Gerrymander | Extra seats with a margin of safety. | about 3 in 10 |
| Defensive map | Shores up the seats the party holds and changes little. | about 3 in 10 |
| Restrained map | Next to no gerrymandering. | about 1 in 4 |

Which one depends on the state. Small delegations and lopsided states have little to gain. A close state
with five seats or more invites ambition. A party that already holds most of the seats plays defence. A
law against favouring a party holds it back. Every mapmaker also misreads the electorate a little, and the
aggressive ones the most, so some gerrymanders work as planned, some gain nothing, and a few backfire.
Over many simulated rounds about 4 party maps in 10 clearly beat a neutral map of the same state, more
than a third gained nothing, and fewer than 1 in 10 did worse.

**Nobody's map.** Commissions and courts ignore party: compact districts, counties kept whole. Where the
map in force was a party's, they start from a clean sheet; otherwise they change no more than the census
requires. Under a "competitive districts" law a commission aims for close seats. A court that strikes a
map down draws its own from a clean sheet.

**Laws.** "Compact districts" counts shape double. "Intact districts" keeps counties and towns together.
Iowa and West Virginia split no county. Districts come out equal in population to within about 0.75%,
usually 0.3%.

How safe a seat is, is read from the save's own House results. The game's gerrymander sliders do not apply
while Realistic redistricting is on. The redistricting turn takes about four seconds, longer if you have
been skipping through turns.

**Between censuses.** With **Mid-decade redistricting** on, a map can change in an odd year, to be used
from the next election. A court may strike down a party's map that has been voted on (the harder it was
drawn for seats, the likelier) and draw its own. And in the year before a midterm, a President's party
holding the House by seven seats or fewer may have its largest state with seats to gain redraw its map:
about one such year in three. Its other states are pressed to follow and under half do; the other party
answers, by referendum where a commission holds the pen; a hurried map can be thrown out before anybody
votes on it. A map already drawn for every seat is left alone, and a new one passes only if it gains seats.

**The Redistricting Tool.** If you draw your maps with Better Election Maps' stand-alone tool, "Use the
Redistricting Tool's maps" shows and follows those. Decision Desk then draws no districts and changes
nothing in the game.

## Leaders and running mates

With **Realistic leadership elections** on, the caucuses of Congress and of your state's legislature vote
after each election. A sitting leader is rarely opposed, and goes with the majority, with age or after long
enough. An open post is contested by ballots and mostly goes up the ladder. A thin majority can need
several ballots to elect its Speaker. The News tab has each chamber's result with the counts.

**Motion to vacate.** Between March of a Congress's first year and October of its second a member may move
to remove the Speaker of the U.S. House: seldom, and likelier against a Republican Speaker, one elected
after several ballots, or a thin majority. Most are tabled or voted down. If one passes, the House elects
again, and whoever moves up leaves a post to fill. Never against you or a protégé of yours.

In a chamber you sit in the game asks you whether you stand, and has you vote. Both stay yours. The names
on its lists are the caucus's own candidates, and the votes behind yours are the caucus's: if you stand you
are weighed like any other member, by rung on the ladder, service, standing and views. The floor vote for
Speaker there is the game's single ballot. If you play on without voting, your caucus votes without you. A
list with one of your protégés on it is left to the game. On a motion to vacate you are asked for your
vote, and after a removal whether you stand, whom you want nominated and how you vote on the floor.

With Baconator's Congressional Crazies installed, the setting chooses whose leadership elections run. With
Decision Desk's, a chamber you sit in is still Baconator's, and that mod's own record is kept in step. An
evenly split U.S. Senate is the Vice-President's party's, whoever held the elections. Left as Baconator has
it: a Senate in which you hold a leadership post yourself, a post it gave a protégé of yours, and one your
own caucus would have to fill.

With **Realistic running mates** on, a nominee chooses from the game's own list by office, age, region and
balance, where the game takes whoever stands closest to the nominee's views. The game's news, the running
mate's record and the Elections page all name that choice. Your own ticket is yours, and a sitting
President keeps the Vice-President. With Baconator's Statewide Executive installed, the setting chooses
whose running mates stand. When Decision Desk chooses a running mate, the nominee’s history records the party and election year once.

## Settings

In the Desk's Settings view. Night settings apply from the next election night.

| Setting | Default |
| --- | --- |
| Realistic reporting | on |
| Decision desk calls (off: no recounts or reporting errors either) | on |
| The game follows | AP |
| Other decision desks | on |
| Recounts | on |
| Reporting errors and canvass | on |
| Partisan gap between ballot types (0 none, 1 real, 2 double) | 1.0 |
| Congressional district maps | on |
| Realistic redistricting (off: the game's own numbers) | on |
| Use the Redistricting Tool's maps | off |
| Mid-decade redistricting | on |
| Keep House incumbents apart | off |
| Race ratings | on |
| Realistic leadership elections | on |
| Realistic running mates | on |
| Clock and headline strip | on |
| Open the Desk when the night starts | off |

Where Baconator's Mod does the same thing, the switch is a choice between the two mods, Decision Desk's
by default: **Leadership elections** (Congressional Crazies), **Running mates** (Statewide Executive) and
**Closest races** (Framework: whose list its Closest Races button opens).

`config.json` in the mod's folder holds the defaults and more. Edit it and restart the game.

| Key | |
| --- | --- |
| `errorRate` | How often counties err and canvasses find ballots: 1 realistic, 0 never, up to 5. |
| `batchNoise` | How uneven batches of one ballot type are. |
| `primaryHours` | `false`: primary, runoff and off-year nights keep the game's own clock. |
| `stateOverrides` | Per state: `early` and `mail` (`"first"`, `"mixed"`, `"last"`, `"central"`), `pace`, `tail`, `hold`, `earlyUse`, `mailUse`, `gap`, `earlyGap`. |
| `pollHours` | States that close at two times: `false` for one closing, or `late`, `gap`, `anchor`, `release`, `at`, `where`. The table is in `src/engine/pollhours.js`. |
| `recountOverrides` | Per state: `auto`, `manual`, `request` (margins as a share of the vote; `true` any margin, `null` none), `partial`, `waivable`, `method`. |
| `followDesk`, `otherDesks`, `deskOff` | The desk the game follows, whether the others show, built-in desks to leave out. |
| `desks` | The list of desks: built-in ids, a built-in id with numbers changed, or your own (`id`, `name`, then `confidence`, `spread`, `lag`, `closeLag`, `closeSigma`, `recountMargin`, `recountSafe`, `trailingMinCounted`, `covers`, `seatMargin`, `seatVotes`). The built-in numbers are in `src/engine/desks.js`. |
| `desk` | What all desks share: `confidence`, `priorSigma`, `lateSigma`, `closeDoubt`, `easeSigma`. |
| `estimate`, `polls` | The estimate of a race and the polling average: see `src/engine/estimate.js` and `polls.js`. |
| `districtMaps`, `realisticRedistricting`, `toolMaps` | The three district settings. |
| `midDecade`, `ratings`, `leadership`, `runningMates`, `closestRaces` | The five switches above. |
| `separateIncumbents` | Set to `true` to minimise House incumbent pairings at the next redraw. |
| `districtLists` | `true`: keep the game's county lists in step with the map. |
| `districtEffort` | 2 searches twice as long at a redistricting. |
| `mapData` | The folder with the county maps, if not Better Election Maps' `data`. |

## Compatibility

### Election coverage

I recommend **Baconator + [Better Maps (NBC) v0.5.0](https://github.com/juanma-games/my-tpp-mods/releases/tag/v0.5.0)**. Use Baconator for statewide offices and special elections. I'll keep supporting v0.5.0 as the baseline for both mods.

[Better Maps v0.6.0](https://github.com/juanma-games/my-tpp-mods/releases/tag/v0.6.0) lets you do more in statewide offices, but some features overlap with Baconator. The two mods keep separate officeholders. If you're continuing a campaign, stick with the mod you used to start it.

Open **Options → Election coverage → Edit**. You can also get there from **Big Board → Help** or **Decision Desk → Settings**.

- **Open with** chooses the first screen for regular nights and standalone specials separately. Press **B** to switch views during the count. If a special falls on a regular election night, it shares that night's board.
- **Rules and results** appears with v0.6.0. By default, Decision Desk handles reporting, projections and House districts. Baconator handles statewide offices, primaries, runoffs and specials. You can switch any of these to Better Maps. Restart TPP after changing them.

### Other integrations

- **Better Election Maps** (NBC News Edition v0.5.0 and v0.6.0). District maps are drawn on its county maps and shown
  on its House pages and state maps. None of its files is changed.
- **Baconator's Mod** v1.0.x to v1.2.x. Primary weeks, runoffs and the statewide offices are reported and
  called. **Specials** follows the calendar’s returns. When a Senate special has county results but no schedule, Decision Desk counts it on the state’s county clocks. Where both mods elect leaders, pick running mates or list the closest races, a setting chooses.
  On the legislature and city tabs the closest races are always that mod's list.
- **Redistricting Tool** v1.0.0. See above. Its files are never changed.
- The mod hooks game functions and replaces none. It can be added to a save or removed from one at any
  time.
- What it writes into the game's own data: the night's reporting arrays and "projected" flags; poll-closing
  times on primary, runoff and off-year nights, and in Kentucky, Florida, New Hampshire and North Dakota in
  November; each district's list of counties; and, at a redistricting, each district's make-up.
- With the leadership and running-mate options on: the names on the game's own lists of leadership
  nominees (in a chamber you sit in, also the votes counted on them), the two whips of each chamber, a
  News item for each chamber's result, the leaders in Congressional Crazies' own record (with that mod,
  also the U.S. Senate's four posts, their holders' records and the posts' history lists), and the
  nominee's running mate.

## Known limits

- Special elections are not called by the desks. One held with a general election follows the other mod's
  count, which can stand still for much of the night.
- Ranked-choice House and legislative races show the last round only.
- House and legislative races held before the mod was added to a save count towards upsets and WAR only
  back to the last redistricting before that.
- Ratings cover President, Senate, Governor and U.S. House.
- District lines inside a large county are modelled, not real.
- The Districts tool compares the current and previous maps. From v1.5, the ledger can also keep the election-year geography for up to 24 House elections. With Big Board v1.1, it can retain completed local vote estimates for the campaign archive.
- Maps drawn by hand in the game's redistricting dialog are untested.

## Troubleshooting

- **No Desk strip.** The folder must be `modFiles\decision-desk` with `manifest.json` directly inside, and
  Realistic reporting must be on. Nights you skip are not reported.
- **The Desk covers something.** Drag it by its title, or press D.
- **No Districts button.** It needs Better Election Maps (`modFiles\better-maps` with `data\counties`) and
  "Congressional district maps" on. A save opened for the first time takes about a minute to map.
- **Anything else.** Open the game's console and look for lines that begin `[Decision Desk]`.

## For modders

`globalThis.DecisionDesk` has `version`, `settings`, `openShifts()`, `openDistricts(options)`,
`openRatings(options)`, `controller`, `atlas`, `surveyor`, `forecast`, `redraws`, `leaders`, `tickets` and
`ledger()`.

- `controller.night()` is the current night: `races`, `desks`, `feed`, `states`.
  `controller.on("start" | "open" | "tick" | "calls" | "view" | "data" | "retime", fn)` subscribes.
- A race has `calls[deskId]`, `analysis`, `polls`, `bench`, `post` and `stage`. The night answers
  `estimateAt(race, time)`, `standing(race, deskId, time)`, `outlookAt(type, time)`,
  `expectedAt(race, time)`, `resultAt(race, time)` (leader, margin, share counted, called or not),
  `tippingAt(type, time)` and `outsideOf(type)` (races another mod counts).
- `leaders.log()` is the record of leadership elections; `leaders.move(options)` tries a motion to vacate.
- `forecast.view(2048)` is a cycle's ratings (`offices.usHouse.seats[i].ratings.cook`: -4 Solid R … 4 Solid D),
  `forecast.ratingOf(2048, "usSenate", "TX")` one race's.
- `atlas.view("TX")` is a state's map: `viewBox`, `districts` (outline `d`, `people`, `counties`), `lines`
  and `plan`. `plan.pen` says who drew it: `{ mode: "partisan", party, style }` or
  `{ mode: "neutral", why, sheet }`. Also `atlas.view("TX", "previous")`, `linesAt`, `makeupOf`, `houseSvg`,
  `countRace` and `on(fn)`.

The source is plain JavaScript. `src/engine` is the model (`districts/mapmaker.js` decides who draws and
what kind of map, `districts/draw.js` draws it, `districts/fresh.js` is the clean sheet), `src/game` the
adapter to the game, `src/analysis` shifts, upsets and WAR, `src/compat` the other mods, `src/ui` the
interface. The raters are in `engine/raters.js`, ranked-choice rounds in `engine/ranked.js`, mid-decade
redistricting in `engine/districts/midcycle.js`, leaders and running mates in `engine/leaders.js` and
`engine/tickets.js`, what was expected of a race before the vote in `analysis/eve.js`, the closest races
in `engine/closest.js`.

You are welcome to share and modify this mod.

## Changes

**1.5.4**

Better Maps (NBC) update compatibility fixes:

- Fixed election night freezing with Better Maps v0.6.0 and Baconator.
- Fixed the House tab loading every state's districts at once.
- Fixed Senate special election totals changing when you opened the map.
- You can now choose which mod handles each feature under **Options → Election coverage**.
- Corrected the in-game author credit to vuyp.

I recommend using Better Maps v0.5.0 and the Baconator Mod's implementation of statewide offices and special elections for use with my mods. If it's very important to you to be able to play in these statewide office roles in greater depth, you should give Better Maps v0.6.0 a shot, but please note there may be conflicts. My mods will always support v0.5.0 of Better Maps as a baseline and, where there are updates, will look into compatibility.

**1.5.2**

- Fixed Senate specials that stayed at zero votes through the end of election night.
- Kept the regular ballot available when a special opens first. You can follow both Senate races when a state elects two senators.
- Fixed statewide races that went missing in years when the state had no governor election.

**1.5.1**

- Cut the wait before election night opens, especially in states with a lot of counties.
- Fixed a slowdown when saving district breakdowns. On slower PCs, Decision Desk could keep checking the same races and never reach the rest.
- Reduced the time spent fetching county results for Big Board’s count charts.

**1.5.0**

- Added county and candidate results for supported special elections, including a Senate special on the regular ballot.
- Added the map and complete rating history for retained cycles. The race list marks incumbents and open seats. The player’s badge follows their candidacy.
- Added an option to minimise House incumbent pairings. Fixed missing and duplicate vice-presidential nomination entries.
- Matched primary county returns to compatible Better Election Maps data. New House archive records preserve the map and completed local estimates.
- The installer shows file counts, progress and a clear completion prompt.

The Ratings map uses state outlines and county control points derived from [US Atlas](https://github.com/topojson/us-atlas) under [its included license](src/ui/US-Atlas-license.txt). Campaign district boundaries come from the campaign.

**1.4.2 — Senate leadership fix, 4 December 2026**

- With Congressional Crazies, the Vice President’s party leads a 50–50 Senate regardless of which mod ran the leadership elections.
- The Senate seating chart, leader profiles and office histories agree on the current holders and show a new term after re-election.
- If a post becomes vacant in a tied Senate, the correct caucus elects a successor on the next turn.

**1.4.1** Compatibility with Baconator's Mod v1.2: where both mods elect leaders, choose running mates or
list the closest races, a setting chooses between them. Upsets rated by the chance the winner was given
before the vote; WAR over careers, with each candidate's strength; ratings that know the candidates and
the kind of year. Leadership results in the News tab, and motions to vacate the Speaker. The night's
closest results by band, flipped seats and the tipping point. Fixed: Alaska's district map drawn as a few
lines; news of a running mate that named somebody else; a long career losing its first races.

**1.4.0** Race ratings (Cook, Sabato's Crystal Ball, Inside Elections) and a Ratings page. Ranked-choice
races called as going to a tabulation and tabulated round by round. Redistricting between censuses: court
orders, and the rare redistricting war. Leadership elections and running mates chosen as in life. A shell
installer for Linux and macOS. Compatibility with Baconator's Mod v1.1. A district's counties changed by
hand in the game no longer make a new map. Search and filters on the lists of Shifts & Upsets, Ratings and
the Desk's Races view.

**1.3.0** Compatibility with Baconator's Mod. Primaries and runoffs called; each state's own poll hours on
primary and off-year nights; states that close at two times. An outlook for President, Senate and House;
turnout estimates. Redistricting rebuilt: districts of whole counties, the game's redistricting laws,
gerrymanders of varying quality, clean maps from commissions and courts, and the option to follow the
Redistricting Tool. A leaner interface. Wrong figures put right: flipped seats, divided electoral
votes, special elections and others.

**1.2.0** Recounts, the canvass and reporting errors. Congressional district maps. Seven decision desks,
estimates and county benchmarks.

**1.1.0** The count re-tuned against real results by ballot type and real counting speeds. Game v0.407.

**1.0.0** First release.
