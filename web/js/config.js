/*
 * Flags of Videoclub Disco Loco (01_DESIGN.md §2).
 *
 * Unfinished parts stay behind a flag so they never break the rest. Turn a flag
 * on in DEFAULTS when its PR is ready.
 *
 *   store        "api" (Dídac's accounts API, the default) or "mock" (plan B and
 *                Node tests: accounts in this browser). ?store=mock or ?store=api in
 *                the page address switches it.
 *   street3d     the 3D shop is available (PR13; index.html has the empty
 *                <div id="street3d" hidden> for it). On: the header offers the 2D / 3D
 *                switch where the browser can do 3D (desktop width, WebGL). Off: always 2D,
 *                no switch. ?street3d=on or ?street3d=off in the address overrides it for a
 *                test; that override is kept for the rest of the tab (sessionStorage
 *                "disco.street3d"). A 3D error is NOT that override: it only makes this tab 2D
 *                ("disco.street3d.failed"), and the 2D / 3D switch stays in the header to try again.
 *   street3dDefault  "3d" or "2d": what a visitor gets before they choose. "3d" starts in
 *                3D on desktop. The visitor's choice (the header switch) is kept in this
 *                browser (localStorage "disco.view") and wins over the default.
 *   view         "3d" or "2d": what this page should use, from the rules above (the
 *                browser may still say no: narrow window, no WebGL; see js/view.js).
 *   music        lo-fi music and the header speaker.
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
    street3d: true,
    street3dDefault: "3d",
    music: false,
    themedRooms: true,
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
  const FAILED_KEY = "disco.street3d.failed"; // 3D did not work in this tab: 2D here, but the switch stays
  const VIEW_KEY = "disco.view";

  /** "3d" or "2d" for a stored or typed value, null for anything else. */
  function cleanView(value) {
    const view = String(value || "").trim().toLowerCase();
    return view === "3d" || view === "2d" ? view : null;
  }

  /** The visitor's saved choice ("3d" | "2d" | null). Storage errors (private mode) give null. */
  function readView(storage) {
    if (!storage) return null;
    try {
      return cleanView(storage.getItem(VIEW_KEY));
    } catch (e) {
      return null;
    }
  }

  /** Saves the choice; false when it could not be saved (nothing breaks, the page just forgets it). */
  function saveView(storage, view) {
    const clean = cleanView(view);
    if (!storage || !clean) return false;
    try {
      storage.setItem(VIEW_KEY, clean);
      return true;
    } catch (e) {
      return false;
    }
  }

  /**
   * The flags for a page address query string (e.g. "?store=api").
   *   override: "on" | "off" kept for this tab (or null)
   *   preferred: "3d" | "2d" the visitor chose before (or null)
   *   failed: true when 3D did not work in this tab (js/view.js forceTwoD)
   * ?street3d= in the address wins over the tab override, which wins over a failure, which wins over the visitor's choice.
   * An override on forces 3D, an override off forces 2D (and no switch, for tests). A failure only makes the
   * tab 2D: the switch is still offered, so that the visitor can try 3D again.
   */
  function build(search, override, preferred, failed) {
    const asked = street3dFromSearch(search);
    const forced = asked !== null ? asked : override === "on" ? true : override === "off" ? false : null;
    const flag = forced === null ? DEFAULTS.street3d : forced;
    const view = forced !== null ? (forced ? "3d" : "2d") : failed ? "2d" : cleanView(preferred) || DEFAULTS.street3dDefault;
    return {
      ...DEFAULTS,
      pages: { ...DEFAULTS.pages },
      store: storeFromSearch(search) || DEFAULTS.store,
      street3d: flag,
      view,
    };
  }

  const helpers = { STORES, DEFAULTS, STREET3D_KEY, FAILED_KEY, VIEW_KEY, storeFromSearch, street3dFromSearch, cleanView, readView, saveView, build };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = helpers;
  } else {
    const search = root.location ? root.location.search : "";
    let stored = null;
    let preferred = null;
    let failed = false;
    try {
      preferred = readView(root.localStorage);
    } catch (e) {
      /* no storage: the default decides */
    }
    try {
      stored = root.sessionStorage.getItem(STREET3D_KEY);
      failed = root.sessionStorage.getItem(FAILED_KEY) === "1";
      const asked = street3dFromSearch(search);
      if (asked !== null) {
        stored = asked ? "on" : "off";
        root.sessionStorage.setItem(STREET3D_KEY, stored);
      }
    } catch (e) {
      /* no storage: the address decides, for this page only */
    }
    root.DiscoConfig = Object.assign(build(search, stored, preferred, failed), helpers);
  }
})(typeof window !== "undefined" ? window : globalThis);
