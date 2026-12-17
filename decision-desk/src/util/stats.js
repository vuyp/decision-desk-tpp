/* Decision Desk – util/stats.js
   The little statistics the analysis shares. */

"use strict";

/* The standard normal distribution's cumulative probability: the chance that a quantity which usually misses
   by 1 lands below x. (Abramowitz & Stegun 26.2.17; good to about seven decimal places.) */
const normalCdf = x => {
    const t = 1 / (1 + 0.2316419 * Math.abs(x));
    const tail = 0.3989422804014327 * Math.exp(-x * x / 2) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return x >= 0 ? 1 - tail : tail;
};

const mean = values => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);

/* The logarithm of the gamma function (Lanczos). */
const LANCZOS = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.001208650973866179, -0.000005395239384953];
const logGamma = x => {
    let y = x;
    let series = 1.000000000190015;
    for(let j = 0; j < 6; j += 1) { y += 1; series += LANCZOS[j] / y; }
    const t = x + 5.5;
    return -(t - (x + 0.5) * Math.log(t)) + Math.log(2.5066282746310005 * series / x);
};

/* The regularised incomplete beta function, by its continued fraction (Lentz's method). */
const betaFraction = (a, b, x) => {
    const TINY = 1e-300;
    let c = 1;
    let d = 1 - (a + b) * x / (a + 1);
    d = 1 / (Math.abs(d) < TINY ? TINY : d);
    let value = d;
    for(let m = 1; m <= 200; m += 1) {
        const even = m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m));
        d = 1 + even * d; d = 1 / (Math.abs(d) < TINY ? TINY : d);
        c = 1 + even / c; if(Math.abs(c) < TINY) c = TINY;
        value *= d * c;
        const odd = -(a + m) * (a + b + m) * x / ((a + 2 * m) * (a + 2 * m + 1));
        d = 1 + odd * d; d = 1 / (Math.abs(d) < TINY ? TINY : d);
        c = 1 + odd / c; if(Math.abs(c) < TINY) c = TINY;
        const step = d * c;
        value *= step;
        if(Math.abs(step - 1) < 1e-12) break;
    }
    return value;
};
const incompleteBeta = (a, b, x) => {
    if(!(x > 0)) return 0;
    if(!(x < 1)) return 1;
    const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
    return x < (a + 1) / (a + b + 2) ? front * betaFraction(a, b, x) / a : 1 - front * betaFraction(b, a, 1 - x) / b;
};

/* Student's t: the chance that such a quantity lands below x. With many degrees of freedom it is the normal. */
const NORMAL_FROM = 150;
const studentCdf = (x, df) => {
    if(!(df < NORMAL_FROM)) return normalCdf(x);
    const tail = 0.5 * incompleteBeta(df / 2, 0.5, df / (df + x * x));
    return x >= 0 ? 1 - tail : tail;
};

/* Election results miss their expectations by a little most of the time and by a lot once in a while: more
   often than the normal curve allows. `fatCdf` is the chance that a quantity whose usual miss (standard
   deviation) is 1 lands below z, when its misses come in tails that fat: a Student's t with `df` degrees of
   freedom, scaled so that its usual miss is still 1. `fatLogDensity` is the logarithm of its density (for
   finding the `df` that fits a set of misses). df of 150 or more, or none, is the normal curve. */
const shrink = df => Math.sqrt((df - 2) / df);
const fatCdf = (z, df) => (df > 2 && df < NORMAL_FROM ? studentCdf(z / shrink(df), df) : normalCdf(z));
const fatLogDensity = (z, df) => {
    if(!(df > 2 && df < NORMAL_FROM)) return -0.5 * z * z - 0.9189385332046727;
    const scale = shrink(df), x = z / scale;
    return logGamma((df + 1) / 2) - logGamma(df / 2) - 0.5 * Math.log(df * Math.PI) - (df + 1) / 2 * Math.log(1 + x * x / df) - Math.log(scale);
};

module.exports = { normalCdf, mean, logGamma, incompleteBeta, studentCdf, fatCdf, fatLogDensity };
