// A budget that runs out in a function that doesn't end by itself is passed
// on by those that only call it (I4009): natively and on WebAssembly `one
// more(x) = 1 + count(x)` had nowhere to pass it and stopped the program,
// where the evaluator and JavaScript give the fallback. Every target prints
// what the evaluator prints, with budgets that run out on the way, and at
// each step around the one that is enough.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
// Its answers worked out when run, not when compiled (bake.ts).
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1", NO_BAKE: "1" };

const FUNCTIONS: [string, string[], string][] = [
  ["count", ["x"], "if x < 1 then 0 else count(x - 1)"],
  ["one more", ["x"], "1 + count(x)"],
  ["two more", ["x"], "1 + one more(x)"],
  ["pair", ["x"], "if two more(x) > 1 then [x, one more(x)] else []"],
  ["each", ["xs"], "map(xs, one more)"],
  ["texts", ["x"], 'show(x) ++ "!" ++ show(one more(x))'],
  ["down", ["x", "kept"], "if one more(x) > 0 and x > 0 then down(x - 1, append([x], kept)) else kept"],
];
const within = (n: number, what: string, otherwise: string) => `print(show(first(with fuel(${n}, () => ${what}), else ${otherwise})))`;
const MAIN = [
  ...[1, 2, 5, 6, 7].flatMap((n) => [within(n, "one more(5.5)", "0 - 1"), within(n, "two more(5.5)", "0 - 1")]),
  ...[3, 9, 11, 12, 13].map((n) => within(n, "pair(5.5)", "[7]")),
  ...[3, 11, 12, 13].map((n) => within(n, "each([1, 9])", "[7]")),
  ...[3, 5, 6, 7].map((n) => within(n, "texts(5)", '"out"')),
  ...[3, 12, 19, 20, 21].map((n) => within(n, "down(4, [9])", "[7]")),
  "print(show(two more(3)))",
];

test("a budget running out one call down gives the fallback on every target (I4009)", () => {
  const out = mkdtempSync(join(tmpdir(), "fuel-passed-")), dir = join(out, "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  for (const [name, params] of [...FUNCTIONS, ["main", []] as const]) ask("define", { name, kind: "function", params });
  for (const [name, , text] of [...FUNCTIONS, ["main", [], MAIN.join("\n")] as const]) ask("replace", { at: name, find: "□", text });
  const run = (cmd: string, ...args: string[]) => { const r = spawnSync(cmd, args, { encoding: "utf8", env }); assert.equal(r.status, 0, `${args[1] ?? cmd}: ${r.signal ?? ""} ${r.stderr.slice(0, 500)}`); return r.stdout; };
  try {
    const want = run(process.execPath, lab, "run", dir, "--evaluator"), lines = want.trimEnd().split("\n");
    assert.equal(lines.length, MAIN.length);
    assert.deepEqual(lines.slice(0, 10), ["-1", "-1", "-1", "-1", "-1", "-1", "1", "2", "1", "2"]);
    run(process.execPath, lab, "compile", dir, "-o", join(out, "p.mjs"));
    assert.equal(run(process.execPath, join(out, "p.mjs")), want, "JavaScript");
    run(process.execPath, lab, "native", dir, "-o", join(out, "n"));
    assert.equal(run(join(out, "n")), want, "native");
    const wasm = join(out, "p.wasm");
    run(process.execPath, lab, "wasi", dir, "-o", wasm);
    writeFileSync(join(out, "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
    assert.equal(run(process.execPath, "--no-warnings", join(out, "run.cjs")), want, "WebAssembly");
  } finally { rmSync(out, { recursive: true, force: true }); }
});
