// A list or text run backwards left open past what the search fixed is
// its shortest (I455, Ersagun's card 2026-12-07, as floor(x) = 3 lists
// the whole one): item at(xs, 0, 9) = 7 is any list starting with 7, and
// lists [7]; starts with(x, "ab") = true lists "ab". Before, these listed
// nothing, and optional of them gave none.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

const CASES = [
  ["print(show(all(inverse((xs) => item at(xs, 0, 9), 7))))", "[[7]]"],
  ["print(show(optional(() => inverse((x) => starts with(x, \"ab\"), true))))", "some(\"ab\")"],
  ["print(show(all(inverse((x) => ends with(x, \"ab\"), true))))", "[\"ab\"]"],
  // A part of a known text is listed as before, every one.
  ["print(show(all(inverse((x) => starts with(\"abc\", x), true))))", "[\"\", \"a\", \"ab\", \"abc\"]"],
];

for (const [text, want] of CASES) {
  test(`compiled JS as the evaluator: ${text}`, () => {
    const dir = join(mkdtempSync(join(tmpdir(), "shortest-open-")), "p");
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
    const out = join(mkdtempSync(join(tmpdir(), "shortest-open-js-")), "p.mjs");
    const made = spawnSync(process.execPath, [lab, "compile", dir, "-o", out], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
    assert.equal(made.status, 0, made.stderr);
    const run = spawnSync(process.execPath, [out], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, ev.stdout);
  });
}
