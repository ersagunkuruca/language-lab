// Examples made smaller for a test that runs them in the evaluator too
// (core-js.test.ts, core-js-examples.test.ts): agent's trips nearer,
// numbers' counts smaller, the programs otherwise as they are.

import assert from "node:assert/strict";
import { infer } from "../../ters/src/lang/infer.ts";
import { subtree, type Id, copyNodes } from "../../ters/src/model.ts";
import { load } from "../src/program.ts";

// agent's page works its coupled search out (A* over place and velocity,
// L123) for each of its two trips, minutes in the evaluator: the search
// keeps the cells it reached in a map and its states in a queue, both
// lists there, so each step costs more as they grow (140 states looked
// at: 1 s; 810: 11 s; a whole trip: about 3 minutes). Here each trip's
// goal is nearer, (3, 3) and (7, 2), the program otherwise as it is
// (L243); core-js-agent.test.ts checks it as it is in the nightly (I195).
function nearer(p: ReturnType<typeof load>): ReturnType<typeof load> {
  const goal = p.own.defs.find((d) => p.pres.names[d] === "goal of")!;
  const lits: Id[] = [], seen = new Set<Id>();
  const walk = (id: Id) => {
    const n = p.code.nodes[id] as unknown as Record<string, unknown> | undefined;
    if (!n || seen.has(id)) return;
    seen.add(id);
    if (n.kind === "lit" && typeof n.value === "number" && !n.of) lits.push(id);
    for (const v of Object.values(n)) for (const w of Array.isArray(v) ? v : [v]) if (typeof w === "string" && w !== id && p.code.nodes[w]) walk(w);
  };
  walk((p.code.nodes[goal] as { body: Id }).body);
  assert.deepEqual(lits.map((id) => (p.code.nodes[id] as { value: number }).value), [8, 9, 2, 8], "agent's goal of: (8, 9) and (2, 8)");
  const nodes = copyNodes(p.code.nodes);
  [3, 3, 7, 2].forEach((v, i) => (nodes[lits[i]] = { ...nodes[lits[i]], value: v } as never));
  const code = { ...p.code, nodes };
  return { ...p, code, info: infer(code, p.pres.names, undefined, p.options) };
}
// numbers counts in Peano Nat as written (L265): 18! as s(s(…z)) is
// 6.4·10¹⁵ cells, which no run holds, so here main asks for 7! and 2¹²
// (5040 and 4096 cells deep), the program otherwise as it is, run as
// written in both. `ters run` stores its Nat as an Int (cli/represented.ts),
// and `ters test` checks each representation's jobs against Nat's own.
function smaller(p: ReturnType<typeof load>): ReturnType<typeof load> {
  const main = p.own.defs.find((d) => p.pres.names[d] === "main")!;
  const nodes = copyNodes(p.code.nodes);
  let changed = 0;
  for (const id of subtree(p.code, main)) {
    const n = nodes[id] as unknown as { kind: string; value?: unknown };
    const to = n.kind === "lit" ? ({ 18: 7, 50: 12 } as Record<string, number>)[String(n.value)] : undefined;
    if (to !== undefined) { nodes[id] = { ...nodes[id], value: to } as never; changed++; }
  }
  assert.equal(changed, 2, "numbers' main: 18! and 2^50");
  const code = { ...p.code, nodes };
  return { ...p, code, info: infer(code, p.pres.names, undefined, p.options) };
}
export const sized = (name: string): ReturnType<typeof load> => (name === "agent" ? nearer(load(name)) : name === "numbers" ? smaller(load(name)) : load(name));

