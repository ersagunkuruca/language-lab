// The liquid to stir (examples/liquid-page, G33b): a small block of it
// interpreted, falling and spreading in the tank, then dragged by the hand;
// and its page as shipped, whose decisions file holds its two maps on the
// GPU, keeping the grains there from step to step.

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { infer } from "../src/lang/infer.ts";
import { loadProgram } from "../src/lang/load.ts";
import { makeRunner, type Value } from "../src/lang/run.ts";
import { lowerCore } from "../../compiler/src/core-js.ts";
import { gpuMaps } from "../../compiler/src/gpu-maps.ts";
import { keptOnGpu } from "../../compiler/src/gpu-resident.ts";
import { checkedForRun } from "../../editor/coreMain.ts";
import { heldOfFolder } from "../../editor/examplesPlugin.ts";
import { placed } from "../../editor/heldPlaces.ts";

const p = loadProgram(join(import.meta.dirname, "../examples/liquid-page"));
const info = infer(p.code, p.pres.names, undefined, p.options);
const named = (n: string) => p.own.defs.find((d) => p.pres.names[d] === n)!;
const r = makeRunner(p.code, info, { print: () => {} });
const call = (f: string, ...xs: Value[]) => [...r.call(r.value(named(f)), ...xs)][0] as Value;
type Data = { tag: string; fields: Value[] };
// A Float32 as the evaluator holds it: its number in a box.
const num = (v: Value) => (typeof v === "number" ? v : (v as Data).fields[0] as number);
// A tank of the smallest size with a block of 8 by 8 grains in it.
const start = call("start tank", 1) as Data, cons = (start.fields[0] as Data).tag;
let end = start.fields[0] as Data;
while (end.fields.length) end = end.fields[1] as Data;
const block = Array.from({ length: 64 }, (_, i) => call("started", i, 8, 8)).reduceRight((t: Value, g) => ({ tag: cons, fields: [g, t] }), end);
const tank: Data = { tag: start.tag, fields: [block, ...start.fields.slice(1)] };
const grains = (t: Value) => { const out: { x: number; y: number; vx: number }[] = []; for (let c = (t as Data).fields[0] as Data; c.fields.length; c = c.fields[1] as Data) { const g = (c.fields[0] as Data).fields.map(num); out.push({ x: g[0], y: g[1], vx: g[2] }); } return out; };
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

test("liquid: a block sinks and spreads, stays in the tank, and no two grains meet", () => {
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const was = grains(tank), now = grains(call("run", tank, 160));
  assert.equal(now.length, 64);
  for (const g of now) assert.ok(g.x >= 0 && g.x <= 85.34 && g.y >= 0 && g.y <= 48, `a grain at ${g.x}, ${g.y}`);
  assert.ok(mean(now.map((g) => g.y)) < mean(was.map((g) => g.y)) - 0.5, "it sank");
  assert.ok(Math.max(...now.map((g) => g.x)) > Math.max(...was.map((g) => g.x)) + 1, "it spread");
  for (const a of now) for (const b of now) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 0.05, "two grains met");
});

test("liquid: the hand drags the grains near it the way it goes", () => {
  // In at the block's middle, then ten pixels to the right.
  const stirred = call("moved", call("touched", tank, 50, 490), 60, 490);
  const pulled = mean(grains(call("run", stirred, 8)).map((g) => g.vx)), left = mean(grains(call("run", tank, 8)).map((g) => g.vx));
  assert.ok(pulled > left + 0.01, `${pulled} dragged, ${left} let be`);
});

test("liquid: as shipped, its two maps are held on the GPU and its grains stay there between steps", () => {
  const main = named("main"), held = Object.entries(heldOfFolder("liquid-page") ?? {});
  assert.equal(held.length, 2);
  try {
    const c = checkedForRun(p.code, p.pres.names, main, placed(held)), ir = lowerCore(c.code, c.info, c.names, [main]);
    const { resident } = keptOnGpu(ir, gpuMaps(ir));
    assert.deepEqual(resident.fields.map((f) => `${f.type}'s ${f.field}`), ["Tank's grains"]);
    assert.equal(resident.sites.length, 2);
  } finally { placed(); }
});
