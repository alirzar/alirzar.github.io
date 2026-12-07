// Run with `npm test` (Node runs this TypeScript directly).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ReachingTask,
  TARGETS,
  TIMING,
  angleOf,
  angularError,
  binMedians,
  clockLabel,
  crossing,
  geometry,
  median,
  polar,
  renderChart,
  rng,
  rotate,
  targetOrder,
  wrap,
  type BlockSpec,
  type TaskEvent,
} from '../src/scripts/reaching-task.ts';

const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

test('wrap keeps angles in (-180, 180] without a jump at the seam', () => {
  near(wrap(190), -170);
  near(wrap(-190), 170);
  near(wrap(180), 180);
  near(wrap(-180), 180);
  near(wrap(540), 180);
  near(angularError(10, 350), 20);
  near(angularError(350, 10), -20);
});

test('the twist turns movements clockwise on screen (y points down)', () => {
  const [x, y] = rotate(0, -1, 45); // straight up, towards 12 o'clock
  near(x, Math.SQRT1_2);
  near(y, -Math.SQRT1_2); // up and to the right: towards 1:30
  near(angleOf(x, y), -45);
});

test('aiming at each target: 0 error without the twist, +45 with it, 0 when aiming 45 counterclockwise', () => {
  for (const target of TARGETS) {
    const [hx, hy] = polar(target, 100);
    near(angularError(angleOf(...rotate(hx, hy, 0)), target), 0, 1e-9);
    near(angularError(angleOf(...rotate(hx, hy, 45)), target), 45, 1e-9);
    const [ax, ay] = polar(target - 45, 100);
    near(angularError(angleOf(...rotate(ax, ay, 45)), target), 0, 1e-9);
  }
});

test('crossing finds where a movement reaches the ring', () => {
  const [x1, y1] = crossing(0, 0, 300, 0, 100);
  near(x1, 100);
  near(y1, 0);
  const [x2, y2] = crossing(50, 0, 50, 200, 100);
  near(x2, 50);
  near(y2, Math.sqrt(100 * 100 - 50 * 50));
  near(Math.hypot(...crossing(-10, 5, 160, -170, 100)), 100);
});

test('clock labels', () => {
  assert.equal(clockLabel(-90), "12 o'clock");
  assert.equal(clockLabel(270), "12 o'clock");
  assert.equal(clockLabel(0), "3 o'clock");
  assert.equal(clockLabel(45), '4:30');
  assert.equal(clockLabel(135), '7:30');
  assert.equal(clockLabel(-75), '12:30');
});

test('targets: each of the 8 once per bin of 8, no repeat across bins, repeatable with a seed', () => {
  const order = targetOrder(48, rng(7));
  assert.equal(order.length, 48);
  for (let i = 0; i < 48; i += 8) assert.deepEqual([...order.slice(i, i + 8)].sort((a, b) => a - b), TARGETS);
  for (let i = 1; i < 48; i++) assert.notEqual(order[i], order[i - 1]);
  assert.deepEqual(targetOrder(48, rng(7)), order);
});

test('medians per bin of 8', () => {
  near(median([3, 1, 2]), 2);
  near(median([4, 1, 3, 2]), 2.5);
  assert.deepEqual(binMedians([1, 2, 3, 4, 5, 6, 7, 8, 10, 10, 10, 10, 10, 10, 10, 30]), [4.5, 10]);
});

test('geometry keeps the 2025 proportions on a large stage', () => {
  const g = geometry(600);
  near(g.ring, 228);
  near(g.target, 19);
  near(g.start, 15.2);
  near(g.cursor, 11.4);
});

// ---- trial flow ----

const blocks: BlockSpec[] = [
  { name: 'practice', n: 8, rotation: 0 },
  { name: 'twist', n: 8, rotation: 45 },
];

function setup() {
  const events: TaskEvent[] = [];
  const task = new ReachingTask(blocks, { seed: 3, onEvent: (e) => events.push(e) });
  task.setSize(400);
  task.begin();
  return { task, events };
}

/** One pointer reach: hold in the start, wait for the target, then move out at `aim` degrees. */
function reach(task: ReachingTask, t: number, aimOffset: number, mt = 200): number {
  task.pointer(0, 0, t);
  task.tick(t + TIMING.hold);
  assert.equal(task.phase, 'go');
  const aim = task.currentTarget + aimOffset;
  task.pointer(...polar(aim, 40), t + TIMING.hold + 50);
  assert.equal(task.phase, 'reach');
  task.pointer(...polar(aim, task.geo.ring + 30), t + TIMING.hold + 50 + mt);
  return t + TIMING.hold + 50 + mt;
}

test('a run: practice reaches hit, the first twisted reach misses by 45 clockwise, aiming 45 counterclockwise hits', () => {
  const { task, events } = setup();
  let t = 1000;
  for (let i = 0; i < 8; i++) {
    t = reach(task, t, 0);
    assert.equal(task.phase, 'feedback');
    t += TIMING.feedback;
    task.tick(t);
  }
  const practice = task.trials.filter((x) => x.block === 'practice');
  assert.equal(practice.length, 8);
  for (const x of practice) {
    near(x.error, 0, 1e-6);
    assert.ok(x.hit);
  }
  assert.ok(events.some((e) => e.type === 'block' && e.block === 'twist'));

  t = reach(task, t + 10, 0);
  const first = task.trials.at(-1)!;
  assert.equal(first.block, 'twist');
  near(first.error, 45, 1e-6);
  assert.equal(first.hit, false);
  t += TIMING.feedback;
  task.tick(t);

  for (let i = 0; i < 7; i++) {
    t = reach(task, t + 10, -45);
    const x = task.trials.at(-1)!;
    near(x.error, 0, 1e-6);
    assert.ok(x.hit);
    t += TIMING.feedback;
    task.tick(t);
  }
  assert.equal(task.phase, 'done');
  assert.equal(events.at(-1)!.type, 'done');
  assert.equal(task.trials.length, 16);
});

test('leaving the start before the target appears is "too early" and records nothing', () => {
  const { task, events } = setup();
  task.pointer(0, 0, 0);
  task.tick(300);
  assert.equal(task.phase, 'hold');
  task.pointer(60, 0, 320);
  assert.equal(task.phase, 'wait');
  assert.ok(events.some((e) => e.type === 'notice' && e.text.startsWith('Too early')));
  assert.equal(task.trials.length, 0);
});

test('a slow reach is redone twice, then accepted and marked slow', () => {
  const { task, events } = setup();
  const target = task.currentTarget;
  let t = 0;
  for (let i = 0; i < 2; i++) {
    t = reach(task, t, 0, TIMING.tooSlow + 300) + 10;
    assert.equal(task.phase, 'wait');
    assert.equal(task.trials.length, 0);
    assert.equal(task.currentTarget, target);
  }
  assert.equal(events.filter((e) => e.type === 'notice' && e.text.startsWith('Too slow')).length, 2);
  reach(task, t, 0, TIMING.tooSlow + 300);
  assert.equal(task.trials.length, 1);
  assert.ok(task.trials[0].slow);
});

test('a slow, curved reach cannot steer onto the target at twist onset', () => {
  const { task } = setup();
  // Finish practice quickly.
  let t = 0;
  for (let i = 0; i < 8; i++) {
    t = reach(task, t, 0) + TIMING.feedback;
    task.tick(t);
  }
  // Twist on: move slowly, curving the hand so the rotated cursor would end on the target.
  const target = task.currentTarget;
  task.pointer(0, 0, t);
  task.tick(t + TIMING.hold);
  const steps = 20;
  for (let k = 1; k <= steps; k++) {
    const r = ((task.geo.ring + 20) * k) / steps;
    const a = target - 45 * (k / steps); // gradually corrects towards the right aim
    task.pointer(...polar(a, r), t + TIMING.hold + 60 * k);
  }
  assert.equal(task.trials.length, 8); // the steered reach was not counted
  assert.equal(task.phase, 'wait');
});

test('keyboard: the first key shows the target, arrows aim, space reaches; trials are tagged', () => {
  const { task, events } = setup();
  task.aim(15, 0);
  assert.equal(task.phase, 'aim');
  const shown = events.find((e) => e.type === 'target');
  assert.ok(shown && shown.type === 'target' && shown.mode === 'keys');
  near(task.aimAngle, task.currentTarget); // the first press only shows the target
  task.aim(15, 10);
  task.aim(-15, 20);
  task.launch(30);
  const x = task.trials[0];
  assert.equal(x.mode, 'keys');
  assert.equal(x.mt, null);
  near(x.error, 0, 1e-6);
  assert.ok(x.hit);
});

test('the chart renders accessible SVG with clamped points', () => {
  const svg = renderChart({
    width: 600,
    height: 280,
    segments: [
      { label: 'Practice', n: 8 },
      { label: 'Twist on', n: 40 },
    ],
    series: [{ kind: 'you', lines: [[{ x: 12.5, y: 200 }, { x: 20.5, y: 10 }]], dots: [{ x: 9, y: -500 }] }],
    title: 'Error <by> reach',
    desc: 'A & B',
  });
  assert.match(svg, /^<svg /);
  assert.match(svg, /role="img"/);
  assert.match(svg, /Error &lt;by&gt; reach/);
  assert.doesNotMatch(svg, /NaN/);
});
