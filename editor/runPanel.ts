// Run main (split out of main.ts, E228i): in a worker (editor/runWorker.ts),
// with what an example is given on the command line, the effects a program
// from a file must be allowed first, and the compiled main kept for the
// next run of the same code. What it reads of the editor comes through
// `RunHost`.
import type { LogEntry } from "../ters/src/lang/worldlog.ts";
import manifest from "./examples.json" with { type: "json" };
import FILES from "examples:files";
import { changedFromLayer, type Code, type Id, nodeValues } from "../ters/src/model.ts";
import type { Presentation } from "../ters/src/presentation.ts";
import type { Namer } from "../ters/src/render/namer.ts";
import { FILES as FILES_EFFECT, NETWORK } from "../ters/src/lang/types.ts";
import { IO } from "../ters/src/lang/std.ts";
import { LIBRARY } from "../ters/src/lang/library.ts";
import type { Pins } from "../ters/src/lang/signatures.ts";
import type * as T from "./typed.ts";
import { h } from "./dom.ts";
import { numberColumns, sortedRows, tableOf, withCell, withRow, withRowsSwapped, withoutRow, type Table } from "./dataTable.ts";
import { scrubOn } from "./scrubOn.ts";
import { floatText } from "../ters/src/lang/std-values.ts";
import { newWorker } from "./runViews.ts";
import type { KeepShippedAsk, RunAsk, RunSays, WarmAsk } from "./runWorker.ts";
import { shippedFor } from "./checkStore.ts";
import { line, sendCode, words } from "./runCode.ts";
import { savedFrom } from "../ters/src/lang/tests.ts";
import type { CoreMain } from "./coreMain.ts";
import { prebuilt, prebuiltKey } from "./prebuilt.ts";
import type { Doc, UI } from "./main.ts";

export interface RunHost {
  doc(): Doc;
  ui: UI;
  // The program as it runs (the open one with its drafts joined).
  prog(): Code;
  pres(): Presentation;
  typesOf(): T.Info | null;
  titleOf(d: Doc): string;
  render(): void;
  defNamed(name: string): Id | undefined;
  // The signatures the run checks against.
  pins(): Pins;
}

export function runPanel(host: RunHost) {
  const { doc, ui, prog, pres, typesOf, titleOf, render, defNamed, pins } = host;
  // Run main in a worker (editor/runWorker.ts): the page keeps drawing, the
  // printing shows as it comes, and Stop ends it.
  let running: Worker | null = null;
  // The worker between runs (I177): a new one for each run checked the
  // whole library again first, about 1.8 s of a small program's 2.5. It
  // is started before the first run (warmRun) and kept after each; Stop
  // ends it, and the next run starts another.
  let idle: Worker | null = null;
  const worker = () => { const w = idle ?? newWorker(); idle = null; return w; };
  // The program's definition groups as the build checked them (E314,
  // checkStore.ts), for the worker's check of it.
  const shipped = () => { const k = shippedFor(doc().program); return k ? { shipped: k } : {}; };
  // Warmed with each program opened, not only the first (I320): calc's
  // main, run by the evaluator, waited a second on its check after open.
  let warmed: { code: Code; def: Id } | null = null, warming = false;
  function warmRun(def: Id) {
    const code = prog();
    if (running || (warmed?.code === code && warmed.def === def)) return;
    idle ??= newWorker();
    warmed = { code, def };
    const warm: WarmAsk = { ...shipped(), warm: true, code: sendCode(code), names: pres().names, pins: pins(), held: Object.entries(doc().heldReps ?? {}), def, args: !!runGiven()?.args };
    // Run pressed before it's done says it's checking (I320).
    warming = true;
    idle.onmessage = (e: MessageEvent<RunSays>) => { if ("checking" in e.data) warming = false; };
    idle.postMessage(warm);
  }
  // Started with the page, before any program is open: the worker takes
  // about 0.8 s to start and read the kept checks (I320), and Run in the
  // first second after opening waited on that.
  function startRun() {
    if (idle || running) return;
    idle = newWorker();
    // It keeps the build's shipped checks in this browser (checkStore.ts).
    if (/^https?:$/.test(location.protocol)) idle.postMessage({ keepShipped: new URL("checks.json", location.href).href } satisfies KeepShippedAsk);
  }
  function stopRun(why?: string) {
    if (running) { running.terminate(); warming = false; }
    running = null;
    if (ui.output?.running) { ui.output = { ...ui.output, running: false, error: why ?? ui.output.error }; render(); }
  }
  // What `ters run` would be given for an example whose main reads the
  // command line (examples.json "run", E212): its arguments, and its files,
  // shipped beside it. Only for main as the example has it: a program of
  // one's own, or main taking other inputs, gets none. A main that takes
  // no command line has no arguments, only its files (clinic.txt, E277).
  function runGiven(): { args?: string[]; files: Record<string, string> } | null {
    const m = manifest.programs.find((p) => p.program === doc().program && p.editor !== false);
    if (!m?.run || doc().title || ui.def !== defNamed("main")) return null;
    const typed = ui.args?.[doc().program];
    return { args: m.run.args && (typed !== undefined ? words(typed) : m.run.args), files: exampleFiles() };
  }
  // The files shipped beside an example as it is (a running page's too,
  // E321): none for a program of one's own.
  function exampleFiles(): Record<string, string> {
    const m = manifest.programs.find((p) => p.program === doc().program && p.editor !== false);
    return m && !doc().title && m.folders?.[0] ? FILES(m.folders[0]).data ?? {} : {};
  }
  // The files a run sees (E274): the example's own, and what runs wrote
  // or you changed, kept in this browser under the program's title (as
  // runTyped reads them). One opens at a time, as text you can change;
  // Reset gives a changed file of the example's back.
  function filesBox(): HTMLElement | null {
    const shipped = runGiven()?.files ?? {}, prefix = `lab:${titleOf(doc())}:`, kept: Record<string, string> = {};
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(prefix)) kept[k.slice(prefix.length)] = localStorage.getItem(k)!; } } catch { /* no storage */ }
    const names = [...new Set([...Object.keys(shipped), ...Object.keys(kept)])];
    if (!names.length) return null;
    const open = ui.openFile?.[doc().program] ?? names[0];
    const text = kept[open] ?? shipped[open] ?? "";
    const save = (t: string) => { try { localStorage.setItem(prefix + open, t); } catch { /* no storage */ } };
    // A file of records shows as a table (G23b), unless asked for as text.
    const table = tableOf(text, open), asText = !table || !!ui.fileText?.[`${doc().program}:${open}`];
    let body: HTMLElement;
    if (asText) {
      const ta = h("textarea", { id: "t-file", rows: "8", spellcheck: "false", wrap: "off", "aria-label": open }) as HTMLTextAreaElement;
      ta.value = text;
      ta.addEventListener("input", () => save(ta.value));
      ta.addEventListener("change", render);
      body = ta;
    } else body = dataTable(text, table!, open, save);
    const view = table ? h("span", { class: "file-view" },
      ...(["table", "text"] as const).map((v) => h("button", { class: `link${(v === "text") === asText ? " on" : ""}`, type: "button", "data-act": "t-file-view", "data-file": open, "data-view": v, "aria-pressed": String((v === "text") === asText), title: v === "table" ? "Its records as rows, a cell each" : "As it is written" }, v === "table" ? "Table" : "Text"))) : null;
    const changed = open in shipped && open in kept && kept[open] !== shipped[open];
    return h("div", { class: "field run-files" },
      h("span", { class: "field-head", title: "What the run reads and writes. Changes stay in this browser." }, "Files",
        changed ? h("button", { class: "link", type: "button", "data-act": "t-file-reset", "data-file": open, title: `Back to ${open} as the example has it` }, "Reset") : null, view),
      h("div", { class: "file-chips" }, ...names.map((n) => h("button", { class: `chip-btn${n === open ? " on" : ""}`, type: "button", "data-act": "t-file-open", "data-file": n, "aria-pressed": String(n === open) }, n))),
      body);
  }
  // A table file's records as rows of cells, each typed in place (G23b,
  // DATA-TABLES.md). A changed cell rewrites only its own line. A number
  // column's cells drag sideways (G23c); rows are added, removed and moved;
  // a head pressed sorts the view, never the file.
  const ROWS_SHOWN = 500;
  const sorts = new Map<string, { column: number; down: boolean }>();
  function dataTable(text: string, t: Table, name: string, save: (t: string) => void): HTMLElement {
    let now = text;
    const key = `${doc().program}:${name}`, sort = sorts.get(key);
    const redo = (next: string) => { save(next); render(); };
    const numbers = numberColumns(t);
    // Each column as wide as its longest cell, within reason.
    const widths = Array.from({ length: t.columns }, (_, c) => Math.min(24, Math.max(4, (t.head?.[c] ?? "").length, ...t.rows.slice(0, ROWS_SHOWN).map((r) => r.cells[c].length))));
    const head = h("tr", {}, h("th", { class: "row-n" }, ""), ...Array.from({ length: t.columns }, (_, c) => {
      const label = t.head?.[c] ?? String(c + 1), on = sort?.column === c;
      const b = h("button", { class: "sort", type: "button", title: "Sort the rows shown by this column; the file keeps its order", "aria-sort": on ? (sort!.down ? "descending" : "ascending") : undefined }, label, on ? (sort!.down ? " ↓" : " ↑") : "");
      b.addEventListener("click", () => {
        if (!on) sorts.set(key, { column: c, down: false });
        else if (!sort!.down) sorts.set(key, { column: c, down: true });
        else sorts.delete(key);
        render();
      });
      return h("th", { class: numbers[c] ? "num" : undefined }, b);
    }), h("th", {}, ""));
    const order = sort ? sortedRows(t, sort.column, sort.down) : t.rows.map((_, i) => i);
    const act = (label: string, title: string, run: () => void, disabled = false) => {
      const b = h("button", { class: "row-act", type: "button", title, "aria-label": title, disabled }, label);
      b.addEventListener("click", run);
      return b;
    };
    const rows = order.slice(0, ROWS_SHOWN).map((i, at) => {
      const r = t.rows[i];
      return h("tr", {}, h("th", { class: "row-n" }, String(i + 1)), ...r.cells.map((cell, c) => {
        const input = h("input", { type: "text", value: cell, size: String(widths[c]), spellcheck: "false", "aria-label": `${t.head?.[c] ?? `column ${c + 1}`}, row ${i + 1}` }) as HTMLInputElement;
        const write = (v: string) => { now = withCell(now, t, i, c, v); t.rows[i].cells[c] = v; save(now); };
        input.addEventListener("change", () => write(input.value));
        if (numbers[c]) {
          input.title = "Drag sideways to change it; click to type";
          scrubOn(input, {
            skip: () => input.ownerDocument.activeElement === input,
            start: () => (Number.isFinite(Number(input.value)) ? Number(input.value) : undefined),
            put: (x, done) => { input.value = floatText(x); if (done) write(input.value); },
            click: () => { input.focus(); input.select(); },
          });
        }
        return h("td", { class: numbers[c] ? "num" : undefined }, input);
      }), h("td", { class: "row-acts" },
        act("↑", "Move this row up", () => redo(withRowsSwapped(now, t, i, i - 1)), !!sort || i === 0),
        act("↓", "Move this row down", () => redo(withRowsSwapped(now, t, i, i + 1)), !!sort || i === t.rows.length - 1),
        act("+", "Add a row below this one", () => redo(withRow(now, t, i))),
        act("×", "Remove this row", () => redo(withoutRow(now, t, i)), t.rows.length < 2)));
    });
    return h("div", { class: "data-table-box" },
      h("table", { class: "data-table", "aria-label": name }, h("thead", {}, head), h("tbody", {}, ...rows)),
      t.rows.length > ROWS_SHOWN ? h("p", { class: "hint" }, `The first ${ROWS_SHOWN} of ${t.rows.length.toLocaleString("en")} rows; Text shows them all.`) : null);
  }
  function resetFile(name: string) {
    try { localStorage.removeItem(`lab:${titleOf(doc())}:${name}`); } catch { /* no storage */ }
  }
  // The arguments as a line you can change (E273), written and read back
  // as a shell would split them: by spaces, "quotes" keeping one together.
  function argsBox(): HTMLElement {
    const m = manifest.programs.find((p) => p.program === doc().program)!;
    const shipped = line(m.run?.args ?? []), typed = ui.args?.[doc().program];
    const input = h("input", { id: "t-args", type: "text", value: typed ?? shipped, autocomplete: "off", spellcheck: "false", "aria-label": "Arguments" }) as HTMLInputElement;
    input.addEventListener("input", () => { ui.args = { ...ui.args, [doc().program]: input.value }; });
    input.addEventListener("change", render);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") document.querySelector<HTMLButtonElement>("[data-act=t-run]")?.click(); });
    return h("label", { class: "field cmdline" },
      h("span", { class: "field-head", title: "The command line's words after the program, as ters run gives them" }, "Arguments",
        m.run?.names ? h("code", { class: "arg-names" }, m.run.names.join(" ")) : null,
        typed !== undefined && words(typed).join("\0") !== (m.run?.args ?? []).join("\0") ? h("button", { class: "link", type: "button", "data-act": "t-args-reset", title: `Back to ${shipped}` }, "Reset") : null),
      input);
  }
  // main as printed from the core IR by its last run (E245c), and the code
  // it was printed from.
  let printedFor: { code: Code; def: Id; args?: string[]; held: string; core: CoreMain } | null = null;
  // The world effects Run asks about for a program opened from a file
  // (E229): what it can reach outside the page. Console only prints here,
  // and Random and Time read nothing of yours.
  const ASKED_EFFECTS: [Id, string][] = [[NETWORK, "reads web pages and other addresses on the internet"], [FILES_EFFECT, "reads and writes its files, kept in this browser"]];
  function permissionsAsked(def: Id): Id[] {
    if (!doc().opened) return [];
    const info = typesOf(), t = info?.typeOf.get(def);
    const z = t && info ? info.subst.zonk(t) : null;
    const effs = z?.t === "fn" ? z.eff.effs : [];
    return ASKED_EFFECTS.map(([e]) => e).filter((e) => effs.includes(e));
  }
  function permissionsPanel(namer: Namer, effs: Id[]): HTMLElement {
    const names = pres().names;
    return h("div", { class: "allow" },
      h("p", { class: "hint" }, `${titleOf(doc())} came from a file. Before ${namer.name(ui.def)} runs, say what it may do; what you don't allow fails with a reason when the program tries it.`),
      ...ASKED_EFFECTS.filter(([e]) => effs.includes(e)).map(([e, what]) => h("label", { class: "field check" },
        h("input", { type: "checkbox", "data-allow": e, ...(doc().allowed?.includes(e) ? { checked: "" } : {}) }), h("span", {}, `${names[e] ?? e}: ${what}`))),
      h("div", { class: "acts" }, h("button", { class: "btn", type: "button", "data-act": "t-allow-run" }, `Run ${namer.name(ui.def)}`)));
  }
  // Does the program read standard input (calc's sums)? Run gives it what
  // is typed in a box, as ters run gives it a pipe (I168).
  const reading = new WeakMap<Code, boolean>();
  function readsInput(): boolean {
    const code = doc().code;
    let r = reading.get(code);
    // On the library's layer, only the nodes that aren't the library's (I167).
    const ids = changedFromLayer(code);
    if (r === undefined) reading.set(code, (r = (ids ? [...ids].map((id) => code.nodes[id]) : nodeValues(code.nodes)).some((n) => n?.kind === "ref" && (n.target === IO.readInput || n.target === IO.readLine) && !LIBRARY.code.nodes[n.id])));
    return r;
  }
  // Standard input as typed, or else the example's own (E275): the first
  // accepted run of main with some input (examples.json, T7e15), so calc
  // opens with lines to run.
  function stdinOf(): string {
    const typed = ui.stdin?.[doc().program];
    if (typed !== undefined) return typed;
    const main = defNamed("main");
    return (main && savedFrom(doc().examples ?? {})[main]?.find((s) => s.main?.input)?.main?.input) || "";
  }
  function stdinBox(): HTMLElement {
    const ta = h("textarea", { id: "t-stdin", rows: "3", spellcheck: "false", "aria-label": "Standard input" }) as HTMLTextAreaElement;
    ta.value = stdinOf();
    ta.addEventListener("input", () => { ui.stdin = { ...ui.stdin, [doc().program]: ta.value }; });
    return h("label", { class: "field stdin" }, h("span", {}, "Standard input"), ta);
  }

  // `replay`: a run's log of the world's answers (E232b): the run answered
  // from it alone, its writes checked against it, so it does the same
  // again, or says where an edited program went another way.
  // `until`: only that many answers, then pause, to see where the run was
  // (E232c).
  function runTyped(replay?: LogEntry[], until?: number) {
    stopRun();
    const def = ui.def, title = titleOf(doc()), prefix = `lab:${title}:`;
    const files: [string, string][] = [];
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(prefix)) files.push([k, localStorage.getItem(k)!]); } } catch { /* no storage */ }
    // An example's own files (budget.txt…) are there until a run writes one
    // of the same name (E212).
    const given = runGiven();
    if (given) for (const [name, text] of Object.entries(given.files)) if (!files.some(([k]) => k === prefix + name)) files.push([prefix + name, text]);
    const w = (running = worker());
    const code = prog(), held = JSON.stringify(doc().heldReps ?? {}), sameAs = (k: { code: Code; def: Id; args?: string[]; held: string } | null) => !!k && k.code === code && k.def === def && k.held === held && JSON.stringify(k.args) === JSON.stringify(given?.args);
    const kept = sameAs(printedFor) ? printedFor!.core : undefined;
    // A program from a file runs with only what was allowed (E229).
    const asked = permissionsAsked(def), deny = asked.filter((e) => !doc().allowed?.includes(e));
    const stdin = readsInput() ? stdinOf() : undefined;
    const ask: RunAsk = { ...shipped(), code: sendCode(code), names: pres().names, pins: pins(), held: Object.entries(doc().heldReps ?? {}), def, title, files, args: given?.args, ...(kept ? { core: kept } : {}), ...(deny.length ? { deny } : {}), ...(stdin !== undefined && !replay ? { stdin } : {}), ...(replay ? { replay, ...(until !== undefined ? { until } : {}) } : {}) };
    ui.output = { def, lines: [], running: true, ...(warming ? { checking: true } : {}) };
    w.onmessage = (e: MessageEvent<RunSays>) => {
      if (running !== w || !ui.output) return;
      const m = e.data;
      if ("checking" in m) { warming = false; ui.output = { ...ui.output, checking: m.checking }; render(); return; }
      if ("lines" in m) { ui.output = { ...ui.output, lines: [...ui.output.lines, ...m.lines] }; render(); return; }
      try { for (const [k, v] of m.files) localStorage.setItem(k, v); } catch { /* no storage */ }
      const lines = "done" in m && m.shown !== "unit" ? [...ui.output.lines, `→ ${m.shown}`] : ui.output.lines;
      ui.output = { def, lines, error: "error" in m ? m.error : undefined, running: false, ...(m.stuck ? { stuck: m.stuck } : {}), ...("profile" in m && m.profile?.length ? { profile: m.profile } : {}), ...(m.core ? { compiled: true } : {}), ...(replay ? { answers: replay, replayed: true } : m.answers?.length ? { answers: m.answers } : {}), ...(m.paused ? { paused: until, error: undefined } : {}), ...("at" in m && m.at ? { at: m.at } : {}) };
      printedFor = m.printed ? { code, def, args: ask.args, held, core: m.printed } : null;
      running = null;
      idle ??= w;
      if (idle !== w) w.terminate();
      render();
    };
    w.onerror = (e) => { e.preventDefault(); stopRun(e.message || "the run failed"); };
    // A shipped example's main as the site's build printed it (E245c,
    // prebuild.ts), the first time it runs: none after an edit reaches it.
    if (kept || ask.held?.length || !manifest.programs.some((p) => p.program === doc().program)) w.postMessage(ask);
    else void prebuilt<CoreMain>(prebuiltKey("main", code, { main: def }, ask.pins)).then((core) => { if (running === w) w.postMessage(core ? { ...ask, core } : ask); });
    render();
  }

  // Ends a run without a word: opening another program.
  const endRun = () => { running?.terminate(); running = null; };
  return { startRun, stopRun, endRun, warmRun, runGiven, exampleFiles, permissionsAsked, permissionsPanel, runTyped, readsInput, stdinBox, argsBox, filesBox, resetFile };
}

