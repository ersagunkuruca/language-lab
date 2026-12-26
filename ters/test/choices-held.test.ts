// Placements held in a program's decisions (L280e, L280h): where a shared
// job runs, in how many runs or chunks, and how many workers, made so in
// JavaScript and C, and said by a check. Each runs `ters` some eight times
// over, a minute a test, so they are apart from choices.test.ts, which with
// them went past a test file's twelve minutes on a loaded runner (I9055).

import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { C_CHUNK, C_RUNS, heldOf, heldPlaces, POOL, readChoices, RUNS } from "../cli/choices.ts";

const root = fileURLToPath(new URL("../examples/", import.meta.url));

// A placement held on the main thread (L280h): the work stays there, on
// JavaScript and on C apart, and a check says where the compiler would
// run it.
test("collatz's keep held on the main thread runs there, said by a check, the same answers", () => {
  const dir = mkdtempSync(join(tmpdir(), "choices-")), at = join(dir, "collatz"), ters = fileURLToPath(new URL("../cli/ters.ts", import.meta.url));
  const run = (...args: string[]) => { const r = spawnSync(process.execPath, [ters, ...args], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  try {
    cpSync(root + "collatz", at, { recursive: true });
    const plain = run("run", at);
    run("decisions", at);
    const text = readFileSync(`${at}.decisions`, "utf8").split("\n").map((l) => / place: main's keep: /.test(l) ? `held ${l.replace(/: (worker )?threads when slow;/, ": main thread;")}` : l).join("\n");
    writeFileSync(`${at}.decisions`, text);
    const js = text.match(/held (\S+) place: main's keep: main thread; among main thread, worker threads; in 32 runs; target JavaScript/)![1];
    assert.deepEqual(heldPlaces(readChoices(text)), { js: [js], c: [text.match(/held (\S+) place: main's keep: main thread; among main thread, threads; in 8 runs a thread; target C/)![1]], workers: [], threads: [], page: [], runs: [[js, 32]], cRuns: [[text.match(/held (\S+) place: main's keep: main thread; among main thread, threads; in 8 runs a thread; target C/)![1], 8]], pool: [], near: [], close: [], cpu: [], unculled: [], everyItem: [] });
    assert.equal(run("run", at), plain);
    const said = run("check", at).split("\n").filter((l) => l.startsWith("held ") || l.startsWith("stale") || l.startsWith("new "));
    assert.deepEqual(said.map((l) => l.replace(/^held   \S+ /, "")).sort(), ["(C): main thread, where the compiler would run it on threads when slow", "(JavaScript): main thread, where the compiler would run it on worker threads when slow"]);
    // Kept as `<program>.choices`, the name before 2026-11-23, it is read the same.
    renameSync(`${at}.decisions`, `${at}.choices`);
    assert.deepEqual(run("check", at).split("\n").filter((l) => l.startsWith("held ") || l.startsWith("stale") || l.startsWith("new ")), said);
    assert.throws(() => heldOf([text.split("\n").find((l) => l.startsWith("held "))!.replace(": main thread;", ": GPU;")]), /a placement is held on one of what it is among/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// And a command-line program's held on its worker threads, and C's on
// its threads (L280h): shared out from its first items, never kept on
// the main thread for being quick, the same answers.
test("collatz's keep held on worker threads and C's threads is shared from the start, said by a check, the same answers", () => {
  const dir = mkdtempSync(join(tmpdir(), "choices-")), at = join(dir, "collatz"), ters = fileURLToPath(new URL("../cli/ters.ts", import.meta.url));
  const run = (...args: string[]) => { const r = spawnSync(process.execPath, [ters, ...args], { encoding: "utf8", cwd: dir }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  try {
    cpSync(root + "collatz", at, { recursive: true });
    const plain = run("run", at);
    run("decisions", at);
    const text = readFileSync(`${at}.decisions`, "utf8").split("\n").map((l) => / place: main's keep: /.test(l) ? `held ${l.replace(/: (worker )?threads when slow;/, ": $1threads;")}` : l).join("\n");
    writeFileSync(`${at}.decisions`, text);
    const id = text.match(/held (\S+) place: main's keep: worker threads; among main thread, worker threads; in 32 runs; target JavaScript/)![1];
    assert.match(text, new RegExp(`held ${id} place: main's keep: threads; among main thread, threads; in 8 runs a thread; target C`));
    assert.deepEqual(heldPlaces(readChoices(text)), { js: [], c: [], workers: [id], threads: [id], page: [], runs: [[id, 32]], cRuns: [[id, 8]], pool: [], near: [], close: [], cpu: [], unculled: [], everyItem: [] });
    assert.equal(run("run", at), plain);
    run("compile", at);
    assert.match(readFileSync(join(dir, "collatz.mjs"), "utf8"), /, Infinity, 0, true, 32\);/);
    // C's: the call made with lab_par_always set (its build is not this test's).
    spawnSync(process.execPath, [ters, "native", at], { encoding: "utf8", cwd: dir });
    assert.match(readFileSync(join(dir, "collatz.c"), "utf8"), /\(lab_par_always = 1, lab_par_runs = 8, lab_par_map_\d+\(/);
    const said = run("check", at).split("\n").filter((l) => l.startsWith("held ") || l.startsWith("stale") || l.startsWith("new "));
    assert.deepEqual(said.sort(), [`held   ${id} (C): threads, where the compiler would run it on threads when slow`, `held   ${id} (JavaScript): worker threads, where the compiler would run it on worker threads when slow`]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// A shared job's runs (L280e): how many its items are cut into, written
// by the compiler, held to tune; its place as the compiler picks it.
test("collatz's keep held in 8 runs is cut so, said by a check, the same answers", () => {
  const dir = mkdtempSync(join(tmpdir(), "choices-")), at = join(dir, "collatz"), ters = fileURLToPath(new URL("../cli/ters.ts", import.meta.url));
  const run = (...args: string[]) => { const r = spawnSync(process.execPath, [ters, ...args], { encoding: "utf8", cwd: dir }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  try {
    cpSync(root + "collatz", at, { recursive: true });
    const plain = run("run", at);
    run("decisions", at);
    const text = readFileSync(`${at}.decisions`, "utf8").split("\n").map((l) => / place: main's keep: .*target JavaScript$/.test(l) ? `held ${l.replace("; in 32 runs;", "; in 8 runs;")}` : / place: main's keep: .*target C$/.test(l) ? `held ${l.replace("; in 8 runs a thread;", "; in 2 runs a thread;")}` : l).join("\n");
    writeFileSync(`${at}.decisions`, text);
    const id = text.match(/held (\S+) place: main's keep: worker threads when slow; among main thread, worker threads; in 8 runs; target JavaScript/)![1];
    assert.match(text, new RegExp(`held ${id} place: main's keep: threads when slow; among main thread, threads; in 2 runs a thread; target C`));
    assert.deepEqual([heldPlaces(readChoices(text)).runs, heldPlaces(readChoices(text)).cRuns], [[[id, 8]], [[id, 2]]]);
    assert.equal(run("run", at), plain);
    run("compile", at);
    assert.match(readFileSync(join(dir, "collatz.mjs"), "utf8"), /, Infinity, 0, false, 8\);/);
    // C's: the call made with lab_par_runs set (its build is not this test's).
    spawnSync(process.execPath, [ters, "native", at], { encoding: "utf8", cwd: dir });
    assert.match(readFileSync(join(dir, "collatz.c"), "utf8"), /\(lab_par_runs = 2, lab_par_map_\d+\(/);
    const said = run("check", at).split("\n").filter((l) => l.startsWith("held ") || l.startsWith("stale") || l.startsWith("new "));
    assert.deepEqual(said.sort(), [`held   ${id} (C): in 2 runs a thread, where the compiler would share it in 8`, `held   ${id} (JavaScript): in 8 runs, where the compiler would share it in 32`]);
    assert.throws(() => heldOf([text.split("\n").find((l) => l.startsWith("held ") && l.endsWith("target JavaScript"))!.replace("in 8 runs", "in 0 runs")]), /a placement's runs are from 1 to 4096/);
    // The runs the compiler writes are the runtime's.
    assert.match(readFileSync(fileURLToPath(new URL("../../compiler/src/branches-rt.ts", import.meta.url)), "utf8"), new RegExp(`const RUNS = ${RUNS}\\b`));
    assert.match(readFileSync(fileURLToPath(new URL("../../compiler/src/c.ts", import.meta.url)), "utf8"), new RegExp(`lab_par_runs : ${C_RUNS};`));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// C's chunks (L280e): a fold counting into a map cut in chunks of so many
// items, each counted from empty by a thread, held to tune.
test("tally's counting folds held in chunks of 1000 items: made so in C, said by a check", () => {
  const dir = mkdtempSync(join(tmpdir(), "choices-")), at = join(dir, "tally"), ters = fileURLToPath(new URL("../cli/ters.ts", import.meta.url));
  const run = (...args: string[]) => { const r = spawnSync(process.execPath, [ters, ...args], { encoding: "utf8", cwd: dir }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  try {
    cpSync(root + "tally", at, { recursive: true });
    run("decisions", at);
    const chunked = / place: main's fold counting into a map: threads when slow; among main thread, threads; in chunks of 16384 items; target C$/;
    const lines = readFileSync(`${at}.decisions`, "utf8").split("\n"), ids = lines.filter((l) => chunked.test(l)).map((l) => l.split(" ")[0]);
    assert.ok(ids.length, lines.join("\n"));
    const text = lines.map((l) => chunked.test(l) ? `held ${l.replace("chunks of 16384", "chunks of 1000")}` : l).join("\n");
    writeFileSync(`${at}.decisions`, text);
    assert.deepEqual(heldPlaces(readChoices(text)).cRuns, ids.map((id) => [id, 1000]));
    spawnSync(process.execPath, [ters, "native", at], { encoding: "utf8", cwd: dir });
    assert.match(readFileSync(join(dir, "tally.c"), "utf8"), /\(lab_par_runs = 1000, lab_par_chunks_\d+\(/);
    const said = run("check", at).split("\n").filter((l) => l.startsWith("held ") || l.startsWith("stale") || l.startsWith("new "));
    assert.deepEqual(said.sort(), ids.map((id) => `held   ${id} (C): in chunks of 1000 items, where the compiler would cut it in chunks of 16384`).sort());
    assert.throws(() => heldOf([text.split("\n").find((l) => l.startsWith("held "))!.replace("chunks of 1000", "chunks of 0")]), /a placement's chunks are from 1 to 16777216 items/);
    assert.match(readFileSync(fileURLToPath(new URL("../../compiler/src/c.ts", import.meta.url)), "utf8"), new RegExp(`lab_par_runs : ${C_CHUNK};`));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// The workers a program starts (L280e): one entry a target, the cores
// less one up to so many, held to a count, which the program starts.
test("collatz's workers held at 1 and its threads at 2: started so, said by a check, the same answers", () => {
  const dir = mkdtempSync(join(tmpdir(), "choices-")), at = join(dir, "collatz"), ters = fileURLToPath(new URL("../cli/ters.ts", import.meta.url));
  const run = (...args: string[]) => { const r = spawnSync(process.execPath, [ters, ...args], { encoding: "utf8", cwd: dir }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  try {
    cpSync(root + "collatz", at, { recursive: true });
    const plain = run("run", at);
    run("decisions", at);
    const lines = readFileSync(`${at}.decisions`, "utf8").split("\n");
    const js = lines.find((l) => l.endsWith(`place: main's worker threads: cores less one, at most ${POOL.JavaScript}; among 0 to 64; target JavaScript`)), c = lines.find((l) => l.endsWith(`place: main's threads: cores less one, at most ${POOL.C}; among 0 to 64; target C`));
    assert.ok(js && c, lines.join("\n"));
    const id = js.split(" ")[0];
    const text = lines.map((l) => l === js ? `held ${l.replace(/cores less one, at most \d+/, "1")}` : l === c ? `held ${l.replace(/cores less one, at most \d+/, "2")}` : l).join("\n");
    writeFileSync(`${at}.decisions`, text);
    assert.deepEqual(heldPlaces(readChoices(text)).pool.sort(), [["C", 2], ["JavaScript", 1]]);
    assert.equal(run("run", at), plain);
    run("compile", at);
    assert.match(readFileSync(join(dir, "collatz.mjs"), "utf8"), /\.Aborted, 1\);/);
    spawnSync(process.execPath, [ters, "native", at], { encoding: "utf8", cwd: dir });
    assert.match(readFileSync(join(dir, "collatz.c"), "utf8"), /#define LAB_POOL_HELD 2\n#define LAB_POOL_MAX 64\n/);
    const said = run("check", at).split("\n").filter((l) => l.startsWith("held ") || l.startsWith("stale") || l.startsWith("new "));
    assert.deepEqual(said.sort(), [`held   ${id} (C): 2 threads, where the compiler would start cores less one, at most 15`, `held   ${id} (JavaScript): 1 worker thread, where the compiler would start cores less one, at most 3`]);
    assert.throws(() => heldOf([`held ${js.replace(/cores less one, at most \d+/, "65")}`]), /a program starts from 0 to 64 workers/);
    // The counts the compiler writes are the runtimes'.
    const rt = readFileSync(fileURLToPath(new URL("../../compiler/src/branches-rt.ts", import.meta.url)), "utf8");
    assert.match(rt, new RegExp(`Math\\.min\\(${POOL.JavaScript}, \\(os\\.`));
    assert.match(rt, new RegExp(`Math\\.min\\(${POOL["JavaScript page"]}, \\(\\(globalThis`));
    assert.match(readFileSync(fileURLToPath(new URL("../../compiler/src/c.ts", import.meta.url)), "utf8"), new RegExp(`held === undefined \\? ${POOL.C} :`));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
