// The html module (library/html.json): pages written as short calls, which
// build the same std Html values `element` spelled out did.

import { test } from "node:test";
import assert from "node:assert/strict";
import { HTML_MODULE, LIBRARY } from "../src/lang/library.ts";
import { buildHtml } from "../src/lang/html-source.ts";
import { verify } from "../src/lang/modules.ts";
import { infer } from "../src/lang/infer.ts";
import { equal, fromList, makeRunner, runMain, toList, type Data, type Value } from "../src/lang/run.ts";
import { CELL_OPS, CONS, HTML_V, MARK_V, S } from "../src/lang/std.ts";
import { Cells } from "../src/lang/cells.ts";
import { Lang } from "../src/lang/dsl.ts";
import { evaluatorCall, htmlText, mountHtml, STUCK } from "../src/lang/html.ts";
import { spendStep } from "../src/lang/run-values.ts";
import { merge } from "../src/model.ts";
import { B } from "../src/prelude.ts";
import { fakeDoc, FakeEl } from "./fakedom.ts";

const lib = (name: string) => HTML_MODULE.exports.find((d) => HTML_MODULE.names[d] === name)!;
const r = makeRunner(LIBRARY.code, infer(LIBRARY.code, LIBRARY.names), { print: () => {} });
const call = (name: string, ...args: Value[]) => [...r.call(r.value(lib(name)), ...args)][0] as Data;

// A view's first answer (functions give their answers as a generator).
const run = (f: Value) => [...(f as () => Iterable<string>)()][0];
// An Html value as a short string: <tag attr="value">children</tag>.
function draw(h: Value): string {
  const d = h as Data;
  if (d.tag === HTML_V.text) return run(d.fields[0]);
  if (d.tag !== HTML_V.element) return "?";
  const [tag, attrs, kids] = d.fields as [string, Value, Value];
  const as = (fromList(attrs) as Data[]).map((a) => a.tag === HTML_V.property ? ` ${a.fields[0]}="${run(a.fields[1])}"` : ` on${a.fields[0]}`).join("");
  return `<${tag}${as}>${(fromList(kids) as Value[]).map(draw).join("")}</${tag}>`;
}

test("the html module is published as built: rebuilding gives the same ids", () => {
  assert.deepEqual(buildHtml(), HTML_MODULE);
  assert.equal(verify(HTML_MODULE, LIBRARY.code, true), null);
});

test("each tag is a function of its children, and attributes wrap it", () => {
  const hello = call("p", toList([call("words", "Hello")]));
  assert.equal(draw(hello), "<p>Hello</p>");
  assert.equal(draw(call("styled", "color: #777", hello)), `<p style="color: #777">Hello</p>`);
  // Wrapping again adds after what's there.
  assert.equal(draw(call("named", "greeting", call("classed", "lead", hello))), `<p class="lead" id="greeting">Hello</p>`);
  assert.equal(draw(call("tag", "main", toList([hello]))), "<main><p>Hello</p></main>");
  // Text has no attributes: it comes back as it is.
  assert.equal(draw(call("styled", "color: red", call("words", "plain"))), "plain");
  assert.equal(draw(call("button", "Roll", () => [] as Value[])), "<button onclick>Roll</button>");
});

test("a style sheet is a list of rules", () => {
  const sheet = call("style sheet", toList([
    [...r.call(r.value(lib("rule")), "h1", "font-size: 28px")][0],
    [...r.call(r.value(lib("media")), "(prefers-color-scheme: dark)", toList([[...r.call(r.value(lib("rule")), ":root", "--bg: #161615")][0]]))][0],
  ] as Value[]));
  assert.equal(draw(sheet), "<style>h1 { font-size: 28px }\n@media (prefers-color-scheme: dark) { :root { --bg: #161615 } }</style>");
  assert.equal([...r.call(r.value(lib("px")), 12)][0], "12px");
  assert.equal([...r.call(r.value(lib("joined")), toList(["a", "b", "c"]), ", ")][0], "a, b, c");
});

test("for each keeps the row of an item that's still there, cells and all; new items get a row", () => {
  const k = new Lang(LIBRARY.code);
  const C = CELL_OPS;
  // A row with a count of its own: a cell made when the row is.
  const row = k.def("row");
  k.define(row, k.fn(["x"], (x) => k.let("n", k.call(C.cell, k.lit(0)), (n) => k.call(lib("li"), k.list(
    k.call(lib("words"), x),
    k.call(lib("button"), k.lit("+"), k.fn(["e"], () => k.call(C.write, n, k.call(B.add, k.call(C.read, n), k.lit(1))))),
    k.call(HTML_V.text, k.thunk(() => k.call(S.show, k.call(C.read, n)))),
  )))));
  const main = k.def("main");
  k.define(main, k.thunk(() => k.let("items", k.call(C.cell, k.list(k.lit("a"), k.lit("b"))), (items) => k.call(lib("div"), k.list(
    k.call(lib("for each"), items, k.x(row), k.x(lib("ul"))),
    k.call(lib("button"), k.lit("c first"), k.fn(["e"], () => k.call(C.write, items, k.call(CONS, k.lit("c"), k.call(C.read, items))))),
    k.call(lib("button"), k.lit("drop a"), k.fn(["e"], () => k.call(C.write, items, k.list(k.lit("c"), k.lit("b"))))),
  )))));
  const code = merge(LIBRARY.code, k.code), names = { ...LIBRARY.names, ...k.names };
  const info = infer(code, names);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const cells = new Cells(equal);
  const root = mountHtml(runMain(code, info, main, { print: () => {}, names, cells }), { cells, doc: fakeDoc(), call: evaluatorCall }) as FakeEl;
  const all = (e: FakeEl): FakeEl[] => [e, ...e.kids.flatMap((c) => (c instanceof FakeEl ? all(c) : []))];
  const rows = () => all(root).filter((e) => e.tag === "li");
  const shown = (e: FakeEl): string => e.kids.map((c) => (c instanceof FakeEl ? (c.tag === "button" ? "" : shown(c)) : c.textContent)).join("");
  const click = (label: string, inside: FakeEl = root) => all(inside).find((e) => e.tag === "button" && e.textContent === label)!.fire("click");
  assert.deepEqual(rows().map(shown), ["a0", "b0"]);
  const [a, b] = rows();
  click("+", a);
  click("+", a);
  click("+", b);
  assert.deepEqual(rows().map(shown), ["a2", "b1"]);
  click("c first");
  assert.deepEqual(rows().map(shown), ["c0", "a2", "b1"]);
  assert.equal(rows()[1], a, "a's row is the same row, moved");
  assert.equal(rows()[2], b);
  click("drop a");
  assert.deepEqual(rows().map(shown), ["c0", "b1"]);
  assert.equal(rows()[1], b);
  // a's row is gone, and its watchers with it: its button does nothing now.
  click("+", a);
  assert.deepEqual(rows().map(shown), ["c0", "b1"]);
});

// C140 (BLIND-SPOTS-2026-11-03 §2): data can't make a page run script
// through an attribute, live or in the static HTML ters run prints.
test("an attribute that would run script is left off: on… names, javascript: and data: addresses, srcdoc, a name that isn't one", () => {
  const prop = (name: string, value: string) => ({ tag: HTML_V.property, fields: [name, (() => value) as never] });
  const attrs = [
    prop("onclick", "alert(1)"), prop("OnError", "alert(1)"), prop("href", " Java\tScript:alert(1)"), prop("src", "vbscript:x"),
    prop("action", "data:text/html,<script>alert(1)</script>"), prop("formaction", "javascript:x"), prop("srcdoc", "<script>x</script>"),
    prop("x\"><script>alert(1)</script", "y"), prop("href", "data:image/svg+xml,<svg onload=alert(1)>"),
    // Kept: ordinary ones, an image as data, a word that only has "on" in it.
    prop("href", "https://example.com/javascript:"), prop("src", "data:image/png;base64,AAAA"), prop("title", "javascript:not a link"), prop("class", "on"),
  ];
  const page = { tag: HTML_V.element, fields: ["a", toList(attrs as never), toList([])] } as Data;
  const call = (f: Value, ...a: Value[]) => (f as (...a: Value[]) => Value)(...a);
  const warn = console.warn;
  const said: string[] = [];
  console.warn = (s: string) => said.push(s);
  try {
    const e = mountHtml(page, { cells: new Cells(), doc: fakeDoc(), call }) as FakeEl;
    assert.deepEqual([...e.attrs], [["href", "https://example.com/javascript:"], ["src", "data:image/png;base64,AAAA"], ["title", "javascript:not a link"], ["class", "on"]]);
    assert.equal(said.length, 9);
    assert.match(said[0], /onclick would run its text as script: an event is on\("click", …\)/);
  } finally { console.warn = warn; }
  assert.equal(htmlText(page, call), '<a href="https://example.com/javascript:" src="data:image/png;base64,AAAA" title="javascript:not a link" class="on"></a>');
});

test("on(\"frame\") comes once each time the browser draws, while its element is on the page", () => {
  const frames: (() => void)[] = [];
  const g = globalThis as { requestAnimationFrame?: (f: () => void) => number };
  const saved = g.requestAnimationFrame;
  g.requestAnimationFrame = (f) => frames.push(f);
  try {
    let ticks = 0;
    const then = () => { ticks++; return { tag: "std.unit.unit", fields: [] }; };
    const page = { tag: HTML_V.element, fields: ["div", toList([{ tag: HTML_V.on, fields: ["frame", then as never] }]), toList([])] } as Data;
    const e = mountHtml(page, { cells: new Cells(), doc: fakeDoc(), call: (f, ...a) => (f as (...a: Value[]) => Value)(...a) }) as FakeEl & { isConnected?: boolean };
    const draw = () => { const now = frames.splice(0); for (const f of now) f(); };
    draw();
    assert.equal(ticks, 0, "not on the page yet");
    e.isConnected = true;
    draw(); draw(); draw();
    assert.equal(ticks, 3);
    e.isConnected = false;
    draw(); draw();
    assert.equal(ticks, 3, "gone from the page: no more frames");
    assert.equal(frames.length, 0);
  } finally { g.requestAnimationFrame = saved; }
});

test("on(\"frame\") says how many seconds passed since the frame before", () => {
  const frames: ((ms: number) => void)[] = [];
  const g = globalThis as { requestAnimationFrame?: (f: (ms: number) => void) => number };
  const saved = g.requestAnimationFrame;
  g.requestAnimationFrame = (f) => frames.push(f);
  try {
    const got: number[] = [];
    const then = (ev: Data) => { got.push(ev.fields[4] as number); return { tag: "std.unit.unit", fields: [] }; };
    const page = { tag: HTML_V.element, fields: ["div", toList([{ tag: HTML_V.on, fields: ["frame", then as never] }]), toList([])] } as Data;
    const e = mountHtml(page, { cells: new Cells(), doc: fakeDoc(), call: (f, ...a) => (f as (...a: Value[]) => Value)(...a) }) as FakeEl & { isConnected?: boolean };
    e.isConnected = true;
    const draw = (ms: number) => { const now = frames.splice(0); for (const f of now) f(ms); };
    draw(1000); draw(1016); draw(1066);
    assert.deepEqual(got.map((s) => Math.round(s * 1000)), [0, 16, 50], "0 the first time, then the time since the frame before");
    e.isConnected = false;
    draw(1100);
  } finally { g.requestAnimationFrame = saved as never; }
});

test("an event says where the pointer is: from the element's top-left, or 0, 0 without a pointer", () => {
  let got: Data | null = null;
  const then = (ev: Data) => { got = ev; return { tag: "std.unit.unit", fields: [] }; };
  const page = { tag: HTML_V.element, fields: ["div", toList([{ tag: HTML_V.on, fields: ["pointerdown", then as never] }, { tag: HTML_V.on, fields: ["keydown", then as never] }]), toList([])] } as Data;
  const e = mountHtml(page, { cells: new Cells(), doc: fakeDoc(), call: (f, ...a) => (f as (...a: Value[]) => Value)(...a) }) as FakeEl & { getBoundingClientRect?: () => { left: number; top: number } };
  e.getBoundingClientRect = () => ({ left: 100, top: 40 });
  e.fire("pointerdown", { clientX: 130, clientY: 45 } as never);
  // Then the keys held (C312): none here.
  assert.deepEqual(got!.fields.slice(2), [30, 5, 0, false, false, false, false]);
  e.fire("keydown", { key: "a" });
  assert.deepEqual(got!.fields.slice(1), ["a", 0, 0, 0, false, false, false, false]);
});

test("a part inside a picture is an SVG group; elsewhere a lab-part", () => {
  const circle = () => ({ tag: HTML_V.element, fields: ["circle", toList([]), toList([])] });
  const part = { tag: HTML_V.part, fields: [circle as never] } as Data;
  const el = (tag: string) => ({ tag: HTML_V.element, fields: [tag, toList([]), toList([part])] }) as Data;
  const mount = (h: Data) => mountHtml(h, { cells: new Cells(), doc: fakeDoc(), call: (f, ...a) => (f as (...a: Value[]) => Value)(...a) }) as FakeEl;
  assert.equal(mount(el("svg")).html(), "<svg><g><circle></circle></g></svg>");
  assert.equal(mount(el("div")).html(), '<div><lab-part style="display: contents"><circle></circle></lab-part></div>');
});

test("the platform's moments: back, pause and resume, heard while the element is on the page (L236)", () => {
  type L = () => void;
  const on: Record<string, L[]> = {}, onDoc: Record<string, L[]> = {};
  const pushed: unknown[] = [];
  const doc = { visibilityState: "visible", addEventListener: (t: string, f: L) => (onDoc[t] ??= []).push(f), removeEventListener: (t: string, f: L) => { onDoc[t] = onDoc[t].filter((x) => x !== f); } };
  const fake = { addEventListener: (t: string, f: L) => (on[t] ??= []).push(f), removeEventListener: (t: string, f: L) => { on[t] = on[t].filter((x) => x !== f); }, history: { pushState: (d: unknown) => pushed.push(d) }, document: doc };
  const g = globalThis as Record<string, unknown>;
  const saved = Object.fromEntries(Object.keys(fake).map((k) => [k, g[k]]));
  Object.assign(g, fake);
  try {
    const heard: string[] = [];
    const then = (name: string) => () => { heard.push(name); return { tag: "std.unit.unit", fields: [] }; };
    const page = { tag: HTML_V.element, fields: ["div", toList(["back", "pause", "resume"].map((n) => ({ tag: HTML_V.on, fields: [n, then(n) as never] }))), toList([])] } as Data;
    const e = mountHtml(page, { cells: new Cells(), doc: fakeDoc(), call: (f, ...a) => (f as (...a: Value[]) => Value)(...a) }) as FakeEl & { isConnected?: boolean };
    assert.equal(pushed.length, 1, "a history entry of the page's own, so the first back stays on the page");
    e.isConnected = true;
    const fire = (m: Record<string, L[]>, t: string) => [...(m[t] ?? [])].forEach((f) => f());
    fire(on, "popstate");
    assert.equal(pushed.length, 2, "and again after each back");
    doc.visibilityState = "hidden"; fire(onDoc, "visibilitychange");
    doc.visibilityState = "visible"; fire(onDoc, "visibilitychange");
    assert.deepEqual(heard, ["back", "pause", "resume"]);
    e.isConnected = false;
    fire(on, "popstate"); fire(onDoc, "visibilitychange");
    assert.deepEqual(heard, ["back", "pause", "resume"], "gone from the page: heard no more");
    assert.equal(on.popstate.length + onDoc.visibilitychange.length, 0);
  } finally { Object.assign(g, saved); }
});

test("a canvas paints its marks (G2), and its pointer is in canvas units", () => {
  const drawn: string[] = [];
  const ctx = {
    clearRect: (x: number, y: number, w: number, h: number) => drawn.push(`clear ${x} ${y} ${w} ${h}`),
    beginPath: () => {}, fill: () => drawn.push("fill"), stroke: () => drawn.push("stroke"),
    arc: (x: number, y: number, r: number) => drawn.push(`arc ${x} ${y} ${r}`),
    fillRect: (x: number, y: number, w: number, h: number) => drawn.push(`rect ${x} ${y} ${w} ${h}`),
    moveTo: (x: number, y: number) => drawn.push(`from ${x} ${y}`), lineTo: (x: number, y: number) => drawn.push(`to ${x} ${y}`),
    fillText: (t: string, x: number, y: number) => drawn.push(`text ${t} ${x} ${y}`),
    set fillStyle(c: string) { drawn.push(`fill style ${c}`); }, set strokeStyle(c: string) { drawn.push(`stroke style ${c}`); },
    set lineWidth(w: number) { drawn.push(`width ${w}`); }, set font(f: string) { drawn.push(`font ${f}`); },
  };
  const marks = toList([
    { tag: MARK_V.disk, fields: [10, 20, 3, "#fc0"] },
    { tag: MARK_V.rectangle, fields: [0, 0, 4, 5, "black"] },
    { tag: MARK_V.segment, fields: [1, 2, 3, 4, 0.5, "red"] },
    { tag: MARK_V.writing, fields: [5, 6, "hi", 12, "white"] },
  ] as Data[]);
  let got: Data | null = null;
  const then = (ev: Data) => { got = ev; return { tag: "std.unit.unit", fields: [] }; };
  const page = { tag: HTML_V.element, fields: ["canvas", toList([{ tag: HTML_V.paint, fields: [(() => marks) as never] }, { tag: HTML_V.on, fields: ["pointerdown", then as never] }]), toList([])] } as Data;
  const doc = fakeDoc();
  const make = doc.createElement;
  doc.createElement = (tag: string) => Object.assign(make(tag), { getContext: () => ctx, width: 200, height: 100 });
  const e = mountHtml(page, { cells: new Cells(), doc, call: (f, ...a) => (f as (...a: Value[]) => Value)(...a) }) as FakeEl & { getBoundingClientRect?: () => object };
  assert.deepEqual(drawn, [
    "clear 0 0 200 100",
    "fill style #fc0", "arc 10 20 3", "fill",
    "fill style black", "rect 0 0 4 5",
    "stroke style red", "width 0.5", "from 1 2", "to 3 4", "stroke",
    "fill style white", "font 12px system-ui, sans-serif", "text hi 5 6",
  ]);
  // Shown at twice its size: a click 40, 20 in is 20, 10 on the canvas.
  e.getBoundingClientRect = () => ({ left: 100, top: 40, width: 400, height: 200 });
  e.fire("pointerdown", { clientX: 140, clientY: 60 } as never);
  assert.deepEqual(got!.fields.slice(2, 4), [20, 10]);
});

test("a key a page listens for on a game's element doesn't scroll the page; in a field it types (G2b)", () => {
  const then = () => ({ tag: "std.unit.unit", fields: [] });
  const page = (tag: string) => ({ tag: HTML_V.element, fields: [tag, toList([{ tag: HTML_V.on, fields: ["keydown", then as never] }]), toList([])] }) as Data;
  const mount = (tag: string) => mountHtml(page(tag), { cells: new Cells(), doc: fakeDoc(), call: (f, ...a) => (f as (...a: Value[]) => Value)(...a) }) as FakeEl;
  const stopped = (e: FakeEl, key: string) => { let n = 0; e.fire("keydown", { key, preventDefault: () => n++ } as never); return n; };
  const canvas = mount("canvas");
  assert.equal(stopped(canvas, "ArrowUp"), 1);
  assert.equal(stopped(canvas, " "), 1);
  assert.equal(stopped(canvas, "a"), 0, "a letter isn't a scrolling key");
  const field = Object.assign(mount("input"), { tagName: "INPUT" });
  assert.equal(stopped(field, "ArrowLeft"), 0, "in a field the arrows move the caret");
});

test("a first draw past its time runs again once, and one past that too stays stopped (I371)", async () => {
  const call = (f: Value, ...a: Value[]) => (f as (...a: Value[]) => Value)(...a);
  // A view that takes `ms` of steps, then `again` ms once its first run
  // made what it makes once (a page's constants): past a 20 ms limit, then
  // within it. It runs again with the same time: with more, a view that
  // never ends held the editor's thread longer (thread-probe).
  const slow = (ms: number, again = ms) => { let first = true; return () => { const end = performance.now() + (first ? ms : again); first = false; while (performance.now() < end) spendStep(); return "drawn"; }; };
  const text = (ms: number, again?: number) => ({ tag: HTML_V.text, fields: [slow(ms, again) as never] }) as Data;
  const page = { tag: HTML_V.element, fields: ["div", toList([]), toList([text(40, 2), text(400)])] } as Data;
  const cells = new Cells();
  cells.kept = [];
  const e = mountHtml(page, { cells, doc: fakeDoc(), call, within: 20 }) as FakeEl;
  const shown = () => e.kids.map((c) => c.textContent);
  assert.deepEqual(shown(), [STUCK, STUCK]);
  // What runs it again is the runtime's, not a cell of the program's: a
  // paused page counts the program's cells against the compiled page's
  // (I475: Lights and panes couldn't be paused, 1 cell against 2).
  assert.deepEqual(cells.kept, []);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(shown(), ["drawn", STUCK]);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(shown(), ["drawn", STUCK]);
});

// I392: a canvas whose picture didn't finish says so, once, where a
// handler that stopped does: rain's frame, drawn on the CPU with no
// WebGPU, passed the editor's second and left a blank canvas, said nowhere.
test("a picture past its time says so once, and why (I392)", async () => {
  const call = (f: Value, ...a: Value[]) => (f as (...a: Value[]) => Value)(...a);
  const slow = () => { const end = performance.now() + 60; while (performance.now() < end) spendStep(); return toList([]); };
  const page = { tag: HTML_V.element, fields: ["canvas", toList([{ tag: HTML_V.paint, fields: [slow as never] }]), toList([])] } as Data;
  const said: string[] = [];
  mountHtml(page, { cells: new Cells(), doc: fakeDoc(), call, within: 20, stopped: (e) => said.push(`${(e as Error).name}: ${(e as Error).message}`) });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(said, ["PictureLate: The picture took more than 0.02 s to draw, so it stopped. Open in a tab draws it with no limit."]);
});
