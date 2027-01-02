// A caller's variable passed down to a hole (editor/passDown.ts, I4071),
// over Crew.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { root } from "../src/io.ts";
import { copyNodes, isCall, subtree, type Call, type Code, type Id, type NodeOf } from "../src/model.ts";
import { loadProgram } from "../src/lang/load.ts";
import { fromCallers, passDown } from "../../editor/passDown.ts";
import * as T from "../../editor/typed.ts";

const p = loadProgram(join(root, "examples", "crew-page")), names = p.pres.names;
const own = Object.keys(p.own.nodes).filter((d) => p.code.defs.includes(d));
const at = (name: string) => p.named(name);
const inputs = (c: Code, d: Id, ns = names) => (c.nodes[(c.nodes[d] as NodeOf<"def">).body!] as NodeOf<"lambda">).params.map((x) => ns[x]);
const holes = (c: Code) => own.flatMap((d) => subtree(c, d).filter((x) => c.nodes[x].kind === "hole").map(() => names[d]));
// The first part of `def` that `is` so, made a hole.
function open(def: Id, is: (n: NodeOf<"ref"> | Call) => boolean): { code: Code; hole: Id; info: T.Info } {
  const hole = subtree(p.code, def).find((x) => is(p.code.nodes[x] as Call))!;
  const nodes = copyNodes(p.code.nodes);
  nodes[hole] = { id: hole, kind: "hole" };
  const code = { nodes, defs: p.code.defs };
  return { code, hole, info: T.infer(code, names) };
}
const readsMinutes = (n: NodeOf<"ref"> | Call) => isCall(n) && names[(p.code.nodes[n.fn] as NodeOf<"ref">).target] === "minutes";

test("through four definitions, each call between them passing it on", () => {
  const { code, hole, info } = open(at("worker"), readsMinutes);
  const found = fromCallers(code, names, info, own, at("worker"), hole);
  // simulate's own: how many workers, an Int as the minutes are.
  const x = found.find((y) => y.from === at("simulate") && names[y.variables[0]] === "workers")!;
  assert.ok(x, found.map((y) => `${names[y.variables[0]]} from ${names[y.from]}`).join());
  assert.deepEqual(x.path.map((d) => names[d]), ["worker", "fiber", "start crew"]);
  assert.equal(x.holes, 0);
  const e = passDown(code, names, info, own, hole, x, () => false);
  assert.ok(e.ok, e.ok ? "" : e.reason);
  for (const d of x.path) assert.equal(inputs(e.code, d, e.names).at(-1), "workers");
  assert.deepEqual(holes(e.code), []);
  assert.equal(T.infer(e.code, e.names).errors.length, 0);
  // A pinned type on the way is said, and nothing changes.
  const pinned = passDown(code, names, info, own, hole, x, (d) => d === at("fiber"));
  assert.ok(!pinned.ok && /^fiber's type is pinned/.test(pinned.reason), JSON.stringify(pinned).slice(0, 200));
});

test("a caller's other calls are counted before, and get holes", () => {
  const { code, hole, info } = open(at("worker"), readsMinutes);
  const x = fromCallers(code, names, info, own, at("worker"), hole).find((y) => y.from === at("table"))!;
  assert.ok(x);
  const e = passDown(code, names, info, own, hole, x, () => false);
  assert.ok(e.ok, e.ok ? "" : e.reason);
  assert.equal(holes(e.code).length, x.holes);
  // table calls simulate from two functions, each with its own w.
  assert.equal(x.variables.length, 2);
  assert.equal(x.holes, 2);
});

test("a definition calling itself, or one that calls it back, passes its own on", () => {
  // step calls give, and give calls step.
  const { code, hole, info } = open(at("give"), (n) => isCall(n) && T.typeOf(T.infer(p.code, names), n.id, names) === "Int");
  const found = fromCallers(code, names, info, own, at("give"), hole).filter((y) => y.from === at("hand out") || y.from === at("run floor") || y.from === at("start crew") || y.from === at("simulate"));
  assert.ok(found.length, "nothing from above");
  for (const x of found) {
    const e = passDown(code, names, info, own, hole, x, () => false);
    assert.ok(e.ok, e.ok ? "" : e.reason);
    assert.equal(holes(e.code).length, x.holes, `${names[x.variables[0]]} from ${names[x.from]}`);
    for (const d of x.path) for (const id of subtree(e.code, d)) { const n = e.code.nodes[id]; if (isCall(n) && e.code.nodes[n.fn]?.kind === "ref" && x.path.includes((e.code.nodes[n.fn] as NodeOf<"ref">).target)) assert.notEqual(e.code.nodes[n.args.at(-1)!].kind, "hole"); }
  }
});

test("not through a definition handed over as a function", () => {
  // table row gives table cell to map.
  const { code, hole, info } = open(at("table cell"), (n) => n.kind === "ref" && p.code.nodes[n.target]?.kind === "binder");
  assert.deepEqual(fromCallers(code, names, info, own, at("table cell"), hole), []);
});
