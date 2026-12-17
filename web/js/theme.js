/*
 * Dark / light mode and room of Videoclub Disco Loco (01_DESIGN.md §0, §3).
 *
 * The page shows <html data-room="<room>" data-mode="dark|light">; tokens.css
 * has the colours for each pair.
 *
 * Mode: the choice saved with the header button wins; without one, the system
 * setting (prefers-color-scheme); without one, dark. While nothing is saved the
 * page follows the system when it changes.
 *
 * Room: the signed-in member's card_style (js/store.js calls setMember with the
 * member, and again when the card changes or they sign out). A guest gets the
 * room saved in localStorage "disco.room", or Walnut. ?room=<id> in the address
 * wins over both, for testing (not saved). Unknown or not-ready rooms fall back
 * to Walnut (DiscoRooms.resolveRoom).
 *
 * To avoid a colour flash, every page has a tiny inline <script> in <head> that
 * sets the two attributes before the CSS paints, with the same rules (it reads
 * the member's card_style from Dídac's session "recsys.session"). This file
 * then keeps them up to date.
 *
 * Themed rooms: the decorations and fonts of a themed room are in
 * styles/rooms/<id>.css. This file adds that <link> when the room is shown and
 * removes it when the page changes room, so a room's fonts only load when needed.
 * DiscoTheme.ensureRoomCss(id) adds it for a member card of another room (js/card.js).
 *
 * Browser: window.DiscoTheme (needs js/rooms.js first). Fires a "disco:theme"
 * event on document with { room, mode } after every change.
 * Node: require() gives the pure helpers, for the tests.
 */
(function (root) {
  "use strict";

  const MODES = ["dark", "light"];
  const DEFAULT_MODE = "dark";
  const MODE_KEY = "disco.mode";
  const ROOM_KEY = "disco.room";

  const Rooms =
    typeof module !== "undefined" && module.exports ? require("./rooms.js") : root.DiscoRooms;

  function validMode(value) {
    return MODES.includes(value) ? value : null;
  }

  /**
   * "dark" or "light". saved: the choice saved with the button (or null).
   * systemPrefersDark: true / false from the system, or null when it says nothing.
   */
  function resolveMode(input) {
    const saved = validMode(input && input.saved);
    if (saved) return saved;
    const system = input ? input.systemPrefersDark : null;
    if (system === true) return "dark";
    if (system === false) return "light";
    return DEFAULT_MODE;
  }

  /** The other mode. */
  function nextMode(mode) {
    return mode === "light" ? "dark" : "light";
  }

  /** aria-label of the theme button: it says what a click does. */
  function buttonLabel(mode) {
    return mode === "light" ? "Switch to dark mode" : "Switch to light mode";
  }

  /** The room asked for in the address (?room=cherry), or null. */
  function roomFromSearch(search) {
    const value = new URLSearchParams(search || "").get("room");
    return value && value.trim() ? value.trim().toLowerCase() : null;
  }

  /** The room to show: ?room= wins over the saved room; always a ready room. */
  function resolveRoomChoice(input) {
    const asked = roomFromSearch(input && input.search) || (input && input.saved) || null;
    return Rooms.resolveRoom(asked, input);
  }

  /**
   * The room to show with a member: ?room= wins (testing), then the member's
   * card_style, then (guests) the saved room. Always a ready room: a member whose
   * room is not ready yet gets Walnut, not the saved room.
   */
  function roomFor(input) {
    const data = input || {};
    const fromSearch = roomFromSearch(data.search);
    if (fromSearch) return Rooms.resolveRoom(fromSearch, data);
    if (data.member && data.member.card_style) return Rooms.resolveRoom(data.member.card_style, data);
    return Rooms.resolveRoom(data.saved || null, data);
  }

  const helpers = {
    MODES,
    DEFAULT_MODE,
    MODE_KEY,
    ROOM_KEY,
    resolveMode,
    nextMode,
    buttonLabel,
    roomFromSearch,
    resolveRoomChoice,
    roomFor,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = helpers;
    return;
  }

  // ---------- browser ----------

  // localStorage can throw (private mode, blocked storage): then nothing is saved.
  function read(key) {
    try {
      return root.localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function write(key, value) {
    try {
      root.localStorage.setItem(key, value);
    } catch (e) {
      /* the choice lasts until the page is closed */
    }
  }

  function media(query) {
    return root.matchMedia ? root.matchMedia(query) : null;
  }

  const lightQuery = media("(prefers-color-scheme: light)");
  const darkQuery = media("(prefers-color-scheme: dark)");

  function systemPrefersDark() {
    if (lightQuery && lightQuery.matches) return false;
    if (darkQuery && darkQuery.matches) return true;
    return null;
  }

  // The room CSS is next to the other styles; it takes the ?v= of this script.
  const ownScript = document.currentScript && document.currentScript.src;

  function roomCssUrl(room) {
    const path = Rooms.cssPath(room);
    if (!path || !ownScript) return null;
    const url = new URL(`../${path}`, ownScript);
    url.search = new URL(ownScript).search;
    return url.href;
  }

  function findRoomLink(room) {
    return Array.from(document.querySelectorAll("link[data-room-css]")).find(
      (link) => link.getAttribute("data-room-css") === room
    );
  }

  /** Adds the CSS of a themed room (once). Used for member cards of rooms other than the page's. */
  function ensureRoomCss(room, owner) {
    const href = roomCssUrl(room);
    if (!href) return;
    let link = findRoomLink(room);
    if (!link) {
      link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.setAttribute("data-room-css", room);
      document.head.appendChild(link);
    }
    if (owner === "page") link.setAttribute("data-room-page", "");
    else link.setAttribute("data-room-card", "");
  }

  // The page's room CSS stays only while the page is in that room (or a card needs it).
  function syncRoomCss(room) {
    document.querySelectorAll("link[data-room-page]").forEach((link) => {
      if (link.getAttribute("data-room-css") === room) return;
      link.removeAttribute("data-room-page");
      if (!link.hasAttribute("data-room-card")) link.remove();
    });
    ensureRoomCss(room, "page");
  }

  let current = { room: Rooms.DEFAULT_ROOM, mode: DEFAULT_MODE };
  let member = null; // the signed-in member (setMember), null for a guest

  /** Sets data-room and data-mode on <html>. Missing values keep the current ones. */
  function apply(options) {
    const room = Rooms.resolveRoom((options && options.room) || current.room);
    const mode = validMode(options && options.mode) || current.mode;
    current = { room, mode };
    const html = document.documentElement;
    html.setAttribute("data-room", room);
    html.setAttribute("data-mode", mode);
    syncRoomCss(room);
    document.dispatchEvent(new CustomEvent("disco:theme", { detail: { ...current } }));
    return { ...current };
  }

  /** The mode and room from the saved choices, the system and the address. */
  function fromSettings() {
    return {
      room: roomFor({ search: root.location.search, member, saved: read(ROOM_KEY) }),
      mode: resolveMode({ saved: read(MODE_KEY), systemPrefersDark: systemPrefersDark() }),
    };
  }

  /** Switches dark ↔ light, saves the choice and applies it. */
  function toggleMode() {
    const mode = nextMode(current.mode);
    write(MODE_KEY, mode);
    return apply({ mode });
  }

  function getMode() {
    return current.mode;
  }

  function getRoom() {
    return current.room;
  }

  /** The signed-in member (or null): their card's room is shown. Called by js/store.js. */
  function setMember(value) {
    member = value && value.card_style ? { card_style: value.card_style } : null;
    return apply({ room: roomFor({ search: root.location.search, member, saved: read(ROOM_KEY) }) });
  }

  // Follow the system while there is no saved choice.
  function onSystemChange() {
    if (validMode(read(MODE_KEY))) return;
    apply({ mode: resolveMode({ saved: null, systemPrefersDark: systemPrefersDark() }) });
  }

  [lightQuery, darkQuery].forEach((query) => {
    if (query && query.addEventListener) query.addEventListener("change", onSystemChange);
  });

  root.DiscoTheme = { ...helpers, apply, toggleMode, getMode, getRoom, setMember, ensureRoomCss };

  apply(fromSettings());
})(typeof window !== "undefined" ? window : globalThis);
