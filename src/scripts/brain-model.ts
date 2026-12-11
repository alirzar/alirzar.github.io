// Geometry for the 3-D brain on Home: reading the mesh file, the camera, colour masks and
// picking. No DOM or WebGL here, so `npm test` can check it with Node. The camera,
// masks and lighting mirror scripts/brain/make_brain.py, which renders the still image
// that stands in for the first 3-D frame; keep the two in step.
//
// Model space is the surface's own, in mm: x to the right hemisphere, y anterior,
// z superior. View space has x to the right of the screen, y up and z toward the viewer.

export type Half = 'both' | 'L' | 'R';
export type Vec3 = [number, number, number];
/** Row-major 3x3 matrix. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export interface Hemi {
  /** Vertex positions in mm, xyz per vertex. */
  positions: Float32Array<ArrayBuffer>;
  normals: Float32Array<ArrayBuffer>;
  faces: Uint16Array<ArrayBuffer>;
  /** Low 4 bits: 1-based network index (0 = medial wall); bit 4: changed region. */
  info: Uint8Array<ArrayBuffer>;
  /** Sulcal shading, 0 = deepest sulcus .. 255 = gyral crown. */
  shade: Uint8Array<ArrayBuffer>;
  vertices: number;
}

export interface Mesh {
  L: Hemi;
  R: Hemi;
}

export interface ViewSettings {
  aspect: number;
  fov: number;
  margin: number;
  yaw: number;
  pitch: number;
  light: number[];
  ambient: number;
  diffuse: number;
  specular: number;
  shininess: number;
  sulcDepth: number;
  fadeLighting: number;
}

export interface Camera {
  yaw: number;
  pitch: number;
  centre: Vec3;
  distance: number;
  radius: number;
}

const MAGIC = 0x314e5242; // "BRN1" read as a little-endian uint32

/** Read cortex.bin (format in scripts/brain/make_brain.py). Throws on any mismatch. */
export function parseMesh(buffer: ArrayBuffer): Mesh {
  if (buffer.byteLength < 32) throw new Error('mesh file too short');
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== MAGIC) throw new Error('not a brain mesh file');
  if (head.getUint32(4, true) !== 1) throw new Error('unknown mesh version');
  if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) throw new Error('big-endian platform');
  const scale = head.getFloat32(8, true);
  let at = 32;
  const read = (vertices: number, faceCount: number): Hemi => {
    const need = vertices * 8 + faceCount * 6;
    if (at + need > buffer.byteLength) throw new Error('mesh file truncated');
    const q = new Int16Array(buffer, at, vertices * 3);
    at += vertices * 6;
    const faces = new Uint16Array(buffer, at, faceCount * 3);
    at += faceCount * 6;
    const info = new Uint8Array(buffer, at, vertices);
    at += vertices;
    const shade = new Uint8Array(buffer, at, vertices);
    at += vertices;
    for (const f of faces) if (f >= vertices) throw new Error('face index out of range');
    const positions = new Float32Array(vertices * 3);
    for (let i = 0; i < positions.length; i++) positions[i] = q[i] * scale;
    return { positions, normals: vertexNormals(positions, faces), faces, info, shade, vertices };
  };
  const L = read(head.getUint32(12, true), head.getUint32(16, true));
  const R = read(head.getUint32(20, true), head.getUint32(24, true));
  if (at !== buffer.byteLength) throw new Error('trailing bytes in mesh file');
  return { L, R };
}

/** Area-weighted vertex normals. */
export function vertexNormals(p: Float32Array, faces: Uint16Array): Float32Array<ArrayBuffer> {
  const n = new Float32Array(p.length);
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i] * 3;
    const b = faces[i + 1] * 3;
    const c = faces[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) {
      n[k] += nx;
      n[k + 1] += ny;
      n[k + 2] += nz;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const len = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= len;
    n[i + 1] /= len;
    n[i + 2] /= len;
  }
  return n;
}

export const network = (info: number) => info & 15;
export const changed = (info: number) => (info >> 4) & 1;

/**
 * Per-vertex masks for the shader, 0 or 255: in the lit network, on the medial wall,
 * in a changed region. The shader interpolates them and cuts at one half, so region
 * edges run smoothly through triangles.
 */
export function masks(
  info: Uint8Array,
  lit: number,
  out: Uint8Array<ArrayBuffer> = new Uint8Array(info.length * 3),
): Uint8Array<ArrayBuffer> {
  for (let i = 0; i < info.length; i++) {
    const net = info[i] & 15;
    out[i * 3] = net === lit ? 255 : 0;
    out[i * 3 + 1] = net === 0 ? 255 : 0;
    out[i * 3 + 2] = (info[i] >> 4) & 1 ? 255 : 0;
  }
  return out;
}

// ---------------------------------------------------------------- camera

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Model to view rotation. yaw 0, pitch 0 looks at the left hemisphere from the left
 *  with the front of the brain to the left; yaw turns about the brain's vertical axis,
 *  pitch tips the top toward the viewer. */
export function rotation(yaw: number, pitch: number): Mat3 {
  const cy = Math.cos(rad(yaw)), sy = Math.sin(rad(yaw));
  const cp = Math.cos(rad(pitch)), sp = Math.sin(rad(pitch));
  // Rx(pitch) · Ry(yaw) · B, with B taking model (x, y, z) to view (-y, z, -x).
  // Ry · B rows: [-sy, -cy, 0], [0, 0, 1], [-cy, sy, 0]
  return [
    -sy, -cy, 0,
    sp * cy, -sp * sy, cp,
    -cp * cy, cp * sy, sp,
  ];
}

export function apply(m: Mat3, x: number, y: number, z: number): Vec3 {
  return [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
}

/** Transpose (the inverse, for a rotation) applied to a vector. */
export function applyT(m: Mat3, x: number, y: number, z: number): Vec3 {
  return [m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z];
}

/** Centre of the bounding box of the given hemispheres, and the radius of the sphere
 *  around it that holds every vertex. */
export function bounds(hemis: Hemi[]): { centre: Vec3; radius: number } {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const h of hemis)
    for (let i = 0; i < h.positions.length; i++) {
      const k = i % 3;
      if (h.positions[i] < lo[k]) lo[k] = h.positions[i];
      if (h.positions[i] > hi[k]) hi[k] = h.positions[i];
    }
  const centre: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  let r2 = 0;
  for (const h of hemis)
    for (let i = 0; i < h.positions.length; i += 3) {
      const dx = h.positions[i] - centre[0], dy = h.positions[i + 1] - centre[1], dz = h.positions[i + 2] - centre[2];
      r2 = Math.max(r2, dx * dx + dy * dy + dz * dz);
    }
  return { centre, radius: Math.sqrt(r2) };
}

/** Camera distance at which a sphere of this radius fits the view. */
export function fitDistance(radius: number, fov: number, aspect: number, margin: number): number {
  let half = rad(fov) / 2;
  if (aspect < 1) half = Math.atan(Math.tan(half) * aspect);
  return (radius * margin) / Math.sin(half);
}

export function visible(mesh: Mesh, half: Half): Hemi[] {
  return half === 'both' ? [mesh.L, mesh.R] : [mesh[half]];
}

/** Where the camera goes for each choice of halves: a single half turns to show its
 *  inner (medial) surface, the whole brain returns to the first view. */
export function framing(mesh: Mesh, half: Half, view: ViewSettings, aspect: number): Camera {
  const { centre, radius } = bounds(visible(mesh, half));
  const distance = fitDistance(radius, view.fov, aspect, view.margin);
  if (half === 'both') return { yaw: view.yaw, pitch: view.pitch, centre, distance, radius };
  return { yaw: half === 'L' ? 180 : 0, pitch: 8, centre, distance, radius };
}

/** Column-major model-view matrix: v = R (p - centre) - (0, 0, distance). */
export function modelView(cam: Camera): Float32Array {
  const r = rotation(cam.yaw, cam.pitch);
  const [cx, cy, cz] = cam.centre;
  const t = apply(r, -cx, -cy, -cz);
  return new Float32Array([
    r[0], r[3], r[6], 0,
    r[1], r[4], r[7], 0,
    r[2], r[5], r[8], 0,
    t[0], t[1], t[2] - cam.distance, 1,
  ]);
}

/** Column-major perspective projection with near and far planes around the sphere. */
export function projection(cam: Camera, fov: number, aspect: number): Float32Array {
  const f = 1 / Math.tan(rad(fov) / 2);
  const near = Math.max(cam.distance - cam.radius * 1.2, cam.radius * 0.05);
  const far = cam.distance + cam.radius * 1.2;
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) / (near - far), -1,
    0, 0, (2 * far * near) / (near - far), 0,
  ]);
}

/** Normalised device coordinates of a model point (x right, y up, both -1..1). */
export function project(cam: Camera, fov: number, aspect: number, p: Vec3): [number, number] {
  const r = rotation(cam.yaw, cam.pitch);
  const v = apply(r, p[0] - cam.centre[0], p[1] - cam.centre[1], p[2] - cam.centre[2]);
  const w = cam.distance - v[2];
  const f = 1 / Math.tan(rad(fov) / 2);
  return [((f / aspect) * v[0]) / w, (f * v[1]) / w];
}

// A ray that runs exactly along an edge must not slip between its two triangles.
const EDGE = 1e-6;

export interface Hit {
  half: 'L' | 'R';
  vertex: number;
  info: number;
  distance: number;
}

/** The vertex under a point of the screen (NDC), or null over the background. The
 *  label comes from the hit triangle's nearest corner; labels are never interpolated. */
export function pick(mesh: Mesh, half: Half, cam: Camera, fov: number, aspect: number, x: number, y: number): Hit | null {
  const r = rotation(cam.yaw, cam.pitch);
  const t = Math.tan(rad(fov) / 2);
  const dir = applyT(r, x * t * aspect, y * t, -1);
  const o = applyT(r, 0, 0, cam.distance);
  const ox = o[0] + cam.centre[0], oy = o[1] + cam.centre[1], oz = o[2] + cam.centre[2];
  const [dx, dy, dz] = dir;
  let best: Hit | null = null;
  for (const side of half === 'both' ? (['L', 'R'] as const) : [half]) {
    const h = mesh[side];
    const p = h.positions;
    const f = h.faces;
    for (let i = 0; i < f.length; i += 3) {
      const a = f[i] * 3, b = f[i + 1] * 3, c = f[i + 2] * 3;
      const e1x = p[b] - p[a], e1y = p[b + 1] - p[a + 1], e1z = p[b + 2] - p[a + 2];
      const e2x = p[c] - p[a], e2y = p[c + 1] - p[a + 1], e2z = p[c + 2] - p[a + 2];
      const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-12) continue;
      const inv = 1 / det;
      const sx = ox - p[a], sy = oy - p[a + 1], sz = oz - p[a + 2];
      const u = (sx * px + sy * py + sz * pz) * inv;
      if (u < -EDGE || u > 1 + EDGE) continue;
      const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
      const v = (dx * qx + dy * qy + dz * qz) * inv;
      if (v < -EDGE || u + v > 1 + EDGE) continue;
      const dist = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (dist <= 0 || (best && dist >= best.distance)) continue;
      const w = 1 - u - v;
      const k = w >= u && w >= v ? f[i] : u >= v ? f[i + 1] : f[i + 2];
      best = { half: side, vertex: k, info: h.info[k], distance: dist };
    }
  }
  return best;
}

// ---------------------------------------------------------------- motion

/** Angle in (-180, 180]. */
export function wrap(deg: number): number {
  const a = (((deg + 180) % 360) + 360) % 360 - 180;
  return a === -180 ? 180 : a;
}

export const clampPitch = (pitch: number) => Math.max(-85, Math.min(85, pitch));

export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Camera part way from a to b (t in 0..1), turning the short way round. */
export function between(a: Camera, b: Camera, t: number): Camera {
  const k = ease(Math.max(0, Math.min(1, t)));
  const lerp = (x: number, y: number) => x + (y - x) * k;
  return {
    yaw: a.yaw + wrap(b.yaw - a.yaw) * k,
    pitch: lerp(a.pitch, b.pitch),
    centre: [lerp(a.centre[0], b.centre[0]), lerp(a.centre[1], b.centre[1]), lerp(a.centre[2], b.centre[2])],
    distance: lerp(a.distance, b.distance),
    radius: lerp(a.radius, b.radius),
  };
}

/** Hex colour to 0..1 RGB. */
export function rgb(hex: string): Vec3 {
  const v = parseInt(hex.replace('#', ''), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

/** The network the tour shows at step k: the buttons' order from the first one, round and round. */
export function tourNetwork(ids: string[], first: string, k: number): string {
  const i = Math.max(0, ids.indexOf(first));
  return ids[(i + k) % ids.length];
}

/**
 * How far the brain has turned during the tour, in degrees: it speeds up gently over
 * the first `easeIn` ms, then turns steadily, one full turn every `lap` ms, for good.
 */
export function tourTurn(elapsed: number, lap: number, easeIn: number): number {
  const speed = 360 / lap;
  const t = Math.max(0, elapsed);
  return t < easeIn ? (speed * t * t) / (2 * easeIn) : speed * (t - easeIn / 2);
}
