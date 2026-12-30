// `ters allocations` (compiler/src/allocations.ts, cli/allocations.ts): the
// program run once with its allocations and copies counted, each said where
// and why. `nudge` replaces in `b`, which main prints again after, so its
// first replace copies `b`'s three items and the two after it write into
// that copy; `bump` is given an array nobody else holds and copies nothing.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../mcp/server.ts";
import { posts } from "../../compiler/gaps/related-posts.ts";

const ters = join(import.meta.dirname, "../cli/ters.ts");

test("a copy is counted and said with who still held the array, and a normal build counts nothing", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "allocations-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "fill", kind: "function", params: ["a", "x", "n"] });
  ask("replace", { at: "fill", find: "□", text: "if x < n then fill(push(a, x), x + 1.0, n) else a" });
  for (const [f, by] of [["bump", "1.0"], ["nudge", "10.0"]]) {
    ask("define", { name: f, kind: "function", params: ["a", "i"] });
    ask("replace", { at: f, find: "□", text: `if i < array length(a) then ${f}(replace in array(a, i, first(item at(a, i), else 0.0) + ${by}), i + 1) else a` });
  }
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: "b = fill(empty array(), 0.0, 3.0); □" });
  ask("replace", { at: "main", find: "□", text: "print(show(items of array(bump(fill(empty array(), 0.0, 4.0), 0)))); print(show(items of array(nudge(b, 0)))); print(show(items of array(b)))" });

  const r = spawnSync(process.execPath, [ters, "allocations", dir, "--all"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "[1, 2, 3, 4]\n[10, 11, 12]\n[0, 1, 2]\n", "the program's own output, as it is");
  const rows = r.stderr.split(/\n(?=  \d)/), copy = rows.filter((x) => /nudge replaces an item of Array Int/.test(x));
  assert.equal(copy.length, 1, r.stderr);
  assert.match(copy[0], /^  1 time, 3 items, /);
  assert.match(copy[0], /something else still held the array.*: main gives it to nudge and uses it again afterwards/);
  assert.ok(!/bump replaces/.test(r.stderr), "bump writes in place");
  assert.match(r.stderr, /; 1 of them an array copied, 3 items\./);

  // What a normal build writes has no counters.
  const out = join(dir, "..", "q"), made = spawnSync(process.execPath, [ters, "native", dir, "-o", out], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
  assert.equal(made.status, 0, made.stderr);
  assert.ok(!/lab__nt|LAB_NT_AT/.test(readFileSync(`${out}.c`, "utf8")));
});

// Hail's `pass` and `warmed` fold over the touches from an array of stones,
// each fold a loop that would still carry the array it started from, which
// nothing reads: dropped (compiler/src/unread-inputs.ts), so its first
// change goes into the array itself.
test("a loop doesn't hold the array it started from", () => {
  const hail = join(import.meta.dirname, "../../compiler/gaps/hail");
  const r = spawnSync(process.execPath, [ters, "allocations", hail, "--all", "40", "200"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!/starts a loop from it/.test(r.stderr), r.stderr);
  assert.ok(!r.stderr.split(/\n(?=  \d)/).some((x) => /array replace at replaces an item of Array Stone/.test(x) && /still held/.test(x)), r.stderr);
});

// Related-posts keeps the places of the posts under each tag in a Map: lists
// read by a loop over an array, once a tag of every post. Kept as arrays in
// the Map's table too, none is made an array where it is read, and the
// counts they are added to are written in place (I3006).
test("lists kept in a Map stay arrays, and a fold over one writes in place", () => {
  const dir = mkdtempSync(join(tmpdir(), "related-posts-"));
  writeFileSync(join(dir, "posts.json"), JSON.stringify(posts(60)));
  const r = spawnSync(process.execPath, [ters, "allocations", join(import.meta.dirname, "../../compiler/gaps/related-posts"), "--all", join(dir, "posts.json"), join(dir, "out.json")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /List is kept as array of List in .*placed under.*shared counts/);
  assert.ok(!/makes an array of a list: Array Int/.test(r.stderr), r.stderr);
  assert.ok(!/counted replaces an item/.test(r.stderr), r.stderr);
});
