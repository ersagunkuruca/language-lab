// What main first calls a function with, found in a worker (I4001). The
// editor's thread runs main for a fraction of a second (seeds.ts), so a main
// that takes longer never got as far as what it calls later, and those
// definitions opened with empty boxes (Liquid's `flowed`: its main takes 2 to
// 3 s to call it). The worker runs main until it calls the function asked
// about, for FIRST_MS at most, and answers with each input's text.
//
// The values themselves stay in the worker: Liquid's are tanks of 131,072
// grains, 2 to 3 s to send, and Looper's hold functions, which can't be sent.
// An input whose text can't be typed into a box is `Held` here, and what runs
// on it runs in the worker (traceHeld).
import type { Code, Id } from "../ters/src/model.ts";
import type { Names } from "../ters/src/presentation.ts";
import type { Pins } from "../ters/src/lang/signatures.ts";
import type { Value } from "../ters/src/lang/run.ts";
import type { Trace } from "../ters/src/lang/trace.ts";
import { newWorker } from "./runViews.ts";
import { sendCode, type SentCode } from "./runCode.ts";
import { flatten } from "./flatValues.ts";
import { traceOf, type TraceAsk, type TraceSays } from "./traceAsk.ts";

// main's time, and as much again for its page's drawing and handlers.
export const FIRST_MS = 10_000;
export type FirstAsk = { shipped?: Record<string, unknown>; firstCalls: true; code: SentCode; names: Names; pins: Pins; main: Id; want: Id; ms: number };
// `texts` null: main doesn't call it in that time; one null: no text to type
// (mainRun.ts argText). `copy`: the copy at other number types main ran (arith.ts).
export type FirstSays = { want: Id; texts: (string | null)[] | null; copy?: Id };
export type FirstCall = { args: Value[]; copy?: Id };

// An input main passes to the function whose lambda is `want`, its `at`th.
export class Held {
  readonly want: Id; readonly main: Id; readonly at: number; readonly text: string | null;
  constructor(want: Id, main: Id, at: number, text: string | null) { this.want = want; this.main = main; this.at = at; this.text = text; }
}
export const isHeld = (v: unknown): v is Held => v instanceof Held;

type From = { code: Code; names: Names; pins: Pins; shipped?: Record<string, unknown> };
// One worker, kept while things are asked of it: what it found is there for
// the next ask. After a minute it ends; asked again, a new one runs main again.
const IDLE_MS = 60_000;
type Kept = { w: Worker; code: Code; asked: Map<Id, (s: FirstSays | null) => void>; traces: ((s: TraceSays) => void)[]; idle?: ReturnType<typeof setTimeout> };
let kept: Kept | null = null;

function end(why = "stopped") {
  const k = kept;
  if (!k) return;
  kept = null;
  clearTimeout(k.idle);
  k.w.terminate();
  for (const f of k.asked.values()) f(null);
  for (const f of k.traces) f({ error: why });
}
function worker(code: Code): Kept {
  const busy = () => kept!.asked.size + kept!.traces.length;
  // Still at work on the version before an edit: that is no use now.
  if (kept && kept.code !== code && busy()) end();
  if (!kept) {
    const k: Kept = (kept = { w: newWorker(), code, asked: new Map(), traces: [] });
    k.w.onmessage = (e: MessageEvent<FirstSays | TraceSays>) => {
      if (kept !== k) return;
      const s = e.data;
      let then: () => void;
      if ("want" in s) { const f = k.asked.get(s.want); k.asked.delete(s.want); then = () => f?.(s); }
      else { const f = k.traces.shift(); then = () => f?.(s); }
      if (!busy()) k.idle = setTimeout(end, IDLE_MS);
      then();
    };
    k.w.onerror = (e) => { e.preventDefault(); if (kept === k) end(e.message || "the values' worker failed"); };
  }
  kept.code = code;
  clearTimeout(kept.idle);
  return kept;
}

// `ms`: a test's own time, as a busy machine can take longer than the page waits.
export async function firstCallInWorker(a: From & { main: Id; want: Id; ms?: number }): Promise<FirstCall | null> {
  const k = worker(a.code);
  const s = await new Promise<FirstSays | null>((ok) => {
    k.asked.set(a.want, ok);
    const ask: FirstAsk = { ...(a.shipped ? { shipped: a.shipped } : {}), firstCalls: true, code: sendCode(a.code), names: a.names, pins: a.pins, main: a.main, want: a.want, ms: a.ms ?? FIRST_MS };
    k.w.postMessage(ask);
  });
  return s?.texts ? { args: s.texts.map((t, i) => new Held(a.want, a.main, i, t) as unknown as Value), ...(s.copy ? { copy: s.copy } : {}) } : null;
}

// Values on the wires of a definition given some that are Held.
export async function traceHeld(a: From & { def: Id; args: Value[]; ms: number; slow: string; copied: boolean; title: string }): Promise<Trace> {
  const held = a.args.map((v) => (isHeld(v) ? v : null)), one = held.find((h) => h)!;
  const args = flatten(a.args.filter((v) => !isHeld(v)));
  if (!args) return traceOf(a.def, { error: "a value here can't be sent to where main's are" });
  const k = worker(a.code);
  return traceOf(a.def, await new Promise<TraceSays>((ok) => {
    k.traces.push(ok);
    const ask: TraceAsk = { traceValues: true, code: sendCode(a.code), names: a.names, pins: a.pins, def: a.def, args, mains: { main: one.main, want: one.want, at: held.map((h) => h && h.at) }, ms: a.ms, slow: a.slow, copied: a.copied, title: a.title, files: [] };
    k.w.postMessage(ask);
  }));
}
