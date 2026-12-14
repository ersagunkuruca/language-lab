// Effects step 4c3 (I850): a page's click whose together waits, on
// compiled JavaScript under WebAssembly's scheduler (TERS_ONE_SCHEDULER).
// A page's world wait doesn't block: it stops the run, and the page
// resumes it when the wait is answered. The scheduler's waits hand the
// world the rest, as a page handler's own waits do (C40 step 4).

import { test } from "node:test";
import assert from "node:assert/strict";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../../ters/src/lang/load.ts";
import { Cells } from "../../ters/src/lang/cells.ts";
import { browserWorld } from "../../ters/src/lang/browser.ts";
import { mountHtml } from "../../ters/src/lang/html.ts";
import { equal, type Value } from "../../ters/src/lang/run.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { AWAIT_OP, CELL_OPS, HTML_V, S, START_TIMER_OP, TEXT_OPS } from "../../ters/src/lang/std.ts";
import { fakeDoc, FakeEl, FakeText } from "../../ters/test/fakedom.ts";
import { coreCall, loadCoreJs, lowerCore } from "../src/core-js.ts";

const lib = (name: string) => LIBRARY.code.defs.find((d) => LIBRARY.names[d] === name)!;
const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null }; };
const texts = (n: FakeEl | FakeText): string[] => (n instanceof FakeText ? [n.textContent ?? ""] : n.kids.flatMap(texts));
const settle = () => new Promise((r) => setTimeout(r, 5));

test("on a page, a click whose together awaits two timers goes on when each is answered, on WebAssembly's scheduler (I850)", async () => {
  process.env.TERS_ONE_SCHEDULER = "1";
  try {
    const k = new Lang(LIBRARY.code);
    const main = k.def("main");
    const branch = (name: string, ms: number) => k.thunk(() => k.seq(k.call(AWAIT_OP, k.call(START_TIMER_OP, k.lit(ms))), k.call(S.print, k.lit(name)), k.lit(name)));
    k.define(main, k.thunk(() => k.let("status", k.call(CELL_OPS.cell, k.lit("idle")), (status) => {
      const both = k.call(lib("together"), k.list(branch("a", 500), branch("b", 300)));
      const click = k.fn(["e"], () => k.seq(k.call(CELL_OPS.write, status, k.lit("waiting")), k.call(CELL_OPS.write, status, k.call(TEXT_OPS.joinAll, both, k.lit(" ")))));
      const button = k.call(HTML_V.element, k.lit("button"), k.list(k.call(HTML_V.on, k.lit("click"), click)), k.list(k.call(HTML_V.text, k.thunk(() => k.lit("Go")))));
      return k.call(HTML_V.element, k.lit("div"), k.list(), k.list(k.call(HTML_V.text, k.thunk(() => k.call(CELL_OPS.read, status))), button));
    })));
    const code = base(k.code), names = baseNames(k.names);
    const info = infer(code, names, undefined, checkOptions);
    assert.deepEqual(info.errors.map((e) => e.message), []);
    const l = lowerCore(code, info, names, [main]);
    assert.deepEqual([...l.refused.values()], [], "main lowers");
    const timers: { ms: number; go: () => void }[] = [], printed: string[] = [];
    const cells = new Cells(equal);
    const world = browserWorld(memory(), "t", { log: (x: string) => printed.push(x), error: (x: string) => printed.push(`error: ${x}`) } as Console,
      { cells, frame: () => {}, after: (ms) => new Promise<void>((r) => timers.push({ ms, go: r })) });
    const fi = l.funcs.findIndex((g) => g.name === "main" && !g.inner);
    const value = loadCoreJs(l, { print: (x) => cells.later(() => printed.push(x)), cells, world })[fi]() as Value;
    const root = mountHtml(value, { cells, doc: fakeDoc(), call: coreCall }) as unknown as FakeEl;
    const button = (function find(e: FakeEl): FakeEl | undefined { return e.tag === "button" ? e : e.kids.map((c) => (c instanceof FakeEl ? find(c) : undefined)).find(Boolean); })(root)!;
    assert.equal(texts(root)[0], "idle");
    button.fire("click");
    assert.equal(texts(root)[0], "waiting");
    assert.deepEqual(printed, []);
    for (let i = 0; i < 4 && timers.length; i++) { timers.shift()!.go(); await settle(); }
    assert.deepEqual(printed, ["b", "a"]);
    assert.equal(texts(root)[0], "a b");
  } finally { delete process.env.TERS_ONE_SCHEDULER; }
});
