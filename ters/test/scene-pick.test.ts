// Where a picked instance lives (G21d, editor/scenePick.ts): its list found
// in the state by identity, named by the fields down to it; a list the
// frame made has no place; a draw's vertex function names its definition.

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadProgram } from "../src/lang/load.ts";
import { children } from "../src/model.ts";
import { CONS } from "../src/lang/std-ids.ts";
import { fromList } from "../src/lang/run-values.ts";
import { defHolding, fieldNamer, placeOf, rim, setAt } from "../../editor/scenePick.ts";

const byPlace = (_: unknown, i: number) => `f${i}`;

test("a list in the state is named by the fields down to it, the nearest holder first", () => {
  const drops = [1, 2, 3];
  const state = { fields: [0, { fields: ["x", drops] }] };
  assert.deepEqual(placeOf([{ name: "now", value: state }], drops, byPlace), { cell: "now", path: ["f1", "f1"], root: 0, fields: [1, 1] });
  // Compiled records hold fields as f0, f1, ….
  const compiled = { f0: 7, f1: drops };
  assert.deepEqual(placeOf([{ name: "a", value: state }, { name: "b", value: compiled }], drops, byPlace), { cell: "b", path: ["f1"], root: 1, fields: [1] });
  // Held as is by a cell.
  assert.deepEqual(placeOf([{ name: "c", value: drops }], drops, byPlace), { cell: "c", path: [], root: 0, fields: [] });
});

test("a list the frame made, or one inside another list, has no place", () => {
  const drops = [1, 2];
  assert.equal(placeOf([{ name: "now", value: { fields: [[1, 2]] } }], drops, byPlace), null);
  assert.equal(placeOf([{ name: "now", value: { fields: [[drops]] } }], drops, byPlace), null);
  assert.equal(placeOf([{ name: "now", value: { fields: [drops] } }], 5, byPlace), null);
  // A state that holds itself is walked once.
  const loop: { fields: unknown[] } = { fields: [] };
  loop.fields.push(loop);
  assert.equal(placeOf([{ name: "now", value: loop }], drops, byPlace), null);
});

test("fields are named from their case, a vertex function from its definition", () => {
  const p = loadProgram(join(import.meta.dirname, "../examples/flock-frame-page"));
  const variant = Object.entries(p.code.nodes).find(([, n]) => n?.kind === "variant" && n.fields.length > 0 && n.fields.every((f) => p.pres.names[f]));
  assert.ok(variant);
  const [tag, n] = variant as [string, { fields: string[] }];
  const name = fieldNamer(p.code, p.pres.names);
  assert.equal(name({ tag, fields: [] }, 0), p.pres.names[n.fields[0]]);
  assert.equal(name({ f0: 1 }, 2), "field 3");
  const def = p.own.defs[0];
  let inner = def;
  for (let i = 0; i < 3; i++) { const c = children(p.code.nodes[inner]!); if (c.length) inner = c[c.length - 1]; }
  assert.notEqual(inner, def);
  assert.equal(defHolding(p.code, inner), def);
  assert.equal(defHolding(p.code, "no such node"), null);
});

test("an outline is a mesh's rim: a quad without its diagonal", () => {
  const quad: [number, number][][] = [[[0, 0], [4, 0], [4, 4]], [[0, 0], [4, 4], [0, 4]]];
  const edges = rim(quad).map(([a, b]) => [a, b].map((p) => p.join(",")).sort().join(" ")).sort();
  assert.deepEqual(edges, ["0,0 0,4", "0,0 4,0", "0,4 4,4", "4,0 4,4"]);
  assert.equal(rim([[[1, 1], [1, 1], [2, 2]]]).length, 0, "a triangle with no area has no rim");
});

test("the inspector's rows: a record's fields named and under it, a one-number record read as its number, a list by its length", async () => {
  const { inspectRows } = await import("../../editor/inspector.ts");
  const names = (_: unknown, i: number) => ["at", "speed", "trail"][i] ?? `field ${i + 1}`;
  const item = { fields: [{ fields: [1.5, 2] }, { fields: [3] }, [1, 2, 3]] };
  assert.deepEqual(inspectRows(item, names).map((r) => [r.depth, r.name, r.kind, r.text, r.path.join(".")]), [
    [0, "at", "record", "", "0"],
    [1, "at", "number", "1.5", "0.0"],
    [1, "speed", "number", "2", "0.1"],
    [0, "speed", "number", "3", "1.0"],
    [0, "trail", "list", "3 items", "2"],
  ]);
  assert.deepEqual(inspectRows(0.25, names).map((r) => r.text), ["0.25"]);
});

test("a field of an item is written by copying down its path only (G22c)", async () => {
  type R = { tag?: string; fields: any[] };
  const other: R = { fields: [9] }, drop: R = { tag: "t", fields: [{ fields: [0.5] }, 2] }, list: R[] = [other, drop];
  const state = { fields: ["x", list] };
  const next = setAt(state, [{ field: 1 }, { item: 1 }, { field: 0 }, { field: 0 }], 0.75) as typeof state;
  assert.equal((next.fields[1] as typeof list)[1].fields[0].fields[0], 0.75);
  assert.equal((next.fields[1] as typeof list)[0], other, "the other items kept as they are");
  assert.equal((next.fields[1] as typeof list)[1].tag, "t");
  assert.equal(drop.fields[0].fields[0], 0.5, "the old state untouched");
  // Compiled records (f0, f1, …) and typed arrays.
  const c = setAt({ f0: new Float64Array([1, 2]), f1: "a" }, [{ field: 0 }, { item: 1 }], 5) as { f0: Float64Array; f1: string };
  assert.deepEqual([...c.f0], [1, 5]);
  assert.equal(c.f1, "a");
  // The evaluator's list cells, and compiled ones (f0 head, f1 tail; `tag` on the class).
  const { toList } = await import("../src/lang/run-values.ts");
  const evl = setAt(toList([1, 2, 3]), [{ item: 2 }], 7);
  assert.deepEqual(fromList(evl as never), [1, 2, 3].map((n, i) => (i === 2 ? 7 : n)));
  class Cell { f0: unknown; f1: unknown; constructor(a: unknown, b: unknown) { this.f0 = a; this.f1 = b; } get tag() { return CONS; } get fields() { return [this.f0, this.f1]; } }
  const nil = { tag: "nil" }, tail = new Cell(3, nil), cl = new Cell(1, new Cell(2, tail));
  const cm = setAt(cl, [{ item: 1 }], 9) as Cell;
  assert.ok(cm instanceof Cell);
  assert.deepEqual([cm.f0, (cm.f1 as Cell).f0, ((cm.f1 as Cell).f1 as Cell).f0], [1, 9, 3]);
  assert.equal((cm.f1 as Cell).f1, tail, "the cells after it shared");
  assert.equal(setAt(cl, [{ item: 3 }], 9), null, "past its end");
  // Where it can't: no such item, or a list kept some other way.
  assert.equal(setAt(state, [{ field: 1 }, { item: 5 }], 1), null);
  assert.equal(setAt({ fields: [{ buf: [], n: 0 }] }, [{ field: 0 }, { item: 0 }], 1), null);
});

test("the entity list: every list in the state, nearest first, with its length and the fields down to it (G22d)", async () => {
  const { listsIn, itemsOf, atFields } = await import("../../editor/scenePick.ts");
  const { toList } = await import("../src/lang/run-values.ts");
  const drops = toList([{ fields: [1] }, { fields: [2] }] as never[]), lamps = [{ fields: [3] }];
  const state = { fields: [lamps, { fields: [drops, new Float32Array(4)] }] };
  const ls = listsIn([{ name: "now", value: state }, { name: "zoom", value: 2 }], byPlace);
  assert.deepEqual(ls.map((l) => [l.cell, l.path.join("."), l.count]), [["now", "f0", 1], ["now", "f1.f0", 2], ["now", "f1.f1", 4]]);
  assert.equal(atFields(state, ls[1].fields), drops);
  assert.deepEqual(itemsOf(drops), [{ fields: [1] }, { fields: [2] }]);
  assert.equal(itemsOf({ fields: [1] }), null, "a record isn't a list");
  assert.equal(itemsOf({ onGpu: true }), null, "a list on the GPU has no items here");
  assert.equal(listsIn([{ name: "now", value: state }], byPlace, 2).length, 2, "at most so many");
});
