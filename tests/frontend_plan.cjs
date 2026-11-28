// Run: node tests/frontend_plan.cjs
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const box = {innerHTML:'',querySelector:()=>null,querySelectorAll:()=>[]};
const ctx = vm.createContext({
  Date:class extends Date { constructor(...args) { super(...(args.length ? args : ['2026-11-28T12:00:00Z'])); } },
  $:()=>box, window:{addEventListener(){}},chartTips(){},
  isoOf:d=>d.toISOString().slice(0,10),dayOf:s=>new Date(s+'T12:00:00Z'),
  SHORT_DAY:new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short'}),fmt:String,hm:String,esc:String,
});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../web/plan.js'),'utf8'),ctx);
const blocks=[{n:1,start:'2026-10-19',end:'2026-11-22'},{n:2,start:'2026-11-23',end:'2026-12-20'},{n:3,start:'2026-12-21',end:'2027-01-17'}];
ctx.d={blocks};
const run=s=>vm.runInContext(s,ctx);
assert.deepEqual(JSON.parse(JSON.stringify(run('planBlockSets(d,"2026-11-28")'))),{visible:blocks.slice(1),completed:blocks.slice(0,1)});
assert.equal(run('planBlockSets(d,"2026-11-22").completed.length'),0,'last day stays visible');
assert.equal(run('planBlockSets(d,"2027-01-18").visible.length'),0,'all completed is supported');
ctx.d={blocks:blocks.map(b=>({...b,count:0,first:0,weeks:[],weeks_n:4,minutes:0,tss:0,done_tss:0})),days:[]};
run('renderPlanGrid(d)');
assert(box.innerHTML.includes('<details class="pl-archive"'),'old blocks are recoverable without deletion');
assert(box.innerHTML.indexOf('Block 2')<box.innerHTML.indexOf('<details class="pl-archive"'),'active block comes first');
assert(box.innerHTML.indexOf('Block 1')>box.innerHTML.indexOf('<details class="pl-archive"'),'old block is inside archive');
assert(box.innerHTML.includes('Not scheduled yet'),'empty block is not labelled as a zero-load prescription');
console.log('Plan calendar: completed-block folding, boundary dates, active-first order and unscheduled state — passed.');
