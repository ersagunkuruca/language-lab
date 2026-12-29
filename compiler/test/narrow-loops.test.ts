// A loop whose counts are small runs without its overflow checks, and goes
// on as it was once one isn't (I2005, narrow-loops.ts): spectral-norm's
// `entry` summed over ranges below 0, across 2^30 where the loop changes
// over, and up where the products are big Ints. Native and evaluator print
// the same.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

function both(defs: [name: string, params: string[], body: string][], main: string[]): { evaluator: string; native: string; c: string } {
  const dir = join(mkdtempSync(join(tmpdir(), "narrow-loops-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  for (const [name, params, body] of defs) {
    ask("define", { name, kind: "function", params });
    ask("replace", { at: name, find: "□", text: body });
  }
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: main.join("; ") });
  const ev = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8" });
  assert.equal(ev.status, 0, ev.stderr);
  const exe = join(dir, "../exe");
  const made = spawnSync(process.execPath, [lab, "native", dir, "-o", exe], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
  assert.equal(made.status, 0, made.stderr);
  const r = spawnSync(exe, [], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return { evaluator: ev.stdout, native: r.stdout, c: readFileSync(`${exe}.c`, "utf8") };
}

// (Not 2^62: a loop that counts across it stops, by untagged-ints.ts.)
const EDGES = ["0", "-7", "2 ^ 30 - 5", "2 ^ 31 - 5", "2 ^ 61 - 5", "2 ^ 70"];

test("a sum of Float64s made from two counts, over every edge of the range", () => {
  const r = both([
    ["entry", ["i", "j"], "divided or(1, as float64(shifted down((i + j) * (i + j + 1), 1) + i + 1), 0)"],
    ["total", ["i", "j", "n", "acc"], "if n < 1 then acc else total(i, j + 1, n - 1, acc + entry(i, j))"],
  ], EDGES.flatMap((a) => ["3", a].map((b) => `print(show(total(${b}, ${a}, 12, 0.5)))`)));
  assert.equal(r.native, r.evaluator);
  assert.match(r.c, /lab_entry_untagged_small/, "the loop has a copy of entry with nothing checked");
  const small = /static LAB_INLINE double lab_entry_untagged_small\w*\([^)]*\) \{[^}]*\}/.exec(r.c)?.[0] ?? "";
  assert.ok(small, "found whole");
  assert.doesNotMatch(small, /goto|lab_stop|lab_divided_or/);
});

test("a divisor that can be 0 is still asked about", () => {
  const r = both([
    ["entry", ["i", "j"], "divided or(1, as float64((i - j) * (i + j + 1)), 100)"],
    ["total", ["i", "j", "n", "acc"], "if n < 1 then acc else total(i, j + 1, n - 1, acc + entry(i, j))"],
  ], EDGES.map((a) => `print(show(total(${a} + 4, ${a}, 12, 0.5)))`));
  assert.equal(r.native, r.evaluator);
});

test("an Int made from the counts, added up past the small Ints", () => {
  const r = both([
    ["place", ["i", "j"], "remainder((i + j) * (i + 3 * j + 1), 1009) + shifted down(i * j, 3)"],
    ["total", ["i", "j", "n", "acc"], "if n < 1 then acc else total(i + 1, j + 2, n - 1, acc * 3 + first(place(i, j), else 0))"],
  ], EDGES.map((a) => `print(show(total(${a}, 5, 60, 1)))`));
  assert.equal(r.native, r.evaluator);
});
