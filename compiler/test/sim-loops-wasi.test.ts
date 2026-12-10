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
  // An attempt around the await (I807): the rest after it ran inside its
  // frame. The world now keeps the rest and simulated runs it, and the
  // attempt's frame comes off as its rest starts.
  ["done(7)\n", [["loop", ["n"], "{ r = attempt(() => { t = start timer(1.0); await(t); 7 }); if n = 1 then r else loop(n - 1) }"]], "print(show(simulated(1.0, () => loop(20000))))"],
  ["done(done(1))\n", [["loop", ["n"], "{ r = attempt(() => attempt(() => { t = start timer(1.0); await(t); if n = 2 then abort(\"two\") else n })); if n = 1 then r else loop(n - 1) }"]], "print(show(simulated(1.0, () => loop(10000))))"],
  // A program's own handler around the await (I812): its frame, taken
  // while the rest after it ran, went along with every rest kept after.
  ["40000\n", [["one", [], "{ t = start timer(1.0); await(t); ask() }"], ["asked", [], "handle one(); ask() → 2"], ["loop", ["n", "acc"], "if n = 0 then acc else { r = asked(); loop(n - 1, acc + r) }"]], "print(show(simulated(1.0, () => loop(20000, 0))))"],
  // A together with real waits in a loop (I813): its answer went to the
  // rest from inside its parked rests' run, so each round ran inside the
  // last one's. The answer now goes on after that run, the frame off.
  ["40000\n", [["loop", ["n", "acc"], "if n = 0 then acc else { xs = together([() => { t = start timer(0.0); await(t); 1 }, () => 2]); loop(n - 1, acc + length(xs)) }"]], "print(show(loop(20000, 0)))"],
  ["40000\n", [["loop", ["n", "acc"], "if n = 0 then acc else { xs = together([() => attempt(() => { t = start timer(0.0); await(t); 1 }), () => attempt(() => 2)]); loop(n - 1, acc + length(xs)) }"]], "print(show(loop(20000, 0)))"],
  // A race likewise (I817), its winner's answer given after the run, the
  // losers' rests dropped from the queue.
  ["20000\n", [["loop", ["n", "acc"], "if n = 0 then acc else { xs = race([() => { t = start timer(5.0); await(t); \"a\" }, () => \"b\"]); loop(n - 1, acc + length(xs)) }"]], "print(show(loop(20000, 0)))"],
  ["20000\n", [["loop", ["n", "acc"], "if n = 0 then acc else { xs = race([() => { t = start timer(0.0); await(t); \"a\" }, () => { t = start timer(5.0); await(t); \"b\" }]); loop(n - 1, acc + length(xs)) }"]], "print(show(loop(20000, 0)))"],
  // After a simulated inside another's world, now and await are the
  // outer world's again (I811: they read the inner's frames, taken).
  ["[5, 3, 4]\n", [], "print(show(simulated(1.0, () => { t = start timer(3.0); await(t); a = simulated(2.0, () => { t = start timer(5.0); await(t); now() }); b = now(); t2 = start timer(1.0); await(t2); [a, b, now()] })))"],
];

test("loops of awaits, together, race, within and attempt run 20,000 rounds on WebAssembly (I754, I807, I813, I817)", () => {
  for (const [want, defs, main] of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "sim-loops-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (tool: string, args: Record<string, unknown>) => { const r = call(tool, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name: "Ask", kind: "effect", first: "ask() returns Int" });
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
