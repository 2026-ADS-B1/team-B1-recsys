/*
 * The entry of Videoclub Disco Loco (index.html, 01_DESIGN.md §7): the 2D shop
 * sign. No header; the footer comes from js/shell.js.
 *
 *   Guest   Come in (-> members.html), Just browsing (-> shelf.html), and the
 *           small links Sign in · Continue as guest.
 *   Member  "Welcome back, <name>" and Go to your shelf (the session of
 *           DiscoStore.current(), no request).
 * Just browsing never signs anybody out.
 *
 * Links keep ?store= and ?api= of the address (DiscoCounter.carryParams).
 * The 3D street (PR13) will use #street3d when DiscoConfig.street3d is on, on
 * desktop, with WebGL and without reduced motion; this page stays its fallback.
 */
(function () {
  "use strict";

  const Store = window.DiscoStore;
  const Counter = window.DiscoCounter;
  const search = window.location.search;

  document.querySelectorAll("a[data-carry]").forEach((link) => {
    link.setAttribute("href", Counter.carryParams(link.getAttribute("href"), search));
  });

  const member = Store ? Store.current() : null;
  if (member) {
    document.getElementById("entry-welcome").textContent = Counter.welcomeText(member);
    document.getElementById("entry-guest").hidden = true;
    document.getElementById("entry-member").hidden = false;
  }
})();
