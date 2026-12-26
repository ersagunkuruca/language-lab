// Representation regret (I9047, the fourth outside review's measure): the
// plotter compiled with each way of storing a List the library has, held
// (as a .decisions file's `held` line holds it), against the chooser's own
// pick, timed on bench-plotter.ts's scenes. Regret is the chosen way's
// time over the fastest's; the gap is the fastest's over the hand JS's.
// A way the program can't be stored in is said and skipped.
// `node compiler/gaps/bench-regret.ts 32x8 128x24 256x32`, RUNS (default 3).
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { LIST } from "../../ters/src/lang/std.ts";
import { ways, scene, type Way } from "./plotter.ts";

const sizes = process.argv.slice(2).length ? process.argv.slice(2) : ["32x8", "128x24", "256x32"];
const runs = Number(process.env.RUNS ?? 3);
const median = (f: () => unknown) => {
  const ms: number[] = [];
  for (let i = 0; i < runs; i++) { const t = performance.now(); f(); ms.push(performance.now() - t); }
  return ms.sort((a, b) => a - b)[Math.floor(ms.length / 2)];
};
// Maps held as hash tables throughout, as the chooser picks them here.
const rows = [undefined, ...LIBRARY.reps.filter((r) => r.of === LIST).map((r) => r.name)];
const compiled: [string, Way][] = [];
let ideal: Way | undefined;
for (const row of rows) {
  try {
    const w = await ways(row ? new Map([[LIST, row], ["std.map", "hash table"]]) : undefined);
    compiled.push([row ?? "chosen", w.core]);
    ideal ??= w.ideal;
  } catch (e) { console.log(`${row}: not stored so here (${String(e).split("\n")[0].slice(0, 120)})`); }
}
for (const size of sizes) {
  const [width, shapes] = size.split("x").map(Number);
  const files = { "scene.txt": scene(width, shapes) }, args = ["scene.txt", "out.png"];
  const want = JSON.stringify(ideal!(args, files));
  const hand = median(() => ideal!(args, files));
  const times = compiled.map(([name, way]) => {
    const same = JSON.stringify(way(args, files)) === want;
    return { name, ms: median(() => way(args, files)), same };
  });
  const best = Math.min(...times.filter((t) => t.same).map((t) => t.ms)), chosen = times.find((t) => t.name === "chosen")!;
  for (const t of times) console.log(`${size.padStart(7)}  ${t.name.padEnd(16)} ${t.ms.toFixed(1).padStart(9)} ms  ${(t.ms / hand).toFixed(2).padStart(6)}x hand${t.same ? "" : "  (writes differently)"}`);
  console.log(`${size.padStart(7)}  hand JS          ${hand.toFixed(1).padStart(9)} ms   regret ${(chosen.ms / best).toFixed(2)}x, gap ${(best / hand).toFixed(2)}x`);
}
