// What simulated's together, race and within leave behind natively (GR4):
// nothing. Each action's slot held the rest it last waited with, which
// holds the action's closures, which hold the slots: a ring that counts
// never free, 24 cells a round; and freeing a slot gave up only its first
// field, a number. Quorum's 51,200 operations kept 7.7 million cells. Built
// with the address sanitizer too, which sees one given up too early.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { freed } from "./c-harness.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const defs: [string, string[], string][] = [
  ["slow", ["n", "ms"], "{ await(start timer(ms)); n }"],
  ["twice", ["n", "ms"], "{ await(start timer(ms)); await(start timer(ms)); n ++ \"!\" }"],
  ["either", ["n"], "{ t = start timer(1.0); u = start timer(1.0); n ++ show(await(any of([t, u]))) }"],
  ["stops", ["n"], "{ await(start timer(1.0)); abort(\"stop \" ++ n) }"],
];
const rounds: [string, string][] = [
  ["together", "joined(together([() => slow(show(n), 1.0), () => twice(\"b\", 2.0), () => \"at once\"]), \" \")"],
  ["race", "race([() => slow(\"a\", 1.0), () => twice(\"b\", 2.0), () => slow(show(n), 9.0)])"],
  ["race of two tied", "race([() => slow(\"a\", 1.0), () => slow(\"b\", 1.0)])"],
  ["within, in time", "show(within(50.0, () => twice(show(n), 1.0)))"],
  ["within, late", "show(within(1.0, () => twice(show(n), 5.0)))"],
  ["one inside another", "joined(together([() => race([() => slow(\"a\", 1.0), () => slow(\"b\", 2.0)]), () => joined(together([() => slow(\"c\", 1.0), () => twice(show(n), 1.0)]), \",\")]), \" \")"],
  ["the first of two timers", "joined(together([() => either(\"a\"), () => either(\"b\"), () => slow(\"c\", 1.0)]), \" \")"],
  ["one that aborts", "show(attempt(() => together([() => slow(\"a\", 2.0), () => stops(show(n)), () => slow(\"c\", 3.0)])))"],
];

for (const [what, body] of rounds)
  test(`simulated gives up its cells, none too early: ${what} (GR4)`, () => {
    const dir = join(mkdtempSync(join(tmpdir(), "simulated-memory-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (tool: string, args: Record<string, unknown>) => { const r = call(tool, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    for (const [name, params, text] of [...defs, ["round", ["n"], body], ["rounds", ["n", "sum"], "if n = 0 then sum else rounds(n - 1, sum + length(round(n)))"], ["main", [], "print(show(simulated(3, () => rounds(40, 0))) ++ \" \" ++ simulated(5, () => round(7)))"]] as typeof defs) {
      ask("define", { name, kind: "function", params });
      ask("replace", { at: name, find: "□", text });
    }
    const exe = join(dir, "..", "made"), made = spawnSync(process.execPath, [lab, "native", dir, "-o", exe], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
    assert.equal(made.status, 0, made.stderr);
    const want = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8" });
    assert.equal(want.status, 0, want.stderr);
    assert.equal(spawnSync(exe, [], { encoding: "utf8" }).stdout, want.stdout);
    const r = freed(readFileSync(`${exe}.c`, "utf8"));
    // An abort leaves the actions that were waiting, each in its ring
    // (GAPS.md, GR4's rest): only nothing given up too early there.
    if (r) assert.deepEqual(r, { said: "", live: what === "one that aborts" ? r.live : 0 });
  });
