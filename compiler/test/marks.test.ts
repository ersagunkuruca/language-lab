// marks (compiler/gaps/marks), GAPS.md round 29's program: Markdown to
// HTML, its stages pipes and its lookups the program's own effects
// answered over State. The evaluator, the core IR's module and the
// hand-written ideal must print the same and exit the same way.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { folder, document, ways, program } from "../gaps/marks.ts";

const w = await ways();
const all = (args: string[], files: Record<string, string>) => {
  const want = w.ideal(args, files);
  for (const way of ["evaluator", "core"] as const) assert.deepEqual(w[way](args, files), want, way);
  return want;
};
const sample = readFileSync(join(folder, "notes.md"), "utf8");

test("marks: the sample document", () => {
  const r = all(["notes.md"], { "notes.md": sample });
  assert.equal(r.code, 0);
  assert.equal(r.out[0], '<h1 id="field-notes">Field notes</h1>');
  const html = r.out.join("\n");
  assert.ok(html.includes('<li>Check the <a href="https://example.org/weather">weather</a> first<sup><a href="#fn-1">1</a></sup>.</li>'));
  assert.ok(html.includes('<h2 id="before-you-go-2">Before you go</h2>'));
  assert.ok(html.includes("<p>Escapes: *not emphasis*, a [broken][nowhere] link, [^missing], and **unclosed.</p>"));
  assert.equal(r.out.at(-2), "<!-- 3 headings, 2 footnotes, 4 links, 6 warnings -->");
  assert.match(r.out.at(-1)!, /^<!-- credits: blocks and inlines after CommonMark \(John MacFarlane\)/);
  assert.deepEqual(r.err, [
    "marks: line 32: link maps is defined again (first on line 29)",
    "marks: line 27: no link named nowhere",
    "marks: line 27: no footnote named missing",
    "marks: line 37: a code block is not closed",
    "marks: line 31: link unused is never used",
    "marks: line 35: footnote spare is never used",
  ]);
});

// The module's functions run main again, as a page does: what a run keeps
// (a definition of no inputs, worked out once) is never written into, so
// the second prints what the first did (I1401: the kept empty List Toc
// grew by the headings of every run).
test("marks: the sample again in the same module prints the same (I1401)", () => {
  const files = { "notes.md": sample };
  const once = w.core(["notes.md"], files);
  assert.deepEqual(w.core(["notes.md"], files), once);
  assert.deepEqual(w.core(["notes.md"], files), w.ideal(["notes.md"], files));
});

test("marks: the heading ids given so far kept a set (I1405)", () => {
  // `slugs` is only written onto and asked `contains`: a Set. `used` and
  // `cited` are appended and walked, and stay lists (stored as
  // the chooser picks). The chooser stores
  // that Set as it does any Set of Text (here a hash set).
  const p = program();
  const fieldType = (name: string) => {
    const f = Object.values(p.code.nodes).find((n) => n.kind === "field" && p.names[n.id] === name) as { type: string } | undefined;
    return (p.code.nodes[f!.type] as { target: string }).target;
  };
  assert.match(fieldType("slugs"), /^(std\.set|type\.hashset)$/);
  for (const list of ["used", "cited"]) assert.doesNotMatch(fieldType(list), /set/, list);
});

test("marks: made-up documents", () => {
  for (const seed of [1, 2, 3, 4]) all(["d.md"], { "d.md": document(1 + seed, seed, seed % 2 === 0) });
});

// The line loop goes past a thousand calls deep near line 500 and stays
// there. What it calls after has room on JavaScript's stack (core-js.ts
// ROOM): each parser and rest was a heap run of its own, 34,716 of them on
// 1,000 sections, and 120 now.
test("marks: a long document starts few heap runs (I3045)", () => {
  const dir = mkdtempSync(join(tmpdir(), "marks-runs-")), js = join(dir, "marks.mjs"), doc = join(dir, "d.md");
  const made = spawnSync(process.execPath, [join(import.meta.dirname, "../../ters/cli/ters.ts"), "compile", folder, "-o", js], { encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  const code = readFileSync(js, "utf8"), drive = /^( *drive: \(g\) => \{)$/m;
  assert.match(code, drive);
  writeFileSync(js, `${code.replace(drive, "$1 globalThis.heapRuns = (globalThis.heapRuns ?? 0) + 1;")}\nprocess.stderr.write("\\nheap runs " + (globalThis.heapRuns ?? 0) + "\\n");\n`);
  const text = document(500);
  writeFileSync(doc, text);
  const r = spawnSync(process.execPath, [js, doc], { encoding: "utf8", maxBuffer: 1 << 26 });
  assert.equal(r.stdout, w.ideal(["d.md"], { "d.md": text }).out.join("\n") + "\n");
  const runs = Number(/\nheap runs (\d+)\n/.exec(r.stderr)![1]);
  assert.ok(runs > 0 && runs < 1000, `${runs} heap runs`);
});

test("marks: blocks, inlines and footnotes cited from footnotes", () => {
  const r = all(["d"], { d: "1. one\n2. *two*\n\n> a `<b>`\n>\n> c\n\nx [^a] \\\\ [y](z \\\n\n[^a]: see [^b]\n[^b]: deep\n" });
  assert.deepEqual(r.out.slice(0, 7), ["<ol>\n<li>one</li>\n<li><em>two</em></li>\n</ol>", "<blockquote><p>a <code>&lt;b&gt;</code>  c</p></blockquote>", '<p>x <sup><a href="#fn-1">1</a></sup> \\ [y](z \\</p>', '<section class="footnotes">\n<ol>', '<li id="fn-1">see <sup><a href="#fn-2">2</a></sup></li>', "</ol>\n</section>", "<!-- 0 headings, 2 footnotes, 0 links, 0 warnings -->"]);
});

test("marks: what goes wrong, and the exit codes", () => {
  assert.deepEqual(all([], {}), { out: [], err: ["usage: marks document.md"], code: 2 });
  assert.deepEqual(all(["a", "b"], {}), { out: [], err: ["usage: marks document.md"], code: 2 });
  assert.deepEqual(all(["nope"], {}), { out: [], err: ["marks: no such file or folder: nope"], code: 1 });
  assert.deepEqual(all(["e"], { e: "" }), { out: ["<!-- 0 headings, 0 footnotes, 0 links, 0 warnings -->", w.ideal(["e"], { e: "" }).out[1]], err: [], code: 0 });
});

// I1400: `ters run` lowers marks on Node's default stack. Its long
// `if … else if` chains, blocks of steps and closures in closures went past
// the stack in cell-paths.ts, which now walks chains in a loop and gives
// up (reads stay whole) where the stack would end.
test("marks: ters run on Node's default stack", () => {
  const cli = join(import.meta.dirname, "../../ters/cli/ters.ts");
  const r = spawnSync(process.execPath, [cli, "run", folder, join(folder, "notes.md")], { encoding: "utf8", cwd: folder });
  assert.equal(r.status, 0, r.stderr.slice(-2000));
  const want = all(["notes.md"], { "notes.md": sample });
  assert.deepEqual(r.stdout.trimEnd().split("\n"), want.out.join("\n").split("\n"));
});

// A map whose function takes the rest (items html over inline text,
// whose lookups a case changing with state's state answers) isn't shared
// out to C's threads, which call it with its item alone: cc refused the
// call (GAPS round 29 MK3, I1402).
test("marks: compiles as a native program", () => {
  const cli = join(import.meta.dirname, "../../ters/cli/ters.ts");
  const out = join(mkdtempSync(join(tmpdir(), "marks-native-")), "marks");
  const r = spawnSync(process.execPath, [cli, "native", folder, "-o", out], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
  if (r.status !== 0 && /no C compiler|cc: not found/.test(r.stderr)) return;
  assert.equal(r.status, 0, r.stderr.slice(-2000));
});

// As a WASI command and a native program, the sample prints what the
// evaluator prints, warnings and exit code too: WebAssembly trapped before
// printing anything and C aborted, its stages pipes inside a pipe (GAPS
// round 29 MK4, I1403).
test("marks: the sample on WebAssembly and C", () => {
  const cli = join(import.meta.dirname, "../../ters/cli/ters.ts"), env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };
  const dir = mkdtempSync(join(tmpdir(), "marks-targets-"));
  const want = all(["notes.md"], { "notes.md": sample });
  const lines = (s: string) => s.trimEnd().split("\n");
  const wasm = join(dir, "marks.wasm"), w = spawnSync(process.execPath, [cli, "wasi", folder, "-o", wasm], { encoding: "utf8", env });
  assert.equal(w.status, 0, w.stderr.slice(-2000));
  const run = `import { WASI } from "node:wasi"; import { readFileSync } from "node:fs"; import { wasiImports } from ${JSON.stringify(join(import.meta.dirname, "../src/wasi-imports.ts"))}; const w = new WASI({ version: "preview1", args: ["marks", "notes.md"], preopens: { ".": "." }, returnOnExit: true }); process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(process.argv[1])), wasiImports(w)));`;
  const rw = spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", run, wasm], { encoding: "utf8", cwd: folder });
  assert.deepEqual(lines(rw.stdout), lines(want.out.join("\n")), `WASI: ${rw.stderr.slice(-2000)}`);
  const nat = join(dir, "marks"), c = spawnSync(process.execPath, [cli, "native", folder, "-o", nat], { encoding: "utf8", env });
  if (c.status !== 0 && /no C compiler|cc: not found/.test(c.stderr)) return;
  assert.equal(c.status, 0, c.stderr.slice(-2000));
  const rc = spawnSync(nat, ["notes.md"], { encoding: "utf8", cwd: folder });
  assert.deepEqual(lines(rc.stdout), lines(want.out.join("\n")), `native: ${rc.stderr.slice(-2000)}`);
  for (const [how, r] of [["WASI", rw], ["native", rc]] as const) {
    assert.deepEqual(r.stderr.split("\n").filter((l) => l.startsWith("marks: ")), want.err, how);
    assert.equal(r.status, want.code, how);
  }
});
