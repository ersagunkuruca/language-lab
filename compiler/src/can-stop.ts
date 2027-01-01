// Whether a call can stop the program: with `stop with`, or by using a
// Float64 that overflowed. Its effects don't say: a stop isn't one (SPEC
// §3.3, §8.4). Asked before a call is worked out somewhere it might not have
// been (hoist.ts), which may only move what gives its value or never ends.
//
// What the call reaches is read: the definitions it names, and those found
// by type, an implementation of an interface at types it has. An overflow
// stops nothing until its value is used, so a sum or a product is no stop
// (run-values.ts finiteFloat), and a comparison, a division or a printed
// number is. One that takes any type (equal, a Map's put) is a stop only
// where there may be Float64s, as at a type that isn't known. Running out of
// memory isn't asked about.

import { dependenciesOfAll, subtreeKept, type Code, type Id, type Node } from "../../ters/src/model.ts";
import type { Info } from "../../ters/src/lang/infer.ts";
import { COMPARE, ORDERED, SHOW_ANY, SHOWN } from "../../ters/src/lang/std-ids.ts";
import { S, SIGS } from "../../ters/src/lang/std.ts";
import { freeVars, HASH_SET, NUMBER, Subst, TABLE, type Type } from "../../ters/src/lang/types.ts";

// Float64 operations that carry an overflow along, and operations at any
// type that only move the values they are given, or pick one.
const CARRIES = new Set<Id>(["builtin.add", "builtin.sub", "builtin.mul", "builtin.neg", "builtin.int.toNumber", "builtin.arith.add", "builtin.arith.sub", "builtin.arith.mul", "builtin.arith.neg"]);
const MOVES = new Set<Id>(["builtin.list.of", "builtin.first", "builtin.oneOf", "builtin.fail", ...["at", "first", "empty", "of", "items", "length", "push", "rest", "pushFront", "slice", "replaceAt", "firstIfAny", "front"].map((x) => `builtin.array.${x}`)]);
type Use = "never" | "always" | "with floats";
const uses = new Map<Id, Use>();
function useOf(b: Id): Use {
  let u = uses.get(b);
  if (u) return u;
  const t = SIGS[b]?.(new Subst()), said = JSON.stringify(t?.t === "fn" ? [t.params, t.ret] : t ?? null);
  u = b === S.stop ? "always" : CARRIES.has(b) || MOVES.has(b) ? "never" : /^(type|effect)\./.test(b) ? "never" : said.includes(`"${NUMBER}"`) || !t ? "always" : said.includes('"t":"var"') ? "with floats" : "never";
  uses.set(b, u);
  return u;
}
const comparing = (n: Node | undefined) => n?.kind === "arm" && n.value !== undefined;
// Whether a type has one in it that isn't known, as in a generic definition,
// whose values may be compared, shown or added: then it must be plain data, a
// number or have an interface, or is a hash table's key, which its builtins
// don't ask anything of. A Map's values of any type are only handed on.
// (`asked`: the variables the definitions' own types say so of.)
function asksOfAny(t: Type, s: Subst, asked: ReadonlySet<number>): boolean {
  t = s.resolve(t);
  if (t.t === "var") return asked.has(t.v) || s.plain.has(t.v) || s.arith.has(t.v) || s.fractional.has(t.v) || s.decimal.has(t.v) || !!s.needs.get(t.v)?.size;
  if (t.t === "fn") return t.params.some((x) => asksOfAny(x, s, asked)) || asksOfAny(t.ret, s, asked);
  return ((t.id === TABLE || t.id === HASH_SET) && freeVars(t.args[0], s).vars.size > 0) || t.args.some((x) => asksOfAny(x, s, asked));
}
const typesIn = (said: string): Id[] => [...said.matchAll(/"t":"con","id":"([^"]+)"/g)].map((m) => m[1]);

// For a program: whether the call these nodes are can. The nodes are given,
// since a pass may have changed them; the definitions are read as they came.
export function stops(code: Code, info: Info): (inside: readonly Node[]) => boolean {
  // An implementation: its interface, and every type it is for.
  const impls = [...(info.implementations ?? [])].map(([key, def]) => {
    const iface = key.slice(0, key.indexOf("|")), rest = key.slice(iface.length + 1);
    return { iface, def, at: rest.startsWith("@") ? [rest.slice(1)] : typesIn(rest) };
  });
  const variables = new Set([...info.schemes.values()].flatMap((c) => [...(c.plain ?? []), ...(c.arith ?? []), ...(c.ordered ?? []), ...(c.less ?? []), ...(c.fractional ?? []), ...(c.decimal ?? []), ...(c.needs ?? []).map(([v]) => v)]));
  const found = new Map<string, boolean>();
  return (inside) => {
    const types = new Set<Id>(), named = new Set<Id>();
    let open = false;
    for (const n of inside) {
      const t = info.typeOf.get(n.id);
      if (t) { open ||= asksOfAny(t, info.subst, variables); typesIn(JSON.stringify(info.subst.zonk(t))).forEach((c) => types.add(c)); }
      if (n.kind === "ref") { const k = code.nodes[n.target]?.kind; if (k === "def" || k === "builtin") named.add(n.target); }
    }
    if (inside.some(comparing)) return true;
    const key = `${open} ${[...named].sort()} ${[...types].sort()}`;
    let r = found.get(key);
    if (r === undefined) found.set(key, r = asked(named, types, open));
    return r;
  };
  function asked(named: Set<Id>, types: Set<Id>, open: boolean): boolean {
    const all = new Set<Id>([...named, ...types]), walked = new Set<Id>();
    for (;;) {
      const next = [...all].filter((d) => !walked.has(d) && code.nodes[d]);
      if (!next.length) break;
      next.forEach((d) => walked.add(d));
      dependenciesOfAll(code, next, all);
      const byType = [...all].some((d) => useOf0(d) === "with floats");
      for (const { iface, def, at } of impls) {
        if (all.has(def) || !(all.has(iface) || (byType && (iface === ORDERED || iface === SHOWN)))) continue;
        if (at.every((t) => all.has(t) || (t.startsWith("type.") && t !== NUMBER))) all.add(def);
      }
    }
    // In a generic definition a value may be of any type, with any order and
    // sum of its own.
    if (open && impls.some((i) => all.has(i.iface))) return true;
    const floats = open || all.has(NUMBER);
    // A case chosen by a number written out compares with it.
    if (floats && [...all].some((d) => code.nodes[d]?.kind === "def" && subtreeKept(code, d).some((x) => comparing(code.nodes[x])))) return true;
    return [...all].some((d) => { const u = useOf0(d); return u === "always" || (u === "with floats" && floats); });
  }
  function useOf0(d: Id): Use { return code.nodes[d]?.kind === "builtin" ? useOf(d) : "never"; }
}
