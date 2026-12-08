// Bytes run backwards (I454): an item not yet known is a byte, tried
// from 0 to 255 where nothing else pins it, so byte count(x) = 1 is the
// 256 one-byte Bytes; before, the search waited for the items for ever and
// listed nothing. Compiled, a byte array's count is its runtime's, which
// no search runs backwards, so Bytes a search runs backwards stay as
// written (library-reps.ts), as lists do.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

const CASES = [
  ["print(show(count(inverse((x) => byte count(x), 1))))", "256"],
  ["print(show(all(inverse((x) => byte count(x), 0))))", "[bytes([])]"],
  ["print(show(optional(() => { x = inverse((x) => byte count(x), 2); if byte at(x, 1, 0) = 3 then x else fail() })))", "some(bytes([0, 3]))"],
  // Bytes a search gives, in a box made before the search fills it: the
  // box's zero made Bytes of no list, and compiled JS threw on it.
  ["print(show(optional(() => inverse((x) => length(byte items(x)), 1))))", "some(bytes([0]))"],
];

for (const [text, want] of CASES) {
  test(`compiled JS as the evaluator: ${text}`, () => {
    const dir = join(mkdtempSync(join(tmpdir(), "bytes-backwards-")), "p");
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
    const out = join(mkdtempSync(join(tmpdir(), "bytes-backwards-js-")), "p.mjs");
    const made = spawnSync(process.execPath, [lab, "compile", dir, "-o", out], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
    assert.equal(made.status, 0, made.stderr);
    const run = spawnSync(process.execPath, [out], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, ev.stdout);
  });
}
