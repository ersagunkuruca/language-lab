// A Float64 that overflowed, shown inside a list, a tuple or a record
// (I800): show checks a number it writes (scalar.ts fin), but only where
// show was called on the number itself, so `print(show([as float64(1e300)
// * 1e10]))` printed [Infinity] on JavaScript, C and WebAssembly where the
// evaluator stops with "the answer is too big for a Float64 (overflow)".
// Each number shown is checked now, at any depth.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };
const OVER = "the answer is too big for a Float64 (overflow)";

test("an overflowed Float64 shown inside a list or a tuple stops, as in the evaluator (I800)", () => {
  const programs = [
    "print(show([as float64(1e300) * 1e10]))",
    "print(show(map([1e300], (x) => (1, as float64(x) * 1e10))))",
  ];
  for (const text of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "finite-shown-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    const run = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env });
    assert.equal(run.stdout, "");
    assert.match(run.stderr, new RegExp(OVER.replace(/[()]/g, "\\$&")));
    const js = join(dir, "..", "p.mjs"), made = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
    assert.equal(made.status, 0, made.stderr);
    const r = spawnSync(process.execPath, [js], { encoding: "utf8" });
    assert.deepEqual([r.status, r.stdout, r.stderr.includes(OVER)], [1, "", true], `${text}\n${r.stderr}`);
    const wasm = join(dir, "..", "p.wasm"), madeW = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env });
    assert.equal(madeW.status, 0, madeW.stderr);
    writeFileSync(join(dir, "..", "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
    const w = spawnSync(process.execPath, [join(dir, "..", "run.cjs")], { encoding: "utf8" });
    assert.deepEqual([w.stdout, w.stderr.includes(OVER)], ["", true], `${text}\n${w.stderr}`);
  }
});
