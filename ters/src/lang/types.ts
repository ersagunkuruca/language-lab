// Types and effect rows, and unification over them.
//
// A function type carries the effects calling it may perform, as a row: a set
// of effect ids plus, optionally, a row variable standing for "whatever else
// the caller is doing". That tail is what lets `map` be pure when its
// function is pure and print when its function prints, without monads.

import type { Id } from "../model.ts";
import type { Names } from "../presentation.ts";

export type Type =
  | { t: "var"; v: number }
  | { t: "con"; id: Id; args: Type[] }
  | { t: "fn"; params: Type[]; ret: Type; eff: Row };

// An effect with parameters is applied in a row (`Yield Int`, as Koka,
// Unison and Effekt write it; prior art, CREDITS.md): `args` holds the arguments by effect id, so
// most code reads `effs` and never sees them (EFFECTS-REVIEW-2026-10-24
// §2.3, BACKLOG L56).
// name: the named row (HOSTS.md, L58) this one was written as, kept for
// showing it; shown only while the row still has exactly its effects.
export interface Row { effs: Id[]; tail: number | null; args?: Record<Id, Type[]>; name?: Id }

// Named rows, by id: the effects each stands for (std.ts fills it).
export const NAMED_ROWS = new Map<Id, readonly Id[]>();
// A function type's written effects as a closed row, a named row expanded.
export function writtenRow(effects: readonly Id[] = []): Row {
  const effs = [...new Set(effects.flatMap((e) => NAMED_ROWS.get(e) ?? [e]))];
  return effects.length === 1 && NAMED_ROWS.has(effects[0]) ? { effs, tail: null, name: effects[0] } : { effs, tail: null };
}

// A data type's row parameter (BACKLOG L149, Koka's effect-polymorphic
// data): `Branch r e`, whose `resume : () -[Await, e]-> Branch r e`. A type
// argument is a type, so the row stands in one as a function type that only
// carries it, `() -[e]-> ·`: two Branches unify their carriers, so their
// rows. Shown as the row alone, `[Console, e]`.
export const ROW_CARRIER = "std.row";
export const rowCarrier = (eff: Row): Type => ({ t: "fn", params: [], ret: { t: "con", id: ROW_CARRIER, args: [] }, eff });
export const isRowCarrier = (t: Type): boolean => t.t === "fn" && !t.params.length && t.ret.t === "con" && t.ret.id === ROW_CARRIER;

// The effects. Ids, like everything else; names are presentation.
export const CHOICE = "effect.choice";
export const CONSOLE = "effect.console";
export const DIVERGE = "effect.diverge";
// Reading and writing files.
export const FILES = "effect.files";
// Cells: making and reading cells, and formulas computed on demand
// (src/lang/cells.ts). Update: writing a cell. A write is seen outside
// (whatever reads that cell runs again), like printing, so Update is a
// world effect; reading isn't, so a search may read cells.
export const CELLS = "effect.cells";
export const UPDATE = "effect.update";
// Network: reading from the web (`fetch text`). A GET reads; it doesn't
// change the world (RFC 9110 calls it safe), and the runtime fetches each
// address once per run, so a search that backtracks never asks twice. So
// it isn't a world effect, and it may run under Choice.
export const NETWORK = "effect.network";
// The world effects: what they do can't be taken back. They may not happen
// while a Choice is still open (LANGUAGE.md, "The world and Choice"), and
// only the runtime handles them.
export const WORLD: readonly Id[] = [CONSOLE, FILES, UPDATE];
// The effects that are builtins rather than typedefs a program declares.
export const BUILTIN_EFFECTS: readonly Id[] = [CHOICE, CONSOLE, DIVERGE, FILES, CELLS, UPDATE, NETWORK];

export const NUMBER = "type.number";
export const STRING = "type.string";
// Whole numbers that never overflow (src/lang/int.ts).
export const INT = "type.int";
// std.ts's Rational (a data type, so its id is std's): exact, ordered,
// with the prelude's arithmetic.
// std.ts's Algebraic: exact roots of polynomials (EXACT-REALS.md), ordered,
// with builtin arithmetic (src/lang/algebraic.ts).
export const ALGEBRAIC_TYPE = "std.algebraic";
// A cell holding an `a` (src/lang/cells.ts). Not plain data: two cells
// holding the same value are still two cells.
export const CELL = "type.cell";
// A list's items side by side (BACKLOG C30d, REPRESENTATIONS.md step 5):
// Array a, read by position in constant time. Plain when its items are.
export const ARRAY = "type.array";
// A hash table changed in place (C63b): Map's representation where every
// map has one holder (one-holder.ts), never written by a program.
export const TABLE = "type.table";
// Set as a hash table (C63d): Table's keys alone.
export const HASH_SET = "type.hashset";
// Named blade masks (GRADES.md, BACKLOG L43e, Ersagun 2026-10-31: "each
// blade combination a different type"): `Vector of T` is a T, a record type
// of an algebra's multivectors, that can be nonzero only on T's vectors.
// To the type checker it is T itself; grades.ts checks the mask, so a
// rotor put where a `Vector of T` goes is refused. Each names the grades
// it allows ("even" is every even grade: a rotor or motor).
export const MASK_TYPES: Record<string, { name: string; grades: number[] | "even" }> = {
  "type.scalar of": { name: "Scalar of", grades: [0] },
  "type.vector of": { name: "Vector of", grades: [1] },
  "type.bivector of": { name: "Bivector of", grades: [2] },
  "type.trivector of": { name: "Trivector of", grades: [3] },
  "type.rotor of": { name: "Rotor of", grades: "even" },
};
// A place inside a value (L98): Path whole part.
export const PATH = "type.path";
// One job of a representation (REPRESENTATIONS.md, L108): Job t r, a job
// on t done at r.
export const JOB = "type.job";

// Made for every type that doesn't fit, thousands for one hole's list, and
// caught: where it was thrown is never read, and noting it was a seventh of
// that list's time (I4059).
export class TypeError extends Error {
  constructor(message?: string) {
    const was = Error.stackTraceLimit;
    Error.stackTraceLimit = 0;
    super(message);
    Error.stackTraceLimit = was;
  }
}

// A type that must be plain data: no functions anywhere inside it. Only
// plain data can be compared, shown, saved or sent, and only plain data can
// be solved for (a function can't be guessed). Type variables can carry the
// requirement, the way a type class constraint would: `equal` is
// (a, a) → Bool for every plain a.
export class PlainError extends TypeError {}

// A type that must be a record of Float64s: Float64 itself, or data with one
// case whose fields are all Float64s (a point, a colour). The parts-wise
// builtins (`map parts`, `zip parts`, `total`) work on any of them, so
// vector arithmetic is written once for every such record. Carried by type
// variables like plain data is. Such a record is plain data too.
export class NumbersError extends TypeError {}

// A number type, for the generic arithmetic (NUMBERS.md, "One `+` for every
// number system"): `arith` is a type that has + − · and −x (Float64, Int, or
// a record of Float64s), `less` one that has < (a Number but Complex,
// Text, or a type with an Ordered of its own: BACKLOG L152), and `ordered`
// one that has both (Float64, Int, Rational, Algebraic, Fixed). A type
// variable can carry one, like `numbers` above, and the program is resolved
// to each type's own operations before it runs (arith.ts).
export type Arith = "arith" | "less" | "ordered";
// What a variable needs when two uses each need something: + and < is a
// Number with <.
export const bothKinds = (a: Arith | undefined, b: Arith): Arith => (!a || a === b ? b : "ordered");
export class ArithError extends TypeError {
  kind: Arith;
  constructor(kind: Arith) { super(kind === "ordered" ? "not a Number with <" : kind === "less" ? "not a type with <" : "not a Number"); this.kind = kind; }
}

// A literal with a fraction part (0.5) is some Number too, but not an Int
// (WHAT-NUMBER-MEANS.md; Haskell's Fractional). Carried by type variables
// like `numbers`.
export class FractionError extends TypeError {}
// How a pin's variable that may not be an Int is marked (signatures.ts rigid).
export const FRACTION = ".fraction";

// One row contained in another: what a search's function does is in what
// the call of the search does, without being all of it (Koka's subeffecting
// by `open`, Leijen 2017). `at` is the call it came from.
export interface Sub { from: Row; to: Row; at?: Id }

// A map or set read through to another that it leaves alone: what it adds
// is its own. A trial (Subst.trial) starts with nothing of its own instead
// of copying thousands of bindings. Nothing deletes from a substitution.
// A key deleted is gone from what it reads through to as well (a check
// over another of the definitions it checks again: what those said of a
// node is said again, or isn't).
export class OverMap<K, V> extends Map<K, V> {
  private under: ReadonlyMap<K, V>;
  private gone: Set<K> | null = null;
  constructor(under: ReadonlyMap<K, V>) { super(); this.under = under; }
  override get(k: K) { return super.has(k) ? super.get(k) : this.gone?.has(k) ? undefined : this.under.get(k); }
  // What this one added, without what it reads through to.
  own(): MapIterator<[K, V]> { return super.entries(); }
  // Every key set or deleted here, without what it reads through to.
  *touched(): IterableIterator<K> { yield* super.keys(); if (this.gone) yield* this.gone; }
  // What it reads through to.
  get below(): ReadonlyMap<K, V> { return this.under; }
  override has(k: K) { return super.has(k) || (!this.gone?.has(k) && this.under.has(k)); }
  override delete(k: K) { const had = this.has(k); super.delete(k); if (this.under.has(k)) (this.gone ??= new Set()).add(k); return had; }
  override get size() { let n = this.under.size; for (const k of super.keys()) if (!this.under.has(k)) n++; if (this.gone) for (const k of this.gone) if (!super.has(k)) n--; return n; }
  // A count that grows with each key set, here or in what it reads
  // through to, and never shrinks while nothing is deleted: a cheap
  // "anything bound since?" for a substitution (size walks its own keys).
  get grown(): number { const u = this.under; return super.size + (u instanceof OverMap ? u.grown : u.size); }
  override *entries(): MapIterator<[K, V]> { yield* super.entries(); for (const e of this.under) if (!super.has(e[0]) && !this.gone?.has(e[0])) yield e; }
  override *keys(): MapIterator<K> { for (const [k] of this.entries()) yield k; }
  override *values(): MapIterator<V> { for (const [, v] of this.entries()) yield v; }
  override [Symbol.iterator]() { return this.entries(); }
  override forEach(f: (v: V, k: K, m: Map<K, V>) => void) { for (const [k, v] of this.entries()) f(v, k, this); }
}
export class OverSet<K> extends Set<K> {
  private under: ReadonlySet<K>;
  private gone: Set<K> | null = null;
  constructor(under: ReadonlySet<K>) { super(); this.under = under; }
  // What this one added, without what it reads through to.
  own(): SetIterator<K> { return super.values(); }
  // What it reads through to.
  get below(): ReadonlySet<K> { return this.under; }
  // The same set, to change apart, over what this one reads through to.
  copied(): OverSet<K> { const s = new OverSet<K>(this.under); for (const k of super.values()) s.add(k); if (this.gone) s.gone = new Set(this.gone); return s; }
  override has(k: K) { return super.has(k) || (!this.gone?.has(k) && this.under.has(k)); }
  override delete(k: K) { const had = this.has(k); super.delete(k); if (this.under.has(k)) (this.gone ??= new Set()).add(k); return had; }
  override get size() { let n = this.under.size; for (const k of super.values()) if (!this.under.has(k)) n++; if (this.gone) for (const k of this.gone) if (!super.has(k)) n--; return n; }
  override *values(): SetIterator<K> { yield* super.values(); for (const k of this.under) if (!super.has(k) && !this.gone?.has(k)) yield k; }
  override keys() { return this.values(); }
  override *entries(): SetIterator<[K, K]> { for (const k of this.values()) yield [k, k]; }
  override [Symbol.iterator]() { return this.values(); }
  override forEach(f: (v: K, k: K, s: Set<K>) => void) { for (const k of this.values()) f(k, k, this); }
}

// A substitution for type and row variables. Cheap to copy, so the editor can
// try a candidate for a hole and throw the attempt away.
// Each once, in order (as a resolved row's effects are).
const sortedOnce = (xs: readonly string[]): boolean => { for (let i = 1; i < xs.length; i++) if (!(xs[i - 1] < xs[i])) return false; return true; };
export class Subst {
  types = new Map<number, Type>();
  rows = new Map<number, Row>();
  // Grows with each variable bound (OverMap grown): whether anything was
  // bound since, cheaply.
  bound(): number { const g = (m: Map<number, unknown>) => (m instanceof OverMap ? m.grown : m.size); return g(this.types) + g(this.rows); }
  next = 0;
  // Type variables that may only stand for plain data.
  plain = new Set<number>();
  // For a data type applied to args: the args that must be plain for the
  // whole to be plain, or null if it holds a function whatever its args.
  // Set by the checker, which can see the data types' fields.
  plainArgs: (id: Id, args: Type[]) => Type[] | null = (_, args) => args;
  // Type variables that may only stand for a record of Float64s.
  numbers = new Set<number>();
  // For a data type applied to args: its fields' types, if it has one
  // case, or null. Set by the checker.
  recordFields: (id: Id, args: Type[]) => Type[] | null = () => null;
  // Whether a type's + − · or < (the interface iface) is looked up once
  // every implementation is known, at the end of the check (L204a): a
  // type defined in the code being checked, or a type under it (the
  // library's) that has one there. Any other type has none, and is told so
  // where it is used. infer sets it; this is the rule with nothing known.
  waits: (id: Id, iface: Id) => boolean = (id) => !id.startsWith("std.") && !id.startsWith("type.");
  // Type variables that may only stand for a number type, and which kind.
  arith = new Map<number, Arith>();
  // Type variables that may not be Int: a literal's with a fraction part.
  fractional = new Set<number>();
  // Type variables a whole literal gave: left open, they are Int, not
  // Float64 (WHAT-NUMBER-MEANS.md, Haskell's defaulting to Integer).
  whole = new Set<number>();
  // Type variables a literal with a fraction part gave (0.5; not one with
  // a unit alone): left open, they are exact fractions, not Float64s (L299).
  decimal = new Set<number>();
  // Type variables only a number literal asks a number of (L249b): one
  // met with a type that has no + − · but has a Literal (Nat) takes the
  // literal through it. An operation asking + − · or < of one drops it.
  literal = new Set<number>();
  // Row tails that may not take a world effect, and rows contained in
  // others (WorldError and Sub above).
  noWorld = new Set<number>();
  subs: Sub[] = [];
  // Type variables that need an implementation of these interfaces
  // (INTERFACES.md), each with the use that asked; and the known types
  // asked for one, checked once every implementation is known (infer).
  needs = new Map<number, Map<Id, Id>>();
  wanted: { t: Type; iface: Id; at: Id; literal?: boolean }[] = [];
  // Uses of an interface's operation that may do something (Ordered's <
  // may not finish, L88): each does what its type's own implementation
  // does, added to the use's row once the type is known (infer's settle).
  // `field` is the operation's place in the interface's one case.
  effectsAt: EffectsAt[] = [];
  // The node being checked, for a want that comes from unifying (infer's
  // unifyAt sets it).
  site: Id = "";
  // While a call's inputs are matched (infer.ts): a function of n ≥ 2
  // inputs meets a function of one n-tuple (PORTS §1, L137). tupleOf names
  // the tuple type; each meeting is counted in reshaped, and the call
  // wraps the input where it happened.
  tupleOf: ((n: number) => Id) | null = null;
  reshaped = 0;

  clone(): Subst {
    const s = new Subst();
    s.types = new Map(this.types);
    s.rows = new Map(this.rows);
    s.next = this.next;
    s.plain = new Set(this.plain);
    s.plainArgs = this.plainArgs;
    s.numbers = new Set(this.numbers);
    s.recordFields = this.recordFields;
    s.waits = this.waits;
    s.arith = new Map(this.arith);
    s.fractional = new Set(this.fractional);
    s.whole = new Set(this.whole);
    s.decimal = new Set(this.decimal);
    s.literal = new Set(this.literal);
    s.noWorld = new Set(this.noWorld);
    s.subs = [...this.subs];
    s.needs = new Map([...this.needs].map(([v, m]) => [v, new Map(m)]));
    s.wanted = [...this.wanted];
    s.effectsAt = [...this.effectsAt];
    return s;
  }

  // A copy to try something in and throw away (the editor's palette tries
  // each candidate for a hole): it reads through to this one, which must
  // not change while the trial is in use, and keeps only what it adds.
  // `brief`: one dropped before anything else runs (the palette's try of
  // one candidate), which no join can come during, so it isn't kept for
  // one: a palette makes thousands, each kept until its job ended, and a
  // test file's fills all run in one (toplevel.test.ts held 150 MB more a
  // test and ran out of memory where CI records it).
  trial(brief = false): Subst {
    const s = new Subst();
    // Kept so a join reaches it (below), only while one may come: a WeakRef
    // keeps what it refers to until the running job ends (a test's loop of
    // a thousand checks), so one for every trial ran out of memory.
    if (this.joinable && !brief) {
      s.joinable = true;
      const trials = (this.trials ??= []);
      if (trials.length >= 64 && trials.length % 64 === 0) this.trials = trials.filter((r) => r.deref());
      this.trials.push(new WeakRef(s));
    }
    s.types = new OverMap(this.types);
    s.rows = new OverMap(this.rows);
    s.next = this.next;
    s.plain = new OverSet(this.plain);
    s.plainArgs = this.plainArgs;
    s.numbers = new OverSet(this.numbers);
    s.recordFields = this.recordFields;
    s.waits = this.waits;
    s.arith = new OverMap(this.arith);
    s.fractional = new OverSet(this.fractional);
    s.whole = new OverSet(this.whole);
    s.decimal = new OverSet(this.decimal);
    s.literal = new OverSet(this.literal);
    s.noWorld = new Set(this.noWorld);
    s.subs = [...this.subs];
    // Each variable's map is replaced, never changed (requireInterface).
    s.needs = new OverMap(this.needs);
    s.wanted = [...this.wanted];
    s.effectsAt = [...this.effectsAt];
    return s;
  }

  trials?: WeakRef<Subst>[];
  // A join may still come (the library skeleton's, until its bodies are
  // typed: infer.ts libraryLater), so trials made of it are kept.
  joinable?: boolean;
  // What another substitution knows joins this one, its variables none of
  // this one's (a library's bodies typed later, infer.ts libraryLater):
  // its bindings read through by every trial, and its lists, which a trial
  // copies, given to each trial made already too. `last`: no join comes
  // after this one.
  join(from: Subst, last = true): void {
    for (const [v, t] of from.types) this.types.set(v, t);
    for (const [v, r] of from.rows) this.rows.set(v, r);
    for (const v of from.plain) this.plain.add(v);
    for (const v of from.numbers) this.numbers.add(v);
    for (const [v, a] of from.arith) this.arith.set(v, a);
    for (const v of from.fractional) this.fractional.add(v);
    for (const v of from.whole) this.whole.add(v);
    for (const v of from.decimal) this.decimal.add(v);
    for (const v of from.literal) this.literal.add(v);
    for (const [v, n] of from.needs) this.needs.set(v, n);
    this.joinLists(from);
    if (last) this.settle();
  }
  // No join comes after: what was kept for one goes.
  private settle(): void {
    this.joinable = false;
    for (const r of this.trials ?? []) r.deref()?.settle();
    this.trials = undefined;
  }
  private joinLists(from: Subst): void {
    this.subs.push(...from.subs);
    this.effectsAt.push(...from.effectsAt);
    for (const v of from.noWorld) this.noWorld.add(v);
    for (const r of this.trials ?? []) r.deref()?.joinLists(from);
  }

  fresh(plain = false, numbers = false, arith?: Arith): Type {
    if (plain || numbers || arith) this.plain.add(this.next);
    if (numbers) this.numbers.add(this.next);
    if (arith) this.arith.set(this.next, arith);
    return { t: "var", v: this.next++ };
  }

  // Require t to be a number type of this kind. A record of Float64s has
  // + − · and −x part by part, but no <.
  requireArith(t: Type, kind: Arith, literal = false): void {
    t = this.resolve(t);
    if (t.t === "var") {
      // Still a literal's alone when it was one's, or nothing's, and a
      // literal's asks now (unify, below).
      if (!literal) this.literal.delete(t.v);
      else if (!this.arith.has(t.v)) this.literal.add(t.v);
      this.arith.set(t.v, bothKinds(this.arith.get(t.v), kind));
      this.plain.add(t.v);
      return;
    }
    if (t.t === "con" && (t.id === NUMBER || t.id === INT)) return;
    if (t.t === "con" && t.id.startsWith("pin.ordered.")) return;
    if (kind === "less" && t.t === "con" && t.id.startsWith("pin.less.")) return;
    if (kind === "arith" && t.t === "con" && (t.id.startsWith("pin.arith.") || t.id.startsWith("pin.numbers."))) return;
    // A type of the program's own may have its own + − · or <: whether it
    // does is known once every implementation is (infer). A record whose
    // fields are or can be Float64s does + − · −x part by part when it has
    // none of its own (arith.ts), so for + it is one now, as before.
    // The library's own number types and Text are checked the same way
    // (L204e): their + − · and < are the prelude's implementations. + and
    // < together want both.
    const ifaces = kind === "arith" ? ["std.arithmetic"] : kind === "less" ? ["std.ordered"] : ["std.arithmetic", "std.ordered"];
    if (t.t === "con" && ifaces.every((iface) => this.waits(t.id, iface))) {
      const fields = this.recordFields(t.id, t.args);
      const numeric = kind === "arith" && !!fields?.length && fields.every((f) => { const r = this.resolve(f); return r.t === "var" || (r.t === "con" && r.id === NUMBER); });
      if (!numeric) { for (const iface of ifaces) this.wanted.push({ t, iface, at: this.site, ...(literal ? { literal } : {}) }); return; }
    }
    if (kind === "arith" && t.t === "con" && this.recordFields(t.id, t.args)?.length) {
      try { this.requireNumbers(t); } catch (e) { if (e instanceof NumbersError) throw new ArithError(kind); throw e; }
      return;
    }
    throw new ArithError(kind);
  }

  // Require t to have an implementation of the interface `iface`: a
  // variable remembers it, a known type is checked later.
  requireInterface(t: Type, iface: Id, at: Id): void {
    t = this.resolve(t);
    if (t.t === "var") {
      // A new map rather than the one there, which a trial may share with
      // the substitution it reads through to.
      const m = this.needs.get(t.v);
      if (!m?.has(iface)) this.needs.set(t.v, new Map([...(m ?? []), [iface, at]]));
      return;
    }
    this.wanted.push({ t, iface, at: at || this.site });
  }

  // Require t not to be an Int: a literal with a fraction part's type.
  requireFraction(t: Type): void {
    t = this.resolve(t);
    if (t.t === "var") { this.fractional.add(t.v); return; }
    if (t.t === "con" && t.id === INT) throw new FractionError("an Int is whole");
    // A pin's variable may be an Int unless the pin says not (signatures.ts
    // rigid); a record of Float64s never is.
    if (t.t === "con" && t.id.startsWith("pin.") && !t.id.startsWith("pin.numbers") && !t.id.includes(`${FRACTION}.`)) throw new FractionError("its pin lets it be an Int");
  }

  // Require t to be a record of Float64s: its fields become Float64s.
  requireNumbers(t: Type): void {
    t = this.resolve(t);
    if (t.t === "var") { this.numbers.add(t.v); this.plain.add(t.v); return; }
    if (t.t === "con" && t.id === NUMBER) return;
    const fields = t.t === "con" ? this.recordFields(t.id, t.args) : null;
    if (!fields?.length) throw new NumbersError("not a record of Float64s");
    try { for (const f of fields) this.unify(f, { t: "con", id: NUMBER, args: [] }); }
    catch (e) { if (e instanceof TypeError && !(e instanceof NumbersError)) throw new NumbersError("a field isn't a Float64"); throw e; }
  }

  // Require t to be plain data, now (for what's known of it) and later (its
  // variables become plain).
  requirePlain(t: Type): void {
    t = this.resolve(t);
    if (t.t === "var") this.plain.add(t.v);
    else if (t.t === "fn") throw new PlainError("a function is not plain data");
    else {
      const args = this.plainArgs(t.id, t.args);
      if (!args) throw new PlainError("this data holds functions");
      args.forEach((a) => this.requirePlain(a));
    }
  }
  freshRow(effs: Id[] = []): Row { return { effs, tail: this.next++ }; }

  // Path compression (L220, as in union-find, Tarjan 1975): every variable
  // walked is pointed at the end of its chain, so a long chain (a written
  // list of ten thousand items) is walked once, not once per use. It means
  // the same, since a substitution never deletes; in a trial the write
  // lands in the trial's own layer (OverMap), so the base is untouched.
  resolve(t: Type): Type {
    if (t.t !== "var" || !this.types.has(t.v)) return t;
    const start = t;
    while (t.t === "var" && this.types.has(t.v)) t = this.types.get(t.v)!;
    let v: Type = start;
    while (v.t === "var" && v !== t) {
      const next = this.types.get(v.v);
      if (!next || next === t) break;
      this.types.set(v.v, t);
      v = next;
    }
    return t;
  }

  resolveRow(r: Row): Row {
    // A row that is already as resolved is itself (the same object: what
    // is kept by a type knows it again, L266).
    if ((r.tail === null || !this.rows.has(r.tail)) && r.args === undefined && (r.name === undefined || r.tail === null) && sortedOnce(r.effs) && Object.keys(r).length === (r.name === undefined ? 2 : 3)) return r;
    const effs = new Set(r.effs);
    const args: Record<Id, Type[]> = { ...r.args };
    let tail = r.tail;
    let named = r.name;
    while (tail !== null && this.rows.has(tail)) {
      const next = this.flat(tail);
      named = next.name;
      next.effs.forEach((e) => effs.add(e));
      for (const [e, xs] of Object.entries(next.args ?? {})) args[e] ??= xs;
      tail = next.tail;
    }
    const sorted = [...effs].sort();
    const kept = sorted.filter((e) => args[e]);
    // A closed row keeps the name of the named row that closed it (shown
    // only while it has exactly that row's effects).
    const name = named !== undefined && tail === null ? { name: named } : {};
    return kept.length ? { effs: sorted, tail, args: Object.fromEntries(kept.map((e) => [e, args[e]])), ...name } : { effs: sorted, tail, ...name };
  }

  // The row a bound tail stands for, flattened: every bound tail on its
  // chain is set to its own flattened row, so the next look takes one step
  // (path compression, as in union-find). Unifying makes chains hundreds of
  // tails long, and walking them was the costliest step in compiling (C67).
  // Rows are never changed in place, so this only adds new ones.
  private flat(v: number): Row {
    const first = this.rows.get(v)!;
    if (first.tail === null || !this.rows.has(first.tail)) return first;
    const chain = [v];
    for (let t: number | null = first.tail; t !== null && this.rows.has(t); t = this.rows.get(t)!.tail) chain.push(t);
    let acc = this.rows.get(chain[chain.length - 1])!;
    for (let i = chain.length - 2; i >= 0; i--) {
      const link = this.rows.get(chain[i])!;
      const effs = [...new Set([...link.effs, ...acc.effs])].sort();
      const args = link.args || acc.args ? { args: { ...acc.args, ...link.args } } : {};
      acc = { effs, tail: acc.tail, ...args, ...(acc.name !== undefined ? { name: acc.name } : {}) };
      this.rows.set(chain[i], acc);
    }
    return acc;
  }

  // Fully substituted copy, for display and for storing results.
  zonk(t: Type): Type {
    t = this.resolve(t);
    if (t.t === "con") return { t: "con", id: t.id, args: t.args.map((a) => this.zonk(a)) };
    if (t.t === "fn") return { t: "fn", params: t.params.map((p) => this.zonk(p)), ret: this.zonk(t.ret), eff: this.zonkRow(t.eff) };
    return t;
  }

  zonkRow(r: Row): Row {
    const row = this.resolveRow(r);
    return row.args ? { ...row, args: Object.fromEntries(Object.entries(row.args).map(([e, xs]) => [e, xs.map((x) => this.zonk(x))])) } : row;
  }

  private occurs(v: number, t: Type): boolean {
    t = this.resolve(t);
    if (t.t === "var") return t.v === v;
    if (t.t === "con") return t.args.some((a) => this.occurs(v, a));
    // An effect's own arguments count too (State s): calling get state()'s
    // answer would otherwise make s a function whose effects hold s.
    const args = this.resolveRow(t.eff).args;
    return t.params.some((p) => this.occurs(v, p)) || this.occurs(v, t.ret) || (!!args && Object.values(args).some((xs) => xs.some((x) => this.occurs(v, x))));
  }

  unify(a: Type, b: Type): void {
    a = this.resolve(a);
    b = this.resolve(b);
    if (a.t === "var" && b.t === "var" && a.v === b.v) return;
    if (a.t === "var" || b.t === "var") {
      const [v, t] = a.t === "var" ? [a, b] : [b as { t: "var"; v: number }, a];
      if (this.occurs(v.v, t)) throw new TypeError("this would need an infinite type");
      this.types.set(v.v, t);
      if (this.numbers.has(v.v)) this.requireNumbers(t);
      const kind = this.arith.get(v.v);
      if (kind) this.requireArith(t, kind, this.literal.has(v.v));
      if (this.fractional.has(v.v)) this.requireFraction(t);
      if (this.whole.has(v.v) && t.t === "var") this.whole.add(t.v);
      if (this.decimal.has(v.v) && t.t === "var") this.decimal.add(t.v);
      if (this.plain.has(v.v)) this.requirePlain(t);
      for (const [iface, at] of this.needs.get(v.v) ?? []) this.requireInterface(t, iface, at);
      return;
    }
    if (a.t === "con" && b.t === "con" && a.id === b.id && a.args.length === b.args.length) {
      a.args.forEach((x, i) => this.unify(x, b.args[i]));
      return;
    }
    if (a.t === "fn" && b.t === "fn") {
      if (a.params.length !== b.params.length) {
        const [one, many] = a.params.length === 1 ? [a, b] : [b, a];
        if (!this.tupleOf || one.params.length !== 1 || many.params.length < 2 || many.params.length > 8) throw new TypeError(`takes ${a.params.length} inputs, not ${b.params.length}`);
        this.unify(one.params[0], { t: "con", id: this.tupleOf(many.params.length), args: many.params });
        this.reshaped++;
        this.unify(a.ret, b.ret);
        this.unifyRow(a.eff, b.eff);
        return;
      }
      a.params.forEach((x, i) => this.unify(x, b.params[i]));
      this.unify(a.ret, b.ret);
      this.unifyRow(a.eff, b.eff);
      return;
    }
    throw new TypeError("mismatch");
  }

  // Rows are sets. Each side's missing effects go into the other side's tail;
  // a closed row (no tail) can't take any.
  unifyRow(a: Row, b: Row): void {
    a = this.resolveRow(a);
    b = this.resolveRow(b);
    const onlyA = a.effs.filter((e) => !b.effs.includes(e));
    const onlyB = b.effs.filter((e) => !a.effs.includes(e));
    // An effect in both is the same effect, so its arguments are equal:
    // Yield a and Yield Int make a an Int.
    for (const e of a.effs) {
      const x = a.args?.[e], y = b.args?.[e];
      if (x && y) x.forEach((t, i) => y[i] && this.unify(t, y[i]));
    }
    const argsOf = (r: Row, es: Id[]) => { const xs = es.filter((e) => r.args?.[e]); return xs.length ? { args: Object.fromEntries(xs.map((e) => [e, r.args![e]])) } : {}; };
    // Rows are sets, so {Choice | r} = {r} has a solution: r has Choice in
    // it. That's what lets f and derivative(f), which may fail where f
    // doesn't, be passed to the same function.
    if (a.tail !== null && a.tail === b.tail) {
      if (onlyA.length || onlyB.length) this.bindRow(a.tail, { effs: [...onlyA, ...onlyB], tail: this.next++, ...argsOf({ effs: [], tail: null, args: { ...b.args, ...a.args } }, [...onlyA, ...onlyB]) });
      return;
    }
    if (onlyA.length && b.tail === null) throw new EffectError(onlyA);
    if (onlyB.length && a.tail === null) throw new EffectError(onlyB);
    const rest = a.tail !== null && b.tail !== null ? this.next++ : null;
    const nameOf = (r: Row) => (r.tail === null && r.name !== undefined ? { name: r.name } : {});
    if (a.tail !== null) this.bindRow(a.tail, { effs: onlyB, tail: rest, ...argsOf(b, onlyB), ...nameOf(b) });
    if (b.tail !== null) this.bindRow(b.tail, { effs: onlyA, tail: rest, ...argsOf(a, onlyA), ...nameOf(a) });
  }

  // A row tail given its effects, and a tail for the rest; a tail that may
  // not take a world effect refuses one, and its rest may not either.
  private bindRow(tail: number, row: Row): void {
    if (this.noWorld.has(tail)) {
      const w = row.effs.filter((e) => WORLD.includes(e));
      if (w.length) throw new WorldError(w);
      if (row.tail !== null) this.noWorld.add(row.tail);
    }
    if (row.args && Object.values(row.args).some((xs) => xs.some((x) => this.rowOccurs(tail, x)))) throw new TypeError("this would need an infinite type");
    this.rows.set(tail, row);
  }

  // Is this tail in the type? State of a function that does that same State
  // would be a row inside itself, and following it never ended (I2051).
  private rowOccurs(tail: number, t: Type): boolean {
    t = this.resolve(t);
    if (t.t === "var") return false;
    if (t.t === "con") return t.args.some((a) => this.rowOccurs(tail, a));
    const row = this.resolveRow(t.eff);
    return row.tail === tail || t.params.some((p) => this.rowOccurs(tail, p)) || this.rowOccurs(tail, t.ret) || (!!row.args && Object.values(row.args).some((xs) => xs.some((x) => this.rowOccurs(tail, x))));
  }
}

export class EffectError extends TypeError {
  effects: Id[];
  constructor(effects: Id[]) {
    super("unhandled effect");
    this.effects = effects;
  }
}

// The world under a Choice (LANGUAGE.md, "The world and Choice"): a row
// that may not take a world effect (Console, Files, Update), because what
// it stands for runs on paths a search may abandon or repeat. An effect
// error, so a place that reports those reports this too.
export class WorldError extends EffectError {
  constructor(effects: Id[]) { super(effects); this.message = "acts on the world under a Choice"; }
}

// A type scheme: a type with its own variables, copied fresh at each use.
// `plain` lists the variables that may only stand for plain data.
// `numbers` lists those that may only stand for a record of Float64s;
// `arith`, `less` and `ordered` those that may only stand for a type with
// + − ·, with <, or with both (Arith above).
// `noWorld` lists the row variables that may not take a world effect, and
// `subs` pairs of row variables, the first contained in the second.
// `fractional` those that may not be Int (a literal's with a fraction part).
export interface Scheme { vars: number[]; rows: number[]; type: Type; plain?: number[]; numbers?: number[]; arith?: number[]; less?: number[]; ordered?: number[]; fractional?: number[]; whole?: number[]; decimal?: number[]; noWorld?: number[]; subs?: [number, number][]; needs?: [number, Id][]; effectsAt?: SchemeEffectsAt[] }
// A use of an interface's operation at a type not known yet (Subst.effectsAt).
export interface EffectsAt { t: Type; iface: Id; field: number; row: Row; at: Id }
// One in a scheme: its type variable, and the row tail it adds to (null:
// a closed row, which must not need to).
export type SchemeEffectsAt = [number, Id, number, number | null];

export function freeVars(t: Type, s: Subst, vars = new Set<number>(), rows = new Set<number>()) {
  t = s.resolve(t);
  if (t.t === "var") vars.add(t.v);
  else if (t.t === "con") t.args.forEach((a) => freeVars(a, s, vars, rows));
  else {
    t.params.forEach((p) => freeVars(p, s, vars, rows));
    freeVars(t.ret, s, vars, rows);
    const r = s.resolveRow(t.eff);
    if (r.tail !== null) rows.add(r.tail);
    for (const xs of Object.values(r.args ?? {})) xs.forEach((x) => freeVars(x, s, vars, rows));
  }
  return { vars, rows };
}

// `at`: the use, for an interface its type needs and doesn't have.
export function instantiate(sc: Scheme, s: Subst, at = ""): Type {
  const plain = new Set(sc.plain ?? []), numbers = new Set(sc.numbers ?? []);
  const kinds = schemeArith(sc);
  const vm = new Map(sc.vars.map((v) => [v, s.fresh(plain.has(v), numbers.has(v), kinds.get(v))]));
  for (const v of sc.fractional ?? []) { const t = vm.get(v); if (t?.t === "var") s.fractional.add(t.v); }
  for (const v of sc.whole ?? []) { const t = vm.get(v); if (t?.t === "var") s.whole.add(t.v); }
  for (const v of sc.decimal ?? []) { const t = vm.get(v); if (t?.t === "var") s.decimal.add(t.v); }
  for (const [v, iface] of sc.needs ?? []) { const t = vm.get(v); if (t) s.requireInterface(t, iface, at); }
  const rm = new Map(sc.rows.map((r) => [r, s.next++]));
  for (const r of sc.noWorld ?? []) if (rm.has(r)) s.noWorld.add(rm.get(r)!);
  for (const [f, t] of sc.subs ?? []) s.subs.push({ from: { effs: [], tail: rm.get(f) ?? f }, to: { effs: [], tail: rm.get(t) ?? t } });
  for (const [v, iface, field, r] of sc.effectsAt ?? []) s.effectsAt.push({ t: vm.get(v) ?? { t: "var", v }, iface, field, row: { effs: [], tail: r === null ? null : rm.get(r) ?? r }, at });
  const go = (t: Type): Type => {
    t = s.resolve(t);
    if (t.t === "var") return vm.get(t.v) ?? t;
    if (t.t === "con") return { t: "con", id: t.id, args: t.args.map(go) };
    const r = s.resolveRow(t.eff);
    const args = r.args ? { args: Object.fromEntries(Object.entries(r.args).map(([e, xs]) => [e, xs.map(go)])) } : {};
    return { t: "fn", params: t.params.map(go), ret: go(t.ret), eff: { effs: r.effs, tail: r.tail === null ? null : rm.get(r.tail) ?? r.tail, ...args, ...(r.name !== undefined ? { name: r.name } : {}) } };
  };
  return go(sc.type);
}

// ---------------------------------------------------------------- display

const LETTERS = "abcdefghijklmnopqrstuvwxyz";

// Type variables print as a, b, c. A row tail is printed only when it links
// two places (map's function and map itself); a tail that appears once just
// means "and possibly more", which is the default reading anyway. Given
// which variables stand only for number types (the checker's `arith`, or a
// scheme's through schemeArith), the type says so after it: `(a) -> a
// where a is a Number` (the family of number types, WHAT-NUMBER-MEANS.md).
// Rows one inside the other (`links`, from showIn) print as one: a search's
// call and its function, keep and its test. `needs`: the interfaces each
// variable must have (INTERFACES.md), said the same way: `where a has Trig`.
// `uses`: an interface's operation used at a type variable (Scheme.effectsAt),
// whose row then also does what that type's implementation does: shown in
// the arrow as "a's Division" (L233).
// `dots`: when one row variable is shown, it reads … rather than e (E261,
// CONFUSING item 7); with several, they keep their names, e and e2, so
// which is which can be told.
// A type variable shown with a unit (unit-types.ts): the unit's text after
// this, the variable its one argument.
export const UNIT_ON = "unit on ";
export function showType(t: Type, names: Names, arith?: ReadonlyMap<number, Arith>, links: readonly [number, number][] = [], needs?: ReadonlyMap<number, Iterable<Id>>, uses: readonly SchemeEffectsAt[] = [], dots = false): string {
  const varNames = new Map<number, string>();
  const tailCount = new Map<number, number>();
  const root = new Map<number, number>();
  const find = (r: number): number => { let x = r; while (root.has(x) && root.get(x) !== x) x = root.get(x)!; return x; };
  for (const [a, b] of links) { const ra = find(a), rb = find(b); if (ra !== rb) root.set(ra, rb); }
  const tailOf = (r: number) => find(r);
  // The type variables the type names; an interface's effect is shown only
  // for one of them. Another use found on a row joined to this type's (a
  // generic caller's, through the rows' links) is no part of it: mnist's
  // squash showed thirteen callers' "b's Division" (I351).
  const inType = new Set<number>();
  const count = (t: Type) => {
    if (t.t === "var") inType.add(t.v);
    if (t.t === "con") t.args.forEach(count);
    if (t.t === "fn") {
      t.params.forEach(count);
      count(t.ret);
      Object.values(t.eff.args ?? {}).forEach((xs) => xs.forEach(count));
      if (t.eff.tail !== null) tailCount.set(tailOf(t.eff.tail), (tailCount.get(tailOf(t.eff.tail)) ?? 0) + 1);
    }
  };
  count(t);
  const shownTails = [...tailCount.values()].filter((n) => n > 1).length;
  const tailNames = new Map<number, string>();
  const name = (id: Id) => names[id] ?? id;
  const rowText = (eff: Row): string[] => {
    const effs = eff.effs.map((e) => { const xs = eff.args?.[e]; return xs?.length ? `${name(e)} ${xs.map((a) => (a.t === "con" && a.args.length) || a.t === "fn" ? `(${go(a, true)})` : go(a, true)).join(" ")}` : name(e); });
    const tail = eff.tail === null ? null : tailOf(eff.tail);
    if (tail !== null && (tailCount.get(tail) ?? 0) > 1) {
      if (!tailNames.has(tail)) tailNames.set(tail, dots && shownTails === 1 ? "…" : `e${tailNames.size ? tailNames.size + 1 : ""}`);
      effs.push(tailNames.get(tail)!);
    }
    return effs;
  };
  const go = (t: Type, nested: boolean): string => {
    if (t.t === "var") {
      if (!varNames.has(t.v)) varNames.set(t.v, LETTERS[varNames.size % 26]);
      return varNames.get(t.v)!;
    }
    if (t.t === "con") {
      // A number type that is a variable, with its unit after it (L252f,
      // Ersagun 11-16): `a u`, `a s`, as `Float64 m/s` (unit-types.ts).
      if (t.id.startsWith(UNIT_ON) && t.args.length === 1) return `${go(t.args[0], true)} ${t.id.slice(UNIT_ON.length)}`;
      if (!t.args.length) return name(t.id);
      // A tuple (L128): its parts side by side.
      if (/^std\.tuple\d$/.test(t.id)) return `(${t.args.map((a) => go(a, false)).join(", ")})`;
      // A tuple argument has its own parentheses: List (a, b).
      return `${name(t.id)} ${t.args.map((a) => a.t === "fn" && isRowCarrier(a) ? `[${rowText(a.eff).join(", ")}]` : (a.t === "con" && a.args.length && !/^std\.tuple\d$/.test(a.id)) || a.t === "fn" ? `(${go(a, true)})` : go(a, true)).join(" ")}`;
    }
    const named = t.eff.name !== undefined && t.eff.tail === null && NAMED_ROWS.get(t.eff.name);
    if (named && named.length === t.eff.effs.length && named.every((e) => t.eff.effs.includes(e)) && !Object.keys(t.eff.args ?? {}).length)
      return `(${t.params.map((p) => go(p, false)).join(", ")}) -[${name(t.eff.name!)}]-> ${go(t.ret, false)}`;
    const effs = rowText(t.eff);
    const params = t.params.map((p) => go(p, false)).join(", ");
    const tail = t.eff.tail === null ? null : tailOf(t.eff.tail);
    if (tail !== null) for (const [v, iface, , r] of uses) {
      if (!inType.has(v)) continue;
      const by = r !== null && tailOf(r) === tail ? `${go({ t: "var", v }, true)}'s ${name(iface)}` : "";
      if (by && !effs.includes(by)) effs.push(by);
    }
    const arrow = effs.length ? ` -[${effs.join(", ")}]-> ` : " -> ";
    const s = `(${params})${arrow}${go(t.ret, false)}`;
    return nested ? s : s;
  };
  const shown = go(t, false);
  if (!arith?.size && !needs?.size) return shown;
  const kinds: Record<Arith, string[]> = { arith: [], less: [], ordered: [] };
  const has: string[] = [];
  for (const [v, letter] of varNames) {
    const k = arith?.get(v);
    if (k) kinds[k].push(letter);
    const is = [...(needs?.get(v) ?? [])].map(name);
    if (is.length) has.push(`${letter} has ${is.join(" and ")}`);
  }
  const say = (vs: string[], what: string) => (vs.length === 1 ? `${vs[0]} is a ${what}` : `${vs.join(", ")} are ${what.replace("Number", "Numbers")}`);
  const clauses = [kinds.arith.length && say(kinds.arith, "Number"), kinds.less.length && `${kinds.less.join(", ")} ${kinds.less.length === 1 ? "has" : "have"} <`, kinds.ordered.length && say(kinds.ordered, "Number with <"), ...has].filter(Boolean);
  return clauses.length ? `${shown} where ${clauses.join(", and ")}` : shown;
}

// A type as the checker `s` has it: its number-type variables said, and
// rows one inside the other (Subst.subs) printed as one.
export function showIn(t: Type, names: Names, s: Subst, dots = false): string {
  return shownIn(s, dots)(t, names);
}
// The same for many types of one checker that is done (an editor's
// tooltips, one for each node of a definition): what it reads of s besides
// the type, its rows inside others and its interfaces' uses, worked out
// once (Spacetime's `rapidity picture` spent 170 ms on them, I192).
export function shownIn(s: Subst, dots = false): (t: Type, names: Names) => string {
  const links: [number, number][] = [];
  for (const c of s.subs) { const f = s.resolveRow(c.from).tail, to = s.resolveRow(c.to).tail; if (f !== null && to !== null) links.push([f, to]); }
  const uses = s.effectsAt.flatMap((e): SchemeEffectsAt[] => { const v = s.resolve(e.t); return v.t === "var" ? [[v.v, e.iface, e.field, s.resolveRow(e.row).tail]] : []; });
  const needs = new Map([...s.needs].map(([v, m]) => [v, [...m.keys()]]));
  return (t, names) => showType(s.zonk(t), names, s.arith, links, needs, uses, dots);
}

// A scheme's interfaces, for showType.
export const schemeNeeds = (sc: Pick<Scheme, "needs">): Map<number, Id[]> => {
  const out = new Map<number, Id[]>();
  for (const [v, i] of sc.needs ?? []) out.set(v, [...(out.get(v) ?? []), i]);
  return out;
};

// A scheme's number-type variables, for showType.
export const schemeArith = (sc: Pick<Scheme, "arith" | "less" | "ordered">): Map<number, Arith> =>
  new Map<number, Arith>([...(sc.arith ?? []).map((v) => [v, "arith"] as const), ...(sc.less ?? []).map((v) => [v, "less"] as const), ...(sc.ordered ?? []).map((v) => [v, "ordered"] as const)]);

// Whether input i of a function is there for what it does (I1608): its row
// names an effect the function answers itself (attempt's Abort, all's choice),
// so isn't in what the function does, or Await, which `within` still waits by.
// first's `else y` names none: it only waits to be wanted.
export function answersInput(f: Type & { t: "fn" }, i: number, s?: Subst): boolean {
  const p = f.params[i] && s ? s.zonk(f.params[i]) : f.params[i], own = new Set((s ? s.zonk(f) as Type & { t: "fn" } : f).eff.effs);
  return p?.t === "fn" && !p.params.length && p.eff.effs.some((e) => !own.has(e) || e === "std.await");
}
