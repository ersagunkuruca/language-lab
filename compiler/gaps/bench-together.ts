// together, race and simulated before effects step 4 writes one scheduler
// for them (docs/design/targets/EFFECTS-ONE-FORM-2026-12-11.md, "Steps"):
// each program compiled to JavaScript, WebAssembly (under node:wasi) and
// native C, run 3 times, the fastest wall time kept. Each piece of step 4
// is measured against these numbers.
// Run: node compiler/gaps/bench-together.ts   (needs $CC, default cc)

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const root = join(import.meta.dirname, "../.."), lab = join(root, "ters/cli/ters.ts");
const dir = mkdtempSync(join(tmpdir(), "bench-together-"));
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };
writeFileSync(join(dir, "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(process.argv[2])), wasiImports(w)));
`);

type Defs = [string, string[], string][];
// What each one stresses: the scheduler's cost a round (a loop of small
// togethers and races), and its cost as the branches grow (many branches
// parked on timers at once, simulated so no time passes).
const programs: [string, Defs, string][] = [
  ["together loop", [["loop", ["n", "acc"], "if n = 0 then acc else { xs = together([() => { t = start timer(0.0); await(t); 1 }, () => 2]); loop(n - 1, acc + length(xs)) }"]], "print(show(loop(20000, 0)))"],
  ["race loop", [["loop", ["n", "acc"], "if n = 0 then acc else { x = race([() => { t = start timer(1.0); await(t); 1 }, () => 2]); loop(n - 1, acc + x) }"]], "print(show(loop(20000, 0)))"],
  ["timers 200", [["branch", ["i"], "() => { await(timer(1.0 * i, i)); now() }"]], "print(show(length(simulated(1, () => together(map(range(200), (i) => branch(i)))))))"],
  ["timers 1000", [["branch", ["i"], "() => { await(timer(1.0 * i, i)); now() }"]], "print(show(length(simulated(1, () => together(map(range(1000), (i) => branch(i)))))))"],
  ["rounds 100x20", [["client", ["i", "k"], "if k = 0 then i else { await(timer(1.0 + 1.0 * remainder(i * 7 + k, 5), unit)); client(i, k - 1) }"]], "print(show(sum(simulated(1, () => together(map(range(100), (i) => () => client(i, 20)))))))"],
  ["rounds 400x20", [["client", ["i", "k"], "if k = 0 then i else { await(timer(1.0 + 1.0 * remainder(i * 7 + k, 5), unit)); client(i, k - 1) }"]], "print(show(sum(simulated(1, () => together(map(range(400), (i) => () => client(i, 20)))))))"],
];

const fastest = (cmd: string, args: string[]): { ms: number; out: string } => {
  let ms = Infinity, out = "";
  for (let i = 0; i < 3; i++) {
    const t = performance.now(), r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28 });
    ms = Math.min(ms, performance.now() - t);
    out = r.status === 0 ? r.stdout : `exit ${r.status}: ${r.stderr.slice(0, 120)}`;
  }
  return { ms, out };
};
const only = process.argv.slice(2);
const node0 = fastest(process.execPath, ["-e", ""]).ms;
console.log(`node start-up ${node0.toFixed(0)} ms (included in the JavaScript and WebAssembly times)`);
console.log("program          JavaScript   WebAssembly      native   same output");
for (const [name, defs, main] of programs) {
  if (only.length && !only.includes(name)) continue;
  const base = join(dir, name.replace(/\W+/g, "-")), src = join(base, "p");
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(src, "names.default.json"), "{}\n");
  const ask = (n: string, a: Record<string, unknown>) => { const r = call(n, a); if (r.error) throw new Error(`${name}: ${r.text}`); };
  ask("open", { path: src });
  for (const [n, ps] of defs) ask("define", { name: n, kind: "function", params: ps });
  for (const [n, , text] of defs) ask("replace", { at: n, find: "□", text });
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: main });
  const made = (how: string, out: string) => spawnSync(process.execPath, [lab, how, src, "-o", out], { encoding: "utf8", env }).status === 0;
  const js = made("compile", `${base}.mjs`) ? fastest(process.execPath, [`${base}.mjs`]) : null;
  const wasm = made("wasi", `${base}.wasm`) ? fastest(process.execPath, [join(dir, "run.cjs"), `${base}.wasm`]) : null;
  const nat = made("native", `${base}.bin`) ? fastest(`${base}.bin`, []) : null;
  const outs = [js, wasm, nat].filter((x) => x).map((x) => x!.out);
  const cell = (x: { ms: number; out: string } | null) => (!x ? "refused" : x.out.startsWith("exit") ? "fails" : `${x.ms.toFixed(0)} ms`).padStart(10);
  console.log(`${name.padEnd(16)} ${cell(js)}   ${cell(wasm)}   ${cell(nat)}   ${outs.every((o) => o === outs[0]) ? "yes" : "NO"}  ${outs[0]?.trim().slice(0, 40)}`);
}
