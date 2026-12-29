// A stage of lowering after an edit of one definition's body, taken for that
// definition only (C415, step 2 of docs/design/targets/QUERIES-2026-12-20.md):
// of machine's 380 definitions one differs after each stage. The stage runs
// on a program of the edited definition and what it reaches, and what it
// makes of it takes its place in the answer it gave last time. The next
// stage is told which definition that was (`tracks`).
//
// What another definition becomes in these steps depends on the edited
// one's type, not its body, but for a search's first answer (first-arms.ts):
// whether it can fail is read off what the search reaches, and where it may
// not, off the whole program. A search that reaches the edited definition is
// in the small program too. A stage that made one definition of another's
// body says so (bodies-read.ts). The whole program is run again when: the
// edited definition's body was so read; a first taken read it, one is taken
// now, or the searches that reach it reach most of the program; the edited
// definition's type differs, or lets it choose, or a number type in it is
// open (others may use copies of it at their types); the steps made a
// definition for it; or it refers to other things than before, so that
// what is reached may differ.
// TERS_CHECK_QUERIES=1: each answer against the whole run's.
import { nodesOfKind, dependenciesOfAll, dropNode, idsPlace, idsSeeded, layerOf, moveIdsTo, nodesCutFrom, onLayer, ownerOfTypeParts, parentLookup, sameValue, subtreeKept, targetsUnder, withNodes, type Code, type NodeOf, type Id, type Node } from "../../ters/src/model.ts";
import type { Names } from "../../ters/src/presentation.ts";
import type { Info } from "../../ters/src/lang/infer.ts";
import { literalsRead, readLit, sameNames } from "../../ters/src/lang/literals-again.ts";
import { sameOptions } from "../../ters/src/lang/class-key.ts";
import { CHOICE, OverMap, OverSet, type Row, type Subst, type Type } from "../../ters/src/lang/types.ts";
import { bodiesRead, type BodiesRead } from "../../ters/src/lang/bodies-read.ts";
import { firstsRead, forgetFirstsRead, type FirstsRead } from "../../ters/src/lang/first-arms.ts";
import { interfaceOps, waysIn } from "../../ters/src/lang/ways.ts";
import { keptMap } from "../../ters/src/kept.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";

export type Prepared = { code: Code; info: Info; names: Names };
// What a stage tells besides: the ids of nodes (`rounded`, `reads`), kept
// for the other definitions. `others`: whether what another definition
// becomes may depend on this one's body (a fold others are fused with),
// asked of it before and after, as given and as made.
type Told = { rounded?: Id[]; reads?: ReadonlySet<Id> };
type How = { others?: (p: Prepared, d: Id) => boolean };
type Kept = { given: Prepared; out: Prepared & Told; lits: Set<Id>; to: number | null; firsts: FirstsRead; read: BodiesRead };
const kept = keptMap<string, Kept>();
const checking = () => typeof process !== "undefined" && !!process.env?.TERS_CHECK_QUERIES;
// A program a stage gave for an edited definition, beside the one it gave
// before: they differ in that definition only.
const tracks = new WeakMap<Code, { over: Code; edited: Id }>();
// The same program as other objects (model.ts steadied) is on its track.
const asGiven = new WeakMap<Code, Code>();
const first = (c: Code): Code => { for (let x = asGiven.get(c); x; x = asGiven.get(c)) c = x; return c; };
export function sameProgram(from: Code, to: Code): Code {
  if (from !== to) { asGiven.set(to, from); const t = tracks.get(from); if (t) tracks.set(to, t); }
  return to;
}
// How often the edited definition was enough, and why it wasn't (tests, bench).
export const editedAgain = { stood: 0, rounds: 0, whole: {} as Record<string, number> };

export function onEdited<T extends Told>(place: string, given: Prepared, roots: Id[], run: (p: Prepared, roots: Id[]) => Prepared & T, how: How = {}): Prepared & T {
  // (A program lowered again in one compile takes each stage from other
  // ids: an answer kept for each.)
  const from = idsPlace(), slot = `${from} ${place}`, was = kept.get(slot);
  let firsts: FirstsRead, read: BodiesRead = { ids: new Set(), all: true };
  let lits = new Set<Id>();
  let out: (Prepared & Told) | string = !was ? "the first time" : "";
  if (was && out === "") {
    const { result: a, lits: more } = literalsRead(() => bodiesRead(() => again(place, was, given, roots, run, how)));
    out = a.result;
    if (typeof out !== "string") { lits = new Set([...was.lits, ...more]); for (const id of was.lits) readLit(id); }
    read = { ids: new Set([...was.read.ids, ...a.read.ids]), all: a.read.all };
    if (was.to !== null && typeof out !== "string") moveIdsTo(was.to);
  }
  if (typeof out === "string") {
    editedAgain.whole[out] = (editedAgain.whole[out] ?? 0) + 1;
    if (from !== null) moveIdsTo(from);
    forgetFirstsRead();
    const { result: a, lits: more } = literalsRead(() => bodiesRead(() => run(given, roots)));
    lits = more;
    out = answeredStill(given, a.result);
    read = a.read;
    firsts = firstsRead;
  } else {
    const a = was!.firsts, b = firstsRead, both = (x: ReadonlySet<Id>, y: ReadonlySet<Id>) => (y.size ? new Set([...x, ...y]) : x);
    firsts = { holding: both(a.holding, b.holding), read: both(a.read, b.read), taken: both(a.taken, b.taken), takenRead: both(a.takenRead, b.takenRead), whole: false };
    editedAgain.stood++;
    if (checking()) {
      const to = idsPlace();
      if (from !== null) moveIdsTo(from);
      same(out, answeredStill(given, run(given, roots)), place);
      if (to !== null) moveIdsTo(to);
    }
  }
  if (kept.size >= 64 && !kept.has(slot)) kept.clear();
  // (The steps after bind variables of their own in the substitution.)
  kept.set(slot, { given, out: { ...out, info: { ...out.info, subst: out.info.subst.trial() } }, to: idsPlace(), firsts, read, lits });
  return out as Prepared & T;
}

// What had an answer before a step has one after it, as no step changes an
// answer, though a check again after it may no longer see why (flock's
// `float32 shortest`, whose signs the library's own check read; as with
// `ends`, scalar.ts preparedIn).
// (Asked call by call: to list every one that has an answer types every
// body in the library.)
export function answeredStill(given: Prepared, out: Prepared & Told, of: Iterable<Id> = nodesOfKind(out.code, "call").map((n) => n.id)): Prepared & Told {
  const more: Id[] = [];
  for (const id of of) if (given.info.answered?.has(id) && !out.info.answered?.has(id) && out.code.nodes[id] !== undefined && out.code.nodes[id] === given.code.nodes[id]) more.push(id);
  if (!more.length) return out;
  const answered = new OverSet<Id>(out.info.answered ?? new Set());
  for (const id of more) answered.add(id);
  return { ...out, info: { ...out.info, answered } };
}

const under = (code: Code, d: Id): Node[] => subtreeKept(code, d).map((id) => code.nodes[id]);
const sameNodes = (a: Node[], b: Node[]) => a.length === b.length && a.every((n, i) => n === b[i] || sameValue(n, b[i]));

// Stages and definitions whose last small run wasn't used, and for how many
// more edits none is tried.
const inVain = keptMap<string, number>();

// The answer for `now`, given the one for `was`; or why not.
function again(place: string, { given: was, out, firsts, read }: Kept, now: Prepared, roots: Id[], run: (p: Prepared, roots: Id[]) => Prepared & Told, how: How): (Prepared & Told) | string {
  const { code, info } = now;
  if (firsts.whole) return "a first left for a problem elsewhere";
  if (read.all) return "any body may have been read";
  if (info.errors.length || was.info.errors.length || out.info.errors.length) return "errors";
  if (code.defs.length !== was.code.defs.length || code.defs.some((d, i) => d !== was.code.defs[i])) return "other definitions";
  if (now.names !== was.names && !sameNames(now.names, was.names)) return "names";
  if (!sameOptions(info.options, was.info.options)) return "options";
  const track = tracks.get(code);
  let edited: Id | undefined;
  if (track && first(track.over) === first(was.code)) edited = track.edited;
  else for (const d of code.defs) {
    if (!code.nodes[d] !== !was.code.nodes[d]) return "other definitions";
    if (!code.nodes[d] || subtreeKept(code, d) === subtreeKept(was.code, d) || sameNodes(under(code, d), under(was.code, d))) continue;
    if (edited !== undefined) return "several edited";
    edited = d;
  }
  if (edited === undefined) return "none edited";
  if (code.nodes[edited].kind !== "def") return "a type edited";
  if (!out.code.nodes[edited]) return "not reached";
  if (read.ids.has(edited)) return "its body was read for another";
  const sc = info.schemes.get(edited), wasSc = was.info.schemes.get(edited);
  if (!sc || !wasSc) return "no type";
  if (sc.arith?.length || sc.less?.length || sc.ordered?.length || sc.needs?.length) return "a number type open";
  const text = schemeText(sc.type, info.subst);
  if (text !== schemeText(wasSc.type, was.info.subst) || info.divergent.has(edited) !== was.info.divergent.has(edited)) return "another type";
  if (text.includes(JSON.stringify(CHOICE))) return "it chooses";
  if (shapeOf(code, edited) !== shapeOf(was.code, edited)) return "a value made a function";
  if (answersElsewhere(was, now, edited)) return "another's call answers or not by its body";
  if (how.others && (how.others(was, edited) || how.others(now, edited) || how.others(out, edited))) return "others read its body";
  const at = edited;
  // A first taken holds a copy of what was written there. The definitions
  // whose other searches read it are tried again with it, and none may be
  // taken now (below).
  if (firsts.takenRead.has(at)) return "a first taken read it";
  const holding = firsts.read.has(at) ? [...firsts.holding].filter((d) => d !== at && code.nodes[d] && dependenciesOfAll(code, [d]).has(at)) : [];
  // (A small run whose answer couldn't be used: the definition's next few
  // edits don't pay for another, and then one tries again.)
  const tried = `${place} ${at}`, left = inVain.get(tried);
  if (left) { inVain.set(tried, left - 1); return "in vain the last time"; }
  const r = onSmall(place, now, [at, ...holding], run, holding.length ? 0.75 : 1);
  if (r === "too much") return "its searches reach most of the program";
  inVain.set(tried, 3);
  if (!r) return "a step stopped";
  if (firstsRead.whole) return "a first left for a problem elsewhere";
  if ([at, ...holding].some((d) => firstsRead.taken.has(d))) return "a first taken now";
  if (r.info.errors.length) return "errors after";
  if (how.others?.(r, edited)) return "others read its body";
  // What it refers to: the same, all in the last answer.
  const to = new Set(targetsUnder(r.code, edited)), wasTo = targetsUnder(out.code, edited), own = new Set(subtreeKept(r.code, edited)), wasOwn = new Set(subtreeKept(out.code, edited));
  for (const t of to) if (!own.has(t) && !out.code.nodes[t]) return code.nodes[t] ? "it reaches more" : "a definition made for it";
  const made: (Prepared & Told) | string = put(out, answeredStill(now, r, subtreeKept(r.code, edited)), edited);
  if (typeof made !== "string") {
    if (out.rounded) made.rounded = [...out.rounded.filter((id) => !wasOwn.has(id)), ...(r.rounded ?? []).filter((id) => own.has(id))];
    if (out.reads || r.reads) made.reads = new Set([...(out.reads ?? []), ...(r.reads ?? [])]);
  }
  // What it no longer refers to: reached some other way, or gone.
  const gone = wasTo.filter((t) => !wasOwn.has(t) && !to.has(t));
  if (gone.length && typeof made !== "string") { const reached = dependenciesOfAll(made.code, roots), owner = ownerOfTypeParts(made.code); if (gone.some((t) => !reached.has(owner.get(t) ?? t))) return "it reaches less"; }
  if (typeof made !== "string") { tracks.set(made.code, { over: out.code, edited }); inVain.delete(tried); }
  return made;
}

// Whether a call in another definition is known to have an answer now and
// wasn't, or the other way: x / speed is while speed isn't 0, which
// speed's body says, not its type (signs.ts, I3003).
function answersElsewhere(was: Prepared, now: Prepared, edited: Id): boolean {
  const a = was.info.answered, b = now.info.answered;
  if (a === b) return false;
  for (const d of now.code.defs) {
    if (d === edited || LIBRARY.code.nodes[d] || !now.code.nodes[d]) continue;
    for (const id of subtreeKept(now.code, d)) if (now.code.nodes[id].kind === "call" && !a?.has(id) !== !b?.has(id)) return true;
  }
  return false;
}

// Whether a definition is a function as written, and one with results.
const shapeOf = (code: Code, d: Id): string => {
  const b = code.nodes[(code.nodes[d] as NodeOf<"def">).body ?? ""];
  return b?.kind === "lambda" ? `function of ${b.params.length} ${!!b.results}` : "value";
};

// Types as text, variables by where they come first.
function schemeText(t: Type, s: Subst): string {
  const seen = new Map<number, number>(), rows = new Map<number, number>();
  const at = (m: Map<number, number>, v: number) => { let i = m.get(v); if (i === undefined) m.set(v, (i = m.size)); return i; };
  return JSON.stringify(s.zonk(t), (_, v) => {
    if (v && typeof v === "object" && v.t === "var") return { t: "var", v: at(seen, v.v) };
    if (v && typeof v === "object" && Array.isArray(v.effs) && typeof v.tail === "number") return { ...v, tail: at(rows, v.tail) };
    return v;
  });
}

// What each stage asked for that nothing it was given refers to (an
// implementation, found by type; a definition or builtin a step writes in):
// in the small program from then on.
const asked = keptMap<string, Set<Id>>();

// The stage run on the program of `roots` and what they reach. Where it
// asks for more that the whole program has, again with that. Not run where
// that is more than `share` of the program: typeset's searches reach 87% of
// it, and the small run took as long as the whole one.
function onSmall(place: string, { code, info, names }: Prepared, roots: Id[], run: (p: Prepared, roots: Id[]) => Prepared & Told, share: number): (Prepared & Told) | null | "too much" {
  let more = asked.get(place);
  if (!more) asked.set(place, (more = new Set()));
  const owner = ownerOfTypeParts(code), parent = parentLookup(code);
  const ways = [...waysIn(code, interfaceOps(code)).values()].flatMap((ws) => ws.map((w) => w.def));
  for (let round = 0; round < 6; round++) {
    const tops = new Set<Id>(), ids: Id[] = [], take = [...roots, ...ways, ...more];
    while (take.length) {
      let id = take.pop()!;
      if (!code.nodes[id]) continue;
      id = owner.get(id) ?? id;
      if (code.nodes[id].kind !== "def") for (let p = parent(id); p !== undefined; p = parent(id)) id = p;
      if (tops.has(id)) continue;
      tops.add(id);
      const own = subtreeKept(code, id), mine = new Set(own);
      for (const x of own) ids.push(x);
      for (const t of targetsUnder(code, id)) if (!mine.has(t)) take.push(t);
    }
    if (share < 1 && ids.length > share * code.defs.reduce((n, d) => n + (code.nodes[d] ? subtreeKept(code, d).length : 0), 0)) return "too much";
    const missed = new Set<Id>();
    const nodes = nodesCutFrom(code.nodes, ids, (id) => void missed.add(id));
    const defs = code.defs.filter((d) => tops.has(d));
    // (New nodes' ids are drawn apart, by definition and stage: from where
    // the whole run's are, one could be another definition's, and from
    // where the stage before's were, another of this one's.)
    let out: (Prepared & Told) | undefined, stopped: unknown;
    try { forgetFirstsRead(); out = idsSeeded(`edited ${roots[0]} ${place}`, () => run({ code: { nodes, defs }, info: { ...info, typeOf: new OverMap(info.typeOf), subst: info.subst.trial() }, names }, roots)); } catch (e) { stopped = e; }
    if (missed.size) { for (const id of missed) more.add(id); editedAgain.rounds++; continue; }
    if (out) return out;
    if (checking()) throw stopped;
    return null;
  }
  return null;
}

// The last answer with what the steps made of the edited definition.
function put(out: Prepared, r: Prepared, edited: Id): Prepared | string {
  const ids = subtreeKept(r.code, edited), mine: Record<Id, Node> = {};
  for (const id of ids) mine[id] = r.code.nodes[id];
  const nodes = withNodes(out.code.nodes, mine);
  // (Those it had and has no more: a pass lists a program's nodes.)
  for (const id of subtreeKept(out.code, edited)) if (!mine[id]) dropNode(nodes, id);
  const code: Code = { ...out.code, nodes };
  const layer = layerOf(out.code);
  if (layer) onLayer(code, layer);
  // Its types are said over the substitution of the last answer: each
  // variable left open in them a new one there.
  const subst = out.info.subst.trial(), from = r.info.subst, vars = new Map<number, Type>(), tails = new Map<number, number>();
  let refused = false;
  const moved = (t: Type): Type => {
    if (t.t === "var") {
      if (from.arith.has(t.v) || from.needs.has(t.v) || from.numbers.has(t.v) || from.plain.has(t.v)) refused = true;
      let v = vars.get(t.v);
      if (!v) vars.set(t.v, (v = subst.fresh()));
      return v;
    }
    if (t.t === "con") return t.args.length ? { ...t, args: t.args.map(moved) } : t;
    return { ...t, params: t.params.map(moved), ret: moved(t.ret), eff: movedRow(t.eff) };
  };
  const movedRow = (row: Row): Row => {
    let tail = row.tail;
    if (tail !== null) { let v = tails.get(tail); if (v === undefined) tails.set(tail, (v = subst.freshRow().tail!)); tail = v; }
    return { ...row, tail, ...(row.args ? { args: Object.fromEntries(Object.entries(row.args).map(([e, xs]) => [e, xs.map(moved)])) } : {}) };
  };
  const info: Info = { ...out.info, subst };
  const over = <V,>(to: Map<Id, V> | undefined, more: ReadonlyMap<Id, V> | undefined, as: (v: V) => V): Map<Id, V> | undefined => {
    if (!more) return to;
    const m = new OverMap<Id, V>(to ?? new Map());
    for (const id of ids) { const v = more.get(id); if (v !== undefined) m.set(id, as(v)); else if (m.has(id)) m.delete(id); }
    return m;
  };
  const type = (t: Type) => moved(from.zonk(t));
  info.typeOf = over(out.info.typeOf, r.info.typeOf, type)!;
  info.opAt = over(out.info.opAt, r.info.opAt, type);
  info.solveAt = over(out.info.solveAt, r.info.solveAt, type);
  info.byBody = over(out.info.byBody, r.info.byBody, (x) => x);
  info.copyOf = over(out.info.copyOf, r.info.copyOf, (x) => x);
  info.owner = over(out.info.owner, r.info.owner, (x) => x)!;
  info.reshape = over(out.info.reshape, r.info.reshape, (x) => x);
  // (And not what the last answer said of a node that is another now: a
  // division no longer known to have an answer, typeset's `first fit`.)
  const mineNow = new Set([...ids, ...subtreeKept(out.code, edited)]);
  // (Over what the last answer said, not listed: listing them types every
  // body in the library.)
  for (const k of ["answered", "spread"] as const) if ([...mineNow].some((id) => out.info[k]?.has(id) || r.info[k]?.has(id))) {
    const said = out.info[k] instanceof OverSet ? out.info[k].copied() : new OverSet<Id>(out.info[k] ?? new Set());
    for (const id of mineNow) said.delete(id);
    for (const id of ids) if (r.info[k]?.has(id)) said.add(id);
    info[k] = said;
  }
  if (ids.some((id) => r.info.letSchemes?.has(id) || r.info.embedded?.has(id) || r.info.holes.has(id))) return "a let's own type";
  return refused ? "a number type open inside" : { code, info, names: out.names };
}

// (Checking.) A node's type but for two things a check again of the whole
// program may say otherwise, neither changing what is printed: what a
// reference to a pure builtin may do, which is the effects of where it is
// (impact's `throw`, an Int read as a Float64), and whether a function that
// does nothing may stand where one that does is taken (a row of no effects,
// open or closed: break-page's `bank events`, checked again as another
// definition's folds were fused).
const plainType = (t: Type, p: Prepared, id: Id): Type => {
  const closed = (x: Type): Type => x.t === "con" ? { ...x, args: x.args.map(closed) } : x.t === "fn" ? { ...x, params: x.params.map(closed), ret: closed(x.ret), eff: x.eff.effs.length ? x.eff : { effs: [], tail: null } } : x;
  const z = closed(p.info.subst.zonk(t));
  return z.t === "fn" && p.code.nodes[id].kind === "ref" ? { ...z, eff: { effs: [], tail: null } } : z;
};
// (Checking.) The same definitions, nodes and types, but for the ids of
// nodes the steps made, which are other ones where an edit makes a step
// draw one more: the same id for the same one throughout.
function same(a: Prepared, b: Prepared, place: string): void {
  const no = (what: string) => { throw new Error(`edited again (${place.slice(0, 60)}): ${what}`); };
  if (a.code.defs.length !== b.code.defs.length) no(`${a.code.defs.length} definitions, not ${b.code.defs.length}`);
  const to = new Map<Id, Id>(), back = new Map<Id, Id>(), walks: [Id, readonly Id[], readonly Id[]][] = [];
  b.code.defs.forEach((d, i) => {
    const c = a.code.defs[i];
    if (!a.code.nodes[c] !== !b.code.nodes[d]) no(`${b.names[d] ?? d} isn't in both`);
    if (!b.code.nodes[d]) return;
    const x = subtreeKept(a.code, c), y = subtreeKept(b.code, d);
    if (x.length !== y.length) no(`${b.names[d] ?? d} differs`);
    x.forEach((id, j) => { if ((to.get(id) ?? y[j]) !== y[j] || (back.get(y[j]) ?? id) !== id) no(`${b.names[d] ?? d}: one id for two nodes`); to.set(id, y[j]); back.set(y[j], id); });
    walks.push([d, x, y]);
  });
  const as = (v: unknown): unknown => (typeof v === "string" ? to.get(v) ?? v : Array.isArray(v) ? v.map(as) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [to.get(k) ?? k, as(x)])) : v);
  for (const [d, x, y] of walks) for (let j = 0; j < y.length; j++) {
    const m = a.code.nodes[x[j]], n = b.code.nodes[y[j]];
    if (m !== n && !sameValue(as(m), n)) no(`${b.names[d] ?? d} differs`);
    const s = a.info.typeOf.get(x[j]), t = b.info.typeOf.get(y[j]);
    for (const k of ["answered", "spread"] as const) if (!a.info[k]?.has(x[j]) !== !b.info[k]?.has(y[j])) no(`${k} in ${b.names[d] ?? d} (${n.kind})`);
    if (!s !== !t || (s && t && schemeText(plainType(s, a, x[j]), a.info.subst) !== schemeText(plainType(t, b, y[j]), b.info.subst))) no(`a type in ${b.names[d] ?? d} (${n.kind}): ${s && schemeText(s, a.info.subst)} was ${t && schemeText(t, b.info.subst)}`);
  }
}
