// The prelude definitions found by name (prelude-ids.ts) are the
// prelude's own, by that name (C137d2), or the numbers or trees module's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { infer } from "../src/lang/infer.ts";
import { makeRunner, type Value } from "../src/lang/run.ts";
import { staleIds } from "../library/known-ids.ts";
import { FLOAT32_V, NUMBERS, PRELUDE, RATIONAL_TYPE, TREES } from "../src/lang/library.ts";
import { FLOAT32_VARIANT, PRELUDE_DEFS, RATIONAL_TYPE_ID, TREE_SIZES } from "../src/lang/prelude-ids.ts";

// Fractions' pieces are the numbers module's (L207f4), array map the trees
// module's (C42).
const modules = [PRELUDE, NUMBERS, TREES];

test("each prelude definition in the table is the prelude's of that name", () => {
  assert.deepEqual(staleIds(PRELUDE_DEFS, modules), []);
});

test("a definition changed, gone or left beside a newer one is said, each on its own line (I2035)", () => {
  const { sort, reverse, take } = PRELUDE_DEFS as Record<string, string>;
  const node = PRELUDE.code.nodes[sort!]!;
  // A newer sort beside the old one, as one still called leaves it.
  const newer = { code: { ...PRELUDE.code, nodes: { "@newer": node } }, names: { "@newer": "sort" } };
  assert.deepEqual(staleIds({ sort: sort!, reverse: "@old", gone: "@was", take: take! }, [...modules, newer]), [
    `"sort" is ${sort} there, ${sort} and @newer in the library`,
    `"reverse" is @old there, ${reverse} in the library`,
    '"gone" is @was there, nothing in the library',
  ]);
});

test("Float32's constructor in the table is the numbers module's", () => {
  assert.equal(FLOAT32_VARIANT, FLOAT32_V);
  assert.equal(RATIONAL_TYPE_ID, RATIONAL_TYPE);
});

test("each tree's size in the table is that field of its node (I2036)", () => {
  assert.equal(TREE_SIZES.size, 2);
  for (const [variant, i] of TREE_SIZES) {
    const n = TREES.code.nodes[variant];
    assert.equal(n?.kind, "variant", variant);
    assert.equal(TREES.names[(n as { fields: string[] }).fields[i]!], "size", variant);
  }
});

// Two trees joined share their nodes, so a size stops being a count of what
// is in memory. A Map's tree is never joined to another.
test("a list's tree isn't in the table: doubled 60 times, its size is past any small Int (I2036)", () => {
  const names = { ...baseNames({}), ...TREES.names }, code = base(TREES.code);
  const info = infer(code, names, undefined, { ...checkOptions, insiders: [...(checkOptions.insiders ?? []), ...TREES.code.defs] });
  const r = makeRunner(code, info, { print: () => {}, names, libraryHosts: false });
  const def = (n: string) => r.value(TREES.code.defs.find((d) => names[d] === n)!);
  const call = (f: Value, ...a: Value[]): Value => { for (const v of r.call(f, ...a) as Iterable<Value>) return v; throw new Error("no answer"); };
  let t = call(def("list tree cons"), 1, def("list tree nil"));
  for (let i = 0; i < 60; i++) t = call(def("list tree append"), t, t);
  assert.equal(BigInt(call(def("list tree size"), t) as number | bigint), 2n ** 60n);
  const node = TREES.code.defs.find((d) => names[d] === "List tree")!;
  assert.ok(node && ![...TREE_SIZES.keys()].some((v) => v.startsWith(`${node}:`)));
});
