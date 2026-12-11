// A loop of together with real waits on JavaScript (I814): together's
// handling (the library's, handleK) ran its code and the rest after it
// with plain calls from the heap copies, and its code's closures had no
// heap copies (the analysis didn't follow a handling's code or where its
// value goes), so every round started another R.drive inside the last one
// and 5,000 rounds (1,000 with attempts) ran out of Node's stack. They
// run on the heap now. A handling whose value goes outside its code
// leaves by a call in its place (I815), so the rounds don't nest either:
// 80,000 of them run in 24 MB of heap, with attempts in the branches
// too, and a loop of attempts around an await (I818). An abort after a
// race, its loser parked inside an attempt, isn't that attempt's (I816).

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

type Defs = [string, string[], string][];
const programs: [string, Defs, string][] = [
  ["40000\n", [["loop", ["n", "acc"], "if n = 0 then acc else { xs = together([() => { t = start timer(0.0); await(t); 1 }, () => 2]); loop(n - 1, acc + length(xs)) }"]], "print(show(loop(20000, 0)))"],
  ["40000\n", [["loop", ["n", "acc"], "if n = 0 then acc else { xs = together([() => attempt(() => { t = start timer(0.0); await(t); 1 }), () => attempt(() => 2)]); loop(n - 1, acc + length(xs)) }"]], "print(show(loop(20000, 0)))"],
];

// The program compiled to JavaScript, its file.
function compiled(defs: Defs, main: string): string {
  const dir = join(mkdtempSync(join(tmpdir(), "together-loops-js-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (tool: string, args: Record<string, unknown>) => { const r = call(tool, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  for (const [d, params] of defs) ask("define", { name: d, kind: "function", params });
  for (const [d, , body] of defs) ask("replace", { at: d, find: "□", text: body });
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: main });
  const js = join(dir, "..", "p.mjs");
  const made = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
  assert.equal(made.status, 0, made.stderr);
  return js;
}

test("a loop of together with real waits runs 20,000 rounds on JavaScript (I814)", () => {
  for (const [want, defs, main] of programs) {
    const r = spawnSync(process.execPath, [compiled(defs, main)], { encoding: "utf8" });
    assert.equal(r.stdout, want, `${main}\n${r.stderr.slice(0, 500)}`);
  }
});

test("a loop of together keeps nothing a round on JavaScript (I815, I818)", () => {
  // With attempts in the branches too (I818): the code's heap copies, an
  // attempt's among them, come out once it parks or ends.
  for (const [, defs] of programs) {
    const r = spawnSync(process.execPath, ["--max-old-space-size=24", compiled(defs, "print(show(loop(80000, 0)))")], { encoding: "utf8" });
    assert.equal(r.stdout, "160000\n", r.stderr.slice(0, 500));
  }
});

test("a loop of attempts around an await keeps nothing a round on JavaScript (I818)", () => {
  const defs: Defs = [["loop", ["n", "acc"], "if n = 0 then acc else { r = attempt(() => { t = start timer(0.0); await(t); 1 }); loop(n - 1, acc + 1) }"]];
  const r = spawnSync(process.execPath, ["--max-old-space-size=24", compiled(defs, "print(show(loop(80000, 0)))")], { encoding: "utf8" });
  assert.equal(r.stdout, "80000\n", r.stderr.slice(0, 500));
});

test("an abort after a race isn't the attempt its loser waits in (I816)", () => {
  const defs: Defs = [["f", [], "{ xs = race([() => show(attempt(() => { t = start timer(5.0); await(t); 1 })), () => \"b\"]); abort(xs) }"]];
  const r = spawnSync(process.execPath, [compiled(defs, "print(show(attempt(() => f())))")], { encoding: "utf8" });
  assert.equal(r.stdout, "refused(\"b\")\n", r.stderr.slice(0, 500));
});

// The same loop under simulated (I752b): plain calls given room again in a
// heap run (core-js.ts SLACK) kept the handlers of every round on the stack,
// so each await went past all of them, and 20,000 rounds took 5 minutes
// instead of 2 s. Only functions that reach no handling or perform get it.
test("a loop of together and attempt under simulated stays linear on JavaScript (I752b)", () => {
  const [, defs] = programs[1];
  const r = spawnSync(process.execPath, [compiled(defs, "print(show(simulated(1.0, () => loop(20000, 0))))")], { encoding: "utf8", timeout: 60_000 });
  assert.equal(r.stdout, "40000\n", r.stderr.slice(0, 500));
});
