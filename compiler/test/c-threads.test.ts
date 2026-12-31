// (The example programs on threads are in c-threads-examples.test.ts.)
// A map whose function only computes, and a together whose actions only
// compute (C201), on threads in C (L101, c.ts
// `par:map`): the items share out once they have taken a millisecond, the
// function and the items marked shared so their counts change atomically,
// and the map gives what the evaluator gives: the same array, and the
// same abort, the one the library's map meets first running its items
// from the last.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { base, baseNames, checkOptions } from "../../ters/src/lang/load.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { runMain } from "../../ters/src/lang/run.ts";
import { ABORT_OP, CONS, INT_OPS, NIL, S, SHOW_ANY } from "../../ters/src/lang/std.ts";
import type { Id } from "../../ters/src/model.ts";
import { B } from "../../ters/src/prelude.ts";
import { INT } from "../../ters/src/lang/types.ts";
import { withLibraryRepresentations } from "../../ters/src/lang/library-reps.ts";
import { lowerScalar } from "../src/scalar.ts";
import { emitC } from "../src/c.ts";
import { compile, raced, skip } from "./c-harness.ts";

const lib = (name: string) => LIBRARY.code.defs.find((d) => LIBRARY.names[d] === name)!;

// Work for an item or an action: a sum over 10000 big Ints.
const work = (k: Lang, x: Id, big: Id) => k.call(lib("sum"), k.call(lib("map"), k.call(INT_OPS.range, k.int(10000)), k.fn(["j"], (j) => k.call(INT_OPS.add, k.call(INT_OPS.mul, j, x), big))));
const L = (name: string) => LIBRARY.modules[0].exports.find((d) => LIBRARY.names[d] === name)!;

// main prints the map of `item` over 0 to n - 1, a list kept as an array
// (`array map`); `item` is given the item, a big Int and a list that
// every item reads (both shared between the threads), and some work.
// With `keep`, the keep of `item` as its test (C202).
function program(n: number, item: (k: Lang, x: Id, big: Id, list: Id, work: Id) => Id, by = "map") {
  return built(/lab_par_map_0\(/, true, (k) => k.let("big", k.call(INT_OPS.mul, k.int(1n << 40n), k.int(1n << 40n)), (big) =>
    k.let("list", k.call(INT_OPS.range, k.int(50)), (list) =>
      k.let("ys", k.call(lib(by), k.call(INT_OPS.range, k.int(n)), k.fn(["x"], (x) => item(k, x, big, list, work(k, x, big)))), (ys) =>
        // Read by position too, so the list is kept as an array (C30).
        k.seq(k.call(S.print, k.call(SHOW_ANY, k.call(L("item at"), ys, k.int(1), k.int(-1)))), k.call(S.print, k.call(SHOW_ANY, ys)))))));
}

// main prints a together of n actions, each `action` of its number, the
// big Int and some work.
function togetherProgram(n: number, action: (k: Lang, i: number, big: Id, work: Id) => Id) {
  return built(/lab_par_together_0\(/, false, (k) => k.let("big", k.call(INT_OPS.mul, k.int(1n << 40n), k.int(1n << 40n)), (big) =>
    k.call(S.print, k.call(SHOW_ANY, k.call(lib("together"), k.list(...Array.from({ length: n }, (_, i) => k.thunk(() => action(k, i, big, work(k, k.int(i + 1), big))))))))));
}

// The program checked, run by the evaluator and built as C with threads;
// `run` gives what it printed, or its abort, and how many items or
// actions ran on other threads.
function built(marker: RegExp, arrays: boolean, body: (k: Lang) => Id, also = marker) {
  const k = new Lang(LIBRARY.code), main = k.def("main");
  k.define(main, k.thunk(() => body(k)));
  const code0 = base(k.code), names0 = baseNames(k.names), info0 = infer(code0, names0, undefined, checkOptions);
  assert.deepEqual(info0.errors.map((e) => e.message), []);
  // The list as an array (C30): the map is the array's.
  const r = arrays ? withLibraryRepresentations(code0, info0, names0, main, [main]) : null;
  if (r) assert.deepEqual(r.chosen, ["List as array of List"]);
  const code = r?.code ?? code0, names = r?.names ?? names0, info = r ? infer(code, names, undefined, { ...checkOptions, insiders: [...checkOptions.insiders!, ...r.insiders] }) : info0;
  let evaluator = "";
  try { runMain(code, info, main, { print: (l) => { evaluator += `${l}\n`; }, names }); } catch (e) { evaluator = `aborted ${(e as { reason?: unknown }).reason}`; }
  const l = lowerScalar(code, info, names, [main], { data: true, releases: true, handlers: true, threads: true });
  assert.deepEqual([...l.refused.values()], []);
  const c = emitC(l, { main }).c;
  assert.match(c, marker);
  assert.match(c, also);
  const exe = compile(c);
  const once = (workers: string) => {
    const r = spawnSync(exe, [], { env: { ...process.env, TERS_WORKERS: workers, TERS_BRANCHES: "say" } });
    const err = r.stderr.toString();
    return { out: r.status ? `aborted ${err.split("\n").filter((x) => x && !x.startsWith("items on threads"))[0]}` : r.stdout.toString(), threads: Number(/items on threads: (\d+)/.exec(err)?.[1] ?? 0) };
  };
  // The thread that shares the items runs them too (lab_pool_run), so on
  // a loaded machine it may take them all before a worker wakes: a run
  // with workers is tried again, up to 8 times, till one item ran on
  // another thread, each try giving the same answer.
  const run = (workers: string) => {
    let r = once(workers);
    for (let k = 1; k < 8 && workers !== "0" && r.threads === 0; k++) {
      const again = once(workers);
      assert.equal(again.out, r.out, "a run tried again gave another answer");
      r = again;
    }
    return r;
  };
  return { evaluator, run, raced: () => raced(c) };
}

test("a map's items run on threads, sharing a big Int and a list, and give the evaluator's array (L101)", { skip }, () => {
  const p = program(12, (k, x, big, list, work) => k.call(INT_OPS.add, k.call(INT_OPS.add, work, k.call(lib("sum"), list)), x));
  assert.match(p.evaluator, /^\d+\n\[/);
  const many = p.run("3"), one = p.run("0");
  assert.equal(many.out, p.evaluator);
  assert.equal(one.out, p.evaluator);
  assert.ok(many.threads > 0, "no item ran on another thread");
  assert.equal(one.threads, 0);
});

// Every item's answer is the big Int the items share (C266): the map is
// frozen while the threads run, so no count of it is taken there; each
// answer's is taken after, and the array printed is the evaluator's.
test("a map whose answers keep what its items share, on threads, counts it once they are done (C266)", { skip }, () => {
  const p = program(12, (k, x, big, list, work) => k.if(k.call(INT_OPS.less, k.call(INT_OPS.add, k.call(INT_OPS.mul, work, k.int(0)), x), k.int(100)), k.call(INT_OPS.add, k.call(INT_OPS.mul, k.call(lib("sum"), list), k.int(0)), big), x));
  assert.match(p.evaluator, /^1208925819614629174706176\n\[1208925819614629174706176, /);
  const many = p.run("3");
  assert.equal(many.out, p.evaluator);
  assert.ok(many.threads > 0, "no item ran on another thread");
  assert.equal(p.run("0").out, p.evaluator);
});

// A map of Float64s: its items hold no counts, so none is marked shared
// (it was `undefined_share`, which didn't link: a search's map of
// queens' columns).
test("a map of an array of Float64s runs on threads, the evaluator's array", { skip }, () => {
  const p = built(/lab_par_map_\d\(/, true, (k) => k.let("xs", k.call(lib("map"), k.call(INT_OPS.range, k.int(12)), k.fn(["i"], (i) => k.call(INT_OPS.toNumber, i))), (xs) =>
    k.let("ys", k.call(lib("map"), xs, k.fn(["x"], (x) => k.call(B.add, x, k.call(INT_OPS.toNumber, work(k, k.int(3), k.int(1)))))), (ys) =>
      k.seq(k.call(S.print, k.call(SHOW_ANY, k.call(L("item at"), ys, k.int(1), k.lit(-1)))), k.call(S.print, k.call(SHOW_ANY, ys))))));
  assert.match(p.evaluator, /^\d+\n\[/);
  assert.equal(p.run("3").out, p.evaluator);
  assert.equal(p.run("0").out, p.evaluator);
});

// Items 8 to 11 abort, on other threads, after the first ones have
// started them: the map's abort is item 8's, which in order is met first
// (a map runs its function on the items in order, C408).
test("a map whose items abort on other threads aborts as in order: at the first item that does (L101)", { skip }, () => {
  const p = program(12, (k, x, _big, _list, work) => k.if(k.call(INT_OPS.less, k.int(7), k.call(INT_OPS.add, k.call(INT_OPS.mul, work, k.int(0)), x)), k.call(ABORT_OP, k.call(SHOW_ANY, x)), x));
  assert.equal(p.evaluator, "aborted 8");
  const many = p.run("3");
  assert.equal(many.out, p.evaluator);
  assert.ok(many.threads > 0, "no item ran on another thread");
  assert.equal(p.run("0").out, p.evaluator);
});

// Even items pass, worked out with the work: the keep's array is the
// evaluator's, the items that passed in order.
test("a keep's tests run on threads, and it gives the evaluator's array of the items that passed (C202)", { skip }, () => {
  const even = (k: Lang, x: Id, work: Id) => k.call(S.equal, k.call(INT_OPS.bitAnd, k.call(INT_OPS.add, k.call(INT_OPS.mul, work, k.int(0)), x), k.int(1)), k.int(0));
  const p = program(13, (k, x, _big, _list, work) => even(k, x, work), "keep");
  assert.equal(p.evaluator, "2\n[0, 2, 4, 6, 8, 10, 12]\n");
  const many = p.run("3");
  assert.equal(many.out, p.evaluator);
  assert.ok(many.threads > 0, "no item ran on another thread");
  assert.equal(p.run("0").out, p.evaluator);
  // The library's keep tests its items from the first: one whose tests
  // abort on threads aborts at the first item that does, as in order.
  const aborts = program(12, (k, x, _big, _list, work) => k.if(k.call(INT_OPS.less, x, k.int(4)), k.call(ABORT_OP, k.call(SHOW_ANY, x)), even(k, x, work)), "keep");
  assert.equal(aborts.evaluator, "aborted 0");
  assert.equal(aborts.run("3").out, aborts.evaluator);
  assert.equal(aborts.run("0").out, aborts.evaluator);
});

// main prints all pass's or any pass's answer over 0 to n - 1, a list kept
// as an array (read by position too), with `test` given each and work.
function tested(n: number, by: "all pass" | "any pass" | "first where", test: (k: Lang, x: Id, work: Id) => Id) {
  return built(/lab_par_map_0\(/, true, (k) => k.let("big", k.call(INT_OPS.mul, k.int(1n << 40n), k.int(1n << 40n)), (big) =>
    k.let("xs", k.call(INT_OPS.range, k.int(n)), (xs) =>
      k.seq(k.call(S.print, k.call(SHOW_ANY, k.call(L("item at"), xs, k.int(1), k.int(-1)))),
        k.call(S.print, k.call(SHOW_ANY, k.call(lib(by), xs, k.fn(["x"], (x) => test(k, x, work(k, x, big))))))))));
}

// The first test that decides is the answer, and an abort before it the
// abort; one past it never counts, as in order, where it isn't run.
test("all pass, any pass and first where run their tests on threads, answering by the first that decides, as in order (C202)", { skip }, () => {
  const below = (k: Lang, x: Id, work: Id, m: number) => k.call(INT_OPS.less, k.call(INT_OPS.add, k.call(INT_OPS.mul, work, k.int(0)), x), k.int(m));
  const cases: [string, ReturnType<typeof tested>][] = [
    ["1\nfalse\n", tested(12, "all pass", (k, x, work) => k.if(k.call(INT_OPS.less, k.int(8), x), k.call(ABORT_OP, k.call(SHOW_ANY, x)), below(k, x, work, 7)))],
    ["1\ntrue\n", tested(12, "all pass", (k, x, work) => below(k, x, work, 100))],
    ["1\ntrue\n", tested(12, "any pass", (k, x, work) => k.if(k.call(INT_OPS.less, k.int(8), x), k.call(ABORT_OP, k.call(SHOW_ANY, x)), k.call(S.not, below(k, x, work, 5))))],
    ["aborted 3", tested(12, "any pass", (k, x, work) => k.if(k.call(S.equal, x, k.int(3)), k.call(ABORT_OP, k.call(SHOW_ANY, x)), k.call(S.not, below(k, x, work, 7))))],
    // first where (C202c): the first item that passes.
    ["1\nsome(7)\n", tested(12, "first where", (k, x, work) => k.if(k.call(INT_OPS.less, k.int(8), x), k.call(ABORT_OP, k.call(SHOW_ANY, x)), k.call(S.not, below(k, x, work, 7))))],
    ["1\nnone\n", tested(12, "first where", (k, x, work) => k.call(S.not, below(k, x, work, 100)))],
    ["aborted 3", tested(12, "first where", (k, x, work) => k.if(k.call(S.equal, x, k.int(3)), k.call(ABORT_OP, k.call(SHOW_ANY, x)), k.call(S.not, below(k, x, work, 7))))],
  ];
  for (const [want, p] of cases) {
    assert.equal(p.evaluator, want);
    const many = p.run("3");
    assert.equal(many.out, want);
    assert.ok(many.threads > 0, "no item ran on another thread");
    assert.equal(p.run("0").out, want);
  }
});

// main prints a fold over 0 to n - 1, kept as an array: from z, each
// item's Int (`each`, given the work) put to the rest's by `by`.
function folded(n: number, z: number, by: "add" | "max", each: (k: Lang, x: Id, work: Id) => Id) {
  return built(/lab_par_map_0\(/, true, (k) => k.let("big", k.call(INT_OPS.mul, k.int(1n << 40n), k.int(1n << 40n)), (big) =>
    k.let("xs", k.call(INT_OPS.range, k.int(n)), (xs) =>
      k.seq(k.call(S.print, k.call(SHOW_ANY, k.call(L("item at"), xs, k.int(1), k.int(-1)))),
        k.call(S.print, k.call(SHOW_ANY, k.fold(xs, [
          { variant: NIL, names: [], body: () => k.int(z) },
          { variant: CONS, names: ["x", "rest"], results: [null, "the rest's"], body: ([x], [, r]) => by === "add" ? k.call(INT_OPS.add, each(k, x, work(k, x, big)), r!) : k.let("v", each(k, x, work(k, x, big)), (v) => k.if(k.call(INT_OPS.less, r!, v), v, r!)) },
        ])))))));
}

// A fold adding Ints, or keeping the largest, on threads (C202d): the
// evaluator's Int, big ones too, and the abort the fold in turn meets
// first, the last item's.
test("a fold of an array adding its items' Ints or keeping the largest runs on threads, as in order (C202)", { skip }, () => {
  const plain = (k: Lang, x: Id, work: Id) => k.call(INT_OPS.add, k.call(INT_OPS.mul, k.call(INT_OPS.sub, work, work), k.int(0)), x);
  const cases: [string, ReturnType<typeof folded>][] = [
    ["1\n76\n", folded(12, 10, "add", plain)],
    ["1\n11\n", folded(12, -5, "max", plain)],
    ["1\n40\n", folded(12, 40, "max", plain)],
    ["1\n13298184015760920921767936\n", folded(12, 0, "max", (k, x, work) => k.call(INT_OPS.add, k.call(INT_OPS.mul, work, k.int(0)), k.call(INT_OPS.mul, k.int(1n << 40n), k.call(INT_OPS.mul, k.int(1n << 40n), x))))],
    ["aborted 11", folded(12, 0, "add", (k, x, work) => k.if(k.call(INT_OPS.less, k.int(8), x), k.call(ABORT_OP, k.call(SHOW_ANY, x)), plain(k, x, work)))],
  ];
  for (const [want, p] of cases) {
    assert.equal(p.evaluator, want);
    const many = p.run("3");
    assert.equal(many.out, want);
    // The last item aborts first, here, before any is shared.
    if (!want.startsWith("aborted")) assert.ok(many.threads > 0, "no item ran on another thread");
    assert.equal(p.run("0").out, want);
  }
});

test("a together's actions run on threads, sharing a big Int, and give the evaluator's list (C201)", { skip }, () => {
  const p = togetherProgram(6, (k, i, big, w) => k.call(INT_OPS.add, w, k.call(INT_OPS.mul, big, k.int(i))));
  assert.match(p.evaluator, /^\[\d+, /);
  const many = p.run("3"), one = p.run("0");
  assert.equal(many.out, p.evaluator);
  assert.equal(one.out, p.evaluator);
  assert.ok(many.threads > 0, "no action ran on another thread");
});

// Actions 2 and 4 abort: the together's abort is action 2's, the first in
// order, whichever thread finishes first.
test("a together whose actions abort on threads aborts at the first that does, as in order (C201)", { skip }, () => {
  const p = togetherProgram(6, (k, i, _big, w) => (i === 2 || i === 4 ? k.if(k.call(INT_OPS.less, k.int(0), w), k.call(ABORT_OP, k.lit(`action ${i}`)), w) : w));
  assert.equal(p.evaluator, "aborted action 2");
  const many = p.run("3");
  assert.equal(many.out, p.evaluator);
  assert.ok(many.threads > 0, "no action ran on another thread");
  assert.equal(p.run("0").out, p.evaluator);
});

// main prints the count of a search over 0 to 7 for x, and for each a y of
// those below it (an all inside, which keeps all of its own choices), the
// even ones, after the work for x; `x` may abort.
// count, all or first (with -1 the default) of a search.
const searchBy = (k: Lang, by: Id, s: Id) => (by === S.first ? k.call(by, s, k.thunk(() => k.int(-1))) : k.call(by, s));
function searched(abortAt: number, by: Id = S.count, parity = 0) {
  return built(/lab_par_search_0\(/, false, (k) => k.let("big", k.call(INT_OPS.mul, k.int(1n << 40n), k.int(1n << 40n)), (big) =>
    k.call(S.print, k.call(SHOW_ANY, searchBy(k, by, k.thunk(() =>
      k.let("x", k.call(S.oneOf, k.call(INT_OPS.range, k.int(8))), (x) =>
        k.let("w", k.call(INT_OPS.mul, k.call(INT_OPS.add, work(k, x, big), work(k, x, big)), k.int(0)), (w) =>
          k.if(k.call(S.equal, x, k.int(abortAt)), k.call(ABORT_OP, k.call(SHOW_ANY, x)),
            k.let("ys", k.call(S.all, k.thunk(() => k.call(S.oneOf, k.call(INT_OPS.range, x)))), (ys) =>
              k.let("y", k.call(INT_OPS.add, k.call(S.oneOf, ys), w), (y) =>
                k.if(k.call(S.equal, k.call(INT_OPS.bitAnd, y, k.int(1)), k.int(parity)), y, k.call(S.fail)))))))))))));
}

// A count of a search split by its first choice on threads (C203): the
// evaluator's count, and the abort it meets first in order.
test("a count, an all or a first of a search runs its first choice's items on threads and gives the evaluator's answer, as in order (C203)", { skip }, () => {
  // An all's answers (C203b), in order.
  const all = "[0, 0, 0, 2, 0, 2, 0, 2, 4, 0, 2, 4, 0, 2, 4, 6]\n";
  for (const [want, p] of [["16\n", searched(-1)], ["aborted 3", searched(3)], [all, searched(-1, S.all)], ["aborted 5", searched(5, S.all)], ["0\n", searched(-1, S.first)], ["aborted 1", searched(1, S.first)], ["-1\n", searched(-1, S.first, 2)]] as const) {
    assert.equal(p.evaluator, want);
    const many = p.run("3");
    assert.equal(many.out, want);
    if (!want.startsWith("aborted")) assert.ok(many.threads > 0, "no item ran on another thread");
    assert.equal(p.run("0").out, want);
  }
});

// A first and a count of searches of the same type, one after the other:
// each its own loop. The count took the first's, which stops at the
// first choice's first answer, and counted 1 (I826, Language lane fuzz).
test("a first and then a count of a search of the same type each run their own loop natively (I826)", { skip }, () => {
  const p = built(/lab_par_search_1\(/, false, (k) => k.call(S.print, k.call(SHOW_ANY, k.list(
    searchBy(k, S.first, k.thunk(() => k.call(S.oneOf, k.call(INT_OPS.range, k.int(0))))),
    searchBy(k, S.count, k.thunk(() => k.call(S.oneOf, k.call(INT_OPS.range, k.int(3)))))))));
  assert.equal(p.evaluator, "[-1, 3]\n");
  assert.equal(p.run("3").out, "[-1, 3]\n");
  assert.equal(p.run("0").out, "[-1, 3]\n");
});

// A first inside an all's path: the first's pieces set the split and
// counts after the all's piece had read them, so the all ran its one
// choice as four and printed [-1, -1, -1, -1] (I829, Language lane fuzz).
test("a first inside an all's path leaves the all's split as it was natively (I829)", { skip }, () => {
  for (const [by, want] of [[S.all, "[-1]\n"], [S.count, "1\n"]] as const) {
    const p = built(/lab_par_search_\d\(/, false, (k) => k.call(S.print, k.call(SHOW_ANY, searchBy(k, by, k.thunk(() =>
      k.call(S.first, k.thunk(() => k.call(INT_OPS.quotient, k.int(-1), k.call(S.oneOf, k.list(k.int(0), k.int(1), k.int(2), k.int(3))))), k.thunk(() => k.int(9))))))));
    assert.equal(p.evaluator, want);
    assert.equal(p.run("3").out, want);
    assert.equal(p.run("0").out, want);
  }
});

// A search whose first choice has one item (C43 deeper splits): the
// second choice's items run on threads, the answers in order, and an abort
// the first in order's.
function twoDeep(abortAt: number, by: Id = S.count) {
  return built(/lab_par_search_0\(/, false, (k) => k.let("big", k.call(INT_OPS.mul, k.int(1n << 40n), k.int(1n << 40n)), (big) =>
    k.call(S.print, k.call(SHOW_ANY, searchBy(k, by, k.thunk(() =>
      k.let("x", k.call(S.oneOf, k.call(INT_OPS.range, k.int(1))), (x) =>
        k.let("y", k.call(S.oneOf, k.call(INT_OPS.range, k.int(8))), (y) =>
          k.let("w", k.call(INT_OPS.mul, k.call(INT_OPS.add, work(k, y, big), work(k, y, big)), k.int(0)), (w) =>
            k.if(k.call(S.equal, y, k.int(abortAt)), k.call(ABORT_OP, k.call(SHOW_ANY, y)),
              k.call(INT_OPS.add, k.call(INT_OPS.add, x, y), w)))))))))));
}

test("a search whose first choice has one item runs its second choice's items on threads, as in order (C43 deeper splits)", { skip }, () => {
  for (const [want, p] of [["8\n", twoDeep(-1)], ["aborted 4", twoDeep(4)], ["[0, 1, 2, 3, 4, 5, 6, 7]\n", twoDeep(-1, S.all)], ["aborted 6", twoDeep(6, S.all)]] as const) {
    assert.equal(p.evaluator, want);
    const many = p.run("3");
    assert.equal(many.out, want);
    if (!want.startsWith("aborted")) assert.ok(many.threads > 0, "no item ran on another thread");
    assert.equal(p.run("0").out, want);
  }
});

// A search of many pairs is cut into some 64 runs, not one a pair, each of
// which made both lists again (I9071): n items at the first choice, about m
// at the second (a list, one more of them for an odd x), some of them
// answers, whose order is the evaluator's whichever choice is cut.
function pairs(n: number, m: number, by: Id) {
  return built(/lab_par_search_0\(/, false, (k) => k.let("big", k.call(INT_OPS.mul, k.int(1n << 40n), k.int(1n << 40n)), (big) =>
    k.call(S.print, k.call(SHOW_ANY, searchBy(k, by, k.thunk(() =>
      k.let("x", k.call(S.oneOf, k.call(INT_OPS.range, k.int(n))), (x) =>
        k.let("w", k.call(INT_OPS.mul, work(k, x, big), k.int(0)), (w) =>
          k.let("y", k.call(S.oneOf, k.call(lib("reverse"), k.call(INT_OPS.range, k.call(INT_OPS.add, k.int(m), k.call(INT_OPS.bitAnd, x, k.int(1)))))), (y) =>
            k.if(k.call(S.equal, k.call(INT_OPS.bitAnd, k.call(INT_OPS.add, k.call(INT_OPS.mul, x, k.int(7)), k.call(INT_OPS.mul, y, k.int(3))), k.int(31)), k.int(30)),
              k.call(INT_OPS.add, k.call(INT_OPS.add, k.call(INT_OPS.mul, x, k.int(1000)), y), w), k.call(S.fail)))))))))));
}
test("a search of many pairs is cut into groups of them, its answers in order (I9071)", { skip }, () => {
  for (const [n, m] of [[1, 300], [5, 100], [70, 9], [300, 1]]) for (const by of [S.count, S.all, S.first]) {
    const want: number[] = [];
    for (let x = 0; x < n; x++) for (let y = m + (x & 1) - 1; y >= 0; y--) if (((x * 7 + y * 3) & 31) === 30) want.push(x * 1000 + y);
    const p = pairs(n, m, by), said = by === S.count ? `${want.length}\n` : by === S.all ? `[${want.join(", ")}]\n` : `${want[0] ?? -1}\n`;
    assert.equal(p.evaluator, said, `${n} by ${m}`);
    for (const workers of ["3", "0"]) assert.equal(p.run(workers).out, said, `${n} by ${m}, ${workers} workers`);
  }
});

// main prints the total of a tree of 16 leaves, 16 to 31, each summing
// 20000 products; leaves `aborts` abort instead.
function treeProgram(aborts: number[] = []) {
  return built(/lab_both_\d+\(/, false, (k) => {
    const Tree = k.type("Tree", [], [["leaf", [["n", () => k.tref(INT)]]], ["node", [["left", (self) => k.tref(self)], ["right", (self) => k.tref(self)]]]]);
    const grow = k.def("grow"), total = k.def("total");
    k.define(grow, k.fn(["d", "x"], (d, x) => k.if(k.call(INT_OPS.less, d, k.int(1)), k.call(Tree.v.leaf, x),
      k.call(Tree.v.node, k.call(grow, k.call(INT_OPS.sub, d, k.int(1)), k.call(INT_OPS.mul, x, k.int(2))), k.call(grow, k.call(INT_OPS.sub, d, k.int(1)), k.call(INT_OPS.add, k.call(INT_OPS.mul, x, k.int(2)), k.int(1)))))));
    const sum = (n: Id) => k.call(lib("sum"), k.call(lib("map"), k.call(INT_OPS.range, k.int(20000)), k.fn(["i"], (i) => k.call(INT_OPS.mul, i, n))));
    const leaf = (n: Id) => aborts.reduce<Id>((e, a) => k.if(k.call(S.equal, n, k.int(a)), k.call(ABORT_OP, k.lit(`leaf ${a}`)), e), sum(n));
    k.define(total, k.fn(["t"], (t) => k.fold(t, [
      { variant: Tree.v.leaf, names: ["n"], body: ([n]) => leaf(n) },
      { variant: Tree.v.node, names: ["l", "r"], results: ["a", "b"], body: (_, [a, b]) => k.call(INT_OPS.add, a!, b!) },
    ])));
    return k.call(S.print, k.call(SHOW_ANY, k.call(total, k.call(grow, k.int(4), k.int(1)))));
  });
}

test("a fold over a tree works out its two halves on threads natively, the evaluator's total (C61e3)", { skip }, () => {
  const p = treeProgram();
  assert.match(p.evaluator, /^\d+\n$/);
  const side = p.run("3"), alone = p.run("0");
  assert.equal(side.out, p.evaluator);
  assert.equal(alone.out, p.evaluator);
  assert.ok(side.threads > 0, `${side.threads} on threads`);
});

test("a fold over a tree whose leaves abort on threads aborts at the first in order (C61e3)", { skip }, () => {
  const p = treeProgram([27, 20]);
  assert.equal(p.evaluator, "aborted leaf 20");
  assert.equal(p.run("3").out, p.evaluator);
  assert.equal(p.run("0").out, p.evaluator);
});

// I5001: nbody's map over five bodies runs once a step and asked the clock
// four times a run whether it was worth sharing, more than the map took. A
// map whose last runs were quick asks one time in sixteen. The reads are
// counted by a clock of the test's own, put before libc's.
test("a map over a few items run many times seldom reads the clock (I5001)", { skip: process.platform !== "linux" }, () => {
  const to = mkdtempSync(join(tmpdir(), "clock-")), shim = join(to, "clock.c"), so = join(to, "clock.so"), exe = join(to, "nbody");
  writeFileSync(shim, `#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdio.h>
#include <time.h>
static long reads;
int clock_gettime(clockid_t c, struct timespec *t) {
  static int (*real)(clockid_t, struct timespec *);
  if (!real) real = (int (*)(clockid_t, struct timespec *))dlsym(RTLD_NEXT, "clock_gettime");
  __atomic_fetch_add(&reads, 1, __ATOMIC_RELAXED);
  return real(c, t);
}
__attribute__((destructor)) static void said(void) { fprintf(stderr, "clock reads: %ld\\n", reads); }
`);
  const cc = spawnSync("cc", ["-shared", "-fPIC", "-o", so, shim, "-ldl"], { encoding: "utf8" });
  assert.equal(cc.status, 0, cc.stderr);
  const b = spawnSync(process.execPath, [join(import.meta.dirname, "../../ters/cli/ters.ts"), "native", join(import.meta.dirname, "../gaps/kernels-nbody-map"), "-o", exe], { encoding: "utf8" });
  assert.equal(b.status, 0, b.stderr);
  const steps = 20000, r = spawnSync(exe, [String(steps)], { encoding: "utf8", env: { ...process.env, LD_PRELOAD: so, TERS_WORKERS: "3" } });
  const reads = Number(/clock reads: (\d+)/.exec(r.stderr)?.[1]);
  assert.ok(reads > 0 && reads < steps, `${reads} reads in ${steps} steps`);
});

// I2016: spectral-norm makes a list of ones in no time and then maps forty
// times over as many items, 7 ms a map. The quick map was remembered by its
// types only, so fifteen of the forty stayed on one thread. The jobs given
// to the threads are counted by a broadcast of the test's own.
test("a quick map doesn't keep other functions' maps from the threads (I2016)", { skip: process.platform !== "linux" }, () => {
  const to = mkdtempSync(join(tmpdir(), "jobs-")), shim = join(to, "jobs.c"), so = join(to, "jobs.so"), exe = join(to, "norm");
  writeFileSync(shim, `#define _GNU_SOURCE
#include <dlfcn.h>
#include <pthread.h>
#include <stdio.h>
static long jobs;
int pthread_cond_broadcast(pthread_cond_t *c) {
  static int (*real)(pthread_cond_t *);
  if (!real) real = (int (*)(pthread_cond_t *))dlsym(RTLD_NEXT, "pthread_cond_broadcast");
  __atomic_fetch_add(&jobs, 1, __ATOMIC_RELAXED);
  return real(c);
}
__attribute__((destructor)) static void said(void) { fprintf(stderr, "jobs shared: %ld\\n", jobs); }
`);
  const cc = spawnSync("cc", ["-shared", "-fPIC", "-o", so, shim, "-ldl", "-lpthread"], { encoding: "utf8" });
  assert.equal(cc.status, 0, cc.stderr);
  const b = spawnSync(process.execPath, [join(import.meta.dirname, "../../ters/cli/ters.ts"), "native", join(import.meta.dirname, "../gaps/kernels-spectral-norm"), "-o", exe], { encoding: "utf8" });
  assert.equal(b.status, 0, b.stderr);
  // Five runs: now and then the list of ones is slow, and nothing is remembered.
  for (let k = 0; k < 5; k++) {
    const r = spawnSync(exe, ["2500"], { encoding: "utf8", env: { ...process.env, LD_PRELOAD: so, TERS_WORKERS: "3" } });
    assert.equal(r.stdout, "1.274224153\n");
    const jobs = Number(/jobs shared: (\d+)/.exec(r.stderr)?.[1]);
    assert.ok(jobs >= 40, `${jobs} jobs shared of 40 maps`);
  }
});

// Each item answers an operation of the program's own (I1606): its
// handler goes on the C runtime's stack of handlers, which every thread
// must have of its own, or one's operations are answered by another's.
test("items that each handle an operation of their own, on threads, are answered by their own handler", { skip }, () => {
  const p = built(/lab_par_map_0\(/, true, (k) => {
    const ask = k.effect("Ask", [["ask", [["by", () => k.tref("type.int")]], () => k.tref("type.int")]]);
    const asks = k.def("asks");
    k.define(asks, k.fn(["n", "sum"], (n, sum) => k.if(k.call(INT_OPS.less, n, k.int(1)), sum, k.call(asks, k.call(INT_OPS.sub, n, k.int(1)), k.call(INT_OPS.add, sum, k.call(ask.op.ask, n))))));
    const answered = k.def("answered");
    k.define(answered, k.fn(["x"], (x) => k.handle(k.call(asks, k.int(20000), k.int(0)), [{ variant: ask.op.ask, names: ["by"], body: ([by]) => k.call(INT_OPS.mul, by, x) }])));
    return k.let("ys", k.call(lib("map"), k.call(INT_OPS.range, k.int(200)), k.fn(["x"], (x) => k.call(answered, x))), (ys) =>
      k.seq(k.call(S.print, k.call(SHOW_ANY, k.call(L("item at"), ys, k.int(1), k.int(-1)))), k.call(S.print, k.call(SHOW_ANY, ys))));
  }, /lab_handlers_push\((?!int e)/);
  const many = p.run("3");
  assert.equal(many.out, p.evaluator);
  assert.ok(many.threads > 0, "no item ran on another thread");
  assert.equal(p.run("0").out, p.evaluator);
  assert.deepEqual(p.raced() ?? [], []);
});
