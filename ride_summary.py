"""
Ride summary: everything the app's summary screen shows, computed from a ride's per-second CSV
(the recorder writes it live), so a ride that just ended and one from months ago look the same.
Other apps' rides (FIT files dropped into the rides folder, e.g. from OpenCycling) are read too.

    summarize(load(path), ftp)  -> dict (JSON-ready): headline stats, best powers, time in zones,
                                   pedalling per leg, the whole-ride series and a Poincaré plot
    ride_list(folder)           -> [short summary per ride], newest first, cached in the rides
                                   folder's hidden .cache folder

Only recorded seconds are in the CSV (pauses are left out), so ride time = the number of rows.
"""
from __future__ import annotations

import csv
import glob
import json
import math
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Optional

import breathing
import checks
import ecg_beats
import eftp
import hrv
import vt1
import wbal

SUFFIX = "_per_second.csv"
ZONES = [(0.55, "Z1"), (0.75, "Z2"), (0.90, "Z3"), (1.05, "Z4"), (1.20, "Z5"), (float("inf"), "Z6")]  # Coggan
# heart-rate zones, share of your max heart rate: Z1 up to 60 %, Z2 60-70 %, Z3 70-80 %, Z4 80-90 %,
# Z5 above 90 %
HR_ZONES = [(0.60, "Z1"), (0.70, "Z2"), (0.80, "Z3"), (0.90, "Z4"), (float("inf"), "Z5")]


def hr_zone_tops(max_hr=None, hr_zones=None) -> Optional[list]:
    """The tops of Z1-Z4 in bpm (Z5 is above the last): your own zones (setting hr_zones, e.g.
    anchored to your VT1) when set, else the shares of your max heart rate; None without either."""
    if valid_hr_zones(hr_zones):
        return [float(v) for v in hr_zones]
    if max_hr:
        return [top * max_hr for top, _ in HR_ZONES[:-1]]
    return None


def valid_hr_zones(z) -> bool:
    """Four rising bpm tops (Z1-Z4), each within 80-230."""
    return (isinstance(z, (list, tuple)) and len(z) == 4
            and all(isinstance(v, (int, float)) and not isinstance(v, bool) and 80 <= v <= 230 for v in z)
            and all(a < b for a, b in zip(z, z[1:])))
TEXT = {"time", "rider_position", "rr_ms"}
SUMMARY_VERSION = 16                    # bump when the cached short summary changes


def load(path: str) -> list[dict]:
    """The per-second CSV as typed rows: numbers as float (None when empty), time as UTC datetime,
    rr_ms as a list of floats."""
    rows = []
    with open(path, newline="") as fh:
        for r in csv.DictReader(fh):
            row: dict = {}
            for k, v in r.items():
                if k == "time":
                    row[k] = datetime.fromisoformat(v.replace("Z", ""))
                elif k == "rr_ms":
                    row[k] = [float(x) for x in v.split()] if v else []
                elif k in TEXT:
                    row[k] = v or None
                else:
                    row[k] = float(v) if v not in ("", None) else None
            rows.append(row)
    return rows


def _mean(vals) -> Optional[float]:
    vals = [v for v in vals if v is not None]
    return sum(vals) / len(vals) if vals else None


def _pct(vals, q: float) -> Optional[float]:
    vals = sorted(v for v in vals if v is not None)
    if not vals:
        return None
    return vals[min(len(vals) - 1, max(0, round(q * (len(vals) - 1))))]


def _circ_mean(degs) -> Optional[float]:
    """Mean of angles in degrees (0-360), the right way round 0/360."""
    degs = [d for d in degs if d is not None]
    if not degs:
        return None
    s = sum(math.sin(math.radians(d)) for d in degs)
    c = sum(math.cos(math.radians(d)) for d in degs)
    return math.degrees(math.atan2(s, c)) % 360


def _rolling(vals: list, n: int) -> list:
    """Trailing n-second means of vals (None counts as 0 W), one per second from the n-th."""
    out, acc = [], 0.0
    for i, v in enumerate(vals):
        acc += v or 0
        if i >= n:
            acc -= vals[i - n] or 0
        if i >= n - 1:
            out.append(acc / n)
    return out


def _decoupling(power: list, hr: list, warmup: int = 600, min_s: int = 600) -> dict:
    """Pw:HR as in the recorder: EF = NP / avg HR over the first vs the second half after a 10 min
    warm-up (30 s rolling power), on the seconds with heart rate."""
    p30 = _rolling(power, 30)
    pairs = [(p30[i - 29] ** 4, hr[i]) for i in range(29, len(power)) if hr[i]]
    idx = [i for i in range(29, len(power)) if hr[i]]
    pairs = [(p, h) for (p, h), i in zip(pairs, idx) if i >= warmup]
    if len(pairs) < min_s:
        return {"decoupling_pct": None, "ef": None}
    half = len(pairs) // 2

    def ef(part):
        return (sum(p for p, _ in part) / len(part)) ** 0.25 / (sum(h for _, h in part) / len(part))
    e1, e2 = ef(pairs[:half]), ef(pairs[half:])
    return {"decoupling_pct": 100 * (e1 - e2) / e1, "ef": ef(pairs)}


def _best(power: list, secs: int) -> Optional[float]:
    if len(power) < secs:
        return None
    r = _rolling(power, secs)
    return max(r) if r else None


def _poincare(rr: list) -> dict:
    """Successive clean intervals (RR_n, RR_n+1) and the ellipse: SD1 (beat-to-beat) and SD2."""
    pairs = [(a, b) for a, b in zip(rr, rr[1:])]
    if len(pairs) < 10:
        return {"points": [], "sd1": None, "sd2": None}
    d = [(b - a) / math.sqrt(2) for a, b in pairs]
    s = [(b + a) / math.sqrt(2) for a, b in pairs]

    def sd(x):
        m = sum(x) / len(x)
        return math.sqrt(sum((v - m) ** 2 for v in x) / (len(x) - 1))
    step = max(1, len(pairs) // 4000)          # plenty for a scatter, light on the page
    # to 0.1 ms, not whole ms: the strap counts in 1/1024 s (0.977 ms), and rounding those to whole ms
    # left some values empty (Python rounds an exact .5 to even), drawn as empty crosses in the plot
    return {"points": [[round(a, 1), round(b, 1)] for a, b in pairs[::step]], "sd1": sd(d), "sd2": sd(s),
            "mean": sum(rr) / len(rr)}


def _workout_steps(rows: list, meta: dict) -> Optional[list]:
    """A workout's steps as ridden: each step's target (from the workout, the FTP and intensity it was
    ridden at) beside the pedals' average over the step, leaving out its first 20 s while the
    trainer settles. Shows how true the trainer's ERG was, without anything chasing it."""
    wo = (meta or {}).get("workout") or {}
    steps, log = wo.get("steps") or [], wo.get("log") or []
    if not steps or not log or not wo.get("ftp"):
        return None
    out = []
    for k, entry in enumerate(log):
        sec, idx = entry[0], entry[1]
        intensity = entry[2] if len(entry) > 2 else 1.0
        end = log[k + 1][0] if k + 1 < len(log) else min(len(rows), sec + steps[idx][0])
        st = steps[idx]
        p = [r.get("power_w") for r in rows[sec + 20: end] if r.get("power_w") is not None]
        if st[1] is None or end - sec < 40 or not p:
            continue
        target = (st[1] + st[2]) / 2 * wo["ftp"] * intensity
        out.append({"index": idx, "label": st[3] if len(st) > 3 else "", "seconds": end - sec,
                    "target": target, "actual": sum(p) / len(p)})
    return out or None


WORK_FRAC = 0.60                        # a workout step at or above this (both ends) is part of the main set


def main_span(meta: Optional[dict], n: int) -> Optional[tuple[int, int]]:
    """The ride's main set as (from_s, to_s): from the start of the workout's first work step to the end of
    its last one, so the warm-up and the cool-down don't drag the averages down. A step is work when its
    target stays at or above WORK_FRAC of FTP the whole step, or it has no target (all-out). None for free
    rides, workouts without such steps, or a main set that is the whole ride or under 5 minutes."""
    wo = (meta or {}).get("workout") or {}
    steps, log = wo.get("steps") or [], sorted(wo.get("log") or [], key=lambda e: e[0])
    if not steps or not log:
        return None

    def work(idx):
        if not 0 <= idx < len(steps):
            return False
        lo, hi = steps[idx][1], steps[idx][2]
        return lo is None or min(lo, hi if hi is not None else lo) >= WORK_FRAC

    first = next((k for k, e in enumerate(log) if work(e[1])), None)
    if first is None:
        return None
    last = max(k for k, e in enumerate(log) if work(e[1]))
    a = max(0, int(log[first][0]))
    b = log[last + 1][0] if last + 1 < len(log) else log[last][0] + steps[log[last][1]][0]
    b = min(n, int(b))
    if b - a < 300 or (a <= 0 and b >= n):
        return None
    return a, b


def summarize(rows: list[dict], ftp: Optional[float] = None, max_hr: Optional[float] = None,
              meta: Optional[dict] = None, w_prime: Optional[float] = None, ecg_path: Optional[str] = None,
              hr_zones: Optional[list] = None) -> dict:
    if not rows:
        raise ValueError("no recorded seconds")
    t0 = rows[0]["time"]
    n = len(rows)
    g = lambda k: [r.get(k) for r in rows]
    power, hr, cad = g("power_w"), g("heart_rate_bpm"), g("cadence_rpm")
    pedalling = [i for i, p in enumerate(power) if p]
    at = lambda k: [rows[i].get(k) for i in pedalling]

    p30 = _rolling(power, 30)
    np_ = (sum(x ** 4 for x in p30) / len(p30)) ** 0.25 if p30 else None
    avg_p = _mean(power)
    if_ = np_ / ftp if np_ and ftp else None
    tss = n * np_ * if_ / (ftp * 3600) * 100 if if_ else None   # load: always the whole ride

    # the beats, judged for artifacts the same way as live (alpha 1 itself is already in the CSV)
    tracker = hrv.HrvTracker()
    for r in rows:
        if r.get("rr_ms"):
            tracker.add(r["time"] + timedelta(seconds=1), r["rr_ms"])
    tracker._judge(final=True)
    beats = tracker.beats
    clean = [b.rr for b in beats if not b.artifact]
    a1 = [r.get("dfa_a1") for r in rows]
    a1_known = [v for v in a1 if v is not None]

    zone_s = {name: 0 for _, name in ZONES}
    if ftp:
        for p in power:
            if p is not None:
                zone_s[next(name for top, name in ZONES if p <= top * ftp)] += 1
    hr_zone_s = {name: 0 for _, name in HR_ZONES}
    tops = hr_zone_tops(max_hr, hr_zones)       # your settings, not this ride's max
    if tops:
        names = [name for _, name in HR_ZONES]
        for h in hr:
            if h:
                hr_zone_s[next((names[i] for i, top in enumerate(tops) if h <= top), "Z5")] += 1
    a1_bands = {"above_0.75": sum(v > 0.75 for v in a1_known), "0.5_to_0.75": sum(0.5 <= v <= 0.75 for v in a1_known),
                "below_0.5": sum(v < 0.5 for v in a1_known)}

    legs = {}
    for side in ("left", "right"):
        pco = at(f"pco_{side}_mm")
        legs[side] = {
            "power_w": _mean(at(f"power_{side}_w")),
            "te_pct": _mean(at(f"te_{side}_pct")), "ps_pct": _mean(at(f"ps_{side}_pct")),
            "pco_mm": _mean(pco), "pco_p10": _pct(pco, 0.1), "pco_p90": _pct(pco, 0.9),
            "pp_start": _circ_mean(at(f"pp_{side}_start_deg")), "pp_end": _circ_mean(at(f"pp_{side}_end_deg")),
            "peak_start": _circ_mean(at(f"pp_{side}_peak_start_deg")),
            "peak_end": _circ_mean(at(f"pp_{side}_peak_end_deg")),
        }
    positions = [p for p in at("rider_position") if p]
    standing = sum(p in ("standing", "to_standing") for p in positions)

    ts = [round((r["time"] - t0).total_seconds()) for r in rows]
    beat_t = [round((b.time - t0).total_seconds(), 2) for b in beats]
    odd = None
    if ecg_path:                       # the strap's ECG: were the set-aside beats real early beats? (ecg_beats.py)
        try:
            ecg = ecg_beats.load(ecg_path, t0)
            odd = ecg and ecg_beats.check(beats, [(b.time - t0).total_seconds() for b in beats], ecg)
        except (OSError, ValueError, IndexError):
            odd = None
    whole = {"avg_power": avg_p, "np": np_, "avg_hr": _mean(hr), "avg_cadence": _mean(at("cadence_rpm")),
             "balance_right": _mean(at("balance_right_pct")), "avg_a1": _mean(a1_known)}
    span = main_span(meta, n)
    if span:                        # the averages from the main set only (warm-up and cool-down left out)
        a, b = span
        mp = power[a:b]
        mp30 = _rolling(mp, 30)
        main_ped = [i for i in pedalling if a <= i < b]
        mat = lambda k: [rows[i].get(k) for i in main_ped]
        avgs = {"avg_power": _mean(mp), "np": (sum(x ** 4 for x in mp30) / len(mp30)) ** 0.25 if mp30 else None,
                "avg_hr": _mean(hr[a:b]), "avg_cadence": _mean(mat("cadence_rpm")),
                "balance_right": _mean(mat("balance_right_pct")),
                "avg_a1": _mean([v for v in a1[a:b] if v is not None])}
    else:
        avgs = whole
    return {
        "start_utc": t0.replace(tzinfo=timezone.utc).isoformat(),
        "stats": {
            "ride_s": n, "elapsed_s": ts[-1] + 1,
            "avg_power": avgs["avg_power"], "np": avgs["np"], "max_power": max((p for p in power if p is not None), default=None),
            "if": if_, "tss": tss, "work_kj": sum(p or 0 for p in power) / 1000, "ftp": ftp, "zone_max_hr": max_hr, "hr_zone_tops": tops,
            "avg_hr": avgs["avg_hr"], "max_hr": max((h for h in hr if h), default=None),
            "avg_cadence": avgs["avg_cadence"], "balance_right": avgs["balance_right"],
            "main_s": list(span) if span else None, "whole": whole if span else None,
            "avg_a1": avgs["avg_a1"], "rmssd": hrv.rmssd(clean) if len(clean) > 2 else None,
            "beats": len(beats), "artifact_pct": 100 * (len(beats) - len(clean)) / len(beats) if beats else None,
            "standing_pct": 100 * standing / len(positions) if positions else None,
            **_decoupling(power, hr),
            **_efficiency(power, hr, ftp),
        },
        "best": {str(s): _best(power, s) for s in (5, 60, 300, 1200)},
        "mmp": eftp.mmp(power),
        "env": {"temp_c": (meta or {}).get("temp_c"), "rh_pct": (meta or {}).get("rh_pct"),
                "measured": bool((meta or {}).get("room"))},
        "sweat": sweat(meta, len(rows)),                     # weighed before and after: the sweat rate
        "durability": checks.durability(rows),
        "warmup": checks.warmup(rows),                         # heart rate at 125 W early on (checks.py)
        "hr_model": checks.hr_model(rows),                     # HR at 150 W, its time constant (checks.py)
        "knee": {**checks.knee(rows, ftp), "score": (meta or {}).get("knee")},   # torque per rep + your 0-3
        "check": _rec_hrv(_no_a1(checks.fitness_check(rows, meta), meta), ts, beat_t, beats, meta),
        "durable": checks.durable_mmp(power),                   # best efforts after 0-2000 kJ (checks.py)
        "workout_steps": _workout_steps(rows, meta),
        "zones": zone_s, "hr_zones": hr_zone_s, "a1_bands": a1_bands,
        "legs": legs,
        "series": {"t": ts, "power": power, "hr": hr, "cadence": cad, "a1": a1},
        "beats": {"t": beat_t, "rr": [round(b.rr, 1) for b in beats], "artifact": [bool(b.artifact) for b in beats]},
        "poincare": _poincare(clean),
        "wbal": wbal.summary(power, ftp, w_prime),             # the reserve above CP (= FTP), wbal.py
        "odd_beats": odd,
        **(_thresholds(rows) if not smoothed_rr(meta) else {"vt1": None, "vt2": None}),
        "rr_smoothed": smoothed_rr(meta),
    }


def _efficiency(power: list, hr: list, ftp: Optional[float]) -> dict:
    """Power per heartbeat in steady Z2 (56-75 % of FTP), the aerobic fitness trend: comparable
    from ride to ride because the intensity is held alike. 2-min windows every 30 s after a 10-min
    warm-up, steady (10-s powers within 20 % of the window's mean), with heart rate throughout;
    needs 10 minutes of them. {ef_z2: W per bpm, ef_z2_power: W, ef_z2_min: minutes}."""
    out = {"ef_z2": None, "ef_z2_power": None, "ef_z2_min": 0}
    if not ftp:
        return out
    lo, hi = 0.56 * ftp, 0.75 * ftp
    sp = sh = 0.0
    n = 0
    for end in range(600 + 120, len(power) + 1, 30):
        p, h = power[end - 120: end], hr[end - 120: end]
        if any(v is None for v in p) or any(not v for v in h):
            continue
        m = sum(p) / 120
        tens = [sum(p[k: k + 10]) / 10 for k in range(0, 120, 10)]
        if not lo <= m <= hi or max(abs(t - m) for t in tens) > 0.2 * m:
            continue
        sp += m
        sh += sum(h) / 120
        n += 1
    minutes = n * 0.5                                   # windows every 30 s
    if minutes >= 10:
        out = {"ef_z2": sp / sh, "ef_z2_power": sp / n, "ef_z2_min": minutes}
    return out


def smoothed_rr(meta: Optional[dict]) -> bool:
    """Rides from a Garmin strap keep their heart rate, but alpha 1 (VT1, VT2, the check's alpha 1) is
    left out. On the 4 Oct step test its beat intervals were smoothed in exercise (alpha 1 stuck at
    1.2-1.4 up to FTP), and Rogers et al. advise against Garmin straps for alpha 1. Not the ANT+ link:
    at rest the same strap gave the same intervals over ANT+ and Bluetooth to 0.3 ms (5 Oct test).
    Garmin = a "Garmin ..." strap over ANT+ (its manufacturer page) or an "HRM..." name over Bluetooth;
    a Polar H10 counts fully, over either link."""
    s = (meta or {}).get("hr_strap") or {}
    name = (s.get("name") or "").upper()
    return bool(s.get("smoothed")) or "HRM" in name or "GARMIN" in name


def _no_a1(check: Optional[dict], meta: Optional[dict]) -> Optional[dict]:
    if check and smoothed_rr(meta):
        for st in check["steps"]:
            st["a1"] = None
    return check


def _rec_hrv(check: Optional[dict], ts: list, beat_t: list, beats: list, meta: Optional[dict]) -> Optional[dict]:
    """The check's recovery ln RMSSD over 60 s (checks.recovery_ln_rmssd), from the beats themselves;
    not from a strap that only sent smoothed RR."""
    if check is None:
        return None
    i = check.get("rec_s")
    check["rec_ln_rmssd60"] = (checks.recovery_ln_rmssd(beat_t, [b.rr for b in beats], [b.artifact for b in beats], ts[i])
                               if i is not None and i < len(ts) and not smoothed_rr(meta) else None)
    return check


def _thresholds(rows: list) -> dict:
    """VT1 (alpha 1 = 0.75) and VT2 (0.5) from the same steady windows (vt1.py)."""
    s = vt1.samples(rows)
    return {"vt1": vt1.estimate(rows, s=s), "vt2": vt1.estimate(rows, level=vt1.A1_VT2, s=s)}


def short(s: dict) -> dict:
    """The few numbers the ride list shows."""
    st, v, v2 = s["stats"], s.get("vt1") or {}, s.get("vt2") or {}
    brief = lambda e: e and {k: e[k] for k in ("kind", "value", "value2", "lo", "hi", "ok") if k in e}
    return {"v": SUMMARY_VERSION, "start_utc": s["start_utc"], **{k: st[k] for k in
            ("ride_s", "elapsed_s", "avg_power", "np", "avg_hr", "avg_a1", "tss", "if", "ftp", "work_kj", "main_s",
             "decoupling_pct", "ef_z2", "ef_z2_power", "ef_z2_min")}, "vt1_hr": brief(v.get("hr")), "vt1_power": brief(v.get("power")),
            "vt1_beats_pct": v.get("beats_pct"), "zones": s["zones"], "mmp": s["mmp"],
            "vt2_hr": brief(v2.get("hr")), "vt2_power": brief(v2.get("power")),
            "temp_c": s["env"]["temp_c"], "rh_pct": s["env"]["rh_pct"],
            "warmup": s["warmup"],
            "hr_model": s["hr_model"] and {k: s["hr_model"][k] for k in ("hr150", "tau", "gain", "drift")},
            "knee": {"score": s["knee"]["score"], "peak_torque": s["knee"]["peak_torque"],
                     "rep_torque": max((r["torque"] or 0 for r in s["knee"]["reps"]), default=None) or None,
                     "rep_cadence": checks._mean([r["cadence"] for r in s["knee"]["reps"]]),
                     "reps": len(s["knee"]["reps"])},
            "durable": s.get("durable"),
            "durability": s["durability"] and {k: s["durability"][k] for k in ("drift_pct", "a1_drop", "onset_min", "score")},
            "check": s["check"] and {"hr_a": s["check"]["hr_a"], "hr_b": s["check"]["hr_b"], "hrr60": s["check"]["hrr60"],
                                     "rec_ln_rmssd60": s["check"].get("rec_ln_rmssd60"),
                                     "steps": [{k: st[k] for k in ("power", "hr", "a1", "rmssd")} for st in s["check"]["steps"]]}}


# --------------------------------------------------------------------------- #
# Rides from other apps: FIT files (OpenCycling, Garmin, ...) in the rides folder
# --------------------------------------------------------------------------- #
MIN_FIT_S = 180                         # shorter FIT files are aborted starts: not listed


def load_fit(path: str) -> list[dict]:
    """A FIT activity's records as per-second rows like load() gives (missing fields are None).
    Left/right balance comes from the record's left_right_balance (bit 7 set = the value is the
    right leg's share); RR intervals from hrv messages when the file has them."""
    from garmin_fit_sdk import Decoder, Stream
    msgs, _errors = Decoder(Stream.from_file(path)).read(convert_datetimes_to_dates=True)
    rows, seen = [], set()
    for r in msgs.get("record_mesgs", []):
        t = r.get("timestamp")
        if t is None:
            continue
        t = t.astimezone(timezone.utc).replace(tzinfo=None) if t.tzinfo else t
        if t in seen:
            continue
        seen.add(t)
        bal = r.get("left_right_balance")
        right = None
        if isinstance(bal, int) and bal != 0xFF:
            right = (bal & 0x7F) if bal & 0x80 else None
        rows.append({"time": t, "power_w": _num(r.get("power")), "cadence_rpm": _num(r.get("cadence")),
                     "heart_rate_bpm": _num(r.get("heart_rate")), "balance_right_pct": right, "rr_ms": []})
    rows.sort(key=lambda x: x["time"])
    # RR intervals (hrv messages, in s, several per message) go on the rows in order, a second's worth each
    rr = [v * 1000 for m in msgs.get("hrv_mesgs", []) for v in (m.get("time") or []) if v and v < 65]
    if rr and rows:
        acc, i = 0.0, 0
        for v in rr:
            acc += v / 1000
            while i < len(rows) - 1 and acc > (rows[i]["time"] - rows[0]["time"]).total_seconds() + 1:
                i += 1
            rows[i]["rr_ms"].append(round(v, 1))
    return rows


def _num(v) -> Optional[float]:
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _is_own_fit(path: str) -> bool:
    return os.path.exists(path[:-4] + SUFFIX)          # our FIT: the per-second CSV is the source


def find_ride(folder: str, ride_id: str) -> Optional[str]:
    """The source file of a ride id (the recorder's per-second CSV, or another app's FIT file),
    None for anything that isn't a ride in this folder (ids come from the page: never a path)."""
    if not isinstance(ride_id, str) or not ride_id or any(c in ride_id for c in "/\\:") or ride_id.startswith("."):
        return None
    for path in (os.path.join(folder, ride_id + SUFFIX), os.path.join(folder, ride_id + ".fit")):
        if os.path.isfile(path) and not (path.endswith(".fit") and _is_own_fit(path)):
            return path
    return None


def load_ride(path: str) -> list[dict]:
    return load_fit(path) if path.endswith(".fit") else load(path)


def ride_name(ride_id: str) -> tuple:
    """(workout name, source) from another app's file name, e.g. OpenCycling_2026-09-13_45min_Z2_Spin
    -> ("45min Z2 Spin", "OpenCycling"); the recorder's own rides -> (None, "Assioma")."""
    if ride_id.startswith("ride_"):
        return None, "Assioma"
    parts = ride_id.split("_")
    source = parts[0] if len(parts) > 1 else "FIT"
    rest = [p for p in parts[1:] if not (len(p) == 10 and p[4] == "-" and p[7] == "-")]   # drop the date
    return (" ".join(rest).strip() or None), source


def summarize_file(folder: str, ride_id: str, ftp=None, max_hr=None, w_prime=None, hr_zones=None) -> Optional[dict]:
    path = find_ride(folder, ride_id)
    if path is None:
        return None
    rows = load_ride(path)
    if not rows:
        return None
    meta = load_meta(folder, ride_id)
    s = summarize(rows, ftp, max_hr, meta, w_prime, os.path.join(folder, ride_id + "_ecg.csv"), hr_zones)
    # breathing rate from the strap's ECG (breathing.py), cached beside the list's summaries
    try:
        s["breathing"] = breathing.for_ride(folder, ride_id, rows[0]["time"], os.path.dirname(cache_path(folder, ride_id)))
    except (OSError, ValueError, IndexError):
        s["breathing"] = None
    raw = os.path.join(folder, ride_id + "_raw.csv")
    if os.path.exists(raw):                                  # recorded over ANT+ and Bluetooth at once
        s["links"] = _links(folder, ride_id, raw)
    name, source = ride_name(ride_id)
    own_fit = os.path.join(folder, ride_id + ".fit")
    return {"id": ride_id, "name": meta.get("workout", {}).get("name") or name, "source": source,
            "fit": os.path.exists(own_fit), "fit_path": own_fit, "meta": meta, **s}


LINKS_V = 1


def _links(folder: str, ride_id: str, raw: str) -> Optional[dict]:
    """The strap's two links compared (linkcheck.py): seconds of work per ride and the answer never
    changes, so it's worked out once and kept in .cache, redone only if the raw log changes."""
    import linkcheck
    cache = os.path.join(os.path.dirname(cache_path(folder, ride_id)), ride_id + "_links.json")
    st = os.stat(raw)
    sig = [LINKS_V, st.st_mtime, st.st_size]
    try:
        with open(cache, encoding="utf-8") as fh:
            got = json.load(fh)
        if got.get("sig") == sig:
            return got.get("links")
    except (OSError, ValueError):
        pass
    try:
        links = linkcheck.compare(raw)
    except Exception:
        return None
    _write_json(cache, {"sig": sig, "links": links})
    return links


def _write_json(path: str, obj, gz: bool = False) -> None:
    """Whole or not at all: a temporary file renamed over the old one."""
    import gzip
    tmp = path + ".tmp"
    try:
        data = json.dumps(obj, separators=(",", ":")).encode("utf-8")
        with open(tmp, "wb") as fh:
            fh.write(gzip.compress(data, 5) if gz else data)
        os.replace(tmp, path)
    except (OSError, TypeError, ValueError):
        try:
            os.remove(tmp)
        except OSError:
            pass


FULL_V = 5                                    # bump when the full summary changes (with SUMMARY_VERSION)


def summary_cached(folder: str, ride_id: str, ftp=None, max_hr=None, w_prime=None, hr_zones=None) -> Optional[dict]:
    """summarize_file, kept in .cache (gzipped) and served from there while nothing it depends on
    changed: the ride's files (any of them, the meta included), the FTP, max heart rate and W'
    given, and the code's versions. Opening a ride the second time is instant."""
    import gzip
    files = sorted(glob.glob(os.path.join(glob.escape(folder), glob.escape(ride_id) + "*")))
    sig = [SUMMARY_VERSION, FULL_V, ftp, max_hr, w_prime, hr_zones if valid_hr_zones(hr_zones) else None,
           [[os.path.basename(f), os.path.getmtime(f), os.path.getsize(f)] for f in files if os.path.isfile(f)]]
    cache = os.path.join(os.path.dirname(cache_path(folder, ride_id)), ride_id + "_full.json.gz")
    try:
        with open(cache, "rb") as fh:
            got = json.loads(gzip.decompress(fh.read()))
        if got.get("sig") == json.loads(json.dumps(sig)):
            return got["s"]
    except (OSError, ValueError, KeyError, EOFError):
        pass
    s = summarize_file(folder, ride_id, ftp, max_hr, w_prime, hr_zones)
    if s is not None:
        _write_json(cache, {"sig": sig, "s": s}, gz=True)
    return s


META = "_meta.json"      # beside a ride: room conditions and the workout ridden (written by the app)


def meta_path(folder: str, ride_id: str) -> str:
    return os.path.join(folder, ride_id + META)


def load_meta(folder: str, ride_id: str) -> dict:
    try:
        with open(meta_path(folder, ride_id), encoding="utf-8") as fh:
            m = json.load(fh)
        return m if isinstance(m, dict) else {}
    except (OSError, ValueError):
        return {}


def sweat(meta: Optional[dict], seconds: int) -> Optional[dict]:
    """Weight before and after the ride plus what he drank: weight lost, % of body weight and the
    sweat rate (litres an hour, 1 kg = 1 l). None until both weights are in."""
    m = meta or {}
    pre, post = m.get("weight_before"), m.get("weight_after")
    if not pre or not post or seconds <= 0:
        return None
    drank = m.get("drank_l")
    loss = pre - post
    out = {"before": pre, "after": post, "loss_kg": round(loss, 2), "loss_pct": round(100 * loss / pre, 1),
           "drank_l": drank, "hours": round(seconds / 3600, 2)}
    out["rate_l_h"] = round((loss + drank) / (seconds / 3600), 2) if drank is not None else None
    return out


def save_meta(folder: str, ride_id: str, update: dict) -> dict:
    """Merge into a ride's meta file (None removes a key) and return the result."""
    m = {**load_meta(folder, ride_id), **update}
    m = {k: v for k, v in m.items() if v is not None}
    tmp = meta_path(folder, ride_id) + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(m, fh)
    os.replace(tmp, meta_path(folder, ride_id))
    return m


def cache_path(folder: str, ride_id: str) -> str:
    """Where a ride's short summary is cached: one hidden .cache folder, not next to the rides."""
    d = os.path.join(folder, ".cache")
    if not os.path.isdir(d):
        os.makedirs(d, exist_ok=True)
        if os.name == "nt":                                       # hide it in Explorer
            try:
                import ctypes
                ctypes.windll.kernel32.SetFileAttributesW(d, 0x02)
            except Exception:
                pass
    return os.path.join(d, ride_id + ".json")


_DAY = re.compile(r"(\d{4}-\d{2}-\d{2})")


def ftp_at(history: Optional[list], day: Optional[str], default: Optional[float] = None) -> Optional[float]:
    """The FTP that was set on a day. history = [[from_day, ftp], ...] (the app adds an entry each
    time you change FTP); before the first entry, the first entry's FTP. No history: default."""
    h = sorted(history or [])
    if not h or not day:
        return default
    value = h[0][1]
    for d, f in h:
        if d > day:
            break
        value = f
    return value


def ride_ftp(meta: dict, ride_id: str, history: Optional[list], default: Optional[float] = None) -> Optional[float]:
    """The FTP a ride was ridden at: the one its workout was set to (saved with the ride), else the
    FTP setting on its day (ftp_at), else default (today's)."""
    wo = (meta.get("workout") or {}).get("ftp")
    if wo:
        return wo
    m = _DAY.search(ride_id)
    return ftp_at(history, m and m.group(1), default)


def ride_list(folder: str, ftp: Optional[float] = None, history: Optional[list] = None) -> list[dict]:
    """Every ride in folder, newest first: {id, name, source, fit, ...short summary}. The recorder's
    rides and other apps' FIT files. A FIT ride
    recorded at the same time as one of the recorder's (both apps running) is left out: the
    recorder's own recording has the pedals' full data, and counting both would double the load.
    Short summaries are cached in the folder's hidden .cache folder.
    ftp is today's FTP. With history (the app's FTP changes, ftp_at) each ride is scored at the FTP
    it was ridden at (ride_ftp): a new FTP doesn't rewrite your past TSS. Without, all at ftp. A
    ramp test's W' is always worked out against today's FTP (it's the reserve the app rides with)."""
    sources = [p[: -len(SUFFIX)] for p in glob.glob(os.path.join(folder, "*" + SUFFIX))]
    sources += [p[:-4] for p in glob.glob(os.path.join(folder, "*.fit")) if not _is_own_fit(p)]
    out = []
    for base in sources:
        ride_id = os.path.basename(base)
        path = find_ride(folder, ride_id)
        if path is None:
            continue
        cache = cache_path(folder, ride_id)
        meta = load_meta(folder, ride_id)
        mp = meta_path(folder, ride_id)
        rftp = ride_ftp(meta, ride_id, history, ftp) if history is not None else ftp
        ramp = eftp.is_ramp({"id": ride_id, "name": (meta.get("workout") or {}).get("name")})
        info = None
        try:
            with open(cache) as fh:
                info = json.load(fh)
            if (info.get("v") != SUMMARY_VERSION or os.path.getmtime(cache) < os.path.getmtime(path)
                    or (os.path.exists(mp) and os.path.getmtime(cache) < os.path.getmtime(mp))
                    or (rftp and info.get("ftp") != rftp)          # FTP set or changed since: its TSS is redone
                    or (ramp and ftp and info.get("ramp_cp") != ftp)):
                info = None
        except (OSError, ValueError):
            pass
        if info is None:
            try:
                rows = load_ride(path)
            except Exception:                                     # a file we can't read: not a ride
                continue
            info = short(summarize(rows, rftp, None, meta)) if rows else {"v": SUMMARY_VERSION, "empty": True}
            if rows and ramp:
                info["ramp_w_prime"] = wbal.ramp_w_prime([r.get("power_w") for r in rows], ftp)
                info["ramp_cp"] = ftp
            try:
                with open(cache, "w") as fh:
                    json.dump(info, fh)
            except OSError:
                pass
        if info.get("empty") or (path.endswith(".fit") and info.get("ride_s", 0) < MIN_FIT_S):
            continue
        name, source = ride_name(ride_id)
        name = (meta.get("workout") or {}).get("name") or name
        out.append({"id": ride_id, "name": name, "source": source, "fit": os.path.exists(base + ".fit"),
                    "workout_id": (meta.get("workout") or {}).get("id"), **info})
    own = [(_ts(r["start_utc"]), _ts(r["start_utc"]) + r.get("elapsed_s", r["ride_s"])) for r in out if r["source"] == "Assioma"]
    out = [r for r in out if r["source"] == "Assioma" or not _overlaps(r, own)]
    return sorted(out, key=lambda r: r["start_utc"], reverse=True)


def _ts(iso: str) -> float:
    return datetime.fromisoformat(iso).timestamp()


def _overlaps(r: dict, own: list) -> bool:
    a0 = _ts(r["start_utc"])
    a1 = a0 + r.get("elapsed_s", r["ride_s"])
    for b0, b1 in own:
        shared = min(a1, b1) - max(a0, b0)
        if shared > 0.5 * min(a1 - a0, b1 - b0):
            return True
    return False
