// What main first calls a function with, when main takes longer than the
// editor's own look at it (I4001): the Run worker runs it, keeps the values
// and says their texts, and runs a definition on what it kept. The worker's
// code answers in this process, through the editor's own asking side
// (editor/firstAsk.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { root } from "../src/io.ts";
import { loadProgram } from "../src/lang/load.ts";
import type { NodeOf } from "../src/model.ts";
import { parseValue } from "../src/lang/values.ts";
import { sendable, type BackAsk, type Found } from "../../editor/backSearch.ts";
import { firstCallInWorker, isHeld, traceHeld } from "../../editor/firstAsk.ts";
import { runFrom } from "../../editor/mainRun.ts";
import { sendCode } from "../../editor/runCode.ts";
import { infer } from "../../editor/typed.ts";
import type { ShownText } from "../../editor/shown.ts";

const g = globalThis as Record<string, unknown>;
type Handler = (e: { data: unknown }) => void;
let answering: { onmessage?: Handler } | null = null;
// One worker at a time, as firstAsk.ts keeps.
g.RUN_WORKER = "";
g.document = { getElementById: () => null, querySelector: () => null };
const self = { onmessage: undefined as Handler | undefined, postMessage: (m: unknown) => { const w = answering; setImmediate(() => w?.onmessage?.({ data: structuredClone(m) })); } };
g.self = self;
g.Worker = class { onmessage?: Handler; constructor() { answering = this; } postMessage(m: unknown) { const sent = structuredClone(m); setImmediate(() => self.onmessage!({ data: sent })); } terminate() { if (answering === this) answering = null; } };
await import("../../editor/runWorker.ts");
// The worker's idle minute (firstAsk.ts) doesn't keep this process waiting.
const timeout = setTimeout;
g.setTimeout = (f: () => void, ms: number) => timeout(f, ms).unref();

function opened(program: string) {
  const p = loadProgram(join(root, "examples", program)), names = p.pres.names;
  const def = (name: string) => p.own.defs.find((d) => names[d] === name)!;
  const lam = (name: string) => (p.code.nodes[def(name)] as NodeOf<"def">).body!;
  const from = { code: p.code, names, pins: {} };
  return { ...from, pins: p.pins, from, def, first: (name: string) => firstCallInWorker({ ...from, main: def("main"), want: lam(name), ms: 120_000 }), lam };
}
const rest = { ms: 60_000, slow: "too slow", copied: false, title: "t" };

test("Liquid's lifted, past where the editor's look at main stops, is given its tank in the worker", async () => {
  const p = opened("liquid-page");
  // The editor's look: cut, without reaching it.
  const got = new Map(), ran = { cut: false }, look = runFrom(p.code, infer(p.code, p.names), p.def("main"), [], [400_000, 100, 100], got, new Map(), ran, p.names);
  if (look) for (const _ of look);
  assert.ok(ran.cut && !got.has(p.lam("lifted")));
  const r = await p.first("lifted");
  assert.equal(r?.args.length, 1);
  const tank = r!.args[0] as unknown;
  // 131,072 grains: no text for a box, and none sent.
  assert.ok(isHeld(tank) && tank.text === null);
  const t = await traceHeld({ ...p.from, def: p.def("lifted"), args: r!.args, ...rest });
  assert.equal(t.error, undefined);
  assert.match((t.result as unknown as ShownText).plain, /^tank\(\[grain\(/);
  // One given beside it: dragged's hand is a text the box can show.
  const d = await p.first("dragged");
  assert.deepEqual(d!.args.map((v) => typeof (v as unknown as { text: string | null }).text), ["object", "string"]);
});

test("Looper's track, given a looper of cells and functions, runs on it in the worker", async () => {
  const p = opened("looper"), r = await p.first("track");
  const t = await traceHeld({ ...p.from, def: p.def("track"), args: [r!.args[0], 1], ...rest });
  assert.equal(t.error, undefined);
  assert.match((t.result as unknown as ShownText).plain, /^element\("div"/);
});

test("a search the worker finishes finds what the page's own does, the program checked alike (I4018)", async () => {
  const p = opened("constructions"), def = p.def("times"), [a, b] = (p.code.nodes[p.lam("times")] as NodeOf<"lambda">).params;
  const value = (text: string) => { const v = parseValue(text, p.code, p.names); assert.ok("value" in v, text); return v.value; };
  const values = { [b]: value("plane(0, 3.5, -2.5, 0, 1, 0, 0, 0)"), out: value("plane(-5.5, 0, 0, 14.5, 0, -6.5, 0.5, 0)") };
  const w = new Worker(""), found = new Promise<Found>((done) => { w.onmessage = (e: MessageEvent<Found>) => done(e.data); });
  const ask: BackAsk = { backwards: true, code: sendCode(p.code), names: p.names, pins: p.pins, def, values: sendable(values)! };
  w.postMessage(ask);
  const { answers, error } = await found;
  assert.equal(error, undefined);
  // It said "No answer".
  assert.match(answers[0]?.values[a] ?? "none", /^plane\(/);
});
