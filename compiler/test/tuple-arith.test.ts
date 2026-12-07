// + − · on a tuple of Float64s (I447): the checker takes one as a record
// of Float64s, part by part, but arith.ts left the generic operation at
// a library type, so `(2.0, 3.0) + (1.0, 1.0)` threw "the generic add must
// be resolved" in the evaluator and in compiled JavaScript; plus, minus,
// distance and reflect on tuples the same, and run backwards they listed
// nothing.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

const CASES = [
  ["print(show((2.0, 3.0) + (1.0, 1.0)))", "(3, 4)"],
  ["print(show((1.0, 2.0, 3.0) - (0.5, 0.5, 0.5)))", "(0.5, 1.5, 2.5)"],
  ["print(show(distance((0.0, 0.0), (3.0, 4.0))))", "5"],
  ["print(show(all(inverse((p) => p + (1.0, 1.0), (3.0, 4.0)))))", "[(2, 3)]"],
];

for (const [text, want] of CASES) {
  test(`compiled JS as the evaluator: ${text}`, () => {
    const dir = join(mkdtempSync(join(tmpdir(), "tuple-arith-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    const ev = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8" });
    assert.equal(ev.status, 0, ev.stderr);
    assert.equal(ev.stdout, `${want}\n`);
    const out = join(mkdtempSync(join(tmpdir(), "tuple-arith-js-")), "p.mjs");
    const made = spawnSync(process.execPath, [lab, "compile", dir, "-o", out], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
    assert.equal(made.status, 0, made.stderr);
    const run = spawnSync(process.execPath, [out], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, ev.stdout);
  });
}
