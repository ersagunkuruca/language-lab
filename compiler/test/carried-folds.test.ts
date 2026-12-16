// A fold carrying a value along the items (carried-folds.ts, I1250, GAPS
// round 28 D1): its cases functions of the value carried, the folded rest
// only called with the next one. It is made a definition calling itself,
// so compiled it is a loop (a tail call) or a list written front to back
// (C24), not a closure per item called one deeper each. The evaluator,
// compiled JavaScript, C and WebAssembly print the same, past a thousand
// items too.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";
import { carriedFolds } from "../src/carried-folds.ts";
import { loadProgram } from "../../ters/src/lang/load.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

type Program = { want: string; defs: [string, string[], string][]; main: string };
const programs: Program[] = [
  {
    // Running sums written front to back, and the last carried at the end:
    // a list made and a tail call, over 3000 items.
    want: "[1, 3, 6, 10]\n4501500\n",
    defs: [
      ["sums from", ["xs"], "fold xs\n  nil → (total) => nil\n  cons(x, others) with go → (total) => (t = total + x; cons(t, go(t)))"],
      ["last from", ["xs"], "fold xs\n  nil → (total) => total\n  cons(x, others) with go → (total) => go(total + x)"],
    ],
    main: "{ print(show(sums from([1, 2, 3, 4])(0))); print(show(last from(range(3001))(0))) }",
  },
  {
    // Two carried values, a second input passed along, and the function
    // the definition gives kept and called later.
    want: "[0, 10, 30]\n(3, 12)\n",
    defs: [
      ["scaled from", ["xs", "k"], "fold xs\n  nil → (i, acc) => (i, acc)\n  cons(x, others) with go → (i, acc) => go(i + 1, acc + k * x)"],
      ["steps", ["xs", "k"], "fold xs\n  nil → (at) => nil\n  cons(x, others) with go → (at) => cons(at, go(at + k * x))"],
    ],
    main: "{ f = steps([1, 2, 3], 10); print(show(f(0))); print(show(scaled from([1, 2, 1], 3)(0, 0))) }",
  },
];

const runWasi = (dir: string, wasm: string) => {
  writeFileSync(join(dir, "..", "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
  return spawnSync(process.execPath, [join(dir, "..", "run.cjs")], { encoding: "utf8" });
};

test("a fold carrying a value is a definition calling itself, on JavaScript, C and WebAssembly as the evaluator (I1250)", () => {
  for (const p of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "carried-folds-")), "p");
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
    assert.deepEqual(carriedFolds(loaded.code, loaded.pres.names).made.length, p.defs.length, p.main);
    const ev = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env });
    assert.equal(ev.stdout, p.want, ev.stderr);
    const js = join(dir, "..", "p.mjs");
    const cj = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
    assert.equal(cj.status, 0, cj.stderr);
    assert.equal(spawnSync(process.execPath, [js], { encoding: "utf8" }).stdout, p.want, p.main);
    // No closure per item: the definitions as plain recursion.
    assert.doesNotMatch(readFileSync(js, "utf8"), /\bf\d+\$h\b/, p.main);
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

test("a fold whose rest is used as a value, or isn't a function of what it carries, is left as it is (I1250)", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "carried-folds-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "kept", kind: "function", params: ["xs"] });
  ask("replace", { at: "kept", find: "□", text: "fold xs\n  nil → (t) => t\n  cons(x, others) with go → (t) => (g = go; g(t + x))" });
  ask("define", { name: "plain", kind: "function", params: ["xs"] });
  ask("replace", { at: "plain", find: "□", text: "fold xs\n  nil → 0\n  cons(x, others) with r → x + r" });
  const loaded = loadProgram(dir);
  assert.deepEqual(carriedFolds(loaded.code, loaded.pres.names).made, []);
});
