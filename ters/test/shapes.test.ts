// Shapes in a box (examples/shapes-page, G28a): circles and bars falling
// into a box, solved by sequential impulses (RIGID-BODIES.md). Interpreted
// here: the pile settling, bars stacked, the pointer sweeping the pile and
// a fast shape stopped on the floor. These were rain-page's hail tests
// (G19a to G19d) until the rain split (G28).

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { infer } from "../src/lang/infer.ts";
import { loadProgram } from "../src/lang/load.ts";
import { makeRunner, type Value } from "../src/lang/run.ts";
import { evaluatorCall } from "../src/lang/html.ts";
import { rasterize } from "../src/lang/raster.ts";

const p = loadProgram(join(import.meta.dirname, "../examples/shapes-page"));
const info = infer(p.code, p.pres.names, undefined, p.options);
const named = (n: string) => p.own.defs.find((d) => p.pres.names[d] === n)!;
const r = makeRunner(p.code, info, { print: () => {} });
const call = (f: string, ...xs: Value[]) => [...r.call(r.value(named(f)), ...xs)][0] as Value;
type Rec = { fields: Value[] };
type Data = { tag: string; fields: Value[] };
// A Float32 as the evaluator holds it: its number in a box.
const num = (v: Value) => (typeof v === "number" ? v : (v as Rec).fields[0] as number);
const items = (l: Value) => { const out: Rec[] = []; for (let c = l as Rec; c.fields.length; c = c.fields[1] as Rec) out.push(c.fields[0] as Rec); return out; };
const flag = (v: Value) => (v as Data).tag === "std.bool.true";
const truth = (b: boolean) => ({ tag: b ? "std.bool.true" : "std.bool.false", fields: [] });
// A shape as the pile keeps it: (id, x, y, angle, vx, vy, spin, radius, bar).
const shapes = (h: Value) => items((h as Rec).fields[0]).map((s) => ({ id: num(s.fields[0]), x: num(s.fields[1]), y: num(s.fields[2]), angle: num(s.fields[3]), v: Math.hypot(num(s.fields[4]), num(s.fields[5])), r: num(s.fields[7]), bar: flag(s.fields[8]) }));
const none = r.value(named("no shapes")) as Data, shape = r.value(named("no shape")) as Data;
// The pointer up, as the pile keeps it before it is ever put down.
const off = none.fields[3] as Data;
const floor = 0.05, width = 640 / 480;
// A pile of the shapes given and nothing pushed yet; a list made as the
// program makes them.
const list = (xs: Value[]): Value => xs.reduceRight((t: Value, x) => ({ tag: ((settled as Data).fields[0] as Data).tag, fields: [x, t] }), { tag: (none.fields[0] as Data).tag, fields: [] });
const pileOf = (xs: Value[]): Value => ({ tag: none.tag, fields: [list(xs), none.fields[1], 1, off] });
// How far a shape reaches below its middle, as it is turned.
const lowest = (s: ReturnType<typeof shapes>[number]) => (s.bar ? s.y - s.r * (Math.abs(Math.sin(s.angle)) + 0.5 * Math.abs(Math.cos(s.angle))) : s.y - s.r);

// The pile after the ticks from..to with the pointer up.
const run = (h: Value, from: number, to: number) => { for (let tick = from; tick < to; tick++) h = call("pile ticked", h, tick, off); return h; };
// The pile after n ticks with no new shape coming (ticks 1 to 29 again
// and again, between two new ones), the pointer at each tick as given.
const quiet = (h: Value, n: number, hand: (k: number) => Value = () => off) => { for (let k = 0; k < n; k++) h = call("pile ticked", h, 1 + (k % 29), hand(k)); return h; };
const settled = run(none, 0, 1200);

test("shapes: checked, a shape every half second, settled on the floor, inside the box", () => {
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const pile = shapes(settled);
  assert.equal(pile.length, 40);
  assert.ok(pile.some((s) => s.bar) && pile.some((s) => !s.bar));
  for (const s of pile) {
    assert.ok(lowest(s) > floor - 0.006, `a shape ${(floor - lowest(s)).toFixed(4)} into the floor`);
    assert.ok(s.x > -0.01 && s.x < width + 0.01, `a shape at ${s.x}`);
  }
  // Discs deep in each other only by the solver's slop and a little more.
  for (const a of pile) for (const b of pile) if (a.id < b.id && !a.bar && !b.bar) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > a.r + b.r - 0.006, "two discs deep in each other");
  // Those that came more than four seconds ago lie still, but for the
  // jostle of new ones landing on the pile.
  const old = pile.filter((s) => s.id < 1200 - 240);
  assert.ok(old.reduce((t, s) => t + s.v, 0) / old.length < 0.05, "the old shapes still moving");
  for (const s of old) assert.ok(s.v < 0.3, `shape ${s.id} moves ${s.v.toFixed(3)}`);
  // And the picture: the dark box with coloured shapes in it.
  const img = rasterize(call("frame of", { tag: (r.value(named("start box")) as Data).tag, fields: [settled, off, 0, 1200] }), 64, 48, evaluatorCall);
  let coloured = 0;
  for (let i = 0; i < img.rgba.length; i += 4) if (Math.max(img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]) > 120) coloured++;
  assert.ok(coloured > 64 * 48 * 0.05, `${coloured} coloured of ${64 * 48}`);
});

// The pile of the first twenty seconds taken on to just before its first
// shapes are forty seconds old (2,400 ticks), and over it: the ticks
// between are left out, since a full pile's cost the test four minutes
// (I9056).
test("shapes: a shape stays forty seconds, then is gone", () => {
  const ids = (h: Value) => new Set(shapes(h).map((s) => s.id));
  const near = run(settled, 2390, 2399), before = ids(near);
  assert.ok(before.has(0) && before.has(30), "the first shapes gone before forty seconds");
  const after = ids(run(near, 2399, 2440));
  assert.ok(!after.has(0) && !after.has(30), "the first shapes still there");
  assert.ok(after.has(60) && after.has(1170) && after.has(2400), "a younger shape gone");
});

test("shapes: five bars stacked on the floor stand level (G19b)", () => {
  // Five bars 0.08 long and 0.04 thick, each laid on the one below, a
  // little to one side and the other; ticks between two new shapes.
  const bar = (k: number) => ({ tag: shape.tag, fields: [k + 1, 0.6 + 0.004 * (k % 2), floor + 0.0201 + 0.0401 * k, 0, 0, 0, 0, 0.04, truth(true)] });
  const stack = shapes(quiet(pileOf([0, 1, 2, 3, 4].map(bar)), 240));
  assert.equal(stack.length, 5);
  stack.forEach((s, k) => {
    assert.ok(Math.abs(s.x - 0.6) < 0.01, `bar ${k} slid to ${s.x}`);
    assert.ok(Math.abs(s.angle) < 0.1, `bar ${k} turned ${s.angle}`);
    assert.ok(s.v < 0.05, `bar ${k} moves ${s.v}`);
    if (k) assert.ok(Math.abs(s.y - stack[k - 1].y - s.r) < 0.004, `bar ${k} ${s.y - stack[k - 1].y} above the one below, ${s.r} thick`);
  });
});

test("shapes: the pointer pushes a row along the floor, and the shapes come to rest again (G19c)", () => {
  // Six discs in a row on the floor at the right, settled.
  const disc = (k: number) => ({ tag: shape.tag, fields: [k + 1, 0.8 + 0.07 * k, floor + 0.03, 0, 0, 0, 0, 0.03, truth(false)] });
  const row = quiet(pileOf([0, 1, 2, 3, 4, 5].map(disc)), 60);
  const before = shapes(row);
  assert.equal(before.length, 6);
  // The pointer at x, y in box heights (it keeps x as a share of the width).
  const f32 = (n: number): Value => ({ tag: (off.fields[1] as Data).tag, fields: [Math.fround(n)] });
  const hand = (x: number, y: number): Value => ({ tag: off.tag, fields: [truth(true), f32(x / width), f32(y)] });
  // Put down at 0.6 low over the floor and drawn right 0.3 box heights,
  // 0.6 a second; then lifted.
  const pushed = shapes(quiet(row, 30, (k) => hand(0.6 + 0.01 * k, floor + 0.04)));
  const mean = (xs: { x: number }[]) => xs.reduce((t, s) => t + s.x, 0) / xs.length;
  assert.ok(mean(pushed) > mean(before) + 0.02, `the row moved from ${mean(before).toFixed(3)} to ${mean(pushed).toFixed(3)}`);
  const rest = shapes(quiet(quiet(row, 30, (k) => hand(0.6 + 0.01 * k, floor + 0.04)), 240));
  for (const s of rest) {
    assert.ok(lowest(s) > floor - 0.006, `a disc ${(floor - lowest(s)).toFixed(4)} into the floor`);
    assert.ok(s.v < 0.05, `a disc still moves ${s.v.toFixed(3)}`);
  }
});

test("shapes: a shape shot at the floor ten times as fast as they fall stops on it, not in it, bounces and comes to rest (G19d)", () => {
  for (const bar of [false, true]) {
    // At 6 box heights a second, a tenth of one a tick: more than three
    // times its size, so a shape found touching only once it overlaps
    // would be far into the floor first.
    const s = { tag: shape.tag, fields: [7, 0.6, 0.3, 0.3, 0, -6.0, 0, 0.03, truth(bar)] };
    let h = pileOf([s]), deepest = 0, highest = 0, last = shapes(h)[0];
    for (let k = 0; k < 300; k++) {
      h = call("pile ticked", h, 1 + (k % 29), off);
      last = shapes(h)[0];
      deepest = Math.max(deepest, floor - lowest(last));
      if (k > 10) highest = Math.max(highest, last.y);
    }
    assert.ok(deepest < 0.003, `a ${bar ? "bar" : "disc"} ${deepest.toFixed(4)} into the floor`);
    assert.ok(highest > 0.3, `a ${bar ? "bar" : "disc"} bounced only to ${highest.toFixed(3)}`);
    assert.ok(last.y < floor + 0.06 && last.v < 0.1, `a ${bar ? "bar" : "disc"} at ${last.y}, moving ${last.v}`);
  }
});

test("shapes: the first shape bounces off the floor (the floor's touch is found before they meet, and its bounce is given after the passes)", () => {
  // Shape 0 comes at tick 0 and meets the floor near tick 47.
  let h: Value = none, met = -1, up = 0;
  for (let tick = 0; tick < 80; tick++) {
    h = call("pile ticked", h, tick, off);
    const s = shapes(h).find((s) => s.id === 0)!;
    const vy = num((items((h as Rec).fields[0]).find((x) => num(x.fields[0]) === 0)!).fields[5]);
    if (met < 0 && lowest(s) < floor + 0.02) met = tick;
    if (met >= 0) up = Math.max(up, vy);
  }
  assert.ok(met > 0, "the first shape never came near the floor");
  assert.ok(up > 0.3, `the first shape left the floor at ${up.toFixed(3)} a second`);
});
