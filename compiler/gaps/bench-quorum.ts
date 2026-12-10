// The table in GAPS.md round 27: `node compiler/gaps/bench-quorum.ts 4x10 20x50 100x100`.
// Each way runs the whole simulation on a made-up cluster of that many
// clients and ops each (quorum.ts `cluster`), seed 1. The evaluator runs
// only on the first size. All run in this process, the median of `RUNS`
// (default 3) after a warm-up.
import { ways, cluster } from "./quorum.ts";
const w = await ways();
const sizes = process.argv.slice(2).length ? process.argv.slice(2) : ["4x10", "20x50", "100x100"];
const runs = Number(process.env.RUNS ?? 3);
const median = (f: () => unknown) => {
  const ms: number[] = []; let r: unknown;
  for (let i = 0; i < runs; i++) { const t = performance.now(); r = f(); ms.push(performance.now() - t); }
  ms.sort((a, b) => a - b);
  return { r, ms: ms[Math.floor(ms.length / 2)] };
};
for (const [i, size] of sizes.entries()) {
  const [clients, ops] = size.split("x").map(Number);
  const files = { "cluster.txt": cluster(clients, ops) };
  const args = ["cluster.txt", "1"];
  w.ideal(args, files);
  const ideal = median(() => w.ideal(args, files));
  for (const way of ["evaluator", "core", "ideal"] as const) {
    if (way === "evaluator" && i > 0) continue;
    if (way === "evaluator") { const t = performance.now(); const r = w.evaluator(args, files); const ms = performance.now() - t; print(size, way, { r, ms }); continue; }
    if (way !== "ideal") w[way](args, files);
    print(size, way, way === "ideal" ? ideal : median(() => w[way](args, files)));
  }
  function print(size: string, way: string, r: { r: unknown; ms: number }) {
    const same = JSON.stringify(r.r) === JSON.stringify(ideal.r);
    console.log(`${size.padStart(6)}  ${way.padEnd(9)} ${r.ms.toFixed(1).padStart(9)} ms  ${(r.ms / ideal.ms).toFixed(1).padStart(7)}x${same ? "" : "  (prints differently)"}`);
  }
}
