// An edit's program, taken into the document, is read on the library's layer
// (typed.ts settle, I4058): the same program, and the same things fit it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { derived, isCall, layerOf, nodeValues, replace, type Call } from "../src/model.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { loadProgram } from "../src/lang/load.ts";
import * as T from "../../editor/typed.ts";
import { parentsOf } from "../../editor/selection.ts";

test("an edit's program is put on the library's layer, and the same fits its holes", () => {
  const p = loadProgram(join(import.meta.dirname, "../examples/queens"));
  const call = nodeValues(p.own.nodes).find((n): n is Call => isCall(n) && n.args.length === 2)!;
  const [a, b] = call.args;
  const open = replace(replace(p.code, a, () => ({ kind: "hole" })), b, () => ({ kind: "hole" }));
  const info = T.infer(open);
  const f = T.fillings(open, info, a).find((x) => x.kind === "call")!;
  const e = T.fill(open, {}, info, a, f, "it");
  assert.ok(e.ok);
  assert.ok(derived.has(e.code), "an edit is read as the program before it, changed");
  const rows = () => T.fillings(e.code, T.infer(e.code), b), before = rows();
  const ups = [a, b, call.id].map((id) => parentsOf(e.code).get(id));
  const same = { nodes: e.code.nodes, defs: e.code.defs };
  T.settle(e.code);
  assert.equal(layerOf(e.code), LIBRARY.code);
  assert.ok(!derived.has(e.code));
  assert.deepEqual(rows(), before);
  assert.ok(before.length > 0);
  assert.deepEqual([a, b, call.id].map((id) => parentsOf(e.code).get(id)), ups);
  // And a program of the same nodes checked afresh has the same types.
  const fresh = T.infer(same), now = T.infer(e.code);
  assert.deepEqual(now.errors.map((x) => x.message), fresh.errors.map((x) => x.message));
});
