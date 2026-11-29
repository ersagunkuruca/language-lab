// Where a picked thing lives (G21d, docs/design/editor/SCENE-VIEW.md): the
// draw's instance list found in the page's state by identity, so a draw
// over `s.drops` names the cell and the fields down to it. A list the frame
// made (kept, mapped, a list of one) is nowhere in the state, and has no
// place. Walked breadth first, so the nearest holder names it, and only so
// far: a state of many records isn't walked whole on a click.
import type { Code, Id } from "../ters/src/model.ts";
import { parentLookup } from "../ters/src/model.ts";
import { CONS } from "../ters/src/lang/std-ids.ts";

export interface Place { cell: string; path: string[]; root: number; fields: number[] }

// A value's fields: the evaluator's (`fields`) or compiled code's (f0, f1, …).
export const fieldsOf = (v: object): unknown[] | null => {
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
  let queue: { v: unknown; cell: string; path: string[]; root: number; fields: number[] }[] = roots.map((r, root) => ({ v: r.value, cell: r.name, path: [], root, fields: [] }));
  let visited = 0;
  while (queue.length) {
    const next: typeof queue = [];
    for (const { v, cell, path, root, fields } of queue) {
      if (v === list) return { cell, path, root, fields };
      if (v === null || typeof v !== "object" || seen.has(v) || ++visited > LIMIT) continue;
      seen.add(v);
      // A list's items aren't walked: what a draw reads is a field, not an
      // item of a list.
      if (Array.isArray(v)) continue;
      const fs = fieldsOf(v);
      fs?.forEach((f, i) => next.push({ v: f, cell, path: [...path, fieldName(v, i)], root, fields: [...fields, i] }));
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

// A mesh's rim (G21d2): the edges only one of its triangles has, so a quad
// is outlined without its diagonal.
type Pt = [number, number];
export const rim = (tris: Pt[][]): [Pt, Pt][] => {
  const key = (p: Pt) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
  const edges = new Map<string, { e: [Pt, Pt]; n: number }>();
  for (const t of tris) for (let i = 0; i < 3; i++) {
    const a = t[i], b = t[(i + 1) % 3], ka = key(a), kb = key(b);
    if (ka === kb) continue;
    const k = ka < kb ? `${ka} ${kb}` : `${kb} ${ka}`;
    const had = edges.get(k);
    if (had) had.n++; else edges.set(k, { e: [a, b], n: 1 });
  }
  return [...edges.values()].filter((x) => x.n === 1).map((x) => x.e);
};

// A value with x at steps (G22c): copies down the path only, each holder as
// it was made (the evaluator's `fields`, compiled f0, f1, …, a list's cells,
// an array or a typed array). Null where a holder is something else (a list
// read from an array, a view), which the inspector can't write into.
export type At = { field: number } | { item: number };
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
// o with field i set to x, made as o was.
function withField(o: object, i: number, x: unknown): object | null {
  const copy = Object.assign(Object.create(Object.getPrototypeOf(o)), o) as Record<string, unknown> & { fields?: unknown[] };
  if (own(o, `f${i}`)) { copy[`f${i}`] = x; return copy; }
  const fs = (o as { fields?: unknown }).fields;
  if (own(o, "fields") && Array.isArray(fs) && i < fs.length) { copy.fields = fs.slice(); copy.fields[i] = x; return copy; }
  return null;
}
const fieldAt = (o: object, i: number): unknown => own(o, `f${i}`) ? (o as Record<string, unknown>)[`f${i}`] : (o as { fields: unknown[] }).fields[i];
export function setAt(v: unknown, steps: At[], x: unknown): unknown | null {
  if (!steps.length) return x;
  const [s, ...rest] = steps;
  if (v === null || typeof v !== "object") return null;
  if ("field" in s) {
    if (!own(v, `f${s.field}`) && !(own(v, "fields") && Array.isArray((v as { fields: unknown }).fields))) return null;
    const inner = setAt(fieldAt(v, s.field), rest, x);
    return inner === null ? null : withField(v, s.field, inner);
  }
  if (Array.isArray(v) || ArrayBuffer.isView(v)) {
    const xs = v as unknown as { length: number; slice(): unknown } & Record<number, unknown>;
    if (!(s.item >= 0 && s.item < xs.length)) return null;
    const inner = setAt(xs[s.item], rest, x);
    if (inner === null) return null;
    const ys = xs.slice() as Record<number, unknown>;
    ys[s.item] = inner;
    return ys;
  }
  // A list of cells: the cells before the item made again, the rest shared.
  if ((v as { tag?: unknown }).tag !== CONS) return null;
  const before: object[] = [];
  let at: object = v;
  for (let k = 0; k < s.item; k++) {
    before.push(at);
    const next = fieldAt(at, 1);
    if (next === null || typeof next !== "object" || (next as { tag?: unknown }).tag !== CONS) return null;
    at = next;
  }
  const inner = setAt(fieldAt(at, 0), rest, x);
  let made = inner === null ? null : withField(at, 0, inner);
  for (let k = before.length - 1; k >= 0 && made; k--) made = withField(before[k], 1, made);
  return made;
}
