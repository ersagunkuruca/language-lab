// Units in a pinned signature (L252e): a pin keeps its definition's units,
// unit variables and all, so an edit that changes them is refused at the
// definition, callers are checked against the pin rather than the body,
// and a module's pins carry them (units.ts PinUnits). examples/track is
// the program (track.test.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Session } from "../mcp/session.ts";
import { publishVersion, upgrade } from "../src/lang/modules.ts";
import { merge, subtree, type NodeOf } from "../src/model.ts";
import { base, baseNames, checkOptions, optionsWith } from "../src/lang/load.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { ARITH } from "../src/lang/std.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { formatUnit, holeUnit } from "../src/units.ts";
import { showWithPinUnits } from "../src/lang/unit-types.ts";
import { fresh, pinsOf, showPin } from "../src/lang/signatures.ts";
import { Subst } from "../src/lang/types.ts";

function program() {
  const dir = mkdtempSync(join(tmpdir(), "pinned-units-"));
  writeFileSync(join(dir, "code.json"), JSON.stringify({ defs: [], nodes: {} }));
  writeFileSync(join(dir, "names.default.json"), "{}");
  const s = new Session(dir);
  const def = (name: string, params: string[], body: string) => {
    s.define(name, params.length ? "function" : "value", params);
    return s.replace(/□(#\w+)/.exec(s.view(name))![1], body);
  };
  return { s, def };
}
const defNamed = (s: Session, name: string) => s.own.find((d) => s.name(d) === name)!;

test("a pin's unit variables: whole powers, numbered as they first appear", () => {
  const { s, def } = program();
  def("side of", ["area"], "sqrt(area)");
  def("mean", ["a", "b"], "(a + b) / 2.0");
  def("work", ["force", "distance"], "force · distance / 2.0 + 0.0 J");
  for (const f of ["side of", "mean", "work"]) s.pin(f);
  const shown = (f: string) => { const p = s.pins[defNamed(s, f)]; return showWithPinUnits(fresh(p, new Subst()), p.units!, s.allNames); };
  assert.equal(shown("side of"), "(Float64 u²) -[Choice]-> Float64 u");
  assert.equal(shown("mean"), "(a u, a u) -> a u where a is a Number, and a has Division");
  // A unit written down is a base unit, the rest a variable.
  assert.equal(shown("work"), "(a u, a m²·kg/s²·u) -> a J where a is a Number, and a has Division");
  assert.equal(formatUnit({ "~0": 1, "~1": -2, s: 1 }), "s·u/v²");
  // The one ÷ at any number keeps units as Float64's / does (L299k).
  def("speed", ["distance", "time"], "divide(distance, time)");
  def("middle", ["a", "b"], "divide(a + b, 2.0)");
  for (const f of ["speed", "middle"]) s.pin(f);
  assert.equal(shown("speed"), "(a u, a v) -[a's Division]-> a u/v where a has Division");
  assert.equal(shown("middle"), "(a u, a u) -> a u where a is a Number, and a has Division");
  def("pace", [], "divide(10.0 m, 4.0 s)");
  assert.match(s.typeOf(defNamed(s, "pace")), /^a m\/s/);
  assert.throws(() => def("lost", [], "divide(10.0 m, 4.0 s) + 1.0 m"), /units don't agree here: m\/s can't meet m/);
});

test("an edit that keeps a pinned function's type but changes its units is refused at it", () => {
  const { s, def } = program();
  def("rate", ["amount", "time"], "amount / 2 / time");
  def("speed", [], "rate(100.0 m, 9.86 s)");
  s.pin("rate");
  assert.throws(() => s.replace("rate", "amount · time", "amount / 2 / time"), /rate is pinned to \(a u, a v\) -\[a's Division\]-> a u\/v where a is a Number, and a has Division, and this makes it \(a u, a v\) -\[a's Division\]-> a u·v/);
  // One that keeps them (more general, too) is taken.
  s.replace("rate", "amount / time", "amount / 2 / time");
  assert.equal(s.errors(), "ok");
});

test("callers are checked against the pin's units, not the body's", () => {
  const { s, def } = program();
  // Pinned at metres, then made to work in any unit: the pin still says metres.
  def("ahead", ["x"], "x / 2.0 + 1.0 m");
  s.pin("ahead");
  s.replace("ahead", "0.0", "1 m");
  assert.match(s.view("ahead"), /x \/ 2(\.0)? \+ 0/);
  assert.equal(s.errors(), "ok");
  assert.throws(() => def("late", [], "ahead(2.0 s)"), /units don't agree here/);
});

test("a published module's pins carry their units, and a program using it is checked by them", () => {
  const { s, def } = program();
  def("squared", ["x"], "x · x");
  def("hypot", ["a", "b"], "sqrt(a · a + b · b)");
  const r = publishVersion(null, "measures", s.code, s.names, [defNamed(s, "squared"), defNamed(s, "hypot")], LIBRARY.code, LIBRARY.pins);
  assert.ok(r.ok, r.ok ? "" : r.reason);
  const m = r.module, at = (n: string) => m.exports.find((d) => m.names[d] === n)!;
  assert.deepEqual(m.pins[at("squared")].units, { "0": { "~0": 1 }, out: { "~0": 2 } });
  assert.deepEqual(m.pins[at("hypot")].units, { "0": { "~0": 1 }, "1": { "~0": 1 }, out: { "~0": 1 } });
});

test("a new version that changes the units it promises isn't taken by an upgrade", () => {
  const { s, def } = program();
  def("rate", ["amount", "time"], "amount / 2 / time");
  const rate = defNamed(s, "rate");
  const v1 = publishVersion(null, "rates", s.code, s.names, [rate], LIBRARY.code, LIBRARY.pins);
  assert.ok(v1.ok);
  s.replace("rate", "amount · time", "amount / 2 / time");
  const v2 = publishVersion(v1.module, "rates", s.code, s.names, [rate], LIBRARY.code, LIBRARY.pins);
  assert.ok(v2.ok);
  const [a, b] = v2.module.lineages![rate];
  const r = upgrade(merge(LIBRARY.code, v2.module.code), a, b, v2.module.pins, baseNames(v2.module.names));
  assert.ok(!r.ok);
  assert.match(r.reason, /its units changed from \(a u, a v\) -\[a's Division\]-> a u\/v where a is a Number, and a has Division to/);
  // Back the other way too: u·v is no more general than u/v.
  assert.ok(!upgrade(merge(LIBRARY.code, v2.module.code), b, a, v2.module.pins, baseNames(v2.module.names)).ok);
});

// QA 11-15 Q1: a pin's units show wherever its type does, and a hole in a
// pinned definition says the unit it needs.
test("a pin shows its units, and a hole the unit the pin holds it to", () => {
  const { s, def } = program();
  def("rate", ["d", "t"], "d / t");
  def("lap", ["d"], "d + 400.0 m");
  s.pin("rate");
  const rate = defNamed(s, "rate");
  assert.equal(showPin(s.pins[rate], s.allNames), "(a u, a v) -[a's Division]-> a u/v where a has Division");
  // The use of a definition's first input made a hole.
  const hole = (name: string) => {
    const d = defNamed(s, name), fn = s.code.nodes[(s.code.nodes[d] as NodeOf<"def">).body!] as NodeOf<"lambda">;
    const use = subtree(s.code, fn.body).find((x) => { const n = s.code.nodes[x]; return n.kind === "ref" && n.target === fn.params[0]; })!;
    s.replace(use, "□");
    const h = subtree(s.code, d).find((x) => s.code.nodes[x].kind === "hole")!;
    return holeUnit(s.code, d, h);
  };
  // `□ / t` in rate: the pin says its input is any unit u, so the hole needs a u.
  assert.equal(formatUnit(hole("rate")!), "u");
  // Unpinned, a written unit fixes it: `□ + 400.0 m` needs metres.
  assert.equal(formatUnit(hole("lap")!), "m");
});

// Units inside a list, a map or a tuple, and those a function's own calls
// ask for: pinned at what it has, a definition keeps its pin (I2065).
test("a pin of units inside a value, or of a function that calls itself, is one its definition keeps", () => {
  const { s, def } = program();
  def("numbered", ["items", "from"], "match items; nil → nil; cons(item, rest) → cons((from, item), numbered(rest, from + 1))");
  def("apart", ["pair", "to"], "match pair; (a, b) → (a + to, b · to)");
  def("horner", ["constant", "others", "x"], "match others; nil → constant; cons(next, rest) → constant + x · horner(next, rest, x)");
  for (const f of ["numbered", "apart", "horner"]) s.pin(f);
  assert.deepEqual(s.info.errors.map((e) => e.message), []);
  const shown = (f: string) => showWithPinUnits(fresh(s.pins[defNamed(s, f)], new Subst()), s.pins[defNamed(s, f)].units!, s.allNames);
  assert.equal(shown("horner"), "(a u, List (a u), a) -> a u where a is a Number");
});

// Seven functions that all call each other: each one's units were worked out
// anew on every path between them, until they overflowed the stack (I2066).
test("a group of functions that all call each other can be pinned", () => {
  const k = new Lang();
  const defs = Array.from({ length: 7 }, (_, i) => k.def(`f${i}`));
  defs.forEach((d, i) => k.define(d, k.fn(["x", "n"], (x, n) => k.if(k.call(ARITH.less, n, k.lit(1)), x,
    defs.filter((_, j) => j !== i).reduce((sum: string, g) => k.call(ARITH.add, sum, k.call(g, x, k.call(ARITH.sub, n, k.lit(1)))), x)))));
  const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);
  const pins = pinsOf(info, defs, code);
  for (const d of defs) assert.deepEqual(pins[d].units, { "0": { "~0": 1 }, "1": {}, out: { "~0": 1 } });
  assert.deepEqual(infer(code, names, undefined, optionsWith(pins)).errors.filter((e) => /pinned/.test(e.message)), []);
});
