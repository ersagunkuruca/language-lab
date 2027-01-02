// What only a real browser shows, once a night (TESTING.md T8 to T11):
// places on screen, scrolling, drags that depend on where things are, the
// phone layout, Run in a worker, a page in its iframe and Save page, and
// reactive.html. Per program: its first definition's keyboard, menus,
// Tidy, the map and folding. Every definition drawn is test/draws.test.ts
// and the editing gestures are test/editing-scenarios.ts, both in Node and per
// change. A scenario that passes there moves there.
//
//   npm run build-editor && npm run smoke [-- url of another build]
//
// It uses the Chromium in CHROMIUM if set, otherwise the installed Chrome.

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
// playwright-core is ters/'s dev dependency; the editor has none of its own.
import playwright from "../ters/node_modules/playwright-core/index.js";
import type { Page } from "../ters/node_modules/playwright-core/index.js";
const { chromium } = playwright;
import { Lang } from "../ters/src/lang/dsl.ts";
import { base, baseNames } from "../ters/src/lang/load.ts";
import { B } from "../ters/src/prelude.ts";
import { toFile } from "../ters/src/files.ts";

const page = process.argv[2] ?? new URL("../index.html", import.meta.url).href;
// The last things asked of the browser, for a smoke that gets stuck (L434).
const asked: string[] = [];
const logger = { isEnabled: (name: string) => name === "api", log: (_: string, __: string, m: string | Error) => { asked.push(`${((Date.now() - began) / 1000).toFixed(1)} s ${String(m).slice(0, 200)}`); if (asked.length > 30) asked.shift(); } };
const began = Date.now();
const browser = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: "chrome" }), logger });
const errors: string[] = [];
// No step waits forever (I367): Playwright's own wait has no end, so one
// whose element never came (a graph not drawn) held the nightly's browser
// job until its limit with nothing said; past this it throws, and the
// smoke says where.
const STEP_MS = 30_000;
// The tab's JavaScript heap after every program was opened (I9000).
const HEAP_MOST = 300e6;
async function contextOf(o?: Parameters<typeof browser.newContext>[0]) { const c = await browser.newContext(o); c.setDefaultTimeout(STEP_MS); return c; }
async function pageOf(o?: Parameters<typeof browser.newPage>[0]) { const c = await contextOf(o), p = await c.newPage(); p.on("close", () => void c.close()); return p; }
let where = "loading";
// Where it is, each minute, and a stop that says where (I367: on a runner
// it once used the browser job's whole 45 minutes and printed nothing, the
// smoke's few lines only coming at its end). Here it takes about 11.
const SMOKE_LIMIT = Number(process.env.SMOKE_LIMIT ?? 32 * 60);
const elapsed = () => Math.round((Date.now() - began) / 1000);
// Stuck at one place three minutes, it says what the page's thread is
// doing (I367: on a runner it stopped at board's main for half an hour,
// and here board passes, alone or with the CPU six times slower).
// (The debugger is enabled when the page opens: enabled on a thread
// already stuck, Chromium closes the page.)
type Session = Awaited<ReturnType<ReturnType<Page["context"]>["newCDPSession"]>>;
let watched: Session | null = null, lastWhere = "", sameFor = 0;
setInterval(() => {
  console.log(`${elapsed()} s: ${where}`);
  sameFor = where === lastWhere ? sameFor + 1 : 0;
  lastWhere = where;
  if (sameFor === 3 && watched) void stuckAt(watched);
}, 60_000).unref();
async function stuckAt(cdp: Session) {
  console.log(`stuck at ${where}; last asked of the browser:\n  ${asked.join("\n  ")}`);
  try {
    const paused = new Promise<{ callFrames: { functionName: string; url: string; location: { lineNumber: number } }[] }>((r) => cdp.once("Debugger.paused", r as never));
    await cdp.send("Debugger.pause");
    const got = await Promise.race([paused, new Promise<null>((r) => setTimeout(() => r(null), 10_000))]);
    if (!got) {
      const said = await cdp.send("Runtime.evaluate", { expression: `[...document.querySelectorAll(".status, .status-line, .run pre.out")].map((e) => e.textContent).join(" | ").slice(0, 600)`, returnByValue: true }).catch((e: Error) => ({ result: { value: e.message } }));
      console.log(`stuck at ${where}: the page's thread is idle; it shows: ${JSON.stringify((said as { result: { value: unknown } }).result.value)}`);
    } else {
      console.log(`stuck at ${where}: the page's thread is in\n${got.callFrames.slice(0, 25).map((f) => `  ${f.functionName || "(anonymous)"} ${f.url.split("/").pop()}:${f.location.lineNumber + 1}`).join("\n")}`);
      await cdp.send("Debugger.resume");
    }
  } catch (e) {
    console.log(`stuck at ${where}: couldn't ask the page (${(e as Error).message})`);
  }
  // Nothing goes on after three minutes at one place, in the ten nights it
  // happened: it stops here, not at its limit half an hour later.
  console.error([`stopped at ${where} after ${elapsed()} s: stuck`, ...errors].join("\n\n"));
  process.exit(1);
}
for (const e of ["uncaughtException", "unhandledRejection"] as const) process.on(e, (err) => {
  console.error([`stopped at ${where} after ${elapsed()} s: ${err instanceof Error ? err.message : String(err)}`, ...errors].join("\n\n"));
  process.exit(1);
});
setTimeout(() => {
  console.error([`stopped at ${where} after ${elapsed()} s`, ...errors].join("\n\n"));
  process.exit(1);
}, SMOKE_LIMIT * 1000).unref();
// What a step shows comes after the editor's next tasks, later on a slow
// machine: asked again until it holds or `ms` pass, not read once.
async function soon(holds: () => Promise<boolean>, ms = 5000): Promise<boolean> {
  for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 100))) {
    if (await holds().catch(() => false)) return true;
    if (Date.now() > end) return false;
  }
}
let defs = 0;

async function visit(saved: string | null, only?: string) {
  const context = await contextOf({ viewport: { width: 1400, height: 1000 } });
  if (saved) await context.addInitScript((s) => localStorage.setItem("projectional-editor-v5", s), saved);
  const p = await context.newPage();
  watched = await context.newCDPSession(p);
  await watched.send("Debugger.enable");
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  p.on("console", (m) => { if (m.type() === "error") errors.push(`${where}: ${m.text()}`); });
  const click = async (selector: string, i = 0) => {
    const el = p.locator(selector).nth(i);
    if (await el.count()) await el.click({ timeout: 500 }).catch(() => {});
  };
  await p.goto(page);
  // A slow machine may draw the picker after the page loads.
  await p.locator('[data-set="program"]').first().waitFor({ timeout: 60000 }).catch(() => {});
  const programs = await p.locator('[data-set="program"]').allInnerTexts();
  if (programs.length < 2) errors.push(`only ${programs.length} programs in the picker`);
  for (const [i, program] of programs.entries()) {
    if (only && program !== only) continue;
    where = `${saved ? "saved by an older editor: " : ""}${program}`;
    await click('[data-set="program"]', i);
    // Its definitions once it's open: read at once, on a slow runner they
    // were the last program's, and each step after went to that one.
    if (!(await soon(async () => (await p.locator('[data-set="program"]').nth(i).getAttribute("aria-expanded")) === "true", STEP_MS))) errors.push(`${where}: clicked in the picker, it didn't open`);
    const names = await p.locator("[data-def]").allInnerTexts();
    for (const [j, def] of names.entries()) {
      // Every definition is drawn in Node (test/draws.test.ts); here only
      // what a browser adds: the first one's gestures, and Run in a worker.
      if (j > 0 && !(i === 0 && def.trim() === "main")) continue;
      where = `${saved ? "saved by an older editor: " : ""}${program} / ${def}`;
      await click("[data-def]", j);
      // A list reads as a list in the blocks too, however tall its items.
      const blocks = await p.locator(".blocks-wrap").first().innerText({ timeout: 500 }).catch(() => "");
      if (/^\s*cons\($/m.test(blocks) && /\bnil\b/.test(blocks)) errors.push(`${where}: a list shows as cons(…) in the blocks`);
      await click('[data-act="t-run"]');
      // Run goes to a worker, and what it printed comes back.
      if (i === 0 && def.trim() === "main" && await p.locator('[data-act="t-stop"], [data-act="t-run"]').count()) {
        await p.locator('[data-act="t-run"]').waitFor({ timeout: 10000 }).catch(() => errors.push(`${where}: Run didn't finish in 10 s`));
        const out = await p.locator(".run pre.out").innerText({ timeout: 500 }).catch(() => "");
        if (!out || out === "Running…") errors.push(`${where}: Run showed nothing`);
      }
      await click('[data-act="t-values"]');
      await stopped(p);
      // Its first nodes, where a click reaches them: a frame is mostly under
      // its contents, and waiting for it to come out from under them cost
      // half a second a try.
      for (let k = 0; k < 6; k++) {
        const at = await p.locator(".p-graph [data-id]").evaluateAll((els, k) => els.flatMap((e) => {
          const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
          return document.elementFromPoint(x, y)?.closest("[data-id]") === e ? [[x, y]] : [];
        })[k], k);
        if (!at) break;
        await p.mouse.click(at[0], at[1]);
      }
      // The graph's menu, and the gestures it offers that only change the
      // layout: once per program, on its first definition.
      if (j === 0) {
        // The keyboard reaches the program: Tab from the blocks selects a part.
        if (await p.locator(".blocks-wrap").count()) {
          // From the last part Tab leaves the program, so step back instead;
          // from the only part both leave, and it is selected already. The
          // parts are the ones Tab steps through: no glyphs, no head, not
          // the definition itself.
          // Which is selected is read with them, at once: asked for with a
          // time limit, a slow runner gave none, Tab on the last part left
          // the program, and Shift+F10 had no part to open a menu for (I4032).
          const [ids, at] = await p.locator(".blocks-wrap").first().evaluate((blocks) => {
            const els = [...blocks.querySelectorAll<HTMLElement>("[data-id]:not(.op):not(.head)")], own = els.find((e) => e.classList.contains("def"))?.dataset.id;
            return [[...new Set(els.map((e) => e.dataset.id))].filter((id) => id !== own), blocks.querySelector<HTMLElement>(".sel[data-id]")?.dataset.id ?? null] as const;
          });
          await p.locator(".blocks-wrap").first().focus();
          if (!(ids.length === 1 && at === ids[0])) await p.keyboard.press(at && at === ids.at(-1) ? "Shift+Tab" : "Tab");
          if (!(await p.locator(".blocks-wrap .sel").count())) errors.push(`${where}: Tab in the blocks selected nothing`);
          // Shift+F10 opens the selected part's menu, and Escape closes it.
          await p.keyboard.press("Shift+F10");
          if (!(await p.locator(".ctx-menu").count())) errors.push(`${where}: Shift+F10 opened no menu`);
          await p.keyboard.press("Escape");
          await p.keyboard.press("Escape");
        }
        // A program's graph is drawn a task after it opens and fitted in
        // the frame after (E319k): the empty spot is picked once it's still.
        await p.locator(".p-graph svg.canvas g.world > *").first().waitFor({ timeout: 5000 }).catch(() => {});
        await p.waitForTimeout(200);
        const svg = p.locator(".p-graph svg.canvas");
        const bb = await svg.boundingBox();
        if (bb) {
          // Each time from the menu once it shows, opened on the canvas
          // itself where nothing is drawn: the corner can be under the zoom
          // buttons or a node, whose menus have no Tidy.
          // A place found empty can be drawn over by the time it's clicked
          // (the graph still drawing): then the place is looked for again.
          const tidy = async () => {
            const item = p.locator('.ctx-item[data-menu="tidy-all"]').first();
            for (let tries = 0; tries < 3; tries++) {
              const [x, y] = await svg.evaluate((s) => {
                const r = s.getBoundingClientRect();
                for (let y = r.bottom - 8; y > r.top; y -= 12) for (let x = r.left + 8; x < r.right; x += 12) if (document.elementFromPoint(x, y) === s) return [x, y];
                return [r.left + 8, r.bottom - 8];
              });
              await p.mouse.click(x, y, { button: "right" });
              if (await item.waitFor({ timeout: 5000 }).then(() => true, () => false)) { await item.click(); return true; }
              await p.keyboard.press("Escape");
            }
            errors.push(`${where}: the graph's menu has no Tidy everything`);
            return false;
          };
          // Tidy everything is one layout: doing it again moves nothing (BACKLOG E106).
          if (await tidy() && await tidy() && !(await soon(async () => /^Already tidy/.test(await p.locator(".status").innerText())))) errors.push(`${where}: tidying twice moved nodes: ${await p.locator(".status").innerText()}`);
          // The map, when part of the graph is out of the window.
          if (await p.locator(".p-graph .minimap").isVisible().catch(() => false)) {
            // Drawn with the graph's own colours: a frame there was once black.
            const black = await p.locator(".p-graph .minimap .rg").evaluateAll((els) => els.filter((e) => getComputedStyle(e).fill === "rgb(0, 0, 0)").length);
            if (black) errors.push(`${where}: ${black} frames in the map are black`);
            await click(".p-graph .minimap");
          }
          await click(".p-graph .reroute:not(.silent)");
          await p.locator(".p-graph .reroute:not(.silent)").first().click({ button: "right", timeout: 500 }).catch(() => {});
          await click('.ctx-item[data-menu="named"]');
          // A frame folded into one box, and unfolded. Some start folded
          // (I43), and an unfolded frame shows the folded ones inside it, so
          // it follows one frame's toggle rather than counting boxes: an
          // open one (unfolded first if all start folded) folds, then opens.
          if (await p.locator(".p-graph [data-fold]").count()) {
            const toggles = () => p.locator(".p-graph [data-fold]").evaluateAll((es) => es.map((e) => [e.getAttribute("data-fold")!, e.querySelector("title")?.textContent ?? ""] as const));
            const isOpen = async (id: string) => (await toggles()).some(([f, t]) => f === id && t.startsWith("Fold"));
            // A toggle gone is said, not thrown: a throw ended the whole smoke.
            const toggle = (id: string) => p.locator(`.p-graph [data-fold="${id}"]`).first().dispatchEvent("click", undefined, { timeout: 5000 }).catch(() => errors.push(`${where}: frame ${id}'s fold toggle went away`));
            let id = (await toggles()).find(([, t]) => t.startsWith("Fold"))?.[0];
            if (!id) { id = (await toggles())[0][0]; await toggle(id); }
            if (!(await isOpen(id))) errors.push(`${where}: unfolding a folded frame left it folded`);
            else {
              await toggle(id);
              if (await isOpen(id) || !(await p.locator(".p-graph .rg.folded").count())) errors.push(`${where}: folding a frame drew no folded box`);
              await toggle(id);
              if (!(await isOpen(id))) errors.push(`${where}: unfolding left a folded box`);
            }
          }
          await stopped(p);
        }
      }
      defs++;
      if (process.env.SMOKE_LOG) console.log(where, Math.round(performance.now()));
    }
  }
  // Every program opened, the memory the tab holds stays bounded: a program
  // left keeps only its own nodes, but for the last few (I9000: 891 MB after
  // all fifty, and the tab crashed at Glider).
  if (!only && !saved && watched) {
    const w = watched;
    await w.send("HeapProfiler.collectGarbage");
    await w.send("Performance.enable");
    const used = (await w.send("Performance.getMetrics")).metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0;
    if (used > HEAP_MOST) errors.push(`every program opened: the tab holds ${Math.round(used / 1e6)} MB, more than ${HEAP_MOST / 1e6}`);
    // Nor does a worker keep the library's text once it has parsed it (I4074).
    for (const k of p.workers()) if (await k.evaluate(() => "labLibraryText" in self).catch(() => false)) { errors.push("a worker keeps the library's text, 18 MB"); break; }
  }
  await context.close();
}

// A run or the values that stopped with an error say so in red.
async function stopped(p: Page) {
  for (const line of await p.locator(".status-line.bad").allInnerTexts()) errors.push(`${where}: ${line}`);
}
// An edit doesn't lay the graph out again: what was drawn stays where it
// was, and only what's new is placed (Ersagun 2026-10-27, BACKLOG E144).
async function editKeepsPlaces() {
  where = "an edit keeps the graph's places";
  const p = await pageOf({ viewport: { width: 1400, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator("#f-def-name").fill("grow");
  await p.locator("#f-def-inputs").fill("x");
  await p.locator("button", { hasText: "Create" }).click();
  await p.locator(".hole").first().click();
  await p.locator("#f-query").fill("x · x + 1"); await p.waitForTimeout(400);
  await p.keyboard.press("Enter");
  // Each node's place in the world, apart from the canvas's pan and zoom.
  const places = () => p.locator(".p-graph svg.canvas > g.world .items [data-id]:not(.rg):not(.src):not(.use-hit)").evaluateAll((es) => Object.fromEntries(es.map((e) => {
    const g = e as SVGGraphicsElement, b = g.getBBox(), m = (g.closest("g.world") as SVGGraphicsElement).getCTM()!.inverse().multiply(g.getCTM()!);
    // By id and kind: a filled hole keeps its id as something else.
    return [`${e.getAttribute("data-id")} ${e.getAttribute("class")}`, `${Math.round(b.x + m.e)},${Math.round(b.y + m.f)}`];
  })));
  const before = await places();
  await p.locator(".p-text .x", { hasText: /^1$/ }).last().click({ button: "right" });
  await p.locator(".ctx-menu button, .menu button", { hasText: "Replace with" }).first().click();
  await p.locator("#f-query").fill("2 · 3 · 4 · 5"); await p.waitForTimeout(400);
  await p.keyboard.press("Enter");
  // The graph can be drawn a moment after the text (draw's `later`): on a
  // slow machine read it once it holds the edit and has stopped changing.
  let after = await places();
  for (let i = 0; i < 20; i++) {
    await p.waitForTimeout(250);
    const now = await places();
    if (Object.keys(now).length > Object.keys(before).length && JSON.stringify(now) === JSON.stringify(after)) break;
    after = now;
  }
  const moved = Object.keys(before).filter((k) => k in after && before[k] !== after[k]);
  if (Object.keys(after).length <= Object.keys(before).length) errors.push(`${where}: the edit added nothing to the graph`);
  if (moved.length) errors.push(`${where}: ${moved.length} of ${Object.keys(before).length} nodes moved: ${moved.map((k) => `${before[k]} → ${after[k]}`).join(", ")}`);
  await p.close();
}

// Changing the selection leaves the text where it was, from either view
// (BACKLOG E105): two dice's main, scrolled to its end.
async function textKeepsPlace() {
  where = "the text's scroll on a new selection";
  const p = await pageOf({ viewport: { width: 1280, height: 700 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Two dice" }).click();
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  const body = p.locator(".p-text .body");
  const top = () => body.evaluate((e) => e.scrollTop);
  // Its end, with its last part in view (below it are only brackets).
  await body.evaluate((e) => { e.scrollTop = e.scrollHeight; [...e.querySelectorAll(".blocks-wrap [data-id]")].at(-1)?.scrollIntoView({ block: "end" }); });
  const end = await top();
  if (end < 50) errors.push(`${where}: main's text doesn't scroll at 700 px (${end})`);
  // A part in view, clicked where it is: a click on one out of view would
  // scroll to it first (the text is short at this height, about 90 px).
  const seen = await p.locator(".blocks-wrap [data-id]").evaluateAll((es) => {
    const box = document.querySelector(".p-text .body")!.getBoundingClientRect();
    const r = es.map((e) => e.getBoundingClientRect()).reverse().find((q) => q.top >= box.top && q.bottom <= box.bottom && q.width);
    return r ? { x: r.x + Math.min(r.width / 2, 20), y: r.y + r.height / 2 } : null;
  });
  if (seen) await p.mouse.click(seen.x, seen.y); else errors.push(`${where}: no part of main's text in view at its end`);
  if (Math.abs((await top()) - end) > 40) errors.push(`${where}: clicking a part scrolled the text from ${end} to ${await top()}`);
  await p.locator(".p-graph [data-move]").first().dispatchEvent("click");
  await p.locator(".p-graph [data-move]").first().dispatchEvent("pointerdown", { button: 0 });
  await p.locator(".p-graph [data-move]").first().dispatchEvent("pointerup", { button: 0 });
  if ((await top()) < 20) errors.push(`${where}: selecting in the graph sent the text back to the top`);
  await p.close();
}

// A drop on an input that has a value swaps it in, and the old value lies
// loose (NODE-EDITOR.md "Loose parts", rule 5; BACKLOG E117): in two dice's
// main, the words output onto another input that takes it.
async function swapDrop() {
  where = "an output dropped on a filled input";
  const p = await pageOf({ viewport: { width: 1600, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Two dice" }).click();
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  await p.locator('.p-graph button:has-text("Fit")').first().click().catch(() => {});
  const words = p.locator(".p-graph g.items > g", { has: p.locator("text.cl", { hasText: /^words$/ }) }).locator("circle.outp[data-out]").first();
  const from = (await words.boundingBox())!;
  await p.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await p.mouse.down();
  await p.mouse.move(from.x + 40, from.y + 40, { steps: 3 });
  // While dragging, the inputs it fits are marked; pick a filled one.
  // Checks that take long (main's do) aren't marked ahead, only the input
  // under the pointer (I161): pass over the filled Html inputs until one fits.
  let to = await p.locator(".p-graph circle.inp.can:not(.use)").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }));
  if (!to.length) {
    const html = await p.locator(".p-graph circle.inp:not(.use):not(.empty)[data-slot]").evaluateAll((els) => els.filter((e) => e.querySelector("title")?.textContent === "Html").map((e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, slot: e.getAttribute("data-slot") }; }));
    for (const c of html.slice(0, 12)) {
      await p.mouse.move(c.x, c.y, { steps: 2 });
      if (await p.locator(`.p-graph circle.inp.can[data-slot="${c.slot}"]`).count()) { to = [c]; break; }
    }
  }
  if (!to.length) { await p.mouse.up(); errors.push(`${where}: no filled input takes the words`); return p.close(); }
  await p.mouse.move(to[0].x, to[0].y, { steps: 8 }); await p.mouse.up();
  const status = await p.locator(".status").innerText();
  const text = (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  if (!/lies loose/.test(status) || !text.includes("-- loose, not used yet")) errors.push(`${where}: the old value wasn't kept loose: ${status}`);
  await p.close();
}

// A value added on the graph's canvas is loose, and drawn faded, until it's
// wired in (NODE-EDITOR.md "Loose parts", rules 7 and 9; BACKLOG E118).
async function looseValue() {
  where = "a value added on the canvas";
  const p = await pageOf({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator("[data-def]", { hasText: /^fall$/ }).click();
  const box = (await p.locator(".p-graph svg.tgraph").first().boundingBox())!;
  await p.locator(".p-graph svg.tgraph").first().dispatchEvent("contextmenu", { clientX: box.x + box.width - 40, clientY: box.y + box.height - 40 });
  await p.locator('.ctx-menu [data-menu="add"]').click({ timeout: 15000 }).catch(() => errors.push(`${where}: no Add a value on the canvas`));
  const text = (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  if (!/-- loose, not used yet loose: □/.test(text)) errors.push(`${where}: the new value isn't a loose part: ${text.slice(-200)}`);
  // Faded where it lies, with no frame of its own (Ersagun 2026-11-14).
  if (await p.locator(".p-graph .rg.loose").count() || !(await p.locator(".p-graph .items > g.faded").count())) errors.push(`${where}: it isn't drawn as a faded loose part, without a frame`);
  // Its palette is the side panel's, focused, not a pop-up over the graph
  // repeating it (BACKLOG E125).
  if (await p.locator(".ctx-menu").count()) errors.push(`${where}: a pop-up palette covers the graph`);
  if (!(await p.locator("#f-query").evaluate((e) => e === document.activeElement).catch(() => false))) errors.push(`${where}: the side panel's palette isn't ready to fill it`);
  // It reads as what it is, not as a function named _1 (BACKLOG E124).
  const titles = await p.locator(".p-graph .items > g.faded title").evaluateAll((es) => es.map((e) => e.textContent ?? ""));
  if (/_1/.test(text) || !titles.some((t) => /^loose : /.test(t))) errors.push(`${where}: the loose part reads as _1: ${JSON.stringify(titles)}`);
  // Its hole takes no effects, and a search for one says why (BACKLOG E123).
  await p.locator("#f-query").fill('print("hi")'); await p.waitForTimeout(400);
  if (!(await soon(async () => /loose part .* can't have effects/.test(await p.locator(".side .palette").innerText())))) errors.push(`${where}: a search for print in a loose hole doesn't say why nothing fits`);
  // A function is found by what other languages call it, and by its
  // comment (BACKLOG E136).
  await p.locator("#f-query").fill("insert"); await p.waitForTimeout(400);
  if (!/put\(□, □, □\)\s*elsewhere called insert/.test(await p.locator(".side .palette").innerText())) errors.push(`${where}: insert doesn't find put`);
  await p.locator("#f-query").fill("holds"); await p.waitForTimeout(400);
  if (!/has key\(□, □\)\s*Whether the map holds key/.test(await p.locator(".side .palette").innerText())) errors.push(`${where}: a word of has key's comment doesn't find it`);
  // Filled with a literal, it still has an output to wire it in by (BACKLOG E122).
  await p.locator("#f-query").fill("7"); await p.waitForTimeout(400);
  await p.locator("#f-query").press("Enter");
  if (!(await p.locator(".p-graph .items > g.faded circle.outp[data-out]").count())) errors.push(`${where}: the loose 7 has no output to wire it in by`);
  await p.keyboard.press("Escape");
  await p.locator('button[data-act="undo"]').first().click();
  await p.locator('button[data-act="undo"]').first().click();
  if ((await p.locator(".p-text .body").innerText()).includes("-- loose")) errors.push(`${where}: Undo left it`);
  await p.close();
}

// An action's steps run top to bottom, and the graph says so: numbered,
// in one column in that order, and each one's menu moves it (Ersagun
// 2026-10-26: "are they run in sequence, how are they edited?").
async function stepOrder() {
  where = "the order of steps";
  const p = await pageOf({ viewport: { width: 1600, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: /physics/ }).first().click();
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  // The graph itself, not the map's copy of it.
  const marks = await p.locator(".p-graph svg.canvas > g.world g:has(> rect.order) text.portl").evaluateAll((es) => es.map((e) => ({ n: Number(e.textContent), y: e.getBoundingClientRect().y })));
  const ys = marks.sort((a, b) => a.n - b.n).map((m) => m.y);
  if (marks.length < 7 || ys.some((y, i) => i && y <= ys[i - 1])) errors.push(`${where}: steps numbered ${JSON.stringify(marks)}`);
  // A column's nodes meet its right edge, nearer what they feed
  // (graphLayout.ts): a print widened for its comment (I382) starts further
  // left, so the column is read off their right edges.
  const prints = await p.locator(".p-graph svg.canvas > g.world g:has(> text:text-is('print')) > rect.cn").evaluateAll((es) => es.map((e) => Math.round(e.getBoundingClientRect().right)));
  if (new Set(prints).size !== 1) errors.push(`${where}: the prints aren't in one column: ${prints}`);
  const first = async () => (await p.locator(".p-text .body").innerText()).split("\n").find((l) => l.startsWith("print("));
  const was = await first();
  await p.locator('.p-graph button:has-text("Fit")').first().click().catch(() => {});
  await p.locator(".p-graph svg.canvas > g.world g:has(> rect.order) circle.inp[data-id]").nth(1).click({ button: "right" });
  await p.locator('.ctx-menu [data-menu="step-earlier"]').click({ timeout: 15000 }).catch(async () => errors.push(`${where}: step 2's menu has no Do it earlier: ${await p.locator(".ctx-menu").innerText().catch(() => "no menu")}`));
  if ((await first()) === was) errors.push(`${where}: Do it earlier on step 2 left ${was} first`);
  await p.locator('button[data-act="undo"]').first().click();
  if ((await first()) !== was) errors.push(`${where}: one Undo doesn't put the order back`);
  // A dot put on a wire is a let among the steps: the steps keep their
  // numbers (it took them all away, I281).
  await p.locator('[data-set="program"]', { hasText: "Run backwards" }).first().click();
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  const count = () => p.locator(".p-graph svg.canvas > g.world g:has(> rect.order) text.portl").count();
  const before = await count();
  await p.locator(".p-graph svg.canvas > g.world [data-edge]").nth(3).click({ force: true });
  if (!(await p.locator(".status[role=status]").innerText()).startsWith("Put a dot")) errors.push(`${where}: a click on a wire of Run backwards' main put no dot on it`);
  // A dot's let is numbered as a step too (graph one drawing, 11-14).
  else if (before < 4 || (await count()) < before) errors.push(`${where}: Run backwards' main numbers ${before} steps, and ${await count()} with a dot on a wire`);
  await p.locator('button[data-act="undo"]').first().click();
  // read numbers' action taken off first's input lies loose where it was,
  // and wires back in by its frame's end (I286; on Eight queens'
  // count(queens(8)) before #4414 took that program out of the editor).
  const W = ".p-graph svg.canvas > g.world";
  const at = (sel: string) => p.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const drag = async (a: { x: number; y: number }, b: { x: number; y: number }) => { await p.mouse.move(a.x, a.y); await p.mouse.down(); await p.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 5 }); await p.mouse.move(b.x, b.y, { steps: 5 }); await p.mouse.up(); };
  const firstIn = `${W} g:has(> text:text-is('first')) circle.inp`;
  const body = () => p.locator(".p-text .body").innerText();
  const whole = await body();
  const wired = (l: string) => l === whole;
  const ci = await at(firstIn);
  await drag(ci, { x: ci.x - 60, y: ci.y + 260 });
  const end = await at(`${W} .ports circle.outp[data-out]`).catch(() => null);
  if (!end || Math.hypot(end.x - ci.x, end.y - ci.y) > 200) errors.push(`${where}: read numbers' action, taken off, isn't where it was: ${JSON.stringify(end)} from ${JSON.stringify(ci)}`);
  else {
    await drag(end, await at(firstIn));
    if (!wired(await body())) errors.push(`${where}: read numbers' action doesn't wire back in by its frame's end: ${await p.locator(".status[role=status]").innerText()}`);
  }
  // The wire from a dot, picked and deleted with Backspace, is cut as the
  // drag cuts it: the dot goes, and the action wires back in (I287). A click
  // on first's wire puts the dot on it first.
  await p.locator(`${W} [data-edge="${await p.locator(firstIn).first().getAttribute("data-slot")}"]`).first().click({ force: true });
  // Clicked where the wire itself is on top: the middle of its box, or a
  // point along it, can be under a node.
  const useAt = await p.locator(`${W} path.use-hit[data-id="${await p.locator(firstIn).first().getAttribute("data-slot")}"]`).first().evaluate((e) => {
    const path = e as SVGPathElement, m = path.getScreenCTM()!;
    for (let t = 0.05; t < 1; t += 0.05) {
      const q = path.getPointAtLength(path.getTotalLength() * t), x = q.x * m.a + q.y * m.c + m.e, y = q.x * m.b + q.y * m.d + m.f;
      if (document.elementFromPoint(x, y) === path) return { x, y };
    }
    return { x: 0, y: 0 };
  });
  await p.mouse.click(useAt.x, useAt.y);
  await p.keyboard.press("Backspace");
  const cut = (await p.locator(".p-text .body").innerText()).split("\n");
  if (cut.some((l) => l.includes("‹•"))) errors.push(`${where}: Backspace on the wire from a dot left the dot: ${await p.locator(".status[role=status]").innerText()}`);
  else {
    await drag(await at(`${W} .ports circle.outp[data-out]`), await at(firstIn));
    if (!wired(await body())) errors.push(`${where}: after Backspace on the wire, read numbers' action doesn't wire back in: ${await p.locator(".status[role=status]").innerText()}`);
  }
  // A wire goes either way: from the empty input onto the loose action's
  // frame end wires it in too (I288).
  const ci2 = await at(firstIn);
  await drag(ci2, { x: ci2.x - 60, y: ci2.y + 260 });
  await drag(await at(firstIn), await at(`${W} .ports circle.outp[data-out]`));
  if (!wired(await body())) errors.push(`${where}: a drag from first's empty input onto the action's frame end doesn't wire it: ${await p.locator(".status[role=status]").innerText()}`);
  await p.locator('[data-set="program"]', { hasText: /physics/ }).first().click();
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  // A step goes before a step as a plain step, with no name (QA8 M1).
  // A menu opened by a script counts as a long press: let it settle first.
  await p.waitForTimeout(900);
  const pr = p.locator(".p-graph svg.canvas > g.world g:has(> text:text-is('print')) > rect.cn").first();
  // Undo redraws the graph: wait for the new print to be drawn.
  await pr.waitFor({ state: "visible" });
  const pb = (await pr.boundingBox())!;
  await pr.dispatchEvent("contextmenu", { clientX: pb.x + 5, clientY: pb.y + 5 });
  // Its click adds the step and opens the palette on the new hole, which
  // checks every candidate against physics' main: give it time.
  await p.locator('.ctx-menu [data-menu="step-before"]').click({ timeout: 10000 }).catch(async () => errors.push(`${where}: a print's menu has no Add step before: ${await p.locator(".ctx-menu").innerText({ timeout: 500 }).catch(() => "no menu")}`));
  // The first line of main's body, after its comment and signature.
  const all = (await p.locator(".p-text .body").innerText()).split("\n").map((l) => l.trim());
  const lines = all.slice(Math.max(0, all.findIndex((l) => l.startsWith("main() =")) - 1));
  if (!lines[2]?.startsWith("□") || lines[2].includes("‹•")) errors.push(`${where}: a step added before the first reads ${lines.slice(0, 4).join(" / ")}`);
  await p.close();
}

// A match whose case only takes a field apart further draws as rows of
// patterns, the way the text reads it, and its menu switches to the nested
// matches it is stored as and back (PATTERNS.md, BACKLOG E61 step 3).
async function patternRows() {
  where = "pattern rows in the graph";
  const p = await pageOf({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: /countdown/i }).first().click();
  await p.locator("[data-def]", { hasText: /^results$/ }).first().click();
  const ports = async () => p.locator(".p-graph .portl").allTextContents();
  if (!(await ports()).includes("[head, second, ..others]")) errors.push(`${where}: results' match has ports ${(await ports()).join(" ")}`);
  const text = async () => (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  const was = await text();
  await p.locator('.p-graph button:has-text("Fit")').first().click().catch(() => {});
  await p.locator(".p-graph g:has(> text:text-is('match List')) > rect.cn").first().click({ button: "right" });
  await p.locator('.ctx-menu [data-menu="tree"]').click({ timeout: 5000 }).catch(() => errors.push(`${where}: the match's menu can't draw it as nested matches`));
  const tree = await ports();
  if (tree.includes("[head, second, ..others]") || !tree.includes("cons")) errors.push(`${where}: as nested matches, the ports are ${tree.join(" ")}`);
  if ((await text()) !== was) errors.push(`${where}: switching the drawing changed the text`);
  await p.locator('button[data-act="undo"]').first().click();
  if (!(await ports()).includes("[head, second, ..others]")) errors.push(`${where}: Undo doesn't bring the rows back`);
  // solutions, opened with main's numbers, stops its values on the wires
  // instead of holding the page for the whole search (BACKLOG I23).
  where = "a slow function's values on the wires";
  const t0 = Date.now();
  await p.locator("[data-def]", { hasText: /^solutions$/ }).first().click();
  if (Date.now() - t0 > 5000) errors.push(`${where}: opening solutions took ${Date.now() - t0} ms`);
  // The search goes on in the worker (E319e) while the panel says so, and
  // says where it stopped if it runs past what the graph waits.
  if (!/the graph waits|working them out/.test(await p.locator(".side").innerText())) errors.push(`${where}: solutions doesn't say its values stopped or are being worked out`);
  // results gives a Found: its answer reads as one, never NaN (I32).
  await p.locator("[data-def]", { hasText: /^results$/ }).first().click();
  const found = await p.locator(".port-row output").first().innerText().catch(() => "");
  if (!found.startsWith("found(")) errors.push(`${where}: results' answer reads ${found.slice(0, 60)}`);
  await p.locator("[data-def]", { hasText: /^solutions$/ }).first().click();
  // Its answer reads by the constructors' names, not their hashes (I30).
  // The page's short look may find none; the worker's whole search does.
  await p.locator(".port-row output", { hasText: /^\[apply\(/ }).first().waitFor({ timeout: 15000 }).catch(() => {});
  const answer = await p.locator(".port-row output").first().innerText().catch(() => "");
  if (!answer.startsWith("[apply(") || /[0-9a-v]{26}/.test(answer)) errors.push(`${where}: solutions' answer reads ${answer.slice(0, 60)}`);
  await p.close();
}

// A fold to a function, applied to its start, draws as one fold node with
// a port for the start, as the text reads it (BACKLOG E62): queens' safe.
// A main opens on its steps (BACKLOG I18): at 1280×720 the first view of
// Numbers & physics' main shows the column they run down, numbered. (A
// first visit opens on fall, E235, so the test opens main.)
async function firstSteps() {
  where = "a main opens on its steps";
  const p = await pageOf({ viewport: { width: 1280, height: 720 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  // The steps are the inputs of one "in order" node, numbered.
  await p.locator(".p-graph svg.canvas rect.cn.order").first().waitFor({ state: "attached" });
  await p.waitForTimeout(300);
  const [seen, all] = await p.evaluate(() => {
    const cv = document.querySelector(".p-graph svg.canvas")!.getBoundingClientRect();
    const ns = [...document.querySelector(".p-graph svg.canvas rect.cn.order")!.parentElement!.querySelectorAll("text.portl")].map((t) => t.getBoundingClientRect());
    return [ns.filter((q) => q.left >= cv.left && q.right <= cv.right && q.top >= cv.top && q.bottom <= cv.bottom).length, ns.length];
  });
  // Each input sits beside its step's drawing, so fewer fit than when
  // they were a column of their own: the first four.
  if (seen < Math.min(all, 4)) errors.push(`${where}: ${seen} of ${all} numbered steps in the first view`);
  await p.close();
}

// Picked nodes grouped into one box, a view like a frame's fold (BACKLOG
// E111): the box names what it holds, unfolds into a frame, and Ungroup
// takes the frame away. The code is untouched throughout.
async function groupPicked() {
  where = "group the picked";
  const p = await pageOf({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator("[data-def]", { hasText: /^fall$/ }).click();
  const text = async () => (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  const was = await text();
  const muls = p.locator(".p-graph g:has(> text:text-is('·')) > rect.cn");
  // With nothing picked, Group and Make function take the node
  // right-clicked (Ersagun 2026-10-27, BACKLOG E154).
  await muls.nth(0).click({ button: "right" });
  for (const act of ["picked-fn", "group-picked"]) if (!(await p.locator(`.ctx-menu [data-menu="${act}"]:not([aria-disabled])[title*="This node"]`).count())) errors.push(`${where}: with nothing picked, a node's menu has no ${act} for it`);
  await p.keyboard.press("Escape");
  await muls.nth(0).click({ modifiers: ["Shift"] });
  await muls.nth(1).click({ modifiers: ["Shift"] });
  await muls.nth(1).click({ button: "right" });
  // Make function is on the picked nodes' own menu too (BACKLOG E154).
  if (!(await p.locator('.ctx-menu [data-menu="picked-fn"]', { hasText: "Make function" }).count())) errors.push(`${where}: two picked nodes' menu has no Make function`);
  await p.locator('.ctx-menu [data-menu="group-picked"]').click({ timeout: 5000 }).catch(() => errors.push(`${where}: no Group on the menu of two picked`));
  const box = p.locator(".p-graph rect.rg.group.folded");
  if ((await box.count()) !== 1) errors.push(`${where}: ${await box.count()} folded group boxes`);
  if ((await muls.count()) > 1) errors.push(`${where}: ${await muls.count()} · nodes still drawn outside the box`);
  // The blocks bracket it too (BACKLOG E145), folded as the graph's is;
  // their title unfolds both.
  if ((await p.locator(".blocks-wrap .grp.folded").count()) !== 1) errors.push(`${where}: the blocks show ${await p.locator(".blocks-wrap .grp.folded").count()} folded groups`);
  await p.locator(".blocks-wrap .grp-t").first().click();
  if (!(await p.locator(".p-graph rect.rg.group:not(.folded)").count())) errors.push(`${where}: unfolded from the blocks, the graph has no open group frame`);
  if ((await p.locator(".blocks-wrap .grp:not(.folded)").count()) !== 1) errors.push(`${where}: unfolded, the blocks show no open group`);
  if ((await text()).replace(/▾ group ?/, "") !== was) errors.push(`${where}: grouping changed the code: ${await text()}`);
  await p.locator('.p-graph [data-fold^="group-"]').first().dispatchEvent("click");
  if ((await p.locator(".blocks-wrap .grp.folded").count()) !== 1) errors.push(`${where}: folded in the graph, the blocks' group stays open`);
  await p.locator('.p-graph [data-fold^="group-"]').first().dispatchEvent("click");
  if (!(await p.locator(".p-graph rect.rg.group:not(.folded)").count())) errors.push(`${where}: unfolded, there's no group frame`);
  // A node inside the group offers it too: the frame's edge is hard to hit.
  await muls.first().click({ button: "right" });
  if (!(await p.locator('.ctx-menu [data-menu="picked-fn"][title*="The group it\'s in"]').count())) errors.push(`${where}: a node in a group has no Make function`);
  await p.keyboard.press("Escape");
  await p.locator(".p-graph rect.rg.group").first().click({ button: "right", position: { x: 6, y: 6 } });
  // A group's menu offers to make it a function (BACKLOG E146).
  const fnItem = (await p.locator('.ctx-menu [data-menu="group-fn"]').innerText().catch(() => "")).replace(/\s+/g, " ");
  if (!/Make function/.test(fnItem)) errors.push(`${where}: the group's menu has no Make function`);
  await p.locator('.ctx-menu [data-menu="ungroup"]').click({ timeout: 5000 }).catch(() => errors.push(`${where}: a group's menu has no Ungroup`));
  if (await p.locator(".p-graph rect.rg.group").count()) errors.push(`${where}: ungrouped, the frame is still there`);
  await p.close();
}

// Run backwards looks in the background and Stop ends the look (BACKLOG
// E127). Before the library's bodies are typed (I193g) the page takes no
// short look of its own, so the worker finds the first answer: n = 9 for
// 13 in the Fibonacci numbers with signs that take turns (1, 1, 0, 1, −1,
// 2, −3, …). Stop is tried on a second opening, while it still looks.
async function searchGoesOn() {
  where = "run backwards, first answer first";
  const k = new Lang();
  const signed = k.def("signed"), fast = k.def("signedFib");
  k.define(signed, k.fn(["a", "b", "k"], (a, b, i) => k.if(k.equal(i, k.lit(0)), a, k.call(signed, b, k.call(B.sub, a, b), k.call(B.sub, i, k.lit(1))))));
  k.define(fast, k.fn(["n"], (n) => k.call(signed, k.lit(1), k.lit(1), n)));
  const file = toFile({ title: "Fibonacci", typed: true, code: base(k.code), names: baseNames(k.names), descriptive: {}, comments: {}, layout: { known: { [fast]: ["out"] } }, examples: { [fast]: ["", "13"] }, signatures: {} }, base(new Lang().code));
  const p = await pageOf({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-panel="program"]').click();
  const chooser = p.waitForEvent("filechooser");
  await p.locator('[data-act="open-file"]').first().click();
  await (await chooser).setFiles({ name: "fibonacci.json", mimeType: "application/json", buffer: Buffer.from(file) });
  const run = async () => (await p.locator(".run").first().innerText()).replace(/\s+/g, " ");
  const t = Date.now();
  await p.locator("[data-def]", { hasText: /^signedFib$/ }).first().click();
  await p.locator(".run .port-row output", { hasText: /^9$/ }).first().waitFor({ timeout: 20000 }).catch(() => {});
  if (!/\bn 9\b/.test(await run())) errors.push(`${where}: after ${Date.now() - t} ms it shows ${(await run()).slice(0, 200)}`);
  // Another result, a look not cached: Stop while it's looking.
  await p.locator(".run .port-row.known input[type=text]").last().fill("-8");
  await p.locator(".run .port-row.known input[type=text]").last().press("Enter");
  await p.locator('[data-act="stop-search"]').click({ timeout: 2000 }).catch(async () => errors.push(`${where}: no Stop while it looks: ${(await run()).slice(0, 200)}`));
  if (!/Stopped looking|\bn 8\b/.test(await run())) errors.push(`${where}: stopped, it shows ${(await run()).slice(0, 200)}`);
  await p.close();
}

// A click on a wire puts a dot where you clicked, and nothing else moves
// (BACKLOG E109), though the dot's let changes how main would be laid out.
async function dotOnWire() {
  where = "a dot put on a wire";
  const p = await pageOf({ viewport: { width: 1600, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Two dice" }).click();
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  await p.locator('.p-graph button:has-text("Fit")').first().click().catch(() => {});
  const places = () => p.locator(".p-graph .items > g").evaluateAll((es) => Object.fromEntries(es.map((e) => [e.querySelector("[data-id]")?.getAttribute("data-id") ?? "", e.getAttribute("transform")])));
  const dots = () => p.locator(".p-graph [data-src]").evaluateAll((es) => es.map((e) => { const r = e.getBoundingClientRect(); return { id: e.getAttribute("data-src"), x: r.x + r.width / 2, y: r.y + r.height / 2 }; }));
  const hits = p.locator(".p-graph path.edge-hit");
  // Every fifth wire: enough to meet one whose dot reshuffled main.
  for (let i = 0; i < (await hits.count()); i += 5) {
    const before = await places(), had = new Set((await dots()).map((d) => d.id));
    const at = await hits.nth(i).evaluate((e: any) => { const q = e.getPointAtLength(e.getTotalLength() / 2), m = e.getScreenCTM(); return { x: q.x * m.a + m.e, y: q.y * m.d + m.f }; });
    await p.mouse.click(at.x, at.y);
    if (!/^Put a dot/.test(await p.locator(".status").innerText())) continue;
    const near = (d: { x: number; y: number }) => Math.hypot(d.x - at.x, d.y - at.y) <= 8;
    await soon(async () => (await dots()).some((d) => !had.has(d.id) && near(d)), 3000);
    const dot = (await dots()).find((d) => !had.has(d.id));
    if (!dot || Math.hypot(dot.x - at.x, dot.y - at.y) > 8) errors.push(`${where}: wire ${i}: the dot is ${dot ? Math.round(Math.hypot(dot.x - at.x, dot.y - at.y)) : "?"}px from the click`);
    const now = await places();
    const moved = Object.keys(before).filter((k) => k && now[k] && now[k] !== before[k]);
    if (moved.length) errors.push(`${where}: wire ${i}: ${moved.length} other nodes moved`);
    await p.locator('button[data-act="undo"]').first().click();
  }
  await p.close();
}

// A folded frame is a node like the rest (BACKLOG E107): pressing on its
// words selects it, outlined, and drags it. Two dice's main, its first lambda.
async function foldedFrame() {
  where = "a folded frame";
  const p = await pageOf({ viewport: { width: 1600, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Two dice" }).click();
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  await p.locator('.p-graph .fold-t:text("▾")').first().dispatchEvent("click");
  // Frames may start folded (I43), some inside others: take a folded box
  // whose title a click reaches.
  const k = await p.locator(".p-graph rect.folded + text.rt").evaluateAll((es) => es.findIndex((e) => {
    const r = e.getBoundingClientRect();
    return document.elementFromPoint(r.x + 5, r.y + r.height / 2) === e;
  }));
  const words = p.locator(".p-graph rect.folded + text.rt").nth(Math.max(k, 0));
  await words.scrollIntoViewIfNeeded();
  const wb = await words.boundingBox();
  if (!wb) { errors.push(`${where}: folding drew no box`); return p.close(); }
  await p.mouse.click(wb.x + 5, wb.y + wb.height / 2);
  // The selected frame is drawn again on top (in a second g.items), so
  // the box to look at from here is the selected one.
  const picked = p.locator(".p-graph rect.folded.sel").last();
  if (!(await picked.count())) errors.push(`${where}: a click on its title doesn't select it, or it isn't outlined`);
  const at = () => picked.evaluate((e) => e.parentElement!.getAttribute("transform"), undefined, { timeout: 2000 }).catch(() => null);
  const before = await at();
  await p.mouse.move(wb.x + 5, wb.y + wb.height / 2); await p.mouse.down(); await p.mouse.move(wb.x + 60, wb.y + 50, { steps: 5 }); await p.mouse.up();
  if ((await at()) === before) errors.push(`${where}: dragging it by its title doesn't move it`);
  await p.close();
}

// A value dropped on a list's + becomes a new item, wired to it (BACKLOG
// E108): in two dice's main, the words saying "Two dice" onto h1's list.
async function plusDrop() {
  where = "an output dropped on a list's +";
  const p = await pageOf({ viewport: { width: 1600, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Two dice" }).click();
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  await p.locator('.p-graph button:has-text("Fit")').first().click().catch(() => {});
  const words = p.locator(".p-graph g.items > g", { has: p.locator("text.cl", { hasText: /^words$/ }) }).locator("circle.outp[data-out]");
  // The list that h1 takes: the + nearest h1's node.
  const from = (await words.first().boundingBox())!;
  const h1 = (await p.locator(".p-graph g.items > g", { has: p.locator("text.cl", { hasText: /^h1$/ }) }).first().boundingBox())!;
  const pluses = await p.locator(".p-graph [data-add]").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }));
  const to = pluses.sort((a, b) => Math.hypot(a.x - h1.x, a.y - h1.y) - Math.hypot(b.x - h1.x, b.y - h1.y))[0];
  if (!to) { errors.push(`${where}: no + in main`); return p.close(); }
  await p.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await p.mouse.down();
  await p.mouse.move(to.x, to.y, { steps: 8 }); await p.mouse.up();
  const text = (await p.locator(".p-text").innerText()).replace(/\s+/g, " ");
  if (!/h1\(\[(\S+), \1\]\)/.test(text)) errors.push(`${where}: h1's list didn't get the value as a second item: ${await p.locator(".status").innerText()}`);
  await p.close();
}

// Opening a program shows its open definition in the navigator, even
// below the fold (BACKLOG E75): the guitar pedal's main at 1280 by 800.
async function navScroll() {
  where = "the navigator on opening a program";
  const p = await pageOf({ viewport: { width: 1280, height: 800 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Guitar pedal" }).click();
  // Once it is open: the row read at once is the last program's.
  await soon(async () => (await p.locator('[data-set="program"]', { hasText: "Guitar pedal" }).getAttribute("aria-expanded")) === "true");
  let seen: boolean | null = null;
  await soon(async () => (seen = await p.locator(".p-nav .nav-row[data-def].on").evaluate((e) => {
    const r = e.getBoundingClientRect(), nav = e.closest(".p-nav")!.getBoundingClientRect();
    return r.top >= nav.top && r.bottom <= nav.bottom;
  }, undefined, { timeout: 1000 }).catch(() => null)) === true);
  if (seen !== true) errors.push(`${where}: the open definition ${seen === null ? "isn't in the list" : "is out of sight"}`);
  // Nor does the map start on top of its nodes (BACKLOG E74).
  where = "the map on a first visit";
  const covered = await p.evaluate(() => {
    const m = document.querySelector(".minimap");
    if (!m || m.getAttribute("display") === "none") return 0;
    const c = m.getBoundingClientRect();
    return [...document.querySelectorAll(".p-graph [data-move]")].filter((el) => { const b = el.getBoundingClientRect(); return b.right > c.left && b.left < c.right && b.bottom > c.top && b.top < c.bottom; }).length;
  });
  if (covered) errors.push(`${where}: the map covers ${covered} nodes of the pedal's main`);
  await p.close();
}

// A phone: the editor is one screen, not a long page, and each pane is a
// tap away from the bar at the bottom.
async function phone() {
  where = "phone width";
  const p = await pageOf({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  p.on("console", (m) => { if (m.type() === "error") errors.push(`${where}: ${m.text()}`); });
  await p.goto(page);
  const size = await p.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]);
  if (size[0] > 390 || size[1] > 844) errors.push(`${where}: the page is ${size[0]} by ${size[1]} px, not one screen`);
  // Upright, the top bar fits without scrolling, and More shows the links
  // that make room for it (BACKLOG E73). Measured in the page's fonts: the
  // fallback's wider letters overran it by 10 px until they came (I219f).
  await p.evaluate(() => document.fonts.ready);
  const [tw, tc] = await p.locator(".bar").evaluate((e) => [e.scrollWidth, e.clientWidth]);
  if (tw > tc) errors.push(`${where}: the top bar scrolls (${tw} of ${tc} px)`);
  await p.locator(".bar .more").tap();
  if (!(await p.locator(".bar .links a", { hasText: "Learn" }).isVisible())) errors.push(`${where}: More doesn't show Learn`);
  await p.locator(".bar .more").tap();
  // Sideways, and a tablet: one screen too.
  for (const [w, hgt] of [[844, 390], [768, 1024]]) {
    await p.setViewportSize({ width: w, height: hgt });
    const [sw, sh] = await p.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]);
    if (sw > w || sh > hgt) errors.push(`${where}: at ${w} by ${hgt} the page is ${sw} by ${sh} px, not one screen`);
    // The top bar fits a tablet without scrolling, and a phone held
    // sideways gives the graph most of its height.
    const [bw, bc] = await p.locator(".bar").evaluate((e) => [e.scrollWidth, e.clientWidth]);
    if (w >= 768 && bw > bc) errors.push(`${where}: at ${w} by ${hgt} the top bar scrolls (${bw} of ${bc} px)`);
    const g = (await p.locator(".p-graph .canvas-wrap").boundingBox())?.height ?? 0;
    if (g < hgt * 0.58) errors.push(`${where}: at ${w} by ${hgt} the graph gets ${Math.round(g)} px`);
  }
  await p.setViewportSize({ width: 390, height: 844 });
  for (const [pane, shows] of [["nav", ".p-nav"], ["text", ".p-text"], ["side", ".side"], ["graph", ".p-graph"]]) {
    await p.locator(`.panes [data-pane="${pane}"]`).tap();
    if (!(await p.locator(shows).isVisible())) errors.push(`${where}: the ${pane} pane shows nothing`);
    if (await p.locator(".p-graph").isVisible() !== (pane === "graph")) errors.push(`${where}: the graph shows with the ${pane} pane`);
  }
  // The New definition form is in the side pane: asking for it shows it.
  await p.locator('.panes [data-pane="nav"]').tap();
  await p.locator('[data-act="new-def"]').first().tap();
  if (!(await p.locator("#f-def-name").isVisible())) errors.push(`${where}: + New definition opened its form out of sight`);
  await p.locator('[data-act="new-def"]').first().evaluate((b) => (b as HTMLElement).click()).catch(() => {});
  // + New program fills its hole from the palette: the palette shows, and
  // tapping the hole, already picked, in Text brings it back (BACKLOG E121).
  await p.locator('.panes [data-pane="nav"]').tap();
  await p.locator('[data-act="new-program"]').first().tap();
  if (!(await p.locator("#f-query").isVisible())) errors.push(`${where}: + New program left the palette out of sight`);
  await p.locator('.panes [data-pane="text"]').tap();
  await p.locator(".blocks-wrap .hole").first().tap({ timeout: 10000 }).catch(() => errors.push(`${where}: no hole to tap in the new program`));
  if (!(await soon(() => p.locator("#f-query").isVisible()))) errors.push(`${where}: tapping the new program's hole didn't bring the palette`);
  await p.locator('.panes [data-pane="graph"]').tap();
  // A program's graph is drawn a task after it opens, fitted and measured
  // for its map in the frames after (E319k): the map's button settles then.
  await p.waitForTimeout(300);
  // The map would cover a phone's graph: it starts put away, and Map
  // brings it out.
  if (await p.locator(".p-graph .minimap").isVisible()) errors.push(`${where}: the map covers the graph on a phone`);
  else if (await p.locator(".p-graph .map-toggle").isVisible()) {
    await p.locator(".p-graph .map-toggle").tap();
    if (!(await p.locator(".p-graph .minimap").isVisible())) errors.push(`${where}: Map didn't show the map`);
    await p.locator(".p-graph .map-toggle").tap();
  }
  // A touch held still is a right-click: the graph's menu opens.
  const bb = (await p.locator(".p-graph svg.canvas").boundingBox())!;
  const cdp = await p.context().newCDPSession(p);
  const hold = async (x: number, y: number) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await p.waitForTimeout(700);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await p.waitForTimeout(100);
  };
  // Two fingers moving apart zoom in.
  const scale = async () => Number(/scale\(([\d.]+)\)/.exec((await p.locator(".p-graph svg.canvas > g.world").getAttribute("transform")) ?? "")?.[1] ?? 0);
  const z0 = await scale(), c = { x: bb.x + bb.width / 2, y: bb.y + 40 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: c.x - 30, y: c.y, id: 1 }, { x: c.x + 30, y: c.y, id: 2 }] });
  for (let i = 1; i <= 5; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: c.x - 30 - i * 10, y: c.y, id: 1 }, { x: c.x + 30 + i * 10, y: c.y, id: 2 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  if (!(await scale() > z0)) errors.push(`${where}: a pinch didn't zoom in (${z0} to ${await scale()})`);
  await hold(bb.x + bb.width - 20, bb.y + 20);
  // On a busy machine the press's timer can fire after the finger lifts.
  await p.locator(".ctx-menu").first().waitFor({ timeout: 2000 }).catch(() => {});
  if ((await p.locator(".ctx-menu").count()) !== 1) errors.push(`${where}: a long press opened ${await p.locator(".ctx-menu").count()} menus`);
  await p.keyboard.press("Escape");
  // Pick two nodes by touch: both stay picked.
  const nodes = await p.locator(".p-graph .items [data-move]").evaluateAll((els) => els.flatMap((e) => {
    const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    return document.elementFromPoint(x, y) === e ? [[x, y]] : [];
  }).slice(0, 2));
  for (const [x, y] of nodes) {
    await hold(x, y);
    await p.locator('.ctx-menu [data-menu="pick"]').tap({ timeout: 1000 }).catch(() => {});
  }
  const picked = await p.locator(".p-graph svg.canvas rect.picked").count();
  if (nodes.length === 2 && picked !== 2) errors.push(`${where}: two nodes picked by touch, ${picked} stay picked`);
  // In the text pane too, a long press on a part opens its menu (BACKLOG E102).
  await p.keyboard.press("Escape");
  await p.locator('.panes [data-pane="text"]').tap();
  const part = await p.locator(".blocks-wrap [data-id]").evaluateAll((els) => els.flatMap((e) => {
    const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    return r.width && document.elementFromPoint(x, y) === e ? [[x, y]] : [];
  })[0]);
  if (!part) errors.push(`${where}: no part of the blocks to press`);
  else {
    await hold(part[0], part[1]);
    if ((await p.locator(".ctx-menu").count()) !== 1) errors.push(`${where}: a long press on the blocks opened ${await p.locator(".ctx-menu").count()} menus`);
  }
  await p.close();
}

// reactive.html, next to the editor: both Cells programs run, and a click
// and a slider change what they should.
async function cellsPage() {
  where = "reactive.html";
  const p = await pageOf();
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  p.on("console", (m) => { if (m.type() === "error") errors.push(`${where}: ${m.text()}`); });
  await p.goto(new URL("reactive.html", page).href);
  await p.locator("#counter .ui-button", { hasText: "+" }).click();
  const count = await p.locator("#counter .ui-text").first().innerText();
  if (count !== "1") errors.push(`${where}: the counter shows ${count} after one click`);
  await p.locator("#fractions input[type=range]").nth(1).fill("4");
  const square = await p.locator("#fractions .ui-text").last().innerText();
  if (!square.endsWith("= [4]")) errors.push(`${where}: √4 × √4 shows ${square}`);
  // The nested to-do outline (I35): ticking a step deep in it counts.
  await p.locator("#outline .todo-line", { hasText: "ask Ana" }).getByTitle("Tick").click();
  const done = await p.locator("#outline .todo-count").innerText();
  if (done !== "3 of 7 done") errors.push(`${where}: ticking ask Ana leaves the outline at ${done}`);
  await p.close();
}

// The page programs, live above Run: dice draws and a click changes it,
// it survives the editor redrawing, and Save page gives a file that runs.
async function pagePreview() {
  where = "page preview";
  const ctx = await contextOf({ acceptDownloads: true });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  p.on("console", (m) => { if (m.type() === "error") errors.push(`${where}: ${m.text()}`); });
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Two dice" }).click();
  const f = p.frameLocator("iframe.page");
  // Once it's drawn: read before, the frame is still the empty one.
  await f.locator("#hundred").waitFor({ timeout: 30000 }).catch(() => {});
  // The page has the base look (page.ts PAGE_BASE), not the browser's serif.
  const font = await f.locator("body").evaluate((e) => getComputedStyle(e).fontFamily);
  if (!font.includes("system-ui")) errors.push(`${where}: the page is in the browser's default font (${font})`);
  // Compiled, as the page mostly runs: interpreted, Roll 100 can take
  // longer than an update may on the editor's thread (E319d), and stops.
  await p.locator("iframe.page[data-compiled]").waitFor({ state: "attached", timeout: 60000 }).catch(() => errors.push(`${where}: dice wasn't compiled in a minute`));
  await f.locator("#hundred").click();
  const status = () => f.locator("#status").innerText({ timeout: 2000 }).catch(() => "(no status)");
  // The page can be made again after a click (compiled in a worker, a
  // program's page started after its drawing, E319k): what it says is
  // waited for, a few seconds at most.
  const says = async (want: string) => { for (const end = Date.now() + 5000; Date.now() < end; await p.waitForTimeout(100)) if ((await status()).startsWith(want)) return true; return false; };
  if (!(await says("Rolls: 100;"))) errors.push(`${where}: after Roll 100 the page says ${await status()}`);
  await p.locator("[data-def]").nth(1).click();
  if (!(await says("Rolls: 100;"))) errors.push(`${where}: the editor redrew and the page says ${await status()}`);
  // Its buttons still work after the redraw, and back on main.
  await f.locator("#roll").click();
  if (!(await says("Rolls: 101;"))) errors.push(`${where}: Roll after opening another definition: the page says ${await status()}`);
  // The status bar says what was done on the page.
  if (!(await p.locator(".status[role=status]").innerText()).includes("Clicked “Roll”")) errors.push(`${where}: the status bar says nothing of the click on Roll`);
  await p.locator("[data-def]", { hasText: /^main$/ }).click();
  // The page is main's run: no Run main that would print its insides.
  if (await p.locator('[data-act="t-run"]').count()) errors.push(`${where}: a page's main offers Run main`);
  await f.locator("#roll").click();
  if (!(await says("Rolls: 102;"))) errors.push(`${where}: Roll after going back to main: the page says ${await status()}`);
  // Another program and back: the page is as it was, and still answers.
  await p.locator('[data-set="program"][data-value="backwards"]').click();
  await p.locator('[data-set="program"]', { hasText: "Two dice" }).click();
  if (!(await says("Rolls: 102;"))) errors.push(`${where}: after another program and back the page says ${await status()}`);
  await f.locator("#roll").click();
  if (!(await says("Rolls: 103;"))) errors.push(`${where}: Roll after another program and back: the page says ${await status()}`);
  // Paused, a step back, and on again: the compiled page (the site's
  // prebuilt one) takes over from the step with its rolls (I253).
  await p.locator(".page-steps button", { hasText: /^Pause$/ }).click();
  // Pause on a compiled page waits for a worker (runCodeAsk.ts, E319j).
  await p.locator(".page-steps button", { hasText: "Back" }).click({ timeout: 30000 }).catch(() => errors.push(`${where}: Pause offered no step back`));
  if (!(await says("Rolls: 102;"))) errors.push(`${where}: a step back from 103 rolls shows ${await status()}`);
  await p.locator(".page-steps button", { hasText: "Go on from here" }).click({ timeout: 2000 }).catch(() => {});
  await p.waitForTimeout(200);
  if (!(await says("Rolls: 102;"))) errors.push(`${where}: going on from 102 rolls shows ${await status()}`);
  await f.locator("#roll").click();
  if (!(await says("Rolls: 103;"))) errors.push(`${where}: Roll after going on: the page says ${await status()}`);
  // A helper giving an Html is drawn in Run, not printed (I256).
  await p.locator("[data-def]", { hasText: /^bars$/ }).first().click();
  if (!(await p.locator(".run output").allInnerTexts()).includes("an Html, drawn below") || !(await p.locator("iframe.html-part").count())) errors.push(`${where}: bars's Html isn't drawn in Run`);
  await p.locator("[data-def]", { hasText: /^main$/ }).click();
  // A part with a frame handler is only a picture, and stops when it's gone:
  // spacetime's `charges moving` failed every frame, for good (I263).
  await p.locator('[data-set="program"]', { hasText: "Spacetime" }).click();
  await p.locator("[data-def]", { hasText: /^charges moving$/ }).first().click();
  await p.waitForTimeout(1000);
  // What's typed in a page's field is said too (BACKLOG E76).
  await p.locator('[data-set="program"]', { hasText: "Unit converter" }).click();
  const field = f.locator("input").first();
  await field.fill("100");
  await field.press("Enter");
  if (!(await soon(async () => (await p.locator(".status[role=status]").innerText()).includes("Typed 100 in")))) errors.push(`${where}: the status bar says nothing of typing 100 in the converter`);
  // A function that reads files doesn't offer to run backwards: the search
  // would read once per guess (BACKLOG E150).
  await p.locator("[data-def]", { hasText: /^quantity$/ }).click();
  if (await p.locator(".status-line.bad").count() || !(await p.locator(".run .hint, p.hint").allInnerTexts()).some((t) => t.includes("Forwards only"))) errors.push(`${where}: quantity, which reads files, offers to run backwards`);
  await p.locator('[data-set="program"]', { hasText: "Two dice" }).click();
  const [file] = await Promise.all([p.waitForEvent("download"), p.locator('[data-act="page-save"]').click()]);
  // Saved where its name says it's a page, or the browser shows it as text.
  const saved = join(mkdtempSync(join(tmpdir(), "smoke-")), file.suggestedFilename());
  await file.saveAs(saved);
  const q = await ctx.newPage();
  q.on("pageerror", (e) => errors.push(`${where}, saved page: ${e.stack ?? e.message}`));
  await q.goto(pathToFileURL(saved).href);
  await q.locator("#hundred").click();
  if (!(await q.locator("#status").innerText()).startsWith("Rolls: 100;")) errors.push(`${where}: the saved page didn't roll`);
  await ctx.close();
}

// An edit to a page's program is compiled off the editor's thread and the
// compiled page takes over (I348): the compile was asked with the edit
// alone and failed, and the looper's compiled page overflowed the stack
// taking over, so each edit ran the page interpreted on the editor's
// thread (4 s an edit, flock at 0.5 frames a second). The looper isn't
// here: from a file its sound doesn't load (cells.test.ts has its stack).
async function pageEditCompiles() {
  const ctx = await contextOf({ viewport: { width: 1400, height: 1000 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  for (const [program, def] of [["Pond, fish and herons", "main"], ["Flock, 3D boids", "birds on page"]]) {
    where = `edited page: ${program} / ${def}`;
    await p.locator('[data-set="program"]', { hasText: program }).first().click();
    // An opened program draws again soon after (its page and graph in
    // tasks of their own, E319k): the row is clicked once it's the one shown.
    for (let i = 0; i < 50; i++) {
      if (await p.locator("[data-def]", { hasText: new RegExp(`^${def}$`) }).first().evaluate((e) => e.isConnected && ((e as HTMLElement).click(), true))) break;
      await p.waitForTimeout(100);
    }
    // The first number shown, in Blocks or the graph.
    let lit = false;
    for (let i = 0; i < 50 && !lit; i++) {
      lit = await p.locator(".x[data-id]").evaluateAll((els) => { const e = els.find((e) => !e.querySelector("[data-id]") && /^\d+(\.\d+)?$/.test(e.textContent!.trim()) && (e as HTMLElement).offsetParent); e?.setAttribute("data-smoke-lit", ""); return !!e; });
      if (!lit) await p.waitForTimeout(100);
    }
    if (!lit) { errors.push(`${where}: no number to edit`); continue; }
    await p.locator("[data-smoke-lit]").first().click();
    const field = p.locator("#f-lit");
    await field.fill(String(Number(await field.inputValue()) + 1));
    await field.press("Enter");
    const status = () => p.locator(".page-box > p[role=status]").first().innerText({ timeout: 2000 }).catch(() => "");
    const t0 = Date.now();
    while (Date.now() - t0 < 60000 && /ompiling|Loading/.test(await status())) await p.waitForTimeout(250);
    const said = await status();
    if (/Interpreted|ompiling|Loading|stopped/.test(said)) errors.push(`${where}: after an edit the page says “${said}”, not the compiled page`);
  }
  await ctx.close();
}

await visit(null);
await navScroll();
await textKeepsPlace();
await foldedFrame();
await plusDrop();
await swapDrop();
await looseValue();
await editKeepsPlaces();
await stepOrder();
await searchGoesOn();
await groupPicked();
await patternRows();
await firstSteps();
await dotOnWire();
await pagePreview();
await pageEditCompiles();
await cellsPage();
await phone();
await browser.close();
console.log(`${defs} definitions`);
if (errors.length) {
  console.error(errors.join("\n\n"));
  process.exit(1);
}
