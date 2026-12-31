// A type written as the MCP's view prints it, read back into type nodes
// (I183): `Float64`, `Float64 m/s` (a unit, L252), `List Ball`, `(a, Ball, Float64) -> Float64`,
// `(a) -[Choice]-> Float64`, `Set (Text, Int)` (a tuple's parts in
// parentheses with no arrow after them). A name is a builtin type, a data type or
// effect the program or the library defines, or one of `params` (the
// interface's `a`, a type's own parameters); a name of several words is
// read as the longest that names one.

import type { Code, Id, NodeData } from "../src/model.ts";
import type { Names } from "../src/presentation.ts";
import { tupleType } from "../src/lang/std-values.ts";
import { NUMBER } from "../src/lang/types.ts";
import { parseUnit } from "../src/units.ts";
import { nodeEntries } from "../src/model.ts";

export type Build = (add: (n: NodeData) => Id) => Id;

type Tok = { t: "(" | ")" | "," | "->" | "word"; s: string; effects?: string[] };

function tokens(text: string): Tok[] {
  const out: Tok[] = [];
  const re = /\s*(?:(-\[([^\]]*)\]->)|(->|→)|([(),])|([^\s(),\-→]+))/y;
  let m: RegExpExecArray | null;
  let at = 0;
  while (at < text.length && (re.lastIndex = at, (m = re.exec(text)))) {
    if (m[1]) out.push({ t: "->", s: m[1], effects: m[2].split(",").map((x) => x.trim()).filter(Boolean) });
    else if (m[3]) out.push({ t: "->", s: m[3] });
    else if (m[4]) out.push({ t: m[4] as "(" | ")" | ",", s: m[4] });
    else if (m[5]) out.push({ t: "word", s: m[5] });
    at = re.lastIndex;
    if (!text.slice(at).trim()) break;
  }
  if (text.slice(at).trim()) throw new Error(`can't read the type at "${text.slice(at).trim()}"`);
  return out;
}

// The types a name can mean: builtins (Float64, Int, Text, Choice), the
// program's and the library's data types and effects, the program's first.
export function typeNames(code: Code, names: Names, own: Id[]): Map<string, Id> {
  const out = new Map<string, Id>();
  const put = (id: Id) => { const n = names[id]; if (n && !out.has(n)) out.set(n, id); };
  for (const d of own) if (code.nodes[(code.nodes[d] as { body?: Id }).body ?? ""]?.kind === "typedef") put(d);
  for (const d of code.defs) if (code.nodes[(code.nodes[d] as { body?: Id }).body ?? ""]?.kind === "typedef") put(d);
  for (const [id, n] of nodeEntries(code.nodes)) if (n.kind === "builtin" && /^(type|effect)\./.test(id)) put(id);
  return out;
}

// The type a name from another language means, to say "did you mean":
// String is Text, Float is Float64 (I519: a probe wrote `r: Float` and was
// told only "no type named Float"). Then a type named the same in other
// letter case, then types the word starts (Float64, Float32).
const ELSEWHERE: Record<string, string> = { string: "Text", str: "Text", char: "Text", character: "Text", integer: "Int", long: "Int", boolean: "Bool", float: "Float64", double: "Float64", real: "Float64", number: "Float64", vec: "List", vector: "List", array: "Array", dict: "Map", dictionary: "Map", hashmap: "Map", map: "Map", set: "Set", option: "Optional", maybe: "Optional", unit: "Unit", void: "Unit" };
function nearType(word: string, known: Map<string, Id>, params: Map<string, Id>): string {
  const has = (n: string) => known.has(n) || params.has(n);
  const low = word.toLowerCase();
  const all = [...params.keys(), ...known.keys()];
  const near = [ELSEWHERE[low], ...all.filter((n) => n.toLowerCase() === low), ...all.filter((n) => n.startsWith(word) && /^[\d ]/.test(n.slice(word.length))).sort((a, b) => a.length - b.length)];
  const names = [...new Set(near.filter((n): n is string => !!n && n !== word && has(n)))].slice(0, 2);
  return names.length ? `; did you mean ${names.join(" or ")}?` : "";
}

export function readType(text: string, known: Map<string, Id>, params: Map<string, Id> = new Map()): Build {
  const ts = tokens(text);
  let i = 0;
  const peek = () => ts[i];
  const want = (t: Tok["t"]) => { if (peek()?.t !== t) throw new Error(`expected ${t === "word" ? "a type" : t} in ${text}`); return ts[i++]; };
  const lookup = (s: string): Id | undefined => params.get(s) ?? known.get(s);
  // An effect, or a parameter standing for a row of them (L149).
  const effect = (s: string) => { const id = params.get(s) ?? known.get(s); if (!id) throw new Error(`no effect ${s}`); return id; };
  // Types in parentheses, the `(` read: one is that type, several a tuple
  // of them (`(Text, Int)`, I217 M1).
  const grouped = (): Build => {
    const parts = [whole()];
    while (peek()?.t === ",") { i++; parts.push(whole()); }
    want(")");
    if (parts.length === 1) return parts[0];
    return (add) => add({ kind: "tref", target: tupleType(parts.length), args: parts.map((p) => p(add)) });
  };
  // A name, then its arguments: single words or types in parentheses, in
  // any order (`Map (Tuple2 Text Int) Text`).
  const applied = (): Build => {
    if (peek()?.t === "(") {
      i++;
      return grouped();
    }
    const words: string[] = [];
    while (peek()?.t === "word") words.push(ts[i++].s);
    if (!words.length) throw new Error(`expected a type in ${text}`);
    let n = words.length;
    while (n > 0 && !lookup(words.slice(0, n).join(" "))) n--;
    if (!n) throw new Error(`no type named ${words.join(" ")}${nearType(words[0], known, params)}`);
    const head = lookup(words.slice(0, n).join(" "))!;
    // A unit after Float64 (`Float64 m/s`, L252): a word that names no type
    // and reads as a unit.
    const unit = head === NUMBER && words.length === n + 1 ? parseUnit(words[n]) : null;
    if (unit) return (add) => add({ kind: "tref", target: head, args: [], unit });
    // Each argument the longest run of words that names a type, as the
    // head is: `List Push move` is a List of Push move (L297).
    const args: Build[] = [];
    for (let j = n; j < words.length;) {
      let k = words.length - j;
      while (k > 0 && !lookup(words.slice(j, j + k).join(" "))) k--;
      if (!k) throw new Error(`no type named ${words[j]}${nearType(words[j], known, params)}`);
      const id = lookup(words.slice(j, j + k).join(" "))!;
      args.push((add) => add({ kind: "tref", target: id, args: [] }));
      j += k;
    }
    for (;;) {
      if (peek()?.t === "(") { i++; args.push(grouped()); continue; }
      const w = peek()?.t === "word" ? lookup(ts[i].s) : undefined;
      if (!w) break;
      i++;
      args.push((add) => add({ kind: "tref", target: w, args: [] }));
    }
    return (add) => add({ kind: "tref", target: head, args: args.map((a) => a(add)) });
  };
  // `(x, y) -> z`, `x -> z`, or a type alone.
  const whole = (): Build => {
    let ins: Build[];
    if (peek()?.t === "(") {
      const save = i;
      i++;
      ins = [];
      if (peek()?.t !== ")") { ins.push(whole()); while (peek()?.t === ",") { i++; ins.push(whole()); } }
      want(")");
      if (peek()?.t !== "->") {
        // Several with no arrow: a tuple, which may be given arguments
        // no further.
        if (ins.length > 1) { const parts = ins; return (add) => add({ kind: "tref", target: tupleType(parts.length), args: parts.map((p) => p(add)) }); }
        if (ins.length !== 1) throw new Error(`a list of types needs -> after it in ${text}`);
        i = save;
        ins = [applied()];
        if (peek()?.t !== "->") return ins[0];
      }
    } else {
      ins = [applied()];
      if (peek()?.t !== "->") return ins[0];
    }
    const arrow = want("->");
    const out = whole();
    const effects = (arrow.effects ?? []).map(effect);
    const params = ins;
    return (add) => add({ kind: "tfun", params: params.map((p) => p(add)), result: out(add), ...(effects.length ? { effects } : {}) });
  };
  const t = whole();
  if (i < ts.length) throw new Error(`can't read the type at "${ts.slice(i).map((x) => x.s).join(" ")}"`);
  return t;
}

// `ball(number: Int, place: Vec)`: a case's name and its fields' types.
// A case that packs a value with what it has (L256) ends with what its own
// type variables have: `device(it: a) where a has Appliance` (and `, b has
// …` for more, or `a has Appliance and Shown`).
export function readCase(text: string): { name: string; fields: [string, string][]; own: [string, string[]][] } {
  const own: [string, string[]][] = [];
  const w = /\)\s*where\s+(.+)$/s.exec(text.trim());
  if (w) {
    text = text.trim().slice(0, w.index + 1);
    for (const part of w[1].split(",")) {
      const h = /^\s*(\S+)\s+has\s+(.+?)\s*$/s.exec(part);
      if (!h) throw new Error(`write what a case's own type has as where a has Interface, not ${part.trim()}`);
      own.push([h[1], h[2].split(/\s+and\s+/).map((x) => x.trim())]);
    }
  }
  const m = /^([^(]+?)\s*(?:\((.*)\))?\s*$/s.exec(text.trim());
  if (!m) throw new Error(`write a case as name(field: Type, …)`);
  const fields: [string, string][] = [];
  if (m[2]?.trim()) {
    // Split on commas outside parentheses and arrows' brackets.
    let depth = 0, from = 0;
    const s = m[2];
    const parts: string[] = [];
    for (let k = 0; k < s.length; k++) {
      if (s[k] === "(" || s[k] === "[") depth++;
      else if (s[k] === ")" || s[k] === "]") depth--;
      else if (s[k] === "," && !depth) { parts.push(s.slice(from, k)); from = k + 1; }
    }
    parts.push(s.slice(from));
    for (const p of parts) {
      const c = p.indexOf(":");
      if (c < 0) throw new Error(`a field is name: Type, not ${p.trim()}`);
      fields.push([p.slice(0, c).trim(), p.slice(c + 1).trim()]);
    }
  }
  return { name: m[1].trim(), fields, own };
}
