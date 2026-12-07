// Logic for the reaching task on the Publications page: geometry, trial flow, summaries
// and the results chart. It has no DOM access, so `npm test` can check it with Node.
//
// Screen coordinates: x to the right, y down, origin at the start circle. Angles are in
// degrees with 0 at 3 o'clock and positive values turning clockwise on screen, so the
// studies' 45° clockwise rotation adds 45 and a positive error is a clockwise miss.

export type BlockName = 'practice' | 'twist' | 'other' | 'practice2' | 'relearn';
export type Mode = 'pointer' | 'keys';
export type Phase = 'wait' | 'hold' | 'go' | 'reach' | 'aim' | 'feedback' | 'done';

export interface BlockSpec {
  name: BlockName;
  n: number;
  rotation: number;
}

export interface Trial {
  block: BlockName;
  /** 1-based position in the run. */
  n: number;
  target: number;
  error: number;
  hit: boolean;
  mode: Mode;
  /** Movement time in ms from leaving the start to the ring; null for keyboard reaches. */
  mt: number | null;
  slow: boolean;
}

export type TaskEvent =
  | { type: 'block'; block: BlockName }
  | { type: 'target'; angle: number; mode: Mode; n: number; total: number }
  | { type: 'trial'; trial: Trial }
  | { type: 'notice'; text: string }
  | { type: 'done' };

// The three runs a visitor can do. The studies used hundreds of reaches; these are short.
export const RUNS: Record<'first' | 'other' | 'relearn', BlockSpec[]> = {
  first: [
    { name: 'practice', n: 8, rotation: 0 },
    { name: 'twist', n: 40, rotation: 45 },
  ],
  other: [{ name: 'other', n: 16, rotation: 45 }],
  relearn: [
    { name: 'practice2', n: 8, rotation: 0 },
    { name: 'relearn', n: 40, rotation: 45 },
  ],
};

export const BLOCK_LABELS: Record<BlockName, string> = {
  practice: 'Practice',
  twist: 'Twist on',
  other: 'Other hand',
  practice2: 'Practice',
  relearn: 'Twist on',
};

/** Hold and feedback times follow the 2025 task (0.5 s and 1 s). */
export const TIMING = { hold: 500, feedback: 1000, tooSlow: 700, tooEarlyAfter: 200 };

export const BIN = 8;
export const TARGETS = [0, 45, 90, 135, 180, 225, 270, 315];

// ---------- Geometry ----------

export interface Geometry {
  ring: number;
  start: number;
  target: number;
  cursor: number;
  visible: number;
}

/**
 * Sizes in CSS pixels for a square stage, in the 2025 task's proportions: a 60 mm ring,
 * 5 mm target, 4 mm start and 3 mm cursor radii, and the cursor shown within 8 mm of the
 * start. Small screens get minimum sizes so the circles stay easy to see and touch.
 */
export function geometry(size: number): Geometry {
  const ring = size * 0.38;
  return {
    ring,
    start: Math.max((ring * 4) / 60, 9),
    target: Math.max((ring * 5) / 60, 9),
    cursor: Math.max((ring * 3) / 60, 5),
    visible: Math.max((ring * 8) / 60, 18),
  };
}

/** Wrap an angle to (-180, 180]. */
export function wrap(deg: number): number {
  const a = ((((deg + 180) % 360) + 360) % 360) - 180;
  return a === -180 ? 180 : a;
}

export function angleOf(x: number, y: number): number {
  return (Math.atan2(y, x) * 180) / Math.PI;
}

/** Rotate a point clockwise on screen by `deg` around the start. */
export function rotate(x: number, y: number, deg: number): [number, number] {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [x * c - y * s, x * s + y * c];
}

export function polar(deg: number, radius: number): [number, number] {
  const r = (deg * Math.PI) / 180;
  return [Math.cos(r) * radius, Math.sin(r) * radius];
}

/** Signed angle from the target to the cursor; positive is clockwise. */
export function angularError(cursorDeg: number, targetDeg: number): number {
  return wrap(cursorDeg - targetDeg);
}

/** Where the segment from p (inside the ring) to c first reaches distance `radius`. */
export function crossing(px: number, py: number, cx: number, cy: number, radius: number): [number, number] {
  const dx = cx - px;
  const dy = cy - py;
  const a = dx * dx + dy * dy;
  if (a === 0) return [cx, cy];
  const b = 2 * (px * dx + py * dy);
  const c = px * px + py * py - radius * radius;
  const t = (-b + Math.sqrt(Math.max(b * b - 4 * a * c, 0))) / (2 * a);
  const u = Math.min(Math.max(t, 0), 1);
  return [px + dx * u, py + dy * u];
}

/** A clock position for an angle, to the nearest half hour: "12 o'clock", "1:30". */
export function clockLabel(deg: number): string {
  const hours = ((((deg + 90) / 30) % 12) + 12) % 12;
  const half = Math.round(hours * 2) / 2;
  const hour = Math.floor(half) % 12 || 12;
  return half % 1 ? `${hour}:30` : `${hour} o'clock`;
}

// ---------- Target order ----------

/** A small seedable random number generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Each of the 8 targets once per bin of 8, shuffled, as in the studies; no repeat across bins. */
export function targetOrder(n: number, random: () => number): number[] {
  const out: number[] = [];
  while (out.length < n) {
    const bin = [...TARGETS];
    for (let i = bin.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [bin[i], bin[j]] = [bin[j], bin[i]];
    }
    if (out.length && bin[0] === out[out.length - 1]) [bin[0], bin[1]] = [bin[1], bin[0]];
    out.push(...bin);
  }
  return out.slice(0, n);
}

// ---------- Summaries ----------

export function median(values: number[]): number {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Median of each bin of 8, like the studies' per-participant bins. */
export function binMedians(values: number[], size = BIN): number[] {
  const out: number[] = [];
  for (let i = 0; i < values.length; i += size) out.push(median(values.slice(i, i + size)));
  return out;
}

export function errorsOf(trials: Trial[], block: BlockName): number[] {
  return trials.filter((t) => t.block === block).map((t) => t.error);
}

// ---------- The task ----------

export interface ViewState {
  phase: Phase;
  target: [number, number] | null;
  hit: boolean;
  cursor: [number, number] | null;
  distanceRing: number | null;
  holdProgress: number;
  aim: number | null;
}

/**
 * One run of blocks. Feed it hand positions (relative to the start, in CSS pixels) and
 * times in ms; it reports trials and notices through `onEvent`. A trial follows the 2025
 * task: hold in the start for 0.5 s, a target appears, slice through it; the cursor
 * freezes for 1 s where it crosses the ring, and the error is measured there.
 */
export class ReachingTask {
  blocks: BlockSpec[];
  geo: Geometry = geometry(400);
  phase: Phase = 'wait';
  trials: Trial[] = [];
  order: number[];
  blockIndex = 0;
  inBlock = 0;
  hand: [number, number] | null = null;
  coarse = false;
  holdStart = 0;
  moveOnset = 0;
  prev: [number, number] = [0, 0];
  feedbackUntil = 0;
  feedbackPoint: [number, number] | null = null;
  feedbackTarget = 0;
  feedbackHit = false;
  aimAngle = 0;
  slowRedos = 0;
  emit: (e: TaskEvent) => void;

  constructor(blocks: BlockSpec[], options: { seed?: number; onEvent?: (e: TaskEvent) => void } = {}) {
    this.blocks = blocks;
    const total = blocks.reduce((sum, b) => sum + b.n, 0);
    this.order = targetOrder(total, rng(options.seed ?? Math.floor(Math.random() * 2 ** 31)));
    this.emit = options.onEvent ?? (() => {});
  }

  get total(): number {
    return this.order.length;
  }

  get block(): BlockSpec {
    return this.blocks[Math.min(this.blockIndex, this.blocks.length - 1)];
  }

  get currentTarget(): number {
    return this.order[Math.min(this.trials.length, this.order.length - 1)];
  }

  get hits(): number {
    return this.trials.filter((t) => t.hit).length;
  }

  begin(): void {
    this.emit({ type: 'block', block: this.block.name });
  }

  setSize(size: number): void {
    this.geo = geometry(size);
  }

  acceptRadius(): number {
    return this.coarse ? Math.max(this.geo.start, 20) : this.geo.start;
  }

  /** The hand moved to (x, y) at time t. `coarse` is true for a finger. */
  pointer(x: number, y: number, t: number, coarse = false): void {
    this.coarse = coarse;
    const before = this.hand;
    this.hand = [x, y];
    const inside = Math.hypot(x, y) <= this.acceptRadius();
    switch (this.phase) {
      case 'wait':
        if (inside) {
          this.phase = 'hold';
          this.holdStart = t;
        }
        break;
      case 'hold':
        if (!inside) {
          if (t - this.holdStart >= TIMING.tooEarlyAfter) this.emit({ type: 'notice', text: 'Too early. Wait for the target.' });
          this.phase = 'wait';
        }
        break;
      case 'go':
        if (!inside) {
          this.phase = 'reach';
          this.moveOnset = t;
          this.prev = before ?? [0, 0];
          this.checkRing(x, y, t);
        }
        break;
      case 'reach':
        this.checkRing(x, y, t);
        break;
      default:
        break;
    }
  }

  /** The hand is gone: a finger lifted ('lift') or the mouse left the stage ('leave'). */
  pointerLost(t: number, why: 'lift' | 'leave'): void {
    this.hand = null;
    if (this.phase === 'hold' || this.phase === 'go') this.phase = 'wait';
    else if (this.phase === 'reach') {
      this.emit({
        type: 'notice',
        text: why === 'lift' ? 'Keep your finger down until you pass the ring.' : 'Stay inside the box until you pass the ring.',
      });
      this.phase = 'wait';
    }
  }

  checkRing(x: number, y: number, t: number): void {
    const R = this.geo.ring;
    if (Math.hypot(x, y) < R) {
      this.prev = [x, y];
      return;
    }
    const [hx, hy] = crossing(this.prev[0], this.prev[1], x, y, R);
    const mt = t - this.moveOnset;
    const slow = mt > TIMING.tooSlow;
    // A slow reach can steer the cursor onto the target and hide the twist; redo it,
    // twice at most, so nobody gets stuck.
    if (slow && this.slowRedos < 2) {
      this.slowRedos += 1;
      this.emit({ type: 'notice', text: 'Too slow. Slice through the target in one quick move.' });
      this.phase = 'wait';
      return;
    }
    this.slowRedos = 0;
    this.finish(hx, hy, 'pointer', mt, slow, t);
  }

  /** Keyboard: the first key shows the target; arrows then turn the aim. */
  aim(delta: number, t: number): void {
    if (this.phase === 'wait' || this.phase === 'hold') {
      this.phase = 'aim';
      this.aimAngle = this.currentTarget;
      this.emit({ type: 'target', angle: this.currentTarget, mode: 'keys', n: this.trials.length + 1, total: this.total });
      return;
    }
    if (this.phase === 'aim') this.aimAngle = wrap(this.aimAngle + delta);
    void t;
  }

  /** Keyboard: reach in the aimed direction. */
  launch(t: number): void {
    if (this.phase === 'wait' || this.phase === 'hold') {
      this.aim(0, t);
      return;
    }
    if (this.phase !== 'aim') return;
    const [hx, hy] = polar(this.aimAngle, this.geo.ring);
    this.finish(hx, hy, 'keys', null, false, t);
  }

  finish(hx: number, hy: number, mode: Mode, mt: number | null, slow: boolean, t: number): void {
    const [cx, cy] = rotate(hx, hy, this.block.rotation);
    const target = this.currentTarget;
    const error = angularError(angleOf(cx, cy), target);
    const [tx, ty] = polar(target, this.geo.ring);
    const hit = Math.hypot(cx - tx, cy - ty) <= this.geo.target + this.geo.cursor;
    const trial: Trial = { block: this.block.name, n: this.trials.length + 1, target, error, hit, mode, mt, slow };
    this.trials.push(trial);
    this.feedbackPoint = [cx, cy];
    this.feedbackTarget = target;
    this.feedbackHit = hit;
    this.feedbackUntil = t + TIMING.feedback;
    this.phase = 'feedback';
    this.emit({ type: 'trial', trial });
  }

  tick(t: number): void {
    if (this.phase === 'hold' && t - this.holdStart >= TIMING.hold) {
      this.phase = 'go';
      this.emit({ type: 'target', angle: this.currentTarget, mode: 'pointer', n: this.trials.length + 1, total: this.total });
    } else if (this.phase === 'feedback' && t >= this.feedbackUntil) {
      this.next(t);
    }
  }

  next(t: number): void {
    this.feedbackPoint = null;
    this.inBlock += 1;
    if (this.inBlock >= this.block.n) {
      this.blockIndex += 1;
      this.inBlock = 0;
      if (this.blockIndex >= this.blocks.length) {
        this.phase = 'done';
        this.emit({ type: 'done' });
        return;
      }
      this.emit({ type: 'block', block: this.block.name });
    }
    this.phase = 'wait';
    // A hand already resting in the start begins the next hold straight away.
    if (this.hand && Math.hypot(this.hand[0], this.hand[1]) <= this.acceptRadius()) {
      this.phase = 'hold';
      this.holdStart = t;
    }
  }

  view(t: number): ViewState {
    const g = this.geo;
    const rot = this.block.rotation;
    const showTarget = this.phase === 'go' || this.phase === 'reach' || this.phase === 'aim';
    let cursor: [number, number] | null = null;
    let distanceRing: number | null = null;
    if (this.phase === 'feedback') cursor = this.feedbackPoint;
    else if (this.hand && this.phase !== 'aim' && this.phase !== 'done') {
      const d = Math.hypot(this.hand[0], this.hand[1]);
      // As in the study: during the reach the cursor is visible; otherwise only near the
      // start, with a ring showing how far the hand is from it.
      if (this.phase === 'reach' || d <= g.visible) cursor = rotate(this.hand[0], this.hand[1], rot);
      else if (this.phase === 'wait') distanceRing = d;
    }
    return {
      phase: this.phase,
      target: showTarget
        ? polar(this.currentTarget, g.ring)
        : this.phase === 'feedback'
          ? polar(this.feedbackTarget, g.ring)
          : null,
      hit: this.phase === 'feedback' && this.feedbackHit,
      cursor,
      distanceRing,
      holdProgress: this.phase === 'hold' ? Math.min((t - this.holdStart) / TIMING.hold, 1) : 0,
      aim: this.phase === 'aim' ? this.aimAngle : null,
    };
  }
}

// ---------- Chart ----------

export interface ChartPoint {
  x: number;
  y: number;
  open?: boolean;
}

export interface ChartSeries {
  kind: 'you' | 'you-before' | 'study' | 'study-alt';
  /** One line per block, so curves break where a block ends. */
  lines: ChartPoint[][];
  dots?: ChartPoint[];
}

export interface ChartSpec {
  width: number;
  height: number;
  segments: { label: string; n: number }[];
  series: ChartSeries[];
  title: string;
  desc: string;
}

const Y_MIN = -30;
const Y_MAX = 75;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

/** Points for one value per 8-reach bin, placed at the middle of each bin. */
export function binPoints(values: number[], firstReach: number): ChartPoint[] {
  return values.map((y, k) => ({ x: firstReach + BIN * k + (BIN - 1) / 2, y }));
}

/** An SVG line chart of angular error by reach, as a string (used on the server and in the browser). */
export function renderChart(spec: ChartSpec): string {
  const { width, height } = spec;
  const m = { l: 46, r: 10, t: 30, b: 34 };
  const w = Math.max(width - m.l - m.r, 10);
  const h = Math.max(height - m.t - m.b, 10);
  const n = spec.segments.reduce((sum, s) => sum + s.n, 0);
  const X = (x: number) => m.l + ((x - 0.5) / n) * w;
  const Y = (y: number) => m.t + ((Y_MAX - Math.min(Math.max(y, Y_MIN), Y_MAX)) / (Y_MAX - Y_MIN)) * h;
  const f = (v: number) => v.toFixed(1);
  const parts: string[] = [];

  parts.push(
    `<svg class="chart" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="task-chart-title task-chart-desc">`,
    `<title id="task-chart-title">${esc(spec.title)}</title><desc id="task-chart-desc">${esc(spec.desc)}</desc>`,
  );

  // Segments: shaded practice blocks, dividers and labels.
  let start = 1;
  spec.segments.forEach((seg, i) => {
    const x0 = X(start - 0.5);
    const x1 = X(start + seg.n - 0.5);
    if (seg.label.startsWith('Practice')) parts.push(`<rect class="chart__practice" x="${f(x0)}" y="${m.t}" width="${f(x1 - x0)}" height="${h}"/>`);
    if (i > 0) parts.push(`<line class="chart__divider" x1="${f(x0)}" x2="${f(x0)}" y1="${m.t - 18}" y2="${m.t + h}"/>`);
    // A label too wide for its segment (practice, on a phone) ends at the segment's right
    // edge instead, running into the margin; ~7 px per character at 12.5 px.
    const fits = seg.label.length * 7 + 10 <= x1 - x0;
    parts.push(
      fits || i > 0
        ? `<text class="chart__segment" x="${f(x0 + 5)}" y="${m.t - 8}">${esc(seg.label)}</text>`
        : `<text class="chart__segment" x="${f(x1 - 5)}" y="${m.t - 8}" text-anchor="end">${esc(seg.label)}</text>`,
    );
    start += seg.n;
  });

  // Error axis.
  for (const v of [-30, 0, 30, 60]) {
    parts.push(
      `<line class="${v === 0 ? 'chart__zero' : 'chart__grid'}" x1="${m.l}" x2="${m.l + w}" y1="${f(Y(v))}" y2="${f(Y(v))}"/>`,
      `<text class="chart__tick" x="${m.l - 6}" y="${f(Y(v) + 4)}" text-anchor="end">${v < 0 ? '−' : ''}${Math.abs(v)}°</text>`,
    );
  }
  parts.push(`<text class="chart__label" transform="translate(12 ${f(m.t + h / 2)}) rotate(-90)" text-anchor="middle">Error</text>`);

  // Reach axis.
  start = 1;
  const ticks = new Set<number>([1, n]);
  for (const seg of spec.segments) {
    ticks.add(start);
    start += seg.n;
  }
  for (const v of ticks) parts.push(`<text class="chart__tick" x="${f(X(v))}" y="${m.t + h + 16}" text-anchor="middle">${v}</text>`);
  parts.push(`<text class="chart__label" x="${f(m.l + w / 2)}" y="${height - 4}" text-anchor="middle">Reach</text>`);

  // Series: study curves under the visitor's.
  const order = ['study', 'study-alt', 'you-before', 'you'];
  for (const s of [...spec.series].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))) {
    for (const d of s.dots ?? []) {
      parts.push(`<circle class="chart__dot chart__dot--${s.kind}${d.open ? ' is-open' : ''}" cx="${f(X(d.x))}" cy="${f(Y(d.y))}" r="2.6"/>`);
    }
    for (const line of s.lines) {
      const pts = line.filter((p) => Number.isFinite(p.y));
      if (pts.length > 1) parts.push(`<polyline class="chart__line chart__line--${s.kind}" points="${pts.map((p) => `${f(X(p.x))},${f(Y(p.y))}`).join(' ')}"/>`);
      for (const p of pts) parts.push(`<circle class="chart__point chart__point--${s.kind}" cx="${f(X(p.x))}" cy="${f(Y(p.y))}" r="3.4"/>`);
    }
  }

  parts.push('</svg>');
  return parts.join('');
}
