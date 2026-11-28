// Run: node tests/frontend_nudge.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(require('node:path').join(__dirname, '../web/app.js'), 'utf8');
const elements = new Map();
const $ = id => { if (!elements.has(id)) elements.set(id, { hidden: true, textContent: '', offsetWidth: 1, classList: { add() {}, remove() {} } }); return elements.get(id); };
let chimes = 0, timer;
const ctx = vm.createContext({ $, S: { snap: { screen: 'ride', ride: { clock: '0:20:00' } } },
  document: { body: { classList: { contains: () => false } } }, chime() { chimes++; },
  clearTimeout() {}, setTimeout(fn, ms) { timer = { fn, ms }; return 1; } });
vm.runInContext(src.slice(src.indexOf('function renderFuel('), src.indexOf('// the chime:')), ctx);
ctx.f = { n: 2, since_s: 0, in_s: 600, next_fuel: true, fuel: true };
vm.runInContext('renderFuel(f); renderFuel(f)', ctx);
assert.equal(chimes, 1, 'one chime per due reminder');
assert.equal($('nudge').hidden, false);
assert.equal(timer.ms, 5000, 'quiet notice stays readable for five seconds');
timer.fn(); assert.equal($('nudge').hidden, true);
ctx.f = { n: 3, since_s: 30, in_s: 570, fuel: true };
vm.runInContext('renderFuel(f)', ctx); assert.equal(chimes, 1, 'no late replay of an old reminder');
console.log('Hydration reminder: one notification, five-second auto-hide, no stale replay — passed.');
