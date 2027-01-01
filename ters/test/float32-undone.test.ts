// A Float64 made from a Float32, run backwards (I2058), as whole-floats.test.ts
// does for an Int: undoing the arithmetic rounds at each step, so it landed
// beside the Float32 that gives the answer asked for, and the search said
// there was none (the shapes page's new shape, from its seed's Float32).
// Every answer must give exactly what was asked, and "No answer" is checked
// against the Float32s round about, tried one by one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { session } from "./text-session.ts";
import { infer } from "../src/lang/infer.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { FLOAT32_VARIANT } from "../src/lang/prelude-ids.ts";
import { relate } from "../src/lang/relate.ts";
import { makeRunner } from "../src/lang/run.ts";
import type { Data } from "../src/lang/run.ts";
import { get } from "../src/model.ts";
import { seeded } from "./helpers.ts";

const FAR = 9e9;
function program(body: string, inputs = ["x"]) {
  // Compared with a Float32, each input is one.
  const { s, fill } = session(), test = inputs.map((x) => `${x} < as float32(-${FAR})`).join(" or "), none = body.startsWith("(") ? "(0.0, 0.0)" : "0.0";
  const said = fill("f", inputs, `if ${test} then ${none} else ${body}`) ?? "";
  assert.doesNotMatch(said, /^refused/);
  const { code } = s, names = { ...LIBRARY.names, ...s.names }, info = infer(code, names), run = makeRunner(code, info, { print: () => {}, names });
  const q = code.defs.find((d) => names[d] === "f")!, ps = get(code, get(code, q, "def").body!, "lambda").params;
  const made = (x: number): Data => ({ tag: FLOAT32_VARIANT, fields: [x] });
  const f = (...xs: number[]) => [...run.call(run.value(q), ...xs.map(made))][0] as never;
  const back = (out: unknown) => {
    let steps = 0;
    const r = { answers: [] as number[][], open: false, ended: true };
    for (const a of relate(code, q, { out: out as never }, { names, info, spend: () => { if (++steps < 2000) return true; r.ended = false; return false; } })) {
      if (a.residual.length) r.open = true; else r.answers.push(ps.map((p) => (a.values[p] as unknown as Data).fields[0] as number));
      if (r.answers.length >= 12) { r.ended = false; break; }
    }
    return r;
  };
  return { f, back, said };
}
const bits = new DataView(new ArrayBuffer(8));
const beside = (v: number, k: number) => { bits.setFloat64(0, v); bits.setBigInt64(0, bits.getBigInt64(0) + BigInt(k)); return bits.getFloat64(0); };
const beside32 = (v: number, k: number) => { bits.setFloat32(0, v); bits.setInt32(0, bits.getInt32(0) + k); return bits.getFloat32(0); };

test("a Float32 is found again from what arithmetic on it gives, and a number none gives has no answer", () => {
  const { f, back } = program("0.07 + as float64(x) * 1.26");
  for (const x of [0.006851196289, 0.1, 1, 65535 / 65536, -3.7, 1e-7].map(Math.fround)) {
    assert.deepEqual(back(f(x)), { answers: [[x]], open: false, ended: true });
    assert.deepEqual(back(((f(x) as number) + (f(beside32(x, 1)) as number)) / 2), { answers: [], open: false, ended: true }, `beside ${x}`);
  }
});

test("one Float32 used twice, and two of them, are each found", () => {
  const twice = program("(6.2831853 * as float64(x), 12.0 * (as float64(x) - 0.5))"), two = program("(0.03 + 0.03 * as float64(x), 0.07 + as float64(y) * 1.26)", ["x", "y"]);
  const [a, b] = [0.0068511963, 0.5149688721].map(Math.fround);
  assert.deepEqual(twice.back(twice.f(a)), { answers: [[a]], open: false, ended: true });
  assert.deepEqual(two.back(two.f(a, b)), { answers: [[a, b]], open: false, ended: true });
});

test("where many Float32s give the number, each one listed does", () => {
  for (const by of ["1e9", "1e10"]) {
    const { f, back } = program(`as float64(x) + ${by}`), x = Math.fround(0.1), { answers } = back(f(x));
    assert.ok(answers.length > 1, by);
    for (const [a] of answers) assert.equal(f(a), f(x));
  }
  // None does a hair beside 1e10 + 3e6, where they are 0.25 apart.
  const far = program("as float64(x) + 1e10");
  assert.deepEqual(far.back(beside(far.f(3e6) as number, 1)), { answers: [], open: false, ended: true });
});

test("random arithmetic on a Float32: no wrong answer, and none denied", () => {
  const { next: rand } = seeded(2058), pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  for (let i = 0; i < 24; i++) {
    let body = "as float64(x)";
    for (let k = 1 + Math.floor(rand() * 3); k; k--) { const c = (rand() * pick([1, 10, 1000])).toFixed(pick([1, 3, 6])); if (Number(c) > 0) body = pick([`(${body} + ${c})`, `(${body} - ${c})`, `(${body} * ${c})`, `(${body} / ${c})`, `(${c} - ${body})`]); }
    // No tuple: the body isn't bracketed on its own.
    const { f, back, said } = program(`0.0 + ${body}`);
    const x = Math.fround((rand() - 0.5) * pick([1, 100, 1e5])), given = f(x) as number;
    for (const out of [given, beside(given, 1), beside(given, -1)]) {
      const r = back(out);
      for (const [a] of r.answers) assert.equal(f(a), out, `${said}\n${out} has the answer ${a}, which gives ${f(a)}`);
      if (r.open || !r.ended) continue;
      for (let k = -40; k <= 40; k++) { const y = beside32(x, k); if (f(y) === out) assert.ok(r.answers.length, `${said}\n${y} gives ${out}, which has no answer`); }
    }
  }
});
