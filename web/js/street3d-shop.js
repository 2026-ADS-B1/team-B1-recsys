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
 *   const shop = createShop({ THREE, scene, camera, L, maxAniso })
 *   shop.setStock(rows, { guestSign })   rows from DiscoStreetLogic.shelfRows; boxes grow in, old ones drop out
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

export function createShop({ THREE, scene, camera, L, maxAniso }) {
  const group = new THREE.Group();
  scene.add(group);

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

  function addPlaque(text, rowIndex, z) {
    const y = rowIndex === 0 ? 2.165 : 1.355;
    const mesh = textPlane(text, 0.95, 0.075, (c, w, h, t) => {
      c.fillStyle = "#1c1612";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#c8a76e";
      c.lineWidth = 3;
      c.strokeRect(3, 3, w - 6, h - 6);
      c.fillStyle = "#e8d3a2";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.font = `${Math.round(h * 0.56)}px "DM Serif Display", Georgia, serif`;
      c.fillText(t, w / 2, h / 2 + 1);
    });
    mesh.position.set(SHELF_X + 0.002, y, z);
    group.add(mesh);
    decor.push(mesh);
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
        drawCover(cell, movie);
        const mesh = new THREE.Mesh(boxGeometry(cell), material);
        mesh.position.set(BOX_X, L.ROW_Y[r], L.slotZ(i + offset));
        mesh.rotation.z = 0.05;
        mesh.scale.y = 0.001;
        group.add(mesh);
        const box = { mesh, index: flat, movie, hover: 0, t: 0, delay: 0.2 + flat * 0.02, leaving: false, hidden: false };
        boxes.push(box);
        if (movie.poster_url) {
          const mine = generation;
          posterImage(movie.poster_url)
            .then((img) => {
              if (mine === generation) drawPoster(cell, img);
            })
            .catch((e) => console.warn(`street3d: poster of "${movie.title}" did not load, its cover stays`, e));
        }
        flat += 1;
      });
      addPlaque(row.title, r, L.slotZ(0) - 0.4);
    });
    if (guestSign) addGuestSign(L.slotZ(0));
    return flat;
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
        b.t = Math.min(1, b.t + dt / 0.3);
        b.mesh.scale.y = Math.max(0.001, ease(b.t));
      }
      const want = hovered && hovered.type === "box" && hovered.index === b.index ? 1 : 0;
      b.hover += (want - b.hover) * Math.min(1, dt * 10);
      b.mesh.rotation.z = 0.05 - b.hover * 0.3;
      b.mesh.position.x = BOX_X + b.hover * 0.035;
      b.mesh.visible = !b.hidden;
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

  return { group, setStock, update, pick, setHover, screenRect, setHidden, count, dispose };
}
