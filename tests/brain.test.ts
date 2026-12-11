// Run with `npm test`. Checks the 3-D brain's maths and its generated data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tourNetwork, tourTurn } from '../src/scripts/brain-model.ts';
import {
  apply,
  between,
  bounds,
  changed,
  framing,
  masks,
  network,
  parseMesh,
  pick,
  project,
  rotation,
  wrap,
  type Camera,
  type Mesh,
} from '../src/scripts/brain-model.ts';

const file = (rel: string) => new URL(`../src/data/${rel}`, import.meta.url);
const config = JSON.parse(readFileSync(file('brain-view.json'), 'utf8'));
const data = JSON.parse(readFileSync(file('brain/brain-data.json'), 'utf8'));
const raw = readFileSync(file('brain/cortex.bin'));
const mesh: Mesh = parseMesh(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
const view = config.view;

/** A small mesh file: a tetrahedron per hemisphere. */
function tiny(opts: { magic?: number; faceIndex?: number; extra?: number } = {}): ArrayBuffer {
  const verts = 4;
  const faces = 4;
  const block = verts * 8 + faces * 6;
  const buf = new ArrayBuffer(32 + 2 * block + (opts.extra ?? 0));
  const dv = new DataView(buf);
  dv.setUint32(0, opts.magic ?? 0x314e5242, true);
  dv.setUint32(4, 1, true);
  dv.setFloat32(8, 0.5, true);
  [verts, faces, verts, faces].forEach((v, i) => dv.setUint32(12 + i * 4, v, true));
  let at = 32;
  for (const side of [-1, 1]) {
    const pts = [[0, 0, 0], [10, 0, 0], [0, 10, 0], [0, 0, 10]].map(([x, y, z]) => [x + side * 20, y, z]);
    for (const p of pts) for (const c of p) (dv.setInt16(at, c, true), (at += 2));
    for (const f of [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]])
      for (const k of f) (dv.setUint16(at, opts.faceIndex ?? k, true), (at += 2));
    for (const info of [0, 1, 2 | 16, 3]) dv.setUint8(at++, info);
    for (const s of [0, 85, 170, 255]) dv.setUint8(at++, s);
  }
  return buf;
}

test('parseMesh reads the format and scales positions', () => {
  const m = parseMesh(tiny());
  assert.equal(m.L.vertices, 4);
  assert.deepEqual([...m.L.positions.slice(3, 6)], [-5, 0, 0]); // (10 - 20) * 0.5
  assert.deepEqual([...m.R.info], [0, 1, 18, 3]);
  assert.equal(m.R.normals.length, 12);
});

test('parseMesh rejects broken files', () => {
  assert.throws(() => parseMesh(tiny({ magic: 1 })), /not a brain mesh/);
  assert.throws(() => parseMesh(tiny({ faceIndex: 9 })), /out of range/);
  assert.throws(() => parseMesh(tiny({ extra: 2 })), /trailing/);
  assert.throws(() => parseMesh(tiny().slice(0, 100)), /truncated/);
});

test('the shipped mesh matches its generated description', () => {
  assert.equal(raw.byteLength, data.mesh.bytes);
  assert.ok(raw.byteLength < 500 * 1024, 'mesh should stay under 0.5 MB');
  assert.deepEqual([mesh.L.vertices, mesh.R.vertices], data.mesh.vertices);
  assert.deepEqual([mesh.L.faces.length / 3, mesh.R.faces.length / 3], data.mesh.faces);
  for (const h of [mesh.L, mesh.R]) for (const i of h.info) assert.ok(network(i) <= config.networks.length);
});

test('changed regions sit in the networks the data says they do', () => {
  assert.equal(data.changed.cortex, 47);
  assert.equal(data.changed.total, 51);
  const ids: string[] = config.networks.map((n: { id: string }) => n.id);
  const seen = new Set<string>();
  for (const h of [mesh.L, mesh.R])
    for (const i of h.info) if (changed(i)) seen.add(ids[network(i) - 1]);
  for (const id of ids) assert.equal(seen.has(id), data.networks[id].changed > 0, id);
  const total = ids.reduce((sum, id) => sum + data.networks[id].changed, 0);
  assert.equal(total, data.changed.cortex);
});

test("the networks are Yeo's seven, each with a name and a one-sentence line", () => {
  const yeo7 = ['Cont', 'Default', 'DorsAttn', 'Limbic', 'SalVentAttn', 'SomMot', 'Vis'];
  assert.deepEqual(config.networks.map((n: { atlasNetwork: string }) => n.atlasNetwork).sort(), yeo7);
  for (const n of config.networks) {
    assert.ok(n.id && n.name, JSON.stringify(n));
    assert.match(n.line, /^[A-Z].*\.$/);
  }
  assert.ok(config.networks.some((n: { id: string }) => n.id === config.initialNetwork));
  const regions = config.networks.reduce((sum: number, n: { id: string }) => sum + data.networks[n.id].regions, 0);
  assert.equal(regions, 400);
});

test('rotation is a proper rotation and the first view is the left side', () => {
  for (const [y, p] of [[0, 0], [-12, 14], [180, 8], [73, -40]]) {
    const r = rotation(y, p);
    const det =
      r[0] * (r[4] * r[8] - r[5] * r[7]) - r[1] * (r[3] * r[8] - r[5] * r[6]) + r[2] * (r[3] * r[7] - r[4] * r[6]);
    assert.ok(Math.abs(det - 1) < 1e-12);
  }
  const r = rotation(0, 0);
  assert.deepEqual(apply(r, 0, 1, 0).map(Math.round), [-1, 0, 0]); // anterior to the screen's left
  assert.deepEqual(apply(r, 0, 0, 1).map(Math.round), [0, 1, 0]); // superior up
  assert.deepEqual(apply(r, -1, 0, 0).map(Math.round), [0, 0, 1]); // the left side faces the viewer
});

test('landmarks land where they should: not mirrored, nothing clipped', () => {
  const lateral: Camera = { ...framing(mesh, 'both', view, view.aspect), yaw: 0, pitch: 0 };
  const extreme = (h: Float32Array, axis: number, sign: number) => {
    let best = 0;
    for (let i = axis; i < h.length; i += 3) if (sign * h[i] > sign * h[best * 3 + axis]) best = (i - axis) / 3;
    return [h[best * 3], h[best * 3 + 1], h[best * 3 + 2]] as [number, number, number];
  };
  const front = project(lateral, view.fov, view.aspect, extreme(mesh.L.positions, 1, 1));
  const back = project(lateral, view.fov, view.aspect, extreme(mesh.L.positions, 1, -1));
  const top = project(lateral, view.fov, view.aspect, extreme(mesh.L.positions, 2, 1));
  assert.ok(front[0] < back[0], 'frontal pole left of occipital pole in a left lateral view');
  assert.ok(top[1] > Math.max(front[1], back[1]), 'top of the brain at the top');
  // Left hemisphere vertices are nearer the camera than right ones in that view.
  const depth = (h: Float32Array) => apply(rotation(0, 0), h[0], h[1], h[2])[2];
  assert.ok(depth(mesh.L.positions) > depth(mesh.R.positions));

  for (const half of ['both', 'L', 'R'] as const)
    for (const [yaw, pitch] of [[view.yaw, view.pitch], [90, 0], [200, -60], [-45, 85]]) {
      const cam = { ...framing(mesh, half, view, view.aspect), yaw, pitch };
      for (const h of half === 'both' ? [mesh.L, mesh.R] : [mesh[half]])
        for (let i = 0; i < h.positions.length; i += 3) {
          const [x, y] = project(cam, view.fov, view.aspect, [h.positions[i], h.positions[i + 1], h.positions[i + 2]]);
          assert.ok(Math.abs(x) < 1 && Math.abs(y) < 1, `${half} ${yaw}/${pitch} clips`);
        }
    }
});

test('masks mark the lit network, the medial wall and changed regions', () => {
  const m = masks(new Uint8Array([0, 1, 1 | 16, 7 | 16]), 1);
  assert.deepEqual([...m], [0, 255, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255]);
});

test('picking finds the vertex under the pointer, and nothing off the brain', () => {
  const cam = framing(mesh, 'both', view, view.aspect);
  const r = rotation(cam.yaw, cam.pitch);
  // The left-hemisphere vertex nearest the camera is certainly visible.
  let best = 0;
  let bestZ = -Infinity;
  const p = mesh.L.positions;
  for (let i = 0; i < mesh.L.vertices; i++) {
    const z = apply(r, p[i * 3] - cam.centre[0], p[i * 3 + 1] - cam.centre[1], p[i * 3 + 2] - cam.centre[2])[2];
    if (z > bestZ) (bestZ = z), (best = i);
  }
  // Aim at the middle of a triangle at that vertex, nearer one corner than the others.
  const f = mesh.L.faces;
  let face = 0;
  while (f[face] !== best && f[face + 1] !== best && f[face + 2] !== best) face += 3;
  const corners = [f[face], f[face + 1], f[face + 2]];
  const target = [0, 1, 2].map((k) => 0.6 * p[best * 3 + k] + 0.2 * p[corners[0] * 3 + k] + 0.2 * p[corners[1] * 3 + k] + 0.2 * p[corners[2] * 3 + k] - 0.2 * p[best * 3 + k]) as [number, number, number];
  const [x, y] = project(cam, view.fov, view.aspect, target);
  const hit = pick(mesh, 'both', cam, view.fov, view.aspect, x, y);
  assert.ok(hit && hit.half === 'L');
  assert.equal(hit.vertex, best);
  // Exactly through a vertex, the ray still lands on the brain's near side.
  const [vx, vy] = project(cam, view.fov, view.aspect, [p[best * 3], p[best * 3 + 1], p[best * 3 + 2]]);
  const through = pick(mesh, 'both', cam, view.fov, view.aspect, vx, vy);
  assert.ok(through && through.half === 'L' && through.distance < cam.distance);
  assert.equal(pick(mesh, 'both', cam, view.fov, view.aspect, 0.99, 0.99), null);
  // With only the right half shown, a ray through the left half's spot misses it.
  const hitR = pick(mesh, 'R', framing(mesh, 'R', view, view.aspect), view.fov, view.aspect, 0, 0);
  assert.ok(hitR && hitR.half === 'R');
});

test('halves frame their own sphere and turn to the inner surface', () => {
  const both = framing(mesh, 'both', view, view.aspect);
  const left = framing(mesh, 'L', view, view.aspect);
  const right = framing(mesh, 'R', view, view.aspect);
  assert.equal(both.yaw, view.yaw);
  assert.equal(left.yaw, 180);
  assert.equal(right.yaw, 0);
  assert.ok(left.distance < both.distance && left.centre[0] < 0 && right.centre[0] > 0);
  assert.ok(Math.abs(bounds([mesh.L, mesh.R]).centre[0]) < 1, 'the pair is centred');
});

test('turns take the short way round', () => {
  assert.equal(wrap(190), -170);
  assert.equal(wrap(-180), 180);
  const a = { yaw: 170, pitch: 0, centre: [0, 0, 0] as [number, number, number], distance: 1, radius: 1 };
  const b = { ...a, yaw: -170 };
  assert.equal(between(a, b, 1).yaw, 190);
  assert.equal(between(a, b, 0).yaw, 170);
});

test('the tour goes through the networks in order, round and round', () => {
  const ids = ['default', 'visual', 'somatomotor', 'limbic'];
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((k) => tourNetwork(ids, 'default', k)), [
    'default', 'visual', 'somatomotor', 'limbic', 'default', 'visual',
  ]);
  assert.equal(tourNetwork(ids, 'somatomotor', 3), 'visual');
});

test('during the tour the brain speeds up gently, then turns steadily, a full turn a lap', () => {
  const lap = 10500;
  const easeIn = 1500;
  assert.equal(tourTurn(0, lap, easeIn), 0);
  assert.ok(tourTurn(500, lap, easeIn) < (360 / lap) * 500, 'slower than steady at first');
  const atEase = (360 / lap) * (easeIn / 2);
  assert.ok(Math.abs(tourTurn(easeIn - 1e-6, lap, easeIn) - atEase) < 1e-6, 'no jump where the steady turn begins');
  for (const t of [easeIn, 4000, 30000, 600000]) {
    assert.ok(Math.abs(tourTurn(t + lap, lap, easeIn) - tourTurn(t, lap, easeIn) - 360) < 1e-6, 'a full turn every lap');
  }
  for (let t = 0; t < 3 * lap; t += 250) assert.ok(tourTurn(t + 250, lap, easeIn) > tourTurn(t, lap, easeIn), 'always forwards');
});
