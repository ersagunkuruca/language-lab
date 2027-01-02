// Where a compiled program makes cells and copies arrays, how often, and
// why (`ters allocations`). The C target writes the program with counters
// in it (c.ts, `counted`): each expression of the lowered IR that may make
// a cell is a place, and what the runtime makes while it runs is counted
// there, with the reason an array was copied, which only the run knows.
// Here are the counters' C, and what is said of each place: what it does,
// and, for an array copied because something else held it, who that was,
// followed back from the place through the calls that gave it the array.
//
// Prior work: reports of a program's allocations and copies by the place that
// makes them are old (Runciman and Wakeling, Heap profiling of lazy
// functional programs, JFP 1993; cost centres, Sansom and Peyton Jones,
// POPL 1995). This one was asked for after Astra's comparison of Ters with
// Blood (github.com/anomalyco/blood), whose tools count allocations and
// buffer copies, and which counted fannkuch's by hand.

import { isArray, isData, isFn, isRecord, isTable, kids, type DType, type LType, type SExpr, type SFunc } from "./scalar.ts";

export interface Notes {
  funcs: SFunc[];
  // Place n + 1's expression, and the function it is written in.
  places: { f: SFunc; e: SExpr }[];
  // The closures kept in their maker's frame (frames.ts), which make no cell.
  inFrame: ReadonlySet<SExpr>;
  // The locals read where the same local is used again after.
  again: Set<SExpr>;
  // The calls as they were written: who gives which function what.
  calls: { f: SFunc; to: number; args: SExpr[] }[];
}

// Why an array was copied (a cell for `reuse`, a new array for `empty`), as the run saw it.
export const WHYS = ["", "held", "wider", "taken", "full", "forever", "reuse", "empty"] as const;
export type Why = (typeof WHYS)[number];

// The reason, set just before a copy is made (lab__copy_a… then counts it).
export const WHY_C = {
  copied: "if (n) { lab__nt[lab__nt_at].copies++; lab__nt[lab__nt_at].items += n; lab__nt_copy = 1; } else lab__nt_why = 7;",
  held: "lab__nt_why = !a.b->rc ? 5 : a.b->rc != 1 ? 1 : 2;",
  front: "lab__nt_why = !a.b->rc ? 5 : a.s != b->lo ? 3 : a.s == 0 ? 4 : 2;",
  end: "lab__nt_why = !a.b->rc ? 5 : end != b->hi ? 3 : end == b->cap ? 4 : 2;",
};

// The counters. LAB_NT_AT says where the program is while x is worked out,
// and puts back where it was: a function x calls has places of its own.
// Written to the file TERS_NOTES names, however
// the program ends (but a crash).
export const notesC = (places: number): string => `// Counted: what is made and copied at each place (compiler/src/allocations.ts).
static struct { long long made, bytes, copies, items, copied, why[${WHYS.length}]; } lab__nt[${places + 1}];
static int lab__nt_at = 0, lab__nt_why = 0, lab__nt_copy = 0;
static void lab__nt_back(int *was) { lab__nt_at = *was; }
#define LAB_NT_AT(n, x) __extension__ ({ int lab__was = lab__nt_at; lab__nt_at = (n); __auto_type lab__x = (x); lab__nt_at = lab__was; lab__nt_why = 0; lab__x; })
static void lab__nt_new(size_t size) { lab__nt[lab__nt_at].made++; lab__nt[lab__nt_at].bytes += (long long)size; if (lab__nt_copy) lab__nt[lab__nt_at].copied += (long long)size; lab__nt_copy = 0; lab__nt[lab__nt_at].why[lab__nt_why]++; lab__nt_why = 0; }
static void lab__nt_out(void) {
  const char *to = getenv("TERS_NOTES");
  FILE *f = to ? fopen(to, "wb") : 0;
  if (!f) return;
  for (int k = 0; k <= ${places}; k++) if (lab__nt[k].made) {
    fprintf(f, "%d %lld %lld %lld %lld %lld", k, lab__nt[k].made, lab__nt[k].bytes, lab__nt[k].copies, lab__nt[k].items, lab__nt[k].copied);
    for (int w = 0; w < ${WHYS.length}; w++) fprintf(f, " %lld", lab__nt[k].why[w]);
    fputc('\\n', f);
  }
  fclose(f);
}
`;

export interface Count { place: number; made: number; bytes: number; copies: number; items: number; copied: number; why: Record<Why, number> }
export const readCounts = (text: string): Count[] => text.split("\n").filter(Boolean).map((l) => {
  const [place, made, bytes, copies, items, copied, ...why] = l.split(" ").map(Number);
  return { place, made, bytes, copies, items, copied, why: Object.fromEntries(WHYS.map((w, i) => [w, why[i]])) as Record<Why, number> };
});

// The inputs of functions that nothing reads: only handed on, to the
// function's own next turn or to another input nothing reads. A fold made a
// loop carries its starting value in one, and that keeps an array held until
// the loop ends. By function, the inputs' places.
function unread(funcs: SFunc[]): Set<number>[] {
  const out = funcs.map((f) => new Set(f.params.keys()));
  for (let more = true; more;) {
    more = false;
    funcs.forEach((f, me) => {
      const read = (e: SExpr): void => {
        if (e.k === "local") { if (out[me].delete(e.i)) more = true; return; }
        if (e.k === "call") e.args.forEach((x, n) => { if (x.k !== "local" || !out[e.fn]?.has(n)) read(x); });
        else kids(e).forEach(read);
      };
      read(f.body);
    });
  }
  return out;
}

// How local i is used in body once x, a reading of it, has run: each later
// reading, with what it is a part of. Null where x isn't in body.
type Use = { of: SExpr; n: number };
function usesAfter(body: SExpr, x: SExpr, i: number): Use[] | null {
  const uses: Use[] = [];
  let found = false;
  const walk = (e: SExpr, of: SExpr, n: number): void => {
    if (e === x) { found = true; return; }
    if (e.k === "local") { if (found && e.i === i) uses.push({ of, n }); return; }
    // Of branches, only one runs.
    const branches = e.k === "if" ? [e.then, e.else] : e.k === "case" ? e.arms.filter((b) => b !== null) : [];
    if (e.k === "if") walk(e.cond, e, 0);
    if (e.k === "case") walk(e.scrut, e, 0);
    if (branches.length) {
      const before = found;
      let after = before;
      for (const b of branches) { found = before; walk(b, e, 1); after ||= found; }
      found = after;
      return;
    }
    kids(e).forEach((k, m) => walk(k, e, m));
  };
  walk(body, body, 0);
  return found ? uses : null;
}

// Who else held the array at a place that copied it, in words: each caller
// that gave it away and used it again, a loop that keeps it without using
// it, or what it was read out of. Empty where it can't be followed (a
// function value's inputs, say).
export function holdersOf(notes: Notes, place: { f: SFunc; e: SExpr }, name: (f: SFunc) => string): string[] {
  const { funcs, again, calls } = notes, out = new Set<string>(), seen = new Set<string>(), idle = unread(funcs);
  // `path`: the fields the array is read at from x, the outermost first. A
  // record is its fields side by side, so it is followed to where it was made.
  const from = (f: SFunc, x: SExpr | undefined, used: string, path: number[] = []): void => {
    if (!x) return;
    switch (x.k) {
      case "local": {
        if (again.has(x)) {
          const later = usesAfter(f.body, x, x.i)?.filter((u) => !(path.length && u.of.k === "get" && u.of.i !== path[0]));
          if (!later || later.some((u) => u.of.k !== "call" || !idle[u.of.fn]?.has(u.n))) { out.add(`${name(f)} ${used} and uses it again afterwards`); return; }
          if (later.length) { out.add(`${name(f)} starts a loop from it, which holds that starting array to its end without using it`); return; }
        }
        const at = `${funcs.indexOf(f)} ${x.i} ${path}`;
        if (seen.has(at)) return;
        seen.add(at);
        if (x.i < f.params.length) {
          const me = funcs.indexOf(f);
          for (const c of calls) if (c.to === me && c.f !== f) from(c.f, c.args[x.i], name(c.f) === name(f) ? "goes on with it" : `gives it to ${name(f)}`, path);
        }
        bound(f.body, x.i, (v) => from(f, v, used, path));
        return;
      }
      case "let": from(f, x.body, used, path); return;
      case "if": from(f, x.then, used, path); from(f, x.else, used, path); return;
      case "case": for (const a of x.arms) if (a) from(f, a, used, path); return;
      case "get": if (x.t.mutable) out.add(`${name(f)} reads it from ${a(x.t.name)}, which may still hold it`); else from(f, x.rec, used, [x.i, ...path]); return;
      case "make": if (path.length) from(f, x.args[path[0]], used, path.slice(1)); return;
      case "field": out.add(`${name(f)} reads it from ${a(x.t.name)}, which may still hold it`); return;
      case "cap": out.add(`${name(f)} holds it as a function value's own`); return;
      // The same array seen from another start, or with one more in it.
      case "rt": if (/^array\.(at|get|first)\.a/.test(x.fn)) out.add(`${name(f)} reads it from another array, which may still hold it`); else if (!path.length && /^array\.(rest|slice|drop|push|pushFront)\.a/.test(x.fn)) from(f, x.args[0], used); return;
      default: return;
    }
  };
  if (place.e.k === "rt") from(place.f, place.e.args[0], "changes it");
  return [...out];
}
const a = (name: string) => `${/^[aeiou]/i.test(name) ? "an" : "a"} ${name}`;
// The values local i is let to in e.
function bound(e: SExpr, i: number, f: (v: SExpr) => void): void {
  if (e.k === "let" && e.i === i) f(e.value);
  for (const k of kids(e)) bound(k, i, f);
}

const NAMED: Record<string, string> = { f64: "Float64", i32: "Bool", int32: "Int", i64: "Int", int: "Int", text: "Text", host: "a value of the runtime's" };
export const typeSaid = (t: LType, depth = 0): string => {
  if (typeof t === "string") return NAMED[t] ?? t;
  const inside = (x: LType) => (depth > 2 ? "…" : typeSaid(x, depth + 1)), bare = (s: string) => (/[ ,]/.test(s) && !s.startsWith("(") ? `(${s})` : s);
  if (isArray(t)) return `Array ${bare(inside(t.item))}`;
  if (isTable(t)) return t.set ? `hash set of ${inside(t.keyT)}` : `hash table from ${inside(t.keyT)} to ${inside(t.value)}`;
  if (isFn(t)) return `(${t.params.map(inside).join(", ")}) -> ${inside(t.result)}`;
  return t.name;
};

// The program's own definitions (as `own` says) that a function's work is
// done for: itself, or the nearest up through calls and the makers of
// function values.
export function workFor(funcs: SFunc[], own: (f: SFunc) => boolean): (f: SFunc) => SFunc[] {
  const users = funcs.map(() => new Set<number>());
  const walk = (i: number, e: SExpr): void => { if (e.k === "call" || e.k === "closure") users[e.fn]?.add(i); for (const k of kids(e)) walk(i, k); };
  funcs.forEach((f, i) => walk(i, f.body));
  return (f) => {
    const out: SFunc[] = [], seen = new Set<number>(), next = [funcs.indexOf(f)];
    for (let i = next.shift(); i !== undefined; i = next.shift()) {
      if (i < 0 || seen.has(i)) continue;
      seen.add(i);
      if (own(funcs[i])) out.push(funcs[i]); else next.push(...users[i]);
    }
    return out;
  };
}

// What a place does, in words.
const RT_SAID: [RegExp, string][] = [
  [/^array\.(replaceAt|replaceOwned|cset[\d_]+)\./, "replaces an item of"], [/^array\.push(Owned)?\./, "adds an item at the end of"], [/^array\.pushFront(Owned)?\./, "adds an item at the front of"],
  [/^array\.(of|ofBytes|ofItems)\./, "makes an array of a list:"], [/^array\.items\./, "makes a list of the items of"], [/^array\.(empty|cnew)\./, "makes a new"], [/^array\.rangeF?\./, "makes a range:"], [/^array\.copies\./, "makes an array of copies:"],
  [/^array\./, "makes"],
];
const SAID: Record<string, string> = {
  "text.concat": "joins two texts", "text.joinAll": "joins a list of texts", "text.slice": "takes a part of a text", "text.split": "splits a text",
  "text.characters": "makes a list of a text's characters", "text.fromCode": "makes a text of a character",
  "int.show": "writes an Int as text", "number.show": "writes a number as text", "number.exact": "writes a number as text", "int.range": "makes a list of Ints", "number.range": "makes a list of numbers",
};
export function doing(e: SExpr, arrays: readonly { index: number; item: LType }[]): string {
  if (e.k === "closure") return `makes a function value (${typeSaid(e.t)})`;
  if (e.k === "make") return `makes ${a(e.t.name)}`;
  if (e.k === "new") { const c = e.t.cases[e.c]; return `makes ${a(c.name)} of ${e.t.name}`; }
  if (e.k === "list") return `makes a written-out ${e.t.name}`;
  if (e.k === "field") return "copies a fold's stack";
  if (e.k === "world") return `takes the world's answer (${e.op})`;
  if (e.k !== "rt") return "works out its answer";
  const at = /\.a(\d+)$/.exec(e.fn), arr = at && arrays.find((x) => x.index === Number(at[1]));
  if (e.fn.startsWith("array.") && arr) return `${RT_SAID.find(([r]) => r.test(e.fn))![1]} Array ${typeSaid(arr.item)}`;
  const [kind, op] = e.fn.split(/[.:]/);
  if (kind === "table") return `${op === "put" ? "puts into" : op === "remove" ? "removes from" : op === "empty" ? "makes" : op === "entries" ? "lists the entries of" : op} a hash table`;
  if (kind === "par") return op === "map" ? "maps an array" : op === "keep" ? "keeps some items of an array" : `goes over an array (${op})`;
  if (SAID[`${kind}.${op}`]) return SAID[`${kind}.${op}`];
  if (kind === "int") return `works out an Int too big for a word (${op})`;
  return `uses the runtime's ${e.fn.replace(/[.:]/g, " ")}`;
}
