// Lowering's first steps taken for the edited definition only
// (edited-again.ts, C415): when they are, when the whole program is run
// again instead, and that either way the program prints as a fresh
// compile's does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { S } from "../../ters/src/lang/std.ts";
import { B } from "../../ters/src/prelude.ts";
import { base, baseNames, loadProgram } from "../../ters/src/lang/load.ts";
import { copyNodes, holdsAll, isCall, nodesCutFrom, nodesOfKind, onLayer, parentOf, refsTo, replace, subtree, type Code, type Id } from "../../ters/src/model.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { INT, NUMBER } from "../../ters/src/lang/types.ts";
import { forgetLibraryChecks, typedBodies } from "../../ters/src/lang/infer.ts";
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

// A set of facts listed, as an edit's was where the edited definition
// divides, typed every body in the library: 8 s, once in a session.
test("an edit of a definition that divides types no more of the library's bodies", () => {
  const q = loadProgram(join(import.meta.dirname, "../gaps/flock")), root = q.named("main"), mine = q.own.defs;
  forgetKept();
  forgetLibraryChecks();
  let code = q.code, last = compile(code, q.pres.names, q.options, root, mine);
  const layer = last.info.layer!, before = typedBodies(layer).size, all = LIBRARY.code.defs.length;
  assert.ok(before > 0 && before < all / 3, `${before} of ${all} typed to compile it`);
  const divides = new Set(mine.filter((d) => subtree(q.code, d).some((id) => last.info.answered?.has(id))));
  const sites = literalEdits(q.code, mine).filter((l) => parentOf(q.code, l)), stood = editedAgain.stood;
  const at = [...divides].flatMap((d) => { const under = new Set(subtree(q.code, d)); return sites.filter((l) => under.has(l)).slice(0, 1); }).slice(0, 3);
  assert.ok(at.length, "a number to edit beside a division");
  for (const [i, l] of at.entries()) {
    const next = bodyEdited(code, l, `d${i}`);
    last = compile(next, q.pres.names, q.options, root, mine, { code, info: last.info });
    code = next;
  }
  assert.ok(editedAgain.stood > stood, JSON.stringify(editedAgain));
  assert.ok(typedBodies(layer).size < before + 20, `${typedBodies(layer).size} of ${all} typed after the edits, ${before} before`);
});

// Asked for each of the library's nodes, the edited definition's program was
// made again with all 53,000 in it, and stayed so for every later edit
// (typeset, notebook).
test("whether a cut-out program holds the library is known without asking for the library", () => {
  const missed = new Set<Id>(), d = own.find((x) => p.code.nodes[x]?.kind === "def")!;
  const cut = nodesCutFrom(p.code.nodes, subtree(p.code, d), (id) => void missed.add(id));
  assert.equal(holdsAll(p.code.nodes, LIBRARY.code.nodes), true);
  for (const nodes of [cut, copyNodes(cut)]) assert.equal(holdsAll(nodes, LIBRARY.code.nodes), false);
  assert.equal(missed.size, 0);
});

// speed's type is the same at 0, but x / speed has no answer then: the
// last compile's `share`, which divides without asking, isn't it (I3003).
// (speed is never a product or an exp alone: those may round to 0, which
// keeps the first whatever the number is, I2038.)
test("a divisor's definition edited to 0 and back is a division that may have no answer and back", () => {
  const k = new Lang(), speed = k.def("speed"), share = k.def("share"), root = k.def("main");
  let number = "";
  k.define(speed, k.fn(["w"], (w) => k.if(k.call(S.less, k.call(B.sin, w), k.lit(0.5)), (number = k.lit(5.5)), k.call(B.add, k.call(B.exp, k.call(B.sin, w)), k.lit(1)))));
  k.define(share, k.fn(["x"], (x) => k.call(S.first, k.thunk(() => k.call(B.div, x, k.call(speed, x))), k.thunk(() => k.lit(-1.5)))));
  k.define(root, k.fn(["y"], (y) => k.list(k.call(share, y), k.call(share, k.lit(2.5)))));
  const code = base(k.code), names = { ...baseNames(), ...k.names }, mine = [speed, share, root];
  onLayer(code, LIBRARY.code);
  const made = (c: Code) => { forgetKept(); return compile(c, names, {}, root, mine); };
  const at = (value: number) => { const c = replace(code, number, () => ({ ...code.nodes[number], value }) as never); onLayer(c, LIBRARY.code); return c; };
  let was = code, last = made(code);
  const falls = [/-1\.5/.test(last.text)], texts: string[] = [], values = [0, 7.5, 0];
  for (const v of values) {
    const next = at(v);
    last = compile(next, names, {}, root, mine, { code: was, info: last.info });
    was = next;
    texts.push(last.text);
    falls.push(/-1\.5/.test(last.text));
  }
  assert.deepEqual(falls, [false, true, false, true], "the fallback is there only at 0");
  for (const [i, v] of values.entries()) assert.equal(texts[i], made(at(v)).text, `speed at ${v}`);
});

// A first taken holds a copy of what its search reaches: an edit there runs
// the whole program again, one anywhere else doesn't (typeset, flock and
// depot were prepared whole after every edit).
test("a first taken as its first way runs the whole program again only for an edit its search reads", () => checking(() => {
  const k = new Lang(), speed = k.def("speed"), share = k.def("share"), far = k.def("far"), root = k.def("main");
  let read = "", unread = "";
  const wave = (w: Id, n: () => Id) => k.if(k.call(S.less, k.call(B.sin, w), k.lit(0.5)), n(), k.call(B.add, k.call(B.exp, k.call(B.sin, w)), k.lit(1)));
  k.define(speed, k.fn(["w"], (w) => wave(w, () => (read = k.lit(5.5)))));
  k.define(far, k.fn(["w"], (w) => wave(w, () => (unread = k.lit(3.5)))));
  k.define(share, k.fn(["x"], (x) => k.call(S.first, k.thunk(() => k.call(B.div, x, k.call(speed, x))), k.thunk(() => k.lit(-1.5)))));
  k.define(root, k.fn(["y"], (y) => k.list(k.call(share, y), k.call(far, y))));
  let code = base(k.code);
  const names = { ...baseNames(), ...k.names }, mine = [speed, share, far, root], reason = "a first taken read it";
  onLayer(code, LIBRARY.code);
  forgetKept();
  let last = compile(code, names, {}, root, mine);
  for (const [i, [lit, whole]] of ([[unread, false], [read, true], [unread, false]] as const).entries()) {
    const was = editedAgain.whole[reason] ?? 0, next = bodyEdited(code, lit, `f${i}`);
    last = compile(next, names, {}, root, mine, { code, info: last.info });
    code = next;
    assert.equal((editedAgain.whole[reason] ?? 0) > was, whole, JSON.stringify(editedAgain));
  }
  forgetKept();
  assert.equal(last.text, compile(code, names, {}, root, mine).text);
}));
