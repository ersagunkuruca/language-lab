// A loop's counting Ints untagged on C (BACKLOG C207e, compiler/src/
// untagged-ints.ts): divisors' and nicomachus's folds count with int64_ts
// in a copy the loop goes to when its counts are small, and print what
// `ters run` prints.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ters = join(import.meta.dirname, "../../ters/cli/ters.ts");

for (const [name, args] of [["divisors", ["2000", "100"]], ["nicomachus", []]] as const) {
  test(`${name}'s loop counts with int64_ts on C, and prints what ters run prints`, () => {
    const ex = join(import.meta.dirname, "../../ters/examples", name), out = join(mkdtempSync(join(tmpdir(), "untagged-")), name);
    const made = spawnSync(process.execPath, [ters, "native", ex, "-o", out], { encoding: "utf8" });
    assert.equal(made.status, 0, made.stderr);
    const c = readFileSync(`${out}.c`, "utf8");
    assert.match(c, /_counted\(int64_t p\d/);
    assert.match(c, /lab__i64_sub\(/);
    const native = spawnSync(out, [...args], { encoding: "utf8", env: { ...process.env, TERS_WORKERS: "0" } }), run = spawnSync(process.execPath, [ters, "run", ex, ...args], { encoding: "utf8" });
    assert.equal(native.stdout, run.stdout);
  });
}

// C207i: collatz's `steps to one` multiplies its value, so every Int of the
// loop is an int64_t, and a round whose value would leave the small range
// starts again as written (`goto lab_bail`).
test("collatz's loop keeps its values as int64_ts on C, and prints what ters run prints", () => {
  const ex = join(import.meta.dirname, "../../ters/examples/collatz"), out = join(mkdtempSync(join(tmpdir(), "untagged-")), "collatz");
  const made = spawnSync(process.execPath, [ters, "native", ex, "-o", out], { encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  const c = readFileSync(`${out}.c`, "utf8");
  assert.match(c, /steps_to_one_counted\(int64_t p0, int64_t p1\)/);
  // C207q: 3n + 1 tests n once against the bounds it can be in.
  assert.match(c, /if \(p0 > \(lab__max - INT64_C\(1\)\) \/ INT64_C\(3\) \|\| p0 < \(lab__min - INT64_C\(1\)\) \/ INT64_C\(3\)\) goto lab_bail;\n\s*\w+ = p0 \* INT64_C\(3\) \+ INT64_C\(1\);/);
  assert.match(c, /lab_bail:\n  return lab_steps_to_one_as_written\(LAB_SMALL\(p0\), LAB_SMALL\(p1\)\);/);
  const args = ["3000", "100"];
  const native = spawnSync(out, args, { encoding: "utf8", env: { ...process.env, TERS_WORKERS: "0" } }), run = spawnSync(process.execPath, [ters, "run", ex, ...args], { encoding: "utf8" });
  assert.equal(native.stdout, run.stdout);
});

// C207j: in divisors' counted copy, the Float64 made from the count
// (`(double)l + 1.0`) isn't checked finite; only the product is.
test("divisors' counted loop checks only the product finite", () => {
  const ex = join(import.meta.dirname, "../../ters/examples/divisors"), out = join(mkdtempSync(join(tmpdir(), "untagged-")), "divisors");
  const made = spawnSync(process.execPath, [ters, "native", ex, "-o", out], { encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  const c = readFileSync(`${out}.c`, "utf8"), at = c.indexOf("_counted(int64_t p0, int64_t p1, double p2, double p3) {");
  assert.ok(at > 0);
  const body = c.slice(at, c.indexOf("\n}\n", at));
  assert.equal(body.match(/lab_stop\(/g)?.length, 1);
});

// C267: the greenhouse's walk over a cell's moth numbers gives `from + 1`
// straight to its next round, with no let: still a count.
test("a count stepped where it is given to the next round is an int64_t on C (greenhouse)", () => {
  const ex = join(import.meta.dirname, "../gaps/greenhouse"), out = join(mkdtempSync(join(tmpdir(), "untagged-")), "greenhouse");
  const made = spawnSync(process.execPath, [ters, "native", ex, "-o", out], { encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  const c = readFileSync(`${out}.c`, "utf8"), at = c.search(/static Flock lab_gathered_from_counted_b\([^)]*int64_t p4\) \{/);
  assert.ok(at > 0);
  const body = c.slice(at, c.indexOf("\n}\n", at));
  assert.match(body, /p4 = \w+;/);
  assert.match(body, /lab__i64_add\(p4, INT64_C\(1\)\)/);
  assert.doesNotMatch(body, /lab_int_add/);
});

// I573: a step is by a small literal. Two counts added (fibonacci's
// a + b, given to the next round) doubled into "a count went past 2^62"
// after some 90 rounds, natively and on WebAssembly, where `ters run`
// grows the Int.
test("two counts added aren't a count: fibonacci into a map past 2^62 runs natively", async () => {
  const { call } = await import("../../ters/mcp/server.ts");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const dir = join(mkdtempSync(join(tmpdir(), "untagged-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "fibs", kind: "function", params: ["n", "a", "b", "acc"] });
  ask("replace", { at: "fibs", find: "□", text: "if n = 0 then acc else fibs(n - 1, b, a + b, put(acc, n, a))" });
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: "print(show(first(value at(fibs(95, 0, 1, empty map), 1), else 0)))" });
  const out = join(dir, "..", "fibs");
  const made = spawnSync(process.execPath, [ters, "native", dir, "-o", out], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
  if (made.status !== 0 && /no C compiler|cc: not found/.test(made.stderr)) return;
  assert.equal(made.status, 0, made.stderr);
  const r = spawnSync(out, [], { encoding: "utf8" });
  assert.equal(r.stdout, "19740274219868223167\n", r.stderr);
});

// I5002: spectral-norm's inner loops count with int64_ts, and give them to
// `entry` as they are, put in place there. It took tagged Ints, whose
// seven operations were over half the program's time.
test("a loop's counts go untagged to a function computing on them (spectral-norm, I5002)", () => {
  const ex = join(import.meta.dirname, "../gaps/kernels-spectral-norm"), out = join(mkdtempSync(join(tmpdir(), "untagged-")), "spectral");
  const made = spawnSync(process.execPath, [ters, "native", ex, "-o", out], { encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  const c = readFileSync(`${out}.c`, "utf8");
  assert.match(c, /static LAB_INLINE double lab_entry_untagged\(int64_t p0, int64_t p1\) \{/);
  // With small counts, its copy with nothing checked (I2005); past them the
  // loop goes on as it was.
  for (const loop of ["row_times", "column_times"]) for (const [as, entry] of [["", /lab_entry_untagged_small(_\d+)?\(p\d, p\d\)/], ["_as_counted", /lab_entry_untagged\(p\d, p\d\)/]] as const) {
    const at = c.search(new RegExp(`lab_${loop}_from_counted${as}(_b)?\\([^)]*\\) \\{`)), body = c.slice(at, c.indexOf("\n}\n", at));
    assert.ok(at > 0, loop + as);
    assert.match(body, entry, loop + as);
  }
  const native = spawnSync(out, ["40"], { encoding: "utf8" }), run = spawnSync(process.execPath, [ters, "run", ex, "40"], { encoding: "utf8" });
  assert.equal(native.stdout, run.stdout);
  assert.match(native.stdout, /^1\.27/);
});
