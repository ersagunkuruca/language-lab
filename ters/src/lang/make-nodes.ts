// The nodes a pass adds to a program, each put in `nodes` under an id of
// its own, which is given back. A binder's name goes in `names`. The id is
// the first field: stable-ids.ts names a definition by its nodes' JSON, so
// another order gives other ids, and choices kept under them go stale.
// `n` may be a copy of another node, whose own id is not kept.
import { freshId, type Id, type Node, type NodeData } from "../model.ts";

export function makeNodes(nodes: Record<Id, Node>, names: Record<Id, string> = {}) {
  const add = (n: NodeData, id: Id = freshId()): Id => { const made = { id, ...n } as Node; made.id = id; nodes[id] = made; return id; };
  const binder = (name: string): Id => { const b = add({ kind: "binder" }); names[b] = name; return b; };
  const ref = (target: Id): Id => add({ kind: "ref", target });
  const call = (fn: Id, args: Id[]): Id => add({ kind: "call", fn, args });
  const lambda = (params: Id[], body: Id): Id => add({ kind: "lambda", params, body });
  const arm = (variant: Id, binds: Id[], body: Id): Id => add({ kind: "arm", variant, binds, results: binds.map(() => null), body });
  const match = (scrutinee: Id, arms: Id[]): Id => add({ kind: "match", scrutinee, arms, otherwise: null });
  const let_ = (name: string, value: Id, body: (b: Id) => Id): Id => { const b = binder(name); return call(lambda([b], body(b)), [value]); };
  return { add, binder, ref, call, lambda, arm, match, let_ };
}
