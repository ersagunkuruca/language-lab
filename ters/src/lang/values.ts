// Example values, written the way showValue prints them: 3, -1.5, "text",
// [1, 2, 3], (1, "a"), true, circle(2), −∞. A case is found by its name, so
// this is a presentation-level reader, for example inputs in the editor; it
// never becomes code.

import type { Code, Id, NodeOf } from "../model.ts";
import type { Names } from "../presentation.ts";
import { DEF_VALUE, toList, type Value } from "./run.ts";
import { EXTENDED_V, TUPLE_MAX } from "./std.ts";
import { tupleVariant } from "./std-values.ts";
import { norm, quotient, writtenParts, type Int } from "./int.ts";
import { FIXED_TYPE, FIXED_V, FLOAT32_TYPE, FLOAT32_V, LIBRARY, RATIO_V, RATIONAL_TYPE } from "./library.ts";
import { INT, NUMBER, STRING, type Type } from "./types.ts";

// What a text's names may be, found once for each version of the code and
// its names (T14g): the editor reads every port's text after each edit,
// and each read scanned the whole program with its library.
type Named = { variants: Map<string, Id[]>; defs: Map<string, Id>; byLength: string[] };
const namedIn = new WeakMap<Code, WeakMap<Names, Named>>();

function namesOf(code: Code, names: Names): Named {
  let byNames = namedIn.get(code);
  if (!byNames) namedIn.set(code, (byNames = new WeakMap()));
  let got = byNames.get(names);
  if (got) return got;
  // Cases of one name in several types (a program's own done, std's
  // done(value)) are told apart by how many values they take (E188).
  // An effect's operation (random) is a call, not a value (E188).
  // Read off the definitions' types, not every node (I192: 54 ms of
  // opening machine's `all digits`, scanning the library's 43,000 twice).
  const variants = new Map<string, Id[]>();
  for (const d of code.defs) {
    const def = code.nodes[d], t = def?.kind === "def" && def.body ? code.nodes[def.body] : undefined;
    if (t?.kind !== "typedef" || t.effect) continue;
    for (const v of t.variants) if (code.nodes[v]?.kind === "variant" && names[v] !== undefined) variants.set(names[v], [...(variants.get(names[v]) ?? []), v]);
  }
  // A definition by its name is that function (newton's f: cubic). It
  // stands for the definition until a run looks it up (trace.ts).
  const defs = new Map<string, Id>();
  for (const d of code.defs) if (code.nodes[d]?.kind === "def" && names[d] !== undefined && !defs.has(names[d])) defs.set(names[d], d);
  const byLength = [...defs.keys()].filter((n) => !/^[\p{L}_][\p{L}\p{N}_′' ]*$/u.test(n)).sort((a, b) => b.length - a.length);
  byNames.set(names, (got = { variants, defs, byLength }));
  return got;
}

// `tuples` off: the Fill box reads a tuple as code (typed.ts), whose items
// may be any expression.
export function parseValue(text: string, code: Code, names: Names, tuples = true): { value: Value } | { error: string } {
  // Found only when the text names something: a number or a list of them doesn't.
  let found: Named | undefined;
  const known = () => (found ??= namesOf(code, names));
  let i = 0;
  const ws = () => { while (/\s/.test(text[i] ?? "")) i++; };
  const fail = (what: string): never => { throw new Error(`${what} at ${i + 1}`); };
  const expect = (c: string) => { ws(); if (text[i] !== c) fail(`expected ${c}`); i++; };
  const list = (close: string): Value[] => {
    const out: Value[] = [];
    ws();
    if (text[i] === close) { i++; return out; }
    for (;;) {
      out.push(value());
      ws();
      if (text[i] === ",") { i++; continue; }
      expect(close);
      return out;
    }
  };
  const value = (): Value => {
    ws();
    const c = text[i];
    if (c === undefined) return fail("expected a value");
    if (c === "[") { i++; return toList(list("]")); }
    if (c === "(" && tuples) {
      const at = i++, items = list(")");
      if (items.length >= 2 && items.length <= TUPLE_MAX) return { tag: tupleVariant(items.length), fields: items };
      i = at;
      return fail(`a tuple has 2 to ${TUPLE_MAX} values, not ${items.length}`);
    }
    if (c === '"') {
      const m = /^"(?:[^"\\]|\\.)*"/.exec(text.slice(i));
      if (!m) return fail("unfinished text");
      i += m[0].length;
      return JSON.parse(m[0]) as string;
    }
    // An Extended number's ends, as the Run panel shows them (L125d).
    const inf = /^[-−+]?∞/.exec(text.slice(i));
    if (inf) { i += inf[0].length; return { tag: /^[-−]/.test(inf[0]) ? EXTENDED_V.minus : EXTENDED_V.plus, fields: [] }; }
    const num = /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i.exec(text.slice(i));
    if (num) {
      i += num[0].length;
      // A fraction as it shows, 1/60 (I4025). In code it is a division.
      const under = tuples && /^-?\d+$/.test(num[0]) ? /^\s*\/\s*(\d+)/.exec(text.slice(i)) : null;
      if (!under) return Number(num[0]);
      if (!BigInt(under[1])) return fail("a fraction's bottom can't be 0");
      i += under[0].length;
      return ratio(BigInt(num[0]), BigInt(under[1]));
    }
    // A definition named with other marks (as °C, as km/h, x² − 2): the
    // longest such name the text goes on with (I29).
    const { byLength, defs, variants } = known();
    const named = byLength.find((d) => text.startsWith(d, i) && /^\s*(?:$|[,\])])/.test(text.slice(i + d.length)));
    if (named) { i += named.length; return { tag: DEF_VALUE, fields: [defs.get(named)!] }; }
    // A case name: letters, digits, spaces between words, primes.
    const m = /^[\p{L}_][\p{L}\p{N}_′' ]*/u.exec(text.slice(i));
    if (!m) return fail("expected a value");
    const name = m[0].trim();
    i += m[0].trimEnd().length;
    const tags = variants.get(name);
    if (!tags && defs.has(name)) return { tag: DEF_VALUE, fields: [defs.get(name)!] };
    if (!tags) return fail(`no case named ${name}`);
    const arity = (tag: Id) => (code.nodes[tag] as { fields: Id[] }).fields.length;
    ws();
    const fields = text[i] === "(" ? (i++, list(")")) : [];
    // Of two cases of one name and size, the program's own (board's
    // finished, std's pipe's finished): the Run panel prints the program's
    // value and reads it back (I169).
    const fit = tags.filter((t) => arity(t) === fields.length);
    // The library's own helper types count as the library's though their
    // ids are hashes: piped's Steps of Send has a done(value), and
    // together's done(1) read as that one (C412).
    const tag = fit.find((t) => !/^(std|builtin)\./.test(t) && !LIBRARY.code.nodes[t]) ?? fit.find((t) => !LIBRARY.hidden.has(t.split(":")[0])) ?? fit[0];
    if (!tag) return fail(`${name} takes ${arity(tags[0])} value${arity(tags[0]) === 1 ? "" : "s"}, not ${fields.length}`);
    // A Float32 is rounded, as as float32 does: its text has fewer digits
    // than the number (0.1), and one not rounded has no text of its own, so
    // it printed as nothing (I4000).
    if (tag === FLOAT32_V && typeof fields[0] === "number") return { tag, fields: [Math.fround(fields[0])] };
    return { tag, fields };
  };
  try {
    const v = value();
    ws();
    if (i < text.length) fail("unexpected text");
    return { value: v };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// A field's written type with the typedef's parameters filled in.
export function typeOfField(code: Code, id: Id, subst: Map<Id, Type>): Type | null {
  const n = code.nodes[id];
  if (n?.kind !== "tref") return null;
  if (subst.has(n.target)) return subst.get(n.target)!;
  const args = n.args.map((a) => typeOfField(code, a, subst));
  return args.some((a) => !a) ? null : { t: "con", id: n.target, args: args as Type[] };
}

// Whether a value is one of a type, as far as its cases, numbers and texts
// tell (I4008): 2 isn't a Vec3. What can't be told passes: a type left open,
// one with no cases of its own, a definition named, a function's own type.
// `resolve`: a type as inference settled it. A long value is looked at only
// in part. `open`: told what stands at each type left open.
export function fitsType(value: Value, type: Type, code: Code, resolve: (t: Type) => Type, open?: (v: number, value: Value) => void): boolean {
  const todo: [Value, Type][] = [[value, type]];
  for (let left = 10_000; todo.length && left > 0; left--) {
    const [v, as] = todo.pop()!, t = resolve(as);
    if (t.t === "var") open?.(t.v, v);
    const data = typeof v === "object" && v !== null && "tag" in v && Array.isArray(v.fields) ? v : null;
    if (t.t === "var" || data?.tag === DEF_VALUE || (typeof v === "object" && !data)) continue;
    if (t.t === "fn") { if (typeof v !== "function") return false; continue; }
    if (t.t !== "con") continue;
    if (t.id === STRING) { if (typeof v !== "string") return false; continue; }
    if (t.id === NUMBER || t.id === INT) { if (typeof v !== "bigint" && !(typeof v === "number" && (t.id === NUMBER || Number.isInteger(v)))) return false; continue; }
    const td = casesOf(code, t.id);
    if (!td) continue;
    if (!data || !td.variants.includes(data.tag)) return false;
    fieldTypes(code, td, t, data.tag).forEach((ft, i) => { if (ft && i < data.fields.length) todo.push([data.fields[i] as Value, ft]); });
  }
  return true;
}
// A type's own cases, where it is data.
const casesOf = (code: Code, id: Id): NodeOf<"typedef"> | null => {
  const def = code.nodes[id], td = def?.kind === "def" && def.body ? code.nodes[def.body] : undefined;
  return td?.kind === "typedef" && td.variants.length && !td.interface && !td.effect ? td : null;
};
const fieldTypes = (code: Code, td: NodeOf<"typedef">, t: Type & { t: "con" }, variant: Id): (Type | null)[] => {
  const subst = new Map(td.params.map((p, i) => [p, t.args[i]]));
  return (code.nodes[variant] as NodeOf<"variant">).fields.map((f) => typeOfField(code, (code.nodes[f] as NodeOf<"field">).type, subst));
};

// An exact fraction in lowest terms, as the library keeps one.
function ratio(top: bigint, bottom: bigint): Value {
  let a = top < 0n ? -top : top, b = bottom;
  while (b) [a, b] = [b, a % b];
  return { tag: RATIO_V, fields: [norm(top / a), norm(bottom / a)] };
}

// The step nearest to a number as written, as numbers-source.ts's `fixed
// literal` has it.
const fixedSteps = (v: number | bigint): Int => {
  const [top, bottom] = typeof v === "bigint" ? [v, 1n] : writtenParts(v);
  return quotient(norm((top << 33n) + bottom), norm(2n * bottom))[0];
};

// A value just read, with the plain numbers where its type has a Float32 or a
// Fixed made ones: both show as their number, so what a run shows reads back
// (I4016, I4022). So with a fraction, the number as written: 0.1 is 1/10 (I4025). A Fixed is the nearest step, as `show fixed`'s shortest
// digits are read. Written into the value given.
export function withTypeNumbers(value: Value, type: Type, code: Code, resolve: (t: Type) => Type): Value {
  const root = { fields: [value] as unknown[] }, todo: [{ fields: unknown[] }, number, Type][] = [[root, 0, type]];
  const types = new Map<string, (Type | null)[]>();
  while (todo.length) {
    const [holder, at, open] = todo.pop()!, t = resolve(open);
    let v = holder.fields[at] as Value;
    if (t.t !== "con") continue;
    // A fraction given where a Float64 goes is the one nearest.
    if ([NUMBER, FLOAT32_TYPE, FIXED_TYPE].includes(t.id) && typeof v === "object" && "tag" in v && v.tag === RATIO_V) v = holder.fields[at] = Number(v.fields[0]) / Number(v.fields[1]);
    if (t.id === FLOAT32_TYPE || t.id === FIXED_TYPE) {
      if (typeof v !== "number" && typeof v !== "bigint") continue;
      holder.fields[at] = t.id === FLOAT32_TYPE ? { tag: FLOAT32_V, fields: [Math.fround(Number(v))] } : { tag: FIXED_V, fields: [fixedSteps(v)] };
      continue;
    }
    if (t.id === RATIONAL_TYPE && (typeof v === "bigint" || typeof v === "number" && Number.isFinite(v))) {
      holder.fields[at] = typeof v === "bigint" ? ratio(v, 1n) : ratio(...writtenParts(v));
      continue;
    }
    if (typeof v !== "object" || v === null || !("tag" in v) || !Array.isArray(v.fields)) continue;
    const td = casesOf(code, t.id);
    if (!td?.variants.includes(v.tag)) continue;
    const key = `${v.tag} ${JSON.stringify(t)}`;
    if (!types.has(key)) types.set(key, fieldTypes(code, td, t, v.tag));
    types.get(key)!.forEach((ft, i) => { if (ft && i < v.fields.length) todo.push([v as { fields: unknown[] }, i, ft]); });
  }
  return root.fields[0] as Value;
}
