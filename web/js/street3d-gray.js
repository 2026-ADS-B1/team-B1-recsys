/*
 * Black and white for the 3D shop (Noir room, js/street3d.js).
 *
 * Only what is drawn by WebGL goes grey: a small patch of the shader of every material turns the
 * final colour grey by `uniform.value` (0 = colour, 1 = black and white). The HTML over the scene
 * (header, bars, the cards and papers at the counter, the DVD case) is never touched, because
 * there is no CSS filter on the canvas.
 *
 * A material that has the attribute "aSat" on its geometry (the DVD boxes of js/street3d-shop.js,
 * options.perVertex) keeps its colour where aSat is 1: the box you point at or focus shows its
 * poster in colour, like in the 2D Noir room. Everything else treats aSat as 0.
 *
 *   const gray = createGray(THREE)
 *   gray.uniform.value = 0..1     how grey the shop is (js/street3d.js sets it from the room and from
 *                                 how far inside the camera is)
 *   gray.patch(material, { perVertex })   patches one material (only once)
 *   gray.patchObject(object, options)     patches the materials of an object and its children
 *
 * Works for MeshStandardMaterial, MeshBasicMaterial, MeshLambertMaterial and MeshPhongMaterial.
 */
export function createGray(THREE) {
  const uniform = { value: 0 };
  const MESH_MATERIALS = ["isMeshStandardMaterial", "isMeshBasicMaterial", "isMeshLambertMaterial", "isMeshPhongMaterial"];

  function patch(material, options) {
    if (!material || material.userData.grayPatched) return;
    if (!MESH_MATERIALS.some((flag) => material[flag])) return;
    const perVertex = Boolean(options && options.perVertex);
    material.userData.grayPatched = true;
    if (perVertex) material.defines = Object.assign({}, material.defines, { USE_SAT_ATTR: "" });
    const previous = material.onBeforeCompile;
    material.onBeforeCompile = function (shader, renderer) {
      if (previous) previous.call(this, shader, renderer);
      shader.uniforms.uGray = uniform;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\n#ifdef USE_SAT_ATTR\nattribute float aSat;\n#endif\nvarying float vSat;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\n#ifdef USE_SAT_ATTR\nvSat = aSat;\n#else\nvSat = 0.0;\n#endif");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform float uGray;\nvarying float vSat;")
        .replace(
          "#include <dithering_fragment>",
          "float grayLum = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));\n" +
            "gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(grayLum), uGray * (1.0 - vSat));\n#include <dithering_fragment>"
        );
    };
    const key = previous ? "gray+" : "gray";
    const previousKey = material.customProgramCacheKey;
    material.customProgramCacheKey = function () {
      return key + (previousKey ? previousKey.call(this) : "") + (perVertex ? "-sat" : "");
    };
    material.needsUpdate = true;
  }

  function patchObject(root, options) {
    if (!root) return;
    root.traverse((object) => {
      const list = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
      list.forEach((m) => patch(m, options));
    });
  }

  return { uniform, patch, patchObject };
}
