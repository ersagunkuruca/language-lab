// Rain on a window in daylight (examples/rain-page): drops strike the
// glass all the time, drops that touch merge, a drop past clinging size
// runs down taking in the small ones in its way, and each drop is a lens
// on the park behind. Interpreted here: the merge, the run, the hand, the
// steady strikes, and a first frame drawn from small pictures of the park.
// (The GPU rows' tests read the night rain kept as
// compiler/test/programs/rain-gpu.)

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { infer } from "../src/lang/infer.ts";
import { loadProgram } from "../src/lang/load.ts";
import { makeRunner, type Value } from "../src/lang/run.ts";
import { evaluatorCall } from "../src/lang/html.ts";
import { rasterize } from "../src/lang/raster.ts";
import { Session } from "../mcp/session.ts";

const dir = join(import.meta.dirname, "../examples/rain-page");
const s = new Session(dir);
// What an expression gives, as eval prints it, without its type.
const value = (text: string) => {
  const out = s.eval(text);
  assert.match(out, /^= /, out);
  return out.slice(2).replace(/ : [^:]*$/, "");
};
const num = (text: string) => Number(value(text));
const pane = (drops: string, hand = "wipe(false, 0.0, 0.0)") => `pane([${drops}], ${hand}, 7, 0.0, 0)`;
// The drops a tick on, with no strikes counted: only those kept from before.
const after = (drops: string, hand?: string) => `take(ticked(${pane(drops, hand)}).drops, ${drops.split("drop(").length - 1})`;

test("rain: two drops that touch merge into one, their volume kept, the bigger's place barely moved", () => {
  const two = "drop(0.5, 0.5, 0.004, 0.0, 3), drop(0.506, 0.5, 0.003, 0.0, 5)";
  const left = `keep(ticked(${pane(two)}).drops, (d) => d.y > 0.45 and d.y < 0.55 and d.x > 0.45 and d.x < 0.55)`;
  assert.equal(num(`length(${left})`), 1);
  const size = num(`‹item at›(map(${left}, (d) => d.size), 0, 0.0)`);
  assert.ok(Math.abs(size ** 3 - (0.004 ** 3 + 0.003 ** 3)) < 1e-12, `${size}`);
  const x = num(`‹item at›(map(${left}, (d) => d.x), 0, 0.0)`);
  assert.ok(x > 0.5 && x < 0.503, `${x}`);
  // Apart, both stay as they were.
  assert.equal(num(`length(${after("drop(0.5, 0.5, 0.004, 0.0, 3), drop(0.52, 0.5, 0.003, 0.0, 5)")})`), 2);
});

test("rain: a big drop runs down, a small one clings, and the hand wipes them away", () => {
  const big = "drop(0.3, 0.8, 0.016, 0.0, 3)", small = "drop(0.9, 0.8, 0.004, 0.0, 5)";
  let p = pane(`${big}, ${small}`);
  for (let i = 0; i < 45; i++) p = `ticked(${p})`;
  const ys = value(`map(take(${p}.drops, 2), (d) => d.y)`).slice(1, -1).split(", ").map(Number);
  assert.ok(ys[0] < 0.75, `the big drop at ${ys[0]}`);
  assert.equal(ys[1], 0.8);
  // The hand at the middle of the canvas (640 by 480): a glass height
  // across, a half up, where a drop then is.
  const hand = `touched(${pane("drop(0.665, 0.5, 0.004, 0.0, 3)")}, 320.0, 240.0).wipe`;
  assert.equal(num(`length(${after("drop(0.665, 0.5, 0.004, 0.0, 3), drop(0.2, 0.5, 0.004, 0.0, 5)", hand)})`), 1);
});

test("rain: a running drop takes in the small drops in its way and leaves a clear trail", () => {
  const beads = Array.from({ length: 12 }, (_, i) => `drop(0.5, ${(0.5 + i * 0.02).toFixed(2)}, 0.003, 0.0, ${11 + i})`).join(", ");
  let p = pane(`drop(0.5, 0.78, 0.016, 0.004, 3), ${beads}`);
  for (let i = 0; i < 120; i++) p = `ticked(${p})`;
  // The beads below where it started are gone; what took them in is bigger.
  const left = `keep(${p}.drops, (d) => d.x > 0.47 and d.x < 0.53 and d.y > 0.48 and d.y < 0.75)`;
  assert.equal(num(`length(keep(${left}, (d) => d.size < 0.0035))`), 0);
});

test("rain: drops strike the glass steadily, none to five a tick, never in a burst", () => {
  const counts = value(`map(range(40), (i) => length(ticked(pane([], wipe(false, 0.0, 0.0), i · 7919 + 13, 0.0, 0)).drops))`).slice(1, -1).split(", ").map(Number);
  assert.ok(counts.every((n) => n >= 0 && n <= 5), counts.join(" "));
  // About 1.4 a tick (five chances of 0.28).
  const mean = counts.reduce((a, b) => a + b) / counts.length;
  assert.ok(mean > 0.8 && mean < 2.2, counts.join(" "));
});

test("rain: checked, its first frame the bright park through the glass, with drops on it", () => {
  const p = loadProgram(dir);
  const info = infer(p.code, p.pres.names, undefined, p.options);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const named = (n: string) => p.own.defs.find((d) => p.pres.names[d] === n)!;
  const r = makeRunner(p.code, info, { print: () => {} });
  const call = (f: string, ...xs: Value[]) => [...r.call(r.value(named(f)), ...xs)][0] as Value;
  // Two small pictures as sky.ts writes them: sky above, grass below.
  const picture = (w: number, h: number) => `P3\n${w} ${h}\n255\n` + Array.from({ length: w * h }, (_, i) => (i < (w * h) / 2 ? "150 190 240" : "90 160 60")).join("  ");
  const sky = call("ppm image", picture(8, 6) as unknown as Value), view = call("ppm image", picture(8, 6) as unknown as Value);
  const img = rasterize(call("frame of", r.value(named("start pane")), sky, view), 64, 48, evaluatorCall);
  let bright = 0, blue = 0, green = 0;
  for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) {
    const i = (y * 64 + x) * 4, [red, gr, bl] = img.rgba.slice(i, i + 3);
    if (red + gr + bl > 300) bright++;
    if (y < 20 && bl > red + 30) blue++;
    if (y > 28 && gr > bl + 30) green++;
  }
  assert.ok(bright > 64 * 48 * 0.5, `${bright} bright of ${64 * 48}`);
  assert.ok(blue > 64 * 20 * 0.6 && green > 64 * 19 * 0.6, `${blue} blue above, ${green} green below`);
});
