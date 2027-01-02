// Whether a program read from outside (this browser's storage, a file) is one
// the checker and the views can take: every node has its kind's fields, what
// a definition is made of is there, and no expression is inside itself. What
// a reference names may be missing (a builtin an older version had): that is
// told where it is used.
import { children, type Code, type Id, type Kind, type Node } from "./model.ts";
import { isObj } from "./saved.ts";

type Is = (x: unknown) => boolean;
const id: Is = (x) => typeof x === "string", none: Is = (x) => x === null || id(x), ids: Is = (x) => Array.isArray(x) && x.every(id);
const ports: Is = (x) => isObj(x) && Object.values(x).every(id);
const maybe = (f: Is): Is => (x) => x === undefined || f(x);
const FIELDS: Record<Kind, Record<string, Is>> = {
  lit: { value: (x) => typeof x === "string" || (typeof x === "number" && !Number.isNaN(x)), of: maybe(id), unit: maybe(isObj) },
  binder: { unit: maybe(isObj) },
  ref: { target: id },
  call: { fn: id, args: maybe(ids), given: maybe(ports), binds: maybe(ports), body: maybe(id) },
  lambda: { params: ids, body: id, results: maybe(ids) },
  def: { body: none, way: maybe(id) },
  builtin: { op: id },
  hole: {},
  typedef: { params: ids, variants: ids, row: maybe(ids) },
  variant: { fields: ids, returns: maybe(id), params: maybe(ids), has: maybe(ids) },
  field: { type: id, same: maybe(id) },
  tref: { target: id, args: ids, unit: maybe(isObj) },
  tfun: { params: ids, result: id, effects: maybe(ids), ports: maybe(ids) },
  match: { scrutinee: id, arms: ids, otherwise: none, name: maybe(id) },
  fold: { scrutinee: id, arms: ids },
  arm: { variant: id, value: maybe(id), binds: ids, results: (x) => Array.isArray(x) && x.every(none), body: id },
};
const shaped = (n: Node, at: Id): boolean => {
  const f = isObj(n) && n.id === at && Object.hasOwn(FIELDS, n.kind) ? FIELDS[n.kind] : null;
  return !!f && Object.entries(f).every(([k, is]) => is((n as unknown as Record<string, unknown>)[k])) && (n.kind !== "call" || !!n.args !== !!n.given);
};

// Why `code`, a program's own nodes as readSaved gives them, can't be taken;
// null when it can. Only what its definitions reach counts: an edit can leave
// a node nothing uses that names one now gone (I4041).
export function unsound(code: Code, base: Code): string | null {
  if (!isObj(code) || !isObj(code.nodes) || !Array.isArray(code.defs)) return "it has no code";
  // Without recursion: an expression can be as deep as a list is long.
  const done = new Set<Id>(), open = new Set<Id>();
  for (const d of code.defs) {
    if (!base.nodes[d] && code.nodes[d]?.kind !== "def") return `definition ${d} is missing`;
    const todo: { at: Id; kids: Id[] | null }[] = [{ at: d, kids: null }];
    while (todo.length) {
      const top = todo.at(-1)!, x = top.at;
      if (!top.kids) {
        if (done.has(x) || base.nodes[x]) { todo.pop(); continue; }
        if (open.has(x)) return `node ${x} is inside itself`;
        const n = code.nodes[x];
        if (!n) return `node ${x} is missing`;
        if (!shaped(n, x)) return `node ${x} is malformed`;
        open.add(x);
        top.kids = children(n);
      }
      const next = top.kids.pop();
      if (next !== undefined) todo.push({ at: next, kids: null });
      else { todo.pop(); open.delete(x); done.add(x); }
    }
  }
  return null;
}
