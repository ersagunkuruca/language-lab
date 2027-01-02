// The test map (T16, TESTING.md §8): for each test file, the lines of code
// it ran and the data files it read, recorded on one commit. A change then
// reaches the tests that ran a line it changed or read a file it changed,
// instead of every test that imports a changed file: 270 of 372 test files
// import infer.ts directly, so by imports any change to the core reached
// nearly all of them.
//
// Recording runs each test file alone with test/reads.mjs preloaded in
// every process it starts, which turns on V8's precise coverage of
// functions (which functions ran, not blocks: NODE_V8_COVERAGE's block
// coverage made evaluator-heavy runs nine times slower, fingerprint's
// `ters run` 8 s to 72 s; functions cost about 20% there) and notes the
// files read. Dynamic
// selection by what a test ran is prior art: Ekstazi (Gligoric, Eloussi and
// Marinov, ISSTA 2015) at the level of files; this keeps lines.
//
// The map is JSON: { tests: { "<test file>": Entry } }, each entry with the
// commit it was recorded at, so entries recorded on different nights can
// sit together.

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export interface Entry {
  // The commit the lines are numbered at.
  at: string;
  // When it ran (ISO 8601), and whether it passed.
  ran: string;
  passed: boolean;
  // Clean runs in a row (schedule.ts): how long until it is reviewed again.
  streak?: number;
  // Wall seconds, run alone.
  seconds: number;
  // Its wall seconds the last time it passed with every sweep in full
  // (SWEEP=all, the nightly's): a run after a merge checks a slice, so its
  // seconds say nothing of how long the whole sweep takes.
  full?: number;
  // Source file -> the lines it ran, as "a-b,c,d-e" (1-based).
  code: Record<string, string>;
  // Data files read, folders listed, and files or folders copied whole
  // (a change anywhere under one reaches it), inside the repository.
  files: string[];
  dirs: string[];
  trees: string[];
}
// `breakers`: for a source file, the test files Check main's bisect found
// broken by a commit that changed it (T16d), newest first, up to
// BREAKERS_KEPT. Before a merge of a change to the file they run first,
// whatever their time (affected.ts): prioritizing by failure history, as in
// Elbaum, Malishevsky and Rothermel, "Test Case Prioritization: A Family of
// Empirical Studies" (IEEE TSE, 2002). REVIEW-2026-11-29 §1: the 11-27
// breakers list was kept by hand.
export interface TestMap { tests: Record<string, Entry>; breakers?: Record<string, string[]> }

export const BREAKERS_KEPT = 6;

// The test files a commit changing `files` broke, added in front of what
// each code file already had (not test files themselves: a test edited is
// run anyway).
export function learnBreaker(map: TestMap, test: string, files: string[]): void {
  for (const f of files) {
    if (!CODE.test(f) || /\.test\.(ts|js)$/.test(f)) continue;
    const was = map.breakers?.[f] ?? [];
    (map.breakers ??= {})[f] = [test, ...was.filter((t) => t !== test)].slice(0, BREAKERS_KEPT);
  }
}

// The learned breakers of the files a change touches.
export const breakersOf = (map: TestMap | undefined, files: string[]): string[] => [...new Set(files.flatMap((f) => map?.breakers?.[f] ?? []))];

const CODE = /\.(ts|js|mjs|cjs)$/;

// Lines as ranges: [1,2,3,7] -> "1-3,7".
export function toRanges(lines: Iterable<number>): string {
  const xs = [...new Set(lines)].sort((a, b) => a - b), out: string[] = [];
  for (let i = 0; i < xs.length; ) {
    let j = i;
    while (j + 1 < xs.length && xs[j + 1] === xs[j] + 1) j++;
    out.push(i === j ? `${xs[i]}` : `${xs[i]}-${xs[j]}`);
    i = j + 1;
  }
  return out.join(",");
}
export function fromRanges(s: string): [number, number][] {
  if (!s) return [];
  return s.split(",").map((r) => { const [a, b = a] = r.split("-").map(Number); return [a, b]; });
}

interface V8Range { startOffset: number; endOffset: number; count: number }
interface V8Script { url: string; functions: { ranges: V8Range[] }[] }

// The lines of one file a script ran. V8's ranges nest: a function's first
// range is the function, the rest are blocks in it, and an inner range's
// count overrides the outer's. Painted outer first, a byte keeps the count
// of the innermost range around it; a line ran when any of its bytes did.
export function linesRan(text: string, scripts: V8Script[]): Set<number> {
  const ran = new Set<number>();
  const lineStart: number[] = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStart.push(i + 1);
  const lineOf = (offset: number) => {
    let lo = 0, hi = lineStart.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStart[mid] <= offset) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };
  for (const s of scripts) {
    const ranges = s.functions.flatMap((f) => f.ranges).sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
    const painted = new Uint8Array(text.length);
    for (const r of ranges) painted.fill(r.count > 0 ? 1 : 0, r.startOffset, Math.min(r.endOffset, text.length));
    for (let i = 0; i < text.length; i++) if (painted[i] && text.charCodeAt(i) > 32) ran.add(lineOf(i));
  }
  return ran;
}

// What a coverage folder and a reads folder say, as an entry's code, files
// and dirs (paths from the repository's top).
export function readRecording(top: string, coverage: string, reads: string): Pick<Entry, "code" | "files" | "dirs" | "trees"> {
  const byFile = new Map<string, V8Script[]>();
  if (existsSync(coverage)) for (const f of readdirSync(coverage)) {
    if (!f.endsWith(".json")) continue;
    let json: { result: V8Script[] };
    try { json = JSON.parse(readFileSync(join(coverage, f), "utf8")); } catch { continue; }
    for (const s of json.result) {
      if (!s.url.startsWith("file:")) continue;
      const path = relative(top, fileURLToPath(s.url));
      if (path.startsWith("..") || path.includes("node_modules/") || !CODE.test(path)) continue;
      byFile.set(path, [...(byFile.get(path) ?? []), s]);
    }
  }
  const code: Record<string, string> = {};
  for (const [path, scripts] of [...byFile].sort(([a], [b]) => a.localeCompare(b))) {
    if (!existsSync(join(top, path))) continue;
    const r = toRanges(linesRan(readFileSync(join(top, path), "utf8"), scripts));
    if (r) code[path] = r;
  }
  const files = new Set<string>(), dirs = new Set<string>(), trees = new Set<string>();
  if (existsSync(reads)) for (const f of readdirSync(reads)) for (const line of readFileSync(join(reads, f), "utf8").split("\n")) {
    const p = line.slice(2);
    if (line.startsWith("f ") && !CODE.test(p)) files.add(p);
    if (line.startsWith("d ")) dirs.add(p);
    if (line.startsWith("t ")) trees.add(p);
  }
  return { code, files: [...files].sort(), dirs: [...dirs].sort(), trees: [...trees].sort() };
}

// The longest a file may run while recorded: the slowest pass in about
// 6.5 minutes (resolve-once.test), and a share has 20.
export const LIMIT_SECONDS = 480;
// A file that took long before may take three times its last time, up to
// 12 minutes: a stop is for a file that hangs, and a loaded runner made two
// sound ones (c-threads, 293 s the run before; core-js) pass 480 s on 11-23.
// Three, not two: branches-wasm took 236 s to over 720 s on runners of one day,
// so after its fastest run twice that stopped it four runs on end, and a
// stopped run doesn't always reach the map to raise it (I9057).
export const LONGEST_SECONDS = 720;
export const limitFor = (lastSeconds?: number): number => Math.min(LONGEST_SECONDS, Math.max(LIMIT_SECONDS, Math.ceil(3 * (lastSeconds ?? 0))));
// With every sweep in full, twice the file's last full run, with no cap of
// 12 minutes: core-js.test sweeps every example, 24 minutes on a runner
// (nightly-times.json), and is stopped only when it takes twice that. A
// share's job has 45 minutes (nightly.yml).
export const LONGEST_FULL_SECONDS = 40 * 60;
export const fullLimitFor = (lastFull?: number): number => Math.min(LONGEST_FULL_SECONDS, Math.max(LIMIT_SECONDS, Math.ceil(2 * (lastFull ?? 0))));

// Runs one test file (a path from the top) in its package with coverage and
// the reads recorder on, and gives its entry, with what the run printed
// (kept to say why it failed).
// Without coverage (`coverage: false`) only the reads: the editor's tests
// evaluate the bundled editor anew on every page, and V8 keeps every such
// script's counters until the process runs out of memory (editing-3.test,
// 42 s plain, out of memory at 61 s with coverage). They are found by
// imports instead (affected.ts `bundles`).
export function recordOne(top: string, test: string, at: string, env: NodeJS.ProcessEnv = process.env, coverage = true, limitSeconds = LIMIT_SECONDS): Promise<{ entry: Entry; output: string }> {
  const pkg = test.split("/")[0];
  const scratch = mkdtempSync(join(tmpdir(), "ters-map-"));
  const covDir = join(scratch, "coverage"), reads = join(scratch, "reads");
  const preload = `--import=${join(import.meta.dirname, "reads.mjs")}`;
  const start = Date.now();
  // Started from inside a test (test-map.test.ts), node --test would report
  // to that one instead of running the file.
  const { NODE_TEST_CONTEXT: _, ...rest } = env;
  return new Promise((done) => {
    // In a group of its own, so a file that never ends is stopped with
    // what it started (Check main 11-22: three of six shares waited on one
    // until the job's 20 minutes ran out, so no run finished and no one
    // could see which file it was).
    const c = spawn("node", ["--test", "--test-reporter=dot", relative(pkg, test)], {
      cwd: join(top, pkg), stdio: ["ignore", "pipe", "pipe"], detached: true,
      env: { ...rest, ...(coverage ? { TERS_COVERAGE: covDir } : {}), TERS_READS: reads, TERS_TOP: top, NODE_OPTIONS: [env.NODE_OPTIONS, preload].filter(Boolean).join(" ") },
    });
    let output = "", late = false;
    const limit = setTimeout(() => { late = true; try { process.kill(-c.pid!, "SIGKILL"); } catch { c.kill("SIGKILL"); } }, limitSeconds * 1000);
    c.stdout.on("data", (d) => { output += d; });
    c.stderr.on("data", (d) => { output += d; });
    c.on("close", (status) => {
      clearTimeout(limit);
      if (late) output += `\nstopped: still running after ${limitSeconds} s\n`;
      const seconds = Math.round((Date.now() - start) / 100) / 10;
      const passed = status === 0 && !late;
      const entry: Entry = { at, ran: new Date(start).toISOString(), passed, seconds, ...(passed && env.SWEEP === "all" ? { full: seconds } : {}), ...readRecording(top, covDir, reads) };
      rmSync(scratch, { recursive: true, force: true });
      done({ entry, output });
    });
  });
}

export function readMap(path: string): TestMap {
  try { return JSON.parse(readFileSync(path, "utf8")) as TestMap; } catch { return { tests: {} }; }
}

// The map Check main and the Nightly record on the branch test-map, fetched
// each time and kept in .lab/ for when there is no network. TEST_MAP_AT
// names one commit of it: the shares of one run on GitHub all start from the
// map as it was when the run began (I2093).
export function fetchMap(top: string): TestMap {
  const kept = join(top, ".lab", "test-map.json");
  try {
    const at = process.env.TEST_MAP_AT;
    execFileSync("git", ["fetch", "-q", "--depth=1", "origin", at || "+refs/heads/test-map:refs/remotes/origin/test-map"], { cwd: top, stdio: "ignore", timeout: 60_000 });
    const text = execFileSync("git", ["show", `${at || "refs/remotes/origin/test-map"}:map.json`], { cwd: top, encoding: "utf8", maxBuffer: 1 << 30 });
    mkdirSync(dirname(kept), { recursive: true });
    writeFileSync(kept, text);
  } catch {}
  return readMap(kept);
}

// The map for one share of a run. Shares are dealt by the map's times, and
// Check main records new ones as they run: with the map fetched for each
// share, files fell between shares run one after another, and no share ran
// them (I2093: seven files, one of them red on main). So the first share
// keeps its map in .lab/, and the others of the same work use that one.
// `work` names what is tested: the base, the changes and how many shares.
// `moved` is set when an earlier share was of other changes on that base.
export function shareMap(top: string, work: { base: string; of: number; changes: string }, fetch: () => TestMap = () => fetchMap(top)): { map: TestMap; moved: boolean } {
  const kept = join(top, ".lab", "share-map.json"), about = join(top, ".lab", "share-map-of.json");
  const was = existsSync(kept) && existsSync(about) ? (JSON.parse(readFileSync(about, "utf8")) as typeof work) : null;
  if (was && was.base === work.base && was.of === work.of && was.changes === work.changes) return { map: readMap(kept), moved: false };
  const map = fetch();
  mkdirSync(dirname(kept), { recursive: true });
  writeFileSync(kept, printMap(map));
  writeFileSync(about, JSON.stringify(work));
  return { map, moved: was !== null && was.base === work.base && was.of === work.of };
}

// Two maps as one: for each test, the entry that ran last.
export function mergeMaps(...maps: TestMap[]): TestMap {
  const tests: Record<string, Entry> = {};
  for (const m of maps) for (const [t, e] of Object.entries(m.tests)) if (!tests[t] || tests[t].ran < e.ran) tests[t] = e;
  // Breakers: the later map's newest first, then the earlier's.
  let breakers: Record<string, string[]> | undefined;
  for (const m of maps) for (const [f, ts] of Object.entries(m.breakers ?? {})) {
    breakers ??= {};
    breakers[f] = [...new Set([...ts, ...(breakers[f] ?? [])])].slice(0, BREAKERS_KEPT);
  }
  return breakers ? { tests, breakers } : { tests };
}

// One line a test, sorted, so the map's history diffs by test.
export function printMap(map: TestMap): string {
  const names = Object.keys(map.tests).sort();
  const tests = `{"tests": {\n${names.map((n) => `${JSON.stringify(n)}: ${JSON.stringify(map.tests[n])}`).join(",\n")}\n}`;
  const files = Object.keys(map.breakers ?? {}).sort();
  if (!files.length) return `${tests}}\n`;
  return `${tests},\n"breakers": {\n${files.map((f) => `${JSON.stringify(f)}: ${JSON.stringify(map.breakers![f])}`).join(",\n")}\n}}\n`;
}
