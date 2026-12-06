// A builtin type no reference says (I431): `ters run` cuts the program to
// what main reaches and the implementations at the types that reaches
// (reached.ts). Algebraic is a builtin type, so no node of main referred
// to it, its Arithmetic wasn't kept, and as algebraic(2) · as algebraic(3)
// stopped with a TypeError. A type in a reached definition's type is used.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../mcp/server.ts";

const lab = join(import.meta.dirname, "../cli/ters.ts");

const CASES = [
  ["print(show(as algebraic(2) * as algebraic(3)))", "6"],
  ["print(show(first(square root(as algebraic(2)), else as algebraic(0)) * first(square root(as algebraic(2)), else as algebraic(0))))", "2"],
  ["print(show(all(inverse((x) => x * x, as algebraic(2)))))", "[√2, −√2]"],
];

for (const [text, want] of CASES) {
  test(`ters run: ${text}`, () => {
    const dir = join(mkdtempSync(join(tmpdir(), "builtin-types-reached-")), "p");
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
  });
}
