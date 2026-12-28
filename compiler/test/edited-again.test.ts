// Lowering's first steps taken for the edited definition only
// (edited-again.ts, C415): when they are, when the whole program is run
// again instead, and that either way the program prints as a fresh
// compile's does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { isCall, nodesOfKind, onLayer, parentOf, refsTo, replace, subtree, type Code, type Id } from "../../ters/src/model.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { INT, NUMBER } from "../../ters/src/lang/types.ts";
import { forgetKept } from "../../ters/src/kept.ts";
import { bodyEdited, compile, literalEdits } from "../../ters/bench/edits.ts";
import { editedAgain } from "../src/edited-again.ts";

const p = loadProgram(join(import.meta.dirname, "../gaps/plotter")), main = p.named("main"), own = p.own.defs;
const fresh = (code: Code) => { forgetKept(); return compile(code, p.pres.names, p.options, main, own); };
const whole = () => Object.values(editedAgain.whole).reduce((a, b) => a + b, 0);

// Each answer compared with the whole run's inside the compile too.
function checking<T>(f: () => T): T {
  const was = process.env.TERS_CHECK_QUERIES;
  process.env.TERS_CHECK_QUERIES = "1";
  try { return f(); } finally { if (was === undefined) delete process.env.TERS_CHECK_QUERIES; else process.env.TERS_CHECK_QUERIES = was; }
}

test("an edit of a body takes lowering's first steps for that definition only, one edit after another", () => checking(() => {
  let code = p.code, last = fresh(code);
  const sites = literalEdits(p.code, own).filter((l) => parentOf(p.code, l));
  const stood = editedAgain.stood;
  for (const at of [0.2, 0.5, 0.8]) {
    const next = bodyEdited(code, sites[Math.floor(sites.length * at)], `z${at * 10}`);
    last = compile(next, p.pres.names, p.options, main, own, { code, info: last.info });
    code = next;
  }
  assert.ok(editedAgain.stood > stood, JSON.stringify(editedAgain));
  assert.equal(last.text, fresh(code).text);
}));

test("an edit after which a definition is no longer reached runs the whole program again", () => {
  const first = fresh(p.code), mine = new Set<Id>(own);
  // A call, giving a number, that is the only use of one of its definitions.
  const inOwn = new Set(own.flatMap((d) => subtree(p.code, d)));
  const only = nodesOfKind(p.code, "call").find((n) => {
    if (!inOwn.has(n.id) || !isCall(n)) return false;
    const f = p.code.nodes[n.fn], t = first.info.typeOf.get(n.id), r = t && first.info.subst.zonk(t);
    return f?.kind === "ref" && mine.has(f.target) && refsTo(p.code.nodes, f.target).filter((id) => p.code.nodes[id]?.kind === "ref").length === 1 && r?.t === "con" && (r.id === INT || r.id === NUMBER);
  });
  assert.ok(only, "a call to edit");
  const next = replace(p.code, only.id, () => ({ id: only.id, kind: "lit", value: 1 }) as never);
  onLayer(next, LIBRARY.code);
  const was = whole();
  const got = compile(next, p.pres.names, p.options, main, own, { code: p.code, info: first.info });
  assert.ok(whole() > was, JSON.stringify(editedAgain));
  assert.equal(got.text, fresh(next).text);
});
