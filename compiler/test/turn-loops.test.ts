// I2027, I2030, I2031: functions that call each other in turn are one loop, in
// C, JavaScript and WebAssembly, though each may run for ever as far as its type says.
// Whether one may have no answer is asked of what it does (answering.ts). In
// C the loop's inputs are read as they are, so its count is a plain number
// and its reads are in place. One in such a circle that does fail, and one
// whose budget runs out, still have no answer, as the evaluator says.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

type Def = [string, string[], string];
// The program of these definitions, natively, in JavaScript and in
// WebAssembly as the evaluator has it: what it prints, and its C where there is a compiler.
function agreed(name: string, defs: Def[]): { out: string; js: string; c?: string } {
  const dir = join(mkdtempSync(join(tmpdir(), "turn-loops-")), name);
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  for (const [name, params] of defs) ask("define", { name, kind: "function", params });
  for (const [at, , text] of defs) ask("replace", { at, find: "□", text });
  const run = (cmd: string, args: string[]) => { const r = spawnSync(cmd, args, { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  const out = run(process.execPath, [lab, "run", dir, "abc"]), js = join(dir, "../p.js"), p = join(dir, "../p");
  run(process.execPath, [lab, "compile", dir, "-o", js]);
  assert.equal(run(process.execPath, [js, "abc"]), out);
  const wasm = join(dir, "../p.wasm"), runner = join(dir, "../run.mjs");
  run(process.execPath, [lab, "wasi", dir, "-o", wasm]);
  writeFileSync(runner, `import { readFileSync } from "node:fs"; import { WASI } from "node:wasi"; ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p", ...process.argv.slice(2)], returnOnExit: true });
w.start(new WebAssembly.Instance(await WebAssembly.compile(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));`);
  assert.equal(run(process.execPath, ["--no-warnings", runner, "abc"]), out, "in WebAssembly");
  const native = spawnSync(process.execPath, [lab, "native", dir, "-o", p], { encoding: "utf8" });
  if (native.status !== 0) { assert.match(native.stderr, /no C compiler|cc: not found/, native.stderr); return { out, js: readFileSync(js, "utf8") }; }
  assert.equal(run(p, ["abc"]), out);
  return { out, js: readFileSync(js, "utf8"), c: readFileSync(p + ".c", "utf8") };
}

// The program's functions that go on as generators once they are deep.
const turns = (js: string) => (js.match(/^\s*function\* f\d+\$h\(/gm) ?? []).length;

test("functions calling each other in turn are one loop natively, and fail where they do", () => {
  const { out, js, c } = agreed("turns", [
    // The highest and where it is: looked at, then taken or passed by.
    ["looked", ["xs", "at", "best", "where"], "if not (at < array length(xs)) then best * 1000 + where else weighed(xs, at, best, where, first(item at(xs, at), else 0))"],
    ["weighed", ["xs", "at", "best", "where", "x"], "if best < x then taken(xs, at, x) else looked(xs, at + 1, best, where)"],
    ["taken", ["xs", "at", "x"], "looked(xs, at + 1, x + 1, at)"],
    // Two in turn, the second with no answer at an item under 0.
    ["added", ["xs", "at", "sum"], "if at < array length(xs) then checked(xs, at, sum, first(item at(xs, at), else 0)) else sum"],
    ["checked", ["xs", "at", "sum", "x"], "if x < 0 then fail() else added(xs, at + 1, sum + x)"],
    ["main", ["arguments"], 'more = length(join all(arguments, "")); up = array of(map(range(40), (i) => remainder(i * 7 + more, 31))); down = array of(map(range(9), (i) => 5 - i)); print(join all(map([looked(up, 0, 0 - 1, 0), looked(down, 0, 0, 0), looked(up, 2 ^ 70, 4, 2), looked(up, 0, 2 ^ 70, 7), first(added(up, 0, 0), else 0 - 7), first(added(down, 0, 0), else 0 - 7), first(added(down, 0 - 4, 2 ^ 80), else 0 - 7)], show), " "))'],
  ]);
  assert.match(out, / -7 -7$/m);
  // (I2030: each round was a call, and past a depth a generator resumed.)
  assert.equal(turns(js), 2, "in JavaScript only the two of which one may fail call each other");
  if (c) {
    assert.match(c, /static \w+ lab_looked_counted\w*\(/, "one loop, its place counted plainly");
    assert.doesNotMatch(c, /= lab_looked\w*\([^\n]*\);\n\s*if \(lab_st\)/, "no call of it is asked whether it has an answer");
    assert.match(c, /= lab_added\w*\([^\n]*\);\n\s*if \(lab_st\)/, "one that may fail is asked");
  }
});

test("functions in turn that never end run out of a budget natively", () => {
  const { out } = agreed("budget", [
    ["round", ["n"], "if n = 0 - 1 then n else and round(n + 1)"],
    ["and round", ["n"], "if n = 0 - 2 then n else round(n + 2)"],
    ["main", ["arguments"], 'more = length(join all(arguments, "")); print(join all(map([first(with fuel(500, () => round(more)), else 0 - 9), first(with fuel(500, () => round(more - 4)), else 0 - 9), first(with fuel(500, () => round(more - 9)), else 0 - 9)], show), " "))'],
  ]);
  assert.match(out, /^-9 -1 /);
});
