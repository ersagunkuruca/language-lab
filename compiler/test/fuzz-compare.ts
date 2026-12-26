// One generated program on every engine, each compared with the evaluator:
// what fuzz.test.ts (C101) runs on each seed and names.test.ts (I9015) on
// each renaming.

import assert from "node:assert/strict";
import { makeRunner, toList, type Value } from "../../ters/src/lang/run.ts";
import { norm } from "../../ters/src/lang/int.ts";
import { CONS, NIL } from "../../ters/src/lang/std.ts";
import type { Id } from "../../ters/src/model.ts";
import { isData, lowerScalar, type LType } from "../src/scalar.ts";
import { emitWasm, fromText, instantiate, toInt } from "../src/wasm.ts";
import { FAIL, Unsupported, loadCoreJs } from "../src/core-js.ts";
import { build, skip } from "./c-harness.ts";
import { withLibraryRepresentations } from "../../ters/src/lang/library-reps.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { checkOptions } from "../../ters/src/lang/load.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import type { program } from "./fuzz-programs.ts";

export const HOLDS = Number(process.env.FUZZ_HOLDS ?? 2);
// A small seeded generator for the holds (mulberry32, as fuzz-programs.ts's).
const rng = (seed: number) => { let a = seed >>> 0; return <T>(xs: T[]): T => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return xs[Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * xs.length)]; }; };
// The inputs every definition is called with.
// The last: Ints past 64 bits and a Float64 near the top (C115).
// FUZZ_LONG=n adds a list of n items (C128): recursion that isn't a tail
// call, maps, folds and sorts over it, where an engine's stack shows. Off by
// default: at a thousand items, seeds 2 and 9 ran out of memory and a sweep
// of 40 seeds took over half an hour (a generated program may grow a list
// at each step of a recursion, as append(xs, xs) does).
const LONG = Number(process.env.FUZZ_LONG ?? 0);
export const INPUTS: [number, bigint, bigint[]][] = [[0, 0n, []], [2.5, 3n, [1n, 2n, 3n]], [-1, -2n, [5n, -4n]], [1e300, 2n ** 64n + 1n, [2n ** 62n, -(2n ** 63n), 7n]], ...(LONG ? [[0.5, 1n, Array.from({ length: LONG }, (_, i) => BigInt((i * 7919) % 201 - 100))] as [number, bigint, bigint[]]] : [])];

export type Program = ReturnType<typeof program>;
// A difference: definition g<i> on input j, in an engine (its tag says
// through which representations), and how it reads.
export type Difference = { i: number; j: number; engine: string; text: string };

// Every engine on p's definitions (`only`: those of these indices), each
// compared with the evaluator; throws where an engine refuses p.
export async function compare(p: Program, SEED: number, only?: number[], holds = HOLDS) {
  const pick = only ?? p.defs.map((_, i) => i);
  const r = makeRunner(p.code, p.info, { print: () => {}, names: p.names });
  const args = (x: number, n: bigint, xs: bigint[]): Value[] => [x, norm(n), toList(xs.map(norm))];
  const said = (i: number, inp: unknown[]) => `seed ${SEED}, g${i}(${inp.map(String).join(", ")})`;
  // A stop (an overflow) is "stop" on every engine; its words may differ.
  const stopped = (f: () => unknown): unknown => { try { return f(); } catch { return "stop"; } };
  const want: unknown[][] = [];
  for (const i of pick) want[i] = INPUTS.map(([x, n, xs]) => stopped(() => {
    for (const v of r.call(r.value(p.defs[i].def), ...args(x, n, xs))) return v as unknown as string;
    return "no answer";
  }));

  // Every difference, by engine, so one run shows them all.
  const differ: Difference[] = [];
  let held_ = 0;
  // What JavaScript from the core IR doesn't run yet (C137c).
  const unsupported = new Set<string>(); let compared = 0;
  // An overflow nobody uses may not be reported (FLOAT-VALUES-2026-11-01
  // §2): where the evaluator stops, a compiled engine that checked later
  // may give an answer. The other way round is a difference.
  const check = (got: unknown, i: number, j: number, engine: string) => { if (got !== want[i][j] && want[i][j] !== "stop") differ.push({ i, j, engine, text: `${said(i, INPUTS[j])} in ${engine}: ${String(got)}, the evaluator ${String(want[i][j])}` }); };

  // Each engine on a program: the one generated, or the one with the
  // representations the chooser picks (C118).
  // `entry`: call e(x, n, j), whose list the program holds (C120), so a
  // list stored another way never comes in from outside.
  type Built = { code: typeof p.code; info: typeof p.info; names: typeof p.names };
  const engines = async (q: Built, tag: string, js = true, native = true, entry = false) => {
    const roots = pick.map((i) => (entry ? p.entries[i] : p.defs[i].def));
    // JavaScript printed from the core IR (C137c), lowered as `ters compile
    // --core` lowers it (`host`: the evaluator's builtins where the core IR
    // has none). What it can't run yet throws Unsupported, and isn't compared.
    if (js) {
    const hosted = lowerScalar(q.code, q.info, q.names, roots, { data: true, host: true });
    assert.deepEqual([...hosted.refused.entries()].map(([d, why]) => `${q.names[d]}: ${why}`), [], `seed ${SEED}${tag}, host`);
    const cj = loadCoreJs(hosted);
    roots.map((def) => hosted.funcs.findIndex((g) => g.def === def && !g.inner)).forEach((fi, at) => INPUTS.forEach(([x, n, xs], j) => {
      const i = pick[at];
      let got: unknown;
      try { got = cj[fi](x, norm(n), entry ? norm(BigInt(j)) : toList(xs.map(norm))); } catch (e) {
        if (e instanceof Unsupported) { unsupported.add(e.message); return; }
        got = e === FAIL ? "no answer" : "stop";
      }
      compared++; check(got, i, j, `JavaScript from the core IR${tag}`);
    }));
    }

    if (!native) return;

    const lowered = lowerScalar(q.code, q.info, q.names, roots, { data: true });
    assert.deepEqual([...lowered.refused.entries()].map(([d, why]) => `${q.names[d]}: ${why}`), [], `seed ${SEED}${tag}`);
    const fns = roots.map((def) => lowered.funcs.findIndex((g) => g.def === def && !g.inner));
    {
    const m = emitWasm(lowered), w = await instantiate(m) as unknown as Record<string, (...a: unknown[]) => unknown>;
    // A List Int made by the module's own makers, from the end.
    const list = (xs: bigint[], t: LType): unknown => {
      if (!isData(t)) throw new Error("not a list");
      const maker = (v: Id) => { const c = t.cases.find((x) => x.variant === v)!; return (w[`${t.name}.${c.name}(${t.key})`] ?? w[`${t.name}.${c.name}`]) as (...a: unknown[]) => unknown; };
      return xs.reduceRight<unknown>((l, x) => maker(CONS)(toInt(w, x), l), maker(NIL)());
    };
    fns.forEach((fi, at) => {
      // Its export, which isn't its name where two share one (I9015).
      const f = lowered.funcs[fi], i = pick[at], as = m.exports[lowered.funcs.slice(0, fi).filter((g) => !g.budgeted && !g.inner).length];
      INPUTS.forEach(([x, n, xs], j) => {
        check(stopped(() => fromText(w, w[as](x, toInt(w, n), entry ? toInt(w, BigInt(j)) : list(xs, f.params[2])) as never)), i, j, `WebAssembly${tag}`);
      });
    });
    }

    if (!skip) {
    const calls = fns.flatMap((fi) => INPUTS.map(([x, n, xs], j): [number, Value[]] => [fi, entry ? [x, norm(n), norm(BigInt(j))] : args(x, n, xs)]));
    const got = build(lowered)(calls);
    calls.forEach(([fi], c) => {
      const [i, j] = [pick[Math.floor(c / INPUTS.length)], c % INPUTS.length];
      const v = got[c].value as unknown;
      check(v && typeof v === "object" && "aborted" in v ? "stop" : v, i, j, `C${tag}`);
      if (got[c].live !== 0) differ.push({ i, j, engine: `C${tag}, cells`, text: `${said(i, INPUTS[j])} in C${tag}: ${got[c].live} cells left (${lowered.funcs[fi].name})` });
    });
    }
  };
  await engines(p, "");
  // Through the chooser (C118): Map and Set as trees everywhere, as hash
  // tables where the host has a Map (the evaluator and compiled
  // JavaScript); WebAssembly and C take what they would.
  for (const hostMaps of [true, false]) {
    const c = withLibraryRepresentations(p.code, p.info, p.names, p.main, p.own, [], { hostMaps });
    if (!c.chosen.length) continue;
    const info = infer(c.code, c.names, undefined, { ...checkOptions, insiders: [...checkOptions.insiders!, ...c.insiders] });
    assert.deepEqual(info.errors.map((e) => e.message), [], `seed ${SEED}, ${c.chosen.join(", ")}`);
    const tag = ` (${c.chosen.join(", ")})`;
    if (hostMaps) {
      const rc = makeRunner(c.code, info, { print: () => {}, names: c.names });
      pick.forEach((i) => INPUTS.forEach(([x, n], j) => check(stopped(() => { for (const v of rc.call(rc.value(p.entries[i]), x, norm(n), norm(BigInt(j)))) return v as unknown as string; return "no answer"; }), i, j, `the evaluator${tag}`)));
    }
    await engines({ code: c.code, info, names: c.names }, tag, hostMaps, !hostMaps, true);
  }
  // C's and WebAssembly's own Map and Set tables (C63h to C63k).
  {
    const c = withLibraryRepresentations(p.code, p.info, p.names, p.main, p.own, [], { tables: true });
    if (c.chosen.some((x) => x.includes("hash table"))) {
      const info = infer(c.code, c.names, undefined, { ...checkOptions, insiders: [...checkOptions.insiders!, ...c.insiders] });
      assert.deepEqual(info.errors.map((e) => e.message), [], `seed ${SEED}, ${c.chosen.join(", ")}`);
      await engines({ code: c.code, info, names: c.names }, ` (${c.chosen.join(", ")})`, false, true, true);
    }
  }
  // Decisions held at random (T18e): each combination holds Map, Set and
  // List each as one of the rows a person may hold in the program's
  // `.decisions` (L280c); every engine must still print what the evaluator
  // prints. A hold the chooser refuses here ("can't be held") is skipped.
  // FUZZ_HOLDS=n tries n combinations (default 2). Influence: rustc's
  // harness in Ephyra's case studies, each case under random pass toggles.
  const pickHold = rng(SEED * 7919 + 17);
  const rows = new Map<Id, string[]>();
  for (const r of LIBRARY.reps) if (["Map", "Set", "List"].includes(LIBRARY.names[r.of])) rows.set(r.of, [...(rows.get(r.of) ?? []), r.name]);
  for (let h = 0; h < holds; h++) {
    const held = new Map([...rows].map(([of, names]) => [of, pickHold(names)] as [Id, string]));
    let c: ReturnType<typeof withLibraryRepresentations> | undefined;
    // A type the chooser refuses to hold so is let go, the rest kept.
    while (held.size && !c) {
      try { c = withLibraryRepresentations(p.code, p.info, p.names, p.main, p.own, [], { hostMaps: true, held }); }
      catch (e) {
        const m = /^(\S+) can't be held/.exec((e as Error).message), of = m && [...held.keys()].find((t) => LIBRARY.names[t] === m[1]);
        if (!of) throw e;
        held.delete(of);
      }
    }
    if (!c?.chosen.length) continue;
    const tag = ` (held ${[...held].map(([of, name]) => `${LIBRARY.names[of]} as ${name}`).join(", ")})`;
    const info = infer(c.code, c.names, undefined, { ...checkOptions, insiders: [...checkOptions.insiders!, ...c.insiders] });
    assert.deepEqual(info.errors.map((e) => e.message), [], `seed ${SEED}${tag}`);
    const rc = makeRunner(c.code, info, { print: () => {}, names: c.names });
    pick.forEach((i) => INPUTS.forEach(([x, n], j) => check(stopped(() => { for (const v of rc.call(rc.value(p.entries[i]), x, norm(n), norm(BigInt(j)))) return v as unknown as string; return "no answer"; }), i, j, `the evaluator${tag}`)));
    // An engine refusing a program under a hold a person may write is a
    // difference too: the chooser should have refused the hold instead.
    for (const [js, native] of [[true, false], [false, true]]) {
      try { await engines({ code: c.code, info, names: c.names }, tag, js, native, true); }
      catch (e) { differ.push({ i: -1, j: -1, engine: `${js ? "JavaScript" : "WebAssembly and C"}${tag}`, text: `seed ${SEED}${tag}: ${js ? "JavaScript from the core IR" : "WebAssembly and C"} refused: ${(e as Error).message.split("\n").filter((l) => /^\s*[+-]? *'/.test(l)).map((l) => l.trim().replace(/^[+-]\s*/, "")).join(" ") || (e as Error).message}` }); }
    }
    held_++;
  }
  return { differ, compared, unsupported, held: held_, want };
}
