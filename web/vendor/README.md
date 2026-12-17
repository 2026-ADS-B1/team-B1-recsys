# Vendored libraries

Everything here is served from our own origin. Nothing is loaded from a CDN at runtime.

| Library | Version | Licence | Files | Used by |
|---|---|---|---|---|
| [Three.js](https://threejs.org) | r152 (npm `three@0.152.2`) | MIT | `three/three.module.min.js`, `three/LICENSE` | the 3D street (`js/street3d.js`) |

Why r152: the reference scene was written for r149. r152 is the first release with
a single `three.module.min.js` file that still uses the same (legacy) light units,
so the scene looks the same. Do not move past r154 without checking the lights
(r155 changed them).

To update: `npm pack three@<version>`, copy `build/three.module.min.js` and `LICENSE`
into `three/`, and change the version in this file.
