// A number that can't be below 0 is asked whether it is finite only where a
// comparison with a small number leaves it open (I2007, late-checks.ts):
// mandelbrot's loop. The edges are the bound itself and its neighbours, and
// a sum that is infinite or NaN still stops, as in the evaluator.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

function both(defs: [name: string, params: string[], body: string][], main: string[]) {
  const dir = join(mkdtempSync(join(tmpdir(), "late-checks-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  for (const [name, params, body] of defs) {
    ask("define", { name, kind: "function", params });
    ask("replace", { at: name, find: "□", text: body });
  }
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: main.join("; ") });
  const ev = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8" });
  const exe = join(dir, "../exe");
  const made = spawnSync(process.execPath, [lab, "native", dir, "-o", exe], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
  assert.equal(made.status, 0, made.stderr);
  const r = spawnSync(exe, [], { encoding: "utf8" });
  return { ev, r, c: readFileSync(`${exe}.c`, "utf8") };
}

// Rounds until x² + y² is past 4, asked each way round.
const OVER: [string, string[], string] = ["over", ["x", "y", "n"], "if 4.0 < x * x + y * y then n else if n < 50 then over(x * x - y * y + 0.3, 2.0 * x * y + 0.5, n + 1) else 0 - 1"];
const UNDER: [string, string[], string] = ["under", ["x", "y", "n"], "if x * x + y * y < 4.0 then (if n < 50 then under(x * x - y * y + 0.3, 2.0 * x * y + 0.5, n + 1) else 0 - 1) else n"];
// Float64s: written numbers alone would be exact fractions, longer each round.
const at = (f: string, x: string, y: string) => `print(show(${f}(as float64(${x}), as float64(${y}), 0)))`;

test("the bound itself, its neighbours and far past it", () => {
  const xs = ["0.0", "2.0", "1.9999999999999998", "2.0000000000000004", "0.0 - 2.0", "3.0", "1000000.0"];
  const { ev, r, c } = both([OVER, UNDER], ["over", "under"].flatMap((f) => xs.flatMap((x) => [at(f, x, "0.0"), at(f, "0.1", x)])));
  assert.equal(ev.status, 0, ev.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, ev.stdout);
  assert.match(c, /< 4\.000000000000001\)/, "over asks its one question first");
});

for (const [what, x, y] of [["infinite", "BIG", "0.0"], ["NaN", "BIG * BIG - BIG * BIG", "1.0"]]) {
  for (const f of ["over", "under"]) {
    test(`a sum that is ${what} stops ${f}`, () => {
      const { ev, r } = both([OVER, UNDER], [`print("before")`, at(f, x.replaceAll("BIG", "as float64(10 ^ 200)"), y)]);
      assert.notEqual(ev.status, 0, ev.stdout);
      assert.notEqual(r.status, 0, r.stdout);
      assert.equal(r.stdout, ev.stdout);
    });
  }
}
