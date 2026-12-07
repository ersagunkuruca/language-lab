// uppercase and lowercase at a locale, and normalized, run backwards
// (I440), in the evaluator and in compiled JavaScript: they listed
// nothing, the host's builtins running only forward. Each piece of the
// answer was itself or a character the function makes it, the answer
// itself first, every text checked by running it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

const CASES = [
  // Turkish: the dotless ı is I's, the dotted İ is i's.
  ["print(show(all(inverse((x) => lowercase(x, locale(\"tr\")), \"ı\"))))", "[\"ı\", \"I\"]"],
  ["print(show(all(inverse((x) => uppercase(x, locale(\"tr\")), \"İ\"))))", "[\"İ\", \"i\"]"],
  // One character made two: ß uppercase is SS.
  ["print(show(all(inverse((x) => uppercase(x, locale(\"de\")), \"SS\"))))", "[\"SS\", \"Ss\", \"Sſ\", \"sS\", \"ss\", \"sſ\", \"ſS\", \"ſs\", \"ſſ\", \"ß\"]"],
  // Final sigma: Σ is ς after a letter.
  ["print(show(all(inverse((x) => lowercase(x, locale(\"el\")), \"ας\"))))", "[\"ας\", \"αΣ\", \"Ας\", \"ΑΣ\"]"],
  // An answer uppercase never gives.
  ["print(show(all(inverse((x) => uppercase(x, locale(\"en\")), \"a\"))))", "[]"],
  ["print(show(all(inverse((x) => normalized(x), \"é\"))))", "[\"é\"]"],
];

for (const [text, want] of CASES) {
  test(`compiled JS as the evaluator: ${text}`, () => {
    const dir = join(mkdtempSync(join(tmpdir(), "case-solve-")), "p");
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
    const out = join(mkdtempSync(join(tmpdir(), "case-solve-js-")), "p.mjs");
    const made = spawnSync(process.execPath, [lab, "compile", dir, "-o", out], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
    assert.equal(made.status, 0, made.stderr);
    const run = spawnSync(process.execPath, [out], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, ev.stdout);
  });
}
