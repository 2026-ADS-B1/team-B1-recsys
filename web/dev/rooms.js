/*
 * Dev page web/dev/rooms.html: one tile per ready room and mode (header, shelf boxes,
 * banner, member card), with the contrast of --text and --muted on --bg and --surface (WCAG ratio).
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

  const SAMPLE_MOVIES = [
    { movie_id: 1, title: "Heat", year: 1995, genres: ["Action", "Crime"], poster_url: null, mean_rating: 4.4, n_ratings: 30000 },
    { movie_id: 2, title: "Amélie", year: 2001, genres: ["Comedy", "Romance"], poster_url: null, mean_rating: 4.1, n_ratings: 12000 },
    { movie_id: 3, title: "Alien", year: 1979, genres: ["Horror", "Sci-Fi"], poster_url: null, mean_rating: 4.3, n_ratings: 25000 },
  ];
  const SAMPLE_MEMBER = { display_name: "Sample", avatar: "fox", member_no: "0042", since: "2026-12", taste: "Drama · Comedy" };

  const grid = document.getElementById("preview-grid");
  const template = document.getElementById("room-tile");

  // The tiles show every room at once, so this page loads every room's CSS (the real pages load one).
  window.DiscoRooms.list().forEach((room) => {
    const css = window.DiscoRooms.cssPath(room.id);
    if (css) window.DiscoTheme.ensureRoomCss(room.id, "card");
    ["dark", "light"].forEach((mode) => {
      const tile = template.content.firstElementChild.cloneNode(true);
      tile.setAttribute("data-room", room.id);
      tile.setAttribute("data-mode", mode);
      tile.querySelector(".tile__name").textContent = `${room.name} · ${mode}`;
      grid.appendChild(tile);

      const boxes = tile.querySelector(".tile__boxes");
      SAMPLE_MOVIES.forEach((movie) => {
        const slot = document.createElement("li");
        slot.className = "shelf__slot";
        slot.appendChild(window.DiscoBox.render(movie));
        boxes.appendChild(slot);
      });
      tile
        .querySelector(".tile__card")
        .appendChild(window.DiscoCard.render({ ...SAMPLE_MEMBER, card_style: room.id }, { mode, room: room.id, assetBase: "../" }));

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
