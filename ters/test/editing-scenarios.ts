// The editing gestures, one scenario each, on the editor's own page in
// Node (test/editor-page.ts, TESTING.md T10), written as they were in the
// browser smoke (editor/smoke.ts) against a stand-in for Playwright's page.
// The ones that need where things are on screen stay in the browser.
// Run in three test files (editing.test.ts, editing-2.test.ts,
// editing-3.test.ts), which node --test runs side by side: one file took
// 160 s, the three 85 s at once (T14s).

import { test } from "node:test";
import assert from "node:assert/strict";
import { Lang } from "../src/lang/dsl.ts";
import { base, baseNames } from "../src/lang/load.ts";
import { B } from "../src/prelude.ts";
import { toFile } from "../src/files.ts";
import { everyKept, keptDocs, openEditor } from "./editor-page.ts";

const page = "index.html";
const errors: string[] = [];
let where = "";
const open: ReturnType<typeof openEditor>[] = [];
const noop = () => {};
// Playwright's browser and page, as far as the scenarios use them.
const browser = {
  async newPage(_?: unknown) {
    const e = openEditor();
    open.push(e);
    type Said = { stack?: string; message: string; type(): string; text(): string };
    let onConsole: (said: Said) => void = noop;
    const take = () => { for (const m of e.errors.splice(0)) onConsole({ message: m, type: () => "error", text: () => m }); };
    return {
      // What the page throws or logs as an error is said once, as an error.
      on(kind: string, f: (said: Said) => void) { if (kind === "console") onConsole = f; else if (onConsole === noop) onConsole = f; },
      async goto(_: string) {},
      locator: (s: string, o?: { hasText?: string | RegExp }) => e.locator(s, o),
      keyboard: e.keyboard,
      mouse: e.mouse,
      async setViewportSize() { throw new Error("needs a browser's layout"); },
      async waitForTimeout(ms: number) { await new Promise((r) => setTimeout(r, ms)); },
      async waitForEvent(): Promise<never> { throw new Error("needs a browser"); },
      evaluate: e.evaluate,
      workers: e.workers,
      async close() { take(); await e.close(); },
      take,
    };
  },
};
async function stopped(p: { locator(s: string): { allInnerTexts(): Promise<string[]> } }) {
  for (const line of await p.locator(".status-line.bad").allInnerTexts()) errors.push(`${where}: ${line}`);
}

// A program of your own, deleted and brought back with Undo: nothing is
// lost to a stray click on Delete.
async function deleteAndUndo() {
  where = "delete and undo";
  const p = await browser.newPage();
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  p.on("console", (m) => { if (m.type() === "error") errors.push(`${where}: ${m.text()}`); });
  await p.goto(page);
  const programs = async () => (await p.locator(".nav-row:not([data-def])").allInnerTexts()).map((s) => s.trim());
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  await p.locator('[data-panel="program"]').click();
  await p.locator('button[data-act="delete-program"]').click();
  if ((await programs()).includes("Untitled 1")) errors.push(`${where}: Delete left the program in the list`);
  await p.locator('button[data-act="undo"]').first().click();
  if (!(await programs()).includes("Untitled 1")) errors.push(`${where}: Undo didn't bring the program back`);
  await p.close();
}

// Change the function is one change: one Undo puts the old function back.
async function swapAndUndo() {
  where = "change the function, then undo";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  // A small program of its own (T14j): on physics' fall each palette here
  // took 1.5 to 3 s; units are checked on fall below.
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click().catch(() => {});
  await p.locator("#f-def-name").fill("distance");
  await p.locator("#f-def-inputs").fill("drift, drop, speed");
  await p.locator("button", { hasText: "Create" }).click();
  await p.locator(".hole").first().click();
  await p.locator("#f-query").fill("drift + drop · speed"); await p.waitForTimeout(400);
  await p.keyboard.press("Enter");
  const distance = async () => (await p.locator(".p-text").innerText()).split("\n").find((l) => l.startsWith("distance("))?.replace(/^distance\(drift, drop, speed\) = /, "").trim();
  await p.locator(".p-graph g:has(> text:text-is('+')) > rect.cn").first().click({ button: "right" });
  // Each item says what it does, and a greyed one says why (BACKLOG E88).
  // in its tooltip: the item itself is one line (I9051).
  const greyed = await p.locator(".ctx-menu .ctx-item[aria-disabled]").count(), why = await p.locator('.ctx-menu .ctx-item[aria-disabled][title^="Can\'t: "]').count();
  if (greyed !== why) errors.push(`${where}: ${greyed - why} greyed menu items don't say why`);
  if (!(await p.locator('.ctx-menu [data-menu="pick"][title]').count())) errors.push(`${where}: Pick doesn't say what it does`);
  const tall = await p.locator(".ctx-menu .ctx-item").evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height > 34 || e.children.length).map((e) => e.textContent));
  if (tall.length) errors.push(`${where}: menu items of more than one line: ${tall.join(" | ")}`);
  await p.locator('[data-menu="swap"]').click();
  // A generic function says what its a stands for (BACKLOG E71), once (E72).
  const subtracts = await p.locator(".ctx-menu .palette .opt", { hasText: /^subtract/ }).allInnerTexts();
  if (subtracts.length !== 1 || !subtracts[0].includes("where a is a Number")) errors.push(`${where}: the palette lists subtract as ${JSON.stringify(subtracts)}`);
  await p.locator("button", { hasText: /^subtract/ }).first().click();
  if ((await distance()) !== "drift − drop · speed") errors.push(`${where}: after picking subtract the text reads ${await distance()}`);
  await p.locator('button[data-act="undo"]').first().click();
  if ((await distance()) !== "drift + drop · speed") errors.push(`${where}: one Undo leaves ${await distance()}`);
  // Insert a node after it says so, not "Wrapped it" (I33).
  await p.locator(".p-graph g:has(> text:text-is('·')) > rect.cn").first().click({ button: "right" });
  await p.locator('[data-menu="wrap"]').click();
  await p.locator("#m-query").fill("negate"); await p.waitForTimeout(400);
  await p.locator(".ctx-menu button", { hasText: /^negate/ }).first().click({ timeout: 2000 }).catch(() => errors.push(`${where}: no negate to insert after ·`));
  if (!/^Inserted the call after it/.test(await p.locator(".status").innerText())) errors.push(`${where}: inserting a node after · says ${await p.locator(".status").innerText()}`);
  await p.locator('button[data-act="undo"]').first().click();
  // The same from the Blocks pane: right-click its +, which stands for the
  // call as the graph's node does.
  where = "change the function from the Blocks pane";
  await p.locator(".blocks-wrap .op", { hasText: "+" }).first().click({ button: "right" });
  await p.locator('.ctx-menu [data-menu="swap"]').click({ timeout: 2000 }).catch(() => errors.push(`${where}: no Change the function in its menu`));
  await p.locator("button", { hasText: /^subtract/ }).first().click({ timeout: 2000 }).catch(() => {});
  if ((await distance()) !== "drift − drop · speed") errors.push(`${where}: after picking subtract the text reads ${await distance()}`);
  // Any part is replaced in one step from its panel, and one Undo puts it
  // back (BACKLOG E86).
  where = "replace a part with another";
  await p.locator(".blocks-wrap .ref.var", { hasText: /^drop$/ }).last().click();
  await p.locator('[data-act="t-replace"]').click({ timeout: 2000 }).catch(() => errors.push(`${where}: a selected variable's panel has no Replace with`));
  await p.locator(".palette .opt", { hasText: /^drift/ }).first().click({ timeout: 2000 }).catch(() => errors.push(`${where}: Replace with doesn't offer drift`));
  if ((await distance()) !== "drift − drift · speed") errors.push(`${where}: after picking drift the text reads ${await distance()}`);
  await p.locator('button[data-act="undo"]').first().click();
  if ((await distance()) !== "drift − drop · speed") errors.push(`${where}: one Undo leaves ${await distance()}`);
  // Right-click on the blocks' empty space adds a value, as the graph's
  // canvas does (BACKLOG E100); Undo takes it back.
  where = "add a value from the blocks";
  // A step a line, or short steps on one line in braces (E297, E299).
  const steps = async () => ((await p.locator(".p-text").innerText()).match(/(?:^|[{;])[ \t]*\S+ = /gm) ?? []).length;
  const had = await steps();
  await p.locator(".blocks-wrap").dispatchEvent("contextmenu", { clientX: 600, clientY: 700 });
  // A hole of any type is offered everything, so its palette takes seconds (E103).
  await p.locator('.ctx-menu [data-menu="add"]').click({ timeout: 15000 }).catch(() => errors.push(`${where}: no Add a value on the blocks' empty space`));
  if ((await steps()) !== had + 1) errors.push(`${where}: no new named value (${had} before, ${await steps()} after)`);
  await p.keyboard.press("Escape");
  await p.locator('button[data-act="undo"]').first().click();
  await p.close();
  // On physics' fall, with its units.
  where = "a function that doesn't fit";
  const q = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  q.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await q.goto(page);
  await q.locator("[data-def]", { hasText: /^fall$/ }).click();
  // A function that doesn't fit, named in full, says why: speed · time is
  // m/s by s, and subtract would take two of one unit (BACKLOG E126).
  await q.locator(".p-graph g:has(> text:text-is('·')) > rect.cn").first().click({ button: "right" });
  await q.locator('[data-menu="swap"]').click();
  await q.locator("#m-query").fill("subtract"); await q.waitForTimeout(400);
  const refusal = await q.locator(".ctx-menu .palette").innerText();
  if (!/subtract doesn't fit here: .*(m\/s|s\b)/s.test(refusal)) errors.push(`${where}: subtract over speed · time is refused with ${JSON.stringify(refusal)}`);
  // Escape before anything is picked puts the · back (QA8 M2).
  await q.keyboard.press("Escape");
  if ((await q.locator(".p-text .body").innerText()).includes("□") || !(await q.locator(".p-graph text:text-is('·')").count())) errors.push(`${where}: Escape left a hole where · was`);
  // A function's name picks its whole call, whose panel changes the
  // function (BACKLOG E92).
  where = "a function's name in the blocks";
  await q.locator("[data-def]", { hasText: /^main$/ }).first().click();
  await q.locator(".blocks-wrap .head", { hasText: /^print$/ }).first().click({ timeout: 2000 }).catch(() => errors.push(`${where}: main shows no print by name`));
  const head = (await q.locator(".insp-head").first().innerText()).trim();
  if (head !== "Step (call)") errors.push(`${where}: clicking it selects a ${JSON.stringify(head)}, not the call`);
  await q.locator('[data-act="t-swap"]').click({ timeout: 2000 }).catch(() => errors.push(`${where}: the call's panel has no Change the function`));
  if (!(await q.locator("#f-query").count())) errors.push(`${where}: Change the function doesn't open the palette`);
  await q.close();
}

// A data type's panel lists the interfaces, and Implement writes one: the
// interface's record at the type, a hole per operation wanting it there
// (BACKLOG E137, INTERFACES.md step 5).
async function implementInterface() {
  where = "implementing an interface";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator('[data-set="new-kind"][data-value="type"]').click();
  // A type named like the library's is refused at the name (E217).
  await p.locator("#f-def-name").fill("Event");
  await p.locator("#f-def-case").fill("arrive");
  await p.locator("button", { hasText: "Create" }).click();
  if (!/Refused: the library has a type named Event/.test(await p.locator(".status").innerText())) errors.push(`${where}: a new type named Event isn't refused`);
  await p.locator("#f-def-name").fill("Wave");
  await p.locator("#f-def-case").fill("wave");
  await p.locator("button", { hasText: "Create" }).click();
  await p.locator(".structure .srow", { hasText: "Trig" }).locator("button", { hasText: "Implement" }).click({ timeout: 5000 }).catch(() => errors.push(`${where}: Wave's panel doesn't offer to implement Trig`));
  const text = (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  // One line per operation, by its name (BACKLOG E151).
  if (!/trig at Wave› : Trig Wave/.test(text) || !/= sin: □/.test(text) || /trig\(/.test(text) || (text.match(/□/g) ?? []).length !== (text.match(/\w: □/g) ?? []).length) errors.push(`${where}: not a hole per operation at Wave: ${text.slice(0, 200)}`);
  // The graph draws it as Trig at Wave, an input per operation (BACKLOG E152).
  const impl = (await p.locator(".p-graph svg.canvas").first().textContent()) ?? "";
  if (!impl.includes("Trig at Wave") || !impl.includes("sin") || /\btrig\b/.test(impl)) errors.push(`${where}: the graph draws the implementation as ${impl.slice(0, 160)}`);
  await p.locator(".p-text .hole").first().click();
  if (!(await p.locator(".side .typeline", { hasText: "sin at Wave" }).count())) errors.push(`${where}: sin's hole doesn't say it is sin at Wave`);
  if (!(await p.locator(".typeline", { hasText: "(Wave) -> Wave" }).count())) errors.push(`${where}: sin's hole doesn't want (Wave) -> Wave`);
  // A new interface of the program's own (BACKLOG E138).
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator('[data-set="new-kind"][data-value="interface"]').click();
  await p.locator("#f-def-name").fill("Halving");
  await p.locator("#f-def-case").fill("half");
  await p.locator("button", { hasText: "Create" }).click();
  await p.locator("#f-new-op").fill("twice");
  await p.locator("button", { hasText: "Add operation" }).click();
  const iface = (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  // It reads as its operations, not as the record that holds them (BACKLOG E151).
  if (!/interface Halving a half : \(a\) -> a twice : \(a\) -> a/.test(iface) || /\bhalving\(/.test(iface)) errors.push(`${where}: the new interface reads ${iface.slice(0, 120)}`);
  // An operation's Takes and Gives change from its panel (BACKLOG E142),
  // which adding it opens. (A link to it from the side, looked for here
  // until T14o, isn't there, and waiting 5 s for it was a third of the test.)
  await p.locator("#f-op-takes").selectOption("2", { timeout: 5000 }).catch(() => errors.push(`${where}: an operation's panel has no Takes`));
  await p.locator("#f-op-gives").selectOption({ label: "Bool" }).catch(() => {});
  await p.locator(".side button", { hasText: /^Change$/ }).click({ timeout: 5000 }).catch(() => errors.push(`${where}: an operation's panel has no Change`));
  const changed = (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  if (!changed.includes("twice : (a, a) -> Bool")) errors.push(`${where}: changed, the interface reads ${changed.slice(0, 120)}`);
  // The graph draws it as an interface, one node per operation (BACKLOG E141).
  const drawn = (await p.locator(".p-graph svg.canvas").first().textContent()) ?? "";
  if (!drawn.includes("interface Halving: its operations") || !drawn.includes("(a) -> a") || /\bhalving\b/.test(drawn)) errors.push(`${where}: the graph draws ${drawn.slice(0, 160)}`);
  await p.close();
}

// An action that may give no answer (a Choice) isn't offered a Run that
// can only fail: the panel says how to run it, and its values still show.
async function choiceAction() {
  where = "an action with a Choice";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator("#f-def-name").fill("sum");
  await p.locator("button", { hasText: "Create" }).click();
  await p.locator(".hole").first().click();
  await p.locator("#f-query").fill("fraction(1, 2) + fraction(1, 3)"); await p.waitForTimeout(400);
  await p.keyboard.press("Enter");
  if (await p.locator('[data-act="t-run"]').count()) errors.push(`${where}: Run is offered, and can only fail`);
  if (!(await p.locator(".run", { hasText: "first(" }).count())) errors.push(`${where}: the panel doesn't say how to run it`);
  await p.locator('[data-act="t-values"]').click({ timeout: 2000 }).catch(() => errors.push(`${where}: no Show values`));
  const gives = await p.locator(".run").first().innerText();
  if (!/First answer:\s*5\/6/.test(gives)) errors.push(`${where}: Show values reads ${JSON.stringify(gives)}`);
  await p.close();
}

// Ersagun's edit (BACKLOG E81, E82): die() for the seed of a hundred
// rolls. Its type is held while the hole is open and has no Random, so
// die() isn't offered; the panel says so and how to let it loosen, after
// which die() fills it and the type does Random.
async function heldSeed() {
  where = "die() as a hundred rolls' seed";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Two dice" }).click();
  await p.locator("[data-def]", { hasText: /^a hundred rolls$/ }).click();
  await p.locator(".blocks-wrap .ref.var", { hasText: /^seed$/ }).first().click();
  await p.keyboard.press("Delete");
  const head = (await p.locator(".insp-head").first().innerText()).trim();
  if (head !== "Hole") errors.push(`${where}: the Selected panel heads the hole ${JSON.stringify(head)}, not just Hole`);
  const die = p.locator(".palette .opt", { hasText: /^die\(\)/ });
  await p.locator("#f-query").fill("die()"); await p.waitForTimeout(400);
  if (await die.count()) errors.push(`${where}: die() is offered while the type is held`);
  const loosen = p.locator(".held button", { hasText: "Loosen type" });
  // The type is kept again where Redo brings the hole back, or Undo does
  // once it was filled, and after another program was open (I4034).
  const kept = async (after: string) => {
    await p.waitForTimeout(50);
    await p.locator(".blocks-wrap .hole").first().click({ timeout: 2000 }).catch(() => errors.push(`${where}: no hole after ${after}`));
    if (!(await loosen.count())) errors.push(`${where}: after ${after} its type is no longer kept: ${(await p.locator(".p-text").innerText()).replace(/\s+/g, " ").slice(0, 200)}`);
  };
  const press = (act: string) => p.locator(`button[data-act="${act}"]`).first().click();
  await press("undo"); await press("redo"); await kept("Undo and Redo");
  await p.locator("#f-query").fill("7"); await p.locator("#f-query").press("Enter"); await p.waitForTimeout(50);
  if (await p.locator(".blocks-wrap .hole").count()) errors.push(`${where}: 7 doesn't fill it`);
  await press("undo"); await kept("a fill and its Undo");
  await p.locator('[data-set="program"]', { hasText: /^Pig/ }).first().click(); await p.waitForTimeout(50);
  await p.locator('[data-set="program"]', { hasText: "Two dice" }).first().click(); await p.waitForTimeout(50);
  await p.locator("[data-def]", { hasText: /^a hundred rolls$/ }).first().click();
  await kept("another program was open");
  if (!(await loosen.count())) errors.push(`${where}: the hole's panel doesn't say the type is held, nor offer Loosen type`);
  else {
    await loosen.click();
    await p.locator("#f-query").fill("die()"); await p.waitForTimeout(400);
    await die.first().click({ timeout: 2000 }).catch(() => errors.push(`${where}: after Loosen type die() isn't offered`));
    if (!(await p.locator(".p-text").innerText()).includes("Random")) errors.push(`${where}: filled with die(), its type doesn't say Random`);
  }
  // A program with no units keeps the unit chooser folded (BACKLOG E87).
  where = "a dice seed's panel";
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  await p.locator(".blocks-wrap .lit", { hasText: /^7$/ }).first().click({ timeout: 2000 }).catch(() => errors.push(`${where}: main shows no 7`));
  if (await p.locator(".sub-head", { hasText: "Unit" }).count()) errors.push(`${where}: the unit chooser shows in a program with no units`);
  if (!(await p.locator("details.units summary").count())) errors.push(`${where}: no folded Give it a unit`);
  await p.close();
}

// A list's items are added, moved and taken out from the panel, in either
// view, and the graph's + adds one at the end (BACKLOG E91): the button row
// of two dice's main.
async function listItems() {
  where = "a list's items";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Two dice" }).click();
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  const text = async () => (await p.locator(".p-text").innerText()).replace(/\s+/g, " ");
  const before = await text();
  await p.locator(".blocks-wrap .head", { hasText: /^h1$/ }).first().click();
  const head = (await p.locator(".sub-head", { hasText: /^Item \d+ of \d+ · the list/ }).count());
  if (!head) errors.push(`${where}: h1(…) in main's list doesn't say it's an item`);
  await p.locator("button", { hasText: /^Add after$/ }).click({ timeout: 2000 }).catch(() => errors.push(`${where}: no Add after`));
  if ((await p.locator(".insp-head").first().innerText()).trim() !== "Hole") errors.push(`${where}: the new item isn't a selected hole`);
  if (!/h1\(\[words\("Two dice"\)\]\), □/.test(await text())) errors.push(`${where}: no hole after h1 in ${(await text()).slice(400, 600)}`);
  await p.locator("button", { hasText: /^Earlier$/ }).click({ timeout: 2000 }).catch(() => errors.push(`${where}: a new item can't move earlier`));
  if (!/[\[,] □\S*, h1\(/.test(await text())) errors.push(`${where}: Earlier didn't put the hole first`);
  await p.locator("button", { hasText: /^Remove$/ }).click({ timeout: 2000 }).catch(() => errors.push(`${where}: no Remove`));
  if ((await text()) !== before) errors.push(`${where}: taking the new item out doesn't give back main`);
  const holes = await p.locator(".p-graph .pill.hole, .p-graph circle.inp.empty").count();
  // The first + may be off the visible part of the canvas: press it where it is.
  await p.locator(".p-graph .add-inp").first().dispatchEvent("pointerdown", { button: 0 }, { timeout: 2000 }).catch(() => errors.push(`${where}: the graph has no + on a list or a chain`));
  if ((await p.locator(".p-graph .pill.hole, .p-graph circle.inp.empty").count()) <= holes) errors.push(`${where}: the graph's + didn't add a hole`);
  // It's an empty input, not a node (BACKLOG E115), and a click on it is
  // the palette's, as a hole's is.
  const empty = p.locator(".p-graph circle.inp.empty");
  if (!(await empty.count())) errors.push(`${where}: the new item isn't drawn as an empty input`);
  else {
    await empty.first().dispatchEvent("click");
    if ((await p.locator(".insp-head").first().innerText()).trim() !== "Hole") errors.push(`${where}: clicking the empty input doesn't select its hole`);
  }
  await p.close();
}

// Cases that say the same thing read once, as the otherwise, and are one
// row to edit (PATTERNS.md step 4): the conjugation page's bands has two cases that
// give back nil. Changing the otherwise changes both, in one undo step.
async function sharedRow() {
  where = "a shared otherwise row";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: /conjugation/i }).first().click();
  await p.locator("[data-def]", { hasText: /^bands$/ }).first().click();
  const text = async () => (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  if (!/otherwise → nil/.test(await text())) errors.push(`${where}: bands reads ${await text()}`);
  const same = p.locator('.p-text .kw[title^="The same in 2 places"]');
  if ((await same.count()) !== 1) errors.push(`${where}: the otherwise doesn't say it's the same in 2 places`);
  await p.locator(".p-text .body [data-id]", { hasText: /^nil$/ }).last().click();
  await p.keyboard.press("Delete");
  const after = await text();
  // Cleared, each case has its own hole, as the graph draws them (E189).
  if (/otherwise/.test(after) || /→ nil/.test(after) || (after.match(/□/g) ?? []).length !== 2) errors.push(`${where}: after clearing the otherwise, bands reads ${after}`);
  if (!/2 places/.test(await p.locator(".status").innerText())) errors.push(`${where}: the note doesn't say both places changed`);
  await p.locator('button[data-act="undo"]').first().click();
  if (!/otherwise → nil/.test(await text())) errors.push(`${where}: one Undo doesn't bring both back: ${await text()}`);
  await p.close();
}

// Match deeper on a field of a row (PATTERNS.md "Editing"): refused while
// the row reads the field whole; once it doesn't, the field opens into
// its cases, the rows read as longer patterns.
async function matchDeeper() {
  where = "match deeper";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: /conjugation/i }).first().click();
  await p.locator("[data-def]", { hasText: /^bands$/ }).first().click();
  const text = async () => (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  const more = p.locator(".p-text .body [data-id]", { hasText: /^more\b/ }).first();
  const deeper = p.locator('button:text-is("Match deeper")');
  await more.click();
  if (!(await deeper.isDisabled().catch(() => false)) || !/reads more whole/.test((await deeper.getAttribute("title").catch(() => "")) ?? "")) errors.push(`${where}: Match deeper on more isn't refused while bands(more) reads it`);
  await p.locator(".p-text .body [data-id]", { hasText: /^cons$/ }).first().click();
  await p.locator('[data-act="t-clear"]').first().click();
  await more.click();
  await deeper.click({ timeout: 5000 }).catch(() => errors.push(`${where}: no Match deeper on more once its row is a hole`));
  if (!/^Matched deeper/.test(await p.locator(".status").innerText())) errors.push(`${where}: ${await p.locator(".status").innerText()}`);
  if (!/\[a, b\] →/.test(await text())) errors.push(`${where}: after Match deeper bands reads ${await text()}`);
  await p.close();
}

async function foldFrom() {
  where = "a fold from a start";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: /Eight queens/ }).first().click();
  await p.locator("[data-def]", { hasText: /^safe$/ }).first().click();
  const titles = await p.locator(".p-graph text.cl").allTextContents();
  if (!titles.includes("fold List from distance")) errors.push(`${where}: safe's graph has ${titles.join(" | ")}`);
  const text = (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  if (!/fold placed from distance = 1/.test(text)) errors.push(`${where}: safe reads ${text}`);
  await p.close();
}

// An operation answered later is declared in the editor, beside what it
// gives back, and its case reads the rest the way the text does (BACKLOG
// E80): ask(question) with rest, in the text and the graph.
async function answeredLater() {
  where = "answered later";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: /^Effects/ }).click();
  await p.locator("[data-def]", { hasText: /Ask/ }).first().click();
  const text = async () => (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  await p.locator(".p-text .body .variant .con", { hasText: /^ask$/ }).first().click();
  await p.locator("#f-later").check({ timeout: 5000 }).catch(() => errors.push(`${where}: ask's panel has no Answered later`));
  if (!(await text()).includes("returns Float64, later")) errors.push(`${where}: ticked, Ask reads ${(await text()).slice(-80)}`);
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  if (!(await text()).includes("ask(question) with rest →")) errors.push(`${where}: main's handler reads ${(await text()).slice(0, 300)}`);
  if (!(await p.locator(".p-graph text", { hasText: "(question) with rest =>" }).count())) errors.push(`${where}: the graph doesn't draw the case as (question) with rest`);
  await p.locator('button[data-act="undo"]').first().click();
  if ((await text()).includes("with rest")) errors.push(`${where}: one Undo leaves the rest`);
  await p.close();
}

// A new value's type is open, so a function written in place is offered
// there, to start a local helper (BACKLOG E128).
async function helperAtValue() {
  where = "a new function at a new value";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator("[data-def]", { hasText: /^fall$/ }).click();
  await p.locator(".p-graph g:has(> text:text-is('+')) > rect.cn").first().click({ button: "right" });
  await p.locator('.ctx-menu [data-menu="add-before"]').click({ timeout: 15000 });
  await p.locator(".palette .opt", { hasText: /^\(□\) => □/ }).first().click({ timeout: 5000 }).catch(() => errors.push(`${where}: the palette offers no (□) => □`));
  const text = (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  if (!/(?:= |\{ |; )\(\w+\) => □/.test(text)) errors.push(`${where}: no new function at the value: ${text.slice(-160)}`);
  await p.close();
}

// Typing on into the next hole as soon as one is filled, key by key, with
// the redraws that come on their own meanwhile (I9003: 1 + 2 came out as
//  21 +, the cursor put back at the start).
async function typedOn() {
  where = "typing straight into the next hole";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator("#f-def-name").fill("evens"); await p.locator("#f-def-inputs").fill("xs");
  await p.locator("button", { hasText: "Create" }).click();
  await p.locator(".blocks-wrap .hole").first().click();
  await p.locator("#f-query").fill("fold xs");
  for (const delay of [60, 120]) {
    await p.locator(".palette .opt", { hasText: delay === 60 ? "fold xs · List" : "this, written out" }).first().waitFor({ timeout: 15000 });
    await p.keyboard.press("Enter");
    await p.keyboard.type("1 + 2", { delay });
    const got = await p.locator("#f-query").inputValue();
    if (got !== "1 + 2") errors.push(`${where}: 1 + 2 typed at ${delay} ms a key reads ${JSON.stringify(got)}`);
    await p.waitForTimeout(500);
  }
  await p.close();
}

// Enter on an expression not finished yet fills in nothing, though rows
// mention it (I9084: speed + gave change(□, □)).
async function unfinishedTyped() {
  where = "Enter on an unfinished expression";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator("#f-def-name").fill("half"); await p.locator("#f-def-inputs").fill("n");
  await p.locator("button", { hasText: "Create" }).click();
  await p.locator(".blocks-wrap .hole").first().click();
  // What fits is listed first, so there is something to take.
  await p.locator(".palette .opt").first().waitFor({ timeout: 15000 });
  for (const q of ["n + ", "n · ", "(x) => "]) {
    await p.locator("#f-query").fill(q); await p.waitForTimeout(500); await p.keyboard.press("Enter"); await p.waitForTimeout(500);
    const text = (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
    if (!/half\(n\) = □/.test(text)) { errors.push(`${where}: ${q} filled in ${text.slice(-120)}`); break; }
    if (await p.locator("#f-query").inputValue() !== q) errors.push(`${where}: ${q} was taken out of the field`);
  }
  await p.locator("#f-query").fill("n + 1"); await p.waitForTimeout(500); await p.keyboard.press("Enter"); await p.waitForTimeout(800);
  if (!/half\(n\) = n \+ 1/.test((await p.locator(".p-text .body").innerText()).replace(/\s+/g, " "))) errors.push(`${where}: n + 1, finished, isn't filled in`);
  await p.close();
}

// Make it a function from the Blocks pane (BACKLOG E208): fall's drift,
// v·t, made a function from its menu, called where it was.
async function partToFunction() {
  where = "make it a function from the blocks";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator("[data-def]", { hasText: /^fall$/ }).click();
  await p.locator(".blocks-wrap .op", { hasText: "·" }).first().click({ button: "right" });
  await p.locator('.ctx-menu [data-menu="part-fn"]').click({ timeout: 15000 });
  const text = (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  if (!/= \(speed, time\) => speed · time/.test(text) || !/drift = part\(speed, time\)/.test(text)) errors.push(`${where}: no function part made and called: ${text.slice(200, 600)}`);
  // Made a definition, its name is ready to be typed over (I4069).
  await p.locator('button[data-act="undo"]').first().click();
  await p.locator(".blocks-wrap .op", { hasText: "·" }).first().click({ button: "right" });
  await p.locator('.ctx-menu [data-menu="part-def"]').click({ timeout: 15000 });
  const at = await p.evaluate(() => { const a = document.activeElement as HTMLInputElement; return `${a.id} ${a.value} ${a.selectionStart}-${a.selectionEnd}`; });
  if (!/^f-name(-short)? part 0-4$/.test(at)) errors.push(`${where}: after Make definition the keyboard is at ${at}`);
  const field = p.locator(`#${at.split(" ")[0]}`);
  await field.fill("travel");
  await field.press("Enter");
  const named = (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  if (!/drift = travel\(speed, time\)/.test(named)) errors.push(`${where}: typing a name gives ${named.slice(200, 600)}`);
  if (!(await p.locator(".p-nav [data-def]", { hasText: /^travel$/ }).count())) errors.push(`${where}: travel isn't in the program list`);
  await p.close();
}

// A Text port reads what's typed as text, quotes or not (BACKLOG E93):
// greet run forwards from a name.
async function textPort() {
  where = "a Text port in Run";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Run backwards" }).click();
  await p.locator("[data-def]", { hasText: /^greet$/ }).click();
  const port = p.locator('.port-row.known input[type="text"]').first();
  if (!(await port.count())) { errors.push(`${where}: greet has no known port to type in`); return p.close(); }
  await port.fill("Ersagun");
  await port.press("Enter");
  await port.dispatchEvent("change");
  const bad = await p.locator(".status-line.bad").allInnerTexts();
  if (bad.length) errors.push(`${where}: typing Ersagun says ${JSON.stringify(bad)}`);
  await p.close();
}

// A definition made, filled and deleted: the editor draws the program
// without it (it once drew the deleted one first, and threw).
async function newAndDeleteDefinition() {
  where = "new definition, deleted";
  const p = await browser.newPage();
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  p.on("console", (m) => { if (m.type() === "error") errors.push(`${where}: ${m.text()}`); });
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator("#f-def-name").fill("double");
  await p.locator("#f-def-inputs").fill("x");
  await p.locator("button", { hasText: "Create" }).click();
  await p.locator(".hole").first().click();
  await p.locator(".opt").first().click();
  await p.keyboard.press("Escape");
  // Duplicate opens a copy next to it (BACKLOG E90); deleting the copy
  // leaves double.
  await p.locator("button", { hasText: "Duplicate double" }).click();
  if (!(await p.locator(".nav-row[data-def]").allInnerTexts()).some((s) => s.trim() === "double copy")) errors.push(`${where}: Duplicate made no "double copy"`);
  await p.locator("button", { hasText: "Delete double copy" }).click({ timeout: 2000 }).catch(() => errors.push(`${where}: Duplicate didn't open the copy`));
  await p.locator("[data-def]", { hasText: /^double$/ }).first().click();
  await p.locator("button", { hasText: "Delete double" }).click();
  if ((await p.locator(".nav-row[data-def]").allInnerTexts()).some((s) => s.trim() === "double")) errors.push(`${where}: Delete left the definition in the list`);
  // One of the program's own opens next, not the library's Console (I4036).
  await p.locator('[data-set="program"]', { hasText: "Effects" }).first().click();
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  await p.locator("button", { hasText: "Delete main" }).click();
  if ((await p.locator(".nav-row[data-def].on").count()) !== 1) errors.push(`${where}: after Delete main the page shows ${JSON.stringify((await p.locator(".blocks-wrap").innerText()).slice(0, 60))}`);
  await p.close();
}

// A match on values (L164c) from the palette, and another value's case
// added from its panel (E225).
async function matchByValue() {
  where = "a match on values";
  const p = await browser.newPage();
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator("#f-def-name").fill("op");
  await p.locator("#f-def-inputs").fill("name");
  await p.locator("button", { hasText: "Create" }).click();
  await p.locator(".hole").first().click();
  // Rows that would read alike say what their holes take, worked out only
  // for the rows drawn (I167g). A new definition's rows are worked out in
  // pieces after the frame (I167j), so they're waited for.
  for (let i = 0; i < 100 && !(await p.locator(".palette .opt").allInnerTexts()).length; i++) await p.waitForTimeout(100);
  if (!(await p.locator(".palette .opt").allInnerTexts()).some((r) => r.startsWith("show(□: Int)"))) errors.push(`${where}: no show(□: Int) among the rows drawn`);
  await p.locator("#f-query").fill("by value"); await p.waitForTimeout(400);
  await p.locator(".opt", { hasText: "a case per Text value" }).click({ timeout: 5000 }).catch(() => errors.push(`${where}: no match name · by value for a Text`));
  await p.locator(".p-text .kw", { hasText: "match" }).first().click({ timeout: 2000 }).catch(() => {});
  await p.locator("button", { hasText: "Add value" }).click({ timeout: 3000 }).catch(() => errors.push(`${where}: no Add a value on the match`));
  const text = (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  if (!/match name "" → □\S* "" → □\S* otherwise → □/.test(text)) errors.push(`${where}: the text reads ${text.slice(0, 160)}`);
  await p.close();
}

// A field another case has, added as the same one (L168, E227): the
// second case's panel offers it, and both cases' panels then say so.
async function sharedField() {
  where = "a shared field";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator('[data-set="new-kind"][data-value="type"]').click();
  await p.locator("#f-def-name").fill("Instr");
  await p.locator("#f-def-case").fill("jump");
  await p.locator("button", { hasText: "Create" }).click();
  await p.locator("#f-new-case").fill("call");
  await p.locator("button", { hasText: "Add case" }).click();
  await p.locator(".slink", { hasText: /^jump/ }).first().click();
  await p.locator("#f-new-field").fill("to");
  await p.locator("button", { hasText: "Add field" }).click();
  await p.locator(".p-text .body *", { hasText: /^call$/ }).last().click({ timeout: 2000 }).catch(() => errors.push(`${where}: no way back to the case call`));
  await p.locator("button", { hasText: "to, as jump's" }).click({ timeout: 3000 }).catch(() => errors.push(`${where}: call's panel doesn't offer jump's to`));
  if (!/the same one/.test(await p.locator(".status").innerText())) errors.push(`${where}: adding it said ${await p.locator(".status").innerText()}`);
  await p.locator(".p-text .body *", { hasText: /^call$/ }).last().click({ timeout: 2000 }).catch(() => {});
  if (!(await p.locator(".chip", { hasText: "also in jump" }).count())) errors.push(`${where}: call's to doesn't say it is jump's too`);
  await p.close();
}

// The run worker's code (editor/runWorker.ts) answering one ask, with
// what it posts collected.
async function inWorker(ask: unknown): Promise<unknown[]> {
  const said: unknown[] = [];
  const self = globalThis as unknown as { self?: unknown; onmessage?: (e: { data: unknown }) => void; postMessage?: (m: unknown) => void };
  self.self ??= globalThis;
  self.postMessage = (m) => said.push(m);
  await import("../../editor/runWorker.ts");
  self.onmessage!({ data: ask });
  return said;
}

// A text run backwards that has no reading (calc's read expression of
// "1 + x)") shows, under Run's output, where the reading stopped (L70c).
async function stuckRead() {
  where = "where a read stopped";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Calc, a calculator" }).first().click();
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator("#f-def-name").fill("try");
  await p.locator("button", { hasText: "Create" }).click();
  await p.locator(".hole").first().click();
  await p.locator("#f-query").fill('optional(read expression("1 + x)"))'); await p.waitForTimeout(400);
  await p.keyboard.press("Enter");
  await p.locator(".status", { hasText: "Filled with" }).waitFor({ timeout: 10000 }).catch(() => errors.push(`${where}: the typed text didn't fill the hole`));
  await p.locator('[data-act="t-run"]').first().click({ timeout: 5000 }).catch(() => errors.push(`${where}: no Run`));
  // The page's worker answered by the worker's own code, here in Node.
  // The run (runWorker.ts RunAsk, with its title): not where-it-runs'
  // (whereRuns.ts, L22a), the warm-up the page sent on opening (I177), or
  // the Choices tab's (E292), whose worker is made after Run's.
  const isRun = (a: unknown) => !!a && typeof a === "object" && "title" in a && "def" in a;
  const w = p.workers.findLast((x) => x.asked.some(isRun));
  if (!w) { errors.push(`${where}: Run asked no worker`); return p.close(); }
  for (const m of await inWorker(w.asked.find(isRun))) w.onmessage?.({ data: m });
  await p.waitForTimeout(100);
  const mark = p.locator(".stuck .stuck-mark");
  if (!(await mark.waitFor({ timeout: 60000 }).then(() => true, () => false))) errors.push(`${where}: Run's output marks no place: ${(await p.locator(".run").first().innerText().catch(() => "-")).replace(/\s+/g, " ").slice(0, 300)}`);
  if (await mark.count() && (await mark.innerText()) !== ")") errors.push(`${where}: the mark is at ${JSON.stringify(await mark.innerText())}, not the )`);
  await p.close();
}

// The worker of a search run backwards is kept for the next one (I9004: a
// new one read the library again, 2.5 s before each answer), and ended
// only while it still searches: by a new search, or by Stop.
async function searchKept() {
  where = "a search's worker kept";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Run backwards" }).first().click();
  // It chooses, so given its text it's searched in the worker at once.
  await p.locator("[data-def]", { hasText: /^read numbers$/ }).first().click();
  const isSearch = (a: unknown) => !!a && typeof a === "object" && "backwards" in a;
  const searches = () => p.workers.filter((x) => x.asked.some(isSearch));
  const type = async (text: string) => {
    const port = p.locator('.port-row.known input[type="text"]').first();
    await port.fill(text); await port.dispatchEvent("change"); await p.waitForTimeout(50);
  };
  const answer = async () => { const w = searches().at(-1)!; for (const m of await inWorker(w.asked.findLast(isSearch))) w.onmessage?.({ data: m }); await p.waitForTimeout(50); };
  const result = async () => (await p.locator(".port-row").last().innerText()).replace(/\s+/g, " ");
  await p.waitForTimeout(50);
  // (The definition the page opened with may have asked one before.)
  const first = searches().at(-1), before = searches().length;
  if (!first || first.ended) { errors.push(`${where}: read numbers asked no worker`); return p.close(); }
  await answer();
  await type("7 8"); await answer();
  if (!/7, 8/.test(await result())) errors.push(`${where}: "7 8" reads ${await result()}`);
  await type("9"); await answer();
  if (!/\[9\]/.test(await result())) errors.push(`${where}: "9" reads ${await result()}`);
  // One that gives up isn't the run's fault: its result shows (I4023).
  await type("9 2");
  searches().at(-1)!.onmessage?.({ data: { answers: [], more: false, error: "Stopped searching" } }); await p.waitForTimeout(50);
  if (!/9, 2/.test(await result()) || /Stopped searching/.test(await p.locator(".side").innerText())) errors.push(`${where}: "9 2", its search given up, reads ${await result()}`);
  if (searches().length !== before || first.ended) errors.push(`${where}: three searches, one after another, took ${searches().length - before + 1} workers`);
  await type("5"); await type("6");
  const second = searches().at(-1)!;
  if (second === first || !first.ended || second.ended) errors.push(`${where}: a search begun during another didn't end it and start its own worker`);
  await p.locator('[data-act="stop-search"]').first().click();
  if (!second.ended) errors.push(`${where}: Stop didn't end the search`);
  await type("4 3"); await answer();
  if (searches().at(-1) === second || !/4, 3/.test(await result())) errors.push(`${where}: after Stop, "4 3" reads ${await result()}`);
  await p.close();
}

// An input a search leaves open says "any" only where every value fits it,
// in the other answers too (I4005). This gives 2 for every k and an other
// like it where spare isn't 3, and where it is, for every k but 2: it said
// any for all of them.
async function openInputs() {
  where = "inputs a search leaves open";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator("#f-def-name").fill("two keys"); await p.locator("#f-def-inputs").fill("k, spare, other");
  await p.locator("button", { hasText: "Create" }).click();
  await p.locator(".blocks-wrap .hole").first().click();
  await p.locator(".palette .opt").first().waitFor({ timeout: 15000 });
  await p.locator("#f-query").fill("if spare = 3 then map size(as map([(k, 1), (2, 5)])) else if other = k then 2 else 1"); await p.waitForTimeout(500); await p.keyboard.press("Enter"); await p.waitForTimeout(800);
  // Asked for every input, the result given.
  for (const i of [3, 0, 1, 2]) { await p.locator('.port-row input[type="checkbox"]').nth(i).click(); await p.waitForTimeout(50); }
  const result = p.locator('.port-row.known input[type="text"]').first();
  await result.fill("2"); await result.dispatchEvent("change"); await p.waitForTimeout(50);
  const isSearch = (a: unknown) => !!a && typeof a === "object" && "backwards" in a;
  const w = p.workers.filter((x) => x.asked.some(isSearch)).at(-1);
  if (w) for (const m of await inWorker(w.asked.findLast(isSearch))) w.onmessage?.({ data: m });
  await p.waitForTimeout(50);
  const rows = (await p.locator(".port-row").allInnerTexts()).slice(0, 3).map((t) => t.replace(/\s+/g, " ").trim());
  const others = (await p.locator(".alts li").allInnerTexts()).map((t) => t.trim());
  if (JSON.stringify([rows, others]) !== '[["kany","sparesome","other= k"],["k some, spare 3, other any"]]') errors.push(`${where}: the panel says ${JSON.stringify([rows, others])}`);
  // And why spare is only some, as the program would write it (I4006).
  const side = (await p.locator(".side").innerText()).replace(/\s+/g, " ");
  if (!/Left over: spare ≠ 3(?! ?[;·])/.test(side)) errors.push(`${where}: left over reads ${/Left over.{0,60}/.exec(side)?.[0]}`);
  // Nothing was given wrong, so no error: there are no values to show (I4011).
  if (/doesn't read/.test(side)) errors.push(`${where}: an open input reads as a value given wrong: ${/Values stopped.{0,60}/.exec(side)?.[0]}`);
  // Nor is an open text one: read as the text "_0", it ran on that (I4027).
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator("#f-def-name").fill("not b"); await p.locator("#f-def-inputs").fill("t");
  await p.locator("button", { hasText: "Create" }).click();
  await p.locator(".blocks-wrap .hole").first().click();
  await p.locator(".palette .opt").first().waitFor({ timeout: 15000 });
  await p.locator("#f-query").fill('if t = "b" then 2 else 1'); await p.waitForTimeout(500); await p.keyboard.press("Enter"); await p.waitForTimeout(800);
  for (const i of [1, 0]) { await p.locator('.port-row input[type="checkbox"]').nth(i).click(); await p.waitForTimeout(50); }
  const given = p.locator('.port-row.known input[type="text"]').first();
  await given.fill("1"); await given.dispatchEvent("change"); await p.waitForTimeout(50);
  const asked = p.workers.filter((x) => x.asked.some(isSearch)).at(-1);
  if (asked && !asked.ended) for (const m of await inWorker(asked.asked.findLast(isSearch))) asked.onmessage?.({ data: m });
  await p.waitForTimeout(50);
  const t = (await p.locator(".port-row").first().innerText()).replace(/\s+/g, " ").trim();
  if (!/^t ?some$/.test(t)) errors.push(`${where}: a text that isn't "b" says ${t}`);
  if (await p.locator(".step-bar").count()) errors.push(`${where}: an open text has values to step through`);
  // An answer found before the search gives up is no error (I4028): this has
  // one every 2147483647.
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator("#f-def-name").fill("next seed"); await p.locator("#f-def-inputs").fill("s");
  await p.locator("button", { hasText: "Create" }).click();
  await p.locator(".blocks-wrap .hole").first().click();
  await p.locator(".palette .opt").first().waitFor({ timeout: 15000 });
  await p.locator("#f-query").fill("first(remainder(s * 16807, 2147483647), else 1)"); await p.waitForTimeout(500); await p.keyboard.press("Enter"); await p.waitForTimeout(800);
  for (const i of [1, 0]) { await p.locator('.port-row input[type="checkbox"]').nth(i).click(); await p.waitForTimeout(50); }
  const seed = p.locator('.port-row.known input[type="text"]').first();
  await seed.fill("207482415"); await seed.dispatchEvent("change"); await p.waitForTimeout(50);
  const last = p.workers.filter((x) => x.asked.some(isSearch)).at(-1);
  if (last && !last.ended) for (const m of await inWorker(last.asked.findLast(isSearch))) last.onmessage?.({ data: m });
  await p.waitForTimeout(50);
  const s = (await p.locator(".port-row").first().innerText()).replace(/\s+/g, " ").trim();
  if (!/^s ?12345$/.test(s)) errors.push(`${where}: the seed before 207482415 is ${s}`);
  const bad = await p.locator(".side .status-line.bad").allInnerTexts(), said = (await p.locator(".side").innerText()).replace(/\s+/g, " ");
  if (bad.length || !said.includes("Stopped looking for more")) errors.push(`${where}: with an answer found it says ${bad.join(" ") || said.slice(-200)}`);
  await p.close();
}

// A result Run rounds, given back by its tick, is the whole of it (I4026):
// 0.016667 for 1 / 60 had no answer. What is typed there is taken as typed.
async function resultGiven() {
  where = "a rounded result given back";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  const isSearch = (a: unknown) => !!a && typeof a === "object" && "backwards" in a;
  const settle = async () => {
    await p.waitForTimeout(50);
    const w = p.workers.filter((x) => x.asked.some(isSearch) && !x.ended).at(-1);
    if (w) for (const m of await inWorker(w.asked.findLast(isSearch))) w.onmessage?.({ data: m });
    await p.waitForTimeout(50);
  };
  const tick = async (i: number) => { await p.locator('.port-row input[type="checkbox"]').nth(i).click(); await settle(); };
  const row = async (i: number) => (await p.locator(".port-row").evaluateAll((xs) => xs.map((x) => (x.querySelector("input[type=text]") as HTMLInputElement | null)?.value ?? x.querySelector("output")?.textContent ?? "")))[i];
  const give = async (i: number, v: string) => { const x = p.locator(".port-row").nth(i).locator('input[type="text"]').first(); await x.fill(v); await x.dispatchEvent("change"); await settle(); };
  for (const [name, body, shown, whole] of [
    ["sixtieth", "as float64(x) / 60", "0.016667", "0.016666666666666666"],
    ["parts", "(as float64(x) / 7, [as float64(x) / 60])", "(0.142857143, [0.016666667])", "(0.14285714285714285, [0.016666666666666666])"],
    // Runs on fractions: given a plain 1 it showed no values on its wires.
    ["exactly", "x / 60", "1/60", "1/60"],
  ]) {
    await p.locator(".nav-row", { hasText: "+ New definition" }).click();
    await p.locator('[data-panel="node"]').click();
    await p.locator("#f-def-name").fill(name); await p.locator("#f-def-inputs").fill("x");
    await p.locator("button", { hasText: "Create" }).click();
    await p.locator(".blocks-wrap .hole").first().click();
    await p.locator(".palette .opt").first().waitFor({ timeout: 15000 });
    await p.locator("#f-query").fill(body); await p.waitForTimeout(500); await p.keyboard.press("Enter"); await p.waitForTimeout(800);
    await give(0, "1");
    if ((await row(1)) !== shown) errors.push(`${where}: ${name}(1) shows ${await row(1)}`);
    if (/Values stopped/.test(await p.locator(".side").innerText())) errors.push(`${where}: ${name} has no values on its wires`);
    await tick(1);
    if ((await row(1)) !== whole) errors.push(`${where}: ${name}'s result ticked gives ${await row(1)}`);
    await tick(0);
    if ((await row(0)) !== "1") errors.push(`${where}: ${name} back from ${whole} gives ${await row(0)}: ${(await p.locator(".side").innerText()).replace(/\s+/g, " ").slice(0, 200)}`);
    if (name !== "sixtieth") continue;
    await give(1, shown);
    if ((await row(1)) !== shown || (await row(0)) === "1") errors.push(`${where}: ${shown} typed was taken as ${await row(1)}, from ${await row(0)}`);
  }
  await p.close();
}

// A pair Run prints, (7, 3), can be given back (I4012): it said "expected a
// value at 1".
async function pairGiven() {
  where = "a pair given as the result";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator("#f-def-name").fill("with next"); await p.locator("#f-def-inputs").fill("n");
  await p.locator("button", { hasText: "Create" }).click();
  await p.locator(".blocks-wrap .hole").first().click();
  await p.locator(".palette .opt").first().waitFor({ timeout: 15000 });
  await p.locator("#f-query").fill("(n, n + 1)"); await p.waitForTimeout(500); await p.keyboard.press("Enter"); await p.waitForTimeout(800);
  for (const i of [1, 0]) { await p.locator('.port-row input[type="checkbox"]').nth(i).click(); await p.waitForTimeout(50); }
  const result = p.locator('.port-row.known input[type="text"]').first();
  await result.fill("(7, 8)"); await result.dispatchEvent("change"); await p.waitForTimeout(50);
  const isSearch = (a: unknown) => !!a && typeof a === "object" && "backwards" in a;
  const w = p.workers.filter((x) => x.asked.some(isSearch)).at(-1);
  if (w) for (const m of await inWorker(w.asked.findLast(isSearch))) w.onmessage?.({ data: m });
  await p.waitForTimeout(50);
  const n = (await p.locator(".port-row").first().innerText()).replace(/\s+/g, " ").trim();
  if (n !== "n7") errors.push(`${where}: given (7, 8), Run says ${n}: ${/The result:.{0,60}/.exec((await p.locator(".side").innerText()).replace(/\s+/g, " "))?.[0] ?? ""}`);
  await p.close();
}

// The outline's `draw item` opened first (I9007): its example item is a row
// of the page main draws, which the page's own buttons then delete, so the
// value is copied as it's caught. Held as a view, it took the editor away.
async function rowDeleted() {
  where = "an example value whose row is deleted";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Nested to-do outline" }).first().click();
  await p.locator("[data-def]", { hasText: /^draw item$/ }).first().click();
  const all = async () => (await p.locator("body").innerText()).replace(/\s+/g, " ");
  const given = () => p.locator('.port-row input[type="text"]').evaluateAll((xs) => xs.map((x) => (x as HTMLInputElement).value));
  for (let i = 0; i < 100 && !(await given()).some((v) => v.includes("plan the trip")) && !(await all()).includes("failed to draw"); i++) await p.waitForTimeout(100);
  if ((await all()).includes("failed to draw")) errors.push(`${where}: the editor failed to draw draw item`);
  else if (!(await given()).some((v) => v.includes('item(1, "plan the trip"'))) errors.push(`${where}: draw item opens with ${JSON.stringify(await given())}`);
  await p.close();
}

// Undo of + New definition goes back to the definition open before, and
// Redo to the new one (E193): not to the library's first type.
async function undoNewDefinition() {
  where = "undo a new definition";
  const p = await browser.newPage();
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Run backwards" }).first().click();
  await p.locator("[data-def]", { hasText: /^words$/ }).first().click();
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator("#f-def-name").fill("k");
  await p.locator("#f-def-inputs").fill("x");
  await p.locator("button", { hasText: "Create" }).click();
  const open = async () => (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  if (!/\bk\(x\) =/.test(await open())) errors.push(`${where}: k isn't open after Create: ${(await open()).slice(0, 80)}`);
  await p.locator('button[data-act="undo"]').first().click();
  if (!/\bwords\(/.test(await open())) errors.push(`${where}: Undo opened ${(await open()).slice(0, 80)}`);
  await p.locator('button[data-act="redo"]').first().click();
  if (!/\bk\(x\) =/.test(await open())) errors.push(`${where}: Redo opened ${(await open()).slice(0, 80)}`);
  await p.close();
}

// What's kept in the browser is a program's own nodes, not the library
// under them (BACKLOG E197): three programs of your own fit, and a new
// definition is there when the page is opened again.
async function keptOnReload() {
  where = "kept on reload";
  const p = await browser.newPage();
  for (const _ of [1, 2, 3]) await p.locator(".nav-row", { hasText: "+ New program" }).click();
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator("#f-def-name").fill("kept");
  await p.locator("#f-def-inputs").fill("x");
  await p.locator("button", { hasText: "Create" }).click();
  const saved = everyKept(open.at(-1)!.window);
  const mine = Object.keys(keptDocs(open.at(-1)!.window)).filter((k) => k.startsWith("mine")).length;
  if (mine !== 3) errors.push(`${where}: ${mine} programs of your own saved, not 3`);
  const long = Object.values(saved).join("").length;
  if (long > 300_000) errors.push(`${where}: the store holds ${long} characters`);
  // With the definition open, kept apart, so the page opens on it again (QA 11-15 Q5).
  const again = openEditor(undefined, saved);
  open.push(again);
  // The page draws once the checks it kept are read (checkStore.ts).
  for (let t = 0; t < 100 && !again.texts("[data-def]").some((t) => t.trim() === "kept"); t++) await new Promise((r) => setTimeout(r, 50));
  if (!again.texts("[data-def]").some((t) => t.trim() === "kept")) errors.push(`${where}: kept isn't there when the page is opened again`);
  const shown = again.texts(".blocks-wrap .x.def")[0]?.trim();
  if (shown !== "kept") errors.push(`${where}: the page opened again on ${shown}, not on kept, the definition that was open`);
}

// Another tab's programs stay when this one writes, and are listed here
// (I4076): each tab wrote every program it knew at each edit, and one made in
// another tab since was gone.
async function otherTabsPrograms() {
  where = "programs another tab made";
  const p = await browser.newPage();
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  const w = open.at(-1)!.window, store = w.localStorage, [mine] = Object.keys(keptDocs(w));
  const key = (k: string) => `projectional-editor-v5:${k}`;
  // The other tab, by what it does to the store.
  const other = (k: string, text: string | null) => {
    if (text === null) store.removeItem(key(k)); else store.setItem(key(k), text);
    w.dispatchEvent(new w.StorageEvent("storage", { key: key(k) }));
  };
  const made = JSON.parse(store.getItem(key(mine))!);
  other("mine.other", JSON.stringify({ ...made, doc: { ...made.doc, program: "mine.other", title: "Theirs" }, made: made.made + 1 }));
  if (!await p.locator("[data-set=program]", { hasText: "Theirs" }).count()) errors.push(`${where}: it isn't listed`);
  const define = async (name: string) => {
    await p.locator(".nav-row", { hasText: "+ New definition" }).click();
    await p.locator('[data-panel="node"]').click();
    await p.locator("#f-def-name").fill(name);
    await p.locator("button", { hasText: "Create" }).click();
  };
  await define("here");
  if (Object.keys(keptDocs(w)).sort().join() !== [mine, "mine.other"].sort().join()) errors.push(`${where}: after an edit here ${Object.keys(keptDocs(w))} are kept`);
  await p.locator("[data-set=program]", { hasText: "Theirs" }).click(); await p.waitForTimeout(300);
  await define("there");
  if (!Object.values(keptDocs(w)["mine.other"].names.short).includes("there")) errors.push(`${where}: an edit to it isn't kept`);
  await p.locator("[data-set=program]", { hasText: "Untitled 1" }).click(); await p.waitForTimeout(300);
  if (!Object.values(keptDocs(w)[mine].names.short).includes("here")) errors.push(`${where}: this tab's own lost its edit`);
  other("mine.other", null);
  await define("later");
  if (Object.keys(keptDocs(w)).join() !== mine) errors.push(`${where}: one deleted there came back: ${Object.keys(keptDocs(w))}`);
  await p.close();
}

// A damaged program takes no other with it (I4077): one unreadable program
// dropped them all at the next edit, and one without a node left the page
// blank at every opening.
async function damagedKept() {
  where = "a damaged program";
  const p = await browser.newPage();
  for (const _ of [1, 2, 3]) await p.locator(".nav-row", { hasText: "+ New program" }).click();
  const good = everyKept(open.at(-1)!.window), docs = keptDocs(open.at(-1)!.window);
  const key = (n: number) => `projectional-editor-v5:${Object.keys(docs).find((k) => docs[k].title === `Untitled ${n}`)}`;
  const kept = JSON.parse(good[key(2)]), { nodes, defs } = kept.doc.code;
  delete nodes[nodes[nodes[defs[0]].body].body];
  const bad = { ...good, [key(1)]: good[key(1)].slice(0, -20), [key(2)]: JSON.stringify(kept), "projectional-editor-v5-open": JSON.stringify({ program: key(2).split(":")[1] }) };
  const again = openEditor(undefined, bad), w = again.window;
  open.push(again);
  for (let t = 0; t < 100 && !again.texts("[data-def]").length; t++) await new Promise((r) => setTimeout(r, 50));
  const q = again;
  const says = async () => (await q.locator(".status[role=status]").first().innerText()).trim();
  if (await says() !== "Can't read Untitled 1, Untitled 2: kept, and listed in the Program tab.") errors.push(`${where}: opening said ${await says()}`);
  await q.locator("[data-set=program]", { hasText: "Untitled 3" }).click(); await new Promise((r) => setTimeout(r, 300));
  await q.locator(".nav-row", { hasText: "+ New definition" }).click();
  await q.locator('[data-panel="node"]').click();
  await q.locator("#f-def-name").fill("more");
  await q.locator("button", { hasText: "Create" }).click();
  for (const n of [1, 2]) if (w.localStorage.getItem(key(n)) !== bad[key(n)]) errors.push(`${where}: Untitled ${n} isn't as it was after an edit to another`);
  await q.locator('[data-panel="program"]').click();
  await q.locator("[data-act=delete-unread]").first().click();
  if (w.localStorage.getItem(key(1)) !== null) errors.push(`${where}: Delete left it`);
  await q.locator('button[data-act="undo"]').first().click();
  if (w.localStorage.getItem(key(1)) !== bad[key(1)]) errors.push(`${where}: Undo after Delete didn't bring it back`);
  await p.close();
}

// Work the store had no room for is said until it's safe (I4079): the words
// were gone at the next click.
async function storageFull() {
  where = "the browser's storage full";
  const p = await browser.newPage();
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  const w = open.at(-1)!.window, set = w.localStorage.setItem;
  const writes = (f: typeof set) => Object.defineProperty(w.localStorage, "setItem", { configurable: true, value: f });
  const said = async () => (await p.locator(".only-here").allInnerTexts()).join("");
  const leaves = () => { const e = new w.Event("beforeunload", { cancelable: true }); w.dispatchEvent(e); return !e.defaultPrevented; };
  const define = async (name: string) => {
    await p.locator(".nav-row", { hasText: "+ New definition" }).click();
    await p.locator('[data-panel="node"]').click();
    await p.locator("#f-def-name").fill(name);
    await p.locator("button", { hasText: "Create" }).click();
  };
  if (await said() || !leaves()) errors.push(`${where}: said before it was`);
  writes(() => { throw new w.DOMException("full", "QuotaExceededError"); });
  try {
    await define("one");
    await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
    if (!/its storage is full: Untitled 1/.test(await said())) errors.push(`${where}: after an edit and a click it says "${await said()}"`);
    if (leaves()) errors.push(`${where}: the page can be left without a word`);
    await p.locator(".only-here [data-act=save-file]").click();
    await p.locator(".only-here [data-act=save-file]").click();
    if (await said() || !leaves()) errors.push(`${where}: still said once in a file`);
    await define("two");
    if (!await said()) errors.push(`${where}: not said after an edit to what is in the file`);
  } finally { writes(set); }
  await define("three");
  if (await said() || !leaves()) errors.push(`${where}: still said once kept`);
  const names = Object.values(Object.values(keptDocs(w))[0].names.short);
  if (!["one", "two", "three"].every((n) => names.includes(n))) errors.push(`${where}: with room again ${names} are kept`);
  await p.close();
}

// A program open when a tab ended without leaving the page isn't run by
// itself (I4080): one that fills the memory took the tab at every opening.
async function tabEnded() {
  where = "a tab that ended";
  const p = await browser.newPage();
  await p.locator("[data-set=program]", { hasText: "Numbers & physics" }).first().click();
  const at = { "projectional-editor-v5-open": JSON.stringify({ program: "numbers" }), "ters-open:gone": "numbers" };
  const q = openEditor(undefined, at), w = q.window;
  open.push(q);
  for (let t = 0; t < 100 && !q.texts("[data-def]").length; t++) await new Promise((r) => setTimeout(r, 50));
  const run = async () => (await q.locator(".run").first().innerText()).replace(/\s+/g, " ");
  await q.locator("[data-def]", { hasText: /^fall$/ }).first().click();
  if (!/Not run/.test(await run())) errors.push(`${where}: Run says ${(await run()).slice(0, 120)}`);
  const inputs = () => [...w.document.querySelectorAll(".run input")].map((e) => (e as unknown as HTMLInputElement).value).filter(Boolean).length;
  w.dispatchEvent(new w.Event("pagehide"));
  if (w.localStorage.getItem("ters-ended") !== '["numbers"]') errors.push(`${where}: after leaving the page ${w.localStorage.getItem("ters-ended")} is noted`);
  if (Object.keys(at).length && Array.from({ length: w.localStorage.length }, (_, i) => w.localStorage.key(i)!).some((k) => k.startsWith("ters-open:"))) errors.push(`${where}: a mark is left after leaving the page`);
  await q.locator("[data-act=run-again]").first().click();
  if (/Not run/.test(await run()) || w.localStorage.getItem("ters-ended") !== "[]") errors.push(`${where}: still not run after Run again`);
  if (!inputs()) errors.push(`${where}: no inputs after Run again`);
  await p.close();
}

// An edit to an example is there when the page is opened again (I1154):
// the program's own nodes are kept with their dotted parts (`….part`,
// `….of`, ports.ts), which the reload once dropped, so the example
// didn't resolve and was opened as shipped.
async function keptExampleEdit() {
  where = "an example's edit kept on reload";
  const p = await browser.newPage();
  await p.locator("[data-set=program]", { hasText: "Numbers & physics" }).first().click();
  await p.locator(".nav-row", { hasText: "+ New definition" }).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator("#f-def-name").fill("grows");
  await p.locator("#f-def-inputs").fill("x");
  await p.locator("button", { hasText: "Create" }).click();
  await p.locator(".hole").first().click();
  await p.locator("#f-query").fill("x · x + 1"); await p.waitForTimeout(400);
  await p.keyboard.press("Enter"); await p.waitForTimeout(400);
  const docs = keptDocs(open.at(-1)!.window), stored = docs.numbers?.code?.nodes ?? {};
  if (!Object.keys(stored).some((id) => id.includes("."))) errors.push(`${where}: no dotted part of the program's own nodes was kept`);
  // And with a case nothing reaches, whose body is gone: a Delete before
  // I4041 left one, and every edit to the example went at the next reload.
  // Both as versions before I4076 kept them, all programs under one key.
  const left = structuredClone(docs);
  const arm = "0000000000000000000000000a";
  left.numbers.code.nodes[arm] = { id: arm, kind: "arm", variant: "std.list.nil", binds: [], results: [], body: "0000000000000000000000000b" };
  for (const [s, how] of [[docs, ""], [left, ", with a left-over case"]] as const) {
    const again = openEditor(JSON.stringify({ current: "numbers", docs: s, held: {} }));
    open.push(again);
    for (let t = 0; t < 100 && !again.texts("[data-def]").some((t) => t.trim() === "grows"); t++) await new Promise((r) => setTimeout(r, 50));
    if (!again.texts("[data-def]").some((t) => t.trim() === "grows")) errors.push(`${where}: grows isn't there when the page is opened again${how}`);
  }
}

// An edited example left for more than a few others keeps only its own nodes
// (L431, main.ts leave); opened again, it is as it was left.
async function editedExampleSleeps() {
  where = "an edited example opened again after five others";
  const p = await browser.newPage();
  const open1 = async (t: string | RegExp) => { await p.locator("[data-set=program]", { hasText: t }).first().click(); await p.waitForTimeout(300); };
  await open1("Two dice");
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  await p.locator(".blocks-wrap .head", { hasText: /^h1$/ }).first().click();
  await p.locator("button", { hasText: /^Add after$/ }).click(); await p.waitForTimeout(400);
  const text = async () => (await p.locator(".p-text").innerText()).replace(/\s+/g, " ");
  const kept = () => JSON.stringify(keptDocs(open.at(-1)!.window).dice?.code ?? null);
  const before = await text(), stored = kept();
  if (!before.includes("□")) errors.push(`${where}: no hole was added`);
  for (const t of ["Numbers & physics", "Run backwards", /conjugation/i, /^Effects/, "Eight queens"]) await open1(t);
  if (kept() !== stored) errors.push(`${where}: what is stored of it changed while it was away`);
  await open1("Two dice");
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click(); await p.waitForTimeout(400);
  const after = await text();
  if (after !== before) errors.push(`${where}: its main was ${before.slice(0, 200)} and is ${after.slice(0, 200)}`);
  if (kept() !== stored) errors.push(`${where}: what is stored of it changed`);
  await p.close();
}

// In the graph, an input dropped on another input of the same + moves
// there (BACKLOG E101); one Undo puts it back.
async function reorderInputs() {
  where = "reorder inputs in the graph";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator("[data-def]", { hasText: /^fall$/ }).click();
  const distance = async () => (await p.locator(".p-text").innerText()).split("\n").find((l) => l.includes("distance ="))?.trim();
  const ports = p.locator(".p-graph g:has(> text:text-is('+')) > circle.inp");
  const [one, two] = [await ports.nth(0).boundingBox(), await ports.nth(1).boundingBox()];
  if (one && two) {
    await p.mouse.move(one.x + one.width / 2, one.y + one.height / 2);
    await p.mouse.down();
    await p.mouse.move(two.x + two.width / 2, two.y + two.height / 2, { steps: 6 });
    await p.mouse.up();
    if ((await distance()) !== "distance = drop + drift") errors.push(`${where}: dropping drift's input on drop's reads ${await distance()}`);
    await p.locator('button[data-act="undo"]').first().click();
  } else errors.push(`${where}: the + node's inputs aren't on screen`);
  await p.close();
}

// Delete takes out one node: what fed it lies loose at the end of the
// text and beside the graph, and wires back in from its frame's output
// (BACKLOG E116, E117; NODE-EDITOR.md, "Loose parts"). Two dice's main.
async function looseParts() {
  where = "loose parts";
  const p = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Two dice" }).click();
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  const text = async () => (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  await p.locator(".blocks-wrap .head", { hasText: /^named$/ }).first().click();
  await p.keyboard.press("Delete");
  const after = await text();
  const loose = (t: string) => (t.match(/ loose: /g) ?? []).length;
  if (!after.includes("-- loose, not used yet") || loose(after) < 2) errors.push(`${where}: deleting named(…) didn't leave its inputs loose: ${after.slice(-300)}`);
  if (!(await p.locator(".p-graph .items > g.faded").count())) errors.push(`${where}: the graph doesn't show the loose parts`);
  // No loose part is offered by its number, `_1`, as a definition (I4040).
  for (const q of ["_1", "_2"]) {
    await p.locator("#f-query").fill(q); await p.waitForTimeout(600);
    const rows = (await p.locator("#f-query-list .opt").allInnerTexts()).map((r) => r.replace(/\s+/g, " ")).filter((r) => r.startsWith(q));
    if (rows.length) errors.push(`${where}: the hole offers ${rows.join(" | ")}`);
  }
  // Read again once typing pauses, which draws the graph anew: not mid-drag.
  await p.locator("#f-query").fill(""); await listed(p);
  await p.locator('.p-graph button:has-text("Fit")').first().click().catch(() => {});
  // By the part's own last node's output, as the status says (BACKLOG E120):
  // the faded output furthest right, of a node, not of a lone literal (E122).
  const outs = await p.locator(".p-graph .items > g.faded:not(:has(rect.pill)) circle.outp[data-out]").evaluateAll((es) => es.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }));
  const out = outs.sort((a, b) => b.x - a.x)[0];
  if (!out) { errors.push(`${where}: the loose part's nodes have no output to drag`); return p.close(); }
  const hole = (await p.locator(".p-graph .pill.hole, .p-graph circle.inp.empty").first().boundingBox())!;
  await p.mouse.move(out.x + out.width / 2, out.y + out.height / 2); await p.mouse.down();
  await p.mouse.move(hole.x + hole.width / 2, hole.y + hole.height / 2, { steps: 8 }); await p.mouse.up();
  if (!/^Wired it in/.test(await p.locator(".status").innerText())) { errors.push(`${where}: wiring a loose part into the hole: ${await p.locator(".status").innerText()}`); return p.close(); }
  if (loose(await text()) !== loose(after) - 1) errors.push(`${where}: the part wired in is still listed as loose`);
  // Undo, twice, gives main back as it was.
  await p.locator('[data-act="undo"]').click();
  await p.locator('[data-act="undo"]').click();
  if ((await text()).includes("-- loose")) errors.push(`${where}: undo left loose parts behind`);
  await p.close();
}

// A definition's Run starts with what main passes it (BACKLOG I19): cuts
// is called as cuts("abc") inside a print, and opens with "abc".
async function seededRun() {
  where = "a Run seeded from main";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: /Run backwards/ }).first().click();
  await p.locator("[data-def]", { hasText: /^cuts$/ }).first().click();
  const vals = await p.locator(".side input").evaluateAll((es) => es.map((e) => (e as HTMLInputElement).value));
  if (!vals.includes('"abc"')) errors.push(`${where}: cuts opens with ${JSON.stringify(vals)}`);
  await p.close();
}

// A menu item that types into the Selected tab opens it first, and so does
// Enter on a number: with Program open they did nothing (I4035).
async function renameWithProgramOpen() {
  where = "Rename… with the Program tab open";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Two dice" }).click();
  await p.locator("[data-def]", { hasText: /^a hundred rolls$/ }).click();
  await p.locator('[data-panel="program"]').click();
  await p.locator(".p-graph circle.src").first().click({ button: "right" });
  await p.locator('.ctx-menu [data-menu="name"]').click({ timeout: 2000 });
  const at = () => p.evaluate(() => document.activeElement?.id ?? "");
  if ((await at()) !== "f-name") errors.push(`${where}: the cursor is at ${JSON.stringify(await at())}, not in Name`);
  await p.locator(".blocks-wrap .lit").first().click();
  await p.locator('[data-panel="program"]').click();
  await p.locator(".blocks-wrap").focus();
  await p.keyboard.press("Enter");
  if ((await at()) !== "f-lit") errors.push(`${where}: Enter on a number leaves the cursor at ${JSON.stringify(await at())}`);
  // Typed over, not in front of: 7 over 0.5 gave 70.5 (I9105).
  const picked = await p.evaluate(() => { const e = document.activeElement as HTMLInputElement; return `${e.value.slice(e.selectionStart ?? 0, e.selectionEnd ?? 0)} of ${e.value}`; });
  if (!/^(.+) of \1$/.test(picked)) errors.push(`${where}: Enter on a number selects ${picked}`);
  await p.close();
}

// Written from nothing by keyboard: wherever a hole is left selected, what is
// typed next goes into the Fill box (I4042).
async function typingFills() {
  where = "typing with a hole selected";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  const at = () => p.evaluate(() => document.activeElement?.id ?? "");
  const inBox = async (after: string) => { if ((await at()) !== "f-query") errors.push(`${where}: after ${after} the cursor is at ${JSON.stringify(await at())}`); };
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  await inBox("+ New program");
  await p.locator("#f-query-list .opt", { hasText: /^print\(/ }).first().click();
  await inBox("a row clicked");
  await p.locator('[data-act="undo"]').click();
  await p.keyboard.press("p");
  await inBox("Undo and a letter");
  await p.locator(".blocks-wrap .hole").first().click();
  await p.keyboard.press("p");
  await inBox("a click on the hole and a letter");
  await p.locator('[data-act="new-def"]').first().click();
  await p.locator('[data-set="new-kind"][data-value="value"]').click();
  if ((await at()) !== "f-def-name") errors.push(`${where}: choosing a kind leaves the cursor at ${JSON.stringify(await at())}`);
  await p.locator("#f-def-name").fill("seven");
  await p.locator("#f-def-name").press("Enter");
  await inBox("Create");
  await p.close();
}

// A case's fields typed one after another, as a type's cases are (I4044).
async function fieldsTyped() {
  where = "fields typed one after another";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  await p.locator('[data-act="new-def"]').first().click();
  await p.locator('[data-set="new-kind"][data-value="type"]').click();
  await p.locator("#f-def-name").fill("Shape");
  await p.locator("#f-def-case").fill("rect");
  await p.locator("#f-def-case").press("Enter");
  // The next case is typed straight after Create (I9106).
  const first = await p.evaluate(() => document.activeElement?.id);
  if (first !== "f-new-case") errors.push(`${where}: Create leaves the cursor at ${JSON.stringify(first)}`);
  await p.locator("#f-new-case").fill("dot");
  await p.locator("#f-new-case").press("Enter");
  await p.locator(".structure .slink", { hasText: /^rect/ }).first().click();
  for (const f of ["width", "height"]) {
    await p.locator("#f-new-field").fill(f);
    await p.locator("#f-new-field").press("Enter");
    const at = await p.evaluate(() => `${document.activeElement?.id} ${(document.activeElement as HTMLInputElement | null)?.value}`);
    if (at !== "f-new-field ") errors.push(`${where}: after ${f} the cursor is at ${JSON.stringify(at)}`);
  }
  const fields = (await p.locator(".structure .srow .slink").allInnerTexts()).join(" | ");
  if (!/^width.*\| height/.test(fields)) errors.push(`${where}: rect's fields are ${fields}`);
  // A name half typed stays behind with its case.
  await p.locator("#f-new-field").click(); await p.keyboard.type("dep");
  await p.locator(".p-text .blocks-wrap", { hasText: "dot" }).locator("span", { hasText: /^dot$/ }).first().click();
  const left = await p.locator("#f-new-field").inputValue();
  if (left) errors.push(`${where}: dot's New field starts with ${left}`);
  for (const [kind, name, box] of [["effect", "Asks", "f-new-case"], ["interface", "Sized", "f-new-op"]]) {
    await p.locator('[data-act="new-def"]').first().click();
    await p.locator(`[data-set="new-kind"][data-value="${kind}"]`).click();
    await p.locator("#f-def-name").fill(name);
    await p.locator("#f-def-case").fill("one");
    await p.locator("#f-def-case").press("Enter");
    const at = await p.evaluate(() => document.activeElement?.id);
    if (at !== box) errors.push(`${where}: after an ${kind}, Create leaves the cursor at ${JSON.stringify(at)}`);
  }
  await p.close();
}

// Undo and Redo open the definition the change was made in, wherever they
// are pressed, and say what changed (I9104).
async function redoOpens() {
  where = "undo and redo from another definition";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Numbers & physics" }).click();
  const open = async (d: RegExp) => { await p.locator(".p-nav .nav-row[data-def]", { hasText: d }).first().click(); };
  const shown = async () => (await p.locator(".p-nav .nav-row[data-def].on").innerText()).trim();
  await open(/^fall$/);
  await p.locator(".blocks-wrap .lit").first().click();
  await p.locator("#f-lit").fill("7");
  await p.locator("#f-lit").press("Enter");
  for (const round of [1, 2]) for (const act of ["undo", "redo"]) {
    await open(/^discriminant$/);
    await p.locator(`button[data-act="${act}"]`).first().click();
    if ((await shown()) !== "fall") errors.push(`${where}: ${act} ${round} from discriminant opens ${await shown()}`);
    const said = (await p.locator(".status[role=status]").innerText()).trim();
    if (!/: the code changed/.test(said)) errors.push(`${where}: ${act} of a number says ${said}`);
  }
  // Further back than the versions whose checks are kept, both ways (I4073).
  const two = [/^fall$/, /^discriminant$/], name = ["fall", "discriminant"];
  const texts = async () => { const out: string[] = []; for (const d of two) { await open(d); out.push(await p.locator(".blocks-wrap").innerText()); } return out.join("\n"); };
  const first = await texts();
  for (let i = 0; i < 7; i++) {
    await open(two[i % 2]);
    await p.locator(".blocks-wrap .lit").first().click();
    await p.locator("#f-lit").fill(String(11 + i));
    await p.locator("#f-lit").press("Enter");
  }
  const last = await texts();
  if (first === last) errors.push(`${where}: seven numbers typed change nothing`);
  for (const round of [1, 2]) for (const [act, want] of [["undo", first], ["redo", last]]) {
    for (let i = 0; i < 7; i++) {
      await open(two[(i + 1) % 2]);
      await p.locator(`button[data-act="${act}"]`).first().click();
      if ((await shown()) !== name[i % 2]) errors.push(`${where}: ${act} ${i + 1} of 7 (${round}) opens ${await shown()}`);
    }
    if ((await texts()) !== want) errors.push(`${where}: seven times ${act} (${round}) doesn't give back what was there`);
  }
  await p.close();
}

// Until the Fill box's list is there for what was just typed: what fits is
// worked out after the hole is drawn, and what is typed is read once typing
// pauses. A set wait was too short on a slow runner (Check main, 2027-01-01).
async function listed(p: Awaited<ReturnType<typeof browser.newPage>>) {
  await p.waitForTimeout(350);
  for (let t = 0; t < 200 && /Checking…|Reading…/.test(await p.locator(".palette").innerText()); t++) await p.waitForTimeout(50);
}

// An if is a row of its own, found by the words people type for it (I4043).
async function ifOffered() {
  where = "an if from the list";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  for (const q of ["if", "if then", "if then else", "condition", "ternary"]) {
    await p.locator("#f-query").fill(q); await listed(p);
    const first = (await p.locator("#f-query-list .opt .opt-l").allInnerTexts())[0];
    if (first !== "if □ then □ else □") errors.push(`${where}: ${q} finds ${first} first`);
  }
  await p.locator("#f-query").fill("if"); await listed(p);
  await p.locator("#f-query").press("Enter");
  const text = (await p.locator(".p-text").innerText()).replace(/\s+/g, " ");
  if (!/if □(?: ?Bool)? then □\S* else □/.test(text)) errors.push(`${where}: if and Enter gave ${text}`);
  // Selected, it is called what it is written as (I4054).
  await p.locator(".p-text .kw", { hasText: /^if $/ }).first().click();
  const kind = (await p.locator(".insp-head .kind").first().innerText()).trim();
  if (kind !== "If") errors.push(`${where}: selected, it is called ${kind}`);
  await p.locator(".p-text .hole").first().click(); await listed(p);
  // A name that doesn't fit isn't told it is listed (I4046).
  await p.locator("#f-query").fill("sum"); await listed(p);
  const why = await p.locator(".palette").innerText();
  if (!/sum doesn't fit here: .*expected Bool/.test(why)) errors.push(`${where}: sum where a Bool goes: ${why}`);
  for (const t of ["1 = 2", "3", "4"]) {
    await p.locator("#f-query").fill(t); await listed(p);
    await p.locator("#f-query").press("Enter");
  }
  const done = (await p.locator(".p-text").innerText()).replace(/\s+/g, " ");
  if (!done.includes("if 1 = 2 then 3 else 4")) errors.push(`${where}: filled in order it reads ${done}`);
  // After an edit too, what a part is in is one step out (I4060).
  await p.locator(".p-text .lit", { hasText: /^4$/ }).first().click();
  await p.keyboard.press("Delete");
  const out = p.locator(".insp button", { hasText: "↑ Outer" });
  if (!await out.count()) errors.push(`${where}: with the 4 deleted, its hole has no ↑ Outer`);
  else {
    await out.click();
    const at = (await p.locator(".insp-head .kind").first().innerText()).trim();
    if (at !== "If") errors.push(`${where}: ↑ Outer from the hole selected ${at}`);
  }
  await p.close();
}

// A list is started from a row, found by its name and its [ (I4052). A
// program's own function of that name still comes first.
async function listStarted() {
  where = "a list from the list of what fits";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  const box = p.locator("#f-query");
  for (const q of ["[", "list", "array"]) {
    await box.fill(q); await listed(p);
    const first = (await p.locator("#f-query-list .opt .opt-l").allInnerTexts())[0];
    if (first !== "[□]") errors.push(`${where}: ${q} finds ${first} first`);
  }
  for (const q of ["empty", "empty list"]) { // I9107
    await box.fill(q); await listed(p);
    const first = (await p.locator("#f-query-list .opt .opt-l").allInnerTexts())[0];
    if (first !== "[]") errors.push(`${where}: ${q} finds ${first} first`);
  }
  await box.fill("empty map"); await listed(p);
  const map = (await p.locator("#f-query-list .opt .opt-l").allInnerTexts())[0];
  if (map !== "empty map") errors.push(`${where}: empty map finds ${map} first`);
  await box.fill("list of"); await listed(p);
  const named = (await p.locator("#f-query-list .opt .opt-l").allInnerTexts())[0];
  if (named !== "list of(□)") errors.push(`${where}: list of finds ${named} first`);
  await box.fill("["); await listed(p); await box.press("Enter");
  await box.fill("1"); await listed(p); await box.press("Enter");
  const text = (await p.locator(".p-text").innerText()).replace(/\s+/g, " ");
  if (!text.includes("main() = [1]")) errors.push(`${where}: [ and 1 gave ${text}`);
  // Where no list goes, it isn't offered.
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  await box.fill("if"); await listed(p); await box.press("Enter");
  await box.fill("list"); await listed(p);
  if ((await p.locator("#f-query-list .opt .opt-l").allInnerTexts()).includes("[□]")) errors.push(`${where}: a list is offered where a Bool goes`);
  await p.close();
}

// A comparison is found by its sign and by what it is called elsewhere (I4053).
async function greaterFound() {
  where = "greater than in the list";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  const box = p.locator("#f-query");
  for (const [q, row] of [[">", "more than(□, □)"], ["greater", "more than(□, □)"], ["more than", "more than(□, □)"], [">=", "at least(□, □)"], ["≤", "at most(□, □)"], ["not equal", "□ ≠ □"], ["<", "less than(□: a where a has <, □: a where a has <)"]]) {
    await box.fill(q); await listed(p);
    const first = (await p.locator("#f-query-list .opt .opt-l").allInnerTexts())[0];
    if (first !== row) errors.push(`${where}: ${q} finds ${first} first`);
  }
  for (const t of ["greater", "3", "2"]) { await box.fill(t); await listed(p); await box.press("Enter"); }
  const text = (await p.locator(".p-text").innerText()).replace(/\s+/g, " ");
  if (!text.includes("main() = 3 > 2")) errors.push(`${where}: greater, 3 and 2 gave ${text}`);
  await p.close();
}

// + New definition starts as a function each time: after a data type it was
// one again, and a function typed in became a type (I4055).
async function newKindEachTime() {
  where = "+ New definition after a data type";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  await p.locator('[data-act="new-def"]').first().click();
  await p.locator('[data-set="new-kind"][data-value="type"]').click();
  await p.locator("#f-def-name").fill("Shape"); await p.locator("#f-def-case").fill("circle");
  await p.locator("button", { hasText: /^Create$/ }).click();
  await p.locator('[data-act="new-def"]').first().click();
  if (!(await p.locator("#f-def-inputs").count())) errors.push(`${where}: it has no Inputs`);
  await p.close();
}

// Reading a tuple's parts is offered among the first rows where a tuple is in
// scope, and not in a new main, where its seven rows stood (I4051).
async function tupleReads() {
  where = "a tuple's first in the list";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  const reads = async () => { await listed(p); return (await p.locator("#f-query-list .opt .opt-l").allInnerTexts()).filter((t) => /^(first|second)\(□: \(/.test(t)); };
  const none = await reads();
  if (none.length) errors.push(`${where}: a new main lists ${none.join(", ")}`);
  await p.locator("#f-query").fill("first");
  if (!(await reads()).length) errors.push(`${where}: first no longer finds a tuple's`);
  await p.locator("#f-query").fill("p = (1, 2); □"); await listed(p);
  await p.locator("#f-query").press("Enter");
  const near = await reads();
  if (near.join() !== "first(□: (a, b)),second(□: (a, b))") errors.push(`${where}: with a pair in scope it lists ${near.join(", ") || "none"}`);
  await p.close();
}

// Enter fills with what was found by name; a row found only by words of its
// type or comment is gone to first. A sign isn't looked for in types (I4045).
async function enterByName() {
  where = "Enter on what a search found";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  const text = async () => (await p.locator(".p-text").innerText()).replace(/\s+/g, " ");
  const empty = await text();
  await p.locator("#f-query").fill("double click"); await listed(p);
  const row = (await p.locator("#f-query-list .opt .opt-l").allInnerTexts())[0];
  await p.locator("#f-query").press("Enter");
  if ((await text()) !== empty) errors.push(`${where}: words of a comment and Enter filled ${await text()}`);
  const at = await p.evaluate(() => document.activeElement?.querySelector(".opt-l")?.textContent ?? "");
  if (!row || at !== row) errors.push(`${where}: Enter went to ${JSON.stringify(at)}, not ${row}`);
  await p.locator("#f-query").fill(">"); await listed(p);
  const rows = await p.locator("#f-query-list .opt .opt-l").allInnerTexts();
  if (rows.some((r) => !r.includes(">") && !r.startsWith("more than"))) errors.push(`${where}: > finds ${rows.length} rows, ${rows[0]} first`);
  await p.locator("#f-query").fill("engt"); await listed(p);
  await p.locator("#f-query").press("Enter");
  if ((await text()) !== empty) errors.push(`${where}: engt and Enter filled ${await text()}`);
  await p.locator("#f-query").fill("leng"); await listed(p);
  await p.locator("#f-query").press("Enter");
  if (!(await text()).includes("length(")) errors.push(`${where}: leng and Enter gave ${await text()}`);
  await p.close();
}

// Typed without waiting for the list: Enter counts while it says Checking…,
// and each hole's box starts empty (I4048).
async function typedAtOnce() {
  where = "typing without waiting";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  const text = async () => (await p.locator(".p-text").innerText()).replace(/\s+/g, " ");
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  await p.keyboard.type("left over");
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  const starts = await p.locator("#f-query").inputValue();
  if (starts) errors.push(`${where}: a new program's box starts with ${starts}`);
  for (const t of ["if", "1 = 2", "3", "4"]) { await p.keyboard.type(t); await p.keyboard.press("Enter"); }
  const first = await text();
  await p.locator('[data-act="new-def"]').first().click();
  await p.keyboard.type("fact"); await p.locator("#f-def-inputs").fill("n"); await p.locator("#f-def-inputs").press("Enter");
  for (const t of ["if", "n = 0", "1", "n · fact(n - 1)"]) { await p.keyboard.type(t); await p.keyboard.press("Enter"); }
  // if and Enter leaves n open: if n then … made it a Bool (I4049).
  if (!(await text()).includes("if n = 0 then 1 else n · fact(n − 1)")) errors.push(`${where}: fact reads ${await text()}`);
  if (!first.includes("if 1 = 2 then 3 else 4")) errors.push(`${where}: it reads ${first}, with ${JSON.stringify(await p.evaluate(() => (document.getElementById("f-query") as HTMLInputElement | null)?.value))} in the box`);
  await p.close();
}

// A cell named where what it holds goes: reading it is offered (I4047).
async function cellRead() {
  where = "a cell named where its value goes";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator(".nav-row", { hasText: "+ New program" }).click();
  for (const t of ["count = cell(0); □", "if", "count"]) {
    if (t === "count") { await p.locator("#f-query").fill("1 = □"); await listed(p); await p.locator("#f-query").press("Enter"); }
    await p.locator("#f-query").fill(t); await listed(p);
    await p.locator("#f-query").press("Enter");
  }
  const text = (await p.locator(".p-text").innerText()).replace(/\s+/g, " ");
  if (!text.includes("if 1 = read(count) then")) errors.push(`${where}: it reads ${text}`);
  await p.close();
}

// A function that gives back a function, folded: by its ▾, and where a value
// added in it makes the graph deep enough to fold it. Nothing was drawn (I4038).
async function functionGivenFolded() {
  for (const how of ["Fold", "Add value before…"]) {
    where = `Markov's rooms, ${how}`;
    const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
    p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
    await p.goto(page);
    await p.locator('[data-set="program"]', { hasText: "Where a Markov chain settles" }).first().click();
    await p.locator("[data-def]", { hasText: /^rooms$/ }).first().click();
    if (how === "Fold") await p.locator(".p-graph [data-fold]").first().click();
    else {
      await p.locator(".blocks-wrap .lit").first().click({ button: "right" });
      await p.locator('.ctx-menu [data-menu="add-before"]').click({ timeout: 2000 });
    }
    if (!(await p.locator(".p-graph .folded").count())) errors.push(`${where}: no folded box: ${(await p.locator("body").innerText()).match(/The editor failed[^.]*/)?.[0] ?? "but the graph is drawn"}`);
    await p.close();
  }
}

// Run's inputs (E273-E275): calc's standard input starts with its own
// lines; sheet's arguments and budget.txt show, and a change to the file
// reaches the run, Reset giving the example's back.
async function runInputs() {
  where = "Run's inputs";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: /Calc, a calculator/ }).first().click();
  const stdin = await p.locator("#t-stdin").inputValue();
  if (!stdin.startsWith("1 + 2")) errors.push(`${where}: calc's standard input is ${JSON.stringify(stdin)}`);
  await p.locator('[data-set="program"]', { hasText: /Sheet, a spreadsheet/ }).first().click();
  // What main does, once, in the Definition panel's comment box (E288; E276's ⓘ repeated it).
  await p.locator('[data-panel="node"]').click();
  if (!(await p.locator("#f-comment").inputValue()).startsWith("Runs the sheet")) errors.push(`${where}: the comment box doesn't say what sheet's main does`);
  if (await p.locator(".run-head").count()) errors.push(`${where}: Run still repeats main's comment`);
  const args = await p.locator("#t-args").inputValue();
  if (args !== "budget.txt") errors.push(`${where}: sheet's arguments are ${JSON.stringify(args)}`);
  const file = p.locator("#t-file");
  await file.fill((await file.inputValue()).replace("A1 = 1200", "A1 = 5000"));
  await file.evaluate((e) => (e as HTMLElement).blur());
  // Run sends the changed file: the worker's ask, as the page made it.
  await p.locator('[data-act="t-run"]').click();
  const isRun = (a: unknown) => !!a && typeof a === "object" && "files" in a && !("whereRuns" in a) && !("warm" in a);
  const ask = p.workers.findLast((x) => x.asked.some(isRun))?.asked.find(isRun) as { files: [string, string][]; args?: string[] } | undefined;
  if (!ask?.files.some(([k, v]) => k.endsWith(":budget.txt") && v.includes("A1 = 5000"))) errors.push(`${where}: Run didn't send the changed budget.txt`);
  if (JSON.stringify(ask?.args) !== '["budget.txt"]') errors.push(`${where}: Run sent the arguments ${JSON.stringify(ask?.args)}`);
  await p.locator('[data-act="t-stop"]').click();
  await p.locator('[data-act="t-file-reset"]').click();
  if (!(await p.locator("#t-file").inputValue()).includes("A1 = 1200")) errors.push(`${where}: Reset didn't give budget.txt back`);
  await p.close();
}

// A shader opens on the definition its picture draws, not on a data type
// (BACKLOG I22).
async function shaderOpens() {
  where = "a shader's first definition";
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  for (const prog of ["Shader: ray marching", "Shader: Mandelbrot set"]) {
    await p.locator('[data-set="program"]', { hasText: prog }).first().click();
    const tabs = (await p.locator("[data-tab]").allInnerTexts()).map((t) => t.trim());
    if (!tabs.includes("colour")) errors.push(`${where}: ${prog} opens on ${tabs.join(", ")}`);
  }
  // A helper starts with what the picture's colour first gives it at its
  // pixel (QA8 L4): the ray marcher's sphere.
  where = "a shader helper's starting values";
  await p.locator('[data-set="program"]', { hasText: "Shader: ray marching" }).first().click();
  await p.locator(".p-nav .nav-row[data-def]", { hasText: /^sphere$/ }).first().click();
  const vals = await p.locator(".port-row.known input[type=text]").evaluateAll((es) => es.map((e) => (e as HTMLInputElement).value));
  if (!vals.length || vals.some((v) => !v)) errors.push(`${where}: sphere opens with ${JSON.stringify(vals)}`);
  await p.close();
}

// Calculus's newton opens with what main passes it and runs to its root
// (I196, #744): main's short run runs out before newton, the long one
// finds it, and the derivative it made is called as that run's own.
async function newtonOpens() {
  where = "calculus's newton opens with main's values";
  const p = await browser.newPage();
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: /^Calculus, a derivative/ }).first().click();
  await p.locator(".p-nav .nav-row[data-def]", { hasText: /^newton$/ }).first().click();
  for (let i = 0; i < 40 && !(await p.locator(".port-row input[type=text]").evaluateAll((es) => es.map((e) => (e as HTMLInputElement).value)))[0]; i++) await p.waitForTimeout(100);
  const vals = await p.locator(".port-row input[type=text]").evaluateAll((es) => es.map((e) => (e as HTMLInputElement).value));
  if (vals[0] !== "cubic" || vals[2] !== "1") errors.push(`${where}: newton opens with ${JSON.stringify(vals)}`);
  const text = (await p.locator("body").allInnerTexts()).join("\n");
  if (!text.includes("1.324718")) errors.push(`${where}: its Run doesn't reach cubic's root${text.includes("no result") ? " (the search found no result)" : ""}`);
  // Another guess keeps the function and the slope main passes, and runs (I9009).
  const rows = async () => (await p.locator(".port-row").evaluateAll((xs) => xs.map((x) => (x.querySelector("input[type=text]") as HTMLInputElement | null)?.value ?? x.querySelector("output")?.textContent ?? ""))).join(" | ");
  const type = async (i: number, v: string) => { const x = p.locator('.port-row input[type="text"]').nth(i); await x.fill(v); await x.dispatchEvent("change"); await p.waitForTimeout(50); };
  const want = async (what: string, r: string) => { const got = await rows(); if (got !== r) errors.push(`${where}: ${what}, Run shows ${got}`); };
  await type(2, "2");
  await want("the last input changed", "cubic | ‹what main passes› | 2 | 1.324718");
  if ((await p.locator(".side").innerText()).includes("Accept answer")) errors.push(`${where}: an answer the tests couldn't check can be accepted`);
  await type(1, "cubic");
  if (!(await rows()).startsWith("cubic | cubic | 2 | ")) errors.push(`${where}: the middle input changed, Run shows ${await rows()}`);
  await type(1, "");
  await want("the middle input cleared", "cubic | ‹what main passes› | 2 | 1.324718");
  await type(0, "cubic");
  await want("the first input typed", "cubic | ‹what main passes› | 2 | 1.324718");
  for (let i = 0; i < 10 && !(await rows()).includes("| 1 |"); i++) { await p.locator('button[data-act="undo"]').first().click(); await p.waitForTimeout(50); }
  await want("undone", "cubic | ‹what main passes› | 1 | 1.324718");
  // The search can't take the slope, a function made on the way, so it isn't
  // said to have found nothing (I9097): forwards from a guess whose
  // run fails, and asked for the guess.
  const side = async () => (await p.locator(".side").innerText()).replace(/\s+/g, " ");
  await type(2, "1e200");
  if (!(await side()).includes("Values stopped: the answer is too big for a Float64") || /Search found|No answer/.test(await side())) errors.push(`${where}: from 1e200, Run says ${(await side()).slice(-300)}`);
  await type(2, "2");
  const guess = p.locator('.port-row input[type="checkbox"]').nth(2);
  await guess.click(); await p.waitForTimeout(50);
  if (!(await side()).includes("Not solved here · input slope can't be searched") || (await side()).includes("No answer")) errors.push(`${where}: asked for the guess, Run says ${(await side()).slice(-300)}`);
  await guess.click(); await p.waitForTimeout(50);
  // One only held inside a record is no hindrance: crew's floor keeps what
  // each idle worker was doing (I2063).
  await p.locator('[data-set="program"]', { hasText: /^Crew/ }).first().click();
  await p.locator(".p-nav .nav-row[data-def]", { hasText: /^rank of$/ }).first().click();
  for (let i = 0; i < 100 && !(await rows()).includes("what main passes"); i++) await p.waitForTimeout(100);
  const ticks = p.locator('.port-row input[type="checkbox"]');
  await ticks.nth(2).click(); await p.waitForTimeout(50);
  await ticks.nth(1).click(); await p.waitForTimeout(300);
  if (!(await side()).includes("lint") || /Not solved here|came from outside|No answer/.test(await side())) errors.push(`${where}: crew's rank of asked for the name, Run says ${(await side()).slice(-300)}`);
  // One that says true or false goes on saying it, not solving for its last input.
  await p.locator('[data-set="program"]', { hasText: /^Tumble/ }).first().click();
  await p.locator(".p-nav .nav-row[data-def]", { hasText: /^contains$/ }).first().click();
  for (let i = 0; i < 60 && !(await rows()).includes("spot"); i++) await p.waitForTimeout(100);
  await type(0, "[spot(0, 0)]");
  await want("contains given a list", "[spot(0, 0)] | spot(0, 0) | true");
  // A value of another type is refused with the type, not run into a
  // JavaScript error (I4008); one that fits runs again.
  await type(0, "2");
  if (!(await side()).includes("items: takes List") || (await side()).includes("Cannot read")) errors.push(`${where}: given 2 for a List, Run says ${(await side()).slice(0, 300)}`);
  // Said once, by the input's name (I9101).
  if ((await side()).includes("Values stopped")) errors.push(`${where}: given 2 for a List, Run says so twice: ${(await side()).slice(0, 300)}`);
  await type(0, "[spot(0, 0)]");
  await want("contains given a list again", "[spot(0, 0)] | spot(0, 0) | true");
  // A relation's saved answer is true, that it holds, not its results (I2045).
  await p.locator('[data-set="program"]', { hasText: /physics/ }).first().click();
  await p.locator("[data-def]", { hasText: /^rotate$/ }).first().click();
  const bad = await p.locator(".status-line.bad").allInnerTexts();
  if (bad.length) errors.push(`${where}: rotate opens with ${bad.join(" | ")}`);
  await p.close();
}

// Let and get nodes for the whole definition at once, from the canvas's
// menu (BACKLOG E112); and a call picked in the graph opens or changes the
// function it calls (E113).
async function letNodes() {
  where = "let and get nodes for every value";
  const p = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Two dice" }).click();
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  const canvas = p.locator(".p-graph svg.tgraph").first();
  const menu = async () => { const b = (await canvas.boundingBox())!; await canvas.dispatchEvent("contextmenu", { clientX: b.x + b.width - 30, clientY: b.y + b.height - 30 }); };
  // They are how named values are drawn to begin with (E157).
  if ((await p.locator(".p-graph rect.letn").count()) < 4) errors.push(`${where}: main opens with ${await p.locator(".p-graph rect.letn").count()} let nodes`);
  await menu();
  await p.locator('.ctx-menu [data-menu="named-none"]').click({ timeout: 2000 }).catch(() => errors.push(`${where}: the canvas's menu has no Show every value as wires`));
  if (await p.locator(".p-graph rect.letn").count()) errors.push(`${where}: let nodes are left after Show every value as wires`);
  await menu();
  await p.locator('.ctx-menu [data-menu="named-all"]').click({ timeout: 2000 }).catch(() => errors.push(`${where}: the canvas's menu has no Show every value as let and get nodes`));
  if ((await p.locator(".p-graph rect.letn").count()) < 4) errors.push(`${where}: main shows ${await p.locator(".p-graph rect.letn").count()} let nodes`);
  // A let node's menu is its value's: name it, or back to wires.
  const letn = p.locator(".p-graph rect.letn").first(), lb = (await letn.boundingBox())!;
  await letn.dispatchEvent("contextmenu", { clientX: lb.x + 5, clientY: lb.y + 5 });
  const offers = (await p.locator(".ctx-menu .ctx-item").allInnerTexts()).join(" | ");
  if (!offers.includes("Show as wires") || offers.includes("Put a dot")) errors.push(`${where}: a let node's menu offers ${offers}`);
  await p.keyboard.press("Escape");
  await menu();
  await p.locator('.ctx-menu [data-menu="named-none"]').click({ timeout: 2000 }).catch(() => errors.push(`${where}: no way back to wires`));
  if (await p.locator(".p-graph rect.letn").count()) errors.push(`${where}: let nodes are left after Show every value as wires`);
  where = "a call picked in the graph";
  // A menu opened by a script counts as a long press, whose tap is ignored for a moment.
  await p.waitForTimeout(900);
  // A call of one of the program's own definitions that is drawn: a frame
  // may start folded (I43), and then what's inside isn't (I64).
  const own = new Set((await p.locator("[data-def]").allInnerTexts()).map((s) => s.trim()));
  const call = (await p.locator(".p-graph g.items > g text.cl").allInnerTexts()).map((s) => s.trim()).find((s) => own.has(s) && s !== "main");
  if (!call) errors.push(`${where}: main's graph draws no call of the program's own definitions`);
  else {
    await p.locator(`.p-graph g.items > g:has(text.cl:text-is('${call}')) rect.cn`).first().dispatchEvent("click");
    const acts = (await p.locator(".side button").allInnerTexts()).join(" | ");
    if (!acts.includes(`Open ${call}`) || !acts.includes("Swap function")) errors.push(`${where}: its panel offers ${acts}`);
  }
  await p.close();
}

// A simplification that keeps the meaning is offered on the node's menu:
// append of two lists written out is one list (BACKLOG E98).
async function simplifyAppend() {
  where = "simplify append";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator("[data-def]", { hasText: /^fall$/ }).click();
  const box = (await p.locator(".p-graph svg.tgraph").first().boundingBox())!;
  await p.locator(".p-graph svg.tgraph").first().dispatchEvent("contextmenu", { clientX: box.x + box.width - 40, clientY: box.y + box.height - 40 });
  await p.locator('.ctx-menu [data-menu="add"]').click({ timeout: 15000 });
  await p.keyboard.type("append([1, 2], [3])");
  await p.keyboard.press("Enter");
  await p.keyboard.press("Escape");
  const text = async () => (await p.locator(".p-text .body").innerText()).replace(/\s+/g, " ");
  if (!(await text()).includes("append([1, 2], [3])")) { errors.push(`${where}: couldn't write the append: ${(await text()).slice(-120)}`); return p.close(); }
  await p.waitForTimeout(900);
  await p.locator(".p-graph g:has(> text:text-is('append')) > rect.cn").first().click({ button: "right" });
  await p.locator('.ctx-menu [data-menu="simplify"]').click({ timeout: 2000 }).catch(() => errors.push(`${where}: append's menu offers no Simplify`));
  if (!(await text()).includes("[1, 2, 3]") || (await text()).includes("append(")) errors.push(`${where}: simplified, it reads ${(await text()).slice(-120)}`);
  await p.locator('button[data-act="undo"]').first().click();
  if (!(await text()).includes("append([1, 2], [3])")) errors.push(`${where}: one Undo doesn't bring the append back`);
  await p.close();
}

// Two nodes shift-clicked right after their definition is opened: the two
// are picked, not the definition with them (L430), so Group takes them.
async function pickedAfterOpening() {
  where = "two nodes picked after opening";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator("[data-def]", { hasText: /^fall$/ }).click();
  const muls = p.locator(".p-graph g:has(> text:text-is('·')) > rect.cn");
  await muls.nth(0).dispatchEvent("click", { shiftKey: true });
  await muls.nth(1).dispatchEvent("click", { shiftKey: true });
  await muls.nth(1).click({ button: "right" });
  const menu = (await p.locator(".ctx-menu .ctx-item").allInnerTexts()).join(" | ");
  if (!menu.includes("Tidy the 2 picked")) errors.push(`${where}: the menu offers ${menu}`);
  if ((await p.locator('.ctx-menu [data-menu="group-picked"]').getAttribute("aria-disabled")) === "true") errors.push(`${where}: Group is off`);
  await p.close();
}

// A dot of a group removed: the menu of any other node failed to open, and
// the other two lost their box (I4039).
async function groupedThenRemoved() {
  where = "a grouped dot removed";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator("[data-def]", { hasText: /^fall$/ }).click();
  await p.locator(".p-graph g:has(> text:text-is('+')) > rect.cn").first().click({ button: "right" });
  await p.locator('.ctx-menu [data-menu="dot"]').click({ timeout: 2000 });
  // Just after a menu the graph takes no click for 0.8 s (typedGraph.ts
  // menuAt): picked sooner, on a fast runner, the first were left out.
  await p.waitForTimeout(850);
  const dot = p.locator(".p-graph circle.reroute").first(), muls = p.locator(".p-graph g:has(> text:text-is('·')) > rect.cn");
  await dot.dispatchEvent("click", { shiftKey: true });
  await muls.nth(0).dispatchEvent("click", { shiftKey: true });
  await muls.nth(1).dispatchEvent("click", { shiftKey: true });
  await muls.nth(1).click({ button: "right" });
  await p.locator('.ctx-menu [data-menu="group-picked"]').click({ timeout: 2000 });
  // Unfolded from the blocks: just after a menu the graph takes no click.
  await p.locator(".blocks-wrap .grp-t").first().click();
  await dot.click({ button: "right" });
  await p.locator('.ctx-menu [data-menu="undot"]').click({ timeout: 2000 });
  if (await dot.count()) errors.push(`${where}: the dot is still drawn`);
  if (!(await p.locator(".p-graph .rg.group").count())) errors.push(`${where}: the other two have no box`);
  await p.locator("[data-def]", { hasText: /^main$/ }).first().click();
  await p.locator(".p-graph rect.cn").first().click({ button: "right" });
  if (!(await p.locator(".ctx-menu .ctx-item").count())) errors.push(`${where}: another node's menu is empty`);
  await p.close();
}

// Build targets, told from its type at once (L22b): with no worker to
// lower it, a definition taking a List of Text is still told it can't be
// a shader. A List taken is held as an Array (G15a2), so its Text says.
async function whereTold() {
  where = "where it runs, told from its type";
  const p = await browser.newPage();
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: "Run backwards" }).first().click();
  await p.locator("[data-def]", { hasText: /^words$/ }).first().click();
  await p.locator('[data-panel="node"]').click();
  const side = (await p.locator(".side").first().innerText()).replace(/\s+/g, " ");
  if (!side.includes("no: words takes or gives Text") || !side.includes("Checking the rest")) errors.push(`${where}: the panel says ${side.slice(side.indexOf("Build targets"), side.indexOf("Build targets") + 160)}`);
  await p.close();
}

// A change that leaves holes in other definitions says where (I4062): a new
// input of start crew leaves one in simulate, counted beside its name in the
// program list and listed in Checks, and the page says what it waits for
// instead of printing its insides (I4063).
async function holesElsewhere() {
  where = "holes in other definitions";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: /^Crew/ }).first().click();
  const row = (name: RegExp) => p.locator(".p-nav [data-def]", { hasText: name });
  await row(/^start crew$/).click();
  await p.locator("#f-new-input").fill("setup");
  await p.locator("#f-new-input").press("Enter");
  await p.locator(".p-nav [data-holes]").first().waitFor({ timeout: 15000 }).catch(() => errors.push(`${where}: no definition is marked in the program list`));
  const marked = await p.locator(".p-nav [data-holes]").evaluateAll((es) => es.map((e) => `${e.textContent} ${(e as HTMLElement).dataset.holes}`));
  if (marked.join() !== "start crew 1,simulate 1") errors.push(`${where}: marked ${marked.join()}`);
  await p.locator('[data-panel="checks"]').click();
  const item = p.locator(".chk-item", { hasText: /^□ in simulate: / });
  if ((await item.count()) !== 1) errors.push(`${where}: Checks lists ${await p.locator(".chk-item").allInnerTexts()}`);
  await item.first().click();
  if ((await p.locator(".p-nav [data-def].on").innerText()).trim() !== "simulate") errors.push(`${where}: choosing the hole doesn't open simulate`);
  if (!(await p.locator(".blocks-wrap .hole.sel").count())) errors.push(`${where}: the hole isn't the selected part`);
  // A page's main.
  await p.locator('[data-set="program"]', { hasText: /^Board/ }).first().click();
  await p.locator('[data-act="page-pick"]').click();
  if (!(await p.locator(".page-pick", { hasText: "No canvas to pick from." }).count())) errors.push(`${where}: Pick says nothing on a page with no canvas`);
  await p.locator('[data-act="page-pick"]').click();
  await row(/^clock text$/).click();
  await p.locator('[data-panel="node"]').click();
  await p.locator("#f-new-input").fill("short");
  await p.locator("#f-new-input").press("Enter");
  await p.locator(".p-nav [data-holes]").first().waitFor({ timeout: 15000 }).catch(() => {});
  await row(/^main$/).click();
  await p.locator(".status-line", { hasText: /^Page waits on \d holes?$/ }).waitFor({ timeout: 15000 }).catch(() => errors.push(`${where}: Run on main doesn't say what the page waits for`));
  if (await p.locator('[data-act="t-run"]').count()) errors.push(`${where}: Run is offered for a page with a hole`);
  await p.close();
}

// A long call's name picks the call, as on one line (I4064), and wrapped in
// +, the keyboard goes on to the input still empty (I4065).
async function tallCallWrapped() {
  where = "a long call picked by its name";
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: /^Crew/ }).first().click();
  await p.locator(".p-nav [data-def]", { hasText: /^starts$/ }).click();
  await p.locator(".blocks-wrap .fn", { hasText: /^larger$/ }).click();
  const head = (await p.locator(".insp-head").first().innerText()).trim();
  if (head !== "Step (call)") errors.push(`${where}: larger picks ${JSON.stringify(head)}`);
  await p.locator(".blocks-wrap .fn", { hasText: /^larger$/ }).click({ button: "right" });
  if (!(await p.locator('.ctx-menu [data-menu="swap"]').count())) errors.push(`${where}: its menu has no Swap function`);
  // Letters go to the item they start (I4068).
  for (const k of "wrap") await p.keyboard.press(k);
  if ((await p.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.menu)) !== "wrap") errors.push(`${where}: typing wrap in its menu is on ${await p.evaluate(() => document.activeElement?.textContent)}`);
  // A redraw that comes on its own leaves the keyboard on the item.
  for (const v of ["plain", "math"]) await p.evaluate((v) => document.querySelector<HTMLElement>(`[data-set="style"][data-value="${v}"]`)!.click(), v);
  if ((await p.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.menu)) !== "wrap") errors.push(`${where}: after a redraw the keyboard has left the menu`);
  await p.locator('.ctx-menu [data-menu="wrap"]').click();
  await p.keyboard.type("+");
  await listed(p);
  await p.keyboard.press("Enter");
  await p.locator(".blocks-wrap .hole").first().waitFor({ timeout: 15000 }).catch(() => errors.push(`${where}: + has no empty input`));
  await p.waitForTimeout(200);
  if ((await p.evaluate(() => document.activeElement?.id)) !== "f-query") errors.push(`${where}: after Wrap the keyboard isn't in the palette`);
  // A hole's menu is its list, ready to type in.
  await p.evaluate(() => (document.activeElement as HTMLElement).blur());
  await p.keyboard.press("Shift+F10");
  if ((await p.evaluate(() => document.activeElement?.id)) !== "m-query") errors.push(`${where}: a hole's menu isn't ready to type in`);
  await p.keyboard.press("Escape");
  await p.locator(".blocks-wrap .hole").first().click();
  await p.locator("#f-query").click();
  await p.keyboard.type("1");
  await listed(p);
  await p.keyboard.press("Enter");
  await p.locator(".blocks-wrap .hole").first().waitFor({ state: "detached", timeout: 15000 }).catch(() => errors.push(`${where}: 1 doesn't fill the other input`));
  await p.close();
}

// A definition that may abort runs forwards (I4067): to its result, or to
// the reason it gave. Crew's plan of.
async function abortRuns() {
  where = "a definition that may abort";
  const p = await browser.newPage();
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: /^Crew/ }).first().click();
  await p.locator(".p-nav [data-def]", { hasText: /^plan of$/ }).click();
  const run = async () => (await p.locator(".side .run").first().innerText()).replace(/\s+/g, " ");
  const input = p.locator(".side .port-row input[type=text]").first();
  const says = async (what: RegExp) => { for (let i = 0; i < 200 && !what.test(await run()); i++) await p.waitForTimeout(50); if (!what.test(await run())) errors.push(`${where}: Run says ${(await run()).slice(0, 400)}, not ${what}`); };
  await input.fill('"a 3\\nb 2 after a"');
  await input.press("Enter");
  await says(/plan\(/);
  await input.fill('"a 3 after b"');
  await input.press("Enter");
  await says(/Aborts · \S+/);
  if (/not solved here|Values stopped/.test(await run())) errors.push(`${where}: Run also says ${await run()}`);
  await p.close();
}

// Who uses a definition, each opening at the use (I4070).
async function usedByListed() {
  where = "used by";
  const p = await browser.newPage();
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: /^Crew/ }).first().click();
  await p.locator(".p-nav [data-def]", { hasText: /^tail of$/ }).click();
  await p.locator('[data-panel="node"]').click();
  const used = p.locator(".side details", { hasText: /^Used by \d/ });
  if (!(await used.count())) errors.push(`${where}: tail of's panel has no Used by`);
  await used.locator("summary").click();
  await used.locator(".slink", { hasText: /^slack/ }).first().click();
  if ((await p.locator(".p-nav [data-def].on").innerText()).trim() !== "slack") errors.push(`${where}: choosing slack doesn't open it`);
  const sel = await p.locator(".blocks-wrap .sel").first().innerText();
  if (!/^‹tail of›\(/.test(sel)) errors.push(`${where}: in slack ${JSON.stringify(sel)} is selected`);
  await p.close();
}

// A caller's variable passed down to a hole, as one edit (I4071): minutes of
// keeps its type while its body is a hole, and is given the input all the same.
async function passedDown() {
  where = "a caller's variable passed down";
  const p = await browser.newPage();
  p.on("pageerror", (e) => errors.push(`${where}: ${e.stack ?? e.message}`));
  await p.goto(page);
  await p.locator('[data-set="program"]', { hasText: /^Crew/ }).first().click();
  const open = (n: RegExp) => p.locator(".p-nav [data-def]", { hasText: n }).click();
  const text = async () => (await p.locator(".blocks-wrap").innerText()).replace(/\s+/g, " ");
  await open(/^minutes of$/);
  await p.evaluate(() => { const e = [...document.querySelectorAll<HTMLElement>(".blocks-wrap [data-id]")].find((e) => /^(?:match |first\()/.test(e.innerText.trim())); e?.click(); });
  await p.keyboard.press("Delete");
  await p.locator(".blocks-wrap .hole").first().waitFor({ timeout: 15000 }).catch(() => errors.push(`${where}: no hole`));
  const empty = await text();
  // starts has latest, an Int. tails' task is a key, of any
  // type: an Int there would leave its other callers wrong, so it isn't offered.
  const row = p.locator("#f-query-list .opt", { hasText: /^latest\s*starts/ }).first();
  await row.waitFor({ timeout: 15000 }).catch(async () => errors.push(`${where}: the list ends ${JSON.stringify((await p.locator("#f-query-list .opt").allTextContents()).slice(-9))}`));
  const last = (await p.locator("#f-query-list .opt").allTextContents()).join("; ");
  if (!/lateststarts · leaves 4 holes · Int/.test(last) || /task(?:tails|check)/.test(last)) errors.push(`${where}: from callers are ${last.slice(-400)}`);
  await row.click();
  for (let i = 0; i < 100 && (await text()) === empty; i++) await p.waitForTimeout(50);
  if (!/\(tasks, name, latest\) = latest( |$)/.test(await text())) errors.push(`${where}: minutes of reads ${await text()}; ${await p.locator("#app [role=status]").allInnerTexts()}`);
  await open(/^starts$/);
  if (!/‹minutes of›\([^()]*, latest\)/.test(await text())) errors.push(`${where}: starts reads ${await text()}`);
  await p.locator('[data-act="undo"]').click();
  await open(/^minutes of$/);
  if ((await text()) !== empty) errors.push(`${where}: one Undo leaves ${await text()}`);
  await p.close();
}

const scenarios: Record<string, () => Promise<void>> = { renameWithProgramOpen, typingFills, fieldsTyped, usedByListed, passedDown, abortRuns, holesElsewhere, tallCallWrapped, redoOpens, ifOffered, listStarted, greaterFound, newKindEachTime, tupleReads, enterByName, typedAtOnce, cellRead, functionGivenFolded, groupedThenRemoved, stuckRead, pickedAfterOpening, searchKept, openInputs, pairGiven, resultGiven, rowDeleted, sharedField, matchByValue, deleteAndUndo, swapAndUndo, implementInterface, choiceAction, heldSeed, listItems, sharedRow, matchDeeper, foldFrom, answeredLater, helperAtValue, typedOn, unfinishedTyped, partToFunction, textPort, newAndDeleteDefinition, undoNewDefinition, keptOnReload, otherTabsPrograms, damagedKept, storageFull, tabEnded, keptExampleEdit, editedExampleSleeps, reorderInputs, looseParts, seededRun, shaderOpens, newtonOpens, letNodes, simplifyAppend, whereTold, runInputs };
// Each file's scenarios, about a third of the time each (measured
// 2026-11-12); every scenario in exactly one.
const GROUPS = [
  ["shaderOpens", "listItems", "stuckRead", "heldSeed", "partToFunction", "letNodes", "keptOnReload", "otherTabsPrograms", "damagedKept", "storageFull", "tabEnded", "whereTold", "seededRun", "runInputs", "renameWithProgramOpen", "typingFills", "fieldsTyped", "redoOpens", "ifOffered", "listStarted", "greaterFound", "newKindEachTime", "tupleReads", "enterByName", "typedAtOnce", "cellRead", "functionGivenFolded", "groupedThenRemoved"],
  ["swapAndUndo", "looseParts", "sharedField", "helperAtValue", "sharedRow", "deleteAndUndo", "answeredLater", "textPort", "searchKept", "openInputs", "pairGiven", "resultGiven", "rowDeleted", "undoNewDefinition", "keptExampleEdit", "editedExampleSleeps"],
  ["simplifyAppend", "pickedAfterOpening", "matchDeeper", "implementInterface", "reorderInputs", "foldFrom", "newAndDeleteDefinition", "newtonOpens", "choiceAction", "matchByValue", "unfinishedTyped", "typedOn", "holesElsewhere", "tallCallWrapped", "abortRuns", "usedByListed", "passedDown"],
];
const grouped = GROUPS.flat();
if (grouped.length !== Object.keys(scenarios).length || Object.keys(scenarios).some((n) => !grouped.includes(n))) throw new Error("editing-scenarios.ts: every scenario goes in exactly one group");

export function register(group: number) {
  for (const name of GROUPS[group]) {
    const run = scenarios[name];
    test(name, async () => {
      errors.length = 0;
      try { await run(); } catch (e) { errors.push(`${where}: ${e instanceof Error ? e.message : String(e)}`); }
      for (const e of open.splice(0)) { await e.close().catch(() => {}); for (const m of e.errors) errors.push(`${where}: ${m}`); }
      if (errors.length) assert.fail(errors.map((e) => e.split("\n")[0]).join("\n"));
    });
  }
}
