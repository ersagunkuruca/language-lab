// Loose parts (editor/drafts.ts): set loose, they're definitions of their
// own, well typed, taking the variables they used as inputs; on disk the
// program is the same as without them and they're kept apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Code, Id, NodeOf, Call } from "../src/model.ts";
import type { Names } from "../src/presentation.ts";
import { infer } from "../src/lang/infer.ts";
import { base, baseNames } from "../src/lang/load.ts";
import { CONS, NIL, S } from "../src/lang/std.ts";
import { join, looseOf, setLoose, split } from "../../editor/drafts.ts";
import { children, copyNodes, nodeIds, withNodes } from "../src/model.ts";

// greet = (name) => "Hi " ++ (name ++ "!")
function greet(): { code: Code; names: Names } {
  const nodes: Code["nodes"] = {};
  nodes.name = { id: "name", kind: "binder" };
  nodes.f1 = { id: "f1", kind: "ref", target: S.concat };
  nodes.f2 = { id: "f2", kind: "ref", target: S.concat };
  nodes.hi = { id: "hi", kind: "lit", value: "Hi " };
  nodes.bang = { id: "bang", kind: "lit", value: "!" };
  nodes.use = { id: "use", kind: "ref", target: "name" };
  nodes.inner = { id: "inner", kind: "call", fn: "f2", args: ["use", "bang"] };
  nodes.outer = { id: "outer", kind: "call", fn: "f1", args: ["hi", "inner"] };
  nodes.lam = { id: "lam", kind: "lambda", params: ["name"], body: "outer" };
  nodes.greet = { id: "greet", kind: "def", body: "lam" };
  return { code: base({ nodes, defs: ["greet"] }), names: { greet: "greet", name: "name" } };
}

test("a part set loose is a definition of its own, taking the variables it used as inputs", () => {
  const { code, names } = greet();
  // Take name ++ "!" out of greet, leaving a hole where it was.
  const r = setLoose(code, {}, {}, "greet", "inner", ["name"]);
  const holed: Code = { ...r.code, nodes: withNodes(r.code.nodes, { outer: { ...(r.code.nodes.outer as Call), args: ["hi", "gap"] }, gap: { id: "gap", kind: "hole" } }) };
  assert.deepEqual(looseOf(holed, r.of, "greet"), [r.def]);
  const lam = holed.nodes[(holed.nodes[r.def] as NodeOf<"def">).body!] as NodeOf<"lambda">;
  assert.equal(lam.kind, "lambda", "it takes name as an input");
  assert.equal(r.home[lam.params[0]], "name", "an input that stands for greet's name");
  assert.equal((holed.nodes.use as NodeOf<"ref">).target, lam.params[0]);
  const info = infer(holed, baseNames(names));
  assert.deepEqual(info.errors.map((e) => e.message), [], "both are well typed");

  // On disk: greet as it is, and the loose part apart.
  const { code: disk, drafts } = split(holed, r.of, r.home);
  assert.ok(!disk.defs.includes(r.def) && !disk.nodes.inner && !disk.nodes[r.def]);
  assert.ok(disk.nodes.greet && disk.nodes.gap);
  assert.deepEqual(drafts.of, { [r.def]: "greet" });
  assert.equal(drafts.home[lam.params[0]], "name");
  const back = join(disk, drafts);
  assert.deepEqual(new Set(nodeIds(back.nodes)), new Set(nodeIds(holed.nodes)));
  assert.deepEqual(back.defs, holed.defs);
  // A loose part whose definition is gone goes too.
  const gone = join({ nodes: copyNodes(disk.nodes), defs: disk.defs.filter((d: Id) => d !== "greet") }, { ...drafts });
  assert.ok(!gone.defs.includes(r.def));
});

test("Delete takes out one node: what fed it lies loose, and wires back in", async () => {
  const T = await import("../../editor/typed.ts");
  const { code, names } = greet();
  const info = infer(code, baseNames(names));
  // Delete the outer ++: "Hi " and name ++ "!" are left lying.
  const d = T.deleteOne(code, names, info, "greet", {}, {}, "outer");
  if (!d.ok) assert.fail(d.reason);
  assert.equal(d.code.nodes.outer.kind, "hole");
  const parts = looseOf(d.code, d.of!, "greet");
  assert.equal(parts.length, 2, "both inputs are kept");
  assert.equal(infer(d.code, baseNames(d.names)).errors.length, 0);
  const second = parts[1];
  const lam = d.code.nodes[(d.code.nodes[second] as NodeOf<"def">).body!] as NodeOf<"lambda">;
  assert.equal(d.names[lam.params[0]], "name", "its input is called what it stands for");

  // Wired back into the hole, where name is in reach: name again, and loose no more.
  const w = T.wireLoose(d.code, d.names, infer(d.code, baseNames(d.names)), "greet", d.of!, d.home!, second, "outer");
  if (!w.ok) assert.fail(w.reason);
  assert.equal(looseOf(w.code, w.of!, "greet").length, 1);
  assert.equal(w.code.nodes.outer.kind, "call");
  assert.equal((w.code.nodes.use as NodeOf<"ref">).target, "name");
  assert.equal(infer(w.code, baseNames(w.names)).errors.length, 0);

  // Deleting a loose part throws it away.
  const gone = T.deleteOne(w.code, w.names, infer(w.code, baseNames(w.names)), "greet", w.of!, w.home!, parts[0]);
  if (!gone.ok) assert.fail(gone.reason);
  assert.deepEqual(looseOf(gone.code, gone.of!, "greet"), []);
  assert.ok(!gone.code.nodes.hi);
});

test("Delete on a loose part's top node takes that node alone: what fed it lies loose (I9023)", async () => {
  // Ersagun 12-22: deleting one loose node threw the whole loose tree away.
  const T = await import("../../editor/typed.ts");
  const { code, names } = greet();
  const u = T.unwire(code, names, infer(code, baseNames(names)), "greet", {}, {}, "outer");
  if (!u.ok) assert.fail(u.reason);
  const [part] = looseOf(u.code, u.of!, "greet");
  const lam = u.code.nodes[(u.code.nodes[part] as NodeOf<"def">).body!] as NodeOf<"lambda">;
  const top = lam.body;
  assert.equal((u.code.nodes[top] as Call).args.length, 2, "the loose ++ on top");
  const d = T.deleteOne(u.code, u.names, infer(u.code, baseNames(u.names)), "greet", u.of!, u.home!, top);
  if (!d.ok) assert.fail(d.reason);
  assert.ok(!d.code.nodes[top] && !d.code.nodes[part], "the ++ is gone");
  const parts = looseOf(d.code, d.of!, "greet");
  assert.equal(parts.length, 2, "\"Hi \" and name ++ \"!\" are each left");
  assert.ok(d.code.nodes.hi && d.code.nodes.inner && d.code.nodes.bang);
  assert.equal(infer(d.code, baseNames(d.names)).errors.length, 0);
  const inner = d.code.nodes[(d.code.nodes[parts[1]] as NodeOf<"def">).body!] as NodeOf<"lambda">;
  assert.equal(d.home![inner.params[0]], "name", "its input still stands for greet's name");

  // A loose part of one node goes, as before.
  const leaf = (d.code.nodes[parts[0]] as NodeOf<"def">).body!;
  const one = T.deleteOne(d.code, d.names, infer(d.code, baseNames(d.names)), "greet", d.of!, d.home!, leaf);
  if (!one.ok) assert.fail(one.reason);
  assert.deepEqual(looseOf(one.code, one.of!, "greet"), [parts[1]]);
});

test("Delete on a match takes its cases with it, so throwing one's body away leaves nothing that names it (I4041)", async () => {
  // Chapters, 2027-01-01: the case stayed, its body thrown away, and the
  // example's edits were all gone at the next reload.
  const T = await import("../../editor/typed.ts");
  const nodes: Code["nodes"] = {
    xs: { id: "xs", kind: "binder" }, use: { id: "use", kind: "ref", target: "xs" },
    head: { id: "head", kind: "binder" }, tail: { id: "tail", kind: "binder" },
    none: { id: "none", kind: "lit", value: "none" }, some: { id: "some", kind: "lit", value: "some" },
    nil: { id: "nil", kind: "arm", variant: NIL, binds: [], results: [], body: "none" } as never,
    cons: { id: "cons", kind: "arm", variant: CONS, binds: ["head", "tail"], results: [], body: "some" } as never,
    m: { id: "m", kind: "match", scrutinee: "use", arms: ["nil", "cons"] } as never,
    lam: { id: "lam", kind: "lambda", params: ["xs"], body: "m" }, says: { id: "says", kind: "def", body: "lam" },
  };
  const code = base({ nodes, defs: ["says"] }), names = { says: "says", xs: "xs", head: "head", tail: "tail" };
  const d = T.deleteOne(code, names, infer(code, baseNames(names)), "says", {}, {}, "m");
  if (!d.ok) assert.fail(d.reason);
  assert.equal(d.code.nodes.m.kind, "hole");
  assert.ok(!d.code.nodes.nil && !d.code.nodes.cons, "the cases go with the match");
  const part = looseOf(d.code, d.of!, "says").find((p) => (d.code.nodes[p] as NodeOf<"def">).body === "none")!;
  assert.ok(part, "a case's body lies loose");
  const gone = T.deleteOne(d.code, d.names, infer(d.code, baseNames(d.names)), "says", d.of!, d.home!, part);
  if (!gone.ok) assert.fail(gone.reason);
  for (const id of nodeIds(nodes)) {
    const n = gone.code.nodes[id];
    if (n) for (const c of children(n)) assert.ok(gone.code.nodes[c], `${id} names ${c}, which is gone`);
  }
});

test("pulling a value off its input leaves the input a hole and the value loose", async () => {
  const T = await import("../../editor/typed.ts");
  const { code, names } = greet();
  const u = T.unwire(code, names, infer(code, baseNames(names)), "greet", {}, {}, "inner");
  if (!u.ok) assert.fail(u.reason);
  assert.equal(u.code.nodes.inner.kind, "hole");
  const [part] = looseOf(u.code, u.of!, "greet");
  assert.ok(part);
  assert.equal(infer(u.code, baseNames(u.names)).errors.length, 0);
});

test("a drop on a filled input swaps the value in, and the one that was there lies loose", async () => {
  const T = await import("../../editor/typed.ts");
  const { code, names } = greet();
  const info = infer(code, baseNames(names));
  // name, dropped on the input that has name ++ "!".
  const r = T.over(code, names, info, "greet", {}, {}, "inner", "name", (c, n, i) => T.useVar(c, n, i, "greet", "name", "inner"));
  if (!r.ok) assert.fail(r.reason);
  assert.equal((r.code.nodes.inner as NodeOf<"ref">).target, "name");
  const [part] = looseOf(r.code, r.of!, "greet");
  assert.ok(part, "the old value is kept");
  assert.equal(infer(r.code, baseNames(r.names)).errors.length, 0);
  // Dropping what is there already changes nothing.
  const again = T.over(r.code, r.names, infer(r.code, baseNames(r.names)), "greet", r.of!, r.home!, "use", "name", () => ({ ok: false, reason: "x" }));
  assert.equal(again.ok, false);
});

test("a loose part may be a function: a lambda at its top that isn't its inputs is the part (BACKLOG E130)", async () => {
  const { looseParts } = await import("../src/lang/render.ts");
  const { wireIn } = await import("../../editor/drafts.ts");
  const { code, names } = greet();
  // greet's whole function set loose: it uses nothing of greet's, so it has no inputs.
  const r = setLoose(code, {}, {}, "greet", "lam", []);
  const parts = looseParts(r.code, r.def, r.home)!;
  assert.deepEqual(parts, { params: [], expr: "lam" });
  // One that took inputs reads them apart from what it is.
  const withInputs = setLoose(code, {}, {}, "greet", "inner", ["name"]);
  assert.equal(looseParts(withInputs.code, withInputs.def, withInputs.home)!.params.length, 1);
  // Wired into a hole, it goes in whole: the lambda, its parameter and all.
  const holed: Code = { ...r.code, nodes: withNodes(r.code.nodes, { gap: { id: "gap", kind: "hole" }, greet: { id: "greet", kind: "def", body: "gap" } }) };
  const w = wireIn(holed, r.of, r.home, r.def, "gap", [])!;
  const n = w.code.nodes.gap as NodeOf<"lambda">;
  assert.equal(n.kind, "lambda");
  assert.deepEqual(n.params, ["name"]);
  assert.deepEqual(infer(w.code, baseNames(names)).errors.map((e) => e.message), []);
});

test("what Delete and Clear would do is told apart before either is done (I9048)", async () => {
  const T = await import("../../editor/typed.ts");
  const { outcome } = await import("../../editor/preview.ts");
  const { code, names } = greet();
  const info = infer(code, baseNames(names)), was = { code, def: "greet" };
  // The outer ++ alone goes; "Hi " and name ++ "!" would lie loose.
  const one = outcome(was, "outer", T.deleteOne(code, names, info, "greet", {}, {}, "outer"));
  assert.ok(one.gone.includes("outer"));
  for (const x of ["hi", "inner", "bang"]) assert.ok(one.kept.includes(x) && !one.gone.includes(x), `${x} is kept`);
  // Clear takes all of it.
  const all = outcome(was, "outer", T.toHole(code, names, info, "outer"));
  for (const x of ["outer", "hi", "inner", "bang"]) assert.ok(all.gone.includes(x), `${x} goes`);
  assert.deepEqual(all.kept, []);
});

test("a case of a match, or a definition's name, isn't a value to clear or delete (I9080)", async () => {
  const T = await import("../../editor/typed.ts");
  const nodes: Code["nodes"] = {};
  for (const b of ["xs", "x", "rest"]) nodes[b] = { id: b, kind: "binder" };
  nodes.at = { id: "at", kind: "ref", target: "xs" };
  nodes.one = { id: "one", kind: "lit", value: "one" };
  nodes.none = { id: "none", kind: "lit", value: "none" };
  nodes.arm = { id: "arm", kind: "arm", variant: CONS, binds: ["x", "rest"], results: [null, null], body: "one" };
  nodes.m = { id: "m", kind: "match", scrutinee: "at", arms: ["arm"], otherwise: "none" };
  nodes.lam = { id: "lam", kind: "lambda", params: ["xs"], body: "m" };
  nodes.said = { id: "said", kind: "def", body: "lam" };
  const code = base({ nodes, defs: ["said"] }), names: Names = { said: "said", xs: "xs", x: "x", rest: "rest" };
  const info = infer(code, baseNames(names));
  assert.deepEqual(info.errors.map((e) => e.message), []);
  for (const id of ["arm", "said"]) {
    assert.ok(!T.isExpression(code, id));
    assert.equal(T.toHole(code, names, info, id).ok, false, `Clear on ${id}`);
    assert.equal(T.deleteOne(code, names, info, "said", {}, {}, id).ok, false, `Delete on ${id}`);
  }
  // What the case gives is one, and the match still has its case after.
  const r = T.toHole(code, names, info, "one");
  assert.ok(r.ok && r.code.nodes.arm.kind === "arm" && r.code.nodes.one.kind === "hole");
});
