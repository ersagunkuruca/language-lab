// The two-joint arm (examples/arm, L424f): the hand is where it was dragged
// to, and the pose is the nearest one that puts it there.
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { infer } from "../src/lang/infer.ts";
import { loadProgram } from "../src/lang/load.ts";
import { makeRunner, type Data, type Value } from "../src/lang/run.ts";

type Pair = [number, number];
const pair = (xs: Pair): Data => ({ tag: "std.tuple2.tuple", fields: xs });

test("the hand goes where it is dragged, the joints turning as little as they can", () => {
  const p = loadProgram(join(import.meta.dirname, "../examples/arm")), info = infer(p.code, p.pres.names, undefined, p.options);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const r = makeRunner(p.code, info, { print: () => {}, names: p.pres.names });
  const fn = (name: string) => (...xs: Value[]) => { for (const v of r.call(r.value(p.named(name)), ...xs) as Iterable<Value>) return (v as Data).fields as Pair; throw new Error(`${name} gave nothing`); };
  const hand = fn("hand place"), reached = fn("reached");
  const close = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, not ${b}`);
  // Twice round the shoulder, the elbow never flipping over and no joint
  // jumping from one step to the next.
  let pose: Pair = [0.6, 1.2];
  for (let i = 0; i <= 80; i++) {
    const turn = (i / 80) * 4 * Math.PI + 1, far = 3 + 1.5 * Math.sin(i / 7), to: Pair = [far * Math.cos(turn), far * Math.sin(turn)];
    const next = reached(pair(pose), pair(to)), at = hand(...next);
    close(at[0], to[0], 1e-9, `step ${i}, across`); close(at[1], to[1], 1e-9, `step ${i}, up`);
    // The two poses that put the hand there, by the law of cosines: the
    // elbow bent one way or the other.
    const bend = Math.acos((far * far - 13) / 12);
    close(next[1], bend, 1e-7, `step ${i}, elbow`);
    if (i) assert.ok(Math.abs(next[0] - pose[0]) < 0.8, `step ${i}: the shoulder jumped from ${pose[0]} to ${next[0]}`);
    pose = next;
  }
  // Out of reach: stretched towards it, or folded.
  for (const [to, far] of [[[8, 6], 4.999], [[-30, 40], 4.999], [[0.3, -0.4], 1.001]] as [Pair, number][]) {
    const at = hand(...reached(pair([0.6, 1.2]), pair(to))), size = Math.hypot(...to);
    close(at[0], (to[0] / size) * far, 1e-7, `${to}, across`); close(at[1], (to[1] / size) * far, 1e-7, `${to}, up`);
  }
});
