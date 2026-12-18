// distances (compiler/gaps/distances), GAPS.md round 28's program: the Levenshtein
// distance of every pair of lines in a file, added up. The evaluator, the
// core IR's module and the hand-written ideal must print the same and
// exit the same way.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { skip as cSkip } from "./c-harness.ts";
import { folder, texts, ways } from "../gaps/distances.ts";

const w = await ways();
const all = (args: string[], files: Record<string, string>, slow = false) => {
  const want = w.ideal(args, files);
  for (const way of slow ? (["core"] as const) : (["evaluator", "core"] as const)) assert.deepEqual(w[way](args, files), want, way);
  return want;
};

test("distances: kitten, sitting, flaw, lawn", () => {
  const r = all(["k.txt"], { "k.txt": readFileSync(join(folder, "kitten.txt"), "utf8") });
  assert.equal(r.code, 0);
  // kitten-sitting 3, kitten-flaw 6, kitten-lawn 5, sitting-flaw 7, sitting-lawn 6, flaw-lawn 2
  assert.equal(r.out[0], "texts: 4, pairs: 6, total distance: 29");
  assert.match(r.out[1], /^credits: edit distance after Levenshtein \(1965\)/);
});

test("distances: empty lines are left out, one text has no pairs, and an empty file none", () => {
  assert.equal(all(["a"], { a: "abc\n\n\nabd\n" }).out[0], "texts: 2, pairs: 1, total distance: 1");
  assert.equal(all(["a"], { a: "abc" }).out[0], "texts: 1, pairs: 0, total distance: 0");
  assert.equal(all(["a"], { a: "" }).out[0], "texts: 0, pairs: 0, total distance: 0");
});

test("distances: a distance is the longer length when nothing is shared, and 0 to itself", () => {
  assert.equal(all(["a"], { a: "aaaa\nbbbbbbb\naaaa\n" }).out[0], "texts: 3, pairs: 3, total distance: 14");
});

test("distances: made-up texts", () => {
  for (const seed of [1, 2, 3]) all(["t"], { t: texts(8, seed, 1, 4) });
  all(["t"], { t: texts(30, 7, 3) }, true);
});

test("distances: usage", () => {
  const r = all([], {});
  assert.deepEqual([r.out, r.code], [["usage: distances <file>"], 2]);
});

// I1253 (GAPS round 28 D4): on C's threads the pairs are shared out by
// rows, `pair distances`' flat map written as the flatten of a map
// (flat-maps.ts), the long rows first, each thread taking the next row as
// it frees up; not each row's map in turn, waited for. The same sum on
// one thread and on four.
test("distances: native shares the pairs by rows (I1253)", { skip: cSkip }, () => {
  const out = mkdtempSync(join(tmpdir(), "distances-")), exe = join(out, "d"), file = join(out, "t.txt");
  writeFileSync(file, texts(24, 5, 3));
  const built = spawnSync(process.execPath, [join(import.meta.dirname, "../../ters/cli/ters.ts"), "native", folder, "-o", exe], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
  assert.equal(built.status, 0, built.stderr);
  const c = readFileSync(exe + ".c", "utf8");
  const body = c.slice(c.indexOf("static Array_2 lab_pair_distances(Array p0) {"));
  assert.match(body.slice(0, body.indexOf("\n}\n")), /lab_par_map_\d+\(/, "pair distances' rows a map on the threads");
  const want = w.ideal(["t.txt"], { "t.txt": readFileSync(file, "utf8") }).out[0];
  for (const workers of ["0", "3"]) {
    const r = spawnSync(exe, [file], { encoding: "utf8", env: { ...process.env, TERS_WORKERS: workers } });
    assert.equal(r.stdout.split("\n")[0], want, `${workers} workers`);
  }
});
