// What the editor runs in and shows about a run of main, split out of
// main.ts (E228b, E228g): the runtimes the build puts in the page (the
// worker that runs main, the page and sound runtimes), the views of how a
// run ended, a value as Run shows it, and a test's results.
import type { LogEntry } from "../ters/src/lang/worldlog.ts";
import type { Code, Id } from "../ters/src/model.ts";
import type { Namer } from "../ters/src/render/namer.ts";
import type { Profile, Stuck } from "./runWorker.ts";
import { h } from "./dom.ts";
import type { Names } from "../ters/src/presentation.ts";
import { startOf } from "./shown.ts";
import { fromList, showValue, type Room, type Value } from "../ters/src/lang/run.ts";
import { MAP_V, SET_V } from "../ters/src/lang/std.ts";
import type { TestResult } from "../ters/src/lang/tests.ts";
import type { Pins } from "../ters/src/lang/signatures.ts";
import { testInWorker, type Testing } from "./testAsk.ts";
import type * as T from "./typed.ts";
import type { Doc } from "./main.ts";
import type { Runtime } from "../ters/src/lang/page.ts";

declare const CORE_PAGE_RUNTIME: string; // cli/web.ts corePageRuntime, put in by a test's build
declare const CORE_WORKLET_RUNTIME: string; // cli/web.ts coreWorkletRuntime: a page with sound plays (AUDIO.md)
declare const CORE_PAGE_PLAIN_RUNTIME: string; // the same two without the solver (corePageRuntime(true))
declare const CORE_WORKLET_PLAIN_RUNTIME: string;
declare const RUN_WORKER: string; // editor/runWorker.ts bundled, put in by editor/build.ts
// esbuild's define writes the text at every use, so each runtime is used
// once, here (E204): three uses of the worker carried its 3 MB three times.
// (Its blob's address kept on the function, which is there before any
// line of this file runs.)
// The site's build gives the worker the library the page read
// (build.ts, E281): its script reads `self.labLibrary`. Over http the
// worker reads the library's file itself, from the browser's cache; from
// file://, where it can't, it's given the page's text, which costs the
// editor's thread about 0.1 s to put in (E281b). That file also leaves the
// text it parsed, which only the page hands on: 18 MB in every worker (I4074).
export function newWorker(): Worker {
  const f = newWorker as { url?: string };
  if (!f.url) {
    f.url = URL.createObjectURL(new Blob([...libraryFor(), runtimeText("lab-run-worker") || RUN_WORKER], { type: "text/javascript" }));
    // The library's text was kept for this alone: 18 MB of the tab's memory (L431).
    delete (globalThis as { labLibraryText?: string }).labLibraryText;
  }
  return new Worker(f.url);
}
// A worker kept for what is asked of it next, and ended once nothing has been
// for a while: each holds the library and what it worked out before, 80 MB at
// least. Made anew after `most` asks, as what it keeps grows with each.
export function keptWorker(start: () => Worker, idleMs = 60_000, most = Infinity) {
  let w: Worker | null = null, asks = 0, resting: ReturnType<typeof setTimeout> | undefined;
  const end = () => { clearTimeout(resting); w?.terminate(); w = null; asks = 0; };
  return {
    // For one ask; call `rest` once it has answered and nothing waits.
    take(): Worker { clearTimeout(resting); if (asks >= most) end(); asks++; return (w ??= start()); },
    rest() { clearTimeout(resting); if (w) resting = setTimeout(end, idleMs); },
    end,
  };
}
function libraryFor(): string[] {
  const src = typeof document === "object" ? document.querySelector<HTMLScriptElement>('script[src^="library."]')?.src : undefined;
  if (src && /^https?:/.test(src)) return [`importScripts(${JSON.stringify(src)});delete self.labLibraryText;\n`];
  const lib = (globalThis as { labLibraryText?: string }).labLibraryText;
  return lib ? ["self.labLibrary=JSON.parse(", JSON.stringify(lib), ");\n"] : [];
}
// The site's page keeps them as text elements instead (build.ts, E204), so
// the script it parses before the first drawing is 8 MB shorter. The two
// with the solver are files of their own (E280): their element names the
// file (`data-src`), and its text is here once `loadRuntime` read it.
// Kept as UTF-8: as a string one was 19 MB of the tab's memory (L431), and
// it's only read when a page is made.
const loaded = new Map<string, Uint8Array>();
function runtimeText(id: string) {
  const own = document.getElementById(id)?.textContent, read = loaded.get(id);
  return own || (read ? new TextDecoder().decode(read) : "");
}
const runtimeHere = (id: string) => loaded.has(id) || !!document.getElementById(id)?.textContent;
const runtimeSrc = (id: string) => (typeof document === "object" && document.getElementById(id)?.getAttribute("data-src")) || null;
const loading = new Map<string, Promise<void>>();
// A script tag, not a fetch, so a page opened from file:// reads it too.
function loadRuntime(id: string): Promise<void> {
  const src = runtimeSrc(id);
  if (!src || runtimeHere(id)) return Promise.resolve();
  let p = loading.get(id);
  if (!p) loading.set(id, (p = new Promise<void>((done, failed) => {
    (globalThis as { labRuntime?: (id: string, text: string) => void }).labRuntime ??= (k, t) => { loaded.set(k, new TextEncoder().encode(t)); };
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => { s.remove(); if (loaded.has(id)) done(); else failed(new Error(`${src} gave no runtime`)); };
    s.onerror = () => { s.remove(); loading.delete(id); failed(new Error(`${src} couldn't be read`)); };
    document.head.appendChild(s);
  })));
  return p;
}
// The runtimes with the solver, read: for a page, a sound, or both.
export const loadSolving = (which: "page" | "worklet" | "both" = "both"): Promise<void> =>
  Promise.all([which !== "worklet" && loadRuntime("lab-core-page-runtime"), which !== "page" && loadRuntime("lab-core-worklet-runtime")]).then(() => undefined);
// Whether a page that solves can be given its runtime now.
export const solvingHere = (which: "page" | "worklet") => !runtimeSrc(`lab-core-${which}-runtime`) || runtimeHere(`lab-core-${which}-runtime`);
// The core IR's page and audio runtimes (cli/web.ts corePageRuntime,
// coreWorkletRuntime, E244); "" means none here.
export function corePageRuntimeText() { return runtimeText("lab-core-page-runtime") || CORE_PAGE_RUNTIME; }
export function coreWorkletRuntimeText() { return runtimeText("lab-core-worklet-runtime") || CORE_WORKLET_RUNTIME; }
// Whether this editor compiles pages at all: a test's build has none.
export const hasCoreRuntime = () => !!(runtimeSrc("lab-core-page-runtime") || corePageRuntimeText());
// Each with its build without the solver beside it (page.ts Runtime): a
// page that solves nothing is given that one, 160 KB, not 750. Before the
// one with the solver is read, its place is "": who gives a page that
// solves waits for `loadSolving` first.
export function corePageRuntimes(): Runtime { return both(corePageRuntimeText(), runtimeText("lab-core-page-plain-runtime") || CORE_PAGE_PLAIN_RUNTIME, "page"); }
export function coreWorkletRuntimes(): Runtime { return both(coreWorkletRuntimeText(), runtimeText("lab-core-worklet-plain-runtime") || CORE_WORKLET_PLAIN_RUNTIME, "worklet"); }
const both = (solving: string, plain: string, which: "page" | "worklet"): Runtime => (plain && (solving || !solvingHere(which)) ? { solving, plain } : solving);

// Where a read of a text run backwards stopped (L70c): its line, marked
// at the place, and what was looked for there.
export function stuckView(st: Stuck): HTMLElement {
  const start = st.text.lastIndexOf("\n", st.at - 1) + 1, end0 = st.text.indexOf("\n", st.at);
  const end = end0 < 0 ? st.text.length : end0;
  const from = Math.max(start, st.at - 40), to = Math.min(end, st.at + 40);
  const before = st.text.slice(from, st.at), here = st.text.slice(st.at, st.at + 1), after = st.text.slice(st.at + 1, to);
  const many = st.times > 1 ? ` ${st.times} texts couldn't be read back; this is the last.` : "";
  return h("div", { class: "stuck" },
    h("p", { class: "hint" }, `Reading the text back found nothing.${many} It stops at the mark${st.expected.length ? `, where it looked for ${st.expected.join(" or ")}` : ""}.`),
    h("pre", { class: "text out stuck-at", title: st.said }, from > start ? "…" : "", before,
      h("mark", { class: "stuck-mark", title: "Where the reading stopped" }, here && here !== "\n" ? here : "⏎"), after, to < end ? "…" : ""));
}
// Where the finished run spent its time (E233): the program's own
// definitions (those in `code`), most time first, each a link to open it (`pick`). The time is
// sampled (runWorker.ts), so small shares are rough; calls are exact.
export function profileView(namer: Namer, profile: Profile, code: Code, pick: (id: Id, label: string) => HTMLElement): HTMLElement {
  const total = profile.reduce((t, p) => t + p.ms, 0);
  const rows = profile.filter((p) => code.nodes[p.def]).slice(0, 8);
  const share = (ms: number) => (total ? `${Math.round((100 * ms) / total)}%` : "");
  return h("details", { class: "profile" },
    h("summary", {}, `Where the run went: ${rows.length} of ${profile.length} definition${profile.length === 1 ? "" : "s"}`),
    h("table", { class: "profile-t" },
      h("tr", {}, h("th", { scope: "col" }, "definition"), h("th", { scope: "col" }, "calls"), h("th", { scope: "col", title: "About how much of the run's time was spent in it, itself (not in what it calls), sampled" }, "time")),
      ...rows.map((p) => h("tr", {}, h("td", {}, pick(p.def, namer.name(p.def))), h("td", {}, p.calls.toLocaleString("en")), h("td", {}, total ? `${share(p.ms)} · ${p.ms} ms` : "")))));
}

// What the world answered the run, in order (L186's log, E232a): each
// read line, file, random number, time or fetch, and what came back. A
// run is these answers and the program: given them again, it does the
// same.
const OPS: Record<string, string> = { input: "read input", readLine: "read line", readFile: "read file", fileExists: "file exists", listFolder: "list folder", readBytes: "read bytes", random: "random", now: "now", locale: "locale", timeZone: "time zone", fetchText: "fetch text", fetchArrived: "fetch arrived", sendRequest: "send" };
// Each answer can be stepped to (E232c): Run again given only the answers
// up to it, paused there, shows what the program had printed by then; the
// one it's paused at is marked, with a step on and a step back beside it.
export function answersView(all: LogEntry[], replayed = false, paused?: number): HTMLElement {
  const log = all.filter((e) => !e.write);
  const short = (v: unknown) => { const t = v === undefined ? "" : v instanceof Uint8Array ? `${v.length} bytes` : JSON.stringify(v); return t.length > 80 ? `${t.slice(0, 77)}…` : t; };
  return h("details", { class: "profile answers" },
    h("summary", {}, `What the world answered: ${log.length} answer${log.length === 1 ? "" : "s"}`),
    h("ol", { class: "answers-l" }, ...log.slice(0, 200).map((e, i) => h("li", { class: paused === i + 1 ? "at" : "", ...(paused === i + 1 ? { "aria-current": "step" } : {}) },
      h("code", {}, `${OPS[e.op] ?? e.op}${e.args.length ? ` ${e.args.map(short).join(" ")}` : ""}`), " → ",
      e.threw !== undefined ? h("span", { class: "bad" }, `failed: ${e.threw}`) : h("code", {}, short(e.answer)),
      " ", h("button", { class: "btn mini", type: "button", "data-act": "t-replay-to", "data-at": String(i + 1), title: "Run again given the answers up to this one, and pause before the next" }, "pause after it")))),
    paused !== undefined ? h("p", { class: "acts" },
      paused > 0 ? h("button", { class: "btn mini", type: "button", "data-act": "t-replay-to", "data-at": String(paused - 1) }, "← step back") : null,
      paused < log.length ? h("button", { class: "btn mini", type: "button", "data-act": "t-replay-to", "data-at": String(paused + 1) }, "step on →") : null) : null,
    log.length > 200 ? h("p", { class: "hint" }, `and ${log.length - 200} more`) : null,
    h("p", { class: "acts" }, h("button", { class: "btn mini", type: "button", "data-act": "t-replay", title: "Run main again, given these same answers instead of asking the world: it does the same, or, after an edit, says where it went another way" }, "Run again with these answers"),
      replayed ? h("span", { class: "hint", title: "This run was answered from the log" }, " Replayed") : null));
}

// A value as the Run panel shows it. A map or a set is a table, a row per
// entry in key order, as the blocks draw one written out
// (DATA-STRUCTURES.md); anything else is its text.
export function valueView(v: Value, code: Code, names: Names, show: (x: Value, asNumber?: boolean, room?: Room) => string = (x, n, room) => showValue(x, code, names, n, undefined, room)): HTMLElement {
  const text = (x: Value) => h("code", {}, startOf(show, x, 20000, true));
  const tag = typeof v === "object" && v !== null && "tag" in v ? v.tag : null;
  if ((tag === MAP_V || tag === SET_V) && fromList((v as { fields: Value[] }).fields[0]).length) {
    const rows = fromList((v as { fields: Value[] }).fields[0]).map((e) => (tag === MAP_V ? (e as { fields: Value[] }).fields : [e]));
    return h("table", { class: "vtable" }, ...rows.map((cells) => h("tr", {}, ...cells.map((c) => h("td", {}, text(c))))));
  }
  return text(v);
}

// A test's results, once per version of the code and its saved values,
// from the worker (testAsk.ts, E319b): the editor draws on while it runs.
const lawRuns = new WeakMap<Code, Map<string, TestResult | Testing>>();
export function lawPanel(box: HTMLElement, at: { code: Code; names: Names; pins: Pins; def: Id; examples: NonNullable<Doc["examples"]>; title: string; shipped?: Record<string, unknown>; render(): void }): HTMLElement {
  let m = lawRuns.get(at.code);
  if (!m) lawRuns.set(at.code, (m = new Map()));
  const key = `${at.def}\u0000${JSON.stringify(at.examples[at.def] ?? null)}`, runs = m;
  let r = m.get(key);
  if (!r) {
    const t = testInWorker({ code: at.code, names: at.names, pins: at.pins, defs: [at.def], examples: at.examples as Record<Id, unknown[]>, title: at.title, shipped: at.shipped });
    m.set(key, (r = t));
    void t.done.then((says) => {
      runs.set(key, "results" in says ? says.results[0] ?? { def: at.def, name: "", cases: 0, failures: [] }
        : { def: at.def, name: "", cases: 0, failures: [], error: "errors" in says ? `the program has ${says.errors} type error${says.errors === 1 ? "" : "s"} (${says.first})` : says.error === "stopped" ? "you stopped it" : says.error });
      at.render();
    });
  }
  if ("done" in r) {
    const t = r;
    const stop = h("button", { class: "btn mini", type: "button", title: "Stop the test" }, "Stop");
    stop.addEventListener("click", () => t.stop());
    box.append(h("p", { class: "hint", title: "It performs Check. It runs on its saved inputs, then on small values of each input's type, smallest first, as ters test runs it." }, "Test"), h("p", { class: "status-line" }, "Testing… ", stop));
    return box;
  }
  const cases = `${r.cases} case${r.cases === 1 ? "" : "s"}`;
  box.append(h("p", { class: "hint", title: "It performs Check. It runs on its saved inputs, then on small values of each input's type, smallest first, as ters test runs it." }, "Test"));
  if (r.error) box.append(h("p", { class: "status-line bad" }, `The test stopped: ${r.error}.`));
  else if (!r.failures.length) box.append(h("p", { class: "status-line accepted" }, `✓ Passed · ${cases}`));
  else {
    box.append(h("p", { class: "status-line bad" }, `Failed · ${r.failures.length} of ${cases}, smallest first`));
    box.append(h("ul", { class: "law-failures" }, ...r.failures.slice(0, 5).map((f) => h("li", {}, `${f.inputs.join(", ") || "no inputs"}: ${f.what.join("; ")}`))));
  }
  return box;
}
