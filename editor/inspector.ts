// The inspector (G22b, docs/design/editor/INSPECTOR.md): a picked item as
// rows of its fields, named by its case, a record's fields under it. Read
// again from each new frame: rows of the same shape keep their elements and
// only their values change, so a scroll or a hover stays put.
import { h } from "./dom.ts";
import { fieldsOf } from "./scenePick.ts";
import { floatText } from "../ters/src/lang/std-values.ts";

export interface Row { name: string; path: number[]; depth: number; kind: "number" | "record" | "list" | "other"; text: string }

const DEPTH = 4, ROWS = 200;

const shortText = (v: unknown): string => {
  if (typeof v === "number") return floatText(v);
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "function") return "a function";
  return String(v);
};

const listLength = (v: object): number | null => {
  if (Array.isArray(v)) return v.length;
  const o = v as { n?: unknown; length?: unknown; buf?: unknown };
  if (ArrayBuffer.isView(v)) return (v as unknown as { length: number }).length;
  if (o.buf !== undefined && typeof o.n === "number") return o.n;
  return null;
};

export function inspectRows(item: unknown, fieldName: (holder: unknown, i: number) => string): Row[] {
  const out: Row[] = [];
  const walk = (v: unknown, name: string, path: number[], depth: number) => {
    if (out.length >= ROWS) return;
    if (v === null || typeof v !== "object") { out.push({ name, path, depth, kind: typeof v === "number" ? "number" : "other", text: shortText(v) }); return; }
    const n = listLength(v);
    if (n !== null) { out.push({ name, path, depth, kind: "list", text: `${n.toLocaleString("en")} item${n === 1 ? "" : "s"}` }); return; }
    const fs = fieldsOf(v);
    if (!fs) { out.push({ name, path, depth, kind: "other", text: "…" }); return; }
    // A record of one number reads as that number (a unit's wrapper).
    if (fs.length === 1 && typeof fs[0] === "number") { out.push({ name, path: [...path, 0], depth, kind: "number", text: floatText(fs[0]) }); return; }
    if (depth >= 0) out.push({ name, path, depth, kind: "record", text: "" });
    if (depth >= DEPTH) return;
    fs.forEach((f, i) => walk(f, fieldName(v, i), [...path, i], depth + 1));
  };
  walk(item, "", [], -1);
  return out;
}

const shapeOf = (rows: Row[]) => rows.map((r) => `${r.depth}:${r.kind}:${r.name}`).join("\n");

export function inspector(fieldName: (holder: unknown, i: number) => string) {
  const el = h("div", { class: "pick-fields" });
  let shape = "", values: HTMLElement[] = [];
  const show = (item: unknown) => {
    const rows = inspectRows(item, fieldName), s = shapeOf(rows);
    if (s === shape) { rows.forEach((r, i) => { if (values[i].textContent !== r.text) values[i].textContent = r.text; }); return; }
    shape = s;
    values = [];
    el.replaceChildren(...rows.map((r) => {
      const value = h("span", { class: `ins-value ins-${r.kind}` }, r.text);
      values.push(value);
      const row = h("div", { class: "ins-row" }, h("span", { class: "ins-name" }, r.name || "value"), value);
      row.style.paddingLeft = `${r.depth}em`;
      return row;
    }));
  };
  return { el, show };
}
