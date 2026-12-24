// The table in GAPS.md round 30: `node compiler/gaps/bench-plotter.ts 32x8 128x24 512x64`.
// Each way draws a made-up scene (plotter.ts `scene`, seed 1) of that
// width and that many shapes, and writes its PNG into memory. The
// evaluator runs only on the first size. All run in this process, the
// median of `RUNS` (default 3) after a warm-up.
import { ways, scene } from "./plotter.ts";
const w = await ways();
const sizes = process.argv.slice(2).length ? process.argv.slice(2) : ["32x8", "128x24", "512x64"];
const runs = Number(process.env.RUNS ?? 3);
const median = (f: () => unknown) => {
  const ms: number[] = []; let r: unknown;
  for (let i = 0; i < runs; i++) { const t = performance.now(); r = f(); ms.push(performance.now() - t); }
  ms.sort((a, b) => a - b);
  return { r, ms: ms[Math.floor(ms.length / 2)] };
};
for (const [i, size] of sizes.entries()) {
  const [width, shapes] = size.split("x").map(Number);
  const files = { "scene.txt": scene(width, shapes) }, args = ["scene.txt", "out.png"];
  w.ideal(args, files);
  const ideal = median(() => w.ideal(args, files));
  for (const way of ["evaluator", "core", "ideal"] as const) {
    if (way === "evaluator" && i > 0) continue;
    if (way === "evaluator") { const t = performance.now(); const r = w.evaluator(args, files); print(way, { r, ms: performance.now() - t }); continue; }
    if (way !== "ideal") w[way](args, files);
    print(way, way === "ideal" ? ideal : median(() => w[way](args, files)));
  }
  function print(way: string, r: { r: unknown; ms: number }) {
    const same = JSON.stringify(r.r) === JSON.stringify(ideal.r);
    console.log(`${size.padStart(7)}  ${way.padEnd(9)} ${r.ms.toFixed(1).padStart(9)} ms  ${(r.ms / ideal.ms).toFixed(1).padStart(7)}x${same ? "" : "  (prints differently)"}`);
  }
}
