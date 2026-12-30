// related-posts built native, timed as a process against the C by hand
// (related-posts.ideal.c) and Blood's version of the benchmark, on one core
// and as each runs by itself. Every output is checked against the C's.
// Run: BLOOD_BENCHMARKS=<clone> node gaps/bench-related-posts.ts [posts, 5000] [runs, 5]
// Needs `blood` on the PATH and the clone for its column, else it's left out.

import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { posts } from "./related-posts.ts";

const n = Number(process.argv[2] ?? 5000), runs = Number(process.argv[3] ?? 5), clone = process.env.BLOOD_BENCHMARKS;
const dir = mkdtempSync(join(tmpdir(), "related-posts-")), here = import.meta.dirname, at = (name: string) => join(dir, name);
writeFileSync(at("posts.json"), JSON.stringify(posts(n)));
execFileSync("cc", ["-O2", "-o", at("c"), join(here, "related-posts.ideal.c")]);
execFileSync(process.execPath, [join(here, "../../ters/cli/ters.ts"), "native", join(here, "related-posts"), "-o", at("ters")], { stdio: "ignore" });
const blood = !!clone && spawnSync("blood", ["--version"]).status === 0;
if (blood) {
  cpSync(join(clone, "benches/related-post-gen/blood"), at("blood-src"), { recursive: true });
  execFileSync("blood", ["--db", at("blood-db"), "build", "--release", "related_post_gen.main", "-o", at("blood")], { cwd: at("blood-src"), env: { ...process.env, BLOOD_CPU: "x86-64-v3" }, stdio: "ignore" });
}
type Way = [name: string, command: string, args: string[], env?: Record<string, string>];
const ways: Way[] = [
  ["C by hand, one core", "c", []],
  ...(blood ? [["Blood, one core", "blood", ["--seq"]], ["Blood", "blood", []]] as Way[] : []),
  ["Ters, one core", "ters", [], { TERS_WORKERS: "0" }], ["Ters", "ters", []],
];
const times = new Map(ways.map(([w]) => [w, [] as number[]]));
let want = "";
for (let r = 0; r < runs; r++) for (const [name, command, args, env] of ways) {
  const t = performance.now();
  execFileSync(at(command), ["posts.json", "out.json", ...args], { cwd: dir, env: { ...process.env, ...env }, stdio: "ignore" });
  times.get(name)!.push(performance.now() - t);
  const out = readFileSync(at("out.json"), "utf8");
  want ||= out;
  if (out !== want) throw new Error(`${name} writes something else than the C`);
}
console.log(`| ${n} posts | time |\n|---|---|`);
for (const [name, ts] of times) console.log(`| ${name} | ${(ts.sort((a, b) => a - b)[ts.length >> 1] / 1000).toFixed(3)} s |`);
