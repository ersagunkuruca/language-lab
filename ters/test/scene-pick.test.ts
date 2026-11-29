// Where a picked instance lives (G21d, editor/scenePick.ts): its list found
// in the state by identity, named by the fields down to it; a list the
// frame made has no place; a draw's vertex function names its definition.

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadProgram } from "../src/lang/load.ts";
import { children } from "../src/model.ts";
import { defHolding, fieldNamer, placeOf, rim } from "../../editor/scenePick.ts";

const byPlace = (_: unknown, i: number) => `f${i}`;

test("a list in the state is named by the fields down to it, the nearest holder first", () => {
  const drops = [1, 2, 3];
  const state = { fields: [0, { fields: ["x", drops] }] };
  assert.deepEqual(placeOf([{ name: "now", value: state }], drops, byPlace), { cell: "now", path: ["f1", "f1"] });
  // Compiled records hold fields as f0, f1, ….
  const compiled = { f0: 7, f1: drops };
  assert.deepEqual(placeOf([{ name: "a", value: state }, { name: "b", value: compiled }], drops, byPlace), { cell: "b", path: ["f1"] });
  // Held as is by a cell.
  assert.deepEqual(placeOf([{ name: "c", value: drops }], drops, byPlace), { cell: "c", path: [] });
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
