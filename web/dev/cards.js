/*
 * Dev page web/dev/cards.html: the six demo cards (team_seed.json) in their
 * rooms, dark and light, the three sizes, and the print animation.
 */
(function () {
  "use strict";

  const Card = window.DiscoCard;
  const Member = window.DiscoMember;
  const status = document.getElementById("cards-status");
  const API_BASE = (new URLSearchParams(location.search).get("api") || "").replace(/\/$/, "");

  // A demo member of the seed as a card member (the me shape + taste).
  function memberOf(seed, taste) {
    return {
      username: seed.id,
      display_name: seed.display_name,
      card_style: seed.card_style,
      avatar: seed.avatar,
      member_no: seed.member_no,
      since: seed.since,
      taste,
    };
  }

  // Genres of the seed films from the API (one request per film; dev page only).
  async function genresById(members) {
    const ids = new Set();
    members.forEach((m) => m.ratings.forEach((r) => ids.add(r.movie_id)));
    const found = new Map();
    await Promise.all(
      Array.from(ids).map(async (id) => {
        try {
          const res = await fetch(`${API_BASE}/movies/${id}`);
          if (res.ok) found.set(id, await res.json());
        } catch (e) {
          /* no API: the taste stays "still deciding" */
        }
      })
    );
    return found;
  }

  function draw(members, movies) {
    const byMode = { dark: document.getElementById("cards-dark"), light: document.getElementById("cards-light") };
    Object.entries(byMode).forEach(([mode, box]) => {
      box.textContent = "";
      members.forEach((m) => {
        const taste = Member.tasteOf(m.ratings, movies);
        box.appendChild(Card.render(memberOf(m, taste), { mode, assetBase: "../" }));
      });
    });

    // One card for every ready room, dark then light.
    const rooms = document.getElementById("cards-rooms");
    rooms.textContent = "";
    const sample = members[0];
    ["dark", "light"].forEach((mode) => {
      window.DiscoRooms.list().forEach((room) => {
        const m = { ...memberOf(sample, Member.tasteOf(sample.ratings, movies)), card_style: room.id };
        rooms.appendChild(Card.render(m, { mode, room: room.id, assetBase: "../" }));
      });
    });

    const sizes = document.getElementById("cards-sizes");
    sizes.textContent = "";
    const first = members[0];
    ["small", "normal", "big"].forEach((size) => {
      sizes.appendChild(
        Card.render(memberOf(first, Member.tasteOf(first.ratings, movies)), { size, mode: "dark", assetBase: "../" })
      );
    });

    const select = document.getElementById("print-member");
    if (!select.options.length) {
      members.forEach((m) => {
        const option = document.createElement("option");
        option.value = m.id;
        option.textContent = m.display_name;
        select.appendChild(option);
      });
    }
    document.getElementById("print-button").onclick = () => {
      const m = members.find((x) => x.id === select.value) || first;
      const box = document.getElementById("cards-print");
      box.textContent = "";
      const card = Card.render(memberOf(m, Member.tasteOf(m.ratings, movies)), { mode: "dark", assetBase: "../" });
      box.appendChild(card);
      Card.print(card);
    };
  }

  async function start() {
    let seed;
    try {
      const res = await fetch("../demo/team_seed.json");
      seed = await res.json();
    } catch (e) {
      status.textContent = "Could not read web/demo/team_seed.json.";
      return;
    }
    const members = seed.members || [];
    draw(members, null);
    status.textContent = "Asking the API for the genres of the seed films…";
    const movies = await genresById(members);
    if (movies.size) {
      draw(members, movies);
      status.textContent = `Taste from the genres of ${movies.size} films (API).`;
    } else {
      status.textContent = "API not reachable: Taste shows still deciding.";
    }
  }

  start();
})();
