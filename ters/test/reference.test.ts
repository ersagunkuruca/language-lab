// LIBRARY.md is printed from the notes (library/reference.ts): it must be
// current, and everything offered must have a note and a place in it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { offered, reference, SECTIONS } from "../library/reference.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { Lang } from "../src/lang/dsl.ts";
import { fillings, infer } from "../src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { S } from "../src/lang/std.ts";

test("everything offered has a plain note and one place in LIBRARY.md", () => {
  const placed = SECTIONS.flatMap((s) => s.ids);
  const name = (d: string) => LIBRARY.names[d] ?? d;
  assert.deepEqual(offered().filter((d) => !placed.includes(d)).map(name), [], "offered but in no section of library/reference.ts");
  assert.deepEqual(placed.filter((d, i) => placed.indexOf(d) !== i).map(name), [], "in two sections");
  assert.deepEqual(placed.filter((d) => !LIBRARY.comments[d]).map(name), [], "without a note (src/lang/notes.ts or the module's comments)");
});

test("LIBRARY.md is up to date (node library/reference.ts)", () => {
  assert.equal(readFileSync(new URL("../../docs/language/LIBRARY.md", import.meta.url), "utf8"), reference());
});

test("a builtin only the library uses isn't offered to a program (I2102)", () => {
  const k = new Lang(LIBRARY.code), f = k.def("f"), body = k.hole();
  k.define(f, k.fn(["x"], () => k.call(S.concat, body, k.call(S.show, k.lit(1)))));
  const code = base(k.code), info = infer(code, baseNames(k.names), undefined, checkOptions);
  const offers = fillings(code, info, body).flatMap((o) => ("target" in o ? [o.target] : []));
  assert.ok(offers.includes(S.show));
  assert.ok(!offers.includes(S.showExact));
  assert.ok(!offered().includes(S.showExact));
});
