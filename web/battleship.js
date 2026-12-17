// BattleShip 84: Alice sends Bob a secret meeting block (column then row, 4 bits), encrypted with a BB84 key
// that the quED makes from real photons. Alice's and Bob's random choices come from the browser's secure random
// generator; the photons decide whether the detector clicks.
"use strict";
(() => {
  const SERVER_VERSION = "2026-12-09.1";          // must match server.py
  const $ = (id) => document.getElementById(id);
  const KEY_BITS = 4, CHECK_BITS = 4, GAME_INT_MS = 100;    // the game counts in 0.1 s windows
  // Pulse mode: with "Per pulse" ticked on the quED's screen, each detector's reading is its photons per laser pulse,
  // cut to a whole number (the screen's 1.45 comes over the network as 1). A window where every detector reads
  // 20 or less is taken as such a reading; full photon counts are in the hundreds or thousands.
  const PULSE_MAX = 20;
  // Random bits for the motors: 4 a try. A try is kept 1 time in 4 (same basis 1 time in 2, and a click 1 time in 2,
  // because Bob tests for only one of the two states), so each kept bit costs 16 random bits on average: 64 for a
  // 4-bit key, 128 with the 4 check bits. A round starts with 128 and makes 16 more whenever they run out.
  const START_BITS = 16 * (KEY_BITS + CHECK_BITS), TOP_UP = 16;
  // [basis][bit] -> motor angle. Basis 0 is + (H, V), basis 1 is x (D, A).
  // Alice's half-wave plate turns the photon by twice its own angle: 0 -> H, 45 -> V, 22.5 -> D, 67.5 -> A (-45 deg).
  const HWP = [[0, 45], [22.5, 67.5]], POL = [[0, 90], [45, 135]];
  const STATE = [["H", "V"], ["D", "A"]], BASIS = ["+", "×"];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const fmtN = (n) => Math.round(n).toLocaleString("en-US");
  const deg = (a) => `${+(+a).toFixed(2)}°`;
  const bits2 = (n) => [(n >> 1) & 1, n & 1];

  const G = {
    S: null, serverDown: false, busy: false, meet: null, probes: false,
    score: { met: 0, hit: 0, caught: 0 },
    runs: [], tape: [], tapeUsed: 0, tapeStart: 0, coins: 0, alienBits: 0, guess: null, guessDone: false,
    mode: null, ref0: null,                       // "pulse" or "counts", and detector 0's aligned reading per window
    ships: { a: 12, b: 3 },                       // block numbers 0..15 (column*1 + row*4)
    bob: null, abort: false,
  };

  // ------------------------------------------------------------------ talking to the local server
  async function api(path, body) {
    const r = await fetch(path, body === undefined ? { cache: "no-store" }
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    let data = null;
    try { data = await r.json(); } catch (e) { /* not JSON */ }
    if (!r.ok) throw new Error((data && data.error) || `The server answered ${r.status}.`);
    return data;
  }
  async function poll() {
    try { G.S = await api("/api/state"); G.serverDown = false; }
    catch (e) { G.serverDown = true; }
    renderStatus(); renderDemo();
    setTimeout(poll, 150);
  }
  function renderStatus() {
    const box = $("status"), t = $("statusText"), S = G.S;
    if (location.protocol === "file:") { box.dataset.state = "bad"; t.textContent = "Open this page through the server: run python server.py, then go to http://localhost:8000."; return; }
    if (G.serverDown) { box.dataset.state = "bad"; t.textContent = "The local server isn't running. Start it again with: python server.py"; return; }
    if (!S) return;
    if (S.version !== SERVER_VERSION) { box.dataset.state = "bad"; t.textContent = "The server running in your Terminal is an older version. Press Ctrl+C there, run python server.py again, then reload this page."; return; }
    if (S.mode === "demo") { box.dataset.state = "demo"; t.textContent = "Demo mode: a simulated quED is answering"; }
    else if (S.reachable === true) { box.dataset.state = "ok"; t.textContent = "Connected to the quED"; }
    else if (S.reachable === false) { box.dataset.state = "bad"; t.textContent = S.error ? `Can't reach the quED (${S.error})` : "Can't reach the quED"; }
    else { box.dataset.state = "wait"; t.textContent = "Connecting to the quED…"; }
  }
  const ready = () => G.S && !G.serverDown && G.S.version === SERVER_VERSION && (G.S.mode === "demo" || G.S.reachable === true);

  // ------------------------------------------------------------------ random bits
  // From the browser's cryptographically secure generator (window.crypto: the same idea as Python's secrets module).
  // Not Math.random or Python's random module: those can be predicted once enough of their output has been seen,
  // and in BB84 Alice and Bob announce their bases out loud.
  function randomBits(n) {
    const a = new Uint8Array(n);
    crypto.getRandomValues(a);
    return [...a].map((v) => v & 1);
  }
  const coin = () => randomBits(1)[0];
  function makeBits(n) { G.tape.push(...randomBits(n)); renderTape(); }
  // the next 4 bits of the round's list (one try); when the list runs out, make 16 more (4 more tries)
  function motorBits() {
    if (G.tapeUsed + 4 > G.tape.length) {
      const kept = G.runs.filter((r) => r.kept).length;
      makeBits(TOP_UP);
      say(`The first ${fmtN(G.tapeStart)} random bits ran out with ${kept} of ${KEY_BITS + CHECK_BITS} usable detections, so the game made ${TOP_UP} more (${TOP_UP / 4} more tries). The average isn't a guarantee.`);
    }
    const b = G.tape.slice(G.tapeUsed, G.tapeUsed + 4);
    G.tapeUsed += 4; renderTape();
    return b;
  }
  function renderTape() {
    const html = [];
    for (let i = 0; i < G.tape.length; i += 4) {
      const g = G.tape.slice(i, i + 4), t = i / 4, used = i + 4 <= G.tapeUsed, now = used && G.runs[t] && G.runs[t].click == null;
      const cls = [now ? "now" : used ? "used" : "", i >= G.tapeStart ? "extra" : ""].filter(Boolean).join(" ");
      html.push(`<span${cls ? ` class="${cls}"` : ""} title="Try ${t + 1}: Alice ${BASIS[g[0]]} basis, bit ${g[1]}; Bob ${BASIS[g[2]]} basis, bit ${g[3]}${i >= G.tapeStart ? " (made when the first list ran out)" : ""}">${g.join("")}</span>`);
    }
    $("tape").innerHTML = html.join("") || `<span class="none">None made yet: they're made when the photons are about to fly.</span>`;
  }
  const singles = (L) => Object.keys((L && L.channels) || {}).filter((k) => k.length === 1).sort();
  // a per-pulse reading: every detector shows a small whole number (0, 1, 2…) instead of a full count
  const perPulse = (L) => !!L && singles(L).every((ch) => L.channels[ch] <= PULSE_MAX);
  const looksRaw = (L) => !!L && !perPulse(L);

  // the simulated quED inside Claude has a stand-in for the Per pulse box on the quED's touchscreen
  let demoPPSet = false;
  function renderDemo() {
    const has = !!G.S && "demo_per_pulse" in G.S, box = $("demoPP");
    $("demoPPWrap").hidden = !has;
    if (!has) return;
    // start the simulator the way the real quED is used for the game: pulse mode with Per pulse ticked
    if (!demoPPSet) { demoPPSet = true; if (!G.S.demo_per_pulse) api("/api/demo", { per_pulse: true }).catch(() => {}); box.checked = true; return; }
    if (document.activeElement !== box) box.checked = !!G.S.demo_per_pulse;
  }
  $("demoPP").addEventListener("change", () => { api("/api/demo", { per_pulse: $("demoPP").checked }).catch(() => {}); });

  // ------------------------------------------------------------------ the machine: one BB84 try
  // A polarizer at a and a+180 is the same filter, and a half-wave plate at a and a+90 makes the same light,
  // so turn each motor to whichever equivalent angle is nearest: shorter turns, quicker tries.
  function nearest(target, period, cur) {
    let best = target, bd = Infinity;
    for (let a = ((target % period) + period) % period; a < 360; a += period) {
      const d = Math.abs(a - (cur == null ? 0 : cur));
      if (d < bd) { bd = d; best = a; }
    }
    return best;
  }
  async function measureAt(hwp, pol) {
    const at = (G.S && G.S.at) || {};
    const h = nearest(hwp, 90, at.hwp), p = nearest(pol, 180, at.pol);
    const s = await api("/api/measure", { hwp: h, pol: p });
    const before = s.settled ? s.settled.seq : 0, t0 = Date.now();
    for (;;) {
      await sleep(120);
      if (G.abort) throw new Error("stopped");
      const S = G.S;
      if (S && S.settled && S.settled.seq > before && !S.measuring && S.settled.hwp === h && S.settled.pol === p) return S.settled;
      if (Date.now() - t0 > 30000) throw new Error("The quED didn't give a reading within 30 s. Check the bench page.");
    }
  }
  async function waitFor(cond, ms, what) {
    const t0 = Date.now();
    while (!cond()) {
      if (G.abort) throw new Error("stopped");
      if (Date.now() - t0 > ms) throw new Error(what);
      await sleep(120);
    }
  }

  // ------------------------------------------------------------------ drawing
  const cellsEl = $("cells");
  function blockName(i) { const c = i % 4, r = Math.floor(i / 4); return `column ${b2s(bits2(c))}, row ${b2s(bits2(r))}`; }
  const b2s = (a) => a.join("");
  const blockBits = (i) => [...bits2(i % 4), ...bits2(Math.floor(i / 4))];     // column then row
  const bitsBlock = (b) => (b[0] * 2 + b[1]) + 4 * (b[2] * 2 + b[3]);

  const SHIP = (fill, dark, letter) => `<svg viewBox="0 0 72 28" aria-hidden="true">` +
    `<path d="M4 14 L0 7 L0 21 Z" fill="${dark}"/>` +                                                     // tail fin
    `<rect x="4" y="5" width="64" height="18" rx="9" ry="9" fill="${fill}" stroke="${dark}" stroke-width="2"/>` +   // pressure hull
    `<line x1="12" y1="14" x2="60" y2="14" stroke="${dark}" stroke-width="1" opacity="0.35"/>` +
    `<rect x="28" y="8" width="16" height="12" fill="${dark}"/>` +                                       // the sail (conning tower)
    `<text x="36" y="17.6" text-anchor="middle" font-size="9.5" font-weight="700" fill="${fill}" font-family="Calibri, Carlito, Arial, sans-serif">${letter}</text></svg>`;
  const BOOM = `<svg viewBox="0 0 60 60" aria-hidden="true"><path d="M30 2 L36 20 L56 12 L42 28 L58 38 L38 38 L40 58 L30 42 L18 58 L20 38 L2 40 L18 28 L4 12 L24 20 Z" fill="#f0a030" stroke="#cf2f27" stroke-width="3"/></svg>`;
  function buildBoard() {
    cellsEl.innerHTML = Array.from({ length: 16 }, (_, i) => `<button class="cell" type="button" data-i="${i}" role="gridcell" aria-label="${blockName(i)}"></button>`).join("") +
      `<div class="ship a" id="shipA">${SHIP("#c5b4e3", "#32006e", "A")}</div><div class="ship b" id="shipB">${SHIP("#e8d3a2", "#4a3f22", "B")}</div><div class="boom" id="boom">${BOOM}</div>`;
    placeShips();
  }
  // the cells sit in a 4-column grid with 4px gaps and 4px padding: block i starts at 4px + i * (cell + 4px)
  function place(el, i) {
    const c = i % 4, r = Math.floor(i / 4);
    el.style.left = `calc(4px + ${c} * ((100% - 20px) / 4 + 4px))`; el.style.top = `calc(4px + ${r} * ((100% - 20px) / 4 + 4px))`;
  }
  function placeShips() { place($("shipA"), G.ships.a); place($("shipB"), G.ships.b); }
  function markCells() {
    cellsEl.querySelectorAll(".cell").forEach((c) => {
      const i = +c.dataset.i;
      c.toggleAttribute("data-meet", i === G.meet);
      c.disabled = G.busy || G.phase !== "pick";
    });
  }

  function say(text, s = "") { const m = $("msg"); m.textContent = text; m.dataset.s = s; }
  // the aliens' UFO: roaming (""), lined up over the block it will bomb ("bomb"), or caught by the check bits ("caught")
  function alienState(s, target) {
    const sky = $("alien"), ufo = $("ufo");
    sky.dataset.s = s;
    if (s === "bomb" && target != null) {
      const from = getComputedStyle(ufo).left;                 // stop roaming where it is, then glide over the target
      ufo.style.animation = "none"; ufo.style.left = from; void ufo.offsetWidth;
      const cell = cellsEl.querySelector(`.cell[data-i="${target}"]`), cr = cell.getBoundingClientRect(), sr = sky.getBoundingClientRect();
      const x = cr.left + cr.width / 2 - sr.left - ufo.offsetWidth / 2;
      ufo.style.left = `${Math.max(0, Math.min(sr.width - ufo.offsetWidth, x))}px`;
    } else { ufo.style.animation = ""; ufo.style.left = ""; }
  }
  const GOAL = 3;                                           // meetings needed to launch the attack
  function renderScore() { $("score").textContent = `Resources exchanged ${G.score.met} of ${GOAL} · Ships hit ${G.score.hit} · Aliens caught ${G.score.caught}`; }
  function renderCounts() {
    const kept = G.runs.filter((r) => r.kept).length, need = KEY_BITS + CHECK_BITS;
    const det = G.runs.filter((r) => r.click).length;
    $("counts").textContent = `Tries ${G.runs.length} · detections ${det}` + (G.runs.length ? ` (${Math.min(kept, need)} of ${need} with matching bases)` : "") +
      ` · random bits for the motors: ${G.tapeUsed} used of ${G.tape.length}` +
      (G.coins ? ` · coin flips ${G.coins}` : "") + (G.alienBits ? ` · alien choices ${G.alienBits}` : "") +
      (G.mode ? ` · ${G.mode === "pulse" ? "pulse mode" : "count mode"}` : "");
  }
  const fmtR = (v) => String(+(+v).toFixed(2));             // a per-pulse reading: 1, 0.67…
  const seen = (r) => (r.pulse ? `detector 0 read ${fmtR(r.reading)} per pulse` : `${(r.ratio * 100).toFixed(0)}% of the aligned count`);
  function renderStrip(nowIdx) {
    $("strip").innerHTML = G.runs.map((r, i) => {
      const cls = r.click ? "hit" : "", txt = "";                // a detection, or not
      const tip = `Try ${i + 1}: Alice ${BASIS[r.aB]} ${r.aBit} (${STATE[r.aB][r.aBit]}), Bob ${BASIS[r.bB]} ${r.bBit} (${STATE[r.bB][r.bBit]}), ` +
        `${r.click == null ? "counting" : `${seen(r)}${r.coin ? ", a random bit decided" : ""}, ${r.click ? "detection" : "no detection"}`}` +
        `${r.alien ? `; aliens resent ${STATE[r.alien.basis][r.alien.bit]}` : ""}`;
      return `<i class="${[cls, i === nowIdx ? "now" : ""].filter(Boolean).join(" ")}" title="${tip}">${txt}</i>`;
    }).join("");
  }

  // the little bench: laser, Alice's plate (arrow = the photon's polarization), aliens' probe, Bob's polarizer, detector
  function drawBench(r, phase) {
    // after Bob's polarizer: in pulse mode one photon gets through or not; in count mode, the share of the light
    const photon = r ? 2 * r.sendHwp : 0, pol = r ? r.pol : 0,
      ratio = r && r.pulse ? (r.click ? 1 : 0) : r && r.ratio != null ? Math.max(0, Math.min(1, r.ratio)) : 1;
    const click = r && phase === "done" ? r.click : false, probe = G.probes;
    const INK = "#e9f0fa", FILL = "#132741", MUTED = "#9db0c9", AL = "#c5b4e3", BOB = "#d9c48f";
    const line = (x, a, len, w, col) => `<line x1="${x - len}" y1="75" x2="${x + len}" y2="75" stroke="${col}" stroke-width="${w}" stroke-linecap="square" transform="rotate(${-a} ${x} 75)"/>`;
    const lab = (x, t, s) => `<text x="${x}" y="134" text-anchor="middle" font-size="13" font-weight="700" fill="${INK}">${t}</text><text x="${x}" y="151" text-anchor="middle" font-size="11.5" fill="${MUTED}">${s}</text>`;
    $("bench").innerHTML =
      `<rect x="10" y="52" width="70" height="46" fill="${FILL}" stroke="${INK}" stroke-width="2"/><text x="45" y="80" text-anchor="middle" font-size="13" font-weight="700" fill="${INK}">Laser</text>` +
      `<line x1="80" y1="75" x2="470" y2="75" stroke="#e8322b" stroke-width="3" opacity="${r ? 1 : 0.35}"/>` +
      `<line x1="500" y1="75" x2="590" y2="75" stroke="#e8322b" stroke-width="3" opacity="${r && phase === "done" ? Math.max(0.08, ratio) : 0.12}"/>` +
      `<circle cx="190" cy="75" r="36" fill="${FILL}" stroke="${AL}" stroke-width="3"/>${line(190, photon, 26, 4, AL)}` +
      lab(190, "Alice", r ? `plate ${deg(r.sendHwp)} → ${r.alien ? "photon" : STATE[r.aB][r.aBit]}` : "half-wave plate") +
      (probe ? `<g opacity="${r && r.alien ? 1 : 0.55}"><ellipse cx="330" cy="80" rx="30" ry="8" fill="#3a4357"/><path d="M314 79 Q330 56 346 79 Z" fill="#9fe6c8" stroke="#3a4357" stroke-width="2"/>` +
        `${r && r.alien && r.alien.basis !== r.aB ? `<text x="330" y="48" text-anchor="middle" font-size="12" font-weight="700" fill="#ff6f62">resent ${STATE[r.alien.basis][r.alien.bit]}</text>` : ""}</g>` +
        lab(330, "Alien probe", r && r.alien ? `guessed ${BASIS[r.alien.basis]}` : "measures, resends") : "") +
      `<circle cx="470" cy="75" r="36" fill="${FILL}" stroke="${BOB}" stroke-width="3"/>${line(470, pol, 30, 3, BOB)}${line(470, pol, 30, 9, "rgba(217,196,143,0.18)")}` +
      lab(470, "Bob", r ? `polarizer ${deg(r.pol)} → tests ${STATE[r.bB][r.bBit]}` : "polarizer") +
      `<rect x="590" y="53" width="44" height="44" fill="${click ? "#3ee89c" : "#24364f"}" stroke="${INK}" stroke-width="2"/>` +
      (click ? `<rect x="582" y="45" width="60" height="60" fill="none" stroke="#3ee89c" stroke-width="3" opacity="0.6"/>` : "") +
      lab(612, "Detector", r && phase === "done" ? (r.click ? "click" : "no click") : "APD 0");
  }

  // ------------------------------------------------------------------ bit rows
  function head() {
    return `<span></span><span class="head">column</span><span class="head"></span><span class="head gap">row</span><span class="head"></span>`;
  }
  function row(label, sub, bits, cls = () => "", gap = true) {
    return `<span class="lab">${label}${sub ? `<small>${sub}</small>` : ""}</span>` +
      bits.map((b, i) => `<span class="bit${gap && i === 2 ? " gap" : ""} ${cls(i)}">${b}</span>`).join("");
  }

  // ------------------------------------------------------------------ a round
  function setPhase(p) { G.phase = p; markCells(); controls(); }
  function controls() {
    const can = ready() && !G.busy && G.phase === "pick" && G.meet != null && G.guessDone;
    $("goQuantum").disabled = !can; $("goPlain").disabled = !can;
    $("goQuantum").hidden = $("goPlain").hidden = !G.guessDone;       // the send buttons come after the question
    $("probes").disabled = G.busy;
  }
  function newRound() {
    G.abort = true;
    G.meet = null; G.runs = []; G.bob = null; G.tape = []; G.tapeUsed = 0; G.tapeStart = 0; G.coins = 0; G.alienBits = 0;
    G.guess = null; G.guessDone = false;                  // every round asks the question again
    G.ships = { a: 12, b: 3 };                            // back to their corners: Alice bottom left, Bob top right
    if ($("shipA")) placeShips();
    $("boom").classList.remove("on");
    $("shipA").classList.remove("sunk"); $("shipB").classList.remove("sunk");
    cellsEl.querySelectorAll(".cell").forEach((c) => c.removeAttribute("data-target"));
    $("keyPanel").hidden = true; $("bobArea").hidden = true;
    $("pick").textContent = "Click a block on the sea to choose where Alice and Bob will meet.";
    $("runNow").textContent = "Each try: Alice turns her plate to send H, V, D or A; Bob turns his polarizer to test for one of them; the detector clicks or stays dark.";
    $("guessBox").hidden = true;
    alienState("");
    say("");
    drawBench(null); renderStrip(); renderTape(); renderCounts();
    setPhase("pick");
  }
  cellsEl.addEventListener("click", (e) => {
    const c = e.target.closest(".cell");
    if (!c || c.disabled) return;
    G.meet = +c.dataset.i;
    const b = blockBits(G.meet);
    $("pick").innerHTML = `Meeting block: <b class="c">column ${b[0]}${b[1]}</b>, row ${b[2]}${b[3]} → the message is <b>${b.join("")}</b> (column, then row).`;
    markCells();
    if (!G.guessDone) { askGuess(); say("Now answer the question in the Mission panel: how many random bits will the key need?"); }
    controls();
    if (!ready()) say("Waiting for the quED before a message can be sent.");
  });

  async function startRound(quantum) {
    if (G.busy || G.meet == null) return;
    G.busy = true; G.abort = false; G.probes = $("probes").checked;
    G.runs = []; G.tape = []; G.tapeUsed = 0; G.tapeStart = 0; G.coins = 0; G.alienBits = 0;
    $("guessBox").hidden = true;
    setPhase("run");
    try {
      if (!quantum) return await sendPlain();
      const need = KEY_BITS + CHECK_BITS;
      G.tapeStart = START_BITS; makeBits(START_BITS); renderCounts();
      $("runNow").textContent = `Made ${START_BITS} random bits for the motors: 4 a try, so ${START_BITS / 4} tries, ` +
        `which on average give the ${need} usable detections this round needs (${KEY_BITS} for the key, ${CHECK_BITS} to check for aliens).`;
      // a short counting window makes every try quicker
      if (G.S.int_ms !== GAME_INT_MS) { await api("/api/int", { ms: GAME_INT_MS }); say(`Counting window set to ${GAME_INT_MS / 1000} s.`); await sleep(600); }
      // measure the aligned reading fresh every round: the laser (or the Per pulse box) may have changed since last time
      say("Lining up the bench (plate and polarizer at 0°) to measure the aligned reading…");
      await measureRef();
      say(modeLine());

      while (G.runs.filter((r) => r.kept).length < need) {
        if (G.runs.length >= 200) throw new Error("200 tries without enough usable detections: check that the laser reaches the detector.");
        await oneTry();
      }
      // how many random bits it really took, next to the guess and the average
      const at = G.runs.map((r, i) => (r.kept ? i + 1 : 0)).filter(Boolean), t4 = at[KEY_BITS - 1], tAll = at[need - 1];
      $("runNow").textContent = `Done. The first ${KEY_BITS} usable detections took ${t4} tries = ${4 * t4} random bits` +
        (G.guess != null ? ` (your guess: ${fmtN(G.guess)}; average ${16 * KEY_BITS})` : ` (average ${16 * KEY_BITS})`) +
        `. All ${need}, with the check bits, took ${tAll} tries = ${4 * tAll} random bits for the motors (average ${16 * need}).`;

      await checkForAliens();
    } catch (e) {
      if (e.message !== "stopped") { say(e.message, "bad"); setPhase("pick"); }
    } finally {
      G.busy = false; controls(); markCells();
    }
  }

  // The aligned reading says which way the quED is counting: per pulse (a small whole number) or full counts.
  async function measureRef() {
    const before = G.S.reference ? G.S.reference.seq : 0;
    await api("/api/reference", {});
    await waitFor(() => G.S.reference && G.S.reference.seq > before && !G.S.ref_pending, 60000, "The aligned measurement didn't finish within a minute.");
    const ref = G.S.reference;
    G.ref0 = (ref.channels && ref.channels["0"]) || 0;
    G.mode = perPulse(ref) ? "pulse" : "counts";
    renderCounts();
    if (!(G.ref0 > 0)) throw new Error(G.mode === "pulse"
      ? "With everything aligned, detector 0 read 0. Is the laser on? With Per pulse ticked, the aligned reading has to be 1 or more: raise the laser current (or the pulse length) until the quED shows at least 1.00 per pulse on detector 0."
      : "The detector counted nothing with everything aligned: is the laser on?");
  }
  const modeLine = () => (G.mode === "pulse"
    ? `Pulse mode: with everything aligned, detector 0 reads ${fmtR(G.ref0)} per pulse. A try is a detection when detector 0 reads 1 or more.` +
      (G.ref0 < 1 ? " Some aligned windows read 0: raise the laser a little so it always reads 1, or some tries will miss their click." : "")
    : `Count mode: with everything aligned, detector 0 counts ${fmtN(G.ref0)} per ${fmtR(G.S.int_ms / 1000)} s window. A try is a detection when it counts 75% of that or more.`);

  async function oneTry() {
    const [aB, aBit, bB, bBit] = motorBits();
    let sendB = aB, sendBit = aBit, alien = null;
    if (G.probes) {                                       // intercept and resend: the plate then sends the aliens' photon
      const eB = coin(); G.alienBits++;
      const eBit = eB === aB ? aBit : (G.alienBits++, coin());     // in the wrong basis their reading is a coin flip
      alien = { basis: eB, bit: eBit };
      sendB = eB; sendBit = eBit;
    }
    const r = { aB, aBit, bB, bBit, alien, sendHwp: HWP[sendB][sendBit], pol: POL[bB][bBit], ratio: null };
    G.runs.push(r);
    const i = G.runs.length - 1;
    renderStrip(i); renderTape(); drawBench(r, "moving"); renderCounts();
    $("runNow").textContent = `Try ${i + 1}: Alice sends ${STATE[aB][aBit]} (${BASIS[aB]} basis, bit ${aBit})${alien ? (alien.basis !== aB ? `, the aliens measure in ${BASIS[alien.basis]} and resend ${STATE[alien.basis][alien.bit]}` : ", the aliens measure in the same basis and resend it") : ""}; ` +
      `Bob tests for ${STATE[bB][bBit]} (${BASIS[bB]} basis, bit ${bBit}). Motors turning, then counting…`;
    // share of the light Bob's polarizer passes: 1 same state, 0 crossed, 1/2 when they sit at 45° (other basis)
    const T = Math.cos((2 * r.sendHwp - r.pol) * Math.PI / 180) ** 2;
    let reading;
    for (let again = 0; ; again++) {
      reading = await measureAt(r.sendHwp, r.pol);
      // The quED switched how it counts in the middle of the round: a full count in pulse mode (Per pulse unticked),
      // or almost nothing where the light should get through in count mode (Per pulse ticked, or the laser changed).
      // Measure the aligned reading again (it decides the mode) and count this try again.
      const raw = G.mode === "pulse" && looksRaw(reading);
      if ((raw || (G.mode === "counts" && T >= 0.75 && reading.cps["0"] < 0.1 * G.S.reference.cps["0"])) && again < 2) {
        say(raw ? "That reading was a full count, not photons per pulse (Per pulse unticked?): measuring the aligned reading again…"
          : "Detector 0 went almost dark where the light should get through: measuring the aligned reading again…");
        await measureRef(); say(modeLine());
        continue;
      }
      break;
    }
    const c0 = reading.channels["0"] || 0;
    if (G.mode === "pulse") {
      // One photon either clicks or doesn't, and the per-pulse reading shows which: 1 or more is a click.
      // At 45° a single photon gets through half the time, but the reading is an average over the window's
      // pulses cut to a whole number (about half the aligned 1.45, so always 0), so it can't show that coin flip.
      r.pulse = true; r.reading = c0;
      if (T > 0.25 && T < 0.75) {
        r.coin = true; r.click = coin() === 1; G.coins++;
        r.how = `detector 0 read ${fmtR(c0)} per pulse. Bob's polarizer sits at 45° to this photon: one photon gets through half the time, ` +
          "which a per-pulse reading can't show, so a random bit decided";
      } else { r.click = c0 >= 1; r.how = `detector 0 read ${fmtR(c0)} per pulse`; }
    } else {
      r.ratio = reading.cps["0"] / G.S.reference.cps["0"];
      // One photon either clicks or doesn't. Most light through (same state): click. Almost none (crossed): no click.
      // About half (other basis): a single photon would get through half the time, so a random bit decides.
      if (r.ratio >= 0.75) { r.click = true; r.how = "most of the light got through"; }
      else if (r.ratio <= 0.25) { r.click = false; r.how = "almost no light got through"; }
      else { r.coin = true; r.click = coin() === 1; G.coins++; r.how = "about half the light got through, so a random bit decided"; }
      r.how = `${seen(r)}, ${r.how}`;
    }
    r.kept = r.click && aB === bB;
    drawBench(r, "done"); renderStrip(i); renderTape(); renderCounts();
    $("runNow").textContent = `Try ${i + 1}: Alice ${STATE[aB][aBit]}, Bob tests ${STATE[bB][bBit]}: ${r.how}: ` +
      `${r.click ? "detection" : "no detection"}.${r.click ? (r.kept ? " Same basis, so this bit can go into the key." : " But Alice and Bob used different bases, so Bob's bit is a coin flip and can't be used.") : ""}`;
  }

  async function checkForAliens() {
    const kept = G.runs.filter((r) => r.kept);
    const check = kept.slice(0, CHECK_BITS), key = kept.slice(CHECK_BITS, CHECK_BITS + KEY_BITS);
    check.forEach((r) => { r.role = "check"; r.wrong = r.aBit !== r.bBit; });
    key.forEach((r) => { r.role = "key"; });
    renderStrip();
    $("keyPanel").hidden = false;
    $("checkBits").innerHTML = `<span></span>${[1, 2, 3, 4].map((n) => `<span class="head">${n}</span>`).join("")}` +
      row("Alice's check bits", "said out loud", check.map((r) => r.aBit), (i) => (check[i].wrong ? "bad" : ""), false) +
      row("Bob's check bits", "said out loud", check.map((r) => r.bBit), (i) => (check[i].wrong ? "bad" : ""), false);
    const wrong = check.filter((r) => r.wrong).length;
    if (wrong) {
      G.score.caught++; renderScore();

      $("checkMsg").textContent = `Error rate: ${wrong} of ${CHECK_BITS} check bits wrong (${Math.round(100 * wrong / CHECK_BITS)}%). With nobody listening it is about 0%; aliens measuring every photon push it to about 25%. Someone measured the photons on the way.`;
      alienState("caught");
      say("Aliens caught: their probes changed some photons, and the check bits gave them away. Alice and Bob throw this key away and send nothing, so the ships stay hidden. Press New round to try again.", "ok");
      $("sendBits").innerHTML = ""; setPhase("over");
      return;
    }
    $("checkMsg").textContent = `Error rate: 0 of ${CHECK_BITS} check bits wrong (0%), so Alice and Bob trust the other ${KEY_BITS} bits as their secure key.` +
      (G.probes ? " (With probes on, aliens slip past a 4-bit check about 1 time in 3: real systems check hundreds of bits.)" : "");

    await encryptAndSend(key);
  }

  async function encryptAndSend(key) {
    const msg = blockBits(G.meet), aKey = key.map((r) => r.aBit), bKey = key.map((r) => r.bBit);
    const sent = msg.map((b, i) => b ^ aKey[i]);
    // what the aliens can do: they know a key bit only where their probe guessed Alice's basis
    const alienKey = key.map((r) => (r.alien ? r.alien.bit : 0));
    const alienRead = sent.map((b, i) => b ^ alienKey[i]);
    G.bob = { sent, bKey, answer: sent.map((b, i) => b ^ bKey[i]), alienTarget: bitsBlock(alienRead) };
    $("sendBits").innerHTML = head() +
      row("Meeting block", "what Alice wants to say", msg, (i) => (i < 2 ? "c" : "")) +
      row("Alice's secure key", "from the photons", aKey, () => "key") +
      row("Encrypted", "what everyone hears", sent, () => "sent");
    alienState("bomb", G.bob.alienTarget);

    $("bobBits").innerHTML = head() +
      row("Bob receives", "", sent, () => "sent") +
      row("Bob's secure key", "his copy", bKey, () => "key") +
      `<span class="lab">Bob decrypts<small>type 0 or 1</small></span>` +
      [0, 1, 2, 3].map((i) => `<input class="bit${i === 2 ? " gap" : ""}" data-i="${i}" inputmode="numeric" maxlength="1" autocomplete="off" aria-label="Decrypted bit ${i + 1}">`).join("");
    $("bobArea").hidden = false;
    $("keyMsg").textContent = "Your turn, as Bob: where the key has a 1, flip the received bit; where it has a 0, keep it.";
    $("keyMsg").dataset.s = "";
    setPhase("bob");
    const first = $("bobBits").querySelector("input");
    if (first) first.focus();
    say(`Bob has the encrypted block: decrypt it below. The aliens heard ${sent.join("")} too, and their UFO is lining up over the block they'll bomb.`);
  }

  // Bob's typing: 0/1 moves to the next box, Backspace goes back, Enter checks
  $("bobBits").addEventListener("keydown", (e) => {
    const b = e.target.closest("input.bit");
    if (!b || e.metaKey || e.ctrlKey || e.altKey) return;
    const i = +b.dataset.i, boxes = [...$("bobBits").querySelectorAll("input.bit")];
    if (e.key === "0" || e.key === "1") { e.preventDefault(); b.value = e.key; b.classList.remove("bad"); if (boxes[i + 1]) boxes[i + 1].focus(); }
    else if (e.key === "Backspace") { e.preventDefault(); if (!b.value && boxes[i - 1]) { boxes[i - 1].value = ""; boxes[i - 1].focus(); } else b.value = ""; }
    else if (e.key === "Enter") { e.preventDefault(); bobGo(); }
    else if (e.key.length === 1) { e.preventDefault(); $("keyMsg").textContent = "Only 0 or 1."; }
  });
  $("bobBits").addEventListener("input", (e) => {
    const b = e.target.closest("input.bit");
    if (!b) return;
    const v = b.value.replace(/[^01]/g, "").slice(-1);
    b.value = v;
    const boxes = [...$("bobBits").querySelectorAll("input.bit")], i = +b.dataset.i;
    if (v && boxes[i + 1]) boxes[i + 1].focus();
  });
  function bobGo() {
    if (G.phase !== "bob" || !G.bob) return;
    const boxes = [...$("bobBits").querySelectorAll("input.bit")];
    const typed = boxes.map((b) => b.value);
    if (typed.some((v) => v === "")) { $("keyMsg").textContent = "Fill in all 4 bits first."; return; }
    let wrong = 0;
    boxes.forEach((b, i) => { const bad = +typed[i] !== G.bob.answer[i]; b.classList.toggle("bad", bad); if (bad) wrong++; });
    if (wrong) { $("keyMsg").textContent = `${4 - wrong} of 4 right. Where Bob's key has a 1, the bit flips; where it has a 0, it stays the same.`; $("keyMsg").dataset.s = "bad"; return; }
    boxes.forEach((b) => { b.readOnly = true; });
    resolve(bitsBlock(G.bob.answer));
  }
  $("bobGo").addEventListener("click", bobGo);
  $("bobHint").addEventListener("click", () => {
    if (G.phase !== "bob" || !G.bob) return;
    const boxes = [...$("bobBits").querySelectorAll("input.bit")];
    const i = boxes.findIndex((b, j) => b.value === "" || +b.value !== G.bob.answer[j]);
    if (i < 0) { $("keyMsg").textContent = "All 4 are right: press Bob, sail there."; return; }
    boxes[i].value = String(G.bob.answer[i]); boxes[i].classList.remove("bad");
    $("keyMsg").textContent = `Bit ${i + 1}: received ${G.bob.sent[i]}, key ${G.bob.bKey[i]}: ${G.bob.bKey[i] ? "the key is 1, so it flips" : "the key is 0, so it stays"}: ${G.bob.answer[i]}.`;
    $("keyMsg").dataset.s = "";
  });

  async function resolve(bobBlock) {
    setPhase("over");
    G.ships.a = G.meet; G.ships.b = bobBlock; placeShips();
    await sleep(1200);
    const target = G.bob.alienTarget;
    bomb(target);
    await sleep(700);
    if (target === G.meet) {
      G.score.hit++;
      $("shipA").classList.add("sunk"); if (bobBlock === G.meet) $("shipB").classList.add("sunk");
      say(G.bob.plain ? "Hit! The message went out as plain bits, so the aliens read the meeting block and bombed it." : G.probes ? "Hit! The aliens weren't caught, and what their probes learned about the key led them to the meeting block." :
        "Hit! By pure luck the aliens' guess landed on the meeting block: with a 4-bit message that happens about 1 time in 16.", "bad");

    } else if (bobBlock === G.meet) {
      G.score.met++;
      if (G.score.met >= GOAL) setTimeout(() => { $("victory").hidden = false; $("playAgain").focus(); }, 1800);
      say(`Alice and Bob meet at ${blockName(G.meet)} and exchange resources (${Math.min(G.score.met, GOAL)} of ${GOAL}). The aliens bombed ${blockName(target)} and missed: without the key, the encrypted bits told them nothing.`, "ok");

    } else {
      say(`Bob sailed to ${blockName(bobBlock)}, but Alice is at ${blockName(G.meet)}. The aliens' probes put errors into the key that the check didn't catch.`, "bad");

    }
    renderScore();
    $("keyMsg").textContent = "";
  }
  function bomb(i) {
    cellsEl.querySelectorAll(".cell").forEach((c) => c.toggleAttribute("data-target", +c.dataset.i === i));
    const b = $("boom");
    place(b, i); b.classList.remove("on"); void b.offsetWidth; b.classList.add("on");
  }

  async function sendPlain() {

    const msg = blockBits(G.meet);
    G.bob = { sent: msg, bKey: [0, 0, 0, 0], answer: msg, alienTarget: G.meet, plain: true };
    $("keyPanel").hidden = false; $("checkBits").innerHTML = ""; $("checkMsg").textContent = "";
    $("sendBits").innerHTML = head() + row("Meeting block", "sent as it is", msg, (i) => (i < 2 ? "c" : "")) + row("What everyone hears", "", msg, () => "sent");
    $("bobArea").hidden = true;
    alienState("bomb", G.meet);
    say("Sent without a key: the aliens read it just as easily as Bob does.");

    await resolve(G.meet);
  }

  $("goQuantum").addEventListener("click", () => startRound(true));
  $("goPlain").addEventListener("click", () => startRound(false));
  $("newRound").addEventListener("click", () => { newRound(); });
  // ------------------------------------------------------------------ the question before the first quantum round
  function askGuess() {
    if (!$("guessBox").hidden) return;                    // already asking (the player picked another block)
    $("guessBox").hidden = false; $("guessBox").dataset.s = ""; $("guessQ").hidden = false; $("guessAns").hidden = true; $("guessHint").textContent = ""; $("guessIn").value = "";
    $("guessIn").focus();
  }
  function lockGuess() {
    const v = Number($("guessIn").value);
    if (!Number.isInteger(v) || v < 1 || v > 100000) { $("guessHint").textContent = "Type a whole number of random bits, like 20."; return; }
    G.guess = v;
    const right = v === 16 * KEY_BITS;                   // 64: green if right, red if not
    $("guessBox").dataset.s = right ? "right" : "wrong";
    $("guessYour").textContent = right ? `Correct: ${fmtN(v)}.` : `Not quite: you guessed ${fmtN(v)}.`;
    $("guessQ").hidden = true; $("guessAns").hidden = false;
    G.guessDone = true; controls(); $("goQuantum").focus();
    say("Press Make a quantum key and send.");
  }
  $("guessGo").addEventListener("click", lockGuess);
  $("guessIn").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); lockGuess(); } });
  $("probes").addEventListener("change", () => { G.probes = $("probes").checked; if (!G.busy) drawBench(null); });

  $("introGo").addEventListener("click", () => { $("intro").hidden = true; if (G.phase === "intro") { setPhase("pick"); } });
  $("storyBtn").addEventListener("click", () => { $("intro").hidden = false; $("introGo").textContent = G.phase === "intro" ? "Choose where to meet" : "Back to the game"; $("introGo").focus(); });
  $("playAgain").addEventListener("click", () => { G.score = { met: 0, hit: 0, caught: 0 }; renderScore(); $("victory").hidden = true; newRound(); });

  buildBoard(); newRound(); renderScore();
  setPhase("intro"); $("introGo").focus();
  setInterval(() => { controls(); markCells(); }, 500);
  if (location.protocol !== "file:") poll(); else renderStatus();
})();

// Opened inside the bench page (battleship.html#embed): hide the top band (the bench page has its own) and tell the
// page how tall the game is, so its frame fits the game without a scroll bar of its own.
if (location.hash === "#embed") {
  document.body.classList.add("embedded");
  const tell = () => {
    const main = document.querySelector("main");
    const h = main ? main.offsetTop + main.offsetHeight + 24 : document.body.scrollHeight;
    try { parent.postMessage({ bs84Height: h }, "*"); } catch (e) { /* not in a frame after all */ }
  };
  new ResizeObserver(tell).observe(document.body);
  window.addEventListener("load", tell);
  tell();
}
