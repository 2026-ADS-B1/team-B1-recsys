/*
 * The signature details of the themed rooms in the 3D shop (js/street3d.js, Phase 2b).
 *
 *   const props = createProps({ THREE, scene, L, renderer, shelfMaterial, reduced, grayable })
 *   props.apply(roomId, tokens, mode)  builds the details of the room (js/street-logic.js roomProps)
 *                                      and removes the ones of the room before. Does nothing when the
 *                                      room, the mode and the accent are the same as last time.
 *   props.update(seconds)              the small idle moves (coin, spider, pellet); none with reduced motion
 *   props.grayscale                    true in Noir: js/street3d.js turns the whole inside black and white
 *                                      (js/street3d-gray.js; never a CSS filter, so the HTML stays in colour)
 *   props.shelfColor                   a colour for the shelf boards (steel), or null: the room colour
 *   props.restyle                      set by js/street3d.js: called with the plaque style when it changes
 *   props.dispose()
 *
 * Light on geometry: a few dozen small meshes at most, the dots and the screws are instanced,
 * the textures are small canvases. Everything stands at the two ends of the shelf boards (where
 * the camera looks when you arrive and when you stroll), on the front lip of the boards or
 * on the counter. The room, never the code, decides the colours (L.propColors).
 *
 * Reduced motion: nothing moves (the coin faces you, the spider hangs still, the pellet is
 * a plain dot); the details are all still there.
 */

// The shelf wall (the numbers of js/street3d.js and js/street-logic.js ROW_Y).
const FRONT_X = -4.95; // the front edge of the boards
const BOARD_THICK = 0.065;
const END_Z = [-2.66, -6.78]; // the two ends of the boards, where the stroll starts and ends
const BOARD_Z = [-6.75, -2.3]; // the part of a board the dots and screws run along
const COUNTER_FRONT_Z = -5.7; // the front edge of the reception desk
const COUNTER_TOP_Y = 1.05 + 0.03;

export function createProps({ THREE, scene, L, renderer, shelfMaterial, reduced, grayable }) {
  const root = new THREE.Group();
  scene.add(root);
  const moves = []; // [(seconds) => void]
  let key = "";
  const api = { shelfColor: null, grayscale: false, restyle: null };

  const base = {
    map: shelfMaterial.map,
    metalness: shelfMaterial.metalness,
    roughness: shelfMaterial.roughness,
  };

  // The board centres, from the tops of js/street-logic.js ROW_Y.
  const boards = L.ROW_Y.map((top) => ({ top, y: top - BOARD_THICK / 2 }));

  function texture(w, h, draw) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    draw(c.getContext("2d"), w, h);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  function add(object) {
    root.add(object);
    return object;
  }

  function mesh(geometry, material, x, y, z) {
    const m = new THREE.Mesh(geometry, material);
    m.position.set(x, y, z);
    return add(m);
  }

  const standard = (color, extra) => new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.6, ...extra });

  // ---------- Coquette: a teddy bear on the shelf ends, lace on the counter edge ----------

  /** A small low-poly teddy bear sitting on a board, facing +x: round body, head, ears, muzzle, arms, legs and a bow on the neck. */
  function teddy(colors) {
    const fur = standard(colors.teddy, { roughness: 0.95 });
    const light = standard(colors.teddyLight, { roughness: 0.95 });
    const dark = standard("#2a1a14", { roughness: 0.6 });
    const ribbon = standard(colors.bow, { roughness: 0.45, emissive: new THREE.Color(colors.bow), emissiveIntensity: 0.18 });
    const ball = (r) => new THREE.SphereGeometry(r, 12, 9);
    const group = new THREE.Group();
    const part = (geometry, material, x, y, z, sx = 1, sy = 1, sz = 1) => {
      const m = new THREE.Mesh(geometry, material);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      group.add(m);
      return m;
    };
    part(ball(0.058), fur, 0, 0.07, 0, 0.95, 1.1, 0.95); // body
    part(ball(0.036), light, 0.034, 0.066, 0, 0.5, 1, 0.9); // belly patch
    const head = new THREE.Group();
    head.position.set(0.004, 0.165, 0);
    head.rotation.x = 0.1; // a little tilt, so it looks friendly
    group.add(head);
    const headPart = (geometry, material, x, y, z, sx = 1, sy = 1, sz = 1) => {
      const m = new THREE.Mesh(geometry, material);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      head.add(m);
    };
    headPart(ball(0.045), fur, 0, 0, 0); // head
    [-1, 1].forEach((side) => {
      headPart(ball(0.019), fur, -0.004, 0.04, side * 0.034); // ears
      headPart(ball(0.011), light, 0.006, 0.04, side * 0.034, 0.6, 1, 1);
      headPart(ball(0.0065), dark, 0.04, 0.011, side * 0.017); // eyes
    });
    headPart(ball(0.02), light, 0.036, -0.012, 0, 1, 0.8, 1.1); // muzzle
    headPart(ball(0.0075), dark, 0.055, -0.004, 0); // nose
    [-1, 1].forEach((side) => {
      const arm = part(ball(0.019), fur, 0.018, 0.085, side * 0.062, 1, 1.5, 1); // arms
      arm.rotation.x = side * -0.35;
      part(ball(0.026), fur, 0.034, 0.02, side * 0.036, 1.5, 0.9, 1); // legs stretched forward
      part(ball(0.015), light, 0.058, 0.02, side * 0.036, 0.5, 0.9, 1); // soles
    });
    // the bow on the neck
    [-1, 1].forEach((side) => {
      const loop = part(ball(0.017), ribbon, 0.038, 0.123, side * 0.017, 0.5, 0.8, 1);
      loop.rotation.x = side * 0.3;
    });
    part(ball(0.009), ribbon, 0.044, 0.123, 0);
    return group;
  }

  function buildTeddy(colors) {
    // one on the door end of each board: where you arrive, and where the camera looks first
    boards.forEach((b) => {
      const bear = teddy(colors);
      bear.position.set(FRONT_X - 0.15, b.top, END_Z[0] - 0.02);
      bear.rotation.y = 0.12; // turned a little towards the middle of the wall
      add(bear);
    });
  }

  function buildLace(colors) {
    const tex = texture(1024, 96, (ctx, w, h) => {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, h * 0.55);
      const n = 32;
      const r = w / n / 2;
      for (let i = 0; i < n; i++) {
        ctx.beginPath();
        ctx.arc(r + i * 2 * r, h * 0.55, r * 0.95, 0, Math.PI);
        ctx.fill();
      }
      ctx.globalCompositeOperation = "destination-out"; // the holes of the lace
      for (let i = 0; i < n; i++) {
        ctx.beginPath();
        ctx.arc(r + i * 2 * r, h * 0.78, r * 0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(r + i * 2 * r, h * 0.3, r * 0.18, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.set(2, 1);
    const material = standard(colors.lace, {
      map: tex,
      transparent: true,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      emissive: new THREE.Color(colors.lace),
      emissiveIntensity: 0.22,
    });
    // hanging over the front of the desk, and lying along its edge (seen from above)
    const hang = mesh(new THREE.PlaneGeometry(4.1, 0.2), material, 0, COUNTER_TOP_Y - 0.1, COUNTER_FRONT_Z + 0.012);
    hang.rotation.z = 0;
    const flat = mesh(new THREE.PlaneGeometry(4.1, 0.2), material, 0, COUNTER_TOP_Y + 0.004, COUNTER_FRONT_Z - 0.1 + 0.02);
    flat.rotation.x = -Math.PI / 2;
  }

  // ---------- Haunted: cobwebs and a spider ----------

  function webTexture(web, colour, mirrored) {
    const size = 256;
    return texture(size, size, (ctx) => {
      if (mirrored) {
        ctx.translate(size, 0);
        ctx.scale(-1, 1);
      }
      ctx.scale(size / web.size, size / web.size);
      ctx.strokeStyle = colour;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = (2.2 * web.size) / size;
      ctx.lineCap = "round";
      ctx.stroke(new Path2D(web.d));
    });
  }

  function buildCobweb(colors, withSpider) {
    const Deco = window.DiscoDeco;
    if (!Deco || typeof Path2D === "undefined") return;
    const size = 256;
    // [corner end, mirrored, width, z of the corner, top y]
    const specs = [
      { mirrored: true, w: 0.62, cornerZ: -2.15, top: 2.86, seed: 7 }, // the door end (where you arrive)
      { mirrored: false, w: 0.5, cornerZ: -6.95, top: 2.86, seed: 19 }, // the far end
    ];
    specs.forEach((spec, index) => {
      const web = Deco.cobwebPath(size, spec.seed);
      const material = new THREE.MeshBasicMaterial({
        map: webTexture(web, colors.web, spec.mirrored),
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      // the plane faces +x; its right-hand side is -z. The corner of the web is its top right (top left if mirrored).
      const cz = spec.mirrored ? spec.cornerZ - spec.w / 2 : spec.cornerZ + spec.w / 2;
      const cy = spec.top - spec.w / 2;
      const plane = mesh(new THREE.PlaneGeometry(spec.w, spec.w), material, FRONT_X + 0.008, cy, cz);
      plane.rotation.y = Math.PI / 2;
      if (index === 0 && withSpider) {
        const anchor = Deco.spiderAnchor(web, size * 0.8, { threads: [2, 3, 4] });
        const u = spec.mirrored ? 1 - anchor.x / size : anchor.x / size;
        const az = cz - (u - 0.5) * spec.w;
        const ay = cy + (0.5 - anchor.y / size) * spec.w;
        add(spider(colors, az, ay));
      }
    });
  }

  function spider(colors, z, y) {
    const pivot = new THREE.Group();
    pivot.position.set(FRONT_X + 0.02, y, z);
    const length = 0.26;
    const material = standard(colors.spider, { roughness: 0.5 });
    const thread = new THREE.Mesh(new THREE.BoxGeometry(0.003, length, 0.003), standard("#cfc8dc", { emissive: new THREE.Color("#cfc8dc"), emissiveIntensity: 0.3 }));
    thread.position.y = -length / 2;
    pivot.add(thread);
    const body = new THREE.Group();
    body.position.y = -length;
    const abdomen = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), material);
    abdomen.scale.set(0.9, 1.05, 1);
    body.add(abdomen);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), material);
    head.position.y = 0.036;
    body.add(head);
    // eight thin legs: two segments each, four on each side
    const points = [];
    [-1, 1].forEach((side) => {
      for (let i = 0; i < 4; i++) {
        const lift = 0.02 - i * 0.012;
        points.push(0, 0.006, side * 0.02, 0, 0.034 + lift, side * 0.052, 0, 0.034 + lift, side * 0.052, 0, -0.03 + lift * 0.4, side * 0.082);
      }
    });
    const legs = new THREE.BufferGeometry();
    legs.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    body.add(new THREE.LineSegments(legs, new THREE.LineBasicMaterial({ color: new THREE.Color(colors.spider) })));
    // two tiny eyes so that it reads from a distance
    const eyeMaterial = new THREE.MeshBasicMaterial({ color: 0xc03030 });
    [-1, 1].forEach((side) => {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.005, 6, 4), eyeMaterial);
      eye.position.set(0.012, 0.04, side * 0.009);
      body.add(eye);
    });
    pivot.add(body);
    moves.push((t) => {
      // it swings a little on its thread; with reduced motion it hangs still
      pivot.rotation.x = reduced ? 0 : 0.12 * Math.sin(t * 1.1);
      body.position.y = -length + (reduced ? 0 : 0.012 * Math.sin(t * 0.8));
    });
    return pivot;
  }

  // ---------- Punk: brushed steel and slotted screws ----------

  function steelTexture() {
    const tex = texture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = "#b9bfc6";
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 700; i++) {
        const y = Math.random() * h;
        const light = 150 + Math.random() * 90;
        ctx.strokeStyle = `rgba(${light},${light + 4},${light + 8},0.18)`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.random() * w * 0.4, y);
        ctx.lineTo(w * (0.5 + Math.random() * 0.5), y);
        ctx.stroke();
      }
    });
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  // A small studio to reflect: a dark room with a few bright panels, made into an environment map
  // (the idea of three's RoomEnvironment, with no extra file). Only the steel uses it.
  let environment = null;
  function steelEnvironment() {
    if (environment || !renderer) return environment;
    const studio = new THREE.Scene();
    const room = new THREE.Mesh(new THREE.BoxGeometry(12, 6, 12), new THREE.MeshBasicMaterial({ color: 0x2a2d33, side: THREE.BackSide }));
    studio.add(room);
    const panel = (w, h, x, y, z, rx, ry, power) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(power, power, power * 0.95), side: THREE.DoubleSide }));
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, 0);
      studio.add(m);
    };
    panel(5, 2, 0, 2.9, 0, Math.PI / 2, 0, 6); // the ceiling light
    panel(2, 3, 5.9, 0.4, 1, 0, Math.PI / 2, 4); // a window
    panel(2, 3, -5.9, 0.6, -1, 0, Math.PI / 2, 2.2);
    panel(4, 1, 0, 0.5, -5.9, 0, 0, 1.6);
    const generator = new THREE.PMREMGenerator(renderer);
    environment = generator.fromScene(studio, 0.03);
    generator.dispose();
    studio.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    return environment;
  }

  function buildSteel(colors) {
    shelfMaterial.map = steelTexture();
    shelfMaterial.metalness = 0.9;
    shelfMaterial.roughness = 0.32;
    const env = steelEnvironment(); // a cheap reflection, so that it reads as metal
    if (env) {
      shelfMaterial.envMap = env.texture;
      shelfMaterial.envMapIntensity = 1.0;
    }
    shelfMaterial.needsUpdate = true;
    api.shelfColor = colors.steel;
  }

  function buildScrews(colors) {
    const per = 9;
    const heads = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.026, 0.026, 0.01, 14).rotateZ(Math.PI / 2),
      standard(colors.screw, { metalness: 0.85, roughness: 0.3, envMap: environment ? environment.texture : null, envMapIntensity: 1.0 }),
      per * boards.length
    );
    const slots = new THREE.InstancedMesh(new THREE.BoxGeometry(0.004, 0.007, 0.046), standard("#15171a", { roughness: 0.9 }), per * boards.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    let n = 0;
    boards.forEach((b) => {
      for (let i = 0; i < per; i++) {
        const z = BOARD_Z[1] - (i * (BOARD_Z[1] - BOARD_Z[0])) / (per - 1) - 0.05;
        m.makeTranslation(FRONT_X + 0.004, b.y, z);
        heads.setMatrixAt(n, m);
        e.set(((i * 53 + n * 29) % 180) * (Math.PI / 180), 0, 0); // every slot turned another way
        q.setFromEuler(e);
        m.compose(new THREE.Vector3(FRONT_X + 0.01, b.y, z), q, new THREE.Vector3(1, 1, 1));
        slots.setMatrixAt(n, m);
        n += 1;
      }
    });
    add(heads);
    add(slots);
  }

  // ---------- Cottage: log shelves and a wood plaque ----------

  function buildLogs(colors) {
    const bark = texture(128, 256, (ctx, w, h) => {
      ctx.fillStyle = colors.bark;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 90; i++) {
        ctx.strokeStyle = `rgba(20,10,4,${0.12 + Math.random() * 0.25})`;
        ctx.lineWidth = 1 + Math.random() * 2;
        const x = Math.random() * w;
        ctx.beginPath();
        ctx.moveTo(x, Math.random() * h * 0.5);
        ctx.lineTo(x + (Math.random() - 0.5) * 6, h * (0.5 + Math.random() * 0.5));
        ctx.stroke();
      }
    });
    const rings = texture(128, 128, (ctx, w, h) => {
      ctx.fillStyle = colors.logEnd;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(90,55,20,0.55)";
      ctx.lineWidth = 2;
      for (let r = 6; r < 64; r += 9) {
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2);
        ctx.stroke();
      }
    });
    const sides = standard("#ffffff", { map: bark, roughness: 0.9 });
    const ends = standard("#ffffff", { map: rings, roughness: 0.8 });
    const length = BOARD_Z[1] - BOARD_Z[0] + 0.5;
    const geometry = new THREE.CylinderGeometry(0.046, 0.046, length, 14).rotateX(Math.PI / 2);
    boards.forEach((b) => {
      const log = new THREE.Mesh(geometry, [sides, ends, ends]);
      log.position.set(FRONT_X - 0.008, b.y, (BOARD_Z[0] + BOARD_Z[1]) / 2);
      add(log);
    });
    api.shelfColor = null; // the room colour stays on the boards behind the logs
  }

  // ---------- Retro Platformer: brick ends and a coin ----------

  function buildBricks(colors) {
    const tex = texture(128, 128, (ctx, w, h) => {
      ctx.fillStyle = colors.mortar;
      ctx.fillRect(0, 0, w, h);
      const rowH = h / 4;
      for (let r = 0; r < 4; r++) {
        const off = r % 2 ? w / 4 : 0;
        for (let c = -1; c < 3; c++) {
          const x = off + c * (w / 2);
          const shade = (r * 5 + c * 7) % 3;
          ctx.fillStyle = shade === 0 ? colors.brick : shade === 1 ? "#a64a28" : "#c25c34";
          ctx.fillRect(x + 2, r * rowH + 2, w / 2 - 4, rowH - 4);
          ctx.fillStyle = "rgba(255,255,255,0.18)";
          ctx.fillRect(x + 2, r * rowH + 2, w / 2 - 4, 3);
        }
      }
    });
    const material = standard("#ffffff", { map: tex, roughness: 0.8 });
    const geometry = new THREE.BoxGeometry(0.32, 0.34, 0.16);
    // brick blocks on the ends of the upper board and at the far end of the lower one;
    // the door end of the lower board has the pipe and the mushroom
    [
      [0, 0],
      [0, 1],
      [1, 1],
    ].forEach(([board, end]) => {
      const z = END_Z[end] + (end === 0 ? 0.02 : -0.02);
      mesh(geometry, material, FRONT_X - 0.15, boards[board].top + 0.17, z);
    });
  }

  /** A classic green warp pipe: a tall tube with a wider lip and two soft stripes of light. */
  function buildPipe(colors) {
    const body = standard(colors.pipe, { roughness: 0.45, metalness: 0.1 });
    const dark = standard(colors.pipeDark, { roughness: 0.5 });
    const shine = standard("#8be9a3", { roughness: 0.4, emissive: new THREE.Color("#8be9a3"), emissiveIntensity: 0.15 });
    const group = new THREE.Group();
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.066, 0.2, 18), body);
    tube.position.y = 0.1;
    const lip = new THREE.Mesh(new THREE.CylinderGeometry(0.087, 0.087, 0.065, 18), body);
    lip.position.y = 0.2 + 0.0325;
    const shadow = new THREE.Mesh(new THREE.CylinderGeometry(0.0662, 0.0662, 0.012, 18), dark); // where the lip meets the tube
    shadow.position.y = 0.19;
    const mouth = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.066, 0.004, 18), dark); // the dark opening
    mouth.position.y = 0.266;
    group.add(tube, lip, shadow, mouth);
    // two soft stripes of light on the side that faces you (the tube and the lip)
    [
      { h: 0.15, y: 0.1, r: 0.066, z: 0.02 },
      { h: 0.04, y: 0.233, r: 0.087, z: 0.03 },
    ].forEach(({ h, y, r, z }) => {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.005, h, 0.014), shine);
      stripe.position.set(Math.sqrt(r * r - z * z) + 0.001, y, z);
      stripe.rotation.y = -Math.asin(z / r); // follows the curve of the tube
      group.add(stripe);
    });
    group.position.set(FRONT_X - 0.15, boards[1].top, END_Z[0] + 0.12);
    add(group);
  }

  /** A red mushroom with white spots (a generic power-up: no faces, no names). */
  function buildMushroom(colors) {
    const cap = standard(colors.mushroomCap, { roughness: 0.55 });
    const spot = standard(colors.mushroomSpot, { roughness: 0.6 });
    const stem = standard(colors.mushroomStem, { roughness: 0.7 });
    const group = new THREE.Group();
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.042, 0.06, 14), stem);
    foot.position.y = 0.03;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.078, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), cap);
    dome.position.y = 0.055;
    dome.scale.y = 0.85;
    const under = new THREE.Mesh(new THREE.CircleGeometry(0.078, 16), stem);
    under.rotation.x = Math.PI / 2;
    under.position.y = 0.0555;
    group.add(foot, dome, under);
    // white spots on the cap, flattened against it: [angle round, how high on the cap (0 top .. 1 edge), size]
    [
      [0.2, 0.0, 0.026],
      [1.0, 0.62, 0.02],
      [2.2, 0.6, 0.022],
      [3.4, 0.64, 0.02],
      [4.5, 0.6, 0.021],
      [5.5, 0.62, 0.02],
    ].forEach(([around, down, size]) => {
      const polar = down * (Math.PI / 2) * 0.9;
      const r = 0.079;
      const dot = new THREE.Mesh(new THREE.SphereGeometry(size, 10, 6), spot);
      dot.position.set(Math.cos(around) * Math.sin(polar) * r, 0.055 + Math.cos(polar) * r * 0.85, Math.sin(around) * Math.sin(polar) * r);
      dot.scale.setScalar(1);
      dot.lookAt(dot.position.x * 2, dot.position.y * 2 - 0.055, dot.position.z * 2);
      dot.scale.set(1, 1, 0.35);
      group.add(dot);
    });
    group.position.set(FRONT_X - 0.15, boards[1].top, END_Z[0] - 0.12);
    add(group);
  }

  function buildCoin(colors) {
    const face = texture(128, 128, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w * 0.4, h * 0.35, 6, w / 2, h / 2, w * 0.55);
      g.addColorStop(0, "#fff0a0");
      g.addColorStop(1, colors.coin);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#b8860b";
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, w * 0.4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "#c99a1c";
      ctx.fillRect(w * 0.44, h * 0.28, w * 0.12, h * 0.44); // the slot in the middle
    });
    const rim = standard(colors.coin, { metalness: 0.4, roughness: 0.35, emissive: new THREE.Color(colors.coin), emissiveIntensity: 0.28 });
    const faceMaterial = standard("#ffffff", { map: face, emissive: new THREE.Color(colors.coin), emissiveMap: face, emissiveIntensity: 0.4, roughness: 0.4 });
    const coin = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.024, 28).rotateZ(Math.PI / 2), [rim, faceMaterial, faceMaterial]);
    const pivot = new THREE.Group();
    pivot.position.set(FRONT_X - 0.1, boards[0].top + 0.55, END_Z[0] + 0.02);
    pivot.add(coin);
    add(pivot);
    moves.push((t) => {
      // it turns slowly (one turn in about 4 s: never a flash); with reduced motion it faces you
      pivot.rotation.y = reduced ? 0 : t * 1.6;
      pivot.position.y = boards[0].top + 0.55 + (reduced ? 0 : 0.035 * Math.sin(t * 1.8));
    });
  }

  // ---------- Retro Maze: a round yellow character eating a row of blue dots ----------

  function buildPac(colors) {
    const mouth = 0.95; // radians, opened towards the dots (-z, to the right of the picture)
    const toward = (3 * Math.PI) / 2; // the sphere angle that points to -z
    const body = standard(colors.pac, { roughness: 0.4, emissive: new THREE.Color(colors.pac), emissiveIntensity: 0.22, side: THREE.DoubleSide });
    // the wedge is cut round the x axis (the way you look at it), so it shows in profile: a round body with its mouth open to the dots
    const geometry = new THREE.SphereGeometry(0.052, 22, 14, toward + mouth / 2, Math.PI * 2 - mouth).rotateZ(Math.PI / 2);
    const eye = standard("#15110a", { roughness: 0.5 });
    boards.forEach((b) => {
      const group = new THREE.Group();
      group.add(new THREE.Mesh(geometry, body));
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 8, 6), eye);
      e.position.set(0.032, 0.026, -0.02);
      group.add(e);
      group.position.set(FRONT_X - 0.03, b.top + 0.054, END_Z[0] + 0.02);
      add(group);
    });
  }

  function buildDots(colors) {
    const step = 0.16;
    const zs = [];
    for (let z = END_Z[0] - 0.2; z > END_Z[1] + 0.14; z -= step) zs.push(z);
    const dots = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.014, 8, 6),
      standard(colors.dot, { emissive: new THREE.Color(colors.dot), emissiveIntensity: 0.3, roughness: 0.5 }),
      zs.length * boards.length
    );
    const m = new THREE.Matrix4();
    let n = 0;
    boards.forEach((b) =>
      zs.forEach((z) => {
        m.makeTranslation(FRONT_X - 0.035, b.top + 0.02, z);
        dots.setMatrixAt(n++, m);
      })
    );
    add(dots);
  }

  function buildPellet(colors) {
    const material = standard(colors.pellet, { emissive: new THREE.Color(colors.pellet), emissiveIntensity: 0.7, roughness: 0.4 });
    const geometry = new THREE.SphereGeometry(0.038, 14, 10);
    // the power pellet waits at the far end of each board
    const pellets = boards.map((b) => mesh(geometry, material, FRONT_X - 0.035, b.top + 0.045, END_Z[1]));
    moves.push((t) => {
      // a slow, soft swell (about one every 2.5 s); with reduced motion a plain pellet
      const s = reduced ? 1 : 1 + 0.16 * Math.sin(t * 2.5);
      pellets.forEach((p) => p.scale.setScalar(s));
    });
  }

  // ---------- put a room on, take it off ----------

  const BUILD = {
    teddy: buildTeddy,
    lace: buildLace,
    cobweb: (c, spec) => buildCobweb(c, spec.props.includes("spider")),
    steel: buildSteel,
    screws: buildScrews,
    logs: buildLogs,
    bricks: buildBricks,
    pipe: buildPipe,
    mushroom: buildMushroom,
    coin: buildCoin,
    pac: buildPac,
    dots: buildDots,
    pellet: buildPellet,
  };

  function clear() {
    root.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      const materials = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
      materials.forEach((m) => {
        ["map", "emissiveMap"].forEach((k) => m[k] && m[k].dispose());
        m.dispose();
      });
    });
    root.clear();
    moves.length = 0;
    if (shelfMaterial.map !== base.map) {
      if (shelfMaterial.map) shelfMaterial.map.dispose();
      shelfMaterial.map = base.map;
    }
    shelfMaterial.metalness = base.metalness;
    shelfMaterial.roughness = base.roughness;
    shelfMaterial.envMap = null;
    shelfMaterial.needsUpdate = true;
    api.shelfColor = null;
  }

  api.apply = function apply(roomId, tokens, mode) {
    const next = `${roomId}|${mode}|${tokens && tokens.accent}`;
    if (next === key) return false;
    key = next;
    clear();
    const spec = L.roomProps(roomId);
    const colors = L.propColors(tokens, mode);
    spec.props.forEach((name) => {
      if (name === "spider" || name === "wood-plaque") return; // built with the web / by the shop
      BUILD[name](colors, spec);
    });
    api.grayscale = spec.grayscale;
    if (grayable) grayable(root); // the new materials go grey with the rest of the shop in Noir
    if (api.restyle) api.restyle(spec.props.includes("wood-plaque") ? { kind: "wood", colors } : { kind: "default" });
    return true;
  };

  api.update = function update(seconds) {
    for (let i = 0; i < moves.length; i++) moves[i](seconds);
  };

  api.dispose = function dispose() {
    clear();
    if (environment) environment.dispose();
    environment = null;
    scene.remove(root);
  };

  return api;
}
