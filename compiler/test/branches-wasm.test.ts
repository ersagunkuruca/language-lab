// together and race on WebAssembly (C412): without fibers, an await in a
// branch parks the rest of that branch on its together's queue (a frame
// on the module's handler stack), and the queue runs soonest first, the
// command sleeping till each. A together inside a branch parks its rests
// on the outer queue, so the branches of both interleave by time as the
// evaluator's do; race drops the losers' rests; an Abort handler around a
// together catches an abort from a branch, and lets one from the rest
// after it go on outward. Each program prints under Node's WASI, and as a
// native program, what the evaluator prints.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";
import { env, lab, programs, runAll } from "./branches-programs.ts";

// The first twelve programs (branches-programs.ts); the rest are in
// branches-wasm-2.test.ts, so each file stays under its time limit.
test("together and race on JavaScript, WebAssembly and C run their branches by time, as the evaluator does (C412)", () => {
  runAll(programs.slice(0, 12));
});

// An operation answered later performed in the actions of a together or
// race that simulated runs, its handler outside (I819): simulated's
// together on WebAssembly lost the state, (0, 0) for (11, 11), and was
// refused (I819a). Now the branch whose rest a handler keeps starts the
// others where it ends or parks, as branches does (I576); a program's own
// effect whose case calls the rest goes on by it too.
test("WebAssembly runs State and a program's own later effect in simulated's together and race, handlers outside (I819)", () => {
  const cases: [string, string, [string, string][]][] = [
    ["(11, 11)\n", "print(show(simulated(1.0, () => with state(0, () => { together([() => put state(get state() + 1), () => put state(get state() + 10)]); get state() }))))", []],
    ["([[1, 2], [12]], 12)\n", "print(show(simulated(1.0, () => with state(0, () => { r = together([() => { put state(get state() + 1); wait(2.0); put state(get state() * 2); 1 }, () => { wait(1.0); put state(get state() + 10); 2 }]); [r, [get state()]] }))))", []],
    ["([1, 30], 30)\n", "print(show(simulated(1.0, () => with state(0, () => { r = race([() => { put state(get state() + 1); wait(5.0); 1 }, () => { put state(get state() + 2); wait(2.0); 2 }, () => { wait(1.0); put state(get state() * 10); 3 }]); [r, get state()] }))))", []],
    ["(11, 11)\n", "print(show(with state(0, () => simulated(1.0, () => { together([() => put state(get state() + 1), () => { wait(1.0); put state(get state() + 10) }]); get state() }))))", []],
    ["1\n2\n0\n", "print(show(handle simulated(1.0, () => { together([() => tell(1), () => { wait(1.0); tell(2) }]); 0 }); tell(x) with rest → { print(show(x)); rest(unit) }))", [["Tell", "tell(x: Int) returns Unit, later"]]],
  ];
  for (const [want, text, effects] of cases) {
    const dir = join(mkdtempSync(join(tmpdir(), "branches-wasm-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    for (const [name, first] of effects) ask("define", { name, kind: "effect", first });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    assert.equal(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout, want, text);
    const wasm = join(dir, "..", "p.wasm"), made = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env });
    assert.equal(made.status, 0, made.stderr);
    writeFileSync(join(dir, "..", "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
    const r = spawnSync(process.execPath, [join(dir, "..", "run.cjs")], { encoding: "utf8" });
    assert.equal(r.stdout, want, `${text}\n${r.stderr}`);
  }
});
