/*
 * The shelf wall of the 3D shop (used by js/street3d.js, 01_DESIGN.md §7).
 *
 * DVD boxes with the poster on the front, on the two long shelves of the library wall.
 * Cheap on purpose: every poster is drawn into ONE texture atlas (2048 x 2048, cells of
 * 256 x 384, two generations of 20 so a restock can draw the new shelf while the old one
 * leaves), all boxes share ONE material, and each box is one draw call. The sides of the
 * boxes use a solid cell of the atlas. Cell and slot maths are in js/street-logic.js
 * (tested). No audio, no DOM except the canvases.
 *
 *   const shop = createShop({ THREE, scene, camera, L, maxAniso, gray, layout })
 *     gray    js/street3d-gray.js: the boxes keep their colour where aSat is 1 (the box you point at or focus)
 *     layout  where the boxes and the plaques stand (default: the library wall):
 *               slot(row, i)    -> { x, y, z, ry }  bottom centre of box i of a row; ry turns it about y (0 faces +x)
 *               plaque(row)     -> { x, y, z, ry } | null  where the title of a row hangs
 *   shop.setStock(rows, { guestSign, stickerOf })   rows from DiscoStreetLogic.shelfRows; boxes grow in, old ones drop out
 *                                         stickerOf(movie) -> { top: "4.4" | "", tag: "Seen ★4" | "" } drawn on the poster
 *   shop.replaceBox(index, movie, { stickerOf, grow, fast })   one box gets another film and grows in again (grow: false
 *                                         only redraws it, e.g. a new sticker; fast: twice as quick); the others stay
 *   shop.update(dt)                      animations (call every frame while the wall is in view)
 *   shop.pick(clientX, clientY)          { type: "box", index, movie } | { type: "sign" } | null
 *   shop.setHover(hit)                   the hovered box tilts out a little
 *   shop.screenRect(index)               where box `index` is on the screen (for the DVD case to fly out of)
 *   shop.setHidden(index, hidden)        a box is empty while its case is out
 *   shop.dispose()
 */
const BOX = { depth: 0.05, height: 0.34, width: 0.24 };
const BOX_X = -5.05; // front of the box, against the niche of the library wall
const SHELF_X = -4.95;

const WALL_LAYOUT = (L) => ({
  slot: (row, i) => ({ x: BOX_X, y: L.ROW_Y[row], z: L.slotZ(i), ry: 0 }),
  plaque: (row) => ({ x: SHELF_X + 0.002, y: row === 0 ? 2.165 : 1.355, z: L.slotZ(0) - 0.4, ry: 0 }),
});

export function createShop({ THREE, scene, camera, L, maxAniso, gray, layout }) {
  const group = new THREE.Group();
  scene.add(group);
  const where = layout || WALL_LAYOUT(L);
  const isWall = !layout;

  /* ---------- the atlas ---------- */
  const SIZE = L.ATLAS_SIZE;
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#14110e";
  ctx.fillRect(0, 0, SIZE, SIZE);
  const atlas = new THREE.CanvasTexture(canvas);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = maxAniso;
  const material = new THREE.MeshStandardMaterial({
    map: atlas,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: atlas,
    emissiveIntensity: 0.32,
    roughness: 0.55,
    metalness: 0.0,
  });
  if (gray) gray.patch(material, { perVertex: true });
  let dirty = false;
  let sinceUpload = 1;
  let generation = 0;

  function drawCover(cell, movie) {
    const info = window.RecsysLogic
      ? window.RecsysLogic.coverFor({ title: movie.title, year: movie.year, genres: movie.genres })
      : { colour: "#4b5563", title: movie.title, year: "" };
    ctx.fillStyle = info.colour;
    ctx.fillRect(cell.x, cell.y, cell.w, cell.h);
    ctx.strokeStyle = "rgba(255,255,255,0.35)";
    ctx.lineWidth = 4;
    ctx.strokeRect(cell.x + 12, cell.y + 12, cell.w - 24, cell.h - 24);
    ctx.fillStyle = "#f6ecd8";
    ctx.textAlign = "center";
    ctx.font = '600 30px "DM Serif Display", Georgia, serif';
    let line = "";
    let y = cell.y + cell.h * 0.38;
    String(info.title || "").split(" ").forEach((word) => {
      if (ctx.measureText(`${line} ${word}`.trim()).width > cell.w - 56 && line) {
        ctx.fillText(line, cell.x + cell.w / 2, y);
        y += 36;
        line = word;
      } else {
        line = `${line} ${word}`.trim();
      }
    });
    ctx.fillText(line, cell.x + cell.w / 2, y);
    if (info.year) {
      ctx.font = '22px "Special Elite", "Courier New", monospace';
      ctx.fillText(info.year, cell.x + cell.w / 2, cell.y + cell.h - 34);
    }
    dirty = true;
  }

  function drawPoster(cell, img) {
    // "cover" crop: fill the cell, keep the proportions
    const scale = Math.max(cell.w / img.width, cell.h / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    ctx.save();
    ctx.beginPath();
    ctx.rect(cell.x, cell.y, cell.w, cell.h);
    ctx.clip();
    ctx.drawImage(img, cell.x + (cell.w - w) / 2, cell.y + (cell.h - h) / 2, w, h);
    ctx.restore();
    dirty = true;
  }

  const roundRect = (x, y, w, h, r) => (ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h));

  /** The TOP sticker (a gold tag, top right) and the tag (mustard, bottom left: "Seen ★4", "4★"), drawn on a cell. */
  function drawStickers(cell, info) {
    if (!info || (!info.top && !info.tag)) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(cell.x, cell.y, cell.w, cell.h);
    ctx.clip();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (info.top) {
      const cx = cell.x + cell.w - 46;
      const cy = cell.y + 50;
      ctx.translate(cx, cy);
      ctx.rotate(0.12);
      ctx.fillStyle = "#e0b43c";
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      roundRect(-34, -34, 68, 68, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#1b1512";
      ctx.font = '700 26px "Special Elite", "Courier New", monospace';
      ctx.fillText(info.top, 0, -8);
      ctx.font = '700 18px "Special Elite", "Courier New", monospace';
      ctx.fillText("TOP", 0, 16);
      ctx.rotate(-0.12);
      ctx.translate(-cx, -cy);
    }
    if (info.tag) {
      ctx.font = '600 25px "Special Elite", "Courier New", monospace';
      const w = Math.min(cell.w - 20, ctx.measureText(info.tag).width + 26);
      const x = cell.x + 10;
      const y = cell.y + cell.h - 52;
      ctx.translate(x + w / 2, y + 20);
      ctx.rotate(-0.07);
      ctx.fillStyle = "#d9a441";
      ctx.beginPath();
      roundRect(-w / 2, -20, w, 40, 6);
      ctx.fill();
      ctx.fillStyle = "#1b1512";
      ctx.fillText(info.tag, 0, 2);
    }
    ctx.restore();
    dirty = true;
  }

  /** A poster as an image. fetch + blob (not <img crossOrigin>): Safari can reuse a cached copy that has no CORS headers. */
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

  /* ---------- boxes ---------- */
  function boxGeometry(cell) {
    const g = new THREE.BoxGeometry(BOX.depth, BOX.height, BOX.width);
    g.translate(0, BOX.height / 2, 0); // the pivot is the bottom edge, so a box tilts out from the shelf
    const uv = g.attributes.uv;
    const solid = L.solidCell();
    const sx = (solid.x + solid.w / 2) / SIZE;
    const sy = 1 - (solid.y + solid.h / 2) / SIZE;
    const pad = 3;
    for (let v = 0; v < uv.count; v++) {
      if (v < 4) {
        // the +x face, the front: this box's cell
        const u = uv.getX(v);
        const w = uv.getY(v);
        uv.setXY(
          v,
          (cell.x + pad + u * (cell.w - pad * 2)) / SIZE,
          1 - (cell.y + cell.h - pad - w * (cell.h - pad * 2)) / SIZE
        );
      } else {
        uv.setXY(v, sx, sy);
      }
    }
    uv.needsUpdate = true;
    g.setAttribute("aSat", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count), 1)); // 0 grey .. 1 colour (Noir)
    return g;
  }

  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  let boxes = []; // { mesh, index, movie, hover, t, delay, leaving, hidden }
  const decor = []; // plaques and the guest sign
  let signMesh = null;

  function textPlane(text, w, h, draw) {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = Math.round(512 * (h / w));
    draw(c.getContext("2d"), c.width, c.height, text);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, emissive: new THREE.Color(0xffffff), emissiveMap: tex, emissiveIntensity: 0.25 })
    );
    mesh.rotation.y = Math.PI / 2; // faces +x, towards the camera
    return mesh;
  }

  // The look of the shelf titles: the dark brass plaque, or (Cottage) a wood plaque (js/street3d-props.js).
  let plaqueStyle = { kind: "default" };

  /** One line on a plaque that always fits inside it (js/street-logic.js fitPlaqueText): smaller, then cut with "…". */
  function plaqueLine(c, text, w, h, weight, family, scale) {
    const base = Math.round(h * scale);
    const fit = L.fitPlaqueText(text, (px, t) => {
      c.font = `${weight}${px}px ${family}`;
      return c.measureText(t).width;
    }, w - 24, base, Math.max(8, Math.round(base * 0.5)));
    c.font = `${weight}${fit.size}px ${family}`;
    c.fillText(fit.text, w / 2, h / 2 + 1);
  }

  function drawWoodPlaque(c, w, h, t) {
    const colors = plaqueStyle.colors || {};
    c.fillStyle = colors.plaque || "#a0703f";
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 26; i++) {
      c.strokeStyle = `rgba(60,30,10,${0.08 + (i % 4) * 0.04})`;
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(0, (i * 7.3) % h);
      c.bezierCurveTo(w * 0.3, ((i * 7.3) % h) + 3, w * 0.7, ((i * 7.3) % h) - 3, w, (i * 11.1) % h);
      c.stroke();
    }
    c.strokeStyle = "#5a3a1c";
    c.lineWidth = 5;
    c.strokeRect(2, 2, w - 4, h - 4);
    c.fillStyle = colors.plaqueInk || "#2b1608";
    c.textAlign = "center";
    c.textBaseline = "middle";
    plaqueLine(c, t, w, h, "600 ", '"Cormorant Garamond", Georgia, serif', 0.62);
  }

  function addPlaque(text, rowIndex) {
    const at = where.plaque(rowIndex);
    if (!at) return;
    const wood = plaqueStyle.kind === "wood";
    const mesh = textPlane(text, 0.95, 0.075, wood ? drawWoodPlaque : (c, w, h, t) => {
      c.fillStyle = "#1c1612";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#c8a76e";
      c.lineWidth = 3;
      c.strokeRect(3, 3, w - 6, h - 6);
      c.fillStyle = "#e8d3a2";
      c.textAlign = "center";
      c.textBaseline = "middle";
      plaqueLine(c, t, w, h, "", '"DM Serif Display", Georgia, serif', 0.56);
    });
    mesh.position.set(at.x, at.y, at.z);
    mesh.rotation.y = Math.PI / 2 + at.ry;
    mesh.userData.plaque = { text, rowIndex };
    group.add(mesh);
    decor.push(mesh);
  }

  /** Changes the look of the shelf titles now ({ kind: "default" | "wood", colors }). */
  function setPlaqueStyle(style) {
    const next = style && style.kind === "wood" ? style : { kind: "default" };
    if (next.kind === plaqueStyle.kind && next.kind === "default") return;
    plaqueStyle = next;
    decor
      .filter((m) => m.userData.plaque)
      .forEach((m) => {
        const { text, rowIndex } = m.userData.plaque;
        group.remove(m);
        decor.splice(decor.indexOf(m), 1);
        m.geometry.dispose();
        m.material.map.dispose();
        m.material.dispose();
        addPlaque(text, rowIndex);
      });
  }

  function addGuestSign(z) {
    const mesh = textPlane("Popular tonight. Become a member to get your own staff picks.", 0.27, 0.33, (c, w, h, t) => {
      c.fillStyle = "#f2d98a";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#3d2c06";
      c.textAlign = "center";
      c.font = `${Math.round(w * 0.075)}px "Covered By Your Grace", "Comic Sans MS", cursive`;
      const lines = ["Popular tonight.", "Become a", "member to get", "your own", "staff picks!"];
      lines.forEach((line, i) => c.fillText(line, w / 2, h * (0.17 + i * 0.17)));
    });
    mesh.position.set(BOX_X + 0.02, L.ROW_Y[1] + 0.17, z);
    mesh.rotation.z = 0.04;
    mesh.userData.sign = true;
    group.add(mesh);
    decor.push(mesh);
    signMesh = mesh;
  }

  function clearDecor() {
    decor.splice(0).forEach((m) => {
      group.remove(m);
      m.geometry.dispose();
      m.material.map.dispose();
      m.material.dispose();
    });
    signMesh = null;
  }

  function dropBox(b) {
    group.remove(b.mesh);
    b.mesh.geometry.dispose();
  }

  /**
   * Puts a new stock on the wall. rows: [{ title, movies }] (DiscoStreetLogic.shelfRows).
   * The boxes that are there drop out (0.22 s), the new ones grow in one after the other.
   * guestSign: the second row starts one place further on and a sign takes the first place.
   */
  function setStock(rows, options) {
    const guestSign = Boolean(options && options.guestSign);
    boxes.forEach((b) => {
      if (!b.leaving) {
        b.leaving = true;
        b.t = 0;
      }
    });
    clearDecor();
    generation += 1;
    let flat = 0;
    rows.forEach((row, r) => {
      const offset = guestSign && r === 1 ? 1 : 0;
      row.movies.forEach((movie, i) => {
        const cell = L.atlasCell(flat, generation);
        const stickers = options && options.stickerOf ? options.stickerOf(movie) : null;
        drawCover(cell, movie);
        drawStickers(cell, stickers);
        const mesh = new THREE.Mesh(boxGeometry(cell), material);
        const at = where.slot(r, i + offset);
        mesh.position.set(at.x, at.y, at.z);
        mesh.rotation.set(0, at.ry, 0.05);
        mesh.scale.y = 0.001;
        group.add(mesh);
        const box = { mesh, cell, base: at, index: flat, movie, hover: 0, sat: 0, t: 0, delay: 0.2 + flat * 0.02, leaving: false, hidden: false };
        boxes.push(box);
        if (movie.poster_url) {
          const mine = generation;
          posterImage(movie.poster_url)
            .then((img) => {
              if (mine !== generation) return;
              drawPoster(cell, img);
              drawStickers(cell, stickers);
            })
            .catch((e) => console.warn(`street3d: poster of "${movie.title}" did not load, its cover stays`, e));
        }
        flat += 1;
      });
      addPlaque(row.title, r);
    });
    if (guestSign && isWall) addGuestSign(L.slotZ(0));
    return flat;
  }

  /**
   * One box gets another film (the onboarding: "I haven't seen it"). The new cover and poster are drawn into the
   * same cell and the box grows in again; the others stay as they are.
   */
  function replaceBox(index, movie, options) {
    const box = boxes.find((b) => !b.leaving && b.index === index);
    if (!box) return false;
    const stickers = options && options.stickerOf ? options.stickerOf(movie) : null;
    box.movie = movie;
    drawCover(box.cell, movie);
    drawStickers(box.cell, stickers);
    if (!options || options.grow !== false) {
      box.t = 0;
      box.delay = 0;
      box.speed = options && options.fast ? 2 : 1; // fast: twice as quick (reduced motion)
      box.mesh.scale.y = 0.001;
    }
    const mine = generation;
    if (movie.poster_url) {
      posterImage(movie.poster_url)
        .then((img) => {
          if (mine !== generation || box.movie !== movie) return;
          drawPoster(box.cell, img);
          drawStickers(box.cell, stickers);
        })
        .catch((e) => console.warn(`street3d: poster of "${movie.title}" did not load, its cover stays`, e));
    }
    return true;
  }

  let hovered = null;

  function update(dt) {
    sinceUpload += dt;
    if (dirty && sinceUpload > 0.15) {
      atlas.needsUpdate = true; // at most 6 uploads a second while posters arrive
      dirty = false;
      sinceUpload = 0;
    }
    boxes = boxes.filter((b) => {
      if (b.leaving) {
        b.t += dt / 0.22;
        b.mesh.scale.y = Math.max(0.001, 1 - ease(Math.min(1, b.t)));
        if (b.t >= 1) {
          dropBox(b);
          return false;
        }
        return true;
      }
      if (b.delay > 0) {
        b.delay -= dt;
      } else if (b.t < 1) {
        b.t = Math.min(1, b.t + (dt * (b.speed || 1)) / 0.3);
        b.mesh.scale.y = Math.max(0.001, ease(b.t));
      }
      const want = hovered && hovered.type === "box" && hovered.index === b.index ? 1 : 0;
      b.hover += (want - b.hover) * Math.min(1, dt * 10);
      b.mesh.rotation.z = 0.05 - b.hover * 0.3;
      b.mesh.position.x = b.base.x + Math.cos(b.base.ry) * b.hover * 0.035;
      b.mesh.position.z = b.base.z - Math.sin(b.base.ry) * b.hover * 0.035;
      b.mesh.visible = !b.hidden;
      if (Math.abs(b.sat - b.hover) > 0.01 || (b.hover === 0 && b.sat !== 0)) {
        b.sat = b.hover < 0.01 ? 0 : b.hover; // the box you point at shows its poster in colour (Noir)
        const attribute = b.mesh.geometry.attributes.aSat;
        attribute.array.fill(b.sat);
        attribute.needsUpdate = true;
      }
      return true;
    });
    if (signMesh) {
      const on = hovered && hovered.type === "sign";
      signMesh.position.x += ((on ? BOX_X + 0.06 : BOX_X + 0.02) - signMesh.position.x) * Math.min(1, dt * 10);
    }
  }

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  function pick(clientX, clientY) {
    ndc.set((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const targets = boxes.filter((b) => !b.leaving && b.t > 0.6 && !b.hidden).map((b) => b.mesh);
    if (signMesh) targets.push(signMesh);
    const hit = raycaster.intersectObjects(targets, false)[0];
    if (!hit) return null;
    if (hit.object === signMesh) return { type: "sign" };
    const box = boxes.find((b) => b.mesh === hit.object);
    return box ? { type: "box", index: box.index, movie: box.movie } : null;
  }

  function setHover(hit) {
    hovered = hit;
  }

  const corner = new THREE.Vector3();

  /** The screen rectangle of the front of box `index` (what the DVD case flies out of and back into). */
  function screenRect(index) {
    const box = boxes.find((b) => !b.leaving && b.index === index);
    if (!box) return null;
    box.mesh.updateWorldMatrix(true, false);
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    [-BOX.width / 2, BOX.width / 2].forEach((z) => {
      [0, BOX.height].forEach((y) => {
        corner.set(BOX.depth / 2, y, z).applyMatrix4(box.mesh.matrixWorld).project(camera);
        const px = ((corner.x + 1) / 2) * window.innerWidth;
        const py = ((1 - corner.y) / 2) * window.innerHeight;
        left = Math.min(left, px);
        right = Math.max(right, px);
        top = Math.min(top, py);
        bottom = Math.max(bottom, py);
      });
    });
    return { left, top, width: right - left, height: bottom - top };
  }

  function setHidden(index, hidden) {
    const box = boxes.find((b) => !b.leaving && b.index === index);
    if (box) {
      box.hidden = hidden;
      box.mesh.visible = !hidden;
    }
  }

  function count() {
    return boxes.filter((b) => !b.leaving).length;
  }

  function dispose() {
    boxes.forEach(dropBox);
    boxes = [];
    clearDecor();
    material.dispose();
    atlas.dispose();
    scene.remove(group);
  }

  return { group, setStock, replaceBox, setPlaqueStyle, update, pick, setHover, screenRect, setHidden, count, dispose };
}
