// The block view: what a typed program looks like to someone who reads code
// as indented blocks. Case analyses become indented arms, `if` is just how a
// match on Bool is shown, an immediately applied function is shown as
// `name = value` lines, and every definition is headed by its inferred type
// (inferred, not written: the type is a view too).
//
// Naming is scope-aware: two binders get a subscript only when both are
// visible at the same point and the outer one is used there, since that's
// the only time they could be confused on screen.
//
// One walk draws a definition as lines of pieces in indented groups
// (blocksOf). The text prints them (renderBlocks), and the editor's Blocks
// pane draws them as spans you click (editor/typed.ts), so the two read
// the same: one printer. A piece with an id stands for that node.

import type { Code, Id, Node, NodeOf } from "../model.ts";
import { conditionResults, isUse, isBound, useTarget, isCall, fieldPorts, type Call, bindsOf } from "../model.ts";
import { children, portsOf, resolveRefs, subtree } from "../model.ts";
import { givenBy } from "./directions.ts";
import type { Notation, Presentation } from "../presentation.ts";
import { portLabel } from "./equations.ts";
import type { Info } from "./infer.ts";
import { matchRows, patternWith, sharedOtherwise, type Pat } from "./patterns.ts";
import { paramName } from "./refactor.ts";
import { implementationOps, isOperation } from "./records.ts";
import { partPort } from "./results.ts";
import { chainOperands, CONS, FALSE, MAP as MAP_TYPE, NIL, PAIR_V, S, SET_TYPE, SIGS, TRUE } from "./std.ts";
import { tupleVariant } from "./std-values.ts";
import { answersInput, NUMBER, showIn, Subst } from "./types.ts";
import { formatUnit } from "../units.ts";
import { holeWithUnit, withUnits } from "./unit-types.ts";

const SUB = "₀₁₂₃₄₅₆₇₈₉";
const plain = /^[\p{L}_][\p{L}\p{N}_'′]*$/u;

// A match with one case, on a type with one case, that names the fields:
// it always matches, so it only takes the value apart (an effect's one
// operation is handled, not taken apart).
export function takenApart(code: Code, info: Info | null, n: NodeOf<"match">): boolean {
  if (n.arms.length !== 1 || n.otherwise) return false;
  const arm = code.nodes[n.arms[0]] as NodeOf<"arm">;
  const owner = info?.owner.get(arm.variant);
  const td = owner ? code.nodes[(code.nodes[owner] as NodeOf<"def">).body!] : null;
  return arm.binds.length > 0 && arm.results.every((r) => r === null) && td?.kind === "typedef" && td.variants.length === 1 && !td.effect;
}

// A piece of a line. `pane` pieces are only drawn in the editor (the type
// beside a name, a hole's type), not printed.
export interface Part { id?: Id; cls: string; title?: string; pane?: true; kids: Piece[] }
export type Piece = string | Part;
// A line, or a group of them indented `pad` spaces; either can stand for a
// node.
export type Blk = { line: Piece[]; id?: Id; cls?: string } | { kids: Blk[]; pad: number; id?: Id; cls?: string };

export const pieceText = (ps: Piece[]): string => ps.map((p) => (typeof p === "string" ? p : p.pane ? "" : pieceText(p.kids))).join("");
export const blocksText = (bs: Blk[], ind = ""): string[] => bs.flatMap((b) => ("line" in b ? [ind + pieceText(b.line)] : blocksText(b.kids, ind + " ".repeat(b.pad))));

export function renderBlocks(code: Code, pres: Presentation, info: Info | null, defId: Id): string {
  return blocksText(blocksOf(code, pres, info, defId)).join("\n");
}

// A literal as drawn in the graph and the blocks pane. A long or multiline
// text (a page's CSS, say) shows its first line, clipped, and how many
// lines it has, so it doesn't stretch its view; hovering shows all of it,
// and the inspector edits all of it. The printed text has all of it.
const SHORT = 32;
export function litLabel(v: string | number | boolean, max = SHORT): { short: string; full?: string } {
  if (typeof v !== "string") return { short: String(v) };
  const lines = v.split("\n");
  if (lines.length === 1 && v.length <= max) return { short: JSON.stringify(v) };
  const first = lines.find((l) => l.trim()) ?? "";
  const clip = first.trim().length > max ? `${first.trim().slice(0, max - 1)}…` : `${first.trim()}${lines.length > 1 ? "…" : ""}`;
  return { short: `${JSON.stringify(clip).slice(0, -1)}"${lines.length > 1 ? ` · ${lines.length} lines` : ""}`, full: v };
}

// `glyph`: the infix operator an operand is written with, if any.
type I = { p: Piece[]; prec: number; glyph?: string };
const ATOM = 100;
// How wide a line of the blocks gets before its parts go on lines of
// their own (E289).
const WIDTH = 80;
const part = (cls: string, kids: Piece[], id?: Id, title?: string): Part => ({ cls, kids, ...(id ? { id } : {}), ...(title ? { title } : {}) });
const kw = (s: string) => part("kw", [s]);
const pn = (s: string) => part("pn", [s]);
const ln = (...line: Piece[]): Blk => ({ line });
const grp = (kids: Blk[], pad = 2, id?: Id, cls?: string): Blk => ({ kids, pad, ...(id ? { id } : {}), ...(cls ? { cls } : {}) });
const commas = (ps: Piece[][]): Piece[] => ps.flatMap((p, i) => (i ? [pn(", "), ...p] : p));
// Worked out when it is first asked for.
const once = <T>(f: () => T): (() => T) => { let v: T | undefined; return () => (v ??= f()); };
const trimEnd = (ps: Piece[]): Piece[] => {
  if (!ps.length) return ps;
  const last = ps[ps.length - 1];
  return [...ps.slice(0, -1), typeof last === "string" ? last.trimEnd() : { ...last, kids: trimEnd(last.kids) }];
};
// The first line of some blocks, and the rest without it.
const splitFirst = (bs: Blk[]): [Piece[], Blk[]] => {
  const [b, ...rest] = bs;
  if ("line" in b) return [b.line, rest];
  const [first, inner] = splitFirst(b.kids);
  return [first, [...(inner.length ? [{ ...b, kids: inner }] : []), ...rest]];
};
const appendLast = (bs: Blk[], p: Piece): Blk[] => {
  const b = bs[bs.length - 1];
  return [...bs.slice(0, -1), "line" in b ? { ...b, line: [...b.line, p] } : { ...b, kids: appendLast(b.kids, p) }];
};

// `pane`: drawn for the editor, where a long text is clipped and cases
// that say the same thing stay separate rows, each its own node to edit.
// A loose part (editor/drafts.ts) that used variables of its definition
// takes them as inputs: a lambda at its top whose parameters all stand for
// one (`home`, input → variable). Any other lambda there is the part
// itself, a function.
export function looseParts(code: Code, def: Id, home: Record<Id, Id>): { params: Id[]; expr: Id } | null {
  const d = code.nodes[def];
  if (d?.kind !== "def" || !d.body) return null;
  const b = code.nodes[d.body];
  return b?.kind === "lambda" && b.params.length && b.params.every((p) => home[p]) ? { params: b.params, expr: b.body } : { params: [], expr: d.body };
}

// A fold to a function, applied to starting values: a fold with
// accumulators (BACKLOG E62), when every case is a function of the same
// inputs, by name. queens' safe: fold placed from distance = 1.
export function foldFrom(code: Code, n: Call, nameOf: (id: Id) => string): { fold: NodeOf<"fold">; arms: { arm: NodeOf<"arm">; lam: NodeOf<"lambda"> }[] } | null {
  const f = code.nodes[n.fn];
  if (f?.kind !== "fold" || !n.args.length) return null;
  const arms = f.arms.map((a) => { const arm = code.nodes[a] as NodeOf<"arm">, lam = code.nodes[arm.body]; return { arm, lam: lam.kind === "lambda" ? lam : null }; });
  if (!arms.length || arms.some((x) => x.lam?.params.length !== n.args.length)) return null;
  const ok = arms.every((x) => x.lam!.params.every((p, i) => nameOf(p) === nameOf(arms[0].lam!.params[i])));
  return ok ? { fold: f, arms: arms as { arm: NodeOf<"arm">; lam: NodeOf<"lambda"> }[] } : null;
}

// `loose`: the definition is a loose part, with its inputs' `home`.
// How a part is laid out in the blocks, picked in its menu (E290): on one
// line, on lines of their own, hidden as …, or shown when it is deeper
// than the depth hides. A view: kept in layout.json.
export type Shape = "line" | "lines" | "hidden" | "shown";
// `width`: the characters a line may take, the pane's own width where it
// is known (QA 11-22b M1), else WIDTH.
type BlocksOpts = { pane?: boolean; loose?: Record<Id, Id>; shape?: Record<Id, Shape>; depth?: number; width?: number };
export function blocksOf(code: Code, pres: Presentation, info: Info | null, defId: Id, opts: BlocksOpts = {}): Blk[] {
  const bs = blocksBare(code, pres, info, defId, opts);
  return pres.style.comments === false ? bs : noted(bs, pres, defId);
}

// A part's own comment is a line of its own above the line it is on
// (E291; Ersagun 2026-11-22 chose "line above, both views"), as the
// definition's is above the definition: each comment once, at the first
// line that shows its part. A part hidden as … keeps its comment there.
function noted(bs: Blk[], pres: Presentation, defId: Id): Blk[] {
  const seen = new Set<Id>([defId]);
  const ids = (ps: Piece[], out: Id[] = []): Id[] => { for (const p of ps) if (typeof p !== "string") { if (p.id) out.push(p.id); ids(p.kids, out); } return out; };
  const said = (at: Id[]): Blk[] => at.flatMap((id) => {
    const c = pres.comments[id];
    if (c === undefined || seen.has(id)) return [];
    seen.add(id);
    return resolveRefs(c, (r) => pres.names[r] ?? r).split("\n").map((l): Blk => ({ line: [`-- ${l}`], cls: "cmt" }));
  });
  const walk = (list: Blk[]): Blk[] => list.flatMap((b) => {
    if ("line" in b) return b.cls === "cmt" ? [b] : [...said([...(b.id ? [b.id] : []), ...ids(b.line)]), b];
    return [...said(b.id ? [b.id] : []), { ...b, kids: walk(b.kids) }];
  });
  return walk(bs);
}

function blocksBare(code: Code, pres: Presentation, info: Info | null, defId: Id, opts: BlocksOpts): Blk[] {
  const names = pres.names;
  const pane = !!opts.pane;
  const width = opts.width ?? WIDTH;
  // A binder nobody named is called for its type (items, x, event), as the
  // editor names a new parameter; only what isn't a binder shows its id.
  const given = new Map<Id, string>();
  const base = (id: Id) => names[id] ?? given.get(id) ?? (code.nodes[id]?.kind === "builtin" ? (code.nodes[id] as NodeOf<"builtin">).op : `?${id.slice(0, 4)}`);
  const quote = (s: string) => (pres.style.quote && !plain.test(s) ? pres.style.quote[0] + s + pres.style.quote[1] : s);
  const shown = new Map<Id, string>();
  const inScope: Id[] = [];
  const owner = new Map<Id, Id>();
  for (const id of subtree(code, defId)) for (const c of children(code.nodes[id])) owner.set(c, id);
  const usedUnder = (o: Id, id: Id) => { const at = owner.get(id); return !at || owner.get(o) === at || subtree(code, at).some((x) => { const n = code.nodes[x]; return n.kind === "ref" && n.target === o; }); };
  const nameOf = (id: Id) => quote(shown.get(id) ?? base(id));
  const enter = (ids: Id[]) => {
    for (const id of ids) {
      if (!names[id]) given.set(id, paramName(info?.typeOf.get(id), names));
      const b = base(id);
      // An outer one of the same name counts only if it's used where this
      // one is bound: part = (speed, time) => … reads plainly (QA8 L2).
      const clash = inScope.filter((o) => base(o) === b && usedUnder(o, id)).length;
      shown.set(id, clash ? b + String(clash + 1).split("").map((d) => SUB[+d]).join("") : b);
      inScope.push(id);
    }
  };
  const leave = (ids: Id[]) => ids.forEach(() => inScope.pop());
  const typeAt = (id: Id) => { const t = info?.typeOf.get(id); return t ? showIn(t, names, info!.subst, pres.style.rowDots) : null; };
  // A definition's own type, with the units its signature shows (L252).
  const defTypeAt = (id: Id) => {
    const t = info?.typeOf.get(id);
    const w = t && withUnits(code, id, info!.subst.zonk(t), names);
    return w ? showIn(w.type, w.names, info!.subst, pres.style.rowDots) : typeAt(id);
  };
  // A name, with its type beside it in the pane.
  const bind = (id: Id): Part => { const t = typeAt(id); return part("bnd", [nameOf(id), ...(t ? [{ cls: "ty", pane: true as const, kids: [`: ${t}`] }] : [])], id); };
  const con = (id: Id) => part("con", [base(id)]);
  const pattern = (p: Pat): Piece[] => patternWith<Piece>(p, bind, con, pn, (id) => inline(id).p);

  const node = (id: Id) => code.nodes[id];
  const isBool = (n: NodeOf<"match">) => n.arms.length === 2 && n.arms.every((a) => [TRUE, FALSE].includes((node(a) as NodeOf<"arm">).variant));
  const isIfNode = (id: Id) => { const n = node(id); return n?.kind === "match" && isBool(n); };
  // The ifs drawn as an else if of the one before (E322).
  const chained = new Set<Id>();
  const isLet = (n: Node): boolean => isCall(n) && node(n.fn).kind === "lambda";
  // A step done for what it does, that nothing reads, is just the step.
  const unreadStep = (p: Id, body: Id) => base(p) === "_" || (!names[p] && !subtree(code, body).some((x) => (node(x) as { target?: Id }).target === p));
  // A run of steps short enough to read on one line, each step and what it
  // gives one line high: `print error(…); 2` after a case's arrow, or after
  // handle (Ersagun 2026-11-22, chapters' main).
  // Only in the pane: the text an LLM reads (mcp) keeps a step a line,
  // each with its id.
  const stepsFit = (id: Id, lead: Piece[]): boolean => {
    if (!pane) return false;
    const parts: Id[] = [];
    let at = id;
    for (let c = node(at); isLet(c); c = node(at)) { const l = node((c as Call).fn) as NodeOf<"lambda">; parts.push(...(c as Call).args); at = l.body; }
    if (at === id || [...parts, at].some(tall)) return false;
    return pieceText([...lead, ...inline(id).p]).length <= width;
  };
  // A match whose arms are an effect's operations handles it.
  const isHandler = (n: NodeOf<"match">) => {
    const owner = n.arms.length ? info?.owner.get((node(n.arms[0]) as NodeOf<"arm">).variant) : undefined;
    const d = owner ? node(owner) : null;
    return d?.kind === "def" && !!d.body && !!(node(d.body) as { effect?: true }).effect;
  };

  const takesApart = (n: NodeOf<"match">) => takenApart(code, info, n);
  const fromFold = (n: Call) => (n.args.some(tall) ? null : foldFrom(code, n, base));

  // Steps before a value: lets, and values taken apart.
  const hasSteps = (id: Id) => { const n = node(id); return isLet(n) || (n.kind === "match" && takesApart(n)); };

  // An argument that is an action, a function of nothing, is drawn as what
  // it does, as Scala draws a by-name parameter: count(queens(8)), not
  // count(() => queens(8)). The callee still decides when, and whether, it
  // runs; the tree keeps the lambda, and the pane can still select it.
  // Not when what it gives is itself a function of nothing named there:
  // `() => hello` stays written so, as `hello` there is hello itself (I478).
  const action = (id: Id) => { const t = node(id).kind === "ref" ? info?.typeOf.get(id) : undefined; const r = t && info!.subst.resolve(t); return r?.t === "fn" && r.params.length === 0; };
  // Nor an input given to what asks for something the action does: `() =>
  // command` stays, as attempt(command) runs command (I1608).
  const runs = (fn: Id, i: number) => {
    const f = node(fn);
    if (f.kind !== "ref") return false;
    const t = SIGS[f.target]?.(new Subst()) ?? info?.schemes.get(f.target)?.type, r = t && info && !SIGS[f.target] ? info.subst.resolve(t) : t;
    return r?.t === "fn" && answersInput(r, i, SIGS[f.target] ? undefined : info?.subst);
  };
  const input = (id: Id) => { const n = node(id); return n.kind === "ref" && node(n.target)?.kind === "binder"; };
  const byName = (id: Id, call: Call, i: number): Id => { const n = node(id); return n.kind === "lambda" && n.params.length === 0 && !action(n.body) && !(input(n.body) && runs(call.fn, i)) ? n.body : id; };
  const word = (nota: Notation | undefined, i: number): Piece[] => (nota?.words?.[i] ? [kw(`${nota.words[i]} `)] : []);

  // Does this expression need lines of its own?
  const tall = (id: Id): boolean => {
    const n = node(id);
    // A part picked Hide is one "…", whatever it holds.
    if (shapes[id] === "hidden" && isCall(n) && !isLet(n)) return false;
    // A use with no body is an expression (L211f): it is tall when a given is.
    if (isUse(n) && !isBound(n)) return Object.values(n.given).some(tall);
    if (n.kind === "match" || n.kind === "fold" || isUse(n) || isLet(n)) return true;
    if (isCall(n)) return [n.fn, ...n.args].some(tall);
    if (n.kind === "lambda") return tall(n.body);
    return false;
  };

  // Too wide for one line (E289): a call, a lambda or an if that would run
  // past WIDTH, with what goes before it, is laid out as a tall one is,
  // its parts one under another, indented (Ersagun 2026-11-22: "Some
  // programs are very hard to read this way").
  // Calls deeper than opts.depth, and those picked Hide, read as … (E290).
  const shapes = opts.shape ?? {};
  let depth = 0;
  // An operator, a list or a field read is not a level: a + b's operands
  // are as deep as the sum.
  const counts = (id: Id) => {
    const n = node(id);
    if (!isCall(n) || isLet(n) || listItems(id)) return false;
    const f = node(n.fn), fix = f.kind === "ref" ? pres.style.notation[f.target]?.fixity : undefined;
    return fix !== "infix" && fix !== "prefix" && !(f.kind === "ref" && node(f.target)?.kind === "field");
  };
  // Any call picked Hide is hidden, an operator's or a list's too (the
  // menu offers Hide on each: on `a + b` it did nothing); depth hides only
  // the calls that count as a level.
  const hidden = (id: Id) => {
    if (shapes[id] === "hidden") { const n = node(id); return isCall(n) && !isLet(n); }
    return counts(id) && opts.depth !== undefined && depth > opts.depth && shapes[id] !== "shown";
  };
  const widths = new Map<Id, number>();
  let measuring = false;
  const wide = (id: Id, lead: Piece[] = []): boolean => {
    const n = node(id);
    if (!(isCall(n) || n.kind === "lambda" || (n.kind === "match" && isBool(n)))) return false;
    if (shapes[id] === "line" || hidden(id)) return false;
    if (shapes[id] === "lines") return true;
    let w = widths.get(id);
    if (w === undefined) {
      measuring = true;
      // An if has no inline form of its own (‹match›): it is as wide as its
      // one line, if c then a else b (machine's paired kept a 154-character
      // if on one line).
      const ifWidth = () => { const m = n as NodeOf<"match">, arm = (v: Id) => (node(m.arms.find((a) => (node(a) as NodeOf<"arm">).variant === v)!) as NodeOf<"arm">).body, w = (x: Id) => pieceText(inline(x).p).length; return "if ".length + w(m.scrutinee) + " then ".length + w(arm(TRUE)) + " else ".length + w(arm(FALSE)); };
      try { w = n.kind === "match" ? ifWidth() : pieceText(inline(id).p).length; } finally { measuring = false; }
      widths.set(id, w);
    }
    return w + pieceText(lead).length > width;
  };
  const tallOrWide = (id: Id, lead: Piece[] = []) => tall(id) || wide(id, lead);

  const paren = (r: I, ok: boolean): Piece[] => (ok ? r.p : [pn("("), ...r.p, pn(")")]);
  const atom = (...p: Piece[]): I => ({ p, prec: ATOM });

  // cons(a, cons(b, nil)) is shown as [a, b]: a list is a notation for
  // nested constructors, nothing more.
  // A `list of` call (L181) is the same list, written flat.
  const listItems = (id: Id): Id[] | null => {
    const items: Id[] = [];
    const top = node(id);
    if (isCall(top) && node(top.fn).kind === "ref" && (node(top.fn) as NodeOf<"ref">).target === S.listOf) return [...top.args];
    for (let n = top; ; ) {
      if (n.kind === "ref" && n.target === NIL) return items;
      if (!isCall(n) || node(n.fn).kind !== "ref" || (node(n.fn) as NodeOf<"ref">).target !== CONS) return null;
      items.push(n.args[0]);
      n = node(n.args[1]);
    }
  };

  // A list written in place as a call's one input keeps its brackets,
  // sum([1, 2, 3]): written sum(1, 2, 3) it would read as a call of three
  // inputs, or of a tuple (Ersagun 2026-11-02, E221, undoing E166b's
  // text side; the graph still draws a socket per item, E166).

  // One line.
  const inline = (id: Id): I => {
    if (hidden(id)) return atom(part("call hid", ["…"], id, "Hidden: click to show"));
    if (!counts(id)) return inlineAll(id);
    // One shown by a click counts from itself: what it holds shows as far
    // down as a line's top does.
    const was = depth;
    depth = shapes[id] === "shown" ? 1 : depth + 1;
    try { return inlineAll(id); } finally { depth = was; }
  };
  const inlineAll = (id: Id): I => {
    const n = node(id);
    switch (n.kind) {
      case "lit": {
        // A number written as text (1/2 at Rational) is a number.
        // A Float64 says it, as float64(0.5), so it reads back as one: a
        // number written alone is the number written (L299d, L296).
        // A number with a unit says it: 9.81 m/s² (L252). One whose digits
        // a Float64 doesn't hold writes them as kept (L299f, L299g).
        const unit = n.unit && Object.keys(n.unit).length ? ` ${formatUnit(n.unit)}` : "";
        if (typeof n.value !== "string" || n.of !== undefined) return atom(part("lit", [(n.of === NUMBER && typeof n.value === "number" && !unit ? `as float64(${String(n.value)})` : n.digits ?? String(n.value)) + unit], id));
        // A width is measured as the pane shows a text, so the pane and the
        // text break at the same places.
        if (pane || measuring) { const l = litLabel(n.value); return atom(part("lit", [l.short], id, l.full)); }
        return atom(part("lit", [JSON.stringify(n.value)], id));
      }
      case "hole": {
        const hi = info?.holes.get(id);
        // Beside each hole its type alone: "where a is a number type" said
        // on every hole of □ + □ is noise, and the hover says it in full.
        // With the unit it needs, a pin's too (QA 11-15 Q1): □Float64 u.
        const w = hi && holeWithUnit(code, defId, id, info!.subst.zonk(hi.expected), names);
        return atom(part("hole", ["□", ...(hi ? [{ cls: "ty", pane: true as const, kids: [(w ? showIn(w.type, w.names, info!.subst) : showIn(hi.expected, names, info!.subst)).replace(/ where .*$/s, "")] }] : [])], id));
      }
      case "ref": {
        const nota = pres.style.notation[n.target];
        const t = node(n.target);
        const cls = t?.kind === "binder" ? "var" : t?.kind === "variant" ? "con" : t?.kind === "def" ? "def" : "fn";
        return atom(part(`ref ${cls}`, [nota && nota.fixity === "call" ? nota.glyph : nameOf(n.target)], id));
      }
      case "lambda": {
        // A relation written where it is used (L225e): its inputs, then its
        // results, then the condition on them, as a definition with results
        // reads: `(s, d) → a, b = s = a + b and d = a − b`.
        const rel = n.results?.length && n.results.every((r) => n.params.includes(r)) ? n.results : null;
        if (rel) {
          enter(n.params);
          const ins = n.params.filter((p) => !rel.includes(p)).map(bind), outs = rel.map(bind), body = inline(n.body).p;
          leave(n.params);
          return { p: [part("lam", [pn("("), ...commas(ins.map((b) => [b])), pn(")"), pn(" → "), ...commas(outs.map((b) => [b])), pn(" = "), ...body], id)], prec: 0 };
        }
        enter(n.params);
        const params = n.params.map(bind);
        // Named result ports (L128b) after the inputs, as a definition's
        // read: `(a, b) → r1, r2 => e1, e2` when the body is the tuple of
        // them written out, `=> body` otherwise (editor/typed.ts reads both).
        const ports = n.results?.length && !n.results.every((r) => n.params.includes(r)) ? n.results : null;
        const b = ports ? node(n.body) : undefined;
        const f = isCall(b) ? node(b.fn) : undefined;
        const parts = !ports ? null : ports.length === 1 ? [n.body] : isCall(b) && f?.kind === "ref" && f.target === tupleVariant(ports.length) && b.args.length === ports.length ? b.args : null;
        const named = ports ? [pn(" → "), ...commas(ports.map((r) => [bind(r)]))] : [];
        const body = parts ? commas(parts.map((e) => inline(e).p)) : inline(n.body).p;
        leave(n.params);
        return { p: [part("lam", [pn("("), ...commas(params.map((b) => [b])), pn(")"), ...named, pn(" => "), ...body], id)], prec: 0 };
      }
      case "call": {
        // A use with no body (L211f) reads as a call naming its given
        // ports, a predicate's out = true left out: polar(length = 2, angle = 0).
        if (isUse(n) && !isBound(n)) {
          const t = useTarget(code.nodes, n), outTrue = (e: Id) => { const g = node(e); return g?.kind === "ref" && g.target === TRUE; };
          const given = Object.entries(n.given).filter(([k, e]) => !(k === "out" && outTrue(e)));
          return atom(part("use", [part("ref fn", [nameOf(t)], t), pn("("), ...commas(given.map(([k, e]) => [pn(`${k === "out" ? "result" : portLabel(code, names, t, k)} = `), ...inline(e).p])), pn(")")], id));
        }
        if (isUse(n)) return atom(part("use", ["‹use›"], id));
        const items = listItems(id);
        if (items) return atom(part("call", [pn("["), ...commas(items.map((i) => inline(i).p)), pn("]")], id));
        const f = node(n.fn);
        // A run of steps on one line: each step, then `;`, then what it
        // gives, `‹split book›(path, folder); 0`, as the text writes it.
        if (f.kind === "lambda" && f.params.length === n.args.length) {
          enter(f.params);
          const labels = f.params.map(bind);
          leave(f.params);
          const steps = f.params.flatMap((p, i) => [...(unreadStep(p, f.body) ? [] : [labels[i], pn(" = ")]), ...inline(n.args[i]).p, pn("; ")]);
          enter(f.params);
          const rest = inline(f.body).p;
          leave(f.params);
          // In braces, a block as in C (Ersagun 2026-11-22): where the
          // steps end is plain wherever the run sits.
          return pane ? atom(part("call steps", [pn("{ "), ...steps, ...rest, pn(" }")], id)) : { p: [part("call steps", [...steps, ...rest], id)], prec: 0 };
        }
        const nota = f.kind === "ref" ? pres.style.notation[f.target] : undefined;
        const ops = chainOperands(code, id);
        // Each input is written once: twice at every call would double the
        // time with each call inside another (I2086).
        const inputs = ops ?? n.args;
        const args = once(() => inputs.map(inline));
        const op = (s: string) => part("op", [s], n.fn);
        if (nota?.fixity === "infix" && ops) {
          // a ++ b ++ c: one chain, whichever way the pairs nest.
          const p = nota.prec ?? 5;
          return { p: [part("call", args().flatMap((a, i) => [...(i ? [op(` ${nota.glyph} `)] : []), ...paren(a, a.prec > p)]), id)], prec: p, glyph: nota.glyph };
        }
        if (nota?.fixity === "infix" && inputs.length === 2) {
          const p = nota.prec ?? 5;
          const [l, r] = args();
          // I1118: (-2) ^ 2 and (−x) ^ 2 aren't -2 ^ 2 and −x ^ 2, which
          // read as −(2 ^ 2).
          const first = (ps: Piece[]): string => { const x = ps[0]; return x === undefined ? "" : typeof x === "string" ? x : first(x.kids); };
          const lok = (l.prec > p || (l.prec === p && nota.assoc !== "right")) && !(nota.glyph === "^" && /^[-−]/.test(first(l.p)));
          // A right operand at the same level needs none only when it is
          // the same operator, one that associates: a · (b / c) isn't
          // a · b / c, which reads as (a · b) / c.
          const rok = r.prec > p || (r.prec === p && nota.assoc !== "left" && nota.assoc !== undefined && r.glyph === nota.glyph);
          return { p: [part("call", [...paren(l, lok), op(` ${nota.glyph} `), ...paren(r, rok)], id)], prec: p, glyph: nota.glyph };
        }
        if (nota?.fixity === "prefix" && inputs.length === 1) {
          const p = nota.prec ?? 9;
          return { p: [part("call", [op(nota.glyph), ...paren(args()[0], args()[0].prec > p)], id)], prec: p };
        }
        // A field read is drawn as p.x: it is still the field's projection
        // called on p, the way it runs backwards.
        // A tuple's part reads by the result port it came out of,
        // results.drift, where the function names its results (I131).
        if (f.kind === "ref" && node(f.target)?.kind === "field" && !isOperation(code, f.target) && inputs.length === 1) {
          const port = partPort(code, f.target, n.args[0]);
          return atom(part("call", [...paren(args()[0], args()[0].prec >= ATOM), pn("."), part("ref fn", [nameOf(port && names[port] ? port : f.target)], n.fn)], id));
        }
        // A tuple is written as its type is, (1, "a") (L143); a click on
        // its parentheses or commas picks the tuple.
        if (f.kind === "ref" && /^std\.tuple\d\.tuple$/.test(f.target) && inputs.length >= 2) return atom(part("call", [pn("("), ...commas(args().map((a) => a.p)), pn(")")], id));
        // A named function's name stands for its call, as an operator's
        // glyph does: clicking it picks the whole call (the editor's
        // Change the function is how the name itself is replaced).
        const named = inline(n.fn);
        const head = f.kind === "ref" ? { ...named, p: named.p.map((x) => (typeof x === "string" ? x : { ...x, cls: `${x.cls} head` })) } : named;
        const shownArgs = ops ? args().map((a) => a.p) : n.args.map((a, i) => {
          const b = byName(a, n, i), kids = [...word(nota, i), ...inline(b).p];
          return b === a ? kids : [part("lam byname", kids, a)];
        });
        return atom(part("call", [...paren(head, head.prec >= ATOM), pn("("), ...commas(shownArgs), pn(")")], id));
      }
      default: return atom(part(n.kind, [`‹${n.kind}›`], id));
    }
  };

  // A map or a set built from a list written out reads as a table, one
  // row per entry, keys left (DATA-STRUCTURES.md): what it is, not the
  // pairs it is spelled with. Found by its type, whatever builds it.
  const table = (id: Id): { fn: Id; rows: { at: Id; cells: Id[] }[] } | null => {
    const n = node(id), t = info?.typeOf.get(id);
    const r = t ? info!.subst.resolve(t) : null;
    if (!isCall(n) || n.args.length !== 1 || r?.t !== "con" || (r.id !== MAP_TYPE && r.id !== SET_TYPE)) return null;
    const items = listItems(n.args[0]);
    if (!items?.length) return null;
    const rows = items.map((x) => {
      const c = node(x);
      if (r.id === SET_TYPE) return { at: x, cells: [x] };
      return isCall(c) && node(c.fn).kind === "ref" && (node(c.fn) as NodeOf<"ref">).target === PAIR_V ? { at: x, cells: c.args } : null;
    });
    return rows.every((x) => x) ? { fn: n.fn, rows: rows as { at: Id; cells: Id[] }[] } : null;
  };

  // Lines for an expression. `lead` is what goes before it on its first
  // line ("x = ", "→ ").
  const block = (id: Id, lead: Piece[]): Blk[] => {
    const n = node(id);
    // A block you can click.
    const hold = (kids: Blk[], cls = "blk") => [grp(kids, 0, id, cls)];
    // A part picked Hide is its "…", however it is laid out shown.
    if (hidden(id)) return [ln(...lead, ...inline(id).p)];
    // An implementation reads as its operations, one a line (area: …): it
    // is the interface's record at a type, which no one calls by name.
    const ops = isCall(n) ? implementationOps(code, n.fn) : null;
    if (ops && isCall(n) && ops.length === n.args.length) {
      const lines = n.args.flatMap((a, i) => block(a, [part("fld", [nameOf(ops[i])], ops[i]), pn(": ")]));
      return hold(lead.length ? [ln(...trimEnd(lead)), grp(lines)] : lines);
    }
    const tab = table(id);
    if (tab && !tab.rows.some((r) => r.cells.some(tall))) {
      //   as map
      //     "one" → 1
      //     "two" → 2
      const cells = tab.rows.map((r) => r.cells.map((c) => inline(c).p));
      const wide = Math.max(...cells.map((c) => pieceText(c[0]).length));
      const rows = tab.rows.map((r, i): Blk => {
        const [k, v] = cells[i];
        return { line: v ? [...k, " ".repeat(wide - pieceText(k).length), pn(" → "), ...v] : k, id: r.at, cls: "entry" };
      });
      return hold([ln(...lead, ...inline(tab.fn).p), grp(rows)], "blk table");
    }
    const items = listItems(id);
    if (items && (tall(id) || wide(id, lead))) {
      // A list of tall items (a page's elements) is still a list: [ … ],
      // one item under another, as on one line.
      const rows = items.flatMap((x, i) => (i < items.length - 1 ? appendLast(block(x, []), pn(",")) : block(x, [])));
      return hold([ln(...lead, pn("[")), grp(rows), ln(pn("]"))]);
    }
    if (!tallOrWide(id, lead)) return [ln(...lead, ...inline(id).p)];
    if (isCall(n) && isLet(n)) {
      // A run of steps is one column, each step its own line: x = …, then
      // the next, not each one nested inside the one before (the right-
      // nested lets are how the tree holds an order, not how it reads).
      // In braces, each step ending in `;`, as a C block (Ersagun
      // 2026-11-22: "a C-like {} block"); for mcp, a step a line as before.
      if (!pane) {
        const lam = node(n.fn) as NodeOf<"lambda">;
        enter(lam.params);
        const labels = lam.params.map(bind);
        leave(lam.params);
        const steps = lam.params.flatMap((p, i) => block(n.args[i], unreadStep(p, lam.body) ? [] : [labels[i], pn(" = ")]));
        enter(lam.params);
        const rest = block(lam.body, lead);
        leave(lam.params);
        return [...hold(steps, "step"), ...rest];
      }
      const steps: Blk[] = [], entered: Id[][] = [];
      let at: Id = id;
      for (let c = node(at); isCall(c) && isLet(c); c = node(at)) {
        const lam = node(c.fn) as NodeOf<"lambda">, args = c.args;
        // The values can't see the names they're bound to, so show them first.
        enter(lam.params);
        const labels = lam.params.map(bind);
        leave(lam.params);
        steps.push(...lam.params.flatMap((p, i) => appendLast(block(args[i], unreadStep(p, lam.body) ? [] : [labels[i], pn(" = ")]), pn(";"))));
        enter(lam.params);
        entered.push(lam.params);
        at = lam.body;
      }
      const rest = block(at, []);
      for (const ps of entered.reverse()) leave(ps);
      return hold([ln(...lead, pn("{")), grp([...hold(steps, "step"), ...rest]), ln(pn("}"))]);
    }
    if (n.kind === "match" && isBool(n)) {
      const arm = (v: Id) => node(n.arms.find((a) => (node(a) as NodeOf<"arm">).variant === v)!) as NodeOf<"arm">;
      const t = arm(TRUE), f = arm(FALSE);
      // An else if of a chain is one row per test, as its first if (E322).
      if (!chained.has(id) && !tall(n.scrutinee) && !tall(t.body) && !tall(f.body) && !wide(id, lead)) {
        return [ln(...lead, part("blk", [kw("if "), ...inline(n.scrutinee).p, part("arm", [kw(" then "), ...inline(t.body).p], t.id), part("arm", [kw(" else "), ...inline(f.body).p], f.id)], id))];
      }
      // A tall condition goes under the if, deeper than then and else, so
      // its own arms can't be read as the branches:
      //   if match t
      //       symbol(m) → m = "+"
      //       otherwise → false
      //     then …
      // A let would read as a comparison after the if, so it starts below.
      let head: Blk[];
      if (hasSteps(n.scrutinee)) head = [ln(...lead, kw("if")), grp(block(n.scrutinee, []), 4)];
      else {
        const [first, rest] = splitFirst(block(n.scrutinee, []));
        head = [ln(...lead, kw("if "), ...first), ...(rest.length ? [grp(rest)] : [])];
      }
      // A branch with steps before its value gets then/else on a line of
      // its own, so the steps are inside the branch, not before the word.
      // An else if chain is flat (E322): each else at the first if's indent,
      //   if c1
      //     then a
      //   else if c2
      //     then b
      //   else c
      // as a match on values is one row per case (machine's instruction of
      // was a 21-deep staircase).
      const elseIf = isIfNode(f.body);
      if (elseIf) chained.add(f.body);
      const branch = (a: NodeOf<"arm">, w: string, pad = 2) => grp(hasSteps(a.body) && !(pane && isLet(node(a.body))) ? [ln(kw(w)), grp(block(a.body, []))] : block(a.body, [kw(`${w} `)]), pad, a.id, "arm");
      // In the pane an else if's box sits on its else's line, not inset by
      // a box's padding (page.html .blk.chained).
      return hold([...head, branch(t, "then"), branch(f, "else", elseIf || chained.has(id) ? 0 : 2)], chained.has(id) ? "blk chained" : "blk");
    }
    // A match with one case on a type with one case always matches: it is
    // taking the value apart, drawn as a let, pair(x, y) = centre.
    if (n.kind === "match" && takesApart(n)) {
      const arm = node(n.arms[0]) as NodeOf<"arm">;
      enter(arm.binds);
      const pat = [part("arm", pattern({ con: arm.variant, args: arm.binds.map((v) => ({ v })) }), arm.id), pn(" = ")];
      leave(arm.binds);
      const lines = block(n.scrutinee, pat);
      enter(arm.binds);
      const rest = block(arm.body, lead);
      leave(arm.binds);
      return [...hold(lines, "step"), ...rest];
    }
    if (n.kind === "match" || n.kind === "fold") {
      const handles = n.kind === "match" && isHandler(n);
      const arms: Blk[] = [];
      const row = (body: Id, head: Piece[], at?: Id) => arms.push(grp(hang(body, [...head, pn(" → ")]), 0, at, "arm"));
      // A match on values (L164c): each arm is its value, "add" → …, then
      // otherwise (E225).
      const byValue = n.kind === "match" && n.arms.some((a) => (node(a) as NodeOf<"arm">).value);
      if (byValue) {
        for (const a of n.arms) { const arm = node(a) as NodeOf<"arm">; row(arm.body, arm.value ? inline(arm.value).p : pattern({ con: arm.variant, args: [] }), a); }
        if (n.otherwise) row(n.otherwise, [kw("otherwise")]);
      } else if (n.kind === "match" && !handles) {
        // A case whose body only takes one of its fields apart further reads
        // as one row per inner case: nested patterns (patterns.ts). Cases
        // that say the same thing read once, as the otherwise; in the pane,
        // editing it edits every copy (sameEverywhere).
        const { rows, otherwise, folded } = sharedOtherwise(code, matchRows(code, info, n), n.otherwise ?? undefined);
        const copies = folded.length + (folded.length && n.otherwise ? 1 : 0);
        for (const r of rows) {
          enter(r.binds);
          row(r.body, pattern(r.pat), r.at);
          leave(r.binds);
        }
        if (otherwise) row(otherwise, [copies && pane ? part("kw", ["otherwise"], undefined, `The same in ${copies} places: changing it changes every one`) : kw("otherwise")]);
      } else {
        for (const a of n.arms) {
          const arm = node(a) as NodeOf<"arm">;
          // An operation answered later binds the rest after its fields,
          // read like a fold's folded values: yield(item) with rest.
          const op = node(arm.variant) as NodeOf<"variant">;
          const later = handles && op.later && arm.binds.length === op.fields.length + 1;
          const fields = later ? arm.binds.slice(0, -1) : arm.binds;
          const results = later ? [arm.binds[arm.binds.length - 1]] : arm.results.filter((r): r is Id => r !== null);
          enter([...fields, ...results]);
          row(arm.body, [...pattern({ con: arm.variant, args: fields.map((v) => ({ v })) }), ...(results.length ? [kw(" with "), ...commas(results.map((r) => [bind(r)]))] : [])], a);
          leave([...fields, ...results]);
        }
        if (n.kind === "match" && n.otherwise) row(n.otherwise, [kw("otherwise")]);
      }
      // Steps handled or matched on go under the word, deeper than the
      // arms, in their order (Ersagun 2026-11-22, chapters' main read
      // `handle ((_) => 0)(‹split book›(path, folder))`):
      //   handle
      //       ‹split book›(path, folder)
      //       0
      //     abort(why) → …
      const word = kw(`${handles ? "handle" : n.kind}`);
      if (tall(n.scrutinee) && !stepsFit(n.scrutinee, [...lead, word, " "])) return hold([ln(...lead, word), grp(block(n.scrutinee, []), 4), grp(arms)]);
      return hold([ln(...lead, word, " ", ...inline(n.scrutinee).p), grp(arms)]);
    }
    if (isBound(n)) {
      // A use of a definition with results, in the direction it declares
      // (RESULTS.md): length, angle = polar(x, y), the results side by side.
      const f = node(useTarget(code.nodes, n));
      const own = f?.kind === "def" ? portsOf(code.nodes, f.id) : null;
      const lam = own?.condition && f?.kind === "def" ? node(f.body!) as NodeOf<"lambda"> : null;
      if (own?.condition && lam) {
        const results = own.results, ins = own.inputs;
        const outTrue = node(n.given.out)?.kind === "ref" && (node(n.given.out) as NodeOf<"ref">).target === TRUE;
        const declared = Object.keys(n.given).length === ins.length + 1 && ins.every((p) => p in n.given) && Object.keys(bindsOf(n)).length === results.length && results.every((r) => r in bindsOf(n));
        // Another direction names what it's given, and its results are
        // the ports it binds, in the definition's order.
        const ports = lam.params, other = Object.keys(n.given).every((k) => k === "out" || ports.includes(k)) && Object.keys(bindsOf(n)).every((k) => ports.includes(k));
        if (outTrue && (declared || other)) {
          const order = declared ? results : ports.filter((p) => p in bindsOf(n));
          const bound = order.map((r) => bindsOf(n)[r]);
          const args = declared ? ins.map((p) => inline(n.given[p]).p) : ports.filter((p) => p in n.given).map((p) => [pn(`${portLabel(code, names, useTarget(code.nodes, n), p)} = `), ...inline(n.given[p]).p]);
          enter(bound);
          const out = hold([ln(...lead, ...commas(bound.map((b) => [bind(b)])), pn(" = "), part("ref fn", [nameOf(useTarget(code.nodes, n))], useTarget(code.nodes, n)), pn("("), ...commas(args), pn(")")), grp(block(n.body, []))]);
          leave(bound);
          return out;
        }
      }
      // An interface's field with results (POLAR.md), in the direction it
      // declares: x, y = polar(r, t), a result nobody reads as _.
      if (f?.kind === "field" && fieldPorts(code.nodes, f)) {
        const fr = fieldPorts(code.nodes, f)!.outs, ins = Object.keys(n.given).filter((k) => k !== "out").map(Number).sort((a, b) => a - b);
        if (ins.every((i) => !fr.includes(i)) && Object.keys(bindsOf(n)).every((k) => fr.includes(Number(k)))) {
          const bound = Object.values(bindsOf(n));
          enter(bound);
          const outs = fr.map((i) => (String(i) in bindsOf(n) ? [bind(bindsOf(n)[String(i)])] : [pn("_")]));
          const out = hold([ln(...lead, ...commas(outs), pn(" = "), part("ref fn", [nameOf(useTarget(code.nodes, n))], useTarget(code.nodes, n)), pn("("), ...commas(ins.map((i) => inline(n.given[String(i)]).p)), pn(")")), grp(block(n.body, []))]);
          leave(bound);
          return out;
        }
      }
      // solve polar(x = …, y = …) for length, angle as r, θ
      const label = (k: string) => (k === "out" ? "result" : portLabel(code, names, useTarget(code.nodes, n), k));
      const givenArgs = commas(Object.entries(n.given).map(([k, e]) => [pn(`${label(k)} = `), ...inline(e).p]));
      const bound = Object.values(bindsOf(n));
      enter(bound);
      const wanted = commas(Object.entries(bindsOf(n)).map(([k, b]) => (nameOf(b) === label(k) ? [bind(b)] : [pn(`${label(k)} as `), bind(b)])));
      const out = hold([ln(...lead, kw("solve "), part("ref fn", [nameOf(useTarget(code.nodes, n))], useTarget(code.nodes, n)), pn("("), ...givenArgs, pn(")"), kw(" for "), ...wanted), grp(block(n.body, []))]);
      leave(bound);
      return out;
    }
    if (n.kind === "lambda") {
      enter(n.params);
      const out = hold([ln(...lead, pn("("), ...commas(n.params.map((p) => [bind(p)])), pn(") =>")), grp(block(n.body, []))]);
      leave(n.params);
      return out;
    }
    if (isCall(n)) {
      // A call with a tall argument: the tall parts go on their own lines.
      const f = node(n.fn);
      // Its name is the call's, as on one line (I4064): clicked, it picks the call.
      const head = f.kind === "ref" ? [part("ref fn head", [nameOf(f.target)], n.fn)] : [pn("("), ...inline(n.fn).p, pn(")")];
      // An operator's operands one under another, each after the operator:
      //   show(…)
      //   ++ " · "
      //   ++ handle …
      const nota = f.kind === "ref" ? pres.style.notation[f.target] : undefined;
      const ops = chainOperands(code, id) ?? n.args;
      if (nota?.fixity === "infix" && ops.length >= 2) {
        const p = nota.prec ?? 5;
        const one = (a: Id, lead: Piece[]): Blk[] => {
          if (!tallOrWide(a, lead)) { const r = inline(a); return [ln(...lead, ...paren(r, r.prec > p))]; }
          const lines = block(a, []);
          // An if on one line takes in everything after its else, so as an
          // operand it is bracketed: (if c < 0 then "-" else "") ++ …
          const an = node(a);
          // An operand with steps before its value is bracketed, the steps
          // inside: they'd read as a binding in the middle of the chain,
          // and what follows as its own line (Ersagun 2026-11-14 on
          // Lockstep's `fixed(steps) = position` then `++ show(steps)`).
          if (hasSteps(a)) return [ln(...lead, pn("(")), grp(lines, 2), ln(pn(")"))];
          // One only too wide that binds looser than the operator keeps its
          // brackets around its lines: a · (b + c), not a · b + c.
          if (!tall(a) && inline(a).prec <= p) return [ln(...lead, pn("(")), grp(lines, 2), ln(pn(")"))];
          return lines.length === 1 && "line" in lines[0] && an.kind === "match" && isBool(an) ? [ln(...lead, pn("("), ...lines[0].line, pn(")"))] : block(a, lead);
        };
        const chain = (first: Piece[]) => ops.flatMap((a, i) => one(a, i ? [part("op", [`${nota.glyph} `], n.fn)] : first));
        // Only too wide, after a name or an arrow: the operands go under it,
        // indented, so they don't read as lines of their own.
        //   ‹total› =
        //     a
        //     + b
        if (!tall(id) && lead.length) return hold([ln(...trimEnd(lead)), grp(chain([]))]);
        return hold(chain(lead));
      }
      // A fold to a function, applied: what queens' safe does to thread a
      // distance through the fold. It reads as a fold with an accumulator,
      // from its starting value, each case given the accumulator by name:
      //   fold placed from distance = 1
      //     cons(queen, others) with ‹others safe› → … ‹others safe›(distance + 1)
      // When every case is a function of the same inputs, by name. Two or
      // more: from (from = zero′, r = ‹if zero›()).
      const from = fromFold(n);
      if (from) {
        const starts = n.args.map((a) => inline(a).p);
        const arms: Blk[] = from.arms.map(({ arm, lam }) => {
          const results = arm.results.filter((r): r is Id => r !== null);
          enter([...arm.binds, ...results, ...lam.params]);
          const b = grp(hang(lam.body, [...pattern({ con: arm.variant, args: arm.binds.map((v) => ({ v })) }), ...(results.length ? [kw(" with "), ...commas(results.map((r) => [bind(r)]))] : []), pn(" → ")]), 0, arm.id, "arm");
          leave([...arm.binds, ...results, ...lam.params]);
          return b;
        });
        const inits = commas(from.arms[0].lam.params.map((x, i) => [bind(x), pn(" = "), ...starts[i]]));
        const many = n.args.length > 1 ? [pn("("), ...inits, pn(")")] : inits;
        return hold([ln(...lead, kw("fold "), ...inline(f.kind === "fold" ? f.scrutinee : n.fn).p, kw(" from "), ...many), grp(arms)]);
      }
      if (n.args.every((a) => !tall(a)) && tall(n.fn)) return hold([...block(n.fn, [...lead, kw("apply ")]), grp([ln(kw("to "), pn("("), ...commas(n.args.map((a) => inline(a).p)), pn(")"))])]);
      const args = ops.map((a, i) => {
        const b = ops === n.args ? byName(a, n, i) : a;
        const lines = b === a ? block(a, ops === n.args ? word(nota, i) : []) : [grp(block(b, word(nota, i)), 0, a, "lam byname")];
        return i < ops.length - 1 ? appendLast(lines, pn(",")) : lines;
      });
      return hold([ln(...lead, ...head, pn("(")), grp(args.flat()), ln(pn(")"))]);
    }
    return [ln(...lead, ...inline(id).p)];
  };
  const hang = (id: Id, head: Piece[]): Blk[] => (stepsFit(id, head) ? [ln(...head, ...inline(id).p)] : pane && isLet(node(id)) ? block(id, head) : tallOrWide(id, head) ? [ln(...trimEnd(head)), grp(block(id, []))] : block(id, head));

  const def = node(defId) as NodeOf<"def">;
  const body = def.body ? node(def.body) : null;
  const out: Blk[] = [];
  const self = () => part("def", [nameOf(defId)], defId);
  const comment = pres.comments[defId];
  if (comment) out.push({ line: [`-- ${resolveRefs(comment, nameOf)}`], cls: "cmt" });
  if (body?.kind === "typedef") {
    enter(body.params);
    out.push(ln(kw(`${body.effect ? "effect" : body.interface ? "interface" : "type"} `), self(), ...body.params.flatMap((p) => [" ", bind(p)])));
    // An interface reads as its operations and their types: its one case
    // is how it is held, a record, not something anyone writes.
    if (body.interface) {
      out.push(grp((node(body.variants[0]) as NodeOf<"variant">).fields.map((f) => ({ line: [part("fld", [nameOf(f), part("ty", [` : ${typeText((node(f) as NodeOf<"field">).type)}`])], f)], id: f, cls: "variant" }))));
      return out;
    }
    out.push(grp(body.variants.map((v) => {
      const vn = node(v) as NodeOf<"variant">;
      const fs = vn.fields.map((f) => [part("fld", [nameOf(f), part("ty", [`: ${typeText((node(f) as NodeOf<"field">).type)}`])], f)]);
      // What a packing case's own type has (L256): `where a has Appliance`.
      const has = vn.has?.length ? [kw(" where "), part("ty", [vn.has.map((h) => { const t = node(h) as NodeOf<"tref">; return `${typeText(t.args[0])} has ${nameOf(t.target)}`; }).join(", ")])] : [];
      return { line: [pn("| "), con(v), ...(fs.length ? [pn("("), ...commas(fs), pn(")")] : []), ...has, ...(vn.returns ? [kw(" returns "), part("ty", [typeText(vn.returns)])] : []), ...(vn.returns && vn.later ? [kw(", later")] : [])], id: v, cls: "variant" };
    })));
    return out;
  }
  // A loose part (editor/drafts.ts) reads as the expression it is, with the
  // variables it uses by their names: not as a function named _1.
  const lp = opts.loose && body ? looseParts(code, defId, opts.loose) : null;
  if (lp) {
    const { params, expr } = lp;
    enter(params);
    out.push(...hang(expr, [part("def", ["loose"], defId), pn(": ")]));
    leave(params);
    return out;
  }
  // A definition with results shows the direction it declares: its inputs,
  // the effects of finding its results, and the results by name.
  const defResults = conditionResults(code.nodes, defId);
  const shape = defResults && body?.kind === "lambda" ? body : null;
  const effs = info?.directions?.get(defId);
  // A constraint on its type variables is said once, at the end.
  const first = shape?.params.map((p) => typeAt(p) ?? "").find((x) => x.includes(" where ")) ?? "", where = first ? first.slice(first.indexOf(" where ")) : "";
  const bare = (p: Id) => typeAt(p)!.split(" where ")[0];
  const t = shape && effs && shape.params.every((p) => typeAt(p))
    ? `(${shape.params.filter((p) => !defResults!.includes(p)).map(bare).join(", ")}) ${effs.length ? `-[${effs.map(nameOf).join(", ")}]->` : "->"} ${defResults!.map((r) => `${nameOf(r)}: ${bare(r)}`).join(", ")}${where}`
    : defTypeAt(defId);
  // A … in it says, on hover, whose effects it stands for (E261): the
  // functions the definition is given.
  const fnsGiven = t?.includes("…") && body?.kind === "lambda" ? body.params.filter((p) => { const n = node(p); const ty = info?.typeOf.get(p); return n && ty && info!.subst.resolve(ty).t === "fn"; }).map(nameOf) : [];
  const dotsSay = fnsGiven.length ? `… is whatever ${fnsGiven.length > 1 ? `${fnsGiven.slice(0, -1).join(", ")} and ${fnsGiven.at(-1)} do` : `${fnsGiven[0]} does`} when called: the effects of the function${fnsGiven.length > 1 ? "s" : ""} it's given` : undefined;
  if (t) out.push(ln(self(), part("ty big", [` : ${t}`], undefined, dotsSay)));
  if (!body) return [...out, ln(self(), pn(" = "), kw("extern"))];
  if (body.kind === "lambda") {
    enter(body.params);
    // A definition with results shows them after its inputs (RESULTS.md),
    // and when each is an expression of the inputs, `= e1, e2` for
    // `r1 = e1 and r2 = e2`.
    const results = defResults ?? [];
    const head = [self(), pn("("), ...commas(body.params.filter((p) => !results.includes(p)).map((p) => [bind(p)])), pn(")")];
    // A function with named result ports (L128b) reads the same way: its
    // results by name after its inputs, and `= e1, e2` when its body is the
    // tuple of them written out.
    const ports = !results.length && body.results?.length ? body.results : null;
    if (ports) {
      const b = node(body.body);
      const f = isCall(b) ? node(b.fn) : undefined;
      const parts = ports.length === 1 ? [body.body] : isCall(b) && f?.kind === "ref" && f.target === tupleVariant(ports.length) && b.args.length === ports.length ? b.args : null;
      const named = [...head, pn(" → "), ...commas(ports.map((r) => [bind(r)])), pn(" = ")];
      if (parts) out.push(ln(...named, ...commas(parts.map((e) => inline(e).p))));
      else out.push(...hang(body.body, named));
      leave(body.params);
      return out;
    }
    const each = results.length ? givenBy(code, body.body, results) : null;
    if (each) out.push(ln(...head, pn(" → "), ...commas(results.map((r) => [bind(r)])), pn(" = "), ...commas(each.map((e) => inline(e).p))));
    else out.push(...hang(body.body, results.length ? [...head, pn(" → "), ...commas(results.map((r) => [bind(r)])), pn(" = ")] : [...head, pn(" = ")]));
    leave(body.params);
  } else out.push(...hang(def.body!, [self(), pn(" = ")]));
  return out;

  // The expression each result equals, in order, when the body is just
  // `r1 = e1 and r2 = e2 …` with no result inside any e; null otherwise.
  function typeText(id: Id): string {
    const n = node(id);
    if (n.kind === "tfun") return `(${n.params.map(typeText).join(", ")}) ${n.effects?.length ? `-[${n.effects.map(nameOf).join(", ")}]->` : "->"} ${typeText(n.result)}`;
    const r = n as NodeOf<"tref">;
    // A unit written in the type follows it (`Float64 m/s`, L252).
    return [nameOf(r.target), ...r.args.map((a) => { const s = typeText(a); return s.includes(" ") ? `(${s})` : s; }), ...(r.unit && Object.keys(r.unit).length ? [formatUnit(r.unit)] : [])].join(" ");
  }
}
