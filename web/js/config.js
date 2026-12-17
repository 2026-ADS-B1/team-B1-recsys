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
 *                <div id="street3d" hidden> for it).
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

  /** The flags for a page address query string (e.g. "?store=api"). */
  function build(search) {
    return {
      ...DEFAULTS,
      pages: { ...DEFAULTS.pages },
      store: storeFromSearch(search) || DEFAULTS.store,
    };
  }

  const helpers = { STORES, DEFAULTS, storeFromSearch, build };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = helpers;
  } else {
    const search = root.location ? root.location.search : "";
    root.DiscoConfig = Object.assign(build(search), helpers);
  }
})(typeof window !== "undefined" ? window : globalThis);
