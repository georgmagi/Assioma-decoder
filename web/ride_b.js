// The ride screen, design B ("technical drawing"): every number with its scale and zones, the trace,
// both feet's pedal stroke, the workout and the ride so far. Reads the snapshot (S.snap) and the
// per-second series the classic screen fills too (G, B in app.js); draws plain SVG.
const RB = { design: "b", span: 300, lastSlow: 0, endArm: null };
const rbNS = "http://www.w3.org/2000/svg";
function rbEl(tag, attrs, parent) {
  const e = document.createElementNS(rbNS, tag);
  for (const k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}
function rbSvg(host) {
  const w = host.clientWidth, h = host.clientHeight;
  host.replaceChildren();
  const s = rbEl("svg", { width: w, height: h, viewBox: `0 0 ${w} ${h}` }, host);
  return { s, w, h };
}
const rbText = (s, x, y, txt, a = {}) => { const t = rbEl("text", { x, y, ...a }, s); t.textContent = txt; return t; };
function rbPath(v, X, Y, from = 0) {
  let d = "", pen = false;
  for (let i = 0; i < v.length; i++) {
    const y = v[i];
    if (y == null) { pen = false; continue; }
    d += `${pen ? "L" : "M"}${X(i + from).toFixed(1)},${Y(y).toFixed(1)}`;
    pen = true;
  }
  return d;
}
const rbHms = (s) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(Math.floor(s) % 60).padStart(2, "0")}`;
const rbMean = (v) => { let a = 0, n = 0; for (const x of v) if (x != null) { a += x; n++; } return n ? a / n : null; };
const rbLast = (v, n) => v.slice(Math.max(0, v.length - n));
const rbF = (v, d = 0) => v == null || Number.isNaN(v) ? "--" : (+v).toFixed(d);

// the design is a preference (bottom bar): B or the classic screen
function rbOn() { return RB.design === "b"; }
// design B brings its own palette for the canvas charts (PALETTES.b) and zone colours; Classic gets
// back the theme you chose (dark or LCD)
function rbTheme() {
  const want = rbOn() ? "b" : (RB.classicTheme || "dark");
  if (THEME !== "b" && !rbOn()) return;
  if (THEME === want) return;
  if (want === "b") RB.classicTheme = THEME;
  setTheme(want, false);
  ZONES.forEach((z, i) => { z[2] = ZONE_COLOURS[want === "b" ? "b" : "classic"][i]; });
}
function rbShowDesign() { for (const b of document.querySelectorAll(".designs button")) b.classList.toggle("on", b.dataset.design === RB.design); }
for (const b of document.querySelectorAll(".designs button")) {
  b.addEventListener("click", () => {
    b.blur(); RB.design = b.dataset.design; savePref("design", RB.design); rbShowDesign(); rbTheme();
    if (S.snap) renderSnapshot(S.snap);
  });
}
for (const b of $("rb-span").querySelectorAll("button")) {
  b.addEventListener("click", () => { b.blur(); RB.span = +b.dataset.span; savePref("span", RB.span); rbSpanButtons(); RB.lastSlow = 0; if (S.snap) rbRender(S.snap); });
}
function rbSpanButtons() { for (const b of $("rb-span").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.span === RB.span); }
function rbSyncPrefs(p) {
  if (RB.synced || !p) return;
  RB.synced = true;
  if (p.design === "b" || p.design === "classic") RB.design = p.design;
  if ([300, 1800, 0].includes(p.span)) RB.span = p.span;
  RB.classicTheme = p.theme === "lcd" ? "lcd" : "dark";
  rbShowDesign(); rbSpanButtons(); rbTheme();
}
for (const [id, name, arg] of [["rb-down", "wo_nudge", -1], ["rb-up", "wo_nudge", 1], ["rb-erg", "wo_erg"], ["rb-match", "wo_match"], ["rb-ceil", "wo_ceiling"], ["rb-skip", "wo_skip"]])
  $(id).addEventListener("click", (e) => { e.currentTarget.blur(); act(name, arg); });
$("rb-end").addEventListener("click", (e) => {                  // ending the workout takes a second click
  const b = e.currentTarget; b.blur();
  if (b.classList.contains("confirm")) { b.classList.remove("confirm"); b.textContent = "END"; act("wo_end"); return; }
  b.classList.add("confirm"); b.textContent = "CLICK AGAIN";
  clearTimeout(RB.endArm); RB.endArm = setTimeout(() => { b.classList.remove("confirm"); b.textContent = "END"; }, 3000);
});

// zones as a share of FTP / max HR, each with its colour
const RB_PZ = [[0, .55, "Z1", "#8b877e"], [.55, .75, "Z2", "#7aaeff"], [.75, .9, "Z3", "#8fd6a6"], [.9, 1.05, "Z4", "#e6c46a"], [1.05, 1.2, "Z5", "#ff8a3d"], [1.2, 99, "Z6", "#ff5240"]];
const RB_HZ = [[0, .6, "Z1", "#8b877e"], [.6, .7, "Z2", "#7aaeff"], [.7, .8, "Z3", "#8fd6a6"], [.8, .9, "Z4", "#e6c46a"], [.9, 99, "Z5", "#ff5240"]];
// HR zones in bpm: your own tops of Z1-Z4 (setting hr_zones) when set, else shares of max HR
function rbHrZones(set) {
  const z = set && set.hr_zones, m = set && set.max_hr;
  if (Array.isArray(z) && z.length === 4) {
    const edges = [0, ...z, 999];
    return RB_HZ.map(([, , n, c], i) => [edges[i], edges[i + 1], n, c]);
  }
  return m ? RB_HZ.map(([a, b, n, c]) => [a * m, b * m, n, c]) : [];
}

// a scale with the zones laid on it: the zone you're in lit and bracketed, a dimension leader for the
// target, now as a thin red needle through the scale
function rbDims(host, lo, hi, now, o) {
  const { s, w } = rbSvg(host);
  if (!w) return;
  const X = (v) => ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * w;
  const zi = now == null ? -1 : o.zones.findIndex(([a, b]) => now >= a && now < b);
  o.zones.forEach(([a, b, name, c], k) => {
    if (b <= lo || a >= hi) return;
    const x0 = X(a) + (a > lo ? 1 : 0), x1 = X(b);
    rbEl("rect", { x: x0, y: 22, width: Math.max(0, x1 - x0), height: k === zi ? 5 : 3, fill: c, opacity: k === zi ? 1 : .32 }, s);
    if (name && x1 - x0 > 22) rbText(s, (x0 + x1) / 2, 40, name, { "text-anchor": "middle", style: `fill:${k === zi ? "#ebe8e1" : "#55524c"}` });
  });
  if (zi >= 0) {
    const [a, b, , c] = o.zones[zi];
    rbEl("path", { d: `M${X(a)},30 v5 M${X(a)},32.5 H${X(b)} M${X(b)},30 v5`, stroke: c, fill: "none", opacity: .8 }, s);
  }
  rbEl("line", { x1: 0, x2: w, y1: 18.5, y2: 18.5, stroke: "#3a3833" }, s);
  // labels on round values (a "nice" step giving 3-6 of them), minor ticks a fifth of that
  const major = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 25, 50, 100].find((st) => (hi - lo) / st <= Math.min(6, w / 58)) || 100, minor = major / 5;
  for (let k = Math.ceil(lo / minor - 1e-9); k * minor <= hi + 1e-9; k++) {
    const v = k * minor, isM = Math.abs(v / major - Math.round(v / major)) < 1e-6, x = X(v) + .5;
    rbEl("line", { x1: x, x2: x, y1: isM ? 11 : 15, y2: 18.5, stroke: isM ? "#8b877e" : "#3a3833" }, s);
    if (isM) rbText(s, X(v), 8, o.fmt ? o.fmt(v) : Math.round(v), { "text-anchor": X(v) < 12 ? "start" : X(v) > w - 12 ? "end" : "middle" });
  }
  if (o.at != null) {
    const x = X(o.at);
    rbEl("path", { d: `M${x},19 V57 H${x + 10}`, stroke: "#ebe8e1", fill: "none", "stroke-dasharray": "2 2" }, s);
    rbText(s, x + 14, 60, o.label, { style: "fill:#ebe8e1" });
  }
  if (now != null) rbEl("line", { x1: X(now), x2: X(now), y1: 11, y2: 30, stroke: "#ff3d1f", "stroke-width": 2, class: "rb-glow-r" }, s);
}
const rbRows = (id, rows) => { $(id).innerHTML = rows.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join(""); };

// one crank circle per foot (the left mirrored, as seen from its side): phase thin, peak bold, the
// arm at the peak's middle; below, the pedal platform with where the force sits (PCO)
function rbCrank(host, ph, pco, c, mirror) {
  const { s, w, h } = rbSvg(host);
  if (!w || !h) return;
  const cx = w / 2, r = Math.max(10, Math.min(w / 2 - 22, (h - 40) / 2 - 14)), cy = 14 + r + 6;
  const P = (deg, rr) => { const a = ((mirror ? -deg : deg) - 90) * Math.PI / 180; return [cx + rr * Math.cos(a), cy + rr * Math.sin(a)]; };
  rbEl("circle", { cx, cy, r, fill: "none", stroke: "#3a3833" }, s);
  for (let d = 0; d < 360; d += 5) { const [x1, y1] = P(d, r), [x2, y2] = P(d, r + (d % 45 ? 3 : 7)); rbEl("line", { x1, y1, x2, y2, stroke: d % 45 ? "#3a3833" : "#8b877e" }, s); }
  for (const d of [0, 90, 180, 270]) { const [x, y] = P(d, r + 15); rbText(s, x, y + 3, `${d}°`, { "text-anchor": "middle" }); }
  const ok = ph.every((v) => v != null);
  if (ok) {
    const arc = (a0, a1, rr, sw, op) => {
      const sweep = ((a1 - a0) + 360) % 360, [x0, y0] = P(a0, rr), [x1, y1] = P(a0 + sweep, rr);
      rbEl("path", { d: `M${x0},${y0} A${rr},${rr} 0 ${sweep > 180 ? 1 : 0} ${mirror ? 0 : 1} ${x1},${y1}`, stroke: c, fill: "none", "stroke-width": sw, opacity: op }, s);
    };
    arc(ph[0], ph[3], r - 9, 2, .45);
    arc(ph[1], ph[2], r - 9, 6, 1);
    const mid = ph[1] + (((ph[2] - ph[1]) + 360) % 360) / 2, [ax, ay] = P(mid, r - 18);
    rbEl("line", { x1: cx, y1: cy, x2: ax, y2: ay, stroke: "#55524c" }, s);
  }
  rbEl("circle", { cx, cy, r: 3, fill: "#0c0c0b", stroke: "#8b877e" }, s);
  const py = h - 12, half = Math.min(w / 2 - 6, 54);
  rbEl("line", { x1: cx - half, x2: cx + half, y1: py, y2: py, stroke: "#3a3833", "stroke-width": 3 }, s);
  rbEl("line", { x1: cx, x2: cx, y1: py - 7, y2: py + 7, stroke: "#8b877e" }, s);
  if (pco != null) { const px = cx + (mirror ? -1 : 1) * Math.max(-half / 3, Math.min(half / 3, pco)) * 3; rbEl("line", { x1: px, x2: px, y1: py - 9, y2: py + 2, stroke: c, "stroke-width": 2 }, s); }
  rbText(s, cx - half, py - 6, mirror ? "out" : "in");
  rbText(s, cx + half, py - 6, mirror ? "in" : "out", { "text-anchor": "end" });
}

// the ride so far from the per-second power (G.pw): NP, IF, TSS, kJ, and heart rate's drift
function rbRideStats(ftp) {
  const p = G.pw, n = G.lastP + 1;
  if (n < 30) return null;
  let sum = 0, cnt = 0, q = 0, qn = 0, win = 0, wn = 0;
  const roll = [];
  for (let i = 0; i < n; i++) {
    const v = p[i];
    if (v == null) continue;
    sum += v; cnt++;
    roll.push(v); win += v; wn++;
    if (roll.length > 30) { win -= roll.shift(); wn--; }
    if (roll.length === 30) { q += (win / 30) ** 4; qn++; }
  }
  const np = qn ? (q / qn) ** 0.25 : null, IF = np && ftp ? np / ftp : null;
  return { avg: cnt ? sum / cnt : null, np, IF, tss: IF ? (cnt * np * IF) / (ftp * 36) : null, kj: sum / 1000 };
}
function rbDecoupling() {                                        // power:HR, first half against second (after 10 min)
  const n = Math.min(G.lastP, G.lastH) + 1;
  if (n < 1800) return null;
  const ef = (a, b) => { let p = 0, h = 0, k = 0; for (let i = a; i < b; i++) if (G.pw[i] != null && G.hr[i]) { p += G.pw[i]; h += G.hr[i]; k++; } return k ? p / h : null; };
  const mid = 600 + Math.floor((n - 600) / 2), e1 = ef(600, mid), e2 = ef(mid, n);
  return e1 && e2 ? (100 * (e1 - e2)) / e1 : null;
}

function rbRender(s) {
  rbSyncPrefs(s.settings);
  const L = s.live || {}, st = s.stats || {}, d = s.dyn || {}, hv = s.hrv || {}, w = s.workout, ride = s.ride || {};
  const ftp = s.settings.ftp || s.config?.ftp, maxhr = s.settings.max_hr, vt1 = s.guard?.ref?.hr;
  const now = s.now || 0;
  // header
  $("rb-date").textContent = `${new Date().toISOString().slice(0, 10)} · indoor`;
  $("rb-wo").innerHTML = w && w.name ? `${esc(w.name)}<span>step ${w.index + 1} of ${w.steps.length} · ${rbF(w.target)} W · ${Math.round(100 * w.t / w.total)} %</span>`
    : w && w.done ? "Workout done<span>free ride</span>" : "Free ride";
  $("rb-el").textContent = ride.clock || "0:00:00";
  $("rb-left").textContent = w && w.total ? `−${rbHms(Math.max(0, w.total - w.t))}` : ride.elapsed ? `elapsed ${ride.elapsed}` : "";
  const rec = $("rb-rec"), paused = ride.state === "paused";
  rec.textContent = paused ? (ride.autopaused ? "AUTO-PAUSED" : "PAUSED") : "REC"; rec.classList.toggle("paused", paused);
  const f = w && w.total ? Math.min(100, 100 * w.t / w.total) : 0;
  $("rb-band").querySelector("b").style.width = `${f}%`;
  $("rb-band").querySelector("i").style.left = `calc(${f}% - 1px)`;
  $("rb-band").querySelector("i").hidden = !(w && w.total);

  // 01 power
  const p3 = L.power_3s ?? L.power_w, p10 = rbMean(rbLast(G.pw, 10)), p30 = rbMean(rbLast(G.pw, 30));
  $("rb-pw").innerHTML = `${rbF(p3)}<small>W</small>`;
  const plo = ftp ? Math.max(0, Math.floor(ftp * 0.35 / 50) * 50) : 0, phi = ftp ? Math.ceil(ftp * 1.05 / 50) * 50 : 400;
  const pTarget = w && w.target != null ? w.target : null;
  rbDims($("rb-pw-dims"), plo, Math.max(phi, (pTarget || 0) + 30, plo + 100), p3, {
    zones: ftp ? RB_PZ.map(([a, b, n, c]) => [a * ftp, b * ftp, n, c]) : [],
    at: pTarget ?? null, label: `target ${rbF(pTarget)} · 10 s ${rbF(p10)} · 30 s ${rbF(p30)}` });
  if (pTarget == null) $("rb-pw-dims").querySelector("svg") && rbText($("rb-pw-dims").querySelector("svg"), 0, 60, `10 s ${rbF(p10)} · 30 s ${rbF(p30)} · ride ${rbF(st.avg_power)}`, { style: "fill:#ebe8e1" });
  // 02 heart rate
  const hr = L.heart_rate_bpm;
  $("rb-hr").innerHTML = `${rbF(hr)}<small>bpm</small>`;
  rbDims($("rb-hr-dims"), 100, maxhr ? Math.max(200, Math.ceil(maxhr / 25) * 25) : 200, hr, {
    zones: rbHrZones(s.settings),
    at: vt1 ?? null, label: vt1 ? `VT1 ${Math.round(vt1)} · ${hr && maxhr ? Math.round(100 * hr / maxhr) : "--"} % max` : "" });
  // 03 α1
  $("rb-a1").textContent = rbF(hv.alpha1, 2);
  rbDims($("rb-a1-dims"), 0.25, 1.75, hv.alpha1 ?? null, { fmt: (v) => v.toFixed(2), zones: [[0, .5, "", "#ff5240"], [.5, .75, "", "#e6c46a"], [.75, 9, "aerobic", "#8fd6a6"]] });
  const a1s = [], ag = B.ag, ab = B.ab;
  for (let i = B.x.length - 1; i >= 0 && a1s.length < 6; i--) { const v = ag[i] ?? ab[i]; if (v != null) a1s.push(v); }
  rbRows("rb-a1-rows", [["30 s", rbF(rbMean(a1s), 2)], ["beats", hv.cov != null ? `${Math.round(hv.cov)} % · ${rbF(hv.art, 1)} % art.` : hv.note || "--"]]);
  // 04 cadence
  const cad = L.cadence_rpm;
  $("rb-cad").innerHTML = `${rbF(cad)}<small>rpm</small>`;
  rbDims($("rb-cad-dims"), 60, 120, cad, { zones: [[0, 85, "", "#8b877e"], [85, 95, "85–95", "#e6c46a"], [95, 999, "", "#8b877e"]] });
  rbRows("rb-cad-rows", [["ride", rbF(st.avg_cadence)], ["position", d.rider_position || "--"]]);
  // 06 pedals
  const br = L.balance_right_pct, bl = br != null ? 100 - br : null, brAvg = st.balance_right;
  $("rb-bal-l").innerHTML = `${rbF(bl)}<small>%</small>`; $("rb-bal-r").innerHTML = `${rbF(br)}<small>%</small>`;
  $("rb-bal-mid").textContent = brAvg != null ? `balance · ride ${rbF(100 - brAvg, 1)} / ${rbF(brAvg, 1)}` : "balance";
  rbDims($("rb-bal-dims"), 40, 60, bl, { fmt: (v) => `${Math.round(v)}/${100 - Math.round(v)}`, zones: [[0, 48, "", "#8b877e"], [48, 52, "even", "#8fd6a6"], [52, 99, "", "#8b877e"]] });
  const deg = (a, b) => a == null || b == null ? "--" : `${Math.round(a)}–${Math.round(b)}°`, sgn = (v) => v == null ? "--" : `${v >= 0 ? "+" : ""}${Math.round(v)} mm`;
  for (const [side, id, c, mirror] of [["left", "l", "#7aaeff", true], ["right", "r", "#e6c46a", false]]) {
    const ph = [d[`pp_${side}_start_deg`], d[`pp_${side}_peak_start_deg`], d[`pp_${side}_peak_end_deg`], d[`pp_${side}_end_deg`]];
    rbRows(`rb-ped-${id}`, [[side, ""], ["phase", deg(ph[0], ph[3])], ["peak", deg(ph[1], ph[2])], ["torque eff.", `${rbF(d[`te_${side}_pct`])} %`],
      ["smoothness", `${rbF(d[`ps_${side}_pct`])} %`], ["PCO", sgn(d[`pco_${side}_mm`])]]);
    const head = $(`rb-ped-${id}`).firstElementChild; head.style.cssText = `color:${c};text-transform:uppercase;letter-spacing:.08em`;
    const ch = $(`rb-crank-${id}`), ft = ch.parentElement;          // the circle only with room for it
    ch.classList.remove("off"); ft.classList.remove("flat");
    if (ch.clientHeight < 110) { ch.classList.add("off"); ft.classList.add("flat"); }
    else rbCrank(ch, ph, d[`pco_${side}_mm`], c, mirror);
  }
  // 07 workout controls
  $("rb-ctl").hidden = !(w && w.name);
  if (w && w.name) {
    $("rb-int").textContent = `${Math.round(w.intensity * 100)} %`;
    $("rb-erg").classList.toggle("on", !!w.erg); $("rb-match").classList.toggle("on", w.pm != null);
    $("rb-ceil").classList.toggle("on", !!w.ceiling);
    $("rb-ceil").textContent = w.ceiling && w.cap < 1 ? `VT1 CAP −${Math.round((1 - w.cap) * 100)} %` : "VT1 CAP";
  }
  $("rb-w-tag").textContent = w && w.total ? `${rbHms(w.t)} / ${rbHms(w.total)}` : "no workout";

  // the slow parts, once a second: the trace, the workout profile, the ride so far
  const t = performance.now();
  if (t - RB.lastSlow < 900) return;
  RB.lastSlow = t;
  rbTrace(s, now, ftp, pTarget);
  rbProfile(w);
  const rs = rbRideStats(ftp), dec = rbDecoupling(), ef = st.avg_power && st.avg_hr ? st.avg_power / st.avg_hr : null;
  $("rb-ride").innerHTML = [["avg", rbF(rs?.avg ?? st.avg_power), "W"], ["NP", rbF(rs?.np ?? st.np), "W"], ["IF", rbF(rs?.IF, 2), ""], ["TSS", rbF(rs?.tss), ""],
    ["work", rbF(rs?.kj), "kJ"], ["avg HR", rbF(st.avg_hr), "bpm"], ["EF", rbF(ef, 2), ""], ["decoupl.", rbF(dec, 1), "%"]]
    .map(([k, v, u]) => `<div><div class="k">${k}</div><div class="v">${v}<small>${u}</small></div></div>`).join("");
}

// 05 the trace: power (1 s thin, 10 s bold) and the target, heart rate on its own scale, α1 below
function rbTrace(s, now, ftp, target) {
  const host = $("rb-trace"), { s: svg, w, h } = rbSvg(host);
  if (!w || !h) return;
  const end = Math.max(0, Math.floor(now) - 2), span = RB.span || Math.max(end, 60), start = RB.span ? end - span : 0;   // now at the right edge
  const sub = Math.max(1, Math.floor(span / 900));                // at most ~900 points across
  const pick = (arr) => { const out = []; for (let i = start; i <= end; i += sub) out.push(i >= 0 ? arr[i] ?? null : null); return out; };
  const pw = pick(G.pw), pa = pick(G.pa), hr = pick(RB.span === 300 ? G.hr : G.hz), tg = pick(G.tg);
  const Lm = 36, Rm = 40, ha = Math.min(64, Math.max(30, h * 0.22)), hp = h - ha - 26;
  if (hp < 30) return;
  const X = (i) => Lm + ((i * sub) / span) * (w - Lm - Rm);
  const pv = pa.filter((v) => v != null), pmax = Math.max(ftp ? ftp * 0.9 : 250, ...(pv.length ? pv : [0])), pmin = Math.min(ftp ? ftp * 0.4 : 100, ...(pv.length ? pv : [0]));
  const plo = Math.max(0, Math.floor(pmin / 50) * 50), phi = Math.ceil((pmax + 20) / 50) * 50;
  const Y = (v) => 4 + (1 - (v - plo) / (phi - plo)) * hp;
  const hv = hr.filter((v) => v != null);
  const hlo = hv.length ? Math.floor(Math.min(...hv) / 5) * 5 - 5 : 100, hhi = hv.length ? Math.max(hlo + 30, Math.ceil(Math.max(...hv) / 5) * 5 + 5) : 180;
  const YH = (v) => 4 + (1 - (v - hlo) / (hhi - hlo)) * hp;
  const YA = (v) => hp + 18 + (1 - (Math.min(1.75, Math.max(0.25, v)) - 0.25) / 1.5) * ha;
  const gstep = phi - plo > 200 ? 100 : 50;
  for (let g = plo + gstep; g < phi; g += gstep) { rbEl("line", { x1: Lm, x2: w - Rm, y1: Y(g) + .5, y2: Y(g) + .5, stroke: "#1c1b19" }, svg); rbText(svg, Lm - 8, Y(g) + 3, g, { "text-anchor": "end" }); }
  const hstep = hhi - hlo > 40 ? 20 : 10;
  for (let g = Math.ceil((hlo + 1) / hstep) * hstep; g < hhi; g += hstep) rbText(svg, w - Rm + 8, YH(g) + 3, g, { style: "fill:#a0473c" });
  // the clock: every minute in 5 min, every 5 in 30, every 30 over the ride
  const tick = span <= 300 ? 60 : span <= 1800 ? 300 : 1800;
  for (let k = end - Math.floor((end - Math.max(0, start)) / tick) * tick; RB.span && k <= end; k += tick) { if (k === end) continue;
    const x = Lm + ((k - start) / span) * (w - Lm - Rm);
    rbEl("line", { x1: x, x2: x, y1: 0, y2: h - 14, stroke: "#1c1b19" }, svg);
    rbText(svg, x, h - 2, `−${Math.round((end - k) / 60)}′`, { "text-anchor": "middle" });
  }
  if (!RB.span) for (let k = 1800; k < end; k += 1800) {               // the whole ride: the clock every 30 min
    const x = Lm + (k / span) * (w - Lm - Rm);
    rbEl("line", { x1: x, x2: x, y1: 0, y2: h - 14, stroke: "#1c1b19" }, svg);
    rbText(svg, x, h - 2, `${Math.floor(k / 3600)}:${String(Math.floor(k / 60) % 60).padStart(2, "0")}`, { "text-anchor": "middle" });
  }
  rbText(svg, w - Rm, h - 2, "now", { "text-anchor": "end" });
  if (tg.some((v) => v != null)) {
    rbEl("path", { d: rbPath(tg, X, Y), stroke: "#ebe8e1", fill: "none", "stroke-dasharray": "2 3", opacity: .55 }, svg);
    if (target != null) rbText(svg, Lm + 6, Y(target) - 6, `target ${Math.round(target)} W`, { style: "fill:#ebe8e1" });
  }
  if (RB.span === 300) rbEl("path", { d: rbPath(pw, X, Y), stroke: "#7aaeff", fill: "none", "stroke-width": .8, opacity: .55 }, svg);
  rbEl("path", { d: rbPath(pa, X, Y), stroke: "#7aaeff", fill: "none", "stroke-width": 1.8, class: "rb-glow", style: "color:rgba(122,174,255,.55)" }, svg);
  rbEl("path", { d: rbPath(hr, X, YH), stroke: "#ff5240", fill: "none", "stroke-width": 1.6, class: "rb-glow", style: "color:rgba(255,82,64,.5)" }, svg);
  // α1: its own strip, the 0.75 line
  rbEl("line", { x1: Lm, x2: w - Rm, y1: hp + 14, y2: hp + 14, stroke: "#262522" }, svg);
  rbEl("rect", { x: Lm, width: w - Lm - Rm, y: YA(0.75), height: YA(0.25) - YA(0.75), fill: "#ff5240", opacity: .06 }, svg);
  rbEl("line", { x1: Lm, x2: w - Rm, y1: YA(0.75), y2: YA(0.75), stroke: "#ff5240", "stroke-dasharray": "2 3", opacity: .7 }, svg);
  for (const g of [0.75, 1.25]) rbText(svg, Lm - 8, YA(g) + 3, g.toFixed(2), { "text-anchor": "end" });
  let d = "", pen = false;
  const XA = (t) => Lm + ((t - start) / span) * (w - Lm - Rm);
  for (let i = lowerBound(B.x, Math.max(0, start)); i < B.x.length && B.x[i] <= end + 1; i++) {
    const v = B.ag[i] !== undefined ? B.ag[i] : B.ab[i];
    if (v === undefined) continue;
    if (v === null) { pen = false; continue; }
    d += `${pen ? "L" : "M"}${XA(B.x[i]).toFixed(1)},${YA(v).toFixed(1)}`; pen = true;
  }
  rbEl("path", { d, stroke: "#c7a4ff", fill: "none", "stroke-width": 1.4 }, svg);
}

// 07 the workout: its steps, now, and the time left in the step drawn as a dimension
function rbProfile(w) {
  const { s, w: W, h } = rbSvg($("rb-prof"));
  if (!W || !h) return;
  if (!w || !w.steps || !w.total) { rbText(s, 0, h / 2, "No workout: a free ride. Pick one on the Workouts page next time.", { style: "fill:#8b877e" }); return; }
  const tot = w.total, X = (t) => (t / tot) * W, top = Math.max(1.0, ...w.steps.map((x) => Math.max(x[1] ?? .3, x[2] ?? .3))) * 1.08;
  const Y = (f) => h - 16 - (f / top) * (h - 46);
  let a = 0;
  for (const [dur, lo, hi] of w.steps) {
    const l = lo ?? .3, r = hi ?? lo ?? .3, c = lo == null ? "#55524c" : (RB_PZ.find(([z0, z1]) => (l + r) / 2 < z1) || RB_PZ[1])[3];
    rbEl("path", { d: `M${X(a)},${h - 16} L${X(a)},${Y(l)} L${X(a + dur)},${Y(r)} L${X(a + dur)},${h - 16} Z`, fill: c, opacity: .08 }, s);
    rbEl("path", { d: `M${X(a)},${h - 16} L${X(a)},${Y(l)} L${X(a + dur)},${Y(r)} L${X(a + dur)},${h - 16}`, fill: "none", stroke: c, "stroke-width": 1.2 }, s);
    a += dur;
  }
  rbEl("rect", { x: 0, y: 0, width: X(w.t), height: h - 16, fill: "#7aaeff", opacity: .1 }, s);
  rbEl("line", { x1: X(w.t), x2: X(w.t), y1: 0, y2: h - 10, stroke: "#ff3d1f", "stroke-width": 1.5, class: "rb-glow-r" }, s);
  if (w.left != null && w.left > 0) {
    const x0 = X(w.t), x1 = X(Math.min(tot, w.t + w.left));
    rbEl("path", { d: `M${x0},18 H${x1} M${x1},13 v10`, stroke: "#ebe8e1", fill: "none" }, s);
    const nx = w.next ? ` · then ${w.next.lo == null ? "free" : `${Math.round(w.next.lo * w.ftp * w.intensity)}${w.next.hi !== w.next.lo ? `–${Math.round(w.next.hi * w.ftp * w.intensity)}` : ""} W`} ${Math.round(w.next.dur / 60)}′` : "";
    const tx = Math.min(Math.max((x0 + x1) / 2, 150), W - 150);
    rbText(s, tx, 12, `${rbHms(w.left)} left in step${nx}`, { "text-anchor": "middle", style: "fill:#ebe8e1" });
  }
  const every = tot > 2.5 * 3600 ? 1800 : tot > 3600 ? 900 : 300;
  for (let m = 0; m <= tot; m += every) rbText(s, X(m), h - 2, `${Math.floor(m / 3600)}:${String(Math.floor(m / 60) % 60).padStart(2, "0")}`, { "text-anchor": m === 0 ? "start" : m >= tot ? "end" : "middle" });
}
window.addEventListener("resize", () => { RB.lastSlow = 0; if (S.snap?.screen === "ride" && rbOn()) rbRender(S.snap); });
