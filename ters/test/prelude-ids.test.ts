// The prelude definitions found by name (prelude-ids.ts) are the
// prelude's own, by that name (C137d2), or the numbers or trees module's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { staleIds } from "../library/known-ids.ts";
import { FLOAT32_V, NUMBERS, PRELUDE, RATIONAL_TYPE, TREES } from "../src/lang/library.ts";
import { FLOAT32_VARIANT, PRELUDE_DEFS, RATIONAL_TYPE_ID } from "../src/lang/prelude-ids.ts";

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
