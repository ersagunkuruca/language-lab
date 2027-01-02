// with-state-compiled.test.ts's second half (split for CI's per-file
// limit): with state and State around searches, and an operation that
// changes state given to a map's function. Each program prints, compiled
// to JavaScript and under Node's WASI (and natively where said), what the
// evaluator prints.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { compiledRuns, env, lab } from "./with-state-runs.ts";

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

// A search performing an effect whose case keeps, drops or adds to its
// rest, handled outside the search (I2098): JavaScript answered (0, []) for
// the one dropped, and crashed at the one added to. Refused, as on C and
// WebAssembly; one whose case ends by calling the rest runs.
test("an effect performed inside a search, its case not ending by calling the rest, is refused on JavaScript, not answered wrongly (I2098)", () => {
  const cases: [string, string, boolean][] = [
    ["(1, [1])\n", "ask(n) with rest → (n, [n])", false],
    ["(5, [1])\n", "ask(n) with rest →\n    r = rest(n)\n    (r.first, cons(n, r.second))", false],
    ["(5, [])\n", "ask(n) with rest → rest(n)", true],
  ];
  for (const [want, kase, runs] of cases) {
    const dir = join(mkdtempSync(join(tmpdir(), "with-state-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name: "Ask", kind: "effect", first: "ask(n: Int) returns Int, later" });
    ask("define", { name: "asked", kind: "function", params: [] });
    ask("replace", { at: "asked", find: "□", text: `handle sum(all(() => ask(1) + one of([1, 2])))\n  ${kase}\n  done(v) → (v, [])` });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text: "print(show(asked()))" });
    assert.equal(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout, want);
    const js = join(dir, "..", "p.mjs"), r = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
    if (runs) { assert.equal(r.status, 0, r.stderr); assert.equal(spawnSync(process.execPath, [js], { encoding: "utf8" }).stdout, want); }
    else { assert.notEqual(r.status, 0); assert.match(r.stderr, /performs Ask inside all, its handler outside/); }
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
