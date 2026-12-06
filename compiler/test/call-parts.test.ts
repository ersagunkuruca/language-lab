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
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("the greenhouse's neighbour sums go in and come back as parts (C387)", () => {
  const p = load("../../compiler/gaps/greenhouse"), main = p.named("main");
  const ir = lowerCore(p.code, p.info, p.pres.names, [main]);
  const workers = ir.funcs.filter((f) => /\.parts$/.test(f.name));
  assert.ok(workers.length > 0, ir.funcs.map((f) => f.name).join(", "));
  const makes = (e: SExpr): string[] => [...(e.k === "make" ? [e.t.name] : []), ...kids(e).flatMap(makes)];
  const outs = (e: SExpr): number[] => [...(e.k === "rt" && e.fn.startsWith("parts.out") ? [e.args.length] : []), ...kids(e).flatMap(outs)];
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
      let b = e.body;
      while (b.k === "let" && b.value.k === "rt" && b.value.fn.startsWith("parts.in.")) { after(b.value); b = b.body; }
      after(e.value); after(b);
      return;
    }
    kids(e).forEach(after);
  };
  ir.funcs.forEach((f) => after(f.body));
});

test("strings' FFT: a λ that always answers gives its complex number back as parts to the loop filling the items (C396)", () => {
  const dir = mkdtempSync(join(tmpdir(), "strings-")), js = join(dir, "s.mjs");
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "../../ters/cli/ters.ts"), "compile", join(import.meta.dirname, "../gaps/strings"), "-o", js], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  // The loop pushing each item's two parts onto its columns has them from
  // the call and its register, no Complex made between.
  const loops = readFileSync(js, "utf8").split(/\n(?= {2}function )/).filter((f) => /\.c0\[t\d+\.n\] = /.test(f));
  assert.ok(loops.some((f) => /(l\d+) = f\d+\(l\d+, l\d+\);\n\s*(l\d+) = p\$\d+;/.test(f)), loops.map((f) => f.slice(0, 400)).join("\n----\n"));
});

test("scan's automaton looks a (state, class) pair up in a tree that may not hold it, given the pair as its parts (C400)", () => {
  const p = load("../../compiler/gaps/scan"), main = p.named("main");
  const ir = lowerCore(p.code, p.info, p.pres.names, [main]);
  // (Before, a function that may fail took its records whole.)
  const ws = ir.funcs.filter((f) => /^value at\.parts$/.test(f.name) && f.partial);
  assert.ok(ws.length > 0, ir.funcs.filter((f) => /\.parts$/.test(f.name)).map((f) => `${f.name}${f.partial ? "?" : ""}`).join(", "));
  assert.ok(ws.some((w) => w.params.length === 3 && w.params.slice(1).every((t) => t === "int" || t === "f64" || t === "i32")), ws.map((w) => JSON.stringify(w.params.map((t) => (typeof t === "string" ? t : (t as { name?: string }).name)))).join("; "));
});
