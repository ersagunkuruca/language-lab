// first run backwards (I441): with the search's inputs unknown, the
// evaluator waited for them, so weekday(d) = 1 (the first of a remainder)
// listed nothing where compiled JavaScript listed the Mondays. Either the
// search gives the answer, checked to be its first, or it gives none and
// the else gives it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

const CASES = [
  // A remainder's answers don't end (R14 §2): the first one.
  ["print(show(optional(() => inverse((d) => weekday(d), 1))))", "some(date(1969, 12, 29))"],
  // Each prefix of banana is first found at 0.
  ["print(show(all(inverse((x) => first(find(\"banana\", x), else -1), 0))))", "[\"\", \"b\", \"ba\", \"ban\", \"bana\", \"banan\", \"banana\"]"],
  ["print(show(optional(() => { x = inverse((x) => first(remainder(x, 7), else 0), 3); if 9 < x then x else fail() })))", "some(10)"],
  // optional the same (I442): some(2) is a search whose first answer is 2.
  ["print(show(all(inverse((x) => optional(find(\"banana\", x)), some(2)))))", "[\"n\", \"na\", \"nan\", \"nana\"]"],
  // A first that runs forward once a search found its inputs runs its own
  // search alone: with the search's other waits kept, every answer was
  // skipped and first gave its else, so 3 (whose remainder is 1) came back
  // (flock-page's corner, the I441 reland's break).
  ["print(show(all(inverse((i) => (if first(remainder(i, 2), else 0) = 1 then 5 else 0) + (if first(quotient(i, 2), else 0) = 1 then 1 else 0), 1))))", "[2]"],
];

for (const [text, want] of CASES) {
  test(`compiled JS as the evaluator: ${text}`, () => {
    const dir = join(mkdtempSync(join(tmpdir(), "first-solve-")), "p");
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
    const out = join(mkdtempSync(join(tmpdir(), "first-solve-js-")), "p.mjs");
    const made = spawnSync(process.execPath, [lab, "compile", dir, "-o", out], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
    assert.equal(made.status, 0, made.stderr);
    const run = spawnSync(process.execPath, [out], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, ev.stdout);
  });
}

// Near 0 the solver tells numbers apart to 1e-10 (Ersagun's card
// 2026-12-07): with first answering backwards, simplify(z) = number(1e-9)
// listed product(number(0), x), whose simplify is number(0).
test("simplify run backwards: number(0) is no answer for number(1e-9)", () => {
  const r = call("open", { path: join(import.meta.dirname, "../../ters/examples/algebra") });
  assert.ok(!r.error, r.text);
  const got = call("eval", { text: "map(all(() => with fuel(50, () => inverse(simplify, number(1e-9)))), simplify)" }).text;
  assert.match(got, /^= \[number\(1e-9\)/);
  assert.doesNotMatch(got, /number\(0\)/);
});
