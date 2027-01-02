// The editor's view of typed programs (src/lang/): blocks you click, holes
// that know their type, and the gestures that can't produce a type error.
//
// Every expression is a span with its node id and its inferred type, so the
// type of anything is a hover away. Edits are pure functions here; each is
// checked by re-inferring the whole program and refused if it adds an error.

import type { Code, Id, Node, NodeData, NodeOf } from "../ters/src/model.ts";
import { nodesOfKindIn, children, collect, derived, derivedFrom, freshId, layerOf, onLayer, parentAt, parentLookup, parentOf, portsOf, scanningOnLayer, refTargets, replace, subtree, swapIn, copyNodes, dropNode, nodeEntries, nodeIds, nodeValues, withNodes } from "../ters/src/model.ts";
import type { Names, Notation, Presentation } from "../ters/src/presentation.ts";
import blocksStyle from "../ters/styles/blocks.json" with { type: "json" };
import { fillings, fillingsInPieces, fillingSubst, implementationKey, implementationOf, infer as check, inferEdited, type Filling, type Info, type Options } from "../ters/src/lang/infer.ts";
import { CheckCache } from "../ters/src/lang/check-cache.ts";
import { groupStore } from "./checkStore.ts";
import { isCall, isPublished, isUse, isBound, useTarget, type Call, type Use } from "../ters/src/model.ts";
import { answerKeys } from "../ters/src/lang/ports.ts";
import { LIBRARY, NUMBERS, PRELUDE, RATIONAL_TYPE, TREES } from "../ters/src/lang/library.ts";
import { RATIONAL_TYPE_ID } from "../ters/src/lang/prelude-ids.ts";
import { B } from "../ters/src/prelude.ts";
import { pinsOf, showPin, type Pins } from "../ters/src/lang/signatures.ts";
import { dropLoose, setLoose, wireIn } from "./drafts.ts";
import { addVariant, fillHole } from "../ters/src/lang/refactor.ts";
import { partNamed } from "../ters/src/lang/results.ts";
import { portLabel } from "../ters/src/lang/equations.ts";
import { planSolve } from "../ters/src/lang/solve.ts";
import { solveMode } from "../ters/src/lang/modes.ts";
import { std, ARITH, ARITHMETIC, ASSOCIATIVE, LEFT_ONLY, CONS, DIVIDE, FALSE, LITERAL, NIL, S, SHOW_ANY, SIGS, SMART, TRUE, TUPLE_MAX, WHOLE_POWER } from "../ters/src/lang/std.ts";
import { tuplePart, tupleVariant } from "../ters/src/lang/std-values.ts";
import { LIST } from "../ters/src/lang/std-ids.ts";
import { answersInput, INT, NUMBER, STRING, Subst, freeVars, schemeArith, shownIn, showType, type Type } from "../ters/src/lang/types.ts";
import { parseUnit, type Unit } from "../ters/src/units.ts";
import { keptDigits, litValue, ratioParts, read as readInt } from "../ters/src/lang/int.ts";
import { DEF_VALUE, type Value } from "../ters/src/lang/run.ts";
import { parseValue } from "../ters/src/lang/values.ts";
import { choose, representationsIn } from "../ters/src/lang/represent.ts";
import { storedRows } from "../ters/src/lang/library-reps.ts";
import { leftToWays, pickWays, waysIn } from "../ters/src/lang/ways.ts";
import { blocksOf, blocksText, litLabel, type Blk, type Piece, type Shape } from "../ters/src/lang/render.ts";
import { matchRows, patternText, shape, sharedOtherwise } from "../ters/src/lang/patterns.ts";
import { h, type Kid } from "./dom.ts";
import { nfc } from "../ters/src/lang/border.ts";

// A copy of use `n` of `target` with its given ports `given`: its bound
// ports through `bind` and its body through `go`, when it has them. A use
// that gives its ports as a tuple (L211) has neither.
function useCopy(add: (n: NodeData) => Id, target: Id, given: Record<string, Id>, n: Use, go: (id: Id) => Id, bind: (id: Id) => Id = go): NodeData {
  if (!isBound(n)) return { kind: "call", fn: add({ kind: "ref", target }), given };
  const binds = Object.fromEntries(Object.entries(n.binds).map(([k, b]) => [k, bind(b)])), body = go(n.body);
  return { kind: "call", fn: add({ kind: "ref", target }), given, binds, body };
}

// A builtin's own type (std.ts SIGS), made once per check of the program:
// its type variables come from one copy of the substitution, not a copy
// per call, which on Spacetime cost half a second a graph (I101).
const sigTypes = new WeakMap<Info, { s: Info["subst"]; types: Map<Id, Type> }>();
// The substitution sigType's types were made in, with what each variable
// is held to.
function sigSubst(info: Info) {
  let c = sigTypes.get(info);
  if (!c) sigTypes.set(info, (c = { s: info.subst.clone(), types: new Map() }));
  return c.s;
}
// Whether anything outside a definition uses it: a call from another
// definition, or a reference to it. Its own recursive calls don't count.
export function usedOutside(code: Code, d: Id): boolean {
  const own = new Set(subtree(code, d));
  return nodeValues(code.nodes).some((n) => n.kind === "ref" && n.target === d && !own.has(n.id));
}

export function sigType(info: Info, target: Id): Type | undefined {
  const sig = SIGS[target];
  if (!sig) return undefined;
  const c = { s: sigSubst(info), types: sigTypes.get(info)!.types };
  let t = c.types.get(target);
  if (!t) c.types.set(target, (t = sig(c.s)));
  return t;
}
// Shown once per version of the program and of the names (E200b): every
// redraw put every node's type in its hover title again, a fifth of a
// click's time in Constructions.
const shownTypes = new WeakMap<Info, WeakMap<Names, Map<Id, string | null>>>();
// And what each type shown reads of the checker, once per version (I192).
const showers = new WeakMap<Info, (t: Type, names: Names) => string>();
export const typeOf = (info: Info | null, id: Id, names: Names): string | null => {
  if (!info) return null;
  let show = showers.get(info);
  if (!show) showers.set(info, (show = shownIn(info.subst)));
  let byNames = shownTypes.get(info);
  if (!byNames) shownTypes.set(info, (byNames = new WeakMap()));
  let m = byNames.get(names);
  if (!m) byNames.set(names, (m = new Map()));
  if (m.has(id)) return m.get(id)!;
  const t = info.typeOf.get(id), shown = t ? show(t, names) : null;
  m.set(id, shown);
  return shown;
};

// A name several things share (`as float64` is Int's, Rational's, Fixed's
// and Algebraic's): a call of one says which it took, by its own type,
// "as float64 : (Fixed) -> Float64" (E223). Null for a name only one has.
const sharedNames = new WeakMap<Names, Map<string, number>>();
export function tookType(code: Code, info: Info | null, names: Names, id: Id): string | null {
  const n = code.nodes[id], f = isCall(n) ? code.nodes[n.fn] : n;
  const name = f?.kind === "ref" ? names[f.target] : undefined;
  if (!info || f?.kind !== "ref" || !name) return null;
  let m = sharedNames.get(names);
  if (!m) {
    sharedNames.set(names, (m = new Map()));
    for (const [k, v] of Object.entries(names)) if (["builtin", "def", "variant", "field"].includes(code.nodes[k]?.kind ?? "")) m.set(v, (m.get(v) ?? 0) + 1);
  }
  if ((m.get(name) ?? 0) < 2) return null;
  const own = info.schemes.get(f.target)?.type ?? sigType(info, f.target);
  return own ? `${name} : ${showType(own, names).replace(/ -\[[^\]]*\]->/g, " ->")}` : null;
}

// ---------------------------------------------------------------- view

// The pane draws what the blocks text prints (render.ts blocksOf), so the
// two can't drift apart: a piece that stands for a node is a span you can
// click, with its type on hover; a group of lines is a box.
type Shapes = { shape?: Record<Id, Shape>; depth?: number; width?: number };
// The blocks a definition's pane draws, laid out: a big one's in a task of
// its own before they're drawn (E319k), given to renderTyped as `laid`.
export const layTyped = (code: Code, pres: Presentation, info: Info | null, defId: Id, loose?: Record<Id, Id>, shapes: Shapes = {}): Blk[] => blocksOf(code, pres, info, defId, { pane: true, loose, ...shapes });
export function renderTyped(code: Code, pres: Presentation, info: Info | null, defId: Id, selected: Id | null, loose?: Record<Id, Id>, groups: Groups = {}, folded: Id[] = [], shapes: Shapes = {}, laid?: Blk[]): HTMLElement {
  const errorAt = new Map((info?.errors ?? []).map((e) => [e.id, e.message]));
  const cls = (id: Id | undefined, c: string | undefined) => (id ? `x ${c ?? ""}${selected === id ? " sel" : ""}${errorAt.has(id) ? " err" : ""}` : c);
  const title = (id: Id | undefined, more?: string) => {
    const took = id && isCall(code.nodes[id]) ? tookType(code, info, pres.names, id) : null;
    const said = id ? errorAt.get(id) ?? ([ownTypeOf(id), took].filter(Boolean).join("\n") || undefined) : undefined;
    return said && more ? `${said}\n\n${more}` : said ?? more;
  };
  // A name of a definition hovers as the definition's own type. Its type
  // here has the caller's effects in its row (range inside a seeded action
  // reads -[Random]->), which reads as if range drew numbers itself; where
  // it's used at other types, those follow, without the caller's effects.
  const ownTypeOf = (id: Id) => {
    const n = code.nodes[id];
    if (n?.kind !== "ref" || !info) return typeOf(info, id, pres.names);
    const own = info.schemes.get(n.target)?.type ?? sigType(info, n.target);
    const here = typeOf(info, id, pres.names);
    if (!own) return here;
    // A generic one (+ on Float64s) says what it is here too.
    const mine = showType(own, pres.names), bare = (t: string | null) => t?.replace(/ -\[[^\]]*\]->/g, " ->");
    return here && bare(here) !== bare(mine) ? `${mine}\nhere: ${bare(here)}` : mine;
  };
  // What only the pane shows (a name's type, a hole's) is marked aside.
  const piece = (p: Piece): Kid => (typeof p === "string" ? p : h("span", { class: `${cls(p.id, p.cls)}${p.pane ? " aside" : ""}`, "data-id": p.id, title: title(p.id, p.title) }, ...p.kids.map(piece)));
  const draw = (b: Blk): HTMLElement => {
    const g = grouped.get(b);
    if (g) {
      const shut = folded.includes(g), n = blocksText([b]).length;
      const head = h("div", { class: "grp-t", "data-fold": g, title: shut ? "Unfold: show its lines (the graph's group unfolds too)" : "Fold into one line (the graph's group folds too)" },
        `${shut ? "▸" : "▾"} group`, shut ? h("span", { class: "grp-n" }, ` · ${n} line${n === 1 ? "" : "s"}`) : null);
      return h("div", { class: `grp${shut ? " folded" : ""}` }, head, ...(shut || !("kids" in b) ? [] : b.kids.map(draw)));
    }
    if ("line" in b) return h("div", { class: `ln${b.id ? ` ${cls(b.id, b.cls)}` : b.cls ? ` ${b.cls}` : ""}`, "data-id": b.id }, ...b.line.map(piece));
    const c = [b.pad ? "ind" : "", cls(b.id, b.cls) ?? ""].filter(Boolean).join(" ");
    return h("div", { class: c || undefined, "data-id": b.id, style: b.pad && b.pad !== 2 ? `padding-left: ${b.pad * 11}px` : undefined }, ...b.kids.map(draw));
  };
  const grouped = new WeakMap<Blk, Id>();
  return h("div", { class: "typed" }, ...groupBlocks(laid ?? layTyped(code, pres, info, defId, loose, shapes), groups, grouped).map(draw));
}

// A group the graph draws (BACKLOG E111) is bracketed in the blocks too
// (E145): the lines that hold its members, from the first to the last, in
// the innermost block that holds them all. A view, like the graph's: the
// code doesn't change, and folding it here folds it there.
export type Groups = Record<Id, Id[]>;
export function groupBlocks(bs: Blk[], groups: Groups, mark: WeakMap<Blk, Id>): Blk[] {
  // A group in a group stands for what it holds.
  const members = (g: Id, seen = new Set<Id>()): Set<Id> => {
    seen.add(g);
    return new Set((groups[g] ?? []).flatMap((m) => (groups[m] && !seen.has(m) ? [...members(m, seen)] : [m])));
  };
  const ids = (b: Blk, out = new Set<Id>()): Set<Id> => {
    if (b.id) out.add(b.id);
    const piece = (p: Piece) => { if (typeof p !== "string") { if (p.id) out.add(p.id); p.kids.forEach(piece); } };
    if ("line" in b) b.line.forEach(piece);
    else b.kids.forEach((k) => ids(k, out));
    return out;
  };
  const wrap = (list: Blk[], g: Id, want: Set<Id>): Blk[] | null => {
    const hits = list.map((b, i) => ([...ids(b)].some((x) => want.has(x)) ? i : -1)).filter((i) => i >= 0);
    if (!hits.length) return null;
    const one = list[hits[0]];
    // All in one block, and not the block itself: look inside it.
    if (hits.length === 1 && "kids" in one && !(one.id && want.has(one.id))) {
      const inner = wrap(one.kids, g, want);
      if (inner) return list.map((b, i) => (i === hits[0] ? { ...one, kids: inner } : b));
    }
    const box: Blk = { kids: list.slice(hits[0], hits[hits.length - 1] + 1), pad: 0 };
    mark.set(box, g);
    return [...list.slice(0, hits[0]), box, ...list.slice(hits[hits.length - 1] + 1)];
  };
  // Inner groups first, so an outer one brackets theirs.
  const order = Object.keys(groups).sort((a, b) => members(a).size - members(b).size);
  return order.reduce((acc, g) => wrap(acc, g, members(g)) ?? acc, bs);
}

// ---------------------------------------------------------------- edits

// missing: refused because a type has no implementation of an interface
// the edit needs, so the editor can offer to write one (BACKLOG E140).
export type TEdit = { ok: true; code: Code; names: Names; select?: Id; note: string; choices?: { label: string; edit: TEdit }[] } | { ok: false; reason: string; missing?: Info["errors"][number]["missing"] };

// What "where a is a Number" means, for the ⓘ beside a type that says it
// (I9030: a count written 1 and + 1 showed as "b is a Number", not Int).
// null for a type that leaves no number open.
export function numberTip(type: string): string | null {
  const m = /(?:where |, and )(\w+(?:, \w+)*) (?:is a Number|are Numbers)\b/.exec(type);
  if (!m) return null;
  return `${m[1]} can be any kind of number: each use picks one, such as Int or Float64. A whole number that no use picks for is an Int.`;
}

// Names for messages: the library's and the presentation's, under the
// program's own (which are what edits change and store).
let display: Names = {};
export const setDisplayNames = (n: Names) => { display = n; };

// Accept only if the program has no more type errors than before.
// Every program is checked with the modules' pins, and without offering
// their helpers.
// The program's own pins (signatures.ts) join the modules'; a pin of a
// definition that's gone is dropped.
let programPins: Pins = {};
export const setProgramPins = (p: Pins) => { programPins = p; };
const INSIDERS = [...PRELUDE.code.defs, ...TREES.code.defs, ...NUMBERS.code.defs];
// Each definition group's check is kept between checks (L215b,
// check-cache.ts): an edit checks the groups it changed, and their callers
// only where a type changed.
const CACHE = new CheckCache(4000, groupStore);
// The options are the same object while the pins are the same, so the
// library's kept check (L216, infer.ts `under`) is found again: made anew
// for each check, they missed it, and every edit checked the library too.
let lastOptions: { pins: Pins; own: [Id, unknown][]; options: Options } | null = null;
// A program merged onto the library is checked on its layer (model.ts
// onLayer, E253d), as load.ts base puts one: the check's scans of every
// node read the library's picks, made once, and look only at the
// program's own. Each edit makes a new code, so each is put on it here.
const LIBRARY_DEFS = LIBRARY.code.defs.map((d) => [d, LIBRARY.code.nodes[d]] as const);
const onLibrary = (code: Code) => LIBRARY_DEFS.every(([d, n]) => code.nodes[d] === n);
// An edit's program, once it is the document's, is read as any program on the
// library's layer is, and no longer as the one before it with some nodes
// changed: that one is a step of a chain which every scan of the page went
// down, or walked the library's nodes again for (I4058).
export function settle(code: Code): void {
  if (derived.has(code) && onLibrary(code)) { derived.delete(code); onLayer(code, LIBRARY.code); }
}
export const infer = (code: Code, names: Names = {}): Info => {
  const near = inferNear(code, names);
  if (near) return near;
  const r = check(code, names, undefined, lastOptions!.options);
  remember(code, r);
  return r;
};
// The check when it's kept, or an edit's over one checked lately; null
// when only the whole check would do, which grows with the program (the
// editor asks the worker for it, E319g).
export const inferNear = (code: Code, names: Names = {}): Info | null => {
  if (!layerOf(code) && !derived.has(code) && onLibrary(code)) onLayer(code, LIBRARY.code);
  const own = Object.entries(programPins).filter(([d]) => code.nodes[d]?.kind === "def");
  const same = lastOptions && lastOptions.pins === programPins && lastOptions.own.length === own.length && own.every(([d, p], i) => lastOptions!.own[i][0] === d && lastOptions!.own[i][1] === p);
  // As load.ts checkOptions: the modules' private cases are theirs to
  // build, a program's own are the program's (L165, E209).
  if (!same) lastOptions = { pins: programPins, own, options: { pins: { ...LIBRARY.pins, ...Object.fromEntries(own) }, hidden: LIBRARY.hidden, insiders: INSIDERS, library: LIBRARY.code.defs, cache: CACHE } };
  const options = lastOptions!.options;
  // An edit of a program checked lately is checked over that check (I304,
  // infer.ts inferEdited): the definitions it changed, and their users
  // where a type changed. The palette's fillings, the MCP's readings and
  // the program after each edit are each a few nodes from one of these.
  const known = checkedAs.get(code);
  if (known?.options === options) return known;
  // A program derived from one checked (a filling's) is checked over that
  // one's check, kept for as long as the program is; any other, over one
  // of the last few checked.
  const from = derived.get(code)?.base, base = from && checkedAs.get(from);
  for (const b of base ? [{ code: from!, info: base }] : from ? [] : recent) {
    if (b.info.options !== options) continue;
    const r = inferEdited(b.code, code, names, b.info, options);
    if (r) { remember(code, r); return r; }
  }
  return null;
};
// The programs checked lately, newest first.
const recent: { code: Code; info: Info }[] = [];
const checkedAs = new WeakMap<Code, Info>();
const remember = (code: Code, info: Info) => { checkedAs.set(code, info); recent.unshift({ code, info }); recent.length = Math.min(recent.length, 3); };
// The options the last check above was given (pins, the library's hidden
// and private cases), for a check made elsewhere to match (coreMain.ts).
export const programOptions = () => lastOptions?.options;

// A published definition is named by its content, so it can't change: an
// edit that would change one is refused.
const published = nodeValues(LIBRARY.code.nodes).filter((n) => isPublished(n.id));
export function changesPublished(code: Code): Id | null {
  const n = published.find((n) => code.nodes[n.id] !== n && JSON.stringify(code.nodes[n.id]) !== JSON.stringify(n));
  return n ? n.id.split(":")[0] : null;
}

// The check an edit was guarded with, for the editor to draw the edited
// program from instead of checking it again (I136): the same code under
// the same pins.
let lastGuard: { code: Code; pins: Pins; info: Info } | null = null;
export const guardedInfo = (code: Code, pins: Pins): Info | null => (lastGuard?.code === code && lastGuard.pins === pins ? lastGuard.info : null);

export function guardTyped(before: Info, code: Code, names: Names, select: Id | undefined, note: string): TEdit {
  const lib = changesPublished(code);
  if (lib) return { ok: false, reason: `${names[lib] ?? display[lib] ?? "that"} is published in a module: it is named by what it says, so it can't change` };
  const after = infer(code, { ...display, ...names });
  lastGuard = { code, pins: programPins, info: after };
  if (after.errors.length > before.errors.length) { const e = nearest(code, after.errors, select); return { ok: false, reason: e.message, ...(e.missing ? { missing: e.missing } : {}) }; }
  return { ok: true, code, names, select, note };
}

// The error to give as the reason: the one at or inside what the edit put
// in, else at the nearest node around it, else the last. One change can
// set off errors further away too (a unit carried on to where it's added
// to another), but the reader looks where they changed it.
function nearest(code: Code, errors: Info["errors"], at: Id | undefined): Info["errors"][number] {
  if (at && code.nodes[at]) {
    const inside = new Set(subtree(code, at));
    const hit = errors.find((e) => inside.has(e.id));
    if (hit) return hit;
    // Up through the parents, looked up once (I304: a parentOf a level,
    // each a walk over every node, was two thirds of filling scan's steps
    // through the MCP, where each refused reading asked).
    const at_ = new Map<Id, Info["errors"][number]>();
    for (const e of errors) if (!at_.has(e.id)) at_.set(e.id, e);
    const up = scanningOnLayer(code, () => parentLookup(code));
    for (let p = up(at); p; p = up(p)) {
      const e = at_.get(p);
      if (e) return e;
    }
  }
  return errors.at(-1)!;
}

export function fill(code: Code, names: Names, info: Info, hole: Id, f: Filling, label: string, defId?: Id): TEdit {
  const e = fillHole(code, names, hole, f, display);
  // Select the next hole in reading order, so filling goes on where it
  // should: inside what was just placed, else further on, else from the top.
  // A literal stays selected, to type its value.
  const next = defId && f.kind !== "lit" ? nextHole(e.code, defId, hole) : undefined;
  return guardTyped(info, e.code, e.names, next ?? hole, `Filled with ${label}.${defId && f.kind !== "lit" && !next ? " No holes left in this definition." : ""}`);
}

// What text that didn't read says (I231): an operator from another
// language named with Ters's own, a bracket left open, else the token the
// reader stopped at. The reader's own words ("a binder", "unexpected text
// at 3") named neither the token nor what to write instead.
const FOREIGN: [RegExp, string, true?][] = [
  // I905: k !== 1 was told == isn't Ters.
  [/!==/, "not equal is ≠, as in x ≠ 1"],
  [/===?/, "equality is one =, as in if x = 1 then …"],
  [/&&/, "write and"],
  [/\|\|/, "write or"],
  // I714: these were said as "! isn't Ters: write not" and "isn't read as
  // a whole".
  [/!!/, "the item at a position is item at(xs, 0, stand-in)"],
  [/(?<![\p{L}\p{N}_'])if\s*\([^]*\)\s*\{/u, "an if with braces isn't read: a choice of two is if c then a else b, as in if x > 1 then 1 else 2", true],
  // I722: Python's if c: a, an if with braces and no parentheses, Ruby's
  // end, and an if with nothing after then said "nothing is named if x".
  [/(?<![\p{L}\p{N}_'])if\s[^{:]*(?:\{|:)|(?<![\p{L}\p{N}_'])else\s*:|(?<![\p{L}\p{N}_'])(?:if|then|else)\b[^]*\send\s*$|(?<![\p{L}\p{N}_'])then\s*$/u, "a choice of two is if c then a else b, as in if x > 1 then 1 else 2", true],
  // I4046: an if typed as far as its condition, or its else, said "nothing is
  // named if n here".
  [/(?:^|[(\[,=>→]|(?<![\p{L}\p{N}_'])(?:then|else))\s*if\s(?:(?!(?<![\p{L}\p{N}_'])then\b)[^])+$/u, "an if needs a then and an else, as in if x > 1 then a else b", true],
  [/(?<![\p{L}\p{N}_'])then\b[^]*\selse\s*$/u, "a value goes after else, as in if x > 1 then a else b", true],
  [/^\s*unless\s/, "unless isn't Ters: a choice of two is if not c then a else b", true],
  [/(?<![\p{L}\p{N}_'])match\s+[^]*?\swith\b|(?<=[\p{L}\p{N}_')\]]\s+)match\s*\{/u, "a match is written match x, then each case on a line below it, as in 1 → 2, and otherwise → 3", true],
  [/^\s*try\s/, "Ters has no exceptions: abort(reason) stops with a reason, and attempt(() => …) keeps it as data, or a match with an abort(reason) case catches it", true],
  [/(?<![\p{L}\p{N}_')\]])!(?!=)/u, "write not, as in not (x < 1)"],  // I520: a pipe was said only to have a word that isn't Ters's.
  [/\|>/, "call the function on it, as in sum(map(xs, f))"],
  // I530: these were said as "unexpected text at 3", inside a call.
  [/\*\*/, "a power is ^, as in 2 ^ 3"],
  // I721: a comment was said as whole division, // and -- after a value,
  // and "no function named / show" for /* c */.
  [/(?:^|\n)[ \t]*(?:\/\/|--)|(?:\/\/|--)[ \t]*\p{L}+[ \t]+\p{L}|\/\*/u, "a comment isn't read in a value: it goes in the node's Comment field", true],
  [/;\s*(?:;|$)|^\s*;/, "a ; stands between two steps, and nothing follows the last one, as in y = 1; y + 1", true],
  [/\/\//, "whole division is quotient(7, 2)"],
  // I516: % read nothing said.
  [/%/, "the remainder is remainder(x, 2)"],
  // I537: these were said as "“<” isn't read" or "an operator or a word in
  // it isn't Ters's".
  // I903: these were said as the ? of a choice of two, or not at all.
  [/\?\?/, "a default where there may be no answer is first(x, else 0)", true],
  // I742: x ?: 1 was told a choice of two, x =/= 1 "isn't read as a whole".
  [/\?:/, "?: isn't Ters: a default where there may be no answer is first(x, else 0)", true],
  [/=\/=/, "=/= isn't Ters: not equal is ≠, as in x ≠ 1", true],
  [/\?\./, "?. isn't Ters: a value that may be missing is an Option, and first(value of(o), else d) gives a default", true],
  [/\?/, "a choice of two is if x < 1 then a else b"],
  // I700: a slice was told item at.
  [/(?<=[\p{L}\p{N}_')\]])\[[^\[\]]*:[^\[\]]*\]/u, "a part of a list is take(drop(xs, 1), 2)"],
  // I717: these were said as "nothing is named case x of 1", "{ isn't
  // Ters: a set is …", "| isn't Ters" and "nothing is named typeof x".
  [/(?<![\p{L}\p{N}_'])elif\b/u, "elif isn't Ters: write else if", true],
  [/(?<![\p{L}\p{N}_'])(?:try\b[\s\S]*\bcatch|throw|raise)\b/u, "Ters has no exceptions: abort(reason) stops with a reason, and attempt(() => …) keeps it as data, or a match with an abort(reason) case catches it", true],
  [/(?<=[\p{L}\p{N}_')\]]\s+)\$\s+(?=[\p{L}\p{N}_(\[])/u, "$ isn't Ters: call the function on it, as in show(x)", true],
  // I746: func(y) { y } said "no case named func".
  [/(?<![\p{L}\p{N}_'.])(?:function\s*\(|(?:func|fun|fn)\s*\([^()]*\)\s*(?:\{|->|=>))/u, "a function is (x) => x + 1", true],
  [/(?<![\p{L}\p{N}_'])(?:case\s+\S[^]*\s+of|switch\s*\()/u, "a match is written match x, then each case on a line below it, as in 1 → 2, and otherwise → 3", true],
  [/<\|/, "call the function on it, as in sum(xs)"],
  [/(?<![\p{L}\p{N}_'])(?:typeof|instanceof|isinstance)(?![\p{L}\p{N}_'])/u, "a type is known before the program runs, not asked of a value: a match tells a type's cases apart"],
  [/(?<=[\p{L}\p{N}_')\]]\s+)is\s+(?:not\s+)?(?:None|null|nil|undefined)\b/u, "an Option with no value is none: x = none tests it"],
  // I727: x is 1 said "nothing is named x is 1", new Map() "there's no
  // function named new Map".
  [/(?<=[\p{L}\p{N}_')\]]\s+)is\s+not\s+(?=[\p{L}\p{N}_(\[−-])/u, "is not isn't Ters: not equal is ≠, as in x ≠ 1", true],
  [/(?<=[\p{L}\p{N}_')\]]\s+)is\s+(?=[\p{L}\p{N}_(\[−-])/u, "is isn't Ters: equality is =, as in x = 1", true],
  [/(?<![\p{L}\p{N}_'])new\s+[\p{L}_][\p{L}\p{N}_']*\s*\(/u, "new isn't Ters: call the function alone, as in f(1); an empty map is empty map, an empty set empty set", true],
  // I701: xs[-1] was told the item at 0.
  [/(?<=[\p{L}\p{N}_')\]])\[\s*[-−]\s*1\s*\]/u, "the last item is item at(reverse(xs), 0, stand-in)"],
  [/(?<=[\p{L}\p{N}_')\]])\[[^\[\]]*\]?/u, "the item at a position is item at(xs, 0, stand-in)"],
  // I704: an infix mod was said as "“mod” isn't read".
  [/(?<=[\p{N})\]]\s+)(?:mod|div|rem)(?=\s+[\p{L}\p{N}_(−-])/u, "an infix mod, div or rem isn't read: the remainder is remainder(a, b), whole division quotient(a, b)", true],
  // I700: Python's a if c else b was said as "“if” isn't read".
  [/(?<=[\p{L}\p{N}_')\]]\s+)if\s+(?:(?!\bthen\b)[\s\S])+?\selse\b/u, "a if c else b isn't Ters: a choice of two is if c then a else b", true],
  [/\blambda\b|\\(?=[\p{L}_])/u, "a function is (x) => x + 1"],
  // I709: these were said as "“(x)” isn't read" and "nothing is named fn x".
  [/(?<=\)\s*)->|\|[\p{L}_][\p{L}\p{N}_', ]*\||(?<![\p{L}\p{N}_'])(?:fn|fun|function)\s+[\p{L}_][\p{L}\p{N}_']*\s*(?:=>|->)/u, "a function is (x) => x + 1"],
  [/=</, "at most is <=, as in x <= 1"],
  [/\[[^\[\]]*\sfor\s+[\p{L}_][\p{L}\p{N}_']*\s+in\s/u, "a list made from another is map(xs, (x) => …), and keep(xs, (x) => …) keeps some of it", true],
  // I749: while k > 0 do k said "nothing is named while k here".
  // I1107: while (true) {} and loop {} were told the set and map braces,
  // so the loops come before them.
  [/(?<![\p{L}\p{N}_'])(?:while|for)\s*\(|(?<![\p{L}\p{N}_'])(?:while\s+true|for\s+[\p{L}_][\p{L}\p{N}_']*\s+in)\b|(?<![\p{L}\p{N}_'])while\s+[^:{]+?(?:\s+do\b|:|\{)|(?<![\p{L}\p{N}_'])loop\s*\{/u, "Ters has no loops: a function calls itself, or map, keep or for each goes over a list", true],
  // I538: braces and single quotes were said as "unexpected text at 2".
  // I559: only braces around items, not steps (`{ c = 3; max(2, c) }`
  // led with this, hiding "no function named max").
  [/\{(?=[^{};=]*[,:][^{};=]*\})|\{(?=\s*\})/, "a set is as set([1, 2]), a map as map([(\"a\", 1)])"],
  [/(?<![\p{L}\p{N}_'])'[^'\s]*'|`[^`]*`/u, "a text is in double quotes, as in \"a\""],
  // I559: `item([1], 0) otherwise 0` was "no case named item".
  [/(?<=[\p{L}\p{N}_')\]][ \t]+)otherwise\b(?![ \t]*(?:→|->))/u, "otherwise after a value isn't read: it starts a match's last case, and a default where there may be no answer is first(x, else 0)", true],
  // I560: words a newcomer brings, said as "nothing is named return 1
  // here", "isn't read as a whole" and "“to” isn't read".
  [/(?<![<>=!+\-*/])[+\-*/]=(?![=>])/, "a name is given once: the next value is a new step, as in y = x + 1"],
  [/(?<![\p{L}\p{N}_'.])(\d+)\s*(?:\bto\b|\.\.)\s*\d/u, "a range of Ints is range from(1, 4), the end left out", true],
  // I561: more of them, said as "nothing is named x here", "“"a” isn't
  // read", "no function named def f" and "nothing is named while true".
  [/(?<![\p{L}\p{N}_'])switch\b/u, "a choice among values is a match: match k, then a line for each, 0 → …", true],
  // I542: a step is written as the text prints one (I538 sent it to a menu).
  [/^let\b(?=\s)/, "a step is y = 1; y + 1"],
  // I542: these were said as "“_000” isn't read" and "no case named show".
  [/\d+(?:_\d+)+/, "a number is written without separators, as in 1000"],
  [/(?<=^|\s)#(?=\s|$)/, "a comment goes in the node's Comment field"],
  // I712: these were said as "“<>” isn't read" and "nothing is named
  // true xor false".
  [/<>|~=/, "not equal is ≠, as in x ≠ 1"],
  [/<<|>>/, "bits move with shifted up(x, n) and shifted down(x, n)"],
  [/(?<![&|])[&|](?![&|>])/, "texts join with ++, and bits with bits and(a, b) or bits or(a, b)"],
  [/\bxor\b/, "bits xor(a, b), or for two Bools a ≠ b"],
  [/(?<![.\d])\.\.(?![.\d])/, "texts join with ++, as in \"a\" ++ \"b\""],
  [/(?<![\p{L}\p{N}_'])#(?=[\p{L}_(])/u, "a list's length is length(xs)"],
  // I705: these were said as "isn't read as a whole".
  // I713: these were said as "no case named y: “:=” isn't read", "expected
  // a value at 1" and "“+1” isn't read".
  [/:=/, "a step names a value with =, as in y = 1; y + 1"],
  [/(?:^|(?<=[(\[,=]))\s*\+(?=\s*[\p{N}\p{L}_(])/u, "a + in front isn't read: a number is written without one, as in 1", true],
  [/::/, "a list with an item in front is cons(1, xs)"],
  [/\.\.\.(?=[\p{L}_\[(])/u, "two lists join with append(a, b), as in append([1], xs)"],
  // I567: Haskell's `print(…) where a = …` was "no case named print:
  // “(a.name” isn't read".
  [/(?<=[\p{L}\p{N}_')\]"]\s+)where\s+[\p{L}_][\p{L}\p{N}_' ]*?\s*=(?![=>])/u, "a where after a value isn't read: a step comes first and the value after it, as in a = 1; a + 1", true],
];
// The name a refusal says nothing has, for Make a definition: cut where the
// hint after it starts, and only a name a definition can have (I545: after
// xs.map(f) the button read "Make a definition named xs.map: a function is
// called on the value, …").
// A reason ended as a sentence: a full stop unless it ends in one, or in
// ? or ! (I546: "did you mean uppercase?." read with both).
export function sentence(reason: string): string {
  return /[.?!]$/.test(reason.trimEnd()) ? reason.trimEnd() : `${reason.trimEnd()}.`;
}
export function missingName(reason: string): string | undefined {
  const named = /^there's no function named (.+?)(?:[;:]|$)/.exec(reason)?.[1];
  return named && /^[\p{L}_][\p{L}\p{N}_' ]*$/u.test(named) ? named : undefined;
}
export function readError(text: string, error: string, code: Code, names: Names, scope?: Map<string, Id>): string {
  const bare = text.replace(/"(?:[^"\\]|\\.)*"/g, (m) => " ".repeat(m.length));
  // I1144: item at(xs, 0, otherwise book(…)) said "there's no function
  // named otherwise book": the hints write the stand-in's place as
  // `otherwise`, and the value goes there alone.
  const otherwise = /^(?:there's no function named|nothing is named) otherwise\s/.test(error) ? /\botherwise\s+(?=\S)/.exec(bare) : null;
  if (otherwise) {
    let k = otherwise.index + otherwise[0].length, depth = 0;
    for (; k < text.length; k++) { const c = text[k]; if ("([{".includes(c)) depth++; else if (")]}".includes(c)) { if (--depth < 0) break; } else if (c === "," && !depth) break; }
    const v = text.slice(otherwise.index + otherwise[0].length, k).trim();
    const call = [...text.slice(0, otherwise.index).matchAll(/(item at|value at)\s*\(/g)].at(-1)?.[1] ?? "item at";
    // value at has no stand-in of its own: a map's default is first's else.
    return `otherwise isn't written: ${call === "value at" ? `a key the map hasn't got gives no answer, and first(value at(m, k), else ${v}) gives ${v} then` : `the value given when there's none goes alone, as in item at(xs, i, ${v})`}`;
  }
  // I1142: set(out, b, true), out a field of the program's Book, said
  // "nothing is named out here; did you mean put?": a field is named by a
  // path, set((b) => b.out, b, true), or read off a value, b.out.
  const bareField = /^nothing is named ([\p{L}_][\p{L}\p{N}_' ]*?) here\b/u.exec(error);
  const owner = bareField && code.defs.find((d) => { const td = code.nodes[(code.nodes[d] as NodeOf<"def">)?.body ?? ""] as Node | undefined; return td?.kind === "typedef" && !td.interface && !fromLibrary(d) && td.variants.some((v) => (code.nodes[v] as NodeOf<"variant">).fields.some((f) => names[f] === bareField[1])); });
  if (bareField && owner) {
    const f = bareField[1], args = topLevel(inside(text, "set") ?? "") ?? [];
    const set = args.length === 3 && args[0].trim() === f;
    const v = set ? args[1].trim() : "x", x = /^[\p{L}_][\p{L}\p{N}_']*$/u.test(v) ? v : "x";
    return set ? `${f} is a field of ${names[owner]}: set takes it as a path, set((${x}) => ${x}.${f}, ${v}, …)` : `${f} is a field of ${names[owner]}: it is read off a value, as in ${x}.${f}`;
  }
  // I700: an f-string read as a case f given a text.
  if (/(?<![\p{L}\p{N}_'])[fF]"/u.test(text)) return `f"…" isn't Ters: a text with a value in it is "n = " ++ show(n)`;
  // I729: () said "expected a value", or in an if "a choice of two is if c
  // then a else b".
  if ([...bare.matchAll(/([\p{L}\p{N}_')\]]*)\s*\(\s*\)(?!\s*(?:=>|->|↦))/gu)].some((m) => /^(|then|else|and|or|not|return)$/.test(m[1]))) return "() isn't Ters's unit: write unit, as in if x = 0 then unit else print(\"a\")";
  // I735: show("a) said "no case named show", show(, 1) "expected a value
  // at 1", show(1 2) "unexpected text: “2” isn't read".
  if (bare.includes('"')) return `a " isn't closed: a text ends with ", as in "a"`;
  if (/[(\[,]\s*,/.test(text.replace(/"(?:[^"\\]|\\.)*"/g, '""'))) return "a comma with nothing before it: inputs and items are written a, b";
  const sideways = /(?<![\p{L}\p{N}_'.])(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?![\p{L}\p{N}_'.])/u.exec(bare);
  if (sideways) return `${sideways[1]} ${sideways[2]} is two values side by side: inputs and items are written with commas, as in [${sideways[1]}, ${sideways[2]}]`;
  // I730: 1 to 5 was told range from(1, 4) whatever its numbers, and
  // 1 until 5 "“until” isn't read".
  const ranged = /(?<![\p{L}\p{N}_'.])(\d+)\s*(\bto\b|\buntil\b|\.\.<|\.\.=?)\s*(\d+)(?![\d.])/u.exec(text.replace(/"(?:[^"\\]|\\.)*"/g, '""'));
  if (ranged && !/^\s*\[/.test(text.slice(Math.max(0, ranged.index - 1), ranged.index))) {
    const end = /until|<$/.test(ranged[2]) ? Number(ranged[3]) : Number(ranged[3]) + 1;
    return `${ranged[0]} isn't Ters: the Ints from ${ranged[1]} ${/until|<$/.test(ranged[2]) ? "up to" : "to"} ${ranged[3]} are range from(${ranged[1]}, ${end}), the end left out`;
  }
  // I732: Ruby's xs.empty? and x.even? were told "a choice of two is if x
  // < 1 then a else b".
  const asked = /([\p{L}_][\p{L}\p{N}_']*)\.([\p{L}_][\p{L}\p{N}_']*)\?(?![.?\p{L}])/u.exec(text.replace(/"(?:[^"\\]|\\.)*"/g, '""'));
  if (asked) {
    const v = asked[1], test = ({ empty: `${v} = []`, blank: `${v} = ""`, zero: `${v} = 0`, nil: `${v} = none`, none: `${v} = none`, even: `remainder(${v}, 2) = 0`, odd: `remainder(${v}, 2) = 1`, positive: `${v} > 0`, negative: `${v} < 0` } as Record<string, string>)[asked[2]];
    return `${asked[0]} isn't Ters: a question about a value is a comparison or a function's answer${test ? `, as in ${test}` : ""}`;
  }
  // I727: """a""" said "unexpected text", r"a" "no case named r".
  if (/"""/.test(text)) return `"""…""" isn't Ters: a text is in one pair of double quotes, and a line break in it is \\n, as in "a\\nb"`;
  if (/(?<![\p{L}\p{N}_'])[rR]"/u.test(text)) return `r"…" isn't Ters: a text is in double quotes, and a \\ in it is written \\\\`;
  // I712: a hex number was said as "“x1F” isn't read".
  const hex = /(?<![\p{L}\p{N}_'])0[xX]([0-9a-fA-F]+)\b/u.exec(text);
  // A slice with the numbers it has (I717: xs[2:] was told take(drop(xs,
  // 1), 2) whatever its numbers).
  const plain = text.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  const sliced = /([\p{L}_][\p{L}\p{N}_']*)?\s*\[\s*([^\[\]:,".]*?)\s*(?::|\.\.(?!\.))\s*([^\[\]:,"]*?)\s*\]/u.exec(plain);
  const before = sliced ? plain.slice(0, sliced.index + sliced[0].indexOf("[")).trimEnd() : "";
  if (sliced && (sliced[1] || /[)\]]$/.test(before))) {
    const [xs, a, b] = [sliced[1] ?? grouped(before), sliced[2], sliced[3]];
    const count = /^\d+$/.test(a) && /^\d+$/.test(b) ? `${Number(b) - Number(a)}` : `${b} − ${a}`;
    const part = !a && !b ? xs : !a ? `take(${xs}, ${b})` : !b ? `drop(${xs}, ${a})` : `take(drop(${xs}, ${a}), ${count})`;
    return `${sliced[0].slice(sliced[0].indexOf("["))} isn't Ters: a part of a list is ${part}`;
  }
  // A pipe told as the call it stands for (I724: xs |> map(f) was told
  // sum(map(xs, f)) whatever was piped).
  const piped = /\|>\s*([\p{L}_][\p{L}\p{N}_' ]*?)\s*(?:\(((?:[^()]|\([^()]*\))*)\))?\s*(?=$|\)|,|\|>)/u.exec(plain);
  if (piped) {
    const before = plain.slice(0, piped.index).trimEnd();
    const lhs = /[)\]]$/.test(before) ? grouped(before) : /[\p{L}\p{N}_'.]+$/u.exec(before)?.[0];
    if (lhs) return `|> isn't Ters: call the function on it, as in ${piped[1]}(${[lhs, piped[2]?.trim()].filter(Boolean).join(", ")})`;
  }
  // A map's value by its key (I717: m["a"] was told “[   ]” isn't Ters).
  const keyed = /([\p{L}_][\p{L}\p{N}_']*)\s*\[\s*("(?:[^"\\]|\\.)*")\s*\]/u.exec(text);
  if (keyed) return `[${keyed[2]}] isn't Ters: a map's value for a key is value at(${keyed[1]}, ${keyed[2]})`;
  // An infix function in backquotes (I717: 1 `div` 2 was told a text is
  // in double quotes).
  const quoted = /(?<=[\p{L}\p{N}_')\]]\s*)`([\p{L}_][\p{L}\p{N}_']*)`(?=\s*[\p{L}\p{N}_(\[])/u.exec(text);
  if (quoted) return /^(mod|rem)$/.test(quoted[1]) ? `\`${quoted[1]}\` isn't Ters: the remainder is remainder(a, b)` : /^(div|quot)$/.test(quoted[1]) ? `\`${quoted[1]}\` isn't Ters: whole division is quotient(a, b)` : `\`${quoted[1]}\` isn't Ters: a function goes in front of its inputs, as in ${quoted[1]}(a, b)`;
  // A function defined as a step (I721: f(x) = x + 1 said "there's no
  // function named f; did you mean curry?").
  const defined = /^\s*([\p{L}_][\p{L}\p{N}_']*)\s*\(([^()]*)\)\s*=(?![=>])\s*([^;\n]+)/u.exec(text);
  if (defined) return `${defined[1]}(${defined[2]}) = … isn't read in a body: a step names a function, as in ${defined[1]} = (${defined[2]}) => ${defined[3].trim()}; ${defined[1]}(1), or Make a definition makes one beside this`;
  // I718: a tuple's part by number, t.0 or Scala's t._1, and Haskell's
  // fst(t) said "isn't read as a whole" and "no function named fst".
  const ORDINAL = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth"];
  const parted = /([\p{L}_][\p{L}\p{N}_']*|\))\.(_?)(\d)(?![\d.])/u.exec(text.replace(/"(?:[^"\\]|\\.)*"/g, '""'));
  const nth = parted && ORDINAL[Number(parted[3]) - (parted[2] ? 1 : 0)];
  if (nth) return `.${parted![2]}${parted![3]} isn't Ters: a tuple's parts are named, as in ${parted![1] === ")" ? grouped(text.replace(/"(?:[^"\\]|\\.)*"/g, '""').slice(0, parted!.index + 1)) : parted![1]}.${nth}`;
  // I736: fst (1, 2) was told "1, 2.first".
  const paired = /(?<![\p{L}\p{N}_'])(fst|snd)\s*\(((?:[^()]|\([^()]*\))*)\)/u.exec(text);
  const paired2 = paired?.[2].trim() || "t";
  if (paired) return `there's no function named ${paired[1]}: a pair's parts are named, as in ${/[,\s]/.test(paired2) && !/^\(.*\)$/.test(paired2) ? `(${paired2})` : paired2}.${paired[1] === "fst" ? "first" : "second"}`;
  // I736: (+) said "+ needs a value after it", [x | x <- xs] "| isn't
  // Ters: texts join with ++", sqrt 2.0 "no case named sqrt 2".
  if (/\(\s*(?:\+|-|−|\*|·|\/|\^|<|>|<=|>=|=)\s*\)/.test(bare)) return "an operator alone isn't a function: write one, as in (a, b) => a + b";
  if (/\[[^\[\]|]*\|[^\[\]]*<-/.test(bare)) return "a list made from another is map(xs, (x) => …), and keep(xs, (x) => …) keeps some of it";
  const spaced = /(?<![\p{L}\p{N}_'.])([\p{L}_][\p{L}\p{N}_']*)\s+(-?\d+\.\d+)(?![\d.])/u.exec(bare);
  if (spaced && !/^(if|then|else|and|or|not|in|is|as|of|with|mod|div|rem|to|until|return)$/.test(spaced[1]) && Object.values(names).includes(spaced[1]) && !scope?.has(spaced[1])) return `${spaced[1]} ${spaced[2]} isn't read: a function's inputs go in parentheses, as in ${spaced[1]}(${spaced[2]})`;
  // I718: 0b101 and 0o17 were said as "“b101” isn't read".
  const based = /(?<![\p{L}\p{N}_'])0([bBoO])([0-7]+)\b/u.exec(text);
  if (based && (/[oO]/.test(based[1]) || /^[01]+$/.test(based[2]))) return `0${based[1]}${based[2]} isn't Ters: a number is written in decimal, as in ${parseInt(based[2], /[bB]/.test(based[1]) ? 2 : 8)}`;
  if (hex) return `0x${hex[1]} isn't Ters: a number is written in decimal, as in ${parseInt(hex[1], 16)}`;
  // I708: a text's character by position was said as "“[0]” isn't read".
  const indexed = /"(?:[^"\\]|\\.)*"\s*(\[[^\[\]]*\])/.exec(text);
  if (indexed) return `${indexed[1]} isn't Ters: a text's characters are characters(t), as in item at(characters(t), 0, stand-in)`;
  // I711: a text and a value side by side was said as "“"b”" isn't read".
  // A text from its own opening quote, not from one's closing quote to the
  // next's opening (I713: "a b".split(" ") read `".split("` as a text).
  if (/^(?:[^"]*"(?:[^"\\]|\\.)*")*?[^"]*"(?:[^"\\]|\\.)*"[ \t]+(?!(?:and|or|then|else|as|with|in)\b)["\p{L}\p{N}(]/u.test(text)) return `a text and a value side by side: ++ joins texts, as in "n = " ++ show(n)`;
  // A comma after the last item, a text written in its place still a value
  // (I715: join(xs, ",") was told it had one, its text blanked).
  if (/,\s*[\])]/.test(text.replace(/"(?:[^"\\]|\\.)*"/g, '""'))) return "a comma after the last item isn't read: a list ends at its last item, as in [1, 2]";
  for (const [re, say, whole] of FOREIGN) { const m = re.exec(bare); if (m) return whole ? say : `${m[0]} isn't Ters: ${say}`; }
  // x in xs, read where texts are kept as "" (I720: "a" in "abc" was
  // said as "“in” isn't read", the text blanked before it).
  // I730: let y = 1 in y was told "x in xs isn't read".
  if (/(?<![\p{L}\p{N}_'])let\s+[\p{L}_][\p{L}\p{N}_' ]*=/u.test(bare) && ![...(scope?.keys() ?? []), ...Object.values(names)].some((n) => n.startsWith("let "))) return "let isn't Ters: a step is written y = 1; y + 1";
  if (/(?<=[\p{L}\p{N}_')\]"]\s+)in\s+(?=[\p{L}_\[("])/u.test(text.replace(/"(?:[^"\\]|\\.)*"/g, '""'))) return "x in xs isn't read: whether a list holds an item is contains(xs, 1), a text a part contains text(t, \"a\"), and a map a key has key(m, \"a\")";
  // I709: a function written as its body alone, keep(xs, x > 1), said only
  // that nothing is named x.
  const unnamed = /^nothing is named ([\p{L}_][\p{L}\p{N}_']*) here/u.exec(error);
  if (unnamed) {
    const body = new RegExp(`\\b(map|keep|drop where|any pass|all pass|sort by|position where|first where|for each|count where)\\(\\s*([^,()]+),\\s*([^()]*(?<![\\p{L}\\p{N}_'])${unnamed[1]}(?![\\p{L}\\p{N}_'])[^()]*)\\)`, "u").exec(text);
    if (body) return `nothing is named ${unnamed[1]} here: a function of ${unnamed[1]} is written (${unnamed[1]}) => ${body[3].trim()}, as in ${body[1]}(${body[2].trim()}, (${unnamed[1]}) => ${body[3].trim()})`;
  }
  // An if with no else, return (I560) and def or var (I561), unless a name of the program's
  // starts so.
  const own = (w: string) => [...(scope?.keys() ?? []), ...Object.values(names)].some((n) => n.startsWith(w));
  if (/(?:^|[(,=])\s*if\s/.test(bare) && /\sthen\s/.test(bare) && !/\belse\b/.test(bare)) return "an if needs an else, as in if x > 1 then a else b (an action's else can be unit)";
  const word = /^\s*(def|fun|func|function|fn|var|val|const)\s+[\p{L}_]/u.exec(bare);
  if (word && !own(`${word[1]} `)) return "a definition is named f(x) = x + 1, and a step y = 1; y + 1, with no word before it";
  // Or in a function's braces (I724: (x) => { return x + 1 } said
  // "nothing is named return x").
  if (/(?:^|[{;(,>])\s*return\s+\S/.test(bare) && !own("return ")) return "Ters has no return: a definition's body is its value, as in f(x) = x + 1";
  const open: string[] = [], pair: Record<string, string> = { ")": "(", "]": "[", "}": "{", "›": "‹" };
  for (const c of bare) {
    if ("([{‹".includes(c)) open.push(c);
    // I735: [1, 2) said "a ) with no ( before it".
    else if (c in pair) { const top = open.pop(); if (top !== pair[c]) return top ? `a ${top} is closed by ${({ "(": ")", "[": "]", "{": "}", "‹": "›" } as Record<string, string>)[top]}, not ${c}` : `a ${c} with no ${pair[c]} before it`; }
  }
  if (open.length) return `a ${open.at(-1)} isn't closed`;
  // Two calls side by side (I543: show(1) show(2) said "no case named
  // show: “(1)” isn't read").
  const sideBySide = /\)\s*(?!(?:then|else|and|or|with|as|in|for)\b)[\p{L}_][\p{L}\p{N}_' ]*\(/u.exec(bare);
  if (sideBySide) return "two values side by side: steps are joined with ;, as in show(1); show(2)";
  // An operator with nothing after it (I540: show(1 +) said "“+” isn't
  // read").
  // A name stepped by one (I714: x++ said "++ needs a value after it").
  // I1102: x.upper() ++ "a" said "++ needs a value after it": a text is
  // a value, so these two read the text with each string as "".
  const valued = text.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  // xs ++, with a space, is a join not finished yet (I9084).
  const stepped = /([\p{L}_][\p{L}\p{N}_']*)(\+\+|\s*--)\s*(?=[),\];]|$)/u.exec(valued);
  if (stepped) return `${stepped[1]}${stepped[2].trim()} isn't Ters: a name is given once: the next value is a new step, as in y = ${stepped[1]} ${stepped[2].trim()[0]} 1`;
  const dangling = /(\+\+|=>|->|↦|>=|<=|!=|[+\-*/^<>=≤≥≠·−]|\band|\bor)\s*(?=[),\]]|$)/.exec(valued);
  if (dangling) return `${dangling[1]} needs a value after it`;
  // The reader's position is in the whole text only when the whole text
  // gave that error.
  const at = / at (\d+)$/.exec(error);
  if (at) {
    // Else in the input of a call that gave it, nearest first (I530:
    // show(0x10) said "unexpected text at 2").
    const parts = [text];
    for (let i = 0; i < text.length; i++) if (text[i] === "(") {
      let depth = 0, from = i + 1;
      for (let j = i; j < text.length; j++) {
        const c = text[j];
        if ("([{".includes(c)) depth++;
        else if (")]}".includes(c)) { depth--; if (depth === 0) { parts.push(text.slice(from, j)); break; } }
        else if (c === "," && depth === 1) { parts.push(text.slice(from, j)); from = j + 1; }
      }
    }
    const from = parts.find((p) => { const r = parseValue(p, code, names, false); return "error" in r && r.error === error; });
    const tok = from !== undefined ? /^\s*(\S+)/.exec(from.slice(Number(at[1]) - 1))?.[1] : undefined;
    if (tok) return `${error.replace(/ at \d+$/, "")}: “${tok}” isn't read`;
  }
  // A number's unit word that names something in scope is that name (L252b),
  // so `0.0 m` with a parameter m is m after a number (I260).
  for (const m of bare.matchAll(/(?<![\p{L}\p{N}_'])(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?\s+([^\s()[\],"+\-−·×÷=<>]+)/giu)) {
    const u = parseUnit(m[1]);
    if (u && Object.keys(u).length && scope?.has(m[1])) return `in “${m[0].trim()}”, ${m[1]} is the name ${m[1]} here, not a unit: a unit word that names something in scope is that name. Rename that ${m[1]} to write the unit`;
  }
  if (error === "a binder") return `“${text.trim()}” isn't read as a whole: an operator or a word in it isn't Ters's (equality is =; and, or, not; the Guide's “Text you can type” lists what reads)`;
  return error;
}

// Fill a hole with a value written out, the way values print: 3, "text",
// [3, 1, 2], circle(2). It becomes the code that builds it (literals and
// constructor calls), type-checked like any other filling. Arithmetic on
// values reads too: 1 + 2 is add(1, 2), and so do the names in scope
// there, the hole's inputs and lets first: x * 2 in double(x). A call
// reads as it prints, sqrt(x + 1), so it takes one fill, not two.
export function fillValue(code: Code, names: Names, info: Info, hole: Id, text: string, defId?: Id, swapped = false): TEdit {
  text = tablesIn(text);
  const all = { ...display, ...names };
  const scope = new Map<string, Id>();
  for (const d of code.defs) if (all[d]) scope.set(all[d], d);
  for (const b of defId ? scopeAt(code, defId, hole) : []) if (all[b]) scope.set(all[b], b);
  text = primed(text, scope);
  const r0 = typedOut(text, code, all, scope);
  if ("error" in r0) return { ok: false, reason: readError(text, fieldsTold(code, all, info, scope, text, r0.error), code, all, scope) };
  const r = unlisted(info, r0);
  // A name alone is already in the palette's list, where it fits; where it
  // doesn't, it says why (I4046: area where a Bool goes was told it was listed).
  if ("ref" in r) {
    const alone = fill(code, names, info, hole, { kind: "ref", target: r.ref, type: { t: "var", v: -1 } }, text.trim(), defId);
    return { ok: false, reason: alone.ok ? "a name alone is listed already" : alone.reason };
  }
  // A whole number where an Int goes is an Int: 0 in slice's position. And
  // where a Rational goes, a whole number or one over another is a
  // fraction: 1/2 is one half, not 0.5.
  const whole = (v: Value): boolean => typeof v === "number" ? Number.isInteger(v) : typeof v === "object" && v !== null && "tag" in v && v.fields.some(whole);
  const wholes = (t: Typed): boolean => "value" in t ? !t.float && whole(t.value) : "apply" in t ? [t.apply, ...t.args].some(wholes) : "args" in t ? t.args.some(wholes) : "cond" in t ? [t.cond, t.then, t.else].some(wholes) : "let" in t ? wholes(t.be) || wholes(t.rest) : "body" in t && wholes(t.body);
  // A name several things share (show, length) is each of them in turn,
  // and the first that type-checks there is the one meant. A meaning that
  // would settle the type of a value nothing has settled yet comes after
  // those that leave it open (E175): show(n) of an n not known yet is show
  // for any value, not Float64's, so n can still be an Int later.
  let first: TEdit | undefined;
  const meant = leaveOpen(info, narrow(code, info, fieldsByProbe(code, names, info, hole, r, defId)));
  const all_ = readings(meant);
  // A field several types have (title on a Card and on a Quick), read on a
  // value nothing has settled, is each type's in turn: when more than one
  // fits, each is offered, and nothing is chosen silently (E186).
  const owners = fieldOwners(code, info, all);
  const asked = all_.length > 1 && all_.some((t) => owners(t).length) ? all_ : null;
  if (asked) {
    const ok = new Map<string, TEdit>();
    for (const t of asked) {
      const key = owners(t).join(", ");
      if (!key || ok.has(key)) continue;
      const e = written(code, names, info, hole, text, t, wholes(t), defId);
      const fit = e.ok ? e : wholes(t) ? written(code, names, info, hole, text, t, false, defId) : e;
      if (fit.ok) ok.set(key, fit);
    }
    // Of a field the program's own type has and std's or a module's types
    // have too (std's Placed has a position, as a program's Body does),
    // the reading whose types are all the program's own is taken: a
    // library type's value is settled where the library hands it over (a
    // vertex function's Placed by draw). Two of the program's own still ask.
    if (ok.size > 1) {
      const library = new Set([...std.defs, ...LIBRARY.code.defs]);
      const own = asked.filter((t) => ok.has(owners(t).join(", ")) && owners.types(t).every((ty) => !library.has(ty)));
      const keys = new Set(own.map((t) => owners(t).join(", ")));
      if (keys.size === 1) return ok.get([...keys][0])!;
    }
    if (ok.size > 1) {
      const choices = [...ok].map(([key, edit]) => ({ label: `as ${key}`, edit }));
      const one = choices[0].edit as TEdit & { ok: true };
      return { ...one, choices };
    }
  }
  // Why each reading didn't fit, in the order tried.
  const why: string[] = [];
  const fitOf = (t: Typed): TEdit => {
    // Whole numbers first at what their places take: a plain literal would
    // fit an Int's place too (it's some Number), but read as a Float64 it
    // couldn't hold 12345678901234567890 exactly.
    if (wholes(t)) {
      const fit = written(code, names, info, hole, text, t, true, defId);
      if (fit.ok) return fit;
      first ??= fit;
    }
    return written(code, names, info, hole, text, t, false, defId);
  };
  for (const t of all_) {
    const plain = fitOf(t);
    if (plain.ok) {
      // A meaning guessed at a type nothing settled (I218 M10): each
      // other type's reading that fits too is offered beside it.
      const at = guessedAt(t);
      if (!at) return plain;
      const ok = new Map<string, TEdit>([[at, plain]]);
      for (const u of all_) {
        const k = guessedAt(u);
        if (!k || ok.has(k)) continue;
        const e = fitOf(u);
        if (e.ok) ok.set(k, e);
      }
      if (ok.size < 2) return plain;
      const choices = [...ok].map(([k, edit]) => ({ label: `as ${k}`, edit }));
      return { ...(plain as TEdit & { ok: true }), choices };
    }
    first ??= plain;
    why.push(plain.reason);
  }
  // More ways to read it than were tried one by one (I248: three shows
  // joined by ++, each show of every type): the first that fits, in the
  // same order, found a name at a time, each choice checked with the
  // names not chosen yet left as holes, so a choice that can't fit is
  // dropped with everything after it.
  if (readingCount(meant) > all_.length) {
    // A choice checked with names still holes may be told its effects
    // clash only for the holes, whose types aren't known yet (I1127:
    // print(show(power(first(7 / 8, else 0), 1)) ++ show(whole part(floor(0.1)
    // · power(0, 3)))) said a Choice is open around the print, the right
    // meaning was dropped, and "Int has no divide" told): such a clash
    // drops nothing until every name is chosen.
    const clash = (e: TEdit) => !e.ok && / while a Choice is open\b/.test(e.reason);
    const found = firstFitting(meant, (t, whole) => {
      const w = written(code, names, info, hole, text, t, wholes(t), defId);
      if (w.ok || (!whole && clash(w))) return true;
      if (!wholes(t)) return false;
      const v = written(code, names, info, hole, text, t, false, defId);
      return v.ok || (!whole && clash(v));
    });
    if (found) return fitOf(found);
  }
  // Its inputs read as one list and that list refused (sort([1], 2)): the
  // count is what's wrong (I452).
  if ("listed" in r && r.listed) return { ok: false, reason: `${all[r.op] ?? "it"} takes 1 input, given ${(r.args[0] as { args: Typed[] }).args.length}` };
  // I1134: scale(v(1.0, 2.0)).x, scale taking 2, led with "nothing fits
  // whichever show, x or scale is meant" and a Mark reading of x: a call
  // whose every meaning takes another count than given fails whatever
  // else is meant, and is said alone.
  const short = miscounted(code, r, all);
  // I1138: v(1.0, "a").x, with the program's own V having an x, also said
  // "x belongs to one case of Mark", the library's: a library type's field
  // the program has one of its own by that name isn't said beside others.
  const ownFields = new Set(Object.keys(all).filter((id) => code.nodes[id]?.kind === "field" && !fromLibrary(id)).map((id) => all[id]));
  // And "x needs G or Event here, got V" where V has an x too is only the
  // readings that took another type's x: V's own reading says what's wrong.
  const hasField = (f: string, ty: string) => Object.keys(all).some((id) => all[id] === f && code.nodes[id]?.kind === "field" && all[info.owner.get(id) ?? ""] === ty);
  const kept = why.filter((w) => {
    const m = /^(.+?) belongs to one case of (.+?); use a match/.exec(w);
    if (m && ownFields.has(m[1]) && Object.keys(all).some((id) => all[id] === m[2] && fromLibrary(id))) return false;
    const at = /^(.+?) needs (.+?) here, got ([\p{L}][\p{L}\p{N} ]*)$/u.exec(w);
    return !(at && ownFields.has(at[1]) && hasField(at[1], at[3]));
  });
  const whys = kept.length ? kept : why;
  const firstKept = (whys === why ? first! : { ...first!, reason: whys[0] }) as TEdit & { ok: false };
  const plainly0 = short && (short.sure || whys.some((w) => w.startsWith(`${short.name} takes ${short.k} input`))) ? { ...firstKept, reason: `${short.name} takes ${short.k} input${short.k === 1 ? "" : "s"}, given ${short.given}${short.name === "sort" && short.given === 2 ? ": sort with(list, order) takes an order of two items, sort by(list, key) a key" : short.name === "value at" && short.given === 3 ? ": a key the map hasn't got gives no answer, and first(value at(m, k), else d) gives d then" : ""}` } : refusal(firstKept, whys, overloaded(r, all));
  const plainly = { ...plainly0, reason: bareCase(code, all, text, firstElse(ownLacks(code, all, info, scope, text, caseLacks(code, all, text, (plainly0 as { reason: string }).reason)))) }, refused = listsJoined(plainly, text);
  // A call of two inputs given them the other way round (I707: drop(2, xs)
  // said only that drop needs List a here): told alone when swapping them
  // fits.
  // I712: 1 < 2 < 3 said less than needs Bool, or comes before needs Text.
  if (!refused.ok && /\b(less than|more than|at most|at least) needs Bool here, and a number isn't one/.test(refused.reason) && (text.replace(/=>|->|<-/g, "").match(/[<>≤≥]/g) ?? []).length >= 2) {
    // I742: 1 < x < 2 was told with other numbers, "1 < x and x < 3".
    const chain = /([^\s()<>≤≥,=]+)\s*([<>]=?|[≤≥])\s*([^\s()<>≤≥,=]+)\s*([<>]=?|[≤≥])\s*([^\s()<>≤≥,=]+)/u.exec(text);
    const [a, op1, b, op2, c] = chain ? chain.slice(1) : ["1", "<", "x", "<", "3"];
    return { ...refused, reason: `a comparison has two sides: ${a} ${op1} ${b} and ${b} ${op2} ${c}, not ${a} ${op1} ${b} ${op2} ${c}` };
  }
  // A hint of its own already said (at on a List is item at) stands, and
  // only a type that doesn't fit is told so (remainder(3, n) refused for
  // its Choice isn't swapped to one that has none).
  if (!swapped && !refused.ok && !plainly.ok && (refused.reason === plainly.reason || refused.reason.startsWith(`${plainly.reason}; show gives`)) && !/ takes \d+ inputs?, given /.test(refused.reason) && /\bneeds\b[^;]*\bhere\b/.test(plainly.reason)) {
    for (const [at, name, a, b, end] of pairCalls(text)) {
      const other = `${text.slice(0, at)}${name}(${b.trim()}, ${a.trim()})${text.slice(end)}`;
      // Only where an input alone doesn't fit its place (with state(0, f)
      // refused for what f does with the state isn't swapped: each fits).
      const alone = (x: string, y: string) => fillValue(code, names, info, hole, `${text.slice(0, at)}${name}(${x}, ${y})${text.slice(end)}`, defId, true).ok;
      // I1110: d(1.5, 2.0) was told d(2.0, 1.5), which fits only as 2.0
      // is read as a whole number: a number written with a point or an
      // exponent isn't moved where an Int goes.
      const pointed = (x: string) => /^[-−]?\d+(?:\.\d*)?(?:[eE][-+]?\d+)?$/.test(x.trim()) && /[.eE]/.test(x) && Number.isInteger(Number(x.trim().replace("−", "-")));
      if (pointed(a) || pointed(b)) continue;
      if ((!alone(a.trim(), "□") || !alone("□", b.trim())) && fillValue(code, names, info, hole, other, defId, true).ok) return { ...refused, reason: `${name.trim()}'s inputs go the other way round: ${name.trim()}(${b.trim()}, ${a.trim()})` };
    }
  }
  return refused;
}
// Each call of two inputs in the text: where its name starts, the name, the
// two inputs and where the call ends.
function pairCalls(text: string): [number, string, string, string, number][] {
  const out: [number, string, string, string, number][] = [];
  for (const m of text.matchAll(/[\p{L}_][\p{L}\p{N}_' ]*\(/gu)) {
    const open = m.index! + m[0].length - 1;
    let depth = 0, inText = false;
    const commas: number[] = [];
    let close = -1;
    for (let i = open; i < text.length && close < 0; i++) {
      const c = text[i];
      if (c === '"' && !escapedAt(text, i)) inText = !inText;
      if (inText) continue;
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) { depth--; if (depth === 0) close = i; }
      else if (c === "," && depth === 1) commas.push(i);
    }
    if (close < 0 || commas.length !== 1) continue;
    out.push([m.index!, m[0].slice(0, -1), text.slice(open + 1, commas[0]), text.slice(commas[0] + 1, close), close + 1]);
    if (out.length >= 4) break;
  }
  return out;
}
// sum(1, 2, 3) is sum([1, 2, 3]) only where the one input is a List
// (I452): round(0.125, 2) was round of a list, refused as "round works
// only on a Number with <" where it takes 1 input and was given 2.
function unlisted(info: Info, t: Typed): Typed {
  if (!("op" in t)) return t;
  const args = t.args.map((a) => unlisted(info, a));
  if (t.listed) {
    const input = (id: Id) => { const ty = info.schemes.get(id)?.type; return ty?.t === "fn" ? info.subst.resolve(ty.params[0]) : undefined; };
    if (!(t.alts ?? [t.op]).some((id) => { const i = input(id); return !i || (i.t === "con" && i.id === LIST); })) return { op: t.op, args: (args[0] as { args: Typed[] }).args, ...(t.alts ? { alts: t.alts } : {}) };
  }
  return { ...t, args };
}
// ++ joins texts; lists are joined by append (I377: `++` between lists was
// "join text needs Text here, got List (Item, Int)", append being meant).
function listsJoined(e: TEdit, text = ""): TEdit {
  // Among other readings' reasons it leads, alone (I556: `log ++ [x]` in
  // a step led with "nothing fits whichever name, less than, event, … is
  // meant", the cause last as "or 1 more").
  const joined = !e.ok && /\bjoin text needs Text here, got (List[^;]*?)(?=;|$| \(|, )/.exec(e.reason);
  if (joined) return { ...e, reason: `++ joins texts, and this is a ${joined[1]}: two lists join with append(a, b)` };
  // I705: xs + [1] led with "nothing fits whichever show or add is meant",
  // and append(xs, 1) said only that append needs a List.
  const added = !e.ok && /\badd needs [^;]*? here, got (List\b[^;]*?)(?=;|$| \(|, )/.exec(e.reason);
  if (added) return { ...e, reason: `+ adds numbers, and this is a ${added[1]}: two lists join with append(a, b)` };
  // I734: add(seen, x) with seen a Set said only "add works only on a
  // Number … or add needs Set Text here, got Text"; a set's is add item.
  const putIn = !e.ok && /\badd needs (Set|List|Map)\b[^;]*? here, (?:got|and)/.exec(e.reason);
  if (putIn) return { ...e, reason: `add adds numbers: ${putIn[1] === "Set" ? "an item goes into a set with add item(s, x)" : putIn[1] === "List" ? "an item goes on a list with append(xs, [x])" : "a key's value goes into a map with put(m, k, v)"}` };
  if (!e.ok && /^append needs List a here, (and a number isn't one|got (?!List)\S+)/.test(e.reason)) return { ...e, reason: `${e.reason}; append joins two lists, as in append(xs, [1])` };
  // The library's function of that name for the type given (I534:
  // contains("abc", "b") said only "contains needs List a here, got Text";
  // contains text is a Text's).
  if (e.ok) return e;
  // I744: set(xs), Python's set of a list, was told what set's field
  // path is; a list's items as a set are as set(xs).
  const setOf = inside(text, "set");
  if (setOf !== undefined && topLevel(setOf)!.length <= 1 && /(?:^|: |; or )set (?:needs a field here|takes 3 inputs)\b/.test(e.reason)) return { ...e, reason: `set changes a field of a record: ${setOf.trim() ? `a list's items as a set are as set(${setOf.trim()}), and ` : ""}an empty set is empty set` };
  // I737: k > 1 and all(map(…)) said only "and needs Bool here, got List
  // (List Bool)"; whether every item passes is all pass.
  const every = /(?<![\p{L}\p{N}_'.])(all|every)\s*\(/u.exec(text);
  if (every && /\b(?:and|or|not|if|choice of two) needs Bool here, got List\b/.test(e.reason)) return { ...e, reason: `${every[1]}(…) isn't a question: whether every item passes is all pass(xs, (x) => …), any pass for some` };
  // I724: map(xs, show(x)) said only "map needs (a) -> b here, got Text",
  // map(xs, () => 1) "got () -> a".
  // I735: or with an effect, keep(xs, x > 1) "needs (a) -[Choice]-> Bool".
  // I741: map(xs, x * 2) led with "nothing fits whichever show or
  // multiply is meant: map needs a function (a) -> b here, and a number
  // isn't one; or …", and map(xs, show(x)) ended "as in (x) => …": the
  // value given is written as the function, (x) => x * 2.
  const given = /(?:^|: |; or )(\p{L}[\p{L} ]*?) needs (?:a function )?\(\w+\) -(?:\[[^\]]*\]-)?> \w+ here, (?:and a number isn't one|got (?!\()[^;]+)/u.exec(e.reason);
  const call = given ? inside(text, given[1]) : undefined;
  const valueArg = call !== undefined ? topLevel(call)?.[1]?.trim() : undefined;
  const named = valueArg && !/=>|↦|->/.test(valueArg) ? /(?<![\p{L}\p{N}_'])([\p{L}_][\p{L}\p{N}_']*)(?!\s*[(\p{L}])/u.exec(valueArg)?.[1] : undefined;
  if (given && valueArg && named) return { ...e, reason: `${given[1]} takes a function here, and ${valueArg} is a value: write it as one, as in (${named}) => ${valueArg}` };
  const wanting = /^(\p{L}[\p{L} ]*?) needs \((\w+)\) -(?:\[[^\]]*\]-)?> \w+ here, got (.+)$/u.exec(e.reason);
  if (wanting && /^\(\) ->/.test(wanting[3])) return { ...e, reason: `${e.reason}; the function ${wanting[1]} is given takes one input, as in (x) => …` };
  if (wanting && !/^\(/.test(wanting[3])) return { ...e, reason: `${e.reason}; a function goes here, as in (x) => …` };
  // I726: abs -1 is abs minus 1, and said only "nothing fits whichever
  // show, subtract or abs is meant".
  const minus = /(?:^|[(,=\s])([\p{L}_][\p{L}\p{N}_']*)\s+[-−]\s*(\d[\d.]*|[\p{L}_][\p{L}\p{N}_']*)/u.exec(text);
  if (minus && /\bsubtract needs [^;]* here, got \(/.test(e.reason)) return { ...e, reason: `${minus[1]} -${minus[2]} reads as ${minus[1]} minus ${minus[2]}: a function's inputs go in parentheses, as in ${minus[1]}(-${minus[2]})` };
  // I723: xs.head said only that head belongs to one case of List.
  if (/^(head|tail) belongs to one case of List;/.test(e.reason)) return { ...e, reason: `${e.reason}; the first item is item at(xs, 0, stand-in), the rest drop(xs, 1)` };
  // I722: not x > 1 is (not x) > 1, said only "more than needs Bool here".
  const negated = /(?<![\p{L}\p{N}_'])not\s+([\p{L}\p{N}_'.]+(?:\([^()]*\))?)\s*(>=|<=|!=|[<>=≤≥≠])\s*([^\s()]+)/u.exec(text);
  // I1123: and inside a call with several meanings, "nothing fits
  // whichever show, multiply or length is meant: more than needs Bool".
  // I1130: with a number written after not, `not 1 > 0`, the number is
  // what's refused first: "not needs Bool here, and a number isn't one".
  if (negated && /(?:^|is meant: )((less than|more than|at most|at least|equal|not equal) needs Bool here\b|not needs Bool here, and a number isn't one)/.test(e.reason)) return { ...e, reason: `not ${negated[1]} ${negated[2]} ${negated[3]} reads as (not ${negated[1]}) ${negated[2]} ${negated[3]}: write not (${negated[1]} ${negated[2]} ${negated[3]})` };
  // I566: words("a b c") is the html module's text for a page; a word
  // counter was told only "length needs List a or Text here, got Html".
  if (/(?:^|[^\p{L}\p{N}_ ])\s*words\s*\(/u.test(text) && /\bhere, got Html\b(?! \()/.test(e.reason)) return { ...e, reason: e.reason.replace(/\bhere, got Html\b/, "here, got Html (words is the html module's text for a page: a text's words are split(t, \" \"))") };
  // A List's item at takes what it gives past the end (I563: the Array's
  // two-input one was meant, the List's said only "takes 3 inputs").
  const past = "a List's item at takes what it gives past the end too, as in item at(xs, i, stand-in)";
  if (/^item at needs Array a here, got List\b/.test(e.reason)) return listsJoined({ ...e, reason: `item at with two inputs is an Array's: ${past}` });
  // I1153: a reason saying it twice (two inputs) looped here forever: the
  // replace changed the first again, the test still found the second. The
  // note is said once.
  if (/\bitem at takes 3 inputs, given 2(?! \()/.test(e.reason) && !e.reason.includes(past)) return listsJoined({ ...e, reason: e.reason.replace(/\bitem at takes 3 inputs, given 2\b/, `item at takes 3 inputs, given 2 (${past})`) });
  // I565: take(xs, length(xs) / 2) said "take needs Int here, got
  // Rational": a / b of Ints is an exact fraction.
  if (/\bneeds Int here, got Rational\b(?! \()/.test(e.reason) && !e.reason.includes("a / b of Ints is an exact fraction")) return listsJoined({ ...e, reason: e.reason.replace(/\bneeds Int here, got Rational\b/, "needs Int here, got Rational (a / b of Ints is an exact fraction: the whole one is quotient(a, b), and whole part(x) turns a fraction into an Int)") });
  // I569: int("3") said only "int is Representation Nat Int, not a function".
  if (/^(int|integer|float|float64|double|number)\b[^;]* is Representation\b[^;]*, not a function$/.test(e.reason)) return { ...e, reason: `${e.reason}: a text's number is read whole number("3") or read number("3.5"), and as float64(n) turns an Int into a Float64` };
  // I541: print(1) said only that print needs Text, and a number isn't one.
  // I702: arithmetic on a text was told it as well ("a" * 3 was told
  // multiply(show(x))), and a reason with several meanings named "nothing
  // fits whiche…" as the function.
  // I710: an if's branches or a list's items of two types were told
  // "this case(show(x))" and "list of(show(x))".
  const two = /^(this case|list of)(?: needs (\S+(?: \S+)?) here, (?:and (a number) isn't one|got (\S+(?: \S+)?))|: (\S+(?: a)?) isn't a Number\b)/u.exec(e.reason);
  if (two) {
    const [a, b] = two[5] ? ["a number", two[5]] : [two[2], two[3] ?? two[4]];
    return { ...e, reason: two[1] === "list of" ? `a list's items are of one type, and these are ${a} and ${b}` : `each branch gives the same type, and these give ${a} and ${b}` };
  }
  const texted = /(?:^|: |; or )(\p{L}[\p{L} ]*?) needs Text here, (and a number isn't one|got (Int|Float64|Float32|Bool|Rational|Fixed|Nat|Algebraic|Complex))\b/u.exec(e.reason);
  // I719: the other way round, a Text where a number goes (length(t) + "a"
  // said only that add needs Int here, got Text), and a Text where a List
  // goes (reverse("abc") said only that reverse needs List a; at the end).
  const numbered = /^(add|subtract|multiply|divide|power|remainder|negate) needs (?:Int|Float64|Float32|Rational|Fixed|Nat|Algebraic|Complex)(?: or \w+)* here, got Text$/.exec(e.reason);
  if (numbered) return { ...e, reason: `${numbered[1]} works only on a Number, and a Text isn't one${numbered[1] === "add" ? "; ++ joins texts, as in show(1) ++ \"a\"" : ""}` };
  // I1147: s.name + s.group, where name is also a library function, said
  // "nothing fits whichever add or name is meant: add needs Float64 or Int
  // here, got Text; or add works only on a Number (…)", with no ++.
  if (/^nothing fits whichever [^:]*?\badd\b[^:]* is meant: (?:[^;]*; or )?add needs [^;]* here, got Text\b/.test(e.reason)) return { ...e, reason: "add works only on a Number, and a Text isn't one; ++ joins texts, as in \"a\" ++ show(1)" };
  // I1148: text(n) said "text needs () -[View]-> Text here, got Int": text
  // is a page's text drawn from a view.
  const viewText = /^text needs \(\) -\[View\]-> Text here, got (\S+)/.exec(e.reason);
  if (viewText) return { ...e, reason: `${e.reason}: text draws a view's text on a page; ${viewText[1] === "Text" ? "a Text is used as it is" : "show gives a value's text, as in show(n)"}` };
  if (texted && /^(add|subtract|multiply|divide|power|remainder|negate)$/.test(texted[1])) return { ...e, reason: `${texted[1]} works only on a Number, and a Text isn't one${texted[1] === "add" ? "; ++ joins texts, as in \"a\" ++ show(1)" : texted[1] === "multiply" ? "; repeated(\"ab\", 3) is a text written over" : ""}` };
  if (texted && !/; show /.test(e.reason) && !/^(less than|more than|at most|at least|comes before|comes after|larger|smaller|equal|length|read number)$/.test(texted[1])) { const callee = texted[1]; return { ...e, reason: `${e.reason}; show gives a value's text, as in ${callee === "join text" ? "\"n = \" ++ show(n)" : `${callee}(show(x))`}` }; }
  // A library function whose name goes on from this one's and that takes
  // as many inputs (I704: range(1, 5) said only "range takes 1 input,
  // given 2"; range from(1, 5) counts from a start).
  const counted = /^([\p{L}_][\p{L}\p{N}_' ]*?) takes \d+ inputs?, given (\d+)$/u.exec(e.reason);
  if (counted) {
    const lib = LIBRARY.code as Code, n = +counted[2];
    const sibling = Object.keys(LIBRARY.names).find((id) => { const d = lib.nodes[id]; const b = d?.kind === "def" && d.body ? lib.nodes[d.body] : null; return LIBRARY.names[id].startsWith(`${counted[1]} `) && !LIBRARY.hidden.has(id) && b?.kind === "lambda" && b.params.length === n; });
    if (sibling) return { ...e, reason: `${e.reason}; ${LIBRARY.names[sibling]} takes ${n}` };
    // I905: round(x, 2) said only that round takes 1 input.
    if (counted[1] === "round" && n === 2) return { ...e, reason: `${e.reason}; show decimals(x, 2) writes x with 2 decimals` };
    if (counted[1] === "count" && n === 2) return { ...e, reason: `${e.reason}: it counts a search's answers; how many items pass is length(keep(xs, (x) => …))` };
    if (counted[1] === "print") return { ...e, reason: `${e.reason}; ++ joins texts, as in print("a" ++ "b")` };
  }
  // A tuple's first on a list (I706: sort(xs).first listed eight tuple sizes).
  if (!e.ok && /^(first|second) needs \(a, b\) or [^;]* here, got List\b/.test(e.reason)) return { ...e, reason: `${e.reason.slice(0, e.reason.indexOf(" "))} is a pair's part, and this is a List: a list's first item is item at(xs, 0, stand-in)` };
  // I537: "a" + "b" said only that add works only on a Number.
  if (/^add works only on a Number\b/.test(e.reason)) return { ...e, reason: `${e.reason}; ++ joins texts` };
  // And a List's item at, a Map's value at (I535: at([1, 2], 5) was read
  // as a Ticket's case at).
  const m = /^(.+?) needs .+ here, got (\p{Lu}\p{Ll}+)\b/u.exec(e.reason);
  // A Map's and a Set's own names for these (I544: contains on a Map said
  // only "contains needs List a here, got Map a b").
  const own: Record<string, Record<string, string>> = { Map: { contains: "has key", length: "map size" }, Set: { contains: "has item", length: "set size" } };
  const kins = !m ? [] : [...(own[m[2]]?.[m[1]] ? [own[m[2]][m[1]]] : []), `${m[1]} ${m[2].toLowerCase()}`, ...(m[2] === "List" ? [`item ${m[1]}`] : m[2] === "Map" ? [`value ${m[1]}`] : [])];
  const offeredDef = (n: string) => Object.keys(LIBRARY.names).some((id) => LIBRARY.names[id] === n && ["def", "builtin"].includes(LIBRARY.code.nodes[id]?.kind) && !LIBRARY.hidden.has(id));
  const kin = kins.find(offeredDef);
  if (kin) return { ...e, reason: `${e.reason}; for a ${m![2]}, write ${kin}` };
  if (/^\p{L}[\p{L} ]*? needs List \w+ here, got Text$/u.test(e.reason)) return { ...e, reason: `${e.reason}; a Text isn't a List: characters(t) lists its characters` };
  return e;
}

// A field several types have, read on any value of what's typed (an
// input, a step, a call's result): whose it is comes from that value's
// type, found by checking the text once with those reads left as holes
// (E222: clinic's map over numbered(counts) reading pr.first and
// pr.second, Tuple2's to Tuple8's each, ran past the 16 readings tried
// and picked a wrong one; E216: machine's jump(number(3)).to was said to
// be html's Attribute's too).
function fieldsByProbe(code: Code, names: Names, info: Info, hole: Id, t: Typed, defId?: Id): Typed {
  const variantOf = new Map<Id, Id>();
  for (const v of nodesOfKindIn(code.nodes, "variant")) if (v.kind === "variant") for (const f of v.fields) variantOf.set(f, v.id);
  // The type a meaning of one input takes: a field's case's, or a
  // function's one input's when it is a type.
  const takes = new Map<Id, Id | null>();
  const takesOf = (op: Id): Id | null => {
    if (takes.has(op)) return takes.get(op)!;
    let out: Id | null = null;
    if (code.nodes[op]?.kind === "field") out = info.owner.get(variantOf.get(op)!) ?? null;
    else {
      const ty = sigType(info, op) ?? info.typeOf.get(op), r = ty && info.subst.resolve(ty);
      const p = r?.t === "fn" && r.params.length === 1 ? info.subst.resolve(r.params[0]) : undefined;
      out = p?.t === "con" ? p.id : null;
    }
    takes.set(op, out);
    return out;
  };
  // A field several types have, and a function of one input several
  // types each have their own of (as float64 at Int, Algebraic, Fixed…:
  // I187, the rack in one expression ran past the 16 readings tried).
  const shared = (x: Typed): x is { op: Id; args: Typed[]; alts: Id[] } =>
    "op" in x && !!x.alts && x.alts.length > 1 && x.args.length === 1 && (x.alts.every((a) => code.nodes[a]?.kind === "field") || (x.alts.every((a) => takesOf(a) !== null) && new Set(x.alts.map(takesOf)).size > 1));
  const map = (x: Typed, f: (x: Typed) => Typed | null): Typed => {
    const y = f(x);
    if (y) return y;
    if ("op" in x) return { ...x, args: x.args.map((a) => map(a, f)) };
    if ("apply" in x) return { apply: map(x.apply, f), args: x.args.map((a) => map(a, f)) };
    if ("use" in x) return { ...x, args: x.args.map((a) => map(a, f)) };
    if ("params" in x) return { ...x, body: map(x.body, f) };
    if ("cond" in x) return { cond: map(x.cond, f), then: map(x.then, f), else: map(x.else, f) };
    if ("let" in x) return { ...x, be: map(x.be, f), rest: map(x.rest, f) };
    return x;
  };
  // Each such read's value, named by a step of its own in the probe, so
  // its type can be looked up: jump(number(3)).to's is an Instr (E216).
  const at = new Map<Typed, Id>();
  // Whether every meaning gives the same type (as float64's each give a
  // Float64), so leaving the call open loses nothing.
  const gives = (op: Id): string | null => {
    const ty = sigType(info, op) ?? info.typeOf.get(op), r = ty && info.subst.resolve(ty);
    const g = r?.t === "fn" ? info.subst.resolve(r.ret) : undefined;
    return g?.t === "con" && !g.args.length ? g.id : null;
  };
  const sameGives = (alts: Id[]) => { const g = alts.map(gives); return g[0] !== null && g.every((x) => x === g[0]); };
  // A field's read is left open (its value's type alone is asked); a
  // function's call is kept, its input named in place, so what it gives
  // still types what reads it (range(5)'s r).
  const probing = (x: Typed): Typed | null => {
    if (!shared(x)) return null;
    const id = freshId();
    at.set(x, id);
    if (x.alts.every((a) => code.nodes[a]?.kind === "field") || sameGives(x.alts)) return { let: { id, name: "_" }, be: map(x.args[0], () => null), rest: { hole: true } };
    return { ...x, args: [{ let: { id, name: "_" }, be: map(x.args[0], probing), rest: { ref: id } }] };
  };
  const probe = map(t, probing);
  if (!at.size) return t;
  for (const p of readings(leaveOpen(info, narrow(code, info, probe))).slice(0, 8)) {
    const e = written(code, names, info, hole, "", p, false, defId);
    if (!e.ok) continue;
    const seen = infer(e.code, e.names);
    const narrowed = (x: Typed): Typed | null => {
      if (!shared(x)) return null;
      const of = seen.typeOf.get(at.get(x)!);
      const r = of && seen.subst.resolve(of);
      const alts = r?.t === "con" ? x.alts.filter((a) => (code.nodes[a]?.kind === "field" ? seen.owner.get(variantOf.get(a)!) : takesOf(a)) === r.id) : [];
      const args = x.args.map((a) => map(a, narrowed));
      return alts.length ? { op: alts[0], args, ...(alts.length > 1 ? { alts } : {}) } : { ...x, args };
    };
    return map(t, narrowed);
  }
  return t;
}

// What's refused when no reading fits (E219). One reason every reading
// gives is the cause, whichever meaning of a shared name is taken; else
// each different one, so the cause isn't hidden behind the meaning tried
// first ("as float64 needs Fixed here, got Int" where the program's own
// ratio was what failed).
function refusal(first: TEdit & { ok: false }, why: string[], shared: string[]): TEdit {
  if (new Set(why).size < 2) return first;
  // A reason that says what's wrong whatever is meant leads, alone: a value
  // called as a function, an action under a Choice nothing handles (I514:
  // `run(empty map(), …)` led with first, subtract, second and show, and a
  // print of a function with Choice with second's other tuple sizes).
  const plain = why.find((w) => /, not a function$| is not a function$| while a Choice is open, /.test(w));
  if (plain) return { ...first, reason: plain };
  // I740: item at(sort by(words(t), …), 0), with the program's own words,
  // led with the html module's words reading ("sort by needs List a here,
  // got Html"); a List's item at with two inputs fails whichever is meant.
  // I1132: one input given to a call of two, whichever meaning is taken
  // (larger(abs(-2)): "larger takes 2 inputs: given one, it needs (a, a)
  // here, got a; or … got Float64; or 1 more"), is said once, as a call
  // with one meaning is: "larger takes 2 inputs, given 1".
  const arity = why.map((w) => /^(.+?) takes (\d+) inputs?(?:: given one, it needs .+ here, got .+|, given (\d+))$/.exec(w));
  if (arity.every(Boolean) && new Set(arity.map((m) => `${m![1]}\u0000${m![2]}\u0000${m![3] ?? 1}`)).size === 1) return { ...first, reason: `${arity[0]![1]} takes ${arity[0]![2]} inputs, given ${arity[0]![3] ?? 1}` };
  const twoAt = why.find((w) => /^item at takes 3 inputs, given 2$/.test(w));
  if (twoAt && !why.some((w) => /^item at needs Array\b/.test(w))) return { ...first, reason: twoAt };
  // "length needs List a here, got Float64" and "length needs Text here,
  // got Float64" are one place: "length needs List a or Text here, got
  // Float64". The place most readings stop at first.
  // I734: add on a Set or a Map, whichever other readings there are, is
  // said as the set's or map's (the hint is listsJoined's).
  const numeric = why.some((w) => /^add works only on a Number\b/.test(w));
  const putIn = why.map((w) => /^add needs (Set|Map)\b[^;]* here, (?:got|and)/.exec(w)?.[1] ?? (numeric ? /\bgot (Set|Map)\b/.exec(w)?.[1] : undefined)).find(Boolean);
  if (putIn) return { ...first, reason: `add adds numbers: ${putIn === "Set" ? "an item goes into a set with add item(s, x)" : "a key's value goes into a map with put(m, k, v)"}` };
  const places = new Map<string, { n: number; wants: string[]; got: string; other?: string }>();
  for (const w of why) {
    const m = /^(.+?) needs (.+?) here, got (.+)$/.exec(w);
    const key = m ? `${m[1]}\u0000${m[3]}` : w;
    const at = places.get(key) ?? places.set(key, { n: 0, wants: [], got: m?.[3] ?? "", other: m ? undefined : w }).get(key)!;
    at.n++;
    if (m && !at.wants.includes(m[2])) at.wants.push(m[2]);
  }
  // A version that takes another number of inputs than given comes last:
  // the one whose count fits has the reason that matters (I230: a List
  // for each led with the page's Cell one's "takes 3 inputs, given 2").
  const count = (key: string) => +/ takes \d+ inputs?, given \d+$/.test(key);
  // When some version's count fits, the others' counts aren't said at all
  // (I342: a print in for each's lambda under a Choice still ended "or for
  // each takes 3 inputs, given 2").
  // Unless most readings stop at one count (I563: `r < 0 or … item at(g,
  // r)` was said only as `<` taken as Text's comes before, one reading in
  // four, where the other three said item at takes 3 inputs, given 2);
  // several counts are several versions (a tuple of 3, of 4, …).
  const counted = [...places].filter(([key]) => !count(key));
  // A reading whose types all fit, refused only for an implementation the
  // type lacks or an effect nothing handles, is the one meant; the readings
  // that clash on a type aren't said beside it (I1605: whole part of a type
  // with no Rounding also said "whole part needs Float64 here").
  // Any other reason (units that don't agree) still is.
  const meant = counted.some(([, p]) => /\bhas no .+: give it one\b|\bperforms .+, which nothing here handles$/.test(p.other ?? ""));
  const fits = meant ? counted.filter(([, p]) => p.other !== undefined) : counted;
  const counts = [...places].filter(([key]) => count(key));
  const kinds = (fits.length && !(counts.length === 1 && counts[0][1].n * 2 > why.length) ? fits : [...places]).sort((a, b) => b[1].n - a[1].n).map(([key, p]) => p.other ?? `${key.split("\u0000")[0]} needs ${p.wants.join(" or ")} here, got ${p.got}`);
  if (kinds.length < 2) return { ...first, reason: kinds[0] };
  const which = shared.length ? `whichever ${shared.length > 1 ? `${shared.slice(0, -1).join(", ")} or ${shared.at(-1)}` : shared[0]} is meant` : "however it's read";
  return { ...first, reason: `nothing fits ${which}: ${kinds.slice(0, 2).join("; or ")}${kinds.length > 2 ? `; or ${kinds.length - 2} more` : ""}` };
}

// The names in what's typed that have several meanings, as typed.
function overloaded(t: Typed, names: Names): string[] {
  const out = new Set<string>();
  // A step's own name is said as written, not as its id (I555).
  const local = new Map<Id, string>();
  const go = (x: Typed): void => {
    if ("op" in x) { if (x.alts && x.alts.length > 1) out.add(names[x.op] ?? local.get(x.op) ?? x.op); x.args.forEach(go); }
    else if ("apply" in x) [x.apply, ...x.args].forEach(go);
    else if ("use" in x) x.args.forEach(go);
    else if ("params" in x) { for (const p of x.params) local.set(p.id, p.name); go(x.body); }
    else if ("cond" in x) [x.cond, x.then, x.else].forEach(go);
    else if ("let" in x) { local.set(x.let.id, x.let.name); go(x.be); go(x.rest); }
  };
  go(t);
  return [...out];
}

// Why a function named in full doesn't go where a call's function goes
// (Swap function…): what the checker says, a unit that doesn't
// match, say, rather than nothing (BACKLOG E126). Null when it fits, or
// isn't a name.
export function whyNotHere(code: Code, names: Names, info: Info, hole: Id, text: string): string | null {
  const all = { ...display, ...names };
  const target = Object.keys(all).find((d) => all[d] === text.trim() && code.nodes[d]);
  if (!target || !nodeValues(code.nodes).some((n) => isCall(n) && n.fn === hole)) return null;
  const r = fill(code, names, info, hole, { kind: "ref", target, type: { t: "var", v: -1 } }, text.trim());
  return r.ok ? null : `${text.trim()} doesn't fit here: ${r.reason}`;
}

// Simplifications that keep the meaning, offered on a node's menu when
// they apply (BACKLOG E98): append of two lists written out is the one list
// [a, b, c], and appending [] changes nothing. One edit, one Undo. (A cons
// onto a list written out needs none: it already reads [x, a].)
export function simplify(code: Code, names: Names, info: Info, id: Id): TEdit | null {
  const n = code.nodes[id];
  if (!isCall(n) || n.args.length !== 2) return null;
  const f = code.nodes[n.fn];
  if (f?.kind !== "ref" || !isPublished(f.target) || ({ ...display, ...names })[f.target] !== "append") return null;
  // A list written out: its cons cells, and the nil that ends them.
  const cells = (l: Id): { cells: Id[]; nil: Id } | null => {
    const out: Id[] = [];
    for (let at = l; ; ) {
      const c = code.nodes[at];
      if (c?.kind === "ref" && c.target === NIL) return { cells: out, nil: at };
      if (!isCall(c) || (code.nodes[c.fn] as NodeOf<"ref">)?.target !== CONS) return null;
      out.push(at);
      at = c.args[1];
    }
  };
  // Or one `list of` call (L181): its inputs.
  const flat = (l: Id): Id[] | null => {
    const c = listOfCall(code, l);
    if (c) return c.args;
    const k = cells(l);
    return k ? k.cells.map((x) => (code.nodes[x] as Call).args[0]) : null;
  };
  const [front, back] = n.args;
  // Either side written as `list of`: the two become one `list of` call.
  if (listOfCall(code, front) || listOfCall(code, back)) {
    const xs = flat(front), ys = flat(back);
    if (!(xs && !xs.length) && !(ys && !ys.length) && !(xs && ys)) return null;
    let next: Code, root: Id;
    if (xs && !xs.length) { root = back; next = code; }
    else if (ys && !ys.length) { root = front; next = code; }
    else {
      root = freshId();
      const fn = freshId();
      next = { ...code, nodes: withNodes(code.nodes, { [fn]: { id: fn, kind: "ref", target: S.listOf }, [root]: { id: root, kind: "call", fn, args: [...xs!, ...ys!] } }) };
    }
    next = collect(swapIn(next, id, root));
    return guardTyped(info, next, names, root, xs?.length && ys?.length ? "Simplified: one list, written out." : "Simplified: appending an empty list changes nothing.");
  }
  const a = cells(front), b = cells(back);
  if (!a && !(b && !b.cells.length)) return null;
  let next: Code, root: Id, gone: Id[];
  if (a && !a.cells.length) { root = back; gone = [front]; next = code; }
  else if (b && !b.cells.length) { root = front; gone = [back]; next = code; }
  else if (a && b) {
    const last = code.nodes[a.cells.at(-1)!] as Call;
    next = { ...code, nodes: withNodes(code.nodes, { [last.id]: { ...last, args: [last.args[0], back] } }) };
    root = front; gone = [a.nil];
  } else return null;
  next = swapIn(next, id, root);
  for (const g of [id, n.fn, ...gone]) dropNode(next.nodes, g);
  return guardTyped(info, next, names, root, a && b && a.cells.length && b.cells.length ? "Simplified: one list, written out." : "Simplified: appending an empty list changes nothing.");
}

// Each name's meanings narrowed by the types around it before they're
// combined (E176): only 16 combinations are tried, and a line of five ++,
// shows of four meanings and fields of four is more. Bottom up, what
// each part can be (the heads of its possible types, or null when it
// could be anything); a meaning whose input there wants a type the part
// can't be is dropped, unless that drops them all (the check then says
// what's wrong). A value whose type nothing fixes yet (`e` in
// `e.line … e.name`) can be only what every place it's given to takes.
function narrow(code: Code, info: Info, top: Typed): Typed {
  const head = (ty: Type | undefined): Id | null => { if (!ty) return null; const r = info.subst.resolve(ty); return r.t === "con" ? r.id : null; };
  const typeOfOp = (op: Id) => { const ty = sigType(info, op) ?? info.typeOf.get(op); const r = ty && info.subst.resolve(ty); return r?.t === "fn" ? r : null; };
  // A field takes a value of the type its case is of, and gives its own.
  let cases: Map<Id, Id> | undefined;
  const caseOf = (op: Id) => {
    if (code.nodes[op]?.kind !== "field") return undefined;
    cases ??= new Map(nodesOfKindIn(code.nodes, "variant").flatMap((v) => v.kind === "variant" ? v.fields.map((f) => [f, v.id] as [Id, Id]) : []));
    return cases.get(op);
  };
  // I748: an interface's operation is a field of its record, but it's
  // called on a value of any type that implements it, not on the record:
  // area(biggest(xs)), a Shape, was kept only as Area's case.
  const takes = (op: Id, i: number, n: number) => { if (isOperation(code, op)) return null; const v = caseOf(op); if (v) return n === 1 ? info.owner.get(v) ?? null : null; const f = typeOfOp(op); return f && f.params.length === n ? head(f.params[i]) : null; };
  const gives = (op: Id) => caseOf(op) ? head(info.typeOf.get(op)) : head(typeOfOp(op)?.ret);
  const given = new Map<Id, Set<Id>>();
  const look = (t: Typed): void => {
    if ("params" in t) return look(t.body);
    if ("cond" in t) return [t.cond, t.then, t.else].forEach(look);
    if ("let" in t) return [t.be, t.rest].forEach(look);
    if ("apply" in t) return [t.apply, ...t.args].forEach(look);
    if ("use" in t) return t.args.forEach(look);
    if (!("op" in t)) return;
    const alts = t.alts ?? [t.op];
    t.args.forEach((a, i) => {
      look(a);
      if (!("ref" in a) || head(info.typeOf.get(a.ref))) return;
      const hs = alts.map((op) => takes(op, i, t.args.length));
      if (hs.some((h) => !h)) return;
      const was = given.get(a.ref);
      given.set(a.ref, new Set((hs as Id[]).filter((h) => !was || was.has(h))));
    });
  };
  look(top);
  const bound = new Map<Id, Set<Id>>();
  // The inputs of the functions in the text itself.
  const inputs = new Set<Id>();
  const go = (t: Typed): { t: Typed; heads: Set<Id> | null } => {
    if ("value" in t) return { t, heads: typeof t.value === "string" ? new Set([STRING]) : null };
    if ("hole" in t) return { t, heads: null };
    if ("ref" in t) { const h = head(info.typeOf.get(t.ref)); const g = bound.get(t.ref) ?? given.get(t.ref); return { t, heads: h ? new Set([h]) : g?.size ? g : null }; }
    if ("let" in t) { const be = go(t.be); if (be.heads) bound.set(t.let.id, be.heads); const rest = go(t.rest); return { t: { ...t, be: be.t, rest: rest.t }, heads: rest.heads }; }
    if ("params" in t) { t.params.forEach((p) => inputs.add(p.id)); return { t: { ...t, body: go(t.body).t }, heads: null }; }
    if ("apply" in t) return { t: { apply: go(t.apply).t, args: t.args.map((a) => go(a).t) }, heads: null };
    if ("use" in t) return { t: { ...t, args: t.args.map((a) => go(a).t) }, heads: null };
    if ("cond" in t) {
      const [c, a, b] = [t.cond, t.then, t.else].map(go);
      return { t: { cond: c.t, then: a.t, else: b.t }, heads: a.heads && b.heads ? new Set([...a.heads, ...b.heads]) : null };
    }
    const args = t.args.map(go);
    const alts = t.alts ?? [t.op];
    const fits = (op: Id) => args.every((a, i) => { const p = takes(op, i, args.length); return !p || !a.heads || a.heads.has(p); });
    const kept = alts.length > 1 ? alts.filter(fits) : alts;
    const use = kept.length ? kept : alts;
    const outs = use.map(gives);
    const heads = outs.every((h) => h) ? new Set(outs as Id[]) : null;
    // An action given by name, as the text prints it: first(x, else y) is
    // first(() => x, () => y), where every meaning takes a function of
    // nothing there (E178).
    const byName = (i: number) => use.every((op) => { if (caseOf(op)) return false; const f = typeOfOp(op); const p = f && f.params.length === args.length ? info.subst.resolve(f.params[i]) : null; return p?.t === "fn" && p.params.length === 0; });
    // A function of nothing named there is that function, not an action
    // that gives it: twice(hello) runs hello twice (I478; the text prints
    // `() => hello` for the other).
    const action = (a: Typed) => { if (!("ref" in a)) return false; const ty = info.schemes.get(a.ref)?.type ?? info.typeOf.get(a.ref); const r = ty && info.subst.resolve(ty); return r?.t === "fn" && r.params.length === 0; };
    // I743: a function that takes inputs is a value given by name too:
    // first(value at(m, k), else (y) => y + 0) is else () => (y) => y + 0.
    // Nor is an input whose type nothing says yet, where every meaning asks
    // for something the action does (attempt, an Abort; all, a choice): a
    // value does nothing, so attempt(command) would run nothing and say
    // nothing (I1608; the text prints `() => command` for that). Where it
    // only waits, first(x, else y), y is the value it was.
    const openInput = (a: { t: Typed; heads: Set<Id> | null }) => {
      if (!("ref" in a.t) || a.heads) return false;
      if (inputs.has(a.t.ref)) return true;
      const ty = code.nodes[a.t.ref]?.kind === "binder" ? info.typeOf.get(a.t.ref) : undefined;
      return !!ty && info.subst.resolve(ty).t === "var";
    };
    const does = (i: number) => use.every((op) => { const f = typeOfOp(op); return !!f && answersInput(f, i, info.subst); });
    const passed = args.map((a, i): Typed => (!("params" in a.t && !a.t.params.length) && !action(a.t) && byName(i) && !(openInput(a) && does(i)) ? { params: [], body: a.t } : a.t));
    return { t: { op: use[0], args: passed, ...(use.length > 1 ? { alts: use } : {}), ...(t.glyph ? { glyph: true as const } : {}) }, heads };
  };
  return go(top).t;
}

// The meanings of each name ordered so those that would settle an open
// type come last (E175): an input whose value's type is still a variable
// (a parameter nothing uses yet, a definition still a stub), at a meaning
// whose own input there is a fixed type.
// The library's number types other than Float64 and Int (Rational,
// Algebraic, Fixed, Complex, …): the ones with an Arithmetic in the
// library, asked of it rather than listed (E237b, L204).
// std's, or a library module's (Fixed and Rational are the numbers
// module's since L207).
const libraryNumber = (info: Info, t: Type | undefined): boolean =>
  t?.t === "con" && t.id !== NUMBER && t.id !== INT && (t.id.startsWith("std.") || !!LIBRARY.code.nodes[t.id]) && !!implementationOf(info, ARITHMETIC, t);
// A type whose numbers are spelled by its Literal (L204b, L204d): a
// fraction written there is that type's from fraction, 1/3 at Rational.
export const spelledByLiteral = (info: Info, t: Type | undefined): t is Type & { t: "con" } =>
  t?.t === "con" && t.id !== NUMBER && t.id !== INT && !!implementationOf(info, LITERAL, t);
const fromLibrary = (id: Id) => !!LIBRARY.code.nodes[id] || !!SIGS[id];
// What a name typed means leaves out the library's hidden copies (the
// Float64-only larger kept so old files open) where anything else has the
// name: the generic one is meant, as the palette offers it (I398).
const offered = (ids: Id[]) => { const shown = ids.filter((id) => !LIBRARY.hidden.has(id)); return shown.length ? shown : ids; };
function leaveOpen(info: Info, t: Typed): Typed {
  const open = (x: Typed): boolean => {
    // A builtin's own type: n + 1 is as open as n's (E226).
    const sig = "op" in x && SIGS[x.op] ? sigType(info, x.op) : undefined, s = sig ? sigSubst(info) : info.subst;
    const ty = "ref" in x ? info.typeOf.get(x.ref) : "op" in x ? sig ?? info.typeOf.get(x.op) : undefined;
    if (!ty) return false;
    const r = s.resolve(ty);
    const out = "op" in x ? (r.t === "fn" ? s.resolve(r.ret) : null) : r;
    return out?.t === "var";
  };
  // Fixed: a type, or a variable held to numbers or a record of them
  // (builtin total), which tumble's own total(board) shouldn't give way
  // to. Plain data alone (show for any value) leaves it open.
  const paramAt = (op: Id, i: number) => {
    const sig = SIGS[op] ? sigType(info, op) : undefined;
    const s = sig ? sigSubst(info) : info.subst;
    const ty = sig ?? info.typeOf.get(op);
    const r = ty && s.resolve(ty);
    // An input past its last (html's one-input div read for a program's
    // two-input div) fixes nothing (E218).
    return { s, p: r?.t === "fn" && i < r.params.length ? s.resolve(r.params[i]) : undefined };
  };
  const fixedAt = (op: Id, i: number): boolean => {
    const { s, p } = paramAt(op, i);
    return !!p && (p.t === "con" || (p.t === "var" && (s.numbers.has(p.v) || s.arith.has(p.v))));
  };
  // A number type no one asked for (E226): as float64 of a count nothing
  // has settled is Int's or Float64's, not Fixed's, Rational's or
  // Algebraic's, which would make the program count in those.
  const exoticAt = (op: Id, i: number): boolean => libraryNumber(info, paramAt(op, i).p);
  if ("params" in t) return { ...t, body: leaveOpen(info, t.body) };
  if ("cond" in t) return { cond: leaveOpen(info, t.cond), then: leaveOpen(info, t.then), else: leaveOpen(info, t.else) };
  if ("let" in t) return { ...t, be: leaveOpen(info, t.be), rest: leaveOpen(info, t.rest) };
  if ("apply" in t) return { apply: leaveOpen(info, t.apply), args: t.args.map((a) => leaveOpen(info, a)) };
  if ("use" in t) return { ...t, args: t.args.map((a) => leaveOpen(info, a)) };
  if (!("op" in t)) return t;
  const args = t.args.map((a) => leaveOpen(info, a));
  if (!t.alts || t.alts.length < 2) return { ...t, args };
  const settles = (op: Id) => args.filter((a, i) => open(a) && fixedAt(op, i)).length;
  // The program's own meaning before the library's whatever it settles
  // (E220: clinic's div(n, top), not html's div).
  // A call still read as one of several meanings (power(2, 200): Int's,
  // Float64's or Power's) is as unsettled there: as float64 of it is
  // Int's, not Float32's, which would work 2²⁰⁰ out at Float32 (I414).
  const several = (a: Typed) => "op" in a && !!a.alts && a.alts.length > 1;
  // So is a name typed in this text with no type yet (a lambda's
  // parameter): map(xs, (v) => as float64(v)) is Int's, not Float32's,
  // which made the list's numbers Float32s (I435).
  const unseen = (a: Typed) => "ref" in a && !info.typeOf.has(a.ref);
  const exotic = (op: Id) => args.filter((a, i) => (open(a) || several(a) || unseen(a)) && exoticAt(op, i)).length;
  // Of the rest, Int's before Float64's own twin of it: a count or a
  // position is an Int, so range(n) of an open n is Int's range (L147b),
  // not the one std happens to declare first. Where a generic one is
  // among them (+ for every number type), the order is left as it was.
  const generic = t.alts.some((op) => op.startsWith("builtin.arith."));
  // The generic one first, as + is by its glyph: abs is found by name,
  // where Float64's is declared first, and `(x) => abs(x)` read as
  // Float64's (I342). At a Float64 or an Int it is that type's anyway.
  if (generic && !t.alts[0].startsWith("builtin.arith.")) {
    const g = t.alts.find((op) => op.startsWith("builtin.arith."))!;
    return leaveOpen(info, { ...t, alts: [g, ...t.alts.filter((op) => op !== g)] });
  }
  // (The Int one takes its twin's place, so Float64's stays before
  // another type's: show(1.5) is Float64's show, not Algebraic's, I248.)
  const twinned = (op: Id) => !generic && /^builtin\.(?!int\.)/.test(op) && t.alts!.includes(op.replace(/^builtin\./, "builtin.int."));
  // Typed as /, the one ÷ of every number type (Division's divide) after
  // Float64's, as a way to read / where Float64's doesn't fit (Rational,
  // Fixed, Float32: I354): first, it would read an open a / b at a type of
  // its own, and lose the units Float64's carries. Typed as divide(a, b)
  // it stays first, the generic one. Between written numbers, one with a
  // fraction part, it is first too: they're exact (L299), so 0.6 / 0.2 is
  // 3 and 0.5 / 3 is 1/6; whole numbers too, 1 / 3 is 1/3 (Ersagun
  // 2026-12-01, "Exact fraction": L299s).
  // An op of them counts when it is open or every number type's (Rounding's
  // floor, Division's divide), not Float64's own (sqrt).
  const everyType = (op: Id) => !op.startsWith("builtin.") || op.startsWith("builtin.arith.");
  // A name nothing has settled (a parameter, or one typed in this text, with
  // no type yet) is open: what it is is up to its uses, which may give it
  // 0.1, so x / 3 is Division's too (L299k).
  const openName = (x: Typed): boolean => "ref" in x && (open(x) || !info.typeOf.has(x.ref));
  const written = (x: Typed): boolean => "value" in x ? typeof x.value === "number" && !x.unit && !x.float : "op" in x ? open(x) || (everyType(x.op) && x.args.every(written)) : openName(x);
  // Whole numbers alone, (1 + 2) / 4, stay Float64's.
  const wholeOnly = (x: Typed): boolean => "value" in x ? typeof x.value === "number" && Number.isInteger(x.value) : "op" in x && x.args.every(wholeOnly);
  // A divide of them may hold one too: show(1 / 3) shows 1/3.
  const fraction = (x: Typed): boolean => "value" in x ? typeof x.value === "number" && !Number.isInteger(x.value) : "op" in x && (x.op === DIVIDE || x.args.some(fraction));
  // Of them, one that may hold a fraction: a decimal, an open name, or what
  // an open op (first(…), a solve) gives of more than whole numbers.
  const exact = args.every(written) && args.some((a) => fraction(a) || openName(a) || ("op" in a && open(a) && !wholeOnly(a)));
  // So is show of them: show for any value shows a number at its own type,
  // every digit of 0.12345678901, where Float64's shows nine (L299i).
  // And a meaning of the same name taking a Rational where they go is the
  // one meant: as float64(0.5 / 3) is the fraction's, not Float32's, which
  // would work it out at Float32 (L299m).
  const exactAt = (op: Id) => exact && args.some((a, i) => fraction(a) && paramAt(op, i).p?.t === "con" && (paramAt(op, i).p as { id: Id }).id === RATIONAL_TYPE);
  // The one power is first where ^ was read with a whole exponent (marked
  // glyph there; another ^ doesn't offer it). Called by name, power(0.1, 2),
  // it ranks as any meaning does (L299o).
  // Typed / is the one divide unless a side is surely a Float64 (a unit,
  // a name or a call that is one, sqrt(…)): an Int divided is a fraction
  // too, power(length(xs), 3) / 3 is 8/3 (L299t).
  const outOf = (op: Id) => { const sig = SIGS[op] ? sigType(info, op) : undefined, s = sig ? sigSubst(info) : info.subst; const ty = sig ?? info.typeOf.get(op); const r = ty && s.resolve(ty); return r?.t === "fn" ? s.resolve(r.ret) : undefined; };
  const isFloat = (ty: Type | undefined) => ty?.t === "con" && ty.id === NUMBER;
  const surelyFloat = (x: Typed): boolean => "value" in x ? typeof x.value === "number" && (!!x.float || !!x.unit) : "ref" in x ? isFloat(info.typeOf.get(x.ref) && info.subst.resolve(info.typeOf.get(x.ref)!)) : "op" in x && (x.alts ?? [x.op]).every((op) => isFloat(outOf(op)));
  // A call of an interface's operation (read number(…), Reading's) is as
  // open as a name nothing settled: its type is up to where it goes, so
  // show of it is show for any value, not an Int's, which would read "0.10"
  // at Int and find no answer.
  const openField = (x: Typed): boolean => "op" in x && LIBRARY.code.nodes[x.op]?.kind === "field" && !x.args.some((a) => "value" in a && typeof a.value === "number");
  // A fraction, or what an operation for every type (^, abs) gives of one,
  // is shown as itself: Float64's show of it is the nearest Float64's, so
  // show(power(as fraction(2), 60)) lost the last digits (I432).
  const isRational = (ty: Type | undefined) => ty?.t === "con" && ty.id === RATIONAL_TYPE_ID;
  const surelyRational = (x: Typed): boolean => "op" in x && ((x.alts ?? [x.op]).every((op) => isRational(outOf(op))) || ((x.alts ?? [x.op]).every((op) => (outOf(op)?.t ?? "var") === "var") && x.args.some(surelyRational)));
  const later = (op: Id) => (op === WHOLE_POWER && t.glyph ? -1 : (exact || (args.some(fraction) && !args.some(surelyFloat)) || args.some(openField) || args.some(surelyRational)) && op === SHOW_ANY ? -1 : exactAt(op) ? -1 : !t.glyph || op !== DIVIDE ? 0 : exact || !args.some(surelyFloat) ? -1 : 1);
  // And of a name with no type yet, the meaning that gives its input's own
  // type back is first: as float64(v) of a lambda's v is Float64's, which
  // asks for no other number type (I435). Not where a generic meaning
  // takes it: abs(x) of a lambda's x stays generic (I342).
  const genericAt = (i: number) => t.alts!.some((op) => paramAt(op, i).p?.t !== "con");
  const same = (op: Id) => { const r = outOf(op); return args.length === 1 && args.some((a, i) => unseen(a) && !genericAt(i) && r?.t === "con" && paramAt(op, i).p?.t === "con" && (paramAt(op, i).p as { id: Id }).id === r.id) ? -1 : 0; };
  const ranked = t.alts.map((op, k) => ({ op, k, n: settles(op), x: exotic(op), s: same(op), lib: +fromLibrary(op), f: later(op) })).sort((a, b) => a.f - b.f || a.lib - b.lib || a.x - b.x || a.s - b.s || a.n - b.n || a.k - b.k).map((x) => x.op);
  const alts = ranked.flatMap((op) => twinned(op) ? [op.replace(/^builtin\./, "builtin.int."), op] : op.startsWith("builtin.int.") && t.alts!.includes(op.replace(/^builtin\.int\./, "builtin.")) && twinned(op.replace(/^builtin\.int\./, "builtin.")) ? [] : [op]);
  // When every meaning settles an open input, each at a type of its own
  // (length of a List or of a Text, I218 M10), which is meant is a guess:
  // each type is named, and a reading that fits at more than one is
  // offered as each (fillValue), not taken silently. Int's and Float64's
  // twins and the generic arithmetic stay as ordered above.
  const at = (op: Id): string | null => {
    const i = args.findIndex((a, j) => open(a) && fixedAt(op, j));
    const p = i < 0 ? undefined : paramAt(op, i).p;
    return p?.t === "con" ? p.id : null;
  };
  const twin = (a: Id, b: Id) => a.replace(/^builtin\.int\./, "builtin.") === b.replace(/^builtin\.int\./, "builtin.");
  // Only a meaning that takes as many inputs as are given is guessed at
  // beside the first, and none of the library's beside the program's own
  // (I510: a program's neighbours(p) of a pair was offered as the
  // library's three-input neighbours too, and refused as "a Tuple2 or a
  // List"). The others are still tried in turn where the first doesn't fit.
  const inputs = (op: Id) => { const sig = SIGS[op] ? sigType(info, op) : undefined, s = sig ? sigSubst(info) : info.subst; const ty = sig ?? info.typeOf.get(op); const r = ty && s.resolve(ty); return r?.t === "fn" ? r.params.length : -1; };
  const guessable = (op: Id) => op === alts[0] || (inputs(op) === args.length && (fromLibrary(alts[0]) || !fromLibrary(op)));
  if (!generic && settles(alts[0])) {
    const types = new Map(alts.filter(guessable).map((op) => [op, at(op)] as const).filter((e): e is [Id, string] => e[1] !== null));
    const other = alts.slice(1).some((op) => types.has(op) && types.get(op) !== types.get(alts[0]) && !twin(op, alts[0]));
    if (other && types.has(alts[0])) return { op: alts[0], args, alts, guess: Object.fromEntries([...types].map(([op, ty]) => [op, ty])) };
  }
  return { op: alts[0], args, alts };
}

// The types a reading's guessed meanings take (leaveOpen), as "a Text":
// null when it guessed none.
function guessedAt(t: Typed): string | null {
  const out: string[] = [];
  const go = (x: Typed): void => {
    if ("params" in x) return go(x.body);
    if ("cond" in x) return [x.cond, x.then, x.else].forEach(go);
    if ("let" in x) return [x.be, x.rest].forEach(go);
    if ("apply" in x) return [x.apply, ...x.args].forEach(go);
    if ("use" in x) return x.args.forEach(go);
    if (!("op" in x)) return;
    x.args.forEach(go);
    const ty = x.guess?.[x.op];
    if (ty) { const n = display[ty] ?? ty; out.push(`${/^[AEIOU]/.test(n) ? "an" : "a"} ${n}`); }
  };
  go(t);
  return out.length ? out.join(", ") : null;
}

// How many ways there are to read what's typed (readings gives the first
// 16), counted up to a million.
function readingCount(t: Typed): number {
  const times = (xs: Typed[]) => xs.reduce((n, x) => Math.min(1e6, n * readingCount(x)), 1);
  if ("params" in t) return readingCount(t.body);
  if ("cond" in t) return times([t.cond, t.then, t.else]);
  if ("let" in t) return times([t.be, t.rest]);
  if ("apply" in t) return times([t.apply, ...t.args]);
  if ("use" in t) return times(t.args);
  if (!("op" in t)) return 1;
  return Math.min(1e6, (t.alts?.length ?? 1) * times(t.args));
}

// The first reading, in readings' order, that `fits`: each name of several
// meanings is chosen in turn, outside in and left to right, and a choice
// is kept only if what's typed fits with it and the names not chosen yet
// left as holes (a hole fits anywhere, so a choice refused then is refused
// whatever comes after it). At most 120 checks: null past them.
function firstFitting(top: Typed, fits: (t: Typed, whole: boolean) => boolean): Typed | null {
  const order: Typed[] = [];
  const collect = (x: Typed): void => {
    if ("op" in x && x.alts && x.alts.length > 1) order.push(x);
    if ("op" in x || "apply" in x || "use" in x) { if ("apply" in x) collect(x.apply); x.args.forEach(collect); }
    else if ("params" in x) collect(x.body);
    else if ("cond" in x) [x.cond, x.then, x.else].forEach(collect);
    else if ("let" in x) { collect(x.be); collect(x.rest); }
  };
  collect(top);
  const chosen = new Map<Typed, Id>();
  const build = (x: Typed): Typed => {
    if ("op" in x) {
      if (x.alts && x.alts.length > 1 && !chosen.has(x)) return { hole: true };
      return { op: chosen.get(x) ?? x.op, args: x.args.map(build), ...(x.guess ? { guess: x.guess } : {}) };
    }
    if ("apply" in x) return { apply: build(x.apply), args: x.args.map(build) };
    if ("use" in x) return { ...x, args: x.args.map(build) };
    if ("params" in x) return { ...x, body: build(x.body) };
    if ("cond" in x) return { cond: build(x.cond), then: build(x.then), else: build(x.else) };
    if ("let" in x) return { ...x, be: build(x.be), rest: build(x.rest) };
    return x;
  };
  let budget = 120;
  const go = (i: number): Typed | null => {
    if (i === order.length) return fits(build(top), true) ? build(top) : null;
    const x = order[i] as { op: Id; alts: Id[] };
    for (const op of x.alts) {
      if (--budget < 0) return null;
      chosen.set(order[i], op);
      // The last choice is checked whole, below.
      if (i + 1 < order.length && !fits(build(top), false)) continue;
      const found = go(i + 1);
      if (found) return found;
    }
    chosen.delete(order[i]);
    return null;
  };
  return go(0);
}

// Each way to read what's typed, one id per called name: at most 16.
// The types whose fields a reading reads, where the field's name is
// shared by several types (E186): "a Card", "a Quick".
function fieldOwners(code: Code, info: Info, names: Names) {
  const ownerOf = new Map<Id, Id>();
  for (const v of nodesOfKindIn(code.nodes, "variant")) if (v.kind === "variant") for (const f of v.fields) ownerOf.set(f, v.id);
  const shared = (op: Id) => { const n = names[op]; return n !== undefined && Object.keys(names).filter((id) => names[id] === n && code.nodes[id]?.kind === "field").length > 1; };
  // The types whose shared fields a reading reads.
  const types = (t: Typed): Id[] => {
    const out = new Set<Id>();
    const go = (x: Typed): void => {
      if ("params" in x) return go(x.body);
      if ("cond" in x) return [x.cond, x.then, x.else].forEach(go);
      if ("let" in x) return [x.be, x.rest].forEach(go);
      if ("apply" in x) return [x.apply, ...x.args].forEach(go);
      if ("use" in x) return x.args.forEach(go);
      if (!("op" in x)) return;
      x.args.forEach(go);
      const v = ownerOf.get(x.op);
      if (v && shared(x.op)) out.add(info.owner.get(v) ?? v);
    };
    go(t);
    return [...out];
  };
  const labels = (t: Typed): string[] => types(t).map((ty) => { const n = names[ty] ?? ty; return `${/^[AEIOU]/.test(n) ? "an" : "a"} ${n}`; }).sort();
  return Object.assign(labels, { types });
}

// Each part's readings found once, not again for every reading of the
// parts before it (I365: a replace of 8 lets in a row, each `x * 1.5 + n`,
// read the rest's readings for each of the first's, 22 s).
function readings(t: Typed): Typed[] {
  // Every way to read the parts together, the first 16.
  const each = (parts: Typed[]): Typed[][] => {
    let out: Typed[][] = [[]];
    for (const a of parts) { const rs = readings(a); out = out.flatMap((done) => rs.map((x) => [...done, x])).slice(0, 16); }
    return out;
  };
  if ("params" in t) return readings(t.body).map((body) => ({ ...t, body }));
  if ("cond" in t) return each([t.cond, t.then, t.else]).map(([cond, then, els]) => ({ cond, then, else: els }));
  if ("let" in t) return each([t.be, t.rest]).map(([be, rest]) => ({ ...t, be, rest }));
  if ("apply" in t) return each([t.apply, ...t.args]).map(([apply, ...args]) => ({ apply, args }));
  if ("use" in t) return each(t.args).map((args) => ({ ...t, args }));
  if (!("op" in t)) return [t];
  const out = each(t.args);
  return (t.alts ?? [t.op]).flatMap((op) => out.map((args) => ({ op, args, ...(t.guess ? { guess: t.guess } : {}) }))).slice(0, 16);
}

// What's typed, as values at the leaves of the operators the blocks draw
// (< ≤ = ++ + − · / …). Split at the last operator of the loosest kind
// outside brackets and text, so 1 − 2 − 3 is (1 − 2) − 3; a − with nothing
// before it negates. A leaf may be a name in scope.
// A leaf may also be a call written the way it prints, f(a, b), of a
// definition, a builtin or a constructor: `alts` when several share the name.
// A function written out, (x, y) => x + y or () => 0, is its inputs (new
// binders, in scope in its body) and its body.
// One that names its results, (speed, time) → drift, drop => speed · time,
// time · time, gives that many (L128b, the text L128c prints): the parts
// written out are its tuple. A relation, (s, d) → a, b = condition, has
// its results among its inputs and the condition as its body (L225e).
type Typed = { value: Value; float?: true; unit?: Unit } | { ref: Id } | { hole: true } | { let: { id: Id; name: string }; be: Typed; rest: Typed } | { op: Id; args: Typed[]; alts?: Id[]; guess?: Record<Id, Id>; glyph?: true; listed?: true } | { params: { id: Id; name: string }[]; body: Typed; results?: { id: Id; name: string }[]; eta?: true } | { cond: Typed; then: Typed; else: Typed } | { apply: Typed; args: Typed[] } | { use: Id; ports: string[]; args: Typed[]; binds?: { port: string; id: Id; name: string }[] };
// The operators are read from the notation itself (styles/blocks.json),
// loosest first: each glyph is every function drawn with it, and the first
// that type-checks is the one meant. The generic arithmetic comes first, so
// + − × typed over Ints are Int's. Each also reads the way a keyboard
// types it: <= for ≤, * for ·. (^ groups to the right: it is read on its
// own, POWER below.)
const KEYS: Record<string, string> = { "-": "−", "*": "·", "×": "·", "÷": "/", "<=": "≤", ">=": "≥" };
const glyphs = (fixity: string) => {
  const by = new Map<string, { prec: number; ids: Id[] }>();
  for (const [id, n] of Object.entries(blocksStyle.notation) as [Id, Notation][]) {
    // A word (and, or) is read with spaces on both sides; a prefix word
    // (not) isn't read yet.
    if (n.fixity !== fixity || (fixity !== "infix" && /^\p{L}/u.test(n.glyph)) || n.glyph === "^") continue;
    // A hidden copy (the Float64-only > kept so old files open) is never
    // what's typed: the generic one is (E185).
    if (LIBRARY.hidden.has(id)) continue;
    const g = by.get(n.glyph) ?? { prec: n.prec ?? 5, ids: [] };
    g.ids.push(id);
    by.set(n.glyph, g);
  }
  for (const g of by.values()) g.ids.sort((a, b) => +b.startsWith("builtin.arith.") - +a.startsWith("builtin.arith."));
  return by;
};
const INFIX = glyphs("infix");
const UNEQUAL = ["≠", "!="];
const OPS: [string, Id[]][][] = [...new Set([...INFIX.values()].map((g) => g.prec))].sort((a, b) => a - b).map((prec) => {
  const level = [...INFIX].filter(([, g]) => g.prec === prec).map(([glyph, g]): [string, Id[]] => [glyph, g.ids]);
  const keyed = Object.entries(KEYS).flatMap(([key, glyph]): [string, Id[]][] => (INFIX.get(glyph)?.prec === prec ? [[key, INFIX.get(glyph)!.ids]] : []));
  // ≠ and != are not(a = b): the language has no ≠ of its own (E191, L161).
  if (INFIX.get("=")?.prec === prec) for (const sym of UNEQUAL) keyed.push([sym, INFIX.get("=")!.ids]);
  // Longest first: <= before <, ++ before +.
  return [...level, ...keyed].sort((a, b) => b[0].length - a[0].length);
});
const NEGATE = glyphs("prefix").get("−")?.ids ?? [ARITH.neg];
// a ^ b, as power prints (I232): it groups to the right, so it is split at
// its first ^ (2 ^ 3 ^ 2 is 2 ^ 9), after a leading − (−x ^ 2 is −(x ^ 2)).
const POWER = (Object.entries(blocksStyle.notation) as [Id, Notation][]).filter(([id, n]) => n.fixity === "infix" && n.glyph === "^" && !LIBRARY.hidden.has(id)).map(([id]) => id);
// The other prefix glyphs but words, read as they print: √x and √(x + 1)
// (E249).
const PREFIX = [...glyphs("prefix")].filter(([g]) => g !== "−");
const namesDef = (v: unknown): boolean => !!v && typeof v === "object" && ((v as { tag?: unknown }).tag === DEF_VALUE || ((v as { fields?: unknown[] }).fields ?? []).some(namesDef));
// The names of several words, once per names (I279).
const wordy = new WeakMap<Names, string[]>();
const wordyNames = (names: Names): string[] => {
  let w = wordy.get(names);
  if (!w) wordy.set(names, (w = [...new Set(Object.values(names).filter((m) => m.includes(" ")))]));
  return w;
};

// What a text failed to read as, kept for the same program, names and
// scope: an operator chain is split at each of its operators in turn, and
// a part that doesn't read was read again for every split around it, so
// an unknown name at the end of `"a" ++ show(2.5) ++ "b" ++ … ++ nosuch`
// took 7 s with two shows and minutes with four (I341). Only refusals are
// kept: a reading holds fresh ids, which two places mustn't share.
const refused = new WeakMap<Code, WeakMap<Names, WeakMap<Map<string, Id>, Map<string, { error: string }>>>>();
function typedOut(text: string, code: Code, names: Names, scope: Map<string, Id>): Typed | { error: string } {
  let byNames = refused.get(code);
  if (!byNames) refused.set(code, (byNames = new WeakMap()));
  let byScope = byNames.get(names);
  if (!byScope) byNames.set(names, (byScope = new WeakMap()));
  let kept = byScope.get(scope);
  if (!kept) byScope.set(scope, (kept = new Map()));
  const known = kept.get(text);
  if (known) return known;
  const r = reading(text, code, names, scope);
  if ("error" in r) kept.set(text, r);
  return r;
}
function reading(text: string, code: Code, names: Names, scope: Map<string, Id>): Typed | { error: string } {
  // A library function named alone where several share the name, as
  // map(ns, as float64): read as a call of it, (x) => as float64(x), so
  // its meaning is chosen as a call's is, and written back as the name
  // alone (`eta`). It was the last one the library defines, Float32's,
  // which rounded every number through a Float32 (I571).
  const meanings = (id: Id): Typed | null => {
    // A builtin's from its type (I562: show alone was Float64's, so
    // map(xs, show) on a List Int was refused).
    const arity = (a: Id) => inputCount(code, a);
    const n = arity(id);
    if (!LIBRARY.code.nodes[id] || n < 1) return null;
    const alts = Object.keys(names).filter((a) => names[a] === names[id] && fromLibrary(a) && arity(a) === n && !(LIBRARY.code.nodes[a] as NodeOf<"variant"> | undefined)?.private);
    if (alts.length < 2) return null;
    const params = Array.from({ length: n }, (_, i) => ({ id: freshId(), name: `input ${i + 1}` }));
    return { params, body: { op: id, args: params.map((p) => ({ ref: p.id })), alts: [id, ...alts.filter((a) => a !== id)] }, eta: true };
  };
  const t = text.trim();
  // A name of several words alone, quoted as the view prints it: map(xs,
  // ‹rack row›) (I187), as ‹rack row›(r) already reads.
  const quoted = /^‹([^‹›()]+)›$/.exec(t);
  if (quoted) return typedOut(quoted[1], code, names, scope);
  const named = scope.get(t);
  // A library definition named as a case with no fields is the case, as
  // the view prints it: `unit` is the Unit value, not std's Choice `unit`
  // (I218 M8).
  // Not a library type's own arithmetic, where the one for every number
  // type has the name (I511: partially(multiply, 3) was Nat's multiply).
  const arith = (id: Id) => !!LIBRARY.code.nodes[id] && Object.keys(names).some((o) => o.startsWith("builtin.arith.") && names[o] === t);
  // A case of the program's own with no fields is that case, not a
  // library function of the name (I554: `[push(5), dup, add]` of a
  // program's own stack machine read add as the library's add).
  const ownCase = named && fromLibrary(named) ? Object.keys(names).find((id) => names[id] === t && !fromLibrary(id) && code.nodes[id]?.kind === "variant" && !(code.nodes[id] as NodeOf<"variant">).fields.length) : undefined;
  if (ownCase) return { value: { tag: ownCase, fields: [] } as Value };
  if (named && !arith(named)) {
    const v = LIBRARY.code.nodes[named]?.kind === "def" ? parseValue(t, code, names, false) : undefined;
    if (!v || "error" in v || namesDef(v.value)) return meanings(named) ?? { ref: named };
  }
  // A number with its unit, 9.81 m/s², as the view prints it (L252): the
  // word after it reads as a unit and names nothing in scope, so 2 m with
  // a variable m in scope is not a length.
  // I733: a unit with · in it (kg·m/s², J/mol·K) as the view prints it;
  // the · only between unit words, with no space around it.
  const united = /^(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s+([^\s()[\],"+\-−·×÷=<>]+(?:·[^\s()[\],"+\-−·×÷=<>]+)*)$/i.exec(t);
  if (united && !scope.has(united[2])) {
    const u = parseUnit(united[2]);
    if (u && Object.keys(u).length) return { value: Number(united[1]), float: true, unit: u };
  }
  // A name bound here is the binder, not a case of the same name read as
  // part of a value: `[after, before]` in a case whose fields are after
  // and before is those fields, not Order's (I218 M9).
  const bare = t.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  // A binder that is the last (or any) word of a longer name isn't named
  // where the longer name is: `comment line` with a parameter `line` is
  // the case (I279, GAPS round 17 D3).
  const word = (n: string) => new RegExp(`(?<![\\p{L}\\p{N}_'])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_'])`, "gu");
  const longer = (n: string) => [...new Set([...scope.keys(), ...wordyNames(names)])].filter((m) => m !== n && m.includes(" ") && word(n).test(m)).sort((a, b) => b.length - a.length);
  const shadows = [...scope].some(([n, id]) => {
    // (A name not in the text at all is looked for no further: I341, this
    // was most of each reading, its scope's every name a pattern.)
    if (!bare.includes(n) || code.defs.includes(id) || !word(n).test(bare)) return false;
    const rest = longer(n).reduce((x, m) => x.replace(word(m), " "), bare);
    return word(n).test(rest);
  });
  const r = shadows ? { error: "a binder" } as const : parseValue(text, code, names, false);
  // A value naming a definition (`[styles, …]`, `some(save name)`) is
  // read as the code it is, a reference: as a value it pointed at
  // nothing (E187).
  // A number is the number written, 1500.0 and 1e3 too, until something
  // says otherwise (L296, L299d): as float64(1500) says it's a Float64.
  // The library's case named as a definition of the program's own is that
  // definition's call: shown(p) of a program's own `shown` isn't std's
  // Shown case (I248). (A case of the program's own stays the case.)
  const own = (id: Id) => !fromLibrary(id) && !/^(std|builtin)\./.test(id);
  const shadowed = (v: unknown): boolean => !!v && typeof v === "object" && "tag" in v && ((!own((v as { tag: Id }).tag) && ((id) => !!id && code.nodes[id]?.kind === "def" && own(id))(scope.get(names[(v as { tag: Id }).tag] ?? ""))) as boolean || ((v as { fields?: unknown[] }).fields ?? []).some(shadowed));
  // A case named as an interface's operation is (Describe's describe(car(…))
  // is the operation called on a Car, I532): read as a call, where both
  // meanings are tried.
  let ops: Set<string> | undefined;
  const operated = (v: unknown): boolean => !!v && typeof v === "object" && "tag" in v && ((ops ??= new Set(Object.keys(names).filter((id) => isOperation(code, id)).map((id) => names[id]))).has(names[(v as { tag: Id }).tag]) || ((v as { fields?: unknown[] }).fields ?? []).some(operated));
  // I718: 1e400 was read as Infinity, which the view then wrote and
  // couldn't read back.
  if (!("error" in r) && typeof r.value === "number" && !Number.isFinite(r.value)) return { error: `${t} is past the largest number a Float64 holds, about 1.8e308` };
  if (!("error" in r) && !namesDef(r.value) && !shadowed(r.value) && !operated(r.value)) return { value: r.value };
  // What the text prints, read back (E178): a □ left to fill later, a
  // step name = value; rest, and a list of anything.
  if (t === "□") return { hole: true };
  // Steps in braces, { a; b }, as the blocks print them (E299).
  if (/^\{[\s\S]*\}$/.test(t) && topLevel(t.slice(1, -1), ";")) return typedOut(t.slice(1, -1).trim(), code, names, scope);
  // `() => put state(5); get state()` is one function, whose body is both
  // steps: a function that nothing names or calls would do nothing (I2048:
  // it was read so, and put state never ran).
  const steps = /^\([^()]*\)\s*(?:(?:→|->)\s*[^()=↦]+?\s*)?(?:=>|↦)/.test(t) ? [t] : topLevel(t, ";");
  // solve f(x = 3) for a, b as a step (LANGUAGE.md "Relations inside
  // programs"): the steps after it are its body, a and b in scope there
  // (I377, GAPS round 25 L5).
  const solved = solveOf(t, steps);
  if (solved) return solveRead(solved, code, names, scope);
  // A step with no name, write(a, x); write(b, y), is done for what it
  // does: its value is named _, read by nothing (E190), as E183 prints it.
  const step = steps && steps.length > 1 ? /^([\p{L}_][\p{L}\p{N}_' ]*?)\s*=(?![=>])\s*(\S[\s\S]*)$/u.exec(steps[0].trim()) ?? [steps[0], "_", steps[0]] : null;
  if (step && steps) {
    const be = typedOut(step[2], code, names, scope);
    if ("error" in be) return be;
    const id = freshId(), inner = step[1] === "_" ? scope : new Map(scope).set(step[1], id);
    const rest = typedOut(steps.slice(1).join(";"), code, names, inner);
    return "error" in rest ? rest : { let: { id, name: step[1] }, be, rest };
  }
  const items = /^\[[\s\S]*\]$/.test(t) ? topLevel(t.slice(1, -1)) : undefined;
  if (items) {
    const tail = items.length && /^\s*\.\./.test(items[items.length - 1]) ? items.pop()!.trim().slice(2) : undefined;
    // Written out, a list is one call of `list of` with an input per item
    // (L181): [a, b, c] is depth 1 however long it is. With a tail
    // ([a, ..rest]) it is still cons cells onto the tail.
    if (tail === undefined && items.length) {
      const parts = items.map((x) => typedOut(x, code, names, scope));
      const bad = parts.find((x) => "error" in x);
      return bad ?? { op: S.listOf, args: parts as Typed[] };
    }
    let list: Typed | { error: string } = tail !== undefined ? typedOut(tail, code, names, scope) : { value: { tag: NIL, fields: [] } as Value };
    for (const x of items.reverse()) {
      if ("error" in list) break;
      const item = typedOut(x, code, names, scope);
      list = "error" in item ? item : { op: CONS, args: [item, list] };
    }
    return list;
  }
  // => binds loosest: (x) => x + 1 is a function of x, not (x) => x, plus 1.
  // LANGUAGE.md's and the library's (x) ↦ x + 1 is the same (I280).
  // A function's input named without parentheses (I537: x => x + 1 was
  // said "nothing is named x here").
  const unwrapped = /^([\p{L}_][\p{L}\p{N}_']*)\s*(?:=>|↦)\s*(\S[\s\S]*)$/u.exec(t);
  if (unwrapped) return { error: `a function's inputs go in parentheses: (${unwrapped[1]}) => ${unwrapped[2]}` };
  const fn = /^\(([^()]*)\)\s*(?:(?:→|->)\s*([^()=↦]+?)\s*)?(?:=>|↦)\s*(\S[\s\S]*)$/.exec(t);
  if (fn) {
    const list = (x: string) => (x.trim() ? x.split(",").map((w) => w.trim()) : []);
    const words = list(fn[1]), outs = list(fn[2] ?? "");
    const ok = (w: string) => /^[^\s()[\],"=<>]+( [^\s()[\],"=<>]+)*$/u.test(w);
    // An input written with its type (I555: (w: Text) => … was said
    // "nothing is named w here"): its type comes from where it's used.
    const typed = words.map((w) => /^([^\s:()]+(?: [^\s:()]+)*)\s*:\s*\S/.exec(w));
    if (typed.some(Boolean)) return { error: `a function's inputs are written without types: (${words.map((w, i) => typed[i]?.[1] ?? w).join(", ")}) => ${fn[3]}` };
    if (words.every(ok) && outs.every(ok) && new Set(words).size === words.length && new Set(outs).size === outs.length && outs.length <= TUPLE_MAX) {
      const params = words.map((name) => ({ id: freshId(), name }));
      const inner = new Map(scope);
      for (const p of params) inner.set(p.name, p.id);
      // Its parts written out, e1, e2, are the tuple it gives.
      const parts = outs.length > 1 ? topLevel(fn[3]) : undefined;
      const each = parts?.length === outs.length ? parts.map((x) => typedOut(x, code, names, inner)) : null;
      const body: Typed | { error: string } = each ? (each.find((x) => "error" in x) ?? { op: tupleVariant(outs.length), args: each as Typed[] }) : typedOut(fn[3], code, names, inner);
      if ("error" in body) return body;
      return outs.length ? { params, body, results: outs.map((name) => ({ id: freshId(), name })) } : { params, body };
    }
  }
  // A relation written where it is used (L225e, E252), as render.ts prints
  // one: (s, d) → a, b = s = a + b and d = a − b. Its results are among its
  // inputs, every one in scope in the condition, which is its body; the
  // first = after the results starts it, since a result's name has none.
  const rel = /^\(([^()]*)\)\s*(?:→|->)\s*([^()=]+?)\s*=(?!>)\s*(\S[\s\S]*)$/.exec(t);
  if (rel) {
    const list = (x: string) => (x.trim() ? x.split(",").map((w) => w.trim()) : []);
    const words = list(rel[1]), outs = list(rel[2]);
    const ok = (w: string) => /^[^\s()[\],"=<>]+( [^\s()[\],"=<>]+)*$/u.test(w);
    const all = [...words, ...outs];
    if (outs.length && all.every(ok) && new Set(all).size === all.length) {
      const ins = words.map((name) => ({ id: freshId(), name })), results = outs.map((name) => ({ id: freshId(), name }));
      const inner = new Map(scope);
      for (const p of [...ins, ...results]) inner.set(p.name, p.id);
      const body = typedOut(rel[3], code, names, inner);
      if ("error" in body) return body;
      return { params: [...ins, ...results], body, results };
    }
  }
  // if c then a else b, as the blocks print a match on a Bool (BACKLOG
  // I114): one fill, not a step and a split.
  const branches = ifParts(t);
  if (branches) {
    const [c, a, b] = branches.map((x) => typedOut(x, code, names, scope));
    for (const x of [c, a, b]) if ("error" in x) return x;
    return { cond: c as Typed, then: a as Typed, else: b as Typed };
  }
  let inner: { error: string } | undefined;
  for (const level of OPS) {
    let depth = 0, quoted = false;
    for (let i = t.length - 1; i > 0; i--) {
      const c = t[i];
      if (c === '"' && !escapedAt(t, i)) quoted = !quoted;
      if (quoted) continue;
      if (")]".includes(c)) depth++;
      else if ("([".includes(c)) depth--;
      const word = (sym: string) => !/^\p{L}/u.test(sym) || (/\s/.test(t[i - sym.length] ?? "") && /\s/.test(t[i + 1] ?? ""));
      const op = depth === 0 ? level.find(([sym]) => t.slice(i - sym.length + 1, i + 1) === sym && word(sym)) : undefined;
      if (!op) continue;
      const left = t.slice(0, i - op[0].length + 1).trimEnd();
      // A left side ending in an operator (`a * -b`'s `*`) isn't split
      // here; a word operator only as a word: `b.anchor + x`'s left side
      // ends in "or", but in a name (I258).
      if (!left || OPS.flat().some(([sym]) => left.endsWith(sym) && (!/^\p{L}/u.test(sym) || left.length === sym.length || !/[\p{L}\p{N}_'.′]/u.test(left[left.length - sym.length - 1])))) continue;
      const a = typedOut(left, code, names, scope), b = typedOut(t.slice(i + 1), code, names, scope);
      const alts = op[1].filter((id) => code.nodes[id]);
      if (!("error" in a) && !("error" in b) && alts.length) return UNEQUAL.includes(op[0]) ? { op: S.not, args: [{ op: alts[0], args: [a, b], alts }] } : { op: alts[0], args: [a, b], alts, glyph: true };
      // What's wrong in an operand says more than a position in the whole.
      inner ??= [a, b].find((x): x is { error: string } => "error" in x && !/ at \d+$/.test(x.error));
    }
  }
  const neg = /^[-−]\s*(.+)$/s.exec(t);
  if (neg) {
    const a = typedOut(neg[1], code, names, scope);
    const alts = NEGATE.filter((id) => code.nodes[id]);
    if (!("error" in a) && alts.length) return { op: alts[0], args: [a], alts };
    // I1119: -y with no y said "expected a value: “-y” isn't read".
    if ("error" in a && !/ at \d+$/.test(a.error)) inner ??= a;
  }
  {
    let depth = 0, quoted = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (c === '"' && !escapedAt(t, i)) quoted = !quoted;
      if (quoted) continue;
      if ("([".includes(c)) depth++;
      else if (")]".includes(c)) depth--;
      if (c !== "^" || depth !== 0) continue;
      const left = t.slice(0, i).trim(), right = t.slice(i + 1).trim();
      if (!left || !right) break;
      const a = typedOut(left, code, names, scope), b = typedOut(right, code, names, scope);
      const alts = POWER.filter((id) => code.nodes[id]);
      if (!("error" in a) && !("error" in b) && alts.length) {
        // A whole number written as the exponent is the one power of every
        // number type, exact in the base's own (Ersagun 2026-12-01, L299o):
        // 0.1 ^ 2 is 0.01, 2 ^ 100 an Int. Any other is Float64's, a
        // negative one too (2 ^ −1 is 0.5, where an Int's has no answer).
        // An Int's power has no answer there, so a negative one written
        // never reads as it, inside show(...) or beside a new name too.
        // I1120: and a sum or product of them, 2 ^ (3 + 2), is one too: it
        // was refused, "reads as an Int or as a Float64".
        const wholeOf = (x: Typed): boolean => "value" in x ? typeof x.value === "number" && Number.isInteger(x.value) && x.value >= 0 && !x.unit && !x.float
          : "op" in x && x.args.length === 2 && (x.op === WHOLE_POWER || ["+", "·"].includes((blocksStyle.notation as Record<Id, Notation>)[x.op]?.glyph ?? "")) && x.args.every(wholeOf);
        const whole = wholeOf(b);
        const negated = "op" in b && NEGATE.includes(b.op) && b.args.length === 1 ? b.args[0] : null;
        const negative = "value" in b ? typeof b.value === "number" && b.value < 0 : !!negated && "value" in negated && typeof negated.value === "number" && negated.value > 0;
        const ranked = whole && alts.includes(WHOLE_POWER) ? [WHOLE_POWER, ...alts.filter((id) => id !== WHOLE_POWER)] : alts.filter((id) => id !== WHOLE_POWER && !(negative && id === "builtin.int.power"));
        return { op: ranked[0], args: [a, b], alts: ranked, ...(whole ? { glyph: true as const } : {}) };
      }
      inner ??= [a, b].find((x): x is { error: string } => "error" in x && !/ at \d+$/.test(x.error));
      break;
    }
  }
  for (const [glyph, g] of PREFIX) {
    if (!t.startsWith(glyph) || t.length === glyph.length) continue;
    const a = typedOut(t.slice(glyph.length), code, names, scope);
    const alts = g.ids.filter((id) => code.nodes[id]);
    if (!("error" in a) && alts.length) return { op: alts[0], args: [a], alts };
  }
  // A function written out and called where it is, ((t) => t · 2)(x), is
  // what a let is (E249): its inputs are steps named for them, given what
  // the call gives, then its body.
  const applied = t.startsWith("(") ? closing(t, 0) : -1;
  if (applied > 0 && applied < t.length - 1 && /^\s*\(/.test(t.slice(applied + 1)) && t.endsWith(")")) {
    const fn = typedOut(t.slice(1, applied), code, names, scope);
    const at = applied + 1 + t.slice(applied + 1).indexOf("(");
    const given = closing(t, at) === t.length - 1 ? topLevel(t.slice(at + 1, -1)) : undefined;
    if (!("error" in fn) && "params" in fn && !fn.results && given && given.length === fn.params.length) {
      const args = given.map((x) => typedOut(x, code, names, scope));
      const bad = args.find((x) => "error" in x);
      if (bad) return bad;
      return fn.params.reduceRight<Typed>((rest, p, i) => ({ let: p, be: args[i] as Typed, rest }), fn.body);
    }
  }
  // I1117: a wrong name inside one pair of brackets, (s = 4; nosuch(s)),
  // says so: it was "expected a value: “(s” isn't read".
  if (t.startsWith("(") && t.endsWith(")")) { const inner = typedOut(t.slice(1, -1), code, names, scope); if (!("error" in inner) || (closing(t, 0) === t.length - 1 && topLevel(t.slice(1, -1))?.length === 1)) return inner; }
  // A tuple as the view prints one, (a, b), is tuple(a, b) (I280, GAPS
  // round 17 D4): its parts written out between one pair of brackets.
  const together = t.startsWith("(") && closing(t, 0) === t.length - 1 ? topLevel(t.slice(1, -1)) : undefined;
  if (together && together.length >= 2 && together.length <= TUPLE_MAX) {
    const parts = together.map((x) => typedOut(x, code, names, scope));
    return parts.find((x) => "error" in x) ?? { op: tupleVariant(together.length), args: parts as Typed[] };
  }
  // A call of what a call gives, derivative(f)(x) as the Guide writes it
  // (I250): the last brackets' inputs given to what comes before them,
  // when that ends in brackets of its own.
  const opening = t.endsWith(")") ? openingOf(t, t.length - 1) : -1;
  if (opening > 0 && t.slice(0, opening).trimEnd().endsWith(")")) {
    const given = topLevel(t.slice(opening + 1, -1));
    const head = typedOut(t.slice(0, opening), code, names, scope);
    // A head that names nothing says so (I531: h(1)(2) was said as "no
    // case named h: “(1)(2)” isn't read").
    if (given && "error" in head && /^there's no function named /.test(head.error)) return head;
    if (given && !("error" in head)) {
      const args = given.map((x) => typedOut(x, code, names, scope));
      const bad = args.find((x) => "error" in x);
      if (bad) return bad;
      return { apply: head, args: args as Typed[] };
    }
  }
  // `not b` and `not o.paid` when no name starts the text so (a
  // definition `not done` is called as itself): not of the rest,
  // as `not in order(ps)` is (I260, I470). Before the field read, so
  // `not o.paid` is not of o.paid, not paid of not o.
  const negated = /^not\s+([^\s(][\s\S]*)$/.exec(t);
  const notNamed = (n: string) => n.startsWith("not ") && t.startsWith(n) && !/^[\p{L}\p{N}_']/u.test(t.slice(n.length));
  if (negated && ![...scope.keys(), ...Object.values(names)].some(notNamed)) { const r = typedOut(`not (${negated[1]})`, code, names, scope); if (!("error" in r)) return r; }
  // A field read as the blocks print it, board.columns: the field's
  // projection called on what's before the dot (BACKLOG I113). The last dot
  // outside brackets and text, so a.b.c is (a.b).c.
  const dot = lastDot(t);
  if (dot > 0) {
    const field = t.slice(dot + 1).trim().replace(/^‹(.*)›$/, "$1");
    const alts = Object.keys(names).filter((id) => names[id] === field && code.nodes[id]?.kind === "field");
    const of = typedOut(t.slice(0, dot), code, names, scope);
    if (alts.length && !("error" in of)) return { op: alts[0], args: [of], alts };
    // results.drift: a tuple's part by the result port it came out of (I131).
    const part = !("error" in of) && "ref" in of ? partNamed(code, names, of.ref, field) : null;
    if (part) return { op: part, args: [of as Typed] };
  }
  // A name may be several words, as fraction(3), or quoted as the blocks
  // draw it, ‹show numbers›(x).
  const call = /^‹?([^()[\],"‹›]+?)›?\s*\((.*)\)$/s.exec(t);
  const parts = call ? topLevel(call[2]) : undefined;
  if (call && parts) {
    call[1] = call[1].trim();
    const named = scope.get(call[1]);
    // Out of scope, a binder or a field isn't something to call, except an
    // interface's operation: double(x) (BACKLOG E139). An operation comes
    // before a constructor of the same name, as the palette offers it.
    const callable = (id: Id) => !["binder", "field"].includes(code.nodes[id]?.kind) || isOperation(code, id);
    // I1135: a field read off a tall value is printed by views as a call,
    // second(\n  tuple(…)\n), and that didn't read back ("there's no
    // function named second"): it is the field read it was printed from.
    // A function of the name that takes another count (first(search, else))
    // isn't meant either when what's given is a tuple written out.
    const tupled = /^\s*(?:tuple\s*)?\(/.test(parts[0] ?? "") && (topLevel(parts[0].trim().replace(/^tuple\s*\(/, "(").slice(1, -1))?.length ?? 0) > 1;
    // Only a tuple's part or a field of the program's own types: head(xs)
    // or size(t) of a library type's field is told as a function's name.
    const ownField = Object.keys(names).some((id) => names[id] === call[1] && code.nodes[id]?.kind === "field" && (tupled || !fromLibrary(id)));
    if (parts.length === 1 && !named && ownField && Object.keys(names).every((id) => names[id] !== call[1] || !callable(id) || (tupled && code.nodes[id]?.kind !== "variant" && inputCount(code, id) > 1))) return typedOut(`(${parts[0]}).${call[1]}`, code, names, scope);
    // A case the library keeps private is never one of a program's
    // meanings (E220: clinic's ratio(a, b) was read as Rational's ratio);
    // the program's own come first (fromLibrary, leaveOpen).
    const alts = offered([...new Set([...(named ? [named] : []), ...Object.keys(names).filter((id) => names[id] === call[1] && callable(id))])]
      .filter((id) => !(fromLibrary(id) && (code.nodes[id] as NodeOf<"variant"> | undefined)?.private)))
      .sort((x, y) => +fromLibrary(x) - +fromLibrary(y) || +isOperation(code, y) - +isOperation(code, x));
    // A use as the view prints a definition run another way, its ports
    // named: greet(result = greeting) (I377, GAPS round 25 L5). Read so
    // when a part says `result =`, or every part names a port of the
    // function and none is a name in scope (then `x = 3` is a comparison).
    const use = alts.length ? usedAs(code, names, alts[0], parts, scope) : null;
    if (use) {
      const args = use.map(([, x]) => typedOut(x, code, names, scope));
      const bad = args.find((a) => "error" in a);
      if (bad) return bad;
      return { use: alts[0], ports: use.map(([k]) => k), args: args as Typed[] };
    }
    // A word the notation prints before an input, first(x, else y), is
    // read past (E178).
    const words = alts.flatMap((id) => (blocksStyle.notation as Record<Id, Notation>)[id]?.words ?? []);
    const args = parts.map((a, i) => { const w = words.length ? alts.map((id) => (blocksStyle.notation as Record<Id, Notation>)[id]?.words?.[i]).find((w) => w && new RegExp(`^\\s*${w}\\s`).test(a)) : undefined; return typedOut(w ? a.trim().slice(w.length) : a, code, names, scope); });
    // A default written into a call that takes none, minimum(xs, else 0):
    // it was "nothing is named else 0 here". The default goes in first
    // around a call that may have no answer (I551).
    const stray = alts.length ? parts.findIndex((a, i) => /^\s*else\s/.test(a) && !alts.some((id) => (blocksStyle.notation as Record<Id, Notation>)[id]?.words?.[i] === "else")) : -1;
    if (stray === parts.length - 1 && stray > 0) return { error: `${call[1]} takes no default (${parts[stray].trim()}): else goes in first(…, else …), around a call that may have no answer` };
    // sum(1, 2, 3) is sum([1, 2, 3]) when sum is a definition of one
    // input and nothing of that name takes as many as are written (E166b):
    // a shorthand to type; the text prints it with its brackets (E221).
    const one = (id: Id) => { const d = code.nodes[id]; const b = d?.kind === "def" && d.body ? code.nodes[d.body] : null; return b?.kind === "lambda" ? b.params.length : -1; };
    if (alts.length && args.length > 1 && args.every((a) => !("error" in a)) && alts.every((id) => one(id) === 1)) {
      return { op: alts[0], args: [{ op: S.listOf, args: args as Typed[] }], alts, listed: true };
    }
    // as float64(0.5), the library's, of a number written: that number as
    // a Float64, as the text prints one (L299d). Read as the call, the
    // decimal fits Float32's as float64 too, which was read first
    // (0.100000001).
    const written = args.length === 1 && "value" in args[0] && typeof args[0].value === "number" && !args[0].unit ? args[0].value : null;
    if (call[1] === "as float64" && written !== null && alts.length && fromLibrary(alts[0])) return { value: written, float: true };
    if (alts.length && args.every((a) => !("error" in a))) return { op: alts[0], args: args as Typed[], alts };
    // What's wrong, not where (BACKLOG I115): the name, or what's wrong
    // inside its inputs.
    // An operator expression whose last operand is a call reaches here
    // whole (a + nosuch(b)): the operand's own error says more (E174).
    if (!alts.length && inner) return inner;
    // `not in order(ps)` when nothing is named `not in order`: not of the
    // call, as `not (in order(ps))` (I260, round 16's M1). The word joined
    // the name, as a name's words do.
    const notted = /^not\s+(\S[\s\S]*)$/.exec(call[1]);
    if (!alts.length && notted) { const r = typedOut(`not (${notted[1]}(${call[2]}))`, code, names, scope); if (!("error" in r)) return r; }
    // A case the library keeps private says how to build its type (I533:
    // map of(…) was told "did you mean wav of?").
    const kept = !alts.length ? Object.keys(SMART).find((id) => names[id] === call[1] && code.nodes[id]) : undefined;
    const owner = kept && nodesOfKindIn(code.nodes, "typedef").find((n) => n.kind === "typedef" && n.variants.includes(kept))?.id;
    const type = owner ? names[owner] ?? names[owner.replace(/\.type$/, "")] ?? "value" : "value";
    if (kept) return { error: `${call[1]} is private to the library, which keeps ${type}'s rule: build a ${type} with the library's functions (${SMART[kept]})` };
    // An effect's going on is named by the arm that answers it (I531).
    // A fold walks a type's cases; it isn't a function (I536: fold was
    // said to be near folder).
    // The last item (I701: last(xs) said only that there's no function
    // named last).
    if (!alts.length && /^(?:[\p{L}_][\p{L}\p{N}_' ]*\.)?last$/u.test(call[1])) return { error: `there's no function named ${call[1]}: the last item is item at(reverse(${/\./.test(call[1]) ? call[1].slice(0, call[1].lastIndexOf(".")) : call[2].trim() || "xs"}), 0, stand-in)` };
    // I739: as list(s) on a Set was asked whether as int was meant.
    if (!alts.length && /^(as list|to list|list|as array|to array|toList|to_list|tolist|to_a)$/.test(call[1]) && topLevel(call[2])?.length === 1) return { error: `there's no function named ${call[1]}: a set's items as a list are items of(${call[2].trim()}), a map's entries of(${call[2].trim()})` };
    // I1111: trim(x) was asked "did you mean trig?", x.trim() told trim(x).
    if (!alts.length && /^(?:[\p{L}_][\p{L}\p{N}_' ]*\.)?(trim|strip|lstrip|rstrip|trimStart|trimEnd|trim_start|trim_end|chomp|trimmed|stripped)$/u.test(call[1])) return { error: `there's no function named ${call[1]}: the library has none that cuts the spaces off a text` };
    // I1115: even(x) was asked "did you mean event?": the library has no
    // even or odd, and a number is even when its remainder by 2 is 0.
    const parity = !alts.length ? /^(?:([\p{L}_][\p{L}\p{N}_' ]*)\.)?(?:is[ _]?)?(even|odd|Even|Odd)p?$/u.exec(call[1]) : null;
    const parityOf = parity && (parity[1]?.trim() || (topLevel(call[2])?.length === 1 ? call[2].trim() : ""));
    if (parity && parityOf && !(parity[1] && call[2].trim())) return { error: `there's no function named ${call[1]}: a number is ${parity[2].toLowerCase()} when remainder(${parityOf}, 2) ${/even/i.test(parity[2]) ? "=" : "≠"} 0` };
    // I1103: isNaN(x) said only that there's no function named isNaN.
    if (!alts.length && /^(?:[\p{L}_][\p{L}\p{N}_' ]*\.)?(isNaN|isnan|is_nan|isFinite|isfinite|is_finite|isInfinite|isinf|is_infinite)$/u.test(call[1])) return { error: `there's no function named ${call[1]}: a Float64 is always finite: there's no not-a-number or infinity to check; a bound with no end is an Extended` };
    if (!alts.length && /^(?:[\p{L}_][\p{L}\p{N}_' ]*\.)?(fold|foldl|foldr|reduce|inject)$/u.test(call[1])) return { error: `there's no function named ${call[1]}: a fold is written over a type's cases, in the case analysis rows (fold xs · a type); sum(xs) adds a list up` };
    // A method call: the function is called on the value (I538:
    // t.upper() said only that there's no function named t.upper).
    // I1101: not xs.isEmpty() was told "a list is empty when not xs = []",
    // -xs.sum() "no function named -xs.sum": the not or minus is the
    // method call's, not its value's.
    const prefixed = !alts.length ? /^(?:not\s+|[-−]\s*)([\p{L}_][\p{L}\p{N}_' ]*\.[\p{L}_][\p{L}\p{N}_' ]*)$/u.exec(call[1]) : null;
    if (prefixed) call[1] = prefixed[1];
    const method = !alts.length ? /^([\p{L}_][\p{L}\p{N}_' ]*)\.([\p{L}_][\p{L}\p{N}_' ]*)$/u.exec(call[1]) : null;
    const fnNames = method && Object.keys(names).filter((id) => { const k = code.nodes[id]?.kind; return (k === "def" || k === "builtin" || isOperation(code, id)) && !LIBRARY.hidden.has(id); }).map((id) => names[id]);
    // I1106: xs.count(1) was told count(xs, 1), and count counts a
    // search's answers.
    if (method && method[2] === "count") {
      const [xs, arg] = [method[1].trim(), call[2].trim()];
      const how = !arg ? `the number of items is length(${xs})` : /^"/.test(arg) ? `how many times a text holds a part is length(find(${xs}, ${arg}))` : /=>|↦/.test(arg) ? `how many items pass is length(keep(${xs}, ${arg}))` : `how many items are ${arg} is length(keep(${xs}, (y) => y = ${arg}))`;
      return { error: `there's no function named ${call[1]}: ${how}` };
    }
    // I1114: m.set("a", 1) was told set(m, "a", 1), and set changes a
    // record's field: a map's key is given a value with put.
    if (method && method[2] === "set" && topLevel(call[2])?.length === 2) return { error: `there's no function named ${call[1]}: a map with a key's value given is put(${method[1].trim()}, ${call[2].trim()})` };
    // I902: k.first() was told first(k), the Choice's default.
    if (method && /^(first|head)$/.test(method[2]) && !call[2].trim()) return { error: `there's no function named ${call[1]}: the first item is item at(${method[1]}, 0, stand-in)` };
    // I906: k.charAt(1) and k.charCodeAt(0) were told charAt(k, 1), which
    // nothing is named; a text's character is a slice of one.
    const charPart = method && /^(charAt|charCodeAt|codePointAt)$/.test(method[2]) && topLevel(call[2])?.length === 1 ? `slice(${method[1]}, ${call[2].trim()}, ${/^\d+$/.test(call[2].trim()) ? +call[2].trim() + 1 : `${call[2].trim()} + 1`})` : undefined;
    if (charPart) return { error: `there's no function named ${call[1]}: ${method![2] === "charAt" ? `a text's character is ${charPart}` : `a character's number is character code(${charPart})`}` };
    // I905: an Option's value taken (k.unwrap(), k.getOrElse(0)) was told
    // unwrap(k), which nothing is named.
    if (method && /^(unwrap|unwrapOr|unwrap_or|getOrElse|get_or_else|orElse|or_else|expect)$/.test(method[2])) return { error: `there's no function named ${call[1]}: a value that may be missing is an Option, and first(value of(${method[1]}), else ${call[2].trim() && !/^expect$/.test(method[2]) ? call[2].trim() : "d"}) gives a default` };
    if (method && /^(is ?empty|isEmpty|empty)$/.test(method[2])) return { error: `there's no function named ${call[1]}: a list is empty when ${method[1]} = []` };
    // I728: xs.pop(), xs.clear() and xs.copy() were told pop(xs), which
    // nothing is named; a list is never changed in place.
    // I747: x.toString() read Object's own toString here and crashed,
    // "inPlace.startsWith is not a function"; own keys only.
    const inPlace = method && !call[2].trim() ? ownKey({ pop: `its last item is item at(reverse(${method[1]}), 0, stand-in), the rest take(${method[1]}, length(${method[1]}) − 1)`, clear: "an empty one is []", copy: `so ${method[1]} needs no copy`, clone: `so ${method[1]} needs no copy` }, method[2]) : undefined;
    if (inPlace) return { error: `there's no function named ${call[1]}: a list is never changed in place${inPlace.startsWith("so") ? ", " : ": "}${inPlace}` };
    // I731: xs.sort((a, b) => a - b) was told sort(xs, …), which takes one
    // input; xs.slice(1) slice(xs, 1), which takes three; Array.from(xs)
    // from(Array, xs).
    if (method && method[2] === "sort" && /=>|↦/.test(call[2])) return { error: `there's no function named ${call[1]}: sort(${method[1]}) puts numbers in order by value, and sort with(${method[1]}, (a, b) => compare(b, a)) takes a function giving an Order` };
    if (method && /^(slice|substring|substr)$/.test(method[2]) && topLevel(call[2])?.length === 1) return { error: `there's no function named ${call[1]}: ${method[2] === "slice" ? `a list's items from ${call[2].trim()} on are drop(${method[1]}, ${call[2].trim()}), ` : ""}a text's characters from ${call[2].trim()} on are slice(${method[1]}, ${call[2].trim()}, length(${method[1]}))` };
    if (method && /^(Array|List)$/.test(method[1]) && /^(from|of)$/.test(method[2])) return { error: `there's no function named ${call[1]}: ${method[2] === "of" ? `a list is written [${call[2].trim()}]` : `a list needs no making: ${call[2].trim()} is used as it is`}` };
    // I730: xs.at(-1) was told item at(xs, -1).
    if (method && /^(at|get|nth)$/.test(method[2]) && /^\s*[-−]\s*1\s*$/.test(call[2])) return { error: `there's no function named ${call[1]}: the last item is item at(reverse(${method[1]}), 0, stand-in)` };
    // I725: k.isNotEmpty() and k.getOrDefault(1, 0) were told isNotEmpty(k),
    // which nothing is named.
    if (method && /^(isNotEmpty|is_not_empty|nonEmpty|notEmpty)$/.test(method[2])) return { error: `there's no function named ${call[1]}: a list has items when ${method[1]} ≠ []` };
    const fallback = method && /^(getOrDefault|get_or_default|getOrElse|get)$/.test(method[2]) ? topLevel(call[2]) : undefined;
    if (fallback?.length === 2) return { error: `there's no function named ${call[1]}: a key's value with a default is first(value at(${method![1]}, ${fallback[0].trim()}), else ${fallback[1].trim()})` };
    // Named as Ters names it (I701: xs.indexOf(1) was told indexOf(xs, 1),
    // which nothing has).
    // A module's function, as other languages qualify one (I703:
    // Math.max(1, 2) was told maximum(Math, 1, 2), console.log(1) log(console, 1)).
    if (!alts.length && /^(console\.log|System\.out\.print(ln)?|fmt\.Print(ln)?)$/.test(call[1])) return { error: `there's no function named ${call[1]}: Ters's is print(show(x))` };
    if (method && !scope.has(method[1]) && !Object.values(names).includes(method[1])) {
      const fn = tersName(method[2], fnNames!, call[2]);
      return { error: fnNames!.includes(fn) ? `there's no function named ${call[1]}: Ters's is ${fn}(${hintArgs(fn, call[2])})` : `there's no function named ${call[1]}${closest(method[2], fnNames!, scope)}` };
    }
    // I900: a name nothing has (k.trim() was told trim(k) alone) is said so.
    if (method) { const fn = tersName(method[2], fnNames!, call[2]), near = fnNames!.includes(fn) ? "" : closest(method[2], fnNames!, scope); return { error: `there's no function named ${call[1]}: a function is called on the value, as in ${fn}(${[method[1], hintArgs(fn, call[2])].filter(Boolean).join(", ")})${near || (fnNames!.includes(fn) ? "" : `, though nothing is named ${fn}`)}` }; }
    // A test for empty is a comparison (I548: is empty(xs) said only that
    // there's no function named is empty).
    if (!alts.length && /^(is ?empty|isEmpty|empty)$/.test(call[1])) return { error: `there's no function named ${call[1]}: a list is empty when ${call[2].trim() || "xs"} = []` };
    if (!alts.length && call[1] === "resume") return { error: "there's no function named resume: a handler's arm names what goes on, as in ask(q) with rest → rest(answer)" };
    if (!alts.length && TWO_INPUTS[call[1]] && topLevel(call[2])?.length === 2) return { error: `there's no function named ${call[1]}: the ${TWO_INPUTS[call[1]]} of two is ${TWO_INPUTS[call[1]]}(${call[2].trim()}); ${call[1]}imum(xs) is a list's` };
    const side = !alts.length ? juxtaposed(call[1], code, names, call[2].trim()) : undefined;
    if (side) return { error: `there's no function named ${call[1]}: a function's inputs go in parentheses, as in ${side}` };
    if (!alts.length) return { error: `there's no function named ${call[1]}${closest(call[1], [...scope.keys(), ...Object.keys(names).filter((id) => { const k = code.nodes[id]?.kind; return (k === "def" || k === "builtin" || k === "variant" || isOperation(code, id)) && !LIBRARY.hidden.has(id) && !(fromLibrary(id) && (code.nodes[id] as NodeOf<"variant">).private); }).map((id) => names[id])], scope)}` };
    return args.find((a) => "error" in a) as { error: string };
  }
  if (dot > 0) {
    // I1100: xs.sum() + 1 said "there's no field named sum() + 1": a
    // method call before an operator is told as the call alone.
    const whole = t.slice(dot + 1).trim(), opened = /^[\p{L}_][\p{L}\p{N}_' ]*\s*\(/u.exec(whole);
    const shut = opened ? inside(whole, opened[0].slice(0, -1).trim()) : undefined;
    const after = shut !== undefined ? whole.slice(opened![0].length + shut.length + 1) : "";
    const field = shut !== undefined && /^\s*(?:\+\+|[-+*/^<>=≤≥≠·−]|and\b|or\b)/u.test(after) ? whole.slice(0, whole.length - after.length) : whole;
    // A field read followed by what isn't read (a.id <> b): say what's
    // left over, not that the whole rest is no field's name (E191).
    const fields = new Set(Object.keys(names).filter((id) => code.nodes[id]?.kind === "field").map((id) => names[id]));
    const known = [...fields].filter((f) => field.startsWith(f) && /^\s+\S/.test(field.slice(f.length))).sort((a, b) => b.length - a.length)[0];
    // I1109: xs.head + 1 with no xs said "after .head, “+ 1” isn't read: no
    // operator starts it": an operator does, and the value is what isn't read.
    if (!fields.has(field) && known && /^\s*(?:\+\+|[-+*/^<>=≤≥≠·−]|and\b|or\b)/u.test(field.slice(known.length))) {
      const read = listHinted(typedOut(t.slice(0, dot), code, names, scope), known, operandBefore(t.slice(0, dot)));
      if ("error" in read) return read;
      // I1126: (1, 2).second + nosuch(1) said the same: the value after
      // the operator is what isn't read, and its own reason is told.
      const op = /^\s*(?:\+\+|[-+*/^<>=≤≥≠·−]=?|and\b|or\b)\s*/u.exec(field.slice(known.length))!;
      const right = typedOut(field.slice(known.length + op[0].length), code, names, scope);
      if ("error" in right) return right;
    }
    if (!fields.has(field) && known) return { error: `after .${known}, “${field.slice(known.length).trim()}” isn't read: no operator starts it` };
    // A method call on a written value: the function is called on it
    // (I547: "abc".upper() said "there's no field named upper(); did you
    // mean uppers?"; on a name, xs.map(f) was told map(xs, f) by I538).
    const method = /^([\p{L}_][\p{L}\p{N}_' ]*)\s*\(([\s\S]*)\)$/u.exec(field);
    const obj = operandBefore(t.slice(0, dot));
    // Or on a call's value (I706: sort(xs).reverse() said "there's no
    // field named reverse()").
    const called = /^[\p{L}_][\p{L}\p{N}_' ]*(\([\s\S]*\))$/u.exec(obj);
    const fnNames = method && Object.keys(names).filter((id) => { const k = code.nodes[id]?.kind; return (k === "def" || k === "builtin" || isOperation(code, id)) && !LIBRARY.hidden.has(id); }).map((id) => names[id]);
    // Or on a method call's value, each call in the chain told in turn
    // (I713: xs.map(f).filter(g) said "there's no field named filter(g)").
    const chain = method ? unchained(obj, fnNames!) : undefined;
    if (method && /^(fold|foldl|foldr|reduce|inject)$/.test(method[1])) return { error: `there's no field named ${method[1]}: a fold is written over a type's cases, in the case analysis rows (fold xs · a type); sum(xs) adds a list up` };
    if (method && (chain || ungrouped(obj) !== obj || (called && ungrouped(called[1]) !== called[1]) || /^("(?:[^"\\]|\\.)*"|\[[\s\S]*\]|[\p{L}\p{N}_'. ]+)$/u.test(obj))) {
      // I1112: ", ".join(xs) was told join all(", ", xs): Python's separator
      // is the value the method is called on, and join all takes it last.
      if (method[1] === "join" && /^"(?:[^"\\]|\\.)*"$/.test(obj.trim()) && method[2].trim()) return { error: `there's no field named join: texts are joined with join all(${method[2].trim()}, ${obj.trim()})` };
      const fn = tersName(method[1], fnNames!, method[2]), near = fnNames!.includes(fn) ? "" : closest(method[1], fnNames!, scope);
      // As I900 for a name: one nothing has ("ab".trim()) is said so.
      return { error: `there's no field named ${method[1]}: a function is called on the value, as in ${fn}(${[chain ?? ungrouped(obj), hintArgs(fn, method[2])].filter(Boolean).join(", ")})${near || (fnNames!.includes(fn) ? "" : `, though nothing is named ${fn}`)}` };
    }
    if (!Object.keys(names).some((id) => names[id] === field && code.nodes[id]?.kind === "field")) {
      // The name before an operator, not the rest of the text with it (I711:
      // xs.length > 0 said there's no field named length > 0).
      const word = /^([\p{L}_][\p{L}\p{N}_' ]*?)\s*(?:\+\+|[-+*/^<>=≤≥≠·−]|\band\b|\bor\b)/u.exec(field)?.[1] ?? field;
      // I745: sum(xs) / xs.length was told length(sum(xs) / xs): the value
      // the field is read off is the operand just before the dot.
      const recv = operandBefore(t.slice(0, dot));
      // A function by that name is called on the value, not read off it
      // (I517: xs.length said only that there's no field named length).
      const fn = offered(Object.keys(names).filter((id) => names[id] === word && (code.nodes[id]?.kind === "def" || code.nodes[id]?.kind === "builtin"))).length > 0;
      // I730: xs.last said only that there's no field named last.
      if (/^last$/.test(word)) return { error: `there's no field named last: the last item is item at(reverse(${recv}), 0, stand-in)` };
      // I723: xs.isEmpty said only that there's no field named isEmpty.
      if (/^(is ?empty|isEmpty|empty)$/.test(word)) return { error: `there's no field named ${word}: a list is empty when ${recv} = []` };
      // Or by the name Ters gives it (I714: "a".len said only that there's
      // no field named len, Math.PI that there's none named PI).
      if (!fn && /^(Math\.)?(PI|pi)$/.test(t.trim())) return { error: `there's no field named ${word}: π isn't named in the library; write 3.141592653589793` };
      const fns = Object.keys(names).filter((id) => { const k = code.nodes[id]?.kind; return (k === "def" || k === "builtin") && !LIBRARY.hidden.has(id); }).map((id) => names[id]);
      const other = !fn && tersName(word, fns);
      if (other && other !== word && fns.includes(other)) return { error: `there's no field named ${word}: Ters's is ${other}(${unchained(recv, fns) ?? recv})` };
      if (fn) return { error: `there's no field named ${word}; ${word} is a function: ${word}(${unchained(recv, Object.keys(names).filter((id) => { const k = code.nodes[id]?.kind; return k === "def" || k === "builtin"; }).map((id) => names[id])) ?? recv})` };
      return { error: `there's no field named ${word}${closest(word, Object.keys(names).filter((id) => code.nodes[id]?.kind === "field").map((id) => names[id]), scope)}` };
    }
    // I1108: xs.head with no xs said only "nothing is named xs here",
    // where xs.length is told the Ters form.
    return listHinted(typedOut(t.slice(0, dot), code, names, scope), field, operandBefore(t.slice(0, dot)));
  }
  // A match isn't read from text yet (E178): say where one is (I142).
  const kw = /^(match|fold)\s+(\S.*)$/.exec(t);
  if (kw) return { error: `a ${kw[1]} isn't read from text yet: the case analysis rows (${kw[1]} ${kw[2]} · a type) write one` };
  // A case named alone is its constructor, a function: map(xs, out)
  // (E215; machine wrapped 17 cases in make … only to pass one). The
  // program's own first; a case the library keeps private is none.
  const cases = Object.keys(names).filter((id) => names[id] === t && code.nodes[id]?.kind === "variant" && (code.nodes[id] as NodeOf<"variant">).fields.length > 0 && !(fromLibrary(id) && (code.nodes[id] as NodeOf<"variant">).private))
    .sort((x, y) => +fromLibrary(x) - +fromLibrary(y));
  if (cases.length) return { ref: cases[0] };
  // A function out of scope named alone, given as a value: map(ns, show)
  // (I187), as it reads when called, an operation first. Of arithmetic,
  // the one for every number type, as abs is called (I342): Arithmetic's
  // multiply, open, was settled at the first type that has one, and
  // partially(multiply, 3) was Nat's (I511).
  const generic = (id: Id) => id.startsWith("builtin.arith.");
  const fns = offered(Object.keys(names).filter((id) => names[id] === t && (isOperation(code, id) || code.nodes[id]?.kind === "builtin" || code.nodes[id]?.kind === "def"))
    .filter((id) => !(fromLibrary(id) && (code.nodes[id] as NodeOf<"variant"> | undefined)?.private)))
    .sort((x, y) => +fromLibrary(x) - +fromLibrary(y) || +generic(y) - +generic(x) || +isOperation(code, y) - +isOperation(code, x));
  if (fns.length) return meanings(fns[0]) ?? { ref: fns[0] };
  // x mod 2 reads as one name with spaces in it (I516); mod is a function,
  // not an operator (I704: it said mod isn't Ters).
  const mod = /^[\p{L}_][\p{L}\p{N}_' ]*$/u.test(t) ? /^(.+?)\s+mod\s+(.+)$/u.exec(t) : null;
  if (mod) return { error: `${mod[1]} mod ${mod[2]} isn't read: the remainder is remainder(${mod[1]}, ${mod[2]})` };
  // I726: x as Int said only that nothing is named x as Int; a cast is a
  // function, as int(x).
  const cast = /^[\p{L}_][\p{L}\p{N}_' ]*$/u.test(t) && !scope.has(t) ? /^(.+?)\s+as\s+([\p{L}][\p{L}\p{N}]*)$/u.exec(t) : null;
  const castTo = cast && ownKey({ int: "as int", integer: "as int", i64: "as int", i32: "as int", float: "as float64", double: "as float64", float64: "as float64", f64: "as float64", number: "as float64", float32: "as float32", f32: "as float32", map: "as map", dict: "as map", set: "as set", fraction: "as fraction", rational: "as fraction", real: "as real" }, cast[2].toLowerCase());
  if (castTo) return { error: `${t} isn't read: a cast is a function, as in ${castTo}(${cast![1]})` };
  // Other languages' words for a missing value and for truth (I537).
  if (/^Nil$/.test(t) && !scope.has(t)) return { error: "there's no Nil in Ters: an empty list is []" };
  if (/^(null|nil|None|undefined|Nothing)$/.test(t) && !scope.has(t)) return { error: `there's no ${t} in Ters: a value that may be missing is an Option, none or some(x)` };
  if (/^(True|False)$/.test(t) && !scope.has(t)) return { error: `nothing is named ${t} here; did you mean ${t.toLowerCase()}?` };
  // I738: head xs said only that nothing is named head xs; Haskell's
  // list words with their input by a space.
  const hs = /^[\p{L}_][\p{L}\p{N}_' ]*$/u.test(t) && !scope.has(t) ? /^(head|tail|last|init|null)\s+([\p{L}_][\p{L}\p{N}_']*)$/u.exec(t) : null;
  const hsTold = hs && !scope.has(hs[1]) && ({ head: `a list's first item is item at(${hs[2]}, 0, stand-in)`, tail: `a list without its first item is drop(${hs[2]}, 1)`, last: `a list's last item is item at(reverse(${hs[2]}), 0, stand-in)`, init: `a list without its last item is take(${hs[2]}, length(${hs[2]}) - 1)`, null: `whether a list is empty is ${hs[2]} = []` } as Record<string, string>)[hs[1]];
  if (hsTold) return { error: `${t} isn't read: ${hsTold}` };
  const side = /^[\p{L}_][\p{L}\p{N}_' ]*$/u.test(t) && !scope.has(t) ? juxtaposed(t, code, names) : undefined;
  if (side) return { error: `nothing is named ${t} here: a function's inputs go in parentheses, as in ${side}` };
  // I569: uppercase(w, english) said only that nothing is named english.
  if (/^(english|turkish|german|french|spanish|en|tr|de|fr|es)$/i.test(t) && !scope.has(t)) return { error: `nothing is named ${t} here: a language is a Locale, as in locale("en")` };
  if (/^[\p{L}_][\p{L}\p{N}_' ]*$/u.test(t) && !/^(if|then|else)$/.test(t)) return { error: `nothing is named ${t} here${closest(t, scope.keys(), scope)}` };
  return inner ?? r;
}

// The ports `parts` give `fn`, as `label = text` each, when they read as a
// use of it (I377): each label is a port's (`result` its answer), and one
// is `result` or none is a name in scope. null when they don't.
function usedAs(code: Code, names: Names, fn: Id, parts: string[], scope: Map<string, Id>, solve = false): [string, string][] | null {
  const out: [string, string][] = [];
  for (const p of parts) {
    const m = /^\s*([\p{L}_][\p{L}\p{N}_' ]*?)\s*=(?![=<>])\s*(\S[\s\S]*)$/u.exec(p);
    const key = m && portKey(code, names, fn, m[1], scope);
    if (!m || !key || out.some(([k]) => k === key)) return null;
    out.push([key, m[2]]);
  }
  if (solve) return out;
  if (!out.length || !(out.some(([k]) => k === "out") || parts.every((p) => !scope.has(p.split("=")[0].trim())))) return null;
  return out;
}
// The port of fn a label names: `result` (or `out`, as the functional view
// prints it, when nothing in scope is called out), a parameter or a named
// result as portLabel says it.
function portKey(code: Code, names: Names, fn: Id, label: string, scope: Map<string, Id>): string | undefined {
  if (label === "result" || (label === "out" && !scope.has("out"))) return "out";
  const n = code.nodes[fn];
  const lam = n?.kind === "def" && n.body ? code.nodes[n.body] : null;
  const keys = lam?.kind === "lambda" ? [...lam.params, ...(lam.results ?? []).filter((r) => !lam.params.includes(r))] : ["0", "1", "2", "3", "4", "5", "6", "7"];
  return keys.find((k) => portLabel(code, names, fn, k) === label);
}

// solve f(x = 3), solve f(x = 3) for a, b → body, or that last as a step
// with the steps after it for its body (LANGUAGE.md "Relations inside
// programs"): the name, its parts, the ports solved for and the body's text.
type SolveText = { name: string; parts: string[]; wanted: string[]; body?: string };
function solveOf(t: string, steps: string[] | undefined): SolveText | null {
  const head = steps && steps.length > 1 ? steps[0].trim() : t;
  const m = /^solve\s+‹?([^()[\],"‹›]+?)›?\s*\(/su.exec(head);
  if (!m) return null;
  const open = m[0].length - 1;
  let depth = 0, quoted = false, close = -1;
  for (let i = open; i < head.length && close < 0; i++) {
    const c = head[i];
    if (c === '"' && !escapedAt(head, i)) quoted = !quoted;
    if (quoted) continue;
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c) && --depth === 0) close = i;
  }
  const parts = close < 0 ? undefined : topLevel(head.slice(open + 1, close));
  if (!parts) return null;
  const after = head.slice(close + 1).trim();
  if (!after) return steps && steps.length > 1 ? null : { name: m[1].trim(), parts, wanted: [] };
  const f = /^for\s+([^→]+?)\s*(?:→\s*([\s\S]+))?$/u.exec(after);
  if (!f || (f[2] !== undefined) === !!(steps && steps.length > 1)) return null;
  const body = f[2] ?? steps!.slice(1).join(";");
  return { name: m[1].trim(), parts, wanted: f[1].split(",").map((w) => w.trim()), body };
}
function solveRead(s: SolveText, code: Code, names: Names, scope: Map<string, Id>): Typed | { error: string } {
  const named = scope.get(s.name);
  const fn = offered([...(named ? [named] : []), ...Object.keys(names).filter((id) => names[id] === s.name && !["binder", "field", "variant"].includes(code.nodes[id]?.kind))])
    .sort((x, y) => +fromLibrary(x) - +fromLibrary(y))[0];
  if (!fn) return { error: `nothing is named ${s.name} here${closest(s.name, Object.values(names), scope)}` };
  const given = usedAs(code, names, fn, s.parts, scope, true);
  if (!given) {
    const label = s.parts.map((p) => /^\s*([^=]*?)\s*=(?![=<>])/.exec(p)?.[1]).find((l) => !l || !portKey(code, names, fn, l, scope));
    return { error: label ? `${s.name} has no port ${label}: its ports are ${portList(code, names, fn)}` : `solve ${s.name}(…) names each port it's given once, port = value: ${portList(code, names, fn)}` };
  }
  const binds: { port: string; id: Id; name: string }[] = [];
  for (const w of s.wanted) {
    const port = portKey(code, names, fn, w, scope);
    if (!port) return { error: `${s.name} has no port ${w}: its ports are ${portList(code, names, fn)}` };
    if (given.some(([k]) => k === port) || binds.some((b) => b.port === port)) return { error: `${w} is named twice in solve ${s.name}` };
    binds.push({ port, id: freshId(), name: w });
  }
  const args = given.map(([, x]) => typedOut(x, code, names, scope));
  const bad = args.find((a) => "error" in a);
  if (bad) return bad;
  if (s.body === undefined) return { use: fn, ports: given.map(([k]) => k), args: args as Typed[] };
  const inner = new Map(scope);
  for (const b of binds) inner.set(b.name, b.id);
  const body = typedOut(s.body, code, names, inner);
  if ("error" in body) return body;
  return { use: fn, ports: given.map(([k]) => k), args: [...(args as Typed[]), body], binds };
}
// A function's ports as solve names them: its parameters, then result.
function portList(code: Code, names: Names, fn: Id): string {
  const n = code.nodes[fn];
  const lam = n?.kind === "def" && n.body ? code.nodes[n.body] : null;
  const keys = lam?.kind === "lambda" ? [...lam.params, ...(lam.results ?? []).filter((r) => !lam.params.includes(r))] : [];
  return [...keys.map((k) => portLabel(code, names, fn, k)), "result"].join(", ");
}

// The names closest to one that isn't there, to say "did you mean": in
// scope first, then any definition or builtin, at most three, each at most
// a third of the name's letters away (Levenshtein's distance, 1966, with
// Damerau's swaps).
// Only names nearer than the word is long: a one-letter `a` has no near
// name, not "did you mean p, i?" (I229).
function closest(word: string, among: Iterable<string>, scope: Map<string, Id>): string {
  const far = Math.max(1, Math.floor(word.length / 3));
  const pool = new Set(among);
  const scored = [...pool].filter((n) => n && n !== word && Math.abs(n.length - word.length) <= far).map((n) => [n, distance(word, n)] as const).filter(([, d]) => d <= far && d < word.length);
  scored.sort((a, b) => a[1] - b[1] || +scope.has(b[0]) - +scope.has(a[0]));
  // A library function whose note starts with the name typed, as it is
  // called elsewhere: filter is keep (I512: filter was said to be near
  // footer and folder).
  const called = noted(word);
  // A name the word starts, as the word is shortened elsewhere: min is
  // minimum, upper uppercase, zip zipped (I515: they were said to be near
  // mix, nothing and nothing).
  // Or one it shortens, its letters in order from the same first two:
  // chars is characters (I522).
  const shortens = (n: string) => { let i = 0; for (const c of n) if (c === word[i]) i++; return i === word.length; };
  const longer = word.length < 3 ? [] : [...pool].filter((n) => (n.startsWith(word) && /^\p{Ll}+$/u.test(n.slice(word.length))) || (/^\p{Ll}+$/u.test(n) && n.slice(0, 2) === word.slice(0, 2) && n.length > word.length && n.length <= 2 * word.length && shortens(n))).sort((a, b) => +!a.startsWith(word) - +!b.startsWith(word) || a.length - b.length || +scope.has(b) - +scope.has(a)).slice(0, 2);
  const near = [...new Set([...(ELSEWHERE[word] ?? []).filter((n) => pool.has(n)), ...called, ...longer, ...scored.slice(0, 3).map(([n]) => n)])].slice(0, 3);
  return near.length ? `; did you mean ${near.join(", ")}?` : "";
}
// A chain of method calls as Ters calls them, xs.map(f).sort() as
// sort(map(xs, f)); undefined when the text isn't one.
function unchained(t: string, fns: string[]): string | undefined {
  const dot = lastDot(t);
  const m = dot > 0 ? /^([\p{L}_][\p{L}\p{N}_' ]*)\s*\(([\s\S]*)\)$/u.exec(t.slice(dot + 1).trim()) : null;
  if (!m || topLevel(m[2]) === undefined) return undefined;
  const obj = t.slice(0, dot).trim();
  const fn = tersName(m[1], fns, m[2]);
  return `${fn}(${[unchained(obj, fns) ?? ungrouped(obj), hintArgs(fn, m[2])].filter(Boolean).join(", ")})`;
}
// The call or bracketed value a text ends with: sort(xs) of show(sort(xs).
function grouped(t: string): string {
  let depth = 0;
  for (let i = t.length - 1; i >= 0; i--) {
    depth += ")]".includes(t[i]) ? 1 : "([".includes(t[i]) ? -1 : 0;
    if (depth === 0) return (/[\p{L}\p{N}_' ]*$/u.exec(t.slice(0, i))![0].trim() + t.slice(i)).trim();
  }
  return "xs";
}
// (a + b) as an input is a + b: the parentheses around it alone go.
function ungrouped(t: string): string {
  if (!t.startsWith("(") || !t.endsWith(")")) return t;
  let depth = 0;
  for (let i = 0; i < t.length; i++) { depth += t[i] === "(" ? 1 : t[i] === ")" ? -1 : 0; if (depth === 0 && i < t.length - 1) return t; }
  return t.slice(1, -1).trim();
}
// A function's name and its input side by side, as other languages call
// one: `length xs` is length(xs), `show sum(xs)` show(sum(xs)) (I543:
// they were read as one name, length xs, that nothing has). The longest
// words in front that name a function, the rest its input.
// How many inputs a function takes, -1 when that isn't known.
function inputCount(code: Code, a: Id): number {
  const d = code.nodes[a];
  if (d?.kind === "builtin") { const t = SIGS[a]?.(new Subst()); return t?.t === "fn" ? t.params.length : -1; }
  const b = d?.kind === "def" && d.body ? code.nodes[d.body] : null;
  return b?.kind === "lambda" ? b.params.length : -1;
}
// I1108: xs.head with no xs said only "nothing is named xs here", where
// xs.length is told the Ters form.
function listHinted<T extends object>(read: T | { error: string }, field: string, recv: string): T | { error: string } {
  if (!("error" in read) || !/^nothing is named /.test(read.error) || !/^(head|tail)$/.test(field)) return read;
  const hint = field === "head" ? `a list's first item is item at(${recv}, 0, stand-in)` : `a list's rest is drop(${recv}, 1)`;
  const [said, mean] = read.error.split(/(?=; did you mean )/);
  return { error: `${said}: ${hint}${mean ?? ""}` };
}
function juxtaposed(t: string, code: Code, names: Names, after = ""): string | undefined {
  const words = t.trim().split(/\s+/);
  if (words.length < 2) return undefined;
  const fns = new Set(Object.keys(names).filter((id) => { const k = code.nodes[id]?.kind; return (k === "def" || k === "builtin" || isOperation(code, id)) && !LIBRARY.hidden.has(id); }).map((id) => names[id]));
  // I1104: absolute value(-3) was told abs(value(-3)): a whole name with a
  // Ters name of its own isn't taken apart.
  if (ELSEWHERE[words.join(" ")]?.some((n) => fns.has(n))) return undefined;
  for (let i = words.length - 1; i >= 1; i--) {
    const head = words.slice(0, i).join(" "), rest = words.slice(i).join(" ");
    // Only a function that takes one input (I568: take text(w, 1) was told
    // take(text(w, 1)), and take takes two).
    // I732: puts x was told only that nothing is named puts x.
    const fn = fns.has(head) ? head : i === 1 ? (ELSEWHERE[head] ?? []).find((n) => fns.has(n)) : undefined;
    const takesOne = !!fn && Object.keys(names).filter((id) => names[id] === fn).some((id) => [1, -1].includes(inputCount(code, id)));
    if (fn && takesOne) return `${fn}(${after ? `${rest}(${after})` : rest})`;
  }
  return undefined;
}
// Ters's names for what other languages call so (I536: head, len and
// includes were said to be near read, nothing and nothing).
// Without Object's own keys: constructor(x) or x.valueOf() is no other
// language's name for a Ters function (I747).
const ELSEWHERE: Record<string, string[]> = Object.setPrototypeOf({
  head: ["item at"], tail: ["drop"], nth: ["item at"], get: ["item at", "value at"], at: ["item at", "value at"], lookup: ["value at"], len: ["length"], size: ["length", "map size"], includes: ["contains"],
  any: ["any pass"], some: ["any pass"], every: ["all pass"], concat: ["append"], str: ["show"], string: ["show"], toString: ["show"],
  max: ["maximum", "larger"], min: ["minimum", "smaller"], parseInt: ["read whole number"], keys: ["keys of"], values: ["values of"], entries: ["entries of"], parseFloat: ["read number"], substring: ["slice"], substr: ["slice"], "take text": ["slice"], "drop text": ["slice"], left: ["slice"], right: ["slice"],
  String: ["show"], stringify: ["show"], Number: ["read number"], pow: ["power"], toFixed: ["show decimals"], zip: ["zipped"], panic: ["abort"], error: ["abort"], die: ["abort"], padStart: ["padded start"], padEnd: ["padded end"], rjust: ["padded start"], ljust: ["padded end"], zfill: ["padded start"], double: ["as float64"], ceil: ["ceiling"],
  // I725: a map's methods (k.delete(1), k.containsKey(1), k.items(), dict()).
  remove: ["remove key", "remove item"], delete: ["remove key", "remove item"], containsKey: ["has key"], has: ["has key", "has item"], items: ["entries of", "items of"], dict: ["as map"], toDouble: ["as float64"],
  // I728: xs.insert(0, 1), xs.extend([1]) and divmod(x, 2).
  insert: ["inserted at"], extend: ["append"], flat: ["flatten"], to_s: ["show"], uniq: ["as set"], divmod: ["quotient", "remainder"],
  Some: ["some"], Just: ["some"], Ok: ["done"], Right: ["done"], Err: ["refused"], Error: ["refused"], Left: ["refused"],
  toUpperCase: ["uppercase"], unique: ["as set"], distinct: ["as set"], puts: ["print"], echo: ["print"], join: ["join all"], float: ["as float64"], toLowerCase: ["lowercase"], upper: ["uppercase"], lower: ["lowercase"], enumerate: ["numbered"], indexOf: ["position of"], index: ["position of"], findIndex: ["position where"], repeat: ["repeated", "copies"], sorted: ["sort"], reversed: ["reverse"], ord: ["character code"], chr: ["character"], fromCharCode: ["character"], fromCodePoint: ["character"], chars: ["characters"],
  // I1104: absolute(-3) said only that there's no function named absolute.
  absolute: ["abs"], "absolute value": ["abs"], fabs: ["abs"],
  // I1113: parseInt(x) was told read number, which reads a Float64 too.
  atoi: ["read whole number"], to_i: ["read whole number"], atof: ["read number"], to_f: ["read number"],
  // I1152: largest(xs) was asked "did you mean Target, larger?", index
  // of(xs, x) told nothing.
  largest: ["largest of", "maximum"], smallest: ["smallest of", "minimum"], biggest: ["largest of", "maximum"], "index of": ["position of"], "find index": ["position where"],
}, null);
// The digits of a whole number written with an exponent or a point, exactly:
// 1.0e21 is 1000000000000000000000; undefined where it isn't whole.
function wholeDigits(t: string): string | undefined {
  const m = /^(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(t);
  if (!m) return undefined;
  let digits = `${m[1]}${m[2] ?? ""}`, exp = Number(m[3] ?? 0) - (m[2] ?? "").length;
  while (exp < 0 && digits.endsWith("0")) { digits = digits.slice(0, -1); exp++; }
  if (exp < 0 || exp > 10000) return undefined;
  return BigInt(`${digits || "0"}${"0".repeat(exp)}`).toString();
}
// A name as Ters calls it: its own, else the first of ELSEWHERE's there.
// I716: given a function, find is first where, reject drop where
// (xs.find((x) => x > 1) was told find(xs, …), a text's find).
const TWO_INPUTS: Record<string, string> = { max: "larger", min: "smaller" };
// A hint's inputs as Ters reads them (I904: k.map(x => x * 2) was told
// map(k, x => x * 2), whose bare x isn't read; k.append(1) append(k, 1),
// though append joins two lists).
function hintArgs(fn: string, args: string): string {
  const parts = (topLevel(args) ?? [args]).map((a) => a.trim().replace(/^([\p{L}_][\p{L}\p{N}_']*)\s*=>/u, "($1) =>"));
  if (fn === "append" && parts.length === 1 && !/^\[/.test(parts[0])) parts[0] = `[${parts[0]}]`;
  return parts.join(", ");
}
const GIVEN_FUNCTION: Record<string, string> = { find: "first where", reject: "drop where", sortBy: "sort by", remove: "drop where" };
function tersName(word: string, fns: string[], args = ""): string {
  // I904: max(a, b) is larger(a, b); maximum takes a list.
  if (TWO_INPUTS[word] && fns.includes(TWO_INPUTS[word]) && topLevel(args)?.length === 2) return TWO_INPUTS[word];
  if (/=>|↦/.test(args) && fns.includes(GIVEN_FUNCTION[word] ?? "")) return GIVEN_FUNCTION[word];
  // I900: startsWith and ends_with are Ters's starts with and ends with.
  const spaced = word.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
  // I905: k.isdigit() and startswith run the words together.
  const squashed = /^[a-z]+$/.test(word) ? fns.find((n) => n.includes(" ") && n.replace(/ /g, "") === word) : undefined;
  return fns.includes(word) ? word : (ELSEWHERE[word] ?? []).find((n) => fns.includes(n)) ?? noted(word).find((n) => fns.includes(n)) ?? (fns.includes(spaced) ? spaced : squashed ?? word);
}
// Library functions whose note starts with the name typed, as it is called
// elsewhere: filter is keep.
function noted(word: string): string[] {
  return Object.entries(LIBRARY.comments as Record<string, string>).filter(([id, c]) => c.toLowerCase().startsWith(`${word.toLowerCase()},`) && LIBRARY.names[id]).map(([id]) => LIBRARY.names[id]);
}
// Two letters swapped count as one edit (Damerau, 1964).
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}

// A field of an interface's record is one of its operations (INTERFACES.md).
// Found once per version of the code: each look scanned every node twice,
// and a call of an unknown name looks at every field (I259: 10 s on
// bounce, 58 s after two ++).
const operationsOf = new WeakMap<Code, Set<Id>>();
function isOperation(code: Code, id: Id): boolean {
  let ops = operationsOf.get(code);
  if (!ops) {
    ops = new Set();
    for (const n of nodesOfKindIn(code.nodes, "typedef")) if (n.kind === "typedef" && n.interface) for (const v of n.variants) for (const f of (code.nodes[v] as NodeOf<"variant"> | undefined)?.fields ?? []) ops.add(f);
    operationsOf.set(code, ops);
  }
  return ops.has(id);
}

// The condition, the then and the else of `if c then a else b`, split at
// its own then and else: an if inside either takes its own (an else goes
// with the nearest if still open). Undefined when it isn't one.
function ifParts(text: string): [string, string, string] | undefined {
  if (!/^if\s/.test(text)) return undefined;
  const words: { w: string; at: number }[] = [];
  let depth = 0, quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' && !escapedAt(text, i)) quoted = !quoted;
    if (quoted) continue;
    if ("([".includes(c)) depth++;
    else if (")]".includes(c)) depth--;
    else if (depth === 0 && (i === 0 || /\s/.test(text[i - 1]))) {
      const m = /^(if|then|else)(?=\s)/.exec(text.slice(i));
      if (m) words.push({ w: m[1], at: i });
    }
  }
  let open = 0, then = -1, els = -1;
  for (let k = 1; k < words.length; k++) {
    const { w } = words[k];
    if (then < 0) {
      if (w === "if") open++;
      else if (w === "else" && open > 0) open--;
      else if (w === "then" && open === 0) { then = k; }
    } else {
      if (w === "if") open++;
      else if (w === "else") { if (open === 0) { els = k; break; } open--; }
    }
  }
  if (then < 0 || els < 0) return undefined;
  const at = (k: number) => words[k].at;
  return [text.slice(2, at(then)).trim(), text.slice(at(then) + 4, at(els)).trim(), text.slice(at(els) + 4).trim()];
}

// Where the bracket open at `from` closes, outside text: -1 when it doesn't.
function closing(text: string, from: number): number {
  let depth = 0, quoted = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '"' && !escapedAt(text, i)) quoted = !quoted;
    if (quoted) continue;
    if ("([".includes(c)) depth++;
    else if (")]".includes(c) && --depth === 0) return i;
  }
  return -1;
}

// Where the bracket that closes at `to` opens, outside text: -1 when none.
function openingOf(text: string, to: number): number {
  const open: number[] = [];
  let quoted = false;
  for (let i = 0; i <= to; i++) {
    const c = text[i];
    if (c === '"' && !escapedAt(text, i)) quoted = !quoted;
    if (quoted) continue;
    if ("([".includes(c)) open.push(i);
    else if (")]".includes(c)) { const at = open.pop(); if (at === undefined) return -1; if (i === to) return at; }
  }
  return -1;
}

// Where the last dot outside brackets and text is, before a name (not a
// digit: 1.5 is a number): -1 when there's none.
function lastDot(text: string): number {
  let depth = 0, quoted = false, at = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' && !escapedAt(text, i)) quoted = !quoted;
    if (quoted) continue;
    if ("([".includes(c)) depth++;
    else if (")]".includes(c)) depth--;
    else if (c === "." && depth === 0 && /[^\s\d.]/u.test(text[i + 1] ?? "")) at = i;
  }
  return at;
}

// A map or a set written as the views print one (I1124), a table under the
// name that builds it, a row an entry, key left:
//   ‹as map›
//     "a" → 2
//     "b" → -1,
// is that name given the list the rows spell, `‹as map›([("a", 2), ("b", -1)]),`.
// It read nowhere ("“‹as” isn't read"). A set's rows are a value each, one
// word or bracketed, so the head of an if or a match isn't taken for one.
export function tablesIn(text: string): string {
  if (!text.includes("\n")) return text;
  const lines = text.split("\n");
  const indent = (l: string) => l.length - l.trimStart().length;
  const KEYWORD = /(?:^|\s)(?:if|then|else|match|fold|handle|with|to|apply|and|or|not|otherwise|in|case|returns|later)(?:\s|$)/;
  // Where a row's → is, outside brackets and text.
  const arrow = (t: string): number => {
    let depth = 0, quoted = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false; continue; }
      if (c === '"') quoted = true;
      else if ("([{‹".includes(c)) depth++;
      else if (")]}›".includes(c)) depth--;
      else if (!depth && (c === "→" || (c === "-" && t[i + 1] === ">"))) return i;
    }
    return -1;
  };
  // One word, a literal, or one bracketed group: no space outside brackets.
  const atom = (t: string): boolean => {
    let depth = 0, quoted = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false; continue; }
      if (c === '"') quoted = true;
      else if ("([{‹".includes(c)) depth++;
      else if (")]}›".includes(c)) depth--;
      else if (!depth && /\s/.test(c)) return false;
    }
    return depth === 0 && t.length > 0 && !/^[+*/^=<>≤≥≠·−-]{1,2}$/.test(t);
  };
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const head = /^(\s*|.*[=(,\[→]\s*)(‹[^‹›]+›|[\p{L}_][\p{L}\p{N}_' ]*?)\s*$/u.exec(lines[i]);
    const at = indent(lines[i]);
    let j = i + 1;
    while (j < lines.length && indent(lines[j]) > at && indent(lines[j]) === indent(lines[i + 1])) j++;
    const rows = lines.slice(i + 1, j).map((l) => l.trim());
    const last = rows.at(-1)?.replace(/,$/, "");
    if (!head || KEYWORD.test(head[2].replace(/[‹›]/g, "")) || !rows.length || (j < lines.length && indent(lines[j]) > at) || rows.slice(0, -1).some((r) => r.endsWith(","))) { out.push(lines[i]); continue; }
    const cells = [...rows.slice(0, -1), last!];
    // A case's pattern (cons(h, t) with so far) is no key.
    const map = cells.every((r) => arrow(r) > 0 && !KEYWORD.test(r.slice(0, arrow(r)).trim()));
    if (!map && !cells.every(atom)) { out.push(lines[i]); continue; }
    const items = cells.map((r) => {
      if (!map) return r;
      const k = arrow(r), w = r[k] === "→" ? 1 : 2;
      return `(${r.slice(0, k).trim()}, ${r.slice(k + w).trim()})`;
    });
    out.push(`${head[1]}${head[2]}([${items.join(", ")}])${rows.at(-1)!.endsWith(",") ? "," : ""}`);
    i = j - 1;
  }
  return out.join("\n");
}

// The arguments of a call, split at its own commas: none inside brackets
// or text. Undefined when the brackets don't close where they should.
// The inputs a call of `name` in typed text is given, as typed: a name
// typed that nothing has yet becomes a definition with inputs named after
// what it's given (E180), more terms(tokens, rest) -> tokens, rest.
export function callInputs(text: string, name: string): string[] | null {
  const at = text.search(new RegExp(`(^|[^\\p{L}\\p{N}_'])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\(`, "u"));
  if (at < 0) return null;
  const open = text.indexOf("(", at + (text.slice(at).startsWith(name) ? 0 : 1) + name.length);
  let depth = 0, quoted = false;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '"' && !escapedAt(text, i)) quoted = !quoted;
    if (quoted) continue;
    if ("([".includes(c)) depth++;
    else if (")]".includes(c) && --depth === 0) return topLevel(text.slice(open + 1, i))?.map((x) => x.trim()) ?? null;
  }
  return null;
}

// The value under key in a table written in the code, never one Object
// itself has (toString, constructor).
function ownKey(table: Record<string, string>, key: string): string | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}
// The last operand of text, as typed: xs in sum(xs) / xs, f(a, b) in
// 1 + f(a, b), the whole text when it has no operator outside brackets.
// I1133: v(1.0, 2.0).q said only "there's no field named q"; the
// value's own type, when it is known from a case, a variable or a
// function of the program, names its fields: "V's fields are x and y".
function fieldsTold(code: Code, names: Names, info: Info, scope: Map<string, Id>, text: string, error: string): string {
  const nf = /^there's no field named ([\p{L}_][\p{L}\p{N}_' ]*)$/u.exec(error);
  const at = nf ? text.lastIndexOf(`.${nf[1]}`) : -1;
  const own = at > 0 ? receiverFields(code, names, info, scope, text.slice(0, at)) : null;
  return own ? `${error}: ${own.type}'s ${fieldList(own.fields)}` : error;
}
const fieldList = (fs: string[]) => fs.length === 1 ? `one field is ${fs[0]}` : `fields are ${fs.slice(0, -1).join(", ")} and ${fs[fs.length - 1]}`;
// The fields of the value a field is read off (the text before its dot),
// when its type is the program's own, of one case, and known from a case,
// a variable or a function of the program.
function receiverFields(code: Code, names: Names, info: Info, scope: Map<string, Id>, before: string): { type: string; fields: string[] } | null {
  const recv = operandBefore(before);
  const call = /^([\p{L}_][\p{L}\p{N}_' ]*?)\s*\(/u.exec(recv);
  const head = call ? call[1].trim() : /^[\p{L}_][\p{L}\p{N}_']*$/u.test(recv) ? recv : null;
  if (!head) return null;
  let type: Id | undefined;
  const variant = call ? Object.keys(names).find((id) => names[id] === head && code.nodes[id]?.kind === "variant" && !fromLibrary(id)) : undefined;
  if (variant) type = info.owner.get(variant);
  else if (scope.has(head)) {
    const t0 = info.typeOf.get(scope.get(head)!);
    const t = t0 && info.subst.resolve(t0);
    const r = t && (call ? (t.t === "fn" ? info.subst.resolve(t.ret) : undefined) : t);
    if (r?.t === "con") type = r.id;
  }
  const td = type ? code.nodes[(code.nodes[type] as NodeOf<"def"> | undefined)?.body ?? ""] as Node | undefined : undefined;
  if (td?.kind !== "typedef" || td.variants.length !== 1) return null;
  const fields = ((code.nodes[td.variants[0]] as NodeOf<"variant">).fields ?? []).map((f) => names[f]).filter(Boolean);
  return fields.length ? { type: names[type!], fields } : null;
}
// I1141: book("Dune", 1965, false).name, on a Book without a name, said
// "nothing fits whichever name is meant: name needs Environment or Tuning
// …": a field read off a value of the program's own type that hasn't it
// is said as that.
function ownLacks(code: Code, names: Names, info: Info, scope: Map<string, Id>, text: string, reason: string): string {
  for (const m of text.matchAll(/\.\s*([\p{L}_][\p{L}\p{N}_']*)/gu)) {
    const f = m[1];
    if (!new RegExp(`(?:^|[\\s:])${f} (?:needs|belongs) `).test(reason)) continue;
    const own = receiverFields(code, names, info, scope, text.slice(0, m.index));
    if (own && !own.fields.includes(f)) return `${own.type} has no field named ${f}: its ${fieldList(own.fields)}`;
  }
  return reason;
}
// The first call in what's typed whose every meaning takes one count of
// inputs, other than the count given (I1134).
function miscounted(code: Code, t: Typed, names: Names): { name: string; k: number; given: number; sure: boolean } | null {
  if ("op" in t) {
    // A case takes its fields (I1134: g(1.0).x of a case of two).
    const ks = new Set((t.alts ?? [t.op]).map((a) => code.nodes[a]?.kind === "variant" ? (code.nodes[a] as NodeOf<"variant">).fields.length : inputCount(code, a)));
    const k = [...ks][0];
    // A case's count is sure whatever else is read (I1139: rect(1.0).w said
    // only that w belongs to one case of Shape), unless one tuple is given.
    const tuple = t.args.length === 1 && "op" in t.args[0] && /^std\.tuple\d\.tuple$/.test(t.args[0].op);
    const sure = (t.alts ?? [t.op]).every((a) => code.nodes[a]?.kind === "variant") && !tuple;
    // I1143: sort([3, 1, 2], (a, b) => a < b), its inputs read as one list
    // and that refused, said "list of needs List a here, got (a, a) -> Bool".
    if (t.listed && ks.size === 1 && k === 1 && names[t.op] && "args" in t.args[0]) return { name: names[t.op], k, given: t.args[0].args.length, sure: true };
    if (!t.glyph && !t.listed && ks.size === 1 && k > 0 && k !== t.args.length && names[t.op]) return { name: names[t.op], k, given: t.args.length, sure };
  }
  const parts: Typed[] = "op" in t || "use" in t ? t.args : "apply" in t ? [t.apply, ...t.args] : "params" in t ? [t.body] : "cond" in t ? [t.cond, t.then, t.else] : "let" in t ? [t.be, t.rest] : [];
  for (const x of parts) { const m = miscounted(code, x, names); if (m) return m; }
  return null;
}
// I1140: rect(1.0, 2.0).r, read off a case that hasn't the field, said "r
// belongs to one case of Shape; use a match…": the case named is known,
// and it has no r.
function caseLacks(code: Code, names: Names, text: string, reason: string): string {
  const m = /^(.+?) belongs to one case of (.+?); use a match/.exec(reason);
  const at = m ? text.lastIndexOf(`.${m[1]}`) : -1;
  if (at <= 0) return reason;
  const call = /^([\p{L}_][\p{L}\p{N}_' ]*?)\s*\(/u.exec(operandBefore(text.slice(0, at)));
  const v = call && Object.keys(names).find((id) => names[id] === call[1].trim() && code.nodes[id]?.kind === "variant" && !fromLibrary(id));
  if (!v) return reason;
  const fs = (code.nodes[v] as NodeOf<"variant">).fields.map((f) => names[f]).filter(Boolean);
  if (fs.includes(m![1])) return reason;
  return `${names[v]} has no field named ${m![1]}${fs.length ? `: ${fs.length === 1 ? `its one field is ${fs[0]}` : `its fields are ${fs.slice(0, -1).join(", ")} and ${fs[fs.length - 1]}`}` : ""}`;
}
// I1149: keep(ms, (m) => m = deposit), deposit a case with fields, said
// "equal works only on plain data (no functions inside), and this has
// functions in it": a case written bare is its constructor.
function bareCase(code: Code, names: Names, text: string, reason: string): string {
  if (!/^(?:equal|not equal) works only on plain data\b/.test(reason)) return reason;
  for (const id of Object.keys(names)) {
    const v = code.nodes[id];
    if (v?.kind !== "variant" || fromLibrary(id) || !v.fields.length) continue;
    const n = names[id], esc = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!new RegExp(`(?:[=≠]\\s*${esc}(?![\\p{L}\\p{N}_'(]|\\s*\\()|(?<![\\p{L}\\p{N}_'])${esc}\\s*[=≠](?!>))`, "u").test(text)) continue;
    const fs = v.fields.map((f) => names[f] ?? "x");
    return `${n} is a case with ${fs.length === 1 ? "a field" : "fields"}, written here without ${fs.length === 1 ? "it" : "them"}: a match tells cases apart, as in match m, then ${n}(${fs.join(", ")}) → true and otherwise → false`;
  }
  return reason;
}
// I1145: first(sort by(bs, key), else none) said "first needs () -> List
// Book or () -> List Date here, got () -> Optional a": the search and its
// else are said as what they give, and a list's first item is item at.
function firstElse(reason: string): string {
  const m = /^first needs \(\) -> (.+?)(?: or \(\) -> .+?)? here, got \(\) -> (.+)$/.exec(reason);
  if (!m) return reason;
  return `first's search gives ${m[1]} and its else gives ${m[2]}, but both must be one type${/^List\b/.test(m[1]) ? "; a list's first item is item at(xs, 0, stand-in), and first(one of(xs), else …) is a search's first answer" : ""}`;
}
function operandBefore(text: string): string {
  let depth = 0, i = text.length - 1;
  for (; i >= 0; i--) {
    const c = text[i];
    if (c === '"') { i = text.lastIndexOf('"', i - 1); if (i < 0) break; continue; }
    if (")]}".includes(c)) depth++;
    else if ("([{".includes(c)) { if (--depth < 0) break; }
    else if (!depth && "+-*/^<>=≤≥≠·−,".includes(c)) break;
  }
  return text.slice(i + 1).trim().replace(/^(?:.*\s)?(?:and|or|not|then|else|if)\s+/u, "");
}
// What's inside the parentheses of the first call of `name` in text, as
// typed; undefined when there's none or it isn't closed.
function inside(text: string, name: string): string | undefined {
  const at = new RegExp(`(?<![\\p{L}\\p{N}_'.])${name.replace(/ /g, "\\s+")}\\s*\\(`, "u").exec(text);
  if (!at) return undefined;
  const from = at.index + at[0].length;
  for (let i = from, depth = 1; i < text.length; i++) { if ("([{".includes(text[i])) depth++; else if (")]}".includes(text[i]) && --depth === 0) return text.slice(from, i); }
  return undefined;
}
function topLevel(text: string, by = ","): string[] | undefined {
  const out: string[] = [];
  let depth = 0, quoted = false, from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' && !escapedAt(text, i)) quoted = !quoted;
    if (quoted) continue;
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c) && --depth < 0) return undefined;
    else if (c === by && depth === 0) { out.push(text.slice(from, i)); from = i + 1; }
  }
  if (depth || quoted) return undefined;
  const last = text.slice(from);
  return last.trim() || out.length ? [...out, last] : [];
}

// `fit`: each whole number is written at the number type its place
// expects, Int or Rational (or a Float64 where nothing says): as fraction(1)
// + 1/2 is an Int, then a fraction. One whole number over another is one
// value, a fraction where a Rational goes. Found by checking the filling
// with those places left open, then filling each as its hole expects.
function written(code: Code, names: Names, info: Info, hole: Id, text: string, typed: Typed, fit: boolean, defId?: Id): TEdit {
  // A copy of the nodes, each written into it noted: the program is then
  // one derived from `code` by those (model.ts derived), and its check is
  // made over code's (I304, infer.ts inferEdited).
  const copy = copyNodes(code.nodes), touched = new Set<Id>();
  const nodes = new Proxy(copy, { set: (t, k, v) => { touched.add(k as Id); (t as Record<Id, Node>)[k as Id] = v; return true; } });
  // Each whole number keeps the digits it was typed with (I236), so one
  // past 2⁵³ stays exact as an Int wherever it is: `[12345678901234567891,
  // 2]`. The text's numbers, outside quotes, in order; each whole number
  // the value has takes the first one left that reads as it.
  const typedDigits = [...text.replace(/"(?:[^"\\]|\\.)*"/g, '""').matchAll(/(?<![\p{L}\p{N}_.'])\d+(?![\p{L}\p{N}_.']|e[+-]?\d)/giu)].map((m) => m[0]);
  // A whole number typed with an exponent or a point, 1.0e21, keeps its
  // exact digits too (I901: it was stored as JS's "1e+21", which no runner
  // reads; a point says no type, L296).
  const typedExponents = [...text.replace(/"(?:[^"\\]|\\.)*"/g, '""').matchAll(/(?<![\p{L}\p{N}_.'])(?:\d+\.\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?|\d+e[+-]?\d+)(?![\p{L}\p{N}_'])/giu)].map((m) => m[0]);
  const digitsOf = (v: number): string | undefined => {
    const i = typedDigits.findIndex((d) => Number(d) === Math.abs(v));
    if (i < 0) {
      const j = typedExponents.findIndex((d) => Number(d) === Math.abs(v) && wholeDigits(d) !== undefined);
      if (j < 0) return undefined;
      const d = wholeDigits(typedExponents.splice(j, 1)[0])!;
      return v < 0 ? `-${d}` : d;
    }
    const [d] = typedDigits.splice(i, 1);
    return v < 0 ? `-${d}` : d;
  };
  // Every number typed, as written, for one whose digits a Float64 doesn't
  // hold to keep them (L299f, L299g): 123456789.123456789 is that number
  // where its type is exact. Each value takes the first left that reads as it.
  const typedNumbers = [...text.replace(/"(?:[^"\\]|\\.)*"/g, '""').matchAll(/(?<![\p{L}\p{N}_.'])(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?![\p{L}\p{N}_'])/giu)].map((m) => m[0]);
  const keptOf = (v: number): { digits: string } | Record<never, never> => {
    const i = typedNumbers.findIndex((d) => Number(d) === Math.abs(v) && keptDigits(d) !== undefined);
    if (i < 0) return {};
    const [d] = typedNumbers.splice(i, 1);
    return { digits: v < 0 ? `-${d}` : d };
  };
  const open = new Map<Id, { n: number; digits?: string } | { p: number; q: number; op: Id }>();
  // I1116: as float64(1) / 3.0 is a Float64's division, not the fraction
  // 1/3 (it lost its cast and read back as one).
  const isWhole = (t: Typed) => ("value" in t && typeof t.value === "number" && Number.isInteger(t.value) && !t.float && !t.unit ? t.value : null);
  const build = (v: Value, place?: Id): Id => {
    const id = place ?? freshId();
    if (fit && typeof v === "number" && Number.isInteger(v)) { open.set(id, { n: v, digits: digitsOf(v) }); nodes[id] = { id, kind: "hole" }; }
    else if (typeof v === "number") nodes[id] = { id, kind: "lit", value: v, ...keptOf(v) };
    else if (typeof v === "string") nodes[id] = { id, kind: "lit", value: nfc(v) };
    else if (typeof v === "object" && "tag" in v && v.tag === CONS) {
      // A list value written out is one `list of` call (L181, E241).
      const items: Value[] = [];
      let at: Value = v;
      while (typeof at === "object" && at !== null && "tag" in at && at.tag === CONS) { items.push(at.fields[0]); at = at.fields[1]; }
      const fn = freshId();
      nodes[fn] = { id: fn, kind: "ref", target: S.listOf };
      nodes[id] = { id, kind: "call", fn, args: items.map((x) => build(x)) };
    } else if (typeof v === "object" && "tag" in v) {
      const fn = v.fields.length ? freshId() : id;
      nodes[fn] = { id: fn, kind: "ref", target: v.tag };
      if (v.fields.length) nodes[id] = { id, kind: "call", fn, args: v.fields.map((x) => build(x)) };
    } else throw new Error("only plain values can be written out");
    return id;
  };
  const call = (op: Id, args: Id[], place?: Id): Id => {
    const id = place ?? freshId(), fn = freshId();
    nodes[fn] = { id: fn, kind: "ref", target: op };
    nodes[id] = { id, kind: "call", fn, args };
    return id;
  };
  const nn: Names = { ...names };
  const tree = (t: Typed, place?: Id): Id => {
    // A number with a unit is a Float64, as the units' saved literals are (L252).
    if ("value" in t && t.unit) { const id = place ?? freshId(); nodes[id] = { id, kind: "lit", value: t.value as number, unit: t.unit }; return id; }
    if ("value" in t && t.float) { const id = place ?? freshId(); nodes[id] = { id, kind: "lit", value: t.value as number, of: NUMBER }; return id; }
    if ("value" in t) return build(t.value, place);
    // A name read as a call of it (I571), written back as the name.
    const called = "params" in t && t.eta && "op" in t.body ? t.body : null;
    if (called && "params" in t && called.args.length === t.params.length && called.args.every((a, i) => "ref" in a && a.ref === t.params[i].id)) return tree({ ref: called.op }, place);
    if ("params" in t) {
      const id = place ?? freshId();
      for (const p of [...t.params, ...(t.results ?? [])]) { nodes[p.id] = { id: p.id, kind: "binder" }; nn[p.id] = p.name; }
      nodes[id] = { id, kind: "lambda", params: t.params.map((p) => p.id), body: tree(t.body), ...(t.results ? { results: t.results.map((r) => r.id) } : {}) };
      return id;
    }
    if ("ref" in t) { const id = place ?? freshId(); nodes[id] = { id, kind: "ref", target: t.ref }; return id; }
    if ("hole" in t) { const id = place ?? freshId(); nodes[id] = { id, kind: "hole" }; return id; }
    if ("let" in t) {
      // name = value; rest: a step, as Add value before makes one.
      const lam = freshId();
      nodes[t.let.id] = { id: t.let.id, kind: "binder" };
      nn[t.let.id] = t.let.name;
      nodes[lam] = { id: lam, kind: "lambda", params: [t.let.id], body: tree(t.rest) };
      const id = place ?? freshId();
      nodes[id] = { id, kind: "call", fn: lam, args: [tree(t.be)] };
      return id;
    }
    if ("cond" in t) {
      const id = place ?? freshId();
      const arm = (variant: Id, body: Typed) => { const a = freshId(); nodes[a] = { id: a, kind: "arm", variant, binds: [], results: [], body: tree(body) }; return a; };
      nodes[id] = { id, kind: "match", scrutinee: tree(t.cond), arms: [arm(TRUE, t.then), arm(FALSE, t.else)], otherwise: null };
      return id;
    }
    // A call of a call's result, derivative(f)(x) (I250).
    if ("apply" in t) { const id = place ?? freshId(); nodes[id] = { id, kind: "call", fn: tree(t.apply), args: t.args.map((a) => tree(a)) }; return id; }
    // A use as the view prints it, greet(result = greeting) (I377).
    // Solved for some ports, its body last among the args (I377).
    if ("use" in t) {
      const id = place ?? freshId(), fn = freshId();
      nodes[fn] = { id: fn, kind: "ref", target: t.use };
      const given = Object.fromEntries(t.ports.map((k, i) => [k, tree(t.args[i])]));
      if (!t.binds) { nodes[id] = { id, kind: "call", fn, given }; return id; }
      for (const b of t.binds) { nodes[b.id] = { id: b.id, kind: "binder" }; nn[b.id] = b.name; }
      nodes[id] = { id, kind: "call", fn, given, binds: Object.fromEntries(t.binds.map((b) => [b.port, b.id])), body: tree(t.args[t.ports.length]) };
      return id;
    }
    const [p, q] = t.args.map(isWhole);
    if (fit && (t.op === B.div || t.op === DIVIDE) && t.args.length === 2 && p !== null && q !== null) {
      const id = place ?? freshId();
      open.set(id, { p, q, op: t.op });
      nodes[id] = { id, kind: "hole" };
      return id;
    }
    return call(t.op, t.args.map((a) => tree(a)), place);
  };
  tree(typed, hole);
  if (open.size) {
    const open_ = { nodes: copy, defs: code.defs };
    derivedFrom(open_, code, new Set(touched), true);
    const seen = (info.options && inferEdited(code, open_, names, info, info.options)) || check(open_, names, undefined, info.options);
    for (const [id, w] of open) {
      const e = seen.holes.get(id)?.expected;
      // An Int, or a type whose Literal spells its numbers (Rational, …).
      const spelled = spelledByLiteral(seen, e);
      // A whole number past 2⁵³ where nothing says what it is yet is an
      // Int: as a Float64 it isn't the number typed (a point says Float64,
      // E192).
      // I1110: but not where its type is a definition's input's (d(a, b) =
      // a * 1e300 / b took only Ints): there it keeps its digits, exact at
      // an exact type, and follows its use.
      const own = (() => {
        const r = e && seen.subst.resolve(e);
        if (r?.t !== "var") return false;
        const vars = new Set<number>();
        for (const x of seen.holes.get(id)?.scope ?? []) freeVars(x.type, seen.subst, vars);
        return vars.has(r.v);
      })();
      const past = "n" in w && w.digits !== undefined && !Number.isSafeInteger(Number(w.digits)) && e?.t !== "con" && !own;
      const of = e?.t === "con" && (e.id === INT || spelled) ? e.id : past ? INT : undefined;
      const lit = (v: number | string, at = of) => { const x = freshId(); nodes[x] = { id: x, kind: "lit", value: v, ...(at ? { of: at } : {}) }; return x; };
      if ("n" in w) {
        const n = of && w.digits !== undefined ? readInt(w.digits)[0] ?? w.n : w.n;
        const kept = !of && w.digits !== undefined ? keptDigits(w.digits) : undefined;
        nodes[id] = { id, kind: "lit", value: litValue(n), ...(of ? { of } : {}), ...(kept !== undefined ? { digits: kept } : {}) };
      } else if (spelled) nodes[id] = { id, kind: "lit", value: `${w.p}/${w.q}`, of };
      else call(w.op, [lit(w.p, undefined), lit(w.q, undefined)], id);
    }
  }
  const next = { nodes: copy, defs: code.defs };
  derivedFrom(next, code, touched, true);
  const after = defId ? nextHole(next, defId, hole) : undefined;
  return guardTyped(info, next, nn, after ?? hole, `Filled with ${text.trim()}.`);
}

// The next hole after `id` in reading order, or the first one.
// Reading order is the order the views show: the tree's, except that a
// match on a Bool reads as if/then/else, so its true case comes first.
export function readingOrder(code: Code, root: Id): Id[] {
  const out: Id[] = [];
  const walk = (id: Id) => {
    const n = code.nodes[id];
    if (!n) return;
    out.push(id);
    const cs = children(n);
    if (n.kind === "match") {
      const t = cs.findIndex((c) => (code.nodes[c] as NodeOf<"arm">).variant === TRUE);
      const f = cs.findIndex((c) => (code.nodes[c] as NodeOf<"arm">).variant === FALSE);
      if (t >= 0 && f >= 0 && f < t) [cs[t], cs[f]] = [cs[f], cs[t]];
    }
    cs.forEach(walk);
  };
  walk(root);
  return out;
}

export function nextHole(code: Code, defId: Id, id: Id): Id | undefined {
  const order = readingOrder(code, defId);
  const holes = order.filter((x) => code.nodes[x].kind === "hole");
  const at = order.indexOf(id);
  return holes.find((h) => order.indexOf(h) > at) ?? holes[0];
}

// Text typed into a hole that stops at an operator, an expression not
// finished yet: n +, (x) =>. A row that only mentions it isn't what's
// meant (I9084: Enter after n + filled in change(□, □), whose description
// has n + 1 in it). A type is searched by its arrow, so -> isn't one.
export const unfinished = (q: string): boolean =>
  !q.includes("->") && /[\p{L}\p{N})\]"′']\s*(?:=>|↦|[+\-−*\/·×÷^<>=≤≥≠])+\s*$/u.test(q);

// An expression, which a hole can stand for. The blocks also draw parts
// that aren't one: a case of a match, a definition's own name (I9080: a
// case made a hole left a match the editor couldn't draw).
export const isExpression = (code: Code, id: Id): boolean =>
  ["lit", "ref", "call", "lambda", "match", "fold"].includes(code.nodes[id]?.kind) && !code.defs.includes(id);

const NOT_A_VALUE = (code: Code, id: Id): TEdit =>
  ({ ok: false, reason: code.nodes[id]?.kind === "arm" ? "a case isn't a value: pick what it gives instead" : "it isn't a value" });

export function toHole(code: Code, names: Names, info: Info, id: Id): TEdit {
  if (!isExpression(code, id) && code.nodes[id]?.kind !== "hole") return NOT_A_VALUE(code, id);
  return guardTyped(info, replace(code, id, () => ({ kind: "hole" })), names, id, "Cleared to a hole. It knows its type: pick from the palette to fill it.");
}

// Wrap in…: a part was made a hole (`kept` is the program from before),
// and the hole has just been filled with a call or a function. The part
// goes back into the first of its empty inputs where it type-checks; where
// a function of nothing goes, as () => the part. One edit with the fill.
export function wrapInto(code: Code, names: Names, before: Info, at: Id, kept: Code, inserted = false): TEdit {
  const wrapper = code.nodes[at];
  const slots = isCall(wrapper) ? wrapper.args : wrapper?.kind === "lambda" ? [wrapper.body] : [];
  const open = slots.filter((x) => code.nodes[x]?.kind === "hole");
  if (!open.length) return { ok: false, reason: "that has no empty input to put it in" };
  const part = freshId();
  const base: Code = { nodes: copyNodes(code.nodes), defs: code.defs };
  for (const x of subtree(kept, at)) base.nodes[x] = kept.nodes[x];
  base.nodes[at] = code.nodes[at];
  const { id: _, ...was } = kept.nodes[at];
  base.nodes[part] = { ...was, id: part } as Node;
  let last: TEdit | null = null;
  for (const slot of open) {
    for (const thunk of [false, true]) {
      const next = replace(base, slot, () => (thunk ? { kind: "lambda", params: [], body: part } : was as NodeData));
      if (!thunk) dropNode(next.nodes, part);
      const r = guardTyped(before, next, names, at, wrapper.kind === "lambda" ? (inserted ? "Inserted a function after it: it is the body." : "Wrapped it in a function: it is the body.")
        : `${inserted ? "Inserted the call after it: it feeds one of its inputs" : "Wrapped it in the call: it is one of its inputs"}${thunk ? ", as () => it, since a function of nothing goes there" : ""}.`);
      // On to its next empty input, as a call picked from the palette goes
      // (I4065); with none left, the wrapper.
      const rest = open.find((x) => x !== slot);
      if (r.ok) return rest ? { ...r, select: rest } : r;
      last ??= r;
    }
  }
  return { ok: false, reason: `it doesn't go in any of its inputs (${last && !last.ok ? last.reason : "none fits"})` };
}

// What's wired into a node: the parts that would be left lying if it were
// taken out. A call's inputs (and a step's body), a function's body, what a
// case looks at and what each case gives, a relation's givens and body.
export function inputsOf(code: Code, id: Id): Id[] {
  const n = code.nodes[id];
  if (isUse(n)) return [...Object.values(n.given), ...(n.body ? [n.body] : [])];
  switch (n?.kind) {
    case "call": { const f = code.nodes[n.fn]; return [...n.args, ...(f?.kind === "lambda" ? [f.body] : [])]; }
    case "lambda": return [n.body];
    case "match": return [n.scrutinee, ...n.arms.map((a) => (code.nodes[a] as NodeOf<"arm">).body), ...(n.otherwise ? [n.otherwise] : [])];
    case "fold": return [n.scrutinee, ...n.arms.map((a) => (code.nodes[a] as NodeOf<"arm">).body)];
    default: return [];
  }
}

// `own`: made in this one place, not in every copy a shared row stands
// for (I117).
export type LooseEdit = TEdit & { of?: Record<Id, Id>; home?: Record<Id, Id>; own?: boolean };

// Cases that read once as a match's otherwise, because they give the same
// value, when `id` is that value: each can be given a body of its own
// (BACKLOG I117). Their labels as the rows print them.
export function sharedCases(code: Code, names: Names, info: Info | null, id: Id): { label: string; parent: Id; slot: "body" | "otherwise" }[] {
  const up = new Map<Id, Id>();
  for (const n of nodeValues(code.nodes)) for (const c of children(n)) up.set(c, n.id);
  for (let x = up.get(id); x; x = up.get(x)) {
    const m = code.nodes[x];
    if (m?.kind !== "match") continue;
    const { folded, otherwise } = sharedOtherwise(code, matchRows(code, info, m), m.otherwise ?? undefined);
    if (folded.length < 2 || (otherwise !== id && !folded.some((r) => r.body === id))) continue;
    const nm = (x: Id) => names[x] ?? display[x] ?? "_";
    return folded.map((r) => ({ label: patternText(r.pat, nm, nm), parent: r.at, slot: code.nodes[r.at].kind === "arm" ? "body" : "otherwise" }));
  }
  return [];
}

// One of those cases with a body of its own: a hole to fill there, the
// others keeping the value they share.
export function ownBody(code: Code, names: Names, info: Info, c: { label: string; parent: Id; slot: "body" | "otherwise" }): LooseEdit {
  const hole = freshId();
  const nodes = withNodes(code.nodes, { [hole]: { id: hole, kind: "hole" } as Node, [c.parent]: { ...code.nodes[c.parent], [c.slot]: hole } as Node });
  const r = guardTyped(info, collect({ nodes, defs: code.defs }), names, hole, `${c.label} has a body of its own now: fill the hole. The other cases keep the value they share; Undo puts it back.`);
  return r.ok ? { ...r, own: true } : r;
}

// A loose part's new inputs are called what the variables they stand for are.
const inputNames = (names: Names, was: Record<Id, Id>, now: Record<Id, Id>): Names =>
  ({ ...names, ...Object.fromEntries(Object.entries(now).filter(([p, v]) => !was[p] && names[v] !== undefined).map(([p, v]) => [p, names[v]])) });

// The definition `id` is written in: a loose part, or `def`.
const holder = (code: Code, of: Record<Id, Id>, def: Id, id: Id): Id => Object.keys(of).find((l) => code.nodes[l] && subtree(code, l).includes(id)) ?? def;

// Delete one node (NODE-EDITOR.md, "Loose parts", rule 4): its place is a
// hole, and what was wired into it is kept, loose. Deleting a loose part
// (its root) throws it away.
export function deleteOne(code: Code, names: Names, info: Info, def: Id, of: Record<Id, Id>, home: Record<Id, Id>, id: Id): LooseEdit {
  // A wire from a dot, picked and deleted, is cut as a drag off its input
  // cuts it: a dot no wire leaves goes, its value loose (Ersagun
  // 2026-11-14: Backspace on the wire left the dot behind).
  const n = code.nodes[id];
  if (n?.kind === "ref" && isDot(code, def, n.target) && names[n.target] !== "_") return unwire(code, names, info, def, of, home, id);
  const at = holder(code, of, def, id);
  const lb = of[at] ? code.nodes[at] as NodeOf<"def"> : null;
  const root = lb?.body ? (code.nodes[lb.body].kind === "lambda" ? (code.nodes[lb.body] as NodeOf<"lambda">).body : lb.body) : null;
  // A part that is itself a function is its root too (I286).
  // The top node of a loose part, deleted, goes alone, as any node does:
  // what's wired into it lies loose, each a part of its own (I9023:
  // Delete on one loose node threw its whole tree away).
  const kids = lb && id === root && id !== lb.body ? inputsOf(code, id).filter((r) => code.nodes[r] && code.nodes[r].kind !== "hole") : [];
  if (kids.length) {
    let c = code, o = of, hm = home;
    for (const r of kids) { const x = setLoose(c, o, hm, of[at], r, scopeAt(c, at, r)); c = x.code; o = x.of; hm = x.home; }
    const keep = new Set(kids.flatMap((r) => subtree(c, r)));
    const gone = new Set(subtree(c, at).filter((x) => !keep.has(x)));
    const { [at]: _, ...rest } = o;
    // A new part's input for one of the old part's own inputs stands for
    // what that one stood for.
    const back = Object.fromEntries(Object.entries(hm).filter(([p]) => !gone.has(p)).map(([p, v]) => [p, gone.has(v) ? hm[v] ?? v : v]));
    const left = { nodes: Object.fromEntries(nodeEntries(c.nodes).filter(([x]) => !gone.has(x))), defs: c.defs.filter((x) => x !== at) };
    return { ok: true, code: left, names, of: rest, home: back, note: `Deleted it. What was wired into it lies loose, ${kids.length === 1 ? "a part" : "each a part"} of its own.` };
  }
  if (code.nodes[id]?.kind === "hole" && !(lb && id === root)) return { ok: false, reason: "it's an empty input: nothing to delete" };
  if (lb && (id === at || id === root || id === lb.body)) {
    const r = dropLoose(code, of, home, at);
    return { ok: true, code: r.code, names, of: r.of, home: r.home, note: "Threw the loose part away. Undo brings it back." };
  }
  if (!isExpression(code, id)) return NOT_A_VALUE(code, id);
  const owner = of[at] ?? def;
  let c = code, o = of, hm = home, kept = 0;
  const held = new Set<Id>();
  for (const r of inputsOf(code, id)) {
    if (!c.nodes[r] || c.nodes[r].kind === "hole") continue;
    const x = setLoose(c, o, hm, owner, r, scopeAt(c, at, r));
    c = x.code; o = x.of; hm = x.home; kept++;
    for (const y of subtree(c, r)) held.add(y);
  }
  const without = replace(c, id, () => ({ kind: "hole" }));
  // What was the node's own goes with it, a match's cases too: left behind,
  // a case named its body after that was thrown away (I4041). Binders stay:
  // a loose part's inputs say which one they stand for.
  for (const y of subtree(code, id)) if (y !== id && !held.has(y) && code.nodes[y].kind !== "binder") dropNode(without.nodes, y);
  const e = guardTyped(info, without, inputNames(names, home, hm), id, kept
    ? `Deleted it. What was wired into it is kept, loose, at the end of the text: wire it back in, or delete it too.`
    : "Deleted it: a hole is left. It knows its type: pick from the palette to fill it.");
  return e.ok ? { ...e, of: o, home: hm } : e;
}

// Pull a value off its input (rule 5): the input is a hole, the value lies loose.
export function unwire(code: Code, names: Names, info: Info, def: Id, of: Record<Id, Id>, home: Record<Id, Id>, slot: Id): LooseEdit {
  const cur = code.nodes[slot];
  if (cur?.kind === "hole") return { ok: false, reason: "nothing is wired in there" };
  // A wire from a dot taken off: a variable alone is nothing to keep, so
  // the input is a hole and nothing lies loose for it. A dot no wire leaves
  // now goes, its value loose; one wire left, the value is back on it.
  if (cur?.kind === "ref" && isDot(code, def, cur.target) && names[cur.target] !== "_") {
    const off = guardTyped(info, replace(code, slot, () => ({ kind: "hole" })), names, slot, "Took the wire off: the input is a hole.");
    if (!off.ok) return off;
    const left = usesOf(off.code, cur.target).length;
    if (left === 0 && names[cur.target] === undefined) {
      const d = dropDot(off.code, off.names, infer(off.code, { ...display, ...off.names }), def, of, home, cur.target, "Took the wire off: the input is a hole. No wire left the dot, so it's gone and its value lies loose.");
      return d.ok ? { ...d, select: slot } : { ...off, of, home };
    }
    return settleDot({ ...off, of, home }, def, cur.target);
  }
  const at = holder(code, of, def, slot);
  // The value moves out under a new id, so the hole can keep the input's.
  const moved = freshId();
  const nodes = withNodes(code.nodes, { [moved]: { ...code.nodes[slot], id: moved } as Node });
  const x = setLoose({ ...code, nodes }, of, home, of[at] ?? def, moved, scopeAt(code, at, slot));
  const e = guardTyped(info, replace(x.code, slot, () => ({ kind: "hole" })), inputNames(names, home, x.home), slot, "Took it off: the input is a hole, and the value lies loose at the end of the text.");
  return e.ok ? { ...e, of: x.of, home: x.home } : e;
}

// Wire a loose part into a hole: it's part of the definition again.
export function wireLoose(code: Code, names: Names, info: Info, def: Id, of: Record<Id, Id>, home: Record<Id, Id>, part: Id, hole: Id): LooseEdit {
  if (code.nodes[hole]?.kind !== "hole") return { ok: false, reason: "drop it on an empty input" };
  const at = holder(code, of, def, hole);
  if (at === part) return { ok: false, reason: "that's inside the part itself" };
  const x = wireIn(code, of, home, part, hole, scopeAt(code, at, hole));
  if (!x) return { ok: false, reason: "that isn't a loose part" };
  const e = guardTyped(info, x.code, names, hole, "Wired it in: it's part of the definition again.");
  return e.ok ? { ...e, of: x.of, home: x.home } : e;
}

// A loose part dropped on an input that has a value: the value there is
// set loose in its place, as any drop on a filled input does (Ersagun
// 2026-10-27: after a dot he couldn't wire things back where they were).
export function looseOver(code: Code, names: Names, info: Info, def: Id, of: Record<Id, Id>, home: Record<Id, Id>, part: Id, slot: Id): LooseEdit {
  const cur = code.nodes[slot];
  if (!cur || cur.kind === "hole") return wireLoose(code, names, info, def, of, home, part, slot);
  if (subtree(code, slot).includes(part)) return { ok: false, reason: "that's part of what's there now" };
  // A variable or a literal alone is nothing to keep: it's just replaced.
  if (cur.kind === "ref" || cur.kind === "lit") {
    const c = replace(code, slot, () => ({ kind: "hole" }));
    const w = wireLoose(c, names, infer(c, { ...display, ...names }), def, of, home, part, slot);
    return !w.ok ? w : cur.kind === "ref" ? settleDot(w, def, cur.target) : { ...w, note: `${w.note} The ${showLit(cur)} that was there is gone; Undo brings it back.` };
  }
  const u = unwire(code, names, info, def, of, home, slot);
  if (!u.ok) return u;
  const w = wireLoose(u.code, u.names, infer(u.code, { ...display, ...u.names }), def, u.of ?? of, u.home ?? home, part, slot);
  return w.ok ? { ...w, note: `${w.note} What was there lies loose at the end of the text.` } : w;
}

const showLit = (n: NodeOf<"lit">): string => (typeof n.value === "string" && n.of === STRING ? JSON.stringify(n.value) : String(n.value));

// A dot nobody named that a rewire leaves with one use goes back on its
// one wire: it was only there to share the value.
function settleDot<E extends Extract<LooseEdit, { ok: true }>>(e: E, def: Id, dot: Id): E {
  if (e.names[dot] !== undefined || !isDot(e.code, def, dot) || usesOf(e.code, dot).length !== 1) return e;
  const r = removeDot(e.code, e.names, infer(e.code, { ...display, ...e.names }), def, dot);
  return r.ok ? { ...e, code: r.code, names: r.names, note: `${e.note} The dot it left with one use is gone, the value back on its wire.` } : e;
}

// Wire into an input that already has a value (rule 5): the value there is
// taken off first and lies loose, so a drop swaps and nothing is lost.
// `wire` is the drop itself (useVar, share), on the code with the hole.
export function over(code: Code, names: Names, info: Info, def: Id, of: Record<Id, Id>, home: Record<Id, Id>, slot: Id, from: Id, wire: (code: Code, names: Names, info: Info) => TEdit): LooseEdit {
  const cur = code.nodes[slot];
  if (cur?.kind === "ref" && cur.target === from) return { ok: false, reason: "already that" };
  // A variable alone is nothing to keep: it's just replaced.
  if (!cur || cur.kind === "hole") return wire(code, names, info);
  if (cur.kind === "ref") { const w = wire(code, names, info); return w.ok ? settleDot({ ...w, of, home }, def, cur.target) : w; }
  // Nor is a number or a text typed in: it's replaced, and Undo brings it
  // back (Ersagun 2026-10-27: a 600 set loose was in the way).
  if (cur.kind === "lit") { const w = wire(code, names, info); return w.ok ? { ...w, of, home, note: `${w.note} The ${showLit(cur)} that was there is gone; Undo brings it back.` } : w; }
  if (subtree(code, slot).includes(from)) return { ok: false, reason: "that's part of what's there now" };
  const u = unwire(code, names, info, def, of, home, slot);
  if (!u.ok) return u;
  const w = wire(u.code, u.names, infer(u.code, { ...display, ...u.names }));
  return w.ok ? { ...w, of: u.of, home: u.home, note: `${w.note} What was there lies loose at the end of the text.` } : w;
}

export function setLit(code: Code, names: Names, info: Info, id: Id, raw: string): TEdit {
  const old = code.nodes[id] as NodeOf<"lit">;
  if (old.of === INT) {
    // Any size; digits are kept as text when they don't fit a safe integer.
    const [n] = readInt(raw.trim());
    if (n === undefined) return { ok: false, reason: "this is a whole number; that isn't one" };
    return guardTyped(info, replace(code, id, () => ({ kind: "lit", value: litValue(n), of: INT })), names, id, "Changed a literal.");
  }
  const at: Type | undefined = old.of ? { t: "con", id: old.of, args: [] } : undefined;
  if (spelledByLiteral(info, at)) {
    // A fraction: a whole number, or one over another (L75), which the
    // type's Literal spells out (E237b).
    const parts = ratioParts(raw.trim());
    if (!parts) return { ok: false, reason: "this is a fraction: a whole number, or top/bottom with the bottom not 0" };
    const [p, q] = parts;
    return guardTyped(info, replace(code, id, () => ({ kind: "lit", value: q === 1n && Number.isSafeInteger(Number(p)) ? Number(p) : `${p}/${q}`, of: at.id })), names, id, "Changed a literal.");
  }
  // Text is stored in NFC (L214a, E239): "é" typed as one character or as
  // "e" and an accent is the same literal, and the same key as text from the world.
  // A whole number at a literal the check has settled to Int, or one past
  // 2⁵³ where nothing says, is an Int of its digits (I236): read with
  // Number, 12345678901234567891 was 12345678901234567168.
  if (typeof old.value === "number" && /^\s*-?\d+\s*$/.test(raw)) {
    const t = info.typeOf.get(id), settled = t ? info.subst.resolve(t) : undefined;
    const [n] = readInt(raw.trim());
    if (n !== undefined && ((settled?.t === "con" && settled.id === INT) || (settled?.t !== "con" && !Number.isSafeInteger(Number(raw)))))
      return guardTyped(info, replace(code, id, () => ({ kind: "lit", value: litValue(n), of: INT })), names, id, "Changed a literal.");
  }
  const v = typeof old.value === "number" ? Number(raw) : nfc(raw);
  if (typeof v === "number" && !Number.isFinite(v)) return { ok: false, reason: "this is a number; that isn't one" };
  // A plain number keeps the digits typed where a Float64 doesn't hold them (L299g).
  const { digits: _, ...rest } = old;
  const kept = typeof v === "number" && old.of === undefined ? keptDigits(raw) : undefined;
  return guardTyped(info, replace(code, id, () => ({ ...rest, kind: "lit", value: v, ...(kept !== undefined ? { digits: kept } : {}) })), names, id, "Changed a literal.");
}

// Binders visible at `id`: lambda params, let names, arm bindings.
export function scopeAt(code: Code, defId: Id, id: Id): Id[] {
  const def = code.nodes[defId] as NodeOf<"def">;
  let found: Id[] | null = null;
  const walk = (n: Id, scope: Id[]) => {
    if (found) return;
    if (n === id) { found = scope; return; }
    const x = code.nodes[n];
    if (isUse(x)) {
      Object.values(x.given).forEach((g) => walk(g, scope));
      if (x.body) walk(x.body, [...scope, ...Object.values(x.binds ?? {})]);
      return;
    }
    switch (x.kind) {
      case "lambda": walk(x.body, [...scope, ...x.params]); return;
      case "call":
        if (code.nodes[x.fn].kind === "lambda") {
          x.args.forEach((a) => walk(a, scope));
          const lam = code.nodes[x.fn] as NodeOf<"lambda">;
          if (lam.id === id) { found = scope; return; }
          walk(lam.body, [...scope, ...lam.params]);
        } else [x.fn, ...x.args].forEach((a) => walk(a, scope));
        return;
      case "match": case "fold":
        walk(x.scrutinee, scope);
        for (const a of x.arms) {
          const arm = code.nodes[a] as NodeOf<"arm">;
          if (a === id) { found = scope; return; }
          walk(arm.body, [...scope, ...arm.binds, ...arm.results.filter((r): r is Id => r !== null)]);
        }
        if (x.kind === "match" && x.otherwise) walk(x.otherwise, scope);
        return;
    }
  };
  if (def.body) walk(def.body, []);
  return found ?? [];
}

// The data type a binder holds, if it's one with cases.
export function dataTypeOf(code: Code, info: Info, b: Id): Id | null {
  const t = info.typeOf.get(b);
  if (!t) return null;
  const r = info.subst.resolve(t);
  return r.t === "con" && [...info.owner.values()].includes(r.id) ? r.id : null;
}

// A variable whose type nothing has fixed yet: any type can go there.
export function untyped(info: Info, b: Id): boolean {
  const t = info.typeOf.get(b);
  return !!t && info.subst.resolve(t).t === "var";
}

// Copy a subtree with fresh ids, binders included (refs to them follow).
function copyTree(code: Code, nodes: Record<Id, Node>, names: Names, root: Id, map = new Map<Id, Id>()): Id {
  const go = (id: Id): Id => {
    const n = code.nodes[id];
    if (n.kind === "ref") return mk({ kind: "ref", target: map.get(n.target) ?? n.target });
    if (n.kind === "binder") { const nid = mk({ kind: "binder" }); map.set(id, nid); if (names[id] !== undefined) names[nid] = names[id]; return nid; }
    if (isUse(n)) {
      const given = Object.fromEntries(Object.entries(n.given).map(([k, v]) => [k, go(v)]));
      const target = useTarget(code.nodes, n);
      return mk(useCopy(mk, map.get(target) ?? target, given, n, go));
    }
    switch (n.kind) {
      case "call": { const fn = go(n.fn); return mk({ kind: "call", fn, args: n.args.map(go) }); }
      case "lambda": { const params = n.params.map(go); return mk({ kind: "lambda", params, body: go(n.body) }); }
      case "match": { const s = go(n.scrutinee); const arms = n.arms.map(go); return mk({ kind: "match", scrutinee: s, arms, otherwise: n.otherwise ? go(n.otherwise) : null }); }
      case "fold": { const s = go(n.scrutinee); return mk({ kind: "fold", scrutinee: s, arms: n.arms.map(go) }); }
      case "arm": { const binds = n.binds.map(go); const results = n.results.map((r) => (r ? go(r) : null)); return mk({ kind: "arm", variant: n.variant, binds, results, body: go(n.body) }); }
      default: return mk({ ...n, id: undefined } as unknown as NodeData);
    }
  };
  const mk = (d: NodeData): Id => { const id = freshId(); const { id: _, ...rest } = d as NodeData & { id?: Id }; nodes[id] = { id, ...rest } as Node; return id; };
  return go(root);
}

// ---------------------------------------------------------------- copy and paste
//
// A copied piece is its nodes and the names of what it binds. Pasted into a
// hole it gets fresh ids, so the copy is a new piece with the same shape;
// variables it binds itself come along, variables from outside are kept
// where the hole can see them and become holes where it can't, and anything
// the program doesn't have (a definition from another program) becomes a
// hole too. Then it's type-checked like any other edit.

export interface Clip { nodes: Record<Id, Node>; root: Id; names: Names }

export function copyOf(code: Code, names: Names, id: Id): Clip {
  const ids = subtree(code, id);
  return { nodes: Object.fromEntries(ids.map((x) => [x, code.nodes[x]])), root: id, names: Object.fromEntries(ids.filter((x) => names[x] !== undefined).map((x) => [x, names[x]])) };
}

export function paste(code: Code, names: Names, info: Info, defId: Id, clip: Clip, hole: Id): TEdit {
  if (code.nodes[hole]?.kind !== "hole") return { ok: false, reason: "select a hole to paste into" };
  const scope = new Set(scopeAt(code, defId, hole));
  const nodes = copyNodes(code.nodes);
  const nn = { ...names };
  const map = new Map<Id, Id>();
  let lost = 0;
  const mk = (d: NodeData, id = freshId()): Id => { nodes[id] = { id, ...d } as Node; return id; };
  const bind = (b: Id): Id => { const nb = mk({ kind: "binder" }); map.set(b, nb); if (clip.names[b] !== undefined) nn[nb] = clip.names[b]; return nb; };
  const go = (id: Id, at = freshId()): Id => {
    const n = clip.nodes[id];
    if (isUse(n)) {
      const target = useTarget(clip.nodes, n);
      if (!code.nodes[target]) { lost++; return mk({ kind: "hole" }, at); }
      const given = Object.fromEntries(Object.entries(n.given).map(([k, g]) => [k, go(g)]));
      return mk(useCopy((d) => mk(d), target, given, n, go, bind), at);
    }
    switch (n.kind) {
      case "ref": {
        if (map.has(n.target)) return mk({ kind: "ref", target: map.get(n.target)! }, at);
        const t = code.nodes[n.target];
        if (!t || (t.kind === "binder" && !scope.has(n.target))) { lost++; return mk({ kind: "hole" }, at); }
        return mk({ kind: "ref", target: n.target }, at);
      }
      case "call": { const fn = go(n.fn); return mk({ kind: "call", fn, args: n.args.map((a) => go(a)) }, at); }
      case "lambda": { const params = n.params.map(bind); return mk({ kind: "lambda", params, body: go(n.body) }, at); }
      case "match": case "fold": {
        if (n.arms.some((a) => !code.nodes[(clip.nodes[a] as NodeOf<"arm">).variant])) { lost++; return mk({ kind: "hole" }, at); }
        const scrutinee = go(n.scrutinee);
        const arms = n.arms.map((a) => {
          const arm = clip.nodes[a] as NodeOf<"arm">;
          const binds = arm.binds.map(bind);
          const results = arm.results.map((r) => (r ? bind(r) : null));
          return mk({ kind: "arm", variant: arm.variant, binds, results, body: go(arm.body) });
        });
        return n.kind === "match" ? mk({ kind: "match", scrutinee, arms, otherwise: n.otherwise ? go(n.otherwise) : null }, at) : mk({ kind: "fold", scrutinee, arms }, at);
      }
      case "lit": return mk({ kind: "lit", value: n.value }, at);
      default: return mk({ kind: "hole" }, at);
    }
  };
  // The root takes the hole's id, so what was attached to the hole stays.
  go(clip.root, hole);
  const note = `Pasted a copy.${lost ? ` ${lost} part${lost === 1 ? "" : "s"} that can't be reached here became hole${lost === 1 ? "" : "s"}.` : ""}`;
  return guardTyped(info, { nodes, defs: code.defs }, nn, hole, note);
}

// Case split: replace an expression by a match on a variable, with one arm
// per case of its type, each starting as a copy of the expression. The
// arms come from the type, so no case is missing; each copy can then be
// changed for its case.
// `as`: the data type to split on, for a variable whose type nothing has
// fixed yet (a new function's input): the split fixes it (BACKLOG I116).
export function splitOn(code: Code, names: Names, info: Info, expr: Id, on: Id, as?: Id): TEdit {
  const type = dataTypeOf(code, info, on) ?? (as && untyped(info, on) ? as : null);
  if (!type) return { ok: false, reason: "that variable's type has no cases" };
  const nodes = copyNodes(code.nodes);
  const nn = { ...names };
  const td = code.nodes[(code.nodes[type] as NodeOf<"def">).body!] as NodeOf<"typedef">;
  const mk = (d: NodeData): Id => { const id = freshId(); nodes[id] = { id, ...d } as Node; return id; };
  const arms = td.variants.map((v) => {
    const binds = (code.nodes[v] as NodeOf<"variant">).fields.map((f) => { const b = mk({ kind: "binder" }); nn[b] = names[f] ?? display[f] ?? "field"; return b; });
    return mk({ kind: "arm", variant: v, binds, results: binds.map(() => null), body: copyTree(code, nodes, nn, expr) });
  });
  const scrutinee = mk({ kind: "ref", target: on });
  const next = replace({ nodes, defs: code.defs }, expr, () => ({ kind: "match", scrutinee, arms, otherwise: null }));
  return guardTyped(info, next, nn, expr, `Split on ${names[on] ?? "it"}: one case per ${display[type] ?? names[type] ?? "variant"}, each a copy to change.`);
}

// A value written as a match on values reads it (L164c): "set", 3, −1,
// 0.5. Null for anything else.
export function valueLiteral(text: string): { value: string | number; whole: boolean } | null {
  const t = text.trim();
  if (/^"(?:[^"\\]|\\.)*"$/.test(t)) { try { return { value: nfc(JSON.parse(t) as string), whole: false }; } catch { return null; } }
  const n = t.replace(/^[−-]/, "-");
  if (/^-?\d+$/.test(n)) return { value: Number(n), whole: true };
  if (/^-?\d*\.\d+(e[+-]?\d+)?$|^-?\d+e[+-]?\d+$/i.test(n)) return { value: Number(n), whole: false };
  return null;
}

// Split on a value by the values written (L164c): one case per value,
// each a copy of the part, and the otherwise one too, as a split on a
// type's cases does; the MCP's split and its text `match op "+" → …`.
export function splitOnValues(code: Code, names: Names, info: Info, expr: Id, on: Id, values: string[]): TEdit {
  if (!values.length) return { ok: false, reason: "a match on values needs a value to match" };
  const read = values.map((v) => ({ text: v.trim(), lit: valueLiteral(v) }));
  const bad = read.find((r) => !r.lit);
  if (bad) return { ok: false, reason: `a case of a match on values is a literal ("set", 3, 0.5), not ${bad.text}` };
  const seen = new Set<string>();
  for (const r of read) { const k = JSON.stringify(r.lit!.value); if (seen.has(k)) return { ok: false, reason: `the value ${r.text} is written twice` }; seen.add(k); }
  const t = info.typeOf.get(on), r = t ? info.subst.resolve(t) : undefined;
  const of = r?.t === "con" ? r.id : undefined;
  const nodes = copyNodes(code.nodes);
  const nn = { ...names };
  const mk = (d: NodeData): Id => { const id = freshId(); nodes[id] = { id, ...d } as Node; return id; };
  const arms = read.map(({ lit }) => {
    const v = lit!.value;
    const value = mk(typeof v === "string" ? { kind: "lit", value: v } : lit!.whole && of !== NUMBER ? { kind: "lit", value: v, of: INT } : { kind: "lit", value: v, of: NUMBER });
    return mk({ kind: "arm", variant: value, value, binds: [], results: [], body: copyTree(code, nodes, nn, expr) });
  });
  const otherwise = copyTree(code, nodes, nn, expr);
  const scrutinee = mk({ kind: "ref", target: on });
  const next = replace({ nodes, defs: code.defs }, expr, () => ({ kind: "match", scrutinee, arms, otherwise }));
  return guardTyped(info, next, nn, expr, `Split on ${names[on] ?? "it"} by value: one case per value written, then otherwise, each a copy to change.`);
}

// Nested patterns (PATTERNS.md "Editing"). Match deeper: a field in a
// row's pattern opens into its type's cases, each row starting as a copy
// of the row's body. Split on it, from the field.
export function matchDeeper(code: Code, names: Names, info: Info, field: Id): TEdit {
  const arm = nodeValues(code.nodes).find((n): n is NodeOf<"arm"> => n.kind === "arm" && n.binds.includes(field));
  if (!arm) return { ok: false, reason: "it isn't a field of a case" };
  if (subtree(code, arm.body).some((x) => (code.nodes[x] as { target?: Id }).target === field)) return { ok: false, reason: `its row reads ${names[field] ?? "it"} whole, so it can't open into its cases` };
  const r = splitOn(code, names, info, arm.body, field);
  return r.ok ? { ...r, note: `Matched deeper on ${names[field] ?? "it"}: its place in the pattern opens into its cases, each a copy to change.` } : r;
}

// Join cases, its inverse: a match whose cases all give the same value,
// reading none of their own fields, is that value.
export function joinCases(code: Code, names: Names, info: Info, match: Id): TEdit {
  const m = code.nodes[match];
  if (m?.kind !== "match") return { ok: false, reason: "it isn't a match" };
  const arms = m.arms.map((a) => code.nodes[a] as NodeOf<"arm">);
  const bodies = [...arms.map((a) => a.body), ...(m.otherwise ? [m.otherwise] : [])];
  if (!bodies.length || !parentOf(code, match)) return { ok: false, reason: "it has nothing to join" };
  const reads = (root: Id, binds: Id[]) => subtree(code, root).some((x) => binds.includes((code.nodes[x] as { target?: Id }).target!));
  if (arms.some((a) => reads(a.body, a.binds))) return { ok: false, reason: "a case reads its own fields" };
  if (new Set(bodies.map((b) => shape(code, b))).size > 1) return { ok: false, reason: "its cases give different values" };
  return guardTyped(info, collect(swapIn(code, match, bodies[0])), names, bodies[0], `Joined the cases: they all gave ${bodies.length > 1 ? "the same value" : "one value"}, so the match is gone and its place in the pattern closes up.`);
}

// Use a variable in an input: the input's current contents are replaced by
// a reference to it. Refused when it isn't in scope there or doesn't fit.
export function useVar(code: Code, names: Names, info: Info, defId: Id, binder: Id, slot: Id): TEdit {
  const cur = code.nodes[slot];
  if (cur?.kind === "ref" && cur.target === binder) return { ok: false, reason: "already that" };
  if (!scopeAt(code, defId, slot).includes(binder)) return { ok: false, reason: `${display[binder] ?? names[binder] ?? "it"} isn't in scope here` };
  // A tuple of as many parts as the node's empty inputs fills them all.
  const all = spreadInto(code, names, info, binder, slot);
  if (all?.ok) return all;
  const next = collect(replace(code, slot, () => ({ kind: "ref", target: binder })));
  return guardTyped(info, next, names, slot, `Wired ${display[binder] ?? names[binder] ?? "the variable"} in. Same as picking it from the palette: by id, type-checked.`);
}

// A tuple wired onto a node whose inputs are all empty fills them all
// (E167d, PORTS-2026-11-01.md §5): f(p) for f(x, y), as the checker reads
// it (L128a). Null when it isn't that: not a tuple of as many parts as the
// node has inputs, or an input already filled.
function spreadInto(code: Code, names: Names, info: Info, binder: Id, slot: Id): TEdit | null {
  const t = info.typeOf.get(binder), z = t && info.subst.zonk(t);
  const at = parentOf(code, slot), p = at && code.nodes[at.parent];
  if (z?.t !== "con" || !/^std\.tuple\d$/.test(z.id) || !isCall(p) || !p.args.includes(slot)) return null;
  if (p.args.length !== z.args.length || p.args.some((a) => code.nodes[a]?.kind !== "hole")) return null;
  const r = freshId();
  const next = collect(replace({ ...code, nodes: withNodes(code.nodes, { [r]: { id: r, kind: "ref", target: binder } }) }, p.id, () => ({ kind: "call", fn: p.fn, args: [r] })));
  const nm = display[binder] ?? names[binder] ?? "it";
  return guardTyped(info, next, names, p.id, `Wired ${nm} in as all ${p.args.length} inputs: its parts, in order.`);
}

// A call turned around (E168, PORTS-2026-11-01.md §3): one input swaps
// sides with the result. What went into that input is now the result
// given, and the node gives what that input would have to be, as a solve
// does. f(a, b) with b turned becomes `solve f given a and the result b,
// for b'`: the wire into b now feeds the result, the wire out carries b'.
// Turned back, it is the call again. Only a definition's call (a builtin
// has no body to run backwards), one result, every input filled; refused
// when what reads it no longer type-checks (a Choice where one value was).
export function turnable(code: Code, call: Id): { def: NodeOf<"def">; params: Id[] } | null {
  const n = code.nodes[call];
  if (!isCall(n)) return null;
  const f = code.nodes[n.fn];
  const d = f?.kind === "ref" ? code.nodes[f.target] : null;
  if (d?.kind !== "def" || !d.body || portsOf(code.nodes, (f as NodeOf<"ref">).target)?.condition) return null;
  const lam = code.nodes[d.body];
  if (lam?.kind !== "lambda" || lam.params.length !== n.args.length || !n.args.length) return null;
  return { def: d, params: lam.params };
}

// Whether input k can be worked out from the result at all, in plain
// words (BACKLOG I129): the value given as the result must be of the
// result's type, and what's worked out stands where the result was. The
// menu leaves out the turns this rules out; it's cheap, from the types.
export function turnMismatch(code: Code, names: Names, info: Info | null, call: Id, k: number): string | null {
  const t = turnable(code, call), n = code.nodes[call];
  if (!t || !isCall(n)) return null;
  const res = typeOf(info, call, names), inp = typeOf(info, n.args[k], names);
  if (!res || !inp || res === inp) return null;
  const nm = (id: Id) => names[id] ?? display[id] ?? "it";
  return `${nm(t.def.id)} gives ${an(res)}, and ${nm(t.params[k])} takes ${an(inp)}: the one can't stand for the other`;
}
const an = (t: string) => (/^[AEIOU]/.test(t) ? `an ${t}` : `a ${t}`);

export function turnAround(code: Code, names: Names, info: Info, call: Id, k: number): TEdit {
  const t = turnable(code, call);
  if (!t) return { ok: false, reason: "only a call of a definition with one result can be turned around" };
  const n = code.nodes[call] as Call;
  if (n.args.some((a) => code.nodes[a]?.kind === "hole")) return { ok: false, reason: "fill its inputs first: the one turned becomes the result given, the others stay given" };
  const mismatch = turnMismatch(code, names, info, call, k);
  if (mismatch) return { ok: false, reason: mismatch };
  const p = t.params[k], nm = (id: Id) => names[id] ?? display[id] ?? "it";
  // A use with no body (L211): it gives the one port not given, p.
  const fn = freshId();
  const given: Record<string, Id> = { out: n.args[k] };
  t.params.forEach((q, i) => { if (i !== k) given[q] = n.args[i]; });
  const next = replace(code, call, (): NodeData => ({ kind: "call", fn, given }));
  next.nodes[fn] = { id: fn, kind: "ref", target: t.def.id };
  // A search that can't get from the result back to this input (split:
  // nothing gives sum), said as what it means.
  try {
    const sv = next.nodes[call] as Use;
    const v = planSolve(next, sv).mode === "relational" ? solveMode(next, sv, names) : null;
    const stuck = v?.stuck.filter((x) => x !== "a hole") ?? [];
    if (stuck.length) {
      const none = stuck.find((x) => x.startsWith("nothing gives"));
      return { ok: false, reason: none ? `${nm(t.def.id)} can't work out ${nm(p)} from its result: nothing in its body gives ${none.slice("nothing gives ".length)} back when the rest is given` : `${nm(t.def.id)} can't work out ${nm(p)} from its result: ${stuck[0]} never gets what it needs` };
    }
  } catch {}
  return guardTyped(info, next, names, call, `Turned ${nm(t.def.id)} around: what went into ${nm(p)} is now its result, given, and it works out ${nm(p)}. Double-click what it gives, or use its menu, to turn it back; Undo does too.`);
}

// The other way: a solve that works out one input of a definition from
// its result and the rest, and gives just that, is the call again.
export function turnBack(code: Code, names: Names, info: Info, solve: Id): TEdit {
  const n = code.nodes[solve];
  if (!isUse(n)) return { ok: false, reason: "it isn't turned around" };
  const d = code.nodes[useTarget(code.nodes, n)], lam = d?.kind === "def" && d.body ? code.nodes[d.body] : null;
  // What it works out: with no body (L211) the ports it produces, else
  // what it binds, given back as they are.
  const bound = n.body === undefined ? answerKeys(code, n) : Object.keys(n.binds ?? {});
  if (lam?.kind !== "lambda" || bound.length !== 1 || bound[0] === "out" || !("out" in n.given)) return { ok: false, reason: "it works out more than one input, or the result" };
  const body = n.body === undefined ? null : code.nodes[n.body];
  if (n.body !== undefined && (body?.kind !== "ref" || body.target !== n.binds?.[bound[0]])) return { ok: false, reason: "it does more with what it works out than give it" };
  if (lam.params.some((q) => q !== bound[0] && !(q in n.given))) return { ok: false, reason: "not every other input is given" };
  const fn = freshId();
  const next = replace(code, solve, () => ({ kind: "call", fn, args: lam.params.map((q) => (q === bound[0] ? n.given.out : n.given[q])) }));
  next.nodes[fn] = { id: fn, kind: "ref", target: d!.id };
  return guardTyped(info, collect(next), names, solve, `Turned ${names[d!.id] ?? display[d!.id] ?? "it"} back: a call again, its result out.`);
}

// ---------------------------------------------------------------- dots
//
// A let is a dot on a wire, as in a node editor: one value, branching to
// every place that uses it. In the tree that is `let b = value in body`,
// where the binder b *is* the dot: the shared output. Its name lives in
// names.json like any other, so it can have none; then the views show a
// handle (•1, •2) that is never stored.

const lets = (code: Code, defId: Id): Call[] => {
  const out: Call[] = [];
  const def = code.nodes[defId] as NodeOf<"def">;
  const stack = def.body ? [def.body] : [];
  while (stack.length) {
    const n = code.nodes[stack.pop()!];
    if (!n) continue;
    if (isUse(n)) { stack.push(...(n.body ? [n.body] : []), ...Object.values(n.given).reverse()); continue; }
    if (isCall(n) && code.nodes[n.fn]?.kind === "lambda") out.push(n);
    if (isCall(n)) stack.push(...[...n.args, n.fn].reverse());
    else if (n.kind === "lambda") stack.push(n.body);
    else if (n.kind === "match" || n.kind === "fold") stack.push(...(n.kind === "match" && n.otherwise ? [n.otherwise] : []), ...[...n.arms].reverse(), n.scrutinee);
    else if (n.kind === "arm") stack.push(n.body);
  }
  return out;
};

export const isDot = (code: Code, defId: Id, b: Id) => lets(code, defId).some((l) => (code.nodes[l.fn] as NodeOf<"lambda">).params.includes(b));

// Display handles for dots without a name, in reading order.
// What some ref reads, once per version of the code (I135: every redraw
// walked all the nodes for it).
const readSets = new WeakMap<Code["nodes"], Set<Id>>();
function readTargets(code: Code): Set<Id> {
  let r = readSets.get(code.nodes);
  if (!r) readSets.set(code.nodes, (r = refTargets(code)));
  return r;
}
export function dotHandles(code: Code, defId: Id, names: Names): Names {
  const out: Names = {};
  let k = 0;
  // A step done for what it does, filled and read by nothing, reads as the
  // step itself, for each(…), not ‹•1› = for each(…) (E183); while its
  // value is a hole, the handle is how to reach it.
  const read = readTargets(code);
  for (const l of lets(code, defId)) (code.nodes[l.fn] as NodeOf<"lambda">).params.forEach((p, i) => {
    if (names[p] !== undefined || (!read.has(p) && code.nodes[l.args[i]]?.kind !== "hole")) return;
    out[p] = `•${++k}`;
  });
  return out;
}

export const usesOf = (code: Code, b: Id): Id[] => nodesOfKindIn(code.nodes, "ref").filter((n) => n.kind === "ref" && n.target === b).map((n) => n.id);

// The innermost body around `slot` (a function's, a case's, a let's): a
// let put there sees what `slot` sees, since only bodies bind names.
function bodyAround(code: Code, defId: Id, slot: Id): Id | null {
  return bodiesAround(code, defId, slot)?.at(-1) ?? null;
}

// Every body on the way down to `slot`, outermost first.
function bodiesAround(code: Code, defId: Id, slot: Id): Id[] | null {
  const walk = (n: Id, r: Id[]): Id[] | null => {
    if (n === slot) return r;
    const x = code.nodes[n];
    if (isUse(x)) { for (const g of Object.values(x.given)) { const f = walk(g, r); if (f) return f; } return x.body ? walk(x.body, [...r, x.body]) : null; }
    switch (x?.kind) {
      case "lambda": return walk(x.body, [...r, x.body]);
      case "call": for (const c of [x.fn, ...x.args]) { const f = walk(c, r); if (f) return f; } return null;
      case "match": case "fold": {
        const f = walk(x.scrutinee, r);
        if (f) return f;
        for (const a of x.arms) { const ab = (code.nodes[a] as NodeOf<"arm">).body; const g = walk(ab, [...r, ab]); if (g) return g; }
        return x.kind === "match" && x.otherwise ? walk(x.otherwise, [...r, x.otherwise]) : null;
      }
      default: return null;
    }
  };
  const def = code.nodes[defId] as NodeOf<"def">;
  return def?.body ? walk(def.body, [def.body]) : null;
}

// Where the run of steps `slot` is in starts: the definition's body, or a
// case's, not counting the bodies of functions passed as values (first's
// else, a map's function). A value added there is in scope for every step
// of the run, as a let written at the top of the block would be (Ersagun
// 2026-10-27: a value added before 300 in colour wasn't in scope at 600
// or 299).
function stepAround(code: Code, defId: Id, slot: Id): Id | null {
  const walk = (n: Id, at: Id): Id | null => {
    if (n === slot) return at;
    const x = code.nodes[n];
    if (isUse(x)) { for (const g of Object.values(x.given)) { const f = walk(g, at); if (f) return f; } return x.body ? walk(x.body, x.body) : null; }
    switch (x?.kind) {
      // A function passed as a value: its body is no step of this one.
      case "lambda": return walk(x.body, at);
      case "call": {
        const f = code.nodes[x.fn];
        // A let: the steps after it are the same run of steps.
        if (f?.kind === "lambda") { const b = walk(f.body, at); if (b) return b; }
        else { const b = walk(x.fn, at); if (b) return b; }
        for (const a of x.args) { const b = walk(a, at); if (b) return b; }
        return null;
      }
      case "match": case "fold": {
        const f = walk(x.scrutinee, at);
        if (f) return f;
        for (const a of x.arms) { const ab = (code.nodes[a] as NodeOf<"arm">).body; const g = walk(ab, ab); if (g) return g; }
        return x.kind === "match" && x.otherwise ? walk(x.otherwise, x.otherwise) : null;
      }
      default: return null;
    }
  };
  const def = code.nodes[defId] as NodeOf<"def">;
  const top = def?.body ? code.nodes[def.body] : null;
  if (!top) return null;
  return top.kind === "lambda" ? walk(top.body, top.body) : walk(top.id, top.id);
}

// Put a dot on the wire out of `slot`: its value moves to a dot at the start
// of the innermost body around it (a function's, a case's, a let's), where
// everything after can reach it, and the wire runs from the dot to where the
// value was. Nothing in scope changes on the way up: only bodies bind names.
export function addDot(code: Code, names: Names, info: Info, defId: Id, slot: Id): TEdit {
  const cur = code.nodes[slot];
  if (!cur) return { ok: false, reason: "nothing there" };
  if (cur.kind === "hole") return { ok: false, reason: "a hole has no value to share yet" };
  if (cur.kind === "ref" && code.nodes[cur.target]?.kind === "binder") return { ok: false, reason: "that wire already comes from a variable: drag from it instead" };
  const at = bodyAround(code, defId, slot);
  if (!at) return { ok: false, reason: "that isn't inside this definition" };
  const dot = freshId(), use = freshId(), lam = freshId(), let_ = freshId();
  // Point the body's parent at the let first, then the value's at the use,
  // so each node has exactly one parent when the next swap looks.
  let next = swapIn(code, at, let_);
  if (at !== slot) next = swapIn(next, slot, use);
  next.nodes[dot] = { id: dot, kind: "binder" };
  next.nodes[use] = { id: use, kind: "ref", target: dot };
  next.nodes[lam] = { id: lam, kind: "lambda", params: [dot], body: at === slot ? use : at };
  next.nodes[let_] = { id: let_, kind: "call", fn: lam, args: [slot] };
  return guardTyped(info, next, names, dot, "Put a dot on that wire. Drag from the dot to any input it can reach to use the same value there; naming it is optional.");
}

// One part and all it holds, as the group makeFunction takes: everything in
// it but the variables that come in from around it, which are its inputs
// (I9083: its calls alone left out a function between two of them, which
// cut the part to pieces). Nothing when it holds
// no call to make one of, or is a function already.
export function wholePart(code: Code, id: Id): Id[] {
  const all = subtree(code, id), own = new Set(all.filter((x) => code.nodes[x]?.kind === "binder"));
  if (!isExpression(code, id) || code.nodes[id].kind === "lambda" || !all.some((x) => isCall(code.nodes[x]))) return [];
  return all.filter((x) => { const n = code.nodes[x]; return !own.has(x) && !(n?.kind === "ref" && code.nodes[n.target]?.kind === "binder" && !own.has(n.target)); });
}

// A group made into a function, called where it was (BACKLOG E146): the
// group's nodes become the body of a function named part, defined in the
// innermost body around them (where it sees what they saw), and called in
// their place. What's wired into the group from outside becomes the
// call's inputs, in reading order. Undo puts it back.
// Several values out (E149) leave together as a record of their own type,
// Part results, made at the end of part; where each was, its field is read.
export function makeFunction(code: Code, names: Names, info: Info, defId: Id, members: Id[]): TEdit & { fn?: Id } {
  const inDef = new Set(subtree(code, defId));
  const kinds = ["lit", "ref", "call", "lambda", "match", "fold", "hole"];
  if (members.some((m) => code.nodes[m]?.kind === "binder")) return { ok: false, reason: "a dot is in the group: a function's body can't hold a dot the rest still uses. Leave the dot out of the group" };
  const own = members.filter((m) => inDef.has(m) && kinds.includes(code.nodes[m]?.kind));
  if (!own.length) return { ok: false, reason: "nothing in the group is part of this definition" };
  // A frame in the group (a function, a match) brings all it holds.
  const region = new Set(own.flatMap((m) => (["lambda", "match", "fold"].includes(code.nodes[m].kind) ? subtree(code, m) : [m])));
  const parent = (id: Id) => parentAt(code, id)?.parent;
  // In the order the text reads: a let's value before what follows it.
  const order: Id[] = [];
  const walk = (id: Id) => {
    const n = code.nodes[id];
    if (!n) return;
    order.push(id);
    const cs = children(n);
    (isCall(n) && code.nodes[n.fn]?.kind === "lambda" ? [...n.args, n.fn] : cs).forEach(walk);
  };
  walk(defId);
  const roots = [...region].filter((m) => kinds.includes(code.nodes[m].kind) && !region.has(parent(m) ?? "")).sort((x, y) => order.indexOf(x) - order.indexOf(y));
  const one = roots.length === 1;
  if (one && code.nodes[roots[0]].kind === "lambda" && region.size === subtree(code, roots[0]).length) return { ok: false, reason: "it's a function already" };
  // What comes in: each child of the group's nodes that isn't in it.
  // A literal, a called function and a definition's name stay in: they're
  // drawn on the node, not wired to it.
  const wire = (x: Id) => { const n = code.nodes[x]; return kinds.includes(n?.kind) && n.kind !== "lit" && !(n.kind === "ref" && code.nodes[n.target]?.kind !== "binder") && parentAt(code, x)?.slot !== "fn"; };
  const inputs = roots.flatMap((r) => readingOrder(code, r)).filter((x) => !region.has(x) && region.has(parent(x) ?? "") && wire(x));
  if (inputs.some((x) => { const held = new Set(subtree(code, x)); return roots.some((r) => held.has(r)); })) return { ok: false, reason: "one picked part is inside another through something that isn't picked: pick what's between them too" };
  // Where part goes: the innermost body around every value out.
  const paths = roots.map((r) => bodiesAround(code, defId, r));
  if (paths.some((p) => !p)) return { ok: false, reason: "that isn't inside this definition" };
  let at: Id | null = null;
  for (let i = 0; paths.every((p) => p![i] !== undefined && p![i] === paths[0]![i]); i++) at = paths[0]![i];
  if (!at) return { ok: false, reason: "that isn't inside this definition" };
  // What comes in must be there already where part is called.
  const seen = new Set(scopeAt(code, defId, at));
  const late = inputs.flatMap((x) => subtree(code, x)).map((x) => code.nodes[x]).find((n) => n.kind === "ref" && code.nodes[n.target]?.kind === "binder" && !seen.has(n.target) && !subtree(code, inputs.find((i) => subtree(code, i).includes(n.id))!).includes(n.target));
  if (late) return { ok: false, reason: `${names[(late as NodeOf<"ref">).target] ?? "a value"} comes in, but it's worked out after the first value going out: put it in the group, or group less` };
  // Each value out's type, for the record's fields.
  const spec = (t: Type): { target: Id; args: unknown[] } | null => { const r = info.subst.resolve(t); if (r.t !== "con") return null; const as = r.args.map(spec); return as.every(Boolean) ? { target: r.id, args: as } : null; };
  // Up to eight values go out as a tuple (E165, L128a): no type of its
  // own is made; more than eight still make a record type, Part results.
  const tuple = !one && roots.length <= TUPLE_MAX;
  const types = one || tuple ? [] : roots.map((r) => { const t = info.typeOf.get(r); return t ? spec(t) : null; });
  if (types.some((t) => !t)) return { ok: false, reason: "a value going out is a function, or of no one type yet: for now several values out each hold a plain type" };
  const fn = freshId(), lam = freshId(), call = freshId(), fref = freshId(), outer = freshId(), let_ = freshId();
  // The same variable wired in twice (time · time) is one input.
  const keyOf = (x: Id) => { const n = code.nodes[x]; return n.kind === "ref" && code.nodes[n.target]?.kind === "binder" ? `v ${n.target}` : x; };
  const firsts = inputs.filter((x, i) => inputs.findIndex((y) => keyOf(y) === keyOf(x)) === i);
  const params = firsts.map(() => freshId());
  const nn: Names = { ...names, [fn]: "part" };
  // Each input takes the name of what comes in (speed, not speed₂): inside
  // part the outer one isn't used, so the plain name reads right (QA8 L2).
  firsts.forEach((x, i) => { const n = code.nodes[x]; const nm = n.kind === "ref" ? names[n.target] : undefined; if (nm && nm !== "_") nn[params[i]] = nm; });
  let next = swapIn(code, at, let_);
  // Where each value out was: the call itself, or its field of the record.
  const p = freshId(), pLet = freshId(), pLam = freshId();
  const ctor = freshId(), tdef = freshId(), fields = roots.map(() => freshId());
  const outs = one ? [call] : roots.map((_, i) => freshId());
  roots.forEach((r, i) => { if (r !== at) next = swapIn(next, r, outs[i]); });
  for (const x of inputs) {
    const r = freshId();
    next = swapIn(next, x, r);
    next.nodes[r] = { id: r, kind: "ref", target: params[firsts.findIndex((y) => keyOf(y) === keyOf(x))] };
  }
  // A variable that comes in and is also read inside a frame in the group
  // (a function, a match) is the same input there (I4061): Make definition
  // gave it a second one.
  for (const x of region) {
    const n = next.nodes[x], i = n?.kind === "ref" ? firsts.findIndex((y) => keyOf(y) === `v ${n.target}`) : -1;
    if (i >= 0) next.nodes[x] = { ...(n as NodeOf<"ref">), target: params[i] };
  }
  for (const q of params) next.nodes[q] = { id: q, kind: "binder" };
  next.nodes[fn] = { id: fn, kind: "binder" };
  next.nodes[fref] = { id: fref, kind: "ref", target: fn };
  next.nodes[call] = { id: call, kind: "call", fn: fref, args: firsts };
  const rest = roots.includes(at) ? outs[roots.indexOf(at)] : at;
  if (one) next.nodes[lam] = { id: lam, kind: "lambda", params, body: roots[0] };
  else if (tuple) {
    // The tuple: (drift, drop), each read where it was by its place, and
    // the function's result ports named for where each went (L128b), so
    // its frame has an output each and a read shows as results.drift.
    const n = roots.length, nodes = next.nodes;
    const mk = freshId(), cref = freshId();
    nodes[cref] = { id: cref, kind: "ref", target: tupleVariant(n) };
    nodes[mk] = { id: mk, kind: "call", fn: cref, args: roots };
    const outNames = roots.map((r, i) => { const at_ = parentAt(code, r); const l = at_ && code.nodes[at_.parent]; const f = isCall(l) && code.nodes[l.fn]?.kind === "lambda" ? (code.nodes[l.fn] as NodeOf<"lambda">).params[at_!.index ?? 0] : undefined; return f && names[f] && names[f] !== "_" ? names[f] : `value ${i + 1}`; });
    const results = roots.map(() => freshId());
    results.forEach((b, i) => { nodes[b] = { id: b, kind: "binder" }; nn[b] = outNames[i]; });
    nodes[lam] = { id: lam, kind: "lambda", params, body: mk, results };
    roots.forEach((_, i) => {
      const fr = freshId(), pr = freshId();
      nodes[fr] = { id: fr, kind: "ref", target: tuplePart(n, i) };
      nodes[pr] = { id: pr, kind: "ref", target: p };
      nodes[outs[i]] = { id: outs[i], kind: "call", fn: fr, args: [pr] };
    });
    nodes[p] = { id: p, kind: "binder" };
    nn[p] = "results";
    nodes[pLam] = { id: pLam, kind: "lambda", params: [p], body: rest };
    nodes[pLet] = { id: pLet, kind: "call", fn: pLam, args: [call] };
  } else {
    // The record: Part results, one field per value out, named for where
    // it went (drift, drop) or by its place.
    const names_ = roots.map((r, i) => { const at_ = parentAt(code, r); const l = at_ && code.nodes[at_.parent]; const f = isCall(l) && code.nodes[l.fn]?.kind === "lambda" ? (code.nodes[l.fn] as NodeOf<"lambda">).params[at_!.index ?? 0] : undefined; return f && names[f] && names[f] !== "_" ? names[f] : `value ${i + 1}`; });
    const { nodes, add } = { nodes: next.nodes, add: (n: NodeData) => { const id = freshId(); nodes[id] = { ...n, id } as Node; return id; } };
    const build = (t: { target: Id; args: unknown[] }): Id => add({ kind: "tref", target: t.target, args: (t.args as { target: Id; args: unknown[] }[]).map(build) });
    fields.forEach((f, i) => { nodes[f] = { id: f, kind: "field", type: build(types[i]!) }; nn[f] = names_[i]; });
    nodes[ctor] = { id: ctor, kind: "variant", fields };
    const td = add({ kind: "typedef", params: [], variants: [ctor] });
    nodes[tdef] = { id: tdef, kind: "def", body: td };
    let tname = "Part results";
    for (let k = 2; Object.values(names).includes(tname); k++) tname = `Part results ${k}`;
    nn[tdef] = tname;
    nn[ctor] = tname.toLowerCase();
    next = { nodes, defs: [...next.defs, tdef] };
    const mk = freshId(), cref = freshId();
    nodes[cref] = { id: cref, kind: "ref", target: ctor };
    nodes[mk] = { id: mk, kind: "call", fn: cref, args: roots };
    nodes[lam] = { id: lam, kind: "lambda", params, body: mk };
    roots.forEach((_, i) => {
      const fr = freshId(), pr = freshId();
      nodes[fr] = { id: fr, kind: "ref", target: fields[i] };
      nodes[pr] = { id: pr, kind: "ref", target: p };
      nodes[outs[i]] = { id: outs[i], kind: "call", fn: fr, args: [pr] };
    });
    nodes[p] = { id: p, kind: "binder" };
    nn[p] = "results";
    nodes[pLam] = { id: pLam, kind: "lambda", params: [p], body: rest };
    nodes[pLet] = { id: pLet, kind: "call", fn: pLam, args: [call] };
  }
  next.nodes[outer] = { id: outer, kind: "lambda", params: [fn], body: one ? (at === roots[0] ? call : at) : pLet };
  next.nodes[let_] = { id: let_, kind: "call", fn: outer, args: [lam] };
  // An input that isn't a variable (0.5 · gravity) is named for the input
  // it fills, where that has a name (a definition's parameter); else it's
  // in, numbered among such inputs only: (speed, time, in1, in2), not in3
  // and in4 (BACKLOG I131).
  const fills = (x: Id): string | undefined => {
    const at = parentAt(code, x), c = at && code.nodes[at.parent];
    if (at?.slot !== "args" || !isCall(c)) return undefined;
    const f = code.nodes[c.fn], d = f?.kind === "ref" ? code.nodes[f.target] : undefined;
    const lam = d?.kind === "def" && d.body ? code.nodes[d.body] : undefined;
    const q = lam?.kind === "lambda" ? lam.params[at.index ?? 0] : undefined;
    return q && names[q] && names[q] !== "_" ? names[q] : undefined;
  };
  const unnamed = params.filter((_, i) => { const x = code.nodes[firsts[i]]; return !(x.kind === "ref" && names[x.target]); });
  const taken = new Set<string>();
  params.forEach((q, i) => {
    const x = code.nodes[firsts[i]];
    let nm = x.kind === "ref" && names[x.target] ? names[x.target] : fills(firsts[i]) ?? `in${unnamed.length > 1 ? unnamed.indexOf(q) + 1 : ""}`;
    for (let k = 2; taken.has(nm); k++) nm = `${nm.replace(/ \d+$/, "")} ${k}`;
    taken.add(nm);
    nn[q] = nm;
  });
  const what = one ? "" : tuple ? ` Its ${roots.length} values go out together, as one tuple, and each is read where it was.` : ` Its ${roots.length} values go out together as Part results, and each is read where it was.`;
  const r = guardTyped(info, collect(next), nn, fn, `Made it a function, part, called where it was${firsts.length ? ` with what came in: ${firsts.length} input${firsts.length === 1 ? "" : "s"}` : ""}.${what} Name it, fold it, or Undo to put it back.`);
  return r.ok ? { ...r, fn: lam } : r;
}

// A new value of its own, not wired anywhere yet: a dot holding a hole, as
// the first step of the definition's body (where everything in it can
// reach it). Fill the hole, then drag from the dot to wherever the value
// goes. It's how the graph adds a node in empty space without a node that
// belongs to nothing: every node is still part of the tree.
// With `before`, the step goes just before that part instead (one arm of a
// match, say: print the usage, then return 2).
export function addStep(code: Code, names: Names, info: Info, defId: Id, before?: Id): TEdit & { dot?: Id } {
  const def = code.nodes[defId] as NodeOf<"def">;
  const top = def?.body ? code.nodes[def.body] : null;
  if (!top) return { ok: false, reason: "this definition has no body yet: fill it first" };
  if (top.kind === "typedef") return { ok: false, reason: "a data type has no steps; add a case or a field instead" };
  if (before !== undefined && (!["lit", "ref", "call", "lambda", "match", "fold", "hole"].includes(code.nodes[before]?.kind) || isUse(code.nodes[before]) || !subtree(code, defId).includes(before)))
    return { ok: false, reason: "a step goes before a value of this definition" };
  const at = (before !== undefined ? stepAround(code, defId, before) : null) ?? (top.kind === "lambda" ? top.body : def.body!);
  const dot = freshId(), hole = freshId(), lam = freshId(), let_ = freshId();
  const next = swapIn(code, at, let_);
  next.nodes[dot] = { id: dot, kind: "binder" };
  next.nodes[hole] = { id: hole, kind: "hole" };
  next.nodes[lam] = { id: lam, kind: "lambda", params: [dot], body: at };
  next.nodes[let_] = { id: let_, kind: "call", fn: lam, args: [hole] };
  const r = guardTyped(info, next, names, hole, "Added a value: a dot holding a hole. Fill the hole, then drag from the dot to where the value goes.");
  return r.ok ? { ...r, dot } : r;
}

// An action's steps are a chain of lets (toplevel.ts, step order): a new
// step just before `step` is one more let, of a hole whose value nobody
// names, around the let `step` is the value of, or around the last step.
// Does this function do something, an effect in its type?
export function performs(info: Info, lam: Id): boolean {
  const t = info.typeOf.get(lam), r = t && info.subst.resolve(t);
  return r?.t === "fn" && info.subst.zonkRow(r.eff).effs.length > 0;
}

export function addActionStep(code: Code, names: Names, info: Info, step: Id): TEdit {
  const one = (id: Id | undefined) => { const n = id ? code.nodes[id] : undefined; return n?.kind === "lambda" && n.params.length === 1; };
  const at = parentOf(code, step), p = at ? code.nodes[at.parent] : undefined;
  const x = at?.slot === "args" && isCall(p) && p.args.length === 1 && one(p.fn) ? p.id
    : at?.slot === "body" && one(at.parent) && nodeValues(code.nodes).some((c) => isCall(c) && c.fn === at.parent && c.args.length === 1) ? step
    // A function whose whole body is one action, (e) => write(a, x): its
    // first step (E190).
    : at?.slot === "body" && p?.kind === "lambda" && isCall(code.nodes[step]) && performs(info, p.id) ? step
    : null;
  if (!x) return { ok: false, reason: "it isn't a step of an action" };
  const b = freshId(), hole = freshId(), lam = freshId(), let_ = freshId();
  const next = swapIn(code, x, let_);
  next.nodes[b] = { id: b, kind: "binder" };
  next.nodes[hole] = { id: hole, kind: "hole" };
  next.nodes[lam] = { id: lam, kind: "lambda", params: [b], body: x };
  next.nodes[let_] = { id: let_, kind: "call", fn: lam, args: [hole] };
  return guardTyped(info, next, { ...names, [b]: "_" }, hole, "Added a step before it: fill the hole with what to do there.");
}

// Which of a definition's ports are its results (RESULTS.md), kept in
// port order. With none it is the plain predicate again. The checker says
// whether the others pin them down.
export function setResults(code: Code, names: Names, info: Info, def: Id, results: Id[]): TEdit {
  const d = code.nodes[def] as NodeOf<"def">;
  const { results: _, ...lam } = code.nodes[d.body!] as NodeOf<"lambda">;
  const params = lam.params, rs = params.filter((p) => results.includes(p));
  const nodes = withNodes(code.nodes, { [lam.id]: rs.length ? { ...lam, results: rs } : lam });
  const nm = (id: Id) => names[id] ?? display[id] ?? id;
  return guardTyped(info, { ...code, nodes }, names, def, rs.length ? `${nm(def)} gives ${rs.map(nm).join(", ")} from ${params.filter((p) => !rs.includes(p)).map(nm).join(", ") || "nothing"}.` : `${nm(def)} has no results: a predicate on all its ports again.`);
}

// The reverse: a dot with one wire out goes back to being a plain wire.
export function removeDot(code: Code, names: Names, info: Info, defId: Id, dot: Id, loose?: { of: Record<Id, Id>; home: Record<Id, Id> }): LooseEdit {
  const l = lets(code, defId).find((c) => (code.nodes[c.fn] as NodeOf<"lambda">).params.includes(dot));
  if (!l) return { ok: false, reason: "that isn't a dot" };
  const uses = usesOf(code, dot);
  // A dot no wire leaves is a branching point with no branches: it goes,
  // and its value lies loose, greyed where it was (Ersagun 2026-11-14).
  // A step done for its effect (`_ = print(…)`) is not a dot to remove.
  if (uses.length === 0 && names[dot] === "_") return { ok: false, reason: "it is a step done for its effect, not a dot: Delete the step to drop it" };
  if (uses.length === 0 && !loose) return { ok: false, reason: "no wire leaves this dot" };
  if (uses.length === 0) return dropDot(code, names, info, defId, loose!.of, loose!.home, dot, "Removed the dot: no wire left it, so its value lies loose.");
  if (uses.length > 1) return { ok: false, reason: `it feeds ${uses.length} places; disconnect all but one first` };
  const lam = code.nodes[l.fn] as NodeOf<"lambda">;
  const i = lam.params.indexOf(dot);
  const value = l.args[i];
  let next: Code = { nodes: copyNodes(code.nodes), defs: code.defs };
  next.nodes[lam.id] = { ...lam, params: lam.params.filter((_, j) => j !== i) };
  next.nodes[l.id] = { ...l, args: l.args.filter((_, j) => j !== i) };
  next = swapIn(next, uses[0], value);
  if (lam.params.length === 1) next = swapIn(next, l.id, (next.nodes[lam.id] as NodeOf<"lambda">).body);
  const nn = { ...names };
  delete nn[dot];
  return guardTyped(info, collect(next), nn, value, "Removed the dot: the value is back on its one wire.");
}

// A dot nothing reads any more goes, and its value is set loose from the
// definition (drafts.ts): the value keeps its nodes, so the graph greys it
// where it is.
function dropDot(code: Code, names: Names, info: Info, defId: Id, of: Record<Id, Id>, home: Record<Id, Id>, dot: Id, note: string): LooseEdit {
  const l = lets(code, defId).find((c) => (code.nodes[c.fn] as NodeOf<"lambda">).params.includes(dot));
  if (!l) return { ok: false, reason: "that isn't a dot" };
  const lam = code.nodes[l.fn] as NodeOf<"lambda">;
  const i = lam.params.indexOf(dot), value = l.args[i];
  const scope = scopeAt(code, defId, l.id);
  let next: Code = { nodes: copyNodes(code.nodes), defs: code.defs };
  next.nodes[lam.id] = { ...lam, params: lam.params.filter((_, j) => j !== i) };
  next.nodes[l.id] = { ...l, args: l.args.filter((_, j) => j !== i) };
  if (lam.params.length === 1) next = swapIn(next, l.id, lam.body);
  const x = setLoose(next, of, home, of[defId] ?? defId, value, scope);
  const nn = { ...names };
  delete nn[dot];
  const e = guardTyped(info, collect(x.code), inputNames(nn, home, x.home), undefined, note);
  return e.ok ? { ...e, of: x.of, home: x.home } : e;
}

// Drag a node's output onto another input: the value gets a dot (or uses
// the one it has) and the input is wired from it. The first step is the
// same for every input, so the editor checks each one against `prepare`.
export function prepareShare(code: Code, names: Names, info: Info, defId: Id, from: Id): { dot: Id; code: Code; names: Names; info: Info } | { reason: string } {
  const owner = lets(code, defId).find((l) => l.args.includes(from));
  if (owner) return { dot: (code.nodes[owner.fn] as NodeOf<"lambda">).params[owner.args.indexOf(from)], code, names, info };
  const r = addDot(code, names, info, defId, from);
  if (!r.ok) return { reason: r.reason };
  return { dot: r.select!, code: r.code, names: r.names, info: infer(r.code, { ...display, ...r.names }) };
}

export function share(code: Code, names: Names, info: Info, defId: Id, from: Id, slot: Id): TEdit {
  const p = prepareShare(code, names, info, defId, from);
  if ("reason" in p) return { ok: false, reason: p.reason };
  if (slot === from) return { ok: false, reason: "that's where it already goes" };
  const r = useVar(p.code, p.names, p.info, defId, p.dot, slot);
  return r.ok ? { ...r, select: p.dot, note: "Shared it: the value now has a dot, wired to both inputs." } : r;
}

export function addCase(code: Code, names: Names, info: Info, type: Id, name: string, fields: { name: string; type: Id }[]): TEdit {
  if (!name.trim()) return { ok: false, reason: "a case needs a name" };
  const before = new Set(info.holes.keys());
  const e = addVariant(code, names, type, name.trim(), fields);
  const r = guardTyped(info, e.code, e.names, e.variant, "");
  if (!r.ok) return r;
  const holes = [...infer(e.code, { ...display, ...e.names }).holes.keys()].filter((k) => !before.has(k)).length;
  return { ...r, note: `Added ${name.trim()}. ${holes ? `${holes} match${holes === 1 ? "" : "es"} and fold${holes === 1 ? "" : "s"} got a new case with a hole to fill, so none is missing a case.` : "Nothing matches on this type yet."}` };
}

export { fillings, fillingsInPieces, fillingSubst, litLabel, type Filling, type Info };

// ---------------------------------------------------------------- pins and copies
//
// A pin freezes the type the checker gives a definition now, so it becomes
// an interface (src/lang/signatures.ts): an edit inside that would change
// it is refused at the definition, and callers are checked against the pin.
// Pins are a side table like names (signatures in the file), so pinning
// never changes the code.

export type PinEdit = { ok: true; pins: Pins; note: string } | { ok: false; reason: string };

export function pin(code: Code, info: Info, pins: Pins, def: Id, name: string): PinEdit {
  if (isPublished(def)) return { ok: false, reason: `${name} is published, so it's pinned already` };
  if (subtree(code, def).some((x) => code.nodes[x].kind === "hole")) return { ok: false, reason: `${name} has holes: fill them first, so the pin promises the type it will have` };
  if (info.errors.some((e) => subtree(code, def).includes(e.id))) return { ok: false, reason: `${name} has a type error to fix first` };
  const p = pinsOf(info, [def], code);
  if (!p[def]) return { ok: false, reason: `${name} has no type yet` };
  return { ok: true, pins: { ...pins, ...p }, note: `Pinned ${name} at ${showPin(p[def], display)}: edits inside it must keep that type, and callers see only it.` };
}

export function unpin(pins: Pins, def: Id, name: string): PinEdit {
  if (!pins[def]) return { ok: false, reason: `${name} isn't pinned` };
  const { [def]: _, ...rest } = pins;
  return { ok: true, pins: rest, note: `Unpinned ${name}: its type follows its body again.` };
}

// ---------------------------------------------------------------- implementations
//
// An implementation of an interface (INTERFACES.md) is a definition of the
// interface's record at one type: trig at dual = trig(dual sine, …). Made
// here with a hole for each operation and pinned to Trig Dual, so each
// hole's palette offers only the functions that fit that operation there.

const TYPE = (id: Id): Type => ({ t: "con", id, args: [] });

// The types an interface could be implemented for, that don't have it yet:
// Float64, Int, Text, closed data types (no type inputs), and a List of
// each of the first three (BACKLOG E143). An implementation is at one
// whole type (INTERFACES.md): List Float64 and List Text each get their
// own, as there's no one for every List a yet.
export function implementable(code: Code, info: Info, iface: Id): Type[] {
  const plain = code.defs.filter((d) => {
    const b = code.nodes[(code.nodes[d] as NodeOf<"def">).body ?? ""];
    return b?.kind === "typedef" && !b.params.length && !b.effect && !b.interface;
  });
  const base = [NUMBER, INT, STRING];
  const lists: Type[] = code.nodes["std.list"] ? base.map((b) => ({ t: "con", id: "std.list", args: [TYPE(b)] })) : [];
  return [...[...base, ...plain].map(TYPE), ...lists].filter((t) => !info.implementations?.has(implementationKey(iface, t)));
}

// Every interface there is, the library's and the program's.
export function interfaces(code: Code): Id[] {
  return code.defs.filter((d) => (code.nodes[(code.nodes[d] as NodeOf<"def">).body ?? ""] as { interface?: true } | undefined)?.interface);
}

export function implement(code: Code, names: Names, info: Info, iface: Id, type: Type): TEdit & { pin?: Pins } {
  const td = code.nodes[(code.nodes[iface] as NodeOf<"def">)?.body ?? ""];
  if (td?.kind !== "typedef" || !td.interface) return { ok: false, reason: "only an interface is implemented" };
  const all: Names = { ...LIBRARY.names, ...display, ...names };
  const at = showType(type, all);
  if (info.implementations?.has(implementationKey(iface, type))) return { ok: false, reason: `${at} has ${all[iface]} already` };
  const variant = td.variants[0];
  const ops = (code.nodes[variant] as NodeOf<"variant">).fields;
  const nodes = copyNodes(code.nodes);
  const add = (n: NodeData) => { const id = freshId(); nodes[id] = { id, ...n } as Node; return id; };
  const holes = ops.map(() => add({ kind: "hole" }));
  const def = add({ kind: "def", body: add({ kind: "call", fn: add({ kind: "ref", target: variant }), args: holes }) });
  const taken = new Set(Object.values(all));
  // The type keeps its own spelling: size at Float64 (QA8 L3).
  let label = `${(all[iface] ?? "it").toLowerCase()} at ${at}`;
  for (let k = 2; taken.has(label); k++) label = `${(all[iface] ?? "it").toLowerCase()} at ${at} ${k}`;
  const nn = { ...names, [def]: label };
  const r = guardTyped(info, { nodes, defs: [...code.defs, def] }, nn, holes[0] ?? def, "");
  if (!r.ok) return r;
  const pin: Pins = { [def]: { vars: [], rows: [], type: { t: "con", id: iface, args: [type] } } };
  return { ...r, pin, note: `New definition ${label}: how ${at} does ${all[iface]}, ${ops.length === 1 ? `one hole for its operation, ${all[ops[0]]}` : `one hole for each of its ${ops.length} operations (${ops.map((o) => all[o]).join(", ")})`}. Each palette offers what fits at ${at}.` };
}

// ---------------------------------------------------------------- rows
//
// A list is cons(a, cons(b, nil)), shown [a, b]; a chain of one operation
// where grouping doesn't matter, a ++ (b ++ c), is shown as one call with
// every operand side by side. Either way its parts are edited as a row:
// add one, move one, take one out. The program keeps its pairs; these edits
// rewire them, so the meaning changes only where you asked.

// A list written as one `list of` call (L181) is `flat`: its items are the
// call's inputs, and it has no spine.
export interface Row { kind: "list" | "chain"; root: Id; op?: Id; items: Id[]; spine: Id[]; flat?: true }

const consOf = (code: Code, id: Id): Call | null => {
  const n = code.nodes[id];
  const f = isCall(n) ? code.nodes[n.fn] : undefined;
  return isCall(n) && f?.kind === "ref" && f.target === CONS && n.args.length === 2 ? n : null;
};
const listOfCall = (code: Code, id: Id): Call | null => {
  const n = code.nodes[id];
  const f = isCall(n) ? code.nodes[n.fn] : undefined;
  return isCall(n) && f?.kind === "ref" && f.target === S.listOf ? n : null;
};
const opOf = (code: Code, id: Id): Id | null => {
  const n = code.nodes[id];
  const f = isCall(n) && n.args.length === 2 ? code.nodes[n.fn] : undefined;
  return f?.kind === "ref" && ASSOCIATIVE.has(f.target) ? f.target : null;
};

// The row `root` is, if it is one. spine[i] is the cons holding items[i],
// and spine[items.length] the nil that ends the list.
export function rowAt(code: Code, root: Id): Row | null {
  const n = code.nodes[root];
  if (listOfCall(code, root)) return { kind: "list", root, items: [...(n as Call).args], spine: [], flat: true };
  if ((n?.kind === "ref" && n.target === NIL) || consOf(code, root)) {
    const items: Id[] = [], spine: Id[] = [];
    for (let at = root; ; ) {
      const c = consOf(code, at);
      spine.push(at);
      if (c) { items.push(c.args[0]); at = c.args[1]; continue; }
      const end = code.nodes[at];
      return end?.kind === "ref" && end.target === NIL ? { kind: "list", root, items, spine } : null;
    }
  }
  const op = opOf(code, root);
  if (!op) return null;
  const items: Id[] = [];
  // A + or · chain is its left-nested pairs: a + (b + c) is two items, a and
  // the pair (E264, as the text views since I274).
  const left = LEFT_ONLY.has(op);
  const walk = (a: Id, right: boolean) => {
    if (a !== root && (opOf(code, a) !== op || (left && right))) { items.push(a); return; }
    const [l, r] = (code.nodes[a] as Call).args;
    walk(l, false); walk(r, true);
  };
  walk(root, false);
  return { kind: "chain", root, op, items, spine: [] };
}

// The row `id` is an item of, and where.
// Read from a version of the code, so its parent index serves (E200).
export function rowOfItem(code: Code, id: Id): { row: Row; at: number } | null {
  const up = parentAt(code, id);
  if (!up || up.slot !== "args") return null;
  let root = up.parent;
  if (listOfCall(code, root)) { /* its inputs are its items */ }
  else if (consOf(code, root) && up.index === 0) {
    for (let p = parentAt(code, root); p && p.slot === "args" && p.index === 1 && consOf(code, p.parent); p = parentAt(code, root)) root = p.parent;
  } else {
    const op = opOf(code, root);
    if (!op) return null;
    // Up through pairs of the same operator; for + and ·, only while this
    // pair is the left input of the next (E264).
    for (let p = parentAt(code, root); p && p.slot === "args" && opOf(code, p.parent) === op && !(LEFT_ONLY.has(op) && p.index !== 0); p = parentAt(code, root)) root = p.parent;
  }
  const row = rowAt(code, root);
  const at = row ? row.items.indexOf(id) : -1;
  return row && at >= 0 ? { row, at } : null;
}

const itemWord = (row: Row) => (row.kind === "list" ? "item" : "input");

// A new hole in the row, before items[at] (at the end when at is its length).
export function addItem(code: Code, names: Names, info: Info, row: Row, at: number): TEdit {
  const hole = freshId(), pair = freshId(), head = freshId();
  let next: Code;
  let made: Node;
  if (row.flat) {
    const n = code.nodes[row.root] as Call;
    next = { nodes: withNodes(code.nodes, { [row.root]: { ...n, args: [...n.args.slice(0, at), hole, ...n.args.slice(at)] } }), defs: code.defs };
    next.nodes[hole] = { id: hole, kind: "hole" };
    const where = at >= row.items.length ? "at the end" : at === 0 ? "first" : `as the ${ordinal(at + 1)}`;
    return guardTyped(info, next, names, hole, `A new item ${where}: fill its hole.`);
  }
  if (row.kind === "list") {
    const tail = row.spine[at];
    if (!parentOf(code, tail)) return { ok: false, reason: "this list has nowhere to grow" };
    next = swapIn(code, tail, pair);
    made = { id: pair, kind: "call", fn: head, args: [hole, tail] };
    next.nodes[head] = { id: head, kind: "ref", target: CONS };
  } else if (LEFT_ONLY.has(row.op!)) {
    // Kept left-nested (E264): the new item is paired with all that comes
    // before it, ((a + b) + new) + c, or with the first item, new + a.
    const before = at === 0 ? row.items[0] : at === 1 ? row.items[0] : at >= row.items.length ? row.root : parentOf(code, row.items[at - 1])!.parent;
    if (before === row.root && !parentOf(code, row.root)) return { ok: false, reason: "this has nowhere to grow" };
    next = swapIn(code, before, pair);
    made = { id: pair, kind: "call", fn: head, args: at === 0 ? [hole, before] : [before, hole] };
    next.nodes[head] = { id: head, kind: "ref", target: row.op! };
  } else {
    const last = at >= row.items.length;
    const beside = row.items[last ? row.items.length - 1 : at];
    next = swapIn(code, beside, pair);
    made = { id: pair, kind: "call", fn: head, args: last ? [beside, hole] : [hole, beside] };
    next.nodes[head] = { id: head, kind: "ref", target: row.op! };
  }
  next.nodes[pair] = made;
  next.nodes[hole] = { id: hole, kind: "hole" };
  const where = at >= row.items.length ? "at the end" : at === 0 ? "first" : `as the ${ordinal(at + 1)}`;
  return guardTyped(info, next, names, hole, `A new ${itemWord(row)} ${where}: fill its hole.`);
}

// A value dropped on a row's +: a new item at the end, wired to that value.
// From a binding (a dot or a parameter) it's one more use; from a node's
// output, the value is shared, as a drop on a hole shares it.
export function addItemFrom(code: Code, names: Names, info: Info, defId: Id, row: Row, from: Id, binding: boolean): TEdit {
  const a = addItem(code, names, info, row, row.items.length);
  if (!a.ok) return a;
  const now = infer(a.code, { ...display, ...a.names });
  const r = binding ? useVar(a.code, a.names, now, defId, from, a.select!) : share(a.code, a.names, now, defId, from, a.select!);
  return r.ok ? { ...r, note: `Added it to the ${row.kind === "list" ? "list" : "call"} as a new ${itemWord(row)} at the end.` } : r;
}

// Take items[at] out of the row.
export function removeItem(code: Code, names: Names, info: Info, row: Row, at: number): TEdit {
  let next: Code;
  if (row.flat) {
    const n = code.nodes[row.root] as Call;
    next = { nodes: withNodes(code.nodes, { [row.root]: { ...n, args: n.args.filter((_, i) => i !== at) } }), defs: code.defs };
  } else if (row.kind === "list") {
    const cell = row.spine[at];
    if (!parentOf(code, cell)) return { ok: false, reason: "this list can't lose its first item here" };
    next = swapIn(code, cell, consOf(code, cell)!.args[1]);
  } else {
    const item = row.items[at];
    const up = parentOf(code, item)!;
    const pair = code.nodes[up.parent] as Call;
    if (!parentOf(code, up.parent)) return { ok: false, reason: "this has nowhere to put what's left" };
    next = swapIn(code, up.parent, pair.args[up.index === 0 ? 1 : 0]);
  }
  return guardTyped(info, collect(next), names, undefined, `Took the ${ordinal(at + 1)} ${itemWord(row)} out.`);
}

// Why items[from] can't move to `to`, before anything is tried: the
// panel and the graph's menu grey such a move with this as its reason
// (I276), and the move refuses with the same words.
export function whyNotMove(row: Row, from: number, to: number): string | undefined {
  if (to < 0) return "it's first already";
  if (to >= row.items.length) return "it's last already";
  if (from === to) return "it's there already";
  // + and · here are Float64's, where regrouping a sum or product changes
  // how it rounds (E264): its items stay where they are, but for the
  // innermost pair's two, which swap exactly (a + b is b + a in Float64,
  // so `drift + drop` turns around, and `(a + b) + c` is `(b + a) + c`).
  if (row.kind === "chain" && LEFT_ONLY.has(row.op!) && !(Math.max(from, to) === 1 && Math.min(from, to) === 0)) return `the order of ${row.op === B.add ? "a sum" : "a product"} changes how a Float64 rounds, so its items stay where they are`;
  return undefined;
}

// Swap items[at] with its neighbour `by` away (-1 earlier, 1 later).
export function moveItem(code: Code, names: Names, info: Info, row: Row, at: number, by: -1 | 1): TEdit {
  const other = at + by, why = whyNotMove(row, at, other);
  if (why) return { ok: false, reason: why };
  const r = moveItemTo(code, names, info, row, at, other);
  return r.ok ? { ...r, note: `Moved it ${by < 0 ? "earlier" : "later"}.` } : r;
}

// Take items[from] out and put it back at `to`; the others keep their order.
// Each place in the row keeps its pair (cons or call); only what the pairs
// hold moves.
export function moveItemTo(code: Code, names: Names, info: Info, row: Row, from: number, to: number): TEdit {
  const why = whyNotMove(row, from, to);
  if (why) return { ok: false, reason: why };
  const order = [...row.items];
  const [it] = order.splice(from, 1);
  order.splice(to, 0, it);
  const places = row.items.map((i) => parentOf(code, i)!);
  const next: Code = { nodes: copyNodes(code.nodes), defs: code.defs };
  places.forEach((p, i) => {
    const n = next.nodes[p.parent] as Call;
    const args = [...n.args];
    args[p.index!] = order[i];
    next.nodes[p.parent] = { ...n, args };
  });
  return guardTyped(info, next, names, it, `Moved it to be the ${ordinal(to + 1)}.`);
}

const ordinal = (n: number) => (["first", "second", "third", "fourth", "fifth"][n - 1] ?? `${n}th`);

// A copy of one of the program's own functions or values, under fresh ids,
// placed right after it, to change without touching the original. Recursive
// calls in the copy call the copy.
export function duplicate(code: Code, names: Names, info: Info, def: Id): TEdit {
  const d = code.nodes[def];
  if (d?.kind !== "def" || !d.body || !code.defs.includes(def)) return { ok: false, reason: "only a definition is duplicated" };
  if (isPublished(def)) return { ok: false, reason: "it comes from the library: Copy into the program instead" };
  if (code.nodes[d.body].kind === "typedef") return { ok: false, reason: "the copy's cases would share the original's names: make a new type with + New definition" };
  const nodes = copyNodes(code.nodes);
  const nn = { ...names };
  const copy = freshId();
  const body = copyTree(code, nodes, nn, d.body, new Map([[def, copy]]));
  nodes[copy] = { id: copy, kind: "def", body };
  const name = names[def] ?? "it";
  const taken = new Set(code.defs.map((x) => names[x]));
  let label = `${name} copy`;
  for (let k = 2; taken.has(label); k++) label = `${name} copy ${k}`;
  nn[copy] = label;
  const at = code.defs.indexOf(def) + 1;
  const next: Code = { nodes, defs: [...code.defs.slice(0, at), copy, ...code.defs.slice(at)] };
  return guardTyped(info, next, nn, copy, `Duplicated ${name} as ${label}: change it freely, ${name} stays as it was.`);
}

// A published definition can't change (it is named by what it says). To
// change one, copy it into the program: a new definition with the same body
// under fresh ids, which the program's own calls now use. Recursive calls
// in the copy call the copy. The library's version stays as it was.
export function copyIntoProgram(code: Code, names: Names, info: Info, def: Id, name: string): TEdit {
  const d = code.nodes[def];
  if (d?.kind !== "def" || !d.body || !isPublished(def)) return { ok: false, reason: "only a published definition is copied in; your own you can edit" };
  const nodes = copyNodes(code.nodes);
  const nn = { ...names };
  const copy = freshId();
  // Names of what the copy binds come from the library's names.
  const all: Names = { ...LIBRARY.names, ...display, ...names };
  const body = copyTree(code, nodes, all, d.body, new Map([[def, copy]]));
  for (const id of nodeIds(nodes)) if (!code.nodes[id] && all[id] !== undefined) nn[id] = all[id];
  nodes[copy] = { id: copy, kind: "def", body };
  const taken = new Set(Object.values({ ...display, ...names }));
  let label = `my ${name}`;
  for (let k = 2; taken.has(label); k++) label = `my ${name} ${k}`;
  nn[copy] = label;
  // The program's own calls switch to the copy; the library's don't.
  let uses = 0;
  for (const n of nodeValues(code.nodes)) {
    if (n.kind === "ref" && n.target === def && !LIBRARY.code.nodes[n.id]) { nodes[n.id] = { ...n, target: copy }; uses++; }
  }
  const next: Code = { nodes, defs: [...code.defs, copy] };
  return guardTyped(info, next, nn, copy, `Copied ${name} into the program as ${label}${uses ? `; the ${uses === 1 ? "call" : `${uses} calls`} here now use it` : ""}. Edit it freely: the published ${name} is unchanged.`);
}

// How a data type is stored when main runs (REPRESENTATIONS.md step 3,
// E159): the compiler's choice among the representations the program
// writes for it and the library's for a type stored whole (std's Nat,
// library-reps.ts storedRows), the cheapest for the jobs main uses, as `ters check`
// says it. Shown, never chosen here. Null without a choice to show.
export function storedAs(code: Code, info: Info, names: Names, own: Id[], type: Id, main: Id | null): { rep: string; jobs: string[] } | null {
  if (!main || info.errors.length) return null;
  const reps = storedRows(code, own, representationsIn(code, info, names, own)).filter((r) => r.of === type);
  if (reps.length < 2) return null;
  const c = choose(code, main, reps);
  return { rep: c.rep.name, jobs: c.jobs };
}

// How each type with a choice of representations is stored when main runs
// (storedAs for every such type at once), by type (E230).
export function storedAll(code: Code, info: Info, names: Names, own: Id[], main: Id | null): Map<Id, { rep: string; jobs: string[] }> {
  const out = new Map<Id, { rep: string; jobs: string[] }>();
  if (!main || info.errors.length) return out;
  const byType = new Map<Id, ReturnType<typeof representationsIn>>();
  for (const r of storedRows(code, own, representationsIn(code, info, names, own))) byType.set(r.of, [...(byType.get(r.of) ?? []), r]);
  for (const [type, reps] of byType) if (reps.length >= 2) { const c = choose(code, main, reps); out.set(type, { rep: c.rep.name, jobs: c.jobs }); }
  return out;
}

// Which way works out each field an implementation leaves to its ways
// (WAYS.md, ways.ts pickWays), as "impl field" to the way's definition
// (E230b): an edit that changes one says so.
export function waysChosen(code: Code, info: Info, own: Id[]): Map<string, { impl: Id; field: Id; way: Id | null }> {
  const out = new Map<string, { impl: Id; field: Id; way: Id | null }>();
  const mine = new Set(own);
  let ways: ReturnType<typeof waysIn> | undefined;
  for (const impl of info.implementations?.values() ?? []) {
    if (!mine.has(impl)) continue;
    const d = code.nodes[impl], body = d?.kind === "def" && d.body ? code.nodes[d.body] : null;
    if (!isCall(body)) continue;
    const fn = code.nodes[body.fn], variant = fn?.kind === "ref" ? code.nodes[fn.target] : null;
    if (variant?.kind !== "variant" || !body.args.some((a) => leftToWays(code, a))) continue;
    const pick = pickWays(code, (ways ??= waysIn(code)), variant, body.args);
    variant.fields.forEach((f, i) => { if (leftToWays(code, body.args[i]) || pick.get(f)) out.set(`${impl} ${f}`, { impl, field: f, way: pick.get(f) ?? null }); });
  }
  return out;
}

// How an implementation's each operation is worked out (WAYS.md step 5,
// L96): as written, by a way (the compiler's pick, ways.ts `pickWays`, as
// arith.ts takes it), or left to its ways with none that ends in what it
// gives. Null for a definition that isn't an implementation.
export function waysOfImplementation(code: Code, impl: Id): { field: Id; given: boolean; way: Id | null; missing: boolean }[] | null {
  const d = code.nodes[impl], body = d?.kind === "def" && d.body ? code.nodes[d.body] : null;
  if (!isCall(body)) return null;
  const fn = code.nodes[body.fn], variant = fn?.kind === "ref" ? code.nodes[fn.target] : null;
  if (variant?.kind !== "variant") return null;
  const iface = nodesOfKindIn(code.nodes, "typedef").find((t) => t.kind === "typedef" && t.interface && t.variants.includes(variant.id));
  if (!iface) return null;
  const pick = pickWays(code, waysIn(code), variant, body.args);
  return variant.fields.map((f, i) => ({ field: f, given: !leftToWays(code, body.args[i]), way: pick.get(f) ?? null, missing: !pick.has(f) }));
}

// The call whose function is this reference, if it is one.
function callOf(code: Code, ref: Id): Call | undefined {
  const at = parentOf(code, ref), c = at && code.nodes[at.parent];
  return at?.slot === "fn" && isCall(c) ? c : undefined;
}

// Put inside (E251): a definition used by one other of the program's
// definitions only, becomes a let there, around that definition's
// body (inside its inputs), with the same name: the reverse of Make it a
// definition. Since L224 a let is generic as a definition is, so the
// program means and checks the same. Its calls of itself are the let's
// (a recursive let, L84).
// The definition it would go inside, without checking: the side panel
// offers Put inside where there is one.
export function insideOf(code: Code, def: Id): { host: Id } | { reason: string } {
  const d = code.nodes[def] as NodeOf<"def"> | undefined;
  if (d?.kind !== "def" || !d.body) return { reason: "only a definition goes inside another" };
  if (LIBRARY.code.nodes[def]) return { reason: "the library's definitions stay where they are" };
  if (code.nodes[d.body]?.kind !== "lambda") return { reason: "only a function goes inside: a value or a type stays a definition" };
  if (portsOf(code.nodes, def)?.condition || d.way) return { reason: "a definition with results, or a way or direction of another, stays one" };
  const mine = new Set(subtree(code, def));
  const outside = usesOf(code, def).filter((u) => !mine.has(u));
  const holders = code.defs.filter((x) => x !== def && outside.some((u) => subtree(code, x).includes(u)));
  if (!outside.length) return { reason: "nothing uses it, so there's nowhere to put it" };
  if (holders.length !== 1) return { reason: `${holders.length} definitions use it: only one used by one other goes inside that one` };
  return { host: holders[0] };
}
export function putInside(code: Code, names: Names, info: Info, def: Id): TEdit {
  const where = insideOf(code, def);
  if ("reason" in where) return { ok: false, reason: where.reason };
  const d = code.nodes[def] as NodeOf<"def"> & { body: Id };
  const host = where.host, h = code.nodes[host] as NodeOf<"def">;
  if (!h.body) return { ok: false, reason: "the definition using it has no body" };
  const nodes = copyNodes(code.nodes), nn: Names = { ...names };
  const b = freshId();
  nodes[b] = { id: b, kind: "binder" };
  nn[b] = names[def] ?? display[def] ?? "part";
  for (const u of usesOf(code, def)) nodes[u] = { ...(nodes[u] as NodeOf<"ref">), target: b };
  // Around the body, inside the inputs: what the inputs give is in reach.
  const top = nodes[h.body], under = top?.kind === "lambda" ? top.body : h.body;
  const fn = freshId(), let_ = freshId();
  nodes[fn] = { id: fn, kind: "lambda", params: [b], body: under };
  nodes[let_] = { id: let_, kind: "call", fn, args: [d.body] };
  if (top?.kind === "lambda") nodes[top.id] = { ...top, body: let_ };
  else nodes[host] = { ...h, body: let_ };
  dropNode(nodes, def);
  delete nn[def];
  const next: Code = { nodes, defs: code.defs.filter((x) => x !== def) };
  return guardTyped(info, next, nn, host, `Put ${nn[b]} inside ${names[host] ?? display[host] ?? "the definition using it"}, as a let around its body: Make definition takes it out again.`);
}


// A function inside a definition made a definition of its own, in the
// side menu with the rest (BACKLOG E164, Ersagun 2026-11-01: "we should
// be able to somehow turn each lambda into a function"). What it uses from
// around it (a variable of the definition, a value worked out before it)
// becomes its first inputs, and where it was, a function gives them: this
// is lambda lifting (Johnsson, "Lambda lifting: transforming programs to
// recursive equations", 1985). One that uses nothing from around it is
// replaced by its name.
export function liftToDefinition(code: Code, names: Names, info: Info, defId: Id, lam: Id): TEdit & { def?: Id } {
  const l = code.nodes[lam];
  if (l?.kind !== "lambda") return { ok: false, reason: "only a function becomes a definition" };
  const d = code.nodes[defId] as NodeOf<"def"> | undefined;
  if (d?.body === lam) return { ok: false, reason: "it's a definition already" };
  if (!subtree(code, defId).includes(lam)) return { ok: false, reason: "that isn't inside this definition" };
  const inside = new Set(subtree(code, lam));
  // What it uses from around it, in the order it's first used.
  const used: Id[] = [];
  for (const x of readingOrder(code, lam)) {
    const n = code.nodes[x];
    if (n?.kind === "ref" && code.nodes[n.target]?.kind === "binder" && !inside.has(n.target) && !used.includes(n.target)) used.push(n.target);
  }
  // Its name: what it's bound to (part = (z) => …), else the definition's.
  const at = parentOf(code, lam), p = at && code.nodes[at.parent];
  const boundTo = at?.slot === "args" && isCall(p) && code.nodes[p.fn]?.kind === "lambda" ? (code.nodes[p.fn] as NodeOf<"lambda">).params[at.index!] : undefined;
  // No name of a definition here, nor of anything from outside that this
  // definition reads: part(…) beside a page's own part(…) (I4061).
  const read = subtree(code, defId).map((x) => code.nodes[x]).flatMap((n) => (n?.kind === "ref" && code.nodes[n.target]?.kind !== "binder" ? [n.target] : []));
  const taken = new Set([...code.defs, ...read].map((x) => names[x] ?? display[x]));
  const base = (boundTo && names[boundTo] && names[boundTo] !== "_" ? names[boundTo] : `${names[defId] ?? "a"} part`);
  let label = base;
  for (let k = 2; taken.has(label); k++) label = `${base} ${k}`;
  const nodes = copyNodes(code.nodes);
  const nn: Names = { ...names };
  const def = freshId();
  nn[def] = label;
  let body: Id;
  let site: Id;
  if (!used.length) {
    body = lam;
    site = freshId();
    nodes[site] = { id: site, kind: "ref", target: def };
  } else {
    // The definition: (what it uses…, its own inputs…) => its body, the
    // uses of what came from around it now its inputs.
    const ins = used.map(() => freshId());
    used.forEach((u, i) => { nodes[ins[i]] = { id: ins[i], kind: "binder" }; if (names[u]) nn[ins[i]] = names[u]; });
    for (const x of inside) {
      const n = nodes[x];
      if (n?.kind === "ref" && used.includes(n.target)) nodes[x] = { ...n, target: ins[used.indexOf(n.target)] };
    }
    body = freshId();
    nodes[body] = { id: body, kind: "lambda", params: [...ins, ...l.params], body: l.body };
    // Where it was: a function of its own inputs giving them on.
    const own = l.params.map(() => freshId());
    l.params.forEach((q, i) => { nodes[own[i]] = { id: own[i], kind: "binder" }; if (names[q]) nn[own[i]] = names[q]; });
    const ref = (target: Id) => { const r = freshId(); nodes[r] = { id: r, kind: "ref", target }; return r; };
    const call = freshId();
    nodes[call] = { id: call, kind: "call", fn: ref(def), args: [...used.map(ref), ...own.map(ref)] };
    site = freshId();
    nodes[site] = { id: site, kind: "lambda", params: own, body: call };
    dropNode(nodes, lam);
  }
  // Swapped in before the definition is added, so the place found is
  // where it was, not the new definition holding it.
  const at_ = code.defs.indexOf(defId) + 1;
  let next = swapIn({ nodes, defs: [...code.defs.slice(0, at_), def, ...code.defs.slice(at_)] }, lam, site);
  next.nodes[def] = { id: def, kind: "def", body };
  // part = (z) => … made a definition part leaves part = part behind:
  // the value goes, and its uses read the definition.
  if (!used.length && boundTo && isCall(p)) {
    const let_ = next.nodes[p.id] as Call, bl = next.nodes[let_.fn] as NodeOf<"lambda">, i = bl.params.indexOf(boundTo);
    for (const u of usesOf(next, boundTo)) next.nodes[u] = { ...(next.nodes[u] as NodeOf<"ref">), target: def };
    next.nodes[bl.id] = { ...bl, params: bl.params.filter((_, j) => j !== i) };
    next.nodes[let_.id] = { ...let_, args: let_.args.filter((_, j) => j !== i) };
    if (bl.params.length === 1) next = swapIn(next, let_.id, bl.body);
    delete nn[boundTo];
    next = collect(next);
  }
  // part = (z) => … using a and b from around it, where part is only
  // called (E251): each call part(z) is the definition called with them
  // first, part(a, b, z), and the let goes, so Put inside brings it back
  // the same. A call inside it, recursion, gives its own first inputs on.
  // A use of part as a value keeps it as the function calling it.
  let moved = false;
  if (used.length && boundTo && isCall(p) && usesOf(next, boundTo).every((u) => callOf(next, u))) {
    const let_ = next.nodes[p.id] as Call, bl = next.nodes[let_.fn] as NodeOf<"lambda">, i = bl.params.indexOf(boundTo);
    const lifted = next.nodes[body] as NodeOf<"lambda">, own = new Set(subtree(next, body));
    const ref = (target: Id) => { const r = freshId(); next.nodes[r] = { id: r, kind: "ref", target }; return r; };
    for (const u of usesOf(next, boundTo)) {
      const c = callOf(next, u)!;
      const first = own.has(u) ? lifted.params.slice(0, used.length) : used;
      next.nodes[u] = { ...(next.nodes[u] as NodeOf<"ref">), target: def };
      next.nodes[c.id] = { ...c, args: [...first.map(ref), ...c.args] };
    }
    next.nodes[bl.id] = { ...bl, params: bl.params.filter((_, j) => j !== i) };
    next.nodes[let_.id] = { ...let_, args: let_.args.filter((_, j) => j !== i) };
    if (bl.params.length === 1) next = swapIn(next, let_.id, bl.body);
    delete nn[boundTo];
    next = collect(next);
    moved = true;
  }
  const r = guardTyped(info, next, nn, def, `Made it a definition, ${label}${used.length ? `, taking ${used.map((u) => names[u] ?? "a value").join(", ")} first` : ""}: it's in the side menu, and ${names[defId] ?? "the definition"} ${moved ? "calls it where it called it" : "calls it where it was"}.`);
  return r.ok ? { ...r, def } : r;
}

// Picked nodes made a definition: Make function, then that function
// made a definition (E164).
export function definitionFrom(code: Code, names: Names, info: Info, defId: Id, members: Id[]): TEdit & { def?: Id } {
  const r = makeFunction(code, names, info, defId, members);
  if (!r.ok || !r.fn) return r.ok ? { ok: false, reason: "it didn't make a function" } : r;
  // makeFunction's fn is the function it made.
  return liftToDefinition(r.code, r.names, check(r.code, { ...display, ...r.names }), defId, r.fn);
}

// A quote at i is inside a text when an odd number of backslashes come
// before it: `"\\"` is a backslash, its second quote the text's end
// (I1406: the quote after `\\` was taken for an escaped one).
function escapedAt(t: string, i: number): boolean {
  let k = i - 1;
  while (k >= 0 && t[k] === "\\") k--;
  return (i - 1 - k) % 2 === 1;
}

// A name the editor made with a prime, a fold's tail′ (toplevel.ts) or a
// derivative's f′, typed with the ' a keyboard has: tail' is tail′ where
// only tail′ is named (I9024: renamed to taill to get on). Outside texts.
// A name written as it is named is that name first: the longest name at a
// place wins, and a prime is read for ' only where no name is spelled so
// (I9044: with tail′ named too, my tail' was read as my tail′). A ' that
// stands for more than one primed name is left as typed.
function primed(text: string, scope: Map<string, Id>): string {
  if (!text.includes("'")) return text;
  const meant = [...scope.keys()].filter((n) => n.includes("′") && !scope.has(n.replace(/′/g, "'")));
  if (!meant.length) return text;
  const typed = new Map<string, string | null>();
  for (const n of meant) { const t = n.replace(/′/g, "'"); typed.set(t, typed.has(t) ? null : n); }
  // Names as written that could take in a ' or the word before one.
  const exact = [...scope.keys()].filter((n) => n.includes("'") || n.includes(" "));
  const nameChar = /[\p{L}\p{N}_'′]/u;
  const ends = (i: number, a: string) => text.startsWith(a, i) && !nameChar.test(text[i + a.length] ?? " ");
  let out = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { out += c; if (c === "\\") out += text[++i] ?? ""; else if (c === '"') quoted = false; continue; }
    if (c === '"') { quoted = true; out += c; continue; }
    if (c !== "'" && !(/[\p{L}_]/u.test(c) && (i === 0 || !nameChar.test(text[i - 1])))) { out += c; continue; }
    const asIs = exact.filter((a) => ends(i, a)).sort((a, b) => b.length - a.length)[0] ?? "";
    const alt = [...typed.keys()].filter((a) => a.length > asIs.length && ends(i, a)).sort((a, b) => b.length - a.length)[0];
    const to = alt !== undefined ? typed.get(alt) : null;
    if (alt !== undefined && to) { out += to; i += alt.length - 1; }
    else if (asIs) { out += asIs; i += asIs.length - 1; }
    else out += c;
  }
  return out;
}
