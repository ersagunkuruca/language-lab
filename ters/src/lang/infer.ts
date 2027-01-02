// Type and effect inference for the core, plus the questions an editor asks
// of it: what type does this hole need, and which things could go there.
//
// Hindley-Milner over the id graph. Variables are looked up by binder id, so
// scope errors can only mean "this ref points at a binder whose lambda or arm
// doesn't enclose it", which is what an editor's cut-and-paste can cause.
// Definitions are checked in dependency order, mutually recursive groups
// together, and generalized. A recursive group that can't be shown to end
// (size-change termination, at the end of this file) gets the Diverge
// effect: totality is inferred, not promised. Data types must be strictly
// positive, so data can't be used to recurse without recursion.

import { jsonProblem } from "./json-by-type.ts";
import { diamonds, type Edge } from "./diamonds.ts";
import { sharing } from "./shared-fields.ts";
import { PARTIAL, signAnalysis } from "./signs.ts";
import { B } from "../prelude.ts";
import type { Bound, Code, Id, Kind, Node, NodeOf, Use } from "../model.ts";
import { nodesOfKindIn, directionOf, isUse, useTarget, isCall, fieldPorts, portNames, type Call, bindsOf, bodyOf, copyNodes, nodeIds, nodeValues, changedOver, holdsAll } from "../model.ts";
import { deep } from "../deep.ts";
import { isPublished, changedFromLayer, conditionResults, dependencies, derived, layerOf, nodesWhere, nodesOfKind, forgetKinds, parentLookup, offLayer, ownerOfTypeParts, portsOf, scanOnce, scanningOnLayer, subtree, children } from "../model.ts";
import { liftRelations } from "./results-fn.ts";
import type { Names } from "../presentation.ts";
import { constraints as unitConstraints, declaresUnit, pinUnitsBroken, unitProblems, UnitsBefore } from "../units.ts";
import { showWithPinUnits } from "./unit-types.ts";
import { fillHole } from "./refactor.ts";
import { planSolve, runsBackwards, solvesInWholeNumbers } from "./solve.ts";
import { computedForward, directionProblem, useDirections } from "./directions.ts";
import { analyzer, derivedFrom, determinism, keptMode, keptReturned, oneAnswer, seenVerdict, solveMode, type Fn } from "./modes.ts";
import { smoothDerivative as hasSmoothDerivative, smoothGradient as hasSmoothGradient, recordVariant, forgetDerived } from "./derive.ts";
import { answerKeys } from "./ports.ts";
import { laterOps } from "./later-ops.ts";
import { INT_CASES } from "./int-cases-ids.ts";
import { packingOf, packingProblem, packs } from "./packing.ts";
import { loopsThroughOperations } from "./operation-loops.ts";
import { TOGETHER } from "./together.ts";
import { fractionCase } from "./prelude-ids.ts";
import { READING } from "./std-ids.ts";
import { RATIONAL_TYPE_ID } from "./prelude-ids.ts";
import { LITERAL, OPTIONAL, FILE_OPS, KEPT_FILES, JSON_OPS, RELEASE_V, ARITH, ARITH_FIELD, BOOL, CELL_OPS, EMBEDDING, EMBEDDING_V, LIST, DIVISION, DIVIDE, FIELDS, JOBS, PAIR, S, SET, SIGS, SMART, TRUE, TUPLE_MAX } from "./std.ts";
import { tupleType } from "./std-values.ts";
import { countedCalls } from "./counting.ts";
import { ratioParts, writtenWhole } from "./int.ts";
import { fieldPath, fieldPaths, placePath, readPaths } from "./records.ts";
import { leftToWays, pickWays, waysIn, type Ways } from "./ways.ts";
import { fresh, rigid, RIGID, type Pins } from "./signatures.ts";
import { ALGEBRAIC_TYPE, ARRAY, MASK_TYPES, isRowCarrier, rowCarrier, BUILTIN_EFFECTS, NAMED_ROWS, writtenRow, CELL, PATH, CHOICE, CONSOLE, DIVERGE, EffectError, ArithError, FractionError, WORLD, WorldError, freeVars, instantiate, INT, NUMBER, NumbersError, PlainError, schemeArith, schemeNeeds, showType as showT, STRING, Subst, TypeError, type EffectsAt, type Row, type Scheme, type SchemeEffectsAt, type Type, OverMap, OverSet } from "./types.ts";
import { TENSOR, EXTENDED } from "./std-ids.ts";
const FILE_OP_IDS = new Set<Id>(Object.values(FILE_OPS));
import { DECLARED, discharge } from "./ledger.ts";
import type { CheckCache } from "./check-cache.ts";
import { sizeChangeCloses, spineTerminates, type Arc, type CallGraph } from "./spine.ts";

// The searches: they run a function on paths they may abandon or repeat, so
// its row holds no world effect (std.ts searchRow) and is inside the call's.
const SEARCHES = new Set<Id>([S.all, S.count, S.first, S.optional]);
// gradient and value and gradient, typed once f's type is known.
const GRADIENTS = new Set<Id>([S.gradient, S.valueAndGradient]);

discharge("a match on an effect's operations", [DECLARED], "a case for each operation says what it does: the handler");

// missing: an interface a type has no implementation of, for the editor to
// offer to write one.
export interface Problem { id: Id; message: string; missing?: { iface: Id; type: Type } }
// group: the definitions being checked together with the hole's own. Inside
// them, those definitions aren't generalized yet, so the palette must use
// their types as they are rather than fresh copies.
export interface HoleInfo { expected: Type; scope: { id: Id; type: Type }[]; row: Row; group: Id[] }

// Whether a call always has an answer, the definitions whose bodies said
// so, and whether each function met there was said to search.
export interface SignsSaid { always: boolean; read: ReadonlySet<Id>; searches: ReadonlyMap<Id, boolean> }
export interface Info {
  typeOf: Map<Id, Type>;
  schemes: Map<Id, Scheme>;
  errors: Problem[];
  holes: Map<Id, HoleInfo>;
  divergent: Set<Id>;
  subst: Subst;
  owner: Map<Id, Id>;
  // Definitions the palette doesn't offer: a module's helpers.
  hidden: Set<Id>;
  // What it was checked with, so the palette's rechecks see the same pins.
  options?: Options;
  // Interfaces (INTERFACES.md): each implementation by its interface and
  // type (implementationKey), and the type each use of an interface's
  // operation is at, for arith.ts to resolve.
  implementations?: Map<string, Id>;
  opAt?: Map<Id, Type>;
  // Each node arith.ts copied for a definition used at another number
  // type, to the node it is a copy of (as written), so a Run fed by a
  // call into the copy still finds the definition (I29).
  copyOf?: Map<Id, Id>;
  // The check of the library this one reads through to (L216), if any.
  layer?: Info;
  // Calls whose Choice was dropped because their inputs answer them
  // (L125b): x / 2, or period(1, 9.81). A compiler calls them plainly.
  answered?: Set<Id>;
  // Calls whose Choice or Diverge the modes of the callee given these
  // functions dropped (L29, L47): their check reads the callee's body, not
  // only its type, so a check kept by types (check-cache.ts) holds it only
  // while that body is the same (I387). By call, the callee.
  byBody?: Map<Id, Id>;
  // What the sign rules (signs.ts) said of calls by reading other
  // definitions: x / speed always has an answer while speed's body isn't
  // 0, which its type doesn't say. A check kept by types asks again once
  // what was read has changed (check-cache.ts, I3003).
  bySigns?: Map<Id, SignsSaid>;
  // Calls given one tuple for several inputs, f(p) for f(x, y) (L128).
  spread?: Set<Id>;
  // Each input that is a function of n inputs given for a function of one
  // n-tuple (tupled: it takes the parts, and is given the tuple), or the
  // other way round (L137). spread.ts wraps it.
  reshape?: Map<Id, { size: number; tupled: boolean }>;
  // Each definition with results (RESULTS.md): the effects of the direction
  // it declares, Choice when it may give several answers or none, Diverge
  // when its search may not end.
  directions?: Map<Id, Id[]>;
  // The type each relational solve runs its function at, so arith.ts runs
  // a generic one at that type (L38: Int's · run backwards in whole
  // numbers).
  solveAt?: Map<Id, Type>;
  // A let's binders whose value is generic, and their schemes (L224): each
  // use is an instance, as a definition's is.
  letSchemes?: Map<Id, Scheme>;
  // Each expression the checker lifts through a canonical embedding (L208c,
  // EMBEDDINGS.md), to the embedding: arith.ts inserts its map there.
  // With `of`, the expression is a function and its result is lifted
  // (L208c2): `of` is the function's type as it was.
  embedded?: Map<Id, { def: Id; from: Type; to: Type; of?: Type & { t: "fn" } }>;
  // A library check kept on disk: what it was made from, by hash
  // (library-store.ts), the same in every process.
  keptAs?: string;
}

// An implementation's place in Info.implementations: its interface and the
// closed type it is at.
export const implementationKey = (iface: Id, t: Type) => `${iface}|${JSON.stringify(t)}`;
// An implementation with type parameters (L219) is also kept by its type
// constructor alone, so a use whose item type is settled later (an open
// literal's Float64) still finds it.
export const genericKey = (iface: Id, con: Id) => `${iface}|@${con}`;
export const implementationOf = (info: Info, iface: Id, t: Type): Id | undefined =>
  info.implementations?.get(implementationKey(iface, t)) ?? (t.t === "con" ? info.implementations?.get(genericKey(iface, t.id)) : undefined);

// pins: signatures that definitions must keep and callers see
// (signatures.ts). hidden: definitions that can be used where they are
// but aren't offered for new uses.
// insiders: the definitions that may call a private constructor (the
// library that keeps its type's rule). Given, every other definition may
// not; not given, nothing is checked, as with no pins. The library's own
// definitions always may: each module keeps its own types' rules.
// library: the library's definitions. A private case of a type the program
// declares itself is private to that program (L165): any of its
// definitions may build it, as a module's own may build its type's.
// cache: group results kept between checks (L215a, check-cache.ts).
// `bodiesLater` (I193): a pinned definition's body isn't typed; its scheme
// is its pin, and its nodes' types are found when asked for (libraryLater).
// `firstVar`: where the check's type variables start, so a library's
// bodies typed later (BODY_VARS) never share one with a check over it.
// `ends` (L250): definitions known to end though their recursion may not
// show it, those of a rewrite (a representation chosen) that ended as
// written: a rewrite changes no answer, so they keep no Diverge, nor do
// their callers on their account (`is even` on Nat, its recursion through
// `match Nat′`'s function argument once on Int).
// `units: false` (I261): units aren't checked: the check of a rewrite of a
// program whose units were (a representation chosen, a compiler's pass),
// which changes no unit. Unit errors are the check's only product of
// units, so nothing else is lost; trek's `ters run` spent 5.9 s of 11 on
// them.
export interface Options { pins?: Pins; hidden?: Iterable<Id>; insiders?: Iterable<Id>; library?: Iterable<Id>; cache?: CheckCache; bodiesLater?: boolean; firstVar?: number; ends?: Iterable<Id>; units?: false }

const num: Type = { t: "con", id: NUMBER, args: [] };
const INT_T: Type = { t: "con", id: INT, args: [] };
const RATIONAL_T: Type = { t: "con", id: RATIONAL_TYPE_ID, args: [] };
const ARITH_WHAT = {
  arith: "a Number (Int, Rational, Float64, Fixed, Complex, or one case whose fields are all Float64s)",
  less: "a type with < (a Number but Complex, Text, or a type with an Ordered of its own)",
  ordered: "a Number with < (Int, Rational, Fixed or Float64)",
};
const str: Type = { t: "con", id: STRING, args: [] };
// A number type itself (a pinned variable counts).
// Each number type's own arithmetic, which the generic + − · −x < stand for.
// And Float64's sin, cos, tan, exp and log, which Trig's are at Float64.
const PER_TYPE = new Set([...["add", "sub", "mul", "neg", "less"].flatMap((op) => [`builtin.${op}`, `builtin.int.${op}`]), ...["sin", "cos", "tan", "exp", "log"].map((op) => `builtin.${op}`)]);
const bool: Type = { t: "con", id: BOOL, args: [] };

// `reuse` rechecks only the definitions in `only` and takes the others'
// types from an earlier check of the same program (the palette uses this to
// try a filling against just the definitions it can affect).
// The library under every program (L216): checked once per options and
// kept, so a program's check reads through to it and checks only its own
// definitions. It counts only while every one of its nodes is the library's
// own, unchanged; a program that edits one is checked whole.
// `also`: the same library in other forms a program may sit on, each kept
// apart: the compilers' copy with its uses filled (ports.ts fillOnce).
// `also` may be made when first needed (ports.ts fillLater).
let underAll: { code: Code; also: Code[] | (() => Code[]); names: Names } | null = null;
const underChecks: { lib: Code; opts: Options; info: Info }[] = [];
export function checkOnce(code: Code | null, names: Names = {}, also: Code[] | (() => Code[]) = []) { underAll = code && { code, also, names }; underChecks.length = 0; }
// Where a process keeps the library's check between runs (I193): lab, the
// MCP and the tests, in Node, keep it on disk (library-store.ts), so each
// reads it rather than checking the library again; the editor keeps none.
// `lib` and `pins` are what the check was of: the library's code and the
// pins of its own definitions.
// `kind`: what is kept, the library's skeleton (its definitions' types,
// from their pins). Its bodies are typed when asked for (libraryLater),
// each in about 3 ms, and not kept.
export type LibraryCheck = "skeleton";
export interface LibraryStore {
  load(lib: Code, opts: Options, pins: [Id, unknown][], kind: LibraryCheck): Info | undefined;
  save(lib: Code, opts: Options, pins: [Id, unknown][], info: Info, kind: LibraryCheck): void;
}
let libraryStore: LibraryStore | null = null;
// The cache a check uses when it is given none (I193i): `ters` keeps its
// groups on disk, so a program's unchanged groups aren't checked again.
let defaultCache: CheckCache | undefined;
export function cacheChecks(c: CheckCache | undefined) { defaultCache = c; }
// Whether a check with these options keeps its groups for the next.
export const checksKept = (opts?: Options) => !!(opts?.cache ?? defaultCache);
export function keepLibraryChecks(store: LibraryStore | null) { libraryStore = store; underChecks.length = 0; }
let checkingUnder = false;
// On its layer (E253b), the nodes that aren't the layer's are known: the
// program is on the library just when none of them is one of its.
const onLib = (code: Code, lib: Code) => {
  const off = layerOf(code) === lib ? offLayer(code) : undefined;
  if (off) { for (const id of off) if (lib.nodes[id] !== undefined) return false; return true; }
  return holdsAll(code.nodes, lib.nodes);
};
// The library's check as a program sees it (I193): its skeleton, each
// definition's type from its pin, made without typing a body (0.4 s of
// the whole check's 1.7). A node inside a pinned definition's body is typed
// when one is first asked for (a compiler, arith.ts), and only that
// definition's body is (I313, about 3 ms each): checked over the skeleton
// as the palette checks a filling, which gives each node the type the
// whole check would. Its type variables are its own, from BODY_VARS on at
// its place among the library's definitions, where no check over the
// skeleton reaches: the same whatever was asked first, so what is kept
// across runs from them (arith.ts, the library's resolving) reads the same
// in the next run. Its substitution and its nodes' facts join the
// skeleton's, which the checks over it read through to. Asked for all of a
// fact (a scan of every node's type), every body is typed.
const BODY_VARS = 1 << 26, BODY_SPAN = 1 << 15;
// A walk of an expression (expr below): it asks for the type of a part, in a
// scope and a row, and is given it.
type Part = [id: Id, env: Map<Id, Type>, row: Row];
type Walk<T> = Generator<Part, T, Type>;
type Got = { [K in "typeOf" | "opAt" | "solveAt" | "reshape" | "copyOf" | "embedded" | "holes"]-?: NonNullable<Info[K]> } & { answered: Set<Id>; spread: Set<Id> };
class LaterMap<K, V> extends Map<K, V> {
  private base: Map<K, V>;
  private got: Map<K, V>;
  // Whether k is a body's node (and its body typed, so `got` has it).
  private inBody: (k: K) => boolean;
  private every: () => void;
  constructor(base: Map<K, V>, got: Map<K, V>, inBody: (k: K) => boolean, every: () => void) { super(); this.base = base; this.got = got; this.inBody = inBody; this.every = every; }
  override get(k: K) { return this.inBody(k) ? this.got.get(k) : this.base.get(k); }
  override has(k: K) { return this.inBody(k) ? this.got.has(k) : this.base.has(k); }
  override get size() { this.every(); let n = this.got.size; for (const k of this.base.keys()) if (!this.got.has(k)) n++; return n; }
  override set(k: K, v: V): this { this.base.set(k, v); return this; }
  override *entries(): MapIterator<[K, V]> { this.every(); yield* this.got.entries(); for (const e of this.base) if (!this.got.has(e[0])) yield e; }
  override *keys(): MapIterator<K> { for (const [k] of this.entries()) yield k; }
  override *values(): MapIterator<V> { for (const [, v] of this.entries()) yield v; }
  override [Symbol.iterator]() { return this.entries(); }
  override forEach(f: (v: V, k: K, m: Map<K, V>) => void) { for (const [k, v] of this.entries()) f(v, k, this); }
}
class LaterSet<K> extends Set<K> {
  private base: Set<K>;
  private got: Set<K>;
  private inBody: (k: K) => boolean;
  private every: () => void;
  constructor(base: Set<K>, got: Set<K>, inBody: (k: K) => boolean, every: () => void) { super(); this.base = base; this.got = got; this.inBody = inBody; this.every = every; }
  override has(k: K) { return this.inBody(k) ? this.got.has(k) : this.base.has(k); }
  override get size() { this.every(); let n = this.got.size; for (const k of this.base) if (!this.got.has(k)) n++; return n; }
  override add(k: K): this { this.base.add(k); return this; }
  override *values(): SetIterator<K> { this.every(); yield* this.got; for (const k of this.base) if (!this.got.has(k)) yield k; }
  override keys() { return this.values(); }
  override *entries(): SetIterator<[K, K]> { for (const k of this.values()) yield [k, k]; }
  override [Symbol.iterator]() { return this.values(); }
  override forEach(f: (v: K, k: K, s: Set<K>) => void) { for (const k of this.values()) f(k, k, this); }
}
// What a set of the program's holds, through the checks it is layered on,
// without the library's (whose bodies may not be typed).
function* programs<K>(s: ReadonlySet<K>): Generator<K> {
  for (; s instanceof OverSet; s = s.below) yield* s.own();
  if (!(s instanceof LaterSet)) yield* s;
}
// The code each library check is of: the library, or its copy with its
// uses filled (ports.ts fillOnce).
const checkedCode = new WeakMap<Info, Code>();
export const codeChecked = (layer: Info): Code | undefined => checkedCode.get(layer);
// The bodies a library check has typed (for the tests, and the editor's
// first look backwards).
const typedOf = new WeakMap<Info, ReadonlySet<Id>>();
export const typedBodies = (layer: Info): ReadonlySet<Id> => typedOf.get(layer) ?? new Set();
export const bodiesTyped = (layer: Info) => typedBodies(layer).size > 0;
// What the library's bodies' checks found of their variables, all of them
// (bodyFacts, once every body is typed), and joined into a check of the
// library that may not have typed them (joinBodyFacts): arith.ts keeps the
// library's resolving across runs, its types naming those variables.
export type BodyFacts = Pick<Subst, "types" | "rows" | "plain" | "numbers" | "arith" | "fractional" | "whole" | "decimal" | "literal" | "needs" | "noWorld" | "subs" | "effectsAt">;
const facts = new WeakMap<Info, { of: () => BodyFacts; join: (f: BodyFacts) => void }>();
export const bodyFacts = (layer: Info): BodyFacts | undefined => facts.get(layer)?.of();
export function joinBodyFacts(layer: Info, f: BodyFacts) { facts.get(layer)?.join(f); }
// The library's checks made again (or read back) from the next check on.
export function forgetLibraryChecks() { underChecks.length = 0; }
// `bodies`: the definitions whose bodies the skeleton didn't type, the
// pinned ones. `check`: one's typed over `from`, its variables from
// firstVar on.
function libraryLater(lib: Code, skeleton: Info, bodies: (d: Id) => boolean, check: (from: Info, d: Id, firstVar: number) => Info): Info {
  skeleton.subst.joinable = true;
  // Each body's check scans the library as the last did.
  scanOnce(lib);
  // Each is checked over the skeleton as it was made, its definitions'
  // schemes the pins', whichever bodies were typed before.
  const from: Info = { ...skeleton, schemes: new Map(skeleton.schemes) };
  // Each body's node, by its definition.
  let defOf: Map<Id, Id> | undefined;
  const ofDef = () => {
    const m = new Map<Id, Id>();
    for (const d of lib.defs) if (bodies(d)) for (const id of subtree(lib, d)) if (id !== d) m.set(id, d);
    return m;
  };
  let all: Id[] | undefined;
  const pinned = () => (all ??= lib.defs.filter(bodies));
  let place: Map<Id, number> | undefined;
  const typed = new Set<Id>();
  const got: Got = { typeOf: new Map(), opAt: new Map(), solveAt: new Map(), reshape: new Map(), copyOf: new Map(), embedded: new Map(), holes: new Map(), answered: new Set(), spread: new Set() };
  const maps = ["typeOf", "opAt", "solveAt", "reshape", "copyOf", "embedded", "holes"] as const;
  const type = (d: Id) => {
    if (typed.has(d)) return;
    typed.add(d);
    const first = BODY_VARS + (place ??= new Map(lib.defs.map((d, i) => [d, i]))).get(d)! * BODY_SPAN;
    const part = check(from, d, first);
    if (part.subst.next > first + BODY_SPAN) throw new Error(`${d}'s body took ${part.subst.next - first} type variables, more than the ${BODY_SPAN} each library body has (infer.ts BODY_SPAN)`);
    // Its scheme stands for the pin from now on, the same type, so the
    // body's variables are its scheme's.
    const sc = part.schemes.get(d);
    if (sc) { skeleton.schemes.set(d, sc); skeleton.typeOf.set(d, sc.type); }
    for (const id of subtree(lib, d)) {
      if (id === d) continue;
      for (const k of maps) { const v = part[k]?.get(id); if (v !== undefined) (got[k] as Map<Id, unknown>).set(id, v); }
      if (part.answered?.has(id)) got.answered.add(id);
      if (part.spread?.has(id)) got.spread.add(id);
    }
    // The last body typed, no join comes after.
    skeleton.subst.join(part.subst, typed.size === pinned().length);
    joined.join(part.subst, false);
  };
  // Every body's substitution together, as kept with what was worked out
  // from them (arith.ts, the library's resolving across runs), and joined
  // back in a run that hasn't typed them: the kept types name their
  // variables.
  const joined = new Subst();
  // (A program's own node, or a definition's, is in no body: said without
  // finding every body's nodes, 40 ms of a cold `ters check`.)
  const inBody = (k: Id) => { const n = lib.nodes[k]; if (!n || n.kind === "def") return false; const d = (defOf ??= ofDef()).get(k); if (d === undefined) return false; type(d); return true; };
  const every = () => { for (const d of pinned()) type(d); };
  const map = <V,>(base: Map<Id, V> | undefined, k: (typeof maps)[number]) => new LaterMap<Id, V>(base ?? new Map(), got[k] as Map<Id, V>, inBody, every);
  const set = (base: Set<Id> | undefined, k: "answered" | "spread") => new LaterSet<Id>(base ?? new Set(), got[k], inBody, every);
  const later: Info = {
    ...skeleton,
    typeOf: map(skeleton.typeOf, "typeOf"),
    opAt: map(skeleton.opAt, "opAt"),
    solveAt: map(skeleton.solveAt, "solveAt"),
    reshape: map(skeleton.reshape, "reshape"),
    copyOf: map(skeleton.copyOf, "copyOf"),
    embedded: map(skeleton.embedded, "embedded"),
    holes: map(skeleton.holes, "holes"),
    answered: set(skeleton.answered, "answered"),
    spread: set(skeleton.spread, "spread"),
  };
  typedOf.set(later, typed);
  facts.set(later, {
    of: () => ({ types: joined.types, rows: joined.rows, plain: joined.plain, numbers: joined.numbers, arith: joined.arith, fractional: joined.fractional, whole: joined.whole, decimal: joined.decimal, literal: joined.literal, needs: joined.needs, noWorld: joined.noWorld, subs: joined.subs, effectsAt: joined.effectsAt }),
    join: (f) => { if (typed.size < pinned().length) skeleton.subst.join(Object.assign(new Subst(), f), false); },
  });
  return later;
}
function under(code: Code, opts: Options): { info: Info; only: Set<Id> } | null {
  if (!underAll || checkingUnder) return null;
  const all = underAll, lib = onLib(code, all.code) ? all.code : (typeof all.also === "function" ? (all.also = all.also()) : all.also).find((c) => onLib(code, c));
  if (!lib) return null;
  const libDefs = new Set(lib.defs);
  const only = new Set(code.defs.filter((d) => !libDefs.has(d)));
  if (!only.size || code.defs.length !== libDefs.size + only.size) return null;
  // The library's check reads only the pins of its own definitions: a
  // program's pins of its own (a type the editor holds while a hole is
  // filled) don't make another (T14).
  const libPins = (a: Options) => (a.pins ? Object.entries(a.pins).filter(([d]) => libDefs.has(d)) : []);
  const mine = libPins(opts);
  const samePins = (a: Options) => { if (a.pins === opts.pins) return true; const p = libPins(a); return p.length === mine.length && p.every(([d, x], i) => mine[i][0] === d && mine[i][1] === x); };
  // So are its insiders: those of a program's own (a representation's
  // definitions library-reps.ts made for it, new ids each run) don't make
  // another check, nor one kept on disk that no later run finds (swarm's
  // whole library checked each compile, 1.5 s).
  const libInsiders = (a: Options) => (a.insiders ? [...a.insiders].filter((d) => libDefs.has(d)).sort() : undefined);
  const insiders = libInsiders(opts), insidersText = JSON.stringify(insiders);
  const sameInsiders = (a: Options) => a.insiders === opts.insiders || JSON.stringify(libInsiders(a)) === insidersText;
  const same = (a: Options) => a.hidden === opts.hidden && sameInsiders(a) && a.library === opts.library && samePins(a);
  let kept = underChecks.find((c) => c.lib === lib && same(c.opts));
  if (!kept) {
    const names = underAll.names;
    // A program's `ends` are its own definitions: none of the library's;
    // and the library's units are checked as the library's.
    const { ends: _, units: __, ...rest } = opts;
    const libOpts: Options = insiders ? { ...rest, insiders } : opts.ends || opts.units === false ? rest : opts;
    const checking = (f: () => Info) => { checkingUnder = true; try { return f(); } finally { checkingUnder = false; } };
    const skeleton = (): Info => {
      const stored = libraryStore?.load(lib, libOpts, mine, "skeleton");
      if (stored) return stored;
      const info = checking(() => infer(lib, names, undefined, { ...libOpts, bodiesLater: true }));
      if (!info.errors.length) libraryStore?.save(lib, libOpts, mine, info, "skeleton");
      return info;
    };
    const sk = skeleton();
    const bodies = (d: Id) => !!libOpts.pins?.[d];
    kept = { lib, opts, info: libraryLater(lib, sk, bodies, (from, d, firstVar) => checking(() => infer(lib, names, { from, only: new Set([d]) }, { ...libOpts, firstVar }))) };
    checkedCode.set(kept.info, lib);
    // A few kept, the latest first: a caller that makes its options anew
    // each time would otherwise keep a library check for each.
    underChecks.unshift(kept);
    if (underChecks.length > 4) underChecks.pop();
  }
  return kept.info.errors.length ? null : { info: kept.info, only };
}

// `layer`: from is a check of other definitions under this program (the
// library's, L216), which this check reads through to rather than copies:
// its substitution, and each node's type.
// Types whose literals are the natural numbers, 0, 1, 2 and on: the
// library's Nat (library.ts adds it, L249b), so a check refuses `-1` or
// `0.5` there.
export const WHOLE_LITERALS = new Set<Id>();

// A pinned definition keeps its pin's units (L252e) as it keeps its type:
// an edit that changes them is an error at the definition, and its
// callers see the pin's (units.ts). In a program with no unit of its own
// too: the pin is what its callers elsewhere were promised.
function pinnedUnits(code: Code, names: Names, schemes: Map<Id, Scheme>, pins: Pins | undefined, only?: Set<Id>): { id: Id; message: string }[] {
  const out: { id: Id; message: string }[] = [];
  if (!pins) return out;
  for (const d of code.defs) {
    const pu = pins[d]?.units, sc = schemes.get(d);
    if (!pu || !sc || isPublished(d) || (only && !only.has(d)) || !code.nodes[d]) continue;
    const now = pinUnitsBroken(code, d, pu);
    if (now) out.push({ id: d, message: `${names[d] ?? d} is pinned to ${showWithPinUnits(sc, pu, names)}, and this makes it ${showWithPinUnits(sc, now, names)}` });
  }
  return out;
}

export function infer(code: Code, names: Names = {}, reuse?: { from: Info; only: Set<Id>; units?: UnitsBefore; noUnits?: boolean; layer?: boolean }, opts: Options = {}, way: { whole?: boolean; loops?: Set<Id> } = {}): Info {
  // A program on the library's layer (load.ts base, L217): the check's
  // scans of every node (uses, calls, number literals, each node's parent)
  // read the library's, made once per process, and look only at the
  // program's own nodes (E253: 40 ms of a one-literal edit's 120 ms in
  // Constructions scanned its 32,000 nodes).
  if (layerOf(code) && !derived.has(code)) return scanningOnLayer(code, () => infer(code, names, reuse, opts, way));
  if (!reuse) { const u = under(code, opts); if (u) return infer(code, names, { from: u.info, only: u.only, layer: true }, opts, { ...way, whole: true }); }
  // A solve that one of its relation's directions answers is checked as a
  // solve of that direction (directions.ts, POLAR.md).
  code = useDirections(code);
  // gradient(f)(p): p's type, for gradient(f) (smoothGradient, below).
  const at = new Map<Id, Type>();
  const layer = reuse?.layer ? reuse.from : null;
  const s = layer ? layer.subst.trial() : new Subst();
  // What the layer under asked is answered already. (Its row containments
  // stay: showing its types reads them.)
  if (layer) s.wanted = [];
  else if (opts.firstVar) s.next = opts.firstVar;
  else if (reuse) s.next = reuse.from.subst.next;
  // An input whose type has settled to Int: a counter written with untyped
  // literals counts towards its bound (I199, counting.ts).
  const settledInt = (param: Id) => { const t = info.typeOf.get(param); if (!t) return false; const r = s.resolve(t); return r.t === "con" && r.id === INT; };
  // A filling tried by the palette adds no types, so their parts' owners
  // are the earlier check's.
  const owner = reuse && ![...reuse.only].some((d) => (code.nodes[(code.nodes[d] as NodeOf<"def">)?.body ?? ""] as Node | undefined)?.kind === "typedef") ? reuse.from.owner : ownerOfTypeParts(code);
  const insiders = opts.insiders ? new Set(opts.insiders) : null;
  const library = opts.library ? new Set(opts.library) : null;
  const ends = new Set(opts.ends ?? []);
  // Whether a type's private cases are the library's to build.
  const libraryType = (def: Id) => !library || library.has(def);
  const info: Info = { typeOf: new Map(), schemes: new Map(), errors: [], holes: new Map(), divergent: new Set(), subst: s, owner, hidden: new Set(opts.hidden ?? []), options: opts, implementations: new Map(), opAt: new Map(), answered: new Set(), spread: new Set(), reshape: new Map() };
  // The operations answered later, found once a check: laterOps counts
  // every node to see that its kept answer is this program's (L266: 135 ms
  // of machine's checks, asked at every handler's every case).
  let laterHere: Set<Id> | undefined;
  if (layer) {
    info.layer = layer;
    info.typeOf = new OverMap(layer.typeOf);
    info.opAt = new OverMap(layer.opAt ?? new Map());
    info.answered = new OverSet(layer.answered ?? new Set());
    info.spread = new OverSet(layer.spread ?? new Set());
    info.reshape = new OverMap(layer.reshape ?? new Map());
    if (layer.solveAt) info.solveAt = new OverMap(layer.solveAt);
    // What the layer said of the nodes of a definition checked again is
    // said again by this check, or isn't: a division whose divisor was a
    // 0 and now isn't is no longer answered by its inputs.
    if (reuse) for (const d of reuse.only) for (const id of subtree(code, d)) { info.answered.delete(id); info.spread.delete(id); info.opAt.delete(id); info.reshape.delete(id); info.solveAt?.delete(id); }
  }
  const err = (id: Id, message: string, missing?: Problem["missing"]) => info.errors.push(missing ? { id, message, missing } : { id, message });
  // An error that leans on other definitions being right (a relation that
  // can't be run some way, a Choice one of them leaves open): where one of
  // those has an error of its own, this says nothing more, and is left out
  // (I2069: a wrong word in physics' polar also said its two rotations
  // couldn't be run, and that polar's results couldn't be found).
  // `deep`: or anything those call has one.
  const leaning = new Map<Problem, { on: Id[]; deep: boolean }>();
  const errOn = (on: Id[], id: Id, message: string, deep = true) => { err(id, message); leaning.set(info.errors.at(-1)!, { on, deep }); };
  // The world reached while a Choice is open is said of the definition
  // that does it, and was said again of each that calls it, on up to main
  // (I2071: a print put in rain's shadow gave five). Only the ones that
  // call no other with that error are said.
  const acts = new Set<Problem>();
  const acting = (say: () => void) => { const n = info.errors.length; say(); for (const e of info.errors.slice(n)) acts.add(e); };
  const dropCallers = () => {
    const at = new Set([...acts].map((e) => e.id).filter((id) => code.nodes[id]?.kind === "def"));
    if (!at.size || acts.size < 2) return;
    const calls = (id: Id) => [...subtree(code, id)].flatMap((x) => { const r = code.nodes[x]; return r?.kind === "ref" && at.has(r.target) && r.target !== id ? [r.target] : []; });
    const next = new Map([...at].map((d) => [d, calls(d)]));
    const reaches = (from: Id, to: Id) => { const seen = new Set<Id>(), go = (d: Id): boolean => d === to || (!seen.has(d) && (seen.add(d), next.get(d)!.some(go))); return next.get(from)!.some(go); };
    // Of definitions that call each other, the first is said.
    const order = [...at];
    const said = (d: Id) => next.get(d)!.every((o) => reaches(o, d) && order.indexOf(d) < order.indexOf(o));
    info.errors = info.errors.filter((e) => !acts.has(e) || (at.has(e.id) ? said(e.id) : !calls(e.id).length));
  };
  const dropLeaning = () => {
    const bare = new Set(info.errors.filter((e) => !leaning.has(e) && !unitErrors.has(e)).map((e) => e.id));
    if (!leaning.size || !bare.size) return;
    const seen = new Map<Id, boolean>();
    const broken = (d: Id, deep: boolean): boolean => {
      const n = code.nodes[d];
      if (!n) return true;
      if (n.kind !== "def" || library?.has(d)) return false;
      const k = `${d}|${deep}`;
      if (!seen.has(k)) {
        seen.set(k, false);
        const ids = [...subtree(code, d)];
        seen.set(k, ids.some((id) => bare.has(id)) || (deep && ids.some((id) => { const r = code.nodes[id]; return r?.kind === "ref" && r.target !== d && code.nodes[r.target]?.kind === "def" && broken(r.target, true); })));
      }
      return seen.get(k)!;
    };
    info.errors = info.errors.filter((e) => { const l = leaning.get(e); return !l || !l.on.some((d) => broken(d, l.deep)); });
  };
  const unitErrors = new Set<Problem>();
  // Where a name's uses disagree, the first one read fixed its type, and
  // each of the others was said to be wrong: one wrong word gave up to 13
  // errors, none of them on the word (I2070). Where the uses said to be
  // wrong all want one type and outnumber the ones that fit, those that
  // fit are the odd ones: each is said, and the others aren't. What the
  // callers of a definition give an input is its uses too. Helium's
  // heuristics (Heeren, Hage and Swierstra 2003) weigh uses like this.
  type Use1 = { at: Id; callee: string; type: Type; to?: Id };
  type Clash = { e: Problem; want: Type; got: Type };
  const fits = new Map<Id, Use1[]>(), clashes = new Map<Id, Clash[]>(), givers = new Map<Id, Clash[]>();
  const inputs = new Map<Id, Id>();
  const added = <V>(m: Map<Id, V[]>, k: Id, v: V) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
  // The input of a definition that an argument is given to.
  const inputOf = (call: Call, arg: Id): Id | undefined => {
    const f = code.nodes[call.fn], d = f?.kind === "ref" ? code.nodes[f.target] : undefined, body = d?.kind === "def" && d.body ? code.nodes[d.body] : undefined;
    if (!d || library?.has(d.id) || body?.kind !== "lambda" || body.params.length !== call.args.length) return undefined;
    const b = body.params[call.args.indexOf(arg)];
    inputs.set(b, d.id);
    return b;
  };
  const clash = (call: Call, arg: Id, callee: string, want: Type, got: Type, more = "") => {
    const [w, g] = showApart(want, got);
    err(arg, `${callee} needs ${w} here, got ${g}${more}`);
    const c = { e: info.errors.at(-1)!, want, got }, a = code.nodes[arg], to = inputOf(call, arg);
    if (a?.kind === "ref" && code.nodes[a.target]?.kind === "binder") added(clashes, a.target, c);
    if (to) added(givers, to, c);
    // What a function written here is given by what runs it is a use of
    // its input too: keep gives it an Edge, and two of its three uses want
    // an Edge (I2075).
    const wf = s.resolve(want), gf = s.resolve(got);
    if (a?.kind === "lambda" && wf.t === "fn" && gf.t === "fn" && wf.params.length === a.params.length && gf.params.length === a.params.length)
      a.params.forEach((b, k) => { const x = s.resolve(wf.params[k]), y = s.resolve(gf.params[k]); if (x.t === "con" && y.t === "con" && x.id !== y.id) added(clashes, b, { e: c.e, want: x, got: y }); });
  };
  const oddOnesOut = () => {
    const head = (t: Type) => { const r = s.resolve(t); return r.t === "con" ? r.id : null; };
    const gone = new Set<Problem>(), fitting = (b: Id) => { const wrong = new Set((clashes.get(b) ?? []).map((c) => c.e.id)); return (fits.get(b) ?? []).filter((f) => !wrong.has(f.at)); };
    const say = (b: Id, real: Type, leave: Clash[], where: string) => {
      for (const c of leave) gone.add(c.e);
      for (const f of fitting(b)) {
        const [n, w] = showApart(f.type, real);
        err(f.at, `${f.callee} needs ${n} here, and ${nm(b)} is ${w} ${where}`);
        if (f.to) added(givers, f.to, { e: info.errors.at(-1)!, want: f.type, got: real });
      }
    };
    const uses = (n: number) => `in its ${n === 1 ? "other use" : `${n} other uses`}`;
    // By a name's own uses first.
    for (const [b, cs] of clashes) {
      const want = head(cs[0].want), n = fitting(b).length;
      if (want && n && cs.length > n && cs.every((c) => head(c.want) === want)) say(b, cs[0].want, [...cs, ...(givers.get(b) ?? []).filter((c) => head(c.got) === want)], uses(cs.length));
    }
    // Then with what callers give. A caller whose own name is used in two
    // ways, here and somewhere else, gives what the other use wants.
    const open = new Map<Id, Clash[]>();
    for (const [b, cs] of clashes) if (!gone.has(cs[0].e)) for (const f of fitting(b)) if (f.to && f.to !== b) added(open, f.to, { ...cs[0], got: cs[0].want });
    let calls: Map<Id, number> | undefined;
    for (const b of [...givers.keys()]) {
      const own = (clashes.get(b) ?? []).filter((c) => !gone.has(c.e)), direct = (givers.get(b) ?? []).filter((c) => !gone.has(c.e));
      // One caller against the definition is that caller's mistake.
      if (!direct.length || (!own.length && direct.length < 2)) continue;
      const from = [...direct, ...(open.get(b) ?? []).filter((c) => !gone.has(c.e))];
      const n = fitting(b).length, real = own[0]?.want ?? from[0]?.got, type = real && head(real);
      if (!type || !n || own.some((c) => head(c.want) !== type) || from.some((c) => head(c.got) !== type)) continue;
      if (!calls) {
        calls = new Map();
        for (const d of code.defs) if (!library?.has(d)) for (const id of subtree(code, d)) { const c = code.nodes[id], f = c && isCall(c) ? code.nodes[c.fn] : undefined; if (f?.kind === "ref") calls.set(f.target, (calls.get(f.target) ?? 0) + 1); }
      }
      const d = inputs.get(b)!, right = Math.max(0, (calls.get(d) ?? 0) - from.length);
      if (own.length + from.length > n + right) say(b, real, [...own, ...from], own.length ? uses(own.length) : `where ${nm(d)} is called`);
    }
    if (gone.size) info.errors = info.errors.filter((e) => !gone.has(e));
  };
  // A named handler's effect in a row is the effect tagged with the name's
  // binder (L213b): "E@b", shown as "E source".
  const nm = (id: Id): string => { const at = id.indexOf("@"); return at > 0 && !names[id] ? `${names[id.slice(0, at)] ?? id.slice(0, at)} ${names[id.slice(at + 1)] ?? "named"}` : names[id] ?? id; };
  // The handlers' names (L213b): each binder's effect, read off the
  // program before anything is checked, so a use checked before its
  // handler is known for what it is.
  const handlerNames = new Map<Id, Id>();
  const NAME_TYPE: Type = { t: "con", id: "std.handler name", args: [] };
  const show = (t: Type) => showT(s.zonk(t), names);
  // Two types that print alike, told apart by whose they are (I465:
  // "emit needs Event here, got Event", std's Event and the program's).
  const showApart = (a: Type, b: Type): [string, string] => {
    const x = show(a), y = show(b);
    if (x !== y) return [x, y];
    const head = (t: Type) => { const r = s.resolve(t); return r.t === "con" ? r.id : null; };
    const ha = head(a), hb = head(b);
    if (!ha || !hb || ha === hb) return [x, y];
    const whose = (id: Id) => (id.startsWith("std.") || library?.has(id) ? "the library's" : "this program's");
    return whose(ha) === whose(hb) ? [x, y] : [`${whose(ha)} ${x}`, `${whose(hb)} ${y}`];
  };
  // A use with no body (L211c) gives its produced ports, the ones not
  // given, as one value: the port alone, or their tuple in port order.
  // Each port's type is found where a binder's is; with no binder it is
  // kept here by port.
  const producedTypes = new Map<Id, Map<string, Type>>();
  const produced = (n: Use): string[] => answerKeys(code, n);
  // The ports a use names for its answers: its binders', or with no body
  // the ones it produces.
  const answerPorts = (n: Use): [string, Id | undefined][] => (n.body === undefined ? produced(n).map((k) => [k, undefined]) : Object.entries(bindsOf(n)));
  const setPort = (n: Use, k: string, b: Id | undefined, t: Type, inner: Map<Id, Type>) => {
    if (b === undefined) { let m = producedTypes.get(n.id); if (!m) producedTypes.set(n.id, (m = new Map())); m.set(k, t); return; }
    inner.set(b, t); info.typeOf.set(b, t);
  };
  function* useResult(n: Use, inner: Map<Id, Type>, row: Row): Walk<Type> {
    if (n.body !== undefined) return yield [n.body, inner, row];
    const ks = produced(n), m = producedTypes.get(n.id);
    const parts = ks.map((k) => m?.get(k) ?? s.fresh());
    if (!parts.length) { err(n.id, `this use of ${nm(useTarget(code.nodes, n))} gives every port, so it produces nothing`); return s.fresh(); }
    if (parts.length === 1) return parts[0];
    if (parts.length > TUPLE_MAX) { err(n.id, `this use of ${nm(useTarget(code.nodes, n))} produces ${parts.length} ports, more than a tuple holds (${TUPLE_MAX})`); return s.fresh(); }
    return { t: "con", id: tupleType(parts.length), args: parts };
  }

  // The modes of this program, made when a call first needs them.
  let modes: ReturnType<typeof analyzer> | undefined;
  let signs: ReturnType<typeof signAnalysis> | undefined;
  const builtinSearches = new Map<Id, boolean>();
  // Whether a definition, builtin or operation a call names may give no answer.
  const searches = (f: Id): boolean => {
    const sc = info.schemes.get(f);
    if (sc) return sc.type.t === "fn" && (s.resolveRow(sc.type.eff).effs.includes(CHOICE) || !!sc.effectsAt?.length);
    const k = code.nodes[f]?.kind;
    if (k === "def") return true;
    // An interface's operation searches when its type says it
    // may (Reading's read number has no answer at "x": I473); a
    // data type's field is read, and a case is built.
    if (k === "field") { const ty = code.nodes[(code.nodes[f] as NodeOf<"field">).type]; return ty?.kind === "tfun" && !!ty.effects?.includes(CHOICE); }
    if (k === "variant") return false;
    // A builtin's own type says it, read once, on a Subst of its
    // own: cloning the program's for it cost seconds (C67e).
    if (!builtinSearches.has(f)) { const sig = SIGS[f]?.(new Subst()); builtinSearches.set(f, !sig || (sig.t === "fn" && sig.eff.effs.includes(CHOICE))); }
    return builtinSearches.get(f)!;
  };
  // Whether a call always has an answer by its inputs' signs: a partial
  // builtin's, or a definition's whose only Choice is one's (L125b). The
  // callees must be checked already.
  const askSigns = (id: Id): SignsSaid => {
    const g = (signs ??= signAnalysis(code)), f = code.nodes[(code.nodes[id] as NodeOf<"call">).fn], met = new Map<Id, boolean>();
    const { result, read } = g.reading(() => (f?.kind === "ref" && PARTIAL[f.target] ? g.answered(id) : g.totalCall(id, (d) => { const yes = searches(d); met.set(d, yes); return yes; })));
    return { always: result, read: read ?? new Set(), searches: met };
  };
  const always = (id: Id): boolean => { const said = askSigns(id); if (said.read.size) (info.bySigns ??= new Map()).set(id, said); return said.always; };
  let parentOf: ((id: Id) => Id | undefined) | undefined;
  // Solves waiting on their givens' types (L38), and whether one turned out
  // to be in whole numbers, so the program is checked again with it so.
  const waiting: { solve: Id; givens: [Id, Type][] }[] = [];
  let again = false;
  // Where a definition's open Choice comes from (I518): the first call in
  // its body, outside first, all, count and optional, of a function whose
  // own type says it may have no answer; through the program's own
  // definitions to the call that opens it: ["caesar", "shift",
  // "character code"].
  // `seen` holds the definitions it went through after.
  const choiceFrom = (d: Id, seen = new Set<Id>()): string[] => {
    const def = code.nodes[d];
    if (def?.kind !== "def" || !def.body || seen.has(d) || seen.size > 8) return [];
    seen.add(d);
    const opens = (target: Id, at?: Id): boolean => {
      const n = code.nodes[target];
      // I914: a division's Choice waits for its number type (I415), so a
      // program's own definition dividing by an input has it only at a
      // call that settles that type: the type there, own definitions only
      // (a row there is the caller's too), the deepest call first.
      const t = at ? (n?.kind === "def" && !target.startsWith("std.") && !library?.has(target) ? info.typeOf.get(at) : undefined) : n?.kind === "def" ? info.schemes.get(target)?.type : n?.kind === "builtin" && SIGS[target] ? SIGS[target](s) : undefined;
      const r = t && s.resolve(t);
      return r?.t === "fn" && s.resolveRow(r.eff).effs.includes(CHOICE);
    };
    const find = (id: Id, loose = false): string[] | null => {
      const n = code.nodes[id];
      if (!n) return null;
      const f = isCall(n) ? code.nodes[n.fn] : undefined;
      if (f?.kind === "ref" && SEARCHES.has(f.target)) return null;
      // (Not one the sign rules answered: sqrt of a sum of squares has its
      // answer, and the divide by it after is what opens the Choice, I929.)
      const here = () => f?.kind === "ref" && isCall(n) && !info.answered?.has(id) && opens(f.target, loose ? n.fn : undefined) ? [nm(f.target), ...(f.target.startsWith("std.") || library?.has(f.target) ? [] : choiceFrom(f.target, seen))] : null;
      if (!loose) { const h = here(); if (h) return h; }
      // One handed over as a value (map(xs, shift)) is called in there.
      if (!loose && n.kind === "ref" && opens(n.target)) return [nm(n.target), ...(n.target.startsWith("std.") || library?.has(n.target) ? [] : choiceFrom(n.target, seen))];
      for (const c of children(n)) {
        // (A call's own name is the call, judged above.)
        if (f?.kind === "ref" && isCall(n) && c === n.fn) continue;
        const r = find(c, loose);
        if (r) return r;
      }
      return loose ? here() : null;
    };
    // A function's definition: its body, under its parameters.
    const top = code.nodes[def.body];
    const body = top?.kind === "lambda" ? top.body : def.body;
    return find(body) ?? find(body, true) ?? divides(body) ?? [];
  };
  // A division the sign rules didn't answer, when no call names the Choice
  // (I930): a divide at a number type the call settles waits for it, so
  // ground(x, z) = sum(map(hills, (h) => … / (h.width * h.width))) said
  // only "ground may have no answer"; now "a divide by h.width * h.width".
  const OPS: Record<Id, string> = { [B.add]: "+", [B.sub]: "-", [B.mul]: "*", [B.div]: "/", [DIVIDE]: "/", [ARITH.add]: "+", [ARITH.sub]: "-", [ARITH.mul]: "*" };
  const written = (id: Id, depth = 0): string | null => {
    const n = code.nodes[id];
    if (!n || depth > 3) return null;
    if (n.kind === "lit") return typeof n.value === "number" ? (n.digits ?? String(n.value)) : null;
    if (n.kind === "ref") return names[n.target] ? nm(n.target) : null;
    if (!isCall(n) || !n.args) return null;
    const f = code.nodes[n.fn], t = f?.kind === "ref" ? f.target : undefined;
    if (!t) return null;
    const parts = n.args.map((a) => written(a, depth + 1));
    if (parts.some((x) => x === null)) return null;
    if (code.nodes[t]?.kind === "field" && parts.length === 1) return `${parts[0]}.${nm(t)}`;
    const inner = (a: Id, x: string) => { const c = code.nodes[a], g = c && isCall(c) && code.nodes[c.fn]; return g && g.kind === "ref" && OPS[g.target] ? `(${x})` : x; };
    if (OPS[t] && parts.length === 2) return `${inner(n.args[0], parts[0]!)} ${OPS[t]} ${inner(n.args[1], parts[1]!)}`;
    return names[t] ? `${nm(t)}(${parts.join(", ")})` : null;
  };
  const divides = (id: Id): string[] | null => {
    const n = code.nodes[id];
    if (!n) return null;
    const f = isCall(n) ? code.nodes[n.fn] : undefined;
    if (f?.kind === "ref" && SEARCHES.has(f.target)) return null;
    if (f?.kind === "ref" && (f.target === B.div || f.target === DIVIDE) && n.kind === "call" && n.args?.length === 2 && !info.answered?.has(id)) {
      const by = written(n.args[1]);
      return [by ? `a divide by ${by}` : "a divide"];
    }
    for (const c of children(n)) { const r = divides(c); if (r) return r; }
    return null;
  };
  const effName = (e: EffectError) => e.effects.map(nm).join(", ");
  const worldMessage = (what: string, e: EffectError) => `${what} does ${effName(e)} while a Choice is open, so it would act on paths that are later abandoned: handle the Choice first (first, all, count or optional) and act on its result`;
  const worldOrEffect = (e: EffectError) => (e instanceof WorldError ? worldMessage("this", e) : `this performs ${effName(e)}, which nothing here handles`);
  // Rows contained in others (Subst.subs): each one's effects added to the
  // other's, until nothing changes. A row still open is left for later; a
  // closed one that can't take an effect, or a search's that can't take the
  // world, is an error at the call it came from.
  function settle() {
    for (let changed = true; changed; ) {
      changed = usesDo();
      for (const c of s.subs) {
        const from = s.resolveRow(c.from), to = s.resolveRow(c.to);
        // An effect in both is the same effect, its arguments equal: State
        // (List Int) inside a first's body is the State (List a) of the
        // with state around it (I822). One added takes its arguments along.
        for (const e of from.effs) {
          const x = from.args?.[e], y = to.args?.[e];
          if (x && y) x.forEach((t, i) => y[i] && unifyAt(c.at ?? current[0], y[i], t, `what ${nm(e)} holds`));
        }
        const missing = from.effs.filter((e) => !to.effs.includes(e));
        if (!missing.length) continue;
        changed = true;
        const args = missing.filter((e) => from.args?.[e]);
        try {
          if (to.tail === null) throw new EffectError(missing);
          s.unifyRow(to, { effs: missing, tail: s.next++, ...(args.length ? { args: Object.fromEntries(args.map((e) => [e, from.args![e]])) } : {}) });
        } catch (e) {
          if (!(e instanceof EffectError)) throw e;
          err(c.at ?? current[0], worldOrEffect(e));
          c.from = { effs: [], tail: null };
        }
      }
    }
  }

  // An interface's operation that may do something (Ordered's < may not
  // finish, L88): what its field's type says an implementation may do.
  const mayDo = (iface: Id, field: number): Id[] => {
    const td = typedefOf(iface), v = td && code.nodes[td.variants[0]] as NodeOf<"variant"> | undefined;
    const f = v && code.nodes[v.fields[field]] as NodeOf<"field"> | undefined, ty = f && code.nodes[f.type];
    return ty?.kind === "tfun" ? ty.effects ?? [] : [];
  };
  // A use of one: its row gets what the implementation at its type does,
  // once that type is known (Subst.effectsAt). The type is the operation's
  // first input's.
  const usedAt = (iface: Id, fieldId: Id, t: Type, at: Id): Type => {
    const td = typedefOf(iface), field = td ? (code.nodes[td.variants[0]] as NodeOf<"variant">).fields.indexOf(fieldId) : -1;
    const r = s.resolve(t);
    if (field < 0 || r.t !== "fn" || !r.params.length || !mayDo(iface, field).length) return t;
    const row = s.freshRow();
    s.effectsAt.push({ t: r.params[0], iface, field, row, at });
    return { ...r, eff: row };
  };
  // Implementations whose operations are builtins, by key: found before
  // the program's implementations are (implementations(), at the end).
  let byBuiltin: Map<string, Id> | undefined;
  const builtinImplementations = () => {
    if (byBuiltin) return byBuiltin;
    byBuiltin = new Map();
    for (const d of code.defs) {
      const body = code.nodes[(code.nodes[d] as NodeOf<"def"> | undefined)?.body ?? ""];
      const fn = isCall(body) ? code.nodes[body.fn] : null, v = fn?.kind === "ref" ? code.nodes[fn.target] : null;
      if (v?.kind !== "variant" || !typedefOf(owner.get(v.id) ?? "")?.interface) continue;
      const a = code.nodes[(body as Call).args[0]];
      if (a?.kind !== "ref" || !SIGS[a.target] || code.nodes[a.target]?.kind !== "builtin") continue;
      const t = SIGS[a.target](new Subst());
      const at = t.t === "fn" ? t.params[0] : undefined;
      if (at && !freeVars(at, s).vars.size) byBuiltin.set(implementationKey(owner.get(v.id)!, at), d);
    }
    return byBuiltin;
  };
  // What the implementation of iface at t does in its operation `field`:
  // its builtin's or definition's own effects, else what the interface
  // lets it do. Undefined while it isn't known yet; at the end (`last`),
  // none (a type with no implementation is an error of its own).
  const doneBy = (iface: Id, field: number, t: Type, last: boolean): Id[] | undefined => {
    if (t.t === "con" && t.id.startsWith("pin.")) return [];
    // A packed value's operation does what the interface lets it (L256).
    if (t.t === "con" && packs(code, t.id, iface)) return mayDo(iface, field);
    const key = implementationKey(iface, t);
    const d = info.implementations!.get(key) ?? layer?.implementations?.get(key) ?? builtinImplementations().get(key)
      ?? (t.t === "con" ? info.implementations!.get(genericKey(iface, t.id)) ?? layer?.implementations?.get(genericKey(iface, t.id)) : undefined);
    if (!d) return last ? [] : undefined;
    const body = code.nodes[(code.nodes[d] as NodeOf<"def">).body ?? ""], a = isCall(body) ? code.nodes[body.args[field]] : undefined;
    if (a?.kind === "ref" && code.nodes[a.target]?.kind === "builtin" && SIGS[a.target]) {
      const ft = SIGS[a.target](new Subst());
      return ft.t === "fn" ? ft.eff.effs : [];
    }
    if (a?.kind === "ref" && code.nodes[a.target]?.kind === "def") {
      const sc = info.schemes.get(a.target) ?? layer?.schemes.get(a.target);
      if (!sc) return last ? mayDo(iface, field) : undefined;
      const ft = s.resolve(sc.type);
      // One whose own effects hang on a type it is given: what it may do.
      if (sc.effectsAt?.length || ft.t !== "fn") return mayDo(iface, field);
      return s.resolveRow(ft.eff).effs;
    }
    return mayDo(iface, field);
  };
  // Adds to each use's row what its type's implementation does, for the
  // uses whose type is known; true if a row took something.
  function usesDo(last = false, at?: Id[]): boolean {
    let changed = false;
    s.effectsAt = s.effectsAt.filter((e) => {
      if (at && !at.includes(e.at)) return true;
      const t = s.zonk(e.t);
      if (freeVars(t, s).vars.size) return true;
      const effs = doneBy(e.iface, e.field, t, last);
      if (!effs) return true;
      if (addTo(e, effs, t)) changed = true;
      return false;
    });
    return changed;
  }
  // The type a number type left open is made after the check, as
  // arith.ts makes it (its `otherwise`): Int for whole literals, Rational
  // for decimals and whole numbers divided, else Float64.
  const hasImpl = (iface: Id, t: Type) => { const key = implementationKey(iface, t); return !!(info.implementations?.get(key) ?? layer?.implementations?.get(key) ?? builtinImplementations().get(key) ?? (t.t === "con" ? info.implementations?.get(genericKey(iface, t.id)) ?? layer?.implementations?.get(genericKey(iface, t.id)) : undefined)); };
  const fitsAt = (v: number, t: Type) => [...(s.needs.get(v)?.keys() ?? [])].every((i) => hasImpl(i, t));
  const defaultOf = (v: number): Type => {
    const read = !!s.needs.get(v)?.has(READING);
    if (((s.whole.has(v) && !s.fractional.has(v) && !s.numbers.has(v) && s.arith.has(v) && !read) || !fitsAt(v, num)) && fitsAt(v, INT_T)) return INT_T;
    return (s.decimal.has(v) || read || (s.whole.has(v) && !s.fractional.has(v) && !!s.needs.get(v)?.has(DIVISION))) && !s.numbers.has(v) && fitsAt(v, RATIONAL_T) ? RATIONAL_T : num;
  };
  // What a use at a number type left open does at the type it is made.
  const openDoes = (e: EffectsAt): Id[] => { const t = s.resolve(e.t); return t.t === "var" ? doneBy(e.iface, e.field, defaultOf(t.v), true) ?? [] : []; };
  // The Choice of the uses at an open number type inside a search's inputs.
  function choicesIn(args: Id[]): void {
    let inside: Set<Id> | undefined, typed: Set<number> | undefined;
    for (const e of s.effectsAt) {
      const t = s.resolve(e.t);
      if (t.t !== "var" || !s.arith.has(t.v)) continue;
      inside ??= new Set(args.flatMap((a) => subtree(code, a)));
      if (!inside.has(e.at)) continue;
      // Not a definition's own variable, which its callers settle.
      if (!typed) { typed = new Set(); for (const m of mono.values()) freeVars(s.zonk(m), s, typed); }
      if (e.at && !typed.has(t.v) && openDoes(e).includes(CHOICE)) addTo(e, [CHOICE], t);
    }
  }
  function addTo(e: EffectsAt, effs: Id[], t: Type): boolean {
    const row = s.resolveRow(e.row), missing = effs.filter((x) => !row.effs.includes(x));
    if (!missing.length) return false;
    try {
      if (row.tail === null) throw new EffectError(missing);
      s.unifyRow(row, { effs: missing, tail: s.next++ });
    } catch (x) {
      if (!(x instanceof EffectError)) throw x;
      const td = typedefOf(e.iface)!, op = nm((code.nodes[td.variants[0]] as NodeOf<"variant">).fields[e.field]);
      err(e.at || current[0], missing.length === 1 && missing[0] === DIVERGE
        ? `${op} at ${show(t)} might not finish (its implementation's does), and it is used where only something that surely finishes fits`
        : `${op} at ${show(t)} performs ${missing.map(nm).join(", ")} (its implementation's does), which nothing here handles`);
    }
    return true;
  }

  // An Extended, as maximum and minimum give, holds its number as
  // finite(x): first(maximum(xs), else 0.0) and maximum(xs) + 1.0 are
  // told to match it (I931).
  const asExtended = (want: Type): string => {
    const w = s.resolve(want);
    return w.t === "con" && w.id === EXTENDED ? ": an Extended is finite(x), minus infinity or plus infinity, as maximum and minimum give: match it to take x out" : "";
  };
  const unifyAt = (id: Id, want: Type, got: Type, what = "") => {
    const g = s.resolve(got), aNumber = g.t === "var" && s.arith.has(g.v);
    try {
      s.unify(want, got);
    } catch (e) {
      if (e instanceof EffectError) err(id, `${what || "this"} performs ${effName(e)}, which nothing here handles`);
      else if (e instanceof NumbersError) err(id, `${what ? what + ": " : ""}${show(got)} isn't a record of Float64s (Float64, or one case whose fields are all Float64s)`);
      // A number where a type that isn't one goes says so (I539: if 1 then
      // … said "the value examined: Bool isn't a Number").
      else if (e instanceof ArithError) { const w = s.resolve(want); err(id, aNumber && w.t === "con" ? `${what ? what + " " : ""}needs ${show(w)} here, and a number isn't one${asExtended(w)}` : `${what ? what + ": " : ""}${show(got)} isn't ${ARITH_WHAT[e.kind]}`); }
      else if (e instanceof FractionError) err(id, `${what ? what + ": " : ""}a number with a fraction part can't be an Int`);
      else if (e instanceof PlainError) err(id, `${what ? what + ": " : ""}${show(got)} has functions in it, and only plain data can be used here`);
      // A type that would hold itself (I920: `[h, go(t)]` for cons(h,
      // go(t)) said "expected (List a) -> a, got (List a) -> List a").
      else if (e instanceof TypeError && /infinite type/.test(e.message)) err(id, `${what ? what + ": " : ""}${holdsItself(id) ?? `this would need a type that holds itself: expected ${show(want)}, got ${show(got)}`}`);
      else if (e instanceof TypeError) err(id, `${what ? what + ": " : ""}expected ${show(want)}, got ${show(got)}`);
      else throw e;
    }
  };
  // A definition of the group called as an item of a list written out
  // under id, `[h, go(t)]`: its answer would be a list holding itself.
  const holdsItself = (id: Id): string | null => {
    for (const x of subtree(code, id)) {
      const n = code.nodes[x];
      if (!isCall(n) || code.nodes[n.fn]?.kind !== "ref" || (code.nodes[n.fn] as NodeOf<"ref">).target !== S.listOf) continue;
      for (const a of n.args) {
        const c = code.nodes[a];
        const f = isCall(c) && code.nodes[c.fn]?.kind === "ref" ? (code.nodes[c.fn] as NodeOf<"ref">).target : undefined;
        if (!f || !current.includes(f)) continue;
        const name = nm(f);
        return `${name}'s answer would be a list holding itself: [x, ${name}(…)] holds ${name}'s whole list as one item, where cons(x, ${name}(…)) puts x in front of it`;
      }
    }
    return null;
  };

  // --- types of data
  const typedefOf = (def: Id) => {
    const d = code.nodes[def];
    const body = d?.kind === "def" && d.body ? code.nodes[d.body] : null;
    return body?.kind === "typedef" ? body : null;
  };
  const isTypeDef = (id: Id) => !!typedefOf(id);
  // An effect is a typedef whose variants are operations.
  const isEffect = (id: Id) => !!typedefOf(id)?.effect;
  // The named handlers, from the program's own list where a whole check
  // reads one (nodesWhere): scanning every node was a quarter of an offer's
  // check (E103j).
  for (const id of nodesWhere(code, "named match", (n) => n.kind === "match" && !!n.name, ["match"])) {
    const x = code.nodes[id] as NodeOf<"match">;
    const first = code.nodes[x.arms[0] ?? ""];
    const e = first?.kind === "arm" ? owner.get(first.variant) : undefined;
    if (e && x.name && isEffect(e)) handlerNames.set(x.name, e);
  }
  const fieldTypes = (def: Id) => typedefOf(def)!.variants.flatMap((v) => (code.nodes[v] as NodeOf<"variant"> | undefined)?.fields ?? [])
    .flatMap((f) => { const n = code.nodes[f]; return n?.kind === "field" ? [{ field: f, type: n.type }] : []; });

  const typeExpr = (id: Id, params: Map<Id, Type>): Type => {
    const n = code.nodes[id];
    // A function type in data lists its effects, a closed row: a function
    // put in a field can't hide what it does when it's taken out and called.
    if (n.kind === "tfun") {
      return { t: "fn", params: n.params.map((p) => typeExpr(p, params)), ret: typeExpr(n.result, params), eff: rowWithParams(s, n.effects, params) };
    }
    if (n.kind !== "tref") throw new Error(`${id} is not a type`);
    if (params.has(n.target)) return params.get(n.target)!;
    // `Vector of T` is T to the checker; grades.ts checks its mask (L43e).
    if (MASK_TYPES[n.target]) {
      if (n.args.length === 1) return typeExpr(n.args[0], params);
      err(id, `${nm(n.target)} takes one type, the algebra's multivectors`);
    }
    if (isEffect(n.target)) err(id, `${nm(n.target)} is an effect, not a type of values`);
    return { t: "con", id: n.target, args: n.args.map((a) => typeExpr(a, params)) };
  };

  // Instantiate a data type: its params as fresh variables, and each
  // variant's field types in terms of them.
  const dataType = (def: Id) => {
    const td = typedefOf(def)!;
    const params = new Map(td.params.map((p) => [p, s.fresh()] as const));
    // Int as data's values are Ints (L249b): from(n), minus one minus(n).
    const self: Type = def === INT_CASES.type && def ? { t: "con", id: INT, args: [] } : { t: "con", id: def, args: [...params.values()] };
    // A packing case's own variable (L256) is the type itself in its
    // field: the value taken out is the packed one, which has what a has.
    const own = td.effect ? params : new Map([...params, ...td.variants.flatMap((v) => ((code.nodes[v] as NodeOf<"variant">).params ?? []).map((p) => [p, self] as const))]);
    const fields = (variant: Id) => (code.nodes[variant] as NodeOf<"variant">).fields.map((f) => typeExpr((code.nodes[f] as NodeOf<"field">).type, own));
    return { td, params, self, fields };
  };

  // The folded value of a field: its type with the data type itself
  // replaced by the fold's result. A field of type Tree gives R; one of type
  // List Tree (a rose tree's children) gives List R, the fold mapped over
  // the container; null if the field has no Tree in it. A string says why
  // the fold can't reach a Tree that is in it.
  const foldedType = (def: Id, tid: Id, params: Map<Id, Type>, result: Type): Type | null | string => {
    const t = code.nodes[tid];
    const targets = trefTargets(tid);
    const via = [...targets].find((x) => x !== def && isTypeDef(x) && reachOf(x).has(def));
    if (via) return `${nm(via)} is defined together with ${nm(def)}, so a fold over ${nm(def)} can't see inside it`;
    if (!targets.has(def)) return null;
    if (t.kind === "tfun") return `a fold can't go inside a function`;
    if (t.kind !== "tref") return null;
    const td = typedefOf(def)!;
    if (t.target === def) {
      const same = t.args.length === td.params.length && t.args.every((a, i) => { const x = code.nodes[a]; return x.kind === "tref" && x.target === td.params[i]; });
      return same ? result : `${nm(def)} is used here with other arguments, so this isn't the same data a fold folds`;
    }
    const args: Type[] = [];
    for (const a of t.args) {
      const r = foldedType(def, a, params, result);
      if (typeof r === "string") return r;
      args.push(r ?? typeExpr(a, params));
    }
    return { t: "con", id: t.target, args };
  };

  // --- plain data
  // A data type is plain when none of its fields holds a function, given
  // that the params it puts in fields are plain. plainShape(T) is the set of
  // T's params that must be plain, or null if T holds functions anyway.
  const plainParams = new Map<Id, Set<number> | null>();
  const plainShape = (def: Id): Set<number> | null => {
    if (plainParams.has(def)) return plainParams.get(def)!;
    const td = typedefOf(def);
    // a cell is a place, not a value: two of them holding the same thing differ
    if (def === CELL || def === PATH) { plainParams.set(def, null); return null; }
    // an array is plain when its items are
    if (def === ARRAY) { plainParams.set(def, new Set([0])); return new Set([0]); }
    plainParams.set(def, new Set()); // builtins; and a type's mention of itself adds nothing
    if (!td) return new Set();
    const need = new Set<number>();
    let ok = true;
    const walk = (tid: Id) => {
      const t = code.nodes[tid];
      if (t.kind === "tfun") { ok = false; return; }
      if (t.kind !== "tref") return;
      const i = td.params.indexOf(t.target);
      if (i >= 0) { need.add(i); return; }
      const inner = plainShape(t.target);
      if (!inner) { ok = false; return; }
      t.args.forEach((a, j) => { if (inner.has(j)) walk(a); });
    };
    for (const { type } of fieldTypes(def)) walk(type);
    plainParams.set(def, ok ? need : null);
    return ok ? need : null;
  };
  s.plainArgs = (id, args) => { const need = plainShape(id); return need && args.filter((_, i) => need.has(i)); };
  // The fields of a one-case data type at these args, for "a record of
  // Float64s". A pin's rigid record-of-Float64s variable is one already.
  s.recordFields = (id, args) => {
    if (id.startsWith(`${RIGID}numbers.`)) return [{ t: "con", id: NUMBER, args: [] }];
    const td = typedefOf(id);
    if (!td || td.effect || td.variants.length !== 1 || packingOf(code, id)) return null;
    // A private case's parts aren't the program's to change (Float32's
    // value, L286), so it isn't a record of Float64s for parts-wise maps.
    if ((code.nodes[td.variants[0]] as NodeOf<"variant">).private) return null;
    const params = new Map(td.params.map((p, i) => [p, args[i] ?? s.fresh()] as const));
    return (code.nodes[td.variants[0]] as NodeOf<"variant">).fields.map((f) => typeExpr((code.nodes[f] as NodeOf<"field">).type, params));
  };

  // A type's + − · or < waits for the end of the check (L204a) when the
  // type is this code's own, or is the library's and has one there: the
  // layer under knows every implementation it has. Else a use is told now.
  const lowerHas = new Set<string>();
  for (const k of layer?.implementations?.keys() ?? []) {
    const bar = k.indexOf("|"), iface = k.slice(0, bar), rest = k.slice(bar + 1);
    const con = rest.startsWith("@") ? rest.slice(1) : (JSON.parse(rest) as Type).t === "con" ? (JSON.parse(rest) as { id: Id }).id : null;
    if (con) lowerHas.add(`${iface} ${con}`);
  }
  // A number type: Float64, Int, a pin's, or one with + − · of its own in
  // the layer under or here (L204f), for saying a number isn't one.
  const isNumberType = (t: Type) => t.t === "con" && (t.id === NUMBER || t.id === INT || t.id.startsWith("pin.") || lowerHas.has(`std.arithmetic ${t.id}`) || !!implementationOf(info, "std.arithmetic", t));
  // Off the layer (a check of only what the roots reach, as core-js.ts
  // lowerCore makes) a std or builtin type waits too, so the wanted loop
  // finds its implementation in the code or says it has none: Text isn't
  // a typedef, and its < had been refused there (C176).
  const stdType = (id: Id) => id.startsWith("std.") || id.startsWith("type.");
  s.waits = (id, iface) => (layer && stdType(id) ? lowerHas.has(`${iface} ${id}`) : !!typedefOf(id) || stdType(id));

  // --- strict positivity
  // A data type may not take itself as an input in its own fields, directly
  // or through another type. With `knot = wrap(f: knot → Float64)`,
  // `apply(x) = match x | wrap(f) → f(x)` calls itself through the data
  // with no recursion anywhere, and `apply(wrap(apply))` never ends. As an
  // output it's fine: `() → Stream` is how lazy data is written.
  // Under a reused check, which definitions are types and which values,
  // and which have results, are as the earlier check found for those it
  // doesn't recheck: found once for each set it rechecks (the palette's
  // checks of one hole share one), and only the rechecked looked at again
  // (E103p).
  const kindOf = (d: Id) => (isTypeDef(d) ? "t" : code.nodes[d]?.kind === "def" ? "v" : "");
  let kept = reuse ? defsKept.get(reuse.only) : undefined;
  if (kept && (kept.from !== reuse!.from || kept.defs !== code.defs || [...reuse!.only].some((d) => kept!.kinds.get(d) !== kindOf(d)))) kept = undefined;
  if (reuse && !kept) {
    const valueDefs = code.defs.filter((d) => kindOf(d) === "v");
    kept = {
      from: reuse.from, defs: code.defs, kinds: new Map([...reuse.only].map((d) => [d, kindOf(d)])),
      typeDefs: code.defs.filter(isTypeDef), valueDefs,
      resultsOf: valueDefs.flatMap((d) => { const n = code.nodes[d] as NodeOf<"def">, rs = reuse.only.has(d) ? null : conditionResults(code.nodes, d); return rs && n.body ? [[n.body, rs] as [Id, Id[]]] : []; }),
    };
    defsKept.set(reuse.only, kept);
  }
  const typeDefs = kept ? kept.typeDefs : code.defs.filter(isTypeDef);
  // The types whose rules (positivity, an interface's shape) are said
  // here: under a reused check, those rechecked, unless one a type not
  // rechecked may contain is (the library's are said by its own check).
  const typesSaid = !reuse || (!layer && typeDefs.some((d) => reuse.only.has(d))) ? typeDefs : typeDefs.filter((d) => reuse.only.has(d));
  const trefTargets = (tid: Id) => trefTargetsIn(code, tid);
  const reach = new Map<Id, Set<Id>>();
  // The data types a T can contain, T included.
  const reachOf = (def: Id): Set<Id> => {
    if (reach.has(def)) return reach.get(def)!;
    const out = new Set<Id>([def]);
    reach.set(def, out);
    for (const { type } of fieldTypes(def)) for (const t of trefTargets(type)) if (isTypeDef(t)) reachOf(t).forEach((x) => out.add(x));
    return out;
  };
  const positiveParam = new Map<string, boolean>();
  // Is T's param i only used strictly positively in T's fields?
  const paramPositive = (T: Id, i: number): boolean => {
    const key = `${T}#${i}`;
    if (!positiveParam.has(key)) {
      positiveParam.set(key, true); // assumed while it's being checked
      const p = typedefOf(T)!.params[i];
      positiveParam.set(key, fieldTypes(T).every(({ type }) => positive(type, (t) => t === p, false)));
    }
    return positiveParam.get(key)!;
  };
  // Does type expression tid use the types `is` picks out only strictly
  // positively (never left of an arrow, also not inside another type)?
  function positive(tid: Id, is: (t: Id) => boolean, under: boolean): boolean {
    const t = code.nodes[tid];
    if (t?.kind === "tfun") return t.params.every((p) => positive(p, is, true)) && positive(t.result, is, under);
    if (t?.kind !== "tref") return true;
    const touches = (x: Id) => is(x) || (isTypeDef(x) && [...reachOf(x)].some(is));
    if (under && touches(t.target)) return false;
    return t.args.every((a, i) => {
      const inside = [...trefTargets(a)].some(touches);
      if (inside && isTypeDef(t.target) && !paramPositive(t.target, i)) return false;
      return positive(a, is, under);
    });
  }
  for (const def of typesSaid) {
    // A pure effect (L69d2): each operation a function of its inputs, so
    // each gives an answer at once.
    const td = typedefOf(def);
    if (td?.pure) {
      if (!td.effect) err(def, `only an effect can be pure: ${nm(def)} is a type of values`);
      else for (const v of td.variants) { const op = code.nodes[v] as NodeOf<"variant">; if (!op.returns || op.later) err(v, `${nm(v)} is an operation of a pure effect, so it gives an answer at once: a function of its inputs`); }
    }
    // the type itself, and any type it's defined together with
    const self = (t: Id) => t === def || (isTypeDef(t) && reachOf(t).has(def) && reachOf(def).has(t));
    for (const { field, type } of fieldTypes(def)) {
      if (!positive(type, self, false)) err(field, `${nm(def)} can't take itself as an input in its own field ${nm(field)}: through it, a function could call itself without recursion and never end`);
      for (const t of subtree(code, type)) {
        const n = code.nodes[t];
        // One of the type's own parameters may stand for a row (L149).
        const rowParams = (n?.kind === "tfun" ? n.effects ?? [] : []).filter((e) => typedefOf(def)!.params.includes(e));
        if (rowParams.length > 1) err(t, `a function type in data can take one row parameter, not ${rowParams.map(nm).join(" and ")}`);
        if (n?.kind === "tfun") for (const e of n.effects ?? []) if (!isEffect(e) && !BUILTIN_EFFECTS.includes(e) && !NAMED_ROWS.has(e) && !rowParams.includes(e)) err(t, `${nm(e)} is not an effect`);
        // An effect of some type, State, said without it could be any: a
        // Text state was read as an Int (I2051).
        for (const e of n?.kind === "tfun" ? n.effects ?? [] : []) if (isEffect(e) && typedefOf(e)!.params.length) err(t, `${nm(field)}'s function does ${nm(e)}, and a function type can't say of what: give ${nm(def)} a row parameter, e, and write -[e]->`);
      }
    }
  }
  // An operation that gives back a function doing the same effect: a handler
  // that answers it with one that asks again never ends, with no recursion
  // to see (I2050). Such a function says Diverge itself, as a stream's field
  // that may not finish does (L159); Koka finds its div the same way.
  const doing = (tid: Id, seen: Set<Id>, through: (e: Id) => boolean): boolean => subtree(code, tid).some((t) => {
    const n = code.nodes[t];
    if (n?.kind === "tfun") return !(n.effects ?? []).includes(DIVERGE) && (n.effects ?? []).some(through);
    return n?.kind === "tref" && isTypeDef(n.target) && !seen.has(n.target) && !!seen.add(n.target) && fieldTypes(n.target).some(({ type }) => doing(type, seen, through));
  });
  for (const def of typesSaid) {
    if (!typedefOf(def)?.effect) continue;
    const met = new Set<Id>();
    // From an effect to those the functions its operations give back do.
    const back = (e: Id): boolean => e === def || (isEffect(e) && !met.has(e) && !!met.add(e) && typedefOf(e)!.variants.some((v) => { const r = (code.nodes[v] as NodeOf<"variant">).returns; return !!r && doing(r, new Set(), back); }));
    for (const v of typedefOf(def)!.variants) {
      const r = (code.nodes[v] as NodeOf<"variant">).returns;
      if (r && doing(r, new Set(), back)) err(v, `${nm(v)} gives back a function that does ${nm(def)}, which its handler can answer with one that asks again, so running it might not finish: add Diverge to that function's type, -[${nm(def)}, Diverge]->`);
    }
  }

  // An interface is a record of functions over its one type parameter.
  for (const def of typesSaid) {
    const td = typedefOf(def)!;
    if (!td.interface) continue;
    if (td.params.length !== 1 || td.variants.length !== 1) { err(def, `${nm(def)} is an interface: it takes one type and has one case, its operations`); continue; }
    for (const f of (code.nodes[td.variants[0]] as NodeOf<"variant">).fields) {
      if (code.nodes[(code.nodes[f] as NodeOf<"field">).type]?.kind !== "tfun") err(f, `${nm(f)} is an operation of the interface ${nm(def)}, so its type is a function`);
    }
  }
  // A case that packs a value with what it has (L256, packing.ts).
  for (const def of typesSaid) {
    const p = packingProblem(code, def, nm);
    if (p) err(p.at, p.message);
  }

  // --- definitions, in dependency order
  const valueDefs = kept ? kept.valueDefs : code.defs.filter((d) => !isTypeDef(d) && code.nodes[d]?.kind === "def");
  // The bodies of definitions with results, and the type each has as a
  // condition on all its ports (L128d2).
  const resultsOf = new Map<Id, Id[]>();
  for (const d of kept ? [...reuse!.only].filter((d) => kept!.kinds.get(d) === "v") : valueDefs) { const n = code.nodes[d] as NodeOf<"def">; const rs = conditionResults(code.nodes, d); if (rs && n.body) resultsOf.set(n.body, rs); }
  if (kept) for (const [b, rs] of kept.resultsOf) resultsOf.set(b, rs);
  const predicates = new Map<Id, Type>();
  // A definition with results' type, the function of its direction, read
  // back as the condition on all its ports, in order: what a use of it in
  // any direction, or another direction of it, is typed against.
  const asPredicate = (t: Type, d: Id): Type => {
    const def = code.nodes[d] as NodeOf<"def">, lam = code.nodes[def.body!] as NodeOf<"lambda">, rs = conditionResults(code.nodes, d)!;
    const f = s.resolve(t);
    if (f.t !== "fn") return t;
    const ret = s.resolve(f.ret);
    const outs = rs.length === 1 ? [f.ret] : ret.t === "con" && ret.id === tupleType(rs.length) ? ret.args : rs.map(() => s.fresh());
    const ins = lam.params.filter((p) => !rs.includes(p));
    return { t: "fn", params: lam.params.map((p) => (rs.includes(p) ? outs[rs.indexOf(p)] : f.params[ins.indexOf(p)])), ret: bool, eff: f.eff };
  };
  const deps = (d: Id): Id[] => {
    const out = new Set<Id>();
    const body = (code.nodes[d] as NodeOf<"def">).body, left = body ? [body] : [];
    while (left.length) {
      const n = code.nodes[left.pop()!];
      if (!n) continue;
      if (n.kind === "ref" && code.nodes[n.target]?.kind === "def" && !isTypeDef(n.target)) out.add(n.target);
      // a function run backwards is used too: its type gives the ports' types
      if (isUse(n) && code.nodes[useTarget(code.nodes, n)]?.kind === "def") out.add(useTarget(code.nodes, n));
      left.push(...kids(n).reverse());
    }
    return [...out];
  };
  // Definitions not rechecked keep their earlier types.
  if (reuse) for (const d of valueDefs) {
    if (reuse.only.has(d)) continue;
    const sc = reuse.from.schemes.get(d);
    if (sc) { info.schemes.set(d, sc); info.typeOf.set(d, sc.type); }
    if (reuse.from.divergent.has(d)) info.divergent.add(d);
  }
  // Embeddings are checked first (L208c), so a use anywhere after finds
  // the program's own as it finds the library's.
  const isEmbeddingDef = (d: Id) => { const b = (code.nodes[d] as NodeOf<"def">).body, n = b ? code.nodes[b] : undefined, f = isCall(n) ? code.nodes[n.fn] : undefined; return f?.kind === "ref" && f.target === EMBEDDING_V; };
  // (Under a reused check, those not rechecked are as they were.)
  if (kept) kept.embeddingDefs ??= valueDefs.filter((d) => !reuse!.only.has(d) && isEmbeddingDef(d));
  const embeddingDefs = kept ? valueDefs.filter((d) => (reuse!.only.has(d) ? isEmbeddingDef(d) : kept!.embeddingDefs!.includes(d))) : valueDefs.filter(isEmbeddingDef);
  const checkOrder = (ds: Id[]) => [...ds.filter((d) => embeddingDefs.includes(d)), ...ds.filter((d) => !embeddingDefs.includes(d))];
  const groups = sccs(checkOrder(reuse ? valueDefs.filter((d) => reuse.only.has(d)) : valueDefs), deps);
  // The canonical embedding of a in b, when one is declared: the library's
  // (the layer under) or one of this code's already checked.
  const embeddingOf = (a: Type, b: Type): Id | undefined => {
    const key = implementationKey(EMBEDDING, { t: "con", id: EMBEDDING, args: [a, b] });
    const below = layer?.implementations?.get(key);
    if (below) return below;
    return embeddingDefs.find((d) => { const sc = info.schemes.get(d); return sc && implementationKey(EMBEDDING, s.zonk(sc.type)) === key; });
  };
  const closedType = (t: Type): Type | null => { const r = s.zonk(t); return r.t === "con" && !freeVars(r, s).vars.size ? r : null; };
  const sameType = (a: Type, b: Type) => JSON.stringify(a) === JSON.stringify(b);
  // + − · and < with sides of two types, one embedding in the other: the
  // smaller side is lifted (Lean 4's binop%).
  const LIFTED = new Set<Id>([ARITH.add, ARITH.sub, ARITH.mul, ARITH.less]);
  const mark = (at: Id, def: Id, from: Type, to: Type, of?: Type & { t: "fn" }) => (info.embedded ??= new Map()).set(at, { def, from, to, ...(of ? { of } : {}) });
  // A call whose wanted type is known only from its earlier inputs
  // (inverse(half, count), where half says the second is a Float64): when
  // it doesn't fit, its inputs are tried in order in a trial, each given
  // type that doesn't fit lifted through the canonical embedding into the
  // one wanted there by then. Only a call that failed pays for it.
  const liftLate = (n: Call, fr: Type & { t: "fn" }, params: Type[]): boolean => {
    const t = s.trial(), marks: [number, Id, Type, Type][] = [];
    for (let i = 0; i < params.length; i++) {
      try { t.unify(fr.params[i], params[i]); continue; } catch (e) { if (!(e instanceof TypeError)) throw e; }
      const want = t.zonk(fr.params[i]), got = closedType(params[i]);
      if (want.t !== "con" || freeVars(want, t).vars.size || !got || sameType(want, got)) return false;
      const e = embeddingOf(got, want);
      if (!e) return false;
      marks.push([i, e, got, want]);
      try { t.unify(fr.params[i], want); } catch (x) { if (!(x instanceof TypeError)) throw x; return false; }
    }
    if (!marks.length) return false;
    for (const [i, e, got, want] of marks) { mark(n.args[i], e, got, want); params[i] = want; }
    return true;
  };
  const liftThrough = (n: Call, callee: Id | null, fr: Type & { t: "fn" }, params: Type[]) => {
    const whole = (t: Type | null | undefined) => t?.t === "con" && t.id === INT;
    if (callee && LIFTED.has(callee) && params.length === 2) {
      // An Int beside a written decimal nothing has settled (L299w):
      // the decimal is a fraction, as it is where nothing settles it, and
      // the Int is lifted to it: length(xs) + 0.5.
      const open = params.map((t) => { const v = s.zonk(t); return v.t === "var" && s.decimal.has(v.v) ? v : null; });
      const ratio = fractionCase(code)?.type;
      if (ratio) open.forEach((v, i) => {
        if (!v || !whole(closedType(params[1 - i]))) return;
        try { s.unify(v, { t: "con", id: ratio, args: [] }); } catch (e) { if (!(e instanceof TypeError)) throw e; }
      });
      const [a, b] = params.map(closedType);
      if (!a || !b || sameType(a, b)) return;
      const up = embeddingOf(a, b), down = up ? undefined : embeddingOf(b, a);
      if (up) { mark(n.args[0], up, a, b); params[0] = b; } else if (down) { mark(n.args[1], down, b, a); params[1] = a; }
      return;
    }
    // Two inputs of one type, whatever is called (equal, smaller, mod),
    // given an Int and a larger number (L299x): as at + and <, a written
    // decimal nothing has settled beside an Int is a fraction, and the
    // smaller side is lifted. length(xs) = 2.5 is false, not an error.
    const same = fr.params.map((p) => { const v = s.zonk(p); return v.t === "var" ? v.v : -1; });
    if (same.some((v, i) => v >= 0 && same.indexOf(v) !== i) && params.some((t) => whole(closedType(t)))) {
      const ratio = fractionCase(code)?.type;
      for (const v of new Set(same.filter((x, i) => x >= 0 && same.indexOf(x) !== i))) {
        const at = same.flatMap((x, i) => (x === v ? [i] : []));
        if (!at.some((i) => whole(closedType(params[i])))) continue;
        if (ratio) for (const i of at) {
          const o = s.zonk(params[i]);
          if (o.t === "var" && s.decimal.has(o.v)) try { s.unify(o, { t: "con", id: ratio, args: [] }); } catch (e) { if (!(e instanceof TypeError)) throw e; }
        }
        const ts = at.map((i) => closedType(params[i]));
        const to = ts.find((t) => t && !whole(t) && ts.every((u) => !u || sameType(u, t) || !!embeddingOf(u, t)));
        if (to) at.forEach((i, k) => { const e = ts[k] && !sameType(ts[k]!, to) ? embeddingOf(ts[k]!, to) : null; if (e) { mark(n.args[i], e, ts[k]!, to); params[i] = to; } });
      }
    }
    // A whole value divided (L299t): Int has no ÷, and a whole number
    // divided is a fraction (Ersagun 2026-12-01), so an Int given where
    // the type has to have Division (the one divide's sides, or the
    // input of a function that divides it) is lifted into the type
    // another input gives there when that is known, else into Rational:
    // divide(length(xs), 2) is a fraction, exactly.
    const divided = fr.params.map((p) => { const v = s.zonk(p); return v.t === "var" && s.needs.get(v.v)?.has(DIVISION) ? v.v : -1; });
    if (divided.some((v, i) => v >= 0 && whole(closedType(params[i])))) {
      const ts = params.map(closedType), ratio = fractionCase(code)?.type;
      divided.forEach((v, i) => {
        if (v < 0 || !whole(ts[i])) return;
        const to: Type | undefined = ts.find((t, j) => divided[j] === v && t && !whole(t)) ?? (ratio ? { t: "con", id: ratio, args: [] } : undefined);
        const e = to && embeddingOf(ts[i]!, to);
        if (e) { mark(n.args[i], e, ts[i]!, to!); params[i] = to!; }
      });
    }
    fr.params.forEach((p, i) => {
      // A function given where one with the same inputs and a larger
      // result is wanted: its result is lifted (L208c2), as `map(names,
      // length)` where a list of Float64s is wanted.
      const wf = s.zonk(p), gf = params[i] && s.zonk(params[i]);
      if (wf.t === "fn" && gf?.t === "fn" && wf.params.length === gf.params.length) {
        const wr = closedType(wf.ret), gr = closedType(gf.ret);
        if (!wr || !gr || sameType(wr, gr) || !wf.params.every((q, j) => sameType(s.zonk(q), s.zonk(gf.params[j])))) return;
        const e = embeddingOf(gr, wr);
        if (e) { mark(n.args[i], e, gr, wr, gf); params[i] = { ...gf, ret: wr }; }
        return;
      }
      const want = closedType(p), got = params[i] && closedType(params[i]);
      if (!want || !got || sameType(want, got)) return;
      const e = embeddingOf(got, want);
      if (e) { mark(n.args[i], e, got, want); params[i] = want; }
    });
  };

  // A release (L213a) is checked when every row is known (below): it may
  // only log (checked where it is), and the computation it watches may not
  // let a Choice out (checked when every row is known).
  const releases: { n: Id; handled: Row }[] = [];
  // Named handlers' values (L213b2): a function in one that uses the name
  // would take it out of the handler's scope.
  const escapes: { n: Id; name: Id; tag: Id; types: Type[] }[] = [];
  // A name not yet known given alone for several inputs (I555): f(w) made
  // w the tuple of f's inputs, and a later refusal shows that tuple.
  // Numbers written out and + − · / of them, through the names of steps.
  const onlyNumber = (id: Id | undefined): boolean => {
    const n = id === undefined ? undefined : code.nodes[id];
    if (n?.kind === "lit") return typeof n.value === "number" || n.digits !== undefined;
    if (n?.kind === "ref") return onlyNumber(letGiven.get(n.target));
    if (!isCall(n) || !n.args.length) return false;
    const f = code.nodes[n.fn];
    return f?.kind === "ref" && [ARITH.add, ARITH.sub, ARITH.mul, ARITH.neg, DIVIDE].includes(f.target) && n.args.every(onlyNumber);
  };
  const spreadNames: { name: string; callee: string; whole: Type; count: number }[] = [];
  const mono = new Map<Id, Type>();
  // A let's binders whose value is generic, and their schemes (L224).
  const letSchemes = new Map<Id, Scheme>();
  info.letSchemes = letSchemes;
  // A let's binders whose value is a function written there (L279): a call
  // of one does what the function does inside the row around the call,
  // not as that row, so a call inside a view (`part`, whose row is View)
  // doesn't make every other call of it do all View may.
  const letFns = new Set<Id>();
  // A lambda's inputs, and the calls of one, each a row inside the row
  // around it (I351): settled when the group's bodies
  // are checked, so one called under first's Choice and outside it does
  // what the outside call does, not Choice everywhere.
  // A written function's inputs the call it is given to says are Ints (L299v).
  const knownInt = new Set<Id>();
  const lambdaParams = new Set<Id>();
  // A let's names are a lambda's inputs too, `(name ↦ body)(value)`: not
  // these, their value is there to type.
  // What each step is given, `name = value`, for onlyNumber.
  const letGiven = new Map<Id, Id>();
  const letBinders = new Set<Id>();
  // The calls of an input called both under a search (its first input:
  // first's, all's) and outside one, in a definition of the group: only
  // these are settled with the group, the rest as they are met.
  const mixedCalls = new Set<Id>();
  const markMixed = (d: Id) => {
    const seen = new Map<Id, { calls: Id[]; under: boolean; outside: boolean }>();
    const stack: [Id, boolean][] = [[d, false]];
    while (stack.length) {
      const [id, under] = stack.pop()!;
      const n = code.nodes[id];
      if (!n) continue;
      if (isCall(n)) {
        const f = code.nodes[n.fn];
        if (f?.kind === "ref" && code.nodes[f.target]?.kind === "binder") {
          const b = seen.get(f.target) ?? { calls: [], under: false, outside: false };
          b.calls.push(id);
          if (under) b.under = true; else b.outside = true;
          seen.set(f.target, b);
        }
        if (f?.kind === "ref" && SEARCHES.has(f.target)) {
          stack.push([n.fn, under]);
          n.args.forEach((a, i) => stack.push([a, under || i === 0]));
          continue;
        }
      }
      for (const c of children(n)) stack.push([c, under]);
    }
    for (const b of seen.values()) if (b.under && b.outside) for (const c of b.calls) mixedCalls.add(c);
  };
  const insideCalls: { e: Row; around: Row; at: Id }[] = [];
  // Each binder given to a call, where (L29 closingUse).
  // Built from the group being checked, the only place its inputs are used
  // (a whole program's nodes on every check made the palette's rechecks of
  // one hole take a minute).
  let passed: Map<Id, [Call, number][]> | null = null, passedFor: Id[] | null = null;
  let current: Id[] = [];
  const recursiveCalls: { call: Call; at: Id; params: Type[]; args: Type[] }[] = [];
  // The rows of calls back into the group (I457).
  const backRows: { from: Row; to: Row; at: Id }[] = [];
  const settleInsideCalls = () => {
    const unifyRowAt = (at: Id, a: Row, b: Row) => {
      try { s.unifyRow(a, b); }
      catch (e) {
        if (e instanceof WorldError) err(at, worldMessage(callee(code.nodes[at] as Call), e));
        else if (e instanceof EffectError) err(at, `${callee(code.nodes[at] as Call)} performs ${effName(e)}, which nothing here handles`);
        else if (e instanceof TypeError) err(at, `${callee(code.nodes[at] as Call)}'s effects don't fit the ones around it: an effect is used at two types`);
        else throw e;
      }
    };
    // Rows a tail goes inside, through the rows one inside another.
    const outward = (t: number): Set<number> => {
      const out = new Set([t]);
      for (let grew = true; grew;) {
        grew = false;
        for (const c of s.subs) { const f = s.resolveRow(c.from).tail, to = s.resolveRow(c.to).tail; if (f !== null && to !== null && out.has(f) && !out.has(to)) { out.add(to); grew = true; } }
      }
      return out;
    };
    const label = (x: Row["effs"][number]) => JSON.stringify(x);
    const byTail = new Map<number, { e: Row; around: Row; at: Id }[]>();
    for (const c of insideCalls.splice(0)) {
      const e = s.resolveRow(c.e), around = s.resolveRow(c.around);
      if (e.tail !== null && !e.effs.length) { byTail.set(e.tail, [...(byTail.get(e.tail) ?? []), c]); continue; }
      // Fixed by something else: a search's own tail inside it is it.
      if (e.tail !== null && around.tail !== null && e.tail !== around.tail && outward(around.tail).has(e.tail)) unifyRowAt(c.at, { effs: [], tail: around.tail }, e);
      else unifyRowAt(c.at, c.e, c.around);
    }
    for (const calls of byTail.values()) {
      const rows = calls.map((c) => s.resolveRow(c.around));
      // The rows' shared labels, on the one of their tails that is or goes
      // inside every other (first's inside the row around it).
      const tail = rows.map((r) => r.tail).find((t) => { if (t === null) return false; const up = outward(t); return rows.every((r) => r.tail !== null && up.has(r.tail)); });
      const shared = rows[0].effs.filter((x) => rows.every((r) => r.effs.some((y) => label(y) === label(x))));
      if (tail !== undefined && tail !== null) unifyRowAt(calls[0].at, calls[0].e, { effs: shared, tail });
      else for (const c of calls) unifyRowAt(c.at, c.e, c.around);
    }
  };
  const cached = way.loops ? undefined : (opts.cache ?? defaultCache)?.begin({ code, info, s, deps, layer, opts, searches, askSigns, valueDefs, typeDefs: code.defs.filter((d) => isTypeDef(d)) });
  for (const group of groups) {
    current = group;
    if (cached?.take(group)) continue;
    // Pinned, its body typed later: what callers see is the pin, and
    // whether it may not finish is read from its shape alone.
    if (opts.bodiesLater && group.every((d) => opts.pins?.[d])) {
      if ((group.length > 1 || deps(group[0]).includes(group[0])) && !group.every((d) => ends.has(d)) && !terminates(code, group)) for (const d of group) info.divergent.add(d);
      for (const d of group) { const sc = fresh(opts.pins![d], s); info.schemes.set(d, sc); info.typeOf.set(d, sc.type); }
      continue;
    }
    for (const d of group) mono.set(d, s.fresh());
    for (const d of group) markMixed(d);
    for (const d of group) {
      const body = (code.nodes[d] as NodeOf<"def">).body;
      if (body === null) {
        err(d, "extern: no body to check");
        continue;
      }
      // A definition's own value must be pure: anything that acts is a
      // function (an "action" with no inputs) and acts when called.
      const t = expr(body, new Map(), { effs: [], tail: null });
      // A call back into it given another number of inputs is said there
      // (I558: f0(1) in f0(xs, t) was "expected (a) -> b, got (a, b) -> c").
      const tt = s.resolve(t), miscounted = tt.t === "fn" ? recursiveCalls.filter((c) => (code.nodes[c.call.fn] as NodeOf<"ref">).target === d && c.params.length !== tt.params.length) : [];
      if (tt.t === "fn" && miscounted.length) { for (const c of miscounted) err(c.at, `${callee(c.call)} takes ${tt.params.length} input${tt.params.length === 1 ? "" : "s"}, given ${c.params.length}`); continue; }
      // Named without its inputs where a value goes (I921: `"x" ++ q` for
      // "x" ++ q(n - 1) said "expected Text, got (a) -> Text").
      const mt = s.resolve(mono.get(d)!);
      // "clash", or "itself" when the def's type would hold itself (I922).
      const clash = (): string | false => { try { s.trial().unify(mono.get(d)!, t); return false; } catch (e) { return e instanceof TypeError && /infinite type/.test(e.message) ? "itself" : "clash"; } };
      const how = tt.t === "fn" && mt.t !== "fn" ? clash() : false;
      if (how) {
        const bare = subtree(code, body).find((x) => { const r = code.nodes[x]; if (r?.kind !== "ref" || r.target !== d) return false; const p = (parentOf ??= parentLookup(code))(x), c = p === undefined ? undefined : code.nodes[p]; return !(c && isCall(c) && c.fn === x); });
        if (bare && how === "itself") { err(bare, `${nm(d)} is given as a value inside its own definition here, so its type would hold itself`); continue; }
        if (bare && tt.t === "fn") { err(bare, `${nm(d)} is a function of ${tt.params.length} input${tt.params.length === 1 ? "" : "s"}, used here as ${mt.t === "var" ? "a value" : show(mt)}: give it its inputs, ${nm(d)}(…)`); continue; }
      }
      unifyAt(d, mono.get(d)!, t);
    }
    // The group's recursive calls' inputs, now that its bodies are checked.
    for (const { call, params, args } of recursiveCalls.splice(0)) {
      // What doesn't fit is said before the two are made one, which writes
      // part of each over the other (run lines needs List Text here, got
      // List Text, where a number was given; I2072).
      const bad = params.flatMap((p, i) => { try { s.trial().unify(p, args[i]); return []; } catch { return [i]; } });
      const wrong = (i: number, more = "") => {
        const g = s.resolve(args[i]), w = s.resolve(params[i]);
        if (g.t === "var" && s.arith.has(g.v) && w.t === "con") err(call.args[i], `${callee(call)} needs ${show(w)} here, and a number isn't one${asExtended(w)}${more}`);
        else clash(call, call.args[i], callee(call), params[i], args[i], more);
      };
      if (bad.length === 2 && fitsSwapped(params, args, bad[0], bad[1])) {
        const [i, j] = bad;
        wrong(i, lookSwapped(i, j));
        params.forEach((p, k) => s.unify(p, args[k === i ? j : k === j ? i : k]));
        continue;
      }
      for (const i of bad) wrong(i);
      params.forEach((p, i) => {
        try { s.unify(p, args[i]); }
        catch (e) { if (!bad.includes(i)) { if (e instanceof TypeError) clash(call, call.args[i], callee(call), p, args[i]); else unifyAt(call.args[i], p, args[i]); } }
      });
    }
    // A call back into the group outside a search's body is what the
    // group does where it stands, one row (so Diverge, below, reaches a
    // lazy field's row); in a search's body it stays inside, and the
    // search handles its part (I457).
    for (const c of backRows.splice(0)) {
      const tl = s.resolveRow(c.to).tail;
      if (tl !== null && s.noWorld.has(tl)) continue;
      s.subs = s.subs.filter((x) => x !== c);
      try { s.unifyRow(c.from, c.to); } catch (e) { if (e instanceof EffectError) err(c.at, worldOrEffect(e)); else throw e; }
    }
    // The calls of lambdas' inputs (I351): an input's row is inside the
    // rows of all its calls.
    settleInsideCalls();
    // L159: why a group that might not finish can't take Diverge, when it
    // is a function stored in a constructor's field whose type has none
    // (a lazy stream's `next : () -> Stream`) that calls back into the
    // group. The group itself is fine; the field is what wants a function
    // that surely finishes, so the message names the field and its fix.
    // Guarded corecursion (L16, byPieces) takes a field's function that
    // gives back the group's value; this is one that does more with it.
    const lazyField = (d: Id, group: Id[]): { at: Id; message: string } | null => {
      const members = new Set(group);
      for (const id of subtree(code, d)) {
        const n = code.nodes[id];
        if (!isCall(n)) continue;
        const f = code.nodes[n.fn], v = f?.kind === "ref" ? code.nodes[f.target] : undefined;
        if (v?.kind !== "variant") continue;
        for (const [i, a] of n.args.entries()) {
          const callee = subtree(code, a).map((x) => code.nodes[x]).find((r): r is NodeOf<"ref"> => r?.kind === "ref" && members.has(r.target));
          const t = info.typeOf.get(a), field = v.fields[i];
          if (code.nodes[a]?.kind !== "lambda" || callee?.kind !== "ref" || !t || !field) continue;
          const r = s.resolve(t);
          if (r.t !== "fn") continue;
          const row = s.resolveRow(r.eff);
          if (row.tail !== null || row.effs.includes(DIVERGE)) continue;
          const fieldName = nm(field), wanted = show(r), open = show({ ...r, eff: { effs: [...row.effs, DIVERGE], tail: null } });
          return { at: a, message: `the function in ${nm((f as NodeOf<"ref">).target)}'s ${fieldName} calls ${nm(callee.target)}, which might not finish, but ${fieldName}'s type, ${wanted}, wants one that surely finishes: add Diverge to it, ${open}` };
        }
      }
      return null;
    };
    const recursive = group.length > 1 || deps(group[0]).includes(group[0]);
    // Only functions can be recursive: a value defined in terms of itself
    // (ones = cons(1, ones)) has no first step to take.
    if (recursive) for (const d of group) {
      const body = (code.nodes[d] as NodeOf<"def">).body;
      if (body && code.nodes[body].kind !== "lambda") err(d, `${nm(d)} is defined in terms of itself; only a function can be recursive`);
    }
    if (recursive && !group.every((d) => ends.has(d)) && !terminates(code, group, undefined, settledInt)) {
      for (const d of group) {
        info.divergent.add(d);
        const t = s.resolve(mono.get(d)!);
        // Its type may already be closed without Diverge: it was passed
        // where only a pure function fits (map parts' function, say).
        try { if (t.t === "fn") s.unifyRow(t.eff, { effs: [DIVERGE], tail: s.next++ }); }
        catch (e) {
          if (!(e instanceof EffectError)) throw e;
          const lazy = lazyField(d, group);
          if (lazy) err(lazy.at, lazy.message); else err(d, `${nm(d)} might not finish, and it is used where only a function that surely finishes fits`);
        }
      }
    }
    // One that comes back to itself through an operation that may not finish.
    for (const d of way.loops ? group : []) if (way.loops!.has(d)) {
      info.divergent.add(d);
      const t = s.resolve(mono.get(d)!);
      if (t.t === "fn") s.unifyRow(t.eff, { effs: [DIVERGE], tail: s.next++ });
    }
    // Solves whose givens waited for the definition's types (L38).
    for (const w of waiting.splice(0)) {
      if (w.givens.some(([, t]) => { const r = s.resolve(t); return r.t === "con" && r.id === INT; })) { solvesInWholeNumbers(code, w.solve); again = true; }
      else for (const [g, t] of w.givens) unifyAt(g, num, t, "a given port");
    }
    settle();
    const generalized = new Set<number>();
    for (const d of group) freeVars(s.zonk(mono.get(d)!), s, new Set(), generalized);
    // Rows contained in others among the group's own row variables go into
    // its schemes, and leave the live ones.
    const kept: [number, number][] = [];
    // Whether row tail a is contained in b through the subs, one inside
    // the next.
    const within = (a: number, b: number): boolean => {
      const seen = new Set<number>([a]), todo = [a];
      while (todo.length) {
        const x = todo.pop()!;
        if (x === b) return true;
        for (const c of s.subs) { const fr = s.resolveRow(c.from).tail, to = s.resolveRow(c.to).tail; if (fr === x && to !== null && !seen.has(to)) { seen.add(to); todo.push(to); } }
      }
      return false;
    };
    s.subs = s.subs.filter((c) => {
      const f = s.resolveRow(c.from).tail, t = s.resolveRow(c.to).tail;
      if (f === null || !generalized.has(f)) return true;
      // a row inside itself holds; nothing to keep
      if (t === f) return false;
      // (kept live too, for showIn; nothing binds a scheme's own rows)
      if (t !== null && generalized.has(t)) { kept.push([f, t]); return true; }
      // contained in a row that is itself contained in it (a call back into
      // the group under a first: the group's row inside the first's body's,
      // {Choice | e}, and e, what the first does, inside the group's): it
      // holds already, as settled, and what the first handles stays out of
      // the group's row. (Made one row, the group's took the search's
      // refusal of the world, and print of it was refused.)
      if (t !== null && within(t, f)) return false;
      // contained in something that stays: approximately, the same row
      try { s.unifyRow(c.from, c.to); } catch (e) { if (e instanceof EffectError) err(c.at ?? group[0], worldOrEffect(e)); else throw e; }
      return false;
    });
    // Uses of an interface's operation at the group's own type variables
    // go into its schemes, and each use of one adds what its type's
    // implementation does (Subst.effectsAt). One inside a type made of
    // them (List a) adds what any implementation may do now.
    const genVars = new Set<number>();
    for (const d of group) freeVars(s.zonk(mono.get(d)!), s, genVars);
    const carried: EffectsAt[] = [];
    // A number type left open inside a definition, in no definition's
    // type still to come: it is made its default after the check (arith.ts:
    // Int, Rational or Float64), so a use there does what those may do,
    // known now, before the group's effects are judged: print(1 / 0)
    // has no answer at Rational, as at Float64 (I415).
    let others: Set<number> | undefined, body: Set<Id> | undefined;
    const left = (v: number) => {
      // (A definition alone: main, a step. In a group the rows are shared
      // too widely. In a generic one, a type not its own, I916: say(k) =
      // print(show(half(0))) printed, then had no answer.)
      if (group.length > 1 || genVars.has(v) || !s.arith.has(v)) return false;
      if (!others) { others = new Set(); for (const [d, t] of mono) if (!group.includes(d)) freeVars(s.zonk(t), s, others); }
      return !others.has(v);
    };
    s.effectsAt = s.effectsAt.filter((e) => {
      const t = s.resolve(e.t), vs = freeVars(t, s).vars;
      if (e.at && t.t === "var" && left(t.v) && (body ??= new Set(group.flatMap((d) => subtree(code, d)))).has(e.at) && openDoes(e).includes(CHOICE)) addTo(e, [CHOICE], t);
      if (![...vs].some((v) => genVars.has(v))) return true;
      // Kept live too, for showIn: nothing binds a scheme's own variables.
      if (t.t === "var") { carried.push(e); return true; }
      addTo(e, mayDo(e.iface, e.field), t);
      return false;
    });
    for (const d of group) {
      const t = s.zonk(mono.get(d)!);
      const fv = freeVars(t, s);
      let sc = schemeOf(t, fv);
      const subs = kept.filter(([f, to]) => fv.rows.has(f) && fv.rows.has(to));
      if (subs.length) sc.subs = subs;
      const at: SchemeEffectsAt[] = [];
      for (const e of carried) {
        const v = (s.resolve(e.t) as { v: number }).v, row = s.resolveRow(e.row), tail = row.tail;
        if (!fv.vars.has(v)) continue;
        // Its row has already all it may do, a search's thunk's Choice
        // (I925: ga(x) = first(-2 / x, else x) gave its callers the
        // divide's Choice at Float64, as if the first weren't there).
        if (mayDo(e.iface, e.field).every((x) => row.effs.includes(x))) continue;
        // A row of another definition's in the group: what it may do, now.
        if (tail !== null && !fv.rows.has(tail) && generalized.has(tail)) { addTo(e, mayDo(e.iface, e.field), s.resolve(e.t)); continue; }
        if (!at.some(([v2, i, f, r]) => v2 === v && i === e.iface && f === e.field && r === tail)) at.push([v, e.iface, e.field, tail]);
      }
      if (at.length) sc.effectsAt = at;
      // What a definition does while a Choice it doesn't handle is open:
      // its caller handles the Choice around the whole call, so a world
      // effect anywhere in it is under the Choice.
      if (t.t === "fn") {
        const effs = s.resolveRow(t.eff).effs, w = effs.filter((e) => WORLD.includes(e));
        if (effs.includes(CHOICE) && w.length) {
          const through = new Set<Id>(), from = choiceFrom(d, through);
          acting(() => errOn(from.length ? [...through].filter((x) => x !== d) : [d], d, `${nm(d)} does ${w.map(nm).join(" and ")} while a Choice is open, so it would act on paths that are later abandoned: handle the Choice first (first, all, count or optional) and act on its result${from.length ? `. The Choice: ${from.at(-1)} may have no answer${from.length > 1 ? `, called through ${from.slice(0, -1).join(" → ")}` : ""}` : ""}`, false));
        }
      }
      // A pinned definition must keep its pin, and its callers see the pin
      // whatever the body says, so a change that breaks it is an error here
      // and nowhere else.
      const pin = opts.pins?.[d];
      if (pin && code.nodes[d]) {
        const p = fresh(pin, s);
        if (!fitsPin(sc, p) && !liftPinned((code.nodes[d] as NodeOf<"def">).body!, sc, p)) {
          const said = showT(p.type, names, schemeArith(p), [], schemeNeeds(p), p.effectsAt), now = showT(t, names, schemeArith(sc), [], schemeNeeds(sc), sc.effectsAt);
          err(d, said === now && (sc.fractional?.length ?? 0) > (p.fractional?.length ?? 0)
            ? `${nm(d)} is pinned to ${said} at any number, and a number with a fraction part here can't be an Int`
            : `${nm(d)} is pinned to ${said}, and this makes it ${now}`);
        }
        // Inside, the body's types are the pin's too: an input whose only
        // use was cleared is still the Float64 the pin says, and a hole
        // there expects what the pin does.
        else try { s.unify(t, fresh(pin, s).type); } catch (e) { if (!(e instanceof TypeError)) throw e; }
        sc = p;
      }
      info.schemes.set(d, sc);
      mono.delete(d);
      info.typeOf.set(d, sc.type);
    }
  }
  cached?.done();

  // An input of a call. A recursive let (BACKLOG L84): a let is `(name ↦
  // body)(value)`, and a value that's a function may call itself by the
  // name, as ML's `let rec` (monomorphic inside, as there). It's checked for
  // termination like a definition; lift-lets.ts makes it one. The name is
  // in scope in any function a let names, so the palette offers it there
  // before the first call is written.
  function* letValue(n: Call, a: Id, i: number, env: Map<Id, Type>, row: Row): Walk<Type> {
    const f = code.nodes[n.fn], p = f?.kind === "lambda" && code.nodes[a]?.kind === "lambda" ? f.params[i] : undefined;
    if (!p) return yield [a, env, row];
    const self = s.fresh();
    const t = yield [a, new Map(env).set(p, self), row];
    unifyAt(a, self, t);
    if (!terminates(code, [p], () => code.nodes[a] as NodeOf<"lambda">, settledInt)) {
      const r = s.resolve(t);
      try { if (r.t === "fn") s.unifyRow(r.eff, { effs: [DIVERGE], tail: s.next++ }); }
      catch (e) { if (e instanceof EffectError) err(a, `${nm(p)} might not finish, and it is used where only a function that surely finishes fits`); else throw e; }
    }
    return t;
  }

  // A function input whose row some use closes (BACKLOG L29): given to a
  // case whose field says what it does, or to a definition already checked
  // whose input does. That use is made first, so a call of the input
  // before it, under a handler (first, say), puts the input's row inside
  // the call's instead of making the handler's its own; order no longer
  // decides. Only these two uses: their types are known before the body.
  function closingUse(p: Id): Type | null {
    if (!passed || passedFor !== current) {
      passed = new Map();
      passedFor = current;
      for (const x of current.flatMap((d) => subtree(code, d)).map((id) => code.nodes[id])) {
        if (!isCall(x)) continue;
        x.args.forEach((a, i) => { const r = code.nodes[a]; if (r?.kind === "ref" && code.nodes[r.target]?.kind === "binder") passed!.set(r.target, [...(passed!.get(r.target) ?? []), [x, i]]); });
      }
    }
    for (const [c, i] of passed.get(p) ?? []) {
      const f = code.nodes[c.fn], target = f?.kind === "ref" ? code.nodes[f.target] : undefined;
      let t: Type | undefined;
      if (target?.kind === "variant") { const def = owner.get(target.id); if (def && !isEffect(def)) t = dataType(def).fields(target.id)[i]; }
      else if (target?.kind === "def" && info.schemes.has(target.id) && !mono.has(target.id)) { const ft = s.resolve(instantiate(info.schemes.get(target.id)!, s)); if (ft.t === "fn" && ft.params.length === c.args.length) t = ft.params[i]; }
      const r = t && s.resolve(t);
      if (r?.t === "fn" && s.resolveRow(r.eff).tail === null) return r;
    }
    return null;
  }

  // A type's scheme over the variables and rows given, with what each of
  // them must be (a number, plain data, an interface it needs).
  function schemeOf(t: Type, fv: { vars: Set<number>; rows: Set<number> }): Scheme {
    const sc: Scheme = { vars: [...fv.vars], rows: [...fv.rows], type: t, plain: [...fv.vars].filter((v) => s.plain.has(v)), numbers: [...fv.vars].filter((v) => s.numbers.has(v)) };
    const arith = [...fv.vars].filter((v) => s.arith.get(v) === "arith"), ordered = [...fv.vars].filter((v) => s.arith.get(v) === "ordered"), less = [...fv.vars].filter((v) => s.arith.get(v) === "less");
    if (less.length) sc.less = less;
    if (arith.length) sc.arith = arith;
    if (ordered.length) sc.ordered = ordered;
    const fractional = [...fv.vars].filter((v) => s.fractional.has(v));
    if (fractional.length) sc.fractional = fractional;
    const whole = [...fv.vars].filter((v) => s.whole.has(v));
    if (whole.length) sc.whole = whole;
    const decimal = [...fv.vars].filter((v) => s.decimal.has(v));
    if (decimal.length) sc.decimal = decimal;
    const noWorld = [...fv.rows].filter((r) => s.noWorld.has(r));
    if (noWorld.length) sc.noWorld = noWorld;
    const needs = [...fv.vars].flatMap((v) => [...(s.needs.get(v)?.keys() ?? [])].map((i) => [v, i] as [number, Id]));
    if (needs.length) sc.needs = needs;
    return sc;
  }

  // A pinned definition whose body gives a smaller type than its pin says
  // (a Float64 pinned, the body now an Int, or a function's result so):
  // the body is lifted through the canonical embedding (L208c4), as an
  // argument would be, when it then keeps the pin.
  function liftPinned(body: Id, sc: Scheme, p: Scheme): boolean {
    const got = s.zonk(sc.type), want = s.zonk(p.type);
    let e: Id | undefined, from: Type | null, to: Type | null, of: (Type & { t: "fn" }) | undefined, lifted: Type;
    if (got.t === "fn" && want.t === "fn") {
      from = closedType(got.ret); to = closedType(want.ret);
      if (!from || !to || sameType(from, to) || got.params.length !== want.params.length) return false;
      of = got; lifted = { ...got, ret: to };
    } else {
      from = closedType(got); to = closedType(want);
      if (!from || !to || sameType(from, to)) return false;
      lifted = to;
    }
    if (!(e = embeddingOf(from, to)) || !fitsPin({ ...sc, type: lifted }, p)) return false;
    mark(body, e, from, to, of);
    return true;
  }

  // Does a body of type `sc` keep the pin `p`? Its type, instantiated,
  // must unify with the pin's type with the pin's variables held rigid.
  function fitsPin(sc: Scheme, p: Scheme): boolean {
    // A trial over s, thrown away after: a full copy for each pinned
    // definition was most of a big program's check (C67f).
    const t = s.trial();
    const plainArgs = t.plainArgs;
    t.plainArgs = (id, args) => (id.startsWith(`${RIGID}any.`) ? null : plainArgs(id, args));
    const before = t.wanted.length;
    try {
      t.unify(instantiate(sc, t), rigid(p));
      // An interface the body needs must be one the pin says.
      const said = new Set((p.needs ?? []).map(([v, i]) => `${v}|${i}`));
      return t.wanted.slice(before).every((w) => {
        const r = t.resolve(w.t);
        if (r.t !== "con" || !r.id.startsWith(RIGID)) return true;
        return said.has(`${r.id.slice(r.id.lastIndexOf(".") + 1)}|${w.iface}`);
      });
    }
    catch (e) { if (e instanceof TypeError) return false; throw e; }
  }

  // A function in a variable or a definition whose row is already closed
  // (it does these effects and no others) can be used where more may happen: each use
  // gets an open copy, so a field's `view`, closed by the page thunk it's
  // shown in, can still be handed to inverse in a handler that does more.
  // Only the outer row: its parameters keep their types. Koka's `open`
  // (Leijen, "Type directed compilation of row-typed algebraic effects").
  function opened(t: Type): Type {
    const r = s.resolve(t);
    if (r.t !== "fn") return t;
    const row = s.resolveRow(r.eff);
    return row.tail === null ? { ...r, eff: { effs: row.effs, tail: s.next++ } } : t;
  }

  // A call given a definition of the group being checked as a value
  // (map([n − 1], g) inside g) does what the group does, as a call back
  // into it does: under a first, what the first handles stays its own
  // (I909: g(n) = 1 + first(value of(largest of(map([n − 1], g))), else 0)
  // put the first's Choice in g's own row, and print said a Choice was open).
  function handsOver(n: NodeOf<"call">): boolean {
    return (n.args ?? []).some((a) => { const x = code.nodes[a]; return x?.kind === "ref" && current.includes(x.target); });
  }
  function refType(id: Id, target: Id, env: Map<Id, Type>): Type {
    const t = code.nodes[target];
    if (!t) { err(id, "points at nothing"); return s.fresh(); }
    switch (t.kind) {
      case "binder":
        if (handlerNames.has(target)) { err(id, `${nm(target)} is a handler's name, not a value: give it to one of ${nm(handlerNames.get(target)!)}'s operations as its first input`); return s.fresh(); }
        if (env.has(target)) return opened(letSchemes.has(target) ? instantiate(letSchemes.get(target)!, s, id) : env.get(target)!);
        err(id, `${nm(target)} has no value here: it is used outside the function or case that introduces it`);
        return s.fresh();
      case "def":
        if (isTypeDef(target)) { err(id, `${nm(target)} is a type, not a value`); return s.fresh(); }
        if (mono.has(target)) return mono.get(target)!;
        // A definition whose own row came out closed (it stores its
        // continuation in a field that says its effects) is opened the
        // same way, so its callers may do more (BACKLOG I36).
        if (info.schemes.has(target)) return opened(instantiate(info.schemes.get(target)!, s, id));
        return s.fresh();
      case "builtin":
        if (SIGS[target]) { const t = SIGS[target](s), f = ARITH_FIELD[target]; return f ? usedAt(f.iface, f.field, t, id) : t; }
        // A built-in type (Float64, Int, Text, …) used as a value.
        err(id, target.startsWith("type.") ? `${nm(target)} is a type, not a value` : `${nm(target)} has no type`);
        return s.fresh();
      case "variant": {
        const def = owner.get(target)!;
        // An operation: calling it performs the effect. One that never
        // returns has a result of any type, since nobody receives it.
        if (isEffect(def)) {
          const { params, self } = dataType(def);
          const op = code.nodes[target] as NodeOf<"variant">;
          // A file kept open is the library's (L213c): its number never
          // reaches a program, which opens one with with open file.
          if (FILE_OP_IDS.has(target) && insiders && !current.every((d) => insiders.has(d)))
            err(id, `${nm(target)} is private to the library, which keeps a file open only while with open file's body runs: use with open file(path, body), and next line and write line inside it`);
          // Its own type variables are fresh at each call and not in the row (L71a).
          const own = new Map([...params, ...(op.params ?? []).map((p) => [p, s.fresh()] as const)]);
          // A pure effect's operations are functions of their inputs that
          // a host answers (L69d2, FOREIGN.md): the program's word, so it
          // is in no row.
          const pure = !!typedefOf(def)?.pure;
          const eff = pure ? s.freshRow() : s.freshRow([def]);
          if (params.size && !pure) eff.args = { [def]: (self as { args: Type[] }).args };
          return { t: "fn", params: op.fields.map((f) => typeExpr((code.nodes[f] as NodeOf<"field">).type, own)), ret: op.returns ? typeExpr(op.returns, own) : s.fresh(), eff };
        }
        if ((t as NodeOf<"variant">).private && insiders && libraryType(def) && !current.every((d) => insiders.has(d) || library?.has(d)))
          err(id, `${nm(target)} is private to the library, which keeps ${nm(def)}'s rule: build a ${nm(def)} with the library's functions (${SMART[target] ?? "see LIBRARY.md"})`);
        const { self, fields } = dataType(def);
        // A packing case (L256): its own variable is fresh at each use, and
        // must have what the case says; the value is then the type's.
        const pk = packingOf(code, def);
        if (pk && pk.variant === target) {
          const a = s.fresh();
          for (const h of pk.has) s.requireInterface(a, h.iface, id);
          return { t: "fn", params: [a], ret: self, eff: s.freshRow() };
        }
        const fs = fields(target);
        return fs.length ? { t: "fn", params: fs, ret: self, eff: s.freshRow() } : self;
      }
      case "field": {
        const def = owner.get(target)!;
        const { td, self, fields } = dataType(def);
        // A field several cases share (L168, shared-fields.ts): its type on
        // each case that has it, and no answer (Choice) on one without it.
        if (td.variants.length !== 1) {
          const sh = sharing(code, td, target);
          if (sh?.problem) { err(id, `${nm(target)} ${sh.problem}`); return s.fresh(); }
          if (!sh) { err(id, `${nm(target)} belongs to one case of ${nm(def)}; use a match to reach it, or say in the other cases that their field is the same one`); return s.fresh(); }
          const at = ([v, f]: [Id, Id]) => fields(v)[(code.nodes[v] as NodeOf<"variant">).fields.indexOf(f)];
          const ft = at(sh.members[0]);
          for (const m of sh.members.slice(1)) {
            try { s.unify(ft, at(m)); } catch { err(id, `${nm(target)} is shared by cases where it has different types (${nm(m[0])}'s is ${show(at(m))}, not ${show(ft)})`); return s.fresh(); }
          }
          return { t: "fn", params: [self], ret: ft, eff: s.freshRow(sh.total ? [] : [CHOICE]) };
        }
        const i = (code.nodes[td.variants[0]] as NodeOf<"variant">).fields.indexOf(target);
        // An interface's field is its operation, at the type this use
        // needs, which must have an implementation (INTERFACES.md).
        if (td.interface && td.params.length === 1) {
          const a = (self as { args: Type[] }).args[0], op = fields(td.variants[0])[i];
          s.requireInterface(a, def, id);
          info.opAt!.set(id, a);
          const used = usedAt(def, target, op, id);
          return used === op ? opened(op) : used;
        }
        return { t: "fn", params: [self], ret: fields(td.variants[0])[i], eff: s.freshRow() };
      }
      default:
        err(id, `can't refer to a ${t.kind}`);
        return s.fresh();
    }
  }

  // Infers the type of expression `id`. `row` is the effect row of the
  // enclosing function body: every call adds its effects to it.
  // What a want for an interface is reported at (Subst.site): the
  // expression being checked, put back once its parts have been.
  //
  // An expression is walked on a stack of its own, not JavaScript's (I9011):
  // a part of one is asked for with `yield`, answered with its type, so a
  // program may nest as deep as memory holds. A sum of 1,300 terms, as a
  // tool writes one, ran the checker out of stack before.
  function expr(id: Id, env: Map<Id, Type>, row: Row): Type {
    const was = s.site, open: { at: Walk<Type>; id: Id }[] = [];
    try {
      for (let ask: Part = [id, env, row]; ;) {
        s.site = ask[0];
        let given = leaf(...ask);
        if (!given) open.push({ at: exprAt(...ask), id: ask[0] });
        for (;;) {
          const top = open.at(-1);
          if (!top) return given!;
          s.site = top.id;
          const r = top.at.next(given!);
          if (!r.done) { ask = r.value; break; }
          given = r.value;
          open.pop();
        }
      }
    } finally { s.site = was; }
  }
  function* each(ids: Id[], env: Map<Id, Type>, row: Row): Walk<Type[]> {
    const out: Type[] = [];
    for (const a of ids) out.push(yield [a, env, row]);
    return out;
  }
  // A part with no parts of its own: typed at once, with no walk opened.
  function leaf(id: Id, env: Map<Id, Type>, row: Row): Type | null {
    const n = code.nodes[id];
    let t: Type;
    switch (n?.kind) {
      case "lit": {
        // A plain number literal is some Number, whichever its use needs
        // (WHAT-NUMBER-MEANS.md; Haskell's fromInteger and fromRational):
        // arith.ts writes it at that type; when nothing says, a whole one
        // is an Int and one with a fraction part an exact fraction (L299).
        // One with a fraction part isn't an Int, nor is one with a unit
        // (2 s, L252): units are checked on the other Numbers.
        if (!n.of && typeof n.value === "number") {
          const v = s.fresh(false, false, "arith") as { t: "var"; v: number };
          s.literal.add(v.v);
          // (Whole as it was written, L299f: 12345678901234567890.5 isn't,
          // though the Float64 nearest it is.)
          const whole = writtenWhole(n.value, n.digits);
          if (!whole || (n.unit && Object.keys(n.unit).length)) s.fractional.add(v.v);
          else s.whole.add(v.v);
          if (!whole && !(n.unit && Object.keys(n.unit).length)) s.decimal.add(v.v);
          t = v;
        } else t = n.of ? { t: "con", id: n.of, args: [] } : str;
        // A literal at Algebraic is a whole number or top/bottom. arith.ts
        // spells it out.
        if (n.of && WHOLE_LITERALS.has(n.of) && !/^\s*\d+\s*$/.test(String(n.value))) err(id, `${nm(n.of)} is a whole number from 0: ${n.value} isn't one`);
        else if (n.of === ALGEBRAIC_TYPE && !ratioParts(n.value)) err(id, `${JSON.stringify(n.value)} isn't a fraction: write a whole number, or top/bottom with the bottom not 0`);
        // At any other type (Rational too, L207f3), digits as written (a
        // whole number, a decimal, top/bottom), which its Literal or
        // embedding spells out; a bottom of 0 is no number.
        else if (n.of && n.of !== STRING && typeof n.value === "string" && !/^\s*-?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?\s*(\/\s*\d+\s*)?$/i.test(n.value)) err(id, `${JSON.stringify(n.value)} isn't a number`);
        else if (n.of && n.of !== STRING && typeof n.value === "string" && /\/\s*0+\s*$/.test(n.value)) err(id, `${JSON.stringify(n.value)} isn't a fraction: write a whole number, or top/bottom with the bottom not 0`);
        break;
      }
      case "ref": t = refType(id, n.target, env); break;
      case "hole":
        t = s.fresh();
        info.holes.set(id, { expected: t, scope: [...env].map(([b, bt]) => ({ id: b, type: bt })), row, group: current });
        break;
      default: return null;
    }
    info.typeOf.set(id, t);
    return t;
  }
  function* exprAt(id: Id, env: Map<Id, Type>, row: Row): Walk<Type> {
    const n = code.nodes[id];
    let t: Type;
    switch (n?.kind) {
      case "lambda": {
        const inner = new Map(env);
        for (const p of n.params) lambdaParams.add(p);
        const params = n.params.map((p) => { const pt = s.fresh(); inner.set(p, pt); info.typeOf.set(p, pt); return pt; });
        n.params.forEach((p, i) => { const c = closingUse(p); if (c) try { s.unify(params[i], c); } catch (e) { if (!(e instanceof TypeError)) throw e; } });
        n.params.forEach((p, i) => { if (knownInt.has(p)) try { s.unify(params[i], { t: "con", id: INT, args: [] }); } catch (e) { if (!(e instanceof TypeError)) throw e; } });
        const bodyRow = s.freshRow();
        const ret = yield [n.body, inner, bodyRow];
        // Named result ports (L128b): the body gives a tuple of that many,
        // each part named by its binder; one result is the value itself.
        if (n.results?.length && !resultsOf.has(id) && !n.results.every((r) => n.params.includes(r))) {
          const parts = n.results.map((r) => { const rt = s.fresh(); info.typeOf.set(r, rt); return rt; });
          const want: Type = parts.length === 1 ? parts[0] : parts.length <= TUPLE_MAX ? { t: "con", id: tupleType(parts.length), args: parts } : s.fresh();
          if (parts.length > TUPLE_MAX) err(id, `a function gives at most ${TUPLE_MAX} results`);
          else unifyAt(n.body, want, ret, `this function gives ${parts.length} results`);
        }
        t = { t: "fn", params, ret, eff: bodyRow };
        // A definition with results (L128d2, PORTS §3): its body is a
        // condition on all its ports, and the definition is the function
        // of its declared direction, its inputs to its results.
        // A lambda inside a body whose results are among its inputs is a
        // relation written where it is used (L225e): a condition on its
        // ports, typed as the function of its declared direction, as a
        // definition with results is.
        const own = !resultsOf.has(id) && n.results?.length && n.results.every((r) => n.params.includes(r)) ? n.results : undefined;
        if (own) unifyAt(n.body, bool, ret, "a function whose results are among its inputs is a condition on its ports");
        const rs = resultsOf.get(id) ?? own;
        if (rs) {
          if (!own) predicates.set(id, t);
          const part = (p: Id) => params[n.params.indexOf(p)] ?? s.fresh();
          const outs = rs.map(part);
          if (outs.length > TUPLE_MAX) err(id, `a function gives at most ${TUPLE_MAX} results`);
          t = { t: "fn", params: n.params.filter((p) => !rs.includes(p)).map(part), ret: outs.length === 1 ? outs[0] : outs.length <= TUPLE_MAX ? { t: "con", id: tupleType(outs.length), args: outs } : s.fresh(), eff: bodyRow };
        }
        break;
      }
      case "call": {
        if (isUse(n)) {
          t = yield* solveType(n, env, row);
          break;
        }
        // An operation given a handler's name first (L213b): that handler
        // answers it, so its row has the effect tagged with the name.
        const named = handlerNames.size ? yield* namedOperation(n as Call, env, row) : null;
        if (named) { t = named; break; }
        // gradient(f) needs f's type first: which record it's over. In
        // gradient(f)(p), p's type says so too, when f is generic.
        const isGradient = (c: Node | undefined) => isCall(c) && c.args.length === 1 && code.nodes[c.fn]?.kind === "ref" && GRADIENTS.has((code.nodes[c.fn] as NodeOf<"ref">).target);
        const gradient = isGradient(n);
        const applied = isGradient(code.nodes[n.fn]) ? yield* each(n.args, env, row) : null;
        if (applied?.length === 1) {
          // gradient(f)(3): a number written there is a Float64 here, so
          // which record the slope is over is known now.
          const a = s.resolve(applied[0]);
          if (a.t === "var" && s.arith.has(a.v) && code.nodes[n.args[0]]?.kind === "lit") s.unify(a, num);
          at.set(n.fn, applied[0]);
        }
        const early = gradient ? yield* each(n.args, env, row) : null;
        // A let's value that is a function, `(name ↦ body)(value)`: worked
        // out before the body, and generic in what nothing around it fixes,
        // as a definition is (BACKLOG L224, Hindley–Milner's let). Only a
        // function written there (ML's value restriction): it does nothing
        // until called, so each use may take it at a type of its own.
        const fnLam = code.nodes[n.fn];
        if (fnLam?.kind === "lambda") for (const [i, p] of fnLam.params.entries()) { letBinders.add(p); if (n.args[i]) letGiven.set(p, n.args[i]); }
        const pre = new Map<number, Type>();
        if (!early && !applied && fnLam?.kind === "lambda" && fnLam.params.length === n.args.length) for (const [i, a] of n.args.entries()) {
          if (code.nodes[a]?.kind !== "lambda") continue;
          letFns.add(fnLam.params[i]);
          const t = yield* letValue(n, a, i, env, row);
          pre.set(i, t);
          const around = { vars: new Set<number>(), rows: new Set<number>() };
          for (const bt of env.values()) freeVars(bt, s, around.vars, around.rows);
          for (const mt of mono.values()) freeVars(mt, s, around.vars, around.rows);
          for (const w of s.wanted) freeVars(w.t, s, around.vars, around.rows);
          for (const c of s.subs) for (const r of [c.from, c.to]) { const tail = s.resolveRow(r).tail; if (tail !== null) around.rows.add(tail); }
          const rt = s.resolveRow(row).tail;
          if (rt !== null) around.rows.add(rt);
          const own = freeVars(t, s);
          // Its types only, not its rows: what the function does is one
          // row for all its uses, as the compiled code calls it one way
          // (the core IR's worklet runs an action as a generator or not by
          // the lambda's own row).
          const vars = new Set([...own.vars].filter((v) => !around.vars.has(v)));
          if (vars.size) letSchemes.set(fnLam.params[i], schemeOf(s.zonk(t), { vars, rows: new Set() }));
        }
        const subsBefore = s.subs.length;
        const f0 = smoothDerivative(n) ?? (early && smoothGradient(n, early[0])) ?? listOfType(n) ?? (yield [n.fn, env, row]);
        // A definition with results given all its ports is the condition
        // on them (L128d2), as inside another relation: polar(r, t, x, y).
        const fnNode = code.nodes[n.fn], cd = fnNode?.kind === "ref" ? code.nodes[fnNode.target] : undefined;
        const f = cd?.kind === "def" && conditionResults(code.nodes, cd.id)?.length && cd.body && resultsOf.has(cd.body) && (code.nodes[cd.body] as NodeOf<"lambda">).params.length === n.args.length ? asPredicate(f0, cd.id) : f0;
        for (let i = subsBefore; i < s.subs.length; i++) s.subs[i].at ??= id;
        // A function written as an input whose own input the call's other
        // inputs say is an Int (map(counts, (x) => divide(x, 2)): the list
        // says x is one) is checked knowing it (L299v), so a divide in it
        // lifts the Int as it does anywhere (L299t). The other inputs are
        // worked out first and met with the callee's in a trial.
        let args: Type[] = early ?? applied ?? [];
        if (!early && !applied) {
          const ft = s.resolve(f), written = n.args.map((a, i) => !pre.has(i) && code.nodes[a]?.kind === "lambda");
          const out = args;
          const first = ft.t === "fn" && ft.params.length === n.args.length && written.includes(true) && written.includes(false);
          for (const [i, a] of n.args.entries()) if (!first || !written[i]) out[i] = pre.get(i) ?? (fnLam?.kind === "lambda" ? yield* letValue(n, a, i, env, row) : yield [a, env, row]);
          if (first) {
            let known: Subst | null = s.trial();
            try { n.args.forEach((_, i) => { if (!written[i]) known!.unify(ft.params[i], out[i]); }); }
            catch (e) { if (!(e instanceof TypeError)) throw e; known = null; }
            for (const [i, a] of n.args.entries()) {
              if (!written[i]) continue;
              const want = known?.zonk(ft.params[i]), lam = code.nodes[a] as NodeOf<"lambda">;
              if (want?.t === "fn" && want.params.length === lam.params.length) want.params.forEach((q, j) => { if (q.t === "con" && q.id === INT) knownInt.add(lam.params[j]); });
              out[i] = yield* letValue(n, a, i, env, row);
            }
          }
        }
        const ret = s.fresh();
        // A search's call does what its function does besides Choice, and
        // the code beside it may do more: its row goes inside this one.
        const search = code.nodes[n.fn]?.kind === "ref" && SEARCHES.has((code.nodes[n.fn] as NodeOf<"ref">).target);
        const callRow = search ? s.freshRow() : row;
        if (search) s.subs.push({ from: callRow, to: row, at: id });
        let fr = s.resolve(f);
        // A definition that runs a function it's given backwards (the
        // prelude's inverse) has Choice and Diverge for any function. Given
        // a function known here, the modes can say what it does with that
        // one: no Diverge when it ends, no Choice when it gives exactly one
        // answer (BACKLOG L29, L47). The same for the function such a
        // definition gives back, run forward (the prelude's conjugate).
        const given = code.nodes[n.fn];
        if (fr.t === "fn" && given?.kind === "ref" && info.schemes.has(given.target) && fr.params.length === args.length) {
          const searches = (t: Type) => { if (t.t !== "fn") return null; const r = s.resolveRow(t.eff); return r.effs.includes(CHOICE) || r.effs.includes(DIVERGE) ? r : null; };
          const ret = s.resolve(fr.ret);
          const r = searches(fr), rr = searches(ret);
          if (r || rr) {
            const spec = new Map<number, Fn>();
            // A case with no fields, or a value named, is no function: `[]`
            // given to a loop had all it calls worked out again for it.
            n.args.forEach((a, i) => {
              if (s.resolve(args[i]).t !== "fn") return;
              const x = code.nodes[a], t = x?.kind === "ref" ? code.nodes[x.target] : undefined;
              if (x?.kind === "lambda") spec.set(i, { k: "lambda", id: a });
              else if (t && (t.kind === "def" || t.kind === "builtin" || t.kind === "variant") && !(t.kind === "def" && isTypeDef(t.id))) spec.set(i, { k: t.kind, id: t.id });
            });
            // Only for functions that don't act: one that does can't be run
            // backwards at all, and is refused as before.
            const acts = [...spec.keys()].some((i) => { const t = s.resolve(args[i]); return t.t === "fn" && s.resolveRow(t.eff).effs.some((e) => e !== CHOICE && e !== DIVERGE); });
            const dropped = (row: Row, v: ReturnType<ReturnType<typeof analyzer>["ofMode"]> | null): Row | null => {
              const drop = v && !v.stuck.length && !v.dynamic.length ? [...(v.ends ? [DIVERGE] : []), ...(v.ends && determinism(v.answers) === "det" ? [CHOICE] : [])] : [];
              return drop.length ? { ...row, effs: row.effs.filter((e) => !drop.includes(e)) } : null;
            };
            if (spec.size && !acts) {
              // A published definition's answer, kept, needs no analyzer.
              const ports = args.map((_, i) => String(i));
              const asked = r ? keptMode(code, names, given.target, ports, spec) : null, back = rr && ret.t === "fn" ? keptReturned(names, given.target, spec) : null;
              const an = () => (modes ??= analyzer(code, names));
              const mine = r && dropped(r, asked !== undefined ? asked : seenVerdict(code, "mode", given.target, ports, spec, () => an().ofMode(given.target, ports, spec)));
              const theirs = rr && ret.t === "fn" && dropped(rr, back !== undefined ? back : seenVerdict(code, "returned", given.target, [], spec, () => an().ofReturned(given.target, spec)));
              if (mine || theirs) { fr = { ...fr, ...(mine ? { eff: mine } : {}), ...(theirs && ret.t === "fn" ? { ret: { ...ret, eff: theirs } } : {}) }; (info.byBody ??= new Map()).set(id, given.target); }
            }
          }
        }
        // `/`, `sqrt`, `log`, `^` and `mod` have no answer at some inputs,
        // so Choice, unless the inputs here are known to be fine (L125b).
        if (fr.t === "fn" && given?.kind === "ref" && PARTIAL[given.target]) {
          const r = s.resolveRow(fr.eff);
          // An interface's operation (Division's divide) takes its Choice
          // once its type is known (Subst.effectsAt): answered here, it
          // never does.
          const later = s.effectsAt.findIndex((e) => e.at === given.id);
          if ((r.effs.includes(CHOICE) || later >= 0) && always(id)) {
            if (later >= 0) s.effectsAt.splice(later, 1);
            fr = { ...fr, eff: { ...r, effs: r.effs.filter((e) => e !== CHOICE) } };
            info.answered!.add(id);
          }
        }
        // A definition whose only Choice is such a builtin's, called with
        // inputs that answer it (period(1, 9.81)), has none here (L125b).
        else if (fr.t === "fn" && given?.kind === "ref" && code.nodes[given.target]?.kind === "def" && info.schemes.has(given.target)) {
          const r = s.resolveRow(fr.eff);
          // Its divides at a type it is given (over(x, y) = divide(x, y),
          // its row's "a's Division") are a Choice once that type is known:
          // answered here by these inputs, they bring none either (L299k:
          // over(1, 4) at a Float64 said unhandled Choice, where x / d ran).
          const later = s.effectsAt.some((e) => e.at === given.id && e.iface === DIVISION);
          if (r.effs.includes(CHOICE) || later) {
            if (always(id)) {
              if (later) s.effectsAt = s.effectsAt.filter((e) => !(e.at === given.id && e.iface === DIVISION));
              fr = { ...fr, eff: { ...r, effs: r.effs.filter((e) => e !== CHOICE) } }; info.answered!.add(id);
            }
          }
        }
        // One value given for several inputs (PORTS-2026-11-01.md §1, L128):
        // the inputs are one tuple, so f(p) is f(x, y) when p is an (x, y).
        // A function's one input is never a tuple of one, so this can't be
        // read two ways (Swift's SE-0110 problem).
        if (fr.t === "fn" && args.length === 1 && fr.params.length >= 2 && fr.params.length <= TUPLE_MAX) {
          const whole: Type = { t: "con", id: tupleType(fr.params.length), args: fr.params };
          try { s.trial().unify(args[0], whole); }
          catch { err(n.args[0], `${callee(n)} takes ${fr.params.length} inputs: given one, it needs ${show(whole)} here, got ${show(args[0])}`); t = fr.ret; break; }
          // A number written there is one input, not a tuple of all of them
          // (I558: g(1) with g(a, b) ran as g(1, 1), since a tuple of
          // numbers is a Number).
          // Nor is a number reached by name or worked out (I2067: with
          // turn = 2 · π / rate, multiply(turn) made turn a pair of
          // numbers and multiplied them): a type not settled yet that
          // only a number has. A step's value is typed after the steps that
          // use it, so there it is read off: numbers written out.
          const one = s.resolve(args[0]);
          if (code.nodes[n.args[0]]?.kind === "lit" || (one.t === "var" && (s.arith.get(one.v) === "arith" || onlyNumber(n.args[0])))) { err(id, `${callee(n)} takes ${fr.params.length} inputs, given 1`); t = fr.ret; break; }
          const a0 = code.nodes[n.args[0]];
          if (a0?.kind === "ref" && s.resolve(args[0]).t === "var") spreadNames.push({ name: nm(a0.target), callee: callee(n), whole, count: fr.params.length });
          s.unify(args[0], whole);
          info.spread!.add(id);
          args = fr.params;
        }
        if (fr.t === "fn" && fr.params.length !== args.length) {
          err(id, `${callee(n)} takes ${fr.params.length} input${fr.params.length === 1 ? "" : "s"}, given ${args.length}`);
          t = fr.ret;
          break;
        }
        // Which inputs are some Number not yet known, for the message if
        // one is given where something else goes.
        // A number, or an action giving one: first(x, else 2) gives first
        // () => 2 (I140).
        const given0 = (t: Type): Type => { const r = s.resolve(t); return r.t === "fn" && !r.params.length ? given0(r.ret) : r; };
        const someNumber = args.map((a) => { const r = given0(a); return r.t === "var" && s.arith.has(r.v); });
        // Inputs with a number somewhere inside (a list of them), before
        // the call's unification settles them (I230).
        const holdsNumber = (t: Type, depth = 0): boolean => { const r = s.resolve(t); return depth < 8 && (r.t === "var" ? s.arith.has(r.v) : r.t === "con" && r.args.some((x) => holdsNumber(x, depth + 1))); };
        const numberIn = args.map((a) => holdsNumber(a));
        // A call back into the group being checked (a recursive call) has
        // its inputs checked after the group's bodies (BACKLOG I118): the
        // body's own uses fix the types first, so a wrong recursive call is
        // blamed, not a right use that came after it.
        const back = given?.kind === "ref" && current.includes(given.target) && fr.t === "var";
        const params = back ? args.map(() => s.fresh()) : args;
        if (back) recursiveCalls.push({ call: n, at: id, params, args });
        if (!back && fr.t === "fn" && fr.params.length === params.length) liftThrough(n, given?.kind === "ref" ? given.target : null, fr, params);
        // What each use of a name asks of it, before they are made one
        // (oddOnesOut).
        if (!back && fr.t === "fn") n.args.forEach((a, i) => {
          const r = code.nodes[a], p = fr.t === "fn" ? fr.params[i] : undefined;
          if (r?.kind !== "ref" || !p || code.nodes[r.target]?.kind !== "binder" || s.resolve(p).t !== "con") return;
          added(fits, r.target, { at: a, callee: taker(n, i), type: p, to: inputOf(n, a) });
        });
        const reshapedBefore = s.reshaped;
        // What a search is given gives, before the call can open a Choice in
        // it: an Optional where it performs none is a value, not a search.
        const searched = search && args.length ? s.resolve(args[0]) : undefined;
        const optionalGiven = searched?.t === "fn" && (() => { const r = s.resolve(searched.ret); return r.t === "con" && r.id === OPTIONAL; })() && !s.resolveRow(searched.eff).effs.includes(CHOICE);
        try {
          s.tupleOf = tupleType;
          // A function value whose row is closed (a field's `(Int) -> Int`)
          // does only what it names: its row goes inside this one, as a
          // search's does, so this code may do more beside the call (I153).
          let here = callRow;
          if (!search && ((fr.t === "fn" && s.resolveRow(fr.eff).tail === null) || (given?.kind === "ref" && letFns.has(given.target)))) { here = s.freshRow(); s.subs.push({ from: here, to: row, at: id }); }
          // A call back into the group does what the group does, which goes
          // inside the row here rather than being it: under a first or an
          // attempt, what they handle stays theirs, not the group's
          // (k(n) = first(if n < 1 then one of([1]) else k(n − 1), else 0)
          // said Choice). Outside a search's body the two are made one at
          // the group's end (backRows), as before.
          else if (!search && ((given?.kind === "ref" && current.includes(given.target)) || handsOver(n))) { here = s.freshRow(); const c = { from: here, to: row, at: id }; s.subs.push(c); backRows.push(c); }
          // A call of a lambda's input called under a search and outside
          // one, whose row nothing has fixed yet: settled with the group
          // (insideCalls).
          else if (!search && given?.kind === "ref" && mixedCalls.has(id) && lambdaParams.has(given.target) && !letBinders.has(given.target) && (fr.t === "var" || (fr.t === "fn" && (() => { const r = s.resolveRow(fr.eff); return r.tail !== null && !r.effs.length; })()))) { here = s.freshRow(); insideCalls.push({ e: here, around: callRow, at: id }); }
          // An interface's operation used inside an input, its type settled
          // since (inverse((x) => square root(2) / x, y), the ÷ an
          // Algebraic's once y is read): what it does goes in its row before
          // this call takes the input, or a search here (all, first) let it
          // through and the Choice was left unhandled (L327).
          if (s.effectsAt.length) usesDo(false);
          // One whose number type is still open (inverse((x) => mod(x, 0),
          // 0), x's type made its default after the check): any type it
          // may be has no answer at some inputs, so its Choice is the
          // search's to handle, here, before the search takes it (I415).
          if (search && s.effectsAt.length) choicesIn(n.args);
          try {
            try { s.unify(fr, { t: "fn", params, ret, eff: here }); }
            catch (e) { if (!(e instanceof TypeError) || e.constructor !== TypeError || back || fr.t !== "fn" || fr.params.length !== params.length || !liftLate(n, fr, params)) throw e; s.unify(fr, { t: "fn", params, ret, eff: here }); }
          } finally { s.tupleOf = null; }
          if (s.reshaped > reshapedBefore) reshape(n, f, args, s.reshaped - reshapedBefore);
          // A definition handed over as a value, its type settled by what
          // takes it (gradient(g), g's divide now a Float64's): what it does
          // goes in its row here. Left to the end, the row had by then
          // become the one a search around this call lets through, and
          // first(gradient(g)(p), else …) said unhandled Choice (L299k).
          if (s.effectsAt.length && s.effectsAt.some((e) => n.args.includes(e.at))) usesDo(false, n.args);
        } catch (e) {
          // A search given an Optional (I260, round 16's M1): first(largest
          // of(hs), else 0.0 m) was "first needs Optional a here, and a
          // number isn't one", blaming the default.
          if (optionalGiven)
            err(n.args[0], `${callee(n)} searches: it takes what gives answers (a Choice, as one of does), and this is an Optional. value of(…) gives an Optional's value as the answer, or match it on none and some`);
          else if (e instanceof WorldError) {
            // The callee acting itself, or a function it's given that it
            // runs under its Choice?
            const ft = s.resolve(f);
            const given = ft.t === "fn" ? ft.params.findIndex((p, i) => { const t = s.trial(); try { t.unify(p, args[i]); return false; } catch (x) { return x instanceof WorldError; } }) : -1;
            if (given >= 0) acting(() => err(n.args[given], `this does ${effName(e)} while a Choice is open (${callee(n)} runs it under one), so it would act on paths that are later abandoned: handle the Choice first and act on its result`));
            else err(id, worldMessage(callee(n), e));
          }
          else if (e instanceof EffectError) err(id, `${callee(n)} performs ${effName(e)}, which nothing here handles`);
          else if (e instanceof NumbersError) err(id, `${callee(n)} works only on records of Float64s (Float64, or one case whose fields are all Float64s)`);
          else if (e instanceof ArithError) {
            // A number given where something else goes, or a function on
            // numbers given something else.
            const ft = s.resolve(f);
            const given = ft.t === "fn" ? ft.params.findIndex((p, i) => {
              const want = given0(p);
              // Or a function's place (I539: map(xs, 1) said map works only
              // on a Number).
              return someNumber[i] && ((want.t === "con" && !isNumberType(want)) || (want.t === "fn" && want.params.length > 0));
            }) : -1;
            // Numbers in one input (a list of them) and a function given
            // beside it that takes something else (I230: for each([1, 2],
            // (n) => print(n)) said for each works only on a Number).
            const fnTakes = (t: Type): Type | undefined => { const r = s.resolve(t); return r.t === "fn" ? r.params.map((x) => s.resolve(x)).find((x) => x.t === "con" && !isNumberType(x)) : undefined; };
            const fnAt = given < 0 && numberIn.some(Boolean) ? args.findIndex((a) => !!fnTakes(a)) : -1;
            if (given >= 0 && ft.t === "fn") err(n.args[given], `${callee(n)} needs ${given0(ft.params[given]).t === "fn" ? "a function " : ""}${show(given0(ft.params[given]))} here, and a number isn't one${asExtended(given0(ft.params[given]))}`);
            else if (fnAt >= 0) err(n.args[fnAt], `${callee(n)} gives this numbers, and it takes ${show(fnTakes(args[fnAt])!)}`);
            else {
              // An input that is no number but has one written inside where
              // the callee's type has something else (I924: r(m) = value
              // at(m, "a") given put(empty map, 1, 2) said "r works only on
              // a Number"; the failed unify already wrote Text over the key,
              // so the input's type can't say where).
              // A number written whose type the clash made something else.
              const misplaced = (x: Id) => { const l = code.nodes[x], t = info.typeOf.get(x); if (l?.kind !== "lit" || typeof l.value !== "number" || !t) return false; const r = s.resolve(t); return r.t === "con" && !isNumberType(r); };
              const inner = ft.t === "fn" ? ft.params.findIndex((p, i) => { const w = s.resolve(p); const a = code.nodes[n.args[i]]; return w.t === "con" && !isNumberType(w) && a?.kind !== "lit" && subtree(code, n.args[i]).some(misplaced); }) : -1;
              if (inner >= 0 && ft.t === "fn") err(n.args[inner], `${callee(n)} needs ${show(ft.params[inner])} here, and this has a number where that type has something else`);
              else if (n.args.length === 1 && taker(n, 0) !== callee(n)) err(n.args[0], `${taker(n, 0)} needs ${ARITH_WHAT[e.kind]} here, got ${show(args[0])}`);
              else err(id, `${callee(n)} works only on ${ARITH_WHAT[e.kind]}`);
            }
          }
          // I1122: 2 m · length(xs) said "a number with a fraction part":
          // a number with a unit is a Float64, whole or not.
          else if (e instanceof FractionError) err(id, n.args.some((a) => { const x = code.nodes[a]; return x?.kind === "lit" && !!x.unit && Object.keys(x.unit).length > 0; }) ? `${callee(n)} needs an Int here, and a number with a unit is a Float64: as float64(n) turns an Int into one` : `${callee(n)} needs an Int here, and a number with a fraction part can't be one`);
          else if (e instanceof PlainError) err(id, `${callee(n)} works only on plain data (no functions inside), and this has functions in it`);
          else if (e instanceof TypeError) {
            // Find the argument that's wrong, for a useful message.
            const ft = s.resolve(f);
            // A function given itself, f(f): its input would be its own
            // type, which holds itself (I922: said "f is a, not a function").
            const fr = code.nodes[n.fn], self = fr?.kind === "ref" && n.args.some((a) => { const r = code.nodes[a]; return r?.kind === "ref" && r.target === fr.target; });
            if (ft.t !== "fn" && /infinite type/.test(e.message)) err(id, self ? `${callee(n)} is given itself here, so its input would have its own type, a type that holds itself` : `${callee(n)} would need a type that holds itself here`);
            else if (ft.t !== "fn") err(id, `${code.nodes[n.fn].kind === "ref" ? callee(n) : "this"} is ${show(f)}, not a function`);
            else {
              const bad = ft.params.flatMap((p, i) => { try { s.trial().unify(p, args[i]); return []; } catch { return [i]; } });
              const found = bad.length > 0, conOf = (i: number) => { const r = s.resolve(args[i]); return r.t === "con" ? r.id : null; };
              // A written list's first item fixed what it holds: where most
              // of the others are another type, it is the odd one (I2070).
              const listed = fr?.kind === "ref" && fr.target === S.listOf && bad.length * 2 > n.args.length && conOf(bad[0]) !== null && bad.every((i) => conOf(i) === conOf(bad[0]));
              if (listed) args.forEach((a, i) => { if (!bad.includes(i)) clash(n, n.args[i], taker(n, i), args[bad[0]], a); });
              // Two inputs each where the other goes are one mistake, said
              // once (I2072), as Helium says it (Heeren, Hage and Swierstra).
              else if (bad.length === 2 && fitsSwapped(ft.params, args, bad[0], bad[1])) {
                const [i, j] = bad;
                clash(n, n.args[i], taker(n, i), ft.params[i], args[i], lookSwapped(i, j));
              }
              else for (const i of bad) {
                const g = show(args[i]);
                clash(n, n.args[i], taker(n, i), ft.params[i], args[i], show(ft.params[i]) === "Algebraic" && /^Float(64|32)$/.test(g) ? `: an Algebraic is exact, as square root gives; a ${g}'s square root is sqrt(x)` : "");
              }
              // Every input fits, so it's the effects: an effect's type
              // argument here differs from the one it has around this call
              // (Yield Int there, Yield Text here).
              if (!found) err(id, `${callee(n)} is ${show(ft)} here, and its effects don't fit the ones around it: an effect is used at two types`);
            }
          } else throw e;
        }
        // An update needs to know which field it changes, so its first input
        // is a field or a path of them, written in place (or a hole, still
        // to be filled with one).
        if (code.nodes[n.fn]?.kind === "ref" && (code.nodes[n.fn] as NodeOf<"ref">).target === SET && n.args.length && !fieldPath(code, n.args[0], true)
          && !fieldPaths(code, n.args[0], true) && !info.errors.some((e) => e.id === n.args[0])) {
          // A general function reading its record through fields (L20) is
          // run backwards with the rest of the record kept: it may have no
          // answer, or several (set-through.ts).
          if (readPaths(code, n.args[0])) choice(id, row, [CHOICE], "setting through a function runs it backwards, which may give several answers or none (Choice), which nothing here handles");
          else err(n.args[0], "set needs a field here, a path of fields such as (p) ↦ p.address.city, several as a tuple, (m) ↦ (m.pc, m.steps), none twice or inside another, or a function that reads the record only through its fields, (b) ↦ b.width · 2");
        }
        // Set through fields several cases share (L168, L168b): the value
        // with the field changed on a case that has it, no answer on one
        // without, at any step of a path. Not in a tuple of paths yet.
        if (code.nodes[n.fn]?.kind === "ref" && (code.nodes[n.fn] as NodeOf<"ref">).target === SET && n.args.length) {
          const one = fieldPath(code, n.args[0]);
          const shared = (f: Id) => { const d = owner.get(f), td = d ? code.nodes[(code.nodes[d] as NodeOf<"def">).body!] : undefined; return td?.kind === "typedef" && td.variants.length > 1 ? td : null; };
          if (one) {
            const partial = one.find((f) => { const td = shared(f), sh = td && sharing(code, td, f); return sh && !sh.problem && !sh.total; });
            if (partial) choice(id, row, [CHOICE], `setting ${nm(partial)} has no answer on a case without it (Choice), which nothing here handles`);
          } else if ((fieldPaths(code, n.args[0])?.flat() ?? []).some(shared)) {
            err(n.args[0], "set through a field several cases share takes one path, not a tuple of them: set each in turn");
          }
        }
        if (code.nodes[n.fn]?.kind === "ref" && (code.nodes[n.fn] as NodeOf<"ref">).target === CELL_OPS.path && n.args.length && !placePath(code, n.args[0], true)
          && !info.errors.some((e) => e.id === n.args[0])) {
          err(n.args[0], "path needs a field here, a path of fields such as (t) ↦ t.address.city, or (t) ↦ t for the whole");
        }
        t = ret;
        break;
      }
      case "match":
      case "fold":
        t = yield* cases(n, env, row);
        break;
      default:
        err(id, `a ${n?.kind ?? "missing node"} is not an expression`);
        t = s.fresh();
    }
    info.typeOf.set(id, t);
    return t;
  }

  // derivative(f) where derive.ts can read every slope of f, which is
  // written right there: its result fails only where f does, so it has f's
  // effects and no Choice (src/lang/derive.ts, smoothDerivative). Any other
  // derivative(f) takes the builtin's own type, Choice included.
  // A written list (L181): `list of` with n inputs takes n items of one type.
  function listOfType(n: Call): Type | null {
    const f = code.nodes[n.fn];
    if (f?.kind !== "ref" || f.target !== S.listOf) return null;
    const a = s.fresh();
    const t: Type = { t: "fn", params: n.args.map(() => a), ret: { t: "con", id: LIST, args: [a] }, eff: s.freshRow() };
    info.typeOf.set(n.fn, t);
    return t;
  }

  function smoothDerivative(n: Call): Type | null {
    const head = code.nodes[n.fn];
    if (head?.kind !== "ref" || head.target !== S.derivative || n.args.length !== 1 || !hasSmoothDerivative(code, n.args[0])) return null;
    const e = s.freshRow();
    const t: Type = { t: "fn", params: [{ t: "fn", params: [num], ret: num, eff: e }], ret: { t: "fn", params: [num], ret: num, eff: e }, eff: s.freshRow() };
    info.typeOf.set(n.fn, t);
    return t;
  }

  // gradient(f) the same way, once f's type says which record it takes:
  // over a record of Float64s, every part's slope must be readable; over a
  // Float64, it's derivative.
  function smoothGradient(n: Call, ft: Type): Type | null {
    const point = at.get(n.id);
    if (point) { const fr = s.resolve(ft); if (fr.t === "fn" && fr.params.length === 1) { try { s.trial().unify(fr.params[0], point); s.unify(fr.params[0], point); } catch { /* reported at the call */ } } }
    const f = s.zonk(ft);
    // value and gradient gives f(p) with the slopes.
    const given = (r: Type): Type => ((code.nodes[n.fn] as NodeOf<"ref">).target === S.valueAndGradient ? { t: "con", id: PAIR, args: [num, r] } : r);
    if (f.t !== "fn" || f.params.length !== 1) return null;
    const r = f.params[0];
    if (r.t !== "con") return null;
    // Over an array of Float64s, in one pass back (pullback.ts, L285): its
    // slopes are an array too, and may fail where a slope can't be read.
    // Over an array of another Number written there (Dual: forward over
    // reverse), the same pass at that number.
    // Over a Tensor the same, its slopes a tensor of its shape.
    if (r.id === ARRAY || r.id === TENSOR) {
      const item = s.resolve(r.args[0]);
      if (item.t !== "con") { try { s.unify(r.args[0], num); } catch { return null; } }
      else if (item.t === "con" && item.args.length) return null;
      const el = s.zonk(r.args[0]);
      const e = s.freshRow();
      const pair = (code.nodes[n.fn] as NodeOf<"ref">).target === S.valueAndGradient ? { t: "con" as const, id: PAIR, args: [el, r] } : r;
      const t: Type = { t: "fn", params: [{ t: "fn", params: [r], ret: el, eff: e }], ret: { t: "fn", params: [r], ret: pair, eff: { effs: [CHOICE], tail: e.tail } }, eff: s.freshRow() };
      info.typeOf.set(n.fn, t);
      return t;
    }
    if (r.id === NUMBER ? !hasSmoothDerivative(code, n.args[0]) : !hasSmoothGradient(code, n.args[0], recordVariant(code, r.id) ?? "")) return null;
    const e = s.freshRow();
    const t: Type = { t: "fn", params: [{ t: "fn", params: [r], ret: num, eff: e }], ret: { t: "fn", params: [r], ret: given(r), eff: e }, eff: s.freshRow() };
    info.typeOf.set(n.fn, t);
    return t;
  }

  // A relation used in one direction: given ports are numbers, solved ports
  // are numbers bound in the body, and Choice unless the answer is unique.
  // A function run backwards by the relational interpreter instead takes
  // its port types from the function's own type.
  // A function of n ≥ 2 inputs given where a function of one n-tuple goes,
  // or the other way round (L137): unification let the two shapes meet, so
  // the input is marked for a wrapper (spread.ts), (p ↦ f(p.first,
  // p.second)) or ((x, y) ↦ f(tuple(x, y))). Only an input given right
  // here can be wrapped: a meeting deeper inside (a list of functions) is
  // refused, as before.
  function reshape(n: Call, f: Type, args: Type[], count: number) {
    const ft = s.resolve(f);
    const params = ft.t === "fn" ? ft.params : [];
    let found = 0;
    n.args.forEach((a, i) => {
      const given = s.resolve(args[i] ?? { t: "var", v: -1 }), want = params[i] ? s.resolve(params[i]) : null;
      if (given.t !== "fn" || want?.t !== "fn" || given.params.length === want.params.length) return;
      const size = Math.max(given.params.length, want.params.length);
      info.reshape!.set(a, { size, tupled: given.params.length > 1 });
      found++;
    });
    if (found < count) err(n.args.length ? n.args[0] : n.id, `${callee(n)} is given a function of several inputs where a function of one tuple goes (or the other way round) inside other data, which can't be wrapped here`);
  }

  function* solveType(n: Use, env: Map<Id, Type>, row: Row): Walk<Type> {
    const inner = new Map(env);
    // An interface's field with results (POLAR.md, L97c): the type's own
    // definition answers it, in the direction the field declares, with one
    // answer. Ports are positions.
    const field = code.nodes[useTarget(code.nodes, n)];
    if (!field) { err(n.fn, "points at nothing"); return s.fresh(); }
    const fp = field?.kind === "field" ? fieldPorts(code.nodes, field) : null;
    if (field?.kind === "field" && fp) {
      const { ins, outs } = fp;
      const given = Object.keys(n.given).filter((k) => k !== "out").map(Number);
      const port = (i: number) => portNames(code.nodes, field)?.[i] ?? String(i);
      if (given.length !== ins.length || !ins.every((i) => given.includes(i)) || !Object.keys(bindsOf(n)).every((k) => outs.includes(Number(k))))
        err(n.id, `${nm(useTarget(code.nodes, n))} gives ${outs.map(port).join(", ")} from ${ins.map(port).join(", ")}`);
      yield* relationalSolve(n, env, row, inner, false, undefined, true);
      return yield* useResult(n, inner, row);
    }
    // A given that is an Int makes the solve a whole-number one (L38),
    // found from its type, not from how the function is written.
    const givenTypes = new Map<string, Type>();
    for (const [k, g] of Object.entries(n.given)) givenTypes.set(k, yield [g, env, row]);
    if ([...givenTypes.values()].some((t) => { const r = s.resolve(t); return r.t === "con" && r.id === INT; })) solvesInWholeNumbers(code, n.id);
    let p: ReturnType<typeof planSolve> | null = null;
    try { p = planSolve(code, n); } catch (e) {
      // solve.ts says which function by its id; the message names it.
      const t = useTarget(code.nodes, n), m = (e as Error).message;
      errOn([t], n.id, m.startsWith(`${t} `) ? `${nm(t)}${m.slice(t.length)}` : m);
    }
    if (p?.mode === "relational") {
      // Whether this direction ends is its mode's (modes.ts, MODES.md):
      // Diverge only when the search may go on forever, and a direction
      // nothing pins down is an error here rather than a search that never
      // gives an answer.
      const v = solveMode(code, n, names);
      // (A hole is a gap the editor already shows; the search runs up to it.)
      if (v?.stuck.length && !v.stuck.includes("a hole")) errOn([useTarget(code.nodes, n)], n.id, `${nm(useTarget(code.nodes, n))} can't be run this way: ${v.stuck.find((x) => x.startsWith("nothing gives")) ?? `${v.stuck[0]} never gets what it needs`}`);
      yield* relationalSolve(n, env, row, inner, v ? !v.ends : true, v?.loops[0], oneAnswer(code, n), givenTypes);
      return yield* useResult(n, inner, row);
    }
    // A predicate's out = true is a Bool; every other port is a number.
    const outTrue = (k: string) => !!p?.predicate && k === "out";
    // A given whose type isn't known yet may turn out an Int later in the
    // definition (L38's open end): it waits until the definition is read,
    // and an Int then makes this a whole-number solve, checked again.
    const open = Object.entries(n.given).filter(([k]) => !outTrue(k) && s.resolve(givenTypes.get(k)!).t === "var");
    if (open.length && runsBackwards(code, useTarget(code.nodes, n))) waiting.push({ solve: n.id, givens: open.map(([k, g]) => [g, givenTypes.get(k)!]) });
    // (Where there is no plan, what `out` is isn't known, and that was said.)
    for (const [k, g] of Object.entries(n.given)) if ((p || k !== "out") && (!open.some(([o]) => o === k) || !runsBackwards(code, useTarget(code.nodes, n)))) unifyAt(g, outTrue(k) ? bool : num, givenTypes.get(k)!, "a given port");
    for (const [k, b] of answerPorts(n)) setPort(n, k, b, outTrue(k) ? bool : num, inner);
    if (p) {
      const ports = p.rel!.ports;
      for (const k of [...Object.keys(n.given), ...Object.keys(bindsOf(n))]) if (!ports.includes(k) && !outTrue(k)) err(n.id, `${nm(useTarget(code.nodes, n))} has no port ${k}`);
      if (p.status !== "solved") err(n.id, `${nm(useTarget(code.nodes, n))} needs ${p.needMore} more known port${p.needMore === 1 ? "" : "s"} to be solved this way`);
      else if (!p.unique && !computedForward(code, n)) choice(n.id, row, [CHOICE], `solving ${nm(useTarget(code.nodes, n))} this way may give several answers or none (Choice), which nothing here handles`);
    }
    return yield* useResult(n, inner, row);
  }

  function choice(id: Id, row: Row, effs: Id[], message: string) {
    try { s.unifyRow(row, { effs, tail: s.next++ }); }
    catch (e) { if (e instanceof EffectError) err(id, message); else throw e; }
  }

  // Ports of a function: its params (by binder id, or by position for a
  // builtin) and "out", typed from the function's type. Running backwards
  // adds Choice (any number of answers) unless its mode always gives
  // exactly one, Diverge when it may unfold forever, and whatever the
  // function itself does, except printing, which can't be undone.
  function* relationalSolve(n: Use, env: Map<Id, Type>, row: Row, inner: Map<Id, Type>, loops: boolean, why?: string, one = false, givenTypes?: Map<string, Type>): Walk<void> {
    const fnT = s.resolve(refType(n.id, useTarget(code.nodes, n), env));
    if (fnT.t !== "fn") { err(n.id, `${nm(useTarget(code.nodes, n))} is not a function`); return; }
    (info.solveAt ??= new Map()).set(n.id, fnT);
    const t = code.nodes[useTarget(code.nodes, n)];
    // A definition with results is solved as the condition on its ports.
    // A field with results too (L128d3): its ports by position, inputs
    // then results.
    const fp = t.kind === "field" ? fieldPorts(code.nodes, t) : null;
    const tupled = (ret: Type, k: number): Type[] => { const r = s.resolve(ret); return k === 1 ? [ret] : r.t === "con" && r.id === tupleType(k) ? r.args : Array.from({ length: k }, () => s.fresh()); };
    const viewed = t.kind === "def" && conditionResults(code.nodes, t.id) && code.nodes[t.body!]?.kind === "lambda" ? s.resolve(asPredicate(fnT, t.id))
      : fp ? { t: "fn" as const, params: [...fnT.params, ...tupled(fnT.ret, fp.outs.length)], ret: bool, eff: fnT.eff } : fnT;
    if (viewed.t !== "fn") return;
    const ft = viewed;
    const keys = t.kind === "def" ? (code.nodes[t.body!] as NodeOf<"lambda">).params : ft.params.map((_, i) => String(i));
    const portType = (k: string) => (k === "out" ? ft.ret : keys.includes(k) ? ft.params[keys.indexOf(k)] : null);
    for (const [k, g] of Object.entries(n.given)) {
      const pt = portType(k);
      const gt = givenTypes?.get(k) ?? (yield [g, env, row]);
      if (pt) unifyAt(g, pt, gt, "a given port"); else err(n.id, `${nm(useTarget(code.nodes, n))} has no port ${k}`);
    }
    for (const [k, b] of answerPorts(n)) {
      const pt = portType(k) ?? s.fresh();
      if (!portType(k)) err(n.id, `${nm(useTarget(code.nodes, n))} has no port ${k}`);
      // An answer is a value found by search; a function can't be guessed.
      try { s.requirePlain(pt); } catch (e) {
        if (e instanceof PlainError) err(n.id, `${b !== undefined ? nm(b) : names[k] ?? `port ${k}`} can't be solved for: it has functions in it, and functions can't be guessed`); else throw e;
      }
      setPort(n, k, b, pt, inner);
    }
    const own = s.resolveRow(ft.eff).effs;
    // Searching runs a function many times over and drops most of the runs,
    // so nothing it does may be seen from outside: no world effects, and no
    // effects of our own either, whose handlers could be anything.
    const acts = own.filter((e) => e !== CHOICE && e !== DIVERGE);
    if (acts.length) err(n.id, `${nm(useTarget(code.nodes, n))} performs ${acts.map(nm).join(", ")}, and a function that acts can't be run backwards`);
    // What the function's row doesn't name yet (a function given as a
    // port, as in inverse) is whatever that function turns out to do: it
    // goes into the row around, as a call's would, rather than nowhere.
    // Only that part: the search's own Choice and Diverge stay outside.
    // Which function it is shows only where inverse is called, so one that
    // acts is refused when it's run backwards (relate.ts), not here.
    if (!one) {
      const effs = [...new Set([CHOICE, ...(loops ? [DIVERGE] : [])])];
      choice(n.id, row, effs, `running ${nm(useTarget(code.nodes, n))} backwards may give several answers or none (Choice)${loops ? ` and may search forever (Diverge${why ? `: ${why}` : ""})` : ""}, which nothing here handles`);
    }
    const tail = s.resolveRow(ft.eff).tail;
    if (acts.length || tail === null) return;
    const around = s.resolveRow(row);
    try { s.unifyRow(around, { effs: around.effs, tail }); }
    catch (e) { if (e instanceof EffectError) err(n.id, `running ${nm(useTarget(code.nodes, n))} backwards performs ${effName(e)}, which nothing here handles`); else throw e; }
  }

  function fitsSwapped(params: Type[], args: Type[], i: number, j: number): boolean {
    const t = s.trial();
    try { params.forEach((p, k) => t.unify(p, args[k === i ? j : k === j ? i : k])); return true; } catch { return false; }
  }
  function lookSwapped(i: number, j: number): string { return `: inputs ${i + 1} and ${j + 1} look swapped`; }
  // What an input is given to: a step's name, `cfg` in cfg = …, which is
  // the input of a function nobody wrote.
  function taker(n: Call, i: number): string {
    const f = code.nodes[n.fn];
    return f.kind === "lambda" && f.params[i] && names[f.params[i]] ? nm(f.params[i]) : callee(n);
  }
  function callee(n: Call): string {
    const f = code.nodes[n.fn];
    return f.kind === "ref" ? nm(f.target) : "this function";
  }

  // `op(name, inputs…)`, where name is a handler's (L213b): the operation's
  // type with its effect tagged with the name. null for any other call.
  function* namedOperation(n: Call, env: Map<Id, Type>, row: Row): Walk<Type | null> {
    const f = code.nodes[n.fn], first = code.nodes[n.args[0] ?? ""];
    if (f?.kind !== "ref" || first?.kind !== "ref" || !handlerNames.has(first.target)) return null;
    const op = code.nodes[f.target], effect = handlerNames.get(first.target)!;
    {
      if (op?.kind !== "variant" || owner.get(op.id) !== effect) { err(n.fn, `${nm(first.target)} names a handler of ${nm(effect)}, so only ${nm(effect)}'s operations take it`); return s.fresh(); }
      if (!env.has(first.target)) { err(n.args[0], `${nm(first.target)} has no handler here: it is used outside the handler it names`); return s.fresh(); }
      const ft = refType(n.fn, op.id, env);
      if (ft.t !== "fn") return s.fresh();
      const tag = `${effect}@${first.target}`, r = s.resolveRow(ft.eff);
      const eff: Row = { ...r, effs: r.effs.map((e) => (e === effect ? tag : e)), ...(r.args?.[effect] ? { args: { [tag]: r.args[effect] } } : {}) };
      const given = n.args.slice(1);
      if (given.length !== ft.params.length) { err(n.id, `${nm(op.id)} takes the handler's name and ${ft.params.length} input${ft.params.length === 1 ? "" : "s"}, given ${given.length}`); return ft.ret; }
      for (const [i, a] of given.entries()) unifyAt(a, ft.params[i], yield [a, env, row], `${nm(op.id)}'s input`);
      try { s.unifyRow(eff, row); } catch (e) { if (e instanceof EffectError) err(n.id, `this performs ${effName(e)}, which nothing here handles`); else throw e; }
      return ft.ret;
    }
  }

  function* cases(n: NodeOf<"match"> | NodeOf<"fold">, env: Map<Id, Type>, row: Row): Walk<Type> {
    const result = s.fresh();
    const arms = n.arms.map((a) => code.nodes[a] as NodeOf<"arm">);
    if (arms.some((a) => a.value)) return yield* byValue(n, arms, env, row, result);
    const def = arms.length ? owner.get(arms[0].variant) : undefined;
    if (def && isEffect(def)) return yield* handle(n, def, arms, env, row, result);
    if (n.kind === "match" && n.name) err(n.name, "only a handler has a name: a match on an effect's operations");
    const scrut = yield [n.scrutinee, env, row];
    if (!def) {
      if (n.kind === "fold" || !n.otherwise) err(n.id, "a case analysis needs at least one case");
    } else {
      const { td, params, self, fields } = dataType(def);
      unifyAt(n.scrutinee, self, scrut, "the value examined");
      const seen = new Set<Id>();
      for (const arm of arms) {
        if (owner.get(arm.variant) !== def) { err(arm.id, `${nm(arm.variant)} is not a case of ${nm(def)}`); continue; }
        if (seen.has(arm.variant)) err(arm.id, `${nm(arm.variant)} is handled twice`);
        seen.add(arm.variant);
        const fs = fields(arm.variant);
        const fids = (code.nodes[arm.variant] as NodeOf<"variant">).fields;
        if (arm.binds.length !== fs.length) err(arm.id, `${nm(arm.variant)} has ${fs.length} fields, ${arm.binds.length} bound`);
        const inner = new Map(env);
        arm.binds.forEach((b, i) => { if (fs[i]) { inner.set(b, fs[i]); info.typeOf.set(b, fs[i]); } });
        if (n.kind === "fold") {
          arm.results.forEach((r, i) => {
            if (r === null) return;
            const ft = foldedType(def, (code.nodes[fids[i]] as NodeOf<"field">).type, params, result);
            if (ft === null) err(arm.id, `${nm(fids[i])} is not recursive, so it has no folded value`);
            else if (typeof ft === "string") err(arm.id, `${nm(fids[i])} can't be folded: ${ft}`);
            const rt = ft && typeof ft !== "string" ? ft : s.fresh();
            inner.set(r, rt);
            info.typeOf.set(r, rt);
          });
        }
        unifyAt(arm.body, result, yield [arm.body, inner, row], "this case");
      }
      const missing = td.variants.filter((v) => !seen.has(v));
      const otherwise = n.kind === "match" ? n.otherwise : null;
      if (missing.length && !otherwise) err(n.id, `no case for ${missing.map(nm).join(", ")}`);
      if (!missing.length && otherwise) err(otherwise, "every case is already handled, so this one can never run");
    }
    if (n.kind === "match" && n.otherwise) unifyAt(n.otherwise, result, yield [n.otherwise, env, row], "the other cases");
    return result;
  }

  // A match on plain values (L164c, GAPS round 9 MG3): each arm is a
  // literal of the scrutinee's type, `"add" → …`, and the rest arm is
  // required, since no list of values is every value. literal-match.ts
  // writes it as a chain of equal tests before anything runs.
  function* byValue(n: NodeOf<"match"> | NodeOf<"fold">, arms: NodeOf<"arm">[], env: Map<Id, Type>, row: Row, result: Type): Walk<Type> {
    const scrut = yield [n.scrutinee, env, row];
    if (n.kind === "fold") err(n.id, "a fold walks a data type's cases; a choice by value is a match");
    const seen = new Set<string>();
    for (const arm of arms) {
      const v = arm.value ? code.nodes[arm.value] : undefined;
      if (v?.kind !== "lit") { err(arm.id, "this match chooses by value, so each case is a value: a number or a text"); continue; }
      const key = JSON.stringify([v.of ?? null, v.value]);
      if (seen.has(key)) err(arm.id, `${typeof v.value === "string" ? JSON.stringify(v.value) : v.value} is handled twice`);
      seen.add(key);
      unifyAt(arm.value!, scrut, yield [arm.value!, env, row], "the value examined");
      unifyAt(arm.body, result, yield [arm.body, env, row], "this case");
    }
    if (n.kind === "match" && n.otherwise) unifyAt(n.otherwise, result, yield [n.otherwise, env, row], "the other cases");
    else if (n.kind === "match") err(n.id, "a choice by value needs a case for every other value");
    return result;
  }

  // A handler is a match whose cases are an effect's operations (OCaml 5's
  // effect cases in `match`, LANGUAGE.md "Effects you define"). The value
  // examined is the computation that performs the effect: its effects are
  // the match's, minus this one. A case for an operation that returns
  // gives the answer, and the computation carries on with it; a case for
  // one that never returns gives the value of the whole match. Cases run
  // outside the handler, so their own effects are the match's.
  // The normal finish (BACKLOG L57): a handler's `otherwise` is a function
  // written in place, given the computation's value when it finishes
  // without escaping, `| done(x) → some(x)`, so a handler can change the
  // result's type (OCaml's value case). Without one, the match's value is
  // the computation's.
  // A match on an effect's operations: the computation it handles may do
  // the effect, and the match doesn't (the ledger, ledger.ts).
  function* handle(n: NodeOf<"match"> | NodeOf<"fold">, effect: Id, arms: NodeOf<"arm">[], env: Map<Id, Type>, row: Row, result: Type): Walk<Type> {
    if (n.kind === "fold") err(n.id, `${nm(effect)} is an effect; its operations are handled with a match, not folded`);
    const release = arms.find((a) => a.variant === RELEASE_V);
    if (release) arms = arms.filter((a) => a !== release);
    const rest = s.next++;
    s.unifyRow({ effs: [], tail: rest }, row);
    const { params, self } = dataType(effect);
    // A named handler (L213b) answers only the operations given its name:
    // its row's entry is the effect tagged with the name.
    const name = n.kind === "match" ? n.name : undefined;
    const handles = name ? `${effect}@${name}` : effect;
    const handled: Row = { effs: [handles], tail: rest, ...(params.size ? { args: { [handles]: (self as { args: Type[] }).args } } : {}) };
    const done = n.kind === "match" ? n.otherwise : null;
    const value = done ? s.fresh() : result;
    let inside = env;
    if (name) { inside = new Map(env); inside.set(name, NAME_TYPE); info.typeOf.set(name, NAME_TYPE); }
    unifyAt(n.scrutinee, value, yield [n.scrutinee, inside, handled], "the handled computation");
    if (name) escapes.push({ n: n.id, name, tag: handles, types: [value, result] });
    if (done) {
      // (A hole there is a finish not written yet: I917, the text reader
      // fills a handler's cases before its done(v) → ….)
      if (code.nodes[done].kind === "hole") { /* nothing to check yet */ }
      else if (code.nodes[done].kind !== "lambda") err(done, `a handler's normal finish is a function written in place, given the computation's value: done(x) → …`);
      else unifyAt(done, { t: "fn", params: [value], ret: result, eff: row }, yield [done, env, row], "the normal finish");
    }
    const seen = new Set<Id>();
    for (const arm of arms) {
      if (owner.get(arm.variant) !== effect) { err(arm.id, `${nm(arm.variant)} is not an operation of ${nm(effect)}`); continue; }
      if (seen.has(arm.variant)) err(arm.id, `${nm(arm.variant)} is handled twice`);
      seen.add(arm.variant);
      const op = code.nodes[arm.variant] as NodeOf<"variant">;
      // The operation's own type variables are rigid here: the case works
      // for every one of them (L71a), so it can pass a ticket on but can't
      // take its answer to be a Text.
      const opParams = new Map([...params, ...(op.params ?? []).map((p) => [p, { t: "con", id: `${RIGID}any.${p}`, args: [] } as Type] as const)]);
      const fs = op.fields.map((f) => typeExpr((code.nodes[f] as NodeOf<"field">).type, opParams));
      // An operation answered later: one more binder, the rest of the
      // computation, (answer) -[the match's row]-> the match's value. It
      // resumes under this same match (deep), so it can do what the match
      // does and gives what the match gives (ANSWERED-LATER.md).
      // Its case may also leave the rest out and answer at once, as any
      // operation's does (L63): resuming at once is answering.
      const later = (laterHere ??= laterOps(code)).has(arm.variant) ? 1 : 0;
      if (arm.binds.length !== fs.length + later && !(later && arm.binds.length === fs.length)) err(arm.id, later ? `${nm(arm.variant)} has ${fs.length} inputs and the rest of the computation (or only its inputs, to answer at once), ${arm.binds.length} bound` : `${nm(arm.variant)} has ${fs.length} inputs, ${arm.binds.length} bound`);
      const inner = new Map(env);
      arm.binds.forEach((b, i) => { if (fs[i]) { inner.set(b, fs[i]); info.typeOf.set(b, fs[i]); } });
      const r = op.returns;
      if (later && arm.binds.length === fs.length + 1) {
        const rest = arm.binds[fs.length];
        const t: Type = { t: "fn", params: [typeExpr(r!, opParams)], ret: result, eff: row };
        inner.set(rest, t);
        info.typeOf.set(rest, t);
        // A case gives one value, so a search can't resume the rest once
        // per answer; and on any one path it resumes the rest at most once.
        const own = s.freshRow();
        unifyAt(arm.body, result, yield [arm.body, inner, own], "this case");
        if (s.resolveRow(own).effs.includes(CHOICE)) err(arm.body, `this case may give several answers or none, so it could resume the rest of ${nm(arm.variant)} more than once: handle the Choice here (first, optional)`);
        try { s.unifyRow(own, row); } catch (e) { if (e instanceof EffectError) err(arm.body, `this case performs ${effName(e)}, which nothing here handles`); else throw e; }
        const twice = resumedTwice(code, arm.body, rest);
        if (twice) err(twice, `this resumes the rest of ${nm(arm.variant)} a second time: the rest runs once, so resume it on one path only`);
        continue;
      }
      if (!r) { unifyAt(arm.body, result, yield [arm.body, inner, row], "this case"); continue; }
      // An answer is one value: the computation carries on once with it.
      const own = s.freshRow();
      unifyAt(arm.body, typeExpr(r, opParams), yield [arm.body, inner, own], `the answer to ${nm(arm.variant)}`);
      if (s.resolveRow(own).effs.includes(CHOICE)) err(arm.body, `the answer to ${nm(arm.variant)} must be one value, and this may give several or none: handle the Choice here (first, optional)`);
      try { s.unifyRow(own, row); } catch (e) { if (e instanceof EffectError) err(arm.body, `this case performs ${effName(e)}, which nothing here handles`); else throw e; }
    }
    const missing = typedefOf(effect)!.variants.filter((v) => !seen.has(v));
    if (missing.length) err(n.id, `no case for ${missing.map(nm).join(", ")}: a handler handles every operation of ${nm(effect)}`);
    if (release) {
      if (release.binds.length) err(release.id, "a release is given nothing: release → …");
      // What the release itself does, before its row joins the match's.
      const own = s.freshRow();
      unifyAt(release.body, { t: "con", id: "std.unit", args: [] }, yield [release.body, env, own], "the release");
      // Closing a file the library keeps open (L213c) can't fail or wait
      // either: a release whose Files is only that may close.
      const closes = subtree(code, release.body).some((x) => code.nodes[x]?.kind === "ref" && (code.nodes[x] as NodeOf<"ref">).target === FILE_OPS.close)
        && !subtree(code, release.body).some((x) => { const t = code.nodes[x]?.kind === "ref" ? (code.nodes[x] as NodeOf<"ref">).target : ""; return t !== FILE_OPS.close && t.startsWith(`${KEPT_FILES}.`); });
      const acts = s.resolveRow(own).effs.filter((e) => e !== "std.log" && !(closes && e === KEPT_FILES));
      if (acts.length) err(release.body, `a release runs on every exit, so it may only log: this one performs ${acts.map(nm).join(" and ")}`);
      try { s.unifyRow(own, row); } catch (e) { if (!(e instanceof EffectError)) throw e; }
      releases.push({ n: n.id, handled });
    }
    return result;
  }

  // Implementations (INTERFACES.md): the definitions whose type is an
  // interface at a closed type, one for each pair; then every known type a
  // use asked for an interface must have one.
  const resultsGiven: { impl: Id; field: Id; by: Id }[] = [];
  // An embedding (EMBEDDINGS.md, L208b): between two known types, written
  // as the record, at most one for a pair; kept with the implementations,
  // under its whole type, for the checker to insert later (L208c).
  function embedding(d: Id, t: Type & { t: "con" }) {
    const table = info.implementations!;
    if (freeVars(t, s).vars.size) { err(d, `${nm(d)} is an embedding, so both its types are known ones: ${show(t)} leaves one open`); return; }
    const body = code.nodes[(code.nodes[d] as NodeOf<"def">).body!];
    const fn = isCall(body) ? code.nodes[body.fn] : null;
    if (fn?.kind !== "ref" || fn.target !== typedefOf(EMBEDDING)!.variants[0]) { err(d, `${nm(d)} is an embedding, so it is written as the record itself: embedding(map: …)`); return; }
    const [a, b] = t.args.map((x) => s.resolve(x));
    if (JSON.stringify(a) === JSON.stringify(b)) { err(d, `${nm(d)} embeds ${show(a)} in itself: an embedding goes from one type into another`); return; }
    const key = implementationKey(EMBEDDING, t), other = table.get(key);
    if (other && other !== d) err(d, `${nm(other)} and ${nm(d)} both embed ${show(a)} in ${show(b)}: a type goes into another one way, so keep one, and call any other by its name`);
    else table.set(key, d);
  }
  // Two paths of embeddings between the same two types must be settled by
  // a direct one (L208d, diamonds.ts): said at one of this check's own
  // embeddings on the paths.
  function diamondRule() {
    const edges: (Edge & { a: Type; b: Type })[] = [];
    for (const [key, def] of info.implementations!) {
      if (!key.startsWith(`${EMBEDDING}|`)) continue;
      const t = JSON.parse(key.slice(EMBEDDING.length + 1)) as Type;
      if (t.t === "con" && t.args.length === 2) edges.push({ def, from: JSON.stringify(t.args[0]), to: JSON.stringify(t.args[1]), a: t.args[0], b: t.args[1] });
    }
    if (edges.length < 2) return;
    const own = new Set(valueDefs.filter((d) => !reuse || reuse.only.has(d)));
    const typeOfKey = new Map(edges.flatMap((e) => [[e.from, e.a], [e.to, e.b]] as [string, Type][]));
    for (const dm of diamonds(edges)) {
      const at = dm.paths.flat().find((e) => own.has(e.def));
      if (!at) continue;
      const via = dm.paths.map((p) => p.slice(0, -1).map((e) => show(typeOfKey.get(e.to)!)).join(" and ")).map((x) => (x ? `through ${x}` : "directly"));
      err(at.def, `${show(typeOfKey.get(dm.from)!)} goes into ${show(typeOfKey.get(dm.to)!)} ${dm.paths.length} ways (${via.join(", ")}), and they may not agree: declare an embedding from ${show(typeOfKey.get(dm.from)!)} to ${show(typeOfKey.get(dm.to)!)}, which the laws test checks against each way`);
    }
  }
  function implementations() {
    const table = info.implementations!;
    let ways: Ways | undefined;
    // An implementation with type parameters (L219), `Arithmetic (Tensor
    // a)` for any Number a: found for a type by matching its arguments,
    // with whatever its scheme asks of them asked of the type's own
    // (Haskell's instance contexts; Wadler and Blott, POPL 1989).
    const generic: { def: Id; iface: Id; con: Id; scheme: Scheme }[] = [];
    // A definition not rechecked keeps its scheme, so it is an
    // implementation or an embedding just when it was: only those are
    // looked at again (E103p: the rest were a fifth of a filling's check).
    const could = reuse ? implementationsIn(reuse.from) : null;
    for (const d of could ? valueDefs.filter((d) => reuse!.only.has(d) || could.has(d)) : valueDefs) {
      const sc = info.schemes.get(d);
      const t = sc && s.zonk(sc.type);
      if (t?.t === "con" && t.id === EMBEDDING) { embedding(d, t); continue; }
      if (!t || t.t !== "con" || !typedefOf(t.id)?.interface) continue;
      if (freeVars(t, s).vars.size) {
        const at = s.resolve(t.args[0] ?? { t: "var", v: -1 });
        // Only a type constructor over distinct variables (Haskell 98's rule), so a type matches one at most.
        const vs = at.t === "con" ? at.args.map((a) => s.resolve(a)) : [];
        if (at.t === "con" && vs.every((v) => v.t === "var") && new Set(vs.map((v) => (v as { v: number }).v)).size === vs.length) {
          const other = generic.find((g) => g.iface === t.id && g.con === at.id);
          if (other) err(d, `${nm(other.def)} and ${nm(d)} are both ${show(t)}: a type has one implementation of an interface, so keep one`);
          else { generic.push({ def: d, iface: t.id, con: at.id, scheme: sc! }); table.set(genericKey(t.id, at.id), d); }
        }
        continue;
      }
      const body = code.nodes[(code.nodes[d] as NodeOf<"def">).body!];
      const fn = isCall(body) ? code.nodes[body.fn] : null;
      if (fn?.kind !== "ref" || fn.target !== typedefOf(t.id)!.variants[0]) { err(d, `${nm(d)} is an implementation of ${nm(t.id)}, so it is written as the record itself: ${nm(typedefOf(t.id)!.variants[0])}(…) with each operation`); continue; }
      const key = implementationKey(t.id, t.args[0]), other = table.get(key);
      const on = s.resolve(t.args[0]);
      if (on.t === "con" && packs(code, on.id, t.id)) { err(d, `${show(on)} has ${nm(t.id)} already, the packed value's own: a packing type's operations are what it packs`); continue; }
      if (other) err(d, `${nm(other)} and ${nm(d)} are both ${show(t)}: a type has one implementation of an interface, so keep one`);
      else table.set(key, d);
      // A field left to its ways needs a way that ends in fields it gives
      // (WAYS.md, L96b): said here, before anything runs.
      const args = (body as Call).args, variant = code.nodes[fn.target] as NodeOf<"variant">;
      // A field with results (POLAR.md) is given by a definition that
      // declares the same results; checked in results(), with its direction.
      variant.fields.forEach((f, i) => { const fl = code.nodes[f], a = code.nodes[args[i]]; if (fl?.kind === "field" && fieldPorts(code.nodes, fl) && a?.kind === "ref" && !leftToWays(code, args[i])) resultsGiven.push({ impl: d, field: f, by: a.target }); });
      if ((!reuse || reuse.only.has(d)) && args.some((a) => leftToWays(code, a))) {
        const pick = pickWays(code, ways ??= waysIn(code), variant, args);
        const stuck = variant.fields.filter((f) => !pick.has(f));
        if (stuck.length) err(d, `${nm(d)} leaves ${stuck.map(nm).join(", ").replace(/, ([^,]*)$/, " and $1")} to ${stuck.length === 1 ? "its ways" : "their ways"}, and none of them ends in a field it gives: give ${stuck.length === 1 ? "it, or a field its ways use" : "one of them, or a field their ways use"}`);
      }
    }
    diamondRule();
    // Every implementation is known now.
    usesDo(true);
    for (const w of s.wanted) {
      const t = s.zonk(w.t);
      if (table.has(implementationKey(w.iface, t))) continue;
      // A packing type has what its case packs (L256).
      if (t.t === "con" && packs(code, t.id, w.iface)) continue;
      // A generic one: its interface's type, instantiated, is this one;
      // what it asks of its variables is now asked of t's arguments (new
      // wanted entries, checked by this same loop). Kept under t's own key,
      // so arith.ts and the compilers find it as they find any.
      const g = t.t === "con" ? generic.find((x) => x.iface === w.iface && x.con === t.id) : undefined;
      if (g) {
        const was = s.site;
        s.site = w.at;
        try { s.unify(instantiate(g.scheme, s, w.at), { t: "con", id: g.iface, args: [t] }); table.set(implementationKey(w.iface, t), g.def); continue; }
        catch (e) { if (!(e instanceof TypeError || e instanceof ArithError || e instanceof NumbersError)) throw e; }
        finally { s.site = was; }
      }
      // A number written where only a literal asks one, at a type with a
      // Literal and no + − · (Nat, L249b): arith.ts spells it through that.
      if (w.literal && w.iface === "std.arithmetic" && table.has(implementationKey(LITERAL, t))) continue;
      const of = show({ t: "con", id: w.iface, args: [t] });
      // + − · and < say what a Number is first, as they always have.
      if (w.iface === "std.arithmetic" || w.iface === "std.ordered") {
        const ordered = w.iface === "std.ordered";
        err(w.at || current[0], `${show(t)} isn't ${ARITH_WHAT[ordered ? "less" : "arith"]}, and has no ${ordered ? "<" : "+ − ·"} of its own: give it one, a definition of type ${of}`, { iface: w.iface, type: t });
      } else if (w.iface === DIVISION && t.t === "con" && t.id === INT) {
        // Int has no ÷ (L155): a whole number divided isn't one.
        err(w.at || current[0], "Int has no divide: use quotient and remainder, or turn it into a Float64 (as float64) or a fraction (as fraction) first", { iface: w.iface, type: t });
      } else err(w.at || current[0], `${show(t)} has no ${nm(w.iface)}: give it one, a definition of type ${of}${madeAs(w.iface, t)}`, { iface: w.iface, type: t });
    }
  }
  // An operation called on a function, `size(box size)`, where the
  // implementation was meant: it is made with the interface's case,
  // `measure(box size)` (I550: a probe wrote the operation's name, which
  // is the case's name only when the interface is named for it).
  function madeAs(iface: Id, t: Type): string {
    const td = code.nodes[(code.nodes[iface] as { body?: Id })?.body ?? ""];
    if (t.t !== "fn" || !t.params.length || td?.kind !== "typedef" || !td.interface || td.variants.length !== 1) return "";
    return `. An implementation for ${show(t.params[0])} is written with ${nm(iface)}'s case, ${nm(td.variants[0])}(…)`;
  }

  // Units are part of a number's type: a conflict is a type error.
  // (Not when the palette checks a filling's units on their own: E103e.)
  if (!reuse?.noUnits && opts.units !== false) {
    for (const u of unitProblems(code, names, reuse?.only, reuse?.units, false, opts.pins)) { err(u.id, u.message); unitErrors.add(info.errors.at(-1)!); }
    for (const u of pinnedUnits(code, names, info.schemes, opts.pins, reuse?.only)) { err(u.id, u.message); unitErrors.add(info.errors.at(-1)!); }
  }

  // Definitions with results (RESULTS.md, L95): a predicate whose result
  // ports are named, in order. The direction they declare must be one the
  // inputs pin down, said here at the definition rather than at a use.
  function results() {
    // Not rechecked: its direction is as it was. (The palette's check of
    // each filling looked again at every definition with results, 25 ms
    // a filling: adding a value on physics fall took 18 s, I69.)
    if (reuse) for (const [d, was] of reuse.from.directions ?? []) if (!reuse.only.has(d) && valueDefs.includes(d)) (info.directions ??= new Map()).set(d, was);
    for (const d of reuse ? valueDefs.filter((d) => reuse.only.has(d)) : valueDefs) {
      const def = code.nodes[d] as NodeOf<"def">, defResults = conditionResults(code.nodes, d);
      if (!defResults) continue;
      const lam = def.body ? code.nodes[def.body] : null;
      if (lam?.kind !== "lambda") { err(d, `${nm(d)} has results, so it is a function of its ports`); continue; }
      const odd = defResults.filter((r, i) => !lam.params.includes(r) || defResults.indexOf(r) !== i);
      if (odd.length) { err(d, `${nm(d)}'s results are some of its own ports, each once: ${odd.map(nm).join(", ")} isn't`); continue; }
      const sc = info.schemes.get(d), pr = predicates.get(lam.id), t = pr && s.zonk(pr);
      if (t?.t === "fn" && !(t.ret.t === "con" && t.ret.id === BOOL)) { err(d, `${nm(d)} has results, so it is a predicate over its ports (it gives true or false), not ${show(t.ret)}`); continue; }
      const ins = portsOf(code.nodes, d)!.inputs;
      const from = ins.length ? ins.map(nm).join(", ") : "nothing";
      const r = resultsDirection(code, d, names);
      if ("effects" in r) (info.directions ??= new Map()).set(d, r.effects);
      const why = "why" in r ? r.why : null;
      if (why) errOn([d], d, `${nm(d)}'s results can't all be found from ${from}: ${why}`);
      // Another direction of a relation (POLAR.md, L97b): its ports, in
      // order, are the relation's, of the same types.
      const rel = directionOf(code.nodes, d);
      if (!rel || why) continue;
      const wrong = directionProblem(code, d, nm);
      if (wrong) { err(d, wrong); continue; }
      const theirs = info.schemes.get(rel);
      // Compared as conditions on their ports, in order (L128d2): each is
      // the function of its own direction.
      if (sc && theirs) { try { const c = s.trial(); c.unify(asPredicate(instantiate(sc, c), d), asPredicate(instantiate(theirs, c), rel)); } catch { err(d, `${nm(d)} is a direction of ${nm(rel)}, so its ports have ${nm(rel)}'s types: ${show(asPredicate(sc.type, d))} isn't ${show(asPredicate(theirs.type, rel))}`); } }
    }
    // A relation written where it is used (L225e) runs as the definition
    // it is lifted into (results-fn.ts), what it uses from around it given
    // first, so that definition's direction is checked, and told here.
    const relations = valueDefs.filter((d) => !reuse || reuse.only.has(d)).flatMap((d) => {
      const body = (code.nodes[d] as NodeOf<"def">).body;
      return body ? subtree(code, body).filter((id) => { const n = code.nodes[id]; return id !== body && n?.kind === "lambda" && !!n.results?.length && n.results.every((r) => n.params.includes(r)); }) : [];
    });
    if (relations.length) {
      const lifted = new Map<Id, Id>(), l = liftRelations(code, names, lifted);
      for (const id of relations) {
        const helper = lifted.get(id), lam = code.nodes[id] as NodeOf<"lambda">;
        if (!helper) continue;
        const r = resultsDirection(l.code, helper, l.names);
        const ins = lam.params.filter((p) => !lam.results!.includes(p));
        if ("why" in r) errOn(valueDefs.filter((d) => subtree(code, d).includes(id)), id, `this relation's results can't all be found from ${ins.length ? ins.map(nm).join(", ") : "nothing"}: ${r.why}`);
      }
    }
  }

  settle();
  implementations();
  results();
  // The nodes a scan below looks at: under a reused check only those of
  // the definitions it rechecks, since the others' are as the earlier
  // check found them (E103p: every call of the program, each filling).
  const rechecked = (kind: string, keep: (n: Node) => boolean, kinds?: readonly Kind[]): Id[] => {
    if (!reuse) return nodesWhere(code, kind, keep, kinds);
    return [...reuse.only].flatMap((d) => subtree(code, d)).filter((id) => { const n = code.nodes[id]; return !!n && keep(n); });
  };
  // A number written where a type of the program's own goes (L204b) is
  // spelled by its Literal's from fraction; with none, only a record of
  // Float64s takes it, in every part.
  // These scans start from a base program's (model.ts nodesWhere, E248):
  // a palette's offers each scanned every node three times.
  for (const id of rechecked("number lit", (n) => n.kind === "lit" && !n.of && typeof n.value === "number", ["lit"])) {
    const n = code.nodes[id] as NodeOf<"lit">;
    const t0 = info.typeOf.get(n.id), t = t0 && s.zonk(t0);
    // A natural number is written as one: a whole number from 0 (L249b).
    if (t?.t === "con" && WHOLE_LITERALS.has(t.id) && !(writtenWhole(n.value as number, n.digits) && (n.value as number) >= 0 && !(n.unit && Object.keys(n.unit).length))) {
      err(n.id, `${show(t)} is a whole number from 0: ${n.value} isn't one`);
      continue;
    }
    if (t?.t !== "con" || t.id.startsWith("std.") || t.id.startsWith("type.") || t.id.startsWith("pin.") || !typedefOf(t.id) || implementationOf(info, LITERAL, t)) continue;
    const fields = s.recordFields(t.id, t.args);
    if (fields?.length && fields.every((f) => { const r = s.resolve(f); return r.t === "con" && r.id === NUMBER; })) continue;
    err(n.id, `a number written where ${show(t)} goes needs ${show(t)}'s own from fraction, since it isn't a record of Float64s: give it one, a definition of type Literal ${show(t)}`);
  }
  // The calls of fields mapped, fields listed, json of, from json and job,
  // found in one pass over the calls (E250: three passes were most of a
  // palette offer's check).
  const callsOf = new Map<Id, Id[]>();
  for (const id of rechecked("call", (n) => isCall(n), ["call"])) {
    const f = code.nodes[(code.nodes[id] as Call).fn];
    if (f?.kind === "ref" && (f.target === FIELDS.mapped || f.target === FIELDS.listed || f.target === JSON_OPS.of || f.target === JSON_OPS.from || f.target === JOBS.job || f.target === JOBS.asWritten || f.target === JOBS.matchBy || f.target === JOBS.foldBy)) (callsOf.get(f.target) ?? callsOf.set(f.target, []).get(f.target)!).push(id);
  }
  const callsTo = (...ts: Id[]) => ts.flatMap((t) => callsOf.get(t) ?? []);
  // fields mapped and fields listed are written out per type where they are
  // used (fields-by-type.ts, L162b), so both types must be known there.
  for (const id of callsTo(FIELDS.mapped, FIELDS.listed)) {
    const n = code.nodes[id] as Call;
    const f = code.nodes[n.fn];
    if (f?.kind !== "ref" || (f.target !== FIELDS.mapped && f.target !== FIELDS.listed)) continue;
    // Its inputs not written yet: the holes say so (the palette offers it
    // with holes, and filling them may still give the types).
    if (n.args.some((a) => code.nodes[a]?.kind === "hole")) continue;
    const at = (id: Id | undefined) => { const t = id && info.typeOf.get(id); return t ? s.zonk(t) : undefined; };
    const whole = at(n.args[0]), g = f.target === FIELDS.mapped ? at(n.args[1]) : undefined, out = f.target === FIELDS.listed ? at(n.id) : undefined;
    const part = g?.t === "fn" ? g.params[0] : out?.t === "con" ? out.args[0] : undefined;
    const body = whole?.t === "con" ? code.nodes[whole.id] : undefined, td = body?.kind === "def" && body.body ? code.nodes[body.body] : undefined;
    if (!whole || whole.t !== "con" || td?.kind !== "typedef") err(n.id, `${nm(f.target)} needs the value's data type known here, and it is ${whole ? show(whole) : "open"}: use it where the value's type is known (a definition that takes any value can't say which of its fields to pick)`);
    else if (!part || part.t !== "con") err(n.id, `${nm(f.target)} needs the fields' type known here, and it is ${part ? show(part) : "open"}: ${f.target === FIELDS.mapped ? "give it a function whose input type is known" : "use the list where its items' type is known"}`);
  }
  // json of and from json are written out per type (json-by-type.ts,
  // L190d2), so the type must be known where they are used and have a
  // spelling.
  for (const c of callsTo(JSON_OPS.of, JSON_OPS.from)) {
    const n = code.nodes[c] as Call;
    const f = code.nodes[n.fn];
    if (f?.kind !== "ref" || (f.target !== JSON_OPS.of && f.target !== JSON_OPS.from)) continue;
    if (n.args.some((a) => code.nodes[a]?.kind === "hole")) continue;
    const id = f.target === JSON_OPS.of ? n.args[0] : n.id, t = id && info.typeOf.get(id);
    const why = jsonProblem(code, t ? s.zonk(t) : undefined, show);
    if (why) err(n.id, `${nm(f.target)} writes the value by its type, and ${why}: ${f.target === JSON_OPS.of ? "give it a value whose type is known here" : "use it where the type wanted is known (a definition's pinned type, or an input of known type)"}`);
  }
  // Each field with results given by a definition with the same results,
  // in that direction with one answer (POLAR.md, L97c).
  for (const { impl, field, by } of resultsGiven) {
    const fl = code.nodes[field] as NodeOf<"field">, d = code.nodes[by];
    const lam = d?.kind === "def" && d.body ? code.nodes[d.body] : null;
    const port = (i: number) => portNames(code.nodes, fl)?.[i] ?? String(i);
    const fp = fieldPorts(code.nodes, fl)!;
    const want = `${fp.outs.map(port).join(", ")} from ${fp.ins.map(port).join(", ")}`;
    // Read as functions (L128d): the same number of inputs and of results.
    // Or any function of the field's type, its record says (L128d4).
    const dRes = d?.kind === "def" ? conditionResults(code.nodes, d.id) : undefined;
    if (d?.kind === "def" && !dRes) continue;
    const same = d?.kind === "def" && lam?.kind === "lambda" && dRes?.length === fp.outs.length && lam.params.length - dRes.length === fp.ins.length;
    if (!same) err(impl, `${nm(impl)} gives ${nm(field)} as ${nm(by)}, which must name its results the way ${nm(field)} does: ${want}`);
    else if (info.directions?.get(by)?.length) err(impl, `${nm(impl)} gives ${nm(field)} as ${nm(by)}, which must give ${want} with one answer, and it may give several or none`);
  }
  // A representation names the definitions that do its jobs: one written
  // in place (`job(nobody, two lists(nil, nil), constant)`) is no
  // definition to call instead of the job, so it would be read as none.
  for (const id of callsTo(JOBS.job, JOBS.asWritten, JOBS.matchBy, JOBS.foldBy)) {
    const n = code.nodes[id] as Call;
    const f = code.nodes[n.fn];
    if (f?.kind !== "ref") continue;
    const named = f.target === JOBS.job ? n.args.slice(0, 2) : n.args.slice(0, 1);
    for (const a of named) if (code.nodes[a] && code.nodes[a].kind !== "ref" && code.nodes[a].kind !== "hole") err(a, "a representation's job names a definition: give this one a name of its own and use the name");
  }
  // A representation's job (REPRESENTATIONS.md, L108): `job(of, by, cost)`
  // does t's job `of` at r, so `by` has of's type with r for t.
  for (const id of callsTo(JOBS.job)) {
    const n = code.nodes[id] as Call;
    if (n.args.length !== 3) continue;
    const f = code.nodes[n.fn];
    if (f?.kind !== "ref" || f.target !== JOBS.job) continue;
    const job = info.typeOf.get(n.id), of = info.typeOf.get(n.args[0]), by = info.typeOf.get(n.args[1]);
    if (!job || !of || !by) continue;
    const j = s.zonk(job);
    if (j.t !== "con" || j.args.length !== 2) continue;
    const t = s.zonk(j.args[0]), r = j.args[1];
    if (t.t !== "con") continue;
    // A type stored with t's (a pool's key, chosen with its slots, L280f)
    // may be stored its own way too: whatever type that job gives for it.
    const along = new Map((TOGETHER[t.id] ?? []).map((c) => [c, s.fresh()] as const));
    const at = (x: Type): Type => {
      x = s.zonk(x);
      if (x.t === "con" && along.has(x.id) && !x.args.length) return along.get(x.id)!;
      if (x.t === "con") return x.id === t.id ? r : { ...x, args: x.args.map(at) };
      if (x.t === "fn") return { ...x, params: x.params.map(at), ret: at(x.ret) };
      return x;
    };
    const want = at(of);
    try { const c = s.trial(); c.unify(want, by); } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      err(n.args[1], `this does ${show(of)}'s job at ${show(r)}, so its type is ${show(want)}, not ${show(by)}`);
    }
  }
  for (const e of escapes) {
    const mentions = (t: Type): boolean => {
      const r = s.resolve(t);
      if (r.t === "var") return false;
      if (r.t === "con") return r.args.some(mentions);
      const row = s.resolveRow(r.eff);
      return row.effs.includes(e.tag) || Object.values(row.args ?? {}).some((xs) => xs.some(mentions)) || r.params.some(mentions) || mentions(r.ret);
    };
    if (e.types.some(mentions)) err(e.n, `a function that uses ${nm(e.name)} leaves the handler it names: ${nm(e.name)} is in scope only inside that handler, so perform its operations there`);
  }
  for (const r of releases) {
    if (s.resolveRow(r.handled).effs.includes(CHOICE)) err(r.n, "a handler with a release can't let a Choice through, since a search could leave it and come back after the release: handle the Choice inside it (first, all, count or optional)");
  }
  for (const p of spreadNames) {
    const whole = show(s.zonk(p.whole)), why = `; ${p.name} is ${whole} because ${p.callee}(${p.name}) gives it for ${p.count === 2 ? "both" : `all ${p.count}`} of ${p.callee}'s inputs. If ${p.name} is one value, ${p.callee} takes ${p.count} inputs: ${p.callee}(${p.name}, …)`;
    for (const e of info.errors) if (e.message.includes(whole) && !e.message.includes(why) && !/ takes \d+ inputs: given one/.test(e.message)) e.message += why;
  }
  // I911: a definition's own input made such a tuple carries it into its
  // type, so a refusal elsewhere (defs are read one at a time) says why too.
  // Not the library's: asking for all of those types every library body
  // (I9077: 6 s for any check that found an error).
  if (info.errors.length) for (const id of programs(info.spread!)) {
    if (!info.spread!.has(id)) continue; // the layer's, not so now
    const n = code.nodes[id], args = n?.kind === "call" ? n.args : undefined, a0 = args?.length === 1 ? code.nodes[args[0]] : undefined;
    if (n?.kind !== "call" || !args || a0?.kind !== "ref") continue;
    const d = valueDefs.find((d) => { const b = code.nodes[(code.nodes[d] as NodeOf<"def">).body ?? ""]; return b?.kind === "lambda" && b.params.includes(a0.target); });
    const t = info.typeOf.get(args[0]), c = callee(n as Call);
    if (!d || !t) continue;
    const z = s.zonk(t), count = z.t === "con" ? z.args.length : 0, whole = show(z), said = `${nm(a0.target)} is ${whole} because`;
    if (count < 2) continue;
    const why = `; ${nm(d)}'s ${said} ${c}(${nm(a0.target)}) gives it for ${count === 2 ? "both" : `all ${count}`} of ${c}'s inputs. If ${nm(a0.target)} is one value, ${c} takes ${count} inputs: ${c}(${nm(a0.target)}, …)`;
    for (const e of info.errors) if (e.message.includes(whole) && !e.message.includes(said) && !/ takes \d+ inputs: given one/.test(e.message)) e.message += why;
  }
  if (again) return infer(code, names, reuse, opts, way);
  // A loop through an interface's operation shows only now that every use's
  // type is known (I2052): an error where the operation must finish, and
  // where it may not, the program is checked once more with the functions
  // that turn in the loop said not to surely finish.
  if ((way.whole || !reuse) && !way.loops && !opts.bodiesLater) {
    const mine = (d: Id) => !library?.has(d) && !layer?.schemes.has(d);
    const interfaceOf = (f: Id) => { const d = owner.get(f); return d !== undefined && typedefOf(d)?.interface && code.nodes[f]?.kind === "field" ? d : undefined; };
    const loops = new Set<Id>();
    for (const [f, ops] of loopsThroughOperations(code, info, mine, interfaceOf, (c, g, of) => g.every((d) => ends.has(d)) || terminates(c, g, of, settledInt))) {
      const must = [...ops].find((op) => { const ty = code.nodes[(code.nodes[op] as NodeOf<"field">).type]; return !(ty?.kind === "tfun" && ty.effects?.includes(DIVERGE)); });
      if (must) err(f, `${nm(must)} here might not finish: it comes back to itself through ${nm(must)}, on something not shown to be smaller than what it was given`);
      else if (code.nodes[f]?.kind === "def" && code.nodes[(code.nodes[f] as NodeOf<"def">).body ?? ""]?.kind === "lambda") loops.add(f);
    }
    if (loops.size) return infer(code, names, reuse, opts, { ...way, loops });
  }
  // Under a layer only this check's own are zonked: the layer's are already.
  const own = <V>(m: Map<Id, V>) => [...(m instanceof OverMap ? m.own() : m.entries())];
  // (A definition not rechecked has its earlier scheme's type, settled.)
  for (const [id, t] of own(info.typeOf)) if (!reuse || reuse.only.has(id) || reuse.from.schemes.get(id)?.type !== t) info.typeOf.set(id, s.zonk(t));
  for (const [id, t] of own(info.opAt!)) info.opAt!.set(id, s.zonk(t));
  for (const h of info.holes.values()) {
    h.expected = s.zonk(h.expected);
    h.scope = h.scope.map((b) => ({ id: b.id, type: s.zonk(b.type) }));
  }
  oddOnesOut();
  dropCallers();
  dropLeaning();
  cached?.end();
  return info;
}

// Where `body` uses the binder `rest` a second time on one path, or null.
// Each branch of a match is its own path; a fold's case runs once per
// item, so the rest may not be used in one; a function value that holds
// the rest counts as its one use (a second call of it is caught when it
// happens, ANSWERED-LATER.md).
export function resumedTwice(code: Code, body: Id, rest: Id): Id | null {
  let second: Id | null = null;
  // The most uses on any one path through id.
  const uses = (id: Id): number => {
    const n = code.nodes[id];
    switch (n.kind) {
      case "ref": return n.target === rest ? 1 : 0;
      case "call":
        if (isUse(n)) return sum([...Object.values(n.given), ...(n.body === undefined ? [] : [n.body])]);
        return sum([n.fn, ...n.args]);
      case "lambda": return Math.min(uses(n.body), 1) + (uses(n.body) > 1 ? flag(n.body) : 0);
      case "match": {
        const first = uses(n.scrutinee), then = Math.max(0, ...n.arms.map((a) => uses((code.nodes[a] as NodeOf<"arm">).body)), n.otherwise ? uses(n.otherwise) : 0);
        if (first && then) flag(id);
        return first + then;
      }
      case "fold": {
        const first = uses(n.scrutinee), inArm = n.arms.some((a) => uses((code.nodes[a] as NodeOf<"arm">).body) > 0);
        if (inArm) flag(id);
        return first + (inArm ? 1 : 0);
      }
      default: return 0;
    }
  };
  const flag = (id: Id) => { second ??= id; return 0; };
  const sum = (ids: Id[]) => { let t = 0; for (const x of ids) { const u = uses(x); if (t > 0 && u > 0) flag(x); t += u; } return t; };
  if (uses(body) > 1) second ??= body;
  return second;
}

// Children that are expressions or binders (types and variants excluded).
function kids(n: Node): Id[] {
  switch (n.kind) {
    case "call":
      if (isUse(n)) return [...Object.values(n.given), ...(n.body === undefined ? [] : [n.body])];
      return [n.fn, ...n.args];
    case "lambda": return [n.body];
    case "match": return [n.scrutinee, ...n.arms, ...(n.otherwise ? [n.otherwise] : [])];
    case "fold": return [n.scrutinee, ...n.arms];
    case "arm": return [n.body];
    default: return [];
  }
}

// Tarjan's algorithm. Returns groups with dependencies before dependents.
export function sccs(ids: Id[], deps: (id: Id) => Id[]): Id[][] {
  const index = new Map<Id, number>(), low = new Map<Id, number>(), on = new Set<Id>();
  const stack: Id[] = [], out: Id[][] = [];
  const set = new Set(ids);
  const visit = (v: Id) => {
    index.set(v, index.size); low.set(v, index.get(v)!); stack.push(v); on.add(v);
    for (const w of deps(v).filter((x) => set.has(x))) {
      if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) === index.get(v)) {
      const g: Id[] = [];
      let w: Id;
      do { w = stack.pop()!; on.delete(w); g.push(w); } while (w !== v);
      out.push(g);
    }
  };
  ids.forEach((v) => { if (!index.has(v)) visit(v); });
  return out;
}

// Every type a type expression mentions.
function trefTargetsIn(code: Code, tid: Id, out = new Set<Id>()): Set<Id> {
  const t = code.nodes[tid];
  if (t?.kind === "tfun") { t.params.forEach((p) => trefTargetsIn(code, p, out)); trefTargetsIn(code, t.result, out); }
  if (t?.kind === "tref") { out.add(t.target); t.args.forEach((a) => trefTargetsIn(code, a, out)); }
  return out;
}

// The termination check: size-change termination (Lee, Jones and Ben-Amram,
// 2001), on the order "is a piece of".
//
// Each recursive call gives a graph from the caller's inputs to the
// callee's: an arc i → j when the callee's input j is the caller's input i
// (≥) or a piece a match took apart from it (>). Lets are transparent: a
// dot naming a piece is still that piece. Composing graphs follows a chain
// of calls. The group ends if every chain that comes back to where it
// started (every idempotent graph from f to f) has an input that strictly
// shrinks along it: data is finite (data types are strictly positive and
// values aren't recursive), so a shrinking input can't shrink forever.
//
// This accepts every recursion on one decreasing argument, lexicographic
// orders (ackermann), and arguments that swap places, and rejects ping-pong
// recursion where each call shrinks one argument while growing the other.
// Passing a function of the group around as a value counts as possibly
// divergent. An Int counted towards a bound its guard compares it with
// (counting.ts, L46) strictly shrinks too: its distance to the bound does.
// The definitions a representation row names as its match (`match by`).
const matchers = new WeakMap<object, Set<Id>>();
// What is kept by a nodes object, forgotten when it changes (fillings).
function forgetNodes(nodes: object) { matchers.delete(nodes); pieceMakers.delete(nodes); forgetDerived(nodes); forgetKinds(nodes); }
// A program derived from another (a palette's filling) has its base's,
// unless a changed node is one of a `match by` call's, there or in the
// base: the call, its function or the input it names (E103: the scan of
// every node for each filling's ending check, 40 ms a hole).
const matchersKept = new WeakMap<Code, { m: Set<Id>; calls: Set<Id>; inputs: Set<Id> }>();
function matchersOf(code: Code): Set<Id> {
  // Asked at each call a group's ending check walks (L266: machine's check
  // spent 1.2 s of 1.5 finding them again).
  const hit = matchers.get(code.nodes);
  if (hit) return hit;
  // A program on its layer, outside a check (represent.ts notePieces):
  // read on the layer too.
  if (!derived.has(code) && layerOf(code)) return scanningOnLayer(code, () => matchersOf(code));
  const from = derived.get(code);
  if (from && from.base !== code) {
    let kept = matchersKept.get(from.base);
    if (!kept) {
      const base = from.base, m = matchersOf(base), calls = new Set<Id>(), inputs = new Set<Id>();
      for (const id of nodesWhere(base, "match by calls", (n) => isCall(n) && base.nodes[n.fn]?.kind === "ref" && (base.nodes[n.fn] as NodeOf<"ref">).target === JOBS.matchBy)) { calls.add(id); inputs.add((base.nodes[id] as Call).args[0]); }
      matchersKept.set(base, (kept = { m, calls, inputs }));
    }
    const k = kept;
    const touches = [...from.changed].some((id) => {
      if (k.calls.has(id) || k.inputs.has(id)) return true;
      return [code, from.base].some((c) => { const n = c.nodes[id]; return (n?.kind === "ref" && n.target === JOBS.matchBy) || (isCall(n) && c.nodes[n.fn]?.kind === "ref" && (c.nodes[n.fn] as NodeOf<"ref">).target === JOBS.matchBy); });
    });
    if (!touches) { matchers.set(code.nodes, k.m); return k.m; }
  }
  let m = matchers.get(code.nodes);
  if (!m && derived.has(code)) {
    // On a layer (being checked): the uses of `match by`, the layer's
    // found once, and the calls they're the function of (L266: a scan of
    // every node of each program checked).
    m = new Set();
    const up = parentLookup(code);
    for (const r of nodesWhere(code, "match by", (n) => n.kind === "ref" && n.target === JOBS.matchBy)) {
      const c = up(r), n = c === undefined ? undefined : code.nodes[c];
      if (!isCall(n) || n.fn !== r) continue;
      const by = code.nodes[n.args[0]];
      if (by?.kind === "ref") m.add(by.target);
    }
    matchers.set(code.nodes, m);
  }
  if (!m) {
    m = new Set();
    for (const n of nodesOfKind(code, "call")) {
      if (!isCall(n)) continue;
      const f = code.nodes[n.fn], by = code.nodes[n.args[0]];
      if (f?.kind === "ref" && f.target === JOBS.matchBy && by?.kind === "ref") m.add(by.target);
    }
    matchers.set(code.nodes, m);
  }
  return m;
}
// The piece makers of each program a representation was put into
// (represent.ts calls notePieces): a match put in place (C93) leaves no
// `match by` call behind, and a compile cuts the program to what its roots
// reach, so the program it checks again holds neither the call nor the
// matcher that say `list tree without first(tree)` is a piece of the tree.
// Without them bounce's `nth` was held to Diverge in the compile's checks
// again, though the program's own check found it ends (I207). A fact about
// a definition, by its id, wherever it is.
const piecesSeen = new Set<Id>();
// Those of the matchers given: the representation's own `match by`,
// which represent.ts puts in place (L266: finding every matcher of the
// program anew was a kind index of its ~50,000 nodes each time).
export function notePieces(code: Code, matchers: Iterable<Id>): void { for (const d of matchers) piecesOfMatcher(code, d, piecesSeen); }
// What a representation's match gives its cases as the rest, made from its
// input by one function (`list tree without first(tree)`, `rest of
// array(a)`): a piece of that input. Where the match is put in place
// (represent.ts, C93), the rest is that call, and it still shrinks.
const pieceMakers = new WeakMap<object, Set<Id>>();
function piecesOf(code: Code): Set<Id> {
  let m = pieceMakers.get(code.nodes);
  if (!m) {
    m = new Set();
    for (const d of matchersOf(code)) piecesOfMatcher(code, d, m);
    pieceMakers.set(code.nodes, m);
  }
  return m;
}
function piecesOfMatcher(code: Code, d: Id, m: Set<Id>): void {
  const def = code.nodes[d], lam = def?.kind === "def" && def.body ? code.nodes[def.body] : null;
  if (lam?.kind !== "lambda" || !lam.params.length) return;
  const cases = new Set(lam.params.slice(1)), input = lam.params[0];
  for (const id of subtree(code, lam.body)) {
    const n = code.nodes[id], f = isCall(n) ? code.nodes[n.fn] : null;
    if (!isCall(n) || f?.kind !== "ref" || !cases.has(f.target)) continue;
    for (const a of n.args) {
      const c = code.nodes[a], g = isCall(c) ? code.nodes[c.fn] : null, x = isCall(c) ? code.nodes[c.args[0]] : null;
      if (isCall(c) && c.args.length === 1 && g?.kind === "ref" && x?.kind === "ref" && x.target === input) m.add(g.target);
    }
  }
}

// A let's function that calls itself by its name (BACKLOG L84): the let's
// binder, when the call's function is a lambda and its i-th input is a
// lambda that refers to the i-th parameter.
export function recursiveLet(code: Code, call: Call, i: number): Id | null {
  const f = code.nodes[call.fn], a = code.nodes[call.args[i]];
  if (f?.kind !== "lambda" || a?.kind !== "lambda" || !f.params[i]) return null;
  const p = f.params[i];
  return subtree(code, a.id).some((x) => { const n = code.nodes[x]; return n?.kind === "ref" && n.target === p; }) ? p : null;
}

// What a definition does with a function it is given (BACKLOG L146): for
// its k-th input, when that is a function it only calls (or passes on,
// unchanged, to itself), the inputs it gives that function, each with the
// inputs of its own it is always a piece of. `map(xs, f)` calls f on an
// item of xs, so f's input is a piece of map's first: a definition that
// recurs through map on a field of what it took apart still shrinks.
// Size-change for higher-order programs, as Sereni and Jones (APLAS
// 2005) do it by a call graph through the functions passed around.
// Keyed by the function's input k, then f's input j, then the definition's
// input i: strict when always a proper piece.
type Applies = Map<number, Map<number, Map<number, boolean>>>;
const appliesMemo = new WeakMap<object, Map<Id, Applies>>();
function appliesTo(code: Code, c: Id): Applies {
  let memo = appliesMemo.get(code.nodes);
  if (!memo) appliesMemo.set(code.nodes, (memo = new Map()));
  const known = memo.get(c);
  if (known) return known;
  const out: Applies = new Map();
  memo.set(c, out);
  const def = code.nodes[c], lam = def?.kind === "def" && def.body ? code.nodes[def.body] : null;
  if (lam?.kind !== "lambda") return out;
  const fnParam = new Map(lam.params.map((p, k) => [p, k]));
  const size = new Map<Id, Map<number, boolean>>(lam.params.map((p, i) => [p, new Map([[i, false]])]));
  const sizeOf = (id: Id | undefined): Map<number, boolean> | undefined => {
    const n = id === undefined ? null : code.nodes[id];
    if (n?.kind === "ref") return size.get(n.target);
    // An item of a list is a piece of it (keep's one of).
    if (isCall(n) && code.nodes[n.fn]?.kind === "ref" && (code.nodes[n.fn] as NodeOf<"ref">).target === S.oneOf) {
      const of = sizeOf(n.args[0]);
      return of && new Map([...of.keys()].map((i) => [i, true]));
    }
    return undefined;
  };
  const calls = new Map<number, Map<number, boolean>[][]>();
  type Under = [id: Id, at?: { call: Call; pos: number }];
  const escapes = new Set<number>();
  const walk = deep(function* ([id, at]: Under): Generator<Under, void, void> {
    const n = code.nodes[id];
    if (!n) return;
    if (n.kind === "ref" && fnParam.has(n.target)) {
      const k = fnParam.get(n.target)!;
      // Called, or passed on in its own place to this definition again,
      // each of whose inputs is no bigger than this one's.
      if (at?.pos === -1) return;
      const self = at && code.nodes[at.call.fn]?.kind === "ref" && (code.nodes[at.call.fn] as NodeOf<"ref">).target === c && at.pos === k;
      if (self && at!.call.args.every((a, i) => a === id || i === k || !!sizeOf(a)?.has(i))) return;
      escapes.add(k);
      return;
    }
    if (isCall(n)) {
      const f = code.nodes[n.fn];
      if (f?.kind === "ref" && fnParam.has(f.target)) {
        const k = fnParam.get(f.target)!;
        if (!calls.has(k)) calls.set(k, []);
        calls.get(k)!.push(n.args.map((a) => sizeOf(a) ?? new Map()));
      }
      if (f?.kind === "lambda") f.params.forEach((p, i) => { const sz = sizeOf(n.args[i]); if (sz) size.set(p, new Map(sz)); });
      yield [n.fn, { call: n, pos: -1 }];
      for (const [pos, a] of n.args.entries()) yield [a, { call: n, pos }];
      return;
    }
    if (n.kind === "match" || n.kind === "fold") {
      const from = sizeOf(n.scrutinee);
      if (from) for (const a of n.arms) for (const b of (code.nodes[a] as NodeOf<"arm">).binds) size.set(b, new Map([...from.keys()].map((i) => [i, true])));
    }
    for (const x of kids(n)) yield [x];
  });
  walk([lam.body]);
  for (const [k, cs] of calls) {
    if (escapes.has(k)) continue;
    const byInput = new Map<number, Map<number, boolean>>();
    const arity = Math.max(...cs.map((a) => a.length));
    for (let j = 0; j < arity; j++) {
      // What every call's j-th input is always a piece of.
      let common = new Map<number, boolean>(cs[0][j] ?? []);
      for (const a of cs.slice(1)) {
        const here = a[j] ?? new Map<number, boolean>();
        common = new Map([...common].filter(([i]) => here.has(i)).map(([i, st]): [number, boolean] => [i, st && here.get(i)!]));
      }
      if (common.size) byInput.set(j, common);
    }
    if (byInput.size) out.set(k, byInput);
  }
  return out;
}

// `lambdaOf`: the function each member is, a definition's body by default
// (a recursive let's binder names its lambda).
export function terminates(code: Code, group: Id[], lambdaOf = (d: Id) => { const body = (code.nodes[d] as NodeOf<"def">).body; return body ? code.nodes[body] : null; }, isInt?: (param: Id) => boolean): boolean {
  // By pieces first; then by spines, which follows a list through a
  // function's result (spine.ts, I84).
  return byPieces(code, group, lambdaOf, isInt) || spineTerminates(code, group, lambdaOf);
}
function byPieces(code: Code, group: Id[], lambdaOf: (d: Id) => Node | null, isInt?: (param: Id) => boolean): boolean {
  const inGroup = new Set(group);
  // Guarded corecursion (L16, NUMBERS.md stage 5; Coquand 1993, Giménez
  // 1995): a group whose every call into itself is in a function stored in
  // a constructor's field (a stream's `rest`), and is what that function
  // gives back, whole or as a field of a value it makes, with no call into
  // the group in that call's own inputs or in what it matches on. Then a
  // member runs no member: it makes its value and returns, and running a
  // field's function makes one more value the same way. Consuming all of
  // it is the consumer's recursion, checked there. A group that also
  // recurs now is checked as before, its lazy calls counted as calls.
  const mentioning = new Set<Id>();
  for (const d of group) {
    const lam = lambdaOf(d);
    // From the last node back, so a node comes after its parts.
    if (lam) for (const x of subtree(code, lam.id).reverse()) {
      const n = code.nodes[x];
      if (n?.kind === "ref" ? inGroup.has(n.target) : n && children(n).some((c) => mentioning.has(c))) mentioning.add(x);
    }
  }
  const mentions = (x: Id) => mentioning.has(x);
  const guarded = deep(function* (id: Id): Generator<Id, boolean, boolean> {
    const n = code.nodes[id];
    if (!mentions(id)) return true;
    if (isCall(n)) {
      const f = code.nodes[n.fn];
      if (f?.kind === "ref" && inGroup.has(f.target)) return !n.args.some(mentions);
      if (f?.kind === "ref" && code.nodes[f.target]?.kind === "variant") {
        for (const a of n.args) { const l = code.nodes[a]; if (!(l?.kind === "lambda" && mentions(a) && (yield l.body)) && !(yield a)) return false; }
        return true;
      }
      return false;
    }
    if (n.kind === "match") {
      if (mentions(n.scrutinee)) return false;
      for (const a of n.arms) if (!(yield (code.nodes[a] as NodeOf<"arm">).body)) return false;
      return !n.otherwise || (yield n.otherwise);
    }
    return false;
  });
  const guardedLambda = (a: Id): boolean => { const l = code.nodes[a]; return l?.kind === "lambda" && mentions(a) && guarded(l.body); };
  // A member's value with every call into the group behind such a field, so
  // nothing recurs now. The case must be what the member gives back: given
  // to a function or matched on here, its field may be run at once, as
  // `again(n) = run it(later(() => again(n)))` does without end (I2049).
  const lazy = deep(function* (id: Id): Generator<Id, boolean, boolean> {
    const n = code.nodes[id];
    if (!n || !mentions(id)) return true;
    if (isCall(n)) {
      const f = code.nodes[n.fn];
      // A let's value isn't followed; what it is used in is.
      if (f?.kind === "lambda") return !n.args.some(mentions) && (yield f.body);
      if (f?.kind !== "ref" || code.nodes[f.target]?.kind !== "variant") return false;
      for (const a of n.args) if (!guardedLambda(a) && !(yield a)) return false;
      return true;
    }
    if (n.kind === "match") {
      if (mentions(n.scrutinee)) return false;
      for (const a of n.arms) if (!(yield (code.nodes[a] as NodeOf<"arm">).body)) return false;
      return !n.otherwise || (yield n.otherwise);
    }
    return false;
  });
  if (group.every((d) => { const lam = lambdaOf(d); return lam?.kind === "lambda" && lazy(lam.body); })) return true;
  const graphs: CallGraph[] = [];
  for (const d of group) {
    const lam = lambdaOf(d);
    if (lam?.kind !== "lambda") return false;
    // An Int counted towards a bound shrinks at that call (L46, counting.ts).
    const counted = group.length === 1 ? countedCalls(code, d, lam, isInt) : new Set<string>();
    // size.get(b): for each input i that b is (false) or is a piece of (true)
    const size = new Map<Id, Map<number, boolean>>(lam.params.map((p, i) => [p, new Map([[i, false]])]));
    const sizeOf = (id: Id | undefined): Map<number, boolean> | undefined => {
      const n = id === undefined ? null : code.nodes[id];
      if (n?.kind === "ref") return size.get(n.target);
      const g = isCall(n) && n.args.length === 1 ? code.nodes[n.fn] : null;
      if (isCall(n) && g?.kind === "ref" && (piecesOf(code).has(g.target) || piecesSeen.has(g.target))) {
        const of = sizeOf(n.args[0]);
        return of && new Map([...of.keys()].map((i) => [i, true]));
      }
      // An array's front (lists as arrays match on it, C30d3b): its
      // first item and the rest, as large as the array; a match on it
      // gives pieces (round 13: a value recurring over a list as arrays
      // was held to Diverge).
      if (isCall(n) && g?.kind === "ref" && g.target === "builtin.array.front") return sizeOf(n.args[0]);
      return undefined;
    };
    let ok = true;
    const walk = deep(function* (id: Id): Generator<Id, void, void> {
      const n = code.nodes[id];
      if (n.kind === "ref" && inGroup.has(n.target)) ok = false;
      if (isCall(n)) {
        const f = code.nodes[n.fn];
        // A function of the group given to one that only calls it on
        // pieces of its other inputs (L146: `map(args, show formula)`).
        const applies = f.kind === "ref" && !inGroup.has(f.target) && code.nodes[f.target]?.kind === "def" ? appliesTo(code, f.target) : null;
        if (applies?.size) {
          const given = (j: Map<number, Map<number, boolean>>) => {
            const at = new Map<number, Map<number, boolean>>();
            for (const [jj, from] of j) for (const [ic, st] of from) sizeOf(n.args[ic])?.forEach((s2, i) => {
              const m = at.get(jj) ?? new Map<number, boolean>();
              m.set(i, (m.get(i) ?? false) || st || s2);
              at.set(jj, m);
            });
            return at;
          };
          const skip = new Set<number>();
          n.args.forEach((a, k) => {
            const uses = applies.get(k), x = code.nodes[a];
            if (!uses) return;
            if (x?.kind === "ref" && inGroup.has(x.target)) {
              const arcs: Arc[] = [];
              given(uses).forEach((m, j) => m.forEach((st, i) => arcs.push([i, j, st])));
              graphs.push({ from: d, to: x.target, arcs });
              skip.add(k);
            } else if (x?.kind === "lambda") given(uses).forEach((m, j) => { if (x.params[j]) size.set(x.params[j], m); });
          });
          if (skip.size) { yield* n.args.filter((_, k) => !skip.has(k)); return; }
        }
        if (f.kind === "ref" && inGroup.has(f.target)) {
          const arcs: Arc[] = [];
          n.args.forEach((a, j) => sizeOf(a)?.forEach((strict, i) => arcs.push([i, j, strict])));
          n.args.forEach((_, j) => { if (counted.has(`${n.id}:${j}`)) arcs.push([j, j, true]); });
          graphs.push({ from: d, to: f.target, arcs });
          yield* n.args;
          return;
        }
        if (f.kind === "lambda") {
          f.params.forEach((p, i) => { const sz = sizeOf(n.args[i]); if (sz) size.set(p, new Map(sz)); });
          yield* n.args;
          yield f.body;
          return;
        }
      }
      // A representation's match (REPRESENTATIONS.md; array of List's,
      // C30d3b) takes its first argument apart like a match: the
      // parameters of the functions given to it are pieces of it.
      if (isCall(n) && code.nodes[n.fn]?.kind === "ref" && matchersOf(code).has((code.nodes[n.fn] as NodeOf<"ref">).target)) {
        const from = sizeOf(n.args[0]);
        if (from) for (const a of n.args.slice(1)) {
          const l = code.nodes[a];
          if (l?.kind === "lambda") for (const p of l.params) size.set(p, new Map([...from.keys()].map((i) => [i, true])));
        }
      }
      if (n.kind === "match" || n.kind === "fold") {
        const from = sizeOf(n.scrutinee);
        if (from) {
          for (const a of n.arms) {
            for (const b of (code.nodes[a] as NodeOf<"arm">).binds) size.set(b, new Map([...from.keys()].map((i) => [i, true])));
          }
        }
      }
      yield* kids(n);
    });
    walk(lam.body);
    if (!ok) return false;
  }

  return sizeChangeCloses(graphs);
}

// ---------------------------------------------------------------- editor API

export type Filling =
  | { kind: "ref"; target: Id; type: Type }
  | { kind: "call"; target: Id; arity: number; type: Type }
  | { kind: "lit"; of: "number" | "text" | "int" }
  // `on` null: on a value given next (the scrutinee starts as a hole).
  | { kind: "match" | "fold"; on: Id | null; type: Id }
  | { kind: "lambda"; arity: number; params?: Type[] }
  // A definition with results used the way it declares: `x, y = polar(□, □)`.
  | { kind: "use"; target: Id }
  // A match on the values of an Int, Float64 or Text in scope (L164c,
  // E225): one value's arm and the otherwise, holes.
  | { kind: "values"; on: Id; type: Id }
  // A record in scope with one field changed (E214): `set((m) ↦ m.pc,
  // machine, □)`, where the same type is wanted.
  | { kind: "set"; on: Id; field: Id; type: Id };

// Everything that can go in a hole without a type or effect error: variables
// in scope, definitions, builtins and constructors (as values, or called with
// holes for their inputs when their result fits), literals, and a case
// analysis of any data in scope. This is the editor's palette: it never
// offers something that would be an error, so the user can't make one.
const isInterface = (code: Code, def: Id): boolean => {
  const body = (code.nodes[def] as NodeOf<"def"> | undefined)?.body;
  return !!body && code.nodes[body]?.kind === "typedef" && !!(code.nodes[body] as NodeOf<"typedef">).interface;
};

// A definition with results asked in its direction, as a use would ask
// it: the other ports given, out true. Either why its results can't all be
// found, or the effects that direction has (Choice for more than one
// answer, Diverge for a search that may not end).
const directionsKept = new Map<Id, { nodes: Node[]; effects: Id[] }>();
export function resultsDirection(code: Code, d: Id, names: Names = {}): { why: string } | { effects: Id[] } {
  const def = code.nodes[d] as NodeOf<"def">;
  const lam = code.nodes[def.body!] as NodeOf<"lambda">;
  const ins = portsOf(code.nodes, d)!.inputs;
  // Only what the definition reaches, with every type and builtin: the
  // modes analysis of the whole library for each was 100 to 200 ms (C165).
  const reach = new Set([d, ...dependencies(code, d)]);
  const defs = code.defs.filter((x) => reach.has(x) || code.nodes[(code.nodes[x] as NodeOf<"def">).body ?? ""]?.kind === "typedef");
  const nodes: Record<Id, Node> = {};
  for (const id of nodesWhere(code, "builtin", (n) => n.kind === "builtin", ["builtin"])) nodes[id] = code.nodes[id];
  for (const x of defs) for (const id of subtree(code, x)) nodes[id] = code.nodes[id];
  // The same nodes as an earlier ask of d's: its effects stand (E253c: two
  // of physics' definitions with results took 26 ms of each edit's check).
  // A why isn't kept, since it says the names.
  const mine = nodeValues(nodes), was = directionsKept.get(d);
  if (was && was.nodes.length === mine.length && was.nodes.every((n, i) => n === mine[i])) return { effects: was.effects };
  const add = (n: Node) => { nodes[n.id] = n; return n.id; };
  const given = Object.fromEntries(ins.map((p) => [p, add({ id: `${d}:given:${p}`, kind: "hole" })]));
  given.out = add({ id: `${d}:true`, kind: "ref", target: TRUE });
  const binds = Object.fromEntries(conditionResults(code.nodes, d)!.map((r) => [r, add({ id: `${d}:as:${r}`, kind: "binder" })]));
  const fn = add({ id: `${d}:fn`, kind: "ref", target: d });
  const use: Bound = { id: `${d}:results`, kind: "call", fn, given, binds, body: add({ id: `${d}:body`, kind: "hole" }) };
  add(use);
  const asked = { nodes, defs };
  try {
    const p = planSolve(asked, use);
    let ends = true;
    if (p.mode === "relational") {
      const v = solveMode(asked, use, names);
      // Unfinished (a hole still in it): judged when it is filled, as a
      // use of it is (above).
      const stuck = v?.stuck.includes("a hole") ? [] : v?.stuck ?? [];
      if (stuck.length) return { why: stuck.find((x) => x.startsWith("nothing gives")) ?? `${stuck[0]} never gets what it needs` };
      ends = !!v?.ends;
    } else if (p.status !== "solved") return { why: `it needs ${p.needMore} more known port${p.needMore === 1 ? "" : "s"}` };
    const effects = [...(oneAnswer(asked, use) ? [] : [CHOICE]), ...(ends ? [] : [DIVERGE])];
    directionsKept.set(d, { nodes: mine, effects });
    return { effects };
  } catch (e) { return { why: (e as Error).message }; }
}

export function fillings(code: Code, info: Info, hole: Id): Filling[] {
  const next = fillingsInPieces(code, info, hole);
  for (;;) { const out = next(); if (out) return out; }
}
// The same, a piece at a time (I167j): each call runs a few dozen
// candidates and gives null, until the last gives the fillings, so the
// editor can give the page back between pieces. On the library's layer,
// as its check is (E253e): the scans of every node, of the program and of
// each filled one, read the library's picks, piece by piece.
export function fillingsInPieces(code: Code, info: Info, hole: Id): () => Filling[] | null {
  const steps = fillingSteps(code, info, hole), layered = !!layerOf(code) && !derived.has(code);
  return () => { const r = layered ? scanningOnLayer(code, () => steps.next()) : steps.next(); return r.done ? r.value : null; };
}
const PIECE = 40;
function* fillingSteps(code: Code, info: Info, hole: Id): Generator<void, Filling[]> {
  const h = info.holes.get(hole);
  if (!h) return [];
  // The candidates' types are made (their schemes instantiated, their
  // rows widened) in a trial of the check's substitution, never in it: a
  // check made over this one (an edit's, inferEdited) took its variables
  // on from that substitution's count, and variables made in it after
  // that were numbered like that check's own, so one marked plain there
  // made a fresh one plain here (I362: Change the function on + refused,
  // its hole's function "not plain data", when the palette's search had
  // run on after the fill's check).
  const subst = info.subst.trial();
  const out: Filling[] = [];
  // Variables of the enclosing definitions' types. A filling that pins one
  // of them down changes what callers see, which may break a caller far
  // away; those fillings are confirmed by checking the whole program.
  const pinned = h.group.flatMap((d) => { const sc = info.schemes.get(d); return sc ? [...sc.vars.map((v) => `t${v}`), ...sc.rows.map((r) => `r${r}`)] : []; });
  // A row inside one of those (a search's call, first's default) reaches
  // callers through it.
  for (let more = true; more; ) {
    more = false;
    for (const c of subst.subs) {
      const f = subst.resolveRow(c.from).tail, t = subst.resolveRow(c.to).tail;
      if (f !== null && t !== null && pinned.includes(`r${t}`) && !pinned.includes(`r${f}`)) { pinned.push(`r${f}`); more = true; }
    }
  }
  // A type it pins an interface's variable to must have an
  // implementation (INTERFACES.md): sin fits where a Float64 goes, not
  // where Text does.
  const implemented = (s: Subst, from: number) => s.wanted.slice(from).every((w) => {
    const t = s.zonk(w.t);
    return t.t !== "con" || !!implementationOf(info, w.iface, t);
  });
  const fits = (t: Type, asCall: boolean): Subst | null => {
    const s = subst.trial(true);
    const from = s.wanted.length;
    try {
      if (!asCall) { s.unify(h.expected, t); return implemented(s, from) ? s : null; }
      const r = s.resolve(t);
      if (r.t !== "fn") return null;
      s.unify(h.expected, r.ret);
      s.unifyRow(r.eff, h.row);
      return implemented(s, from) ? s : null;
    } catch (e) {
      if (e instanceof TypeError) return null;
      throw e;
    }
  };
  // Checking the whole program costs a full inference, so it's shared:
  // what callers can see of a filling is only what it makes of the group's
  // types, and fillings that make the same of them pass or fail together.
  // Only the group and what depends on it can be affected, so only they
  // are rechecked. That holds for a filling that makes a new recursive
  // group too: everything in it already depends on this group.
  const affected = dependents(code, h.group);
  // Each filling is made once for both checks below, which ask one after
  // the other.
  // All of them are written into one copy of the program's nodes, the
  // last one taken out before the next goes in, instead of a copy of the
  // ~10,000 nodes each (BACKLOG E133a, SHARED-NODES.md). Each gets a Code
  // of its own, so what is kept by the Code is its own; what is kept by
  // the nodes is forgotten at each change.
  let last: [Filling, Code] | undefined, scratch: Record<Id, Node> | undefined, undo: (() => void) | undefined;
  const filled = (f: Filling): Code => {
    if (last?.[0] === f) return last[1];
    undo?.();
    forgetNodes(scratch ??= copyNodes(code.nodes));
    const r = fillHole(code, {}, hole, f, {}, scratch);
    undo = r.undo;
    derivedFrom(r.code, code, subtree(r.code, hole), true);
    return (last = [f, r.code])[1];
  };
  let before: Problem[] | undefined;
  const units = new UnitsBefore(code, info.options?.pins);
  // On the program's own check, as a layer: what it found (the row a
  // library definition's Choice reaches main through, the calls it
  // answered) is the base, and only the affected are checked again. A
  // check of its own, from fresh variables, lost such a row and passed a
  // filling the program's check refuses (I935: power filled into
  // backwards' main).
  const recheck = (c: Code) => infer(c, {}, { from: info, only: affected, units, layer: true }, info.options).errors;
  const baseline = () => (before ??= recheck(code));
  // A filling passes when it brings no error the program didn't have: not
  // only no more of them, since filling the hole can clear one (a
  // definition's results found again) while it makes another (a pinned
  // implementation's type broken).
  const noNew = (errs: Problem[]) => {
    const was = new Map<string, number>();
    for (const e of baseline()) was.set(e.message, (was.get(e.message) ?? 0) + 1);
    return errs.every((e) => { const n = was.get(e.message) ?? 0; was.set(e.message, n - 1); return n > 0; });
  };
  const whole = (f: Filling) => noNew(recheck(filled(f)));
  // A function that brings Choice where the world is (or the world under
  // a Choice) is checked against the whole program, and what that check
  // finds about the mix is the same for every function bringing the same
  // effects here: the first one's answer is kept for the rest (I40). A
  // pass says the mix is fine, so the others are checked like any other
  // filling; a failure only of the world under a Choice refuses them all.
  const mixing = new Map<string, boolean>();
  const mixChecked = (f: Filling, mix: string): boolean | undefined => {
    const k = `${mix}|${f.kind}`, known = mixing.get(k);
    if (known !== undefined) return known ? undefined : false;
    const errs = recheck(filled(f));
    if (noNew(errs)) { mixing.set(k, true); return true; }
    const was = new Set(baseline().map((e) => e.message));
    if (errs.every((e) => was.has(e.message) || e.message.includes("while a Choice is open"))) mixing.set(k, false);
    return false;
  };
  // Running a function backwards depends on its body, not just its type
  // (a call that may search forever makes the search Diverge, a square
  // makes the answer two). What the check makes of the body is its plan,
  // so a filling that leaves every plan of the group's solves as it was
  // is checked like any other; one that changes a plan, on its own.
  const solves = nodesWhere(code, "use", isUse, ["call"]).map((id) => code.nodes[id] as Use).filter((n) => h.group.includes(useTarget(code.nodes, n)));
  const plans = (c: Code) => solves.map((n) => {
    try {
      const p = planSolve(c, n);
      // A search's Diverge, and whether it can run at all, are its mode's.
      // (Running up to a hole isn't a difference: while one is left, what
      // waits on it, such as a call given holes, is stuck for that reason
      // alone, so a call filled in with holes leaves the plan as it was:
      // BACKLOG E103.)
      const v = p.mode === "relational" ? solveMode(c, n, {}) : null;
      return [p.mode, p.status, p.needMore, p.many, p.canFail, p.unique, p.predicate, p.rel?.ports.join(","), v ? `${v.ends}/${determinism(v.answers)}/${v.stuck.includes("a hole") ? "" : v.stuck.join(",")}` : ""].join("|");
    }
    catch (e) { return `!${(e as Error).message}`; }
  }).join(";");
  let planned: string | undefined;
  // What a whole check says, units aside, follows from what a filling
  // makes of the group's types (and, where it changes one, of its solves'
  // plans): fillings that make the same of them pass or fail together, so
  // one check answers for them all. Units are the exception: what a call
  // does to them is the callee's own (multiply multiplies them, add needs
  // them equal), so each filling's units are checked on their own, a small
  // part of a check (BACKLOG E103: fall's holes asked ~1,000 whole checks
  // each, one per thing an offer names).
  const groupTypes = h.group.flatMap((d) => { const sc = info.schemes.get(d); return sc ? [sc.type] : []; });
  const unitsOf = (c: Code, quick = false) => new Set([...unitProblems(c, {}, affected, units, quick, info.options?.pins), ...pinnedUnits(c, {}, info.schemes, info.options?.pins, affected)].map((u) => u.message));
  let unitsBefore: Set<string> | undefined;
  const noNewUnits = (now: Set<string>) => [...now].every((m) => (unitsBefore ??= unitsOf(code)).has(m));
  // A program with no unit declared has none to break, so the filled
  // program needn't be written (E253e: a new definition's 1,400 offers).
  // What a filling does to units is what it makes of the group's own
  // constraints: a caller's are its own with the group's inlined, so
  // fillings that give the group the same constraints, their new nodes
  // renumbered, give every caller the same, and one check answers for
  // them all (E103, design (2) of INCREMENTAL-CHECK-2026-11-10.md: the
  // worst of fall's holes asked 250 unit checks with 36 keys).
  const unitsKept = new Map<string, boolean>();
  const unitsKey = (c: Code) => {
    const fresh = new Map<string, number>();
    const term = (t: string) => t.replace(/[^/:]+/g, (id) => (code.nodes[id] !== undefined ? id : `#${fresh.get(id) ?? (fresh.set(id, fresh.size), fresh.size - 1)}`));
    return h.group.map((d) => unitConstraints(c, d).map((x) => JSON.stringify([x.terms.map(([t, v]) => [term(t), v]), x.rhs, x.why])).join(";")).join("|");
  };
  const unitsHold = (f: Filling) => {
    if (!units.anyUnit) return true;
    const c = filled(f), k = unitsKey(c);
    let ok = unitsKept.get(k);
    if (ok === undefined) unitsKept.set(k, (ok = noNewUnits(unitsOf(c, true))));
    return ok;
  };
  const checked = new Map<string, boolean>();
  const byKind = (key: string, f: Filling): boolean => {
    let ok = checked.get(key);
    if (ok === undefined) {
      checked.set(key, (ok = noNew(infer(filled(f), {}, { from: info, only: affected, units, noUnits: true, layer: true }, info.options).errors)));
      return ok && unitsHold(f);
    }
    return ok && unitsHold(f);
  };

  // The plans a filling makes, or null when they are the program's.
  const newPlans = (f: Filling): string | null => { const now = plans(filled(f)); return now === (planned ??= plans(code)) ? null : now; };
  const pinnedGroup = h.group.some((d) => info.options?.pins?.[d]);
  const callers = [...affected].some((d) => !h.group.includes(d));
  // Where the callers use the group, and the types the program gave each
  // use (E103f). A filling only narrows the group's types, so a caller
  // that checks after it uses them at an instance of what it used before:
  // a filling whose group types can't meet a use's old type fails the
  // whole check, and is refused without one (physics fall's result,
  // free before it's filled: 1,063 whole checks for its 2,270 offers, one
  // for each type it was pinned to, nearly all refused at main).
  const uses = callers ? [...affected].filter((d) => !h.group.includes(d)).flatMap((d) => subtree(code, d)).flatMap((id) => {
    const n = code.nodes[id], t = info.typeOf.get(id);
    return n?.kind === "ref" && h.group.includes(n.target) && t ? [{ def: n.target, t: subst.zonk(t) }] : [];
  }) : [];
  const meetsUses = (s: Subst): boolean => {
    if (!uses.length) return true;
    const t = s.trial();
    // The group's type under s with every variable fresh: only weaker than
    // its scheme, so a use it can't meet is one the scheme can't either.
    const vars = new Map<number, Type>(), rows = new Map<number, number>();
    const fresh = (x: Type): Type => {
      x = t.resolve(x);
      if (x.t === "var") { let v = vars.get(x.v); if (!v) vars.set(x.v, (v = t.fresh())); return v; }
      if (x.t === "con") return { t: "con", id: x.id, args: x.args.map(fresh) };
      const r = t.resolveRow(x.eff);
      const tail = r.tail === null ? null : (rows.get(r.tail) ?? (rows.set(r.tail, t.next++), rows.get(r.tail)!));
      return { t: "fn", params: x.params.map(fresh), ret: fresh(x.ret), eff: { effs: r.effs, tail } };
    };
    try {
      for (const u of uses) {
        const sc = info.schemes.get(u.def);
        if (!sc) continue;
        vars.clear(); rows.clear();
        t.unify(fresh(sc.type), u.t);
      }
      return true;
    } catch (e) {
      if (e instanceof TypeError) return false;
      throw e;
    }
  };
  const around: Type[] = [h.expected, { t: "fn", params: h.scope.map((b) => b.type), ret: h.expected, eff: h.row }];
  let aroundBefore: string | undefined;
  // A definition with results is checked by its direction's verdict too
  // (results(), and an implementation that gives it), which its body
  // decides: splitting an input there is checked against the program.
  const withResults = h.group.some((d) => { const n = code.nodes[d]; return n?.kind === "def" && !!conditionResults(code.nodes, d); });
  // A definition with results here or among what depends on this one has
  // a direction its body decides, so each filling asks it again (I100):
  // one with something else where a result's length was used can leave a
  // result unfound, or give it several answers where an implementation
  // needs one (float64 polar, cordic vector). A filling that keeps every
  // direction as it was is checked like any other; one that
  // loses a result is refused, and one that changes its effects (an
  // implementation may need one answer) is checked against the program.
  const directions = new Map([...affected].flatMap((d) => { const n = code.nodes[d]; return n?.kind === "def" && !!conditionResults(code.nodes, d) ? [[d, JSON.stringify(resultsDirection(code, d))] as const] : []; }).filter(([, r]) => !r.includes('"why"')));
  const direction = (f: Filling): "same" | "lost" | "changed" => {
    let out: "same" | "changed" = "same";
    for (const [d, was] of directions) {
      const now = resultsDirection(filled(f), d);
      if ("why" in now) return "lost";
      if (JSON.stringify(now) !== was) out = "changed";
    }
    return out;
  };
  // A held definition keeps its pin only while a filling brings no effect
  // into its body's row that the pin doesn't let through (E103h): a
  // search's Choice or an Abort in a definition held pure makes its type
  // smaller than the pin, which the whole check refuses ("is pinned to
  // (a, a, a) -> a …, and this makes it (a, a, a) -[Choice]-> a"). The row
  // is the body's own (the definition's type is the pin's, met after the
  // check), with every row whose effects are kept in it; a pin lets
  // through what the body did already, and Console, the world effect a
  // pin's open row carries (signatures.ts rigid).
  const pinRows = h.group.filter((d) => info.options?.pins?.[d]).flatMap((d) => {
    const body = (code.nodes[d] as NodeOf<"def"> | undefined)?.body;
    const t = body ? info.typeOf.get(body) : undefined, r = t && subst.resolve(t);
    if (r?.t !== "fn") return [];
    const own = subst.resolveRow(r.eff);
    if (own.tail === null) return [];
    const tails = new Set([own.tail]);
    for (let more = true; more; ) {
      more = false;
      for (const c of subst.subs) {
        const from = subst.resolveRow(c.from).tail, to = subst.resolveRow(c.to).tail;
        if (from !== null && to !== null && tails.has(to) && !tails.has(from)) { tails.add(from); more = true; }
      }
    }
    return [{ tails: [...tails], lets: new Set([...own.effs, CONSOLE]) }];
  });
  // And its inputs keep the pin's types (E103i): a filling that makes an
  // input of a definition held at (a, a, a) -> a a Float64 can't keep it,
  // which the whole check says ("… and this makes it (Float64, a, a) -> a").
  // The body's inputs, as the filling leaves them, are unified with the
  // pin's held rigid; only its result is left to the check, which may
  // lift it (liftPinned).
  const pinInputs = h.group.flatMap((d) => {
    const pin = info.options?.pins?.[d], body = (code.nodes[d] as NodeOf<"def"> | undefined)?.body;
    const t = pin && body ? info.typeOf.get(body) : undefined, r = t && subst.resolve(t);
    return pin && r?.t === "fn" ? [{ pin, params: r.params }] : [];
  });
  const keepsPinInputs = (s: Subst) => pinInputs.every(({ pin, params }) => {
    const t = s.trial(), plainArgs = t.plainArgs;
    t.plainArgs = (id, args) => (id.startsWith(`${RIGID}any.`) ? null : plainArgs(id, args));
    const want = rigid(fresh(pin, t));
    if (want.t !== "fn" || want.params.length !== params.length) return true;
    try { params.forEach((x, i) => t.unify(x, want.params[i])); return true; } catch (e) { if (e instanceof TypeError) return false; throw e; }
  });
  const keepsPin = (s: Subst) => pinRows.every((p) => p.tails.every((tail) => s.resolveRow({ effs: [], tail }).effs.every((e) => p.lets.has(e))));
  // A definition of the group solved where it is used, in a definition the
  // check reads, may do nothing but search (the use's check, "performs …,
  // and a function that acts can't be run backwards"). A filling that
  // brings it another effect is refused there, since effects a row has
  // stay in it: refused without the check (BACKLOG E103: 162 of fall's
  // 707 checks). Only where the program has no such refusal already,
  // which the check would find again.
  const acting = (s: Subst, d: Id) => {
    const t = s.resolve(info.schemes.get(d)!.type);
    return t.t === "fn" && s.resolveRow(t.eff).effs.some((e) => e !== CHOICE && e !== DIVERGE);
  };
  const read = solves.length ? new Set([...affected].flatMap((d) => subtree(code, d))) : new Set<Id>();
  const solvedAt = new Set(solves.filter((n) => read.has(n.id)).map((n) => useTarget(code.nodes, n)));
  const solvedPure = [...solvedAt].filter((d) => info.schemes.has(d) && !acting(subst, d));
  const safe = (s: Subst, f: Filling, risky: boolean | "field", mix?: string, brings = "") => {
    if (pinRows.length && !keepsPin(s)) return false;
    if (solvedPure.some((d) => acting(s, d))) return false;
    // (A literal's type is settled by the whole check, which may take it
    // as the pin's: it is left to that check.)
    if (pinInputs.length && f.kind !== "lit" && !keepsPinInputs(s)) return false;
    if (mix && !risky) { const m = mixChecked(f, mix); if (m !== undefined) return m; }
    const dir = directions.size ? direction(f) : "same";
    if (dir === "lost") return false;
    if (dir === "changed") return whole(f);
    // An interface's operation (sin, divide) is checked whole, but two of
    // one interface that leave the group and the hole the same types,
    // what their variables need included (sin and cos at Trig), pass or
    // fail together: one check answers for both (I167: a new definition's
    // 35 operations were 35 checks, 0.3 s).
    if (risky === "field" && !(withResults && (f.kind === "match" || f.kind === "fold"))) return byKind(`field ${f.kind}|${groupKey(s, [...groupTypes, ...around])}${brings}`, f);
    if (risky || (withResults && (f.kind === "match" || f.kind === "fold"))) return whole(f);
    // A filling the callers can't use is refused before its plans are
    // worked out (each a modes analysis of the group, E103g).
    if (!meetsUses(s)) return false;
    const plan = solves.length ? newPlans(f) : null;
    if (plan !== null) return byKind(`plan ${plan}|${groupKey(s, [...groupTypes, ...around])}${brings}`, f);
    // A row only renamed pins nothing: a pure call's empty row joining the
    // definition's. (A type variable renamed may still be pinned: the new
    // one can carry a constraint, records of Float64s say.)
    const touches = pinned.some((k) => {
      const v = +k.slice(1);
      if (k[0] === "t") return s.types.has(v);
      if (!s.rows.has(v)) return false;
      const r = s.resolveRow({ effs: [], tail: v });
      return r.effs.length > 0 || r.tail === null || pinned.includes(`r${r.tail}`);
    });
    // A pinned group's own type is the pin's, so what its body makes of
    // the hole is seen in the hole: the type it expects, the effects
    // around it, the inputs in scope. Fillings that change none of those
    // keep the pin; the others are checked against it.
    const held = pinnedGroup && groupKey(s, around) !== (aroundBefore ??= groupKey(subst, around));
    if (!touches && !held) return true;
    // What a filling pins of the group's own types is seen only by its
    // callers: with none (a new definition, main), there is no one it can
    // break, and the hole's fit above already holds the group's own
    // constraints (I157: a new definition's 1,068 offers asked ~500
    // checks of it, 3.7 s). Its units are still its own.
    if (!callers && !held) return unitsHold(f);
    return byKind(groupKey(s, [...groupTypes, ...(pinnedGroup ? around : [])]) + brings, f);
  };
  // A filling that brings Choice or the world where the other is may break
  // the rule that the world isn't touched under Choice, which only the
  // whole check sees.
  // A hole whose row is still open (an `else` given to first, which runs
  // outside first's handler) may join the definition's own row, so what
  // the definition does counts as near too.
  const hereRow = subst.resolveRow(h.row);
  const groupEffs = hereRow.tail === null ? [] : groupTypes.flatMap((t) => { const r = subst.resolve(t); return r.t === "fn" ? subst.resolveRow(r.eff).effs : []; });
  const near = new Set([...hereRow.effs, ...groupEffs]);
  const expected = subst.resolve(h.expected);
  const underChoice = near.has(CHOICE) || (expected.t === "fn" && subst.resolveRow(expected.eff).effs.includes(CHOICE));
  const mixes = (effs: Id[]) => effs.some((e) => (e === CHOICE ? [...near].some((x) => WORLD.includes(x)) : WORLD.includes(e) && underChoice));
  const consider = (target: Id, t: Type, risky: boolean | "field" = false) => {
    const ft = subst.resolve(t);
    const effs = ft.t === "fn" ? subst.resolveRow(ft.eff).effs : [];
    const mix = mixes(effs) ? [...effs].sort().join(",") : undefined;
    // A caller sees the group's Choice dropped where the inputs answer
    // each builtin that brings it (L125b, signs.ts totalCall), which
    // asks what each one is (mod's b not 0, sqrt's x not negative) and
    // keeps a search's: two fillings bringing Choice answer for each other
    // only when they are the same builtin or both not one (steady pow's
    // check refused mod in fall).
    const brings = effs.includes(CHOICE) ? (PARTIAL[target] ? `|partial ${target}` : "|choice") : "";
    const asRef = fits(t, false);
    const ref: Filling = { kind: "ref", target, type: t };
    if (asRef && safe(asRef, ref, risky, mix, brings)) out.push(ref);
    const r = subst.resolve(t);
    const asCall = r.t === "fn" ? fits(t, true) : null;
    const call: Filling = { kind: "call", target, arity: r.t === "fn" ? r.params.length : 0, type: t };
    if (asCall && safe(asCall, call, risky, mix, brings)) out.push(call);
  };
  for (const b of h.scope) consider(b.id, b.type);
  // An input nothing has given a type yet can still be called: calling it
  // with n inputs is what says it's a function of n (before(□, □)).
  for (const b of h.scope) {
    if (subst.resolve(b.type).t !== "var") continue;
    for (const arity of [1, 2, 3]) {
      const s = subst.trial(true);
      const t: Type = { t: "fn", params: Array.from({ length: arity }, () => s.fresh()), ret: s.fresh(), eff: s.freshRow() };
      try { s.unify(b.type, t); s.unify(h.expected, t.ret); s.unifyRow(t.eff, h.row); } catch (e) { if (e instanceof TypeError) continue; throw e; }
      const call: Filling = { kind: "call", target: b.id, arity, type: s.zonk(t) };
      if (safe(s, call, false)) out.push(call);
    }
  }
  // Referring to the group itself, or to a def that depends on it, makes a
  // recursive group whose checks (does it end?) see the body: confirmed.
  let tried = 0;
  for (const [d, sc] of info.schemes) {
    if (info.hidden.has(d)) continue;
    if (h.group.includes(d)) consider(d, sc.type, true);
    else consider(d, mayDoNow(code, sc, subst), affected.has(d));
    if (++tried % PIECE === 0) yield;
  }
  // One + for every number type (NUMBERS.md, "One `+`"): the palette
  // offers the generic arithmetic, not each type's own, which stored
  // programs keep and which is what the generic resolves to.
  // `by its ways` only for an implementation's field that has a way.
  const wayField = () => {
    const call = nodeValues(code.nodes).find((n): n is Call => isCall(n) && n.args.includes(hole));
    const v = call && code.nodes[call.fn]?.kind === "ref" ? code.nodes[(code.nodes[call.fn] as NodeOf<"ref">).target] : null;
    return v?.kind === "variant" && waysIn(code).has(v.fields[call!.args.indexOf(hole)]);
  };
  for (const [id, sig] of Object.entries(SIGS)) if (!PER_TYPE.has(id) && !info.hidden.has(id) && (id !== S.byItsWays || wayField())) { consider(id, sig(subst)); if (++tried % PIECE === 0) yield; }
  // A private constructor only where the checker would take it.
  const insiders = info.options?.insiders ? new Set(info.options.insiders) : null;
  const outside = !!insiders && !h.group.every((d) => insiders.has(d));
  const library = info.options?.library ? new Set(info.options.library) : null;
  const atTop = nodesOfKindIn(code.nodes, "def").some((d) => d.kind === "def" && d.body === hole);
  for (const [part, def] of info.owner) {
    const n = code.nodes[part];
    // An interface's constructor makes an implementation, so it's offered
    // only as a definition's whole body: elsewhere an operation of the same
    // name (Twice's twice) is what's meant (BACKLOG E141).
    if (n.kind === "variant") { if (!(n.private && outside && (!library || library.has(def))) && (atTop || !isInterface(code, def))) consider(part, constructorType(code, subst, def, part)); }
    // A field of a one-case type reads it from a value: fst(p), pages(c).
    // An interface's operation is checked whole: what its type ends up
    // as decides whether there is an implementation.
    // Arithmetic's and Ordered's operations are offered as the one + − · <.
    else if (code.nodes[part].kind === "field" && (def === "std.arithmetic" || def === "std.ordered")) continue;
    else if (code.nodes[part].kind === "field") { const t = fieldType(code, subst, def, part); if (t) consider(part, t, isInterface(code, def) && "field"); }
    if (++tried % PIECE === 0) yield;
  }
  const lit = (of: "number" | "text" | "int", t: Type) => { const f: Filling = { kind: "lit", of }; const s = fits(t, false); if (s && safe(s, f, false)) out.push(f); };
  lit("number", num);
  lit("text", str);
  lit("int", { t: "con", id: INT, args: [] });
  const ex = subst.resolve(h.expected);
  if (ex.t === "fn") out.push({ kind: "lambda", arity: ex.params.length, params: ex.params.map((t) => subst.zonk(t)) });
  // Where any type goes (a new value, say), a function is one too: of one
  // input or two, so a local helper can be started there (BACKLOG E128).
  else if (ex.t === "var") for (const arity of [1, 2]) {
    const s = subst.trial(true);
    const t: Type = { t: "fn", params: Array.from({ length: arity }, () => s.fresh()), ret: s.fresh(), eff: s.freshRow() };
    try { s.unify(h.expected, t); } catch (e) { if (e instanceof TypeError) continue; throw e; }
    const f: Filling = { kind: "lambda", arity };
    if (safe(s, f, false)) out.push(f);
  }
  // A use of a definition with results (RESULTS.md): its value is its
  // body's, a hole of this one's type, so it fits; what its direction
  // brings (Choice, say) is checked against the whole program.
  for (const d of info.schemes.keys()) {
    const n = code.nodes[d];
    if (info.hidden.has(d) || n?.kind !== "def" || !conditionResults(code.nodes, d)?.length || code.nodes[n.body ?? ""]?.kind !== "lambda") continue;
    const f: Filling = { kind: "use", target: d };
    if (whole(f)) out.push(f);
  }
  const dataTypes = [...new Set(info.owner.values())].filter((d) => !(code.nodes[(code.nodes[d] as NodeOf<"def">).body!] as NodeOf<"typedef">).effect);
  // The standard library's types that are data you write programs about;
  // the rest (Unit, Html, Event…) would only crowd the palette.
  const STD_SPLIT = ["std.bool", "std.list", "std.tuple2", "std.optional"];
  const splittable = dataTypes.filter((t) => !t.startsWith("std.") || STD_SPLIT.includes(t));
  // A name nothing has typed, split as what it most likely is: one of the
  // program's own types, then a List, an Optional, a pair or a Bool, which
  // a name rarely is before something says so (I9060: Enter on `match xs`
  // in a new function made xs a Bool), then the types modules publish.
  const LIKELY = ["std.list", "std.optional", "std.tuple2", "std.bool"];
  const chance = (t: Id) => (LIKELY.includes(t) ? LIKELY.indexOf(t) : t.startsWith("@") ? LIKELY.length : -1);
  const likely = [...splittable].sort((a, b) => chance(a) - chance(b));
  for (const b of h.scope) {
    const bt = subst.resolve(b.type);
    if (bt.t === "con" && dataTypes.includes(bt.id)) {
      // Splitting an input of a definition with results can end its
      // computed-forward direction, so there it is checked as well.
      const split = (f: Filling) => { if (!withResults || whole(f)) out.push(f); };
      split({ kind: "match", on: b.id, type: bt.id });
      if (recursiveType(code, bt.id)) split({ kind: "fold", on: b.id, type: bt.id });
      // The same record with one field new, where a value of its type
      // goes: rebuilding it from its own fields but one is what `set`
      // says (E214; machine rebuilt its 8-field Machine 12 times).
      const td = code.nodes[(code.nodes[bt.id] as NodeOf<"def">).body!] as NodeOf<"typedef">;
      const only = td.variants.length === 1 && !td.interface ? code.nodes[td.variants[0]] as NodeOf<"variant"> : null;
      // Where that type is the one wanted, or where anything goes and it is
      // the definition's own input (a step from one state to the next):
      // not every field of every record in scope wherever anything goes.
      const input = h.group.some((d) => { const l = code.nodes[(code.nodes[d] as NodeOf<"def"> | undefined)?.body ?? ""]; return l?.kind === "lambda" && l.params.includes(b.id); });
      const asIs = only && only.fields.length > 1 && (input || subst.resolve(h.expected).t === "con") ? fits(b.type, false) : null;
      if (asIs) for (const field of only!.fields) {
        const f: Filling = { kind: "set", on: b.id, field, type: bt.id };
        if (safe(asIs, f, false)) out.push(f);
      }
    } else if (bt.t === "con" && [INT, NUMBER, STRING].includes(bt.id)) {
      const f: Filling = { kind: "values", on: b.id, type: bt.id };
      if (!withResults || whole(f)) out.push(f);
    } else if (bt.t === "var") {
      // Nothing says what it is yet (a new input, say): splitting it by the
      // cases of a type is what says so. Checked like any filling that pins
      // a variable down.
      for (const type of likely) {
        const td = code.nodes[(code.nodes[type] as NodeOf<"def">).body!] as NodeOf<"typedef">;
        const s = subst.trial(true);
        try { s.unify(bt, { t: "con", id: type, args: td.params.map(() => s.fresh()) }); } catch (e) { if (e instanceof TypeError) continue; throw e; }
        for (const kind of recursiveType(code, type) ? ["match", "fold"] as const : ["match"] as const) {
          const f: Filling = { kind, on: b.id, type };
          if (safe(s, f, false)) out.push(f);
        }
      }
      // Or by its values, as a Text or an Int (E225).
      for (const type of [STRING, INT]) {
        const s = subst.trial(true);
        try { s.unify(bt, { t: "con", id: type, args: [] }); } catch (e) { if (e instanceof TypeError) continue; throw e; }
        const f: Filling = { kind: "values", on: b.id, type };
        if (safe(s, f, false)) out.push(f);
      }
    }
  }
  // A case analysis of a value still to be given: `if` is this on a Bool.
  // Its arms are holes and its value is the hole's, so its type always
  // fits; running the group backwards may still not go through it.
  for (const type of splittable) {
    for (const kind of recursiveType(code, type) ? ["match", "fold"] as const : ["match"] as const) {
      const f: Filling = { kind, on: null, type };
      if (safe(subst, f, false)) out.push(f);
    }
  }
  // A handler: a match on a computation still to be given, one case per
  // operation of an effect (handle above).
  for (const type of new Set(info.owner.values())) {
    if (!(code.nodes[(code.nodes[type] as NodeOf<"def">).body!] as NodeOf<"typedef">).effect || info.hidden.has(type)) continue;
    const f: Filling = { kind: "match", on: null, type };
    if (safe(subst, f, false)) out.push(f);
  }
  for (const f of out) madeIn.set(f, subst);
  return out;
}
// The substitution a filling's type was made in (fillingSteps' trial of
// the check's): what its variables stand for, a number type for add's a.
const madeIn = new WeakMap<Filling, Subst>();
export const fillingSubst = (info: Info, f: Filling): Subst => madeIn.get(f) ?? info.subst;

// A type with a case that holds the type itself: a fold has something to fold.
function recursiveType(code: Code, type: Id): boolean {
  const td = code.nodes[(code.nodes[type] as NodeOf<"def">).body!] as NodeOf<"typedef">;
  return td.variants.some((v) => (code.nodes[v] as NodeOf<"variant">).fields.some((f) => {
    const t = code.nodes[(code.nodes[f] as NodeOf<"field">).type];
    return t.kind === "tref" && t.target === type;
  }));
}

// The definitions in `group` and every definition that reaches one of them.
// The library a program is on (model.ts layerOf), with none of its nodes
// changed, reads none of the program's definitions: where the group is
// the program's own, the library's definitions aren't walked (I167: a new
// definition's fillings walked all ~30,000 nodes, 30 ms of 300).
function dependents(code: Code, group: Id[]): Set<Id> {
  const owner = ownerOfTypeParts(code);
  const usedBy = new Map<Id, Id[]>();
  const lib = layerOf(code);
  const libAsIs = !!lib && !group.some((d) => lib.nodes[d] !== undefined) && ![...changedFromLayer(code)!].some((id) => lib.nodes[id] !== undefined);
  for (const d of code.defs) {
    if (libAsIs && d in lib!.nodes) continue;
    for (const id of subtree(code, d)) {
      const n = code.nodes[id];
      let t = n.kind === "ref" ? n.target : isUse(n) ? useTarget(code.nodes, n) : null;
      if (t && owner.has(t)) t = owner.get(t)!;
      if (t && t !== d) { const us = usedBy.get(t); if (us) us.push(d); else usedBy.set(t, [d]); }
    }
  }
  const out = new Set(group);
  const todo = [...group];
  while (todo.length) for (const u of usedBy.get(todo.pop()!) ?? []) if (!out.has(u)) { out.add(u); todo.push(u); }
  return out;
}

// The group's types under s, with variables numbered by first appearance
// (and marked when they must be plain), so equal keys mean equal types.
interface DefsKept { from: Info; defs: Id[]; kinds: Map<Id, string>; typeDefs: Id[]; valueDefs: Id[]; resultsOf: [Id, Id[]][]; embeddingDefs?: Id[] }
const defsKept = new WeakMap<Set<Id>, DefsKept>();
// The definitions a check typed as an implementation or an embedding (a
// type of an interface or Embedding, or one that may be), found
// once for each check that others reuse.
const implementationsKept = new WeakMap<Info, Set<Id>>();
function implementationsIn(info: Info): Set<Id> {
  let out = implementationsKept.get(info);
  if (out) return out;
  out = new Set();
  for (const [d, sc] of info.schemes) {
    const t = info.subst.resolve(sc.type);
    // (An interface takes one type and Embedding two: a function or a
    // type of none is neither.)
    if (t.t !== "fn" && !(t.t === "con" && !t.args.length)) out.add(d);
  }
  implementationsKept.set(info, out);
  return out;
}

function groupKey(s: Subst, types: Type[]): string {
  const vars = new Map<number, number>();
  const rows = new Map<number, number>();
  const go = (t: Type): string => {
    t = s.resolve(t);
    if (t.t === "var") {
      if (!vars.has(t.v)) vars.set(t.v, vars.size);
      // What a variable may stand for is part of the key: a filling that
      // asks for a Number with < where another asks for nothing fails where
      // the other passes (the calculus palette sweep, after E103c).
      const marks = `${s.plain.has(t.v) ? "p" : ""}${s.numbers.has(t.v) ? "n" : ""}${s.arith.get(t.v) ?? ""}${s.fractional.has(t.v) ? "f" : ""}${s.whole.has(t.v) ? "w" : ""}${s.decimal.has(t.v) ? "d" : ""}${[...(s.needs.get(t.v)?.keys() ?? [])].join("+")}`;
      return `${marks}v${vars.get(t.v)}`;
    }
    if (t.t === "con") return `${t.id}(${t.args.map(go).join(",")})`;
    const r = s.resolveRow(t.eff);
    if (r.tail !== null && !rows.has(r.tail)) rows.set(r.tail, rows.size);
    return `(${t.params.map(go).join(",")})-[${r.effs.join(",")}|${r.tail === null ? "" : rows.get(r.tail)}]->${go(t.ret)}`;
  };
  return types.map(go).join(";");
}

// A scheme instantiated for the palette, whose uses of an interface's
// operation at its variables (Scheme.effectsAt) do what any implementation
// may (L88): a filling offered then fits whatever type it ends up at.
function mayDoNow(code: Code, sc: Scheme, s: Subst): Type {
  const before = s.effectsAt.length, t = instantiate(sc, s);
  for (const e of s.effectsAt.splice(before)) {
    const td = code.nodes[(code.nodes[e.iface] as NodeOf<"def"> | undefined)?.body ?? ""] as NodeOf<"typedef"> | undefined;
    const v = td?.kind === "typedef" ? code.nodes[td.variants[0]] as NodeOf<"variant"> : undefined;
    const f = v && code.nodes[v.fields[e.field]] as NodeOf<"field"> | undefined, ty = f && code.nodes[f.type];
    const effs = ty?.kind === "tfun" ? ty.effects ?? [] : [];
    const row = s.resolveRow(e.row), missing = effs.filter((x) => !row.effs.includes(x));
    if (missing.length && row.tail !== null) s.unifyRow(row, { effs: missing, tail: s.next++ });
  }
  return t;
}

// A variant's constructor type with fresh variables (same as infer's refType).
// A field as the function that reads it, for a data type with one case
// (refType's "field"); null for an effect's input or a field of one case
// among several, which only a match reaches.
function fieldType(code: Code, s: Subst, def: Id, field: Id): Type | null {
  const td = code.nodes[(code.nodes[def] as NodeOf<"def">).body!] as NodeOf<"typedef">;
  if (td.effect || td.variants.length !== 1) return null;
  const made = constructorType(code, s, def, td.variants[0]);
  if (made.t !== "fn") return null;
  const i = (code.nodes[td.variants[0]] as NodeOf<"variant">).fields.indexOf(field);
  // An interface's field is its operation (refType).
  if (td.interface) { s.requireInterface(made.ret.t === "con" ? made.ret.args[0] : made.ret, def, ""); const op = s.resolve(made.params[i]); return op.t === "fn" ? { ...op, eff: s.freshRow(s.resolveRow(op.eff).effs) } : op; }
  return { t: "fn", params: [made.ret], ret: made.params[i], eff: s.freshRow() };
}

// A function type's written effects, where one may be the data type's row
// parameter (L149): the row is then open, its tail the parameter's, which
// stands in the type's arguments as a carrier (types.ts ROW_CARRIER). A
// parameter met here first, still a plain variable, becomes one.
function rowWithParams(s: Subst, effects: readonly Id[] = [], params: ReadonlyMap<Id, Type>): Row {
  const own = effects.find((e) => params.has(e));
  if (own === undefined) return writtenRow(effects);
  let c = s.resolve(params.get(own)!);
  if (c.t === "var") { s.unify(c, rowCarrier(s.freshRow())); c = s.resolve(c); }
  const written = writtenRow(effects.filter((e) => e !== own)).effs;
  if (c.t !== "fn" || !isRowCarrier(c)) return { effs: written, tail: null };
  const r = s.resolveRow(c.eff);
  return { effs: [...new Set([...written, ...r.effs])], tail: r.tail, ...(r.args ? { args: r.args } : {}) };
}

function constructorType(code: Code, s: Subst, def: Id, variant: Id): Type {
  const td = code.nodes[(code.nodes[def] as NodeOf<"def">).body!] as NodeOf<"typedef">;
  const params = new Map(td.params.map((p) => [p, s.fresh()] as const));
  const te = (tid: Id): Type => {
    const t = code.nodes[tid];
    if (t.kind === "tfun") return { t: "fn", params: t.params.map(te), ret: te(t.result), eff: rowWithParams(s, t.effects, params) };
    const r = t as NodeOf<"tref">;
    if (MASK_TYPES[r.target] && r.args.length === 1) return te(r.args[0]);
    return params.get(r.target) ?? { t: "con", id: r.target, args: r.args.map(te) };
  };
  const self: Type = { t: "con", id: def, args: [...params.values()] };
  const fs = (code.nodes[variant] as NodeOf<"variant">).fields.map((f) => te((code.nodes[f] as NodeOf<"field">).type));
  // An effect's operation performs it (infer's refType).
  if (td.effect) {
    const r = (code.nodes[variant] as NodeOf<"variant">).returns;
    return { t: "fn", params: fs, ret: r ? te(r) : s.fresh(), eff: s.freshRow([def]) };
  }
  return fs.length ? { t: "fn", params: fs, ret: self, eff: s.freshRow() } : self;
}

// An edited program checked over the check of the program it was edited
// from (I304, E103's incremental check): the definitions holding a node
// the edit changed are checked again, over that check as a layer, the
// rest kept; where one's type comes out other than it was, the ones that
// use it are checked again too, and if theirs change, or the edit made or
// dropped a definition, changed a type's definition or went further than
// `most` nodes, null: the whole program is to be checked. Its errors are
// those kept of the definitions not checked again and those found in the
// ones that were. A chain of such checks, each over the last, is cut
// after `deep` (each layer's lookups go through those under it).
const editedDepth = new WeakMap<Info, number>();
// The definitions each definition refers to, found once per program and
// for an edited one only in those it changed: the rest are the program's
// it was edited from (callsFrom).
const callsKept = new WeakMap<Code, Map<Id, { calls: Set<Id>; relational: boolean }>>();
const callsFrom = new WeakMap<Code, { base: Code; changed: Set<Id> }>();
function callsOf(c: Code, d: Id, defs: Set<Id>): { calls: Set<Id>; relational: boolean } {
  let m = callsKept.get(c);
  if (!m) callsKept.set(c, (m = new Map()));
  let r = m.get(d);
  if (r) return r;
  const from = callsFrom.get(c);
  if (from && !from.changed.has(d)) r = callsOf(from.base, d, defs);
  else {
    r = { calls: new Set<Id>(), relational: false };
    for (const x of subtree(c, d)) {
      const n = c.nodes[x];
      if (n?.kind === "ref" && defs.has(n.target)) r.calls.add(n.target);
      // A solve, or a definition with results: its direction is chosen by
      // how it is used (directions.ts), so a caller changes its callee.
      if (n && (isUse(n) || (n.kind === "lambda" && !!n.results?.length))) r.relational = true;
    }
  }
  m.set(d, r);
  return r;
}
const callsIn = (c: Code, d: Id, defs: Set<Id>) => callsOf(c, d, defs).calls;
// An edit undone is checked over the edited program, which is itself derived
// from this one: linking them both ways made every scan of either endless
// (I4037). Such a program is scanned as the one it is, derived from none.
const comesFrom = (code: Code, from: Code): boolean => { for (let c: Code | undefined = code; c; c = derived.get(c)?.base) if (c === from) return true; return false; };
export function inferEdited(before: Code, next: Code, names: Names, info: Info, opts: Options, most = 400, deep = 8): Info | null {
  if (next === before || info.options !== opts) return null;
  const depth = (editedDepth.get(info) ?? 0) + 1;
  if (depth > deep) return null;
  if (next.defs !== before.defs && (next.defs.length !== before.defs.length || next.defs.some((d, i) => before.defs[i] !== d))) return null;
  // What the edit changed: as the program was derived from the one before
  // (model.ts derived, a filling written into a copy), else found.
  const from = derived.get(next);
  let changed: Set<Id>, over: Id[] | undefined;
  if (from) {
    if (from.base !== before || !from.same || from.changed.size > most) return null;
    changed = from.changed;
  } else if ((over = changedOver(before.nodes, next.nodes))) {
    if (over.length > most) return null;
    changed = new Set(over);
    if (!comesFrom(before, next)) derivedFrom(next, before, changed, !over.some((id) => next.nodes[id] === undefined));
  } else {
    changed = new Set<Id>();
    let made = 0;
    for (const id of nodeIds(next.nodes)) if (next.nodes[id] !== before.nodes[id]) {
      changed.add(id);
      if (before.nodes[id] === undefined) made++;
      if (changed.size > most) return null;
    }
    // A node gone: counted, then found.
    let gone = nodeIds(before.nodes).length - (nodeIds(next.nodes).length - made);
    const noneGone = gone === 0;
    if (gone > 0) for (const id of nodeIds(before.nodes)) if (next.nodes[id] === undefined) { changed.add(id); if (changed.size > most) return null; if (--gone === 0) break; }
    if (!comesFrom(before, next)) derivedFrom(next, before, changed, noneGone);
  }
  // Nothing changed (a comment's edit): the same check.
  if (!changed.size) return info;
  const defs = new Set(next.defs), library = new Set(opts.library ?? []);
  const up = { before: scanningOnLayer(before, () => parentLookup(before)), next: parentLookup(next) };
  const defOf = (id: Id): Id | undefined => {
    const parent = next.nodes[id] !== undefined && before.nodes[id] === undefined ? up.next : up.before;
    let at: Id | undefined = id;
    while (at !== undefined && !defs.has(at)) at = parent(at);
    return at;
  };
  const only = new Set<Id>();
  for (const id of changed) {
    const d = defOf(id);
    if (d === undefined || library.has(d)) return null;
    const body = (next.nodes[d] as NodeOf<"def"> | undefined)?.body;
    if (!body || next.nodes[body]?.kind === "typedef" || before.nodes[(before.nodes[d] as NodeOf<"def">).body ?? ""]?.kind === "typedef") return null;
    only.add(d);
  }
  if (!only.size) return null;
  // Units are found over the whole program, each definition's from the
  // ones it calls and the ones that call it (track): a program that
  // declares one is checked whole.
  callsFrom.set(next, { base: before, changed: only });
  if (opts.units !== false && declaresUnit(next)) return null;
  // So are relations' directions, found from how each is used (impact's
  // gap at): a program with one is checked whole.
  if (next.defs.some((d) => !library.has(d) && callsOf(next, d, defs).relational)) return null;
  // A reference to a definition made or dropped where that one reaches
  // back to the definition holding it makes or breaks a cycle of calls,
  // and so the groups and what may not end (Diverge): checked whole.
  const own = (c: Code, id: Id | undefined) => { const n = id === undefined ? undefined : c.nodes[id]; return n?.kind === "ref" && defs.has(n.target) && !library.has(n.target) ? n.target : undefined; };
  const reachesBack = (c: Code, from: Id, to: Id) => {
    const seen = new Set<Id>(), stack = [from];
    while (stack.length) {
      const d = stack.pop()!;
      if (d === to) return true;
      if (seen.has(d) || library.has(d)) continue;
      seen.add(d);
      for (const t of callsIn(c, d, defs)) if (!seen.has(t) && !library.has(t)) stack.push(t);
    }
    return false;
  };
  for (const id of changed) {
    const was = own(before, before.nodes[id] !== undefined ? id : undefined), now = own(next, next.nodes[id] !== undefined ? id : undefined);
    if (was === now) continue;
    const d = defOf(id)!;
    if (now !== undefined && reachesBack(next, now, d)) return null;
    if (was !== undefined && reachesBack(before, was, d)) return null;
  }
  const check = (ds: Set<Id>) => infer(next, names, { from: info, only: ds, layer: true }, opts);
  const typeChanged = (q: Info, ds: Iterable<Id>) => [...ds].filter((d) => {
    const was = info.schemes.get(d), now = q.schemes.get(d);
    return !was !== !now || (was && now && groupKey(info.subst, [was.type]) !== groupKey(q.subst, [now.type]));
  });
  // A type with variables it doesn't quantify shares them with the
  // definitions around it (one not generalised): what the edit does to
  // them reaches past its users, so that is checked whole.
  const shares = (q: Info, ds: Iterable<Id>) => [...ds].some((d) => [info, q].some((i) => {
    const sc = i.schemes.get(d);
    if (!sc) return false;
    const vars = new Set<number>(), rows = new Set<number>();
    freeVars(sc.type, i.subst, vars, rows);
    return [...vars].some((v) => !sc.vars.includes(v)) || [...rows].some((r) => !sc.rows.includes(r));
  }));
  // So does one whose type it uses: what it does with a variable that type
  // shares reaches that one's other users (buffer's final, made a value
  // of List Text by applied).
  const usedBy = (ds: Iterable<Id>) => new Set([...ds].flatMap((d) => [...callsIn(next, d, defs), ...(before.nodes[d] ? callsIn(before, d, defs) : [])]).filter((t) => !library.has(t)));
  if (shares(info, usedBy(only))) return null;
  let quick = check(only);
  if (shares(quick, only) || shares(quick, usedBy(only))) return null;
  // The ones that use a changed definition, and those that use them, on
  // up, are checked again too: what they read of it is more than its type
  // (an effect a handler around the call takes, physics' main with a hole
  // in period; what may not end, collatz). Where their types change, the
  // whole program is.
  const users = new Set<Id>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const d of next.defs) {
      if (only.has(d) || users.has(d) || library.has(d)) continue;
      for (const t of callsIn(next, d, defs)) if (only.has(t) || users.has(t)) { users.add(d); grew = true; break; }
    }
  }
  // An implementation of an interface, or what it reaches, is used where
  // the interface's operation is, at a type, not by name: those uses
  // aren't found above, so the program is checked whole (impact's body
  // gap at, household's Appliance).
  const impls = new Set([...(info.implementations?.values() ?? []), ...(quick.implementations?.values() ?? [])]);
  if ([...only, ...users].some((d) => impls.has(d))) return null;
  if (users.size) {
    quick = check(new Set([...only, ...users]));
    if (typeChanged(quick, users).length || shares(quick, users) || shares(quick, usedBy(users))) return null;
    for (const d of users) only.add(d);
  }
  // Kept: the errors of the definitions not checked again, and those of
  // no definition. Found: those in the ones checked again.
  // Errors elsewhere are kept only when there are none: in a program with
  // errors, which ones are found depends on the order the groups are
  // checked in, which an edit can change (buffer's final, defined in terms
  // of itself, and applied made to use it), so that is checked whole.
  const kept = info.errors.filter((e) => { const d = before.nodes[e.id] !== undefined ? defOf(e.id) : undefined; return d === undefined || !only.has(d); });
  if (kept.length) return null;
  const found = quick.errors.filter((e) => { const d = defOf(e.id); return d !== undefined && only.has(d); });
  quick.errors = [...kept, ...found];
  // So with the holes and the lifts through embeddings: each node's, of the
  // definitions not checked again, is as it was.
  const keptHere = (id: Id) => { const d = before.nodes[id] !== undefined ? defOf(id) : undefined; return d !== undefined && !only.has(d); };
  for (const [id, h] of info.holes) if (!quick.holes.has(id) && keptHere(id)) quick.holes.set(id, h);
  if (info.embedded) for (const [id, e] of info.embedded) if (!quick.embedded?.has(id) && keptHere(id)) (quick.embedded ??= new Map()).set(id, e);
  editedDepth.set(quick, depth);
  return quick;
}

// A program rewritten without changing any definition's type (a step of
// arith.ts's resolving: literalMatch, fieldsByType, sharedFields), checked
// again only where it changed: the definitions holding `changed` nodes of
// `before` and the ones it `made`, over the check before as a layer is
// read under a program. A changed definition whose type comes out other
// than it was has the ones that use it checked again with it; an error
// the program didn't have has the whole program checked (I192: each step
// checked all of calc again, 0.3 s each). `trial`: only the type of what
// those definitions reach is asked (firstArms' searches), so users are
// followed only among them and errors are left as found.
export function inferRewritten(before: Code, next: Code, names: Names, info: Info, changed: Iterable<Id>, made: Id[], trial?: Set<Id>): Info {
  const errorsAny = !!trial;
  const whole = () => infer(next, names, undefined, info.options);
  const parent = parentLookup(before), defs = new Set(before.defs);
  const only = new Set<Id>(made);
  for (const id of changed) {
    // A node the rewrite made is inside one it changed, or a definition it made.
    if (before.nodes[id] === undefined) continue;
    let at: Id | undefined = id;
    while (at !== undefined && !defs.has(at)) at = parent(at);
    if (at === undefined) return whole();
    only.add(at);
  }
  // Its scans read the program before's picks but for what the rewrite
  // changed or made: every other node is the one before (model.ts derived).
  if (!derived.has(next)) {
    const touched = new Set<Id>(changed);
    for (const id of nodeIds(next.nodes)) if (before.nodes[id] === undefined) touched.add(id);
    derivedFrom(next, before, touched, true);
  }
  let quick = infer(next, names, { from: info, only, layer: true }, info.options);
  // A definition whose type came out other than it was has the ones that
  // use it, and those that use them, on up, checked again with it (an
  // effect a taken first way lets out, firstArms). Where one of those
  // shares variables it doesn't quantify, or is an implementation used by
  // type, not name, the whole program is checked.
  const sameType = (d: Id) => { const was = info.schemes.get(d), now = quick.schemes.get(d); return !was === !now && (!was || !now || groupKey(info.subst, [was.type]) === groupKey(quick.subst, [now.type])); };
  const moved = [...only].filter((d) => !made.includes(d) && !sameType(d));
  if (moved.length) {
    const library = new Set(info.options?.library ?? []), all = new Set(next.defs);
    const impls = new Set(info.implementations?.values() ?? []);
    callsFrom.set(next, { base: before, changed: only });
    const users = new Set<Id>(moved);
    for (let grew = true; grew; ) {
      grew = false;
      for (const d of next.defs) {
        if (users.has(d) || (trial ? !trial.has(d) : library.has(d))) continue;
        for (const t of callsIn(next, d, all)) if (users.has(t)) { users.add(d); grew = true; break; }
      }
    }
    if ([...users].some((d) => impls.has(d))) return whole();
    for (const d of users) only.add(d);
    quick = infer(next, names, { from: info, only, layer: true }, info.options);
    const shares = (i: Info, d: Id) => {
      const sc = i.schemes.get(d);
      if (!sc) return false;
      const vars = new Set<number>(), rows = new Set<number>();
      freeVars(sc.type, i.subst, vars, rows);
      return [...vars].some((v) => !sc.vars.includes(v)) || [...rows].some((r) => !sc.rows.includes(r));
    };
    if (!errorsAny && [...only].some((d) => shares(quick, d) || shares(info, d))) return whole();
  }
  if (errorsAny) return quick;
  // Its errors are those the program had (a library definition's that
  // takes any value, say): only the rechecked ones are found again.
  const had = new Set(info.errors.map((e) => e.message));
  if (quick.errors.some((e) => !had.has(e.message))) return whole();
  quick.errors = info.errors;
  return quick;
}
