/*
 * shelf.html on desktop with the 3D street on: the shelf is the 3D shelf wall of the shop
 * (index.html?shop=shelf, js/street3d.js). This tiny script, loaded first in shelf.html,
 * sends you there, so every "Your shelf" link of every page (header, onboarding, 2D pages)
 * brings you back to the 3D shelf. It does nothing when the 3D street is off for this tab
 * (flag off, "2D view" pressed), the window is narrow or WebGL is missing.
 * Needs js/config.js and js/street-logic.js first.
 */
(function () {
  "use strict";
  const Config = window.DiscoConfig;
  const Logic = window.DiscoStreetLogic;
  if (!Config || !Logic || Config.street3d !== true) return;
  let webgl = false;
  try {
    const canvas = document.createElement("canvas");
    webgl = Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch (e) {
    webgl = false;
  }
  if (Logic.canUse3D({ width: window.innerWidth, webgl, flag: true })) {
    window.location.replace(Logic.shopRedirectHref(window.location.search));
  }
})();
