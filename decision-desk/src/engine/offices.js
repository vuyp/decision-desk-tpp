/* Decision Desk – engine/offices.js
   The kinds of race the mod knows, beyond the nine the game counts itself.

   The game elects a President, Congress, governors, the player's own legislature and city. Other mods add
   offices of their own: Baconator's Statewide Executive elects each state's lieutenant governor, attorney
   general, secretary of state and the rest of the down-ballot statewide offices, county by county like a
   governor. Each is a race type of its own here, named below in ballot order.

   A contest also has a stage: the general election, a party's primary, or the runoff of either.

   Pure data and words. */

"use strict";

const OFFICE_LABELS = {
    ltGovernor: "Lt. Governor", attorneyGeneral: "Attorney General", secretaryOfState: "Secretary of State", treasurer: "Treasurer", auditor: "Auditor",
    comptroller: "Comptroller", superintendent: "Superintendent", agricultureCommissioner: "Agriculture Commissioner",
    insuranceCommissioner: "Insurance Commissioner", laborCommissioner: "Labor Commissioner", landCommissioner: "Land Commissioner"
};
const OFFICE_ORDER = Object.keys(OFFICE_LABELS);
const isOfficeType = type => Object.prototype.hasOwnProperty.call(OFFICE_LABELS, type);

/* The game's own kinds, for a label where there is no container to ask. */
const GAME_LABELS = {
    president: "President", usSenate: "U.S. Senate", governor: "Governor", usHouse: "U.S. House", stateHouse: "State House", stateSenate: "State Senate",
    mayor: "Mayor", cityCouncil: "City Council", schoolBoard: "School Board"
};
const labelOf = type => GAME_LABELS[type] || OFFICE_LABELS[type] || String(type || "");

const STAGES = ["general", "generalRunoff", "primary", "primaryRunoff"];
const isPrimaryStage = stage => stage === "primary" || stage === "primaryRunoff";
const PARTY_WORDS = { D: "Democratic", R: "Republican", N: "all-party" };
/* "Democratic primary", "Republican primary runoff", "all-party primary", "runoff" (of a general election),
   and nothing for a plain general election. */
const stageWords = (stage, party) => {
    if(stage === "generalRunoff") return "runoff";
    if(!isPrimaryStage(stage)) return "";
    return (PARTY_WORDS[party] || "") + (PARTY_WORDS[party] ? " " : "") + (stage === "primaryRunoff" ? "primary runoff" : "primary");
};

module.exports = { OFFICE_LABELS, OFFICE_ORDER, isOfficeType, GAME_LABELS, labelOf, STAGES, isPrimaryStage, stageWords };
