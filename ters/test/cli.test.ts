// The ters command line, on the word count in examples/wc: run by the
// evaluator and compiled, the two must print, exit and fail alike, and
// agree with what Unix wc counts.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const lab = join(import.meta.dirname, "../cli/ters.ts");
const wc = join(import.meta.dirname, "../examples/wc");
const dir = mkdtempSync(join(tmpdir(), "lab-"));
writeFileSync(join(dir, "a.txt"), "hello world\nsecond  line here\n");
writeFileSync(join(dir, "b.txt"), "one\ttwo");

const node = (args: string[], input = "") => {
  const r = spawnSync(process.execPath, args, { cwd: dir, input, encoding: "utf8" });
  return { out: r.stdout, err: r.stderr, code: r.status };
};

test("ters check lists the definitions and their types", () => {
  const r = node([lab, "check", wc]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^main : \(List Text\) -\[Console, Files, Abort\]-> Int$/m);
  assert.match(r.out, /^count : \(Text\) -> Tally$/m);
});

test("lab, the command's old name, still runs it", () => {
  const r = node([join(import.meta.dirname, "../cli/ters.ts"), "check", wc]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^count : \(Text\) -> Tally$/m);
});

test("wc, run and compiled: counts, totals, options, a missing file, standard input", () => {
  const compiled = join(dir, "wc.mjs");
  const c = node([lab, "compile", wc, "-o", compiled]);
  assert.equal(c.code, 0, c.err);
  const ways = { run: (args: string[], input?: string) => node([lab, "run", wc, ...args], input), compiled: (args: string[], input?: string) => node([compiled, ...args], input) };
  for (const [way, wcOf] of Object.entries(ways)) {
    const two = wcOf(["a.txt", "b.txt"]);
    assert.deepEqual(two, { code: 0, err: "", out: "       2       5      30 a.txt\n       0       2       7 b.txt\n       2       7      37 total\n" }, way);
    const missing = wcOf(["-l", "-w", "a.txt", "missing.txt"]);
    assert.deepEqual(missing, { code: 1, err: "wc: no such file or folder: missing.txt\n", out: "       2       5 a.txt\n       2       5 total\n" }, way);
    assert.deepEqual(wcOf([], "x y\nz"), { code: 0, err: "", out: "       1       3       5\n" }, way);
  }
});

// A main that is a value (lockstep-text's is a Text) is printed compiled too,
// as ters run, wasi and native print it; compiled JavaScript printed
// nothing (found in a sweep of every example, 2026-11-12).
test("ters compile prints a main that is a value, as ters run does", () => {
  const lockstep = join(import.meta.dirname, "../examples/lockstep-text");
  const run = node([lab, "run", lockstep]);
  assert.equal(run.code, 0, run.err);
  assert.match(run.out, /^position .+, velocity .+\n$/);
  const compiled = join(dir, "lockstep.mjs");
  assert.equal(node([lab, "compile", lockstep, "-o", compiled]).code, 0);
  assert.deepEqual(node([compiled]), { code: 0, err: "", out: run.out });
});

// examples/numbers is written on Peano Nat; its representations let
// ters store Nat as an Int (NUMBERS.md), so 18! runs, evaluated and compiled.
test("ters runs and compiles numbers on the representation the chooser picks", () => {
  const numbers = join(import.meta.dirname, "../examples/numbers");
  const want = "18! = 6402373705728000\n2^50 = 1125899906842624\n100 is even: yes\n";
  assert.deepEqual(node([lab, "run", numbers]), { code: 0, err: "", out: want });
  const compiled = join(dir, "numbers.mjs");
  assert.equal(node([lab, "compile", numbers, "-o", compiled]).code, 0);
  assert.deepEqual(node([compiled]), { code: 0, err: "", out: want });
  const small = (as: string[]) => node([lab, "run", ...as, numbers, "--main", "small"]).out;
  assert.equal(small(["--as-defined"]), small([]));
  // ters check says what the compiler chose (REPRESENTATIONS.md, L108c).
  assert.match(node([lab, "check", numbers]).out, /^Nat is stored as int, the cheapest for the jobs main uses$/m);
});

// A main that is a value, not a function: ters run prints what it is (T7e15).
test("ters run prints a main that is a value: lockstep-text's text", () => {
  const r = node([lab, "run", join(import.meta.dirname, "../examples/lockstep-text")]);
  assert.equal(r.code, 0);
  assert.match(r.out, /^position -?\d+\.\d+, velocity -?\d+\.\d+, position in steps of 2⁻³² -?\d+\n$/);
});

test("ters refuses a program it can't run, and says why", () => {
  const r = node([lab, "run", join(import.meta.dirname, "../examples/queens"), "--main", "queens"]);
  assert.equal(r.code, 2);
  assert.match(r.err, /queens can't be run from the command line: it gets the arguments as a List of Texts|unhandled effect: Choice/);
  assert.equal(node([lab, "run", join(dir, "nothing.json")]).code, 2);
});

test("a compiled program has the stack the evaluator doesn't need: calc on 20,000 nested parentheses", () => {
  const calc = join(import.meta.dirname, "../examples/calc");
  const compiled = join(dir, "calc.mjs");
  assert.equal(node([lab, "compile", calc, "-o", compiled]).code, 0);
  // one file with its runtime, importing nothing from this checkout
  assert.doesNotMatch(readFileSync(compiled, "utf8"), /^import .* from "(file:|\/)/m);
  // and only the modules it uses: not the published library (C82, 3.3 MB
  // before; 6 MB with the core IR's solver, C137d2). calc solves (its
  // `inverse`), so it carries the evaluator's solver and its own nodes,
  // about 0.9 MB.
  assert.ok(readFileSync(compiled, "utf8").length < 1_200_000, "calc's bundle carries the library");
  const deep = "(".repeat(20000) + "6 * 7" + ")".repeat(20000) + "\n1 / 0\n";
  assert.deepEqual(node([compiled], deep), { code: 1, out: "42\n", err: "calc: line 2: division by zero\n" });
});

test("compiled, output and errors come in the order they happen, as when run", () => {
  const calc = join(import.meta.dirname, "../examples/calc");
  const compiled = join(dir, "calc-order.mjs");
  assert.equal(node([lab, "compile", calc, "-o", compiled]).code, 0);
  const input = "1\n1 / 0\n2\nx\n3\n";
  // both streams into one file, the way a terminal shows them
  const merged = (args: string[]) => {
    const file = join(dir, `merged-${args.length}.txt`);
    const fd = openSync(file, "w");
    spawnSync(process.execPath, args, { cwd: dir, input, stdio: ["pipe", fd, fd] });
    closeSync(fd);
    return readFileSync(file, "utf8");
  };
  const want = "1\ncalc: line 2: division by zero\n2\ncalc: line 4: unknown name x\n3\n";
  assert.equal(merged([lab, "run", calc]), want);
  assert.equal(merged([compiled]), want);
});

test("conjugate, run and compiled: each edit done in another space and brought back", () => {
  // examples/conjugate (BACKLOG.md L23): f⁻¹ ∘ g ∘ f, with f⁻¹ from f run backwards.
  const conj = join(import.meta.dirname, "../examples/conjugate");
  const compiled = join(dir, "conjugate.mjs");
  assert.equal(node([lab, "compile", conj, "-o", compiled]).code, 0);
  const want = [
    "brighter(0.5) = 0.685175492; doubling the stored 0.5 gives 1, too bright",
    "quarter turn about (2, 1) of (3, 1) = 2, 2",
    "multiband([4, 2, 5, 5, 1, 3]) = 3.5 2.5 5 5 1.5 2.5",
  ].join("\n") + "\n";
  assert.deepEqual(node([lab, "run", conj]), { code: 0, err: "", out: want });
  assert.deepEqual(node([compiled]), { code: 0, err: "", out: want });
});

// Every command main.ts takes is in the usage `ters` alone prints (L246).
test("ters alone lists every command it runs", () => {
  const r = node([lab]);
  assert.equal(r.code, 0, r.err);
  const main = readFileSync(join(import.meta.dirname, "../cli/main.ts"), "utf8");
  const commands = new Set([...main.matchAll(/command === "([a-z-]+)"|^ {2}case "([a-z-]+)":/gm)].map((m) => m[1] ?? m[2]).filter((c) => c !== "help" && !c.startsWith("-")));
  for (const c of ["diff", "merge", "git-diff", "git-setup", "run", "test"]) assert.ok(commands.has(c), `the test finds ${c} in main.ts`);
  for (const c of commands) assert.match(r.out, new RegExp(`^  ters ${c}\\b`, "m"), `ters alone doesn't list ${c}`);
});
