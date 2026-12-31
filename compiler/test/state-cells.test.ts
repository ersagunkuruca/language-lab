// `with state` keeps its state in a cell where that gives what the
// prelude's handler gives (compiler/src/state-cells.ts, I1610), and passes it
// along to the rest where it might not: another handler's rest, a search's paths.
// Each program prints on every target what the evaluator prints, and is kept
// the way it should be, which JavaScript's text tells: a cell is the module's
// `state$` while its action runs (I1612).

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { skip } from "./c-harness.ts";
import { compiledRuns, env, lab } from "./with-state-runs.ts";

const cases: [string, "cell" | "passed", string, string][] = [
  // Read and written in functions that call each other, a bit reader's shape.
  ["functions", "cell", "(50005000, 10000)\n", "print(show(with state(0, () => added(10000, 0))))"],
  // Each with state its own, the inner one's action not seeing the outer's.
  ["one in another", "cell", "((111, 11), 2)\n", "print(show(with state(1, () => { a = with state(10, () => { bump(); get state() + 100 }); bump(); a })))"],
  ["in a map's function", "cell", "([1, 3, 6], 6)\n", "print(show(with state(0, () => map([1, 2, 3], (x) => { put state(get state() + x); get state() }))))"],
  ["of two types", "cell", "((\"ab\", \"ab\"), 1)\n", "print(show(with state(0, () => { r = with state(\"a\", () => { put state(get state() ++ \"b\"); get state() }); bump(); r })))"],
  ["stopped on the way", "cell", "refused(\"at 3\")\n(6, 6)\n", "print(show(attempt(() => with state(0, () => stop at(3))))); print(show(with state(5, () => bump())))"],
  // Read, changed by a call, read again; and written from another with state.
  ["read before and after a call", "cell", "(23, 2)\n", "print(show(with state(1, () => get state() + bump() * 10 + get state())))"],
  ["written from another", "cell", "(8, 8)\n", "print(show(with state(5, () => { put state(get state() + with state(1, () => bump() + 1).first); get state() })))"],
  // A search beside it that leaves the state alone.
  ["beside a search", "cell", "(20, 1)\n", "print(show(with state(0, () => { bump(); first(() => { x = one of([1, 2, 3]); if x = 2 then x * 10 else fail() }, else 0) })))"],
  // Another handler's rest, state inside it: it may be run later, or never.
  ["a rest through it", "passed", "(2, 12)\n", "print(show(handle with state(10, () => { x = pick(); put state(get state() + x); x }); pick() with rest → rest(2)))"],
  ["a rest not run", "passed", "(0, 1)\n", "print(show(with state(0, () => handle { bump(); pick(); bump() }; pick() with rest → 0)))"],
  ["a choice out of the action", "passed", "[(1, 11), (2, 12)]\n", "print(show(all(() => with state(10, () => { x = one of([1, 2]); put state(get state() + x); x }))))"],
  ["an action given", "passed", "(1, 1)\n", "print(show(kept by(() => bump())))"],
];

for (const [name, how, want, text] of cases) test(`with state, ${name}: ${how === "cell" ? "in a cell" : "passed along"}`, { skip }, () => {
  const top = mkdtempSync(join(tmpdir(), "state-cells-")), dir = join(top, "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (n: string, args: Record<string, unknown>) => { const r = call(n, args); assert.ok(!r.error, r.text); };
  const define = (n: string, params: string[], text: string) => { ask("define", { name: n, kind: "function", params }); ask("replace", { at: n, find: "□", text }); };
  ask("open", { path: dir });
  ask("define", { name: "Pick", kind: "effect", first: "pick() returns Int, later" });
  define("bump", [], "{ put state(get state() + 1); get state() }");
  define("added", ["n", "s"], "if n = 0 then s else { put state(get state() + 1); added(n - 1, s + get state()) }");
  define("stop at", ["n"], "if bump() = n then abort(\"at \" ++ show(n)) else stop at(n)");
  define("kept by", ["act"], "with state(0, () => act())");
  define("main", [], text);
  assert.equal(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout, want, "the evaluator");
  for (const r of compiledRuns(dir)) assert.equal(r.out, want, `${r.how}: ${r.err}`);
  const js = readFileSync(join(top, "p.mjs"), "utf8");
  assert.equal(/\bstate\$ = /.test(js) ? "cell" : "passed", how);
  const made = spawnSync(process.execPath, [lab, "native", dir, "-o", join(top, "n")], { encoding: "utf8", env });
  assert.equal(made.status, 0, made.stderr);
  assert.equal(spawnSync(join(top, "n"), [], { encoding: "utf8" }).stdout, want, "native");
  rmSync(top, { recursive: true, force: true });
});
