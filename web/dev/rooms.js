/*
 * Dev page web/dev/rooms.html: one tile per ready room and mode, with the
 * contrast of --text and --muted on --bg and --surface (WCAG ratio).
 */
(function () {
  "use strict";

  function luminance(hex) {
    let h = String(hex).trim().replace("#", "");
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    const [r, g, b] = [0, 2, 4].map((i) => {
      const v = parseInt(h.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function contrast(a, b) {
    const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
    return (x + 0.05) / (y + 0.05);
  }

  const grid = document.getElementById("preview-grid");
  const template = document.getElementById("room-tile");

  window.DiscoRooms.list().forEach((room) => {
    ["dark", "light"].forEach((mode) => {
      const tile = template.content.firstElementChild.cloneNode(true);
      tile.setAttribute("data-room", room.id);
      tile.setAttribute("data-mode", mode);
      tile.querySelector(".tile__name").textContent = `${room.name} · ${mode}`;
      grid.appendChild(tile);

      const style = getComputedStyle(tile);
      const token = (name) => style.getPropertyValue(`--${name}`).trim();
      const body = tile.querySelector(".tile__contrast tbody");
      ["text", "muted"].forEach((fg) => {
        const row = document.createElement("tr");
        const label = document.createElement("th");
        label.textContent = `--${fg}`;
        row.appendChild(label);
        ["bg", "surface"].forEach((bg) => {
          const ratio = contrast(token(fg), token(bg));
          const cell = document.createElement("td");
          cell.textContent = `${ratio.toFixed(2)}:1`;
          if (ratio < 4.5) cell.classList.add("fail");
          row.appendChild(cell);
        });
        body.appendChild(row);
      });
    });
  });
})();
