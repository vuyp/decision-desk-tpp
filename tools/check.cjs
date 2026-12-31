'use strict';
// Run without the game. Parse modules as CommonJS but do not execute the loader.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const folder = path.resolve(__dirname, '..', 'decision-desk');
const manifest = require(path.join(folder, 'manifest.json'));
const index = fs.readFileSync(path.join(folder, 'payload.sha256'), 'utf8');
const files = new Set(index.trim().split('\n').map(line => line.slice(66)));
const scripts = [...files].filter(f => f.endsWith('.js'));
let links = 0;
for (const script of scripts) {
  const source = fs.readFileSync(path.join(folder, script), 'utf8');
  new vm.Script('(function (exports, require, module, __filename, __dirname) {\n' + source + '\n})', {filename:script});
  for (const [, request] of source.matchAll(/\brequire\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
    const key = path.posix.normalize(path.posix.join(path.posix.dirname(script), request));
    const candidates = [key, key+'.js', key+'.json', key+'/index.js'];
    assert(candidates.some(c => files.has(c)), script + ' missing ' + request);
    links++;
  }
}
console.log(scripts.length, 'scripts and', links, 'case-sensitive imports checked');
const settings = require(path.join(folder, 'src/settings.js'));
const sample = require(path.join(folder, 'config.example.json'));
assert.deepEqual(settings.all(), sample, 'Refresh config.example.json from built-in defaults');
assert.equal(sample.realisticReporting, true);
assert.equal(sample.realisticCalls, true);
assert.equal(sample.followDesk, 'ap');
assert.equal(sample.mapData, '');
const entry = fs.readFileSync(path.join(folder, 'main.js'), 'utf8');
assert(entry.includes('const VERSION = "' + manifest.version.string.slice(1) + '"'));
console.log(manifest.version.string, 'default settings and version passed');

require('./elections.cjs');
require('./reporting.cjs');
require('./specials.cjs');
require('./maps.cjs');
