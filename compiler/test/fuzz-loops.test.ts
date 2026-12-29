// Generated loops on every target, built as the command line builds them
// (I2011). fuzz.test.ts lowers its programs itself, so the passes only
// ters/cli/main.ts runs on them never see one: loop-puts.ts,
// untagged-ints.ts, narrow-loops.ts, late-checks.ts and others. These are
// loops of the shapes those passes rewrite:
//   a  arrays replaced in place, held outside the loop or not, read and
//      replaced at and past their ends;
//   n  counts and sums of counts near the overflow limits;
//   f  Float64s going to infinity or NaN, sums of squares against a bound.
// The evaluator's text is the meaning; compiled JavaScript, C and
// WebAssembly must give the same. A program is 8 loops and some 70 calls,
// about 30 s. SEED=n runs another one, KINDS=a (or n, f) only that shape.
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

const ters = join(import.meta.dirname, "../../ters/cli/ters.ts");
const SEEDS = process.env.SEED ? [Number(process.env.SEED)] : [7, 11];

// The seed's loops, each a name, its inputs and its body, and the calls.
function program(seed: number): { defs: [string, string[], string][]; cases: string[] } {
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

  const kinds = (process.env.KINDS ?? "aaannff").split("");
  for (let f = 0; f < 8; f++) {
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

for (const seed of SEEDS) test(`generated loops, built by the command line: the evaluator, JavaScript, C and WebAssembly give the same text (I2011, seed ${seed})`, { skip }, () => {
  const { defs, cases } = program(seed), top = mkdtempSync(join(tmpdir(), "fuzz-loops-")), dir = join(top, "p");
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
  define("main", ["arguments"], `k = first(read whole number(item at(arguments, 0, "0")), else 0); ${cases.map((_, i) => `if k = ${i} then print(${word(i)}(k)) else `).join("")}print("none")`);

  const p = loadProgram(dir), info = infer(p.code, p.pres.names, undefined, p.options);
  assert.deepEqual(info.errors.map((e) => e.message), [], `seed ${seed}`);
  const r = makeRunner(p.code, info, { print: () => {}, names: p.pres.names });
  const wanted = cases.map((_, i) => {
    try { for (const v of r.call(r.value(p.named(word(i))!), 0)) return String(v); return "no answer"; }
    catch { return "stop"; }
  });

  const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" }, js = join(top, "o.mjs"), exe = join(top, "exe"), wasm = join(top, "o.wasm"), host = join(top, "run.mjs");
  writeFileSync(host, `import { WASI } from "node:wasi"; import { readFileSync } from "node:fs";
const w = new WASI({ version: "preview1", args: ["p", ...process.argv.slice(3)], returnOnExit: true });
const { instance } = await WebAssembly.instantiate(readFileSync(process.argv[2]), w.getImportObject());
process.exitCode = w.start(instance);
`);
  const said = ([["compile", js, [process.execPath, js]], ["native", exe, [exe]], ["wasi", wasm, [process.execPath, "--no-warnings", host, wasm]]] as const).map(([how, out, run]) => {
    const b = spawnSync(process.execPath, [ters, how, dir, "-o", out], { env, encoding: "utf8" });
    assert.equal(b.status, 0, `seed ${seed}, ${how}: ${b.stderr}`);
    return cases.map((_, i) => {
      const o = spawnSync(run[0], [...run.slice(1), String(i)], { encoding: "utf8", timeout: 60_000 });
      // A crash is not a stop with a reason.
      if (o.signal || /unreachable|RangeError|TypeError|illegal cast|out of bounds/.test(o.stderr)) return `crashed: ${o.signal ?? o.stderr.slice(0, 300)}`;
      return o.status === 0 ? o.stdout.replace(/\n$/, "") : "stop";
    });
  });
  const differ = cases.flatMap((c, i) => {
    const got = said.map((s) => s[i]);
    if (got.every((g) => g === "stop")) return [];
    return got.flatMap((g, t) => (g === wanted[i] || (wanted[i] === "stop" && !g.startsWith("crashed")) ? [] : [`seed ${seed}, ${["JavaScript", "C", "WebAssembly"][t]}: ${c}\n  is ${wanted[i]}\n  gave ${g}`]));
  });
  assert.deepEqual(differ, [], defs.map(([n, ps, b]) => `${n}(${ps.join(", ")}) = ${b}`).join("\n"));
});
