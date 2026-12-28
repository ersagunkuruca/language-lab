// What passes keep of a function by its body (body-facts.ts). That a compile
// with answers kept prints what a fresh one does is edits.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bodyFacts } from "../src/body-facts.ts";
import type { CoreIR, SExpr } from "../src/scalar.ts";

const fn = (body: SExpr, locals = ["f64"]) => ({ def: "d", name: "f", params: ["f64"], result: "f64", locals, body, spends: false, budgeted: false });
const irOf = (...bodies: SExpr[]) => ({ funcs: bodies.map((b) => fn(b)), shapes: [] }) as unknown as CoreIR;

test("an answer is kept by the body, its place, its locals and the facts it was given", () => {
  const body: SExpr = { k: "call", fn: 1, args: [{ k: "local", i: 0 }] } as SExpr, other: SExpr = { k: "local", i: 0 };
  let made = 0;
  const ask = (ir: CoreIR, i: number, key: string) => bodyFacts(ir)(i).at(key, () => ++made);
  assert.equal(ask(irOf(body, other), 0, "a"), 1);
  assert.equal(ask(irOf(body, other), 0, "a"), 1, "another program with the same function");
  assert.equal(ask(irOf(body, other), 0, "b"), 2, "other facts");
  assert.equal(ask(irOf({ ...body } as SExpr, other), 0, "a"), 3, "another body");
  assert.equal(ask(irOf(other, body), 1, "a"), 4, "another place");
  const wider = irOf(body, other);
  wider.funcs[0].locals = ["f64", "int"];
  assert.equal(ask(wider, 0, "a"), 5, "other locals");
  assert.deepEqual(bodyFacts(irOf(body, other))(0).named.fns, [1]);
});
