/* Decision Desk – util/rng.js
   Small deterministic random number toolkit.

   Everything the mod randomises about an election night is derived from one seed, so a night can be
   rebuilt exactly (same batches, same calls) from that seed alone. Nothing here touches the game. */

"use strict";

/* 32-bit string hash (xmur3 finaliser). Stable across platforms and JS engines. */
const hashString = text => {
    let h = 1779033703 ^ text.length;
    for(let i = 0; i < text.length; i += 1) {
        h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
        h = (h << 13) | (h >>> 19);
    }
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^ (h >>> 16)) >>> 0;
};

class Rng {
    /* seed: number or string. Strings are hashed. */
    constructor(seed) {
        this.seed = (typeof seed === "number" ? seed : hashString(String(seed))) >>> 0;
        this.state = this.seed;
    }

    /* mulberry32: uniform float in [0, 1). */
    next() {
        this.state = (this.state + 0x6D2B79F5) >>> 0;
        let t = this.state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    range(min, max) {
        return min + (max - min) * this.next();
    }

    /* Integer in [min, max], both inclusive. */
    int(min, max) {
        return Math.floor(this.range(min, max + 1));
    }

    chance(probability) {
        return this.next() < probability;
    }

    /* Standard normal via Box–Muller. */
    normal() {
        let u = 0;
        while(u === 0) u = this.next();
        return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.next());
    }

    /* exp(N(0, sigma)): a multiplicative wobble centred on 1. */
    logNormal(sigma) {
        return Math.exp(this.normal() * sigma);
    }

    pick(list) {
        return list[Math.floor(this.next() * list.length)];
    }

    /* An independent stream for a named sub-task. Forking by label (rather than drawing in sequence) keeps
       one county's plan stable even if another county changes how many numbers it draws. */
    fork(label) {
        return new Rng(hashString(this.seed + "|" + label));
    }
}

/* A stable value in [0, 1) for a label, independent of any night's seed (used for permanent state traits). */
const stableUnit = label => new Rng("stable|" + label).next();

module.exports = { Rng, hashString, stableUnit };
