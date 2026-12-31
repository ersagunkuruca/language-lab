// Which Lists and Maps can never meet (I1609, flow-groups.ts), by small
// programs with two Maps of one type: one looked up in a loop, which wants a
// hash table, and one whose smallest key is taken in a loop, which wants a
// tree. They are two groups until something lets one be where the other is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { grouped } from "../gaps/flow-groups.ts";

const shared: [string, string[], string][] = [
  ["filled", ["m", "n"], "if n = 0 then m else filled(put(m, n, n * 7), n - 1)"],
  ["looked", ["m", "n"], "if n = 0 then 0 else first(value at(m, n), else 0) + looked(m, n - 1)"],
  ["drained", ["m", "n"], "if n = 0 then 0 else (k = first(smallest key(m), else 0); k + drained(remove key(m, k), n - 1))"],
];

// The ways the groups of `of` would be stored, each as often as it is wanted.
function ways(of: string, main: string, more: [string, string[], string][] = [], types: [string, string][] = []): string[] {
  const top = mkdtempSync(join(tmpdir(), "flow-groups-")), dir = join(top, "prog");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, `${JSON.stringify(args)}: ${r.text}`); };
  try {
    ask("open", { path: dir });
    for (const [name, first] of types) ask("define", { name, kind: "type", first });
    const defs: [string, string[], string][] = [...shared, ...more, ["main", ["arguments"], main]];
    for (const [name, params] of defs) ask("define", { name, kind: "function", params });
    for (const [name, , text] of defs) ask("replace", { at: name, find: "□", text });
    return grouped(dir).filter((g) => g.of === of).flatMap((g) => [...g.ways].flatMap(([way, gs]) => gs.map((x) => { assert.ok(!x.mixed); return way; }))).sort();
  } finally { rmSync(top, { recursive: true, force: true }); }
}
const HASH = "hash table", TREE = "weight-balanced tree";

test("two Maps that never meet are two groups, though the same helper fills both", () => {
  assert.deepEqual(ways("Map", "n = length(join all(arguments, \"\")); print(show(looked(filled(empty map, n), n) + drained(filled(empty map, n + 1), n)))"), [HASH, TREE]);
});

test("one Map given to both is one group, with the jobs of both", () => {
  assert.deepEqual(ways("Map", "n = length(join all(arguments, \"\")); m = filled(empty map, n); print(show(looked(m, n) + drained(m, n)))"), [TREE]);
});

test("Maps that either branch of an if may give are one group", () => {
  assert.deepEqual(ways("Map", "n = length(join all(arguments, \"\")); a = filled(empty map, n); b = filled(empty map, n + 1); print(show(looked(a, n) + drained(if n = 3 then a else b, n)))"), [TREE]);
});

test("Maps kept in the same field are one group, wherever each is kept", () => {
  const more: [string, string[], string][] = [["one", ["b", "n"], "match b\n  box(m) → looked(m, n)"], ["two", ["b", "n"], "match b\n  box(m) → drained(m, n)"]];
  assert.deepEqual(ways("Map", "n = length(join all(arguments, \"\")); print(show(one(box(filled(empty map, n)), n) + two(box(filled(empty map, n + 1)), n)))", more, [["Box", "box(m : Map Int Int)"]]), [TREE]);
});

test("a Map updated in a loop and listed once after it is a hash table (I3017)", () => {
  const more: [string, string[], string][] = [["tallied", ["m", "n"], "if n = 0 then m else tallied(update at(m, first(remainder(n, 7), else 0), 0, (was) => was + 1), n - 1)"]];
  assert.deepEqual(ways("Map", "n = length(join all(arguments, \"\")); print(show(entries of(tallied(empty map, n))))", more), [HASH]);
});
