// A page's step budget with a deadline (run.ts withSteps `over`, I310):
// the editor's seeds run gives the page back on time even where a search
// spends steps without calling a lambda the editor times.

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { OutOfSteps, spendStep, withSteps } from "../src/lang/run.ts";

test("a budget runs out when its deadline says so, asked every 1024 steps", () => {
  let asked = 0, spent = 0;
  assert.throws(() => withSteps(1e9, () => { for (;;) { spendStep(); spent++; } }, () => ++asked === 3), OutOfSteps);
  assert.equal(asked, 3);
  assert.ok(spent < 4 * 1024, `${spent} steps`);
});

test("without one, only the count runs out", () => {
  let spent = 0;
  assert.throws(() => withSteps(5000, () => { for (;;) { spendStep(); spent++; } }), OutOfSteps);
  assert.equal(spent, 5000);
});

// I310: the page's view of Countdown searches through definitions that
// end, spending no step (20 s interpreted); the evaluator's machine asks
// the deadline itself.
test("a view whose search spends no step still stops at the deadline", async () => {
  const { loadProgram } = await import("../src/lang/load.ts");
  const { infer } = await import("../src/lang/infer.ts");
  const { runMain } = await import("../src/lang/run.ts");
  const { evaluatorCall } = await import("../src/lang/html.ts");
  const { HTML_V } = await import("../src/lang/std-ids.ts");
  const { Cells } = await import("../src/lang/cells.ts");
  const p = loadProgram(join(import.meta.dirname, "../examples/countdown-page"));
  const info = infer(p.code, p.pres.names, undefined, p.options);
  type Html = { tag: string; fields: unknown[] };
  const items = (l: unknown): Html[] => { const out: Html[] = []; for (let c = l as Html; c?.fields?.length === 2; c = c.fields[1] as Html) out.push(c.fields[0] as Html); return out; };
  // The page's first part, a view.
  const todo = [runMain(p.code, info, p.named("main"), { print: () => {}, cells: new Cells() } as never) as Html];
  let part: Html | undefined;
  while (!part && todo.length) { const d = todo.shift()!; if (d.tag === HTML_V.part) part = d; else if (d.tag === HTML_V.element) todo.push(...items(d.fields[2])); }
  assert.ok(part, "the page has a view");
  const t = performance.now();
  let asked = 0;
  assert.throws(() => withSteps(1e12, () => evaluatorCall(part.fields[0] as never), () => (asked++, performance.now() > t + 50)), OutOfSteps);
  assert.ok(performance.now() - t < 2000, `${Math.round(performance.now() - t)} ms`);
  // Asked as it goes, not first after half a second of search (the direct
  // search's calls ask it too): past 50 ms on the first ask, it was once.
  assert.ok(asked > 1, `asked ${asked} times`);
});

// thread-probe's long list: a view of dice whose words count a reversed
// range runs directly, through definitions that end, spending no step;
// the direct run asks the deadline itself, as the machine does, or the
// editor's preview made the whole list on its thread (nightly #44).
test("a view running directly through definitions that end stops at the deadline", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { Session } = await import("../mcp/session.ts");
  const { loadProgram } = await import("../src/lang/load.ts");
  const { infer } = await import("../src/lang/infer.ts");
  const { runMain } = await import("../src/lang/run.ts");
  const { evaluatorCall, htmlText } = await import("../src/lang/html.ts");
  const { Cells } = await import("../src/lang/cells.ts");
  const dir = mkdtempSync(join(tmpdir(), "deadline-"));
  cpSync(join(import.meta.dirname, "../examples/dice"), dir, { recursive: true });
  const s = new Session(dir);
  s.replace("main", "read(said) ++ show(length(reverse(range(3000000))))", "read(said)");
  s.save();
  const p = loadProgram(dir);
  const info = infer(p.code, p.pres.names, undefined, p.options);
  const page = runMain(p.code, info, p.named("main"), { print: () => {}, cells: new Cells(), random: () => 0.5 } as never);
  // The deadline passes once range has made its items (it asks every
  // 65,536 of them, 45 times here), as when the editor's range ended
  // first. reverse and length ask it too, so the view stops in a few ms;
  // they asked first once the reversed list was made (1.5 s here, and the
  // editor's twenty million ran its tab out of memory).
  const t = performance.now();
  let asked = 0;
  assert.throws(() => withSteps(1e12, () => htmlText(page as never, evaluatorCall), () => ++asked > 45), OutOfSteps);
  assert.ok(performance.now() - t < 1000, `${Math.round(performance.now() - t)} ms`);
});

// L429: the same dice page summing three million numbers. The machine goes
// down the whole list before it adds anything, which took 5 s in the editor
// (the nightly's thread probe): that walk asks the deadline as it goes.
test("a fold down a long list stops at the deadline", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { Session } = await import("../mcp/session.ts");
  const { loadProgram } = await import("../src/lang/load.ts");
  const { infer } = await import("../src/lang/infer.ts");
  const { runMain } = await import("../src/lang/run.ts");
  const { evaluatorCall, htmlText } = await import("../src/lang/html.ts");
  const { Cells } = await import("../src/lang/cells.ts");
  const dir = mkdtempSync(join(tmpdir(), "deadline-"));
  cpSync(join(import.meta.dirname, "../examples/dice"), dir, { recursive: true });
  const s = new Session(dir);
  s.replace("main", "read(said) ++ show(sum(range(3000000)))", "read(said)");
  s.save();
  const p = loadProgram(dir);
  const info = infer(p.code, p.pres.names, undefined, p.options);
  const page = runMain(p.code, info, p.named("main"), { print: () => {}, cells: new Cells(), random: () => 0.5 } as never);
  // Range asks 45 times as it makes its items, adding them up about 1,460;
  // the other 730 are the walk's, one each 4,096 items on the way down.
  let asked = 0;
  withSteps(1e12, () => htmlText(page as never, evaluatorCall), () => (asked++, false));
  assert.ok(asked > 2000, `asked ${asked} times`);
});

// L312: a step of a backwards search spends the budget too (a hundred of
// it). Run backwards, a length finds its lists and goes on to longer ones
// for ever, and an eval of all of them held the session.
test("a backwards search that never ends runs out of an eval's steps", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { call } = await import("../mcp/server.ts");
  const dir = mkdtempSync(join(tmpdir(), "l312-"));
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  call("open", { path: dir });
  // The steps are what stop it here, not the eval's seconds: a slow
  // runner reached 10 s first (L389).
  const { LIMIT } = await import("../mcp/session.ts");
  const was = LIMIT.seconds;
  LIMIT.seconds = 120;
  const t = performance.now();
  try {
    assert.equal(call("eval", { text: "all(inverse((x) => sum(x), 3))" }).text, "stopped: still running after 20,000,000 steps");
  } finally { LIMIT.seconds = was; }
  assert.ok(performance.now() - t < 60000, `${Math.round(performance.now() - t)} ms`);
  assert.equal(call("eval", { text: "all(inverse((x) => x · x, 9))" }).text, "= [3, -3] : List a where a is a Number");
});

// L318: a step costs more as the search holds more (a sum run backwards
// goes on to longer lists), so the count alone never ran out and the
// eval held the session; it stops on time too. (It was a reverse run
// backwards until that came to end, L333.)
test("a backwards search whose steps grow slower stops an eval on time", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { call } = await import("../mcp/server.ts");
  const { LIMIT } = await import("../mcp/session.ts");
  const dir = mkdtempSync(join(tmpdir(), "l318-"));
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  call("open", { path: dir });
  const was = LIMIT.seconds;
  LIMIT.seconds = 2;
  try {
    const t = performance.now();
    assert.equal(call("eval", { text: "all(inverse((x) => sum(x), 3))" }).text, "stopped: still running after 2 s");
    assert.ok(performance.now() - t < 20000, `${Math.round(performance.now() - t)} ms`);
    assert.equal(call("eval", { text: "first(inverse((x) => reverse(x), [1, 2, 3]), else [])" }).text, "= [3, 2, 1] : List a where a is a Number");
  } finally { LIMIT.seconds = was; }
});
