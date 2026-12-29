// An overflow is carried to where it is used, and one nothing uses never
// stops (SPEC §3.3, L218), also where compiled code holds it in a type whose
// other cases are the f64s no Float64 is (scalar.ts `niches`). The evaluator,
// JavaScript, C and WebAssembly give the same.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { skip } from "./c-harness.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

// The lines each target prints, and the reason it stops with, if it does.
function targets(defs: [string, string[], string][], main: string): Record<string, string> {
  const top = mkdtempSync(join(tmpdir(), "carried-")), dir = join(top, "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  for (const [name, params, text] of [...defs, ["main", [], main] as [string, string[], string]]) {
    ask("define", { name, kind: "function", params });
    ask("replace", { at: name, find: "□", text });
  }
  // A compiled stop names the definition after its reason.
  const run = (...args: string[]) => { const r = spawnSync(args[0], args.slice(1), { encoding: "utf8", env }); return r.stdout + (r.status ? r.stderr.replace(/ \(in [^)]*\)$/m, "") : ""); };
  const build = (how: string, out: string) => { const r = spawnSync(process.execPath, [lab, how, dir, "-o", out], { encoding: "utf8", env }); assert.equal(r.status, 0, r.stderr); return out; };
  const host = join(top, "run.mjs");
  writeFileSync(host, `import { WASI } from "node:wasi"; import { readFileSync } from "node:fs";
const w = new WASI({ version: "preview1", args: ["out"], returnOnExit: true });
const { instance } = await WebAssembly.instantiate(readFileSync(process.argv[2]), w.getImportObject());
process.exitCode = w.start(instance);
`);
  return {
    evaluator: run(process.execPath, lab, "run", dir, "--evaluator"),
    JavaScript: run(process.execPath, build("compile", join(top, "out.mjs"))),
    C: run(build("native", join(top, "exe"))),
    WebAssembly: run(process.execPath, "--no-warnings", host, build("wasi", join(top, "out.wasm"))),
  };
}
const same = (got: Record<string, string>, wanted: string) => { for (const [t, text] of Object.entries(got)) assert.equal(text.trim(), wanted, t); };
const OVER = "the answer is too big for a Float64 (overflow)";

// `n` keeps each value from being worked out as the program is compiled.
test("an overflow in an Optional or an Extended stays that case (I2013)", { skip }, () => {
  const defs: [string, string[], string][] = [
    ["maybe", ["x", "n"], "if n < 1 then none else some(x * x - x * x)"],
    ["held", ["o"], "match o\n  none → 0\n  some(v) → 1"],
    ["bound", ["x", "n"], "if n < 1 then plus infinity else finite(x * x)"],
    ["side", ["o"], "match o\n  minus infinity → 0\n  finite(v) → 1\n  plus infinity → 2"],
  ];
  const big = "as float64(10 ^ 200)", two = "as float64(2)";
  same(targets(defs, [`held(maybe(${big}, 3))`, `held(maybe(${big}, 0))`, `maybe(${two}, 3)`, `side(bound(${big}, 3))`, `side(bound(${big}, 0))`, `side(bound(0.0 - ${big}, 3))`, `bound(${two}, 3)`, `maybe(${big}, 3)`].map((x) => `print(show(${x}))`).join("; ")),
    ["1", "0", "some(0)", "1", "2", "1", "4", OVER].join("\n"));
  // Used, it still stops.
  same(targets(defs, `print(show(bound(${big}, 3)))`), OVER);
});

// Each round adds one more to a sum: `unused` gives back only its count,
// `used` the sum.
test("an overflow divided by 0 or by another, or whose root or log is taken, stops only where it is used (I2014)", { skip }, () => {
  const ops = ["divided or(x * x, y, 1.0)", "first(sqrt(0.0 - x * x), else 1.0)", "first(log(0.0 - x * x), else 1.0)", "divided or(x * x, x * x, 1.0)"];
  const defs = ops.flatMap((o, i): [string, string[], string][] => [
    [`unused ${"abcd"[i]}`, ["x", "y", "n", "t"], `if n < 1 then n else unused ${"abcd"[i]}(x, y, n - 1, t * 0.5 + ${o})`],
    [`used ${"abcd"[i]}`, ["x", "y", "n", "t"], `if n < 1 then t else used ${"abcd"[i]}(x, y, n - 1, t * 0.5 + ${o})`],
  ]);
  const sum = (which: string, x: string) => `print(show(${which}(${x}, as float64(0), 3, as float64(1))))`;
  // With nothing overflowed each round adds 1: no answer, or 4 / 4.
  same(targets(defs, [..."abcd"].flatMap((c) => [sum(`unused ${c}`, "as float64(10 ^ 200)"), sum(`used ${c}`, "as float64(2)")]).join("; ")), Array(4).fill("0\n1.875").join("\n"));
  for (const c of "abcd") same(targets(defs, sum(`used ${c}`, "as float64(10 ^ 200)")), OVER);
});
