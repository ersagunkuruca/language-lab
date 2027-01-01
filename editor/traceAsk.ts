// Values on the wires worked out in a worker (E319e, EDITOR-THREAD-
// 2026-11-23): the editor's thread runs a definition for QUICK_MS, and one
// that runs longer, or one given values that might not finish, is run
// again here, for as long as the graph waits (main.ts boundedTrace). Its
// values come back as text (shown.ts ShownText), each with its kind.
import type { Code, Id } from "../ters/src/model.ts";
import type { Names } from "../ters/src/presentation.ts";
import type { Pins } from "../ters/src/lang/signatures.ts";
import type { Value } from "../ters/src/lang/run.ts";
import type { Trace } from "../ters/src/lang/trace.ts";
import { newWorker } from "./runViews.ts";
import { sendCode, type SentCode } from "./runCode.ts";
import { ShownText } from "./shown.ts";
import type { Flat } from "./flatValues.ts";

export type TraceAsk = { traceValues: true; code: SentCode; names: Names; pins: Pins; def: Id; args: Flat; ms: number; slow: string; copied: boolean; title: string; files: [string, string][]; mains?: MainsArgs };
// Which inputs are main's own, kept in the worker (firstAsk.ts, I4001): for
// each input its place in main's call of `want`, or null for the next of `args`.
export type MainsArgs = { main: Id; want: Id; at: (number | null)[] };
type Shown = [string, string, string | null];
export type TraceSays = { values: [Id, Shown][]; result?: Shown; exact?: string | null; error?: { id: Id; message: string } } | { error: string };

// What the worker answered, as a trace of `def`.
export function traceOf(def: Id, s: TraceSays): Trace {
  const text = ([t, p, k]: Shown, exact?: string | null) => new ShownText(t, p, k, exact) as unknown as Value;
  if (!("values" in s)) return { values: new Map(), error: { id: def, message: (s as { error: string }).error } };
  return { values: new Map(s.values.map(([id, v]) => [id, text(v)])), ...(s.result ? { result: text(s.result, s.exact) } : {}), ...(s.error ? { error: s.error } : {}) };
}

export type Tracing = { done: Promise<Trace>; stop(): void };

export function traceInWorker(a: { code: Code; names: Names; pins: Pins; def: Id; args: Flat; ms: number; slow: string; copied: boolean; title: string }): Tracing {
  const w = newWorker();
  let end: (t: Trace) => void = () => {};
  const done = new Promise<Trace>((ok) => { end = ok; });
  const finish = (t: Trace) => { w.terminate(); end(t); end = () => {}; };
  w.onmessage = (e: MessageEvent<TraceSays>) => finish(traceOf(a.def, e.data));
  w.onerror = (e) => { e.preventDefault(); finish({ values: new Map(), error: { id: a.def, message: e.message || "the values' worker failed" } }); };
  const prefix = `lab:${a.title}:`, files: [string, string][] = [];
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(prefix)) files.push([k, localStorage.getItem(k)!]); } } catch { /* no storage */ }
  const ask: TraceAsk = { traceValues: true, code: sendCode(a.code), names: a.names, pins: a.pins, def: a.def, args: a.args, ms: a.ms, slow: a.slow, copied: a.copied, title: a.title, files };
  // Never the editor's own failure: a value that can't be sent says so.
  try { w.postMessage(ask); } catch (err) { finish({ values: new Map(), error: { id: a.def, message: (err as Error).message } }); }
  return { done, stop: () => finish({ values: new Map(), error: { id: a.def, message: "stopped" } }) };
}
