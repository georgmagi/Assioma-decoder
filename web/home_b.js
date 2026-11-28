// Home, design B: a drawing sheet of the day. 01 the verdict with its reasons on scales, 02 the nights,
// 03 the plan ahead, 04 eight weeks of load, 05 the last 7 days by zone, 06 the last ride, 07 FTP against
// the goal, 08 aerobic efficiency. Data: /api/plan (readiness + days), /api/progress, /api/rides,
// /api/morning, fetched on arriving and when the rides / day / FTP change (data_key). Connections,
// the morning check and your numbers keep their panels (screens.js), moved into the Setup sheet.
const HB = { key: null, plan: null, prog: null, rides: null, morning: null, loading: false, drawn: "", retryAt: 0 };
const hbKey = (s) => JSON.stringify([s.data_key, s.morning_version, s.plan_version,
  s.settings?.weight_kg, s.settings?.goal_wkg, s.settings?.goal_date]);
const hbDayIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hbDay = (iso) => new Date(iso + "T12:00:00");
const HB_DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], HB_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const hbDD = (iso) => { const d = hbDay(iso); return `${HB_DOW[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}`; };
const hbHM = (sec) => { const minutes = Math.round(sec / 60); return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`; };
const HB_ZC = ["#8b877e", "#7aaeff", "#8fd6a6", "#e6c46a", "#ff8a3d", "#ff5240"];
const hbLocalDay = (utc) => hbDayIso(new Date(utc));

async function hbLoad(s) {
  if (HB.loading || Date.now() < HB.retryAt) return;
  const key = hbKey(s);
  HB.loading = true;
  try {
    const [plan, prog, rides, morning] = await Promise.all(["/api/plan", "/api/progress", "/api/rides", "/api/morning"]
      .map((u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`Home: ${r.status}`); return r.json(); })));
    Object.assign(HB, { plan, prog, rides, morning, key, retryAt: 0 });
  } catch {
    HB.retryAt = Date.now() + 3000;
    return;
  } finally { HB.loading = false; }
  HB.drawn = "";
  // A newer snapshot can arrive while these requests are in flight. Never mark that key loaded.
  if (S.snap && hbKey(S.snap) !== key) { hbLoad(S.snap); return; }
  hbDraw(S.snap);
}
function hbRender(s) {
  if (HB.key !== hbKey(s) || S.prevScreen !== "home") hbLoad(s);
  hbFoot(s);
  hbSetupState(s);
  if (HB.prog && HB.drawn !== `${innerWidth}x${innerHeight}`) hbDraw(s);
}
function hbSec(id, html) { const e = $(id); if (e) e.innerHTML = html; }

function hbDraw(s) {
  if (!HB.prog || !s) return;
  HB.drawn = `${innerWidth}x${innerHeight}`;
  const today = HB.prog.today, set = s.settings || {};
  $("hb-date").textContent = `${hbDD(today)} ${today.slice(0, 4)}`;
  hbToday(s, today); hbNights(); hbPlan(today); hbLoadChart(); hbWeek(today); hbLast(); hbGoal(set, today); hbEff();
}

// 01 today: one word, the line under it, and the reasons drawn on their scales
function hbToday(s, today) {
  const r = HB.plan?.readiness || { level: "go", reasons: [] };
  const lev = { go: ["GO", "var(--rb-ok)", "train as planned"], easy: ["EASY", "var(--rb-cad)", "Z2 or rest today"], rest: ["REST", "var(--rb-hr)", "rest from intensity"] }[r.level] || ["--", "var(--rb-dim)", ""];
  $("hb-word").textContent = lev[0]; $("hb-word").style.color = lev[1];
  $("hb-tday").textContent = hbDD(today);
  const d = (HB.plan?.days || []).find((x) => x.day === today);
  const planned = !d ? "no plan for today" : d.entry?.rest ? "planned: rest day" : d.name ? `planned: ${esc(d.name)} · ${hbHM((d.minutes || 0) * 60)}` : "";
  const why = r.reasons.filter((x) => x.level !== "go").slice(0, 2).map((x) => `<small class="${x.level}">${esc(x.text)}</small>`).join("");
  $("hb-why").innerHTML = `${lev[2]}<small>${planned}</small>${why}`;
  const ns = HB.morning?.nights || [], n = ns.length && ns[ns.length - 1].date === today ? ns[ns.length - 1] : null;
  const base = n?.base ?? (ns.length ? ns[ns.length - 1].base : null);
  const tsb = HB.prog.pmc.tsb.at(-1);
  const sleepH = n && n.sleep_start && n.sleep_end ? (new Date(n.sleep_end) - new Date(n.sleep_start)) / 3600e3 : null;
  const hmH = (h) => `${Math.floor(h)}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}`;
  const B = base ?? 55;
  const scales = [
    ["sleeping HR", n ? `${Math.round(n.low30)}<small>bpm</small>` : "--", (h) => rbDims(h, B - 10, B + 15, n?.low30 ?? null,
      { zones: [[0, B + 3, "", "#8fd6a6"], [B + 3, B + 5, "", "#e6c46a"], [B + 5, 999, "high", "#ff5240"]], at: base, label: base != null ? `your normal ${Math.round(base)}` : "" })],
    ["form", tsb == null ? "--" : `${tsb > 0 ? "+" : ""}${Math.round(tsb)}`, (h) => rbDims(h, -40, 30, tsb ?? null,
      { zones: [[-999, -30, "", "#ff5240"], [-30, -10, "productive", "#8fd6a6"], [-10, 5, "neutral", "#8b877e"], [5, 25, "fresh", "#7aaeff"], [25, 999, "", "#e6c46a"]] })],
    ["sleep", sleepH ? `${hmH(sleepH)}<small>h</small>` : "--", (h) => rbDims(h, 4, 11, sleepH,
      { fmt: (v) => `${Math.round(v)} h`, zones: [[0, 7, "short", "#ff5240"], [7, 8, "", "#e6c46a"], [8, 99, "enough", "#8fd6a6"]] })],
    ["resting HR", n?.rhr ? `${n.rhr}<small>bpm</small>` : "--", (h) => rbDims(h, B - 10, B + 15, n?.rhr ?? null,
      { zones: [[0, B + 3, "", "#8fd6a6"], [B + 3, B + 5, "", "#e6c46a"], [B + 5, 999, "", "#ff5240"]] })],
  ];
  $("hb-scales").innerHTML = scales.map(([k, v], i) => `<div class="hb-sc"><div class="k"><span>${k}</span><b>${v}</b></div><div class="rb-dims hb-d" id="hb-sc${i}"></div></div>`).join("");
  scales.forEach(([, , f], i) => f($(`hb-sc${i}`)));
}

// 02 nights: sleeping heart rate against your normal (shaded), hours asleep as bars under it
function hbNights() {
  const ns = (HB.morning?.nights || []).slice(-28), host = $("hb-nights");
  const { s, w, h } = rbSvg(host);
  if (!w || !h) return;
  if (!ns.length) { rbText(s, 0, 20, "No nights from the watch yet: wear it to bed and sync.", { style: "fill:#8b877e" }); $("hb-n-aside").textContent = ""; return; }
  const L = 34, Rr = 42, hb = Math.max(30, h * 0.26), hp = h - hb - 34, bw = (w - L - Rr) / ns.length, X = (i) => L + (i + .5) * bw;
  const vals = ns.flatMap((n) => [n.low30, n.base].filter((v) => v != null));
  const lo = Math.floor((Math.min(...vals) - 3) / 2) * 2, hi = Math.ceil((Math.max(...vals) + 3) / 2) * 2, Y = (v) => 6 + (1 - (v - lo) / (hi - lo)) * hp;
  const step = hi - lo > 16 ? 5 : 2;
  for (let g = Math.ceil(lo / step) * step; g <= hi; g += step) { rbEl("line", { x1: L, x2: w - Rr, y1: Y(g), y2: Y(g), stroke: "#1c1b19" }, s); rbText(s, L - 6, Y(g) + 3, g, { "text-anchor": "end" }); }
  const nb = ns.map((n, i) => [i, n.base]).filter(([, b]) => b != null);
  if (nb.length > 1) {
    rbEl("path", { d: nb.map(([i, b], k) => `${k ? "L" : "M"}${X(i)},${Y(b + 3)}`).join("") + [...nb].reverse().map(([i, b]) => `L${X(i)},${Y(b - 2)}`).join("") + "Z", fill: "#8fd6a6", opacity: .07 }, s);
    rbEl("path", { d: nb.map(([i, b], k) => `${k ? "L" : "M"}${X(i)},${Y(b)}`).join(""), stroke: "#8fd6a6", fill: "none", "stroke-dasharray": "2 3", opacity: .6 }, s);
    rbText(s, w - Rr + 6, Y(nb.at(-1)[1]) + 3, "norm", { style: "fill:#8fd6a6" });
  }
  let d = "";
  ns.forEach((n, i) => { if (n.low30 != null) d += `${d ? "L" : "M"}${X(i)},${Y(n.low30)}`; });
  rbEl("path", { d, stroke: "#ff5240", fill: "none", "stroke-width": 1.4, class: "rb-glow", style: "color:rgba(255,82,64,.45)" }, s);
  ns.forEach((n, i) => {
    if (n.low30 == null) return;
    const high = n.up != null && n.up >= 5, last = i === ns.length - 1;
    rbEl("rect", { x: X(i) - 2, y: Y(n.low30) - 2, width: 4, height: 4, fill: last || high ? "#ff3d1f" : "#0c0c0b", stroke: "#ff5240" }, s);
  });
  const yb = h - 16, HY = (v) => yb - (Math.min(10, v) / 10) * hb;
  rbEl("line", { x1: L, x2: w - Rr, y1: HY(8), y2: HY(8), stroke: "#ebe8e1", "stroke-dasharray": "2 3", opacity: .35 }, s);
  rbText(s, w - Rr + 6, HY(8) + 3, "8 h"); rbText(s, L - 6, yb + 3, "0 h", { "text-anchor": "end" }); rbText(s, L - 6, HY(8) + 3, "sleep", { "text-anchor": "end", style: "fill:#55524c" });
  ns.forEach((n, i) => {
    if (!n.sleep_start || !n.sleep_end) return;
    const hrs = (new Date(n.sleep_end) - new Date(n.sleep_start)) / 3600e3;
    rbEl("rect", { x: X(i) - bw * .32, width: bw * .64, y: HY(hrs), height: yb - HY(hrs), fill: hrs < 7 ? "#ff5240" : "#8b877e", opacity: i === ns.length - 1 ? .9 : .45 }, s);
  });
  ns.forEach((n, i) => { const dt = hbDay(n.date); if (dt.getDay() === 1) rbText(s, X(i), h - 2, `${dt.getDate()}.${dt.getMonth() + 1}`, { "text-anchor": "middle" }); });
  const marks = marksOf(host);
  ns.forEach((n, i) => { if (n.low30 == null) return; const hours = n.sleep_start && n.sleep_end ? (new Date(n.sleep_end) - new Date(n.sleep_start)) / 3600e3 : null;
    marks.push({ x: X(i), y: Y(n.low30), html: tipHtml(hbDD(n.date), [["Sleeping HR", n.low30.toFixed(1), "bpm", "#ff5240"], ["Normal", n.base?.toFixed(1), "bpm", "#8fd6a6"], hours != null && ["Sleep", hbHM(hours * 3600), "h"]]) }); });
  const l7 = ns.slice(-7).map((n) => n.low30).filter((v) => v != null), base = nb.length ? nb.at(-1)[1] : null;
  $("hb-n-aside").innerHTML = `7-night avg <b>${l7.length ? (l7.reduce((a, c) => a + c, 0) / l7.length).toFixed(1) : "--"}</b> bpm${base != null ? ` · normal <b>${Math.round(base)}</b>` : ""}`;
}

// 03 the plan: today and the next 6 days, coloured by what kind of day each is
function hbKind(d) {
  if (!d || !d.entry || d.entry.rest || !d.minutes) return null;
  const n = (d.name || "").toLowerCase();
  if (/ramp|test|ftp/.test(n)) return "var(--rb-sig)";
  const top = Math.max(0, ...(d.steps || []).map((st) => Math.max(st[1] ?? 0, st[2] ?? 0)));
  return top >= 1.05 ? HB_ZC[4] : top >= 0.88 ? HB_ZC[3] : top >= 0.76 ? HB_ZC[2] : HB_ZC[1];
}
function hbPlan(today) {
  const days = HB.plan?.days || [], i0 = days.findIndex((d) => d.day >= today), next = i0 < 0 ? [] : days.slice(i0, i0 + 7);
  if (!next.length) { hbSec("hb-plan", `<p class="hb-empty">No plan ahead. Make one on the Plan page.</p>`); $("hb-p-aside").textContent = ""; return; }
  hbSec("hb-plan", next.map((d, k) => {
    const c = hbKind(d), rest = !c, done = d.status === "done", name = rest ? (d.entry?.rest ? "Rest" : "—") : esc(d.name || "Ride");
    return `<div class="hb-row${rest ? " rest" : ""}${k === 0 ? " now" : ""}"><span class="d">${d.day === today ? "today" : hbDD(d.day)}</span>` +
      `<span class="w">${c ? `<i style="background:${c}"></i>` : ""}${name}${done ? ' <em>done</em>' : d.warn ? ' <em class="warn">check</em>' : ""}</span>` +
      `<span class="t">${rest || !d.minutes ? "" : hbHM(d.minutes * 60)}</span></div>`;
  }).join(""));
  const mins = next.reduce((a, d) => a + (hbKind(d) ? d.minutes || 0 : 0), 0), rides = next.filter(hbKind).length;
  $("hb-p-aside").innerHTML = `<b>${hbHM(mins * 60)}</b> h · ${rides} rides`;
}

// 04 load: fitness and fatigue, each day's TSS as ticks, form as bars in its zones; weeks marked
function hbLoadChart() {
  const P = HB.prog.pmc, n = Math.min(56, P.days.length), off = P.days.length - n;
  const days = P.days.slice(off), ctl = P.ctl.slice(off), atl = P.atl.slice(off), tsb = P.tsb.slice(off), tss = P.tss.slice(off);
  const { s, w, h } = rbSvg($("hb-load"));
  if (!w || !h || !n) return;
  const L = 34, Rr = 60, top = 18, hf = h * 0.30, hp = h - hf - top - 22, bw = (w - L - Rr) / n, X = (i) => L + (i + .5) * bw;
  const hi = Math.ceil(Math.max(20, ...atl, ...ctl) / 20) * 20 + 10, Y = (v) => top + (1 - v / hi) * hp;
  for (let g = 20; g < hi; g += 20) { rbEl("line", { x1: L, x2: w - Rr, y1: Y(g), y2: Y(g), stroke: "#1c1b19" }, s); rbText(s, L - 6, Y(g) + 3, g, { "text-anchor": "end" }); }
  days.forEach((d, i) => {
    const dt = hbDay(d);
    if (dt.getDay() !== 1) return;
    const x = X(i) - bw / 2;
    rbEl("line", { x1: x, x2: x, y1: 0, y2: h - 12, stroke: "#262522" }, s);
    const wk = (HB.prog.weeks || []).find((x) => x.start === d);
    if (wk && (w - Rr - x) > 70) rbText(s, x + 5, 9, `${hbHM(wk.time_s)} h · ${Math.round(wk.tss)}`);
    rbText(s, x + 5, h - 2, `${dt.getDate()}.${dt.getMonth() + 1}`);
  });
  const tmax = Math.max(1, ...tss);
  tss.forEach((v, i) => { if (v > 0) rbEl("rect", { x: X(i) - 1, width: 2, y: top + hp - (v / tmax) * hp * .5, height: (v / tmax) * hp * .5, fill: "#ebe8e1", opacity: .16 }, s); });
  const line = (v) => v.map((y, i) => `${i ? "L" : "M"}${X(i)},${Y(y)}`).join("");
  rbEl("path", { d: line(atl), stroke: "#ff5240", fill: "none", "stroke-width": 1.3, opacity: .85 }, s);
  rbEl("path", { d: line(ctl), stroke: "#7aaeff", fill: "none", "stroke-width": 2, class: "rb-glow", style: "color:rgba(122,174,255,.55)" }, s);
  const yc = Y(ctl.at(-1)), ya = Y(atl.at(-1)), sep = Math.abs(yc - ya) < 12 ? (yc < ya ? -6 : 6) : 0;
  rbText(s, w - Rr + 6, yc + 3 + sep, `${Math.round(ctl.at(-1))} fitness`, { style: "fill:#7aaeff" });
  rbText(s, w - Rr + 6, ya + 3 - sep, `${Math.round(atl.at(-1))} fatigue`, { style: "fill:#ff5240" });
  const fy0 = top + hp + 14, FH = hf - 8, flo = -40, fhi = 30, FY = (v) => fy0 + (1 - (Math.min(fhi, Math.max(flo, v)) - flo) / (fhi - flo)) * FH;
  for (const [a, b, c] of [[-30, -10, "#8fd6a6"], [5, 25, "#7aaeff"]]) rbEl("rect", { x: L, width: w - L - Rr, y: FY(b), height: FY(a) - FY(b), fill: c, opacity: .05 }, s);
  rbEl("line", { x1: L, x2: w - Rr, y1: FY(0), y2: FY(0), stroke: "#3a3833" }, s);
  for (const g of [-30, 0, 20]) rbText(s, L - 6, FY(g) + 3, g > 0 ? `+${g}` : g, { "text-anchor": "end" });
  tsb.forEach((v, i) => { const c = v < -30 ? "#ff5240" : v < -10 ? "#8fd6a6" : v < 5 ? "#8b877e" : "#7aaeff"; rbEl("rect", { x: X(i) - bw * .3, width: bw * .6, y: Math.min(FY(v), FY(0)), height: Math.max(.5, Math.abs(FY(v) - FY(0))), fill: c, opacity: i === n - 1 ? 1 : .6 }, s); });
  rbText(s, w - Rr + 6, FY(tsb.at(-1)) + 3, `${tsb.at(-1) > 0 ? "+" : ""}${Math.round(tsb.at(-1))} form`, { style: "fill:#ebe8e1" });
  rbEl("line", { x1: X(n - 1), x2: X(n - 1), y1: top, y2: h - 12, stroke: "#ff3d1f", "stroke-width": 1.5, class: "rb-glow-r" }, s);
  const marks = marksOf($("hb-load"));
  days.forEach((day, i) => marks.push({ x: X(i), y: Y(ctl[i]), html: tipHtml(hbDD(day), [["Fitness", ctl[i].toFixed(1), "", "#7aaeff"], ["Fatigue", atl[i].toFixed(1), "", "#ff5240"], ["Form", tsb[i].toFixed(1)], ["Load", Math.round(tss[i]), "TSS"]]) }));
  const wk = (HB.prog.weeks || []).at(-1);
  $("hb-l-aside").innerHTML = wk ? `this week <b>${hbHM(wk.time_s)}</b> h · <b>${Math.round(wk.tss)}</b> TSS · <b>${Math.round(wk.work_kj)}</b> kJ` : "";
}

// 05 the last 7 days: a row per day, its riding time split by power zone, then time and TSS
function hbWeek(today) {
  const rides = HB.rides || [], t = hbDay(today), D = [];
  for (let k = 6; k >= 0; k--) {
    const iso = hbDayIso(new Date(t.getTime() - k * 86400e3)), rs = rides.filter((r) => hbLocalDay(r.start_utc) === iso);
    const z = [1, 2, 3, 4, 5, 6].map((i) => rs.reduce((a, r) => a + ((r.zones || {})[`Z${i}`] || 0), 0));
    D.push({ iso, z, time: rs.reduce((a, r) => a + (r.ride_s || 0), 0), tss: Math.round(rs.reduce((a, r) => a + (r.tss || 0), 0)) });
  }
  const { s, w, h } = rbSvg($("hb-week"));
  if (!w || !h) return;
  const L = 52, Rr = 74, rh = (h - 18) / 7, tmax = Math.max(3600, ...D.map((d) => d.time)), X = (v) => L + (v / tmax) * (w - L - Rr);
  for (let v = 3600; v <= tmax; v += 3600) { rbEl("line", { x1: X(v), x2: X(v), y1: 0, y2: h - 14, stroke: "#1c1b19" }, s); rbText(s, X(v), h - 2, `${v / 3600} h`, { "text-anchor": "middle" }); }
  D.forEach((d, i) => {
    const y = i * rh + rh * .25, bh = rh * .5, isT = i === 6, dt = hbDay(d.iso);
    rbText(s, 0, y + bh / 2 + 3, isT ? "today" : `${HB_DOW[dt.getDay()]} ${dt.getDate()}`, { style: isT ? "fill:#ebe8e1" : null });
    let x = L;
    d.z.forEach((v, k) => { if (!v) return; const wd = X(v) - L; rbEl("rect", { x, y, width: Math.max(.5, wd - .5), height: bh, fill: HB_ZC[k], opacity: .85 }, s); x += wd; });
    if (!d.time) rbEl("line", { x1: L, x2: L + 14, y1: y + bh / 2, y2: y + bh / 2, stroke: "#3a3833" }, s);
    rbText(s, w, y + bh / 2 + 3, d.time ? `${hbHM(d.time)} · ${d.tss}` : "rest", { "text-anchor": "end", style: d.time ? "fill:#ebe8e1" : null });
  });
  const all = D.reduce((a, d) => a + d.z.reduce((x, y) => x + y, 0), 0), easy = D.reduce((a, d) => a + d.z[0] + d.z[1], 0);
  $("hb-w-aside").innerHTML = all ? `Z1–2 <b>${Math.round(100 * easy / all)} %</b>` : "";
}

// 06 the last ride: its numbers and its zone split; the whole section opens it
function hbLast() {
  const r = (HB.rides || [])[0], sec = $("hb-last-sec");
  if (!r) { hbSec("hb-last", `<p class="hb-empty">No rides yet. Your first one shows up here.</p>`); $("hb-r-when").textContent = ""; sec.onclick = null; return; }
  $("hb-r-when").textContent = `${hbDD(hbLocalDay(r.start_utc))} · ${r.name || "ride"}`;
  sec.onclick = () => act("open", r.id);
  const f = (v, d = 0) => v == null ? "--" : (+v).toFixed(d);
  hbSec("hb-last", `<div class="hb-kv">` + [["time", hbHM(r.ride_s || 0), "h"], ["avg", f(r.avg_power), "W"], ["NP", f(r.np), "W"], ["TSS", f(r.tss), ""],
    ["HR", f(r.avg_hr), "bpm"], ["α1", f(r.avg_a1, 2), ""], ["decoupl.", r.decoupling_pct == null ? "--" : `${r.decoupling_pct > 0 ? "+" : ""}${r.decoupling_pct.toFixed(1)}`, "%"], ["EF", f(r.ef_z2, 2), ""]]
    .map(([k, v, u]) => `<div><div class="k">${k}</div><div class="v">${v}<small>${u}</small></div></div>`).join("") + `</div><div class="hb-zbar" id="hb-lz"></div><span class="hb-open">open ride →</span>`);
  const z = [1, 2, 3, 4, 5, 6].map((i) => (r.zones || {})[`Z${i}`] || 0), tot = z.reduce((a, c) => a + c, 0);
  const { s, w } = rbSvg($("hb-lz"));
  if (!tot || !w) return;
  let x = 0;
  z.forEach((v, i) => { const wd = (v / tot) * w; if (wd <= 0) return; rbEl("rect", { x, y: 0, width: Math.max(.5, wd - 1), height: 5, fill: HB_ZC[i] }, s); if (wd > 40) rbText(s, x, 18, `Z${i + 1} ${Math.round(100 * v / tot)} %`); x += wd; });
}

// 07 FTP against the goal: your FTP's steps, eFTP from the tests, the goal and the straight way to it
function hbGoal(set, today) {
  const g = HB.prog.goal || {}, all = (set.ftp_history || []).slice().sort(), ftp = set.ftp;
  const start = all.filter((x) => x[0] < "2000"), hist = all.filter((x) => x[0] >= "2000");   // "0001-01-01": the FTP before the first change
  const { s, w, h } = rbSvg($("hb-goal"));
  if (!w || !h) return;
  if (!ftp) { rbText(s, 0, 20, "Set your FTP under Setup to see it against your goal.", { style: "fill:#8b877e" }); $("hb-g-aside").textContent = ""; return; }
  const tToday = hbDay(today).getTime(), first = hist.length ? hbDay(hist[0][0]).getTime() : tToday - 56 * 86400e3;
  const t0 = Math.min(first, tToday - 28 * 86400e3) - 7 * 86400e3, t1 = g.goal_date ? hbDay(g.goal_date).getTime() : tToday + 84 * 86400e3;
  const L = 34, Rr = 76, X = (t) => L + ((t - t0) / (t1 - t0)) * (w - L - Rr);
  const cur = HB.prog.eftp?.current, tests = (HB.prog.eftp?.series || []).filter((x) => x.method === "ramp");
  const vals = [ftp, ...all.map((x) => x[1]), g.target_w, cur?.ftp].filter((v) => v != null);
  const lo = Math.floor((Math.min(...vals) - 15) / 20) * 20, hi = Math.ceil((Math.max(...vals) + 15) / 20) * 20, Y = (v) => 8 + (1 - (v - lo) / (hi - lo)) * (h - 26);
  for (let v = lo + 20; v < hi; v += 20) { rbEl("line", { x1: L, x2: w - Rr, y1: Y(v), y2: Y(v), stroke: "#1c1b19" }, s); rbText(s, L - 6, Y(v) + 3, v, { "text-anchor": "end" }); }
  const m0 = new Date(t0); m0.setDate(1); m0.setMonth(m0.getMonth() + 1);
  const stepM = (t1 - t0) > 200 * 86400e3 ? 2 : 1;
  for (let m = new Date(m0); m.getTime() < t1; m.setMonth(m.getMonth() + stepM)) { const x = X(m.getTime()); rbEl("line", { x1: x, x2: x, y1: 6, y2: h - 14, stroke: "#1c1b19" }, s); rbText(s, x, h - 2, HB_MON[m.getMonth()], { "text-anchor": "middle" }); }
  if (g.target_w) {
    rbEl("line", { x1: L, x2: w - Rr, y1: Y(g.target_w), y2: Y(g.target_w), stroke: "#ebe8e1", "stroke-dasharray": "2 3", opacity: .6 }, s);
    rbText(s, w - Rr + 6, Y(g.target_w) + 3, `${g.target_w} W`, { style: "fill:#ebe8e1" });
    rbText(s, w - Rr + 6, Y(g.target_w) + 15, `${(g.goal_wkg || 0).toFixed(1)} W/kg`);
    if (g.goal_date) rbEl("path", { d: `M${X(tToday)},${Y(ftp)} L${X(t1)},${Y(g.target_w)}`, stroke: "#7aaeff", "stroke-dasharray": "3 4", opacity: .5 }, s);
  }
  const pts = [...(start.length ? [[t0, start.at(-1)[1]]] : []), ...hist.map(([d, v]) => [hbDay(d).getTime(), v])];
  if (!pts.length) pts.push([t0, ftp]);
  let d = `M${X(Math.max(t0, pts[0][0]))},${Y(pts[0][1])}`;
  pts.forEach(([t, v], i) => { if (i) d += `H${X(t)}V${Y(v)}`; });
  d += `H${X(tToday)}`;
  rbEl("path", { d, stroke: "#7aaeff", fill: "none", "stroke-width": 2, class: "rb-glow", style: "color:rgba(122,174,255,.55)" }, s);
  rbText(s, X(tToday) - 6, Y(ftp) + 14, `FTP ${ftp}`, { "text-anchor": "end", style: "fill:#7aaeff" });
  const seen = new Set();
  for (const x of tests) {
    const k = x.ride || `${Math.round(x.ftp)}`, d0 = x.ride ? x.ride.slice(5, 15) : x.day;   // one mark per test, on the test's day
    if (seen.has(k) || hbDay(d0).getTime() < t0) continue; seen.add(k);
    rbEl("rect", { x: X(hbDay(d0).getTime()) - 3, y: Y(x.ftp) - 3, width: 6, height: 6, fill: "#0c0c0b", stroke: "#c7a4ff" }, s);
  }
  if (cur) { const x = X(hbDay(cur.day || today).getTime()), right = x + 130 < w - Rr;
    rbText(s, right ? x + 8 : x - 8, Y(cur.ftp) - 7, `eFTP ${Math.round(cur.ftp)} · ${cur.method}`, { style: "fill:#c7a4ff", "text-anchor": right ? "start" : "end" }); }
  pts.forEach(([t, v], i) => { if (i && t > t0 && X(tToday) - X(t) > 36) rbText(s, X(t) + 4, Y(v) - 5, v, { style: "fill:#7aaeff" }); });
  rbEl("line", { x1: X(tToday), x2: X(tToday), y1: 6, y2: h - 14, stroke: "#ff3d1f", "stroke-width": 1.5, class: "rb-glow-r" }, s);
  const marks = marksOf($("hb-goal"));
  hist.forEach(([day, value]) => marks.push({ x: X(hbDay(day).getTime()), y: Y(value), html: tipHtml(hbDD(day), [["FTP", value, "W", "#7aaeff"]]) }));
  marks.push({ x: X(tToday), y: Y(ftp), html: tipHtml(hbDD(today), [["FTP", ftp, "W", "#7aaeff"], cur && ["eFTP · " + cur.method, Math.round(cur.ftp), "W", "#c7a4ff"]]) });
  $("hb-g-aside").innerHTML = [g.wkg != null && `<b>${g.wkg.toFixed(2)}</b> W/kg`, g.need_w != null && (g.need_w > 0 ? `<b>+${g.need_w} W</b> to go` : "<b>reached</b>"),
    g.days_left > 0 && `<b>${Math.round(g.days_left / 7)}</b> weeks`].filter(Boolean).join(" · ");
}

// 08 aerobic efficiency: watts per heartbeat on the Z2 part of each ride, a 5-ride mean, decoupling under it
function hbEff() {
  const E = (HB.prog.efficiency || []).filter((e) => e.ef).slice(-30), { s, w, h } = rbSvg($("hb-eff"));
  if (!w || !h) return;
  if (E.length < 2) { rbText(s, 0, 20, "Builds up from your Z2 rides (20 min or more).", { style: "fill:#8b877e" }); $("hb-e-aside").textContent = ""; return; }
  const L = 34, Rr = 10, hp = h * 0.62, n = E.length, X = (i) => L + (i + .5) * ((w - L - Rr) / n);
  const lo = Math.floor(Math.min(...E.map((e) => e.ef)) * 10) / 10, hi = Math.ceil(Math.max(...E.map((e) => e.ef)) * 10) / 10 + .05;
  const Y = (v) => 6 + (1 - (v - lo) / (hi - lo)) * (hp - 6);
  for (let v = lo; v <= hi + 1e-9; v += .1) { rbEl("line", { x1: L, x2: w - Rr, y1: Y(v), y2: Y(v), stroke: "#1c1b19" }, s); rbText(s, L - 6, Y(v) + 3, v.toFixed(1), { "text-anchor": "end" }); }
  const run = E.map((_, i) => { const b = E.slice(Math.max(0, i - 4), i + 1); return b.reduce((a, c) => a + c.ef, 0) / b.length; });
  rbEl("path", { d: run.map((v, i) => `${i ? "L" : "M"}${X(i)},${Y(v)}`).join(""), stroke: "#8fd6a6", fill: "none", "stroke-width": 1.8, class: "rb-glow", style: "color:rgba(143,214,166,.5)" }, s);
  E.forEach((e, i) => rbEl("rect", { x: X(i) - 2, y: Y(e.ef) - 2, width: 4, height: 4, fill: i === n - 1 ? "#ff3d1f" : "#8fd6a6", opacity: i === n - 1 ? 1 : .6 }, s));
  const yb = h - 14, DH = h - hp - 22, DY = (v) => yb - (Math.min(10, Math.max(0, v)) / 10) * DH;
  rbEl("line", { x1: L, x2: w - Rr, y1: DY(5), y2: DY(5), stroke: "#e6c46a", "stroke-dasharray": "2 3", opacity: .6 }, s);
  rbText(s, L - 6, DY(5) + 3, "5 %", { "text-anchor": "end", style: "fill:#e6c46a" });
  E.forEach((e, i) => { if (e.decoupling != null) rbEl("rect", { x: X(i) - 1.5, width: 3, y: DY(e.decoupling), height: Math.max(.5, yb - DY(e.decoupling)), fill: e.decoupling > 5 ? "#e6c46a" : "#8b877e", opacity: .7 }, s); });
  rbText(s, L, h - 2, hbDD(E[0].day)); rbText(s, w - Rr, h - 2, hbDD(E.at(-1).day), { "text-anchor": "end" });
  const marks = marksOf($("hb-eff"));
  E.forEach((e, i) => marks.push({ x: X(i), y: Y(e.ef), id: e.id, html: tipHtml(hbDD(e.day), [["Efficiency", e.ef.toFixed(2), "W/beat", "#8fd6a6"], ["5-ride mean", run[i].toFixed(2), "W/beat"], e.decoupling != null && ["Decoupling", e.decoupling.toFixed(1), "%"]]) }));
  $("hb-e-aside").innerHTML = `<b>${E[0].ef.toFixed(2)}</b> → <b>${E.at(-1).ef.toFixed(2)}</b> · ${n} rides`;
}

// the foot: every sensor's state, the room, sync; Setup opens the sheet with the controls
function hbFoot(s) {
  const st = (key) => (s.devices ? (s.devices[key] || {}).state : null) || "off";
  const dot = (x) => x === "connected" ? "#8fd6a6" : x === "failed" ? "#ff5240" : x === "off" ? "#55524c" : "#e6c46a";
  const word = (x, key) => x === "connected" ? ((s.devices[key].status || "").split(": ")[1] || "connected") : x === "failed" ? "not found" : x === "off" ? (key === "pedals" || s.settings[key] ? "asleep" : "not used") : "looking…";
  const items = [["Pedals", "pedals"], ["Strap", "hr"], ["Trainer", "trainer"]].map(([l, k]) => { const x = st(k); return `<span><i style="background:${dot(x)}"></i><b>${l}</b> ${esc(word(x, k))}</span>`; });
  const rm = roomText(s.room);
  if (rm) items.push(`<span><i style="background:${rm.st === "ok" ? "#8fd6a6" : rm.st === "bad" ? "#ff5240" : "#e6c46a"}"></i><b>Room</b> ${esc(rm.text)}</span>`);
  const sy = s.sync || {};
  items.push(`<span><b>Sync</b> ${sy.on ? esc(sy.msg || "on") : "off"}</span>`);
  const set = s.settings;
  const key = items.join("") + JSON.stringify([set.ftp, set.max_hr, set.weight_kg]);
  if (HB.footKey === key) return;
  HB.footKey = key;
  $("hb-foot").innerHTML = items.join("") + `<span class="hb-fr"><u data-setup="1">setup · morning check · your numbers</u> &nbsp; FTP <b>${set.ftp ?? "--"}</b> · max HR <b>${set.max_hr ?? "--"}</b> · <b>${set.weight_kg != null ? (+set.weight_kg).toFixed(1) : "--"}</b> kg</span>`;
  $("hb-foot").querySelector("[data-setup]").onclick = () => hbSetup(true);
}

// Setup: the classic Connections, Morning check and Your numbers panels, moved into a B sheet
function hbPanels(toB) {
  const home = $("scr-home"), dest = $("hb-setup-in");
  const panels = [".panel.conn", ".panel.mc", ".panel.set-panel"].map((q) => document.querySelector(q)).filter(Boolean);
  if (toB) { for (const p of panels) if (p.parentElement !== dest) dest.appendChild(p); }
  else { const row = home.querySelector(".home-row.three"); for (const p of panels) if (p.parentElement !== row) row.appendChild(p); }
}
function hbSetup(open) {
  $("hb-setup").hidden = !open;
  if (!open) return;
  HOME.connKey = null;
  if (S.snap) renderHome(S.snap);
  requestAnimationFrame(() => {
    if (HOME.morning) drawMorning(HOME.morning);
    if (ROOM.pts) drawRoom();
  });   // these canvases had no size while hidden
}
function hbSetupState(s) { if (s.morning) hbSetup(true); }
$("hb-setup-x").addEventListener("click", () => hbSetup(false));
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("hb-setup").hidden) { e.stopPropagation(); hbSetup(false); } }, true);
window.addEventListener("resize", () => { HB.drawn = ""; });
