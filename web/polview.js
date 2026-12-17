// The polarization view: a schematic of the bench (laser, Alice's half-wave plate, Bob's polarizer, detector) on an
// optical breadboard, with single photons flying through it. Each photon's double arrow is its polarization: H from
// the laser, turned by the half-wave plate to twice the plate's angle, then let through Bob's polarizer with chance
// cos² of the angle between them (after which it is polarized along the polarizer), or stopped there.
// The optics turn to the angles typed in the angle boxes. Drawn with three.js (the same copy the 3D bench uses);
// without WebGL the readout below still works. Ported from the Prototype_1 page's bench view.
"use strict";
window.PolView = (() => {
  const $ = (id) => document.getElementById(id);
  const BENCH = { apX: -3.2, hwpX: -1.25, polX: 1.35, detX: 3.42, speed: 3.4, every: 1.1 };
  const axisGap = (a) => { const d = ((a % 180) + 180) % 180; return Math.min(d, 180 - d); };                // 0..90
  const axisNorm = (a) => { const d = ((((a + 90) % 180) + 180) % 180) - 90; return d === -90 ? 90 : d; };      // -90 < a <= 90
  const deg = (a) => { const r = Math.round(a * 10) / 10; return (Number.isInteger(r) ? String(r) : r.toFixed(1)).replace("-", "−") + "°"; };
  const passChance = (gap) => (gap < 1e-9 ? 1 : gap > 90 - 1e-9 ? 0 : Math.cos((gap * Math.PI) / 180) ** 2);

  const st = { hwp: 0, pol: 0, photons: [], fx: { ap: 0, pol: 0, det: 0 }, key: "", recent: [] };     // recent: the last 30 photons, through or not
  let B3 = null, raf = 0, lastT = 0, lastEmit = -1e9, onScreen = true, stage = null;

  // ---------------------------------------------------------------- the readout under the picture
  function readout() { stats(); }                  // the tally under the picture
  function stats() {
    const n = st.recent.length, h = st.recent.filter(Boolean).length;
    $("pvStats").textContent = n ? `${h} of the last ${n} photon${n === 1 ? "" : "s"} got through` : "Photons on their way…";
    $("pvDots").innerHTML = st.recent.map((h) => `<i class="${h ? "hit" : ""}"></i>`).join("");
  }
  function resolve(ph, det) {
    if (ph.key !== st.key) return;                 // sent before the angles changed: don't count it
    st.recent.push(det); if (st.recent.length > 30) st.recent.shift();
    stats();
  }

  // ---------------------------------------------------------------- the photons
  function emit() {
    const ph = { x: BENCH.apX, pol: 0, hwpDone: false, polDone: false, state: "fly", t: 0, key: st.key };
    if (B3) ph.m = B3.photon();
    st.photons.push(ph); st.fx.ap = 0.2; kick();
  }
  function step(dt, t) {
    if (onScreen && t - lastEmit >= BENCH.every * 1000) { lastEmit = t; emit(); }
    for (const k in st.fx) st.fx[k] = Math.max(0, st.fx[k] - dt);
    for (const ph of st.photons) {
      if (ph.state === "blocked") { ph.t += dt; if (ph.t > 0.7) ph.state = "gone"; continue; }
      if (ph.state !== "fly") continue;
      ph.x += BENCH.speed * dt;
      if (!ph.hwpDone && ph.x >= BENCH.hwpX) { ph.hwpDone = true; ph.pol = axisNorm(2 * st.hwp - ph.pol); }   // a half-wave plate mirrors the polarization in its axis
      if (!ph.polDone && ph.x >= BENCH.polX) {
        ph.polDone = true;
        if (Math.random() < passChance(axisGap(ph.pol - st.pol))) ph.pol = st.pol;                        // through: now along the polarizer
        else { ph.state = "blocked"; ph.x = BENCH.polX; st.fx.pol = 0.45; resolve(ph, false); continue; }
      }
      if (ph.x >= BENCH.detX) { ph.state = "gone"; st.fx.det = 0.5; resolve(ph, true); }
    }
    const gone = st.photons.filter((ph) => ph.state === "gone");
    if (gone.length) { if (B3) gone.forEach((ph) => B3.drop(ph.m)); st.photons = st.photons.filter((ph) => ph.state !== "gone"); }
  }
  function kick() { if (!raf) raf = requestAnimationFrame(frame); }
  function frame(t) {
    raf = 0;
    if (lastT && t - lastT < 30) { raf = requestAnimationFrame(frame); return; }   // about 30 frames a second is plenty here
    const dt = lastT ? Math.min(0.1, (t - lastT) / 1000) : 0;
    lastT = t;
    step(dt, t);
    let busy = onScreen || st.photons.length > 0;
    if (B3 && onScreen) busy = B3.draw(dt) || busy;
    if (busy) raf = requestAnimationFrame(frame); else lastT = 0;
  }

  // ---------------------------------------------------------------- the 3D picture
  function build3D() {
    const T = window.THREE, canvas = $("pvCanvas");
    if (!T) return null;
    let renderer;
    try { renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true }); } catch (e) { return null; }
    if (!renderer.getContext()) return null;
    renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
    renderer.outputEncoding = T.sRGBEncoding;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true;     // shadows are redrawn only when an optic turns
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(30, 16 / 9, 0.1, 100);
    // the default view: from behind the laser and a little to the front, looking down the beam
    const target = new T.Vector3(0.15, -0.55, 0.25), HOME = { az: -0.895, el: 0.49 }, view = { az: HOME.az, el: HOME.el, r: 12 };
    if (T.RoomEnvironment) scene.environment = new T.PMREMGenerator(renderer).fromScene(new T.RoomEnvironment(), 0.04).texture;   // soft reflections on the metal
    scene.add(new T.HemisphereLight(0xffffff, 0x8a909c, 0.3));
    const sun = new T.DirectionalLight(0xffffff, 0.75); sun.position.set(-4, 9, 7); sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024); Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 5, bottom: -5, near: 1, far: 30 });
    sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02; scene.add(sun);

    const css = (n) => getComputedStyle(stage).getPropertyValue(n).trim();
    const std = (o) => new T.MeshStandardMaterial(Object.assign({ roughness: 0.55, metalness: 0.2 }, o));
    const glass = (o) => std(Object.assign({ transparent: true, depthWrite: false, side: T.DoubleSide, roughness: 0.1, metalness: 0 }, o));
    const M = {
      bench: std({ roughness: 0.75, metalness: 0.1, envMapIntensity: 0.45 }), edge: std({ roughness: 0.5, metalness: 0.4, envMapIntensity: 0.6 }),
      body: std({ roughness: 0.42, metalness: 0.35 }),                  // black anodized aluminium
      metal: std({ roughness: 0.28, metalness: 0.85 }),                 // steel posts, bright rings
      fins: std({ roughness: 0.35, metalness: 0.75 }), dark: std({ roughness: 0.65, metalness: 0.1 }),
      cable: std({ roughness: 0.8, metalness: 0 }), scale: new T.MeshBasicMaterial({ transparent: true, depthWrite: false }), lens: glass({ opacity: 0.55, roughness: 0.05, metalness: 0.2 }),
      hwpGlass: glass({ opacity: 0.32 }), polGlass: glass({ opacity: 0.45 }),
      hwpAxis: new T.MeshBasicMaterial(), polAxis: new T.MeshBasicMaterial(), polSlit: new T.MeshBasicMaterial({ transparent: true, opacity: 0.5 }),
      hwpTab: std({ roughness: 0.4, metalness: 0.2 }), polTab: std({ roughness: 0.4, metalness: 0.2 }),
      ledLaser: new T.MeshBasicMaterial(), aperture: new T.MeshBasicMaterial(),
      laser: std({ roughness: 0.55, metalness: 0.05 }),                                              // white powder coat
      screen: std({ roughness: 0.4, metalness: 0.1, emissiveIntensity: 0 }),
      photon: new T.MeshBasicMaterial(), photonRed: new T.MeshBasicMaterial(),
      path: new T.LineDashedMaterial({ dashSize: 0.16, gapSize: 0.14, transparent: true, opacity: 0.55 }),
    };
    // every solid part casts and catches shadows
    const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const o = new T.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; return o; };
    const box = (w, h, d, m, x, y, z = 0) => mesh(new T.BoxGeometry(w, h, d), m, x, y, z);
    const alongX = (geo) => { geo.rotateZ(Math.PI / 2); return geo; };       // cylinders, discs and rings that face along the beam
    const cyl = (r1, r2, len, m, x, y = 0, z = 0, seg = 32) => mesh(alongX(new T.CylinderGeometry(r1, r2, len, seg)), m, x, y, z);
    const upright = (r, h, m, x, yBottom, z = 0, seg = 24) => mesh(new T.CylinderGeometry(r, r, h, seg), m, x, yBottom + h / 2, z);
    const ringX = (r, tube, m, x, y = 0, z = 0) => { const g = new T.TorusGeometry(r, tube, 12, 64); g.rotateY(Math.PI / 2); return mesh(g, m, x, y, z); };
    const label = (draw, w, h) => {                                        // a flat sticker drawn on a canvas
      const cv = document.createElement("canvas"); cv.width = 512; cv.height = Math.round(512 * h / w);
      draw(cv.getContext("2d"), cv.width, cv.height);
      const tex = new T.CanvasTexture(cv); tex.encoding = T.sRGBEncoding; tex.anisotropy = 4;
      return new T.MeshStandardMaterial({ map: tex, roughness: 0.6, metalness: 0 });
    };
    const BOARD_Y = -1.05;
    // a post on its holder and base, standing on the board up to height `top`
    function post(x, top, z = 0) {
      const g = new T.Group();
      g.add(box(0.7, 0.04, 0.52, M.metal, x, BOARD_Y + 0.02, z));                                     // base plate
      [-0.2, 0.2].forEach((dz) => g.add(upright(0.045, 0.03, M.dark, x, BOARD_Y + 0.04, z + dz, 12))); // its two cap screws
      g.add(upright(0.1, 0.24, M.body, x, BOARD_Y + 0.04, z));                                        // post holder
      g.add(cyl(0.025, 0.025, 0.12, M.metal, x, BOARD_Y + 0.2, z + 0.15, 10).rotateY(Math.PI / 2));   // its thumb screw
      g.add(upright(0.06, top - (BOARD_Y + 0.28), M.metal, x, BOARD_Y + 0.28, z));                    // the post
      scene.add(g);
    }
    // a cable lying from (a) down onto the board
    function cable(points, r = 0.04) {
      const curve = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
      scene.add(mesh(new T.TubeGeometry(curve, 60, r, 10, false), M.cable));
    }

    // the optical breadboard: a plate with a 25 mm hole grid (one hole every 0.5 units here)
    const holeCv = document.createElement("canvas"); holeCv.width = holeCv.height = 64;
    const holeTex = new T.CanvasTexture(holeCv); holeTex.wrapS = holeTex.wrapT = T.RepeatWrapping; holeTex.repeat.set(21, 7.2); holeTex.anisotropy = 8;
    holeTex.encoding = T.sRGBEncoding;
    M.bench.map = holeTex;
    const plate = new T.Mesh(new T.PlaneGeometry(10.5, 3.6), M.bench); plate.rotation.x = -Math.PI / 2; plate.position.set(0, BOARD_Y, 0); plate.receiveShadow = true; scene.add(plate);
    scene.add(box(10.5, 0.16, 3.6, M.edge, 0, BOARD_Y - 0.081));
    [[-5.1, -1.65], [5.1, -1.65], [-5.1, 1.65], [5.1, 1.65]].forEach(([x, z]) => scene.add(box(0.36, 0.08, 0.36, M.dark, x, BOARD_Y - 0.2, z)));   // rubber feet

    // the laser: a plain white box standing on the board, like the quED's, with the beam leaving its front face
    scene.add(box(1.35, 1.35, 0.84, M.laser, -3.925, BOARD_Y + 0.675, 0));                              // -4.6 … -3.25, up to 0.3
    scene.add(cyl(0.12, 0.12, 0.04, M.dark, -3.235, 0, 0, 24));                                         // the aperture
    const apDisc = mesh(alongX(new T.CylinderGeometry(0.07, 0.07, 0.01, 24)), M.aperture, -3.21, 0, 0); scene.add(apDisc);
    const sticker = label((x, w, h) => {                                           // a yellow warning sticker: a triangle and LASER, fitted inside its border
      const ink = "#151925", pad = h * 0.2;
      x.fillStyle = "#f3c331"; x.fillRect(0, 0, w, h); x.strokeStyle = ink; x.lineWidth = h * 0.06; x.strokeRect(x.lineWidth / 2, x.lineWidth / 2, w - x.lineWidth, h - x.lineWidth);
      const tw = (h - 2 * pad) * 1.1, tx = pad;                                      // the triangle
      x.beginPath(); x.moveTo(tx, h - pad); x.lineTo(tx + tw / 2, pad); x.lineTo(tx + tw, h - pad); x.closePath(); x.lineWidth = h * 0.065; x.lineJoin = "round"; x.stroke();
      x.fillStyle = ink; x.fillRect(tx + tw / 2 - h * 0.025, h * 0.42, h * 0.05, h * 0.2); x.fillRect(tx + tw / 2 - h * 0.025, h * 0.68, h * 0.05, h * 0.05);   // its "!"
      const left = tx + tw + pad * 0.8, room = w - left - pad;                       // the word, as big as fits
      let size = h * 0.62;
      do { x.font = `bold ${size}px Calibri, Carlito, Arial, sans-serif`; size -= 2; } while (x.measureText("LASER").width > room && size > 10);
      x.textBaseline = "middle"; x.textAlign = "center"; x.fillText("LASER", left + room / 2, h / 2 + h * 0.03);
    }, 0.5, 0.2);
    const st1 = new T.Mesh(new T.PlaneGeometry(0.6, 0.24), sticker); st1.position.set(-3.9, -0.3, 0.422); scene.add(st1);   // on the side
    const lLed = mesh(new T.CylinderGeometry(0.05, 0.05, 0.03, 16), M.ledLaser, -4.3, 0.315, 0.2); scene.add(lLed);

    // a rotation mount: a black ring with a degree scale, a post, and a rotor (the optic and its pointer) that turns
    function mount(x, glassMat, tabMat, plate) {
      const g = new T.Group(); g.position.x = x;
      const prof = [[0.6, -0.1], [0.77, -0.1], [0.79, -0.08], [0.79, 0.08], [0.77, 0.1], [0.6, 0.1], [0.6, -0.1]].map(([r, y]) => new T.Vector2(r, y));
      const hg = new T.LatheGeometry(prof, 72); hg.rotateZ(Math.PI / 2);
      g.add(mesh(hg, M.body));
      // the scale, on the face toward the laser: a tick every 10°, longer every 45°
      const scale = new T.Mesh(new T.RingGeometry(0.6, 0.79, 72).rotateY(-Math.PI / 2), M.scale);
      scale.position.x = -0.102; g.add(scale);
      const rotor = new T.Group();
      rotor.add(new T.Mesh(alongX(new T.CylinderGeometry(0.6, 0.6, 0.03, 64)), glassMat));
      rotor.add(ringX(0.6, 0.022, M.metal, 0));                                                       // the optic's bezel
      const tab = mesh(new T.ConeGeometry(0.07, 0.2, 4), tabMat, 0, 0, 0.9); tab.rotation.x = Math.PI / 2; rotor.add(tab);   // pointer on the scale
      g.add(rotor);
      // the placard: on a bracket behind the ring (clear of the pointer), its face in the ring's plane, readable from both sides
      g.add(box(0.05, 0.42, 0.06, M.body, 0.16, 0.84, 0), box(0.1, 0.05, 0.06, M.body, 0.12, 0.65, 0));
      const pg = new T.Group(); pg.position.set(0.16, 1.06, 0); plate.group = pg;          // scaled up from its bottom edge on narrow screens
      pg.add(box(0.022, 0.46, 1.52, M.body, 0, 0.22, 0));
      const front = new T.Mesh(new T.PlaneGeometry(1.5, 0.44).rotateY(-Math.PI / 2), plate.mat); front.position.set(-0.012, 0.22, 0);
      const back = new T.Mesh(new T.PlaneGeometry(1.5, 0.44).rotateY(Math.PI / 2), plate.mat); back.position.set(0.012, 0.22, 0);
      pg.add(front, back); g.add(pg);
      scene.add(g);
      post(x, -0.79);
      return rotor;
    }
    // a placard's face: the optic's name on the first line, its angle on the second
    function placard(name, short, color) {
      const cv = document.createElement("canvas"); cv.width = 600; cv.height = 176;
      const tex = new T.CanvasTexture(cv); tex.encoding = T.sRGBEncoding; tex.anisotropy = 8;
      const mat = new T.MeshBasicMaterial({ map: tex });
      let shown = null;
      const me = { mat, show, group: null, narrow: false };
      function show(a) {
        const key = a + "|" + me.narrow;
        if (key === shown) return; shown = key;
        const x = cv.getContext("2d");
        x.fillStyle = "#ffffff"; x.fillRect(0, 0, 600, 176);
        x.fillStyle = css(color); x.fillRect(0, 0, 600, 10);
        x.strokeStyle = css("--rule"); x.lineWidth = 4; x.strokeRect(2, 2, 596, 172);
        x.textAlign = "center"; x.textBaseline = "middle";
        const big = me.narrow;                                                     // on a phone: a short name, bigger letters
        x.fillStyle = css("--ink"); x.font = `bold ${big ? 70 : 52}px Calibri, Carlito, Arial, sans-serif`; x.fillText(big ? short : name, 300, big ? 62 : 66);
        x.fillStyle = css(color); x.font = `bold ${big ? 70 : 58}px Calibri, Carlito, Arial, sans-serif`; x.fillText(deg(a), 300, 134);
        tex.needsUpdate = true;
      }
      return me;
    }
    const hwpPlate = placard("Half-wave plate · Alice", "Alice", "--violet"), polPlate = placard("Polarizer · Bob", "Bob", "--gold-deep");
    const hwpRotor = mount(BENCH.hwpX, M.hwpGlass, M.hwpTab, hwpPlate);
    hwpRotor.add(box(0.05, 0.05, 1.18, M.hwpAxis, 0, 0));                                       // the plate's fast axis
    const polRotor = mount(BENCH.polX, M.polGlass, M.polTab, polPlate);
    polRotor.add(box(0.05, 0.065, 1.18, M.polAxis, 0, 0));                                       // the polarizer's transmission axis
    [-0.4, -0.21, 0.21, 0.4].forEach((y) => polRotor.add(new T.Mesh(new T.BoxGeometry(0.04, 0.022, 2 * Math.sqrt(0.6 ** 2 - y * y) - 0.04), M.polSlit).translateY(y)));

    // the detector: a small rectangular screen across the beam on a post (like the 3D bench's), green when a photon lands
    const sx = 3.48;
    scene.add(box(0.5, 0.06, 0.42, M.dark, sx, BOARD_Y + 0.03, 0));                                     // foot
    scene.add(upright(0.06, -0.24 - (BOARD_Y + 0.06), M.dark, sx, BOARD_Y + 0.06));                      // post, up to the screen
    const screen = box(0.12, 0.48, 0.72, M.screen, sx, 0, 0); screen.castShadow = false; scene.add(screen);   // the screen: its face at x = 3.42

    // the beam path, and glow sprites
    const path = new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(BENCH.apX + 0.03, 0, 0), new T.Vector3(3.34, 0, 0)]), M.path);
    path.computeLineDistances(); scene.add(path);
    const glowCv = document.createElement("canvas"); glowCv.width = glowCv.height = 64;
    const gg = glowCv.getContext("2d"), grad = gg.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,255,255,1)"); grad.addColorStop(0.35, "rgba(255,255,255,0.55)"); grad.addColorStop(1, "rgba(255,255,255,0)");
    gg.fillStyle = grad; gg.fillRect(0, 0, 64, 64);
    const glowTex = new T.CanvasTexture(glowCv);
    const sprite = (s) => { const sp = new T.Sprite(new T.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false })); sp.scale.set(s, s, 1); return sp; };
    const apGlow = sprite(0.8); apGlow.position.set(BENCH.apX + 0.08, 0, 0); scene.add(apGlow);
    const detGlow = sprite(1.5); detGlow.position.set(sx - 0.1, 0, 0); scene.add(detGlow);

    // one photon: a dot with a glow and a double arrow for its polarization
    const G = { core: new T.SphereGeometry(0.085, 16, 12), shaft: new T.CylinderGeometry(0.02, 0.02, 0.6, 8), head: new T.ConeGeometry(0.06, 0.15, 12) };
    function photon() {
      const grp = new T.Group(), glow = sprite(0.62), core = new T.Mesh(G.core, M.photon), arrow = new T.Group();
      const shaft = new T.Mesh(G.shaft, M.photon); shaft.rotation.x = Math.PI / 2;
      const h1 = new T.Mesh(G.head, M.photon); h1.rotation.x = Math.PI / 2; h1.position.z = 0.36;
      const h2 = new T.Mesh(G.head, M.photon); h2.rotation.x = -Math.PI / 2; h2.position.z = -0.36;
      arrow.add(shaft, h1, h2); grp.add(glow, core, arrow); grp.position.x = BENCH.apX;
      glow.material.color.copy(M.photon.color);
      scene.add(grp);
      return { grp, glow, parts: [core, shaft, h1, h2], arrow, red: false };
    }
    function drop(m) { if (!m) return; scene.remove(m.grp); m.glow.material.dispose(); }

    // colours from the page's CSS (set on .pv-stage), turned into linear light for the renderer
    const col = {};
    (function theme() {
      const c = (n) => new T.Color(css(n)).convertSRGBToLinear();
      const hg = holeCv.getContext("2d");
      hg.fillStyle = css("--pv-bench"); hg.fillRect(0, 0, 64, 64);
      hg.fillStyle = css("--pv-hole"); hg.beginPath(); hg.arc(32, 32, 11, 0, Math.PI * 2); hg.fill();
      hg.fillStyle = "rgba(0,0,0,0.18)"; hg.beginPath(); hg.arc(32, 33.5, 8, 0, Math.PI * 2); hg.fill();      // a little depth in each hole
      holeTex.needsUpdate = true;
      M.body.color = c("--pv-body"); M.metal.color = c("--pv-metal"); M.dark.color = c("--pv-dark"); M.edge.color = c("--pv-metal");
      M.fins.color = c("--pv-fins"); M.cable.color = c("--pv-dark"); M.lens.color = c("--pv-lens"); M.laser.color = c("--pv-laser");
      M.screen.emissive = c("--pv-glow");
      // the degree scale on the rotation mounts, drawn once: ticks around a ring (the ring's texture runs edge to edge)
      const sc = document.createElement("canvas"); sc.width = sc.height = 512;
      const sx = sc.getContext("2d"), R0 = 256, Rout = 256 * (0.775 / 0.79);
      sx.strokeStyle = css("--pv-tick"); sx.lineCap = "butt";
      for (let a = 0; a < 360; a += 10) {
        const len = (a % 90 === 0 ? 0.11 : a % 45 === 0 ? 0.08 : 0.045) / 0.79 * 256, t = (a * Math.PI) / 180;
        sx.lineWidth = a % 45 === 0 ? 5 : 3;
        sx.beginPath(); sx.moveTo(R0 + Rout * Math.cos(t), R0 - Rout * Math.sin(t)); sx.lineTo(R0 + (Rout - len) * Math.cos(t), R0 - (Rout - len) * Math.sin(t)); sx.stroke();
      }
      M.scale.map = new T.CanvasTexture(sc); M.scale.map.encoding = T.sRGBEncoding; M.scale.map.anisotropy = 4; M.scale.needsUpdate = true;
      M.hwpGlass.color = c("--violet"); M.polGlass.color = c("--pv-metal");
      M.hwpAxis.color = c("--violet"); M.polAxis.color = c("--gold-deep"); M.polSlit.color = c("--gold-deep");
      M.hwpTab.color = c("--violet"); M.polTab.color = c("--gold");
      M.photon.color = c("--violet"); M.photonRed.color = c("--red"); M.path.color = c("--muted"); M.aperture.color = c("--violet");
      Object.assign(col, { led: c("--pv-led"), screenOff: c("--pv-screen"), screenOn: c("--pv-screen-on"), good: c("--good"), amber: c("--amber"), red: c("--red"), off: c("--pv-dark"), violet: c("--violet"), glass: c("--pv-metal") });
      apGlow.material.color.copy(col.violet); detGlow.material.color.copy(col.good);
    })();

    // camera on a sphere around the bench; drag to turn it
    function place() {
      camera.position.set(target.x + view.r * Math.sin(view.az) * Math.cos(view.el), target.y + view.r * Math.sin(view.el), target.z + view.r * Math.cos(view.az) * Math.cos(view.el));
      camera.lookAt(target);
      camera.updateMatrixWorld();
    }
    function size() {
      const w = stage.clientWidth, h = stage.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h; camera.updateProjectionMatrix();
      const s = Math.max(0, Math.min(1, (1.78 - camera.aspect) / 0.45));    // narrower frames: step back and shift toward the laser
      view.r = Math.max(12.2 + 2.4 * s, 19.4 / camera.aspect); target.x = 0.15 - 0.8 * s;
      stage.classList.toggle("narrow", w < 560);
      for (const pl of [hwpPlate, polPlate]) { pl.narrow = w < 560; pl.group.scale.setScalar(pl.narrow ? 1.8 : 1); }
      plates(st.hwp, st.pol);
      place(); draw(0, true);
    }
    let drag = null;
    stage.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest("button")) return;
      drag = { x: e.clientX, y: e.clientY, az: view.az, el: view.el };
      try { stage.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ }
      stage.classList.add("dragging");
    });
    stage.addEventListener("pointermove", (e) => {
      if (!drag) return;
      view.az = Math.max(-1.45, Math.min(1.1, drag.az - (e.clientX - drag.x) * 0.008));
      view.el = Math.max(0.06, Math.min(1.25, drag.el + (e.clientY - drag.y) * 0.006));
      place(); draw(0, true);
    });
    const endDrag = () => { drag = null; stage.classList.remove("dragging"); };
    stage.addEventListener("pointerup", endDrag); stage.addEventListener("pointercancel", endDrag);
    $("pvReset").addEventListener("click", () => { view.az = HOME.az; view.el = HOME.el; place(); draw(0, true); });

    // labels: HTML tags pinned above each part
    const labels = [...stage.querySelectorAll(".pv-labels span")];
    const pins = { laser: [-3.925, 0.42, 0], det: [sx, -1.05, 0.5] };   // the detector's tag hangs below it
    const v = new T.Vector3();
    function placeLabels() {
      const w = stage.clientWidth, h = stage.clientHeight;
      labels.forEach((el) => { v.set(...pins[el.dataset.k]).project(camera); el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px) translate(-50%, ${el.dataset.k === "det" ? "6px" : "-100%"})`; });
    }

    // turn the optics smoothly toward their settings; returns true while anything still moves
    const cur = { hwp: st.hwp, pol: st.pol };
    function draw(dt, still) {
      const k = still ? 0 : 1 - Math.exp(-dt * 14);
      let moving = false;
      for (const n of ["hwp", "pol"]) {
        const d = st[n] - cur[n];
        if (Math.abs(d) < 0.02) cur[n] = st[n]; else { cur[n] += d * (k || 0); moving = true; }
      }
      if (moving || still) renderer.shadowMap.needsUpdate = true;
      hwpRotor.rotation.x = (-cur.hwp * Math.PI) / 180;
      polRotor.rotation.x = (-cur.pol * Math.PI) / 180;
      for (const ph of st.photons) {
        const m = ph.m; if (!m) continue;
        m.grp.position.x = ph.x;
        m.arrow.rotation.x = (-ph.pol * Math.PI) / 180;
        if (ph.state === "blocked") {
          if (!m.red) { m.red = true; m.parts.forEach((p) => { p.material = M.photonRed; }); m.glow.material.color.copy(col.red); }
          const f = Math.max(0, 1 - ph.t / 0.7);
          m.grp.scale.setScalar(0.4 + 0.6 * f); m.glow.material.opacity = f; m.arrow.visible = f > 0.3;
        }
      }
      M.ledLaser.color.copy(col.led);                                            // the laser is on
      const lit = Math.min(1, st.fx.det / 0.25);                                 // the detector's screen glows when a photon lands
      M.screen.color.copy(col.screenOff).lerp(col.screenOn, lit); M.screen.emissiveIntensity = 1.6 * lit;
      detGlow.material.opacity = Math.min(1, st.fx.det / 0.3); detGlow.visible = st.fx.det > 0;
      apGlow.material.opacity = Math.min(1, st.fx.ap / 0.12); apGlow.visible = st.fx.ap > 0;
      M.polGlass.color.copy(col.glass).lerp(col.red, Math.min(1, st.fx.pol / 0.3));
      placeLabels();
      renderer.render(scene, camera);
      return moving;
    }

    function plates(hwp, pol) { hwpPlate.show(hwp); polPlate.show(pol); }
    plates(st.hwp, st.pol);
    new ResizeObserver(size).observe(stage);
    size();
    return { draw, photon, drop, plates };
  }

  // ---------------------------------------------------------------- public
  function init() {
    stage = $("pvStage");
    if (!stage) return;
    try { B3 = build3D(); } catch (e) { B3 = null; }
    if (!B3) { stage.classList.add("flat"); $("pvNoGl").hidden = false; }
    if ("IntersectionObserver" in window) {
      new IntersectionObserver((es) => { onScreen = es[es.length - 1].isIntersecting; if (onScreen) { lastEmit = Math.min(lastEmit, performance.now() - 600); kick(); } }).observe(stage);
    }
    // the picture's own angle boxes, beside it: they turn the optics here as you type (never the real motors)
    const hIn = $("pvHwp"), pIn = $("pvPol");
    if (hIn && pIn) {
      const read = () => { const h = parseFloat(hIn.value), p = parseFloat(pIn.value); set(Number.isFinite(h) ? h : st.hwp, Number.isFinite(p) ? p : st.pol, true); };
      [hIn, pIn].forEach((el) => { el.addEventListener("input", read); el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); read(); } }); });
      document.querySelectorAll(".pv-side .quick").forEach((q) => q.addEventListener("click", (e) => {
        const b = e.target.closest("[data-v]"); if (!b) return;
        $(q.dataset.for).value = b.dataset.v; read();
      }));
      read();
    }
    readout(); kick();
  }
  // the picture's angles (degrees); the optics turn to them. From the boxes beside the picture, or from
  // "Use the real quED's angles" (then the boxes are filled in too)
  function set(hwp, pol, fromBoxes) {
    hwp = Number.isFinite(hwp) ? hwp : 0; pol = Number.isFinite(pol) ? pol : 0;
    if (!fromBoxes) { const h = $("pvHwp"), p = $("pvPol"); if (h) h.value = String(hwp); if (p) p.value = String(pol); }
    document.querySelectorAll(".pv-side .quick").forEach((q) => {
      const v = q.dataset.for === "pvHwp" ? hwp : pol;
      q.querySelectorAll("[data-v]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.v) === v)));
    });
    if (hwp === st.hwp && pol === st.pol && st.key) return;
    st.hwp = hwp; st.pol = pol; st.key = hwp + "|" + pol;
    st.recent = [];
    if (B3) B3.plates(hwp, pol);
    if (stage) { readout(); kick(); }
  }
  return { init, set };
})();
