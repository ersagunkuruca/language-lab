// Lists that can stay on the GPU between a page's ticks (G13a,
// gpu-resident.ts): rain-page's drops, read only by the slide's kernel and
// the frame's draw, and nothing in pages whose lists the CPU reads.

import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { representationsIn } from "../../ters/src/lang/represent.ts";
import { represented, type Program } from "../../ters/cli/represented.ts";
import { lowerCore } from "../src/core-js.ts";
import { gpuMaps } from "../src/gpu-maps.ts";
import { keptOnGpu, madeLists, residentLists } from "../src/gpu-resident.ts";
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../../ters/mcp/session.ts";

const root = fileURLToPath(new URL("../../ters/examples/", import.meta.url));
// rain-page as it was before its daytime redesign, kept for its GPU rows (G12 to G14).
const rainGpu = fileURLToPath(new URL("programs/rain-gpu", import.meta.url));
const resident = (name: string, held: ReadonlySet<string> = new Set(), at = root + name) => {
  const p = loadProgram(at), names = p.pres.names, main = p.own.defs.find((d) => names[d] === "main")!;
  const info = infer(p.code, names, undefined, p.options);
  const given: Program = { title: name, code: p.code, own: p.own.defs, names, info, reps: representationsIn(p.code, info, names, p.own.defs), options: p.options };
  const r = represented(given, main, true), ir = lowerCore(r.code, r.info, r.names, [main]);
  const kernels = gpuMaps(ir), out = residentLists(ir, kernels, held);
  const kept = keptOnGpu(ir, kernels, held), made = madeLists(ir, kept.resident);
  return { ...out, kernels: Object.keys(kernels).map(Number), sure: Object.keys(kernels).filter((k) => kernels[+k].sure).map(Number), kept, out: (s: number) => kernels[s].words?.out, made, madeKernels: gpuMaps(ir, undefined, made) };
};

test("rain-page's drops stay on the GPU between ticks: only the slide's kernel and the draw read them (G13a)", () => {
  const r = resident("rain-page", new Set(), rainGpu);
  assert.deepEqual(r.fields.map((f) => `${f.type}'s ${f.field}`), ["Pane's drops"]);
  // The slide's answers go back into the field, so its site keeps them.
  assert.deepEqual(r.sites, r.kernels);
  // Its draw takes the kernel's buffer as it is: every leaf of a drop, in
  // the kernel's order (G13b).
  assert.equal(r.draws.length, 1);
  assert.deepEqual(r.kept.resident.draws, r.draws);
  for (const d of r.draws) assert.deepEqual(r.kept.draws[d].kept?.leaves, r.out(r.sites[0]));
  // An ordinary list of them sends only the leaves the vertex reads, and
  // a kept one is read at their places (G13c).
  for (const d of r.draws) {
    const { instance, kept } = r.kept.draws[d];
    assert.ok(instance.length < kept!.leaves.length);
    assert.deepEqual(kept!.places.map((j) => kept!.leaves[j]), instance);
  }
  // Held on the CPU, by the field's node: none stays.
  const cpu = resident("rain-page", new Set([r.fields[0].at]), rainGpu);
  assert.deepEqual([cpu.fields, cpu.kept.resident.fields], [[], []]);
  // and its draw sends only the leaves the vertex reads.
  for (const d of r.draws) assert.deepEqual([cpu.kept.draws[d].instance, cpu.kept.draws[d].kept], [r.kept.draws[d].instance, undefined]);
});

// The map's answers made before a call in one expression (C368): the
// call is sent away after the map, so the answers wait in the join
// closure it continues with, captured, until the record is made. They
// still go only into the field, so the drops still stay.
test("rain-page's drops stay on the GPU when a call follows the slide, in the record's making (C368)", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "gpu-resident-")), "rain");
  cpSync(rainGpu, dir, { recursive: true });
  const s = new Session(dir);
  // A call the tick makes after the slide: a fold, so it isn't inlined
  // (it was the hail ticked until the rain split, G28).
  s.define("tick after", "function", ["t"]);
  s.replace("tick after", "fold range(1); nil → t; cons(i, r) with c → c + 1", "□");
  const body = /\n(\w{4})    pane\(drops#\w+, w#\w+, spare#\w+, tick#\w+\) = p/.exec(s.view("ticked"))![1];
  s.replace(body, "pane(drops, w, spare, tick) = p; pane(map(drops, (d) => slid(d, w)), w, spare, tick after(tick))");
  s.save();
  assert.match(s.view("ticked"), /‹tick after›\(tick\)/);
  const r = resident("rain", new Set(), dir);
  assert.deepEqual(r.fields.map((f) => `${f.type}'s ${f.field}`), ["Pane's drops"]);
  assert.deepEqual(r.sites, r.kernels);
});

// moths-page has a kernel too, but its lists are read on the CPU as
// well; the others have none.
for (const [name, kernels] of [["moths-page", 1], ["flock-page", 0], ["greenhouse-page", 0], ["dice", 0]] as const) {
  test(`${name}'s lists stay on the CPU (G13a)`, () => {
    const r = resident(name);
    assert.equal(r.kernels.length, kernels);
    assert.deepEqual(r.fields, []);
  });
}

// rain's starting drops, `map(int range(n), scattered)` written into the
// kept field, are made on the GPU (C376, GPU-MADE-LISTS.md): a site after
// the away maps', whose kernel takes item i as i and writes a drop's
// leaves as the slide's kernel does, so the slide and the draw take its
// buffer as it is.
test("rain's starting drops are a list made on the GPU, its kernel's leaves the slide's (C376a)", () => {
  for (const at of [rainGpu, fileURLToPath(new URL("../gaps/rain", import.meta.url))]) {
    const r = resident("rain", new Set(), at);
    assert.equal(r.made.length, 1, at);
    const [m] = r.made, k = r.madeKernels[m.site];
    assert.ok(m.site > Math.max(...r.kernels), at);
    assert.equal(m.n.k, "int");
    assert.ok(k?.made && k.how === "map", at);
    assert.deepEqual(k.words?.item, [{ path: [], kind: "i32" }]);
    assert.deepEqual(k.words?.out, r.out(r.sites[0]));
    assert.match(k.wgsl, /\(i32\(i\)\)/);
    assert.doesNotMatch(k.wgsl, /lab_xs/);
    // Held on the CPU, nothing is made on the GPU.
    assert.deepEqual(resident("rain", new Set([r.fields[0].at]), at).made, []);
  }
});

// A kernel that spends no steps and never says no answer is sure (G27a1):
// once its site has run, each tick dispatches it with nothing read back
// (branches-rt.ts `gpuMap`). rain-page's slide checks its seed's Ints, but
// every make of a drop gives a seed in [−1, 65535] (G27d, int-ranges.ts),
// so the checks can't trip and are left out; without the ranges they stay.
// A slide of Floats alone, copying the seed, is sure either way.
test("rain-page's slide is a sure kernel: its seeds' range leaves out its Int checks (G27a1, G27d)", () => {
  const r = resident("rain-page", new Set(), rainGpu);
  assert.deepEqual(r.sure, r.kernels);
  process.env.NO_INT_RANGES = "1";
  try { assert.deepEqual(resident("rain-page", new Set(), rainGpu).sure, []); } finally { delete process.env.NO_INT_RANGES; }
  const at = join(mkdtempSync(join(tmpdir(), "gpu-sure-")), "rain");
  cpSync(rainGpu, at, { recursive: true });
  const s = new Session(at);
  s.replace("ticked", "drop(d.x, d.y − d.size, d.speed, d.size, d.seed)", "slid(d, w)");
  s.save();
  const copied = resident("rain", new Set(), at);
  assert.equal(copied.kernels.length, 1);
  assert.deepEqual(copied.sure, copied.kernels);
});
