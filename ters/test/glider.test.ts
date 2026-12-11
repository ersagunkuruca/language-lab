// Glider (examples/glider-page, G29a, GAME-3D-2026-12-11): a paper glider
// over hills, flown a tick at a time. Interpreted here: it glides down
// slowly with no key held, trades speed for height nose up and stalls,
// turns when it leans, crashes on the ground and starts over, and the
// frame draws the hills and the glider.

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

test("glider: the hills' mesh is a 65 by 65 grid of corners, two triangles a square", () => {
  const m = r.value(named("hills")) as Rec;
  const count = (l: Value) => { let k = 0; for (let c = l as Rec; c.fields.length; c = c.fields[1] as Rec) k++; return k; };
  assert.equal(count(m.fields[0]), 65 * 65);
  assert.equal(count(m.fields[1]), 64 * 64 * 6);
});
