// The kernels-* programs built native, timed as processes against the C and
// Blood versions of blood-benchmarks (KERNELS.md, GAPS.md "Blood's
// kernels"), all on one core and then both languages on four, Blood's
// kernels changed to share their work (blood-parallel.ts). Every program's
// output is checked against the C's first.
// Run: BLOOD_BENCHMARKS=<clone> node gaps/bench-kernels.ts [runs, 7]
// Needs clang; `blood` on the PATH, else its column is left out.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parallel, shareWork } from "./blood-parallel.ts";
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

const seconds = (xs: number[] | undefined) => (xs ? `${(median(xs) / 1000).toFixed(2)} s` : "");

console.log("| kernel | C, one core | Blood, one core | Ters, one core | Blood, four cores | Ters, four cores |\n|---|---|---|---|---|---|");
for (const k of kernels) {
  const n = String(k.n), c = join(dir, `${k.program}-c`), b = join(dir, `${k.program}-blood`), p = `${b}-parallel`, t = join(dir, `${k.program}-ters`);
  const shares = blood && k.theirs in parallel;
  // -ffp-contract=off as blood-benchmarks builds the C whose bytes must agree.
  execFileSync("clang", ["-O3", "-march=x86-64-v3", "-ffp-contract=off", "-o", c, join(theirs, k.theirs, "c/main.c"), "-lm"], quiet);
  if (blood) {
    const at = join(theirs, k.theirs), entry = /entry: "([^"]+)"/.exec(readFileSync(join(at, "package.blood"), "utf8"))![1], source = join(at, "main.blood");
    const build = (out: string) => execFileSync("blood", ["build", entry, "--release", "-o", out], { stdio: ["ignore", "ignore", "inherit"], cwd: at, env: { ...process.env, BLOOD_CPU: "x86-64-v3" } });
    build(b);
    if (shares) { writeFileSync(source, shareWork(k.theirs, readFileSync(source, "utf8"))); build(p); }
  }
  execFileSync("node", [cli, "native", join(import.meta.dirname, `kernels-${k.program}`), "-o", t], quiet);
  const ours = [t, n, ...(k.file ? [join(dir, "out.pbm")] : [])];
  const right = execFileSync(c, [n], { maxBuffer: big }), four = { BLOOD_THREADS: "4", TERS_WORKERS: "3" };
  const said = execFileSync(ours[0], ours.slice(1), { maxBuffer: big });
  assert.deepEqual(k.file ? readFileSync(ours[2]) : said, right, `${k.program} answers as the C`);
  for (const x of [...(blood ? [b] : []), ...(shares ? [p] : [])]) assert.deepEqual(execFileSync(x, [n], { maxBuffer: big, env: { ...process.env, ...four } }), right, `${x} answers as the C`);
  const ways: (Run & { took: number[] })[] = [
    { name: "C", command: [c, n] }, ...(blood ? [{ name: "Blood", command: [b, n] }] : []), { name: "Ters", command: ours, env: { TERS_WORKERS: "0" } },
    ...(shares ? [{ name: "Blood, four", command: [p, n], env: four }] : []), { name: "Ters, four", command: ours, env: four },
  ].map((w) => ({ ...w, took: [] }));
  // In turn, so a slow minute of the machine falls on all of them.
  for (let r = 0; r < runs; r++) for (const w of r % 2 ? ways : [...ways].reverse()) w.took.push(timed(w));
  console.log(`| ${k.program} ${n} | ${["C", "Blood", "Ters", "Blood, four", "Ters, four"].map((name) => seconds(ways.find((w) => w.name === name)?.took)).join(" | ")} |`);
}
