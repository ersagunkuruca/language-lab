// as float64 on a number written in the program (L299c, after L296's as
// int): a cast is a function. A decimal fits every as float64 there is
// (a fraction's, a Fixed's, a Float32's), and the text read Float32's, so
// as float64(0.1) was 0.100000001. The one for a plain number is read
// first; an Int, a fraction and a Float32 still get their own.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../mcp/server.ts";

test("as float64 of a written number is that Float64; an Int, a fraction and a Float32 keep their own", () => {
  const dir = mkdtempSync(join(tmpdir(), "as-float64-"));
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const did = (name: string, input: Record<string, unknown>) => { const r = call(name, input); assert.ok(!r.error, `${name}: ${r.text}`); return r.text; };
  did("open", { path: dir });
  // Float64's own sum: not 0.3, and not Float32's 0.300000004.
  assert.equal(did("eval", { text: "as float64(0.1) + as float64(0.2) = as float64(0.3)" }), "= false : Bool");
  assert.equal(did("eval", { text: "show decimals(as float64(0.1) + as float64(0.2), 17)" }), '= "0.30000000000000004" : Text');
  assert.equal(did("eval", { text: "as float64(3)" }), "= 3 : Float64");
  assert.equal(did("eval", { text: "map([0.5, 1.5], as float64)" }), "= [0.5, 1.5] : List Float64");
  // Each other number's own.
  assert.equal(did("eval", { text: "as float64(as int(3)) / 2" }), "= 1.5 : Float64");
  assert.equal(did("eval", { text: "as float64(first(fraction(1, 4), else as fraction(0)))" }), "= 0.25 : Float64");
  assert.equal(did("eval", { text: "as float64(as float32(0.1)) = as float64(0.1)" }), "= false : Bool");
});
