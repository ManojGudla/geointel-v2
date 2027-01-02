import { CircleGeometry, Color, Mesh, MeshStandardMaterial, Vector2, Vector3, type Texture } from "three";

/**
 * The ground: the map itself, lit by the same sun and sky as the buildings.
 *
 * MapLibre has already drawn the map (and everything under the buildings)
 * when the realistic view draws; that picture is copied (RealismLayer.ts)
 * and laid on a ground plane at the pixel it came from, so the ground IS the
 * map, pixel for pixel. What the ground adds is light: the shadows of the
 * buildings, ships and planes fall on it, it dims and warms towards sunset
 * and darkens at night, and the sky's light and the haze of distance reach
 * it as they reach everything else.
 *
 * Lit that way, a noon sun would make the map brighter than the map, so its
 * colours are scaled by NOON_LIGHT: under a high sun on a clear day the map
 * comes out close to the colours it was drawn in.
 */

/**
 * The ground lit by a reference day (the sun 55 degrees up, a fair sky)
 * comes out at this share of the map's own colours: a little under them,
 * so the tone curve, which only starts to compress near white, leaves the
 * map's pale land and white roads apart.
 */
export const MAP_KEY = 1;
/** Only until the layer has measured the real reference light (RealismLayer). */
export const NOON_LIGHT = 1.1;

export interface GroundUniforms {
  uBase: { value: Texture | null };
  uResolution: { value: Vector2 };
  uHaze: { value: Color };
  /** A floor under the light, so the map stays readable at night. */
  uMoonlight: { value: number };
  /** Distances (from the camera) over which the far map fades into the horizon, as haze does. */
  uFade: { value: Vector2 };
  /** The reference day's light on a white surface, per colour, which the map's colours are divided by. */
  uNoonLight: { value: Vector3 };
}

export function makeGround(): { mesh: Mesh; uniforms: GroundUniforms; material: MeshStandardMaterial } {
  const uniforms: GroundUniforms = {
    uBase: { value: null },
    uResolution: { value: new Vector2(1, 1) },
    uHaze: { value: new Color(0.6, 0.66, 0.74) },
    uMoonlight: { value: 0.12 },
    uFade: { value: new Vector2(4000, 9000) },
    uNoonLight: { value: new Vector3(NOON_LIGHT, NOON_LIGHT, NOON_LIGHT) },
  };
  // The sky's light a little under its full share: the map's pale land would turn blue under all of it.
  const material = new MeshStandardMaterial({ name: "ground", color: 0xffffff, roughness: 1, metalness: 0, envMapIntensity: 0.75 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vGroundWorld;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvGroundWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform sampler2D uBase;
uniform vec2 uResolution;
uniform vec3 uHaze;
uniform float uMoonlight;
uniform vec2 uFade;
uniform vec3 uNoonLight;
varying vec3 vGroundWorld;
float groundMapAlpha;
vec3 groundSrgbToLinear( vec3 c ) {
  return mix( c / 12.92, pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) ), step( 0.04045, c ) );
}`
      )
      .replace(
        "#include <map_fragment>",
        `vec4 baseTexel = texture( uBase, gl_FragCoord.xy / uResolution );
groundMapAlpha = baseTexel.a;
// Where the map drew nothing (beyond its far edge, near the horizon) the ground is the haze.
vec3 baseLinear = baseTexel.a > 0.02 ? groundSrgbToLinear( baseTexel.rgb / baseTexel.a ) : uHaze;
diffuseColor.rgb = baseLinear * ${MAP_KEY.toFixed(3)} / uNoonLight;`
      )
      .replace(
        "#include <opaque_fragment>",
        `// Never darker than moonlight: at night the map stays readable.
outgoingLight = max( outgoingLight, diffuseColor.rgb * uNoonLight * uMoonlight * vec3( 0.75, 0.85, 1.15 ) );
// Past the map's far edge: the sky's own colour at the horizon in that direction, so the ground meets the sky.
#ifdef USE_ENVMAP
  vec3 toGround = normalize( vGroundWorld - cameraPosition );
  vec3 horizonDir = normalize( vec3( toGround.x, 0.04, toGround.z ) );
  float farFade = 1.0 - smoothstep( uFade.x, uFade.y, length( vGroundWorld - cameraPosition ) );
  outgoingLight = mix( textureLod( envMap, horizonDir, 4.0 ).rgb, outgoingLight, smoothstep( 0.02, 0.9, groundMapAlpha ) * farFade );
#endif
// Marks the ground for the grade (post.ts): the map keeps its own colours rather than going through the tone curve.
diffuseColor.a = 0.5;
#include <opaque_fragment>`
      );
  };
  const mesh = new Mesh(new CircleGeometry(1, 96), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.name = "ground";
  return { mesh, uniforms, material };
}
