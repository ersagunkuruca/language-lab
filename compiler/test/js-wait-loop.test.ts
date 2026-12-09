// A loop that waits, compiled to JavaScript (I505): each wait or await
// the world answers called its rest inside itself, so twenty thousand of
// them ran out of JavaScript's stack, where the evaluator, C and WASI ran
// on. In a function's heap copy such a wait now hands its rest back
// (core-rt.ts RUNTIME.wy, tailAp), and the rest runs on the heap.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

test("a loop of twenty thousand waits and awaits runs compiled to JavaScript (I505)", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "js-wait-loop-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "waits", kind: "function", params: ["n"] });
  ask("replace", { at: "waits", find: "□", text: "if n = 0 then 0 else { wait(0.0001); waits(n - 1) }" });
  ask("define", { name: "awaits", kind: "function", params: ["n"] });
  ask("replace", { at: "awaits", find: "□", text: "if n = 0 then 7 else { t = start timer(0.0001); await(t); awaits(n - 1) }" });
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: "print(show(waits(20000))); print(show(awaits(20000)))" });
  const js = join(dir, "..", "p.mjs");
  const cj = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
  assert.equal(cj.status, 0, cj.stderr);
  const r = spawnSync(process.execPath, [js], { encoding: "utf8" });
  assert.equal(r.stdout, "0\n7\n", r.stderr.slice(0, 500));
});
