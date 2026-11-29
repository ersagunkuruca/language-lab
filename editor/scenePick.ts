// Where a picked thing lives (G21d, docs/design/editor/SCENE-VIEW.md): the
// draw's instance list found in the page's state by identity, so a draw
// over `s.drops` names the cell and the fields down to it. A list the frame
// made (kept, mapped, a list of one) is nowhere in the state, and has no
// place. Walked breadth first, so the nearest holder names it, and only so
// far: a state of many records isn't walked whole on a click.
import type { Code, Id } from "../ters/src/model.ts";
import { parentLookup } from "../ters/src/model.ts";

export interface Place { cell: string; path: string[] }

// A value's fields: the evaluator's (`fields`) or compiled code's (f0, f1, …).
const fieldsOf = (v: object): unknown[] | null => {
  const o = v as { fields?: unknown } & Record<string, unknown>;
  if (Array.isArray(o.fields)) return o.fields;
  if (!("f0" in o)) return null;
  const out: unknown[] = [];
  for (let i = 0; `f${i}` in o; i++) out.push(o[`f${i}`]);
  return out;
};

const LIMIT = 20000;

export function placeOf(roots: { name: string; value: unknown }[], list: unknown, fieldName: (holder: unknown, i: number) => string): Place | null {
  if (list === null || typeof list !== "object") return null;
  const seen = new Set<unknown>();
  let queue: { v: unknown; cell: string; path: string[] }[] = roots.map((r) => ({ v: r.value, cell: r.name, path: [] }));
  let visited = 0;
  while (queue.length) {
    const next: typeof queue = [];
    for (const { v, cell, path } of queue) {
      if (v === list) return { cell, path };
      if (v === null || typeof v !== "object" || seen.has(v) || ++visited > LIMIT) continue;
      seen.add(v);
      // A list's items aren't walked: what a draw reads is a field, not an
      // item of a list.
      if (Array.isArray(v)) continue;
      const fs = fieldsOf(v);
      fs?.forEach((f, i) => next.push({ v: f, cell, path: [...path, fieldName(v, i)] }));
    }
    queue = next;
  }
  return null;
}

// A field's name from its record's case: the evaluator's tag is the case's
// node; else its place, counted from 1.
export const fieldNamer = (code: Code, names: Record<Id, string>) => (holder: unknown, i: number): string => {
  const tag = (holder as { tag?: unknown }).tag;
  const n = typeof tag === "string" ? code.nodes[tag] : undefined;
  const f = n?.kind === "variant" ? n.fields[i] : undefined;
  return (f && names[f]) || `field ${i + 1}`;
};

// The definition a node is in, if it's in the program.
export function defHolding(code: Code, node: Id): Id | null {
  if (!code.nodes[node]) return null;
  const defs = new Set(code.defs);
  const up = parentLookup(code);
  for (let at: Id | undefined = node, n = 0; at && n < 10000; at = up(at), n++) if (defs.has(at)) return at;
  return null;
}
