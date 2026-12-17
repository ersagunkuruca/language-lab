// The table in GAPS.md round 29: `node compiler/gaps/bench-marks.ts 10 100 1000`.
// Each way renders a made-up document of that many sections (marks.ts
// `document`, seed 1). The evaluator runs only on the first size. The
// core way runs on a worker (marks.ts says why) and its time is taken
// there. All the median of `RUNS` (default 3) after a warm-up.
import * as marks from "./marks.ts";
const w = await marks.ways();
const sizes = process.argv.slice(2).length ? process.argv.slice(2) : ["10", "100", "1000"];
const runs = Number(process.env.RUNS ?? 3);
const median = (f: () => unknown, taken?: () => number) => {
  const ms: number[] = []; let r: unknown;
  for (let i = 0; i < runs; i++) { const t = performance.now(); r = f(); ms.push(taken ? taken() : performance.now() - t); }
  ms.sort((a, b) => a - b);
  return { r, ms: ms[Math.floor(ms.length / 2)] };
};
for (const [i, size] of sizes.entries()) {
  const text = marks.document(Number(size), 1, true);
  const files = { "d.md": text }, args = ["d.md"];
  w.ideal(args, files);
  const ideal = median(() => w.ideal(args, files));
  console.log(`${size.padStart(6)} sections, ${text.split("\n").length} lines, ${text.length} characters`);
  for (const way of ["evaluator", "core", "ideal"] as const) {
    if (way === "evaluator" && i > 0) continue;
    if (way === "evaluator") { const t = performance.now(); const r = w.evaluator(args, files); print(way, { r, ms: performance.now() - t }); continue; }
    if (way === "core") { w.core(args, files); print(way, median(() => w.core(args, files), () => marks.coreMs)); continue; }
    print(way, ideal);
  }
  function print(way: string, r: { r: unknown; ms: number }) {
    const same = JSON.stringify(r.r) === JSON.stringify(ideal.r);
    console.log(`        ${way.padEnd(9)} ${r.ms.toFixed(2).padStart(10)} ms  ${(r.ms / ideal.ms).toFixed(1).padStart(7)}x${same ? "" : "  (prints differently)"}`);
  }
}
