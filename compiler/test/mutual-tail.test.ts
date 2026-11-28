// C372 (GAPS.md game round 5, HA3): two functions calling each other last,
// one called only by the other, are one loop in compiled JavaScript. The
// hail bench's first `main` ticked through `lived` calling `logged` calling
// `lived`; each call kept a frame, so every tick's hail stayed reachable
// and the run ran out of memory. `pong`, called only by `ping`, is put in
// place (inline-small.ts inlineCalls), so `ping` calls itself last.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

test("two functions calling each other last are one loop when compiled (C372)", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "mutual-")), "pingpong");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "pong", kind: "function", params: ["n", "count"] });
  ask("define", { name: "ping", kind: "function", params: ["n", "count"] });
  ask("replace", { at: "ping", find: "□", text: "if n ≤ 0 then count else pong(n - 1, count + 1)" });
  ask("replace", { at: "pong", find: "□", text: "ping(n, if first(remainder(n, 2), else 0) = 0 then count else count - 1)" });
  ask("define", { name: "main", kind: "function", params: ["arguments"] });
  ask("replace", { at: "main", find: "□", text: 'print(show(ping(first(read whole number(item at(arguments, 0, "10")), else 10), 0)))' });
  const js = join(mkdtempSync(join(tmpdir(), "mutual-js-")), "p.mjs");
  const b = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8" });
  assert.equal(b.status, 0, b.stderr);
  const run = spawnSync(process.execPath, [lab, "run", dir, "10"], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const small = spawnSync(process.execPath, [js, "10"], { encoding: "utf8" });
  assert.equal(small.stdout, run.stdout);
  // Two million rounds: as calls they were driven as generators past a
  // depth, each round a frame; as a loop, a moment.
  const big = spawnSync(process.execPath, [js, "2000000"], { encoding: "utf8", timeout: 60000 });
  assert.equal(big.status, 0, big.stderr);
  assert.equal(big.stdout, "1000000\n");
  assert.doesNotMatch(readFileSync(js, "utf8"), /function\* f\d/, "none of the program's functions kept as a generator");
});
