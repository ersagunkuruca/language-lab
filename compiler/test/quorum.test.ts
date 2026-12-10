// quorum (compiler/gaps/quorum), GAPS.md round 27's program: a replicated
// store whose clients read and write through quorums, run under
// simulated(seed, …) with together, within and timers, the replicas' stores
// and the counts in cells. The evaluator, the core IR's module and the
// hand-written ideal must print the same and exit the same way.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { folder, cluster, ways } from "../gaps/quorum.ts";

const w = await ways();
const all = (args: string[], files: Record<string, string>, slow = false) => {
  const want = w.ideal(args, files);
  for (const way of slow ? (["core"] as const) : (["evaluator", "core"] as const)) assert.deepEqual(w[way](args, files), want, way);
  return want;
};
const sample = readFileSync(join(folder, "cluster.txt"), "utf8");

test("quorum: the sample cluster", () => {
  const r = all(["c.txt", "7"], { "c.txt": sample });
  assert.equal(r.code, 0);
  assert.equal(r.out[0], "3 replicas, 3 clients, 11 ops; reads 2 and writes 2 of 3; timeout 40 ms, 2 retries, backoff 10 ms; seed 7");
  assert.equal(r.out[1], "42.34 alice put x = 1: ok, 2 of 3 answered, try 1");
  assert.ok(r.out.includes("53.30 bob get x: 1 (1 alice), 2 of 3 answered, try 1, 1 repaired"));
  assert.ok(r.out.includes("replicas agree: no, on x"));
  assert.match(r.out.at(-1)!, /^credits: quorums after Gifford \(1979\)/);
});

test("quorum: another seed is another order, the same seed the same", () => {
  const a = all(["c.txt", "1"], { "c.txt": sample }), b = all(["c.txt", "2"], { "c.txt": sample });
  assert.notDeepEqual(a.out.slice(1, 10), b.out.slice(1, 10));
  assert.deepEqual(w.core(["c.txt", "1"], { "c.txt": sample }), a);
});

test("quorum: made-up clusters, and a quorum of all five that the far replica never meets", () => {
  for (const seed of [1, 2]) all(["c", String(seed)], { c: cluster(3, 6, seed) });
  const r = all(["c", "3"], { c: cluster(3, 8, 3).replace("quorum 3 3", "quorum 5 5").replace("timeout 60", "timeout 25") });
  assert.equal(r.out.at(-3), "ops: 0 done, 18 failed, 36 tries again; messages: 270 sent, 16 lost; 0 repaired; stale reads: 0");
});

test("quorum: what goes wrong, and the exit codes", () => {
  assert.deepEqual(all([], {}), { out: [], err: ["usage: quorum cluster.txt seed"], code: 2 });
  assert.deepEqual(all(["nope", "1"], {}), { out: [], err: ["quorum: no such file or folder: nope"], code: 1 });
  const base = "replica a 5 0.1\nop x get k\n";
  assert.deepEqual(all(["c", "x"], { c: base }), { out: [], err: ["quorum: the seed is not a number: x"], code: 1 });
  const err = (text: string) => all(["c", "1"], { c: text }).err;
  assert.deepEqual(err(base + "replica a 3 0\n"), ["quorum: line 3: replica a again (first on line 1)"]);
  assert.deepEqual(err(base + "replica b 0 0\n"), ["quorum: line 3: a replica's time is above 0"]);
  assert.deepEqual(err(base + "replica b 3 1\n"), ["quorum: line 3: a replica's chance of loss is from 0 up to 1"]);
  assert.deepEqual(err(base + "timeout 4\ntimeout 5\n"), ["quorum: line 4: timeout again (first on line 3)"]);
  assert.deepEqual(err(base + "quorum 1 1\nquorum 1 1\n"), ["quorum: line 4: quorum again (first on line 3)"]);
  for (const q of ["quorum 0 1\n", "quorum 1 2\n"]) assert.deepEqual(err(base + q), ["quorum: line 3: reads and writes are from 1 to 1, the replicas there are"]);
  assert.deepEqual(err("op x get k\n"), ["quorum: the cluster has no replicas"]);
  assert.deepEqual(err("replica a 5 0.1\n"), ["quorum: the cluster has no ops"]);
  assert.deepEqual(err(base + "timeout soon\n"), ["quorum: line 3: not a number: soon"]);
  assert.deepEqual(err(base + "quorum 1 1.5\n"), ["quorum: line 3: not a whole number: 1.5"]);
  for (const bad of ["replica c 1\n", "op x put k\n", "op x drop k\n", "op\n", "retries\n", "  # not a comment\n"]) assert.deepEqual(err(base + bad), ["quorum: line 3: expected replica, quorum, timeout, retries, backoff or op"]);
});

test("quorum: 20 clients of 10 ops, from the core IR", () => {
  const r = all(["c", "1"], { c: cluster(20, 10) }, true);
  assert.equal(r.out[0], "5 replicas, 20 clients, 200 ops; reads 3 and writes 3 of 5; timeout 60 ms, 2 retries, backoff 10 ms; seed 1");
});
