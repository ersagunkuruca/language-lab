// first where, all pass and any pass called many times over, on workers
// (GR2): what sending a list costs is weighed against the units its search
// runs before one decides, and a site that gains nothing runs here from
// then on, its list walked no further than the item that decides. Whatever
// is chosen, the answer is the first item's in the list's order: early,
// late, none, at the last item, in a list of none; the first abort too.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const defs: [string, string[], string][] = [
  ["walk", ["n", "sum"], "if n < 1 then sum else walk(n - 1, remainder(sum * 31 + n, 1009))"],
  // The item at `at` decides; each item costs some steps first.
  ["hit", ["at", "x", "k"], "walk(200 + remainder(x, 50), 0) >= 0 and x = at + 1000 * remainder(k, 3)"],
  ["items", ["n", "k"], "map(range(n), (i) => i + 1000 * remainder(k, 3))"],
  ["found", ["n", "at", "k"], "first where(items(n, k), (x) => hit(at, x, k))"],
  ["bad", ["at", "stop", "x"], "if x = stop then abort(\"at \" ++ show(stop)) else walk(200 + remainder(x, 50), 0) >= 0 and x = at"],
  ["round of", ["n", "k"], "{ at = remainder(k * 37, n + 9); joined([show(found(n, at, k)), show(all pass(items(n, k), (x) => not hit(at, x, k))), show(any pass(items(n, k), (x) => hit(at, x, k))), show(attempt(() => any pass(items(n, 0), (x) => bad(at, remainder(k * 11, n), x))))], \" \") }"],
  ["main", [], "{ print(joined(map(range(300), (k) => round of(40, k)), \"\\n\")); print(joined(map(range(3), (k) => round of(9000, 240 * k + 5)), \"\\n\")); print(joined([show(found(0, 3, 0)), show(found(1, 0, 0)), show(found(9000, 8999, 2)), show(found(40, 39, 1))], \" \")) }"],
];

test("searches called many times give the first item's answer on workers, sent or not (GR2)", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "shared-searches-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (tool: string, args: Record<string, unknown>) => { const r = call(tool, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  for (const [name, params] of defs) ask("define", { name, kind: "function", params });
  for (const [name, , body] of defs) ask("replace", { at: name, find: "□", text: body });
  const out = join(dir, "..", "p.mjs"), made = spawnSync(process.execPath, [lab, "compile", dir, "-o", out], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
  assert.equal(made.status, 0, made.stderr);
  const run = (env: Record<string, string>) => { const r = spawnSync(process.execPath, [out], { encoding: "utf8", env: { ...process.env, ...env } }); assert.equal(r.status, 0, r.stderr); return r; };
  const alone = run({ TERS_WORKERS: "0" }).stdout;
  assert.equal(alone.trimEnd().split("\n").length, 304);
  assert.equal(run({ TERS_WORKERS: "3" }).stdout, alone);
  // Every search sent, whatever it costs.
  const sent = run({ TERS_WORKERS: "3", TERS_BRANCHES: "say,wait,send" });
  assert.equal(sent.stdout, alone);
  assert.match(sent.stderr, /branches on workers: \d+/);
  assert.equal(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8" }).stdout, alone);
});
