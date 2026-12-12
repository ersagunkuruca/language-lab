// Searches before effects step 2 moves them into the effects pass as
// handlers of Choice (docs/design/targets/EFFECTS-ONE-FORM-2026-12-11.md,
// "Steps"): each search-heavy example compiled to JavaScript, WebAssembly
// (under node:wasi) and native C, run 3 times, the fastest wall time kept.
// Each step of the move is measured against these numbers.
// Run: node compiler/gaps/bench-searches.ts   (needs $CC, default cc)

import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const root = join(import.meta.dirname, "../.."), lab = join(root, "ters/cli/ters.ts");
const dir = mkdtempSync(join(tmpdir(), "bench-searches-"));
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };
const examples = (process.argv.slice(2).length ? process.argv.slice(2) : ["queens-count", "queens-first", "divisors", "collatz"]);
writeFileSync(join(dir, "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(process.argv[2])), wasiImports(w)));
`);

const fastest = (cmd: string, args: string[]): { ms: number; out: string } => {
  let ms = Infinity, out = "";
  for (let i = 0; i < 3; i++) {
    const t = performance.now(), r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28 });
    ms = Math.min(ms, performance.now() - t);
    out = r.status === 0 ? r.stdout : `exit ${r.status}: ${r.stderr.slice(0, 200)}`;
  }
  return { ms, out };
};
const node0 = fastest(process.execPath, ["-e", ""]).ms;
console.log(`node start-up ${node0.toFixed(0)} ms (included in the JavaScript and WebAssembly times)`);
console.log("example        JavaScript   WebAssembly   native   same output");
for (const ex of examples) {
  const src = join(root, "ters/examples", ex), base = join(dir, ex);
  const made = (how: string, out: string) => spawnSync(process.execPath, [lab, how, src, "-o", out], { encoding: "utf8", env }).status === 0;
  const js = made("compile", `${base}.mjs`) ? fastest(process.execPath, [`${base}.mjs`]) : null;
  const wasm = made("wasi", `${base}.wasm`) ? fastest(process.execPath, [join(dir, "run.cjs"), `${base}.wasm`]) : null;
  const nat = made("native", `${base}.bin`) ? fastest(`${base}.bin`, []) : null;
  const outs = [js, wasm, nat].filter((x) => x).map((x) => x!.out);
  const cell = (x: { ms: number } | null) => (x ? `${x.ms.toFixed(0)} ms` : "refused").padStart(10);
  console.log(`${ex.padEnd(14)} ${cell(js)}   ${cell(wasm)}   ${cell(nat)}   ${outs.every((o) => o === outs[0]) ? "yes" : "NO"}`);
}
