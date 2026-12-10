// A map whose keys are a definition's own type variable, fixed by its
// callers (I572): `mode(xs) = entries of(counts(xs, empty map))` given
// `map([2, 4, 4], as float64)` (Float32s, I571) got a hash table, which
// keeps only Int, Text and tuples of them, since no definition named the
// map's type with that key; the
// compiled targets then refused it ("calls table entries of, which takes
// or gives Table"). The key is now checked as each use fixes it. Given
// Ints it still compiles, with its table.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

const compiled = (main: string) => {
  const dir = join(mkdtempSync(join(tmpdir(), "table-generic-keys-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  for (const [name, params, text] of [
    ["counts", ["xs", "m"], "match xs\n  nil → m\n  cons(x, rest) → counts(rest, put(m, x, first(value at(m, x), else 0) + 1))"],
    ["mode", ["xs"], "entries of(counts(xs, empty map))"],
    ["main", [], main],
  ] as [string, string[], string][]) {
    ask("define", { name, kind: "function", params });
    ask("replace", { at: name, find: "□", text });
  }
  const js = join(dir, "..", "p.mjs");
  const cj = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
  assert.equal(cj.status, 0, cj.stderr);
  return spawnSync(process.execPath, [js], { encoding: "utf8" }).stdout;
};

test("a map keyed by a helper's own type variable, given floats, compiles (I572)", () => {
  assert.equal(compiled("print(show(mode(map([2, 4, 4], as float64))))"), "[(2, 1), (4, 2)]\n");
});

test("given Ints it compiles too", () => {
  assert.equal(compiled("print(show(mode([2, 4, 4])))"), "[(2, 1), (4, 2)]\n");
});
