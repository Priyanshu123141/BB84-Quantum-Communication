// sim.js: a simulated quED for when this page is NOT served by server.py on this computer
// (for example when it is opened inside Claude). There is no server to talk to the machine then,
// so this answers the page's /api/ requests in the browser, with the same simulated quED and the
// same motor-then-count steps as `python server.py --demo`. Served by server.py (localhost), it does nothing.
"use strict";
(() => {
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return;

  const SERVER_VERSION = "2026-12-09.1";
  const ALIGNED = { hwp: 0, pol: 0 }, MOTOR = { hwp: "pm1", pol: "pm2" };
  const REF_WINDOWS = 3, INT_MIN = 100, INT_MAX = 60000, SETTLE = 1.0;
  const NO_QUED = "This copy of the page runs inside Claude, so it can't reach your quED: a simulated quED answers instead. " +
    "To control the real machine, run python server.py on your computer and open http://localhost:8000.";
  const now = () => Date.now() / 1000;
  const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
  const fmt = (v) => String(+(+v).toFixed(2));                   // 22.50 -> "22.5"
  const mod360 = (v) => ((v % 360) + 360) % 360;
  const copy = (o) => JSON.parse(JSON.stringify(o));

  // ---------------------------------------------------------------- the simulated quED (same numbers as server.py --demo)
  // perPulse stands in for the Per pulse box on the quED's touchscreen: each reading becomes the window's photons per
  // laser pulse, cut to a whole number, as the quED sends it over the network (1.47 aligned -> 1, 0.75 at 45 deg -> 0).
  const Q = { SPEED: 180, PEAK: 2000, LEAK: 0.016, DARK: 25, PULSE_HZ: 1380, perPulse: false, t0: now(), int_ms: 1000, epoch: 1,
    motor: { pm1: [0, 0, now(), 0], pm2: [0, 0, now(), 0] } };          // from, to, start, duration
  const pos = (pm, t) => { const [a, b, s, d] = Q.motor[pm]; return d <= 0 || t >= s + d ? b : a + (b - a) * (t - s) / d; };
  function rng(seed) {                                                // same window -> same numbers
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function poisson(lam, r) {
    if (lam > 40) { let u = 0; while (!u) u = r(); return Math.max(0, Math.round(lam + Math.sqrt(lam) * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()))); }
    const L = Math.exp(-lam); let k = 0, p = 1;
    for (;;) { p *= r(); if (p <= L) return k; k++; }
  }
  function quedCall(action, param, value) {
    const url = `demo://quED/?action=${action}&param=${param}${value != null ? `&value=${value}` : ""}`, t = now();
    if (action === "set" && Q.motor[param]) {
      const v = +value, cur = pos(param, t);
      Q.motor[param] = [cur, v, t, Math.abs(v - cur) / Q.SPEED];
      return [url, "OK"];
    }
    if (action === "set" && param === "int") { Q.int_ms = +value; Q.t0 = t; Q.epoch++; return [url, `Set Integration Time to ${fmt(Q.int_ms)}`]; }
    if (action === "get" && param === "int") return [url, fmt(Q.int_ms)];
    if (action === "get" && param === "cnt") {
      const n = Math.floor((t - Q.t0) * 1000 / Q.int_ms), sec = Q.int_ms / 1000, mid = Q.t0 + (n - 0.5) * sec;
      const d = (2 * pos("pm1", mid) - pos("pm2", mid)) * Math.PI / 180;
      const rate = Q.PEAK * (Q.LEAK + (1 - Q.LEAK) * Math.cos(d) ** 2) + Q.DARK;
      const r = rng(n * 7919 + Q.epoch * 104729);
      const channels = { 0: poisson(rate * sec, r), 1: poisson(1450 * sec, r) };
      if (Q.perPulse) for (const k in channels) channels[k] = Math.floor(channels[k] / (Q.PULSE_HZ * sec));
      return [url, { n, int_ms: Q.int_ms, channels }];
    }
    return [url, `unknown command ${action} ${param}`];
  }

  // ---------------------------------------------------------------- the bench (a copy of server.py's Bench)
  const B = { want: { hwp: null, pol: null }, at: { hwp: null, pol: null }, moving: { hwp: false, pol: false },
    latest: null, settled: null, history: [], log: [], reachable: true, error: "", int_ms: 1000, seq: 0,
    reference: null, ref_pending: false, force_seq: 0, done_seq: 0, measuring: false, int_note: "" };
  let woke = false, waiter = null;
  const wakeUp = () => { woke = true; if (waiter) { const w = waiter; waiter = null; w(); } };
  const waitWake = () => (woke ? Promise.resolve() : new Promise((r) => { waiter = r; }));

  function call(action, param, value, quiet) {
    const t = now(), [url, reply] = quedCall(action, param, value);
    if (!quiet) { B.log.push({ t, url, ok: true, reply: String(reply).slice(0, 300) }); if (B.log.length > 60) B.log.shift(); }
    return reply;
  }
  function readCounts() {
    const c = copy(call("get", "cnt", null, true));
    c.t = now(); B.int_ms = c.int_ms;
    const sec = c.int_ms / 1000;
    c.cps = Object.fromEntries(Object.entries(c.channels).map(([k, v]) => [k, v / sec]));
    c.hwp = B.at.hwp; c.pol = B.at.pol; c.moving = Object.values(B.moving).some(Boolean);
    B.latest = c;
    return c;
  }
  const newAngleWaiting = () => Object.keys(B.want).some((k) => B.want[k] != null && B.want[k] !== B.at[k]);

  // count whole windows that started after the motors stopped (skip the one running while they moved)
  async function freshReading(windows) {
    let first = readCounts(), win = first.int_ms / 1000, deadline = now() + (2 + windows) * win + 3, got = new Map();
    while (now() < deadline && got.size < windows) {
      await sleep(Math.min(0.2, win / 4));
      if (newAngleWaiting()) return "new angle";
      const c = readCounts();
      if (c.n < first.n || c.int_ms !== first.int_ms) {
        first = c; got = new Map(); win = c.int_ms / 1000; deadline = now() + (2 + windows) * win + 3;
        continue;
      }
      if (c.n >= first.n + 2 && !got.has(c.n)) got.set(c.n, c);
    }
    if (!got.size) return B.latest;
    const cs = [...got.values()], out = copy(cs[cs.length - 1]);
    out.channels = Object.fromEntries(Object.keys(out.channels).map((k) => [k, cs.reduce((a, c) => a + (c.channels[k] || 0), 0) / cs.length]));
    out.cps = Object.fromEntries(Object.entries(out.channels).map(([k, v]) => [k, v / (out.int_ms / 1000)]));
    out.windows = cs.length;
    return out;
  }
  const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, copy(o[k] ?? null)]));

  async function moveLoop() {
    for (;;) {
      await waitWake(); woke = false;
      for (;;) {
        const todo = Object.entries(B.want).filter(([k, v]) => v != null && v !== B.at[k]);
        for (const [k] of todo) B.moving[k] = true;
        const req = B.force_seq;
        if (!todo.length && req === B.done_seq) break;
        for (const [k, deg] of todo) { call("set", MOTOR[k], fmt(mod360(deg))); B.at[k] = deg; }
        if (todo.length) await sleep(SETTLE);
        if (newAngleWaiting()) continue;                              // a newer angle arrived; go there first
        const forRef = B.ref_pending && Object.keys(ALIGNED).every((k) => B.at[k] === ALIGNED[k]);
        B.measuring = true;
        for (const k in B.moving) B.moving[k] = false;
        let reading;
        try { reading = await freshReading(forRef ? REF_WINDOWS : 1); } finally { B.measuring = false; }
        if (reading === "new angle") continue;
        B.done_seq = req;
        if (reading) {
          reading.seq = ++B.seq; reading.reference = !!forRef;
          B.settled = reading;
          B.history.push(pick(reading, ["seq", "t", "hwp", "pol", "cps", "channels", "int_ms", "windows", "reference"]));
          if (B.history.length > 60) B.history.shift();
          if (forRef) B.reference = pick(reading, ["seq", "t", "hwp", "pol", "cps", "channels", "windows"]);
        }
        if (forRef) B.ref_pending = false;
      }
    }
  }

  function setAngle(motor, deg) {
    B.want[motor] = deg;
    if (deg !== ALIGNED[motor]) B.ref_pending = false;
    wakeUp();
  }
  function measureReference() {
    Object.assign(B.want, ALIGNED); B.ref_pending = true; B.force_seq++;
    wakeUp();
  }
  function setInt(ms) {
    const before = B.int_ms;
    call("set", "int", String(ms));
    const got = parseFloat(call("get", "int"));
    B.int_ms = got;
    B.int_note = Math.abs(got - ms) > 0.5 ? `Sent int = ${ms}, but the quED kept ${fmt(got)} ms.` : "";
    if (got !== before) B.force_seq++;
    wakeUp();
  }
  const snapshot = () => copy({
    version: SERVER_VERSION, mode: "demo", qued: "demo (simulated quED)", address: null, via_curl: false,
    reachable: B.reachable, error: B.error, zero: { hwp: 0, pol: 0 }, want: B.want, at: B.at, moving: B.moving,
    int_ms: B.int_ms, int_note: B.int_note, int_range: [INT_MIN, INT_MAX], measuring: B.measuring || B.force_seq !== B.done_seq,
    ref_windows: REF_WINDOWS, settle: SETTLE, latest: B.latest, settled: B.settled, history: B.history,
    reference: B.reference, ref_pending: B.ref_pending, aligned: ALIGNED, log: B.log.slice(-25), now: now(),
    demo_per_pulse: Q.perPulse,
  });

  // ---------------------------------------------------------------- answer the page's /api/ requests
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const u = new URL(typeof input === "string" ? input : input.url, location.href);
    const m = u.origin === location.origin && u.pathname.match(/\/api\/(state|angle|measure|reference|int|qued|search|demo)$/);
    if (!m) return realFetch(input, init);
    let data = {};
    try { data = init.body ? JSON.parse(init.body) : {}; } catch (e) { return json({ error: "bad request" }, 400); }
    switch (m[1]) {
      case "state": return json(snapshot());
      case "angle": {
        const { motor, deg } = data;
        if (!(motor in MOTOR) || typeof deg !== "number" || !Number.isFinite(deg) || Math.abs(deg) > 360) return json({ error: "Angle must be a number from -360 to 360." }, 400);
        setAngle(motor, Math.round(deg * 100) / 100);
        return json(snapshot());
      }
      case "int": {
        const ms = data.ms;
        if (typeof ms !== "number" || !Number.isFinite(ms) || ms < INT_MIN || ms > INT_MAX) return json({ error: `The integration time must be a number of milliseconds from ${INT_MIN} to ${INT_MAX}.` }, 400);
        setInt(Math.round(ms));
        return json(snapshot());
      }
      case "measure": {
        const { hwp, pol } = data;
        if (![hwp, pol].every((v) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 360)) return json({ error: "Angles must be numbers from -360 to 360." }, 400);
        B.want.hwp = Math.round(hwp * 100) / 100; B.want.pol = Math.round(pol * 100) / 100;
        if (!(B.want.hwp === ALIGNED.hwp && B.want.pol === ALIGNED.pol)) B.ref_pending = false;
        B.force_seq++; wakeUp();
        return json(snapshot());
      }
      case "reference": measureReference(); return json(snapshot());
      case "demo": {                                                  // the touchscreen's Per pulse box
        Q.perPulse = !!data.per_pulse;
        B.log.push({ t: now(), url: "quED touchscreen", ok: true, reply: `Per pulse ${Q.perPulse ? "ticked" : "unticked"}` });
        return json(snapshot());
      }
      case "qued": return data.demo ? json({ ok: true, ...snapshot() }) : json({ error: NO_QUED }, 400);
      default: return json({ error: NO_QUED }, 400);
    }
  };

  setInterval(() => readCounts(), 500);
  readCounts();
  moveLoop();
  document.addEventListener("DOMContentLoaded", () => {
    const msg = document.getElementById("connMsg");
    if (msg) msg.textContent = "This copy runs inside Claude, so a simulated quED answers. To control the real machine, run python server.py on your computer and open http://localhost:8000.";
  });
})();
