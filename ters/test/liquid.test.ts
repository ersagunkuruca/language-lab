// The floating liquid (examples/liquid-page, G33b, G39): a small round of its
// grains interpreted, held together, brought back when it strays, then pulled
// and turned to the other ink by the hand; how a grain keeps its ink or takes
// the other; and its page as shipped, whose decisions file holds its two maps
// on the GPU, keeping the grains there from step to step.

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
// The smallest liquid's room with a round of 64 grains in its middle.
const start = call("start tank", 1) as Data, cons = (start.fields[0] as Data).tag;
let end = start.fields[0] as Data;
while (end.fields.length) end = end.fields[1] as Data;
const listed = (gs: Value[]) => gs.reduceRight((t: Value, g) => ({ tag: cons, fields: [g, t] }), end);
const round = Array.from({ length: 64 }, (_, i) => call("set down", i, 75, 42, 1, 1, i, 1));
const room = (gs: Value[]): Data => ({ tag: start.tag, fields: [listed(gs), ...start.fields.slice(1)] });
const tank = room(round);
const grains = (t: Value) => { const out: { x: number; y: number; vx: number; dye: number }[] = []; for (let c = (t as Data).fields[0] as Data; c.fields.length; c = c.fields[1] as Data) { const g = (c.fields[0] as Data).fields.map(num); out.push({ x: g[0], y: g[1], vx: g[2], dye: g[6] }); } return out; };
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

test("liquid: a round of grains holds together afloat, no two meet, and one that strayed comes back", () => {
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const now = grains(call("run", tank, 160));
  assert.equal(now.length, 64);
  const cx = mean(now.map((g) => g.x)), cy = mean(now.map((g) => g.y));
  for (const g of now) assert.ok(Math.hypot(g.x - cx, g.y - cy) < 12, `a grain at ${g.x}, ${g.y}, the middle at ${cx}, ${cy}`);
  for (const a of now) for (const b of now) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 0.05, "two grains met");
  const alone = grains(call("run", room([call("set down", 0, 5, 5, 1, 1, 0, 1)]), 160))[0];
  assert.ok(Math.hypot(alone.x - 75, alone.y - 42) < Math.hypot(5 - 75, 5 - 42) - 0.3, `it went to ${alone.x}, ${alone.y}`);
});

test("liquid: the hand drags the grains near it the way it goes, and turns those it holds to the other ink", () => {
  // In at the round's middle, then twenty pixels to the right.
  const left = grains(call("run", tank, 8));
  const dragged = grains(call("run", call("moved", call("touched", tank, 960, 542, { tag: "std.bool.false", fields: [] } as Value), 980, 542), 8));
  assert.ok(mean(dragged.map((g) => g.vx)) > mean(left.map((g) => g.vx)) + 0.005, "it dragged them");
  const orange = (gs: { dye: number }[]) => gs.filter((g) => g.dye > 0.5).length;
  const held = call("gripped", tank, 960, 542), once = grains(call("run", held, 8));
  assert.ok(orange(once) > orange(left) && orange(once) < 64, `${orange(once)} orange where it held, ${orange(left)} before`);
  assert.ok(orange(grains(call("run", call("gripped", held, 960, 542), 8))) < orange(once), "held again, back to blue");
});

test("liquid: a grain with none of its ink around it takes on the other, and one among its own keeps it", () => {
  const feel = Object.keys(p.pres.names).find((id) => p.pres.names[id] === "feel" && p.code.nodes[id]?.kind === "variant")!;
  const own = grains(tank)[0].dye, f = (mine: number, all: number) => num(call("kept dye", round[0], { tag: feel, fields: [0, 0, mine, all, 1 - own] } as Value));
  assert.equal(f(1, 6), 1 - own);
  assert.equal(f(4, 6), own);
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
