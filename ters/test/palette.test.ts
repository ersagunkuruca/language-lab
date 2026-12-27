// The palette offers only fillings that type-check. It checks the risky
// ones against just the definitions they can affect and shares that check
// between fillings that leave those definitions' types the same, so this
// confirms each offer against a full check of the program.

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { dependencies, replace, subtree, type Code, type Id, type NodeOf, isCall, type Call, nodeValues } from "../src/model.ts";
import { fillings, infer, type Filling } from "../src/lang/infer.ts";
import { checkOptions, loadProgram } from "../src/lang/load.ts";
import { pinsOf } from "../src/lang/signatures.ts";
import { showType, type Type } from "../src/lang/types.ts";
import { fillHole } from "../src/lang/refactor.ts";
import { capped, inSweep, sweep } from "./helpers.ts";
import { Lang } from "../src/lang/dsl.ts";
import { base } from "../src/lang/load.ts";
import { B } from "../src/prelude.ts";

// A definition and those that use it, on up: all that an edit in it can
// change the check of.
function usersOf(code: Code, def: Id): Set<Id> {
  const uses = new Map(code.defs.map((d) => [d, dependencies(code, d)]));
  const out = new Set([def]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const d of code.defs) if (!out.has(d) && [...uses.get(d)!].some((x) => out.has(x))) { out.add(d); grew = true; }
  }
  return out;
}

for (const name of ["calculus", "backwards", "queens"]) {
  test(`every filling the palette offers in ${name} type-checks`, async () => {
    const p = loadProgram(join(import.meta.dirname, "../examples", name));
    // The example's own calls: the library's (some ten thousand nodes now)
    // made this a half-hour run, each filling a whole check.
    const calls = nodeValues(p.own.nodes).filter((n): n is Call => isCall(n) && n.args.length > 0);
    const bad: string[] = [];
    // Eight calls a change, ten fillings each (T12); all of them nightly.
    for (const c of capped(sweep(calls.filter((_, i) => i % 9 === 0)), 8)) {
      const hole = c.args[0];
      const code = replace(p.code, hole, () => ({ kind: "hole" }));
      const info = infer(code);
      for (const f of capped(fillings(code, info, hole), 10)) {
        if (infer(fillHole(code, {}, hole, f).code).errors.length > info.errors.length) bad.push(`${hole}: ${JSON.stringify(f)}`);
        // Each check's trial of the library's substitution is held by a
        // WeakRef (types.ts trial), which keeps it until the running job
        // ends: in one job, every sweep in full kept every program it
        // checked and ran out of memory at 2 GB (I219). The editor checks
        // in tasks of their own.
        await new Promise((ok) => setImmediate(ok));
      }
    }
    assert.deepEqual(bad, []);
  });
}

// Fillings that leave the group's types the same don't always pass or fail
// together: units come from what's called (multiply multiplies them, add
// needs them equal). One function failing on units used to hide every
// other function of the same type.
test("a call's function as a hole: every function of the right type is offered, checked on its own units", () => {
  const p = loadProgram(join(import.meta.dirname, "../examples/physics"));
  const mul = nodeValues(p.code.nodes).find((n): n is Call => isCall(n) && p.code.nodes[n.fn].kind === "ref" && (p.code.nodes[n.fn] as NodeOf<"ref">).target === "builtin.mul")!;
  const code = replace(p.code, mul.fn, () => ({ kind: "hole" }));
  const info = infer(code);
  const offered = fillings(code, info, mul.fn).flatMap((f) => (f.kind === "ref" ? [f.target] : []));
  for (const op of ["builtin.arith.mul", "builtin.arith.add", "builtin.arith.sub"]) assert.ok(offered.includes(op), `${op} is offered`);
  for (const target of offered) assert.equal(infer(fillHole(code, {}, mul.fn, { kind: "ref", target, type: null as never }).code).errors.length, info.errors.length, target);
});

// A caller sees a definition's Choice dropped where its inputs answer each
// builtin that brings one (L125b): mod in fall's + does that, steady pow
// there doesn't, and physics' main prints. The two leave fall's types and
// its search the same, so pow's check, refused, used to refuse mod too.
test("a builtin that brings Choice is checked apart from a search that does", () => {
  const p = loadProgram(join(import.meta.dirname, "../examples/physics"));
  const fall = p.named("fall");
  const add = nodeValues(p.code.nodes).find((n): n is Call => isCall(n) && n.args.length === 2 && p.code.nodes[n.fn].kind === "ref" && p.pres.names[(p.code.nodes[n.fn] as NodeOf<"ref">).target] === "add" && new Set(subtree(p.code, fall)).has(n.id))!;
  const code = replace(p.code, add.fn, () => ({ kind: "hole" }));
  const info = infer(code, p.pres.names);
  const offered = fillings(code, info, add.fn).flatMap((f) => (f.kind === "ref" ? [f.target] : []));
  assert.ok(offered.includes("builtin.mod"), "mod is offered");
  assert.equal(infer(fillHole(code, {}, add.fn, { kind: "ref", target: "builtin.mod", type: null as never }).code).errors.length, info.errors.length);
});

// One + for every number type (NUMBERS.md, "One `+`"): where a Float64 or
// an Int is added, the palette offers the generic arithmetic and not each
// type's own, and a program with the generic one means what it did.
test("the palette offers one + − · for Float64s and Ints alike, and a program with it runs the same", async () => {
  const { ARITH } = await import("../src/lang/std.ts");
  const { runMain } = await import("../src/lang/run.ts");
  const own = /^builtin\.(int\.)?(add|sub|mul|neg|less)$/;
  for (const [name, op] of [["physics", "builtin.mul"], ["wc", "builtin.int.add"]]) {
    const p = loadProgram(join(import.meta.dirname, "../examples", name));
    const c = nodeValues(p.own.nodes).find((n): n is Call => isCall(n) && (p.code.nodes[n.fn] as NodeOf<"ref">).target === op)!;
    const code = replace(p.code, c.fn, () => ({ kind: "hole" }));
    const offered = fillings(code, infer(code, p.pres.names), c.fn).flatMap((f) => (f.kind === "ref" ? [f.target] : []));
    for (const g of [ARITH.add, ARITH.sub, ARITH.mul]) assert.ok(offered.includes(g), `${name}: ${g} offered`);
    assert.deepEqual(offered.filter((t) => own.test(t)), [], `${name}: no type's own arithmetic offered`);
  }
  const p = loadProgram(join(import.meta.dirname, "../examples/physics"));
  const run = (code: typeof p.code) => { const out: string[] = []; runMain(code, infer(code, p.pres.names), p.named("main"), { print: (s) => out.push(s) }); return out; };
  const fns = nodeValues(p.own.nodes).filter((n) => n.kind === "ref" && n.target === "builtin.mul").map((n) => n.id);
  let code = p.code;
  for (const f of fns) code = replace(code, f, () => ({ kind: "ref", target: ARITH.mul }));
  assert.ok(fns.length > 0);
  assert.deepEqual(infer(code, p.pres.names).errors, []);
  assert.deepEqual(run(code), run(p.code));
});

// A definition with a hole keeps its type while the hole is open (the
// editor holds it, as if pinned), so a filling that would change it is
// refused; the palette mustn't offer it. Ersagun's edit: die() for the seed
// of a hundred rolls, whose type has no Random (BACKLOG E81).
test("at a hole in a held definition, the palette offers only what keeps its type", () => {
  const p = loadProgram(join(import.meta.dirname, "../examples/dice"));
  const named = (n: string) => Object.keys(p.pres.names).find((d) => p.pres.names[d] === n)!;
  const rolls = named("a hundred rolls"), die = named("die");
  const lam = p.code.nodes[(p.code.nodes[rolls] as NodeOf<"def">).body!] as NodeOf<"lambda">;
  const seed = nodeValues(p.code.nodes).find((n) => n.kind === "ref" && n.target === lam.params[0])!.id;
  const held = pinsOf(infer(p.code, p.pres.names, undefined, checkOptions), [rolls]);
  const opts = { ...checkOptions, pins: { ...checkOptions.pins, ...held } };
  const code = replace(p.code, seed, () => ({ kind: "hole" }));
  const info = infer(code, p.pres.names, undefined, opts);
  const offered = fillings(code, info, seed);
  const own = offered.find((f) => "target" in f && f.target === lam.params[0]);
  assert.ok(own, "seed itself is offered");
  // and as the Float64 the held type says, not as any type (E84)
  assert.equal(showType(info.subst.zonk((own as { type: Type }).type), p.pres.names), "Float64");
  assert.ok(!offered.some((f) => "target" in f && f.target === die), "die() would give it Random");
  const bad = offered.filter((f) => infer(fillHole(code, {}, seed, f).code, p.pres.names, undefined, opts).errors.length > info.errors.length);
  assert.deepEqual(bad.map((f) => JSON.stringify(f)), []);
});

// The editor holds a type only for a definition something uses (I9027:
// a new function's type was held while he rewrote its body, with no caller
// to keep working, and the hold refused his fold).
test("a definition is held only when something outside it uses it", async () => {
  const { usedOutside } = await import("../../editor/typed.ts");
  const p = loadProgram(join(import.meta.dirname, "../examples/dice"));
  const named = (n: string) => Object.keys(p.pres.names).find((d) => p.pres.names[d] === n)!;
  assert.ok(usedOutside(p.code, named("a hundred rolls")), "main calls it");
  assert.ok(!usedOutside(p.code, named("main")), "nothing calls main");
  // main calling itself still has no caller; another definition calling it is one.
  const main = named("main"), die = named("die");
  const refIn = (d: string) => subtree(p.code, d).find((x) => p.code.nodes[x].kind === "ref" && x !== d)!;
  assert.ok(!usedOutside(replace(p.code, refIn(main), () => ({ kind: "ref", target: main })), main), "its own calls don't count");
  assert.ok(usedOutside(replace(p.code, refIn(die), () => ({ kind: "ref", target: main })), main));
});

// A new value's type is open, so a function written in place fits there
// too: a local helper can be started at a let (BACKLOG E128).
test("where any type goes, a new function is offered, and fills", () => {
  const k = new Lang();
  let hole = "";
  const f = k.def("f");
  k.define(f, k.fn(["x"], (x) => k.let("helper", (hole = k.hole()), () => k.call(B.add, x, k.lit(1)))));
  const code = base(k.code), info = infer(code);
  const lambdas = fillings(code, info, hole).filter((g) => g.kind === "lambda");
  assert.deepEqual(lambdas.map((g) => (g as { arity: number }).arity), [1, 2]);
  for (const g of lambdas) assert.equal(infer(fillHole(code, {}, hole, g).code).errors.length, info.errors.length);
  // Where the type is fixed, it isn't: x + □ takes a number.
  const sum = nodeValues(code.nodes).find((n): n is Call => isCall(n) && (code.nodes[n.fn] as NodeOf<"ref">).target === B.add)!;
  const fixed = replace(code, sum.args[1], () => ({ kind: "hole" }));
  assert.ok(!fillings(fixed, infer(fixed), sum.args[1]).some((g) => g.kind === "lambda"));
});

// Enter on `match xs` takes the first row, and it was a Bool's (I9060).
test("a name nothing has typed is split as the program's own types first, then a List, and a Bool last", () => {
  const k = new Lang();
  const own = k.type("Shape", [], [["round", []], ["square", []]]).def;
  const f = k.def("f");
  let hole = "";
  k.define(f, k.fn(["xs"], () => (hole = k.hole())));
  const code = base(k.code);
  const on = (kind: string) => fillings(code, infer(code), hole).filter((g) => g.kind === kind && "on" in g && g.on).map((g) => (g as { type: string }).type);
  assert.deepEqual(on("match").slice(0, 5), [own, "std.list", "std.optional", "std.tuple2", "std.bool"]);
  assert.equal(on("fold")[0], "std.list");
  // With no value named, a Bool still comes first: that match is an if.
  assert.equal((fillings(code, infer(code), hole).find((g) => g.kind === "match" && !g.on) as { type: string }).type, "std.bool");
});

// A definition with results has a direction its body decides, which a
// filling can break: float64 polar with something else for its length
// gave several answers where Trig's implementation needs one, and every
// Float64 in scope was offered there (BACKLOG I100).
test("in a definition with results, only fillings that keep its direction are offered", async () => {
  const { LIBRARY } = await import("../src/lang/library.ts");
  const polar = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "float64 polar")!;
  const code0 = base(new Lang().code);
  const lam = code0.nodes[(code0.nodes[polar] as NodeOf<"def">).body!] as NodeOf<"lambda">;
  const hole = nodeValues(code0.nodes).find((n) => n.kind === "ref" && n.target === lam.params[0] && n.id.startsWith(polar))!.id;
  const code = replace(code0, hole, () => ({ kind: "hole" }));
  const info = infer(code);
  const offered = fillings(code, info, hole);
  assert.ok(offered.some((f) => f.kind === "ref" && f.target === lam.params[0]), "the length itself is offered");
  // Each offer is checked in the definitions it can change, polar's and those
  // that use it: 2 of the library's thousand and more. A whole check of each
  // of the 264 took 340 s (I9078); a slice of them is checked whole too, all
  // of them nightly.
  const affected = usersOf(code, polar);
  const refuses = (f: Filling, whole = false) => infer(fillHole(code, {}, hole, f).code, {}, whole ? undefined : { from: info, only: affected }).errors.length > info.errors.length;
  assert.deepEqual(offered.filter((f) => refuses(f)).map((f) => JSON.stringify(f).slice(0, 80)), []);
  assert.deepEqual(offered.filter((f, i) => inSweep(i) && refuses(f, true)).map((f) => JSON.stringify(f).slice(0, 80)), [], "a whole check");
  // Both checks refuse what isn't offered: cos for the length.
  const cos: Filling = { kind: "ref", target: Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "cos")!, type: null as never };
  assert.ok(!offered.some((f) => f.kind === "ref" && f.target === cos.target));
  assert.ok(refuses(cos) && refuses(cos, true));
});

// Where a record's type is wanted and one of its type is in scope, the
// palette offers it with one field changed, set((m) ↦ m.pc, machine, □)
// (E214: machine rebuilt its 8-field Machine from its own fields 12
// times), and the filled program type-checks and runs.
test("a record in scope with one field changed is offered where its type goes", async () => {
  const { STRING } = await import("../src/lang/types.ts");
  const k = new Lang();
  const M = k.type("Machine", [], [["machine", [["pc", () => k.tref("type.number")], ["name", () => k.tref(STRING)]]]]);
  const step = k.def("step");
  let hole = "";
  // m.pc says m is a Machine; what step gives is still open.
  k.define(step, k.fn(["m"], (m) => k.let("at", k.call(M.f["machine.pc"], m), () => (hole = k.hole()))));
  const code = base(k.code);
  const info = infer(code);
  const offers = fillings(code, info, hole).filter((f) => f.kind === "set");
  assert.deepEqual(offers.map((f) => (f.kind === "set" ? f.field : "")), [M.f["machine.pc"], M.f["machine.name"]]);
  const filled = fillHole(code, {}, hole, offers[0]).code;
  assert.equal(infer(filled).errors.length, info.errors.length);
  // Not where any type goes: a new value's hole doesn't list every field
  // of every record in scope.
  const k2 = new Lang();
  const g = k2.def("g");
  let h2 = "";
  const M2 = k2.type("Machine", [], [["machine", [["pc", () => k2.tref("type.number")], ["name", () => k2.tref(STRING)]]]]);
  k2.define(g, k2.fn(["n"], (n) => k2.let("m", k2.call(M2.v.machine, n, k2.lit("")), (m) => k2.let("v", (h2 = k2.hole()), () => m))));
  const c2 = base(k2.code);
  assert.equal(fillings(c2, infer(c2), h2).filter((f) => f.kind === "set").length, 0);
});

// A definition whose result is free until it's filled: each offer pins it
// to a type of its own, and a caller that uses the result as a number
// refuses those that aren't (E103f, checked before any whole check).
test("where a definition's result is open, only what its callers can use is offered, as a whole check says", () => {
  const k = new Lang();
  let hole = "";
  const f = k.def("f"), g = k.def("g");
  k.define(f, k.fn(["x"], () => (hole = k.hole())));
  k.define(g, k.fn(["y"], (y) => k.call(B.add, k.call(f, y), k.lit(1))));
  const code = base(k.code), info = infer(code);
  const offered = fillings(code, info, hole);
  assert.ok(offered.length > 0);
  for (const o of offered) assert.equal(infer(fillHole(code, {}, hole, o).code).errors.length, info.errors.length, JSON.stringify(o));
  // What a whole check would refuse (true, a Bool) isn't offered.
  assert.ok(!offered.some((o) => "target" in o && o.target === "std.bool.true"));
});

test("a type with an open number says what the number can be (I9030)", async () => {
  const { numberTip } = await import("../../editor/typed.ts");
  // Run lengths' count, as Ersagun met it on 12-22: written 1 and + 1.
  assert.match(numberTip("List (a, b) where a has =, and b is a Number")!, /^b can be any kind of number: .* is an Int\.$/);
  assert.match(numberTip("(a, b) -> a where a, b are Numbers")!, /^a, b can be /);
  assert.equal(numberTip("List Int"), null);
  assert.equal(numberTip("(a) -> Text where a has Show"), null);
});
