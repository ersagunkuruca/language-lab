// Glider (examples/glider-page, G29a to G29e and G31a, GAME-3D-2026-12-11):
// a glider over hills, flown a tick at a time by the air's push on its
// four surfaces. Interpreted here: it glides down slowly with no key held,
// trades speed for height nose up until its wings meet the air past the
// stall angle and the nose drops, turns when it leans, crashes on the
// ground and starts over;
// flying through a ring counts it, landing on the pad after every ring
// wins, landing anywhere else crashes, and dusk ends the flight; a
// thermal carries it up, and the motes rise in the thermals.

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { infer } from "../src/lang/infer.ts";
import { loadProgram } from "../src/lang/load.ts";
import { makeRunner, type Value } from "../src/lang/run.ts";

const p = loadProgram(join(import.meta.dirname, "../examples/glider-page"));
const info = infer(p.code, p.pres.names, undefined, p.options);
const named = (n: string) => p.own.defs.find((d) => p.pres.names[d] === n)!;
const r = makeRunner(p.code, info, { print: () => {} });
const call = (f: string, ...xs: Value[]) => [...r.call(r.value(named(f)), ...xs)][0] as Value;
type Rec = { tag: string; fields: Value[] };
const start = r.value(named("start flight")) as Rec;
// The flight after a key goes down or comes up, and after n ticks.
const press = (f: Value, key: string) => call("pressed", f, key);
const lift = (f: Value, key: string) => call("released", f, key);
const ticks = (f: Value, n: number) => { for (let k = 0; k < n; k++) f = call("ticked", f); return f; };
// The glider's place, speed, heading, pitch and lean, and the angle its
// wings meet the air at (radians); its height over the ground. The glider
// is (place, velocity, attitude, spin, elevator, aileron), its attitude a
// quaternion (real, i, j, k).
const turned = (q: number[], v: number[]) => {
  const [w, x, y, z] = q, u = [x, y, z];
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const t = cross(u, v).map((c) => 2 * c), ut = cross(u, t);
  return v.map((c, i) => c + w * t[i] + ut[i]);
};
const nums = (v: Value) => (v as Rec).fields as number[];
const plane = (f: Value) => {
  const g = (f as Rec).fields[0] as Rec, [x, y, z] = nums(g.fields[0]), v = nums(g.fields[1]), q = nums(g.fields[2]);
  const nose = turned(q, [0, 0, 1]), roof = turned(q, [0, 1, 0]), wing = turned(q, [1, 0, 0]);
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return { x, y, z, speed: Math.hypot(...v), heading: Math.atan2(nose[0], nose[2]), pitch: Math.asin(nose[1]), lean: -Math.asin(wing[1]), angle: Math.atan2(-dot(v, roof), dot(v, nose)) };
};
const over = (f: Value) => { const g = plane(f); return g.y - (call("height", g.x, g.z) as number); };
const down = (f: Value) => (f as Rec).fields[3] as number;
const passed = (f: Value) => (f as Rec).fields[4] as number;
const ended = (f: Value) => (f as Rec).fields[6] as number;
// A flight with the glider put somewhere, flying level at a heading, as
// the page keeps one: (plane, keys, spare, down, passed, clock, ended,
// motes, level).
const g0 = (start.fields[0] as Rec), v0 = g0.fields[0] as Rec, q0 = g0.fields[2] as Rec;
const vec = (x: number, y: number, z: number): Value => ({ ...v0, fields: [x, y, z] });
const at = (x: number, y: number, z: number, heading: number, speed: number, rings: number, clock = 0): Value =>
  ({ ...start, fields: [{ ...g0, fields: [vec(x, y, z), vec(speed * Math.sin(heading), 0, speed * Math.cos(heading)), { ...q0, fields: [Math.cos(heading / 2), 0, Math.sin(heading / 2), 0] }, vec(0, 0, 0), g0.fields[4], 0] }, start.fields[1], 0, 0, rings, clock, 0, start.fields[7], start.fields[8]] });
const ground = (x: number, z: number) => call("height", x, z) as number;

test("glider: checked, and with no key held it glides down slowly and steadily", () => {
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const f = ticks(start, 600), g = ticks(start, 3600);
  const a = plane(start), b = plane(f);
  assert.equal(down(f), 0);
  // Ten seconds of glide: about 120 metres on; the small engine (G31c)
  // keeps it from coming down more than a few metres a minute.
  assert.ok(Math.hypot(b.x - a.x, b.z - a.z) > 100, `${b.z - a.z}`);
  assert.ok(a.y - b.y > -5 && a.y - b.y < 10, `${a.y - b.y}`);
  assert.ok(b.speed > 9 && b.speed < 16, `${b.speed}`);
  assert.ok(a.y - plane(g).y > 3 && a.y - plane(g).y < 30, `a minute: ${a.y - plane(g).y}`);
});

test("glider: a dive and a pull-up give back nearly all the height (G31c)", () => {
  const settled = ticks(start, 300), y0 = plane(settled).y;
  const dived = ticks(press(settled, "ArrowUp"), 180);
  assert.ok(plane(dived).y < y0 - 15 && plane(dived).speed > 20, `${plane(dived).y} ${plane(dived).speed}`);
  let f = press(lift(dived, "ArrowUp"), "ArrowDown"), top = -Infinity;
  for (let k = 0; k < 400; k++) { f = call("ticked", f); top = Math.max(top, plane(f).y); }
  assert.ok(top > y0 - 3, `${top} against ${y0}`);
});

test("glider: as a pilot's stick, up or W pushes the nose down and down or S pulls it up (G31e)", () => {
  for (const [key, sign] of [["w", -1], ["ArrowUp", -1], ["s", 1], ["ArrowDown", 1]] as const) {
    const f = ticks(press(start, key), 30);
    assert.ok(sign * (plane(f).pitch - plane(start).pitch) > 0.02, `${key}: ${plane(f).pitch}`);
  }
});

test("glider: nose up trades speed for height, then its wings stall and the nose drops (G31a)", () => {
  const up = ticks(press(start, "ArrowDown"), 90);
  assert.ok(plane(up).pitch > 0.15, `noses up: ${plane(up).pitch}`);
  assert.ok(plane(up).speed < plane(start).speed - 1.5, "and slows");
  // Held on, the wings meet the air past the stall angle (0.26), lift
  // little, and the nose falls through the horizon, though down (S) is still held.
  let f = up, most = 0, n = 0;
  while (plane(f).pitch > -0.1 && n < 600) { f = call("ticked", f); most = Math.max(most, plane(f).angle); n++; }
  assert.ok(most > 0.3, `stalled: ${most}`);
  assert.ok(plane(f).pitch < -0.1, `the nose drops: ${plane(f).pitch}`);
  const after = ticks(lift(f, "ArrowDown"), 180);
  assert.ok(plane(after).speed > 10, `the drop gives the speed back: ${plane(after).speed}`);
  assert.ok(Math.abs(plane(after).angle) < 0.2, `and the air flows smoothly again: ${plane(after).angle}`);
});

test("glider: leaning right turns it right", () => {
  // A second and a half of right: the ailerons lean it; let go, the wings'
  // tilt brings it slowly back level, and the lean turns it meanwhile.
  const leaning = ticks(press(start, "d"), 90);
  assert.ok(plane(leaning).lean > 0.3, `${plane(leaning).lean}`);
  const f = ticks(lift(leaning, "d"), 180);
  assert.ok(plane(f).heading > 0.5, `${plane(f).heading}`);
  assert.ok(plane(f).lean < plane(leaning).lean, "coming level");
  assert.ok(plane(f).x > plane(start).x, "toward +x, its right");
});

test("glider: diving into the ground crashes it, and it starts over", () => {
  let f = press(start, "w");
  let n = 0;
  while (down(f) === 0 && n < 3000) { f = call("ticked", f); n++; }
  assert.ok(down(f) > 0, "crashed");
  assert.ok(over(f) < 1, `${over(f)}`);
  const again = ticks(f, 91);
  assert.equal(down(again), 0);
  assert.deepEqual(plane(again).y, plane(start).y);
});

test("glider: the hills' mesh is a 129 by 129 grid of corners, two triangles a square", () => {
  const m = r.value(named("hills")) as Rec;
  const count = (l: Value) => { let k = 0; for (let c = l as Rec; c.fields.length; c = c.fields[1] as Rec) k++; return k; };
  assert.equal(count(m.fields[0]), 129 * 129);
  assert.equal(count(m.fields[1]), 128 * 128 * 6);
  // Each corner is drawn where the ground it stands for is: the grid is
  // 1,000 m square, its corners 7.8125 m apart (G31b halved the world but
  // left the drawn hills twice as wide, so the pad sank under them).
  for (const k of [0, 128, 129 * 64 + 64, 129 * 100 + 108, 129 * 129 - 1]) {
    const s = call("spot at", k) as Rec, [x, y, z] = s.fields as number[];
    assert.equal(x, (k % 129) * 7.8125 - 500, `x of ${k}`);
    assert.equal(z, Math.floor(k / 129) * 7.8125 - 500, `z of ${k}`);
    assert.ok(Math.abs(y - ground(x, z)) < 1e-3, `y of ${k}`);
  }
});

test("glider: the ground it touches is the ground drawn, and the hills shade the low sun (G29d1)", () => {
  const at = (x: number, z: number) => call("ground at", x, z) as number;
  // On a corner of the grid, the height there (as a Float32); between
  // corners, near it (the grid is 7.8125 m).
  for (const [x, z] of [[0, 0], [-500, -500], [500, 500], [-187.5, 62.5], [125, 171.875]]) assert.ok(Math.abs(at(x, z) - ground(x, z)) < 1e-3, `${x}, ${z}`);
  for (const [x, z] of [[3.5, 1.5], [135, 165], [-195, 55], [215.5, -148]]) assert.ok(Math.abs(at(x, z) - ground(x, z)) < 0.75, `${x}, ${z}`);
  // Along a square's edge, a straight line between its corners.
  const a = at(0, 0), b = at(7.8125, 0);
  assert.ok(Math.abs(at(3.90625, 0) - (a + b) / 2) < 1e-9);
  // The sun is low, toward −x and −z, behind the glider as it sets
  // off: a hill's far side from it is in shadow, its own side and the
  // top are not.
  assert.equal(call("in sun", 130, ground(130, 170), 170), 1, "the top of the big hill");
  assert.equal(call("in sun", 200, ground(200, 280), 280), 0, "behind the big hill");
  assert.equal(call("in sun", 130, ground(130, 75), 75), 1, "its sunny side");
});

test("glider: the land is rough at every scale, but level around the pad (G31f)", () => {
  // The pad's ground is flat to its ends and a little past them.
  const level = ground(350, 390);
  for (const a of [-80, -40, 0, 50, 80]) for (const c of [-12, 0, 12])
    assert.ok(Math.abs(ground(350 + Math.sin(0.14) * a + Math.cos(0.14) * c, 390 + Math.cos(0.14) * a - Math.sin(0.14) * c) - level) < 1e-9, `${a}, ${c}`);
  // Away from it, the ground changes over a few metres as well as over
  // a hundred: a small bump's worth between points 10 m apart.
  let small = 0;
  for (let x = -400; x < 0; x += 37) for (let z = -400; z < 0; z += 41) small = Math.max(small, Math.abs(ground(x + 10, z) - 2 * ground(x + 5, z) + ground(x, z)));
  assert.ok(small > 0.1, `${small}`);
});

test("glider: flying through the next ring counts it; going round it doesn't", () => {
  // The first ring's middle is (0, 65, -200), facing north (+z), 12 m round.
  assert.equal(passed(ticks(at(0, 65, -202, 0, 14, 0), 20)), 1);
  assert.equal(passed(ticks(at(0, 65 + 15, -202, 0, 14, 0), 20)), 0, "over its rim");
  assert.equal(passed(ticks(at(75, 92.5, -52, 0.46, 14, 2), 20)), 2, "not the next ring");
});

test("glider: every ring flown and down on the pad, slow and level, wins", () => {
  // The pad is at (350, 390), running at heading 0.14, 160 m long.
  const f = ticks(at(350, ground(350, 385) + 0.5, 385, 0.14, 17, 4), 60);
  assert.equal(ended(f), 1);
  assert.equal(down(f), 0);
  const later = ticks(f, 60);
  assert.deepEqual(later, f, "a landed flight stays as it ended");
});

test("glider: down anywhere else, or before every ring, crashes", () => {
  assert.ok(down(ticks(at(150, ground(150, -100) + 0.3, -100, 0, 13, 4), 60)) > 0, "off the pad");
  assert.ok(down(ticks(at(350 + 0.14 * 90, ground(362.6, 480) + 0.3, 480, 0.14, 13, 4), 60)) > 0, "past its end");
  assert.ok(down(ticks(at(350, ground(350, 385) + 0.5, 385, 0.14, 13, 3), 60)) > 0, "a ring missed");
  assert.ok(down(ticks(at(350, ground(350, 385) + 0.5, 385, 0.14, 24, 4), 60)) > 0, "too fast");
});

test("glider: dusk ends a flight still in the air", () => {
  const f = ticks(at(0, 87, -350, 0, 14, 0, 14400 - 5), 10);
  assert.equal(ended(f), 2);
  assert.match(call("status", f) as string, /Dusk fell/);
});

test("glider: a thermal carries it up, still air doesn't", () => {
  // The first thermal rises at (45, -125), 3.2 m/s at its middle, 50 m round, to 140 m.
  assert.ok(Math.abs((call("air", { ...v0, fields: [45, 75, -125] }) as number) - 3.2) < 1e-9);
  assert.equal(call("air", { ...v0, fields: [45, 150, -125] }), 0, "above the thermals' top");
  assert.equal(call("air", { ...v0, fields: [-350, 75, 350] }), 0, "away from every thermal");
  // Circling round the thermal's middle for twenty seconds, held at a lean
  // of about 0.5 and near 11 m/s, as a pilot would.
  let f = at(45 - 22, 75, -125, 0, 12, 1);
  const keys = new Set<string>();
  const hold = (key: string, on: boolean) => { if (on && !keys.has(key)) { f = press(f, key); keys.add(key); } else if (!on && keys.has(key)) { f = lift(f, key); keys.delete(key); } };
  for (let k = 0; k < 1200; k++) {
    const g = plane(f);
    hold("d", g.lean < 0.45); hold("a", g.lean > 0.55); hold("s", g.speed > 11.5); hold("w", g.speed < 9.5);
    f = call("ticked", f);
  }
  assert.ok(plane(f).y > 75 + 10, `${plane(f).y}`);
  assert.equal(down(f), 0);
});

test("glider: the motes rise in their thermals and start again at the foot", () => {
  const items = (l: Value) => { const out: Rec[] = []; for (let c = l as Rec; c.fields.length; c = c.fields[1] as Rec) out.push(c.fields[0] as Rec); return out; };
  // A Float32 as the evaluator holds it: its number in a box.
  const num = (v: Value) => (typeof v === "number" ? v : (v as Rec).fields[0] as number);
  const before = items(start.fields[7]), after = items((ticks(start, 60) as Rec).fields[7]);
  assert.equal(before.length, 240);
  let up = 0, again = 0;
  before.forEach((m, i) => { const a = num(m.fields[2]), b = num(after[i].fields[2]); if (b > a) up++; else if (b < 20) again++; });
  assert.ok(up > 200, `${up}`);
  assert.equal(up + again, 240);
});

test("glider: its shadow lies on the ground along the low sun, and fades high up (G29d2)", () => {
  const nose = { ...v0, fields: [0, 0, 1.3] };
  const vec = (v: Value) => (v as Rec).fields as number[];
  const [sx, sy, sz] = vec(r.value(named("sun")));
  for (const over of [1, 10, 30, 60, 100]) {
    const glider = (at(0, ground(0, -350) + over, -350, 0.3, 14, 0) as Rec).fields[0];
    const c = call("camera of", glider);
    const placed = call("shadow corner", c, glider, nose) as Rec, shade = (placed.fields[1] as Rec).fields as number[];
    // The nose, carried down along the sun to the ground, 1.5 m above it.
    const [qx, qy, qz] = vec(call("plus", (glider as Rec).fields[0], call("scaled", call("forward", glider), 1.3)));
    const t = (qy - ground(qx, qz)) / sy, x = qx - sx * t, z = qz - sz * t;
    const want = (call("clip of", c, { ...v0, fields: [x, ground(x, z) + 1.5, z] }) as Rec).fields as number[];
    ((placed.fields[0] as Rec).fields as number[]).forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-6 * Math.max(1, Math.abs(want[i])), `${over} m: ${v} ${want[i]}`));
    // Seen near the ground and fading out higher; none right at the ground
    // (the glider hides it) or high up.
    if (over === 1 || over === 100) assert.equal(shade[0], 0, `${over} m`);
    else assert.ok(shade[0] > 0 && shade[0] < 1, `${over} m: ${shade[0]}`);
  }
});

test("glider: three courses, each harder: lower starts, weaker air, a ring low in a valley (G29e)", () => {
  const course = (level: number) => call("course start", level) as Rec;
  const height0 = (level: number) => plane(course(level)).y;
  assert.deepEqual([0, 1, 2].map(height0), [80, 72.5, 70]);
  assert.deepEqual([0, 1, 2].map((l) => course(l).fields[8]), [0, 1, 2]);
  // The second course's thermals lift 85% as much; the third's as the first's.
  const climb = (level: number) => { const f = { ...course(level), fields: [...course(level).fields] }; const g = f.fields[0] as Rec; f.fields[0] = { ...g, fields: [{ ...v0, fields: [45, 60, -125] }, ...g.fields.slice(1)] }; return plane(ticks(f, 60)).y; };
  const still = (level: number) => { const f = { ...course(level), fields: [...course(level).fields] }; const g = f.fields[0] as Rec; f.fields[0] = { ...g, fields: [{ ...v0, fields: [-450, 60, -125] }, ...g.fields.slice(1)] }; return plane(ticks(f, 60)).y; };
  const lift = [0, 1, 2].map((l) => climb(l) - still(l));
  assert.ok(Math.abs(lift[1] / lift[0] - 0.85) < 0.05 && Math.abs(lift[2] - lift[0]) < 1e-9, String(lift));
  // The third course's first ring sits in the valley between the two
  // southern hills, lower than both of them.
  const rings = (level: number) => { const o: Rec[] = []; for (let c = call("rings of", level) as Rec; c.fields.length; c = c.fields[1] as Rec) o.push(c.fields[0] as Rec); return o; };
  const [vx, vy, vz] = (rings(2)[0].fields[0] as Rec).fields as number[];
  assert.ok(vy < ground(-60, -210) && vy < ground(210, -150) && vy > ground(vx, vz) + 15, `${vy}`);
  assert.equal(rings(0).length, 4);
  assert.match(call("status", course(2)) as string, /^Course 3 · ring 1 of 4/);
});
