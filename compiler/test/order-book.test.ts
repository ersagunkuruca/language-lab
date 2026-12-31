// The order-book program (GAPS.md "Order book") built native, the C and the
// JavaScript by hand it's timed against, and the evaluator, all sent the
// same messages.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dir, skip } from "./c-harness.ts";

const gaps = join(import.meta.dirname, "../gaps"), cli = join(import.meta.dirname, "../../ters/cli/ters.ts"), program = join(gaps, "order-book");
const says = (command: string, ...args: string[]) => execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

test("order-book: the same reports native, evaluated and by hand", { skip }, () => {
  const exe = join(dir, "order-book"), byHand = join(dir, "order-book-c"), js = join(gaps, "order-book.ideal.js");
  says(process.execPath, cli, "native", program, "-o", exe);
  says("cc", "-O2", "-o", byHand, join(gaps, "order-book.ideal.c"));
  for (const n of ["0", "1", "50", "20000"]) {
    const want = says(byHand, n);
    assert.equal(says(exe, n), want);
    assert.equal(says(process.execPath, js, n), want);
  }
  assert.equal(says(process.execPath, cli, "run", "--evaluator", program, "50"), says(byHand, "50"));
  // A tree's size is said to be small wherever it's read (I2036), and only
  // written as it is. Freeing a node passes it over.
  const c = readFileSync(`${exe}.c`, "utf8");
  assert.match(c, /lab__small_size\(\(\(Map_tree_bin \*\)\w+\)->f0\)/);
  assert.deepEqual([...c.matchAll(/^.*(?<!lab__small_size\()\(\(Map_tree_bin \*\)\w+\)->f0(?! = ).*$/gm)].map((m) => m[0]), []);
  assert.equal(says(byHand, "200000"), "messages 200000, reports 272622, checksum 489619232, bid 100849 x 111, ask 100853 x 3");
});

// OB1: the orders alive and the two sides are Maps in a record that each
// message passes on, and nothing holds the older one.
test("order-book: its Maps are changed in place", () => {
  const out = join(dir, "order-book.mjs");
  says(process.execPath, cli, "compile", program, "-o", out);
  const text = readFileSync(out, "utf8");
  for (const change of ["put", "remove"]) {
    assert.match(text, new RegExp(`table\\.${change}Owned`));
    assert.doesNotMatch(text, new RegExp(`"table\\.${change}[."]`));
  }
});
