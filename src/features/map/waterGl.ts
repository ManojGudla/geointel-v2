import type { WaveField } from "./waveField";

/**
 * Water that bends the map under it (18 December 2026: "wave need more
 * realistic ... more interactive").
 *
 * The waves (waveField.ts) used to be drawn as light and shade laid on top
 * of the map. Real water does something else: you see the bottom through it,
 * bent by every slope of the surface, with the sky's sheen and the sun's
 * glints on top. So this draws, over the water only, the map itself as it
 * would look through the moving surface: streets, labels and satellite
 * photos wobble under the ripples. Then a little sky reflected on the
 * steeper faces (more of it at a slant, as with all water), the sun's
 * highlight where a face catches it, and a touch of shade on faces turned
 * away.
 *
 * Where the water is still nothing is drawn at all, so the map shows through
 * untouched and the overlay can never leave a seam.
 *
 * WebGL 1, so it runs on every browser that can draw the map. When it is not
 * available, WaterRipples.tsx falls back to the 2D light and shade.
 */

const VERTEX = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  // The texture's first row is the top of the screen.
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAGMENT = `
precision mediump float;
varying vec2 v_uv;
uniform sampler2D u_under;
uniform sampler2D u_surface;
uniform vec2 u_px;
uniform float u_refract;
void main() {
  vec4 s = texture2D(u_surface, v_uv);
  if (s.a < 0.02) { gl_FragColor = vec4(0.0); return; }
  vec2 slope = (s.rg - 0.5) * 2.0;
  float moving = smoothstep(0.006, 0.05, length(slope));
  float alpha = moving * s.b * s.a;
  if (alpha < 0.003) { gl_FragColor = vec4(0.0); return; }
  // The bottom, seen through the tilted surface.
  vec3 under = texture2D(u_under, v_uv + slope * u_refract * u_px).rgb;
  // The surface: sun high in the upper left, the eye straight above.
  vec3 n = normalize(vec3(-slope * 0.85, 1.0));
  vec3 sun = normalize(vec3(-0.5, -0.55, 0.68));
  // Brighter on faces turned to the sun, a shade deeper on the others; flat water exactly as the map.
  float lit = 1.0 + 0.45 * (dot(n, sun) - sun.z);
  float spec = pow(max(dot(n, normalize(sun + vec3(0.0, 0.0, 1.0))), 0.0), 70.0);
  float slant = 1.0 - n.z;
  vec3 color = under * lit;
  color = mix(color, vec3(0.92, 0.96, 1.0), clamp(slant * 2.2, 0.0, 0.3));
  color += vec3(1.0, 0.99, 0.96) * spec * 0.45;
  gl_FragColor = vec4(clamp(color, 0.0, 1.0) * alpha, alpha);
}`;

/** Screen pixels the map under the water shifts at the steepest slope. */
export const REFRACT_PX = 9;

export interface WaterGl {
  /** Takes a new picture of what lies under the water: the map's canvas, read in the frame that drew it. */
  setUnder(source: TexImageSource): void;
  /** Whether a picture of the map has been taken since the last clear. */
  hasUnder(): boolean;
  /** Fits the drawing to the canvas's size (CSS pixels) and the wave field's cells. */
  resize(cssWidth: number, cssHeight: number, cellsW: number, cellsH: number): void;
  /**
   * Draws the waves now in `field`. Inside `keepClear` (screen pixels) the
   * water is not drawn, so a pin standing on the water is never bent with it.
   */
  draw(field: WaveField, keepClear?: ReadonlyArray<{ x: number; y: number; r: number }>, cellPx?: number): void;
  /** Calm water: nothing drawn, the surface forgotten. */
  clear(): void;
  dispose(): void;
}

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function texture(gl: WebGLRenderingContext): WebGLTexture | null {
  const t = gl.createTexture();
  if (!t) return null;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

/** A WebGL water renderer on `canvas`, or null when the browser cannot make one (the 2D water is used instead). */
export function createWaterGl(canvas: HTMLCanvasElement, pixelRatio = Math.min(2, window.devicePixelRatio || 1)): WaterGl | null {
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false }) as WebGLRenderingContext | null;
  } catch {
    gl = null;
  }
  // A stand-in that is not a real WebGL context (tests stub getContext) counts as none.
  if (!gl || typeof gl.createShader !== "function" || typeof gl.createProgram !== "function") return null;

  const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram();
  if (!vs || !fs || !program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(program, "a_pos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const underTex = texture(gl);
  const surfaceTex = texture(gl);
  if (!underTex || !surfaceTex) return null;
  gl.uniform1i(gl.getUniformLocation(program, "u_under"), 0);
  gl.uniform1i(gl.getUniformLocation(program, "u_surface"), 1);
  const uPx = gl.getUniformLocation(program, "u_px");
  const uRefract = gl.getUniformLocation(program, "u_refract");
  gl.uniform1f(uRefract, REFRACT_PX);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  let cellsW = 1;
  let cellsH = 1;
  let surface = new Uint8Array(4);
  let packed = new Uint8Array(4);
  let underReady = false;
  let lost = false;
  canvas.addEventListener("webglcontextlost", () => {
    lost = true;
  });

  const blankSurface = () => {
    if (!gl) return;
    surface.fill(0);
    for (let i = 0; i < surface.length; i += 4) {
      surface[i] = 128;
      surface[i + 1] = 128;
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, surfaceTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cellsW, cellsH, 0, gl.RGBA, gl.UNSIGNED_BYTE, surface);
  };

  const clearCanvas = () => {
    if (!gl || lost) return;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  };

  return {
    setUnder(source) {
      if (!gl || lost) return;
      try {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, underTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        underReady = true;
      } catch {
        // A map picture that cannot be read (it never should: map tiles are loaded with CORS): no refraction.
        underReady = false;
      }
    },
    hasUnder: () => underReady,
    resize(cssWidth, cssHeight, w, h) {
      if (!gl || lost) return;
      canvas.width = Math.max(1, Math.round(cssWidth * pixelRatio));
      canvas.height = Math.max(1, Math.round(cssHeight * pixelRatio));
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uPx, 1 / Math.max(1, cssWidth), 1 / Math.max(1, cssHeight));
      cellsW = Math.max(1, w);
      cellsH = Math.max(1, h);
      surface = new Uint8Array(cellsW * cellsH * 4);
      packed = new Uint8Array(cellsW * cellsH * 4);
      blankSurface();
      underReady = false;
      clearCanvas();
    },
    draw(field, keepClear = [], cellPx = 3) {
      if (!gl || lost || !field.active || !underReady) return;
      field.encodeSurface(surface);
      for (const zone of keepClear) {
        const r = zone.r / cellPx;
        const cx = zone.x / cellPx;
        const cy = zone.y / cellPx;
        for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(cellsH - 1, Math.ceil(cy + r)); y++) {
          for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(cellsW - 1, Math.ceil(cx + r)); x++) {
            if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) surface[(y * cellsW + x) * 4 + 3] = 0;
          }
        }
      }
      // Only the rectangle the waves have reached goes to the GPU, a row at a time into one block.
      const rx = Math.max(0, field.minX - 1);
      const ry = Math.max(0, field.minY - 1);
      const rw = Math.min(cellsW, field.maxX + 2) - rx;
      const rh = Math.min(cellsH, field.maxY + 2) - ry;
      if (rw <= 0 || rh <= 0) return;
      for (let row = 0; row < rh; row++) {
        const from = ((ry + row) * cellsW + rx) * 4;
        packed.set(surface.subarray(from, from + rw * 4), row * rw * 4);
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, surfaceTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, rx, ry, rw, rh, gl.RGBA, gl.UNSIGNED_BYTE, packed.subarray(0, rw * rh * 4));
      clearCanvas();
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    clear() {
      if (!gl || lost) return;
      blankSurface();
      underReady = false;
      clearCanvas();
    },
    dispose() {
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
      gl = null;
    },
  };
}
