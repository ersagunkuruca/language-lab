// The editor's Blocks pane (editor/typed.ts renderTyped) reads as the blocks
// text does (src/lang/render.ts): field reads, values taken apart, actions
// by name and nested patterns. Drawn on a document small enough to print,
// one line per line of the pane.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { root } from "../src/io.ts";
import { infer } from "../src/lang/infer.ts";
import { loadProgram } from "../src/lang/load.ts";
import { subtree, isCall, nodeValues, withNodes } from "../src/model.ts";
import { ARITH } from "../src/lang/std.ts";

class El {
  kids: (El | string)[] = [];
  attrs = new Map<string, string>();
  title = "";
  tag: string;
  constructor(tag: string) { this.tag = tag; }
  setAttribute(k: string, v: string) { this.attrs.set(k, v); }
  append(...ks: (El | string)[]) { this.kids.push(...ks); }
  get textContent(): string { return this.kids.map((k) => (typeof k === "string" ? k : k.textContent)).join(""); }
  // What it reads, without what only the pane shows beside it (types).
  get text(): string { return this.kids.map((k) => (typeof k === "string" ? k : /\baside\b/.test(k.attrs.get("class") ?? "") ? "" : k.text)).join(""); }
  // Lines as the pane shows them: each .ln on its own line, indented as
  // far as the boxes around it are (22px is two spaces of the text).
  lines(): string[] {
    const out: string[] = [];
    const walk = (e: El, ind: string) => {
      const pad = /padding-left: (\d+)px/.exec(e.attrs.get("style") ?? "")?.[1];
      const more = pad ? " ".repeat(+pad / 11) : /\bind\b/.test(e.attrs.get("class") ?? "") ? "  " : "";
      if (/\bln\b/.test(e.attrs.get("class") ?? "")) { out.push(ind + more + e.text); return; }
      for (const k of e.kids) if (typeof k !== "string") walk(k, ind + more);
    };
    walk(this, "");
    return out;
  }
}
(globalThis as unknown as { document: unknown }).document = { createElement: (tag: string) => new El(tag) };
const { renderTyped } = await import("../../editor/typed.ts");
const { renderBlocks, blocksOf, blocksText } = await import("../src/lang/render.ts");

const pane = (example: string, def: string) => {
  const p = loadProgram(join(root, "examples", example));
  return (renderTyped(p.code, p.pres, infer(p.code, p.pres.names), p.named(def), null) as unknown as El).lines().map((l) => l.trim());
};

test("the Blocks pane reads a field as p.x", () => {
  assert.ok(pane("ledger", "larger").some((l) => l.includes("b.cents < a.cents")), pane("ledger", "larger").join("\n"));
});

test("the Blocks pane reads a value taken apart as a step", () => {
  const results = pane("countdown", "results");
  assert.ok(results.includes("found(expr, value) = results(front)"), results.join("\n"));
});

test("the Blocks pane reads an action by name", () => {
  const main = pane("queens", "main");
  assert.ok(main.some((l) => l.includes("first(queens(8), else nil)")) && main.some((l) => l.includes("count(queens(8))")), main.join("\n"));
});

test("the Blocks pane reads nested matches as rows of patterns", () => {
  const parse = pane("ledger", "parse");
  assert.ok(parse.some((l) => l.startsWith("[date, account, cents, memo] → entry(")), parse.join("\n"));
  assert.ok(!parse.some((l) => l.startsWith("match ‹after") || l.startsWith("match after")), parse.join("\n"));
});

// (Cases that say the same thing still read once in the text and stay
// separate rows in the pane, each its own node to edit: PATTERNS.md step 4.)
test("the Blocks pane shows every definition line for line as the blocks text prints it", () => {
  for (const example of ["queens", "countdown", "sort", "dice", "physics", "effects", "relations"]) {
    const p = loadProgram(join(root, "examples", example));
    const info = infer(p.code, p.pres.names);
    for (const def of p.own.defs) {
      // A long text is clipped in the pane; what the text says is the same.
      const texts = (ls: string[]) => ls.map((l) => l.replace(/"(?:[^"\\]|\\.)*"(?: · \d+ lines)?/g, '"…"'));
      // (The pane's own text: it reads steps in braces, and short ones on
      // one line, where the text an LLM reads keeps a step a line.)
      const text = texts(blocksText(blocksOf(p.code, p.pres, info, def, { pane: true })));
      const shown = texts((renderTyped(p.code, p.pres, info, def, null) as unknown as El).lines());
      assert.deepEqual(shown, text, `${example} ${p.pres.names[def]}`);
    }
  }
});

test("a map written out reads as a table, keys left; a set as a column", async () => {
  const { Lang } = await import("../src/lang/dsl.ts");
  const { LIBRARY } = await import("../src/lang/library.ts");
  const { base, baseNames, checkOptions } = await import("../src/lang/load.ts");
  const { PAIR_V } = await import("../src/lang/std.ts");
  const { readFileSync } = await import("node:fs");
  const lib = (name: string) => LIBRARY.modules.flatMap((m) => m.exports).find((d) => LIBRARY.names[d] === name)!;
  const k = new Lang(LIBRARY.code);
  const ages = k.def("ages"), colours = k.def("colours");
  k.define(ages, k.call(lib("as map"), k.list(...([["ann", 31], ["bo", 4]] as const).map(([n, a]) => k.call(PAIR_V, k.lit(n), k.lit(a))))));
  k.define(colours, k.call(lib("as set"), k.list(k.lit("red"), k.lit("blue"))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  const pres = { names, comments: {}, hints: {}, style: JSON.parse(readFileSync(join(root, "styles", "blocks.json"), "utf8")) };
  const text = (d: string) => renderBlocks(code, pres, info, d).split("\n").slice(1);
  // One row per entry, and the arrows line up.
  const rows = text(ages).slice(1);
  assert.deepEqual(rows.map((r) => r.trim().split(/\s*→\s*/)), [['"ann"', "31"], ['"bo"', "4"]], text(ages).join("\n"));
  assert.equal(new Set(rows.map((r) => r.indexOf("→"))).size, 1, rows.join("\n"));
  assert.deepEqual(text(colours).slice(1).map((r) => r.trim()), ['"red"', '"blue"']);
  // The pane draws the same rows.
  const shown = (renderTyped(code, pres, info, ages, null) as unknown as El).lines().slice(1);
  assert.deepEqual(shown, text(ages));
});

// A definition's name hovers as its own type, not as the caller fills it
// in: range inside a seeded action isn't a range that draws numbers
// (BACKLOG E85, E94).
test("a definition's name hovers as its own type", () => {
  const p = loadProgram(join(root, "examples", "dice"));
  const el = renderTyped(p.code, p.pres, infer(p.code, p.pres.names), p.named("a hundred rolls"), null) as unknown as El;
  const titles: Record<string, string> = {};
  const walk = (e: El) => { if (/\bref\b/.test(e.attrs.get("class") ?? "")) titles[e.text] = e.attrs.get("title") ?? ""; for (const k of e.kids) if (typeof k !== "string") walk(k); };
  walk(el);
  assert.equal(titles.range, "(Float64) -> List Float64");
  assert.doesNotMatch(titles.map, /Random/);
});

// A hole shows its type alone beside it; "where a is a number type" isn't
// said on every hole of □ + □ (BACKLOG E95).
test("holes of a generic + show their type without the where clause", () => {
  const p = loadProgram(join(root, "examples", "physics"));
  const def = p.named("fall");
  const add = nodeValues(p.code.nodes).find((n) => isCall(n) && n.args.length === 2 && subtree(p.code, def).includes(n.id) && (p.code.nodes[n.fn] as { target?: string }).target === "builtin.add") as { fn: string; args: string[] } | undefined;
  assert.ok(add, "fall adds");
  // the generic + the palette offers, on two holes
  const nodes = withNodes(p.code.nodes, { [add!.fn]: { ...p.code.nodes[add!.fn], target: ARITH.add } as typeof p.code.nodes[string] });
  for (const a of add!.args) nodes[a] = { id: a, kind: "hole" };
  const code = { ...p.code, nodes };
  const text = (renderTyped(code, p.pres, infer(code, p.pres.names), def, null) as unknown as El).textContent;
  assert.ok(text.includes("□"), text);
  assert.doesNotMatch(text, /□[^□]*where[^□]*□/s);
});

// A list written in place as a call's one input keeps its brackets,
// sum([1, 2, 3]) (E221, Ersagun's choice, undoing E166b's text side);
// typing sum(1, 2, 3) still reads as the list.
test("a list in place keeps its brackets, and sum(1, 2, 3) still reads", async () => {
  const { Lang } = await import("../src/lang/dsl.ts");
  const { LIBRARY } = await import("../src/lang/library.ts");
  const { base, baseNames, checkOptions } = await import("../src/lang/load.ts");
  const { readFileSync } = await import("node:fs");
  const { fillValue } = await import("../../editor/typed.ts");
  const lib = (name: string) => LIBRARY.modules.flatMap((m) => m.exports).find((d) => LIBRARY.names[d] === name)!;
  const k = new Lang(LIBRARY.code);
  const total = k.def("total"), len = k.def("len");
  k.define(total, k.call(lib("sum"), k.list(k.lit(1), k.lit(2), k.lit(3))));
  k.define(len, k.call(lib("length"), k.list(k.lit(1), k.lit(2))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  const pres = { names, comments: {}, hints: {}, style: JSON.parse(readFileSync(join(root, "styles", "blocks.json"), "utf8")) };
  const text = (d: string) => renderBlocks(code, pres, info, d).split("\n").slice(1).join(" ").trim();
  assert.match(text(total), /sum\(\[1, 2, 3\]\)/);
  assert.match(text(len), /length\(\[1, 2\]\)/);
  const hole = k.def("again");
  let h = "";
  k.define(hole, k.fn([], () => (h = k.hole())));
  const c2 = base(k.code), n2 = baseNames(k.names);
  const r = fillValue(c2, n2, infer(c2, n2), h, "sum(1, 2, 3)", hole);
  assert.ok(r.ok, !r.ok ? r.reason : "");
  // Only where the one input is a List; else the count is what's wrong (I452).
  for (const [t, why] of [["round(0.125, 2)", "round takes 1 input, given 2; show decimals(x, 2) writes x with 2 decimals"], ["sort([1], 2)", "sort takes 1 input, given 2"]]) {
    const e = fillValue(c2, n2, infer(c2, n2), h, t, hole);
    assert.equal(e.ok ? "" : e.reason, why);
  }
});

// A match on values (L164c) reads each arm as its value (E225).
test("a match on values shows each arm as its value", async () => {
  const { Lang } = await import("../src/lang/dsl.ts");
  const { LIBRARY } = await import("../src/lang/library.ts");
  const { base, baseNames, checkOptions } = await import("../src/lang/load.ts");
  const { readFileSync } = await import("node:fs");
  const k = new Lang(LIBRARY.code);
  const op = k.def("op");
  k.define(op, k.fn(["name"], (name) => k.byValue(name, [[k.lit("add"), k.int(1)], [k.lit("jump"), k.int(2)]], k.int(0))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  const pres = { names, comments: {}, hints: {}, style: JSON.parse(readFileSync(join(root, "styles", "blocks.json"), "utf8")) };
  const text = renderBlocks(code, pres, info, op);
  assert.match(text, /match name\s+"add" → 1\s+"jump" → 2\s+otherwise → 0/);
});

// An operand with a step before its value is bracketed, the step inside
// (Ersagun 2026-11-14): lockstep-text's `fixed(steps) = position` read as a
// binding in the middle of a ++ chain, and `++ show(steps)` as a line of
// its own after it.
test("an operand with steps is bracketed, its steps inside", () => {
  const p = loadProgram(join(root, "examples", "lockstep-text"));
  const info = infer(p.code, p.pres.names);
  const lines = renderBlocks(p.code, p.pres, info, p.named("main")).split("\n").map((l) => l.trimEnd());
  const at = lines.findIndex((l) => l.trim() === "++ (");
  assert.ok(at > 0, lines.join("\n"));
  assert.deepEqual(lines.slice(at + 1, at + 4).map((l) => l.trim()), ["fixed(steps) = position", "show(steps)", ")"], lines.join("\n"));
});

// E322: an else if chain reads flat, each else at its first if's indent,
// one row per test, in the text and in the pane (machine's simplified was a
// staircase, one indent deeper per test; it is rows of patterns since L294,
// so scan's escaped, ten tests of a character, shows it).
test("an else if chain reads flat, each else at the first if's indent", () => {
  const p = loadProgram(join(root, "../compiler/gaps/scan"));
  const lines = renderBlocks(p.code, p.pres, infer(p.code, p.pres.names), p.named("escaped")).split("\n");
  const indent = (l: string) => l.length - l.trimStart().length;
  const at = lines.findIndex((l) => l.trim().startsWith("if c = 100") && lines[lines.indexOf(l) + 2]?.includes("else if"));
  assert.ok(at > 0, lines.join("\n"));
  const elses = [];
  for (let i = at + 1; i < lines.length && indent(lines[i]) >= indent(lines[at]); i++) if (/^else\b/.test(lines[i].trim())) elses.push(i);
  assert.ok(elses.length >= 2 && elses.every((i) => indent(lines[i]) === indent(lines[at])), lines.join("\n"));
  // Each test its own row: no then on an else if's line.
  assert.ok(elses.every((i) => !lines[i].includes(" then ")), lines.join("\n"));
});

// I389: an if in a match row is as wide as its one line, so one past the
// width goes one branch per line (machine's paired kept a 154-character if
// on its load row, a 198-character line in the text).
test("a wide if in a match row breaks into its branches", () => {
  const p = loadProgram(join(root, "../compiler/gaps/machine"));
  const lines = renderBlocks(p.code, p.pres, infer(p.code, p.pres.names), p.named("paired")).split("\n");
  const ifs = lines.filter((l) => /\bif b = a₂ and\b/.test(l));
  assert.ok(ifs.length > 0, lines.join("\n"));
  assert.ok(ifs.every((l) => !l.includes(" then ")), lines.join("\n"));
  assert.ok(lines.filter((l) => !l.trim().startsWith("--")).every((l) => l.trimStart().length <= 100), lines.join("\n"));
});
