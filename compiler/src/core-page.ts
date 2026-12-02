// A page from JavaScript printed from the core IR (C137c9, `ters build-web
// --core`): the evaluator's cells and mount (html.ts) and the browser's
// world (browser.ts), as page-runtime.ts gives compile.ts's pages, with
// the printed functions called as core-js.ts calls them.

import { equal, type Value } from "../../ters/src/lang/run-values.ts";
import { Cells, handOver, mountedWaiting, nodeOf, Pending } from "../../ters/src/lang/cells.ts";
import { browserWorld, carriedFiles, pageStorage, withFiles, type PickedFolder, type Store } from "../../ters/src/lang/browser.ts";
import { mountHtml, type Doc, type Node_ } from "../../ters/src/lang/html.ts";
import type { recordingWorld, soundPlayer } from "../../ters/src/lang/audio-page.ts";
import { branchWorkerOfPage, coreCall, coreRuntime, type HostOps, type TableSpec } from "./core-rt.ts";
import type { Hosts } from "../../ters/src/lang/hosts.ts";
import type { Code } from "../../ters/src/model.ts";
import { budget, heardInto, logged, LogWindow, type LogEntry, type PlacedSnapshot } from "../../ters/src/lang/worldlog.ts";

type Defs = Record<string, (...xs: unknown[]) => unknown>;

// What plays a page's sound (audio-page.ts), given by a page that has one
// (C251c, core-js.ts corePageScript): a page without carries none of it.
let SOUND: { recordingWorld: typeof recordingWorld; soundPlayer: typeof soundPlayer } | undefined;
// The GPU sites of a page's draws (G9c, gpu-draws.ts), for gpu-frame.ts.
export { pageDraws } from "../../ters/src/lang/gpu-frame.ts";
// What renders a frame (frame-render.ts), given by a page that renders one.
export { useRender } from "../../ters/src/lang/html.ts";
export const useSound = (s: NonNullable<typeof SOUND>) => { SOUND = s; };

// `defs` makes the printed functions from the runtime; `main` is the
// page's, by its printed name; `program` names the page's files in
// localStorage (browser.ts); `code`, the program's nodes when a solve
// needs them; `worklet`, a page with sound's audio thread script
// (core-sound.ts), which plays its `listen` nodes (C137d4).
// `hosts`: its hosts/js.js's answers and the operations they answer.
export function startCorePage(tables: TableSpec[], worlds: string[], defs: (R: ReturnType<typeof coreRuntime>) => Defs, main: string, program: string, code?: Code, worklet?: string, hosts?: { answers: Hosts; ops: HostOps }): void {
  // A worker the page started for its maps (C61 c′, branches-rt.ts): the
  // functions made, answering the runs it is sent, and no page drawn.
  if (typeof document === "undefined") {
    defs(coreRuntime(tables, worlds, { print: (line: string) => console.log(line) }, code, undefined, hosts?.ops));
    branchWorkerOfPage();
    return;
  }
  const cells = new Cells(equal);
  // What main is answered is kept for the audio thread's run of it (L60).
  // The run's log (C172f), as the editor's preview keeps it (C172e), when
  // the page is opened with ?ters-log: in globalThis.tersLog, which the
  // console can copy out (copy(JSON.stringify(tersLog))).
  const log = typeof location !== "undefined" && /[?&]ters-log(?:[=&]|$)/.test(location.search) ? ((globalThis as { tersLog?: LogEntry[] }).tersLog = []) : undefined;
  if (log) console.info("ters: this run's log is in tersLog; copy(JSON.stringify(tersLog)) copies it");
  const latency = cells.own(0, "sound latency");
  // The files the page carries (G11a), under what it writes.
  const browser = browserWorld(withFiles(pageStorage(), program, carriedFiles()), program, console, { cells, frame: (f) => requestAnimationFrame(f), latency });
  // Its events and answers up to MAIN_LOG_CAP, then the log says it
  // stopped (I239d): a compiled page's log is for the evaluator to replay
  // from the start, so it is capped rather than kept as a window.
  const cap = budget();
  const plain = log ? logged(browser, log, { seeded: true, budget: cap, inView: () => cells.inView() }).world : browser;
  if (worklet && !SOUND) throw new Error("this page has a sound but was made without what plays it");
  const recorded = worklet ? SOUND!.recordingWorld(plain) : null, world = recorded ?? plain;
  // A handler run that's taken back prints nothing (cells.ts attempt).
  const rt = { print: (line: string) => cells.later(() => console.log(line)), world, cells, hosts: hosts?.answers };
  const fns = defs(coreRuntime(tables, worlds, rt, code, undefined, hosts?.ops));
  const doc = document as unknown as Doc & { body: { append(n: Node_): void } };
  const run = () => fns[main]() as Value;
  const sound = worklet ? SOUND!.soundPlayer(cells, worklet, run, undefined, recorded!, latency) : null;
  // Main may wait for the GPU as the page starts (C376b, a list made
  // there): taken back, and run again once it's ready.
  const mount = (): void => {
    let v: Value;
    try { v = sound ? sound.page : cells.attempt(run, (e) => e instanceof Pending && e.again); }
    catch (e) { if (e instanceof Pending && e.again) { void e.ready.then(mount, mount); return; } throw e; }
    doc.body.append(mountHtml(v as never, { cells, doc, call: coreCall, listen: sound?.listen, heard: log && heardInto(log, undefined, cap) }));
  };
  mount();
}

// The same page mounted where the caller says (E244): the editor's
// preview, which swaps the compiled page in for the interpreted one and
// hands over what was done on it (cells.ts handOver), as page-runtime.ts
// mountPage does for compile.ts's. `kept` is the cells made while main ran,
// in order; `stop` ends its frames. `handFrom`: the interpreted page's
// cells, what was done on it handed over (cells.ts handOver); `handWhole`, when they are an earlier version of the program (E279a). Given a `window`, its log is kept as
// one (I239f, WORLD-LOG-WINDOW.md §2), each snapshot its cells' values in
// the order they were made (as handOver carries them) and the
// generator's state, so the interpreted page can be built at a snapshot
// and stepped from there (page.ts showPage `stepFrom`).
export function mountCorePage(tables: TableSpec[], worlds: string[], defs: (R: ReturnType<typeof coreRuntime>) => Defs, main: string, program: string, code: Code | undefined, o: { doc: Doc; store: Store; frame: (f: () => void) => void; ran?: (el: Node_) => void; stopped?: (e: unknown) => void; log?: LogEntry[]; window?: { seconds: number; keep: number; clock?: () => number }; handFrom?: NonNullable<Cells["kept"]>; handWhole?: boolean; worklet?: string; recordings?: string; within?: number; pick?: () => Promise<PickedFolder | null> }): { root: Node_; cells: Cells; kept: NonNullable<Cells["kept"]>; window?: LogWindow<PlacedSnapshot>; handed: number; stop(): void; hush?: () => void } {
  let stopped = false;
  const cells = new Cells(equal);
  // A page with sound (E285): `worklet` its audio thread's script, as
  // startCorePage is given it, and `recordings` where its recordings are.
  const latency = o.worklet ? cells.own(0, "sound latency") : undefined;
  // The run's log (C172e), as page.ts showPage keeps it: as a window, or
  // capped (I239d).
  const browser = browserWorld(o.store, program, console, { cells, frame: (f) => { if (!stopped) o.frame(() => { if (!stopped) f(); }); }, ...(latency ? { latency } : {}), ...(o.pick ? { pick: o.pick } : {}) });
  const cap = o.window ? undefined : budget();
  const logging = o.log ? logged(browser, o.log, { seeded: true, budget: cap, quiet: () => stopped, inView: () => cells.inView() }) : null;
  if (o.worklet && !SOUND) throw new Error("this page has a sound but was made without what plays it");
  const recorded = o.worklet ? SOUND!.recordingWorld(logging ? logging.world : browser) : null;
  const world = recorded ?? (logging ? logging.world : browser);
  let made: NonNullable<Cells["kept"]> = [];
  // Where this page's part of the log starts: the interpreted page's comes before.
  const start = o.log?.length ?? 0;
  const window = o.log && o.window && logging ? new LogWindow<PlacedSnapshot>(o.log, () => ({ cells: made.map((k) => (nodeOf(k.cell)?.disposed ?? true) ? undefined : cells.peek(k.cell)), random: logging.random.state() }), o.window) : undefined;
  const rt = { print: (line: string) => cells.later(() => console.log(line)), world, cells };
  const fns = defs(coreRuntime(tables, worlds, rt, code));
  cells.kept = [];
  const heard = o.log && heardInto(o.log, window, cap);
  const run = () => fns[main]() as Value;
  const sound = o.worklet ? SOUND!.soundPlayer(cells, o.worklet, run, o.recordings, recorded!, latency) : null;
  // Given a time (the editor's preview), that's its bound, not the
  // interpreter's steps: compiled code takes a million of them in a few
  // milliseconds (break's frame ran out of them every frame).
  const root = mountHtml((sound ? sound.page : mountedWaiting(false, run)) as never, { cells, doc: o.doc, call: coreCall, within: o.within, ...(o.within ? { steps: Number.MAX_SAFE_INTEGER } : {}), ran: o.ran, listen: sound?.listen, stopped: o.stopped, heard: heard && ((...a: Parameters<typeof heard>) => { if (!stopped) heard(...a); }) });
  const kept = cells.kept;
  made = kept;
  cells.kept = null;
  // How many cells were handed over, for the caller to say.
  const handed = o.handFrom ? handOver(o.handFrom, kept, cells, o.handWhole) : 0;
  // Its start as a snapshot too, as page.ts keeps it: the cells as handed
  // over, the generator as main left it.
  if (window) window.snapshots[0] = { at: start, state: window.take() };
  return { root, cells, kept, window, handed, stop: () => { stopped = true; sound?.stop(); }, ...(sound ? { hush: () => sound.hush() } : {}) };
}
