// The palette (split out of main.ts, E228l): what fits a hole, found a
// frame after the hole is drawn, its rows labelled and ordered, a search
// by name, symbol, other names and comments, and what's typed read as a
// value once typing pauses. What it reads of the editor comes through
// `PaletteHost`.
import { isCall, ownerOfTypeParts, ownNodes, portsOf, subtree, type Code, type Id, type NodeOf } from "../ters/src/model.ts";
import type { Names } from "../ters/src/presentation.ts";
import { CELL, showIn, type Type } from "../ters/src/lang/types.ts";
import { isOperation } from "../ters/src/lang/records.ts";
import { BOOL } from "../ters/src/lang/std.ts";
import { LIBRARY } from "../ters/src/lang/library.ts";
import * as T from "./typed.ts";
import { fromCallers, type Passed } from "./passDown.ts";
import { h, head as sectionHead } from "./dom.ts";
import type { Doc, UI } from "./main.ts";

// With what its type variables stand for: add is (a, a) -> a where a is a
// number type, not any a.
export const typeName = (info: T.Info, t: Type, names: Names) => showIn(t, names, info.subst);

export interface PaletteHost {
  doc(): Doc;
  ui: UI;
  // Do an edit that was checked (main.ts applyT).
  applyT(e: T.LooseEdit): boolean;
  // A caller's variable passed down to the hole, as one edit (passDown.ts).
  passDown(hole: Id, p: Passed): boolean;
  // Whether that edit would be taken, without making it.
  passes(hole: Id, p: Passed): boolean;
  // The cursor in the Fill box, where the next hole is selected.
  toFill(): boolean;
  render(): void;
  // The definitions whose type is held while they have a hole (E179).
  held(): Record<Id, unknown>;
  heldReason(reason: string): string;
  loosenButton(dname: string): HTMLElement;
  makeNamed(info: T.Info, name: string): HTMLElement;
  implementButton(info: T.Info, iface: Id, type: Type, label: string): HTMLElement;
  ownDefs(): Id[];
  shownNames(): Names;
  words(type: Id): { effect: boolean; case: string; cases: string; field: string; fields: string };
}

export function palette(host: PaletteHost) {
  const { doc, ui, applyT, passDown, passes, toFill, render, held, heldReason, loosenButton, makeNamed, implementButton, ownDefs, shownNames, words } = host;
  const BASE = LIBRARY.code;
  const node = (id: Id) => doc().code.nodes[id];

  // A row's type is shown for the 40 rows drawn, of a thousand and more
  // that fit (I167: typing every one was 0.14 s of a new definition's
  // first frame), so it is worked out when it is first read.
  function lazily(name: string, type: () => string, group: string): [string, string, string] {
    const l: [string, string, string] = [name, "", group];
    let t: string | undefined;
    Object.defineProperty(l, 1, { get: () => (t ??= type()), set: (v: string) => { t = v; }, enumerable: true, configurable: true });
    return l;
  }
  // The row named anew, its name and type still worked out when first
  // read (unsearched, only the 40 drawn are).
  function renamed(l: [string, string, string], name: () => string): [string, string, string] {
    const m: [string, string, string] = ["", "", l[2]];
    let n: string | undefined;
    Object.defineProperty(m, 0, { get: () => (n ??= name()), set: (v: string) => { n = v; }, enumerable: true, configurable: true });
    Object.defineProperty(m, 1, Object.getOwnPropertyDescriptor(l, 1)!);
    return m;
  }
  function fillLabel(f: T.Filling, info: T.Info, names: Names): [string, string, string] {
    const nm = (id: Id) => names[id] ?? id;
    switch (f.kind) {
      // Its type's variables are the palette's search's (T.fillingSubst).
      case "ref": return lazily(nm(f.target), () => showIn(f.type, names, T.fillingSubst(info, f)), node(f.target)?.kind === "binder" ? "in scope" : node(f.target)?.kind === "variant" ? "constructors" : T.fillingSubst(info, f).resolve(f.type).t === "fn" ? "functions, not called" : "definitions");
      case "call": {
        // An input nothing has typed yet, offered called with 1, 2 or 3
        // inputs: say so, or the rows read as three library functions
        // (I235: celsius(□), celsius(□, □), celsius(□, □, □)).
        const open = node(f.target)?.kind === "binder" && T.fillingSubst(info, f).resolve(info.typeOf.get(f.target) ?? f.type).t === "var";
        const label = `${nm(f.target)}(${Array.from({ length: f.arity }, () => "□").join(", ")})`;
        if (open) return [label, `${nm(f.target)} called with ${f.arity === 1 ? "one input" : `${f.arity} inputs`}: nothing says yet what ${nm(f.target)} is, and this makes it a function`, "calls"];
        return lazily(label, () => showIn(f.type, names, T.fillingSubst(info, f)), "calls");
      }
      case "lit": return [f.of === "number" ? "a number" : f.of === "int" ? "an integer" : "a text", f.of === "number" ? "Float64" : f.of === "int" ? "Int" : "Text", "literals"];
      case "lambda": return [`(${Array.from({ length: f.arity }, () => "□").join(", ")}) => □`, "a function you write here", "new function"];
      case "use": {
        const ps = portsOf(doc().code.nodes, f.target)!;
        return [`${ps.results.map(nm).join(", ")} = ${nm(f.target)}(${ps.inputs.map(() => "□").join(", ")})`, `its results, named, in what you write next`, "results"];
      }
      // A record with one field new (E214): machine with pc changed.
      case "set": return [`${nm(f.on)} with ${nm(f.field)} changed`, `set((…) ↦ ….${nm(f.field)}, ${nm(f.on)}, □): the same ${nm(f.type)}, only its ${nm(f.field)} new`, "one field changed"];
      // A match on values (E225): match op · by value.
      case "values": return [`match ${nm(f.on)} · by value`, `a case per ${f.type === "type.string" ? "Text" : nm(f.type)} value you write, then otherwise`, "case analysis"];
      // A match on a Bool is written, and so looked for, as an if (I4043).
      case "match": if (f.type === BOOL) return [`if ${f.on ? nm(f.on) : "□"} then □ else □`, f.on ? "a choice of two" : "a choice of two, on a Bool you give next", "case analysis"];
      // falls through
      default: return words(f.type).effect
        ? [`handle ${nm(f.type)} in □`, `one case per operation of ${nm(f.type)}, on the computation you give next`, "case analysis"]
        : [`${f.kind} ${f.on ? nm(f.on) : "□"} · ${nm(f.type)}`, `one case per ${nm(f.type)}${f.kind === "fold" ? ", with each part already folded" : ""}${f.on ? "" : ", on a value you give next"}`, "case analysis"];
    }
  }

  // The symbols people type for the builtins with word names.
  const SYMBOLS: Record<string, string[]> = {
    add: ["+"], subtract: ["-", "−"], negate: ["-", "−"], multiply: ["*", "·", "×"], divide: ["/", "÷"], power: ["^", "**"],
    "square root": ["√"], sqrt: ["√"], "less than": ["<"], "more than": [">"], "at least": ["≥", ">="], "at most": ["≤", "<="], equal: ["=", "=="], and: ["&&"], or: ["||"], not: ["!"], mod: ["%"], "join text": ["++"],
  };

  // Names other languages use, so a search by what something does finds it:
  // insert is put, lookup is value at (BACKLOG E136).
  const ALSO: Record<string, string[]> = {
    put: ["insert", "set", "update", "store"], "value at": ["lookup", "get", "find", "fetch"], "has key": ["contains", "member", "includes"],
    "remove key": ["delete", "erase"], "keys of": ["keys"], "values of": ["values"], "map size": ["size", "count", "len"], "set size": ["size", "count", "len"],
    length: ["size", "count", "len"], keep: ["filter", "where", "select"], map: ["transform", "convert each"], "for each": ["loop", "iterate", "foreach"],
    append: ["concat", "concatenate"], "join text": ["concat", "concatenate"], "add item": ["insert", "push"], "has item": ["contains", "member", "includes"],
    "remove item": ["delete", "erase"], "items of": ["elements", "to list"], smaller: ["min", "minimum"], larger: ["max", "maximum"],
    show: ["to string", "tostring", "format", "string of"], print: ["log", "output", "write", "echo", "console"], attempt: ["try", "catch"],
    sort: ["order"], sum: ["total", "add up"], "empty map": ["new map", "dictionary", "dict", "hash"], "empty set": ["new set"],
    sqrt: ["square root", "root"], "square root": ["sqrt", "root"], abs: ["absolute value", "magnitude", "modulus"], floor: ["round down"],
    log: ["ln", "natural log", "logarithm"], exp: ["exponential", "e to the"], sin: ["sine"], cos: ["cosine"], tan: ["tangent"],
    if: ["condition", "conditional", "ternary", "choose", "when"], match: ["case", "switch", "when", "pattern"],
    "more than": ["greater than", "larger than", "above"], "at least": ["greater or equal", "not less"], "at most": ["less or equal", "not more"],
    power: ["pow", "exponent", "raise to"], mod: ["remainder", "modulo"], negate: ["minus", "opposite"],
  };

  // What is written with signs has no name to search: a list (I4052), and ≠
  // (I4053). Found by what it is called, it is read as if typed.
  const SPELLED: Record<string, string[]> = {
    "[□]": ["[", "list", "array", "new list"],
    "[]": ["empty", "empty list"],
    "□ ≠ □": ["≠", "!=", "not equal", "different"],
  };
  const SPELLED_AS: Record<string, string> = { "[□]": "a list, its items between the brackets", "[]": "a list of nothing", "□ ≠ □": "not equal" };
  const spelled = (q: string) => Object.keys(SPELLED).find((t) => SPELLED[t].some((w) => w === q || (q.length > 3 && w.startsWith(q))));

  // What fits a hole, once per check of the code: the right-click menu and
  // the side panel show the same palette, and typing in either redraws both.
  const fitting = new WeakMap<T.Info, Map<Id, T.Filling[]>>();
  // A loose part is no definition to call: it is wired in where it lies. It
  // was offered by its number, `_1` (I4040).
  const placed = (fs: T.Filling[]) => fs.filter((f) => !((f.kind === "call" || f.kind === "ref") && doc().loose?.[f.target]));
  function fillingsAt(info: T.Info, hole: Id): T.Filling[] {
    let m = fitting.get(info);
    if (!m) fitting.set(info, (m = new Map()));
    if (!m.has(hole)) m.set(hole, placed(T.fillings(doc().code, info, hole)));
    return m.get(hole)!;
  }

  // The callers' variables that fit, found once what fits here is listed.
  const callers = new WeakMap<T.Info, Map<Id, Passed[]>>();
  const tried = new WeakMap<Passed, boolean>();
  function callersAt(info: T.Info, hole: Id): Passed[] {
    let m = callers.get(info);
    if (!m) callers.set(info, (m = new Map()));
    if (!m.has(hole)) m.set(hole, fromCallers(doc().code, shownNames(), info, ownDefs(), ui.def, hole));
    return m.get(hole)!;
  }

  // Why nothing with effects goes in a hole that allows none, so a search
  // for print there says so instead of finding nothing (BACKLOG E123).
  function pureHole(info: T.Info, hole: Id): string {
    const hi = info.holes.get(hole), row = hi && info.subst.resolveRow(hi.row);
    if (!row || row.effs.length || row.tail !== null) return "";
    return hi.group.some((d) => doc().loose?.[d])
      ? "A loose part is a value of its own, and a value can't have effects, so print, die() and the like aren't offered. Fill the hole where the part will be used, or wire it in first."
      : "This hole can't have effects (its definition is a value, or its type says none), so print, die() and the like aren't offered.";
  }

  // How often each thing is referred to in the program, once per version.
  const uses = new WeakMap<Code, Map<Id, number>>();
  function usesIn(code: Code): Map<Id, number> {
    let m = uses.get(code);
    if (!m) {
      m = new Map();
      // The program's own uses: the library's (std's representations call
      // extended less, add, … hundreds of times) put those first in a new
      // program's palette (I141).
      for (const d of ownDefs()) for (const x of subtree(code, d)) { const n = code.nodes[x]; if (n?.kind === "ref") m.set(n.target, (m.get(n.target) ?? 0) + 1); }
      uses.set(code, m);
    }
    return m;
  }

  const STARTERS = ["print", "show", "map", "keep", "fold", "for each", "length", "range", "join", "sum", "read file", "write file", "read line", "first", "item at", "sort", "count"];
  const starter = (name: string) => { const i = STARTERS.indexOf(name); return i < 0 ? STARTERS.length : i; };
  const labels = new WeakMap<T.Filling, { key: Names; l: [string, string, string] }>();
  let queryFor: Id | null = null;
  let finding: { info: T.Info; hole: Id } | null = null;
  function fillPalette(hole: Id, info: T.Info, names: Names, field = "f-query"): HTMLElement {
    // What was typed for one hole isn't the next one's: + New program kept it,
    // and what was typed there went in front of it (I4048).
    if (queryFor !== hole && (field !== "f-query" || !ui.menu)) { if (queryFor) ui.query = ""; queryFor = hole; }
    let q = ui.query.trim().toLowerCase();
    // Most often wanted first; a function passed along uncalled last, since
    // at a hole of any type it would otherwise come before calling it.
    // Where a call's function goes (Change the function…), functions are
    // what's wanted, and they will be called.
    // A hole is the program's own, never the library's (I167k).
    const head = ownNodes(doc().code).some((n) => isCall(n) && n.fn === hole);
    // Where a function goes, writing one here is often what's meant.
    // What a representation is written with (match by, match as written)
    // comes last: it's for writing one, not for a program's values (I141).
    const order = [...(head ? ["functions"] : []), "in scope", "one field changed", "new function", "calls", "constructors", "definitions", "literals", "case analysis", "functions, not called", "for representations"];
    // A row's label, once per filling while the names stay (I135: every key
    // labelled every filling again, a type shown for each).
    const label = (f: T.Filling): [string, string, string] => {
      const was = labels.get(f), key = shownNames();
      const l = was?.key === key ? was.l : fillLabel(f, info, names);
      if ((f.kind === "call" || f.kind === "ref") && f.target.startsWith("builtin.representation.")) l[2] = "for representations";
      if (was?.key !== key) labels.set(f, { key, l });
      return head && l[2] === "functions, not called" ? lazily(l[0], () => l[1], "functions") : l;
    };
    // Within a group, what the program calls most comes first: print in a
    // new main, not for each because it's alphabetically early.
    const used = usesIn(doc().code);
    const often = (f: T.Filling) => (f.kind === "call" || f.kind === "ref" ? used.get(f.target) ?? 0 : 0);
    // Then, as in a new program where nothing is called yet, the program's
    // own definitions, then what a program first reaches for, then the rest
    // (E224: a new main listed extended less, extended add and extended
    // negate first of 935 calls).
    // Reading a field of a library type is wanted where a value of that type
    // is in scope, and comes last elsewhere: seven rows of a tuple's first
    // (□: (a, b), □: (a, b, c)…) stood among the starters, for first's name
    // (I4051).
    const near = new Set(T.scopeAt(doc().code, ui.def, hole).flatMap((b) => { const t = info.typeOf.get(b), r = t && info.subst.resolve(t); return r?.t === "con" ? [r.id] : []; }));
    const ownerOf = (id: Id) => ownerOfTypeParts(doc().code).get(id) ?? "";
    const reads = (id: Id) => LIBRARY.code.nodes[id]?.kind === "field" && !isOperation(doc().code, id) && !words(ownerOf(id)).effect;
    const reach = (f: T.Filling) => (f.kind !== "call" && f.kind !== "ref" ? STARTERS.length
      : !LIBRARY.code.nodes[f.target] && !f.target.startsWith("builtin.") ? -1
      : reads(f.target) ? (near.has(ownerOf(f.target)) ? -0.5 : STARTERS.length + 1)
      : starter(names[f.target] ?? LIBRARY.names[f.target] ?? ""));
    // A hole draws first and lists what fits a moment later, once the frame
    // that shows it is painted: finding it tries every candidate there (a
    // new definition's in physics about 0.8 s, I136; the hole a Delete
    // leaves in Bounce 0.83 s, E201), and it was in the same frame as the
    // edit. Known already (the same version of the code), it's listed at
    // once, and so it is in a menu opened to change something, which is
    // there to show the list.
    const later = field === "f-query" && !fitting.get(info)?.has(hole);
    if (later && (finding?.info !== info || finding.hole !== hole)) {
      const at = (finding = { info, hole }), was = doc();
      // A piece of the candidates per task, the page given back between
      // them (I167j: finding them was one task of 0.3 to 0.45 s).
      let next: (() => T.Filling[] | null) | null = null;
      const go = () => {
        if (finding !== at) return;
        if (doc() !== was || (ui.selected !== hole && !document.getElementById(field))) { finding = null; return; }
        next ??= T.fillingsInPieces(doc().code, info, hole);
        // Several pieces a task, for 12 ms: a page waits 4 ms or more between
        // timers set one from the other, and with some 75 pieces that was a
        // sixth of the wait for the list (I4057).
        const from = performance.now();
        let done = next();
        while (!done && performance.now() - from < 12) done = next();
        if (!done) { setTimeout(go, 0); return; }
        finding = null;
        let m = fitting.get(info);
        if (!m) fitting.set(info, (m = new Map()));
        m.set(hole, placed(done));
        render();
      };
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => setTimeout(go, 0)); else setTimeout(go, 0);
    }
    const all = (later ? [] : fillingsAt(info, hole)).map((f) => ({ f, l: label(f) })).sort((a, b) => order.indexOf(a.l[2]) - order.indexOf(b.l[2]) || often(b.f) - often(a.f) || reach(a.f) - reach(b.f));
    // A name the editor made with a prime, a fold's tail′ (toplevel.ts),
    // found by the ' a keyboard has (I9024).
    if (q.includes("'") && !all.some((x) => x.l.some((s) => s.toLowerCase().includes(q)))) q = q.replace(/'/g, "′");
    // Of two meanings of one name in a group, the Int one first: positions
    // and counts are Ints, so `range` for a list's indices is range at Int.
    const base = (x: (typeof all)[number]) => (x.f.kind === "call" || x.f.kind === "ref" ? `${x.l[2]}\n${x.l[0].split("(")[0]}` : null);
    const isInt = (x: (typeof all)[number]) => (x.f.kind === "call" || x.f.kind === "ref") && x.f.target.startsWith("builtin.int.");
    const ints = new Set(all.filter(isInt).map(base));
    for (let i = 0; i < all.length; i++) {
      const k = base(all[i]);
      if (!k || !ints.has(k) || isInt(all[i])) continue;
      const j = all.findIndex((y, n) => n > i && isInt(y) && base(y) === k);
      if (j > i) all.splice(i, 0, ...all.splice(j, 1));
    }
    // Console's print performed by name reads, and does, what builtin print
    // does (L145): one row for both (E184).
    // (Types compared only where the names are alike.)
    const performed = (x: (typeof all)[number]) => (x.f.kind === "call" || x.f.kind === "ref") && x.f.target.startsWith("effect.");
    const byName = new Set(all.filter(performed).map((x) => x.l[0]));
    const plain = new Set(all.filter((x) => !performed(x) && byName.has(x.l[0])).map((x) => `${x.l[0]}\n${x.l[1]}`));
    for (let i = all.length - 1; i >= 0; i--) { const x = all[i]; if (performed(x) && plain.has(`${x.l[0]}\n${x.l[1]}`)) all.splice(i, 1); }
    // Rows that would read the same (show(□) for a Float64, an Int, anything)
    // say what each of their holes takes: show(□: Int).
    const seen = new Map<string, number>();
    for (const { l } of all) seen.set(l[0], (seen.get(l[0]) ?? 0) + 1);
    for (const x of all) {
      const t = x.f.kind === "call" ? T.fillingSubst(info, x.f).resolve(x.f.type) : null;
      if (seen.get(x.l[0])! > 1 && x.f.kind === "call" && t?.t === "fn" && t.params.length) {
        const target = x.f.target, sub = T.fillingSubst(info, x.f);
        x.l = renamed(x.l, () => `${names[target] ?? target}(${t.params.map((p) => `□: ${showIn(p, names, sub)}`).join(", ")})`);
      }
    }
    // A definition of the program's own named like the library's (values
    // of) says it's its own, beside the library's (E182).
    const alike = new Map<string, Set<Id>>();
    const called = (x: (typeof all)[number]) => (x.f.kind === "call" || x.f.kind === "ref" ? names[x.f.target] : undefined);
    for (const x of all) { const n = called(x); if (n && (x.f.kind === "call" || x.f.kind === "ref")) alike.set(n, (alike.get(n) ?? new Set()).add(x.f.target)); }
    for (const x of all) { const n = called(x); if (n && (x.f.kind === "call" || x.f.kind === "ref") && alike.get(n)!.size > 1 && doc().code.defs.includes(x.f.target) && !BASE.nodes[x.f.target]) x.l = [x.l[0], `this program's own · ${x.l[1]}`, x.l[2]]; }
    // Searching: names that are the text, then start with it, then have a
    // word starting with it, then contain it, and only then entries whose
    // type or description mentions it. Within each, the usual order.
    // An operator's symbol finds it too: + is add.
    // Then what it is called elsewhere (insert finds put), and last a word
    // of its comment (key finds value at: "What key holds").
    const symbol = (l: [string, string, string]) => SYMBOLS[l[0].replace(/\(.*$/, "")]?.includes(q) ?? false;
    const also = (l: [string, string, string]) => (q.length > 1 ? ALSO[/^(?:if|match)(?= )/.exec(l[0])?.[0] ?? l[0].replace(/\(.*$/, "")]?.find((w) => w.startsWith(q)) : undefined);
    const note = (f: T.Filling) => (q.length > 2 && (f.kind === "call" || f.kind === "ref") ? doc().comments[f.target] ?? LIBRARY.comments[f.target] ?? "" : "");
    const inNote = (f: T.Filling) => { const n = note(f).toLowerCase(); return q.includes(" ") ? n.includes(q) : n.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q)); };
    // if then finds if □ then □ else □.
    const plainly = (l: [string, string, string]) => l[0].toLowerCase().replace(/ □(?= )/g, "");
    // if n then … of an n nothing has typed yet makes n a Bool, which it
    // rarely is: after if □ then … (I4049, fact(n): if, Enter, n = 0).
    const untyped = (f: T.Filling) => f.kind === "match" && f.type === BOOL && !!f.on && info.subst.resolve(info.typeOf.get(f.on) ?? { t: "var", v: -1 }).t === "var";
    const rank = (x: (typeof all)[number]): number => {
      if (untyped(x.f)) return 2.5;
      const name = x.f.kind === "match" ? plainly(x.l) : x.l[0].toLowerCase();
      // A value of the name before a call of it: unit, the case, before
      // unit(□), a function of the same name (E188). A function itself still
      // comes after its call: random() before random.
      return name === q && !/->/.test(x.l[1]) ? -1 : name.startsWith(`${q}(`) || symbol(x.l) ? 0 : name.startsWith(q) ? 1 : name.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q)) || also(x.l) ? 2 : name.includes(q) ? 3 : x.l.some((s) => s.toLowerCase().includes(q)) ? 4 : 5;
    };
    // Found by another name or by its comment, the row says which.
    const found = (x: (typeof all)[number], r: number): [string, string, string] => {
      const w = r === 2 && !x.l[0].toLowerCase().split(/[^\p{L}\p{N}]+/u).some((v) => v.startsWith(q)) ? also(x.l) : undefined;
      return w ? [x.l[0], `elsewhere called ${w} · ${x.l[1]}`, x.l[2]] : r === 5 ? [x.l[0], note(x.f).split(/(?<=\.)\s/)[0], x.l[2]] : x.l;
    };
    const half = T.unfinished(q);
    // A sign is looked for among the names and their signs, not in the types:
    // > is in every -> (I4045).
    const sign = /^[^\p{L}\p{N}_\s]$/u.test(q);
    const shown = !q ? all : sign ? all.filter((x) => symbol(x.l) || x.l[0].includes(q)).map((x) => ({ ...x, r: rank(x) })).sort((a, b) => a.r - b.r) : all.filter((x) => symbol(x.l) || also(x.l) || x.l.some((s) => s.toLowerCase().includes(q)) || (x.f.kind === "match" && plainly(x.l).includes(q)) || inNote(x.f)).map((x) => { const r = rank(x); return { ...x, l: found(x, r), r }; }).filter((x) => x.r < 3 || !half).sort((a, b) => a.r - b.r);
    // Unsearched, the first 40 (the rest are a search away); searched, all.
    const cap = q ? shown.length : 40;
    const input = h("input", { id: field, type: "search", value: ui.query, autocomplete: "off", spellcheck: "false", "aria-label": "Search what fits this hole", "aria-controls": `${field}-list`, placeholder: later ? "Working out what fits here…" : `${all.length} things fit here. Search…` }) as HTMLInputElement;
    // Typing redraws the list on every key, but what's typed is read (a
    // whole check per reading) only once typing pauses (E173: 81 keys took
    // 114 s). Enter reads it at once.
    const again = (read: boolean) => {
      readingPaused = !read;
      const cur = (document.getElementById(field) as HTMLInputElement | null) ?? input;
      const at = cur.selectionStart, had = document.activeElement === cur;
      render();
      const next = document.getElementById(field) as HTMLInputElement | null;
      if (had) next?.focus();
      if (next && at !== null) next.setSelectionRange(at, at);
    };
    input.addEventListener("input", () => {
      ui.query = input.value;
      clearTimeout(typingTimer);
      again(false);
      // The field is drawn again on each key: the one on the page now.
      typingTimer = setTimeout(() => { const cur = document.getElementById(field) as HTMLInputElement | null; if (cur && cur.value === ui.query) again(true); else readingPaused = false; }, TYPING_PAUSE);
    });
    // What's typed may itself be a value: 3, "hi", [3, 1, 2], circle(2).
    // Offered first, and only if it fits. A bare case name is already listed.
    // Read once per program, hole and text: a redraw reads it from the cache.
    const pending = readingPaused;
    const typed = q && !all.some(({ l }) => l[0].toLowerCase() === q) ? (pending ? peekTyped(info, hole, ui.query) : readTyped(info, hole, ui.query)) ?? null : null;
    // A cell in scope, named where what it holds goes: reading it is what
    // fits (I4047: count, a Cell, and Enter took the library's count(□)).
    const cell = typed && !typed.ok && !pending ? T.scopeAt(doc().code, ui.def, hole).find((b) => { const t = info.typeOf.get(b), r = t && info.subst.resolve(t); return names[b]?.toLowerCase() === q && r?.t === "con" && r.id === CELL; }) : undefined;
    const reading = cell ? readTyped(info, hole, `read(${names[cell]})`) : null;
    // A list, found by its name or its [ (I4052), or a ≠, unless the program has
    // something of that very name.
    const bySign = !q || typed?.ok || cell || pending || later || !spelled(q) || all.some(({ l }) => l[0].toLowerCase().replace(/\(.*$/, "") === q) ? undefined : spelled(q);
    const signed = bySign ? readTyped(info, hole, bySign) : null;
    const value = typed?.ok ? typed : reading?.ok ? reading : signed?.ok ? signed : null;
    const written = typed?.ok ? ui.query.trim() : reading?.ok ? `read(${names[cell!]})` : bySign;
    // Enter takes the first row, where a word of its name starts with what
    // was typed. Found only inside a word, or by its type or comment, it is
    // gone to, and a second Enter takes it: show and Enter filled while
    // waiting(□, □) (I4045), 6 filled as word16 (I4050).
    const enter = (b: HTMLButtonElement | null | undefined) => (b?.dataset.by ? b.focus() : b?.click());
    const take = (e: T.LooseEdit) => { ui.query = ""; if (applyT(e)) toFill(); };
    const run = (x: (typeof all)[number]) => { take(T.fill(doc().code, doc().names.short, info, hole, x.f, x.l[0], ui.def)); };
    const runValue = () => take(value!);
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      // Else the key presses the row the cursor is moved to as well.
      e.preventDefault();
      if (pending || readingPaused || later) {
        // Not read yet, or what fits not listed yet: now, then take the first
        // row, as Enter does. Pressed while it said Checking…, Enter did
        // nothing (I4048); the keys after it wait for the next hole's box.
        if (later) fillingsAt(info, hole);
        clearTimeout(typingTimer);
        ui.query = input.value;
        again(true);
        enter(document.getElementById(field)?.closest(".picker")?.querySelector<HTMLButtonElement>(".palette .opt"));
        return;
      }
      if (value) runValue(); else enter(list.querySelector<HTMLButtonElement>(".opt"));
    });
    const list = h("div", { class: "opts palette", id: `${field}-list`, role: "group", "aria-label": "What fits here" });
    if (later) list.append(h("p", { class: "hint", role: "status" }, "Checking…"));
    if (value?.choices) {
      // A field several types have, on a value nothing has settled: which
      // type's is meant is asked, not picked (E186).
      list.append(h("div", { class: "pal-g" }, "the value typed, read as"), h("p", { class: "hint", title: "More than one type has these fields, and nothing here says which" }, "Which type?"));
      for (const c of value.choices) {
        const b = h("button", { class: "opt", type: "button" }, h("span", { class: "opt-l" }, ui.query.trim()), h("span", { class: "opt-d" }, c.label));
        b.addEventListener("click", () => take(c.edit));
        list.append(b);
      }
    } else if (value) {
      const b = h("button", { class: "opt", type: "button" }, h("span", { class: "opt-l" }, written!), h("span", { class: "opt-d" }, typed?.ok ? "this, written out" : reading?.ok ? `what ${names[cell!]} holds` : SPELLED_AS[bySign!]));
      b.addEventListener("click", runValue);
      list.append(h("div", { class: "pal-g" }, typed?.ok ? "the value typed" : reading?.ok ? "in scope" : bySign!.startsWith("[") ? "literals" : "calls"), b);
    }
    let group = "";
    for (const x of shown.slice(0, cap)) {
      const r = (x as { r?: number }).r ?? 0;
      if (x.l[2] !== group) { group = x.l[2]; list.append(h("div", { class: "pal-g" }, group)); }
      const b = h("button", { class: "opt", type: "button", "data-by": r >= 3 ? "words" : undefined }, h("span", { class: "opt-l" }, x.l[0]), h("span", { class: "opt-d" }, x.l[1]));
      b.addEventListener("click", () => run(x));
      list.append(b);
    }
    if (shown.length > cap) list.append(h("p", { class: "hint", title: "Type to search them" }, `${shown.length - cap} more`));
    // Last, a caller's variable, passed down to here (I4071): listed a moment
    // after the rest, so the list waits for nothing. Enter goes to one found
    // by its name, and a second Enter takes it, as it changes the callers.
    const starts = (p: Passed) => { const n = names[p.variables[0]].toLowerCase(); return n.startsWith(q) || n.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q)); };
    const nm = (d: Id) => names[d] ?? "it";
    const down = (ps: Passed[]) => (!ps.length ? [] : [h("div", { class: "pal-g" }, "from callers"), ...ps.map((p) => {
      const b = h("button", { class: "opt", type: "button", "data-by": "words", title: `Adds it as an input of ${p.path.map(nm).join(", ")}, and passes it at each call${p.holes ? `. Calls that don't have it get a hole` : ""}` },
        h("span", { class: "opt-l" }, nm(p.variables[0])), h("span", { class: "opt-d" }, `${nm(p.from)}${p.holes ? ` · leaves ${p.holes} hole${p.holes === 1 ? "" : "s"}` : ""} · ${T.typeOf(info, p.variables[0], names) ?? ""}`));
      b.addEventListener("click", () => { ui.query = ""; if (passDown(hole, p)) toFill(); });
      return b;
    })]);
    // Of the very type needed, all are taken once the first is: a place may
    // take no variable at all (inside a path of fields).
    const trusted = (all: Passed[]) => { const first = all.find((p) => p.sure); return first && tried.get(first); };
    // Those to show, as far as is known: null while one is still to be tried.
    const settled = (): Passed[] | null => {
      const all = callers.get(info)?.get(hole), out: Passed[] = [];
      if (!all) return null;
      const trust = trusted(all);
      for (const p of all) {
        if (q && !starts(p)) continue;
        const ok = tried.get(p) ?? (p.sure && trust ? true : undefined);
        if (ok === undefined) return null;
        if (ok && out.push(p) === (q ? 40 : 12)) break;
      }
      return out;
    };
    const at_ = doc().code, known = later ? [] : settled();
    const passed = known ? down(known) : [];
    const trying = !known;
    list.append(...passed);
    // One try a task, the page given back between them.
    const go = () => {
      if (!list.isConnected || doc().code !== at_) return;
      const all = callersAt(info, hole), trust = trusted(all);
      const first = trust === undefined ? all.find((x) => x.sure) : undefined;
      const p = first ?? all.find((p) => !tried.has(p) && !(p.sure && trust) && (!q || starts(p)));
      if (p && !settled()) { tried.set(p, passes(hole, p)); setTimeout(go, 0); return; }
      if (none) render(); else list.append(...down(settled() ?? []));
    };
    // (Nothing while letters still come: the pause after them draws it again.)
    if (trying && !pending) setTimeout(go, 0);
    const whyKey = `why ${hole} ${ui.query}`, whyRead = () => T.whyNotHere(doc().code, doc().names.short, info, hole, ui.query);
    const none = !shown.length && !passed.length;
    const why = !later && !trying && none && !value && q ? (pending ? peekCached<string | null>(info, whyKey) : cachedTyped(info, whyKey, whyRead)) ?? pureHole(info, hole) : "";
    // What's typed is refused because its type has no implementation of an
    // interface it needs: say so, and offer to write one (BACKLOG E140).
    const lacks = typed && !typed.ok ? typed.missing : undefined;
    if (lacks) list.append(h("p", { class: "hint" }, `${ui.query.trim()} doesn't fit here: ${T.sentence(typed!.ok ? "" : typed!.reason)}`), h("div", { class: "acts" }, implementButton(info, lacks.iface, lacks.type, `Implement ${names[lacks.iface] ?? "it"} for ${showIn(lacks.type, names, info.subst)}`)));
    // Refused, it says why (E174): the reading's own reason, when the text
    // is an expression or nothing listed matches it.
    else if (typed && !typed.ok && !value && !why && ((none && !trying) || /[^\p{L}\p{N}_' ]/u.test(q))) {
      // Refused because the definition's type is held while it has a hole:
      // the way out is offered right there (E179).
      const reason = heldReason(typed.reason.replace(/\.$/, ""));
      const loosen = held()[ui.def] && reason !== typed.reason.replace(/\.$/, "") ? h("div", { class: "acts" }, loosenButton(names[ui.def] ?? "It")) : null;
      const missing = T.missingName(typed.reason);
      list.prepend(h("p", { class: "hint refused" }, `${ui.query.trim()} doesn't fit here: ${T.sentence(reason)}`), ...(loosen ? [loosen] : []), ...(missing ? [h("div", { class: "acts" }, makeNamed(info, missing))] : []));
    }
    else if (none && !value && (later || trying)) list.append(h("p", { class: "hint", role: "status" }, "Checking…"));
    else if (none && !value && pending && q) list.append(h("p", { class: "hint", role: "status" }, "Reading…"));
    else if (none && !value) list.append(h("p", { class: "hint", title: "Values and arithmetic can be typed too: 3, \"text\", [1, 2], x * 2, (x) => x + 1" }, why ? `No match · ${why}` : "No match"));
    // By keyboard (E231d): Down from the search goes into the list, Up and
    // Down move through it, Home and End to its ends, and Up from its first
    // row back to the search.
    const picker = h("div", { class: "picker" }, input, list);
    picker.addEventListener("keydown", (e) => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      const opts = [...picker.querySelectorAll<HTMLButtonElement>(".palette .opt")];
      const at = opts.indexOf(document.activeElement as HTMLButtonElement);
      if (e.target === input ? e.key !== "ArrowDown" || !opts.length : at < 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.target === input) return opts[0].focus();
      if (e.key === "ArrowUp" && at === 0) return input.focus();
      opts[e.key === "Home" ? 0 : e.key === "End" ? opts.length - 1 : Math.min(opts.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)))].focus();
    });
    return h("div", {}, sectionHead("Fill", { tip: "Only what type-checks here. Values and arithmetic can be typed too: 3, \"text\", [1, 2], x * 2, (x) => x + 1." }), picker);
  }

  // Typed text in the palette, read once (E173): per program, hole, text
  // and definition, so a redraw, a blur or a click elsewhere doesn't read it
  // again. Its checked program (any edit, a type held or let go) or its
  // names changing start a new cache.
  const TYPING_PAUSE = 250;
  let typingTimer: ReturnType<typeof setTimeout> | undefined;
  const typedReads = new WeakMap<object, { names: Names; m: Map<string, unknown> }>();
  function cachedTyped<R>(info: T.Info, key: string, read: () => R): R {
    let c = typedReads.get(info);
    if (!c || c.names !== doc().names.short) typedReads.set(info, (c = { names: doc().names.short, m: new Map() }));
    if (!c.m.has(key)) c.m.set(key, read());
    return c.m.get(key) as R;
  }
  let readingPaused = false;
  function peekCached<R>(info: T.Info, key: string): R | undefined {
    const c = typedReads.get(info);
    return c && c.names === doc().names.short ? (c.m.get(key) as R | undefined) : undefined;
  }
  const peekTyped = (info: T.Info, hole: Id, text: string) => peekCached<T.TEdit>(info, `fill ${ui.def} ${hole} ${text}`);
  const readTyped = (info: T.Info, hole: Id, text: string) => cachedTyped(info, `fill ${ui.def} ${hole} ${text}`, () => T.fillValue(doc().code, doc().names.short, info, hole, text, ui.def));

  return { fillPalette, fillingsAt };
}
