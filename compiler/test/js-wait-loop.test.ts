// A loop that waits, compiled to JavaScript (I505): each wait or await
// the world answers called its rest inside itself, so twenty thousand of
// them ran out of JavaScript's stack, where the evaluator, C and WASI ran
// on. In a function's heap copy such a wait now hands its rest back
// (core-rt.ts RUNTIME.wy, tailAp), and the rest runs on the heap.
// Inside together's or race's branches every await goes through start
// branch's handler, whose case, rest and end now run on the heap too
// (I506: perform.h, rest.h).

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

const compiled = (defs: [string, string[], string][], main: string) => {
  const dir = join(mkdtempSync(join(tmpdir(), "js-wait-loop-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  for (const [name, params, text] of [...defs, ["main", [], main] as [string, string[], string]]) {
    ask("define", { name, kind: "function", params });
    ask("replace", { at: name, find: "□", text });
  }
  const js = join(dir, "..", "p.mjs");
  const cj = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
  assert.equal(cj.status, 0, cj.stderr);
  return spawnSync(process.execPath, [js], { encoding: "utf8" });
};

test("a loop of awaits inside together's and race's branches runs compiled to JavaScript (I506)", () => {
  const r = compiled([["ticks", ["n"], "if n = 0 then 0 else { t = start timer(0.0001); await(t); ticks(n - 1) }"]],
    "print(show(together([() => ticks(5000), () => 1]))); print(show(race([() => ticks(5000), () => ticks(6000)])))");
  assert.equal(r.stdout, "[0, 1]\n0\n", r.stderr.slice(0, 500));
});

test("a loop of twenty thousand waits and awaits runs compiled to JavaScript (I505)", () => {
  const r = compiled([
    ["waits", ["n"], "if n = 0 then 0 else { wait(0.0001); waits(n - 1) }"],
    ["awaits", ["n"], "if n = 0 then 7 else { t = start timer(0.0001); await(t); awaits(n - 1) }"],
  ], "print(show(waits(20000))); print(show(awaits(20000)))");
  assert.equal(r.stdout, "0\n7\n", r.stderr.slice(0, 500));
});

// An attempt around a wait in such a loop (I508): its case, in a heap
// copy, printed as an arrow function whose calls yielded, which isn't
// JavaScript, and once a generator, a case that aborted ran the rest of
// the loop inside it.
test("a loop of attempts around awaits, some aborting, runs compiled to JavaScript (I508)", () => {
  const r = compiled([
    ["step", ["n"], "{ t = start timer(0.0001); await(t); if remainder(n, 2) = 0 then abort(\"x\") else 1 }"],
    ["tries", ["n", "acc"], "if n = 0 then acc else tries(n - 1, acc + length(show(attempt(() => step(n)))))"],
  ], "print(show(tries(3000, 0)))");
  assert.equal(r.stdout, "28500\n", r.stderr.slice(0, 500));
});
