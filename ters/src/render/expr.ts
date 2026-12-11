// Shared pieces for the text-ish views: applying a notation, parenthesizing
// by precedence, and attaching comments. Parentheses are computed here, at
// display time; the tree never contains them.

import { resolveRefs, subtree, type Code, type Id, type Node } from "../model.ts";
import type { Presentation } from "../presentation.ts";
import type { Namer } from "./namer.ts";
import { formatUnit, type Unit } from "../units.ts";

// `glyph`: the infix operator a part is written with, if any.
export interface R { text: string; prec: number; glyph?: string }
export const ATOM = 100;
export const atom = (text: string): R => ({ text, prec: ATOM });

const paren = (r: R, ok: boolean) => (ok ? r.text : `(${r.text})`);

export function callText(pres: Presentation, namer: Namer, fn: Node, args: R[], fnText: () => R): R {
  const head = fn.kind === "ref" ? fn.target : null;
  const nota = head ? pres.style.notation[head] : undefined;
  if (nota?.fixity === "infix" && args.length === 2) {
    const p = nota.prec ?? 5;
    const [l, r] = args;
    // I1118: (-2) ^ 2 isn't -2 ^ 2, which reads as −(2 ^ 2).
    const lok = (l.prec > p || (l.prec === p && nota.assoc !== "right")) && !(nota.glyph === "^" && /^[-−]/.test(l.text));
    // The same operator only: a · (b / c) isn't a · b / c.
    const rok = r.prec > p || (r.prec === p && nota.assoc !== "left" && nota.assoc !== undefined && r.glyph === nota.glyph);
    return { text: `${paren(l, lok)} ${nota.glyph} ${paren(r, rok)}`, prec: p, glyph: nota.glyph };
  }
  if (nota?.fixity === "prefix" && args.length === 1) {
    const p = nota.prec ?? 9;
    return { text: `${nota.glyph}${paren(args[0], args[0].prec > p)}`, prec: p };
  }
  // A tuple is written as its type is, (1, "a"), not tuple(1, "a")
  // (L143): the design writes tuples that way, and show does (L143a).
  if (head && /^std\.tuple\d\.tuple$/.test(head) && args.length >= 2) return atom(`(${args.map((a) => a.text).join(", ")})`);
  // fnText marks footnotes, so it runs at most once.
  const fr = head ? undefined : fnText();
  const name = fr ? paren(fr, fr.prec === ATOM) : nota?.glyph ?? namer.name(head!);
  return atom(`${name}(${args.map((a) => a.text).join(", ")})`);
}

// Comments that can't sit on their own line are shown as numbered footnotes.
export class Footnotes {
  private notes: string[] = [];
  private pres: Presentation;
  private namer: Namer;

  constructor(pres: Presentation, namer: Namer) {
    this.pres = pres;
    this.namer = namer;
  }

  mark(id: Id, r: R): R {
    const c = comment(this.pres, this.namer, id);
    if (c === undefined) return r;
    this.notes.push(c);
    return atom(`${paren(r, r.prec === ATOM)}[${this.notes.length}]`);
  }

  lines(): string[] {
    return this.notes.map((c, i) => `  [${i + 1}] ${c}`);
  }
}

// Comments are structured too: "{3fa2c19e}" inside a comment is a reference
// to that node and is shown with its current display name, so renaming a
// variable updates the prose that talks about it.
export function comment(pres: Presentation, namer: Namer, id: Id): string | undefined {
  const c = pres.style.comments === false ? undefined : pres.comments[id];
  return c === undefined ? undefined : resolveRefs(c, (ref) => namer.name(ref));
}

export function lambdaText(code: Code, namer: Namer, params: Id[], body: R): R {
  return { text: `(${params.map((p) => namer.name(p)).join(", ")}) => ${body.text}`, prec: 0 };
}

// A step done for what it does, not its value: a let whose name nothing
// reads (print this, then that). The views show it as a step, unnamed.
export const unread = (code: Code, binder: Id, body: Id) => !subtree(code, body).some((x) => (code.nodes[x] as { target?: Id }).target === binder);

// A literal as the text prints it: a Text quoted, a Float64 saying it,
// as float64(0.5), so it reads back as one (L299d: a number alone is the
// number written), the rest as written. "type.number" is types.ts NUMBER.
// A plain number keeps the digits it was written with where a Float64
// doesn't hold them (L299f, L299g).
// I1121: a number with a unit says it, 3 m, as the blocks do (the Steps
// and Nested views wrote 3 m + 1 m as 3 + 1).
export const litText = (n: { value: unknown; of?: string; unit?: Unit; digits?: string }): string =>
  typeof n.value === "string" ? JSON.stringify(n.value) : n.unit && Object.keys(n.unit).length ? `${n.digits ?? String(n.value)} ${formatUnit(n.unit)}` : n.of === "type.number" && typeof n.value === "number" ? `as float64(${String(n.value)})` : n.digits ?? String(n.value);
