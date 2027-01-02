// Modes: which order a function's goals run in when some of its ports are
// known, how many answers that can give, and whether it ends, decided from
// the code before anything runs (MODES.md).
//
// A mode is a definition (or a lambda) and the set of its ports that are
// known: its parameters and its result, "out". Forward is the mode where
// the parameters are known. Each node is a goal over slots (the values of
// nodes and binders): it is ready when what it needs is known, and gives
// the rest. The analysis runs the goals in the best order it can: one
// answer first, then checks, then choices, then what may not end. A match
// or a fold is a choice of arms, and each arm goes on with the goals left,
// as `conj(disj(a, b), c)` is `disj(conj(a, c), conj(b, c))`. When nothing
// is ready and goals are left, the mode is stuck: in relate.ts those goals
// would be left waiting, and an answer with waits left isn't an answer.
//
// Whether a mode ends is the size-change check (Lee, Jones and Ben-Amram,
// POPL 2001; infer.ts runs it for forward totality) with the known ports
// as what's measured. Taking a known value apart gives smaller parts, in
// either direction: a case's fields are smaller than the value examined,
// and a constructor's fields are smaller than its known result. So `map`
// solved for its list from a known result ends: each call's result is the
// tail of the last one's. Prior art for measuring the known ports: TermiLog
// (Lindenstrauss and Sagiv, ICLP 1997) and cTI (Mesnard and Neumerkel, SAS
// 2001). The determinism categories are Mercury's (Somogyi, Henderson and
// Conway, JLP 1996).
//
// Known is two levels here, known or not, where MODES.md plans three (a
// value whose case is known but not its fields). Nothing in the examples
// needs the third yet; a projection run backwards waits for its record.
//
// The checker (infer.ts) types a relational solve from its verdict:
// Diverge only when it may not end, and an error when it's stuck.
// test/modes.test.ts compares what it says with what relate.ts does.

import type { Code, Id, Node, NodeOf, Use } from "../model.ts";
import steadyModes from "../../library/steady-modes.json" with { type: "json" };
import { children, dependencies, dependenciesOfAll, derived, derivedFrom, ownerOfTypeParts, subtree, useTarget, isCall, isPublished, type Call, isUse, bindsOf, bodyOf, nodeValues, fieldPorts } from "../model.ts";
import { NUMERIC } from "./equations.ts";
import { PARTIAL } from "./signs.ts";
import { planSolve, type SolvePlan } from "./solve.ts";
import { computedForward } from "./directions.ts";
import { countedCalls } from "./counting.ts";
import { CHOICE, INT, type Type } from "./types.ts";
import { ARRAY_OPS, INT_OPS, S, SET, TEXT_OPS } from "./std.ts";
import { BYTES_V, DATE_V, TIME_OF_DAY_V } from "./std-ids.ts";
import { FLOAT32_VARIANT, PRELUDE_DEFS, RULED_KEYED_DEFS, RULED_LIST_DEFS, writtenAs } from "./prelude-ids.ts";
import { STD_IMPL, STD_MANY } from "./std-impl.ts";
import { filled } from "./ports.ts";
import { spineTerminates } from "./spine.ts";

// Definitions relate.ts runs by rules of its own, whatever their bodies say.
const RULED: ReadonlySet<Id> = new Set([...RULED_LIST_DEFS, ...RULED_KEYED_DEFS].map((n) => PRELUDE_DEFS[n]));
// Those whose rule waits for both sets whatever else is known: their value
// known first is no help (relate.ts wholeReaders).
const READ_WHOLE: ReadonlySet<Id> = new Set(["set difference", "set intersection"].map((n) => PRELUDE_DEFS[n as keyof typeof PRELUDE_DEFS]));

// How many answers: whether there can be none, and whether there can be
// more than one. det = neither, semidet = may fail, multi = may give
// several, nondet = both (Mercury's names).
export interface Answers { fail: boolean; many: boolean }
const ONE: Answers = { fail: false, many: false };
const CHECK: Answers = { fail: true, many: false };
const MANY: Answers = { fail: true, many: true };
// The cases that keep a rule on their fields (relate.ts KEPT, L374): one
// built where a value not yet known is taken apart may break it.
export const KEPT_TAGS: ReadonlySet<Id> = new Set([DATE_V, TIME_OF_DAY_V, FLOAT32_VARIANT, BYTES_V]);
// The most arms one lambda's search follows (run, in analyzer).
const PATHS = 4096;
const both = (a: Answers, b: Answers): Answers => ({ fail: a.fail || b.fail, many: a.many || b.many });
export const determinism = (a: Answers) => (a.fail ? (a.many ? "nondet" : "semidet") : a.many ? "multi" : "det");

export interface Verdict {
  answers: Answers;
  ends: boolean;
  // Why it may not end, in words, when it may not.
  loops: string[];
  // Goals nothing makes ready, in words. Empty when the mode isn't stuck.
  stuck: string[];
  // Goals whose order is decided at run time (equations solved together,
  // a call of a function only known then).
  dynamic: string[];
  // The goals in the order they ran, in words (the first branch's).
  order: string[];
  // The schedule relate.ts runs (MODES.md, step 3).
  plan: Plan;
  // Of an analyzer of plans, which doesn't check what ends: it calls itself
  // on nothing smaller, or calls one that does (see the cost of a call).
  grows?: true;
  // What its arms that can't be followed to the end wait for (I2110).
  waiting?: string[];
}

// A mode, as relate.ts asks for one: the ports known, and the functions
// known for function parameters.
export interface Mode { known: string[]; spec: [number, Fn][] }

// One goal of a schedule, as relate.ts runs it. Ids are nodes, or the
// slots of a fold run one level down (`<fold>#part`, `<fold>#out`).
// waits: a goal the plan never made ready (the mode is stuck); it runs
// only once what it needs is known.
export type Exec = { waits?: true } & (
  // A literal, or a reference to something defined.
  | { k: "given"; node: Id }
  // A function written here.
  | { k: "closure"; node: Id }
  // A call, and the mode its function runs in when that's known here.
  | { k: "call"; node: Id; callee?: Mode; together?: number }
  // Two slots that are one value.
  | { k: "same"; a: Id; b: Id }
  // The value examined is this case, with these fields.
  | { k: "case"; value: Id; variant: Id; binds: Id[] }
  // A recursive part (field `index` of `variant`) and its folded
  // value: the fold one level down, run by its own plan.
  | { k: "unfold"; fold: Id; variant: Id; index: number; part: Id; result: Id; plan: () => Plan }
  | { k: "solve"; node: Id; callee?: Mode }
  | { k: "hole"; node: Id });

// The goals in order, then a choice of arms, each going on with its own
// plan (the goals after the choice are in each arm's).
export interface Plan { steps: Exec[]; branch?: Choice }
export interface Choice {
  node: Id; value: Id; out: Id;
  // The value examined was known: exactly one arm applies, and its fields
  // are taken from the value.
  exclusive: boolean;
  arms: { variant: Id | null; binds: Id[]; plan: Plan }[];
}
const NO_PLAN: Plan = { steps: [] };

// A function known before running: a definition, a builtin, a case or a
// field, or a lambda written in place.
export type Fn = { k: "def" | "builtin" | "variant" | "field" | "lambda"; id: Id };
const fnKey = (f: Fn) => `${f.k}:${f.id}`;

type Port = string;
// What a slot is known to be no bigger than: measured port -> strictly smaller.
type Size = Map<Port, boolean>;

interface Firing {
  gives: Id[];
  answers: Answers;
  ends: boolean;
  why?: string;
  dynamic?: string;
  // Sizes for the slots given (by slot).
  sizes?: [Id, Size][];
  // A choice of arms: each one goes on as its own branch.
  branches?: Branch[];
  // Run when this goal is the one chosen (a call's size-change graph).
  chosen?: () => void;
  // Arms are exclusive (the value examined was known), so at most one runs.
  exclusive?: boolean;
  // The result is known and no two arms build it with the same case, so
  // at most one arm can give it.
  disjoint?: boolean;
  // Where the choice is, for the plan.
  at?: { node: Id; value: Id; out: Id };
  // What relate.ts runs, when it's more than the goal's own exec says.
  exec?: Exec;
  cost: number;
}
interface Branch { goals: Goal[]; gives: Id[]; sizes: [Id, Size][]; text: string; variant: Id | null; binds: Id[] }
// posts: relate.ts can post it before it's ready, as a constraint that
// waits and never branches (join text, show), which a choice it constrains
// can then see.
// never: it answers nothing, whatever is known (fail()).
interface Goal { text: string; slots: Id[]; never?: boolean; numeric?: boolean; op?: string; posts?: boolean; exec: Exec; ready(st: St): Firing | null }

interface St {
  known: Set<Id>;
  // After equations solved together, what they give is known only if the
  // solver finishes them: the goals after that wait for it in relate.ts.
  soft?: boolean;
  // Goals already posted as constraints (see Goal.posts).
  posted?: Set<Goal>;
  // An arm's own goals, searched on their own to join after the choice
  // (L227): with nothing ready, it stops rather than solving equations
  // together, which the rest of the lambda might still make unneeded.
  local?: boolean;
  sizes: Map<Id, Size>;
  goals: Goal[];
  answers: Answers;
  ends: boolean;
  loops: string[];
  dynamic: string[];
  order: string[];
}

const strict = (s: Size | undefined): Size => new Map([...(s ?? new Map()).keys()].map((p) => [p, true]));
const same = (s: Size | undefined): Size => new Map(s ?? []);

// A program made from another by changing a few nodes (model.ts
// `derived`): its analyzer starts from the other's slots (BACKLOG E133b).
export { derivedFrom };
const slotsOf = new WeakMap<Code, { parent: Map<Id, Id>; seen: Set<Id> }>();
function baseSlots(code: Code) {
  if (!slotsOf.has(code)) analyzer(code, {}, { keepSlots: true });
  return slotsOf.get(code)!;
}

// A published definition's modes, kept between analyzers (E248): its
// nodes are named by what they mean, so a mode of one, given only
// published functions, is the same in every program. The palette asks
// the modes of a program's solves for each offer, a new program each
// time, and each one worked out steady's sin or pow again (thousands of
// paths each). With the verdict, the size-change graphs it reaches, so a
// caller's recursion is checked as if it had worked the mode out itself.
type Kept = { v: Verdict; graphs: { from: string; to: string; arcs: [number, number, boolean][] }[] };
const KEPT_NAMES: Record<Id, string> = {};
const keptModes = new WeakMap<Record<Id, string>, Map<string, Kept>>();
const keptFor = (names: Record<Id, string>, plansOnly: boolean) => {
  const k = Object.keys(names).length ? names : KEPT_NAMES;
  let m = keptModes.get(k);
  if (!m) keptModes.set(k, (m = k === KEPT_NAMES && seeding ? seeded() : new Map()));
  return { m, prefix: plansOnly ? "plans|" : "" };
};
// steady's modes, worked out when the library is built (library/
// steady-modes.ts, BACKLOG E103): a palette offering steady sin where only
// its value is known worked steady's helpers out backwards on its first
// offer, 1.4 s of thousands of paths. Kept without their plans, which only
// relate.ts reads, through an analyzer of plans whose verdicts are kept
// apart ("plans|"). A published definition's id is its content, so one
// changed is a new id and its old entries are never asked; a change to
// this analysis is caught by modes-seed.test.ts.
let seeding = true;
export const unseeded = () => { seeding = false; keptModes.delete(KEPT_NAMES); keptAnswers.delete(KEPT_NAMES); };
type SeedRow = [string, Omit<Verdict, "plan">, Kept["graphs"]];
const seeded = () => new Map((steadyModes as unknown as SeedRow[]).map(([k, v, graphs]) => [k, { v: v as Verdict, graphs }]));
// The kept entries without their plans, as steady-modes.json has them.
export const keptRows = (): SeedRow[] => [...(keptModes.get(KEPT_NAMES) ?? [])].map(([k, e]) => { const { plan: _, ...v } = e.v; return [k, v, e.graphs]; });
const fixedFn = (f: Fn) => f.k === "builtin" || isPublished(f.id);
// The checker's questions about a published definition given only
// published functions (ofMode, ofReturned), answered with recursion
// checked, kept between programs like the modes above: the checker asks
// them at each call given a function, and an analyzer of the program (its
// filled copy of every node) made only to read a kept answer was 15 to
// 20 ms of each edit in Spacetime.
const keptAnswers = new WeakMap<Record<Id, string>, Map<string, Verdict | null>>();
const answersFor = (names: Record<Id, string>) => {
  const k = Object.keys(names).length ? names : KEPT_NAMES;
  let m = keptAnswers.get(k);
  if (!m) keptAnswers.set(k, (m = new Map()));
  return m;
};
const specText = (spec: Map<number, Fn>) => [...spec].map(([i, f]) => `${i}=${fnKey(f)}`).sort().join(",");
const modeAsked = (code: Code, def: Id, known: string[], spec: Map<number, Fn>): string | null => {
  const body = (code.nodes[def] as NodeOf<"def"> | undefined)?.body;
  if (!isPublished(def) || !body || code.nodes[body]?.kind !== "lambda" || ![...spec.values()].every(fixedFn)) return null;
  return `mode|${body}|${[...new Set(known)].sort().join(",")}|${specText(spec)}`;
};
const returnedAsked = (def: Id, spec: Map<number, Fn>): string | null =>
  isPublished(def) && [...spec.values()].every(fixedFn) ? `returned|${def}|${specText(spec)}` : null;
// What ofMode and ofReturned answered for a program whose nodes it read
// are the same ones here (L266: compiling machine checks it six times,
// each check with an analyzer of its own asking the same questions; a
// pass that changes a node gives it a new one). Kept with the nodes of
// the definition, of the functions given and of all they reach.
const verdictsSeen = new Map<string, { v: Verdict | null; read: [Id, Node][] }>();
export function seenVerdict(code: Code, ask: "mode" | "returned", def: Id, known: string[], spec: Map<number, Fn>, work: () => Verdict | null): Verdict | null {
  const k = `${ask}|${def}|${[...new Set(known)].sort().join(",")}|${specText(spec)}`;
  const was = verdictsSeen.get(k);
  if (was && was.read.every(([id, n]) => code.nodes[id] === n)) return was.v;
  const v = work();
  const roots = [def, ...[...spec.values()].map((f) => f.id).filter((id) => code.nodes[id])];
  const read: [Id, Node][] = [];
  for (const r of [...roots, ...dependenciesOfAll(code, roots)]) for (const id of subtree(code, r)) read.push([id, code.nodes[id]]);
  if (verdictsSeen.size >= 4096) verdictsSeen.clear();
  verdictsSeen.set(k, { v, read });
  return v;
}
// What ofMode and ofReturned would answer, when it is kept; undefined
// when it isn't, and an analyzer is needed.
export function keptMode(code: Code, names: Record<Id, string>, def: Id, known: string[], spec: Map<number, Fn>): Verdict | null | undefined {
  const k = modeAsked(code, def, known, spec);
  return k === null ? undefined : answersFor(names).get(k);
}
export function keptReturned(names: Record<Id, string>, def: Id, spec: Map<number, Fn>): Verdict | null | undefined {
  const k = returnedAsked(def, spec);
  return k === null ? undefined : answersFor(names).get(k);
}

// Each let's binder whose value names a definition or builtin outright,
// with the nodes that say so. For a program made from another by a few
// nodes (a palette's offer), the other's, less those the changed nodes
// touch, and the changed ones' own (E248: each offer scanned every node).
type Named = { target: Id; by: Id[] };
const letsKept = new WeakMap<Code, Map<Id, Named>>();
function letsOf(code: Code): Map<Id, Named> {
  let out = letsKept.get(code);
  if (out) return out;
  const nodes = code.nodes;
  const add = (n: Node) => {
    if (!isCall(n)) return;
    const lam = nodes[n.fn];
    if (lam?.kind !== "lambda" || lam.params.length !== n.args.length) return;
    lam.params.forEach((p, i) => { const v = nodes[n.args[i]]; if (v?.kind === "ref" && nodes[v.target]?.kind !== "binder") out!.set(p, { target: v.target, by: [n.id, lam.id, v.id, v.target] }); });
  };
  const from = derived.get(code);
  if (from) {
    out = new Map([...letsOf(from.base)].filter(([, x]) => !x.by.some((id) => from.changed.has(id))));
    for (const id of from.changed) if (nodes[id]) add(nodes[id]);
  } else {
    out = new Map();
    for (const n of nodeValues(nodes)) add(n);
  }
  letsKept.set(code, out);
  return out;
}

// plansOnly: for relate.ts, which needs the schedules and not whether
// they end (the size-change check, run again for each mode planned while
// the search runs, would be most of its time).
// What an array is made with, as a case: two that are never the same
// value (an empty array, and one with an item put at its front), so arms
// that build them are a choice of one (C137 s3e).
const ARRAY_ENDS: Record<Id, string> = { [ARRAY_OPS.empty]: "array:empty", [ARRAY_OPS.pushFront]: "array:front" };

// A definition whose body only calls a builtin on its inputs, each
// once, in some order (or a value that is one with none): the builtin
// and where each of its inputs comes from.
export function wrapperOf(nodes: Code["nodes"], def: Id): { builtin: Id; args: number[] } | null {
  const d = nodes[def];
  if (d?.kind !== "def" || !d.body) return null;
  const b = nodes[d.body];
  const lam = b?.kind === "lambda" ? b : null;
  const call = nodes[lam ? lam.body : d.body];
  if (!isCall(call) || isUse(call) || nodes[call.fn]?.kind === "lambda") return null;
  const head = nodes[call.fn];
  if (head?.kind !== "ref" || nodes[head.target]?.kind !== "builtin") return null;
  const params = lam?.params ?? [];
  const args = call.args.map((a) => { const r = nodes[a]; return r?.kind === "ref" ? params.indexOf(r.target) : -1; });
  if (args.some((i) => i < 0) || new Set(args).size !== params.length || args.length !== params.length) return null;
  return { builtin: head.target, args };
}

// How many modes were worked out in this process, for tests that count work.
let modesWorkedOut = 0;
export const modesRun = () => modesWorkedOut;

// `typeOf`, the checker's types of the definitions where known: an input
// typed Int is one a literal bound or step is read as an Int for (L46,
// counting.ts), as the checker reads it; with none, only literals written
// as Ints are.
export function analyzer(program: Code, names: Record<Id, string> = {}, { plansOnly = false, keepSlots = false, typeOf }: { plansOnly?: boolean; keepSlots?: boolean; typeOf?: ReadonlyMap<Id, Type> } = {}) {
  // A use with no body is read with its ports bound (L211e).
  const code = filled(program);
  const nodes = code.nodes;
  const owner = ownerOfTypeParts(code);
  const nm = (id: Id) => names[id] ?? id;

  // Slots: refs to a binder are the binder, a let's parameter is its
  // argument, and a let is its body.
  const parent = new Map<Id, Id>();
  // A derived program's slots start from its base's (below), read through
  // rather than copied (E250: a copy of every slot per palette offer).
  let under: Map<Id, Id> | undefined;
  const up = (x: Id) => parent.get(x) ?? under?.get(x);
  // With path compression: a long chain of lets and refs is walked once.
  const find = (id: Id): Id => {
    let r = id;
    for (let u = up(r); u !== undefined; u = up(r)) r = u;
    for (let x = id; x !== r;) { const u = up(x)!; parent.set(x, r); x = u; }
    return r;
  };
  const union = (a: Id, b: Id) => { const x = find(a), y = find(b); if (x !== y) parent.set(x, y); };
  const isLet = (n: Call, in_ = nodes) => in_[n.fn]?.kind === "lambda" && (in_[n.fn] as NodeOf<"lambda">).params.length === n.args.length;
  // Nodes can be added while a program runs (a derivative is a new
  // lambda), so the slots are brought up to date when one is asked for.
  const seen = new Set<Id>();
  const scan = (n: Node) => {
    seen.add(n.id);
    if (n.kind === "ref" && nodes[n.target]?.kind === "binder") union(n.id, n.target);
    if (isCall(n) && isLet(n)) {
      const lam = nodes[n.fn] as NodeOf<"lambda">;
      lam.params.forEach((p, i) => union(p, n.args[i]));
      union(n.id, lam.body);
    }
  };
  // A program that is another with a few nodes changed (a palette's
  // filling, BACKLOG E133b) starts from that one's slots and scans only
  // what changed: the scan of every node was most of each offer's plan.
  // Unless a changed node is one the base's slots joined to another (a
  // ref to a binder, a let, a let's function) and is something else now:
  // the base's slots would still join it (I387: buffer's `match k` made
  // `match 0` kept the scrutinee's id, and the base still had it as k, so
  // edited's recursion on the match's piece read as on a piece of k).
  const derivation = derived.get(code), was = derivation?.base.nodes;
  const joins = (n: Node | undefined) => !!n && ((n.kind === "ref" && was![n.target]?.kind === "binder") || n.kind === "lambda" || (isCall(n) && isLet(n, was!)));
  const stale = !!derivation && [...derivation.changed].some((id) => was![id] !== nodes[id] && joins(was![id]));
  const from = stale ? undefined : derivation, base = from && baseSlots(from.base);
  const refresh = base
    ? () => { for (const n of nodeValues(nodes)) if (!seen.has(n.id) && (!base.seen.has(n.id) || from!.changed.has(n.id))) scan(n); }
    : () => { for (const n of nodeValues(nodes)) if (!seen.has(n.id)) scan(n); };
  if (base) {
    under = base.parent;
    for (const id of from!.changed) if (nodes[id]) scan(nodes[id]);
  } else refresh();
  // A derived program's are kept when they are a base's (baseSlots): its
  // base's with its own read over them (E253e: a program on the library's
  // layer is derived from it while its palette is found, and each offer,
  // derived from it in turn, scanned every node again without them).
  if (!slotsOf.has(code)) {
    if (!from) slotsOf.set(code, { parent: new Map(parent), seen });
    else if (keepSlots && base) slotsOf.set(code, { parent: new Map([...base.parent, ...parent]), seen: new Set([...base.seen, ...seen]) });
  }
  const slot = find;
  // The plans of a lambda made after the analyzer was.
  const fresh = (lam: Id) => { if (!seen.has(lam) && (!base?.seen.has(lam) || from!.changed.has(lam))) { refresh(); verdicts.clear(); } };

  // Binders a lambda uses from outside itself.
  const freeOf = new Map<Id, Id[]>();
  const free = (lam: Id): Id[] => {
    if (!freeOf.has(lam)) {
      const inside = new Set(subtree(code, lam));
      freeOf.set(lam, [...new Set(subtree(code, lam).flatMap((x) => {
        const n = nodes[x];
        return n.kind === "ref" && nodes[n.target]?.kind === "binder" && !inside.has(n.target) ? [slot(n.target)] : [];
      }))]);
    }
    return freeOf.get(lam)!;
  };

  const fieldCount = (v: Id) => (nodes[v] as NodeOf<"variant">).fields.length;
  const variantsOf = (v: Id): Id[] => (nodes[(nodes[owner.get(v)!] as NodeOf<"def">).body!] as NodeOf<"typedef">).variants;
  // Text that can't be empty: a literal with something in it, a number
  // shown, or a join with such a side.
  const nonEmptyText = (id: Id): boolean => {
    const n = nodes[id];
    if (n.kind === "lit") return typeof n.value === "string" && n.value !== "";
    if (!isCall(n)) return false;
    const f = nodes[n.fn];
    if (f?.kind !== "ref") return false;
    return f.target === S.show || f.target === S.showExact || (f.target === S.concat && n.args.some(nonEmptyText));
  };

  // Call graphs between modes, for the size-change check: an arc i -> j
  // says the callee's port j is no bigger (strict: smaller) than the
  // caller's port i.
  type Arc = [number, number, boolean];
  interface Graph { from: string; to: string; arcs: Arc[] }
  const graphs: Graph[] = [];
  // A definition's calls of itself that count an Int towards a bound.
  const counts = new Map<Id, Set<string>>();
  const countedOf = (d: Id) => {
    let c = counts.get(d);
    if (!c) {
      const body = nodes[(nodes[d] as NodeOf<"def">).body ?? ""];
      const t = typeOf?.get(d);
      const isInt = t?.t === "fn" && body?.kind === "lambda" ? (param: Id) => { const p = t.params[body.params.indexOf(param)]; return p?.t === "con" && p.id === INT; } : undefined;
      counts.set(d, (c = body?.kind === "lambda" ? countedCalls(code, d, body, isInt) : new Set()));
    }
    return c;
  };
  const memo = new Map<string, Verdict>();
  const growing = new Set<string>();
  // The modes being worked out now, each by how deep it started.
  const running = new Map<string, number>();
  const kept = keptFor(names, plansOnly);
  // A published lambda's verdict is kept once no recursion it went through
  // is still open (T14): the shallowest mode still being worked out that
  // its work was answered from for now (`running` above), as Tarjan's
  // lowlink. Kept only for the outermost published one before, so steady
  // pow's own helpers (two to, scaled) were worked out again under each
  // of pow, sin and atan2, half a second each. A verdict remembered in
  // `memo` that was answered so says so here, for whoever reads it next.
  let lowest = Infinity;
  const memoLow = new Map<string, number>();
  const reachable = (from: string) => {
    const reach = new Set([from]);
    for (let grew = true; grew;) { grew = false; for (const g of graphs) if (reach.has(g.from) && !reach.has(g.to)) { reach.add(g.to); grew = true; } }
    return graphs.filter((g) => reach.has(g.from));
  };

  // ----------------------------------------------------------- modes

  // A function in a mode: which of its ports are known (parameter
  // positions, and "out"), and which of its function parameters are
  // known functions.
  function mode(f: Fn, known: Set<string>, spec: Map<number, Fn>): Verdict {
    if (f.k === "def") {
      const body = nodes[(nodes[f.id] as NodeOf<"def">).body!];
      if (body?.kind !== "lambda") return { answers: known.has("out") ? CHECK : ONE, ends: true, loops: [], stuck: [], dynamic: [], order: [], plan: NO_PLAN };
      const v = lambdaMode(body.id, known, spec, f.id);
      // relate.ts's own rule for it goes on looking for a first map after
      // the last there is, where this body's would stop (I2053).
      if (v.ends && !known.has("0") && writtenAs(f.id) === PRELUDE_DEFS["merge maps"]) return { ...v, ends: false, loops: ["merge maps run backwards for its first map"] };
      return v;
    }
    if (f.k === "lambda") return lambdaMode(f.id, known, spec, null);
    return { answers: ONE, ends: true, loops: [], stuck: [], dynamic: [], order: [], plan: NO_PLAN };
  }

  // A lambda's mode, or (with root a definition's body that isn't a
  // lambda) a value defined once, whose only port is "out".
  const modeKey = (lam: Id, known: Set<string>, spec: Map<number, Fn>, outer: Map<Id, Fn>) =>
    `${lam}|${[...known].sort().join(",")}|${[...spec].map(([i, f]) => `${i}=${fnKey(f)}`).sort().join(",")}${outer.size ? `|${[...outer].map(([b, f]) => `${b}=${fnKey(f)}`).sort().join(",")}` : ""}`;
  // outer: functions known for binders the lambda uses from outside (a
  // definition's parameters, for the function it gives back).
  function lambdaMode(lam: Id, known: Set<string>, spec: Map<number, Fn>, def: Id | null, outer: Map<Id, Fn> = new Map()): Verdict {
    const l = nodes[lam].kind === "lambda" ? nodes[lam] as NodeOf<"lambda"> : { params: [] as Id[], body: lam };
    const key = modeKey(lam, known, spec, outer);
    const ports: Port[] = [...l.params.map((_, i) => String(i)), "out"];
    const hit = memo.get(key);
    if (hit) { const l = memoLow.get(key); if (l !== undefined) lowest = Math.min(lowest, l); return hit; }
    const open = running.get(key);
    if (open !== undefined) { lowest = Math.min(lowest, open); return { answers: ONE, ends: true, loops: [], stuck: [], dynamic: [], order: [], plan: NO_PLAN }; }
    const fixed = isPublished(lam) && [...spec.values(), ...outer.values()].every(fixedFn);
    if (fixed) {
      const k = kept.m.get(kept.prefix + key);
      if (k) { for (const g of k.graphs) graphs.push(g); memo.set(key, k.v); return k.v; }
    }
    const depth = running.size;
    running.set(key, depth);
    modesWorkedOut++;
    const st: St = { known: new Set(), sizes: new Map(), goals: [], answers: ONE, ends: true, loops: [], dynamic: [], order: [] };
    const fns = new Map<Id, Fn>(outer);
    l.params.forEach((p, i) => {
      if (known.has(String(i))) { st.known.add(slot(p)); st.sizes.set(slot(p), new Map([[String(i), false]])); }
      const f = spec.get(i);
      if (f) fns.set(slot(p), f);
    });
    // What the lambda uses from outside is known where it's called.
    for (const b of free(lam)) st.known.add(b);
    if (known.has("out")) { st.known.add(slot(l.body)); st.sizes.set(slot(l.body), new Map([["out", false]])); }
    const ctx: Ctx = { key, ports, fns, def };
    st.goals = goalsOf(l.body, ctx);
    const need = [...l.params.map(slot), slot(l.body)];
    const outerPaths = paths, outerLowest = lowest;
    paths = 0;
    lowest = Infinity;
    let v: Verdict, low: number;
    try { v = run(st, need, ctx); } finally { paths = outerPaths; low = lowest; lowest = Math.min(outerLowest, low); }
    running.delete(key);
    // Its own recursion, as far as it's known now (a cycle through a mode
    // still being worked out is checked again at the end, in checked()).
    const t = plansOnly ? { ok: true } : terminates(key);
    if (!t.ok) v = { ...v, ends: false, loops: [...v.loops, `${def ? nm(def) : "a function"} calls itself on something that isn't smaller`] };
    if (growing.has(key)) v = { ...v, grows: true };
    // An arm that waits doesn't give the value, so what reads it may search
    // it without end (I2110): stuck in(xs, x), which puts x in its place in
    // a list, was said to give the list for an x not known, and
    // sum(stuck in([], x)) = 4 to end.
    const { waiting, ...rest } = v;
    v = rest;
    if (!plansOnly && v.ends && waiting && !known.has("out")) v = { ...v, ends: false, loops: [`${def ? nm(def) : "a function"} waits: ${waiting.find((w) => w.startsWith("nothing")) ?? waiting[0]}`] };
    memo.set(key, v);
    if (low < depth) memoLow.set(key, low);
    else if (fixed) kept.m.set(kept.prefix + key, { v, graphs: reachable(key) });
    return v;
  }

  interface Ctx { key: string; ports: Port[]; fns: Map<Id, Fn>; def: Id | null }

  // The function a slot holds, when it's known before running.
  // A let's binder whose value names a definition or builtin outright, `let
  // f = equal in f(a, b)` (a dot on the wire, L222): that one, as if named.
  let lets: Map<Id, Named> | undefined;
  const letNamed = (b: Id): Id | undefined => (lets ??= letsOf(code)).get(b)?.target;
  function fnAt(id: Id, ctx: Ctx): Fn | null {
    const n = nodes[id];
    if (n.kind === "ref") {
      const t = nodes[letNamed(n.target) ?? n.target];
      if (!t) return null; // points at nothing, which the checker says
      if (t.kind === "def" || t.kind === "builtin" || t.kind === "variant" || t.kind === "field") return { k: t.kind, id: t.id };
      return ctx.fns.get(slot(n.target)) ?? null;
    }
    if (n.kind === "lambda") return { k: "lambda", id };
    return ctx.fns.get(slot(id)) ?? null;
  }

  // ----------------------------------------------------------- the search

  // The arms searched so far in the lambda being worked out (run below).
  let paths = 0;
  function run(st: St, need: Id[], ctx: Ctx): Verdict {
    const steps: Exec[] = [];
    // Choices joined (L227): where the steps were, and each arm's own plan,
    // which the steps after go on from.
    const joins: { at: number; choice: Omit<Choice, "arms">; arms: { variant: Id | null; binds: Id[]; plan: Plan }[] }[] = [];
    const planned = (p: Plan): Plan => {
      let tail: Plan = { steps: p.steps.slice(joins.length ? joins[joins.length - 1].at : 0), ...(p.branch ? { branch: p.branch } : {}) };
      for (let i = joins.length - 1; i >= 0; i--) {
        const j = joins[i], from = i ? joins[i - 1].at : 0, after = tail;
        tail = { steps: p.steps.slice(from, j.at), branch: { ...j.choice, arms: j.arms.map((a) => ({ ...a, plan: then(a.plan, after) })) } };
      }
      return tail;
    };
    // What a goal said when last asked stands until a slot it asked about
    // is known or measured (C155): whether a goal is ready, and how,
    // reads only which slots are known and their sizes (and modes worked
    // out once). So each step asks again only the goals a new slot
    // concerns, not all of them: compass, staged, has a lambda of 1,121
    // goals, each asked at each step.
    const said = new Map<Goal, Firing | null>(), watching = new Map<Id, Goal[]>();
    const known = st.known, sizes = st.sizes, has = known.has.bind(known), size = sizes.get.bind(sizes);
    let asked: Id[] = [];
    const touched = (s: Id) => {
      for (const g of watching.get(s) ?? []) said.delete(g);
      watching.delete(s);
    };
    const learn = (s: Id) => { if (!known.has(s)) { known.add(s); touched(s); } };
    const ask = (g: Goal): Firing | null => {
      if (said.has(g)) return said.get(g)!;
      asked = [];
      known.has = (x: Id) => { asked.push(x); return has(x); };
      sizes.get = (x: Id) => { asked.push(x); return size(x); };
      let f: Firing | null;
      try { f = g.ready(st) ?? (g.slots.length && g.slots.every((s) => st.known.has(s)) ? checkOf() : null); }
      finally { delete (known as { has?: unknown }).has; delete (sizes as { get?: unknown }).get; }
      said.set(g, f);
      for (const x of asked) { const w = watching.get(x); if (w) w.push(g); else watching.set(x, [g]); }
      return f;
    };
    for (;;) {
      let best: { g: Goal; f: Firing } | null = null;
      for (const g of st.goals) {
        const f = ask(g);
        if (f && (!best || f.cost < best.f.cost)) best = { g, f };
      }
      if (!best) {
        if (st.local) break;
        // Equations left with several unknowns are solved together, as
        // relate.ts hands them to the solver as a block.
        // Fewest unknowns first, so the solver can start on one it can
        // undo (in polar, length · length = x² + y² before 0 = length ·
        // cos(angle), which on its own splits).
        const unknowns = (g: Goal) => new Set(g.slots.filter((x) => !st.known.has(x))).size;
        const eqs = st.goals.filter((g) => g.numeric).map((g, i) => ({ g, i, u: unknowns(g) })).sort((a, b) => a.u - b.u || a.i - b.i).map((e) => e.g);
        if (!eqs.length) break;
        st.goals = st.goals.filter((g) => !g.numeric);
        // Linear equations (+ − −x, and · ÷ by something known) have one
        // answer or none: the solver eliminates them (relate.ts solveSome).
        const linear = eqs.every((g) => {
          const unknown = (i: number) => !st.known.has(g.slots[i]);
          return g.op === "add" || g.op === "sub" || g.op === "neg" || (g.op === "mul" && !(unknown(0) && unknown(1))) || (g.op === "div" && !unknown(1));
        });
        for (const g of eqs) for (const s of g.slots) learn(s);
        st.answers = both(st.answers, linear ? CHECK : MANY);
        st.dynamic.push(`equations solved together: ${eqs.map((g) => g.text).join(", ")}`);
        st.order.push("equations together");
        // The first marked with how many there are (scalar.ts writes the
        // block as one solve; relate.ts runs each as it is).
        steps.push(...eqs.map((g, i) => (i ? g.exec : { ...g.exec, together: eqs.length } as Exec)));
        st.soft = true;
        continue;
      }
      const { g, f } = best;
      st.goals = st.goals.filter((x) => x !== g);
      st.order.push(g.text);
      // A choice goes after the constraints on what it gives: cutting text
      // after a number can only cut where a number ends.
      // So do the constraints on those, all the way down.
      if (f.answers.many && !f.branches) {
        const near = new Set(f.gives);
        for (let grew = true; grew;) {
          grew = false;
          for (const x of st.goals) {
            if (!x.posts || x === g || st.posted?.has(x) || !x.slots.some((sl) => near.has(sl))) continue;
            (st.posted ??= new Set()).add(x);
            x.slots.forEach((sl) => near.add(sl));
            steps.push(x.exec);
            grew = true;
          }
        }
      }
      if (!f.branches && !st.posted?.has(g)) steps.push(st.soft && !g.numeric ? { ...(f.exec ?? g.exec), waits: true } : f.exec ?? g.exec);
      f.chosen?.();
      for (const s of f.gives) learn(s);
      for (const [s, z] of f.sizes ?? []) { st.sizes.set(s, mergeSize(st.sizes.get(s), z)); touched(s); }
      st.answers = both(st.answers, f.answers);
      if (!f.ends) { st.ends = false; st.loops.push(f.why ?? g.text); }
      if (f.dynamic) st.dynamic.push(f.dynamic);
      if (f.branches) {
        // Each arm searches the rest of the lambda on its own, so k ifs in
        // a row are 2^k searches: steady pow's fdlibm steps (L210) were
        // millions, and the palette asks for its modes. Past PATHS in one
        // lambda the search stops and says so, as a run that may give
        // several answers or none and may not end, which is never too
        // little.
        if ((paths += f.branches.length) > PATHS) return forked({ answers: MANY, ends: false, loops: [`${ctx.def ? nm(ctx.def) : "a function"} has too many paths to follow`], stuck: [], dynamic: [...st.dynamic, "too many paths to follow"], order: st.order, plan: planned({ steps }) });
        // Exactly one arm runs, and each finishes on its own, leaving the
        // rest of the lambda the same to do: the rest is searched once
        // (L227). Value ifs in a row were 2^k searches: steady's two to,
        // and pow, log and sin through it, stopped at PATHS, even run
        // forward with every input known.
        const g0 = graphs.length, p0 = paths;
        const one = f.exclusive && nodes[f.at!.node]?.kind === "match" ? joined(st, f, ctx) : null;
        // A join not made leaves nothing of its trial: the calls its arms
        // made on their own aren't the program's (the arms are searched
        // with the rest below, which may call them in other modes). What
        // other functions' modes called stays: they were worked out whole
        // and are remembered, and without their calls a loop through one
        // of them was no loop (I2046).
        if (!one) { const theirs = graphs.slice(g0).filter((g) => g.from !== ctx.key); graphs.length = g0; graphs.push(...theirs); paths = p0; }
        if (one) {
          for (const x of one.known) learn(x);
          for (const [x, z] of one.sizes) { st.sizes.set(x, z); touched(x); }
          st.answers = both(st.answers, one.answers);
          if (!one.ends) { st.ends = false; st.loops.push(...one.loops.filter((l) => !st.loops.includes(l))); }
          for (const d of one.dynamic) if (!st.dynamic.includes(d)) st.dynamic.push(d);
          if (one.soft) st.soft = true;
          st.order.push(...one.order);
          joins.push({ at: steps.length, choice: { ...f.at!, exclusive: true }, arms: one.arms });
          continue;
        }
        const out = f.branches.map((b) => {
          const sub: St = { soft: st.soft, posted: new Set(st.posted), known: new Set(st.known), sizes: new Map(st.sizes), goals: [...b.goals, ...st.goals], answers: st.answers, ends: st.ends, loops: [...st.loops], dynamic: [...st.dynamic], order: [...st.order, b.text] };
          for (const s of b.gives) sub.known.add(s);
          for (const [s, z] of b.sizes) sub.sizes.set(s, mergeSize(sub.sizes.get(s), z));
          return run(sub, need, ctx);
        });
        const live = out.filter((v) => !v.stuck.length);
        const answers = live.reduce<Answers>((a, v) => ({ fail: a.fail && v.answers.fail, many: a.many || v.answers.many }), { fail: true, many: false });
        if (!f.exclusive && !f.disjoint && live.length > 1) answers.many = true;
        // An arm this analysis can't follow, the search still tries, and it may
        // answer any number of times: append split was said to give exactly
        // one, and has key(m, k) run for k at most one (I2053). One that is
        // fail() answers nothing.
        if (!f.exclusive && out.some((v, i) => v.stuck.length > 0 && !f.branches![i].goals.some((g) => g.never))) answers.many = true;
        if (f.disjoint) answers.fail = true;
        if (f.exclusive) answers.fail = live.some((v) => v.answers.fail) || live.length < out.length;
        // What an arm waits for; one that is fail() gives nothing to read.
        const waiting = [...new Set(out.flatMap((v, i) => (!v.stuck.length ? v.waiting ?? [] : f.branches![i].goals.some((g) => g.never) ? [] : v.stuck)))];
        return forked({
          ...(waiting.length ? { waiting } : {}),
          answers: live.length ? answers : CHECK,
          ends: out.every((v) => v.ends),
          loops: [...new Set(out.flatMap((v) => v.loops))],
          // Stuck only when every arm is: the others may still give answers.
          stuck: live.length ? [] : [...new Set(out.flatMap((v) => v.stuck))],
          dynamic: [...new Set(out.flatMap((v) => v.dynamic))],
          order: (live[0] ?? out[0]).order,
          plan: planned({ steps, branch: { ...f.at!, exclusive: !!f.exclusive, arms: f.branches.map((b, i) => ({ variant: b.variant, binds: b.binds, plan: out[i].plan })) } }),
        } as Verdict);
      }
    }
    const stuck = [...st.goals.map((g) => g.text), ...need.filter((s) => !st.known.has(s)).map((s) => `nothing gives ${describe(s)}`)];
    // Goals left wait, in the order they're written: relate.ts runs each
    // once what it needs is known, and an answer that leaves one waiting
    // isn't pinned down.
    steps.push(...st.goals.map((g): Exec => ({ ...g.exec, waits: true })));
    return { answers: st.answers, ends: st.ends, loops: st.loops, stuck, dynamic: st.dynamic, order: st.order, plan: planned({ steps }) };
  }

  // A plan, then another from where each of its arms ends.
  const then = (p: Plan, after: Plan): Plan => p.branch
    ? { steps: p.steps, branch: { ...p.branch, arms: p.branch.arms.map((a) => ({ ...a, plan: then(a.plan, after) })) } }
    : { steps: [...p.steps, ...after.steps], ...(after.branch ? { branch: after.branch } : {}) };
  // Runs that ended in arms searched apart, whose state at the end is
  // each arm's own.
  const forks = new WeakSet<Verdict>();
  const forked = (v: Verdict) => { forks.add(v); return v; };
  // The slots of a match's arms that nothing outside it reads, by match.
  const inside = new Map<Id, Set<Id>>();
  const insideOf = (m: Id, lam: Id): Set<Id> => {
    let out = inside.get(m);
    if (!out) {
      const mine = new Set(subtree(code, m));
      const outer = new Set(subtree(code, lam).filter((id) => !mine.has(id)).map(slot));
      outer.add(slot(m));
      inside.set(m, (out = new Set([...mine].map(slot).filter((x) => !outer.has(x)))));
    }
    return out;
  };
  // An exclusive choice whose arms each finish on their own, with nothing
  // searched apart and one answer at most, giving nothing outside it but
  // its value, of the same size in each: what that is, and each arm's own
  // plan. An arm that gives something outside it would have been searched
  // with the rest, which might give that first.
  function joined(st: St, f: Firing, ctx: Ctx) {
    const lam = ctx.key.split("|")[0], mine = insideOf(f.at!.node, lam), value = slot(f.at!.node);
    let first: { known: Id[]; sizes: [Id, Size][]; text: string } | null = null;
    const arms: { variant: Id | null; binds: Id[]; plan: Plan }[] = [];
    const answers: Answers = { fail: false, many: false };
    let ends = true, soft = false;
    const loops: string[] = [], dynamic: string[] = [];
    let order: string[] = [];
    for (const b of f.branches!) {
      const sub: St = { local: true, soft: st.soft, posted: new Set(st.posted), known: new Set(st.known), sizes: new Map(st.sizes), goals: [...b.goals], answers: ONE, ends: true, loops: [], dynamic: [], order: [] };
      for (const x of b.gives) sub.known.add(x);
      for (const [x, z] of b.sizes) sub.sizes.set(x, mergeSize(sub.sizes.get(x), z));
      const v = run(sub, [], ctx);
      if (forks.has(v) || v.stuck.length || v.answers.many) return null;
      const known = [...sub.known].filter((x) => !st.known.has(x) && !mine.has(x));
      const sizes = [...sub.sizes].filter(([x, z]) => !mine.has(x) && st.sizes.get(x) !== z);
      if (known.some((x) => x !== value) || sizes.some(([x]) => x !== value)) return null;
      const text = JSON.stringify([known, sizes.map(([x, z]) => [x, [...z].sort()])]);
      if (first && first.text !== text) return null;
      first ??= { known, sizes, text };
      arms.push({ variant: b.variant, binds: b.binds, plan: v.plan });
      answers.fail ||= v.answers.fail;
      if (!v.ends) ends = false;
      loops.push(...v.loops);
      dynamic.push(...v.dynamic);
      soft ||= !!sub.soft;
      if (!order.length) order = [b.text, ...v.order];
    }
    return { known: first!.known, sizes: first!.sizes, answers, ends, loops: [...new Set(loops)], dynamic: [...new Set(dynamic)], soft, order, arms };
  }

  function mergeSize(a: Size | undefined, b: Size): Size {
    const out = new Map(a ?? []);
    for (const [p, s] of b) out.set(p, s || (out.get(p) ?? false));
    return out;
  }

  // A goal run once everything it touches is known: a check.
  const checkOf = (): Firing => ({ gives: [], answers: CHECK, ends: true, cost: 0 });

  const describe = (s: Id) => {
    const n = nodes[s];
    return n?.kind === "binder" ? nm(s) : isCall(n) ? `the value of a call of ${describeFn(n.fn)}` : `a ${n?.kind ?? "value"}`;
  };
  const describeFn = (id: Id): string => { const n = nodes[id]; return n?.kind === "ref" ? nm(n.target) : n?.kind ?? id; };

  // ----------------------------------------------------------- goals

  // The goals of an expression, not going into arms (they're added when
  // their arm is chosen) or into lambdas that aren't lets (they run when
  // called).
  function goalsOf(root: Id, ctx: Ctx): Goal[] {
    const out: Goal[] = [];
    // A node can be in the tree twice (the same call written once, used
    // twice): it's one goal.
    const seen = new Set<Id>();
    const walk = (id: Id) => {
      if (seen.has(id)) return;
      seen.add(id);
      const n = nodes[id];
      switch (n.kind) {
        case "lit": out.push(given(id, `${JSON.stringify(n.value)}`)); return;
        case "ref": {
          const t = nodes[n.target];
          if (t?.kind !== "binder") out.push(given(id, nm(n.target)));
          return;
        }
        case "lambda": out.push(closure(id)); return;
        case "hole": out.push({ text: "a hole", slots: [slot(id)], exec: { k: "hole", node: id }, ready: () => null }); return;
        case "call":
          if (isUse(n)) {
            Object.values(n.given).forEach(walk);
            out.push(solveGoal(n, ctx), sameValue(bodyOf(n), n.id));
            walk(bodyOf(n));
            return;
          }
          if (isLet(n)) { n.args.forEach(walk); walk((nodes[n.fn] as NodeOf<"lambda">).body); return; }
          if (nodes[n.fn].kind !== "ref" && nodes[n.fn].kind !== "lambda") walk(n.fn);
          else if (nodes[n.fn].kind === "lambda") walk(n.fn);
          n.args.forEach(walk);
          out.push(callGoal(n, ctx));
          return;
        case "match": walk(n.scrutinee); out.push(matchGoal(n, ctx)); return;
        case "fold": walk(n.scrutinee); out.push(foldGoal(n, ctx)); return;
        default: for (const c of children(n)) walk(c);
      }
    };
    walk(root);
    return out;
  }

  // A literal or a reference to something defined: known from the start.
  const given = (id: Id, text: string): Goal => ({
    text, slots: [slot(id)], exec: { k: "given", node: id },
    ready: (st) => ({ gives: st.known.has(slot(id)) ? [] : [slot(id)], answers: st.known.has(slot(id)) ? CHECK : ONE, ends: true, cost: -1 }),
  });

  // A lambda's value is known once what it uses from outside is.
  const closure = (id: Id): Goal => ({
    text: "a function written here", slots: [slot(id)], exec: { k: "closure", node: id },
    ready: (st) => (st.known.has(slot(id)) ? { gives: [], answers: ONE, ends: true, cost: -1 }
      : free(id).every((b) => st.known.has(b)) ? { gives: [slot(id)], answers: ONE, ends: true, cost: -1 } : null),
  });

  // A goal over sides (inputs, then the value), from a list of ways to run
  // it: what each way needs known, and what it gives.
  interface Way { needs: number[]; gives: number[]; answers: Answers; ends?: boolean; why?: string; dynamic?: string; sizes?: (sides: Id[], st: St) => [Id, Size][]; cost?: number }
  function sided(text: string, sides: Id[], exec: Exec, ways: Way[], extra: Partial<Goal> = {}): Goal {
    const ss = sides.map(slot);
    return {
      text, slots: ss, exec,
      ready: (st) => {
        for (const w of ways) {
          if (!w.needs.every((i) => st.known.has(ss[i]))) continue;
          const gives = w.gives.map((i) => ss[i]).filter((s) => !st.known.has(s));
          // Everything known already: a check, which may still match more
          // than once (one of a list with the item in it twice). A check
          // goes before anything else that's ready, so it cuts a branch
          // before calls in it run: in fib's arm where n isn't 1 or 2, the
          // check n ≠ 2 is waiting when a guess makes n 2 (BACKLOG L82).
          if (!gives.length) {
            if (ss.every((s) => st.known.has(s))) return { gives: [], answers: { fail: true, many: w.answers.many }, ends: true, cost: w.answers.many ? 0 : -2 };
            continue;
          }
          // A side it gives that is known already is checked against what
          // it gives, so it may fail (I430): as fraction(n) = 3/2 for n
          // takes 3/2 apart and checks its bottom against the 1.
          const answers = !w.answers.fail && w.gives.some((i) => st.known.has(ss[i])) ? { fail: true, many: w.answers.many } : w.answers;
          return {
            gives, answers, ends: w.ends ?? true, why: w.why, dynamic: w.dynamic, sizes: w.sizes?.(ss, st),
            cost: w.cost ?? (answers.many ? 3 : answers.fail ? 0 : 0) + (w.ends === false ? 10 : 0) + (w.dynamic ? 20 : 0),
          };
        }
        return null;
      },
      ...extra,
    };
  }

  // Each side given is no bigger than the known side `from` (strictly
  // smaller when `strictly`).
  const within = (from: number, to: number[], strictly: (sides: Id[]) => boolean[] = () => to.map(() => false)) =>
    (ss: Id[], st: St): [Id, Size][] => { const s = strictly(ss); return to.map((i, k) => [ss[i], s[k] ? strict(st.sizes.get(ss[from])) : same(st.sizes.get(ss[from]))]); };

  function callGoal(n: Call, ctx: Ctx): Goal {
    const sides = [...n.args, n.id];
    const o = n.args.length;
    const all = n.args.map((_, i) => i);
    const fn = fnAt(n.fn, ctx);
    // A function only known when it runs by the name it is drawn with
    // (a parameter's, E311), not "a function".
    const called = nodes[n.fn];
    const text = `${fn ? (fn.k === "lambda" ? "a function written here" : nm(fn.id)) : called?.kind === "ref" ? nm(called.target) : "a function"}(${n.args.length ? "…" : ""})`;
    const call: Exec = { k: "call", node: n.id };
    // An interface's operation isn't a field taken out of its first input:
    // which implementation runs is only known when it runs (a packed value,
    // L256, carries its own), so it runs forward and what it gives back isn't smaller.
    const operation = fn?.k === "field" && !!(nodes[(nodes[owner.get(fn.id)!] as NodeOf<"def">).body!] as NodeOf<"typedef">).interface;
    // One with no answer at some inputs (Division's divide by 0, Reading's
    // read number) may fail (I935).
    const fails = operation && (!!PARTIAL[fn!.id] || ((t) => t?.kind === "tfun" && !!t.effects?.includes(CHOICE))(nodes[(nodes[fn!.id] as NodeOf<"field">).type]));
    if (operation) return sided(text, sides, call, [{ needs: all, gives: [o], answers: fails ? CHECK : ONE }]);
    if (!fn) {
      // A function only known when the program runs.
      return sided(text, [n.fn, ...sides], call, [
        { needs: [0, ...all.map((i) => i + 1)], gives: [o + 1], answers: ONE, dynamic: "a call of a function only known when it runs" },
        { needs: [0, o + 1], gives: all.map((i) => i + 1), answers: MANY, ends: false, why: "a call of a function only known when it runs, backwards", dynamic: "a call of a function only known when it runs" },
      ]);
    }
    if (fn.k === "variant") {
      // Taken apart, a known value is this variant or not, unless its type
      // has no other: then it always is (a Pair, a record).
      const only = variantsOf(fn.id).length === 1;
      return sided(text, sides, call, [
        { needs: all, gives: [o], answers: ONE },
        { needs: [o], gives: all, answers: only ? ONE : CHECK, sizes: within(o, all, () => all.map(() => true)) },
      ]);
    }
    if (fn.k === "field") {
      const v = (nodes[owner.get(fn.id)!] as NodeOf<"def">);
      const one = (nodes[v.body!] as NodeOf<"typedef">).variants.length === 1 && fieldCount((nodes[v.body!] as NodeOf<"typedef">).variants[0]) === 1;
      return sided(text, sides, call, [
        { needs: [0], gives: [1], answers: ONE, sizes: within(0, [1], () => [true]) },
        ...(one ? [{ needs: [1], gives: [0], answers: ONE }] : []),
      ]);
    }
    if (fn.k === "builtin") return builtinGoal(fn.id, text, n, sides, ctx);
    // A definition that only calls a builtin on its inputs (`array of
    // List`'s cons, C137 s3e): the builtin's own ways, so what it gives
    // back is known smaller, as a constructor's fields are.
    const w = fn.k === "def" ? wrapperOf(nodes, fn.id) : null;
    if (w && w.args.length === o) { const args = w.args.map((i) => n.args[i]); return builtinGoal(w.builtin, text, { ...n, args }, [...args, n.id], ctx); }
    // A definition or a lambda: its own mode, with what's known here.
    return {
      text, slots: sides.map(slot), exec: call,
      ready: (st) => {
        const ss = sides.map(slot);
        const known = new Set<string>(ss.flatMap((s, i) => (st.known.has(s) ? [i === o ? "out" : String(i)] : [])));
        if (known.size === ss.length || !known.size && o > 0) return null;
        const spec = new Map<number, Fn>();
        n.args.forEach((a, i) => { const f = fnAt(a, ctx); if (f) spec.set(i, f); });
        const v = mode(fn, known, spec);
        if (v.stuck.length) return null;
        // Its body says how this runs: forward, or backwards by no rule of
        // relate.ts's own (length's list is as long as said, and ends).
        const forward = known.size === o && !known.has("out"), byBody = !(fn.k === "def" && RULED.has(writtenAs(fn.id))), whole = fn.k === "def" && READ_WHOLE.has(writtenAs(fn.id));
        // The size-change graph of this call, from the caller's measured
        // ports to the callee's known ones.
        const calleeKey = keyOf(fn, known, spec);
        const chosen = () => {
          if (!calleeKey) return;
          const arcs: Arc[] = [];
          ss.forEach((s, j) => {
            if (!st.known.has(s)) return;
            for (const [p, strictly] of st.sizes.get(s) ?? []) {
              const i = ctx.ports.indexOf(p);
              if (i >= 0) arcs.push([i, j, strictly]);
            }
          });
          // Called forward in its own mode, an Int it counts towards a
          // bound shrinks (counting.ts, L46), as infer.ts takes it.
          if (calleeKey === ctx.key && fn.k === "def" && fn.id === ctx.def && all.every((i) => known.has(String(i)))) {
            const c = countedOf(fn.id);
            all.forEach((j) => { if (c.has(`${n.id}:${j}`)) arcs.push([j, j, true]); });
          }
          if (!plansOnly) graphs.push({ from: ctx.key, to: calleeKey, arcs });
          else if (v.grows || calleeKey === ctx.key && !arcs.some(([i, j, strictly]) => i === j && strictly)) growing.add(ctx.key);
        };
        return {
          // A call that makes an input up and may not end doing it (a
          // recursion guessing what it isn't given) waits in relate.ts
          // until its inputs or its value are known instead.
          chosen, exec: { k: "call", node: n.id, callee: { known: [...known], spec: [...spec] }, ...(!known.has("out") && known.size < o && !v.ends ? { waits: true as const } : {}) },
          gives: ss.filter((s) => !st.known.has(s)), answers: v.answers, ends: v.ends, why: v.loops[0],
          // With its result unknown and an input unknown too, the call
          // makes that input up: only when nothing else can run (relate.ts
          // computes a call's inputs before it, for the same reason).
          // One run backwards that may not end is dearer than one that makes
          // its input up and ends: sum(values of(remove key(m, y))) = 4 takes
          // a key out of m first, and ends, where sum first tries every list
          // (I2053, I9103). It is cheaper than one that makes its input up
          // without end: sum(items of(add item(s, 3))) = 3 finds its sets by
          // sum first, as sum(flat map([2, x, 1], f)) = 7 does x (I2059). The
          // checker knows the second by what ends, a plan by what grows. A
          // list written out has a length, so what reads it does end, unless
          // a function it is given doesn't.
          // Its + not settled yet adds nothing: the search plans the program
          // with its + settled (arith.ts), and the two must agree.
          dynamic: v.dynamic[0], cost: (v.answers.many ? 3 : 0) + (v.ends ? 0 : forward || !byBody ? 10 : 29) + (v.dynamic.length && (v.ends || forward || !byBody) ? 20 : 0) + (known.has("out") ? 1 : known.size < o ? 25 + (v.ends && v.grows && !whole && (spec.size || !n.args.every((a) => st.known.has(slot(a)) || shaped(a, st))) ? 10 : 0) : 0),
        };
      },
    };
  }

  // Whether a value with unknowns in it has a shape all the same: a list
  // written item by item, however many of them are known, or what a call
  // makes of such.
  const shaped = (id: Id, st: St): boolean => {
    const n = nodes[id];
    if (!isCall(n) || isUse(n)) return false;
    const f = nodes[n.fn];
    if (f?.kind !== "ref") return false;
    if (f.target === S.listOf || nodes[f.target]?.kind === "variant") return true;
    return nodes[f.target]?.kind === "def" && n.args.every((a) => st.known.has(slot(a)) || shaped(a, st));
  };

  function keyOf(f: Fn, known: Set<string>, spec: Map<number, Fn>): string | null {
    const lam = f.k === "lambda" ? f.id : f.k === "def" ? (nodes[(nodes[f.id] as NodeOf<"def">).body!]?.kind === "lambda" ? (nodes[f.id] as NodeOf<"def">).body! : null) : null;
    return lam ? `${lam}|${[...known].sort().join(",")}|${[...spec].map(([i, g]) => `${i}=${fnKey(g)}`).sort().join(",")}` : null;
  }

  function builtinGoal(id: Id, text: string, n: Call, sides: Id[], ctx: Ctx): Goal {
    const o = n.args.length;
    const ins = n.args.map((_, i) => i);
    const call: Exec = { k: "call", node: n.id };
    // A builtin with no answer at some inputs (÷ by 0, √ of a negative)
    // may fail run forward too: zero = 0.0 given to r(a) = sqrt(a − 1.0)
    // by name was said to answer (I935).
    const forward: Way = { needs: ins, gives: [o], answers: STD_MANY[id] ? MANY : PARTIAL[id] ? CHECK : ONE };
    if (NUMERIC[id]) {
      const op = NUMERIC[id];
      const exact = op === "add" || op === "sub" || op === "neg";
      const ways: Way[] = [forward];
      // Any side from the others: one answer for + and −, at most one for
      // × and ÷ (a zero), several for the rest (both square roots, every
      // 2πk, cut off at 64 in relate.ts).
      for (let i = 0; i < o; i++) ways.push({ needs: [...ins.filter((j) => j !== i), o], gives: [i], answers: exact ? ONE : op === "mul" || op === "div" ? CHECK : MANY });
      return sided(text, sides, call, ways, { numeric: true, op });
    }
    const fnArg = (i: number) => fnAt(n.args[i], ctx);
    const forwardOf = (i: number): Way => {
      // first, all, count and optional run their action forward, and
      // first its otherwise too (`first(…, else …)`), each a call from here:
      // a recursion through either is one of this function's (L232, impact's
      // `until it touches` going on a frame in its otherwise). What the
      // action reads from here isn't measured, so the call shrinks nothing.
      const f = fnArg(i);
      const v = f ? mode(f, new Set(), new Map()) : null;
      const others = n.args.flatMap((_, j) => { if (j === i) return []; const g = fnArg(j); return g?.k === "lambda" ? [g] : []; });
      const vs = others.map((g) => mode(g, new Set(), new Map()));
      if (!plansOnly) for (const g of [...(f?.k === "lambda" ? [f] : []), ...others]) { const k = keyOf(g, new Set(), new Map()); if (k) graphs.push({ from: ctx.key, to: k, arcs: [] }); }
      const bad = vs.find((x) => !x.ends || x.stuck.length);
      return { needs: ins, gives: [o], answers: ONE, ends: v ? v.ends && !v.stuck.length && !bad : false, why: v ? v.loops[0] ?? bad?.loops[0] : "an action only known when it runs", dynamic: v ? v.dynamic[0] : "an action only known when it runs" };
    };
    switch (id) {
      case S.concat: {
        const lit = (i: number) => nonEmptyText(n.args[i]);
        return sided(text, sides, call, [
          forward,
          { needs: [0, 2], gives: [1], answers: CHECK, sizes: within(2, [1], () => [lit(0)]) },
          { needs: [1, 2], gives: [0], answers: CHECK, sizes: within(2, [0], () => [lit(1)]) },
          { needs: [2], gives: [0, 1], answers: MANY, sizes: within(2, [0, 1], () => [lit(1), lit(0)]) },
        ], { posts: true });
      }
      case S.showExact:
      case S.show: return sided(text, sides, call, [forward, { needs: [1], gives: [0], answers: CHECK }], { posts: true });
      // An Int's show read back: only show's own spelling (relate.ts).
      case INT_OPS.show: return sided(text, sides, call, [forward, { needs: [1], gives: [0], answers: CHECK }], { posts: true });
      case S.less: return sided(text, sides, call, [forward]);
      case S.equal: return sided(text, sides, call, [forward, { needs: [0, 2], gives: [1], answers: CHECK }, { needs: [1, 2], gives: [0], answers: CHECK }]);
      case S.and: case S.hence: case S.or: case S.not: return sided(text, sides, call, [forward, { needs: [o], gives: ins, answers: MANY }]);
      case S.oneOf: return sided(text, sides, call, [{ needs: [0], gives: [1], answers: MANY, sizes: within(0, [1], () => [true]) }]);
      case S.fail: return { text, never: true, slots: [slot(n.id)], exec: call, ready: (st) => ({ gives: st.known.has(slot(n.id)) ? [] : [slot(n.id)], answers: { fail: true, many: false }, ends: true, cost: 0 }) };
      case S.first: case S.all: case S.count: case S.optional: return sided(text, sides, call, [forwardOf(0)]);
      // Handlers that run their action here, as it is: it ends when the
      // action does (`seeded(seed, action)`, `while waiting(action, shown)`).
      case S.seeded: return sided(text, sides, call, [forwardOf(1)]);
      case S.whileWaiting: return sided(text, sides, call, [forwardOf(0)]);
      case S.fuel: return sided(text, sides, call, [{ needs: ins, gives: [o], answers: MANY }]);
      // Each goes through the ways a condition can be true, so it ends when
      // the condition run backwards does (left open and nearest, L424).
      case S.leftOpen: case S.nearest: case S.exists: {
        const f = fnArg(0);
        const v = f ? mode(f, new Set(["out"]), new Map()) : null;
        return sided(text, sides, call, [{ needs: ins, gives: [o], answers: MANY, ends: v?.ends ?? false, why: v?.loops[0] ?? `${id === S.exists ? "for some" : id === S.nearest ? "nearest" : "left open"} of a function only known when it runs` }]);
      }
    }
    if (id === INT_OPS.add || id === INT_OPS.sub || id === INT_OPS.neg) {
      const all = [...ins, o];
      return sided(text, sides, call, all.map((i) => ({ needs: all.filter((j) => j !== i), gives: [i], answers: ONE })));
    }
    // A factor from the other and the product: at most one when it divides
    // (relate.ts; any when both are 0, which is rare enough to call Choice).
    if (id === INT_OPS.less) return sided(text, sides, call, [forward, { needs: [0, o], gives: [1], answers: MANY, ends: false, why: "an Int bounded by a comparison" }, { needs: [1, o], gives: [0], answers: MANY, ends: false, why: "an Int bounded by a comparison" }]);
    if (id === INT_OPS.mul) return sided(text, sides, call, [forward, { needs: [1, o], gives: [0], answers: CHECK }, { needs: [0, o], gives: [1], answers: CHECK }]);
    if (id === TEXT_OPS.split) return sided(text, sides, call, [forward, { needs: [1, 2], gives: [0], answers: CHECK }]);
    // join all backwards (L172): the parts are the text split at the
    // separator, the one list of parts that hold none of it, as show run
    // backwards reads the one way a number is written.
    // With nothing between, each way to cut the text is one, empty parts
    // and all, so they have no end (I2056).
    if (id === TEXT_OPS.joinAll) {
      const by = nodes[n.args[1]];
      return sided(text, sides, call, [forward, { needs: [1, 2], gives: [0], ...(by?.kind === "lit" && by.value !== "" ? { answers: ONE } : { answers: MANY, ends: false, why: "a text cut in every way" }) }]);
    }
    // An array's front run backwards (C137 s3e): the first item and the
    // rest known, the array they make; so `array of List`'s match and
    // cons run backwards as a cons cell's do.
    if (id === ARRAY_OPS.front) return sided(text, sides, call, [forward, { needs: [o], gives: [0], answers: ONE }]);
    if (id === ARRAY_OPS.pushFront) return sided(text, sides, call, [forward, { needs: [o], gives: [0, 1], answers: CHECK, sizes: within(o, [0, 1], () => [true, false]) }]);
    if (id === ARRAY_OPS.empty) return sided(text, sides, call, [forward, { needs: [o], gives: [], answers: CHECK }]);
    if (id === SET || STD_IMPL[id] || STD_MANY[id]) return sided(text, sides, call, [forward]);
    return sided(text, sides, call, [forward]);
  }

  // A case taken apart: the value examined and the arm's fields. Known
  // value: the fields, each smaller. Known fields: the value, which may
  // fail where the case keeps a rule (KEPT_TAGS: a Float32 of a number no
  // binary32 has, I437).
  function caseGoal(value: Id, variant: Id, binds: Id[], text: string): Goal {
    const sides = [...binds, value];
    const o = binds.length;
    return sided(text, sides, { k: "case", value, variant, binds }, [
      { needs: [o], gives: binds.map((_, i) => i), answers: ONE, sizes: within(o, binds.map((_, i) => i), () => binds.map(() => true)), cost: -1 },
      { needs: binds.map((_, i) => i), gives: [o], answers: KEPT_TAGS.has(variant) ? CHECK : ONE, cost: -1 },
    ]);
  }

  // An arm chosen by the value examined: its fields are known, each
  // smaller than the value. Chosen by the result, the case is a goal.
  const taken = (exclusive: boolean, v: Id, binds: Id[], st: St): { gives: Id[]; sizes: [Id, Size][] } =>
    exclusive ? { gives: binds.map(slot), sizes: binds.map((b): [Id, Size] => [slot(b), strict(st.sizes.get(v))]) } : { gives: [], sizes: [] };

  // The cases a value can be built with, seen from the node that makes it,
  // or null when that can't be told: a case applied, a match or a let
  // that ends in one, or `fail`, which builds nothing.
  function heads(id: Id): Set<Id> | null {
    const n = nodes[id];
    if (n?.kind === "ref" && nodes[n.target]?.kind === "def") { const w = wrapperOf(nodes, n.target); return w && ARRAY_ENDS[w.builtin] ? new Set([ARRAY_ENDS[w.builtin]]) : null; }
    if (isCall(n) && !isLet(n) && nodes[n.fn]?.kind === "ref" && nodes[(nodes[n.fn] as NodeOf<"ref">).target]?.kind === "def") {
      const w = wrapperOf(nodes, (nodes[n.fn] as NodeOf<"ref">).target);
      if (w && ARRAY_ENDS[w.builtin]) return new Set([ARRAY_ENDS[w.builtin]]);
    }
    if (n?.kind === "ref") return nodes[n.target]?.kind === "variant" ? new Set([n.target]) : null;
    if (isCall(n)) {
      if (isLet(n)) return heads((nodes[n.fn] as NodeOf<"lambda">).body);
      const f = nodes[n.fn];
      if (f?.kind !== "ref") return null;
      if (f.target === S.fail) return new Set();
      return nodes[f.target]?.kind === "variant" ? new Set([f.target]) : null;
    }
    if (n?.kind === "match") {
      const all = [...n.arms.map((a) => (nodes[a] as NodeOf<"arm">).body), ...(n.otherwise ? [n.otherwise] : [])].map(heads);
      return all.some((h) => !h) ? null : new Set(all.flatMap((h) => [...h!]));
    }
    return null;
  }
  const disjoint = (bodies: Id[]) => {
    const hs = bodies.map(heads), seen = new Set<Id>();
    for (const h of hs) for (const v of h ?? [""]) { if (!h || seen.has(v)) return false; seen.add(v); }
    return true;
  };

  // A match is a choice of arms. With the value examined known, exactly
  // one arm runs; with the result known, each arm is tried, and when no
  // two build it with the same case at most one gives it (Haar's split
  // run backwards: an empty list or a pair at the front). Mercury's
  // determinism analysis does the same for a switch on an output.
  function matchGoal(n: NodeOf<"match">, ctx: Ctx): Goal {
    const arms = n.arms.map((a) => nodes[a] as NodeOf<"arm">);
    // A match on values (L164c): an arm chosen gives the value examined,
    // its literal; there are no fields and no other cases to list.
    const byValue = arms.some((a) => a.value);
    const others = arms.length && n.otherwise && !byValue ? variantsOf(arms[0].variant).filter((v) => !arms.some((a) => a.variant === v)) : [];
    const v = slot(n.scrutinee), out = slot(n.id);
    return {
      text: "match", slots: [v, out], exec: { k: "same", a: n.id, b: n.id },
      ready: (st) => {
        const exclusive = st.known.has(v);
        // Neither the value examined nor the result known: relate.ts tries
        // each case anyway, so this is the last thing to do.
        const guess = !exclusive && !st.known.has(out);
        const branches: Branch[] = [
          ...arms.map((arm) => byValue ? {
            text: "arm by value", variant: null, binds: [],
            goals: [...goalsOf(arm.body, ctx), sameValue(arm.body, n.id)],
            gives: exclusive ? [] : [v], sizes: [],
          } : ({
            text: `arm ${nm(arm.variant)}`, variant: arm.variant, binds: arm.binds,
            goals: [...(exclusive ? [] : [caseGoal(n.scrutinee, arm.variant, arm.binds, `case ${nm(arm.variant)}`)]), ...goalsOf(arm.body, ctx), sameValue(arm.body, n.id)],
            ...taken(exclusive, v, arm.binds, st),
          })),
          ...(n.otherwise ? [{
            text: "otherwise", variant: null, binds: [],
            // The value is some other case: its fields aren't known here.
            goals: [...goalsOf(n.otherwise, ctx), sameValue(n.otherwise, n.id), ...(others.every((o) => fieldCount(o) === 0) && others.length === 1 ? [] : [])],
            gives: others.length === 1 && fieldCount(others[0]) === 0 ? [v] : [], sizes: [],
          }] : []),
        ];
        const one = !exclusive && st.known.has(out) && disjoint([...arms.map((a) => a.body), ...(n.otherwise ? [n.otherwise] : [])]);
        return { gives: [], answers: ONE, ends: true, branches, exclusive, disjoint: one, at: { node: n.id, value: v, out }, cost: exclusive ? 1 : guess ? 30 : 4 };
      },
    };
  }

  // Two slots that are one value (an arm's body is the match's value).
  const sameValue = (a: Id, b: Id): Goal => sided("", [a, b], { k: "same", a, b }, [
    { needs: [0], gives: [1], answers: ONE, sizes: within(0, [1]), cost: -1 },
    { needs: [1], gives: [0], answers: ONE, sizes: within(1, [0]), cost: -1 },
  ]);

  // A fold: a choice of arms, as a match, where each recursive part's
  // folded value is the fold again, one level down. Run backwards (the
  // result known) it unfolds, which ends when each recursive part's folded
  // value is smaller than the result it came from.
  // v and out are the slots of the value folded and the result: the
  // fold's own, or (one level down) a part and its folded value.
  function foldGoal(n: NodeOf<"fold">, ctx: Ctx, v = slot(n.scrutinee), out = slot(n.id)): Goal {
    const measure = `fold:${n.id}`;
    return {
      text: "fold", slots: [v, out], exec: { k: "same", a: n.id, b: n.id },
      ready: (st) => {
        const exclusive = st.known.has(v);
        const guess = !exclusive && !st.known.has(out);
        const sizes: [Id, Size][] = exclusive ? [] : [[out, mergeSize(st.sizes.get(out), new Map([[measure, false]]))]];
        const branches: Branch[] = n.arms.map((a) => {
          const arm = nodes[a] as NodeOf<"arm">;
          const outside = free(n.id).filter((b) => st.known.has(b));
          const children: Goal[] = arm.results.flatMap((r, i) => (r ? [unfold(n, ctx, outside, arm.variant, i, r, measure)] : []));
          const t = taken(exclusive, v, arm.binds, st);
          return {
            text: `arm ${nm(arm.variant)}`, variant: arm.variant, binds: arm.binds,
            goals: [...(exclusive ? [] : [caseGoal(v, arm.variant, arm.binds, `case ${nm(arm.variant)}`)]), ...goalsOf(arm.body, ctx), sameValue(arm.body, out), ...children],
            gives: t.gives, sizes: [...sizes, ...t.sizes],
          };
        });
        const at = { node: n.id, value: v, out };
        if (guess) return { gives: [], answers: ONE, ends: false, why: `a fold over ${describe(v)}, which nothing gives, unfolded case by case`, branches, at, cost: 30 };
        return { gives: [], answers: ONE, ends: true, branches, exclusive, at, cost: exclusive ? 1 : 4 };
      },
    };
  }

  // A recursive part and its folded value: the fold one level down.
  // Forward (the part known) it ends, the part being smaller; backwards
  // (the folded value known) only if that value is smaller than the result.
  // outside: the slots from outside the fold known when it was chosen,
  // which one level down are known too.
  const unfold = (n: NodeOf<"fold">, ctx: Ctx, outside: Id[], variant: Id, index: number, result: Id, measure: Port): Goal => {
    const arm = nodes[n.arms.find((a) => (nodes[a] as NodeOf<"arm">).variant === variant)!] as NodeOf<"arm">;
    const part = arm.binds[index];
    const p = slot(part), r = slot(result);
    const exec = (has: "part" | "result" | "neither"): Exec => ({ k: "unfold", fold: n.id, variant, index, part, result, plan: () => foldPlan(n, ctx, outside, has) });
    return {
      text: `fold the rest of a ${nm(variant)}`, slots: [p, r], exec: exec("neither"),
      ready(st) {
        if (st.known.has(p) && !st.known.has(r)) return { gives: [r], answers: ONE, ends: true, exec: exec("part"), cost: 1 };
        if (st.known.has(r) && !st.known.has(p)) {
          const shrinks = st.sizes.get(r)?.get(measure) === true;
          return { gives: [p], answers: ONE, ends: shrinks, why: shrinks ? undefined : `a fold run backwards from ${describe(r)}, which isn't smaller each time`, sizes: [[p, same(st.sizes.get(r))]], exec: exec("result"), cost: shrinks ? 2 : 12 };
        }
        // Neither: it unfolds by guessing, as the fold above it did.
        if (!st.known.has(p) && !st.known.has(r)) return { gives: [], answers: MANY, ends: false, why: `a fold over ${describe(p)}, which nothing gives, unfolded case by case`, cost: 30 };
        return null;
      },
    };
  };

  // The plan for a fold one level down: its value folded and its result
  // are slots of their own, and what came from outside is as it was.
  const foldPlans = new Map<string, Plan>();
  function foldPlan(n: NodeOf<"fold">, ctx: Ctx, outside: Id[], has: "part" | "result" | "neither"): Plan {
    const key = `${n.id}|${has}|${ctx.key}|${[...outside].sort().join(",")}`;
    const hit = foldPlans.get(key);
    if (hit) return hit;
    const part = `${n.id}#part`, out = `${n.id}#out`;
    const st: St = { known: new Set(outside), sizes: new Map(), goals: [foldGoal(n, ctx, part, out)], answers: ONE, ends: true, loops: [], dynamic: [], order: [] };
    if (has === "part") st.known.add(part);
    if (has === "result") st.known.add(out);
    const { plan } = run(st, [], ctx);
    foldPlans.set(key, plan);
    return plan;
  }

  // A solve inside: the function in the mode it names.
  function solveGoal(n: Use, ctx: Ctx): Goal {
    const givenSlots = Object.values(n.given).map(slot);
    const bound = Object.values(bindsOf(n)).map(slot);
    return {
      text: `solve ${nm(useTarget(nodes, n))}`, slots: [...givenSlots, ...bound], exec: { k: "solve", node: n.id },
      ready: (st) => {
        if (!givenSlots.every((s) => st.known.has(s)) || bound.every((s) => st.known.has(s))) return null;
        const v = solveVerdict(n, ctx);
        if (!v || v.stuck.length) return null;
        const k = solveKey(n, ctx);
        const exec: Exec = { k: "solve", node: n.id, callee: k ? { known: [...k.known], spec: [...k.spec] } : undefined };
        return { gives: bound, answers: v.answers, ends: v.ends, why: v.loops[0], exec, cost: (v.answers.many ? 3 : 0) + (v.ends ? 0 : 10) };
      },
    };
  }

  function solveVerdict(n: Use, ctx?: Ctx): Verdict | null {
    // Equations the solver plans before running: its plan says how many
    // answers, and its search ends (solve.ts).
    // An interface's field with results is answered by the type's own
    // definition, in the direction the field declares: one answer, and it
    // ends (infer.ts solveType, POLAR.md).
    const t = nodes[useTarget(nodes, n)];
    if (t?.kind === "field" && fieldPorts(nodes, t)) return { answers: ONE, ends: true, loops: [], stuck: [], dynamic: [], order: [], plan: NO_PLAN };
    let plan: SolvePlan | null = null;
    try { plan = planSolve(code, n); } catch { return null; }
    if (plan.mode === "solver") return { answers: { fail: plan.canFail, many: plan.many }, ends: true, loops: [], stuck: [], dynamic: [], order: [], plan: NO_PLAN };
    if (nodes[useTarget(nodes, n)].kind !== "def") return { answers: MANY, ends: true, loops: [], stuck: [], dynamic: [], order: [], plan: NO_PLAN };
    const k = solveKey(n, ctx);
    return k && mode({ k: "def", id: useTarget(nodes, n) }, k.known, k.spec);
  }

  // The mode a solve node names: its given ports, and the functions given.
  function solveKey(n: Use, ctx?: Ctx): { known: Set<string>; spec: Map<number, Fn> } | null {
    const f = nodes[useTarget(nodes, n)];
    const lam = f.kind === "def" ? nodes[f.body!] : null;
    if (lam?.kind !== "lambda") return null;
    const known = new Set<string>(Object.keys(n.given).map((p) => (p === "out" ? "out" : String(lam.params.indexOf(p)))));
    const spec = new Map<number, Fn>();
    for (const [p, e] of Object.entries(n.given)) {
      if (p === "out") continue;
      const g = fnAt(e, ctx ?? { key: "", ports: [], fns: new Map(), def: null });
      if (g) spec.set(lam.params.indexOf(p), g);
    }
    return { known, spec };
  }

  // ----------------------------------------------------------- ending

  // Run forward, a definition that ends by lengths (spine.ts, I84) ends
  // here too, given functions that don't lead back to it.
  const groups = new Map<Id, Id[]>();
  // What each definition reaches, walked once per analyzer: each byLength
  // asked it again of every definition d reaches (I203: a fifth of
  // bounce's check for running).
  const reached = new Map<Id, Set<Id>>();
  const reaches = (x: Id) => { let r = reached.get(x); if (!r) reached.set(x, (r = new Set(dependencies(code, x)))); return r; };
  const lengths = new Map<string, boolean>();
  const byLength = (k: string) => { let v = lengths.get(k); if (v === undefined) lengths.set(k, (v = endsByLength(k))); return v; };
  const endsByLength = (k: string) => {
    const [lam, known, ...given] = k.split("|"), body = nodes[lam];
    const d = code.defs.find((d) => (nodes[d] as NodeOf<"def">).body === lam);
    if (!d || body?.kind !== "lambda" || known !== body.params.map((_, i) => String(i)).sort().join(",")) return false;
    const fns = given.join(",").split(",").filter(Boolean).map((x) => x.slice(x.indexOf("=") + 1));
    // The whole group d calls itself through (agent's pull, pull left and
    // restart), each read by its own body: d alone sees no call back (L232).
    let group = groups.get(d);
    if (!group) { group = [d, ...[...reaches(d)].filter((x) => x !== d && nodes[x]?.kind === "def" && reaches(x).has(d))]; groups.set(d, group); }
    return fns.every((f) => f.startsWith("def:") && !reaches(f.slice(4)).has(d)) && spineTerminates(code, group, (x) => { const b = (nodes[x] as NodeOf<"def">).body; return b ? nodes[b] : null; });
  };
  // Size-change: every composed graph from a mode back to itself that's
  // its own square needs a port that strictly shrinks around it.
  // from: only the call graphs reachable from this mode.
  function terminates(from?: string): { ok: boolean; at: string[] } {
    const norm = (g: Graph): Graph => {
      const best = new Map<string, Arc>();
      for (const [i, j, s] of g.arcs) { const k = `${i},${j}`; best.set(k, [i, j, s || (best.get(k)?.[2] ?? false)]); }
      return { from: g.from, to: g.to, arcs: [...best.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]) };
    };
    // A graph by its ends' numbers, not their keys: a mode's key is long,
    // and the closure looks up every graph it composes (I344).
    const ends = new Map<string, number>(), endOf = (m: string) => { let i = ends.get(m); if (i === undefined) ends.set(m, (i = ends.size)); return i; };
    const key = (g: Graph) => `${endOf(g.from)} ${endOf(g.to)} ${g.arcs.map((a) => a.join(",")).join(";")}`;
    const compose = (g: Graph, h: Graph) => norm({ from: g.from, to: h.to, arcs: g.arcs.flatMap(([i, j, s1]) => h.arcs.filter(([k]) => k === j).map(([, l, s2]): Arc => [i, l, s1 || s2])) });
    const all = new Map<string, Graph>();
    let todo = graphs.map(norm);
    if (from) {
      // The modes reachable from it, by the graphs out of each (one walk).
      const out = new Map<string, string[]>();
      for (const g of todo) { let xs = out.get(g.from); if (!xs) out.set(g.from, (xs = [])); xs.push(g.to); }
      const reach = new Set([from]), stack = [from];
      while (stack.length) for (const t of out.get(stack.pop()!) ?? []) if (!reach.has(t)) { reach.add(t); stack.push(t); }
      todo = todo.filter((g) => reach.has(g.from));
    }
    // The graphs found so far by where they start and end, so each new one
    // is composed with those it meets only (I344: mini's parser, every
    // graph met every other, 1.4 s of a 2 s check). The closure is the
    // same whatever the order.
    const byFrom = new Map<string, Graph[]>(), byTo = new Map<string, Graph[]>();
    const at = (m: Map<string, Graph[]>, k: string) => { let xs = m.get(k); if (!xs) m.set(k, (xs = [])); return xs; };
    while (todo.length) {
      const g = todo.pop()!;
      const k = key(g);
      if (all.has(k)) continue;
      all.set(k, g);
      if (all.size > 4000) return { ok: false, at: ["too many call patterns to check"] };
      at(byFrom, g.from).push(g);
      at(byTo, g.to).push(g);
      for (const h of byFrom.get(g.to) ?? []) todo.push(compose(g, h));
      for (const h of byTo.get(g.from) ?? []) todo.push(compose(h, g));
    }
    const bad = [...all.values()].filter((g) => g.from === g.to && key(compose(g, g)) === key(g) && !g.arcs.some(([i, j, s]) => i === j && s) && !byLength(g.from));
    return { ok: !bad.length, at: [...new Set(bad.map((g) => g.from))] };
  }

  // A verdict with recursion checked: one mode of a function, or a solve
  // node's.
  function checked(get: () => { v: Verdict | null; key: string | null }): Verdict | null {
    graphs.length = 0;
    memo.clear();
    memoLow.clear();
    const { v, key } = get();
    if (!v) return null;
    if (!key) return v;
    const t = terminates(key);
    if (t.ok) return v;
    const name = (k: string) => { const lam = k.split("|")[0]; const d = code.defs.find((d) => (nodes[d] as NodeOf<"def">).body === lam); return d ? nm(d) : "a function"; };
    return { ...v, ends: false, loops: [...v.loops, ...t.at.map((k) => `${name(k)} calls itself on something that isn't smaller`)] };
  }
  const ofSolve = (n: Use) => checked(() => {
    const v = solveVerdict(n);
    const s = solveKey(n);
    return { v, key: s && keyOf({ k: "def", id: useTarget(nodes, n) }, s.known, s.spec) };
  });
  // Each mode asked for, once worked out (C154): `checked` starts each one
  // afresh so its recursion is checked whole, and the checker asks again
  // at every call given a function (compass staged: 12 s of 14). The
  // program doesn't change under an analyzer, so neither does the answer.
  const verdicts = new Map<string, Verdict | null>();
  const once = <T extends Verdict | null>(k: string, get: () => T): T => {
    if (verdicts.has(k)) return verdicts.get(k) as T;
    const v = get();
    verdicts.set(k, v);
    return v;
  };
  // known: parameter positions as "0", "1", …, and "out".
  const answers = plansOnly ? null : answersFor(names);
  const keeping = <T extends Verdict | null>(k: string | null, v: T): T => { if (k !== null) answers?.set(k, v); return v; };
  const ofMode = (def: Id, known: string[], spec: Map<number, Fn> = new Map()) => once(`mode|${keyOf({ k: "def", id: def }, new Set(known), spec)}`, () =>
    keeping(modeAsked(code, def, known, spec), checked(() => ({ v: mode({ k: "def", id: def }, new Set(known), spec), key: keyOf({ k: "def", id: def }, new Set(known), spec) }))!));

  // The function a definition gives back (`(f, g) ↦ (x) ↦ …`), run
  // forward with the definition's parameters at spec known to be those
  // functions: the prelude's conjugate, given its f.
  const ofReturned = (def: Id, spec: Map<number, Fn>): Verdict | null => once(`returned|${def}|${[...spec].map(([i, f]) => `${i}=${fnKey(f)}`).sort().join(",")}`, () => keeping(returnedAsked(def, spec), checked(() => {
    const outerLam = nodes[(nodes[def] as NodeOf<"def">).body!];
    const inner = outerLam?.kind === "lambda" ? nodes[outerLam.body] : undefined;
    if (outerLam?.kind !== "lambda" || inner?.kind !== "lambda") return { v: null, key: null };
    const outer = new Map([...spec].map(([i, f]) => [slot(outerLam.params[i]), f] as [Id, Fn]));
    const known = new Set(inner.params.map((_, i) => String(i)));
    return { v: lambdaMode(inner.id, known, new Map(), def, outer), key: modeKey(inner.id, known, new Map(), outer) };
  })));

  // The plan relate.ts runs for a function in a mode, and for a value
  // defined once (with its result known or not).
  const planOf = (f: Fn, m: Mode): Plan => { fresh(f.id); return mode(f, new Set(m.known), new Map(m.spec)).plan; };
  const planOfValue = (def: Id, known: boolean): Plan =>
    lambdaMode((nodes[def] as NodeOf<"def">).body!, new Set(known ? ["out"] : []), new Map(), def).plan;

  return { ofSolve, ofMode, ofReturned, planOf, planOfValue, slot, isLet, fresh };
}

// The verdict for one solve node, or null when it isn't run by the
// relational interpreter's kind of search (a builtin's own equation).
// Kept per program (and names, which only the messages use): the palette
// asks it for each filling twice, for the plan and for the type check, and
// each time it would build the analyzer over the whole program again.
const NO_NAMES: Record<Id, string> = {};
// One analyzer serves every solve of the program (C67i): building one
// scans every node, which for each solve was a sixth of compiling.
const verdicts = new WeakMap<Code, WeakMap<Record<Id, string>, { an: ReturnType<typeof analyzer>; m: Map<Id, Verdict | null> }>>();
export function solveMode(code: Code, n: Use, names: Record<Id, string> = NO_NAMES): Verdict | null {
  let byNames = verdicts.get(code);
  if (!byNames) verdicts.set(code, (byNames = new WeakMap()));
  const key = Object.keys(names).length ? names : NO_NAMES;
  let c = byNames.get(key);
  if (!c) byNames.set(key, (c = { an: analyzer(code, names), m: new Map() }));
  if (!c.m.has(n.id)) c.m.set(n.id, c.an.ofSolve(n));
  return c.m.get(n.id)!;
}

// Does this solve always give exactly one answer, so its type has no
// Choice (MODES.md, L11d)? The equation solver's unique directions, and a
// relational mode that's det and ends: one answer, found in finite time.
const single = new WeakMap<Code, Map<Id, boolean>>();
export function oneAnswer(code: Code, n: Use): boolean {
  let m = single.get(code);
  if (!m) single.set(code, (m = new Map()));
  if (!m.has(n.id)) {
    const p = planSolve(code, n);
    const v = p.mode === "relational" ? solveMode(code, n) : null;
    m.set(n.id, computedForward(code, n) || (v ? !v.stuck.length && v.ends && determinism(v.answers) === "det" : p.unique));
  }
  return m.get(n.id)!;
}

// In words, as the editor will say it.
export function describeVerdict(v: Verdict): string {
  if (v.stuck.length) return `can't be run this way: ${v.stuck[0]}`;
  const many = { det: "exactly one answer", semidet: "at most one answer", multi: "at least one answer", nondet: "any number of answers" }[determinism(v.answers)];
  return v.ends ? `ends, ${many}` : `may not end (${v.loops[0]}), ${many}`;
}

