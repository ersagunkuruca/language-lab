// The picture and the page a program shows above Run (split out of
// main.ts, E228e): a picture is drawn live on the GPU (editor/picture.ts),
// a page runs in a frame (page.ts), and both go on across renders. What
// they read of the editor comes through `PageHost`.
import { addGroups, shippedFor } from "./checkStore.ts";
import { resolvedFor, resolvedKnown } from "../ters/src/lang/run.ts";
import type { Code, Id } from "../ters/src/model.ts";
import type { Names, Presentation } from "../ters/src/presentation.ts";
import type { Pins } from "../ters/src/lang/signatures.ts";
import type * as T from "./typed.ts";
import type { Doc, Program, UI } from "./main.ts";
import { h } from "./dom.ts";
import { corePageRuntimes, coreWorkletRuntimes, hasCoreRuntime, loadSolving, newWorker } from "./runViews.ts";
import type { CompileAsk, CompileSays } from "./runWorker.ts";
import { sendCode } from "./runCode.ts";
import { pictureEntries } from "./pictureDraw.ts";
import { pictureInWorker, type Making } from "./pictureAsk.ts";
import { pageStore, storedFolder } from "./pageFiles.ts";
import { drawDrawable, drawableOf, type Built, type Picture } from "./pictureDraw.ts";
import type { Cells } from "../ters/src/lang/cells.ts";
import { prebuilt, prebuiltHas, prebuiltIndex, prebuiltKey } from "./prebuilt.ts";
import type { CompiledPage } from "./pageCompile.ts";
import { runCodeInWorker } from "./runCodeAsk.ts";
import { infer, sentence } from "./typed.ts";
import { PAGE_BASE, hasSound, NeedsSolver, pageMain, pageRuntime, savedPageFile, showPage, TooSlow, type Preview, type SavedScripts } from "../ters/src/lang/page.ts";
import type { Doc as PageDoc, Node_ } from "../ters/src/lang/html.ts";
import { scriptSolves } from "../compiler/src/core-js.ts";
import { eventsIn, isEvent, type LogEntry, type LogWindow, type PlacedSnapshot } from "../ters/src/lang/worldlog.ts";
import type { Shown } from "../ters/src/lang/frame-render.ts";
import { nodeOf } from "../ters/src/lang/cells.ts";
import { atFields, defHolding, fieldNamer, itemsOf, listsIn, placeOf, rim, setAt, type At, type Listed } from "./scenePick.ts";
import { inspector, inspectRows } from "./inspector.ts";
// The page's log kept as a window (I239b): a snapshot every 10 seconds, the
// last 30 (about five minutes) kept, interpreted or compiled.
const LOG_WINDOW = { seconds: 10, keep: 30 };
// How long a page may take to draw interpreted, in ms, before the editor
// waits for its compiled page instead (I307, page.ts drawWithin).
// A scenario that is about the interpreted page itself (page-handover.test)
// sets `tersDrawWithin` on the window for a longer wait: on a slow machine
// dice takes longer than that to draw the first time.
const DRAW_WITHIN = 100;
const drawWithin = () => (globalThis as { tersDrawWithin?: number }).tersDrawWithin ?? DRAW_WITHIN;
// How long one update of the page may take on the editor's thread, in ms
// (E319d, html.ts `within`), compiled or interpreted: past it, the part
// stops as one out of steps does, and a handler says so under the page.
// Open in a tab has no such limit. A page's own work may be slow and
// still be what it means (Digits: its first drawing 240 ms, a frame of
// learning 50 to 180 ms, which a 100 ms limit stopped every time, I363),
// so the limit stops a runaway, not a slow page: 1 s (Ersagun 11-25).
// thread-probe.ts measures the preview's places against it.
const UPDATE_MS = 1000;

export interface PageHost {
  // The program isn't run by itself (lastOpen.ts).
  notRun(): boolean;
  doc(): Doc;
  prog(): Code;
  pres(): Presentation;
  ownDefs(): Id[];
  typesOf(): T.Info | null;
  render(): void;
  // Only the side column, where the page shows (E319k).
  renderSide(): void;
  ui: UI;
  errorsIn(info: T.Info): number;
  holesIn(info: T.Info): number;
  noteOf(d: Doc): string;
  noteView(text: string): HTMLElement | null;
  titleOf(d: Doc): string;
  slug(s: string): string;
  // The signatures the page is compiled with: those held, or the program's.
  pins(): Pins;
  // The example's own files, as Run gives them (runPanel.ts exampleFiles).
  files(): Record<string, string>;
}

export function pagePanels(host: PageHost) {
  const { doc, prog, pres, ownDefs, typesOf, render, renderSide, ui, errorsIn, holesIn, noteOf, noteView, titleOf, slug, pins } = host;
  // The program's definition groups as the build checked them (E314).
  const shippedOf = () => { const k = shippedFor(doc().program); return k ? { shipped: k } : {}; };
  // The prebuilt index read now, so opening a shipped page knows at once
  // whether its compiled page is there (startPage, I311).
  void prebuiltIndex();
  // A program with a colour, or a red, green and blue, of (x, y, time) is a
  // picture (editor/picture.ts): drawn live on the GPU above Run, and drawn
  // again after every edit. When the compiler can't take it to the GPU, its
  // reason shows instead. The canvas outlives renders, so the drawing goes on.
  const pic = { canvas: h("canvas", { class: "picture", role: "img", "aria-label": "The program's picture, drawn live" }) as HTMLCanvasElement, status: h("p", { class: "hint pic-status", role: "status" }), for: null as Code | null, now: null as Picture | null, making: null as Making | null };
  const picNote = h("div", {});
  const picBox = h("div", { class: "picture-box" }, picNote, pic.canvas, pic.status);
  function pictureSection(info: T.Info | null): HTMLElement | null {
    const entries = pictureEntries(ownDefs(), pres().names);
    if (!entries || !info || host.notRun()) { pic.now?.stop(); pic.now = null; pic.making?.stop(); pic.making = null; pic.for = null; return null; }
    picNote.replaceChildren(noteView(noteOf(doc())) ?? "");
    if (pic.for !== prog()) {
      const code = pic.for = prog();
      pic.now?.stop();
      pic.now = null;
      pic.making?.stop();
      pic.making = null;
      pic.canvas.hidden = false;
      pic.status.textContent = "Drawing…";
      const shown = (e: unknown) => { pic.canvas.hidden = true; pic.status.textContent = `Can't draw the picture: ${sentence(e instanceof Error ? e.message : String(e))}`; };
      if (errorsIn(info)) shown(new Error("the program has errors; fix them first"));
      // As shipped, the picture was compiled when the site was built
      // (prebuilt.ts, E245): drawn from that, with no compiling here.
      // Otherwise it's compiled in a worker (pictureAsk.ts, E319c).
      else prebuilt<Built>(prebuiltKey("picture", code, entries, pins()))
        .then((built) => pic.for !== code ? Promise.reject(new Error("redrawn")) : built ?? (pic.making = pictureInWorker({ ...shippedOf(), code, names: pres().names, pins: pins(), entries })).done)
        .then((built) => (pic.for !== code ? Promise.reject(new Error("redrawn")) : drawDrawable(drawableOf(built), { canvas: pic.canvas, status: pic.status, worker: newWorker })))
        .then((p) => { if (pic.for === code) pic.now = p; else p.stop(); },
          (e) => { if (pic.for === code) shown(holesIn(info) ? new Error("the program has holes; fill them first") : e); });
    }
    return picBox;
  }

  // A program whose main takes nothing and returns an Html is a page
  // (WEB.md): shown live above Run, run by the evaluator, and run again
  // after every edit, keeping what was done on it (E279a, startPage). Its own <style> and its body rules need a
  // document of their own, so it's drawn in a frame. The editor redraws
  // everything on each change, which empties a frame put back in the page, so
  // the page's elements are made in a document that outlives renders and are
  // put back into the frame each time; their listeners and watchers go with
  // them, and what you typed into the page stays.
  const page = {
    frame: h("iframe", { class: "page", title: "The page main returns, running" }) as HTMLIFrameElement,
    status: h("p", { class: "hint", role: "status" }),
    // Where the page's elements are made (adopted into the frame's document).
    maker: document.implementation.createHTMLDocument("page"),
    // What the page was started with, to build the interpreted page again.
    started: null as { info: T.Info; main: Id } | null,
    // The cells of the page an edit replaced, for the new version to take
    // over (E279a): null after Restart, or when it ran for no version.
    handFrom: null as Cells["kept"] | null,
    // It couldn't: the edit added or took away a cell, so this version
    // started from the beginning, as the status says.
    afresh: false,
    // The page showing is the last version's, compiled, kept running while
    // this version compiles, to take over from it directly (E279a): an
    // interpreted page in between would hold lists as the evaluator does,
    // which the compiled page's cells can't be handed (cells.ts handOver
    // carries only cells made with the same value).
    deferred: false,
    // What the status says stays when the compiled page next mounts: why a
    // pause failed (I476).
    keepSaid: false,
    for: null as Code | null, root: null as globalThis.Node | null, now: null as Preview | null, program: null as Program | null,
    // This run's log (C172e): the world's answers and the events its
    // handlers were given, in order, from the interpreted page and then
    // the compiled one that takes over.
    log: [] as LogEntry[],
    flashBox: h("input", { type: "checkbox" }) as HTMLInputElement,
    // A page with sound: stop everything it plays, whatever its own buttons say.
    hushBtn: h("button", { class: "btn", type: "button", "data-act": "page-hush", title: "Stop every sound this page is playing" }, "Stop sound") as HTMLButtonElement,
  };
  // Pick (G21c, docs/design/editor/SCENE-VIEW.md): while on, a press on a
  // canvas that renders goes to the pick, not to the game, and the page
  // goes on. The frame the canvas drew last is drawn again at that pixel
  // (raster.ts pickedAt), and what it shows is said under the page.
  const pick = {
    on: false,
    btn: h("button", { class: "btn", type: "button", "data-act": "page-pick", "aria-pressed": "false", title: "Click a thing in the page's picture to see which draw and item it is; the page keeps running" }, "Pick") as HTMLButtonElement,
    box: h("div", { class: "page-pick", role: "status" }),
    // The entity list (G22d): the state's lists, while Pick is on.
    lists: h("div", { class: "page-lists" }),
  };
  const togglePick = (on = !pick.on) => {
    pick.on = on;
    pick.btn.setAttribute("aria-pressed", String(on));
    pick.btn.classList.toggle("on", on);
    if (!on) { pick.box.replaceChildren(); pick.lists.replaceChildren(); unfollow(); picked = null; }
    else {
      renderLists();
      // A page of plain parts has no picture to press (I4066).
      if (!page.frame.contentDocument?.querySelector("canvas")) pick.box.replaceChildren(h("p", { class: "hint", title: "Pick finds what a canvas shows" }, pick.lists.firstChild ? "No canvas to pick from: choose from the lists in the state." : "No canvas to pick from."));
    }
  };
  // The picked instance outlined on its canvas from each new frame (G21d2):
  // same pass, draw and place in the list, its corners placed again. The
  // outline is a canvas over the page's, which no press reaches.
  let followed: { stop: () => void } | null = null;
  // A compiled page's writes, by its kept cells (its Preview has no Cells).
  const writers = new WeakMap<object, Pick<Cells, "write">>();
  const unfollow = () => { followed?.stop(); followed = null; };
  const follow = (canvas: HTMLCanvasElement, at: { pass: number; draw: number; instance: number }, onFrame: (shown: Shown) => void) => {
    unfollow();
    const d = canvas.ownerDocument, win = d.defaultView;
    if (!win) return;
    const over = d.createElement("canvas");
    over.className = "ters-pick-outline";
    over.setAttribute("aria-hidden", "true");
    over.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;margin:0;border:0;padding:0";
    d.body.append(over);
    let last: Shown | undefined, raf = 0;
    const tick = () => {
      if (!canvas.isConnected) { unfollow(); return; }
      const r = canvas.getBoundingClientRect(), dpr = win.devicePixelRatio || 1;
      Object.assign(over.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      const shown = (canvas as unknown as { tersFrame?: Shown }).tersFrame;
      const ow = Math.max(1, Math.round(r.width * dpr)), oh = Math.max(1, Math.round(r.height * dpr));
      if (shown && (shown !== last || over.width !== ow || over.height !== oh)) {
        if (shown !== last) { try { onFrame(shown); } catch { /* the next frame tries again */ } }
        last = shown;
        over.width = ow; over.height = oh;
        const w = canvas.width || 300, ht = canvas.height || 150;
        let tris: [number, number][][] | null = null;
        try { tris = shown.outline(at, w, ht); } catch { tris = null; }
        const c = over.getContext("2d");
        if (c) {
          c.clearRect(0, 0, ow, oh);
          c.setTransform(ow / w, 0, 0, oh / ht, 0, 0);
          c.beginPath();
          for (const [a, b] of rim(tris ?? [])) { c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); }
          c.setTransform(1, 0, 0, 1, 0, 0);
          c.lineJoin = "round";
          c.lineWidth = 3 * dpr; c.strokeStyle = "rgba(0,0,0,0.7)"; c.stroke();
          c.lineWidth = 1.5 * dpr; c.strokeStyle = "#ffd400"; c.stroke();
        }
      }
      raf = win.requestAnimationFrame(tick);
    };
    followed = { stop: () => { win.cancelAnimationFrame(raf); over.remove(); } };
    tick();
  };
  const pickAt = (canvas: HTMLCanvasElement, e: MouseEvent) => {
    const shown = (canvas as unknown as { tersFrame?: Shown }).tersFrame;
    // A painted canvas (marks on a 2D canvas, flock's, greenhouse's) keeps
    // no frame to pick from (I393, SCENE-VIEW.md "Not in G21"): its things
    // are chosen from the state's lists instead, opened here, when it has
    // any.
    if (!shown) {
      unfollow();
      const lists = pick.lists.querySelector("details");
      lists?.setAttribute("open", "");
      pick.box.replaceChildren(h("p", { class: "hint", title: "Pick finds what a frame drawn with render shows. Marks painted on a canvas keep no such frame" + (lists ? ", so choose the thing from its list in the state" : "") }, lists ? "A painted canvas can't be picked: choose from the lists in the state." : "A painted canvas can't be picked."));
      return;
    }
    const r = canvas.getBoundingClientRect();
    const w = canvas.width || 300, ht = canvas.height || 150;
    const x = ((e.clientX - r.left) / (r.width || 1)) * w, y = ((e.clientY - r.top) / (r.height || 1)) * ht;
    const unread: { pass: number; draw: number }[] = [];
    let hit;
    try { hit = shown.pick(x, y, w, ht, unread); }
    catch (err) { pick.box.replaceChildren(h("p", { class: "hint bad" }, `Can't pick: ${err instanceof Error ? err.message : String(err)}`)); return; }
    const gpu = unread.length ? h("p", { class: "hint" }, `Not picked from, kept on the GPU: ${unread.map(place).join("; ")}.`) : "";
    if (!hit) { unfollow(); pick.box.replaceChildren(h("p", { class: "hint" }, "Nothing drawn there."), gpu); return; }
    showHit(canvas, hit, gpu);
  };
  const place = (p: { pass: number; draw: number }) => `pass ${p.pass + 1}, draw ${p.draw + 1}`;
  // The page's cells, named, in the order it made them: where a pick's
  // list and the entity list's lists are looked for (G21d, G22d).
  const rootsNow = () => (page.now?.kept ?? []).flatMap((k, i) => { const n = nodeOf(k.cell); return n ? [{ name: n.label && n.label !== "cell" ? n.label : `cell ${i + 1}`, value: n.value, cell: k.cell }] : []; });
  type Shownable = { instance: number; item: unknown; list: unknown; pass?: number; draw?: number; vertexNode?: string };
  const drawn = (x: Shownable): x is Shownable & { pass: number; draw: number } => x.pass !== undefined && x.draw !== undefined;
  // What was picked, under the page: from a click on a canvas, or an item
  // chosen in the entity list (then canvas is the one that draws it, if any).
  const showHit = (canvas: HTMLCanvasElement | null, hit: Shownable, gpu: HTMLElement | string) => {
    // Where it lives (G21d): the draw's list found in the page's cells, named
    // by the cell and the fields down to it; else the draw's place.
    const roots = rootsNow();
    const at = placeOf(roots, hit.list, fieldNamer(prog(), pres().names));
    // An edit writes the cell at the field's path (G22c, INSPECTOR.md): the
    // write a page's own handler makes, so the next tick steps from it.
    const kept = at ? roots[at.root] : undefined, now = page.now;
    const edit = kept && at && now ? (path: number[], x: number, done: boolean) => {
      const n = nodeOf(kept.cell), w = (now.kept && writers.get(now.kept)) ?? now.cells;
      if (!n || !w || page.now !== now) return "The page started again: pick again.";
      const steps: At[] = [...at.fields.map((field) => ({ field })), { item: hit.instance }, ...path.map((field) => ({ field }))];
      const v = setAt(n.value, steps, x);
      if (v === null) return "Can't write here: the list isn't kept as plain items.";
      try { w.write(kept.cell, v as never, steps as never); } catch (e) { return `Can't write: ${e instanceof Error ? e.message : String(e)}`; }
      void done;
      return null;
    } : undefined;
    picked = at ? { l: { root: at.root, cell: at.cell, path: at.path, fields: at.fields, count: 0 }, i: hit.instance } : null;
    const ins = inspector(fieldNamer(prog(), pres().names), edit);
    ins.show(hit.item);
    if (canvas && drawn(hit)) follow(canvas, hit, (s) => { const it = s.item(hit); if (it !== undefined) ins.show(it); });
    else unfollow();
    const item = `item ${(hit.instance + 1).toLocaleString("en")}`;
    const where = at ? [at.cell, ...at.path].join(" › ") : drawn(hit) ? `${place(hit)}, a list the frame made` : "a list";
    const def = hit.vertexNode ? defHolding(prog(), hit.vertexNode) : null;
    pick.box.replaceChildren(
      h("p", { class: "pick-head" }, h("b", {}, at ? `${where}, ${item}` : `${item[0].toUpperCase()}${item.slice(1)} of ${where}`),
        def ? " " : "", def ? h("button", { class: "btn mini", type: "button", "data-act": "goto-stop", "data-def": def, "data-target": hit.vertexNode!, title: "The definition that places this draw's corners" }, `Show ${pres().names[def] ?? "its vertex function"}`) : ""),
      ins.el, drawn(hit) ? "" : h("p", { class: "hint" }, "Not drawn in the latest frame."), gpu);
  };
  // The entity list (G22d, INSPECTOR.md): each list in the state with its
  // length; opened, its items a hundred at a time; an item chosen is picked
  // as a click on it would be, outlined where a canvas draws its list.
  const PAGE = 100;
  const itemsBox = h("div", { class: "pick-items" });
  const renderLists = () => {
    const ls = listsIn(rootsNow(), fieldNamer(prog(), pres().names));
    itemsBox.replaceChildren();
    if (!ls.length) { pick.lists.replaceChildren(); return; }
    pick.lists.replaceChildren(h("details", { class: "pick-lists" },
      h("summary", {}, `Lists in the state (${ls.length})`),
      ...ls.map((l) => {
        const b = h("button", { class: "btn mini", type: "button", title: "Show its items" }, [l.cell, ...l.path].join(" › "));
        b.addEventListener("click", () => openList(l, 0));
        return h("div", { class: "pick-list-row" }, b, h("span", { class: "hint" }, l.count.toLocaleString("en")));
      }),
      itemsBox));
  };
  const listNow = (l: Listed) => { const r = rootsNow()[l.root]; return r && r.name === l.cell ? atFields(r.value, l.fields) : undefined; };
  const openList = (l: Listed, from: number) => {
    const xs = itemsOf(listNow(l));
    if (!xs) { itemsBox.replaceChildren(h("p", { class: "hint" }, "That list is gone: open Lists again.")); return; }
    const names = fieldNamer(prog(), pres().names), to = Math.min(xs.length, from + PAGE);
    const nav = (label: string, at: number) => { const b = h("button", { class: "btn mini", type: "button" }, label); b.addEventListener("click", () => openList(l, at)); return b; };
    const rows = [];
    for (let i = from; i < to; i++) {
      const brief = inspectRows(xs[i], names).filter((r) => r.kind === "number" || r.kind === "other").slice(0, 3).map((r) => (r.name ? `${r.name} ${r.text}` : r.text)).join(", ");
      const b = h("button", { class: "pick-item", type: "button", title: "Pick this item" }, h("b", {}, `item ${(i + 1).toLocaleString("en")}`), " ", brief);
      b.addEventListener("click", () => chooseItem(l, i));
      rows.push(b);
    }
    itemsBox.replaceChildren(
      h("p", { class: "pick-items-head" }, h("b", {}, [l.cell, ...l.path].join(" › ")), ` items ${(from + 1).toLocaleString("en")}–${to.toLocaleString("en")} of ${xs.length.toLocaleString("en")} `,
        from > 0 ? nav("Previous", Math.max(0, from - PAGE)) : "", from > 0 && to < xs.length ? " " : "", to < xs.length ? nav("Next", to) : ""),
      ...rows);
  };
  // `drawnOnly`: only where a canvas's latest frame draws it, else false.
  const chooseItem = (l: Listed, i: number, drawnOnly = false): boolean => {
    const list = listNow(l), xs = itemsOf(list);
    if (!xs || i >= xs.length) { if (!drawnOnly) openList(l, 0); return false; }
    const d = page.frame.contentDocument;
    for (const c of Array.from(d?.querySelectorAll("canvas") ?? [])) {
      const shown = (c as unknown as { tersFrame?: Shown }).tersFrame;
      const hit = shown?.pickItem(list as never, i);
      if (hit) { showHit(c as HTMLCanvasElement, hit, ""); return true; }
    }
    if (drawnOnly) return false;
    showHit(null, { instance: i, item: xs[i], list }, "");
    return true;
  };
  // What's picked, by its place in the state: found again when the edited
  // version's page takes over (G24e), from its first frame that draws it.
  let picked: { l: Listed; i: number } | null = null;
  const repick = () => {
    const was = picked, now = page.now;
    if (!pick.on || !was) return;
    renderLists();
    const win = page.frame.contentWindow;
    let tries = 0;
    const again = () => {
      if (!pick.on || picked !== was || page.now !== now) return;
      if (chooseItem(was.l, was.i, true)) return;
      if (++tries < 60 && win) { win.requestAnimationFrame(again); return; }
      if (!chooseItem(was.l, was.i)) { unfollow(); picked = null; pick.box.replaceChildren(h("p", { class: "hint" }, "What was picked is gone from the new version's state.")); }
    };
    again();
  };
  const sized = new WeakSet<Document>();
  // Stepping through the page's log (I239e, WORLD-LOG-WINDOW.md §3).
  const stepsBox = h("div", { class: "page-steps" });
  const pageBox = h("div", { class: "page-box" }, page.frame, page.status, pick.box, pick.lists, stepsBox,
    h("div", { class: "acts" },
      page.hushBtn,
      pick.btn,
      h("button", { class: "btn", type: "button", "data-act": "page-restart", title: "Run main again from the start: every cell back to its first value" }, "Restart"),
      h("label", { class: "hint", title: "Outline each text, attribute or part of the page when it runs again, so you can see that only what read a changed cell does" }, page.flashBox, " Outline updates"),
      h("button", { class: "btn", type: "button", "data-act": "page-tab", title: "The page compiled to JavaScript, in a tab of its own" }, "Open in a tab"),
      h("button", { class: "btn", type: "button", "data-act": "page-save", title: "The page compiled to JavaScript as one HTML file that runs anywhere, like ters build-web" }, "Save page"),
      h("button", { class: "btn", type: "button", "data-act": "page-log", title: "This run's log as a JSON file: every event the page's handlers were given and every answer of the world, in order" }, "Save run log")));
  // The page's files: Run's (pageFiles.ts, E321), and when it asks for
  // "files", those as its folder.
  const pageFiles = () => {
    const title = titleOf(doc()), store = pageStore(localStorage, title, host.files());
    return { store, pick: () => Promise.resolve(storedFolder(store, title)) };
  };
  // The program version a page will run for once the edit has drawn.
  let pageSoon: Code | null = null;
  // The page started just after this drawing, once, for this version.
  function startSoon(start: () => void) {
    const want = prog();
    if (pageSoon === want) return;
    pageSoon = want;
    const go = () => {
      if (pageSoon !== want) return;
      pageSoon = null;
      if (prog() !== want || page.for === want) return;
      start();
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => setTimeout(go, 0)); else setTimeout(go, 0);
  }
  function pageSection(info: T.Info | null): HTMLElement | null {
    const main = info && !errorsIn(info) && !holesIn(info) ? pageMain(ownDefs(), info, pres().names) : null;
    if (!main || !info || host.notRun()) { leavePage(); return null; }
    if (page.for !== prog() && page.program === doc().program && !keptPages.has(doc().program)) {
      // An edit to the page's program: the edit draws first and the page runs
      // again just after, so the page's run (2 s in Spacetime) doesn't hold
      // the edit back. Till then the page as it was stays.
      startSoon(() => {
        // What was done on the page goes on in the new version (E279a);
        // after Restart (page.for null) it starts from the beginning.
        const from = page.for ? page.now?.kept ?? null : null;
        if (from && page.now && compiledNow.has(page.now) && hasCoreRuntime()) return compileOver(info, main, from);
        leavePage();
        startPage(info, main, from);
        render();
      });
    } else if (page.for !== prog()) {
      leavePage();
      const kept = keptPages.get(doc().program);
      keptPages.delete(doc().program);
      if (kept?.for === prog() && kept.now) Object.assign(page, kept, { program: doc().program });
      // A program opened: it draws first, and its page's first run (its
      // arithmetic resolved, main run: 170 ms of opening constructions) in
      // a task of its own (E319k).
      // Its arithmetic resolved in a task of its own before that (80 ms of
      // constructions, seeds.ts resolves it too), and drawn again in one
      // after (renderSoon).
      else {
        kept?.now?.stop();
        const begin = () => { startPage(info, main); renderSoon(); };
        startSoon(() => {
          const code = prog();
          if (resolvedKnown(code, info)) return begin();
          resolvedFor(code, info, pres().names);
          setTimeout(() => { if (prog() === code && page.for !== code) begin(); }, 0);
        });
      }
    }
    // Chrome drops every event listener in a frame's document when the frame
    // leaves the page, and this redraw takes the frame out and puts it back.
    // So the page goes back to the document that outlives renders first: its
    // buttons keep their handlers.
    parkPage();
    page.hushBtn.hidden = !page.now?.hush;
    drawSteps();
    // Put back in the frame once the frame is in the page again.
    queueMicrotask(() => {
      const d = page.frame.contentDocument;
      if (!d || !page.root || d.body.contains(page.root)) return;
      // The look a saved page has (page.ts PAGE_BASE), and a frame as tall
      // as the page, up to most of the window; past that it scrolls.
      if (!d.getElementById("lab-base")) d.head.append(Object.assign(d.createElement("style"), { id: "lab-base", textContent: PAGE_BASE }));
      d.body.replaceChildren(page.root);
      if (!sized.has(d)) {
        sized.add(d);
        // What's done on the page is said in the status bar too, as an edit
        // is. Only the bar's text changes: the page is left as it is.
        const say = (note: string) => {
          ui.note = note;
          ui.touched = [];
          ui.refused = false;
          const bar = document.querySelector<HTMLElement>(".status[role=status]");
          if (bar) { bar.textContent = ui.note; bar.className = "status"; }
        };
        // While picking, a canvas's presses go to the pick, ahead of the
        // page's own handlers (taken in capture, before they hear them).
        const toPick = (e: Event) => {
          const c = pick.on ? (e.target as Element).closest?.("canvas") : null;
          if (!c) return;
          e.stopPropagation();
          e.preventDefault();
          if (e.type === "pointerdown") pickAt(c as HTMLCanvasElement, e as MouseEvent);
        };
        for (const t of ["pointerdown", "pointermove", "pointerup", "mousedown", "mousemove", "mouseup", "click", "touchstart", "touchmove", "touchend"]) d.addEventListener(t, toPick, { capture: true, passive: false });
        d.addEventListener("keydown", (e) => { if (pick.on && e.key === "Escape") togglePick(false); }, { capture: true });
        d.addEventListener("click", (e) => {
          const b = (e.target as Element).closest?.("button, a, input[type=checkbox]");
          const label = b?.textContent?.trim() || b?.getAttribute("aria-label");
          if (!label) return;
          say(`Clicked “${label}” on the page.`);
        });
        // And what's typed or set in a field, once it's in (Enter, leaving
        // the field, letting go of a slider).
        d.addEventListener("change", (e) => {
          const f = e.target as HTMLInputElement;
          if (!f.matches?.("input:not([type=checkbox]):not([type=button]), textarea, select")) return;
          const name = f.labels?.[0]?.textContent?.trim() || f.getAttribute("aria-label") || f.placeholder || f.name;
          const what = f.value === "" ? "Emptied" : f.type === "range" || f.tagName === "SELECT" ? `Set ${f.value} in` : `Typed ${f.value} in`;
          say(`${what} ${name ? `“${name}”` : "a field"} on the page.`);
        });
        new ResizeObserver(() => { page.frame.style.height = `${Math.min(Math.max(Math.ceil(d.body.getBoundingClientRect().bottom) + 2, 120), Math.round(innerHeight * 0.7))}px`; }).observe(d.body);
      }
    });
    return pageBox;
  }

  // A page goes on while another program is shown, so coming back finds it
  // as it was: its cells, what was typed. An edit to its program starts it
  // again, as before.
  const keptPages = new Map<Program, { for: Code; root: globalThis.Node | null; now: Preview | null }>();
  const KEPT_PAGES = 3;
  function leavePage() {
    if (page.for && page.program && page.program !== doc().program) {
      // A page left for another program goes on, but silent: nothing plays
      // from a page that isn't shown, and its frames wait (html.ts
      // everyFrame).
      page.now?.hush?.();
      // Out of the frame before the frame goes, so its buttons keep their handlers.
      if (page.root && page.root.ownerDocument !== page.maker) page.maker.body.append(page.maker.adoptNode(page.root));
      keptPages.get(page.program)?.now?.stop();
      // One still showing its last version (E279a) is started again on return.
      keptPages.delete(page.program);
      keptPages.set(page.program, { for: page.deferred ? null as never : page.for, root: page.root, now: page.now });
      // Only the last few go on (I9000: every page left was kept running,
      // its cells and compiled code with it, till the tab ran out of
      // memory); an older one is stopped and starts again on return.
      for (const [p, k] of keptPages) { if (keptPages.size <= KEPT_PAGES) break; k.now?.stop(); k.root?.parentNode?.removeChild(k.root); keptPages.delete(p); }
    } else page.now?.stop();
    page.deferred = false;
    page.now = null;
    page.root = null;
    page.for = null;
  }

  // The interpreted page, with its log kept as a window: the last five
  // minutes or so, from snapshots ten seconds apart (I239b,
  // WORLD-LOG-WINDOW.md), so a page open for an hour keeps no more. With
  // `stepFrom`, built from the compiled page's snapshots and stepped at
  // the log's last event (I239f), running the code as the compiled page
  // runs it (`run`, I255).
  function interpreted(info: T.Info, main: Id, stepFrom?: ReturnType<NonNullable<Preview["stepFrom"]>>, run?: RunCode, drawWithin?: number): Preview {
    return showPage({
      drawWithin, within: UPDATE_MS,
      // A frame as long as a first drawing may take stops it too, and the
      // compiled page, under way, is waited for (frameSlow).
      ...(drawWithin !== undefined ? { frameWithin: drawWithin, tooSlow: frameSlow } : {}),
      log: page.log, window: LOG_WINDOW, stepFrom,
      code: run?.code ?? prog(), info: run?.info ?? info, names: run?.names ?? pres().names, main, program: titleOf(doc()),
      doc: page.maker as unknown as PageDoc, ...pageFiles(), worklet: coreWorkletRuntimes(), recordings: "apps/",
      frame: (f) => requestAnimationFrame(f), ran: flashRan, keepCells: true, stopped: (e) => sayStopped("A handler stopped", e),
      handFrom: stepFrom ? undefined : page.handFrom ?? undefined,
    });
  }
  // `handFrom`: the cells of the page an edit replaced (E279a).
  function startPage(info: T.Info, main: Id, handFrom: Cells["kept"] | null = null) {
    delete page.frame.dataset.compiled;
    page.now?.stop();
    page.now = null;
    page.root = null;
    page.for = prog();
    page.program = doc().program;
    page.status.title = "", page.status.textContent = "";
    page.keepSaid = false;
    page.log = [];
    page.started = { info, main };
    page.handFrom = handFrom;
    page.afresh = false;
    // One that takes longer than DRAW_WITHIN to draw interpreted waits
    // for its compiled page (I307): Countdown solved for 6.6 s on the
    // editor's thread, which nothing could be clicked in meanwhile. A page
    // with sound has no compiled page here, so it draws however long.
    const slow = !hasSound(prog());
    // A shipped example's page was compiled when the site was built
    // (prebuilt.ts): it shows once it's read, and isn't drawn interpreted
    // first (I311: Countdown's took 0.4 s of the editor's thread on
    // opening, to be replaced a moment later). A page with sound is
    // always shown compiled where the editor compiles (E285): drawn
    // interpreted it had no time limit, and the looper's took 19 s of the
    // editor's thread before anything else drew.
    if (hasCoreRuntime() && (!slow || prebuiltHas(prebuiltKey("page", prog(), { main }, pins(), doc().heldReps)))) {
      compilePage(main, true);
      if (!page.now) page.status.title = "", page.status.textContent = "Loading…";
      return;
    }
    try {
      page.now = interpreted(info, main, undefined, undefined, slow ? drawWithin() : undefined);
      page.root = page.now.root as unknown as globalThis.Node;
      if (page.now.handed !== undefined && page.now.handed < 0) { page.afresh = true; afresh(); }
    } catch (e) {
      if (e instanceof NeedsSolver) {
        // Its sound solves: the worklet's runtime with the solver is read
        // first (E280), then the page starts as it would have.
        const want = page.for;
        page.status.title = "", page.status.textContent = "Loading…";
        void loadSolving(e.which).then(() => { if (page.for === want && !page.now) { startPage(info, main, handFrom); render(); } }, (err) => sayStopped("The page stopped", err));
        return;
      }
      if (!(e instanceof TooSlow)) { sayStopped("The page stopped", e); return; }
      page.log = [];
      compilePage(main, true);
      if (!page.now) page.status.title = "", page.status.textContent = "Compiling…", page.status.title = `${e.message}, so it shows when it's compiled`;
      return;
    }
    compilePage(main);
  }
  // The edit's version compiled while the last one's page goes on, and
  // swapped in for it, handed its cells (swapCompiled).
  function compileOver(info: T.Info, main: Id, from: NonNullable<Cells["kept"]>) {
    page.for = prog();
    page.started = { info, main };
    page.handFrom = from;
    page.afresh = false;
    page.deferred = true;
    compilePage(main, true);
    if (page.deferred) page.status.title = "", page.status.textContent = "Compiling…";
    render();
  }
  // The interpreted page's frames took too long: it stops where it is, and
  // the compiled page (compilePage, under way) takes over from it.
  function frameSlow() {
    if (!page.now || compiledNow.has(page.now)) return;
    const was = page.now;
    page.handFrom = was.kept ?? page.handFrom;
    page.now = null;
    page.status.textContent = "Compiling…";
    page.status.title = "Its frames took too long interpreted, so it shows when it's compiled";
    // A compile here under way swaps in when it ends (compileHere).
    if (page.started && page.for === prog() && inFlight?.code !== prog()) compilePage(page.started.main, true);
  }
  // It didn't compile: the last version's compiled page goes on, as the
  // interpreted page would run it many times slower (E320); the next edit
  // that compiles takes over from it. One with no compiled page before it
  // starts interpreted, handed what it can.
  function notDeferred(why = ""): boolean {
    if (!page.deferred || !page.started) return false;
    page.deferred = false;
    if (page.now && compiledNow.has(page.now)) {
      page.status.textContent = "Last version · couldn't compile";
      page.status.title = why ? `This edit couldn't be compiled: ${why}` : "This edit couldn't be compiled";
      return true;
    }
    const { info, main } = page.started;
    page.now?.stop();
    startPage(info, main, page.handFrom);
    renderSoon();
    return true;
  }
  // Said under the page while it shows: this version couldn't take over
  // what was done on the last, so it started from the beginning.
  function afresh() {
    page.status.textContent = "Restarted";
    page.status.title = "The edit added or took away a cell, so the page started from the beginning";
  }
  // A page that didn't draw interpreted in time, and has no compiled page
  // after all: drawn interpreted however long it takes, saying why.
  function interpretAnyway(why: string) {
    const started = page.started;
    if (page.now || !started) return;
    try {
      page.now = interpreted(started.info, started.main);
      page.root = page.now.root as unknown as globalThis.Node;
    } catch (e) { sayStopped("The page stopped", e); return; }
    page.status.title = "", page.status.textContent = why;
    renderSoon();
  }
  // After this render, when called while one draws (startPage is): the
  // page shows only in the side column, so only that is drawn again
  // (E319k: Spacetime's rapidity picture drawn whole was 228 ms).
  const renderSoon = () => setTimeout(() => renderSide(), 0);
  // A stop said under the page: why, and where when the compiled page
  // knows (C143: its stops carry the node and its definition), as Run's
  // panel offers for main (C143f).
  function sayStopped(what: string, e: unknown) {
    // A picture that didn't finish (html.ts `late`) says it all itself.
    if (e instanceof Error && e.name === "PictureLate") { page.status.title = "", page.status.replaceChildren(e.message); return; }
    const at = e && typeof e === "object" ? e as { node?: unknown; def?: unknown; reason?: unknown } : {};
    const why = e instanceof Error ? e.message : at.reason !== undefined ? `aborted: ${String(at.reason)}` : String(e);
    page.status.title = "", page.status.replaceChildren(`${what}: ${sentence(why)}`);
    if (typeof at.node === "string" && typeof at.def === "string" && doc().code.nodes[at.def])
      page.status.append(" ", h("button", { class: "btn mini", type: "button", "data-act": "goto-stop", "data-def": at.def, "data-target": at.node }, "Show where it stopped"));
  }
  // Each time a part of the page runs again, outlined when "Outline updates" is on.
  function flashRan(n: Node_) {
    if (!page.flashBox.checked) return;
    const e = (n as unknown as globalThis.Node).nodeType === Node.ELEMENT_NODE ? n as unknown as HTMLElement : (n as unknown as globalThis.Node).parentElement;
    // A part's own element takes no space (display: contents): its children flash.
    for (const x of e?.tagName === "LAB-PART" ? [...e.children] as HTMLElement[] : e ? [e] : []) {
      x.style.outline = "2px solid #e8a33d";
      setTimeout(() => { x.style.outline = ""; }, 400);
    }
  }

  // The preview runs compiled, as "Open in a tab" does (I97). The evaluator
  // walks the program's tree on every step, which an animation feels: Bounce
  // drew 8 frames a second here and 60 in a tab. So the page shows at once,
  // interpreted, while the same program is compiled off the editor's thread
  // (runWorker.ts, a few seconds for a big one), and the compiled page takes
  // its place when it's ready. What was done on the page meanwhile goes
  // with it: the cells that changed are handed across (cells.ts handOver,
  // I109). Once per version of the program: Restart swaps it in at once. A
  // page with sound stays interpreted, since here its sound plays from the
  // evaluator's page (audio-page.ts), and the status line says so. Runs and inspection don't use the page, so they don't change.
  let compiledPages = new WeakMap<Code, CompiledPage | null>(); // null: it didn't compile
  // The pages showing that are compiled ones.
  const compiledNow = new WeakSet<Preview>();
  // One worker compiles the page's versions, kept between them (G24b,
  // docs/design/editor/HOT-RELOAD.md): its checks and choices are kept in
  // it, so an edit's compile reads the last one's (greenhouse 9.7 s fresh,
  // 4.3 s kept). An edit made while it compiles waits for it, the latest
  // only; one that has gone on for long is stopped, and a fresh worker
  // starts. It's made again after many compiles, which free little. It
  // answers in the order asked, the page as saved too (savedFor).
  let compiling: Worker | null = null;
  let compiles = 0, busySince = 0;
  let next: { code: Code; main: Id } | null = null;
  // What waits for each answer still to come; null to one that was stopped.
  let answers: ((m: CompileSays | null) => void)[] = [];
  // Ended after five minutes of no compile (I4075): it holds 120 MB in Crew.
  let resting: ReturnType<typeof setTimeout> | undefined;
  const LONG_MS = 20_000, COMPILES = 40, WARM_MS = 2000, REST_MS = 300_000;
  function askCompiler(ask: CompileAsk, ...then: ((m: CompileSays | null) => void)[]) {
    if (compiling && compiles >= COMPILES && !answers.length) { compiling.terminate(); compiling = null; }
    if (!compiling) {
      const w = (compiling = newWorker());
      compiles = 0;
      w.onmessage = (e: MessageEvent<CompileSays>) => { if (compiling === w) { answers.shift()?.(e.data); if (!answers.length) { clearTimeout(resting); resting = setTimeout(() => { if (!answers.length) dropCompiler(); }, REST_MS); } } };
      w.onerror = (e) => { e.preventDefault(); if (compiling === w) dropCompiler({ error: e.message || "the compiler failed" }); };
    }
    clearTimeout(resting);
    compiles++;
    answers.push(...then);
    compiling.postMessage(ask);
  }
  function dropCompiler(say: CompileSays | null = null) {
    clearTimeout(resting);
    compiling?.terminate();
    compiling = null;
    busySince = 0;
    const was = answers;
    answers = [];
    was.forEach((f, i) => f(i ? null : say));
  }
  // That compile's program, which Open in a tab waits for (savedFor),
  // settled when it ends either way.
  let inFlight: { code: Code; done: Promise<void>; settle(): void } | null = null;
  const settle = () => { const f = inFlight; inFlight = null; f?.settle(); };
  // `waiting`: nothing interpreted shows, as it drew too slowly.
  function compilePage(main: Id, waiting = false) {
    next = null;
    if (busySince && performance.now() - busySince > LONG_MS) dropCompiler();
    asks++;
    const code = prog();
    if (!hasCoreRuntime()) return interpretAnyway("Interpreted · no compiler here");
    if (!page.now && !waiting) return;
    const made = compiledPages.get(code);
    if (made !== undefined) {
      if (made) swapCompiled(code, made);
      else if (notDeferred()) return;
      else if (!page.now) interpretAnyway("Interpreted · couldn't compile");
      return;
    }
    page.status.title = "", page.status.textContent = "Interpreted · compiling…";
    page.status.title = "The compiled page takes over in a few seconds, keeping what you do on it";
    // A shipped example as shipped was compiled when the site was built
    // (prebuilt.ts, E245): that program, then, and no compiling here.
    const asked = ++asks;
    void prebuilt<CompiledPage>(prebuiltKey("page", code, { main }, pins(), doc().heldReps)).then((got) => {
      if (asked !== asks) return;
      if (!got) return compileHere(code, main);
      compiledPages.set(code, got);
      if (got.saved) savedPages.set(code, got.saved);
      if (page.for === code) swapCompiled(code, got);
      setTimeout(() => { if (page.for === code && !busySince) compileHere(code, main, true); }, WARM_MS);
    });
  }
  let asks = 0;

  // Pause, step back and on, and go on from here: the interpreted page
  // shown as it was after the window's first n events (page.ts Steps,
  // I239c), from the snapshot nearest before. The window keeps about
  // five minutes; the compiled page keeps no snapshots yet, so while it
  // shows there's nothing to step by.
  let stepTimer = 0;
  function stepTo(n: number) {
    const steps = page.now?.steps;
    if (!steps) return;
    const was = steps.at;
    unkeepPictures();
    try { steps.to(Math.max(steps.from(), Math.min(n, steps.events()))); }
    catch (e) {
      // The replay went another way: back to the step it was at, or, from
      // a page going on, on again from its end, nothing dropped.
      sayStopped("Stepping stopped", e);
      try { if (was !== null) steps.to(was); else throw e; }
      catch { steps.at = steps.events(); steps.resume(); page.status.append(" The page goes on; Restart runs it afresh if it doesn't show what it did."); }
    }
    drawSteps();
  }
  // The compiled page keeps snapshots but doesn't step: the interpreted
  // page is built from them, stepped at the log's last event, in its place.
  // Its cells hold the program's values as stored for running (lists as
  // trees on bounce, coreMain.ts checkedForRun), so the interpreted page
  // runs that code too: one written as it was has cons lists there, takes
  // up none of the snapshots and replays from the run's start (I255).
  // The page stops at once; the program stored for running is made in a
  // worker the first time (runCodeAsk.ts, E319j), and the interpreted page
  // is built when it comes.
  function pauseCompiled() {
    const from = page.now?.stepFrom?.(true), started = page.started, now = page.now;
    if (!from || !started || !now) return;
    now.stop();
    const code = page.for ?? prog();
    page.status.title = "", page.status.textContent = "Pausing…";
    stepsBox.replaceChildren();
    // The page built in a task of its own, after the check's, and its
    // arithmetic resolved in one between (E319j: 185 ms of bounce's 313 ms
    // start), as a program's page is when it opens.
    const after = <T>(f: () => T) => new Promise<T>((ok) => setTimeout(() => ok(f())));
    void runCode(code, started.main).then((run) => after(() => { if (page.now === now && !resolvedKnown(run.code, run.info)) resolvedFor(run.code, run.info, run.names); return run; })).then((run) => after(() => run)).then((run) => {
      if (page.now !== now) return;
      pausedAt(started, from, run);
    }, (e) => { if (page.now === now) pauseFailed(e); });
  }
  function pausedAt(started: NonNullable<typeof page.started>, from: NonNullable<ReturnType<NonNullable<Preview["stepFrom"]>>>, run: RunCode) {
    const old = page.root;
    delete page.frame.dataset.compiled;
    try { page.now = interpreted(started.info, started.main, from, run); }
    catch (e) { pauseFailed(e); return; }
    page.root = page.now.root as unknown as globalThis.Node;
    // Why its own picture didn't finish (html.ts `late`, said once) is
    // said when a step takes the kept one off (I494: Back left a blank
    // canvas with nothing said).
    keptSaid = old && keepPictures(old, page.root) ? page.status.textContent ?? "" : "";
    if (old?.parentNode) (old as ChildNode).replaceWith(page.root);
    page.status.title = "", page.status.textContent = "";
    drawSteps();
  }
  // The compiled page's last picture, and its Pick, on the paused page's
  // canvas where its own draw doesn't finish in its time (I476: Lights and
  // panes drawn on the CPU takes the evaluator 11 s a frame, at a quarter
  // of its size). It is the same moment's; a step away takes it off.
  type Drawn = HTMLCanvasElement & { tersFrame?: unknown };
  const keptFrame = new WeakMap<Drawn, unknown>();
  let keptSaid = "";
  const canvases = (n: globalThis.Node) => [...((n as ParentNode).querySelectorAll?.<Drawn>("canvas") ?? [])];
  function keepPictures(from: globalThis.Node, to: globalThis.Node): boolean {
    const was = canvases(from);
    let kept = false;
    canvases(to).forEach((c, i) => {
      const o = was[i];
      if (!o?.tersFrame || c.tersFrame) return;
      kept = true;
      c.width = o.width, c.height = o.height;
      c.getContext("2d")?.drawImage(o, 0, 0);
      c.tersFrame = o.tersFrame;
      keptFrame.set(c, o.tersFrame);
      c.dataset.kept = "";
    });
    return kept;
  }
  function unkeepPictures() {
    for (const c of page.root ? canvases(page.root) : []) {
      if (!("kept" in c.dataset)) continue;
      delete c.dataset.kept;
      // Unless its own draw has finished since.
      if (c.tersFrame !== undefined && c.tersFrame !== keptFrame.get(c)) continue;
      delete c.tersFrame;
      c.getContext("2d")?.clearRect(0, 0, c.width, c.height);
      if (keptSaid) page.status.title = "", page.status.textContent = keptSaid;
    }
    keptSaid = "";
  }
  // A pause that fails says why, and the compiled page goes on from where
  // it stopped, handed its cells as Go on hands them (I476: it started
  // over, and starting cleared what it said).
  function pauseFailed(e: unknown) {
    sayStopped("Couldn't pause the page", e);
    page.keepSaid = true;
    if (page.started) compilePage(page.started.main);
    drawSteps();
  }
  // Whichever page shows when it's pressed.
  function pause() {
    const steps = page.now?.steps;
    if (steps) stepTo(steps.events()); else pauseCompiled();
  }
  function goOn() {
    page.now?.steps?.resume();
    page.status.title = "", page.status.textContent = "";
    drawSteps();
    // The compiled page takes over again, handed the cells as they are now.
    if (page.started && page.for === prog()) compilePage(page.started.main);
  }
  // How far back the window reaches, in its snapshots' seconds.
  function reach(): string {
    // Segments only: a step snapshot (I252) sits inside one.
    const kept = (page.now?.window?.snapshots ?? page.now?.stepFrom?.().snapshots)?.filter((x) => !x.step).length ?? 1;
    const s = Math.max(1, kept) * LOG_WINDOW.seconds, most = LOG_WINDOW.keep * LOG_WINDOW.seconds;
    const say = (t: number) => (t >= 60 ? `${Math.round(t / 6) / 10} min` : `${t} s`);
    return s >= most ? `≈${say(most)}` : `≤ ${say(s)}`;
  }
  function drawSteps() {
    const steps = page.now?.steps;
    if (!page.root) { stepsBox.replaceChildren(); return; }
    const btn = (label: string, title: string, run: () => void, off?: string) => {
      const b = h("button", { class: "btn", type: "button", title: off ? `Can't: ${off}` : title, "aria-disabled": off ? "true" : undefined }, label);
      if (!off) b.addEventListener("click", run);
      return b;
    };
    if (!steps || steps.at === null) {
      const can = steps || page.now?.stepFrom;
      if (!can) { stepsBox.replaceChildren(btn("Pause", "", () => {}, "this page keeps no window of its log to step through")); return; }
      stepsBox.replaceChildren(
        btn("Pause", `Stop the page here, then step back and on through what it was given, ${reach()} back`, pause),
        h("span", { class: "hint", title: "How far back Pause can step, as far as the log's window keeps" }, `Rewind ${reach()}`));
      return;
    }
    const n = steps.events(), at = steps.at, from = steps.from();
    const log = page.now!.window!.log, evs = [...eventsIn(log)];
    const last = at > from ? evs[at - 1] : null;
    const slider = h("input", { type: "range", min: String(from), max: String(n), step: "1", value: String(at), "aria-label": "How many of the window's events the page has been given" }) as HTMLInputElement;
    slider.addEventListener("input", () => {
      cancelAnimationFrame(stepTimer);
      stepTimer = requestAnimationFrame(() => stepTo(Number(slider.value)));
    });
    stepsBox.replaceChildren(
      btn("◀ Back", "The page one event earlier", () => stepTo(at - 1), at > from ? undefined : "this is as far back as the window reaches"),
      slider,
      btn("On ▶", "The page one event later", () => stepTo(at + 1), at < n ? undefined : "this is the last event the page was given"),
      btn("Go on from here", "The page runs again from this moment; what it was given after it is dropped", goOn),
      h("span", { class: "hint", title: "The page hears nothing till it goes on" }, `Paused · event ${at - from} of ${n - from}${last ? ` · ${last.name}` : ""}`));
  }
  // `warm`: a shipped example's page, compiled again only so the worker
  // has its checks when the first edit comes; what it makes is dropped.
  // The page as saved comes after the page (G24c), so the page swaps in
  // without waiting for it.
  function compileHere(code: Code, main: Id, warm = false) {
    if (busySince) { if (!warm) next = { code, main }; return; }
    busySince = performance.now();
    let ended = () => {};
    const mine = warm ? null : (inFlight = { code, done: new Promise<void>((ok) => { ended = ok; }), settle: () => ended() });
    const ends = () => { if (mine && inFlight === mine) settle(); else if (mine) ended(); };
    const done = (m: CompileSays | null) => {
      busySince = 0;
      // The edit made meanwhile, compiled next, if it's still the one shown.
      const then = next;
      next = null;
      if (then) queueMicrotask(() => { if (then.code === prog() && !compiledPages.has(then.code)) compileHere(then.code, then.main); });
      if (warm || m === null || "saved" in m) return void (m === null && ends());
      compiledPages.set(code, "program" in m ? m : null);
      if (!("program" in m)) ends();
      if (page.for !== code) return;
      if ("program" in m) swapCompiled(code, m);
      else if (notDeferred(m.error)) return;
      else if (page.now) page.status.title = "", page.status.textContent = "Interpreted · couldn't compile", page.status.title = m.error;
      else interpretAnyway(`Interpreted, slowly: the page couldn't be compiled (${m.error}).`);
    };
    const saved = (m: CompileSays | null) => {
      if (!warm && m && "saved" in m && m.saved) savedPages.set(code, m.saved);
      ends();
    };
    const ask: CompileAsk = { ...shippedOf(), compilePage: true, preview: true, code: sendCode(code), names: pres().names, pins: pins(), held: Object.entries(doc().heldReps ?? {}), main };
    // A compile that failed answers once: the second isn't waited for.
    askCompiler(ask, (m) => { done(m); if (m && "error" in m && answers[0] === saved) answers.shift(); }, saved);
  }
  // The program printed from the core IR (E244) runs on a fresh copy of its
  // runtime (cli/web.ts corePageRuntime), evaluated here, so the page's
  // elements are made in the same document as the interpreted page's and go
  // into the frame the same way: its script's call of startCorePage is
  // caught, and what it was given mounted here (core-page.ts mountCorePage).
  type Mounted = { root: Node_; cells: Pick<Cells, "write" | "batch">; kept: NonNullable<Cells["kept"]>; window?: LogWindow<PlacedSnapshot>; handed: number; stop(): void; hush?: () => void };
  // The program as the compiled page runs it, its lists and Maps chosen
  // (coreMain.ts checkedForRun), for each version of the program: made in
  // a worker (runCodeAsk.ts, bounce 2 s), then checked here over the groups
  // it sent (bounce 0.3 s), once a version.
  type RunCode = { code: Code; names: Names; info: T.Info; chosen: string[] };
  const runCodes = new WeakMap<Code, Promise<RunCode>>();
  function runCode(code: Code, main: Id): Promise<RunCode> {
    let r = runCodes.get(code);
    if (!r) {
      runCodes.set(code, (r = runCodeInWorker({ ...shippedOf(), code, names: pres().names, pins: pins(), main }).then((m) => {
        addGroups(m.groups);
        return { code: m.code, names: m.names, chosen: m.chosen, info: infer(m.code, m.names) };
      })));
      r.catch(() => runCodes.delete(code));
    }
    return r;
  }
  function swapCompiled(code: Code, made: CompiledPage) {
    // Not while the page is stepped through: it takes over when the page
    // goes on (goOn).
    if (page.now?.steps?.at != null) return;
    type Core = { mountCorePage(...a: unknown[]): Mounted };
    let m: Mounted | undefined;
    try {
      const o = { doc: page.maker, ...pageFiles(), within: UPDATE_MS, frame: (f: () => void) => requestAnimationFrame(f), ran: flashRan, stopped: (e: unknown) => sayStopped("A handler of the compiled page stopped", e), log: page.log, window: LOG_WINDOW, handFrom: (page.deferred ? page.handFrom : page.now?.kept ?? page.handFrom) ?? undefined, handWhole: page.deferred || !page.now?.kept };
      const runtime = pageRuntime(corePageRuntimes(), made.program);
      // A page with sound: its audio thread's script after the worklet's
      // runtime (page.ts coreWorkletFile), its recordings under apps/ (E285).
      const sound = made.sound !== undefined ? pageRuntime(coreWorkletRuntimes(), made.sound) : null;
      // One that solves waits for its runtime to be read (E280).
      if (!runtime || sound === "") { void loadSolving(!runtime ? (sound === "" ? "both" : "page") : "worklet").then(() => { if (compiledPages.get(code) === made && prog() === code) swapCompiled(code, made); }, (err) => sayStopped("The compiled page stopped", err)); return; }
      if (sound !== null) Object.assign(o, { worklet: `${sound}\n${made.sound}`, recordings: "apps/" });
      const core = new Function(`${runtime}\nreturn $core;`)() as Core & Record<string, unknown>;
      let given: unknown[] | null = null;
      new Function("$core", made.program)({ ...core, startCorePage: (...a: unknown[]) => { given = a; } });
      if (!given) throw new Error("the core IR's script started no page");
      const [tables, worlds, defs, name, , nodes] = given as unknown[];
      // Cleared before it mounts: what its first drawing says (a picture
      // that didn't finish, I392) stays.
      const said = { title: page.status.title, text: page.status.textContent ?? "" };
      if (!page.keepSaid) page.status.title = "", page.status.textContent = "";
      page.keepSaid = false;
      try { m = core.mountCorePage(tables, worlds, defs, name, titleOf(doc()), nodes, o); }
      catch (e) { page.status.title = said.title, page.status.textContent = said.text; throw e; }
    } catch (e) {
      m?.stop();
      compiledPages.set(code, null);
      if (notDeferred(e instanceof Error ? e.message : String(e))) return;
      if (!page.now) return interpretAnyway(`Interpreted, slowly: the compiled page stopped (${e instanceof Error ? e.message : String(e)}).`);
      sayStopped("Interpreted: the compiled page stopped", e);
      return;
    }
    const old = page.root;
    page.now?.stop();
    // Its log a window too, which an interpreted page built at its last
    // event steps through (I239f, page.ts showPage stepFrom).
    const mounted = m;
    page.deferred = false;
    writers.set(m.kept, m.cells);
    page.now = { root: m.root, cells: null as never, kept: m.kept, stop: m.stop, hush: m.hush, window: undefined, stepFrom: mounted.window && ((here) => { if (here) mounted.window!.takeHere(); return { firsts: mounted.kept.map((k) => k.first), snapshots: mounted.window!.snapshots }; }) };
    compiledNow.add(page.now);
    // Which page runs, for a test to wait for.
    page.frame.dataset.compiled = "";
    page.root = m.root as unknown as globalThis.Node;
    if (old?.parentNode) (old as ChildNode).replaceWith(page.root);
    // Nothing shown before (one too slow interpreted): put in the frame.
    else renderSoon();
    if (m.handed < 0) page.afresh = true;
    if (page.afresh) afresh();
    drawSteps();
    repick();
  }

  // The page compiled, saved or opened in a tab: printed from the core IR
  // (page.ts savedPageFile, E244), as ters build-web does, only what main
  // reaches. Made off the editor's thread: by the preview's compile, which
  // makes it too, by the site's build for a shipped example, or else by a
  // worker now. Filling it in takes no time.
  let savedPages = new WeakMap<Code, SavedScripts>();
  // A type held or let go in Decisions (E292): the same code compiles
  // otherwise, so what was compiled is forgotten.
  const forgetCompiled = () => { compiledPages = new WeakMap(); savedPages = new WeakMap(); };
  function savedFor(code: Code, main: Id): Promise<SavedScripts> {
    const kept = savedPages.get(code) ?? compiledPages.get(code)?.saved;
    if (kept) return Promise.resolve(kept);
    // The preview's compile of this same code, under way: its page.
    if (inFlight?.code === code) return inFlight.done.then(() => savedFor(code, main));
    return prebuilt<SavedScripts>(prebuiltKey("saved", code, { main }, pins(), doc().heldReps)).then((got) => got ?? new Promise<SavedScripts>((ok, fail) => {
      const ask: CompileAsk = { ...shippedOf(), compilePage: true, saved: true, code: sendCode(code), names: pres().names, pins: pins(), held: Object.entries(doc().heldReps ?? {}), main };
      askCompiler(ask, (m) => (m && "saved" in m && m.saved ? ok(m.saved) : fail(new Error(m && "error" in m ? m.error : "the compile was stopped for a newer edit"))));
    })).then((made) => { savedPages.set(code, made); return made; });
  }

  function savePage(open: boolean) {
    const info = typesOf();
    const main = info && pageMain(ownDefs(), info, pres().names);
    if (!info || !main) return;
    const failed = (why: string) => { ui.note = `The page couldn't be compiled: ${sentence(why)}`; ui.refused = true; render(); };
    if (!hasCoreRuntime()) return failed("this editor has no core IR runtime");
    const code = prog(), title = titleOf(doc()), name = `${slug(title)}.html`;
    // The tab opened now, while the click allows it: one opened when the
    // page is ready may be taken for a popup and blocked. It has no opener,
    // so it runs on a thread of its own: one the editor opened shared the
    // editor's, and a page that draws slowly held the editor too (I513:
    // Lights and panes on the CPU, 5 s for the editor to answer a click).
    // The page is handed to it on a channel it waits on.
    const tab = open ? openTab(title) : null;
    void savedFor(code, main).then(async (made) => {
      // The runtimes with the solver, read if the page or its sound solves (E280).
      if (scriptSolves(made.script) || (made.sound !== undefined && scriptSolves(made.sound))) await loadSolving(scriptSolves(made.script) ? "both" : "worklet");
      const html = savedPageFile(title, made, corePageRuntimes(), coreWorkletRuntimes(), host.files());
      if (tab) return tab.show(html);
      const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      ui.note = `Saved ${name}`;
      render();
    }, (e: unknown) => { const why = e instanceof Error ? e.message : String(e); tab?.fail(`The page couldn't be compiled: ${sentence(why)}`); failed(why); });
  }
  // A tab of its own for a page, saying it is compiling until the page
  // comes; one that never says it's there (a blocked popup) is opened
  // with the page when it comes, once.
  function openTab(title: string) {
    const channel = new BroadcastChannel(`ters-tab-${Math.random().toString(36).slice(2)}`);
    let there = false, waiting: unknown = null;
    channel.onmessage = (e) => { if (e.data !== "there") return; there = true; if (waiting !== null) { channel.postMessage(waiting); channel.close(); } };
    const text = (s: string) => s.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);
    const wait = URL.createObjectURL(new Blob([`<!doctype html><meta charset="utf-8"><title>${text(title)}: compiling</title><body style="font: 15px system-ui; margin: 2em">Compiling ${text(title)}…<script>
const ch = new BroadcastChannel(${JSON.stringify(channel.name)});
ch.onmessage = (e) => { if (e.data === "there") return; ch.close(); if (e.data.page !== undefined) location.replace(URL.createObjectURL(new Blob([e.data.page], { type: "text/html" }))); else document.body.textContent = e.data.failed; };
ch.postMessage("there");
<\/script>`], { type: "text/html" }));
    window.open(wait, "_blank", "noopener");
    setTimeout(() => URL.revokeObjectURL(wait), 60_000);
    const send = (m: { page: string } | { failed: string }) => {
      if (there) { channel.postMessage(m); channel.close(); return; }
      waiting = m;
      setTimeout(() => {
        if (there) return;
        channel.close();
        if ("page" in m) window.open(URL.createObjectURL(new Blob([m.page], { type: "text/html" })), "_blank", "noopener");
      }, 5000);
    };
    return { show: (page: string) => send({ page }), fail: (failed: string) => send({ failed }) };
  }
  // The run's log, saved (C172e): what the page was given and what the
  // world answered it, for a replay to give it again.
  function saveLog() {
    const events = [...eventsIn(page.log)].length, answers = page.log.filter((x) => !isEvent(x) && !x.write).length;
    const url = URL.createObjectURL(new Blob([JSON.stringify(page.log, (_, v) => (v instanceof Uint8Array ? [...v] : v), 1)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug(titleOf(doc()))}-run.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    const left = page.now?.window?.dropped ? " Its earlier part had left the log, which keeps the last five minutes: a replay of this file starts from the page as main draws it, so it may go another way." : "";
    ui.note = `Saved this run's log: ${events} event${events === 1 ? "" : "s"} the page's handlers were given and ${answers} answer${answers === 1 ? "" : "s"} of the world, in order.${left}`;
    render();
  }
  // The page put back in the document that outlives renders, before its
  // frame leaves the page: a redraw that draws the side column a task
  // later (main.ts, E319k) takes the frame out before pageSection runs.
  function parkPage() {
    if (page.root && page.root.ownerDocument !== page.maker) page.maker.body.append(page.maker.adoptNode(page.root));
  }
  return { page, pageSection, pictureSection, savePage, saveLog, forgetCompiled, parkPage, togglePick };
}
