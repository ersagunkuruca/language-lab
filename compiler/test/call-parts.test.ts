// Records given to calls and given back by them as their parts (C387,
// call-parts.ts): the greenhouse's flock sums, a record of three Vecs and
// a count, went into the loop over a cell's moths whole and came back
// whole, one made for every neighbour met. That every example whose main
// lowers still agrees with the evaluator is core-js.test.ts's.

import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "../src/program.ts";
import { lowerCore } from "../src/core-js.ts";
import { kids, type SExpr } from "../src/scalar.ts";

test("the greenhouse's neighbour sums go in and come back as parts (C387)", () => {
  const p = load("../../compiler/gaps/greenhouse"), main = p.named("main");
  const ir = lowerCore(p.code, p.info, p.pres.names, [main]);
  const workers = ir.funcs.filter((f) => /\.parts$/.test(f.name));
  assert.ok(workers.length > 0, ir.funcs.map((f) => f.name).join(", "));
  const makes = (e: SExpr): string[] => [...(e.k === "make" ? [e.t.name] : []), ...kids(e).flatMap(makes)];
  const outs = (e: SExpr): number[] => [...(e.k === "rt" && e.fn === "parts.out" ? [e.args.length] : []), ...kids(e).flatMap(outs)];
  // The sums' seven numbers given back from the loop over a cell's moths,
  // and no worker makes a Flock.
  assert.ok(workers.some((f) => outs(f.body).includes(7)), workers.map((f) => `${f.name} ${outs(f.body)}`).join("; "));
  for (const f of workers) assert.ok(!makes(f.body).includes("Flock"), f.name);
  // A register is read only straight after the call that set it (the
  // call perhaps under lets of its inputs).
  const last = (e: SExpr): SExpr => (e.k === "let" ? last(e.body) : e);
  const after = (e: SExpr) => {
    if (e.k === "let" && e.value.k === "rt" && e.value.fn.startsWith("parts.in.")) assert.fail("a register read not after its call");
    if (e.k === "let" && last(e.value).k === "call") {
      let b = e.body, j = 1;
      while (b.k === "let" && b.value.k === "rt" && b.value.fn === `parts.in.${j}`) { after(b.value); b = b.body; j++; }
      after(e.value); after(b);
      return;
    }
    kids(e).forEach(after);
  };
  ir.funcs.forEach((f) => after(f.body));
});
