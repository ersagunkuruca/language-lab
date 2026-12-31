// Example programs built natively with threads (c-threads.test.ts's second
// half, split for the time a test file may take): each prints what the
// evaluator prints, on 3 workers and on none, and its C has the loops the
// passes make.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { skip } from "./c-harness.ts";

// collatz natively (C42d): `walks of`'s fold, a record of the steps added
// and the most kept, runs its items on threads and gives what the
// evaluator prints.
test("collatz's fold of a record of Ints runs on threads natively and prints the evaluator's (C42d)", { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), "c-walks-")), ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), at = join(import.meta.dirname, "../../ters/examples/collatz");
  const built = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "native", at, "-o", join(dir, "collatz")]);
  assert.equal(built.status, 0, built.stderr.toString());
  assert.match(readFileSync(join(dir, "collatz.c"), "utf8"), /lab_par_map_\d+\(Array_\d+ xs, lab_cell \*f, Walks z, lab_cell \*jf\)/);
  const evaluator = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "run", at, "3000", "100"]).stdout.toString();
  const runs = (args: string[], workers: string) => spawnSync(join(dir, "collatz"), args, { env: { ...process.env, TERS_WORKERS: workers, TERS_BRANCHES: "say" } });
  for (const workers of ["3", "0"]) assert.equal(runs(["3000", "100"], workers).stdout.toString(), evaluator, `${workers} workers`);
  // Big enough to be worth the threads: the same as on one.
  const many = runs(["300000", "300"], "3");
  assert.match(many.stderr.toString(), /items on threads: [1-9]/);
  assert.equal(many.stdout.toString(), runs(["300000", "300"], "0").stdout.toString());
});

// fingerprint natively (C42e): its numbers' walks a map of an array,
// shared on the threads, and the hash put together in turn.
test("fingerprint's walks run on threads natively and it prints the evaluator's (C42e)", { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), "c-fingerprint-")), ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), at = join(import.meta.dirname, "../../ters/examples/fingerprint");
  const built = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "native", at, "-o", join(dir, "fingerprint")]);
  assert.equal(built.status, 0, built.stderr.toString());
  const evaluator = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "run", at, "12", "--evaluator"]).stdout.toString();
  const runs = (args: string[], workers: string) => spawnSync(join(dir, "fingerprint"), args, { env: { ...process.env, TERS_WORKERS: workers, TERS_BRANCHES: "say" } });
  for (const workers of ["3", "0"]) assert.equal(runs(["12"], workers).stdout.toString(), evaluator, `${workers} workers`);
  const many = runs(["400"], "3");
  assert.match(many.stderr.toString(), /items on threads: [1-9]/);
  assert.equal(many.stdout.toString(), runs(["400"], "0").stdout.toString());
});

// tally natively (C42h, C42i): a fold counting words into a Map, counted
// in runs on the threads, each run's Map its own, the Maps added
// together: a hash table's by the C runtime, a tree's (tally with its Map
// held to one in its decisions, I3017) by its compiled join.
for (const [name, at, joined, held] of [["tally", "../../ters/examples/tally", /lab_merge_t\d+\(/, false], ["tally with its Map a tree", "../../ters/examples/tally", /lab_counts_added\w*\(/, true], ["tally-by-key", "../gaps/tally-by-key", /lab_merge_t\d+\(/, false]] as const) {
  test(`${name} counts its words in runs on threads natively, the Maps added together, and prints the evaluator's (C42h, C42i)`, { skip }, () => {
    const dir = mkdtempSync(join(tmpdir(), "c-tally-")), ters = join(import.meta.dirname, "../../ters/cli/ters.ts");
    let from = join(import.meta.dirname, at);
    if (held) {
      cpSync(from, join(dir, "source"), { recursive: true });
      from = join(dir, "source");
      const made = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "decisions", from]);
      assert.equal(made.status, 0, made.stderr.toString());
      const file = `${from}.decisions`, said = readFileSync(file, "utf8"), tree = said.replace("std.map representation: Map as hash table", "held std.map representation: Map as weight-balanced tree");
      assert.notEqual(tree, said);
      writeFileSync(file, tree);
    }
    const built = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "native", from, "-o", join(dir, "tally")]);
    assert.equal(built.status, 0, built.stderr.toString());
    const c = readFileSync(join(dir, "tally.c"), "utf8");
    assert.match(c, /lab_par_chunks_\d+\(/);
    assert.match(c, joined);
    const evaluator = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "run", from, "3000", "--evaluator"]).stdout.toString();
    assert.match(evaluator, /^505 different words of 3000; w0 3, w1 5/);
    const runs = (args: string[], workers: string) => spawnSync(join(dir, "tally"), args, { env: { ...process.env, TERS_WORKERS: workers, TERS_BRANCHES: "say" } });
    for (const workers of ["3", "0"]) assert.equal(runs(["3000"], workers).stdout.toString(), evaluator, `${workers} workers`);
    // Big enough for runs on the threads: the same as on one.
    const many = runs(["600000"], "3");
    assert.match(many.stderr.toString(), /items on threads: [1-9]/);
    assert.equal(many.stdout.toString(), runs(["600000"], "0").stdout.toString());
  });
}

// divisors natively (C207b, C207c): `array of` a range is the array filled
// at once, no list made; the sum of a map is one fold, no mapped array
// made (fuse-steps.ts); and the answer is the evaluator's.
test("divisors natively fills `array of` a range straight away, sums its map in one fold, and prints the evaluator's (C207b to C207d)", { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), "c-range-")), ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), at = join(import.meta.dirname, "../../ters/examples/divisors");
  const built = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "native", at, "-o", join(dir, "divisors")]);
  assert.equal(built.status, 0, built.stderr.toString());
  const c = readFileSync(join(dir, "divisors.c"), "utf8");
  assert.match(c, /lab_array_range_a\d+\(/);
  assert.doesNotMatch(c, /lab_int_range\(/);
  assert.doesNotMatch(c, /lab_array_map\(/);
  // C207d: its fold over the range counts down, no array filled.
  assert.match(c, /double lab_divisors_at_Float64_fold_items\(lab_int p0, lab_int p1/);
  const evaluator = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "run", at, "300", "40"]).stdout.toString();
  assert.match(evaluator, /some\(/);
  for (const workers of ["3", "0"]) assert.equal(spawnSync(join(dir, "divisors"), ["300", "40"], { env: { ...process.env, TERS_WORKERS: workers } }).stdout.toString(), evaluator, `${workers} workers`);
});

test("fibonacci's two calls of itself run on threads natively, the evaluator's number (C61e3)", { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), "c-both-")), ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), at = join(import.meta.dirname, "../../ters/examples/fibonacci");
  const made = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "native", at, "-o", join(dir, "fibonacci")]);
  assert.equal(made.status, 0, made.stderr.toString());
  assert.match(readFileSync(join(dir, "fibonacci.c"), "utf8"), /lab_both_\d+\(/);
  const evaluator = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "run", at, "15"]).stdout.toString();
  assert.equal(evaluator, "610\n");
  for (const workers of ["3", "0"]) assert.equal(spawnSync(join(dir, "fibonacci"), ["15"], { env: { ...process.env, TERS_WORKERS: workers } }).stdout.toString(), evaluator, `${workers} workers`);
  const side = spawnSync(join(dir, "fibonacci"), ["32"], { env: { ...process.env, TERS_WORKERS: "3", TERS_BRANCHES: "say" } });
  assert.equal(side.stdout.toString(), "2178309\n");
  assert.ok(Number(/items on threads: (\d+)/.exec(side.stderr.toString())?.[1]) > 0, side.stderr.toString());
});

// queens-count natively (C207f): `safe`'s fold to a function of the
// distance, applied at once, is a loop from the first queen placed, no
// closure per queen, and the count is the evaluator's.
test("queens-count natively checks a column by a loop over the queens placed, and counts the evaluator's boards (C207f, C207n, C207p, C207r)", { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), "c-forward-")), ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), at = join(import.meta.dirname, "../../ters/examples/queens-count");
  const built = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "native", at, "-o", join(dir, "queens")]);
  assert.equal(built.status, 0, built.stderr.toString());
  const c = readFileSync(join(dir, "queens.c"), "utf8");
  assert.match(c, /lab_safe_fold_forward\(/);
  assert.doesNotMatch(c, /lab_safe_fold_items\(/);
  // C207n: its search runs on the threads (`par:count:search`), and still
  // its columns are known finite and the loop gives false once it is.
  const loop = /\nstatic int32_t lab_safe_fold_forward_finite_counted_b\([^)]*\) \{[\s\S]*?\n\}\n/.exec(c);
  assert.ok(loop, "the counted loop");
  assert.doesNotMatch(loop[0], /lab_stop/);
  assert.match(loop[0], /\} else \{[^{}]*return 0;/);
  // C207p: its choice of a column counts through the range, no list made.
  assert.match(c, /lab__i64_range_split\(/);
  const place = /\nstatic int32_t lab_queens_fold_items(?:_b)?\([^)]*\) \{[\s\S]*?\n\}\n/.exec(c);
  assert.ok(place, "the placement");
  assert.doesNotMatch(place[0], /lab_array_items_a\d+\(/);
  // C207r: the placed columns lent to `safe` and its loop, not counted.
  assert.match(c, /= lab_safe_b\(l\d+, p\d+\);/);
  assert.doesNotMatch(loop[0], /lab_drop\(p0\)/);
  const evaluator = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "run", at, "6"]).stdout.toString();
  assert.match(evaluator, /boards of 6 queens: 4/);
  for (const workers of ["3", "0"]) for (const n of ["6", "8"]) {
    const out = spawnSync(join(dir, "queens"), [n], { env: { ...process.env, TERS_WORKERS: workers } }).stdout.toString();
    assert.equal(out, n === "6" ? evaluator : "boards of 8 queens: 92\n", `${workers} workers, ${n}`);
  }
});

// queens-first natively (C207h): `safe`'s loop checks the column and the
// distance on its first step only, its later steps running a copy that
// knows them finite, and the board is the evaluator's.
test("queens-first natively checks a loop's unchanged numbers once, its columns never, and finds the evaluator's board (C207h, C207l, C207m)", { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), "c-finite-")), ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), at = join(import.meta.dirname, "../../ters/examples/queens-first");
  const built = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "native", at, "-o", join(dir, "queens")]);
  assert.equal(built.status, 0, built.stderr.toString());
  const c = readFileSync(join(dir, "queens.c"), "utf8");
  assert.match(c, /lab_safe_fold_forward_finite\w*\(/);
  // C207l: the columns are finite and not below zero (made by `range`,
  // pushed back as they are), so the loop's steps check neither an item
  // nor its distance from the column.
  const loop = /\nstatic int32_t lab_safe_fold_forward_finite_counted_b\([^)]*\) \{[\s\S]*?\n\}\n/.exec(c);
  assert.ok(loop, "the counted loop");
  assert.doesNotMatch(loop[0], /lab_stop/);
  // C207m: and once its answer is false it gives false there and then.
  assert.match(loop[0], /\} else \{[^{}]*return 0;/);
  const evaluator = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "run", at, "8"]).stdout.toString();
  assert.match(evaluator, /\[3, 1, 6, 2, 5, 7, 4, 0\]/);
  for (const workers of ["3", "0"]) assert.equal(spawnSync(join(dir, "queens"), ["8"], { env: { ...process.env, TERS_WORKERS: workers } }).stdout.toString(), evaluator, `${workers} workers`);
});

// langford natively (C43i): a first whose answer is an array goes on the
// threads, split by its first two choices, and finds the evaluator's
// pairing, or none where every piece fails (n = 9; 10 has none either, and
// took the evaluator a minute, I9082).
test("langford natively splits its first by two choices, checks no sum in `free`, and finds the evaluator's pairing or none (C43i, C207y)", { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), "c-first-")), ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), at = join(import.meta.dirname, "../../ters/examples/langford");
  const built = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "native", at, "-o", join(dir, "langford")]);
  assert.equal(built.status, 0, built.stderr.toString());
  const c = readFileSync(join(dir, "langford.c"), "utf8");
  assert.match(c, /lab_par_fjob_\d+/);
  // C207y: `free`'s numbers are counts and range items plus 1, at most
  // 2^1000, so their sums need no check, and its loop stops once false.
  const loop = /\nstatic int32_t lab_free_at_Float64_fold_forward_finite_counted_b\([^)]*\) \{[\s\S]*?\n\}\n/.exec(c);
  assert.ok(loop, "the counted loop");
  assert.doesNotMatch(loop[0], /lab_stop/);
  assert.match(loop[0], /for \(;;\) \{\n\s*if \(p\d+\) \{/);
  for (const n of ["7", "9"]) {
    const evaluator = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "run", "--evaluator", at, n]).stdout.toString();
    assert.match(evaluator, n === "7" ? /\[11, 3, 1, 7, 4, 2, 0\]/ : /: \[\]/);
    for (const workers of ["3", "0"]) assert.equal(spawnSync(join(dir, "langford"), [n], { env: { ...process.env, TERS_WORKERS: workers } }).stdout.toString(), evaluator, `n = ${n}, ${workers} workers`);
  }
});

// I216: rota's `needed` counts a search on the threads, its plan and rota
// shared: not counted at all while the job runs, put back after, and
// counted by one thread again once the search is done. The rota is the
// one `ters run` prints, on 3 workers and on none.
test("a count's job counts nothing it shares, and rota on the threads prints what `ters run` prints (I216)", { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), "c-freeze-")), ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), at = join(import.meta.dirname, "../gaps/rota");
  const built = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "native", at, "-o", join(dir, "rota")]);
  assert.equal(built.status, 0, built.stderr.toString());
  assert.match(readFileSync(join(dir, "rota.c"), "utf8"), /lab_freeze\(\); lab_pool_run\(lab_par_cwork_\d+, j\); lab_thaw\(\);/);
  const plan = join(at, "plan.txt"), run = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ters, "run", at, plan]).stdout.toString();
  assert.match(run, /fairest: nobody works more than \d+ shifts/);
  for (const workers of ["3", "0"]) assert.equal(spawnSync(join(dir, "rota"), [plan], { env: { ...process.env, TERS_WORKERS: workers } }).stdout.toString(), run, `${workers} workers`);
});
