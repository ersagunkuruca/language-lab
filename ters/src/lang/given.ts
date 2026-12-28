// A program given to a stage of the compiler, as inputs of the query store
// (queries.ts, C415 step 2), and the stage's answer as a query on them: a
// compile given the program it was last given, whatever objects hold it,
// takes the last answer (an edit of a comment, or an edit undone).
//
// Each definition's nodes are an input of their own (`nodesOf`). A stage
// that reads the whole program asks for them all; one split by definition
// (steps 3 and 4) will ask for those it reads.
import { layerOf, nodeIds, nodesUnder, ownNodeIds, sameValue, subtreeKept, type Code, type Id, type Node } from "../model.ts";
import type { Names } from "../presentation.ts";
import { heldSettings, keptStore } from "../kept.ts";
import { input, query } from "../queries.ts";
import { sameOptions } from "./class-key.ts";
import type { Info } from "./infer.ts";

export type Given = { code: Code; info: Info; names: Names };

const db = keptStore();
const sameNodes = (a: readonly Node[] | undefined, b: readonly Node[] | undefined) => a === b || (!!a && !!b && a.length === b.length && a.every((n, i) => n === b[i] || sameValue(n, b[i])));
const nodesOf = input<string, readonly Node[]>("nodes", sameNodes);
// The definitions, the layer the program sits on (its nodes are the
// layer's, but for those `nodesOf` has), the check's options, the names, and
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
  for (const d of db.get(defs, stage) ?? []) db.get(nodesOf, at(stage, d));
  for (const q of [layer, options, names, also, errors]) db.get(q as typeof also, stage);
  return running.get(stage)!();
}, Object.is);
const at = (stage: string, d: Id) => `${stage}\n${d}`;

// Nodes of the program's own under no definition: held under this.
const LOOSE = "";
function ownNodes(code: Code): Map<Id, readonly Node[]> {
  const under = layerOf(code)?.nodes, out = new Map<Id, readonly Node[]>();
  const direct = under && nodesUnder(code.nodes) === under;
  const ids = direct ? ownNodeIds(code.nodes) : nodeIds(code.nodes);
  const left = new Set(under ? ids.filter((id) => code.nodes[id] !== under[id]) : ids);
  for (const d of code.defs) {
    if (under?.[d] !== undefined && !left.has(d)) continue;
    const walk = subtreeKept(code, d);
    out.set(d, walk.map((id) => code.nodes[id]));
    for (const id of walk) left.delete(id);
  }
  // (One taken out has no node: its id alone.)
  out.set(LOOSE, [...left].sort().map((id) => code.nodes[id] ?? ({ id } as Node)));
  return out;
}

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
  const own = ownNodes(p.code), was = db.get(defs, stage) ?? [];
  for (const d of was) if (!own.has(d)) db.set(nodesOf, at(stage, d), undefined);
  for (const [d, ns] of own) db.set(nodesOf, at(stage, d), ns);
  // (The library's definitions too: a program may leave some out.)
  db.set(defs, stage, [...p.code.defs, LOOSE]);
  db.set(layer, stage, layerOf(p.code)?.nodes ?? null);
  db.set(options, stage, p.info.options ?? {});
  db.set(names, stage, p.names);
  db.set(also, stage, `${reads}\n${switches()}\n${heldSettings()}`);
  db.set(errors, stage, p.info.errors.length);
  let ran = false;
  running.set(stage, () => { ran = true; return run(); });
  try { const out = db.get(answer, stage) as T; if (!ran) stagesStood++; return out; } finally { running.delete(stage); }
}
