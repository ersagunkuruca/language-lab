// The editor draws every example program, without a browser (TESTING.md,
// T9): the editor's own code (editor/main.ts, bundled as the page is) runs
// on happy-dom's document in Node, opens each program from the picker, then
// its first definition, its main and a slice of the rest (all of them with
// SWEEP=all), and shows each one's values. It fails on anything the page
// throws or logs as an error, a run or values that stop with an error, and
// a list that reads as cons(…) in the blocks. Then the same for programs
// saved by an older editor (editor/smoke-saved.json). This is what the
// browser smoke's first part checked, in about half a minute instead of six.
//
// The page is editor-page.ts's, on happy-dom: it has no layout, so where
// things land on screen and clicks by position are left to the browser
// check. The programs are in two test files, every other one in each
// (draws.test.ts, draws-2.test.ts): in one they took 457 s of the 720 s a
// file may on Check main (I9076). Each program gets a fresh page, so one program's leftovers can't
// hide another's errors; pages share only the checks a browser keeps
// between visits, so each doesn't check the library anew.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checksKept, openEditor } from "./editor-page.ts";
import { inSweep } from "./helpers.ts";

const editor = new URL("../../editor/", import.meta.url).pathname;

// An opened page, once it has read the kept checks and drawn the picker.
async function open(saved?: string) {
  const page = openEditor(saved);
  await page.locator('[data-set="program"]').waitFor();
  const click = (selector: string, i = 0) => (page.doc.querySelectorAll(selector)[i] as HTMLElement | undefined)?.click();
  return { ...page, click };
}

// Opens one program from the picker and shows its definitions, and says
// what went wrong where.
async function draw(program: number, saved?: string) {
  const page = await open(saved);
  const name = page.texts('[data-set="program"]')[program];
  const wrong: string[] = [];
  const check = (where: string) => {
    for (const e of page.errors.splice(0)) wrong.push(`${where}: ${e}`);
    for (const line of page.texts(".status-line.bad")) wrong.push(`${where}: ${line}`);
  };
  try {
    page.click('[data-set="program"]', program);
    check(name);
    const defs = page.texts("[data-def]");
    if (!defs.length) wrong.push(`${name}: no definitions in the navigator`);
    for (const [j, def] of defs.entries()) {
      if (j > 0 && def.trim() !== "main" && !inSweep(j)) continue;
      const where = `${name} / ${def}`;
      page.click("[data-def]", j);
      // A list reads as a list in the blocks, however tall its items.
      const blocks = page.texts(".blocks-wrap")[0] ?? "";
      if (/^\s*cons\($/m.test(blocks) && /\bnil\b/.test(blocks)) wrong.push(`${where}: a list shows as cons(…) in the blocks`);
      page.click('[data-act="t-values"]');
      check(where);
    }
  } finally {
    await page.close();
  }
  return wrong;
}

// The first page also makes what every page needs of the library (its check
// and its resolved arithmetic, about 5 s) and stays until that is kept: a
// page writes it when idle, and draw() closes its pages before then.
const first = await open();
const programs = first.texts('[data-set="program"]');
for (const s of ['[data-set="program"]', "[data-def]", '[data-act="t-values"]']) first.click(s);
for (let kept = -1; kept < checksKept().length;) {
  kept = checksKept().length;
  await new Promise((r) => setTimeout(r, 1000));
}
await first.close();

// Every other program, from the first (half 0) or the second (half 1).
export function drawHalf(half: 0 | 1) {
  test("the picker lists the example programs", () => {
    assert.ok(programs.length >= 2, `only ${programs.length} programs in the picker`);
    assert.ok(checksKept().some((k) => k.includes("library-resolved")), "the first page didn't keep the library's resolved arithmetic, so every page makes it again");
    assert.deepEqual(first.errors, []);
  });

  for (const [i, name] of programs.entries()) {
    if (i % 2 !== half) continue;
    test(`${name}: every definition draws, with its values`, async () => {
      assert.deepEqual(await draw(i), []);
    });
  }
}

// A browser that saved its programs with an older editor (Relations in
// programs as saved before one world, with a builtin that has since gone),
// changed by its owner or not.
export function drawSaved() {
  const saved = readFileSync(editor + "smoke-saved.json", "utf8");
  const edited = JSON.stringify({ ...JSON.parse(saved), docs: { relations: { ...JSON.parse(saved).docs.relations, edited: true } } });
  for (const [what, store] of [["as saved", saved], ["saved and changed", edited]]) {
    test(`Relations in programs, ${what} by an older editor, draws`, async () => {
      assert.deepEqual(await draw(programs.indexOf("Relations in programs"), store), []);
    });
  }
}
