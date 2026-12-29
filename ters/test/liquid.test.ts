// The marbling bath (examples/liquid-page, G33b, G37): a small block of its
// grains interpreted, spreading and carried by the currents, then combed and
// dyed by the hand; how a grain keeps its dye or takes another's; and its page as shipped, whose decisions file holds its two maps on the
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
// The smallest bath with a block of 8 by 8 grains in it, in its lower left.
const start = call("start tank", 1) as Data, cons = (start.fields[0] as Data).tag;
let end = start.fields[0] as Data;
while (end.fields.length) end = end.fields[1] as Data;
const listed = (gs: Value[]) => gs.reduceRight((t: Value, g) => ({ tag: cons, fields: [g, t] }), end);
const block = Array.from({ length: 64 }, (_, i) => call("started", i, 8, 8));
const bath = (gs: Value[]): Data => ({ tag: start.tag, fields: [listed(gs), ...start.fields.slice(1)] });
const tank = bath(block);
const grains = (t: Value) => { const out: { x: number; y: number; vx: number; dye: number }[] = []; for (let c = (t as Data).fields[0] as Data; c.fields.length; c = c.fields[1] as Data) { const g = (c.fields[0] as Data).fields.map(num); out.push({ x: g[0], y: g[1], vx: g[2], dye: g[6] }); } return out; };
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

test("liquid: a block spreads and is carried by the currents, stays in the bath, and no two grains meet", () => {
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const was = grains(tank), now = grains(call("run", tank, 160));
  assert.equal(now.length, 64);
  for (const g of now) assert.ok(g.x >= 0 && g.x <= 60.01 && g.y >= 0 && g.y <= 33.96, `a grain at ${g.x}, ${g.y}`);
  const wide = (gs: { x: number }[]) => Math.max(...gs.map((g) => g.x)) - Math.min(...gs.map((g) => g.x));
  assert.ok(wide(now) > wide(was) + 1, "it spread");
  for (const a of now) for (const b of now) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 0.05, "two grains met");
  // One grain far from any other goes where the currents take it.
  const alone = grains(call("run", bath([call("started", 60 * 8 + 15, 60, 34)]), 160))[0];
  assert.ok(Math.hypot(alone.x - 15.5, alone.y - 8.5) > 0.3, `it went to ${alone.x}, ${alone.y}`);
});

test("liquid: the hand drags the grains near it the way it goes, and dyes them where it pours", () => {
  // In at the block's middle, then twenty pixels to the right.
  const stirred = (pours: boolean) => grains(call("run", call("moved", call("touched", tank, 90, 630, { tag: `std.bool.${pours}`, fields: [] } as Value), 110, 630), 8));
  const left = grains(call("run", tank, 8)), combed = stirred(false), poured = stirred(true);
  assert.ok(mean(combed.map((g) => g.vx)) > mean(left.map((g) => g.vx)) + 0.005, "it dragged them");
  const gold = (gs: { dye: number }[]) => gs.filter((g) => Math.abs(g.dye - 0.93) < 0.001).length;
  assert.ok(gold(poured) > gold(left) && gold(poured) < 64, `${gold(poured)} gold where it poured, ${gold(left)} before`);
});

test("liquid: a grain with none of its dye around it takes on another's, and one among its own keeps it", () => {
  const feel = Object.keys(p.pres.names).find((id) => p.pres.names[id] === "feel" && p.code.nodes[id]?.kind === "variant")!;
  const f = (own: number, all: number) => num(call("kept dye", block[0], { tag: feel, fields: [0, 0, own, all, 0.45] } as Value));
  assert.ok(Math.abs(f(1, 6) - 0.45) < 0.001);
  assert.ok(Math.abs(f(4, 6) - grains(tank)[0].dye) < 0.001);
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
