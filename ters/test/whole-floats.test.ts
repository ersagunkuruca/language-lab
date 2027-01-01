// A Float64 made from an Int, run backwards (I2054). Undoing the arithmetic
// step by step rounds at each, so it landed beside the whole number that
// gives the answer asked for, and the search said there was none. Each
// program here is asked for a number an Int gives and for the Float64s next
// to it: every answer must give exactly what was asked, and "No answer" is
// checked against the Ints tried one by one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { session } from "./text-session.ts";
import { infer } from "../src/lang/infer.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { relate } from "../src/lang/relate.ts";
import { makeRunner } from "../src/lang/run.ts";
import { get } from "../src/model.ts";
import { seeded } from "./helpers.ts";

type Asked = { answers: number[]; open: boolean; ended: boolean };
function program(body: string) {
  // The Int's own condition settles that n is one.
  const { s, fill } = session(), said = fill("f", ["n"], `if remainder(n, 1) < 0 then 0.0 else ${body}`) ?? "";
  const { code } = s, names = { ...LIBRARY.names, ...s.names }, info = infer(code, names), run = makeRunner(code, info, { print: () => {}, names });
  const q = code.defs.find((d) => names[d] === "f")!, [p] = get(code, get(code, q, "def").body!, "lambda").params;
  const f = (n: number) => [...run.call(run.value(q), n)][0] as number;
  const back = (out: number): Asked => {
    let steps = 0;
    const r: Asked = { answers: [], open: false, ended: true };
    for (const a of relate(code, q, { out }, { names, info, spend: () => { if (++steps < 2000) return true; r.ended = false; return false; } })) {
      if (a.residual.length) r.open = true; else r.answers.push(Number(a.values[p]));
      if (r.answers.length >= 6) { r.ended = false; break; }
    }
    return r;
  };
  return { f, back, said };
}
const beside = (v: number, k: number) => { const b = new DataView(new ArrayBuffer(8)); b.setFloat64(0, v); b.setBigInt64(0, b.getBigInt64(0) + BigInt(k)); return b.getFloat64(0); };
const holds = (body: string, asks: number[]) => {
  const { f, back, said } = program(body);
  for (const n of asks) {
    let given: number;
    try { given = f(n); } catch { continue; } // a division by 0
    const r = back(given);
    assert.ok(r.answers.includes(n) || r.open || !r.ended, `${said}\n${n} gives ${given}, which has no answer ${n}: ${r.answers}`);
    for (const out of [given, ...(given === 0 ? [] : [beside(given, 1), beside(given, -1)])]) {
      const b = out === given ? r : back(out);
      for (const a of b.answers) assert.equal(f(a), out, `${said}\n${out} has the answer ${a}, which gives ${f(a)}`);
      if (b.open || !b.ended) continue;
      for (let i = n - 40; i <= n + 40; i++) { let v; try { v = f(i); } catch { continue; } if (v === out) assert.ok(b.answers.includes(i), `${said}\n${i} gives ${out}, not among its answers ${b.answers}`); }
    }
  }
  return back;
};

test("Mnist's random has the whole number that gives each of its answers", () => {
  const { f, back } = program("as float64(n) * 9.31322575e-10 - 1.0");
  for (const n of [0, 1, 7, -5, 123456789, 2147483647]) assert.deepEqual(back(f(n)), { answers: [n], open: false, ended: true });
  // Between two of them no whole number gives it.
  assert.deepEqual(back((f(7) + f(8)) / 2), { answers: [], open: false, ended: true });
});

test("near isn't an answer, and every whole number that rounds to it is", () => {
  const tenth = program("as float64(n) * 0.1");
  assert.deepEqual(tenth.back(0.30000000000000004).answers, [3]);
  assert.deepEqual(tenth.back(0.3).answers, []); // 3 · 0.1 is the one above
  const lost = program("as float64(n) + 1e16");
  assert.deepEqual(lost.back(1e16).answers, [0, 1, -1]);
});

test("in random arithmetic each answer gives exactly what was asked", () => {
  const { int: below, pick } = seeded(Number(process.env.SEED ?? 1));
  const numbers = ["0.1", "3.0", "0.001", "9.31322575e-10", "7.7", "1e10", "0.3333", "123.456", "2.0"];
  for (let i = 0; i < Number(process.env.ROUNDS ?? 25); i++) {
    let e = "as float64(n)";
    for (let k = 1 + below(4); k > 0; k--) {
      const c = pick(numbers), op = pick(["+", "-", "*", "/"]);
      e = below(3) === 0 && op !== "/" ? `(${c} ${op} ${e})` : `(${e} ${op} ${c})`;
    }
    if (below(8) === 0) e = `sqrt(${e})`;
    if (below(8) === 0) e = `(${e} * as float64(n))`;
    holds(e, [below(10), -below(1000), below(2 ** 31)]);
  }
});
