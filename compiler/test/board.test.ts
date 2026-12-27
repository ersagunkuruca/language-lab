// board (compiler/gaps/board), GAPS.md round 8's program, a page written
// in the editor: the evaluator, the core IR's page and the hand-written
// ideal must draw the same page at the start and after every phase of the
// same session (cards added, moved, pointed, renamed, filtered, searched,
// undone and redone, a focus timer run for frames, saved, loaded, picked,
// deleted).

import { test } from "node:test";
import assert from "node:assert/strict";
import { run, session, shown, ways } from "../gaps/board.ts";

const w = await ways();
const phases = ["start", ...session(1).map(([n]) => n)];

for (const n of [0, 12]) test(`board: the four agree on a session with ${n} cards added`, () => {
  const want = run(w.ideal, n).pages;
  for (const way of ["evaluator", "core"] as const) {
    const got = run(w[way], n).pages;
    got.forEach((p, i) => assert.equal(p, want[i], `${way}, after ${phases[i]}`));
  }
  // and what they agree on is right
  const end = want.at(-1)!;
  if (n === 12) {
    assert.match(want[phases.indexOf("add")], /To do · 14 cards · 35 pt/);
    assert.match(want[phases.indexOf("filter")], /Tagged #t3/);
    assert.match(want[phases.indexOf("focus")], /Focus: “[^”]+”, 24:57 left/);
    assert.match(want[phases.indexOf("save, load")], /Loaded 17 cards/);
  }
  assert.match(end, /<section class="history">/);
});

test("board on the core IR: its reads of the state wait on the places they use (C162b)", async () => {
  const { lowerCore, emitCoreJs } = await import("../src/core-js.ts");
  const { program } = await import("../gaps/board.ts");
  const { code, info, names, main } = program();
  const js = emitCoreJs(lowerCore(code, info, names, [main])).js;
  const reads = js.match(/R\.rt\("readPaths:[^"]*"/g) ?? [];
  // The progress bar, the tags, the counts and the history each read a few
  // places of the cards, not the whole state.
  assert.ok(reads.length >= 8, `${reads.length} reads followed`);
  assert.ok(reads.some((r) => r.includes("*/")), "a read of every card's field");
});

test("board on the core IR: a running frame runs no column again, the card's changed time put into the column that holds it (C162c)", async () => {
  const { lowerCore, emitCoreJs } = await import("../src/core-js.ts");
  const { program, ways, session } = await import("../gaps/board.ts");
  const { Cells } = await import("../../ters/src/lang/cells.ts");
  const { code, info, names, main } = program();
  const js = emitCoreJs(lowerCore(code, info, names, [main])).js;
  assert.ok((js.match(/R\.rt\("readPaths:[^"]*\|[^"]*"/g) ?? []).length >= 1, "a column keeps the cards it hands on");
  const w = await ways();
  const P = Cells.prototype as unknown as { recompute: (n: { label: string }) => void };
  const was = P.recompute, runs: string[] = [];
  let on = false;
  P.recompute = function (this: unknown, n: { label: string }) { if (on) runs.push(n.label); return was.call(this, n); };
  try {
    const root = w.core();
    for (const [name, act] of session(50)) {
      on = name === "focus";
      act(root);
      if (on) break;
    }
  } finally { P.recompute = was; }
  assert.ok(runs.length > 0, "the frames ran something");
  assert.equal(runs.filter((l) => l === "formula").length, 0, `formulas run in the frames: ${runs.join(" ")}`);
});

test("board on the core IR: a card added makes one row and puts only it on the page (C287)", async () => {
  const { all } = await import("../gaps/board.ts");
  const { Cells } = await import("../../ters/src/lang/cells.ts");
  const { FakeEl } = await import("../../ters/test/fakedom.ts");
  const root = w.core();
  const [add] = session(30);
  add[1](root);
  const list = all(root, "stage-todo")[0], first = all(list, "card")[0];
  // The rows each made, and the children the page put again all at once.
  const P = Cells.prototype as unknown as { recompute: (n: unknown) => void };
  const E = FakeEl.prototype as unknown as { replaceChildren: (...k: unknown[]) => void };
  const [was, put] = [P.recompute, E.replaceChildren];
  let rows = 0, most = 0;
  P.recompute = function (this: { rowsMade: number }, n: unknown) { const r = this.rowsMade; was.call(this, n); rows += this.rowsMade - r; };
  E.replaceChildren = function (this: unknown, ...k: unknown[]) { most = Math.max(most, k.length); put.apply(this, k); };
  try { session(5)[0][1](root); } finally { [P.recompute, E.replaceChildren] = [was, put]; }
  assert.equal(all(root, "stage-todo")[0], list, "the column is the same element");
  assert.equal(all(list, "card")[0], first, "and its first card the same row");
  assert.equal(all(list, "card").length, all(root, "card").filter((c) => all(list, "card").includes(c)).length);
  assert.ok(rows <= 5 * 2, `${rows} rows made for 5 cards`);
  assert.ok(most < 30, `children put again at once: ${most}`);
});

// A column drawn again with the rows it had and one more at the end, or
// the same rows (the columns the card didn't go to), finds its rows by
// value alone (C354e, html.ts `keptKids`): no row it had is looked up,
// marked or put again, so an add costs the new card, not the column.
test("board on the core IR: a card added marks or moves none of the rows already drawn (C354e)", async () => {
  const { all } = await import("../gaps/board.ts");
  const { FakeEl } = await import("../../ters/test/fakedom.ts");
  const root = w.core();
  session(30)[0][1](root);
  session(2)[0][1](root);
  const cards = all(root, "card").slice(), lists = new Set<unknown>(cards.map((c) => (c as unknown as { parent: unknown }).parent));
  const E = FakeEl.prototype as unknown as { insertBefore: (n: unknown, b: unknown) => void; removeChild: (n: unknown) => void };
  const [put, gone, mark] = [E.insertBefore, E.removeChild, WeakSet.prototype.add];
  let puts = 0, removed = 0, marks = 0;
  E.insertBefore = function (this: unknown, n: unknown, b: unknown) { if (lists.has(this)) puts++; put.call(this, n, b); };
  E.removeChild = function (this: unknown, n: unknown) { if (lists.has(this)) removed++; gone.call(this, n); };
  WeakSet.prototype.add = function (this: WeakSet<object>, x: object) { marks++; return mark.call(this, x); };
  try { session(5)[0][1](root); } finally { [E.insertBefore, E.removeChild, WeakSet.prototype.add] = [put, gone, mark]; }
  assert.equal(removed, 0);
  assert.equal(puts, 5, "one card put in a column for each added");
  assert.ok(marks < 40, `${marks} marks for 5 cards among ${cards.length}`);
  // The rows drawn before are the same elements, in the same order.
  const now = all(root, "card");
  assert.ok(cards.every((c) => now.includes(c)) && now.length === cards.length + 5, "every row drawn before is the same element");
});

// The page's tags, as set(flat map(cards, (c) => c.tags)): after an add the
// flat map works out the new card's tags alone and the set adds only them
// (C354b, C354d). C408's map in order pushes onto the back of an array of
// its own, a push the memo's check refused, so every add flattened and
// added every card's tags again (C354g).
test("board on the core IR: the tags' flat map and the columns' keep are kept, so an add works out one card (C354g, C354h)", async () => {
  const { program } = await import("../gaps/board.ts");
  const { represented } = await import("../../ters/cli/represented.ts");
  const { representationsIn } = await import("../../ters/src/lang/represent.ts");
  const { emitCoreJs, lowerCore } = await import("../src/core-js.ts");
  const { code, info, names, main, own, options } = program();
  const r = represented({ title: "board", code, own, names, info, reps: representationsIn(code, info, names, own), options }, main, true);
  const ir = lowerCore(r.code, r.info, r.names, [main]);
  const { js, names: fns } = emitCoreJs(ir);
  const at = ir.funcs.map((f, i) => [f.name, i] as const).filter(([n]) => n.startsWith("flat map·all tags"));
  assert.ok(at.length > 0, "the tags' flat map");
  for (const [n, i] of at) assert.match(js, new RegExp(`function ${fns[i].replace("$", "\\$")}\\$m\\(`), `${n} works out only new items`);
  // And the columns' keep (at stage): its copy for the closure is the
  // prelude's code too, so it keeps its answers (C354h).
  const kept = ir.funcs.map((f, i) => [f.name, i] as const).filter(([n]) => n === "keep·at stage.λ");
  assert.ok(kept.length > 0, "the columns' keep");
  for (const [n, i] of kept) assert.match(js, new RegExp(`function ${fns[i].replace("$", "\\$")}\\$m\\(`), `${n} works out only new items`);
});

// The search box: a card shows when its text contains each word, tested by
// a `first` of a search. That test only computes, so the cards that passed
// are kept with the filter (memo-calls.ts, C354j): a card added while
// searching tests that card, not all of them again.
test("board on the core IR: a card added tests only that card against the search (C354j)", async () => {
  const { all } = await import("../gaps/board.ts");
  // A card's text is looked through with indexOf.
  const was = String.prototype.indexOf;
  let tests = 0;
  String.prototype.indexOf = function (this: string, ...xs: [string, number?]) { tests++; return was.apply(this, xs); };
  type Typed = { tag: string; kids: Typed[]; type_: (s: string) => void };
  const pages = (way: "core" | "evaluator") => {
    const root = w[way](), out: string[] = [];
    const type = (s: string) => { const find = (e: Typed): Typed | undefined => (e.tag === "input" ? e : e.kids?.map(find).find(Boolean)); find(all(root, "search")[0] as unknown as Typed)!.type_(s); };
    const step = (go: () => void) => { const before = tests; go(); out.push(shown(root)); return tests - before; };
    step(() => session(20)[0][1](root));
    step(() => type("Card 1"));
    const each = [1, 1, 1].map(() => step(() => session(1)[0][1](root)));
    step(() => type("Card 1 0"));
    each.push(step(() => session(1)[0][1](root)));
    step(() => type(""));
    return { out, each };
  };
  try {
    const core = pages("core");
    assert.deepEqual(core.out, pages("evaluator").out);
    assert.ok(core.each.every((n) => n > 0 && n <= 8), `looks an add took: ${core.each}`);
  } finally { String.prototype.indexOf = was; }
});
