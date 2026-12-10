// A loop of Ints that runs out of with fuel's budget, on WebAssembly
// (I586): the loop's copy keeping its Ints as i64s (untagged-ints.ts
// valueLoop) was made a function that never fails, so running out gave
// a null as its value, and first's answer was that null: `first(() =>
// with fuel(200, () => loop(0)), else -1)` trapped (illegal cast) for the
// evaluator's -1. A loop that spends fuel keeps its copy partial there.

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

test("a counting loop that runs out of fuel has no answer on WebAssembly, as in the evaluator (I586)", () => {
  const programs: [string, string, string][] = [
    ["-1\n", "loop(n + 1)", "print(show(first(() => with fuel(200, () => loop(0)), else -1)))"],
    ["[-1, 2]\n", "if n < 0 then 0 else loop(n + 1)", "print(show(together([() => first(() => with fuel(200, () => loop(0)), else -1), () => 2])))"],
  ];
  for (const [want, body, text] of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "fuel-counted-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name: "loop", kind: "function", params: ["n"] });
    ask("replace", { at: "loop", find: "□", text: body });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    assert.equal(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout, want);
    const wasm = join(dir, "..", "p.wasm");
    const made = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env });
    assert.equal(made.status, 0, made.stderr);
    writeFileSync(join(dir, "..", "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
    const r = spawnSync(process.execPath, [join(dir, "..", "run.cjs")], { encoding: "utf8" });
    assert.equal(r.stdout, want, `${text}\n${r.stderr}`);
  }
});
