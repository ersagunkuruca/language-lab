// Loops under simulated(seed, …) on WebAssembly (I754): the simulated
// world answers an await at once by running the rest, so an await, a
// together or a race (within) whose rest wasn't a tail call kept a frame
// per round, and a loop of a few thousand rounds ran out of Node's stack
// where the evaluator, JavaScript and C run 20,000. The await's park, the
// settle after a together or race, and its answer to the rest are tail
// calls now.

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

const programs: [string, [string, string[], string][], string][] = [
  ["20000\n", [["loop", ["n", "acc"], "if n = 0 then acc else { t = start timer(1.0); await(t); loop(n - 1, acc + 1) }"]], "print(show(simulated(1.0, () => loop(20000, 0))))"],
  ["10000\n", [["loop", ["n", "acc"], "if n = 0 then acc else { r = within(5.0, () => { t = start timer(if remainder(n, 2) = 0 then 10.0 else 1.0); await(t); 1 }); loop(n - 1, acc + first(value of(r), else 0)) }"]], "print(show(simulated(1.0, () => loop(20000, 0))))"],
  ["40000\n", [["loop", ["n", "acc"], "if n = 0 then acc else { xs = together([() => { t = start timer(2.0); await(t); 1 }, () => 2]); loop(n - 1, acc + length(xs)) }"]], "print(show(simulated(4.0, () => loop(20000, 0))))"],
];

test("loops of awaits, together and within under simulated run 20,000 rounds on WebAssembly (I754)", () => {
  for (const [want, defs, main] of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "sim-loops-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (tool: string, args: Record<string, unknown>) => { const r = call(tool, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    for (const [d, params] of defs) ask("define", { name: d, kind: "function", params });
    for (const [d, , body] of defs) ask("replace", { at: d, find: "□", text: body });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text: main });
    assert.equal(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout, want, main);
    const wasm = join(dir, "..", "p.wasm"), made = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env });
    assert.equal(made.status, 0, made.stderr);
    writeFileSync(join(dir, "..", "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
    const r = spawnSync(process.execPath, [join(dir, "..", "run.cjs")], { encoding: "utf8" });
    assert.equal(r.stdout, want, `${main}\n${r.stderr}`);
  }
});
