// Records given to calls and given back by them as their parts (C387,
// call-parts.ts): the greenhouse's flock sums, a record of three Vecs and
// a count, went into the loop over a cell's moths whole and came back
// whole, one made for every neighbour met. That every example whose main
// lowers still agrees with the evaluator is core-js.test.ts's.

import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "../src/program.ts";
import { represented } from "../../ters/cli/represented.ts";
import { representationsIn } from "../../ters/src/lang/represent.ts";
import { lowerCore } from "../src/core-js.ts";
import { kids, type CoreIR, type LType, type RType, type SExpr, type SFunc } from "../src/scalar.ts";
import { callParts } from "../src/call-parts.ts";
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

test("the greenhouse's sums over the moths near one are one function, its loops one inside another (I3016)", () => {
  const dir = mkdtempSync(join(tmpdir(), "greenhouse-")), js = join(dir, "g.mjs");
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "../../ters/cli/ters.ts"), "compile", join(import.meta.dirname, "../gaps/greenhouse"), "-o", js], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  // The rows and columns of cells about a moth's, and the moths in each: the
  // last answers in the locals of the one around it, no register between.
  const three = readFileSync(js, "utf8").split(/\n(?= {2}function )/).filter((f) => /\n {8}q\d+: \{[^]*\n {14}q\d+: \{/.test(f) && f.match(/for \(; ; \)/g)?.length === 3);
  assert.ok(three.some((f) => !/ = p\$/.test(f)), three.map((f) => f.slice(0, 3000)).join("\n----\n"));
});

test("strings' FFT: a λ that always answers gives its complex number back as parts to the loop filling the items (C396)", () => {
  const dir = mkdtempSync(join(tmpdir(), "strings-")), js = join(dir, "s.mjs");
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "../../ters/cli/ters.ts"), "compile", join(import.meta.dirname, "../gaps/strings"), "-o", js], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  // The loop pushing each item's two parts onto its columns has them from
  // the call and its register, no Complex made between.
  const loops = readFileSync(js, "utf8").split(/\n(?= {2}function )/).filter((f) => /\.c0\[t\d+\.n\] = /.test(f));
  assert.ok(loops.some((f) => /(l\d+) = f\d+\(l\d+, l\d+\);\n\s*(l\d+) = p\$(?:\d+|[fg]\[\d+\]);/.test(f)), loops.map((f) => f.slice(0, 400)).join("\n----\n"));
});

test("glider's motes: the helper giving a mote back stands in the loop over them, and what a mote keeps isn't written (I3013, I3015)", () => {
  const dir = mkdtempSync(join(tmpdir(), "glider-")), js = join(dir, "g.mjs");
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "../../ters/cli/ters.ts"), "compile", join(import.meta.dirname, "../gaps/glider"), "-o", js], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  // No register is written in the loop over the motes. A mote that drifts
  // on sets locals and has two of its six columns written, the four it
  // keeps left as they are (I3015); one let out afresh, now and then, is
  // still a call, its registers read straight after, and has all six.
  const loops = readFileSync(js, "utf8").split(/\n(?= {2}function )/).filter((f) => /\.c5\[t\d+\] = /.test(f) && /\.c5\[l\d+\]/.test(f) && /for \(; ; \)/.test(f));
  const written = (f: string, k: number) => f.match(new RegExp(`\\.c${k}\\[t\\d+\\] = `, "g"))?.length ?? 0;
  assert.ok(loops.some((f) => [0, 1, 2, 3, 4, 5].map((k) => written(f, k)).join() === "1,2,2,1,1,1" && /l\d+ = p\$/.test(f) && !/p\$\S+ = /.test(f)), loops.map((f) => f.slice(0, 3000)).join("\n----\n"));
});

test("scan's automaton looks a (state, class) pair up in a tree that may not hold it, given the pair as its parts (C400)", () => {
  const p = load("../../compiler/gaps/scan"), main = p.named("main");
  const ir = lowerCore(p.code, p.info, p.pres.names, [main]);
  // (Before, a function that may fail took its records whole.)
  const ws = ir.funcs.filter((f) => /^value at\.parts$/.test(f.name) && f.partial);
  assert.ok(ws.length > 0, ir.funcs.filter((f) => /\.parts$/.test(f.name)).map((f) => `${f.name}${f.partial ? "?" : ""}`).join(", "));
  assert.ok(ws.some((w) => w.params.length === 3 && w.params.slice(1).every((t) => t === "int" || t === "f64" || t === "i32")), ws.map((w) => JSON.stringify(w.params.map((t) => (typeof t === "string" ? t : (t as { name?: string }).name)))).join("; "));
});

test("the flock's (bird, neighbours) pairs: no array of them, none made (C403)", () => {
  // As compiled: lists stored as arrays, the birds as columns.
  const p = load("../../compiler/gaps/flock"), main = p.named("main");
  const r = represented({ title: "flock", code: p.code, own: p.own.defs, names: p.pres.names, info: p.info, reps: representationsIn(p.code, p.info, p.pres.names, p.own.defs), options: p.options }, main, true);
  const ir = lowerCore(r.code, r.info, r.names, [main]);
  const calls = (e: SExpr): number[] => [...(e.k === "call" ? [e.fn] : []), ...kids(e).flatMap(calls)];
  const makes = (e: SExpr): string[] => [...(e.k === "make" ? [e.t.name] : []), ...kids(e).flatMap(makes)];
  // zipped's loop is called only by itself (and its wrappers), and the
  // map reading both arrays makes no pair.
  for (const f of ir.funcs) if (!f.zipOnto && !/^zipped/.test(f.name)) assert.ok(!calls(f.body).some((g) => ir.funcs[g].zipOnto), `${f.name} calls zipped's loop`);
  const loop = ir.funcs.find((f) => /·zipped$/.test(f.name) && /fold/.test(f.name));
  assert.ok(loop, ir.funcs.map((f) => f.name).join(", "));
  assert.ok(!makes(loop.body).includes("Tuple2"), makes(loop.body).join(", "));
});

test("a record written in place stays whole in a function that takes another as its parts (I2032)", () => {
  // `work` takes p as its parts and writes a field of what `pair` gave it.
  // `main` reads another answer of `pair` by its parts, so pair gives parts.
  const P: RType = { key: "P", name: "P", def: "P", variant: "P", fields: [{ name: "a", t: "f64" }, { name: "b", t: "f64" }] };
  const local = (i: number): SExpr => ({ k: "local", i }), num = (v: number): SExpr => ({ k: "num", v });
  const get = (rec: number, i: number): SExpr => ({ k: "get", rec: local(rec), t: P, i });
  const add = (a: SExpr, b: SExpr): SExpr => ({ k: "op", op: "f64.add", args: [a, b] } as SExpr);
  const callOf = (fn: number, ...args: SExpr[]): SExpr => ({ k: "call", fn, args, tail: false } as SExpr);
  const fn = (name: string, params: LType[], result: LType, more: LType[], body: SExpr) => ({ def: name, name, params, result, locals: [...params, ...more], body }) as SFunc;
  const ir = { shapes: [], funcs: [
    fn("main", ["f64"], "f64", [P], { k: "let", i: 1, value: callOf(2, local(0)), body: add(add(get(1, 0), get(1, 1)), callOf(1, { k: "make", t: P, args: [local(0), num(1)] })) }),
    fn("work", [P], "f64", [P, P], { k: "let", i: 1, value: callOf(2, get(0, 0)), body: { k: "let", i: 2, value: { k: "make", t: P, args: [get(1, 0), get(0, 1)], into: 1, same: [0] }, body: add(get(2, 0), get(2, 1)) } }),
    fn("pair", ["f64"], P, [], { k: "make", t: P, args: [local(0), add(local(0), num(1))] }),
  ] } as unknown as CoreIR;
  callParts(ir, true);
  assert.ok(ir.funcs.some((f) => f.name === "work.parts") && ir.funcs.some((f) => f.name === "pair.parts"), ir.funcs.map((f) => f.name).join());
  let written = 0;
  for (const f of ir.funcs) {
    const set = new Set(f.params.map((_, i) => i));
    const look = (e: SExpr): void => {
      if (e.k === "let") { look(e.value); set.add(e.i); return look(e.body); }
      if (e.k === "local") assert.ok(set.has(e.i), `${f.name} reads local ${e.i}, never set`);
      if (e.k === "make" && e.into !== undefined) { written++; assert.ok(set.has(e.into), `${f.name} writes into local ${e.into}, never set`); }
      kids(e).forEach(look);
    };
    look(f.body);
  }
  assert.ok(written > 0);
});
