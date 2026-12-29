// inverse(f, y) and conjugate(f, g) with f a definition the program names
// become a solve on f itself, before compiling (AUDIO.md, A1b). The
// prelude's inverse is a solve on `applied`, the relation that calls a
// function it is given, so with f known only at run time the relational
// interpreter runs it for each call (0.7 ms each, too slow for a sound's
// 48,000 samples a second). With f named, the solve is on f, and a solve
// whose mode has one answer is plain arithmetic (#250): conjugate(atanh, g)
// is then tanh(g(atanh(x))) in closed form, a few hundred times faster.
// The source still says inverse(f, y), as expandDerivatives (derive.ts)
// keeps saying derivative(f).
//
// conjugate(f, g) is opened up only when g is a function written there or
// a name, so running it again for each call does nothing g's own call
// didn't. Specializing a function on a known function argument is old:
// partial evaluation (Futamura, 1971; Jones, Gomard and Sestoft, 1993).

import { readAllBodies } from "../../ters/src/lang/bodies-read.ts";
import type { Bound, Code, Id, Node, NodeOf } from "../../ters/src/model.ts";
import { dependencies, dependenciesOfAll, freshId, isCall, SCHEMA, subtree, copyNodes, dropNode, nodeIds, nodesOfKind, ownerOfTypeParts, targetsUnder } from "../../ters/src/model.ts";
import type { Names } from "../../ters/src/presentation.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { writeReader } from "../../ters/src/lang/reader.ts";
import { fractionCase, PRELUDE_DEFS } from "../../ters/src/lang/prelude-ids.ts";
import { ARITH, DIVIDE, INT_OPS, NONE, S, SOME, TEXT_OPS } from "../../ters/src/lang/std.ts";
import { NUMBER } from "../../ters/src/lang/types.ts";
import { infer, type Info } from "../../ters/src/lang/infer.ts";
import { analyzer } from "../../ters/src/lang/modes.ts";

const prelude = (name: string) => LIBRARY.code.defs.find((d) => LIBRARY.names[d] === name);
const INVERSE = prelude("inverse"), CONJUGATE = prelude("conjugate"), SPACED = prelude("spaced");

export function expandInverses(code: Code, names: Names, info?: Info, left?: Set<Id>): { code: Code; names: Names; expanded: Id[] } {
  const out: Code = { nodes: copyNodes(code.nodes), defs: [...code.defs] };
  const more: Names = {};
  const add = (n: Omit<Node, "id">) => { const id = freshId(); out.nodes[id] = { id, ...n } as Node; return id; };
  const ref = (target: Id) => add({ kind: "ref", target } as Omit<Node, "id">);
  // The one input of a definition that is a function of one input.
  const param = (fn: Id): Id | null => {
    const n = out.nodes[fn];
    const target = n?.kind === "ref" ? n.target : null;
    const def = target ? out.nodes[target] : null;
    if (def?.kind !== "def" || !def.body) return null;
    const body = out.nodes[def.body];
    return body?.kind === "lambda" && body.params.length === 1 ? body.params[0] : null;
  };
  const calls = (target: Id | undefined, id: Id) => {
    const n = out.nodes[id];
    if (!isCall(n) || !target) return null;
    const f = out.nodes[n.fn];
    return f?.kind === "ref" && f.target === target ? n : null;
  };
  // inverse(F, y) → solve F given out = y, for F's input.
  const inverse = (id: Id, fn: Id, y: Id) => {
    const p = param(fn)!, x = add({ kind: "binder" } as Omit<Node, "id">);
    more[x] = names[p] ?? "x";
    out.nodes[id] = { id, kind: "call", fn, given: { out: y }, binds: { [p]: x }, body: ref(x) } satisfies Bound;
  };
  // A definition of one input, a record (one case), that reads it only
  // through its fields, every field: the case and its fields in order
  // (null otherwise). Read backwards, the record is made from its fields
  // read back (larder's `spelled item`: an amount, a unit and a food
  // joined), as the relational interpreter fills in a record's fields.
  let owner: Map<Id, Id> | undefined;
  const fieldsRead = (fn: Id): { variant: Id; fields: Id[] } | null => {
    const p = param(fn);
    const def = out.nodes[(out.nodes[fn] as NodeOf<"ref">).target] as NodeOf<"def">;
    const inside = subtree(out, def.body!);
    const uses = inside.filter((x) => { const r = out.nodes[x]; return r?.kind === "ref" && r.target === p; });
    const reads = inside.flatMap((x) => { const c = out.nodes[x]; return isCall(c) && c.args?.length === 1 && uses.includes(c.args[0]) ? [c] : []; });
    if (!uses.length || reads.length !== uses.length) return null;
    const read = new Set(reads.map((c) => (out.nodes[c.fn] as NodeOf<"ref"> | undefined)?.target ?? ""));
    if (![...read].every((f) => out.nodes[f]?.kind === "field")) return null;
    owner ??= ownerOfTypeParts(out);
    const typeDefs = new Set([...read].map((f) => owner!.get(f)));
    const t = typeDefs.size === 1 ? out.nodes[(out.nodes[[...typeDefs][0] ?? ""] as NodeOf<"def"> | undefined)?.body ?? ""] : undefined;
    if (t?.kind !== "typedef" || t.variants.length !== 1) return null;
    const variant = t.variants[0], fields = (out.nodes[variant] as NodeOf<"variant">).fields;
    return fields.length === read.size && fields.every((f) => read.has(f)) ? { variant, fields } : null;
  };
  // inverse(F, y), F reading its record only through its fields → solve F
  // over the fields (a copy, each field read its own input) given out = y,
  // the record made from them.
  const fromFields = (id: Id, fn: Id, y: Id, { variant, fields }: { variant: Id; fields: Id[] }) => {
    const def = out.nodes[(out.nodes[fn] as NodeOf<"ref">).target] as NodeOf<"def">;
    const body = copy(def.body!), lam = out.nodes[body] as NodeOf<"lambda">, q = lam.params[0];
    const ps = fields.map((f) => { const b = add({ kind: "binder" } as Omit<Node, "id">); more[b] = names[f] ?? LIBRARY.names[f] ?? "field"; return b; });
    for (const x of subtree(out, lam.body)) {
      const c = out.nodes[x];
      if (!isCall(c) || c.args?.length !== 1) continue;
      const a = out.nodes[c.args[0]], f = out.nodes[c.fn];
      if (a?.kind === "ref" && a.target === q && f?.kind === "ref") out.nodes[x] = { id: x, kind: "ref", target: ps[fields.indexOf(f.target)] } as Node;
    }
    out.nodes[body] = { ...lam, params: ps };
    const d = freshId();
    out.nodes[d] = { id: d, kind: "def", body } as Node;
    out.defs.push(d);
    more[d] = `${names[def.id] ?? "printer"} of its fields`;
    const xs = ps.map((b) => { const x = add({ kind: "binder" } as Omit<Node, "id">); more[x] = more[b]; return x; });
    const made = add({ kind: "call", fn: ref(variant), args: xs.map((x) => ref(x)) } as Omit<Node, "id">);
    out.nodes[id] = { id, kind: "call", fn: ref(d), given: { out: y }, binds: Object.fromEntries(ps.map((b, j) => [b, xs[j]])), body: made } satisfies Bound;
  };
  // A tree again with ids of its own, its references to its own binders
  // to the new ones (a function written in conjugate's call, used twice).
  const copy = (root: Id): Id => {
    const map = new Map<Id, Id>(subtree(out, root).map((x) => [x, freshId()]));
    const to = (x: Id) => map.get(x) ?? x;
    const remap = (v: unknown): unknown =>
      typeof v === "string" ? to(v) : Array.isArray(v) ? v.map((x) => (typeof x === "string" ? to(x) : x)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === "string" ? to(x) : x])) : v;
    for (const [id, nid] of map) {
      const n = out.nodes[id], c: Record<string, unknown> = { ...n, id: nid };
      for (const [a, slot] of Object.entries(SCHEMA[n.kind] ?? {})) if (slot === "child" || (slot === "ref" && n.kind === "ref")) c[a] = remap((n as Record<string, unknown>)[a]);
      out.nodes[nid] = c as unknown as Node;
      if (names[id]) more[nid] = names[id];
    }
    return map.get(root)!;
  };
  // inverse(view, y) where view is an input of the definition it's in
  // (converter's field): that definition again for each definition a call
  // gives it there, so the inverse is of a named function (C195). Only
  // where every call gives a definition or a builtin by name.
  const enclosing = new Map<Id, { def: Id; at: number }>();
  for (const d of out.defs) {
    const l = out.nodes[(out.nodes[d] as NodeOf<"def"> | undefined)?.body ?? ""];
    if (l?.kind === "lambda") l.params.forEach((b, at) => enclosing.set(b, { def: d, at }));
  }
  const viaInput = new Map<string, { def: Id; at: number }>();
  for (const id of nodeIds(out.nodes)) {
    const c = calls(INVERSE, id) ?? calls(CONJUGATE, id), f0 = c ? out.nodes[c.args[0]] : undefined;
    const e = f0?.kind === "ref" ? enclosing.get(f0.target) : undefined;
    if (e && !LIBRARY.code.nodes[e.def]) viaInput.set(`${e.def} ${e.at}`, e);
  }
  for (const { def, at } of viaInput.values()) {
    const sites = nodeIds(out.nodes).filter((x) => calls(def, x));
    const given = sites.map((x) => { const arg: Id = (out.nodes[x] as NodeOf<"call">).args?.[at] ?? "", a = out.nodes[arg]; const t = a?.kind === "ref" ? out.nodes[a.target] : undefined; return t?.kind === "def" || t?.kind === "builtin" ? (a as NodeOf<"ref">).target : null; });
    if (!sites.length || given.some((x) => !x)) continue;
    const made = new Map<Id, Id>();
    sites.forEach((x, k) => {
      const g = given[k]!;
      if (!made.has(g)) {
        const body = copy((out.nodes[def] as NodeOf<"def">).body!), b = (out.nodes[body] as NodeOf<"lambda">).params[at];
        for (const y of subtree(out, body)) { const r = out.nodes[y]; if (r?.kind === "ref" && r.target === b) out.nodes[y] = { ...r, target: g }; }
        const d = freshId();
        out.nodes[d] = { id: d, kind: "def", body } as Node;
        out.defs.push(d);
        more[d] = `${names[def] ?? "definition"} with ${names[g] ?? more[g] ?? LIBRARY.names[g] ?? "a function"}`;
        made.set(g, d);
      }
      const call = out.nodes[x] as NodeOf<"call">;
      out.nodes[x] = { ...call, fn: ref(made.get(g)!) };
    });
  }
  const expanded: Id[] = [];
  for (const id of nodeIds(code.nodes)) {
    const c = calls(CONJUGATE, id);
    if (!c || c.args.length !== 2 || left?.has(id)) continue;
    const fl = out.nodes[c.args[0]], lam = fl?.kind === "lambda" && fl.params.length === 1;
    if (!param(c.args[0]) && !lam) continue;
    const g = out.nodes[c.args[1]];
    if (g?.kind !== "lambda" && g?.kind !== "ref") continue;
    // conjugate(F, g) → (x) => inverse(F, g(F(x)))
    const x = add({ kind: "binder" } as Omit<Node, "id">);
    more[x] = "x";
    const applyF = lam ? copy(c.args[0]) : ref((out.nodes[c.args[0]] as NodeOf<"ref">).target);
    const inner = add({ kind: "call", fn: ref(INVERSE!), args: [c.args[0], add({ kind: "call", fn: c.args[1], args: [add({ kind: "call", fn: applyF, args: [ref(x)] } as Omit<Node, "id">)] } as Omit<Node, "id">)] } as Omit<Node, "id">);
    out.nodes[id] = { id, kind: "lambda", params: [x], body: inner } as Node;
    expanded.push(id);
  }
  // inverse(e ↦ F(e, …), y), F a printer (its first input matched on)
  // and the others not depending on e → solve F given out = y and the
  // others, for that input (C110 s5: calc's `read expression`, whose printer
  // takes the level it prints at as well, can then be read by descent,
  // core-solve.ts).
  let modeAn: ReturnType<typeof analyzer> | undefined;
  const single = (f: Id, known: string[]) => {
    const v = (modeAn ??= analyzer({ nodes: copyNodes(out.nodes), defs: [...out.defs] }, names)).ofMode(f, known);
    return !!v && v.ends && !v.stuck.length && !v.dynamic.length && !v.answers.many;
  };
  const around = (fn: Id): { f: Id; params: Id[]; at: number; args: Id[]; printer: boolean } | null => {
    const l = out.nodes[fn];
    if (l?.kind !== "lambda" || l.params.length !== 1) return null;
    const c = out.nodes[l.body];
    if (!isCall(c)) return null;
    const f = out.nodes[c.fn], def = f?.kind === "ref" ? out.nodes[f.target] : null, body = def?.kind === "def" && def.body ? out.nodes[def.body] : null;
    if (f?.kind !== "ref" || body?.kind !== "lambda" || body.params.length !== c.args.length) return null;
    const uses = (a: Id) => subtree(out, a).some((x) => { const r = out.nodes[x]; return r?.kind === "ref" && r.target === l.params[0]; });
    const at = c.args.findIndex((a) => { const r = out.nodes[a]; return r?.kind === "ref" && r.target === l.params[0]; });
    if (at < 0 || c.args.some((a, j) => j !== at && uses(a))) return null;
    // A printer: its first input matched on, read by descent. Otherwise
    // only a function whose mode here gives one answer or none, fixed
    // before it runs (quarter turn about's `seen from`), where answers
    // can't come in another order (pedal's multiband ran wrong as a solve
    // on its function this way).
    const m = out.nodes[body.body];
    const printer = at === 0 && m?.kind === "match" && (out.nodes[m.scrutinee] as NodeOf<"ref"> | undefined)?.target === body.params[0];
    if (!printer && !single(f.target, ["out", ...c.args.map((_, j) => String(j)).filter((j) => j !== String(at))])) return null;
    return { f: f.target, params: body.params, at, args: c.args, printer };
  };
  // A printer's reader, written once as a definition (reader.ts, C110
  // s7c): every target runs it, C and WebAssembly too, where a solve on
  // the printer runs only where the evaluator's solver does.
  const readers = new Map<Id, Id | null>();
  const readerOf = (f: Id): Id | null => {
    if (!readers.has(f)) {
      let line: Id | null = null;
      // The prelude's character tests the reader reads names and numbers
      // with, which the code it's given (what the roots reach, core-js.ts)
      // may have left out (C110 s5b).
      for (const name of ["is letter", "is digit"]) {
        const d = PRELUDE_DEFS[name as keyof typeof PRELUDE_DEFS];
        if (!d || out.nodes[d]) continue;
        for (const x of [d, ...dependencies(LIBRARY.code, d)]) {
          if (out.nodes[x]) continue;
          for (const id of subtree(LIBRARY.code, x)) out.nodes[id] ??= LIBRARY.code.nodes[id];
          out.defs.push(x);
        }
      }
      try {
        const w = writeReader(out, f, { ...Object.fromEntries(Object.entries(PRELUDE_DEFS).map(([n, d]) => [d, n])), ...LIBRARY.names, ...names });
        Object.assign(out.nodes, w.code.nodes);
        out.defs.push(...w.code.defs);
        Object.assign(more, w.names);
        line = w.line;
      } catch { line = null; }
      readers.set(f, line);
    }
    return readers.get(f)!;
  };
  // inverse(spaced, t): t with any spaces around it taken off, as the
  // evaluator's grammarGoal reads it; a solve on spaced's concatenation
  // would read only t printed with one space either side (C110 s5c).
  let unspaced: Id | null = null;
  const unspacedDef = (): Id => {
    if (unspaced) return unspaced;
    const k = new Lang(out);
    const d = k.def("unspaced"), from = k.def("spaces from"), back = k.def("spaces back to");
    const space = (text: Id, a: Id, b: Id) => k.call(S.equal, k.call(TEXT_OPS.slice, text, a, b), k.lit(" "));
    k.define(from, k.fn(["text", "at"], (text, at) =>
      k.if(k.call(INT_OPS.less, at, k.call(TEXT_OPS.length, text)),
        k.if(space(text, at, k.call(INT_OPS.add, at, k.int(1))), k.call(from, text, k.call(INT_OPS.add, at, k.int(1))), k.x(at)), k.x(at))));
    k.define(back, k.fn(["text", "start", "end"], (text, start, end) =>
      k.if(k.call(INT_OPS.less, start, end),
        k.if(space(text, k.call(INT_OPS.sub, end, k.int(1)), end), k.call(back, text, start, k.call(INT_OPS.sub, end, k.int(1))), k.x(end)), k.x(end))));
    k.define(d, k.fn(["text"], (text) => k.let("start", k.call(from, text, k.int(0)), (a) =>
      k.call(TEXT_OPS.slice, text, a, k.call(back, text, a, k.call(TEXT_OPS.length, text))))));
    Object.assign(out.nodes, k.code.nodes);
    out.defs.push(...k.code.defs.filter((x) => !out.defs.includes(x)));
    Object.assign(more, k.names);
    return (unspaced = d);
  };
  // (y) => F(…) with F one of + − · or negate, y one of its inputs and
  // the other not reading y, at Float64 or Rational: F undone on o, as a
  // call made in place of the inverse (null where it isn't one).
  const RATIONAL = fractionCase(LIBRARY.code)?.type;
  const arithmeticUndone = (fn: Id, o: Id, checked: Info): Id | null => {
    const l = out.nodes[fn];
    if (l?.kind !== "lambda" || l.params.length !== 1) return null;
    const y = l.params[0], c = out.nodes[l.body], f = isCall(c) ? out.nodes[c.fn] : undefined;
    if (!isCall(c) || f?.kind !== "ref" || !c.args) return null;
    const t0 = checked.typeOf.get(y), t = t0 && checked.subst.zonk(t0);
    if (t?.t !== "con" || t.args.length || (t.id !== NUMBER && t.id !== RATIONAL)) return null;
    const isY = (a: Id) => (out.nodes[a] as NodeOf<"ref"> | undefined)?.kind === "ref" && (out.nodes[a] as NodeOf<"ref">).target === y;
    const reads = (a: Id) => subtree(out, a).some(isY);
    const at = c.args.findIndex(isY), other = c.args[1 - at];
    if (at < 0 || c.args.some((a, j) => j !== at && reads(a))) return null;
    const k = new Lang(out);
    const made = f.target === ARITH.neg && c.args.length === 1 ? k.call(ARITH.neg, o)
      : c.args.length !== 2 ? null
      : f.target === ARITH.mul ? k.call(DIVIDE, o, other)
      : f.target === ARITH.add ? k.call(ARITH.sub, o, other)
      : f.target === ARITH.sub ? (at === 0 ? k.call(ARITH.add, o, other) : k.call(ARITH.sub, other, o))
      : null;
    if (!made) return null;
    Object.assign(out.nodes, k.code.nodes);
    Object.assign(more, k.names);
    return made;
  };
  for (const id of nodeIds(out.nodes)) {
    const c = calls(INVERSE, id);
    if (!c || c.args.length !== 2 || left?.has(id)) continue;
    const f0 = out.nodes[c.args[0]];
    // inverse(show, t): the number read from t, when t is show's own
    // spelling of it (relate.ts's show run backwards: no spaces, "1e3" or
    // "-0" isn't one), on every target.
    if (f0?.kind === "ref" && f0.target === S.show) {
      const k = new Lang(out);
      const read = k.let("text", c.args[1], (t) => k.let("x", k.call(TEXT_OPS.readNumber, k.x(t)), (x) => k.if(k.call(S.equal, k.call(S.show, k.x(x)), k.x(t)), k.x(x), k.call(S.fail))));
      Object.assign(out.nodes, k.code.nodes);
      out.nodes[id] = { ...out.nodes[read], id } as Node;
      dropNode(out.nodes, read);
      Object.assign(more, k.names);
      expanded.push(id);
      continue;
    }
    if (SPACED && f0?.kind === "ref" && f0.target === SPACED) {
      out.nodes[id] = { id, kind: "call", fn: ref(unspacedDef()), args: [c.args[1]] } as Node;
      expanded.push(id);
      continue;
    }
    // The library's own inverses of a definition (json number read, json
    // escape read, L72e1b): left as they are; descent and the written reader
    // read them where the library's printers are read, and a solve on them
    // doesn't check.
    if (param(c.args[0])) {
      if (LIBRARY.code.nodes[id]) continue;
      const fields = fieldsRead(c.args[0]);
      if (fields) fromFields(id, c.args[0], c.args[1], fields);
      else inverse(id, c.args[0], c.args[1]);
      expanded.push(id);
      continue;
    }
    // inverse((y) => y · c, o) and the like, of Float64s or fractions:
    // the arithmetic undone, o ÷ c, with no answer where c is 0, as the
    // relational interpreter's rules for them have it (relate.ts
    // solveFraction; larder's portions, I374).
    const undone = info ? arithmeticUndone(c.args[0], c.args[1], info) : null;
    if (undone) {
      out.nodes[id] = { ...out.nodes[undone], id } as Node;
      dropNode(out.nodes, undone);
      expanded.push(id);
      continue;
    }
    const a = around(c.args[0]);
    if (!a) continue;
    // The line read by the printer's reader: its reading, or no answer.
    const line = a.printer ? readerOf(a.f) : null;
    if (line) {
      const k = new Lang(out);
      const read = k.match(k.call(line, c.args[1], ...a.args.filter((_, j) => j !== a.at)), [
        { variant: SOME, names: ["read"], body: ([v]) => k.x(v) },
        { variant: NONE, names: [], body: () => k.call(S.fail) },
      ]);
      Object.assign(out.nodes, k.code.nodes);
      out.nodes[id] = { ...out.nodes[read], id } as Node;
      dropNode(out.nodes, read);
      Object.assign(more, k.names);
      expanded.push(id);
      continue;
    }
    const x = add({ kind: "binder" } as Omit<Node, "id">);
    more[x] = names[a.params[a.at]] ?? "x";
    const given: Record<string, Id> = { out: c.args[1] };
    a.params.forEach((p, j) => { if (j !== a.at) given[p] = a.args[j]; });
    out.nodes[id] = { id, kind: "call", fn: ref(a.f), given, binds: { [a.params[a.at]]: x }, body: ref(x) } satisfies Bound;
    expanded.push(id);
  }
  return expanded.length ? { code: out, names: { ...names, ...more }, expanded } : { code, names, expanded };
}

// The nodes of the library's definitions that ask for an inverse and that
// the roots don't reach, counting every implementation as reached: those
// are found by type, and a pass after this one may call them (show's).
function unreachedInverses(code: Code, info: Info, roots: Id[]): Set<Id> {
  const from = [...roots, ...(info.implementations?.values() ?? [])];
  const reached = new Set([...from, ...dependenciesOfAll(code, from)]);
  return new Set(LIBRARY.code.defs.filter((d) => code.nodes[d] && !reached.has(d) && targetsUnder(code, d).some((t) => t === INVERSE || t === CONJUGATE)).flatMap((d) => subtree(code, d)));
}

// The program with its inverses expanded, checked again with its own
// options; as it was where the expansion doesn't check (core-js.ts's
// lowering, and `ters native` and WebAssembly's, which lower scalar.ts's
// core IR straight).
// `roots`: what will be lowered. The library's own inverses the roots don't
// reach (json read's) are left as they are, so a program without one keeps
// its library as it was checked: expanding them had every check after this
// one read the whole library again, 4 s of a small program's `ters wasi`
// (I9083c).
export function withInverses(code: Code, info: Info, names: Names, roots?: Id[]): { code: Code; info: Info; names: Names } {
  // Every expansion starts from an inverse or a conjugate the program
  // names: with none, nothing (one look at its refs, where the expansion
  // read every node three times: machine, 15 ms an edit).
  const asks = nodesOfKind(code, "ref").filter((n) => n.target === INVERSE || n.target === CONJUGATE);
  if (!asks.length) return { code, info, names };
  const far = roots ? unreachedInverses(code, info, roots) : new Set<Id>();
  if (asks.every((n) => far.has(n.id))) return { code, info, names };
  readAllBodies();
  let inv = expandInverses(code, names, info, far);
  if (!inv.expanded.length) return { code, info, names };
  let checked = infer(inv.code, inv.names, undefined, info.options);
  // Those the check refuses (a printer whose solve can't run that way:
  // larder's spelled item, nothing giving its unit) left as they were, so
  // the others are kept (larder's product undone, I374).
  const refused = new Set(checked.errors.length > info.errors.length ? checked.errors.flatMap((e) => (e.id && inv.expanded.includes(e.id) ? [e.id] : [])) : []);
  if (refused.size) {
    inv = expandInverses(code, names, info, new Set([...far, ...refused]));
    if (!inv.expanded.length) return { code, info, names };
    checked = infer(inv.code, inv.names, undefined, info.options);
  }
  return checked.errors.length <= info.errors.length ? { code: inv.code, info: checked, names: inv.names } : { code, info, names };
}
