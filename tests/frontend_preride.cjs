// Run: node tests/frontend_preride.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '../web/app.js'), 'utf8');
const elements = new Map();
const $ = id => { if (!elements.has(id)) elements.set(id, { value: '', innerHTML: '', textContent: '', hidden: false, clientWidth: 800, clientHeight: 240, attrs: {}, getAttribute(k) { return this.attrs[k]; }, setAttribute(k,v) { this.attrs[k] = v; } }); return elements.get(id); };
let draws = 0;
const ctx = vm.createContext({ $, WO: { list: [] }, THEME: 'b', loadWorkouts() {},
  fmt: v => String(Math.round(v)), minsec: s => `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`,
  esc: s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'),
  rbOn: () => true, drawPreProfile() { draws++; }, weighNum: () => 75,
});
vm.runInContext(src.slice(src.indexOf('const preOn ='), src.indexOf('// the workout\'s profile')), ctx);
const run = code => vm.runInContext(code,ctx);
const rows = run('preStepRows([[300,.5,.7,"Warm-up"],[600,1,1,"<hard>"],[120,null,null,"Free effort"]],288)');
assert(rows.includes('144–202 W') && rows.includes('288 W'), 'actual pedal targets, ramps included');
assert(rows.includes('&lt;hard&gt;') && !rows.includes('<hard>'), 'workout labels escaped');
assert(rows.includes('Free effort') && rows.includes('free'), 'free steps stay free');
assert(!run('preStepRows([[60,1,1,"Work"]],null)').includes('0 W'), 'missing FTP is not zero watts');
ctx.WO.list = [{ id:'test', name:'Test', total:1200, steps:[[300,.5,.7,'Warm-up'],[900,.7,.7,'Steady']], estimate:{avg_w:190,if:.7,tss:20,kj:230} }];
ctx.s = {workout_id:'test',settings:{ftp:288}};
$('pre-kg').value='75.4'; $('pre-watch').attrs['aria-pressed']='true'; $('pre-bottles').attrs['aria-pressed']='true';
run('renderPreride(s); renderPreride(s)');
assert.equal($('pre-kg').value,'75.4'); assert.equal($('pre-watch').attrs['aria-pressed'],'true');
assert.equal($('pre-bottles').attrs['aria-pressed'],'true'); assert.equal(draws,1,'unchanged polls do not redraw the canvas');
assert($('pre-sequence').innerHTML.includes('Steady'));
$('pre-profile').clientHeight=260; run('renderPreride(s)'); assert.equal(draws,2,'height changes invalidate chart');
ctx.s.workout_id=null; run('renderPreride(s)');
assert.equal($('pre-wo').hidden,false,'B free-ride page has an intentional empty profile');
assert.equal($('pre-name').textContent,'Free ride');
ctx.WO.list = [{id:'vo2',name:'VO2',total:3600,steps:[[3600,1.12,1.12,'Work']],estimate:{avg_w:323,if:1.12,tss:100,kj:800}}];
ctx.s.workout_id='vo2'; run('renderPreride(s)');
assert($('pre-fuel').textContent.includes('sugar'), 'short quality workouts keep their fuel reminder');
// Stepped profiles must be hoverable across a whole long step, not only near its midpoint.
const handlers = {}, tips = [];
const wrap = {append(...nodes) { tips.push(...nodes); }};
const cv = {parentElement:wrap,style:{},offsetLeft:0,offsetTop:0,clientHeight:100,
  getBoundingClientRect:()=>({left:0,top:0}),addEventListener:(name,fn)=>{handlers[name]=fn;}};
const tipCtx = vm.createContext({cv,getComputedStyle:()=>({position:'relative'}),placeTip(){},
  document:{createElement:()=>({style:{},hidden:true})},act(){}});
vm.runInContext(src.slice(src.indexOf('function chartTips('),src.indexOf('// a chart\'s marks')),tipCtx);
vm.runInContext('chartTips(cv,()=>[{x:250,y:50,x0:0,x1:500,html:"step"}])',tipCtx);
handlers.mousemove({clientX:10,clientY:50});
assert.equal(tips[2].hidden,false,'whole long step responds to hovering');
console.log('Pre-ride: exact targets, escaped labels, preserved inputs, free ride, quality fuel and full-step hovering — passed.');
