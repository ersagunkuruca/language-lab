// A page's draws in C (G29f1, docs/design/targets/GPU-DESKTOP.md): each
// `draw` packed into its site's words, as gpu-frame.ts packs them for
// WebGPU, and a canvas's frame handed to the screen (ters_ui's gpu),
// which the headless screen prints: each pass, and each draw's counts and
// its words summed. The glider's first frame against the evaluator's:
// the same passes, the same draws, the same meshes and instances, word
// for word.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { infer } from "../../ters/src/lang/infer.ts";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { pageMain, showPage } from "../../ters/src/lang/page.ts";
import { useRender } from "../../ters/src/lang/html.ts";
import { fromList, type Data, type Value } from "../../ters/src/lang/run-values.ts";
import { FRAME_V, TRUE } from "../../ters/src/lang/std-ids.ts";
import { fakeDoc } from "../../ters/test/fakedom.ts";
import { lowerScalar } from "../src/scalar.ts";
import { emitC } from "../src/c.ts";
import { gpuDraws, type Leaf } from "../src/gpu-draws.ts";
import { compile, skip } from "./c-harness.ts";

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null };
};

// FNV-1a over words, as the headless screen sums them (c-layout.ts u_fnv).
const fnv = (h: number, w: Uint32Array) => { for (const x of w) { h = Math.imul((h ^ x) >>> 0, 16777619) >>> 0; } return h; };
const hex = (h: number) => h.toString(16).toUpperCase().padStart(8, "0");
// A value's leaves as words, as gpu-frame.ts `put` writes them.
const field = (v: Value, i: number): Value => (v as Data).fields[i];
function words(xs: Value[], leaves: Leaf[]): Uint32Array {
  const out = new Uint32Array(xs.length * leaves.length), f = new Float32Array(out.buffer), n = new Int32Array(out.buffer);
  xs.forEach((x, i) => leaves.forEach((l, k) => {
    let v = x;
    for (const j of l.path) v = field(v, j);
    const at = i * leaves.length + k;
    if (l.kind === "f32") f[at] = Number(v);
    else if (l.kind === "i32") n[at] = Number(v);
    else n[at] = (v as Data)?.tag === TRUE ? 1 : 0;
  }));
  return out;
}

test("the glider's draws are packed in C as the page packs them, and its frame reaches the screen (G29f1)", { skip }, () => {
  const p0 = loadProgram(join(import.meta.dirname, "../../ters/examples/glider-page"));
  const info = infer(p0.code, p0.pres.names, undefined, p0.options);
  const main = pageMain(p0.own.defs, info, p0.pres.names)!;
  const l = lowerScalar(p0.code, info, p0.pres.names, [main], { data: true, releases: true, handlers: true, threads: true, cells: true, draws: true });
  const sites = gpuDraws(l).sites;
  const r = spawnSync(compile(emitC(l, { main, page: "ui-headless" }).c), ["width:960", "frames:2:16"], { maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, r.stderr.toString());
  const shown = r.stdout.toString().split("\x1e\n").map((s) => s.split("\n").filter((x) => /^\s+(frame|pass|draw) /.test(x)).map((x) => x.trim())).filter((s) => s.length);
  const [first, then] = [shown[0], shown[shown.length - 1]];
  // One pass into the canvas with a depth buffer, and seven draws: the
  // hills (129 by 129 corners), the rings, the glider, its shadow, the
  // motes and the rest.
  assert.match(first[0], /^frame \d+ \d+$/);
  assert.match(first[1], /^pass screen 0 0 clear #[0-9a-f]+ depth$/);
  assert.equal(first.filter((x) => x.startsWith("draw ")).length, 7);
  assert.ok(first.some((x) => / corners 16641 /.test(x)), first.join("\n"));
  // Frames go on: the camera moves, the meshes stay the same.
  const parts = (x: string) => Object.fromEntries([...x.matchAll(/(caps|items|mesh) (\w+)/g)].map((m) => [m[1], m[2]]));
  const d0 = first.filter((x) => x.startsWith("draw ")).map(parts), d1 = then.filter((x) => x.startsWith("draw ")).map(parts);
  assert.notDeepEqual(d0.map((d) => d.caps), d1.map((d) => d.caps));
  assert.deepEqual(d0.map((d) => d.mesh), d1.map((d) => d.mesh));

  // The evaluator's first frame: its draws' meshes and instances packed
  // by the same sites' leaves.
  let frame: Value | null = null;
  useRender((_e, v) => { frame ??= v; });
  showPage({ code: p0.code, info, names: p0.pres.names, main, program: "glider", doc: fakeDoc(), store: store(), console: { log() {}, error() {} }, frame: () => {} });
  assert.ok(frame, "the evaluator rendered no frame");
  const passes = fromList(field(frame!, 0)).filter((p) => (p as Data).tag !== FRAME_V.copy);
  const draws = passes.flatMap((p) => fromList(field(p, 3)));
  const cDraws = first.filter((x) => x.startsWith("draw "));
  assert.equal(draws.length, cDraws.length);
  draws.forEach((d, i) => {
    const site = sites[Number(/^draw (\d+)/.exec(cDraws[i])![1])];
    const mesh = field(d, 0), corners = fromList(field(mesh, 0)), tris = fromList(field(mesh, 1)).map(Number);
    const its = fromList(field(d, 1));
    const m = fnv(fnv(2166136261, words(corners, site.corner)), new Uint32Array(tris));
    assert.match(cDraws[i], new RegExp(` instances ${its.length} corners ${corners.length} triangles ${tris.length / 3} caps \\w+ items ${hex(fnv(2166136261, words(its, site.instance)))} mesh ${hex(m)}$`), `draw ${i}`);
  });
});
