// Int's arithmetic (src/lang/int.ts) against BigInt's, around every place
// its representation changes: 2^28 (the bound until I1601), 2^31, 2^32,
// 2^48 (the bound) and 2^53. Each answer is checked in its one spelling
// too, so `===` stays equality.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as I from "../src/lang/int.ts";
import { Lang } from "../src/lang/dsl.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { infer } from "../src/lang/infer.ts";
import { resolveArithmetic } from "../src/lang/arith.ts";
import { relate } from "../src/lang/relate.ts";

const near = [0n, ...[1, 14, 24, 28, 31, 32, 33, 40, 47, 48, 49, 53, 54, 70].flatMap((n) => [-1n, 0n, 1n, 12345n].map((d) => 2n ** BigInt(n) + d))];
const all = [...new Set([...near, ...near.map((x) => -x)])];
const fdiv = (a: bigint, b: bigint) => { const q = a / b; return a % b !== 0n && (a % b < 0n) !== (b < 0n) ? q - 1n : q; };

test("Int's operations are BigInt's, each answer in its one spelling", () => {
  const same = (got: I.Int, want: bigint, what: string) => assert.ok(Object.is(got, I.norm(want)), `${what}: ${got} (${typeof got}), want ${want}`);
  for (const x of all) {
    const a = I.norm(x);
    same(I.neg(a), -x, `-(${x})`);
    for (const y of all) {
      const b = I.norm(y), say = (op: string) => `${x} ${op} ${y}`;
      same(I.add(a, b), x + y, say("+"));
      same(I.sub(a, b), x - y, say("-"));
      same(I.mul(a, b), x * y, say("*"));
      same(I.bitAnd(a, b), x & y, say("and"));
      same(I.bitOr(a, b), x | y, say("or"));
      same(I.bitXor(a, b), x ^ y, say("xor"));
      assert.equal(I.less(a, b), x < y, say("<"));
      if (y === 0n) continue;
      same(I.quotient(a, b)[0], fdiv(x, y), say("quotient"));
      same(I.remainder(a, b)[0], x - y * fdiv(x, y), say("remainder"));
    }
    for (const n of [0, 1, 5, 30, 31, 32, 33, 47, 48, 60, 200, -1, -20]) same(I.shiftDown(a, n), x >> BigInt(n), `${x} >> ${n}`);
  }
  for (const a of [2, 3, 5, 7, 10, -3]) for (let n = 0; n < 40; n++) same(I.power(a, n)[0], BigInt(a) ** BigInt(n), `${a} ^ ${n}`);
});

test("run backwards, two Ints one apart are two answers however large, and a rounded Float64 still meets its own", () => {
  const answers = (body: (k: Lang) => string, out: unknown) => {
    const k = new Lang(), d = k.def("d");
    k.define(d, k.fn([], () => body(k)));
    const names = { ...baseNames(), ...k.names }, code = base(k.code), info = infer(code, names, undefined, checkOptions);
    assert.deepEqual(info.errors.map((e) => e.message), []);
    const r = resolveArithmetic(code, info, names);
    return [...relate(r.code, d, { out }, { names: r.names })].length;
  };
  for (const n of [2 ** 28 + 1, 1e10, 1e12, 2 ** 48 - 2]) {
    assert.equal(answers((k) => k.int(n), I.intLit(n)), 1);
    assert.equal(answers((k) => k.int(n), I.intLit(n + 1)), 0, `${n} isn't ${n + 1}`);
  }
  assert.equal(answers((k) => k.lit(1e12), 1e12 + 0.001), 1);
});
