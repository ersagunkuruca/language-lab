// I3018: bits of Ints written out in compiled JavaScript (bits-in-place.ts).
// The answers are BigInt's and the evaluator's: for negatives, at and past
// 2^31, 2^32 and 2^48, shifted by 0, 31, 32, 47, 48 and further, and up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { infer } from "../../ters/src/lang/infer.ts";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { base, baseNames, checkOptions } from "../../ters/src/lang/load.ts";
import { makeRunner } from "../../ters/src/lang/run.ts";
import { INT_OPS } from "../../ters/src/lang/std.ts";
import { norm, type Int } from "../../ters/src/lang/int.ts";
import { bitsInPlace } from "../src/bits-in-place.ts";
import { compiledDefs, emitCoreJs, lowerCore } from "../src/core-js.ts";

const EDGES = [0, 1, 7, 8, 16, 30, 31, 32, 33, 47, 48, 53, 64, 96].flatMap((n) => [2n ** BigInt(n) - 1n, 2n ** BigInt(n), 2n ** BigInt(n) + 1n]).concat([0xedb88320n, 0x12345678abcdn, 0x9e3779b97f4a7c15n]).flatMap((x) => [x, -x]);
const SHIFTS = [0n, 1n, 2n, 8n, 30n, 31n, 32n, 33n, 46n, 47n, 48n, 63n, 64n, 200n, -1n, -31n, -32n, -33n];
const OPS: Record<string, (a: bigint, b: bigint) => bigint> = {
  "int.bitAnd": (a, b) => a & b, "int.bitOr": (a, b) => a | b, "int.bitXor": (a, b) => a ^ b, "int.shiftDown": (a, b) => a >> b,
};
const show = (x: unknown) => `${String(x)} (${typeof x})`;

// What JavaScript is given for a written Int: a number while it is small.
const written = (x: bigint) => (typeof norm(x) === "number" ? (x < 0n ? `(${x})` : `${x}`) : `${x < 0n ? `(${x}n)` : `${x}n`}`);

test("the text's answer is the Int's, with either input written down or not", () => {
  let asked = 0, called = 0;
  for (const [fn, f] of Object.entries(OPS)) {
    const seconds = fn === "int.shiftDown" ? SHIFTS : EDGES;
    const both = new Function("call", "a", "b", `return ${bitsInPlace(fn, "a", "b", "call(a, b)")};`);
    const call = (a: Int, b: Int) => { called++; return norm(f(BigInt(a), BigInt(b))); };
    const check = (got: unknown, a: bigint, b: bigint, how: string) => { asked++; const want = norm(f(a, b)); assert.ok(Object.is(got, want), `${fn}(${a}, ${b}), ${how}: ${show(got)}, want ${show(want)}`); };
    for (const b of seconds) {
      const right = bitsInPlace(fn, "a", written(b), `call(a, ${written(b)})`), left = bitsInPlace(fn, written(b), "a", `call(${written(b)}, a)`);
      const r = right && new Function("call", "a", `return ${right};`), l = fn !== "int.shiftDown" && left ? new Function("call", "a", `return ${left};`) : null;
      for (const a of EDGES) {
        check(both(call, norm(a), norm(b)), a, b, "neither written");
        if (r) check(r(call, norm(a)), a, b, "the second written");
        if (l) check(l(call, norm(a)), b, a, "the first written");
      }
    }
  }
  assert.ok(called > 0 && called < asked, `${called} of ${asked} asked int.ts`);
});

test("small inputs aren't handed to int.ts", () => {
  const no = () => { throw new Error("called"); };
  const at = (fn: string, a: string, b: string, x: number, y = 0) => new Function("call", "a", "b", `return ${bitsInPlace(fn, a, b, "call()")};`)(no, x, y);
  assert.equal(at("int.bitAnd", "a", "4294967295", -1), 4294967295);
  assert.equal(at("int.bitAnd", "a", "3988292384", -1), 3988292384);
  assert.equal(at("int.bitAnd", "a", "b", -1, 4294967295), 4294967295);
  assert.equal(at("int.bitXor", "a", "b", 4294967295, 1), 4294967294);
  assert.equal(at("int.bitOr", "2147483648", "a", 1), 2147483649);
  assert.equal(at("int.shiftDown", "a", "47", -1), -1);
  assert.equal(at("int.shiftDown", "a", "b", 4294967295, 31), 1);
});

test("compiled, the answers are the evaluator's", () => {
  const k = new Lang();
  const ops = { and: INT_OPS.bitAnd, or: INT_OPS.bitOr, xor: INT_OPS.bitXor, shift: INT_OPS.shiftDown };
  const two = Object.entries(ops).map(([n, op]) => { const d = k.def(n); k.define(d, k.fn(["a", "b"], (a, b) => k.call(op, a, b))); return [n, d] as const; });
  const one = Object.entries(ops).flatMap(([n, op]) => (n === "shift" ? SHIFTS : EDGES).filter((x) => x >= 0n).map((x, i) => { const d = k.def(`${n} ${i}`); k.define(d, k.fn(["a"], (a) => k.call(op, a, k.int(norm(x) as number)))); return [`${n} ${i}`, d] as const; }));
  // One inside another, and its inputs sums: worked out first, once.
  const crc = k.def("crc");
  k.define(crc, k.fn(["a", "b"], (a, b) => k.call(INT_OPS.bitXor, k.call(INT_OPS.bitAnd, k.call(INT_OPS.shiftDown, a, k.int(8)), k.int(4294967295)), k.call(INT_OPS.bitAnd, k.call(INT_OPS.add, b, k.int(1)), k.int(4294967295)))));
  const code = base(k.code), names = { ...baseNames(), ...k.names }, info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const defs = [...two, ["crc", crc] as const, ...one];
  const fs = compiledDefs(code, info, names, defs.map(([n]) => n)), r = makeRunner(code, info, { print: () => {}, names });
  const check = (n: string, d: string, ...xs: Int[]) => {
    let want: unknown;
    for (const v of r.call(r.value(d), ...xs)) { want = v; break; }
    const got = fs[n](...xs);
    assert.ok(Object.is(got, want), `${n}(${xs.join(", ")}): ${show(got)}, want ${show(want)}`);
  };
  for (const [n, d] of [...two, ["crc", crc] as const]) for (const a of EDGES) for (const b of n === "shift" ? SHIFTS : EDGES.filter((_, i) => i % 5 === 0)) check(n, d, norm(a), norm(b));
  for (const [n, d] of one) for (const a of EDGES) check(n, d, norm(a));
  assert.match(emitCoreJs(lowerCore(code, info, names, [crc])).js, /Math\.floor\(l0 \/ 256\)/);
});
