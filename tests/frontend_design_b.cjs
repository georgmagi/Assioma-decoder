// Run with node tests/frontend_design_b.cjs (no npm dependencies).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');
const source = name => fs.readFileSync(path.join(root, 'web', name), 'utf8');
const element = { addEventListener() {} };
let now = 0, calls = 0, pending = [], fail = false, roomDraws = 0;
const ctx = vm.createContext({
  innerWidth: 1440, innerHeight: 900,
  console, Date: class extends Date { static now() { return now; } },
  $: () => element, document: { addEventListener() {} }, window: { addEventListener() {} },
  S: { snap: null, prevScreen: 'home' },
  fetch: () => { calls++; return fail ? Promise.reject(new Error('offline')) : new Promise(resolve => pending.push(resolve)); },
  HOME: {}, ROOM: { pts: [1] }, renderHome() {}, drawMorning() {},
  drawRoom() { roomDraws++; }, requestAnimationFrame(fn) { fn(); },
});
vm.runInContext(source('home_b.js'), ctx);
vm.runInContext('hbDraw = () => {}; hbFoot = () => {}; hbSetupState = () => {};', ctx);
const run = code => vm.runInContext(code, ctx);
const snap = (day, settings = {}) => ({ data_key: day, morning_version: 1, plan_version: 1, settings });
const settle = async () => { for (let n = 0; n < 12; n++) await Promise.resolve(); };
const resolveBatch = day => pending.splice(0, 4).forEach(resolve => resolve({ ok: true, json: async () => ({ today: day }) }));
(async () => {
  ctx.S.snap = snap('day1'); run('hbRender(S.snap)');
  assert.equal(calls, 4);
  ctx.S.snap = snap('day2'); run('hbRender(S.snap)');
  assert.equal(calls, 4, 'one concurrent batch only');
  resolveBatch('day1'); await settle();
  assert.equal(calls, 8, 'changed key is fetched after the first batch');
  resolveBatch('day2'); await settle();
  assert.equal(run('HB.prog.today'), 'day2');
  assert.equal(run('HB.key'), run('hbKey(S.snap)'));
  ctx.S.snap = snap('day3'); fail = true; run('hbRender(S.snap)'); await settle();
  assert.notEqual(run('HB.key'), run('hbKey(S.snap)'), 'failed request is not marked loaded');
  const afterFailure = calls;
  run('hbRender(S.snap)'); assert.equal(calls, afterFailure, 'failed fetch backs off');
  now = 3001; fail = false; run('hbRender(S.snap)');
  assert.equal(calls, afterFailure + 4, 'failed fetch retries');
  resolveBatch('day3'); await settle();
  const key = run('hbKey(S.snap)');
  ctx.S.snap.settings.weight_kg = 76; assert.notEqual(run('hbKey(S.snap)'), key);
  const weightKey = run('hbKey(S.snap)');
  ctx.S.snap.settings.goal_date = '2027-06-01'; assert.notEqual(run('hbKey(S.snap)'), weightKey);
  const goalKey = run('hbKey(S.snap)'); ctx.S.snap.plan_version++;
  assert.notEqual(run('hbKey(S.snap)'), goalKey);
  assert.equal(run('hbHM(3599)'), '1:00', 'minute rounding carries into hours');
  run('hbSetup(true)'); assert.equal(roomDraws, 1, 'Setup redraws cached room data');

  // CP estimates intentionally have no day; every emitted coordinate must remain finite.
  const coords = [];
  Object.assign(ctx, {
    rbSvg: () => ({ s: {}, w: 400, h: 150 }),
    rbEl: (tag, attrs) => { for (const k of ['x', 'y', 'x1', 'y1', 'x2', 'y2']) if (k in attrs) coords.push(+attrs[k]); },
    rbText: (s, x, y) => coords.push(x, y), marksOf: () => [], tipHtml: () => '',
  });
  run('HB.prog = {goal:{}, eftp:{current:{ftp:220,method:"cp"},series:[]}}; hbGoal({ftp:210,ftp_history:[]},"2026-11-28")');
  assert(coords.length > 0 && coords.every(Number.isFinite), 'CP label has finite coordinates');

  // Execute the actual design-click handler; presentation must not call apply/ingest.
  let handler, presented = 0;
  const button = { dataset: { design: 'b' }, addEventListener: (name, fn) => { handler = fn; }, blur() {} };
  const clickCtx = vm.createContext({
    document: { querySelectorAll: () => [button] }, RB: {}, S: { snap: { power: [[1, 100]] } },
    savePref() {}, rbShowDesign() {}, rbTheme() {}, renderSnapshot() { presented++; },
    apply() { throw Error('design switch re-ingested streams'); },
  });
  const ride = source('ride_b.js');
  const start = ride.indexOf('for (const b of document.querySelectorAll(".designs button")) {');
  const end = ride.indexOf('for (const b of $("rb-span")', start);
  vm.runInContext(ride.slice(start, end), clickCtx);
  handler(); assert.equal(presented, 1);
  console.log('Design B frontend regressions: passed (refresh races/retry, goal invalidation, CP label, Setup redraw, design switch, time rounding).');
})().catch(error => { console.error(error); process.exitCode = 1; });
