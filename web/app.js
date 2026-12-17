// quED Live Bench: the page. It talks only to server.py, which talks to the quED.
"use strict";

const $ = (id) => document.getElementById(id);
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const round2 = (v) => Math.round(v * 100) / 100;
const fmtDeg = (v) => String(round2(v));
const deg = (v) => fmtDeg(v) + "°";
const fmtN = (n) => Math.round(n).toLocaleString("en-US");
const fmtRate = (v) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });   // counts/s with decimals
// counts in one counting window: whole numbers as they are, averages (the aligned reading) to two decimals
const fmtCount = (v) => (Math.abs(v - Math.round(v)) < 1e-9 ? fmtN(v) : v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const perWin = (ms) => `counts / ${fmtWin(ms || 1000)}`;
const fmt2 = (v) => (Math.round(v * 100) / 100).toFixed(2);
const fmtSec = (x) => (x < 90 ? `${Math.round(x)} s` : `${(x / 60).toFixed(1)} min`);
const fmtWin = (ms) => (ms % 1000 === 0 ? `${ms / 1000} s` : `${round2(ms / 1000)} s`);
const mod = (a, n) => ((a % n) + n) % n;
const fold = (a) => mod(a + 90, 180) - 90;                            // any angle -> -90..90
const cos2 = (d) => Math.cos((d * Math.PI) / 180) ** 2;
const SERVER_VERSION = "2026-12-09.1";                                // must match server.py; if not, the server needs a restart

// The four BB84 polarizations. Alice's photon leaves at twice the half-wave plate angle.
const STATES = [
  { a: 0, name: "H", basis: "+", bit: 0 },
  { a: 90, name: "V", basis: "+", bit: 1 },
  { a: 45, name: "+45°", basis: "×", bit: 0 },
  { a: 135, name: "−45°", basis: "×", bit: 1 },
];
const bb84 = (angle) => STATES.find((s) => Math.abs(fold(mod(angle, 180) - s.a)) < 0.5) || null;

// What a pair of angles means: Alice's photon, Bob's polarizer, and how many photons should get through.
function relation(hwp, pol) {
  const photon = mod(2 * hwp, 180), d = Math.abs(fold(2 * hwp - pol)), p = cos2(d);
  const A = bb84(photon), B = bb84(pol);
  let kind, text;
  if (A && B && A.basis !== B.basis) {
    kind = "basis"; text = "Different basis: the photon is at 45° to Bob's polarizer, so each photon is a coin flip and about half get through.";
  } else if (A && B && A.bit === B.bit) {
    kind = "same"; text = "Same basis, same bit: the photon lines up with Bob's polarizer, so almost every photon gets through.";
  } else if (A && B) {
    kind = "cross"; text = "Same basis, different bit: the photon is crossed with Bob's polarizer, so almost none get through.";
  } else {
    kind = "other"; text = `The photon is ${deg(d)} from Bob's polarizer, so cos²(${deg(d)}) = ${fmt2(p)} of the photons should get through.`;
  }
  return { photon, d, p, A, B, kind, text };
}
const stateName = (s, angle) => (s ? `${s.name} · ${s.basis} basis, bit ${s.bit}` : `${deg(mod(angle, 180))} · not a BB84 state`);

let S = null;                                                         // latest snapshot from the server
const ui = { sent: { hwp: null, pol: null }, filled: false, serverDown: false, intBusy: null, intErr: "", intShown: null, startInt: false };
const START_INT_MS = 100;                         // every time the page opens, the counting time starts at 100 ms

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText || "request failed");
  return j;
}

// ====================================================================== the 3D bench (Blender model)
const bench = (() => {
  const stage = $("stage"), canvas = $("gl"), msg = $("stageMsg"), labelBox = $("labels");
  if (typeof THREE === "undefined" || !THREE.GLTFLoader || !THREE.OrbitControls || !THREE.RoomEnvironment) {
    // three.js didn't arrive: lose only the 3D view, never the rest of the page
    const off = () => {};
    return { init() { msg.textContent = "The 3D bench couldn't load (three.js didn't arrive). The angles and the count rate still work."; }, setTarget: off, setDetector: off };
  }
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  let renderer, scene, camera, controls, needs = true;
  const rotor = {}, zeroQ = {}, cur = { hwp: 0, pol: 0 }, anim = {};
  let labels = [];
  const det = { mat: null, light: null, halo: null, level: 0, target: 0 };   // the detector: a small rectangle that lights up
  let beamOut = null;                                                         // the part of the laser beam after Bob's polarizer
  // fallback beam points (metres) from the Blender script's SETUP block, in case a part is renamed
  const pts = { exit: V(-0.043, 0.057, -0.082), mirror: V(0.078, 0.057, -0.11), hwp: V(0.04, 0.057, -0.0453),
    pol: V(0.0072, 0.057, 0.0108), coupler: V(-0.0308, 0.057, 0.0754), laser: V(-0.128, 0.09, -0.07) };

  function init() {
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    } catch (e) {
      msg.textContent = "This browser can't draw 3D (WebGL is off). Everything else on the page still works.";
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0xffffff, 0);
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    scene = new THREE.Scene();
    scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new THREE.RoomEnvironment(), 0.04).texture;
    camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.01, 20);
    camera.zoom = 1.15;                                   // 15% closer than the plain framing

    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(-0.35, 0.9, 0.45);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -0.4, right: 0.4, top: 0.4, bottom: -0.4, near: 0.1, far: 2.5 });
    key.shadow.bias = -0.0004; key.shadow.normalBias = 0.002;
    scene.add(key, new THREE.HemisphereLight(0xffffff, 0x3a404c, 0.35));

    // invisible floor that only catches the bench's shadow, so it sits on the white page
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.ShadowMaterial({ opacity: 0.16 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -0.0005; floor.receiveShadow = true;
    scene.add(floor);

    controls = new THREE.OrbitControls(camera, canvas);
    controls.enableDamping = true; controls.dampingFactor = 0.08;
    controls.enableZoom = false; controls.enablePan = false;      // drag turns the bench; nothing else
    controls.maxPolarAngle = Math.PI * 0.46;
    controls.addEventListener("change", () => { needs = true; });
    $("resetView").addEventListener("click", resetView);
    resetView();

    new ResizeObserver(resize).observe(stage);
    resize();
    const failed = () => { msg.textContent = "Couldn't load models/qued_bench.glb. The angles and count rates still work."; };
    if (window.QUED_GLB_B64) {
      // the copy that runs inside Claude gets the model from a script (models/qued_bench.js), since it can't serve .glb files;
      // its textures then load as plain images, which that page's frame allows
      const bin = Uint8Array.from(atob(window.QUED_GLB_B64), (ch) => ch.charCodeAt(0)).buffer;
      const cib = window.createImageBitmap;
      try { window.createImageBitmap = undefined; new THREE.GLTFLoader().parse(bin, "", loaded, failed); }
      catch (e) { failed(); }
      finally { window.createImageBitmap = cib; }
    } else {
      new THREE.GLTFLoader().load("models/qued_bench.glb", loaded,
        (e) => { if (e.total) msg.textContent = `Loading the bench model… ${Math.round((e.loaded / e.total) * 100)}%`; },
        failed);
    }
    requestAnimationFrame(loop);
  }

  function resetView() {                                // from the front, looking down at about 58°: the whole board in view
    camera.position.set(0.0, 0.69, 0.40);
    controls.target.set(0.0, 0.03, -0.01);
    controls.update(); needs = true;
  }

  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = w / h < 1.25 ? 40 : 30;                 // a wider lens only for tall, phone-shaped frames
    camera.updateProjectionMatrix();
    stage.classList.toggle("narrow", w < 560);
    needs = true;
  }

  function byName(root, test) {
    let hit = null;
    root.traverse((o) => { if (!hit && test(o.name || "")) hit = o; });
    return hit;
  }
  const wpos = (o) => o.getWorldPosition(new THREE.Vector3());

  function loaded(gltf) {
    const m = gltf.scene;
    m.traverse((o) => {
      if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
      if (/^(Beam_to_mirror|Arm_\d_beam)/.test(o.name)) o.visible = false;   // the red guide beams; we draw our own
      // parts BB84 doesn't use (the random-number arm) and all cables, in case a full Blender export is dropped in
      if (/^(Mirror_2|Stage_3|Fiber_coupler_2|Fiber_[12]_\(|Motor_cable|Laser_cable|Plug_screw|Cable_plug)/.test(o.name)) o.visible = false;
      if (/^Label_QUED/.test(o.name)) o.visible = false;                         // the "QUED #1" tag on the board
    });
    scene.add(m);
    m.updateMatrixWorld(true);

    // spread the optics out along the beam so the half-wave plate and the polarizer don't touch
    const top = (re) => m.children.find((o) => re.test(o.name));
    const stageHwp = top(/^Stage_1/), stagePol = top(/^Stage_2/), coupler0 = top(/^Fiber_coupler_1/), mirror0 = top(/^Mirror_1$/);
    if (mirror0 && coupler0) {
      const u = wpos(coupler0).sub(wpos(mirror0)).setY(0).normalize();
      if (stageHwp) stageHwp.position.addScaledVector(u, -0.010);   // 1 cm back toward the mirror
      if (stagePol) stagePol.position.addScaledVector(u, 0.025);    // 2.5 cm on toward the detector
      coupler0.position.addScaledVector(u, 0.013);                  // the detector goes where the fiber coupler was, a little further on
      coupler0.visible = false;                                     // the fiber coupler itself isn't shown
      m.updateMatrixWorld(true);
    }
    // the printed tapes on the two housings: the white label boxes go there instead
    const tapeAt = (stg) => {
      const t = stg && byName(stg, (n) => /_tape$/.test(n));
      if (!t) return null;
      t.visible = false;
      return wpos(t);
    };
    const hwpTape = tapeAt(stageHwp), polTape = tapeAt(stagePol);

    rotor.hwp = m.getObjectByName("Rotor_HWP_Alice");
    rotor.pol = m.getObjectByName("Rotor_Polarizer2_Bob");
    for (const k of ["hwp", "pol"]) if (rotor[k]) zeroQ[k] = rotor[k].quaternion.clone();
    const mirror = byName(m, (n) => n === "Mirror_1"), mid = byName(m, (n) => n === "Beam_to_mirror_1");
    const coupler = byName(m, (n) => n.startsWith("Fiber_coupler_1")), laser = byName(m, (n) => n === "Laser_module");
    if (mirror) pts.mirror = wpos(mirror);
    if (mirror && mid) pts.exit = wpos(mid).multiplyScalar(2).sub(pts.mirror);
    if (rotor.hwp) pts.hwp = wpos(rotor.hwp);
    if (rotor.pol) pts.pol = wpos(rotor.pol);
    if (coupler) pts.coupler = wpos(coupler);
    if (laser) pts.laser = wpos(laser).add(V(0, 0.09, 0));


    // the detector: a small rectangle where the fiber coupler was, across the beam
    const beam = pts.coupler.clone().sub(pts.mirror).setY(0).normalize();
    const detAt = pts.coupler.clone().addScaledVector(beam, 0.047);         // a few cm past the polarizer's motor, so the beam can be seen reaching it
    const lamp = makeDetector(detAt.clone().setY(0.015), beam);

    // the laser beam (drawn red so it can be seen): out of the laser, off the mirror, through Alice, through Bob, to the detector
    const red = new THREE.Color("#e8322b");
    [[pts.exit, pts.mirror], [pts.mirror, pts.hwp], [pts.hwp, pts.pol]].forEach(([a, b]) => beamSegment(a, b, red, 1));
    beamOut = beamSegment(pts.pol, detAt.clone().addScaledVector(beam, -0.0035), red, 1);   // stops at the detector's face
    updateBeam();

    labels = [
      { at: pts.laser, html: () => "<b>Laser</b>" },
      { at: hwpTape || pts.hwp.clone().add(V(0, 0.022, 0)), center: true, cls: "a", html: () => `<b class="l">Half-wave plate · Alice · </b><b class="s">Alice </b><i>${deg(cur.hwp)}</i>` },
      { at: polTape || pts.pol.clone().add(V(0, 0.022, 0)), center: true, cls: "b", html: () => `<b class="l">Polarizer · Bob · </b><b class="s">Bob </b><i>${deg(cur.pol)}</i>` },
      { at: lamp.top, html: () => `<b class="l">Detector · APD 0</b><b class="s">Detector</b>` },
    ];
    labelBox.innerHTML = labels.map((l) => `<span class="${l.cls || ""}"></span>`).join("");
    labels.forEach((l, i) => { l.el = labelBox.children[i]; l.last = ""; });
    for (const k of ["hwp", "pol"]) apply(k);
    msg.hidden = true; needs = true;
    window.__benchReady = true;
  }

  // a small rectangle on a post, standing across the beam; it lights up whenever APD 0 counts anything
  function makeDetector(base, beam) {
    const g = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: new THREE.Color("#1c2028").convertSRGBToLinear(), roughness: 0.55, metalness: 0.25 });
    const add = (geo, mat, y) => { const o = new THREE.Mesh(geo, mat); o.position.y = y; o.castShadow = o.receiveShadow = true; g.add(o); return o; };
    add(new THREE.BoxGeometry(0.024, 0.004, 0.018), dark, 0.002);                    // foot
    add(new THREE.CylinderGeometry(0.003, 0.003, 0.028, 16), dark, 0.018);            // post, up to beam height
    det.mat = new THREE.MeshStandardMaterial({ color: new THREE.Color("#2a303b").convertSRGBToLinear(), roughness: 0.4, metalness: 0.1,
      emissive: new THREE.Color("#3ee89c").convertSRGBToLinear(), emissiveIntensity: 0 });
    const plate = add(new THREE.BoxGeometry(0.036, 0.024, 0.006), det.mat, 0.042);     // the rectangle: 36 × 24 mm, centred on the beam
    plate.castShadow = false;
    // a soft green haze around it when it's lit (normal blending, so it shows on the white page)
    const hc = document.createElement("canvas"); hc.width = hc.height = 128;
    const hx = hc.getContext("2d"), grd = hx.createRadialGradient(64, 64, 8, 64, 64, 64);
    grd.addColorStop(0, "rgba(62,232,156,0.55)"); grd.addColorStop(1, "rgba(62,232,156,0)");
    hx.fillStyle = grd; hx.fillRect(0, 0, 128, 128);
    det.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(hc), transparent: true, opacity: 0, depthWrite: false }));
    det.halo.scale.set(0.06, 0.06, 1); det.halo.position.y = 0.042; g.add(det.halo);
    det.light = new THREE.PointLight(new THREE.Color("#3ee89c"), 0, 0.16, 2); det.light.position.y = 0.042; g.add(det.light);
    g.position.copy(base);
    g.rotation.y = Math.atan2(beam.x, beam.z);                                    // its face looks back along the beam
    scene.add(g); g.updateMatrixWorld(true);
    paintDetector();
    return { top: g.localToWorld(V(0, 0.058, 0)) };
  }

  // one straight piece of beam: a thin bright core inside a faint wider glow
  function beamSegment(a, b, color, opacity) {
    const dir = b.clone().sub(a), len = dir.length(), mid = a.clone().add(b).multiplyScalar(0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir.normalize());
    const piece = (r, op) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 12, 1, true),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, depthWrite: op >= 1, toneMapped: false }));
      m.position.copy(mid); m.quaternion.copy(q); m.userData.base = op; scene.add(m); return m;
    };
    return [piece(0.0011, opacity), piece(0.0032, 0.22 * opacity)];
  }

  // after Bob's polarizer the beam keeps cos²(photon − polarizer) of its light: all of it when the angles match,
  // half in the other basis, none when they're crossed (then it stops at Bob)
  function updateBeam() {
    if (!beamOut) return;
    const p = Math.cos(THREE.MathUtils.degToRad(2 * cur.hwp - cur.pol)) ** 2;
    for (const m of beamOut) {
      m.visible = p > 0.03;
      m.material.opacity = m.userData.base * p;
      m.material.depthWrite = false;
    }
  }

  function paintDetector() {
    if (!det.mat) return;
    const lv = det.level;
    det.mat.emissiveIntensity = 1.6 * lv;
    det.mat.color.set("#2a303b").lerp(new THREE.Color("#c9ffe6"), lv).convertSRGBToLinear();
    det.light.intensity = 1.2 * lv;
    det.halo.material.opacity = lv;
  }

  // called with every new reading: lit when APD 0 counted anything in the last window, dark when it counted 0
  function setDetector(on) {
    det.target = on ? 1 : 0;
    needs = true;
  }

  function apply(k) {
    if (!rotor[k]) return;
    rotor[k].quaternion.copy(zeroQ[k]);
    rotor[k].rotateY(THREE.MathUtils.degToRad(cur[k]));
  }

  // turn an optic smoothly to a new angle, the way the motor does
  function setTarget(k, a) {
    if (a == null || !Number.isFinite(a)) return;
    if (anim[k] && anim[k].to === a) return;
    if (!anim[k] && cur[k] === a) return;
    const d = Math.abs(a - cur[k]);
    anim[k] = { from: cur[k], to: a, t0: performance.now(), dur: reduceMotion ? 0 : Math.min(1600, Math.max(350, d * 12)) };
    needs = true;
  }

  function loop(now) {
    requestAnimationFrame(loop);
    let active = controls.update();
    for (const k of ["hwp", "pol"]) {
      const a = anim[k];
      if (!a) continue;
      const f = a.dur ? Math.min(1, (now - a.t0) / a.dur) : 1;
      const e = f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2;
      cur[k] = a.from + (a.to - a.from) * e;
      if (f >= 1) { cur[k] = a.to; delete anim[k]; }
      apply(k); updateBeam(); active = true;
    }
    if (det.mat && det.level !== det.target) {
      const d = det.target - det.level;
      det.level = Math.abs(d) < 0.02 ? det.target : det.level + d * 0.35;   // a quick fade, not a jump
      paintDetector(); active = true;
    }
    if (!needs && !active) return;
    needs = false;
    renderer.render(scene, camera);
    placeLabels();
  }

  function placeLabels() {
    if (!labels.length) return;
    const w = stage.clientWidth, h = stage.clientHeight;
    for (const l of labels) {
      const html = l.html();
      if (html !== l.last) { l.el.innerHTML = html; l.last = html; }
      const v = l.at.clone().project(camera);
      if (v.z > 1 || Math.abs(v.x) > 1.2 || Math.abs(v.y) > 1.2) { l.el.style.visibility = "hidden"; continue; }
      l.el.style.visibility = "visible";
      const x = (v.x * 0.5 + 0.5) * w - l.el.offsetWidth / 2, y = (-v.y * 0.5 + 0.5) * h - (l.center ? l.el.offsetHeight / 2 : l.el.offsetHeight);
      l.el.style.transform = `translate(${Math.round(Math.max(4, Math.min(w - l.el.offsetWidth - 4, x)))}px, ${Math.round(Math.max(4, y))}px)`;
    }
  }

  return { init, setTarget, setDetector };
})();

// ====================================================================== angles
function setFState(m, s, text) {
  const el = $(m + "State");
  el.dataset.s = s; el.textContent = text;
}

function commit(m) {
  const el = $(m), raw = el.value.trim();
  if (raw === "") return;
  const v = Number(raw);
  if (!Number.isFinite(v) || Math.abs(v) > 360) {
    el.setAttribute("aria-invalid", "true");
    setFState(m, "err", "Type a number from −360 to 360.");
    return;
  }
  el.removeAttribute("aria-invalid");
  const a = round2(v);
  if (S && S.want[m] === a && S.at[m] === a && !S.moving[m]) { renderFields(); return; }   // already there
  ui.sent[m] = a;
  setFState(m, "moving", `Sending ${deg(a)} to the motor…`);
  bench.setTarget(m, a); pvSet(m, a);
  api("/api/angle", { motor: m, deg: a })
    .then((s) => { S = s; render(); })
    .catch((e) => setFState(m, "err", e.message));
}

for (const m of ["hwp", "pol"]) {
  $(m).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commit(m); } });
  $(m).addEventListener("change", () => commit(m));
  $(m).addEventListener("input", () => $(m).removeAttribute("aria-invalid"));
}


// ====================================================================== counting time (the quED's integration time, "int")
function setIntState(s, text) { const el = $("intState"); el.dataset.s = s; el.textContent = text; }

function commitInt(raw) {
  const el = $("intMs");
  raw = String(raw).trim();
  if (raw === "") return;
  const [lo, hi] = (S && S.int_range) || [100, 60000];
  const ms = Number(raw);
  if (!Number.isFinite(ms) || ms < lo || ms > hi) {
    el.setAttribute("aria-invalid", "true");
    setIntState("err", `Type a number of milliseconds from ${lo} to ${hi} (1000 ms = 1 s).`);
    return;
  }
  el.removeAttribute("aria-invalid");
  const v = Math.round(ms);
  el.value = String(v);
  if (S && S.int_ms === v && !ui.intBusy) { ui.intErr = ""; renderInt(); return; }       // already counting for that long
  ui.intBusy = v; ui.intErr = "";
  setIntState("moving", `Setting the counting time to ${fmtWin(v)}…`);
  api("/api/int", { ms: v })
    .then((s) => { S = s; ui.intShown = null; })
    .catch((e) => { ui.intErr = e.message; })
    .finally(() => { ui.intBusy = null; render(); });
}

$("intMs").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commitInt($("intMs").value); } });
$("intMs").addEventListener("change", () => commitInt($("intMs").value));
$("intMs").addEventListener("input", () => $("intMs").removeAttribute("aria-invalid"));
document.querySelector(".int-quick").addEventListener("click", (e) => {
  const b = e.target.closest("[data-ms]");
  if (b) { $("intMs").value = b.dataset.ms; commitInt(b.dataset.ms); }
});

function renderInt() {
  const el = $("intMs"), ms = S.int_ms;
  if (ms != null && document.activeElement !== el && ui.intShown !== ms && !ui.intBusy) { el.value = String(round2(ms)); ui.intShown = ms; }
  document.querySelectorAll(".int-quick [data-ms]").forEach((b) => b.setAttribute("aria-pressed", String(ms != null && Number(b.dataset.ms) === ms)));
  if (ui.intBusy) setIntState("moving", `Setting the counting time to ${fmtWin(ui.intBusy)}…`);
  else if (ui.intErr) setIntState("err", ui.intErr);
  else if (S.int_note) setIntState("err", S.int_note);
  else if (ms != null) setIntState("at", `Each reading counts for ${fmtWin(ms)}`);
  else setIntState("", "The quED hasn't said its integration time yet.");
}

function moving() {
  if (!S) return false;
  return S.moving.hwp || S.moving.pol || ["hwp", "pol"].some((m) => S.want[m] != null && S.want[m] !== S.at[m]);
}

function renderFields() {
  if (!S) return;
  for (const m of ["hwp", "pol"]) {
    const want = S.want[m], at = S.at[m], sent = ui.sent[m];
    if (want != null && document.activeElement !== $(m) && (!ui.filled || (S.ref_pending && $(m).value !== fmtDeg(want)))) $(m).value = fmtDeg(want);
    if (want != null) bench.setTarget(m, want);
    pvSet(m, want != null ? want : at);
    if (S.moving[m] || (want != null && want !== at)) setFState(m, "moving", `Turning to ${deg(want)}…`);
    else if (sent != null && sent !== at && sent !== want) setFState(m, "err", `The motor didn't move${S.error ? ": " + S.error : ". Check that the quED is switched on."}`);
    else if (at != null) setFState(m, "at", `At ${deg(at)}`);
    else setFState(m, "", "Not set yet. The motor stays where it is until you type an angle.");
  }
  ui.filled = true;
}

// ====================================================================== status and readout
function renderStatus() {
  const box = $("status"), t = $("statusText");
  if (location.protocol === "file:") {
    box.dataset.state = "bad"; t.textContent = "Open this page through the server: run python server.py, then go to http://localhost:8000.";
    return;
  }
  if (ui.serverDown) { box.dataset.state = "bad"; t.textContent = "The local server isn't running. Start it again with: python server.py"; return; }
  if (!S) return;
  if (S.version !== SERVER_VERSION) {
    box.dataset.state = "bad";
    t.textContent = "The server running in your Terminal is an older version. Restart it: click the Terminal window, press Ctrl+C, then run python server.py again and reload this page.";
    return;
  }
  if (S.mode === "demo") { box.dataset.state = "demo"; t.textContent = "Demo mode: a simulated quED is answering"; }
  else if (S.reachable === true) { box.dataset.state = "ok"; t.textContent = "Connected to the quED"; }
  else if (S.reachable === false) {
    box.dataset.state = "bad";
    t.textContent = S.error ? `Can't reach the quED (${S.error})` : "Can't reach the quED";
  }
  else { box.dataset.state = "wait"; t.textContent = "Connecting to the quED…"; }
}

const refCps = () => (S && S.reference && S.reference.cps["0"] > 0 ? S.reference.cps["0"] : null);

// the detector in the 3D bench: lit whenever APD 0 counted more than 0 in the last window
function renderDetector() {
  const L = S.latest, n = S.reachable !== false && L && L.channels ? L.channels["0"] : null;
  bench.setDetector(n != null && n > 0);
}

function renderLive() {
  const L = S && S.latest, live = $("liveCps"), sub = $("liveSub");
  live.closest(".live").classList.toggle("moving", moving());
  if (!L) { live.textContent = "–"; sub.textContent = S && S.reachable === false ? "No readings: the quED isn't answering." : "Waiting for the quED…"; return; }
  live.textContent = L.channels && L.channels["0"] != null ? fmtCount(L.channels["0"]) : "–";
  $("liveUnit").textContent = perWin(L.int_ms || S.int_ms);
  const age = S.now - L.t;
  sub.textContent = age > 5 ? `Last reading ${Math.round(age)} s ago.` : moving() ? "Motors turning: this reading may mix two angles." : `Reading #${L.n ?? "?"}`;
}

// ====================================================================== saved readings (CSV)
const histRows = () => (S && S.history) || [];
const relOf = (r) => Math.abs(fold(2 * r.hwp - r.pol));

function renderHistory() {
  $("csv").disabled = !histRows().length;
}

$("csv").addEventListener("click", () => {
  const rows = histRows(), ref = refCps();
  if (!rows.length) return;
  const chans = [...new Set(rows.flatMap((r) => Object.keys(r.channels)))].sort((a, b) => a.length - b.length || a.localeCompare(b));
  const singles = chans.filter((c) => c.length === 1);
  const head = ["reading", "time", "hwp_deg", "polarizer_deg", "photon_deg", "photon_vs_polarizer_deg", "window_ms", "windows_averaged", ...chans.map((c) => (c.length > 1 ? `coinc_${c}_counts` : `ch${c}_counts`)), ...singles.map((c) => `ch${c}_per_s`), "vs_aligned", "is_aligned_reference"];
  const lines = rows.map((r) => [r.seq, new Date(r.t * 1000).toISOString(), r.hwp ?? "", r.pol ?? "", r.hwp != null ? round2(mod(2 * r.hwp, 180)) : "", r.hwp != null && r.pol != null ? round2(relOf(r)) : "", r.int_ms ?? "", r.windows ?? 1,
    ...chans.map((c) => r.channels[c] ?? ""), ...singles.map((c) => (r.cps[c] != null ? +r.cps[c].toFixed(4) : "")), ref ? (r.cps["0"] / ref).toFixed(4) : "", r.reference ? "yes" : ""].join(","));
  const blob = new Blob([[head.join(","), ...lines].join("\n") + "\n"], { type: "text/csv" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `qued_readings_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.csv` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});

// ====================================================================== the loop
// the i boxes next to the plate and the polarizer follow the angles the real motors were last sent: typed here, or set
// by the game. (The photon picture in the Introduction has its own angles.)
const pv = { hwp: 0, pol: 0 };
function pvSet(m, a) {
  if (a == null) return;
  pv[m] = a;
  if (window.Learn) window.Learn.setAngles(pv.hwp, pv.pol);
}

function render() {
  renderStatus();
  if (!S) return;
  for (const f of [renderFields, renderInt, renderLive, renderDetector, renderHistory]) {
    try { f(); } catch (e) { console.error(f.name, e); }
  }
}

async function poll() {
  try {
    S = await api("/api/state"); ui.serverDown = false; render();
    // once the quED answers after the page opens, set the counting time to 100 ms (whatever it was left at)
    if (!ui.startInt && S.reachable === true) { ui.startInt = true; commitInt(String(START_INT_MS)); }
  }
  catch (e) { ui.serverDown = true; renderStatus(); }
  setTimeout(poll, 400);
}

try { bench.init(); } catch (e) { $("stageMsg").textContent = "The 3D bench couldn't start. The angles and the count rate still work."; }
try { if (window.PolView) window.PolView.init(); } catch (e) { console.error("polarization view", e); }
renderStatus();
if (location.protocol !== "file:") poll();
