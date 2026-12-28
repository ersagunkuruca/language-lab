// The kernels-* programs built native, timed as processes against the C and
// Blood versions of blood-benchmarks (KERNELS.md, GAPS.md "Blood's
// kernels"). Every program's output is checked against the C's first.
// Run: BLOOD_BENCHMARKS=<clone> node gaps/bench-kernels.ts [runs, 7]
// Needs clang; `blood` on the PATH, else its column is left out.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kernels } from "./kernels.ts";

const clone = process.env.BLOOD_BENCHMARKS;
if (!clone) throw new Error("set BLOOD_BENCHMARKS to a clone of https://github.com/anomalyco/blood-benchmarks");
const runs = Number(process.argv[2] ?? 7);
const dir = mkdtempSync(join(tmpdir(), "kernels-")), cli = join(import.meta.dirname, "../../ters/cli/ters.ts");
const theirs = join(dir, "theirs");
cpSync(join(clone, "benches/clbg-kernels"), theirs, { recursive: true });
const blood = spawnSync("blood", ["--version"]).status === 0;
const quiet = { stdio: "ignore" as const };
const big = 1 << 28;

type Run = { name: string; command: string[]; env?: Record<string, string> };
const timed = ({ command, env }: Run) => {
  const t = performance.now();
  execFileSync(command[0], command.slice(1), { cwd: dir, env: { ...process.env, ...env }, maxBuffer: big, stdio: ["ignore", "pipe", "inherit"] });
  return performance.now() - t;
};
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];

console.log(`| kernel | C | ${blood ? "Blood | " : ""}Ters, one core | Ters |\n|---|---|${blood ? "---|" : ""}---|---|`);
for (const k of kernels) {
  const n = String(k.n), c = join(dir, `${k.program}-c`), b = join(dir, `${k.program}-blood`), t = join(dir, `${k.program}-ters`);
  // -ffp-contract=off as blood-benchmarks builds the C whose bytes must agree.
  execFileSync("clang", ["-O3", "-march=x86-64-v3", "-ffp-contract=off", "-o", c, join(theirs, k.theirs, "c/main.c"), "-lm"], quiet);
  if (blood) {
    const at = join(theirs, k.theirs), entry = /entry: "([^"]+)"/.exec(readFileSync(join(at, "package.blood"), "utf8"))![1];
    execFileSync("blood", ["build", entry, "--release", "-o", b], { ...quiet, cwd: at, env: { ...process.env, BLOOD_CPU: "x86-64-v3" } });
  }
  execFileSync("node", [cli, "native", join(import.meta.dirname, `kernels-${k.program}`), "-o", t], quiet);
  const ours = [t, n, ...(k.file ? [join(dir, "out.pbm")] : [])];
  const said = execFileSync(ours[0], ours.slice(1), { maxBuffer: big });
  assert.deepEqual(k.file ? readFileSync(ours[2]) : said, execFileSync(c, [n], { maxBuffer: big }), `${k.program} answers as the C`);
  const ways: Run[] = [
    { name: "C", command: [c, n] }, ...(blood ? [{ name: "Blood", command: [b, n] }] : []),
    { name: "one core", command: ours, env: { TERS_WORKERS: "0" } }, { name: "Ters", command: ours },
  ];
  const took = ways.map(() => [] as number[]);
  // In turn, so a slow minute of the machine falls on all of them.
  for (let r = 0; r < runs; r++) ways.forEach((w, i) => took[i].push(timed(w)));
  console.log(`| ${k.program} ${n} | ${took.map((xs) => `${(median(xs) / 1000).toFixed(2)} s`).join(" | ")} |`);
}
