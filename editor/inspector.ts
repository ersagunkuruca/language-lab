// The inspector (G22b, docs/design/editor/INSPECTOR.md): a picked item as
// rows of its fields, named by its case, a record's fields under it. Read
// again from each new frame: rows of the same shape keep their elements and
// only their values change, so a scroll or a hover stays put.
import { h } from "./dom.ts";
import { fieldsOf } from "./scenePick.ts";
import { floatText } from "../ters/src/lang/std-values.ts";
import { scrubbed, scrubStep } from "./scrub.ts";

export interface Row { name: string; path: number[]; depth: number; kind: "number" | "record" | "list" | "other"; text: string; value?: number }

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
    if (v === null || typeof v !== "object") { out.push(typeof v === "number" ? { name, path, depth, kind: "number", text: shortText(v), value: v } : { name, path, depth, kind: "other", text: shortText(v) }); return; }
    const n = listLength(v);
    if (n !== null) { out.push({ name, path, depth, kind: "list", text: `${n.toLocaleString("en")} item${n === 1 ? "" : "s"}` }); return; }
    const fs = fieldsOf(v);
    if (!fs) { out.push({ name, path, depth, kind: "other", text: "…" }); return; }
    // A record of one number reads as that number (a unit's wrapper).
    if (fs.length === 1 && typeof fs[0] === "number") { out.push({ name, path: [...path, 0], depth, kind: "number", text: floatText(fs[0]), value: fs[0] }); return; }
    if (depth >= 0) out.push({ name, path, depth, kind: "record", text: "" });
    if (depth >= DEPTH) return;
    fs.forEach((f, i) => walk(f, fieldName(v, i), [...path, i], depth + 1));
  };
  walk(item, "", [], -1);
  return out;
}

const shapeOf = (rows: Row[]) => rows.map((r) => `${r.depth}:${r.kind}:${r.name}`).join("\n");

// An edit of a number at a row's path: written to the page (G22c), or the
// reason it can't be. `done` is false while a drag goes on.
export type EditNumber = (path: number[], x: number, done: boolean) => string | null;

export function inspector(fieldName: (holder: unknown, i: number) => string, edit?: EditNumber) {
  const rowsBox = h("div", { class: "pick-rows" }), note = h("p", { class: "hint bad", role: "status" });
  const el = h("div", { class: "pick-fields" }, rowsBox, note);
  let shape = "", values: HTMLElement[] = [], rows: Row[] = [];
  // The row being dragged or typed in: its value isn't read again meanwhile.
  let busy: number | null = null;
  const put = (r: Row, x: number, done: boolean) => {
    const why = edit!(r.path, x, done);
    note.textContent = why ?? "";
    return !why;
  };
  const typeIn = (i: number) => {
    const r = rows[i], span = values[i];
    const input = h("input", { class: "pick-input", type: "text", value: span.textContent ?? "", "aria-label": r.name || "value" }) as HTMLInputElement;
    busy = i;
    span.replaceWith(input);
    input.select();
    let over = false;
    const end = (write: boolean) => {
      if (over) return;
      over = true;
      const x = Number(input.value.trim());
      if (write && input.value.trim() !== "" && Number.isFinite(x)) { if (put(r, x, true)) span.textContent = floatText(x); }
      else if (write) note.textContent = `“${input.value}” isn't a number.`;
      input.replaceWith(span);
      busy = null;
      span.focus();
    };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); end(true); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(false); } });
    input.addEventListener("blur", () => end(true));
  };
  const scrubbable = (span: HTMLElement, i: number) => {
    span.tabIndex = 0;
    span.classList.add("scrub");
    span.title = "Drag sideways to change it in the running page; click to type it";
    span.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); typeIn(i); } });
    span.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const r = rows[i];
      if (r.value === undefined) return;
      e.preventDefault();
      span.setPointerCapture?.(e.pointerId);
      let from = r.value, x0 = e.clientX, at = r.value, dragged = false;
      let step = scrubStep(from, false, e);
      busy = i;
      const move = (m: PointerEvent) => {
        const st = scrubStep(from, false, m);
        // Shift or Alt pressed mid-drag goes on from where it is.
        if (st.rate !== step.rate || st.int !== step.int) { from = at; x0 = m.clientX; step = st; }
        if (!dragged && Math.abs(m.clientX - x0) < 3) return;
        dragged = true;
        at = scrubbed(from, m.clientX - x0, step.rate, step.int);
        span.textContent = floatText(at);
        put(r, at, false);
      };
      const stop = (keep: boolean) => {
        span.removeEventListener("pointermove", move);
        span.removeEventListener("pointerup", up);
        window.removeEventListener("keydown", esc, true);
        busy = null;
        if (!dragged) { typeIn(i); return; }
        if (!keep) { at = r.value!; span.textContent = floatText(at); }
        put(r, at, true);
      };
      const up = () => stop(true);
      const esc = (k: KeyboardEvent) => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); dragged = true; stop(false); } };
      span.addEventListener("pointermove", move);
      span.addEventListener("pointerup", up);
      window.addEventListener("keydown", esc, true);
    });
  };
  const show = (item: unknown) => {
    const next = inspectRows(item, fieldName), s = shapeOf(next);
    if (s === shape) {
      next.forEach((r, i) => { if (i !== busy && values[i].textContent !== r.text) values[i].textContent = r.text; if (i !== busy) rows[i] = r; });
      return;
    }
    if (busy !== null) return;
    shape = s;
    rows = next;
    values = [];
    rowsBox.replaceChildren(...rows.map((r, i) => {
      const value = h("span", { class: `ins-value ins-${r.kind}` }, r.text);
      values.push(value);
      if (edit && r.kind === "number") scrubbable(value, i);
      const row = h("div", { class: "ins-row" }, h("span", { class: "ins-name" }, r.name || "value"), value);
      row.style.paddingLeft = `${r.depth}em`;
      return row;
    }));
  };
  return { el, show };
}
