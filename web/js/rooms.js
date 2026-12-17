/*
 * Rooms of Videoclub Disco Loco (01_DESIGN.md §3).
 *
 * A room is a colour theme chosen on the member card (card style id = room id).
 * Its colours are in styles/tokens.css, one block per room and mode. A room is
 * only offered, and only applied, when it is ready: an unknown or not-ready room
 * falls back to Walnut.
 *
 * Each room has:
 *   id          card style id, also the value of data-room on <html>
 *   name        display name
 *   logoFont    font family of the logo
 *   titleFont   font family of the titles and section headings
 *   ready       true when its tokens exist in tokens.css (and its decorations)
 *   themed      true for the themed rooms (PR12), offered only with DiscoConfig.themedRooms.
 *               A themed room has its decorations and fonts in styles/rooms/<id>.css,
 *               which js/theme.js loads only while the room is shown (cssPath).
 *
 * To add a room: write its two blocks (dark, light) in tokens.css, add its id
 * to the inline <script> in the <head> of every page, then set ready: true here.
 * A test checks that the pages and this list agree.
 *
 * Works in the browser as window.DiscoRooms and in Node with require() for the tests.
 */
(function (root) {
  "use strict";

  const DEFAULT_ROOM = "walnut";
  const LOGO = "Shrikhand";
  const TITLE = "DM Serif Display";

  const ROOMS = Object.freeze(
    [
      { id: "walnut", name: "Walnut", logoFont: LOGO, titleFont: TITLE, ready: true, themed: false },
      { id: "ebony", name: "Ebony", logoFont: LOGO, titleFont: TITLE, ready: true, themed: false },
      { id: "cherry", name: "Cherry", logoFont: LOGO, titleFont: TITLE, ready: true, themed: false },
      { id: "linen", name: "Linen", logoFont: LOGO, titleFont: TITLE, ready: true, themed: false },
      { id: "lavender", name: "Lavender", logoFont: LOGO, titleFont: TITLE, ready: true, themed: false },
      { id: "coquette", name: "Coquette", logoFont: LOGO, titleFont: "Playfair Display", ready: true, themed: true },
      { id: "noir", name: "Noir", logoFont: LOGO, titleFont: "Special Elite", ready: true, themed: true },
      { id: "haunted", name: "Haunted", logoFont: LOGO, titleFont: "Creepster", ready: true, themed: true },
      { id: "punk", name: "Punk", logoFont: "Metal Mania", titleFont: "Metal Mania", ready: true, themed: true },
      { id: "cottage", name: "Cottage", logoFont: LOGO, titleFont: "Cormorant Garamond", ready: true, themed: true },
      {
        id: "retro-platformer",
        name: "Retro · Platformer",
        logoFont: "Press Start 2P",
        titleFont: "Press Start 2P",
        ready: true,
        themed: true,
      },
      { id: "retro-maze", name: "Retro · Maze", logoFont: "Silkscreen", titleFont: "Silkscreen", ready: true, themed: true },
    ].map((room) => Object.freeze(room))
  );

  function normalise(id) {
    return String(id == null ? "" : id).trim().toLowerCase();
  }

  function find(id) {
    const key = normalise(id);
    return ROOMS.find((room) => room.id === key) || null;
  }

  // Themed rooms are offered only with the flag (the option wins over DiscoConfig, for tests).
  function themedAllowed(options) {
    if (options && typeof options.themedRooms === "boolean") return options.themedRooms;
    return Boolean(root.DiscoConfig && root.DiscoConfig.themedRooms);
  }

  /**
   * Rooms for the room selector, in order. Ready rooms only by default, and
   * themed rooms only when DiscoConfig.themedRooms is on.
   * Options: includeNotReady (default false), themedRooms (default: the flag).
   */
  function list(options) {
    const includeNotReady = Boolean(options && options.includeNotReady);
    const themed = themedAllowed(options);
    return ROOMS.filter((room) => (includeNotReady || room.ready) && (themed || !room.themed));
  }

  /** The room to show for a card style: a ready room id, or "walnut". */
  function resolveRoom(cardStyle, options) {
    const room = find(cardStyle);
    if (!room || !room.ready) return DEFAULT_ROOM;
    if (room.themed && !themedAllowed(options)) return DEFAULT_ROOM;
    return room.id;
  }

  /** Display name of a room ("Walnut" for an unknown id). */
  function displayName(id) {
    return (find(id) || find(DEFAULT_ROOM)).name;
  }

  /** Path (from web/) of the CSS file of a themed room that is ready, or null for the others. */
  function cssPath(id) {
    const room = find(id);
    return room && room.ready && room.themed ? `styles/rooms/${room.id}.css` : null;
  }

  /** Ids of the ready rooms (the list the inline script in each page also has). */
  function readyIds() {
    return ROOMS.filter((room) => room.ready).map((room) => room.id);
  }

  const api = { DEFAULT_ROOM, ROOMS, list, resolveRoom, displayName, readyIds, cssPath };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.DiscoRooms = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
