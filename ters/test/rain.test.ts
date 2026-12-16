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
  const two = "drop(0.5, 0.5, 0.004, 0.0, 3, 0.0, 0.5), drop(0.506, 0.5, 0.003, 0.0, 5, 0.0, 0.5)";
  const left = `keep(ticked(${pane(two)}).drops, (d) => d.y > 0.45 and d.y < 0.55 and d.x > 0.45 and d.x < 0.55)`;
  assert.equal(num(`length(${left})`), 1);
  const size = num(`‹item at›(map(${left}, (d) => d.size), 0, 0.0)`);
  assert.ok(Math.abs(size ** 3 - (0.004 ** 3 + 0.003 ** 3)) < 1e-12, `${size}`);
  const x = num(`‹item at›(map(${left}, (d) => d.x), 0, 0.0)`);
  assert.ok(x > 0.5 && x < 0.503, `${x}`);
  // Apart, both stay as they were.
  assert.equal(num(`length(${after("drop(0.5, 0.5, 0.004, 0.0, 3, 0.0, 0.5), drop(0.52, 0.5, 0.003, 0.0, 5, 0.0, 0.5)")})`), 2);
});

test("rain: a big drop runs down, a small one clings, and the hand wipes them away", () => {
  const big = "drop(0.3, 0.8, 0.016, 0.0, 3, 0.0, 0.5)", small = "drop(0.9, 0.8, 0.004, 0.0, 5, 0.0, 0.5)";
  let p = pane(`${big}, ${small}`);
  for (let i = 0; i < 45; i++) p = `ticked(${p})`;
  // Picked out by where they are: a running drop leaves small ones behind.
  const bigY = num(`‹item at›(map(keep(${p}.drops, (d) => d.x < 0.6 and d.size > 0.01), (d) => d.y), 0, 1.0)`);
  assert.ok(bigY < 0.75, `the big drop at ${bigY}`);
  assert.equal(num(`‹item at›(map(keep(${p}.drops, (d) => d.x > 0.8), (d) => d.y), 0, 0.0)`), 0.8);
  // The hand at the middle of the canvas (640 by 480): a glass height
  // across, a half up, where a drop then is.
  const hand = `touched(${pane("drop(0.665, 0.5, 0.004, 0.0, 3, 0.0, 0.5)")}, 320.0, 240.0).wipe`;
  assert.equal(num(`length(${after("drop(0.665, 0.5, 0.004, 0.0, 3, 0.0, 0.5), drop(0.2, 0.5, 0.004, 0.0, 5, 0.0, 0.5)", hand)})`), 1);
});

test("rain: a running drop takes in the small drops in its way, leaving only smaller ones of its own", () => {
  const beads = Array.from({ length: 12 }, (_, i) => `drop(0.5, ${(0.5 + i * 0.02).toFixed(2)}, 0.003, 0.0, ${11 + i}, 0.0, 0.5)`).join(", ");
  let p = pane(`drop(0.5, 0.78, 0.016, 0.004, 3, 0.0, 0.5), ${beads}`);
  for (let i = 0; i < 120; i++) p = `ticked(${p})`;
  // The beads below where it started are gone, taken in; what is left in
  // its trail is the few small drops it left behind.
  const left = `keep(${p}.drops, (d) => d.x > 0.45 and d.x < 0.55 and d.y > 0.48 and d.y < 0.75)`;
  assert.equal(num(`length(keep(${left}, (d) => d.size = 0.003))`), 0);
  assert.ok(num(`length(keep(${left}, (d) => d.size > 0.008))`) === 0, value(`map(${left}, (d) => d.size)`));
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
  // The park the program holds (sky.ts made it), read by the program itself.
  const sky = r.value(named("sky picture")), view = r.value(named("view picture"));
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

test("rain: however big a drop grows, it runs no faster than the top speed", () => {
  let p = pane("drop(0.5, 0.95, 0.05, 0.0, 3, 0.0, 0.5)");
  const speeds: number[] = [];
  for (let i = 0; i < 60; i++) { p = `ticked(${p})`; if (i % 20 === 19) speeds.push(num(`first(‹value of›(‹largest of›(map(${p}.drops, (d) => d.speed))), else 0.0)`)); }
  assert.ok(speeds.every((v) => v <= 0.008), speeds.join(" "));
  assert.ok(speeds[2] > 0.004, speeds.join(" "));
});

test("rain: a middling drop slides too, slowly, when its grip is loose", () => {
  let p = pane("drop(0.5, 0.8, 0.008, 0.0, 3, 0.0, 0.2)");
  for (let i = 0; i < 60; i++) p = `ticked(${p})`;
  const y = num(`‹item at›(map(keep(${p}.drops, (d) => d.size > 0.006), (d) => d.y), 0, 1.0)`);
  assert.ok(y < 0.79 && y > 0.6, `${y}`);
  // Held firmly, the same drop stays put.
  let q = pane("drop(0.5, 0.8, 0.007, 0.0, 3, 0.0, 1.0)");
  for (let i = 0; i < 30; i++) q = `ticked(${q})`;
  assert.equal(num(`‹item at›(map(${q}.drops, (d) => d.y), 0, 0.0)`), 0.8);
});

test("rain: a running drop leaves small drops behind, its water kept", () => {
  // Slid on its own, with nothing to merge with and no rain striking.
  let xs = "[drop(0.5, 0.95, 0.02, 0.006, 3, 0.0, 0.5)]";
  for (let i = 0; i < 40; i++) xs = `‹flat map›(${xs}, slid)`;
  const sizes = value(`map(${xs}, (d) => d.size)`).slice(1, -1).split(", ").map(Number);
  assert.ok(sizes.length >= 3, sizes.join(" "));
  assert.ok(sizes.slice(1).every((r) => r < 0.007), sizes.join(" "));
  const water = sizes.reduce((a, r) => a + r ** 3, 0);
  assert.ok(Math.abs(water - 0.02 ** 3) < 1e-12, `${water} for ${0.02 ** 3}`);
});

test("rain: a running drop sways toward a drop it takes in", () => {
  const p = pane("drop(0.5, 0.5, 0.016, 0.004, 3, 0.0, 0.5), drop(0.512, 0.497, 0.006, 0.0, 5, 0.0, 0.5)");
  const drift = num(`‹item at›(map(keep(ticked(${p}).drops, (d) => d.size > 0.01), (d) => d.drift), 0, 0.0)`);
  assert.ok(drift > 0.0001, `${drift}`);
});
