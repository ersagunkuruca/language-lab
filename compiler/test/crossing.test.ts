// What crosses to a page's or a module's workers (branches-rt.ts encode):
// a long cons list crosses as its items, so neither encoding it nor
// postMessage's copy runs out of stack (the pond page's patches, E278).

import { test } from "node:test";
import assert from "node:assert/strict";
import { crossed } from "../src/branches-rt.ts";
import { CONS, NIL } from "../../ters/src/lang/std-ids.ts";
import { ArrayView, arrayOf } from "../../ters/src/lang/array-view.ts";
import { Table } from "../../ters/src/lang/table.ts";

type Cell = { tag: string; fields: unknown[] };
const list = (n: number): Cell => { let l: Cell = { tag: NIL, fields: [] }; for (let i = n - 1; i >= 0; i--) l = { tag: CONS, fields: [{ tag: "patch", fields: [i / 2] }, l] }; return l; };
const items = (l: Cell): unknown[] => { const xs = []; for (; l.tag === CONS; l = l.fields[1] as Cell) xs.push(l.fields[0]); return xs; };

test("a cons list of 100,000 records crosses whole, in order", () => {
  const l = list(100_000), back = crossed(l) as Cell;
  assert.deepEqual(items(back), items(l));
  let end = back;
  while (end.tag === CONS) end = end.fields[1] as Cell;
  assert.equal(end.tag, NIL);
});

test("a short list inside a record crosses as it was", () => {
  const r = { tag: "pond", fields: [list(3), 7] };
  assert.deepEqual(crossed(r), r);
});

// An array or a list of numbers crosses as one Float64Array (C329: wav
// of's 192,000 words, captured by its bytes' map): every number exactly
// as it was, -0 and the largest Ints a number holds too.
test("numbers cross as one Float64Array, exactly", () => {
  const xs = Array.from({ length: 1000 }, (_, i) => (i % 7 === 0 ? -0 : i % 5 === 0 ? 2 ** 53 - i : i / 3));
  const view = arrayOf(xs) as ArrayView, back = crossed(view) as ArrayView;
  assert.ok(back instanceof ArrayView);
  assert.equal(back.n, xs.length);
  for (let i = 0; i < xs.length; i++) assert.ok(Object.is(back.buf.items[back.start + i], xs[i]), `item ${i}`);
  assert.deepEqual(crossed(xs), xs);
  // One that isn't a number: each item as before.
  const mixed = [...xs, { tag: "patch", fields: [1] }];
  assert.deepEqual(crossed(mixed), mixed);
});

// Every kind of Array comes back an Array (GR1). One's `fields` are its
// length and its items, so Arrays of numbers of one length passed for
// records of one case and came back as plain records: right, but each read
// of an item then copied all of it.
const asRead = (x: unknown): unknown => (x instanceof ArrayView ? { array: Array.from({ length: x.n }, (_, i) => asRead(x.buf.items[x.start + i])) }
  : Array.isArray(x) ? x.map(asRead)
  : x && typeof x === "object" && "fields" in x ? { tag: (x as Cell).tag, fields: (x as Cell).fields.map(asRead) } : x);
const row = (n: number, f: (i: number) => unknown) => arrayOf(Array.from({ length: n }, (_, i) => f(i)));
const rows = (k: number, len: (i: number) => number, f: (i: number, j: number) => unknown) => Array.from({ length: k }, (_, i) => row(len(i), (j) => f(i, j)));
const kinds: [string, unknown[]][] = [
  ["of one length, of numbers", rows(50, () => 9, (i, j) => i * 10 + j)],
  ["long ones", rows(8, () => 500, (i, j) => i / (j + 1))],
  ["of several lengths, some empty", rows(50, (i) => i % 5, (i, j) => i - j / 2)],
  ["all empty", rows(6, () => 0, () => 0)],
  ["of -0, infinity and no number", rows(6, () => 3, (_, j) => [-0, Infinity, NaN][j])],
  ["of Ints past 2^53, in one place", rows(6, () => 3, (i, j) => (i === 4 && j === 1 ? 2n ** 70n : i + j))],
  ["of Texts", rows(6, () => 3, (i, j) => `${i},${j}`)],
  ["of Bools", rows(6, () => 3, (i, j) => i > j)],
  ["of records", rows(6, () => 3, (i, j) => ({ tag: "point", fields: [i, j] }))],
  ["of Arrays", rows(6, () => 5, (i) => row(4, (j) => i + j))],
  ["of Arrays of several lengths", rows(6, () => 5, (i, j) => row(j, (k) => i + k))],
  ["of lists", rows(6, () => 3, (i) => list(i))],
  ["first one an Array, then a record", [row(3, (i) => i), row(3, (i) => i), row(3, (i) => i), { tag: "point", fields: [1, 2] }]],
  ["first a record, then Arrays", [{ tag: "point", fields: [1, 2] }, row(1, (i) => i), row(1, (i) => i), row(1, (i) => i)]],
  ["a part of a longer one", Array.from({ length: 6 }, (_, i) => { const a = row(40, (j) => i * 100 + j) as ArrayView; return new ArrayView(a.ver, a.start + 5, 20); })],
];
// Records of a case with no fields hold no numbers to count them by: a run
// of answers that were all `none` came back empty, and the list short (I3041).
test("records with no fields cross, as many as they were", () => {
  const none = { tag: "none", fields: [] }, some = { tag: "some", fields: [1] };
  for (const xs of [[none, none, none, none], Array<unknown>(50).fill(none), [none, none, none, some], [some, none, none, none, none]]) assert.deepEqual(crossed(xs), xs);
});
for (const [what, xs] of kinds)
  test(`Arrays come back Arrays: ${what}`, () => {
    for (const v of [xs, arrayOf(xs), { tag: "held", fields: [arrayOf(xs), 1] }, { tag: "held", fields: [xs[0], xs[1]] }]) assert.deepStrictEqual(asRead(crossed(v)), asRead(v));
    const t = new Table(new Map(xs.map((x, i) => [i, x])), true), back = crossed(t) as Table;
    xs.forEach((x, i) => assert.deepStrictEqual(asRead(back.m.get(i)), asRead(x)));
  });
test("long lists side by side cross, no stack a cell", () => {
  const xs = Array.from({ length: 5 }, () => list(60_000)), back = crossed(xs) as Cell[];
  assert.deepEqual(items(back[4]), items(xs[4]));
});
