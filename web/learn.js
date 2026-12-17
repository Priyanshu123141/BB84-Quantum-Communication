// The Introduction pop-up (it opens every time the page does), the i boxes next to the half-wave plate and the
// polarizer (they open while the pointer is over the i, or with a tap on a touch screen), and the
// "How does encryption work?" button that opens Find the key.
"use strict";
window.Learn = (() => {
  const $ = (id) => document.getElementById(id);
  const r2 = (v) => Math.round(v * 100) / 100;
  const deg = (v) => `${r2(v)}°`;
  const mod = (a, n) => ((a % n) + n) % n;
  const fold = (a) => mod(a + 90, 180) - 90;                 // any angle -> -90..90
  const rad = (d) => (d * Math.PI) / 180;
  const pct = (p) => `${Math.round(p * 100)}%`;
  const tone = (p) => (p > 0.97 ? "all" : p < 0.03 ? "none" : "some");
  const NAMES = { 0: "H", 45: "D", 90: "V", 135: "A" };
  const named = (a) => { const m = r2(mod(a, 180)); return NAMES[m] != null ? `${deg(m)} (${NAMES[m]})` : deg(m); };
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ------------------------------------------------------------------ little drawings
  // A polarization seen face-on, looking down the beam: angles counterclockwise from horizontal.
  const f1 = (v) => v.toFixed(1);
  const P = (cx, cy, r, a) => [cx + r * Math.cos(rad(a)), cy - r * Math.sin(rad(a))];
  const line = (a, b, cls, extra = "") => `<line x1="${f1(a[0])}" y1="${f1(a[1])}" x2="${f1(b[0])}" y2="${f1(b[1])}" class="${cls}" ${extra}/>`;
  const arrow = (cx, cy, r, a, c) => line(P(cx, cy, -r, a), P(cx, cy, r, a), `arr ${c}`, `marker-start="url(#ah-${c})" marker-end="url(#ah-${c})"`);
  function arc(cx, cy, r, a0, a1, cls) {                      // from angle a0 to a1, the short way
    if (Math.abs(a1 - a0) < 0.5) return "";
    if (a1 < a0) [a0, a1] = [a1, a0];
    const s = P(cx, cy, r, a0), e = P(cx, cy, r, a1);
    return `<path d="M${f1(s[0])} ${f1(s[1])} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 0 ${f1(e[0])} ${f1(e[1])}" class="${cls}"/>`;
  }
  const text = (xy, s, cls = "", anchor = "middle") => `<text x="${f1(xy[0])}" y="${f1(xy[1])}" text-anchor="${anchor}" class="${cls}">${s}</text>`;
  const C = 100, R = 86;                                     // the dials are 200 × 200
  const face = () => `<circle cx="${C}" cy="${C}" r="${R}" class="face"/>` + line([C - R, C], [C + R, C], "grid") + line([C, C - R], [C, C + R], "grid");

  // the half-wave plate: in at 0°, the plate's axis at θ, out at 2θ
  function drawPlate(svg, plate) {
    const t = fold(plate), out = 2 * t;
    let s = face() + line(P(C, C, -R, t), P(C, C, R, t), "axis-v");
    s += arc(C, C, 30, 0, t, "arc") + arc(C, C, 30, t, out, "arc");
    if (Math.abs(t) > 6) { s += text(P(C, C, 40, t / 2), "θ", "ang") + text(P(C, C, 40, t * 1.5), "θ", "ang"); }
    s += arrow(C, C, 64, 0, "g") + arrow(C, C, 64, out, "v");
    s += text([C + R - 2, C + 16], "in", "lab g", "end");
    const o = P(C, C, 78, out + (Math.abs(out) < 8 ? 12 : 0));
    s += text([o[0], o[1] + 4], "out", "lab v");
    const ax = P(C, C, R + 2, t + (t >= 0 ? -9 : 9));
    s += text([ax[0], ax[1] + 4], "axis", "lab axv", t >= 0 ? "end" : "end");
    svg.innerHTML = s;
  }

  // the polarizer: its axis, the photon at some angle to it, and the photon's shadow on the axis (cos θ long)
  function drawPolarizer(svg, photon, axis) {
    const th = fold(photon - axis), L = 66, c = Math.cos(rad(th));
    let s = face() + line(P(C, C, -R, axis), P(C, C, R, axis), "slit");
    s += arc(C, C, 26, axis, axis + th, "arc");
    s += line(P(C, C, L, axis + th), P(C, C, L * c, axis), "drop") + line(P(C, C, -L, axis + th), P(C, C, -L * c, axis), "drop");
    if (Math.abs(c) > 0.02) s += line(P(C, C, -L * c, axis), P(C, C, L * c, axis), "shadow");
    s += arrow(C, C, L, axis + th, "v");
    const lab = P(C, C, R - 4, axis + (th >= 0 ? -10 : 10));
    s += text([lab[0], lab[1] + 4], "axis", "lab k", "end");
    svg.innerHTML = s;
  }

  // page 1: the bench in a row, with the photon's polarization in a circle between each part (plate 22.5°, polarizer 0°)
  function drawBench(svg) {
    const y = 72, bubble = (x, a, c, top) => `<circle cx="${x}" cy="${y}" r="23" class="bub"/>` + arrow(x, y, 16, a, c) + text([x, y - 31], top, "lab");
    let s = line([92, y], [508, y], "beam");
    s += `<rect x="12" y="52" width="80" height="40" class="box"/>` + text([52, 112], "Laser", "lab");
    s += `<rect x="211" y="38" width="10" height="68" class="hwp"/>` + text([216, 126], "Half-wave plate", "lab") + text([216, 142], "Alice · 22.5°", "lab sm v");
    s += `<rect x="371" y="38" width="10" height="68" class="pol"/>` + text([376, 126], "Polarizer", "lab") + text([376, 142], "Bob · 0°", "lab sm b");
    s += `<rect x="508" y="52" width="76" height="40" class="box"/>` + text([546, 112], "Detector", "lab");
    s += bubble(150, 0, "g", "0°") + bubble(298, 45, "v", "45°") + bubble(452, 0, "v", "0°, half the time");
    s += text([546, 77], "click?", "lab inv");
    svg.innerHTML = s;
  }

  // ------------------------------------------------------------------ the pop-up
  const dlg = $("intro"), pages = [...dlg.querySelectorAll(".intro-page")], N = pages.length;
  let page = 1;
  function go(p) {
    page = Math.max(1, Math.min(N, p));
    pages.forEach((el) => { el.hidden = Number(el.dataset.p) !== page; });
    $("introStep").textContent = `${page} of ${N}`;
    $("introBack").hidden = page === 1;
    $("introNext").textContent = page === N ? "Start" : "Next";
    dlg.scrollTop = 0;
  }
  function open() {
    go(1);
    if (dlg.open) return;
    try { dlg.showModal(); } catch (e) { dlg.setAttribute("open", ""); }
    $("introNext").focus();
  }
  function close() { try { dlg.close(); } catch (e) { dlg.removeAttribute("open"); } }
  $("introNext").addEventListener("click", () => (page < N ? go(page + 1) : close()));
  $("introBack").addEventListener("click", () => go(page - 1));
  $("introX").addEventListener("click", close);
  $("introOpen").addEventListener("click", open);
  dlg.addEventListener("keydown", (e) => {
    if (e.target.matches("input")) return;
    if (e.key === "ArrowRight" && page < N) go(page + 1);
    if (e.key === "ArrowLeft" && page > 1) go(page - 1);
  });

  drawBench($("introBench"));
  // the Introduction opens when the page does, but not when coming back from BattleShip 84 ("Back to the bench" adds #back)
  if (location.hash === "#back") { try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {} }
  else open();

  // ------------------------------------------------------------------ the i boxes, drawn for the angles set right now
  const now = { hwp: 0, pol: 0 };
  function paintInfo() {
    const photon = 2 * now.hwp, th = Math.abs(fold(photon - now.pol)), p = Math.cos(rad(th)) ** 2;
    if (!$("hwpInfo").hidden) {
      drawPlate($("hwpInfoSvg"), now.hwp);
      $("hwpInfoNow").innerHTML = `Right now: plate at ${deg(now.hwp)}, so the photon leaves at <b>${named(photon)}</b>.`;
    }
    if (!$("polInfo").hidden) {
      drawPolarizer($("polInfoSvg"), photon, now.pol);
      $("polInfoNow").dataset.s = tone(p);
      $("polInfoNow").innerHTML = `Right now: the photon is at ${named(photon)} and the polarizer at ${named(now.pol)}, ${deg(th)} apart, so the chance is <b>${pct(p)}</b>.`;
    }
  }
  const canHover = matchMedia("(hover: hover)").matches;
  document.querySelectorAll(".info-wrap").forEach((wrap) => {
    const b = wrap.querySelector("button.info"), box = $(b.getAttribute("aria-controls"));
    let timer = 0;
    const show = () => {
      clearTimeout(timer);
      if (!box.hidden) return;
      document.querySelectorAll(".info-box").forEach((o) => { if (o !== box && !o.hidden) hideBox(o); });
      box.hidden = false; b.setAttribute("aria-expanded", "true");
      paintInfo(); fit(box);
    };
    const hide = (later) => { clearTimeout(timer); timer = setTimeout(() => hideBox(box), later ? 140 : 0); };
    if (canHover) {
      wrap.addEventListener("mouseenter", show);
      wrap.addEventListener("mouseleave", () => hide(true));      // the box is inside the wrap, so moving onto it keeps it open
    }
    b.addEventListener("focus", () => { if (b.matches(":focus-visible")) show(); });   // keyboard focus; a tap is handled by click
    b.addEventListener("blur", () => { if (!wrap.matches(":hover")) hide(true); });
    b.addEventListener("click", () => { if (canHover) show(); else if (box.hidden) show(); else hide(false); });
  });
  function hideBox(box) {
    box.hidden = true; box.style.left = "";
    const b = document.querySelector(`[aria-controls="${box.id}"]`); if (b) b.setAttribute("aria-expanded", "false");
  }
  // keep the box on the screen: slide it left if it would run off the right edge
  function fit(box) {
    box.style.left = "";
    const r = box.getBoundingClientRect(), over = r.right - (document.documentElement.clientWidth - 12);
    if (over > 0) box.style.left = `${Math.round(box.offsetLeft - over)}px`;
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") document.querySelectorAll(".info-box").forEach((o) => { if (!o.hidden) hideBox(o); }); });
  document.addEventListener("pointerdown", (e) => { if (!e.target.closest(".info-wrap")) document.querySelectorAll(".info-box").forEach((o) => { if (!o.hidden) hideBox(o); }); });
  function setAngles(hwp, pol) {
    if (hwp === now.hwp && pol === now.pol) return;
    now.hwp = hwp; now.pol = pol; paintInfo();
  }

  // ------------------------------------------------------------------ "How does encryption work?" opens and closes Find the key
  $("encBtn").addEventListener("click", () => {
    const g = $("game"), open = g.hidden;
    g.hidden = !open;
    $("encBtn").setAttribute("aria-expanded", String(open));
    if (open) {
      g.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
      $("gameH").focus({ preventScroll: true });
    }
  });

  // ------------------------------------------------------------------ BattleShip 84, opened in the page under its button
  // (the game runs in its own frame, battleship.html#embed, which tells this page how tall it is)
  $("playBtn").addEventListener("click", () => {
    const wrap = $("bsWrap"), frame = $("bsFrame"), open = wrap.hidden;
    wrap.hidden = !open;
    $("playBtn").setAttribute("aria-expanded", String(open));
    $("playBtn").textContent = open ? "Close the game" : "Play Game";
    if (open) {
      if (!frame.getAttribute("src")) frame.setAttribute("src", "battleship.html#embed");
      wrap.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    }
  });
  window.addEventListener("message", (e) => {
    const frame = $("bsFrame");
    if (!frame || e.source !== frame.contentWindow || !e.data || typeof e.data.bs84Height !== "number") return;
    frame.style.height = `${Math.round(Math.max(420, Math.min(8000, e.data.bs84Height)))}px`;
  });

  return { setAngles, open };
})();
