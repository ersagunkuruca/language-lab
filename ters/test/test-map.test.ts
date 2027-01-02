// The test map's recording (test-map.ts, T16): a test's entry holds the
// lines it ran, and not the lines of a function it never called, so a
// change to that function doesn't reach it; and the data files it read and
// folders it listed, child processes included.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BREAKERS_KEPT, breakersOf, fromRanges, fullLimitFor, learnBreaker, limitFor, mergeMaps, printMap, recordOne, shareMap, toRanges, type TestMap } from "./test-map.ts";

test("ranges read back as the lines written", () => {
  assert.equal(toRanges([7, 1, 2, 3, 9, 10]), "1-3,7,9-10");
  assert.deepEqual(fromRanges("1-3,7,9-10"), [[1, 3], [7, 7], [9, 10]]);
  assert.deepEqual(fromRanges(""), []);
});

test("shares of the same work use the map of the first one (I2093)", () => {
  const top = mkdtempSync(join(tmpdir(), "ters-share-map-"));
  try {
    // Each fetch finds other times, as when Check main records in between.
    let n = 0;
    const fetch = (): TestMap => ({ tests: { "a.test.ts": { ran: "2027-01-02T00:00:00Z", commit: "c", ok: true, seconds: ++n, lines: {}, files: {} } } as unknown as TestMap["tests"] });
    const seconds = (changes: string, of = 6) => { const g = shareMap(top, { base: "b", of, changes }, fetch); return [g.map.tests["a.test.ts"].seconds, g.moved]; };
    assert.deepEqual([seconds("x"), seconds("x"), seconds("x")], [[1, false], [1, false], [1, false]]);
    // Other changes: a new map, and said, as the shares don't fit together.
    assert.deepEqual([seconds("y"), seconds("y")], [[2, true], [2, false]]);
    assert.deepEqual(seconds("y", 4), [3, false]);
  } finally { rmSync(top, { recursive: true, force: true }); }
});

test("an entry has the lines a test ran and the files it read", async () => {
  const top = mkdtempSync(join(tmpdir(), "ters-map-test-"));
  try {
    mkdirSync(join(top, "pkg", "data"), { recursive: true });
    writeFileSync(join(top, "pkg", "package.json"), `{"type": "module"}\n`);
    writeFileSync(join(top, "pkg", "data", "a.json"), "1\n");
    writeFileSync(join(top, "pkg", "data", "b.json"), "2\n");
    writeFileSync(join(top, "pkg", "lib.ts"), [
      "export function used(x: number): number {", // 1
      "  return x + 1;", //                            2
      "}", //                                          3
      "export function unused(x: number): number {", // 4
      "  return x * 2;", //                            5
      "}", //                                          6
      "export function half(x: number): number {", //  7
      "  if (x > 0) return x / 2;", //                 8
      "  return 0 - x;", //                            9
      "}", //                                         10
    ].join("\n") + "\n");
    writeFileSync(join(top, "pkg", "x.test.ts"), [
      `import { test } from "node:test";`,
      `import { readdirSync, readFileSync } from "node:fs";`,
      `import { execFileSync } from "node:child_process";`,
      `import { half, used } from "./lib.ts";`,
      `test("x", () => {`,
      `  readdirSync("data");`,
      `  if (used(1) + half(4) !== 4) throw new Error("no");`,
      // A child process's reads count too.
      `  execFileSync(process.execPath, ["-e", "require('fs').readFileSync('data/b.json')"]);`,
      `});`,
    ].join("\n") + "\n");
    const { entry, output } = await recordOne(top, "pkg/x.test.ts", "abc");
    assert.ok(entry.passed, output);
    assert.equal(entry.at, "abc");
    const lib = fromRanges(entry.code["pkg/lib.ts"]).flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i));
    for (const l of [1, 2, 7, 8]) assert.ok(lib.includes(l), `ran line ${l}: ${entry.code["pkg/lib.ts"]}`);
    // The body of a function never called (functions, not blocks: half's
    // untaken branch counts as run).
    for (const l of [5]) assert.ok(!lib.includes(l), `didn't run line ${l}: ${entry.code["pkg/lib.ts"]}`);
    assert.ok("pkg/x.test.ts" in entry.code);
    assert.deepEqual(entry.files, ["pkg/data/b.json"]);
    assert.deepEqual(entry.dirs, ["pkg/data"]);
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});

test("a file that never ends is stopped, with what it started, and fails", async () => {
  const top = mkdtempSync(join(tmpdir(), "ters-map-late-"));
  try {
    mkdirSync(join(top, "pkg"), { recursive: true });
    writeFileSync(join(top, "pkg", "package.json"), `{"type": "module"}\n`);
    writeFileSync(join(top, "pkg", "late.test.ts"), [
      `import { test } from "node:test";`,
      `import { spawn } from "node:child_process";`,
      `test("late", async () => {`,
      `  spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });`,
      `  await new Promise(() => {});`,
      `});`,
    ].join("\n") + "\n");
    const start = Date.now();
    const { entry, output } = await recordOne(top, "pkg/late.test.ts", "abc", process.env, false, 2);
    assert.equal(entry.passed, false);
    assert.match(output, /still running after 2 s/);
    assert.ok(Date.now() - start < 20_000);
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});

// A file is stopped at 480 s, or at three times its last time up to 12
// minutes: a sound file near 480 s passed it on a loaded runner (11-23),
// and one's times differ 2.8 times between runners (I9057).
test("a file's time limit is 480 s, or three times its last time up to 720 s", () => {
  assert.equal(limitFor(undefined), 480);
  assert.equal(limitFor(30), 480);
  assert.equal(limitFor(200), 600);
  assert.equal(limitFor(236), 708);
  assert.equal(limitFor(293.3), 720);
});

// With every sweep in full (I368): twice the file's last full run, up to
// 40 minutes, since a run after a merge checks a slice of the sweep only
// (core-js.test 1450 s in full, under 100 s as a slice).
test("under a full sweep a file's limit is twice its last full run, up to 40 minutes", () => {
  assert.equal(fullLimitFor(undefined), 480);
  assert.equal(fullLimitFor(100), 480);
  assert.equal(fullLimitFor(700), 1400);
  assert.equal(fullLimitFor(1449.9), 2400);
});

test("the map learns a breaker for each code file the blamed commit changed, and keeps it through merges (REVIEW-2026-11-29 §1)", () => {
  const part: TestMap = { tests: {} };
  // #3585 changed infer.ts, signatures.ts, a doc and a test; modules.test broke.
  learnBreaker(part, "ters/test/modules.test.ts", ["ters/src/lang/infer.ts", "ters/src/lang/signatures.ts", "docs/language/LANGUAGE.md", "ters/test/mcp.test.ts"]);
  assert.deepEqual(part.breakers, { "ters/src/lang/infer.ts": ["ters/test/modules.test.ts"], "ters/src/lang/signatures.ts": ["ters/test/modules.test.ts"] });
  // The map already had one for infer.ts: the new one goes in front, and a
  // repeat moves to the front rather than coming twice.
  const old: TestMap = { tests: {}, breakers: { "ters/src/lang/infer.ts": ["ters/test/choices.test.ts", "ters/test/modules.test.ts"] } };
  const merged = mergeMaps(old, part);
  assert.deepEqual(merged.breakers!["ters/src/lang/infer.ts"], ["ters/test/modules.test.ts", "ters/test/choices.test.ts"]);
  // Printed and read back the same; a map without breakers prints as before.
  assert.deepEqual(JSON.parse(printMap(merged)), merged);
  assert.equal(printMap({ tests: {} }), `{"tests": {\n\n}}\n`);
  // What a change runs first, and only so many kept a file.
  assert.deepEqual(breakersOf(merged, ["ters/src/lang/signatures.ts", "ters/src/lang/run.ts"]), ["ters/test/modules.test.ts"]);
  assert.deepEqual(breakersOf(undefined, ["ters/src/lang/infer.ts"]), []);
  for (let i = 0; i < 10; i++) learnBreaker(merged, `ters/test/t${i}.test.ts`, ["ters/src/lang/infer.ts"]);
  assert.equal(merged.breakers!["ters/src/lang/infer.ts"].length, BREAKERS_KEPT);
  assert.equal(merged.breakers!["ters/src/lang/infer.ts"][0], "ters/test/t9.test.ts");
});
