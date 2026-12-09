// find(text, part) gives every position where part starts (Ersagun
// 2026-12-09, as LIBRARY.md says), overlapping ones and the end for an
// empty part too, in characters. Every backend gave only the first.
// A find whose first answer alone is taken (first, contains text) is the
// first position, found without listing the rest.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { base, baseNames } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { runMain } from "../../ters/src/lang/run.ts";
import { S, SHOW_ANY, TEXT_OPS } from "../../ters/src/lang/std.ts";
import { lowerScalar } from "../src/scalar.ts";
import { emitC } from "../src/c.ts";
import { emitWasm, runMain as runWasm } from "../src/wasm.ts";
import { compiledDefs } from "../src/core-js.ts";
import { compile, skip } from "./c-harness.ts";
import { allEvery, countEvery, FAIL, firstOf } from "../src/core-rt.ts";

const want = ["[1, 3, 5]", "[0, 1]", "[0, 1, 2]", "[2, 4]", "[]", "2", "-1"];
const program = () => {
  const k = new Lang();
  const all = (t: string, p: string) => k.call(S.print, k.call(SHOW_ANY, k.call(S.all, k.thunk(() => k.call(TEXT_OPS.find, k.lit(t), k.lit(p))))));
  const first = (t: string, p: string) => k.call(S.print, k.call(SHOW_ANY, k.call(S.first, k.thunk(() => k.call(TEXT_OPS.find, k.lit(t), k.lit(p))), k.thunk(() => k.int(-1)))));
  const main = k.def("main");
  k.define(main, k.thunk(() => k.seq(all("banana", "a"), all("aaa", "aa"), all("ab", ""), all("x😀a😀a", "a"), all("abc", "z"), first("banana", "n"), first("banana", "z"))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  return { code, info, names, main };
};

test("the evaluator: find gives every position", () => {
  const { code, info, names, main } = program();
  const got: string[] = [];
  runMain(code, info, main, { print: (l) => got.push(l), names });
  assert.deepEqual(got, want);
});

test("JavaScript: find gives every position", () => {
  const { code, info, names } = program();
  const got: string[] = [];
  compiledDefs(code, info, names, ["main"], { print: (l: string) => got.push(l) } as never).main();
  assert.deepEqual(got, want);
});

const lowered = () => {
  const { code, info, names, main } = program();
  const l = lowerScalar(code, info, names, [main], { data: true, releases: true, handlers: true });
  assert.deepEqual([...l.refused.values()], []);
  return { l, main };
};

test("C: find gives every position", { skip }, () => {
  const { l, main } = lowered();
  const r = spawnSync(compile(emitC(l, { main }).c), [], { timeout: 20000 });
  assert.equal(r.status, 0, r.stderr.toString());
  assert.deepEqual(r.stdout.toString().split("\n").filter((x) => x), want);
});

test("WebAssembly: find gives every position", async () => {
  const { l } = lowered();
  const got: string[] = [];
  const st = await runWasm(l, emitWasm(l), "main", [], { print: (x: string) => got.push(x) } as never);
  assert.equal(st, 0);
  assert.deepEqual(got, want);
});

// A page's handler runs a first of a search with several answers on the
// page's search runner (searchAway); a call failing before its first
// choice threw FAIL past the default (board's quick add, `take word`).
test("a search failing before its first choice has no answers, on the search runner", () => {
  const failing = { code: () => { throw FAIL; } };
  assert.deepEqual(firstOf(failing), []);
  assert.equal(countEvery(failing), 0);
  assert.deepEqual(allEvery(failing), []);
});
