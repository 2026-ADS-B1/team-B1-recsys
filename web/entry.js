/*
 * The entry of Videoclub Disco Loco (index.html, 01_DESIGN.md §7): the 2D shop
 * sign, or the 3D street on top of it.
 *
 *   Guest   Come in (-> members.html), Just browsing (-> shelf.html), and the
 *           small links Sign in · Continue as guest.
 *   Member  "Welcome back, <name>" and Go to your shelf (the session of
 *           DiscoStore.current(), no request).
 * Just browsing never signs anybody out.
 *
 * Links keep ?store= and ?api= of the address (DiscoCounter.carryParams).
 *
 * 3D street (PR13): when DiscoStreetLogic.shouldStart3D says yes (flag street3d on,
 * window at least 900 px wide, WebGL, and the view is "3d": the default on desktop unless the
 * visitor chose 2D with the header switch), js/street3d.js is loaded (import(), only
 * then) and the same buttons walk through the street. "Opening the store…" shows at once;
 * if the scene is not ready in 8 s or anything fails, the 2D sign stays (the error goes to
 * the console only). Reduced motion keeps the 3D street and every walk (25% shorter, see
 * js/street-logic.js).
 * index.html?shop=shelf, counter, aisle or corner starts at that place of the shop (js/shop-redirect.js
 * sends shelf.html, members.html, catalogue.html and films.html here; &edit=card shows your card at the counter). In the 2D sign, "Walk in 3D" is the way back to 3D.
 */
(function () {
  "use strict";

  const Store = window.DiscoStore;
  const Counter = window.DiscoCounter;
  const Logic = window.DiscoStreetLogic;
  const search = window.location.search;
  const ownScript = document.currentScript && document.currentScript.src;

  document.querySelectorAll("a[data-carry]").forEach((link) => {
    link.setAttribute("href", Counter.carryParams(link.getAttribute("href"), search));
  });

  // The sign shows the member who is signed in NOW: it is drawn again whenever the member changes
  // (sign in at the counter, switch member, sign out, card edits), never kept from the page load.
  function renderMember(who) {
    const view = Counter.entryView(who);
    document.getElementById("entry-welcome").textContent = view.welcome;
    document.getElementById("entry-guest").hidden = view.signedIn;
    document.getElementById("entry-member").hidden = !view.signedIn;
  }
  const member = Store ? Store.current() : null;
  renderMember(member);
  if (Store) Store.onChange(renderMember);

  // ---------- the 3D street ----------

  const webglAvailable = () => (window.DiscoView ? window.DiscoView.webglAvailable() : false);

  function reducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  /** The address of a script next to this one, with the same ?v= (cache busting). */
  function sibling(path) {
    const url = new URL(path, ownScript || window.location.href);
    if (ownScript) url.search = new URL(ownScript).search;
    return url.href;
  }

  function show2D() {
    document.body.classList.remove("entry--3d-loading", "entry--3d");
    document.getElementById("street3d").hidden = true;
    const header = document.getElementById("site-header");
    if (header) header.hidden = true; // the 2D sign has no header
    document.dispatchEvent(new CustomEvent("disco:view", { detail: { mode: "2d" } }));
  }

  // index.html?shop=shelf or ?shop=counter: the 2D pages send you here when the view is 3D
  // (js/shop-redirect.js), and the header switch comes here from them.
  const shopParam = new URLSearchParams(search).get("shop");
  const shopEntry = ["shelf", "counter", "aisle", "corner", "welcome"].includes(shopParam) ? shopParam : null;
  const editCard = new URLSearchParams(search).get("edit") === "card"; // ?shop=counter&edit=card

  /** Back to the 2D page of the place for good (this tab): used when the 3D shop cannot start. */
  function goTo2DPlace() {
    if (window.DiscoView) window.DiscoView.forceTwoD(); // this tab only; the saved choice stays
    const page = { counter: "members.html", aisle: "catalogue.html", corner: "films.html", welcome: "onboarding.html" }[shopEntry] || "shelf.html";
    window.location.replace(Counter.carryParams(page, search) + (editCard ? "#edit-card" : window.location.hash));
  }

  /** The 3D shop gets this long to be ready; after that the 2D page stays (first visits and slow networks). */
  const READY_MS = 8000;

  async function startStreet() {
    const container = document.getElementById("street3d");
    container.hidden = false;
    document.body.classList.add("entry--3d-loading");
    let gaveUp = false;
    let street = null;

    function giveUp(why, error) {
      if (gaveUp) return;
      gaveUp = true;
      console.warn(`The 3D street ${why}, using the 2D page.`, error || "");
      if (street) street.dispose();
      if (shopEntry) goTo2DPlace();
      else show2D();
    }

    const timer = setTimeout(() => giveUp("was not ready in 8 seconds"), READY_MS);
    try {
      const module = await import(sibling("js/street3d.js"));
      const hash = window.location.hash;
      const created = await module.start({
        container,
        search,
        member,
        reducedMotion: reducedMotion(),
        startAt: shopEntry,
        edit: editCard,
        focus: hash === "#sign-in" ? "signin-username" : hash === "#join" ? "join-name" : undefined,
      });
      if (gaveUp) {
        created.dispose(); // too late: the 2D page is already there
        return;
      }
      street = created;
    } catch (error) {
      clearTimeout(timer);
      giveUp("could not start", error);
      return;
    }
    clearTimeout(timer);
    street.onFail = (error) => giveUp("stopped", error);

    container.querySelector(".street3d__loading").hidden = true;
    document.body.classList.remove("entry--3d-loading");
    document.body.classList.add("entry--3d");

    const actions = {
      "come-in": () => street.comeIn(),
      "sign-in": () => street.comeIn({ focus: "signin-username" }),
      switch: () => street.comeIn(),
      browse: () => street.browse(),
      guest: () => street.browse(),
      shelf: () => street.goToShelf(),
    };
    document.querySelectorAll("a[data-street]").forEach((link) => {
      link.addEventListener("click", (event) => {
        // let "open in a new tab" and friends work as usual
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button > 0) return;
        const run = actions[link.dataset.street];
        if (!run) return;
        event.preventDefault();
        run();
      });
    });
  }

  // The 2D sign has no header: where 3D is possible it gets its own small way into the 3D street.
  function offer3D() {
    const button = document.getElementById("entry-view");
    if (!button || !window.DiscoView || !window.DiscoView.available()) return;
    button.hidden = false;
    button.addEventListener("click", () => window.DiscoView.toggle());
  }

  const config = window.DiscoConfig || {};
  if (
    Logic &&
    Logic.shouldStart3D({
      width: window.innerWidth,
      reducedMotion: reducedMotion(),
      webgl: config.street3d === true && webglAvailable(), // no test context when the flag is off
      flag: config.street3d === true,
      view: config.view,
    })
  ) {
    startStreet();
  } else if (shopEntry) {
    goTo2DPlace(); // asked for a 3D place where 3D is not wanted or possible
  } else {
    offer3D();
    bellOnComeIn();
  }

  // The 2D sign: "Come in" rings the little door bell (only with the music on), and the page waits a moment so it is heard.
  function bellOnComeIn() {
    const music = window.DiscoMusic;
    const link = document.querySelector('a[data-street="come-in"]');
    if (!music || !link) return;
    link.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button > 0) return;
      if (!music.state().on || music.state().blocked) return;
      event.preventDefault();
      music.doorBell();
      setTimeout(() => window.location.assign(link.href), 450);
    });
  }
})();
