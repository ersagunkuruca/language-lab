// Runs only the tests a change can reach (TESTING.md, T2), the way Google's
// TAP picks "affected" targets from reverse dependencies (Memon et al.,
// ICSE-SEIP 2017; prior art).
//
//   npm run affected               changes since origin/main, plus uncommitted ones
//   npm run affected -- <base>     changes since <base>
//   npm run affected -- <a> <b>    changes from commit a to b (files as they are now)
//   npm run affected -- --all      everything, every sweep in full (the nightly run)
//   npm run affected -- --browser  the browser tests too, when the change reaches them
//   npm run affected -- --list     say what would run, run nothing (--why: and why)
//   npm run affected -- --no-map   select by imports, not by the test map
//   npm run affected -- --map <file>  a test map from a file, not the branch
//   npm run affected -- --since-map  each test against its own last run (Check main)
//   npm run affected -- --due      that, and the reviews due (the Nightly; T16c)
//   npm run affected -- --full     every test file it reaches, the slow ones too
//   npm run affected -- --time     time every test file, alone, with the per-change
//                                  sweep slice, and write the slow ones to test/slow.json
//   npm run affected -- --record <map.json> [--bisect]
//                                  run each chosen file alone, recording what it ran
//                                  and read into the test map (test-map.ts, T16); with
//                                  --bisect a file that broke names its commit (T16d)
//
// With the test map (branch test-map, test-map.ts and select.ts, T16b), a
// test runs when it ran a line the change makes different or read a file
// it changes, not whenever it imports a changed file; before a merge only
// a cheapest set of those that still runs every changed line (each file
// over a minute left to Check main unless the change edits it), and with
// --full all of them. `--list --why` says which lines put each file in;
// `--no-map` goes by imports, as below.
//
// Without the map, before a merge only the fast set runs (Ersagun 2026-11-03, T13): of the
// files a change reaches, those measured under SLOW_CAP seconds
// (test/slow.json), and any test file the change edits itself. The slow
// files it reaches run after the merge in Check main (`--full`) and in the
// nightly run (`--all`).
//
// A test file runs when it, or anything it imports (through any chain, in
// ters, compiler or invertible), changed. The examples are read at
// run time, which no import shows, so a changed example also runs the test
// files that name it or list the examples folder. The browser tests (the
// editor, shaders, sound, WGSL on a GPU) take about ten minutes, so they
// run only with --all, once a night, or with --browser, when anything they
// are made of changed (TESTING.md, T8). A change to a
// package's setup (package.json, the lockfile, tsconfig) runs everything,
// and prose and pictures run nothing.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { availableParallelism } from "node:os";
import { breakersOf, fetchMap, fullLimitFor, learnBreaker, limitFor, LONGEST_FULL_SECONDS, LONGEST_SECONDS, printMap, readMap, recordOne, shareMap, type TestMap } from "./test-map.ts";
import { changeFrom, cover, haveCommit, reached, reachedTests, type Change } from "./select.ts";
import { intervalDays, isDue, streakAfter } from "./schedule.ts";
import { bisect } from "./bisect.ts";

const top = resolve(import.meta.dirname, "../..");
const git = (...args: string[]) => execFileSync("git", args, { cwd: top, encoding: "utf8" }).trim();
const argv = process.argv.slice(2);
const all = argv.includes("--all");
// The nightly run in parallel jobs (I208): `--all --shard 2/4` runs the
// second of four shares of the test files, balanced by how long each took
// with every sweep in full (nightly-times.json), and no browser test;
// `--all --browser-only` runs only the browser tests.
// Check main (T15) shares out the files a merge reaches the same way:
// `<base> HEAD --full --shard 2/6`. Shares run one after another on one
// machine use one test map (test-map.ts shareMap).
const shardArg = argv.find((a) => a.startsWith("--shard="))?.slice(8) ?? (argv.includes("--shard") ? argv[argv.indexOf("--shard") + 1] : undefined);
const shard = shardArg ? shardArg.split("/").map(Number) as [number, number] : null;
const browserOnly = argv.includes("--browser-only");
const listOnly = argv.includes("--list");
const browser = all || argv.includes("--browser");
const timing = argv.includes("--time");
// After a merge (T16c): each test against its own last run in the map, not
// against a base: it runs when a line it ran or a file it read changed
// since, or when it failed then. `--due` (the Nightly) also runs the tests
// whose review is due (schedule.ts) and every test the map hasn't got.
const sinceMap = argv.includes("--since-map"), due = argv.includes("--due");
const full = all || timing || sinceMap || due || argv.includes("--full");
const recordTo = argv.includes("--record") ? argv[argv.indexOf("--record") + 1] : undefined;
const [base = "origin/main", head] = argv.filter((a, i) => !a.startsWith("--") && a !== shardArg && argv[i - 1] !== "--record" && argv[i - 1] !== "--map");

const PACKAGES = ["ters", "compiler", "invertible"];
// The editor has no tests or packages of its own, but its imports count.
const sources = git("ls-files", "--", ...[...PACKAGES, "editor"].flatMap((p) => [`${p}/**.ts`, `${p}/**.js`])).split("\n").filter(Boolean);

// What each file imports, by path from the repository's top.
const imports = new Map<string, string[]>();
for (const f of sources) {
  const text = readFileSync(join(top, f), "utf8");
  const out: string[] = [];
  for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm)) {
    if (!m[1].startsWith(".")) continue;
    const to = relative(top, resolve(top, dirname(f), m[1]));
    if (existsSync(join(top, to))) out.push(to);
  }
  imports.set(f, out);
}
const closure = (roots: string[]) => {
  const seen = new Set(roots);
  const todo = [...roots];
  while (todo.length) for (const d of imports.get(todo.pop()!) ?? []) if (!seen.has(d)) { seen.add(d); todo.push(d); }
  return seen;
};

const changed = all ? [] : [...new Set([
  ...git("diff", "--name-only", `${base}...${head ?? "HEAD"}`).split("\n"),
  // Uncommitted work counts too, unless a commit to stop at is given.
  ...(head ? [] : git("diff", "--name-only", "HEAD").split("\n")),
  ...(head ? [] : git("ls-files", "--others", "--exclude-standard").split("\n")),
].filter(Boolean))];
const code = changed.filter((f) => !/\.(md|png|jpg|gif)$/.test(f));
const setup = code.some((f) => /(^|\/)(package(-lock)?\.json|tsconfig\.json)$/.test(f));
const examples = new Set(code.flatMap((f) => f.match(/^ters\/examples\/([^/]+)\//)?.[1] ?? []));

const tests = sources.filter((f) => /\.test\.(ts|js)$/.test(f));
// A test that bundles the editor reaches what the editor imports, and its
// page, though it imports neither.
const editorPage = ["editor/main.ts", "editor/page.html"];
const bundles: Record<string, string[]> = { "ters/test/draws.test.ts": [...editorPage, "editor/smoke-saved.json"], "ters/test/draws-2.test.ts": editorPage, "ters/test/editing.test.ts": editorPage, "ters/test/editing-2.test.ts": editorPage, "ters/test/editing-3.test.ts": editorPage, "ters/test/editor-no-node.test.ts": ["editor/main.ts", "editor/runWorker.ts"] };
// By imports and the data a test names: the rule when there is no test
// map, and for the tests the map hasn't recorded or can't see into.
const byImports = (t: string) => {
  const reach = closure([t, ...(bundles[t] ?? [])]);
  if (code.some((f) => reach.has(f))) return true;
  // Data the tests read at run time: the library and the examples.
  const text = [...reach].map((f) => readFileSync(join(top, f), "utf8")).join("\n");
  if (code.some((f) => f.startsWith("ters/library/")) && /library|prelude/.test(text)) return true;
  if (!examples.size) return false;
  if (/readdirSync\([^)]*examples/.test(text)) return true;
  return [...examples].some((e) => new RegExp(`["'/]${e}["'/]`).test(text));
};

// The test map (T16b): what each test ran and read, recorded by Check main
// and the Nightly on the branch test-map. Fetched each time (kept in .lab/
// for when there is no network); `--no-map` goes by imports alone.
// `--map <file>` reads a map from a file instead (a map recorded locally
// with --record).
const mapFile = argv.includes("--map") ? argv[argv.indexOf("--map") + 1] : undefined;
function loadMap(): TestMap | undefined {
  if (mapFile) { const m = readMap(mapFile); return Object.keys(m.tests).length ? m : undefined; }
  let map: TestMap;
  if (shard && !sinceMap && !due) {
    const hash = createHash("sha256").update(git("rev-parse", `${head ?? "HEAD"}^{tree}`));
    // What isn't committed: files changed or new, by what they hold.
    if (!head) for (const f of git("ls-files", "-m", "-o", "--exclude-standard").split("\n").filter(Boolean)) hash.update(f).update(existsSync(join(top, f)) ? readFileSync(join(top, f)) : "gone");
    const got = shareMap(top, { base: git("merge-base", base, head ?? "HEAD"), of: shard[1], changes: hash.digest("hex") });
    if (got.moved) console.log("the work has changed since the last share ran, so a file may be in neither: run every share again");
    map = got.map;
  } else map = fetchMap(top);
  return Object.keys(map.tests).length ? map : undefined;
}
const map = all || setup || timing || argv.includes("--no-map") ? undefined : loadMap();

// A test's seconds, run alone: from the map, else the nightly's times.
const timesPath = join(top, "ters/test/nightly-times.json");
const times: Record<string, number> = existsSync(timesPath) ? (JSON.parse(readFileSync(timesPath, "utf8")) as { files: Record<string, number> }).files : {};
const secondsOf = (t: string) => map?.tests[t]?.seconds ?? times[t] ?? 10;

// Before a merge, a test over this many seconds stays out of the cover
// unless the change edits it: what only it runs is left to Check main.
const LONG = 60;
// The tests that broke main on 2026-11-27 run before every merge of code,
// however long they take and whatever the map says they reach (Ersagun
// 2026-11-27): choices.test (6 minutes) read examples' choices that a
// change to how pools and lists are held moved, module-decisions.test a
// count of calls, map-tree.test the prelude's trees, kept-items.test the
// greenhouse's keeps, the mnist tests the native products.
const BREAKERS = ["ters/test/choices.test.ts", "compiler/test/kept-items.test.ts", "ters/test/module-decisions.test.ts", "ters/test/map-tree.test.ts", "compiler/test/mnist.test.ts", "ters/test/mnist-page.test.ts"];
// And the breakers the map learned (REVIEW-2026-11-29 §1): each test file
// Check main's bisect found broken by a commit that changed one of these
// files runs before the merge too.
const breakers = code.length ? [...new Set([...BREAKERS, ...breakersOf(map, code)])].filter((t) => tests.includes(t)) : [];
// Before a merge, seconds of wall time for the tests a change reaches
// beyond the cover, at as many files at once as there are cores.
const BUDGET = 600;
let chosen: string[];
let deferred: string[] = [];
let reasons = new Map<string, string[]>();
if (all || setup || timing) chosen = tests;
else if (map && (sinceMap || due)) {
  const now = new Date();
  const changes = new Map<string, Change | undefined>();
  const why = new Map<string, string[]>();
  for (const t of tests) {
    const e = map.tests[t];
    if (!e) { if (due || byImports(t)) why.set(t, ["not in the map"]); continue; }
    if (!e.passed) { why.set(t, ["failed when it last ran"]); continue; }
    if (!changes.has(e.at)) changes.set(e.at, haveCommit(top, e.at) ? changeFrom(top, e.at, head ?? "HEAD") : undefined);
    const ch = changes.get(e.at);
    if (!ch) { why.set(t, ["its last run's commit is gone"]); continue; }
    const units = reached(e, ch);
    if (t in bundles) {
      const inBundle = closure([t, ...bundles[t]]);
      units.push(...[...ch.lines.keys()].filter((p) => inBundle.has(p)), ...[...ch.data.keys()].filter((p) => bundles[t].includes(p) || p.startsWith("editor/")));
    }
    if (units.length) why.set(t, units);
    else if (due && isDue(e, now)) why.set(t, [`review: ${intervalDays(e.streak ?? 0)} days since it last ran`]);
  }
  chosen = [...why.keys()].sort();
  reasons = why;
}
else if (!map) chosen = [...new Set([...tests.filter(byImports), ...(full ? [] : breakers)])].sort();
else {
  const from = git("merge-base", base, head ?? "HEAD");
  const change = changeFrom(top, from, head);
  const reach = reachedTests(top, map, change, tests);
  // The editor's tests run the editor bundled, which coverage doesn't map
  // back to its sources: by imports, every changed line of what they
  // bundle counts as run.
  for (const t of Object.keys(bundles)) {
    if (!tests.includes(t) || !byImports(t)) continue;
    const inBundle = closure([t, ...bundles[t]]);
    const units = [...change.lines].filter(([p]) => inBundle.has(p)).flatMap(([p, ls]) => (ls === "all" ? [`${p}:*`] : [...ls].map((l) => `${p}:${l}`)));
    reach.set(t, [...new Set([...(reach.get(t) ?? []), ...units, ...[...change.data.keys()].filter((p) => bundles[t].includes(p) || p.startsWith("editor/"))])]);
  }
  reasons = reach;
  // Tests the map has no entry for (new ones), and test files the change
  // edits, run as they always did.
  const unmapped = tests.filter((t) => !map.tests[t] && !code.includes(t) && byImports(t));
  const own = tests.filter((t) => code.includes(t));
  const exact = [...new Set([...reach.keys(), ...own, ...unmapped])].sort();
  if (full) chosen = exact;
  else {
    const candidates = new Map([...reach].filter(([t]) => secondsOf(t) <= LONG || own.includes(t)));
    // Tests the map hasn't recorded yet (new, or the map still filling):
    // before a merge only those named for a changed file (checks.ts ->
    // checks.test.ts, checks-*.test.ts), quickest first, up to two minutes
    // in all; the rest run after the merge in Check main, which records
    // them. By imports they were most of the suite for any core change.
    // A reached test named for a changed file runs too, though others run
    // its lines: it is the one written for that file's own uses (#3503's
    // map-tree.ts changed lines library-built ran, and map-tree.test,
    // calling the trees with the prelude's exports only, went red on main).
    const stems = new Set(code.filter((f) => /\.(ts|js)$/.test(f) && !/\.test\./.test(f)).map((f) => f.split("/").pop()!.replace(/\.(ts|js)$/, "")));
    const named = [...new Set([...unmapped, ...reach.keys()])].filter((t) => { const n = t.split("/").pop()!.replace(/\.test\.(ts|js)$/, ""); return [...stems].some((s) => n === s || n.startsWith(s + "-")); }).sort((a, b) => secondsOf(a) - secondsOf(b));
    const sample: string[] = [];
    let budget = 120;
    for (const t of named) if (secondsOf(t) <= budget) { sample.push(t); budget -= secondsOf(t); }
    // Then every other test it reaches, by a line it ran or a file it
    // read (Ersagun 2026-11-27, after main was red 7.5 of 14 hours from
    // tests the cover had left out: kept-items ran G25a's changed lines as
    // pool-shapes.test did, and only it read the lamps' keep). Quickest
    // first while the whole run fits in ten minutes on this machine's
    // cores; the ones left run after the merge, in Check main.
    const first = [...new Set([...cover(candidates, secondsOf), ...own, ...sample, ...breakers])];
    let room = BUDGET * availableParallelism() - first.reduce((n, t) => n + secondsOf(t), 0);
    const more = [...candidates.keys()].filter((t) => !first.includes(t)).sort((a, b) => secondsOf(a) - secondsOf(b) || a.localeCompare(b));
    for (const t of more) { if (secondsOf(t) > room) break; first.push(t); room -= secondsOf(t); }
    chosen = first.sort();
    deferred = exact.filter((t) => !chosen.includes(t));
  }
}

// The browser tests: the pages are built from editor/build.ts and what it
// imports, plus the editor's own html and css, the examples, the library
// and the styles.
const pageInputs = closure(["editor/build.ts", "editor/smoke.ts", "editor/shaders-smoke.ts", "editor/apps-smoke.ts"]);
const page = all || setup || code.some((f) => pageInputs.has(f) || /^(editor\/|ters\/(examples|library|styles)\/)/.test(f));
const gpu = all || setup || code.some((f) => closure(["compiler/gpu.ts"]).has(f));
// A page with sound (AUDIO.md): what builds it and what it runs on, and the pedal.
const soundInputs = closure(["ters/test/sound-browser.ts", "ters/cli/web.ts", "compiler/src/core-sound.ts", "compiler/src/core-page.ts"]);
const sound = all || setup || code.some((f) => soundInputs.has(f) || f.startsWith("ters/examples/pedal/"));
// Frames on WebGPU (FRAMES.md): what draws them, on the GPU and the CPU.
const framesInputs = closure(["ters/test/frames-browser.ts"]);
const frames = all || setup || code.some((f) => framesInputs.has(f));

// The slow files (T13): left for Check main and the nightly run, unless
// the change edits the test file itself.
const SLOW_CAP = 5;
const slowPath = join(top, "ters/test/slow.json");
const slow: Record<string, number> = existsSync(slowPath) ? (JSON.parse(readFileSync(slowPath, "utf8")) as { files: Record<string, number> }).files : {};
const left = full || map ? [] : chosen.filter((t) => t in slow && !code.includes(t) && !breakers.includes(t));
let fast = chosen.filter((t) => !left.includes(t));
if (browserOnly) fast = [];
if (shard) {
  // Longest first, each to the share with the least so far. Seconds as the
  // map has them, else the nightly's: a file missing from nightly-times.json
  // counted 10 s, so one share of Check main took 3700 s of files against
  // 1700 s in another, and choices.test and draws.test ran past their limit.
  const [i, n] = shard;
  const load = Array<number>(n).fill(0), mine = new Set<string>();
  for (const t of [...fast].sort((a, b) => secondsOf(b) - secondsOf(a) || a.localeCompare(b))) {
    const k = load.indexOf(Math.min(...load));
    load[k] += secondsOf(t);
    if (k === i - 1) mine.add(t);
  }
  fast = fast.filter((t) => mine.has(t));
}

if (timing) {
  // Each file alone, as many at once as there are cores; the wall time of
  // each is what a change waits for it.
  const times: Record<string, number> = {};
  const todo = [...chosen];
  let failedFiles = 0;
  const one = (): Promise<void> => {
    const t = todo.shift();
    if (!t) return Promise.resolve();
    const p = PACKAGES.find((q) => t.startsWith(q + "/"))!;
    const start = Date.now();
    return new Promise<void>((done) => {
      const c = spawn("node", ["--test", "--test-reporter=dot", relative(p, t)], { cwd: join(top, p), stdio: "ignore", env: process.env });
      c.on("close", (status) => {
        times[t] = Math.round((Date.now() - start) / 100) / 10;
        if (status !== 0) { failedFiles++; console.log(`  failed: ${t}`); }
        console.log(`  ${times[t]} s  ${t}`);
        done();
      });
    }).then(one);
  };
  await Promise.all(Array.from({ length: availableParallelism() }, one));
  const files = Object.fromEntries(Object.entries(times).filter(([, s]) => s >= SLOW_CAP).sort((a, b) => b[1] - a[1]));
  const kept = Object.fromEntries(Object.entries(slow).filter(([f]) => !(f in times) && tests.includes(f)));
  writeFileSync(slowPath, JSON.stringify({ cap: SLOW_CAP, measured: new Date().toISOString().slice(0, 10), files: { ...kept, ...files } }, null, 1) + "\n");
  console.log(`${Object.keys(files).length} of ${chosen.length} files take ${SLOW_CAP} s or more: written to test/slow.json`);
  process.exit(failedFiles ? 1 : 0);
}

if (recordTo) {
  // Each file alone, as many at once as there are cores, with coverage on
  // (test-map.ts); the entries go into the map at recordTo, beside the
  // ones already there. A failure prints what the file printed.
  const env = all || due ? { ...process.env, SWEEP: "all" } : process.env;
  const at = git("rev-parse", "HEAD");
  const parts = readMap(recordTo);
  // The last runs, to carry each test's streak on (schedule.ts).
  const before = map ?? loadMap();
  // Longest first (as the shares are dealt): in the order chosen, a share
  // of Check main started its 626 s file a third of the way in and ran
  // past the 20-minute job limit with four of its files still waiting;
  // longest first, the same files on four at a time fit in 1,006 s of
  // its 1,320 s (run 51978029901, 2026-12-26).
  const todo = [...fast].sort((a, b) => secondsOf(b) - secondsOf(a) || a.localeCompare(b));
  let failedFiles = 0;
  console.log(`recording ${todo.length} test files into ${recordTo}`);
  const one = async (): Promise<void> => {
    const t = todo.shift();
    if (!t) return;
    const prev = before?.tests[t];
    // Under a full sweep, from the file's last full run (the nightly-times'
    // before one), not its last run's slice.
    const full = env.SWEEP === "all", lastFull = prev?.full ?? times[t];
    const limit = full ? fullLimitFor(lastFull) : limitFor(prev?.seconds);
    const { entry, output } = await recordOne(top, t, at, env, !(t in bundles), limit);
    if (entry.full === undefined && prev?.full !== undefined) entry.full = prev.full;
    const edited = !!prev && prev.at !== at && (!haveCommit(top, prev.at) || git("diff", "--name-only", prev.at, at, "--", t) !== "");
    entry.streak = streakAfter(prev, entry.passed, edited);
    parts.tests[t] = entry;
    console.log(`  ${entry.passed ? "ok" : "FAILED"}  ${entry.seconds} s  ${t}`);
    // Past half of the most it may ever take (REVIEW-2026-11-29 §1:
    // rain.test passed at 631 of 720 s, then a row added ten seconds and it
    // was stopped): said in the run's summary while there is room to act.
    const most = full ? LONGEST_FULL_SECONDS : LONGEST_SECONDS;
    if (entry.passed && entry.seconds > most / 2) {
      const line = `${t} took ${entry.seconds} s, past half of the ${most} s a file may take: make it faster before it is stopped`;
      console.log(`  near its limit: ${line}`);
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${line}\n`);
    }
    if (!entry.passed) { failedFiles++; console.log(output.split("\n").map((l) => `    ${l}`).join("\n")); }
    return one();
  };
  await Promise.all(Array.from({ length: availableParallelism() }, one));
  // A file that fails where it passed when it last ran finds the commit
  // that broke it (T16d, bisect.ts), up to three a run; said in the log and
  // the run's summary. Files over two minutes are left out: halving over a
  // day of merges takes four or five runs, within the job's time.
  if (argv.includes("--bisect")) {
    const broke = fast.filter((t) => !parts.tests[t]?.passed && before?.tests[t]?.passed && before.tests[t].at !== at && before.tests[t].seconds <= 120).slice(0, 3);
    for (const t of broke) {
      const prev = before!.tests[t];
      console.log(`finding what broke ${t} since ${prev.at.slice(0, 10)} …`);
      const c = haveCommit(top, prev.at) ? bisect(t, prev.at, at, Math.max(60, 3 * prev.seconds)) : undefined;
      const line = c ? `${t} first fails at ${c.commit.slice(0, 10)}: ${c.subject} (${c.steps} runs)` : `${t}: no one commit to blame since ${prev.at.slice(0, 10)} (it may be flaky)`;
      console.log(line);
      // The map learns it: the code files that commit changed get t as a
      // breaker, run before every later merge that changes them.
      if (c) learnBreaker(parts, t, git("diff-tree", "--no-commit-id", "--name-only", "-r", c.commit).split("\n").filter(Boolean));
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${line}\n`);
    }
  }
  writeFileSync(recordTo, printMap(parts));
  console.log(`${fast.length - failedFiles} of ${fast.length} passed`);
  process.exit(failedFiles ? 1 : 0);
}

const runs: { what: string; cwd: string; cmd: string[] }[] = [];
for (const p of PACKAGES) {
  const mine = fast.filter((t) => t.startsWith(p + "/")).map((t) => relative(p, t));
  // Node runs (cores - 1) files at a time, one on a two-core runner.
  // As many test files at once as the machine has cores (it was 2, half
  // of a 4-core container's).
  if (mine.length) runs.push({ what: `${p}: ${mine.length} of ${tests.filter((t) => t.startsWith(p + "/")).length} test files`, cwd: p, cmd: ["node", "--test", `--test-concurrency=${availableParallelism()}`, "--test-reporter=dot", ...mine] });
}
if (page && browser && !shard) {
  runs.push({ what: "build the pages", cwd: "ters", cmd: ["node", "../editor/build.ts"] });
  runs.push({ what: "the editor in a browser", cwd: "ters", cmd: ["node", "../editor/smoke.ts"] });
  runs.push({ what: "shaders in a browser", cwd: "ters", cmd: ["node", "../editor/shaders-smoke.ts"] });
  runs.push({ what: "the app pages in a browser", cwd: "ters", cmd: ["node", "../editor/apps-smoke.ts"] });
  runs.push({ what: "the editor's thread kept free", cwd: "ters", cmd: ["node", "../editor/thread-probe.ts"] });
}
if (gpu && browser && !shard) runs.push({ what: "WGSL on a GPU", cwd: "compiler", cmd: ["node", "gpu.ts"] });
if (sound && browser && !shard) runs.push({ what: "sound in a browser", cwd: "ters", cmd: ["node", "test/sound-browser.ts"] });
if (frames && browser && !shard) runs.push({ what: "frames on WebGPU", cwd: "ters", cmd: ["node", "test/frames-browser.ts"] });

console.log(all ? `everything, every sweep in full${shard ? `: share ${shard[0]} of ${shard[1]}` : browserOnly ? ": the browser tests" : ""}` : `${changed.length} files changed since ${base}${setup ? ", a package's setup among them: everything" : ""}${shard ? `: share ${shard[0]} of ${shard[1]}` : ""}`);
for (const r of runs) console.log(`  ${r.what}`);
if (!browser && (page || gpu || sound)) console.log("  (the browser tests it reaches run tonight, or now with --browser)");
if (left.length) console.log(`  (${left.length} slow file${left.length === 1 ? "" : "s"} it reaches run after the merge, in Check main, or now with --full)`);
if (map && !all && !setup) console.log(`  by the test map: ${chosen.length} file${chosen.length === 1 ? "" : "s"} run${chosen.length === 1 ? "s" : ""} every changed line${breakers.length ? ", main's breakers," : ""} and what else fits${deferred.length ? `; ${deferred.length} more it reaches (by the map, or by imports for tests not recorded yet) run after the merge, in Check main, or now with --full` : ""}`);
if (listOnly && argv.includes("--why")) for (const t of chosen) console.log(`    ${t} (${secondsOf(t)} s): ${(reasons.get(t) ?? ["new or edited"]).slice(0, 4).join(", ")}${(reasons.get(t)?.length ?? 0) > 4 ? ", …" : ""}`);
if (!runs.length) console.log("  nothing to test");
if (listOnly) process.exit(0);

const env = all || due ? { ...process.env, SWEEP: "all" } : process.env;
let failed = 0;
for (const r of runs) {
  console.log(`\n== ${r.what}`);
  const res = spawnSync(r.cmd[0], r.cmd.slice(1), { cwd: join(top, r.cwd), stdio: "inherit", env });
  if (res.status !== 0) { failed++; console.log(`== failed: ${r.what}`); }
}
process.exit(failed ? 1 : 0);
