// satchel on every target, each run a process of its own with one worker:
// pack, then check what was packed, of made-up data (satchel.ts `data`).
// Every way must write the same archive and print the same. The tables in
// GAPS.md round 31: node compiler/gaps/bench-satchel.ts [sizes, 100000,1000000] [runs, 3]
// The evaluator takes 10,000 bytes, by itself first.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { wasiImportsSource } from "../src/wasi-imports.ts";
import { data, type Kind } from "./satchel.ts";

const sizes = (process.argv[2] ?? "100000,1000000").split(",").map(Number), runs = Number(process.argv[3] ?? 3);
const dir = mkdtempSync(join(tmpdir(), "satchel-")), at = (n: string) => join(dir, n), node = process.execPath;
const cli = join(import.meta.dirname, "../../ters/cli/ters.ts"), program = join(import.meta.dirname, "satchel");
for (const [command, to] of [["native", "ters"], ["compile", "ters.mjs"], ["wasi", "ters.wasm"]]) execFileSync(node, [cli, command, program, "-o", at(to)], { stdio: "ignore" });
writeFileSync(at("run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["satchel", ...process.argv.slice(3)], preopens: { ".": "." }, returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(process.argv[2])), wasiImports(w)));
`);
const ways: [string, string, string[]][] = [
  ["JavaScript by hand", node, [join(import.meta.dirname, "satchel.ideal.js")]],
  ["Ters native", at("ters"), []],
  ["Ters in JavaScript", node, [at("ters.mjs")]],
  ["Ters in WebAssembly", node, ["--no-warnings", at("run.cjs"), at("ters.wasm")]],
];
const evaluator: (typeof ways)[number] = ["evaluator", node, [cli, "run", "--evaluator", program]];
const run = ([name, command, args]: (typeof ways)[number], more: string[]) => {
  const t = performance.now(), r = spawnSync(command, [...args, ...more], { cwd: dir, encoding: "utf8", env: { ...process.env, TERS_WORKERS: "0" } });
  if (r.status !== 0) throw new Error(`${name} exits with ${r.status}: ${r.stderr}`);
  return { ms: performance.now() - t, out: r.stdout };
};
const measure = (kind: Kind, size: number, ways: [string, string, string[]][], runs: number) => {
  writeFileSync(at("d"), data(kind, size));
  const want: string[] = [], took = ways.map(() => ({ pack: [] as number[], check: [] as number[] }));
  for (let r = 0; r < runs; r++) for (const [i, way] of ways.entries()) for (const command of ["pack", "check"] as const) {
    const { ms, out } = run(way, command === "pack" ? ["pack", "z", "d"] : ["check", "z"]);
    took[i][command].push(ms);
    const got = out + (command === "pack" ? readFileSync(at("z")).toString("hex") : ""), k = command === "pack" ? 0 : 1;
    want[k] ??= got;
    if (got !== want[k]) throw new Error(`${way[0]}: ${command} differs`);
  }
  const mid = (xs: number[]) => (xs.sort((a, b) => a - b)[xs.length >> 1] / 1000).toFixed(2) + " s";
  console.log(`\n${kind}, ${size} bytes:${want[0].split("\n")[0].replace(/^ *d:/, "")}\n\n| | pack | check |\n|---|---|---|`);
  for (const [i, [name]] of ways.entries()) console.log(`| ${name} | ${mid(took[i].pack)} | ${mid(took[i].check)} |`);
};
measure("text", 10000, [ways[0], evaluator], 1);
for (const size of sizes) for (const kind of ["text", "mixed"] as const) measure(kind, size, ways, runs);
rmSync(dir, { recursive: true });
