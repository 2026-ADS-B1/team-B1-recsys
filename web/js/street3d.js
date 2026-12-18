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
 *     controller.browse()            walk to the shop window and stop (Step inside, or Back to the street)
 *     controller.goToShelf()         short version for a member with a session
 *     controller.goTo(place, opts)   walk to "street" | "counter" | "shelf" | "aisle" | "corner" | "welcome" (opts.edit: your card at the counter)
 *     controller.skip()              jump to the end of the animation
 *     controller.dispose()
 *     controller.onFail = fn         called if WebGL breaks later (entry.js goes back to the 2D sign)
 *
 *   window.DiscoStreet (set by this file)
 *     onAmbience(trackId, { mode })  hook called with "street" outside and "shop" inside. The sound itself is
 *                                    js/music.js (window.DiscoMusic): the mix follows the place (walks tell it with
 *                                    opts.place), the door bell rings when the doors move, the brass bell on the desk
 *                                    is a button over the 3D bell.
 *     applyRoomAccent(roomId)        puts a room on the inside of the shop: its colours and, for the themed
 *                                    rooms, one signature detail (js/street3d-props.js, js/street-logic.js roomProps).
 *
 * Performance: pixel ratio capped at 1.5, no shadows, static geometry merged by
 * material, 7 point lights, the loop stops while the tab is hidden and after the
 * fade, everything is disposed on leave.
 *
 * The counter is the markup of members.html, wired by members.js (DiscoCounterPage),
 * shown as HTML over the desk. Nothing about signing in is written here.
 *
 * The walk-through: street -> door -> counter -> your shelf wall -> the catalogue aisle -> your films corner, or Just
 * browsing: window -> door -> shelf wall. Any place walks to any other (goTo, the navigation bar, the header links;
 * the stops of a walk are DiscoStreetLogic.routeSteps). The wall (js/street3d-shop.js) shows the films of
 * DiscoStore.recommend as DVD boxes; the aisle (js/street3d-aisle.js) and the corner (js/street3d-corner.js) are made
 * the first time you go there. The stroll, the filter bars and the DVD case (DiscoDVD) work inside the scene. The
 * inside takes the colours of the member's room (applyRoom) and one detail of a themed room (js/street3d-props.js);
 * Noir is black and white in the shaders (js/street3d-gray.js). Editing your card is the desk showing your card and
 * its tools (js/card-editor.js). New members stamp their card in the New members corner (js/street3d-welcome.js). Only
 * the header 2D switch goes to a 2D page (and a browser that cannot do 3D keeps every 2D page, onboarding.html included).
 * One renderer for the whole walk; reduced motion keeps every walk (25% shorter).
 */
import * as THREE from "../vendor/three/three.module.min.js";

// Same look as the reference scene (it was written for r149, before colour management).
THREE.ColorManagement.enabled = false;

const L = window.DiscoStreetLogic;
// The ?v= of this file (cache busting): the files loaded from here get the same one.
const VERSION_QUERY = import.meta.url.includes("?") ? import.meta.url.slice(import.meta.url.indexOf("?")) : "";
const html = document.documentElement;
const body = document.body;

/* Where the camera stands and looks. */
const FOV = { street: 46, counter: 58 }; // the lens opens up a little over the desk
const POSES = {
  street: { pos: [0.0, 1.74, 8.6], look: [0.0, 2.08, 0.0] },
  window: { pos: [-3.5, 1.74, 2.88], look: [-3.5, 1.76, -1.2] },
  // Straight above the middle of the desk, looking down at it like at a table top.
  counter: { pos: [0.0, 3.35, -7.0], look: [0.0, 1.05, -7.14] },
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
  let place = "street"; // the last place you stood: "street" | "counter" | "shelf" (the header 2D / 3D switch goes to its 2D page)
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

  // Neutral wood for the inside: the colour of the room multiplies it (see applyRoom).
  const grainTex = makeTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = "#b9b9b9";
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 220; i++) {
      const alpha = 0.05 + Math.random() * 0.1;
      ctx.fillStyle = Math.random() > 0.5 ? `rgba(40,40,40,${alpha})` : `rgba(255,255,255,${alpha})`;
      ctx.fillRect(Math.random() * w, 0, 1 + Math.random() * 4, h);
    }
  }, 2, 2);
  const floorTex = makeTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = "#b4b4b4";
    ctx.fillRect(0, 0, w, h);
    const planks = 8, pw = w / planks;
    for (let p = 0; p < planks; p++) {
      const v = 168 + ((p * 19) % 30);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(p * pw + 1, 0, pw - 2, h);
      for (let g = 0; g < 20; g++) {
        ctx.fillStyle = "rgba(30,30,30,0.08)";
        ctx.fillRect(p * pw + Math.random() * pw, 0, 1.5, h);
      }
      ctx.fillStyle = "rgba(20,20,20,0.35)";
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

  /** The same "Open" by day: the tubes are off, so crisp pale letters and no glow. */
  const openNeonDayTex = makeTexture(256, 112, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `64px ${LOGO_FONT}`;
    ctx.fillStyle = "#c9a3b3";
    ctx.fillText("Open", w / 2, h / 2);
    ctx.strokeStyle = "#8d6a79";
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
  const matInteriorFloor = new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.42, metalness: 0.08 });
  const matInteriorWood = new THREE.MeshStandardMaterial({ map: grainTex, roughness: 0.56, metalness: 0.06 });
  const matShelfWood = new THREE.MeshStandardMaterial({ map: grainTex, roughness: 0.48, metalness: 0.05 });
  const matCounterTop = new THREE.MeshStandardMaterial({ map: grainTex, roughness: 0.85, metalness: 0.0 });

  const glassProps = { transparent: true, roughness: 0.08, metalness: 0.1, depthWrite: false };
  // Shop window glass: a slight blue-green tint and two faint diagonal reflections.
  const glassTex = makeTexture(256, 512, (ctx, w, h) => {
    ctx.fillStyle = "rgba(128,170,182,0.16)";
    ctx.fillRect(0, 0, w, h);
    [[0.12, 0.2], [0.5, 0.1]].forEach(([x, a]) => {
      const g = ctx.createLinearGradient(x * w, 0, (x + 0.22) * w, 0);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.5, `rgba(255,255,255,${a})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.save();
      ctx.transform(1, 0, -0.55, 1, h * 0.28, 0);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    });
  }, 1, 1, true);
  const matGlass = new THREE.MeshBasicMaterial({ map: glassTex, transparent: true, depthWrite: false });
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
    matBlob.opacity = THREE.MathUtils.lerp(0.5, 0.4, d);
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
    I(10.6, 0.14, 0.18, matInteriorWood, 0, 3.48, bz);
    I(1.1, 0.04, 0.08, matWarmLampBulb, 0, 3.53, bz + 0.7);
  });

  // The reception desk: a wide counter, seen from above at the end of the walk.
  I(4.0, 1.02, 2.5, matInteriorWood, 0, 0.51, -7.0);
  I(4.1, 0.06, 2.6, matCounterTop, 0, 1.05, -7.0);
  I(4.1, 0.05, 0.05, matDarkTrim, 0, 1.06, -5.71);
  // brass desk lamp
  inside.add(new THREE.CylinderGeometry(0.09, 0.11, 0.05, 10), matBrass, 1.85, 1.1, -7.0);
  inside.add(new THREE.CylinderGeometry(0.015, 0.015, 0.36, 6), matBrass, 1.85, 1.28, -7.0);
  inside.add(new THREE.ConeGeometry(0.16, 0.14, 12), matBrass, 1.85, 1.48, -7.0);
  inside.add(new THREE.SphereGeometry(0.05, 8, 8), matWarmLampBulb, 1.85, 1.41, -7.0);
  // service bell (front left corner of the desk)
  inside.add(new THREE.CylinderGeometry(0.11, 0.12, 0.03, 12), matBrass, -1.8, 1.095, -6.0);
  inside.add(new THREE.SphereGeometry(0.095, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), matBrass, -1.8, 1.11, -6.0);
  inside.add(new THREE.SphereGeometry(0.02, 8, 6), matBrass, -1.8, 1.215, -6.0);

  // The library wall on the left (Phase 2 puts the member's DVDs here)
  const lx = -5.22, lz = -4.55;
  // a back panel and a recess (not a solid block): the DVD boxes stand on the boards in front of it
  I(0.12, 3.35, 5.2, matInteriorWood, -5.39, 1.675, lz);
  I(0.06, 2.55, 4.75, matInteriorWall, -5.3, 1.82, lz);
  I(0.56, 0.68, 5.24, matInteriorWood, lx + 0.04, 0.34, lz);
  I(0.62, 0.06, 5.28, matShelfWood, lx + 0.06, 0.7, lz);
  [-1.8, -0.6, 0.6, 1.8].forEach((cz) => I(0.03, 0.025, 0.24, matBrass, lx + 0.34, 0.52, lz + cz));
  [-2.42, 2.42].forEach((vz) => I(0.44, 2.52, 0.09, matInteriorWood, lx + 0.06, 1.98, lz + vz));
  [1.42, 2.24].forEach((sy) => {
    I(0.42, 0.065, 4.8, matShelfWood, lx + 0.06, sy, lz);
    I(0.03, 0.018, 4.65, matShelfLed, lx + 0.2, sy - 0.04, lz);
  });
  I(0.03, 0.02, 4.65, matShelfLed, lx + 0.2, 3.04, lz);
  // The aisle (the catalogue): two facing units along z in the right half of the shop. The camera walks
  // between them, between the door and the desk (js/street3d-aisle.js puts the boxes and the signs on them).
  const A = L.AISLE;
  const aisleMid = (A.zNear + A.zFar) / 2;
  const aisleLen = A.zNear - A.zFar + 0.1;
  [
    { bx: A.westFront - 0.21, back: A.westFront - 0.42, dir: 1 },
    { bx: A.eastFront + 0.21, back: A.eastFront + 0.42, dir: -1 },
  ].forEach(({ bx, back, dir }) => {
    I(0.56, 0.86, aisleLen, matInteriorWood, bx, 0.43, aisleMid); // the cabinet under the boards
    A.rowY.forEach((y) => {
      I(0.42, 0.065, aisleLen - 0.08, matShelfWood, bx, y - 0.0325, aisleMid);
      I(0.03, 0.018, aisleLen - 0.2, matShelfLed, bx + dir * 0.19, y - 0.075, aisleMid);
    });
    I(0.06, 2.55, aisleLen, matInteriorWood, back - dir * 0.03, 1.55, aisleMid); // back panel
    [A.zNear - 0.05, A.zFar + 0.05].forEach((z) => I(0.44, 2.55, 0.09, matInteriorWood, bx, 1.55, z)); // the two ends
    I(0.52, 0.34, aisleLen + 0.08, matInteriorWood, bx, 2.36, aisleMid); // the header the sign hangs on
    [A.zNear - 0.2, A.zFar + 0.2].forEach((z) => I(0.012, 1.1, 0.012, matBrass, bx, 3.0, z)); // wires to the ceiling
  });

  // The member's corner (js/street3d-corner.js): your films on the right wall behind the aisle, your framed card
  // and a chalkboard on the back wall.
  const C = L.CORNER;
  I(0.56, 0.86, 2.5, matInteriorWood, C.filmsFront + 0.21, 0.43, -7.2);
  C.rowY.forEach((y) => {
    I(0.42, 0.065, 2.42, matShelfWood, C.filmsFront + 0.21, y - 0.0325, -7.2);
    I(0.03, 0.018, 2.3, matShelfLed, C.filmsFront + 0.02, y - 0.075, -7.2);
  });
  [-5.98, -8.42].forEach((z) => I(0.44, 2.55, 0.09, matInteriorWood, C.filmsFront + 0.21, 1.55, z));
  I(0.06, 2.55, 2.5, matInteriorWood, 5.35, 1.55, -7.2);
  I(1.3, 0.95, 0.06, matBrass, 2.85, 1.55, C.backZ + 0.03); // the frame of your card
  I(1.2, 0.85, 0.03, matDarkTrim, 2.85, 1.55, C.backZ + 0.05);
  I(1.3, 1.06, 0.06, matInteriorWood, 4.2, 1.55, C.backZ + 0.03); // the frame of the chalkboard
  I(0.9, 0.05, 0.14, matInteriorWood, 4.2, 1.0, C.backZ + 0.1); // its chalk ledge
  // The New members corner (js/street3d-welcome.js): a low unit on the back wall, left of the desk, with two boards for
  // the tasting shelf, a frame for the stamp board above it, and a small table at its side.
  const Wc = L.WELCOME;
  I(2.1, 0.85, 0.56, matInteriorWood, Wc.x, 0.425, Wc.wallZ + 0.28);
  Wc.rowY.forEach((y) => {
    I(2.0, 0.065, 0.42, matShelfWood, Wc.x, y - 0.0325, Wc.wallZ + 0.21);
    I(1.9, 0.018, 0.03, matShelfLed, Wc.x, y - 0.075, Wc.wallZ + 0.4);
  });
  [-1.02, 1.02].forEach((dx) => I(0.09, 1.2, 0.44, matInteriorWood, Wc.x + dx, 1.45, Wc.wallZ + 0.22));
  I(2.0, 1.2, 0.05, matInteriorWood, Wc.x, 1.45, Wc.wallZ + 0.025); // the back of the shelf
  I(Wc.boardW + 0.14, Wc.boardH + 0.14, 0.06, matInteriorWood, Wc.x, Wc.boardY, Wc.wallZ + 0.035); // the frame of the stamp board
  I(0.75, 0.04, 0.7, matInteriorWood, -4.575, 0.76, -7.6); // the table
  [[-4.9, -7.9], [-4.25, -7.9], [-4.9, -7.3], [-4.25, -7.3]].forEach(([lx2, lz2]) => I(0.05, 0.74, 0.05, matDarkTrim, lx2 + 0.04, 0.37, lz2 + 0.02));
  I(0.2, 0.012, 0.14, matBrass, -4.5, 0.786, -7.55); // the stamp pad
  inside.build(scene);

  // Inside lights: one in the hall, one over the desk, one on the library wall
  [
    [0, 3.25, -3.0, 2.0, 10],
    [0, 3.3, -7.0, 1.1, 7],
    [-3.9, 2.45, -4.55, 1.4, 5.5],
    [L.WELCOME.x, 3.1, -6.6, 1.3, 6],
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
  // real poster replaces that when it has loaded. No time limit; a failure is logged with
  // "street3d:" and tried again the next time you stand in the street.
  // The window shows tonight's popular films, the same for everybody: the list is asked for as a
  // guest (a member's own recommendations are often films without a poster).
  let windowState = "idle"; // "idle" | "loading" | "done" | "failed"
  async function loadWindowPosters() {
    if (windowState === "loading" || windowState === "done" || disposed) return;
    if (!Store || !window.RecsysLogic) {
      console.warn("street3d: no posters for the shop window (the store or the card logic is missing), plain covers stay");
      windowState = "failed";
      return;
    }
    windowState = "loading";
    let cards = [];
    try {
      const data = await Store.recommend({ n: 20, guest: true });
      cards = L.windowPicks(window.RecsysLogic.toCards(data), L.MAX_WINDOW_POSTERS);
      if (!cards.length) throw new Error("the list of popular films is empty");
    } catch (e) {
      console.warn("street3d: no posters for the shop window, plain covers stay", e);
      windowState = "failed";
      return;
    }
    if (disposed) return;
    windowState = "done";
    let loaded = 0;
    await Promise.all(
      cards.map(async (card, i) => {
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
          loaded += 1;
        } catch (e) {
          console.warn(`street3d: poster of "${card.title}" did not load, its cover stays`, e);
        }
      })
    );
    if (!disposed && !loaded && cards.some((card) => card.posterUrl)) windowState = "failed"; // none arrived: try again later
  }

  /* =====================================================================
     10. DAY AND NIGHT = THE THEME (data-mode on <html>)
     ===================================================================== */
  const nightHemiSky = new THREE.Color(0x2c3a58);
  const dayHemiSky = new THREE.Color(0xcfdceb);
  const nightHemiGround = new THREE.Color(0x12100c);
  const dayHemiGround = new THREE.Color(0x6a5f52);
  const nightDirCol = new THREE.Color(0x5b78a8);
  const dayDirCol = new THREE.Color(0xffe0b0); // a warm, low sun from the side
  const tmpBg = new THREE.Color();
  const modeNow = () => (html.getAttribute("data-mode") === "light" ? 1 : 0);
  let dayTarget = modeNow();
  let dayFactor = dayTarget;
  let neon = 1;
  let lastLook = null; // the colours of the shop inside (applyRoom); painted again when the light changes
  let indoor = 0; // 0 outside, 1 inside the shop: the sky light is dimmed inside (there are no walls to stop it)

  function applyDay(d) {
    tmpBg.copy(nightSky).lerp(daySky, d);
    scene.background.copy(tmpBg);
    scene.fog.color.copy(tmpBg);
    scene.fog.density = THREE.MathUtils.lerp(0.03, 0.011, d);
    hemiLight.color.copy(nightHemiSky).lerp(dayHemiSky, d);
    hemiLight.groundColor.copy(nightHemiGround).lerp(dayHemiGround, d);
    hemiLight.intensity = THREE.MathUtils.lerp(0.2, 0.5, d) * (1 - 0.6 * indoor);
    skyDirLight.color.copy(nightDirCol).lerp(dayDirCol, d);
    skyDirLight.intensity = THREE.MathUtils.lerp(0.16, 1.35, d) * (1 - 0.8 * indoor);
    skyDirLight.position.set(THREE.MathUtils.lerp(9, 15, d), THREE.MathUtils.lerp(14, 9, d), THREE.MathUtils.lerp(12, 7, d));
    lights.street.forEach((l) => (l.intensity = THREE.MathUtils.lerp(1.9, 0.0, d)));
    vestibuleLight.intensity = THREE.MathUtils.lerp(1.6, 0.7, d);
    matWarmLampBulb.emissiveIntensity = THREE.MathUtils.lerp(2.4, 0.15, d);
    matUpstairsGlow.emissiveIntensity = THREE.MathUtils.lerp(1.1, 0.0, d);
    matAsphalt.roughness = THREE.MathUtils.lerp(0.68, 0.92, d);
    dustMat.opacity = THREE.MathUtils.lerp(0.34, 0.06, d);
    rainMat.opacity = rainCfg.opacity * (1 - d);
    rain.visible = rainMat.opacity > 0.02;
    renderer.toneMappingExposure = THREE.MathUtils.lerp(1.0, 0.82, d);
    matGlass.opacity = THREE.MathUtils.lerp(0.7, 1, d);
    matEtch.color.setScalar(THREE.MathUtils.lerp(1, 0.4, d)); // the gold lettering on the glass stays readable by day
    paintInterior();
    applyDecals(d);
    applyCatEyes(d);
    applyNeon(d);
  }
  // The neon and the sign: a gentle glow, a short double blink now and then (never more than 3 flashes a second).
  function applyNeon(d) {
    matSign.emissiveIntensity = THREE.MathUtils.lerp(1.25, 0.06, d) * neon;
    const dayLook = d > 0.5;
    const wanted = dayLook ? openNeonDayTex : openNeonTex;
    if (matOpenNeon.map !== wanted) {
      matOpenNeon.map = wanted;
      matOpenNeon.needsUpdate = true;
    }
    matOpenNeon.color.setScalar(dayLook ? 0.9 : neon); // off by day; it only glows at night
  }
  applyDay(dayFactor);

  const onTheme = () => {
    dayTarget = modeNow();
    if (reduced) dayFactor = dayTarget; // no slow sweep
    applyDay(dayFactor);
    applyRoom();
    ambience(state === "street" || state === "window" ? "street" : "shop");
  };
  document.addEventListener("disco:theme", onTheme);

  /* =====================================================================
     11. THE ROOM: the inside takes the colours of the member's room (Phase 2a)
     The colours are read from the custom properties of styles/tokens.css with a probe
     element (never copied here); DiscoStreetLogic.roomLook turns them into material colours.
     Outside (street and facade) stays the same for everybody. Guests get Walnut.
     ===================================================================== */
  let loopReady = false; // set when the scene is built (needsFrame does nothing before)
  const probe = document.createElement("div");
  probe.hidden = true;
  document.body.appendChild(probe);
  let roomOverride = null;
  let props = null; // the signature details of the themed rooms (js/street3d-props.js), made after the shop
  let aisle = null; // the catalogue aisle (js/street3d-aisle.js), made the first time you go there
  let corner = null; // your films corner (js/street3d-corner.js), the same
  let welcome = null; // the New members corner, onboarding in 3D (js/street3d-welcome.js), the same
  let nav = null; // the navigation bar over the scene
  let navPlace = "street"; // the place the navigation bar marks (where you are, or where you are walking to)
  let editing = false; // the desk shows your card and its tools instead of the demo cards
  const WOOD_BOOST = 1.4; // the neutral wood textures are mid grey: the room colour is multiplied by this

  function tokensFor(roomId, mode) {
    probe.setAttribute("data-room", roomId);
    probe.setAttribute("data-mode", mode);
    const style = getComputedStyle(probe);
    const out = {};
    ["bg", "surface", "header", "border", "accent"].forEach((name) => (out[name] = style.getPropertyValue(`--${name}`).trim()));
    return out;
  }

  function shopRoom() {
    const Rooms = window.DiscoRooms;
    const wanted = roomOverride || (member && member.card_style) || "walnut";
    return Rooms ? Rooms.resolveRoom(wanted) : "walnut";
  }

  /** The inside seen from the street by day is darker than the street (there are no walls to stop the sun). */
  function paintInterior() {
    if (!lastLook) return;
    const look = lastLook;
    const outsideByDay = dayFactor * (1 - indoor);
    const dim = 1 - 0.5 * outsideByDay;
    warm.setRGB(1, 1 - 0.07 * outsideByDay, 1 - 0.2 * outsideByDay); // warm light inside, seen from the street
    const c = (hex, boost) => tmpColor.set(hex).multiplyScalar(dim * (boost || 1)).multiply(warm);
    matInteriorWall.color.copy(c(look.wall));
    matInteriorCeiling.color.copy(c(look.ceiling));
    matInteriorFloor.color.copy(c(look.floor, WOOD_BOOST));
    matInteriorWood.color.copy(c(look.wood, WOOD_BOOST));
    // Punk: brushed steel instead of wood (the props set shelfColor); every other room: its own wood
    const steel = props && props.shelfColor;
    matShelfWood.color.copy(c(steel || look.shelf, steel ? 1 : WOOD_BOOST));
    matCounterTop.color.copy(c(look.counter, 1.15));
    lights.inside.forEach(({ light, base }) => {
      light.color.set(look.light);
      light.intensity = base * look.lightScale;
    });
  }
  const tmpColor = new THREE.Color();
  const warm = new THREE.Color();

  function applyRoom() {
    if (disposed) return;
    const mode = html.getAttribute("data-mode") === "light" ? "light" : "dark";
    const room = shopRoom();
    const tokens = tokensFor(room, mode);
    lastLook = L.roomLook(tokens, mode);
    if (props) props.apply(room, tokens, mode); // before the colours: the steel shelves change them
    paintInterior();
    needsFrame();
  }
  applyRoom();

  /* =====================================================================
     12. CAMERA WALKS AND DOORS (the choreography of the reference demo)
     Same paths with reduced motion, only 25% shorter, and no idle sway.
     ===================================================================== */
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  let anim = null;
  let pendingStart = null; // the walk that waits for the doors (about 0.28 s in the demo)
  let doorTarget = 0;
  let doorAngle = 0;
  let mouseX = 0;
  let mouseY = 0;
  let smoothX = 0;
  let smoothY = 0;
  const timers = new Set();
  function later(fn, ms) {
    const id = setTimeout(() => {
      timers.delete(id);
      if (!disposed) fn();
    }, ms);
    timers.add(id);
    return id;
  }

  const P = (x, y, z) => new THREE.Vector3(x, y, z);
  const COUNTER = { pos: v3(POSES.counter.pos), look: v3(POSES.counter.look) };
  const STREET = { pos: v3(POSES.street.pos), look: v3(POSES.street.look) };
  const shelfPose = (z) => ({ pos: P(-2.35, 1.74, z), look: P(-5.0, 2.0, z) });

  function setFov(value) {
    if (value == null || camera.fov === value) return;
    camera.fov = value;
    camera.updateProjectionMatrix();
  }

  /**
   * A camera walk. opts: pos[], look[] (the points after the start; the start is wherever the
   * camera is), seconds, fov, doors ("open" now / "close" at closeAt of the walk), delay (s, the doors
   * go first), onDone. A key or a click jumps to the end (skip).
   */
  function walk(opts) {
    setState("flying");
    anim = null;
    const k = reduced ? 0.75 : 1;
    const seconds = L.flightSeconds(opts.seconds, reduced);
    if (opts.doors === "open") doorTarget = 1;
    if (opts.doors === "close") later(() => (doorTarget = 0), (opts.closeAt || 0.6) * seconds * 1000);
    musicWalk(opts, seconds);
    const start = () => {
      pendingStart = null;
      anim = {
        pos: new THREE.CatmullRomCurve3([camera.position.clone(), ...opts.pos], false, "catmullrom", 0.45),
        look: new THREE.CatmullRomCurve3([lookAt.clone(), ...opts.look], false, "catmullrom", 0.45),
        duration: seconds,
        elapsed: 0,
        onDone: opts.onDone || (() => {}),
        fov0: camera.fov,
        fov1: opts.fov == null ? camera.fov : opts.fov,
      };
      needsFrame();
    };
    const delay = (opts.delay || 0) * 1000 * k;
    if (delay > 0) {
      const id = later(start, delay);
      pendingStart = () => {
        clearTimeout(id);
        timers.delete(id);
        start();
      };
    } else {
      start();
    }
  }

  function skip() {
    if (pendingStart) pendingStart();
    if (anim) anim.elapsed = anim.duration;
  }
  const onSkip = () => {
    if (state === "flying") skip();
  };

  function applyDoors() {
    doors.left.rotation.y = doorAngle;
    doors.right.rotation.y = -doorAngle;
  }

  /* =====================================================================
     13. THE PAGE AROUND THE SCENE: header, footer, buttons, fade, counter, shelf bar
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
  const backPill = document.createElement("button");
  backPill.type = "button";
  backPill.className = "street3d__pill street3d__back";
  backPill.textContent = "← Back to the street";
  backPill.hidden = true;
  hud.append(backPill);
  document.body.appendChild(hud); // on the page, above the papers of the counter

  // The brass bell on the desk. A real button sits over it (placed from the 3D position), so it can be clicked
  // and reached with the keyboard. Only at the counter, and only where there is music to ring it for.
  const BELL_AT = new THREE.Vector3(-1.8, 1.16, -6.0);
  const bellButton = document.createElement("button");
  bellButton.type = "button";
  bellButton.className = "street3d__bell";
  bellButton.setAttribute("aria-label", "Ring the bell");
  bellButton.hidden = true;
  bellButton.addEventListener("click", () => music((m) => m.counterBell()));
  document.body.appendChild(bellButton);
  function layoutBell() {
    const m = window.DiscoMusic;
    bellButton.hidden = state !== "counter" || !(m && m.supported());
    if (bellButton.hidden) return;
    camera.updateMatrixWorld();
    const p = BELL_AT.clone().project(camera);
    const box = canvas.getBoundingClientRect();
    bellButton.style.left = `${box.left + (p.x * 0.5 + 0.5) * box.width}px`;
    bellButton.style.top = `${box.top + (-p.y * 0.5 + 0.5) * box.height}px`;
  }
  window.addEventListener("resize", layoutBell);

  // At the shop window the guest decides: nothing happens by itself.
  const windowBar = document.createElement("div");
  windowBar.className = "window-bar";
  windowBar.hidden = true;
  windowBar.setAttribute("role", "group");
  windowBar.setAttribute("aria-label", "At the shop window");
  document.body.appendChild(windowBar);
  L.windowChoices().forEach((choice, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = i === 0 ? "button button--primary" : "button button--secondary";
    button.textContent = choice.label;
    button.addEventListener("click", () => (choice.id === "step-inside" ? comeIn() : backFromWindow()));
    windowBar.appendChild(button);
  });

  const header = document.getElementById("site-header");
  if (header) header.hidden = false;
  const credit = document.querySelector(".site-footer__street");
  if (credit) credit.hidden = false;

  function setState(next) {
    state = next;
    body.classList.toggle("entry--3d-busy", next === "flying" || next === "leaving");
    body.classList.toggle("entry--3d-counter", next === "counter");
    body.classList.toggle("entry--3d-shelf", next === "shelf");
    body.classList.toggle("entry--3d-aisle", next === "aisle");
    body.classList.toggle("entry--3d-corner", next === "corner");
    body.classList.toggle("entry--3d-welcome", next === "welcome");
    if (aisle && next !== "aisle") aisle.hide();
    if (corner && next !== "corner") corner.hide();
    if (welcome && next !== "welcome") welcome.hide();
    backPill.hidden = next !== "counter" || editing;
    windowBar.hidden = next !== "window";
    if (bar) bar.root.hidden = next !== "shelf";
    if ((next === "street" || next === "window") && windowState === "failed") loadWindowPosters();
    if (next === "street" || next === "window") place = "street";
    else if (next === "counter" || next === "shelf" || next === "aisle" || next === "corner" || next === "welcome") place = next;
    if (next !== "flying" && next !== "leaving") navPlace = L.placeOfState(next);
    layoutBell();
    if (PLACE_OF_STATE[next]) music((m) => m.setPlace(PLACE_OF_STATE[next], 0.5)); // a walk already did this: no change
    syncNav();
    canvas.style.cursor = "";
    needsFrame();
  }

  function setUrl(shop) {
    // So that a reload (Sign out reloads the page) lands where you are.
    try {
      const keep = new URLSearchParams();
      ["store", "api"].forEach((key) => new URLSearchParams(search).has(key) && keep.set(key, new URLSearchParams(search).get(key)));
      if (shop) keep.set("shop", shop === true ? "shelf" : shop);
      const text = keep.toString();
      window.history.replaceState(null, "", `index.html${text ? `?${text}` : ""}`);
    } catch (e) {
      /* the address stays */
    }
  }

  /* ---------- music (js/music.js): the mix follows the place, the bell follows the doors ---------- */
  const PLACE_OF_STATE = { street: "street", window: "window", counter: "counter", shelf: "shelf", aisle: "aisle", corner: "corner", welcome: "welcome" };
  function music(fn) {
    const m = window.DiscoMusic;
    if (!m) return;
    try {
      fn(m);
    } catch (e) {
      console.warn("street3d: the music failed", e);
    }
  }

  /**
   * A walk to opts.place changes the mix along the way: through the door the low-pass opens while you cross the
   * threshold; leaving, it closes once the doors shut. The door bell rings when the doors start to move.
   * seconds is already the shortened time of reduced motion.
   */
  function musicWalk(opts, seconds) {
    if (opts.place) {
      let delay = 0;
      let length = seconds;
      if (opts.doors === "open") {
        delay = 0.25 * seconds;
        length = 0.5 * seconds;
      } else if (opts.doors === "close") {
        delay = 0.9 * (opts.closeAt || 0.6) * seconds;
        length = 0.3 * seconds;
      }
      music((m) => m.setPlace(opts.place, length, { delay }));
    }
    if (opts.doors === "open") music((m) => m.doorBell()); // the doors start to move now
    if (opts.doors === "close") later(() => music((m) => m.doorBell()), (opts.closeAt || 0.6) * seconds * 1000);
  }

  function ambience(trackId) {
    music((m) => m.setMode(dayTarget ? "day" : "night"));
    const hook = window.DiscoStreet && window.DiscoStreet.onAmbience;
    if (typeof hook !== "function") return;
    try {
      hook(trackId, { mode: dayTarget ? "day" : "night" });
    } catch (e) {
      console.warn("street3d: onAmbience failed", e);
    }
  }

  /** Where you stood on the shelf, kept while you visit a 2D page. */
  const SPOT_KEY = "disco.spot";
  function saveSpot() {
    try {
      window.sessionStorage.setItem(SPOT_KEY, L.encodeSpot({ z: strollTarget, ...filter }));
    } catch (e) {
      /* you come back to the start of the wall */
    }
  }
  function takeSpot() {
    try {
      const spot = L.decodeSpot(window.sessionStorage.getItem(SPOT_KEY));
      window.sessionStorage.removeItem(SPOT_KEY);
      return spot;
    } catch (e) {
      return null;
    }
  }

  /** Fade to black, stop drawing, then go to another page. */
  function leave(href, options) {
    if (state === "leaving") return;
    if (options && options.saveSpot) saveSpot();
    setState("leaving");
    const ms = reduced ? 390 : 520;
    fade(true, ms);
    later(() => {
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
      counterApi = window.DiscoCounterPage.mount(counterBox, {
        navigate: (href) => leave(href),
        focus,
        onSignedIn: (m, info) => signedInAtCounter(m, info && info.isNew),
        onStartCard: (m) => signedInAtCounter(m, true),
      });
      decorateCounter(counterBox.querySelector(".counter-page"), focus);
    })();
    counterReady.catch(() => {});
    return counterReady;
  }

  const PEN_SVG =
    '<svg viewBox="0 0 220 36" width="220" height="36" aria-hidden="true" focusable="false">' +
    '<defs><linearGradient id="pen-barrel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2d3b66"/><stop offset="0.5" stop-color="#1a2342"/><stop offset="1" stop-color="#0f1530"/></linearGradient></defs>' +
    '<rect x="26" y="9" width="148" height="18" rx="9" fill="url(#pen-barrel)"/>' +
    '<rect x="62" y="9" width="6" height="18" fill="#d9b86a"/><rect x="150" y="9" width="5" height="18" fill="#d9b86a"/>' +
    '<rect x="70" y="12" width="70" height="2.5" rx="1.2" fill="#ffffff" opacity="0.22"/>' +
    '<path d="M174 10 L206 18 L174 26 Z" fill="#d9b86a"/><path d="M174 14 L196 18 L174 22 Z" fill="#b9953f"/>' +
    '<circle cx="204" cy="18" r="1.4" fill="#4a3a14"/><rect x="14" y="13" width="14" height="10" rx="4" fill="#d9b86a"/>' +
    "</svg>";

  /** The extras of the desk: the paper tabs, a fountain pen, and for guests the Just browsing sign. */
  let browseButton = null;
  function decorateCounter(page, focus) {
    const desk = page.querySelector(".counter-desk");
    const slip = page.querySelector("#sign-in");
    const join = page.querySelector("#join");
    const tabs = el("div", "paper-tabs");
    const names = { join: "Become a member", signin: "Sign in" };
    function setFront(id, focusField) {
      desk.dataset.front = id;
      tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.paper === id)));
      if (focusField && counterApi) counterApi.focus(id === "signin" ? "signin-username" : "join-name");
    }
    Object.keys(names).forEach((id) => {
      const tab = el("button", "paper-tab", names[id]);
      tab.type = "button";
      tab.dataset.paper = id;
      tab.addEventListener("click", () => setFront(id, true));
      tabs.appendChild(tab);
    });
    desk.prepend(tabs);
    // pressing the paper that lies behind brings it to the front
    slip.addEventListener("pointerdown", () => desk.dataset.front !== "signin" && setFront("signin"), true);
    join.addEventListener("pointerdown", () => desk.dataset.front !== "join" && setFront("join"), true);
    setFront(focus && String(focus).startsWith("signin") ? "signin" : "join");

    const pen = el("div", "desk-pen");
    pen.setAttribute("aria-hidden", "true");
    pen.insertAdjacentHTML("afterbegin", PEN_SVG); // static markup written here
    desk.appendChild(pen);

    // Just browsing: a small sign on the desk, next to the bell, for guests
    browseButton = el("button", "desk-browse");
    browseButton.type = "button";
    browseButton.append(el("span", "desk-browse__kicker", "Just browsing"), el("span", "desk-browse__text", "show me tonight's popular films →"));
    browseButton.setAttribute("aria-label", L.BROWSE_SIGN);
    browseButton.addEventListener("click", () => {
      hideCounter();
      walkCounterToShelf();
    });
    page.appendChild(browseButton);
  }

  function layoutCounter() {
    if (counterBox) counterBox.style.setProperty("--s", String(L.deskScale(window.innerWidth, window.innerHeight)));
  }

  async function showCounter(focus) {
    try {
      await prepareCounter(focus);
    } catch (e) {
      console.warn("street3d: the counter could not be shown here, using the 2D counter", e);
      if (window.DiscoView) window.DiscoView.forceTwoD(); // else members.html would send us back here
      leave("members.html");
      return;
    }
    if (browseButton) browseButton.hidden = !L.counterChoices(member).includes("browse");
    layoutCounter();
    counterBox.hidden = false;
    requestAnimationFrame(() => counterBox.classList.add("is-on"));
    setState("counter");
    setUrl("counter");
    ambience("shop");
    if (focus && counterApi) counterApi.focus(focus);
    else {
      const first = counterBox.querySelector(".counter-fan__pick");
      if (first) first.focus({ preventScroll: true });
    }
  }

  function hideCounter() {
    if (!counterBox) return;
    counterBox.classList.remove("is-on");
    counterBox.hidden = true;
  }

  /* =====================================================================
     14. THE SHELF WALL: stock, stroll, hover, DVD case
     ===================================================================== */
  const { createShop } = await import(new URL(`./street3d-shop.js${VERSION_QUERY}`, import.meta.url).href);
  // Noir: black and white inside, in the shaders of the scene only (the HTML over it keeps its colours)
  const { createGray } = await import(new URL(`./street3d-gray.js${VERSION_QUERY}`, import.meta.url).href);
  const gray = createGray(THREE);
  const shop = createShop({ THREE, scene, camera, L, maxAniso, gray });
  const { createProps } = await import(new URL(`./street3d-props.js${VERSION_QUERY}`, import.meta.url).href);
  props = createProps({ THREE, scene, L, shelfMaterial: matShelfWood, reduced, grayable: (object) => gray.patchObject(object) });
  props.restyle = (style) => shop.setPlaqueStyle(style);
  applyRoom(); // puts the details of the room on (and the plaque style)

  let rows = [];
  let movies = [];
  let slotOf = []; // z of each film (in the order of `movies`)
  let range = L.strollRange(1);
  let strollZ = range.max;
  let strollTarget = range.max;
  let strollVel = 0;
  let dvdOpen = false;
  let filter = { mood: "", genre: "" };
  let stockRequest = 0;
  let firstStock = true;
  let stockFor = null; // id of the member the wall is stocked for ("guest" for none)
  const API_BASE = (new URLSearchParams(search).get("api") || "").replace(/\/$/, "");

  let shelfScripts = null;
  /** The shelf logic and the DVD case (the same files shelf.html uses), loaded only when the shelf is needed. */
  function ensureShelfScripts() {
    if (shelfScripts) return shelfScripts;
    const files = [
      ["DiscoShelfLogic", "shelf-logic.js"],
      ["RecsysPoster", "poster.js"],
      ["DiscoBox", "box.js"],
      ["DiscoPhysics", "physics.js"],
      ["DiscoCaseLogic", "case-logic.js"],
      ["DiscoStars", "stars.js"],
      ["DiscoDVD", "dvd.js"],
      ["DiscoGenresPicker", "genres-picker.js"],
      ["DiscoOnboarding", "onboarding-logic.js"],
      ["DiscoOnboardingSession", "onboarding-session.js"],
    ];
    shelfScripts = files.reduce(
      (chain, [global, file]) =>
        chain.then(
          () =>
            window[global] ||
            new Promise((resolve, reject) => {
              const el = document.createElement("script");
              el.src = new URL(file, import.meta.url).href + VERSION_QUERY;
              el.onload = resolve;
              el.onerror = () => reject(new Error(`${file} did not load`));
              document.head.appendChild(el);
            })
        ),
      Promise.resolve()
    );
    shelfScripts.catch(() => {
      shelfScripts = null;
    });
    return shelfScripts;
  }

  async function getJson(path) {
    const res = await fetch(API_BASE + path, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`${path} answered ${res.status}`);
    return res.json();
  }

  async function refreshMember() {
    try {
      member = (await Store.me()) || Store.current();
    } catch (e) {
      member = Store.current();
    }
    return member;
  }

  /* ---------- the bar over the shelf ---------- */
  let bar = null;
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function buildBar() {
    const root = el("div", "shop-bar");
    root.hidden = true;
    const row = el("div", "shop-bar__row");
    const title = el("h1", "shop-bar__title", "Popular tonight");
    const filtersButton = el("button", "button button--secondary button--sm", "Filters");
    filtersButton.type = "button";
    filtersButton.setAttribute("aria-expanded", "false");
    const chip = el("span", "filter-chip");
    chip.hidden = true;
    const chipText = el("span");
    const chipClear = el("button", "filter-chip__clear", "×");
    chipClear.type = "button";
    chipClear.setAttribute("aria-label", "Clear the filter");
    chip.append(chipText, chipClear);
    const catalogue = el("button", "button button--secondary button--sm", "Catalogue");
    catalogue.type = "button";
    const status = el("span", "shop-bar__status");
    status.setAttribute("role", "status");
    row.append(title, filtersButton, chip, catalogue);
    status.classList.add("shop-bar__note"); // messages go under the row, so that the row never grows

    const panel = el("div", "panel shelf-filters");
    panel.hidden = true;
    const moodsBox = el("div", "shelf-filters__moods");
    const moodsTitle = el("h2", "shelf-filters__title", "Mood");
    const pills = el("div", "genre-chips");
    pills.setAttribute("role", "group");
    pills.setAttribute("aria-label", "Mood");
    moodsBox.append(moodsTitle, pills);
    const genreField = el("div", "field shelf-filters__genre");
    const genreLabel = el("label", "", "Genre");
    genreLabel.htmlFor = "shop-genre";
    const select = el("select");
    select.id = "shop-genre";
    const all = el("option", "", "All genres");
    all.value = "";
    select.appendChild(all);
    genreField.append(genreLabel, select);
    panel.append(moodsBox, genreField);

    const stamps = el("p", "stamps-banner shop-bar__stamps");
    stamps.hidden = true;
    root.append(row, status, panel, stamps);
    document.body.appendChild(root);

    filtersButton.addEventListener("click", () => {
      const open = panel.hidden;
      panel.hidden = !open;
      filtersButton.setAttribute("aria-expanded", String(open));
    });
    select.addEventListener("change", () => setFilter("genre", select.value));
    chipClear.addEventListener("click", () => setFilter("none", ""));
    catalogue.addEventListener("click", () => goTo("aisle"));
    return { root, title, chip, chipText, status, pills, select, stamps, panel };
  }

  function syncBarFilters() {
    bar.pills.querySelectorAll(".mood-pill").forEach((pill) => {
      const on = pill.dataset.mood === filter.mood;
      pill.classList.toggle("genre-chip--on", on);
      pill.setAttribute("aria-pressed", String(on));
    });
    bar.select.value = filter.genre;
    const text = window.DiscoShelfLogic.filterChipText(filter);
    bar.chipText.textContent = text;
    bar.chip.hidden = !text;
  }

  function setFilter(kind, value) {
    filter = window.DiscoShelfLogic.chooseFilter(filter, kind, value);
    syncBarFilters();
    loadStock();
  }

  let filtersLoaded = false;
  async function loadFilters() {
    if (filtersLoaded) return;
    filtersLoaded = true;
    const Shelf = window.DiscoShelfLogic;
    const [moods, genres] = await Promise.allSettled([getJson("/moods"), getJson("/genres")]);
    Shelf.moodList(moods.status === "fulfilled" ? moods.value : null).forEach((mood) => {
      const pill = el("button", "genre-chip mood-pill", mood);
      pill.type = "button";
      pill.dataset.mood = mood;
      pill.addEventListener("click", () => setFilter("mood", mood));
      bar.pills.appendChild(pill);
    });
    if (genres.status === "fulfilled" && window.RecsysLogic) {
      window.RecsysLogic.filterableGenres(genres.value && genres.value.genres).forEach((genre) => {
        const option = el("option", "", genre);
        option.value = genre;
        bar.select.appendChild(option);
      });
    }
    syncBarFilters();
  }

  function renderStamps() {
    const toGo = member && member.n_ratings != null ? window.DiscoShelfLogic.stampsToGo(member) : 0;
    bar.stamps.textContent = "";
    bar.stamps.hidden = toGo === 0;
    if (toGo === 0) return;
    const full = window.DiscoShelfLogic.bannerText(toGo);
    // The plaque only says "Popular tonight"; the longer explanation is here, next to the stamps to go.
    const lead = `${window.DiscoShelfLogic.POPULAR_NOTE} ${full.slice(0, full.length - window.DiscoShelfLogic.BANNER_LINK.length)}`;
    const button = el("button", "button--link", window.DiscoShelfLogic.BANNER_LINK);
    button.type = "button";
    button.addEventListener("click", () => walkToWelcome());
    bar.stamps.append(lead, button);
  }

  /* ---------- stocking the wall ---------- */
  async function loadStock() {
    const Shelf = window.DiscoShelfLogic;
    const id = ++stockRequest;
    bar.status.textContent = "Rewinding…";
    try {
      const data = await Store.recommend(Shelf.shelfRequest({ member, ...filter }));
      if (id !== stockRequest || disposed) return;
      if (Shell) Shell.setModel(data);
      const likedCount = (data.recommendations || []).filter((r) => r && r.source === "personal").length;
      bar.title.textContent = Shelf.shelfTitles({ member, likedCount }).subtitle;
      rows = L.shelfRows(Shelf.shelvesFor(data, member));
      movies = L.flattenRows(rows);
      const guestSign = !member;
      shop.setStock(rows, { guestSign });
      slotOf = [];
      rows.forEach((row, r) => row.movies.forEach((m, i) => slotOf.push(L.slotZ(i + (guestSign && r === 1 ? 1 : 0)))));
      const widest = Math.max(1, ...rows.map((row, r) => row.movies.length + (guestSign && r === 1 ? 1 : 0)));
      range = L.strollRange(widest);
      // the first time the 10 staff picks are all in view; later you stay where you stood
      strollTarget = firstStock ? L.startStroll(widest, range) : L.clampStroll(strollTarget, range);
      if (firstStock) strollZ = strollTarget;
      firstStock = false;
      bar.status.textContent = movies.length ? "" : "This shelf is empty. Try another mood or genre.";
      buildKeyboardList();
      stockFor = member ? member.id : "guest";
      needsFrame();
    } catch (e) {
      if (id !== stockRequest || disposed) return;
      console.warn("street3d: the shelf could not be stocked", e);
      bar.status.textContent = "Be kind, rewind. The shop is closed for a moment.";
      const retry = el("button", "button--link", " Try again");
      retry.type = "button";
      retry.addEventListener("click", () => loadStock());
      bar.status.appendChild(retry);
    }
  }

  // The boxes for the keyboard and screen readers: one button per film (focus walks to it, Enter opens it).
  let keyList = null;
  function buildKeyboardList() {
    if (!keyList) {
      keyList = el("ul", "visually-hidden");
      keyList.setAttribute("aria-label", "Films on the shelf");
      document.body.appendChild(keyList);
    }
    keyList.textContent = "";
    movies.forEach((movie, i) => {
      const item = el("li");
      const button = el("button", "", movie.year ? `${movie.title} (${movie.year})` : movie.title);
      button.type = "button";
      button.addEventListener("focus", () => {
        strollTarget = L.clampStroll(slotOf[i] + 0.5, range);
        shop.setHover({ type: "box", index: i, movie: movies[i] }); // the focused box shows its poster in colour (Noir)
        needsFrame();
      });
      button.addEventListener("blur", () => shop.setHover(null));
      button.addEventListener("click", () => openFilm(i));
      item.appendChild(button);
      keyList.appendChild(item);
    });
  }

  /* ---------- opening a film in the DVD case ---------- */
  const anchor = el("div", "shop-anchor");
  anchor.setAttribute("aria-hidden", "true");
  document.body.appendChild(anchor);

  function placeAnchor(index, where) {
    const rect = (where || shop).screenRect(index);
    if (!rect) return anchor;
    Object.assign(anchor.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    return anchor;
  }

  /**
   * Opens the DVD case over a box of any wall (the shelf, the aisle, your films): the case flies out of the box,
   * nothing moves behind it, and it flies back when it closes.
   *   options: { shop, list (the films, in the order of the boxes), index, canRate, onRated() }
   */
  async function openCase(options) {
    const { shop: where, list, index, canRate, onRated } = options;
    if (dvdOpen || !list[index]) return;
    try {
      await ensureShelfScripts();
    } catch (e) {
      console.warn("street3d: the DVD case could not load", e);
      return;
    }
    dvdOpen = true;
    where.setHover(null);
    placeAnchor(index, where);
    where.setHidden(index, true);
    renderOnce(); // the box is gone from the shelf before the case flies out of it
    stopLoop(); // nothing moves behind the case
    window.DiscoDVD.open(list, index, {
      canRate,
      boxFor: (i) => placeAnchor(i, where),
      onClose: async ({ ratedSomething }) => {
        dvdOpen = false;
        where.setHidden(index, false);
        startLoop();
        if (ratedSomething && onRated) await onRated();
      },
    });
  }

  function openFilm(index) {
    return openCase({
      shop,
      list: movies,
      index,
      canRate: Boolean(member),
      onRated: async () => {
        await refreshMember();
        renderStamps();
        await loadStock();
        if (Shell) Shell.toast("Your shelf has been restocked");
      },
    });
  }

  /* ---------- the stroll: scroll, trackpad, arrow keys, drag ---------- */
  const inUi = (target) =>
    Boolean(target && target.closest && target.closest(".shop-bar, .shop-nav, .street-counter, .street-edit, .corner-card, .welcome3d__rate, .welcome3d__paper, .site-header, dialog, .dvd-overlay"));

  /** The aisle and your films have their own wall: the stroll, the turn and the boxes go to them. */
  const roamer = () => (state === "aisle" ? aisle : state === "corner" ? corner : state === "welcome" ? welcome : null);

  const onWheel = (event) => {
    const roam = roamer();
    if ((state !== "shelf" && !roam) || dvdOpen || inUi(event.target)) return;
    event.preventDefault();
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (roam) roam.moveRight(delta * 0.004);
    else strollTarget = L.clampStroll(strollTarget - delta * 0.004, range);
    needsFrame();
  };
  const onKey = (event) => {
    const roam = roamer();
    if ((state !== "shelf" && !roam) || dvdOpen) return;
    if (event.target && /^(INPUT|SELECT|TEXTAREA)$/.test(event.target.tagName)) return;
    if (roam && (event.key === "ArrowUp" || event.key === "ArrowDown")) roam.turn(); // look at the other wall
    else if (roam && event.key === "ArrowRight") roam.moveRight(0.45);
    else if (roam && event.key === "ArrowLeft") roam.moveRight(-0.45);
    else if (state !== "shelf") return;
    else if (event.key === "ArrowRight") strollTarget = L.clampStroll(strollTarget - 0.45, range);
    else if (event.key === "ArrowLeft") strollTarget = L.clampStroll(strollTarget + 0.45, range);
    else return;
    event.preventDefault();
    needsFrame();
  };

  let drag = null;
  const onPointerDown = (event) => {
    if ((state !== "shelf" && !roamer()) || dvdOpen || event.button > 0 || inUi(event.target) || event.target !== canvas) return;
    drag = { x: event.clientX, t: performance.now(), moved: false, vel: 0 };
  };
  const onPointerMove = (event) => {
    mouseX = (event.clientX / window.innerWidth - 0.5) * 2;
    mouseY = (event.clientY / window.innerHeight - 0.5) * 2;
    if (drag) {
      const dx = event.clientX - drag.x;
      if (Math.abs(dx) > 4) drag.moved = true;
      if (drag.moved) {
        const now = performance.now();
        const dt = Math.max(1, now - drag.t) / 1000;
        drag.vel = (dx * 0.004) / dt;
        if (roamer()) roamer().moveRight(-dx * 0.004);
        else strollTarget = L.clampStroll(strollTarget + dx * 0.004, range);
        drag.x = event.clientX;
        drag.t = now;
        canvas.style.cursor = "grabbing";
        needsFrame();
      }
      return;
    }
    if ((state === "shelf" || roamer()) && !dvdOpen && event.target === canvas) hoverAt(event.clientX, event.clientY);
  };
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function hoverAt(x, y) {
    const where = roamer() ? roamer().shop : shop;
    const hit = where.pick(x, y);
    where.setHover(hit);
    canvas.style.cursor = hit ? "pointer" : "";
    needsFrame();
  }
  const onPointerUp = (event) => {
    if (!drag) return;
    const was = drag;
    drag = null;
    canvas.style.cursor = "";
    if (was.moved) {
      if (!roamer()) strollVel = Math.max(-3, Math.min(3, was.vel)); // inertia
      needsFrame();
      return;
    }
    const roam = roamer();
    if ((state !== "shelf" && !roam) || dvdOpen) return;
    const hit = (roam ? roam.shop : shop).pick(event.clientX, event.clientY);
    if (roam) {
      if (hit && hit.type === "box") roam.open(hit.index);
      return;
    }
    if (hit && hit.type === "box") openFilm(hit.index);
    else if (hit && hit.type === "sign") walkShelfToCounter();
  };

  /* =====================================================================
     15. THE WALKS
     ===================================================================== */
  function enterShelfState() {
    setState("shelf");
    setUrl(true);
    ambience("shop");
    needsFrame();
  }

  /** Makes the bar and the wall ready (scripts, filters, stock). Called while the camera is walking. */
  async function prepareShelf() {
    await ensureShelfScripts();
    if (!bar) bar = buildBar();
    await refreshMember();
    applyRoom();
    renderStamps();
    const spot = takeSpot();
    if (spot) {
      filter = { mood: spot.mood, genre: spot.genre };
      if (spot.z != null) strollTarget = spot.z;
    }
    loadFilters();
    syncBarFilters();
    await loadStock();
    if (spot && spot.z != null) {
      strollTarget = L.clampStroll(spot.z, range);
      strollZ = strollTarget;
    }
  }

  /** Street or window -> through the door -> the shelf wall (the demo's goLoginInside, ending at the library wall). */
  function walkInToShelf(fromWindow, seconds) {
    const ready = prepareShelf().catch((e) => console.warn("street3d: the shelf could not be prepared", e));
    routeWalk("street", "shelf", {
      fromWindow,
      seconds,
      onDone: async () => {
        await ready;
        strollZ = L.clampStroll(strollTarget, range);
        enterShelfState();
      },
    });
  }

  /** Counter -> the shelf wall (member signed in). */
  function walkCounterToShelf() {
    const ready = prepareShelf().catch((e) => console.warn("street3d: the shelf could not be prepared", e));
    routeWalk("counter", "shelf", {
      seconds: 3.0,
      onDone: async () => {
        await ready;
        strollZ = L.clampStroll(strollTarget, range);
        enterShelfState();
      },
    });
  }

  /** Shelf -> back to the counter (the reverse of the walk above): Become a member, Switch member. */
  function walkShelfToCounter() {
    if (state !== "shelf") return;
    saveSpotQuiet();
    hideBar();
    routeWalk("shelf", "counter", { seconds: 3.0, onDone: () => showCounter() });
  }
  function saveSpotQuiet() {
    /* the wall keeps its place while the shop stays open */
  }
  function hideBar() {
    if (bar) bar.root.hidden = true;
  }

  /** To the New members corner (the stamp board and the tasting shelf): from the counter or the shelf, never through a wall. */
  function walkToWelcome() {
    if (state !== "counter" && state !== "shelf") return;
    goTo("welcome");
  }

  /** The counter said who came in. A new member goes to the New members corner, everybody else to the shelf. */
  async function signedInAtCounter(who, isNew) {
    member = who;
    applyRoom();
    hideCounter();
    if (!isNew && Shell && Counter) Shell.toast(Counter.welcomeText(who));
    if (L.afterSignIn({ isNew }) === "welcome") {
      await refreshMember();
      goTo("welcome");
      return;
    }
    await refreshMember();
    walkCounterToShelf();
  }

  function comeIn(options) {
    if (state !== "street" && state !== "window") return;
    const focus = options && options.focus;
    prepareCounter(focus).catch(() => {});
    ensureShelfScripts().catch(() => {});
    const fromWindow = state === "window";
    routeWalk("street", "counter", {
      fromWindow,
      seconds: fromWindow ? 4.8 : 4.4,
      fov: FOV.counter,
      onDone: () => showCounter(focus),
    });
  }

  /* The pavement walk to the shop window (the demo's goGuestLeftWindow) and back. */
  const WINDOW_POS = [P(-1.85, 1.74, 6.85), P(-3.25, 1.74, 4.75), v3(POSES.window.pos)];
  const WINDOW_LOOK = [P(-1.8, 1.9, -0.3), P(-3.25, 1.8, -0.8), v3(POSES.window.look)];

  /** Just browsing: along the pavement to the shop window, and STOP there (Step inside / Back to the street). */
  function browse() {
    if (state !== "street") return;
    ensureShelfScripts().catch(() => {});
    prepareCounter().catch(() => {});
    walk({
      pos: WINDOW_POS,
      look: WINDOW_LOOK,
      seconds: 2.0,
      place: "window",
      onDone: () => {
        setState("window");
        windowBar.querySelector("button").focus({ preventScroll: true });
      },
    });
  }

  /** From the window back to the street (the walk reversed). */
  function backFromWindow() {
    if (state !== "window") return;
    walk({
      pos: [WINDOW_POS[1], WINDOW_POS[0], STREET.pos],
      look: [WINDOW_LOOK[1], WINDOW_LOOK[0], STREET.look],
      seconds: 2.0,
      place: "street",
      onDone: () => {
        setState("street");
        ambience("street");
      },
    });
  }

  /** A member with a session: through the door and to the shelf. */
  function goToShelf() {
    if (state !== "street") return;
    ensureShelfScripts().catch(() => {});
    walkInToShelf(false, 3.2);
  }

  /** Leaves the shelf or the counter and walks back out into the street (the walk in, reversed; the doors close behind). */
  function backToStreet() {
    if (state !== "counter") return;
    hideCounter();
    routeWalk("counter", "street", {
      seconds: 4.4,
      fov: FOV.street,
      onDone: () => {
        setState("street");
        setUrl(false);
        ambience("street");
      },
    });
  }
  backPill.addEventListener("click", backToStreet);

  // The header and its menus keep working inside the scene.
  const onHeaderClick = (event) => {
    const link = event.target.closest && event.target.closest("a[href]");
    if (!link || !link.closest(".site-header, .site-menu, [role=menu]") || event.defaultPrevented) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button > 0) return;
    if (state === "flying" || state === "leaving") {
      event.preventDefault();
      return;
    }
    const href = link.getAttribute("href") || "";
    const page = href.split(/[?#]/)[0].split("/").pop();
    if (page === "shelf.html") {
      event.preventDefault();
      if (state === "shelf") return;
      // a guest in the street only looks in at the window; everywhere else the shelf is one walk away
      if (state === "street" && !member) browse();
      else if (state === "window") comeIn();
      else goTo("shelf");
    } else if (page === "members.html") {
      event.preventDefault();
      if (state === "street" || state === "window") comeIn({ focus: href.includes("#sign-in") ? "signin-username" : undefined });
      else goTo("counter", { focus: href.includes("#sign-in") ? "signin-username" : undefined });
    } else if (page === "catalogue.html") {
      event.preventDefault();
      goTo("aisle");
    } else if (page === "films.html") {
      event.preventDefault();
      if (href.includes("#edit-card")) goTo("counter", { edit: true });
      else goTo("corner");
    }
  };
  document.addEventListener("click", onHeaderClick, true);

  // A member signs out (the header menu reloads the page) or changes in another tab: the wall follows.
  const stopStore = Store
    ? Store.onChange(async (who) => {
        const before = member ? member.id : null;
        member = who;
        if (!editing) applyRoom(); // while you edit your card the room follows the form, until you save or cancel
        renderNav();
        if (aisle) aisle.memberChanged();
        if (corner) corner.memberChanged();
        if ((who ? who.id : null) === before || state !== "shelf") return;
        await refreshMember();
        renderStamps();
        loadStock();
      })
    : null;

  /* =====================================================================
     15b. FREE MOVEMENT: the navigation bar, walks between any two places, your card at the counter
     The stops of a walk are named by DiscoStreetLogic.routeSteps (tested); here they become points.
     Every walk goes the same way with reduced motion, only 25% shorter (walk() / flightSeconds).
     ===================================================================== */
  // How the camera looks at each waypoint of the floor plan (L.NAV_NODES) while it walks past it. The places themselves
  // have their own pose (placePose) at the end of a walk.
  const NAV_LOOK = {
    window1: P(-0.4, 1.78, -0.4),
    door1: P(0.0, 1.78, -1.5),
    door2: P(0.0, 1.72, -4.2),
    door3: P(0.0, 1.6, -5.5),
    hall: P(0.0, 1.7, -4.6),
    deskTop: P(0.0, 1.3, -6.3),
    shelfIn: P(-3.2, 1.72, -4.9),
    shelf: P(-5.0, 1.9, -4.7),
    welcome: P(L.WELCOME.x, L.WELCOME.lookY, L.WELCOME.wallZ),
    aisle1: P(2.2, 1.7, -2.0),
    aisle2: P(3.46, 1.66, -2.6),
    aisle3: P(3.46, 1.64, -3.6),
    aisle: P(3.46, 1.64, -4.2),
    tail1: P(3.6, 1.64, -6.2),
    tail2: P(3.7, 1.64, -7.6),
    corner: P(4.9, 1.7, -7.2),
    counter: COUNTER.look,
    street: STREET.look,
  };

  /** Where the camera stands when a walk to each place ends. */
  const placePose = {
    street: () => ({ pos: STREET.pos, look: STREET.look }),
    counter: () => ({ pos: COUNTER.pos, look: COUNTER.look }),
    shelf: () => shelfPose(L.clampStroll(strollTarget, range)),
    aisle: () => {
      const pose = L.aislePose(aisle.arrivalZ(), 0);
      return { pos: v3(pose.pos), look: v3(pose.look) };
    },
    corner: () => {
      const pose = L.cornerPose(1);
      return { pos: v3(pose.pos), look: v3(pose.look) };
    },
    welcome: () => {
      const pose = L.welcomePose(window.innerWidth, window.innerHeight); // measured for this window (street-logic.js)
      return { pos: v3(pose.pos), look: v3(pose.look) };
    },
  };

  /** The camera frames of a walk along the waypoints of L.navPath: the stops on the open floor, then the pose of the place. */
  function framesFor(path, target, fromWindow) {
    const nodes = fromWindow ? path : path.slice(1);
    return nodes.map((id, i) => {
      if (i === nodes.length - 1) return placePose[target]();
      const at = L.NAV_NODES[id];
      return { pos: P(at[0], at[1], at[2]), look: NAV_LOOK[id] };
    });
  }

  /**
   * Every walk between two places goes through here: the shortest way along the floor plan (L.navPath, tested to stay
   * out of the walls), a smooth curve through its waypoints, the doors when the walk starts or ends in the street.
   * o: { fromWindow, seconds, fov, onDone }.
   */
  function routeWalk(from, target, o) {
    const opts = o || {};
    const route = L.routeSteps(from, target);
    const frames = framesFor(L.navPath(from, target, { fromWindow: opts.fromWindow }), target, opts.fromWindow);
    walk({
      pos: frames.map((f) => f.pos),
      look: frames.map((f) => f.look),
      seconds: opts.seconds || Math.max(2.2, Math.min(5.2, 0.8 + 0.55 * frames.length)),
      place: target,
      doors: route.doors,
      closeAt: 0.62,
      delay: route.doors === "open" ? 0.26 : 0,
      fov: opts.fov || (target === "street" || target === "shelf" || target === "welcome" ? FOV.street : FOV.counter),
      onDone: opts.onDone,
    });
  }

  let placesReady = null;
  /** The aisle and your films are made the first time you need them (one more texture atlas each). */
  function ensurePlaces() {
    if (placesReady) return placesReady;
    placesReady = (async () => {
      await ensureShelfScripts();
      const [{ createAisle }, { createCorner }, { createWelcome }] = await Promise.all([
        import(new URL(`./street3d-aisle.js${VERSION_QUERY}`, import.meta.url).href),
        import(new URL(`./street3d-corner.js${VERSION_QUERY}`, import.meta.url).href),
        import(new URL(`./street3d-welcome.js${VERSION_QUERY}`, import.meta.url).href),
      ]);
      const common = {
        THREE,
        scene,
        camera,
        L,
        Store,
        logic: window.RecsysLogic,
        stats: window.DiscoStats,
        makeShop: (layout) => createShop({ THREE, scene, camera, L, maxAniso, gray, layout }),
        getJson,
        getMember: () => member,
        openCase,
        needsFrame,
        grayable: (object) => gray.patchObject(object),
        reduced,
        el,
        goTo: (target, options) => goTo(target, options),
        apiBase: API_BASE,
        bell: () => music((m) => m.counterBell()),
        toast: (text) => Shell && Shell.toast(text),
        editCard: (options) => goTo("counter", { edit: true, ...(options || {}) }),
        refreshMember,
      };
      aisle = createAisle(common);
      corner = createCorner(common);
      welcome = createWelcome(common);
      gray.patchObject(scene);
    })();
    placesReady.catch((e) => {
      placesReady = null;
      console.warn("street3d: the aisle and your films could not be made", e);
    });
    return placesReady;
  }

  function leavePlace() {
    hideCounter();
    hideEdit();
    hideBar();
  }

  /** What has to be ready when the camera arrives (it loads while the camera walks). */
  function prepareFor(target) {
    if (target === "counter") return prepareCounter().catch(() => {});
    if (target === "shelf") return prepareShelf().catch((e) => console.warn("street3d: the shelf could not be prepared", e));
    if (target === "aisle") return aisle.prepare().catch((e) => console.warn("street3d: the aisle could not be prepared", e));
    if (target === "welcome") return welcome.prepare();
    if (target === "corner") {
      return refreshMember()
        .then(() => corner.prepare())
        .catch((e) => console.warn("street3d: your films could not be prepared", e));
    }
    return Promise.resolve();
  }

  /** The camera has arrived: the bars and the keyboard of the place come on. */
  function arrive(target, options) {
    if (target === "street") {
      setState("street");
      setUrl(false);
      ambience("street");
    } else if (target === "counter") {
      if (options && options.edit && member) showEdit(options);
      else showCounter(options && options.focus);
    } else if (target === "shelf") {
      strollZ = L.clampStroll(strollTarget, range);
      enterShelfState();
      if (options && options.toast && Shell) Shell.toast(options.toast); // e.g. "Your shelf has been restocked"
    } else if (target === "aisle") {
      setState("aisle");
      setUrl("aisle");
      ambience("shop");
      aisle.show();
    } else if (target === "welcome") {
      setState("welcome");
      setUrl("welcome");
      ambience("shop");
      welcome.show();
    } else if (target === "corner") {
      setState("corner");
      setUrl("corner");
      ambience("shop");
      corner.show();
    }
    needsFrame();
  }

  /**
   * Walks to a place of the shop, from wherever you are: the street (doors close behind you), the counter,
   * your shelf, the catalogue aisle or your films. options: { edit: true } at the counter shows your card and
   * its tools; { focus } a field of the counter.
   */
  async function goTo(target, options) {
    const opts = options || {};
    if (state === "flying" || state === "leaving" || dvdOpen) return;
    if ((target === "corner" || target === "welcome") && !member) target = "counter"; // a guest has no corner and no card to stamp
    if (target === "counter" && opts.edit && !member) delete opts.edit;
    const fromWindow = state === "window";
    const from = L.placeOfState(state);
    if (fromWindow && target === "street") return backFromWindow();
    if (from === target) {
      if (target === "counter" && opts.edit && !editing) {
        hideCounter();
        showEdit(opts);
      } else if (target === "counter" && !opts.edit && editing) {
        hideEdit();
        showCounter(opts.focus);
      }
      return;
    }
    try {
      await ensurePlaces();
    } catch (e) {
      // no aisle or corner in this browser: the 2D page does the same job
      if (target === "aisle" || target === "corner" || target === "welcome") {
        if (window.DiscoView) window.DiscoView.forceTwoD();
        leave(target === "aisle" ? "catalogue.html" : target === "welcome" ? "onboarding.html" : "films.html");
        return;
      }
    }
    if (state === "flying" || state === "leaving") return; // another walk started while the files loaded
    editReturn = from === "street" ? "street" : from;
    leavePlace();
    navPlace = target;
    syncNav();
    // the aisle and the corner start on their own side, so that the walk ends where the camera will stand
    if (target === "aisle") aisle.setCamera(aisle.arrivalZ(), 0);
    if (target === "corner") corner.setCamera(1);
    const ready = prepareFor(target);
    routeWalk(from, target, {
      fromWindow,
      onDone: async () => {
        await ready;
        arrive(target, opts);
      },
    });
  }

  /* ---------- the navigation bar ---------- */
  // The 3D navigation lives IN the header: its buttons take the place of the links of the header (same place, same
  // style, the current place marked active) while the 3D shop runs, and the links come back when it stops.
  let navSaved = null;
  function buildNav() {
    const root = document.querySelector("#site-header .site-nav");
    if (!root) return null;
    navSaved = Array.from(root.childNodes);
    const header = document.getElementById("site-header");
    if (header) header.classList.add("site-header--3d"); // one row, like the 2D header (components.css)
    return root;
  }

  function restoreNav() {
    if (!nav || !navSaved) return;
    nav.textContent = "";
    navSaved.forEach((node) => nav.appendChild(node));
    nav.classList.remove("is-busy");
    const header = document.getElementById("site-header");
    if (header) header.classList.remove("site-header--3d");
    navSaved = null;
  }

  function renderNav() {
    if (!nav) return;
    nav.textContent = "";
    L.navItems(member, navPlace).forEach((item) => {
      const button = el("button", "site-nav__link");
      // the long label on a wide window, the short one on a narrower one (css); the full name is always the accessible name
      button.append(el("span", "nav-long", item.label), el("span", "nav-short", item.short));
      if (item.short !== item.label) {
        button.setAttribute("aria-label", item.label);
        button.title = item.label;
      }
      button.type = "button";
      button.dataset.place = item.id;
      button.addEventListener("click", () => goTo(item.id));
      nav.appendChild(button);
    });
    syncNav();
  }

  function syncNav() {
    if (!nav) return;
    const busy = state === "flying" || state === "leaving";
    nav.classList.toggle("is-busy", busy);
    const items = L.navItems(member, navPlace);
    nav.querySelectorAll("button").forEach((button) => {
      const item = items.find((i) => i.id === button.dataset.place);
      const on = Boolean(item && item.active);
      button.classList.toggle("site-nav__link--active", on);
      if (on) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
  }

  /* ---------- your card at the counter: the desk shows your card big and its tools as paper ---------- */
  let editBox = null;
  let editReturn = "shelf";
  let editCleanup = null;

  function hideEdit() {
    if (editCleanup) editCleanup();
    editCleanup = null;
    if (!editBox) return;
    editBox.remove();
    editBox = null;
    const was = editing;
    editing = false;
    if (was) {
      body.classList.remove("entry--3d-edit");
      roomOverride = null; // the shop goes back to the room of your card
      applyRoom();
    }
  }

  /** Leaves the desk after Save or Cancel: back to where you came from (the counter itself stays at the counter). */
  function finishEdit() {
    hideEdit();
    if (editReturn === "counter") showCounter();
    else goTo(editReturn || "shelf");
  }

  async function showEdit(options) {
    const Editor = window.DiscoCardEditor;
    const Card = window.DiscoCard;
    const who = await refreshMember();
    if (!who || !Editor || !Card) {
      showCounter();
      return;
    }
    hideCounter();
    hideEdit();
    editing = true;
    body.classList.add("entry--3d-edit");
    setState("counter");
    setUrl("counter");
    ambience("shop");

    editBox = el("div", "street-edit");
    editBox.setAttribute("role", "region");
    editBox.setAttribute("aria-label", "Edit your card at the counter");
    const desk = el("div", "edit-desk");
    const middle = el("div", "edit-desk__card");
    const paperCard = el("section", "edit-desk__paper edit-desk__paper--card");
    const paperGenres = el("section", "edit-desk__paper edit-desk__paper--genres");
    desk.append(paperGenres, middle, paperCard);
    editBox.appendChild(desk);
    document.body.appendChild(editBox);
    layoutEdit();

    const drawCard = (form) => {
      middle.textContent = "";
      const shown = window.DiscoCardEditor.previewMember(who, form || {}, null);
      middle.appendChild(Card.render(shown, { size: "big" }));
    };
    drawCard(null);

    const cardForm = Editor.createCardForm({
      member: who,
      mode: html.getAttribute("data-mode") === "light" ? "light" : "dark",
      preview: false,
      titleId: "edit-card-title",
      onPreview: (form) => {
        drawCard(form);
        if (window.DiscoStreet) window.DiscoStreet.applyRoomAccent(form.card_style); // the whole shop changes room, live
      },
      onSaved: async () => {
        await refreshMember();
        if (Shell) Shell.toast("Your card is updated");
        finishEdit();
      },
      onCancel: () => finishEdit(),
    });
    paperCard.appendChild(cardForm.element);

    function showGenresSummary() {
      paperGenres.textContent = "";
      const box = el("div", "dialog__body");
      box.appendChild(el("h2", "dialog__title", "Favourite genres"));
      const list = who.favourite_genres || [];
      box.appendChild(el("p", "", list.length ? list.join(" · ") : "No favourite genres yet."));
      const edit = el("button", "button button--secondary", "Edit favourite genres");
      edit.type = "button";
      edit.addEventListener("click", showGenresForm);
      box.appendChild(edit);
      paperGenres.appendChild(box);
      return edit;
    }
    function showGenresForm() {
      const form = Editor.createGenresForm({
        member: who,
        apiBase: API_BASE,
        titleId: "edit-genres-title",
        onSaved: async (genres) => {
          who.favourite_genres = genres;
          await refreshMember();
          if (Shell) Shell.toast("Favourite genres saved");
          showGenresSummary();
        },
        onCancel: () => showGenresSummary(),
      });
      paperGenres.textContent = "";
      paperGenres.appendChild(form.element);
      form.load();
    }
    showGenresSummary();
    if (options && options.genres) showGenresForm();

    const onKeyEdit = (event) => {
      if (event.key === "Escape" && editBox) {
        event.stopPropagation();
        finishEdit();
      }
    };
    document.addEventListener("keydown", onKeyEdit, true);
    editCleanup = () => document.removeEventListener("keydown", onKeyEdit, true);

    requestAnimationFrame(() => editBox && editBox.classList.add("is-on"));
    if (!(options && options.genres)) cardForm.focus();
  }

  function layoutEdit() {
    if (editBox) editBox.style.setProperty("--s", String(L.deskScale(window.innerWidth, window.innerHeight)));
  }

  /* =====================================================================
     16. THE LOOP (stops while the tab is hidden, the DVD case is open and after the fade)
     ===================================================================== */
  const clock = new THREE.Clock();
  let raf = 0;
  let neonClock = 0;

  function update(dt) {
    // doors (a little faster with reduced motion, so the walk and the doors still go together)
    if (doorAngle !== doorTarget * 1.54) {
      doorAngle += (doorTarget * 1.54 - doorAngle) * Math.min(1, dt * (reduced ? 5.6 : 4.2));
      if (Math.abs(doorTarget * 1.54 - doorAngle) < 0.002) doorAngle = doorTarget * 1.54;
      applyDoors();
    }
    // inside or outside (by where the camera is)
    const indoorTarget = camera.position.z < -0.3 ? 1 : 0;
    const indoorMoved = Math.abs(indoorTarget - indoor) > 0.002;
    if (indoorMoved) indoor += (indoorTarget - indoor) * Math.min(1, dt * 6);
    // day and night
    if (indoorMoved || Math.abs(dayTarget - dayFactor) > 0.0005) {
      if (Math.abs(dayTarget - dayFactor) > 0.0005) {
        dayFactor += (dayTarget - dayFactor) * Math.min(1, dt * 3.2);
        if (Math.abs(dayTarget - dayFactor) <= 0.0005) dayFactor = dayTarget;
      }
      applyDay(dayFactor);
    }
    // neon
    neonClock += dt;
    const level = L.neonLevel(neonClock, reduced);
    if (level !== neon) {
      neon = level;
      applyNeon(dayFactor);
    }
    // rain (only where it can be seen: outside)
    if (rain.visible && (state === "street" || state === "window" || state === "flying")) {
      const fall = rainCfg.speed * dt;
      for (let i = 0; i < rainCfg.count; i++) {
        let y = rainDrops[i * 3 + 1] - fall * (0.85 + (i % 5) * 0.08);
        if (y < 0) y += rainTop;
        rainDrops[i * 3 + 1] = y;
      }
      writeRain();
    }
    if (!reduced) {
      dust.position.y = Math.sin(neonClock * 0.45) * 0.12;
      dust.position.x = Math.cos(neonClock * 0.25) * 0.18;
    }
    // the cat's small life goes on with reduced motion too: a blink and a twitch of the tail tip
    const idle = L.catIdle(neonClock);
    catParts.eyes.forEach((eye) => (eye.scale.y = 1 - 0.9 * idle.blink));
    catParts.tip.rotation.y = idle.twitch;

    // the stroll along the wall: inertia, then an easy approach to the target
    if (state === "shelf") {
      if (strollVel) {
        strollTarget = L.clampStroll(strollTarget + strollVel * dt, range);
        strollVel *= Math.exp(-4 * dt);
        if (Math.abs(strollVel) < 0.01) strollVel = 0;
      }
      strollZ += (strollTarget - strollZ) * Math.min(1, dt * 7);
    }
    shop.update(dt);
    if (aisle) aisle.update(dt);
    if (corner) corner.update(dt);
    if (welcome) welcome.update(dt);
    if (props) {
      // Noir: black and white while you are inside (the street stays as it is for everybody)
      gray.uniform.value = props.grayscale ? indoor : 0;
      props.update(neonClock);
    }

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
    } else if (state === "street" || state === "window") {
      const base = POSES[state];
      const sway = reduced ? 0 : 1;
      camera.position.set(base.pos[0] + smoothX * 0.42 * sway, base.pos[1] - smoothY * 0.14 * sway, base.pos[2]);
      lookAt.set(base.look[0], base.look[1], base.look[2]);
      camera.lookAt(lookAt);
    } else if (state === "shelf") {
      const pose = shelfPose(strollZ);
      camera.position.copy(pose.pos);
      lookAt.copy(pose.look);
      if (!reduced) lookAt.z -= smoothX * 0.18;
      camera.lookAt(lookAt);
    } else if (roamer()) {
      const pose = roamer().pose();
      camera.position.set(pose.pos[0], pose.pos[1], pose.pos[2]);
      lookAt.set(pose.look[0], pose.look[1], pose.look[2]);
      camera.lookAt(lookAt);
      if (state === "corner") corner.layoutCard(); // the framed card follows the camera, after it moved
      if (state === "welcome") welcome.layout(); // the stars follow their box
    }
  }

  function frame() {
    raf = requestAnimationFrame(frame);
    update(Math.min(clock.getDelta(), 0.05));
    renderer.render(scene, camera);
  }
  function startLoop() {
    if (raf || disposed || document.hidden || dvdOpen) return;
    clock.getDelta();
    raf = requestAnimationFrame(frame);
  }
  function stopLoop() {
    cancelAnimationFrame(raf);
    raf = 0;
  }
  function renderOnce() {
    update(0.001);
    renderer.render(scene, camera);
  }
  function needsFrame() {
    if (loopReady) startLoop();
  }
  const onVisibility = () => (document.hidden ? stopLoop() : startLoop());
  document.addEventListener("visibilitychange", onVisibility);

  const onResize = () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(L.pixelRatioFor(window.devicePixelRatio));
    renderer.setSize(window.innerWidth, window.innerHeight);
    layoutCounter();
    if (dvdOpen) renderOnce();
  };
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("resize", onResize);
  window.addEventListener("wheel", onWheel, { passive: false });
  window.addEventListener("keydown", onKey);
  window.addEventListener("pointerdown", onSkip, true);
  window.addEventListener("keydown", onSkip, true);

  const controller = {
    onFail: null,
    comeIn,
    browse,
    goToShelf,
    goTo,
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
    timers.forEach(clearTimeout);
    timers.clear();
    document.removeEventListener("visibilitychange", onVisibility);
    document.removeEventListener("disco:theme", onTheme);
    document.removeEventListener("click", onHeaderClick, true);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("resize", onResize);
    window.removeEventListener("wheel", onWheel);
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("pointerdown", onSkip, true);
    window.removeEventListener("keydown", onSkip, true);
    if (typeof stopStore === "function") stopStore();
    if (counterApi) counterApi.destroy();
    hideEdit();
    if (aisle) aisle.dispose();
    if (corner) corner.dispose();
    if (welcome) welcome.dispose();
    window.removeEventListener("resize", layoutEdit);
    window.removeEventListener("resize", layoutBell);
    restoreNav();
    [counterBox, bar && bar.root, windowBar, keyList, anchor, probe].forEach((node) => node && node.remove());
    if (props) props.dispose();
    shop.dispose();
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
    [fadeEl, vignette, hud, bellButton, canvas].forEach((node) => node.remove());
    body.classList.remove("entry--3d-busy", "entry--3d-counter", "entry--3d-shelf", "entry--3d-aisle", "entry--3d-corner", "entry--3d-welcome", "entry--3d-edit");
    if (header) header.hidden = true;
    if (credit) credit.hidden = true;
    document.dispatchEvent(new CustomEvent("disco:view", { detail: { mode: "2d" } }));
  }

  /* ---------- the hooks other parts use ---------- */
  window.DiscoStreet = Object.assign(window.DiscoStreet || {}, {
    onAmbience: (window.DiscoStreet && window.DiscoStreet.onAmbience) || null,
    /** Where you are while the 3D shop runs ("street" | "counter" | "shelf"), null when it does not (js/view.js). */
    place: () => (disposed ? null : place),
    /** The single entry point that puts a room on the inside of the shop (null: the member's room again). */
    applyRoomAccent(roomId) {
      roomOverride = roomId || null;
      applyRoom();
    },
  });

  // The first picture, then the loop. The posters load in the background.
  gray.patchObject(scene); // every material of the scene gets the Noir switch before the first picture
  nav = buildNav();
  renderNav();
  loopReady = true;
  document.dispatchEvent(new CustomEvent("disco:view", { detail: { mode: "3d" } }));
  loadWindowPosters(); // every way in: the window is there when you walk back to the street
  const startAt = (opts.startAt === "corner" || opts.startAt === "welcome") && !member ? "counter" : opts.startAt; // a guest has no corner
  /** Stand inside the shop with the doors open (a reload, or back from a 2D page). */
  const stepInside = (pose) => {
    doorTarget = 1;
    doorAngle = 1.54;
    applyDoors();
    camera.position.copy(pose.pos);
    lookAt.copy(pose.look);
    camera.lookAt(lookAt);
    indoor = 1;
  };
  if (startAt === "counter") {
    // Back from the 2D counter or a reload: stand over the desk, the doors open.
    stepInside({ pos: v3(POSES.counter.pos), look: v3(POSES.counter.look) });
    setFov(FOV.counter);
    if (opts.edit && member) await showEdit({});
    else await showCounter(opts.focus);
  } else if (startAt === "aisle" || startAt === "corner" || startAt === "welcome") {
    try {
      await ensurePlaces();
      const place = startAt === "aisle" ? aisle : startAt === "welcome" ? welcome : corner;
      if (startAt === "aisle") aisle.setCamera(aisle.arrivalZ(), 0);
      else if (startAt === "corner") corner.setCamera(1);
      const pose = place.pose();
      stepInside({ pos: v3(pose.pos), look: v3(pose.look) });
      setFov(startAt === "welcome" ? FOV.street : FOV.counter);
      await prepareFor(startAt);
      arrive(startAt);
    } catch (e) {
      console.warn("street3d: the aisle, your films or the New members corner could not start, the 2D page does the same", e);
      if (window.DiscoView) window.DiscoView.forceTwoD();
      restoreNav(); // the header gets its own links back
      throw e;
    }
  } else if (startAt === "shelf") {
    // Back from a 2D page or a reload: stand at the shelf, the doors open.
    doorTarget = 1;
    doorAngle = 1.54;
    applyDoors();
    const pose = shelfPose(strollZ);
    camera.position.copy(pose.pos);
    lookAt.copy(pose.look);
    camera.lookAt(lookAt);
    setFov(FOV.street);
    await prepareShelf().catch((e) => console.warn("street3d: the shelf could not be prepared", e));
    strollZ = L.clampStroll(strollTarget, range);
    enterShelfState();
  } else {
    ambience("street");
  }
  window.addEventListener("resize", layoutEdit);
  renderer.render(scene, camera);
  startLoop();
  return controller;
}
