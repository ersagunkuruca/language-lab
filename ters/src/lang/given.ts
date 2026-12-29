// A program given to a stage of the compiler, as inputs of the query store
// (queries.ts, C415 step 2), and the stage's answer as a query on them: a
// compile given the program it was last given, whatever objects hold it,
// takes the last answer (an edit of a comment, or an edit undone).
//
// The program's nodes are one input: a stage reads them all, and one that
// works on the edited definition alone finds it itself (edited-again.ts).
import { copyNodes, layerOf, nodeIds, nodesUnder, ownDownTo, sameValue, type Code, type Id, type Node } from "../model.ts";
import type { Names } from "../presentation.ts";
import { heldSettings, keptStore } from "../kept.ts";
import { input, query } from "../queries.ts";
import { sameOptions } from "./class-key.ts";
import type { Info } from "./infer.ts";

export type Given = { code: Code; info: Info; names: Names };

const db = keptStore();
type Nodes = Record<Id, Node>;
// Only nodes that are other objects are compared: an edit makes a few.
const sameNodes = (a: Nodes | undefined, b: Nodes | undefined): boolean => {
  if (a === b || !a || !b) return a === b;
  const differ = (id: Id) => a[id] !== b[id] && (!a[id] || !b[id] || !sameValue(a[id], b[id]));
  // The nearest version both are over: below it they are the same.
  const under = new Set<Nodes>();
  for (let at: Nodes | undefined = a; at; at = nodesUnder(at)) under.add(at);
  let base: Nodes | undefined = b;
  while (base && !under.has(base)) base = nodesUnder(base);
  return base ? !ownDownTo(b, base)!.some(differ) && !ownDownTo(a, base)!.some(differ) : !nodeIds(b).some(differ) && !nodeIds(a).some(differ);
};
const nodes = input<string, Nodes>("nodes", sameNodes);
// The definitions, the layer the program sits on (its nodes are the
// layer's, but for those it holds itself), the check's options, the names, and
// what else the stage reads, as text.
const defs = input<string, readonly Id[]>("definitions");
const layer = input<string, object | null>("layer", Object.is);
const options = input<string, object>("options", (a, b) => a === b || (!!a && !!b && sameOptions(a, b)));
const names = input<string, Names>("names");
const also = input<string, string>("also");
// Whether the check found a problem, which a stage may refuse.
const errors = input<string, number>("errors");

const running = new Map<string, () => unknown>();
const answer = query("stage", (stage: string): unknown => {
  for (const q of [nodes, defs, layer, options, names, also, errors]) db.get(q as typeof also, stage);
  return running.get(stage)!();
}, Object.is);

// The switches passes read from the environment (NO_BAKE and the like).
const switches = () => (typeof process === "undefined" || !process.env ? "" : Object.entries(process.env).filter(([k]) => /^(NO|TERS)_/.test(k)).map(([k, v]) => `${k}=${v}`).sort().join(" "));

// The stage's answer for the program: the last one where it was given the
// same, else `run`'s. A stage inside another's run isn't kept, nor is one
// that throws. `stage` names it and the roots it is for; at most a few are
// kept, those of the program at hand.
const STAGES = 8;
const stages = new Set<string>();
export let stagesStood = 0;
export function ofGiven<T>(stage: string, p: Given, reads: string, run: () => T): T {
  if (db.busy) return run();
  if (stages.size >= STAGES && !stages.has(stage)) { db.clear(); stages.clear(); }
  stages.add(stage);
  // (A copy, as the program given may be changed in place after.)
  db.set(nodes, stage, nodesUnder(p.code.nodes) ? copyNodes(p.code.nodes) : { ...p.code.nodes });
  // (The library's definitions too: a program may leave some out.)
  db.set(defs, stage, [...p.code.defs]);
  db.set(layer, stage, layerOf(p.code)?.nodes ?? null);
  db.set(options, stage, p.info.options ?? {});
  db.set(names, stage, p.names);
  db.set(also, stage, `${reads}\n${switches()}\n${heldSettings()}`);
  db.set(errors, stage, p.info.errors.length);
  let ran = false;
  running.set(stage, () => { ran = true; return run(); });
  try { const out = db.get(answer, stage) as T; if (!ran) stagesStood++; return out; } finally { running.delete(stage); }
}
