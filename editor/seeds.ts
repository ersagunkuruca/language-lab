// The values a definition opens with (split out of main.ts, E228j): what
// some call in the program passes it, or what it's first called with when
// main runs in a world nothing goes out to (a page drawn once and its
// handlers run, a picture at a pixel or two), and a port's text read as a
// value. What it reads of the editor comes through `SeedHost`.
import type { Code, Id, Node, NodeOf } from "../ters/src/model.ts";
import { isCall, nodesWhere, refTargets, scanningOnLayer, type Call } from "../ters/src/model.ts";
import type { Names, Presentation } from "../ters/src/presentation.ts";
import { CONS, FALSE, NIL, S, TRUE } from "../ters/src/lang/std.ts";
import type { Type } from "../ters/src/lang/types.ts";
import { seedArithmetic } from "../ters/src/lang/arith.ts";
import { definedAs, resolvedFor, resolvedKnown, type Value } from "../ters/src/lang/run.ts";
import { fitsType, type parseValue } from "../ters/src/lang/values.ts";
import { readGiven } from "../ters/src/lang/read-given.ts";
import { typeName } from "./palette.ts";
import type * as T from "./typed.ts";
import type { Pins } from "../ters/src/lang/signatures.ts";
import { shippedFor } from "./checkStore.ts";
import { firstCallInWorker, isHeld } from "./firstAsk.ts";
import { argText, runFrom } from "./mainRun.ts";
import { pictureEntries } from "./pictureDraw.ts";
import type { Doc, UI } from "./main.ts";

export interface SeedHost {
  // The program isn't run by itself (lastOpen.ts).
  notRun(): boolean;
  doc(): Doc;
  ui: UI;
  pres(): Presentation;
  pins(): Pins;
  ownDefs(): Id[];
  defBody(d: Id): Node | null;
  defNamed(name: string): Id | undefined;
  render(): void;
}

export function seeds(host: SeedHost) {
  const { doc, ui, pres, pins, ownDefs, defBody, defNamed, render } = host;
  // In a program that draws a picture, a function of x, y and time is the
  // picture at one pixel, so it starts at one: a point right of and above
  // the middle, one second in. The picture above is the same function at
  // every pixel, which is what its Run panel says.
  const PIXEL: Record<string, string> = { x: "0.5", y: "0.25", time: "1", t: "1" };
  const OTHER_PIXELS: [string, string][] = [["0.9", "0.9"], ["-0.9", "0.6"]];
  function pixelSeed(def: Id): string[] | null {
    if (!pictureEntries(ownDefs(), pres().names)) return null;
    const body = defBody(def);
    if (body?.kind !== "lambda") return null;
    const names = body.params.map((p) => pres().names[p] ?? "");
    if (!names.includes("x") || !names.includes("y")) return null;
    return names.map((n) => PIXEL[n] ?? "");
  }

  // Until you give values of your own, a function starts with the values
  // some call in the program already passes it, so it opens with values on
  // its wires instead of empty boxes: numbers, texts, true and false, and
  // lists of them, written the way values print; or else the values it's
  // first called with when main runs (`words(cuts("abc"))`).
  // Once per version of the code: the panel asks for every port, several
  // times a render, and a look through the whole program costs ~25 ms.
  // A rename keeps the code but changes how the values read.
  const seeds = new WeakMap<Code, { names: Names; m: Map<Id, string[] | null> }>();
  function seeded(info: T.Info, def: Id): string[] | null {
    if (host.notRun()) return null;
    let m = seeds.get(doc().code)?.names === pres().names ? seeds.get(doc().code)!.m : undefined;
    if (!m) seeds.set(doc().code, { names: pres().names, m: (m = new Map()) });
    if (!m.has(def)) m.set(def, seedOf(info, def));
    return m.get(def)!;
  }
  function seedOf(info: T.Info, def: Id): string[] | null {
    const nodes = doc().code.nodes;
    const pixel = pixelSeed(def);
    if (pixel) return pixel;
    const text = (id: Id): string | null => {
      const n = nodes[id];
      if (n?.kind === "lit") return typeof n.value === "number" || /^-?\d+$/.test(n.value) ? String(n.value) : JSON.stringify(n.value);
      if (n?.kind === "ref") return n.target === TRUE ? "true" : n.target === FALSE ? "false" : n.target === NIL ? "[]" : null;
      const items: string[] = [];
      // A list written as one `list of` call (L181).
      if (isCall(n) && nodes[n.fn]?.kind === "ref" && (nodes[n.fn] as NodeOf<"ref">).target === S.listOf) {
        const all = n.args.map(text);
        return all.every((t) => t !== null) ? `[${all.join(", ")}]` : null;
      }
      for (let m: Node | undefined = n; isCall(m); ) {
        const f = nodes[m.fn];
        if (f?.kind !== "ref" || f.target !== CONS || m.args.length !== 2) return null;
        const t = text(m.args[0]);
        if (t === null) return null;
        items.push(t);
        const rest: Node | undefined = nodes[m.args[1]];
        if (rest?.kind === "ref" && rest.target === NIL) return `[${items.join(", ")}]`;
        m = rest;
      }
      return null;
    };
    // The calls on the library's layer are the library's, picked once, and
    // the program's own (I167h: walking every node was 50 ms of each edit).
    const code = doc().code;
    for (const id of scanningOnLayer(code, () => nodesWhere(code, "call", isCall))) {
      const n = nodes[id] as Call;
      const f = nodes[n.fn];
      if (f?.kind !== "ref" || f.target !== def) continue;
      const args = n.args.map(text);
      if (args.length && args.every((v) => v !== null)) return args as string[];
    }
    const got = firstCall(info, def), body = defBody(def);
    // One with no text to type into a box (argText) shows as PASSED and runs
    // as itself. So does a value whose text doesn't read back as itself: a
    // cell, a page (Tumble's make lane, scene drawn: I29).
    const texts = got?.map((v, i) => {
      const t = isHeld(v) ? v.text : argText(v, doc().code, pres().names);
      if (t === null) return PASSED;
      if (definedAs(v)) return t;
      return body?.kind === "lambda" && body.params[i] && "error" in readPort(info, body.params[i], t) ? PASSED : t;
    });
    return texts?.length && body?.kind === "lambda" && texts.length === body.params.length && texts.every((t, i) => !("error" in readPort(info, body.params[i], t))) ? texts : null;
  }

  // What a function is first called with when main runs (or a picture's
  // function at its pixel: QA8 L4, a ray marcher's sphere, Mandelbrot's steps).
  function firstCall(info: T.Info, def: Id): Value[] | undefined {
    const entry = defNamed("main") ?? Object.values(pictureEntries(ownDefs(), pres().names) ?? {})[0];
    const body = defBody(def);
    if (!entry || entry === def || body?.kind !== "lambda") return undefined;
    // Not reached in the short run: once per version of the code, a longer
    // one, which gets past a move (Tumble's fall, fill, cascade: I29f).
    // Only for a definition something names: a new one isn't reached by
    // any run, short or long (I136: the long run made + New definition a
    // second slower; I157: the short one, a new main's run, 0.35 s more).
    if (!calledDefs(doc().code).has(def)) return undefined;
    // Main's short run not made yet (the page reopened on a large
    // definition, or one opened before the warm-up): it's made in pieces
    // (warmCalls), the program's arithmetic resolved first in a task of
    // its own, and the definition draws again once it has a value
    // (E319k: 450 ms of rapidity picture's first drawing was the
    // resolving, 300 more the run).
    const main = defNamed("main"), mainBody = main ? defBody(main) : undefined;
    if (entry === main && !(mainBody?.kind === "lambda" && mainBody.params.length) && !mainRuns.has(doc().code)) {
      const was = doc().code, open = ui.def;
      afterWarm(was, () => {
        if (doc().code !== was || ui.def !== open) return;
        // Found: drawn again. Not found: the long run, as below.
        if (mainRuns.get(was)?.has(body.id)) { seeds.get(was)?.m.delete(def); render(); } else firstCall(info, def);
      });
      setTimeout(() => { if (doc().code === was) warmCalls(info); }, 0);
      return undefined;
    }
    const short = mainCalls(info, entry).get(body.id);
    if (short) return short;
    if (longRuns.has(doc().code)) {
      const found = longRuns.get(doc().code)!.get(body.id);
      if (!found && entry === main) askMain(entry, def, body.id);
      return found;
    }
    const sofar = longPaused.get(doc().code)?.got.get(body.id);
    if (sofar) return sofar;
    // The long run (up to 1.6 s) waits until the definition has drawn, and
    // draws it again if it found a value for it (I158: Spacetime's
    // `reversed` opened in 2.2 s, nearly all of it this run).
    const was = doc().code, open = ui.def;
    const go = () => {
      if (doc().code !== was || longRuns.has(was)) return;
      // What was kept for it before (nothing) goes, or the drawing reads
      // it again (I196: newton opened empty when main's short run ran out).
      longCalls(info, entry, body.id, () => {
        if (doc().code !== was || ui.def !== open) return;
        if ((longRuns.get(was) ?? longPaused.get(was)?.got)?.get(body.id)) { seeds.get(was)?.m.delete(def); render(); } else if (entry === main) askMain(entry, def, body.id);
      });
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => setTimeout(go, 0)); else setTimeout(go, 0);
    return undefined;
  }
  const PASSED = "‹what main passes›";

  // A long run that time or steps cut may have missed what main calls later:
  // the worker runs main for longer (firstAsk.ts, I4001), once a function
  // and version of the code, and the definition draws again with what it
  // found. Where there is no worker (a test's page) it stays without.
  const cuts = new WeakMap<Code, { cut: boolean; asked: Set<Id> }>();
  function cutOf(code: Code) { let c = cuts.get(code); if (!c) cuts.set(code, (c = { cut: false, asked: new Set() })); return c; }
  function askMain(main: Id, def: Id, want: Id): void {
    const code = doc().code, c = cutOf(code);
    if (!c.cut || c.asked.has(want) || typeof Worker === "undefined") return;
    c.asked.add(want);
    void firstCallInWorker({ code, names: pres().names, pins: pins(), main, want, shipped: shippedFor(doc().program) }).then((r) => {
      if (!r) return;
      longRuns.get(code)?.set(want, r.args);
      if (r.copy) mainCopies.get(code)?.set(want, r.copy);
      seeds.get(code)?.m.delete(def);
      if (doc().code === code && ui.def === def) render();
    });
  }

  // What each function was first called with when main last ran, as far as
  // it got in a few steps and MAIN_MS, in a world nothing goes out to.
  const mainRuns = new WeakMap<Code, Map<Id, Value[]>>(), longRuns = new WeakMap<Code, Map<Id, Value[]>>();
  // What some ref names, other than in its own definition's head: once per
  // version of the code.
  const calledSets = new WeakMap<Code, Set<Id>>();
  function calledDefs(code: Code): Set<Id> {
    let r = calledSets.get(code);
    if (!r) calledSets.set(code, (r = refTargets(code)));
    return r;
  }
  // The copy main's run entered for a lambda, when it was one at other
  // number types (arith.ts): its own values are that copy's (I125).
  const mainCopies = new WeakMap<Code, Map<Id, Id>>();
  // Once per version of the code. 50 ms often ended before main reached
  // calculus's newton on a cold page (I78). The long run is for a
  // definition the short one didn't reach, once per version too: Tumble's
  // main takes about 100 ms, each drawing of its page 70 to 90, and a move
  // comes after eight handlers (I29f).
  const MAIN_STEPS = 100_000, MAIN_MS = 120, HANDLERS_MS = 250;
  const LONG = { steps: 400_000, main: 400, handlers: 1200 };

  function mainCalls(info: T.Info, main: Id, long = false): Map<Id, Value[]> {
    const runs = long ? longRuns : mainRuns;
    const budget = long ? [LONG.steps, LONG.main, LONG.handlers] : [MAIN_STEPS, MAIN_MS, HANDLERS_MS];
    let calls = runs.get(doc().code);
    // The short run started on opening (warmCalls): what is left of it.
    const w = !long && !calls ? warming.get(doc().code) : undefined;
    if (w) {
      warming.delete(doc().code);
      for (const _ of w.rest);
      runs.set(doc().code, (calls = w.got));
    }
    if (!calls) {
      const got = new Map<Id, Value[]>(), copies = mainCopies.get(doc().code) ?? new Map<Id, Id>(), ran = long ? cutOf(doc().code) : { cut: false };
      mainCopies.set(doc().code, copies);
      const body = defBody(main);
      // main takes nothing; a picture's function takes its pixel.
      const pixel = body?.kind === "lambda" && body.params.length ? pixelSeed(main) : [];
      const runAt = (seed: string[]) => {
        const args = mainArgs(info, main, seed);
        const rest = args && runFrom(doc().code, info, main, args, budget, got, copies, ran, pres().names);
        if (rest) for (const _ of rest);
      };
      if (pixel) {
        runAt(pixel);
        // A picture's pixel can miss what its helpers do: Mandelbrot's is in
        // the set, so its palette never runs. A helper something calls that
        // no pixel reached yet is looked for at two more (I29).
        const missed = () => ownDefs().some((d) => d !== main && calledDefs(doc().code).has(d) && defBody(d)?.kind === "lambda" && !got.has(defBody(d)!.id));
        if (pixel.length) for (const [x, y] of OTHER_PIXELS) if (missed()) runAt(pixel.map((v, i) => { const n = pres().names[(body as NodeOf<"lambda">).params[i]]; return n === "x" ? x : n === "y" ? y : v; }));
      }
      runs.set(doc().code, (calls = got));
    }
    if (!long && waiting.has(doc().code)) warmed(doc().code, calls);
    return calls;
  }
  // The short run, started once the page has opened and given back to it
  // between its pieces (I179: opening board's `stage from key` ran it at
  // once, 0.32 of its 0.64 s task). A page's main, which takes nothing;
  // a picture's runs at its pixels when a function is opened.
  const warming = new WeakMap<Code, { got: Map<Id, Value[]>; rest: Generator<void> }>();
  // What waits on a code's short run: called once it's made.
  const waiting = new WeakMap<Code, (() => void)[]>();
  function afterWarm(code: Code, f: () => void) { const fs = waiting.get(code) ?? []; fs.push(f); waiting.set(code, fs); }
  function warmed(code: Code, got: Map<Id, Value[]>) {
    mainRuns.set(code, got);
    const fs = waiting.get(code);
    waiting.delete(code);
    for (const f of fs ?? []) setTimeout(f, 0);
  }
  const libSeeded = new WeakSet<T.Info>();
  function warmCalls(info: T.Info): void {
    if (host.notRun()) return;
    const code = doc().code, main = defNamed("main"), body = main ? defBody(main) : undefined;
    // Without main's run, the code's arithmetic resolved (run.ts
    // resolvedFor), which the first trace or search would do (I189:
    // machine's `all digits` opened in 1.6 s, 1.25 of it this).
    if (!main || (body?.kind === "lambda" && body.params.length)) { resolvedFor(code, info, pres().names); return; }
    if (mainRuns.has(code) || warming.has(code)) return;
    // The library's resolving first, then the program's, each in a task
    // of its own, then main's run in pieces (I189e: Numbers' warm-up was
    // one task of 0.49 s, and the resolving used main's 120 ms).
    if (!libSeeded.has(info)) { libSeeded.add(info); seedArithmetic(code, info, pres().names); setTimeout(() => { if (doc().code === code) warmCalls(info); }, 0); return; }
    if (!resolvedKnown(code, info)) { resolvedFor(code, info, pres().names); setTimeout(() => { if (doc().code === code) warmCalls(info); }, 0); return; }
    const got = new Map<Id, Value[]>(), copies = mainCopies.get(code) ?? new Map<Id, Id>();
    mainCopies.set(code, copies);
    const args = mainArgs(info, main, []);
    const rest = args && runFrom(code, info, main, args, [MAIN_STEPS, MAIN_MS, HANDLERS_MS], got, copies, { cut: false }, pres().names);
    if (!rest) { warmed(code, got); return; }
    warming.set(code, { got, rest });
    const piece = () => {
      const w = warming.get(code);
      if (!w) return;
      if (doc().code !== code) { rest.return(undefined); warming.delete(code); return; }
      if (rest.next().done) { warming.delete(code); warmed(code, got); } else setTimeout(piece, 0);
    };
    setTimeout(piece, 0);
  }
  // main's inputs read from `seed`, or null where one doesn't read.
  function mainArgs(info: T.Info, main: Id, seed: string[]): Value[] | null {
    const body = defBody(main);
    const args = body?.kind === "lambda" ? body.params.map((q, i) => readPort(info, q, seed[i] ?? "")) : [];
    return args.every((a) => !("error" in a)) ? args.map((a) => (a as { value: Value }).value) : null;
  }
  // The long run, once per version of the code, after the definition has
  // drawn (I158), and given back to the page between its pieces (I172: as
  // one task, up to 1.6 s, it froze Tumble after `contains` drew). `then`
  // once it has ended, unless the code changed meanwhile.
  // It stops once the definition it runs for has a value, and goes on
  // from there when one it hasn't reached opens (I189: Spacetime's
  // `scalar part` had its value in the first piece and waited 1 s more on
  // the page's views).
  const longGoing = new WeakMap<Code, { want: Id; then: () => void }>();
  const longPaused = new WeakMap<Code, { got: Map<Id, Value[]>; rest: Generator<void> }>();
  function longCalls(info: T.Info, main: Id, want: Id, then: () => void): void {
    const code = doc().code;
    if (longRuns.has(code)) return then();
    const going = longGoing.get(code);
    if (going) { Object.assign(going, { want, then }); return; }
    const body = defBody(main);
    // A picture's function runs at its pixels, a few short runs: at once.
    if (body?.kind === "lambda" && body.params.length) { mainCalls(info, main, true); return then(); }
    let { got, rest } = longPaused.get(code) ?? { got: new Map<Id, Value[]>(), rest: undefined as Generator<void> | undefined };
    longPaused.delete(code);
    if (!rest) {
      const copies = mainCopies.get(code) ?? new Map<Id, Id>();
      mainCopies.set(code, copies);
      const args = mainArgs(info, main, []);
      rest = (args && runFrom(code, info, main, args, [LONG.steps, LONG.main, LONG.handlers], got, copies, cutOf(code), pres().names)) || undefined;
    }
    const ended = () => { longGoing.delete(code); longRuns.set(code, got); then(); };
    if (!rest) return ended();
    const run = rest, now = { want, then };
    longGoing.set(code, now);
    const piece = () => {
      if (doc().code !== code) { run.return(undefined); longGoing.delete(code); return; }
      if (run.next().done) { longGoing.delete(code); longRuns.set(code, got); now.then(); }
      else if (got.has(now.want)) { longGoing.delete(code); longPaused.set(code, { got, rest: run }); now.then(); }
      else setTimeout(piece, 0);
    };
    setTimeout(piece, 0);
  }

  // A port's text read as a value, the way values print. Where a Text goes,
  // what's typed is that text, quotes or not: Ersagun, or "Ersagun".
  function readPort(info: T.Info, p: Id, text: string): ReturnType<typeof parseValue> {
    if (text === PASSED) {
      const body = defBody(ui.def), v = body?.kind === "lambda" ? firstCall(info, ui.def)?.[body.params.indexOf(p)] : undefined;
      return v === undefined ? { error: "main passes nothing here now" } : { value: v };
    }
    const def = info.typeOf.get(ui.def);
    const t = p === "out" ? (def && info.subst.resolve(def).t === "fn" ? (info.subst.resolve(def) as { ret: Type }).ret : undefined) : info.typeOf.get(p);
    const settled = (x: Type) => info.subst.resolve(x), lam = defBody(ui.def);
    const r = readGiven(text, t, doc().code, info, pres().names, !!lam && !!mainCopies.get(doc().code)?.get(lam.id));
    // One that reads but isn't of the input's type, said here: run, it
    // failed inside with JavaScript's own error (I4008). A relation's answer
    // is true, that it holds, whatever its results are (I2045: rotate's).
    const body = p === "out" ? defBody(ui.def) : undefined, holds = body?.kind === "lambda" && !!body.results?.length;
    return "value" in r && t && !holds && !fitsType(r.value, t, doc().code, settled) ? { error: `takes ${typeName(info, t, pres().names)}` } : r;
  }

  return { PASSED, mainCopies, pixelSeed, readPort, seeded, warmCalls };
}
