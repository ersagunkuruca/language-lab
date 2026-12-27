// A record rebuilt from its own fields, written in place where nobody else
// holds it (owned-records.ts, C93 s5): holders.ts decides per value
// (C327f), a constructor given one value's fields counting as giving it. Each program prints what the evaluator
// prints, in place or not, in compiled JavaScript and as a WASI command
// (C56: WebAssembly writes the changed fields with `set`).

import { closeSync, cpSync, mkdtempSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { WASI } from "node:wasi";
import assert from "node:assert/strict";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { base, baseNames, checkOptions, loadProgram } from "../../ters/src/lang/load.ts";
import { Session } from "../../ters/mcp/session.ts";
import { represented } from "../../ters/cli/represented.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { runProgram } from "../../ters/src/lang/run.ts";
import { INT_OPS, PAIR_V, S, SHOW_ANY } from "../../ters/src/lang/std.ts";
import { INT } from "../../ters/src/lang/types.ts";
import type { Id } from "../../ters/src/model.ts";
import { lowerCore, printed, runCoreMain } from "../src/core-js.ts";
import { intoAsSets, ownedRecords } from "../src/owned-records.ts";
import { kids, lowerScalar } from "../src/scalar.ts";
import { load } from "../src/program.ts";
import { emitWasm } from "../src/wasm.ts";
import { wasiImports } from "../src/wasi-imports.ts";

// A record P(x, y) of Ints; `moved(p)` is P(p.x + 1, p.y) and `x of(p)`
// reads p.x in a function of its own. main prints what `body` makes of
// p = P(1, 2).
interface P { k: Lang; make: (x: Id, y: Id) => Id; x: (p: Id) => Id; moved: (p: Id) => Id; xOf: (p: Id) => Id }
function both(body: (q: P, p: Id) => Id): { evaluator: string[]; compiled: string[]; wasm: string[]; owned: boolean } {
  const k = new Lang(LIBRARY.code);
  const t = k.type("P", [], [["p", [["x", () => k.tref(INT)], ["y", () => k.tref(INT)]]]]);
  const x = (p: Id) => k.call(t.f["p.x"], p), y = (p: Id) => k.call(t.f["p.y"], p);
  const make = (a: Id, b: Id) => k.call(t.v.p, a, b);
  const moved = k.def("moved"), xOf = k.def("x of");
  k.define(moved, k.fn(["p"], (p) => make(k.call(INT_OPS.add, x(p), k.int(1)), y(p))));
  k.define(xOf, k.fn(["p"], (p) => x(p)));
  const q: P = { k, make, x, moved: (p) => k.call(moved, p), xOf: (p) => k.call(xOf, p) };
  const main = k.def("main");
  k.define(main, k.thunk(() => k.let("p", make(k.int(1), k.int(2)), (p) => k.call(S.print, k.call(SHOW_ANY, body(q, p))))));
  const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const evaluator: string[] = [], compiled: string[] = [];
  runProgram(code, info, main, [], { print: (s) => evaluator.push(s), names });
  const ir = lowerCore(code, info, names, [main]);
  runCoreMain(ir, "main", [], { print: (s) => compiled.push(s) });
  const lowered = lowerScalar(code, info, names, [main], { data: true });
  ownedRecords(lowered, code, info, names, main);
  const sets = intoAsSets(lowered);
  const io = mkdtempSync(join(tmpdir(), "owned-")), out = openSync(join(io, "out"), "w");
  const wasi = new WASI({ version: "preview1", args: ["main"], stdout: out, returnOnExit: true });
  wasi.start(new WebAssembly.Instance(new WebAssembly.Module(emitWasm(lowered, { wasi: true, main }).bytes), wasiImports(wasi)));
  closeSync(out);
  // JavaScript's and WebAssembly's lowerings differ (a helper put in
  // place on one, a call on the other), so each decides by its own code.
  const owned = printed(ir).js.includes(".constructor === K");
  void sets;
  return { evaluator, compiled, wasm: readFileSync(join(io, "out"), "utf8").split("\n").filter((l) => l), owned };
}

test("a record rebuilt and passed on is written in place", () => {
  const r = both((q, p) => q.moved(q.moved(p)));
  assert.equal(r.owned, true);
  assert.deepEqual(r.compiled, r.evaluator);
  assert.deepEqual(r.wasm, r.evaluator);
});

test("a field read where the record was named, after it was rebuilt, says what it said then", () => {
  const r = both((q, p) => q.k.let("m", q.moved(p), (m) => q.k.call(PAIR_V, q.x(p), m)));
  assert.equal(r.owned, true);
  assert.deepEqual(r.compiled, r.evaluator);
  assert.deepEqual(r.wasm, r.evaluator);
});

// The helper, put in place, reads p.x where p was named (snapshot), so
// p may be written in place; kept whole, p is a copy.
test("a record a helper reads after it was rebuilt reads as it was; one kept whole is copied", () => {
  const helper = both((q, p) => q.k.let("m", q.moved(p), (m) => q.k.call(PAIR_V, q.xOf(p), m)));
  assert.deepEqual(helper.compiled, helper.evaluator);
  assert.deepEqual(helper.wasm, helper.evaluator);
  const kept = both((q, p) => q.k.let("m", q.moved(p), (m) => q.k.call(PAIR_V, p, m)));
  assert.equal(kept.owned, false);
  assert.deepEqual(kept.compiled, kept.evaluator);
  assert.deepEqual(kept.wasm, kept.evaluator);
});

// one-holder.ts decided by type: one P held twice kept every P a copy.
test("a record rebuilt is written in place though another of its type is held twice", () => {
  const r = both((q, p) => q.k.let("s", q.make(q.k.int(7), q.k.int(8)), (s) => q.k.call(PAIR_V, q.k.call(PAIR_V, s, s), q.moved(q.moved(p)))));
  assert.equal(r.owned, true);
  assert.deepEqual(r.compiled, r.evaluator);
  assert.deepEqual(r.wasm, r.evaluator);
});

test("a closure capturing the record reads it as it was", () => {
  const r = both((q, p) => q.k.let("later", q.k.thunk(() => q.x(p)), (later) => q.k.let("m", q.moved(p), (m) => q.k.call(PAIR_V, q.k.call(later), m))));
  assert.deepEqual(r.compiled, r.evaluator);
  assert.deepEqual(r.wasm, r.evaluator);
});

// A record read out of a map is still the map's (C60): `value at` gives
// back one of its values. Rebuilt in place, it changed the one the map
// holds, and the map read again said 12 where the evaluator says 11.
test("a record read out of a map and rebuilt leaves the map's as it was", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "alias-")), "alias");
  cpSync(join(import.meta.dirname, "../../ters/examples/swarm"), dir, { recursive: true });
  const s = new Session(dir);
  const fill = (def: string, text: string) => s.replace(/□#(\w+)/.exec(s.view(def))![1], text);
  s.define("bump", "function", ["motes", "id"]);
  fill("bump", "m = first(‹value at›(motes, id), else mote(0.0, 0, 0))\nmote(m.x + 1.0, m.life, m.follows)");
  s.define("alive", "function", ["m"]);
  fill("alive", "m.life > 0");
  s.define("probe", "function", ["n"]);
  fill("probe", "ms = put(‹empty map›, 1, mote(5.0, 3, 0))\nb = bump(ms, 1)\nc = first(‹value at›(ms, 1), else b)\nc.x + b.x");
  // main's first step (its whole body) becomes the probe.
  s.replace(/^(\w+)\s+n#/m.exec(s.view("main"))![1], "print(show(probe(‹item at›(arguments, 0, \"0\"))))");
  const p = loadProgram(dir), main = p.named("main");
  const info = infer(p.code, p.pres.names, undefined, p.options);
  const evaluator: string[] = [], compiled: string[] = [];
  runProgram(p.code, info, main, [], { print: (x) => evaluator.push(x), names: p.pres.names });
  // As ters compile has it: lists as arrays, maps as hash tables.
  const t = represented({ title: "", code: p.code, own: p.own.defs, names: p.pres.names, info, reps: [], options: p.options }, main, false, true);
  runCoreMain(lowerCore(t.code, t.info, t.names, [main]), "main", [], { print: (x) => compiled.push(x) });
  assert.deepEqual(evaluator, ["11"]);
  assert.deepEqual(compiled, evaluator);
});

// drift's `moved`, put in the closure code a map calls (zero-parts.ts puts
// small functions in place), keeps the binder its input had, so the mote
// it makes is written into the one the map was given (C60): every step
// changed x and y in place, the other seven fields untouched.
test("a record rebuilt in a map's closure code is written in place", () => {
  const p = load("drift");
  const main = p.code.defs.find((d) => p.pres.names[d] === "main")!;
  const ir = lowerCore(p.code, p.info, p.pres.names, [main]);
  const value = ir.funcs.find((f) => f.name === "moved.value")!;
  const into = (e: { k: string; into?: number }): boolean => (e.k === "make" && e.into !== undefined) || kids(e as never).some((k) => into(k));
  assert.ok(into(value.body), "moved.value writes the mote it was given");
  const out: string[] = [];
  runCoreMain(ir, "main", ["50"], { print: (s) => out.push(s) });
  const evaluator: string[] = [];
  runProgram(p.code, p.info, main, ["50"], { print: (s) => evaluator.push(s), names: p.pres.names });
  assert.deepEqual(out, evaluator);
});

// Two items taken out of an array, each changed and put back (C386, the
// hail's `impulse on`): the second is written in place, the first copied,
// as where i = j both are one mote and the second change reads it as it
// was before the first. The array comes through `keep` and `array
// append`, which move items, so its items have one holder.
test("items taken out of an array and put back are written in place, both where their indices differ (C386, C404)", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "taken-")), "taken");
  cpSync(join(import.meta.dirname, "../../ters/examples/swarm"), dir, { recursive: true });
  const s = new Session(dir);
  const fill = (def: string, text: string) => s.replace(/□#(\w+)/.exec(s.view(def))![1], text);
  s.define("kick", "function", ["m", "d"]);
  fill("kick", "mote(m.x + d, m.life, m.follows)");
  s.define("both", "function", ["ms", "i", "j"]);
  fill("both", "a = ‹item at›(ms, i, mote(0.0, 0, 0))\nb = ‹item at›(ms, j, mote(0.0, 0, 0))\n‹replace at›(‹replace at›(ms, i, kick(a, 1.0)), j, kick(b, 10.0))");
  s.define("alive", "function", ["m"]);
  fill("alive", "m.life > 0");
  s.define("probe", "function", ["n"]);
  fill("probe", "ms = append(keep([mote(1.0, 1, 0), mote(2.0, 2, 0), mote(3.0, 0, 0), mote(4.0, 4, 0)], alive), [mote(5.0, 5, 0)])\nshow(both(both(both(both(ms, n, 2), 1, 1), 3, 0), 7, 2))");
  s.replace(/^(\w+)\s+n#/m.exec(s.view("main"))![1], "print(probe(first(‹read whole number›(‹item at›(arguments, 0, \"0\")), else 0)))");
  const p = loadProgram(dir), main = p.named("main");
  const info = infer(p.code, p.pres.names, undefined, p.options);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const evaluator: string[] = [], compiled: string[] = [];
  runProgram(p.code, info, main, [], { print: (x) => evaluator.push(x), names: p.pres.names });
  const t = represented({ title: "", code: p.code, own: p.own.defs, names: p.pres.names, info, reps: [], options: p.options }, main, false, true);
  const ir = lowerCore(t.code, t.info, t.names, [main]);
  runCoreMain(ir, "main", [], { print: (x) => compiled.push(x) });
  assert.deepEqual(compiled, evaluator);
  // Slot 1 changed twice: 2 + 10 from the mote as it was, not 2 + 1 + 10.
  assert.equal(evaluator[0], "[mote(12, 1, 0), mote(12, 2, 0), mote(24, 4, 0), mote(6, 5, 0)]");
  const js = printed(ir).js;
  assert.ok(js.includes(".constructor === K"), "a mote written in place");
  // Both motes where i and j differ (C404), mote b where they don't; slot
  // 7 is past the end, its stand-in a constant, never written.
  assert.match(js, /if \(\(!\(\w+ === \w+\)\)\) \{/);
  assert.equal(js.match(/\.constructor === K/g)?.length, 3);
});

test("records of several types are each written in place, not only the first type's", () => {
  // Each has one field changed; the first type's is also kept whole, so
  // nothing of its may be written.
  const k = new Lang(LIBRARY.code), main = k.def("main"), shown: Id[] = [];
  for (const [name, n] of [["Kept", 2], ["Second", 3], ["Third", 4]] as const) {
    const fs = Array.from({ length: n }, (_, i) => `f${i}`);
    const t = k.type(name, [], [[name, fs.map((f): [string, () => Id] => [f, () => k.tref(INT)])]]);
    const get = (p: Id, i: number) => k.call(t.f[`${name}.f${i}`], p);
    const moved = k.def(`moved ${name}`), twice = (p: Id) => k.call(moved, k.call(moved, p));
    k.define(moved, k.fn(["p"], (p) => k.call(t.v[name], k.call(INT_OPS.add, get(p, 0), get(p, 1)), ...fs.slice(1).map((_, i) => get(p, i + 1)))));
    shown.push(k.let("p", k.call(t.v[name], ...fs.map((_, i) => k.int(i + 1))), (p) => k.call(S.print, k.call(SHOW_ANY, name === "Kept" ? k.list(k.call(moved, p), p) : twice(p)))));
  }
  k.define(main, k.thunk(() => k.seq(...shown)));
  const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const evaluator: string[] = [], compiled: string[] = [];
  runProgram(code, info, main, [], { print: (s) => evaluator.push(s), names });
  runCoreMain(lowerCore(code, info, names, [main]), "main", [], { print: (s) => compiled.push(s) });
  assert.deepEqual(compiled, evaluator);
  const lowered = lowerScalar(code, info, names, [main], { data: true });
  ownedRecords(lowered, code, info, names, main);
  assert.deepEqual(lowered.records.filter((d) => d.owned).map((d) => d.name).sort(), ["Second", "Third"]);
});
