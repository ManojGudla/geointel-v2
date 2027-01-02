import {
  ACESFilmicToneMapping,
  DoubleSide,
  CubeCamera,
  HalfFloatType,
  WebGLCubeRenderTarget,
  BufferAttribute,
  Color,
  DataTexture,
  DirectionalLight,
  EquirectangularReflectionMapping,
  FloatType,
  Group,
  InstancedMesh,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  NoColorSpace,
  Object3D,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
  BufferGeometry,
  type PerspectiveCamera,
} from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { WebGLPathTracer } from "three-gpu-pathtracer";
import { rayToHeight } from "./frame";
import { SKY_SCALE } from "./sky";
import type { RealismEngine } from "./RealismLayer";
import { WATER_LEVEL } from "./water";

/**
 * The path-traced photo (2 January 2027: "path tracing").
 *
 * A path tracer follows rays of light from the camera as they bounce off
 * the city, the water and the ground towards the sun and the sky, averaging
 * many random paths a pixel: true soft shadows, light bounced off one wall
 * onto another, real reflections in glass and water. It is how film
 * studios render, and far too slow for a moving map, so it makes a still
 * picture: a copy of the view as it is, in its own canvas, getting cleaner
 * with every pass (three-gpu-pathtracer, by Garrett Johnson, MIT licence).
 *
 * The copy holds the same buildings, ships and planes, the map itself as
 * the ground, the water where the map shows water, and the same sky (an
 * HDR image of it, made for the tracer) and sun.
 */

export interface PhotoJob {
  /** Passes done so far. */
  samples(): number;
  stop(): void;
  /** Resolves when the target is reached or it is stopped. */
  done: Promise<void>;
}

/**
 * The sky as an HDR equirectangular image for the tracer: the same Sky.js
 * mesh as the live view, drawn into a cube around the camera (three.js's
 * CubeCamera), then unwrapped into a 2:1 picture and read back.
 */
export function skyImage(renderer: WebGLRenderer, sky: Sky, width = 512): DataTexture {
  const height = width / 2;
  const scene = new Scene();
  sky.scale.setScalar(1000);
  scene.add(sky);
  const cube = new WebGLCubeRenderTarget(256, { type: HalfFloatType });
  const cubeCamera = new CubeCamera(1, 5000, cube);
  cubeCamera.update(renderer, scene);
  scene.remove(sky);
  const material = new ShaderMaterial({
    uniforms: { tCube: { value: cube.texture } },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }",
    fragmentShader: `uniform samplerCube tCube;
varying vec2 vUv;
void main() {
  float phi = ( vUv.x - 0.5 ) * 6.283185307;
  float theta = ( vUv.y - 0.5 ) * 3.141592654;
  vec3 dir = vec3( cos( theta ) * cos( phi ), sin( theta ), cos( theta ) * sin( phi ) );
  dir.y = max( dir.y, 0.002 );
  gl_FragColor = vec4( textureCube( tCube, normalize( dir ) ).rgb, 1.0 );
}`,
    depthTest: false,
    depthWrite: false,
  });
  const target = new WebGLRenderTarget(width, height, { type: FloatType, magFilter: LinearFilter, minFilter: LinearFilter });
  const quad = new FullScreenQuad(material);
  renderer.setRenderTarget(target);
  quad.render(renderer);
  const data = new Float32Array(width * height * 4);
  renderer.readRenderTargetPixels(target, 0, 0, width, height, data);
  renderer.setRenderTarget(null);
  quad.dispose();
  material.dispose();
  target.dispose();
  cube.dispose();
  // The same brightness as the live view's sky (sky.ts, SKY_SCALE).
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i]! * SKY_SCALE;
    data[i + 1] = data[i + 1]! * SKY_SCALE;
    data[i + 2] = data[i + 2]! * SKY_SCALE;
  }
  const texture = new DataTexture(data, width, height, RGBAFormat, FloatType);
  texture.mapping = EquirectangularReflectionMapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.colorSpace = NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

const srgbToLinear = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};

/**
 * The ground and the water for the tracer, as a grid laid over the screen
 * and dropped onto the ground: each corner takes the map's colour at its
 * pixel, so from the camera the ground is the map, about a cell every four
 * pixels, with no texture to go wrong. Cells on water (the same mask as the
 * live view) go into a second mesh at water level, with water's material.
 */
function groundAndWater(
  camera: PerspectiveCamera,
  image: { data: Uint8Array; width: number; height: number },
  css: { width: number; height: number },
  snap: ReturnType<RealismEngine["snapshot"]>
): Mesh[] {
  const across = 320;
  const down = Math.max(2, Math.round((across * css.height) / css.width));
  const n = (across + 1) * (down + 1);
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const ok = new Uint8Array(n);
  const wet = new Uint8Array(n);
  const rect = snap.mosaic.mercatorRect();
  const mask = snap.mosaic.texture?.image.data as Uint8Array | undefined;
  const mw = (snap.mosaic.texture?.image.width as number | undefined) ?? 0;
  const mh = (snap.mosaic.texture?.image.height as number | undefined) ?? 0;
  const anchor = snap.anchor;
  const avg: [number, number, number] = [0, 0, 0];
  let count = 0;
  for (let j = 0; j <= down; j++) {
    for (let i = 0; i <= across; i++) {
      const k = j * (across + 1) + i;
      const x = (i / across) * css.width;
      const y = (j / down) * css.height;
      const p = rayToHeight(camera, x, y, css.width, css.height, 0);
      if (!p || p.distanceTo(camera.position) > camera.position.y * 80) continue;
      ok[k] = 1;
      pos.set([p.x, 0, p.z], k * 3);
      // The map's pixel there: WebGL's rows run from the bottom.
      const px = Math.min(image.width - 1, Math.round((x / css.width) * (image.width - 1)));
      const py = Math.min(image.height - 1, Math.round((1 - y / css.height) * (image.height - 1)));
      const o = (py * image.width + px) * 4;
      const a = image.data[o + 3]! / 255 || 1;
      const r = srgbToLinear(image.data[o]! / a) * snap.groundScale;
      const g = srgbToLinear(image.data[o + 1]! / a) * snap.groundScale;
      const b = srgbToLinear(image.data[o + 2]! / a) * snap.groundScale;
      col.set([r, g, b], k * 3);
      avg[0] += r;
      avg[1] += g;
      avg[2] += b;
      count++;
      if (rect && mask && anchor && mw > 0) {
        const mx = anchor.mx + p.x * anchor.scale;
        const my = anchor.my + p.z * anchor.scale;
        const u = (mx - rect.x0) / (rect.x1 - rect.x0);
        const v = (my - rect.y0) / (rect.y1 - rect.y0);
        if (u >= 0 && u < 1 && v >= 0 && v < 1) wet[k] = mask[(Math.floor(v * mh) * mw + Math.floor(u * mw)) * 2]! > 127 ? 1 : 0;
      }
    }
  }
  const land: number[] = [];
  const water: number[] = [];
  for (let j = 0; j < down; j++) {
    for (let i = 0; i < across; i++) {
      const a = j * (across + 1) + i;
      const b = a + 1;
      const c = a + across + 1;
      const d = c + 1;
      if (!(ok[a] && ok[b] && ok[c] && ok[d])) continue;
      const list = wet[a]! + wet[b]! + wet[c]! + wet[d]! >= 3 ? water : land;
      list.push(a, c, b, b, c, d);
    }
  }
  const make = (index: number[], y: number) => {
    const g = new BufferGeometry();
    const p = pos.slice();
    if (y !== 0) for (let k = 1; k < p.length; k += 3) p[k] = y;
    g.setAttribute("position", new BufferAttribute(p, 3));
    g.setAttribute("color", new BufferAttribute(col, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  };
  const meshes: Mesh[] = [];
  // Both sides: the grid's winding depends on how the screen maps onto the ground.
  meshes.push(new Mesh(make(land, 0), new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, side: DoubleSide })));
  if (water.length) {
    meshes.push(new Mesh(make(water, WATER_LEVEL), new MeshPhysicalMaterial({ color: new Color(0.02, 0.07, 0.09), roughness: 0.035, metalness: 0, ior: 1.333, side: DoubleSide })));
  }
  // Beyond the screen: a plain ground the map's average colour, for the light that bounces back.
  const under = new Mesh(
    new PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new MeshStandardMaterial({ color: new Color(avg[0]! / Math.max(1, count), avg[1]! / Math.max(1, count), avg[2]! / Math.max(1, count)), roughness: 1 })
  );
  under.scale.setScalar(camera.position.y * 200);
  under.position.set(camera.position.x, -0.05, camera.position.z);
  meshes.push(under);
  return meshes;
}

/**
 * The tracer keeps vertex colours as four numbers (red, green, blue,
 * alpha) and fills in white for a mesh that has none; three-number colours
 * merged with those come out scrambled. So every mesh's colours become
 * four numbers, on a copy (the live view's geometry is left alone).
 */
function withRgbaColours(object: Object3D): void {
  object.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const colour = mesh.geometry.getAttribute("color") as BufferAttribute | undefined;
    if (!colour || colour.itemSize !== 3) return;
    const geometry = mesh.geometry.clone();
    const rgba = new Float32Array(colour.count * 4);
    for (let i = 0; i < colour.count; i++) rgba.set([colour.getX(i), colour.getY(i), colour.getZ(i), 1], i * 4);
    geometry.setAttribute("color", new BufferAttribute(rgba, 4));
    mesh.geometry = geometry;
  });
}

/** Each facade's average colour (from its texture), for plain walls in the tracer. */
function averageColour(texture: DataTexture | null): Color {
  if (!texture) return new Color(1, 1, 1);
  const d = texture.image.data as Uint8Array;
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < d.length; i += 4 * 7) {
    r += srgbToLinear(d[i]!);
    g += srgbToLinear(d[i + 1]!);
    b += srgbToLinear(d[i + 2]!);
    n++;
  }
  return new Color(r / n, g / n, b / n);
}

/** The container stacks are instanced; the tracer wants plain geometry, so they are merged. */
function flattenInstances(object: Object3D): Object3D {
  const copy = object.clone(true);
  const swaps: Array<[InstancedMesh, Mesh]> = [];
  copy.traverse((o) => {
    const inst = o as InstancedMesh;
    if (!inst.isInstancedMesh) return;
    const parts: BufferGeometry[] = [];
    const m = new Matrix4();
    const c = new Color();
    for (let i = 0; i < inst.count; i++) {
      inst.getMatrixAt(i, m);
      const g = inst.geometry.clone().applyMatrix4(m);
      inst.getColorAt(i, c);
      const colors = new Float32Array((g.getAttribute("position") as BufferAttribute).count * 3);
      for (let k = 0; k < colors.length; k += 3) colors.set([c.r, c.g, c.b], k);
      g.setAttribute("color", new BufferAttribute(colors, 3));
      parts.push(g);
    }
    const merged = parts.length ? mergeGeometries(parts) : null;
    if (!merged) return;
    const mesh = new Mesh(merged, new MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.2 }));
    mesh.position.copy(inst.position);
    mesh.quaternion.copy(inst.quaternion);
    mesh.scale.copy(inst.scale);
    swaps.push([inst, mesh]);
  });
  for (const [inst, mesh] of swaps) {
    inst.parent?.add(mesh);
    inst.parent?.remove(inst);
  }
  copy.updateMatrixWorld(true);
  return copy;
}

export async function startPhoto(
  engine: RealismEngine,
  canvas: HTMLCanvasElement,
  view: { width: number; height: number },
  targetSamples: number,
  onProgress: (samples: number) => void
): Promise<PhotoJob> {
  const snap = engine.snapshot();
  const image = await engine.captureBase();
  const renderer = new WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  // At most 1280 pixels on the long side: every pixel is many traced paths.
  const fit = Math.min(1, 1280 / Math.max(view.width, view.height));
  renderer.setSize(Math.round(view.width * fit), Math.round(view.height * fit), false);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = snap.grade === "natural" || snap.grade === "vivid" ? NeutralToneMapping : ACESFilmicToneMapping;
  // The live view's exposure, so a dusk photo is as bright as the dusk on the map.
  renderer.toneMappingExposure = snap.exposure;

  const scene = new Scene();
  const camera = snap.camera;
  camera.updateMatrixWorld(true);
  for (const mesh of groundAndWater(camera, image, view, snap)) scene.add(mesh);
  if (snap.buildings) {
    // Plain walls for the tracer, each facade its average colour, with its roughness and shine as numbers;
    // at night a glow for the lit windows. (Textures in the tracer were not reliable on every graphics chip.)
    const live = snap.buildings.material as MeshStandardMaterial[];
    const mats = live.map((m, i) => {
      const glow = snap.night > 0.05 && m.emissiveMap ? averageColour(m.emissiveMap as DataTexture).multiplyScalar(m.emissiveIntensity) : new Color(0, 0, 0);
      return new MeshStandardMaterial({
        color: averageColour(m.map as DataTexture),
        vertexColors: true,
        roughness: i === 0 ? 0.22 : i === live.length - 1 ? 0.9 : 0.72,
        metalness: i === 0 ? 0.45 : 0.02,
        emissive: glow,
        emissiveIntensity: 1,
      });
    });
    scene.add(new Mesh(snap.buildings.geometry, mats));
  }
  const life = new Group();
  for (const o of snap.life) life.add(flattenInstances(o));
  scene.add(life);
  // The sun as a light (sharp shadows, sampled directly), and the sky without its disc for everything else.
  if (snap.sunIntensity > 0.001) {
    const sun = new DirectionalLight(snap.sunColor, snap.sunIntensity);
    sun.position.copy(snap.sunDir).multiplyScalar(1000).add(camera.position);
    sun.target.position.copy(camera.position);
    scene.add(sun, sun.target);
  }
  const sky = new Sky();
  for (const [k, v] of Object.entries(snap.sky.sky.material.uniforms)) {
    const u = sky.material.uniforms[k];
    if (!u) continue;
    u.value = v.value instanceof Vector3 ? v.value.clone() : v.value;
  }
  withRgbaColours(scene);
  sky.material.uniforms.showSunDisc!.value = 0;
  scene.environment = skyImage(renderer, sky);
  scene.background = scene.environment;
  sky.geometry.dispose();
  sky.material.dispose();

  const tracer = new WebGLPathTracer(renderer);
  // Every texture is copied into one stack of this size: enough for the map as the ground.
  tracer.textureSize.set(1024, 1024);
  tracer.bounces = 4;
  tracer.filterGlossyFactor = 0.5;
  tracer.tiles.set(2, 2);
  tracer.minSamples = 1;
  tracer.renderDelay = 0;
  tracer.fadeDuration = 0;
  tracer.setScene(scene, camera);

  let stopped = false;
  let frame = 0;
  let finish: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const loop = () => {
    if (stopped) return;
    tracer.renderSample();
    onProgress(Math.floor(tracer.samples));
    if (tracer.samples >= targetSamples) {
      stopped = true;
      finish();
      return;
    }
    frame = requestAnimationFrame(loop);
  };
  frame = requestAnimationFrame(loop);
  return {
    samples: () => Math.floor(tracer.samples),
    stop: () => {
      stopped = true;
      cancelAnimationFrame(frame);
      tracer.dispose();
      renderer.dispose();
      finish();
    },
    done,
  };
}
