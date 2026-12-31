// Small programs aimed at what the compiler takes for granted: each asks for
// the case where a fact it assumes would be wrong, built as the command line
// builds it, on compiled JavaScript, C and WebAssembly. The evaluator's
// answer is the meaning, written here beside each.
//
// No constant may be worked out while building, so every number comes from
// `zero`, the length of the program's (absent) arguments.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { cc, skip } from "./c-harness.ts";

const ters = join(import.meta.dirname, "../../ters/cli/ters.ts");

// A program of these definitions, `name(inputs) = text` (a longer text goes on
// over indented lines), written in `top`.
function written(defs: string, top: string): string {
  const dir = join(top, "prog");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, `${JSON.stringify(args)}: ${r.text}`); };
  ask("open", { path: dir });
  const all = defs.trim().split(/\n(?=\S)/).map((d) => /^([\w ]+?)\(([^)]*)\) = ([\s\S]*)$/.exec(d)!).map(([, name, ps, text]) => ({ name, params: ps.split(",").map((s) => s.trim()).filter(Boolean), text }));
  for (const { name, params } of all) ask("define", { name, kind: "function", params });
  for (const { name, text } of all) ask("replace", { at: name, find: "□", text });
  return dir;
}

// The definitions, and each line main prints with what it should be. n is 0.
function agree(defs: string, lines: [string, string][]): void {
  const top = mkdtempSync(join(tmpdir(), "assumed-facts-"));
  const dir = written(`zero(arguments) = length(join all(arguments, ""))\n${defs.trim()}\nmain(arguments) = n = zero(arguments); z = as float64(n); print(join all([${lines.map(([l]) => l).join(", ")}], "\\n"))`, top);
  const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" }, out = (f: string) => join(top, f), node = process.execPath, host = out("run.mjs");
  writeFileSync(host, `import { WASI } from "node:wasi"; import { readFileSync } from "node:fs";
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start((await WebAssembly.instantiate(readFileSync(process.argv[2]), w.getImportObject())).instance);
`);
  const said = (cmd: string, args: string[]) => { const r = spawnSync(cmd, args, { env, encoding: "utf8", timeout: 120_000 }); return (r.stdout + (r.status === 0 ? "" : `stopped: ${r.stderr.slice(0, 400)}`)).trimEnd().split("\n"); };
  const want = lines.map(([l, v]) => `${l} is ${v}`), told = (got: string[]) => lines.map(([l], i) => `${l} is ${got[i]}`);
  assert.deepEqual(told(said(node, [ters, "run", "--evaluator", dir])), want, "the evaluator");
  for (const [how, f, run] of [["compile", "o.mjs", [node]], ["native", "exe", []], ["wasi", "o.wasm", [node, "--no-warnings", host]]] as [string, string, string[]][]) {
    const b = spawnSync(node, [ters, how, dir, "-o", out(f)], { env, encoding: "utf8" });
    assert.equal(b.status, 0, `${how}: ${b.stderr}`);
    const [cmd, ...args] = [...run, out(f)];
    assert.deepEqual(told(said(cmd, args)), want, how);
  }
}

// The checker calls a divide by x · x answered where x isn't 0, though x · x
// can be too small for a Float64 and round to 0: then there is no answer,
// which a search around it sees, however many functions away (I2038).
test("a divisor that isn't 0 until it is rounded has no answer inside a search", { skip }, () => agree(`
inverse square(x) = if x = 0 then 7 else 1 / (x * x)
one more(x) = inverse square(x) + 1
powered(x) = if 0 < x then 1 / x ^ 2.5 else 0
quartered(x) = if 0 < x then 1 / (x / 10 ^ 200) else 0
grown(x) = 1 / exp(x)
logged(x) = if 0 < x then log(x * x) else 0
here(x) = if 0 < x then first(1 / (x * x), else 3) else 0
each(x) = first(join all(map([x, x], (y) => show(inverse square(y))), " "), else "none")
`, [
  ["show(inverse square(z + 2))", "0.25"],
  ["show(first(inverse square(z + 2), else 3))", "0.25"],
  ["show(first(inverse square(z + 1 / 10 ^ 200), else 3))", "3"],
  ["show(first(one more(z + 1 / 10 ^ 200), else 3))", "3"],
  ["show(first(powered(z + 1 / 10 ^ 150), else 3))", "3"],
  ["show(first(quartered(z + 1 / 10 ^ 150), else 3))", "3"],
  ["show(first(grown(z - 1000), else 3))", "3"],
  ["show(first(logged(z + 1 / 10 ^ 200), else 3))", "3"],
  ["show(here(z + 1 / 10 ^ 200))", "3"],
  ["show(length(all(one more(z + 1 / 10 ^ 200))))", "0"],
  ["show(count(one more(z + 1 / 10 ^ 200)))", "0"],
  ["each(z + 1 / 10 ^ 200)", "none"],
]));

// A text's size is a uint32_t in C: 2^31 times "ab0" is over it, and said
// its length is 2147483648, its bytes written past the end of the memory
// they were given (I2040). Here the most a text can be is made 1,000 bytes.
test("a text longer than a C text can be stops, and isn't cut to what its size can say", { skip }, () => {
  const top = mkdtempSync(join(tmpdir(), "assumed-text-")), exe = join(top, "exe");
  const dir = written(`
doubled(t, k) = if k = 0 then t else doubled(t ++ t, k - 1)
twice(t) = t ++ t ++ "."
main(arguments) = k = length(join all(arguments, "")); t = doubled("ab", k); (u = twice(t); print(show(length(u)) ++ " " ++ show(length(join all([t, u], "-")))))
`, top);
  const b = spawnSync(process.execPath, [ters, "native", dir, "-o", exe], { env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" }, encoding: "utf8" });
  assert.equal(b.status, 0, b.stderr);
  const c = spawnSync(cc, ["-O1", "-fwrapv", "-DLAB_TEXT_MAX=1000u", "-o", exe, `${exe}.c`, "-lm", "-lpthread"], { encoding: "utf8" });
  assert.equal(c.status, 0, c.stderr);
  const run = (k: number) => { const r = spawnSync(exe, [k ? "x".repeat(k) : ""], { encoding: "utf8" }); return r.status === 0 ? r.stdout.trim() : `${r.status}: ${r.stderr.trim()}`; };
  assert.deepEqual([0, 3, 7, 8, 9, 20].map(run), ["5 8", "33 50", "513 770", "3: out of memory", "3: out of memory", "3: out of memory"]);
});

// An array read at a sum of a loop's counts takes it as an int64 (I3019,
// positions.ts): no Int is made of it on the way to the read, and the
// function that reads is written into the loop. What it answers at every
// edge is assumed/positions.txt's.
test("a loop's array reads at sums of its counts make no Int", { skip }, () => {
  const top = mkdtempSync(join(tmpdir(), "assumed-positions-")), exe = join(top, "exe");
  const dir = written(`
at(a, i) = first(item at(a, i), else 0)
second(a, i) = at(a, i)
run(a, i, j, n, most) = if n < most and at(a, i + n) = second(a, j - n) then run(a, i, j, n + 1, most) else n
main(arguments) = z = length(join all(arguments, "")); print(show(run(array of([4 + z, 5, 4, 5, 4]), z, 4 + z, z, 9)))`, top);
  const b = spawnSync(process.execPath, [ters, "native", dir, "-o", exe], { env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" }, encoding: "utf8" });
  assert.equal(b.status, 0, b.stderr);
  assert.equal(spawnSync(exe, [], { encoding: "utf8" }).stdout, "9\n");
  const c = readFileSync(`${exe}.c`, "utf8"), from = c.indexOf("static lab_int lab_run_counted_b(", c.indexOf("static lab_int lab_run_counted_b(") + 1), loop = c.slice(from, c.indexOf("\n}\n", from));
  assert.match(loop, /= \(p1 \+ p3\);/);
  assert.match(loop, /= \(p2 - p3\);/);
  assert.doesNotMatch(loop, /lab_int_add|lab_int_sub|lab__index|lab_at|lab_second/);
});
