/*
 * The 2D / 3D switch of Videoclub Disco Loco (the browser side of js/street-logic.js).
 *
 *   DiscoView.available()   true when this browser can do 3D (flag on, desktop width, WebGL):
 *                           the header then shows the 2D / 3D switch
 *   DiscoView.wants3D()     true when this page should open in 3D (available and the view is "3d")
 *   DiscoView.mode()        "3d" while the 3D shop is on screen (or about to be), else "2d"
 *   DiscoView.toggle()      saves the other view for this browser and goes to the equivalent place:
 *                           2D page -> its 3D place (shelf -> shelf wall, entry -> street ...),
 *                           3D place -> its 2D page
 *   DiscoView.redirectTo3D() 2D pages that have a 3D place (shelf.html, members.html) call it
 *                           first, so that every link to them lands in 3D when 3D is the view
 *   DiscoView.forceTwoD()   3D failed: 2D for the rest of this tab. The saved choice stays and the switch stays
 *                           in the header, so the visitor can try 3D again (it clears the failure)
 *
 * The choice is kept in localStorage "disco.view" (js/config.js). ?street3d=on|off in the
 * address still overrides it, for tests. js/street3d.js sets window.DiscoStreet.place() while the
 * 3D shop runs, and fires "disco:view" ({ detail: { mode } }) when it starts or stops, so the
 * header button follows.
 *
 * Needs js/config.js and js/street-logic.js first.
 */
(function (root) {
  "use strict";

  const Config = root.DiscoConfig || {};
  const Logic = root.DiscoStreetLogic;
  let webglCache = null;

  function webglAvailable() {
    if (webglCache === null) {
      try {
        const canvas = document.createElement("canvas");
        const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
        webglCache = Boolean(gl);
        const lose = gl && gl.getExtension && gl.getExtension("WEBGL_lose_context");
        if (lose) lose.loseContext(); // the probe must not use up one of the few contexts a browser allows
      } catch (e) {
        webglCache = false;
      }
    }
    return webglCache;
  }

  function available() {
    if (!Logic || Config.street3d !== true) return false; // no test context when the flag is off
    return Logic.canUse3D({ width: root.innerWidth, webgl: webglAvailable(), flag: true });
  }

  function wants3D() {
    return available() && Config.view !== "2d";
  }

  /** The place of the running 3D shop (null when there is none). */
  function running() {
    const street = root.DiscoStreet;
    return street && typeof street.place === "function" ? street.place() : null;
  }

  // "disco:view" ({ detail: { mode } }) comes from js/street3d.js (starts, stops) and entry.js (gave up).
  let told = null;
  document.addEventListener("disco:view", (event) => {
    told = event.detail && event.detail.mode === "3d" ? "3d" : "2d";
  });

  /** "3d" while the 3D shop is on screen (or loading), "2d" when the page is 2D or 3D gave up. */
  function mode() {
    // Only the entry page turns into the 3D shop; the other 2D pages stay 2D whatever the saved view is.
    const entry = Logic && Logic.pageName(root.location.pathname) === "index.html";
    return told || (entry && wants3D() ? "3d" : "2d");
  }

  function safe(get) {
    try {
      return get();
    } catch (e) {
      return null;
    }
  }

  /** Goes to the other view. Does nothing when 3D is not available. */
  function toggle() {
    if (!available()) return;
    const search = root.location.search;
    const page = Logic.pageName(root.location.pathname);
    const storage = safe(() => root.localStorage);
    let href;
    if (mode() === "3d") {
      Config.saveView(storage, "2d");
      href = Logic.twoDHref(running() || Logic.placeOfPage(page) || "street", search);
    } else {
      Config.saveView(storage, "3d");
      href = Logic.threeDHref(page, search);
    }
    // The choice made here wins over an old ?street3d= test override of this tab.
    safe(() => root.sessionStorage.removeItem(Config.STREET3D_KEY));
    safe(() => root.sessionStorage.removeItem(Config.FAILED_KEY)); // a new try
    root.location.assign(href);
  }

  /**
   * 3D could not run: 2D for the rest of this tab. The saved choice is not touched, and this is NOT the test override
   * ?street3d=off (that one hides the switch): the switch stays, and pressing it tries 3D again.
   */
  function forceTwoD() {
    safe(() => root.sessionStorage.setItem(Config.FAILED_KEY, "1"));
  }

  /** For a 2D page that has a 3D place: go there when 3D is the view. Returns true if it went. */
  function redirectTo3D() {
    if (!wants3D()) return false;
    const place = Logic.placeOfPage(Logic.pageName(root.location.pathname));
    if (!place || !Logic.READY_PLACES.includes(place) || place === "street") return false;
    const hash = root.location.hash;
    if (place === "corner" && hash === "#edit-card") {
      // the header item "Edit your card": the counter, with the card big in the middle and the tools beside it
      root.location.replace(Logic.shopHref("counter", root.location.search, { edit: "card" }));
      return true;
    }
    root.location.replace(Logic.shopHref(place, root.location.search) + hash); // #sign-in and #join keep their focus
    return true;
  }

  root.DiscoView = { available, wants3D, mode, toggle, forceTwoD, redirectTo3D, webglAvailable };
})(window);
