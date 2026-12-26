// An edited program's resolving goes on from the library's too (I330), and
// must agree with resolving it from scratch. Split out of resolve-once.test
// on 2026-11-29 (REVIEW-2026-11-29 §1: that file took 496 of 720 s).
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { root } from "../src/io.ts";
import { checkOnce, infer, inferEdited } from "../src/lang/infer.ts";
import { resolveArithmetic } from "../src/lang/arith.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { checkOptions, loadProgram } from "../src/lang/load.ts";
import { shownIn } from "../src/lang/types.ts";
import type { Node } from "../src/model.ts";
import { copyNodes, derivedFrom, nodeIds, withNodes } from "../src/model.ts";
import { defOf, seen } from "./resolve-seen.ts";

// An edited program, checked over the check of the one before (infer.ts
// inferEdited, as the editor checks each edit), is resolved on the
// library's resolving too (I330), and that is resolving it from scratch.
for (const example of ["numbers", "calc", "greenhouse-page"]) test(`${example}: an edited program's resolving on the library's is resolving from scratch`, () => {
  const p = loadProgram(join(root, "examples", example));
  const names = p.pres.names, mine = new Set(p.own.defs);
  let code = p.code, info = infer(code, names, undefined, checkOptions);
  const lit = nodeIds(code.nodes).map((id) => code.nodes[id]).find((n) => n.kind === "lit" && typeof n.value === "number" && mine.has(defOf(code, n.id)!)) as Node & { kind: "lit"; value: number };
  for (let i = 1; i <= 2; i++) {
    const next = { ...code, nodes: withNodes(code.nodes, { [lit.id]: { ...lit, value: lit.value + i } }) };
    derivedFrom(next, code, [lit.id], true);
    const edited = inferEdited(code, next, names, info, checkOptions);
    assert.ok(edited, "checked over the check before");
    [code, info] = [next, edited];
  }
  const show = (r: ReturnType<typeof resolveArithmetic>) => {
    const type = shownIn(r.info.subst);
    return seen(r.code, code, r.names, (id) => { const t = r.info.typeOf.get(id); return t ? type(t, names) : ""; });
  };
  const onLibrary = show(resolveArithmetic(code, info, names));
  checkOnce(null);
  try {
    const whole = { ...code, nodes: copyNodes(code.nodes) };
    assert.deepEqual(onLibrary, show(resolveArithmetic(whole, infer(whole, names, undefined, checkOptions), names)));
  } finally { checkOnce(LIBRARY.code, LIBRARY.names); }
});
