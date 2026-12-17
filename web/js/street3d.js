/*
 * The 3D street of Videoclub Disco Loco (index.html, 01_DESIGN.md §7).
 *
 * An ES module, loaded with import() by entry.js only when
 * DiscoStreetLogic.canUse3D() says yes (flag street3d on, wide window, WebGL).
 * Based on assets/reference/demo_calle_videoclub_3d.html, in English, with Three.js
 * from web/vendor/three/ (no CDN). The decisions (routes, flicker limit, what
 * reduced motion changes) are in js/street-logic.js and are unit tested.
 *
 *   start({ container, search, member, reducedMotion }) -> controller
 *     controller.comeIn({ focus })   doors open, the camera walks in to the desk (the counter)
 *     controller.browse()            walk to the shop window, then the shelf as a guest
 *     controller.goToShelf()         short version for a member with a session
 *     controller.skip()              jump to the end of the animation
 *     controller.dispose()
 *     controller.onFail = fn         called if WebGL breaks later (entry.js goes back to the 2D sign)
 *
 *   window.DiscoStreet (set by this file)
 *     onAmbience(trackId, { mode })  hook for the street sound (PR15 sets it; no audio here).
 *                                    Called with "street" outside and "shop" inside.
 *     applyRoomAccent(roomId)        hook for the colours of the room (neon, sign, interior). No-op for now.
 *
 * Performance: pixel ratio capped at 1.5, no shadows, static geometry merged by
 * material, 7 point lights, the loop stops while the tab is hidden and after the
 * fade, everything is disposed on leave.
 *
 * The counter is the markup of members.html, wired by members.js (DiscoCounterPage),
 * shown as HTML over the desk. Nothing about signing in is written here.
 */
import * as THREE from "../vendor/three/three.module.min.js";

// Same look as the reference scene (it was written for r149, before colour management).
THREE.ColorManagement.enabled = false;

const L = window.DiscoStreetLogic;
const html = document.documentElement;
const body = document.body;

/* Where the camera stands and looks. */
const FOV = { street: 46, counter: 60 }; // the lens opens up a little over the desk
const POSES = {
  street: { pos: [0.0, 1.74, 8.6], look: [0.0, 2.08, 0.0] },
  window: { pos: [-3.5, 1.74, 2.88], look: [-3.5, 1.76, -1.2] },
  // Above the front of the desk, looking down at it.
  counter: { pos: [0.0, 3.3, -6.15], look: [0.0, 1.0, -7.25] },
};
const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);

const LOGO_FONT = '"Shrikhand", "Playfair Display", Georgia, serif';

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function start(options) {
  const opts = options || {};
  const container = opts.container;
  const search = opts.search || "";
  const reduced = Boolean(opts.reducedMotion);
  const Store = window.DiscoStore;
  const Shell = window.DiscoShell;
  const Counter = window.DiscoCounter;

  // The sign is drawn with the logo font, so wait for it (at most 1.5 s) before building the scene.
  await Promise.race([
    document.fonts && document.fonts.load ? document.fonts.load(`40px ${LOGO_FONT}`) : Promise.resolve(),
    wait(1500),
  ]).catch(() => {});

  let disposed = false;
  let state = "street"; // "street" | "flying" | "window" | "counter" | "leaving"
  let member = opts.member || null;

  /* =====================================================================
     1. RENDERER, SCENE, CAMERA
     ===================================================================== */
  const canvas = document.createElement("canvas");
  canvas.className = "street3d__canvas";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "The Videoclub Disco Loco shop front in 3D");
  container.appendChild(canvas);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(L.pixelRatioFor(window.devicePixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = false;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  const scene = new THREE.Scene();
  const nightSky = new THREE.Color(0x06080e);
  const daySky = new THREE.Color(0xd7e3ee);
  scene.background = nightSky.clone();
  scene.fog = new THREE.FogExp2(0x06080e, 0.03);

  const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.1, 95);
  camera.position.copy(v3(POSES.street.pos));
  const lookAt = v3(POSES.street.look);
  camera.lookAt(lookAt);

  const maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());

  /* =====================================================================
     2. PROCEDURAL TEXTURES (no image files)
     ===================================================================== */
  function makeTexture(width, height, draw, repeatX = 1, repeatY = 1, srgb = true) {
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    draw(c.getContext("2d"), width, height);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = maxAniso;
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  const sidewalkTex = makeTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = "#5c5750";
    ctx.fillRect(0, 0, w, h);
    const rows = 4, cols = 4, cw = w / cols, ch = h / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const offset = (r % 2) * (cw * 0.5);
        const shade = 84 + ((r * 7 + c * 13) % 18);
        ctx.fillStyle = `rgb(${shade + 4}, ${shade}, ${shade - 5})`;
        ctx.fillRect((c * cw + offset) % w, r * ch, cw - 3, ch - 3);
        if (c * cw + offset + cw > w) ctx.fillRect(0, r * ch, c * cw + offset + cw - w - 3, ch - 3);
      }
    }
    for (let i = 0; i < 2500; i++) {
      const v = Math.random() > 0.5 ? 255 : 0;
      ctx.fillStyle = `rgba(${v},${v},${v},0.04)`;
      ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
  }, 9, 3);

  const asphaltTex = makeTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = "#242529";
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 8000; i++) {
      const g = 24 + Math.floor(Math.random() * 32);
      ctx.fillStyle = `rgb(${g},${g},${g + 3})`;
      ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
  }, 10, 6);

  const stoneFacadeTex = makeTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = "#8a7f71";
    ctx.fillRect(0, 0, w, h);
    const rows = 8, cols = 4, cw = w / cols, ch = h / rows;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * (cw * 0.5);
      for (let c = -1; c <= cols; c++) {
        const tone = 132 + ((r * 11 + c * 17 + 40) % 24);
        ctx.fillStyle = `rgb(${tone + 10}, ${tone + 2}, ${tone - 10})`;
        ctx.fillRect(c * cw + off + 2, r * ch + 2, cw - 4, ch - 4);
      }
    }
    for (let i = 0; i < 3000; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? "rgba(255,250,240,0.035)" : "rgba(30,22,15,0.045)";
      ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
  }, 3, 2);

  const brickTex = makeTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = "#52463f";
    ctx.fillRect(0, 0, w, h);
    const rows = 16, cols = 8, cw = w / cols, ch = h / rows;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * (cw * 0.5);
      for (let c = -1; c <= cols; c++) {
        const v = 78 + ((r * 13 + c * 29 + 50) % 26);
        ctx.fillStyle = `rgb(${v + 18}, ${v - 2}, ${v - 10})`;
        ctx.fillRect(c * cw + off + 2, r * ch + 2, cw - 3, ch - 3);
      }
    }
  }, 4, 3);

  const walnutTex = makeTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = "#33251c";
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 240; i++) {
      const alpha = 0.04 + Math.random() * 0.1;
      ctx.fillStyle = Math.random() > 0.45 ? `rgba(18,11,7,${alpha})` : `rgba(88,63,44,${alpha})`;
      ctx.fillRect(Math.random() * w, 0, 1 + Math.random() * 4, h);
    }
    ctx.strokeStyle = "rgba(15, 9, 5, 0.25)";
    ctx.lineWidth = 2;
    for (let p = 1; p < 4; p++) {
      ctx.beginPath();
      ctx.moveTo((w / 4) * p, 0);
      ctx.lineTo((w / 4) * p, h);
      ctx.stroke();
    }
  }, 2, 2);

  const floorWoodTex = makeTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = "#4d3828";
    ctx.fillRect(0, 0, w, h);
    const planks = 8, pw = w / planks;
    for (let p = 0; p < planks; p++) {
      const s = 68 + ((p * 19) % 22);
      ctx.fillStyle = `rgb(${s + 16}, ${s - 2}, ${s - 18})`;
      ctx.fillRect(p * pw + 1, 0, pw - 2, h);
      for (let g = 0; g < 25; g++) {
        ctx.fillStyle = "rgba(25,14,7,0.07)";
        ctx.fillRect(p * pw + Math.random() * pw, 0, 1.5, h);
      }
      ctx.fillStyle = "rgba(20,12,6,0.4)";
      ctx.fillRect(p * pw, ((p * 137) % 380) + 60, pw, 2);
    }
  }, 4, 4);

  /** The signboard: "Videoclub Disco Loco" in a Shrikhand-like script (the demo's brass and cream). */
  function createSignTexture(emissive) {
    return makeTexture(2048, 160, (ctx, w, h) => {
      ctx.fillStyle = emissive ? "#000000" : "#181411";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = emissive ? "#4c3b20" : "#c8a76e";
      ctx.lineWidth = 5;
      ctx.strokeRect(14, 12, w - 28, h - 24);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(24, 22, w - 48, h - 44);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = emissive ? "#ffdfaa" : "#f4e9d6";
      let size = 96;
      do {
        ctx.font = `${size}px ${LOGO_FONT}`;
        size -= 4;
      } while (ctx.measureText("Videoclub Disco Loco").width > w * 0.72 && size > 40);
      ctx.fillText("Videoclub Disco Loco", w / 2, h * 0.5);
    }, 1, 1, true);
  }

  /** A small neon "OPEN" for the right window (gentle glow, see neonLevel). */
  const openNeonTex = makeTexture(256, 112, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `64px ${LOGO_FONT}`;
    ctx.shadowColor = "#ff5f9e";
    ctx.shadowBlur = 18;
    ctx.fillStyle = "#ffb3d1";
    ctx.fillText("Open", w / 2, h / 2);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "#fff0f6";
    ctx.lineWidth = 1.5;
    ctx.strokeText("Open", w / 2, h / 2);
  }, 1, 1, true);

  const transomTex = makeTexture(512, 160, (ctx, w, h) => {
    ctx.fillStyle = "rgba(18, 16, 14, 0.25)";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "rgba(210, 178, 120, 0.65)";
    ctx.lineWidth = 3;
    ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.fillStyle = "#e6c991";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "500 34px Georgia, serif";
    ctx.fillText("N° 32  ·  Come in", w / 2, h / 2);
  }, 1, 1, true);

  const windowEtchTex = makeTexture(512, 128, (ctx, w, h) => {
    ctx.fillStyle = "rgba(232, 204, 152, 0.85)";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = "600 26px Georgia, serif";
    ctx.fillText("Popular tonight", 16, 44);
    ctx.font = "500 16px system-ui, sans-serif";
    ctx.fillStyle = "rgba(232, 204, 152, 0.65)";
    ctx.fillText("What the neighbourhood is watching", 16, 82);
  }, 1, 1, true);

  const aframeTex = makeTexture(256, 384, (ctx, w, h) => {
    ctx.fillStyle = "#191918";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#c9ab78";
    ctx.lineWidth = 4;
    ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.fillStyle = "#efe8dc";
    ctx.textAlign = "center";
    ctx.font = "600 26px Georgia, serif";
    ctx.fillText("OPEN", w / 2, 76);
    ctx.fillText("TONIGHT", w / 2, 112);
    ctx.fillStyle = "#d5b67e";
    ctx.fillRect(72, 134, w - 144, 2);
    ctx.fillStyle = "#d6cfc4";
    ctx.font = "500 16px system-ui, sans-serif";
    ctx.fillText("MEMBERS AT THE DESK", w / 2, 178);
    ctx.fillText("BROWSERS AT", w / 2, 266);
    ctx.fillText("THE WINDOW", w / 2, 294);
  }, 1, 1, true);

  /* =====================================================================
     3. MATERIALS
     ===================================================================== */
  const matSidewalk = new THREE.MeshStandardMaterial({ map: sidewalkTex, roughness: 0.82, metalness: 0.05 });
  const matCurb = new THREE.MeshStandardMaterial({ color: 0x767067, roughness: 0.86, metalness: 0.04 });
  const matAsphalt = new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.7, metalness: 0.08 });
  const matStoneFacade = new THREE.MeshStandardMaterial({ map: stoneFacadeTex, roughness: 0.88, metalness: 0.03 });
  const matNeighborBrick = new THREE.MeshStandardMaterial({ map: brickTex, roughness: 0.9, metalness: 0.02 });
  const matNeighborStone = new THREE.MeshStandardMaterial({ color: 0x6e665c, map: stoneFacadeTex, roughness: 0.9, metalness: 0.02 });
  const matWalnut = new THREE.MeshStandardMaterial({ map: walnutTex, roughness: 0.56, metalness: 0.06 });
  const matDarkTrim = new THREE.MeshStandardMaterial({ color: 0x1e1915, roughness: 0.48, metalness: 0.14 });
  const matBrass = new THREE.MeshStandardMaterial({ color: 0xcfa968, roughness: 0.3, metalness: 0.84 });
  const matCastIron = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.45, metalness: 0.65 });
  const matFoliage = new THREE.MeshStandardMaterial({ color: 0x2c3b2a, roughness: 0.85 });
  const matLeaf = new THREE.MeshStandardMaterial({ color: 0x35502f, roughness: 0.85 });
  const matPlanter = new THREE.MeshStandardMaterial({ color: 0x2a2724, roughness: 0.72, metalness: 0.1 });
  const matLane = new THREE.MeshStandardMaterial({ color: 0xb8b2a6, roughness: 0.85 });
  const matBin = new THREE.MeshStandardMaterial({ color: 0x2f4a3c, roughness: 0.6, metalness: 0.3 });
  const matWelcome = new THREE.MeshStandardMaterial({ color: 0x26201b, roughness: 0.98 });
  // Interior (the materials the room will recolour in Phase 2).
  const matInteriorWall = new THREE.MeshStandardMaterial({ color: 0x26211c, roughness: 0.85, metalness: 0.02 });
  const matInteriorCeiling = new THREE.MeshStandardMaterial({ color: 0x1e1a16, roughness: 0.9 });
  const matInteriorFloor = new THREE.MeshStandardMaterial({ map: floorWoodTex, roughness: 0.42, metalness: 0.08 });
  const matShelfWood = new THREE.MeshStandardMaterial({ color: 0x6d523c, map: walnutTex, roughness: 0.48, metalness: 0.05 });
  const matCounterTop = new THREE.MeshStandardMaterial({ color: 0x9a7650, map: walnutTex, roughness: 0.85, metalness: 0.0 });

  const glassProps = { transparent: true, roughness: 0.08, metalness: 0.1, depthWrite: false };
  const matGlass = new THREE.MeshStandardMaterial({ ...glassProps, color: 0xdbe9f2, opacity: 0.18 });
  const matDoorGlass = new THREE.MeshStandardMaterial({ ...glassProps, color: 0xe6eff5, opacity: 0.22 });

  const signColorTex = createSignTexture(false);
  const signEmissiveTex = createSignTexture(true);
  const matSign = new THREE.MeshStandardMaterial({
    map: signColorTex,
    emissive: new THREE.Color(0xffdfa6),
    emissiveMap: signEmissiveTex,
    emissiveIntensity: 0.85,
    roughness: 0.45,
    metalness: 0.12,
  });
  const matWarmLampBulb = new THREE.MeshStandardMaterial({
    color: 0xfff1d6,
    emissive: new THREE.Color(0xffc978),
    emissiveIntensity: 2.4,
    roughness: 0.2,
  });
  const matShelfLed = new THREE.MeshStandardMaterial({
    color: 0xfff0d4,
    emissive: new THREE.Color(0xffcf87),
    emissiveIntensity: 1.6,
    roughness: 0.3,
  });
  const matUpstairsGlow = new THREE.MeshStandardMaterial({
    color: 0x2f2b26,
    emissive: new THREE.Color(0xffc374),
    emissiveIntensity: 0.55,
    roughness: 0.2,
  });
  const matUpstairsDark = new THREE.MeshStandardMaterial({ color: 0x161a22, roughness: 0.15, metalness: 0.4 });
  const matOpenNeon = new THREE.MeshBasicMaterial({ map: openNeonTex, transparent: true, depthWrite: false, fog: false });
  const matTransom = new THREE.MeshBasicMaterial({ map: transomTex, transparent: true, side: THREE.DoubleSide });
  const matEtch = new THREE.MeshBasicMaterial({ map: windowEtchTex, transparent: true, depthWrite: false });

  /* =====================================================================
     4. GEOMETRY HELPERS: static pieces are merged into one mesh per material
     ===================================================================== */
  function createBatcher() {
    const groups = new Map(); // material -> [geometry]
    function add(geometry, material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
      let g = geometry;
      if (g.index) {
        g = geometry.toNonIndexed();
        geometry.dispose();
      }
      if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
      g.translate(x, y, z);
      if (!groups.has(material)) groups.set(material, []);
      groups.get(material).push(g);
    }
    const box = (w, h, d, material, x, y, z) => add(new THREE.BoxGeometry(w, h, d), material, x, y, z);
    function build(parent) {
      groups.forEach((list, material) => {
        let count = 0;
        list.forEach((g) => (count += g.attributes.position.count));
        const position = new Float32Array(count * 3);
        const normal = new Float32Array(count * 3);
        const uv = new Float32Array(count * 2);
        let at = 0;
        list.forEach((g) => {
          position.set(g.attributes.position.array, at * 3);
          normal.set(g.attributes.normal.array, at * 3);
          uv.set(g.attributes.uv.array, at * 2);
          at += g.attributes.position.count;
          g.dispose();
        });
        const merged = new THREE.BufferGeometry();
        merged.setAttribute("position", new THREE.BufferAttribute(position, 3));
        merged.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
        merged.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
        parent.add(new THREE.Mesh(merged, material));
      });
      groups.clear();
    }
    return { add, box, build };
  }

  const world = createBatcher();
  const B = world.box;
  const lights = { street: [], inside: [] };

  /* =====================================================================
     5. THE STREET
     ===================================================================== */
  B(48, 0.2, 5.0, matSidewalk, 0, -0.1, 1.9);
  B(48, 0.22, 0.22, matCurb, 0, -0.09, 4.46);
  B(56, 0.16, 22.0, matAsphalt, 0, -0.24, 15.5);
  B(56, 0.2, 4.0, matCurb, 0, -0.1, 24.5);
  for (let x = -18; x <= 18; x += 4.6) B(2.2, 0.01, 0.14, matLane, x, -0.155, 11.4);

  // Street lamps (the glow stays on with reduced motion; a lamp never flickers).
  function streetLamp(x, z) {
    world.add(new THREE.CylinderGeometry(0.14, 0.2, 0.85, 10), matCastIron, x, 0.425, z);
    world.add(new THREE.CylinderGeometry(0.055, 0.095, 3.6, 10), matCastIron, x, 2.6, z);
    world.add(new THREE.CylinderGeometry(0.12, 0.08, 0.12, 10), matBrass, x, 4.35, z);
    world.add(new THREE.CylinderGeometry(0.22, 0.14, 0.48, 8), matWarmLampBulb, x, 4.66, z);
    world.add(new THREE.ConeGeometry(0.28, 0.22, 8), matCastIron, x, 5.0, z);
    const light = new THREE.PointLight(0xffbd70, 1.9, 11, 1.6);
    light.position.set(x, 4.55, z + 0.15);
    scene.add(light);
    lights.street.push(light);
  }
  streetLamp(-6.8, 3.95);
  streetLamp(6.8, 3.95);

  // Planters flanking the shop, bollards.
  [-5.75, 5.75].forEach((x) => {
    B(0.66, 0.62, 0.66, matPlanter, x, 0.31, 0.52);
    B(0.72, 0.06, 0.72, matBrass, x, 0.63, 0.52);
    world.add(new THREE.CylinderGeometry(0.04, 0.055, 0.9, 8), matWalnut, x, 0.98, 0.52);
    world.add(new THREE.DodecahedronGeometry(0.42, 1), matFoliage, x, 1.55, 0.52);
    world.add(new THREE.DodecahedronGeometry(0.28, 1), matFoliage, x + 0.2, 1.38, 0.64);
    world.add(new THREE.DodecahedronGeometry(0.26, 1), matFoliage, x - 0.18, 1.42, 0.44);
  });
  [-9.2, -4.8, 4.8, 9.2].forEach((x) => {
    world.add(new THREE.CylinderGeometry(0.07, 0.085, 0.76, 8), matCastIron, x, 0.38, 4.18);
    world.add(new THREE.SphereGeometry(0.072, 8, 6), matBrass, x, 0.78, 4.18);
  });

  // A street tree on the right, bushes in a planter box on the left, a bin.
  world.add(new THREE.CylinderGeometry(0.1, 0.16, 2.6, 8), matWalnut, 9.4, 1.3, 3.4);
  world.add(new THREE.DodecahedronGeometry(1.15, 1), matLeaf, 9.4, 3.3, 3.4);
  world.add(new THREE.DodecahedronGeometry(0.8, 1), matLeaf, 10.1, 2.8, 3.1);
  world.add(new THREE.DodecahedronGeometry(0.75, 1), matLeaf, 8.7, 2.9, 3.7);
  B(1.7, 0.5, 0.6, matPlanter, -8.9, 0.25, 3.3);
  B(1.76, 0.05, 0.66, matBrass, -8.9, 0.52, 3.3);
  [-0.55, 0, 0.55].forEach((dx, i) => {
    world.add(new THREE.DodecahedronGeometry(0.34 + i * 0.03, 1), matFoliage, -8.9 + dx, 0.78, 3.3);
  });
  world.add(new THREE.CylinderGeometry(0.26, 0.23, 0.78, 12), matBin, 4.0, 0.39, 3.55);
  world.add(new THREE.CylinderGeometry(0.28, 0.28, 0.06, 12), matCastIron, 4.0, 0.81, 3.55);

  // The A-frame chalkboard sign (two tilted boards, so it is not merged).
  (function aFrame() {
    const g = new THREE.Group();
    g.position.set(2.38, 0, 1.38);
    g.rotation.y = -0.34;
    const boardMat = new THREE.MeshStandardMaterial({ map: aframeTex, roughness: 0.75 });
    const front = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.88, 0.04), [
      matWalnut, matWalnut, matWalnut, matWalnut, boardMat, matWalnut,
    ]);
    front.position.set(0, 0.44, 0.12);
    front.rotation.x = -0.18;
    g.add(front);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.88, 0.04), matWalnut);
    back.position.set(0, 0.44, -0.12);
    back.rotation.x = 0.18;
    g.add(back);
    scene.add(g);
  })();

  // Fake light and shadow on the ground: warm pools under the lamps and in front of the
  // windows (night only), soft blob shadows under the lamps, bin, cat, tree and planters.
  function radialTexture(stops) {
    return makeTexture(128, 128, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      stops.forEach(([at, colour]) => g.addColorStop(at, colour));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }, 1, 1, false);
  }
  const poolTex = radialTexture([[0, "rgba(255,196,120,1)"], [0.45, "rgba(255,170,90,0.45)"], [1, "rgba(255,150,60,0)"]]);
  const blobTex = radialTexture([[0, "rgba(0,0,0,0.9)"], [0.55, "rgba(0,0,0,0.45)"], [1, "rgba(0,0,0,0)"]]);
  const matPool = new THREE.MeshBasicMaterial({
    map: poolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, fog: false,
  });
  const matBlob = new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, opacity: 0.3, fog: false });
  const decalGeo = new THREE.PlaneGeometry(1, 1);
  decalGeo.rotateX(-Math.PI / 2);
  function decal(material, x, z, sx, sz, y) {
    const mesh = new THREE.Mesh(decalGeo, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, 1, sz);
    mesh.renderOrder = 1;
    scene.add(mesh);
    return mesh;
  }
  // light pools: lamps, windows, door
  [[-6.8, 4.0, 8, 6], [6.8, 4.0, 8, 6], [-3.5, 1.6, 5.2, 3.2], [3.5, 1.6, 5.2, 3.2], [0, 1.2, 3.4, 2.6]].forEach(([x, z, sx, sz]) =>
    decal(matPool, x, z, sx, sz, 0.012)
  );
  // soft shadows: x, z, size
  [[-6.8, 3.95, 0.9], [6.8, 3.95, 0.9], [9.4, 3.4, 3.4], [-8.9, 3.3, 2.2], [4.0, 3.55, 1.0], [-5.75, 0.52, 1.4], [5.75, 0.52, 1.4], [2.38, 1.38, 1.1]].forEach(
    ([x, z, size]) => decal(matBlob, x, z, size, size, 0.014)
  );
  function applyDecals(d) {
    matPool.opacity = 0.62 * (1 - d);
    matPool.visible = matPool.opacity > 0.01;
    matBlob.opacity = THREE.MathUtils.lerp(0.5, 0.28, d);
  }

  // The cat: a low-poly ginger tabby sitting on its haunches on the pavement by the window.
  const catTex = makeTexture(256, 128, (ctx, w, h) => {
    ctx.fillStyle = "#c98a4b";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "rgba(125,70,28,0.75)";
    for (let x = 0; x < w; x += 22) ctx.fillRect(x + ((x / 22) % 2) * 5, 0, 7, h);
    ctx.fillStyle = "rgba(255,230,190,0.18)";
    ctx.fillRect(0, h * 0.7, w, h * 0.3);
  }, 1, 1, true);
  const matFur = new THREE.MeshStandardMaterial({ map: catTex, roughness: 0.95 });
  const matFurLight = new THREE.MeshStandardMaterial({ color: 0xf0d9b8, roughness: 0.95 });
  const matEarInner = new THREE.MeshStandardMaterial({ color: 0xe9a2a0, roughness: 0.9 });
  const matNose = new THREE.MeshStandardMaterial({ color: 0xd9777f, roughness: 0.8 });
  const matCatEye = new THREE.MeshStandardMaterial({ color: 0xb5d94a, emissive: new THREE.Color(0xb5d94a), emissiveIntensity: 0.1, roughness: 0.4 });
  const cat = new THREE.Group();
  cat.position.set(-2.45, 0, 1.55);
  cat.rotation.y = 0.35;
  const catParts = { eyes: [], tip: null };
  (function buildCat() {
    const ball = (r, mat, x, y, z, sx = 1, sy = 1, sz = 1, seg = 9) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, seg, Math.max(5, seg - 3)), mat);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      cat.add(m);
      return m;
    };
    // body: pear shape (small chest on top of a wide bottom), haunches either side
    ball(0.15, matFur, 0, 0.17, -0.02, 1.0, 1.1, 1.05);
    ball(0.115, matFur, 0, 0.3, 0.03, 1.0, 1.1, 1.0);
    ball(0.11, matFur, -0.12, 0.1, -0.04, 0.75, 0.95, 1.25);
    ball(0.11, matFur, 0.12, 0.1, -0.04, 0.75, 0.95, 1.25);
    ball(0.075, matFurLight, 0, 0.27, 0.1, 1.0, 1.2, 0.6, 7); // white bib
    // front legs and paws
    [-0.06, 0.06].forEach((x) => {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.036, 0.25, 7), matFur);
      leg.position.set(x, 0.13, 0.12);
      cat.add(leg);
      ball(0.04, matFurLight, x, 0.025, 0.145, 1.0, 0.65, 1.5, 7);
    });
    // head, muzzle, nose, eyes
    ball(0.105, matFur, 0, 0.47, 0.07, 1.08, 0.95, 0.95, 10);
    ball(0.05, matFurLight, 0, 0.44, 0.165, 1.15, 0.8, 0.9, 7);
    ball(0.014, matNose, 0, 0.455, 0.208, 1.2, 0.8, 0.8, 5);
    [-0.045, 0.045].forEach((x) => {
      const eye = ball(0.016, matCatEye, x, 0.485, 0.158, 1, 1, 0.6, 6);
      catParts.eyes.push(eye);
    });
    // ears: pointed cones with a pink inside
    [-1, 1].forEach((side) => {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.11, 4), matFur);
      ear.position.set(side * 0.07, 0.57, 0.055);
      ear.rotation.set(-0.1, Math.PI / 4, side * -0.28);
      cat.add(ear);
      const inner = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.075, 4), matEarInner);
      inner.position.set(side * 0.068, 0.558, 0.07);
      inner.rotation.copy(ear.rotation);
      cat.add(inner);
    });
    // tail curled around the paws (a tube along a curve), with a tip that twitches
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.08, 0.04, -0.14),
      new THREE.Vector3(0.2, 0.03, -0.08),
      new THREE.Vector3(0.23, 0.03, 0.05),
      new THREE.Vector3(0.17, 0.03, 0.16),
      new THREE.Vector3(0.06, 0.03, 0.2),
    ]);
    cat.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.027, 6), matFur));
    const tip = new THREE.Group();
    tip.position.copy(curve.getPoint(1));
    const tipMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.027, 0.07, 6), matFurLight);
    tipMesh.rotation.z = Math.PI / 2;
    tipMesh.position.x = -0.03;
    tip.add(tipMesh);
    cat.add(tip);
    catParts.tip = tip;
  })();
  scene.add(cat);
  decal(matBlob, -2.4, 1.52, 0.75, 0.75, 0.014);
  function applyCatEyes(d) {
    matCatEye.emissiveIntensity = THREE.MathUtils.lerp(0.75, 0.1, d);
  }
  world.build(scene);

  /* =====================================================================
     6. THE FACADE (calm boutique: limestone, walnut, brass, glass doors, Juliet balconies)
     ===================================================================== */
  const building = createBatcher();
  const F = building.box;

  F(12.2, 5.2, 0.4, matStoneFacade, 0, 6.8, -0.15);
  F(12.6, 0.24, 0.65, matCurb, 0, 4.3, 0.05);
  F(12.7, 0.34, 0.82, matCurb, 0, 9.45, 0.1);

  [-3.5, 0, 3.5].forEach((wx, idx) => {
    F(1.65, 2.35, 0.18, matDarkTrim, wx, 6.65, 0.04);
    F(1.85, 0.12, 0.32, matCurb, wx, 5.44, 0.12);
    F(1.82, 0.1, 0.24, matCurb, wx, 7.86, 0.1);
    F(1.42, 2.1, 0.04, idx === 1 ? matUpstairsGlow : matUpstairsDark, wx, 6.65, 0.08);
    F(0.05, 2.1, 0.07, matDarkTrim, wx, 6.65, 0.11);
    F(1.42, 0.05, 0.07, matDarkTrim, wx, 6.85, 0.11);
    // Juliet balcony: two rails and a few bars (fewer than the reference)
    F(1.76, 0.05, 0.05, matCastIron, wx, 6.18, 0.32);
    F(1.76, 0.05, 0.05, matCastIron, wx, 5.54, 0.32);
    for (let r = -0.8; r <= 0.81; r += 0.2) F(0.028, 0.65, 0.028, matCastIron, wx + r, 5.86, 0.32);
  });

  // The signboard
  F(11.4, 0.92, 0.34, matDarkTrim, 0, 3.74, 0.08);
  const signFace = new THREE.Mesh(new THREE.PlaneGeometry(10.8, 0.84), matSign);
  signFace.position.set(0, 3.74, 0.26);
  scene.add(signFace);

  // Four brass sconces over the sign (a glowing bulb each; the light comes from the sign itself)
  [-4.1, -1.4, 1.4, 4.1].forEach((lx) => {
    building.add(new THREE.CylinderGeometry(0.02, 0.02, 0.45, 6), matBrass, lx, 4.18, 0.38, Math.PI / 2, 0, 0);
    building.add(new THREE.ConeGeometry(0.14, 0.12, 10), matCastIron, lx, 4.12, 0.58);
    building.add(new THREE.SphereGeometry(0.05, 6, 6), matWarmLampBulb, lx, 4.05, 0.58);
  });

  // Pilasters and header beam
  [-5.65, -1.35, 1.35, 5.65].forEach((px) => {
    F(0.5, 3.38, 0.44, matWalnut, px, 1.69, 0.02);
    F(0.56, 0.32, 0.5, matCurb, px, 0.16, 0.03);
    F(0.04, 2.7, 0.04, matBrass, px, 1.85, 0.25);
  });
  F(11.8, 0.24, 0.48, matWalnut, 0, 3.24, 0.02);

  // The recessed doorway
  F(0.14, 3.2, 0.66, matWalnut, -1.08, 1.6, -0.3);
  F(0.14, 3.2, 0.66, matWalnut, 1.08, 1.6, -0.3);
  F(2.25, 0.16, 0.72, matWalnut, 0, 3.16, -0.32);
  building.add(new THREE.CylinderGeometry(0.09, 0.09, 0.03, 10), matWarmLampBulb, 0, 3.07, -0.25);
  const vestibuleLight = new THREE.PointLight(0xffcf88, 1.6, 6.0, 1.5);
  vestibuleLight.position.set(0, 2.95, -0.22);
  scene.add(vestibuleLight);
  F(1.75, 0.02, 0.78, matWelcome, 0, 0.01, -0.18);
  F(2.08, 0.09, 0.14, matWalnut, 0, 2.54, -0.56);
  const transom = new THREE.Mesh(new THREE.PlaneGeometry(1.94, 0.5), matTransom);
  transom.position.set(0, 2.83, -0.56);
  scene.add(transom);

  // The double glass doors, hinged at x = ±0.98
  const doors = { left: new THREE.Group(), right: new THREE.Group() };
  doors.left.position.set(-0.98, 0, -0.56);
  doors.right.position.set(0.98, 0, -0.56);
  scene.add(doors.left, doors.right);
  function doorLeaf(pivot, dir) {
    const leaf = createBatcher();
    const w = 0.965;
    const h = 2.48;
    const cx = dir * (w / 2);
    leaf.box(0.12, h, 0.075, matWalnut, dir * 0.06, h / 2, 0);
    leaf.box(0.12, h, 0.075, matWalnut, dir * (w - 0.06), h / 2, 0);
    leaf.box(w, 0.52, 0.08, matWalnut, cx, 0.26, 0);
    leaf.box(w - 0.1, 0.14, 0.09, matBrass, cx, 0.08, 0);
    leaf.box(w, 0.14, 0.08, matWalnut, cx, h - 0.07, 0);
    leaf.box(w - 0.2, 0.06, 0.06, matWalnut, cx, 1.15, 0);
    leaf.box(w - 0.24, h - 0.66, 0.02, matDoorGlass, cx, 1.44, 0);
    const hx = dir * (w - 0.14);
    [-0.085, 0.085].forEach((hz) => leaf.add(new THREE.CylinderGeometry(0.015, 0.015, 0.52, 8), matBrass, hx, 1.16, hz));
    leaf.build(pivot);
  }
  doorLeaf(doors.left, 1);
  doorLeaf(doors.right, -1);

  // The two shop windows
  function storefrontWindow(cx, isLeft) {
    const w = 3.8;
    F(w, 0.62, 0.34, matWalnut, cx, 0.31, -0.02);
    F(w + 0.04, 0.2, 0.38, matCurb, cx, 0.1, 0.0);
    F(w - 0.42, 0.28, 0.04, matDarkTrim, cx, 0.38, 0.16);
    F(w + 0.1, 0.07, 0.44, matCurb, cx, 0.65, 0.04);
    F(0.09, 2.46, 0.2, matDarkTrim, cx - w / 2 + 0.045, 1.9, -0.04);
    F(0.09, 2.46, 0.2, matDarkTrim, cx + w / 2 - 0.045, 1.9, -0.04);
    F(w, 0.09, 0.2, matDarkTrim, cx, 3.09, -0.04);
    F(w - 0.12, 0.035, 0.08, matBrass, cx, 2.66, -0.02);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.18, 2.38), matGlass);
    glass.position.set(cx, 1.88, -0.02);
    scene.add(glass);
    F(w - 0.1, 0.62, 1.35, matInteriorWall, cx, 0.31, -0.82);
    F(w - 0.16, 0.05, 1.32, matShelfWood, cx, 0.64, -0.82);
    F(w - 0.06, 2.65, 0.1, matInteriorWall, cx, 1.9, -1.52);
    if (isLeft) {
      F(0.12, 2.65, 1.48, matWalnut, cx - w / 2 + 0.04, 1.9, -0.84);
      F(0.12, 2.65, 1.48, matWalnut, cx + w / 2 - 0.04, 1.9, -0.84);
      [1.38, 2.08].forEach((sy) => {
        F(w - 0.42, 0.06, 0.42, matShelfWood, cx, sy, -1.26);
        F(w - 0.56, 0.018, 0.025, matShelfLed, cx, sy - 0.038, -1.16);
      });
      F(w - 0.5, 0.04, 0.05, matCastIron, cx, 3.04, -0.58);
      [-1.1, 0, 1.1].forEach((sx) => {
        building.add(new THREE.CylinderGeometry(0.045, 0.055, 0.14, 8), matCastIron, cx + sx, 2.94, -0.58, 0.42, 0, 0);
      });
      const etch = new THREE.Mesh(new THREE.PlaneGeometry(1.45, 0.36), matEtch);
      etch.position.set(cx - 1.02, 0.92, 0.01);
      scene.add(etch);
      const windowLight = new THREE.PointLight(0xffcb84, 1.7, 5.5, 1.5);
      windowLight.position.set(cx, 2.95, -0.78);
      scene.add(windowLight);
    } else {
      // The reading nook: a bench, a pendant lamp, two framed prints and the neon "Open".
      F(1.85, 0.08, 0.55, matShelfWood, cx, 1.05, -0.95);
      F(0.08, 0.42, 0.48, matCastIron, cx - 0.78, 0.84, -0.95);
      F(0.08, 0.42, 0.48, matCastIron, cx + 0.78, 0.84, -0.95);
      building.add(new THREE.CylinderGeometry(0.01, 0.01, 0.75, 6), matCastIron, cx, 2.72, -0.88);
      building.add(new THREE.SphereGeometry(0.2, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), matBrass, cx, 2.34, -0.88);
      building.add(new THREE.SphereGeometry(0.07, 8, 8), matWarmLampBulb, cx, 2.26, -0.88);
      [-0.7, 0.7].forEach((fx) => {
        F(0.88, 1.15, 0.04, matBrass, cx + fx, 1.98, -1.45);
        F(0.78, 1.05, 0.05, matDarkTrim, cx + fx, 1.98, -1.44);
      });
      const neon = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.44), matOpenNeon);
      neon.position.set(cx, 2.78, -0.3);
      scene.add(neon);
    }
  }
  storefrontWindow(-3.5, true);
  storefrontWindow(3.5, false);
  building.build(scene);

  // The neighbours
  const neighbours = createBatcher();
  function neighbour(xCenter, width, height, matWall, accent) {
    const shop = new THREE.MeshStandardMaterial({ color: accent, roughness: 0.72 });
    const N = neighbours.box;
    N(width, height, 6.0, matWall, xCenter, height / 2, -2.95);
    N(width + 0.15, 0.25, 0.4, matCurb, xCenter, 4.15, 0.12);
    N(width + 0.2, 0.35, 0.5, matCurb, xCenter, height + 0.1, 0.14);
    N(width - 0.8, 3.6, 0.2, shop, xCenter, 1.8, 0.05);
    N(width - 2.0, 2.2, 0.08, matUpstairsDark, xCenter, 1.9, 0.14);
    let lit = 0;
    for (let wy = 5.8; wy < height - 1.0; wy += 2.7) {
      for (let wx = -width * 0.28; wx <= width * 0.28 + 0.01; wx += width * 0.28) {
        N(1.15, 1.7, 0.12, matDarkTrim, xCenter + wx, wy, 0.06);
        N(0.96, 1.5, 0.05, lit++ % 4 === 1 ? matUpstairsGlow : matUpstairsDark, xCenter + wx, wy, 0.11);
      }
    }
  }
  neighbour(-11.2, 10.2, 10.4, matNeighborBrick, 0x26221e);
  neighbour(11.2, 10.2, 11.2, matNeighborStone, 0x222629);
  neighbours.build(scene);

  /* =====================================================================
     7. THE SHOP INSIDE: hall, desk, library wall (kept small)
     ===================================================================== */
  const inside = createBatcher();
  const I = inside.box;
  I(11.4, 0.16, 8.4, matInteriorFloor, 0, -0.08, -4.65);
  I(11.4, 0.2, 8.4, matInteriorCeiling, 0, 3.65, -4.65);
  I(11.4, 3.8, 0.24, matInteriorWall, 0, 1.8, -8.65);
  I(0.24, 3.8, 8.4, matInteriorWall, -5.45, 1.8, -4.65);
  I(0.24, 3.8, 8.4, matInteriorWall, 5.45, 1.8, -4.65);
  [-2.4, -4.5, -6.6].forEach((bz) => {
    I(10.6, 0.14, 0.18, matWalnut, 0, 3.48, bz);
    I(1.1, 0.04, 0.08, matWarmLampBulb, 0, 3.53, bz + 0.7);
  });

  // The reception desk: a wide counter, seen from above at the end of the walk.
  I(4.6, 1.02, 1.5, matWalnut, 0, 0.51, -7.3);
  I(4.72, 0.06, 1.62, matCounterTop, 0, 1.05, -7.3);
  I(4.72, 0.05, 0.05, matDarkTrim, 0, 1.06, -6.49);
  // brass desk lamp
  inside.add(new THREE.CylinderGeometry(0.09, 0.11, 0.05, 10), matBrass, 1.7, 1.1, -7.5);
  inside.add(new THREE.CylinderGeometry(0.015, 0.015, 0.36, 6), matBrass, 1.7, 1.28, -7.5);
  inside.add(new THREE.ConeGeometry(0.16, 0.14, 12), matBrass, 1.7, 1.48, -7.5);
  inside.add(new THREE.SphereGeometry(0.05, 8, 8), matWarmLampBulb, 1.7, 1.41, -7.5);
  // service bell
  inside.add(new THREE.CylinderGeometry(0.11, 0.12, 0.03, 12), matBrass, -1.75, 1.095, -7.45);
  inside.add(new THREE.SphereGeometry(0.095, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), matBrass, -1.75, 1.11, -7.45);
  inside.add(new THREE.SphereGeometry(0.02, 8, 6), matBrass, -1.75, 1.215, -7.45);

  // The library wall on the left (Phase 2 puts the member's DVDs here)
  const lx = -5.22, lz = -4.55;
  I(0.48, 3.35, 5.2, matWalnut, lx, 1.675, lz);
  I(0.08, 2.55, 4.75, matInteriorWall, lx + 0.06, 1.82, lz);
  I(0.56, 0.68, 5.24, matWalnut, lx + 0.04, 0.34, lz);
  I(0.62, 0.06, 5.28, matShelfWood, lx + 0.06, 0.7, lz);
  [-1.8, -0.6, 0.6, 1.8].forEach((cz) => I(0.03, 0.025, 0.24, matBrass, lx + 0.34, 0.52, lz + cz));
  [-2.42, 0, 2.42].forEach((vz) => I(0.44, 2.52, 0.09, matWalnut, lx + 0.06, 1.98, lz + vz));
  [1.42, 2.24].forEach((sy) => {
    I(0.42, 0.065, 4.8, matShelfWood, lx + 0.06, sy, lz);
    I(0.03, 0.018, 4.65, matShelfLed, lx + 0.2, sy - 0.04, lz);
  });
  I(0.03, 0.02, 4.65, matShelfLed, lx + 0.2, 3.04, lz);
  // framed prints on the right wall
  [-2.8, -4.5, -6.2].forEach((rz) => {
    I(0.05, 1.35, 0.96, matBrass, 5.3, 1.88, rz);
    I(0.06, 1.24, 0.85, matDarkTrim, 5.29, 1.88, rz);
  });
  inside.build(scene);

  // Inside lights: one in the hall, one over the desk, one on the library wall
  [
    [0, 3.25, -3.0, 2.0, 10],
    [0, 3.0, -7.6, 1.9, 8],
    [-3.9, 2.45, -4.55, 1.4, 5.5],
  ].forEach(([x, y, z, intensity, distance]) => {
    const light = new THREE.PointLight(0xffcb84, intensity, distance, 1.4);
    light.position.set(x, y, z);
    scene.add(light);
    lights.inside.push({ light, base: intensity });
  });

  /* =====================================================================
     8. SKY AND AMBIENT LIGHT, DUST, RAIN
     ===================================================================== */
  const hemiLight = new THREE.HemisphereLight(0x2c3a58, 0x12100c, 0.2);
  scene.add(hemiLight);
  const skyDirLight = new THREE.DirectionalLight(0x5b78a8, 0.16);
  skyDirLight.position.set(9, 14, 12);
  scene.add(skyDirLight);

  const dustPositions = new Float32Array(80 * 3);
  for (let i = 0; i < 80; i++) {
    dustPositions[i * 3] = (Math.random() - 0.5) * 18;
    dustPositions[i * 3 + 1] = 0.6 + Math.random() * 5.0;
    dustPositions[i * 3 + 2] = 0.5 + Math.random() * 9.5;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPositions, 3));
  const dustMat = new THREE.PointsMaterial({ color: 0xffd9a0, size: 0.035, transparent: true, opacity: 0.35, depthWrite: false });
  const dust = new THREE.Points(dustGeo, dustMat);
  scene.add(dust);

  // Rain: short lines falling in front of the shop. Only at night; slower and sparser with reduced motion.
  const rainCfg = L.rainSettings(reduced);
  const rainTop = 10;
  const rainDrops = new Float32Array(rainCfg.count * 3); // x, y, z of the top of each drop
  for (let i = 0; i < rainCfg.count; i++) {
    rainDrops[i * 3] = (Math.random() - 0.5) * 26;
    rainDrops[i * 3 + 1] = Math.random() * rainTop;
    rainDrops[i * 3 + 2] = 0.8 + Math.random() * 13;
  }
  const rainLines = new Float32Array(rainCfg.count * 6);
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute("position", new THREE.BufferAttribute(rainLines, 3));
  const rainMat = new THREE.LineBasicMaterial({ color: 0xa9bdd8, transparent: true, opacity: rainCfg.opacity, depthWrite: false });
  const rain = new THREE.LineSegments(rainGeo, rainMat);
  rain.frustumCulled = false;
  scene.add(rain);
  function writeRain() {
    for (let i = 0; i < rainCfg.count; i++) {
      const x = rainDrops[i * 3];
      const y = rainDrops[i * 3 + 1];
      const z = rainDrops[i * 3 + 2];
      const k = i * 6;
      rainLines[k] = x;
      rainLines[k + 1] = y;
      rainLines[k + 2] = z;
      rainLines[k + 3] = x - rainCfg.length * 0.12;
      rainLines[k + 4] = y + rainCfg.length;
      rainLines[k + 5] = z;
    }
    rainGeo.attributes.position.needsUpdate = true;
  }
  writeRain();

  /* =====================================================================
     9. POSTERS IN THE LEFT SHOP WINDOW (real posters when they arrive, covers until then)
     ===================================================================== */
  const COVER_COLOURS = ["#7a2e2a", "#2c4a5e", "#4a3b6b", "#35603f", "#7a5a22", "#5a2f4f", "#2f4f55", "#6a3a20"];
  function coverTexture(card, index) {
    return makeTexture(128, 192, (ctx, w, h) => {
      const colour = card && window.RecsysLogic ? window.RecsysLogic.coverFor({ title: card.title, year: card.year, genres: card.genres }).colour : COVER_COLOURS[index % COVER_COLOURS.length];
      ctx.fillStyle = colour;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "rgba(255,255,255,0.12)";
      ctx.fillRect(8, 8, w - 16, h - 16);
      ctx.fillStyle = colour;
      ctx.fillRect(11, 11, w - 22, h - 22);
      if (card && card.title) {
        ctx.fillStyle = "#f4ead6";
        ctx.textAlign = "center";
        ctx.font = "600 14px Georgia, serif";
        const words = card.title.split(" ");
        let line = "";
        let y = h * 0.42;
        words.forEach((word) => {
          if (ctx.measureText(`${line} ${word}`.trim()).width > w - 34 && line) {
            ctx.fillText(line, w / 2, y);
            y += 18;
            line = word;
          } else {
            line = `${line} ${word}`.trim();
          }
        });
        ctx.fillText(line, w / 2, y);
      }
    }, 1, 1, true);
  }

  const posterMeshes = [];
  const slots = L.windowPosterSlots(L.MAX_WINDOW_POSTERS);
  const matCase = new THREE.MeshStandardMaterial({ color: 0x15130f, roughness: 0.6 });
  slots.forEach((slot, i) => {
    const front = new THREE.MeshBasicMaterial({ map: coverTexture(null, i), color: 0xd8d0c0 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.54, 0.03), [matCase, matCase, matCase, matCase, front, matCase]);
    mesh.position.set(-3.5 + slot.x, slot.shelfY + 0.03 + 0.27, -1.24);
    mesh.rotation.set(-0.09, ((i * 37) % 11) * 0.012 - 0.06, 0);
    scene.add(mesh);
    posterMeshes.push(mesh);
  });

  function setPosterTexture(mesh, texture) {
    const front = mesh.material[4];
    if (front.map) front.map.dispose();
    front.map = texture;
    front.needsUpdate = true;
  }

  /** A poster as a texture. fetch + blob (not <img crossOrigin>): Safari can reuse a cached copy that has no CORS headers. */
  async function posterImage(url) {
    let res;
    try {
      res = await fetch(url, { mode: "cors" });
      if (!res.ok) throw new Error(`poster ${res.status}`);
    } catch (e) {
      res = await fetch(url, { mode: "cors", cache: "reload" });
      if (!res.ok) throw new Error(`poster ${res.status}`);
    }
    const blobUrl = URL.createObjectURL(await res.blob());
    try {
      const img = new Image();
      img.src = blobUrl;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  // The posters never block the scene: the plain covers stand there first, a cover with the
  // title replaces it when the list arrives (the API can be slow when it wakes up), and the
  // real poster replaces that when it has loaded. No time limit; a failure is only logged.
  async function loadWindowPosters() {
    if (!Store || !window.RecsysLogic) return;
    let cards = [];
    try {
      const data = await Store.recommend({ n: L.MAX_WINDOW_POSTERS });
      cards = window.RecsysLogic.toCards(data).slice(0, L.MAX_WINDOW_POSTERS);
    } catch (e) {
      console.warn("street3d: no posters for the shop window, plain covers stay", e);
      return;
    }
    cards.forEach(async (card, i) => {
      if (disposed || !posterMeshes[i]) return;
      setPosterTexture(posterMeshes[i], coverTexture(card, i));
      if (!card.posterUrl) return;
      try {
        const img = await posterImage(card.posterUrl);
        if (disposed) return;
        const tex = new THREE.Texture(img);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = maxAniso;
        tex.needsUpdate = true;
        setPosterTexture(posterMeshes[i], tex);
      } catch (e) {
        console.warn(`street3d: poster of "${card.title}" did not load, its cover stays`, e);
      }
    });
  }

  /* =====================================================================
     10. DAY AND NIGHT = THE THEME (data-mode on <html>)
     ===================================================================== */
  const nightHemiSky = new THREE.Color(0x2c3a58);
  const dayHemiSky = new THREE.Color(0xdbe8f5);
  const nightHemiGround = new THREE.Color(0x12100c);
  const dayHemiGround = new THREE.Color(0x7c7162);
  const nightDirCol = new THREE.Color(0x5b78a8);
  const dayDirCol = new THREE.Color(0xfff4df);
  const tmpBg = new THREE.Color();
  const modeNow = () => (html.getAttribute("data-mode") === "light" ? 1 : 0);
  let dayTarget = modeNow();
  let dayFactor = dayTarget;
  let neon = 1;

  function applyDay(d) {
    tmpBg.copy(nightSky).lerp(daySky, d);
    scene.background.copy(tmpBg);
    scene.fog.color.copy(tmpBg);
    scene.fog.density = THREE.MathUtils.lerp(0.03, 0.011, d);
    hemiLight.color.copy(nightHemiSky).lerp(dayHemiSky, d);
    hemiLight.groundColor.copy(nightHemiGround).lerp(dayHemiGround, d);
    hemiLight.intensity = THREE.MathUtils.lerp(0.2, 1.05, d);
    skyDirLight.color.copy(nightDirCol).lerp(dayDirCol, d);
    skyDirLight.intensity = THREE.MathUtils.lerp(0.16, 1.65, d);
    skyDirLight.position.set(THREE.MathUtils.lerp(9, 13, d), THREE.MathUtils.lerp(14, 18, d), THREE.MathUtils.lerp(12, 11, d));
    lights.street.forEach((l) => (l.intensity = THREE.MathUtils.lerp(1.9, 0.0, d)));
    vestibuleLight.intensity = THREE.MathUtils.lerp(1.6, 0.7, d);
    matWarmLampBulb.emissiveIntensity = THREE.MathUtils.lerp(2.4, 0.15, d);
    matUpstairsGlow.emissiveIntensity = THREE.MathUtils.lerp(1.1, 0.0, d);
    matAsphalt.roughness = THREE.MathUtils.lerp(0.68, 0.92, d);
    dustMat.opacity = THREE.MathUtils.lerp(0.34, 0.06, d);
    rainMat.opacity = rainCfg.opacity * (1 - d);
    rain.visible = rainMat.opacity > 0.02;
    renderer.toneMappingExposure = THREE.MathUtils.lerp(1.0, 0.98, d);
    applyDecals(d);
    applyCatEyes(d);
    applyNeon(d);
  }
  // The neon and the sign: a gentle glow, a short double blink now and then (never more than 3 flashes a second).
  function applyNeon(d) {
    matSign.emissiveIntensity = THREE.MathUtils.lerp(1.25, 0.06, d) * neon;
    matOpenNeon.color.setScalar(THREE.MathUtils.lerp(1, 0.45, d) * neon);
  }
  applyDay(dayFactor);

  const onTheme = () => {
    dayTarget = modeNow();
    if (reduced) dayFactor = dayTarget; // no slow sweep
    applyDay(dayFactor);
    ambience(state === "counter" ? "shop" : "street");
  };
  document.addEventListener("disco:theme", onTheme);

  /* =====================================================================
     11. CAMERA FLIGHTS AND DOORS
     ===================================================================== */
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  let anim = null;
  let doorTarget = 0;
  let doorAngle = 0;
  let mouseX = 0;
  let mouseY = 0;
  let smoothX = 0;
  let smoothY = 0;

  /**
   * Moves the camera along a path. With reduced motion there is no flight:
   * a short fade to black, the camera is put at the end, and the fade clears.
   */
  function moveCamera(posPoints, lookPoints, seconds, onDone, fovTo) {
    const last = (a) => a[a.length - 1];
    if (reduced) {
      fade(true, 180);
      setTimeout(() => {
        if (disposed) return;
        camera.position.copy(last(posPoints));
        lookAt.copy(last(lookPoints));
        camera.lookAt(lookAt);
        doorAngle = doorTarget * 1.54;
        applyDoors();
        setFov(fovTo);
        fade(false, 260);
        onDone();
      }, 200);
      return;
    }
    anim = {
      pos: new THREE.CatmullRomCurve3(posPoints, false, "catmullrom", 0.45),
      look: new THREE.CatmullRomCurve3(lookPoints, false, "catmullrom", 0.45),
      duration: seconds,
      elapsed: 0,
      onDone,
      fov0: camera.fov,
      fov1: fovTo == null ? camera.fov : fovTo,
    };
  }

  function setFov(value) {
    if (value == null || camera.fov === value) return;
    camera.fov = value;
    camera.updateProjectionMatrix();
  }

  function applyDoors() {
    doors.left.rotation.y = doorAngle;
    doors.right.rotation.y = -doorAngle;
  }

  function skip() {
    if (anim) anim.elapsed = anim.duration;
  }
  const onSkip = () => {
    if (state === "flying") skip();
  };

  /* =====================================================================
     12. THE PAGE AROUND THE SCENE: header, footer, buttons, fade, counter
     ===================================================================== */
  const fadeEl = document.createElement("div");
  fadeEl.className = "street3d__fade";
  container.appendChild(fadeEl);
  function fade(on, ms) {
    fadeEl.style.transitionDuration = `${ms}ms`;
    fadeEl.classList.toggle("is-on", on);
  }

  const vignette = document.createElement("div");
  vignette.className = "street3d__vignette";
  vignette.setAttribute("aria-hidden", "true");
  container.appendChild(vignette);

  const hud = document.createElement("div");
  hud.className = "street3d__hud";
  const twoD = document.createElement("a");
  twoD.className = "street3d__pill";
  twoD.textContent = "2D view";
  twoD.setAttribute("aria-label", "Switch to the 2D view");
  const backPill = document.createElement("button");
  backPill.type = "button";
  backPill.className = "street3d__pill street3d__back";
  backPill.textContent = "← Back to the street";
  backPill.hidden = true;
  hud.append(backPill, twoD);
  container.appendChild(hud);
  function refreshTwoD() {
    twoD.href = L.twoDHref(state === "counter" ? "counter" : "street", search);
  }
  refreshTwoD();

  const header = document.getElementById("site-header");
  if (header) header.hidden = false;
  const credit = document.querySelector(".site-footer__street");
  if (credit) credit.hidden = false;

  function setState(next) {
    state = next;
    body.classList.toggle("entry--3d-busy", next === "flying" || next === "leaving");
    body.classList.toggle("entry--3d-counter", next === "counter");
    backPill.hidden = next !== "counter";
    refreshTwoD();
  }

  function ambience(trackId) {
    const hook = window.DiscoStreet && window.DiscoStreet.onAmbience;
    if (typeof hook !== "function") return;
    try {
      hook(trackId, { mode: dayTarget ? "day" : "night" });
    } catch (e) {
      console.warn("street3d: onAmbience failed", e);
    }
  }

  /** Fade to black, stop drawing, then go to another page. */
  function leave(href) {
    if (state === "leaving") return;
    setState("leaving");
    const ms = reduced ? 200 : 520;
    fade(true, ms);
    setTimeout(() => {
      stopLoop();
      window.location.assign(Counter ? Counter.carryParams(href, search) : href);
    }, ms + 40);
  }

  /* ---------- the counter: the markup of members.html over the desk ---------- */
  let counterBox = null;
  let counterApi = null;
  let counterReady = null;

  function prepareCounter(focus) {
    if (counterReady) return counterReady;
    counterReady = (async () => {
      const res = await fetch(new URL("members.html", window.location.href).href, { credentials: "same-origin" });
      if (!res.ok) throw new Error(`members.html ${res.status}`);
      const doc = new DOMParser().parseFromString(await res.text(), "text/html");
      const page = doc.querySelector("main.counter-page");
      if (!page || !window.DiscoCounterPage) throw new Error("counter markup missing");
      counterBox = document.createElement("div");
      counterBox.className = "street-counter";
      counterBox.hidden = true;
      counterBox.appendChild(document.importNode(page, true));
      document.body.appendChild(counterBox);
      counterApi = window.DiscoCounterPage.mount(counterBox, { navigate: leave, focus });
    })();
    counterReady.catch(() => {});
    return counterReady;
  }

  async function showCounter(focus) {
    try {
      await prepareCounter(focus);
    } catch (e) {
      console.warn("street3d: the counter could not be shown here, using the 2D counter", e);
      leave("members.html");
      return;
    }
    counterBox.hidden = false;
    // next frame, so the opacity change animates
    requestAnimationFrame(() => counterBox.classList.add("is-on"));
    setState("counter");
    ambience("shop");
    if (focus && counterApi) counterApi.focus(focus);
    else {
      const first = counterBox.querySelector(".counter-fan__pick");
      if (first) first.focus({ preventScroll: true });
    }
  }

  /* ---------- the three walks ---------- */
  function startFlight() {
    setState("flying");
    anim = null;
  }

  function comeIn(options) {
    if (state !== "street" && state !== "window") return;
    const focus = options && options.focus;
    prepareCounter(focus).catch(() => {});
    startFlight();
    doorTarget = 1;
    if (reduced) doorAngle = 1.54;
    const start = camera.position.clone();
    const startLook = lookAt.clone();
    const pos = [
      start,
      new THREE.Vector3(0.0, 1.72, 4.6),
      new THREE.Vector3(0.0, 1.68, 1.2),
      new THREE.Vector3(0.0, 1.68, -0.8),
      new THREE.Vector3(0.0, 1.7, -3.2),
      new THREE.Vector3(0.0, 2.4, -5.0),
      v3(POSES.counter.pos),
    ];
    const look = [
      startLook,
      new THREE.Vector3(0.0, 1.78, -1.5),
      new THREE.Vector3(0.0, 1.72, -4.2),
      new THREE.Vector3(0.0, 1.5, -6.2),
      new THREE.Vector3(0.0, 1.2, -6.9),
      v3(POSES.counter.look),
    ];
    setTimeout(() => moveCamera(pos, look, 4.4, () => showCounter(focus), FOV.counter), reduced ? 0 : 260);
  }

  function browse() {
    if (state !== "street") return;
    startFlight();
    const start = camera.position.clone();
    const startLook = lookAt.clone();
    const pos = [
      start,
      new THREE.Vector3(-1.85, 1.74, 6.85),
      new THREE.Vector3(-3.25, 1.74, 4.75),
      v3(POSES.window.pos),
    ];
    const look = [
      startLook,
      new THREE.Vector3(-1.8, 1.9, -0.3),
      new THREE.Vector3(-3.25, 1.8, -0.8),
      v3(POSES.window.look),
    ];
    moveCamera(pos, look, 2.2, () => {
      setState("window");
      // a moment at the window, then the shelf as a guest
      setTimeout(() => leave("shelf.html"), reduced ? 300 : 700);
    });
  }

  function goToShelf() {
    if (state !== "street") return;
    startFlight();
    doorTarget = 1;
    if (reduced) doorAngle = 1.54;
    const start = camera.position.clone();
    const startLook = lookAt.clone();
    moveCamera(
      [start, new THREE.Vector3(0.0, 1.72, 4.2), new THREE.Vector3(0.0, 1.7, 1.4)],
      [startLook, new THREE.Vector3(0.0, 1.8, -1.0), new THREE.Vector3(0.0, 1.7, -3.0)],
      1.5,
      () => leave("shelf.html")
    );
  }

  function backToStreet() {
    if (state !== "counter") return;
    if (counterBox) {
      counterBox.classList.remove("is-on");
      counterBox.hidden = true;
    }
    startFlight();
    const start = camera.position.clone();
    const startLook = lookAt.clone();
    setTimeout(() => (doorTarget = 0), reduced ? 0 : 1500);
    moveCamera(
      [
        start,
        new THREE.Vector3(0.0, 1.7, -3.0),
        new THREE.Vector3(0.0, 1.68, 0.4),
        new THREE.Vector3(0.0, 1.72, 4.4),
        v3(POSES.street.pos),
      ],
      [
        startLook,
        new THREE.Vector3(0.0, 1.7, -2.5),
        new THREE.Vector3(0.0, 1.78, -0.8),
        new THREE.Vector3(0.0, 1.96, 0.0),
        v3(POSES.street.look),
      ],
      3.2,
      () => {
        setState("street");
        ambience("street");
      },
      FOV.street
    );
  }
  backPill.addEventListener("click", backToStreet);

  /* =====================================================================
     13. THE LOOP (stops while the tab is hidden and after the fade)
     ===================================================================== */
  const clock = new THREE.Clock();
  let raf = 0;
  let neonClock = 0;

  function update(dt) {
    // doors
    if (doorAngle !== doorTarget * 1.54) {
      doorAngle += (doorTarget * 1.54 - doorAngle) * Math.min(1, dt * 4.2);
      if (Math.abs(doorTarget * 1.54 - doorAngle) < 0.002) doorAngle = doorTarget * 1.54;
      applyDoors();
    }
    // day and night
    if (Math.abs(dayTarget - dayFactor) > 0.0005) {
      dayFactor += (dayTarget - dayFactor) * Math.min(1, dt * 3.2);
      if (Math.abs(dayTarget - dayFactor) <= 0.0005) dayFactor = dayTarget;
      applyDay(dayFactor);
    }
    // neon
    neonClock += dt;
    const level = L.neonLevel(neonClock, reduced);
    if (level !== neon) {
      neon = level;
      applyNeon(dayFactor);
    }
    // rain
    if (rain.visible) {
      const fall = rainCfg.speed * dt;
      for (let i = 0; i < rainCfg.count; i++) {
        let y = rainDrops[i * 3 + 1] - fall * (0.85 + (i % 5) * 0.08);
        if (y < 0) y += rainTop;
        rainDrops[i * 3 + 1] = y;
      }
      writeRain();
    }
    // small things that move (not with reduced motion)
    if (!reduced) {
      dust.position.y = Math.sin(neonClock * 0.45) * 0.12;
      dust.position.x = Math.cos(neonClock * 0.25) * 0.18;
    }
    // the cat's small life goes on with reduced motion too: a blink and a twitch of the tail tip
    const idle = L.catIdle(neonClock);
    catParts.eyes.forEach((eye) => (eye.scale.y = 1 - 0.9 * idle.blink));
    catParts.tip.rotation.y = idle.twitch;
    // camera
    smoothX += (mouseX - smoothX) * Math.min(1, dt * 3.5);
    smoothY += (mouseY - smoothY) * Math.min(1, dt * 3.5);
    if (anim) {
      anim.elapsed += dt;
      const raw = Math.min(1, anim.elapsed / anim.duration);
      const t = ease(raw);
      anim.pos.getPoint(t, camera.position);
      anim.look.getPoint(t, lookAt);
      camera.lookAt(lookAt);
      if (anim.fov0 !== anim.fov1) setFov(anim.fov0 + (anim.fov1 - anim.fov0) * t);
      if (raw >= 1) {
        const done = anim.onDone;
        anim = null;
        done();
      }
    } else if (!reduced && (state === "street" || state === "window")) {
      const base = POSES[state];
      camera.position.set(base.pos[0] + smoothX * 0.42, base.pos[1] - smoothY * 0.14, base.pos[2]);
      lookAt.set(base.look[0], base.look[1], base.look[2]);
      camera.lookAt(lookAt);
    }
  }

  function frame() {
    raf = requestAnimationFrame(frame);
    update(Math.min(clock.getDelta(), 0.05));
    renderer.render(scene, camera);
  }
  function startLoop() {
    if (raf || disposed || document.hidden) return;
    clock.getDelta();
    raf = requestAnimationFrame(frame);
  }
  function stopLoop() {
    cancelAnimationFrame(raf);
    raf = 0;
  }
  const onVisibility = () => (document.hidden ? stopLoop() : startLoop());
  document.addEventListener("visibilitychange", onVisibility);

  const onMove = (e) => {
    mouseX = (e.clientX / window.innerWidth - 0.5) * 2;
    mouseY = (e.clientY / window.innerHeight - 0.5) * 2;
  };
  const onResize = () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(L.pixelRatioFor(window.devicePixelRatio));
    renderer.setSize(window.innerWidth, window.innerHeight);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("resize", onResize);
  window.addEventListener("pointerdown", onSkip, true);
  window.addEventListener("keydown", onSkip, true);

  const controller = {
    onFail: null,
    comeIn,
    browse,
    goToShelf,
    skip,
    dispose,
    get state() {
      return state;
    },
  };
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    console.warn("street3d: WebGL context lost");
    if (controller.onFail) controller.onFail(new Error("WebGL context lost"));
  });

  function dispose() {
    if (disposed) return;
    disposed = true;
    stopLoop();
    document.removeEventListener("visibilitychange", onVisibility);
    document.removeEventListener("disco:theme", onTheme);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("resize", onResize);
    window.removeEventListener("pointerdown", onSkip, true);
    window.removeEventListener("keydown", onSkip, true);
    if (counterApi) counterApi.destroy();
    if (counterBox) counterBox.remove();
    scene.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      const materials = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
      materials.forEach((m) => {
        ["map", "emissiveMap"].forEach((k) => m[k] && m[k].dispose());
        m.dispose();
      });
    });
    renderer.dispose();
    renderer.forceContextLoss();
    [fadeEl, vignette, hud, canvas].forEach((node) => node.remove());
    body.classList.remove("entry--3d-busy", "entry--3d-counter");
    if (header) header.hidden = true;
    if (credit) credit.hidden = true;
  }

  /* ---------- the hooks other parts use ---------- */
  window.DiscoStreet = Object.assign(window.DiscoStreet || {}, {
    onAmbience: (window.DiscoStreet && window.DiscoStreet.onAmbience) || null,
    // Later the neon and the sign colour can follow the member's room (no-op for now).
    applyRoomAccent(roomId) {
      void roomId;
    },
  });

  // The first picture, then the loop. The posters load in the background.
  renderer.render(scene, camera);
  startLoop();
  ambience("street");
  loadWindowPosters();
  return controller;
}
