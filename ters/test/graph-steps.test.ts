// The graph draws an action's steps in the order they run (Ersagun
// 2026-11-22: chapters' main, "the action ordering … is broken in both
// views"; "weird decisions for the last action").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "../src/io.ts";
import type { Id, NodeOf } from "../src/model.ts";
import { isCall, nodeValues, replace, subtree } from "../src/model.ts";
import { infer } from "../src/lang/infer.ts";
import { loadProgram } from "../src/lang/load.ts";

class El {
  attrs = new Map<string, string>();
  children: El[] = [];
  parentElement: El | null = null;
  textContent = "";
  tagName: string;
  constructor(tag: string) { this.tagName = tag; }
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); }
  getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  removeAttribute(k: string) { this.attrs.delete(k); }
  get childNodes() { return this.children; }
  private adopt(els: El[]) { for (const e of els) { e.parentElement?.children.splice(e.parentElement.children.indexOf(e), 1); e.parentElement = this; } return els; }
  append(...els: El[]) { this.children.push(...this.adopt(els)); }
  prepend(...els: El[]) { this.children.unshift(...this.adopt(els)); }
  replaceChildren(...els: El[]) { this.children = []; this.append(...els); }
  addEventListener() {}
  get firstChild() { return this.children[0] ?? null; }
  get lastElementChild(): El | null { return this.children.at(-1) ?? null; }
  get classList() { return { add: (c: string) => this.setAttribute("class", `${this.getAttribute("class") ?? ""} ${c}`.trim()), contains: (c: string) => (this.getAttribute("class") ?? "").split(" ").includes(c) }; }
  all(): El[] { return [this, ...this.children.flatMap((c) => c.all())]; }
}
(globalThis as unknown as { document: unknown }).document = { createElementNS: (_: string, tag: string) => new El(tag), createElement: (tag: string) => new El(tag), documentElement: { classList: { contains: () => false, toggle() {}, add() {} } } };
(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 0;
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} };
const { typedGraph } = await import("../../editor/typedGraph.ts");

const draw = (folder: string, def: string) => {
  const p = loadProgram(join(root, "examples", folder));
  const svg = typedGraph(p.code, p.pres, infer(p.code, p.pres.names), p.named(def), {
    selected: null, select() {}, open() {}, canUse: () => null, use() {}, clear() {}, addDot() {},
    canShare: () => () => null, share() {}, at: {}, moved() {}, named: new Set(), folded: new Set(), order: true,
  } as never).root as unknown as El;
  return { p, svg };
};

test("a step with no name that nothing reads is numbered as a step, not a let called ?", () => {
  // ledger's usage, written as text: print error(…), then 2.
  const { svg } = draw("ledger", "usage");
  const titles = svg.all().map((e) => e.children.find((c) => c.tagName === "title")?.textContent ?? "");
  assert.ok(titles.some((t) => t.startsWith("Step 1 of 2")), "the print is step 1");
  assert.ok(!svg.all().some((e) => /\bdotl\b/.test(e.getAttribute("class") ?? "") && e.textContent === "?"), "no dot called ?");
});

test("statements are one in order node, an input each, the value last", () => {
  // chapters' main: otherwise → print error(usage); 2. No frame round it:
  // the node holds the steps, and its output is the 2 (Ersagun 2026-11-22).
  const { p, svg } = draw("chapters", "main");
  const match = subtree(p.code, p.named("main")).map((x) => p.code.nodes[x]).find((n) => n.kind === "match" && n.otherwise && isCall(p.code.nodes[n.otherwise]))!;
  const otherwise = (match as { otherwise: Id }).otherwise;
  assert.ok(!svg.all().some((e) => e.getAttribute("data-frame") === otherwise), "no frame round the otherwise");
  const node = svg.all().find((e) => e.tagName === "rect" && e.getAttribute("data-id") === otherwise && /\border\b/.test(e.getAttribute("class") ?? ""));
  assert.ok(node, "the otherwise is an in order node");
  const g = node!.parentElement!;
  assert.deepEqual(g.children.filter((c) => c.getAttribute("class") === "portl").map((c) => c.textContent), ["1", "2"]);
});

test("order arrows run between actions only: none from a print to the value given after it", () => {
  // ledger's usage: print error(…), then 2. One action, so no arrow.
  assert.equal(draw("ledger", "usage").svg.all().filter((e) => e.getAttribute("class") === "then").length, 0);
});

test("a case that says what the otherwise says is drawn once", () => {
  // chapters' main: a list of one gives the usage message, as otherwise does.
  const { svg } = draw("chapters", "main");
  const usage = svg.all().filter((e) => e.tagName === "text" && /usage: chapters/.test(e.textContent));
  assert.equal(usage.length, 1, "the usage message once");
});


test("a node's comment is its top line, and a folded frame's mark says the comments of the nodes it hides (QA 11-22b L3, E316)", () => {
  const p = loadProgram(join(root, "examples", "queens"));
  const safe = p.named("safe");
  const abs = subtree(p.code, safe).find((x) => { const n = p.code.nodes[x]; return isCall(n) && p.pres.names[(p.code.nodes[n.fn] as { target?: string }).target ?? ""] === "abs"; })!;
  const pres = { ...p.pres, comments: { ...p.pres.comments, [abs]: "how far apart" } };
  const svg = (folded: Set<string>) => typedGraph(p.code, pres, infer(p.code, p.pres.names), safe, {
    selected: null, select() {}, open() {}, canUse: () => null, use() {}, clear() {}, addDot() {},
    canShare: () => () => null, share() {}, at: {}, moved() {}, named: new Set(), folded, fold() {}, order: false,
  } as never).root as unknown as El;
  const notes = (e: El) => e.all().filter((x) => /\bcmt-mark\b/.test(x.getAttribute("class") ?? "")).map((x) => x.children.find((c) => c.tagName === "title")!.textContent);
  const open = svg(new Set());
  // The comment is the node's top row: inside the node's own group and
  // box, the box grown upward by the row, the whole comment on hover.
  const rows = open.all().filter((x) => /\bcmt-row\b/.test(x.getAttribute("class") ?? ""));
  assert.equal(rows.length, 1);
  // The box widened for it (I382: abs alone is narrow), the whole on hover too.
  assert.equal(rows[0].children.find((c) => c.tagName === "text")!.textContent, "how far apart");
  const node = open.all().find((x) => x.tagName === "g" && x.children.includes(rows[0]))!;
  assert.ok(node.children.some((c) => c.getAttribute("data-id") === abs || c.getAttribute("data-slot") === abs), "in abs's own node");
  const box = node.children.find((c) => c.tagName === "rect")!;
  assert.equal(Number(box.getAttribute("y")), -16);
  assert.match(box.children.find((c) => c.tagName === "title")?.textContent ?? "", /^how far apart/);
  assert.equal(open.all().filter((x) => /\bcmt-line\b/.test(x.getAttribute("class") ?? "")).length, 0, "no line floating above a node");
  assert.deepEqual(notes(open), []);
  // Every frame folded: the box that holds abs says its comment.
  const frames = new Set(open.all().map((x) => x.getAttribute("data-frame")).filter((x): x is string => !!x && x !== safe));
  assert.ok(frames.size > 0);
  assert.deepEqual(notes(svg(frames)), ["how far apart"]);
});

test("a narrow node widens for its comment's first line, up to a cap past which it's cut (I382)", () => {
  const p = loadProgram(join(root, "examples", "queens"));
  const safe = p.named("safe");
  const hooks = { selected: null, select() {}, open() {}, canUse: () => null, use() {}, clear() {}, addDot() {}, canShare: () => () => null, share() {}, at: {}, moved() {}, named: new Set(), folded: new Set(), fold() {}, order: false } as never;
  const draw = (comments: Record<string, string>) => typedGraph(p.code, { ...p.pres, comments: { ...p.pres.comments, ...comments } }, infer(p.code, p.pres.names), safe, hooks).root as unknown as El;
  const plain = draw({});
  // A value: the narrowest kind of node.
  const lit = plain.all().find((x) => x.tagName === "rect" && /\bpill lit\b/.test(x.getAttribute("class") ?? ""))!;
  const id = lit.getAttribute("data-id")!, w0 = Number(lit.getAttribute("width"));
  const widthOf = (e: El) => Number(e.all().find((x) => x.tagName === "rect" && x.getAttribute("data-id") === id)!.getAttribute("width"));
  const rowOf = (e: El) => e.all().find((x) => /\bcmt-row\b/.test(x.getAttribute("class") ?? ""))!.children.find((c) => c.tagName === "text")!.textContent;
  const short = draw({ [id]: "the start" });
  assert.ok(widthOf(short) > w0, `${widthOf(short)} > ${w0}`);
  assert.equal(rowOf(short), "the start");
  const long = draw({ [id]: "a distance of one row, which every earlier queen is checked against" });
  assert.ok(widthOf(long) <= 180);
  assert.match(rowOf(long), /^a distance.*…$/);
});

test("a frame's own comment is its top row too, open or folded, and a folded frame around it counts it (I381)", () => {
  const hooks = (folded: Set<string>) => ({
    selected: null, select() {}, open() {}, canUse: () => null, use() {}, clear() {}, addDot() {},
    canShare: () => () => null, share() {}, at: {}, moved() {}, named: new Set(), folded, fold() {}, order: false,
  }) as never;
  // A definition with a frame inside another: their boxes one inside the other.
  const box = (r: El) => ["x", "y", "width", "height"].map((k) => Number(r.getAttribute(k)));
  const within = (a: El, b: El) => { const [ax, ay, aw, ah] = box(a), [bx, by, bw, bh] = box(b); return a !== b && ax >= bx && ay >= by && ax + aw <= bx + bw && ay + ah <= by + bh; };
  const found = (() => {
    for (const ex of ["queens", "countdown", "pond-page"]) {
      const p = loadProgram(join(root, "examples", ex));
      for (const def of p.own.defs) {
        const e = typedGraph(p.code, p.pres, infer(p.code, p.pres.names), def, hooks(new Set())).root as unknown as El;
        const rects = e.all().filter((x) => x.tagName === "rect" && x.getAttribute("data-frame") && x.getAttribute("data-frame") !== def);
        const pair = rects.flatMap((a) => rects.filter((b) => within(a, b)).map((b) => [a, b]))[0];
        if (pair) return { p, def, inner: pair[0].getAttribute("data-frame")!, outer: pair[1].getAttribute("data-frame")! };
      }
    }
  })();
  assert.ok(found, "a frame inside another");
  const { p, def, inner, outer } = found;
  const pres = { ...p.pres, comments: { ...p.pres.comments, [inner]: "one queen against the others" } };
  const svg = (folded: Set<string>) => typedGraph(p.code, pres, infer(p.code, p.pres.names), def, hooks(folded)).root as unknown as El;
  const rowsOf = (e: El) => e.all().filter((x) => /\bcmt-row\b/.test(x.getAttribute("class") ?? "") && /^one queen/.test(x.children.find((c) => c.tagName === "text")?.textContent ?? ""));
  // Open: the row inside the frame's box, at its top, the title below it,
  // the whole comment on hover.
  const open = svg(new Set());
  const rows = rowsOf(open);
  assert.equal(rows.length, 1);
  const rect = open.all().find((x) => x.tagName === "rect" && x.getAttribute("data-frame") === inner)!;
  const [x, y] = box(rect);
  const rowY = Number(rows[0].children.find((c) => c.tagName === "text")!.getAttribute("y"));
  assert.ok(rowY > y && rowY < y + 16, "in the box's top row");
  assert.match(rect.children.find((c) => c.tagName === "title")?.textContent ?? "", /one queen against the others/);
  const title = open.all().find((c) => c.tagName === "text" && /\brt\b/.test(c.getAttribute("class") ?? "") && Number(c.getAttribute("x")) === x + 10 && Number(c.getAttribute("y")) > y && Number(c.getAttribute("y")) < y + 40)!;
  assert.ok(Number(title.getAttribute("y")) > rowY, "the title under the comment");
  // Folded: the folded box's own top row.
  const folded = svg(new Set([inner]));
  const fr = rowsOf(folded);
  assert.equal(fr.length, 1);
  const g = folded.all().find((x) => x.tagName === "g" && x.children.includes(fr[0]))!;
  assert.ok(g.children.some((c) => c.getAttribute("data-frame") === inner), "in the folded box's own group");
  // Folded inside a folded frame: that one's mark says it.
  const marks = svg(new Set([outer])).all().filter((x) => /\bcmt-mark\b/.test(x.getAttribute("class") ?? "")).map((x) => x.children.find((c) => c.tagName === "title")!.textContent);
  assert.ok(marks.some((m) => m.includes("one queen against the others")), marks.join(" | "));
});

test("a list made with cons ends in an input that takes the rest (I9025)", async () => {
  // Ersagun 12-22: cons((head, 1), nil) was drawn as a list of one, with
  // no input where the rest of the list was to go.
  const { fillValue } = await import("../../editor/typed.ts");
  const p = loadProgram(join(root, "examples", "sort"));
  const names = p.pres.names, insert = p.named("insert");
  const arm = nodeValues(p.code.nodes).find((n): n is NodeOf<"arm"> => n.kind === "arm" && n.results.some((r) => !!r && names[r] === "tail′") && subtree(p.code, insert).includes(n.id))!;
  const open = replace(p.code, arm.body, () => ({ kind: "hole" }));
  const r = fillValue(open, names, infer(open, names), arm.body, "cons(head, nil)", insert);
  assert.ok(r.ok, !r.ok ? r.reason : "");
  if (!r.ok) return;
  const cons = r.code.nodes[arm.body];
  assert.ok(isCall(cons));
  const nil = cons.args[1];
  const svg = typedGraph(r.code, { ...p.pres, names: r.names }, infer(r.code, r.names), insert, {
    selected: null, select() {}, open() {}, canUse: () => null, use() {}, clear() {}, addDot() {},
    canShare: () => () => null, share() {}, at: {}, moved() {}, named: new Set(), folded: new Set(), order: true,
  } as never).root as unknown as El;
  assert.ok(svg.all().some((e) => e.getAttribute("data-id") === nil || e.getAttribute("data-edge") === nil), "the nil is drawn, wired into the list");
});

test("a node resized by hand keeps its width when it has a comment (I9031)", () => {
  // Ersagun 12-22: a comment widened a node he had resized, and it couldn't
  // be resized narrower again.
  const p = loadProgram(join(root, "examples", "queens"));
  const safe = p.named("safe");
  const abs = subtree(p.code, safe).find((x) => { const n = p.code.nodes[x]; return isCall(n) && p.pres.names[(p.code.nodes[n.fn] as { target?: string }).target ?? ""] === "abs"; })!;
  const pres = { ...p.pres, comments: { ...p.pres.comments, [abs]: "how far apart the two queens are, across" } };
  const width = (sizes?: Record<string, { w: number; h: number }>) => {
    const svg = typedGraph(p.code, pres, infer(p.code, p.pres.names), safe, {
      selected: null, select() {}, open() {}, canUse: () => null, use() {}, clear() {}, addDot() {},
      canShare: () => () => null, share() {}, at: {}, moved() {}, named: new Set(), folded: new Set(), order: false, ...(sizes ? { sizes, resized() {} } : {}),
    } as never).root as unknown as El;
    return Number(svg.all().find((e) => e.tagName === "rect" && e.getAttribute("data-id") === abs)!.getAttribute("width"));
  };
  const wide = width();
  assert.ok(wide > 150, `the comment widens it: ${wide}`);
  assert.ok(width({ [abs]: { w: 60, h: 30 } }) < 100, "resized, it's as narrow as it was made");
});

test("a wire carrying a tuple is one thick wire with nothing written on it (I9034)", () => {
  // Ersagun 12-22: the label over it ("a, a where a is a Number") and the
  // click that split it into strands are gone; the thick wire stays.
  const { svg } = draw("conjugate", "main");
  assert.ok(svg.all().some((e) => /\bbundle\b/.test(e.getAttribute("class") ?? "")), "a tuple's wire is drawn thick");
  assert.ok(!svg.all().some((e) => /\bbundle-l\b|\bstrand\b/.test(e.getAttribute("class") ?? "") || e.getAttribute("data-fan")));
});

test("a frame in a frame is shaded the other way (I9033)", () => {
  // Ersagun 12-22: frames inside frames couldn't be told apart; no borders.
  const { svg } = draw("chapters", "main");
  const frames = svg.all().filter((e) => e.tagName === "rect" && e.getAttribute("data-frame"));
  assert.ok(frames.some((e) => /\bdeep\b/.test(e.getAttribute("class") ?? "")), "one is shaded deeper");
  assert.ok(frames.some((e) => !/\bdeep\b|\bdef\b/.test(e.getAttribute("class") ?? "")), "the one it's in isn't");
});

test("an empty input takes a click a few pixels around it (I9022)", () => {
  // Ersagun 12-22: right-clicking a hole was hit or miss. Zoomed out, an
  // empty input was drawn 3 pixels across, and a click just beside it
  // went to the node or the canvas.
  const p = loadProgram(join(root, "examples", "queens"));
  const safe = p.named("safe");
  const abs = subtree(p.code, safe).find((x) => { const n = p.code.nodes[x]; return isCall(n) && p.pres.names[(p.code.nodes[n.fn] as { target?: string }).target ?? ""] === "abs"; })!;
  const arg = (p.code.nodes[abs] as { args: string[] }).args[0];
  const open = replace(p.code, arg, () => ({ kind: "hole" }));
  const svg = typedGraph(open, p.pres, infer(open, p.pres.names), safe, {
    selected: null, select() {}, open() {}, canUse: () => null, use() {}, clear() {}, addDot() {},
    canShare: () => () => null, share() {}, at: {}, moved() {}, named: new Set(), folded: new Set(), order: true,
  } as never).root as unknown as El;
  const at = (cls: RegExp) => svg.all().filter((e) => e.tagName === "circle" && cls.test(e.getAttribute("class") ?? "") && e.getAttribute("data-slot") === arg);
  assert.equal(at(/\binp empty\b/).length, 1, "the empty input is drawn");
  const hit = at(/^hit$/);
  assert.equal(hit.length, 1, "with a wider target over it");
  assert.equal(hit[0].getAttribute("data-id"), arg);
});

test("a fold's answer for the rest says on hover what it holds (I9029)", () => {
  // Ersagun 12-22: tail′ gave no idea where the list he was building came from.
  const { svg } = draw("sort", "insert");
  const hints = svg.all().filter((e) => e.tagName === "title" && /^tail′: what this fold gives for tail\b/.test(e.textContent));
  assert.equal(hints.length, 2, "on the port and on its name");
});

test("parts laid over one another are counted, for the Tidy button (I9021)", async () => {
  // Ersagun 12-22: after a few edits, frames and nodes lay over one another,
  // and Tidy everything, which spaces them out, was only in a menu.
  const { graphOverlaps } = await import("../../editor/typedGraph.ts");
  const p = loadProgram(join(root, "examples", "queens"));
  const safe = p.named("safe");
  const hooks = (at: Record<string, { x: number; y: number }>) => ({
    selected: null, select() {}, open() {}, canUse: () => null, use() {}, clear() {}, addDot() {},
    canShare: () => () => null, share() {}, at, moved() {}, named: new Set(), folded: new Set(), order: true,
  }) as never;
  const info = infer(p.code, p.pres.names);
  const before = graphOverlaps(p.code, p.pres, info, safe, hooks({}));
  const g = typedGraph(p.code, p.pres, info, safe, hooks({}));
  const svg = g.root as unknown as El;
  const nodes = [...new Set(svg.all().map((e) => e.getAttribute("data-move")).filter((m): m is string => !!m && !!g.posOf(m)))];
  assert.ok(nodes.length >= 2);
  const [a, b] = nodes;
  const spot = { x: 2000, y: 2000 };
  const after = graphOverlaps(p.code, p.pres, info, safe, hooks({ [a]: spot, [b]: spot }));
  assert.ok(after > before, `two nodes put in one place are counted: ${before} -> ${after}`);
});

test("a value's chip is hidden until its wire or port is pointed at (I9035)", () => {
  // Ersagun 12-26: every value along the edges at once read as part of the
  // program. He chose to see one only on hovering its edge.
  const p = loadProgram(join(root, "examples", "queens"));
  const safe = p.named("safe");
  const values = new Map(subtree(p.code, safe).filter((x) => isCall(p.code.nodes[x])).map((x) => [x, `value of ${x}`]));
  const svg = typedGraph(p.code, p.pres, infer(p.code, p.pres.names), safe, {
    selected: null, select() {}, open() {}, canUse: () => null, use() {}, clear() {}, addDot() {},
    canShare: () => () => null, share() {}, at: {}, moved() {}, named: new Set(), folded: new Set(), order: true, values,
  } as never).root as unknown as El;
  const chips = svg.all().filter((e) => (e.getAttribute("class") ?? "").split(" ").includes("val"));
  assert.ok(chips.length > 0, "there are chips");
  assert.ok(chips.every((c) => !c.classList.contains("on")), "none shows at rest");
  const from = new Set(svg.all().map((e) => e.getAttribute("data-from")).filter(Boolean));
  assert.ok(chips.filter((c) => from.has(c.getAttribute("data-at"))).length >= chips.length - 1, "each but the result's is found from its wire");
  const page = readFileSync(join(root, "..", "editor", "page.html"), "utf8");
  assert.match(page, /\.tgraph \.val \{ display: none;/);
});

test("a graph drawn again with a node moved draws its wires where they are now (L432)", () => {
  // The ways of the last few drawings are kept, by where everything is.
  const p = loadProgram(join(root, "examples", "queens"));
  const safe = p.named("safe"), info = infer(p.code, p.pres.names);
  let n = 0;
  const wires = (at: Record<string, { x: number; y: number }>) => {
    const g = typedGraph(p.code, p.pres, info, safe, {
      selected: null, select() {}, open() {}, canUse: () => null, use() {}, clear() {}, addDot() {},
      canShare: () => () => null, share() {}, at, moved() {}, named: new Set(), folded: new Set(), order: true,
    } as never, `L432 ${n++}`);
    const all = (g.root as unknown as El).all();
    return { g, all, ds: all.filter((e) => (e.getAttribute("class") ?? "").startsWith("tw")).map((e) => e.getAttribute("d")) };
  };
  const first = wires({});
  const node = first.all.map((e) => e.getAttribute("data-move")).find((m): m is string => !!m && !!first.g.posOf(m))!;
  assert.deepEqual(wires({}).ds, first.ds, "drawn again, the same");
  assert.notDeepEqual(wires({ [node]: { x: 900, y: 900 } }).ds, first.ds, "a moved node's wires follow it");
  assert.deepEqual(wires({}).ds, first.ds, "and are back when it is");
});
