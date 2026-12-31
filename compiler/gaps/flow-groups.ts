// Which Lists and Maps of a program can never meet, what each such group
// would be stored as by its own jobs, and what the chooser stores the whole
// as today (I1609 step 1, ters/src/lang/flow-groups.ts). A report: nothing
// is stored differently for it. For compiled JavaScript.
// `node compiler/gaps/flow-groups.ts [-v] <folder>…`
import { basename, isAbsolute, relative, join } from "node:path";
import { represented } from "../../ters/cli/represented.ts";
import { flowGroups, type FlowGroup } from "../../ters/src/lang/flow-groups.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { onChoice } from "../../ters/src/lang/library-reps.ts";
import { load } from "../src/program.ts";
import { choose, representationsIn, type Representation } from "../../ters/src/lang/represent.ts";
import { LIST } from "../../ters/src/lang/std.ts";
import type { Id } from "../../ters/src/model.ts";

const TYPES = [LIST, "std.map", "std.set"].filter((t) => LIBRARY.reps.some((r) => r.of === t));
const args = import.meta.main ? process.argv.slice(2) : [], verbose = args.includes("-v");
export interface Grouped { of: string; ways: Map<string, FlowGroup[]>; now: string[]; took: number; whole: number; odd: Map<string, number>; rs: Representation[]; label: (d: Id) => string }
export function grouped(folder: string): Grouped[] {
    const name = basename(folder), out: Grouped[] = [];
    const p = load(isAbsolute(folder) ? relative(join(import.meta.dirname, "../../ters/examples"), folder) : folder), main = p.named("main");
    const told: Parameters<NonNullable<typeof onChoice.tell>>[] = [], rows = new Map<Id, Representation[]>();
    onChoice.tell = (...a) => { told.push(a); };
    onChoice.rows = (of, rs) => { if (!rows.has(of)) rows.set(of, rs); };
    const t0 = performance.now();
    const r = represented({ title: name, code: p.code, own: p.own.defs, names: p.pres.names, info: p.info, reps: representationsIn(p.code, p.info, p.pres.names, p.own.defs), options: p.options } as never, main, true) as { chosen?: string[]; picks?: unknown };
    const whole = performance.now() - t0;
    onChoice.tell = onChoice.rows = undefined;
    const now = r.chosen ?? [];
    // Maps and Sets are chosen first, and Lists last, on what storing those
    // made: a walk of the program for each of the two.
    for (const tys of [TYPES.filter((x) => x !== LIST), [LIST]]) {
      const at = tys[0] === LIST ? told.at(-1) : told[0];
      if (!at) continue;
      const [code, info, names, m, , asked] = at;
      const waysOf = new Map(tys.map((ty) => [ty, rows.get(ty) ?? LIBRARY.reps.filter((x) => x.of === ty && x.canonical)]));
      const others = (own: (ty: Id) => boolean) => asked.filter((x) => !own(x.of)).flatMap((x) => Object.keys(x.impl));
      // A type the program does nothing with has nothing to group.
      const used = tys.filter((ty) => choose(code, m, waysOf.get(ty)!, undefined, others((x) => x === ty)).jobs.length);
      if (!used.length) continue;
      const t = performance.now(), g = flowGroups(code, info, [m], new Map(used.map((ty) => [ty, waysOf.get(ty)!])), others((x) => used.includes(x))), took = performance.now() - t;
      for (const ty of used) {
      const rs = waysOf.get(ty)!, opaque = others((x) => x === ty), groups = g.groups.filter((x) => x.of === ty);
      const label = (d: Id) => names[d] ?? LIBRARY.names[d] ?? d;
      const by = new Map<string, FlowGroup[]>();
      for (const x of groups) {
        const c = choose(code, m, rs, undefined, opaque, undefined, undefined, x.jobs);
        const same = c.table.every((q) => c.jobs.every((j) => q.costs[j] === c.table[0].costs[j]));
        const k = same ? "any" : c.rep.name;
        (by.get(k) ?? by.set(k, []).get(k)!).push(x);
      }
      const mine = now.filter((x) => x.startsWith(label(ty) + " "));
      out.push({ of: label(ty), ways: by, now: mine, took: ty === used[0] ? took : 0, whole, odd: g.odd, rs, label });
      }
    }
    return out;
}

for (const folder of args.filter((a) => a !== "-v")) {
  const name = basename(folder);
  try {
    for (const { of, ways, now, took, whole, odd, rs, label } of grouped(folder)) {
      const all = [...ways.values()].flat();
      console.log(`${name}\t${of}\t${[...ways].map(([k, v]) => `${k}: ${v.length}`).join(", ") || "none"}\tnow ${now.join(", ") || rs[0].name}\t${took.toFixed(0)} ms of ${whole.toFixed(0)}\tmixed ${all.filter((x) => x.mixed).length}/${all.length}${verbose ? `\todd ${[...odd].map(([k, n]) => `${k} ${n}`).join(", ")}` : ""}`);
      if (verbose) for (const [k, v] of ways) for (const x of v) console.log(`    ${k}${x.mixed ? " (mixed)" : ""}: ${[...x.types].join(" | ").slice(0, 120)}\n        jobs ${[...x.jobs].map(([j, l]) => (j.startsWith("carried ") ? `carried ${label(j.slice(8))}` : j.startsWith("head of ") ? `head of ${label(j.slice(8))}` : label(j)) + (l ? "*" : "")).join(", ")}\n        in ${[...x.defs].map(label).slice(0, 14).join(", ")}`);
    }
  } catch (e) { console.log(`${name}\tFAILED ${String((e as Error).stack).split("\n").slice(0, 3).join(" ").slice(0, 300)}`); }
}
