// The library's `with state` compiled (I504): State is std's, and every
// std effect counted as one no program handles, so its operations were
// never the program's own and the action was refused ("takes or gives a
// function with effects (Console, State)") on JavaScript, C and
// WebAssembly. State, which no world answers, is now the program's own
// where the code it reaches handles it, as an effect written in the
// program is; and C read the handler's driver name by colons, which a
// library definition's node id holds. Each program prints, compiled to
// JavaScript, as a native program and under Node's WASI, what the
// evaluator prints.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

const programs: [string, string][] = [
  ["(unit, 1)\n(20, 21)\n", "print(show(with state(0, () => put state(get state() + 1)))); print(show(with state(10, () => { change state((n) => n * 2); a = get state(); put state(a + 1); a })))"],
  ["([1, 2, 3], 3)\n(5, \"ab\")\n((101, 101), 0)\n", "print(show(with state(0, () => [bump(), bump(), bump()]))); print(show(with state(\"a\", () => { put state(get state() ++ \"b\"); 5 }))); print(show(with state(0, () => with state(100, () => { put state(get state() + 1); get state() }))))"],
  // A case answering at once that puts state, with state outside it:
  // JavaScript and WebAssembly ran gen's yields directly, so the case's
  // put had no rest to go on with ("main had no answer", I577).
  ["(0, 15)\n", "print(show(with state(0, () => handle gen(5); yield(x) → put state(get state() + x))))"],
  // A later effect's case resuming its rest, with state outside the
  // handler: on WebAssembly the rest was lowered as answering once while
  // State, answered later around it, needed it to answer several times,
  // and the program trapped (I580).
  ["(0, 5)\n", "print(show(with state(0, () => handle { give(1); put state(5); 0 }; give(x) with rest → rest(unit))))"],
  ["(0, 10)\n", "print(show(with state(0, () => handle given(4); give(x) with rest → { put state(get state() + x); rest(unit) })))"],
  // Such a case, its put before the rest, answers in place (effects step
  // 3a): a hundred thousand gives no longer keep a rest each.
  ["(0, 100000)\n", "print(show(with state(0, () => handle given(100000); give(x) with rest → { put state(get state() + 1); rest(unit) })))"],
  // And one whose every way ends calling the rest (step 3b).
  ["(0, 50000)\n", "print(show(with state(0, () => handle given(100000); give(x) with rest → if x > 50000 then { put state(get state() + 1); rest(unit) } else rest(unit))))"],
  ["(0, 10)\n", "print(show(with state(0, () => handle counted(4); give(x) with rest → rest(unit))))"],
  // An abort after an operation answered later, inside attempt, with the
  // handler outside it: State's case runs the rest once attempt has
  // returned, so on WebAssembly the abort found no handler and trapped.
  // attempt's arm is now on the handler stack, where the rest finds it (I579).
  ["(refused(\"no\"), 5)\n", "print(show(with state(0, () => attempt(() => { put state(5); abort(\"no\") }))))"],
  ["(refused(\"b\"), 12)\n", "print(show(with state(0, () => attempt(() => { put state(1); x = attempt(() => { put state(2); abort(\"a\") }); put state(get state() + 10); abort(\"b\") }))))"],
  ["((refused(\"x\"), done(2)), 2)\n", "print(show(with state(0, () => { a = attempt(() => { put state(1); abort(\"x\") }); b = attempt(() => { put state(get state() + 1); 2 }); (a, b) })))"],
  ["refused(\"out\")\n", "print(show(attempt(() => with state(0, () => { r = attempt(() => { put state(5); 7 }); put state(get state() + 1); abort(\"out\") }))))"],
  ["(refused(\"g\"), 5)\n", "print(show(with state(0, () => attempt(() => handle { give(1); put state(5); abort(\"g\") }; give(x) with rest → rest(unit)))))"],
  // A handler inside a race's action whose case puts the state: the
  // case itself was kept by with state's handler on the way, and the
  // inner handler's own mark replaced with state's, so race started its
  // other action and took it as the winner ((99, 0), I582).
  ["(0, 6)\n", "print(show(with state(0, () => race([() => handle given(3); give(x) with rest → { put state(get state() + x); rest(unit) }, () => { t = start timer(1.0); await(t); 99 }]))))"],
];

test("with state compiles on JavaScript, C and WebAssembly as the evaluator runs it (I504)", () => {
  for (const [want, text] of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "with-state-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name: "bump", kind: "function", params: [] });
    ask("replace", { at: "bump", find: "□", text: "{ put state(get state() + 1); get state() }" });
    ask("define", { name: "Gen", kind: "effect", first: "yield(x: Int) returns Unit" });
    ask("define", { name: "gen", kind: "function", params: ["n"] });
    ask("replace", { at: "gen", find: "□", text: "if n = 0 then 0 else { yield(n); gen(n - 1) }" });
    ask("define", { name: "Give", kind: "effect", first: "give(x: Int) returns Unit, later" });
    ask("define", { name: "given", kind: "function", params: ["n"] });
    ask("replace", { at: "given", find: "□", text: "if n = 0 then 0 else { give(n); given(n - 1) }" });
    ask("define", { name: "counted", kind: "function", params: ["n"] });
    ask("replace", { at: "counted", find: "□", text: "if n = 0 then 0 else { give(n); put state(get state() + n); counted(n - 1) }" });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    const ev = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env });
    assert.equal(ev.stdout, want, ev.stderr);
    const js = join(dir, "..", "p.mjs");
    const cj = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
    assert.equal(cj.status, 0, cj.stderr);
    assert.equal(spawnSync(process.execPath, [js], { encoding: "utf8" }).stdout, want, text);
    const wasm = join(dir, "..", "p.wasm");
    const made = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env });
    assert.equal(made.status, 0, made.stderr);
    writeFileSync(join(dir, "..", "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
    const r = spawnSync(process.execPath, [join(dir, "..", "run.cjs")], { encoding: "utf8" });
    assert.equal(r.stdout, want, `${text}\n${r.stderr}`);
    const nat = join(dir, "..", "nat");
    const cn = spawnSync(process.execPath, [lab, "native", dir, "-o", nat], { encoding: "utf8", env });
    if (cn.status !== 0 && /no C compiler|cc: not found/.test(cn.stderr)) continue;
    assert.equal(cn.status, 0, cn.stderr);
    assert.equal(spawnSync(nat, [], { encoding: "utf8" }).stdout, want, text);
  }
});

// The same kind of case around a search of several answers: its get state
// couldn't go on by a rest resumed once per answer. JavaScript printed ([],
// 0) for the evaluator's ([11, 12, 13], 0), so it was refused there and on
// WebAssembly (I577). With the state in a cell (I583b) get state answers
// at once; written as a function of several answers where its type is
// also a search's (`() -> Int`), it hands the rest its one answer (I583c).
test("a case answering at once that uses State, around several answers, runs as the evaluator (I577, I583c)", () => {
  const cases: [string, string, string][] = [
    ["Ask", "ask() returns Int", "print(show(with state(0, () => all(() => handle { x = one of([1, 2, 3]); x + ask() }; ask() → get state() + 10))))"],
    ["Emit", "emit(x: Int) returns Unit", "print(show(with state(0, () => first(() => handle { x = one of([1, 2, 3]); emit(x); if x = 2 then x else fail() }; emit(x) → put state(get state() + x), else 0))))"],
  ];
  for (const [name, first, text] of cases) {
    const dir = join(mkdtempSync(join(tmpdir(), "with-state-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (n: string, args: Record<string, unknown>) => { const r = call(n, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name, kind: "effect", first });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    const want = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout;
    assert.equal(want, name === "Ask" ? "([11, 12, 13], 0)\n" : "(2, 3)\n");
    for (const r of compiledRuns(dir)) { assert.equal(r.status, 0, `${r.how}: ${r.err}`); assert.equal(r.out, want, `${r.how}: ${text}`); }
    const nat = join(dir, "..", "nat"), made = spawnSync(process.execPath, [lab, "native", dir, "-o", nat], { encoding: "utf8", env });
    // C runs searches on fibers, which don't take a handler around one yet.
    if (made.status !== 0 && /no C compiler|cc: not found|around a wait or several answers \(not lowered yet\)/.test(made.stderr)) continue;
    assert.equal(made.status, 0, made.stderr);
    assert.equal(spawnSync(nat, [], { encoding: "utf8" }).stdout, want, "native");
  }
});

// The compiled program's output on JavaScript and under Node's WASI, or
// its refusal.
function compiledRuns(dir: string): { how: string; status: number | null; out: string; err: string }[] {
  return [["compile", "p.mjs"], ["wasi", "p.wasm"]].map(([how, out]) => {
    const file = join(dir, "..", out), r = spawnSync(process.execPath, [lab, how, dir, "-o", file], { encoding: "utf8", env });
    if (r.status !== 0) return { how, status: r.status, out: "", err: r.stderr };
    const run = how === "compile" ? spawnSync(process.execPath, [file], { encoding: "utf8" })
      : spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", `import { readFileSync } from "node:fs"; import { WASI } from "node:wasi"; ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true }); process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(process.argv[1])), wasiImports(w)));`, file], { encoding: "utf8" });
    return { how, status: 0, out: run.stdout, err: run.stderr };
  });
}

// State inside a search, with state outside it: on JavaScript and
// WebAssembly a perform of State kept the rest of the search's choice,
// which the next choice isn't in, so they were refused (I583). The state
// is now held in a cell there (I583b): State's two operations answered at
// once, one value through every choice in order, as the evaluator's. A
// with state inside the search whose choices go out past it keeps a state
// per path (I583c): searches.ts passes it along each path as a value. C runs
// the first ones on fibers (I584). A first of with fuel, a budget, went by another path
// that missed the refusal (I820).
test("State inside a search, with state outside it, runs on JavaScript and WebAssembly as the evaluator; inside, each path its own state (I583b, I583c, I584, I820)", () => {
  const cases: [string, string, RegExp | null][] = [
    ["(2, 3)\n", "print(show(with state(0, () => first(() => { x = one of([1, 2, 3]); put state(get state() + x); if x = 2 then x else fail() }, else 0))))", null],
    ["([1, 2, 3], 6)\n", "print(show(with state(0, () => all(() => { x = one of([1, 2, 3]); put state(get state() + x); x }))))", null],
    // Each path its own state (Ersagun 12-12): the evaluator since I583c1;
    // compiled, searches.ts passes the state along the path (I583c).
    ["[(1, 1), (2, 2), (3, 3)]\n", "print(show(all(() => with state(0, () => { x = one of([1, 2, 3]); put state(get state() + x); get state() }))))", null],
    ["[(11, 11), (12, 12), (13, 13)]\n", "print(show(all(() => with state(0, () => { put state(10); x = one of([1, 2, 3]); put state(get state() + x); get state() }))))", null],
    ["[(31, 31), (41, 41), (33, 33), (43, 43)]\n", "print(show(all(() => with state(10, () => { put state(get state() * 2); x = one of([1, 2, 3]); y = one of([10, 20]); put state(get state() + x + y); if x = 2 then fail() else get state() }))))", null],
    ["(7, 1)\n", "print(show(with state(0, () => first(() => with fuel(10, () => { put state(get state() + 1); 7 }), else 0))))", null],
    ["(4, 10)\n", "print(show(with state(0, () => count(() => { x = one of(range(10)); put state(get state() + 1); if remainder(x, 3) = 0 then x else fail() }))))", null],
    // A with state wholly inside one path of the search: its action's row is
    // the search's, so WebAssembly refused it as a wait inside all (I828).
    ["[(1, 1), (2, 2), (3, 3)]\n", "print(show(all(() => { x = one of([1, 2, 3]); with state(0, () => { put state(get state() + x); get state() }) })))", null],
    ["[((2, 2), 0), ((3, 3), 0)]\n", "print(show(all(() => { x = one of([1, 2]); with state(0, () => with state(x, () => { put state(get state() + 1); get state() })) })))", null],
  ];
  for (const [want, text, why] of cases) {
    const dir = join(mkdtempSync(join(tmpdir(), "with-state-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    assert.equal(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout, want);
    assert.equal(spawnSync(process.execPath, [lab, "run", dir], { encoding: "utf8", env }).stdout, want, "run");
    for (const r of compiledRuns(dir)) {
      if (why) { assert.notEqual(r.status, 0, r.how); assert.match(r.err, why, r.how); continue; }
      assert.equal(r.status, 0, `${r.how}: ${r.err}`);
      assert.equal(r.out, want, `${r.how}: ${text}\n${r.err.slice(0, 300)}`);
    }
    const nat = join(dir, "..", "nat"), made = spawnSync(process.execPath, [lab, "native", dir, "-o", nat], { encoding: "utf8", env });
    if (why) { assert.notEqual(made.status, 0); assert.match(made.stderr, why, "native"); continue; }
    assert.equal(made.status, 0);
    assert.equal(spawnSync(nat, [], { encoding: "utf8" }).stdout, want, "native");
  }
});

// A program's own effect whose case answers at once but puts state, with
// state outside, performed inside a search: the put's rest is the
// search's too, so JavaScript printed (0, []) for (2, [1, 2]) and it was
// refused as State's own perform was (I821). With the state in a cell
// (I583b) the put answers at once: it runs, as on C's fibers.
test("an effect whose case puts state, performed inside a search, runs on JavaScript and WebAssembly (I821, I583b)", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "with-state-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "Emit", kind: "effect", first: "emit(x: Int) returns Unit" });
  ask("define", { name: "f", kind: "function", params: [] });
  ask("replace", { at: "f", find: "□", text: "first({ x = one of([1, 2, 3]); emit(x); if x = 2 then x else fail() }, else 0)" });
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: "print(show(with state([], () => handle f(); emit(x) → put state(append(get state(), [x])))))" });
  const want = "(2, [1, 2])\n";
  assert.equal(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout, want);
  assert.equal(spawnSync(process.execPath, [lab, "run", dir], { encoding: "utf8", env }).stdout, want, "run");
  for (const r of compiledRuns(dir)) { assert.equal(r.status, 0, `${r.how}: ${r.err}`); assert.equal(r.out, want, r.how); }
  const nat = join(dir, "..", "nat"), made = spawnSync(process.execPath, [lab, "native", dir, "-o", nat], { encoding: "utf8", env });
  assert.equal(made.status, 0, made.stderr);
  assert.equal(spawnSync(nat, [], { encoding: "utf8" }).stdout, want, "native");
});

// A search that awaits inside together, or simulated around one, is
// refused on JavaScript, not answered wrongly: simulated's printed (0, 0)
// for (2, 10) (I587). Since effects step 4d (Ersagun 12-15) a search whose
// paths wait beside other branches is refused on every target.
test("a search that awaits beside other branches is refused on JavaScript; simulated around one is refused, not answered wrongly (I587)", () => {
  const cases: [string, string, RegExp][] = [
    ["[2, 3]\n", "print(show(together([() => count(() => { x = one of(range(5)); t = start timer(1.0); await(t); if x > 2 then x else fail() }), () => 3])))", /a search whose paths wait/],
    ["(2, 10)\n", "print(show(simulated(0, () => first(() => { x = one of([1, 2, 3]); t = start timer(5.0); await(t); if x = 2 then (x, now()) else fail() }, else (0, 0.0)))))", /handles Await around several answers|a search whose paths wait/],
  ];
  for (const [want, text, refused] of cases) {
    const dir = join(mkdtempSync(join(tmpdir(), "with-state-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    assert.equal(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout, want);
    const js = join(dir, "..", "p.mjs"), r = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, refused);
  }
});

// An effect's operation called inside first's else, in a map's function,
// handled by a case that changes with state's state: the function given
// the operation (handlers passing) didn't take the rest though the
// operation it's given does, and every compiled target refused to lower
// it ("closures of fn(text,fn(text)>std.unit<>*)>int give several
// answers", GAPS round 29 MK5, I1404).
test("an operation handled by change state, called in a map's function under first's else, compiles as the evaluator runs it (I1404)", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "with-state-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (n: string, args: Record<string, unknown>) => { const r = call(n, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "Warn", kind: "effect", first: "warn(why: Text) returns Unit" });
  ask("define", { name: "nums", kind: "function", params: ["ws"] });
  ask("replace", { at: "nums", find: "□", text: "map(ws, (w) => first(read whole number(w), else { warn(\"not a number: \" ++ w); 0 - 1 }))" });
  ask("define", { name: "counted", kind: "function", params: ["ws"] });
  ask("replace", { at: "counted", find: "□", text: "with state(0, () => handle nums(ws); warn(why) → change state((n) => n + 1))" });
  ask("define", { name: "main", kind: "function", params: ["arguments"] });
  ask("replace", { at: "main", find: "□", text: "print(show(counted(append(arguments, [\"a\", \"3\", \"b\", \"4\"])))); 0" });
  const want = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout;
  assert.equal(want, "([-1, 3, -1, 4], 2)\n");
  for (const r of compiledRuns(dir)) { assert.equal(r.status, 0, `${r.how}: ${r.err}`); assert.equal(r.out, want, r.how); }
  const nat = join(dir, "..", "nat"), made = spawnSync(process.execPath, [lab, "native", dir, "-o", nat], { encoding: "utf8", env });
  if (made.status !== 0 && /no C compiler|cc: not found/.test(made.stderr)) return;
  assert.equal(made.status, 0, made.stderr);
  assert.equal(spawnSync(nat, [], { encoding: "utf8" }).stdout, want, "native");
});
