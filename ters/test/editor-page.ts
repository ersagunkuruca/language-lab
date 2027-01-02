// The editor's page without a browser (TESTING.md, T9 and T10): editor/main.ts
// bundled as editor/build.ts bundles it, run on happy-dom's document in
// Node, and a few of Playwright's ways of reaching into a page (locator,
// click, fill, keyboard.press), so a scenario reads as it did in the
// browser smoke. happy-dom (MIT, github.com/capricorn86/happy-dom) has no
// layout: nothing here knows where anything is on screen, so a gesture by
// position (a drag, a drop, a click at a point) stays in the browser check.

import { readFileSync } from "node:fs";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import { HTMLInputElement as PageInput, Window } from "happy-dom";
import { corePageRuntime, coreWorkletRuntime } from "../cli/web.ts";
import { examplesPlugin } from "../../editor/examplesPlugin.ts";

const editor = new URL("../../editor/", import.meta.url).pathname;
// Unminified so a stack names the code, and with no Run worker: Node has
// none, and Run's own path is the browser check's.
const bundle = await build({
  entryPoints: [editor + "main.ts"], bundle: true, format: "iife", target: "es2022", write: false,
  plugins: [examplesPlugin(JSON.parse(readFileSync(editor + "examples.json", "utf8")))],
  define: { CORE_PAGE_RUNTIME: JSON.stringify(await corePageRuntime()), RUN_WORKER: '""', CORE_WORKLET_RUNTIME: JSON.stringify(await coreWorkletRuntime()), CORE_PAGE_PLAIN_RUNTIME: JSON.stringify(await corePageRuntime(true)), CORE_WORKLET_PLAIN_RUNTIME: JSON.stringify(await coreWorkletRuntime(true)), CHECKS_KEY: '"test"' },
});

// The checks a page keeps in the browser (editor/checkStore.ts), kept here
// for the process, as a browser keeps them between visits: each page after
// a file's first reads the library's check and its resolved arithmetic
// back, not made again (T14: about 5 s of each page). Only what checkStore
// asks of IndexedDB: one store, put, and a cursor over it.
const keptChecks = new Map<string, unknown>();
// What is kept so far: the page writes them when it is idle, one every 200 ms.
export const checksKept = () => [...keptChecks.keys()];
const later = (f: () => void) => void setTimeout(f, 0);
const indexedDB = {
  open() {
    const db = {
      transaction() {
        const tx = { oncomplete: null as (() => void) | null, onerror: null, onabort: null, objectStore: () => store };
        const done = () => later(() => tx.oncomplete?.());
        const store = {
          put(v: unknown, k: string) { keptChecks.set(k, structuredClone(v)); done(); },
          openCursor() {
            const keys = [...keptChecks.keys()];
            const req: { result: unknown; onsuccess: (() => void) | null } = { result: null, onsuccess: null };
            const step = () => {
              const k = keys.shift();
              req.result = k === undefined ? null : { key: k, value: structuredClone(keptChecks.get(k)), delete: () => void keptChecks.delete(k), continue: () => queueMicrotask(step) };
              req.onsuccess?.();
              if (k === undefined) done();
            };
            later(step);
            return req;
          },
        };
        return tx;
      },
    };
    const req = { result: db, onsuccess: null as (() => void) | null, onupgradeneeded: null, onerror: null, onblocked: null };
    later(() => req.onsuccess?.());
    return req;
  },
};
const js = bundle.outputFiles[0].text;
// The page without its script and the web fonts, which happy-dom would fetch.
const html = readFileSync(editor + "page.html", "utf8").replace("<script>/*SCRIPT*/</script>", "").replace(/<link[^>]*fonts\.googleapis[^>]*>/g, "");

// A closed page is garbage, but Node leaves it until its heap is nearly
// full: draws.test.ts, 48 pages, grew to 7.4 GB and slowed as it did, on a
// runner with 16 GB and four files at once. Collected as each page closes,
// it stays under 2 GB.
setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc") as () => void;

type El = HTMLElement;
type Text = string | RegExp;
const matches = (t: string, want: Text) => typeof want === "string" ? t.includes(want) : want.test(t);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// A field built with its value has the cursor at the start, as in a browser
// (happy-dom has it at the end, which hid I9003). Every page has the same
// prototype, so this is done once: done as each page opened, each wrapped
// the one before and kept it, and draws.test.ts ran out of memory.
const setAttribute = PageInput.prototype.setAttribute;
PageInput.prototype.setAttribute = function (name, value) {
  setAttribute.call(this, name, value);
  if (name === "value" && this.selectionStart !== null) this.setSelectionRange(0, 0);
};

// What is kept of each program (editor/keptPrograms.ts), and the whole of it
// as another visit finds it.
export const keptDocs = (window: Window) => Object.fromEntries(Object.entries(everyKept(window)).filter(([k]) => k.startsWith(`${KEPT}:`)).map(([k, t]) => [k.slice(KEPT.length + 1), JSON.parse(t).doc]));
export const everyKept = (window: Window): Record<string, string> => Object.fromEntries(Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i)!).filter((k) => k.startsWith(KEPT)).map((k) => [k, window.localStorage.getItem(k)!]));
const KEPT = "projectional-editor-v5";

// A fresh editor. `saved` is what an earlier visit left in localStorage.
export function openEditor(saved?: string, kept: Record<string, string> = {}) {
  const window = new Window({ url: "http://localhost/index.html", width: 1400, height: 1000, settings: { disableJavaScriptFileLoading: true, disableCSSFileLoading: true } });
  const errors: string[] = [];
  const w = window as unknown as Record<string, unknown> & { HTMLCanvasElement: { prototype: { getContext: unknown } } };
  window.console.error = (...a: unknown[]) => errors.push(a.map((x) => x instanceof Error ? x.stack ?? x.message : String(x)).join(" "));
  window.addEventListener("error", (e) => { const { error, message } = e as unknown as { error?: Error; message?: string }; errors.push(String(error?.stack ?? message)); });
  // What Node has and happy-dom doesn't pass on, a worker that never
  // answers, and no canvas to draw on (a shader's preview says so).
  w.structuredClone = structuredClone;
  w.indexedDB = indexedDB;
  // No server: what the page fetches beside itself (prebuilt.ts's compiled
  // examples) isn't there, as when the editor is opened from a file. happy-dom
  // would ask port 80 and report the refused connection as the page's error.
  w.fetch = async () => new (window.Response as unknown as typeof Response)("", { status: 404 });
  // Each one is kept, so a scenario can answer for it (workers, below).
  const workers: { onmessage: ((e: { data: unknown }) => void) | null; asked: unknown[]; ended: boolean }[] = [];
  w.Worker = class { onmessage = null; onerror = null; asked: unknown[] = []; ended = false; constructor() { workers.push(this as never); } postMessage(m: unknown) { this.asked.push(m); } terminate() { this.ended = true; } addEventListener() {} };
  w.HTMLCanvasElement.prototype.getContext = () => null;
  // No layout: scrolling into view does nothing, and the graph's pan and
  // zoom is none (the pointer's place is its place in the graph).
  const proto = (window.Element as unknown as { prototype: Record<string, unknown> }).prototype;
  proto.scrollIntoView = proto.scrollIntoViewIfNeeded = () => {};
  const svg = window as unknown as Record<string, { prototype: object } | undefined>;
  Object.defineProperty((svg.SVGGraphicsElement ?? svg.SVGElement)!.prototype, "transform", { configurable: true, get: () => ({ baseVal: { consolidate: () => null } }) });
  window.localStorage.clear();
  if (saved) window.localStorage.setItem("projectional-editor-v5", saved);
  for (const [k, v] of Object.entries(kept)) window.localStorage.setItem(k, v);
  window.document.body.innerHTML = html;
  window.eval(js);
  const doc = window.document as unknown as Document;

  const fire = (el: Element, type: string, init: Record<string, unknown> = {}) => {
    const Ctor = /^(pointer)/.test(type) ? window.PointerEvent : /^(mouse|click|contextmenu|dblclick)/.test(type) ? window.MouseEvent : /^key/.test(type) ? window.KeyboardEvent : /^focus|^blur/.test(type) ? window.FocusEvent : window.Event;
    el.dispatchEvent(new (Ctor as unknown as typeof Event)(type, { bubbles: true, cancelable: true, composed: true, ...init }) as Event);
  };
  // A click as a person makes it: pointer and mouse down and up, then click
  // (or the context menu, for the right button), at the middle of nowhere.
  const press = (el: Element, right = false) => {
    const button = right ? 2 : 0;
    fire(el, "pointerdown", { button, isPrimary: true, pointerId: 1, pointerType: "mouse" });
    fire(el, "mousedown", { button });
    (el as El).focus?.();
    fire(el, "pointerup", { button, isPrimary: true, pointerId: 1, pointerType: "mouse" });
    fire(el, "mouseup", { button });
    if (right) fire(el, "contextmenu", { button });
    else if (typeof (el as El).click === "function") (el as El).click();
    else fire(el, "click", { button });
  };

  // Playwright's :text-is("…") (the whole text) and :has-text("…") (part
  // of it), which CSS lacks: the elements they match are marked first.
  const pseudo = (selector: string) => {
    let n = 0;
    return selector.replace(/:(text-is|has-text|text)\((["'])(.*?)\2\)/g, (_, kind: string, _q: string, want: string) => {
      const mark = `data-pw-${n++}`;
      for (const e of doc.querySelectorAll(`[${mark}]`)) e.removeAttribute(mark);
      for (const e of doc.querySelectorAll("*")) {
        const t = (e.textContent ?? "").trim();
        if (kind === "text-is" ? t === want : kind === "text" ? t.toLowerCase().includes(want.toLowerCase()) : t.includes(want)) e.setAttribute(mark, "");
      }
      return `[${mark}]`;
    });
  };
  // No layout, so every element gets a box of its own, a small square in a
  // grid in the order it is first asked for, and a point finds the element
  // whose box it is in. A drag from one element to another then reaches the
  // element it was meant for; whatever compares places on screen is the
  // browser check's.
  const boxed: Element[] = [], boxes = new WeakMap<Element, number>();
  const boxOf = (el: Element) => {
    let i = boxes.get(el);
    if (i === undefined) { i = boxed.push(el) - 1; boxes.set(el, i); }
    const x = 20 + (i % 60) * 20, y = 20 + Math.floor(i / 60) * 20;
    return { x, y, width: 10, height: 10, left: x, top: y, right: x + 10, bottom: y + 10 };
  };
  const at = (x: number, y: number) => boxed.find((el) => { const b = boxOf(el); return el.isConnected && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom; }) ?? null;
  (window.Element as unknown as { prototype: { getBoundingClientRect(): unknown } }).prototype.getBoundingClientRect = function (this: Element) { return { ...boxOf(this), toJSON() {} }; };
  (doc as unknown as { elementFromPoint(x: number, y: number): Element | null }).elementFromPoint = at;
  // A function run in the page, as Playwright's evaluate does.
  const inPage = <T,>(f: (...a: never[]) => T) => window.eval(`(${f.toString()})`) as (...a: unknown[]) => T;
  let pointer = { x: 0, y: 0 }, downOn: Element | null = null;
  const fireAt = (type: string, init: Record<string, unknown> = {}) => {
    const el = at(pointer.x, pointer.y) ?? doc.body;
    fire(el, type, { clientX: pointer.x, clientY: pointer.y, isPrimary: true, pointerId: 1, pointerType: "mouse", ...init });
    return el;
  };
  const mouse = {
    async move(x: number, y: number, o: { steps?: number } = {}) {
      const from = pointer, steps = o.steps ?? 1;
      for (let i = 1; i <= steps; i++) {
        pointer = { x: from.x + ((x - from.x) * i) / steps, y: from.y + ((y - from.y) * i) / steps };
        fireAt("pointermove", { buttons: downOn ? 1 : 0 }); fireAt("mousemove");
      }
      await settle();
    },
    async down(o: { button?: "right" } = {}) { const button = o.button === "right" ? 2 : 0; downOn = fireAt("pointerdown", { button, buttons: 1 }); fireAt("mousedown", { button }); await settle(); },
    async up(o: { button?: "right" } = {}) {
      const button = o.button === "right" ? 2 : 0;
      const el = fireAt("pointerup", { button }); fireAt("mouseup", { button });
      if (el === downOn) fireAt(button ? "contextmenu" : "click", { button });
      downOn = null;
      await settle();
    },
    async click(x: number, y: number, o: { button?: "right" } = {}) { await this.move(x, y); await this.down(o); await this.up(o); },
    async wheel() {},
  };
  class Locator {
    selector: string; text?: Text; pick: (els: El[]) => El[]; within?: Locator;
    constructor(selector: string, text?: Text, pick: (els: El[]) => El[] = (e) => e, within?: Locator) {
      this.selector = selector; this.text = text; this.pick = pick; this.within = within;
    }
    all(): El[] {
      const roots: ParentNode[] = this.within ? this.within.all() : [doc];
      const selector = pseudo(this.selector);
      let els = roots.flatMap((r) => [...r.querySelectorAll(selector)] as El[]);
      if (this.text !== undefined) els = els.filter((e) => matches(e.textContent ?? "", this.text!));
      return this.pick(els);
    }
    first() { return new Locator(this.selector, this.text, (e) => this.pick(e).slice(0, 1), this.within); }
    last() { return new Locator(this.selector, this.text, (e) => this.pick(e).slice(-1), this.within); }
    nth(i: number) { return new Locator(this.selector, this.text, (e) => this.pick(e).slice(i, i + 1), this.within); }
    locator(selector: string, o: { hasText?: Text } = {}) { return new Locator(selector, o.hasText, undefined, this); }
    async count() { return this.all().length; }
    // As Playwright's: waits for the element, and fails if it never comes.
    async one(timeout = 2000): Promise<El> {
      for (let t = 0; ; t += 20) {
        const el = this.all()[0];
        if (el) return el;
        if (t >= timeout) throw new Error(`no ${this.selector}${this.text ? ` with ${this.text}` : ""}`);
        await sleep(20);
      }
    }
    async click(o: { button?: "right"; timeout?: number } = {}) { press(await this.one(o.timeout), o.button === "right"); await settle(); }
    async fill(value: string, o: { timeout?: number } = {}) {
      const el = await this.one(o.timeout) as HTMLInputElement;
      el.focus(); el.value = value;
      fire(el, "input"); fire(el, "change");
      await settle();
    }
    async selectOption(v: string | { label: string }, o: { timeout?: number } = {}) {
      const el = await this.one(o.timeout) as HTMLSelectElement;
      const opt = [...el.options].find((op) => typeof v === "string" ? op.value === v : op.textContent?.trim() === v.label);
      if (!opt) throw new Error(`no option ${JSON.stringify(v)}`);
      el.value = opt.value;
      fire(el, "input"); fire(el, "change");
      await settle();
    }
    async dispatchEvent(type: string, init: Record<string, unknown> = {}, o: { timeout?: number } = {}) { fire(await this.one(o.timeout), type, init); await settle(); }
    async focus() { (await this.one()).focus(); }
    tap(o: { timeout?: number } = {}) { return this.click(o); }
    async scrollIntoViewIfNeeded() { await this.one(); }
    async check(o: { timeout?: number } = {}) { const el = await this.one(o.timeout) as HTMLInputElement; if (!el.checked) await this.click(o); }
    async press(key: string, o: { timeout?: number } = {}) { (await this.one(o.timeout)).focus(); await keyboard.press(key); }
    async isDisabled(o: { timeout?: number } = {}) { const e = await this.one(o.timeout); return e.hasAttribute("disabled") || e.getAttribute("aria-disabled") === "true"; }
    async isChecked(o: { timeout?: number } = {}) { return (await this.one(o.timeout) as HTMLInputElement).checked; }
    async inputValue(o: { timeout?: number } = {}) { return (await this.one(o.timeout) as HTMLInputElement).value; }
    async allTextContents() { return this.all().map((e) => e.textContent ?? ""); }
    async boundingBox() { const b = boxOf(await this.one()); return { x: b.x, y: b.y, width: b.width, height: b.height }; }
    // As Playwright's: run in the page, given the element(s) and the argument.
    async evaluate<T, A = any>(f: (el: HTMLElement, arg: A) => T, arg?: A) { return inPage(f as (...a: never[]) => T)(await this.one(), arg); }
    async evaluateAll<T, A = any>(f: (els: HTMLElement[], arg: A) => T, arg?: A) { return inPage(f as (...a: never[]) => T)(this.all(), arg); }
    async innerText(o: { timeout?: number } = {}) { const el = await this.one(o.timeout); return el.innerText ?? el.textContent ?? ""; }
    async textContent() { return (await this.one()).textContent; }
    async allInnerTexts() { return this.all().map((e) => e.innerText ?? e.textContent ?? ""); }
    async getAttribute(name: string, o: { timeout?: number } = {}) { return (await this.one(o.timeout)).getAttribute(name); }
    async isVisible() { return this.all().length > 0; }
    async waitFor(o: { timeout?: number; state?: "attached" | "detached" } = {}) {
      if (o.state === "detached") { for (let t = 0; this.all().length; t += 20) { if (t >= (o.timeout ?? 2000)) throw new Error(`${this.selector} stayed`); await sleep(20); } return; }
      await this.one(o.timeout);
    }
  }
  // Lets the page's own timers and promises run after a gesture.
  const settle = () => sleep(0);
  const KEYS: Record<string, string> = { Escape: "Escape", Enter: "Enter", Tab: "Tab", F10: "F10", ArrowDown: "ArrowDown", ArrowUp: "ArrowUp", ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight", Delete: "Delete", Backspace: "Backspace" };
  const keyboard = {
    async press(combo: string) {
      const parts = combo.split("+"), key = parts.pop()!;
      const mods = { shiftKey: parts.includes("Shift"), ctrlKey: parts.includes("Control"), metaKey: parts.includes("Meta"), altKey: parts.includes("Alt") };
      const at = (doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : doc.body) as Element;
      fire(at, "keydown", { key: KEYS[key] ?? key, ...mods });
      fire(at, "keyup", { key: KEYS[key] ?? key, ...mods });
      await settle();
    },
    // Into the field that has the keyboard at each key, where its cursor
    // is, as a browser does: a redraw can build the field again between two.
    async type(text: string, o: { delay?: number } = {}) {
      for (const ch of text) {
        const at = doc.activeElement as HTMLInputElement | null;
        if (!at) break;
        fire(at, "keydown", { key: ch });
        if ("value" in at) {
          const from = at.selectionStart ?? at.value.length, to = at.selectionEnd ?? from;
          at.value = at.value.slice(0, from) + ch + at.value.slice(to);
          if (at.selectionStart !== null) at.setSelectionRange(from + 1, from + 1);
          fire(at, "input");
        }
        fire(at, "keyup", { key: ch });
        if (o.delay) await sleep(o.delay);
      }
      await settle();
    },
  };
  return {
    doc, errors, keyboard, mouse, window, workers,
    evaluate: <T,>(f: (arg?: never) => T, arg?: unknown) => inPage(f)(arg),
    locator: (selector: string, o: { hasText?: Text } = {}) => new Locator(selector, o.hasText),
    texts: (selector: string) => [...doc.querySelectorAll(selector)].map((e) => e.textContent ?? ""),
    close: async () => { await window.happyDOM.abort(); await window.happyDOM.close(); await sleep(0); collect(); },
  };
}
export type EditorPage = ReturnType<typeof openEditor>;
