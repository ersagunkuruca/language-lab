// A map over zipped lists (zipped-maps.ts, I1251, GAPS round 28 D2): one
// walk over the lists it zips, no list of pairs. The evaluator, compiled
// JavaScript, C and WebAssembly print the same: the map as long as the
// shortest list, its items made front to back, zippings nested either
// side, a list dropped from, a pair kept whole.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";
import { zippedMaps } from "../src/zipped-maps.ts";
import { loadProgram } from "../../ters/src/lang/load.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

type Program = { want: string; defs: [string, string[], string][]; main: string; made: number };
const programs: Program[] = [
  {
    // distances' columns: a zipping inside the second, a list dropped from.
    want: "[(1, (10, 20)), (2, (20, 30))]\n[31, 52]\n",
    defs: [
      ["columns", ["top", "above"], "map(zipped(top, zipped(above, drop(above, 1))), (t) => t.first + t.second.first + t.second.second)"],
      ["triples", ["top", "above"], "map(zipped(top, zipped(above, drop(above, 1))), (t) => t)"],
    ],
    main: "{ print(show(triples([1, 2, 3, 4], [10, 20, 30]))); print(show(columns([1, 2, 3], [10, 20, 30]))) }",
    made: 2,
  },
  {
    // A zipping inside the first, texts and numbers; one zipping alone
    // (already read in place, C275) left, over 3000 items.
    want: "[\"a1x\", \"b2y\"]\n4501500\n",
    defs: [
      ["labels", ["xs", "ns", "ys"], "map(zipped(zipped(xs, ns), ys), (p) => p.first.first ++ show(p.first.second) ++ p.second)"],
      ["total", ["n"], "sum(map(zipped(range(n), range(n)), (p) => p.first))"],
    ],
    main: "{ print(show(labels([\"a\", \"b\", \"c\"], [1, 2], [\"x\", \"y\", \"z\"]))); print(show(total(3001))) }",
    made: 1,
  },
];

const runWasi = (dir: string, wasm: string) => {
  writeFileSync(join(dir, "..", "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
  return spawnSync(process.execPath, [join(dir, "..", "run.cjs")], { encoding: "utf8" });
};

test("a map over zipped lists walks the lists, on JavaScript, C and WebAssembly as the evaluator (I1251)", () => {
  for (const p of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "zipped-maps-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    for (const [n, ps] of p.defs) ask("define", { name: n, kind: "function", params: ps });
    for (const [n, , text] of p.defs) ask("replace", { at: n, find: "□", text });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text: p.main });
    const loaded = loadProgram(dir);
    assert.equal(zippedMaps(loaded.code, loaded.pres.names).made.length, p.made, p.main);
    const ev = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env });
    assert.equal(ev.stdout, p.want, ev.stderr);
    const js = join(dir, "..", "p.mjs");
    const cj = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
    assert.equal(cj.status, 0, cj.stderr);
    assert.equal(spawnSync(process.execPath, [js], { encoding: "utf8" }).stdout, p.want, p.main);
    const wasm = join(dir, "..", "p.wasm");
    const made = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env });
    assert.equal(made.status, 0, made.stderr);
    assert.equal(runWasi(dir, wasm).stdout, p.want, p.main);
    const nat = join(dir, "..", "nat");
    const cn = spawnSync(process.execPath, [lab, "native", dir, "-o", nat], { encoding: "utf8", env });
    if (cn.status !== 0 && /no C compiler|cc: not found/.test(cn.stderr)) continue;
    assert.equal(cn.status, 0, cn.stderr);
    assert.equal(spawnSync(nat, [], { encoding: "utf8" }).stdout, p.want, p.main);
  }
});

test("a map over one zipping, or a list not made by zipped here, is left as it is (I1251)", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "zipped-maps-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "pairs", kind: "function", params: ["xs", "ys"] });
  ask("replace", { at: "pairs", find: "□", text: "(z = zipped(xs, ys); map(z, (p) => p.first))" });
  ask("define", { name: "sums", kind: "function", params: ["xs", "ys"] });
  ask("replace", { at: "sums", find: "□", text: "map(zipped(xs, ys), (p) => p.first + p.second)" });
  const loaded = loadProgram(dir);
  assert.deepEqual(zippedMaps(loaded.code, loaded.pres.names).made, []);
});
