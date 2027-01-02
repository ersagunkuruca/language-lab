// The core IR (docs/design/targets/CORE-IR.md, C137b): what WebAssembly,
// C, WGSL and js-scalar.ts print, and what compiled JavaScript is to be
// printed from too. It began as the scalar profile, below, and has grown
// data, closures, searches, handlers, the world, Int, Text, arrays and
// tables; CORE-IR.md has its contract.
//
// The scalar profile: the part of the language that needs no heap.
//
// A definition is in it when its inputs and result are Float64 or Bool, and
// its body uses only arithmetic, comparisons, `if`, lets, and calls to other
// definitions in the profile. No data, no closures, no Choice, no world
// effects, and nothing that might not finish. That's exactly what a GPU or
// plain WebAssembly can run without a garbage collector, so this one
// lowering feeds both: wasm.ts prints it as a WebAssembly module, and a
// shader backend would print it as WGSL (see docs/design/targets/COMPILER.md).
//
// With `records`, the profile also takes records of those: a data type
// with one case whose fields are Float64s, Bools or records again (a
// point, a colour, a ray). They need no heap either, since their size is
// known; a shader has them as structs (or vectors, wgsl.ts). A record is built by its case,
// read by its fields or by a match with one arm. WebAssembly has them as
// WasmGC structs (wasm.ts).
//
// With `data` (WebAssembly only, which has a garbage collector), the
// profile also takes data types with several cases and types that
// contain themselves: lists, expression trees, Optional. They're built by
// their cases, taken apart by a match or by their fields, and their values
// live on the heap (DType). Something that may not finish is allowed too,
// as in the JS backend, since a module that loops is a program that
// loops, not a hung GPU; a budget still counts the same way.
//
// The lowering is to a tiny expression tree with numbered locals. A
// definition outside the profile is refused with the reason, the way a
// type error is reported, so "can this run on the GPU / in WASM" is a
// question with an answer you can show in the editor.
//
// Diverge, like every other effect, has to be handled before it gets here.
// On a GPU a loop that never ends doesn't throw: it hangs the tab or
// resets the device. So a definition whose type says it might not finish
// is refused, unless it runs under a budget, the language's own handler
// for Diverge written the way a shader needs it:
//
//   first(() => with fuel(1000, () => trace(x, y, time)), () => fallback)
//
// `with fuel(n, …)` allows n calls to possibly-divergent definitions and
// then fails; `first` turns the failure into the fallback. The result has
// no Diverge in its type, and the lowering keeps the same count the
// evaluator keeps (one per call into a definition the checker couldn't
// see end, a loop's rounds included), so the GPU gives the evaluator's
// answer, fallback and all. n is a number written down, so the bound is
// known when the shader is built.

import { tableText } from "./table-text.ts";
import { unnameHandlers } from "./handler-names.ts";
import { laterOps as laterOpsOf } from "../../ters/src/lang/later-ops.ts";
import { answerKeys, givenInOrder } from "../../ters/src/lang/ports.ts";
import { resolveArithmetic } from "../../ters/src/lang/arith.ts";
import type { Code, Id, Node, NodeOf } from "../../ters/src/model.ts";
import { onlyLiteralValues, overLiterals } from "../../ters/src/lang/literals-again.ts";
import { keptMap, heldSetting } from "../../ters/src/kept.ts";
import { nodesOfKindIn, steadied, dependencies, dependenciesOfAll, nodesOfKind, portsOf, subtree, isCall, type Call, isUse, useTarget, type Use, nodeValues, dropNode, copyNodes } from "../../ters/src/model.ts";
import { bindsOf, bodyOf, withBodies } from "./uses.ts";
import type { Names } from "../../ters/src/presentation.ts";
import { readAllBodies } from "../../ters/src/lang/bodies-read.ts";
import { answeredStill, onEdited, sameProgram, type Prepared } from "./edited-again.ts";
import type { Info, Options } from "../../ters/src/lang/infer.ts";
import { ARRAY, TABLE, HASH_SET, CELL, CELLS, UPDATE, CHOICE, CONSOLE, DIVERGE, FILES, INT, NUMBER, PATH as PATH_T, STRING, BUILTIN_EFFECTS, OverMap, Subst, type Row, type Type } from "../../ters/src/lang/types.ts";
import { RELEASE_V, VERDICT_V, LOG_OP, FILE_OPS, KEPT_FILES, OPEN_FILE, ABORT, ABORT_OP, CHECK, CHECK_OP, ALGEBRAIC_V, ARRAY_OPS, TABLE_OPS, HASH_SET_OPS, BOOL, CASE_NAME, RANDOM, RANDOM_OP, CELL_OPS, COMPARE, CONS, EXTENDED_V, FALSE, INT_OPS, IO, NIL, NONE, NOW_OP, ASK_PERMISSION_OP, PERMISSIONS, ENV_OP, ENVIRONMENT, MY_LOCALE_OP, MY_ZONE_OP, MY_LATENCY_OP, SETTINGS, OPTIONAL, ORDER_V, PAIR_V, S, SET, SHOW_ANY, ORDERED, SOME, TEXT_OPS, TRUE, ZONE_OPS } from "../../ters/src/lang/std.ts";
import { tupleType } from "../../ters/src/lang/std-values.ts";
import { shownImplementations, implementationsOf } from "../../ters/src/lang/std-values.ts";
import { isPiece, pieceCalls, splitDeep } from "./split-deep.ts";
import { liftLets } from "../../ters/src/lang/lift-lets.ts";
import { withFilledArrays } from "./fill-arrays.ts";
import { fieldShapes } from "../../ters/src/lang/nested.ts";
import { resolvedAlready, solvesOnce } from "../../ters/src/lang/run.ts";
import { planSolve } from "../../ters/src/lang/solve.ts";
import { NUMERIC, relationFor, unknownsNamed } from "../../ters/src/lang/equations.ts";
import { writablePlan, type Expr, type Step } from "./relation.ts";
import { maybeNoise, relation } from "../../invertible/src/relation.js";
import { cleanBody, live, NotWritten, roundedKey, writtenExpr, writtenSteps, type Written } from "./solved.ts";
import { tornRoots } from "./torn.ts";
import { solveMode, determinism, analyzer, KEPT_TAGS, wrapperOf, type Plan as ModePlanT } from "../../ters/src/lang/modes.ts";
import { inlineLists } from "./inline-lets.ts";
import { folds, fuseSteps, onlyComputes, REACHES } from "./fuse-steps.ts";
import { shareFoldItems } from "./fold-items.ts";
import { finiteChecks } from "./finite-checks.ts";
import { REST_FLAG, REST_FLAG_T, REST_USED } from "./rests.ts";
import { envSet } from "./zero-parts.ts";
import { statesInCells } from "./state-cells.ts";
import { B } from "../../ters/src/prelude.ts";
import { DUAL_TYPE, FLOAT32_TYPE, FLOAT32_V, LIBRARY } from "../../ters/src/lang/library.ts";
import { SITES, STOPS } from "./stops.ts";
import { stops } from "./can-stop.ts";
import { fieldIndex, fieldPath } from "../../ters/src/lang/records.ts";
import { expandDerivatives, recordVariant } from "../../ters/src/lang/derive.ts";
import { expandArrayGradients } from "../../ters/src/lang/pullback.ts";
import { carriedDerivatives } from "./carried-derivatives.ts";
import { stageProgram } from "../../ters/src/lang/stage.ts";
import { bakeCalls } from "./bake.ts";
import { elaborate, verdict, verify } from "../../ters/src/lang/verify.ts";
import { firstArms } from "../../ters/src/lang/first-arms.ts";
import { countsInto } from "./fold-chunks.ts";
import { HeldMap, HeldSet, originalOf, typedOriginalOf, PRELUDE_DEFS, RULED_KEYED_DEFS, RULED_LIST_DEFS, SPLIT_COPIED_FROM, STANDS_IN, writtenAt } from "../../ters/src/lang/prelude-ids.ts";

const ZIPPED = PRELUDE_DEFS["zipped"];
const WITH_STATE = PRELUDE_DEFS["with state"];
// The library's Map of Int stored as a tree (map-tree.ts).
const MAP_TREE = LIBRARY.reps.find((r) => r.of === MAP && r.name === "weight-balanced tree")!.type;
const STATE = "std.state" as Id;
const BAKED_BYTES = PRELUDE_DEFS["baked bytes"];
// A bake's words, read directly by compiled JavaScript (G16b3b): its
// world op by the prelude's reader.
const BAKED_WORDS = new Map<string, "bakedInt32" | "bakedFloat32" | "bakedFloat64">([
  [PRELUDE_DEFS["baked int32 at"], "bakedInt32"], [PRELUDE_DEFS["baked float32 at"], "bakedFloat32"], [PRELUDE_DEFS["baked float64 at"], "bakedFloat64"],
]);
import { ownEffects, parallelCounts, parallelFolds, parallelHalves, parallelLists, parallelTogethers, parallelTreeFolds, pureTogethers, type ListJob } from "../../ters/src/lang/pure-branches.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { discharge } from "../../ters/src/lang/ledger.ts";
import { scalarOp, TARGETS } from "./builtins.ts";
import { FRAME_OPS, TARGET, WORLD_OPS as OP_OF_BUILTIN, writtenItems } from "../../ters/src/lang/std.ts";
import { PARTIAL as GUARDED, signAnalysis } from "../../ters/src/lang/signs.ts";
import { STATE_OPS, UNIT, AUDIO_BLOCK, AWAIT, AWAIT_OP, START_TIMER_OP, TICKET_V, TIME, WAIT, WAIT_OP, HANDLER_ROW, LIST, MAP, PAGE_HANDLER, PAGE_VIEW, SIGS, SOUND_ROW, VIEW_ROW } from "../../ters/src/lang/std.ts";
import { STD_IMPL, STD_MANY } from "../../ters/src/lang/std-impl.ts";
// Cells' operations JavaScript from the core IR takes from the evaluator
// (run.ts cellOps), `path` aside: it looks inside its function.
// The effects a page's views and handlers may have (std.ts PAGE_VIEW,
// PAGE_HANDLER, AUDIO_BLOCK, and the rows naming them), which a function's type may name for JavaScript from the
// core IR (C137c8); an operation of one that isn't lowered is refused
// where it is called.
const PAGE_EFFECTS = new Set<Id>([...PAGE_VIEW, ...PAGE_HANDLER, ...AUDIO_BLOCK, VIEW_ROW, HANDLER_ROW, SOUND_ROW,
  // And a permission (L236), which main may ask and the world answers, and
  // an environment variable (L253).
  PERMISSIONS, ENVIRONMENT]);
// The cells operations C has (C199a): the rest are refused there.
const CELL_C = new Set<Id>([CELL_OPS.cell, CELL_OPS.formula, CELL_OPS.read, CELL_OPS.write]);
const HOST_CELLS = new Set(Object.values(CELL_OPS).filter((id) => id !== CELL_OPS.path));
import { runtime } from "./wasm-rt.ts";
import { machineWords } from "./machine-words.ts";
import { loopRecords } from "./loop-records.ts";
import { closureArgs } from "./closure-args.ts";
import { unreadInputs } from "./unread-inputs.ts";
import { recordUpdates } from "./record-updates.ts";
import { knownRecords } from "./known-records.ts";
import { defunctionalise } from "./defunc.ts";
import { wideProducts } from "./wide-products.ts";

// A shader (or a ray marcher's loop) may call what might not finish only
// under a literal with fuel; the rest of its type must be empty.
// std's Array's builtins: runtime functions, one copy per item type.
// std's Table's jobs (C63h), by their runtime functions' names.
const TABLE_RT: Record<Id, string> = {
  [TABLE_OPS.empty]: "empty", [TABLE_OPS.put]: "put", [TABLE_OPS.remove]: "remove", [TABLE_OPS.has]: "has",
  [TABLE_OPS.size]: "size", [TABLE_OPS.at]: "at", [TABLE_OPS.entries]: "entries",
  // Its keys alone are a list of them, as a set's items are (`keys of`).
  [TABLE_OPS.keys]: "entries",
  // A hash set (C63i) is the table of its items, each holding true.
  [HASH_SET_OPS.empty]: "empty", [HASH_SET_OPS.add]: "put", [HASH_SET_OPS.remove]: "remove", [HASH_SET_OPS.has]: "has",
  [HASH_SET_OPS.size]: "size", [HASH_SET_OPS.items]: "entries",
};
// Log's effect, written to the world by a target that runs releases.
const LOG_EFFECT = "std.log";
// together and race (C44): in C, each action on a fiber.
const libDef = (name: string) => LIBRARY.code.defs.find((d) => LIBRARY.names[d] === name);
const TOGETHER = libDef("together"), RACE = libDef("race"), NEIGHBOURS = libDef("neighbours");
const SIMULATED = libDef("simulated");
// Whether code calls together, race or simulated: compiled JavaScript
// takes WebAssembly's scheduler for those (core-js.ts, effects step 4c1).
// From roots: what they reach (the code may hold the whole library).
export function branchesIn(code: Code, roots?: Id[]): boolean {
  if (roots) { const d = dependenciesOfAll(code, roots); return [TOGETHER, RACE, SIMULATED].some((x) => !!x && d.has(x)); }
  return nodesOfKind(code, "call").some((c) => { const r = code.nodes[c.fn]; return r?.kind === "ref" && [TOGETHER, RACE, SIMULATED].includes((r as NodeOf<"ref">).target); });
}
// The frames of together and race on WebAssembly's handler stack (C412).
const BRANCHES = "branches" as Id;
// The simulated world on WebAssembly (C413): its clock and schedule, and
// the frames of together and race under it.
const SIMWORLD = "simworld" as Id, SIMBR = "simbranches" as Id;
// Whether a handler answering later keeps the code's rest without having
// run it (WebAssembly, I576): code on the way back to it, a together's
// start of its other actions, then goes no further (wasm.ts CAPTURED).
const KEPT = "kept" as Id;
// Abort handlers around code that waits for a handler outside, on
// WebAssembly's handler stack (I579): a rest that handler keeps and runs
// once the handler of Abort has returned still has its aborts go to it,
// as core-rt.ts keeps them on JavaScript.
const ABORTS = "aborts" as Id;

export const ARRAY_RT: Record<Id, string> = {
  [ARRAY_OPS.empty]: "array.empty", [ARRAY_OPS.of]: "array.of", [ARRAY_OPS.items]: "array.items",
  [ARRAY_OPS.length]: "array.length", [ARRAY_OPS.at]: "array.at", [ARRAY_OPS.push]: "array.push",
  [ARRAY_OPS.first]: "array.first", [ARRAY_OPS.rest]: "array.rest", [ARRAY_OPS.pushFront]: "array.pushFront",
  [ARRAY_OPS.slice]: "array.slice",
};
// Int's builtins held in 32 bits (`shader`). quotient, remainder, power
// and whole part may have no answer, which sets the shader's flag.
const INT32: Record<Id, Op> = {
  [INT_OPS.add]: "iadd", [INT_OPS.sub]: "isub", [INT_OPS.mul]: "imul", [INT_OPS.neg]: "ineg", [INT_OPS.abs]: "iabs",
  [INT_OPS.less]: "iless", [INT_OPS.toNumber]: "itof",
  [INT_OPS.quotient]: "iquot", [INT_OPS.remainder]: "irem", [INT_OPS.power]: "ipow", [INT_OPS.wholePart]: "iwhole",
};
// And on the GPU (C61 d′, collatz's walk in bits): and, or, xor of two
// i32s are the Int's, exactly; shifted down is an arithmetic shift, and
// a negative count (a shift up) gives up there.
const INT32_BITS: Record<Id, Op> = { [INT_OPS.bitAnd]: "iand", [INT_OPS.bitOr]: "ior", [INT_OPS.bitXor]: "ixor", [INT_OPS.shiftDown]: "ishr" };
// Builtins on Int and Text that are runtime functions (`data`).
export const RT: Record<Id, string> = {
  [INT_OPS.add]: "int.add", [INT_OPS.sub]: "int.sub", [INT_OPS.mul]: "int.mul", [INT_OPS.neg]: "int.neg", [INT_OPS.abs]: "int.abs",
  [INT_OPS.less]: "int.less", [INT_OPS.show]: "int.show", [INT_OPS.toNumber]: "int.toNumber",
  [S.concat]: "text.concat", [S.show]: "number.show", [S.showExact]: "number.exact", [S.range]: "number.range", [INT_OPS.range]: "int.range",
  [TEXT_OPS.length]: "text.length", [TEXT_OPS.slice]: "text.slice", [TEXT_OPS.characters]: "text.characters",
  [TEXT_OPS.split]: "text.split", [TEXT_OPS.joinAll]: "text.joinAll", [TEXT_OPS.less]: "text.less",
  // No answer or one (Choice): runtime functions that give a status too.
  [INT_OPS.quotient]: "int.quotient", [INT_OPS.remainder]: "int.remainder", [INT_OPS.power]: "int.power",
  [INT_OPS.read]: "int.read", [INT_OPS.wholePart]: "int.wholePart",
  // and, or, xor on Int (C150, L193's words keep their low bits by them).
  [INT_OPS.shiftDown]: "int.shiftDown", [INT_OPS.bitAnd]: "int.bitAnd", [INT_OPS.bitOr]: "int.bitOr", [INT_OPS.bitXor]: "int.bitXor",
  [TEXT_OPS.find]: "text.find", [TEXT_OPS.code]: "text.code", [TEXT_OPS.fromCode]: "text.fromCode",
  [TEXT_OPS.readNumber]: "text.readNumber",
};

// The world (`data`): the console and files, through the host's World
// (wasm.ts imports them). `aborts`: it can fail, with a reason.
export const WORLD_OPS: Record<Id, { op: string; aborts: boolean }> = {
  [S.print]: { op: "print", aborts: false }, [IO.printError]: { op: "printError", aborts: false },
  [IO.readInput]: { op: "readInput", aborts: true }, [IO.readLine]: { op: "readLine", aborts: true },
  [IO.readFile]: { op: "readFile", aborts: true }, [IO.writeFile]: { op: "writeFile", aborts: true }, [IO.appendFile]: { op: "appendFile", aborts: true },
  [IO.fileExists]: { op: "fileExists", aborts: false }, [IO.listFolder]: { op: "listFolder", aborts: true },
};
// A world operation of the core IR's JavaScript, by its builtin, on
// lowered arguments; null for one it doesn't have.
const HOST_WORLD: Record<Id, { op: string; aborts: boolean }> = {
  [IO.readBytes]: { op: "readBytes", aborts: true }, [IO.writeBytes]: { op: "writeBytes", aborts: true }, [IO.offerFile]: { op: "offerFile", aborts: true }, [IO.askForFile]: { op: "askForFile", aborts: true }, [IO.fetchText]: { op: "fetchText", aborts: true },
  [IO.sendRequest]: { op: "sendRequest", aborts: true },
  // A file's info (L282), a File info record: JavaScript's for now.
  [IO.fileInfo]: { op: "fileInfo", aborts: true },
  // A file to the platform's app (L283): JavaScript's for now.
  [IO.openOutside]: { op: "openOutside", aborts: true },
  // A fetch as a ticket (L150, C182): ready when the body comes.
  [IO.startFetch]: { op: "startFetch", aborts: true },
};
const worldCall = (b: Id, args: SExpr[], t: LType): SExpr | null => {
  const w = WORLD_OPS[b] ?? HOST_WORLD[b];
  return w ? { k: "world", ...w, args, t } : null;
};
// C's (L213c5, bytes L213c7).
const C_KEPT = new Set(Object.values(FILE_OPS));
// The kept files' operations (L213c3), for JavaScript from the core IR.
const KEPT_OPS: Record<Id, string> = {
  [FILE_OPS.open]: "keptOpen", [FILE_OPS.line]: "keptLine", [FILE_OPS.addLine]: "keptAddLine",
  [FILE_OPS.close]: "keptClose", [FILE_OPS.bytes]: "keptBytes", [FILE_OPS.addBytes]: "keptAddBytes",
};
const BUDGETED = discharge("a shader", [DIVERGE], "only under a literal with fuel, which gives each pixel a step budget");

// Float64, Bool (0 or 1), and Int held in 32 bits (`int32`, shaders: C66c).
export type SType = "f64" | "i32" | "int32" | "i64";
// A record: a data type with one case, at particular type arguments.
// `mutable`: a box the lowering makes (W4d), whose one field a search sets.
// `owned`: its values are written in place (owned-records.ts), so none is
// made once and shared.
export interface RType { key: string; name: string; def: Id; variant: Id; case?: string; fields: { name: string; t: LType }[]; mutable?: true }
// A data type with several cases, or one that contains itself (`data`).
// A case's fields are in the order written.
// `inner`: made by the lowering (a fold's stack), not the program's.
export interface DType { key: string; name: string; def: Id; cases: { variant: Id; name: string; fields: { name: string; t: LType }[] }[]; inner?: boolean }
// A function as a value (`data`): a closure, called through its code.
// `partial`: it may have no answer (Choice, or a budget running out), so
// its code gives a status after its answer, as a partial SFunc does.
// `several` (C137c22, SEVERAL-ANSWER-FUNCTIONS-2026-11-03.md): a function
// type with Choice whose closures may give several answers. Its closures
// take the rest of the search as one more input, last (a continuation of
// the answer, `answer`), and answer whether it went on, as a definition
// with several answers does; `result` is that i32. `chooses`: it is
// several for its Choice; `waits` (C40 step 4): for a Wait or an Await in
// its row, whose closures go on from a wait by the rest they were given.
export interface FType { key: string; params: LType[]; result: LType; partial?: boolean; several?: true; answer?: LType; chooses?: true; waits?: true }
// What a generic definition's type variables stand for, and its effect
// rows (by their tail variable: the effects added).
type At = Map<number, Type | Row>;
// Int and Text (`data`): an i31 or a $big (W5), and UTF-8 bytes
// (wasm-rt.ts).
export type WType = "int" | "text" | "host";
// std's Array (`data`, C66): a view, a start and a length, on a buffer
// with free room at both ends, as compiled JS keeps it (runtime.js, C30d1).
// `index`: its place in CoreIR.arrays, which the runtime's array
// functions are named by (`array.push.a0`); `list`: List of its items,
// when a job takes or gives one.
export interface AType { key: string; name: string; item: LType; index: number; list: DType | null }
// std's Table (C63h): Map as a hash table, in C only, for Int and Text
// keys (c.ts `tableC`); in C, keys that are data too (`dataKeys`, C243). `index`: its place in CoreIR.tables, which its
// runtime functions are named by (`table.put.t0`); `entries`: each List
// of (key, value) pairs `table entries` gives (`table.entries.t0.e1`): a
// key nothing fixes is held as an Int, its pairs' may be another type.
// `set`: std's Hash set (C63i), its items the keys, each holding true
// (a Bool), its entries the List of its items.
export interface TType { key: string; name: string; keyT: "int" | "text" | "f64" | RType | DType; value: LType; index: number; entries: DType[]; set: boolean }
export type LType = SType | WType | RType | DType | FType | AType | TType;
export const isArray = (t: LType): t is AType => typeof t === "object" && "item" in t;
// An empty array: what a definition giving it gives may be shared even
// where its type is written in place, as no write goes in place in one
// with no items (owned-arrays.ts; G3f, `item at`'s stand-in in a loop).
export const emptyArray = (e: SExpr): boolean => e.k === "rt" && /^array\.empty\.a\d+$/.test(e.fn);
export const isTable = (t: LType): t is TType => typeof t === "object" && "keyT" in t;
// Whether a list of a table's (its `entries`) holds its keys alone: a
// set's items, or a map's `keys of`; otherwise (key, value) pairs.
export function keyList(t: TType, d: DType): boolean {
  const c = d.cases.find((x) => x.fields.length > 0);
  const item = c?.fields.find((x) => x.t !== d)?.t;
  return t.set || item === t.keyT || (!!item && isRecord(item) && typeof t.keyT === "object" && item.key === t.keyT.key);
}
export const isData = (t: LType): t is DType => typeof t === "object" && "cases" in t;
export const isRecord = (t: LType): t is RType => typeof t === "object" && "variant" in t;
// A Float32 (L286): its one Float64, rounded to a binary32 at every step,
// so a target may hold it in 32 bits (C309).
// The numbers module's Dual: a value and a slope, two Float64s.
export const isDual = (t: LType): boolean => isRecord(t) && !t.mutable && t.def === DUAL_TYPE && t.fields.length === 2 && t.fields.every((x) => x.t === "f64");
export const isFloat32 = (t: LType): boolean => isRecord(t) && !t.mutable && t.def === FLOAT32_TYPE && t.fields.length === 1 && t.fields[0].t === "f64";
export const isFn = (t: LType): t is FType => typeof t === "object" && "result" in t;
// A closure's own struct: the function type it has and what it captured.
export interface Shape { t: FType; caps: LType[] }
// For a printer of a target without a heap (WGSL, the JS fallback for
// shaders), which is never given data.
export const noData = (e: SExpr): never => { throw new Error(`${e.k} needs a heap: lower without \`data\``); };
// Whether e can end with no answer or abort: it fails or aborts, or calls
// something partial.
export function fails(e: SExpr, funcs: SFunc[]): boolean {
  switch (e.k) {
    case "fail": case "abort": return true;
    case "world": return e.aborts || e.args.some((a) => fails(a, funcs));
    case "call": return !!funcs[e.fn]?.partial || e.args.some((a) => fails(a, funcs));
    // The worker threads' runtime is JavaScript's only (branches-rt.ts):
    // what it runs may abort as the code it stands for may. The split a
    // search keeps and gives back (handled, I9086) always answers.
    // Small Ints' sums, products and remainders (int-ranges.ts) have an
    // answer: the ranges said so, and no runtime function stands for them.
    // Arrays made with no list between (written-arrays.ts), which
    // WebAssembly's runtime doesn't have: an array of the items, always.
    // neighbours on a grid (core-rt.ts) gives up where it can't take the
    // places, for the definition as compiled to answer (G19e).
    case "rt": return !!(e.host ? e.host.partial : e.fn === "neighbours.grid" ? true : /^array\.(ofItems|concat|copies|stridedProducts|stridedProductsDual)\.a\d+$/.test(e.fn) || e.fn === "map.worth" || e.fn.startsWith("parts.") || e.fn === "both.on" || e.fn === "both.second" || /^(choose\.split|split\.(hold|give))$/.test(e.fn) || /^int\.\w+Small(Up)?$/.test(e.fn) ? false : /\.(pure|search)$/.test(e.fn) || runtime(e.fn).partial) || e.args.some((a) => fails(a, funcs));
    case "apply": return !!e.t.partial || kids(e).some((a) => fails(a, funcs));
    // An abort goes on through first and budgets, so their bodies count.
    case "attempt": case "budget": return kids(e).some((a) => fails(a, funcs));
    default: return kids(e).some((a) => fails(a, funcs));
  }
}
// A written list's empty case, and its case made of `item` onto `acc`:
// what a printer builds it from, from the last item (L181b).
export function listSteps(e: Extract<SExpr, { k: "list" }>): [SExpr, SExpr] {
  const nil = e.t.cases.findIndex((x) => !x.fields.length);
  const fields = e.t.cases[e.c].fields.map((x): SExpr => ({ k: "local", i: x.t === e.t ? e.acc : e.item }));
  return [{ k: "new", t: e.t, c: nil, args: [] }, { k: "new", t: e.t, c: e.c, args: fields }];
}
// The expressions directly inside e.
export function kids(e: SExpr): SExpr[] {
  switch (e.k) {
    case "op": case "call": case "make": case "new": case "rt": case "world": return e.args;
    case "list": return e.items;
    case "if": return [e.cond, e.then, e.else];
    case "let": return [e.value, e.body];
    case "get": case "field": case "tag": return [e.rec];
    case "case": return [e.scrut, ...e.arms.filter((a): a is SExpr => !!a)];
    case "budget": return [e.body, e.otherwise];
    case "closure": return e.caps;
    case "apply": return [e.fn, ...e.args];
    case "attempt": return [e.body, e.ok, e.otherwise];
    case "abort": return [e.reason];
    case "handle": return [e.body, e.arm];
    case "released": return [e.body, e.release];
    case "choose": return [e.list];
    case "search": return [e.body, ...(e.dflt ? [e.dflt] : [])];
    case "set": return [e.rec, e.value, e.then];
    default: return [];
  }
}
// e with its kids (in kids' order) replaced by f's.
export function mapKids(e: SExpr, f: (x: SExpr) => SExpr): SExpr {
  switch (e.k) {
    case "op": case "call": case "make": case "new": case "rt": case "world": return { ...e, args: e.args.map(f) } as SExpr;
    case "list": return { ...e, items: e.items.map(f) };
    case "if": return { ...e, cond: f(e.cond), then: f(e.then), else: f(e.else) };
    case "let": return { ...e, value: f(e.value), body: f(e.body) };
    case "get": case "field": case "tag": return { ...e, rec: f(e.rec) } as SExpr;
    case "case": { const scrut = f(e.scrut); return { ...e, scrut, arms: e.arms.map((a) => a && f(a)) }; }
    case "budget": return { ...e, body: f(e.body), otherwise: f(e.otherwise) };
    case "closure": return { ...e, caps: e.caps.map(f) };
    case "apply": { const fn = f(e.fn); return { ...e, fn, args: e.args.map(f) }; }
    case "attempt": return { ...e, body: f(e.body), ok: f(e.ok), otherwise: f(e.otherwise) };
    case "abort": return { ...e, reason: f(e.reason) };
    case "handle": return { ...e, body: f(e.body), arm: f(e.arm) };
    case "released": return { ...e, body: f(e.body), release: f(e.release) };
    case "choose": return { ...e, list: f(e.list) };
    case "search": { const body = f(e.body); return { ...e, body, ...(e.dflt ? { dflt: f(e.dflt) } : {}) }; }
    case "set": { const rec = f(e.rec), value = f(e.value); return { ...e, rec, value, then: f(e.then) }; }
    default: return e;
  }
}
// e with every local it reads or sets renumbered by m.
export function mapLocals(e: SExpr, m: (i: number) => number): SExpr {
  const r = mapKids(e, (x) => mapLocals(x, m));
  switch (r.k) {
    case "local": return { k: "local", i: m(r.i) };
    case "let": return { ...r, i: m(r.i) };
    case "case": return { ...r, s: m(r.s) };
    case "attempt": case "search": return { ...r, res: m(r.res) };
    case "apply": return { ...r, tmp: m(r.tmp) };
    case "list": return { ...r, item: m(r.item), acc: m(r.acc) };
    case "handle": return { ...r, reason: m(r.reason), save: m(r.save), ...(r.frame !== undefined ? { frame: m(r.frame) } : {}) };
    case "budget": return { ...r, save: m(r.save), res: m(r.res) };
    case "released": return r.st !== undefined ? { ...r, st: m(r.st) } : r;
    case "make": case "new": return r.into !== undefined ? { ...r, into: m(r.into) } : r;
    default: return r;
  }
}
// A function's body tidied for every printer (C175), changing no bit of
// any answer: `let a = b` of a local set once is b where a is read, and
// -(-x) is x, a + (-b) is a − b (IEEE's a − b is a + (−b), exactly).
export function tidied(f: SFunc, self: number): SFunc {
  const writes = new Map<number, number>();
  const wrote = (i: number) => writes.set(i, (writes.get(i) ?? 0) + 1);
  let loops = false;
  const scan = (e: SExpr) => {
    switch (e.k) {
      case "let": wrote(e.i); break;
      case "case": wrote(e.s); break;
      case "attempt": case "search": wrote(e.res); break;
      case "apply": wrote(e.tmp); if (e.tail) loops = true; break;
      case "list": wrote(e.item); wrote(e.acc); break;
      case "handle": wrote(e.reason); wrote(e.save); if (e.frame !== undefined) wrote(e.frame); break;
      case "budget": wrote(e.save); wrote(e.res); break;
      case "released": if (e.st !== undefined) wrote(e.st); break;
      case "call": if (e.tail && e.fn === self) loops = true; break;
    }
    kids(e).forEach(scan);
  };
  scan(f.body);
  // A parameter is set again each time round a loop.
  const once = (i: number) => (i < f.params.length ? !loops && !writes.has(i) : writes.get(i) === 1);
  // A let nothing reads whose value can't stop, fail or draw is dropped.
  const reads = new Map<number, number>();
  const count = (e: SExpr) => { if (e.k === "local") reads.set(e.i, (reads.get(e.i) ?? 0) + 1); kids(e).forEach(count); };
  count(f.body);
  const PURE = new Set<string>(["add", "sub", "mul", "div", "neg", "sqrt", "abs", "floor", "float32", "sin", "cos", "tan", "exp", "log", "pow", "atan2", "less", "equal", "beq", "and", "or", "not", "itof"]);
  const pure = (e: SExpr): boolean => ["local", "num", "bool", "text", "zero"].includes(e.k) || ((e.k === "op" && PURE.has(e.op)) || e.k === "make" || e.k === "get") && kids(e).every(pure);
  const tidy = (e: SExpr): SExpr => {
    if (e.k === "let" && !reads.get(e.i) && once(e.i) && !e.check && !e.seeded && pure(e.value)) return tidy(e.body);
    if (e.k === "let" && e.value.k === "local" && e.value.i !== e.i && once(e.i) && once(e.value.i) && f.locals[e.i] === f.locals[e.value.i] && !e.check && !e.seeded) {
      const j = e.value.i, i = e.i;
      return tidy(mapLocals(e.body, (x) => (x === i ? j : x)));
    }
    const r = mapKids(e, tidy);
    if (r.k === "op" && r.op === "neg" && r.args[0].k === "op" && r.args[0].op === "neg") return r.args[0].args[0];
    if (r.k === "op" && r.op === "add" && r.args.length === 2 && r.args[1].k === "op" && r.args[1].op === "neg") return { k: "op", op: "sub", args: [r.args[0], r.args[1].args[0]] };
    return r;
  };
  return { ...f, body: tidy(f.body) };
}
// The locals e reads that it doesn't set itself, in the order first read.
export function freeLocals(e: SExpr): number[] {
  const read: number[] = [], set = new Set<number>();
  const walk = (x: SExpr) => {
    switch (x.k) {
      case "local": if (!read.includes(x.i)) read.push(x.i); break;
      case "let": set.add(x.i); break;
      case "case": set.add(x.s); break;
      case "attempt": case "search": set.add(x.res); break;
      case "apply": set.add(x.tmp); break;
      case "list": set.add(x.item); set.add(x.acc); break;
      case "handle": set.add(x.reason); set.add(x.save); if (x.frame !== undefined) set.add(x.frame); break;
      case "budget": set.add(x.save); set.add(x.res); break;
    }
    kids(x).forEach(walk);
  };
  walk(e);
  return read.filter((i) => !set.has(i));
}

// Where a closure came from, for JavaScript from the core IR (C137c13): the
// lambda written in place (or a definition's), and the binders its captures
// are; or a builtin. The evaluator's solver looks inside a function it is
// given (relate.ts fromValue), so the printed closure carries this as the
// evaluator's closures do (run.ts META). Other printers ignore it.
export type ClosureSrc = { lambda: Id; binders: Id[]; bools: number[]; turn?: string } | { prim: Id };
export type SExpr =
  | { k: "num"; v: number }
  | { k: "int"; v: bigint }
  | { k: "text"; v: string }
  // A function of the runtime (wasm-rt.ts) by name.
  // own: a push onto an array nobody else holds (holders.ts), made
  // `pushOwned` once the passes reading pushes have run.
  | { k: "rt"; fn: string; args: SExpr[]; host?: { t: LType; partial: boolean; always?: true; runs?: number }; own?: true; small?: true }
  | { k: "bool"; v: boolean }
  | { k: "local"; i: number }
  // `small`: an Int operation whose inputs and answer a kernel's ranges
  // show stay in 32 bits, and a remainder's answer there (G27d,
  // int-ranges.ts `kernelRanges`): wgsl.ts writes the plain operator.
  // `rounds`: a stop where a number the checker knows isn't 0 was rounded to
  // 0: no answer where a search asks for it (scalar.ts roundedAway, I2038).
  | { k: "op"; op: Op; args: SExpr[]; small?: true; rounds?: true }
  // `check`: a finiteness check (L125c2), `then` the stop, `else` the
  // value; a shader takes `else` alone (unchecked).
  | { k: "if"; cond: SExpr; then: SExpr; else: SExpr; t: LType; check?: true }
  // `check`: a value named for a finiteness check (L125c2), used once
  // without it.
  | { k: "let"; i: number; value: SExpr; body: SExpr; check?: true; seeded?: true }
  // `cps`: a call of a function with several answers (W4d), the rest of
  // the search passed as its last input.
  | { k: "call"; fn: number; args: SExpr[]; tail: boolean; cps?: true }
  // `into` (C93 s5, owned-records.ts): written into that local's value,
  // whose fields at `same` are already these.
  | { k: "make"; t: RType; args: SExpr[]; into?: number; same?: number[] }
  | { k: "get"; rec: SExpr; t: RType; i: number }
  // A value of case c of t, and field i of one (it is that case: the
  // checker says so, or the match just looked).
  // `into` (C279): written into that local's value where it is a cell of
  // the same case, its fields at `same` already these: the JavaScript
  // printer's, other printers make it anew.
  | { k: "new"; t: DType; c: number; args: SExpr[]; into?: number; same?: number[] }
  | { k: "field"; rec: SExpr; t: DType; c: number; i: number }
  // A written list (`list of`, L181b): items in order, each a value of
  // case c's head, made into case c from the end onto t's empty case. Flat,
  // so ten thousand items are one node; a printer evaluates them in order
  // and builds from the last with locals `item` and `acc`.
  | { k: "list"; t: DType; c: number; items: SExpr[]; item: number; acc: number }
  // The number of a value's case, from 0 in the order written.
  | { k: "tag"; rec: SExpr; t: DType }
  // A function as a value: `fn` takes the closure, then t's inputs, and
  // reads what it captured (in shapes[shape]) with cap.
  // `d` (I245): a function taking the closure and giving its derivative's
  // closure, for `derivative` of a function chosen at run time.
  | { k: "closure"; t: FType; fn: number; shape: number; caps: SExpr[]; src?: ClosureSrc; d?: number }
  | { k: "cap"; t: FType; shape: number; i: number }
  // Calling a closure: it goes into local tmp, then its code is called
  // with it and the inputs.
  | { k: "apply"; fn: SExpr; t: FType; args: SExpr[]; tail: boolean; tmp: number; cps?: true }
  // A match on t: scrut goes into local s, then the arm for its case
  // runs (null: no arm, which the checker rules out).
  | { k: "case"; scrut: SExpr; s: number; t: DType; arms: (SExpr | null)[]; result: LType }
  // first(() => with fuel(n, () => body), () => otherwise): body with n
  // calls to spend, or otherwise if it ran out. `save` is a Float64 local
  // for the budget around this one, `res` one for body's value.
  // `resumes`: body may wait (C181), as an attempt's.
  | { k: "budget"; n: number; body: SExpr; otherwise: SExpr; t: LType; save: number; res: number; resumes?: true }
  // No answer here (Choice, `data`): the nearest attempt gives its
  // otherwise, or the function, being partial, says it has none.
  | { k: "fail" }
  // first, optional, all and count over a search with one answer or none:
  // body's answer goes into local res and ok is the value; if it has
  // none, otherwise is.
  // `spent`: running out of fuel inside is no answer here too, where a
  // printer tells the two apart (core-js.ts; C137c21's rest of a search).
  // `resumes`: body may wait (C181): a page's wait (Pending) going out
  // through it runs ok or otherwise once the rest it resumes is done.
  | { k: "attempt"; body: SExpr; res: number; ok: SExpr; otherwise: SExpr; t: LType; spent?: true; resumes?: true }
  // abort(reason) (`data`): the computation ends, out to the nearest
  // handler of Abort, which gets the reason in local `reason` and gives
  // arm's value instead (a match on Abort). With `esc`, another operation
  // that never returns (C34): status 2 + esc, `reason` the operation as a
  // value of its effect's type (CoreIR.escapes[esc - 1]), and the
  // handler with that `esc` takes it.
  | { k: "abort"; reason: SExpr; esc?: number }
  // An operation on the world (WORLD_OPS), with its result's type.
  // `suspends` (C40 step 4): a page handler's wait or await, which goes on
  // by the rest of the handler; `cps`, that rest given last (t is then
  // the i32 it answers).
  // `ins`: its inputs' types, where they aren't texts (a host's
  // operation in WebAssembly, L69b2).
  | { k: "world"; op: string; aborts: boolean; args: SExpr[]; t: LType; suspends?: true; cps?: true; ins?: LType[] }
  | { k: "handle"; body: SExpr; reason: number; arm: SExpr; t: LType; save: number; esc?: number; frame?: number }
  // A handler's release (L213a, core IR only): body's value, with release
  // run once after it however body ends (its value, an Abort, a stop),
  // as the evaluator runs it on every exit.
  // `outside` (I485): where body has several answers, run as the rest of
  // the search starts on each, and once it ends however it ends: a
  // program's own handler's frame taken there and given back, or a
  // perform's frame, taken for its case, given back there and taken again.
  | { k: "released"; body: SExpr; release: SExpr; t: LType; st?: number; outside?: [SExpr, SExpr]; drain?: number; lifts?: Id }
  // W4d, gone after lowering: `one of` a list (t), anywhere, and a
  // handler's search (first, optional, all, count) to be made into code
  // once it's known whether it has several answers.
  | { k: "choose"; list: SExpr; t: DType }
  // `spent`: the whole of a budget's body (first of with fuel), so running
  // out inside is no answer here, on JavaScript, where a run resumed after a
  // wait throws it past the budget (I588).
  | { k: "search"; kind: "first" | "optional" | "all" | "count"; body: SExpr; res: number; t: LType; bt: LType; dflt?: SExpr; splits?: boolean; spent?: true }
  // Field i of the box rec set to value, then `then`; and the zero of t
  // (what a box starts as, before a search sets it).
  | { k: "set"; rec: SExpr; t: RType; i: number; value: SExpr; then: SExpr }
  | { k: "zero"; t: LType; none?: true };

// Operations the targets provide. `host` ones (sin, pow, …) aren't
// WebAssembly instructions; a WASM module imports them, a shader has them
// built in.
export type Op = keyof typeof OPS;
export const OPS = {
  add: { t: "f64" }, sub: { t: "f64" }, mul: { t: "f64" }, div: { t: "f64" }, neg: { t: "f64" },
  sqrt: { t: "f64" }, abs: { t: "f64" }, floor: { t: "f64" }, float32: { t: "f64" },
  sin: { t: "f64", host: true }, cos: { t: "f64", host: true }, tan: { t: "f64", host: true },
  exp: { t: "f64", host: true }, log: { t: "f64", host: true }, pow: { t: "f64", host: true }, atan2: { t: "f64", host: true }, mod: { t: "f64", host: true },
  less: { t: "i32" }, equal: { t: "i32" }, beq: { t: "i32" }, and: { t: "i32" }, or: { t: "i32" }, not: { t: "i32" },
  // Int in 32 bits (`int32`): + − × negate abs past 32 bits give up as a
  // budget running out does (wgsl.ts, js-scalar.ts).
  iadd: { t: "int32" }, isub: { t: "int32" }, imul: { t: "int32" }, ineg: { t: "int32" }, iabs: { t: "int32" },
  iless: { t: "i32" }, ieq: { t: "i32" }, itof: { t: "f64" },
  // One answer or none (`shader`): none sets the shader's flag.
  iquot: { t: "int32" }, irem: { t: "int32" }, ipow: { t: "int32" }, iwhole: { t: "int32" },
  iand: { t: "int32" }, ior: { t: "int32" }, ixor: { t: "int32" }, ishr: { t: "int32" },
  // A 32-bit machine word held in an i32 and read unsigned (C150f,
  // machine-words.ts): + − × and negate wrap, `uless` compares unsigned.
  uadd: { t: "i32" }, usub: { t: "i32" }, umul: { t: "i32" }, uneg: { t: "i32" },
  uand: { t: "i32" }, uor: { t: "i32" }, uxor: { t: "i32" }, uless: { t: "i32" },
  // And a 64-bit one held in an i64 (C150h).
  u64add: { t: "i64" }, u64sub: { t: "i64" }, u64mul: { t: "i64" }, u64neg: { t: "i64" },
  u64and: { t: "i64" }, u64or: { t: "i64" }, u64xor: { t: "i64" }, u64less: { t: "i32" },
  // stop(i): the program stops with STOPS[i] (L125c2, finite() below):
  // a WebAssembly host's import, WASI's own line and exit, C's lab_stop.
  stop: { t: "f64" },
} as const satisfies Record<string, { t: SType; host?: boolean }>;


// `spends`: each call spends one from the budget (the checker couldn't see
// it end). `budgeted`: its type has Diverge, so it may only be called under
// a budget, never from outside. `inner`: made by the lowering (a fold
// is a function of its own), so not something to call from outside either.
// `partial`: it has one answer or none (Choice, `data`), so it gives a
// status with its answer (wasm.ts).
// `multi`: it has several answers (W4d): it takes the rest of the search
// as its last input and gives what that gives; `answer` is the type of
// its answers.
// `value`: a definition that isn't a function (sheet's `symbols`), whose
// value a printer may work out once (core-js.ts, C137d17).
// `binders`: the binder each local holds, where the lowering read one
// (C143d, the map's): ids only, by the local's number.
// A rewrite that changes no answer (arithmetic resolved, a derivative
// written out, a list let inlined, a list made an array) checked again: a
// definition that ended before ends now, though the checker may no longer
// see why, as with a walk over an array by first and rest (C184).
export function endsAsBefore(before: Info, after: Info): Info {
  for (const d of [...after.divergent]) if (before.typeOf.has(d) && !before.divergent.has(d)) after.divergent.delete(d);
  return after;
}

// `piece`: a part of another function's body, made for its search (the
// rest of a search, a choice's arm), not a call of its definition, so it
// takes no step of a page's budget (core-js.ts, I291).
export interface SFunc { def: Id; name: string; params: LType[]; result: LType; locals: LType[]; body: SExpr; spends: boolean; budgeted: boolean; inner?: boolean; piece?: true; sorts?: true; partial?: boolean; multi?: true; answer?: LType; value?: true; binders?: Id[]; bail?: number; apart?: true; near?: true; zipOnto?: true; fresh?: boolean }
// `code` and `info` are the program that was lowered: the one given, or
// a copy with its derivatives generated, where funcs[i].def lives.
// rounded: definitions with a call worked out when compiled (stage.ts) that
// computed a number Float32 can't hold, so a Float32 run differs from it.
// `shader`: lowered with `shader` and not `data` (C66c): Int is int32, and
// no answer is the flag, not a status (wasm.ts takes both). `int32`:
// lowered without `data`, shader or not (C163): an Int is an int32.
// `stops`: where each stop site is (C143, stops.ts): the node a stop was
// lowered from, and the definition it is in.
// A draw (FRAMES.md, G9c): its call, its vertex and fragment functions as
// written, and the binders they read, given to the compiled draw after
// its site so the GPU's uniform gets their values (gpu-draws.ts).
export interface DrawSite { site: number; at: Id; vertex: Id; fragment: Id; caps: Id[] }
// `partSlots`: the registers records' parts are given back in
// (call-parts.ts), each slot's type; `parts.out.<slot>…` writes them and
// `parts.in.<slot>` reads one.
// `written`: the records some makes write in place (owned-records.ts).
// `asColumns`: the arrays, by index, kept as a column per leaf field of
// their records, each leaf's type, and which are Float32 (columns.ts, on
// JavaScript). Here and not on the types: types are shared from one
// compile to the next (ir-again.ts).
export interface CoreIR { written?: ReadonlySet<RType>; asColumns?: ReadonlyMap<number, { leaves?: LType[]; narrow?: boolean[] }>; partSlots?: LType[]; stops?: { node: Id; def: Id; name?: string }[]; funcs: SFunc[]; refused: Map<Id, string>; records: RType[]; data: DType[]; arrays: AType[]; tables: TType[]; fns: FType[]; shapes: Shape[]; code: Code; info: Info; escapes: DType[]; rounded: Set<Id>; shader?: true; int32?: true; awayMaps?: { site: number; fn: Id; how: string; caps: Id[]; params?: Id[]; hows?: string[] }[]; drawSites?: DrawSite[]; sharedSites?: { site: number; at: Id; how: string }[]; nearSites?: { at: Id; by: "grid" | "k-d tree" }[]; threadSites?: { e: SExpr; at: Id; how: string }[]; derived?: Map<string, FType>; intFields?: Map<string, (readonly [number, number] | null)[]>; columnItems?: Map<number, (x: Extract<SExpr, { k: "local" }>, j: Extract<SExpr, { k: "local" }>) => SExpr> }

class Refused extends Error {}
// A closure of a function type, at `key`, gives several answers: lowering
// starts again with that type's closures taking the rest (C137c22). Only
// types that need it are transformed, as in Koka's and Effekt's selective
// CPS; the rest is Mercury's success continuation, as for definitions.
class NeedsSeveral extends Error { key: string; constructor(key: string) { super(`closures of ${key} give several answers`); this.key = key; } }
// A closure `derivative` may be asked of has no derivative carried
// (I245): lowering starts again with the evaluator's derive.
class Uncarried extends Error {}
// A solve's answers, a List of opaque values (each one answer's binds),
// for JavaScript from the core IR (C137c11).
const ANSWERS: DType = { key: "answers", name: "List", def: LIST, cases: [{ variant: NIL, name: "nil", fields: [] }, { variant: CONS, name: "cons", fields: [{ name: "item", t: "host" }] }] };
ANSWERS.cases[1].fields.push({ name: "rest", t: ANSWERS });

// The largest budget: counts are kept in f32 on a GPU, whole up to 2^24.
export const MAX_FUEL = 2 ** 24;
const BUDGET = "first(() => with fuel(n, () => …), () => …)";
const MAY_NOT_FINISH = `may not finish (its type has Diverge): on a GPU that hangs the page, so run it under a budget, ${BUDGET}`;

import { reachedFrom, reachedImplementing, reachedWithShows } from "../../ters/src/lang/reached.ts";
export { reachedFrom, reachedWithShows };


// `shader`: what a shader has without a heap (C66c). An Int is held in 32
// bits, and a result past them gives up as a budget running out does. A
// search with one answer or none, under `first` with a fallback or
// `count`, is a flag the printers keep (lab_none): `fail`, a quotient by
// 0 and the like set it, the code goes on with zeros, and the `first`
// looks at it when its search ends. Shaders have no side effects, so going
// on computes nothing anyone sees. The plain profile (no `data`, no
// shader) takes `first` with a fallback and `count` the same way since
// C166: inside the search's body, and in what it calls (lowered again for
// it), a partial builtin with no answer raises the flag instead of
// stopping, so raymarch's colour needs no budget around its trace.
// `hosted`: the program's own effects its host answers where nothing
// handles them (FOREIGN.md; for C, hosts/c.c, L69b1): their operations
// are performed, as compiled JavaScript's are.
// `dataKeys`: a table's key may be data (C243, C's tables only).
// Work a person held on the main thread in the program's choices (L280h):
// by the node its placement entry is about (a map's function, a fold's
// item arm, a search, a together, a call halved), for JavaScript's
// workers and for C's threads apart. Set by the command line before it
// lowers (cli/main.ts), from `<program>.decisions`.
let onMain: { js: ReadonlySet<Id>; c: ReadonlySet<Id> } = { js: new Set(), c: new Set() };
export function keepOnMainThread(js: Iterable<Id>, c: Iterable<Id>) { onMain = { js: new HeldSet(js), c: new HeldSet(c) }; heldSetting("on the main thread", onMain); }
// And the ones held on worker threads (L280h): a command-line program's
// map, keep, fold or search shared out from its first items, its
// runtime call given true (branches-rt.ts `always`), by the node its
// entry is about (sharedSites's `at`); and C's on its threads
// (threadSites's `at`).
// A page's (awayMaps's `fn`) on its workers or its GPU.
// And JavaScript's runs held (L280e): how many its items are cut into,
// given after where (false, or "", where only the runs are held).
// C's (`cRuns`) runs a thread.
let onWorkers: { js: ReadonlySet<Id>; c: ReadonlySet<Id>; page: ReadonlyMap<Id, "workers" | "GPU">; runs: ReadonlyMap<Id, number>; cRuns: ReadonlyMap<Id, number> } = { js: new Set(), c: new Set(), page: new Map(), runs: new Map(), cRuns: new Map() };
export function shareAlways(js: Iterable<Id>, c: Iterable<Id> = [], page: Iterable<[Id, "workers" | "GPU"]> = [], runs: Iterable<[Id, number]> = [], cRuns: Iterable<[Id, number]> = [], held: Iterable<[string, number]> = []) { onWorkers = { js: new HeldSet(js), c: new HeldSet(c), page: new HeldMap(page), runs: new HeldMap(runs), cRuns: new HeldMap(cRuns) }; pool = new Map(held); heldSetting("on workers", [onWorkers, pool]); }
// And how many workers or threads a program starts, held (L280e): by
// target ("JavaScript", "JavaScript page", "C"), read by the printers
// (core-js.ts's branchesFrom and pageBranches, c.ts's lab_pool_ready).
let pool: ReadonlyMap<string, number> = new Map();
export const poolHeld = (target: "JavaScript" | "JavaScript page" | "C"): number | undefined => pool.get(target);
// The way each call of neighbours is held to (L280g, the choices' `way`
// entries), by its node: every pair compared, a grid of cells this
// many metres (the reach's units) on a side, or a k-d tree.
let nearHeld: ReadonlyMap<Id, "every pair" | "k-d tree" | number> = new Map();
export const holdNeighbours = (ways: Iterable<[Id, "every pair" | "k-d tree" | number]>) => { nearHeld = new HeldMap(ways); heldSetting("neighbours", nearHeld); };
const runsOf = (at: Id): SExpr[] => { const n = onWorkers.runs.get(at); return n ? [{ k: "num", v: n }] : []; };
const awayOn = (at: Id): SExpr[] => { const on = onWorkers.page.get(at), n = runsOf(at); return on || n.length ? [{ k: "text", v: on ?? "" }, ...n] : []; };
// map.worth's say, true where its site is held anywhere off the main thread.
const worthHeld = (at: Id, away: boolean): SExpr[] => ((away ? onWorkers.page.has(at) : onWorkers.js.has(at)) ? [{ k: "bool", v: true }] : []);
const always = (at: Id): SExpr[] => { const n = runsOf(at); return onWorkers.js.has(at) || n.length ? [{ k: "bool", v: onWorkers.js.has(at) }, ...n] : []; };

export function lowerScalar(code: Code, info: Info, names: Names, roots: Id[], opts: { records?: boolean; data?: boolean; dataKeys?: boolean; shader?: boolean; host?: boolean; hosted?: Set<Id>; releases?: boolean; handlers?: boolean; passing?: boolean; threads?: boolean; cells?: boolean; closureArgs?: boolean; stepped?: boolean; bake?: false; reached?: true; printed?: (code: Code, id: Id) => boolean; everyItem?: ReadonlySet<Id>; baked?: true; stateCells?: true; stateHere?: true; draws?: true } = {}): CoreIR {
  // The function types whose closures give several answers: found as
  // lowering meets one, and lowered again with them (C137c22). Only those
  // types' closures pay for taking the rest.
  const several = new Set<string>();
  // A derivative of a function chosen at run time is carried by the
  // function (I245) unless a closure it may be asked of turns out to have
  // none: then lowered again with the evaluator's derive.
  const carry = { derive: true };
  // The passes before made again as they were are the same nodes as last
  // compile's (model.ts steadied), so what is kept by node is found.
  code = sameProgram(code, steadied(code));
  // Handlers that keep the rest are passed it on every target, as on
  // WebAssembly (effects step 4d3d): C's no longer run on fibers.
  if (opts.handlers && !opts.host) opts = { ...opts, passing: true };
  const lowered = (o: typeof opts): CoreIR => {
    for (;;) {
      try { return lowerOnce(code, info, names, roots, o, several, carry); } catch (e) {
        if (e instanceof Uncarried && carry.derive) { carry.derive = false; continue; }
        if (!(e instanceof NeedsSeveral) || several.has(e.key)) throw e;
        several.add(e.key);
      }
    }
  };
  const refusedIn = (r: CoreIR) => roots.filter((d) => r.refused.has(d)).length;
  // Every state in a cell from the start where that gives the same (I1610).
  if (!opts.stateCells && !opts.shader && !envSet("TERS_NO_STATE_CELLS") && statesInCells(code, info, roots, typedOriginalOf)) {
    try { const cells = lowered({ ...opts, stateCells: true, stateHere: true }); if (!refusedIn(cells)) return cells; } catch { /* as before */ }
  }
  const ir = lowered(opts);
  // State inside a search, with state outside it, refused as answered
  // later (I583): lowered again with the state in a cell (I583b), kept
  // where that refuses fewer of the roots.
  const stateRefused = (r: CoreIR) => roots.filter((d) => /I583|waits inside (first|all|count|optional) \(/.test(r.refused.get(d) ?? "")).length;
  if (opts.stateCells || opts.shader || !stateRefused(ir)) return ir;
  let cells: CoreIR;
  try { cells = lowered({ ...opts, stateCells: true }); } catch { return ir; }
  return refusedIn(cells) < refusedIn(ir) ? cells : ir;
}

function lowerOnce(code: Code, info: Info, names: Names, roots: Id[], opts: { records?: boolean; data?: boolean; dataKeys?: boolean; shader?: boolean; host?: boolean; hosted?: Set<Id>; releases?: boolean; handlers?: boolean; passing?: boolean; threads?: boolean; cells?: boolean; closureArgs?: boolean; stepped?: boolean; bake?: false; reached?: true; printed?: (code: Code, id: Id) => boolean; everyItem?: ReadonlySet<Id>; baked?: true; stateCells?: true; stateHere?: true; draws?: true }, severalTypes: Set<string>, carry: { derive: boolean }): CoreIR {
  const outer = stopSite;
  try { return lowerOnceIn(code, info, names, roots, opts, severalTypes, carry); } finally { stopSite = outer; }
}
// The info as carried when the verifier finds nothing wrong with it, else
// the program checked again (kept only if that check has no more errors).
// The last lowering's fusions (fuse-steps.ts) and whether their carried
// types were vouched for (tests).
export let lastFused: { fused: number; carried: boolean } | null = null;
export let lastVerdict: { checked: number; problems: number; rechecked: boolean } | null = null;
export function vouched(code: Code, info: Info, names: Names, whole = true): Info {
  // (What an edited definition reaches isn't the program the next verdict is
  // measured against.)
  const v = whole ? verdictOf("vouched", code, info) : verdict(code, info);
  lastVerdict = { checked: v.checked, problems: v.problems, rechecked: false };
  if (!v.problems) return info;
  const again = infer(code, names, undefined, info.options);
  if (again.errors.length > info.errors.length) return info;
  lastVerdict.rechecked = true;
  return again;
}

// What the verifier found in a program (verify.ts), kept: one that differs
// from the last it found nothing in only in some literals' values (an
// edit of a number, lowering's first steps taken again: literals-again.ts)
// has the same types, which the verifier reads, not the values.
const verdicts = keptMap<string, { code: Code; checked: number }>();
function verdictOf(place: string, code: Code, info: Info): { checked: number; problems: number } {
  const was = verdicts.get(place);
  if (was && onlyLiteralValues(was.code, code)) { verdicts.set(place, { ...was, code }); return { checked: was.checked, problems: 0 }; }
  const v = verdict(code, info);
  // VERDICT_CHECK=1: each verdict against the whole verify's (a sweep).
  if (typeof process !== "undefined" && process.env.VERDICT_CHECK) { const w = verify(code, elaborate(code, info)); if (w.checked !== v.checked || w.problems.length !== v.problems) throw new Error(`verdict ${place}: ${v.checked}/${v.problems} against ${w.checked}/${w.problems.length}`); }
  if (v.problems) verdicts.delete(place);
  else verdicts.set(place, { code, checked: v.checked });
  return v;
}

// The program as every lowering of these roots starts from (I315): the
// GPU's and WebAssembly and C's answers in Build targets took the same
// steps twice (machine: 2.5 s of each 2.6). Kept per code, check and names,
// for the same roots and host.
const preparedKept = new WeakMap<Code, WeakMap<Info, { names: Names; key: string; out: { code: Code; info: Info; names: Names } }[]>>();
function prepared(code: Code, info: Info, names: Names, roots: Id[], host: boolean, reach: boolean, floats: boolean): { code: Code; info: Info; names: Names } {
  const key = `${host}:${reach}:${floats}:${roots.join(",")}`;
  let byInfo = preparedKept.get(code);
  if (!byInfo) preparedKept.set(code, (byInfo = new WeakMap()));
  const kept = byInfo.get(info) ?? [];
  const hit = kept.find((k) => k.names === names && k.key === key);
  if (hit) return hit.out;
  const given = { code, info, names };
  // An edit of a number takes the last answer with the new value put in
  // (literals-again.ts): these steps read numbers only through the check.
  const out = overLiterals(`prepared ${key}`, given, () => onEdited(`prepared ${key}`, given, roots, (p, rs) => preparedIn(p.code, p.info, p.names, rs, host, reach, floats)));
  byInfo.set(given.info, [...kept.slice(-3), { names: given.names, key, out }]);
  return out;
}
function preparedIn(code: Code, info: Info, names: Names, roots: Id[], host: boolean, reach: boolean, floats: boolean): { code: Code; info: Info; names: Names } {
  // The passes below rewrite a checked program and check it again; none
  // changes a unit, so units aren't checked again (I261, as core-js.ts).
  info = { ...info, options: { ...info.options, units: false } };
  // A use with no body, as the use that binds its ports (C161, uses.ts).
  ({ code, info } = withBodies(code, info, names));
  // Case and graphemes with no host to ask run the cases module (L214e5).
  if (!host) ({ code, info, names } = tableText(code, info, names, roots));
  // A named handler handles a copy of its effect of its own (L213b).
  ({ code, info, names } = unnameHandlers(code, info, names));
  // Only what the roots reach, with the implementations at the types it
  // reaches, which arith.ts finds by type (L266: it walked the whole
  // library, 0.9 s of machine's lowering; core-js.ts gives it this).
  // Not for code that is that already (`reached`: gpu-maps.ts's, made of
  // a lowering's).
  code = mapsFromBack(code, info);
  if (reach) code = reachedImplementing(code, roots, info);
  // The generic + resolved to each type's own operation first
  // (ters/src/lang/arith.ts): nothing here sees a generic one.
  // In a shader a decimal nothing settles is a Float64, since a GPU has
  // no exact fractions: being drawn there is what settles it (L299).
  ({ code, info, names } = resolveArithmetic(code, info, names, undefined, undefined, floats));
  // Checked again, now that each operation is its type's own: a definition
  // known to end (it counts down whole numbers) says so in its type, and
  // what calls it in theirs, and a division whose signs show it has an
  // answer is known to. Left to the next check a step makes, that depended
  // on what the steps after this one found to do anywhere in the program
  // (C415). What is known to end keeps to it (infer.ts Options `ends`),
  // though a later step's rewrite may not show it.
  // (Not in a shader: a check again leaves a decimal nothing settles open,
  // and it was drawn as an Int.)
  if (!floats) {
    const ends = code.defs.filter((d) => !(d in LIBRARY.code.nodes) && info.typeOf.has(d) && !info.divergent.has(d));
    info = { ...info, options: { ...info.options, ends } };
    // (Without the library's pins, as the checks after a pass, below. The
    // steps after this one read the program's own options, which stay: with
    // these left in their place, folders divided by 60 with a test for zero.
    // And what had an answer before has one: it is the same code.)
    const again = infer(code, names, undefined, { units: false, ends });
    if (again.errors.length <= info.errors.length) info = answeredStill({ code, info, names }, { code, info: { ...again, options: info.options }, names }).info;
  }
  // An array made from a mapped range is filled where it is made, with no
  // list between (fill-arrays.ts, L271c).
  ({ code, info, names } = withFilledArrays(code, info, names));
  // A function named by a let (the editor's "Make it a function": `part =
  // (a, b) ↦ …; part(x, y)`) is a definition of its own, given what it
  // uses from around it, since there are no closures here (lift-lets.ts,
  // C54).
  ({ code, info, names } = liftLets(code, info, names, true));
  // One nested hundreds of levels deep is cut into several, since every
  // walk from here on is by recursion (split-deep.ts, I9011).
  ({ code, info, names } = splitDeep(code, info, names));
  // Only what the roots reach goes through firstArms, which checks the
  // program again (T14): the editor's shader picture checked the whole
  // library there. After the arithmetic is resolved, which reads
  // implementations and ways nothing names.
  code = reachedWithShows(code, roots, info);
  // The first answer of a search that can't fail once each choice takes
  // its first way is that way, as plain code (first-arms.ts, L72e1d):
  // json printed as json spelled's first, with no choice kept to go back to.
  ({ code, info, names } = firstArms(code, info, names));
  // Only what the roots reach is staged and checked again, as compile
  // does (C67): the editor's picture of the ray marcher, with its PGA
  // motor, was checked over the whole library each time (C90).
  code = reachedWithShows(code, roots, info);
  return { code, info, names };
}

const fronts = new WeakMap<Set<string>, { code: Code; info: Info; names: Names; rounded: Id[] }>();
function lowerOnceIn(code: Code, info: Info, names: Names, roots: Id[], opts: { records?: boolean; data?: boolean; dataKeys?: boolean; shader?: boolean; host?: boolean; hosted?: Set<Id>; releases?: boolean; handlers?: boolean; passing?: boolean; threads?: boolean; cells?: boolean; closureArgs?: boolean; stepped?: boolean; bake?: false; reached?: true; printed?: (code: Code, id: Id) => boolean; everyItem?: ReadonlySet<Id>; baked?: true; stateCells?: true; stateHere?: true; draws?: true }, severalTypes: Set<string>, carry: { derive: boolean }): CoreIR {
  // Where each stop is lowered from (C143): the node being lowered, and
  // the sites met so far, one a node.
  let here: { node: Id; def: Id } | null = null;
  const sites: { node: Id; def: Id; name?: string }[] = [], siteAt = new Map<Id, number>();
  stopSite = () => {
    if (!here) return -1;
    let i = siteAt.get(here.node);
    if (i === undefined) { i = sites.push({ ...here, ...(names[here.def] ? { name: names[here.def] } : {}) }) - 1; siteAt.set(here.node, i); }
    return i;
  };
  const asGiven = info;
  // The steps every lowering of these roots takes alike, done once for
  // both of Build targets' answers (I315).
  ({ code, info, names } = prepared(code, info, names, roots, !!opts.host, !opts.reached, !!opts.shader && !opts.data));
  code = sameProgram(code, steadied(code));
  // The checks after a pass below: with the definitions known to end
  // (L250 `ends`), which a check without them gave Diverge again (C256:
  // buffer's JavaScript kept its searches' branches, 214 KB to 159), and
  // no units (I261). Not the library's pins, which leave more of it
  // generic (calculus-page 167 KB to 178).
  const recheck: Options = { units: false, ...(info.options?.ends ? { ends: info.options.ends } : {}) };
  if (opts.data) opts = { ...opts, records: true };
  // A shader's records profile has function values too (C225): closures,
  // made records by defunc.ts once lowered.
  const defunc = !opts.data && !!opts.shader && !!opts.records && !envSet("NO_DEFUNC");
  const closures = !!opts.data || defunc;
  // Pure calls with every input written down, worked out now where their
  // answer is small next to the work (bake.ts, C255): kept only if the
  // program still checks. Not in a shader, whose Float32 would round
  // differently, nor for Build targets' answer (`bake: false`, I315): it
  // only makes more lower.
  // The same each time lowerScalar lowers again (several answers met, a
  // derivative not carried): kept for those (greenhouse-page staged twice
  // a compile, 0.3 s each).
  const front = fronts.get(severalTypes);
  let st: { rounded: Id[] };
  if (front) ({ code, info, names, st } = { ...front, st: { rounded: [...front.rounded] } });
  else {
    // An edit of a number none of its runs reads takes what it baked
    // before (literals-again.ts).
    if (!opts.shader && opts.bake !== false && !envSet("NO_BAKE")) ({ code, info, names } = overLiterals(`baked ${roots.join(" ")}`, { code, info, names }, () => onEdited(`baked ${roots.join(" ")}`, { code, info, names }, roots, ({ code, info, names }, roots) => {
      // Its arithmetic is resolved (preparedIn), and nothing since writes
      // generic arithmetic, so the runs' evaluator takes it as it is: its
      // resolving again found nothing to do in every program, after
      // scanning all of it (machine: 18 ms an edit).
      resolvedAlready(code, info);
      const b = bakeCalls(code, info, names);
      if (b.baked.length) {
        const checked = infer(b.code, names, undefined, recheck);
        if (checked.errors.length <= info.errors.length) return { code: reachedWithShows(b.code, roots, checked), info: checked, names, reads: b.reads };
      }
      return { code, info, names, reads: b.reads };
    })));
    // Calls given data written down (an algebra's signature and basis) are
    // worked out as far as that data goes (stage.ts, C65): what's left is
    // arithmetic, with no lists. Kept only if the program still checks.
    // Definitions given such data get a copy for it (I86).
    // The roots are called from outside: every other definition's
    // multivector inputs are what its callers give it (grades.ts valueMasks,
    // L43c), so staging multiplies only their masked parts.
    // An edit of a number it didn't read takes what it staged before
    // (literals-again.ts): its evaluator and grades.ts's runs tell what
    // they read.
    const staged = overLiterals(`staged ${roots.join(" ")}`, { code, info, names, rounded: [] as Id[] }, () => onEdited(`staged ${roots.join(" ")}`, { code, info, names }, roots, (p, rs) => stageProgram(p.code, p.info, p.names, rs)), true);
    ({ code, names, info } = staged);
    st = staged;
    const whole = code;
    const derives = (c: Code) => nodesOfKind(c, "ref").some((n) => n.target === S.derivative || n.target === S.gradient || n.target === S.valueAndGradient);
    const derived = (given: Prepared) => onEdited(`derivatives ${roots.join(" ")}`, given, roots, (p, roots) => {
    let { code, info, names } = p;
    const rounded: Id[] = [];
    // The passes so far carry the types of the nodes they made rather than
    // check the program again (I203). The verifier vouches for them in one
    // walk (wc 11 ms, spacetime 260); where it finds a problem the program is
    // checked again, as before I203 (REVIEW-2026-11-11 §2, I207).
    // (A page has no `process`: the editor's shaders couldn't draw, I219.)
    if (typeof process === "undefined" || !process.env?.NO_VERIFY) info = vouched(code, info, names, p.code === whole);
    // (What is made of a derivative is read off the body of what it is of.)
    if (derives(code)) readAllBodies();
    // Then derivative(f) of a function written right there becomes the code
    // of its derivative (derive.ts), checked again, so the GPU gets exact
    // slopes as plain arithmetic. The partials it calls (∂scene/∂x …) are
    // definitions like any other. gradient(f) too, over the record f's type
    // says it takes. After staging, so a function that calls the clifford
    // functions with an algebra written down is arithmetic by then (C74: a
    // ray marcher's scene moved by a PGA motor; read before, its derivative
    // would be the clifford functions' generic folds again), and what the
    // derivatives made is staged in turn.
    // A gradient over an array or a record of a function written there,
    // first as one pass back (pullback.ts, L285), as the chooser's program
    // has it made (represented.ts): forward mode can't follow a recursive
    // loss (housefit's misfit), which the evaluator's would then refuse.
    const back = expandArrayGradients(code, names, info);
    if (back.expanded.length) {
      const checked = infer(back.code, back.names, undefined, recheck);
      if (checked.errors.length <= info.errors.length) {
        ({ code, names } = back);
        info = checked;
        const again = stageProgram(code, info, names, roots);
        ({ code, names, info } = again);
        rounded.push(...again.rounded);
      }
    }
    const later = expandDerivatives(code, names, (call) => {
      const f = info.subst.zonk(info.typeOf.get((code.nodes[call] as Call).args[0]) ?? { t: "var", v: -1 });
      return f.t === "fn" && f.params[0]?.t === "con" ? recordVariant(code, f.params[0].id) : null;
    });
    if (later.expanded.length) {
      const checked = infer(later.code, later.names, undefined, recheck);
      if (checked.errors.length <= info.errors.length) {
        ({ code, names } = later);
        info = checked;
        const again = stageProgram(code, info, names, roots);
        ({ code, names, info } = again);
        rounded.push(...again.rounded);
      }
    }
    return { code, info, names, rounded };
    });
    // A derivative is made by the numbers in a body (a power's). Where none
    // is taken only the check reads them: an edit of one takes the last
    // answer (literals-again.ts).
    const given = { code, info, names };
    const made = derives(code) ? derived(given) : overLiterals(`derivatives ${roots.join(" ")}`, { ...given, rounded: [] as Id[] }, () => derived(given));
    ({ code, info, names } = made);
    st.rounded.push(...made.rounded);
    fronts.set(severalTypes, { code, info, names, rounded: [...st.rounded] });
  }
  const rounded = new Set<Id>();
  const calls = new Set(st.rounded);
  if (calls.size) for (const d of code.defs) if (subtree(code, d).some((id) => calls.has(id))) rounded.add(d);
  // A function chosen at run time that `derivative` is asked of carries
  // its derivative, made ahead here (carried-derivatives.ts, I245): from
  // the code as staged, as the evaluator would derive it, before the
  // passes below rewrite folds (a fused fold's accumulator isn't a fold's
  // result derive.ts can follow); they then work on the derivatives too.
  const carried = !opts.shader && carry.derive ? carriedDerivatives(code, info, names, roots) : null;
  if (carried) ({ code, names, info } = carried);
  // The passes up to the lowering itself read numbers only through the
  // check: an edit of a number takes their last answer with the new value
  // put in (literals-again.ts; machine's 15 ms a number edit).
  ({ code, info, names } = overLiterals(`middle ${roots.join(" ")} ${!!opts.host} ${!!opts.shader}`, { code, info, names }, () => onEdited(`middle ${roots.join(" ")} ${!!opts.host} ${!!opts.shader}`, { code, info, names }, roots, ({ code, info, names }) => {
    // A list named first and then walked is put where it's walked, so the
    // fold over `characters` sees it (inline-lets.ts, C49).
    const lets = inlineLists(code, info);
    if (lets.inlined) {
      code = lets.code;
      info = infer(code, names, undefined, recheck);
    }
    // A fold of a map made one fold (fuse-steps.ts, C207c).
    const fusedSteps = envSet("NO_FUSE") ? null : fuseSteps(code, info);
    if (fusedSteps?.fused) {
      code = fusedSteps.code;
      // Its nodes' types carried (stage 2 of the compiler redesign), vouched
      // for by the verifier as the passes before; checked again where they
      // couldn't be carried, or the verifier finds a problem.
      if (fusedSteps.types && !envSet("TERS_RECHECK")) {
        const typeOf = new OverMap(info.typeOf);
        for (const [id, t] of fusedSteps.types) typeOf.set(id, t);
        const carried = { ...info, typeOf }, v = verdictOf("fused steps", code, carried);
        lastFused = { fused: fusedSteps.fused, carried: !v.problems };
        info = v.problems ? infer(code, names, undefined, recheck) : carried;
      } else { lastFused = { fused: fusedSteps.fused, carried: false }; info = infer(code, names, undefined, recheck); }
    }
    // A fold's costly work on each item shared out as a map, where a target
    // shares a list's maps out: JavaScript (fold-items.ts, C42e); C shares
    // an array's only.
    const sharedItems = opts.host && !opts.shader && !envSet("NO_FOLD_ITEMS") ? shareFoldItems(code, info) : null;
    if (sharedItems?.shared) {
      code = sharedItems.code;
      info = infer(code, names, undefined, recheck);
    }
    return { code, info, names };
  }, { others: (p, d) => !!folds(p.code, p.info, d) })));
  const derivativeOf = carried?.derivativeOf ?? new Map<Id, { lambda: Id; stand: Map<Id, Id> }>();
  // The closure types it is asked of, and the code of the derivatives
  // made (which carry none: no derivative of one is asked, carried-
  // derivatives.ts made sure).
  const derivedKeys = new Set<string>(), derivedCode = new Set<number>();
  const plainKey = (t: FType) => t.key.replace(/[!*]+$/, "");
  // The type of a derivative of a closure of t: what the `derivative`
  // calls asked of t's closures give, one type for all of them, so a
  // closure's maker has one type whatever its lambda (WebAssembly's and
  // C's call through it).
  const derivedAs = new Map<string, FType>();
  function derivativeType(t: FType): FType {
    const k = plainKey(t);
    if (!derivedAs.has(k)) {
      const ts = new Set<string>();
      let out: FType | undefined;
      for (const c of carried?.calls ?? []) {
        const at = stype(zonk((code.nodes[c] as Call).args[0])), r = stype(zonk(c));
        if (at && isFn(at) && plainKey(at) === k && r && isFn(r)) { out ??= r; ts.add(r.key); }
      }
      if (!out || ts.size > 1) throw new Uncarried();
      derivedAs.set(k, out);
    }
    return derivedAs.get(k)!;
  }
  // Each step above changes no answer, so what ended as given still ends.
  info = endsAsBefore(asGiven, info);
  // A generic definition (the vectors module's plus, for any record of
  // Float64s) is lowered once per set of types it's called at, the way a
  // C++ template or a Rust generic is: `at` is what its type variables
  // stand for in the one being lowered, and what its effect rows do (keep
  // with a test that may have no answer is a search itself).
  let at: At = new Map();
  const put = (t: Type, m: At): Type => {
    if (t.t === "var") { const x = m.get(t.v); return x && "t" in x ? x : t; }
    if (t.t === "con") return { ...t, args: t.args.map((a) => put(a, m)) };
    const x = t.eff.tail === null ? undefined : m.get(t.eff.tail);
    // An effect's own types (Send a, L421) kept, and put in as a type's.
    const xa = x && "effs" in x ? x.args : undefined, args0 = t.eff.args || xa ? { ...xa, ...t.eff.args } : undefined;
    const args = args0 && Object.fromEntries(Object.entries(args0).map(([e, ts]) => [e, ts.map((a) => put(a, m))]));
    const eff = x && "effs" in x ? { effs: [...new Set([...t.eff.effs, ...x.effs])].sort(), tail: x.tail, ...(args ? { args } : {}) } : args ? { ...t.eff, args } : t.eff;
    return { ...t, params: t.params.map((p) => put(p, m)), ret: put(t.ret, m), eff };
  };
  const zonk = (id: Id): Type => put(info.subst.zonk(info.typeOf.get(id) ?? { t: "var", v: -1 }), at);
  // Whether working out an expression may do more than compute one value:
  // a call in it, outside its lambdas, whose type has an effect. One the
  // checker dropped counts too: `t > 0 and x / t` is answered because the
  // division is worked out only where t > 0 (L259).
  const acting = new Map<Id, boolean>();
  const PARTIAL = new Set<Id>([B.div, B.sqrt, B.log, B.pow]);
  // A function argument whose type says it only computes (it may not
  // finish, as the definition it stands in for may not).
  // A lambda written there, by what its body does (pure-branches.ts, as a
  // shared map's function is read); a definition, by its type.
  const placeComputes = (id: Id): boolean => {
    const n = code.nodes[id];
    if (n?.kind === "lambda") { const own = ownEffects(code, info, n.body); return !!own && [...own].every((e) => e === DIVERGE); }
    if (n?.kind !== "ref" || code.nodes[n.target]?.kind !== "def") return false;
    const t = info.subst.resolve(info.typeOf.get(n.target) ?? { t: "var", v: -1 });
    if (t.t !== "fn") return false;
    const row = info.subst.resolveRow(t.eff);
    return row.tail === null && row.effs.every((e) => e === DIVERGE);
  };
  // A definition whose own type has an effect the call's type may have
  // dropped (the implementation Division's divide became at a fraction).
  const dropped = (def: Id): boolean => {
    const t = info.typeOf.get(def), ft = t && info.subst.resolve(t);
    return ft?.t === "fn" && info.subst.resolveRow(ft.eff).effs.some((e) => e !== DIVERGE);
  };
  const mayAct = (id: Id): boolean => {
    let r = acting.get(id);
    if (r !== undefined) return r;
    const n = code.nodes[id];
    if (!n || n.kind === "lambda" || n.kind === "lit" || n.kind === "ref") r = false;
    else if (isUse(n)) r = true;
    else if (isCall(n)) {
      const t = info.typeOf.get(n.fn), ft = t && info.subst.resolve(t);
      // A partial builtin (x / 0) may have no answer, though its type at the
      // call says none where it was made from a generic definition the
      // checker saw guarded (Division's divide at a Float64, L299k). So
      // may any call the checker drops the Choice of by its inputs' signs
      // (signs.ts PARTIAL): Division's divide at a fraction has no answer
      // by 0, where `d > 0 and 1 / d > 1` reads as only computing.
      const head = code.nodes[n.fn];
      r = !ft || ft.t !== "fn" || info.subst.resolveRow(ft.eff).effs.length > 0 || (head?.kind === "ref" && (PARTIAL.has(head.target) || !!GUARDED[head.target] || dropped(head.target))) || [n.fn, ...n.args].some(mayAct);
    } else if (n.kind === "match") r = !!n.name || mayAct(n.scrutinee) || n.arms.some((a) => mayAct((code.nodes[a] as NodeOf<"arm">).body)) || (!!n.otherwise && mayAct(n.otherwise));
    else r = true;
    acting.set(id, r);
    return r;
  };
  // Or stop the program, which no type says (can-stop.ts, I3023), or have
  // no answer where the first half is what says it has one: `z = 0 or
  // first(six over(z), else …) = 1`, whose calls the checker marks answered.
  // (Nothing stops a shader: an overflow there is an infinity.)
  const onGpu = !!opts.shader && !opts.data;
  let stopping: ((inside: readonly Node[]) => boolean) | undefined;
  const mayStop = (id: Id): boolean => { const xs = subtree(code, id); return xs.some((x) => info.answered?.has(x)) || (stopping ??= stops(code, info))(xs.map((x) => code.nodes[x])); };
  // A divide the checker calls answered whose divisor may still be 0 once
  // rounded: 1 / (x · x) where x isn't 0 but x · x is too small (I2038).
  let rounding: ReturnType<typeof signAnalysis> | undefined;
  const mayRound = (id: Id): boolean => !(rounding ??= signAnalysis(code, true)).answered(id);
  const atNow = () => at;
  const nm = (id: Id) => names[id] ?? id;
  const records = new Map<string, RType>();
  // The type each record or data type was made from, for an implementation
  // with type parameters (L219) made at it (implementedAt).
  const sources = new Map<string, Type>();
  const datas = new Map<string, DType>();
  const fns = new Map<string, FType>();
  const arrays = new Map<string, AType>();
  const tables = new Map<string, TType>();
  const shapes: Shape[] = [];
  // Effects whose operations all never return (Abort's shape, LANGUAGE.md
  // "Effects you define"), by their operations: each compiles as Abort does
  // (C34), with status 2 + its number here (Abort's 0, the rest from 1)
  // and what it was given in the reason: Abort's reason, or the operation
  // as a value of the effect's own type (`escapes`, from 1).
  const opOf = new Map<Id, Id>();
  // The definitions, in their order, from the nodes' kept index (model.ts
  // nodesOfKindIn): each scan of all 50,000 nodes here was 5 ms a compile.
  const allDefs = nodesOfKindIn(code.nodes, "def") as NodeOf<"def">[];
  for (const n of allDefs) {
    if (n.kind !== "def" || !n.body) continue;
    const td = code.nodes[n.body];
    if (td?.kind === "typedef" && td.effect && td.variants.every((v: Id) => { const x = code.nodes[v] as NodeOf<"variant">; return !x.returns && !x.later; })) td.variants.forEach((v: Id) => opOf.set(v, n.id));
  }
  // A program's own effects whose operations all return (C137, step 2 of
  // PROGRAM-EFFECTS-2026-11-03.md), for JavaScript from the core IR: a
  // handler of one, which fusion (handlers.ts) couldn't write into the
  // code it handles (Pig's `written into`, whose case writes a cell),
  // pushes its cases, and a perform calls the nearest (core-rt.ts
  // `perform:`), as the evaluator finds the nearest handler. Every case
  // answers in tail position here, since the operation's answer is the
  // case's value.
  // Console, Files and Network are declared in std too, without the
  // prefix (L55): one is the program's own only where the program has a
  // case for one of its operations; otherwise a perform of one by name
  // (board's `file exists`) is the builtin that performs it, the world's
  // (C137d19).
  const arms = new Set(nodesOfKindIn(code.nodes, "arm").flatMap((n) => (n.kind === "arm" && n.variant ? [n.variant] : [])));
  // The library's own effects that no world answers (State: `with state`
  // handles it, I504) are the program's where its reached code handles
  // them, as one written in the program is.
  // Send and Receive likewise (piped's, L421).
  const libraryOwn = (n: NodeOf<"def">) => ["std.state", "std.send", "std.receive"].includes(n.id) && (code.nodes[n.body!] as NodeOf<"typedef"> | undefined)?.variants?.some((v) => arms.has(v));
  const notOwn = (n: NodeOf<"def">, td: NodeOf<"typedef">) => (n.id.startsWith("std.") && !libraryOwn(n)) || (BUILTIN_EFFECTS.includes(n.id) && !td.variants.some((v) => arms.has(v)));
  const builtinOf = new Map(Object.entries(OP_OF_BUILTIN).map(([b, v]) => [v, b]));
  const tailOps = new Map<Id, Id>(), answeredLater = new Set(laterOpsOf(code));
  // State held in a cell (I583b, opts.stateCells): with state's operations
  // answered at once from a record on the handler stack, so a search that
  // gets and puts the state needs no rest kept. Only where with state
  // would otherwise be refused (lowerWith): the cell keeps no state per
  // choice, which is the evaluator's State when the handler is outside
  // every search (one value threaded through the choices in order).
  if (opts.stateCells) Object.values(STATE_OPS).forEach((v) => answeredLater.delete(v));
  // An effect whose cases answer at once but use one answered later
  // (yield's case putting state, with state outside): its performs need
  // the rest of the code after them, so its operations are answered
  // later here too, each such case answering at once (I577).
  // Those kept answered at once, around a body of several answers: their
  // case can't go on by the rest (refused, I577).
  const usesLater = new Set<Id>();
  {
    const effectOf = (v: Id) => info.owner.get(v);
    const laterEffects = () => new Set([...answeredLater].flatMap((v) => effectOf(v) ?? []));
    for (let grew = true; grew; ) {
      grew = false;
      const later = laterEffects();
      for (const a of nodesOfKindIn(code.nodes, "arm")) {
        if (a.kind !== "arm" || !a.variant || answeredLater.has(a.variant)) continue;
        const e = effectOf(a.variant), td = e ? code.nodes[(code.nodes[e] as NodeOf<"def">).body!] : undefined;
        if (!e || e.startsWith("std.") || td?.kind !== "typedef" || !td.effect || !td.variants.every((v: Id) => (code.nodes[v] as NodeOf<"variant">).returns)) continue;
        const own = ownEffects(code, info, a.body);
        if (!own || ![...own].some((x) => x !== e && later.has(x))) continue;
        // Not around a body of several answers, whose rest would be
        // resumed more than once (the checker refuses that of a case
        // that takes the rest).
        const handled = nodesOfKindIn(code.nodes, "match").filter((m) => m.kind === "match" && m.arms.some((x) => (code.nodes[x] as NodeOf<"arm">)?.variant === a.variant));
        if (handled.some((m) => { const b = ownEffects(code, info, (m as NodeOf<"match">).scrutinee); return !b || b.has(CHOICE); })) { usesLater.add(e!); continue; }
        td.variants.forEach((v: Id) => answeredLater.add(v));
        grew = true;
      }
    }
  }
  // Without `host`, only the effects `hosted` names (C's hosts/c.c).
  // And the file `with open file` keeps open (L213c3), the library's.
  // With `handlers` (C, L213c4), the program's own too, on C's stack.
  for (const n of opts.host || opts.handlers ? allDefs : [...opts.hosted ?? []].flatMap((e) => code.nodes[e] ?? [])) {
    if (n.kind !== "def" || !n.body || (n.id.startsWith("std.") ? !((opts.host || opts.handlers) && (n.id === OPEN_FILE || libraryOwn(n))) : code.nodes[n.body]?.kind === "typedef" && notOwn(n, code.nodes[n.body] as NodeOf<"typedef">))) continue;
    const td = code.nodes[n.body];
    if (td?.kind === "typedef" && td.effect && td.variants.length && td.variants.every((v: Id) => { const x = code.nodes[v] as NodeOf<"variant">; return x.returns && !answeredLater.has(v); })) td.variants.forEach((v: Id) => tailOps.set(v, n.id));
  }
  // Random too, where the program handles it (Pig's `recorded into`): a
  // draw no handler of the program's answers is the world's, as before.
  // Not with `seeded` as well, whose draws aren't on that stack.
  const handlesRandom = (!!opts.host || !!opts.handlers) && nodesOfKindIn(code.nodes, "arm").some((n) => n.kind === "arm" && n.variant === RANDOM_OP);
  if (handlesRandom) tailOps.set(RANDOM_OP, RANDOM);
  // The person's settings too (L214b2), where the program answers them: an
  // ask no handler of the program's answers is the world's.
  if (opts.host && nodesOfKindIn(code.nodes, "arm").some((n) => n.kind === "arm" && (n.variant === MY_LOCALE_OP || n.variant === MY_ZONE_OP || n.variant === MY_LATENCY_OP))) { tailOps.set(MY_LOCALE_OP, SETTINGS); tailOps.set(MY_ZONE_OP, SETTINGS); tailOps.set(MY_LATENCY_OP, SETTINGS); }
  // Check too, where the program handles it (T7e2: `ters test --compiled`
  // runs a test under a handler of its expects).
  if (opts.host && nodesOfKind(code, "arm").some((n) => n.variant === CHECK_OP)) tailOps.set(CHECK_OP, CHECK);
  // A program's own effect whose operations are answered later (step 3:
  // tumble's Animate, ANSWERED-LATER.md): its case is given the rest, so
  // the performer runs in continuation passing (several_), and a perform
  // hands the case the rest it was given (core-rt.ts `perform:`).
  const laterOps = new Map<Id, Id>();
  // A program's own handlers that answer later, by continuation passing
  // (`passing`, C325) on every target.
  // Without a host (WebAssembly and C, C412), where together or race
  // is called: an await may park the rest of its branch.
  const callsTo = (...ts: (Id | undefined)[]) => nodesOfKind(code, "call").some((c) => { const r = code.nodes[c.fn]; return r?.kind === "ref" && ts.includes((r as NodeOf<"ref">).target); });
  // simulated(seed, action) there (C413): its world a frame on the handler
  // stack, which now, wait and await read and move while it's on.
  // Compiled JavaScript takes WebAssembly's scheduler too (effects step
  // 4c1, oneSchedulerOn).
  const oneScheduler = !!opts.handlers && !!opts.host;
  const simulating = !!opts.handlers && (!opts.host || oneScheduler) && callsTo(SIMULATED);
  const branching = !!opts.handlers && (!opts.host || oneScheduler) && (simulating || callsTo(TOGETHER, RACE));
  // The program lowered as WebAssembly's is (handlers on a stack, a
  // later case given the rest), compiled JavaScript too where it takes
  // that scheduler.
  const wasmish = !opts.host || branching;
  // The first ready of some tickets as functions of their own, per list type (WebAssembly, L57).
  const readyMade = new Map<string, { at: number; first: number; soonest: number; which: number }>();
  const passing = !!opts.host || !!opts.handlers;
  let parallel: Set<Id> | undefined, inPlace: Set<Id> | undefined, parallelList: Map<Id, ListJob> | undefined, foldsShared: Set<Id> | undefined, counts: Map<Id, "count" | "all" | "first"> | undefined;
  const countsShared = () => (counts ??= parallelCounts(code, info));
  // Searches whose closure was made and has one answer or none, each with
  // its type (attempt).
  const oneAnswer = new Set<string>();
  // In C (C203), a count's, an all's or a first's search split.
  const splitsC = () => countsShared().size > 0;
  const splitting = new Set<Id>();
  // A call's inputs already worked out, as locals (a map that may be shared, C42).
  const given = new Map<Id, SExpr[]>();
  let mapSites = 0;
  // A page's map or keep on its workers (C61 c′): its site and the node of
  // its function, which the GPU may run too (C61 d′, gpu-maps.ts).
  const awayMaps: { site: number; fn: Id; how: string; caps: Id[]; params?: Id[]; hows?: string[] }[] = [];
  const drawSites: DrawSite[] = [];
  // A command-line program's work shared out on worker threads where it
  // is worth it (C42, C43): its site, the node it is about (a map's
  // function, a fold's item arm, a search) and how; the program's choices
  // list those its code kept (cli/choices.ts placeLines).
  const sharedSites: { site: number; at: Id; how: string }[] = [];
  // Each call of neighbours the grid may take (L280g), by its node: the
  // choices' way entries.
  const nearSites: { at: Id; by: "grid" | "k-d tree" }[] = [];
  // And C's: each call the threads run (c.ts `par:`), by the expression
  // itself, which the choices find in the code kept (cli/choices.ts).
  const threadSites: { e: SExpr; at: Id; how: string }[] = [];
  // One held on C's threads (L280h, `shareAlways`'s c) shares from its
  // first items: its host says so, which c.ts tells the call.
  const onThreads = (e: SExpr, at: Id, how: string): SExpr => {
    const runs = onWorkers.cRuns.get(at);
    const held: SExpr = e.k === "rt" && e.host && (onWorkers.c.has(at) || runs) ? { ...e, host: { ...e.host, ...(onWorkers.c.has(at) ? { always: true as const } : {}), ...(runs ? { runs } : {}) } } : e;
    threadSites.push({ e: held, at, how });
    return held;
  };
  for (const n of opts.host || opts.handlers ? allDefs : []) {
    if (n.kind !== "def" || !n.body || (code.nodes[n.body]?.kind === "typedef" && notOwn(n, code.nodes[n.body] as NodeOf<"typedef">)) || (n.id.startsWith("std.") && !libraryOwn(n))) continue;
    const td = code.nodes[n.body];
    if (td?.kind === "typedef" && td.effect && td.variants.length && td.variants.every((v: Id) => { const x = code.nodes[v] as NodeOf<"variant">; return x.returns && answeredLater.has(v); })) td.variants.forEach((v: Id) => laterOps.set(v, n.id));
  }
  // std's Await where the program handles it (start branch, under
  // together, race and within, C180): an await or a timer no handler of
  // the program's answers is the world's (core-rt.ts `perform:`).
  // Wait and Time too (the simulated clock's, C180): a case that answers
  // at once may await, so the performer goes on by the rest.
  const handledHere = (v: Id) => opts.host && !branching && nodesOfKind(code, "arm").some((n) => n.variant === v);
  if (handledHere(AWAIT_OP) || handledHere(START_TIMER_OP)) { laterOps.set(AWAIT_OP, AWAIT); laterOps.set(START_TIMER_OP, AWAIT); }
  if (handledHere(WAIT_OP)) laterOps.set(WAIT_OP, WAIT);
  if (handledHere(NOW_OP)) laterOps.set(NOW_OP, TIME);
  const laterEffs = new Set(laterOps.values());
  // Answered later and not lowered around several answers (I583): on
  // WebAssembly every such effect; on JavaScript one whose case keeps
  // the rest to run after it answers (with state's `(s) => rest(s)(s)`),
  // since the search's next choice isn't in the rest it keeps.
  const keepsRest = (e: Id): boolean => (nodesOfKindIn(code.nodes, "arm") as NodeOf<"arm">[]).some((a) => {
    if (info.owner.get(a.variant) !== e || a.binds.length <= (code.nodes[a.variant] as NodeOf<"variant">).fields.length) return false;
    // Unless every way through the case ends by calling it. Kept in a
    // function or in data, called with more to do after it, or dropped, the
    // search around it isn't in it (I2098: a case that drops its rest inside
    // `all` gave a wrong answer, and one that adds to what it gives crashed).
    const rest = a.binds[a.binds.length - 1];
    const named = (x: Id) => subtree(code, x).some((y) => { const r = code.nodes[y]; return r?.kind === "ref" && r.target === rest; });
    const last = (x: Id): boolean => {
      const n = code.nodes[x];
      if (isCall(n)) {
        const fn = code.nodes[n.fn];
        if (n.args.some(named)) return false;
        return fn?.kind === "lambda" ? last(fn.body) : fn?.kind === "ref" && fn.target === rest;
      }
      return n?.kind === "match" && !named(n.scrutinee) && n.otherwise === null && n.arms.every((y) => last((code.nodes[y] as NodeOf<"arm">).body));
    };
    return !last(a.body);
  });
  // The world's waits on JavaScript go on by a resumed run there (C181,
  // handledThen), not by a rest a case keeps (I587).
  // Or one whose case answers at once but performs such an effect (I577's,
  // Emit's case putting state, with state outside): that perform's rest
  // is the search's too (I821).
  const keepsRestIn = (e: Id, seen = new Set<Id>()): boolean => keepsRest(e) || (!seen.has(e) && (seen.add(e), (nodesOfKindIn(code.nodes, "arm") as NodeOf<"arm">[]).some((a) => {
    if (info.owner.get(a.variant) !== e) return false;
    const own = ownEffects(code, info, a.body);
    return !!own && [...own].some((x) => x !== e && laterEffs.has(x) && x !== AWAIT && x !== WAIT && x !== TIME && keepsRestIn(x, seen));
  })));
  const notAroundSeveral = (e: Id) => laterEffs.has(e) && (!opts.host || (keepsRestIn(e) && e !== AWAIT && e !== WAIT && e !== TIME));
  // A handler of one around an action whose choices go out past it: C's
  // fiber runs the action once, not by a rest it's given (I584).
  const notHandledAroundSeveral = (e: Id) => laterEffs.has(e) && notAroundSeveral(e);
  // The effect a call's function handles around an action it's given
  // that has several answers: one its input's row has and its own hasn't.
  const aroundSeveral = (n: Call): Id | undefined => {
    const fn = code.nodes[n.fn], declared = fn?.kind === "ref" ? info.schemes.get(fn.target)?.type : undefined;
    const t = declared && info.subst.zonk(declared);
    if (t?.t !== "fn") return undefined;
    const own = info.subst.resolveRow(t.eff).effs;
    for (const [j, p] of t.params.entries()) {
      const a = code.nodes[n.args[j]];
      if (p.t !== "fn" || a?.kind !== "lambda") continue;
      const e = info.subst.resolveRow(p.eff).effs.find((x) => notHandledAroundSeveral(x) && !own.includes(x));
      if (e && ownEffects(code, info, a.body)?.has(CHOICE)) return e;
      // A program's own handler of the world's waits (simulated's) around
      // a search that waits, on JavaScript: refused as State is (I587).
      if (!opts.host) continue;
      const w = info.subst.resolveRow(p.eff).effs.find((x) => (x === AWAIT || x === WAIT || x === TIME) && laterEffs.has(x) && keepsRest(x) && !own.includes(x));
      if (w && subtree(code, a.body).some((x) => {
        const c = code.nodes[x], g = c && isCall(c) ? code.nodes[c.fn] : undefined;
        if (!c || !isCall(c) || g?.kind !== "ref" || ![S.first, S.optional, S.all, S.count].includes(g.target) || !c.args.length) return false;
        const st = zonk(c.args[0]);
        return st.t === "fn" && info.subst.resolveRow(st.eff).effs.includes(w);
      })) return w;
    }
    return undefined;
  };
  const tailEffs = new Set([...tailOps.values(), ...laterEffs]);
  // The program's own effects C keeps on its handler stack (L213c4): not
  // a host's.
  const tailOwn = new Set(opts.handlers ? [...tailOps.values()].filter((e) => !opts.hosted?.has(e)) : []);
  // Where every state is in a cell and no rest is taken past one
  // (state-cells.ts), the nearest handler of State is the last with state
  // begun and not ended: JavaScript keeps its cell in one variable (I1612).
  const stateHere = !!opts.stateHere && !!opts.host && !tailOwn.has(STATE);
  let drawn = false;
  // Every effect's operations, for refusing what isn't lowered yet.
  const effectOps = new Set(allDefs.flatMap((n) => {
    const td = n.kind === "def" && n.body ? code.nodes[n.body] : null;
    return td?.kind === "typedef" && td.effect ? td.variants : [];
  }));
  const escaping = (e: Id) => e === ABORT || [...opOf.values()].includes(e);
  const escapes: Id[] = [];
  const escapeOf = (e: Id): number => (e === ABORT ? 0 : (escapes.includes(e) || escapes.push(e), escapes.indexOf(e) + 1));
  // What a partial function (`data`) may do besides answer: have no answer,
  // not finish (running out of a budget), or abort; and the world's effects.
  // The program's own effects a case of which may fail (one that aborts,
  // I459): the case runs where the operation is performed, so a function
  // that performs one may fail there too, as if it aborted itself. A case
  // that performs another such effect may fail as well.
  const failingOwn = new Set<Id>();
  const failingArms = (nodesOfKindIn(code.nodes, "arm") as NodeOf<"arm">[]).filter((a) => a.variant && tailOwn.has(tailOps.get(a.variant)!));
  for (let more = failingArms.length > 0; more;) {
    more = false;
    for (const a of failingArms) {
      const e = tailOps.get(a.variant!)!;
      if (failingOwn.has(e)) continue;
      const fails = subtree(code, a.body).some((id) => {
        const c = code.nodes[id];
        if (!c || !isCall(c)) return false;
        const t = info.typeOf.get(c.fn), z = t && info.subst.zonk(t);
        return z?.t === "fn" && info.subst.resolveRow(z.eff).effs.some((x) => x === CHOICE || escaping(x) || failingOwn.has(x));
      });
      if (fails) { failingOwn.add(e); more = true; }
    }
  }
  // The program's own effects a case of which may wait (WAIT, AWAIT, an
  // operation answered later, or another such effect): elsewhere a case's
  // closure is taken to wait wherever its type is a several one (I485).
  const waitingOwn = new Set<Id>();
  for (let more = failingArms.length > 0; more;) {
    more = false;
    for (const a of failingArms) {
      const e = tailOps.get(a.variant!)!;
      if (waitingOwn.has(e)) continue;
      const waitsHere = subtree(code, a.body).some((id) => {
        const c = code.nodes[id];
        if (!c || !isCall(c)) return false;
        const t = info.typeOf.get(c.fn), z = t && info.subst.zonk(t);
        return z?.t === "fn" && info.subst.resolveRow(z.eff).effs.some((x) => x === WAIT || x === AWAIT || laterEffs.has(x) || waitingOwn.has(x));
      });
      if (waitsHere) { waitingOwn.add(e); more = true; }
    }
  }
  const partialEff = (e: Id) => e === CHOICE || e === DIVERGE || escaping(e) || failingOwn.has(e) || (!!opts.cells && !opts.host && (e === VIEW_ROW || e === HANDLER_ROW || e === SOUND_ROW));
  // Random under a `seeded` (C106), or drawn from the world (C136).
  const allowedEff = (e: Id) => partialEff(e) || e === CONSOLE || e === FILES || (!!opts.data && e === RANDOM) || (!!opts.host && (PAGE_EFFECTS.has(e) || tailEffs.has(e) || e === KEPT_FILES)) || (!!opts.releases && e === LOG_EFFECT) || (!!opts.cells && (e === CELLS || e === UPDATE || PAGE_EFFECTS.has(e))) || (!!opts.handlers && (tailOwn.has(e) || e === KEPT_FILES || e === ENVIRONMENT || (!opts.host && (e === WAIT || e === AWAIT || e === TIME || laterEffs.has(e)))));
  // Some root draws a number nobody seeds (C136): the world seeds
  // Random's generator then, at the first draw.
  const worldRandom = !!opts.data && roots.some((r) => {
    const raw = info.typeOf.get(r) && info.subst.zonk(info.typeOf.get(r)!);
    return raw?.t === "fn" && info.subst.resolveRow(raw.eff).effs.includes(RANDOM);
  });
  const OTHER = opts.data ? "something other than Float64, Bool or data of them" : opts.records ? "something other than Float64, Bool or a record of them" : "something other than Float64 or Bool";

  // The profile's type for t, or null if t isn't in it.
  // The type variables of the root being lowered, which its callers give.
  let rootVars = new Set<number>();
  const unconstrained = (x: Type) => x.t === "var" && !rootVars.has(x.v);
  const freeInside = (x: Type): boolean => unconstrained(x) || (x.t === "con" && x.args.some(freeInside)) || (x.t === "fn" && (x.params.some(freeInside) || freeInside(x.ret)));
  const freed = (x: Type): Type => (unconstrained(x) ? { t: "con", id: NUMBER, args: [] } : x.t === "con" && x.args.some(freeInside) ? { ...x, args: x.args.map(freed) } : x.t === "fn" && freeInside(x) ? { ...x, params: x.params.map(freed), ret: freed(x.ret) } : x);
  // The places of a type's parameters that are rows its fields' functions
  // perform (L149: Steps of E's `e`), by its definition.
  const rowParamsMemo = new Map<Id, Set<number>>();
  function rowParams(id: Id): Set<number> {
    let out = rowParamsMemo.get(id);
    if (out) return out;
    out = new Set<number>();
    const td = code.nodes[(code.nodes[id] as NodeOf<"def"> | undefined)?.body ?? ""];
    if (td?.kind === "typedef") {
      const walk = (tid: Id) => {
        const n = code.nodes[tid];
        if (n?.kind === "tfun") { (n.effects ?? []).forEach((x) => { const j = td.params.indexOf(x); if (j >= 0) out!.add(j); }); n.params.forEach(walk); walk(n.result); }
        else if (n?.kind === "tref") n.args.forEach(walk);
      };
      for (const v of td.variants) for (const f of (code.nodes[v] as NodeOf<"variant">).fields) walk((code.nodes[f] as NodeOf<"field">).type);
    }
    rowParamsMemo.set(id, out);
    return out;
  }
  function stype(t: Type, inside: Id[] = []): LType | null {
    if (t.t === "fn" && closures) {
      // A function that may not finish, have no answer or abort is fine
      // here (a partial one, giving a status); one with other effects isn't yet.
      const effs = info.subst.resolveRow(t.eff).effs;
      if (effs.some((e) => !allowedEff(e))) return null;
      const free = (x: Type): Type => (unconstrained(x) ? { t: "con", id: NUMBER, args: [] } : x);
      const params = t.params.map((p) => stype(free(p), inside)), result = stype(free(t.ret), inside);
      if (params.some((p) => !p) || !result) return null;
      const partial = effs.some(partialEff);
      const key = `fn(${(params as LType[]).map(keyOf).join(",")})>${keyOf(result)}${partial ? "!" : ""}`;
      // A type that may wait is one only once a closure of it does (a page
      // handler's row says Wait whether it waits or not, and so do the
      // functions its row reaches): its closures' code asks (NeedsSeveral).
      // Where branches park (WebAssembly's together, race and simulated), a
      // closure whose row says no Wait may still take the rest: one calling
      // simulated, whose world answers the waits inside (I753).
      // A function given a handler's operation that takes the rest (the
      // operation passed to it, as a handler passing, I1404: warn handled
      // by with state's change, called in a map's function) takes it too
      // once a closure of it calls one, though its row says no wait.
      const takesRest = (ps: LType[]) => ps.some((p) => typeof p === "object" && "params" in p && !!(p as FType).several && !!(p as FType).waits);
      const chooses = effs.includes(CHOICE) && severalTypes.has(key), waits = passing && (branching || effs.includes(WAIT) || effs.includes(AWAIT) || effs.some((e) => laterEffs.has(e)) || takesRest(params as LType[])) && severalTypes.has(key);
      if (chooses || waits) {
        const sk = `${key}*`;
        if (!fns.has(sk)) fns.set(sk, { key: sk, params: [...params as LType[], kOf(result)], result: "i32", partial: true, several: true, answer: result, ...(chooses ? { chooses } : {}), ...(waits ? { waits } : {}) } as FType);
        return fns.get(sk)!;
      }
      if (!fns.has(key)) fns.set(key, { key, params: params as LType[], result, ...(partial ? { partial } : {}) });
      return fns.get(key)!;
    }
    if (opts.data && unconstrained(t)) return "f64";
    if (t.t !== "con") return null;
    // A type an operation keeps its own (Await's `a`, pinned where a case
    // takes it): its values only pass through the case, as the host's
    // (start branch's tickets, C180).
    if (opts.host && t.id.startsWith("pin.any.")) return "host";
    // A part nothing constrains (the items of `[]` nobody adds to, what a
    // function given to map over it takes, C101): no value of it is ever
    // made, so any type holds it; Float64's.
    // A root's own type variables stay what they are: its caller gives
    // values of them.
    // At any depth (List (Optional (List a)), sort's runs of nothing): the
    // type's key is made from its arguments as they are.
    if (opts.data && t.t === "con" && (t.id === TABLE || t.id === HASH_SET)) {
      // A key no put ever fixes (an empty map nothing is put in) is what
      // any type nothing makes is, a Float64, as its entries' keys are.
      const set = t.id === HASH_SET, free = !t.args[0] || unconstrained(t.args[0]);
      const k = free ? "f64" : stype(t.args[0], inside), value = set ? "i32" : t.args[1] && stype(freed(t.args[1]), inside);
      // A tuple or record of Ints and Texts too (C63k), as JavaScript's.
      // With `dataKeys` (C243, HASH-KEYS-2026-11-15.md), a Bool, or data
      // of any cases whose fields are (a List of Ints, a Set as written).
      const hashable = (x: LType | null, seen = new Set<string>()): boolean => x === "int" || x === "text" || (!!opts.dataKeys && x === "i32")
        || (!!x && isRecord(x) && !x.mutable && x.fields.length > 0 && x.fields.every((f) => hashable(f.t, seen)))
        || (!!opts.dataKeys && !!x && isData(x) && (seen.has(x.key) || (seen.add(x.key), x.cases.every((c) => c.fields.every((f) => hashable(f.t, seen))))));
      // A tuple whose part nothing fixes (C382: the Ints of `[3, -3]` a
      // tuple key holds, typed by nothing) holds it as a Float64, as
      // anywhere; the tables hash a Float64 part with its zero's sign gone.
      const parts = (x: Type): boolean => unconstrained(x) || (x.t === "con" && /^std\.tuple\d+$/.test(x.id) ? x.args.every(parts) : hashable(stype(x, inside)));
      const hashes = free || hashable(k) || parts(t.args[0]);
      if (!hashes || !value) return null;
      const key = `${t.id}<${typeof k === "string" ? k : (k as RType).key}${set ? "" : `,${show(freed(t.args[1]))}`}>`;
      if (tables.has(key)) return tables.get(key)!;
      const h: TType = { key, name: set ? "HashSet" : "Table", keyT: k as TType["keyT"], value, index: tables.size, entries: [], set };
      tables.set(key, h);
      return h;
    }
    if (opts.data && t.args.some(freeInside)) t = { ...t, args: t.args.map(freed) };
    if (t.id === NUMBER) return "f64";
    // A pass's target in a shader (G10b): the number of a texture the draw
    // samples (gpu-draws.ts), as a Float64.
    if (opts.shader && !opts.data && t.id === TARGET) return "f64";
    if (t.id === BOOL) return "i32";
    if (opts.data && t.id === INT) return "int";
    // Int held in 32 bits wherever Int isn't the heap's (C66c in shaders;
    // C163 in the plain profile: JavaScript, WebAssembly and C for pictures).
    if (!opts.data && t.id === INT) return "int32";
    if (opts.data && t.id === STRING) return "text";
    if (opts.data && t.id === REST_FLAG_T) return boxOf("i32");
    // A cell or a place in one (C137c8): the evaluator's value, opaque here.
    if (opts.host && (t.id === CELL || t.id === PATH_T)) return "host";
    // A cell in C (C199a, NATIVE-APPS.md): a box holding what gives its
    // value, a closure of nothing: one that gives what was written, or the
    // formula.
    if (opts.cells && t.id === CELL) { const a = t.args[0] && stype(t.args[0], inside); return a ? cellBox(a) : null; }
    // A List in a shader (G15a2, LIGHTS.md) is held as an Array: a shader
    // has no heap for its cells. One the shader is given (a draw's capture)
    // is the page's array; a fold reads it by position.
    if (opts.shader && !opts.data && t.id === LIST) return stype({ t: "con", id: ARRAY, args: t.args }, inside);
    if ((opts.data || opts.shader) && t.id === ARRAY) {
      const key = `${t.id}<${t.args.map(show).join(",")}>`;
      if (arrays.has(key)) return arrays.get(key)!;
      const item = t.args[0] && stype(t.args[0], inside);
      if (!item) return null;
      const a: AType = { key, name: "Array", item, index: arrays.size, list: null };
      arrays.set(key, a);
      return a;
    }
    if (!opts.records) return null;
    // A row a type takes (L149: the steps of an effect, their rests
    // performing it) is in its key: its functions' fields take the rest
    // where it holds an effect answered later (I1403: a pipe inside a
    // pipe, its producer's steps sending on to the outer one).
    const rows = rowParams(t.id);
    const rowOf = (a: Type, j: number) => (rows.has(j) && a.t === "fn" ? `{${[...info.subst.resolveRow(a.eff).effs].sort().join(",")}}` : "");
    const key = `${t.id}<${t.args.map((a, j) => show(a) + rowOf(a, j)).join(",")}>`;
    if (!sources.has(key)) sources.set(key, t);
    if (records.has(key)) return records.get(key)!;
    if (datas.has(key)) return datas.get(key)!;
    // A type inside itself at other arguments (List (List Tree)) is
    // another type; one that grows each level (non-regular) never ends.
    if (inside.filter((x) => x === t.id).length >= 8) return null;
    const td = code.nodes[(code.nodes[t.id] as NodeOf<"def"> | undefined)?.body ?? ""];
    if (td?.kind !== "typedef" || (td.effect && !(opts.data && escaping(t.id) && t.id !== ABORT))) return null;
    const self = (v: Id) => (code.nodes[v] as NodeOf<"variant">).fields.some((f) => mentions((code.nodes[f] as NodeOf<"field">).type, t.id));
    const many = td.variants.length !== 1 || self(td.variants[0]) || !!td.effect;
    if (many && !opts.data) return null;
    // The fields' types, with the type's parameters replaced by t's arguments.
    const args = new Map(td.params.map((p, i) => [p, t.args[i]] as const));
    const te = (tid: Id): Type | null => {
      const n = code.nodes[tid];
      // A field holding a function (C126), with the effects it names.
      if (n?.kind === "tfun") {
        const ps = n.params.map(te), ret = te(n.result);
        // The type's row parameter (L149) is the row its argument carries
        // (the steps of an effect's rests, L229c).
        const effs = (n.effects ?? []).flatMap((x) => { const a = args.get(x), r = a && info.subst.resolve(a); return r && r.t === "fn" ? info.subst.resolveRow(r.eff).effs : [x]; });
        return ps.every((x) => x) && ret ? { t: "fn", params: ps as Type[], ret, eff: { effs, tail: null } } : null;
      }
      if (n?.kind !== "tref") return null;
      if (args.has(n.target)) return args.get(n.target)!;
      const xs = n.args.map(te);
      return xs.every((x) => x) ? { t: "con", id: n.target, args: xs as Type[] } : null;
    };
    const fieldsOf = (v: Id): RType["fields"] | null => {
      const fields: RType["fields"] = [];
      for (const f of (code.nodes[v] as NodeOf<"variant">).fields) {
        const ft = te((code.nodes[f] as NodeOf<"field">).type);
        const lt = ft && stype(info.subst.zonk(ft), [...inside, t.id]);
        if (!lt) return null;
        fields.push({ name: nm(f), t: lt });
      }
      return fields;
    };
    if (many) {
      // Registered first, so a field of the type itself finds it.
      const d: DType = { key, name: nm(t.id), def: t.id, cases: [] };
      const had = new Set([...datas.keys(), ...records.keys()]);
      datas.set(key, d);
      for (const v of td.variants) {
        const fields = fieldsOf(v);
        if (!fields) {
          // Not in the profile, nor is anything made since that holds it.
          for (const k of [...datas.keys(), ...records.keys()]) if (!had.has(k)) { datas.delete(k); records.delete(k); }
          return null;
        }
        d.cases.push({ variant: v, name: nm(v), fields });
      }
      return d;
    }
    const fields = fieldsOf(td.variants[0]);
    if (!fields || (!fields.length && !opts.data)) return null;
    const r: RType = { key, name: nm(t.id), def: t.id, variant: td.variants[0], case: nm(td.variants[0]), fields };
    records.set(key, r);
    return r;
  }
  // Why t isn't in the profile, when records are: the first reason found.
  function whyNot(t: Type, inside: Id[] = []): string {
    if (t.t === "fn") {
      if (!closures) return "a function (that needs closures)";
      const bad = [...t.params, t.ret].find((p) => !stype(p, inside));
      return bad ? `a function of ${whyNot(bad, inside)}` : `a function with effects (${info.subst.resolveRow(t.eff).effs.filter((e) => e !== DIVERGE).map(nm).join(", ")})`;
    }
    if (t.t === "var") return "a value of any type";
    const td = code.nodes[(code.nodes[t.id] as NodeOf<"def"> | undefined)?.body ?? ""];
    if (td?.kind !== "typedef" || td.effect) return nm(t.id);
    if (opts.data) {
      const arg = t.args.find((a) => !stype(a));
      return arg ? `${nm(t.id)} of ${whyNot(arg, [...inside, t.id])}` : `${nm(t.id)}, which has a field that isn't a Float64, Bool or data of them`;
    }
    if (inside.includes(t.id)) return `${nm(t.id)}, which contains itself (that needs a heap)`;
    if (td.variants.length !== 1) return `${nm(t.id)}, which has ${td.variants.length} cases (only one-case records fit)`;
    if (!(code.nodes[td.variants[0]] as NodeOf<"variant">).fields.length) return `${nm(t.id)}, which holds nothing`;
    const ft = (code.nodes[td.variants[0]] as NodeOf<"variant">).fields.map((f) => code.nodes[(code.nodes[f] as NodeOf<"field">).type]);
    if (ft.some((n) => n?.kind === "tref" && (n.target === t.id || inside.includes(n.target)))) return `${nm(t.id)}, which contains itself (that needs a heap)`;
    return `${nm(t.id)}, which has a field that isn't a Float64, Bool or record`;
  }
  // Whether a type written in the program mentions `target`.
  // Through a function field too: a packed value's `later` gives the
  // packing type itself (L256, packs.ts), so the type is held as data.
  const mentions = (tid: Id, target: Id): boolean => {
    const n = code.nodes[tid];
    if (n?.kind === "tfun") return n.params.some((p) => mentions(p, target)) || mentions(n.result, target);
    return n?.kind === "tref" && (n.target === target || n.args.some((a) => mentions(a, target)));
  };
  const vars = (t: Type): number[] => (t.t === "var" ? [t.v] : t.t === "con" ? t.args.flatMap(vars) : [...t.params.flatMap(vars), ...vars(t.ret), ...(t.eff.tail === null ? [] : [t.eff.tail])]);
  const keyOf = (t: LType): string => (typeof t === "string" ? t : t.key);
  // A type's key; a function's says whether it may have no answer, as its
  // lowered type does (I152: a list of functions that choose and one of
  // functions that don't were one type, holding either).
  const show = (t: Type): string => (t.t === "con" ? `${t.id}<${t.args.map(show).join(",")}>` : t.t === "var" ? `?${t.v}` : `fn(${t.params.map(show).join(",")})>${show(t.ret)}${opts.data && info.subst.resolveRow(t.eff).effs.some(partialEff) ? "!" : ""}`);

  const funcs: SFunc[] = [];
  const index = new Map<Id, number>();
  // Relational solves written out (modeSolve).
  let modeAn: ReturnType<typeof analyzer> | null = null;
  // While a mode function is written, the nodes whose slots hold a value
  // are read from their locals (expr at the top), so a call whose inputs
  // are known runs forward as any call does.
  let pinned: ((id: Id) => SExpr | undefined) | null = null;
  // The calls of f given two calls of f (C61 e), and the one being lowered.
  let halves: Map<Id, [number, number]> | undefined, treeFolds: Map<Id, Set<Id>> | undefined;
  const halving = new Set<Id>();
  // A mode function giving all its answers (modeFn's `all`): the local
  // holding the answers found after the arm being written, in order.
  const collecting = new Map<SFunc, number>();
  // In a mode function, the slots that hold a function given as a
  // definition, and that definition (modeSolve's `fixed`).
  const fixedOf = new Map<SFunc, Map<Id, Id>>();
  // A mode function giving all its answers as relate.ts's stream (C195h):
  // the type of each answer, and, for a segment of a plan being written,
  // the goal it ends at (streamChain).
  const streaming = new Map<SFunc, Seg>();
  const modeOrder = (ps: string[]) => [...ps].sort((a, b) => (a === "out" ? 1 : b === "out" ? -1 : Number(a) - Number(b)));
  class ModeUnsupported extends Error {}
  const refused = new Map<Id, string>();
  const showns = shownImplementations(info), ordereds = implementationsOf(info, ORDERED);
  const inProgress = new Set<Id>();
  // Whether what's being lowered runs under a budget, so a call to
  // something that might not finish is allowed: inside a budget's body, or
  // inside a definition that itself may only be called under one.
  let underBudget = false;
  // Lowering inside a search's body in the plain profile (C166): there a
  // partial builtin with no answer raises the flag `first` and `count`
  // read, as in a shader, rather than stopping. What such a body calls is
  // lowered again for it (its key ends `|trying`), so the same definition
  // called outside any search still stops.
  let trying = false;
  // The function whose search's body, as written, is being lowered in the
  // plain profile or a shader (I5005): an operation with no answer right
  // there says so on the GPU too (noneThere).
  let searchIn: SFunc | null = null;
  const diverges = (t: Type | undefined) => !!t && t.t === "fn" && info.subst.resolveRow(t.eff).effs.includes(DIVERGE);
  // Whether the program has a `with fuel` of its own (the library has none).
  let hasFuel: boolean | undefined;
  const fueled = () => (hasFuel ??= code.defs.some((d) => !(d in LIBRARY.code.nodes) && subtree(code, d).some((x) => { const n = code.nodes[x]; return n?.kind === "ref" && n.target === S.fuel; })));

  // A definition's type as its lambda is written. A definition with results
  // (L128) has the type of its forward reading (polar from x and y to its
  // length and angle), while its lambda takes every port and gives the
  // condition on them, which is what a call given all its ports runs
  // (L128d2, infer.ts asPredicate): that is the function lowered here;
  // a use read another way goes through results.ts.
  function defType(def: Id): Type | undefined {
    const t = info.typeOf.get(def) && info.subst.zonk(info.typeOf.get(def)!);
    const d = code.nodes[def], lam = d?.kind === "def" && d.body ? code.nodes[d.body] : undefined;
    const ports = portsOf(code.nodes, def);
    if (t?.t !== "fn" || !ports?.condition || lam?.kind !== "lambda" || lam.params.length === t.params.length) return t;
    const rs = ports.results, ins = ports.inputs;
    const outs = rs.length === 1 ? [t.ret] : t.ret.t === "con" && t.ret.id === tupleType(rs.length) ? t.ret.args : null;
    if (!outs || ins.length !== t.params.length) return t;
    return { t: "fn", params: lam.params.map((p) => (rs.includes(p) ? outs[rs.indexOf(p)] : t.params[ins.indexOf(p)])), ret: { t: "con", id: BOOL, args: [] }, eff: t.eff };
  }

  // What the type variables and rows of target, which the call n calls,
  // are there.
  function typesAtCall(n: NodeOf<"call">, target: Id, id: Id = n.id): At {
    const types: At = new Map();
    const args = n.args ?? [];
    const ct = defType(target);
    // The function's own type at this call first: an open number an
    // effect takes there (piped's Send a, L421) made as arith.ts made it.
    if (ct?.t === "fn" && code.nodes[n.fn]?.kind === "ref") bindEffectTypes(ct, zonk(n.fn), types);
    if (ct?.t === "fn") { ct.params.forEach((p, j) => args[j] && bindVars(p, zonk(args[j]), types)); bindVars(ct.ret, zonk(id), types); }
    // An input's row names effects of the callee's own too (piped's
    // producer: Send a | e), so its rest, bound from that row, loses
    // one the rest also holds: the outer pipe's Send in a pipe inside
    // a pipe (I1403), both lowered as one copy with no Send. Such an
    // effect the callee's own row has here is put back.
    const here = code.nodes[n.fn]?.kind === "ref" ? zonk(n.fn) : undefined;
    // What the callee itself does may be a row no input names (`keep`'s, its
    // predicate's less the Choice it answers): an abort of the predicate's
    // is in the callee's own row here alone (I3026). That row has what the
    // call is among too, so only what an input given does is taken.
    if (ct?.t === "fn" && here?.t === "fn" && ct.params.some((p) => p.t === "fn")) {
      const does = (ts: Type[]) => new Set(ts.flatMap((p) => (p.t === "fn" ? info.subst.resolveRow(p.eff).effs : [])));
      const own = info.subst.resolveRow(here.eff), given = does(here.params), answered = does(ct.params);
      bindRow(ct.eff, { ...own, effs: own.effs.filter((e) => given.has(e) && !answered.has(e)), tail: null }, types);
    }
    if (ct?.t === "fn" && here?.t === "fn") restoreNamed(ct, here, types);
    return types;
  }

  // The function index for `def` at these types, lowering it (and what it
  // calls) first.
  function func(def: Id, types: At = new Map(), away = false): number {
    // A definition that names another (`twice = double`, I150) is that one,
    // at the types it has here.
    const named = code.nodes[def]?.kind === "def" && (code.nodes[def] as NodeOf<"def">).body ? code.nodes[(code.nodes[def] as NodeOf<"def">).body!] : undefined;
    if (named?.kind === "ref" && named.target !== def && code.nodes[named.target]?.kind === "def") {
      const here = defType(def), there = defType(named.target), at: At = new Map();
      if (here && there) bindVars(there, put(here, types), at);
      return func(named.target, at, away);
    }
    const raw = defType(def);
    const t = raw && put(raw, types);
    if (!opts.data && !underBudget && diverges(t)) throw new Refused(`calls ${nm(def)}, which ${MAY_NOT_FINISH}`);
    const used = raw ? [...new Set(vars(raw))].filter((v) => types.has(v)).sort((a, b) => a - b) : [];
    const bound = (x: Type | Row) => ("t" in x ? show(x) : `{${x.effs.join(",")}}`);
    const key = (used.length ? `${def}|${used.map((v) => `${v}=${bound(types.get(v)!)}`).join(",")}` : def) + (trying ? "|trying" : "") + (away ? "|away" : "");
    if (index.has(key)) return index.get(key)!;
    if (refused.has(key)) throw new Refused(`calls ${nm(def)}, which ${refused.get(key)}`);
    const d = code.nodes[def] as NodeOf<"def">;
    const lam = d?.body ? code.nodes[d.body] : null;
    const fail = (why: string): never => { refused.set(key, why); throw new Refused(`calls ${nm(def)}, which ${why}`); };
    // A constant (`data`, or in a shader any value that isn't a function:
    // an array, a Float64, a record, G9c): a function of no inputs,
    // computed where it's used.
    const constant = (!!opts.data || (!!opts.shader && !!t && t.t === "con")) && !!t && t.t !== "fn" && !!lam && !["lambda", "typedef", "builtin"].includes(lam.kind);
    if (!constant && (!t || t.t !== "fn" || lam?.kind !== "lambda")) fail("is not a function written in the program");
    const ft = (constant ? { t: "fn", params: [], ret: t, eff: null } : t) as Extract<Type, { t: "fn" }>;
    // A relation whose type is one of its readings (L130: polar read from
    // x and y to its length and angle) has fewer inputs in its type than its
    // lambda has ports: its body would read ports that aren't there (C146).
    if (!constant && lam?.kind === "lambda" && lam.params.length !== ft.params.length) fail(`is a relation whose type is one reading of it (${ft.params.length} of its ${lam.params.length} ports in), not lowered yet`);
    // An input that can be anything is one the body never looks at (∂f/∂x
    // of a function that has an input the slope doesn't depend on, say).
    // It's taken as a Float64, and calls must pass one.
    const free = new Set(vars(ft.ret));
    const params = ft.params.map((p) => (p.t === "var" && !free.has(p.v) ? "f64" : stype(p))), result = stype(ft.ret);
    // With `data`, a search with one answer or none (no `one of`, which
    // is refused where it's used) is a partial function, and so is one
    // that spends from a budget: running out is having no answer there,
    // which the nearest handler sees, as in the evaluator. So is one that
    // only calls such a function, where the program has a budget at all
    // (I4009): it had nowhere to pass that on to, and stopped the program.
    const all = constant ? [] : info.subst.resolveRow(ft.eff).effs;
    // A host's operation may fail, with its reason (L69b1, L69b2): a
    // function that performs one is partial, as one that aborts is.
    const partial = (!!opts.data && (all.includes(CHOICE) || all.some(escaping) || all.some((e) => failingOwn.has(e)) || all.some((e) => !!opts.hosted?.has(e)) || (!constant && (info.divergent.has(def) || (diverges(ft) && fueled()))))) || (!!opts.shader && all.includes(CHOICE));
    // Without `data` or `shader`, a Choice is let through: one from a
    // partial builtin (x / 0, the square root of a negative; L125b) is
    // lowered as its arithmetic, so no answer isn't seen here yet (L125c2,
    // L125c3); a Choice of the program's own (fail, one of) is refused
    // where it's used.
    const effs = all.filter((e) => !BUDGETED.includes(e) && !(partial && partialEff(e)) && !(opts.data && (e === CONSOLE || e === FILES || e === RANDOM)) && !(opts.host && (PAGE_EFFECTS.has(e) || tailEffs.has(e) || e === KEPT_FILES)) && !(opts.releases && e === LOG_EFFECT) && !(opts.cells && (e === CELLS || e === UPDATE || PAGE_EFFECTS.has(e))) && !(opts.handlers && (tailOwn.has(e) || e === KEPT_FILES || e === SETTINGS || (!opts.host && (e === WAIT || e === AWAIT || e === TIME || (laterEffs.has(e) && !roots.includes(def)))))) && !(opts.hosted?.has(e) && tailEffs.has(e)) && !(e === CHOICE && !opts.data && !opts.shader));
    // Its effects before its types, as profiles.ts tells them (I309): a
    // definition that prints is refused for that, which says more than
    // the Unit it gives.
    if (effs.length) fail(`has effects (${effs.map(nm).join(", ")})`);
    if (params.some((p) => !p) || !result) {
      const bad = [...ft.params, ft.ret][[...params, result].findIndex((x) => !x)];
      fail(opts.records ? `takes or gives ${whyNot(info.subst.zonk(bad))}` : `takes or gives ${OTHER}`);
    }
    const budgeted = !constant && !opts.data && diverges(ft);

    // Reserve the index now, so recursion finds it.
    const i = funcs.length;
    index.set(key, i);
    inProgress.add(def);
    const f: SFunc = { def, name: nm(def), params: params as LType[], result: result!, locals: [...params as LType[]], body: { k: "num", v: 0 }, spends: info.divergent.has(def), budgeted, ...(partial ? { partial } : {}), ...(constant ? { value: true as const } : {}) };
    if (partial && all.includes(CHOICE)) choosing.add(f);
    funcs.push(f);
    if (away) awayFuncs.add(f);
    const outer = underBudget, outerAt = at, shaped = shapes.length;
    try {
      const l = lam as NodeOf<"lambda">;
      const env = new Map(constant ? [] : l.params.map((p, j) => [p, j]));
      underBudget = budgeted;
      // The body's own type variables can differ from the definition's
      // (a library definition is a copy of its module's): what they are
      // here, from the body's type against the one being lowered.
      at = new Map(types);
      const bt = info.typeOf.get(d.body!) && info.subst.zonk(info.typeOf.get(d.body!)!);
      if (bt && t) bindVars(bt, t, at);
      // What a caller pinned is its own (a halves' calls, C61 e).
      const pinnedOuter = pinned;
      pinned = null;
      // The parts it was cut into (split-deep.ts), each at the types its
      // call gives it, and the innermost first, so that lowering one
      // doesn't lower the next inside it.
      const parts: { def: Id; types: At }[] = [], mine = at;
      if (!isPiece(def)) for (let part = { def, types: at }, i = 0; part; part = parts[i++]) {
        at = part.types;
        for (const c of pieceCalls(code, part.def)) parts.push({ def: c.piece, types: typesAtCall(c.call, c.piece) });
      }
      at = mine;
      for (const p of parts.reverse()) func(p.def, p.types);
      try { f.body = expr(constant ? d.body! : l.body, env, f, true); } finally { pinned = pinnedOuter; }
    } catch (e) {
      underBudget = outer;
      at = outerAt;
      // Undo: this definition and anything lowered after it.
      funcs.splice(i);
      shapes.splice(shaped);
      for (const [d2, j] of index) if (j >= i) index.delete(d2);
      // Closures' code with it (it was left behind, C137c22).
      for (const j of closureCode) if (j >= i) closureCode.delete(j);
      for (const j of passingCode) if (j >= i) passingCode.delete(j);
      inProgress.delete(def);
      if (e instanceof Refused) { refused.set(key, e.message); throw new Refused(`calls ${nm(def)}, which ${e.message}`); }
      throw e;
    }
    underBudget = outer;
    at = outerAt;
    inProgress.delete(def);
    return i;
  }

  function expr(id: Id, env: Map<Id, number>, f: SFunc, tail: boolean): SExpr {
    if (pinned) { const v = pinned(id); if (v) return v; }
    const was = here;
    here = { node: id, def: f.def };
    try { return exprAt(id, env, f, tail); } finally { here = was; }
  }
  function exprAt(id: Id, env: Map<Id, number>, f: SFunc, tail: boolean): SExpr {
    const n = code.nodes[id];
    switch (n.kind) {
      case "lit": {
        const t = stype(zonk(id));
        if (t === "int") return { k: "int", v: BigInt(n.value) };
        if (t === "int32") {
          const v = BigInt(n.value);
          if (v < -(2n ** 31n) || v >= 2n ** 31n) throw new Refused(`uses ${v}, which is past 32 bits (an Int in a shader is held in 32)`);
          return { k: "int", v };
        }
        if (t === "text" && typeof n.value === "string") return { k: "text", v: n.value };
        if (typeof n.value !== "number" || t !== "f64") throw new Refused(opts.data ? "uses a value that isn't a Float64, Int or Text" : "uses a value that isn't a Float64");
        return { k: "num", v: n.value };
      }
      case "ref": {
        if (n.target === TRUE || n.target === FALSE) return { k: "bool", v: n.target === TRUE };
        // Which binder a local holds, for the map (C143d): noted where it's read.
        if (env.has(n.target)) {
          const i = env.get(n.target)!, lt = f.locals[i];
          (f.binders ??= [])[i] = n.target;
          // A function that always answers, read where its use may have
          // none (I801: a field's function, its row widened where it is read).
          return isFn(lt) && !lt.partial ? widened({ k: "local", i }, lt, stype(zonk(id)), f.def, f.name) : { k: "local", i };
        }
        const later = inlined.get(n.target);
        if (later) return { ...later, tail };
        // A case with no fields (empty, nothing) written alone.
        if (opts.data && code.nodes[n.target]?.kind === "variant") return build(n.target, zonk(id), []);
        // A constant array in a shader (C66c), or a Float64, an Int or a
        // record a vertex function reads (G9c, flock's `eye distance`,
        // `still`): a function of no inputs.
        if (opts.shader && !opts.data && code.nodes[n.target]?.kind === "def") {
          const t = stype(zonk(id));
          if (t && !isFn(t)) return { k: "call", fn: func(n.target, new Map()), args: [], tail };
        }
        if (defunc && code.nodes[n.target]?.kind === "def") {
          const t = stype(zonk(id));
          if (t && isFn(t)) return named(n.target, id, t);
        }
        if (opts.data && code.nodes[n.target]?.kind === "def") {
          const t = stype(zonk(id));
          if (t && isFn(t)) return named(n.target, id, t);
          // A constant of a type with variables (empty map) is made at the
          // type it has here.
          const types: At = new Map(), ct = info.typeOf.get(n.target) && info.subst.zonk(info.typeOf.get(n.target)!);
          if (ct) bindVars(ct, zonk(id), types);
          return { k: "call", fn: func(n.target, types), args: [], tail };
        }
        if (opts.host && (STD_IMPL[n.target] || STD_MANY[n.target])) {
          const t = stype(zonk(id));
          if (t && isFn(t)) return builtinValue(n.target, t);
        }
        // A builtin that is a runtime function (show, text's concat),
        // given as a value where nothing hosts the evaluator's (C, WASI):
        // a closure calling it (converter's `quantity`, C195).
        if (opts.data && RT[n.target]) {
          const t = stype(zonk(id));
          if (t && isFn(t)) return runtimeValue(n.target, t);
        }
        // show of any value given as a value, `map(xs, show)` (I803): a
        // closure showing its input as show called on it does.
        if (opts.data && n.target === SHOW_ANY) {
          const t = stype(zonk(id));
          if (t && isFn(t) && t.params.length === 1 && t.result === "text" && !t.several) return showValue(t);
        }
        throw new Refused(`uses ${nm(n.target)} as a value (functions and data need a heap)`);
      }
      case "call": {
        if (isUse(n)) {
          if (!opts.host) return writtenSolve(n, env, f, tail);
          // JavaScript too (I238): where core-js.ts has no printed plan for
          // it, written out as WebAssembly and C have it, where it can be,
          // so the module ships no nodes and no solver for it; else the
          // evaluator's solve.
          if (!opts.printed?.(code, n.id)) try { return writtenSolve(n, env, f, tail); } catch (e) { if (!(e instanceof Refused)) throw e; }
          return solveUse(n, env, f, tail);
        }
        // A function given an action with several answers whose own
        // effect it handles around it (with state's State), answered later
        // (I583).
        const around = aroundSeveral(n);
        if (around) throw new Refused(`handles ${nm(around)} around several answers (not lowered yet, I583)`);
        // g(f(a), f(b)) in f's own body (C61 e): the two calls of f given to
        // the runtime, which may run them on other cores (branches-rt.ts
        // `both`), the first's answer back and the second's after it.
        if (opts.host && !halving.has(n.id) && !onMain.js.has(n.id) && (halves ??= parallelHalves(code, info)).has(n.id)) {
          const [j0, j1] = halves.get(n.id)!, c0 = code.nodes[n.args[j0]] as Call, c1 = code.nodes[n.args[j1]] as Call;
          const rt = stype(zonk(n.args[j0])), ps = c0.args.map((a) => stype(zonk(a)));
          if (rt && ps.every((p) => p)) {
            const fn = named((code.nodes[c0.fn] as NodeOf<"ref">).target, c0.fn, fnOf(ps as LType[], rt));
            const x0 = f.locals.push(rt) - 1, x1 = f.locals.push(rt) - 1, on = f.locals.push("i32") - 1;
            const both: SExpr = { k: "rt", fn: "both.pure", args: [fn, { k: "num", v: c0.args.length }, ...[...c0.args, ...c1.args].map((a) => expr(a, env, f, false)), { k: "rt", fn: "fuel.get", args: [] }] };
            // Most calls (below the leaves, on a worker) are the two calls
            // as written, the runtime only asked whether: both.on.
            const first = expr(n.args[j0], env, f, false), then = expr(n.args[j1], env, f, false);
            const was = pinned;
            pinned = (x) => (x === n.args[j0] ? local(x0) : x === n.args[j1] ? local(x1) : was?.(x));
            halving.add(n.id);
            let body: SExpr;
            try { body = expr(id, env, f, tail); } finally { pinned = was; halving.delete(n.id); }
            return { k: "let", i: on, value: { k: "rt", fn: "both.on", args: [] }, body: { k: "let", i: x0, value: { k: "if", cond: local(on), then: both, else: first, t: rt }, body: { k: "let", i: x1, value: { k: "if", cond: local(on), then: { k: "rt", fn: "both.second", args: [] }, else: then, t: rt }, body } } };
          }
        }
        // The same on C's threads (C61e3, c.ts `par:both`): the second
        // call given to another thread while this one makes the first.
        if (opts.threads && !halving.has(n.id) && !onMain.c.has(n.id) && (halves ??= parallelHalves(code, info)).has(n.id)) {
          const [j0, j1] = halves.get(n.id)!, rt = stype(zonk(n.args[j0]));
          const first = expr(n.args[j0], env, f, false), then = expr(n.args[j1], env, f, false);
          if (rt && first.k === "call" && then.k === "call" && first.fn === then.fn) {
            const x0 = f.locals.push(rt) - 1, x1 = f.locals.push(rt) - 1;
            const was = pinned;
            pinned = (x) => (x === n.args[j0] ? local(x0) : x === n.args[j1] ? local(x1) : was?.(x));
            halving.add(n.id);
            let body: SExpr;
            try { body = expr(id, env, f, tail); } finally { pinned = was; halving.delete(n.id); }
            return bothOnThreads(f, first.fn, first.args, then.args, rt, x0, x1, body, n.id);
          }
        }
        const head = code.nodes[n.fn];
        if (head.kind === "lambda") {
          // A let: each argument goes into a new local. Lets in a row are
          // taken in a loop (C340): one exprAt frame each ran a definition
          // of 110 lets out of stack.
          const lets: { i: number; value: SExpr }[] = [];
          let at: Call = n, inner = env;
          for (;;) {
            const lam = code.nodes[at.fn] as Extract<(typeof code.nodes)[string], { kind: "lambda" }>, given = inner;
            if (lam.params.length !== at.args.length) throw new Refused("applies a function to the wrong number of inputs");
            inner = new Map(inner);
            for (const [j, p] of lam.params.entries()) {
              const t = stype(zonk(p));
              if (!t) throw new Refused(`lets ${nm(p)} be ${OTHER}`);
              const value = expr(at.args[j], given, f, false);
              const i = f.locals.push(t) - 1;
              inner.set(p, i);
              lets.push({ i, value });
            }
            const next = code.nodes[lam.body];
            if (next.kind !== "call" || code.nodes[next.fn].kind !== "lambda" || isUse(next) || pinned?.(lam.body) || (opts.host && (halves ??= parallelHalves(code, info)).has(next.id))) break;
            at = next;
            here = { node: at.id, def: f.def };
          }
          return lets.reduceRight<SExpr>((body, l) => ({ k: "let", i: l.i, value: l.value, body }), expr((code.nodes[at.fn] as Extract<(typeof code.nodes)[string], { kind: "lambda" }>).body, inner, f, tail));
        }
        // A fold of an array's items to a function, applied (`fold placed
        // from distance = 1`): a loop from the first item, C207f.
        if (head.kind === "fold" && !underBudget) {
          const ff = forwardFold(head, n.args, env, f, tail);
          if (ff) return ff;
        }
        // A function computed or passed in: called through its closure.
        if (closures && (head.kind !== "ref" || env.has(head.target) || inlined.has(head.target) || (code.nodes[head.target]?.kind === "def" && (code.nodes[(code.nodes[head.target] as NodeOf<"def">).body ?? ""]?.kind !== "lambda")))) {
          const t = stype(zonk(n.fn));
          if (!t || !isFn(t)) throw new Refused(`calls a function of ${whyNot(zonk(n.fn))}`);
          // A local holding a function that always answers, called where
          // the call's row may have none (a field's function, I801): called
          // as what it holds.
          const fx: SExpr = head.kind === "ref" && env.has(head.target) ? { k: "local", i: ((f.binders ??= [])[env.get(head.target)!] = head.target, env.get(head.target)!) } : expr(n.fn, env, f, false), held = fx.k === "local" ? f.locals[fx.i] : null;
          const ct = held && isFn(held) && t.partial && !held.partial && t.key === `${held.key}!` ? held : t;
          return { k: "apply", fn: fx, t: ct, args: n.args.map((a) => expr(a, env, f, false)), tail, tmp: f.locals.push(ct) - 1 };
        }
        if (head.kind !== "ref") throw new Refused("calls a computed function (that needs closures)");
        const args = () => given.get(n.id) ?? n.args.map((a) => expr(a, env, f, false));
        const target = (!tailOps.has(head.target) && !laterOps.has(head.target) && builtinOf.get(head.target)) || head.target;
        // `a and b` works out b only when a is true, `a or b` only when a
        // is false (L259, as the evaluator does): where b may have no
        // answer, or several, or not finish, or act, or stop, it is an if. A b that
        // only computes gives the same either way and stays an op, which
        // early-and.ts and the loop finders read (queens' `safe`).
        if ((target === S.and || target === S.or) && n.args.length === 2 && !given.has(n.id) && (mayAct(n.args[1]) || (!onGpu && mayStop(n.args[1])))) {
          const a = expr(n.args[0], env, f, false), b = expr(n.args[1], env, f, tail);
          return target === S.and ? { k: "if", cond: a, then: b, else: { k: "bool", v: false }, t: "i32" } : { k: "if", cond: a, then: { k: "bool", v: true }, else: b, t: "i32" };
        }
        if (target === S.equal) {
          const t = stype(zonk(n.args[0]));
          if (!t || (typeof t !== "string" && !opts.data)) throw new Refused("compares values that aren't Float64s or Bools");
          const [x, y] = args();
          // Each checked once, named, so equal's rule reads locals (L125c2).
          if (t === "f64" && !opts.shader) return held(f, fin(f, x), (lx: SExpr) => held(f, fin(f, y), (ly: SExpr) => same(lx, ly, t, f, tail)));
          return same(x, y, t, f, tail);
        }
        if (opts.data && target === COMPARE) {
          // compare (run.ts compareValues) as −1, 0 or 1 from the type's
          // own order, then the Order case.
          const t = stype(zonk(n.args[0])), o = stype(zonk(id));
          if (!t || !o || !isData(o)) throw new Refused(`compares ${whyNot(zonk(n.args[0]))}`);
          const [x, y] = args().map((a) => (t === "f64" ? fin(f, a) : a)), [lx, ly] = [f.locals.push(t) - 1, f.locals.push(t) - 1], c = f.locals.push("f64") - 1, at: SExpr = { k: "local", i: c };
          const order = (v: Id): SExpr => build(v, zonk(id), []);
          const num = (v: number): SExpr => ({ k: "num", v });
          return { k: "let", i: lx, value: x, body: { k: "let", i: ly, value: y, body: { k: "let", i: c, value: compared({ k: "local", i: lx }, { k: "local", i: ly }, t, f, false), body: { k: "if", cond: { k: "op", op: "less", args: [at, num(0)] }, then: order(ORDER_V.before), else: { k: "if", cond: { k: "op", op: "equal", args: [at, num(0)] }, then: order(ORDER_V.same), else: order(ORDER_V.after), t: o }, t: o } } } };
        }
        if (opts.data && target === SHOW_ANY) {
          // show as the evaluator gives it (run.ts showValue, a number as
          // the number it stands for), from a function of its own per type.
          const t = stype(zonk(n.args[0]));
          if (!t) throw new Refused(`shows ${whyNot(zonk(n.args[0]))}`);
          const [x] = args();
          return shown(x, t, f, tail);
        }
        if (opts.data && target === CASE_NAME) {
          // case name (L162, C99): show's walk stopped at the tag, the
          // case's name as a text constant (run.ts caseName); a value made
          // by no case (a number, a text, an array, a function) gives "".
          const t = stype(zonk(n.args[0]));
          if (!t) throw new Refused(`names the case of ${whyNot(zonk(n.args[0]))}`);
          const [x] = args(), text = (v: string): SExpr => ({ k: "text", v }), s = f.locals.push(t) - 1;
          if (t === "i32") return { k: "if", cond: x, then: text(nm(TRUE)), else: text(nm(FALSE)), t: "text" };
          if (isData(t)) return { k: "case", scrut: x, s, t, result: "text", arms: t.cases.map((c) => text(nm(c.variant))) };
          return { k: "let", i: s, value: x, body: text(isRecord(t) ? nm(t.variant) : "") };
        }
        if (opts.data && target === INT_OPS.lowestTerms) {
          // int.ts's lowest terms from the runtime's gcd and exact division:
          // both over their gcd, both negated if the bottom is below 0.
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          const [a, b] = args(), at = (i: number): SExpr => ({ k: "local", i }), rt = (fn: string, ...xs: SExpr[]): SExpr => ({ k: "rt", fn, args: xs });
          const [x, y, g, p, q] = [0, 0, 0, 0, 0].map(() => f.locals.push("int") - 1);
          const both = (u: SExpr, v: SExpr) => build(PAIR_V, zonk(id), [u, v]);
          const lets: [number, SExpr][] = [[x, a], [y, b], [g, rt("int.gcd", at(x), at(y))], [p, rt("int.exact", at(x), at(g))], [q, rt("int.exact", at(y), at(g))]];
          const body: SExpr = { k: "if", cond: rt("int.less", at(y), { k: "int", v: 0n }), then: both(rt("int.neg", at(p)), rt("int.neg", at(q))), else: both(at(p), at(q)), t };
          return lets.reduceRight<SExpr>((e, [i, value]) => ({ k: "let", i, value, body: e }), body);
        }
        if (opts.shader && !opts.data && ARRAY_RT[target]) {
          // A shader's array has its size where it's made (C66c): from a
          // list written out, empty, or a push. Its items go in as the
          // job's inputs; there is no List to make or read.
          const at = target === ARRAY_OPS.of || target === ARRAY_OPS.empty || target === ARRAY_OPS.push ? id : n.args[0], a = stype(zonk(at));
          if (!a || !isArray(a)) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(at))}`);
          // A shader holds a List as an Array (G15a2): an array's items are
          // that array.
          if (target === ARRAY_OPS.items) return expr(n.args[0], env, f, tail);
          // The two ends (C30d) at fixed sizes (C66): the first item is
          // item 0, no answer when empty; the rest is one shorter (the empty
          // array's is itself), a push at the front one longer.
          if (target === ARRAY_OPS.first) return { k: "rt", fn: `${ARRAY_RT[ARRAY_OPS.at]}.a${a.index}`, args: [...args(), { k: "int", v: 0n }] };
          if (target !== ARRAY_OPS.of) return { k: "rt", fn: `${ARRAY_RT[target]}.a${a.index}`, args: args() };
          const items: Id[] = [];
          let l = code.nodes[n.args[0]];
          // Written as one `list of` (L181), or as conses onto nil.
          if (isCall(l) && code.nodes[l.fn]?.kind === "ref" && (code.nodes[l.fn] as NodeOf<"ref">).target === S.listOf) return { k: "rt", fn: `${ARRAY_RT[target]}.a${a.index}`, args: l.args.map((x) => expr(x, env, f, false)) };
          for (; isCall(l) && code.nodes[l.fn]?.kind === "ref" && (code.nodes[l.fn] as NodeOf<"ref">).target === CONS; l = code.nodes[l.args[1]]) items.push(l.args[0]);
          if (!(l?.kind === "ref" && l.target === NIL)) throw new Refused("makes an array of a list that isn't written out (a shader's array has its size where it's made)");
          return { k: "rt", fn: `${ARRAY_RT[target]}.a${a.index}`, args: items.map((x) => expr(x, env, f, false)) };
        }
        if (opts.data && target === ARRAY_OPS.firstIfAny) {
          // `array of List`'s match (C30d3c): the first item as an Optional,
          // which is `optional` of array first, whose empty array is no
          // answer.
          const a = stype(zonk(n.args[0])), t = stype(zonk(id));
          if (!a || !isArray(a) || !t || !isData(t)) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(n.args[0]))}`);
          const item = a.item;
          return { k: "search", kind: "optional", body: { k: "rt", fn: `array.first.a${a.index}`, args: args() }, res: f.locals.push(item) - 1, t, bt: item };
        }
        if (opts.data && target === ARRAY_OPS.front) {
          // The first item and the rest at once (C137 s3e): `optional` of
          // the pair of array first and array rest, none of an empty array.
          const a = stype(zonk(n.args[0])), t = stype(zonk(id));
          if (!a || !isArray(a) || !t || !isData(t)) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(n.args[0]))}`);
          const pair = t.cases.find((c) => c.fields.length)!.fields[0].t;
          const arr = f.locals.push(a) - 1, at: SExpr = { k: "local", i: arr };
          return {
            k: "let", i: arr, value: args()[0],
            body: { k: "search", kind: "optional", body: { k: "make", t: pair as RType, args: [{ k: "rt", fn: `array.first.a${a.index}`, args: [at] }, { k: "rt", fn: `array.rest.a${a.index}`, args: [at] }] }, res: f.locals.push(pair) - 1, t, bt: pair },
          };
        }
        if (opts.data && target === ARRAY_OPS.sorted) {
          const a = stype(zonk(n.args[0]));
          if (!a || !isArray(a)) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(n.args[0]))}`);
          return { k: "call", fn: arraySort(a), args: args(), tail };
        }
        if (opts.data && (ARRAY_RT[target] || target === ARRAY_OPS.replaceAt)) {
          // The array's type, from the argument or the answer that is one;
          // List of its items too where the job takes or gives a list.
          const ts = [...n.args, id].map((a) => { const t = stype(zonk(a)); if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(a))}`); return t; });
          const a = ts.find(isArray);
          if (!a) throw new Refused(`uses ${nm(target)} on no array`);
          // A list of the array's items, not an item that is data (an
          // array of an enum's, its `first` an Op: countdown-page, C294) or
          // is itself a list (an array of lists, one of them replaced).
          const l = ts.find((t) => isData(t) && t.cases.length === 2 && t.cases.some((c) => !c.fields.length) && t.cases.some((c) => c.fields.length === 2 && c.fields.some((x) => x.t === t) && c.fields.some((x) => x.t !== t && x.t === a.item)));
          if (l) a.list = l as DType;
          return { k: "rt", fn: `${ARRAY_RT[target] ?? "array.replaceAt"}.a${a.index}`, args: args() };
        }
        if (opts.data && TABLE_RT[target]) {
          // The table's type, from the argument or the answer that is one;
          // the list of its entries where the job gives one.
          const ts = [...n.args, id].map((a) => { const t = stype(zonk(a)); if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(a))}`); return t; });
          const h = ts.find(isTable);
          if (!h) throw new Refused(`uses ${nm(target)} on no table`);
          const l = target === TABLE_OPS.entries || target === TABLE_OPS.keys || target === HASH_SET_OPS.items ? ts.find(isData) : undefined;
          if (l && !h.entries.includes(l)) h.entries.push(l);
          return { k: "rt", fn: `table.${TABLE_RT[target]}.t${h.index}${l ? `.e${h.entries.indexOf(l)}` : ""}`, args: target === HASH_SET_OPS.add ? [...args(), { k: "bool", v: true }] : args() };
        }
        // A zone's offset at an instant (L188): the host's zone database,
        // asked through the world (C's TZ rules, the JavaScript host's
        // Intl for WebAssembly), NaN for a zone it doesn't know, which is
        // no answer here.
        if (opts.data && target === ZONE_OPS.offset && n.args.length === 2) {
          const it = stype(zonk(n.args[1]));
          if (!it || typeof it !== "object" || !(isRecord(it) || isData(it))) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(n.args[1]))}`);
          const at = expr(n.args[1], env, f, false);
          const seconds: SExpr = isRecord(it) ? { k: "get", rec: at, t: it, i: 0 } : { k: "field", rec: at, t: it, c: 0, i: 0 };
          const i = f.locals.push("f64") - 1, x: SExpr = { k: "local", i };
          return { k: "let", i, value: { k: "world", op: "zoneOffset", aborts: false, args: [expr(n.args[0], env, f, false), seconds], t: "f64", ins: ["text", "f64"] },
            body: { k: "if", cond: { k: "op", op: "equal", args: [x, x] }, then: x, else: { k: "fail" }, t: "f64" } };
        }
        // Each position where the part starts (Ersagun 2026-12-09): one of
        // the list of them, as one of chooses (it gave the first only).
        if (target === TEXT_OPS.find && opts.data && n.args.length === 2 && !findOnce.has(n.id)) {
          const lt = stype({ t: "con", id: LIST, args: [{ t: "con", id: INT, args: [] }] });
          if (!lt || !isData(lt) || !lt.cases.some((c) => c.variant === CONS)) throw new Refused("finds a part in a text, whose positions are a List Int this profile has no shape for");
          return { k: "choose", list: { k: "rt", fn: "text.positions", args: args() }, t: lt };
        }
        if (opts.data && RT[target]) {
          // What it takes and gives in, so List Text is one of the module's types.
          for (const a of [...n.args, id]) if (!stype(zonk(a))) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(a))}`);
          return { k: "rt", fn: RT[target], args: RT_LATE.has(RT[target]) ? args().map((a, i) => (stype(zonk(n.args[i])) === "f64" ? fin(f, a) : a)) : args() };
        }
        if (!opts.data && INT32[target]) return { k: "op", op: INT32[target], args: args() };
        if (!opts.data && opts.shader && INT32_BITS[target]) return { k: "op", op: INT32_BITS[target], args: args() };
        // A partial function's x / 0 has no answer there (L125b), unless the
        // checker found this call always answered: then it can only stop.
        // Inside a search's body too: there the search gives the no answer
        // (optional's none, first's fallback).
        if (scalarOp(target)) { const e = { k: "op" as const, op: scalarOp(target)!, args: args() }; return searchIn === f ? noneThere(f, e, !!opts.shader) : opts.shader ? e : checked(f, e, trying ? "flag" : !opts.data || (info.answered?.has(id) && !mayRound(id)) ? false : !!f.partial || !!searching.get(f) ? true : info.answered?.has(id) ? "round" : false); }
        if (target === S.mapParts || target === S.zipParts || target === S.total) return parts(n, env, f);
        if (target === S.fail && opts.data) return { k: "fail" };
        if (target === S.fail && opts.shader) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`fails as ${whyNot(zonk(id))}`);
          return { k: "zero", t, none: true };
        }
        if (!opts.data && (target === S.first || target === S.count) && !isBudget(n)) return flagged(n, id, env, f);
        // Whether a kept rest has run (rests.ts `once`): a box of its own.
        if (opts.data && target === REST_FLAG) return { k: "make", t: boxOf("i32"), args: [{ k: "bool", v: false }] };
        if (opts.data && target === REST_USED) {
          const t = boxOf("i32"), flag = f.locals.push(t) - 1, was = f.locals.push("i32") - 1;
          return { k: "let", i: flag, value: args()[0], body: { k: "let", i: was, value: { k: "get", rec: local(flag), t, i: 0 }, body: { k: "set", rec: local(flag), t, i: 0, value: { k: "bool", v: true }, then: local(was) } } };
        }
        // A stop with a reason (L51c, SPEC §8.4) ends the program, as an
        // overflow does: no handler gets it. The world says why; what it
        // gives is never used, so the call's value is a zero of its type.
        if (target === S.stop && opts.data && n.args.length === 1) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`stops as ${whyNot(zonk(id))}`);
          const i = f.locals.push("f64") - 1;
          return { k: "let", i, value: { k: "world", op: "stopWith", aborts: false, args: [expr(n.args[0], env, f, false)], t: "f64" }, body: { k: "zero", t } };
        }
        if (target === S.stop) throw new Refused("stops with a reason, which needs the heap's text (a shader can't stop)");
        if (target === ABORT_OP && opts.data && n.args.length === 1) return { k: "abort", reason: expr(n.args[0], env, f, false) };
        if (opts.data && opOf.has(target)) {
          const e = opOf.get(target)!;
          return { k: "abort", reason: build(target, { t: "con", id: e, args: [] }, args()), esc: escapeOf(e) };
        }
        // neighbours (L280g) on a grid, in JavaScript's runtime
        // (ters/library/near.ts, core-rt.ts `neighbours.grid`), where its
        // place only computes; what the grid can't take, or a budget
        // that counts steps, runs as compiled (the runtime's FAIL). Its
        // items and reach once, as locals.
        if (opts.host && (SPLIT_COPIED_FROM.get(target) ?? originalOf(target)) === NEIGHBOURS && n.args.length === 3 && !given.has(n.id) && placeComputes(n.args[1])) {
          const t = stype(zonk(id)), tx = stype(zonk(n.args[0])), tr = stype(zonk(n.args[2])), tp = stype(zonk(n.args[1]));
          // Places of more than 3 parts on the k-d tree, which takes any
          // number; the grid looks through 3^parts cells around each.
          const parts = tp && typeof tp === "object" && "result" in tp && typeof tp.result === "object" && "fields" in tp.result ? tp.result.fields.length : 1;
          const by = parts > 3 ? "k-d tree" as const : "grid" as const, way = nearHeld.get(n.id) ?? (by === "k-d tree" ? by : undefined);
          if (t && tx && tr) nearSites.push({ at: writtenAt(n.id), by });
          if (t && tx && tr && way !== "every pair") {
            const xs = f.locals.push(tx) - 1, r = f.locals.push(tr) - 1, res = f.locals.push(t) - 1, place = expr(n.args[1], env, f, false);
            given.set(n.id, [local(xs), expr(n.args[1], env, f, false), local(r)]);
            let plain: SExpr;
            try { plain = expr(id, env, f, false); } finally { given.delete(n.id); }
            const arrays: SExpr[] = [{ k: "bool", v: isArray(t) }, { k: "bool", v: isArray(t) && isArray(t.item) }];
            const grid: SExpr = { k: "rt", fn: "neighbours.grid", args: [local(xs), place, local(r), { k: "rt", fn: "fuel.get", args: [] }, ...arrays, ...(typeof way === "number" ? [{ k: "num" as const, v: way }] : way === "k-d tree" ? [{ k: "text" as const, v: way }] : [])] };
            return { k: "let", i: xs, value: expr(n.args[0], env, f, false), body: { k: "let", i: r, value: expr(n.args[2], env, f, false), body: { k: "attempt", body: grid, res, ok: local(res), otherwise: plain, t } } };
          }
        }
        // together and race in C (C44): each action on a fiber of its own,
        // which an await parks till its ticket is ready (c.ts
        // `fbranches:`), not start branch's handler, whose await is of
        // any type.
        // A together whose actions only compute, in JavaScript: run side
        // by side on worker threads where there are any (branches-rt.ts,
        // C41), given the fuel, since under a budget they stay in order.
        if (opts.host && target === TOGETHER && !onMain.js.has(n.id) && (parallel ??= parallelTogethers(code, info)).has(n.id)) return { k: "rt", fn: "together.pure", args: [...args(), { k: "rt", fn: "fuel.get", args: [] }] };
        // A map of a function that only computes, likewise by its items
        // (C42), where its items are worth sharing by what each took the
        // last time (map.worth); otherwise the map as compiled, which is
        // the faster for the small maps a loop makes many of.
        // Not a text's characters, which no worker is worth (C281).
        if (opts.host && !given.has(n.id) && !charactersCall(n.args[0]) && !onMain.js.has(n.args[1]) && (parallelList ??= parallelLists(code, info, !!opts.threads)).has(n.id)) {
          const tx = stype(zonk(n.args[0])), t = stype(zonk(id));
          if (tx && t) {
            // The list once, as a local; the function as written, made
            // only on the way taken (lowered for each, as passes after
            // may change a node in place), so the compiled map is its own
            // copy for it. The call site is a number the runtime keeps its
            // measure under.
            const l = f.locals.push(tx) - 1, xs: SExpr = { k: "local", i: l }, [items, by] = args(), site: SExpr = { k: "num", v: mapSites++ };
            given.set(n.id, [xs, by]);
            let plain: SExpr;
            try { plain = expr(id, env, f, tail); } finally { given.delete(n.id); }
            // In a function that may wait (a page's handler, a main that
            // waits), a map goes on by the rest (C61 c′): on a page its runs
            // go to workers there, by postMessage (branches-rt.ts mapAway).
            const kind = parallelList.get(n.id)!;
            const away = (kind === "map" || kind === "keep") && waitsIn(f), fnAway = away ? expr(n.args[1], env, f, false) : undefined;
            // What its function captured, in the closure's order (C61 d′):
            // the GPU's kernel takes them after the item.
            if (fnAway?.k === "closure" && (fnAway.src && "binders" in fnAway.src || !fnAway.caps.length)) awayMaps.push({ site: (site as { v: number }).v, fn: n.args[1], how: kind, caps: fnAway.src && "binders" in fnAway.src ? fnAway.src.binders : [] });
            const shared: SExpr = away
              ? { k: "world", op: "mapAway", aborts: true, args: [xs, fnAway!, { k: "rt", fn: "fuel.get", args: [] }, site, { k: "text", v: kind }, { k: "num", v: 0 }, { k: "num", v: 0 }, ...awayOn(n.args[1])], t, suspends: true }
              : { k: "rt", fn: `${kind}.pure`, args: [xs, expr(n.args[1], env, f, false), { k: "rt", fn: "fuel.get", args: [] }, site, ...always(n.args[1])] };
            if (!away) sharedSites.push({ site: (site as { v: number }).v, at: n.args[1], how: kind === "all" ? "every" : kind === "first" ? "first where" : kind });
            // first where's runtime gives the item found, as a list of it
            // or of none, which first where as compiled then answers from.
            let then: SExpr = shared;
            if (parallelList.get(n.id) === "first") {
              const one = f.locals.push(tx) - 1;
              given.set(n.id, [{ k: "local", i: one }, expr(n.args[1], env, f, false)]);
              try { then = { k: "let", i: one, value: shared, body: expr(id, env, f, tail) }; } finally { given.delete(n.id); }
            }
            return { k: "let", i: l, value: items, body: { k: "if", cond: { k: "rt", fn: "map.worth", args: [xs, site, ...worthHeld(n.args[1], away)] }, then, else: plain, t } };
          }
        }
        // The same in C (L101, c.ts `par:map`), an array's: on threads,
        // the counts of what they share made atomic, where the runtime
        // finds the items worth it. Its items do nothing a fiber is for. A
        // list's map stays as compiled.
        // A together whose actions only compute, likewise in C (C201,
        // c.ts `par:together`): on the threads, not on fibers.
        if (opts.threads && target === TOGETHER && !onMain.c.has(n.id) && (parallel ??= parallelTogethers(code, info)).has(n.id)) {
          const t = stype(zonk(id)), tl = stype(zonk(n.args[0]));
          // Nor actions that take the rest, as of map below (I3031: a
          // together among with state's operations, in a case several ways
          // on come to): the threads call an action with nothing.
          const rests = !!tl && isData(tl) && tl.cases.some((c) => c.fields.some((x) => typeof x.t === "object" && "params" in x.t && !!(x.t as FType).several));
          if (t && isData(t) && !rests) return onThreads({ k: "rt", fn: "par:together", args: args(), host: { t, partial: true } }, n.id, "together");
        }
        // And a keep (C202), its items that pass in order; all pass and
        // any pass, the first test that decides.
        const job = opts.threads && !onMain.c.has(n.args[1]) ? (parallelList ??= parallelLists(code, info, !!opts.threads)).get(n.id) : undefined;
        if (job === "map" || job === "keep" || job === "all" || job === "any" || job === "first") {
          const t = stype(zonk(id)), tx = stype(zonk(n.args[0])), fx = stype(zonk(n.args[1]));
          // Not a function that takes the rest (I1402: marks' items html
          // over inline text, whose operations a case changing with
          // state's state answers): the threads call it with its item alone.
          const rests = !!fx && typeof fx === "object" && "params" in fx && !!(fx as FType).several;
          if (t && !rests && (job === "all" || job === "any" ? tx && isArray(tx) : isArray(t))) return onThreads({ k: "rt", fn: `par:${job}`, args: args(), host: { t, partial: true } }, n.args[1], job === "all" ? "every" : job);
          // first where (C202c): the item that first passes, as an array
          // of it or of none, which first where as compiled then answers
          // from, as in JavaScript.
          if (job === "first" && tx && isArray(tx) && !given.has(n.id)) {
            const one = f.locals.push(tx) - 1;
            const found = onThreads({ k: "rt", fn: "par:first", args: args(), host: { t: tx, partial: true } }, n.args[1], "first where");
            given.set(n.id, [{ k: "local", i: one }, expr(n.args[1], env, f, false)]);
            try { return { k: "let", i: one, value: found, body: expr(id, env, f, tail) }; } finally { given.delete(n.id); }
          }
        }
        // A together whose actions only compute, with no fibers to run
        // them on (WebAssembly, C187) nor threads: each action in place,
        // in order, its answer kept, which is what a together of them
        // gives (an abort stops the ones after it, as run in order).
        if (opts.handlers && !opts.host && !opts.threads && target === TOGETHER && (inPlace ??= pureTogethers(code, info)).has(n.id)) {
          const lt = stype(zonk(id)), items = writtenItems(code.nodes, n.args[0]);
          const c = lt && isData(lt) ? lt.cases.findIndex((x) => x.variant === CONS) : -1;
          if (lt && isData(lt) && c >= 0 && items) {
            const head = lt.cases[c].fields.find((x) => x.t !== lt)!.t;
            const ran = items.map((a) => ({ i: f.locals.push(head) - 1, value: expr((code.nodes[a] as NodeOf<"lambda">).body, env, f, false) }));
            const list: SExpr = { k: "list", t: lt, c, items: ran.map((r) => local(r.i)), item: f.locals.push(head) - 1, acc: f.locals.push(lt) - 1 };
            return ran.reduceRight<SExpr>((body, r) => ({ k: "let", i: r.i, value: r.value, body }), list);
          }
        }
        if (branching && (target === TOGETHER || target === RACE)) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          // An operation answered later (with state's) performed in an
          // action, its handler outside: the branch whose rest the handler
          // keeps starts the others where it ends or parks, and race's
          // winner waits till they have started (I575, I576).
          // Under simulated too (simBranches, I819).
          return { k: "world", op: target === RACE ? "branch.race" : "branch.together", aborts: false, args: args(), t, suspends: true };
        }
        if (laterOps.has(target)) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          const e = laterOps.get(target)!, op = (code.nodes[(code.nodes[e] as NodeOf<"def">).body!] as NodeOf<"typedef">).variants.indexOf(target);
          // WebAssembly (C325): the nearest handler's performer, given the
          // rest (laterHandler).
          if (wasmish) {
            const ps = n.args.map((a) => stype(zonk(a)));
            if (ps.some((p) => !p)) throw new Refused(`uses ${nm(target)} on ${n.args.map((a) => whyNot(zonk(a))).join(", ")}`);
            const pt = performerType(ps as LType[], t);
            return { k: "apply", fn: { k: "rt", fn: `handler:${e}:${op}`, args: [], host: { t: pt, partial: false } }, t: pt, args: args(), tail: false, tmp: f.locals.push(pt) - 1 };
          }
          return { k: "world", op: `perform:${e}:${op}`, aborts: false, args: args(), t, suspends: true };
        }
        // The world's Console and Files where the program handles them
        // (L145): print, read file and the rest, by name or as builtins,
        // go to the nearest handler of the program's, and to the world
        // when there's none, as the evaluator gives them.
        const worldOp = OP_OF_BUILTIN[target] ?? target, worldBuiltin = OP_OF_BUILTIN[target] ? target : builtinOf.get(target);
        if (opts.host && worldBuiltin && (tailOps.get(worldOp) === CONSOLE || tailOps.get(worldOp) === FILES)) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          const e = tailOps.get(worldOp)!, op = (code.nodes[(code.nodes[e] as NodeOf<"def">).body!] as NodeOf<"typedef">).variants.indexOf(worldOp);
          const xs = n.args.map((a) => {
            const at = stype(zonk(a));
            if (!at) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(a))}`);
            return { i: f.locals.push(at) - 1, value: expr(a, env, f, false) };
          });
          const locals = xs.map((x): SExpr => ({ k: "local", i: x.i }));
          const world = worldCall(worldBuiltin, locals, t);
          if (!world) throw new Refused(`uses ${nm(target)} under a handler of the program's (not lowered yet)`);
          const either: SExpr = { k: "if", cond: { k: "rt", fn: `handled:${e}`, args: [], host: { t: "i32", partial: false } }, then: { k: "rt", fn: `perform:${e}:${op}${t === "i32" ? ":bool" : ""}`, args: locals, host: { t, partial: true } }, else: world, t };
          return xs.reduceRight<SExpr>((body, x) => ({ k: "let", i: x.i, value: x.value, body }), either);
        }
        if (tailOps.has(target) && !drawn) {
          if (target === RANDOM_OP) {
            drawn = true;
            let world: SExpr;
            try { world = expr(id, env, f, false); } finally { drawn = false; }
            if (tailOwn.has(RANDOM)) {
              // C (C199f, Pig's recorded into): the case of the nearest
              // handler of the program's that isn't running a case of its
              // own (a draw in it is the next handler's, or the world's).
              const ft = fnOf([], "f64");
              const call: SExpr = { k: "apply", fn: { k: "rt", fn: `htake:${RANDOM}:0`, args: [], host: { t: ft, partial: false } }, t: ft, args: [], tail: false, tmp: f.locals.push(ft) - 1 };
              return { k: "if", cond: { k: "rt", fn: `hhas:${RANDOM}`, args: [], host: { t: "i32", partial: false } }, then: { k: "released", body: call, release: { k: "rt", fn: `hgive:${RANDOM}`, args: [], host: { t: "i32", partial: false } }, t: "f64", st: f.locals.push("i32") - 1 }, else: world, t: "f64" };
            }
            return { k: "if", cond: { k: "rt", fn: `handled:${RANDOM}`, args: [], host: { t: "i32", partial: false } }, then: { k: "rt", fn: `perform:${RANDOM}:0`, args: [], host: { t: "f64", partial: true } }, else: world, t: "f64" };
          }
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          const e = tailOps.get(target)!, op = (code.nodes[(code.nodes[e] as NodeOf<"def">).body!] as NodeOf<"typedef">).variants.indexOf(target);
          if (e === SETTINGS) {
            drawn = true;
            let world: SExpr;
            try { world = expr(id, env, f, false); } finally { drawn = false; }
            return { k: "if", cond: { k: "rt", fn: `handled:${SETTINGS}`, args: [], host: { t: "i32", partial: false } }, then: { k: "rt", fn: `perform:${SETTINGS}:${op}`, args: [], host: { t, partial: true } }, else: world, t };
          }
          // The state of the with state around it, which JavaScript keeps in a
          // variable of the module (stateCell): no search for its handler.
          if (stateHere && e === STATE) {
            if (target !== STATE_OPS.put) return { k: "rt", fn: "state.get", args: [], host: { t, partial: false } };
            return { k: "let", i: f.locals.push("i32") - 1, value: { k: "rt", fn: "state.put", args: args(), host: { t: "i32", partial: false } }, body: { k: "zero", t } };
          }
          if (tailOwn.has(e)) {
            // C (L213c4): the nearest handler's case, called. The case runs
            // outside its handler (deep handlers, I460): while it runs its
            // frame is taken, so the same operation in it is the next
            // handler's, as the evaluator runs it.
            const ps = n.args.map((a) => stype(zonk(a)));
            if (ps.some((p) => !p)) throw new Refused(`uses ${nm(target)} on ${OTHER}`);
            const ft0 = fnOf(ps as LType[], t), ft: FType = ft0.waits && !waitingOwn.has(e) ? (({ waits: _, ...t0 }) => t0)(ft0) : ft0;
            // The inputs first, then the frame taken: an input may perform
            // an operation of the same handler, `set(get() + 1)` (I468).
            const xs = args().map((value, i) => ({ i: f.locals.push(ps[i]!) - 1, value }));
            const call: SExpr = { k: "apply", fn: { k: "rt", fn: `htake:${e}:${op}`, args: [], host: { t: ft, partial: false } }, t: ft, args: xs.map((x): SExpr => ({ k: "local", i: x.i })), tail: false, tmp: f.locals.push(ft) - 1 };
            const taken: SExpr = { k: "released", body: call, release: stackOp("hgive", e), t, st: f.locals.push("i32") - 1, outside: [stackOp("hgive", e), stackOp("hrest", e)] };
            return xs.reduceRight<SExpr>((body, x) => ({ k: "let", i: x.i, value: x.value, body }), taken);
          }
          return { k: "rt", fn: `perform:${e}:${op}${t === "i32" ? ":bool" : ""}`, args: args(), host: { t, partial: true } };
        }
        if (opts.data && WORLD_OPS[target]) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          return { k: "world", ...WORLD_OPS[target], args: args(), t };
        }
        // The clock, for JavaScript from the core IR (C137c10): the world's,
        // as the evaluator answers a `now` nothing handles.
        if ((opts.host || opts.handlers) && target === NOW_OP) return simNow();
        // Asking for a permission (L236): the world's, as the evaluator asks.
        if ((opts.host || opts.handlers) && target === ASK_PERMISSION_OP) return { k: "world", op: "askPermission", aborts: false, args: args(), t: "i32" };
        // A bake's bytes (G16, BAKING.md): compiled JavaScript asks its
        // world for the file the build wrote; elsewhere the prelude's body,
        // none, so a bake's decoder gives its definition's body.
        if (opts.stateCells && WITH_STATE && typedOriginalOf(target) === WITH_STATE && n.args.length === 2) return stateCell(n, id, env, f);
        if (opts.baked && BAKED_BYTES && originalOf(target) === BAKED_BYTES) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          return { k: "world", op: "bakedBytes", aborts: false, args: args(), t };
        }
        // Its words: a DataView's read, where the prelude's reader adds
        // four bytes and looks up a power of two (G16b3b).
        const word = opts.baked ? BAKED_WORDS.get(originalOf(target)) : undefined;
        if (word && n.args.length === 2) return { k: "world", op: word, aborts: false, args: args(), t: word === "bakedInt32" ? "int" : "f64" };
        // An environment variable (L253): the world's, as the evaluator
        // answers it, an Optional Text.
        if ((opts.host || opts.handlers) && target === ENV_OP) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          return { k: "world", op: "environmentVariable", aborts: false, args: args(), t };
        }
        // The platform's sound latency (C260b): the world's, in C too,
        // where a native app's screen measures it.
        if ((opts.host || opts.handlers) && target === MY_LATENCY_OP) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          return { k: "world", op: "mySoundLatency", aborts: false, args: [], t };
        }
        // The person's locale and time zone (L214b2, L188), a file's bytes
        // (L189c), a fetched text, for JavaScript from the core IR: the
        // world's, as the evaluator answers them.
        if (opts.host && (target === MY_LOCALE_OP || target === MY_ZONE_OP || target === MY_LATENCY_OP || HOST_WORLD[target])) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          if (HOST_WORLD[target]) return worldCall(target, args(), t)!;
          return { k: "world", op: target === MY_LOCALE_OP ? "myLocale" : target === MY_LATENCY_OP ? "mySoundLatency" : "myTimeZone", aborts: false, args: [], t };
        }
        // The files `with open file` keeps open (L213c3): the world's, by
        // their number, as the evaluator answers them; only the library
        // performs these, and none of them aborts.
        if ((opts.host || (opts.handlers && C_KEPT.has(target))) && KEPT_OPS[target]) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          // Their inputs' types, for WebAssembly's imports (L213c9).
          return { k: "world", op: KEPT_OPS[target], aborts: false, args: args(), t, ins: n.args.map((x) => stype(zonk(x))!) };
        }
        // A file's bytes, read and written, in C and WebAssembly (C291):
        // the world's, as JavaScript's HOST_WORLD; failing as reading a
        // file does. Their inputs' types, for WebAssembly's imports.
        // A file's info (C310), in C and WebAssembly too: a File info record.
        if (opts.handlers && target === IO.fileInfo) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          return { k: "world", op: "fileInfo", aborts: true, args: args(), t, ins: n.args.map((x) => stype(zonk(x))!) };
        }
        // A file to the platform's app (C315, L283), and the person's
        // locale and time zone, in C and WebAssembly too.
        if (opts.handlers && target === IO.openOutside) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          return { k: "world", op: "openOutside", aborts: true, args: args(), t, ins: n.args.map((x) => stype(zonk(x))!) };
        }
        if (opts.handlers && (target === MY_LOCALE_OP || target === MY_ZONE_OP)) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          return { k: "world", op: target === MY_LOCALE_OP ? "myLocale" : "myTimeZone", aborts: false, args: [], t };
        }
        // And a file handed to the person and one they choose (L271c).
        const bytesOp = target === IO.readBytes ? "readBytes" : target === IO.writeBytes ? "writeBytes" : target === IO.offerFile ? "offerFile" : target === IO.askForFile ? "askForFile" : null;
        if (opts.handlers && bytesOp) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          return { k: "world", op: bytesOp, aborts: true, args: args(), t, ins: n.args.map((x) => stype(zonk(x))!) };
        }
        // A log line nothing handles (L213a3, for a release that logs): the
        // world's log, as the evaluator writes it.
        if ((opts.host || opts.releases) && target === LOG_OP && !tailOps.has(LOG_OP)) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          // C's is logLine: its world.log is the replay's log (C172b).
          return { k: "world", op: opts.host ? "log" : "logLine", aborts: false, args: args(), t };
        }
        // A page handler's waits (C40 step 4): the world's timers, as the
        // evaluator's (run.ts `unhandled`); a wait or an await goes on by
        // the rest of the handler, given to it (cps).
        if (opts.host && !branching && (target === WAIT_OP || target === AWAIT_OP || target === START_TIMER_OP)) {
          const t = stype(zonk(id));
          if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
          if (target === START_TIMER_OP) return { k: "world", op: "startTimer", aborts: false, args: args(), t };
          return { k: "world", op: target === WAIT_OP ? "wait" : "await", aborts: target === AWAIT_OP, args: args(), t, suspends: true };
        }
        // C's (C44a): the world's clock, and waits that block. A timer is a
        // ticket at its deadline; an await sleeps until its ticket's time.
        if (branching && target === AWAIT_OP) {
          const r = stype(zonk(id));
          if (!r) throw new Refused(`awaits ${whyNot(zonk(id))}`);
          return { k: "world", op: "branch.await", aborts: false, args: args(), t: r, suspends: true };
        }
        if (opts.handlers && (!opts.host || branching) && (target === WAIT_OP || target === AWAIT_OP || target === START_TIMER_OP)) return blockingWait(n, target, id, env, f);
        if (opts.data && target === CELL_OPS.changed) return changed(n, id, env, f);
        if (target === SET && n.args.length === 3) return setField(n, id, env, f);
        if (opts.data && target === RANDOM_OP) {
          const next: SExpr = { k: "rt", fn: "rand.next", args: [] };
          // For JavaScript from the core IR (C137c10), a draw nothing seeded
          // is the world's, as the evaluator's is (rt.world.random). Asked
          // whatever main's row says: a page's handlers draw though main
          // doesn't (ters build-web lowers main alone, and dice rolled 1 and
          // 1 every time).
          if (opts.host) return { k: "if", cond: { k: "rt", fn: "rand.unset", args: [] }, then: { k: "world", op: "random", aborts: false, args: [], t: "f64" }, else: next, t: "f64" };
          // A page in C (`cells`) too: its handlers draw though main
          // doesn't (C199c: native dice rolled 1 and 1).
          if (!worldRandom && !opts.cells) return next;
          // Nobody may have seeded it (C136): the world seeds the
          // generator at its first draw, so draws under a seeded still
          // give the seeded numbers and an outer one goes on after.
          const tmp = f.locals.push("f64") - 1;
          return { k: "if", cond: { k: "rt", fn: "rand.unset", args: [] }, then: { k: "let", i: tmp, value: { k: "rt", fn: "rand.seed", args: [{ k: "world", op: "randomSeed", aborts: false, args: [], t: "f64" }] }, body: next }, else: next, t: "f64" };
        }
        if (opts.data && target === S.seeded) return seeded(n, id, env, f);
        // The simulated world on C (C413): the action seeded as the
        // library's is, run with the runtime's clock and schedule.
        if (opts.data && simulating && target === SIMULATED) return seeded(n, id, env, f, "wasm");
        if (target === S.valueOf && opts.data) return valueOf(n, id, env, f);
        if (target === S.oneOf && opts.data && n.args.length === 1) {
          const lt = stype(zonk(n.args[0]));
          if (!lt || !isData(lt) || !lt.cases.some((c) => c.variant === CONS)) throw new Refused(`chooses one of ${whyNot(zonk(n.args[0]))}`);
          return { k: "choose", list: expr(n.args[0], env, f, false), t: lt };
        }
        if (opts.data && [S.first, S.optional, S.all, S.count].includes(target) && !isBudget(n)) return attempt(n, id, env, f);
        if (target === S.first || target === S.fuel) return budget(n, id, env, f);
        const t = code.nodes[target];
        if (t?.kind === "def") {
          const types = typesAtCall(n, target, id);
          // Called where it may wait, one that shares a map or a fold
          // has a copy of its own that may too (C61 c′3), so its map
          // goes to a page's workers; elsewhere it is the one in turn.
          const fn = func(target, types, waitsIn(f) && reachesShared(target));
          n.args.forEach((a, j) => {
            if (stype(zonk(a)) !== funcs[fn].params[j]) throw new Refused(`passes ${nm(target)} something other than ${nm(target)} takes there`);
          });
          return { k: "call", fn, args: args(), tail };
        }
        if (opts.records && t?.kind === "variant") return build(target, zonk(id), args());
        // A written list (L181b): one flat node, however many items.
        if (opts.data && target === S.listOf) {
          const lt = stype(zonk(id));
          const c = lt && isData(lt) ? lt.cases.findIndex((x) => x.variant === CONS) : -1;
          if (!lt || !isData(lt) || c < 0) throw new Refused(`writes a list whose items are ${OTHER}`);
          const head = lt.cases[c].fields.find((x) => x.t !== lt)!.t;
          return { k: "list", t: lt, c, items: args(), item: f.locals.push(head) - 1, acc: f.locals.push(lt) - 1 };
        }
        // A record of Float64s' unit parts, one record per field (L230): the
        // list written out at its type, as arith.ts writes it where the type
        // is known there. Its input is a value of the type, used for that.
        if (opts.data && target === S.unitParts && n.args.length === 1) {
          const lt = stype(zonk(id)), x = stype(zonk(n.args[0]));
          const c = lt && isData(lt) ? lt.cases.findIndex((y) => y.variant === CONS) : -1;
          if (!lt || !isData(lt) || c < 0 || !x) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(n.args[0]))}`);
          const width = x === "f64" ? 1 : isRecord(x) && x.fields.every((y) => y.t === "f64") ? x.fields.length : isData(x) && x.cases.length === 1 && x.cases[0].fields.every((y) => y.t === "f64") ? x.cases[0].fields.length : 0;
          if (!width) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(n.args[0]))}`);
          const unit = (i: number): SExpr => {
            const parts = Array.from({ length: width }, (_, j): SExpr => ({ k: "num", v: i === j ? 1 : 0 }));
            return x === "f64" ? parts[0] : isRecord(x) ? { k: "make", t: x, args: parts } : { k: "new", t: x as DType, c: 0, args: parts };
          };
          const head = lt.cases[c].fields.find((y) => y.t !== lt)!.t;
          return { k: "list", t: lt, c, items: Array.from({ length: width }, (_, i) => unit(i)), item: f.locals.push(head) - 1, acc: f.locals.push(lt) - 1 };
        }
        if (opts.records && t?.kind === "field" && n.args.length === 1) {
          const r = stype(zonk(n.args[0]));
          if (r && isData(r)) {
            const c = r.cases.findIndex((x) => (code.nodes[x.variant] as NodeOf<"variant">).fields.includes(target));
            const ft = r.cases[c].fields[fieldIndex(code, target)].t;
            return widened({ k: "field", rec: expr(n.args[0], env, f, false), t: r, c, i: fieldIndex(code, target) }, ft, isFn(ft) ? stype(zonk(id)) : null, f.def, f.name);
          }
          if (!r || !isRecord(r)) throw new Refused(`takes ${nm(target)} of something that isn't a record of Float64s and Bools`);
          const ft = r.fields[fieldIndex(code, target)].t;
          return widened({ k: "get", rec: expr(n.args[0], env, f, false), t: r, i: fieldIndex(code, target) }, ft, isFn(ft) ? stype(zonk(id)) : null, f.def, f.name);
        }
        if (opts.cells && !opts.host && CELL_C.has(target)) return cellOp(n, target, id, env, f);
        // A place in a cell (L98), written where it's made: a field, a chain
        // of fields, or the whole ((t) ↦ t), worked out here, so the runtime
        // gets the field positions and never looks inside a function.
        if (opts.host && target === CELL_OPS.path && n.args.length === 1) {
          const get = code.nodes[n.args[0]];
          const fields = get?.kind === "ref" && code.nodes[get.target]?.kind === "field" ? [get.target] : stepsOfPath(id).map((s) => ("field" in s ? s.field : null));
          if (fields.some((x) => x === null)) throw new Refused("makes a path that isn't a field, a chain of fields, or (t) ↦ t");
          return { k: "rt", fn: `path:${fields.map((x) => fieldIndex(code, x!)).join(",")}`, args: [], host: { t: "host", partial: false } };
        }
        if (opts.host && (STD_IMPL[target] || STD_MANY[target] || (HOST_CELLS.has(target)))) return host(n, target, id, env, f);
        // for some(x => …), for JavaScript from the core IR (C137c16): the
        // evaluator's relational interpreter (relate.ts decided) on the
        // closure, which carries its lambda (closure.src).
        if (opts.host && target === S.exists && n.args.length === 1) {
          try { return existsSolve(id, n, env, f); } catch (e) { if (!(e instanceof Refused)) throw e; }
          const t = stype(zonk(id)); if (!t) throw new Refused(`asks for some as ${whyNot(zonk(id))}`);
          return { k: "rt", fn: "exists", args: [expr(n.args[0], env, f, false)], host: { t, partial: false } };
        }
        // What a condition leaves open, and its value nearest to one given
        // (L424g), the same way: a list of answers made as it is read, and
        // one answer or none.
        if (opts.host && target === S.leftOpen && n.args.length === 1) {
          const t = stype(zonk(id)); if (!t) throw new Refused(`asks what is left open as ${whyNot(zonk(id))}`);
          const i = f.locals.push("host") - 1;
          return { k: "let", i, value: { k: "choose", list: { k: "rt", fn: "leftOpen", args: [expr(n.args[0], env, f, false)], host: { t: ANSWERS, partial: false } }, t: ANSWERS }, body: { k: "rt", fn: "pick:0", args: [{ k: "local", i }], host: { t, partial: false } } };
        }
        if (opts.host && target === S.nearest && n.args.length === 2) {
          const t = stype(zonk(id)); if (!t) throw new Refused(`asks for the nearest ${whyNot(zonk(id))}`);
          return { k: "rt", fn: "nearest", args: n.args.map((a) => expr(a, env, f, false)), host: { t, partial: true } };
        }
        if (!opts.host && opts.data && target === S.exists && n.args.length === 1) return existsSolve(id, n, env, f);
        // derivative(f) and gradient(f) of a function value, for JavaScript
        // from the core IR (C137c20): the evaluator's, which looks inside
        // the closure (it carries its lambda, closure.src); what it gives
        // is the evaluator's function, called for its one answer.
        // One the function carries (I245), on every target: its maker,
        // given the closure (in a local, as a printer reads it twice). A
        // gradient the same way (I247): a function of a record is asked
        // only for its gradient, a function of a Float64 its derivative.
        if (carried && (target === S.derivative || target === S.gradient) && n.args.length === 1) {
          const ft = stype(zonk(n.args[0]));
          if (ft && isFn(ft)) {
            derivedKeys.add(plainKey(ft));
            const i = f.locals.push(ft) - 1;
            return { k: "let", i, value: expr(n.args[0], env, f, false), body: { k: "rt", fn: "derived", args: [{ k: "local", i }], host: { t: derivativeType(ft), partial: false } } };
          }
        }
        if (opts.host && (target === S.derivative || target === S.gradient || target === S.valueAndGradient) && n.args.length === 1) {
          const t = stype(zonk(id));
          if (!t || !isFn(t)) throw new Refused(`takes ${nm(target)} giving ${whyNot(zonk(id))}`);
          return { k: "rt", fn: `derive:${target}`, args: [expr(n.args[0], env, f, false)], host: { t, partial: false } };
        }
        // sampled(t, across) in a draw's fragment (G10b, gpu-draws.ts): the
        // target is a texture's number among those the draw samples, held
        // as a Float64, and across's two parts; wgsl.ts calls lab_sampled.
        if (opts.shader && target === FRAME_OPS.sampled && n.args.length === 2) {
          const t = stype(zonk(id)), at = stype(zonk(n.args[1]));
          if (!t || !isRecord(t) || !at || !isRecord(at) || at.fields.length !== 2 || at.fields.some((x) => x.t !== "f64")) throw new Refused("samples a texture across something other than two Float64s");
          const a = f.locals.push(at) - 1, across: SExpr = { k: "local", i: a };
          return { k: "let", i: a, value: expr(n.args[1], env, f, false), body: { k: "rt", fn: "frame.sampled", args: [expr(n.args[0], env, f, false), { k: "get", rec: across, t: at, i: 0 }, { k: "get", rec: across, t: at, i: 1 }], host: { t, partial: false } } };
        }
        // A draw on C (G29f1, GPU-DESKTOP.md): its site as on JavaScript,
        // given its mesh, its instances and what its two functions read;
        // c.ts packs them into the site's words, a cell the host draws.
        if (opts.draws && target === FRAME_OPS.draw && n.args.length === 4) {
          const caps = [...new Set([...refsIn(n.args[2]), ...refsIn(n.args[3])])].filter((b) => env.has(b));
          const site = drawSites.push({ site: drawSites.length, at: n.id, vertex: n.args[2], fragment: n.args[3], caps }) - 1;
          return { k: "rt", fn: `frame.draw:${site}`, args: [expr(n.args[0], env, f, false), expr(n.args[1], env, f, false), ...caps.map((b): SExpr => ({ k: "local", i: env.get(b)! }))], host: { t: "host", partial: false } };
        }
        const why = TARGETS[target]?.scalar;
        // With data, the reasons below (written for shaders) don't hold: a
        // page's draw or cells on C or WebAssembly said "it works on text,
        // lists or other data" or "it cells are a runtime handler" (found
        // by compiling every example).
        if (opts.data && !opts.shader) throw new Refused(opts.host ? `uses ${nm(target)}, which compiled JavaScript doesn't run yet` : `uses ${nm(target)}, which C and WebAssembly don't run yet: compiled JavaScript does (ters compile)`);
        throw new Refused(`uses ${nm(target)}, which isn't in the scalar profile${why && typeof why === "object" && "no" in why ? `: it ${why.no}` : ""}`);
      }
      case "match": {
        const arms = n.arms.map((a) => code.nodes[a] as NodeOf<"arm">);
        // A handler's release (L213a3, a4): the handler without it, then
        // the release however that ends, a normal exit or an Abort, as the
        // evaluator runs it after the handler's last case.
        const release = arms.find((a) => a.variant === RELEASE_V);
        if (release) {
          // `releases`: the target runs one (C too, L213a6).
          if (!opts.host && !opts.releases) throw new Refused("handles an effect with a release, which is only lowered for JavaScript and C yet (L213a): it runs in the evaluator");
          const t = stype(zonk(id));
          if (!t) throw new Refused(`handles an effect with a release, and gives ${OTHER}`);
          const kept = code.nodes[id];
          code.nodes[id] = { ...n, arms: n.arms.filter((a) => a !== release.id) };
          let body: SExpr;
          try { body = expr(id, env, f, false); } finally { code.nodes[id] = kept; }
          // st: where WebAssembly keeps the status while the release runs.
          return { k: "released", body, release: expr(release.body, env, f, false), t, st: f.locals.push("i32") - 1 };
        }
        if (n.name) throw new Refused("handles an effect under a name, which isn't lowered yet (L213b): it runs in the evaluator");
        if (n.otherwise && arms.length && effectOps.has(arms[0].variant)) {
          // A case for the normal finish (L57, C180) runs outside the
          // handler, on the computation's value; an escape's value passes
          // as it is.
          const fin = code.nodes[n.otherwise], ft = zonk(n.otherwise), e = laterOps.get(arms[0].variant) ?? tailOps.get(arms[0].variant) ?? opOf.get(arms[0].variant);
          const why = "handles an effect with a case for the normal finish that uses the effect again, which is only lowered for JavaScript yet (L57)";
          if (fin?.kind !== "lambda" || fin.params.length !== 1 || ft.t !== "fn" || e === undefined) throw new Refused(why);
          if (!ft.eff.effs.includes(e)) {
            // One that doesn't use the handled effect runs the same inside
            // it, on every target: the handler's computation is then the
            // finish called on the old one (a let).
            const call = `${id}·finish` as Id;
            code.nodes[call] = { id: call, kind: "call", fn: n.otherwise, args: [n.scrutinee] };
            info.typeOf.set(call, info.typeOf.get(id)!);
            const kept = code.nodes[id];
            code.nodes[id] = { ...n, scrutinee: call, otherwise: null };
            try { return expr(id, env, f, tail); } finally { code.nodes[id] = kept; dropNode(code.nodes, call); }
          }
          // One that does: the runtime's handler runs it once the
          // computation has finished, with the handler taken off.
          const later = laterOps.get(arms[0].variant), pushed = tailOps.get(arms[0].variant);
          if ((opts.host || opts.handlers) && later && arms.every((a) => laterOps.get(a.variant) === later)) return handleOps(n, later, id, env, f, true, fin);
          if (opts.host && pushed && !tailOwn.has(pushed) && arms.every((a) => tailOps.get(a.variant) === pushed)) return handleOps(n, pushed, id, env, f, false, fin);
          throw new Refused(why);
        }
        if (opts.data && arms.length === 1 && arms[0].variant === ABORT_OP) {
          // A handler of Abort: the scrutinee is the computation.
          const t = stype(zonk(id));
          if (!t) throw new Refused(`handles Abort with a value that is ${OTHER}`);
          const reason = f.locals.push("text") - 1, save = f.locals.push("f64") - 1;
          const body = expr(n.scrutinee, env, f, false);
          const arm = expr(arms[0].body, new Map(env).set(arms[0].binds[0], reason), f, false);
          return { k: "handle", body, reason, arm, t, save };
        }
        const later = arms.length ? laterOps.get(arms[0].variant) : undefined;
        if (later && arms.every((a) => laterOps.get(a.variant) === later) && !n.otherwise) return handleOps(n, later, id, env, f, true);
        const pushed = arms.length ? tailOps.get(arms[0].variant) : undefined;
        if (pushed && usesLater.has(pushed)) throw new Refused(`handles ${nm(pushed)} with a case that uses an effect answered later, around several answers, which isn't lowered yet (I577)`);
        if (pushed && arms.every((a) => tailOps.get(a.variant) === pushed) && !n.otherwise) return handleOps(n, pushed, id, env, f);
        const handled = opts.data && arms.length ? opOf.get(arms[0].variant) : undefined;
        // A match on the world's Console or Files (L145): its operations
        // answer and go on, and print is performed as the world's, so the
        // case below (operations that never return) would skip the match.
        if (handled === CONSOLE || handled === FILES) throw new Refused(`handles ${nm(handled)}, the world's, which isn't lowered yet: it runs in the evaluator`);
        if (handled && handled !== ABORT && arms.every((a) => opOf.get(a.variant) === handled) && !n.otherwise) {
          // A handler of another effect whose operations never return (C34):
          // a case on the operation it was given (the checker wants an arm
          // for each).
          const t = stype(zonk(id));
          if (!t) throw new Refused(`handles ${nm(handled)} with a value that is ${OTHER}`);
          const et = stype({ t: "con", id: handled, args: [] });
          if (!et || !isData(et)) throw new Refused(`handles ${nm(handled)}, whose operations take ${OTHER}`);
          if (!et.cases.every((c) => arms.some((a) => a.variant === c.variant))) throw new Refused(`handles only some of ${nm(handled)}'s operations`);
          const esc = escapeOf(handled);
          const reason = f.locals.push(et) - 1, save = f.locals.push("f64") - 1, s = f.locals.push(et) - 1;
          const body = expr(n.scrutinee, env, f, false);
          const cases = et.cases.map((c, ci): SExpr => {
            const a = arms.find((x) => x.variant === c.variant)!;
            let inner = new Map(env);
            const lets = a.binds.map((b, j) => {
              const i = f.locals.push(c.fields[j].t) - 1;
              inner = new Map(inner).set(b, i);
              return { i, value: { k: "field", rec: { k: "local", i: s }, t: et, c: ci, i: j } as SExpr };
            });
            return lets.reduceRight<SExpr>((e, l) => ({ k: "let", i: l.i, value: l.value, body: e }), expr(a.body, inner, f, false));
          });
          const arm: SExpr = { k: "case", scrut: { k: "local", i: reason }, s, t: et, arms: cases, result: t };
          return { k: "handle", body, reason, arm, t, save, esc };
        }
        // A match on an array's front (`array of List`'s match, C137 s3e)
        // whose some case takes the pair apart at once: an if on the
        // length, and the first item and the rest read as lets, with no
        // option or pair made and no search (C196: the pedal's reads).
        const front = frontMatch(n);
        if (opts.data && front) {
          const a = stype(zonk(front.array)), t = stype(zonk(id));
          if (a && isArray(a) && t) {
            const arr = f.locals.push(a) - 1, at: SExpr = { k: "local", i: arr };
            const inner = new Map(env), lets: { i: number; value: SExpr }[] = [];
            const [x, r] = front.pair.binds;
            if (x) { const i = f.locals.push(a.item) - 1; inner.set(x, i); lets.push({ i, value: { k: "rt", fn: `array.first.a${a.index}`, args: [at] } }); }
            if (r) { const i = f.locals.push(a) - 1; inner.set(r, i); lets.push({ i, value: { k: "rt", fn: `array.rest.a${a.index}`, args: [at] } }); }
            const some = lets.reduceRight<SExpr>((body, l) => ({ k: "let", i: l.i, value: l.value, body }), expr(front.pair.body, inner, f, tail));
            const cond: SExpr = { k: "rt", fn: "int.less", args: [{ k: "int", v: 0n }, { k: "rt", fn: `array.length.a${a.index}`, args: [at] }] };
            return { k: "let", i: arr, value: expr(front.array, env, f, false), body: { k: "if", cond, then: some, else: expr(front.none.body, env, f, tail), t } };
          }
        }
        const st = opts.records ? stype(zonk(n.scrutinee)) : null;
        if (st && isData(st)) {
          // Each case's arm, its fields as lets read from the scrutinee's local.
          const s = f.locals.push(st) - 1;
          const result = stype(zonk(id));
          if (!result) throw new Refused(`has a match whose value is ${OTHER}`);
          const arms2 = st.cases.map((c, ci): SExpr | null => {
            const a = arms.find((x) => x.variant === c.variant);
            if (!a) return n.otherwise ? expr(n.otherwise, env, f, tail) : null;
            let inner = new Map(env);
            const lets: { i: number; value: SExpr }[] = [];
            a.binds.forEach((b, j) => {
              const i = f.locals.push(c.fields[j].t) - 1;
              inner = new Map(inner).set(b, i);
              lets.push({ i, value: { k: "field", rec: { k: "local", i: s }, t: st, c: ci, i: j } });
            });
            return lets.reduceRight<SExpr>((body, l) => ({ k: "let", i: l.i, value: l.value, body }), expr(a.body, inner, f, tail));
          });
          return { k: "case", scrut: expr(n.scrutinee, env, f, false), s, t: st, arms: arms2, result };
        }
        if (st && isRecord(st) && arms.length === 1 && arms[0].variant === st.variant) {
          // Taking a record apart: its fields are lets.
          const r = f.locals.push(st) - 1;
          let inner = new Map(env);
          const lets: { i: number; value: SExpr }[] = [];
          arms[0].binds.forEach((b, j) => {
            const i = f.locals.push(st.fields[j].t) - 1;
            inner = new Map(inner).set(b, i);
            lets.push({ i, value: { k: "get", rec: { k: "local", i: r }, t: st, i: j } });
          });
          const body = lets.reduceRight<SExpr>((body, l) => ({ k: "let", i: l.i, value: l.value, body }), expr(arms[0].body, inner, f, tail));
          return { k: "let", i: r, value: expr(n.scrutinee, env, f, false), body };
        }
        // Otherwise only `if`: a match on Bool.
        if (!arms.every((a) => a.variant === TRUE || a.variant === FALSE)) throw new Refused("matches on data (needs a heap)");
        const arm = (v: Id) => arms.find((a) => a.variant === v)?.body ?? n.otherwise!;
        const t = stype(zonk(id));
        if (!t) throw new Refused(`has an if whose value is ${OTHER}`);
        return { k: "if", cond: expr(n.scrutinee, env, f, false), then: expr(arm(TRUE), env, f, tail), else: expr(arm(FALSE), env, f, tail), t };
      }
      case "fold": {
        if (!opts.data && opts.shader) { const st = stype(zonk(n.scrutinee)); if (st && isArray(st)) return shaderFold(n, id, st, env, f, tail); }
        if (!opts.data) throw new Refused("folds over data (needs a heap)");
        return fold(n, id, env, f, tail);
      }
      case "lambda": {
        if (!closures) throw new Refused("makes a function (that needs closures)");
        const t = stype(zonk(id));
        if (!t || !isFn(t)) throw new Refused(`makes a function of ${whyNot(zonk(id))}`);
        return lambda(n, t, env, f);
      }
      case "hole": throw new Refused("has a hole");
      default: throw new Refused(`has a ${n.kind}`);
    }
  }

  // `match front(array) { none → …; some(p) → match p { pair(x, r) → … } }`
  // with p read nowhere else: the array, the none case and the pair's case.
  function frontMatch(n: NodeOf<"match">): { array: Id; none: NodeOf<"arm">; pair: NodeOf<"arm"> } | null {
    const sc = code.nodes[n.scrutinee];
    if (!isCall(sc) || n.otherwise || n.arms.length !== 2) return null;
    const fn = code.nodes[sc.fn];
    if (fn?.kind !== "ref" || fn.target !== ARRAY_OPS.front) return null;
    const arms = n.arms.map((a) => code.nodes[a] as NodeOf<"arm">);
    const none = arms.find((a) => a.variant === NONE), some = arms.find((a) => a.variant === SOME);
    const p = some?.binds[0];
    const m = some && code.nodes[some.body];
    if (!none || !p || m?.kind !== "match" || m.otherwise || m.arms.length !== 1) return null;
    const ms = code.nodes[m.scrutinee];
    if (ms?.kind !== "ref" || ms.target !== p) return null;
    const pair = code.nodes[m.arms[0]] as NodeOf<"arm">;
    if (pair.variant !== PAIR_V) return null;
    if (subtree(code, pair.body).some((x) => { const r = code.nodes[x]; return r.kind === "ref" && r.target === p; })) return null;
    return { array: sc.args[0], none, pair };
  }

  // A builtin with no lowering of its own, for JavaScript from the core IR
  // only (C137c7, `host`): the evaluator's own, called by its id, as the
  // values are the evaluator's. Not one with effects past Choice and
  // Diverge (the evaluator's runtime would be needed), nor one taking or
  // giving a Bool inside data (a Bool is a boolean only at the top), but a
  // cell's operations: they keep a value without looking inside it, so it
  // is turned the evaluator's way going in and back coming out (`:deep`,
  // a looper's tracks, which are empty or not).
  function host(n: Call, target: Id, id: Id, env: Map<Id, number>, f: SFunc): SExpr {
    const sig = SIGS[target]?.(new Subst());
    const effs = sig?.t === "fn" ? info.subst.resolveRow(sig.eff).effs : [];
    const bad = effs.find((e) => e !== CHOICE && e !== DIVERGE && !(HOST_CELLS.has(target) && (e === CELLS || e === UPDATE)));
    if (bad) throw new Refused(`uses ${nm(target)}, which has ${nm(bad)} and isn't lowered yet`);
    const ts = [...n.args, id].map((a) => stype(zonk(a)));
    ts.forEach((t, i) => { if (!t) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk([...n.args, id][i]))}`); });
    const deep = ts.some((t) => typeof t === "object" && boolInside(t!));
    // One that hands the data to a function of ours (each, each of: a row's
    // item, as a view) isn't: what that function is given would be the
    // evaluator's, its Bools not turned (I328: the compiled outline's steps
    // read as undefined, every line done).
    // each and each of do since I331: their rows get views whose Bools
    // read as booleans (core-rt.ts cellFns).
    const handsOn = sig?.t === "fn" && sig.params.some((p) => p.t === "fn") && target !== CELL_OPS.each && target !== CELL_OPS.eachArray && target !== CELL_OPS.eachOf;
    if (ts.some((t) => severalInside(t!))) throw new Refused(`uses ${nm(target)} on a function with several answers, which the evaluator's can't call yet`);
    const t = ts[ts.length - 1]!;
    // A draw is given its site and what its two functions read (G9c).
    // Its instances may hold a Bool (G19b, a hailstone's chip): the frame
    // reads each leaf as a boolean or as the evaluator's True (gpu-frame.ts
    // put), and on the CPU only our own functions are given them.
    if (target === FRAME_OPS.draw && n.args.length === 4) {
      const caps = [...new Set([...refsIn(n.args[2]), ...refsIn(n.args[3])])].filter((b) => env.has(b));
      const site = drawSites.push({ site: drawSites.length, at: n.id, vertex: n.args[2], fragment: n.args[3], caps }) - 1;
      return { k: "rt", fn: `host:${target}`, args: [...n.args.map((a) => expr(a, env, f, false)), { k: "num", v: site }, ...caps.map((b): SExpr => ({ k: "local", i: env.get(b)! }))], host: { t, partial: false } };
    }
    if (deep && (!HOST_CELLS.has(target) || handsOn)) throw new Refused(`uses ${nm(target)} on data holding a Bool, which isn't lowered yet`);
    return { k: "rt", fn: `host:${target}${t === "i32" ? ":bool" : deep ? `:deep:${boolShapes(ts as LType[])}` : ""}`, args: n.args.map((a) => expr(a, env, f, false)), host: { t, partial: effs.includes(CHOICE) || !!STD_MANY[target] || target === CELL_OPS.read || target === CELL_OPS.readAt } };
  }
  // A relation run some way with one answer, for JavaScript from the core
  // IR (C137c11): the evaluator's solve (run.ts solveAnswers) gives the
  // binds' values, as one opaque value taken apart into locals, and the
  // body sees them. One with several answers is a search, not lowered yet.
  function solveUse(n: Use, env: Map<Id, number>, f: SFunc, tail: boolean): SExpr {
    const name = nm(useTarget(code.nodes, n));
    // Where the definition has no Choice and no search is around (the
    // checker found the solve always answers), its first answer is the one,
    // as in the evaluator. Otherwise the solver's answers are `one of` a
    // list of them made as it is read (core-js.ts; a periodic angle has no
    // end, nor may a backwards search), which spends the program's budget.
    // One the solver can't plan (a relation that can't be run this way) is
    // refused, so that definition is listed and the rest lower (impact's
    // `first touch by advancing`, lowered as a root of its own).
    let planned: boolean;
    try { planned = solvesOnce(code, n); } catch (e) { throw new Refused(`solves ${name}: ${(e as Error).message}`); }
    const once = planned || (!f.partial && !searching.get(f));
    // One that gives one answer or none (the solver's single direction, a
    // relational mode that's det or semidet and ends) is its answer, or
    // no answer here: no list of them, no chooser (C184, the pedal's tanh
    // and bands). The same answers, as one of a list of one or none is.
    const single = !once && atMostOne(code, n);
    // In port order (C147), as the evaluator computes them and core-js.ts's
    // solve reads them.
    const given = givenInOrder(code, n).map((k) => n.given[k]), binds = Object.values(bindsOf(n));
    // A Float32 is its number in compiled code (C373) and a record in the
    // solver's: one given or answered is turned at the border; one inside
    // data isn't lowered yet. A Bool is a boolean in compiled code and the
    // evaluator's True or False in the solver's: one inside data given or
    // answered is turned at the border along its type's paths (I443, json
    // printed run backwards: a Json may hold a json bool).
    const deepIn = (t: LType) => typeof t === "object" && boolInside(t);
    const f32In = (t: LType) => typeof t === "object" && !isFloat32(t) && float32Inside(t);
    const gts = given.map((g) => { const t = stype(zonk(g)); if (!t) throw new Refused(`solves ${name} given ${whyNot(zonk(g))}`); if (f32In(t)) throw new Refused(`solves ${name} given data holding a Float32, which isn't lowered yet`); return t; });
    const ts = binds.map((b) => { const t = stype(zonk(b)); if (!t) throw new Refused(`solves ${name} for ${whyNot(zonk(b))}`); if (f32In(t)) throw new Refused(`solves ${name} for data holding a Float32, which isn't lowered yet`); return t; });
    const all = f.locals.push("host") - 1;
    let inner = new Map(env);
    const lets = binds.map((b, j) => { const i = f.locals.push(ts[j]) - 1; inner = new Map(inner).set(b, i); return { i, value: { k: "rt", fn: `pick:${j}${ts[j] === "i32" ? ":bool" : isFloat32(ts[j]) ? ":f32" : deepIn(ts[j]) ? `:deep:${boolShapes([ts[j]])}` : ""}`, args: [{ k: "local", i: all }], host: { t: ts[j], partial: false } } as SExpr }; });
    const body = lets.reduceRight<SExpr>((e, l) => ({ k: "let", i: l.i, value: l.value, body: e }), expr(bodyOf(n), inner, f, tail));
    const args = given.map((g, j): SExpr => { const x = expr(g, env, f, false); return isFloat32(gts[j]) ? { k: "rt", fn: `f32box:${FLOAT32_V}`, args: [x], host: { t: "host", partial: false } } : deepIn(gts[j]) ? { k: "rt", fn: `boolbox:${boolShapes([gts[j]])}`, args: [x], host: { t: "host", partial: false } } : x; });
    const solved: SExpr = once || single
      ? { k: "rt", fn: `${single ? "solveOne" : "solve"}:${n.id}`, args, host: { t: "host", partial: single } }
      : { k: "choose", list: { k: "rt", fn: `solveAll:${n.id}`, args, host: { t: ANSWERS, partial: false } }, t: ANSWERS };
    return { k: "let", i: all, value: solved, body };
  }
  // A solve where nothing runs the solver at run time (WebAssembly, C):
  // its plan written out (solved.ts, C195), each answer rounded as the
  // solver rounds it (number clean). One way to an answer is written as
  // it is (C195a). Several ways (C195b): where the first answer is the
  // answer, each way is tried in the solver's order, the next where one
  // gives none; in a search, a way is chosen, as `one of` chooses, and an
  // answer an earlier way gave too is given once, as the solver's key
  // tells them apart.
  function writtenSolve(n: Use, env: Map<Id, number>, f: SFunc, tail: boolean): SExpr {
    const name = nm(useTarget(code.nodes, n));
    const no = new Refused("solves a relation (not in this profile yet)");
    let p: ReturnType<typeof planSolve>;
    try { p = planSolve(code, n); } catch { throw no; }
    if (p.mode === "relational") return modeSolve(n, env, f, tail);
    if (p.mode !== "solver" || p.status !== "solved" || !p.rel) throw no;
    const binds = bindsOf(n), keys = Object.keys(binds);
    if (keys.join() !== answerKeys(code, n).join()) throw no;
    const steps = writablePlan(p.rel as never, [...p.known], true);
    if (!steps) throw new Refused(`solves ${name} by a plan with numbers searched for (not in this profile yet)`);
    if (p.known.some((k) => !n.given[k] || stype(zonk(n.given[k])) !== "f64") || keys.some((k) => stype(zonk(binds[k])) !== "f64")) throw new Refused(`solves ${name} for something other than Float64s`);
    let planned: boolean;
    try { planned = solvesOnce(code, n); } catch (e) { throw new Refused(`solves ${name}: ${(e as Error).message}`); }
    const once = planned || (!f.partial && !searching.get(f)) || firstOnly.has(n.id);
    // A family of answers (angle + 2πk), where only the first is taken:
    // the solver's stream gives level 0's first answer (every k 0), or,
    // with none there, level 1's (each k 0, 1 or −1), or none, since a
    // level after one with nothing new isn't tried. A case the equations
    // leave free stops, saying so.
    const periodic = steps.some((s) => s.type === "solve" && s.branches.some((b) => b.params.length));
    const leftFree = steps.some((s) => s.type === "solve" && s.branches.some((b) => b.free.some(live)));
    if (periodic && !once) throw new Refused(`solves ${name} for a family of answers (plus 2πk) in a search (not in this profile yet)`);
    if (leftFree && !opts.data) throw new Refused(`solves ${name}, which may leave a value free, and a shader can't stop`);
    const wr: Written = periodic || leftFree ? {
      periodic: periodic ? [0] : undefined, eqs: (p.rel as unknown as { eqs: { lhs: never; rhs: never }[] }).eqs,
      free: leftFree ? () => ({ k: "abort", reason: { k: "text", v: `solving ${name} this way leaves a value free, which this profile can't give yet` } }) : undefined,
    } : {};
    const many = steps.filter((s) => s.type === "solve" && (s.branches.length > 1 || s.branches.some((b) => b.params.length))).length;
    if (many && !opts.data) throw new Refused(`solves ${name} with several ways, which a shader can't try`);
    if (many > 1 && !once) throw new Refused(`solves ${name} with several ways at more than one step, in a search (not in this profile yet)`);
    const vars = new Map<string, number>();
    const at = (v: string) => { let i = vars.get(v); if (i === undefined) vars.set(v, (i = f.locals.push("f64") - 1)); return i; };
    const known = p.known.map((k) => ({ i: at(k), value: expr(n.given[k], env, f, false) }));
    let inner = new Map(env);
    const answers = keys.map((k) => { const i = f.locals.push("f64") - 1; inner = new Map(inner).set(binds[k], i); return { i, v: at(k), name: k }; });
    const clean = (x: SExpr, name: string): SExpr => ({ k: "call", fn: cleanFn(!maybeNoise(steps, name)), args: [x], tail: false });
    const answered = (): SExpr => answers.reduceRight<SExpr>((e, a) => ({ k: "let", i: a.i, value: clean({ k: "local", i: a.v }, a.name), body: e }), expr(bodyOf(n), inner, f, tail));
    // Where a way gives no answer: none, in a search or a partial function;
    // otherwise the evaluator's abort, which a shader (no data) can't print.
    const fail = (): SExpr => {
      if (f.partial || searching.get(f)) return { k: "fail" };
      if (!opts.data) throw new Refused(`solves ${name}, which may give no answer, and a shader can't stop`);
      return { k: "abort", reason: { k: "text", v: `solving ${name} this way gives exactly one answer, and it gave none` } };
    };
    const t = stype(zonk(n.id))!;
    const NONE: SExpr = { k: "fail" };
    const attempt = (body: SExpr, ok: (res: number) => SExpr, otherwise: SExpr, at: LType): SExpr => { const res = f.locals.push("f64") - 1; return { k: "attempt", body, res, ok: ok(res), otherwise, t: at }; };
    let written: SExpr;
    try {
      if (!many) written = writtenSteps(steps, at, answered, fail, t, undefined, undefined, { ...wr, torn: once || !opts.data ? undefined : (s, ks, values) => {
        // A tear (torn.ts): one of its roots, closest to 0 first.
        const LF = stype({ t: "con", id: LIST, args: [{ t: "con", id: NUMBER, args: [] }] }) as DType;
        const key = `torn ${JSON.stringify([s.residual, s.tear, ks])}`;
        let fn = index.get(key);
        if (fn === undefined) index.set(key, (fn = tornRoots(s, ks, LF, writtenExpr, (g) => funcs.push(g) - 1, (x) => `${x} isn't known before the tear`)));
        return { k: "choose", list: { k: "call", fn, args: values, tail: false }, t: LF };
      } });
      else if (once) {
        // The ways tried in order, to the first that gets to the end.
        const level = (ks?: number[]) => writtenSteps(steps, at, () => ({ k: "num", v: 1 }), () => NONE, "f64",
          (_, each) => each.reduceRight<SExpr>((otherwise, body) => attempt(body, (r) => ({ k: "local", i: r }), otherwise, "f64"), NONE), undefined, { ...wr, periodic: ks });
        const tried = periodic ? attempt(level([0]), (r) => ({ k: "local", i: r }), level([0, 1, -1]), "f64") : level(wr.periodic);
        written = attempt(tried, () => answered(), fail(), t);
      } else {
        // One way chosen; an answer is the solver's only where no earlier
        // way gets to the end with the same key.
        const ports = (p.rel as { ports: string[] }).ports.filter((x) => !p.known.includes(x));
        const fresh = () => f.locals.push("f64") - 1;
        const earlier = (path: number[]): SExpr[] => Array.from({ length: path[0] }, (_, w) => {
          const mine = new Map<string, number>(p.known.map((k) => [k, at(k)]));
          const again = (v: string) => { let i = mine.get(v); if (i === undefined) mine.set(v, (i = fresh())); return i; };
          const same = (): SExpr => ports.map((x) => (rest: SExpr) => roundedKey(clean({ k: "local", i: at(x) }, x), fresh, (a) => roundedKey(clean({ k: "local", i: again(x) }, x), fresh, (b) => ({ k: "if", cond: { k: "op", op: "equal", args: [a, b] }, then: rest, else: NONE, t: "f64" }))))
            .reduceRight<SExpr>((rest, test) => test(rest), { k: "num", v: 1 });
          return attempt(writtenSteps(steps, again, same, () => NONE, "f64", undefined, [w], wr), () => ({ k: "num", v: 1 }), { k: "num", v: 0 }, "f64");
        });
        const LF = stype({ t: "con", id: LIST, args: [{ t: "con", id: NUMBER, args: [] }] }) as DType;
        const c = LF.cases.findIndex((x) => x.variant === CONS);
        written = writtenSteps(steps, at, (path) => earlier(path).reduceRight<SExpr>((rest, seen) => ({ k: "if", cond: { k: "op", op: "equal", args: [seen, { k: "num", v: 1 }] }, then: NONE, else: rest, t }), answered()), fail, t, (_, each) => {
          const w = f.locals.push("f64") - 1;
          const list: SExpr = { k: "list", t: LF, c, items: each.map((_, k) => ({ k: "num", v: k })), item: f.locals.push("f64") - 1, acc: f.locals.push(LF) - 1 };
          const pick = each.slice(0, -1).reduceRight<SExpr>((rest, e, k) => ({ k: "if", cond: { k: "op", op: "equal", args: [{ k: "local", i: w }, { k: "num", v: k }] }, then: e, else: rest, t }), each.at(-1)!);
          return { k: "let", i: w, value: { k: "choose", list, t: LF }, body: pick };
        }, undefined, wr);
      }
    } catch (e) { if (e instanceof NotWritten) throw new Refused(`solves ${name} with ${e.message} (not in this profile yet)`); throw e; }
    return known.reduceRight<SExpr>((e, k) => ({ k: "let", i: k.i, value: k.value, body: e }), written);
  }
  // for some(x, y => r(a, x, b, y)), r a predicate the solver reads as
  // equations, its unknowns the lambda's own inputs (C195; physics' for
  // some y, angle: polar(1, y, 2, angle)), on WebAssembly and C: whether
  // r solved for them has an answer. The solver's stream has one if level
  // 1 has (each k 0, 1 or −1, so level 0 too), since a level after one
  // with nothing new isn't tried; a variable left free is an answer.
  function existsSolve(id: Id, n: Call, env: Map<Id, number>, f: SFunc): SExpr {
    const no = (why: string) => new Refused(`uses for some ${why} (not in this profile yet)`);
    const lam = unknownsNamed(code, n.args[0]);
    if (!lam) throw no("on a function not written in place");
    const { params } = lam;
    const call = code.nodes[lam.body];
    const callee = call && isCall(call) ? code.nodes[call.fn] : undefined;
    if (!call || !isCall(call) || callee?.kind !== "ref") throw no("on something other than one relation's call");
    let r: ReturnType<typeof relationFor>;
    try { r = relationFor(code, callee.target); } catch { throw no(`on ${nm(callee.target)}, which doesn't read as equations`); }
    const { rel } = r as unknown as { rel: { ports: string[]; eqs: { lhs: never; rhs: never }[] } };
    if (!r.predicate || call.args.length !== rel.ports.length) throw no(`on ${nm(callee.target)}, which isn't a predicate the solver reads`);
    const isParam = (a: Id) => { const m = code.nodes[a]; return m?.kind === "ref" && params.includes(m.target); };
    const unknown = call.args.map(isParam);
    const mine = call.args.filter(isParam).map((a) => (code.nodes[a] as NodeOf<"ref">).target);
    if (new Set(mine).size !== params.length || mine.length !== params.length) throw no(`whose inputs aren't each one of ${nm(callee.target)}'s`);
    if (call.args.some((a, i) => !unknown[i] && subtree(code, a).some((x) => { const m = code.nodes[x]; return m?.kind === "ref" && params.includes(m.target); })))
      throw no(`reading its inputs other than as ${nm(callee.target)}'s`);
    const known = rel.ports.filter((_, i) => !unknown[i]);
    if (call.args.some((a, i) => !unknown[i] && stype(zonk(a)) !== "f64")) throw no(`on something other than Float64s`);
    const steps = writablePlan(rel as never, known, true);
    if (!steps) throw no(`on ${nm(callee.target)}, solved by a plan with numbers searched for`);
    const vars = new Map<string, number>();
    const at = (v: string) => { let i = vars.get(v); if (i === undefined) vars.set(v, (i = f.locals.push("f64") - 1)); return i; };
    const values = call.args.flatMap((a, i) => (unknown[i] ? [] : [{ i: at(rel.ports[i]), value: expr(a, env, f, false) }]));
    const NONE: SExpr = { k: "fail" }, yes: SExpr = { k: "num", v: 1 };
    const attempt = (body: SExpr, otherwise: SExpr): SExpr => { const res = f.locals.push("f64") - 1; return { k: "attempt", body, res, ok: { k: "local", i: res }, otherwise, t: "f64" }; };
    let found: SExpr;
    try {
      found = writtenSteps(steps, at, () => yes, () => NONE, "f64", (_, each) => each.reduceRight<SExpr>((otherwise, body) => attempt(body, otherwise), NONE), undefined,
        { periodic: [0, 1, -1], free: () => yes, eqs: rel.eqs });
    } catch (e) { if (e instanceof NotWritten) throw no(`on ${nm(callee.target)}, solved with ${e.message}`); throw e; }
    // Every answer of such a plan is found or ruled out, so it's never unknown.
    const t = stype(zonk(id)); if (!t) throw no(`as ${whyNot(zonk(id))}`);
    const says = (v: Id): SExpr => build(v, zonk(id), []);
    const answer: SExpr = { k: "if", cond: { k: "op", op: "equal", args: [attempt(found, { k: "num", v: 0 }), yes] }, then: says(VERDICT_V.yes), else: says(VERDICT_V.no), t };
    return values.reduceRight<SExpr>((e, k) => ({ k: "let", i: k.i, value: k.value, body: e }), answer);
  }
  // A solve the relational interpreter runs, in a mode with one answer or
  // none (det, semidet) whose plan is fixed before it runs (compiler/src/
  // modes.ts writes the same plan as JavaScript; C195): a function per
  // definition and known ports, taking them and giving the others, with
  // no answer where the plan's way fails. Each goal is a value worked out,
  // a test, or a value taken apart.
  function modeSolve(n: Use, env: Map<Id, number>, f: SFunc, tail: boolean): SExpr {
    const name = nm(useTarget(code.nodes, n));
    const no = (why: string) => new Refused(`solves ${name} by the relational interpreter (${why}; not in this profile yet)`);
    if (!opts.data) throw no("a shader");
    modeAn ??= analyzer(code, names);
    const v = modeAn.ofSolve(n);
    // Equations solved together are written as the solver's plan for them
    // (modePlan's together); other goals ordered at run time aren't.
    if (!v || !v.ends || v.stuck.length || v.dynamic.some((d) => !d.startsWith("equations solved together"))) throw no("its plan isn't fixed before it runs");
    const d = determinism(v.answers);
    // Several answers (backwards' magnitude): in a search, one of the
    // list of every answer, in the interpreter's order (C195).
    const several = d !== "det" && d !== "semidet";
    if (several && !(f.partial || searching.get(f))) throw no("it may have several answers, outside a search");
    const def = code.nodes[useTarget(code.nodes, n)];
    if (def?.kind !== "def") {
      if (useTarget(code.nodes, n) === S.concat && several && Object.keys(n.given).join() === "out") return cutsSolve(n, env, f, tail);
      throw no("not a definition");
    }
    const lam = code.nodes[def.body!] as NodeOf<"lambda">;
    const portOf = (k: string) => (k === "out" ? "out" : String(lam.params.indexOf(k)));
    const known = givenInOrder(code, n);
    const ins = modeOrder(known.map(portOf));
    if (ins.includes("-1")) throw no("a port it doesn't have");
    let m: { fn: number; outs: string[] };
    // A function given as a definition (map's change = square): the mode
    // function is the one for it, which calls it run backwards.
    const fixed: Record<string, Id> = {};
    for (const k of known) { const x = code.nodes[n.given[k]]; const d = x?.kind === "ref" ? code.nodes[x.target] : undefined; if (d?.kind === "def" && d.body && code.nodes[d.body]?.kind === "lambda") fixed[portOf(k)] = d.id; }
    // Several answers: relate.ts's stream of them, every one taken in
    // order (C195h).
    let listed: DType | undefined, streamed: number | undefined;
    const solveAt = modeAt(def.id, [...known.map((k): [string, Id] => [portOf(k), n.given[k]]), ...Object.entries(bindsOf(n)).map(([k, b]): [string, Id] => [portOf(k), b])]);
    try {
      if (several) {
        const s = modeStream(def.id, ins, fixed, solveAt);
        m = { fn: s.fn, outs: s.outs };
        const portNode = (p: string) => (p === "out" ? lam.body : lam.params[Number(p)]);
        const oneT: Type = withAt(solveAt, () => s.outs.length === 1 ? zonk(portNode(s.outs[0])) : { t: "con", id: tupleType(s.outs.length), args: s.outs.map((p) => zonk(portNode(p))) });
        const lt = stype({ t: "con", id: LIST, args: [oneT] });
        if (!lt || !isData(lt)) throw new ModeUnsupported("its answers as a list");
        listed = lt;
        streamed = allOfFn(lt);
        if (dropChecks.some((x) => dropping.has(x))) throw new ModeUnsupported("an answer left with an unknown, with more goals after it");
      } else m = modeFn(def.id, ins, false, fixed, solveAt);
    } catch (e) { if (e instanceof ModeUnsupported) throw no(e.message); throw e; }
    const one = listed ? listed.cases.find((x) => x.variant === CONS)!.fields[0].t : funcs[m.fn].result;
    const res = f.locals.push(one) - 1;
    let inner = new Map(env);
    const binds = bindsOf(n);
    const lets = Object.entries(binds).map(([k, b]) => {
      const j = m.outs.indexOf(portOf(k)), t = m.outs.length === 1 ? one : (one as RType).fields[j].t;
      const i = f.locals.push(t) - 1;
      inner = new Map(inner).set(b, i);
      const r: SExpr = { k: "local", i: res };
      return { i, value: m.outs.length === 1 ? r : { k: "get", rec: r, t: one as RType, i: j } as SExpr };
    });
    const t = stype(zonk(n.id))!;
    const body = lets.reduceRight<SExpr>((e, l) => ({ k: "let", i: l.i, value: l.value, body: e }), expr(bodyOf(n), inner, f, tail));
    const call0: SExpr = { k: "call", fn: m.fn, args: ins.filter((p) => !(p in fixed)).map((p) => expr(n.given[known[known.map(portOf).indexOf(p)]], env, f, false)), tail: false };
    const call: SExpr = streamed !== undefined ? { k: "call", fn: streamed, args: [call0], tail: false } : call0;
    if (listed) return { k: "let", i: res, value: { k: "choose", list: call, t: listed }, body };
    if (d === "det") return { k: "let", i: res, value: call, body };
    const none: SExpr = f.partial || searching.get(f) ? { k: "fail" } : { k: "abort", reason: { k: "text", v: `solving ${name} this way gives exactly one answer, and it gave none` } };
    return { k: "attempt", body: call, res, ok: body, otherwise: none, t };
  }
  // Text joined run backwards with neither side known (backwards' cuts),
  // in a search: one of every cut of the text in two, the shortest first
  // side first, as the relational interpreter gives them.
  // Every cut of a text in two, as a list of pairs, the shortest first
  // side first: cuts(t, i, later), the cuts at i and before, before later.
  function cutsFn(): { fn: number; lt: DType; pair: RType } {
    const pair = stype({ t: "con", id: tupleType(2), args: [{ t: "con", id: STRING, args: [] }, { t: "con", id: STRING, args: [] }] });
    const lt = stype({ t: "con", id: LIST, args: [{ t: "con", id: tupleType(2), args: [{ t: "con", id: STRING, args: [] }, { t: "con", id: STRING, args: [] }] }] });
    if (!pair || !isRecord(pair) || !lt || !isData(lt)) throw new Refused("solves join text for its cuts, as a list of pairs of texts (not in this profile yet)");
    const key = "text.cuts";
    let fn = index.get(key);
    if (fn === undefined) {
      // cuts(t, i, later): the cuts at i and before, before later.
      const g: SFunc = { def: "", name: "join text backwards, every answer", params: ["text", "int", lt], result: lt, locals: ["text", "int", lt], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
      index.set(key, (fn = funcs.push(g) - 1));
      const t: SExpr = { k: "local", i: 0 }, i: SExpr = { k: "local", i: 1 };
      const cut: SExpr = { k: "make", t: pair, args: [{ k: "rt", fn: "text.slice", args: [t, { k: "int", v: 0n }, i] }, { k: "rt", fn: "text.slice", args: [t, i, { k: "rt", fn: "text.length", args: [t] }] }] };
      g.body = { k: "if", cond: { k: "rt", fn: "int.less", args: [i, { k: "int", v: 0n }] }, then: { k: "local", i: 2 },
        else: { k: "call", fn, args: [t, { k: "rt", fn: "int.sub", args: [i, { k: "int", v: 1n }] }, { k: "new", t: lt, c: lt.cases.findIndex((x) => x.variant === CONS), args: [cut, { k: "local", i: 2 }] }], tail: true }, t: lt };
    }
    return { fn, lt, pair };
  }
  function cutsSolve(n: Use, env: Map<Id, number>, f: SFunc, tail: boolean): SExpr {
    const { fn, lt, pair } = cutsFn();
    const text = f.locals.push("text") - 1, res = f.locals.push(pair) - 1;
    const all: SExpr = { k: "call", fn, args: [{ k: "local", i: text }, { k: "rt", fn: "text.length", args: [{ k: "local", i: text }] }, { k: "new", t: lt, c: lt.cases.findIndex((x) => x.variant === NIL), args: [] }], tail: false };
    let inner = new Map(env);
    const lets = Object.entries(bindsOf(n)).map(([k, b]) => {
      const i = f.locals.push("text") - 1;
      inner = new Map(inner).set(b, i);
      return { i, value: { k: "get", rec: { k: "local", i: res }, t: pair, i: Number(k) } as SExpr };
    });
    if (lets.length !== Object.keys(bindsOf(n)).length || Object.keys(bindsOf(n)).some((k) => k !== "0" && k !== "1")) throw new Refused("solves join text for something other than its two sides (not in this profile yet)");
    const body = lets.reduceRight<SExpr>((e, l) => ({ k: "let", i: l.i, value: l.value, body: e }), expr(bodyOf(n), inner, f, tail));
    return { k: "let", i: text, value: expr(n.given.out, env, f, false), body: { k: "let", i: res, value: { k: "choose", list: all, t: lt }, body } };
  }
  // A fold one level down run backwards (an unfold goal), every answer:
  // its arms' plan as a function of the end known (its part, or its
  // result) and of the values from outside the fold the plan reads, giving
  // the list of the other end's values, in order.
  function unfoldFn(an: ReturnType<typeof analyzer>, e: Extract<ModePlanT["steps"][number], { k: "unfold" }>, known: "part" | "result", outside: Id[], outsideT: LType[], fixed?: Map<Id, Id>): number {
    const key = `unfold ${e.fold} ${known} ${outside.join(",")} ${[...fixed ?? []].join(";")}@${atKey(atNow())}`;
    if (index.has(key)) return index.get(key)!;
    const portOf = (w: "part" | "result") => `${e.fold}#${w === "part" ? "part" : "out"}` as Id;
    const typeOf = (x: Id) => { const t = stype(zonk(x)); if (!t || t === "host") throw new ModeUnsupported(`a port of type ${whyNot(zonk(x))}`); return t; };
    const inT = typeOf(known === "part" ? e.part : e.result), outNode = known === "part" ? e.result : e.part;
    const lt = stype({ t: "con", id: LIST, args: [zonk(outNode)] });
    if (!lt || !isData(lt)) throw new ModeUnsupported("an unfold's answers as a list");
    const g: SFunc = { def: "", name: `${nm(e.fold)} one level down, every answer`, params: [inT, ...outsideT], result: lt, locals: [inT, ...outsideT], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const shaped = shapes.length, at = funcs.push(g) - 1;
    index.set(key, at);
    if (fixed) fixedOf.set(g, fixed);
    try {
      const env0 = new Map<Id, number>([[an.slot(portOf(known)), 0], ...outside.map((x, j): [Id, number] => [x, j + 1])]);
      const other = an.slot(portOf(known === "part" ? "result" : "part"));
      const done = (env: Map<Id, number>, h: SFunc): SExpr => {
        const v = env.get(other);
        if (v === undefined) throw new ModeUnsupported("an unfold's other end is never found");
        return { k: "new", t: lt, c: lt.cases.findIndex((x) => x.variant === CONS), args: [{ k: "local", i: v }, { k: "local", i: collecting.get(h)! }] };
      };
      const none = g.locals.push(lt) - 1, r = g.locals.push(lt) - 1;
      collecting.set(g, none);
      g.body = { k: "let", i: none, value: { k: "new", t: lt, c: lt.cases.findIndex((x) => x.variant === NIL), args: [] }, body: { k: "attempt", body: modePlan(an, e.plan(), env0, done, g), res: r, ok: { k: "local", i: r }, otherwise: { k: "local", i: none }, t: lt } };
    } catch (x) { undoFrom(at, shaped); throw x; }
    return at;
  }
  // The mode function for def with these ports known: its index, and the
  // ports it gives, in order (one as itself, several as a tuple).
  // A relation's type variables where it's used (joined, for lists of
  // anything, called on Ints): each port's type in the definition against
  // its type there, as func binds a generic definition's (C195h).
  function modeAt(def: Id, ports: [string, Id][]): At {
    const lam = code.nodes[(code.nodes[def] as NodeOf<"def">).body!] as NodeOf<"lambda">;
    const types: At = new Map();
    if (lam?.kind !== "lambda") return types;
    for (const [p, x] of ports) { const raw = info.typeOf.get(p === "out" ? lam.body : lam.params[Number(p)]); if (raw) bindVars(info.subst.zonk(raw), zonk(x), types); }
    return types;
  }
  const atKey = (types: At) => [...types].map(([v, x]) => `${v}=${"t" in x ? show(x) : `{${x.effs.join(",")}}`}`).sort().join(",");
  // Written at the types it's used at, `at` theirs while it is.
  function withAt<R>(types: At, f: () => R): R {
    const outer = at;
    at = types;
    try { return f(); } finally { at = outer; }
  }
  function modeFn(def: Id, ins: string[], all = false, fixed: Record<string, Id> = {}, types: At = new Map()): { fn: number; outs: string[] } {
    return withAt(types, () => modeFnAt(def, ins, all, fixed));
  }
  function modeFnAt(def: Id, ins: string[], all: boolean, fixed: Record<string, Id>): { fn: number; outs: string[] } {
    const lam = code.nodes[(code.nodes[def] as NodeOf<"def">).body!] as NodeOf<"lambda">;
    if (lam?.kind !== "lambda") throw new ModeUnsupported("not a function");
    const portNode = (p: string) => (p === "out" ? lam.body : lam.params[Number(p)]);
    const outs = [...lam.params.map((_, i) => String(i)), "out"].filter((p) => !ins.includes(p));
    const key = `mode${all ? "s" : ""}:${def}|${ins.join(",")}${Object.entries(fixed).map(([p, d]) => `|${p}=${d}`).join("")}@${atKey(atNow())}`;
    if (index.has(key)) return { fn: index.get(key)!, outs };
    const typeOf = (x: Id) => { const t = stype(zonk(x)); if (!t || t === "host") throw new ModeUnsupported(`a port of type ${whyNot(zonk(x))}`); return t; };
    // A function given as a definition isn't passed: the plan calls it.
    const params = ins.filter((p) => !(p in fixed)).map((p) => typeOf(portNode(p)));
    const one: LType = outs.length === 1 ? typeOf(portNode(outs[0])) : stype({ t: "con", id: tupleType(outs.length), args: outs.map((p) => zonk(portNode(p))) })!;
    if (!one) throw new ModeUnsupported("its answers as a tuple");
    const oneT: Type = outs.length === 1 ? zonk(portNode(outs[0])) : { t: "con", id: tupleType(outs.length), args: outs.map((p) => zonk(portNode(p))) };
    const listed = all ? stype({ t: "con", id: LIST, args: [oneT] }) : undefined;
    if (all && (!listed || !isData(listed))) throw new ModeUnsupported("its answers as a list");
    const result: LType = all ? listed! : one;
    const g: SFunc = { def: "", name: `${nm(def)} backwards${all ? ", every answer" : ""}`, params, result, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true, partial: !all };
    const shaped = shapes.length, at = funcs.push(g) - 1;
    index.set(key, at);
    try {
      const an = modeAn!;
      fixedOf.set(g, new Map(Object.entries(fixed).map(([p, d]) => [an.slot(portNode(p)), d])));
      const plan = an.planOf({ k: "def", id: def }, { known: ins, spec: [] });
      const env0 = new Map<Id, number>(ins.filter((p) => !(p in fixed)).map((p, i) => [an.slot(portNode(p)), i]));
      const done = (env: Map<Id, number>, h: SFunc): SExpr => {
        const vs = outs.map((p) => env.get(an.slot(portNode(p))));
        if (vs.some((x) => x === undefined)) throw new ModeUnsupported("a port is never found");
        const ls = vs.map((i) => ({ k: "local", i: i! }) as SExpr);
        const answer: SExpr = outs.length === 1 ? ls[0] : { k: "make", t: one as RType, args: ls };
        if (!all) return answer;
        // Every answer: this one before those after it.
        const lt = listed as DType;
        return { k: "new", t: lt, c: lt.cases.findIndex((x) => x.variant === CONS), args: [answer, { k: "local", i: collecting.get(h)! }] };
      };
      if (!all) g.body = modePlan(an, plan, env0, done, g);
      else {
        const lt = listed as DType, none = g.locals.push(lt) - 1, r = g.locals.push(lt) - 1;
        collecting.set(g, none);
        g.body = { k: "let", i: none, value: { k: "new", t: lt, c: lt.cases.findIndex((x) => x.variant === NIL), args: [] }, body: { k: "attempt", body: modePlan(an, plan, env0, done, g), res: r, ok: { k: "local", i: r }, otherwise: { k: "local", i: none }, t: lt } };
      }
    } catch (e) { undoFrom(at, shaped); throw e; }
    return { fn: at, outs };
  }
  // ---------------------------------------------------------- answer streams
  // relate.ts's search, written out (C195h; Ersagun 2026-11-12: compiled
  // code gives the interpreter's own order). A stream is no answer, an
  // answer and the rest, or a pause (a suspension) and the rest; mplus
  // takes the other stream's turn at a pause, and bind runs a goal on each
  // answer, both as relate.ts has them. The order of answers depends on
  // where the pauses are and on how the binds nest: relate.ts conj nests
  // them to the left (bind(bind(a, g), h)), which gives another order than
  // to the right, so a plan is written as segments, each ending at a goal
  // with several answers or a pause, and the segments are bound in turn.
  // A goal with at most one answer and no pause is the same either way,
  // so each runs inside its segment.
  type Closure = { fn: number; shape: number; t: FType };
  type Kit = { st: DType; th: FType; mplus: number; empty: SExpr; asAny: Closure; forced: Closure; forceLater: number; fromAny: { i: number }; made: [number, SFunc][] };
  const kits = new Map<string, Kit>();
  const plainFn = (params: LType[], result: LType): FType => {
    const key = `fn(${params.map(keyOf).join(",")})>${keyOf(result)}`;
    if (!fns.has(key)) fns.set(key, { key, params, result });
    return fns.get(key)!;
  };
  // A function written here as a closure's code: caps then params.
  function closureFn(name: string, t: FType, capsT: LType[], body: (h: SFunc, caps: number[], params: number[]) => SExpr): { fn: number; shape: number; t: FType } {
    const shape = shapes.push({ t, caps: capsT }) - 1;
    const h: SFunc = { def: "", name, params: [t, ...t.params], result: t.result, locals: [t, ...t.params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const hi = funcs.push(h) - 1;
    closureCode.add(hi);
    const cl = capsT.map((c) => h.locals.push(c) - 1);
    const b = body(h, cl, t.params.map((_, j) => j + 1));
    h.body = cl.reduceRight<SExpr>((acc, l, j) => ({ k: "let", i: l, value: { k: "cap", t, shape, i: j }, body: acc }), b);
    return { fn: hi, shape, t };
  }
  const closed = (c: { fn: number; shape: number; t: FType }, caps: SExpr[]): SExpr => ({ k: "closure", t: c.t, fn: c.fn, shape: c.shape, caps });
  const lc = (i: number): SExpr => ({ k: "local", i });
  const force = (h: SFunc, th: FType, x: SExpr, tail = false): SExpr => ({ k: "apply", fn: x, t: th, args: [], tail, tmp: h.locals.push(th) - 1 });
  const STREAM_NIL = "\u0000stream.none", STREAM_ANS = "\u0000stream.answer", STREAM_PAUSE = "\u0000stream.pause", STREAM_LATER = "\u0000stream.later";
  // A pause binds were put after: relate.ts's Later (I221). A stream of
  // T's has a fourth case, later(under, goals): the suspension underneath,
  // as a thunk of any stream, and the binds waiting on it, as data. bind
  // on a pause adds its goal to the list instead of wrapping a closure
  // round it, so a long list read back (a bind on a bind on … a pause, one
  // per item) is forced in a loop, not one call per item, and a pause met
  // again carries its goals along as they are. That needs one type for
  // every stream (any), one for every bind (a frame, one case per bind's
  // types) and the goals themselves (none, one goal after those before it,
  // or two runs one after the other), made once and kept when a refused
  // definition's functions are undone; the functions that look at every
  // case are written when lowering ends (finishStreams).
  type Later = { any: DType; frame: DType; goals: DType; susp: DType; frames: DType; stack: DType; th: FType };
  let laterT: Later | null = null;
  const dataOf = (key: string, name: string): DType => { const d: DType = { key, name, def: "", cases: [] }; datas.set(key, d); return d; };
  function laterTypes(): Later {
    if (laterT) return laterT;
    const any = dataOf("stream.any", "AnyStream"), frame = dataOf("stream.frame", "Frame"), goals = dataOf("stream.goals", "Goals");
    const th = plainFn([], any);
    goals.cases.push({ variant: "\u0000goals.none", name: "none", fields: [] }, { variant: "\u0000goals.one", name: "one", fields: [{ name: "goal", t: frame }, { name: "before", t: goals }] }, { variant: "\u0000goals.two", name: "two", fields: [{ name: "first", t: goals }, { name: "then", t: goals }] });
    const susp = dataOf("stream.suspended", "Suspended");
    susp.cases.push({ variant: "\u0000susp.no", name: "no", fields: [] }, { variant: "\u0000susp.yes", name: "yes", fields: [{ name: "under", t: th }, { name: "goals", t: goals }] }, { variant: "\u0000susp.stack", name: "yes, for the stack", fields: [{ name: "under", t: th }, { name: "goals", t: goals }] });
    const frames = dataOf("stream.frames", "Frames");
    frames.cases.push({ variant: "\u0000frames.none", name: "none", fields: [] }, { variant: "\u0000frames.more", name: "more", fields: [{ name: "frame", t: frame }, { name: "rest", t: frames }] });
    const stack = dataOf("stream.goalStack", "GoalStack");
    stack.cases.push({ variant: "\u0000gstack.none", name: "none", fields: [] }, { variant: "\u0000gstack.more", name: "more", fields: [{ name: "goals", t: goals }, { name: "rest", t: stack }] });
    return (laterT = { any, frame, goals, susp, frames, stack, th });
  }
  // A mode plan's function that couldn't be written undone, with every
  // function made for it since (its binds, their closures' code, kits): a
  // pop took only the last, so a bind's code kept a closure of a function
  // gone, whose place the next one took (larder's make entry of, called
  // as a bind's rest: I374).
  const undoFrom = (i: number, shaped: number) => {
    funcs.splice(i);
    shapes.splice(shaped);
    for (const [d2, j] of index) if (j >= i) index.delete(d2);
    for (const j of closureCode) if (j >= i) closureCode.delete(j);
    for (const j of passingCode) if (j >= i) passingCode.delete(j);
  };
  // A function made here that may be undone with a refused definition:
  // live while it is still where it was put.
  const stillThere = (i: number, f: SFunc) => funcs[i] === f;
  const innerFn = (name: string, params: LType[], result: LType): { i: number; f: SFunc } => {
    const f: SFunc = { def: "", name, params, result, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    return { i: funcs.push(f) - 1, f };
  };
  // The stream of T's: its type and a thunk's (kept), and its functions:
  // mplus, the thunk of none, any stream from a pause, a later forced.
  type KitType = { st: DType; th: FType; any: number; T: LType };
  const kitTypes = new Map<string, KitType>();
  function kit(T: LType): Kit {
    const key = `stream<${keyOf(T)}>`;
    const had = kits.get(key);
    if (had && had.made.every(([i, f]) => stillThere(i, f))) return had;
    const L = laterTypes();
    let kt = kitTypes.get(key);
    if (!kt) {
      const st: DType = { key, name: "Stream", def: "", cases: [] };
      datas.set(key, st);
      const th = plainFn([], st);
      st.cases.push({ variant: STREAM_NIL, name: "none", fields: [] }, { variant: STREAM_ANS, name: "answer", fields: [{ name: "value", t: T }, { name: "rest", t: th }] }, { variant: STREAM_PAUSE, name: "pause", fields: [{ name: "later", t: th }] }, { variant: STREAM_LATER, name: "later", fields: [{ name: "under", t: L.th }, { name: "goals", t: L.goals }] }, { variant: STREAM_LATER + ", for the stack", name: "later, for the stack", fields: [{ name: "under", t: L.th }, { name: "goals", t: L.goals }] });
      const any = L.any.cases.push({ variant: `\u0000any.${key}`, name: key, fields: [{ name: "stream", t: st }] }) - 1;
      kitTypes.set(key, (kt = { st, th, any, T }));
    }
    const { st, th } = kt;
    const made: [number, SFunc][] = [];
    const mk = (name: string, params: LType[], result: LType) => { const r = innerFn(name, params, result); made.push([r.i, r.f]); return r; };
    const mp = mk(`mplus (${st.key})`, [st, th], st), mi = mp.i;
    const fl = mk(`a later forced (${st.key})`, [L.th, L.goals], st);
    const fa = mk(`a stream of any (${st.key})`, [L.any], st);
    const cf = (name: string, t: FType, capsT: LType[], body: (h: SFunc, caps: number[], params: number[]) => SExpr) => { const c = closureFn(name, t, capsT, body); made.push([c.fn, funcs[c.fn]]); return c; };
    const empty = closed(cf("no more answers", th, [], () => ({ k: "new", t: st, c: 0, args: [] })), []);
    const asAny = cf("a pause, as any stream", L.th, [th], (h, [l]) => ({ k: "new", t: L.any, c: kt!.any, args: [force(h, th, lc(l))] }));
    const forced = cf("a later, forced", th, [L.th, L.goals], (_h, [u, gs]) => ({ k: "call", fn: fl.i, args: [lc(u), lc(gs)], tail: true }));
    const k: Kit = { st, th, mplus: mi, empty, asAny, forced, forceLater: fl.i, fromAny: fa, made };
    kits.set(key, k);
    // mplus(a, b): a's answer first, then the rest of a with b; at a pause
    // of a, b's turn (relate.ts: () => mplus(b(), a)).
    const rest = cf("mplus, the rest", th, [th, th], (h, [r, b]) => ({ k: "call", fn: mi, args: [force(h, th, lc(r)), lc(b)], tail: true }));
    const turn = cf("mplus, the other's turn", th, [th, th], (h, [b, a]) => ({ k: "call", fn: mi, args: [force(h, th, lc(b)), lc(a)], tail: true }));
    const stays = cf("mplus, after a pause for the stack", L.th, [L.th, L.goals, th], (_h, [u, gs, b]) => ({ k: "new", t: L.any, c: kt!.any, args: [{ k: "call", fn: mi, args: [{ k: "call", fn: fl.i, args: [lc(u), lc(gs)], tail: false }, lc(b)], tail: false }] }));
    const s = mp.f.locals.push(st) - 1, f = (c: number, i: number): SExpr => ({ k: "field", rec: lc(s), t: st, c, i });
    mp.f.body = { k: "case", scrut: lc(0), s, t: st, result: st, arms: [
      force(mp.f, th, lc(1), true),
      { k: "new", t: st, c: 1, args: [f(1, 0), closed(rest, [f(1, 1), lc(1)])] },
      { k: "new", t: st, c: 2, args: [closed(turn, [lc(1), f(2, 0)])] },
      { k: "new", t: st, c: 2, args: [closed(turn, [lc(1), closed(forced, [f(3, 0), f(3, 1)])])] },
      // A pause for the stack takes no turn (relate.ts: pause(() =>
      // mplus(a(), b)), still for the stack).
      { k: "new", t: st, c: 4, args: [closed(stays, [f(4, 0), f(4, 1), lc(1)]), { k: "new", t: L.goals, c: 0, args: [] }] },
    ] };
    // A later forced (relate.ts laterOf): what's underneath, run; a pause
    // again keeps the goals as they are, anything else has them applied.
    const r = fl.f.locals.push(L.any) - 1, sp = fl.f.locals.push(L.susp) - 1, ss = fl.f.locals.push(L.susp) - 1, applied = fl.f.locals.push(L.any) - 1;
    fl.f.body = { k: "let", i: r, value: force(fl.f, L.th, lc(0)), body: { k: "let", i: sp, value: { k: "call", fn: streamFn("suspended"), args: [lc(r), lc(1)], tail: false }, body: { k: "case", scrut: lc(sp), s: ss, t: L.susp, result: st, arms: [
      { k: "let", i: applied, value: { k: "call", fn: streamFn("goals applied"), args: [lc(r), lc(1)], tail: false }, body: { k: "call", fn: fa.i, args: [lc(applied)], tail: true } },
      { k: "new", t: st, c: 3, args: [{ k: "field", rec: lc(ss), t: L.susp, c: 1, i: 0 }, { k: "field", rec: lc(ss), t: L.susp, c: 1, i: 1 }] },
      { k: "new", t: st, c: 4, args: [{ k: "field", rec: lc(ss), t: L.susp, c: 2, i: 0 }, { k: "field", rec: lc(ss), t: L.susp, c: 2, i: 1 }] },
    ] } } };
    return k;
  }
  // The functions over every stream and every bind, by name: made when
  // first called for, written when lowering ends.
  const streamFns = new Map<string, { i: number; f: SFunc }>();
  function streamFn(name: "suspended" | "goals applied" | "frames of" | "frames applied" | "a frame applied"): number {
    const had = streamFns.get(name);
    if (had && stillThere(had.i, had.f)) return had.i;
    const L = laterTypes();
    const sig: Record<string, [LType[], LType]> = { "suspended": [[L.any, L.goals], L.susp], "goals applied": [[L.any, L.goals], L.any], "frames of": [[L.stack, L.frames], L.frames], "frames applied": [[L.any, L.frames], L.any], "a frame applied": [[L.frame, L.any], L.any] };
    const made = innerFn(`streams: ${name}`, ...sig[name]);
    streamFns.set(name, made);
    const g = made.f, F = (t: DType, x: number, c: number, i: number): SExpr => ({ k: "field", rec: lc(x), t, c, i });
    // The goals in the order they run, from the last back (relate.ts
    // laterOf): a goal goes in front of what is already listed, then
    // those before it are taken; of two runs, the later one first.
    if (name === "frames of") {
      const s = g.locals.push(L.stack) - 1, gs = g.locals.push(L.goals) - 1;
      g.body = { k: "case", scrut: lc(0), s, t: L.stack, result: L.frames, arms: [lc(1), { k: "let", i: gs, value: F(L.stack, s, 1, 0), body: { k: "case", scrut: lc(gs), s: g.locals.push(L.goals) - 1, t: L.goals, result: L.frames, arms: [
        { k: "call", fn: made.i, args: [F(L.stack, s, 1, 1), lc(1)], tail: true },
        { k: "call", fn: made.i, args: [{ k: "new", t: L.stack, c: 1, args: [F(L.goals, gs, 1, 1), F(L.stack, s, 1, 1)] }, { k: "new", t: L.frames, c: 1, args: [F(L.goals, gs, 1, 0), lc(1)] }], tail: true },
        { k: "call", fn: made.i, args: [{ k: "new", t: L.stack, c: 1, args: [F(L.goals, gs, 2, 1), { k: "new", t: L.stack, c: 1, args: [F(L.goals, gs, 2, 0), F(L.stack, s, 1, 1)] }] }, lc(1)], tail: true },
      ] } }] };
    }
    if (name === "frames applied") {
      const s = g.locals.push(L.frames) - 1;
      g.body = { k: "case", scrut: lc(1), s, t: L.frames, result: L.any, arms: [lc(0), { k: "call", fn: made.i, args: [{ k: "call", fn: streamFn("a frame applied"), args: [F(L.frames, s, 1, 0), lc(0)], tail: false }, F(L.frames, s, 1, 1)], tail: true }] };
    }
    if (name === "goals applied") {
      g.body = { k: "call", fn: streamFn("frames applied"), args: [lc(0), { k: "call", fn: streamFn("frames of"), args: [{ k: "new", t: L.stack, c: 1, args: [lc(1), { k: "new", t: L.stack, c: 0, args: [] }] }, { k: "new", t: L.frames, c: 0, args: [] }], tail: false }], tail: true };
    }
    return made.i;
  }
  // Each bind's frame: its case of Frame, by the bind's types.
  const frameCases = new Map<string, number>();
  const frameOf = new Map<number, { T: string; U: string; bi: number; b: SFunc }>();
  // Written when lowering ends: the functions that take every case of
  // any stream or of a frame.
  function finishStreams() {
    if (!laterT) return;
    const L = laterT;
    const liveKits = new Map([...kits].filter(([, k]) => k.made.every(([i, f]) => stillThere(i, f))));
    for (const [, k] of liveKits) {
      const g = funcs[k.fromAny.i], s = g.locals.push(L.any) - 1;
      g.body = { k: "case", scrut: lc(0), s, t: L.any, result: k.st, arms: L.any.cases.map((_, c) => c === kitTypes.get(k.st.key)!.any ? { k: "field", rec: lc(s), t: L.any, c, i: 0 } as SExpr : { k: "new", t: k.st, c: 0, args: [] }) };
    }
    const sus = streamFns.get("suspended");
    if (sus && stillThere(sus.i, sus.f)) {
      const g = sus.f, s = g.locals.push(L.any) - 1;
      const no: SExpr = { k: "new", t: L.susp, c: 0, args: [] };
      g.body = { k: "case", scrut: lc(0), s, t: L.any, result: L.susp, arms: L.any.cases.map((c, j) => {
        const k = liveKits.get(c.name), st = k?.st ?? kitTypes.get(c.name)!.st, x = g.locals.push(st) - 1;
        const f = (cc: number, i: number): SExpr => ({ k: "field", rec: lc(x), t: st, c: cc, i });
        return { k: "case", scrut: { k: "field", rec: lc(s), t: L.any, c: j, i: 0 }, s: x, t: st, result: L.susp, arms: [no, no,
          k ? { k: "new", t: L.susp, c: 1, args: [closed(k.asAny, [f(2, 0)]), lc(1)] } : no,
          { k: "new", t: L.susp, c: 1, args: [f(3, 0), { k: "new", t: L.goals, c: 2, args: [f(3, 1), lc(1)] }] },
          { k: "new", t: L.susp, c: 2, args: [f(4, 0), { k: "new", t: L.goals, c: 2, args: [f(4, 1), lc(1)] }] },
        ] } as SExpr;
      }) };
    }
    const ap = streamFns.get("a frame applied");
    if (ap && stillThere(ap.i, ap.f)) {
      const g = ap.f, s = g.locals.push(L.frame) - 1;
      // No bind made, so no frame is: nothing to look at.
      if (!L.frame.cases.length) g.body = lc(1);
      else g.body = { k: "case", scrut: lc(0), s, t: L.frame, result: L.any, arms: L.frame.cases.map((_, c) => {
        const fr = frameOf.get(c), kt = fr && liveKits.get(fr.T), ku = fr && liveKits.get(fr.U);
        if (!fr || !stillThere(fr.bi, fr.b) || !kt || !ku) return lc(1);
        return { k: "new", t: L.any, c: kitTypes.get(fr.U)!.any, args: [{ k: "call", fn: fr.bi, args: [{ k: "call", fn: kt.fromAny.i, args: [lc(1)], tail: false }, { k: "field", rec: lc(s), t: L.frame, c, i: 0 }], tail: false }] } as SExpr;
      }) };
    }
  }
  const unitOf = (T: LType, x: SExpr): SExpr => { const k = kit(T); return { k: "new", t: k.st, c: 1, args: [x, k.empty] }; };
  const pauseOf = (T: LType, later: SExpr): SExpr => ({ k: "new", t: kit(T).st, c: 2, args: [later] });
  // bind(a, g): g on each answer of a, its answers before the rest's (an
  // answer g gives none for is passed over in a loop, as relate.ts does);
  // on a pause, a later with g as its last goal.
  function bindFn(T: LType, U: LType): number {
    const key = `bind ${keyOf(T)} > ${keyOf(U)}`;
    if (index.has(key)) return index.get(key)!;
    const kt = kit(T), ku = kit(U), gt = plainFn([T], ku.st), L = laterTypes();
    const b: SFunc = { def: "", name: `bind (${kt.st.key} to ${ku.st.key})`, params: [kt.st, gt], result: ku.st, locals: [kt.st, gt], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const bi = funcs.push(b) - 1;
    index.set(key, bi);
    let fc = frameCases.get(key);
    if (fc === undefined) frameCases.set(key, (fc = L.frame.cases.push({ variant: `\u0000frame.${key}`, name: key, fields: [{ name: "goal", t: gt }] }) - 1));
    frameOf.set(fc, { T: kt.st.key, U: ku.st.key, bi, b });
    const goal = (g: SExpr, before: SExpr): SExpr => ({ k: "new", t: L.goals, c: 1, args: [{ k: "new", t: L.frame, c: fc!, args: [g] }, before] });
    const none: SExpr = { k: "new", t: L.goals, c: 0, args: [] };
    // The rest bound too (relate.ts: () => bind(rest(), g)): a later for
    // the stack, so a rest under a rest under … is forced in a loop, not
    // one call inside another per level (relate.ts deeper).
    const rest = closureFn("bind, the rest", ku.th, [kt.th, gt], (_h, [t, g]) => ({ k: "new", t: ku.st, c: 4, args: [closed(kt.asAny, [lc(t)]), goal(lc(g), none)] }));
    const s = b.locals.push(kt.st) - 1, f = (c: number, i: number): SExpr => ({ k: "field", rec: lc(s), t: kt.st, c, i });
    const res = b.locals.push(ku.st) - 1, s2 = b.locals.push(ku.st) - 1;
    const onAnswer: SExpr = { k: "let", i: res, value: { k: "apply", fn: lc(1), t: gt, args: [f(1, 0)], tail: false, tmp: b.locals.push(gt) - 1 }, body: { k: "case", scrut: lc(res), s: s2, t: ku.st, result: ku.st, arms: [
      { k: "call", fn: bi, args: [force(b, kt.th, f(1, 1)), lc(1)], tail: true },
      { k: "call", fn: ku.mplus, args: [lc(res), closed(rest, [f(1, 1), lc(1)])], tail: true },
      { k: "call", fn: ku.mplus, args: [lc(res), closed(rest, [f(1, 1), lc(1)])], tail: true },
      { k: "call", fn: ku.mplus, args: [lc(res), closed(rest, [f(1, 1), lc(1)])], tail: true },
      { k: "call", fn: ku.mplus, args: [lc(res), closed(rest, [f(1, 1), lc(1)])], tail: true },
    ] } };
    b.body = { k: "case", scrut: lc(0), s, t: kt.st, result: ku.st, arms: [
      { k: "new", t: ku.st, c: 0, args: [] },
      onAnswer,
      { k: "new", t: ku.st, c: 3, args: [closed(kt.asAny, [f(2, 0)]), goal(lc(1), none)] },
      { k: "new", t: ku.st, c: 3, args: [f(3, 0), goal(lc(1), f(3, 1))] },
      { k: "new", t: ku.st, c: 4, args: [f(4, 0), goal(lc(1), f(4, 1))] },
    ] };
    return bi;
  }
  // A list as a stream with no pauses (a goal with several answers at
  // once: every cut of a text).
  function fromListFn(lt: DType): number {
    const key = `stream of ${lt.key}`;
    if (index.has(key)) return index.get(key)!;
    const cons = lt.cases.findIndex((x) => x.variant === CONS), T = lt.cases[cons].fields[0].t, k = kit(T);
    const g: SFunc = { def: "", name: `${lt.name} as a stream`, params: [lt], result: k.st, locals: [lt], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const gi = funcs.push(g) - 1;
    index.set(key, gi);
    const more = closureFn("the list's rest", k.th, [lt], (h, [r]) => ({ k: "call", fn: gi, args: [lc(r)], tail: true }));
    const s = g.locals.push(lt) - 1;
    g.body = { k: "case", scrut: lc(0), s, t: lt, result: k.st, arms: lt.cases.map((_, c) => c === cons ? { k: "new", t: k.st, c: 1, args: [{ k: "field", rec: lc(s), t: lt, c, i: 0 }, closed(more, [{ k: "field", rec: lc(s), t: lt, c, i: 1 }])] } as SExpr : { k: "new", t: k.st, c: 0, args: [] }) };
    return gi;
  }
  // Every answer of a stream, in order, as a list (relate.ts pull).
  function allOfFn(lt: DType): number {
    const key = `all of a stream, ${lt.key}`;
    if (index.has(key)) return index.get(key)!;
    const cons = lt.cases.findIndex((x) => x.variant === CONS), nil = lt.cases.findIndex((x) => x.variant === NIL), T = lt.cases[cons].fields[0].t, k = kit(T);
    // Taken in reverse, then turned round, each a loop.
    const rv: SFunc = { def: "", name: `${lt.name} reversed`, params: [lt, lt], result: lt, locals: [lt, lt], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const rvi = funcs.push(rv) - 1, rs = rv.locals.push(lt) - 1;
    rv.body = { k: "case", scrut: lc(0), s: rs, t: lt, result: lt, arms: lt.cases.map((_, c) => c === cons ? { k: "call", fn: rvi, args: [{ k: "field", rec: lc(rs), t: lt, c, i: 1 }, { k: "new", t: lt, c: cons, args: [{ k: "field", rec: lc(rs), t: lt, c, i: 0 }, lc(1)] }], tail: true } as SExpr : lc(1)) };
    const pr: SFunc = { def: "", name: `${k.st.key} taken, reversed`, params: [k.st, lt], result: lt, locals: [k.st, lt], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const pri = funcs.push(pr) - 1, ps = pr.locals.push(k.st) - 1, f = (c: number, i: number): SExpr => ({ k: "field", rec: lc(ps), t: k.st, c, i });
    pr.body = { k: "case", scrut: lc(0), s: ps, t: k.st, result: lt, arms: [
      lc(1),
      { k: "call", fn: pri, args: [force(pr, k.th, f(1, 1)), { k: "new", t: lt, c: cons, args: [f(1, 0), lc(1)] }], tail: true },
      { k: "call", fn: pri, args: [force(pr, k.th, f(2, 0)), lc(1)], tail: true },
      { k: "call", fn: pri, args: [{ k: "call", fn: k.forceLater, args: [f(3, 0), f(3, 1)], tail: false }, lc(1)], tail: true },
      { k: "call", fn: pri, args: [{ k: "call", fn: k.forceLater, args: [f(4, 0), f(4, 1)], tail: false }, lc(1)], tail: true },
    ] };
    const all: SFunc = { def: "", name: `${k.st.key}, every answer`, params: [k.st], result: lt, locals: [k.st], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const empty: SExpr = { k: "new", t: lt, c: nil, args: [] };
    all.body = { k: "call", fn: rvi, args: [{ k: "call", fn: pri, args: [lc(0), empty], tail: false }, empty], tail: true };
    const ai = funcs.push(all) - 1;
    index.set(key, ai);
    return ai;
  }
  // The values known at a goal with several answers, and its answer: a
  // segment's state, as a record.
  let stateCount = 0;
  function stateType(ts: LType[]): RType {
    const key = `state ${stateCount++}`;
    const r: RType = { key, name: "State", def: "", variant: "", fields: ts.map((t, j) => ({ name: `s${j}`, t })) };
    records.set(key, r);
    return r;
  }
  // The mode function for def giving every answer as a stream.
  function modeStream(def: Id, ins: string[], fixed: Record<string, Id> = {}, types: At = new Map()): { fn: number; outs: string[]; one: LType } {
    return withAt(types, () => modeStreamAt(def, ins, fixed));
  }
  function modeStreamAt(def: Id, ins: string[], fixed: Record<string, Id>): { fn: number; outs: string[]; one: LType } {
    const lam = code.nodes[(code.nodes[def] as NodeOf<"def">).body!] as NodeOf<"lambda">;
    if (lam?.kind !== "lambda") throw new ModeUnsupported("not a function");
    const portNode = (p: string) => (p === "out" ? lam.body : lam.params[Number(p)]);
    const outs = [...lam.params.map((_, i) => String(i)), "out"].filter((p) => !ins.includes(p));
    const typeOf = (x: Id) => { const t = stype(zonk(x)); if (!t || t === "host") throw new ModeUnsupported(`a port of type ${whyNot(zonk(x))}`); return t; };
    const one: LType = outs.length === 1 ? typeOf(portNode(outs[0])) : stype({ t: "con", id: tupleType(outs.length), args: outs.map((p) => zonk(portNode(p))) })!;
    if (!one) throw new ModeUnsupported("its answers as a tuple");
    const key = `stream:${def}|${ins.join(",")}${Object.entries(fixed).map(([p, d]) => `|${p}=${d}`).join("")}@${atKey(atNow())}`;
    if (index.has(key)) return { fn: index.get(key)!, outs, one };
    const params = ins.filter((p) => !(p in fixed)).map((p) => typeOf(portNode(p)));
    const g: SFunc = { def: "", name: `${nm(def)} backwards, its answers`, params, result: kit(one).st, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const shaped = shapes.length, at = funcs.push(g) - 1;
    index.set(key, at);
    try {
      const an = modeAn!;
      const fx = new Map(Object.entries(fixed).map(([p, d]) => [an.slot(portNode(p)), d]));
      fixedOf.set(g, fx);
      const plan = an.planOf({ k: "def", id: def }, { known: ins, spec: [] });
      const env0 = new Map<Id, number>(ins.filter((p) => !(p in fixed)).map((p, i) => [an.slot(portNode(p)), i]));
      const done = (env: Map<Id, number>): SExpr => {
        const vs = outs.map((p) => env.get(an.slot(portNode(p))));
        if (vs.some((x) => x === undefined)) {
          if (![...env.keys()].some((x) => x.startsWith("\u0000wait"))) throw new ModeUnsupported("a port is never found");
          dropping.add(at);
          return { k: "new", t: kit(one).st, c: 0, args: [] };
        }
        const ls = vs.map((i) => lc(i!));
        return unitOf(one, outs.length === 1 ? ls[0] : { k: "make", t: one as RType, args: ls });
      };
      g.body = streamChain(an, plan, env0, done, g, one, fx);
    } catch (e) { undoFrom(at, shaped); throw e; }
    return { fn: at, outs, one };
  }
  // A fold one level down run backwards, every answer, as a stream.
  function unfoldStream(an: ReturnType<typeof analyzer>, e: Extract<ModePlanT["steps"][number], { k: "unfold" }>, known: "part" | "result", outside: Id[], outsideT: LType[], fixed?: Map<Id, Id>): { fn: number; one: LType } {
    const portOf = (w: "part" | "result") => `${e.fold}#${w === "part" ? "part" : "out"}` as Id;
    const typeOf = (x: Id) => { const t = stype(zonk(x)); if (!t || t === "host") throw new ModeUnsupported(`a port of type ${whyNot(zonk(x))}`); return t; };
    const inT = typeOf(known === "part" ? e.part : e.result), one = typeOf(known === "part" ? e.result : e.part);
    const key = `unfold stream ${e.fold} ${known} ${outside.join(",")} ${[...fixed ?? []].join(";")}@${atKey(atNow())}`;
    if (index.has(key)) return { fn: index.get(key)!, one };
    const g: SFunc = { def: "", name: `${nm(e.fold)} one level down, its answers`, params: [inT, ...outsideT], result: kit(one).st, locals: [inT, ...outsideT], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const shaped = shapes.length, at = funcs.push(g) - 1;
    index.set(key, at);
    if (fixed) fixedOf.set(g, fixed);
    try {
      const env0 = new Map<Id, number>([[an.slot(portOf(known)), 0], ...outside.map((x, j): [Id, number] => [x, j + 1])]);
      const other = an.slot(portOf(known === "part" ? "result" : "part"));
      const done = (env: Map<Id, number>): SExpr => {
        const v = env.get(other);
        if (v === undefined) {
          if (![...env.keys()].some((x) => x.startsWith("\u0000wait"))) throw new ModeUnsupported("an unfold's other end is never found");
          dropping.add(at);
          return { k: "new", t: kit(one).st, c: 0, args: [] };
        }
        return unitOf(one, lc(v));
      };
      g.body = streamChain(an, e.plan(), env0, done, g, one, fixed);
    } catch (x) { undoFrom(at, shaped); throw x; }
    return { fn: at, one };
  }
  // Where a segment ends: the goal with several answers at step `at`, the
  // values known there (their slots and types), its answer's type and how
  // the answer binds slots, and the state type carried to the next one.
  // again: the goal was a wait woken before step `at` ran (relate.ts
  // settle), so the next segment starts at `at` itself, not after it.
  type Pending = { at: number; again?: true; slots: Id[]; types: LType[]; E: LType; bound: (x: SExpr) => [Id, SExpr][]; S: RType; marks: Id[]; call: boolean; fn?: number };
  // Stream functions that drop an answer left with an unknown (a wait that
  // never ran: relate.ts's answers drop it at the end), and the calls of
  // them some goal with several answers or a pause follows, where dropping
  // it early would change the order.
  const dropping = new Set<number>(), dropChecks: number[] = [];
  type Seg = { A: LType; done: (env: Map<Id, number>, h: SFunc) => SExpr; plan: ModePlanT; probe?: boolean; expect?: Pending; pending?: Pending; fixed?: Map<Id, Id> };
  // Waits posted in a stream's plan (relate.ts's waiting constraints), by
  // the mark that stands for each in env, in the order posted.
  const posted = new Map<Id, ModePlanT["steps"][number]>();
  const isMark = (x: Id) => x.startsWith("\u0000");
  const waitIds = new WeakMap<object, Id>();
  // The plans of one woken wait, by the step of the stream's plan it was
  // woken before.
  const wokenAt = new WeakMap<ModePlanT, number>();
  const samePlace = (a: Pending | undefined, b: Pending | null | undefined) => !!a && !!b && a.at === b.at && !!a.again === !!b.again;
  class Probed extends Error { p: Pending; constructor(p: Pending) { super("probe"); this.p = p; } }
  // Whether a posted wait can run now: relate.ts's needs and wake.
  function readyWait(an: ReturnType<typeof analyzer>, e: ModePlanT["steps"][number], env: Map<Id, number>): boolean {
    const known = (x: Id) => env.has(an.slot(x));
    if (e.k === "call") { const n = code.nodes[e.node] as Call; return n.args.every(known) || known(n.id); }
    if (e.k === "case") return known(e.value) || e.binds.every(known);
    if (e.k === "unfold") return known(e.part) || known(e.result);
    return true;
  }
  // A plan from step `start` as a stream of its answers (each an A, made by
  // done), called from function h: its segments bound in turn.
  function streamChain(an: ReturnType<typeof analyzer>, plan: ModePlanT, env0: Map<Id, number>, done: (env: Map<Id, number>, h: SFunc) => SExpr, h: SFunc, A: LType, fixed?: Map<Id, Id>, start = 0): SExpr {
    const kA = kit(A);
    // Where the segment from step i ends (null: at the plan's end), found
    // by writing it in a throwaway function till that goal.
    const probe = (locals: LType[], env: Map<Id, number>, i: number): Pending | null => {
      const ph: SFunc = { def: "", name: "probe", params: [], result: kA.st, locals: [...locals], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
      streaming.set(ph, { A, done, plan, probe: true, fixed });
      if (fixed) fixedOf.set(ph, fixed);
      try { modePlan(an, plan, env, () => ({ k: "num", v: 0 }), ph, i); return null; }
      catch (x) { if (x instanceof Probed) return x.p; throw x; }
      finally { streaming.delete(ph); fixedOf.delete(ph); }
    };
    // The segment from step i written in f: its stream, of the state at
    // the goal it ends at (p) or of answers.
    const write = (f: SFunc, env: Map<Id, number>, i: number, p: Pending | null): { body: SExpr; pending?: Pending } => {
      const seg: Seg = { A, done, plan, fixed, ...(p ? { expect: p } : {}) };
      streaming.set(f, seg);
      if (fixed) fixedOf.set(f, fixed);
      f.result = kit(p ? p.S : A).st;
      try {
        const r = f.locals.push(f.result) - 1;
        const body = modePlan(an, plan, env, (e, hh) => done(e, hh), f, i);
        if (p && !samePlace(seg.pending, p)) throw new ModeUnsupported("a plan whose paths reach different goals with several answers");
        return { body: { k: "attempt", body, res: r, ok: lc(r), otherwise: { k: "new", t: f.result as DType, c: 0, args: [] }, t: f.result }, pending: seg.pending };
      } finally { streaming.delete(f); }
    };
    // The first segment: a function of its own over what's known here.
    const live = [...env0.entries()].filter(([x]) => !isMark(x));
    const types = live.map(([, j]) => h.locals[j]), env1 = new Map(live.map(([x], j) => [x, j] as [Id, number]));
    for (const [x, j] of env0) if (isMark(x)) env1.set(x, j);
    const first: SFunc = { def: "", name: `${h.name}, from step ${start}`, params: types, result: kA.st, locals: [...types], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const fi = funcs.push(first) - 1;
    const s0 = write(first, env1, start, probe(types, env1, start));
    first.body = s0.body;
    let cur: SExpr = { k: "call", fn: fi, args: live.map(([, j]) => lc(j)), tail: false }, curT: LType = s0.pending ? s0.pending.S : A, pending = s0.pending;
    while (pending) {
      const p = pending;
      // The state read back, and the goal's answer bound to its slots
      // (each tested where it's known already).
      const enter = (push: (t: LType) => number): { env: Map<Id, number>; reads: [number, number][]; binds: [Id, number, SExpr][] } => {
        const env = new Map<Id, number>(), reads: [number, number][] = [];
        p.slots.forEach((x, j) => { const l = push(p.types[j]); env.set(x, l); reads.push([l, j]); });
        for (const m of p.marks) env.set(m, -1);
        const el = push(p.E);
        reads.push([el, p.slots.length]);
        const binds: [Id, number, SExpr][] = [];
        for (const [node, v] of p.bound(lc(el))) {
          const slot = an.slot(node), at = env.get(slot);
          const t = stype(zonk(foldPort(node)));
          if (!t || t === "host") throw new ModeUnsupported(`a value of type ${whyNot(zonk(foldPort(node)))}`);
          if (at !== undefined) { binds.push([slot, at, v]); continue; }
          const l = push(t);
          env.set(slot, l);
          binds.push([slot, -1 - l, v]);
        }
        return { env, reads, binds };
      };
      // Where the next segment ends.
      const pl: LType[] = [];
      const pe = enter((t) => pl.push(t) - 1);
      // A wait the answer makes ready wakes, in relate.ts, where the slot
      // is bound: inside a call's own search, before the rest of it.
      if (p.call && p.marks.some((m) => readyWait(an, posted.get(m)!, pe.env))) throw new ModeUnsupported("a wait woken by a call's answer");
      const from = p.again ? p.at : p.at + 1;
      const next = probe(pl, pe.env, from);
      if (p.fn !== undefined && next) dropChecks.push(p.fn);
      const X: LType = next ? next.S : A;
      const gt = plainFn([p.S], kit(X).st);
      let nextPending: Pending | undefined;
      const c = closureFn(`${h.name}, from step ${from}`, gt, [], (g2, _caps, [st]) => {
        const e = enter((t) => g2.locals.push(t) - 1);
        const w = write(g2, e.env, from, next);
        nextPending = w.pending;
        // Each answer slot: a new local, or a test against the known one.
        const none: SExpr = { k: "new", t: g2.result as DType, c: 0, args: [] };
        const bound = e.binds.reduceRight<SExpr>((acc, [, at, v]) => at < 0
          ? { k: "let", i: -1 - at, value: v, body: acc }
          : { k: "if", cond: same(lc(at), v, g2.locals[at], g2, false), then: acc, else: none, t: g2.result }, w.body);
        return e.reads.reduceRight<SExpr>((acc, [l, j]) => ({ k: "let", i: l, value: { k: "get", rec: lc(st), t: p.S, i: j }, body: acc }), bound);
      });
      if (next && !samePlace(nextPending, next)) throw new ModeUnsupported("a plan whose paths reach different goals with several answers");
      cur = { k: "call", fn: bindFn(curT, X), args: [cur, closed(c, [])], tail: false };
      curT = X;
      pending = nextPending;
    }
    return cur;
  }
  // In a way's slots once equations solved together are written (no slot).
  const SOLVED_TOGETHER = "\u0000together";
  // relate.ts interleaves a search's arms at each suspension (Ersagun,
  // 2026-11-12: compiled code is to give the interpreter's own order). The
  // mode plans that collect every answer depth first (eachAnswer, unfoldFn)
  // stay off until that order is written; true runs them as depth first.
  const DEPTH_FIRST = false;
  // A plan's goals in order, then its choice of arms, then done; a way
  // that fails is no answer (the function is partial).
  function modePlan(an: ReturnType<typeof analyzer>, plan: ModePlanT, env0: Map<Id, number>, done: (env: Map<Id, number>, h: SFunc) => SExpr, g: SFunc, start = 0): SExpr {
    const NONE: SExpr = { k: "fail" };
    const failsHere = plan.steps.some((e) => { const h = e.k === "call" ? code.nodes[(code.nodes[e.node] as Call).fn] : undefined; return h?.kind === "ref" && h.target === S.fail; });
    if (failsHere) return NONE;
    const rt = g.result;
    const typeOf = (x0: Id) => { const x = foldPort(x0); const t = stype(zonk(x)); if (!t || t === "host") throw new ModeUnsupported(`a value of type ${whyNot(zonk(x))}`); return t; };
    const test = (cond: SExpr, then: SExpr): SExpr => ({ k: "if", cond, then, else: NONE, t: rt });
    const local = (i: number): SExpr => ({ k: "local", i });
    // A slot gets a value: where it has one, the two must be equal.
    const bind = (env: Map<Id, number>, s: Id, value: SExpr, k: (env: Map<Id, number>) => SExpr): SExpr => {
      const slot = an.slot(s), was = env.get(slot), t = typeOf(s);
      if (was !== undefined) return test(same(local(was), value, t, g, false), k(env));
      if (value.k === "local") return k(new Map(env).set(slot, value.i));
      const i = g.locals.push(t) - 1;
      return { k: "let", i, value, body: k(new Map(env).set(slot, i)) };
    };
    const binds = (env: Map<Id, number>, xs: [Id, SExpr][], k: (env: Map<Id, number>) => SExpr): SExpr =>
      xs.length ? bind(env, xs[0][0], xs[0][1], (e) => binds(e, xs.slice(1), k)) : k(env);
    // A value taken apart: its case, then its fields.
    const apart = (env: Map<Id, number>, val: SExpr, valNode: Id, variant: Id, fields: Id[], k: (env: Map<Id, number>) => SExpr): SExpr => {
      const t = typeOf(valNode);
      if (isRecord(t)) return binds(env, fields.map((b, i) => [b, { k: "get", rec: val, t, i }]), k);
      // A Bool (an i32): true or false, no fields.
      if (t === "i32" && (variant === TRUE || variant === FALSE)) return test(variant === TRUE ? val : { k: "op", op: "not", args: [val] }, k(env));
      // A list held as an array (two-ended arrays): its length, first item
      // and the rest read in place.
      if (isArray(t) && (variant === CONS || variant === NIL)) {
        const v = g.locals.push(t) - 1, size: SExpr = { k: "rt", fn: `array.length.a${t.index}`, args: [local(v)] };
        const some: SExpr = { k: "rt", fn: "int.less", args: [int(0), size] };
        return { k: "let", i: v, value: val, body: test(variant === CONS ? some : { k: "op", op: "not", args: [some] },
          binds(env, variant === CONS ? [[fields[0], { k: "rt", fn: `array.first.a${t.index}`, args: [local(v)] }], [fields[1], { k: "rt", fn: `array.rest.a${t.index}`, args: [local(v)] }]] : [], k)) };
      }
      if (!isData(t)) throw new ModeUnsupported("a case of a value that isn't data");
      const c = t.cases.findIndex((x) => x.variant === variant);
      if (c < 0) throw new ModeUnsupported("a case of another type");
      return { k: "case", scrut: val, s: g.locals.push(t) - 1, t, arms: t.cases.map((_, j) => (j === c ? binds(env, fields.map((b, i) => [b, { k: "field", rec: val, t, c, i }]), k) : NONE)), result: rt };
    };
    const made = (valNode: Id, variant: Id, fields: SExpr[]): SExpr => {
      const t = typeOf(valNode);
      if (isRecord(t)) return { k: "make", t, args: fields };
      if (t === "i32" && (variant === TRUE || variant === FALSE)) return { k: "bool", v: variant === TRUE };
      if (!isData(t)) throw new ModeUnsupported(`a value built of a type that isn't data (${JSON.stringify(t).slice(0, 80)})`);
      return { k: "new", t, c: t.cases.findIndex((x) => x.variant === variant), args: fields };
    };
    // A node whose inputs are known, run forward as the program would.
    const forward = (env: Map<Id, number>, node: Id): SExpr => {
      const was = pinned;
      pinned = (x) => { if (x === node) return undefined; const i = env.get(an.slot(x)); return i === undefined ? undefined : local(i); };
      try { return expr(node, new Map(), g, false); } finally { pinned = was; }
    };
    const int = (v: number): SExpr => ({ k: "int", v: BigInt(v) });
    // Writing a stream (C195h): a goal with several answers ends the
    // segment (streamChain binds the next to it); waits are posted and run
    // where relate.ts wakes them.
    const sg = streaming.get(g);
    const branchAt = (i: number, src: SExpr, E: LType, env: Map<Id, number>, bound: (x: SExpr) => [Id, SExpr][], call: boolean, fn?: number): SExpr => {
      if (!sg) throw new ModeUnsupported("a goal with several answers outside a stream");
      // In a wait woken before step w of the stream's plan, the segment
      // after it starts at w again.
      const w = wokenAt.get(plan);
      if (plan !== sg.plan && w === undefined) throw new ModeUnsupported("a woken constraint with several answers");
      const at = w ?? i, again = w !== undefined;
      const live = [...env.entries()].filter(([x]) => !isMark(x)), marks = [...env.keys()].filter(isMark);
      const slots = live.map(([x]) => x), types = live.map(([, j]) => g.locals[j]);
      if (sg.probe) throw new Probed({ at, ...(again ? { again } : {}), slots, types, E, bound, S: stateType([...types, E]), marks, call, ...(fn !== undefined ? { fn } : {}) });
      const ex = sg.expect;
      if (!ex || ex.at !== at || !!ex.again !== again || ex.slots.join() !== slots.join() || ex.marks.join() !== marks.join()) throw new ModeUnsupported("a plan whose paths reach different goals with several answers");
      sg.pending = { ...ex, bound, ...(fn !== undefined ? { fn } : {}) };
      const toS = closureFn(`${g.name}, a state`, plainFn([E], kit(ex.S).st), types, (_h, caps, [x]) => unitOf(ex.S, { k: "make", t: ex.S, args: [...caps.map(lc), lc(x)] }));
      return { k: "call", fn: bindFn(E, ex.S), args: [src, closed(toS, live.map(([, j]) => lc(j)))], tail: false };
    };
    // A thunk over what's known here, its body written in a function of
    // its own (relate.ts's suspensions and disj's later arms).
    const thunk = (env: Map<Id, number>, T: LType, name: string, body: (h: SFunc, env: Map<Id, number>) => SExpr): SExpr => {
      const live = [...env.entries()].filter(([x]) => !isMark(x)), marks = [...env.entries()].filter(([x]) => isMark(x));
      const c = closureFn(name, kit(T).th, live.map(([, j]) => g.locals[j]), (h, caps) => {
        if (fixedOf.has(g)) fixedOf.set(h, fixedOf.get(g)!);
        return body(h, new Map<Id, number>([...live.map(([x], j) => [x, caps[j]] as [Id, number]), ...marks]));
      });
      return closed(c, live.map(([, j]) => lc(j)));
    };
    // A call relate.ts makes after a pause (a recursive definition, step),
    // refused where relate.ts would table it or cut it short by bounds,
    // which this doesn't write.
    const recursiveCall = (def: Id, ins: string[], n: Call, port: (p: string) => Id): boolean => {
      if (!dependencies(code, def).includes(def)) return false;
      const outT = ins.includes("out") ? typeOf(n.id) : null;
      if (outT === "text" && ins.length <= n.args.length) throw new ModeUnsupported("a recursive call relate.ts tables (its result a known text)");
      if ((outT === "f64" || outT === "int") && ins.some((p) => p !== "out" && (typeOf(port(p)) === "f64" || typeOf(port(p)) === "int"))) throw new ModeUnsupported("a recursive call relate.ts may cut short by its result's bounds");
      return true;
    };
    // The first posted wait that can run now, woken (relate.ts settle).
    const settled = (env: Map<Id, number>, k: (env: Map<Id, number>) => SExpr, at: number): SExpr | null => {
      for (const m of env.keys()) {
        if (!m.startsWith("\u0000wait")) continue;
        const w = posted.get(m)!;
        if (!readyWait(an, w, env)) continue;
        const rest = new Map(env);
        rest.delete(m);
        const woken: ModePlanT = { steps: [{ ...w, waits: undefined } as typeof w] };
        wokenAt.set(woken, at);
        return modePlan(an, woken, rest, (e2) => settled(e2, k, at) ?? k(e2), g);
      }
      return null;
    };
    const steps = (i: number, env: Map<Id, number>): SExpr => {
      if (sg) { const w = settled(env, (e2) => steps(i, e2), i); if (w) return w; }
      if (i === plan.steps.length) return plan.branch ? arms(plan.branch, env) : done(env, g);
      const e = plan.steps[i], next = (env: Map<Id, number>) => steps(i + 1, env);
      // A goal that can't run yet is posted, to wait for what it needs.
      if (sg && ((e.waits && !readyWait(an, e, env)) || (e.k === "call" && waitsHere(e.node, (x) => env.get(an.slot(x)))))) {
        let m = waitIds.get(e);
        if (!m) { m = `\u0000wait ${posted.size}`; waitIds.set(e, m); posted.set(m, e); }
        return next(new Map(env).set(m, -1));
      }
      // A goal after equations solved together waits in relate.ts until the
      // solver gives their answer; written out, it has it by then.
      const get = (x: Id) => env.get(an.slot(x));
      // A value built that waits in the plan (bands' samples = cons(a,
      // rest), once rest is known) is a unification in relate.ts: it runs
      // when its value or every field is known; till then it goes after
      // the next goal, and one still waiting at the end leaves an unknown
      // in the answer, which relate.ts's answers drop (solveAnswers).
      const caseReady = (x: typeof e) => x.k !== "case" || get(x.value) !== undefined || x.binds.every((b) => get(b) !== undefined);
      if (!sg && e.waits && e.k === "case" && !caseReady(e)) {
        const j = plan.steps.findIndex((x, k) => k > i && !(x.waits && x.k === "case" && !caseReady(x)));
        if (j > i) { const ss = [...plan.steps]; ss.splice(j + 1, 0, e); ss.splice(i, 1); return modePlan(an, { ...plan, steps: ss }, env, done, g, i); }
        if (plan.branch) { const waiting = plan.steps.slice(i); return modePlan(an, { ...plan, steps: plan.steps.slice(0, i), branch: { ...plan.branch, arms: plan.branch.arms.map((a) => ({ ...a, plan: { ...a.plan, steps: [...waiting, ...a.plan.steps] } })) } }, env, done, g, i); }
        return NONE;
      }
      if (!sg && e.waits && e.k !== "case" && !env.has(SOLVED_TOGETHER)) throw new ModeUnsupported("a goal waits");
      // Text joined and a number shown are posted in relate.ts before they
      // can run, as constraints that wait: here each goes after the next
      // goal till it can (into each arm, past the plan's end).
      if (!sg && e.k === "call" && waitsHere(e.node, get)) {
        // After the next goal that can run (one waiting too stays put).
        const j = plan.steps.findIndex((x, k) => k > i && !(x.k === "call" && waitsHere(x.node, get)));
        if (j > i) { const ss = [...plan.steps]; ss.splice(j + 1, 0, e); ss.splice(i, 1); return modePlan(an, { ...plan, steps: ss }, env, done, g, i); }
        // None: every goal from here waits, so each goes into each arm.
        const waiting = plan.steps.slice(i);
        if (plan.branch) return modePlan(an, { ...plan, steps: plan.steps.slice(0, i), branch: { ...plan.branch, arms: plan.branch.arms.map((a) => ({ ...a, plan: { ...a.plan, steps: [...waiting, ...a.plan.steps] } })) } }, env, done, g, i);
        throw new ModeUnsupported("a constraint left waiting");
      }
      switch (e.k) {
        case "given": return bind(env, e.node, forward(env, e.node), next);
        case "same": {
          if (an.slot(e.a) === an.slot(e.b)) return next(env);
          const a = get(e.a), b = get(e.b);
          if (a !== undefined) return bind(env, e.b, local(a), next);
          if (b !== undefined) return bind(env, e.a, local(b), next);
          throw new ModeUnsupported("two unknowns made one");
        }
        case "case": {
          const val = get(e.value);
          if (val !== undefined) return apart(env, local(val), e.value, e.variant, e.binds, next);
          const fs = e.binds.map(get);
          if (fs.some((x) => x === undefined)) throw new ModeUnsupported("a value built from unknowns");
          // One of a type that keeps a rule on its fields is the solver's,
          // which checks it (relate.ts KEPT): a Float32 of 0.1 was built (I437).
          if (KEPT_TAGS.has(e.variant)) throw new ModeUnsupported("a value of a type that keeps a rule, built");
          return bind(env, e.value, made(e.value, e.variant, fs.map((x) => local(x!))), next);
        }
        case "call": {
          const n = code.nodes[e.node] as Call, head = code.nodes[n.fn];
          const given = head?.kind === "ref" ? fixedOf.get(g)?.get(an.slot(head.target)) : undefined;
          if (head?.kind !== "ref" || (code.nodes[head.target]?.kind === "binder" && !given)) throw new ModeUnsupported("a function known only when it runs");
          const t = code.nodes[head.target], args = n.args.map(get), res = get(n.id);
          const callAt = (d: Id) => modeAt(d, [...n.args.map((x, j): [string, Id] => [String(j), x]), ["out", n.id]]);
          // A function given as a definition, run backwards as it.
          if (given) {
            if (args.every((x) => x !== undefined)) return bind(env, n.id, forward(env, n.id), next);
            const ins = modeOrder([...n.args.flatMap((_, j) => (args[j] !== undefined ? [String(j)] : [])), ...(res !== undefined ? ["out"] : [])]);
            const port = (p: string) => (p === "out" ? n.id : n.args[Number(p)]);
            const vals = ins.map((p) => get(port(p))!);
            if (sg) {
              const ms = modeStream(given, ins, {}, callAt(given)), call: SExpr = { k: "call", fn: ms.fn, args: vals.map((x) => local(x)), tail: false };
              const src = recursiveCall(given, ins, n, port) ? pauseOf(ms.one, thunk(env, ms.one, `${nm(given)}, later`, (h2, e2) => ({ k: "call", fn: ms.fn, args: ins.map((p) => lc(e2.get(an.slot(port(p)))!)), tail: true }))) : call;
              return branchAt(i, src, ms.one, env, (x) => ms.outs.map((p, j): [Id, SExpr] => [port(p), ms.outs.length === 1 ? x : { k: "get", rec: x, t: ms.one as RType, i: j }]), true, ms.fn);
            }
            const all = collecting.has(g), m = modeFn(given, ins, all, {}, callAt(given));
            const r0 = funcs[m.fn].result, one = all ? (r0 as DType).cases.find((x) => x.variant === CONS)!.fields[0].t : r0;
            const outsOf = (x: SExpr) => m.outs.map((p, j): [Id, SExpr] => [port(p), m.outs.length === 1 ? x : { k: "get", rec: x, t: one as RType, i: j }]);
            const call: SExpr = { k: "call", fn: m.fn, args: vals.map((x) => local(x)), tail: false };
            if (all && !DEPTH_FIRST) throw new ModeUnsupported("a call where every answer is wanted, whose order may interleave");
            if (all) return eachAnswer(i, call, r0 as DType, env, outsOf);
            const r = g.locals.push(r0) - 1;
            return { k: "let", i: r, value: call, body: binds(env, outsOf(local(r)), next) };
          }
          if (args.every((x) => x !== undefined)) return bind(env, n.id, forward(env, n.id), next);
          // Equations the interpreter solves together (relate.ts solveSome):
          // the solver's plan for them, with what's known as its inputs.
          if (e.together && t.kind === "builtin") {
            if (!sg) return together(i, e.together, env);
            // In a stream: one way's answer in place; several ways' answers
            // (square's ±√), in the solver's order, as a list.
            try { return together(i, e.together, env); } catch (x) { if (!(x instanceof ModeUnsupported) || !x.message.includes("more than one way")) throw x; }
            return waysStream(i, e.together, env);
          }
          if (t.kind === "def") {
            // A library wrapper of push front (the list's cons), its answer
            // known: taken apart as the cons it builds (modes.ts arrayBack).
            const w = !e.callee && res !== undefined ? wrapperOf(code.nodes, head.target) : null;
            if (w?.builtin === ARRAY_OPS.pushFront && w.args.length === n.args.length) {
              const t0 = typeOf(n.id), item = n.args[w.args[1]], rest = n.args[w.args[0]];
              if (isArray(t0) || (isData(t0) && t0.cases.some((x) => x.variant === CONS))) return apart(env, local(res!), n.id, CONS, [item, rest], next);
            }
            if (!e.callee || e.callee.spec.length) throw new ModeUnsupported("a call in a mode not planned");
            // Every answer in the interpreter's order holds while nothing
            // suspends (relate.ts mplus takes the next arm's first answer
            // at a suspension); a call may.
            const lam = code.nodes[t.body!] as NodeOf<"lambda">;
            const ins = modeOrder(e.callee.known);
            const port = (p: string) => (p === "out" ? n.id : n.args[Number(p)]);
            // A function given as a definition, passed on (map's change).
            const passed: Record<string, Id> = {};
            n.args.forEach((x, j) => { const d = fixedOf.get(g)?.get(an.slot(x)); if (d && ins.includes(String(j))) passed[String(j)] = d; });
            const vals = ins.map((p) => get(port(p)));
            if (vals.some((x, j) => x === undefined && !(ins[j] in passed))) throw new ModeUnsupported("a mode's input not known");
            // In a stream: the callee's stream, after a pause where it's
            // recursive (relate.ts step), bound as a goal of its own.
            if (sg) {
              const ms = modeStream(head.target, ins, passed, callAt(head.target));
              const args2 = ins.filter((p) => !(p in passed));
              const call: SExpr = { k: "call", fn: ms.fn, args: args2.map((p) => local(get(port(p))!)), tail: false };
              const src = recursiveCall(head.target, ins, n, port) ? pauseOf(ms.one, thunk(env, ms.one, `${nm(head.target)}, later`, (h2, e2) => ({ k: "call", fn: ms.fn, args: args2.map((p) => lc(e2.get(an.slot(port(p)))!)), tail: true }))) : call;
              return branchAt(i, src, ms.one, env, (x) => ms.outs.map((p, j): [Id, SExpr] => [port(p), ms.outs.length === 1 ? x : { k: "get", rec: x, t: ms.one as RType, i: j }]), true, ms.fn);
            }
            // Collecting every answer: relate.ts interleaves a callee's
            // answers with the rest at each suspension, an order this
            // doesn't write yet (eachAnswer is depth first).
            if (collecting.has(g)) {
              if (!DEPTH_FIRST) throw new ModeUnsupported("a call where every answer is wanted, whose order may interleave");
              const m = modeFn(head.target, ins, true, passed, callAt(head.target));
              const lt = funcs[m.fn].result as DType, one = lt.cases.find((x) => x.variant === CONS)!.fields[0].t;
              return eachAnswer(i, { k: "call", fn: m.fn, args: vals.filter((_, j) => !(ins[j] in passed)).map((x) => local(x!)), tail: false }, lt, env, (x) => m.outs.map((p, j): [Id, SExpr] => [port(p), m.outs.length === 1 ? x : { k: "get", rec: x, t: one as RType, i: j }]));
            }
            const m = modeFn(head.target, ins, false, passed, callAt(head.target));
            const r = g.locals.push(funcs[m.fn].result) - 1;
            const outs = m.outs.map((p, j): [Id, SExpr] => [port(p), m.outs.length === 1 ? local(r) : { k: "get", rec: local(r), t: funcs[m.fn].result as RType, i: j }]);
            void lam;
            return { k: "let", i: r, value: { k: "call", fn: m.fn, args: vals.filter((_, j) => !(ins[j] in passed)).map((x) => local(x!)), tail: false }, body: binds(env, outs, next) };
          }
          if (t.kind === "variant" && res !== undefined) return apart(env, local(res), n.id, head.target, n.args, next);
          if (t.kind === "builtin" && res !== undefined) {
            const [a, b] = args, R = local(res);
            const len = (x: SExpr): SExpr => ({ k: "rt", fn: "text.length", args: [x] });
            // Text joined: one side known, the other what's left.
            if (head.target === S.concat && (a !== undefined || b !== undefined)) {
              const k0 = a ?? b!, la = g.locals.push("int") - 1, lr = g.locals.push("int") - 1;
              const start: SExpr = a !== undefined ? int(0) : { k: "rt", fn: "int.sub", args: [local(lr), local(la)] };
              const piece: SExpr = { k: "rt", fn: "text.slice", args: [R, start, a !== undefined ? local(la) : local(lr)] };
              const rest: SExpr = a !== undefined ? { k: "rt", fn: "text.slice", args: [R, local(la), local(lr)] } : { k: "rt", fn: "text.slice", args: [R, int(0), start] };
              const fits: SExpr = { k: "op", op: "not", args: [{ k: "rt", fn: "int.less", args: [local(lr), local(la)] }] };
              return { k: "let", i: la, value: len(local(k0)), body: { k: "let", i: lr, value: len(R), body:
                test(fits, test({ k: "rt", fn: "text.equal", args: [piece, local(k0)] }, bind(env, n.args[a !== undefined ? 1 : 0], rest, next))) } };
            }
            // A number shown, read back: the number whose show is the text
            // (relate.ts wake "show": only show's own spelling).
            if ((head.target === S.show || head.target === S.showExact) && a === undefined && typeOf(n.id) === "text") {
              const x = g.locals.push("f64") - 1;
              return { k: "let", i: x, value: { k: "rt", fn: "text.readNumber", args: [R] }, body: test({ k: "rt", fn: "text.equal", args: [{ k: "rt", fn: head.target === S.show ? "number.show" : "number.exact", args: [local(x)] }, R] }, bind(env, n.args[0], local(x), next)) };
            }
            // An Int's the same way (relate.ts's INT_OPS.show: only the
            // spelling show writes, so "007" and "-0" read back as nothing).
            if (head.target === INT_OPS.show && a === undefined && typeOf(n.id) === "text") {
              const x = g.locals.push("int") - 1;
              return { k: "let", i: x, value: { k: "rt", fn: "int.read", args: [R] }, body: test({ k: "rt", fn: "text.equal", args: [{ k: "rt", fn: "int.show", args: [local(x)] }, R] }, bind(env, n.args[0], local(x), next)) };
            }
            // Text joined with neither side known, every answer wanted:
            // each cut, the shortest first side first, with the rest after.
            if (head.target === S.concat && a === undefined && b === undefined && sg) {
              const { fn, lt } = cutsFn();
              const pair = lt.cases.find((x) => x.variant === CONS)!.fields[0].t as RType;
              // How long the first side can be (relate.ts fits' past): a
              // number shown has no space, so in "1 22 333 …" the front of
              // `show(n) ++ " " ++ rest` ends by the first space plus the
              // " ". Longer cuts would fail its wait at once; without the
              // bound each item read back tried every cut of the rest.
              const limitOf = (side: Id, depth: number): SExpr | null => {
                if (depth === 0) return null;
                const sl = an.slot(side);
                for (const k of env.keys()) {
                  const w = isMark(k) ? posted.get(k) : undefined;
                  if (w?.k !== "call") continue;
                  const m = code.nodes[w.node] as Call, hd = code.nodes[m.fn];
                  if (hd?.kind !== "ref" || an.slot(m.id) !== sl) continue;
                  if (hd.target === S.show || hd.target === S.showExact || hd.target === INT_OPS.show) {
                    const r = g.locals.push("int") - 1;
                    return { k: "attempt", body: { k: "rt", fn: "text.find", args: [R, { k: "text", v: " " }] }, res: r, ok: local(r), otherwise: len(R), t: "int" };
                  }
                  if (hd.target !== S.concat) return null;
                  const tail = get(m.args[1]);
                  if (tail === undefined) return null;
                  const inner = limitOf(m.args[0], depth - 1);
                  return inner && { k: "rt", fn: "int.add", args: [inner, len(local(tail))] };
                }
                return null;
              };
              const limit = limitOf(n.args[0], 2);
              let upTo = len(R);
              if (limit) {
                const lim = g.locals.push("int") - 1, all = g.locals.push("int") - 1;
                upTo = { k: "let", i: lim, value: limit, body: { k: "let", i: all, value: len(R), body: { k: "if", cond: { k: "rt", fn: "int.less", args: [local(lim), local(all)] }, then: local(lim), else: local(all), t: "int" } } };
              }
              const list: SExpr = { k: "call", fn, args: [R, upTo, { k: "new", t: lt, c: lt.cases.findIndex((x) => x.variant === NIL), args: [] }], tail: false };
              return branchAt(i, { k: "call", fn: fromListFn(lt), args: [list], tail: false }, pair, env, (x) => [[n.args[0], { k: "get", rec: x, t: pair, i: 0 }], [n.args[1], { k: "get", rec: x, t: pair, i: 1 }]], false);
            }
            if (head.target === S.concat && a === undefined && b === undefined && collecting.has(g)) {
              const { fn, lt } = cutsFn();
              const pair = lt.cases.find((x) => x.variant === CONS)!.fields[0].t as RType;
              return eachAnswer(i, { k: "call", fn, args: [R, len(R), { k: "new", t: lt, c: lt.cases.findIndex((x) => x.variant === NIL), args: [] }], tail: false }, lt, env, (x) => [[n.args[0], { k: "get", rec: x, t: pair, i: 0 }], [n.args[1], { k: "get", rec: x, t: pair, i: 1 }]]);
            }
            // Numbers: one unknown, by + − and negation (relate.ts does the same).
            // An array's front, its answer known (modes.ts arrayBack): none
            // is the empty array, some pair(item, rest) the rest with the
            // item pushed on its front.
            const at = typeOf(n.args[0] ?? ""), ot = typeOf(n.id);
            if (head.target === ARRAY_OPS.front && a === undefined && isArray(at) && isData(ot)) {
              const c = ot.cases.findIndex((x) => x.variant === SOME), pt = ot.cases[c]?.fields[0]?.t;
              if (c >= 0 && pt && isRecord(pt as never)) {
                const p = g.locals.push(pt as RType) - 1;
                return { k: "case", scrut: R, s: g.locals.push(ot) - 1, t: ot, result: rt, arms: ot.cases.map((_, j) => (j === c
                  ? { k: "let", i: p, value: { k: "field", rec: R, t: ot, c, i: 0 }, body: bind(env, n.args[0], { k: "rt", fn: `array.pushFront.a${at.index}`, args: [{ k: "get", rec: local(p), t: pt as RType, i: 1 }, { k: "get", rec: local(p), t: pt as RType, i: 0 }] }, next) }
                  : bind(env, n.args[0], { k: "rt", fn: `array.empty.a${at.index}`, args: [] }, next))) };
              }
            }
            const isInt = INT_OPS.add === head.target || INT_OPS.sub === head.target || INT_OPS.neg === head.target;
            const sub = (x: SExpr, y: SExpr): SExpr => (isInt ? { k: "rt", fn: "int.sub", args: [x, y] } : { k: "op", op: "sub", args: [x, y] });
            const add = (x: SExpr, y: SExpr): SExpr => (isInt ? { k: "rt", fn: "int.add", args: [x, y] } : { k: "op", op: "add", args: [x, y] });
            const plus = head.target === B.add || head.target === INT_OPS.add, minus = head.target === B.sub || head.target === INT_OPS.sub;
            if (plus && a !== undefined) return bind(env, n.args[1], sub(R, local(a)), next);
            if (plus && b !== undefined) return bind(env, n.args[0], sub(R, local(b)), next);
            if (minus && a !== undefined) return bind(env, n.args[1], sub(local(a), R), next);
            if (minus && b !== undefined) return bind(env, n.args[0], add(R, local(b)), next);
            if (head.target === B.neg) return bind(env, n.args[0], { k: "op", op: "neg", args: [R] }, next);
            if (head.target === INT_OPS.neg) return bind(env, n.args[0], { k: "rt", fn: "int.neg", args: [R] }, next);
          }
          // Another Float64 operation with one side unknown (x / 2 = s): as
          // relate.ts, the solver's plan for that one equation.
          if (t.kind === "builtin" && NUMERIC[head.target] && typeOf(n.id) === "f64") return together(i, 1, env);
          throw new ModeUnsupported(`a call with no backwards reading here (${nm(head.target)}, ${args.map((x) => x !== undefined).join("/")}, ${res !== undefined})`);
        }
        case "unfold": {
          // One level down of a fold run backwards, every answer: the
          // fold's arms as a mode function of their own (unfoldFn).
          if (sg) {
            const part = get(e.part), result = get(e.result);
            if ((part === undefined) === (result === undefined)) throw new ModeUnsupported("an unfold with both or neither of its ends known");
            const owner = code.defs.find((d) => { const td = code.nodes[(code.nodes[d] as NodeOf<"def">).body ?? ""]; return td?.kind === "typedef" && td.variants.includes(e.variant); });
            if (!owner || fieldShapes(code, owner, e.variant)[e.index] === "nested") throw new ModeUnsupported("unfolding a container of trees");
            const known = part !== undefined ? "part" : "result";
            const inFold = new Set(subtree(code, e.fold).map((x) => an.slot(x)));
            const outside = [...env.keys()].filter((x) => !inFold.has(x) && !String(x).startsWith(`${e.fold}#`) && !isMark(x)).sort();
            const u = unfoldStream(an, e, known, outside, outside.map((x) => g.locals[env.get(x)!]), fixedOf.get(g));
            // Each level starts after a pause (relate.ts unfoldGoal's once).
            const src = pauseOf(u.one, thunk(env, u.one, `${nm(e.fold)} one level down, later`, (_h2, e2) => ({ k: "call", fn: u.fn, args: [lc(e2.get(an.slot(known === "part" ? e.part : e.result))!), ...outside.map((x) => lc(e2.get(x)!))], tail: true })));
            return branchAt(i, src, u.one, env, (x) => [[known === "part" ? e.result : e.part, x]], true, u.fn);
          }
          if (!collecting.has(g)) throw new ModeUnsupported("an unfold where one answer is wanted");
          if (!DEPTH_FIRST) throw new ModeUnsupported("unfolding where every answer is wanted, whose order may interleave");
          const part = get(e.part), result = get(e.result);
          if ((part === undefined) === (result === undefined)) throw new ModeUnsupported("an unfold with both or neither of its ends known");
          const known = part !== undefined ? "part" : "result";
          const inFold = new Set(subtree(code, e.fold).map((x) => an.slot(x)));
          const outside = [...env.keys()].filter((x) => !inFold.has(x) && !String(x).startsWith(`${e.fold}#`) && !isMark(x)).sort();
          const u = unfoldFn(an, e, known, outside, outside.map((x) => g.locals[env.get(x)!]), fixedOf.get(g));
          return eachAnswer(i, { k: "call", fn: u, args: [local((part ?? result)!), ...outside.map((x) => local(env.get(x)!))], tail: false }, funcs[u].result as DType, env, (x) => [[known === "part" ? e.result : e.part, x]]);
        }
        default: throw new ModeUnsupported(`a ${e.k} goal`);
      }
    };
    // Each answer of `list` (in order), bound by `bound`, with the plan's
    // goals after step i: their answers, each item's before the next's,
    // before what's collected after. A function of its own, over the list
    // and every value known here.
    const eachAnswer = (i: number, list: SExpr, lt: DType, env: Map<Id, number>, bound: (x: SExpr) => [Id, SExpr][]): SExpr => {
      const after = collecting.get(g)!, rest = rt as DType;
      const live = [...env.entries()].filter(([x]) => x !== SOLVED_TOGETHER);
      const h: SFunc = { def: g.def, name: `${g.name}, each`, params: [lt, rest, ...live.map(([, j]) => g.locals[j])], result: rest, locals: [lt, rest, ...live.map(([, j]) => g.locals[j])], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
      const hi = funcs.push(h) - 1;
      if (fixedOf.has(g)) fixedOf.set(h, fixedOf.get(g)!);
      const envH = new Map<Id, number>(live.map(([x], j) => [x, j + 2]));
      if (env.has(SOLVED_TOGETHER)) envH.set(SOLVED_TOGETHER, -1);
      const s = h.locals.push(lt) - 1, later = h.locals.push(rest) - 1, r = h.locals.push(rest) - 1, item = h.locals.push(lt.cases.find((x) => x.variant === CONS)!.fields[0].t) - 1;
      const cons = lt.cases.findIndex((x) => x.variant === CONS);
      const tailOf: SExpr = { k: "call", fn: hi, args: [{ k: "field", rec: { k: "local", i: s }, t: lt, c: cons, i: 1 }, { k: "local", i: 1 }, ...live.map((_, j) => ({ k: "local", i: j + 2 }) as SExpr)], tail: false };
      const was = collecting.get(h);
      collecting.set(h, later);
      let body: SExpr;
      try {
        const sub: ModePlanT = { ...plan, steps: plan.steps.slice(i + 1) };
        const bindAll = (e: Map<Id, number>, xs: [Id, SExpr][]): SExpr => {
          if (!xs.length) return modePlan(an, sub, e, done, h);
          const [[node, v], ...more] = xs, slot = an.slot(node), at = e.get(slot);
          const t = stype(zonk(foldPort(node)));
          if (!t || t === "host") throw new ModeUnsupported(`a value of type ${whyNot(zonk(foldPort(node)))}`);
          if (at !== undefined) return { k: "if", cond: same({ k: "local", i: at }, v, t, h, false), then: bindAll(e, more), else: { k: "fail" }, t: rest };
          const l = h.locals.push(t) - 1;
          return { k: "let", i: l, value: v, body: bindAll(new Map(e).set(slot, l), more) };
        };
        body = bindAll(envH, bound({ k: "local", i: item }));
      } finally { if (was === undefined) collecting.delete(h); else collecting.set(h, was); }
      h.body = { k: "case", scrut: { k: "local", i: 0 }, s, t: lt, result: rest, arms: lt.cases.map((c, ci) => ci !== cons ? { k: "local", i: 1 } as SExpr
        : { k: "let", i: item, value: { k: "field", rec: { k: "local", i: s }, t: lt, c: cons, i: 0 }, body: { k: "let", i: later, value: tailOf, body: { k: "attempt", body, res: r, ok: { k: "local", i: r }, otherwise: { k: "local", i: later }, t: rest } } }) };
      return { k: "call", fn: hi, args: [list, local(after), ...live.map(([, j]) => local(j))], tail: false };
    };
    // Equations solved together (bands run backwards: a + b and a − b
    // known), written as the plan relate.ts has the solver make for them,
    // linear steps and checks; each Float64 answer finite, as there.
    const together = (i: number, count: number, env: Map<Id, number>): SExpr => {
      const names = new Map<Id, string>(), slots = new Map<string, Id>(), known: string[] = [], made = new Map<string, number>();
      const term = (x: Id): Expr => {
        const s = an.slot(x), lit = code.nodes[x];
        if (env.get(s) === undefined && lit?.kind === "lit" && typeof lit.value === "number") return { k: "num", v: lit.value };
        if (typeOf(x) !== "f64") throw new ModeUnsupported("equations solved together on something other than Float64s");
        let v = names.get(s);
        if (!v) { names.set(s, (v = `v${names.size}`)); slots.set(v, s); if (env.get(s) !== undefined) known.push(v); }
        return { k: "var", name: v };
      };
      const eqs = plan.steps.slice(i, i + count).map((x) => {
        const c = x.k === "call" ? (code.nodes[x.node] as Call) : undefined, h = c ? code.nodes[c.fn] : undefined;
        const op = h?.kind === "ref" ? NUMERIC[h.target] : undefined;
        if (!c || !op) throw new ModeUnsupported("equations solved together that aren't arithmetic");
        return { lhs: term(c.id), rhs: { k: "call", f: op, args: c.args.map(term) } as Expr };
      });
      const rel = relation({ name: "here", ports: [...slots.keys()], eqs: eqs as never[] }) as never;
      let written = writablePlan(rel, known), wr: Written = {};
      // One a branch of may leave a value free (c · x = y, c = 0): no
      // answer there, as relate.ts's answers drop one with an unknown.
      if (!written) {
        const p = writablePlan(rel, known, true);
        if (p && p.every((x) => x.type !== "tear" && (x.type !== "solve" || x.branches.every((b) => !b.params.length)))) { written = p; wr = { free: () => NONE, eqs: eqs as never }; }
      }
      if (!written) throw new ModeUnsupported("equations solved together by a plan not written yet");
      const at = (v: string) => env.get(slots.get(v)!) ?? made.get(v) ?? made.set(v, g.locals.push("f64") - 1).get(v)!;
      // Several ways (square's ±√), every answer wanted: each way's answer
      // with the rest after it, in the solver's order, one an earlier way
      // gave too given once (the solver's key, as writtenSolve's search).
      const wayLater = new Map<number, number>();
      const clean = (x: SExpr, name: string): SExpr => ({ k: "call", fn: cleanFn(!maybeNoise(written as Step[], name)), args: [x], tail: false });
      const unknown = [...slots.keys()].filter((v) => !known.includes(v));
      const fresh = () => g.locals.push("f64") - 1;
      const seenBefore = (path: number[]): SExpr[] => Array.from({ length: path[0] ?? 0 }, (_, w) => {
        const mine = new Map<string, number>(known.map((v) => [v, at(v)]));
        const again = (v: string) => { let k = mine.get(v); if (k === undefined) mine.set(v, (k = fresh())); return k; };
        const same = (): SExpr => unknown.map((x) => (rest: SExpr) => roundedKey(clean(local(at(x)), x), fresh, (a) => roundedKey(clean(local(again(x)), x), fresh, (b) => ({ k: "if", cond: { k: "op", op: "equal", args: [a, b] }, then: rest, else: NONE, t: "f64" }))))
          .reduceRight<SExpr>((rest, t) => t(rest), { k: "num", v: 1 });
        const res = fresh();
        return { k: "attempt", body: writtenSteps(written, again, same, () => NONE, "f64", undefined, [w]), res, ok: { k: "num", v: 1 }, otherwise: { k: "num", v: 0 }, t: "f64" };
      });
      try {
        // Each unknown rounded as the solver rounds its answers (C195a).
        return writtenSteps(written, at, (path) => {
          const e = count > 1 ? new Map(env).set(SOLVED_TOGETHER, -1) : new Map(env), lets: [number, number, string][] = [];
          for (const [v, s] of slots) {
            if (e.has(s)) continue;
            if (!made.has(v)) throw new ModeUnsupported("equations solved together, leaving one free");
            const r = g.locals.push("f64") - 1;
            lets.push([r, made.get(v)!, v]);
            e.set(s, r);
          }
          const was = collecting.get(g), several = path.length > 0 && was !== undefined;
          if (several && !wayLater.has(path[0])) wayLater.set(path[0], g.locals.push(rt) - 1);
          if (several) collecting.set(g, wayLater.get(path[0])!);
          let body: SExpr;
          try { body = lets.reduceRight<SExpr>((b, [r, x, v]) => ({ k: "let", i: r, value: clean(local(x), v), body: b }), steps(i + count, e)); } finally { if (several) collecting.set(g, was!); }
          return several ? seenBefore(path).reduceRight<SExpr>((rest, seen) => ({ k: "if", cond: { k: "op", op: "equal", args: [seen, { k: "num", v: 1 }] }, then: NONE, else: rest, t: rt }), body) : body;
        }, () => NONE, rt, (_, each) => {
          const after = collecting.get(g);
          if (after === undefined) throw new NotWritten("a plan with more than one way");
          return each.reduceRight<SExpr>((later, body, k) => {
            if (!wayLater.has(k)) wayLater.set(k, g.locals.push(rt) - 1);
            const l = wayLater.get(k)!, r = g.locals.push(rt) - 1;
            return { k: "let", i: l, value: later, body: { k: "attempt", body, res: r, ok: local(r), otherwise: local(l), t: rt } };
          }, local(after));
        }, undefined, wr);
      } catch (x) { if (x instanceof NotWritten) throw new ModeUnsupported(`equations solved together, with ${x.message}`); throw x; }
    };
    // A choice of arms: the value known, its arm; else each arm in turn,
    // the next where one gives none.
    const arms = (c: NonNullable<ModePlanT["branch"]>, env: Map<Id, number>): SExpr => {
      if (sg) return armsStream(c, env);
      const val = env.get(an.slot(c.value));
      if (val !== undefined) {
        const other = c.arms.find((a) => a.variant === null), t = typeOf(c.value);
        const plan = (a: (typeof c.arms)[number]) => apart(env, local(val), c.value, a.variant!, a.binds, (e) => modePlan(an, a.plan, e, done, g));
        if (isRecord(t)) { const a = c.arms.find((x) => x.variant !== null); return a ? plan(a) : other ? modePlan(an, other.plan, env, done, g) : NONE; }
        if (!isData(t)) throw new ModeUnsupported("a choice on a value that isn't data");
        // Each case's arm: its fields bound (apart tests the case again, which the printer may keep).
        const rest = other ? modePlan(an, other.plan, env, done, g) : NONE;
        return { k: "case", scrut: local(val), s: g.locals.push(t) - 1, t, arms: t.cases.map((x) => { const a = c.arms.find((y) => y.variant === x.variant); return a ? plan(a) : rest; }), result: rt };
      }
      // otherwise, for a value not known: its arm, then the value, known
      // by its end, must be none of the other arms' cases.
      const arm = (a: (typeof c.arms)[number]): SExpr => {
        if (a.variant !== null) return modePlan(an, a.plan, env, done, g);
        const others = c.arms.filter((x) => x.variant !== null).map((x) => x.variant!);
        return modePlan(an, a.plan, env, (e, h) => {
          const at = e.get(an.slot(c.value));
          if (at === undefined) throw new ModeUnsupported("otherwise, for a value not found in its arm");
          const t = typeOf(c.value);
          if (!isData(t)) throw new ModeUnsupported("otherwise, for a value that isn't data");
          // Its case, none of the others' (a case on it: a tag is an i32).
          return { k: "case", scrut: local(at), s: h.locals.push(t) - 1, t, arms: t.cases.map((x) => (others.includes(x.variant) ? NONE : done(e, h))), result: h.result };
        }, g);
      };
      // Every answer: each arm's before the next's, an arm that gives none
      // adding nothing (as relate.ts gives them while nothing suspends; an
      // unfold suspends at each level).
      const after = collecting.get(g);
      if (after !== undefined) {
        const out = c.arms.reduceRight<SExpr>((later, a) => {
          const l = g.locals.push(rt) - 1, r = g.locals.push(rt) - 1;
          collecting.set(g, l);
          const body = arm(a);
          return { k: "let", i: l, value: later, body: { k: "attempt", body, res: r, ok: local(r), otherwise: local(l), t: rt } };
        }, local(after));
        collecting.set(g, after);
        return out;
      }
      return c.arms.reduceRight<SExpr>((rest, a) => { const r = g.locals.push(rt) - 1; return { k: "attempt", body: arm(a), res: r, ok: local(r), otherwise: rest, t: rt }; }, NONE);
    };
    // Equations solved together with several ways, in a stream: each
    // answer (the unknowns' values) in the solver's order, an answer an
    // earlier way gave too given once (together, collecting), as a list.
    const waysStream = (i: number, count: number, env: Map<Id, number>): SExpr => {
      const unknown: Id[] = [];
      for (const x of plan.steps.slice(i, i + count)) {
        const c = code.nodes[(x as { node: Id }).node] as Call;
        for (const y of [c.id, ...c.args]) { const sl = an.slot(y), lit = code.nodes[y]; if (!env.has(sl) && !(lit?.kind === "lit") && !unknown.includes(sl)) unknown.push(sl); }
      }
      const tupleT: Type = unknown.length === 1 ? { t: "con", id: NUMBER, args: [] } : { t: "con", id: tupleType(unknown.length), args: unknown.map(() => ({ t: "con", id: NUMBER, args: [] }) as Type) };
      const E = stype(tupleT), lt = stype({ t: "con", id: LIST, args: [tupleT] });
      if (!E || !lt || !isData(lt)) throw new ModeUnsupported("equations solved together, their answers as a list");
      const live = [...env.entries()].filter(([x]) => !isMark(x));
      const w: SFunc = { def: "", name: `${g.name}, the solver's answers`, params: live.map(([, j]) => g.locals[j]), result: lt, locals: live.map(([, j]) => g.locals[j]), body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
      const wi = funcs.push(w) - 1;
      if (fixedOf.has(g)) fixedOf.set(w, fixedOf.get(g)!);
      const cons = lt.cases.findIndex((x) => x.variant === CONS), nil = lt.cases.findIndex((x) => x.variant === NIL);
      const none = w.locals.push(lt) - 1, r = w.locals.push(lt) - 1;
      collecting.set(w, none);
      try {
        const envW = new Map<Id, number>(live.map(([x], j) => [x, j] as [Id, number]));
        const doneW = (e2: Map<Id, number>, h: SFunc): SExpr => {
          const vs = unknown.map((x) => e2.get(x));
          if (vs.some((x) => x === undefined)) throw new ModeUnsupported("equations solved together, leaving one free");
          const one: SExpr = unknown.length === 1 ? lc(vs[0]!) : { k: "make", t: E as RType, args: vs.map((x) => lc(x!)) };
          return { k: "new", t: lt, c: cons, args: [one, lc(collecting.get(h)!)] };
        };
        const body = modePlan(an, { steps: plan.steps.slice(i, i + count) }, envW, doneW, w);
        w.body = { k: "let", i: none, value: { k: "new", t: lt, c: nil, args: [] }, body: { k: "attempt", body, res: r, ok: lc(r), otherwise: lc(none), t: lt } };
      } finally { collecting.delete(w); }
      const list: SExpr = { k: "call", fn: wi, args: live.map(([, j]) => lc(j)), tail: false };
      const src: SExpr = { k: "call", fn: fromListFn(lt), args: [list], tail: false };
      return branchAt(i + count - 1, src, E, env, (x) => unknown.map((sl, j): [Id, SExpr] => [sl, unknown.length === 1 ? x : { k: "get", rec: x, t: E as RType, i: j }]), false);
    };
    // A choice of arms in a stream (relate.ts choose): the value known, its
    // arm; else disj of the arms, each a plan of its own, after a pause
    // when it's a fold's (unfolding may go on forever).
    const armsStream = (c: NonNullable<ModePlanT["branch"]>, env: Map<Id, number>): SExpr => {
      const A = sg!.A, kA = kit(A);
      if (sg!.probe) return { k: "new", t: kA.st, c: 0, args: [] };
      const chain = (a: (typeof c.arms)[number], e: Map<Id, number>, h: SFunc, finish = sg!.done) => streamChain(an, a.plan, e, finish, h, A, sg!.fixed);
      const val = env.get(an.slot(c.value));
      const t = typeOf(c.value);
      if (val !== undefined) {
        const other = c.arms.find((a) => a.variant === null);
        const plan = (a: (typeof c.arms)[number]) => apart(env, local(val), c.value, a.variant!, a.binds, (e) => chain(a, e, g));
        if (isRecord(t)) { const a = c.arms.find((x) => x.variant !== null); return a ? plan(a) : other ? chain(other, env, g) : { k: "new", t: kA.st, c: 0, args: [] }; }
        if (!isData(t)) throw new ModeUnsupported("a choice on a value that isn't data");
        const rest = other ? chain(other, env, g) : NONE;
        return { k: "case", scrut: local(val), s: g.locals.push(t) - 1, t, arms: t.cases.map((x) => { const a = c.arms.find((y) => y.variant === x.variant); return a ? plan(a) : rest; }), result: rt };
      }
      // otherwise, the value not known: relate.ts tries each case not
      // written; one such case is the arm with the value that case.
      const written = c.arms.filter((x) => x.variant !== null).map((x) => x.variant!);
      const node = code.nodes[c.node];
      const others = isData(t) ? t.cases.map((x) => x.variant).filter((v) => !written.includes(v)) : [];
      if (c.arms.some((a) => a.variant === null) && others.length > 1) throw new ModeUnsupported("otherwise, for a value not known, standing for several cases");
      if (c.arms.some((a) => a.variant !== null) && c.exclusive) throw new ModeUnsupported("a choice of arms that each make the value");
      const armOf = (a: (typeof c.arms)[number], e: Map<Id, number>, h: SFunc): SExpr => a.variant !== null ? chain(a, e, h) : chain(a, e, h, (e2, hh) => {
        const at = e2.get(an.slot(c.value));
        if (at === undefined || !isData(t)) throw new ModeUnsupported("otherwise, for a value not found in its arm");
        return { k: "case", scrut: local(at), s: hh.locals.push(t) - 1, t, arms: t.cases.map((x) => (written.includes(x.variant) ? { k: "new", t: kA.st, c: 0, args: [] } as SExpr : sg!.done(e2, hh))), result: kA.st };
      });
      // disj: the first arm's answers, the next arm's at its pauses
      // (mplus), each later arm in a thunk.
      const disj = (h: SFunc, e: Map<Id, number>, from: number): SExpr => {
        if (from === c.arms.length) return kA.empty;
        const later = from + 1 < c.arms.length ? thunkIn(h, e, A, `${g.name}, arm ${from + 1}`, (h2, e2) => disjBody(h2, e2, from + 1)) : kA.empty;
        return { k: "call", fn: kA.mplus, args: [armOf(c.arms[from], e, h), later], tail: false };
      };
      const disjBody = (h: SFunc, e: Map<Id, number>, from: number): SExpr => disj(h, e, from);
      if (node?.kind === "fold") return pauseOf(A, thunk(env, A, `${g.name}, unfolding`, (h, e) => disj(h, e, 0)));
      return disj(g, env, 0);
    };
    // A thunk written in function h (not g): what's known in h captured.
    const thunkIn = (h: SFunc, env: Map<Id, number>, T: LType, name: string, body: (h2: SFunc, env: Map<Id, number>) => SExpr): SExpr => {
      const live = [...env.entries()].filter(([x]) => !isMark(x)), marks = [...env.entries()].filter(([x]) => isMark(x));
      const c = closureFn(name, kit(T).th, live.map(([, j]) => h.locals[j]), (h2, caps) => {
        if (fixedOf.has(g)) fixedOf.set(h2, fixedOf.get(g)!);
        return body(h2, new Map<Id, number>([...live.map(([x], j) => [x, caps[j]] as [Id, number]), ...marks]));
      });
      return closed(c, live.map(([, j]) => lc(j)));
    };
    return steps(start, env0);
  }
  // A fold's ports one level down (modes.ts frames them `fold#part`,
  // `fold#out`): the value folded, and the fold's result.
  function foldPort(x: Id): Id {
    const m = /^(.*)#(part|out)$/.exec(x), f = m ? code.nodes[m[1]] : undefined;
    return f?.kind === "fold" ? (m![2] === "part" ? f.scrutinee : f.id) : x;
  }
  // A join of texts or a show that can't run yet with what's known.
  function waitsHere(node: Id, get: (x: Id) => number | undefined): boolean {
    const n = code.nodes[node] as Call, h = code.nodes[n.fn];
    if (h?.kind !== "ref" || (h.target !== S.concat && h.target !== S.show && h.target !== S.showExact && h.target !== INT_OPS.show)) return false;
    const args = n.args.map(get), res = get(n.id);
    if (args.every((x) => x !== undefined)) return false;
    if (h.target === S.show || h.target === S.showExact || h.target === INT_OPS.show) return res === undefined;
    return res === undefined;
  }
  function cleanFn(exact: boolean): number {
    const key = exact ? "number.clean exact" : "number.clean";
    if (index.has(key)) return index.get(key)!;
    const g: SFunc = { def: "", name: exact ? "number clean exact" : "number clean", params: ["f64"], result: "f64", locals: ["f64"], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    index.set(key, funcs.push(g) - 1);
    g.body = cleanBody(() => g.locals.push("f64") - 1, exact);
    return index.get(key)!;
  }
  // A definition relate.ts runs backwards by a rule of its own may give
  // several answers where its code's mode says one or none (I444: has key
  // given true, the map's walk semidet by its code, the rule every key).
  const ruledDefs = new Set([...RULED_LIST_DEFS, ...RULED_KEYED_DEFS].map((d) => PRELUDE_DEFS[d]).filter((d) => d !== undefined));
  function atMostOne(code: Code, n: Use): boolean {
    try {
      const p = planSolve(code, n);
      if (p.mode !== "relational") return p.status === "solved" && !p.many;
      if (ruledDefs.has(originalOf(useTarget(code.nodes, n)))) return false;
      const v = solveMode(code, n);
      return !!v && !v.stuck.length && v.ends && (determinism(v.answers) === "det" || determinism(v.answers) === "semidet");
    } catch { return false; }
  }
  function float32Inside(t: LType, seen = new Set<LType>()): boolean {
    if (typeof t !== "object" || seen.has(t)) return false;
    if (isFloat32(t)) return true;
    seen.add(t);
    if (isRecord(t)) return t.fields.some((x) => float32Inside(x.t, seen));
    if (isData(t)) return t.cases.some((c) => c.fields.some((x) => float32Inside(x.t, seen)));
    if ("item" in t) return float32Inside((t as { item: LType }).item, seen);
    return false;
  }
  function boolInside(t: LType, seen = new Set<LType>()): boolean {
    if (t === "i32") return true;
    if (typeof t !== "object" || seen.has(t)) return false;
    seen.add(t);
    if (isRecord(t)) return t.fields.some((x) => boolInside(x.t, seen));
    if (isData(t)) return t.cases.some((c) => c.fields.some((x) => boolInside(x.t, seen)));
    return false;
  }

  // Where Bools are inside values of these types, for the runtime to turn
  // only those paths (core-rt.ts turnedBy, C347): nodes, each "b" (a Bool),
  // { a: item } (an array) or { t: { variant: [field, …] } } (data or a
  // record, its fields that hold one), refs their places in the list or
  // -1 for none; then a root for each type. URI-encoded, so the rt name's
  // parts stay split by ":".
  function boolShapes(ts: LType[]): string {
    const nodes: unknown[] = [], at = new Map<LType, number>();
    const ref = (t: LType): number => {
      if (t === "i32") return nodes.push("b") - 1;
      if (typeof t !== "object") return -1;
      if (at.has(t)) return at.get(t)!;
      if (isArray(t)) { const item = ref(t.item); if (item < 0) return -1; const i = nodes.push({ a: item }) - 1; at.set(t, i); return i; }
      if (!boolInside(t) || (!isRecord(t) && !isData(t))) return -1;
      const node: { t: Record<Id, number[]> } = { t: {} }, i = nodes.push(node) - 1;
      at.set(t, i);
      for (const c of isRecord(t) ? [t] : t.cases) { const fs = c.fields.map((x) => ref(x.t)); if (fs.some((x) => x >= 0)) node.t[c.variant] = fs; }
      return i;
    };
    const r = ts.map(ref);
    return encodeURIComponent(JSON.stringify({ n: nodes, r }));
  }

  // A function with several answers, at t or inside it (C137c22).
  function severalInside(t: LType, seen = new Set<LType>()): boolean {
    if (typeof t !== "object" || seen.has(t)) return false;
    seen.add(t);
    if (isFn(t)) return !!t.several || t.params.some((x) => severalInside(x, seen)) || severalInside(t.result, seen);
    if (isRecord(t)) return t.fields.some((x) => severalInside(x.t, seen));
    if (isData(t)) return t.cases.some((c) => c.fields.some((x) => severalInside(x.t, seen)));
    if (isArray(t)) return severalInside(t.item, seen);
    return false;
  }

  // A Float64 compared: named and finite, or the program stops. A shader's
  // is the GPU's own (SPEC §10.3).
  const used = (f: SFunc, x: SExpr, body: (l: SExpr) => SExpr): SExpr => (opts.shader ? body(x) : held(f, fin(f, x), body));
  // equal on values of type t, by the evaluator's rule (run.ts equal).
  function same(x: SExpr, y: SExpr, t: LType, f: SFunc, tail: boolean): SExpr {
    if (t === "i32") return { k: "op", op: "beq", args: [x, y] };
    if (t === "int32") return { k: "op", op: "ieq", args: [x, y] };
    if (isFn(t)) throw new Refused("compares functions");
    if (isArray(t)) return { k: "call", fn: arrayLoop(t, "="), args: [x, y], tail };
    if (t === "int") return { k: "rt", fn: "int.equal", args: [x, y] };
    if (t === "text") return { k: "rt", fn: "text.equal", args: [x, y] };
    if (isTable(t)) throw new Refused("compares tables (their meaning does, in the library)");
    if (t === "host") throw new Refused("compares a cell, which isn't lowered");
    if (t === "i64") throw new Error("a machine word is made after lowering (machine-words.ts)");
    if (t !== "f64") return { k: "call", fn: equality(t), args: [x, y], tail };
    // Two Float64s exactly (run.ts sameNumber, L197), each used here, so an
    // overflow stops inside a list, a tuple or a record as alone (I2095).
    // Equal ones are one number, checked once.
    if (opts.shader) return { k: "op", op: "equal", args: [x, y] };
    const bool = (v: boolean): SExpr => ({ k: "bool", v });
    return held(f, x, (lx) => held(f, y, (ly) => ({ k: "if", cond: op("equal", lx, ly), then: used(f, lx, () => bool(true)), else: used(f, lx, () => used(f, ly, () => bool(false))), t: "i32" })));
  }
  // compare's order (run.ts compareValues) as −1, 0 or 1: numbers by
  // value (exactly), Bools and cases in the order their type declares them, text by
  // code point, fractions by value, then fields left to right.
  function compared(x: SExpr, y: SExpr, t: LType, f: SFunc, tail: boolean): SExpr {
    const num = (v: number): SExpr => ({ k: "num", v });
    const pick = (eq: SExpr, lt: SExpr): SExpr => ({ k: "if", cond: eq, then: num(0), else: { k: "if", cond: lt, then: num(-1), else: num(1), t: "f64" }, t: "f64" });
    if (isFn(t)) throw new Refused("compares functions");
    if (t === "f64") {
      // Exactly, and an overflow stops (I2095); in a shader NaN is after
      // every other Float64 (run.ts numberOrder).
      const op = (o: Op, ...args: SExpr[]): SExpr => ({ k: "op", op: o, args });
      const nan = (e: SExpr) => op("not", op("equal", e, e));
      if (opts.shader) return pick(op("or", op("equal", x, y), op("and", nan(x), nan(y))), op("or", op("less", x, y), op("and", nan(y), op("not", nan(x)))));
      return used(f, x, (lx) => used(f, y, (ly) => pick(op("equal", lx, ly), op("less", lx, ly))));
    }
    if (t === "i32") return pick({ k: "op", op: "beq", args: [x, y] }, { k: "op", op: "not", args: [x] });
    if (t === "int") return pick({ k: "rt", fn: "int.equal", args: [x, y] }, { k: "rt", fn: "int.less", args: [x, y] });
    if (t === "int32") return pick({ k: "op", op: "ieq", args: [x, y] }, { k: "op", op: "iless", args: [x, y] });
    if (t === "text") return pick({ k: "rt", fn: "text.equal", args: [x, y] }, { k: "rt", fn: "text.less", args: [x, y] });
    if (isArray(t)) return { k: "call", fn: arrayLoop(t, "<"), args: [x, y], tail };
    if (isTable(t)) throw new Refused("compares tables (their meaning does, in the library)");
    if (t === "host") throw new Refused("orders a cell, which isn't lowered");
    if (t === "i64") throw new Error("a machine word is made after lowering (machine-words.ts)");
    return { k: "call", fn: ordering(t), args: [x, y], tail };
  }
  // equal ("=") or compare ("<") on two arrays, as the evaluator has them
  // (std.ts ArrayView's fields: the length, then the items): the lengths,
  // then the items in order by a loop of tail calls, stopping at the first
  // that differs (C66).
  function arrayLoop(t: AType, how: "=" | "<"): number {
    const key = `${how}${t.key}`;
    if (index.has(key)) return index.get(key)!;
    if (opts.shader) throw new Refused("compares arrays (not in shaders yet)");
    const eq = how === "=", result: LType = eq ? "i32" : "f64";
    const g: SFunc = { def: ARRAY, name: `${t.name}.${eq ? "equal" : "compare"}`, params: [t, t], result, locals: [t, t], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    index.set(key, funcs.push(g) - 1);
    const h: SFunc = { def: ARRAY, name: `${g.name}.from`, params: [t, t, "int"], result, locals: [t, t, "int"], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const hi = funcs.push(h) - 1;
    const loc = (i: number): SExpr => ({ k: "local", i }), rt = (fn: string, ...args: SExpr[]): SExpr => ({ k: "rt", fn: `${fn}.a${t.index}`, args });
    const [a, b, k] = [loc(0), loc(1), loc(2)];
    const done: SExpr = eq ? { k: "bool", v: true } : { k: "num", v: 0 };
    const from = (i: SExpr): SExpr => ({ k: "call", fn: hi, args: [a, b, i], tail: true });
    // Item k of each, then the rest from k + 1.
    const next = from({ k: "rt", fn: "int.add", args: [k, { k: "int", v: 1n }] });
    const items = (x: SExpr) => rt("array.get", x, k);
    if (eq) {
      g.body = { k: "if", cond: { k: "rt", fn: "int.equal", args: [rt("array.length", a), rt("array.length", b)] }, then: from({ k: "int", v: 0n }), else: { k: "bool", v: false }, t: "i32" };
      h.body = { k: "if", cond: { k: "rt", fn: "int.equal", args: [k, rt("array.length", a)] }, then: done, else: { k: "if", cond: same(items(a), items(b), t.item, h, false), then: next, else: { k: "bool", v: false }, t: "i32" }, t: "i32" };
    } else {
      const c = g.locals.push("f64") - 1, d = h.locals.push("f64") - 1;
      g.body = { k: "let", i: c, value: compared(rt("array.length", a), rt("array.length", b), "int", g, false), body: { k: "if", cond: { k: "op", op: "equal", args: [loc(c), { k: "num", v: 0 }] }, then: from({ k: "int", v: 0n }), else: loc(c), t: "f64" } };
      h.body = { k: "if", cond: { k: "rt", fn: "int.equal", args: [k, rt("array.length", a)] }, then: done, else: { k: "let", i: d, value: compared(items(a), items(b), t.item, h, false), body: { k: "if", cond: { k: "op", op: "equal", args: [loc(d), { k: "num", v: 0 }] }, then: next, else: loc(d), t: "f64" } }, t: "f64" };
    }
    return index.get(key)!;
  }
  // An array sorted by compare (C355, `array of List`'s sort): runs of 1,
  // 2, 4 … items merged side by side into a new array each pass, by
  // positions, every loop a tail call. An item of the second run goes
  // first only when it is before the first's, so equal items keep their
  // order, as the library's merge sort keeps them: the same answer.
  function arraySort(t: AType): number {
    const key = `sort${t.key}`;
    if (index.has(key)) return index.get(key)!;
    if (opts.shader) throw new Refused("sorts an array (not in shaders)");
    const fn = (name: string, params: LType[], result: LType): [SFunc, number] => { const g: SFunc = { def: ARRAY, name: `${t.name}.${name}`, params, result, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true }; return [g, funcs.push(g) - 1]; };
    const [sortF, sortI] = fn("sorted", [t], t);
    // A target may sort numbers by its own sort instead (core-js.ts).
    sortF.sorts = true;
    index.set(key, sortI);
    const [passesF, passesI] = fn("sorted.passes", [t, "int"], t);
    const [passF, passI] = fn("sorted.pass", [t, "int", "int", t], t);
    const [mergeF, mergeI] = fn("sorted.merge", [t, "int", "int", "int", "int", t], t);
    const loc = (i: number): SExpr => ({ k: "local", i }), int = (v: bigint): SExpr => ({ k: "int", v });
    const rt = (f: string, ...args: SExpr[]): SExpr => ({ k: "rt", fn: f, args }), art = (f: string, ...args: SExpr[]) => rt(`${f}.a${t.index}`, ...args);
    const less = (x: SExpr, y: SExpr) => rt("int.less", x, y), add = (x: SExpr, y: SExpr) => rt("int.add", x, y), twice = (x: SExpr) => rt("int.mul", x, int(2n));
    const call = (fi: number, args: SExpr[], tail: boolean): SExpr => ({ k: "call", fn: fi, args, tail });
    const iff = (cond: SExpr, then: SExpr, els: SExpr): SExpr => ({ k: "if", cond, then, else: els, t });
    const atMost = (g: SFunc, x: SExpr, y: () => SExpr, body: (i: SExpr) => SExpr): SExpr => { const i = g.locals.push("int") - 1; return { k: "let", i, value: x, body: { k: "let", i, value: iff2(less(loc(i), y()), loc(i), y()), body: body(loc(i)) } }; };
    const iff2 = (cond: SExpr, then: SExpr, els: SExpr): SExpr => ({ k: "if", cond, then, else: els, t: "int" });
    // sorted(a) = passes(a, 1)
    sortF.body = call(passesI, [loc(0), int(1n)], true);
    // passes(a, w) = a once w reaches its length, else passes(pass(a, w, 0, []), 2w)
    passesF.body = iff(less(loc(1), art("array.length", loc(0))), call(passesI, [call(passI, [loc(0), loc(1), int(0n), art("array.empty")], false), twice(loc(1))], true), loc(0));
    // pass(a, w, s, out): the runs from s and s + w merged onto out, then the next two.
    passF.body = iff(less(loc(2), art("array.length", loc(0))),
      atMost(passF, add(loc(2), loc(1)), () => art("array.length", loc(0)), (mid) => atMost(passF, add(loc(2), twice(loc(1))), () => art("array.length", loc(0)), (end) =>
        call(passI, [loc(0), loc(1), add(loc(2), twice(loc(1))), call(mergeI, [loc(0), loc(2), mid, mid, end, loc(3)], false)], true))),
      loc(3));
    // merge(a, i, i end, j, j end, out)
    const [a, i, ie, j, je, out] = [0, 1, 2, 3, 4, 5].map(loc);
    const takeFirst = call(mergeI, [a, add(i, int(1n)), ie, j, je, art("array.push", out, art("array.get", a, i))], true);
    const takeSecond = call(mergeI, [a, i, ie, add(j, int(1n)), je, art("array.push", out, art("array.get", a, j))], true);
    const c = mergeF.locals.push("f64") - 1;
    mergeF.body = iff(less(i, ie),
      iff(less(j, je), { k: "let", i: c, value: compared(art("array.get", a, j), art("array.get", a, i), t.item, mergeF, false), body: iff({ k: "op", op: "less", args: [loc(c), { k: "num", v: 0 }] }, takeSecond, takeFirst) }, takeFirst),
      iff(less(j, je), takeSecond, out));
    return sortI;
  }
  // compared on a record or data type, a function of its own (recursive
  // for a type that contains itself): different cases by their places,
  // the same case field by field, the last a tail call, so two long lists
  // compare in constant stack.
  // An interface's implementation (Shown, Ordered) at record or data type
  // t: its value, the record it is and the function it holds first. One
  // with type parameters (L219, `Ordered (Tagged a)`) is made at t's
  // arguments.
  function implementedAt(impl: Id | undefined, t: RType | DType): { value: SExpr; it: RType; ft: FType } | undefined {
    if (!impl || !code.defs.includes(impl)) return undefined;
    const raw = info.typeOf.get(impl) && info.subst.zonk(info.typeOf.get(impl)!), src = sources.get(t.key);
    if (!raw) return undefined;
    const types: At = new Map();
    if (src && raw.t === "con" && raw.args[0]) bindVars(raw.args[0], src, types);
    const it = stype(put(raw, types));
    const ft = it && isRecord(it) ? it.fields[0]?.t : undefined;
    return it && isRecord(it) && ft && isFn(ft) ? { value: { k: "call", fn: func(impl, types), args: [], tail: false }, it, ft } : undefined;
  }
  function ordering(t: RType | DType): number {
    const key = `<${t.key}`;
    if (index.has(key)) return index.get(key)!;
    const g: SFunc = { def: t.def, name: `${t.name}.compare`, params: [t, t], result: "f64", locals: [t, t], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    index.set(key, funcs.push(g) - 1);
    const a: SExpr = { k: "local", i: 0 }, b: SExpr = { k: "local", i: 1 };
    const num = (v: number): SExpr => ({ k: "num", v });
    // A type with an Ordered implementation orders by its less, as the
    // evaluator's orderedBy does (L204g): before when a's less than b,
    // after when b's less than a, else the same. The prelude's Rational's
    // is one, so no case of its is named here (C139b).
    const od = opts.data ? implementedAt(ordereds.get(t.def), t) : undefined;
    if (od) {
      const less = (x: SExpr, y: SExpr): SExpr => ({ k: "apply", fn: { k: "get", rec: od.value, t: od.it, i: 0 }, t: od.ft, args: [x, y], tail: false, tmp: g.locals.push(od.ft) - 1 });
      g.body = { k: "if", cond: less(a, b), then: num(-1), else: { k: "if", cond: less(b, a), then: num(1), else: num(0), t: "f64" }, t: "f64" };
      return index.get(key)!;
    }
    const all = (pairs: [SExpr, SExpr, LType][]): SExpr => {
      if (!pairs.length) return num(0);
      const [x, y, ft] = pairs[pairs.length - 1];
      return pairs.slice(0, -1).reduceRight<SExpr>((rest, [x2, y2, t2]) => {
        const c = g.locals.push("f64") - 1, at: SExpr = { k: "local", i: c };
        return { k: "let", i: c, value: compared(x2, y2, t2, g, false), body: { k: "if", cond: { k: "op", op: "equal", args: [at, num(0)] }, then: rest, else: at, t: "f64" } };
      }, compared(x, y, ft, g, true));
    };
    if (isRecord(t)) g.body = all(t.fields.map((x, j) => [{ k: "get", rec: a, t, i: j }, { k: "get", rec: b, t, i: j }, x.t]));
    else {
      const arms = t.cases.map((c, ci) => all(c.fields.map((x, j) => [{ k: "field", rec: a, t, c: ci, i: j }, { k: "field", rec: b, t, c: ci, i: j }, x.t])));
      // Different cases: a's place against b's.
      const apart: SExpr = { k: "case", scrut: a, s: 0, t, result: "f64", arms: t.cases.map((_, i) => ({ k: "case", scrut: b, s: 1, t, result: "f64", arms: t.cases.map((_, j) => num(i < j ? -1 : i > j ? 1 : 0)) })) };
      g.body = { k: "if", cond: { k: "op", op: "beq", args: [{ k: "tag", rec: a, t }, { k: "tag", rec: b, t }] }, then: { k: "case", scrut: a, s: 0, t, arms, result: "f64" }, else: apart, t: "f64" };
    }
    return index.get(key)!;
  }
  // Structural equality on a record or data type, a function of its own
  // (recursive for a type that contains itself): the same case, then each
  // field in order, stopping at the first that differs, the last a tail
  // call, so two long lists compare in constant stack.
  function equality(t: RType | DType): number {
    const key = `=${t.key}`;
    if (index.has(key)) return index.get(key)!;
    const g: SFunc = { def: t.def, name: `${t.name}.equal`, params: [t, t], result: "i32", locals: [t, t], body: { k: "bool", v: true }, spends: false, budgeted: false, inner: true };
    index.set(key, funcs.push(g) - 1);
    const a: SExpr = { k: "local", i: 0 }, b: SExpr = { k: "local", i: 1 };
    const all = (pairs: [SExpr, SExpr, LType][]): SExpr => {
      if (!pairs.length) return { k: "bool", v: true };
      const [x, y, ft] = pairs[pairs.length - 1];
      return pairs.slice(0, -1).reduceRight<SExpr>((rest, [x2, y2, t2]) => ({ k: "if", cond: same(x2, y2, t2, g, false), then: rest, else: { k: "bool", v: false }, t: "i32" }), same(x, y, ft, g, true));
    };
    if (isRecord(t)) g.body = all(t.fields.map((x, j) => [{ k: "get", rec: a, t, i: j }, { k: "get", rec: b, t, i: j }, x.t]));
    else {
      const arms = t.cases.map((c, ci) => all(c.fields.map((x, j) => [{ k: "field", rec: a, t, c: ci, i: j }, { k: "field", rec: b, t, c: ci, i: j }, x.t])));
      g.body = { k: "if", cond: { k: "op", op: "beq", args: [{ k: "tag", rec: a, t }, { k: "tag", rec: b, t }] }, then: { k: "case", scrut: a, s: 0, t, arms, result: "i32" }, else: { k: "bool", v: false }, t: "i32" };
    }
    return index.get(key)!;
  }

  // show's text (run.ts showValue with asNumber, which compiled JS's
  // $showAny is) of a value of type t: numbers as show writes them, Bools
  // and cases by their names, a list as [a, b], a tuple as (a, b), a
  // fraction as 1/3, an Extended as its number or −∞ and +∞ (C97).
  function shown(x: SExpr, t: LType, f: SFunc, tail: boolean): SExpr {
    // A Float64 shown is seen, so one that isn't finite stops here, inside
    // a list, a tuple or a record as alone (I800).
    if (t === "f64") return { k: "rt", fn: "number.show", args: [fin(f, x)] };
    if (t === "int") return { k: "rt", fn: "int.show", args: [x] };
    if (t === "i32") return { k: "if", cond: x, then: { k: "text", v: nm(TRUE) }, else: { k: "text", v: nm(FALSE) }, t: "text" };
    // Quoted as JSON.stringify quotes it (run.ts showValue, C102).
    if (t === "text") return { k: "rt", fn: "text.quoted", args: [x] };
    if (t === "int32" || isFn(t)) throw new Refused(`shows ${isFn(t) ? "a function" : "an Int in 32 bits"} (not in WebAssembly and C yet)`);
    if (isArray(t)) return { k: "call", fn: showingArray(t), args: [x], tail };
    if (isTable(t)) throw new Refused("shows a table (its meaning does, in the library)");
    if (t === "host") throw new Refused("shows a cell, which isn't lowered");
    if (t === "i64") throw new Error("a machine word is made after lowering (machine-words.ts)");
    return { k: "call", fn: showing(t), args: [x], tail };
  }
  // show on an array, "array [a, b]" as run.ts writes it (I156): the
  // first item, then a loop of tail calls adding ", " and item k to the
  // text so far, so a long array shows in constant stack.
  function showingArray(t: AType): number {
    const key = `$${t.key}`;
    if (index.has(key)) return index.get(key)!;
    if (opts.shader) throw new Refused("shows an array (not in shaders yet)");
    const g: SFunc = { def: ARRAY, name: `${t.name}.show`, params: [t], result: "text", locals: [t], body: { k: "text", v: "" }, spends: false, budgeted: false, inner: true };
    index.set(key, funcs.push(g) - 1);
    const h: SFunc = { def: ARRAY, name: `${t.name}.show.from`, params: [t, "text", "int"], result: "text", locals: [t, "text", "int"], body: { k: "text", v: "" }, spends: false, budgeted: false, inner: true };
    const hi = funcs.push(h) - 1;
    const loc = (i: number): SExpr => ({ k: "local", i }), rt = (fn: string, ...args: SExpr[]): SExpr => ({ k: "rt", fn: `${fn}.a${t.index}`, args });
    const text = (v: string): SExpr => ({ k: "text", v }), int = (v: bigint): SExpr => ({ k: "int", v });
    const item = (fn: SFunc, k: SExpr) => shown(rt("array.get", loc(0), k), t.item, fn, false);
    const empty: SExpr = { k: "rt", fn: "int.equal", args: [rt("array.length", loc(0)), int(0n)] };
    g.body = { k: "if", cond: empty, then: text("array []"), else: { k: "call", fn: hi, args: [loc(0), joined(text("array ["), item(g, int(0n))), int(1n)], tail: true }, t: "text" };
    const [k, sofar] = [loc(2), loc(1)];
    h.body = { k: "if", cond: { k: "rt", fn: "int.equal", args: [k, rt("array.length", loc(0))] }, then: joined(sofar, text("]")),
      else: { k: "call", fn: hi, args: [loc(0), joined(sofar, text(", "), item(h, k)), { k: "rt", fn: "int.add", args: [k, int(1n)] }], tail: true }, t: "text" };
    return index.get(key)!;
  }
  // Text joined, left to right.
  const joined = (...parts: SExpr[]): SExpr => parts.reduce((a, b) => ({ k: "rt", fn: "text.concat", args: [a, b] }));
  // show on a record or data type, a function of its own (recursive for a
  // type that contains itself). A list's items are joined by a loop of
  // tail calls carrying the text so far, so a long list shows in constant
  // stack.
  function showing(t: RType | DType): number {
    const key = `$${t.key}`;
    if (index.has(key)) return index.get(key)!;
    const variants = isRecord(t) ? [t.variant] : t.cases.map((c) => c.variant);
    if (variants.includes(ALGEBRAIC_V)) throw new Refused(`shows ${t.name} (not in WebAssembly and C yet)`);
    const g: SFunc = { def: t.def, name: `${t.name}.show`, params: [t], result: "text", locals: [t], body: { k: "text", v: "" }, spends: false, budgeted: false, inner: true };
    index.set(key, funcs.push(g) - 1);
    const a: SExpr = { k: "local", i: 0 }, text = (v: string): SExpr => ({ k: "text", v });
    // A type of the program's own with a Shown implementation shows through
    // its `show`, as in the evaluator (L205, C148), and so do std's number
    // types that have one (the prelude's Rational, Complex, Fixed and the
    // words, C139a): no case of theirs is named here. Extended and the
    // algebras have none yet.
    const impl = opts.data ? implementedAt(showns.get(t.def), t) : undefined;
    if (impl) {
      g.body = { k: "apply", fn: { k: "get", rec: impl.value, t: impl.it, i: 0 }, t: impl.ft, args: [a], tail: true, tmp: g.locals.push(impl.ft) - 1 };
      return index.get(key)!;
    }
    // Case c's text, from its fields (part j) and their types.
    const one = (v: Id, fts: LType[], part: (j: number) => SExpr): SExpr => {
      const fields = fts.map((ft, j) => shown(part(j), ft, g, false));
      const list = (open: string, close: string) => joined(text(open), ...fields.flatMap((x, j) => (j ? [text(", "), x] : [x])), text(close));
      if (/^std\.tuple[2-8]\.tuple$/.test(v)) return list("(", ")");
      return fts.length ? list(`${nm(v)}(`, ")") : text(nm(v));
    };
    if (isRecord(t)) {
      g.body = one(t.variant, t.fields.map((x) => x.t), (j) => ({ k: "get", rec: a, t, i: j }));
      return index.get(key)!;
    }
    const nil = variants.indexOf(NIL), cons = variants.indexOf(CONS);
    if (nil >= 0 && cons >= 0 && t.cases.length === 2) {
      // [a, b, c]: the first item, then ", " and each of the rest.
      const item = t.cases[cons].fields[0].t;
      const r: SFunc = { def: t.def, name: `${t.name}.show.rest`, params: [t, "text"], result: "text", locals: [t, "text"], body: text(""), spends: false, budgeted: false, inner: true };
      const ri = funcs.push(r) - 1;
      const head = (fn: SFunc, s: number): SExpr => shown({ k: "field", rec: { k: "local", i: s }, t, c: cons, i: 0 }, item, fn, false);
      const rest = (s: number): SExpr => ({ k: "field", rec: { k: "local", i: s }, t, c: cons, i: 1 });
      const arms = (whenNil: SExpr, whenCons: SExpr): SExpr[] => variants.map((_, i) => (i === nil ? whenNil : whenCons));
      const rs = r.locals.push(t) - 1, gs = g.locals.push(t) - 1;
      r.body = { k: "case", scrut: { k: "local", i: 0 }, s: rs, t, result: "text", arms: arms(joined({ k: "local", i: 1 }, text("]")), { k: "call", fn: ri, args: [rest(rs), joined({ k: "local", i: 1 }, text(", "), head(r, rs))], tail: true }) };
      g.body = { k: "case", scrut: a, s: gs, t, result: "text", arms: arms(text("[]"), { k: "call", fn: ri, args: [rest(gs), joined(text("["), head(g, gs))], tail: true }) };
      return index.get(key)!;
    }
    const s = g.locals.push(t) - 1;
    g.body = { k: "case", scrut: a, s, t, result: "text", arms: t.cases.map((c, ci) => one(c.variant, c.fields.map((x) => x.t), (j) => ({ k: "field", rec: { k: "local", i: s }, t, c: ci, i: j }))) };
    return index.get(key)!;
  }
  // A function written in place, as a closure: its code is a function of
  // its own taking the closure and then the inputs, which starts by
  // reading what it captured into locals.
  function lambda(n: NodeOf<"lambda">, t: FType, env: Map<Id, number>, f: SFunc): SExpr {
    const free = [...new Set(refsIn(n.body))].filter((b) => env.has(b) || inlined.has(b));
    if (free.some((b) => inlined.has(b))) throw new Refused("makes a function inside a fold that uses the fold's result (not in WebAssembly yet)");
    const caps = free.map((b) => f.locals[env.get(b)!]);
    const shape = shapes.push({ t, caps }) - 1;
    const g: SFunc = { def: n.id, name: `${f.name}.λ`, params: [t, ...t.params], result: t.several ? t.answer! : t.result, locals: [t, ...t.params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true, ...(t.partial ? { partial: true } : {}) };
    const gi = funcs.push(g) - 1;
    closureCode.add(gi);
    let inner = new Map(n.params.map((p, j) => [p, j + 1]));
    const lets = free.map((b, j) => { const i = g.locals.push(caps[j]) - 1; inner = new Map(inner).set(b, i); return { i, value: { k: "cap", t, shape, i: j } as SExpr }; });
    g.body = lets.reduceRight<SExpr>((body, l) => ({ k: "let", i: l.i, value: l.value, body }), expr(n.body, inner, g, true));
    // A capture holding a Bool inside (a record with one) is turned to the
    // evaluator's along its type's paths (`turn`, boolShapes) when the
    // evaluator looks inside: rain-page's wipe, captured by the map of its
    // drops (G12).
    const src: ClosureSrc | undefined = opts.host ? { lambda: n.id, binders: free, bools: caps.flatMap((c, j) => (c === "i32" ? [j] : [])), ...(caps.some((c) => typeof c === "object" && boolInside(c)) ? { turn: boolShapes(caps) } : {}) } : undefined;
    const d = derivativeOf.has(n.id) ? maker(derivativeOf.get(n.id)!, t, shape, free, caps, f.name) : undefined;
    return { k: "closure", t, fn: gi, shape, caps: free.map((b): SExpr => ({ k: "local", i: env.get(b)! })), ...(src ? { src } : {}), ...(d !== undefined ? { d } : {}) };
  }
  // The maker of a closure's derivative (I245): given the closure (of
  // type t, its captures `free` in shapes[shape]), the closure of its
  // derivative's lambda over the same captures. Its code is made as any
  // lambda's, and carries no derivative of its own.
  function maker(of: { lambda: Id; stand: Map<Id, Id> }, t: FType, shape: number, free: Id[], caps: LType[], name: string): number | undefined {
    const dl = of.lambda, dt = derivativeType(t);
    const m: SFunc = { def: dl, name: `${name}.derivative`, params: [t], result: dt, locals: [t], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const mi = funcs.push(m) - 1;
    const env = new Map<Id, number>();
    // What the lambda captured, read off the closure, is what the
    // derivative's own inputs standing for it are.
    const lets = free.map((b, j) => { const i = m.locals.push(caps[j]) - 1; env.set(of.stand.get(b) ?? b, i); return { i, value: { k: "cap", t, shape, i: j } as SExpr }; });
    const c = lambda(code.nodes[dl] as NodeOf<"lambda">, dt, env, m);
    if (c.k === "closure") derivedCode.add(c.fn);
    m.body = lets.reduceRight<SExpr>((body, l) => ({ k: "let", i: l.i, value: l.value, body }), c);
    return mi;
  }
  // A handler of a program's own effect whose cases answer in place
  // (tailOps): the code it handles, and each case, as closures given to
  // the runtime, which pushes the cases while the code runs and pops
  // them after, however it ends (core-rt.ts `handleOps:`). A case runs
  // with them popped, so what it performs goes to the handler outside,
  // as in the evaluator.
  // `later`: each case is given the rest, last, and the code it handles
  // takes the rest of the run (several_): core-rt.ts `handleK:`.
  // Whether code in f may wait for a handler outside it (C185): f's row
  // has an effect answered later, or, for the code a handler handles and
  // its cases (handleOps), what the handler says.
  const synthWaits = new Map<Id, boolean>();
  function waitingIn(f: SFunc): boolean {
    if (synthWaits.has(f.def)) return synthWaits.get(f.def)!;
    const ft = zonk(f.def);
    return ft.t === "fn" && info.subst.resolveRow(ft.eff).effs.some((x) => laterEffs.has(x));
  }
  // A program's own handler whose cases take the rest, on WebAssembly
  // (C325), as core-rt.ts's handleK and perform do it on JavaScript, made
  // of closures, so no runtime function is written per type: each case
  // becomes a performer, pushed on the handler stack (wasm.ts `$hs`) while
  // the code handled runs; a perform calls the nearest's with the rest of
  // its run. The performer takes that frame and those above it off (`hoff`),
  // and calls the case with a rest that puts them back on top (`hon`), runs
  // the code's rest, and gives what the handler then gives. Called and
  // returning: the handler's value is kept in a box, which whatever ends
  // last (the code's end, or a case) leaves it in, and the perform answers
  // what the code's rest answered. A rest runs once.
  // Prior art: CPS for effect handlers (Hillerström and Lindley), only
  // for the performers of such an effect, as on JavaScript.
  function performerType(ps: LType[], a: LType): FType {
    const key = `fn(${ps.map(keyOf).join(",")})>${keyOf(a)}*perform`;
    if (!fns.has(key)) fns.set(key, { key, params: [...ps, kOf(a)], result: "i32", partial: true, several: true, answer: a });
    return fns.get(key)!;
  }
  function madeClosure(t: FType, caps: SExpr[], capTypes: LType[], name: string, def: Id, params: LType[], result: LType, partial: boolean, body: (cap: (i: number) => SExpr, g: SFunc) => SExpr): SExpr {
    const shape = shapes.push({ t, caps: capTypes }) - 1;
    const g: SFunc = { def, name, params: [t, ...params], result, locals: [t, ...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true, partial };
    const fn = funcs.push(g) - 1;
    closureCode.add(fn);
    passingCode.add(fn);
    g.body = body((i) => ({ k: "cap", t, shape, i }), g);
    return { k: "closure", t, fn, shape, caps };
  }
  // A function a field holds, where it is used as one that may have no
  // answer (I801): a field's type is the one its type names, `step: (Int)
  // -> Int`, while a use's row may take more (the row of the recursive
  // function that calls it), so the value is wrapped in a closure of the
  // use's type that calls it and always answers.
  function widened(x: SExpr, have: LType, want: LType | null, def: Id, name: string): SExpr {
    if (!want || want === have || !isFn(have) || !isFn(want) || have.partial || !want.partial || want.several || want.waits || have.several || have.waits || want.key !== `${have.key}!`) return x;
    const shape = shapes.push({ t: want, caps: [have] }) - 1;
    const g: SFunc = { def, name: `${name}.widened`, params: [want, ...want.params], result: want.result, locals: [want, ...want.params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true, partial: true };
    const fn = funcs.push(g) - 1;
    closureCode.add(fn);
    g.body = { k: "apply", fn: { k: "cap", t: want, shape, i: 0 }, t: have, args: want.params.map((_, i): SExpr => ({ k: "local", i: i + 1 })), tail: true, tmp: g.locals.push(have) - 1 };
    return { k: "closure", t: want, fn, shape, caps: [x] };
  }
  function laterHandler(e: Id, cases: Extract<SExpr, { k: "closure" }>[], body: Extract<SExpr, { k: "closure" }>, t: LType, tb: LType, now: number[], passes: boolean, f: SFunc, waiting: boolean, fin?: Extract<SExpr, { k: "closure" }>): SExpr {
    const fins = fin ? [fin] : [];
    if (!waiting) return handlerIn(e, f, cases, cases.map((c) => c.t), body, body.t, t, tb, now, passes, null, fin && { c: fin, t: fin.t });
    // Inside code that waits for a handler outside it (C185): its value
    // given where it goes (`out`), so the handler is a function that takes
    // the rest, called there.
    const ht = performerType([], t);
    const h = madeClosure(ht, [...cases, body, ...fins], [...cases.map((c) => c.t), body.t, ...fins.map((x) => x.t)], `${f.name}.handler`, f.def, [kOf(t)], "i32", true, (cap, g) =>
      handlerIn(e, g, cases.map((_, j) => cap(j)), cases.map((c) => c.t), cap(cases.length), body.t, t, tb, now, passes, local(1), fin && { c: cap(cases.length + 1), t: fin.t }));
    return { k: "apply", fn: h, t: ht, args: [], tail: false, tmp: f.locals.push(ht) - 1 };
  }
  // The handler run in g: its value kept in a box and given back, or with
  // `out`, given to it. `kc` holds where the handler's value goes now:
  // the box, out, or the rest a case runs (deep handlers).
  // `fin`: a case for the normal finish (L57), run on the code's value
  // with the handler off, its value where the handler's goes.
  function handlerIn(e: Id, g: SFunc, cases: SExpr[], caseTs: FType[], body: SExpr, bodyT: FType, t: LType, tb: LType, now: number[], passes: boolean, out: SExpr | null, fin?: { c: SExpr; t: FType }): SExpr {
    const kt = kOf(t), kcT = boxOf(kt), box = boxOf(t), flag = boxOf("i32"), at = (h: SFunc, ty: LType) => h.locals.push(ty) - 1;
    const rt = (fn: string, args: SExpr[], ty: LType): SExpr => ({ k: "rt", fn, args, host: { t: ty, partial: false } });
    const lets = (h: SFunc, xs: [LType, SExpr][], then: (ls: SExpr[]) => SExpr): SExpr => {
      const is = xs.map(([ty]) => at(h, ty));
      return xs.reduceRight<SExpr>((x, [, v], j) => ({ k: "let", i: is[j], value: v, body: x }), then(is.map(local)));
    };
    const get = (r: SExpr, rt0: RType): SExpr => ({ k: "get", rec: r, t: rt0, i: 0 });
    const call = (h: SFunc, fn: SExpr, ft: FType, args: SExpr[], cps?: true): SExpr => ({ k: "apply", fn, t: ft, args, tail: false, tmp: at(h, ft), ...(cps ? { cps } : {}) });
    // A closure keeping what it is given in box b.
    const keeper = (b: SExpr, h: SFunc): SExpr => madeClosure(kt, [b], [box], `${h.name}.kept`, h.def, [t], "i32", true, (cap) => ({ k: "set", rec: cap(0), t: box, i: 0, value: local(1), then: { k: "bool", v: true } }));
    const boxed = !out;
    return lets(g, boxed ? [[box, { k: "make", t: box, args: [{ k: "zero", t }] }]] : [], ([b]) => lets(g, [[kcT, { k: "make", t: kcT, args: [boxed ? keeper(b, g) : out!] }], ["i32", rt(`hdepth:${e}`, [], "i32")]], ([kc, n]) => {
      const performers = cases.map((c, j) => {
        // A case given where its answer goes (`ks`): its type takes the
        // rest last (its own may take one too, given the handler's).
        const ct = caseTs[j], passed = !!ct.several, later = !now.includes(j);
        const ins = passed ? ct.params.slice(0, -1) : ct.params, r = later ? ins[ins.length - 1] as FType : null;
        const ps = later ? ins.slice(0, -1) : ins, a = later ? r!.params[0] : passed ? ct.answer! : ct.result, pt = performerType(ps, a), ka = kOf(a);
        return madeClosure(pt, [kc, c, ...(boxed ? [b] : []), n], [kcT, ct, ...(boxed ? [box] : []), "i32"], `${g.name}.perform`, g.def, [...ps, ka], "i32", true, (cap, h) => {
          const xs = ps.map((_, i) => local(i + 1)), k = local(ps.length + 1);
          // The code's rest run with the frames taken off back on top, its
          // handler's value going to kr: what it answered.
          const resumed = (q: SFunc, seg: SExpr, kcell: SExpr, kr: SExpr, y: SExpr, kq: SExpr) => ({ k: "set", rec: kcell, t: kcT, i: 0, value: kr, then:
            lets(q, [["i32", rt(`hdepth:${e}`, [], "i32")], ["i32", rt(`hon:${e}`, [seg], "i32")], ["i32", rt(`hclear:${KEPT}`, [{ k: "bool", v: false }], "i32")]], ([d]) => lets(q, [["i32", catching(q, d, call(q, kq, ka, [y], true))]], ([s]) => lets(q, [["i32", rt(`hcut:${e}`, [d], "i32")]], () => s))) } as SExpr);
          return lets(h, [["host", rt(`hoff:${e}`, [], "host")], [kt, get(cap(0), kcT)]], ([seg, kk]) => {
            const after = (s: SExpr) => lets(h, [["i32", s], ["i32", rt(`hon:${e}`, [seg], "i32")]], ([x]) => x);
            if (!later) {
              // A case that leaves the rest out answers at once: the rest
              // goes on with its answer, the handler's value where it went.
              if (passed) return after(call(h, cap(1), ct, [...xs, madeClosure(ka, [seg, k, cap(0), kk], ["host", ka, kcT, kt], `${g.name}.now`, g.def, [a], "i32", true, (rc, q) => resumed(q, rc(0), rc(2), rc(3), local(1), rc(1)))], true));
              return lets(h, [[a, call(h, cap(1), ct, xs)]], ([v]) => after(resumed(h, seg, cap(0), kk, v, k)));
            }
            return lets(h, [[flag, { k: "make", t: flag, args: [{ k: "bool", v: true }] }], [flag, { k: "make", t: flag, args: [{ k: "bool", v: false }] }]], ([answered, used]) => {
              const caps: [SExpr, LType][] = [[seg, "host"], [k, ka], [cap(0), kcT], [used, flag], [answered, flag], ...(boxed ? [[cap(2), box] as [SExpr, LType]] : [])];
              const rest = madeClosure(r!, caps.map((x) => x[0]), caps.map((x) => x[1]), `${g.name}.rest`, g.def, r!.several ? [a, kt] : [a], r!.several ? "i32" : t, !!r!.partial || !!r!.several, (rc, q) => {
                // Given where the handler's value goes (kr), the rest answers
                // what the code's rest answered; else it gives the handler's
                // value: kept for it, or the box's when called and returning.
                const run = r!.several ? resumed(q, rc(0), rc(2), local(2), local(1), rc(1))
                  : boxed ? lets(q, [["i32", resumed(q, rc(0), rc(2), get(rc(2), kcT), local(1), rc(1))]], ([s]) => ({ k: "set", rec: rc(4), t: flag, i: 0, value: s, then: get(rc(5), box) }))
                  : lets(q, [[box, { k: "make", t: box, args: [{ k: "zero", t }] }]], ([rb]) => lets(q, [["i32", resumed(q, rc(0), rc(2), keeper(rb, q), local(1), rc(1))]], ([s]) => ({ k: "set", rec: rc(4), t: flag, i: 0, value: s, then: get(rb, box) })));
                const once: SExpr = { k: "set", rec: rc(3), t: flag, i: 0, value: { k: "bool", v: true }, then: run };
                return { k: "if", cond: get(rc(3), flag), then: { k: "abort", reason: { k: "text", v: "the rest of the operation was resumed a second time: a rest runs once" } }, else: once, t: r!.several ? "i32" : t };
              });
              // The rest not run yet: kept by this handler (I576).
              // (Not when the case itself was kept on the way by a handler
              // outside this one: that one's mark stays, I576.)
              const kept = (x: SExpr): SExpr => lets(h, [["i32", x]], ([st]) => ({ k: "if", cond: get(used, flag), then: st, else: { k: "if", cond: rt(`hcaught:${KEPT}`, [], "i32"), then: st, else: lets(h, [["i32", rt(`hcatches:${KEPT}`, [cap(boxed ? 3 : 2)], "i32")]], () => st), t: "i32" }, t: "i32" }));
              if (passed) return kept(after(call(h, cap(1), ct, [...xs, rest, kk], true)));
              return lets(h, [[t, call(h, cap(1), ct, [...xs, rest])]], ([v]) => boxed
                ? { k: "set", rec: cap(2), t: box, i: 0, value: v, then: kept(after(get(answered, flag))) }
                : kept(after(call(h, kk, kt, [v], true))));
            });
          });
        });
      });
      // The code handled: its end goes where the handler's value goes now.
      // With a case for the finish (L57), the code's value goes to it
      // first, the handler's frame (the nearest of e, the code having
      // ended) taken off: an operation there is the next handler's.
      const finish = (h: SFunc, x: SExpr, kcell: SExpr, fc: SExpr | null): SExpr => {
        // Without one too, the frame comes off before the code's value
        // goes on, where it is the top one: passed on, it goes on inside
        // this call, and what runs there is outside the handler (I1403: a
        // pipe's stage sending after the producer before it had ended found
        // that producer's steps).
        if (!fin || !fc) return passes ? lets(h, [["i32", rt(`hdrop:${e}`, [], "i32")]], () => call(h, get(kcell, kcT), kt, [x], true)) : call(h, get(kcell, kcT), kt, [x], true);
        return lets(h, [["host", rt(`hoff:${e}`, [], "host")]], () => fin.t.several
          ? call(h, fc, fin.t, [x, get(kcell, kcT)], true)
          : lets(h, [[t, call(h, fc, fin.t, [x])]], ([v]) => call(h, get(kcell, kcT), kt, [v], true)));
      };
      const end = (): SExpr => madeClosure(kOf(tb), [kc, ...(fin ? [fin.c] : [])], [kcT, ...(fin ? [fin.t] : [])], `${g.name}.end`, g.def, [tb], "i32", true, (cap, h) => finish(h, local(1), cap(0), fin ? cap(1) : null));
      const run = passes ? lets(g, [["i32", call(g, body, bodyT, [end()], true)]], ([s]) => s)
        : lets(g, [[tb, call(g, body, bodyT, [])]], ([x]) => lets(g, [["i32", finish(g, x, kc, fin ? fin.c : null)]], ([s]) => s));
      // Code kept by this handler, or one inside it, has come back to it.
      const value = lets(g, [["i32", rt(`hpush:${e}`, performers, "i32")], ["i32", run], ["i32", rt(`hclear:${KEPT}`, [n], "i32")]], ([, s]) => (boxed ? get(b, box) : s));
      return { k: "released", body: value, release: rt(`hcut:${e}`, [n], "i32"), t: boxed ? t : "i32", st: at(g, "i32") };
    }));
  }
  // A rest run from a later handler's case (I579, WebAssembly): an abort
  // in it goes to the handlers of Abort it was inside when the case was
  // given it, the frames from depth d up, nearest first, each arm run
  // with those above it off; else on out.
  let catchFn = -1;
  function catching(q: SFunc, d: SExpr, run: SExpr): SExpr {
    if (!opts.passing || !wasmish) return run;
    const kt = kOf("text"), st = (fn: string, args: SExpr[], t: LType = "i32"): SExpr => ({ k: "rt", fn: `${fn}:${ABORTS}`, args, host: { t, partial: false } });
    if (catchFn < 0) {
      const c: SFunc = { def: q.def, name: "aborts.caught", params: ["i32", "text"], result: "i32", locals: ["i32", "text"], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true, partial: true };
      catchFn = funcs.push(c) - 1;
      const r = c.locals.push("text") - 1;
      const arm: SExpr = { k: "apply", fn: st("hcatch", [local(0)], kt), t: kt, args: [local(1)], tail: false, tmp: c.locals.push(kt) - 1 };
      c.body = { k: "if", cond: st("hat", [local(0)]), then: { k: "handle", body: arm, reason: r, arm: { k: "call", fn: catchFn, args: [local(0), local(r)], tail: false }, t: "i32", save: c.locals.push("f64") - 1 },
        else: { k: "abort", reason: local(1) }, t: "i32" };
    }
    const r = q.locals.push("text") - 1;
    return { k: "handle", body: run, reason: r, arm: { k: "call", fn: catchFn, args: [d, local(r)], tail: false }, t: "i32", save: q.locals.push("f64") - 1 };
  }
  // An operation on a program's own handlers' stack of frames (L213c4).
  function stackOp(op: "hrest" | "hgive" | "hpop", e: Id): SExpr { return { k: "rt", fn: `${op}:${e}`, args: [], host: { t: "i32", partial: false } }; }
  function handleOps(n: NodeOf<"match">, e: Id, id: Id, env: Map<Id, number>, f: SFunc, later = false, fin?: NodeOf<"lambda">): SExpr {
    const t = stype(zonk(id));
    if (!t) throw new Refused(`handles ${nm(e)} with a value that is ${OTHER}`);
    // With a case for the normal finish (C180), the computation's value
    // is the finish's input.
    const tb = fin ? stype(zonk(n.scrutinee)) : t;
    if (!tb) throw new Refused(`handles ${nm(e)} around ${whyNot(zonk(n.scrutinee))}`);
    const ops = (code.nodes[(code.nodes[e] as NodeOf<"def">).body!] as NodeOf<"typedef">).variants;
    const arms = n.arms.map((a) => code.nodes[a] as NodeOf<"arm">);
    if (!ops.every((v) => arms.some((a) => a.variant === v))) throw new Refused(`handles only some of ${nm(e)}'s operations`);
    if (later && notHandledAroundSeveral(e) && ownEffects(code, info, n.scrutinee)?.has(CHOICE)) throw new Refused(`handles ${nm(e)} around several answers (not lowered yet, I583)`);
    // A closure of `params` giving what `body` gives, made as a lambda is.
    const closureOf = (at: Id, params: Id[], ts: LType[], body: Id, result: LType): SExpr => {
      const ft = fnOf(ts, result);
      const c = lambda({ id: at, kind: "lambda", params, body } as NodeOf<"lambda">, ft, env, f);
      return c.k === "closure" ? { ...c, src: undefined } : c;
    };
    // The code handled may perform this effect, answered later: a
    // handler inside it is in a function that may wait. A case runs
    // where the handler is.
    const here = waitingIn(f);
    if (later) synthWaits.set(n.scrutinee, true);
    const cases = ops.map((v) => {
      const a = arms.find((x) => x.variant === v)!;
      synthWaits.set(a.id, here);
      const r = stype(zonk(a.body)), ps = a.binds.map((b) => stype(zonk(b)));
      if (!r) throw new Refused(`handles ${nm(e)} with a case giving ${whyNot(zonk(a.body))}`);
      ps.forEach((p, j) => { if (!p) throw new Refused(`handles ${nm(v)} given ${whyNot(zonk(a.binds[j]))}`); });
      return closureOf(a.id, a.binds, ps as LType[], a.body, r);
    });
    const body = closureOf(n.scrutinee, [], [], n.scrutinee, tb);
    const cps = (c: SExpr) => c.k === "closure" && (c.t.several || waits(funcs[c.fn].body));
    const finished = fin ? [closureOf(fin.id, fin.params, [tb], fin.body, t)] : [];
    const finTag = !fin ? "" : cps(finished[0]) ? ":finK" : ":fin";
    // A computation that doesn't wait after all (together's actions that
    // never await) is called directly (`d`), its value the end.
    const how = cps(body) ? "k" : "d";
    // A case that leaves the rest out answers at once (L63, L229e): the
    // runtime resumes the rest with its value.
    const now = later ? ops.flatMap((v, i) => (arms.find((x) => x.variant === v)!.binds.length === (code.nodes[v] as NodeOf<"variant">).fields.length ? [i] : [])) : [];
    // C (C44b): the code on a fiber, the cases called and returning; the
    // printer writes the handler's driver (c.ts `fhandle:`).
    // WebAssembly (C325): the same continuation passing, made of closures
    // over the handler stack (laterHandler).
    // A handler inside code that waits for one outside it (C185): a case's
    // rest may wait too (an operation of with state's in the code's rest,
    // whose case answers without resuming), so its type takes where its
    // answer goes, as on JavaScript below (I580).
    const restsWait = () => ops.forEach((v, i) => {
      const a = arms.find((x) => x.variant === v)!;
      if (now.includes(i)) return;
      const rt = zonk(a.binds[a.binds.length - 1]), st = stype(rt);
      if (rt.t === "fn" && st && typeof st === "object" && "params" in st && !st.several && (simulating || info.subst.resolveRow(rt.eff).effs.some((x) => laterEffs.has(x) || (branching && x === AWAIT)))) throw new NeedsSeveral(st.key);
    });
    if (later && wasmish) {
      // Code that awaits where a branch's await parks its rest (C412): the
      // handler goes on by the rest too, not by a value returned (I589).
      // Under simulated too, whose togethers run their actions in turn
      // (simBranches): a rest called in a case goes on only to its
      // branch's end or park, so it takes where its answer goes (I819).
      const waiting = waitingIn(f) || (branching && !!ownEffects(code, info, n.scrutinee)?.has(AWAIT)) || simulating;
      if (waiting) restsWait();
      return laterHandler(e, cases as Extract<SExpr, { k: "closure" }>[], body as Extract<SExpr, { k: "closure" }>, t, tb, now, how === "k", f, waiting, finished[0] as Extract<SExpr, { k: "closure" }> | undefined);
    }
    if (later) {
      // The cases given where their answer goes (continuation passing).
      const ks = cases.flatMap((c, i) => (cps(c) ? [i] : []));
      const name = `handleK:${e}:${now.join(",")}:${finTag.slice(1) || "-"}:${how}:${ks.join(",")}`;
      // Inside a function that may wait (its row has an effect answered
      // later), a handler around a wait for one outside it hands its value
      // on (C185): the simulated world, around start branch's handler, or
      // its clock's. A case's rest may then wait too, and takes where its
      // answer goes.
      const inWaiting = waitingIn(f);
      if (!inWaiting) return { k: "rt", fn: name, args: [body, ...cases, ...finished], host: { t, partial: true } };
      restsWait();
      return { k: "world", op: `${name}:out`, aborts: false, args: [body, ...cases, ...finished], t, suspends: true };
    }
    // JavaScript's too where the code has several answers (I486): the
    // same stack of frames as the runtime's handleOps keeps.
    const stacked = tailOwn.has(e) || (!!opts.host && !later && !fin && cps(body) && !waits(funcs[(body as Extract<SExpr, { k: "closure" }>).fn].body));
    // On WebAssembly a branch's rest parks with the frames over its
    // together's (C412), so a tail handler's frames are there when it runs.
    if ((cps(body) && !(stacked && (branching || !waits(funcs[(body as Extract<SExpr, { k: "closure" }>).fn].body)))) || finTag === ":finK") throw new Refused(`handles ${nm(e)} around a wait or several answers (not lowered yet)`);
    if (stacked) {
      // C (L213c4): the cases pushed, the code run, and popped however it
      // ends (a release).
      // A several type's closures are taken to wait (fnOf); this one's code
      // only searches (I485).
      const bc = body as Extract<SExpr, { k: "closure" }>, bt: FType = bc.t.waits && !waits(funcs[bc.fn].body) ? (({ waits: _, ...t0 }) => t0)(bc.t) : bc.t;
      const i = f.locals.push("i32") - 1;
      const run: SExpr = { k: "apply", fn: body, t: bt, args: [], tail: false, tmp: f.locals.push(bt) - 1 };
      return { k: "let", i, value: { k: "rt", fn: `hpush:${e}`, args: cases, host: { t: "i32", partial: false } },
        body: { k: "released", body: run, release: { k: "rt", fn: `hpop:${e}`, args: [], host: { t: "i32", partial: false } }, t, st: f.locals.push("i32") - 1, outside: [stackOp("hrest", e), stackOp("hgive", e)], ...(wasmish ? { lifts: e } : {}) } };
    }
    return { k: "rt", fn: `handleOps:${e}${t === "i32" ? ":bool" : ""}${finTag}`, args: [body, ...cases, ...finished], host: { t, partial: true } };
  }
  // C's waits (C44a): a wait sleeps; a timer is the ticket `at` its
  // deadline on the world's clock; an await of a timer or a ticket at a
  // time sleeps until then and gives its value. A ticket of any other
  // kind aborts.
  // Till the moment at on the world's clock: a page's world doesn't
  // block, so compiled JavaScript waits by the world's wait, given the
  // rest (suspends, I850), as a page handler's own waits; elsewhere the
  // runtime sleeps (wasm-rt.ts and c-rt.ts `fpark`). plain: the
  // runtime's sleep anyway (a helper outside every branch, as before).
  function parkTill(at: SExpr, plain = false): SExpr {
    if (!opts.host || plain) return { k: "rt", fn: "fpark", args: [at], host: { t: "i32", partial: false } };
    const ms: SExpr = { k: "op", op: "sub", args: [at, { k: "world", op: "now", aborts: false, args: [], t: "f64" }] };
    return { k: "world", op: "wait", aborts: false, args: [{ k: "if", cond: { k: "op", op: "less", args: [ms, { k: "num", v: 0 }] }, then: { k: "num", v: 0 }, else: ms, t: "f64" }], t: "i32", suspends: true };
  }
  // Made where the code is already passing its rest on (branchAwait,
  // branches run): till at, then then's code, which on JavaScript is the
  // rest the world's wait is given (I850).
  function parkThen(at: SExpr, then: (tail: boolean) => SExpr, g: SFunc): SExpr {
    if (!opts.host) return { k: "let", i: g.locals.push("i32") - 1, value: parkTill(at), body: then(false) };
    const ms = g.locals.push("f64") - 1, d: SExpr = { k: "op", op: "sub", args: [at, { k: "world", op: "now", aborts: false, args: [], t: "f64" }] };
    return { k: "let", i: ms, value: d, body: { k: "world", op: "wait", aborts: false, args: [{ k: "if", cond: { k: "op", op: "less", args: [{ k: "local", i: ms }, { k: "num", v: 0 }] }, then: { k: "num", v: 0 }, else: { k: "local", i: ms }, t: "f64" }, restOf("i32", { gen: (_, tl) => then(tl) }, g)], t: "i32", suspends: true, cps: true } };
  }
  function blockingWait(n: NodeOf<"call">, target: Id, id: Id, env: Map<Id, number>, f: SFunc): SExpr {
    const unit = stype(zonk(id)), args = n.args ?? [];
    const now: SExpr = simNow();
    if (target === WAIT_OP) {
      if (!unit) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(id))}`);
      return simSleep(expr(args[0], env, f, false), unit, f);
    }
    const tt = stype(zonk(target === START_TIMER_OP ? id : args[0]));
    if (!tt || !isData(tt)) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(target === START_TIMER_OP ? id : args[0]))}`);
    const at = tt.cases.findIndex((c) => c.variant === TICKET_V.at), timer = tt.cases.findIndex((c) => c.variant === TICKET_V.timer);
    if (target === START_TIMER_OP) {
      const vt = tt.cases[at].fields[1].t;
      return { k: "new", t: tt, c: at, args: [{ k: "op", op: "add", args: [now, expr(args[0], env, f, false)] }, { k: "zero", t: vt }] };
    }
    const r = stype(zonk(id));
    if (!r) throw new Refused(`awaits ${whyNot(zonk(id))}`);
    const s = f.locals.push(tt) - 1, scrut: SExpr = { k: "local", i: s };
    // Till the moment `at`: a branch of together or race parks (C44), and
    // the program sleeps.
    const sleep = (at: SExpr, c: number): SExpr => ({ k: "let", i: f.locals.push("i32") - 1, value: parkTill(at), body: { k: "field", rec: scrut, t: tt, c, i: 1 } });
    const other: SExpr = { k: "abort", reason: { k: "text", v: "a ticket of the world's other than a timer, awaited on WebAssembly (L57)" } };
    // The first ready of some tickets: the program sleeps till the first
    // is, and which gives its position.
    const first = tt.cases.findIndex((c) => c.variant === TICKET_V.firstReady);
    const firstReady = (c: number) => firstReadyIn(tt, c, scrut, f);
    return { k: "case", scrut: expr(args[0], env, f, false), s, t: tt, result: r, arms: tt.cases.map((_, c): SExpr => (c === timer ? sleep({ k: "op", op: "add", args: [now, { k: "field", rec: scrut, t: tt, c, i: 0 }] }, c) : c === at ? sleep({ k: "field", rec: scrut, t: tt, c, i: 0 }, c) : c === first ? firstReady(first) : other)) };
  }
  // The first ready of some tickets (L57):
  // when each is ready on the world's clock, the program sleeps till the
  // soonest, and its position (the first of those tied) goes to `which`.
  function firstReadyIn(tt: DType, first: number, scrut: SExpr, f: SFunc): SExpr {
    const lt = tt.cases[first].fields[0].t as DType, wt = tt.cases[first].fields[1].t as FType, i = f.locals.push("int") - 1;
    return { k: "let", i, value: { k: "call", fn: readyFns(lt, f.def).first, args: [{ k: "field", rec: scrut, t: tt, c: first, i: 0 }], tail: false }, body: { k: "apply", fn: { k: "field", rec: scrut, t: tt, c: first, i: 1 }, t: wt, args: [{ k: "local", i }], tail: false, tmp: f.locals.push(wt) - 1 } };
  }
  function readyFns(lt: DType, def: Id): { at: number; first: number; soonest: number; which: number } {
    const made = readyMade.get(lt.key);
    if (made) return made;
    // The list's tickets (of Unit, as `ticket id` makes them).
    const cons = lt.cases.findIndex((c) => c.variant === CONS), head = lt.cases[cons].fields.findIndex((x) => !isData(x.t) || x.t.key !== lt.key), next = 1 - head;
    const tt = lt.cases[cons].fields[head].t as DType;
    const fn = (name: string, params: LType[], result: LType): number => funcs.push({ def, name: `${name}.${lt.key}`, params, result, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true, partial: true }) - 1;
    const at = fn("ready at", [tt, "f64"], "f64"), soonest = fn("ready soonest", [lt, "f64", "f64"], "f64"), which = fn("ready which", [lt, "f64", "f64", "int"], "int"), first = fn("first ready", [lt], "int");
    readyMade.set(lt.key, { at, first, soonest, which });
    const L = (i: number): SExpr => ({ k: "local", i }), num = (v: number): SExpr => ({ k: "num", v });
    const call = (g: number, args: SExpr[]): SExpr => ({ k: "call", fn: g, args, tail: false });
    const never = (why: string): SExpr => ({ k: "abort", reason: { k: "text", v: why } });
    const timer = tt.cases.findIndex((c) => c.variant === TICKET_V.timer), atC = tt.cases.findIndex((c) => c.variant === TICKET_V.at), firstC = tt.cases.findIndex((c) => c.variant === TICKET_V.firstReady);
    // When ticket 0 is ready, the clock reading 1.
    funcs[at].body = { k: "case", scrut: L(0), s: funcs[at].locals.push(tt) - 1, t: tt, result: "f64", arms: tt.cases.map((_, c): SExpr => {
      const fl = (i: number): SExpr => ({ k: "field", rec: L(funcs[at].locals.length - 1), t: tt, c, i });
      if (c === timer) return { k: "op", op: "add", args: [L(1), fl(0)] };
      if (c === atC) return fl(0);
      if (c === firstC && (tt.cases[c].fields[0].t as DType).key === lt.key) return call(soonest, [fl(0), L(1), num(Number.MAX_VALUE)]);
      return never("a ticket of the world's other than a timer, awaited on WebAssembly (L57)");
    }) };
    // The soonest of list 0's and 2, the clock reading 1.
    const g = funcs[soonest], gs = g.locals.push(lt) - 1, r = g.locals.push("f64") - 1;
    g.body = { k: "case", scrut: L(0), s: gs, t: lt, result: "f64", arms: lt.cases.map((_, c): SExpr => c !== cons ? L(2) : {
      k: "let", i: r, value: call(at, [{ k: "field", rec: L(gs), t: lt, c, i: head }, L(1)]),
      body: call(soonest, [{ k: "field", rec: L(gs), t: lt, c, i: next }, L(1), { k: "if", cond: { k: "op", op: "less", args: [L(r), L(2)] }, then: L(r), else: L(2), t: "f64" }]),
    }) };
    // The position of the first of list 0 ready at 2, counting from 3.
    const w = funcs[which], ws = w.locals.push(lt) - 1;
    w.body = { k: "case", scrut: L(0), s: ws, t: lt, result: "int", arms: lt.cases.map((_, c): SExpr => c !== cons ? never("any of no tickets is never ready") : {
      k: "if", cond: { k: "op", op: "equal", args: [call(at, [{ k: "field", rec: L(ws), t: lt, c, i: head }, L(1)]), L(2)] }, then: L(3),
      else: call(which, [{ k: "field", rec: L(ws), t: lt, c, i: next }, L(1), L(2), { k: "rt", fn: "int.add", args: [L(3), { k: "int", v: 1n }] }]), t: "int",
    }) };
    // Sleep till then; its position.
    const h = funcs[first], now = h.locals.push("f64") - 1, m = h.locals.push("f64") - 1, i = h.locals.push("int") - 1;
    h.body = { k: "let", i: now, value: { k: "world", op: "now", aborts: false, args: [], t: "f64" }, body: { k: "let", i: m, value: call(soonest, [L(0), L(now), num(Number.MAX_VALUE)]),
      body: { k: "let", i, value: call(which, [L(0), L(now), L(m), { k: "int", v: 0n }]), body: { k: "let", i: h.locals.push("i32") - 1, value: parkTill(L(m), true), body: L(i) } } } };
    return { at, first, soonest, which };
  }
  // Branches without fibers (C412, WebAssembly): an await in a branch of
  // together or race parks the rest of the branch, given the ticket's
  // value, at the moment the ticket is ready, in its together's queue (the
  // nearest frame of BRANCHES on the handler stack, whose one case parks);
  // outside every branch it sleeps till then and goes on. Its value is
  // worked out when it is awaited: a timer is ready that long after.
  function branchAwait(tk: SExpr, tt: DType, r: LType, k: Cont, g: SFunc): SExpr {
    const L = (i: number): SExpr => ({ k: "local", i });
    // A fetch's ticket on JavaScript (C111, effects step 4d): not ready at
    // a moment known now, so asked again each few milliseconds, parked
    // between as a timer's branch is; the others go on meanwhile.
    const fetchC = opts.host ? tt.cases.findIndex((c) => c.variant === TICKET_V.ticket) : -1;
    if (fetchC >= 0 && !tk2.has(tt)) {
      const s0 = g.locals.push(tt) - 1, kl0 = g.locals.push(kOf(r)) - 1;
      tk2.add(tt);
      const rest = branchAwait(L(s0), tt, r, { direct: L(kl0), gen: (v, tl) => ({ k: "apply", fn: L(kl0), t: kOf(r), args: [v], tail: tl, tmp: g.locals.push(kOf(r)) - 1 }) }, g);
      tk2.delete(tt);
      return { k: "let", i: s0, value: tk, body: { k: "let", i: kl0, value: restOf(r, k, g), body: { k: "case", scrut: L(s0), s: g.locals.push(tt) - 1, t: tt, result: "i32",
        arms: tt.cases.map((_, c) => (c === fetchC ? sCall({ i: fetchAwait(tt, r, g.def) }, [L(s0), L(kl0)]) : rest)) } } };
    }
    const s = g.locals.push(tt) - 1, now = g.locals.push("f64") - 1, at = g.locals.push("f64") - 1, v = g.locals.push(r) - 1;
    const timer = tt.cases.findIndex((c) => c.variant === TICKET_V.timer), atC = tt.cases.findIndex((c) => c.variant === TICKET_V.at), first = tt.cases.findIndex((c) => c.variant === TICKET_V.firstReady);
    const fl = (c: number, i: number): SExpr => ({ k: "field", rec: L(s), t: tt, c, i });
    const when: SExpr = { k: "case", scrut: L(s), s: g.locals.push(tt) - 1, t: tt, result: "f64", arms: tt.cases.map((_, c): SExpr =>
      c === timer ? { k: "op", op: "add", args: [L(now), fl(c, 0)] } : c === atC ? fl(c, 0)
      : c === first ? { k: "call", fn: readyFns(tt.cases[c].fields[0].t as DType, g.def).soonest, args: [fl(c, 0), L(now), { k: "num", v: Number.MAX_VALUE }], tail: false }
      : { k: "abort", reason: { k: "text", v: "a ticket of the world's other than a timer, awaited on WebAssembly (L57)" } }) };
    const value: SExpr = { k: "case", scrut: L(s), s: g.locals.push(tt) - 1, t: tt, result: r, arms: tt.cases.map((_, c): SExpr => {
      if (c === timer || c === atC) return fl(c, 1);
      if (c !== first) return { k: "abort", reason: { k: "text", v: "a ticket of the world's other than a timer, awaited on WebAssembly (L57)" } };
      const wt = tt.cases[c].fields[1].t as FType;
      return { k: "apply", fn: fl(c, 1), t: wt, args: [{ k: "call", fn: readyFns(tt.cases[c].fields[0].t as DType, g.def).which, args: [fl(c, 0), L(now), L(at), { k: "int", v: 0n }], tail: false }], tail: false, tmp: g.locals.push(wt) - 1 };
    }) };
    const kv = restOf(r, k, g), kt = kOf(r), kl = g.locals.push(kt) - 1;
    const th = madeClosure(branchThunk(), [L(kl), L(v)], [kt, r], `${g.name}.parked`, g.def, ["i32"], "i32", true, (cap, h) => ({ k: "apply", fn: cap(0), t: kt, args: [cap(1)], tail: false, tmp: h.locals.push(kt) - 1 }));
    const pt = branchPark();
    const park: SExpr = { k: "apply", fn: { k: "rt", fn: `handler:${BRANCHES}:0`, args: [], host: { t: pt, partial: false } }, t: pt, args: [L(at), th], tail: false, tmp: g.locals.push(pt) - 1 };
    const sleep: SExpr = parkThen(L(at), (tl) => ({ k: "apply", fn: L(kl), t: kt, args: [L(v)], tail: tl, tmp: g.locals.push(kt) - 1 }), g);
    return { k: "let", i: s, value: tk, body: { k: "let", i: now, value: { k: "world", op: "now", aborts: false, args: [], t: "f64" }, body: { k: "let", i: at, value: when,
      body: { k: "let", i: v, value, body: { k: "let", i: kl, value: kv, body: { k: "if", cond: { k: "rt", fn: `hhas:${BRANCHES}`, args: [], host: { t: "i32", partial: false } }, then: park, else: sleep, t: "i32" } } } } } };
  }
  const tk2 = new Set<DType>();
  // A function made once here and found again by its name: never one of the
  // program's own, which may be named anything (I9061).
  function helperAt(name: string): number { return funcs.findIndex((x) => x.name === name && !!x.inner && !x.multi); }
  // A fetch awaited in a branch (or outside every one): ready, its text
  // to the rest; else parked 5 ms and asked again, as the runtime's own
  // await polls (core-rt.ts `awaited`).
  function fetchAwait(tt: DType, r: LType, def: Id): number {
    const kt = kOf(r), name = `fetch await.${tt.key}.${typeof r === "string" ? r : r.key}`;
    const had = helperAt(name);
    if (had >= 0) return had;
    const g = simFn(name, def, [tt, kt], "i32"), L = (i: number): SExpr => ({ k: "local", i });
    const at = g.locals.push("f64") - 1, pt = branchPark();
    const again = madeClosure(branchThunk(), [L(0), L(1)], [tt, kt], `${name}.again`, def, ["i32"], "i32", true, (cap) => sCall(g, [cap(0), cap(1)], true));
    const park: SExpr = { k: "apply", fn: { k: "rt", fn: `handler:${BRANCHES}:0`, args: [], host: { t: pt, partial: false } }, t: pt, args: [L(at), again], tail: true, tmp: g.locals.push(pt) - 1 };
    const sleep = parkThen(L(at), (tl) => sCall(g, [L(0), L(1)], tl), g);
    const got: SExpr = { k: "apply", fn: L(1), t: kt, args: [{ k: "world", op: "fetched", aborts: true, args: [L(0)], t: r }], tail: true, tmp: g.locals.push(kt) - 1 };
    g.body = sIf({ k: "world", op: "pending", aborts: true, args: [L(0)], t: "i32" },
      { k: "let", i: at, value: sOp("add", { k: "world", op: "now", aborts: false, args: [], t: "f64" }, sNum(5)), body: sIf(sRt(`hhas:${BRANCHES}`), park, sleep, "i32") }, got, "i32");
    return g.i;
  }
  // A parked rest (given a dummy), and the queue of them by moment.
  const branchThunk = (): FType => kOf("i32");
  function branchQueue(): DType {
    const had = datas.get("branch.queue");
    if (had) return had;
    const q = dataOf("branch.queue", "Parked");
    q.cases.push({ variant: "\u0000branch.none", name: "none", fields: [] }, { variant: "\u0000branch.parked", name: "parked", fields: [{ name: "at", t: "f64" }, { name: "rest", t: branchThunk() }, { name: "later", t: q }] });
    return q;
  }
  function branchPark(): FType {
    const key = "fn(f64,branch)>i32!";
    if (!fns.has(key)) fns.set(key, { key, params: ["f64", branchThunk()], result: "i32", partial: true });
    return fns.get(key)!;
  }
  // The queue with a rest put in at its moment, after those at the same.
  function branchInsert(def: Id): number {
    const had = helperAt("branch insert");
    if (had >= 0) return had;
    const q = branchQueue(), th = branchThunk();
    const i = funcs.push({ def, name: "branch insert", params: [q, "f64", th], result: q, locals: [q, "f64", th], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true }) - 1;
    const g = funcs[i], s = g.locals.push(q) - 1, L = (j: number): SExpr => ({ k: "local", i: j });
    const fresh: SExpr = { k: "new", t: q, c: 1, args: [L(1), L(2), L(0)] };
    g.body = { k: "case", scrut: L(0), s, t: q, result: q, arms: [fresh, { k: "if", cond: { k: "op", op: "less", args: [L(1), { k: "field", rec: L(s), t: q, c: 1, i: 0 }] }, then: fresh,
      else: { k: "new", t: q, c: 1, args: [{ k: "field", rec: L(s), t: q, c: 1, i: 0 }, { k: "field", rec: L(s), t: q, c: 1, i: 1 }, { k: "call", fn: i, args: [{ k: "field", rec: L(s), t: q, c: 1, i: 2 }, L(1), L(2)], tail: false }] }, t: q }] };
    return i;
  }
  // together or race on WebAssembly (C412), given where its answer goes
  // (k): each action started in turn, given where its own answer goes (a
  // box of its own; race's first the winner's), with this together's
  // frame on the handler stack, whose one case parks a rest: a rest parked
  // runs with the frame on again, and not at all once race has its winner
  // (the rest of the losers dropped, as C's and the evaluator's are). Out
  // of every branch, the parked rests then run here, soonest first, the
  // program sleeping till each, until none is left; inside one, they go to
  // the queue of the branch's together, so one runs them all in order of
  // their moments. When the last branch ends (together) or the first does
  // (race), k is given the answer with the frame off.
  function branches(list: SExpr, lt: DType, race: boolean, t: LType, k: Cont, g: SFunc, tail = false): SExpr {
    const cons = lt.cases.findIndex((c) => c.variant === CONS), head = lt.cases[cons].fields.findIndex((x) => !isData(x.t) || x.t.key !== lt.key), next = 1 - head;
    const at = lt.cases[cons].fields[head].t as FType, A = at.several ? at.answer! : at.result;
    const q = branchQueue(), qb = boxOf(q), box = boxOf(A), flag = boxOf("i32"), count = boxOf("int"), th = branchThunk(), pt = branchPark(), kt = kOf(t);
    const L = (i: number): SExpr => ({ k: "local", i }), get = (r: SExpr, rt0: RType): SExpr => ({ k: "get", rec: r, t: rt0, i: 0 });
    const rt = (fn: string, args: SExpr[] = []): SExpr => ({ k: "rt", fn, args, host: { t: "i32", partial: false } });
    const yes: SExpr = { k: "bool", v: true };
    const bl = datas.get(`branch.boxes<${keyOf(A)}>`) ?? (() => { const d = dataOf(`branch.boxes<${keyOf(A)}>`, "Boxes"); d.cases.push({ variant: "\u0000boxes.none", name: "none", fields: [] }, { variant: "\u0000boxes.one", name: "one", fields: [{ name: "box", t: box }, { name: "rest", t: d }] }); return d; })();
    const fn = (name: string, params: LType[], result: LType, partial = true): SFunc & { i: number } => { const h: SFunc = { def: g.def, name: `${name}.${lt.key}`, params, result, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true, partial }; return Object.assign(h, { i: funcs.push(h) - 1 }); };
    // together's answers in order.
    const vals = race ? null : fn("together answers", [bl], t, false);
    if (vals) {
      const s = vals.locals.push(bl) - 1, tl = t as DType, tc = tl.cases.findIndex((c) => c.variant === CONS), th2 = tl.cases[tc].fields.findIndex((x) => !isData(x.t) || x.t.key !== tl.key);
      const item = get({ k: "field", rec: L(s), t: bl, c: 1, i: 0 }, box), more: SExpr = { k: "call", fn: vals.i, args: [{ k: "field", rec: L(s), t: bl, c: 1, i: 1 }], tail: false };
      vals.body = { k: "case", scrut: L(0), s, t: bl, result: t, arms: [{ k: "new", t: tl, c: 1 - tc, args: [] }, { k: "new", t: tl, c: tc, args: th2 === 0 ? [item, more] : [more, item] }] };
    }
    // start(actions, flag, count, the winner's box, the boxes so far' cell, k): each started, its box in the list.
    const bb = boxOf(bl), pb = boxOf(lt), nil: SExpr = { k: "new", t: lt, c: 1 - cons, args: [] };
    // The actions not started yet are kept in a cell (pb), taken out as
    // they start: an operation of a handler outside the together that
    // answers later (with state's, I576) goes out through the start and
    // its rest goes on by the branch alone, so the branch's end or park
    // starts the others then (detached: the outermost together's frame
    // says so).
    const st = fn(race ? "race start" : "together start", [lt, flag, count, box, bb, kt, pb], "i32");
    const pk = (m: number, h: SFunc): SExpr => ({ k: "apply", fn: { k: "rt", fn: `handler:${BRANCHES}:0`, args: [], host: { t: pt, partial: false } }, t: pt, args: [{ k: "num", v: m }, { k: "zero", t: th }], tail: false, tmp: h.locals.push(pt) - 1 });
    // The rest of the actions started (sched), then the outermost
    // together's parked rests run, when detached.
    // k given v with this frame (the nearest) off.
    const goes = (h: SFunc, k: SExpr, v: SExpr): SExpr => ({ k: "let", i: h.locals.push("i32") - 1, value: rt(`hrest:${BRANCHES}`), body: { k: "released", body: { k: "apply", fn: k, t: kt, args: [v], tail: false, tmp: h.locals.push(kt) - 1 }, release: rt(`hgive:${BRANCHES}`), t: "i32", st: h.locals.push("i32") - 1 } });
    // race's winner kept waiting (count 0) till those actions have
    // started, as the evaluator starts them all first (I576).
    const waiting = (c: (i: number) => SExpr): SExpr => ({ k: "rt", fn: "int.less", args: [get(c(2), count), { k: "int", v: 1n }] });
    const sched = (h: SFunc, c: (i: number) => SExpr): SExpr => {
      const r = h.locals.push(lt) - 1;
      const started: SExpr = { k: "call", fn: st.i, args: [L(r), c(1), c(2), c(3), c(4), c(5), c(6)], tail: false };
      const won: SExpr = { k: "if", cond: waiting(c), then: { k: "set", rec: c(2), t: count, i: 0, value: { k: "int", v: 1n }, then: goes(h, c(5), get(c(3), box)) }, else: yes, t: "i32" };
      return { k: "let", i: r, value: get(c(6), pb), body: { k: "set", rec: c(6), t: pb, i: 0, value: nil, then: race ? { k: "let", i: h.locals.push("i32") - 1, value: started, body: { k: "if", cond: { k: "rt", fn: `hcaught:${KEPT}`, args: [], host: { t: "i32", partial: false } }, then: yes, else: won, t: "i32" } } : started } };
    };
    // Each step goes no further once a rest is kept (CAPTURED): what
    // comes after runs in that rest.
    const unkept = (x: SExpr): SExpr => ({ k: "if", cond: { k: "rt", fn: `hcaught:${KEPT}`, args: [], host: { t: "i32", partial: false } }, then: yes, else: x, t: "i32" });
    const detached = (h: SFunc, c: (i: number) => SExpr): SExpr => ({ k: "if", cond: pk(-2, h), then: { k: "let", i: h.locals.push("i32") - 1, value: sched(h, c), body: unkept(pk(-1, h)) }, else: yes, t: "i32" });
    {
      const s = st.locals.push(lt) - 1, b = st.locals.push(box) - 1, x = st.locals.push(at) - 1, rl = st.locals.push(lt) - 1;
      // Where branch b's answer goes: kept, and k given the answer with
      // this frame (the nearest, the branch having ended) off.
      const kb = madeClosure(kOf(A), [L(b), L(1), L(2), L(3), L(4), L(5), L(6)], [box, flag, count, box, bb, kt, pb], `${st.name}.done`, g.def, [A], "i32", true, (cap, h) => {
        const go = (v: SExpr): SExpr => ({ k: "let", i: h.locals.push("i32") - 1, value: rt(`hrest:${BRANCHES}`), body: { k: "released", body: { k: "apply", fn: cap(5), t: kt, args: [v], tail: false, tmp: h.locals.push(kt) - 1 }, release: rt(`hgive:${BRANCHES}`), t: "i32", st: h.locals.push("i32") - 1 } });
        if (race) {
          // The winner, while actions wait to start in a detached race:
          // kept in the box (cap 3), given once they have started.
          const s0 = h.locals.push(lt) - 1;
          const pending: SExpr = { k: "case", scrut: get(cap(6), pb), s: s0, t: lt, result: "i32", arms: lt.cases.map((_, c): SExpr => ({ k: "bool", v: c === cons })) };
          const later: SExpr = { k: "set", rec: cap(3), t: box, i: 0, value: { k: "local", i: 1 }, then: { k: "set", rec: cap(2), t: count, i: 0, value: { k: "int", v: 0n }, then: detached(h, cap) } };
          const wins: SExpr = { k: "if", cond: pending, then: { k: "if", cond: pk(-2, h), then: later, else: go({ k: "local", i: 1 }), t: "i32" }, else: go({ k: "local", i: 1 }), t: "i32" };
          return { k: "if", cond: get(cap(1), flag), then: detached(h, cap), else: { k: "set", rec: cap(1), t: flag, i: 0, value: yes, then: wins }, t: "i32" };
        }
        const left: SExpr = { k: "rt", fn: "int.sub", args: [get(cap(2), count), { k: "int", v: 1n }] };
        return { k: "set", rec: cap(0), t: box, i: 0, value: { k: "local", i: 1 }, then: { k: "set", rec: cap(2), t: count, i: 0, value: left, then: { k: "if", cond: { k: "rt", fn: "int.less", args: [{ k: "int", v: 0n }, get(cap(2), count)] }, then: detached(h, cap), else: go({ k: "call", fn: vals!.i, args: [get(cap(4), bb)], tail: false }), t: "i32" } } };
      });
      const run: SExpr = at.several ? { k: "apply", fn: L(x), t: at, args: [kb], tail: false, tmp: st.locals.push(at) - 1, cps: true }
        : { k: "apply", fn: kb, t: kOf(A), args: [{ k: "apply", fn: L(x), t: at, args: [], tail: false, tmp: st.locals.push(at) - 1 }], tail: false, tmp: st.locals.push(kOf(A)) - 1 };
      // The box is in the list before its action starts (an action that
      // never waits ends at once, and together's answers read the list).
      st.body = { k: "case", scrut: L(0), s, t: lt, result: "i32", arms: lt.cases.map((_, c): SExpr => c !== cons ? yes : {
        k: "let", i: x, value: { k: "field", rec: L(s), t: lt, c, i: head }, body: { k: "let", i: b, value: { k: "make", t: box, args: [{ k: "zero", t: A }] },
          body: { k: "let", i: st.locals.push("i32") - 1, value: race ? yes : { k: "set", rec: L(4), t: bb, i: 0, value: { k: "call", fn: branchAppend(bl, box, g.def), args: [get(L(4), bb), L(b)], tail: false }, then: yes },
            body: { k: "set", rec: L(6), t: pb, i: 0, value: { k: "field", rec: L(s), t: lt, c, i: next }, then: { k: "let", i: st.locals.push("i32") - 1, value: run,
              body: { k: "if", cond: { k: "rt", fn: `hcaught:${KEPT}`, args: [], host: { t: "i32", partial: false } }, then: yes,
                else: { k: "let", i: rl, value: get(L(6), pb), body: { k: "set", rec: L(6), t: pb, i: 0, value: nil, then: { k: "call", fn: st.i, args: [L(rl), L(1), L(2), L(3), L(4), L(5), L(6)], tail: true } } }, t: "i32" } } } } },
      }) };
    }
    // run(queue's box): the soonest parked rest, till none.
    const rn = helperAt("branches run") >= 0 ? helperAt("branches run") : (() => {
      // On JavaScript, also what goes on once the queue is empty (after,
      // given true), which a page's wait leaves to it (I850).
      const r = fn("branches run", opts.host ? [qb, th] : [qb], "i32"), s = r.locals.push(q) - 1, more = opts.host ? [L(1)] : [];
      const go: SExpr = { k: "set", rec: L(0), t: qb, i: 0, value: { k: "field", rec: L(s), t: q, c: 1, i: 2 }, then: parkThen({ k: "field", rec: L(s), t: q, c: 1, i: 0 }, () =>
        ({ k: "let", i: r.locals.push("i32") - 1, value: { k: "apply", fn: { k: "field", rec: L(s), t: q, c: 1, i: 1 }, t: th, args: [{ k: "bool", v: false }], tail: false, tmp: r.locals.push(th) - 1 }, body: { k: "if", cond: { k: "rt", fn: `hcaught:${KEPT}`, args: [], host: { t: "i32", partial: false } }, then: yes, else: { k: "call", fn: r.i, args: [L(0), ...more], tail: true }, t: "i32" } }), r) };
      r.name = "branches run";
      const empty: SExpr = opts.host ? { k: "apply", fn: L(1), t: th, args: [{ k: "bool", v: true }], tail: true, tmp: r.locals.push(th) - 1 } : yes;
      r.body = { k: "case", scrut: get(L(0), qb), s, t: q, result: "i32", arms: [empty, go] };
      return r.i;
    })();
    const fi = g.locals.push(flag) - 1, ci = g.locals.push(count) - 1, wi = g.locals.push(box) - 1, bi = g.locals.push(bb) - 1, ki = g.locals.push(kt) - 1, oi = g.locals.push(pt) - 1, qi = g.locals.push(qb) - 1, li = g.locals.push(lt) - 1;
    // This frame's case: the rest wrapped not to run once race has its
    // winner; parked where the outer frame parks, or here, with the frames
    // over the outermost (this together's and any handler's inside it, a
    // program's own one's too) to run with on again, as at the await.
    const di = g.locals.push("i32") - 1;
    const pi = g.locals.push(pb) - 1, ti = g.locals.push(flag) - 1;
    // Parked where the rest runs on, its moment m (L(1)); m below 0 asks
    // the outermost together: -2 whether it is detached, -1 to run its
    // parked rests now if so (I576).
    const parks = (outer: SExpr | null): SExpr => {
      const caps: [SExpr, LType][] = outer ? [[L(fi), flag], [outer, pt], [L(ci), count], [L(wi), box], [L(bi), bb], [L(ki), kt], [L(pi), pb]]
        : [[L(fi), flag], [L(qi), qb], [L(di), "i32"], [L(ci), count], [L(wi), box], [L(bi), bb], [L(ki), kt], [L(pi), pb], [L(ti), flag]];
      return madeClosure(pt, caps.map((x) => x[0]), caps.map((x) => x[1]), `${g.name}.park`, g.def, ["f64", th], "i32", true, (cap, h) => {
        const sc = (i: number) => (i === 1 ? cap(0) : cap(outer ? i : i + 1));
        const below = (v: number): SExpr => ({ k: "op", op: "less", args: [L(1), { k: "num", v }] });
        const run = (c: SExpr, h2: SFunc): SExpr => ({ k: "apply", fn: c, t: th, args: [{ k: "bool", v: false }], tail: false, tmp: h2.locals.push(th) - 1 });
        if (outer) {
          const wrapped = madeClosure(th, [L(2), cap(0)], [th, flag], `${g.name}.parked`, g.def, ["i32"], "i32", true, (c2, h2) => ({ k: "if", cond: get(c2(1), flag), then: yes, else: run(c2(0), h2), t: "i32" }));
          // A rest parked here goes to the outermost queue only (its
          // moment m sent as -10 - m), and this together then starts its
          // own waiting actions; the outermost goes on when asked (-1),
          // last, so a rest kept on the way loses nothing after it.
          const ask: SExpr = { k: "apply", fn: cap(1), t: pt, args: [L(1), L(2)], tail: false, tmp: h.locals.push(pt) - 1 };
          const fwd = (m: SExpr): SExpr => ({ k: "apply", fn: cap(1), t: pt, args: [m, wrapped], tail: false, tmp: h.locals.push(pt) - 1 });
          const own: SExpr = { k: "let", i: h.locals.push("i32") - 1, value: fwd({ k: "op", op: "sub", args: [{ k: "num", v: -10 }, L(1)] }), body: unkept(detached(h, sc)) };
          return { k: "if", cond: below(-9.5), then: fwd(L(1)), else: { k: "if", cond: below(0), then: ask, else: own, t: "i32" }, t: "i32" };
        }
        const seg = h.locals.push("host") - 1, det = cap(8), r = h.locals.push("i32") - 1;
        const wrapped = madeClosure(th, [L(2), cap(0), L(seg)], [th, flag, "host"], `${g.name}.parked`, g.def, ["i32"], "i32", true, (c2, h2) => {
          const d = h2.locals.push("i32") - 1;
          return { k: "if", cond: get(c2(1), flag), then: yes, else: { k: "let", i: d, value: rt(`hdepth:${BRANCHES}`), body: { k: "let", i: h2.locals.push("i32") - 1, value: { k: "rt", fn: `hon:${BRANCHES}`, args: [c2(2)], host: { t: "i32", partial: false } },
            body: { k: "released", body: catching(h2, L(d), run(c2(0), h2)), release: { k: "rt", fn: `hcut:${BRANCHES}`, args: [L(d)], host: { t: "i32", partial: false } }, t: "i32", st: h2.locals.push("i32") - 1 } } }, t: "i32" };
        });
        // Going on (-1): the actions not started yet, then the parked rests.
        const resume: SExpr = { k: "if", cond: get(det, flag), then: { k: "set", rec: det, t: flag, i: 0, value: { k: "bool", v: false }, then: { k: "let", i: h.locals.push("i32") - 1, value: sched(h, sc), body: { k: "if", cond: { k: "rt", fn: `hcaught:${KEPT}`, args: [], host: { t: "i32", partial: false } }, then: { k: "set", rec: det, t: flag, i: 0, value: yes, then: yes }, else: runs(cap(1), det, r, h, false), t: "i32" } } }, else: yes, t: "i32" };
        const insert = (m: SExpr, then: SExpr): SExpr => ({ k: "let", i: seg, value: { k: "rt", fn: `hfrom:${BRANCHES}`, args: [cap(2)], host: { t: "host", partial: false } },
          body: { k: "set", rec: cap(1), t: qb, i: 0, value: { k: "call", fn: branchInsert(g.def), args: [get(cap(1), qb), m, wrapped], tail: false }, then } });
        return { k: "if", cond: below(-9.5), then: insert({ k: "op", op: "sub", args: [{ k: "num", v: -10 }, L(1)] }, yes), else: { k: "if", cond: below(-1.5), then: get(det, flag), else: { k: "if", cond: below(0), then: resume,
          else: insert(L(1), { k: "if", cond: get(det, flag), then: detached(h, sc), else: yes, t: "i32" }), t: "i32" }, t: "i32" }, t: "i32" };
      });
    };
    // The outermost together's parked rests run (rn), or its actions
    // started: detached when an operation answered outside goes out
    // through them (no answer, status 1), the rest of the branch going on
    // without them.
    function runs(queue: SExpr, det: SExpr, r: number, f: SFunc, tl: boolean, then?: (h: SFunc, cap: (i: number) => SExpr) => SExpr, caps: [SExpr, LType][] = []): SExpr {
      if (!opts.host) return { k: "let", i: r, value: { k: "call", fn: rn, args: [queue], tail: false }, body: keptOut(det) };
      // On JavaScript the queue's run ends in after: given true there, it
      // goes on only if a page's wait left it since the run began (the
      // count of resumes moved), else here, given false, once the run
      // has come back.
      const c0 = f.locals.push("f64") - 1, ai = f.locals.push(th) - 1;
      const ac: [SExpr, LType][] = [[L(c0), "f64"], [det, flag], ...caps];
      const after = madeClosure(th, ac.map((x) => x[0]), ac.map((x) => x[1]), `${g.name}.after`, g.def, ["i32"], "i32", true, (cap, h) => {
        const on: SExpr = { k: "let", i: h.locals.push("i32") - 1, value: keptOut(cap(1)), body: then ? then(h, (i) => cap(i + 2)) : yes };
        const here: SExpr = { k: "op", op: "and", args: [L(1), { k: "op", op: "equal", args: [{ k: "rt", fn: "one.resumes", args: [], host: { t: "f64", partial: false } }, cap(0)] }] };
        return { k: "if", cond: here, then: yes, else: on, t: "i32" };
      });
      return { k: "let", i: c0, value: { k: "rt", fn: "one.resumes", args: [], host: { t: "f64", partial: false } }, body: { k: "let", i: ai, value: after,
        body: { k: "let", i: r, value: { k: "call", fn: rn, args: [queue, L(ai)], tail: false }, body: { k: "apply", fn: L(ai), t: th, args: [{ k: "bool", v: false }], tail: tl, tmp: f.locals.push(th) - 1 } } } };
    }
    function keptOut(det: SExpr): SExpr { return { k: "if", cond: { k: "rt", fn: `hcaught:${KEPT}`, args: [], host: { t: "i32", partial: false } }, then: { k: "set", rec: det, t: flag, i: 0, value: yes, then: yes }, else: yes, t: "i32" }; }
    const start = (frame: SExpr, det?: SExpr, kl = ki): SExpr => {
      const call: SExpr = { k: "call", fn: st.i, args: [L(li), L(fi), L(ci), L(wi), L(bi), L(kl), L(pi)], tail: false };
      const body: SExpr = det ? { k: "let", i: g.locals.push("i32") - 1, value: call, body: keptOut(det) } : call;
      return { k: "let", i: g.locals.push("i32") - 1, value: { k: "rt", fn: `hpush:${BRANCHES}`, args: [frame], host: { t: "i32", partial: false } },
        body: { k: "released", body, release: rt(`hpop:${BRANCHES}`), t: "i32", st: g.locals.push("i32") - 1 } };
    };
    const nested: SExpr = { k: "let", i: oi, value: { k: "rt", fn: `handler:${BRANCHES}:0`, args: [], host: { t: pt, partial: false } }, body: start(parks(L(oi))) };
    // The outermost together's answer, while its parked rests run here:
    // kept (dv, got) and given to k after they have, out of the queue's
    // run and with the frame off, so a loop of togethers doesn't run each
    // round inside the last one's queue (I813), a race's too (I817). Once
    // detached (an answer goes on from a handler's case), k is given it
    // at once.
    const ab = boxOf(t), gi = g.locals.push(flag) - 1, vi = g.locals.push(ab) - 1, kdi = g.locals.push(kt) - 1;
    // A race's winner, kept so, also empties the queue: the losers' rests
    // sleeping there are dropped, and the run ends (I817).
    const kcs: [SExpr, LType][] = [[L(ki), kt], [L(gi), flag], [L(vi), ab], [L(ti), flag], ...(race ? [[L(qi), qb] as [SExpr, LType]] : [])];
    const keeps = madeClosure(kt, kcs.map((x) => x[0]), kcs.map((x) => x[1]), `${g.name}.kept answer`, g.def, [t], "i32", true, (cap, h) => {
      const kept: SExpr = { k: "set", rec: cap(2), t: ab, i: 0, value: L(1), then: { k: "set", rec: cap(1), t: flag, i: 0, value: yes, then: yes } };
      return { k: "if", cond: get(cap(3), flag), then: { k: "apply", fn: cap(0), t: kt, args: [L(1)], tail: true, tmp: h.locals.push(kt) - 1 },
        else: race ? { k: "set", rec: cap(4), t: qb, i: 0, value: { k: "new", t: q, c: 0, args: [] }, then: kept } : kept, t: "i32" };
    });
    // Then: the answer, if kept, given to k (on JavaScript, the queue's
    // run's after: I850).
    const answered = (h: SFunc, c: (i: number) => SExpr, tl: boolean): SExpr => ({ k: "set", rec: c(0), t: flag, i: 0, value: yes,
      then: { k: "if", cond: get(c(1), flag), then: { k: "apply", fn: c(3), t: kt, args: [get(c(2), ab)], tail: tl, tmp: h.locals.push(kt) - 1 }, else: yes, t: "i32" } });
    const ans: [SExpr, LType][] = [[L(ti), flag], [L(gi), flag], [L(vi), ab], [L(ki), kt]];
    const runTop = opts.host ? runs(L(qi), L(ti), g.locals.push("i32") - 1, g, tail, (h, c) => answered(h, c, true), ans) : runs(L(qi), L(ti), g.locals.push("i32") - 1, g, false);
    const queued: SExpr = { k: "let", i: di, value: rt(`hdepth:${BRANCHES}`), body: { k: "let", i: g.locals.push("i32") - 1, value: start(parks(null), L(ti), kdi), body: { k: "if", cond: { k: "get", rec: L(ti), t: flag, i: 0 }, then: opts.host ? answered(g, (i) => ans[i][0], tail) : yes, else: runTop, t: "i32" } } };
    const top: SExpr = { k: "let", i: gi, value: { k: "make", t: flag, args: [{ k: "bool", v: false }] }, body: { k: "let", i: vi, value: { k: "make", t: ab, args: [{ k: "zero", t }] }, body: { k: "let", i: qi, value: { k: "make", t: qb, args: [{ k: "new", t: q, c: 0, args: [] }] }, body: { k: "let", i: kdi, value: keeps,
      body: opts.host ? queued : { k: "let", i: g.locals.push("i32") - 1, value: queued, body: answered(g, (i) => ans[i][0], tail) } } } } };
    // None to start: together's answer at once.
    const none: SExpr = race ? { k: "abort", reason: { k: "text", v: "race of no actions never ends" } } : { k: "apply", fn: L(ki), t: kt, args: [{ k: "new", t: t as DType, c: (t as DType).cases.findIndex((c) => c.variant !== CONS), args: [] }], tail: false, tmp: g.locals.push(kt) - 1 };
    const counted: SExpr = { k: "call", fn: branchCount(lt, g.def), args: [L(li)], tail: false };
    return { k: "let", i: li, value: list, body: { k: "let", i: ki, value: restOf(t, k, g), body: { k: "let", i: fi, value: { k: "make", t: flag, args: [{ k: "bool", v: false }] },
      body: { k: "let", i: ci, value: { k: "make", t: count, args: [counted] }, body: { k: "let", i: wi, value: { k: "make", t: box, args: [{ k: "zero", t: A }] }, body: { k: "let", i: bi, value: { k: "make", t: bb, args: [{ k: "new", t: bl, c: 0, args: [] }] },
        body: { k: "let", i: pi, value: { k: "make", t: pb, args: [nil] }, body: { k: "let", i: ti, value: { k: "make", t: flag, args: [{ k: "bool", v: false }] },
        body: { k: "if", cond: { k: "rt", fn: "int.less", args: [{ k: "int", v: 0n }, get(L(ci), count)] }, then: { k: "if", cond: rt(`hhas:${BRANCHES}`), then: nested, else: top, t: "i32" }, else: none, t: "i32" } } } } } } } } };
  }
  // The boxes with one more at the end.
  function branchAppend(bl: DType, box: RType, def: Id): number {
    const name = `branch append.${bl.key}`, had = helperAt(name);
    if (had >= 0) return had;
    const i = funcs.push({ def, name, params: [bl, box], result: bl, locals: [bl, box], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true }) - 1;
    const g = funcs[i], s = g.locals.push(bl) - 1, L = (j: number): SExpr => ({ k: "local", i: j });
    g.body = { k: "case", scrut: L(0), s, t: bl, result: bl, arms: [{ k: "new", t: bl, c: 1, args: [L(1), L(0)] }, { k: "new", t: bl, c: 1, args: [{ k: "field", rec: L(s), t: bl, c: 1, i: 0 }, { k: "call", fn: i, args: [{ k: "field", rec: L(s), t: bl, c: 1, i: 1 }, L(1)], tail: false }] }] };
    return i;
  }
  // How many actions.
  function branchCount(lt: DType, def: Id): number {
    const name = `branch count.${lt.key}`, had = helperAt(name);
    if (had >= 0) return had;
    const cons = lt.cases.findIndex((c) => c.variant === CONS), next = 1 - lt.cases[cons].fields.findIndex((x) => !isData(x.t) || x.t.key !== lt.key);
    const i = funcs.push({ def, name, params: [lt], result: "int", locals: [lt], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true }) - 1;
    const g = funcs[i], s = g.locals.push(lt) - 1, L = (j: number): SExpr => ({ k: "local", i: j });
    g.body = { k: "case", scrut: L(0), s, t: lt, result: "int", arms: lt.cases.map((_, c): SExpr => c !== cons ? { k: "int", v: 0n } : { k: "rt", fn: "int.add", args: [{ k: "int", v: 1n }, { k: "call", fn: i, args: [{ k: "field", rec: L(s), t: lt, c, i: next }], tail: false }] }) };
    return i;
  }
  // The simulated world on WebAssembly (C413), as the library's
  // `simulated` runs it and C's runtime does (c-rt.ts "sim"): its clock
  // and its schedule's Park and Miller state in a record on the handler
  // stack (SIMWORLD's frame, the nearest the one), which now and wait read
  // and move. A ticket there is a moment or a list of tickets (the first
  // ready of them). A together or race (simBranches) starts its actions
  // with its own frame on (SIMBR), whose case parks the branch running
  // with its ticket; then, till it has its answer, it awaits the first
  // ready of its waiting branches' tickets (one draw among those tied, in
  // branch order) and that branch's ticket again before the branch goes
  // on, both outside the together: in the world, a moment moves the clock;
  // inside a branch of another together, that branch parks on it.
  const M31 = 2147483647;
  const sL = (i: number): SExpr => ({ k: "local", i }), sNum = (v: number): SExpr => ({ k: "num", v }), sInt = (v: number): SExpr => ({ k: "int", v: BigInt(v) });
  const sOp = (op: Op, ...args: SExpr[]): SExpr => ({ k: "op", op, args });
  const sRt = (fn: string, args: SExpr[] = [], t: LType = "i32"): SExpr => ({ k: "rt", fn, args, host: { t, partial: false } });
  const sIf = (cond: SExpr, then: SExpr, els: SExpr, t: LType): SExpr => ({ k: "if", cond, then, else: els, t });
  const sGet = (rec: SExpr, t: RType, i: number): SExpr => ({ k: "get", rec, t, i });
  const sSet = (rec: SExpr, t: RType, i: number, value: SExpr, then: SExpr): SExpr => ({ k: "set", rec, t, i, value, then });
  const sYes: SExpr = { k: "bool", v: true };
  function simTypes(): { t: DType; l: DType; w: RType; k: FType; park: FType } {
    const k = kOf("int"), pk = "fn(sim.ticket,k)>i32";
    if (!records.has("sim.world")) records.set("sim.world", { key: "sim.world", name: "SimWorld", def: "sim.world" as Id, variant: "sim.world" as Id, fields: [{ name: "clock", t: "f64" }, { name: "schedule", t: "f64" }, { name: "kept", t: "f64" }, { name: "rest", t: k }, { name: "value", t: "int" }, { name: "depth", t: "i32" }], mutable: true });
    if (!datas.has("sim.ticket")) {
      const t = dataOf("sim.ticket", "SimTicket"), l = dataOf("sim.tickets", "SimTickets");
      t.cases.push({ variant: "\u0000sim.at" as Id, name: "at", fields: [{ name: "at", t: "f64" }] }, { variant: "\u0000sim.list" as Id, name: "list", fields: [{ name: "items", t: l }] });
      l.cases.push({ variant: "\u0000sim.none" as Id, name: "none", fields: [] }, { variant: "\u0000sim.one" as Id, name: "one", fields: [{ name: "item", t }, { name: "rest", t: l }] });
    }
    const t = datas.get("sim.ticket")!;
    if (!fns.has(pk)) fns.set(pk, { key: pk, params: [t, k], result: "i32", partial: true });
    return { t, l: datas.get("sim.tickets")!, w: records.get("sim.world")!, k, park: fns.get(pk)! };
  }
  const simWorld = (): SExpr => sRt(`hnear:${SIMWORLD}:0`, [], simTypes().w);
  // now: the simulated clock while one is on, else the world's.
  function simNow(): SExpr {
    const now: SExpr = { k: "world", op: "now", aborts: false, args: [], t: "f64" };
    return simulating ? sIf(sRt(`hhas:${SIMWORLD}`), sGet(simWorld(), simTypes().w, 0), now, "f64") : now;
  }
  // wait(ms): the simulated clock moved on, else the world's sleep.
  function simSleep(ms: SExpr, unit: LType, f: SFunc): SExpr {
    const sleep = (v: SExpr): SExpr => (opts.host ? { k: "world", op: "wait", aborts: false, args: [v], t: unit, suspends: true } : { k: "world", op: "sleep", aborts: false, args: [v], t: unit });
    if (!simulating) return sleep(ms);
    const { w } = simTypes(), m = f.locals.push("f64") - 1, wl = f.locals.push(w) - 1;
    const moved: SExpr = { k: "let", i: wl, value: simWorld(), body: sSet(sL(wl), w, 0, sOp("add", sGet(sL(wl), w, 0), sL(m)), { k: "zero", t: unit }) };
    return { k: "let", i: m, value: ms, body: sIf(sRt(`hhas:${SIMWORLD}`), moved, sleep(sL(m)), unit) };
  }
  // k given the answer of plain or, while a simulated world is on, of
  // sim; vals in locals first, and k a closure, each made once.
  function simOr(t: LType, k: Cont, g: SFunc, vals: SExpr[], sim: (vs: SExpr[], k: Cont) => SExpr, plain: (vs: SExpr[], k: Cont) => SExpr): SExpr {
    if (!simulating) return plain(vals, k);
    const kt = kOf(t), kl = g.locals.push(kt) - 1, ls = vals.map((v) => g.locals.push(typeIn(v, g)) - 1);
    const kk: Cont = { direct: sL(kl), gen: (v, tl) => ({ k: "apply", fn: sL(kl), t: kt, args: [v], tail: tl, tmp: g.locals.push(kt) - 1 }) };
    const body: SExpr = { k: "let", i: kl, value: restOf(t, k, g), body: sIf(sRt(`hhas:${SIMWORLD}`), sim(ls.map(sL), kk), plain(ls.map(sL), kk), "i32") };
    return ls.reduceRight<SExpr>((b, l, j) => ({ k: "let", i: l, value: vals[j], body: b }), body);
  }
  // body run in the world of simulated(seed, …): its frame on, and over
  // it one of SIMBR whose case lets the world answer, so a branch of a
  // together outside it (another world's) doesn't wait on this one's
  // tickets. The world's answer goes on from here, not from the await:
  // the case keeps the rest (with the frames above the world's, as a
  // together's park does) and the body returns, then this runs what was
  // kept, so a loop of awaits under an attempt or a handler doesn't keep
  // a frame per round (I807). With a handler answering later (a rest it
  // keeps would never come back here), the world answers at the await.
  function simBegun(seed: SExpr, body: SExpr, t: LType, f: SFunc): SExpr {
    const { t: T, k: kt, park, w } = simTypes();
    const both = (a: SExpr, b: SExpr): SExpr => ({ k: "let", i: f.locals.push("i32") - 1, value: a, body: b });
    const world = (ticket: SExpr): SExpr => ({ k: "call", fn: simWorldFn(f.def), args: [ticket], tail: false });
    const begun = (answers: SExpr, drain?: number): SExpr => both(sRt(`hpush:${SIMWORLD}`, [simWorldOf(seed, f)]), both(sRt(`hpush:${SIMBR}`, [answers]),
      { k: "released", body, ...(drain !== undefined ? { drain } : {}), release: both(stackOp("hpop", SIMBR), stackOp("hpop", SIMWORLD)), t, st: f.locals.push("i32") - 1,
        outside: [both(stackOp("hrest", SIMBR), stackOp("hrest", SIMWORLD)), both(stackOp("hgive", SIMWORLD), stackOp("hgive", SIMBR))] }));
    if (laterEffs.size) return begun(madeClosure(park, [], [], "sim world answers", f.def, [T, kt], "i32", true, (_, h) => ({ k: "apply", fn: sL(2), t: kt, args: [world(sL(1))], tail: true, tmp: h.locals.push(kt) - 1 })));
    // The world's record keeps the rest (kept 1), its answer, and how
    // deep the stack was over the world's frames.
    return begun(madeClosure(park, [], [], "sim world keeps", f.def, [T, kt], "i32", true, (_, h) => {
      const seg = h.locals.push("host") - 1, v = h.locals.push("int") - 1, wl = h.locals.push(w) - 1;
      const rest = madeClosure(kt, [sL(2), sL(seg)], [kt, "host"], "sim world kept", f.def, ["int"], "i32", true, (c2, h2) => {
        const d = h2.locals.push("i32") - 1;
        return { k: "let", i: d, value: sRt(`hdepth:${SIMBR}`), body: { k: "let", i: h2.locals.push("i32") - 1, value: sRt(`hon:${SIMBR}`, [c2(1)]),
          body: { k: "released", body: catching(h2, sL(d), { k: "apply", fn: c2(0), t: kt, args: [sL(1)], tail: false, tmp: h2.locals.push(kt) - 1 }), release: sRt(`hcut:${SIMBR}`, [sL(d)]), t: "i32", st: h2.locals.push("i32") - 1 } } };
      });
      return { k: "let", i: v, value: world(sL(1)), body: { k: "let", i: wl, value: simWorld(), body: { k: "let", i: seg, value: sRt(`hfrom:${SIMBR}`, [sGet(sL(wl), w, 5)], "host"),
        body: sSet(sL(wl), w, 3, rest, sSet(sL(wl), w, 4, sL(v), sSet(sL(wl), w, 2, sNum(1), sYes))) } } };
    }), simKeptFn(f.def));
  }
  // What simulated's world kept (simBegun), run till nothing is: (world,
  // status so far) to the last status.
  function simKeptFn(def: Id): number {
    const { w, k: kt } = simTypes(), runs = simFn("sim world runs", def, [w, "i32"], "i32");
    if (runs.body.k === "num") runs.body = sIf(sOp("equal", sGet(sL(0), w, 2), sNum(1)), sSet(sL(0), w, 2, sNum(0),
      sCall(runs, [sL(0), { k: "apply", fn: sGet(sL(0), w, 3), t: kt, args: [sGet(sL(0), w, 4)], tail: false, tmp: runs.locals.push(kt) - 1 }], true)), sL(1), "i32");
    return runs.i;
  }
  // x mod 2^31 − 1, and the schedule's next state, as the library's.
  function simMod(x: SExpr, g: SFunc): SExpr {
    const xi = g.locals.push("f64") - 1, r = g.locals.push("f64") - 1;
    return { k: "let", i: xi, value: x, body: { k: "let", i: r, value: sOp("sub", sL(xi), sOp("mul", sOp("floor", sOp("mul", sL(xi), sNum(1 / M31))), sNum(M31))),
      body: sIf(sOp("less", sL(r), sNum(0)), sOp("add", sL(r), sNum(M31)), sIf(sOp("less", sL(r), sNum(M31)), sL(r), sOp("sub", sL(r), sNum(M31)), "f64"), "f64") } };
  }
  const simNext = (x: SExpr, g: SFunc): SExpr => simMod(sOp("mul", x, sNum(16807)), g);
  // The world of simulated(seed, …): clock 0, the schedule as `first
  // schedule draw` makes it from the seed.
  function simWorldOf(seed: SExpr, g: SFunc): SExpr {
    const { w } = simTypes(), m = g.locals.push("f64") - 1;
    const st = sOp("add", sNum(1), sIf(sOp("less", sL(m), sNum(M31 - 1)), sL(m), sNum(0), "f64"));
    return { k: "let", i: m, value: simMod(sOp("abs", sOp("floor", seed)), g), body: { k: "make", t: w, args: [sNum(0), simNext(simNext(simNext(st, g), g), g), sNum(0), { k: "zero", t: simTypes().k }, sInt(0), { k: "zero", t: "i32" }] } };
  }
  function simFn(name: string, def: Id, params: LType[], result: LType): SFunc & { i: number } {
    const had = helperAt(name);
    if (had >= 0) return Object.assign(funcs[had], { i: had });
    const h: SFunc = { def, name, params, result, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true, partial: true };
    return Object.assign(h, { i: funcs.push(h) - 1 });
  }
  const sCall = (h: { i: number }, args: SExpr[], tail = false): SExpr => ({ k: "call", fn: h.i, args, tail });
  const sField = (rec: SExpr, t: DType, c: number, i: number): SExpr => ({ k: "field", rec, t, c, i });
  // The world's answer to a ticket: a moment moves the clock to it (if
  // later) and answers 0; a list, the position of one of those ready
  // first, picked by the schedule's draw among them (as `pick at`), the
  // clock moved to then and the schedule on to its next.
  function simWorldFn(def: Id): number {
    const done = helperAt("sim world");
    if (done >= 0) return done;
    const { t, l, w } = simTypes();
    const world = simFn("sim world", def, [t], "int"), ready = simFn("sim ready", def, [t], "f64"), least = simFn("sim least", def, [l, "f64"], "f64");
    const tied = simFn("sim tied", def, [l, "f64", "f64"], "f64"), pick = simFn("sim pick", def, [l, "f64", "f64", "int", "f64"], "int");
    // ready(ticket): when it is.
    {
      const s = ready.locals.push(t) - 1, s2 = ready.locals.push(l) - 1, items = sField(sL(s), t, 1, 0);
      ready.body = { k: "case", scrut: sL(0), s, t, result: "f64", arms: [sField(sL(s), t, 0, 0), { k: "case", scrut: items, s: s2, t: l, result: "f64", arms: [
        { k: "abort", reason: { k: "text", v: "any of no tickets is never ready" } }, sCall(least, [sField(sL(s2), l, 1, 1), sCall(ready, [sField(sL(s2), l, 1, 0)])])] }] };
    }
    // least(list, so far): the soonest.
    {
      const s = least.locals.push(l) - 1, r = least.locals.push("f64") - 1;
      least.body = { k: "case", scrut: sL(0), s, t: l, result: "f64", arms: [sL(1), { k: "let", i: r, value: sCall(ready, [sField(sL(s), l, 1, 0)]),
        body: sCall(least, [sField(sL(s), l, 1, 1), sIf(sOp("less", sL(r), sL(1)), sL(r), sL(1), "f64")], true) }] };
    }
    // tied(list, at, so far): how many are ready at `at`.
    {
      const s = tied.locals.push(l) - 1;
      tied.body = { k: "case", scrut: sL(0), s, t: l, result: "f64", arms: [sL(2), sCall(tied, [sField(sL(s), l, 1, 1), sL(1), sIf(sOp("equal", sCall(ready, [sField(sL(s), l, 1, 0)]), sL(1)), sOp("add", sL(2), sNum(1)), sL(2), "f64")], true)] };
    }
    // pick(list, at, x, position, tied left): the first of those ready at
    // `at` when x < 1 or it's the last, else the next with x − 1.
    {
      const s = pick.locals.push(l) - 1;
      const on = (x: SExpr, left: SExpr): SExpr => sCall(pick, [sField(sL(s), l, 1, 1), sL(1), x, sRt("int.add", [sL(3), sInt(1)], "int"), left], true);
      pick.body = { k: "case", scrut: sL(0), s, t: l, result: "int", arms: [sL(3), sIf(sOp("equal", sCall(ready, [sField(sL(s), l, 1, 0)]), sL(1)),
        sIf(sOp("or", sOp("less", sL(2), sNum(1)), sOp("equal", sL(4), sNum(1))), sL(3), on(sOp("sub", sL(2), sNum(1)), sOp("sub", sL(4), sNum(1))), "int"), on(sL(2), sL(4)), "int")] };
    }
    {
      const s = world.locals.push(t) - 1, at = world.locals.push("f64") - 1, n = world.locals.push("f64") - 1, j = world.locals.push("int") - 1, wl = world.locals.push(w) - 1;
      const later = (moment: SExpr, then: SExpr, rt0: LType): SExpr => sIf(sOp("less", moment, sGet(sL(wl), w, 0)), then, sSet(sL(wl), w, 0, moment, then), rt0);
      const items = sField(sL(s), t, 1, 0), sch = sGet(sL(wl), w, 1);
      const listed: SExpr = { k: "let", i: at, value: sCall(ready, [sL(0)]), body: { k: "let", i: n, value: sCall(tied, [items, sL(at), sNum(0)]),
        body: { k: "let", i: j, value: sCall(pick, [items, sL(at), sOp("mul", sOp("mul", sch, sNum(1 / M31)), sL(n)), sInt(0), sL(n)]),
          body: later(sL(at), sSet(sL(wl), w, 1, simNext(sch, world), sL(j)), "int") } } };
      world.body = { k: "let", i: wl, value: simWorld(), body: { k: "case", scrut: sL(0), s, t, result: "int", arms: [later(sField(sL(s), t, 0, 0), sInt(0), "int"), listed] } };
    }
    return world.i;
  }
  // When a parked ticket is ready: a list's is its soonest, which is known
  // since every ticket here is a moment. NaN where a list in it is empty,
  // which the world's answer says at the await, or a moment is NaN.
  function simMomentFn(def: Id): number {
    const done = helperAt("sim moment");
    if (done >= 0) return done;
    const { t, l } = simTypes(), moment = simFn("sim moment", def, [t], "f64"), least = simFn("sim moment least", def, [l, "f64"], "f64");
    const s = moment.locals.push(t) - 1, s2 = moment.locals.push(l) - 1;
    moment.body = { k: "case", scrut: sL(0), s, t, result: "f64", arms: [sField(sL(s), t, 0, 0), { k: "case", scrut: sField(sL(s), t, 1, 0), s: s2, t: l, result: "f64", arms: [
      sNum(NaN), sCall(least, [sField(sL(s2), l, 1, 1), sCall(moment, [sField(sL(s2), l, 1, 0)])])] }] };
    const s3 = least.locals.push(l) - 1, r = least.locals.push("f64") - 1, on = (m: SExpr): SExpr => sCall(least, [sField(sL(s3), l, 1, 1), m], true);
    least.body = { k: "case", scrut: sL(0), s: s3, t: l, result: "f64", arms: [sL(1), { k: "let", i: r, value: sCall(moment, [sField(sL(s3), l, 1, 0)]),
      body: sIf(sOp("less", sL(r), sL(1)), on(sL(r)), sIf(sOp("less", sL(1), sL(r)), on(sL(1)), sIf(sOp("equal", sL(r), sL(1)), on(sL(1)), sNum(NaN), "f64"), "f64"), "f64") }] };
    return moment.i;
  }
  // A ticket awaited in the simulated world, its answer given to kc: in a
  // branch of a together there, the branch parks on it (the frame's
  // case); outside every one, the world answers.
  // tail: where it's the function's last (a together's steps run on
  // without the stack growing).
  function simAwait(ticket: SExpr, kc: SExpr, g: SFunc, tail = false): SExpr {
    const { k: kt, park } = simTypes(), tl = g.locals.push(simTypes().t) - 1;
    const parked: SExpr = { k: "apply", fn: sRt(`hnear:${SIMBR}:0`, [], park), t: park, args: [sL(tl), kc], tail, tmp: g.locals.push(park) - 1 };
    const answered: SExpr = { k: "apply", fn: kc, t: kt, args: [{ k: "call", fn: simWorldFn(g.def), args: [sL(tl)], tail: false }], tail, tmp: g.locals.push(kt) - 1 };
    return { k: "let", i: tl, value: ticket, body: sIf(sRt(`hhas:${SIMBR}`), parked, answered, "i32") };
  }
  // A ticket of the program's as the simulated world's: a timer's moment
  // from the clock now.
  function simOf(tt: DType, def: Id): number {
    const name = `sim of.${tt.key}`, had = helperAt(name);
    if (had >= 0) return had;
    const { t, l } = simTypes(), g = simFn(name, def, [tt, "f64"], t), s = g.locals.push(tt) - 1;
    g.body = { k: "case", scrut: sL(0), s, t: tt, result: t, arms: tt.cases.map((c, ci): SExpr => {
      if (c.variant === TICKET_V.timer) return { k: "new", t, c: 0, args: [sOp("add", sL(1), sField(sL(s), tt, ci, 0))] };
      if (c.variant === TICKET_V.at) return { k: "new", t, c: 0, args: [sField(sL(s), tt, ci, 0)] };
      if (c.variant === TICKET_V.firstReady) return { k: "new", t, c: 1, args: [{ k: "call", fn: listOf(c.fields[0].t as DType), args: [sField(sL(s), tt, ci, 0), sL(1)], tail: false }] };
      return { k: "abort", reason: { k: "text", v: "a ticket of the world's other than a timer, awaited on WebAssembly (L57)" } };
    }) };
    return g.i;
    function listOf(lt: DType): number {
      const h = simFn(`sim list of.${lt.key}`, def, [lt, "f64"], l);
      if (h.body.k !== "num") return h.i;
      const s2 = h.locals.push(lt) - 1, cons = lt.cases.findIndex((c) => c.variant === CONS), head = lt.cases[cons].fields.findIndex((x) => !isData(x.t) || x.t.key !== lt.key);
      h.body = { k: "case", scrut: sL(0), s: s2, t: lt, result: l, arms: lt.cases.map((_, c): SExpr => c !== cons ? { k: "new", t: l, c: 0, args: [] } : { k: "new", t: l, c: 1, args: [
        { k: "call", fn: simOf(lt.cases[cons].fields[head].t as DType, def), args: [sField(sL(s2), lt, c, head), sL(1)], tail: false },
        { k: "call", fn: h.i, args: [sField(sL(s2), lt, c, 1 - head), sL(1)], tail: false }] }) };
      return h.i;
    }
  }
  // An await of ticket tk (of type tt) in the simulated world: its value
  // given to k once the world, or the branch's together, answers.
  function simTicketAwait(tk: SExpr, tt: DType, r: LType, k: Cont, g: SFunc, tail = false): SExpr {
    const { k: kt } = simTypes(), s = g.locals.push(tt) - 1, kr = kOf(r), kl = g.locals.push(kr) - 1;
    const kc = madeClosure(kt, [sL(s), sL(kl)], [tt, kr], `${g.name}.simulated`, g.def, ["int"], "i32", true, (cap, h) => {
      const s2 = h.locals.push(tt) - 1;
      const value: SExpr = { k: "case", scrut: cap(0), s: s2, t: tt, result: r, arms: tt.cases.map((c, ci): SExpr => {
        if (c.variant === TICKET_V.timer || c.variant === TICKET_V.at) return sField(sL(s2), tt, ci, 1);
        if (c.variant !== TICKET_V.firstReady) return { k: "abort", reason: { k: "text", v: "a ticket of the world's other than a timer, awaited on WebAssembly (L57)" } };
        const wt = c.fields[1].t as FType;
        return { k: "apply", fn: sField(sL(s2), tt, ci, 1), t: wt, args: [sL(1)], tail: false, tmp: h.locals.push(wt) - 1 };
      }) };
      return { k: "apply", fn: cap(1), t: kr, args: [value], tail: true, tmp: h.locals.push(kr) - 1 };
    });
    return { k: "let", i: s, value: tk, body: { k: "let", i: kl, value: restOf(r, k, g), body: simAwait({ k: "call", fn: simOf(tt, g.def), args: [sL(s), simNow()], tail: false }, kc, g, tail) } };
  }
  // together or race in the simulated world. Each action has a slot:
  // its state (0 running, 1 waiting, 2 done), the ticket it waits on and
  // the rest of it, given the ticket's answer, and its value; and the
  // moment of the ticket, a list's its soonest (read by the in-place step
  // without the ticket's cell, 4c3b).
  function simBranches(list: SExpr, lt: DType, race: boolean, t: LType, k: Cont, g: SFunc, tail = false): SExpr {
    const { t: T, l: TL, k: kt, park } = simTypes();
    const cons = lt.cases.findIndex((c) => c.variant === CONS), head = lt.cases[cons].fields.findIndex((x) => !isData(x.t) || x.t.key !== lt.key);
    const at = lt.cases[cons].fields[head].t as FType, A = at.several ? at.answer! : at.result, ak = keyOf(A);
    const sk = `sim.slot<${ak}>`;
    if (!records.has(sk)) records.set(sk, { key: sk, name: "SimSlot", def: sk as Id, variant: sk as Id, fields: [{ name: "state", t: "f64" }, { name: "ticket", t: T }, { name: "rest", t: kt }, { name: "value", t: A }, { name: "at", t: "f64" }, { name: "place", t: "f64" }], mutable: true });
    const slot = records.get(sk)!;
    if (!datas.has(`sim.slots<${ak}>`)) { const d = dataOf(`sim.slots<${ak}>`, "SimSlots"); d.cases.push({ variant: "\u0000slots.none" as Id, name: "none", fields: [] }, { variant: "\u0000slots.one" as Id, name: "one", fields: [{ name: "slot", t: slot }, { name: "rest", t: d }] }); }
    const sl = datas.get(`sim.slots<${ak}>`)!, cb = boxOf(slot), kr = kOf(t);
    // The slots again as a tree in their order, each node with the soonest
    // moment under it and how many wait on that one (GR3: the slots were
    // gone over at every step, twice, 91% of quorum's time with 1,280
    // clients). Its nodes are written in place, on the way down to the slot
    // that changed: when an action starts, waits or ends. One resumed is
    // told of when it waits again or ends, before the next step.
    const tk1 = `sim.tree<${ak}>`, nk = `sim.node<${ak}>`, bk = `sim.slots box<${ak}>`;
    if (!datas.has(tk1)) {
      const d = dataOf(tk1, "SimTree");
      records.set(nk, { key: nk, name: "SimNode", def: nk as Id, variant: nk as Id, fields: [{ name: "soonest", t: "f64" }, { name: "many", t: "f64" }, { name: "before", t: d }, { name: "after", t: d }], mutable: true });
      d.cases.push({ variant: "\u0000tree.none" as Id, name: "none", fields: [] }, { variant: "\u0000tree.leaf" as Id, name: "leaf", fields: [{ name: "slot", t: slot }] }, { variant: "\u0000tree.node" as Id, name: "node", fields: [{ name: "node", t: records.get(nk)! }] });
      records.set(bk, { key: bk, name: "SimSlotsBox", def: bk as Id, variant: bk as Id, fields: [{ name: "slots", t: sl }, { name: "tree", t: d }, { name: "room", t: "f64" }, { name: "many", t: "f64" }], mutable: true });
    }
    const tree = datas.get(tk1)!, node = records.get(nk)!, sb = records.get(bk)!;
    // An operation of a handler outside the together that answers later
    // (with state's) goes out through it, and the branch's rest goes on by
    // that handler alone (I819, as branches' I576): the actions not
    // started yet are kept (pb) and the together marked detached (det), so
    // the branch's end or park starts them and settles it then (drive).
    const det = boxOf("i32"), pb = boxOf(lt), nil: SExpr = { k: "new", t: lt, c: 1 - cons, args: [] };
    const kept = (): SExpr => sRt(`hcaught:${KEPT}`);
    const fn = (name: string, params: LType[], result: LType) => simFn(`${name}.${lt.key}.${keyOf(t)}${race ? ".race" : ""}`, g.def, params, result);
    const one = (s: number, i: number): SExpr => sField(sL(s), sl, 1, i);
    const blank = (): SExpr => ({ k: "make", t: slot, args: [sNum(0), { k: "new", t: T, c: 0, args: [sNum(0)] }, { k: "zero", t: kt }, { k: "zero", t: A }, sNum(0), sNum(0)] });
    // The slots with one more at the end.
    const append = simFn(`sim append.${ak}`, g.def, [sl, slot], sl);
    if (append.body.k === "num") { const s = append.locals.push(sl) - 1; append.body = { k: "case", scrut: sL(0), s, t: sl, result: sl, arms: [{ k: "new", t: sl, c: 1, args: [sL(1), sL(0)] }, { k: "new", t: sl, c: 1, args: [one(s, 0), sCall(append, [one(s, 1), sL(1)])] }] }; }
    const noTree: SExpr = { k: "new", t: tree, c: 0, args: [] };
    const half = (x: SExpr): SExpr => sOp("mul", x, sNum(0.5));
    // A tree's soonest moment, infinity where none waits, and how many wait
    // on it.
    const perTree = (name: string, none: SExpr, leaf: (slotE: SExpr) => SExpr, f: number): { i: number } => {
      const h = simFn(`sim ${name}.${ak}`, g.def, [tree], "f64");
      if (h.body.k === "num") { const s = h.locals.push(tree) - 1; h.body = { k: "case", scrut: sL(0), s, t: tree, result: "f64", arms: [none, leaf(sField(sL(s), tree, 1, 0)), sGet(sField(sL(s), tree, 2, 0), node, f)] }; }
      return h;
    };
    const soonest = perTree("soonest", sNum(Infinity), (x) => sIf(sOp("equal", sGet(x, slot, 0), sNum(1)), sGet(x, slot, 4), sNum(Infinity), "f64"), 0), many = perTree("many", sNum(0), () => sNum(1), 1);
    // A node's moment and count from its two parts': no number where one
    // waits on no known moment (the world's answer then).
    const sum = simFn(`sim sum.${ak}`, g.def, [node], "i32");
    if (sum.body.k === "num") {
      const a = sum.locals.push("f64") - 1, b = sum.locals.push("f64") - 1, x = (f: number) => sGet(sL(0), node, f), put = (m: SExpr, n: SExpr): SExpr => sSet(sL(0), node, 0, m, sSet(sL(0), node, 1, n, sYes));
      sum.body = { k: "let", i: a, value: sCall(soonest, [x(2)]), body: { k: "let", i: b, value: sCall(soonest, [x(3)]),
        body: sIf(sOp("less", sL(a), sL(b)), put(sL(a), sCall(many, [x(2)])), sIf(sOp("less", sL(b), sL(a)), put(sL(b), sCall(many, [x(3)])),
          sIf(sOp("equal", sL(a), sL(b)), put(sL(a), sOp("add", sCall(many, [x(2)]), sCall(many, [x(3)]))), put(sNum(NaN), sNum(0)), "i32"), "i32"), "i32") } };
    }
    // told(tree, its room, a slot's place in it): that slot changed.
    const told = simFn(`sim told.${ak}`, g.def, [tree, "f64", "f64"], "i32");
    if (told.body.k === "num") {
      const s = told.locals.push(tree) - 1, n = told.locals.push(node) - 1, h = told.locals.push("f64") - 1, d = told.locals.push("i32") - 1;
      told.body = { k: "case", scrut: sL(0), s, t: tree, result: "i32", arms: [sYes, sYes, { k: "let", i: n, value: sField(sL(s), tree, 2, 0), body: { k: "let", i: h, value: half(sL(1)),
        body: { k: "let", i: d, value: sIf(sOp("less", sL(2), sL(h)), sCall(told, [sGet(sL(n), node, 2), sL(h), sL(2)]), sCall(told, [sGet(sL(n), node, 3), sL(h), sOp("sub", sL(2), sL(h))]), "i32"), body: sCall(sum, [sL(n)]) } } }] };
    }
    const tell = (sbE: () => SExpr, slotE: SExpr, h: SFunc, then: SExpr): SExpr => ({ k: "let", i: h.locals.push("i32") - 1, value: sCall(told, [sGet(sbE(), sb, 1), sGet(sbE(), sb, 2), sGet(slotE, slot, 5)]), body: then });
    // grown(tree, its room, a place not filled yet, a slot): with it there.
    const grown = simFn(`sim grown.${ak}`, g.def, [tree, "f64", "f64", slot], tree);
    if (grown.body.k === "num") {
      const s = grown.locals.push(tree) - 1, n = grown.locals.push(node) - 1, h = grown.locals.push("f64") - 1, leaf: SExpr = { k: "new", t: tree, c: 1, args: [sL(3)] }, d = grown.locals.push("i32") - 1;
      const into = (then: SExpr): SExpr => ({ k: "let", i: h, value: half(sL(1)), body: sIf(sOp("less", sL(2), sL(h)),
        sSet(sL(n), node, 2, sCall(grown, [sGet(sL(n), node, 2), sL(h), sL(2), sL(3)]), { k: "let", i: d, value: sCall(sum, [sL(n)]), body: then }),
        sSet(sL(n), node, 3, sCall(grown, [sGet(sL(n), node, 3), sL(h), sOp("sub", sL(2), sL(h)), sL(3)]), { k: "let", i: d, value: sCall(sum, [sL(n)]), body: then }), tree) });
      const whole: SExpr = { k: "new", t: tree, c: 2, args: [sL(n)] };
      grown.body = { k: "case", scrut: sL(0), s, t: tree, result: tree, arms: [
        sIf(sOp("less", sL(1), sNum(2)), leaf, { k: "let", i: n, value: { k: "make", t: node, args: [sNum(Infinity), sNum(0), noTree, noTree] }, body: into(whole) }, tree), leaf,
        { k: "let", i: n, value: sField(sL(s), tree, 2, 0), body: into(whole) }] };
    }
    // joined(the slots' box, a slot): the slot at the end of the list. From
    // FEW of them on in the tree too, its room doubled where it is full:
    // fewer are as quick to go over, and most togethers have a few.
    const FEW = 16, filled = simFn(`sim filled.${ak}`, g.def, [sb, sl, "f64"], "i32"), joined = simFn(`sim joined.${ak}`, g.def, [sb, slot], "i32");
    const planted = (at: SExpr, x: SExpr, then: SExpr): SExpr => sSet(sL(0), sb, 1, sCall(grown, [sGet(sL(0), sb, 1), sGet(sL(0), sb, 2), at, x]), then);
    if (filled.body.k === "num") { const s = filled.locals.push(sl) - 1; filled.body = { k: "case", scrut: sL(1), s, t: sl, result: "i32", arms: [sYes, planted(sL(2), one(s, 0), sCall(filled, [sL(0), one(s, 1), sOp("add", sL(2), sNum(1))], true))] }; }
    if (joined.body.k === "num") {
      const at0 = joined.locals.push("f64") - 1, n = joined.locals.push(node) - 1, x = (f: number) => sGet(sL(0), sb, f), put = planted(sL(at0), sL(1), sYes);
      joined.body = { k: "let", i: at0, value: x(3), body: sSet(sL(1), slot, 5, sL(at0), sSet(sL(0), sb, 0, sCall(append, [x(0), sL(1)]), sSet(sL(0), sb, 3, sOp("add", sL(at0), sNum(1)),
        sIf(sOp("less", sL(at0), sNum(FEW - 1)), sYes, sIf(sOp("equal", sL(at0), sNum(FEW - 1)), sCall(filled, [sL(0), x(0), sNum(0)], true), sIf(sOp("less", sL(at0), x(2)), put,
          { k: "let", i: n, value: { k: "make", t: node, args: [sNum(Infinity), sNum(0), x(1), noTree] }, body: sSet(sL(0), sb, 1, { k: "new", t: tree, c: 2, args: [sL(n)] }, sSet(sL(0), sb, 2, sOp("mul", x(2), sNum(2)), put)) }, "i32"), "i32"), "i32")))) };
    }
    // start(actions, slots' box, running's box): each in its slot, run
    // till it waits or ends.
    const start = fn("sim start", [lt, sb, cb, det, pb, kr], "i32");
    const settle = fn("sim settle", [sb, cb, kr, det, pb], "i32");
    // drive(slots' box, running's box, where the answer goes, det, pb),
    // with this together's frame on: the actions kept start, then it
    // settles with the frame off.
    const drive = fn("sim drive", [sb, cb, kr, det, pb], "i32");
    if (drive.body.k === "num") {
      const r = drive.locals.push(lt) - 1;
      const settled: SExpr = { k: "let", i: drive.locals.push("i32") - 1, value: sRt(`hrest:${SIMBR}`), body: { k: "released", body: sCall(settle, [sL(0), sL(1), sL(2), sL(3), sL(4)]), release: sRt(`hgive:${SIMBR}`), t: "i32", st: drive.locals.push("i32") - 1 } };
      drive.body = { k: "let", i: r, value: sGet(sL(4), pb, 0), body: sSet(sL(4), pb, 0, nil, { k: "let", i: drive.locals.push("i32") - 1, value: sCall(start, [sL(r), sL(0), sL(1), sL(3), sL(4), sL(2)]), body: sIf(kept(), sYes, settled, "i32") }) };
    }
    // The end or park of a branch whose rest went on alone: the together
    // goes on from there.
    const goOn = (sbE: SExpr, cbE: SExpr, krE: SExpr, detE: SExpr, pbE: SExpr): SExpr => sIf(sGet(detE, det, 0), sSet(detE, det, 0, { k: "bool", v: false }, sCall(drive, [sbE, cbE, krE, detE, pbE])), sYes, "i32");
    if (start.body.k === "num") {
      const s = start.locals.push(lt) - 1, b = start.locals.push(slot) - 1, x = start.locals.push(at) - 1;
      const done = madeClosure(kOf(A), [sL(b), sL(1), sL(2), sL(5), sL(3), sL(4)], [slot, sb, cb, kr, det, pb], `${start.name}.done`, g.def, [A], "i32", true, (cap, h) => sSet(cap(0), slot, 3, sL(1), sSet(cap(0), slot, 0, sNum(2), tell(() => cap(1), cap(0), h, goOn(cap(1), cap(2), cap(3), cap(4), cap(5))))));
      const run: SExpr = at.several ? { k: "apply", fn: sL(x), t: at, args: [done], tail: false, tmp: start.locals.push(at) - 1, cps: true }
        : { k: "apply", fn: done, t: kOf(A), args: [{ k: "apply", fn: sL(x), t: at, args: [], tail: false, tmp: start.locals.push(at) - 1 }], tail: false, tmp: start.locals.push(kOf(A)) - 1 };
      start.body = { k: "case", scrut: sL(0), s, t: lt, result: "i32", arms: lt.cases.map((_, c): SExpr => c !== cons ? sYes : {
        k: "let", i: x, value: sField(sL(s), lt, c, head), body: { k: "let", i: b, value: blank(),
          body: { k: "let", i: start.locals.push("i32") - 1, value: sCall(joined, [sL(1), sL(b)]), body: sSet(sL(2), cb, 0, sL(b), { k: "let", i: start.locals.push("i32") - 1, value: run,
            body: sIf(kept(), sSet(sL(4), pb, 0, sField(sL(s), lt, c, 1 - head), sSet(sL(3), det, 0, sYes, sYes)), sCall(start, [sField(sL(s), lt, c, 1 - head), sL(1), sL(2), sL(3), sL(4), sL(5)], true), "i32") }) } },
      }) };
    }
    const state = (s: number, v: number): SExpr => sOp("equal", sGet(one(s, 0), slot, 0), sNum(v));
    // The waiting ones' tickets, in order.
    const waiting = simFn(`sim waiting.${ak}`, g.def, [sl], TL);
    if (waiting.body.k === "num") { const s = waiting.locals.push(sl) - 1, more = sCall(waiting, [one(s, 1)]); waiting.body = { k: "case", scrut: sL(0), s, t: sl, result: TL, arms: [{ k: "new", t: TL, c: 0, args: [] }, sIf(state(s, 1), { k: "new", t: TL, c: 1, args: [sGet(one(s, 0), slot, 1), more] }, more, TL)] }; }
    // The j-th waiting one.
    const nth = simFn(`sim nth waiting.${ak}`, g.def, [sl, "int"], slot);
    if (nth.body.k === "num") { const s = nth.locals.push(sl) - 1; nth.body = { k: "case", scrut: sL(0), s, t: sl, result: slot, arms: [{ k: "abort", reason: { k: "text", v: "no such branch waiting" } }, sIf(state(s, 1), sIf(sRt("int.equal", [sL(1), sInt(0)]), one(s, 0), sCall(nth, [one(s, 1), sRt("int.sub", [sL(1), sInt(1)], "int")], true), slot), sCall(nth, [one(s, 1), sL(1)], true), slot)] }; }
    // A slot's rest, run with v: taken out of the slot first, since it
    // runs once. Left there it held the closures of the action, which hold
    // the slots, and counts never free a ring (GR4).
    const restRun = (sv: SExpr, v: SExpr, h: SFunc): SExpr => {
      const r = h.locals.push(kt) - 1;
      return { k: "let", i: r, value: sGet(sv, slot, 2), body: sSet(sv, slot, 2, { k: "zero", t: kt }, { k: "apply", fn: sL(r), t: kt, args: [v], tail: false, tmp: h.locals.push(kt) - 1 }) };
    };
    // settle(slots' box, running's box, where the answer goes, det, pb).
    if (settle.body.k === "num") {
      const W = settle.locals.push(TL) - 1;
      // The branch of slot sv, given its ticket's answer, then the rest of
      // the together's steps.
      const resumedOf = (sv: SExpr, caps: SExpr[], name: string): SExpr => madeClosure(kt, [sv, ...caps], [slot, sb, cb, kr, det, pb], `${settle.name}.${name}`, g.def, ["int"], "i32", true, (c2, h2) => sSet(c2(2), cb, 0, c2(0), sSet(c2(0), slot, 0, sNum(0),
          { k: "let", i: h2.locals.push("i32") - 1, value: restRun(c2(0), sL(1), h2),
            body: sIf(kept(), sSet(c2(4), det, 0, sYes, sYes), sCall(settle, [c2(1), c2(2), c2(3), c2(4), c2(5)], true), "i32") })));
      const picked = madeClosure(kt, [sL(0), sL(1), sL(2), sL(3), sL(4)], [sb, cb, kr, det, pb], `${settle.name}.picked`, g.def, ["int"], "i32", true, (cap, h) => {
        const sv = h.locals.push(slot) - 1;
        const resumed = resumedOf(sL(sv), [0, 1, 2, 3, 4].map(cap), "resumed");
        return { k: "let", i: sv, value: sCall(nth, [sGet(cap(0), sb, 0), sL(1)]), body: simAwait(sGet(sL(sv), slot, 1), resumed, h, true) };
      });
      const answer = (v: SExpr): SExpr => ({ k: "apply", fn: sL(2), t: kr, args: [v], tail: true, tmp: settle.locals.push(kr) - 1 });
      let none: SExpr = { k: "abort", reason: { k: "text", v: "race of no actions never ends" } };
      if (!race) {
        // together's values, in order.
        const vs = simFn(`sim values.${ak}.${keyOf(t)}`, g.def, [sl], t), tl = t as DType;
        if (vs.body.k === "num") {
          const s = vs.locals.push(sl) - 1, tc = tl.cases.findIndex((c) => c.variant === CONS), th = tl.cases[tc].fields.findIndex((x) => !isData(x.t) || x.t.key !== tl.key);
          const item = sGet(one(s, 0), slot, 3), more = sCall(vs, [one(s, 1)]);
          vs.body = { k: "case", scrut: sL(0), s, t: sl, result: t, arms: [{ k: "new", t: tl, c: 1 - tc, args: [] }, { k: "new", t: tl, c: tc, args: th === 0 ? [item, more] : [more, item] }] };
        }
        none = answer(sCall(vs, [sGet(sL(0), sb, 0)]));
      }
      const listed: SExpr = { k: "let", i: W, value: sCall(waiting, [sGet(sL(0), sb, 0)]), body: { k: "case", scrut: sL(W), s: settle.locals.push(TL) - 1, t: TL, result: "i32", arms: [none, simAwait({ k: "new", t: T, c: 1, args: [sL(W)] }, picked, settle, true)] } };
      // Where every waiting branch waits on a moment and no together
      // outside parks this one (no frame of one over the simulated
      // world's, whose record says how deep its frames were), the world's answer worked out over the
      // slots in place, the same draw among those tied, no list made of
      // their tickets (as C's fibers had it, I846): the soonest, how many
      // are ready then, and the one the schedule picks among them.
      const ticketAt = (sv: SExpr): SExpr => sGet(sv, slot, 4);
      const waits = (s2: number): SExpr => state(s2, 1);
      // scan(slots, soonest so far, box of how many then): the soonest
      // waiting moment, how many wait on it counted in the box; NaN where
      // one waits on no known moment (the world's answer then).
      const nb = boxOf("f64"), scan = simFn(`sim scan.${ak}`, g.def, [sl, "f64", nb], "f64");
      if (scan.body.k === "num") {
        // The next slots let to a local first: each round goes on with a
        // part of the lent list, so C walks it without counts (c.ts C241).
        const s2 = scan.locals.push(sl) - 1, r = scan.locals.push("f64") - 1, nx = scan.locals.push(sl) - 1, on = (m: SExpr): SExpr => sCall(scan, [sL(nx), m, sL(2)], true);
        const counted = (n: SExpr, m: SExpr): SExpr => ({ k: "let", i: scan.locals.push("i32") - 1, value: sSet(sL(2), nb, 0, n, sYes), body: on(m) });
        const met: SExpr = sIf(sOp("less", sL(r), sL(1)), counted(sNum(1), sL(r)), sIf(sOp("equal", sL(r), sL(1)), counted(sOp("add", sGet(sL(2), nb, 0), sNum(1)), sL(1)), on(sL(1)), "f64"), "f64");
        const listed: SExpr = sIf(sOp("equal", sL(r), sL(r)), met, sNum(NaN), "f64");
        scan.body = { k: "case", scrut: sL(0), s: s2, t: sl, result: "f64", arms: [sL(1), { k: "let", i: nx, value: one(s2, 1), body: sIf(waits(s2), { k: "let", i: r, value: ticketAt(one(s2, 0)), body: listed }, on(sL(1)), "f64") }] };
      }
      const pickFew = simFn(`sim pick of few.${ak}`, g.def, [sl, "f64", "f64", "f64"], slot);
      if (pickFew.body.k === "num") {
        const s2 = pickFew.locals.push(sl) - 1, nx = pickFew.locals.push(sl) - 1, on = (x: SExpr, left: SExpr): SExpr => sCall(pickFew, [sL(nx), sL(1), x, left], true);
        pickFew.body = { k: "case", scrut: sL(0), s: s2, t: sl, result: slot, arms: [{ k: "abort", reason: { k: "text", v: "no such branch waiting" } }, { k: "let", i: nx, value: one(s2, 1), body: sIf(waits(s2), sIf(sOp("equal", ticketAt(one(s2, 0)), sL(1)),
          sIf(sOp("or", sOp("less", sL(2), sNum(1)), sOp("equal", sL(3), sNum(1))), one(s2, 0), on(sOp("sub", sL(2), sNum(1)), sOp("sub", sL(3), sNum(1))), slot), on(sL(2), sL(3)), slot), on(sL(2), sL(3)), slot) }] };
      }
      // pick at(tree, the moment, which of the slots waiting on it, in
      // their order, of how many).
      const pickAt = simFn(`sim pick at.${ak}`, g.def, [tree, "f64", "f64"], slot);
      if (pickAt.body.k === "num") {
        const s2 = pickAt.locals.push(tree) - 1, n = pickAt.locals.push(node) - 1, c = pickAt.locals.push("f64") - 1, part = (f: number): SExpr => sGet(sL(n), node, f);
        pickAt.body = { k: "case", scrut: sL(0), s: s2, t: tree, result: slot, arms: [{ k: "abort", reason: { k: "text", v: "no such branch waiting" } }, sField(sL(s2), tree, 1, 0), { k: "let", i: n, value: sField(sL(s2), tree, 2, 0),
          body: { k: "let", i: c, value: sIf(sOp("equal", sCall(soonest, [part(2)]), sL(1)), sCall(many, [part(2)]), sNum(0), "f64"),
            body: sIf(sOp("less", sL(2), sL(c)), sCall(pickAt, [part(2), sL(1), sL(2)], true),
              sIf(sOp("equal", sCall(soonest, [part(3)]), sL(1)), sCall(pickAt, [part(3), sL(1), sOp("sub", sL(2), sL(c))], true), sCall(pickAt, [part(2), sL(1), sL(2)], true), slot), slot) } }] };
      }
      const { w } = simTypes(), wl = settle.locals.push(w) - 1, m = settle.locals.push("f64") - 1, nl = settle.locals.push(nb) - 1, sch = settle.locals.push("f64") - 1, sv = settle.locals.push(slot) - 1;
      // One that waits on a list of tickets awaits it now, as one picked
      // by the world does (picked above): a second draw picks inside it.
      const again = resumedOf(sL(sv), [0, 1, 2, 3, 4].map(sL), "now"), tk = settle.locals.push(T) - 1;
      const alone: SExpr = sSet(sL(1), cb, 0, sL(sv), sSet(sL(sv), slot, 0, sNum(0), { k: "let", i: settle.locals.push("i32") - 1, value: restRun(sL(sv), sInt(0), settle),
        body: sIf(kept(), sSet(sL(3), det, 0, sYes, sYes), sCall(settle, [sL(0), sL(1), sL(2), sL(3), sL(4)], true), "i32") }));
      const resume = (): SExpr => ({ k: "case", scrut: sGet(sL(sv), slot, 1), s: tk, t: T, result: "i32", arms: [alone, simAwait(sL(tk), again, settle, true)] });
      const few = (then: SExpr, els: SExpr, ft: LType): SExpr => sIf(sOp("less", sGet(sL(0), sb, 3), sNum(FEW)), then, els, ft), theTree = (): SExpr => sGet(sL(0), sb, 1), nt = (): SExpr => sGet(sL(nl), nb, 0);
      const draw = (): SExpr => sOp("mul", sOp("mul", sL(sch), sNum(1 / M31)), nt());
      const inPlace: SExpr = { k: "let", i: sch, value: sGet(sL(wl), w, 1),
        body: { k: "let", i: sv, value: few(sCall(pickFew, [sGet(sL(0), sb, 0), sL(m), draw(), nt()]), sCall(pickAt, [theTree(), sL(m), draw()]), slot),
          body: sIf(sOp("less", sL(m), sGet(sL(wl), w, 0)), sSet(sL(wl), w, 1, simNext(sL(sch), settle), resume()), sSet(sL(wl), w, 0, sL(m), sSet(sL(wl), w, 1, simNext(sL(sch), settle), resume())), "i32") } };
      // In place when the scan finds a moment (none waiting gives
      // infinity, none known NaN: the world's answer then, as listed).
      const step: SExpr = { k: "let", i: wl, value: simWorld(), body: { k: "let", i: nl, value: { k: "make", t: nb, args: [sNum(0)] },
        body: { k: "let", i: m, value: sIf(sRt(`hat:${SIMBR}`, [sGet(sL(wl), w, 5)]), sNum(NaN), few(sCall(scan, [sGet(sL(0), sb, 0), sNum(Infinity), sL(nl)]), sCall(soonest, [theTree()]), "f64"), "f64"),
          body: sIf(sOp("less", sL(m), sNum(Infinity)), { k: "let", i: settle.locals.push("i32") - 1, value: few(sYes, sSet(sL(nl), nb, 0, sCall(many, [theTree()]), sYes), "i32"), body: inPlace }, listed, "i32") } } };
      if (!race) settle.body = step;
      else {
        // race: the first done, in order, wins, before each step. Each
        // that lost still holds its rest, which holds it: let go of, all
        // of them, before the answer goes on (GR4).
        const won = settle.locals.push(A) - 1, lose = simFn(`sim let go.${ak}`, g.def, [sl], "i32");
        if (lose.body.k === "num") { const s = lose.locals.push(sl) - 1; lose.body = { k: "case", scrut: sL(0), s, t: sl, result: "i32", arms: [sYes, sSet(one(s, 0), slot, 2, { k: "zero", t: kt }, sCall(lose, [one(s, 1)], true))] }; }
        const raced = (v: SExpr): SExpr => ({ k: "let", i: won, value: v, body: { k: "let", i: settle.locals.push("i32") - 1, value: sCall(lose, [sGet(sL(0), sb, 0)]), body: answer(sL(won)) } });
        const ended = simFn(`sim ended.${ak}`, g.def, [sl], "i32"), first = simFn(`sim first done.${ak}`, g.def, [sl], A);
        if (ended.body.k === "num") { const s = ended.locals.push(sl) - 1; ended.body = { k: "case", scrut: sL(0), s, t: sl, result: "i32", arms: [{ k: "bool", v: false }, sIf(state(s, 2), sYes, sCall(ended, [one(s, 1)], true), "i32")] }; }
        if (first.body.k === "num") { const s = first.locals.push(sl) - 1; first.body = { k: "case", scrut: sL(0), s, t: sl, result: A, arms: [{ k: "abort", reason: { k: "text", v: "no branch done" } }, sIf(state(s, 2), sGet(one(s, 0), slot, 3), sCall(first, [one(s, 1)], true), A)] }; }
        settle.body = sIf(sCall(ended, [sGet(sL(0), sb, 0)]), raced(sCall(first, [sGet(sL(0), sb, 0)])), step, "i32");
      }
    }
    // This together's frame's case: the branch running waits on the
    // ticket, its rest to run with the frames from this one up on again,
    // an abort in it caught by an attempt it was inside (I810).
    const sbi = g.locals.push(sb) - 1, cbi = g.locals.push(cb) - 1, di = g.locals.push("i32") - 1, li = g.locals.push(lt) - 1;
    const deti = g.locals.push(det) - 1, pbi = g.locals.push(pb) - 1, kri = g.locals.push(kr) - 1;
    const parks = madeClosure(park, [sL(cbi), sL(di), sL(sbi), sL(kri), sL(deti), sL(pbi)], [cb, "i32", sb, kr, det, pb], `${g.name}.simpark`, g.def, [T, kt], "i32", true, (cap, h) => {
      const seg = h.locals.push("host") - 1, sv = h.locals.push(slot) - 1;
      const rest = madeClosure(kt, [sL(2), sL(seg)], [kt, "host"], `${g.name}.simparked`, g.def, ["int"], "i32", true, (c2, h2) => {
        const d = h2.locals.push("i32") - 1;
        return { k: "let", i: d, value: sRt(`hdepth:${SIMBR}`), body: { k: "let", i: h2.locals.push("i32") - 1, value: sRt(`hon:${SIMBR}`, [c2(1)]),
          body: { k: "released", body: catching(h2, sL(d), { k: "apply", fn: c2(0), t: kt, args: [sL(1)], tail: false, tmp: h2.locals.push(kt) - 1 }), release: sRt(`hcut:${SIMBR}`, [sL(d)]), t: "i32", st: h2.locals.push("i32") - 1 } } };
      });
      return { k: "let", i: seg, value: sRt(`hfrom:${SIMBR}`, [cap(1)], "host"), body: { k: "let", i: sv, value: sGet(cap(0), cb, 0),
        body: sSet(sL(sv), slot, 1, sL(1), sSet(sL(sv), slot, 4, { k: "case", scrut: sL(1), s: h.locals.push(T) - 1, t: T, result: "f64", arms: [sField(sL(h.locals.length - 1), T, 0, 0), sCall({ i: simMomentFn(g.def) }, [sL(1)])] }, sSet(sL(sv), slot, 2, rest, sSet(sL(sv), slot, 0, sNum(1), tell(() => cap(2), sL(sv), h, goOn(cap(2), cap(0), cap(3), cap(4), cap(5))))))) } };
    });
    const begun: SExpr = { k: "let", i: g.locals.push("i32") - 1, value: sRt(`hpush:${SIMBR}`, [parks]),
      body: { k: "released", body: sCall(start, [sL(li), sL(sbi), sL(cbi), sL(deti), sL(pbi), sL(kri)]), release: sRt(`hpop:${SIMBR}`), t: "i32", st: g.locals.push("i32") - 1 } };
    return { k: "let", i: li, value: list, body: { k: "let", i: sbi, value: { k: "make", t: sb, args: [{ k: "new", t: sl, c: 0, args: [] }, noTree, sNum(FEW), sNum(0)] }, body: { k: "let", i: cbi, value: { k: "make", t: cb, args: [blank()] },
      body: { k: "let", i: deti, value: { k: "make", t: det, args: [{ k: "bool", v: false }] }, body: { k: "let", i: pbi, value: { k: "make", t: pb, args: [nil] }, body: { k: "let", i: kri, value: restOf(t, k, g),
      body: { k: "let", i: di, value: sRt(`hdepth:${SIMBR}`), body: { k: "let", i: g.locals.push("i32") - 1, value: begun, body: sIf(kept(), sYes, sCall(settle, [sL(sbi), sL(cbi), sL(kri), sL(deti), sL(pbi)], tail), "i32") } } } } } } } };
  }
  // A partial function type of these, keyed as stype keys one.
  // One whose closures turned out to take the rest (NeedsSeveral) is
  // that one's several type.
  function fnOf(params: LType[], result: LType): FType {
    const key = `fn(${params.map(keyOf).join(",")})>${keyOf(result)}!`;
    if (severalTypes.has(key)) {
      const sk = `${key}*`;
      if (!fns.has(sk)) fns.set(sk, { key: sk, params: [...params, kOf(result)], result: "i32", partial: true, several: true, answer: result, waits: true });
      return fns.get(sk)!;
    }
    if (!fns.has(key)) fns.set(key, { key, params, result, partial: true });
    return fns.get(key)!;
  }
  // A definition used as a value: a closure that calls it, made once.
  // Two calls of a function on C's threads (C61e3): asked whether
  // (`par:both.on`, at the top levels only), then the first made here and
  // the second on another thread (`par:both:<function>`), its answer
  // taken after (`par:both.second:<function>`); else the two as written.
  function bothOnThreads(f: SFunc, gi: number, a: SExpr[], b: SExpr[], rt: LType, x0: number, x1: number, body: SExpr, at: Id): SExpr {
    const on = f.locals.push("i32") - 1;
    const both = onThreads({ k: "rt", fn: `par:both:${gi}`, args: [...a, ...b], host: { t: rt, partial: true } }, at, "both");
    const second: SExpr = { k: "rt", fn: `par:both.second:${gi}`, args: [], host: { t: rt, partial: false } };
    return { k: "let", i: on, value: { k: "rt", fn: "par:both.on", args: [], host: { t: "i32", partial: false } }, body: { k: "let", i: x0, value: { k: "if", cond: local(on), then: both, else: { k: "call", fn: gi, args: a, tail: false }, t: rt }, body: { k: "let", i: x1, value: { k: "if", cond: local(on), then: second, else: { k: "call", fn: gi, args: b, tail: false }, t: rt }, body } } };
  }
  function named(def: Id, id: Id, t: FType): SExpr {
    const key = `&${def}|${t.key}`;
    if (!index.has(key)) {
      const shape = shapes.push({ t, caps: [] }) - 1;
      const g: SFunc = { def, name: `${nm(def)}.value`, params: [t, ...t.params], result: t.several ? t.answer! : t.result, locals: [t, ...t.params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true, ...(t.partial ? { partial: true } : {}) };
      index.set(key, funcs.push(g) - 1);
      closureCode.add(index.get(key)!);
      // What its type variables are, from the type it's used at.
      const types: At = new Map();
      const dt = info.typeOf.get(def) && info.subst.zonk(info.typeOf.get(def)!);
      if (dt) bindVars(dt, zonk(id), types);
      // A several type's rest, last, isn't the definition's (C137c22).
      g.body = { k: "call", fn: func(def, types), args: t.params.slice(0, t.several ? -1 : undefined).map((_, j): SExpr => ({ k: "local", i: j + 1 })), tail: true };
      shapeOfNamed.set(key, shape);
      const body = (code.nodes[def] as NodeOf<"def">).body;
      const d = body && derivativeOf.has(body) ? maker(derivativeOf.get(body)!, t, shape, [], [], nm(def)) : undefined;
      if (d !== undefined) makerOfNamed.set(key, d);
    }
    const body = (code.nodes[def] as NodeOf<"def">).body;
    const src: ClosureSrc | undefined = opts.host && body && code.nodes[body]?.kind === "lambda" ? { lambda: body, binders: [], bools: [] } : undefined;
    const d = makerOfNamed.get(key);
    return { k: "closure", t, fn: index.get(key)!, shape: shapeOfNamed.get(key)!, caps: [], ...(src ? { src } : {}), ...(d !== undefined ? { d } : {}) };
  }
  const shapeOfNamed = new Map<string, number>(), makerOfNamed = new Map<string, number>();
  // A fold's own function (fn) as a value, its inputs those of t (C61 e).
  function foldValue(fn: number, t: FType): SExpr {
    const key = `&fold${fn}|${t.key}`;
    if (!index.has(key)) {
      const shape = shapes.push({ t, caps: [] }) - 1;
      const g: SFunc = { def: funcs[fn].def, name: `${funcs[fn].name}.value`, params: [t, ...t.params], result: t.result, locals: [t, ...t.params], body: { k: "call", fn, args: t.params.map((_, j): SExpr => ({ k: "local", i: j + 1 })), tail: true }, spends: false, budgeted: false, inner: true, ...(t.partial ? { partial: true } : {}) };
      index.set(key, funcs.push(g) - 1);
      closureCode.add(index.get(key)!);
      shapeOfNamed.set(key, shape);
    }
    return { k: "closure", t, fn: index.get(key)!, shape: shapeOfNamed.get(key)!, caps: [] };
  }
  // A builtin used as a value, for JavaScript from the core IR (C137c12):
  // a closure that calls the evaluator's, as `host` calls it.
  function builtinValue(target: Id, t: FType): SExpr {
    const key = `&${target}|${t.key}`;
    if (t.several) throw new Refused(`uses ${nm(target)} as a value that gives several answers (not lowered yet)`);
    if (!index.has(key)) {
      const sig = SIGS[target]?.(new Subst());
      const bad = (sig?.t === "fn" ? info.subst.resolveRow(sig.eff).effs : []).find((e) => e !== CHOICE && e !== DIVERGE);
      if (bad) throw new Refused(`uses ${nm(target)} as a value, which has ${nm(bad)} and isn't lowered yet`);
      if ([...t.params, t.result].some((x) => typeof x === "object" && boolInside(x))) throw new Refused(`uses ${nm(target)} as a value on data holding a Bool, which isn't lowered yet`);
      const shape = shapes.push({ t, caps: [] }) - 1;
      const g: SFunc = { def: target, name: `${nm(target)}.value`, params: [t, ...t.params], result: t.result, locals: [t, ...t.params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true, ...(t.partial ? { partial: true } : {}) };
      index.set(key, funcs.push(g) - 1);
      closureCode.add(index.get(key)!);
      g.body = { k: "rt", fn: `host:${target}${t.result === "i32" ? ":bool" : ""}`, args: t.params.map((_, j): SExpr => ({ k: "local", i: j + 1 })), host: { t: t.result, partial: !!t.partial } };
      shapeOfNamed.set(key, shape);
    }
    return { k: "closure", t, fn: index.get(key)!, shape: shapeOfNamed.get(key)!, caps: [], src: { prim: target } };
  }

  // A runtime builtin as a value: a closure of nothing whose code calls
  // it with its inputs, as a direct call does.
  function showValue(t: FType): SExpr {
    const key = `&show|${t.key}`;
    if (!index.has(key)) {
      const shape = shapes.push({ t, caps: [] }) - 1;
      const g: SFunc = { def: SHOW_ANY, name: "show.value", params: [t, ...t.params], result: "text", locals: [t, ...t.params], body: { k: "text", v: "" }, spends: false, budgeted: false, inner: true, ...(t.partial ? { partial: true } : {}) };
      index.set(key, funcs.push(g) - 1);
      closureCode.add(index.get(key)!);
      shapeOfNamed.set(key, shape);
      g.body = shown({ k: "local", i: 1 }, t.params[0], g, true);
    }
    return { k: "closure", t, fn: index.get(key)!, shape: shapeOfNamed.get(key)!, caps: [], src: { prim: SHOW_ANY } };
  }
  function runtimeValue(target: Id, t: FType): SExpr {
    const key = `&rt:${target}|${t.key}`;
    if (t.several) throw new Refused(`uses ${nm(target)} as a value that gives several answers (not lowered yet)`);
    if (!index.has(key)) {
      const shape = shapes.push({ t, caps: [] }) - 1;
      const fn = RT[target];
      const ins = t.params.map((_, j): SExpr => ({ k: "local", i: j + 1 }));
      const g: SFunc = { def: target, name: `${nm(target)}.value`, params: [t, ...t.params], result: t.result, locals: [t, ...t.params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true, ...(t.partial ? { partial: true } : {}) };
      g.body = { k: "rt", fn, args: RT_LATE.has(fn) ? ins.map((a, j) => (t.params[j] === "f64" ? fin(g, a) : a)) : ins };
      index.set(key, funcs.push(g) - 1);
      closureCode.add(index.get(key)!);
      shapeOfNamed.set(key, shape);
    }
    return { k: "closure", t, fn: index.get(key)!, shape: shapeOfNamed.get(key)!, caps: [], src: { prim: target } };
  }

  // A fold's result binder used once, by the call that computes it.
  const inlined = new Map<Id, Extract<SExpr, { k: "call" }>>();
  // A fold is a recursive function of its own: the value folded is its
  // first input, then the locals its arms use from around it. Each arm
  // calls it on the fields of the type itself, before its body, which
  // gets those results (structural recursion, as written).
  function fold(n: NodeOf<"fold">, id: Id, env: Map<Id, number>, f: SFunc, tail: boolean): SExpr {
    const st = stype(zonk(n.scrutinee)), result = stype(zonk(id));
    if (!st || !isData(st)) throw new Refused(`folds over ${st ? "a record (a match takes it apart)" : OTHER}`);
    if (!result) throw new Refused(`has a fold whose value is ${OTHER}`);
    const data: DType = st, res: LType = result;
    const arms = n.arms.map((a) => code.nodes[a] as NodeOf<"arm">);
    const free = [...new Set(arms.flatMap((a) => refsIn(a.body)))].filter((b) => env.has(b));
    // A field holding the type inside another (a rose tree's List Tree):
    // its folded value is that container with each one folded.
    const nested = arms.some((a) => a.results.some((r, j) => r && st.cases.find((x) => x.variant === a.variant)!.fields[j].t !== st));
    const outside = free.map((b): SExpr => ({ k: "local", i: env.get(b)! }));
    if (!nested && arms.every((a) => a.results.filter((r) => r).length <= 1)) {
      const s = expr(n.scrutinee, env, f, false);
      // A fold of a list adding an Int for each item, worked out by calls
      // that only compute, or keeping the largest or the smallest (C42):
      // the items shared out on worker threads where they are worth it
      // (map.worth), from the last as the fold meets them, their Ints
      // added or compared (exact, so in any order) after the empty list's.
      // Otherwise as below.
        // Or a record of Ints (C42d).
      // A fold counting into a Map (C42h, fold-chunks.ts): on C's threads
      // in runs of an array's items, each run counted from empty by the
      // same loop as in turn, the runs' Maps then added together.
      if (opts.threads && !underBudget && !free.length && !onMain.c.has(n.id) && ((isTable(result) && result.value === "int") || treeOfInts(result)) && s.k === "rt" && /^array\.items\.a\d+$/.test(s.fn) && (foldsShared ??= parallelFolds(code, info)).has(n.id) && countsInto(code, info, n)) {
        const at = [...arrays.values()][Number(/\d+$/.exec(s.fn)![0])];
        const g: SFunc = { def: id, name: `${f.name}.fold.run`, params: [at], result: res, locals: [at], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
        const gi = funcs.push(g) - 1;
        const ai = arrayItems(data, res, arms, free, new Map(), g, at);
        if (ai) {
          const a: SExpr = { k: "local", i: 0 };
          g.body = { k: "call", fn: ai.fn, args: [a, { k: "rt", fn: `array.length.a${at.index}`, args: [a] }, ai.start], tail: true };
          // A tree's (map-tree.ts) put together here: the hash table's by
          // the C runtime (c.ts mergeC).
          const join = isData(res) ? treeJoin(res, funcs[ai.fn].body) : null;
          if (!isData(res) || join !== null) return onThreads({ k: "rt", fn: `par:chunks:${gi}${join !== null ? `:${join}` : ""}`, args: [s.args[0]], host: { t: res, partial: false } }, n.id, "counted");
        }
        funcs.pop();
      }
      const held = arms.find((a) => a.variant === CONS)?.id, kept = held !== undefined && (opts.threads ? onMain.c : onMain.js).has(held);
      const each = (result === "int" || isRecord(result)) && !underBudget && !kept && (opts.host || opts.threads) && !(s.k === "rt" && s.fn === "text.characters") && (foldsShared ??= parallelFolds(code, info)).has(n.id) ? itemFold(st, arms, free, env, f, result) : null;
      if (each) {
        const arr = s.k === "rt" && /^array\.items\.a\d+$/.test(s.fn);
        // In C (C202d), an array's, on the threads, which time it themselves.
        if (opts.threads) { if (arr) return onThreads({ k: "rt", fn: `par:fold:${each.how}`, args: [s.args[0], each.fn, each.nil, ...(each.join ? [each.join] : [])], host: { t: res, partial: true } }, each.arm.id, each.how); }
        else {
        const whole = arr ? s.args[0] : s, lt = arr ? [...arrays.values()][Number(/\d+$/.exec(s.fn)![0])] : st;
        const l = f.locals.push(lt) - 1, xs: SExpr = { k: "local", i: l }, site: SExpr = { k: "num", v: mapSites++ };
        // In a function that may wait, on a page's workers too (C61 c′),
        // and an Int added or kept on the GPU (C42f, gpu-maps.ts): the
        // item's arm, given the rest's Int as the join's identity; a
        // record of Ints's (C42g) given each field's.
        if (waitsIn(f)) awayMaps.push({ site: (site as { v: number }).v, fn: each.arm.id, how: each.how, caps: each.free, params: [each.arm.binds[0], each.arm.results[1]!], ...(each.hows ? { hows: each.hows } : {}) });
        else sharedSites.push({ site: (site as { v: number }).v, at: each.arm.id, how: each.how });
        const shared: SExpr = waitsIn(f)
          ? { k: "world", op: "mapAway", aborts: true, args: [xs, each.fn, { k: "rt", fn: "fuel.get", args: [] }, site, { k: "text", v: each.how }, each.nil, each.join ?? { k: "num", v: 0 }, ...awayOn(each.arm.id)], t: res, suspends: true }
          : { k: "rt", fn: "fold.pure", args: [xs, each.fn, each.nil, { k: "text", v: each.how }, { k: "rt", fn: "fuel.get", args: [] }, site, ...(each.join ? [each.join] : always(each.arm.id).length ? [{ k: "num", v: 0 } as SExpr] : []), ...always(each.arm.id)] };
        return { k: "let", i: l, value: whole, body: { k: "if", cond: { k: "rt", fn: "map.worth", args: [xs, site, ...worthHeld(each.arm.id, waitsIn(f))] }, then: shared, else: inTurn(arr ? { ...s, args: [xs] } : xs), t: res } };
        }
      }
      return inTurn(s);
    }
    function inTurn(s: SExpr): SExpr {
      const st = data, result = res;
      const fused = s.k === "rt" && s.fn === "text.characters" ? characters(st, result, arms, free, env, f) : null;
      if (fused && s.k === "rt") {
        const tl = f.locals.push("text") - 1, t: SExpr = { k: "local", i: tl };
        return { k: "let", i: tl, value: s.args[0], body: { k: "call", fn: fused.fn, args: [t, { k: "rt", fn: "text.size", args: [t] }, fused.start, ...outside], tail } };
      }
      // The same over an array's items (`array of List`'s fold, C30 s2):
      // the items read in place by position, from the last back.
      // Over `array of` a range of Ints (C207d): no array, the items the
      // count itself, from n − 1 down (represent.ts's counted fold).
      const arr0 = s.k === "rt" && /^array\.items\.a\d+$/.test(s.fn) ? s.args[0] : null;
      const range = arr0?.k === "rt" && /^array\.of\.a\d+$/.test(arr0.fn) && arr0.args[0]?.k === "rt" && arr0.args[0].fn === "int.range" ? arr0.args[0].args[0] : null;
      const ci = range && s.k === "rt" ? arrayItems(st, result, arms, free, env, f, [...arrays.values()][Number(/\d+$/.exec(s.fn)![0])], true) : null;
      if (ci && range) {
        const nl = f.locals.push("int") - 1, n: SExpr = { k: "local", i: nl };
        const atLeast0: SExpr = { k: "if", t: "int", cond: { k: "rt", fn: "int.less", args: [n, { k: "int", v: 0n }] }, then: { k: "int", v: 0n }, else: n };
        return { k: "let", i: nl, value: range, body: { k: "call", fn: ci.fn, args: [{ k: "int", v: 0n }, atLeast0, ci.start, ...outside], tail } };
      }
      // Over `zipped` of two arrays (C275, YIN's difference): no array of
      // pairs, item k read from both arrays at k, from the shorter's last
      // back. A copy on a split's side counts too: what it is given are
      // arrays here, and the pairs are of their items whatever it gives.
      const z = s.k === "rt" && /^array\.items\.a\d+$/.test(s.fn) ? s.args[0] : null;
      const zf = z?.k === "call" ? funcs[z.fn] : null;
      const zi = z?.k === "call" && zf && (SPLIT_COPIED_FROM.get(zf.def) ?? originalOf(zf.def)) === ZIPPED && zf.params.length === 2 && zf.params.every(isArray) ? zippedItems(st, result, arms, free, env, f, zf.params as AType[]) : null;
      if (zi && z?.k === "call") {
        const l1 = f.locals.push(zi.arrays[0]) - 1, l2 = f.locals.push(zi.arrays[1]) - 1, nl = f.locals.push("int") - 1;
        const a1: SExpr = { k: "local", i: l1 }, a2: SExpr = { k: "local", i: l2 }, n: SExpr = { k: "local", i: nl };
        const n1: SExpr = { k: "rt", fn: `array.length.a${zi.arrays[0].index}`, args: [a1] }, n2: SExpr = { k: "rt", fn: `array.length.a${zi.arrays[1].index}`, args: [a2] };
        return { k: "let", i: l1, value: z.args[0], body: { k: "let", i: l2, value: z.args[1], body: {
          k: "let", i: nl, value: { k: "if", t: "int", cond: { k: "rt", fn: "int.less", args: [n1, n2] }, then: n1, else: n2 },
          body: { k: "call", fn: zi.fn, args: [a1, a2, n, zi.start, ...outside], tail } } } };
      }
      const ai = s.k === "rt" && /^array\.items\.a\d+$/.test(s.fn) ? arrayItems(st, result, arms, free, env, f, [...arrays.values()][Number(/\d+$/.exec(s.fn)![0])]) : null;
      if (ai && s.k === "rt") {
        const al = f.locals.push(ai.array) - 1, a: SExpr = { k: "local", i: al };
        return { k: "let", i: al, value: s.args[0], body: { k: "call", fn: ai.fn, args: [a, { k: "rt", fn: `array.length.a${ai.array.index}`, args: [a] }, ai.start, ...outside], tail } };
      }
      const sum = result === "int" && !underBudget ? summed(st, arms, free, env, f) : null;
      if (sum !== null) return { k: "call", fn: sum, args: [s, { k: "int", v: 0n }, ...outside], tail };
      // (JavaScript's, where `turned` turns the cells in place; WebAssembly's
      // would make each list twice, C399.)
      const onto = opts.host && isData(result) && !underBudget && !envSet("NO_CONSED") ? consed(st, result, arms, free, env, f) : null;
      if (onto !== null) return { k: "call", fn: onto, args: [s, { k: "new", t: result as DType, c: (result as DType).cases.findIndex((c) => c.variant === NIL), args: [] }, ...outside], tail };
      return { k: "call", fn: loop(st, result, arms, free, env, f), args: [s, { k: "new", t: framesOf(st), c: 0, args: [] }, ...outside], tail };
    }
    const params = [st, ...free.map((b) => f.locals[env.get(b)!])];
    const g: SFunc = { def: id, name: `${f.name}.fold`, params, result, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const gi = funcs.push(g) - 1;
    const captured: SExpr[] = free.map((_, j) => ({ k: "local", i: j + 1 }));
    const genv = new Map(free.map((b, j) => [b, j + 1]));
    const scrut: SExpr = { k: "local", i: 0 };
    // The fold mapped over a container type of st, made once per type:
    // a function of a container and what the fold captured, rebuilding it
    // case by case with each st in it folded (nested.ts, what Coq does
    // for nested inductive types).
    const maps = new Map<string, number>();
    const holds = (t: LType, seen = new Set<string>()): boolean =>
      t === st || (isData(t) && !seen.has(t.key) && (seen.add(t.key), t.cases.some((c) => c.fields.some((x) => holds(x.t, seen)))));
    const mapped = (t: LType, to: LType, v: SExpr, caps: SExpr[]): SExpr => {
      if (t === st) return { k: "call", fn: gi, args: [v, ...caps], tail: false };
      if (!holds(t)) return v;
      if (!isData(t) || !isData(to) || t.cases.length !== to.cases.length) throw new Refused(`folds over data inside ${isData(t) ? t.name : OTHER} (a nested fold)`);
      return { k: "call", fn: mapper(t, to), args: [v, ...caps], tail: false };
    };
    const mapper = (t: DType, to: DType): number => {
      const key = `${t.key}>${to.key}`;
      if (maps.has(key)) return maps.get(key)!;
      const ps = [t, ...params.slice(1)];
      const m: SFunc = { def: id, name: `${f.name}.fold.${t.name}`, params: ps, result: to, locals: [...ps], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
      maps.set(key, funcs.push(m) - 1);
      const x: SExpr = { k: "local", i: 0 }, caps = free.map((_, j): SExpr => ({ k: "local", i: j + 1 }));
      m.body = { k: "case", scrut: x, s: 0, t, result: to, arms: t.cases.map((c, ci): SExpr =>
        ({ k: "new", t: to, c: ci, args: c.fields.map((y, j) => mapped(y.t, to.cases[ci].fields[j].t, { k: "field", rec: x, t, c: ci, i: j }, caps)) })) };
      return maps.get(key)!;
    };
    const bodies = st.cases.map((c, ci): SExpr | null => {
      const a = arms.find((x) => x.variant === c.variant);
      if (!a) return null;
      let inner = new Map(genv);
      const lets: { i: number; value: SExpr }[] = [];
      const bind = (b: Id, t: LType, value: SExpr) => { const i = g.locals.push(t) - 1; inner = new Map(inner).set(b, i); lets.push({ i, value }); };
      a.binds.forEach((b, j) => bind(b, c.fields[j].t, { k: "field", rec: scrut, t: st, c: ci, i: j }));
      // An arm given two folds of the tree's own halves, needing both
      // (C61 e): the two worked out by the runtime, which may run them on
      // other cores (branches-rt.ts bothPure), as a function's two calls
      // of itself are.
      const halves = a.results.flatMap((r, j) => (r && c.fields[j].t === st ? [j] : []));
      if (opts.host && !underBudget && !onMain.js.has(a.id) && halves.length === 2 && a.results.filter((r) => r).length === 2 && (treeFolds ??= parallelTreeFolds(code, info)).get(n.id)?.has(a.id)) {
        const fn = foldValue(gi, fnOf(params, result));
        const half = (j: number): SExpr[] => [{ k: "field", rec: scrut, t: st, c: ci, i: j }, ...captured];
        const on = g.locals.push("i32") - 1;
        lets.push({ i: on, value: { k: "rt", fn: "both.on", args: [] } });
        const [j0, j1] = halves;
        bind(a.results[j0]!, result, { k: "if", cond: local(on), then: { k: "rt", fn: "both.pure", args: [fn, { k: "num", v: params.length }, ...half(j0), ...half(j1), { k: "rt", fn: "fuel.get", args: [] }] }, else: { k: "call", fn: gi, args: half(j0), tail: false }, t: result });
        bind(a.results[j1]!, result, { k: "if", cond: local(on), then: { k: "rt", fn: "both.second", args: [] }, else: { k: "call", fn: gi, args: half(j1), tail: false }, t: result });
        return lets.reduceRight<SExpr>((body, l) => ({ k: "let", i: l.i, value: l.value, body }), expr(a.body, inner, g, true));
      }
      // The same on C's threads (C61e3).
      if (opts.threads && !underBudget && !onMain.c.has(a.id) && halves.length === 2 && a.results.filter((r) => r).length === 2 && (treeFolds ??= parallelTreeFolds(code, info)).get(n.id)?.has(a.id)) {
        const half = (j: number): SExpr[] => [{ k: "field", rec: scrut, t: st, c: ci, i: j }, ...captured];
        const [j0, j1] = halves, x0 = g.locals.push(result) - 1, x1 = g.locals.push(result) - 1;
        inner = new Map(inner).set(a.results[j0]!, x0).set(a.results[j1]!, x1);
        const body = bothOnThreads(g, gi, half(j0), half(j1), result, x0, x1, expr(a.body, inner, g, true), a.id);
        return lets.reduceRight<SExpr>((body, l) => ({ k: "let", i: l.i, value: l.value, body }), body);
      }
      a.results.forEach((r, j) => {
        if (!r) return;
        if (c.fields[j].t !== st) {
          const to = stype(zonk(r));
          if (!to) throw new Refused(`has a fold whose value is ${OTHER}`);
          return bind(r, to, mapped(c.fields[j].t, to, { k: "field", rec: scrut, t: st, c: ci, i: j }, captured));
        }
        const call: Extract<SExpr, { k: "call" }> = { k: "call", fn: gi, args: [{ k: "field", rec: scrut, t: st, c: ci, i: j }, ...captured], tail: false };
        // A result used once is computed where it's used, so an arm that
        // doesn't need it (insert, once it found the place) stops there.
        // Outside a budget nothing can tell; under one, the evaluator's
        // order is kept, so the count is the same.
        // (Not from inside a fold in the arm: that's a function of its own.)
        const uses = refsIn(a.body).filter((x) => x === r).length;
        if (!underBudget && uses <= 1 && refsIn(a.body, false).filter((x) => x === r).length === uses) inlined.set(r, call);
        else bind(r, result, call);
      });
      return lets.reduceRight<SExpr>((body, l) => ({ k: "let", i: l.i, value: l.value, body }), expr(a.body, inner, g, true));
    });
    g.body = { k: "case", scrut, s: 0, t: st, arms: bodies, result };
    // Partial when anything in it fails, the mappers' calls of it included.
    for (let more = true; more;) {
      more = false;
      for (const h of [g, ...[...maps.values()].map((i) => funcs[i])]) if (!h.partial && fails(h.body, funcs)) more = h.partial = true;
    }
    return { k: "call", fn: gi, args: [expr(n.scrutinee, env, f, false), ...outside], tail };
  }
  // The stack of a fold run as a loop: the values on the way down, newest
  // first. A data type of the lowering's own, which the host never sees.
  function framesOf(st: DType): DType {
    const key = `${st.key}.frames`;
    if (datas.has(key)) return datas.get(key)!;
    const d: DType = { key, name: `${st.name}.frames`, def: st.def, cases: [], inner: true };
    d.cases.push({ variant: `${key}.done`, name: "done", fields: [] }, { variant: `${key}.frame`, name: "frame", fields: [{ name: "value", t: st }, { name: "next", t: d }] });
    datas.set(key, d);
    return d;
  }
  // A fold of a list to an Int whose item's arm adds to the rest's result
  // an Int worked out from the item alone, by calls (what reads and
  // compares only stays `summed`'s loop), or keeps the larger or the
  // smaller of the two (`if r < d then d else r`): that Int as a closure
  // of the item, the empty list's arm, and how they go together, for
  // sharing the items out (C42). Null where the arms aren't so.
  // Or a record of Ints, each field the rest's field added to or compared
  // with an Int of the item's (C42d): the item's record, and a function
  // putting two together field by field, which the runtime uses (`with`).
  // A Map of Int values stored as a tree (map-tree.ts): tip, or bin of
  // size, key, value, left and right.
  function treeOfInts(t: LType): t is DType {
    if (!isData(t) || t.cases.length !== 2 || originalOf(t.def) !== MAP_TREE) return false;
    const bin = t.cases.find((c) => c.fields.length === 5);
    return !!bin && bin.fields[2].t === "int" && bin.fields[3].t === t && bin.fields[4].t === t;
  }
  // Two counts in trees put together (C42h): each of b's entries, in
  // order, put into a by the fold's own update at (found in its run's
  // loop `step`), given (c) => c + the entry's count. A function of a and b.
  function treeJoin(t: DType, step: SExpr): number | null {
    const find = (e: SExpr): Extract<SExpr, { k: "call" }> | null => (e.k === "call" && e.args.length === 4 && e.args[0].k === "local" && e.args[0].i === 2 && e.args[3].k === "closure" ? e : kids(e).reduce<Extract<SExpr, { k: "call" }> | null>((x, k) => x ?? find(k), null));
    const upd = find(step);
    if (!upd) return null;
    const ft = (upd.args[3] as Extract<SExpr, { k: "closure" }>).t;
    if (ft.params.length !== 1 || ft.params[0] !== "int" || ft.result !== "int") return null;
    const shape = shapes.push({ t: ft, caps: ["int"] }) - 1;
    const add: SFunc = { def: funcs[upd.fn].def, name: "counts added.λ", params: [ft, "int"], result: "int", locals: [ft, "int", "int"], body: { k: "let", i: 2, value: { k: "cap", t: ft, shape, i: 0 }, body: { k: "rt", fn: "int.add", args: [{ k: "local", i: 1 }, { k: "local", i: 2 }] } }, spends: false, budgeted: false, inner: true };
    const ai = funcs.push(add) - 1;
    closureCode.add(ai);
    const bin = t.cases.findIndex((c) => c.fields.length === 5);
    const j: SFunc = { def: funcs[upd.fn].def, name: "counts added", params: [t, t], result: t, locals: [t, t, t, t, t], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const ji = funcs.push(j) - 1;
    const field = (i: number): SExpr => ({ k: "field", rec: { k: "local", i: 2 }, t, c: bin, i });
    const left: SExpr = { k: "call", fn: ji, args: [{ k: "local", i: 0 }, field(3)], tail: false };
    const put: SExpr = { k: "call", fn: upd.fn, args: [{ k: "local", i: 3 }, field(1), { k: "int", v: 0n }, { k: "closure", t: ft, fn: ai, shape, caps: [field(2)] }], tail: false };
    j.body = { k: "case", scrut: { k: "local", i: 1 }, s: 2, t, result: t, arms: t.cases.map((_, ci): SExpr => (ci === bin
      ? { k: "let", i: 3, value: left, body: { k: "let", i: 4, value: put, body: { k: "call", fn: ji, args: [{ k: "local", i: 4 }, field(4)], tail: true } } }
      : { k: "local", i: 0 })) };
    return ji;
  }
  function itemFold(st: DType, arms: NodeOf<"arm">[], free: Id[], env: Map<Id, number>, f: SFunc, result: LType): { fn: SExpr; nil: SExpr; how: string; join?: SExpr; hows?: ("add" | "max" | "min")[]; arm: NodeOf<"arm">; free: Id[] } | null {
    const ci = st.cases.findIndex((c) => c.variant === CONS), ni = st.cases.findIndex((c) => c.variant === NIL);
    const cons = arms.find((a) => a.variant === CONS), nil = arms.find((a) => a.variant === NIL);
    if (st.cases.length !== 2 || ci < 0 || ni < 0 || !cons || !nil || cons.binds.length !== 2 || !cons.results[1] || cons.results[0]) return null;
    // The empty list's value from around the fold (a binder's), or made of
    // constants and definitions.
    if (refsIn(cons.body).includes(cons.binds[1]) || refsIn(nil.body).some((b) => !env.has(b) && code.nodes[b]?.kind === "binder")) return null;
    const rec = isRecord(result) && result.fields.length > 0 && result.fields.every((x) => x.t === "int") ? result : null;
    if (result !== "int" && !rec) return null;
    const item = st.cases[ci].fields[0].t, ft = fnOf([item], result);
    const caps = free.map((b) => f.locals[env.get(b)!]);
    const shape = shapes.push({ t: ft, caps }) - 1;
    const g: SFunc = { def: cons.id, name: `${f.name}.fold.each`, params: [ft, item], result, locals: [ft, item], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const R = g.locals.push(result) - 1;
    let inner = new Map<Id, number>([[cons.binds[0], 1], [cons.results[1]!, R]]);
    const lets = free.map((b, j) => { const i = g.locals.push(caps[j]) - 1; inner = new Map(inner).set(b, i); return { i, value: { k: "cap", t: ft, shape, i: j } as SExpr }; });
    const fn = funcs.push(g) - 1;
    const has = (e: SExpr): boolean => (e.k === "local" && e.i === R) || kids(e).some(has);
    const zero = (e: SExpr) => e.k === "int" && e.v === 0n;
    const plus = (a: SExpr, b: SExpr): SExpr => (zero(a) ? b : zero(b) ? a : { k: "rt", fn: "int.add", args: [a, b] });
    // The rest's result (an Int), or its field i (a record's).
    const isR = (i: number) => (e: SExpr) => rec ? e.k === "get" && e.i === i && e.rec.k === "local" && e.rec.i === R : e.k === "local" && e.i === R;
    const added = (e: SExpr, isT: (e: SExpr) => boolean): SExpr | null => {
      if (isT(e)) return { k: "int", v: 0n };
      if (e.k === "let" && !has(e.value)) { const b = added(e.body, isT); return b && { ...e, body: b }; }
      if (e.k === "if" && !e.check && !has(e.cond)) { const a = added(e.then, isT), b = added(e.else, isT); return a && b && { ...e, then: a, else: b }; }
      if (e.k === "rt" && e.fn === "int.add" && e.args.length === 2) {
        const [x, y] = e.args;
        if (has(x) && !has(y)) { const d = added(x, isT); return d && plus(d, y); }
        if (has(y) && !has(x)) { const d = added(y, isT); return d && plus(x, d); }
      }
      return null;
    };
    // The larger (or smaller) of the rest's result and an Int d without it,
    // compared by Int less, as d and how.
    const same = (a: SExpr, b: SExpr) => JSON.stringify(a, (_, v) => (typeof v === "bigint" ? `${v}n` : v)) === JSON.stringify(b, (_, v) => (typeof v === "bigint" ? `${v}n` : v));
    const kept = (e: SExpr, isT: (e: SExpr) => boolean): { d: SExpr; how: "max" | "min" } | null => {
      if (e.k === "let" && !has(e.value)) { const b = kept(e.body, isT); return b && { d: { ...e, body: b.d }, how: b.how }; }
      if (e.k !== "if" || e.check || e.cond.k !== "rt" || e.cond.fn !== "int.less" || e.cond.args.length !== 2) return null;
      const [p, q] = e.cond.args, other = isT(p) ? q : isT(q) ? p : null, d = isT(e.then) ? e.else : isT(e.else) ? e.then : null;
      if (!other || !d || has(d) || !same(d, other)) return null;
      // r < d then d is the larger; d < r then r too.
      return { d, how: isT(p) !== isT(e.then) ? "max" : "min" };
    };
    const either = (e: SExpr, isT: (e: SExpr) => boolean): { d: SExpr; how: "add" | "max" | "min" } | null => {
      const k = kept(e, isT);
      if (k) return k;
      const d = added(e, isT);
      return d && { d, how: "add" };
    };
    // Only where the item's Int calls something: reading and comparing is
    // quicker in the loop than any hop.
    const calls = (e: SExpr): boolean => e.k === "call" || e.k === "apply" || kids(e).some(calls);
    const body = expr(cons.body, inner, g, false);
    let d: SExpr | null = null, how = "add", hows: ("add" | "max" | "min")[] = [];
    if (!rec) { const k = either(body, isR(0)); if (k) ({ d, how } = k); }
    else {
      // Steps first (without the rest's), then the record made of fields.
      const wrap: Extract<SExpr, { k: "let" }>[] = [];
      let e = body;
      while (e.k === "let" && !has(e.value)) { wrap.push(e); e = e.body; }
      const each = e.k === "make" && e.t.key === rec.key && e.args.length === rec.fields.length ? e.args.map((x, i) => either(x, isR(i))) : null;
      if (each && each.every((x) => x)) {
        hows = each.map((x) => x!.how);
        d = wrap.reduceRight<SExpr>((body, l) => ({ ...l, body }), { k: "make", t: rec, args: each.map((x) => x!.d) });
        how = "with";
      }
    }
    // Not so: what lowering the arm made stays, unused, as summed's.
    if (!d || has(d) || !calls(d)) { g.body = rec ? { k: "make", t: rec, args: rec.fields.map((): SExpr => ({ k: "int", v: 0n })) } : { k: "int", v: 0n }; return null; }
    g.body = lets.reduceRight<SExpr>((e, l) => ({ k: "let", i: l.i, value: l.value, body: e }), d);
    if (fails(g.body, funcs)) g.partial = true;
    closureCode.add(fn);
    const out = { fn: { k: "closure", t: ft, fn, shape, caps: free.map((b): SExpr => ({ k: "local", i: env.get(b)! })) } as SExpr, nil: expr(nil.body, env, f, false), how, arm: cons, free };
    if (!rec) return out;
    // Two records put together, field by field, as the fold would.
    const jt = fnOf([rec, rec], rec), jshape = shapes.push({ t: jt, caps: [] }) - 1;
    const j: SFunc = { def: nil.id, name: `${f.name}.fold.join`, params: [jt, rec, rec], result: rec, locals: [jt, rec, rec], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const x = (i: number): SExpr => ({ k: "get", rec: { k: "local", i: 1 }, t: rec, i }), y = (i: number): SExpr => ({ k: "get", rec: { k: "local", i: 2 }, t: rec, i });
    j.body = { k: "make", t: rec, args: hows.map((h, i): SExpr => h === "add" ? { k: "rt", fn: "int.add", args: [x(i), y(i)] } : { k: "if", cond: { k: "rt", fn: "int.less", args: [x(i), y(i)] }, then: h === "max" ? y(i) : x(i), else: h === "max" ? x(i) : y(i), t: "int" }) };
    const ji = funcs.push(j) - 1;
    closureCode.add(ji);
    return { ...out, hows, join: { k: "closure", t: jt, fn: ji, shape: jshape, caps: [] } };
  }

  // A fold to an Int whose arms that fold a child each add something to
  // the child's result (count, a length, a sum: `if p(x) then r + 1 else
  // r`), run as one loop that adds as it goes down, with no stack
  // (C137d26). Int addition is exact, so the order of the additions can't
  // change the sum, and what each arm adds is only reading and comparing
  // (`pure` below), which can't fail, stop or act, so nobody can tell the
  // order it was worked out in either. Null where the arms aren't so.
  function summed(st: DType, arms: NodeOf<"arm">[], free: Id[], env: Map<Id, number>, f: SFunc): number | null {
    const caps = free.map((b) => f.locals[env.get(b)!]);
    const params: LType[] = [st, "int", ...caps];
    const g: SFunc = { def: arms[0]?.id ?? st.def, name: `${f.name}.fold.sum`, params, result: "int", locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const R = g.locals.push("int") - 1;
    const has = (e: SExpr): boolean => (e.k === "local" && e.i === R) || kids(e).some(has);
    const zero = (e: SExpr) => e.k === "int" && e.v === 0n;
    const plus = (a: SExpr, b: SExpr): SExpr => (zero(a) ? b : zero(b) ? a : { k: "rt", fn: "int.add", args: [a, b] });
    // e as R plus something without R: that something, or null.
    const added = (e: SExpr): SExpr | null => {
      if (e.k === "local" && e.i === R) return { k: "int", v: 0n };
      if (e.k === "let" && !has(e.value)) { const b = added(e.body); return b && { ...e, body: b }; }
      if (e.k === "if" && !e.check && !has(e.cond)) { const a = added(e.then), b = added(e.else); return a && b && { ...e, then: a, else: b }; }
      if (e.k === "rt" && e.fn === "int.add" && e.args.length === 2) {
        const [x, y] = e.args;
        if (has(x) && !has(y)) { const d = added(x); return d && plus(d, y); }
        if (has(y) && !has(x)) { const d = added(y); return d && plus(x, d); }
      }
      return null;
    };
    const PURE = new Set(["int.add", "int.sub", "int.equal", "int.less", "text.equal", "text.less", "text.length", "text.size"]);
    const pure = (e: SExpr): boolean =>
      (["num", "int", "text", "bool", "local", "let", "field", "tag", "if"].includes(e.k) || (e.k === "rt" && PURE.has(e.fn)) || (e.k === "op" && e.op !== "stop")) && kids(e).every(pure);
    const x: SExpr = { k: "local", i: 0 }, acc: SExpr = { k: "local", i: 1 };
    const capsIn: SExpr[] = free.map((_, j) => ({ k: "local", i: 2 + j }));
    const body = (a: NodeOf<"arm">, ci: number): SExpr => {
      let inner = new Map(free.map((b, j) => [b, 2 + j]));
      const lets: { i: number; value: SExpr }[] = [];
      a.binds.forEach((b, j) => {
        const i = g.locals.push(st.cases[ci].fields[j].t) - 1;
        inner = new Map(inner).set(b, i);
        lets.push({ i, value: { k: "field", rec: x, t: st, c: ci, i: j } });
      });
      const r = a.results.find((y) => y);
      if (r) inner = new Map(inner).set(r, R);
      return lets.reduceRight<SExpr>((e, l) => ({ k: "let", i: l.i, value: l.value, body: e }), expr(a.body, inner, g, false));
    };
    const shaped = shapes.length, at = funcs.push(g) - 1;
    const out: (SExpr | null)[] = [];
    for (const [ci] of st.cases.entries()) {
      const a = arms.find((y) => y.variant === st.cases[ci].variant);
      if (!a) { out.push(null); continue; }
      const j = a.results.findIndex((y) => y);
      const e = body(a, ci);
      if (j < 0) { out.push(has(e) ? null : plus(acc, e)); if (has(e)) break; continue; }
      const d = added(e);
      if (!d || has(d) || !pure(d)) break;
      out.push({ k: "call", fn: at, args: [{ k: "field", rec: x, t: st, c: ci, i: j }, plus(acc, d), ...capsIn], tail: true });
    }
    if (out.length !== st.cases.length) {
      // Not a sum: the loop with its stack instead. What lowering the arms
      // made stays, unused, so g gets a body of its own type.
      g.body = { k: "int", v: 0n };
      if (funcs.length === at + 1) funcs.pop();
      return null;
    }
    g.body = { k: "case", scrut: x, s: 0, t: st, result: "int", arms: out };
    if (fails(g.body, funcs)) g.partial = true;
    return at;
  }
  // A fold to a list whose arms that fold a child each put something in
  // front of the child's result (append's `cons(item, rest and back)`),
  // run as one loop going down, putting each in front of the items so far,
  // with no stack; the arm that folds nothing gives the end, and the items
  // so far are turned round onto it, in place (`turned`, modCons's). The
  // order things are worked out in changes (first item first, the end
  // last), so each is only reading (`pure` below), as summed's. Null where
  // the arms aren't so.
  function consed(st: DType, result: DType, arms: NodeOf<"arm">[], free: Id[], env: Map<Id, number>, f: SFunc): number | null {
    const cons = result.cases.findIndex((c) => c.variant === CONS), nil = result.cases.findIndex((c) => c.variant === NIL);
    if (cons < 0 || nil < 0 || result.cases[cons].fields.length !== 2 || result.cases[cons].fields[1].t !== result) return null;
    const caps = free.map((b) => f.locals[env.get(b)!]);
    const params: LType[] = [st, result, ...caps];
    const g: SFunc = { def: arms[0]?.id ?? st.def, name: `${f.name}.fold.onto`, params, result, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const R = g.locals.push(result) - 1;
    const has = (e: SExpr): boolean => (e.k === "local" && e.i === R) || kids(e).some(has);
    const PURE = new Set(["int.add", "int.sub", "int.equal", "int.less", "text.equal", "text.less", "text.length", "text.size"]);
    const pure = (e: SExpr): boolean =>
      (["num", "int", "text", "bool", "local", "let", "field", "tag", "if", "new"].includes(e.k) || (e.k === "rt" && PURE.has(e.fn)) || (e.k === "op" && e.op !== "stop")) && kids(e).every(pure);
    const acc: SExpr = { k: "local", i: 1 };
    const body = (a: NodeOf<"arm">, ci: number): SExpr => {
      let inner = new Map(free.map((b, j) => [b, 2 + j]));
      const lets: { i: number; value: SExpr }[] = [];
      a.binds.forEach((b, j) => {
        const i = g.locals.push(st.cases[ci].fields[j].t) - 1;
        inner = new Map(inner).set(b, i);
        lets.push({ i, value: { k: "field", rec: { k: "local", i: 0 }, t: st, c: ci, i: j } });
      });
      const r = a.results.find((y) => y);
      if (r) inner = new Map(inner).set(r, R);
      return lets.reduceRight<SExpr>((e, l) => ({ k: "let", i: l.i, value: l.value, body: e }), expr(a.body, inner, g, false));
    };
    // e as cons(d, R) under lets that don't read R: d under those lets.
    const front = (e: SExpr): SExpr | null => {
      if (e.k === "let" && !has(e.value)) { const b = front(e.body); return b && { ...e, body: b }; }
      if (e.k === "new" && e.t.key === result.key && e.c === cons && e.args[1].k === "local" && e.args[1].i === R && !has(e.args[0])) return e.args[0];
      return null;
    };
    // e as a(x, R), where a is a function whose body is a fold made by
    // consed with the end its second input (append): x, and that fold's
    // copy answering the items so far, not turned round onto the end.
    const appended = (e: SExpr): { lets: { i: number; value: SExpr }[]; x: SExpr; fn: number; caps: SExpr[] } | null => {
      if (e.k === "let" && !has(e.value) && pure(e.value)) { const r = appended(e.body); return r && { ...r, lets: [{ i: e.i, value: e.value }, ...r.lets] }; }
      if (e.k !== "call" || e.cps || e.args.length !== 2 || has(e.args[0]) || !pure(e.args[0]) || e.args[1].k !== "local" || e.args[1].i !== R) return null;
      const b = funcs[e.fn]?.body;
      if (b?.k !== "call" || !consedFolds.has(b.fn) || b.args.length !== 3) return null;
      const [x0, n, y] = b.args;
      if (x0.k !== "local" || x0.i !== 0 || n.k !== "new" || y.k !== "local" || y.i !== 1) return null;
      const h = funcs[b.fn];
      if (h.result !== result || h.body.k !== "case") return null;
      const kept = (k: SExpr | null): boolean => !k || (k.k === "call" && k.fn === turned(result) && k.args[1].k === "local" && k.args[1].i === 2) || (k.k === "let" ? kept(k.body) : k.k === "call" && k.fn === b.fn);
      if (!h.body.arms.every(kept)) return null;
      return { lets: [], x: e.args[0], fn: consedRev(b.fn), caps: [y] };
    };
    const at = funcs.push(g) - 1;
    const out: (SExpr | null)[] = [];
    for (const [ci] of st.cases.entries()) {
      const a = arms.find((y) => y.variant === st.cases[ci].variant);
      if (!a) { out.push(null); continue; }
      const j = a.results.findIndex((y) => y);
      const e = body(a, ci);
      if (j < 0) { if (has(e) || !pure(e)) break; out.push({ k: "call", fn: turned(result), tail: true, args: [acc, e] }); continue; }
      const rest = (put: SExpr): SExpr => ({ k: "call", fn: at, args: [{ k: "field", rec: { k: "local", i: 0 }, t: st, c: ci, i: j }, put, ...free.map((_, k): SExpr => ({ k: "local", i: 2 + k }))], tail: true });
      const d = front(e);
      if (d && pure(d)) {
        const di = g.locals.push(typeIn(d, g)) - 1;
        out.push({ k: "let", i: di, value: d, body: rest({ k: "new", t: result, c: cons, args: [{ k: "local", i: di }, acc] }) });
        continue;
      }
      // Or a list appended in front of the child's result (flatten's
      // `append(list, rest flattened)`): its items put in front of the
      // items so far, by append's own loop without its turn at the end.
      const ap = appended(e);
      if (!ap) break;
      const xi = g.locals.push(typeIn(ap.x, g)) - 1;
      out.push(ap.lets.reduceRight<SExpr>((b, l) => ({ k: "let", i: l.i, value: l.value, body: b }), { k: "let", i: xi, value: ap.x, body: rest({ k: "call", fn: ap.fn, tail: false, args: [{ k: "local", i: xi }, acc, ...ap.caps.map(() => acc)] }) }));
    }
    if (out.length !== st.cases.length) {
      // Not so: what lowering the arms made stays, unused.
      g.body = { k: "new", t: result, c: nil, args: [] };
      if (funcs.length === at + 1) funcs.pop();
      return null;
    }
    g.body = { k: "case", scrut: { k: "local", i: 0 }, s: 0, t: st, result, arms: out };
    if (fails(g.body, funcs)) g.partial = true;
    consedFolds.add(at);
    return at;
  }
  const consedFolds = new Set<number>(), consedRevs = new Map<number, number>();
  // A consed fold's copy whose end is the items so far, as they are.
  function consedRev(gi: number): number {
    if (consedRevs.has(gi)) return consedRevs.get(gi)!;
    const g = funcs[gi], h: SFunc = { ...g, name: `${g.name}.rev`, locals: [...g.locals], body: { k: "num", v: 0 } };
    const hi = funcs.push(h) - 1;
    consedRevs.set(gi, hi);
    const rw = (e: SExpr | null): SExpr | null => {
      if (!e) return e;
      if (e.k === "let") return { ...e, body: rw(e.body)! };
      if (e.k === "call" && e.fn === gi) return { ...e, fn: hi };
      return { k: "local", i: 1 };
    };
    if (g.body.k !== "case") throw new Error("consedRev: not a consed fold");
    h.body = { ...g.body, arms: g.body.arms.map(rw) };
    return hi;
  }
  // A fold whose arms each fold at most one child (a list, a chain) as a
  // loop, the evaluator's own order: `down` walks to the end, keeping
  // each value it passes on a stack, and computes the arm that folds
  // nothing; `up` takes the stack back, giving each value's arm the
  // result so far. Both are tail calls, so a list of any length folds in
  // constant stack, as in the evaluator and the JS backend.
  function loop(st: DType, result: LType, arms: NodeOf<"arm">[], free: Id[], env: Map<Id, number>, f: SFunc): number {
    const frames = framesOf(st);
    const caps = free.map((b) => f.locals[env.get(b)!]);
    const mk = (suffix: string, params: LType[]): [SFunc, number] => {
      const g: SFunc = { def: arms[0]?.id ?? st.def, name: `${f.name}.fold.${suffix}`, params, result, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
      return [g, funcs.push(g) - 1];
    };
    const [down, di] = mk("down", [st, frames, ...caps]), [up, ui] = mk("up", [frames, result, ...caps]);
    const capsIn = (at: number): SExpr[] => free.map((_, j) => ({ k: "local", i: at + j }));
    // An arm's body for the value in local v of g, with the result so far
    // in local acc (when it folds a child).
    const arm = (g: SFunc, a: NodeOf<"arm">, ci: number, v: number, acc: number | null): SExpr => {
      let inner = new Map(free.map((b, j) => [b, 2 + j]));
      const lets: { i: number; value: SExpr }[] = [];
      a.binds.forEach((b, j) => {
        const i = g.locals.push(st.cases[ci].fields[j].t) - 1;
        inner = new Map(inner).set(b, i);
        lets.push({ i, value: { k: "field", rec: { k: "local", i: v }, t: st, c: ci, i: j } });
      });
      const r = a.results.find((x) => x);
      if (r && acc !== null) inner = new Map(inner).set(r, acc);
      return lets.reduceRight<SExpr>((body, l) => ({ k: "let", i: l.i, value: l.value, body }), expr(a.body, inner, g, false));
    };
    const armOf = (ci: number) => arms.find((x) => x.variant === st.cases[ci].variant);
    down.body = {
      k: "case", scrut: { k: "local", i: 0 }, s: 0, t: st, result,
      arms: st.cases.map((_, ci): SExpr | null => {
        const a = armOf(ci);
        if (!a) return null;
        const j = a.results.findIndex((x) => x);
        if (j < 0) return { k: "call", fn: ui, args: [{ k: "local", i: 1 }, arm(down, a, ci, 0, null), ...capsIn(2)], tail: true };
        const deeper: SExpr = { k: "field", rec: { k: "local", i: 0 }, t: st, c: ci, i: j };
        return { k: "call", fn: di, args: [deeper, { k: "new", t: frames, c: 1, args: [{ k: "local", i: 0 }, { k: "local", i: 1 }] }, ...capsIn(2)], tail: true };
      }),
    };
    // up: the stack's top value, then its arm with the result so far.
    const v = up.locals.push(st) - 1;
    up.body = {
      k: "case", scrut: { k: "local", i: 0 }, s: 0, t: frames, result,
      arms: [
        { k: "local", i: 1 },
        {
          k: "let", i: v, value: { k: "field", rec: { k: "local", i: 0 }, t: frames, c: 1, i: 0 },
          body: {
            k: "call", fn: ui, tail: true,
            args: [
              { k: "field", rec: { k: "local", i: 0 }, t: frames, c: 1, i: 1 },
              { k: "case", scrut: { k: "local", i: v }, s: v, t: st, result, arms: st.cases.map((_, ci) => { const a = armOf(ci); return a && a.results.some((x) => x) ? arm(up, a, ci, v, 1) : null; }) },
              ...capsIn(2),
            ],
          },
        },
      ],
    };
    if (fails(down.body, funcs) || fails(up.body, funcs)) down.partial = up.partial = true;
    return di;
  }
  // A fold over `characters(t)` whose arms don't use the rest of the list
  // itself: no list, and no stack. Its result is the arm for the end,
  // then each character's arm from the last to the first, the order the
  // loop above takes them; one function, t and the byte position of the
  // characters still to go, a tail call per character. (Fusion: Wadler's
  // deforestation, as the JS backend does with G16.)
  function characters(st: DType, result: LType, arms: NodeOf<"arm">[], free: Id[], env: Map<Id, number>, f: SFunc): { fn: number; start: SExpr } | null {
    const nil = arms.find((a) => !a.results.some((x) => x)), cons = arms.find((a) => a.results.some((x) => x));
    if (!nil || !cons || arms.length !== 2) return null;
    const ci = st.cases.findIndex((c) => c.variant === cons.variant), c = st.cases[ci];
    const head = c.fields.findIndex((x) => x.t !== st), tail = c.fields.findIndex((x) => x.t === st);
    if (head < 0 || tail < 0 || st.cases.length !== 2) return null;
    if (cons.binds[tail] && refsIn(cons.body).includes(cons.binds[tail]!)) return null;
    const caps = free.map((b) => f.locals[env.get(b)!]);
    const params: LType[] = ["text", "i32", result, ...caps];
    const g: SFunc = { def: cons.id, name: `${f.name}.fold.characters`, params, result, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const gi = funcs.push(g) - 1;
    let inner = new Map(free.map((b, j) => [b, 3 + j]));
    const from = g.locals.push("i32") - 1, x = g.locals.push("text") - 1;
    if (cons.binds[head]) inner = new Map(inner).set(cons.binds[head]!, x);
    inner = new Map(inner).set(cons.results[tail]!, 2);
    const t: SExpr = { k: "local", i: 0 }, at: SExpr = { k: "local", i: 1 };
    g.body = {
      k: "if", t: result, cond: { k: "op", op: "not", args: [at] }, then: { k: "local", i: 2 },
      else: {
        k: "let", i: from, value: { k: "rt", fn: "text.before", args: [t, at] },
        body: {
          k: "let", i: x, value: { k: "rt", fn: "text.bytes", args: [t, { k: "local", i: from }, at] },
          body: { k: "call", fn: gi, args: [t, { k: "local", i: from }, expr(cons.body, inner, g, false), ...free.map((_, j): SExpr => ({ k: "local", i: 3 + j }))], tail: true },
        },
      },
    };
    if (fails(g.body, funcs)) g.partial = true;
    // The end's arm, where the fold is (it binds nothing of the list's).
    return { fn: gi, start: expr(nil.body, env, f, false) };
  }
  // A fold over an array's items whose arms are functions, applied at
  // once (`fold xs from d = 1`), where the item's arm is `op(e, r(d′))` or
  // `r(d′)`: r the rest's function, called once, last, with op `and` or
  // `or` (exact in any grouping). The closures are a loop from the first
  // item, the inputs carried along and op's result so far, in the order
  // the closures ran: e, then d′, then the rest (C207f). Hand-written C's
  // loop with an accumulator; no closure made or called per item.
  // Null where the fold isn't so.
  function forwardFold(n: NodeOf<"fold">, inputs: Id[], env: Map<Id, number>, f: SFunc, tail: boolean): SExpr | null {
    const st = stype(zonk(n.scrutinee)), ft = stype(zonk(n.id));
    if (!st || !isData(st) || !ft || !isFn(ft) || st.cases.length !== 2 || n.arms.length !== 2) return null;
    const arms = n.arms.map((a) => code.nodes[a] as NodeOf<"arm">);
    const nil = arms.find((a) => !a.results.some((x) => x)), cons = arms.find((a) => a.results.some((x) => x));
    if (!nil || !cons) return null;
    const c = st.cases.find((x) => x.variant === cons.variant)!;
    const head = c.fields.findIndex((x) => x.t !== st), tl = c.fields.findIndex((x) => x.t === st);
    if (head < 0 || tl < 0) return null;
    const r = cons.results[tl];
    if (!r || (cons.binds[tl] && refsIn(cons.body).includes(cons.binds[tl]!))) return null;
    const nl = code.nodes[nil.body], cl = code.nodes[cons.body];
    if (nl?.kind !== "lambda" || cl?.kind !== "lambda" || nl.params.length !== inputs.length || cl.params.length !== inputs.length) return null;
    // The item's arm: op(e, r(d′)) or r(d′).
    const callOf = (id: Id) => { const x = code.nodes[id]; return isCall(x) && x.args && code.nodes[x.fn]?.kind === "ref" ? x as Extract<typeof x, { args: Id[] }> : null; };
    const target = (x: { fn: Id }) => (code.nodes[x.fn] as NodeOf<"ref">).target;
    let op: "and" | "or" | null = null, e: Id | null = null, rest = callOf(cl.body);
    if (rest && (target(rest) === S.and || target(rest) === S.or) && rest.args.length === 2) {
      op = target(rest) === S.and ? "and" : "or";
      e = rest.args[0];
      rest = callOf(rest.args[1]);
    }
    if (!rest || target(rest) !== r || rest.args.length !== inputs.length) return null;
    if (refsIn(cl.body).filter((x) => x === r).length !== 1) return null;
    const s0 = expr(n.scrutinee, env, f, false);
    if (s0.k !== "rt" || !/^array\.items\.a\d+$/.test(s0.fn)) return null;
    const array = [...arrays.values()][Number(/\d+$/.exec(s0.fn)![0])];
    const free = [...new Set(arms.flatMap((a) => refsIn(a.body)))].filter((b) => env.has(b));
    const caps = free.map((b) => f.locals[env.get(b)!]);
    const ins = cl.params.map((p) => stype(zonk(p)));
    if (ins.some((t) => !t)) return null;
    if (ft.several || ft.chooses || ft.waits) return null;
    const result = ft.result;
    // g(array, k, n, inputs…, so far, captured…)
    const params: LType[] = [array, "int", "int", ...(ins as LType[]), "i32", ...caps];
    const g: SFunc = { def: cons.id, name: `${f.name}.fold.forward`, params, result, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const gi = funcs.push(g) - 1;
    const m = inputs.length, sofar: SExpr = { k: "local", i: 3 + m };
    const capsIn = free.map((_, j): SExpr => ({ k: "local", i: 4 + m + j }));
    const base = new Map(free.map((b, j) => [b, 4 + m + j]));
    const withOp = (x: SExpr): SExpr => (op ? { k: "op", op, args: [sofar, x] } : x);
    // The end: the empty list's function of the inputs.
    let atEnd = new Map(base);
    nl.params.forEach((p, j) => { atEnd = new Map(atEnd).set(p, 3 + j); });
    // An item: e and d′ of it and the inputs, then on.
    let inner = new Map(base);
    cl.params.forEach((p, j) => { inner = new Map(inner).set(p, 3 + j); });
    const k = g.locals.push("int") - 1, x = g.locals.push(c.fields[head].t) - 1;
    if (cons.binds[head]) inner = new Map(inner).set(cons.binds[head]!, x);
    const ev = op ? g.locals.push("i32") - 1 : -1;
    const nexts = rest.args.map((a) => ({ i: g.locals.push(ins[rest!.args.indexOf(a)]!) - 1, a }));
    let step: SExpr = { k: "call", fn: gi, args: [{ k: "local", i: 0 }, { k: "local", i: k }, { k: "local", i: 2 }, ...nexts.map((y): SExpr => ({ k: "local", i: y.i })), op ? { k: "op", op, args: [sofar, { k: "local", i: ev }] } : sofar, ...capsIn], tail: true };
    for (const y of [...nexts].reverse()) step = { k: "let", i: y.i, value: expr(y.a, inner, g, false), body: step };
    if (op) step = { k: "let", i: ev, value: expr(e!, inner, g, false), body: step };
    step = { k: "let", i: x, value: { k: "rt", fn: `array.get.a${array.index}`, args: [{ k: "local", i: 0 }, { k: "local", i: 1 }] }, body: { k: "let", i: k, value: { k: "rt", fn: "int.add", args: [{ k: "local", i: 1 }, { k: "int", v: 1n }] }, body: step } };
    g.body = { k: "if", t: result, cond: { k: "rt", fn: "int.equal", args: [{ k: "local", i: 1 }, { k: "local", i: 2 }] }, then: withOp(expr(nl.body, atEnd, g, !op)), else: step };
    if (fails(g.body, funcs)) g.partial = true;
    // Called: the array, 0, its length, the inputs, op's identity.
    const al = f.locals.push(array) - 1, a: SExpr = { k: "local", i: al };
    return { k: "let", i: al, value: s0.args[0], body: { k: "call", fn: gi, args: [a, { k: "int", v: 0n }, { k: "rt", fn: `array.length.a${array.index}`, args: [a] }, ...inputs.map((y) => expr(y, env, f, false)), { k: "bool", v: op !== "or" }, ...free.map((b): SExpr => ({ k: "local", i: env.get(b)! }))], tail } };
  }
  // A fold over a List held as an array in a shader (G15a2): as
  // arrayItems, a loop over the items by position from the last back, the
  // folded rest so far carried, so the result is the fold's in its order.
  // In the shader's own arithmetic (32-bit Ints); each position read is inside.
  function shaderFold(n: NodeOf<"fold">, id: Id, array: AType, env: Map<Id, number>, f: SFunc, tail: boolean): SExpr {
    const result = stype(zonk(id));
    if (!result) throw new Refused(`has a fold whose value is ${OTHER}`);
    const arms = n.arms.map((a) => code.nodes[a] as NodeOf<"arm">);
    const nil = arms.find((a) => a.variant === NIL), cons = arms.find((a) => a.variant === CONS);
    if (!nil || !cons || arms.length !== 2) throw new Refused("folds over a list without one arm for nil and one for cons");
    if (cons.binds[1] && refsIn(cons.body).includes(cons.binds[1]!)) throw new Refused("folds over a list reading the rest of it as a list (a shader holds a list as an array)");
    const free = [...new Set(arms.flatMap((a) => refsIn(a.body)))].filter((b) => env.has(b));
    const caps = free.map((b) => f.locals[env.get(b)!]);
    // The items that reach a place (G15b2, LIGHTS.md): a fold over within
    // reach's items, made one with a test of each (fuse-steps.ts), may
    // read only those filed in here's cell of a grid of the items by place
    // (gpu-draws.ts builds it), in order; every item where there is none.
    const grid = reachGrid(cons, env, array);
    const params: LType[] = [array, ...(grid ? ["int32" as LType] : []), "int32", result, ...caps];
    const at = grid ? 1 : 0, left0 = 1 + at, acc = 2 + at, from = 3 + at;
    const g: SFunc = { def: cons.id, name: `${f.name}.fold.items`, params, result, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const gi = funcs.push(g) - 1;
    let inner = new Map(free.map((b, j) => [b, from + j]));
    const k = g.locals.push("int32") - 1, x = g.locals.push(array.item) - 1;
    if (cons.binds[0]) inner = new Map(inner).set(cons.binds[0]!, x);
    if (cons.results[1]) inner = new Map(inner).set(cons.results[1]!, acc);
    const a: SExpr = { k: "local", i: 0 }, left: SExpr = { k: "local", i: left0 }, cell: SExpr = { k: "local", i: 1 };
    const position: SExpr = grid ? { k: "rt", fn: `array.cellItem.a${array.index}`, args: [a, cell, { k: "local", i: k }] } : { k: "local", i: k };
    g.body = {
      k: "if", t: result, cond: { k: "op", op: "ieq", args: [left, { k: "int", v: 0n }] }, then: { k: "local", i: acc },
      else: {
        // At least one item left here, so one fewer can't trip.
        k: "let", i: k, value: { k: "op", op: "isub", args: [left, { k: "int", v: 1n }], small: true },
        body: {
          k: "let", i: x, value: { k: "rt", fn: `array.get.a${array.index}`, args: [a, position] },
          body: { k: "call", fn: gi, args: [a, ...(grid ? [cell] : []), { k: "local", i: k }, expr(cons.body, inner, g, false), ...free.map((_, j): SExpr => ({ k: "local", i: from + j }))], tail: true },
        },
      },
    };
    if (fails(g.body, funcs)) g.partial = true;
    const al = f.locals.push(array) - 1, xs: SExpr = { k: "local", i: al };
    const start = (count: SExpr, c?: SExpr): SExpr => ({ k: "call", fn: gi, args: [xs, ...(c ? [c] : []), count, expr(nil.body, env, f, false), ...free.map((b): SExpr => ({ k: "local", i: env.get(b)! }))], tail });
    let body: SExpr;
    if (grid) {
      const cl = f.locals.push("int32") - 1, c: SExpr = { k: "local", i: cl };
      body = { k: "let", i: cl, value: { k: "rt", fn: `array.cell.a${array.index}`, args: [xs, { k: "int", v: BigInt(grid.place) }, { k: "int", v: BigInt(grid.reach) }, ...grid.here(f)] }, body: start({ k: "rt", fn: `array.cellCount.a${array.index}`, args: [xs, c] }, c) };
    } else body = start({ k: "rt", fn: `array.length.a${array.index}`, args: [xs] });
    return { k: "let", i: al, value: expr(n.scrutinee, env, f, false), body };
  }
  // A cons arm testing each item with `reaches(item, place, reach, here)`
  // (fuse-steps.ts guarded) whose place is one Float64 or a record of two
  // and whose place and reach are functions of the item alone: the
  // functions of an item giving its place and its reach, and here's
  // leaves; else null, and the fold reads every item.
  function reachGrid(cons: NodeOf<"arm">, env: Map<Id, number>, array: AType): { place: number; reach: number; here: (f: SFunc) => SExpr[] } | null {
    const m = code.nodes[cons.body];
    if (!REACHES || m?.kind !== "match") return null;
    const c = code.nodes[m.scrutinee];
    if (!isCall(c) || c.args.length !== 4) return null;
    const fn = code.nodes[c.fn];
    if (fn?.kind !== "ref" || fn.target !== REACHES) return null;
    // Held to every item (G15b2b), by the within reach call as written.
    if (opts.everyItem?.has(writtenAt(c.id))) return null;
    const [, place, reach, here] = c.args;
    const ht = stype(zonk(here));
    const dims = ht === "f64" ? 1 : ht && isRecord(ht) && ht.fields.length === 2 && ht.fields.every((x) => x.t === "f64") ? 2 : 0;
    if (!dims || !env.has((code.nodes[here] as { target?: Id }).target ?? "") && code.nodes[here]?.kind !== "lit") return null;
    // Each as a function of the item: the function given, applied to it.
    const of = (g: Id, which: string, res: LType): number | null => {
      const t = stype(zonk(g));
      if (!t || !isFn(t)) return null;
      const h: SFunc = { def: which === "place" ? c.id : g, name: `reach grid ${which}`, params: [array.item], result: res, locals: [array.item], body: { k: "num", v: 0 }, spends: false, budgeted: false };
      try { h.body = { k: "apply", fn: expr(g, new Map(), h, false), t, args: [{ k: "local", i: 0 }], tail: false, tmp: h.locals.push(t) - 1 }; }
      catch (e) { if (e instanceof Refused) return null; throw e; }
      return funcs.push(h) - 1;
    };
    const p = of(place, "place", ht as LType), r = of(reach, "reach", "f64");
    if (p === null || r === null) return null;
    return { place: p, reach: r, here: (f) => { const e = expr(here, env, f, false); return dims === 1 ? [e] : [0, 1].map((i): SExpr => ({ k: "get", rec: e, t: ht as RType, i })); } };
  }
  // A fold over `items of array(a)` whose arms don't use the rest of the
  // list itself, as `characters` above: no list and no stack, the items
  // read from the array by position, the last first. One function: the
  // array, how many items are still to go, the result so far.
  function arrayItems(st: DType, result: LType, arms: NodeOf<"arm">[], free: Id[], env: Map<Id, number>, f: SFunc, array: AType, counted = false): { fn: number; start: SExpr; array: AType } | null {
    const nil = arms.find((a) => !a.results.some((x) => x)), cons = arms.find((a) => a.results.some((x) => x));
    if (!nil || !cons || arms.length !== 2 || st.cases.length !== 2) return null;
    const c = st.cases.find((x) => x.variant === cons.variant)!;
    const head = c.fields.findIndex((x) => x.t !== st), tail = c.fields.findIndex((x) => x.t === st);
    if (head < 0 || tail < 0) return null;
    if (cons.binds[tail] && refsIn(cons.body).includes(cons.binds[tail]!)) return null;
    const caps = free.map((b) => f.locals[env.get(b)!]);
    // Counted: the first input is unused, the item at k being k.
    const params: LType[] = [counted ? "int" : array, "int", result, ...caps];
    const g: SFunc = { def: cons.id, name: `${f.name}.fold.items`, params, result, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const gi = funcs.push(g) - 1;
    let inner = new Map(free.map((b, j) => [b, 3 + j]));
    const k = g.locals.push("int") - 1, x = g.locals.push(c.fields[head].t) - 1;
    if (cons.binds[head]) inner = new Map(inner).set(cons.binds[head]!, x);
    inner = new Map(inner).set(cons.results[tail]!, 2);
    const a: SExpr = { k: "local", i: 0 }, left: SExpr = { k: "local", i: 1 };
    g.body = {
      k: "if", t: result, cond: { k: "rt", fn: "int.equal", args: [left, { k: "int", v: 0n }] }, then: { k: "local", i: 2 },
      else: {
        k: "let", i: k, value: { k: "rt", fn: "int.sub", args: [left, { k: "int", v: 1n }] },
        body: {
          k: "let", i: x, value: counted ? { k: "local", i: k } : { k: "rt", fn: `array.get.a${array.index}`, args: [a, { k: "local", i: k }] },
          body: { k: "call", fn: gi, args: [a, { k: "local", i: k }, expr(cons.body, inner, g, false), ...free.map((_, j): SExpr => ({ k: "local", i: 3 + j }))], tail: true },
        },
      },
    };
    if (fails(g.body, funcs)) g.partial = true;
    const start = expr(nil.body, env, f, false);
    if (opts.host && !counted) restAsView((g.body as Extract<SExpr, { k: "if" }>).else, start, array, k, x);
    return { fn: gi, start, array };
  }
  // A fold over zipped(a, b) of two arrays read in place (C275): as
  // arrayItems, the item at k the pair of a's and b's items at k. Only
  // where the arm reads the item as it is, the pair its head field holds.
  function zippedItems(st: DType, result: LType, arms: NodeOf<"arm">[], free: Id[], env: Map<Id, number>, f: SFunc, arrays: AType[]): { fn: number; start: SExpr; arrays: AType[] } | null {
    const nil = arms.find((a) => !a.results.some((x) => x)), cons = arms.find((a) => a.results.some((x) => x));
    if (!nil || !cons || arms.length !== 2 || st.cases.length !== 2) return null;
    const c = st.cases.find((x) => x.variant === cons.variant)!;
    const head = c.fields.findIndex((x) => x.t !== st), tail = c.fields.findIndex((x) => x.t === st);
    if (head < 0 || tail < 0) return null;
    const pair = c.fields[head].t;
    if (!isRecord(pair) || pair.fields.length !== 2 || pair.fields[0].t !== arrays[0].item || pair.fields[1].t !== arrays[1].item) return null;
    if (cons.binds[tail] && refsIn(cons.body).includes(cons.binds[tail]!)) return null;
    const caps = free.map((b) => f.locals[env.get(b)!]);
    const params: LType[] = [arrays[0], arrays[1], "int", result, ...caps];
    const g: SFunc = { def: cons.id, name: `${f.name}.fold.zipped`, params, result, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const gi = funcs.push(g) - 1;
    let inner = new Map(free.map((b, j) => [b, 4 + j]));
    const k = g.locals.push("int") - 1, x = g.locals.push(pair) - 1;
    if (cons.binds[head]) inner = new Map(inner).set(cons.binds[head]!, x);
    inner = new Map(inner).set(cons.results[tail]!, 3);
    const a1: SExpr = { k: "local", i: 0 }, a2: SExpr = { k: "local", i: 1 }, left: SExpr = { k: "local", i: 2 }, at: SExpr = { k: "local", i: k };
    g.body = {
      k: "if", t: result, cond: { k: "rt", fn: "int.equal", args: [left, { k: "int", v: 0n }] }, then: { k: "local", i: 3 },
      else: {
        k: "let", i: k, value: { k: "rt", fn: "int.sub", args: [left, { k: "int", v: 1n }] },
        body: {
          k: "let", i: x, value: { k: "make", t: pair, args: [{ k: "rt", fn: `array.get.a${arrays[0].index}`, args: [a1, at] }, { k: "rt", fn: `array.get.a${arrays[1].index}`, args: [a2, at] }] },
          body: { k: "call", fn: gi, args: [a1, a2, at, expr(cons.body, inner, g, false), ...free.map((_, j): SExpr => ({ k: "local", i: 4 + j }))], tail: true },
        },
      },
    };
    if (fails(g.body, funcs)) g.partial = true;
    return { fn: gi, start: expr(nil.body, env, f, false), arrays };
  }
  // `array of List`'s own fold hands each arm the rest of the array as it
  // goes, pushing each item onto what it had: a new array per fold,
  // though the rest after item k is the array's own items from k. Where
  // the result so far is a record whose field j starts as an empty array
  // and becomes push front(that field, the item) at each item, field j is
  // made a view of the array from k instead (C30 s2b; core-rt.ts
  // array.from), on the core IR's JavaScript, whose arrays are views.
  // chapters: 707 to 531 ms.
  function restAsView(step: SExpr, start: SExpr, array: AType, k: number, x: number) {
    const push = `array.pushFront.a${array.index}`;
    if (start.k !== "make") return;
    // The step: the lets of the item and k, then the call with the new result.
    let e: SExpr = step;
    while (e.k === "let") e = e.body;
    if (e.k !== "call") return;
    let r = e.args[2];
    const lets = new Map<number, SExpr>();
    while (r.k === "let") { lets.set(r.i, r.value); r = r.body; }
    if (r.k !== "make" || r.t !== start.t) return;
    const acc = (s: SExpr) => s.k === "local" && (s.i === 2 || (lets.get(s.i)?.k === "local" && (lets.get(s.i) as { i: number }).i === 2));
    r.args.forEach((a, j) => {
      const s = start.args[j];
      if (s?.k !== "rt" || s.fn !== `array.empty.a${array.index}` || a.k !== "rt" || a.fn !== push) return;
      const [rest, item] = a.args, read = rest.k === "local" ? lets.get(rest.i) : undefined;
      if (item.k !== "local" || item.i !== x || read?.k !== "get" || read.i !== j || !acc(read.rec)) return;
      r.args[j] = { k: "rt", fn: `array.from.a${array.index}`, args: [{ k: "local", i: 0 }, { k: "local", i: k }] };
    });
  }
  // What p's type variables stand for, where c is p at known types.
  function bindVars(p: Type, c: Type, types: At) {
    if (p.t === "var") { if (c.t !== "var" && !types.has(p.v)) types.set(p.v, c); }
    else if (p.t === "con" && c.t === "con") p.args.forEach((a, j) => c.args[j] && bindVars(a, c.args[j], types));
    else if (p.t === "fn" && c.t === "fn") { p.params.forEach((a, j) => c.params[j] && bindVars(a, c.params[j], types)); bindVars(p.ret, c.ret, types); bindRow(p.eff, c.eff, types); }
  }
  // p's row variable stands for the effects c has beyond p's own.
  // Only the types effects take in p's rows (Send a, L421), from c's.
  function bindEffectTypes(p: Type, c: Type, types: At) {
    if (p.t === "con" && c.t === "con") p.args.forEach((a, j) => c.args[j] && bindEffectTypes(a, c.args[j], types));
    else if (p.t === "fn" && c.t === "fn") {
      p.params.forEach((a, j) => c.params[j] && bindEffectTypes(a, c.params[j], types));
      bindEffectTypes(p.ret, c.ret, types);
      const r = info.subst.resolveRow(p.eff), cr = info.subst.resolveRow(c.eff);
      for (const e of r.effs) r.args?.[e]?.forEach((a, j) => { const x = cr.args?.[e]?.[j]; if (x) bindVars(a, x, types); });
    }
  }
  // The effects the inputs' rows of fn type p name (each filtered from
  // what its rest is bound to) that the callee's own row at the call, c,
  // also has: added to the rest p's own row is bound to.
  function restoreNamed(p: Extract<Type, { t: "fn" }>, c: Extract<Type, { t: "fn" }>, types: At) {
    const own = info.subst.resolveRow(p.eff);
    if (own.tail === null) return;
    const bound = types.get(own.tail) as Row | undefined;
    if (!bound || !("effs" in bound)) return;
    const named = new Set<Id>();
    const walk = (t: Type) => { if (t.t === "fn") { const r = info.subst.resolveRow(t.eff); if (r.tail === own.tail) r.effs.forEach((e) => named.add(e)); t.params.forEach(walk); walk(t.ret); } else if (t.t === "con") t.args.forEach(walk); };
    p.params.forEach(walk);
    const here = info.subst.resolveRow(c.eff).effs;
    const extra = here.filter((e) => named.has(e) && !bound.effs.includes(e) && !own.effs.includes(e));
    if (extra.length) types.set(own.tail, { ...bound, effs: [...bound.effs, ...extra] });
  }
  // An effect's own types (Send a, L421) bound as a type's are.
  function bindRow(p: Row, c: Row, types: At) {
    const r = info.subst.resolveRow(p);
    const cr = info.subst.resolveRow(c);
    for (const e of r.effs) r.args?.[e]?.forEach((a, j) => { const x = cr.args?.[e]?.[j]; if (x) bindVars(a, x, types); });
    if (r.tail === null || types.has(r.tail)) return;
    const effs = cr.effs.filter((e) => !r.effs.includes(e));
    const args = effs.filter((e) => cr.args?.[e]).map((e) => [e, cr.args![e]] as const);
    if (effs.length) types.set(r.tail, { effs, tail: null, ...(args.length ? { args: Object.fromEntries(args) } : {}) });
  }
  // The binders a piece of the program refers to (inside its folds too, or not).
  function refsIn(id: Id, folds = true): Id[] {
    const n = code.nodes[id], all = (ids: Id[]) => ids.flatMap((x) => refsIn(x, folds));
    switch (n?.kind) {
      case "ref": return [n.target];
      case "call": return isUse(n) ? all([...Object.values(n.given), bodyOf(n)]) : all([n.fn, ...n.args]);
      case "lambda": case "arm": return all([n.body]);
      case "match": return all([n.scrutinee, ...n.arms, ...(n.otherwise ? [n.otherwise] : [])]);
      case "fold": return all(folds ? [n.scrutinee, ...n.arms] : [n.scrutinee]);
      default: return [];
    }
  }

  // A value of `variant` at type t, from its fields' values.
  // with state(initial, action) with its state in a cell (I583b): a
  // record of the state, a frame of State's two cases reading and writing
  // it pushed while the action runs, then (value, state). An action with
  // choices of its own going out past it keeps a state per choice on the
  // evaluator (its rests are given the state they were made with), which
  // a cell doesn't: refused as before.
  function stateCell(n: Call, id: Id, env: Map<Id, number>, f: SFunc): SExpr {
    const at = zonk(n.args[1]);
    // The action's row is the search's around it where with state is inside
    // one (unified), so what the action written in place does decides: its
    // own choices going out past it aren't a cell's (I583c), and with none
    // its body runs in place, a value of one answer (I828).
    const lam = code.nodes[n.args[1]], inPlace = lam?.kind === "lambda" && !lam.params.length ? lam : null;
    const own = inPlace ? ownEffects(code, info, inPlace.body) : null;
    if (at.t !== "fn" || (own ? own.has(CHOICE) : info.subst.resolveRow(at.eff).effs.includes(CHOICE))) throw new Refused(`handles ${nm(STATE)} around several answers (not lowered yet, I583)`);
    const st = stype(zonk(n.args[0])), unit = stype({ t: "con", id: UNIT, args: [] }), ft = stype(at);
    if (!st || !unit || !ft || !isFn(ft)) throw new Refused(`holds ${nm(STATE)} of ${whyNot(zonk(n.args[0]))} in a cell`);
    const key = `state cell.${keyOf(st)}`;
    if (!records.has(key)) records.set(key, { key, name: "StateCell", def: key as Id, variant: key as Id, fields: [{ name: "state", t: st }], mutable: true });
    const cell = records.get(key)!;
    if (stateHere) {
      const before = f.locals.push(cell) - 1, vt = ft.several ? ft.answer! : ft.result, v = f.locals.push(vt) - 1, swap = (x: SExpr, t: LType): SExpr => ({ k: "rt", fn: "state.swap", args: [x], host: { t, partial: false } });
      const pt = stype(zonk(id));
      if (!pt) throw new Refused(`gives ${whyNot(zonk(id))}`);
      const action: SExpr = inPlace ? expr(inPlace.body, env, f, false) : { k: "apply", fn: expr(n.args[1], env, f, false), t: ft, args: [], tail: false, tmp: f.locals.push(ft) - 1 };
      return { k: "let", i: before, value: swap({ k: "make", t: cell, args: [expr(n.args[0], env, f, false)] }, cell), body: { k: "released", t: pt,
        body: { k: "let", i: v, value: action, body: build(PAIR_V, zonk(id), [{ k: "local", i: v }, { k: "rt", fn: "state.get", args: [], host: { t: st, partial: false } }]) },
        release: { k: "let", i: f.locals.push(cell) - 1, value: swap({ k: "local", i: before }, cell), body: { k: "num", v: 0 } } } };
    }
    const c = f.locals.push(cell) - 1;
    const getT = fnOf([], st), putT = fnOf([st], unit);
    // A function of the same type elsewhere may give several answers (the
    // search's own `() -> Int`), and then get and put are written as one:
    // given the rest, they hand it their one answer (I583c).
    const answer = (t: FType, v: SExpr, g: SFunc): SExpr => {
      if (!t.several) return v;
      const kt = t.params[t.params.length - 1] as FType;
      return { k: "apply", fn: { k: "local", i: t.params.length }, t: kt, args: [v], tail: true, tmp: g.locals.push(kt) - 1 };
    };
    const get = madeClosure(getT, [{ k: "local", i: c }], [cell], "with state.get", f.def, getT.params, getT.result, true, (cap, g) => answer(getT, { k: "get", rec: cap(0), t: cell, i: 0 }, g));
    const put = madeClosure(putT, [{ k: "local", i: c }], [cell], "with state.put", f.def, putT.params, putT.result, true, (cap, g) => ({ k: "set", rec: cap(0), t: cell, i: 0, value: { k: "local", i: 1 }, then: answer(putT, { k: "zero", t: unit }, g) }));
    const body = inPlace && ft.several && tailOwn.has(STATE) ? inPlace.body : null, bt = body === null ? null : stype(zonk(body));
    if (body !== null && !bt) throw new Refused(`holds ${nm(STATE)}'s action of ${whyNot(zonk(body))} in a cell`);
    const vt = bt ?? (ft.several ? ft.answer! : ft.result), v = f.locals.push(vt) - 1;
    const action = body === null ? expr(n.args[1], env, f, false) : expr(body, env, f, false);
    // As handleOps lowers a handler of cases answering at once: its frame
    // pushed, the action run and the frame popped however it ends (C's,
    // WebAssembly's), or the runtime's handleOps (JavaScript's).
    const held: SExpr = tailOwn.has(STATE) ? { k: "let", i: f.locals.push("i32") - 1, value: { k: "rt", fn: `hpush:${STATE}`, args: [get, put], host: { t: "i32", partial: false } },
      body: { k: "released", body: body !== null ? action : { k: "apply", fn: action, t: ft, args: [], tail: false, tmp: f.locals.push(ft) - 1 }, release: stackOp("hpop", STATE), t: vt, st: f.locals.push("i32") - 1, outside: [stackOp("hrest", STATE), stackOp("hgive", STATE)], ...(wasmish ? { lifts: STATE } : {}) } }
      : { k: "rt", fn: `handleOps:${STATE}${vt === "i32" ? ":bool" : ""}`, args: [action, get, put], host: { t: vt, partial: true } };
    const t = zonk(id);
    return { k: "let", i: c, value: { k: "make", t: cell, args: [expr(n.args[0], env, f, false)] },
      body: { k: "let", i: v, value: held, body: build(PAIR_V, t, [{ k: "local", i: v }, { k: "get", rec: { k: "local", i: c }, t: cell, i: 0 }]) } };
  }
  function build(variant: Id, t: Type, args: SExpr[]): SExpr {
    const r = stype(t);
    if (r && isData(r)) {
      const c = r.cases.findIndex((x) => x.variant === variant);
      if (c >= 0) return { k: "new", t: r, c, args };
    }
    if (r && isRecord(r) && r.variant === variant) return { k: "make", t: r, args };
    throw new Refused(`builds ${nm(variant)}, which isn't ${opts.data ? "data" : "a record"} of Float64s and Bools`);
  }

  // Whether a call of first is first(() => with fuel(…), …), a budget.
  function isBudget(n: Call): boolean {
    const a = n.args[0] ? code.nodes[n.args[0]] : undefined;
    const body = a?.kind === "lambda" && !a.params.length ? code.nodes[a.body] : null;
    return (code.nodes[n.fn] as NodeOf<"ref">).target === S.first && isCall(body) && code.nodes[body.fn]?.kind === "ref" && (code.nodes[body.fn] as NodeOf<"ref">).target === S.fuel;
  }
  // first, optional, all and count of a search written in place: the
  // search, lowered with `one of` where it chooses, and what the handler
  // makes of its answers. Once everything it calls is lowered, the pass
  // below (several) makes it code.
  // first with a fallback, or count, in a shader: the search's flag, kept
  // by the printer (`shader` above).
  function flagged(n: Call, id: Id, env: Map<Id, number>, f: SFunc): SExpr {
    const target = (code.nodes[n.fn] as NodeOf<"ref">).target;
    const thunk = (x: Id | undefined) => { const l = x && code.nodes[x]; return l && l.kind === "lambda" && !l.params.length ? l.body : null; };
    const search = thunk(n.args[0]), dflt = target === S.first ? thunk(n.args[1]) : null;
    if (!search || (target === S.first && !dflt)) throw new Refused(`uses ${nm(target)} on a search that isn't written in place (as () => …)`);
    const t = stype(zonk(id)), bt = stype(zonk(search));
    if (!t || !bt) throw new Refused(`searches for ${whyNot(zonk(t ? search : id))}`);
    const res = f.locals.push(bt) - 1, was = trying, wasIn = searchIn;
    trying = !opts.shader;
    searchIn = f;
    let body: SExpr;
    try { body = expr(search, env, f, false); } finally { trying = was; searchIn = wasIn; }
    // One operation whose only way to no answer is asked first (`divided
    // or`): an `if`, with no flag to keep.
    const plain = target === S.first && opts.shader ? orElse(body, () => expr(dflt!, env, f, false)) : null;
    if (plain) return plain;
    return target === S.first
      ? { k: "attempt", body, res, ok: { k: "local", i: res }, otherwise: expr(dflt!, env, f, false), t }
      : { k: "attempt", body, res, ok: countOf(t, 1), otherwise: countOf(t, 0), t };
  }
  // A count, an Int since L151 (or a Float64 where a count was one):
  // a whole number of the count's type.
  const countOf = (t: LType, n: number): SExpr => (t === "int" || t === "int32" ? { k: "int", v: BigInt(n) } : { k: "num", v: n });
  const countPlusOne = (t: LType, x: SExpr): SExpr => t === "int" ? { k: "rt", fn: "int.add", args: [x, countOf(t, 1)] }
    : t === "int32" ? { k: "op", op: "iadd", args: [x, countOf(t, 1)] } : { k: "op", op: "add", args: [x, countOf(t, 1)] };
  // How many searches' bodies each function is lowering now.
  const searching = new Map<SFunc, number>();
  // Solves that are a first's whole search, with nothing after them that
  // chooses: only their first answer is ever taken (C195).
  const firstOnly = new Set<Id>();
  // The use x is, or the one a let (a lambda called at once) is given,
  // where nothing else there chooses.
  const soleSolve = (x: Id): Id | null => {
    const m = code.nodes[x];
    if (m && isUse(m)) return m.body !== undefined && !mayChoose(m.body) ? x : null;
    if (!m || !isCall(m) || code.nodes[m.fn]?.kind !== "lambda") return null;
    const uses = m.args.filter((a) => code.nodes[a] && isUse(code.nodes[a]));
    if (uses.length !== 1 || mayChoose(m.fn) || m.args.some((a) => a !== uses[0] && mayChoose(a))) return null;
    return soleSolve(uses[0]);
  };
  // x a call of a definition (not recursive: its body is one solve of
  // something else) whose body is a sole solve, given inputs that don't
  // choose: the definition's inputs, body and that solve.
  // finds whose first answer is the only one taken (attempt), lowered as
  // the first position alone.
  const findOnce = new Set<Id>();
  const soleCall = (x: Id): { params: Id[]; args: Id[]; body: Id; use: Id } | null => {
    const m = code.nodes[x];
    if (!m || !isCall(m)) return null;
    const fn = code.nodes[m.fn], d = fn?.kind === "ref" ? code.nodes[fn.target] : undefined;
    const lam = d?.kind === "def" && d.body ? code.nodes[d.body] : undefined;
    if (lam?.kind !== "lambda" || lam.params.length !== m.args.length || m.args.some(mayChoose)) return null;
    const use = soleSolve(lam.body);
    const u = use ? code.nodes[use] : undefined;
    if (!use || !u || !isUse(u) || useTarget(code.nodes, u) === (fn as NodeOf<"ref">).target) return null;
    return { params: lam.params, args: m.args, body: lam.body, use };
  };
  const mayChoose = (id: Id) => subtree(code, id).some((x) => {
    const m = code.nodes[x];
    if (!m) return false;
    if (isUse(m)) return true;
    if (!isCall(m)) return false;
    // By what's called as declared, not as used: a use takes on the
    // effects around it (`++` in a search has Choice in its row there).
    const fn = code.nodes[m.fn], target = fn?.kind === "ref" ? fn.target : undefined;
    if (fn?.kind === "lambda" || (target && (code.nodes[target]?.kind === "variant" || code.nodes[target]?.kind === "field"))) return false;
    const declared = target === undefined ? undefined : info.schemes.get(target)?.type ?? SIGS[target]?.(new Subst());
    const t = declared ? info.subst.zonk(declared) : zonk(m.fn);
    return t.t === "fn" && info.subst.resolveRow(t.eff).effs.includes(CHOICE);
  });
  function attempt(n: Call, id: Id, env: Map<Id, number>, f: SFunc): SExpr {
    const target = (code.nodes[n.fn] as NodeOf<"ref">).target;
    const thunk = (x: Id | undefined) => { const l = x && code.nodes[x]; return l && l.kind === "lambda" && !l.params.length ? l.body : null; };
    const search = thunk(n.args[0]), dflt = target === S.first ? thunk(n.args[1]) : null;
    if (!search || (target === S.first && !dflt)) throw new Refused(`uses ${nm(target)} on a search that isn't written in place (as () => …)`);
    const t = stype(zonk(id)), bt = stype(zonk(search));
    if (!t || !bt) throw new Refused(`searches for ${whyNot(zonk(t ? search : id))}`);
    const kind = target === S.first ? "first" : target === S.optional ? "optional" : target === S.all ? "all" : "count";
    // A search whose only choice is a find, taken first (`first(find(t,
    // p), else …)`, contains text's `{ find(t, p); true }`): the first
    // position, found without listing the rest.
    if (kind === "first" || kind === "optional") {
      const isFind = (x: Id | undefined) => { const m = x === undefined ? undefined : code.nodes[x]; return !!m && isCall(m) && code.nodes[m.fn]?.kind === "ref" && (code.nodes[m.fn] as NodeOf<"ref">).target === TEXT_OPS.find && !m.args.some(mayChoose); };
      const b = code.nodes[search];
      if (isFind(search)) findOnce.add(search);
      else if (b && isCall(b) && b.args.length === 1 && isFind(b.args[0]) && code.nodes[b.fn]?.kind === "lambda" && !mayChoose((code.nodes[b.fn] as NodeOf<"lambda">).body)) findOnce.add(b.args[0]);
    }
    // A count of a search that only computes (C43): its first choice's
    // alternatives counted on worker threads, the search a closure the
    // runtime runs once for each (branches-rt.ts countPure).
    // first's, its answer or none (FAIL), the default then given.
    // Not a first of one solve (C195), whose plan takes only the first answer.
    // Only a search with several answers, its closure taking the rest
    // (a search of one answer or none has no choice to split).
    // One found to have one answer isn't made again where the search around
    // it is lowered a second time, in place: each level nested made all
    // those inside it twice (I9087).
    const ct = stype(zonk(n.args[0])), asked = ct && isFn(ct) ? `${n.id} ${ct.key}` : null;
    const searchClosure = (): SExpr | null => {
      if (asked && oneAnswer.has(asked)) return null;
      const c = expr(n.args[0], env, f, false);
      if (c.k === "closure" && c.t.several) return c;
      if (asked) oneAnswer.add(asked);
      return null;
    };
    if (opts.host && kind === "first" && dflt && !onMain.js.has(n.id) && countsShared().get(n.id) === "first" && !soleSolve(search) && !soleCall(search)) {
      const c = searchClosure();
      if (c) {
        const res = f.locals.push(t) - 1;
        // In a function that may wait, on a page's workers (C61 c′5): its
        // answer, or none (FAIL) for the default, given to the rest.
        if (waitsIn(f)) {
          const got = f.locals.push(t) - 1;
          const away: SExpr = { k: "world", op: "searchAway", aborts: true, args: [c, { k: "bool", v: false }, { k: "rt", fn: "fuel.get", args: [] }, { k: "num", v: mapSites++ }, { k: "text", v: "first" }], t, suspends: true };
          return { k: "let", i: got, value: away, body: { k: "attempt", body: { k: "rt", fn: "first.one", args: [local(got)] }, res, ok: local(res), otherwise: expr(dflt, env, f, false), t } };
        }
        sharedSites.push({ site: mapSites, at: n.id, how: "first" });
        return { k: "attempt", body: { k: "rt", fn: "first.search", args: [c, { k: "rt", fn: "fuel.get", args: [] }, { k: "num", v: mapSites++ }, ...always(n.id)] }, res, ok: local(res), otherwise: expr(dflt, env, f, false), t };
      }
    }
    if (opts.host && (kind === "count" || kind === "all") && !onMain.js.has(n.id) && countsShared().has(n.id)) {
      // all's answers as the list kind its type is: an array, or a list
      // the compiled code reads as it reads any of the runtime's.
      const how: SExpr[] = kind === "all" ? [{ k: "bool", v: isArray(t) }] : [], c = searchClosure();
      // In a function that may wait (a page's handler), on the page's
      // workers, the rest of it given (C61 c′4, branches-rt.ts searchAway).
      if (c && waitsIn(f)) return { k: "world", op: "searchAway", aborts: true, args: [c, { k: "bool", v: kind === "all" && isArray(t) }, { k: "rt", fn: "fuel.get", args: [] }, { k: "num", v: mapSites++ }, { k: "text", v: kind }], t, suspends: true };
      if (c) { sharedSites.push({ site: mapSites, at: n.id, how: kind }); return { k: "rt", fn: `${kind}.search`, args: [c, ...how, { k: "rt", fn: "fuel.get", args: [] }, { k: "num", v: mapSites++ }, ...always(n.id)] }; }
    }
    // The same count in C (C203): the search a closure of nothing giving
    // its count, which c.ts `par:count:search` runs with each item of its first
    // choice on the threads (choose.split, with each thread's own split).
    // An all likewise (C203b), its answers a list, joined in order; a
    // first (C203c), the runs' first answer in order, the default where
    // none has one (as JavaScript's, not of one solve or call of one).
    const firstC = kind === "first" && !!dflt && (isData(t) || isArray(t) || t === "int" || t === "f64") && !soleSolve(search) && !soleCall(search);
    // Only a search with several answers, as in JavaScript.
    // (Its closure made, as there, to learn that; then left unused.)
    const severalC = () => searchClosure() !== null;
    if (opts.threads && (kind === "count" ? t === "int" : kind === "all" ? isData(t) : firstC) && !onMain.c.has(n.id) && countsShared().get(n.id) === kind && !splitting.has(n.id) && splitsC() && severalC()) {
      const free = [...new Set(refsIn(n.args[0]))].filter((b) => env.has(b) || inlined.has(b));
      if (!free.some((b) => inlined.has(b))) {
        // Its own type: one of nothing giving t may be the search's, with several answers.
        const rk = `split:${keyOf(t)}`;
        if (!fns.has(rk)) fns.set(rk, { key: rk, params: [], result: t, partial: true });
        const ft = fns.get(rk)!, caps = free.map((b) => f.locals[env.get(b)!]);
        const shape = shapes.push({ t: ft, caps }) - 1;
        const g: SFunc = { def: n.id, name: `${f.name}.${kind}.split`, params: [ft], result: t, locals: [ft], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true, partial: true };
        const gi = funcs.push(g) - 1;
        closureCode.add(gi);
        let inner = new Map<Id, number>();
        const lets = free.map((b, j) => { const i = g.locals.push(caps[j]) - 1; inner = new Map(inner).set(b, i); return { i, value: { k: "cap", t: ft, shape, i: j } as SExpr }; });
        splitting.add(n.id);
        let counted: SExpr;
        try { counted = attempt(n, id, inner, g); } finally { splitting.delete(n.id); }
        // A first's run has an answer or none (fails), its default given here.
        if (counted.k === "search") counted = { ...counted, splits: true };
        g.body = lets.reduceRight<SExpr>((body, l) => ({ k: "let", i: l.i, value: l.value, body }), counted);
        const c: SExpr = { k: "closure", t: ft, fn: gi, shape, caps: free.map((b): SExpr => ({ k: "local", i: env.get(b)! })) };
        const found = onThreads({ k: "rt", fn: `par:${kind}:search`, args: [c], host: { t, partial: true } }, n.id, kind);
        if (kind !== "first") return found;
        const res = f.locals.push(t) - 1;
        return { k: "attempt", body: found, res, ok: { k: "local", i: res }, otherwise: expr(dflt!, env, f, false), t };
      }
    }
    const st = zonk(n.args[0]), inside = st.t === "fn" ? st.eff.effs.find(notAroundSeveral) : undefined;
    if (inside) throw new Refused(`performs ${nm(inside)} inside ${kind}, its handler outside (not lowered yet, I583)`);
    if (target === S.first) { const only = soleSolve(search); if (only) firstOnly.add(only); }
    // A first of a call of a definition that is one such solve (relations'
    // to polar, a family of answers): the definition's body written in
    // place, its inputs bound to the call's, so that solve's first answer
    // is the one taken here too.
    const sole = target === S.first ? soleCall(search) : null;
    searching.set(f, (searching.get(f) ?? 0) + 1);
    let body: SExpr;
    try {
      if (sole) {
        firstOnly.add(sole.use);
        let inner = new Map(env);
        const lets = sole.args.map((a, j) => { const t = stype(zonk(a)); if (!t) throw new Refused(`searches over a call given ${whyNot(zonk(a))}`); const i = f.locals.push(t) - 1; inner = new Map(inner).set(sole.params[j], i); return { i, value: expr(a, env, f, false) }; });
        body = lets.reduceRight<SExpr>((e, l) => ({ k: "let", i: l.i, value: l.value, body: e }), expr(sole.body, inner, f, false));
      } else body = expr(search, env, f, false);
    } finally { searching.set(f, searching.get(f)! - 1); }
    // A first's run on the threads (C203c) has no default: it's given outside.
    return { k: "search", kind, body, res: f.locals.push(bt) - 1, t, bt, ...(dflt && !splitting.has(n.id) ? { dflt: expr(dflt, env, f, false) } : {}) };
  }

  // ---- searches with several answers (docs/design/targets/WASM.md, W4d)
  //
  // A function that chooses (`one of`), or calls one that does, outside
  // a handler, has several answers. It's lowered as the JS backend's `$k`
  // copies are (COMPILER.md, "Searches in continuation-passing style"),
  // which is how Mercury's high-level C backend compiles nondeterministic
  // code (Henderson and Somogyi, CC 2002): it takes the rest of the search,
  // k, as one more input, and calls it on each answer in turn. k gives
  // "stop" as an answer, or "go on" as no answer (status 1), so a choice
  // is a loop that tries k on each item until one stops, and `fail` is
  // just going on. A handler's k puts each answer in a box it made: first
  // stops at the first, all keeps going and adds each one.
  //
  // The rest of a search (Cont.gen) is code, made where the answer is,
  // into the function at hand; when it has to go into a loop, a closure
  // or a join of its own, it's moved there (its locals renumbered), taking
  // the locals it reads as inputs or captures.
  type Cont = { gen: (v: SExpr, tail: boolean) => SExpr; direct?: SExpr };
  const closureCode = new Set<number>();
  // Definitions lowered with a Choice in their type, partial for it (I830).
  const choosing = new WeakSet<SFunc>();
  // A performer's code (laterHandler): it takes the rest as written, so isn't
  // made to pass its answer on.
  const passingCode = new Set<number>();
  const kOf = (t: LType): FType => {
    const key = `fn(${keyOf(t)})>i32!`;
    if (!fns.has(key)) fns.set(key, { key, params: [t], result: "i32", partial: true });
    return fns.get(key)!;
  };
  // A cell's box (C199a): its one field gives the cell's value.
  // Its function is a plain one (C314): what a cell gives is one value,
  // even where another function of its type has several answers or waits
  // (fnOf's several type, whose closures take a rest and give a status).
  function cellBox(a: LType): RType {
    const plain = `fn()>${keyOf(a)}!`;
    if (!fns.has(plain)) fns.set(plain, { key: plain, params: [], result: a, partial: true });
    const ft = fns.get(plain)!, key = `cell:${ft.key}`;
    if (!records.has(key)) records.set(key, { key, name: "Cell", def: key, variant: key, fields: [{ name: "value", t: ft }], mutable: true });
    return records.get(key)!;
  }
  // A closure of nothing that gives v (C199a): what a cell holds once
  // written.
  const cellGivers = new Map<string, { fn: number; shape: number }>();
  function giving(ft: FType, v: SExpr): SExpr {
    if (!cellGivers.has(ft.key)) {
      const a = ft.result, shape = shapes.push({ t: ft, caps: [a] }) - 1;
      const g: SFunc = { def: `cell:${ft.key}`, name: "cell.value", params: [ft], result: a, locals: [ft], body: { k: "cap", t: ft, shape, i: 0 }, spends: false, budgeted: false, inner: true, partial: true };
      const fn = funcs.push(g) - 1;
      closureCode.add(fn);
      cellGivers.set(ft.key, { fn, shape });
    }
    const { fn, shape } = cellGivers.get(ft.key)!;
    return { k: "closure", t: ft, fn, shape, caps: [v] };
  }
  // A formula's function kept (C300): what it gave is given again while
  // it holds (the runtime's formula.fresh, by the formula's number and
  // when it last ran), else it runs again (formula.begin, formula.end).
  // C notes what it read (no cell it read written since it ran); WebAssembly
  // keeps when it ran, a count of cells' writes, and it holds while no cell
  // was written since (I407). A formula can only read cells, so that is
  // all it hangs on.
  const keptFormulas = new Map<string, { fn: number; shape: number; memo: RType }>();
  function kept(ft: FType, fnv: SExpr): SExpr {
    if (!keptFormulas.has(ft.key)) {
      const a = ft.result, mkey = `kept:${ft.key}`;
      if (!records.has(mkey)) records.set(mkey, { key: mkey, name: "Kept", def: mkey, variant: mkey, fields: [{ name: "value", t: a }, { name: "id", t: "i32" }, { name: "at", t: "f64" }], mutable: true });
      const memo = records.get(mkey)!, shape = shapes.push({ t: ft, caps: [ft, memo] }) - 1;
      const cap = (i: number): SExpr => ({ k: "cap", t: ft, shape, i });
      const id: SExpr = { k: "get", rec: cap(1), t: memo, i: 1 }, at: SExpr = { k: "get", rec: cap(1), t: memo, i: 2 };
      const body: SExpr = { k: "if", t: a, cond: { k: "rt", fn: "formula.fresh", args: [id, at] }, then: { k: "get", rec: cap(1), t: memo, i: 0 },
        else: { k: "let", i: 4, value: { k: "rt", fn: "formula.begin", args: [id] }, body: { k: "let", i: 1, value: { k: "apply", fn: cap(0), t: ft, args: [], tail: false, tmp: 3 },
          body: { k: "let", i: 2, value: { k: "rt", fn: "formula.end", args: [id] }, body: { k: "set", rec: cap(1), t: memo, i: 2, value: { k: "local", i: 4 }, then: { k: "set", rec: cap(1), t: memo, i: 0, value: { k: "local", i: 1 }, then: { k: "local", i: 1 } } } } } } };
      const g: SFunc = { def: mkey, name: "formula.kept", params: [ft], result: a, locals: [ft, a, "i32", ft, "f64"], body, spends: false, budgeted: false, inner: true, partial: true };
      const fn = funcs.push(g) - 1;
      closureCode.add(fn);
      keptFormulas.set(ft.key, { fn, shape, memo });
    }
    const { fn, shape, memo } = keptFormulas.get(ft.key)!;
    return { k: "closure", t: ft, fn, shape, caps: [fnv, { k: "make", t: memo, args: [{ k: "zero", t: ft.result }, { k: "rt", fn: "formula.new", args: [] }, { k: "zero", t: "f64" }] }] };
  }
  // cell, formula, read and write in C (C199a): a cell is a box (cellBox);
  // a formula's is its function, kept (C300), which gives what cells.ts's
  // formula gives, as it can only read cells.
  function cellOp(n: Call, target: Id, id: Id, env: Map<Id, number>, f: SFunc): SExpr {
    const ct = stype(zonk(target === CELL_OPS.cell || target === CELL_OPS.formula ? id : n.args[0]));
    if (!ct || !isRecord(ct) || !ct.key.startsWith("cell:")) throw new Refused(`uses ${nm(target)} on ${whyNot(zonk(target === CELL_OPS.cell || target === CELL_OPS.formula ? id : n.args[0]))}`);
    const ft = ct.fields[0].t as FType;
    const arg = (i: number) => expr(n.args[i], env, f, false);
    if (target === CELL_OPS.cell) return { k: "make", t: ct, args: [giving(ft, arg(0))] };
    if (target === CELL_OPS.formula) {
      const th = stype(zonk(n.args[0]));
      if (!th || typeof th !== "object" || !("params" in th) || th.key !== ft.key) throw new Refused(`uses formula on a function of type ${th && typeof th === "object" ? th.key : th}, not ${ft.key}`);
      return { k: "make", t: ct, args: [kept(ft, arg(0))] };
    }
    if (target === CELL_OPS.read) return { k: "apply", fn: { k: "get", rec: arg(0), t: ct, i: 0 }, t: ft, args: [], tail: false, tmp: f.locals.push(ft) - 1 };
    const unit = stype(zonk(id));
    if (!unit) throw new Refused(`uses write on ${whyNot(zonk(id))}`);
    const b = f.locals.push(ct) - 1;
    return { k: "let", i: b, value: arg(0), body: { k: "set", rec: { k: "local", i: b }, t: ct, i: 0, value: giving(ft, arg(1)), then: { k: "zero", t: unit } } };
  }
  const boxOf = (t: LType): RType => {
    const key = `box:${keyOf(t)}`;
    if (!records.has(key)) records.set(key, { key, name: "Box", def: key, variant: key, fields: [{ name: "value", t }], mutable: true });
    return records.get(key)!;
  };
  const local = (i: number): SExpr => ({ k: "local", i });
  // Whether e has several answers: it chooses, or calls a function that
  // does, outside a handler (whose search, and its default, are its own).
  function several(e: SExpr): boolean {
    if (e.k === "choose") return true;
    if (e.k === "call" && !e.cps && funcs[e.fn].multi) return true;
    if (e.k === "apply" && !e.cps && e.t.several) return true;
    if (e.k === "world" && e.suspends && !e.cps) return true;
    // A search that waits (C181): what comes after it is the rest a wait
    // takes, so it is one that goes on to the rest too.
    if (e.k === "search") return (!!e.dflt && several(e.dflt)) || (!!opts.host && waits(e.body));
    if (e.k === "handle" && several(e.body)) return true;
    return kids(e).some(several);
  }
  // Whether e may give more than one answer (I818): several, less the
  // waits, which give one; a function or closure whose row says no Choice
  // doesn't.
  function chooses(e: SExpr): boolean {
    if (e.k === "choose") return true;
    if (e.k === "call" && !e.cps && funcs[e.fn].multi) return choosesByRow(funcs[e.fn]);
    if (e.k === "apply" && !e.cps && e.t.several) return !!e.t.chooses || !e.t.waits;
    if (e.k === "world") return false;
    if (e.k === "search") return !!e.dflt && chooses(e.dflt);
    return kids(e).some(chooses);
  }
  function choosesByRow(f: SFunc): boolean {
    const d = f.def ? code.nodes[f.def] : undefined, at = d?.kind === "def" ? d.body : d?.kind === "lambda" ? f.def : undefined;
    const t0 = at && info.typeOf.get(at), t = t0 && info.subst.resolve(t0);
    return !t || t.t !== "fn" || info.subst.resolveRow(t.eff).effs.includes(CHOICE);
  }
  // Whether the function being lowered may wait by its row (a page's
  // handler, a main that waits): a lambda's, or a definition's, row
  // saying Wait.
  const waitsIn = (f: SFunc): boolean => {
    if (!opts.host || !f.def) return false;
    if (awayFuncs.has(f)) return true;
    const d = code.nodes[f.def], at = d?.kind === "def" ? d.body : d?.kind === "lambda" ? f.def : undefined;
    const t0 = at && info.typeOf.get(at), t = t0 && info.subst.resolve(t0);
    // Wait, not Await: a together's actions say Await, and are no rest.
    return !!t && t.t === "fn" && info.subst.resolveRow(t.eff).effs.includes(WAIT);
  };
  // A definition's copy lowered where it may wait (C61 c′3, func's `away`).
  const awayFuncs = new Set<SFunc>();
  // Whether a definition has a map, keep, fold or search that may be shared, in
  // itself or in a definition it calls (more is fine: a copy that waits
  // for nothing only costs its continuations).
  const reaching = new Map<Id, boolean>();
  function reachesShared(def: Id): boolean {
    const known = reaching.get(def);
    if (known !== undefined) return known;
    reaching.set(def, false);
    const lists = (parallelList ??= parallelLists(code, info, !!opts.threads)), folds = (foldsShared ??= parallelFolds(code, info));
    const r = subtree(code, def).some((id) => {
      if (lists.has(id) || folds.has(id) || countsShared().has(id)) return true;
      const n = code.nodes[id];
      return n?.kind === "ref" && n.target !== def && code.nodes[n.target]?.kind === "def" && !LIBRARY.code.nodes[n.target] && reachesShared(n.target);
    });
    reaching.set(def, r);
    return r;
  }
  // Whether e may wait (C40 step 4): a search or a budget around a wait
  // isn't lowered, since the rest it's given would run after it's gone.
  const waiting = new Set<number>();
  function waits(e: SExpr): boolean {
    if (e.k === "world" && e.suspends) return true;
    if (e.k === "call" && waiting.has(e.fn)) return true;
    if (e.k === "apply" && e.t.waits) return true;
    return kids(e).some(waits);
  }
  // A tail call inside e isn't one once e is a value in the rest of a search.
  const untail = (e: SExpr): SExpr => { const r = mapKids(e, untail); return r.k === "call" || r.k === "apply" ? { ...r, tail: false } : r; };
  const trivial = (e: SExpr) => ["local", "num", "int", "bool", "text"].includes(e.k);
  // The type of e's value, in g.
  function typeIn(e: SExpr, g: SFunc): LType {
    switch (e.k) {
      case "local": return g.locals[e.i];
      case "num": return "f64";
      case "int": return opts.data ? "int" : "int32";
      case "bool": case "tag": return "i32";
      case "text": return "text";
      case "op": return OPS[e.op].t;
      case "call": return funcs[e.fn].multi ? "i32" : funcs[e.fn].result;
      case "world": return e.cps ? "i32" : e.t;
      case "make": case "new": case "list": case "closure": case "if": case "attempt": case "handle": case "released": case "budget": case "search": case "choose": case "zero": return e.k === "choose" ? e.t.cases.find((c) => c.variant === CONS)!.fields[0].t : e.t;
      case "get": return e.t.fields[e.i].t;
      case "field": return e.t.cases[e.c].fields[e.i].t;
      case "apply": return e.t.several && !e.cps ? e.t.answer! : e.t.result;
      case "case": return e.result;
      case "let": return typeIn(e.body, g);
      case "set": return typeIn(e.then, g);
      case "rt": {
        if (e.host) return e.host.t;
        const r = runtime(e.fn).result;
        if (r === "int" && !opts.data) return "int32";
        if (r === "i32" || r === "int" || r === "f64" || r === "text") return r;
        const tm = /^table\.\w+\.t(\d+)(?:\.e(\d+))?$/.exec(e.fn), h = tm && [...tables.values()][Number(tm[1])];
        if (h && r === "table") return h;
        if (h && r === "value") return h.value;
        if (h && r === "list" && tm![2]) return h.entries[Number(tm![2])];
        const a = /\.a(\d+)$/.exec(e.fn) && [...arrays.values()][Number(/\.a(\d+)$/.exec(e.fn)![1])];
        if (a && r === "array") return a;
        if (a && r === "item") return a.item;
        if (a && r === "list" && a.list) return a.list;
        break;
      }
    }
    throw new Refused("chooses after a value it can't keep (not in WebAssembly yet)");
  }
  // code, made in g, moved into h: `fixed` says where the locals it reads
  // from g are in h; the ones it sets get new locals there.
  function move(e: SExpr, g: SFunc, h: SFunc, fixed: Map<number, number>): SExpr {
    const m = new Map(fixed);
    return mapLocals(e, (i) => { if (!m.has(i)) m.set(i, h.locals.push(g.locals[i]) - 1); return m.get(i)!; });
  }
  // A function of its own for the rest of a search, given what it reads:
  // `first` its first inputs, then those locals.
  function apart(g: SFunc, name: string, first: LType[], code: SExpr, bound: number[]) {
    const free = freeLocals(code).filter((i) => !bound.includes(i));
    const params = [...first, ...free.map((i) => g.locals[i])];
    const h: SFunc = { def: g.def, name: `${g.name.replace(/\.(choose|k|join)$/, "")}.${name}`, params, result: "i32", locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true, partial: true , piece: true };
    const hi = funcs.push(h) - 1;
    return { h, hi, free, fixed: new Map(free.map((i, j) => [i, first.length + j] as const)), passed: free.map(local) };
  }
  // The rest of the search for v of type t: k itself, or a join that
  // takes v, made once, for the arms of a match or an if.
  function join(k: Cont, t: LType, g: SFunc, uses: number): Cont {
    if (k.direct || uses <= 1) return k;
    const v = g.locals.push(t) - 1;
    const code = k.gen(local(v), true);
    const j = apart(g, "join", [t], code, [v]);
    j.fixed.set(v, 0);
    j.h.body = move(code, g, j.h, j.fixed);
    return { gen: (x, tail) => ({ k: "call", fn: j.hi, args: [x, ...j.passed], tail }) };
  }
  // `one of` list: a loop over it that tries the rest of the search on
  // each item until that stops.
  function choose(list: SExpr, lt: DType, k: Cont, tail: boolean, g: SFunc): SExpr {
    const cons = lt.cases.findIndex((c) => c.variant === CONS), et = lt.cases[cons].fields[0].t;
    const x = g.locals.push(et) - 1;
    const code = k.gen(local(x), false);
    const l = apart(g, "choose", [lt], code, [x]);
    const head = l.h.locals.push(et) - 1, rest = l.h.locals.push(lt) - 1, res = l.h.locals.push("i32") - 1;
    l.fixed.set(x, head);
    const moved = move(code, g, l.h, l.fixed);
    const scrut = local(0);
    const again: SExpr = { k: "call", fn: l.hi, args: [local(rest), ...l.free.map((_, j) => local(1 + j))], tail: true };
    l.h.body = {
      k: "case", scrut, s: 0, t: lt, result: "i32",
      arms: lt.cases.map((_, c): SExpr => (c !== cons ? { k: "fail" } : {
        k: "let", i: head, value: { k: "field", rec: scrut, t: lt, c, i: 0 },
        body: { k: "let", i: rest, value: { k: "field", rec: scrut, t: lt, c, i: 1 }, body: { k: "attempt", body: moved, res, ok: local(res), otherwise: again, t: "i32" } },
      })),
    };
    // Where a count's alternatives are shared (C43), the runtime may keep
    // only one item of a run's first choice.
    const split = opts.host ? countsShared().size > 0 : !!opts.threads && splitsC();
    return { k: "call", fn: l.hi, args: [split ? { k: "rt", fn: "choose.split", args: [list], ...(opts.host ? {} : { host: { t: lt, partial: false } }) } : list, ...l.passed], tail };
  }
  // A call of a function with several answers: the rest of the search as
  // a closure (or the caller's own k, when the call is all that's left).
  function callSeveral(fn: number, args: SExpr[], k: Cont, tail: boolean, g: SFunc): SExpr {
    return { k: "call", fn, args: [...args, restOf(funcs[fn].answer!, k, g)], tail, cps: true };
  }
  // The rest of a search, k, as a closure taking an answer of type t.
  function restOf(t: LType, k: Cont, g: SFunc): SExpr {
    const kt = kOf(t);
    let kv = k.direct;
    if (!kv) {
      const v = g.locals.push(t) - 1;
      const code = k.gen(local(v), true);
      const free = freeLocals(code).filter((i) => i !== v);
      const shape = shapes.push({ t: kt, caps: free.map((i) => g.locals[i]) }) - 1;
      const c: SFunc = { def: g.def, name: `${g.name.replace(/\.(choose|k|join)$/, "")}.k`, params: [kt, t], result: "i32", locals: [kt, t], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true, partial: true , piece: true };
      const ci = funcs.push(c) - 1;
      const fixed = new Map([[v, 1]]);
      const lets = free.map((i, j) => { const l = c.locals.push(g.locals[i]) - 1; fixed.set(i, l); return { i: l, value: { k: "cap", t: kt, shape, i: j } as SExpr }; });
      c.body = lets.reduceRight<SExpr>((body, l) => ({ k: "let", i: l.i, value: l.value, body }), move(code, g, c, fixed));
      kv = { k: "closure", t: kt, fn: ci, shape, caps: free.map(local) };
    }
    return kv;
  }
  // es in order, then done with their values: those before one with
  // several answers go into locals first, so they're computed once, first.
  function inOrder(es: SExpr[], done: (vs: SExpr[], tail: boolean) => SExpr, tail: boolean, g: SFunc): SExpr {
    const m = es.findIndex(several);
    if (m < 0) return done(es.map(untail), tail);
    const lets: { i: number; value: SExpr }[] = [];
    const before = es.slice(0, m).map((e) => {
      if (trivial(e)) return e;
      const i = g.locals.push(typeIn(e, g)) - 1;
      lets.push({ i, value: untail(e) });
      return local(i);
    });
    const rest = cps(es[m], { gen: (v, tl) => inOrder(es.slice(m + 1), (ws, tl2) => done([...before, v, ...ws], tl2), tl, g) }, tail, g);
    return lets.reduceRight<SExpr>((body, l) => ({ k: "let", i: l.i, value: l.value, body }), rest);
  }
  // e, with k on each of its answers: code giving what k gives.
  function cps(e: SExpr, k: Cont, tail: boolean, g: SFunc): SExpr {
    if (!several(e)) return k.gen(untail(e), tail);
    const arms = (xs: (SExpr | null)[]) => xs.filter((x) => x && x.k !== "fail").length;
    switch (e.k) {
      case "choose": return inOrder([e.list], ([l], tl) => choose(l, e.t, k, tl, g), tail, g);
      case "call": if (funcs[e.fn].multi && !e.cps) return inOrder(e.args, (vs, tl) => callSeveral(e.fn, vs, k, tl, g), tail, g); break;
      // A closure of a several type is given the rest (C137c22).
      case "apply": if (e.t.several && !e.cps) return inOrder([e.fn, ...e.args], ([fv, ...vs], tl) => ({ k: "apply", fn: fv, t: e.t, args: [...vs, restOf(e.t.answer!, k, g)], tail: tl, tmp: e.tmp, cps: true }), tail, g); break;
      // A wait is given the rest of the handler (C40 step 4).
      case "world":
        if (e.suspends && !e.cps && e.op === "branch.await") return inOrder(e.args, ([tk0], tl) => simOr(e.t, k, g, [tk0], ([tk], kk) => simTicketAwait(tk, typeIn(tk, g) as DType, e.t, kk, g, tl), ([tk], kk) => branchAwait(tk, typeIn(tk, g) as DType, e.t, kk, g)), tail, g);
        if (e.suspends && !e.cps && (e.op === "branch.together" || e.op === "branch.race")) return inOrder(e.args, ([l0], tl) => simOr(e.t, k, g, [l0], ([l], kk) => simBranches(l, typeIn(l, g) as DType, e.op === "branch.race", e.t, kk, g, tl), ([l], kk) => branches(l, typeIn(l, g) as DType, e.op === "branch.race", e.t, kk, g, tl)), tail, g);
        if (e.suspends && !e.cps) return inOrder(e.args, (vs) => ({ ...e, args: [...vs, restOf(e.t, k, g)], t: "i32", cps: true }), tail, g);
        break;
      case "let":
        if (several(e.value) && e.seeded) return seededAround(e, k, g);
        if (several(e.value)) return cps(e.value, { gen: (v, tl) => ({ k: "let", i: e.i, value: v, body: cps(e.body, k, tl, g) }) }, tail, g);
        return { k: "let", i: e.i, value: untail(e.value), body: cps(e.body, k, tail, g) };
      case "if": {
        if (several(e.cond)) return cps(e.cond, { gen: (c, tl) => cps({ ...e, cond: c }, k, tl, g) }, tail, g);
        const j = join(k, e.t, g, arms([e.then, e.else]));
        return { k: "if", cond: e.cond, then: cps(e.then, j, tail, g), else: cps(e.else, j, tail, g), t: "i32" };
      }
      case "case": {
        if (several(e.scrut)) return cps(e.scrut, { gen: (v, tl) => cps({ ...e, scrut: v }, k, tl, g) }, tail, g);
        const j = join(k, e.result, g, arms(e.arms));
        return { ...e, arms: e.arms.map((a) => a && cps(a, j, tail, g)), result: "i32" };
      }
      case "search": if (!wasmish && waits(e.body)) return handledThen(e, k, g); break;
      case "budget": if (waits(e.body) && !opts.host) throw new Refused("waits inside with fuel (not lowered yet)"); if (!several(e.otherwise)) return outside(e, k, g); break;
      // A handler of Abort around several answers, or a wait (C182): each
      // answer goes on to the rest outside it, so an abort in the rest
      // isn't the handler's. Its frame says when the rest is running
      // (core-rt.ts `rest.in`, `rest.out`); the arm's answer goes on too.
      case "handle": {
        const fr = g.locals.push("host") - 1, j = join(k, e.t, g, 2), at = local(fr);
        const mark = (fn: string): SExpr => ({ k: "rt", fn, args: [at], host: { t: "i32", partial: false } });
        // The answer worked out first, inside; the rest's own no answer
        // (going back for the next) ends the rest too.
        const out = (x: SExpr): SExpr => ({ k: "let", i: g.locals.push("i32") - 1, value: mark("rest.out"), body: x });
        // Around one answer only (a wait, no choice, I818): nothing comes
        // back into the body after the rest, so the rest is the last call
        // and the frame says so for good.
        const one = !chooses(e.body);
        const rest: Cont = { gen: (v, tl) => {
          const a = g.locals.push(e.t) - 1, r = g.locals.push("i32") - 1;
          const run: SExpr = one ? j.gen(local(a), tl) : { k: "attempt", body: j.gen(local(a), false), res: r, ok: out(local(r)), otherwise: out({ k: "fail" }), t: "i32" };
          return { k: "let", i: a, value: v, body: { k: "let", i: g.locals.push("i32") - 1, value: mark(one ? "rest.last" : "rest.in"), body: run } };
        } };
        if (!wasmish) return { ...e, body: cps(e.body, rest, false, g), arm: cps(e.arm, j, false, g), t: "i32", frame: fr };
        // On C and WebAssembly (C412) the frame is a box saying whether
        // the rest is running: an abort out of it goes on outward.
        g.locals[fr] = boxOf("i32");
        const flag = g.locals[fr] as RType, put = (v: boolean, then: SExpr): SExpr => ({ k: "set", rec: at, t: flag, i: 0, value: { k: "bool", v }, then });
        const inner: Cont = { gen: (v) => {
          const a = g.locals.push(e.t) - 1, r = g.locals.push("i32") - 1;
          const run: SExpr = { k: "attempt", body: j.gen(local(a), false), res: r, ok: put(false, local(r)), otherwise: put(false, { k: "fail" }), t: "i32" };
          return { k: "let", i: a, value: v, body: put(true, run) };
        } };
        const arm: SExpr = { k: "if", cond: { k: "get", rec: at, t: flag, i: 0 }, then: { k: "abort", reason: local(e.reason), ...(e.esc ? { esc: e.esc } : {}) }, else: cps(e.arm, j, false, g), t: "i32" };
        const made: SExpr = { k: "make", t: flag, args: [{ k: "bool", v: false }] };
        if (!opts.passing || e.esc || (!laterEffs.size && !branching)) return { k: "let", i: fr, value: made, body: { ...e, body: cps(e.body, inner, false, g), arm, t: "i32" } };
        // With a handler answering later outside it (I579, WebAssembly), or
        // in a branch whose await parks the rest (I585): the arm a closure,
        // on the handler stack while the body runs, so a rest kept by that
        // handler, or run from together's queue, after this has returned
        // finds it there (catching).
        const kt = kOf("text"), c = g.locals.push(kt) - 1, dn = g.locals.push("i32") - 1;
        const armC = restOf("text", { gen: (v) => ({ k: "let", i: e.reason, value: v, body: arm }) }, g);
        const st = (fn: string, args: SExpr[]): SExpr => ({ k: "rt", fn: `${fn}:${ABORTS}`, args, host: { t: "i32", partial: false } });
        // The rest after the attempt takes its frame off as it starts, so
        // a loop of them whose rests are run from a queue (together's,
        // simulated's) doesn't keep a frame per round (I807).
        const dropped: Cont = { gen: (v, tl) => ({ k: "let", i: g.locals.push("i32") - 1, value: st("hdrop", []), body: inner.gen(v, tl) }) };
        const handled: SExpr = { ...e, body: cps(e.body, dropped, false, g), arm: { k: "let", i: g.locals.push("i32") - 1, value: st("hcut", [local(dn)]), body: { k: "apply", fn: local(c), t: kt, args: [local(e.reason)], tail: false, tmp: g.locals.push(kt) - 1 } }, t: "i32" };
        return { k: "let", i: fr, value: made, body: { k: "let", i: c, value: armC, body: { k: "let", i: dn, value: st("hdepth", []), body: { k: "let", i: g.locals.push("i32") - 1, value: st("hpush", [local(c)]),
          body: { k: "released", body: handled, release: st("hdown", [local(dn)]), t: "i32", st: g.locals.push("i32") - 1 } } } } };
      }
      // A program's own handler around several answers (I485): each answer
      // goes on to the rest outside it, so while the rest runs the frame is
      // taken (an operation there is the next handler's, as the evaluator
      // runs it), and given back however the rest ends.
      case "released": {
        if (!e.outside || !several(e.body)) break;
        const [enter, leave] = e.outside;
        // The answer worked out first, with the frame on (`now()` last in
        // a simulated world's action read the world's clock, C413).
        const rest: Cont = { gen: (v) => {
          const x = g.locals.push(typeIn(v, g)) - 1, on = g.locals.push(e.lifts ? "host" : "i32") - 1;
          // A handler's frame lifted off while its rest runs when it's the
          // top one, put back after (I812): a rest kept and run later from
          // a queue (simulated's, together's) doesn't carry it, taken, into
          // every round after.
          const [enter1, leave1] = e.lifts ? [{ k: "rt", fn: `hlift:${e.lifts}`, args: [], host: { t: "host", partial: false } } as SExpr, { k: "rt", fn: `hland:${e.lifts}`, args: [local(on)], host: { t: "i32", partial: false } } as SExpr] : [enter, leave];
          return { k: "let", i: x, value: v, body: { k: "let", i: on, value: enter1, body: { k: "released", body: k.gen(local(x), false), release: leave1, t: "i32", st: g.locals.push("i32") - 1 } } };
        } };
        const ran = cps(e.body, rest, false, g);
        if (e.drain === undefined) return { ...e, body: ran, t: "i32" };
        // simulated's body (simBegun): what its world kept run after it.
        const { w } = simTypes(), wl = g.locals.push(w) - 1;
        return { ...e, drain: undefined, body: { k: "let", i: wl, value: simWorld(), body: sSet(sL(wl), w, 5, sRt(`hdepth:${SIMBR}`), { k: "call", fn: e.drain, args: [sL(wl), ran], tail: false }) }, t: "i32" };
      }
      case "attempt": {
        if (several(e.body)) break;
        const j = join(k, e.t, g, arms([e.ok, e.otherwise]));
        return { ...e, ok: cps(e.ok, j, tail, g), otherwise: cps(e.otherwise, j, tail, g), t: "i32" };
      }
    }
    if (["op", "call", "make", "new", "rt", "world", "get", "field", "tag", "apply", "abort", "list"].includes(e.k)) {
      return inOrder(kids(e), (vs, tl) => { let j = 0; return k.gen(untail(mapKids(e, () => vs[j++])), tl); }, tail, g);
    }
    throw new Refused("chooses among several answers where its rest waits or runs beside others (a search whose paths wait), which no target compiles");
  }
  // `with fuel` around several answers (C137c21): each answer goes on to
  // the rest of the search, which runs on the fuel of the budget outside,
  // so the fuel is swapped around it. The outside's fuel is kept in a box
  // (the rest may be moved into a join or a closure), put back after the
  // budget whichever way it ends. As in the evaluator, running out ends
  // that budget's search: the inside's has no more answers; once the
  // outside's ran out, the rest isn't run again and nothing after answers.
  function outside(e: Extract<SExpr, { k: "budget" }>, k: Cont, g: SFunc): SExpr {
    const box = boxOf("f64"), b = g.locals.push(box) - 1;
    const got: SExpr = { k: "get", rec: local(b), t: box, i: 0 };
    const swap = (x: SExpr): SExpr => ({ k: "rt", fn: "fuel.swap", args: [x] });
    const fail: SExpr = { k: "fail" };
    const ranOut: SExpr = { k: "op", op: "less", args: [got, { k: "num", v: 0 }] };
    const rest: Cont = {
      // The answer is worked out inside, on the inside's fuel; then the rest.
      gen: (v) => {
        const answer = g.locals.push(e.t) - 1, inner = g.locals.push("f64") - 1, r = g.locals.push("i32") - 1;
        const back = (then: SExpr): SExpr => ({ k: "set", rec: local(b), t: box, i: 0, value: swap(local(inner)), then });
        const run: SExpr = { k: "attempt", body: k.gen(local(answer), false), res: r, ok: back(local(r)), otherwise: back(fail), t: "i32", spent: true };
        return { k: "let", i: answer, value: v, body: { k: "if", cond: ranOut, then: fail, else: { k: "let", i: inner, value: swap(got), body: run }, t: "i32" } };
      },
    };
    const inside: SExpr = { ...e, body: cps(e.body, rest, false, g), otherwise: fail, t: "i32", res: g.locals.push("i32") - 1 };
    const r = g.locals.push("i32") - 1, put = (then: SExpr): SExpr => ({ k: "let", i: g.locals.push("f64") - 1, value: swap(got), body: then });
    const wrapped: SExpr = { k: "attempt", body: inside, res: r, ok: put({ k: "if", cond: ranOut, then: fail, else: local(r), t: "i32" }), otherwise: put(fail), t: "i32" };
    return { k: "let", i: b, value: { k: "make", t: box, args: [{ k: "rt", fn: "fuel.get", args: [] }] }, body: wrapped };
  }
  // `seeded` around several answers (C178): the inside draws from its own
  // generator, which goes on from answer to answer as the evaluator's
  // handler's state does, and each answer goes on to the rest of the
  // search on the generator outside, so the two are swapped around it.
  // The outside's state is kept in boxes (the rest may be moved into a
  // join or a closure), put back once the inside has no more answers.
  function seededAround(e: Extract<SExpr, { k: "let" }>, k: Cont, g: SFunc): SExpr {
    const after = e.body;
    if (after.k !== "let" || after.value.k !== "rt" || after.value.fn !== "rand.restore") throw new Refused("seeds Random around several answers in a way not lowered yet");
    const box = boxOf("f64"), boxes = after.value.args.map(() => g.locals.push(box) - 1);
    const got = (b: number): SExpr => ({ k: "get", rec: local(b), t: box, i: 0 });
    const rt = (fn: string, ...args: SExpr[]): SExpr => ({ k: "rt", fn, args });
    const fail: SExpr = { k: "fail" };
    const restore = (xs: SExpr[], then: SExpr): SExpr => ({ k: "let", i: g.locals.push("f64") - 1, value: rt("rand.restore", ...xs), body: then });
    const rest: Cont = {
      gen: (v) => {
        const inner = boxes.map(() => g.locals.push("f64") - 1), r = g.locals.push("i32") - 1;
        // Back inside: the outside's state as the rest left it, then the inside's.
        const back = (then: SExpr): SExpr => boxes.reduceRight<SExpr>((x, b, j) => ({ k: "set", rec: local(b), t: box, i: 0, value: rt(`rand.s${j}`), then: x }), restore(inner.map(local), then));
        const run: SExpr = { k: "attempt", body: cps(after.body, k, false, g), res: r, ok: back(local(r)), otherwise: back(fail), t: "i32" };
        const swapped = restore(boxes.map(got), run);
        return { k: "let", i: e.i, value: v, body: inner.reduceRight<SExpr>((x, l, j) => ({ k: "let", i: l, value: rt(`rand.s${j}`), body: x }), swapped) };
      },
    };
    const r = g.locals.push("i32") - 1, put = (then: SExpr): SExpr => restore(boxes.map(got), then);
    const wrapped: SExpr = { k: "attempt", body: cps(e.value, rest, false, g), res: r, ok: put(local(r)), otherwise: put(fail), t: "i32" };
    return boxes.reduceRight<SExpr>((x, b, j) => ({ k: "let", i: b, value: { k: "make", t: box, args: [after.value.k === "rt" ? after.value.args[j] : fail] }, body: x }), wrapped);
  }
  // A handler's search, now that it's known whether it has several answers.
  function handled(e: Extract<SExpr, { k: "search" }>, g: SFunc): SExpr {
    const caseOf = (d: LType, v: Id) => (isData(d) ? d.cases.findIndex((c) => c.variant === v) : -1);
    const d = e.t as DType;
    const made = (v: Id, args: SExpr[]): SExpr => ({ k: "new", t: d, c: caseOf(d, v), args });
    const dflt = (): SExpr => e.dflt ?? { k: "fail" };
    if (!several(e.body)) {
      // One answer or none.
      const answer = local(e.res);
      const [ok, otherwise]: [SExpr, SExpr] = e.kind === "first" ? [answer, dflt()] : e.kind === "count" ? [countOf(e.t, 1), countOf(e.t, 0)]
        : e.kind === "optional" ? [made(SOME, [answer]), made(NONE, [])] : [made(CONS, [answer, made(NIL, [])]), made(NIL, [])];
      return { k: "attempt", body: e.body, res: e.res, ok, otherwise, t: e.t, ...(e.spent ? { spent: true as const } : {}) };
    }
    if (waits(e.body) && wasmish) throw new Refused(`waits inside ${e.kind} (a search whose paths wait, not compiled)`);
    const acc: LType = e.kind === "count" ? e.t : e.kind === "all" ? e.t : e.bt, box = boxOf(acc);
    const b = g.locals.push(box) - 1, got: SExpr = { k: "get", rec: local(b), t: box, i: 0 };
    const set = (value: SExpr, then: SExpr): SExpr => ({ k: "set", rec: local(b), t: box, i: 0, value, then });
    const keep: Cont["gen"] = e.kind === "first" || e.kind === "optional" ? (v) => set(v, { k: "bool", v: true })
      : e.kind === "all" ? (v) => set(made(CONS, [v, got]), { k: "fail" })
      // count: the answer is still computed, since it may turn out to be none.
      : (v) => ({ k: "let", i: g.locals.push(e.bt) - 1, value: v, body: set(countPlusOne(acc, got), { k: "fail" }) });
    const start: SExpr = e.kind === "count" ? countOf(acc, 0) : e.kind === "all" ? made(NIL, []) : { k: "zero", t: acc };
    const run = cps(e.body, { gen: keep }, false, g), r = g.locals.push("i32") - 1;
    const back: SExpr = { k: "call", fn: e.kind === "all" ? reverse(d) : -1, args: [got, made(NIL, [])], tail: false };
    const [ok, otherwise]: [SExpr, SExpr] = e.kind === "first" ? [got, dflt()] : e.kind === "optional" ? [made(SOME, [got]), made(NONE, [])] : e.kind === "all" ? [back, back] : [got, got];
    const searched: SExpr = { k: "attempt", body: run, res: r, ok, otherwise, t: e.t, ...(e.spent ? { spent: true as const } : {}) };
    // Where a count's alternatives are shared (C43), a search inside the
    // one split keeps every item of its own choices.
    let inner: SExpr = searched;
    // In C (C203) the split is a thread's own, an f64; the one the threads
    // split keeps it.
    if ((opts.host ? countsShared().size > 0 : opts.threads && splitsC() && !e.splits) && !waits(e.body)) {
      const ht: LType = opts.host ? "host" : "f64", host = opts.host ? {} : { host: { t: ht, partial: false } };
      const held = g.locals.push(ht) - 1, v = g.locals.push(e.t) - 1;
      inner = { k: "let", i: held, value: { k: "rt", fn: "split.hold", args: [], ...host }, body: { k: "let", i: v, value: searched, body: { k: "let", i: g.locals.push(ht) - 1, value: { k: "rt", fn: "split.give", args: [local(held)], ...host }, body: local(v) } } };
    }
    return { k: "let", i: b, value: { k: "make", t: box, args: [start] }, body: inner };
  }
  // A search that waits (C181), its value going on to k: the collector,
  // with k after its ok and its otherwise.
  function handledThen(e: Extract<SExpr, { k: "search" }>, k: Cont, g: SFunc): SExpr {
    const h = handled(e, g);
    const into = (x: SExpr): SExpr => {
      if (x.k === "let") return { ...x, body: into(x.body) };
      if (x.k !== "attempt") throw new Refused(`waits inside ${e.kind} in a way not lowered yet`);
      const j = join(k, e.t, g, 2);
      const then = (v: SExpr): SExpr => { const i = g.locals.push(e.t) - 1; return { k: "let", i, value: v, body: j.gen(local(i), false) }; };
      return { ...x, ok: then(x.ok), otherwise: then(x.otherwise), t: "i32" };
    };
    return into(h);
  }
  // The handlers' searches in e made code, innermost first.
  // One that waits is left to cps (handledThen).
  const handle = (e: SExpr, g: SFunc): SExpr => { const r = mapKids(e, (x) => handle(x, g)); return r.k === "search" && !(opts.host && waits(r.body)) ? handled(r, g) : r; };
  // Every attempt whose body may wait (C181): see `resumes`.
  const resuming = (e: SExpr): SExpr => { const r = mapKids(e, resuming); return (r.k === "attempt" || r.k === "budget") && opts.host && waits(r.body) ? { ...r, resumes: true } : r; };
  // After a root and what it calls are lowered: which have several
  // answers, then their code, and every handler's.
  function several_(from: number) {
    const end = funcs.length;
    for (let changed = true; changed;) {
      changed = false;
      for (let i = from; i < end; i++) if (!funcs[i].multi && (several(funcs[i].body) || (closureCode.has(i) && !passingCode.has(i) && (funcs[i].params[0] as FType).several))) { funcs[i].multi = true; funcs[i].answer = funcs[i].result; changed = true; }
      for (let i = from; i < end; i++) if (!waiting.has(i) && waits(funcs[i].body)) { waiting.add(i); changed = true; }
    }
    for (let i = from; i < end; i++) {
      const g = funcs[i];
      if (!g.multi) { g.body = handle(g.body, g); continue; }
      // A closure's code: its type says it takes the rest, last; one whose
      // type doesn't yet starts lowering again (C137c22).
      if (closureCode.has(i)) {
        const ct = g.params[0] as FType;
        if (!ct.several) throw new NeedsSeveral(ct.key);
        const p = g.params.length - 1, kt = g.params[p] as FType;
        g.result = "i32";
        g.partial = true;
        const k: Cont = { direct: local(p), gen: (v, tail) => ({ k: "apply", fn: local(p), t: kt, args: [v], tail, tmp: g.locals.push(kt) - 1 }) };
        g.body = cps(handle(g.body, g), k, true, g);
        continue;
      }
      const p = g.params.length, kt = kOf(g.answer!);
      // A definition's own function that now takes the rest (C412: main
      // awaiting where an await may park a branch): one as it was called
      // from outside, giving the rest a box to keep the answer in.
      if (branching && !g.inner) {
        const box = boxOf(g.answer!), w: SFunc = { def: g.def, name: g.name, params: [...g.params], result: g.answer!, locals: [...g.params], body: { k: "num", v: 0 }, spends: false, budgeted: false, ...(g.partial ? { partial: true } : {}) };
        funcs.push(w);
        const b = w.locals.push(box) - 1;
        const keep = madeClosure(kt, [{ k: "local", i: b }], [box], `${g.name}.kept`, g.def, [g.answer!], "i32", true, (cap) => ({ k: "set", rec: cap(0), t: box, i: 0, value: { k: "local", i: 1 }, then: { k: "bool", v: true } }));
        w.body = { k: "let", i: b, value: { k: "make", t: box, args: [{ k: "zero", t: g.answer! }] }, body: { k: "let", i: w.locals.push("i32") - 1, value: { k: "call", fn: i, args: [...g.params.map((_, j): SExpr => ({ k: "local", i: j })), keep], tail: false, cps: true }, body: { k: "get", rec: { k: "local", i: b }, t: box, i: 0 } } };
      }
      const body = mapLocals(g.body, (j) => (j < p ? j : j + 1));
      g.locals = [...g.locals.slice(0, p), kt, ...g.locals.slice(p)];
      g.params = [...g.params, kt];
      g.result = "i32";
      g.partial = true;
      g.inner = true;
      const k: Cont = { direct: local(p), gen: (v, tail) => ({ k: "apply", fn: local(p), t: kt, args: [v], tail, tmp: g.locals.push(kt) - 1 }) };
      g.body = cps(handle(body, g), k, true, g);
    }
    // The functions made for the rest (joins, a choice's loop) included,
    // which may wait too (C181).
    if (opts.host) {
      for (let changed = true; changed;) { changed = false; for (let i = from; i < funcs.length; i++) if (!waiting.has(i) && waits(funcs[i].body)) { waiting.add(i); changed = true; } }
      for (let i = from; i < funcs.length; i++) funcs[i].body = resuming(funcs[i].body);
    }
  }
  // A function whose answer, somewhere it ends, is cons(x, itself(…))
  // (ledger's entries) recurses once per item, so a long list runs out of
  // stack. Instead it keeps the items so far, newest first, in one more
  // input, so each such end is a tail call, and every other end gives
  // them turned round onto its answer: the same list, built in the same
  // order. (Tail recursion modulo cons, done by reversing rather than
  // filling holes, since WasmGC cells are immutable; in JavaScript the
  // reverse turns the cells where they are, `turned`, C279.)
  function modCons(from: number) {
    const end = funcs.length;
    for (let i = from; i < end; i++) {
      const g = funcs[i], t = g.result;
      if (g.multi || g.spends || g.budgeted || closureCode.has(i) || !isData(t)) continue;
      const cons = t.cases.findIndex((c) => c.variant === CONS), nil = t.cases.findIndex((c) => c.variant === NIL);
      if (cons < 0 || nil < 0) continue;
      const self = (e: SExpr): e is Extract<SExpr, { k: "new" }> => {
        if (e.k !== "new" || e.t.key !== t.key || e.c !== cons) return false;
        const last = e.args[e.args.length - 1];
        return last.k === "call" && last.fn === i && !last.cps;
      };
      const ends = (e: SExpr): boolean =>
        self(e) || (e.k === "let" && ends(e.body)) || (e.k === "if" && (ends(e.then) || ends(e.else))) || (e.k === "case" && e.arms.some((a) => a !== null && ends(a)));
      if (!ends(g.body)) continue;
      const p = g.params.length;
      const h: SFunc = { ...g, name: `${g.name}.onto`, params: [...g.params, t], locals: [...g.locals.slice(0, p), t, ...g.locals.slice(p)], inner: true, body: { k: "num", v: 0 } };
      const hi = funcs.push(h) - 1, acc: SExpr = { k: "local", i: p };
      const onto = (e: SExpr): SExpr => {
        switch (e.k) {
          case "let": return { ...e, body: onto(e.body) };
          case "if": return { ...e, then: onto(e.then), else: onto(e.else) };
          case "case": return { ...e, arms: e.arms.map((a) => (a === null ? null : onto(a))) };
          case "fail": case "abort": return e;
          case "call": if (e.fn === i && e.tail) return { ...e, fn: hi, args: [...e.args, acc] }; break;
          case "new": if (self(e)) {
            // Its other fields first, as written, then the call's inputs.
            const xs = e.args.slice(0, -1).map((x) => ({ i: h.locals.push(typeIn(x, h)) - 1, value: x }));
            const call = e.args[e.args.length - 1] as Extract<SExpr, { k: "call" }>;
            const body: SExpr = { k: "call", fn: hi, tail: true, args: [...call.args, { k: "new", t, c: cons, args: [...xs.map((x): SExpr => ({ k: "local", i: x.i })), acc] }] };
            return xs.reduceRight<SExpr>((b, x) => ({ k: "let", i: x.i, value: x.value, body: b }), body);
          }
        }
        // Not a tail call any more: its answer is turned round onto.
        return { k: "call", fn: turned(t), tail: true, args: [acc, "tail" in e && e.tail ? { ...e, tail: false } as SExpr : e] };
      };
      h.body = onto(mapLocals(g.body, (j) => (j < p ? j : j + 1)));
      g.body = { k: "call", fn: hi, tail: true, args: [...g.params.map((_, j): SExpr => ({ k: "local", i: j })), { k: "new", t, c: nil, args: [] }] };
    }
  }
  // The items so far turned round onto an answer: as reverse, but given
  // only lists made here and seen by nothing else (the `onto` copy's
  // input, made cell by cell by it), so each cell is turned where it is
  // (`into`, the JavaScript printer's), no list made a second time (C279).
  // Tail recursion modulo cons by filling holes is what this gives, as
  // OCaml's (Bour, Clément and Scherer 2021); WasmGC's cells are
  // immutable, and C's reuse a cell given once already (Perceus).
  function turned(d: DType): number {
    const key = `turned:${d.key}`;
    if (index.has(key)) return index.get(key)!;
    const g: SFunc = { def: d.def, name: `${d.name}.turned`, params: [d, d], result: d, locals: [d, d], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const gi = funcs.push(g) - 1;
    index.set(key, gi);
    const cons = d.cases.findIndex((c) => c.variant === CONS), l: SExpr = { k: "local", i: 0 };
    g.body = { k: "case", scrut: l, s: 0, t: d, result: d, arms: d.cases.map((_, k): SExpr => (k !== cons ? { k: "local", i: 1 } : {
      k: "call", fn: gi, tail: true, args: [{ k: "field", rec: l, t: d, c: k, i: 1 }, { k: "new", t: d, c: k, args: [{ k: "field", rec: l, t: d, c: k, i: 0 }, { k: "local", i: 1 }], into: 0, same: [0] }],
    })) };
    return gi;
  }
  // `join all(map(characters(t), f), "")`, a text with each character
  // changed, as json printed writes a text with its escapes (I2029, GAPS
  // RP8). It made a list of the characters, a list of what f gave for each,
  // and joined that. It is one walk of the text instead, that joins only
  // where f changed a character: what lies between is copied at once, and a
  // text that f leaves as it was is given back itself.
  //
  //   joined(t, f, at, from, so far) =
  //     if at = size(t) then (if from = 0 then t else so far ++ t[from to at])
  //     else (next = after(t, at); c = t[at to next]; r = f(c)
  //       if r = c then joined(t, f, next, from, so far)
  //       else joined(t, f, next, next, so far ++ t[from to at] ++ r))
  //
  // f is asked in the same order, and once for each.
  function characterJoins() {
    const made = new Map<number, number>();
    const joinedOf = (mi: number): number => {
      const m = funcs[mi], had = made.get(mi);
      if (had !== undefined) return had;
      const ft = m.params[1] as FType, params: LType[] = ["text", ft, "i32", "i32", "text"];
      const l = (i: number): SExpr => ({ k: "local", i }), rt = (fn: string, ...args: SExpr[]): SExpr => ({ k: "rt", fn, args });
      const [t, f, at, from, sofar, next, c, r, tmp] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
      const gi = funcs.length, on = (from: number, so: SExpr): SExpr => ({ k: "call", fn: gi, tail: true, args: [l(t), l(f), l(next), l(from), so] });
      const eq = (x: SExpr, y: SExpr): SExpr => ({ k: "op", op: "beq", args: [x, y] }), kept = rt("text.concat", l(sofar), rt("text.bytes", l(t), l(from), l(at)));
      const step: SExpr = { k: "if", t: "text", cond: rt("text.equal", l(r), l(c)), then: on(from, l(sofar)), else: on(next, rt("text.concat", kept, l(r))) };
      funcs.push({
        ...m, name: "joined characters", params, result: "text", locals: [...params, "i32", "text", "text", ft], inner: true, binders: undefined,
        body: {
          k: "if", t: "text", cond: eq(l(at), rt("text.size", l(t))),
          then: { k: "if", t: "text", cond: eq(l(from), { k: "zero", t: "int32" }), then: l(t), else: kept },
          else: { k: "let", i: next, value: rt("text.after", l(t), l(at)), body: { k: "let", i: c, value: rt("text.bytes", l(t), l(at), l(next)), body: { k: "let", i: r, value: { k: "apply", fn: l(f), t: ft, args: [l(c)], tail: false, tmp }, body: step } } },
        },
      });
      made.set(mi, gi);
      return gi;
    };
    const sites = (e: SExpr): SExpr => {
      const r = mapKids(e, sites);
      if (r.k !== "rt" || r.fn !== "text.joinAll" || r.args[1].k !== "text" || r.args[1].v !== "") return r;
      const m = r.args[0], w = m.k === "call" && !m.cps ? funcs[m.fn] : undefined;
      if (m.k !== "call" || !w || w.multi || originalOf(w.def) !== PRELUDE_DEFS.map || w.params.length !== 2 || m.args.length !== 2) return r;
      const cs = m.args[0], ft = w.params[1];
      if (cs.k !== "rt" || cs.fn !== "text.characters" || typeof ft !== "object" || !("params" in ft) || ft.result !== "text") return r;
      const zero: SExpr = { k: "zero", t: "int32" };
      return { k: "call", fn: joinedOf(m.fn), tail: false, args: [cs.args[0], m.args[1], zero, zero, { k: "text", v: "" }] };
    };
    for (let i = 0, n = funcs.length; i < n; i++) funcs[i].body = sites(funcs[i].body);
  }
  // A walk down a text's characters, read in place (C281, GAPS round 21
  // MN2): mini's `item at(characters(t), 0, "")` and `all pass(characters(t),
  // p)` made a list of one-character texts to read the first, or each in
  // turn till one fails. A walker is a function that matches one input,
  // a list of texts, at its top and hands the rest of it on only to
  // itself in the same place; called on `characters(t)` it is called
  // instead on t and a byte position, the copy reading the character at
  // that position where the list's head was, the list's end where the
  // text ends. The walker stays, for its other callers. (Deforestation
  // again, Wadler 1990: the list was only ever taken apart.)
  // A call of `characters`, as written.
  function charactersCall(id: Id | undefined): boolean {
    const x = id ? code.nodes[id] : undefined, fn = x && isCall(x) ? code.nodes[x.fn] : undefined;
    return fn?.kind === "ref" && fn.target === TEXT_OPS.characters;
  }
  function textWalks() {
    const made = new Map<string, number>();
    const walkOf = (wi: number, k: number): number => {
      const key = `${wi}:${k}`;
      if (made.has(key)) return made.get(key)!;
      made.set(key, -1);
      const w = funcs[wi], d = w.params[k], b = w.body;
      if (!w || w.multi || closureCode.has(wi) || !isData(d) || d.cases.length !== 2) return -1;
      const c = d.cases.findIndex((x) => x.variant === CONS), nil = 1 - c;
      if (c < 0 || d.cases[nil].variant !== NIL || d.cases[c].fields.length !== 2) return -1;
      const head = d.cases[c].fields.findIndex((x) => x.t === "text"), tl = d.cases[c].fields.findIndex((x) => x.t === d);
      if (head < 0 || tl < 0) return -1;
      if (b.k !== "case" || b.scrut.k !== "local" || b.scrut.i !== k || !b.arms[c] || !b.arms[nil]) return -1;
      // The rest of the list: read off the cell, or a local let to it.
      const tails = new Set<number>(), s = b.s;
      let ok = true, reads = false;
      const of = (e: SExpr, sv: number, ts: Set<number>) => (e.k === "field" && e.rec.k === "local" && e.rec.i === sv && e.i === tl) || (e.k === "local" && ts.has(e.i));
      const scan = (e: SExpr) => {
        if (!ok) return;
        if (e.k === "local") { if (e.i === k || e.i === s || tails.has(e.i)) ok = false; return; }
        if ((e.k === "new" || e.k === "make") && e.into !== undefined && (e.into === k || e.into === s || tails.has(e.into))) { ok = false; return; }
        if (e.k === "field" && e.rec.k === "local" && e.rec.i === s) { if (e.i === tl) ok = false; else reads = true; return; }
        if (e.k === "let" && of(e.value, s, tails)) { tails.add(e.i); scan(e.body); return; }
        if (e.k === "call" && e.fn === wi && !e.cps && of(e.args[k], s, tails)) { e.args.forEach((a, j) => { if (j !== k) scan(a); }); return; }
        kids(e).forEach(scan);
      };
      b.arms.forEach((a) => a && scan(a));
      if (!ok) return -1;
      // t where the list was, the position last; the locals after the
      // inputs one further on.
      const p = w.params.length, at = (j: number) => (j < p ? j : j + 1);
      const params: LType[] = [...w.params.map((x, j) => (j === k ? "text" : x)), "i32"];
      const g: SFunc = { ...w, name: `${w.name}.characters`, params, locals: [...params, ...w.locals.slice(p)], inner: true, body: { k: "num", v: 0 } };
      const gi = funcs.push(g) - 1;
      made.set(key, gi);
      const t: SExpr = { k: "local", i: k }, pos: SExpr = { k: "local", i: p };
      const next = g.locals.push("i32") - 1, ch = g.locals.push("text") - 1;
      const s2 = at(s), tails2 = new Set([...tails].map(at));
      const rw = (e: SExpr): SExpr => {
        if (e.k === "field" && e.rec.k === "local" && e.rec.i === s2) return { k: "local", i: ch };
        if (e.k === "let" && tails2.has(e.i)) return rw(e.body);
        if (e.k === "call" && e.fn === wi && !e.cps && of(e.args[k], s2, tails2)) return { ...e, fn: gi, args: [...e.args.map((a, j) => (j === k ? t : rw(a))), { k: "local", i: next }] };
        return mapKids(e, rw);
      };
      const body = mapLocals(b, at) as Extract<SExpr, { k: "case" }>;
      const arm = rw(body.arms[c]!);
      g.body = {
        k: "if", t: b.result, cond: { k: "op", op: "beq", args: [pos, { k: "rt", fn: "text.size", args: [t] }] }, then: rw(body.arms[nil]!),
        else: { k: "let", i: next, value: { k: "rt", fn: "text.after", args: [t, pos] }, body: reads ? { k: "let", i: ch, value: { k: "rt", fn: "text.bytes", args: [t, pos, { k: "local", i: next }] }, body: arm } : arm },
      };
      return gi;
    };
    const sites = (e: SExpr): SExpr => {
      const r = mapKids(e, sites);
      if (r.k !== "call" || r.cps) return r;
      const k = r.args.findIndex((a) => a.k === "rt" && a.fn === "text.characters");
      const gi = k < 0 ? -1 : walkOf(r.fn, k);
      // The first position a number 0 on every target: an i32's zero is
      // `false` in JavaScript, which is never the size of an empty text,
      // so the walk went on past its end (prelude-laws-compiled's csv
      // rows of "", Check main 11-22).
      return gi < 0 ? r : { ...r, fn: gi, args: [...r.args.map((a, j) => (j === k ? (a as Extract<SExpr, { k: "rt" }>).args[0] : a)), { k: "zero", t: "int32" }] };
    };
    for (let i = 0; i < funcs.length; i++) funcs[i].body = sites(funcs[i].body);
  }
  // A list turned round onto another, a loop.
  function reverse(d: DType): number {
    const key = `reverse:${d.key}`;
    if (index.has(key)) return index.get(key)!;
    const g: SFunc = { def: d.def, name: `${d.name}.reverse`, params: [d, d], result: d, locals: [d, d], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const gi = funcs.push(g) - 1;
    index.set(key, gi);
    const cons = d.cases.findIndex((c) => c.variant === CONS), l: SExpr = { k: "local", i: 0 };
    g.body = { k: "case", scrut: l, s: 0, t: d, result: d, arms: d.cases.map((_, k): SExpr => (k !== cons ? { k: "local", i: 1 } : {
      k: "call", fn: gi, tail: true, args: [{ k: "field", rec: l, t: d, c: k, i: 1 }, { k: "new", t: d, c: k, args: [{ k: "field", rec: l, t: d, c: k, i: 0 }, { k: "local", i: 1 }] }],
    })) };
    return gi;
  }
  // changed(value, path, part) (L163, C100): the path is written out where
  // it is used (path of a chain of fields, item path, then path), so the
  // value is rebuilt along it: a field step makes the record again with
  // that field changed, an item step a function of its own that walks the
  // list to the item. A place that isn't there (an item past the end, a
  // field of another case) leaves the value as it was, as cells.ts
  // changeAt does.
  type PathStep = { field: Id } | { item: Id };
  function stepsOfPath(id: Id): PathStep[] {
    const n = code.nodes[id], head = isCall(n) ? code.nodes[n.fn] : undefined;
    const op = head?.kind === "ref" ? head.target : undefined;
    if (isCall(n) && op === CELL_OPS.path && n.args.length === 1) {
      const l = code.nodes[n.args[0]];
      if (l?.kind === "lambda" && l.params.length === 1) {
        const fields: PathStep[] = [];
        let b = code.nodes[l.body];
        for (; isCall(b) && b.args.length === 1; b = code.nodes[b.args[0]]) {
          const h = code.nodes[b.fn];
          if (h?.kind !== "ref" || code.nodes[h.target]?.kind !== "field") break;
          fields.unshift({ field: h.target });
        }
        if (b?.kind === "ref" && b.target === l.params[0]) return fields;
      }
    }
    if (isCall(n) && op === CELL_OPS.itemPath && n.args.length === 2) return [...stepsOfPath(n.args[0]), { item: n.args[1] }];
    if (isCall(n) && op === CELL_OPS.thenPath && n.args.length === 2) return [...stepsOfPath(n.args[0]), ...stepsOfPath(n.args[1])];
    throw new Refused("changes a value at a path that isn't written out where it's used (a chain of fields and items)");
  }
  function changed(n: Call, id: Id, env: Map<Id, number>, f: SFunc): SExpr {
    const t = stype(zonk(id)), xt = stype(zonk(n.args[2]));
    if (!t || !xt) throw new Refused(`changes ${whyNot(zonk(t ? n.args[2] : id))}`);
    const steps = stepsOfPath(n.args[1]);
    // Each item's position is worked out once, before the value is rebuilt.
    const lets: { i: number; value: SExpr }[] = [];
    const keep = (e: SExpr, lt: LType): SExpr => { const i = f.locals.push(lt) - 1; lets.push({ i, value: e }); return { k: "local", i }; };
    const v = keep(expr(n.args[0], env, f, false), t);
    const at = steps.map((s) => ("item" in s ? keep(expr(s.item, env, f, false), "int") : null));
    const x = keep(expr(n.args[2], env, f, false), xt);
    const body = along(v, t, steps, at, x, xt, f);
    return lets.reduceRight<SExpr>((e, l) => ({ k: "let", i: l.i, value: l.value, body: e }), body);
  }
  // set(field, record, value) (C106): the path is fields written in place
  // (the checker insists), so the record is made again along it with that
  // field changed, the way changed does for a path of fields.
  function setField(n: Call, id: Id, env: Map<Id, number>, f: SFunc): SExpr {
    const t = stype(zonk(id)), xt = stype(zonk(n.args[2]));
    if (!t || !xt) throw new Refused(`sets a field of ${whyNot(zonk(t ? n.args[2] : id))}`);
    const path = fieldPath(code, n.args[0]);
    if (!path) throw new Refused("sets a field that isn't written in place");
    const vl = f.locals.push(t) - 1, xl = f.locals.push(xt) - 1;
    const body = along({ k: "local", i: vl }, t, path.map((field) => ({ field })), path.map(() => null), { k: "local", i: xl }, xt, f);
    return { k: "let", i: vl, value: expr(n.args[1], env, f, false), body: { k: "let", i: xl, value: expr(n.args[2], env, f, false), body } };
  }
  // v (a local) of type t with the place at steps changed to x. `at` holds
  // the item steps' positions, as expressions g can read.
  function along(v: SExpr, t: LType, steps: PathStep[], at: (SExpr | null)[], x: SExpr, xt: LType, g: SFunc): SExpr {
    if (!steps.length) return x;
    const [s, ...rest] = steps, inner = (part: SExpr, pt: LType): SExpr => {
      const i = g.locals.push(pt) - 1;
      return { k: "let", i, value: part, body: along({ k: "local", i }, pt, rest, at.slice(1), x, xt, g) };
    };
    if ("field" in s) {
      const fi = fieldIndex(code, s.field);
      if (isRecord(t)) return { k: "make", t, args: t.fields.map((fl, j) => (j === fi ? inner({ k: "get", rec: v, t, i: j }, fl.t) : { k: "get", rec: v, t, i: j })) };
      if (isData(t)) {
        const c = t.cases.findIndex((cs) => (code.nodes[cs.variant] as NodeOf<"variant">).fields.includes(s.field));
        if (c < 0) throw new Refused(`changes ${nm(s.field)} of a value without it`);
        const sl = g.locals.push(t) - 1, sv: SExpr = { k: "local", i: sl };
        const arms = t.cases.map((cs, k): SExpr => (k !== c ? sv : { k: "new", t, c, args: cs.fields.map((fl, j) => (j === fi ? inner({ k: "field", rec: sv, t, c, i: j }, fl.t) : { k: "field", rec: sv, t, c, i: j })) }));
        return { k: "case", scrut: v, s: sl, t, arms, result: t };
      }
      throw new Refused(`changes ${nm(s.field)} of something that isn't a record`);
    }
    const ci = isData(t) ? t.cases.findIndex((c) => c.variant === CONS) : -1;
    if (!isData(t) || ci < 0) throw new Refused("changes an item of something that isn't a List");
    // A function of its own: the list, the position, the later positions
    // and the part; it walks to the item and makes the list again up to it.
    const later = at.slice(1).filter((a): a is SExpr => !!a);
    const params: LType[] = [t, "int", ...later.map(() => "int" as LType), xt];
    const h: SFunc = { def: t.def, name: `${t.name}.changed`, params, result: t, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, inner: true };
    const hi = funcs.push(h) - 1;
    const loc = (i: number): SExpr => ({ k: "local", i }), l = loc(0), pos = loc(1);
    let p = 2;
    const at2 = at.slice(1).map((a) => (a ? loc(p++) : null)), x2 = loc(p);
    const item = t.cases[ci].fields[0].t, sl = h.locals.push(t) - 1, cell: SExpr = loc(sl);
    const head: SExpr = { k: "field", rec: cell, t, c: ci, i: 0 }, tl: SExpr = { k: "field", rec: cell, t, c: ci, i: 1 };
    const hl = h.locals.push(item) - 1;
    const here: SExpr = { k: "let", i: hl, value: head, body: { k: "new", t, c: ci, args: [(() => { const r = along(loc(hl), item, rest, at2, x2, xt, h); return r; })(), tl] } };
    const on: SExpr = { k: "new", t, c: ci, args: [head, { k: "call", fn: hi, args: [tl, { k: "rt", fn: "int.sub", args: [pos, { k: "int", v: 1n }] }, ...at2.filter((a): a is SExpr => !!a), x2], tail: false }] };
    const less = (y: bigint): SExpr => ({ k: "rt", fn: "int.less", args: [pos, { k: "int", v: y }] });
    h.body = { k: "case", scrut: l, s: sl, t, result: t, arms: t.cases.map((_, k): SExpr => (k !== ci ? l : { k: "if", cond: less(0n), then: l, else: { k: "if", cond: less(1n), then: here, else: on, t }, t })) };
    return { k: "call", fn: hi, args: [v, at[0]!, ...later, x], tail: false };
  }
  // seeded(seed, body) (C106): the generator's words as the body found
  // them are kept, it's seeded, the body runs, and they're put back, so an
  // outer seeded goes on where it was. random() is rand.next.
  function seeded(n: Call, id: Id, env: Map<Id, number>, f: SFunc, sim: false | "wasm" = false): SExpr {
    const t = stype(zonk(id));
    if (!t || n.args.length !== 2) throw new Refused(`seeds Random around ${whyNot(zonk(id))}`);
    const lam = code.nodes[n.args[1]];
    const body = lam?.kind === "lambda" && lam.params.length === 0 ? expr(lam.body, env, f, false)
      : (() => { const ft = stype(zonk(n.args[1])); if (!ft || !isFn(ft)) throw new Refused("seeds Random around a function it can't call"); return { k: "apply", fn: expr(n.args[1], env, f, false), t: ft, args: [], tail: false, tmp: f.locals.push(ft) - 1 } as SExpr; })();
    const keep = [0, 1, 2, 3].map(() => f.locals.push("f64") - 1), seedL = f.locals.push("f64") - 1, done = f.locals.push("f64") - 1, v = f.locals.push(t) - 1;
    const rt = (fn: string, ...args: SExpr[]): SExpr => ({ k: "rt", fn, args });
    // Where the program handles Random too (C183): the seeded generator is
    // the nearest handler while the body runs, so a handler of the
    // program's further out doesn't answer its draws (core-rt.ts
    // `seeded.in`, `seeded.out`, however the body ends).
    const own = tailOps.get(RANDOM_OP) === RANDOM;
    const ran: SExpr = !own ? body : { k: "let", i: f.locals.push("i32") - 1, value: { k: "rt", fn: `seeded.in:${RANDOM}`, args: [], host: { t: "i32", partial: false } },
      body: { k: "released", body, release: { k: "rt", fn: `seeded.out:${RANDOM}`, args: [], host: { t: "i32", partial: false } }, t, st: f.locals.push("i32") - 1 } };
    const seedV = f.locals.push("f64") - 1;
    const simmed: SExpr = !sim ? ran : simBegun({ k: "local", i: seedV }, ran, t, f);
    const lets: [number, SExpr][] = [
      ...keep.map((l, k): [number, SExpr] => [l, rt(`rand.s${k}`)]),
      [seedV, expr(n.args[0], env, f, false)],
      [seedL, rt("rand.seed", { k: "local", i: seedV })],
      [v, simmed],
      [done, rt("rand.restore", ...keep.map((l): SExpr => ({ k: "local", i: l })))],
    ];
    // The let of the body's value is marked: a body with several answers
    // keeps its own generator from answer to answer (cps, seededAround).
    return lets.reduceRight<SExpr>((e, [i, value]) => ({ k: "let", i, value, body: e, ...(i === v ? { seeded: true as const } : {}) }), { k: "local", i: v });
  }
  // value of(o): o's value if it's some, no answer if it's none.
  function valueOf(n: Call, id: Id, env: Map<Id, number>, f: SFunc): SExpr {
    const d = stype(zonk(n.args[0])), t = stype(zonk(id));
    if (!d || !isData(d) || !t) throw new Refused(`takes the value of ${whyNot(zonk(d ? id : n.args[0]))}`);
    const s = f.locals.push(d) - 1, some = d.cases.findIndex((c) => c.variant === SOME);
    return { k: "case", scrut: expr(n.args[0], env, f, false), s, t: d, result: t, arms: d.cases.map((_, ci): SExpr => (ci === some ? { k: "field", rec: { k: "local", i: s }, t: d, c: ci, i: 0 } : { k: "fail" })) };
  }

  // first(() => with fuel(n, () => body), () => otherwise), and nothing
  // else made of those two. With `data`, with fuel(n, () => body) alone
  // too: running out is no answer, as in the evaluator, for the nearest
  // first (or the caller) to see.
  function budget(n: Call, id: Id, env: Map<Id, number>, f: SFunc): SExpr {
    const thunk = (x: Id | undefined) => { const l = x && code.nodes[x]; return l && l.kind === "lambda" && !l.params.length ? l.body : null; };
    const alone = !!opts.data && (code.nodes[n.fn] as NodeOf<"ref">).target === S.fuel;
    const action = alone ? null : thunk(n.args[0]), otherwise = alone ? null : thunk(n.args[1]);
    const inner = alone ? n : action ? code.nodes[action] : null;
    const head = isCall(inner) ? code.nodes[inner.fn] : null;
    const who = opts.data ? "this profile" : "a shader";
    const shape = `only as a budget, ${opts.data ? `with fuel(n, () => …) or ${BUDGET}` : BUDGET}`;
    if ((!alone && ((code.nodes[n.fn] as NodeOf<"ref">).target !== S.first || !action || !otherwise)) || !isCall(inner) || head?.kind !== "ref" || head.target !== S.fuel || inner.args.length !== 2)
      throw new Refused(`uses first or with fuel, which ${who} takes ${shape}`);
    // An effect answered later whose case keeps the rest, performed in the
    // budget's body: refused as inside any first (I583, I820), since the
    // budget's answer is taken before that rest runs.
    const bt0 = alone ? undefined : zonk(n.args[0]), kept = bt0?.t === "fn" ? bt0.eff.effs.find(notAroundSeveral) : undefined;
    if (kept) throw new Refused(`performs ${nm(kept)} inside first, its handler outside (not lowered yet, I583)`);
    // A number written down, rounded to Float32 maybe (NUMBERS.md).
    const rounded = code.nodes[inner.args[0]];
    const under = isCall(rounded) && code.nodes[rounded.fn]?.kind === "ref" && (code.nodes[rounded.fn] as NodeOf<"ref">).target === S.float32 && rounded.args.length === 1;
    const amount = under ? code.nodes[(rounded as Call).args[0]] : rounded, body = thunk(inner.args[1]);
    if (!body) throw new Refused(`uses with fuel, which ${who} takes ${shape}`);
    const written = amount?.kind === "lit" && typeof amount.value === "number";
    if (!written && !opts.data) throw new Refused(`has a budget that isn't a number written down (a shader's bound is fixed when it's built)`);
    const v = !written ? 0 : under ? Math.fround(amount.value as number) : amount.value as number;
    if (written && !(v >= 0 && v <= MAX_FUEL && Math.fround(v) === v)) throw new Refused(`has a budget of ${v} (${opts.data ? "this profile's" : "a shader's"} is a number from 0 to ${MAX_FUEL})`);
    // A budget worked out as the program runs (C367): worked out first, on
    // the fuel outside, then the budget starts at 0 and its body sets the
    // fuel to it. One below 0 starts at 0, which runs out at the first step
    // as the evaluator's does.
    let given: { i: number; value: SExpr } | null = null;
    if (!written) {
      const at = inner.args[0], st = stype(zonk(at));
      if (st !== "f64" && st !== "int") throw new Refused(`has a budget whose number is ${OTHER}`);
      const raw = expr(at, env, f, false), x: SExpr = st === "int" ? { k: "op", op: "itof", args: [raw] } : raw;
      const i = f.locals.push("f64") - 1, y = f.locals.push("f64") - 1, l: SExpr = { k: "local", i: y };
      given = { i, value: { k: "let", i: y, value: x, body: { k: "if", cond: { k: "op", op: "less", args: [l, { k: "num", v: 0 }] }, then: { k: "num", v: 0 }, else: l, t: "f64" } } };
    }
    const sets = (b: SExpr): SExpr => given ? { k: "let", i: f.locals.push("f64") - 1, value: { k: "rt", fn: "fuel.swap", args: [{ k: "local", i: given.i }] }, body: b } : b;
    const around = (b: SExpr): SExpr => given ? { k: "let", i: given.i, value: given.value, body: b } : b;
    const t = stype(zonk(id));
    if (!t) throw new Refused(`has a budget whose value is ${OTHER}`);
    const save = f.locals.push("f64") - 1, res = f.locals.push(t) - 1;
    const outer = underBudget;
    underBudget = true;
    let inside: SExpr;
    try { inside = expr(body, env, f, false); } finally { underBudget = outer; }
    if (alone || !opts.data) return around({ k: "budget", n: v, body: sets(inside), otherwise: alone ? { k: "fail" } : expr(otherwise!, env, f, false), t, save, res });
    // With `data`: the body's first answer, if it has one, is optional's,
    // so a body with no answer gives `otherwise` as running out does (as in
    // the evaluator, where first sees no answer either way), and a body with
    // several answers is a search like any other's (C137c14). `otherwise`
    // runs after the budget, outside it, as there.
    const ot = stype({ t: "con", id: OPTIONAL, args: [zonk(id)] });
    if (!ot || !isData(ot)) throw new Refused(`has a budget whose value is ${OTHER}`);
    const some = ot.cases.findIndex((c) => c.variant === SOME), none = ot.cases.findIndex((c) => c.variant === NONE);
    const found: SExpr = { k: "search", kind: "optional", body: inside, res: f.locals.push(t) - 1, t: ot, bt: t, ...(opts.host ? { spent: true as const } : {}) };
    const ran: SExpr = { k: "budget", n: v, body: sets(found), otherwise: { k: "new", t: ot, c: none, args: [] }, t: ot, save, res: f.locals.push(ot) - 1 };
    const s = f.locals.push(ot) - 1;
    return around({ k: "case", scrut: ran, s, t: ot, result: t, arms: ot.cases.map((_, ci): SExpr => (ci === some ? { k: "field", rec: { k: "local", i: s }, t: ot, c: ci, i: 0 } : expr(otherwise!, env, f, false))) });
  }

  // A root that may not finish is refused as a place to start, even when
  // it was lowered to be called from under a budget.
  const unstarted = new Map<Id, string>();
  // map parts, zip parts and total: the function applied to each part, as
  // the record's fields would be written by hand. A part that is already
  // an expression (the record was just built) is used as it is; otherwise
  // the record goes in a local first, so it's computed once.
  function parts(n: Call, env: Map<Id, number>, f: SFunc): SExpr {
    const target = (code.nodes[n.fn] as NodeOf<"ref">).target;
    const recs = target === S.total ? n.args : n.args.slice(1);
    const t = stype(zonk(recs[0]));
    if (t !== "f64" && (!t || !isRecord(t) || t.fields.some((x) => x.t !== "f64"))) throw new Refused(`takes the parts of something that isn't a record of Float64s`);
    const lets: { i: number; value: SExpr }[] = [];
    const partsOf = (id: Id): SExpr[] => {
      const e = expr(id, env, f, false);
      if (t === "f64") return [e];
      if (e.k === "make") return e.args;
      let rec = e;
      if (e.k !== "local") { const i = f.locals.push(t) - 1; lets.push({ i, value: e }); rec = { k: "local", i }; }
      return t.fields.map((_, j) => ({ k: "get", rec, t, i: j }));
    };
    const ps = recs.map(partsOf);
    const width = ps[0].length;
    let out: SExpr;
    if (target === S.total) out = ps[0].reduce((a, b) => ({ k: "op", op: "add", args: [a, b] }));
    else {
      const fnId = n.args[0], fnNode = code.nodes[fnId];
      const each = (j: number): SExpr => {
        const xs = ps.map((p) => p[j]);
        if (fnNode.kind === "lambda") {
          if (fnNode.params.length !== xs.length) throw new Refused("applies a function to the wrong number of inputs");
          let inner = new Map(env);
          const ls = fnNode.params.map((p, k) => { const i = f.locals.push("f64") - 1; inner = new Map(inner).set(p, i); return { i, value: xs[k] }; });
          return ls.reduceRight<SExpr>((body, l) => ({ k: "let", i: l.i, value: l.value, body }), expr(fnNode.body, inner, f, false));
        }
        if (fnNode.kind === "ref" && scalarOp(fnNode.target)) { const e = { k: "op" as const, op: scalarOp(fnNode.target)!, args: xs }; return searchIn === f ? noneThere(f, e, !!opts.shader) : opts.shader ? e : checked(f, e, trying ? "flag" : false); }
        if (fnNode.kind === "ref" && code.nodes[fnNode.target]?.kind === "def") return { k: "call", fn: func(fnNode.target), args: xs, tail: false };
        throw new Refused("takes the parts with a function that isn't written here (that needs closures)");
      };
      const results = Array.from({ length: width }, (_, j) => each(j));
      out = t === "f64" ? results[0] : { k: "make", t, args: results };
    }
    return lets.reduceRight<SExpr>((body, l) => ({ k: "let", i: l.i, value: l.value, body }), out);
  }

  // A root no call fixes the types of, generic over numbers (a literal is
  // some Number, WHAT-NUMBER-MEANS.md), is lowered at Float64: the default
  // Haskell gives an ambiguous number at the top.
  const defaults = (r: Id): At => {
    const raw = info.typeOf.get(r) && info.subst.zonk(info.typeOf.get(r)!);
    const s = info.subst;
    const out = new Map(raw ? [...new Set(vars(raw))].filter((v) => s.numbers.has(v) || s.arith.has(v)).map((v): [number, Type] => [v, { t: "con", id: NUMBER, args: [] }]) : []);
    // A shader's root as the program given typed it, where checking the
    // passes' program again left a variable (a draw's fragment lifted with
    // what its vertex read, gpu-draws.ts: an input it ignores).
    const was = opts.shader && asGiven.typeOf.get(r) && asGiven.subst.zonk(asGiven.typeOf.get(r)!);
    const match = (now: Type, then: Type): void => {
      if (now.t === "var") { if (then.t !== "var" && !out.has(now.v)) out.set(now.v, then); }
      else if (now.t === "con" && then.t === "con" && now.id === then.id) now.args.forEach((a, j) => then.args[j] && match(a, then.args[j]));
      else if (now.t === "fn" && then.t === "fn" && now.params.length === then.params.length) { now.params.forEach((p, j) => match(p, then.params[j])); match(now.ret, then.ret); }
    };
    if (raw && was) match(raw, was);
    return out;
  };
  code = steadied(code);
  for (const r of roots) {
    const from = funcs.length, shaped = shapes.length;
    const raw = info.typeOf.get(r) && info.subst.zonk(info.typeOf.get(r)!), given = defaults(r);
    rootVars = new Set(raw ? vars(raw).filter((v) => !given.has(v)) : []);
    // `stepped` (C61 d′): each root is run under a budget the caller sets,
    // as a page's step budget runs a map's function on the GPU.
    underBudget = !!opts.stepped;
    try { func(r, given); several_(from); modCons(from); } catch (e) {
      if (!(e instanceof Refused)) throw e;
      if (funcs.length > from && index.get(r) !== undefined && index.get(r)! >= from) {
        // Refused making its searches: undo it, and what was lowered with it.
        funcs.splice(from);
        shapes.splice(shaped);
        for (const [d2, j] of index) if (j >= from) index.delete(d2);
        for (const j of closureCode) if (j >= from) closureCode.delete(j);
        for (const j of passingCode) if (j >= from) passingCode.delete(j);
        refused.set(r, e.message);
      } else if (!refused.has(r)) unstarted.set(r, e.message.replace(`calls ${nm(r)}, which `, ""));
    } finally { underBudget = false; }
  }
  for (const [r, why] of unstarted) if (!refused.has(r)) refused.set(r, why);
  finishStreams();
  if (opts.data) { characterJoins(); textWalks(); }
  if (opts.data) roundedAway(funcs, (g, j) => !!(g.inner || g.piece || g.multi || g.answer || g.value) || closureCode.has(j) || passingCode.has(j), choosing);
  funcs.forEach((g, j) => { g.body = tidied(g, j).body; });
  // A definition whose type has no Choice may still have no answer where
  // it is lowered: a generic one at a type whose divide has none at 0, as
  // `d(x, y) = x / y` at Rational (I830). Its calls are then partial, as
  // the evaluator's are, so a first around them gives its else.
  // Only no answer counts here, from a call of a definition whose type has
  // a Choice outside any first: an abort is in the type already.
  const noAnswer = (e: SExpr): boolean => (e.k === "attempt" ? noAnswer(e.ok) || noAnswer(e.otherwise) : (e.k === "call" && choosing.has(funcs[e.fn])) || kids(e).some(noAnswer));
  if (opts.data) for (let more = true; more;) {
    more = false;
    funcs.forEach((g, j) => { if (!g.partial && !g.inner && !g.piece && !g.multi && !g.answer && !g.value && !closureCode.has(j) && !passingCode.has(j) && noAnswer(g.body)) { more = g.partial = true; choosing.add(g); } });
  }
  // Every closure `derivative` may be asked of carries its derivative, or
  // the evaluator's derive is lowered instead (I245).
  if (derivedKeys.size) {
    const uncarried = (e: SExpr): boolean => (e.k === "closure" && e.d === undefined && !derivedCode.has(e.fn) && derivedKeys.has(plainKey(e.t))) || kids(e).some(uncarried);
    if (funcs.some((g) => uncarried(g.body))) throw new Uncarried();
  }
  // The function types whose closures carry a derivative's maker, and
  // the type it makes (I245): WebAssembly's and C's closures of one hold
  // it after their code.
  const derived = new Map([...fns.values()].flatMap((t): [string, FType][] => (derivedKeys.has(plainKey(t)) ? [[t.key, derivativeType(t)]] : [])));
  // Refusals by definition; those of one specialization stay inside.
  const niche = opts.data ? niches(funcs, [...records.values()], [...datas.values()], [...arrays.values()], [...fns.values()], shapes, [...tables.values()]) : new Set<string>();
  const ir: CoreIR = { stops: sites, funcs, refused: new Map([...refused].filter(([k]) => !k.includes("|"))), records: [...records.values()], data: [...datas.values()].filter((d) => !niche.has(d.key)), arrays: [...arrays.values()], tables: [...tables.values()], fns: [...fns.values()], shapes, code, info, escapes: escapes.map((e) => stype({ t: "con", id: e, args: [] }) as DType), rounded, ...(opts.shader && !opts.data ? { shader: true as const } : {}), ...(!opts.data ? { int32: true as const } : {}), ...(awayMaps.length ? { awayMaps } : {}), ...(drawSites.length ? { drawSites } : {}), ...(sharedSites.length ? { sharedSites } : {}), ...(nearSites.length ? { nearSites } : {}), ...(threadSites.length ? { threadSites } : {}), ...(derived.size ? { derived } : {}) };
  // A record's Int field proved to fit 32 bits, stored as a machine word
  // (C150e): WebAssembly and C, not core JS, whose values the host reads.
  // A record a loop carries, its fields as values of their own (C68a); a
  // shader's records are its own values (vectors, structs) already.
  // A function written where a definition is called, called directly in
  // that definition's own copy (C30 s2c1), on the core IR's JavaScript.
  // A known record of functions given to a definition, read and called
  // directly in that definition's own copy (C224, known-records.ts).
  if (opts.data && !envSet("NO_KNOWN_RECORDS")) knownRecords(ir);
  // A record's field read and written by the same choice, in one place, so
  // what is written has one holder (OB1).
  if (opts.data && !envSet("NO_RECORD_UPDATES")) recordUpdates(ir);
  if (opts.data && (opts.host || opts.closureArgs)) closureArgs(ir);
  if (opts.data) unreadInputs(ir);
  if (opts.data) loopRecords(ir);
  if (opts.data && !opts.host) { machineWords(ir); wideProducts(ir); }
  // The fuel is endless outside a budget, so where no budget is set
  // (`with fuel`, or the fuel a search outside one swaps in) nothing
  // spends it (C171): no count per call of a function that may not end.
  // A shader keeps its own (its loops must end).
  const setsFuel = (e: SExpr): boolean => e.k === "budget" || (e.k === "rt" && e.fn.startsWith("fuel.") && e.fn !== "fuel.get") || kids(e).some(setsFuel);
  if (opts.data && !funcs.some((f) => setsFuel(f.body))) for (const f of funcs) f.spends = false;
  // A Float64 checked finite once where it can't fail again (C207h).
  if (opts.data && !envSet("NO_FINITE")) finiteChecks(ir);
  if (defunc) defunctionalise(ir);
  return ir;
}

// A stop where a number rounded to 0 (`rounds`) is no answer in a function a
// search calls, as on the evaluator: first(inverse square(x), else 3) is 3
// where x · x is 0 (I2038). Elsewhere it stays a stop, and costs nothing.
function roundedAway(funcs: SFunc[], fixed: (g: SFunc, j: number) => boolean, choosing: WeakSet<SFunc>): void {
  const has = (e: SExpr): boolean => (e.k === "op" && !!e.rounds) || kids(e).some(has);
  if (!funcs.some((g) => has(g.body))) return;
  const asked = new Set<number>();
  const go = (e: SExpr, inSearch: boolean): void => {
    if (inSearch && (e.k === "call" || e.k === "closure") && !asked.has(e.fn)) { asked.add(e.fn); go(funcs[e.fn].body, true); }
    if (e.k === "attempt" || e.k === "search") { const body = e.body; for (const x of kids(e)) go(x, inSearch || x === body); } else for (const x of kids(e)) go(x, inSearch);
  };
  for (const g of funcs) go(g.body, false);
  const fail = (e: SExpr): SExpr => (e.k === "op" && e.rounds ? { k: "fail" } : mapKids(e, fail));
  const none = (e: SExpr): boolean => (e.k === "attempt" ? none(e.ok) || none(e.otherwise) : (e.k === "op" && !!e.rounds) || (e.k === "call" && made.has(e.fn)) || kids(e).some(none));
  // And what calls one, outside a search of its own.
  const made = new Set<number>();
  for (let more = true; more;) {
    more = false;
    for (const j of asked) {
      const g = funcs[j];
      if (made.has(j) || (!g.partial && fixed(g, j)) || !none(g.body)) continue;
      made.add(j);
      more = true;
    }
  }
  for (const j of made) { const g = funcs[j]; g.body = fail(g.body); g.partial = true; choosing.add(g); }
}

// A Float64 is finite (L125c2, FLOAT-VALUES-2026-11-01.md §2), on
// WebAssembly and C as on the evaluator (run.ts finiteFloat) and compiled
// JavaScript (runtime.js $fin): the reasons a program stops, by number.
export { STOPS };
const [DIV0, MOD0, SQRT, LOG, POW0, POWNEG, OVERFLOW] = STOPS.map((_, i) => i);

// The checks for a Float64 operation the program calls (`call`, made in
// f), as it is lowered. No answer is checked on the argument, unless it's
// a literal that can't be one; an overflow late, where it could vanish or
// decide something: a comparison (less, equal, compare), a divisor, exp
// and atan2 (which turn ∞ into finite values), show, range and a
// conversion. Through + − · IEEE keeps it ∞ or NaN, so a chain is checked
// once, and one nothing uses isn't reported. Only the program's own
// operations are checked: the lowering's own arithmetic (equal's nearness,
// which subtracts) is left alone. A shader has no checks: a GPU can't stop.
// Unlike on the evaluator and in compiled JavaScript, the stop isn't an
// Abort a handler in the program gets: it ends the program.
const num = (v: number): SExpr => ({ k: "num", v });
const op = (o: Op, ...args: SExpr[]): SExpr => ({ k: "op", op: o, args });
// The stop's site (C143, stops.ts): which node it is lowered from, set by
// lowerScalar while it lowers one.
let stopSite: () => number = () => -1;
const stopWith = (i: number): SExpr => op("stop", num(i + SITES * (stopSite() + 1)));
const stop = stopWith;
const iff = (cond: SExpr, then: SExpr, otherwise: SExpr): SExpr => ({ k: "if", cond, then, else: otherwise, t: "f64" });
// When bad, the stops in why; otherwise ok.
const guard = (bad: SExpr, why: SExpr, ok: SExpr): SExpr => ({ k: "if", cond: bad, then: why, else: ok, t: "f64", check: true });
// e without its checks: what a GPU runs, which can't stop.
// Optional Float64 and Extended Float64 as one f64 (L125e,
// FLOAT-VALUES-2026-11-01.md §4, Rust's niche): every Float64 is finite
// (L125a), so the f64s that aren't are free for the other cases. Extended's
// infinities are IEEE's ±∞ and its finite(x) is x; Optional's none is NaN
// and its some(x) is x, so Optional (Extended Float64) is one f64 too.
// Made after lowering, over what it made: a value of a case is its f64, a
// match tests which f64 it is, and every type that held one holds an f64
// instead. Gives the keys of the data types no longer used.
type Niche = { values: number[]; test: (c: number, x: SExpr) => SExpr };
function niches(funcs: SFunc[], records: RType[], datas: DType[], arrays: AType[], fns: FType[], shapes: Shape[], tables: TType[] = []): Set<string> {
  const plain = (t: LType) => t === "f64";
  const op = (o: Op, ...args: SExpr[]): SExpr => ({ k: "op", op: o, args });
  const is = (x: SExpr, v: number): SExpr => op("equal", x, { k: "num", v });
  const found = new Map<string, Niche>();
  const fits = (t: LType) => plain(t) || (typeof t === "object" && found.has((t as DType).key));
  // One already holding NaN (an Optional's none) leaves none for another:
  // some(none) and none would be the same f64.
  const nan = (t: LType) => typeof t === "object" && !!found.get((t as DType).key)?.values.some((v) => Number.isNaN(v));
  for (let more = true; more;) {
    more = false;
    for (const d of datas) {
      if (found.has(d.key)) continue;
      const v = (id: Id) => d.cases.findIndex((c) => c.variant === id), [none, some] = [v(NONE), v(SOME)];
      const [minus, fin, plus] = [v(EXTENDED_V.minus), v(EXTENDED_V.finite), v(EXTENDED_V.plus)];
      if (d.cases.length === 2 && none >= 0 && some >= 0 && !d.cases[none].fields.length && d.cases[some].fields.length === 1 && fits(d.cases[some].fields[0].t) && !nan(d.cases[some].fields[0].t)) {
        // x = x for every f64 but NaN.
        found.set(d.key, { values: d.cases.map((_, c) => (c === none ? NaN : 0)), test: (c, x) => (c === some ? op("equal", x, x) : op("not", op("equal", x, x))) });
        more = true;
      } else if (d.cases.length === 3 && minus >= 0 && fin >= 0 && plus >= 0 && d.cases[fin].fields.length === 1 && plain(d.cases[fin].fields[0].t)) {
        found.set(d.key, { values: d.cases.map((_, c) => (c === minus ? -Infinity : c === plus ? Infinity : 0)), test: (c, x) => (c === minus ? is(x, -Infinity) : c === plus ? is(x, Infinity) : op("and", op("not", is(x, -Infinity)), op("not", is(x, Infinity)))) });
        more = true;
      }
    }
  }
  const keys = new Set(found.keys());
  if (!keys.size) return keys;
  const on = (t: LType | undefined): t is DType => !!t && typeof t === "object" && isData(t) && keys.has(t.key);
  const ty = (t: LType): LType => (on(t) ? "f64" : t);
  // The case with a field: its value is the field's.
  const full = (d: DType) => d.cases.findIndex((c) => c.fields.length === 1);
  // Those whose field is an f64 as written, not another of these types.
  const direct = new Set(datas.filter((d) => keys.has(d.key) && plain(d.cases[full(d)].fields[0].t)).map((d) => d.key));
  // A field that overflowed is carried as an ∞ or a NaN until it is used
  // (L218), and here one of them is another case: Optional's none is NaN,
  // Extended's infinities ±∞. So it goes in as the other one, which stops
  // where it is used all the same (I2013: `some(∞ − ∞)` was none, `finite(∞)`
  // plus infinity). An Extended in an Optional leaves neither: that stops.
  const kept = (f: SFunc, t: DType, x: SExpr): SExpr => {
    if (!direct.has(t.key)) return held(f, x, (l) => (lit(l) !== null ? l : guard(op("not", op("equal", l, l)), stopWith(OVERFLOW), l)));
    const other = found.get(t.key)!.values.some((v) => Number.isNaN(v)) ? Infinity : NaN;
    return held(f, x, (l) => (lit(l) !== null ? l : guard(op("not", isFinite(l)), { k: "num", v: other }, l)));
  };
  // A host still gives and gets these as data: a function it calls with
  // one in its type keeps that type, as a wrapper around the function on
  // f64s (which becomes inner).
  const outer = funcs.flatMap((f, i) => (!f.inner && !f.budgeted && !f.multi && [...f.params, f.result].some(on) ? [{ i, params: f.params, result: f.result }] : []));
  for (const r of records) r.fields.forEach((x) => { x.t = ty(x.t); });
  for (const d of datas) d.cases.forEach((c) => c.fields.forEach((x) => { x.t = ty(x.t); }));
  for (const a of arrays) a.item = ty(a.item);
  for (const h of tables) h.value = ty(h.value);
  for (const t of [...fns, ...shapes.map((sh) => sh.t)]) { t.params = t.params.map(ty); t.result = ty(t.result); }
  for (const sh of shapes) sh.caps = sh.caps.map(ty);
  for (const f of funcs) {
    const named = (x: SExpr, body: (l: SExpr) => SExpr): SExpr => {
      if (x.k === "local") return body(x);
      const i = f.locals.push("f64") - 1;
      return { k: "let", i, value: x, body: body({ k: "local", i }) };
    };
    const walk = (e0: SExpr): SExpr => {
      // Two values' cases compared (equal and compare do it): the same
      // answer to each case's test.
      if (e0.k === "op" && e0.op === "beq" && e0.args.every((a) => a.k === "tag" && on(a.t))) {
        const [a, b] = e0.args as Extract<SExpr, { k: "tag" }>[], t = a.t, n = found.get(t.key)!;
        return named(walk(a.rec), (x) => named(walk(b.rec), (y) => t.cases.slice(1).reduce<SExpr>((acc, _, c) => op("and", acc, op("beq", n.test(c + 1, x), n.test(c + 1, y))), op("beq", n.test(0, x), n.test(0, y)))));
      }
      const e = mapKids(e0, walk);
      switch (e.k) {
        case "new": return on(e.t) ? (e.c === full(e.t) ? kept(f, e.t, e.args[0]) : { k: "num", v: found.get(e.t.key)!.values[e.c] }) : e;
        case "field": return on(e.t) ? e.rec : e;
        case "tag": if (on(e.t)) throw new Error(`a case's number of ${e.t.name}, held as an f64`); return e;
        case "case": {
          const result = ty(e.result);
          if (!on(e.t)) return { ...e, result };
          const n = found.get(e.t.key)!, x: SExpr = { k: "local", i: e.s };
          // A missing arm is one the checker rules out.
          const arm = (c: number): SExpr => e.arms[c] ?? { k: "zero", t: result };
          const last = e.arms.length - 1;
          const body = e.arms.slice(0, -1).reduceRight<SExpr>((rest, _, c) => ({ k: "if", cond: n.test(c, x), then: arm(c), else: rest, t: result }), arm(last));
          return { k: "let", i: e.s, value: e.scrut, body };
        }
        case "if": case "budget": case "attempt": case "world": case "handle": case "released": case "zero": return { ...e, t: ty(e.t) } as SExpr;
        // C's together and race are made from their types (c.ts), so
        // their answer is held as the actions' is.
        case "rt": return e.host && on(e.host.t) && e.fn.startsWith("fbranches:") ? { ...e, host: { ...e.host, t: "f64" } } : e;
        default: return e;
      }
    };
    f.body = walk(f.body);
    f.params = f.params.map(ty);
    f.locals = f.locals.map(ty);
    f.result = ty(f.result);
    if (f.answer) f.answer = ty(f.answer);
  }
  // The wrappers, which see the data types: a value's f64 from its case,
  // and back.
  const used = new Set<string>();
  for (const { i, params, result } of outer) {
    const f = funcs[i], loc = (j: number): SExpr => ({ k: "local", i: j });
    const w: SFunc = { def: f.def, name: f.name, params, result, locals: [...params], body: { k: "num", v: 0 }, spends: false, budgeted: false, ...(f.partial ? { partial: true } : {}) };
    f.inner = true;
    f.name = `${f.name}.f64`;
    const args = params.map((t, j): SExpr => {
      if (!on(t)) return loc(j);
      used.add(t.key);
      const s2 = w.locals.push(t) - 1;
      return { k: "case", scrut: loc(j), s: s2, t, result: "f64", arms: t.cases.map((_, c): SExpr => (c === full(t) ? { k: "field", rec: loc(s2), t, c, i: 0 } : { k: "num", v: found.get(t.key)!.values[c] })) };
    });
    if (on(result)) {
      used.add(result.key);
      const r = w.locals.push("f64") - 1, n = found.get(result.key)!;
      const back = result.cases.slice(0, -1).reduceRight<SExpr>((rest, _, c) => ({ k: "if", cond: n.test(c, loc(r)), then: { k: "new", t: result, c, args: c === full(result) ? [loc(r)] : [] }, else: rest, t: result }),
        { k: "new", t: result, c: result.cases.length - 1, args: result.cases.length - 1 === full(result) ? [loc(r)] : [] });
      w.body = { k: "let", i: r, value: { k: "call", fn: i, args, tail: false }, body: back };
    } else w.body = { k: "call", fn: i, args, tail: true };
    funcs.push(w);
  }
  for (const k of used) keys.delete(k);
  return keys;
}

export const unchecked = (e: SExpr): SExpr => {
  if (e.k === "if" && e.check) return unchecked(e.else);
  if (e.k === "let" && e.check) {
    const value = unchecked(e.value), body = unchecked(e.body);
    return value.k === "local" || value.k === "num" || reads(body, e.i) <= 1 ? put(body, e.i, value) : { k: "let", i: e.i, value, body };
  }
  return mapKids(e, unchecked);
};
const reads = (e: SExpr, i: number): number => (e.k === "local" ? Number(e.i === i) : kids(e).reduce((n, x) => n + reads(x, i), 0));
// e with local i read as v (held's locals, read once the checks are gone).
const put = (e: SExpr, i: number, v: SExpr): SExpr => (e.k === "local" && e.i === i ? v : mapKids(e, (x) => put(x, i, v)));
const lit = (e: SExpr) => (e.k === "num" ? e.v : e.k === "op" && e.op === "neg" && e.args[0].k === "num" ? -e.args[0].v : null);
// x as a local of f, then body given it.
const held = (f: SFunc, x: SExpr, body: (l: SExpr) => SExpr): SExpr => {
  if (x.k === "local" || x.k === "num") return body(x);
  const i = f.locals.push("f64") - 1;
  return { k: "let", i, value: x, body: body({ k: "local", i }), check: true };
};
const isFinite = (l: SExpr) => op("equal", op("sub", l, l), num(0));
// none, unless l (a local or a literal) isn't finite: then the overflow.
const overflowFirst = (l: SExpr, none: SExpr): SExpr => (lit(l) !== null ? none : guard(op("not", isFinite(l)), stopWith(OVERFLOW), none));
// none, unless l isn't finite: then r, the operation done all the same, an ∞
// or NaN carried to where it is used (L218), as the evaluator's finiteFloat
// carries it (I2014).
const unlessCarried = (l: SExpr, none: SExpr, r: SExpr): SExpr => (lit(l) !== null ? none : guard(op("not", isFinite(l)), r, none));
// x, which must be finite here.
export const fin = (f: SFunc, x: SExpr): SExpr => (lit(x) !== null ? x : held(f, x, (l) => guard(op("not", isFinite(l)), stop(OVERFLOW), l)));
// lb, to divide la by: finite, or la isn't either, whose quotient is a NaN
// and carried too. A finite number over an ∞ would come back finite: a stop.
const divisor = (f: SFunc, la: SExpr, lb: SExpr): SExpr =>
  lit(lb) !== null || lit(la) !== null ? fin(f, lb) : guard(op("not", isFinite(lb)), iff(isFinite(la), stop(OVERFLOW), lb), lb);
const LATE: Partial<Record<Op, true>> = { less: true, equal: true, exp: true };
export const RT_LATE = new Set(["number.show", "number.exact", "number.range", "int.wholePart"]);
// `none`: no answer is a Choice the function gives (a fail) instead of a
// stop; "flag": inside a search's body in the plain profile (C166), it
// raises the flag and goes on with a zero, as a shader's search does. It
// is still a check: a printer that runs as the GPU does (wgsl.ts,
// js-scalar.ts) drops it with the others and goes on with NaN, so the
// copy is the same code there and WGSL's built-ins (length) are kept.
function checked(f: SFunc, r: Extract<SExpr, { k: "op" }>, none: boolean | "flag" | "round" = false): SExpr {
  const [a, b] = r.args;
  const stop = (i: number): SExpr => (none === "flag" && i !== OVERFLOW ? { k: "zero", t: "f64", none: true } : none === "round" && i !== OVERFLOW ? { ...stopWith(i) as Extract<SExpr, { k: "op" }>, rounds: true } : none && i !== OVERFLOW ? { k: "fail" } : stopWith(i));
  switch (r.op) {
    // Where an operation gives no answer (or stops) on an input that
    // overflowed, the overflow came first, as on the evaluator: an ∞ or NaN
    // input is carried on rather than vanishing into the no answer (I825).
    case "div": case "mod": {
      const v = lit(b);
      if (v !== null && v !== 0) return r;
      return held(f, a, (la) => held(f, b, (lb) => guard(op("equal", lb, num(0)), unlessCarried(la, stop(r.op === "div" ? DIV0 : MOD0), op(r.op, la, lb)), op(r.op, la, divisor(f, la, lb)))));
    }
    case "sqrt": { const v = lit(a); return v !== null && v >= 0 ? r : held(f, a, (l) => guard(op("less", l, num(0)), unlessCarried(l, stop(SQRT), op("sqrt", l)), op("sqrt", l))); }
    case "log": return held(f, a, (l) => guard(op("or", op("less", l, num(0)), op("equal", l, num(0))), unlessCarried(l, stop(LOG), op("log", l)), op("log", l)));
    // A power too big is carried to where it is used, as a product is; one of
    // an overflow that would come back finite (∞^−1) stops here, as on the
    // evaluator (finiteFloat).
    case "pow": return held(f, a, (la) => held(f, b, (lb) => held(f, op("pow", la, lb), (p) =>
      guard(op("not", op("and", isFinite(p), op("and", isFinite(la), isFinite(lb)))),
        iff(op("and", op("equal", la, num(0)), op("less", lb, num(0))), stop(POW0),
          iff(op("and", op("less", la, num(0)), op("and", isFinite(lb), op("not", op("equal", op("floor", lb), lb)))), stop(POWNEG),
            iff(isFinite(p), stop(OVERFLOW), p))),
        p))));
    // −0 is 0, as on the evaluator: atan2(−0, −1) is π.
    case "atan2": return { ...r, args: r.args.map((x) => (lit(x) !== null ? num(lit(x)! + 0) : op("add", fin(f, x), num(0)))) };
    default: return LATE[r.op] ? { ...r, args: r.args.map((x) => fin(f, x)) } : r;
  }
}

// r right in a search's body in a shader or the plain profile (I5005): no
// answer raises the flag, and no printer drops the question, so `divided
// or(a, b, c)` is c on the GPU where b is 0. An operation in a definition
// the search calls is still not asked there (C166b).
function noneThere(f: SFunc, r: Extract<SExpr, { k: "op" }>, shader: boolean): SExpr {
  const [a, b] = r.args, none: SExpr = { k: "zero", t: "f64", none: true };
  const ask = (bad: (l: SExpr, m: SExpr) => SExpr, both = false): SExpr => {
    const c = shader ? null : checked(f, r, "flag");
    // The plain profile's, whose overflow stops stay checks.
    if (c) return asked(c);
    return held(f, a, (la) => (both ? held(f, b, (lb) => iff(bad(la, lb), none, op(r.op, la, lb))) : iff(bad(la, la), none, op(r.op, la))));
  };
  switch (r.op) {
    case "div": case "mod": { const v = lit(b); return v !== null && v !== 0 ? r : ask((_, y) => op("equal", y, num(0)), true); }
    case "sqrt": return neverBelow(a) ? (shader ? r : checked(f, r, "flag")) : ask((x) => op("less", x, num(0)));
    case "log": return ask((x) => op("not", op("less", num(0), x)));
    case "pow": {
      const bad = (x: SExpr, y: SExpr) => op("or", op("and", op("equal", x, num(0)), op("less", y, num(0))), op("and", op("less", x, num(0)), op("not", op("equal", op("floor", y), y))));
      if (shader) return ask(bad, true);
      return held(f, a, (la) => held(f, b, (lb) => iff(bad(la, lb), overflowFirst(la, overflowFirst(lb, none)), checked(f, op("pow", la, lb) as typeof r, "flag"))));
    }
    default: return shader ? r : checked(f, r, "flag");
  }
}
// checked's answer with its no answer asked for good: the `if` that gives
// the flagged zero no longer a check, those that stop still ones.
const asked = (e: SExpr): SExpr => (e.k === "let" ? { ...e, body: asked(e.body) } : e.k === "if" && e.check ? { k: "if", cond: e.cond, then: e.then, else: e.else, t: e.t } : e);
// Whether x can't be below 0 by how it's written: a sum of squares.
const neverBelow = (x: SExpr): boolean => {
  const v = lit(x);
  if (v !== null) return v >= 0;
  if (x.k !== "op") return false;
  if (x.op === "abs" || x.op === "sqrt" || x.op === "exp") return true;
  if (x.op === "add") return x.args.every(neverBelow);
  return x.op === "mul" && (x.args.every(neverBelow) || JSON.stringify(x.args[0]) === JSON.stringify(x.args[1]));
};
// first of e where all that has no answer in it is the `if` at its end:
// that `if`, giving `otherwise`. Null where a flag is still needed.
const orElse = (e: SExpr, otherwise: () => SExpr): SExpr | null => {
  const quiet = (x: SExpr): boolean => x.k === "local" || x.k === "num" || (x.k === "op" && ["f64", "i32"].includes(OPS[x.op].t) && x.args.every(quiet)) || ((x.k === "get" || x.k === "field") && quiet(x.rec));
  if (e.k === "let") { if (!quiet(e.value)) return null; const body = orElse(e.body, otherwise); return body && { ...e, body }; }
  if (e.k !== "if" || e.check || e.then.k !== "zero" || !e.then.none || !quiet(e.cond) || !quiet(e.else)) return null;
  return { ...e, then: otherwise() };
};

// A map of an array runs `by` on the items in order (array-list.ts,
// C408). Where `by` does nothing but compute, the order can't be seen, and
// the map from the back stands for it (prelude-ids.ts STANDS_IN, which
// library-reps.ts brings along): the passes after know that one
// (owned-arrays.ts writes it in place, columns.ts and zipped-arrays.ts
// read it).
export function mapsFromBack(code: Code, info: Info): Code {
  const inOrder = PRELUDE_DEFS["array map in order"], back = STANDS_IN[inOrder!];
  if (!inOrder || !back || code.nodes[back]?.kind !== "def") return code;
  let nodes: Code["nodes"] | null = null;
  for (const d of code.defs) for (const id of subtree(code, d)) {
    const n = code.nodes[id];
    if (!isCall(n) || n.args?.length !== 2) continue;
    const head = code.nodes[n.fn];
    if (head?.kind !== "ref" || originalOf(head.target) !== inOrder || !onlyComputes(code, info, n.args[1]!)) continue;
    (nodes ??= copyNodes(code.nodes))[head.id] = { ...head, target: back };
  }
  return nodes ? { ...code, nodes } : code;
}
