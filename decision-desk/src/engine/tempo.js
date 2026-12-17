/* Decision Desk – engine/tempo.js
   Fits a state's count to the time that is really left on the night's clock.

   A reporting plan is written for a night that runs to its last minute. The game's clock, though, moves in
   ticks, and how big a tick is depends on the speed the player has chosen: about five minutes of the night
   at "Normal", twenty at "Fast", fifty at "Very Fast". The last tick before the clock runs out can therefore
   fall well short of the end, and whatever the plan had left for those final minutes would only surface after
   the game's countdown had reached zero.

   A Tempo is the fix: a map between the plan's own clock ("plan time") and the game's clock ("game time") for
   one state. It starts out as the identity. When the pace changes it is bent from that moment on, so that the
   rest of the plan – however much is left – ends where it has to. Everything already reported stays exactly
   where it was, and the order of events never changes; the count simply runs a little faster or slower from
   then on. At "Normal" speed the whole adjustment is about one percent.

   The map is piecewise linear: a list of segments { p, g, k } meaning "from plan time p, which is game time g,
   one plan unit lasts k game units".

   Pure; nothing here touches the game. */

"use strict";

/* The fastest the rest of a plan may be played: at this rate what is left surfaces practically at once. */
const MIN_RATE = 1e-4;

class Tempo {
    /* start: the state's poll-closing time, before which the two clocks are the same by definition. */
    constructor(start) {
        this.start = Number(start) || 0;
        this.segments = [{ p: this.start, g: this.start, k: 1 }];
    }

    /* Game time of a moment of the plan. */
    gameAt(planTime) {
        const segments = this.segments;
        if(planTime <= segments[0].p) return planTime;
        let segment = segments[0];
        for(let i = 1; i < segments.length; i += 1) {
            if(segments[i].p <= planTime) segment = segments[i];
            else break;
        }
        return segment.g + (planTime - segment.p) * segment.k;
    }

    /* The moment of the plan that a game time stands for. */
    planAt(gameTime) {
        const segments = this.segments;
        if(gameTime <= segments[0].g) return gameTime;
        let segment = segments[0];
        for(let i = 1; i < segments.length; i += 1) {
            if(segments[i].g <= gameTime) segment = segments[i];
            else break;
        }
        return segment.p + (gameTime - segment.g) / segment.k;
    }

    /* From game time `from` onwards, play the rest of the plan so that plan time `planEnd` falls on game time
       `gameEnd`. Returns false if nothing of the plan is left to move. */
    bend(from, planEnd, gameEnd) {
        const anchorGame = Math.max(from, this.start);
        const anchorPlan = this.planAt(anchorGame);
        if(!(planEnd > anchorPlan)) return false;
        const rate = Math.max(MIN_RATE, (gameEnd - anchorGame) / (planEnd - anchorPlan));
        /* Anything bent from this moment or later is superseded. */
        while(this.segments.length > 1 && this.segments[this.segments.length - 1].g >= anchorGame - 1e-9) this.segments.pop();
        const last = this.segments[this.segments.length - 1];
        if(this.segments.length === 1 && last.g >= anchorGame - 1e-9) { last.k = rate; return true; }
        this.segments.push({ p: anchorPlan, g: anchorGame, k: rate });
        return true;
    }
}

module.exports = { Tempo, MIN_RATE };
