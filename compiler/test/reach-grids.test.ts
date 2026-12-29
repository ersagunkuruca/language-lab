// A list a map asks for its items within reach of each place, filed on a
// grid once before the map (reach-grids.ts, I5004): the same items in the
// same order as comparing every one, evaluated (no grid), in compiled
// JavaScript, in WebAssembly and in C. Places on a lattice, so many are exactly at an
// item's reach; reaches of 0 and below, places far outside, all the items
// in one spot, and numbers too big to square, which take no grid.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../../ters/mcp/session.ts";
import { skip } from "./c-harness.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), dir = mkdtempSync(join(tmpdir(), "reach-grids-"));

function program(name: string, defs: [string, string[] | null, string][], types: [string, string][]): string {
  const at = join(dir, name);
  mkdirSync(at);
  writeFileSync(join(at, "code.json"), '{"nodes": {}, "defs": []}\n');
  writeFileSync(join(at, "names.default.json"), "{}\n");
  const s = new Session(at);
  for (const [n, first] of types) s.define(n, "type", [], first);
  for (const [n, params] of defs) s.define(n, params ? "function" : "value", params ?? []);
  for (const [n, , body] of defs) s.replace(n, body, "□");
  s.save();
  return at;
}

// A number of the program's own making: number i of kind k, on a lattice.
const NUMBERS: [string, string[] | null, string][] = [
  ["mixed", ["i", "k", "n"], "first(remainder(i * i * 7 + i * k * 13 + k * 5, n), else 0)"],
  ["given", ["arguments", "i", "otherwise"], "first(read whole number(item at(arguments, i, \"\")), else otherwise)"],
];

test("a list asked for its items within reach is filed on a grid, by way of the definitions between, with the same answers", { skip }, () => {
  const at = program("dots", [
    ...NUMBERS,
    ["place", ["d"], "spot(d.across, d.up)"],
    // The dots by how wide they lie, how far each reaches, and how big
    // everything is.
    ["dots", ["n", "wide", "far", "size"], "map(range(n), (i) => dot(as float64(mixed(i, 1, wide)) * size, as float64(mixed(i, 2, wide)) * size, as float64(mixed(i, 3, far) - 1) * size, i))"],
    // Order is seen: each number is folded onto what came after it.
    ["seen", ["here", "ds"], "fold within reach(ds, place, (d) => d.reach, here); nil → 7; cons(d, more) with so far → first(remainder(so far * 31 + d.number, 1000003), else 0)"],
    ["asked", ["d", "ds", "size"], "seen(spot(d.across + size, d.up - size * 2), ds)"],
    // As a list, and with a place that is one number.
    ["counted", ["ds", "size"], "map(range(40), (i) => (here = as float64(i * 3 - 20) * size; length(within reach(ds, (d) => d.across, (d) => d.reach, here))))"],
    ["main", ["arguments"], "n = given(arguments, 0, 200); wide = given(arguments, 1, 30); far = given(arguments, 2, 6); size = first(read number(item at(arguments, 3, \"\")), else 1); ds = dots(n, wide, far, size); print(show(map(ds, (d) => asked(d, ds, size))) ++ show(counted(ds, size)))"],
  ], [["Spot", "spot(u: Float64, v: Float64)"], ["Dot", "dot(across: Float64, up: Float64, reach: Float64, number: Int)"]]);
  const exe = join(dir, "dots.exe"), env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1", TERS_REACH_DEBUG: "1" };
  const made = spawnSync(process.execPath, [ters, "native", at, "-o", exe], { encoding: "utf8", env });
  assert.equal(made.status, 0, made.stderr);
  assert.match(made.stderr, /^reach grids: 2$/m);
  const wasm = spawnSync(process.execPath, [ters, "wasi", at, "-o", join(dir, "dots.wasm")], { encoding: "utf8", env });
  assert.equal(wasm.status, 0, wasm.stderr);
  writeFileSync(join(dir, "w.mjs"), `import { readFileSync } from "node:fs"; import { WASI } from "node:wasi"; ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["dots", ...process.argv.slice(3)], returnOnExit: true });
w.start(new WebAssembly.Instance(await WebAssembly.compile(readFileSync(process.argv[2])), wasiImports(w)));`);
  for (const args of [["200", "30", "6", "1"], ["400", "200", "5", "0.1"], ["100", "1", "3", "1"], ["20", "30", "6", "1"], ["150", "40", "2", "1e-170"], ["150", "40", "4", "1e145"], ["150", "40", "4", "1e149"]]) {
    const run = (...how: string[]) => { const r = spawnSync(process.execPath, [ters, "run", ...how, at, ...args], { encoding: "utf8" }); return r.stdout || r.stderr; };
    const want = run("--evaluator");
    assert.match(want, /^\[\d+, /, args.join(" "));
    assert.equal(run(), want, `JavaScript, ${args.join(" ")}`);
    assert.equal(spawnSync(process.execPath, ["--no-warnings", join(dir, "w.mjs"), join(dir, "dots.wasm"), ...args], { encoding: "utf8" }).stdout, want, `WebAssembly, ${args.join(" ")}`);
    for (const workers of ["0", "3"]) assert.equal(spawnSync(exe, args, { encoding: "utf8", env: { ...process.env, TERS_WORKERS: workers } }).stdout, want, `C, ${args.join(" ")}, ${workers} workers`);
  }
});
