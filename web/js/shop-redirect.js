/*
 * shelf.html and members.html when the view is 3D: the shelf and the counter are places of the
 * 3D shop (index.html?shop=shelf and ?shop=counter, js/street3d.js). This tiny script, loaded
 * first in those pages, sends you there, so every "Your shelf" or "Sign in" link of every
 * page brings you to the 3D place. It does nothing when the view is 2D (the header switch,
 * ?street3d=off, a 3D error in this tab), the window is narrow or WebGL is missing.
 * Needs js/config.js, js/street-logic.js and js/view.js first.
 */
(function () {
  "use strict";
  if (window.DiscoView) window.DiscoView.redirectTo3D();
})();
