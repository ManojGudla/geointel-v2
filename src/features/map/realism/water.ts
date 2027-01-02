import {
  Color,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type Texture,
} from "three";
import { foamTexture, waterNormalTexture } from "./textures";

/**
 * The water: a physically based surface (three.js's own lighting, so the
 * sun's glitter, the sky's colour and the shadows of the towers on a lake
 * all come from the same light as the buildings), with four things added to
 * it by shader:
 *
 *  - where it is, from the water mask (waterMosaic.ts): nothing is drawn on
 *    land;
 *  - waves, two layers of small ripples moving different ways, calmer as
 *    they get far away, so the surface is not a mirror;
 *  - a planar reflection: the whole scene drawn again from under the water,
 *    as a mirror would show it (the method of three.js's Reflector, with an
 *    oblique near plane so nothing under the water shows in it), bent by
 *    the waves;
 *  - the colour under the surface, from the map itself, darkened and
 *    tinted as depth does, and foam where the water meets the shore.
 */

export const WATER_LEVEL = 0.15;

export interface WaterUniforms {
  uMask: { value: Texture | null };
  uMaskOrigin: { value: Vector2 };
  uMaskSize: { value: Vector2 };
  uNormal: { value: Texture };
  uFoam: { value: Texture };
  uTime: { value: number };
  uReflection: { value: Texture | null };
  uReflectionOn: { value: number };
  uTexMatrix: { value: Matrix4 };
  uBase: { value: Texture | null };
  uResolution: { value: Vector2 };
  uCamera: { value: Vector3 };
  uNight: { value: number };
}

export function makeWaterMaterial(): { material: MeshPhysicalMaterial; uniforms: WaterUniforms } {
  const uniforms: WaterUniforms = {
    uMask: { value: null },
    uMaskOrigin: { value: new Vector2() },
    uMaskSize: { value: new Vector2(1, 1) },
    uNormal: { value: waterNormalTexture() },
    uFoam: { value: foamTexture() },
    uTime: { value: 0 },
    uReflection: { value: null },
    uReflectionOn: { value: 0 },
    uTexMatrix: { value: new Matrix4() },
    uBase: { value: null },
    uResolution: { value: new Vector2(1, 1) },
    uCamera: { value: new Vector3() },
    uNight: { value: 0 },
  };
  const material = new MeshPhysicalMaterial({
    name: "water",
    color: new Color(0.02, 0.06, 0.08),
    roughness: 0.055,
    metalness: 0,
    ior: 1.333,
    specularIntensity: 1,
    envMapIntensity: 1,
    transparent: false,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vWaterWorld;
varying vec4 vReflCoord;
uniform mat4 uTexMatrix;`
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
vec4 waterWorld = modelMatrix * vec4( transformed, 1.0 );
vWaterWorld = waterWorld.xyz;
vReflCoord = uTexMatrix * waterWorld;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vWaterWorld;
varying vec4 vReflCoord;
uniform sampler2D uMask;
uniform vec2 uMaskOrigin;
uniform vec2 uMaskSize;
uniform sampler2D uNormal;
uniform sampler2D uFoam;
uniform float uTime;
uniform sampler2D uReflection;
uniform float uReflectionOn;
uniform sampler2D uBase;
uniform vec2 uResolution;
uniform vec3 uCamera;
uniform float uNight;
vec3 waterSrgbToLinear( vec3 c ) {
  return mix( c / 12.92, pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) ), step( 0.04045, c ) );
}`
      )
      .replace(
        "#include <clipping_planes_fragment>",
        `#include <clipping_planes_fragment>
vec2 maskUv = ( vWaterWorld.xz - uMaskOrigin ) / uMaskSize;
vec2 maskTexel = texture( uMask, maskUv ).rg;
if ( maskTexel.r < 0.5 || any( lessThan( maskUv, vec2( 0.0 ) ) ) || any( greaterThan( maskUv, vec2( 1.0 ) ) ) ) discard;
float viewDistance = length( uCamera - vWaterWorld );
// Waves: two layers of ripples at different scales moving different ways, flatter far away (they are
// smaller than a pixel there, and a noisy far lake looks like static).
vec2 p = vWaterWorld.xz;
vec3 n1 = texture( uNormal, p / 23.0 + vec2( uTime * 0.021, uTime * 0.013 ) ).xyz * 2.0 - 1.0;
vec3 n2 = texture( uNormal, p / 61.0 - vec2( uTime * 0.008, -uTime * 0.017 ) ).xyz * 2.0 - 1.0;
vec3 n3 = texture( uNormal, p / 9.0 + vec2( -uTime * 0.04, uTime * 0.031 ) ).xyz * 2.0 - 1.0;
float calm = clamp( viewDistance / 4000.0, 0.0, 1.0 );
vec2 slope = ( n1.xy * 0.55 + n2.xy * 0.75 + n3.xy * 0.3 ) * mix( 0.34, 0.08, calm );
vec3 waveNormal = normalize( vec3( slope.x, 1.0, slope.y ) );
float shore = 1.0 - maskTexel.g;`
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
// What is under the surface: the map's own colour there (the lake as the map draws it), darker and
// bluer, as depth makes it, and a shallow brightening near the shore.
vec2 screenUv = gl_FragCoord.xy / uResolution;
vec4 under = texture( uBase, screenUv + slope * 0.02 );
vec3 bed = waterSrgbToLinear( under.rgb );
vec3 deep = vec3( 0.012, 0.045, 0.062 );
vec3 shallow = vec3( 0.05, 0.13, 0.14 );
diffuseColor.rgb = mix( deep, shallow, shore * 0.8 ) + bed * mix( 0.05, 0.16, shore );`
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
normal = normalize( ( viewMatrix * vec4( waveNormal, 0.0 ) ).xyz );`
      )
      .replace(
        "#include <lights_fragment_end>",
        `// The planar reflection: the scene as the water mirrors it, moved by the waves.
if ( uReflectionOn > 0.5 ) {
  vec2 reflUv = vReflCoord.xy / vReflCoord.w + slope * mix( 0.06, 0.02, calm );
  vec3 mirrored = texture( uReflection, reflUv ).rgb;
  radiance = mix( radiance, mirrored, 0.9 );
}
#include <lights_fragment_end>`
      )
      .replace(
        "#include <opaque_fragment>",
        `// Foam along the shore, moving with the water.
float foamBand = smoothstep( 0.0, 0.45, shore ) * ( 1.0 - smoothstep( 0.55, 0.95, shore ) );
float foam = texture( uFoam, p / 7.0 + vec2( uTime * 0.02, 0.0 ) + slope * 0.5 ).a * foamBand;
vec3 foamLight = ( reflectedLight.directDiffuse + reflectedLight.indirectDiffuse ) / max( diffuseColor.rgb, vec3( 0.001 ) );
outgoingLight = mix( outgoingLight, vec3( 0.85 ) * foamLight, clamp( foam * 0.85, 0.0, 1.0 ) );
#include <opaque_fragment>`
      );
  };
  return { material, uniforms };
}

/** A flat square of water covering the mask, at water level; the shader cuts it to the water's shape. */
export function makeWaterMesh(material: MeshPhysicalMaterial): Mesh {
  const geometry = new PlaneGeometry(1, 1, 1, 1);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.name = "water";
  return mesh;
}

/**
 * The mirror: a camera under the water looking up, as Reflector.js sets
 * it up for a plane facing up at WATER_LEVEL, and the render target it
 * draws into.
 */
export class PlanarReflection {
  readonly camera = new PerspectiveCamera();
  target: WebGLRenderTarget;
  readonly textureMatrix = new Matrix4();
  private readonly normal = new Vector3(0, 1, 0);
  private readonly plane = new Plane();
  private readonly clip = new Vector4();
  private readonly q = new Vector4();

  constructor(width: number, height: number) {
    this.target = new WebGLRenderTarget(width, height, { type: HalfFloatType, magFilter: LinearFilter, minFilter: LinearFilter, depthBuffer: true });
    this.target.texture.name = "water-reflection";
  }

  setSize(width: number, height: number): void {
    if (this.target.width !== width || this.target.height !== height) this.target.setSize(width, height);
  }

  /** Aims the mirror camera for the main one. */
  update(camera: PerspectiveCamera): void {
    const level = WATER_LEVEL;
    const reflectorPos = new Vector3(camera.position.x, level, camera.position.z);
    const camPos = camera.position.clone();
    const view = reflectorPos.clone().sub(camPos);
    view.reflect(this.normal).negate().add(reflectorPos);
    const rotation = new Matrix4().extractRotation(camera.matrixWorld);
    const lookAt = new Vector3(0, 0, -1).applyMatrix4(rotation).add(camPos);
    const target = reflectorPos.clone().sub(lookAt);
    target.reflect(this.normal).negate().add(reflectorPos);
    const rc = this.camera;
    rc.position.copy(view);
    rc.up.set(0, 1, 0).applyMatrix4(rotation).reflect(this.normal);
    rc.lookAt(target);
    rc.far = camera.far;
    rc.near = camera.near;
    rc.updateMatrixWorld();
    rc.projectionMatrix.copy(camera.projectionMatrix);
    // Mirrored left to right, so the padding's offset is too.
    rc.projectionMatrix.elements[8] *= -1;
    this.textureMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.textureMatrix.multiply(rc.projectionMatrix).multiply(rc.matrixWorldInverse);
    // The oblique near plane: nothing under the water is drawn into the mirror.
    this.plane.setFromNormalAndCoplanarPoint(this.normal, reflectorPos).applyMatrix4(rc.matrixWorldInverse);
    const clip = this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const pm = rc.projectionMatrix.elements;
    const q = this.q.set((Math.sign(clip.x) + pm[8]!) / pm[0]!, (Math.sign(clip.y) + pm[9]!) / pm[5]!, -1, (1 + pm[10]!) / pm[14]!);
    clip.multiplyScalar(2 / clip.dot(q));
    pm[2] = clip.x;
    pm[6] = clip.y;
    pm[10] = clip.z + 1;
    pm[14] = clip.w;
    rc.projectionMatrixInverse.copy(rc.projectionMatrix).invert();
  }

  dispose(): void {
    this.target.dispose();
  }
}
