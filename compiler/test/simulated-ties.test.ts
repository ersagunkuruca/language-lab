// The order simulated's tied actions wake in, with many of them (GR3): from
// sixteen actions on, compiled code keeps them in a tree by their moments
// (scalar.ts simBranches) in place of going over all at each step, and the
// seed's draw must pick the same one of those tied as the evaluator does.
// Each action says when it wakes, so a changed order changes the output:
// numbers of actions around sixteen and its doubles, several seeds, many
// tied and few, some waiting on the first of two timers, one inside
// another, races, and a state kept outside that each action changes.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };
const defs: [string, string[], string][] = [
  ["over", ["a", "b"], "if a < b then a else over(a - b, b)"],
  ["pause", ["ms"], "await(start timer(ms))"],
  // A few rounds of waiting, the waits of `ways` lengths, every seventh
  // action on the first of two timers.
  ["steps", ["k", "ways", "left"], "if left = 0 then k else { ms = as float64(over(k * 7 + left * 5, ways)); if remainder(k, 7) = 3 then { t = start timer(ms); u = start timer(ms); print(show(k) ++ \" took \" ++ show(await(any of([t, u])))) } else pause(ms); print(show(k) ++ \" at \" ++ show(now())); steps(k, ways, left - 1) }"],
  ["many", ["n", "ways"], "together(map(range(n), (k) => () => steps(k, ways, 1 + remainder(k, 3))))"],
  ["ties", ["seed", "n", "ways"], "print(show(simulated(seed, () => many(n, ways))))"],
  ["inside", ["seed", "n"], "print(show(simulated(seed, () => together(map(range(n), (k) => () => if remainder(k, 5) = 2 then sum(together(map(range(k), (j) => () => steps(100 * k + j, 2, 1)))) else steps(k, 2, 2))))))"],
  ["raced", ["seed", "n"], "print(show(simulated(seed, () => race(map(range(n), (k) => () => { pause(as float64(3 + remainder(k, 2))); print(show(k)); pause(1.0); k })))))"],
  ["bump", ["k"], "{ pause(as float64(k)); put state(remainder(get state() * 3 + k, 1000)); pause(1.0); k }"],
  ["counted", ["seed", "n"], "print(show(simulated(seed, () => with state(0, () => sum(together(map(range(n), (k) => () => bump(over(k, 3)))))))))"],
  ["sized", ["n"], "{ ties(1, n, 1); ties(2, n, 1); ties(1, n, 3); ties(9, n, 3); ties(5, n, 40); raced(1, n); raced(2, n) }"],
  ["both inside", ["n"], "{ inside(4, n); inside(3, n) }"],
];
// The state is a program of its own: one around a together anywhere makes
// every together ask the world for its next action, and no tree is used.
const programs: [string, string[], number][] = [
  ["{ sized(1); sized(15); sized(16); sized(17); sized(33); sized(70); both inside(8); both inside(16); both inside(21) }", ["bump", "counted"], 2000],
  ["{ counted(6, 3); counted(6, 20); counted(1, 40); ties(1, 33, 3) }", ["raced", "sized", "inside", "both inside"], 60],
];

for (const [main, without, lines] of programs) test(`tied actions wake in the evaluator's order on every target, however many (GR3)${without.includes("counted") ? "" : ", with a state around them"}`, () => {
  const dir = join(mkdtempSync(join(tmpdir(), "simulated-ties-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (tool: string, args: Record<string, unknown>) => { const r = call(tool, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  for (const [name, params, text] of [...defs, ["main", [], main] as (typeof defs)[number]].filter(([x]) => !without.includes(x))) { ask("define", { name, kind: "function", params }); ask("replace", { at: name, find: "□", text }); }
  const ran = (cmd: string, args: string[]) => { const r = spawnSync(cmd, args, { encoding: "utf8", env, maxBuffer: 1 << 28 }); assert.equal(r.status, 0, r.stderr.slice(0, 600)); return r.stdout; };
  const want = ran(process.execPath, [lab, "run", dir, "--evaluator"]);
  assert.ok(want.split("\n").length > lines, `${want.split("\n").length} lines`);
  const made = (kind: string) => { const out = join(dir, "..", `made.${kind}`); ran(process.execPath, [lab, kind, dir, "-o", out]); return out; };
  const native = made("native");
  assert.equal(/= \w*sim_pick_at\w*\(/.test(readFileSync(`${native}.c`, "utf8")), true, "the tree is in the program");
  assert.equal(ran(native, []), want, "native");
  const js = join(dir, "..", "made.mjs");
  ran(process.execPath, [lab, "compile", dir, "-o", js]);
  assert.equal(ran(process.execPath, [js]), want, "JavaScript");
  const wasm = made("wasi"), runner = join(dir, "..", "run.cjs");
  writeFileSync(runner, `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
  assert.equal(ran(process.execPath, [runner]), want, "WebAssembly");
});
