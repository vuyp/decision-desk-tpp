/* Decision Desk – engine/closest.js
   The night's closest races, as two lists: the ones still open, by the lead on the board; and the ones
   called, by the winner's lead. Reference works sort an election's close contests into three bands – decided
   by less than one point, by less than five, by less than ten – and the count of each heads the second list.

   Pure functions; nothing here touches the game. */

"use strict";

/* What counts as close: within ten points. */
const CLOSE = 0.1;
/* A margin is a result once the count is as good as in. Until then it is only the board's: a safe seat called
   as its polls close shows whatever its first few precincts happen to say. */
const SETTLED = 0.95;
const BANDS = [1, 5, 10];

const sizeOf = item => Math.abs(item.found.margin);

/* items – one per race: { race, found (Night.resultAt: { margin, called, counted, … } – or null before a
           vote is in), started (its polls have closed), contested (somebody else is standing) }
   Returns { open     the uncalled ones with votes in, narrowest lead first,
             decided  the called ones somebody contested whose count is as good as in, narrowest first (a
                      winner the board still has behind counts by how far behind),
             close    those of `decided` within ten points }. Races level with each other keep their order. */
const closeRows = items => {
    const list = (Array.isArray(items) ? items : []).filter(item => item && item.found && Number.isFinite(item.found.margin));
    const narrowest = (a, b) => sizeOf(a) - sizeOf(b);
    const open = list.filter(item => !item.found.called && item.started && item.found.counted > 0).sort(narrowest);
    const decided = list.filter(item => item.found.called && item.contested && item.found.counted >= SETTLED).sort(narrowest);
    return { open, decided, close: decided.filter(item => sizeOf(item) < CLOSE) };
};

/* "2 under 1 pt · 7 under 5 · 19 under 10": how many of a list of margins (shares of the vote) fall inside
   each band. A band that adds nothing to the one before it is left out; with none inside ten points the
   text is empty. */
const bandsText = margins => {
    const sizes = (Array.isArray(margins) ? margins : []).map(value => Math.abs(Number(value))).filter(Number.isFinite);
    const parts = [];
    let last = 0;
    BANDS.forEach(band => {
        const count = sizes.filter(value => value < band / 100).length;
        if(count > last) parts.push(count + " under " + band + (parts.length ? "" : band === 1 ? " pt" : " pts"));
        last = count;
    });
    return parts.join(" · ");
};

module.exports = { CLOSE, SETTLED, BANDS, closeRows, bandsText };
