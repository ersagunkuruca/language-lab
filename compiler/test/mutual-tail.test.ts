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

// I5000: fannkuch as three functions each ending in a call to another. C's
// compiler makes such a call a jump only where the one called takes no more
// inputs on the stack than its caller was given: `turned orders` takes 8,
// `orders` 7, so each round kept a frame and 10 pancakes ran out of stack.
test("three functions calling each other last are one loop, natively too (I5000)", () => {
  const program = join(import.meta.dirname, "../gaps/kernels-fannkuch-calls"), to = mkdtempSync(join(tmpdir(), "chain-"));
  const want = "73196\nPfannkuchen(10) = 38\n";
  const exe = join(to, "native"), n = spawnSync(process.execPath, [lab, "native", program, "-o", exe], { encoding: "utf8" });
  assert.equal(n.status, 0, n.stderr);
  const ran = spawnSync(exe, ["10"], { encoding: "utf8", timeout: 60000 });
  assert.equal(ran.stdout, want, `${ran.signal ?? ""} ${ran.stderr}`);
  const js = join(to, "p.mjs"), b = spawnSync(process.execPath, [lab, "compile", program, "-o", js], { encoding: "utf8" });
  assert.equal(b.status, 0, b.stderr);
  assert.equal(spawnSync(process.execPath, [js, "10"], { encoding: "utf8", timeout: 60000 }).stdout, want);
  assert.doesNotMatch(readFileSync(js, "utf8"), /function\* f\d/, "none of the program's functions kept as a generator");
});

// I3000: one of them called from two places, so none can be put in place;
// taking other inputs in another order, which C's compiler makes no jump of;
// and one with a remainder that may have no answer, the other without.
test("functions calling each other last, one from two places, are one loop natively (I3000)", () => {
  const to = mkdtempSync(join(tmpdir(), "places-")), dir = join(to, "places");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "pong", kind: "function", params: ["left", "n", "right", "a", "b", "c", "d", "count"] });
  ask("define", { name: "ping", kind: "function", params: ["n", "count", "left", "right", "a", "b"] });
  ask("replace", { at: "ping", find: "□", text: 'if n ≤ 0 then left ++ right ++ show(count + a - b) else if first(remainder(n, 3), else 0) = 0 then pong(right, n - 1, left, b, a, n, 1, count) else pong(left, n - 1, right ++ "", a, b, 2, n, count)' });
  ask("replace", { at: "pong", find: "□", text: "ping(n - 1, count + c - d, right, left, a, b)" });
  ask("define", { name: "main", kind: "function", params: ["arguments"] });
  ask("replace", { at: "main", find: "□", text: 'print(ping(first(read whole number(item at(arguments, 0, "10")), else 10), 0, "x", "y" ++ "z", 1, 2))' });
  const exe = join(to, "native"), n = spawnSync(process.execPath, [lab, "native", dir, "-o", exe, "--keep"], { encoding: "utf8" });
  assert.equal(n.status, 0, n.stderr);
  assert.match(readFileSync(`${exe}.c`, "utf8"), /goto lab_again;/);
  for (const rounds of ["0", "9", "1000"]) {
    const run = spawnSync(process.execPath, [lab, "run", dir, rounds], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(spawnSync(exe, [rounds], { encoding: "utf8" }).stdout, run.stdout, rounds);
  }
  const big = spawnSync(exe, ["10000000"], { encoding: "utf8", timeout: 60000 });
  assert.equal(big.status, 0, `${big.signal ?? ""} ${big.stderr}`);
});
