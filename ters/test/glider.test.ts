// Glider (examples/glider-page, G29a to G29e, GAME-3D-2026-12-11): a paper
// glider over hills, flown a tick at a time. Interpreted here: it glides
// down slowly with no key held, trades speed for height nose up and
// stalls, turns when it leans, crashes on the ground and starts over;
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
// The glider's place, speed, heading and pitch; its height over the ground.
const plane = (f: Value) => { const g = (f as Rec).fields[0] as Rec, at = g.fields[0] as Rec; return { x: at.fields[0] as number, y: at.fields[1] as number, z: at.fields[2] as number, speed: g.fields[1] as number, heading: g.fields[2] as number, pitch: g.fields[3] as number }; };
const over = (f: Value) => { const g = plane(f); return g.y - (call("height", g.x, g.z) as number); };
const down = (f: Value) => (f as Rec).fields[3] as number;
const passed = (f: Value) => (f as Rec).fields[4] as number;
const ended = (f: Value) => (f as Rec).fields[6] as number;
// A flight with the glider put somewhere, as the page keeps one:
// (plane, keys, spare, down, passed, clock, ended).
const g0 = (start.fields[0] as Rec), v0 = g0.fields[0] as Rec;
const at = (x: number, y: number, z: number, heading: number, speed: number, rings: number, clock = 0): Value =>
  ({ ...start, fields: [{ ...g0, fields: [{ ...v0, fields: [x, y, z] }, speed, heading, g0.fields[3], 0] }, start.fields[1], 0, 0, rings, clock, 0, start.fields[7], start.fields[8]] });
const ground = (x: number, z: number) => call("height", x, z) as number;

test("glider: checked, and with no key held it glides down slowly and steadily", () => {
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const f = ticks(start, 600);
  const a = plane(start), b = plane(f);
  assert.equal(down(f), 0);
  // Ten seconds of glide: about 130 metres on, a few metres down.
  assert.ok(Math.hypot(b.x - a.x, b.z - a.z) > 100, `${b.z - a.z}`);
  assert.ok(a.y - b.y > 3 && a.y - b.y < 25, `${a.y - b.y}`);
  assert.ok(b.speed > 10 && b.speed < 16, `${b.speed}`);
});

test("glider: nose up trades speed for height, then it stalls and the nose drops", () => {
  const up = ticks(press(start, "ArrowUp"), 120);
  assert.ok(plane(up).y > plane(start).y, "climbs at first");
  assert.ok(plane(up).speed < plane(start).speed, "and slows");
  const stalled = ticks(up, 240);
  assert.ok(plane(stalled).speed < 7, `${plane(stalled).speed}`);
  const after = ticks(lift(stalled, "ArrowUp"), 240);
  assert.ok(plane(after).speed > 9, "the drop gives the speed back");
});

test("glider: leaning right turns it right", () => {
  const f = ticks(press(start, "d"), 180);
  assert.ok(plane(f).heading > 0.3, `${plane(f).heading}`);
  assert.ok(plane(f).x > plane(start).x, "toward +x, its right");
});

test("glider: diving into the ground crashes it, and it starts over", () => {
  let f = press(start, "s");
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
});

test("glider: the ground it touches is the ground drawn, and the hills shade the low sun (G29d1)", () => {
  const at = (x: number, z: number) => call("ground at", x, z) as number;
  // On a corner of the grid, the height there (as a Float32); between
  // corners, near it (the grid is 15.625 m).
  for (const [x, z] of [[0, 0], [-1000, -1000], [1000, 1000], [-375, 125], [250, 343.75]]) assert.ok(Math.abs(at(x, z) - ground(x, z)) < 1e-3, `${x}, ${z}`);
  for (const [x, z] of [[7, 3], [270, 330], [-390, 110], [431, -296]]) assert.ok(Math.abs(at(x, z) - ground(x, z)) < 1.5, `${x}, ${z}`);
  // Along a square's edge, a straight line between its corners.
  const a = at(0, 0), b = at(15.625, 0);
  assert.ok(Math.abs(at(7.8125, 0) - (a + b) / 2) < 1e-9);
  // The sun is low, toward −x and −z, behind the glider as it sets
  // off: a hill's far side from it is in shadow, its own side and the
  // top are not.
  assert.equal(call("in sun", 260, ground(260, 340), 340), 1, "the top of the big hill");
  assert.equal(call("in sun", 400, ground(400, 560), 560), 0, "behind the big hill");
  assert.equal(call("in sun", 260, ground(260, 150), 150), 1, "its sunny side");
});

test("glider: flying through the next ring counts it; going round it doesn't", () => {
  // The first ring's middle is (0, 130, -400), facing north (+z).
  assert.equal(passed(ticks(at(0, 130, -402, 0, 14, 0), 20)), 1);
  assert.equal(passed(ticks(at(0, 130 + 20, -402, 0, 14, 0), 20)), 0, "over its rim");
  assert.equal(passed(ticks(at(0, 185, -102, 0.46, 14, 2), 20)), 2, "not the next ring");
});

test("glider: every ring flown and down on the pad, slow and level, wins", () => {
  // The pad is at (700, 780), running at heading 0.14.
  const f = ticks(at(700, ground(700, 770) + 0.8, 770, 0.14, 13, 4), 60);
  assert.equal(ended(f), 1);
  assert.equal(down(f), 0);
  const later = ticks(f, 60);
  assert.deepEqual(later, f, "a landed flight stays as it ended");
});

test("glider: down anywhere else, or before every ring, crashes", () => {
  assert.ok(down(ticks(at(300, ground(300, -200) + 0.3, -200, 0, 13, 4), 60)) > 0, "off the pad");
  assert.ok(down(ticks(at(700, ground(700, 770) + 0.8, 770, 0.14, 13, 3), 60)) > 0, "a ring missed");
  assert.ok(down(ticks(at(700, ground(700, 770) + 0.8, 770, 0.14, 22, 4), 60)) > 0, "too fast");
});

test("glider: dusk ends a flight still in the air", () => {
  const f = ticks(at(0, 175, -700, 0, 14, 0, 14400 - 5), 10);
  assert.equal(ended(f), 2);
  assert.match(call("status", f) as string, /Dusk fell/);
});

test("glider: a thermal carries it up, still air doesn't", () => {
  // The first thermal rises at (90, -250), 3.2 m/s at its middle.
  assert.ok(Math.abs((call("air", { ...v0, fields: [90, 150, -250] }) as number) - 3.2) < 1e-9);
  assert.equal(call("air", { ...v0, fields: [90, 300, -250] }), 0, "above the thermals' top");
  assert.equal(call("air", { ...v0, fields: [-700, 150, 700] }), 0, "away from every thermal");
  // Leaning into a turn round the thermal's middle for twenty seconds.
  const f = ticks(press(at(90 - 30, 150, -250, 0, 12, 1), "d"), 1200);
  assert.ok(plane(f).y > 150 + 10, `${plane(f).y}`);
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
  for (const over of [1, 10, 30, 80, 200]) {
    const glider = (at(0, ground(0, -700) + over, -700, 0.3, 14, 0) as Rec).fields[0];
    const c = call("camera of", glider);
    const placed = call("shadow corner", c, glider, nose) as Rec, shade = (placed.fields[1] as Rec).fields as number[];
    // The nose, carried down along the sun to the ground, 1.5 m above it.
    const [qx, qy, qz] = vec(call("plus", (glider as Rec).fields[0], call("scaled", call("forward", glider), 1.3)));
    const t = (qy - ground(qx, qz)) / sy, x = qx - sx * t, z = qz - sz * t;
    const want = (call("clip of", c, { ...v0, fields: [x, ground(x, z) + 1.5, z] }) as Rec).fields as number[];
    ((placed.fields[0] as Rec).fields as number[]).forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-6 * Math.max(1, Math.abs(want[i])), `${over} m: ${v} ${want[i]}`));
    // Seen near the ground and fading out higher; none right at the ground
    // (the glider hides it) or high up.
    if (over === 1 || over === 200) assert.equal(shade[0], 0, `${over} m`);
    else assert.ok(shade[0] > 0 && shade[0] < 1, `${over} m: ${shade[0]}`);
  }
});

test("glider: three courses, each harder: lower starts, weaker air, a ring low in a valley (G29e)", () => {
  const course = (level: number) => call("course start", level) as Rec;
  const height0 = (level: number) => plane(course(level)).y;
  assert.deepEqual([0, 1, 2].map(height0), [160, 145, 140]);
  assert.deepEqual([0, 1, 2].map((l) => course(l).fields[8]), [0, 1, 2]);
  // The second course's thermals lift 85% as much; the third's as the first's.
  const climb = (level: number) => { const f = { ...course(level), fields: [...course(level).fields] }; const g = f.fields[0] as Rec; f.fields[0] = { ...g, fields: [{ ...v0, fields: [90, 120, -250] }, ...g.fields.slice(1)] }; return plane(ticks(f, 60)).y; };
  const still = (level: number) => { const f = { ...course(level), fields: [...course(level).fields] }; const g = f.fields[0] as Rec; f.fields[0] = { ...g, fields: [{ ...v0, fields: [-900, 120, -250] }, ...g.fields.slice(1)] }; return plane(ticks(f, 60)).y; };
  const lift = [0, 1, 2].map((l) => climb(l) - still(l));
  assert.ok(Math.abs(lift[1] / lift[0] - 0.85) < 0.05 && Math.abs(lift[2] - lift[0]) < 1e-9, String(lift));
  // The third course's first ring sits in the valley between the two
  // southern hills, lower than both of them.
  const rings = (level: number) => { const o: Rec[] = []; for (let c = call("rings of", level) as Rec; c.fields.length; c = c.fields[1] as Rec) o.push(c.fields[0] as Rec); return o; };
  const [vx, vy, vz] = (rings(2)[0].fields[0] as Rec).fields as number[];
  assert.ok(vy < ground(-120, -420) && vy < ground(420, -300) && vy > ground(vx, vz) + 30, `${vy}`);
  assert.equal(rings(0).length, 4);
  assert.match(call("status", course(2)) as string, /^Course 3 · ring 1 of 4/);
});
