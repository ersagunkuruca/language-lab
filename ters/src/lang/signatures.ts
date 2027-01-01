// Signatures as pins (REVIEW.md §4.6). Types are never written by hand; a
// pin freezes the type the checker inferred for a definition, so it becomes
// an interface:
//
//   - edits inside the definition must keep it (the checker says so at the
//     definition, not at some caller far away);
//   - callers are checked against the pin, not against the body;
//   - so checking can stop at a pin: a change inside a pinned definition
//     never needs its callers rechecked (check-cache.ts keys a caller's
//     check by its callees' schemes, which a pin keeps).
//
// A pin is a side table keyed by id, like names: `signatures.json` next to
// code.json, and `pins` in a module. Published definitions are always pinned
// (src/lang/modules.ts), and the editor can pin any definition. A body may
// be more general than its pin (a pin can promise less), never less general
// and never with more effects.

import type { Id } from "../model.ts";
import type { Names } from "../presentation.ts";
import type { Info } from "./infer.ts";
import type { Code } from "../model.ts";
import { pinUnitsOf, type PinUnits } from "../units.ts";
import { showWithPinUnits } from "./unit-types.ts";
import { CONSOLE, FRACTION, NUMBER, instantiate, schemeArith, schemeNeeds, showType, Subst, TypeError, type Row, type Scheme, type Type } from "./types.ts";

// A scheme with its variables numbered 0, 1, … by first appearance, rows
// after them. Equal pins are equal JSON.
// A pin also keeps its definition's units (L252e, units.ts PinUnits):
// what it says of its inputs' and result's units, unit variables and all.
export type Pin = Scheme & { units?: PinUnits };
export type Pins = Record<Id, Pin>;

// An effect's own arguments in a row (State s), the same way as the rest
// of the type: a pin without them made `with state`'s State any state, so
// a state that was a List a stayed one, and C read its items as Float64s
// (I552). Only when there are any, so other pins keep their hash.
const effArgs = (r: Row, go: (t: Type) => Type): { args?: Record<Id, Type[]> } => {
  const es = Object.keys(r.args ?? {}).filter((e) => r.args![e].length).sort();
  return es.length ? { args: Object.fromEntries(es.map((e) => [e, r.args![e].map(go)])) } : {};
};

const LITERAL_MARKS = ["fractional", "whole", "decimal"] as const;

export function canonical(sc: Scheme): Pin {
  const vars = new Map<number, number>();
  const rows = new Map<number, number>();
  const bound = new Set(sc.vars), boundRows = new Set(sc.rows);
  const walk = (t: Type) => {
    if (t.t === "var") { if (bound.has(t.v) && !vars.has(t.v)) vars.set(t.v, vars.size); }
    else if (t.t === "con") t.args.forEach(walk);
    else { t.params.forEach(walk); walk(t.ret); Object.keys(t.eff.args ?? {}).sort().forEach((e) => t.eff.args![e].forEach(walk)); if (t.eff.tail !== null && boundRows.has(t.eff.tail) && !rows.has(t.eff.tail)) rows.set(t.eff.tail, -1); }
  };
  walk(sc.type);
  let next = vars.size;
  for (const r of rows.keys()) rows.set(r, next++);
  const go = (t: Type): Type => {
    if (t.t === "var") return { t: "var", v: vars.get(t.v) ?? t.v };
    if (t.t === "con") return { t: "con", id: t.id, args: t.args.map(go) };
    const eff: Row = { effs: [...t.eff.effs].sort(), tail: t.eff.tail === null ? null : rows.get(t.eff.tail) ?? t.eff.tail, ...effArgs(t.eff, go), ...(t.eff.tail === null && t.eff.name !== undefined ? { name: t.eff.name } : {}) };
    return { t: "fn", params: t.params.map(go), ret: go(t.ret), eff };
  };
  const plain = new Set(sc.plain ?? []), numbers = new Set(sc.numbers ?? []);
  const out: Pin = { vars: [...vars.values()], rows: [...rows.values()], type: go(sc.type), plain: [...vars].filter(([v]) => plain.has(v)).map(([, i]) => i) };
  // Only when there are any, so every signature written before keeps its hash.
  const nums = [...vars].filter(([v]) => numbers.has(v)).map(([, i]) => i);
  if (nums.length) out.numbers = nums;
  // A number that can't be an Int (0.5 is used with it), and what one left
  // open is: a pin without them let a caller give an Int, which the body
  // then met 0.5 at (I2064).
  for (const k of ["arith", "less", "ordered", ...LITERAL_MARKS] as const) {
    const these = new Set(sc[k] ?? []);
    const at = [...vars].filter(([v]) => these.has(v)).map(([, i]) => i);
    if (at.length) out[k] = at;
  }
  // The interfaces its variables need (INTERFACES.md), the same way.
  const needs = (sc.needs ?? []).filter(([v]) => vars.has(v)).map(([v, i]): [number, Id] => [vars.get(v)!, i]).sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  if (needs.length) out.needs = needs;
  // Rows a search runs (no world effects) and rows inside others (types.ts
  // Subst), the same way.
  const noWorld = (sc.noWorld ?? []).filter((r) => rows.has(r)).map((r) => rows.get(r)!).sort((a, b) => a - b);
  if (noWorld.length) out.noWorld = noWorld;
  const subs = (sc.subs ?? []).filter(([f, t]) => rows.has(f) && rows.has(t)).map(([f, t]): [number, number] => [rows.get(f)!, rows.get(t)!]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (subs.length) out.subs = subs;
  // Uses of an interface's operation at its variables (Ordered's <, which
  // may not finish at Real, L88), the same way; a row it doesn't own is
  // kept closed, so a use that would need it to do more is an error.
  const effectsAt = (sc.effectsAt ?? []).filter(([v]) => vars.has(v)).map(([v, i, f, r]): [number, Id, number, number | null] => [vars.get(v)!, i, f, r === null ? null : rows.get(r) ?? null]);
  if (effectsAt.length) out.effectsAt = effectsAt;
  return out;
}

// A named row's name (HOSTS.md, L58) is kept in a pin for showing it, and
// isn't part of the signature: the same effects are the same type.
export const pinKey = (sc: Scheme | undefined) => (sc ? JSON.stringify(canonical(sc), (k, v) => (k === "name" ? undefined : v)) : "");
// With the units the pin keeps (L252e), as the signature line shows them.
export const showPin = (p: Pin, names: Names) => (p.units ? showWithPinUnits(p, p.units, names) : showType(p.type, names, schemeArith(p), [], schemeNeeds(p), p.effectsAt));

// Pin these definitions at the types the checker gives them now, and,
// given their code, at the units their bodies give them (L252e): each
// input and the result where it is a number, or may be one (a type
// variable), and each slot of one inside a List, a Map, a tuple.
export function pinsOf(info: Info, defs: Id[], code?: Code): Pins {
  const out: Pins = {};
  for (const d of defs) {
    const sc = info.schemes.get(d);
    if (!sc) continue;
    const p: Pin = canonical(sc);
    const t = info.subst.zonk(sc.type);
    const at = (port: string): Type | undefined => (t.t === "fn" ? (port === "out" ? t.ret : t.params[+port]) : port === "out" ? t : undefined);
    const units = code && pinUnitsOf(code, d, (port, slot) => { const x = at(port); return !!x && numberAt(x, slot); });
    if (units) p.units = units;
    out[d] = p;
  }
  return out;
}
// Whether a value of type t has a number at slot `slot` (units.ts: a path
// of parameter numbers, the zeros it ends in left off).
function numberAt(t: Type, slot: string): boolean {
  let x = t;
  for (const j of slot ? slot.split(".").map(Number) : []) { if (x.t !== "con" || !x.args[j]) return false; x = x.args[j]; }
  while (x.t === "con" && x.args.length) x = x.args[0];
  return x.t === "var" || (x.t === "con" && x.id === NUMBER);
}

// A pin's own copy for one run of the checker: its variables renumbered
// past everything the checker has made, so they can't meet live ones.
export function fresh(p: Pin, s: Subst): Scheme {
  const m = new Map<number, number>();
  for (const v of [...p.vars, ...p.rows]) m.set(v, s.next++);
  const go = (t: Type): Type => {
    if (t.t === "var") return { t: "var", v: m.get(t.v) ?? t.v };
    if (t.t === "con") return { t: "con", id: t.id, args: t.args.map(go) };
    return { t: "fn", params: t.params.map(go), ret: go(t.ret), eff: { effs: t.eff.effs, tail: t.eff.tail === null ? null : m.get(t.eff.tail) ?? t.eff.tail, ...effArgs(t.eff, go), ...(t.eff.name !== undefined ? { name: t.eff.name } : {}) } };
  };
  return { vars: p.vars.map((v) => m.get(v)!), rows: p.rows.map((r) => m.get(r)!), type: go(p.type), plain: (p.plain ?? []).map((v) => m.get(v)!), numbers: (p.numbers ?? []).map((v) => m.get(v)!),
    ...(p.arith ? { arith: p.arith.map((v) => m.get(v)!) } : {}), ...(p.less ? { less: p.less.map((v) => m.get(v)!) } : {}), ...(p.ordered ? { ordered: p.ordered.map((v) => m.get(v)!) } : {}),
    ...Object.fromEntries(LITERAL_MARKS.flatMap((k) => (p[k] ? [[k, p[k]!.map((v) => m.get(v)!)]] : []))),
    ...(p.noWorld ? { noWorld: p.noWorld.map((r) => m.get(r)!) } : {}), ...(p.subs ? { subs: p.subs.map(([f, t]): [number, number] => [m.get(f)!, m.get(t)!]) } : {}),
    ...(p.needs ? { needs: p.needs.map(([v, i]): [number, Id] => [m.get(v)!, i]) } : {}),
    ...(p.effectsAt ? { effectsAt: p.effectsAt.map(([v, i, f, r]): [number, Id, number, number | null] => [m.get(v)!, i, f, r === null ? null : m.get(r) ?? null]) } : {}) };
}

// The pin's type with its variables made rigid: each one a type of its own
// that only matches itself, each row tail an effect of its own. A body
// fits the pin when its type, instantiated, unifies with this. A row inside
// another (Scheme.subs) puts its effect in that one too, so a body may pass
// its effects on; a row the pin lets do anything carries a world effect, so
// a body that runs it under a search doesn't fit.
export const RIGID = "pin.";
export function rigid(sc: Scheme): Type {
  const noWorld = new Set(sc.noWorld ?? []);
  const inside = (r: number): string[] => [`${RIGID}row.${r}`, ...(sc.subs ?? []).filter(([, t]) => t === r).flatMap(([f]) => inside(f))];
  const plain = new Set(sc.plain ?? []), numbers = new Set(sc.numbers ?? []);
  const arith = new Set(sc.arith ?? []), less = new Set(sc.less ?? []), ordered = new Set(sc.ordered ?? []), fractional = new Set(sc.fractional ?? []);
  const kind = (v: number) => (numbers.has(v) ? "numbers" : ordered.has(v) ? "ordered" : arith.has(v) ? "arith" : less.has(v) ? "less" : plain.has(v) ? "plain" : "any") + (fractional.has(v) ? FRACTION : "");
  const go = (t: Type): Type => {
    if (t.t === "var") return sc.vars.includes(t.v) ? { t: "con", id: `${RIGID}${kind(t.v)}.${t.v}`, args: [] } : t;
    if (t.t === "con") return { t: "con", id: t.id, args: t.args.map(go) };
    const tail = t.eff.tail;
    const eff: Row = tail !== null && sc.rows.includes(tail) ? { effs: [...new Set([...t.eff.effs, ...inside(tail), ...(noWorld.has(tail) ? [] : [CONSOLE])])], tail: null, ...effArgs(t.eff, go) } : { ...t.eff, ...effArgs(t.eff, go) };
    return { t: "fn", params: t.params.map(go), ret: go(t.ret), eff };
  };
  return go(sc.type);
}

// Can a definition pinned `neu` take the place of one pinned `old` in every
// program that uses it (SHARING.md §2, L111)? When the new pin is at least
// as general: its type, instantiated, unifies with the old one's held rigid
// (as a body is checked against its pin), it does no effect the old one
// didn't, and every interface it needs of a variable the old one said.
// `(List a) -> List a` may replace `(List Float64) -> List Float64`; the
// other way round may not.
export function atLeastAsGeneral(neu: Pin, old: Pin): boolean {
  const s = new Subst();
  const vars = (p: Pin) => [...p.vars, ...p.rows];
  s.next = Math.max(0, ...vars(neu), ...vars(old)) + 1;
  const o = fresh(old, s);
  s.plainArgs = (id, args) => (id.startsWith(`${RIGID}any.`) ? null : args);
  try { s.unify(instantiate(neu, s), rigid(o)); }
  catch (e) { if (e instanceof TypeError) return false; throw e; }
  const said = new Set((o.needs ?? []).map(([v, i]) => `${v}|${i}`));
  return s.wanted.every((w) => {
    const r = s.resolve(w.t);
    if (r.t !== "con" || !r.id.startsWith(RIGID)) return true;
    return said.has(`${r.id.slice(r.id.lastIndexOf(".") + 1)}|${w.iface}`);
  });
}
