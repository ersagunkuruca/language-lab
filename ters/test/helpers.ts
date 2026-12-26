import { freshId, type Code, type Id, nodeIds } from "../src/model.ts";

// The same program with every one of its own ids replaced by a fresh one:
// what writing it again would give. Hashes must not tell the two apart.
export function reId(own: Code): { code: Code; ids: Map<Id, Id> } {
  const ids = new Map(nodeIds(own.nodes).map((id) => [id, freshId()]));
  let text = JSON.stringify(own);
  for (const [a, b] of ids) text = text.split(`"${a}"`).join(`"${b}"`);
  return { code: JSON.parse(text), ids };
}

// Float64 pairs where tolerance, wholeness or size made equal's old meanings
// differ (test/equality.test.ts, compiler/test/equality.test.ts).
export const PAIRS: [number, number][] = [
  [1e12, 1e12 + 1], [1e12, 1e12], [2 ** 53, 2 ** 53 + 2], [0.1 + 0.2, 0.3], [1, 1 + 1e-12], [1e-12, 0],
  [0, -0], [5, 5.000000001], [1e20, 1e20 + 1e5], [Math.PI, 3.141592653589793], [3, 4],
];

// The big sweeps ("for every part of an example, a law holds") check a
// slice per change and all of it in the nightly run (TESTING.md, T3).
// SWEEP=all checks everything; otherwise every SWEEP-th item (8 when
// unset), starting at SWEEP_AT. CI passes its run number as SWEEP_AT, so
// eight runs in a row cover the whole sweep.
const SLICES = process.env.SWEEP === "all" ? 1 : Math.max(1, Number(process.env.SWEEP) || 8);
const AT = Number(process.env.SWEEP_AT) || 0;
export const sweepShare = 1 / SLICES;
export const inSweep = (i: number) => (i + AT) % SLICES === 0;
export const sweep = <T,>(items: T[]): T[] => items.filter((_, i) => inSweep(i));

// Each sweep also checks a fixed number of things per change (T12): a slice
// grew with the library (a target tries every filling the palette offers),
// so a slice is held to `n` of its items, spread over it and rotating with
// SWEEP_AT. SWEEP=all checks everything.
export const SWEEP_CAP = process.env.SWEEP === "all" ? Infinity : 40;
export const capped = <T,>(items: T[], n = SWEEP_CAP): T[] => {
  if (items.length <= n) return items;
  const step = items.length / n;
  return Array.from({ length: n }, (_, j) => items[(Math.floor(j * step) + AT) % items.length]);
};


// A seeded generator for tests' random inputs: mulberry32 (Tommy Ettinger,
// public domain, https://gist.github.com/tommyettinger/46a874533244883189143505d203312c),
// in 32-bit integer steps, so every bit is used and the same seed gives the
// same numbers on every machine. The tests used to step an LCG
// (seed * 1103515245 + 12345) in Float64, whose product passes 2^53: its
// low bits were lost, so seed % n fell into a short cycle that gave a
// few values (third outside review, 2026-12-20; I9017).
export function seeded(seed: number) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] };
}
