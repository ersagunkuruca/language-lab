// Representation regret (I9047, the fourth outside review's measure): a
// program compiled with each way of storing a List and a Map the library
// has, held alone or together (as a .decisions file's `held` line holds
// them; the rest as the chooser picks), against the
// chooser's own pick, timed on the program's bench inputs. Regret is the
// chosen way's time over the fastest's; the gap is the fastest's over the
// hand JS's. A way the program can't be stored in is said and skipped,
// and one that prints or writes otherwise than the hand JS is not counted.
// `node compiler/gaps/bench-regret.ts [plotter|crew|typeset|bazaar] [sizes…]`,
// RUNS (default 3). Without a program, all four at their first size.
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { LIST } from "../../ters/src/lang/std.ts";
import * as plotter from "./plotter.ts";
import * as crew from "./crew.ts";
import * as typeset from "./typeset.ts";
import * as bazaar from "./bazaar.ts";

type Way = (args: string[], files: Record<string, string>) => unknown;
type Held = ReadonlyMap<string, string> | undefined;
interface Bench { ways: (held: Held) => Promise<{ core: Way; ideal: Way }>; input: (size: string) => [string[], Record<string, string>]; sizes: string[] }
const BENCHES: Record<string, Bench> = {
  plotter: { ways: (h) => plotter.ways(h), sizes: ["32x8", "128x24", "256x32"], input: (s) => { const [w, n] = s.split("x").map(Number); return [["scene.txt", "out.png"], { "scene.txt": plotter.scene(w, n) }]; } },
  crew: { ways: (h) => crew.ways(h), sizes: ["200", "1000"], input: (s) => [["plan.txt"], { "plan.txt": crew.plan(Number(s)) }] },
  typeset: { ways: (h) => typeset.ways(h) as never, sizes: ["100", "300"], input: (s) => [[s, "300"], {}] },
  bazaar: { ways: (h) => bazaar.ways(h) as never, sizes: ["10000", "50000"], input: (s) => [[s], {}] },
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
for (const [name, sizes] of picked) {
  const b = BENCHES[name];
  const compiled: [string, Way][] = [];
  let ideal: Way | undefined;
  for (const [label, held] of choices) {
    try { const w = await b.ways(held); compiled.push([label, w.core]); ideal ??= w.ideal; }
    catch (e) { console.log(`${name}  ${label}: not stored so here (${String(e).split("\n")[0].slice(0, 120)})`); }
  }
  for (const size of sizes) {
    const [args, files] = b.input(size);
    const want = JSON.stringify(ideal!(args, files)), hand = median(() => ideal!(args, files));
    const times = compiled.map(([label, way]) => {
      let same = false;
      try { same = JSON.stringify(way(args, files)) === want; } catch { return { label, ms: NaN, same }; }
      return { label, ms: same ? median(() => way(args, files)) : NaN, same };
    });
    const ok = times.filter((t) => t.same), best = ok.reduce((a, t) => t.ms < a.ms ? t : a, ok[0]), chosen = times.find((t) => t.label === "chosen")!;
    for (const t of [...times].sort((a, c) => (a.ms || Infinity) - (c.ms || Infinity))) console.log(`${name} ${size.padStart(6)}  ${t.label.padEnd(44)} ${t.same ? `${t.ms.toFixed(1).padStart(9)} ms  ${(t.ms / hand).toFixed(2).padStart(6)}x hand` : "  (differs from the hand JS, or fails)"}`);
    console.log(`${name} ${size.padStart(6)}  hand JS ${hand.toFixed(1).padStart(46)} ms   regret ${(chosen.ms / best.ms).toFixed(2)}x (best ${best.label}), gap ${(best.ms / hand).toFixed(2)}x`);
  }
}
