// A tuple as the view prints it, (a, b), reads back, and so does the
// library's and LANGUAGE.md's (x) ↦ body (I280, GAPS round 17 D4): depot
// had to write tuple(1, 2) and (s) => s.bikes.

import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Session } from "../mcp/session.ts";

test("(a, b) is a tuple and (x) ↦ body a function, as the view and the docs write them", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "tuple-read-")), "wc");
  cpSync(join(import.meta.dirname, "../examples/wc"), dir, { recursive: true });
  const s = new Session(dir);
  s.define("Stock", "type", [], "stock(bikes: Int, rentals: Int)");
  for (const [name, params, text] of [
    ["pair", ["n"], "(n, n + 1)"],
    ["nest", ["n"], "((n, 1), (2, n))"],
    ["twice", ["xs"], "map(xs, (x) ↦ x · 2)"],
    ["both", ["st"], "set((s) ↦ (s.bikes, s.rentals), st, (1, 2))"],
    ["grouped", ["n"], "(n + 1) · 2"],
  ] as const) {
    s.define(name, "function", [...params]);
    s.replace(/□#(\w+)/.exec(s.view(name))![1], text);
  }
  assert.match(s.view("pair"), /= \(n, n \+ 1\)/);
  assert.match(s.eval("pair(3)"), /^= \(3, 4\) :/m);
  assert.match(s.eval("nest(4)"), /^= \(\(4, 1\), \(2, 4\)\) :/m);
  assert.match(s.eval("twice([1, 2])"), /^= \[2, 4\] :/m);
  assert.match(s.eval("both(stock(5, 6))"), /^= stock\(1, 2\) : Stock$/m);
  assert.match(s.eval("grouped(1)"), /^= 4 :/m);
});

test("a pair taken apart in a case prints as a pair, (a, b), and reads back (I9028)", () => {
  // Ersagun 12-22: the pattern printed tuple(first, second) while the pair
  // built in the same case printed (first, second + 1).
  const dir = join(mkdtempSync(join(tmpdir(), "tuple-read-")), "wc");
  cpSync(join(import.meta.dirname, "../examples/wc"), dir, { recursive: true });
  const s = new Session(dir);
  s.define("bump", "function", ["p"]);
  s.replace(/□#(\w+)/.exec(s.view("bump"))![1], "match p\n  (a, b) → (a, b + 1)");
  assert.doesNotMatch(s.view("bump"), /tuple\(/);
  // One case only, so it's taken apart as a step: (a, b) = p.
  assert.match(s.view("bump"), /\(a#\w+, b#\w+\) = p\n\s*\(a, b \+ 1\)/);
  // As printed, it reads back.
  const body = /^(\w+) +\(a#/m.exec(s.view("bump"))![1];
  s.replace(body, "(a, b) = p\n(a, b + 1)");
  assert.match(s.view("bump"), /\(a#\w+, b#\w+\) = p/);
  assert.match(s.eval("bump((1, 2))"), /^= \(1, 3\) :/m);
});
