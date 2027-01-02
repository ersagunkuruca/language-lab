// Run backwards (split out of main.ts, E228k): a definition run from any
// of its ports, those you know ticked (layout.json) and their values typed
// (examples.json), the rest worked out by a short search here and the whole
// one in a worker, with the program it derives for that direction. What it
// reads of the editor comes through `BackHost`.
import { FIXED_V } from "../ters/src/lang/library.ts";
import type { Code, Id } from "../ters/src/model.ts";
import type { Names, Presentation } from "../ters/src/presentation.ts";
import { relationFor } from "../ters/src/lang/equations.ts";
import { bodiesTyped } from "../ters/src/lang/infer.ts";
import { analyze } from "../invertible/src/index.js";
import { Namer } from "../ters/src/render/namer.ts";
import { ABORT, TRUE } from "../ters/src/lang/std.ts";
import { CHOICE, DIVERGE, NUMBER, type Type } from "../ters/src/lang/types.ts";
import type { Value } from "../ters/src/lang/run.ts";
import type { Trace } from "../ters/src/lang/trace.ts";
import type { Saved } from "../ters/src/lang/tests.ts";
import { formatUnit, infer as unitInfer } from "../ters/src/units.ts";
import type * as T from "./typed.ts";
import { h, head } from "./dom.ts";
import { shower, ShownText } from "./shown.ts";
import { givesHtml, htmlPart } from "./htmlPart.ts";
import { declaresUnits } from "./selectedParts.ts";
import { newWorker } from "./runViews.ts";
import { isHeld } from "./firstAsk.ts";
import { argText } from "./mainRun.ts";
import type { Pins } from "../ters/src/lang/signatures.ts";
import { searchBackwards, sendable, type BackAsk, type Found } from "./backSearch.ts";
import { holdsOutside } from "../ters/src/lang/relate.ts";
import { sendCode } from "./runCode.ts";
import { programText, type Step } from "./solverText.ts";
import type { Doc, UI } from "./main.ts";

export interface BackHost {
  doc(): Doc;
  ui: UI;
  pres(): Presentation;
  pins(): Pins;
  render(): void;
  // Only the side column, where the answers show.
  renderSide(): void;
  commit(next: Partial<Doc>, touched: string[], note: string): void;
  portsOfDef(d: Id): Id[];
  returnsBool(info: T.Info, d: Id): boolean;
  // From editor/seeds.ts: the values a definition opens with.
  seeded(info: T.Info, def: Id): string[] | null;
  pixelSeed(def: Id): string[] | null;
  readPort(info: T.Info, p: Id, text: string): { value: Value } | { error: string };
  // The text of an input only main can give: a function, a value too long to type.
  PASSED: string;
  // The values on the wires, forwards.
  traced(info: T.Info): Trace | null;
  // Whether those are still being worked out, off the page.
  working(info: T.Info): boolean;
  kindOf(info: T.Info, v: Value): string | null;
  handledForArgs(z: Type | null): Id[];
  // The program's own code, and a hash of a text.
  userCode(c: Code): Code;
  fnv(s: string): string | number;
}

export function backwards(host: BackHost) {
  const { doc, ui, pres, render, renderSide, commit, portsOfDef, returnsBool, seeded, pixelSeed, readPort, PASSED, traced, working, kindOf, handledForArgs } = host;
  const fmt = (x: number) => (Number.isInteger(x) ? String(x) : String(Math.round(x * 1e6) / 1e6));
  // Known ports: as chosen in layout.json, else the usual direction.
  function knownPorts(info: T.Info): Id[] {
    const ports = portsOfDef(ui.def);
    const chosen = doc().layout.known[ui.def];
    if (chosen) return chosen.filter((p) => ports.includes(p));
    // A function runs forward; a predicate solves for its last parameter,
    // keeping it true. One that opens on what main first called it with
    // runs forward too: it says whether that holds, where holding as well
    // could contradict the call (Tumble's contains on [], I103).
    if (!returnsBool(info, ui.def)) return ports.slice(0, -1);
    const inputs = ports.filter((p) => p !== "out");
    return !doc().examples?.[ui.def] && seeded(info, ui.def)?.length === inputs.length ? inputs : [...ports.slice(0, -2), "out"];
  }

  // One set of values per definition, by port (its inputs, then "out"),
  // kept in examples.json: what you give it, whichever way it runs. The
  // graph shows what every node makes of them.
  // A definition's saved inputs and accepted answers (T7d), when it has
  // the newer form; the inputs Run shows, in either form.
  // A main's accepted answer in its recorded world (T7e15) is kept as it
  // is: the inputs here are a function's.
  const mains = (d: Id): Saved[] => ((doc().examples?.[d] ?? []) as unknown[]).filter((x) => !!x && typeof x === "object" && "main" in (x as object)) as Saved[];
  const savedOf = (d: Id): Saved[] | null => {
    const v = doc().examples?.[d];
    const xs = v?.length && typeof v[0] === "object" ? (v as Saved[]).filter((x) => Array.isArray(x.inputs)) : [];
    return xs.length ? xs : null;
  };
  const exampleTexts = (d: Id): string[] | undefined => { const v = doc().examples?.[d] as unknown[] | undefined; return savedOf(d)?.[0].inputs ?? (v?.every((x) => typeof x === "string") ? v as string[] : undefined); };
  function portText(info: T.Info, p: Id): string {
    const i = portsOfDef(ui.def).indexOf(p);
    // One saved empty is still what main passes: setPortText leaves those
    // only main can give so.
    return exampleTexts(ui.def)?.[i] || seeded(info, ui.def)?.[i] || (p === "out" && returnsBool(info, ui.def) ? "true" : "");
  }

  // The definition's saved values with this port's text in place.
  function withPortText(info: T.Info, p: Id, text: string): string[] | Saved[] {
    const ports = portsOfDef(ui.def);
    // The other inputs keep what they show, main's values among them (I9009).
    const cur = ports.map((q, i) => (q === p ? text : q === "out" ? exampleTexts(ui.def)?.[i] ?? "" : portText(info, q))).map((t) => (t === PASSED ? "" : t));
    while (cur.length && cur.at(-1) === "") cur.pop();
    // With answers accepted, new inputs go first, and the accepted ones stay.
    // A result given goes after them, as where none is accepted (I4026).
    const saved = savedOf(ui.def), inputs = cur;
    const kept = mains(ui.def);
    return !saved ? (kept.length ? [{ inputs }, ...kept] : cur) : [...(saved[0].answer === undefined ? [{ inputs }, ...saved.slice(1)] : [{ inputs }, ...saved]), ...kept];
  }

  function setPortText(info: T.Info, p: Id, text: string) {
    const next = withPortText(info, p, text);
    ui.touched = [];
    // One that says true or false and opened on main's values goes on saying
    // it: without a choice kept, values of its own would have it solve.
    const known = knownPorts(info), solves = returnsBool(info, ui.def) && !doc().layout.known[ui.def] && !doc().examples?.[ui.def] && !known.includes("out");
    commit({ examples: { ...(doc().examples ?? {}), [ui.def]: next }, ...(solves ? { layout: { ...doc().layout, known: { ...doc().layout.known, [ui.def]: known } } } : {}) }, ["examples.json", ...(solves ? ["layout.json"] : [])], "Ran it again with that value. Values live in examples.json, never in the code.");
  }

  // Keeps this answer for these inputs (TESTS-IN-THE-LANGUAGE.md §3): from
  // now on ters test checks that the definition still gives it.
  function acceptAnswer(inputs: string[], answer: string) {
    const same = (e: Saved) => e.inputs.length === inputs.length && e.inputs.every((x, i) => x === inputs[i]);
    const others = (savedOf(ui.def) ?? []).filter((e) => !same(e));
    commit({ examples: { ...(doc().examples ?? {}), [ui.def]: [{ inputs, answer }, ...others, ...mains(ui.def)] } }, ["examples.json"],
      `Accepted ${answer} for these inputs. The program's tests check it from now on (ters test, on the command line).`);
  }

  // The result a run forwards just gave, to give back: written in full, not
  // rounded as Run shows it, so the inputs that made it are an answer (I4026).
  // One that doesn't read back as itself (a function, a page) isn't given.
  function resultGiven(info: T.Info, known: Id[]): string | null {
    const ports = portsOfDef(ui.def);
    if (returnsBool(info, ui.def) || known.includes("out") || known.length !== ports.length - 1) return null;
    const tr = traced(info);
    if (tr?.result === undefined || tr.error) return null;
    const exact = (v: Value) => argText(v, doc().code, pres().names, true), plain = (tr.result as unknown) instanceof ShownText ? (tr.result as unknown as ShownText).exact : exact(tr.result);
    if (plain === null) return null;
    const as = (text: string) => { const r = readPort(info, "out", text); return "value" in r && exact(r.value) === plain; };
    const t = resultText(tr, info);
    return [...(t.whole ? [] : [t.start]), plain].find(as) ?? null;
  }

  function setKnown(info: T.Info, port: Id, on: boolean) {
    const cur = knownPorts(info);
    const next = on ? [...cur, port] : cur.filter((p) => p !== port);
    const name = port === "out" ? "the result" : new Namer(doc().code, pres(), ui.def).name(port);
    const given = on && port === "out" ? resultGiven(info, cur) : null;
    commit({ ...(given === null ? {} : { examples: { ...(doc().examples ?? {}), [ui.def]: withPortText(info, "out", given) } }), layout: { ...doc().layout, known: { ...doc().layout.known, [ui.def]: next } } }, [...(given === null ? [] : ["examples.json"]), "layout.json"],
      `${on ? "Gave" : "Asked for"} ${name}${given === null ? "" : " Run showed, in full"}. Same code, same hash, another direction.`);
  }

  // `unsearched`: the known ports whose values a search can't take.
  // `unread`: a value given that doesn't read, so nothing ran.
  interface Backwards extends Found { stopped?: boolean; unsearched?: Id[]; unread?: boolean; plan?: { status: string; needMore: number; steps: Step[] } }

  // A run's result as text, once a run: its start where it's longer than
  // the panel shows, and then the whole when it's asked for (I9005: a tank
  // of 32,768 grains took 3 s to write, at each of a draw's two asks).
  const START = 4000;
  const results = new WeakMap<Trace, { names: Names; start: string; whole?: () => string }>();
  function resultText(tr: Trace, info: T.Info) {
    const names = pres().names, had = results.get(tr);
    if (had && had.names === names) return had;
    const show = shower(doc().code, info, names), room = { left: START }, v = tr.result!, text = show(v, false, room);
    let all: string | undefined;
    const got = room.left > 0 ? { names, start: text } : { names, start: text.slice(0, START), whole: () => (all ??= show(v)) };
    results.set(tr, got);
    return got;
  }

  const backwardsCache = new Map<string, Backwards>();
  // The page's own share of opening a definition stays near 300 ms (QA9
  // M1): this short look and the values on the wires (TRACE_MS) split it.
  const BACK_MS = 100;
  // Each version of the code by a number of its own, not a hash of it: a
  // hash was ~100 ms on the ray marcher and ~150 ms on fall per edit (3.7
  // s of editing's swapAndUndo, T14). Undo gives back the version itself,
  // so its search is still kept.
  const codeIds = new WeakMap<Code, string>();
  let codeCount = 0;
  function codeHash(): string {
    let h = codeIds.get(doc().code);
    if (h === undefined) codeIds.set(doc().code, (h = String(++codeCount)));
    return h;
  }
  // `look`: the short look on the page first. Without it the worker does
  // the whole search: a run with every input known is the function run
  // forwards inside the search, which the step limit can't cut (opening
  // the ray marcher held the page 1.5 s for it).
  function runBackwards(info: T.Info, known: Id[], look = true): Backwards {
    const key = JSON.stringify([codeHash(), ui.def, known, known.map((k) => portText(info, k))]);
    const hit = backwardsCache.get(key);
    if (hit && !(hit.cut && searchingKey !== key)) return hit;
    const out: Backwards = { answers: [], more: false };
    // A port's value is written the way values print: 3, "text", [1, 2], true.
    const read = known.map((k) => [k, readPort(info, k, portText(info, k))] as const);
    const bad = read.find(([, r]) => "error" in r);
    if (bad) {
      const who = bad[0] === "out" ? "The result" : new Namer(doc().code, pres(), ui.def).name(bad[0]);
      // "fast" for a number reads as a case name nobody declared; say what fits.
      const t = bad[0] !== "out" ? info.typeOf.get(bad[0]) : undefined;
      const z = t ? info.subst.zonk(t) : null;
      const number = z?.t === "con" && z.id === NUMBER;
      return { answers: [], more: false, unread: true, error: number ? `${who} needs a Float64, like 3 or 2.5.` : `${who}: ${(bad[1] as { error: string }).error}.` };
    }
    const values = Object.fromEntries(read.map(([k, r]) => [k, (r as { value: Value }).value]));
    // A function main passed in (PASSED) runs only forwards: the search's
    // equations can't take it in. So does a value kept in main's worker.
    const unsearched = known.filter((k) => typeof values[k] === "function" || isHeld(values[k]));
    if (unsearched.length) return { answers: [], more: false, unsearched };
    // When it reads as equations, the solver's plan for this direction is
    // the program it derives, shown as text.
    try {
      const { rel, predicate } = relationFor(doc().code, ui.def);
      const given = known.filter((k) => !(predicate && k === "out"));
      if (!predicate || (known.includes("out") && values.out && (values.out as { tag?: string }).tag === TRUE)) {
        const a = analyze(rel as never, given) as unknown as { status: string; needMore: number; steps: Step[] };
        out.plan = a;
      }
    } catch {}
    // A short look on the page, so the first answer shows at once; what
    // that cuts short, the worker searches to the end (BACKLOG E127).
    const until = Date.now() + BACK_MS;
    // Before the library's bodies are typed (I193g), the search's first
    // run would type them, about 2 s, before its short look's time
    // starts: on the page's first draw it was most of a 3.5 s task. The
    // worker searches then, and the page draws now.
    if (look && info.layer && !bodiesTyped(info.layer)) look = false;
    if (look) Object.assign(out, searchBackwards(doc().code, ui.def, values, pres().names, () => Date.now() > until, info));
    else out.cut = true;
    // One inside a record shows only once the search meets it (I9100).
    if (out.outside) out.unsearched = known.filter((k) => holdsOutside(values[k]));
    if (out.cut && !searchOn(key, values, out.plan)) { out.cut = false; out.stopped = true; }
    backwardsCache.set(key, out);
    return out;
  }

  // The whole search, in a worker: one at a time, and its answers replace
  // the short look's when it ends, or after a minute.
  // Its worker is kept for the next search (I9004): a new one takes about
  // 2.5 s to read the library, whatever it then searches. One still
  // searching can't be asked anything else, so Stop or a new search ends it.
  let searching: Worker | null = null, searchingKey = "", idle: Worker | null = null, resting: ReturnType<typeof setTimeout> | undefined;
  // Values that can't cross (a function inside one, I319) keep the short
  // look's answers, stopped there, instead of failing the whole draw.
  function searchOn(key: string, values: Record<string, unknown>, plan: Backwards["plan"]): boolean {
    const sent = sendable(values);
    if (!sent) return false;
    searching?.terminate();
    searchingKey = key;
    const w = (searching = idle ?? newWorker());
    idle = null;
    clearTimeout(resting);
    // The graph shows the inputs the first answer solved for on its wires
    // (traceInputs): while they're the same, only the side column is drawn
    // again (E319k).
    const first = (b?: Found) => JSON.stringify(Object.entries(b?.answers[0]?.values ?? {}).filter(([p]) => p !== "out" && !(p in values)));
    const done = (r: Found, broke = false) => {
      if (broke) w.terminate();
      if (searching !== w) return;
      searching = null;
      if (!broke) { idle = w; resting = setTimeout(() => { idle?.terminate(); idle = null; }, 60_000); }
      searchingKey = "";
      const same = first(backwardsCache.get(key)) === first(r);
      backwardsCache.set(key, { ...r, cut: false, stopped: r.cut, plan });
      (same ? renderSide : render)();
    };
    w.onmessage = (e: MessageEvent<Found>) => done(e.data);
    w.onerror = (e) => { e.preventDefault(); done({ answers: backwardsCache.get(key)?.answers ?? [], more: false, error: e.message || "the search failed" }, true); };
    // Sent after the draw: the code's copy for the worker is 30 ms of a
    // large program's (E319k). Code that can't be sent stops the search
    // where the short look got.
    const code = doc().code, names = pres().names, def = ui.def;
    setTimeout(() => {
      if (searching !== w) return;
      try {
        const ask: BackAsk = { backwards: true, code: sendCode(code), names, pins: host.pins(), def, values: sent };
        w.postMessage(ask);
      } catch {
        const had = backwardsCache.get(key);
        done({ answers: had?.answers ?? [], more: had?.more ?? false, cut: true });
      }
    }, 0);
    return true;
  }

  // Stop keeps the answers found so far.
  function stopSearch() {
    const hit = backwardsCache.get(searchingKey);
    searching?.terminate();
    searching = null;
    if (hit) backwardsCache.set(searchingKey, { ...hit, cut: false, stopped: true });
    searchingKey = "";
    render();
  }

  const NUMERIC = /^-?\d+(\.\d+)?(e[-+]?\d+)?$/;
  // What the editor can't do here, not what's wrong with the program: run
  // backwards through the world or a cell, or run what might not finish
  // (I50). Said as a hint, not an error.
  const LIMIT = /only runs forward|might not finish/;
  function backwardsPanel(namer: Namer, info: T.Info): HTMLElement {
    const box = h("div", { class: "run" });
    const ports = portsOfDef(ui.def);
    const known = knownPorts(info);
    const pred = returnsBool(info, ui.def);
    // An input reads as it's named: the text's subscripts tell it from a
    // value of the same name inside, which Run doesn't list (I72).
    const plain = (p: Id) => pres().names[p] ?? namer.name(p);
    const portName = (p: Id) => ports.some((q) => q !== p && q !== "out" && plain(q) === plain(p)) ? namer.name(p) : plain(p);
    const missing = known.filter((k) => !portText(info, k).trim());
    // Every input given: a run forwards has the answer the search can miss
    // (relate's limits, I39), so a plain function shows its result (I75).
    // One that can't choose has no other answer, so it isn't searched at
    // all: the search's setup (types, modes) took half a second on the page
    // for Spacetime's helpers (I101).
    const forwards = ports.every((p) => p === "out" || known.includes(p)) && !known.includes("out");
    let whole: (() => string) | undefined;
    const forward = (): Backwards | null => {
      const tr = forwards && !missing.length ? traced(info) : null;
      if (tr?.result === undefined || tr.error) return null;
      const t = resultText(tr, info);
      whole = t.whole;
      return { answers: [{ values: { out: t.start }, free: [], held: [], residual: [] }], more: false };
    };
    const dt = info.typeOf.get(ui.def), dz = dt ? info.subst.zonk(dt) : null;
    // An open row chooses only through a function it's given.
    const chooses = dz?.t !== "fn" || dz.eff.effs.includes(CHOICE) || (dz.eff.tail !== null && dz.params.some((p) => info.subst.zonk(p).t === "fn"));
    // One that reads cells or performs effects of its own isn't searched
    // either: the search can't run them, and failing it read as a fault (I102).
    const acts = forwards && dz?.t === "fn" ? dz.eff.effs.filter((e) => e !== CHOICE && e !== DIVERGE) : [];
    const handles = handledForArgs(dz);
    // One that may abort runs forwards, to its result or its reason; a
    // search can't go through the abort (I4067).
    const aborts = acts.includes(ABORT) && acts.splice(acts.indexOf(ABORT), 1).length > 0;
    let r: Backwards = (!chooses && forward()) || (missing.length || acts.length || handles.length || aborts ? { answers: [], more: false, ...(aborts ? { unsearched: [] } : {}) } : runBackwards(info, known, !forwards));
    // The search's own trouble (more steps than it takes, an array it can't
    // give back) isn't the run's: the result it gave is shown, or the line
    // under the panel says why there is none (I4023).
    if (forwards && !missing.length && !r.answers.length && !r.unread) {
      const f = forward();
      if (f) r = { ...r, answers: f.answers, error: undefined };
      else if (r.error && traced(info)) r = { ...r, error: undefined, unsearched: [] };
    }
    // What the search can't do is said as that, not in its own words (I9100).
    if (!forwards && (r.outside || r.deep)) r = { ...r, error: undefined, spent: r.answers.length > 0 };
    const units = declaresUnits(doc().code) ? (() => { try { return unitInfer(doc().code, ui.def); } catch { return null; } })() : null;
    const unitOf = (p: Id) => { const u = p === "out" ? null : units?.unit(p); return u && Object.keys(u).length ? ` ${formatUnit(u)}` : ""; };
    if (pixelSeed(ui.def) && !doc().examples?.[ui.def]) box.append(h("p", { class: "hint", title: "The picture above is this function at every pixel. Here it runs at one of them: change x, y or time to look at another." }, "One pixel of the picture"));
    box.append(head(pred ? "Solve" : "Run backwards", { tip: pred
      ? "A function that says true or false. Tick the ports you know and it solves for the rest, keeping it true."
      : "Tick the ports you know, the result included, and it works out the others." }));
    // Only a whole number is rounded: a value that merely starts with a digit
    // (a constructor's hash, say) isn't one, and read as one it was NaN (I32).
    // A Fixed reads as the number it stands for, as on the wires.
    const fixedAt = new RegExp(`\\b${(pres().names[FIXED_V] ?? "fixed").replace(/\W/g, "\\$&")}\\((-?\\d+)\\)`, "g");
    const nice = (v: string) => (NUMERIC.test(v) ? fmt(Number(v)) : v.replace(/^std\.bool\./, "").replace(fixedAt, (_, n: string) => fmt(Number(n) / 2 ** 32)));
    // What an answer leaves open: every value fits (the angle of the
    // origin), some do and the rest of the answer limits which, or it is
    // the same as an input before it.
    const open = (a: Found["answers"][number], p: string): [text: string, tip: string] | undefined => {
      if (!a.free.includes(p) || !/^_\d+$/.test(a.values[p])) return undefined;
      const same = ports.slice(0, ports.indexOf(p)).find((q) => a.values[q] === a.values[p]);
      if (same) return [`= ${portName(same)}`, `The same value as ${portName(same)}`];
      return a.held.includes(p) ? ["some", "Some values fit: Left over says which"] : ["any", "Any value fits here"];
    };
    for (const p of ports) {
      const on = known.includes(p);
      const id = `f-port-${p}`;
      const label = p === "out" ? (pred ? "holds" : "result") : portName(p);
      // Each named on its own: a label names only its first control, so
      // the value box beside the tick had no name (E231e).
      const cb = h("input", { type: "checkbox", checked: on, "aria-label": `${label} is known`, title: on ? "Known: you give it. Untick to solve for it." : "Solved for. Tick to give it instead." }) as HTMLInputElement;
      cb.addEventListener("change", () => setKnown(info, p, cb.checked));
      const shown = r.answers[0]?.values[p];
      const left = r.answers[0] && open(r.answers[0], p);
      // An Html is drawn below as the page draws it, not printed (I256).
      const part = p === "out" && !on && shown !== undefined && forwards && givesHtml(info, ui.def) ? ((r) => ((r as unknown) instanceof ShownText ? undefined : r))(traced(info)?.result) : undefined;
      const input = on
        ? h("input", { id, type: "text", value: portText(info, p), autocomplete: "off", spellcheck: "false", "aria-label": `${label}, the value given` }) as HTMLInputElement
        : h("output", { class: shown === undefined ? "none" : "", title: left?.[1] ?? "" }, shown === undefined ? "?" : left ? left[0] : part !== undefined ? "an Html, drawn below" : nice(shown));
      if (on) (input as HTMLInputElement).addEventListener("change", () => setPortText(info, p, (input as HTMLInputElement).value));
      // A multivector result says what it is (L43d).
      const kind = p === "out" && !on && shown !== undefined && forwards ? (() => { const tr = traced(info); return tr?.result !== undefined ? kindOf(info, tr.result) : null; })() : null;
      box.append(h("label", { class: `port-row${on ? " known" : ""}` }, cb, h("span", { class: "pname" }, label), input, h("span", { class: "unit" }, unitOf(p), kind ? ` ${kind}` : "")));
      if (!on && shown !== undefined && !left && part === undefined) longValue(input, nice(shown), `${ui.def}\u0000${p}`, box, p === "out" && whole ? () => nice(whole!()) : undefined);
      if (part !== undefined) box.append(htmlPart(part, namer.name(ui.def)));
    }
    if (missing.length) box.append(h("p", { class: "status-line" }, `Give ${missing.map((k) => k === "out" ? "the result" : portName(k)).join(", ")} a value, or untick ${missing.length === 1 ? "it" : "them"} to solve for ${missing.length === 1 ? "it" : "them"}.`));
    else if (r.error) box.append(LIMIT.test(r.error) ? h("p", { class: "hint" }, `Doesn't run backwards · ${r.error}`) : h("p", { class: "status-line bad", "data-unread": r.unread ? "" : undefined }, r.error));
    else if (r.cut) box.append(h("p", { class: "status-line" }, r.answers.length ? "Looking for more… " : "Searching… ",
      h("button", { class: "btn", type: "button", "data-act": "stop-search", title: "Keep what it has found so far" }, "Stop")));
    else if (r.deep && !r.answers.length) box.append(h("p", { class: "hint", title: "The search goes deeper than it can here" }, "Not solved here · too deep for the search"));
    else if (r.spent) box.append(h("p", { class: "status-line", title: r.outside || r.deep ? "The search can't look further here" : "It took as many steps as a search may: this direction may go on forever" }, "Stopped looking for more"));
    else if (r.stopped) box.append(h("p", { class: "status-line", title: r.answers.length ? "Run again to look further" : ports.length - known.length > 1 ? "Give it more known ports" : "This direction may go on forever" }, r.answers.length ? "Stopped looking for more" : "Stopped looking · no answer yet"));
    else if (r.plan && r.plan.status !== "solved") box.append(h("p", { class: "status-line warn", title: "Or it is a whole family of answers" }, `Not enough known · give ${r.plan.needMore} more port${r.plan.needMore === 1 ? "" : "s"}`));
    else if (!r.answers.length && aborts && traced(info)?.error?.aborted) box.append(h("p", { class: "status-line", "data-aborts": "", title: "It gives no result here: what calls it ends too, or handles the abort" }, `Aborts · ${traced(info)!.error!.message}`));
    // Every input given and none found: the search missed the one answer a
    // run forwards gives (relate's limits, I39), not a contradiction.
    else if (!r.answers.length && handles.length) box.append(h("p", { class: "hint", title: "It has values only where something calls it with a function: Run main to see it at work" }, `Handler of ${handles.map((e) => pres().names[e] ?? e).join(", ")} · no values alone`));
    else if (!r.answers.length && acts.length) box.append(h("p", { class: "hint", title: "A search can't perform effects" }, `Uses ${acts.map((e) => pres().names[e] ?? e).join(", ")} · not solved here`));
    // Nothing was searched (I9097), or the run forwards may still answer:
    // the line under the panel says how that went.
    else if (!r.answers.length && r.unsearched && !forwards) box.append(h("p", { class: "hint", title: "A search can't take a function, or a value only main can give" }, `Not solved here · input${r.unsearched.length === 1 ? "" : "s"} ${r.unsearched.map(portName).join(", ")} can't be searched`));
    else if (!r.answers.length && forwards && (r.unsearched || working(info))) { /* said below */ }
    else if (!r.answers.length) box.append(forwards
      ? h("p", { class: "status-line warn", title: "It works the function out as equations and can miss one a run forwards gives" }, "Search found no result")
      : h("p", { class: "status-line bad", title: "The known values contradict each other, or would need a complex number" }, "No answer"));
    if (r.answers.length > 1 || r.more) {
      const wanted = ports.filter((p) => !known.includes(p));
      const alt = r.answers.slice(1).map((a) => wanted.map((p) => `${p === "out" ? "result" : portName(p)} ${open(a, p)?.[0] ?? nice(a.values[p])}`).join(", "));
      box.append(h("details", { class: "alts" }, h("summary", {}, `${r.answers.length - 1}${r.more ? "+" : ""} other answer${r.answers.length > 2 || r.more ? "s" : ""} (other branches)${r.cut ? " so far" : ""}`),
        h("ul", {}, ...alt.map((a) => h("li", {}, a)))));
    }
    // An answer run forwards can be accepted, and one accepted is checked
    // against what it gives now: a tick, or both side by side (T7d).
    // Not an Html: its views print as <function>, so any two would match.
    // Nor one for an input only main can give: the tests couldn't give it.
    const got = forwards && !missing.length && !givesHtml(info, ui.def) && !ports.some((p) => p !== "out" && portText(info, p) === PASSED) ? forward()?.answers[0]?.values.out : undefined;
    if (got !== undefined) {
      const inputs = ports.filter((p) => p !== "out").map((p) => portText(info, p));
      const acc = (savedOf(ui.def) ?? []).find((e) => e.answer !== undefined && e.inputs.length === inputs.length && e.inputs.every((x, i) => x === inputs[i]));
      const accept = (label: string) => {
        const b = h("button", { class: "btn", type: "button", title: "Keep this answer for these inputs: the program's tests check it from now on (ters test, on the command line)" }, label);
        b.addEventListener("click", () => acceptAnswer(inputs, whole?.() ?? got));
        return b;
      };
      // A long one is written in full only where its start is the same.
      const same = !!acc && (whole ? acc.answer!.startsWith(got) && acc.answer === whole() : acc.answer === got);
      if (same) box.append(h("p", { class: "status-line accepted" }, "✓ Accepted"));
      else if (acc) box.append(h("p", { class: "status-line warn" }, `Accepted: ${nice(acc.answer!)}. Now: ${nice(got)}${whole ? "…" : ""}. `, accept("Accept the new answer")));
      else box.append(h("div", { class: "acts" }, accept("Accept answer")));
    }
    const residual = r.answers[0]?.residual ?? [];
    // Each as the program would write it; past a few, the rest on hovering.
    const most = 4, all = residual.map(nice).join("; ");
    if (residual.length) box.append(h("p", { class: "hint", title: residual.length > most ? all : "What must still hold" }, `Left over: ${residual.length > most ? `${residual.slice(0, most).map(nice).join("; ")}; ${residual.length - most} more` : all}`));
    if (r.plan?.status === "solved") box.append(h("details", { class: "alts" }, h("summary", {}, "Derived program"),
      h("pre", { class: "text" }, programText(namer, r.plan.steps))));
    return box;
  }

  return { LIMIT, backwardsPanel, knownPorts, portText, runBackwards, stopSearch };
}

// A long value (2,000 birds' records) is a box a few lines tall, its start
// shown, with Show all and Copy under it; shown all, it scrolls. The one a
// person opened stays open across runs.
const LONG = 400, opened = new Set<string>();
// `whole`: where `text` is only its start, how to write all of it.
function longValue(out: HTMLElement, text: string, key: string, box: HTMLElement, whole?: () => string) {
  if (text.length <= LONG && !text.includes("\n")) return;
  const all = () => opened.has(key);
  const fill = () => {
    out.classList.toggle("long", !all());
    out.classList.toggle("all", all());
    // Shut, only the start is put in: the whole of a long one is slow to lay out.
    out.textContent = all() ? whole?.() ?? text : text.slice(0, 2000);
    toggle.textContent = all() ? "Show less" : "Show all";
  };
  const toggle = h("button", { class: "btn mini", type: "button", title: `${whole ? "Over " : ""}${text.length.toLocaleString("en")} characters` }) as HTMLButtonElement;
  toggle.addEventListener("click", () => { if (all()) opened.delete(key); else opened.add(key); fill(); });
  const copy = h("button", { class: "btn mini", type: "button", title: "Copy the whole value" }, "Copy") as HTMLButtonElement;
  copy.addEventListener("click", () => {
    void window.navigator.clipboard?.writeText(whole?.() ?? text).then(() => { copy.textContent = "Copied"; setTimeout(() => { copy.textContent = "Copy"; }, 1200); }, () => { copy.textContent = "Couldn't copy"; });
  });
  fill();
  box.append(h("div", { class: "port-more" }, toggle, copy));
}
