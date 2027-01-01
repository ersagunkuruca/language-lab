// One ordinary mistake at a time in the example programs, and what the
// checker says of each (I2072): nothing, a crash, something where the
// mistake is, something elsewhere, and how many things.
//
//   node --stack-size=3900 ters/test/mistakes-made.ts [--seed n] [--many n] [--kinds name,swap] [--programs sort,pig]
//
// prints every mistake with what was said of it, and a count. A few
// hundred to a process: the programs checked aren't all let go of. Most of
// those nothing is said of are programs that are right, such as two Ints
// swapped, so read one before calling it a fault.
//
// Influence: mutation testing (DeMillo, Lipton and Sayward 1978), which
// makes mistakes in a program to see whether its tests notice; here it is
// whether the checker does, and how well it says so.
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { children, isCall, type Call, type Code, type Id, type Node, type NodeOf } from "../src/model.ts";
import { infer, type Info } from "../src/lang/infer.ts";
import { loadProgram } from "../src/lang/load.ts";
import { S } from "../src/lang/std.ts";
import { showType } from "../src/lang/types.ts";

const EXAMPLES = join(dirname(fileURLToPath(import.meta.url)), "..", "examples");
export const KINDS = ["type", "missing", "extra", "swap", "arm", "unit", "name", "effect", "field"] as const;
export type Kind = (typeof KINDS)[number];
export type Found = { kind: Kind; program: string; def: string; was: string; now: string; said: "crash" | "nothing" | "there" | "near" | "elsewhere"; messages: string[] };

export const programs = (): string[] => readdirSync(EXAMPLES).filter((d) => existsSync(join(EXAMPLES, d, "code.json"))).sort();

type Loaded = { name: string; code: Code; names: Record<Id, string>; options: Parameters<typeof infer>[3]; info: Info; parent: Map<Id, Id>; def: Map<Id, Id>; ids: Id[] };
function loaded(name: string): Loaded {
  const p = loadProgram(join(EXAMPLES, name)), nodes = p.code.nodes;
  const parent = new Map<Id, Id>(), def = new Map<Id, Id>(), ids: Id[] = [];
  for (const d of p.own.defs) {
    const go = (id: Id) => {
      if (def.has(id)) return;
      def.set(id, d); ids.push(id);
      for (const c of children(nodes[id])) if (nodes[c]) { parent.set(c, id); go(c); }
    };
    go(d);
  }
  return { name, code: p.code, names: p.pres.names, options: p.options, info: infer(p.code, p.pres.names, undefined, p.options), parent, def, ids };
}

// A short form of an expression, to say what was changed.
function short(x: Loaded, id: Id, depth = 2): string {
  const n = x.code.nodes[id], nm = (i: Id) => x.names[i] ?? "?";
  if (n?.kind === "lit") return JSON.stringify(n.value);
  if (n?.kind === "ref") return nm(n.target);
  if (n && isCall(n)) return depth ? `${short(x, n.fn, 0)}(${n.args.map((a) => short(x, a, depth - 1)).join(", ")})` : "…";
  return n?.kind ?? "nothing";
}

type Made = { at: Id; nodes: Node[]; was: Id; now: string };
function mistake(kind: Kind, x: Loaded, random: () => number): Made | undefined {
  const c = x.code.nodes, { ids, parent } = x;
  const pick = <T>(xs: T[]): T | undefined => xs[Math.floor(random() * xs.length)];
  const type = (id: Id) => { const t = x.info.typeOf.get(id); return t ? showType(x.info.subst.zonk(t), x.names) : "?"; };
  const calls = () => ids.flatMap((id) => { const n = c[id]; return isCall(n) ? [n] : []; });
  // A value somewhere in a program, which another could be written for.
  const value = (id: Id) => {
    const n = c[id], q = c[parent.get(id) ?? ""];
    if (!q || !["lit", "ref", "call"].includes(n.kind) || !x.info.typeOf.has(id)) return false;
    return isCall(q) ? q.args.includes(id) : q.kind === "lambda" || q.kind === "arm" ? q.body === id : q.kind === "match" && (q.scrutinee === id || q.otherwise === id);
  };
  const inScope = (b: Id, at: Id) => { for (let q: Id | undefined = at; q; q = parent.get(q)) { const n = c[q]; if ((n.kind === "lambda" && n.params.includes(b)) || (n.kind === "arm" && n.binds.includes(b))) return true; } return false; };
  const changed = (n: Call, args: Id[], now: string, more: Node[] = []): Made => ({ at: n.id, nodes: [{ ...n, args } as Node, ...more], was: n.id, now });
  switch (kind) {
    case "type": {
      const a = pick(ids.filter(value)), which = random();
      if (!a) return;
      const t = type(a);
      if (which < 0.35 && t !== "Text") return { at: a, nodes: [{ id: a, kind: "lit", value: "oops" }], was: a, now: '"oops"' };
      if (which < 0.7 && !/^(Float|Int|Rat|[a-z]\b)/.test(t)) return { at: a, nodes: [{ id: a, kind: "lit", value: 7 }], was: a, now: "7" };
      const b = pick(ids.flatMap((i) => { const n = c[i]; return n.kind === "ref" && x.def.get(i) === x.def.get(a) && c[n.target]?.kind === "binder" && type(i) !== t && inScope(n.target, a) ? [n.target] : []; }));
      return b === undefined ? undefined : { at: a, nodes: [{ id: a, kind: "ref", target: b }], was: a, now: x.names[b] };
    }
    case "missing": {
      const n = pick(calls().filter((n) => n.args.length)), k = Math.floor(random() * (n?.args.length ?? 0));
      return n && changed(n, n.args.filter((_, i) => i !== k), `without input ${k + 1}`);
    }
    case "extra": {
      const n = pick(calls().filter((n) => n.args.length));
      return n && changed(n, [...n.args, "made extra"], "with 5 after it", [{ id: "made extra", kind: "lit", value: 5 }]);
    }
    case "swap": {
      const s = pick(calls().flatMap((n) => n.args.flatMap((a, i) => n.args.flatMap((b, j) => i < j && type(a) !== type(b) ? [{ n, i, j }] : []))));
      return s && changed(s.n, s.n.args.map((a, k) => (k === s.i ? s.n.args[s.j] : k === s.j ? s.n.args[s.i] : a)), `inputs ${s.i + 1} and ${s.j + 1} swapped`);
    }
    case "arm": {
      const n = pick(ids.flatMap((id) => { const n = c[id]; return n.kind === "match" && n.arms.length > 1 ? [n] : []; }));
      if (!n) return;
      if (n.otherwise && random() < 0.7) return { at: n.id, nodes: [{ ...n, otherwise: null }], was: n.id, now: "without its other cases" };
      const k = pick(n.arms)!;
      return { at: n.id, nodes: [{ ...n, arms: n.arms.filter((a) => a !== k) }], was: n.id, now: `without ${x.names[(c[k] as NodeOf<"arm">).variant] ?? "a case"}` };
    }
    case "unit": {
      const n = pick(ids.flatMap((id) => { const n = c[id]; return n.kind === "lit" && typeof n.value === "number" && n.unit && Object.keys(n.unit).length ? [n] : []; }));
      const u = n && pick([{ s: 1 }, { m: 1 }, { kg: 1 }, { m: 1, s: -1 }, undefined].filter((u) => JSON.stringify(u) !== JSON.stringify(n.unit)));
      return n && { at: n.id, nodes: [{ id: n.id, kind: "lit", value: n.value, ...(u ? { unit: u } : {}) } as Node], was: n.id, now: `in ${u ? JSON.stringify(u) : "no unit"}` };
    }
    case "name": {
      const a = pick(ids.filter((id) => c[id].kind === "ref"));
      return a === undefined ? undefined : { at: a, nodes: [{ id: a, kind: "ref", target: "made nowhere" }], was: a, now: "a name of nothing" };
    }
    case "effect": {
      if (random() < 0.5) {
        // first(() => x, …) written as x.
        const n = pick(calls().filter((n) => { const f = c[n.fn], a = c[n.args[0]]; return f?.kind === "ref" && [S.first, S.all, S.count, S.optional].includes(f.target) && a?.kind === "lambda" && !a.params.length; }));
        const body = n && (c[n.args[0]] as NodeOf<"lambda">).body, q = n && parent.get(n.id);
        return body && q ? { at: body, nodes: [JSON.parse(JSON.stringify(c[q]), (_, v) => (v === n.id ? body : v))], was: n.id, now: "without what handles it" } : undefined;
      }
      // print("hi"); x
      const a = pick(ids.filter(value));
      return a === undefined ? undefined : { at: a, was: a, now: "after a print", nodes: [
        { ...c[a], id: "made x" } as Node, { id: "made unit", kind: "binder" }, { id: "made rest", kind: "lambda", params: ["made unit"], body: "made x" },
        { id: "made hi", kind: "lit", value: "hi" }, { id: "made print", kind: "ref", target: S.print }, { id: "made printed", kind: "call", fn: "made print", args: ["made hi"] },
        { id: a, kind: "call", fn: "made rest", args: ["made printed"] }] as Node[] };
    }
    case "field": {
      const fieldOf = (id: Id) => { const n = c[id]; return n?.kind === "ref" && c[n.target]?.kind === "field" ? n.target : undefined; };
      const n = pick(calls().filter((n) => n.args.length === 1 && fieldOf(n.fn)));
      const f = n && pick([...new Set(ids.flatMap((id) => fieldOf(id) ?? []))].filter((t) => t !== fieldOf(n.fn)));
      return n && f ? { at: n.fn, nodes: [{ id: n.fn, kind: "ref", target: f }], was: n.id, now: `its ${x.names[f]}` } : undefined;
    }
  }
}

// `many` mistakes, each in a program of its own copy, from the seed.
export function makeMistakes(seed: number, many: number, kinds: readonly Kind[] = KINDS, among: string[] = programs()): Found[] {
  let state = seed >>> 0;
  const random = () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(random() * xs.length)];
  const kept = new Map<string, Loaded>(), out: Found[] = [];
  for (let tries = 0; out.length < many && tries < many * 200; tries++) {
    const program = pick(among), kind = pick(kinds);
    if (!kept.has(program)) { if (kept.size > 3) kept.delete(kept.keys().next().value!); kept.set(program, loaded(program)); }
    const x = kept.get(program)!, made = mistake(kind, x, random);
    if (!made) continue;
    const nodes = Object.assign(Object.create(Object.getPrototypeOf(x.code.nodes)), x.code.nodes, Object.fromEntries(made.nodes.map((n) => [n.id, n]))) as Code["nodes"];
    const one = { kind, program, def: x.names[x.def.get(made.at)!], was: short(x, made.was), now: made.now };
    let errors: Info["errors"];
    try { errors = infer({ ...x.code, nodes }, x.names, undefined, x.options).errors; }
    catch (e) { out.push({ ...one, said: "crash", messages: [String(e instanceof Error ? e.stack : e).split("\n").slice(0, 3).join(" ")] }); continue; }
    const parent = new Map(x.parent);
    for (const n of made.nodes) for (const k of children(n)) parent.set(k, n.id);
    const up = (id: Id) => { const all: Id[] = []; for (let q: Id | undefined = id; q; q = parent.get(q)) all.push(q); return all; };
    const mine = up(made.at);
    // There: at it, in what it is an input of, or in an input of it.
    const near = (id: Id) => { const at = up(id), k = at.find((q) => mine.includes(q)); return k !== undefined && mine.indexOf(k) <= 1 && at.indexOf(k) <= 1; };
    const said = !errors.length ? "nothing" : errors.some((e) => near(e.id)) ? "there" : errors.some((e) => up(e.id).includes(mine.at(-1)!)) ? "near" : "elsewhere";
    out.push({ ...one, said, messages: errors.map((e) => e.message) });
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const option = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
  const found = makeMistakes(Number(option("seed") ?? 1), Number(option("many") ?? 200), option("kinds")?.split(",") as Kind[] | undefined, option("programs")?.split(","));
  const count: Record<string, number> = {};
  for (const f of found) {
    const how = `${f.kind}, said ${f.said}${f.messages.length > 1 ? ", more than once" : ""}`;
    count[how] = (count[how] ?? 0) + 1;
    console.log(`${how}: ${f.program}'s ${f.def}, ${f.was} ${f.now}${f.messages.slice(0, 5).map((m) => `\n    ${m.slice(0, 250)}`).join("")}${f.messages.length > 5 ? `\n    … ${f.messages.length} in all` : ""}`);
  }
  console.log(Object.keys(count).sort().map((k) => `${count[k]} ${k}`).join("\n"));
}
