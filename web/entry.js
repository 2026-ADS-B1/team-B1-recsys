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
 * 3D street (PR13): when DiscoStreetLogic.canUse3D says yes (flag street3d on,
 * window at least 900 px wide, WebGL), js/street3d.js is loaded (import(), only
 * then) and the same buttons walk through the street. If anything fails, the 2D
 * sign stays (the error goes to the console only). Reduced motion keeps the 3D
 * street and every walk (25% shorter, see js/street-logic.js).
 * index.html?shop=shelf starts at the 3D shelf wall (js/shop-redirect.js sends shelf.html here).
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

  const member = Store ? Store.current() : null;
  if (member) {
    document.getElementById("entry-welcome").textContent = Counter.welcomeText(member);
    document.getElementById("entry-guest").hidden = true;
    document.getElementById("entry-member").hidden = false;
  }

  // ---------- the 3D street ----------

  function webglAvailable() {
    try {
      const canvas = document.createElement("canvas");
      return Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
    } catch (e) {
      return false;
    }
  }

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
  }

  // index.html?shop=shelf: shelf.html sends you here when the 3D street is on (js/shop-redirect.js).
  const shopEntry = new URLSearchParams(search).get("shop") === "shelf";

  /** Back to the 2D shelf for good (this tab): used when the 3D shelf cannot start. */
  function goTo2DShelf() {
    try {
      window.sessionStorage.setItem("disco.street3d", "off");
    } catch (e) {
      /* the flag stays as it is */
    }
    window.location.replace(Counter.carryParams("shelf.html", search));
  }

  async function startStreet() {
    const container = document.getElementById("street3d");
    container.hidden = false;
    document.body.classList.add("entry--3d-loading");
    let street = null;
    try {
      const module = await import(sibling("js/street3d.js"));
      street = await module.start({
        container,
        search,
        member,
        reducedMotion: reducedMotion(),
        startAt: shopEntry ? "shelf" : null,
      });
    } catch (error) {
      console.warn("The 3D street could not start, using the 2D sign.", error);
      if (shopEntry) goTo2DShelf();
      else show2D();
      return;
    }
    street.onFail = (error) => {
      console.warn("The 3D street stopped, using the 2D sign.", error);
      street.dispose();
      if (shopEntry) goTo2DShelf();
      else show2D();
    };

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

  const config = window.DiscoConfig || {};
  if (
    Logic &&
    Logic.canUse3D({
      width: window.innerWidth,
      reducedMotion: reducedMotion(),
      webgl: config.street3d === true && webglAvailable(), // no test context when the flag is off
      flag: config.street3d === true,
    })
  ) {
    startStreet();
  } else if (shopEntry) {
    goTo2DShelf(); // asked for the 3D shelf where 3D is not possible
  }
})();
