// main run once to see what it first calls each function with (split out of
// seeds.ts, I4001): in a world nothing goes out to, its page drawn and its
// handlers run as if their events came. The editor's thread runs it for a
// fraction of a second (seeds.ts); a main that takes longer than that is run
// again in the Run worker (firstAsk.ts), which can wait for it.
import type { Code, Id } from "../ters/src/model.ts";
import type { Names } from "../ters/src/presentation.ts";
import { FALSE, HTML_V } from "../ters/src/lang/std.ts";
import { definedAs, fromList, META, OutOfSteps, showValue, stepsLeft, toList, withSteps, type Data, type Value, type World } from "../ters/src/lang/run.ts";
import { plainValue } from "../ters/src/lang/cells.ts";
import { LIST_SHAPE } from "../ters/src/lang/run-values.ts";
import { trace } from "../ters/src/lang/trace.ts";
import { evaluatorCall } from "../ters/src/lang/html.ts";
import type * as T from "./typed.ts";

// An input main passes, as the text its box shows; null where there is none
// to type: a function made on the way (I78), or a text too long to read or
// edit in a box (Liquid's tank of 131,072 grains, about 7 MB). A definition
// passed in (newton's f) reads as its name (values.ts).
const LONG_TEXT = 10_000;
// `exact`: with every digit of a fraction, not the ten shown (I4026).
export function argText(v: Value, code: Code, names: Names, exact = false): string | null {
  const d = definedAs(v);
  if (d) return names[d] ?? d;
  if (typeof v === "function") return null;
  const t = showValue(v, code, names, false, undefined, { left: LONG_TEXT + 1, exact });
  return t.length > LONG_TEXT ? null : t;
}

// Calls every view in a page's Html once, outermost first, until `over`.
// Returns its handlers by the place in the code each is written, in the
// order they're drawn (a board's 64 squares share one place). It
// yields when a piece's time (sliceEnd) is up, so a drawing of many
// views gives the page back between them (I189: Spacetime's, 0.8 s of
// views of about 30 ms each).
function* drawOnce(v: Value, over: () => boolean): Generator<void, Map<unknown, Value[]>> {
  const todo: Value[] = [v], handlers = new Map<unknown, Value[]>();
  while (todo.length && !over()) {
    if (performance.now() > sliceEnd) yield;
    const d = todo.shift() as Data;
    if (d?.tag === HTML_V.text) tryCall(d.fields[0]);
    else if (d?.tag === HTML_V.part) { const inner = tryCall(d.fields[0]); if (inner !== undefined) todo.push(inner); }
    else if (d?.tag === HTML_V.element) {
      for (const a of fromList(d.fields[1]) as Data[]) {
        if (performance.now() > sliceEnd) yield;
        if (a.tag === HTML_V.property) tryCall(a.fields[1]);
        // What plays a sound plays a block of one (the pedal's helpers: I29).
        else if (a.tag === HTML_V.listen) tryCall(a.fields[1], BLOCK());
        else if (a.tag === HTML_V.on) {
          const f = a.fields[1], m = (f as unknown as Record<symbol, { lambda?: Id }>)[META], at = m?.lambda ?? f;
          const all = handlers.get(at);
          if (all) all.push(f); else handlers.set(at, [f]);
        }
      }
      todo.push(...fromList(d.fields[2]));
    }
  }
  return handlers;
}
const tryCall = (f: Value, ...args: Value[]): Value | undefined => { try { return evaluatorCall(f, ...args); } catch { return undefined; } };
// What a handler is given when it's run as if its event came: a click at
// 0, 0 with nothing typed and no key held, or a frame a sixtieth of a
// second on.
const no: Data = { tag: FALSE, fields: [] };
const NO_EVENT: Data = { tag: HTML_V.event, fields: ["", "", 0, 0, 1 / 60, no, no, no, no] };
// And what a sound's player is given: a block of 64 samples, a sine at
// half of full scale, about a strum's loudness.
const BLOCK = (): Data => toList(Array.from({ length: 64 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * i) / 32)));

// The world main runs in for that: nothing it does goes out. Printing is
// swallowed, a file it writes is kept to itself and one it didn't isn't
// there, the network answers nothing, so a program that saves or loads
// its state gets as far as its parts (I29).
function dryWorld(): World {
  const files = new Map<string, string>();
  let seed = 1;
  return {
    error() {}, log() {}, input: () => "", readLine: () => null,
    readFile: (f) => { if (!files.has(f)) throw new Error(`there is no file ${f} here`); return files.get(f)!; },
    writeFile: (f, t) => void files.set(f, t), appendFile: (f, t) => void files.set(f, (files.get(f) ?? "") + t),
    fileExists: (f) => files.has(f), listFolder: () => [],
    random: () => (seed = (seed * 16807) % 2147483647) / 2147483647, now: () => Date.now(), wait() {},
    fetchText: () => { throw new Error("the network isn't reached here"); },
  };
}
// The page drawn once, then its handlers run as if their events came (I29),
// on the dry run's own cells, with time of their own (`started`): each
// handler, and the page drawn again after it, so what only a later state
// shows (a move in progress, its animation's end) is reached too. A
// handler a drawing shows for the first time runs next, and up to
// ANOTHER_TAP of each place's handlers run, one per drawing (a second tap
// on the board picks a neighbour; each lane's timer).
const ANOTHER_TAP = 3;
// The longest a piece of the run after main's runs before giving the page
// back; the first drawing, part of main's own run, is cut too.
const SLICE_MS = 100;
let sliceEnd = Infinity;
// A piece at a time (I172): it yields after the first drawing, and after
// each handler and the drawing after it, so the long run can give the
// page back between pieces.
function* exploring(page: Value, over: () => boolean, started: () => void): Generator<void> {
  const fired = new Map<unknown, number>(), todo: Value[] = [];
  const draw = function* (stop = over) {
    const fresh: Value[] = [];
    for (const [at, fs] of yield* drawOnce(page, stop)) {
      const n = fired.get(at) ?? 0;
      if (n < ANOTHER_TAP && n < fs.length) { fired.set(at, n + 1); fresh.push(fs[n]); }
    }
    todo.unshift(...fresh);
  };
  // A first drawing main's time ran out in goes on in the handlers' time:
  // started again from the top, a drawing never reached the page's last
  // views (I205: Spacetime's last section, the only caller of `scalar
  // part`, which opened with no value).
  let begun = false;
  const first = () => { if (!over()) return false; if (begun) return true; begun = true; started(); return over(); };
  yield* draw(first);
  if (!begun) started();
  yield;
  while (todo.length && !over()) { tryCall(todo.shift()!, NO_EVENT); yield* draw(); yield; }
}
// main run once at `args`, what each function is first called with put in
// `got`: main's run and the page's first drawing now, and what is left (its
// handlers, each with the page drawn again after it) as pieces to run,
// each with what is left of the handlers' time, which counts only while
// they run. `ran.cut` says whether time or steps ran out anywhere, so a
// longer run may reach more; `first` is told of each function as it's
// reached, and ends the run by answering true.
export function runFrom(code: Code, info: T.Info, main: Id, args: Value[], [steps, mainMs, handlersMs]: number[], got: Map<Id, Value[]>, copies: Map<Id, Id>, ran: { cut: boolean }, names: Names, first?: (l: Id) => boolean, slice = SLICE_MS): Generator<void> | undefined {
  let end = performance.now() + mainMs, stop = false;
  // A function main made (newton's slope) keeps this hook: called
  // later, from a helper's own Run, it is no longer main's run (I78).
  let done = false, pieces: Generator<void> | undefined;
  // Its steps stop on time too, not only where a lambda is entered
  // (I310: a view of Countdown's searched for 1.2 s in one call).
  const over = () => stop || performance.now() > end;
  const late = () => (over() || performance.now() > sliceEnd) && (ran.cut = true);
  try {
    withSteps(steps, () => {
      const tr = trace(code, info, main, args, dryWorld(), (l, args, copy) => {
        if (done) return;
        // Copied out of the page's cells now: the row an input is a view of
        // can be gone by the time it's shown (I9007).
        if (!got.has(l)) { got.set(l, args.map((a) => plainValue(a, LIST_SHAPE))); if (copy !== l) copies.set(l, copy); if (first?.(l)) stop = true; }
        if (over()) { ran.cut = true; throw new OutOfSteps(); }
      }, false, names);
      // A page's views run later, as it's drawn: draw it once here, so
      // what they call has values too (I29 b).
      // Its first drawing a piece too (I189: Spacetime's page drew its views
      // for 0.4 s, the whole of main's budget, in one task).
      if (tr.result !== undefined) {
        pieces = exploring(tr.result, over, () => { end = performance.now() + handlersMs; });
        sliceEnd = performance.now() + slice;
        try { pieces.next(); } finally { sliceEnd = Infinity; }
      }
      if ((stepsLeft() ?? 0) < 0) ran.cut = true;
    }, late);
  } finally { if (!pieces) done = true; }
  if (!pieces) return undefined;
  const rest = pieces;
  // Between pieces it isn't main's run either: a long run waits there
  // until a definition it hasn't reached opens (longCalls).
  done = true;
  return (function* () {
    let left = stop ? 0 : Math.max(0, end - performance.now());
    try {
      while (left > 0) {
        const from = performance.now();
        end = from + left;
        sliceEnd = from + slice;
        let more = false;
        done = false;
        try { more = withSteps(steps, () => { const on = !rest.next().done; if ((stepsLeft() ?? 0) < 0) ran.cut = true; return on; }, late); } catch { more = false; } finally { sliceEnd = Infinity; done = true; }
        left -= performance.now() - from;
        if (!more || stop) break;
        yield;
      }
      if (left <= 0) ran.cut = true;
    } finally { done = true; }
  })();
}
