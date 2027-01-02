// Effects step 4b (I845, rests.ts): an effect whose cases keep the rest,
// call it before doing more, or drop it, is lowered to plain code in
// continuation-passing style: a rest is a closure. On since step 4d3b.
// Each program runs on the evaluator, compiled JavaScript, WASI and native C, the same.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1", TERS_RESTS_DEBUG: "1" };

const Y: [string, string][] = [["Yield", "yield(item: Int) returns Unit, later"]];
const gen = ["gen", ["n"], "if n = 0 then 0 else { yield(n); gen(n - 1) }"] as [string, string[], string];
type Program = { want: string; effects: [string, string][]; defs: [string, string[], string][]; main: string; passed: boolean; stops?: true };
const programs: Program[] = [
  // A generator: each item before the rest's sum.
  { want: "150\n", effects: Y, defs: [gen], main: "print(show(handle gen(5); yield(item) with rest → item * 10 + rest(unit)))", passed: true },
  // Performed inside a function given to for each, and to map.
  { want: "[0, 1, 4, 9, 16]\n", effects: Y, defs: [["squares", ["n"], "{ for each(range(n), (i) => yield(i * i)); [] }"]], main: "print(show(handle squares(5); yield(item) with rest → append([item], rest(unit))))", passed: true },
  { want: "612\n", effects: Y, defs: [["twice", ["xs"], "map(xs, (x) => { yield(x); x * 2 })"]], main: "print(show(handle sum(twice([1, 2, 3])); yield(item) with rest → item * 100 + rest(unit)))", passed: true },
  // A case that drops the rest: the code after it never runs.
  { want: "0\n1\n2\n-2\n", effects: Y, defs: [["told", ["n"], "{ for each(range(n), (i) => { print(show(i)); yield(i) }); 99 }"]], main: "print(show(handle told(5); yield(item) with rest → if item < 2 then rest(unit) else -item))", passed: true },
  // A finish, given the code's value.
  { want: "7006\n", effects: Y, defs: [["seven", ["n"], "if n = 0 then 7 else { yield(n); seven(n - 1) }"]], main: "print(show(handle seven(3); yield(item) with rest → item + rest(unit); done(x) → x * 1000))", passed: true },
  // A handler of it inside the code another handler of it handles (WASI
  // gave 30 on its handler stack).
  { want: "1060\n", effects: Y, defs: [gen, ["inner", [], "{ a = (handle gen(2); yield(item) with rest → item * 10 + rest(unit)); yield(a); a }"]], main: "print(show(handle inner(); yield(item) with rest → item + 1000 + rest(unit)))", passed: true },
  // Two effects: Ask's case calls the rest last (answered in place, step
  // 3), Yield's keeps going after it.
  { want: "asked\nasked\n[10, 11]\n", effects: [...Y, ["Ask", "ask() returns Int, later"]], defs: [["body", [], "{ yield(ask()); yield(ask() + 1); [] }"], ["inner", [], "handle body(); yield(item) with rest → append([item], rest(unit))"]], main: "print(show(handle inner(); ask() with rest → { print(\"asked\"); rest(10) }))", passed: true },
  // A case that doesn't name the rest answers the operation at once.
  { want: "5\n6\n7\n", effects: [["Ask", "ask() returns Int, later"]], defs: [], main: "print(show(handle { print(show(ask())); print(show(ask() + 1)); 7 }; ask() → 5))", passed: true },
  // A rest kept in data and resumed after the handler has ended (I9036).
  { want: "made\n23\n", effects: Y, defs: [["run", ["fs"], "sum(map(fs, (f) => f()))"]], main: "{ kept = (handle { yield(20); [() => 3] }; yield(item) with rest → [() => item + run(rest(unit))]); print(\"made\"); print(show(run(kept))) }", passed: true },
  // Given to a function that calls it once, and to one that calls it twice.
  { want: "15\n", effects: Y, defs: [["go", ["f"], "f(unit)"], gen], main: "print(show(handle gen(5); yield(item) with rest → item + go(rest)))", passed: true },
  { want: "", stops: true, effects: Y, defs: [["again", ["f"], "f(unit) + f(unit)"], gen], main: "print(show(handle gen(1); yield(item) with rest → item + again(rest)))", passed: true },
  // Called in a function made in the case, which map runs twice.
  { want: "", stops: true, effects: Y, defs: [gen], main: "print(show(handle gen(1); yield(item) with rest → sum(map([1, 2], (x) => x + rest(unit)))))", passed: true },
  // `and` and `or` perform their second side only when the first asks for
  // it (I2094): it was performed always.
  { want: "(false, true) [1, 3]\n", effects: [["Note", "note(n: Int) returns Int, later"]], defs: [["noted", ["act"], "handle act()\n  note(n) with rest →\n    r = rest(n)\n    (r.first, cons(n, r.second))\n  done(v) → (v, [])"]], main: "{ r = noted(() => (note(1) = 2 and note(2) = 2, note(3) = 3 or note(4) = 4)); print(show(r.first) ++ \" \" ++ show(r.second)) }", passed: true },
  { want: "(true, false) [1, 2, 3, 4]\n", effects: [["Note", "note(n: Int) returns Int, later"]], defs: [["noted", ["act"], "handle act()\n  note(n) with rest →\n    r = rest(n)\n    (r.first, cons(n, r.second))\n  done(v) → (v, [])"]], main: "{ r = noted(() => (note(1) = 1 and note(2) = 2, note(3) = 1 or note(4) = 1)); print(show(r.first) ++ \" \" ++ show(r.second)) }", passed: true },
  // Performed by what a backwards run is given (I2097), in port order;
  // JavaScript said nothing handles it.
  { want: "(-4, [1, 3, 2])\n", effects: [["Note", "note(n: Int) returns Int, later"]], defs: [["less both", ["a", "b", "c"], "a - b - c"], ["noted", ["act"], "handle act()\n  note(n) with rest →\n    r = rest(n)\n    (r.first, cons(n, r.second))\n  done(v) → (v, [])"]], main: "print(show(noted(() => less both(result = note(2), c = note(3), a = note(1)))))", passed: true },
  // Performed at each call of a function whose input it doesn't use, and
  // never where the function isn't called (I2100): done once, before.
  { want: "(6, [7, 7, 7])\n(0, [])\n", effects: [["Note", "note(n: Int) returns Int, later"]], defs: [["each of", ["xs"], "sum(map(xs, (x) => length([note(7), 3])))"], ["noted", ["act"], "handle act()\n  note(n) with rest →\n    r = rest(n)\n    (r.first, cons(n, r.second))\n  done(v) → (v, [])"]], main: "{ print(show(noted(() => each of([1, 2, 3])))); print(show(noted(() => each of([])))) }", passed: true },
  { want: "asked\nasked\n4\n0\n", effects: [["Ask", "ask() returns Int"]], defs: [["each of", ["xs"], "sum(map(xs, (x) => length([ask(), 3])))"]], main: "{ print(show(handle each of([1, 2]); ask() → { print(\"asked\"); 5 })); print(show(handle each of([]); ask() → { print(\"asked\"); 5 })) }", passed: false },
];

const runWasi = (dir: string, wasm: string) => {
  writeFileSync(join(dir, "..", "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
  return spawnSync(process.execPath, [join(dir, "..", "run.cjs")], { encoding: "utf8" });
};

test("effects whose cases keep the rest run as plain code, each rest a closure, on JavaScript, C and WebAssembly (I845)", () => {
  for (const p of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "rests-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    for (const [n, first] of p.effects) ask("define", { name: n, kind: "effect", first });
    for (const [n, ps] of p.defs) ask("define", { name: n, kind: "function", params: ps });
    for (const [n, , text] of p.defs) ask("replace", { at: n, find: "□", text });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text: p.main });
    const ev = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env });
    const twice = (err: string, how: string) => { if (p.stops) assert.match(err, /resumed a second time/, `${how}: ${p.main}`); };
    assert.equal(ev.stdout, p.want, ev.stderr);
    twice(ev.stderr, "evaluator");
    const js = join(dir, "..", "p.mjs");
    const cj = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
    assert.equal(cj.status, 0, cj.stderr);
    assert.equal(/rests: (Yield|Ask|Note) passed/.test(cj.stderr), p.passed, `${p.main}\n${cj.stderr}`);
    const jr = spawnSync(process.execPath, [js], { encoding: "utf8" });
    assert.equal(jr.stdout, p.want, `${p.main}\n${jr.stderr}`);
    twice(jr.stderr, "JavaScript");
    if (p.passed) assert.doesNotMatch(readFileSync(js, "utf8"), /R\d*\.rt\("handleOps:/, p.main);
    const wasm = join(dir, "..", "p.wasm");
    const made = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env });
    assert.equal(made.status, 0, made.stderr);
    const r = runWasi(dir, wasm);
    assert.equal(r.stdout, p.want, `${p.main}\n${r.stderr}`);
    twice(r.stderr, "WASI");
    const nat = join(dir, "..", "nat");
    const cn = spawnSync(process.execPath, [lab, "native", dir, "-o", nat], { encoding: "utf8", env });
    if (cn.status !== 0 && /no C compiler|cc: not found/.test(cn.stderr)) continue;
    assert.equal(cn.status, 0, cn.stderr);
    const nr = spawnSync(nat, [], { encoding: "utf8" });
    assert.equal(nr.stdout, p.want, `${p.main}\n${nr.stderr}`);
    twice(nr.stderr, "C");
    if (p.passed) assert.doesNotMatch(readFileSync(`${nat}.c`, "utf8"), /lab_handlers_push\((?!int e)|lab_fiber/, p.main);
  }
});
