// Cells (LANGUAGE.md, "Cells"): Solid.js-style reactivity and values
// computed on demand, through one effect and its handler (src/lang/cells.ts),
// and the two programs written on it (src/lang/cells-programs.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Code, Id } from "../src/model.ts";
import type { Names } from "../src/presentation.ts";
import { Cells, carried, handOver, matchedRows } from "../src/lang/cells.ts";
import { counterProgram, fractionsProgram } from "../src/lang/cells-programs.ts";
import { infer } from "../src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { Lang } from "../src/lang/dsl.ts";
import { ArrayView, arrayOf, itemsIn, pushBack, pushFront, pushOwned, replaceIn, replaceOwned } from "../src/lang/array-view.ts";
import { equal, makeRunner, runMain, tracks, type Value } from "../src/lang/run.ts";
import { CELL_OPS, S } from "../src/lang/std.ts";
import { showType } from "../src/lang/types.ts";
import { evaluatorCall, mountHtml } from "../src/lang/html.ts";
import { fakeDoc, FakeEl, FakeText } from "./fakedom.ts";
import { B } from "../src/prelude.ts";
import { seeded } from "./helpers.ts";

// ---------------------------------------------------------------- the handler alone

test("a formula runs when first read, is remembered, and runs again only when a cell it read changed", () => {
  const c = new Cells(equal);
  const a = c.cell(1), b = c.cell(10);
  let runs = 0;
  const f = c.formula(() => { runs++; return (c.read(a) as number) * 2; });
  assert.equal(runs, 0);
  assert.equal(c.read(f), 2);
  assert.equal(c.read(f), 2);
  assert.equal(runs, 1);
  c.write(b, 11); // not read by f
  assert.equal(c.read(f), 2);
  assert.equal(runs, 1);
  c.write(a, 5);
  assert.equal(runs, 1, "lazy: nothing runs until someone reads");
  assert.equal(c.read(f), 10);
  assert.equal(runs, 2);
});

test("watchers run once per batch, in a diamond each only once, and a formula whose value didn't change stops the update", () => {
  const c = new Cells(equal);
  const a = c.cell(1);
  const parity = c.formula(() => (c.read(a) as number) % 2);
  const left = c.formula(() => (c.read(a) as number) + 1), right = c.formula(() => (c.read(a) as number) * 10);
  const seen: string[] = [];
  c.watch(() => { seen.push(`sum ${(c.read(left) as number) + (c.read(right) as number)}`); });
  c.watch(() => { seen.push(`parity ${c.read(parity)}`); });
  assert.deepEqual(seen, ["sum 12", "parity 1"]);
  c.batch(() => { c.write(a, 2); c.write(a, 3); });
  // parity went 1 → 1: its watcher doesn't run
  assert.deepEqual(seen, ["sum 12", "parity 1", "sum 34"]);
  c.write(a, 4);
  assert.deepEqual(seen.slice(3), ["sum 45", "parity 0"]);
});

test("dependencies are dynamic: a branch not taken isn't tracked", () => {
  const c = new Cells(equal);
  const on = c.cell(1), x = c.cell(1);
  let runs = 0;
  c.watch(() => { runs++; if (c.read(on)) c.read(x); });
  c.write(x, 2);
  assert.equal(runs, 2);
  c.write(on, 0);
  assert.equal(runs, 3);
  c.write(x, 3);
  assert.equal(runs, 3, "x isn't read any more");
});

// ---------------------------------------------------------------- in the language

function check(p: { code: Code; names: Names }) {
  const code = base(p.code), names = baseNames(p.names);
  const info = infer(code, names, undefined, checkOptions);
  return { code, names, info, type: (d: Id) => showType(info.typeOf.get(d)!, names) };
}

test("the types: reading is Cells, writing is Update (a world effect), and a formula may not write", () => {
  const k = new Lang();
  const counter = k.def("counter");
  k.define(counter, k.thunk(() => k.call(CELL_OPS.cell, k.lit(0))));
  const bump = k.def("bump");
  k.define(bump, k.fn(["c"], (c) => k.call(CELL_OPS.write, c, k.call(B.add, k.call(CELL_OPS.read, c), k.lit(1)))));
  const twice = k.def("twice");
  k.define(twice, k.fn(["c"], (c) => k.call(CELL_OPS.formula, k.thunk(() => k.call(B.mul, k.call(CELL_OPS.read, c), k.lit(2))))));
  const bad = k.def("writes in a formula");
  k.define(bad, k.fn(["c"], (c) => k.call(CELL_OPS.formula, k.thunk(() => k.call(CELL_OPS.write, c, k.lit(1))))));
  const searching = k.def("writes in a search");
  k.define(searching, k.fn(["c"], (c) => k.call(S.all, k.thunk(() => k.call(CELL_OPS.write, c, k.call(S.oneOf, k.list(k.lit(1), k.lit(2))))))));
  const reading = k.def("reads in a search");
  k.define(reading, k.fn(["c"], (c) => k.call(S.all, k.thunk(() => k.call(B.add, k.call(CELL_OPS.read, c), k.call(S.oneOf, k.list(k.lit(1), k.lit(2))))))));
  const p = check(k);
  // cell(0): a cell of some Number, which its users say (WHAT-NUMBER-MEANS.md).
  assert.equal(p.type(counter), "() -[Cells]-> Cell a");
  assert.equal(p.type(bump), "(Cell Float64) -[Cells, Diverge, Update]-> Unit");
  assert.equal(p.type(twice), "(Cell Float64) -[Cells]-> Cell Float64");
  assert.equal(p.type(reading), "(Cell Float64) -[Cells, Diverge]-> List Float64");
  const errs = p.info.errors.map((e) => `${p.names[e.id] ?? ""} ${e.message}`).join("\n");
  assert.match(errs, /Update/);
  assert.ok(p.info.errors.some((e) => e.message.includes("while a Choice is open")), errs);
  assert.ok(!errs.includes("reads in a search"));
});

test("cells aren't plain data: they can't be compared or shown", () => {
  const k = new Lang();
  const same = k.def("same");
  k.define(same, k.thunk(() => k.equal(k.call(CELL_OPS.cell, k.lit(1)), k.call(CELL_OPS.cell, k.lit(1)))));
  assert.ok(check(k).info.errors.length > 0);
});

// A page in memory (test/fakedom.ts), read as its leaves: texts, and a
// button as [its label].
function leaves(n: FakeEl | FakeText): string[] {
  if (n instanceof FakeText) return n.textContent ? [n.textContent] : [];
  if (n.tag === "button") return [`[${n.textContent}]`];
  return n.kids.flatMap(leaves);
}
const shown = (n: FakeEl | FakeText) => leaves(n).join(" | ");

function page(p: ReturnType<typeof counterProgram> | ReturnType<typeof fractionsProgram>) {
  const c = check(p);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const cells = new Cells(equal);
  const value = runMain(c.code, c.info, p.main, { print: () => {}, names: c.names, cells });
  const ran: string[] = [];
  const root = mountHtml(value, { cells, doc: fakeDoc(), call: evaluatorCall, ran: (el) => ran.push(shown(el as FakeEl | FakeText)) }) as FakeEl;
  const all = (e: FakeEl): FakeEl[] => [e, ...e.kids.flatMap((k) => (k instanceof FakeEl ? all(k) : []))];
  const button = (label: string, nth = 0) => all(root).filter((e) => e.tag === "button" && e.textContent === label)[nth];
  return { c, root, cells, ran, button, all: () => all(root), text: () => shown(root) };
}

test("the counter page: a click re-runs exactly the texts that read what changed", () => {
  const p = page(counterProgram());
  assert.equal(p.text(), "[−] | 0 | [+] | doubled: 0 | [details] | count squared: 0 | try the counter | [done] | hide the details | [done] | 2 to do");
  p.button("+").fire("click");
  assert.deepEqual(p.ran, ["1", "doubled: 2", "count squared: 1"]);
  p.ran.length = 0;
  p.button("details").fire("click");
  assert.deepEqual(p.ran, ["details hidden: this text no longer reads count"]);
  p.ran.length = 0;
  p.button("+").fire("click");
  assert.deepEqual(p.ran, ["2", "doubled: 4"], "the hidden details don't read count, so they don't run");
  p.ran.length = 0;
  const entry = p.all().find((e) => e.tag === "input")!;
  entry.type_("write the docs");
  entry.fire("keydown", { key: "Enter" });
  assert.equal(entry.value, "", "the field empties");
  assert.match(p.text(), /hide the details \| \[done\] \| write the docs \| \[done\] \| 3 to do$/);
  // The field's own value (no text, so "") runs when typed into and when
  // emptied; otherwise only the list and the count.
  assert.deepEqual(p.ran.map((t) => t.split(" | ")[0]), ["", "try the counter", "3 to do", ""]);
  p.button("done", 0).fire("click");
  assert.match(p.text(), /count squared|details hidden/);
  assert.match(p.text(), /\| hide the details \| \[done\] \| write the docs \| \[done\] \| 2 to do$/);
});

test("continued fractions on demand: terms are computed once, and only as many as are read", () => {
  const p = page(fractionsProgram());
  const lines = () => p.all().filter((e) => e.attrs.get("class") === "ui-text").map((e) => e.textContent);
  const [r2, e, sum, diff, inv, sq] = lines();
  assert.match(r2!, /^√2 = \[1; 2, 2, 2, 2, 2, 2, 2, 2, 2\] ≈ 1\.41421/);
  assert.match(e!, /^e = \[2; 1, 2, 1, 1, 4, 1, 1, 6, 1\] ≈ 2\.71828/);
  // √2 + e = 4.13249534…, e − √2 = 1.30406826…, 1/√2 = 0.70710678…
  assert.match(sum!, /^√2 \+ e = \[4; 7, 1, 1, 4, 1, 3, 2, 1, 3\] ≈ 4\.1324/);
  assert.match(diff!, /^e − √2 = \[1; 3, 3, 2, 6, 3, 17, 1, 1, 3\] ≈ 1\.3040/);
  assert.match(inv!, /^1 \/ √2 = \[0; 1, 2, 2, 2, 2, 2, 2, 2, 2\] ≈ 0\.7071/);
  assert.match(sq!, /^√2 × √2 = no first term after 300 steps/);
  // One more term to show: a few more formulas run, not all of them again.
  const slider = p.all().filter((e) => e.tag === "input")[0];
  const before = p.cells.runs;
  slider.type_("11");
  const more = p.cells.runs - before;
  assert.match(lines()[0]!, /^√2 = \[1; 2, 2, 2, 2, 2, 2, 2, 2, 2, 2\]/);
  // n = 4 is a square: now √4 × √4 has terms, and it is 4.
  const n = p.all().filter((e) => e.tag === "input")[1];
  n.type_("4");
  assert.equal(lines()[0], "√4 = [2] ≈ 2");
  assert.equal(lines()[5], "√4 × √4 = [4]");
  assert.ok(more <= 12, `showing one more term ran ${more} formulas and watchers`);
});

test("the same program runs in a plain run too: a formula is a lazy, remembered value", () => {
  const p = fractionsProgram();
  const c = check(p);
  const r = makeRunner(c.code, c.info, { print: () => {}, names: c.names });
  const root = r.value(p.defs.root) as unknown as (n: Value) => Iterable<Value>;
  const terms = r.value(p.defs.terms) as unknown as (x: Value, n: Value) => Iterable<Value>;
  const show = r.value(p.defs.showTerms) as unknown as (x: Value) => Iterable<Value>;
  const first = <T,>(it: Iterable<T>) => { for (const x of it) return x; throw new Error("none"); };
  assert.equal(first(show(first(terms(first(root(7)), 9)))), "[2; 1, 1, 1, 4, 1, 1, 1, 4]");
});

// I109: what a page did, carried to the same page started again.
test("handOver writes the changed cells to the cells made in the same order", () => {
  const data = (n: number) => ({ tag: "t", fields: [n] }) as unknown as Value;
  const from = new Cells(equal), to = new Cells(equal);
  from.kept = []; to.kept = [];
  const [a1, b1, c1, d1] = [from.cell(1), from.cell(data(1)), from.cell(5), from.cell(0n)];
  const [a2, b2, c2, d2] = [to.cell(1), to.cell(data(1)), to.cell(6), to.cell(0)];
  from.write(a1, 2); from.write(b1, data(3)); from.write(c1, 7); from.write(d1, 4n);
  // a and b carried; c started different and d is held another way, so not.
  assert.equal(handOver(from.kept, to.kept, to), 2);
  assert.equal(to.peek(a2), 2);
  assert.deepEqual(to.peek(b2), data(3));
  assert.equal(to.peek(c2), 6);
  assert.equal(to.peek(d2), 0);
});

// C354: the compiled page holds its lists as arrays, the interpreted one as
// cons cells; what's carried either way is made the other's way.
test("handOver and carried make lists the other engine's way", async () => {
  const { arrayOf, itemsIn, ArrayView } = await import("../src/lang/array-view.ts");
  const { CONS, NIL } = await import("../src/lang/std.ts");
  const cons = (...xs: unknown[]) => xs.reduceRight((l: unknown, x) => ({ tag: CONS, fields: [x, l] }), { tag: NIL, fields: [] }) as Value;
  const state = (cards: Value) => ({ tag: "s", fields: [cards, 1] }) as unknown as Value;
  const card = (n: number, tags: Value) => ({ tag: "c", fields: [n, tags] }) as unknown as Value;
  const from = new Cells(equal), to = new Cells(equal);
  from.kept = []; to.kept = [];
  const a = from.cell(state(cons())), b = to.cell(state(arrayOf([]) as unknown as Value));
  from.write(a, state(cons(card(1, cons("x")), card(2, cons()))));
  assert.equal(handOver(from.kept, to.kept, to), 1);
  const got = to.peek(b) as unknown as { fields: [InstanceType<typeof ArrayView>] };
  assert.ok(got.fields[0] instanceof ArrayView);
  const items = itemsIn(got.fields[0]) as { fields: [number, unknown] }[];
  assert.deepEqual(items.map((c) => c.fields[0]), [1, 2]);
  assert.ok(items[0].fields[1] instanceof ArrayView, "an item's own list too");
  // Back: a compiled page's snapshot taken up by the interpreted page.
  const back = carried(state(arrayOf([]) as unknown as Value), state(cons()), to.peek(b));
  assert.deepEqual(back?.value, state(cons(card(1, cons("x")), card(2, cons()))));
});

// E279a: the same page's next version, edited, takes over what was done on
// the last; an edit that adds or takes away a cell starts it afresh.
test("handOver between versions carries only when both made as many cells", () => {
  const from = new Cells(equal), to = new Cells(equal), more = new Cells(equal);
  from.kept = []; to.kept = []; more.kept = [];
  const [a1, b1] = [from.cell(1), from.cell(10)];
  const [a2, b2] = [to.cell(1), to.cell(20)];
  const [a3] = [more.cell(1), more.cell(10), more.cell(0)];
  from.write(a1, 2); from.write(b1, 11);
  // b's first value was edited, so b starts from its new one.
  assert.equal(handOver(from.kept, to.kept, to, true), 1);
  assert.equal(to.peek(a2), 2);
  assert.equal(to.peek(b2), 20);
  assert.equal(handOver(from.kept, more.kept, more, true), -1);
  assert.equal(more.peek(a3), 1);
});

// ---------------------------------------------------------------- kept plainly (L99e)

test("cells kept plainly: a write is a store, nothing is compared, and undo still works", () => {
  let compared = 0;
  const c = new Cells((a, b) => { compared++; return equal(a, b); }, true);
  const a = c.cell([1, 2, 3] as unknown as Value);
  for (let i = 0; i < 100; i++) c.write(a, [i] as unknown as Value);
  assert.deepEqual(c.read(a), [99]);
  assert.equal(compared, 0);
  assert.throws(() => c.formula(() => 1 as Value), /kept plainly/);
});

test("a program with no formula, each or page keeps its cells plainly; one with them tracks", () => {
  const k = new Lang();
  const main = k.def("main");
  k.define(main, k.thunk(() => k.let("c", k.call(CELL_OPS.cell, k.lit(1)), (c) => k.seq(k.call(CELL_OPS.write, k.x(c), k.lit(2)), k.call(CELL_OPS.read, k.x(c))))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  assert.equal(tracks(code, main), false);
  assert.equal(runMain(code, info, main, { print: () => {}, names }), 2);
  const p = counterProgram();
  assert.equal(tracks(base(p.code), p.main), true);
});

// I348: a cell holding a long list (the looper's recording, a few hundred
// thousand samples) is carried across an edit without overflowing the
// call stack: each edit's compiled page failed to take over, and the page
// ran interpreted on the editor's thread instead.
test("a cell holding a long list is carried to the edited page", () => {
  const list = (n: number, last = 0) => { let l: unknown = { tag: "nil", fields: [] }; for (let i = n - 1; i >= 0; i--) l = { tag: "cons", fields: [i === n - 1 ? last : i, l] }; return l; };
  const first = list(300000), now = list(300000, 7);
  assert.deepEqual(carried(first, list(300000) as Value, now), { value: now });
  assert.equal(carried(first, list(300000, 1) as Value, now), null);
});

// G24d: an edited page's compiled version runs on a copy of its own
// runtime, so the last version's Maps and arrays are another copy's
// classes: they're carried, made again of this copy's, as the new version
// holds them.
test("handOver carries Maps and arrays made by another copy of the runtime", async () => {
  const here = await import("../src/lang/table.ts");
  const copy = "?another-copy";
  const there = (await import(`../src/lang/table.ts${copy}`)) as typeof here;
  const { arrayOf, itemsIn, ArrayView } = await import("../src/lang/array-view.ts");
  const thereArrays = (await import(`../src/lang/array-view.ts${copy}`)) as typeof import("../src/lang/array-view.ts");
  assert.notEqual(here.Table, there.Table);
  const world = (things: unknown, ticks: number, drops: unknown) => ({ tag: "w", fields: [things, ticks, drops] }) as unknown as Value;
  const direct = (t: typeof here, entries: [number, unknown][]) => new t.Table(new t.DirectMap(entries) as unknown as Map<unknown, unknown>);
  const keyed = (t: typeof here, entries: [Value, unknown][]) => { const m = new Map(); for (const [k, v] of entries) m.set(t.held(k), new t.Keyed(k, v)); return new t.Table(m); };
  const pt = (x: number, y: number) => ({ tag: "p", fields: [x, y] }) as unknown as Value;
  const from = new Cells(equal), to = new Cells(equal);
  from.kept = []; to.kept = [];
  const a = from.cell(world(direct(there, []), 0, keyed(there, [])));
  const b = to.cell(world(direct(here, []), 0, keyed(here, [])));
  from.write(a, world(direct(there, [[1, pt(1, 2)], [3, thereArrays.arrayOf([pt(5, 6)])]]), 40, keyed(there, [[pt(0, 1), "a"]])));
  assert.equal(handOver(from.kept, to.kept, to), 1);
  const got = to.peek(b) as unknown as { fields: [InstanceType<typeof here.Table>, number, InstanceType<typeof here.Table>] };
  assert.equal(got.fields[1], 40);
  assert.ok(got.fields[0] instanceof here.Table && got.fields[0].m instanceof here.DirectMap, "made of this copy's table, held as the new version holds it");
  assert.deepEqual(got.fields[0].m.get(1), pt(1, 2));
  const items = got.fields[0].m.get(3);
  assert.ok(items instanceof ArrayView, "an array inside made of this copy's too");
  assert.deepEqual(itemsIn(items as InstanceType<typeof ArrayView>), [pt(5, 6)]);
  const k = got.fields[2].m.get(here.held(pt(0, 1)));
  assert.ok(k instanceof here.Keyed && k.value === "a");
  assert.equal(here.tableRead(got.fields[2], pt(0, 1), null), "a");
  // A first value the edit changed isn't carried (as before).
  const c = from.cell(world(direct(there, [[1, 1]]), 0, keyed(there, [])));
  const d = to.cell(world(direct(here, [[1, 2]]), 0, keyed(here, [])));
  from.write(c, world(direct(there, [[1, 5]]), 3, keyed(there, [])));
  handOver([from.kept[1]], [to.kept[1]], to);
  assert.equal((to.peek(d) as unknown as { fields: unknown[] }).fields[1], 0);
  void arrayOf;
});

const { CONS: CONS_ID, NIL: NIL_ID } = await import("../src/lang/std-ids.ts");
// G24d: a function the page made at the start and still holds (a record
// of functions an item is given, greenhouse's) is the new version's at the
// same place, so it runs the edited code; one made since can't be carried.
test("handOver gives the new version's functions where the last one's first value held them", () => {
  const kind = (f: unknown) => ({ tag: "k", fields: [f] }) as unknown as Value;
  const item = (k: Value, x: number) => ({ tag: "i", fields: [k, x] }) as unknown as Value;
  const pool = (...xs: Value[]) => ({ tag: "pool", fields: [xs.reduceRight((l: unknown, x) => ({ tag: CONS_ID, fields: [x, l] }), { tag: NIL_ID, fields: [] }), xs.length] }) as unknown as Value;
  const oldF = (x: number) => x + 1, newF = (x: number) => x + 2;
  const oldK = kind(oldF), newK = kind(newF);
  const from = new Cells(equal), to = new Cells(equal);
  from.kept = []; to.kept = [];
  const a = from.cell(pool(item(oldK, 0))), b = to.cell(pool(item(newK, 0)));
  // An item spawned since, sharing the kind made at the start.
  from.write(a, pool(item(oldK, 5), item(oldK, 7)));
  assert.equal(handOver(from.kept, to.kept, to, true), 1);
  type R = { fields: unknown[] };
  const got = to.peek(b) as unknown as R;
  const first = ((got.fields[0] as R).fields[0]) as { fields: [R, number] };
  assert.equal(first.fields[1], 5);
  assert.equal(first.fields[0].fields[0], newF, "the kind's function is the new version's");
  const second = (((got.fields[0] as R).fields[1] as R).fields[0]) as { fields: [R, number] };
  assert.equal(second.fields[1], 7);
  assert.equal(second.fields[0].fields[0], newF, "an item made since, sharing it, too");
  // A closure made since: the page starts afresh.
  const c = new Cells(equal), d = new Cells(equal);
  c.kept = []; d.kept = [];
  const e = c.cell(kind(oldF));
  d.cell(kind(newF));
  c.write(e, kind((x: number) => x * 3));
  assert.equal(handOver(c.kept, d.kept, d, true), -1);
});

test("each finds its old rows by item and by a key equal items share, as a walk over them all would (C354i)", () => {
  // The walk each had: for each new item, the first old row not taken
  // whose item is the item itself, else the first equal one.
  const walk = (old: Value[], items: Value[], same: (a: Value, b: Value) => boolean) => {
    const rest = old.map((x, i) => ({ x, i }));
    const at = items.map((item) => {
      let j = rest.findIndex((r) => r.x === item);
      if (j < 0) j = rest.findIndex((r) => same(r.x, item));
      return j >= 0 ? rest.splice(j, 1)[0].i : -1;
    });
    return { at, taken: old.map((_, i) => !rest.some((r) => r.i === i)) };
  };
  const rand = seeded(7).int;
  const card = (k: number): Value => ({ tag: "card", fields: [`Card ${k % 9}`, k % 3, { tag: "tags", fields: [k % 2 ? "a" : "b"] }, k % 5 === 0 ? -0 : 0, k % 11 === 0 ? NaN : 1] } as unknown as Value);
  const pool = Array.from({ length: 40 }, (_, k) => card(k));
  const values: Value[] = [...pool, "x", "y", 1, 0, -0, NaN, 2n as unknown as Value, { tag: "std.list.nil", fields: [] } as unknown as Value];
  for (let round = 0; round < 200; round++) {
    const pick = () => (rand(3) === 0 ? card(rand(40)) : values[rand(values.length)]);
    const old = Array.from({ length: rand(30) }, pick), items = Array.from({ length: rand(30) }, pick);
    for (const same of [equal, Object.is] as ((a: Value, b: Value) => boolean)[]) assert.deepEqual(matchedRows(old, items, same), walk(old, items, same), `round ${round}`);
  }
});

// A list held as an array with items pushed on its end makes a row for
// each and copies neither list (C354j). Whatever is done to it in between,
// each gives f of the items it has, keeps the rows of those that stay, and
// disposes of the others.
test("each over an array: pushes at its end make only their rows, any other change is matched (C354j)", () => {
  const lists = { from: (v: Value) => itemsIn(v as unknown as ArrayView) as Value[], to: (xs: Value[]) => arrayOf(xs) as unknown as Value };
  const items = (v: Value) => itemsIn(v as unknown as ArrayView) as Value[];
  const rand = seeded(11).int;
  for (let round = 0; round < 60; round++) {
    const c = new Cells(equal);
    let xs = arrayOf(Array.from({ length: rand(5) }, (_, i) => `a${i}`)), n = 0, stop = false;
    const tick = c.cell(0);
    // A formula, as a page's view keeps a list, or the cell itself.
    const src = round % 2 ? c.formula(() => { c.read(tick); return new ArrayView(xs.ver, xs.start, xs.n) as unknown as Value; }) : c.cell(xs as unknown as Value);
    const rows = c.each(src, (x) => { if (stop && x === "bad") throw new Error("stopped"); return `row ${x as string}`; }, lists);
    const show = () => { if (round % 2) c.write(tick, ++n); else c.write(src, new ArrayView(xs.ver, xs.start, xs.n) as unknown as Value); };
    const read = () => items(c.read(rows));
    assert.deepEqual(read(), itemsIn(xs).map((x) => `row ${x as string}`));
    for (let step = 0; step < 30; step++) {
      const x = `s${step}`, was = xs, made = c.rowsMade, what = rand(8);
      if (what < 3) xs = pushBack(xs, x);
      else if (what === 3) xs = pushBack(pushBack(xs, x), `${x}'`);
      else if (what === 4) xs = pushFront(xs, x);
      else if (what === 5 && xs.n) xs = replaceIn(xs, rand(xs.n), x);
      else if (what === 6 && xs.n) xs = arrayOf(itemsIn(xs).slice(1));
      // Another push onto the older view: a buffer of its own.
      else if (what === 7) { pushBack(xs, "elsewhere"); xs = pushBack(xs, x); }
      show();
      const got = c.read(rows) as unknown as ArrayView;
      assert.deepEqual(itemsIn(got), itemsIn(xs).map((y) => `row ${y as string}`), `round ${round}, step ${step}`);
      if (what < 3) assert.equal(c.rowsMade - made, xs.n - was.n);
      // Whoever holds what each gave may write it in place where nobody
      // else holds it: each's own copy is marked shared.
      if (what === 0) { replaceOwned(got, 0, "written"); pushOwned(new ArrayView(got.ver, got.start, got.n), "more"); c.write(tick, ++n); }
    }
    // A push whose row stops leaves the rows as they were.
    const before = xs.n;
    stop = true; xs = pushBack(pushBack(xs, "good"), "bad");
    assert.throws(() => { show(); c.read(rows); }, /stopped/);
    // It stays stopped until its list changes, as any formula does.
    stop = false; xs = pushBack(xs, "after"); show();
    assert.deepEqual(read(), itemsIn(xs).map((y) => `row ${y as string}`));
    assert.equal(read().length, before + 3);
  }
});
