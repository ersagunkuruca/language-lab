// Representation regret (I9047, the fourth outside review's measure): a
// program compiled with each way of storing a List and a Map the library
// has, held alone or together (as a .decisions file's `held` line holds
// them; the rest as the chooser picks), against the
// chooser's own pick, timed on the program's bench inputs. Regret is the
// chosen way's time over the fastest's; the gap is the fastest's over the
// hand JS's. A way the program can't be stored in is said and skipped,
// and one that prints or writes otherwise than the hand JS is not counted.
// Beside each time, what the chooser reckons the way costs (represent.ts
// `choose`, which picks the least, I9047b): List's jobs, then Map's, each
// a count at each order, highest first, for the type's rows over the
// whole program (a Map stored by key type is reckoned as one here).
// `node compiler/gaps/bench-regret.ts [plotter|crew|typeset|bazaar] [sizes…]`,
// RUNS (default 3). Without a program, all four at their first size.
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { LADDER, possible, type Cost } from "../../ters/src/lang/cost.ts";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { choose } from "../../ters/src/lang/represent.ts";
import { LIST } from "../../ters/src/lang/std.ts";
import * as plotter from "./plotter.ts";
import * as crew from "./crew.ts";
import * as typeset from "./typeset.ts";
import * as bazaar from "./bazaar.ts";

type Way = (args: string[], files: Record<string, string>) => unknown;
type Held = ReadonlyMap<string, string> | undefined;
interface Bench { folder: string; ways: (held: Held) => Promise<{ core: Way; ideal: Way }>; input: (size: string) => [string[], Record<string, string>]; sizes: string[] }
const BENCHES: Record<string, Bench> = {
  plotter: { folder: plotter.folder, ways: (h) => plotter.ways(h), sizes: ["32x8", "128x24", "256x32"], input: (s) => { const [w, n] = s.split("x").map(Number); return [["scene.txt", "out.png"], { "scene.txt": plotter.scene(w, n) }]; } },
  crew: { folder: crew.folder, ways: (h) => crew.ways(h), sizes: ["200", "1000"], input: (s) => [["plan.txt"], { "plan.txt": crew.plan(Number(s)) }] },
  typeset: { folder: typeset.folder, ways: (h) => typeset.ways(h) as never, sizes: ["100", "300"], input: (s) => [[s, "300"], {}] },
  bazaar: { folder: bazaar.folder, ways: (h) => bazaar.ways(h) as never, sizes: ["10000", "50000"], input: (s) => [[s], {}] },
};
const MAP = "std.map";
const [first, ...rest] = process.argv.slice(2);
const picked = first && BENCHES[first] ? [[first, rest.length ? rest : BENCHES[first].sizes] as const] : Object.entries(BENCHES).map(([n, b]) => [n, b.sizes.slice(0, 1)] as const);
const runs = Number(process.env.RUNS ?? 3);
const median = (f: () => unknown) => {
  f();
  const ms: number[] = [];
  for (let i = 0; i < runs; i++) { const t = performance.now(); f(); ms.push(performance.now() - t); }
  return ms.sort((a, b) => a - b)[Math.floor(ms.length / 2)];
};
const rowsOf = (of: string) => LIBRARY.reps.filter((r) => r.of === of).map((r) => r.name);
const choices: [string, Held][] = [["chosen", undefined]];
for (const l of rowsOf(LIST)) choices.push([l, new Map([[LIST, l]])]);
for (const l of rowsOf(LIST)) for (const m of rowsOf(MAP)) choices.push([`${l} / ${m}`, new Map([[LIST, l], [MAP, m]])]);
// `2 n² + 7 n log n`, the orders from n up: below it, a job run a few times.
const said = (c: Cost) => possible(c) ? LADDER.map((o, i) => (c[i] ? `${c[i]} ${o}` : "")).slice(LADDER.indexOf("n")).filter(Boolean).reverse().join(" + ") || "under n" : "can't";
// What the chooser reckons each row costs, by type and row, and the one it
// takes to be least.
function reckoned(folder: string) {
  const p = loadProgram(folder), main = p.own.defs.find((d) => p.pres.names[d] === "main")!;
  return new Map([LIST, MAP].map((t) => {
    const c = choose(p.code, main, LIBRARY.reps.filter((r) => r.of === t));
    return [t, { least: c.rep.name, costs: new Map(c.table.map((r) => [r.rep, said(r.cost)])) }] as const;
  }));
}
for (const [name, sizes] of picked) {
  const b = BENCHES[name];
  const costs = reckoned(b.folder);
  const cost = (held: Held) => held ? [LIST, MAP].filter((t) => held.has(t)).map((t) => `${t === LIST ? "List" : "Map"} ${costs.get(t)!.costs.get(held.get(t)!)}`).join("; ") : `least: ${[LIST, MAP].map((t) => costs.get(t)!.least).join(" / ")}`;
  const compiled: [string, Way, Held][] = [];
  let ideal: Way | undefined;
  for (const [label, held] of choices) {
    try { const w = await b.ways(held); compiled.push([label, w.core, held]); ideal ??= w.ideal; }
    catch (e) { console.log(`${name}  ${label}: not stored so here (${String(e).split("\n")[0].slice(0, 120)})`); }
  }
  const dropped = new Set<string>();
  for (const size of sizes) {
    const [args, files] = b.input(size);
    const want = JSON.stringify(ideal!(args, files)), hand = median(() => ideal!(args, files));
    // A way 5 times slower than the chosen one on its first run (sorted
    // lists, up to 1,800 times) is timed by that run, and not run at the next sizes: it
    // can't be the best.
    let slow = Infinity;
    const times = compiled.filter(([label]) => !dropped.has(label)).map(([label, way, held]) => {
      let same = false;
      const t = performance.now();
      try { same = JSON.stringify(way(args, files)) === want; } catch { return { label, ms: NaN, same, held }; }
      const once = performance.now() - t;
      if (once > slow) dropped.add(label);
      const ms = !same ? NaN : once > slow ? once : median(() => way(args, files));
      if (label === "chosen") slow = 5 * once;
      return { label, ms, same, held };
    });
    const ok = times.filter((t) => t.same), best = ok.reduce((a, t) => t.ms < a.ms ? t : a, ok[0]), chosen = times.find((t) => t.label === "chosen")!;
    for (const t of [...times].sort((a, c) => (a.ms || Infinity) - (c.ms || Infinity))) console.log(`${name} ${size.padStart(6)}  ${t.label.padEnd(44)} ${t.same ? `${t.ms.toFixed(1).padStart(9)} ms  ${(t.ms / hand).toFixed(2).padStart(6)}x hand` : "  (differs from the hand JS, or fails)"}  ${cost(t.held)}`);
    console.log(`${name} ${size.padStart(6)}  hand JS ${hand.toFixed(1).padStart(46)} ms   regret ${(chosen.ms / best.ms).toFixed(2)}x (best ${best.label}), gap ${(best.ms / hand).toFixed(2)}x`);
  }
}
