'use strict';
const assert = require('node:assert/strict');
const { buildTimeline } = require('../decision-desk/src/engine/desk');
const { buildRead } = require('../decision-desk/src/engine/estimate');
const ledger = require('../decision-desk/src/game/ledger');

// A split report, a correction, a quiet interval and a tie. Different
// counties report together at 40 and 80. The last row is after the count.
function county(votes, times, expected, dirty) {
  return {
    votes, times, expected, dirty, lastCount: 3,
    curves: [[0, .5, .7, 1], [0, .2, .6, 1], [0, .3, .9, 1]],
    shares: [.3, .25, .4, .05],
    release: [[0,0,0,0], [.9,.3,0,0], [1,1,.4,.3], [1,1,1,1]],
    strength: .75, actual: 1.1, uneven: .04
  };
}
const places = [
  county([60, 30, 10], [0, 10, 40, 70], .2),
  county([50, 70, 10], [0, 20, 40, 80], -.1, 1),
  county([20, 30, 0], [0, 50, 60, 80], -.2),
  county([0, 0, 0], [0, 30, 40, 70], 0)
];
const timeline = buildTimeline(0, 3, places, [35, 90]);
const read = buildRead({
  timeline, places, pair: [0, 1], prior: -.04, direction: 1,
  known: t => t < 35 ? 0 : .45,
  lean: {typical: [.05, .2, -.1, .2], actual: [.1, .22, -.2, .1], lateSpread: .35}
});
// Reference readings from Decision Desk 1.5.0, including the hold while a
// report is in dispute. Check each public read, not just the final tally.
assert.deepEqual(read.margin, Float32Array.of(
  -0.010714286, 0.203414857, 0.203414857, 0.203414857, 0.0270417519,
  0.0753062889, 0.0263232831, 0.022000771, 0, 0
));
assert.deepEqual(read.sigma, Float32Array.of(
  0.0450000018, 0.0309512522, 0.0309512522, 0.0309512522, 0.0167895593,
  0.0177029092, 0.0157030988, 0.0119402772, 0, 0
));
assert.deepEqual(read.counted, Float32Array.of(
  0, 0.139285713, 0.289285719, 0.289285719, 0.553571403,
  0.610714257, 0.66785717, 0.778571427, 1, 1
));

// Give the ledger a zero millisecond budget. It must always make progress,
// must resume across office boundaries and must never put its cursor in the save.
const race = state => ({state, cands: [], counties: [{cands:[{votes:100}]}]});
const races = {electNightP: {elections: [race('IA'), race('SC')]}, electNightG: {elections: [race('WI')]}};
const env = {get: key => races[key]};
const store = ledger.emptyStore();
for (const key of ['president|IA', 'president|SC', 'governor|WI', 'governor|PA']) {
  store.seats[key] = [{y:2038, t:[100]}];
}
const before = JSON.stringify(store);
const visited = [], pass = {};
const atlas = {planKey: () => '', settled: state => {visited.push(state); return false;}};
const step = () => ledger.keepCounts(env, store, atlas, 0, pass);
assert.deepEqual([step(), step(), step(), step()], [2,1,0,0]);
assert.deepEqual(visited, ['IA','SC','WI']);
assert.equal(JSON.stringify(store), before);
// Replacing an election or loading another save starts a fresh pass.
races.electNightG.elections = [race('PA')];
assert.equal(step(), 2);
assert.equal(ledger.keepCounts(env, structuredClone(store), atlas, Infinity, pass), 0);
assert.deepEqual(visited.slice(3), ['IA','IA','SC','PA']);
console.log('Passed projection, reporting hold and district work queue checks');
