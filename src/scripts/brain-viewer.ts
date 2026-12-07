// WebGL view of the 3-D brain on Home. Loaded only when the section comes into view
// (see BrainViewer.astro); the maths lives in brain-model.ts. It draws on demand, not
// in a loop: a frame is requested when something changes and stops when nothing moves.

import {
  between,
  clampPitch,
  framing,
  masks,
  modelView,
  network,
  pick,
  projection,
  rgb,
  rotation,
  type Camera,
  type Half,
  type Hemi,
  type Mesh,
  type ViewSettings,
} from './brain-model';

export { parseMesh } from './brain-model';

export interface Palette {
  cortex: string;
  medialWall: string;
  lit: string;
  changedOther: string;
  fade: number;
}

export interface ViewerOptions {
  mesh: Mesh;
  view: ViewSettings;
  palette: Palette;
  /** Background colour faded regions blend toward. */
  paper: string;
  lit: number;
  /** Called when a tap lands on a network (1-based index). */
  onPick: (net: number) => void;
  /** Called when the GL context is lost or restored. */
  onContext: (ok: boolean) => void;
  /** A canvas whose WebGL context the page has already checked (same attributes). */
  canvas?: HTMLCanvasElement;
}

/** Context attributes; the page checks for a context with these before fetching the mesh. */
export const CONTEXT: WebGLContextAttributes = {
  alpha: true,
  antialias: true,
  premultipliedAlpha: true,
  powerPreference: 'low-power',
};

export interface Viewer {
  canvas: HTMLCanvasElement;
  setLit(net: number): void;
  setLayer(on: boolean): void;
  setHalf(half: Half): void;
  /** Turn by these many degrees (keyboard). */
  turnBy(yaw: number, pitch: number): void;
  /** Go back to the framing for the current halves. */
  reset(): void;
  /** Resolves after the first frame is drawn. */
  ready: Promise<void>;
  destroy(): void;
}

const VERTEX = `
attribute vec3 aPosition;
attribute vec3 aNormal;
attribute float aShade;
attribute vec3 aMaskA;
attribute vec3 aMaskB;
uniform mat4 uModelView;
uniform mat4 uProjection;
uniform mat3 uRotation;
varying vec3 vNormal;
varying float vShade;
varying vec3 vMaskA;
varying vec3 vMaskB;
void main() {
  vNormal = uRotation * aNormal;
  vShade = aShade;
  vMaskA = aMaskA;
  vMaskB = aMaskB;
  gl_Position = uProjection * uModelView * vec4(aPosition, 1.0);
}`;

const fragment = (derivatives: boolean) => `
${derivatives ? '#extension GL_OES_standard_derivatives : enable' : ''}
precision mediump float;
uniform vec3 uLight;
uniform vec3 uHalf;
uniform float uAmbient;
uniform float uDiffuse;
uniform float uSpecular;
uniform float uShininess;
uniform float uSulcDepth;
uniform float uFade;
uniform float uFadeLighting;
uniform vec3 uCortex;
uniform vec3 uWall;
uniform vec3 uLit;
uniform vec3 uChangedOther;
uniform vec3 uPaper;
uniform float uLayerA;
uniform float uLayerB;
uniform float uMix;
varying vec3 vNormal;
varying float vShade;
varying vec3 vMaskA;
varying vec3 vMaskB;

// Cut an interpolated 0/1 mask at one half, softened over about a pixel.
float cut(float v) {
  float w = ${derivatives ? 'max(fwidth(v) * 0.75, 0.0001)' : '0.06'};
  return smoothstep(0.5 - w, 0.5 + w, v);
}

// Colour (rgb) and fade (a) for one state, as compose() in make_brain.py.
vec4 compose(vec3 m, float layer) {
  float lit = cut(m.x);
  float wall = cut(m.y);
  float ch = cut(m.z);
  vec3 c = mix(uCortex, uWall, wall);
  c = mix(c, uLit, lit * (1.0 - wall));
  c = mix(c, uChangedOther, layer * ch * (1.0 - lit) * (1.0 - wall));
  float fade = layer * (1.0 - ch);
  c = mix(c, uPaper, uFade * fade);
  return vec4(c, fade);
}

void main() {
  vec3 n = normalize(vNormal);
  vec4 col = mix(compose(vMaskA, uLayerA), compose(vMaskB, uLayerB), uMix);
  float diff = max(dot(n, uLight), 0.0);
  float spec = uSpecular * pow(max(dot(n, uHalf), 0.0), uShininess);
  float shade = (uAmbient + uDiffuse * diff) * (1.0 - uSulcDepth * (1.0 - vShade));
  float contrast = 1.0 - uFadeLighting * col.a;
  shade = 1.0 + (shade - 1.0) * contrast;
  gl_FragColor = vec4(clamp(col.rgb * shade + spec * contrast, 0.0, 1.0), 1.0);
}`;

interface HemiBuffers {
  position: WebGLBuffer;
  normal: WebGLBuffer;
  shade: WebGLBuffer;
  maskA: WebGLBuffer;
  maskB: WebGLBuffer;
  index: WebGLBuffer;
  count: number;
  maskData: { a: Uint8Array<ArrayBuffer>; b: Uint8Array<ArrayBuffer> };
}

const MIX_MS = 220;
const TURN_MS = 600;
const DRAG_DEG_PER_PX = 0.45;
const TAP_SLOP = { mouse: 4, touch: 10 };
const MAX_GLIDE = 3; // degrees per frame

export function createViewer(opts: ViewerOptions): Viewer {
  const { mesh, view, palette } = opts;
  const canvas = opts.canvas ?? document.createElement('canvas');
  canvas.classList.add('brain__canvas');
  canvas.setAttribute('aria-hidden', 'true');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const context = canvas.getContext('webgl', CONTEXT);
  if (!context) throw new Error('WebGL unavailable');
  const gl: WebGLRenderingContext = context;

  // ---- state
  let lit = opts.lit;
  let layer = false;
  let half: Half = 'both';
  let prevLayer = false;
  let mixStart = -Infinity;
  let aspect = view.aspect;
  let cam: Camera = framing(mesh, 'both', view, aspect);
  let turn: { from: Camera; to: Camera; start: number } | null = null;
  let spin = { yaw: 0, pitch: 0 };
  let frame = 0;
  let destroyed = false;
  let lost = false;
  let resolveReady: () => void;
  const ready = new Promise<void>((res) => (resolveReady = res));

  // ---- GL resources
  let program: WebGLProgram;
  let loc: Record<string, number> = {};
  let uni: Record<string, WebGLUniformLocation | null> = {};
  let buffers: Record<'L' | 'R', HemiBuffers>;

  const compile = (type: number, source: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost())
      throw new Error(gl.getShaderInfoLog(s) ?? 'shader error');
    return s;
  };

  const upload = (data: BufferSource, target: number = gl.ARRAY_BUFFER, usage: number = gl.STATIC_DRAW) => {
    const b = gl.createBuffer()!;
    gl.bindBuffer(target, b);
    gl.bufferData(target, data, usage);
    return b;
  };

  const init = () => {
    const derivatives = !!gl.getExtension('OES_standard_derivatives');
    program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment(derivatives)));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost())
      throw new Error(gl.getProgramInfoLog(program) ?? 'link error');
    gl.useProgram(program);
    loc = Object.fromEntries(
      ['aPosition', 'aNormal', 'aShade', 'aMaskA', 'aMaskB'].map((n) => [n, gl.getAttribLocation(program, n)]),
    );
    uni = Object.fromEntries(
      [
        'uModelView', 'uProjection', 'uRotation', 'uLight', 'uHalf', 'uAmbient', 'uDiffuse', 'uSpecular',
        'uShininess', 'uSulcDepth', 'uFade', 'uFadeLighting', 'uCortex', 'uWall', 'uLit', 'uChangedOther',
        'uPaper', 'uLayerA', 'uLayerB', 'uMix',
      ].map((n) => [n, gl.getUniformLocation(program, n)]),
    );
    const make = (h: Hemi): HemiBuffers => {
      const a = masks(h.info, lit);
      const b = a.slice();
      return {
        position: upload(h.positions),
        normal: upload(h.normals),
        shade: upload(h.shade),
        maskA: upload(a, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW),
        maskB: upload(b, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW),
        index: upload(h.faces, gl.ELEMENT_ARRAY_BUFFER),
        count: h.faces.length,
        maskData: { a, b },
      };
    };
    buffers = { L: make(mesh.L), R: make(mesh.R) };

    const light = view.light.map((v) => v / Math.hypot(...view.light));
    const halfVec = [light[0], light[1], light[2] + 1];
    const hl = Math.hypot(...halfVec);
    gl.uniform3fv(uni.uLight, light);
    gl.uniform3fv(uni.uHalf, halfVec.map((v) => v / hl));
    gl.uniform1f(uni.uAmbient, view.ambient);
    gl.uniform1f(uni.uDiffuse, view.diffuse);
    gl.uniform1f(uni.uSpecular, view.specular);
    gl.uniform1f(uni.uShininess, view.shininess);
    gl.uniform1f(uni.uSulcDepth, view.sulcDepth);
    gl.uniform1f(uni.uFade, palette.fade);
    gl.uniform1f(uni.uFadeLighting, view.fadeLighting);
    gl.uniform3fv(uni.uCortex, rgb(palette.cortex));
    gl.uniform3fv(uni.uWall, rgb(palette.medialWall));
    gl.uniform3fv(uni.uLit, rgb(palette.lit));
    gl.uniform3fv(uni.uChangedOther, rgb(palette.changedOther));
    gl.uniform3fv(uni.uPaper, rgb(opts.paper));
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
  };

  // ---- drawing

  const request = () => {
    if (!frame && !destroyed && !lost) frame = requestAnimationFrame(draw);
  };

  const size = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const next = w / h;
    if (Math.abs(next - aspect) > 1e-3) {
      aspect = next;
      const fit = framing(mesh, half, view, aspect);
      cam = { ...cam, distance: fit.distance };
    }
  };

  function draw(now: number) {
    frame = 0;
    if (destroyed || lost) return;
    size();
    let moving = false;
    if (turn) {
      const t = (now - turn.start) / TURN_MS;
      cam = between(turn.from, turn.to, t);
      if (t >= 1) turn = null;
      else moving = true;
    } else if (!drag && Math.abs(spin.yaw) > 0.02) {
      cam = { ...cam, yaw: cam.yaw + spin.yaw };
      spin = { yaw: spin.yaw * 0.9, pitch: 0 };
      moving = true;
    }
    const mixT = Math.min(1, (now - mixStart) / MIX_MS);
    if (mixT < 1) moving = true;

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const r = rotation(cam.yaw, cam.pitch);
    gl.uniformMatrix4fv(uni.uModelView, false, modelView(cam));
    gl.uniformMatrix4fv(uni.uProjection, false, projection(cam, view.fov, aspect));
    gl.uniformMatrix3fv(uni.uRotation, false, new Float32Array([r[0], r[3], r[6], r[1], r[4], r[7], r[2], r[5], r[8]]));
    gl.uniform1f(uni.uLayerA, prevLayer ? 1 : 0);
    gl.uniform1f(uni.uLayerB, layer ? 1 : 0);
    gl.uniform1f(uni.uMix, mixT);
    for (const side of half === 'both' ? (['L', 'R'] as const) : [half]) {
      const b = buffers[side];
      const attr = (name: string, buf: WebGLBuffer, n: number, type: number, normalized: boolean) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(loc[name]);
        gl.vertexAttribPointer(loc[name], n, type, normalized, 0, 0);
      };
      attr('aPosition', b.position, 3, gl.FLOAT, false);
      attr('aNormal', b.normal, 3, gl.FLOAT, false);
      attr('aShade', b.shade, 1, gl.UNSIGNED_BYTE, true);
      attr('aMaskA', b.maskA, 3, gl.UNSIGNED_BYTE, true);
      attr('aMaskB', b.maskB, 3, gl.UNSIGNED_BYTE, true);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.index);
      gl.drawElements(gl.TRIANGLES, b.count, gl.UNSIGNED_SHORT, 0);
    }
    resolveReady();
    if (moving) request();
  }

  /** Start a cross-fade from what is on screen to the current lit network and layer. */
  const recolour = (fromLayer: boolean) => {
    const now = performance.now();
    for (const side of ['L', 'R'] as const) {
      const b = buffers[side];
      b.maskData.a.set(b.maskData.b);
      masks(mesh[side].info, lit, b.maskData.b);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.maskA);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, b.maskData.a);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.maskB);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, b.maskData.b);
    }
    prevLayer = fromLayer;
    mixStart = reduced ? -Infinity : now;
    request();
  };

  // ---- input

  let drag: {
    id: number;
    x: number;
    y: number;
    lastX: number;
    lastY: number;
    lastT: number;
    moved: boolean;
    slop: number;
  } | null = null;

  const onDown = (e: PointerEvent) => {
    if (drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      lastT: e.timeStamp,
      moved: false,
      slop: e.pointerType === 'mouse' ? TAP_SLOP.mouse : TAP_SLOP.touch,
    };
    turn = null;
    spin = { yaw: 0, pitch: 0 };
    // Capture a mouse or pen at once so its release always comes back here, even
    // outside the canvas. Touch is left to the browser: vertical swipes must stay
    // free to scroll the page (touch-action: pan-y), which cancels the pointer.
    if (e.pointerType !== 'touch') canvas.setPointerCapture(e.pointerId);
  };

  const onMove = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (e.pointerType !== 'touch' && e.buttons === 0) return end(e, true); // released unseen
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < drag.slop) return;
    if (!drag.moved) {
      drag.moved = true;
      if (!canvas.hasPointerCapture(e.pointerId)) canvas.setPointerCapture(e.pointerId);
      canvas.parentElement?.classList.add('is-dragging');
    }
    const dx = e.clientX - drag.lastX;
    const dy = e.clientY - drag.lastY;
    const dt = Math.max(e.timeStamp - drag.lastT, 12);
    cam = { ...cam, yaw: cam.yaw + dx * DRAG_DEG_PER_PX, pitch: clampPitch(cam.pitch + dy * DRAG_DEG_PER_PX) };
    // Sideways speed in degrees per frame, for a short, capped glide after release.
    const speed = ((dx * DRAG_DEG_PER_PX) / dt) * 16;
    spin = { yaw: Math.max(-MAX_GLIDE, Math.min(MAX_GLIDE, speed)), pitch: 0 };
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    drag.lastT = e.timeStamp;
    request();
  };

  function end(e: PointerEvent, cancelled: boolean) {
    if (!drag || e.pointerId !== drag.id) return;
    const wasTap = !drag.moved && !cancelled;
    const stale = e.timeStamp - drag.lastT > 80;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    canvas.parentElement?.classList.remove('is-dragging');
    drag = null;
    if (reduced || stale || cancelled) spin = { yaw: 0, pitch: 0 };
    else request();
    if (wasTap) {
      const box = canvas.getBoundingClientRect();
      const x = ((e.clientX - box.left) / box.width) * 2 - 1;
      const y = 1 - ((e.clientY - box.top) / box.height) * 2;
      const hit = pick(mesh, half, cam, view.fov, aspect, x, y);
      if (hit && network(hit.info) > 0) opts.onPick(network(hit.info));
    }
  }
  const onUp = (e: PointerEvent) => end(e, false);
  const onCancel = (e: PointerEvent) => end(e, true);

  const onLost = (e: Event) => {
    e.preventDefault();
    lost = true;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    opts.onContext(false);
  };
  const onRestored = () => {
    lost = false;
    try {
      init();
      recolour(layer);
      opts.onContext(true);
    } catch {
      opts.onContext(false);
    }
  };

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  const resizer = new ResizeObserver(() => request());
  resizer.observe(canvas);

  init();

  const api: Viewer = {
    canvas,
    ready,
    setLit(net) {
      if (net === lit) return;
      lit = net;
      recolour(layer);
    },
    setLayer(on) {
      if (on === layer) return;
      const was = layer;
      layer = on;
      recolour(was);
    },
    setHalf(next) {
      half = next;
      const to = framing(mesh, next, view, aspect);
      if (reduced) {
        cam = to;
        turn = null;
      } else {
        turn = { from: cam, to, start: performance.now() };
      }
      spin = { yaw: 0, pitch: 0 };
      request();
    },
    turnBy(dYaw, dPitch) {
      turn = null;
      spin = { yaw: 0, pitch: 0 };
      cam = { ...cam, yaw: cam.yaw + dYaw, pitch: clampPitch(cam.pitch + dPitch) };
      request();
    },
    reset() {
      api.setHalf(half);
    },
    destroy() {
      destroyed = true;
      if (frame) cancelAnimationFrame(frame);
      resizer.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
    },
  };
  request();
  return api;
}
