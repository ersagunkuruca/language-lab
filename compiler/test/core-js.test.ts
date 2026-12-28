// JavaScript printed from the core IR (C137c4, docs/design/targets/CORE-IR.md)
// against the evaluator: ters compile --core and build-web --core, the pages
// whose main lowers, for some, remainders and Int-keyed maps. The examples'
// mains, a sweep, are core-js-examples.test.ts's; the pages are a sweep
// here (T14): a slice per change, all of them with SWEEP=all.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { runInNewContext } from "node:vm";
import { FakeEl, fakeDoc } from "../../ters/test/fakedom.ts";
import { equal, fromList, makeRunner, type Data, type Value } from "../../ters/src/lang/run.ts";
import { Cells } from "../../ters/src/lang/cells.ts";
import { evaluatorCall, htmlText, NoAnswer } from "../../ters/src/lang/html.ts";
import { HTML_V, S, SHOW_ANY, WAIT_OP } from "../../ters/src/lang/std.ts";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { base, baseNames } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { B } from "../../ters/src/prelude.ts";
import { type Id, nodeIds } from "../../ters/src/model.ts";
import { lowerScalar } from "../src/scalar.ts";
import { represented } from "../../ters/cli/represented.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { compiledDefs, emitCoreJs, FAIL, loadCoreJs, loadPrinted, lowerCore, printed } from "../src/core-js.ts";
import { examples, load } from "../src/program.ts";
import { sized } from "./sized-examples.ts";
import { sweep } from "../../ters/test/helpers.ts";

// A program saved as the editor saves one.
function saved(k: Lang): string {
  const dir = mkdtempSync(join(tmpdir(), "unlowered-"));
  writeFileSync(join(dir, "code.json"), JSON.stringify(k.code));
  writeFileSync(join(dir, "names.default.json"), JSON.stringify(k.names));
  return dir;
}
// Every example lowers since C137c24, and a wait inside count since C181,
// so a program that doesn't: a page whose button's handler has a hole.
function unlowered(): string {
  const k = new Lang();
  const main = k.def("main");
  k.define(main, k.thunk(() => k.call(HTML_V.element, k.lit("button"), k.list(k.call(HTML_V.on, k.lit("click"), k.fn(["e"], () =>
    k.call(S.print, k.call(SHOW_ANY, k.hole()))))), k.list())));
  return saved(k);
}
// C181: a main that counts the answers of a search that waits.
function countsWaiting(): string {
  const k = new Lang();
  const main = k.def("main");
  k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.call(S.count, k.thunk(() => k.seq(k.call(WAIT_OP, k.lit(5)), k.call(S.oneOf, k.listOf(k.lit(1), k.lit(2))))))))));
  return saved(k);
}

// A process run to its end (T14): each ters run spends seconds checking the
// library, so a test starts the ones it needs side by side.
const spawn = (args: string[], cwd?: string): Promise<[string, string, number]> =>
  new Promise((done) => { execFile(process.execPath, args, { cwd, encoding: "utf8" }, (e, out, err) => done([out, err, e ? Number(e.code ?? 1) : 0])).stdin?.end(); });

// ters compile --core (C137c5): a module that runs main in Node, printed
// from the core IR, says what ters run says, standard error and exit
// code too.
test("ters compile --core writes a module that runs main as ters run does", async () => {
  const lab = join(import.meta.dirname, "../../ters/cli/ters.ts"), wc = join(examples, "wc"), relations = join(examples, "relations");
  const dir = mkdtempSync(join(tmpdir(), "core-"));
  writeFileSync(join(dir, "a.txt"), "two words\nand three more\n");
  const run = (args: string[]) => spawn(args, dir);
  // One run that prints, writes to standard error and exits with a code;
  // one whose solves the evaluator's solver runs carries the program's
  // nodes (C137c11); one that doesn't lower says why, and writes nothing.
  const args = ["-l", "a.txt", "nope"];
  const counts = countsWaiting();
  const [madeWc, madeRelations, page, wantWc, wantRelations, madeCounts, wantCounts] = await Promise.all([
    run([lab, "compile", wc, "--core", "-o", "wc.mjs"]), run([lab, "compile", relations, "--core", "-o", "relations.mjs"]),
    run([lab, "compile", unlowered(), "--core", "-o", "hole.mjs"]), run([lab, "run", wc, ...args]), run([lab, "run", relations]),
    run([lab, "compile", counts, "--core", "-o", "counts.mjs"]), run([lab, "run", counts]),
  ]);
  // C181: waiting inside count, as ters run has it.
  assert.equal(madeCounts[2], 0, madeCounts[1]);
  assert.deepEqual(await run(["counts.mjs"]), wantCounts);
  assert.equal(wantCounts[0].trim(), "2");
  assert.equal(madeWc[2], 0, madeWc[1]);
  assert.equal(madeRelations[2], 0, madeRelations[1]);
  assert.deepEqual(await run(["wc.mjs", ...args]), wantWc);
  assert.deepEqual(await run(["relations.mjs"]), wantRelations);
  assert.notEqual(page[2], 0);
  assert.match(page[1], /isn't compiled through the core IR: .*has a hole/);
});

// Pages through the core IR (C137c8): the cells are the evaluator's
// (run.ts cellOps), and a page's views and handlers may have the page's
// effects. Every page whose main lowers shows the same HTML in both, and
// again after each of its first handlers runs (in the order the page
// lists them): each run in its own cells.
test("the pages whose main lowers show the same HTML, before and after their handlers run, as in the evaluator (C137c8)", () => {
  const ran: string[] = [];
  for (const name of sweep(["agent", "bounce", "compass", "constructions", "converter", "dice", "pig", "spacetime", "tumble"])) {
    const p = sized(name);
    const main = p.code.defs.find((d) => p.pres.names[d] === "main" && p.own.defs.includes(d))!;
    const l = lowerCore(p.code, p.info, p.pres.names, p.own.defs);
    assert.ok(!l.refused.has(main), `${name}: ${l.refused.get(main)}`);
    const fi = l.funcs.findIndex((g) => g.name === "main" && !g.inner && !g.budgeted);
    const coreCall = (f: Value, ...xs: Value[]): Value => { try { return (f as unknown as (...a: Value[]) => Value)(...xs); } catch (e) { if (e === FAIL) throw new NoAnswer(); throw e; } };
    const views = (handlers: number) => {
      const ev = new Cells(equal), co = new Cells(equal);
      // The same clock and the same draws in both (dice's rolls).
      // Files in memory too (converter keeps its quantities in one).
      // A Lehmer generator: a short cycle would never end a game of pig.
      const world = () => { let x = 1; const files = new Map<string, string>(); return { now: () => 1000, random: () => (x = (x * 16807) % 2147483647) / 2147483647, fileExists: (f: string) => files.has(f), readFile: (f: string) => { if (!files.has(f)) throw new Error(`no such file: ${f}`); return files.get(f)!; }, writeFile: (f: string, t: string) => void files.set(f, t), appendFile: (f: string, t: string) => void files.set(f, (files.get(f) ?? "") + t), listFolder: () => [...files.keys()].sort() }; };
      const a = evaluatorCall(makeRunner(p.code, p.info, { print: () => {}, names: p.pres.names, cells: ev, world: world() }).value(main));
      const b = loadCoreJs(l, { print: () => {}, cells: co, world: world() })[fi]() as Value;
      const shown = [[htmlText(a, evaluatorCall), htmlText(b, coreCall)]];
      const ha = handlersOf(a, evaluatorCall), hb = handlersOf(b, coreCall);
      assert.equal(ha.length, hb.length, name);
      const event: Value = { tag: HTML_V.event, fields: ["1", "", 0, 0, 0] };
      for (let i = 0; i < Math.min(handlers, ha.length); i++) {
        evaluatorCall(ha[i], event); coreCall(hb[i], event);
        shown.push([htmlText(a, evaluatorCall), htmlText(b, coreCall)]);
      }
      return shown;
    };
    const shown = views(6);
    for (const [i, [want, got]] of shown.entries()) assert.equal(got, want, `${name}, after ${i} handlers`);
    ran.push(name);
  }
  console.log(`pages ${ran.join(", ")}`);
});

// Lowered as ters build-web lowers it, main alone: dice's Roll draws from
// the world though main's own row has no Random (it rolled 1 and 1 every
// time, the generator's unseeded zeros).
test("a page lowered from main alone draws its handlers' randomness from the world", () => {
  const p = load("dice");
  const main = p.code.defs.find((d) => p.pres.names[d] === "main" && p.own.defs.includes(d))!;
  const l = lowerCore(p.code, p.info, p.pres.names, [main]);
  assert.ok(!l.refused.has(main), String(l.refused.get(main)));
  const fi = l.funcs.findIndex((g) => g.name === "main" && !g.inner && !g.budgeted);
  const coreCall = (f: Value, ...xs: Value[]): Value => (f as unknown as (...a: Value[]) => Value)(...xs);
  let draws = 0;
  const b = loadCoreJs(l, { print: () => {}, cells: new Cells(equal), world: { now: () => 1000, random: () => (draws++, 0.99) } as never })[fi]() as Value;
  coreCall(handlersOf(b, coreCall)[0], { tag: HTML_V.event, fields: ["1", "", 0, 0, 0] });
  assert.equal(draws, 2);
  assert.match(htmlText(b, coreCall), /You rolled 6 and 6: 12/);
});

// A page's handlers, in the order it lists them, each part's view called once.
function handlersOf(v: Value, call: (f: Value, ...xs: Value[]) => Value): Value[] {
  const d = v as Data;
  if (d.tag === HTML_V.part) { let w: Value; try { w = call(d.fields[0]); } catch (e) { if (e instanceof NoAnswer) return []; throw e; } return handlersOf(w, call); }
  if (d.tag !== HTML_V.element) return [];
  const own = (fromList(d.fields[1]) as Data[]).filter((a) => a.tag === HTML_V.on).map((a) => a.fields[1]);
  return [...own, ...fromList(d.fields[2]).flatMap((c) => handlersOf(c, call))];
}

// ters build-web --core (C137c9): the page's script, printed from the core
// IR, draws what compile.ts's page draws, in a fake document, and again
// after each element with a click handler is clicked, in order.
test("ters build-web --core writes a page that draws and reacts as ters build-web's", async () => {
  const lab = join(import.meta.dirname, "../../ters/cli/ters.ts"), compass = join(examples, "compass");
  const dir = mkdtempSync(join(tmpdir(), "core-page-"));
  const build = (flags: string[]) => spawn([lab, "build-web", compass, ...flags, "-o", join(dir, `${flags.length}.html`)]);
  const page = ([, err, status]: [string, string, number], flags: string[]) => {
    assert.equal(status, 0, err);
    const out = join(dir, `${flags.length}.html`);
    const body = new FakeEl("body");
    runInNewContext(/<script>([\s\S]*)<\/script>/.exec(readFileSync(out, "utf8"))![1], { document: { ...fakeDoc(), body }, localStorage: undefined, console, requestAnimationFrame: () => 0, TextEncoder, TextDecoder });
    return body;
  };
  const clickable = (e: FakeEl): FakeEl[] => [...(e.listeners.has("click") ? [e] : []), ...e.kids.flatMap((k) => (k instanceof FakeEl ? clickable(k) : []))];
  const [plain, core, waits] = await Promise.all([build([]), build(["--core"]), spawn([lab, "build-web", unlowered(), "--core", "-o", join(dir, "waits.html")])]);
  const want = page(plain, []), got = page(core, ["--core"]);
  assert.equal(got.html(), want.html());
  const a = clickable(want), b = clickable(got);
  assert.equal(b.length, a.length);
  assert.ok(a.length >= 4, `${a.length} clickable`);
  for (let i = 0; i < a.length; i++) { a[i].fire("click"); b[i].fire("click"); assert.equal(got.html(), want.html(), `after click ${i}`); }
  // One that doesn't lower says why.
  assert.equal(waits[2], 2);
  assert.match(waits[1], /isn't compiled through the core IR: .*has a hole/);
});

// for some(x => …) (C137c16): the evaluator's relational interpreter on a
// printed closure, which carries its lambda; the same answers as the
// evaluator's, on equations it solves and on ones with no answer.
test("for some in JavaScript from the core IR: the evaluator's relational interpreter on the printed closure", () => {
  const k = new Lang();
  const d = (name: string, params: string[], body: (...xs: Id[]) => Id) => { const x = k.def(name); k.define(x, k.fn(params, body)); return x; };
  const root = d("has root", ["c"], (c) => k.call(S.exists, k.fn(["x"], (x) => k.equal(k.call(B.mul, x, x), c))));
  const between = d("lands between", ["a", "b"], (a, b) => k.call(S.exists, k.fn(["t"], (t) => k.call(S.and, k.equal(k.call(B.add, k.call(B.mul, t, k.lit(2)), k.lit(1)), a), k.call(S.less, t, b)))));
  const code = base(k.code), names = { ...baseNames(), ...k.names }, info = infer(code, names);
  const l = lowerScalar(code, info, names, [root, between], { data: true, host: true });
  assert.deepEqual([...l.refused.values()], []);
  const r = makeRunner(code, info, { print: () => {}, names });
  const fs = loadCoreJs(l), shown = printed(l), small = loadPrinted(shown, undefined, shown.code, info);
  assert.ok(Object.keys(shown.code!.nodes).length < nodeIds(code.nodes).length / 10);
  const said = (v: unknown) => (v as Data).tag;
  const asked: [Id, number[]][] = [[root, [4]], [root, [2]], [root, [0]], [between, [5, 3]], [between, [5, 1]], [between, [-3, 0]]];
  for (const [def, xs] of asked) {
    const fi = l.funcs.findIndex((g) => g.def === def && !g.inner);
    const want = [...(r.value(def) as (...a: number[]) => Iterable<Value>)(...xs)].map((v) => (v as Data).tag);
    assert.deepEqual([fs[fi](...xs)].map(said), want, `${names[def]}(${xs.join(", ")})`);
    // And given only the nodes it reaches, as a module is (C167d).
    assert.deepEqual([small[fi](...xs)].map(said), want, `${names[def]}(${xs.join(", ")}), its nodes only`);
  }
});

// Since I234 the checker says so itself (a remainder by an input shown
// fine has no Choice), so it is the plain remainder, not R.remk.
test("a remainder by a positive literal is worked out with no try, as it always has an answer (round 13 P4)", () => {
  const p = load("../../compiler/gaps/pond");
  const wrapped = p.named("wrapped cell");
  const { js } = emitCoreJs(lowerCore(p.code, p.info, p.pres.names, [wrapped]));
  assert.doesNotMatch(js, /try \{/);
  assert.doesNotMatch(js, /R\.ck\(|R\.FAIL/);
  const f = compiledDefs(p.code, p.info, p.pres.names, ["wrapped cell"])["wrapped cell"];
  const r = makeRunner(p.code, p.info, { print: () => {} });
  for (const x of [0, 5, -1, -48, -49, 47, 1000, 2 ** 52, -(2 ** 52), 10n ** 30n, -(10n ** 30n)]) {
    assert.deepEqual(f(x), [...r.call(r.value(wrapped), x as Value)][0], String(x));
  }
});

test("a map of Int keys is a direct map, removed from or not (C215, C60)", () => {
  const pond = load("../../compiler/gaps/pond"), swarm = load("swarm");
  // As ters compile has them: lists as arrays, maps as hash tables.
  const specs = (p: ReturnType<typeof load>) => {
    const main = p.named("main"), t = represented({ title: "", code: p.code, own: p.own.defs, names: p.pres.names, info: p.info, reps: [], options: p.options }, main, false, true);
    return printed(lowerCore(t.code, t.info, t.names, [main])).tables;
  };
  assert.ok(specs(pond).some((t) => t.direct), "pond's food");
  assert.ok(specs(swarm).some((t) => t.direct), "swarm's motes, removed as they die");
});
