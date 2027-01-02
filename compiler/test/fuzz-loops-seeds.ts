// Generated loops on every target (run by fuzz-loops.test.ts and
// fuzz-loops-2.test.ts), built as the command line builds them
// (I2011). fuzz.test.ts lowers its programs itself, so the passes only
// ters/cli/main.ts runs on them never see one: loop-puts.ts,
// untagged-ints.ts, narrow-loops.ts, late-checks.ts and others. These are
// loops of the shapes those passes rewrite:
//   a  arrays replaced in place, held outside the loop or not, read and
//      replaced at and past their ends;
//   k  the same, but older versions of the arrays are kept in a list and
//      read again while the newest is written, among slices, pushes and
//      arrays kept a byte an item (I3009, compiled JavaScript's open arrays);
//   r  helpers that give several values back at once, one of two or more
//      such answers, some of them another helper's, in a loop that takes
//      them apart (I3013, joined-parts.ts);
//   c  lists of four values an item, each round making every item anew from
//      the one there: some values kept, some swapped, some written,
//      by the way taken, the older list at times read again (I3015,
//      unchanged-columns.ts);
//   m  loops called in a loop, one or two deep, which go round no times,
//      leave early, write an array the loop around them has or keeps an
//      older version of, and answer with one value or three (I3016,
//      core-js.ts nestedLoop). All of them use the same names;
//   x  the shapes above mixed in one loop: a helper giving several values back, one
//      of them an array it perhaps wrote, then steps in any order that
//      write, keep, slice and read again the arrays it and the loop hold,
//      with arrays written out item by item, remainders and quotients,
//      neighbours of places made from the items, the items as JSON read
//      back, and inner loops that write in place, only read, write beside
//      a living slice, or make records anew. In every other seed large
//      functions are split small (I3009 to I3015 with each other, I2043);
//   n  counts and sums of counts near the overflow limits;
//   f  Float64s going to infinity or NaN, sums of squares against a bound;
//   l, w, t  lists cut and joined, work sent to workers and threads, and
//      simulated time (fuzz-sent-programs.ts, I3042).
// The evaluator's text is the meaning; compiled JavaScript, C and
// WebAssembly must give the same. A program is 8 loops and some 70 calls,
// about a minute. SEED=n runs another one, KINDS=a (or k, r, c, m, x, n, f, l, w, t) only that shape,
// LOOPS=n so many loops,
// TARGETS=compile (or native, wasi) only that target. SANITIZE=thread with
// TARGETS=native and an odd seed of KINDS=w watches for races.
//
// Not a difference: a call the evaluator stops at and compiled code answers,
// or one all three stop at and the evaluator answers. Which numbers nobody
// uses are worked out differs (I9085).
//
// Prior art: as fuzz.test.ts's, Csmith and QuickCheck.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { makeRunner } from "../../ters/src/lang/run.ts";
import { skip } from "./c-harness.ts";
import { SENT, sent } from "./fuzz-sent-programs.ts";

const ters = join(import.meta.dirname, "../../ters/cli/ters.ts");
const KINDS = process.env.KINDS ?? "aaannff";
const TARGETS = process.env.TARGETS?.split(",");

// The seed's loops, each a name, its inputs and its body, and the calls.
function program(seed: number, shapes: string): { defs: [string, string[], string][]; cases: string[] } {
  let a = (seed * 7919) >>> 0;
  const rnd = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)], chance = (p: number) => rnd() < p;
  const defs: [string, string[], string][] = [], cases: string[] = [];
  const INTS = ["0", "1", "2", "-1", "-7", "5", "11", "2 ^ 20 - 3", "2 ^ 30 - 5", "2 ^ 30 + 1", "2 ^ 31 - 2", "2 ^ 48 - 3", "2 ^ 53 + 1", "2 ^ 61 - 5", "2 ^ 62 + 9", "2 ^ 64 + 1", "0 - 2 ^ 30 + 4", "0 - 2 ^ 62 - 3", "2 ^ 70"];
  const SMALL = ["0", "1", "2", "3", "5", "9"];
  const int = (v: string[], d: number): string => {
    if (d <= 0 || chance(0.2)) return chance(0.75) ? pick(v) : pick(["0", "1", "2", "3", "7", "255", "256"]);
    const x = () => int(v, d - 1);
    return pick([() => `(${x()} + ${x()})`, () => `(${x()} - ${x()})`, () => `(${x()} * ${x()})`, () => `(${x()} + ${x()})`, () => `first(remainder(${x()}, ${pick(["7", "1009", "2 ^ 31"])}), else 0)`, () => `shifted down(${x()}, ${pick(["1", "3", "8"])})`, () => `(if ${x()} ${pick(["<", "=", "<="])} ${x()} then ${x()} else ${x()})`])();
  };
  const flo = (v: string[], is: string[], d: number): string => {
    if (d <= 0 || chance(0.15)) return is.length && chance(0.2) ? `as float64(${pick(is)})` : chance(0.8) ? pick(v) : pick(["0.5", "2.0", "0.3", "1.0"]);
    const x = () => flo(v, is, d - 1);
    return pick([() => `(${x()} + ${x()})`, () => `(${x()} - ${x()})`, () => `(${x()} * ${x()})`, () => { const y = pick(v); return `(${y} * ${y})`; }, () => `divided or(${x()}, ${x()}, 1.0)`, () => `(if ${bound(v, is, d - 1)} then ${x()} else ${x()})`, () => `abs(${x()})`])();
  };
  // a sum that can't be below 0
  const up = (v: string[]): string => { const one = () => { const y = pick(v); return chance(0.8) ? `${y} * ${y}` : chance(0.5) ? `abs(${y})` : pick(["0.5", "1.0"]); }; return Array.from({ length: pick([1, 2, 2, 3]) }, one).join(" + "); };
  const bound = (v: string[], is: string[], d: number): string => { const k = pick(["4.0", "0.0", "1.0", "0.1", "100.0"]), s = chance(0.8) ? up(v) : flo(v, is, d); return pick([`${k} < ${s}`, `${s} < ${k}`, `${k} <= ${s}`, `${s} <= ${k}`]); };
  const FL = ["0.0", "2.0", "1.0", "0.1", "0.0 - 2.0", "1.9999999999999998", "2.0000000000000004", "1000000.0", "10 ^ 160", "10 ^ 200", "0.0 - 10 ^ 200", "10 ^ 154", "1 / 10 ^ 200"].map((x) => `as float64(${x})`);
  const list = (k: string) => { const n = pick([0, 1, 2, 3, 5, 8, 17]); const xs = Array.from({ length: n }, () => (k === "f" ? pick(FL) : chance(0.8) ? pick(SMALL) : pick(INTS))); return n ? `array of([${xs.join(", ")}])` : `array of(map(range(0), (z) => ${k === "f" ? "as float64(z)" : "z"}))`; };

  const kinds = shapes.split("");
  // A mixed loop is several functions long, and checking four took 4.7 GB.
  for (let f = 0; f < (Number(process.env.LOOPS) || (shapes === "x" ? 2 : 8)); f++) {
    const kind = pick(kinds), name = `loop ${"abcdefgh"[f]}`;
    if (kind === "a") {
      const k = chance(0.65) ? "i" : "f";
      const val = (arrs: string[], is: string[], xs: string[], d: number): string => { const at = () => `first(item at(${pick(arrs)}, ${chance(0.7) ? pick(is) : int(is, 1)}), else ${k === "i" ? "0" : "0.0"})`; return k === "i" ? int([...is, at(), at()], d) : flo([...xs, at(), at()], is, d); };
      const small = `put ${"abcdefgh"[f]}`, useSmall = chance(0.6);
      if (useSmall) defs.push([small, ["p", "i", "j"], chance(0.5) ? `u = ${val(["p"], ["i", "j"], [], 1)}; v = ${val(["p"], ["i", "j"], [], 1)}; replace in array(replace in array(p, i, v), j, u)` : `replace in array(p, i, ${val(["p"], ["i", "j"], [], 2)})`]);
      const lines: string[] = []; const arrs = ["p", "q"];
      for (let s = 0, m = pick([1, 2, 3]); s < m; s++) {
        const from = pick(arrs), n = `r${s}`;
        const e = useSmall && chance(0.6) ? `${small}(${from}, ${pick(["i", "j", "n"])}, ${int(["i", "j", "n"], 1)})` : `replace in array(${from}, ${chance(0.7) ? pick(["i", "j", "n"]) : int(["i", "j", "n"], 1)}, ${val(arrs, ["i", "j", "n"], [], 2)})`;
        lines.push(`${n} = ${chance(0.2) ? `(if ${int(["i", "j"], 1)} < ${int(["i", "n"], 1)} then ${e} else ${pick(arrs)})` : e}`); arrs.push(n);
      }
      const last = arrs[arrs.length - 1];
      const next = `${name}(${chance(0.75) ? last : pick(arrs)}, ${chance(0.6) ? "q" : pick(arrs)}, ${pick(["i + 1", "i + 1", "i - 1", "j"])}, ${pick(["j - 1", "j + 1", "i", "j"])}, n - 1, ${k === "i" ? `first(remainder(t * 3 + ${val(arrs, ["i", "j"], [], 1)}, 1000003), else 0)` : `t * 0.5 + ${val(arrs, ["i"], [], 1)}`})`;
      const stop = pick(["[p, q]", "[p]", "[q, p]"]);
      const early = chance(0.3) ? `else if ${int(["i", "j", "t"].slice(0, k === "i" ? 3 : 2), 1)} = 77 then [q] ` : "";
      defs.push([name, ["p", "q", "i", "j", "n", "t"], `if n < 1 then second(${stop}, t) ${early}else (${lines.join("; ")}; ${next})`.replace(/second\((\[[^\]]*\]), t\)/, "$1")]);
      for (let c = 0; c < 8; c++) {
        const same = chance(0.35), i = chance(0.75) ? pick(SMALL) : pick(INTS), j = chance(0.75) ? pick(SMALL) : pick(INTS);
        cases.push(`x = ${list(k)}; y = ${same ? "x" : list(k)}; r = ${name}(x, y, ${i}, ${j}, ${pick(["0", "1", "3", "8", "12"])}, ${k === "i" ? "1" : "as float64(1.0)"}); show(r) ++ show(x) ++ show(y)`);
      }
    } else if (kind === "k") {
      // An item of p, q, an older version or a slice; what is written goes
      // past a byte now and then.
      // Most loops do little else than read and write, which is what opens
      // their arrays; a round now and then does something that moves them.
      let quiet = chance(0.7);
      const calm = quiet, twins = calm && chance(0.25), lent = calm && chance(0.75) ? "q" : "p";
      const arr = (d: number): string => quiet ? pick(["p", "p", "q"]) : pick([() => "p", () => "p", () => "q", () => `item at(held, first(remainder(${pick(["i", "j", "n"])}, 3), else 0), ${pick([lent, "q"])})`, () => (d ? `slice of array(${lent === "q" ? "q" : arr(0)}, ${pick(["1", "i", "j"])}, ${pick(["4", "9", "n"])})` : "p")])();
      const at = (from: string) => `first(item at(${from}, ${chance(0.7) ? pick(["i", "j", "n"]) : int(["i", "j", "n"], 1)}), else 0)`;
      const val = () => pick([() => `first(remainder(${int(["i", "j", "n"], 1)} * 37, 300), else 0)`, () => at("p"), () => `${at("p")} + 1`, () => `(${at(arr(1))} + ${at("p")})`, () => `first(remainder(${int(["i", at("p"), at(arr(1))], 1)}, 256), else 0)`, () => int(["i", "j", at("q"), at(arr(1))], 1)])();
      const put = (from: string, d: number): string => pick([() => `replace in array(${from}, ${pick(["i", "j", "i", "n"])}, ${val()})`, () => `replace in array(${from}, ${pick(["i", "j"])}, ${val()})`, () => (d ? `replace in array(${put(from, 0)}, ${pick(["i", "n"])}, ${val()})` : from), () => `push(${from}, ${val()})`])();
      const some = (e: string, other: string, p: number) => (chance(p) ? `(if ${pick([`${at("p")} < ${at(arr(1))}`, `first(remainder(${pick(["i", "n"])}, ${pick(["2", "3"])}), else 0) = 0`, "p = q"])} then ${e} else ${other})` : e);
      quiet = false;
      const swap = !calm && chance(0.2), P = some(calm || chance(0.85) ? put("p", 1) : pick(["q", "slice of array(p, 1, 20)", put("q", 0)]), "p", 0.4), Q = swap ? "p" : chance(0.35) ? some(put("q", 0), "q", 0.4) : "q";
      const H = chance(0.8) ? some(`append([${pick(calm ? [`slice of array(${lent}, 1, 9)`, "slice of array(q, 0, 9)", "replace in array(p, 2, 7)"] : ["p", "p", "q", "slice of array(p, 1, 9)"])}], held)`, "held", 0.75) : "held";
      const next = `${name}(${P}, ${Q}, ${H}, ${pick(["i + 1", "i + 1", "j", "i - 1"])}, ${pick(["j + 1", "j - 1", "j", "i"])}, n - 1, first(remainder(t * 3 + ${at(arr(1))} + ${at("p")}, 1000003), else 0))`;
      quiet = calm;
      // t's new value first: a read of p after its write keeps the old p.
      const step = (a: string, b: string, h: string, t: string) => `(s = ${t}; ${name}(${a}, ${b}, ${h}, ${pick(["i + 1", "i + 1", "j"])}, ${pick(["j + 1", "j - 1", "i"])}, n - 1, s))`;
      const one = () => step(`replace in array(p, ${pick(["i", "j", "n"])}, ${val()})`, chance(0.3) ? `replace in array(q, ${pick(["i", "j"])}, ${val()})` : "q", "held", `first(remainder(t * 3 + ${at("p")} + ${at("q")}, 1000003), else 0)`);
      const reads = () => step("p", "q", "held", `t + ${at("p")}`);
      const calls = twins ? `if ${at("p")} < ${at("q")} then ${reads()} else ${chance(0.5) ? next : reads()}` : calm ? `if ${at("p")} < ${at("q")} then ${one()} else ${chance(0.5) ? `if first(remainder(n, 4), else 0) = 0 then ${next} else ` : ""}${chance(0.5) ? one() : reads()}` : next;
      defs.push([name, ["p", "q", "held", "i", "j", "n", "t"], `if n < 1 then (t, append([p, q], held)) else ${chance(0.3) ? `if ${at(arr(1))} = 77 then (t, append([q], held)) else ` : ""}${calls}`]);
      const start = (own = false) => pick([() => `array of(copies(${pick(["17", "20", "40"])}, ${pick(["0", "3", "250", "255"])}))`, () => list("i"), () => `array of(map(range(${pick(["5", "18"])}), (z) => z * 9))`, () => `slice of array(array of(map(range(30), (z) => z)), 3, ${pick(["6", "20"])})`].slice(0, own ? 3 : 4))();
      // A calm loop's first array is nobody else's: one call that gives it
      // another's, and none of its items is written in place. Its second is
      // often a version or a slice of an array still held, or of the first,
      // and a slice of the first may be kept too. One that only reads is
      // given two versions of one array.
      if (twins) for (let c = 0; c < 9; c++) cases.push(`y = ${start()}; x = replace in array(y, ${pick(["0", "1"])}, ${pick(["9", "300"])}); r = ${name}(${pick(["x, y", "y, x", "x, replace in array(x, 2, 8)", "slice of array(x, 1, 9), y"])}, ${pick(["[]", "[y]"])}, ${pick(SMALL)}, ${pick(SMALL)}, ${pick(["1", "4", "9", "20"])}, 1); show(r) ++ show(x) ++ show(y)`);
      else if (calm) for (let c = 0; c < 5; c++) cases.push(`x = ${start(true)}; y = ${pick(["slice of array(x, 1, 9)", "rest of array(x)", "slice of array(x, 0, 30)"])}; r = ${name}(x, ${pick(["y", "y", start()])}, [], ${pick(SMALL)}, ${pick(SMALL)}, ${pick(["1", "4", "9", "20"])}, 1); show(r) ++ show(y)`);
      if (twins) {} else if (calm) for (let c = 0; c < 6; c++) cases.push(`y = ${start()}; r = ${name}(${pick([start(true), start(true), `replace in array(${start(true)}, 1, 300)`, `push(${start(true)}, 4)`])}, ${pick(["y", "y", start(), "replace in array(y, 3, 5)", "slice of array(y, 0, 20)"])}, ${pick(["[]", "[y]"])}, ${pick(SMALL)}, ${pick(SMALL)}, ${pick(["1", "4", "9", "20"])}, 1); show(r) ++ show(y)`);
      else for (let c = 0; c < 9; c++) cases.push(`x = ${start()}; y = ${pick(["x", "x", start(), start(), "replace in array(x, 1, 9)", "slice of array(x, 1, 30)"])}; r = ${name}(x, y, ${pick(["[]", "[x]", "[y, x]"])}, ${pick(SMALL)}, ${pick(SMALL)}, ${pick(["1", "4", "9", "20"])}, 1); show(r) ++ show(x) ++ show(y)`);
    } else if (kind === "r") {
      // A helper gives back an array (perhaps written), a number, a Float64
      // and at times a text; its answer is one of several, worked out here,
      // by a helper below it, or perhaps by none (then the one above says).
      const texts = chance(0.4), at = (a: string) => `first(item at(${a}, ${pick(["i", "j", "i + j"])}), else ${pick(["0", "7"])})`;
      const small = (e: string) => `first(remainder(${e}, ${pick(["1009", "1000003", "2 ^ 40"])}), else 0)`;
      const ps = ["p", "i", "j", "x", ...(texts ? ["w"] : [])], many = pick([1, 2, 2, 3]);
      const tuple = (): string => `(${[
        pick(["p", "p", `replace in array(p, ${pick(["i", "j"])}, ${small(int(["i", "j", at("p")], 1))})`]),
        pick(["i", pick(["0", "3"]), small(int(["i", "j", at("p")], 2)), `${at("p")} + 1`]),
        pick(["x", `as float64(${pick(["0.5", "2"])})`, `x * 0.5 + as float64(${pick(["i", "j"])})`, flo(["x"], ["i", "j"], 2)]),
        ...(texts ? [pick(["w", `if length(w ++ "") < 9 then w ++ show(${pick(["i", "j"])}) else "z"`, '"y"'])] : [])].map((e) => (e.startsWith("if") ? `(${e})` : e)).join(", ")})`;
      const cond = () => pick([`${at("p")} < ${small("j")}`, "x < 1.0", `first(remainder(i, ${pick(["2", "3"])}), else 0) = 0`, `j < ${pick(["2", "i"])}`]);
      const helper = (d: number) => `turn ${d}${"abcdefgh"[f]}`;
      for (let d = 0; d < many; d++) {
        const other = () => (d && chance(0.6) ? `${helper(d - 1)}(${pick(["p", "p", "replace in array(p, j, i)"])}, ${pick(["i", "j", small("i * 3 + 1")])}, ${pick(["j", "i"])}, ${pick(["x", "x * 0.5"])}${texts ? ", w" : ""})` : tuple());
        const inner = d && chance(0.4) ? `match ${helper(d - 1)}(${ps.join(", ")}); (${["a", "b", "c", ...(texts ? ["e"] : [])].join(", ")}) → (${[pick(["a", "p"]), pick(["b", "b + i"]), pick(["c", "x"]), ...(texts ? [pick(["e", "w"])] : [])].join(", ")})` : "";
        defs.push([helper(d), ps, inner || `if ${cond()} then ${other()} else ${chance(0.4) ? `if ${cond()} then ${other()} else ` : ""}${other()}`]);
      }
      const got = ["a", "b", "c", ...(texts ? ["e"] : [])].join(", "), twice = chance(0.3);
      const next = (a: string, b: string, c: string, e: string) => `${name}(${pick([a, a, a, "p"])}, ${small(pick([b, `${b} + i`]))}, ${pick(["j + 1", "j + 1", b, "i"])}, ${pick([c, c, "x"])}, ${texts ? `${pick([e, "w"])}, ` : ""}n - 1, ${chance(0.5) ? `first(remainder(t * 3 + ${b}, 1000003), else 0)` : "t + 1"})`;
      const call = `match ${helper(many - 1)}(p, i, j, x${texts ? ", w" : ""}); (${got}) → `;
      const again = `match ${helper(pick([0, many - 1]))}(a, ${pick(["b", "i"])}, j, c${texts ? ", e" : ""}); (${got.replace(/\w/g, "$&2")}) → `;
      const go = twice ? `${call}(${again}${next("a2", "b2", "c2", "e2")})` : call + next("a", "b", "c", "e");
      defs.push([name, [...ps, "n", "t"], `if n < 1 then (p, i, x, ${texts ? "w, " : ""}t) else ${chance(0.4) ? `if ${cond()} then ${name}(${[...ps].join(", ")}, n - 1, t + 2) else ` : ""}(${go})`]);
      for (let c = 0; c < 9; c++) cases.push(`y = ${pick([list("i"), "array of(map(range(12), (z) => z * 5))"])}; r = ${name}(y, ${pick(SMALL)}, ${pick(SMALL)}, as float64(${pick(["0.5", "2", "0", "0 - 3"])}), ${texts ? '"q", ' : ""}${pick(["0", "1", "5", "20", "60"])}, 1); show(r)${chance(0.5) ? " ++ show(y)" : ""}`);
    } else if (kind === "c") {
      // An item is a, b, c, d. Two ways of making one anew, each a definition
      // of its own: a map of a function written in place may go to workers,
      // and then never writes into the list it was given.
      const turn = (n: number) => `turn ${n}${"abcdefgh"[f]}`, first = `begin ${"abcdefgh"[f]}`, said = `tell ${"abcdefgh"[f]}`;
      const small = (e: string) => `first(remainder(${e}, ${pick(["7", "1009", "1000003"])}), else 0)`;
      const made = () => `(${[pick(["a", "a", "a", small("a * 5 + 3"), "d"]), pick(["b", "b", "b", "b + c", "c", "b * 0.5"]), pick(["c", "c", "c", "0.0 - c", "b", "as float64(d)"]), pick(["d", "d", "d", small("d * 3 + 1"), "a"])].join(", ")})`;
      const cond = () => pick([`a < ${pick(["2", "5"])}`, `first(remainder(d, ${pick(["2", "3"])}), else 0) = ${pick(["0", "1"])}`, "b < c", "d < a", "c < 1.0"]);
      for (const n of [0, 1]) defs.push([turn(n), ["m"], `match m; (a, b, c, d) → ${chance(0.85) ? `(if ${cond()} then ${made()} else ${chance(0.4) ? `if ${cond()} then ${made()} else ` : ""}${made()})` : made()}`]);
      defs.push([first, ["z"], `(z, as float64(z) * 0.5, as float64(${pick(["1", "3", "0 - 2"])}), z * 7)`]);
      // The items are read one by one, never shown whole, and nothing keeps
      // the list: either would keep it from being an array per value. Now
      // and then an item of the list as it was is read after the new one.
      const at = (i: string, from: string) => `item at(${from}, ${i}, (0, as float64(0), as float64(1), 0))`;
      defs.push([said, ["p", "j", "s"], `if j < 0 then s else ${said}(p, j - 1, (match ${at("j", "p")}; (a, b, c, d) → s ++ show(a) ++ " " ++ show(b) ++ " " ++ show(c) ++ " " ++ show(d) ++ "; "))`]);
      const next = pick([`map(p, ${turn(0)})`, `map(map(p, ${turn(0)}), ${turn(1)})`, `(if i < k then map(p, ${turn(0)}) else map(p, ${turn(1)}))`]);
      const part = (from: string) => `(match ${at(pick(["i", "k"]), from)}; (a, b, c, d) → ${pick(["a", "d", "a + d"])})`;
      defs.push([name, ["p", "i", "k", "n", "t"], `if n < 1 then ${said}(p, 9, show(t)) else (q = ${next}; ${name}(q, ${pick(["i + 1", "k"])}, ${pick(["k + 1", "k + 2", "i"])}, n - 1, first(remainder(t * 3 + ${part(chance(0.8) ? "q" : "p")}, 1000003), else 0)))`]);
      for (let c = 0; c < 9; c++) cases.push(`${name}(map(range(${pick(["1", "2", "5", "9"])}), ${first}), ${pick(["0", "1", "3"])}, ${pick(["0", "2", "4"])}, ${pick(["0", "1", "4", "9", "20"])}, 1)`);
    } else if (kind === "m") {
      const small = (e: string) => `first(remainder(${e}, ${pick(["1009", "1000003", "2 ^ 40"])}), else 0)`;
      const at = (a: string) => `first(item at(${a}, ${pick(["i", "j", "n", "i + j"])}), else ${pick(["0", "7"])})`;
      const cond = () => pick([`${at("p")} < ${at("q")}`, "x < 1.0", `first(remainder(i + n, ${pick(["2", "3"])}), else 0) = 0`, `${at("p")} = ${pick(["0", "3", "7"])}`]);
      const num = (d: number) => small(int(["i", "j", "n", at("p"), at("q")], d));
      const put = (a: string) => `replace in array(${a}, ${pick(["i", "j", "n"])}, ${num(1)})`;
      const deeper = pick([1, 1, 2]), inner = (d: number) => `within ${d}${"abcdefgh"[f]}`, gives = Array.from({ length: deeper }, () => pick(["three", "three", "int", "float", "array"]));
      // Loop d called, its answer named, and then `rest` of what it gave.
      const called = (d: number, p: string, n: string, rest: (a: string, b: string, c: string) => string): string => {
        const args = `${p}, ${pick(["q", "q", "p"])}, ${pick(["i", "j", "0", "i + 1"])}, ${pick(["j", "i", "1"])}, ${pick(["x", "x", "x * 0.5"])}, ${n}`, c = `${inner(d)}(${args})`;
        return gives[d] === "three" ? `(match ${c}; (a, b, c) → ${rest("a", "b", "c")})` : gives[d] === "int" ? `(b = ${c}; ${rest("p", "b", "x")})` : gives[d] === "float" ? `(c = ${c}; ${rest("p", "i", "c")})` : `(a = ${c}; ${rest("a", "j", "x")})`;
      };
      const rounds = () => pick(["0", "1", "3", "n", "n - 1", "first(remainder(i + n, 4), else 0)", at("q").replace(/^/, "first(remainder(").replace(/$/, ", 5), else 0)")]);
      for (let d = 0; d < deeper; d++) {
        const answer = () => { const a = pick(["p", "p", "q", put("p")]), b = pick(["i", "j", num(1), "n"]), c = pick(["x", "x", "x + as float64(i)", "as float64(2)"]); return gives[d] === "three" ? `(${a}, ${b}, ${c})` : gives[d] === "int" ? b : gives[d] === "float" ? c : a; };
        const go = (a: string, b: string, c: string) => `${inner(d)}(${pick([a, a, put(a)])}, q, ${pick(["i + 1", "i + 1", "j"])}, ${pick(["j + 1", small(`${b} + j`), small(`j * 3 + ${at("p")}`)])}, ${pick([c, `${c} * 0.5 + as float64(${at("p")})`])}, n - 1)`;
        const step = () => (d && chance(0.85) ? `(${called(d - 1, "p", rounds(), go)})` : go("p", "i", "x"));
        defs.push([inner(d), ["p", "q", "i", "j", "x", "n"], `if n < 1 then ${answer()} else ${chance(0.6) ? `if ${cond()} then ${chance(0.6) ? answer() : step()} else ` : ""}${step()}`]);
      }
      const kept = chance(0.4), H = () => (kept ? `${chance(0.5) ? `(if ${cond()} then append([p], held) else held)` : "append([p], held)"}` : "held");
      const from = () => (kept && chance(0.3) ? "item at(held, first(remainder(i, 3), else 0), p)" : pick(["p", "p", "p", put("p")]));
      const next = (a: string, b: string, c: string) => `${name}(${pick([a, a, a, put(a), "p"])}, ${pick(["q", "q", "q", a])}, ${pick(["i + 1", "i + 1", "j"])}, ${pick(["j + 1", small(b), small(`${b} + i`)])}, ${pick([c, c, `${c} * 0.5`])}, ${H()}, n - 1, first(remainder(t * 3 + ${b} + ${at(a)}, 1000003), else 0))`;
      const once = () => `(${called(deeper - 1, from(), rounds(), (a, b, c) => next(a, b, c))})`;
      const two = chance(0.3) ? `(${called(deeper - 1, from(), rounds(), (_a, b) => `(s = ${b}; ${called(pick([0, deeper - 1]), "p", rounds(), (a, b, c) => next(a, `(${b} + s)`, c))})`)})` : once();
      defs.push([name, ["p", "q", "i", "j", "x", "held", "n", "t"], `if n < 1 then (p, q, j, x, t, held) else ${chance(0.4) ? `if ${cond()} then ${once()} else ` : ""}${two}`]);
      for (let c = 0; c < 9; c++) cases.push(`y = ${pick([list("i"), "array of(map(range(12), (z) => z * 5))"])}; x = ${pick(["y", list("i"), list("i"), "array of(map(range(6), (z) => z))"])}; r = ${name}(x, y, ${pick(SMALL)}, ${pick(SMALL)}, as float64(${pick(["0.5", "2", "0 - 3"])}), ${pick(["[]", "[]", "[x]"])}, ${pick(["0", "1", "4", "9", "20"])}, 1); show(r)${chance(0.5) ? " ++ show(y) ++ show(x)" : ""}`);
    } else if (kind === "x") {
      const L = "abcdefgh"[f], turn = `turn ${L}`, other = `other ${L}`, near = `near ${L}`, json = `json ${L}`, own = `own ${L}`;
      // In the loop itself an item is read by a function of its own: so many
      // reads by two ways to ask are more than the text reader tries.
      let within = false;
      const at = (a: string, i = pick(["i", "j", "n"])) => (within ? `get ${L}(${a}, ${i})` : `first(item at(${a}, ${i}), else ${pick(["0", "7"])})`);
      defs.push([`get ${L}`, ["p", "i"], `first(item at(p, i), else ${pick(["0", "7"])})`]);
      const by = (e: string) => `first(${pick(["remainder", "remainder", "quotient"])}(${e}, ${pick(["2", "7", "256", "1009", "2 ^ 40", "j", "0 - 5", "3 - i", "2 - j"])}), else 3)`;
      const small = (e: string) => `first(remainder(${e}, ${pick(["9", "300", "1000003"])}), else 0)`;
      const num = (a: string, v: string[]): string => pick([() => pick(v), () => at(a), () => `${at(a)} + 1`, () => by(`${at(a)} * ${pick(["3", "37"])} + ${pick(v)}`), () => small(int([...v, at(a)], 2))])();
      const wrote = (a: string, v: string[]) => `replace in array(${a}, ${pick(["i", "j", "n", "i"])}, ${num(a, v)})`;
      const made = (a: string, v: string[]): string => pick([() => a, () => a, () => wrote(a, v), () => wrote(a, v), () => `array of([${Array.from({ length: pick([1, 3, 4]) }, () => num(a, v)).join(", ")}])`, () => `slice of array(${a}, ${pick(["0", "1", "i"])}, ${pick(["5", "9", "30"])})`, () => `push(${a}, ${num(a, v)})`])();
      const cond = (a: string) => pick([`${at(a)} < ${small("j * 5")}`, "x < 1.5", `${by("i")} = 0`, "j < i", `${at(a)} = 3`]);
      // The helper: several values, by one of two or three ways, one of them
      // perhaps another helper's.
      const tuple = (a: string) => `(${made(a, ["i", "j"])}, ${num(a, ["i", "j"])}, ${pick(["x", "x * 0.5", `as float64(${small("i")})`, "x + 0.25"])})`;
      const deep = chance(0.75);
      if (deep) defs.push([other, ["p", "i", "j", "n", "x"], `if ${cond("p")} then ${tuple("p")} else ${tuple("p")}`]);
      const way = () => (deep && chance(0.5) ? `${other}(${pick(["p", wrote("p", ["i"])])}, ${pick(["i", "j"])}, ${pick(["j", "i"])}, n, x)` : tuple("p"));
      defs.push([turn, ["p", "i", "j", "n", "x"], `if ${cond("p")} then ${way()} else ${chance(0.4) ? `if ${cond("p")} then ${way()} else ` : ""}${way()}`]);
      // Neighbours of the first items' places, and the items through JSON.
      const nears = chance(0.5), jsons = !nears || chance(0.2);
      if (nears) defs.push([near, ["p", "x", "k"], `show(item at(neighbours(range(${pick(["4", "7"])}), (z) => (as float64(first(item at(p, z), else z)) * ${pick(["0.5", "1.0"])}, ${pick(["x", "as float64(z)"])}), ${pick(["1.0", "2.5", "40.0"])}), k, []))`]);
      if (jsons) defs.push([json, ["p", "w"], `first(json printed(json read(${pick(['show(items of array(p))', '"{\\"a é\\": " ++ show(items of array(p)) ++ ", \\"b\\": " ++ json printed(json text(if length(w) < 40 then w else "")) ++ "}"', '"[" ++ show(length(w ++ "")) ++ ", " ++ show(items of array(p)) ++ ", 1e2]"'])})), else "not JSON")`]);
      defs.push([own, ["w", "u"], 'if length(w) < 40 then w ++ u ++ ";" else u']);
      // Two loops of the shapes the passes rewrite, which the outer one gives
      // arrays that others hold, or that nobody else does, and takes back:
      // what they do in place mustn't show in what is kept.
      const inner = (k: number) => `inner ${k}${L}`, parts = `parts ${L}`, rows = chance(0.6), row = `row ${L}`, said = `tell ${L}`;
      const lit = (e: string) => `first(remainder(${e}, ${pick(["2", "7", "9", "300", "1009"])}), else 0)`;
      const answer = () => `(${pick(["i", "j", lit("i * 3 + b"), lit("0 - i")])}, ${pick(["b", "j", lit("a * 37 - 5"), lit("b - 9"), "a + 1"])}, ${pick(["x", "x * 0.5", "as float64(b)", "x + 0.25"])})`;
      const turned = () => pick(["a < b", "x < 1.5", `${lit("b")} = 0`, "j < i"]);
      if (deep) defs.push([`${parts} deep`, ["i", "j", "a", "b", "x"], `if ${turned()} then ${answer()} else ${answer()}`]);
      defs.push([parts, ["i", "j", "a", "b", "x"], `if ${turned()} then ${answer()} else ${deep ? `if ${turned()} then ${parts} deep(${pick(["i, j", "j, i"])}, b, a, x) else ` : ""}${answer()}`]);
      // A function that writes the array it is given, whose answer alone is
      // wanted: called in a round, it leaves the caller's array elsewhere.
      const aside = `aside ${L}`;
      defs.push([aside, ["p", "i", "n"], `if n < 1 then first(item at(p, i), else 7) else ${aside}(replace in array(p, i, n * ${pick(["100", "7"])}), i, n - 1)`]);
      for (const k of [0, 1]) {
        const g = (a: string, i = pick(["i", "j", "i", "j + 1"])) => `first(item at(${a}, ${i}), else ${pick(["0", "7"])})`;
        const round = (arr: string, i: string, x: string, t: string) => `${inner(k)}(${arr}, q, ${pick([`${i} + 1`, "i + 1", lit(`${i} * 5 + 1`)])}, ${pick(["j + 1", "j + 2", "i", "j - 1"])}, ${x}, n - 1, ${lit(t)})`;
        const write = (v: string) => `replace in array(p, ${pick(["i", "j", "i"])}, ${v})`;
        const helped = k === 1 || chance(0.2), steps = chance(0.6), away = chance(0.3) ? ` + ${aside}(p, ${pick(["i", "j"])}, ${pick(["1", "2"])}) + ${g("p")}` : "";
        const go = helped
          ? `match ${parts}(i, j, ${g("p")}, ${g("q")}, x); (c, d, y) → ${round(pick(["replace in array(p, c, d)", "replace in array(p, i, d)", "p"]), "c", "y", `t * 3 + d + ${g("p")}`)}`
          : steps
            ? `u = ${write(`${g("q")} + ${g("p")}`)}; ${round("u", "i", "x", `t * 3 + ${pick([g("p"), g("u"), `${g("u")} + ${g("u")}`, "i"])}${away}`)}`
            : round(write(pick([`${g("q")} + ${g("p")}`, lit(`${g("p")} * 37 - ${g("q")}`), g("p")])), "i", "x", `t * 3 + ${g("q")}${away}`);
        defs.push([inner(k), ["p", "q", "i", "j", "x", "n", "t"], `if n < 1 then (p, t, x) else ${chance(0.4) ? `if ${g("p")} < ${pick(["3", "j"])} then ${round("p", "i", "x", `t + ${g("q")}`)} else ` : ""}(${go})`]);
      }
      // A loop that only reads its arrays, with a call on the way that leaves
      // one elsewhere; and one that writes its own while a slice of it lives.
      const look = `look ${L}`, cut = `cut ${L}`, item = (a: string, i: string) => `first(item at(${a}, ${i}), else 0)`;
      defs.push([look, ["p", "q", "i", "n", "t"], `if n < 1 then t else ${look}(p, q, ${pick(["i + 1", lit("i * 5 + 1")])}, n - 1, ${lit(`t * 3 + ${aside}(p, i, ${pick(["1", "2"])}) + ${item("p", "i")} + first(remainder(${item("q", pick(["i", "n"]))} * 5 + i, ${pick(["2 - i", "n - 3"])}), else 3)`)})`]);
      defs.push([cut, ["p", "i", "n", "t"], `if n < 1 then (p, t) else (q = slice of array(p, ${pick(["0", "0", "1"])}, ${pick(["4", "n", "9"])}); u = replace in array(p, i, t + ${pick(["5", item("p", "n")])}); ${cut}(u, i + 1, n - 1, ${lit(`t * 3 + ${item("q", "i")} + ${item("u", pick(["i", "2"]))}`)}))`]);
      // A list of three values an item, made anew each round, some kept.
      if (rows) {
        const way = () => pick(["a < 5", "d < a", "b < 2.0", `${lit("d")} = 0`]);
        const made = () => `(${pick(["a", "a", lit("a * 5 - 3"), "d"])}, ${pick(["b", "b", "b * 0.5", "as float64(a)"])}, ${pick(["d", "d", lit("d * 3 + 1"), "a"])})`;
        defs.push([row, ["m"], `match m; (a, b, d) → (if ${way()} then ${made()} else if ${way()} then ${made()} else ${made()})`]);
        defs.push([`${row} first`, ["z"], `(z, as float64(z) * 0.5, z * 7)`]);
        defs.push([said, ["r", "j", "s"], `if j < 0 then s else ${said}(r, j - 1, (match item at(r, j, (0, as float64(0), 0)); (a, b, d) → s ++ show(a) ++ " " ++ show(b) ++ " " ++ show(d) ++ "; "))`]);
        defs.push([`${row} loop`, ["r", "i", "n", "t"], `if n < 1 then ${said}(r, 6, show(t)) else (q = ${pick([`map(map(r, ${row}), ${row})`, `map(map(r, ${row}), ${row})`, `map(r, ${row})`])}; ${row} loop(q, ${pick(["i + 1", "i", "i + 2"])}, n - 1, first(remainder(t * 3 + (match item at(${chance(0.8) ? "q" : "r"}, i, (0, as float64(0), 0)); (a, b, d) → ${pick(["a", "d", "a + d"])}), 1000003), else 0)))`]);
      }
      within = true;
      const lines: string[] = [], arrs = ["p", "q", "a"];
      let w = "w", t = "t", held = "held", m = 0;
      const v = ["i", "j", "b", "n"];
      for (let s = 0, k = pick([4, 4, 5, 6]); s < k; s++) {
        const a = chance(0.6) ? arrs[arrs.length - 1] : pick(arrs), id = `v${++m}`;
        const does = [
          () => { lines.push(`${id} = ${made(a, v)}`); arrs.push(id); },
          ...[0, 1, 2].map((k) => () => { lines.push(`${id} = ${k % 2 ? `${inner(1)}(${a}` : `${inner(0)}(array of(map(range(${pick(["6", "11"])}), (z) => z * ${pick(["3", "b", "50"])}))`}, ${pick(arrs)}, ${pick(["0", "i", "1"])}, ${pick(["j", "0", "2"])}, c, ${pick(["3", "8", "n"])}, 1)`, `${id}a = ${id}.first`, `${id}t = first(remainder(${t} * 3 + ${id}.second, 1000003), else 0)`); arrs.push(`${id}a`); t = `${id}t`; }),
          ...(rows ? [() => { lines.push(`${id} = ${own}(${w}, ${row} loop(map(range(${pick(["2", "7"])}), ${row} first), ${pick(["0", "1"])}, ${pick(["1", "4", "n"])}, 1))`); w = id; }] : []),
          () => { lines.push(`${id} = ${look}(${a}, ${pick(arrs)}, ${pick(["0", "i"])}, ${pick(["3", "6"])}, ${t})`); t = id; },
          () => { lines.push(`${id} = ${cut}(array of(map(range(${pick(["5", "9"])}), (z) => z * 3)), ${pick(["0", "1"])}, ${pick(["2", "6"])}, ${t})`, `${id}a = ${id}.first`, `${id}t = ${id}.second`); arrs.push(`${id}a`); t = `${id}t`; },
          () => { lines.push(`${id} = ${chance(0.3) ? `(if ${cond(a)} then ${wrote(a, v)} else ${pick(arrs)})` : wrote(a, v)}`); arrs.push(id); },
          () => { lines.push(`${id} = first(remainder(${t} * 3 + ${num(a, v)} + ${at(pick(arrs))}, 1000003), else 0)`); t = id; },
          () => { lines.push(`${id} = ${chance(0.5) ? `(if ${by("n")} = 0 then append([${a}], ${held}) else ${held})` : `append([${a}], ${held})`}`); held = id; },
          ...(nears ? [() => { lines.push(`${id} = ${own}(${w}, ${near}(${a}, c, ${pick(["0", "i", "2"])}))`); w = id; }] : []),
          ...(jsons ? [() => { lines.push(`${id} = ${own}(${w}, ${json}(${a}, ${w}))`); w = id; }] : []),
        ];
        // The records' loop and those that read, or write in place, are
        // always there.
        (s === 0 && rows ? does[4] : s === 1 ? does[1] : s < 4 ? does[(rows ? 3 : 2) + s] : pick(does))();
      }
      const last = arrs[arrs.length - 1];
      const next = `${name}(${pick([last, last, "a", "p"])}, ${pick(["q", "q", pick(arrs)])}, ${pick([held, held, "held"])}, ${pick(["i + 1", "i + 1", small("b"), "j"])}, ${pick(["j + 1", "j - 1", "i", small("b + j")])}, ${pick(["c", "c", "x"])}, ${w}, n - 1, first(remainder(${t} * 3 + ${pick([at(last), "b", at("p")])}, 1000003), else 0))`;
      defs.push([name, ["p", "q", "held", "i", "j", "x", "w", "n", "t"], `if n < 1 then (t, w, x, append([p, q], held)) else (match ${turn}(p, i, j, n, x); (a, b, c) → (${lines.join("; ")}; ${next}))`]);
      const start = () => pick([() => list("i"), () => `array of(copies(${pick(["17", "20"])}, ${pick(["0", "3", "255"])}))`, () => `array of(map(range(${pick(["5", "18"])}), (z) => z * 9))`, () => `slice of array(array of(map(range(30), (z) => z)), 3, ${pick(["6", "20"])})`])();
      for (let c = 0; c < 9; c++) cases.push(`y = ${start()}; r = ${name}(${pick([start(), start(), "y", "slice of array(y, 0, 30)"])}, ${pick(["y", "y", start()])}, ${pick(["copies(0, y)", "copies(0, y)", "[y]"])}, ${pick(SMALL)}, ${pick(SMALL)}, as float64(${pick(["0.5", "2", "0", "0 - 3"])}), "é", ${pick(["0", "1", "3", "9", "20"])}, 1); show(r) ++ show(y)`);
    } else if (kind === "n") {
      const of = `entry ${"abcdefgh"[f]}`, fl = chance(0.65);
      const e = fl ? pick([() => `divided or(${pick(["1.0", "2.5"])}, as float64(${int(["i", "j"], 3)}), ${pick(["0.0", "100.0"])})`, () => `as float64(${int(["i", "j"], 3)}) * 0.5`, () => `abs(as float64(${int(["i", "j"], 2)}))`])() : int(["i", "j"], 3);
      defs.push([of, ["i", "j"], e]);
      const step = pick(["j + 1", "j + 1", "j - 1", "j + 3", "j + i"]);
      defs.push([name, ["i", "j", "n", "t"], `if n < 1 then t else ${name}(${pick(["i", "i", "i + 1", "i - 1"])}, ${step}, n - 1, ${fl ? `t + ${of}(i, j)${chance(0.3) ? ` * ${of}(j, i)` : ""}` : chance(0.5) ? `t + ${of}(i, j)` : `first(remainder(t * 3 + ${of}(i, j), 2 ^ 61), else 0)`})`]);
      for (let c = 0; c < 10; c++) cases.push(`show(${name}(${pick(INTS)}, ${pick(INTS)}, ${pick(["0", "1", "7", "12"])}, ${fl ? "as float64(0.5)" : "0"}))`);
    } else {
      const cond = bound(["x", "y"], ["n"], 2), out = pick(["n", "n", "x", "y * 0.0"]);
      const next = `${name}(${flo(["x", "y"], [], 2)}, ${flo(["x", "y"], ["n"], 2)}, n + 1)`, other = pick(["x", "y", "0"]);
      const stop = `n > 11`.replace("n > 11", "11 < n"), num = out === "n";
      const A = num ? "n" : out, B = num ? "0 - 1" : "x";
      const s2 = chance(0.4) ? `s = ${up(["x", "y"])}; if ${pick(["4.0 < s", "s < 4.0", "1.0 < s"])} then ${chance(0.5) && !num ? "s" : A} else if ${stop} then ${B} else ${next}` : chance(0.5) ? `if ${cond} then ${A} else if ${stop} then ${B} else ${next}` : `if ${stop} then ${B} else if ${cond} then ${next} else ${A}`;
      defs.push([name, ["x", "y", "n"], s2]);
      for (let c = 0; c < 10; c++) cases.push(`show(${name}(${pick(FL)}, ${pick(FL)}, 0))`);
    }
  }
  return { defs, cases };
}

const word = (i: number) => `case ${String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26))}`;

// `seeds`, each with the shapes it picks from: each in a process of its own,
// as checking one's program keeps over a gigabyte until the process ends,
// and four in one ran out of memory on Check main. SEED=n runs that one here.
export function loops(file: string, seeds: [number, string][]): void {
  if (process.env.SEED) return check(Number(process.env.SEED), KINDS);
  for (const [seed, shapes] of seeds) test(`generated loops, seed ${seed}, shapes ${shapes} (I2011)`, { skip }, () => {
    const { NODE_TEST_CONTEXT: _, ...env } = process.env;
    const r = spawnSync(process.execPath, ["--test", "--test-reporter=tap", file], { env: { ...env, SEED: String(seed), KINDS: shapes }, encoding: "utf8", maxBuffer: 1 << 28 });
    assert.equal(r.status, 0, `${r.signal ?? ""}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /^# pass 1$/m);
  });
}

const check = (seed: number, shapes: string) => test(`generated loops, built by the command line: the evaluator, JavaScript, C and WebAssembly give the same text (I2011, seed ${seed})`, { skip }, () => {
  const { defs, cases } = SENT.includes(shapes[0]) ? sent(seed, shapes.split("")) : program(seed, shapes), top = mkdtempSync(join(tmpdir(), "fuzz-loops-")), dir = join(top, "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  // A name two library definitions share is asked about: the first one is as good.
  const ask = (name: string, args: Record<string, unknown>) => {
    const r = call(name, args), which = r.error && /Give `as` \((.*?)\)/.exec(r.text);
    if (which) for (const as of which[1].split('" or "').map((x) => x.replaceAll('"', ""))) if (!call(name, { ...args, as }).error) return;
    assert.ok(!r.error, `seed ${seed}, ${JSON.stringify(args)}: ${r.text}`);
  };
  ask("open", { path: dir });
  const define = (name: string, params: string[], text: string) => { ask("define", { name, kind: "function", params }); ask("replace", { at: name, find: "□", text }); };
  for (const [name, params, body] of defs) define(name, params, body);
  cases.forEach((c, i) => define(word(i), ["o"], c));
  // Workers start once something took long enough: a map that does, first.
  const warm = shapes.includes("w") ? "sum(map(range(8), (k) => walk(1500000, k))) < 0" : "";
  define("main", ["arguments"], `${warm && `if ${warm} then print("none") else { `}k = first(read whole number(item at(arguments, 0, "0")), else 0); ${cases.map((_, i) => `if k = ${i} then print(${word(i)}(k)) else `).join("")}print("none")${warm && " }"}`);

  const p = loadProgram(dir), info = infer(p.code, p.pres.names, undefined, p.options);
  assert.deepEqual(info.errors.map((e) => e.message), [], `seed ${seed}`);
  const out: string[] = [], r = makeRunner(p.code, info, { print: (x: string) => void out.push(x), names: p.pres.names });
  const wanted = cases.map((_, i) => {
    out.length = 0;
    try { for (const v of r.call(r.value(p.named(word(i))!), 0)) return [...out, String(v)].join("\n"); return "no answer"; }
    catch { return "stop"; }
  });

  const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1", ...(shapes === "x" && seed % 2 ? { TERS_SPLIT_LARGE: "40" } : {}) } as NodeJS.ProcessEnv, js = join(top, "o.mjs"), exe = join(top, "exe"), wasm = join(top, "o.wasm"), host = join(top, "run.mjs");
  writeFileSync(host, `import { WASI } from "node:wasi"; import { readFileSync } from "node:fs";
const w = new WASI({ version: "preview1", args: ["p", ...process.argv.slice(3)], returnOnExit: true });
const { instance } = await WebAssembly.instantiate(readFileSync(process.argv[2]), w.getImportObject());
process.exitCode = w.start(instance);
`);
  // Of the kind w, odd seeds share every job they can, and hand freed cells
  // on in lists of 16: as written, such small programs hardly would. The C
  // is changed on its way to the compiler.
  const sharing = shapes.includes("w") && seed % 2 === 1;
  if (sharing) {
    env.REAL_CC = process.env.CC ?? "cc";
    writeFileSync(env.CC = join(top, "cc"), `#!/bin/sh
for f in "$@"; do case "$f" in *.c) sed 's/^static int lab_par_ahead(.*{$/&\\n  return 1;/' "$f" > "$f.new" && mv "$f.new" "$f"; ! grep -q lab_par_ahead "$f" || grep -q '^  return 1;$' "$f" || { echo "lab_par_ahead has moved" >&2; exit 1; };; esac; done
exec $REAL_CC -DLAB_SPARE=16 ${process.env.SANITIZE ? `-g -fsanitize=${process.env.SANITIZE}` : ""} "$@"
`, { mode: 0o755 });
  }
  const said = ([["compile", js, [process.execPath, js]], ["native", exe, [exe]], ["wasi", wasm, [process.execPath, "--no-warnings", host, wasm]]] as const).filter(([how]) => !TARGETS || TARGETS.includes(how)).map(([how, out, run]) => {
    const b = spawnSync(process.execPath, [ters, how, dir, "-o", out], { env, encoding: "utf8" });
    assert.equal(b.status, 0, `seed ${seed}, ${how}: ${b.stderr}`);
    return cases.map((_, i) => {
      const o = spawnSync(run[0], [...run.slice(1), String(i)], { encoding: "utf8", timeout: 60_000, env: sharing ? { ...process.env, TERS_WORKERS: "3", TERS_BRANCHES: "wait,send" } : process.env });
      // A crash is not a stop with a reason.
      if (o.signal || /unreachable|RangeError|TypeError|CompileError|illegal cast|out of bounds/.test(o.stderr)) return `crashed: ${o.signal ?? o.stderr.slice(0, 300)}`;
      return o.status === 0 ? o.stdout.replace(/\n$/, "") : "stop";
    });
  });
  const differ = cases.flatMap((c, i) => {
    const got = said.map((s) => s[i]);
    if (got.every((g) => g === "stop")) return [];
    return got.flatMap((g, t) => (g === wanted[i] || (wanted[i] === "stop" && !g.startsWith("crashed")) ? [] : [`seed ${seed}, ${(TARGETS ?? ["JavaScript", "C", "WebAssembly"])[t]}: ${c}\n  is ${wanted[i]}\n  gave ${g}`]));
  });
  assert.deepEqual(differ, [], defs.map(([n, ps, b]) => `${n}(${ps.join(", ")}) = ${b}`).join("\n"));
});
