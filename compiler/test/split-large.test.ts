// A function too large for V8 to optimise is several (I3014,
// split-large.ts). What json read answers, odd escapes and all, is
// ters/test/json-spelled.test.ts's and json.test.ts's.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LARGE, PIECE, splitLarge } from "../src/split-large.ts";
import { size } from "../src/sexpr.ts";
import type { CoreIR, SExpr, SFunc } from "../src/scalar.ts";

test("json read's loop over a text's characters is no function too large to optimise, and reads every escape", () => {
  const dir = mkdtempSync(join(tmpdir(), "related-")), js = join(dir, "r.mjs");
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "../../ters/cli/ters.ts"), "compile", join(import.meta.dirname, "../gaps/related-posts"), "-o", js], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  // It was one of 370,000 characters.
  const longest = Math.max(...readFileSync(js, "utf8").split(/\n(?= {2}function )/).map((f) => f.indexOf("\n  }\n")));
  assert.ok(longest < 60_000, `${longest}`);
  // Each character below 256 in an id, escaped with four digits either way.
  const all = Array.from({ length: 256 }, (_, i) => i), hex = (up: boolean) => all.map((i) => { const h = i.toString(16).padStart(4, "0"); return `\\u${up ? h.toUpperCase() : h}`; }).join("");
  writeFileSync(join(dir, "in.json"), `[{"_id":"${hex(true)}","title":"${hex(false)}","tags":["a"]},{"_id":"b","title":"\\"\\\\\\/\\b\\f\\n\\r\\t","tags":["a"]}]`);
  const run = spawnSync(process.execPath, [js, join(dir, "in.json"), join(dir, "out.json")], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const out = JSON.parse(readFileSync(join(dir, "out.json"), "utf8")), text = String.fromCharCode(...all);
  assert.equal(out[0]._id, text);
  assert.equal(out[1].related[0].title, text);
  assert.equal(out[0].related[0].title, "\"\\/\b\f\n\r\t");
});

test("a large function's branches become functions of the locals they read; one that goes round again stays", () => {
  const local = (i: number): SExpr => ({ k: "local", i }), num = (v: number): SExpr => ({ k: "num", v });
  const op = (o: string, ...args: SExpr[]): SExpr => ({ k: "op", op: o, args }) as SExpr;
  // if x = j then (let s = x + j; s + y) else … , a long way down.
  const locals: SFunc["locals"] = ["f64", "f64", "f64"];
  const tree = (n: number): SExpr => {
    let e: SExpr = num(0);
    for (let j = 0; j < n; j++) { const s = locals.push("f64") - 1; e = { k: "if", cond: op("equal", local(0), num(j)), then: { k: "let", i: s, value: op("add", local(0), num(j)), body: op("add", local(s), local(1)) }, else: e, t: "f64" }; }
    return e;
  };
  const value = tree(LARGE / 8);
  const again: SExpr = { k: "call", fn: 0, args: [op("sub", local(0), num(1)), local(2)], tail: true };
  const f = { def: "f", name: "f", params: ["f64", "f64"], result: "f64", locals, body: { k: "let", i: 2, value, body: { k: "if", cond: op("less", local(0), num(1)), then: local(2), else: again, t: "f64" } }, spends: false, budgeted: false } as SFunc;
  const run = (ir: CoreIR, fi: number, xs: number[]): number => {
    for (;;) {
      const g = ir.funcs[fi], at = new Map(xs.map((x, i) => [i, x]));
      let next: number[] | null = null;
      const go = (e: SExpr): number => {
        switch (e.k) {
          case "num": return e.v;
          case "local": assert.ok(at.has(e.i), `${g.name} reads local ${e.i}, never set`); return at.get(e.i)!;
          case "let": at.set(e.i, go(e.value)); return go(e.body);
          case "if": return go(e.cond) ? go(e.then) : go(e.else);
          case "op": { const [a, b] = e.args.map(go); return e.op === "add" ? a + b : e.op === "sub" ? a - b : e.op === "less" ? +(a < b) : +(a === b); }
          case "call": { const ys = e.args.map(go); if (e.tail) { next = ys; return 0; } return run(ir, e.fn, ys); }
          default: throw new Error(e.k);
        }
      };
      const r = go(g.body);
      if (!next) return r;
      xs = next;
    }
  };
  const ir = { funcs: [f] } as unknown as CoreIR, before = [0, 1, 7, 40].map((x) => run(ir, 0, [x, 3]));
  assert.ok(splitLarge(ir) > 1);
  assert.ok(ir.funcs.every((g) => size(g.body) < 3 * PIECE), ir.funcs.map((g) => size(g.body)).join());
  assert.deepEqual([0, 1, 7, 40].map((x) => run(ir, 0, [x, 3])), before);
});
