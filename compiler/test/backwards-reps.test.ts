// A solve looking into a list function given as a lambda (C402): the
// chooser left lists as written only when a definition was handed to the
// solving function, so `all(inverse((x) => take([1, 2, 3], x), [1, 2]))`
// had its lists made arrays, take became the trees' "array take", which
// relate.ts's take rule (L343) doesn't know, and the search ran it as plain
// code and listed nothing, in `ters run` and compiled JS alike.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

const CASES = [
  ["print(show(all(inverse((x) => take([1, 2, 3], x), [1, 2]))))", "[2]"],
  ["print(show(all(inverse((x) => drop([1, 2, 3], x), [3]))))", "[2]"],
];

for (const [text, want] of CASES) {
  test(`backwards through a lambda on lists, run and compiled: ${text}`, () => {
    const dir = join(mkdtempSync(join(tmpdir(), "backwards-reps-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    const ev = spawnSync(process.execPath, [lab, "run", dir], { encoding: "utf8" });
    assert.equal(ev.status, 0, ev.stderr);
    assert.equal(ev.stdout, `${want}\n`);
    const out = join(mkdtempSync(join(tmpdir(), "backwards-reps-js-")), "p.mjs");
    const made = spawnSync(process.execPath, [lab, "compile", dir, "-o", out], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
    assert.equal(made.status, 0, made.stderr);
    const run = spawnSync(process.execPath, [out], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, `${want}\n`);
  });
}
