// Progress: long-term numbers from every ride (training.py on the Python side). Fitness, fatigue
// and form over time, a month calendar (click a ride to open it) and weekly totals. Uses C, $, fmt,
// blend, act, THEME, store and dither from app.js.
"use strict";

const PROG = { data: null, version: null, month: null, range: store.get("pmcRange", 90), metric: store.get("wkMetric", "time_s"), plots: {} };
const MONTH = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" });
const SHORT_DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const hm = (s) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}`;
const dayOf = (iso) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };
const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

async function showStats(s) {
  if (PROG.data && HOME.efFtp !== s.config.ftp) { HOME.efFtp = s.config.ftp; drawEftp(PROG.data, s); }   // FTP changed
  if (S.prevScreen !== "stats" || HOME.loadedFor !== s.data_key) {     // the history
    HOME.loadedFor = s.data_key;
    loadRides();
  }
  // (re)load on arriving here, and when a ride was saved or deleted, the day or the FTP changed meanwhile
  if (PROG.loading || (PROG.data && S.prevScreen === "stats" && PROG.version === s.data_key)) return;
  PROG.version = s.data_key;
  PROG.loading = true;
  try {
    PROG.data = await (await fetch("/api/progress")).json();
  } catch { return; } finally { PROG.loading = false; }
  if (!PROG.month) PROG.month = dayOf(PROG.data.today);
  renderProgress();
}
function redrawProgress() { if (PROG.data && !$("scr-stats").hidden) renderProgress(); }

function renderProgress() {
  const d = PROG.data, t = d.totals;
  $("prog-totals").innerHTML = [["Rides", t.rides], ["Time", hm(t.time_s)], ["TSS", fmt(t.tss)], ["Work", `${fmt(t.work_kj / 1000, 1)} MJ`]]
    .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
  renderNow(d.pmc);
  drawGoal();
  makePmc(d.pmc);
  renderCalendar();
  makeWeekly(d.weeks);
  drawVt1Trend();
  drawChecks();
  drawDurability();
  drawEftp(d, S.snap);
  HOME.efFtp = S.snap?.config.ftp;
  drawEfficiency();
  drawHrFitness();
}

// ---- today's fitness, fatigue and form, and what the form means
function formWord(tsb) {
  if (tsb > 25) return "very fresh: fitness may be slipping";
  if (tsb > 5) return "fresh: good for a race or a test";
  if (tsb >= -10) return "neutral";
  if (tsb >= -30) return "productive training load";
  return "very high load: plan some rest";
}
function renderNow(p) {
  const n = p.days.length;
  if (!n) { $("pmc-now").innerHTML = `<p class="empty-note">No rides yet.</p>`; return; }
  // form as everywhere else (Home, Plan, training.pmc): today's, from yesterday's fitness and fatigue;
  // after a ride today, where it leaves you tomorrow beside it
  const i = n - 1, ctl = p.ctl[i], atl = p.atl[i], tsb = p.tsb[i], next = ctl - atl;
  const since = p.days.length < 42 ? `<p class="note">Fitness builds over about six weeks of riding, so it reads low for now (${n} ${n === 1 ? "day" : "days"} of history).</p>` : "";
  $("pmc-now").innerHTML =
    `<div class="now"><span class="lab">Fitness</span><span class="num">${fmt(ctl)}</span></div>` +
    `<div class="now"><span class="lab">Fatigue</span><span class="num">${fmt(atl)}</span></div>` +
    `<div class="now"><span class="lab">Form</span><span class="num">${tsb > 0 ? "+" : ""}${fmt(tsb)}</span><span class="word">${formWord(tsb)}` +
    `${p.tss[i] ? ` · ${next > 0 ? "+" : ""}${fmt(next)} tomorrow after today's ride` : ""}</span></div>` + since;
}

// ---- the fitness / fatigue / form chart
function makePmc(p) {
  if (PROG.plots.pmc) { PROG.plots.pmc.destroy(); delete PROG.plots.pmc; }
  const el = $("pmc-chart");
  if (!p.days.length) return;
  const lcd = THEME === "lcd";
  const x = p.days.map((iso) => dayOf(iso).getTime() / 1000);
  const pos = p.tsb.map((v) => (v >= 0 ? v : null)), neg = p.tsb.map((v) => (v < 0 ? v : null));
  const axisFont = "12px 'Barlow Semi Condensed', 'IBM Plex Sans', sans-serif";
  const bars = uPlot.paths.bars({ size: [0.7, 12] });
  // placed apart like the ride graphs: form's zero line at a quarter of the height (its bars
  // between the bottom and the middle), fitness and fatigue in the upper part
  const loadMax = Math.max(20, ...p.ctl, ...p.atl) * 1.08;
  const formAbs = Math.max(10, ...p.tsb.map(Math.abs)) * 1.1;
  const range = () => {
    const last = x[x.length - 1] + 86400 * 0.5;
    const first = PROG.range ? Math.max(x[0] - 86400 * 0.5, last - PROG.range * 86400) : x[0] - 86400 * 0.5;
    return [first, Math.max(last, first + 14 * 86400)];
  };
  const readout = (u) => {
    const i = u.cursor.idx;
    if (i == null || u.cursor.left < 0) { uTip(u, null); return; }
    uTip(u, tipHtml(SHORT_DAY.format(dayOf(p.days[i])), [["fitness", fmt(p.ctl[i]), "", C.power], ["fatigue", fmt(p.atl[i]), "", C.hr],
      ["form", `${p.tsb[i] > 0 ? "+" : ""}${fmt(p.tsb[i])}`, "", p.tsb[i] >= 0 ? C.good : C.warn], ["ridden", p.tss[i] ? fmt(p.tss[i]) : "–", p.tss[i] ? "TSS" : ""]]));
  };
  const zero = (u) => {                                           // form's zero line
    const y = Math.round(u.valToPos(0, "form", true)) + 0.5;
    u.ctx.save(); u.ctx.strokeStyle = blend(C.fg, C.panel, 0.7); u.ctx.lineWidth = devicePixelRatio || 1;
    u.ctx.beginPath(); u.ctx.moveTo(u.bbox.left, y); u.ctx.lineTo(u.bbox.left + u.bbox.width, y); u.ctx.stroke(); u.ctx.restore();
  };
  PROG.plots.pmc = new uPlot({
    width: el.clientWidth, height: el.clientHeight, legend: { show: false }, padding: [24, 8, 0, 0],
    cursor: { drag: { x: false, y: false, setScale: false }, y: false, points: { size: 9, width: 2, fill: () => C.panel } },
    scales: { x: { time: true, range }, load: { range: () => [-0.55 * loadMax, loadMax] },
              form: { range: () => [-formAbs, 3 * formAbs] } },
    axes: [
      { stroke: C.dim, font: axisFont, grid: { stroke: C.grid, width: 1 }, ticks: { show: false }, space: 70,
        values: (u, v) => v.map((s) => SHORT_DAY.format(new Date(s * 1000))) },
      { scale: "load", stroke: blend(C.power, C.panel, 0.2), font: axisFont, size: 44, ticks: { show: false },
        grid: { stroke: C.grid, width: 1 }, filter: (u, v) => v.map((n) => (n >= 0 ? n : null)) },   // labels only where it lives
      { scale: "form", side: 1, stroke: C.dim, font: axisFont, size: 44, ticks: { show: false }, grid: { show: false },
        filter: (u, v) => v.map((n) => (n <= formAbs ? n : null)), values: (u, v) => v.map((n) => (n == null ? "" : (n > 0 ? "+" : "") + n)) },
    ],
    series: [{},
      { scale: "form", stroke: "transparent", width: 0, paths: bars, points: { show: false },
        fill: lcd ? dither : blend(C.good, C.panel, 0.45) },                                                    // fresh
      { scale: "form", stroke: "transparent", width: 0, paths: bars, points: { show: false },
        fill: lcd ? blend(C.fg, C.panel, 0.55) : blend(C.warn, C.panel, 0.45) },                                // tired
      { scale: "load", stroke: lcd ? C.fg : C.hr, width: lcd ? 1.25 : 1.75, points: { show: false },
        ...(lcd ? { dash: [4, 3] } : {}) },                                                                     // fatigue
      { scale: "load", stroke: C.power, width: lcd ? 3 : 2.75, points: { show: false } }],                     // fitness
    hooks: { drawClear: [zero], setCursor: [readout] },
  }, [x, pos, neg, p.atl, p.ctl], el);
  if (!el._observed) {
    el._observed = true;
    new ResizeObserver(() => PROG.plots.pmc?.setSize({ width: el.clientWidth, height: el.clientHeight })).observe(el);
  }
}
for (const b of $("pmc-range").querySelectorAll("button")) {
  b.classList.toggle("on", +b.dataset.days === PROG.range);
  b.addEventListener("click", () => {
    PROG.range = +b.dataset.days; store.set("pmcRange", PROG.range);
    for (const o of $("pmc-range").querySelectorAll("button")) o.classList.toggle("on", o === b);
    if (PROG.data) makePmc(PROG.data.pmc);
    b.blur();
  });
}

// ---- the month calendar: rides per day (click one to open it), totals per week
function renderCalendar() {
  const d = PROG.data, m = PROG.month, today = d.today;
  $("cal-title").textContent = MONTH.format(m);
  const first = new Date(m.getFullYear(), m.getMonth(), 1);
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));    // back to Monday
  const tssMax = Math.max(100, ...Object.values(d.days).map((rs) => rs.reduce((a, r) => a + (r.tss || 0), 0)));
  const cells = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "Week"].map((h) => `<div class="cal-h">${h}</div>`);
  const day = new Date(start);
  for (let w = 0; w < 6; w++) {
    let wkTime = 0, wkTss = 0;
    for (let k = 0; k < 7; k++) {
      const iso = isoOf(day), rides = d.days[iso] || [];
      const tss = rides.reduce((a, r) => a + (r.tss || 0), 0);
      wkTime += rides.reduce((a, r) => a + (r.ride_s || 0), 0); wkTss += tss;
      const out = day.getMonth() !== m.getMonth();
      const shade = rides.length ? Math.min(1, 0.25 + 0.75 * tss / tssMax) : 0;
      cells.push(`<div class="cal-d${out ? " out" : ""}${iso === today ? " today" : ""}${rides.length ? " has" : ""}" style="--load:${shade.toFixed(2)}">` +
        `<span class="dn">${day.getDate()}</span>` +
        rides.map((r) => `<button class="chip" data-id="${r.id}" title="Open this ride">${hm(r.ride_s)}${r.tss != null ? ` · ${fmt(r.tss)}` : ""}</button>`).join("") +
        `</div>`);
      day.setDate(day.getDate() + 1);
    }
    cells.push(`<div class="cal-w">${wkTime ? `<b>${hm(wkTime)}</b><span>${fmt(wkTss)} TSS</span>` : ""}</div>`);
    if (day.getMonth() !== m.getMonth() && w >= 3) break;          // no empty trailing week
  }
  const grid = $("cal-grid");
  grid.innerHTML = cells.join("");
  for (const c of grid.querySelectorAll(".chip")) c.addEventListener("click", () => act("open", c.dataset.id));
}
$("cal-prev").addEventListener("click", () => { PROG.month = new Date(PROG.month.getFullYear(), PROG.month.getMonth() - 1, 1); renderCalendar(); });
$("cal-next").addEventListener("click", () => { PROG.month = new Date(PROG.month.getFullYear(), PROG.month.getMonth() + 1, 1); renderCalendar(); });
$("cal-today").addEventListener("click", (e) => { PROG.month = dayOf(PROG.data.today); renderCalendar(); e.currentTarget.blur(); });

// ---- weekly totals: the last 12 weeks
const WK = { time_s: ["h", (v) => v / 3600, (v) => hm(v * 3600)], tss: ["TSS", (v) => v, (v) => fmt(v)], work_kj: ["kJ", (v) => v, (v) => fmt(v)] };
function makeWeekly(weeks) {
  if (PROG.plots.wk) { PROG.plots.wk.destroy(); delete PROG.plots.wk; }
  const el = $("wk-chart"), lcd = THEME === "lcd", [unit, conv, show] = WK[PROG.metric];
  const x = weeks.map((w) => dayOf(w.start).getTime() / 1000), y = weeks.map((w) => conv(w[PROG.metric]));
  const axisFont = "12px 'Barlow Semi Condensed', 'IBM Plex Sans', sans-serif";
  const readout = (u) => {
    const i = u.cursor.idx;
    if (i == null || u.cursor.left < 0) { uTip(u, null); return; }
    const w = weeks[i];
    uTip(u, tipHtml(`Week of ${SHORT_DAY.format(dayOf(w.start))}`, [["rides", w.rides], ["time", hm(w.time_s)],
      ["load", fmt(w.tss), "TSS"], ["work", fmt(w.work_kj), "kJ"]]));
  };
  PROG.plots.wk = new uPlot({
    width: el.clientWidth, height: el.clientHeight, legend: { show: false }, padding: [12, 8, 0, 0],
    cursor: { drag: { x: false, y: false, setScale: false }, y: false, points: { size: 9, width: 2, fill: () => C.panel } },
    scales: { x: { time: true, range: () => [x[0] - 3.5 * 86400, x[x.length - 1] + 3.5 * 86400] },
              y: { range: () => [0, Math.max(unit === "h" ? 1 : 50, ...y) * 1.15] } },
    axes: [
      { stroke: C.dim, font: axisFont, grid: { show: false }, ticks: { show: false }, space: 60,
        values: (u, v) => v.map((s) => SHORT_DAY.format(new Date(s * 1000))) },
      { stroke: C.dim, font: axisFont, size: 44, ticks: { show: false }, grid: { stroke: C.grid, width: 1 },
        values: (u, v) => v.map((n) => (unit === "h" ? `${n}h` : n)) },
    ],
    series: [{}, { stroke: lcd ? C.fg : C.power, width: lcd ? 1 : 0, points: { show: false },
                   fill: lcd ? dither : blend(C.power, C.panel, 0.25), paths: uPlot.paths.bars({ size: [0.62, 40] }) }],
    hooks: { setCursor: [readout] },
  }, [x, y], el);
  if (!el._observed) {
    el._observed = true;
    new ResizeObserver(() => PROG.plots.wk?.setSize({ width: el.clientWidth, height: el.clientHeight })).observe(el);
  }
  const [last, prev] = [weeks[weeks.length - 1], weeks[weeks.length - 2]];
  $("wk-note").innerHTML = `This week <b>${show(conv(last[PROG.metric]))}</b> ${unit === "h" ? "" : unit}` +
    (prev ? ` &nbsp;·&nbsp; last week <b>${show(conv(prev[PROG.metric]))}</b> ${unit === "h" ? "" : unit}` : "");
}
for (const b of $("wk-metric").querySelectorAll("button")) {
  b.classList.toggle("on", b.dataset.m === PROG.metric);
  b.addEventListener("click", () => {
    PROG.metric = b.dataset.m; store.set("wkMetric", PROG.metric);
    for (const o of $("wk-metric").querySelectorAll("button")) o.classList.toggle("on", o === b);
    if (PROG.data) makeWeekly(PROG.data.weeks);
    b.blur();
  });
}

// ---- charts over time with lanes: one date axis, a lane per measure (each with its own scale and
// gridlines, stacked, never two scales on one plot), hover details and click-to-open on every mark
function laneChart(cv, height, lanes, t0, t1, opts = {}) {
  const dpr = devicePixelRatio || 1, wd = cv.parentElement.clientWidth;
  if (!wd) return null;
  cv.style.width = wd + "px"; cv.style.height = height + "px";
  cv.width = Math.round(wd * dpr); cv.height = Math.round(height * dpr);
  const ctx = cv.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, wd, height);
  const ml = 46, mr = opts.mr ?? 14, mt = 8, mb = 22, gap = 30, W = wd - ml - mr;   // opts.mr: room for a right scale
  const total = height - mt - mb - gap * (lanes.length - 1), wsum = lanes.reduce((a, l) => a + l.weight, 0);
  const X = (t) => ml + ((t - t0) / (t1 + 86400e3 - t0)) * W;
  ctx.font = "11px 'Barlow Semi Condensed', 'IBM Plex Sans', sans-serif";
  let top = mt;
  for (const l of lanes) {
    const h = (total * l.weight) / wsum, y0 = l.y0, y1 = l.y1, base = top + h;
    l.Y = (v) => base - ((v - y0) / (y1 - y0)) * h;
    l.top = top; l.h = h;
    ctx.strokeStyle = C.grid; ctx.fillStyle = C.dim; ctx.lineWidth = 1; ctx.textAlign = "right";
    for (let v = Math.ceil(y0 / l.step) * l.step; v <= y1 + 1e-9; v += l.step) {
      ctx.beginPath(); ctx.moveTo(ml, l.Y(v)); ctx.lineTo(ml + W, l.Y(v)); ctx.stroke();
      ctx.fillText(l.fmt(v), ml - 6, l.Y(v) + 4);
    }
    ctx.textAlign = "left"; ctx.fillStyle = C.dim;                   // the lane's name, top left
    ctx.fillText(l.label, ml + 4, top + 11);
    top = base + gap;
  }
  ctx.textAlign = "center"; ctx.fillStyle = C.dim;                  // a date label every week or so
  const days = (t1 - t0) / 86400e3, every = days > 120 ? 28 : days > 50 ? 14 : 7;
  for (let t = t1; t >= t0; t -= every * 86400e3) ctx.fillText(SHORT_DAY.format(new Date(t)), X(t + 43200e3), height - 5);
  return { ctx, X, lanes, ml, W };
}
const niceRange = (vals, step, pad) => [Math.floor((Math.min(...vals) - pad) / step) * step, Math.ceil((Math.max(...vals) + pad) / step) * step];

// ---- thresholds over time (vt1.py): VT1 (alpha 1 = 0.75) and VT2 (0.5, near FTP) of every ride, a
// heart-rate lane over a power lane. Dots / squares with 80 % intervals where a ride crossed; open
// (VT1) or filled (VT2) triangles where it only gave a bound, pointing the way the threshold lies;
// a dashed bar for "somewhere in this gap". On Statistics and on Home.
const VT1T = { all: [] };
function vt1Trend(ids, height) {
  const w = { ids, height, marks: [], data: null };
  chartTips($(ids.chart), () => w.marks);
  w.draw = (data) => { w.data = data; drawVt1Into(w); };
  VT1T.all.push(w);
  return w;
}
function thrText(e, unit) {
  if (!e) return "--";
  if (e.kind === "cross") return `${fmt(e.value)} ${unit}${e.lo != null ? ` (${fmt(e.lo)}–${fmt(e.hi)})` : ""}`;
  if (e.kind === "between") return `between ${fmt(e.value)} and ${fmt(e.value2)} ${unit}`;
  return `${e.kind} ${fmt(e.value)} ${unit}`;
}
function drawVt1Into(w) {
  const d = w.data, lcd = THEME === "lcd", rows = d.vt1 || [];
  const S2 = [{ name: "VT1", ink: lcd ? C.fg : C.a1, get: (r, by) => r[by] },
              { name: "VT2", ink: lcd ? C.fg : C.hr, square: true, get: (r, by) => r.vt2 && r.vt2[by] }];
  const latest = (sr, by, unit) => {                               // the newest ride's result
    const got = rows.map((r) => sr.get(r, by)).filter(Boolean), e = got[got.length - 1];
    if (!e) return "--";
    return e.kind === "cross" ? `<b>${fmt(e.value)}</b> ${unit}` : e.kind === "between"
      ? `<b>${fmt(e.value)}–${fmt(e.value2)}</b> ${unit}` : `${e.kind} <b>${fmt(e.value)}</b> ${unit}`;
  };
  $(w.ids.readout).innerHTML = rows.length ? S2.map((sr) =>
    `<span class="tkey"><i class="${sr.square ? "sq" : "dot"}" style="background:${sr.ink}"></i>${sr.name} ${latest(sr, "hr", "bpm")} · ${latest(sr, "power", "W")}</span>`).join("") : "";
  const nCross = rows.filter((r) => r.hr && r.hr.kind === "cross").length;
  $(w.ids.note).textContent = !rows.length
    ? "Each ride with a heart-rate strap and α1 adds a point. VT1 is where α1 crosses 0.75, VT2 where it reaches 0.5 (near FTP): a steady block hard enough shows them."
    : `VT1 (α1 0.75) and VT2 (α1 0.5, close to FTP). ${nCross} of ${rows.length} rides crossed VT1; triangles are rides that stayed below, pointing to where the threshold lies. Hover for details, click to open the ride.`;
  w.marks = [];
  if (!rows.length) { laneChart($(w.ids.chart), w.height, [], 0, 1); return; }
  const lane = (by, step, pad, unit) => {
    const v = rows.flatMap((r) => S2.map((sr) => sr.get(r, by)).filter(Boolean).flatMap((e) => [e.value, e.value2, e.lo, e.hi].filter((x) => x != null)));
    const [y0, y1] = v.length ? niceRange(v, step, pad) : [0, step];
    return { by, unit, label: by === "hr" ? "heart rate, bpm" : "power, W", weight: 1, y0, y1,
             step: (y1 - y0) / step > 4 ? step * 2 : step, fmt: (x) => `${x}` };
  };
  const first = Math.min(...rows.map((r) => dayOf(r.day).getTime()));
  const t1 = dayOf(d.today).getTime(), t0 = Math.min(first, t1 - 28 * 86400e3) - 2 * 86400e3;
  const ch = laneChart($(w.ids.chart), w.height, [lane("hr", 5, 3, "bpm"), lane("power", 25, 10, "W")], t0, t1);
  if (!ch) return;
  const { ctx, X } = ch;
  for (const l of ch.lanes) {
    S2.forEach((sr, si) => {
      for (const r of rows) {
        const e = sr.get(r, l.by);
        if (!e) continue;
        const x = X(dayOf(r.day).getTime() + 43200e3) + (si ? 4 : -4), Y = l.Y;
        ctx.strokeStyle = ctx.fillStyle = sr.ink; ctx.lineWidth = 1.5;
        if (e.kind === "cross") {
          if (e.lo != null) { ctx.beginPath(); ctx.moveTo(x, Y(e.lo)); ctx.lineTo(x, Y(e.hi)); ctx.stroke(); }
          ctx.beginPath();
          sr.square ? ctx.rect(x - 4, Y(e.value) - 4, 8, 8) : ctx.arc(x, Y(e.value), 4.5, 0, 2 * Math.PI);
          ctx.fill();
        } else if (e.kind === "between") {
          ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(x, Y(e.value)); ctx.lineTo(x, Y(e.value2)); ctx.stroke(); ctx.setLineDash([]);
          for (const v of [e.value, e.value2]) { ctx.beginPath(); ctx.moveTo(x - 4, Y(v)); ctx.lineTo(x + 4, Y(v)); ctx.stroke(); }
        } else {
          const y = Y(e.value), k = e.kind === "above" ? -1 : 1;
          ctx.beginPath(); ctx.moveTo(x, y + k * 6); ctx.lineTo(x - 5, y - k * 3); ctx.lineTo(x + 5, y - k * 3); ctx.closePath();
          sr.square ? ctx.fill() : ctx.stroke();
        }
        w.marks.push({ x, y: Y(e.value), id: r.id,
          html: `<b>${sr.name}</b> · ${SHORT_DAY.format(dayOf(r.day))}<br>${thrText(sr.get(r, "hr"), "bpm")}<br>${thrText(sr.get(r, "power"), "W")}` +
                (r.beats_pct != null && r.beats_pct < 95 ? `<br><span class="dim">${fmt(r.beats_pct)}% of beats: α1 reads high</span>` : "") });
      }
    });
  }
}
const VT1_STATS = vt1Trend({ chart: "vt1t-chart", readout: "vt1t-readout", note: "vt1t-note" }, 300);
function drawVt1Trend() { if (PROG.data) VT1_STATS.draw(PROG.data); }

// ---- aerobic efficiency ride by ride (ride_summary._efficiency): a lane of power per heartbeat in
// steady Z2 (with the mean of the last 5 rides as the trend) over a lane of Pw:HR decoupling bars
// (durability; 5 % and 10 % marked). Hover a ride for its numbers, click to open it.
const EFF = { marks: [] };
chartTips($("eff-chart"), () => EFF.marks);
function drawEfficiency() {
  const d = PROG.data;
  if (!d) return;
  const lcd = THEME === "lcd", all = d.efficiency || [];
  const pts = all.filter((r) => r.ef != null), decs = all.filter((r) => r.decoupling != null);
  const last5 = pts.slice(-5), mean = last5.length ? last5.reduce((a, r) => a + r.ef, 0) / last5.length : null;
  const d5 = decs.slice(-5), dmean = d5.length ? d5.reduce((a, r) => a + r.decoupling, 0) / d5.length : null;
  $("eff-readout").innerHTML = (mean != null ? `last 5: <b>${mean.toFixed(2)}</b> W per bpm at ~${fmt(last5.reduce((a, r) => a + r.power, 0) / last5.length)} W` : "") +
    (dmean != null ? ` · decoupling <b>${dmean > 0 ? "+" : ""}${dmean.toFixed(1)}</b>%` : "");
  $("eff-note").textContent = "Top: watts per heartbeat in steady Z2 (56–75 % of FTP, after a 10-min warm-up); rising means your aerobic fitness is, while heat, fatigue and dehydration pull a ride down. " +
    "Bottom: how much heart rate drifted against power from the first half of the ride to the second; under 5 % is durable, over 10 % went past your aerobic base. Hover a ride for its numbers.";
  EFF.marks = [];
  if (!all.length) { laneChart($("eff-chart"), 300, [], 0, 1); return; }
  const efv = pts.map((r) => r.ef), dv = decs.map((r) => r.decoupling);
  const [e0, e1] = efv.length ? niceRange(efv, 0.05, 0.03) : [0.9, 1.1];
  const dmax = Math.max(12, ...dv.map((v) => Math.ceil(v / 2) * 2 + 2)), dmin = Math.min(0, ...dv.map((v) => Math.floor(v / 2) * 2));
  const first = Math.min(...all.map((r) => dayOf(r.day).getTime()));
  const t1 = dayOf(d.today).getTime(), t0 = Math.min(first, t1 - 28 * 86400e3) - 2 * 86400e3;
  const ch = laneChart($("eff-chart"), 300, [
    { label: "power per heartbeat, W/bpm", weight: 1.5, y0: e0, y1: e1, step: e1 - e0 > 0.3 ? 0.1 : 0.05, fmt: (v) => v.toFixed(2) },
    { label: "decoupling, %", weight: 1, y0: dmin, y1: dmax, step: dmax - dmin > 16 ? 5 : 2, fmt: (v) => `${Math.round(v)}` },
  ], t0, t1);
  if (!ch) return;
  const { ctx, X } = ch, [L1, L2] = ch.lanes;
  const tip = (r) => {
    const hr = r.ef && r.power ? r.power / r.ef : null;
    return `<b>${SHORT_DAY.format(dayOf(r.day))}</b>` +
      (r.ef != null ? `<br>${r.ef.toFixed(2)} W per bpm: ${fmt(r.power)} W at ${fmt(hr)} bpm<br>${fmt(r.minutes)} min of steady Z2` : "<br>no steady Z2 to compare") +
      (r.decoupling != null ? `<br>decoupling ${r.decoupling > 0 ? "+" : ""}${r.decoupling.toFixed(1)}%` : "");
  };
  // lane 2: the 5 % and 10 % lines, then a bar per ride
  ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
  for (const [v, c] of [[5, lcd ? C.fg : C.warn], [10, lcd ? C.fg : C.bad]]) {
    ctx.strokeStyle = blend(c, C.panel, 0.3);
    ctx.beginPath(); ctx.moveTo(ch.ml, L2.Y(v)); ctx.lineTo(ch.ml + ch.W, L2.Y(v)); ctx.stroke();
  }
  ctx.setLineDash([]);
  const bw = Math.max(4, Math.min(14, ch.W / ((t1 - t0) / 86400e3) * 0.6));
  for (const r of decs) {
    const x = X(dayOf(r.day).getTime() + 43200e3), v = r.decoupling, y = L2.Y(Math.max(0, v)), y0 = L2.Y(Math.min(0, v));
    ctx.fillStyle = lcd ? C.fg : blend(C.fg, C.panel, v >= 10 ? 0.1 : v >= 5 ? 0.3 : 0.55);
    ctx.fillRect(x - bw / 2, y, bw, Math.max(1, y0 - y));
    EFF.marks.push({ x, y, id: r.id, html: tip(r) });
  }
  // lane 1: the trend, then a dot per ride
  ctx.strokeStyle = lcd ? C.fg : blend(C.good, C.panel, 0.3); ctx.lineWidth = 2; ctx.beginPath();
  pts.forEach((r, i) => {
    const win = pts.slice(Math.max(0, i - 4), i + 1), m = win.reduce((a, x) => a + x.ef, 0) / win.length;
    const x = X(dayOf(r.day).getTime() + 43200e3);
    i ? ctx.lineTo(x, L1.Y(m)) : ctx.moveTo(x, L1.Y(m));
  });
  ctx.stroke();
  for (const r of pts) {
    const x = X(dayOf(r.day).getTime() + 43200e3), y = L1.Y(r.ef);
    ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 2 * Math.PI);
    ctx.fillStyle = lcd ? C.fg : C.good; ctx.fill();
    EFF.marks.push({ x, y, id: r.id, html: tip(r) });
  }
}

// ---- heart rate against power, every ride (checks.hr_model): HR at 150 W read at minute 10 (lower
// = fitter, or fresher, or a cooler room) and how fast heart rate answers a change of power (tau;
// only rides whose power varied: intervals, steps)
const HRF = { marks: [] };
chartTips($("hrfit-chart"), () => HRF.marks);
function drawHrFitness() {
  const d = PROG.data, all = (d && d.hr_fitness) || [];
  $("hrfit").hidden = !all.length;
  if (!all.length) return;
  const lcd = THEME === "lcd", taus = all.filter((r) => r.tau != null);
  const last5 = all.slice(-5), first5 = all.slice(0, 5), avg = (xs, k) => xs.reduce((a, r) => a + r[k], 0) / xs.length;
  $("hrfit-readout").innerHTML = `last 5: <b>${fmt(avg(last5, "hr150"))}</b> bpm` +
    (all.length >= 8 ? ` · first 5: ${fmt(avg(first5, "hr150"))}` : "") + (taus.length ? ` · τ <b>${fmt(avg(taus.slice(-5), "tau"))}</b> s` : "");
  $("hrfit-note").textContent = "Every ride read as a test: heart rate modelled as a lagged answer to power, with drift, and read at 150 W " +
    "in minute 10. Lower over the weeks = fitter; a single high ride usually means tired, ill or a warm room. " +
    "Bottom: how fast heart rate answers a change of power (τ, only rides with intervals or steps); shorter = fitter.";
  HRF.marks = [];
  const first = Math.min(...all.map((r) => dayOf(r.day).getTime()));
  const t1 = dayOf(d.today).getTime(), t0 = Math.min(first, t1 - 28 * 86400e3) - 2 * 86400e3;
  const [h0, h1] = niceRange(all.map((r) => r.hr150), 5, 3);
  const tv = taus.map((r) => r.tau), [u0, u1] = tv.length ? niceRange(tv, 10, 5) : [40, 100];
  const ch = laneChart($("hrfit-chart"), 280, [
    { label: "HR at 150 W, bpm", weight: 1.6, y0: h0, y1: h1, step: h1 - h0 > 30 ? 10 : 5, fmt: (v) => `${Math.round(v)}` },
    { label: "τ, s", weight: 1, y0: u0, y1: u1, step: u1 - u0 > 60 ? 20 : 10, fmt: (v) => `${Math.round(v)}` },
  ], t0, t1);
  if (!ch) return;
  const { ctx, X } = ch, [L1, L2] = ch.lanes;
  const tip = (r) => `<b>${SHORT_DAY.format(dayOf(r.day))}</b>${r.name ? ` · ${esc(r.name)}` : ""}<br>${fmt(r.hr150)} bpm at 150 W` +
    (r.tau != null ? `<br>τ ${fmt(r.tau)} s · ${r.gain.toFixed(2)} bpm per W` : "") +
    (r.drift != null ? `<br>drift ${r.drift > 0 ? "+" : ""}${fmt(r.drift)} bpm per hour` : "") + (r.temp_c != null ? `<br>room ${r.temp_c} °C` : "");
  ctx.strokeStyle = lcd ? C.fg : blend(C.hr, C.panel, 0.35); ctx.lineWidth = 2; ctx.beginPath();
  all.forEach((r, i) => {                                         // the 5-ride trend
    const win = all.slice(Math.max(0, i - 4), i + 1), m = avg(win, "hr150"), x = X(dayOf(r.day).getTime() + 43200e3);
    i ? ctx.lineTo(x, L1.Y(m)) : ctx.moveTo(x, L1.Y(m));
  });
  ctx.stroke();
  for (const r of all) {
    const x = X(dayOf(r.day).getTime() + 43200e3), y = L1.Y(r.hr150);
    ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 2 * Math.PI); ctx.fillStyle = lcd ? C.fg : C.hr; ctx.fill();
    HRF.marks.push({ x, y, id: r.id, html: tip(r) });
  }
  for (const r of taus) {
    const x = X(dayOf(r.day).getTime() + 43200e3), y = L2.Y(r.tau);
    ctx.beginPath(); ctx.arc(x, y, 4, 0, 2 * Math.PI); ctx.fillStyle = lcd ? C.fg : C.power; ctx.fill();
    HRF.marks.push({ x, y, id: r.id, html: tip(r) });
  }
}

// ---- the Fitness checks (training.fitness_checks): heart rate at the same watts (lower = fitter;
// corrected to 20 C once the heat model has learned your bpm per degree), alpha 1 at the middle step
// (higher = fresher, more aerobic) and heart-rate recovery in 60 s (more = fitter / fresher)
const FC = { marks: [] };
chartTips($("fc-chart"), () => FC.marks);
function drawChecks() {
  const d = PROG.data, f = d && d.fitness_checks;
  if (!f) return;
  const cs = f.checks, lcd = THEME === "lcd", heat = f.heat;
  const last = cs[cs.length - 1], prev = cs[cs.length - 2];
  const hrOf = (c) => (c.hr_ref_20c ?? c.hr_ref);
  $("fc-readout").innerHTML = !last ? "" : `latest: <b>${fmt(hrOf(last))}</b> bpm at ${fmt(f.ref_w)} W${heat ? " (20 °C)" : ""}` +
    (prev ? ` · ${Math.abs(hrOf(last) - hrOf(prev)) < 0.5 ? "same as" : `${hrOf(last) < hrOf(prev) ? "−" : "+"}${fmt(Math.abs(hrOf(last) - hrOf(prev)))} bpm since`} the one before` : "");
  const n = cs.length, withT = cs.filter((c) => c.temp_c != null);
  $("fc-note").textContent = !n
    ? "Ride Threshold steps (Workouts page) once a week, rested, with the room temperature set: the same watts every time, so heart rate, α1 and recovery show your fitness and freshness, and the same ride gives VT1 and VT2."
    : `Heart rate at ${fmt(f.ref_w)} W from each check's steps up to 80 % FTP (lower = fitter), α1 at the same watts (higher = fresher), recovery in the first minute after the 100 % step (more = fitter) and the heart rate variability in that minute (higher = fitter; Lamberts 2024). ` +
      (heat ? `Heat model: ${heat.bpm_per_c.toFixed(1)} bpm per °C from ${heat.n} checks (${heat.range_c[0]}–${heat.range_c[1]} °C); the line is corrected to 20 °C.`
            : `Heat model: learning (${withT.length} of 5 checks with a temperature, needs a 3 °C spread).`);
  FC.marks = [];
  if (!n) { laneChart($("fc-chart"), 390, [], 0, 1); return; }
  const hrs = cs.flatMap((c) => [c.hr_ref, c.hr_ref_20c].filter((v) => v != null));
  const a1s = cs.map((c) => c.a1_ref).filter((v) => v != null), hrr = cs.map((c) => c.hrr60).filter((v) => v != null);
  const lns = cs.map((c) => c.rec_ln).filter((v) => v != null);
  const [l0, l1] = lns.length ? niceRange(lns, 0.5, 0.2) : [1, 3];
  const [h0, h1] = niceRange(hrs, 5, 3);
  const [a0, a1] = a1s.length ? niceRange(a1s, 0.25, 0.1) : [0.5, 1.5];
  const [r0, r1] = hrr.length ? niceRange(hrr, 5, 3) : [0, 40];
  const first = dayOf(cs[0].day).getTime(), t1 = dayOf(d.today).getTime(), t0 = Math.min(first, t1 - 28 * 86400e3) - 2 * 86400e3;
  const ch = laneChart($("fc-chart"), 390, [
    { label: `heart rate at ${fmt(f.ref_w)} W, bpm`, weight: 1.4, y0: h0, y1: h1, step: (h1 - h0) / 5 > 4 ? 10 : 5, fmt: (v) => `${v}` },
    { label: `α1 at ${fmt(f.ref_w)} W`, weight: 1, y0: a0, y1: a1, step: 0.25, fmt: (v) => v.toFixed(2) },
    { label: "recovery, bpm in 60 s", weight: 1, y0: r0, y1: r1, step: (r1 - r0) / 5 > 4 ? 10 : 5, fmt: (v) => `${v}` },
    { label: "recovery HRV, ln RMSSD in 60 s", weight: 1, y0: l0, y1: l1, step: l1 - l0 > 1.5 ? 1 : 0.5, fmt: (v) => v.toFixed(1) },
  ], t0, t1);
  if (!ch) return;
  const { ctx, X } = ch, [L1, L2, L3, L4] = ch.lanes, ink = lcd ? C.fg : C.hr;
  const tip = (c) => `<b>${SHORT_DAY.format(dayOf(c.day))}</b>${c.temp_c != null ? ` · ${c.temp_c} °C${c.rh_pct != null ? `, ${c.rh_pct}%` : ""}` : ""}` +
    `<br>${fmt(c.hr_ref)} bpm at ${fmt(f.ref_w)} W${c.hr_ref_20c != null ? ` (${fmt(c.hr_ref_20c)} at 20 °C)` : ""}` +
    `<br>steps ${c.steps.map((s) => `${fmt(s.power)} W ${fmt(s.hr)} bpm`).join(" · ")}` +
    `<br>α1 ${c.a1.map((v) => fmt(v, 2)).join(" / ")}${c.hrr60 != null ? ` · recovery ${fmt(c.hrr60)} bpm` : ""}${c.rec_ln != null ? ` · recovery ln RMSSD ${c.rec_ln.toFixed(2)}` : ""}`;
  const line = (lane, vals, colour) => {
    ctx.strokeStyle = colour; ctx.lineWidth = 2; ctx.beginPath();
    let started = false;
    cs.forEach((c, i) => { const v = vals(c); if (v == null) return;
      const x = X(dayOf(c.day).getTime() + 43200e3); started ? ctx.lineTo(x, lane.Y(v)) : ctx.moveTo(x, lane.Y(v)); started = true; });
    ctx.stroke();
  };
  if (heat) line(L1, (c) => c.hr_ref_20c, lcd ? C.fg : blend(C.hr, C.panel, 0.3));
  for (const c of cs) {
    const x = X(dayOf(c.day).getTime() + 43200e3);
    const dots = [[L1, c.hr_ref, ink], [L2, c.a1_ref, lcd ? C.fg : C.a1], [L3, c.hrr60, lcd ? C.fg : C.good], [L4, c.rec_ln, lcd ? C.fg : C.rr]];
    for (const [lane, v, col] of dots) {
      if (v == null) continue;
      ctx.beginPath(); ctx.arc(x, lane.Y(v), 4.5, 0, 2 * Math.PI);
      if (lane === L1 && heat) { ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.stroke(); }   // raw, beside the corrected line
      else { ctx.fillStyle = col; ctx.fill(); }
      FC.marks.push({ x, y: lane.Y(v), id: c.id, html: tip(c) });
    }
  }
}

// ---- durability (training.durability_profile): your best 1 / 5 / 20 min fresh and after 500-2000 kJ
// of work in the same ride, the last 90 days. A cell counts only when the effort was hard for its
// length; the rest are shown dim as "not tested" (a Z2 hour's best 20 min is no limit)
function drawDurability() {
  const p = PROG.data && PROG.data.durability_profile;
  if (!p) return;
  const name = { 60: "1 min", 300: "5 min", 1200: "20 min" };
  $("dur-head").innerHTML = `<tr><th>Best</th>${p.levels.map((k) => `<th class="n">${k ? `after ${k} kJ` : "fresh"}</th>`).join("")}</tr>`;
  let tested = 0, worst = null;
  $("dur-rows").innerHTML = p.durs.map((d) => {
    const row = p.cells[d] || {};
    return `<tr><td>${name[d]}</td>` + p.levels.map((k) => {
      const c = row[k];
      if (!c) return `<td class="n dim">--</td>`;
      const tip = `${SHORT_DAY.format(dayOf(c.day))}, from minute ${Math.floor(c.at_s / 60)}`;
      if (!c.tested) return `<td class="n dim" title="${tip}: not a hard effort for its length">${fmt(c.w)} W<br><small>not tested</small></td>`;
      if (k !== 0 && k !== "0") { tested++; if (c.pct != null && (worst == null || c.pct < worst.pct)) worst = { ...c, d, k }; }
      return `<td class="n" title="${tip}"><b>${fmt(c.w)}</b> W${c.pct != null ? `<br><small>${fmt(c.pct)} % kept</small>` : ""}</td>`;
    }).join("") + "</tr>";
  }).join("");
  $("dur-readout").innerHTML = worst ? `${name[worst.d]} after ${worst.k} kJ: <b>${fmt(worst.pct)} %</b> of fresh` : "";
  $("dur-note").textContent = (tested ? "" : "No hard effort late in a long ride yet, so only the fresh column is real. ") +
    "How much of your best you keep after work already done: what decides road races, and it separates riders with the same FTP " +
    "(Spragg 2023, Mateo-March 2024). Each column takes efforts that started after that much work in the ride (1000 kJ ≈ 1 h 45 min of your Z2). " +
    "A cell counts once the effort was hard for its length (1 min ≥ 120 %, 5 min ≥ 100 %, 20 min ≥ 88 % FTP). " +
    "Fill it with the Durability test workout, or by putting a session's intervals at the end of a long ride. Last 90 days.";
}

// ---- the goal (training.goal): W/kg now, the watts the goal needs at your weight, the pace still
// needed to the goal date beside the pace between your last two tests; FTP and eFTP in W/kg over time
function drawGoal() {
  const g = PROG.data && PROG.data.goal;
  if (!g) return;
  const day = (iso) => SHORT_DAY.format(dayOf(iso));
  if (g.need_weight) {
    $("goal-num").textContent = "--"; $("goal-sub").textContent = ""; $("goal-ev").innerHTML = ""; $("goal-readout").textContent = "";
    $("goal-note").textContent = "Set your weight on Home (Your numbers) to see your W/kg and the goal.";
    laneChart($("goal-chart"), 220, [], 0, 1); return;
  }
  $("goal-num").textContent = g.wkg != null ? g.wkg.toFixed(2) : "--";
  $("goal-sub").innerHTML = `FTP <b>${fmt(g.ftp)}</b> W at ${fmt(g.kg, 1)} kg · goal <b>${g.goal_wkg.toFixed(1)}</b> W/kg = ${fmt(g.target_w)} W`;
  $("goal-readout").innerHTML = g.need_w != null ? (g.need_w > 0 ? `<b>+${fmt(g.need_w)} W</b> to go` : "<b>reached</b>") : "";
  const ev = [];
  if (g.goal_date && g.days_left != null) ev.push(g.days_left > 0
    ? [`By ${day(g.goal_date)}: ${fmt(g.days_left / 7, 0)} weeks left`, g.need_w_week > 0 ? `+${g.need_w_week.toFixed(1)} W a week` : "on it"]
    : [`Goal date ${day(g.goal_date)} has passed`, ""]);
  if (g.test_pace) ev.push([`Your last two ramp tests (${day(g.test_pace.from)} → ${day(g.test_pace.to)})`, `+${fmt(g.test_pace.w)} W, ${g.test_pace.w_week.toFixed(1)} W a week`]);
  if (g.eftp_wkg != null) ev.push(["eFTP", `${g.eftp_wkg.toFixed(2)} W/kg`]);
  if (g.weigh) ev.push([`Weight, last 7 days (${g.weigh.n} weigh-in${g.weigh.n === 1 ? "" : "s"})`,
    `${g.weigh.avg7.toFixed(1)} kg` + (g.weigh.change != null ? ` · ${g.weigh.change > 0 ? "+" : g.weigh.change < 0 ? "−" : "±"}${Math.abs(g.weigh.change).toFixed(1)} vs the week before` : "")]);
  $("goal-ev").innerHTML = ev.map(([a, b]) => `<li><span>${a}</span><b>${b}</b></li>`).join("");
  $("goal-note").textContent = (g.goal_date ? "" : "Set a goal date on Home to see the pace it needs. ") +
    "Each day in W/kg with that day's FTP and weight. The pace between tests is what happened, not a forecast: the first months' gains come fastest. " +
    "Solid line: your FTP setting; dots: eFTP; dashed: the goal, and the straight way to it.";
  // chart: from the first FTP change (or 8 weeks back) to the goal date
  const t1 = g.goal_date ? dayOf(g.goal_date).getTime() + 7 * 86400e3 : dayOf(PROG.data.today).getTime() + 28 * 86400e3;
  const firstDay = g.ftp_steps.length ? g.ftp_steps[0][0] : PROG.data.today;
  const t0 = Math.min(dayOf(firstDay).getTime(), dayOf(PROG.data.today).getTime() - 56 * 86400e3) - 7 * 86400e3;
  const vals = [g.goal_wkg, ...g.ftp_steps.map((s) => s[1]), ...g.eftp.map((s) => s[1])];
  const y0 = Math.floor((Math.min(...vals) - 0.2) * 2) / 2, y1 = Math.ceil((Math.max(...vals) + 0.2) * 2) / 2;
  const ch = laneChart($("goal-chart"), 240, [{ label: "W/kg", weight: 1, y0, y1, step: 0.5, fmt: (v) => v.toFixed(1) }], t0, t1);
  if (!ch) return;
  const { ctx, X } = ch, L = ch.lanes[0], lcd = THEME === "lcd", now = dayOf(PROG.data.today).getTime();
  const ink = lcd ? C.fg : C.power;
  ctx.setLineDash([6, 5]); ctx.strokeStyle = lcd ? C.fg : C.good; ctx.lineWidth = 1.5;          // the goal
  ctx.beginPath(); ctx.moveTo(X(t0), L.Y(g.goal_wkg)); ctx.lineTo(X(t1), L.Y(g.goal_wkg)); ctx.stroke();
  if (g.goal_date && g.wkg != null && g.days_left > 0) {                                        // the straight way there
    ctx.strokeStyle = lcd ? C.fg : blend(ink, C.panel, 0.4);
    ctx.beginPath(); ctx.moveTo(X(now), L.Y(g.wkg)); ctx.lineTo(X(dayOf(g.goal_date).getTime()), L.Y(g.goal_wkg)); ctx.stroke();
  }
  ctx.setLineDash([]);
  if (g.ftp_steps.length) {                                                                      // your FTP setting, as steps
    ctx.strokeStyle = ink; ctx.lineWidth = 2; ctx.beginPath();
    g.ftp_steps.forEach(([d, v], i) => {
      const x = X(dayOf(d).getTime());
      if (i) ctx.lineTo(x, L.Y(g.ftp_steps[i - 1][1]));
      i ? ctx.lineTo(x, L.Y(v)) : ctx.moveTo(x, L.Y(v));
    });
    ctx.lineTo(X(now), L.Y(g.ftp_steps[g.ftp_steps.length - 1][1])); ctx.stroke();
  }
  ctx.fillStyle = lcd ? C.fg : C.warn;                                                           // eFTP
  for (const [d, v] of g.eftp) { ctx.beginPath(); ctx.arc(X(dayOf(d).getTime() + 43200e3), L.Y(v), 3, 0, 2 * Math.PI); ctx.fill(); }
  // hovering: each day with an eFTP, and each FTP change, in W/kg and watts
  const MK = marksOf($("goal-chart"));
  for (const [d, v, m] of g.eftp) MK.push({ x: X(dayOf(d).getTime() + 43200e3), y: L.Y(v), html: tipHtml(SHORT_DAY.format(dayOf(d)),
    [["eFTP", v.toFixed(2), "W/kg", C.warn], ["", fmt(v * g.kg), "W"], ["from", m === "ramp" ? "ramp test" : m === "hrvt2" ? "HRV threshold" : "best efforts"]]) });
  for (const [d, v] of g.ftp_steps) MK.push({ x: X(dayOf(d).getTime()), y: L.Y(v), html: tipHtml(`FTP from ${SHORT_DAY.format(dayOf(d))}`,
    [["FTP", v.toFixed(2), "W/kg", C.power], ["", fmt(v * g.kg), "W"]]) });
  if (g.goal_date) MK.push({ x: X(dayOf(g.goal_date).getTime()), y: L.Y(g.goal_wkg), html: tipHtml(`Goal, ${SHORT_DAY.format(dayOf(g.goal_date))}`,
    [["", g.goal_wkg.toFixed(1), "W/kg", C.good], ["", fmt(g.target_w), "W"], g.need_w_week > 0 && ["needs", `+${g.need_w_week.toFixed(1)}`, "W/week"]]) });
  if (g.goal_date) {
    ctx.fillStyle = C.dim; ctx.textAlign = "right"; ctx.font = "11px 'Barlow Semi Condensed', 'IBM Plex Sans', sans-serif";
    ctx.fillText(`${g.goal_wkg.toFixed(1)} W/kg by ${day(g.goal_date)}`, X(dayOf(g.goal_date).getTime()), L.Y(g.goal_wkg) - 6);
  }
}
