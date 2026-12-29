// An operation with no answer right in a search's body, in a shader and in
// the JavaScript that stands in for one (I5005): the fallback is taken, as
// in the evaluator, where the GPU's own division, root or logarithm would
// go on with an infinity or NaN. One operation is an `if`, with no flag for
// the shader to keep, so a kernel made of it still gives no item back.

import { test } from "node:test";
import assert from "node:assert/strict";
import { makeRunner } from "../../ters/src/lang/run.ts";
import { lowerScalar } from "../src/scalar.ts";
import { emitWgsl } from "../src/wgsl.ts";
import { emitWasm, instantiate } from "../src/wasm.ts";
import { loadJs } from "../src/js-scalar.ts";
import { noAnswers } from "../src/fixtures.ts";

const first = (xs: Iterable<unknown>) => { for (const x of xs) return x; };

test("divided or, a root and a logarithm with no answer take the fallback in a shader (I5005)", async () => {
  const { code, names, info, roots, quotient, root, long, ln, power, both, nested } = noAnswers();
  const calls: [string, number[]][] = [
    ...[[6, 3], [1, 0], [0, 0], [-1, 0]].flatMap((xs): [string, number[]][] => [[quotient, xs], [both, xs], [nested, xs]]),
    [both, [-4, 2]], [both, [4, 2]], [nested, [-4, 2]],
    [root, [4]], [root, [0]], [root, [-1]], [long, [3, 4]], [ln, [1]], [ln, [0]], [ln, [-2]],
    [power, [2, 3]], [power, [0, -1]], [power, [-8, 0.5]], [power, [-2, 3]],
  ];
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const run = makeRunner(code, info, { print: () => {} });
  const said = (d: string, xs: number[]) => first(run.call(run.value(d), ...(xs as never[])));
  for (const profile of [{ records: true, shader: true }, {}]) {
    const lowered = lowerScalar(code, info, names, roots, profile);
    assert.deepEqual([...lowered.refused.values()], []);
    const js = loadJs(lowered);
    for (const [d, xs] of calls) assert.equal(js.get(d)!(...xs), said(d, xs), `${names[d]}(${xs}) in ${"shader" in profile ? "a shader" : "the plain profile"}`);
    if ("shader" in profile) continue;
    const wasm = await instantiate(emitWasm(lowered)) as unknown as Record<string, (...xs: number[]) => number>;
    for (const [d, xs] of calls) assert.equal(wasm[lowered.funcs.find((f) => f.def === d)!.name](...xs), said(d, xs), `${names[d]}(${xs}) in WebAssembly`);
  }
  const alone = (d: string) => emitWgsl(lowerScalar(code, info, names, [d], { records: true, shader: true })).wgsl;
  for (const d of [quotient, root, ln, power]) { assert.doesNotMatch(alone(d), /lab_none/, names[d]); assert.match(alone(d), /if \(|select\(/, names[d]); }
  assert.match(alone(both), /lab_none = true/);
  // A sum of squares is never below 0, so its root isn't asked about.
  assert.match(alone(long), /length\(|sqrt\(/);
  assert.doesNotMatch(alone(long), /lab_none = true/);
});
