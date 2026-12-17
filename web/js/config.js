/*
 * Flags of Videoclub Disco Loco (01_DESIGN.md §2).
 *
 * Unfinished parts stay behind a flag so they never break the rest. Turn a flag
 * on in DEFAULTS when its PR is ready.
 *
 *   store        "api" (Dídac's accounts API, the default) or "mock" (plan B and
 *                Node tests: accounts in this browser). ?store=mock or ?store=api in
 *                the page address switches it.
 *   street3d     3D street on the entry page (PR13; index.html has the empty
 *                <div id="street3d" hidden> for it). Off by default until it is
 *                good enough; ?street3d=on or ?street3d=off in the address switches
 *                it for a test (the "2D view" button uses ?street3d=off). The choice is
 *                kept for the rest of the tab (sessionStorage "disco.street3d"), so the
 *                other pages know it too (shelf.html sends you to the 3D shelf).
 *   music        lo-fi music and the header speaker.
 *   catalogueShelfView  the Shelf view of the catalogue (PR14); Grid until then.
 *   themedRooms  themed rooms (Coquette, Noir, Retro…), PR12. Each one is also behind its own
 *                ready flag in js/rooms.js, so a room that is not finished stays hidden.
 *   pages.*      pages that exist yet: shelf (PR05, on), members (PR06, on),
 *                films (PR09, on), onboarding (US6.12, on).
 *
 * Works in the browser as window.DiscoConfig (the flags plus the helpers below)
 * and in Node with require() for the tests.
 */
(function (root) {
  "use strict";

  const STORES = ["mock", "api"];

  const DEFAULTS = Object.freeze({
    store: "api",
    street3d: false,
    music: false,
    themedRooms: true,
    catalogueShelfView: false,
    pages: Object.freeze({ shelf: true, films: true, members: true, onboarding: true }),
  });

  /** The store asked for in the address (?store=api), or null if none or not valid. */
  function storeFromSearch(search) {
    const value = new URLSearchParams(search || "").get("store");
    const store = (value || "").trim().toLowerCase();
    return STORES.includes(store) ? store : null;
  }

  /** true / false when the address says ?street3d=on|off (also 1|0, true|false), else null. */
  function street3dFromSearch(search) {
    const value = (new URLSearchParams(search || "").get("street3d") || "").trim().toLowerCase();
    if (["on", "1", "true"].includes(value)) return true;
    if (["off", "0", "false"].includes(value)) return false;
    return null;
  }

  const STREET3D_KEY = "disco.street3d";

  /** The flags for a page address query string (e.g. "?store=api"). stored: "on" | "off" kept for this tab (or null). */
  function build(search, stored) {
    const asked = street3dFromSearch(search);
    const street3d = asked !== null ? asked : stored === "on" ? true : stored === "off" ? false : null;
    return {
      ...DEFAULTS,
      pages: { ...DEFAULTS.pages },
      store: storeFromSearch(search) || DEFAULTS.store,
      street3d: street3d === null ? DEFAULTS.street3d : street3d,
    };
  }

  const helpers = { STORES, DEFAULTS, STREET3D_KEY, storeFromSearch, street3dFromSearch, build };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = helpers;
  } else {
    const search = root.location ? root.location.search : "";
    let stored = null;
    try {
      stored = root.sessionStorage.getItem(STREET3D_KEY);
      const asked = street3dFromSearch(search);
      if (asked !== null) {
        stored = asked ? "on" : "off";
        root.sessionStorage.setItem(STREET3D_KEY, stored);
      }
    } catch (e) {
      /* no storage: the address decides, for this page only */
    }
    root.DiscoConfig = Object.assign(build(search, stored), helpers);
  }
})(typeof window !== "undefined" ? window : globalThis);
