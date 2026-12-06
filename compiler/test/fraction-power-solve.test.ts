// Fractions run backwards in compiled JavaScript (I425). The solver finds
// Rational's case off the first of the fraction operations the program
// holds (prelude-ids.ts fractionCase), but a compiled program hands it
// only those it reaches: with power of fraction alone, or show of as
// fraction, it found none, read the fraction as no fraction, and listed
// nothing. It now looks at power of fraction too, and else at Rational.
// whole part of a fraction run backwards made its answer with as fraction,
// which such a program doesn't hold either (I426).

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

const CASES = [
  // A whole fraction, to a negative power.
  ["print(show(all(inverse((x) => power(2.0, x), 0.25))))", "[-2]"],
  ["print(show(all(inverse((x) => power(3, x), 1/9))))", "[-2]"],
  // No fraction operation at all.
  ["print(show(all(inverse((x) => show(as fraction(x)), \"3\"))))", "[3]"],
  // whole part without as fraction (I426).
  ["print(show(all(inverse((x) => whole part(x / 2), 3))))", "[6]"],
];

for (const [text, want] of CASES) {
  test(`compiled JS as the evaluator: ${text}`, () => {
    const dir = join(mkdtempSync(join(tmpdir(), "fraction-power-solve-")), "p");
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
    const out = join(mkdtempSync(join(tmpdir(), "fraction-power-solve-js-")), "p.mjs");
    const made = spawnSync(process.execPath, [lab, "compile", dir, "-o", out], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
    assert.equal(made.status, 0, made.stderr);
    const run = spawnSync(process.execPath, [out], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, ev.stdout);
  });
}
