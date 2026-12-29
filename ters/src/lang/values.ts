// Example values, written the way showValue prints them: 3, -1.5, "text",
// [1, 2, 3], true, circle(2), pair(1, "a"), −∞. A case is found by its name, so
// this is a presentation-level reader, for example inputs in the editor; it
// never becomes code.

import type { Code, Id } from "../model.ts";
import type { Names } from "../presentation.ts";
import { DEF_VALUE, toList, type Value } from "./run.ts";
import { EXTENDED_V } from "./std.ts";
import { FLOAT32_V, LIBRARY } from "./library.ts";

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

export function parseValue(text: string, code: Code, names: Names): { value: Value } | { error: string } {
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
    if (num) { i += num[0].length; return Number(num[0]); }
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
