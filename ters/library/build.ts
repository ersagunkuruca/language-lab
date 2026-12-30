// Publishes the prelude (src/lang/prelude-source.ts) to library/prelude.json,
// the vectors module (src/lang/vectors-source.ts) to library/vectors.json
// and the html module (src/lang/html-source.ts) to library/html.json,
// checks it, then moves every example onto it: an example's own copy of a
// prelude definition hashes the same as the published one, so it's replaced
// by a reference to it (adopt). Running this again changes nothing.
//   node library/build.ts
//   node library/build.ts --check   writes nothing; fails if a module
//                                   built now differs from the one kept

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { merge } from "../src/model.ts";
import { prelude } from "../src/prelude.ts";
import { std } from "../src/lang/std.ts";
import { addVersions } from "../src/lang/modules.ts";
import { PRELUDE_DEFS } from "../src/lang/prelude-ids.ts";
import { staleIds } from "./known-ids.ts";
import { buildModules } from "./modules.ts";
import { parseSaved, printSaved } from "../src/saved.ts";

const here = import.meta.dirname;
// --check: build the modules, write nothing, and say which kept file a
// rebuild would change (I244): a source changed without a rebuild (#2548's
// first-arms.ts changed cases.json's ids). test/library-built.test.ts
// asks the same.
const check = process.argv.includes("--check");
const differs: string[] = [];
const save = (path: string, value: unknown) => {
  const text = printSaved(value);
  if (!check) writeFileSync(path, text);
  else if (!existsSync(path) || readFileSync(path, "utf8") !== text) differs.push(basename(path));
};

// The published definitions before this build, by name: an example that
// refers to one whose content changed is moved onto the new one below.
const before = (file: string): Record<string, string> => {
  if (!existsSync(join(here, file))) return {};
  const old = JSON.parse(readFileSync(join(here, file), "utf8")) as { code: { defs: string[] }; names: Record<string, string> };
  return Object.fromEntries(old.code.defs.map((d) => [old.names[d] ?? d, d]));
};
const oldIds = { ...before("prelude.json"), ...before("vectors.json"), ...before("html.json"), ...before("steady.json"), ...before("cases.json"), ...before("numbers.json"), ...before("signals.json"), ...before("tunings.json"), ...before("sounds.json"), ...before("spaces.json") };

const built = buildModules();
const [m, v, h, st, cs, nu, sg, tu, so, sp] = ["prelude", "vectors", "html", "steady", "cases", "numbers", "signals", "tunings", "sounds", "spaces"].map((k) => built.find((b) => b.name === k)!.module);
for (const b of built) {
  save(join(here, `${b.name}.json`), b.module);
  console.log(b.line);
}
// The ids the passes know definitions by (I2035): said here, as a pass whose
// id is old only stops applying.
const stale = staleIds(PRELUDE_DEFS, built.filter((b) => ["prelude", "numbers", "trees"].includes(b.name)).map((b) => b.module));
if (stale.length) {
  console.error(`library: ters/src/lang/prelude-ids.ts knows ids the library no longer has. Write the new ones there:\n  ${stale.join("\n  ")}`);
  process.exitCode = 1;
}
if (check) {
  if (differs.length) {
    console.error(`library: a rebuild changes ${differs.join(", ")}: run node library/build.ts and commit what it writes`);
    process.exit(1);
  }
  console.log("library: the kept modules are what the sources build");
  process.exit();
}

// Definitions whose content changed: old id to new, by name. The saved
// programs in this repository are moved onto the new ids below; nothing
// reads an old id after (L184's moved.json was retired 2026-11-24).
const newIds: Record<string, string> = {};
for (const mod of [m, v, h, st, cs, nu, sg, tu, so, sp]) for (const d of mod.code.defs) newIds[mod.names[d] ?? d] = d;
// One still built is kept: two may share a name (as float64 is Rational's,
// Fixed's and Float32's), and a new one of that name moves nothing.
const still = new Set([m, v, h, st, cs, nu, sg, tu, so, sp].flatMap((mod) => mod.code.defs));
const moved = Object.entries(oldIds).flatMap(([name, old]) => (newIds[name] && newIds[name] !== old && !still.has(old) ? [[old, newIds[name]] as const] : []));
// Every version each std definition has had (SHARING.md §3, L109): a
// change to a declaration adds one and keeps the old.
const versionsPath = join(here, "std-versions.json");
const keptVersions = existsSync(versionsPath) ? JSON.parse(readFileSync(versionsPath, "utf8")) : {};
save(versionsPath, addVersions(keptVersions, merge(prelude, std), std.defs));

// Examples, with the library just written.
const { adoptLibrary } = await import("../src/lang/library.ts");
// The examples, and the bigger programs the compiler's gaps rounds wrote
// (compiler/gaps/board, machine), which are saved programs too.
const examples = join(here, "../examples"), gaps = join(here, "../../compiler/gaps");
const programs = [examples, gaps].flatMap((root) => (existsSync(root) ? readdirSync(root).map((dir) => [dir, join(root, dir)] as const) : []));
for (const [dir, d] of programs) {
  if (!existsSync(join(d, "code.json")) || !existsSync(join(d, "names.default.json"))) continue;
  // Refer to the library's current definitions.
  for (const f of ["code.json", "names.default.json", "comments.json"]) {
    if (!existsSync(join(d, f))) continue;
    const text = readFileSync(join(d, f), "utf8");
    const out = moved.reduce((t, [a, b]) => t.split(`"${a}"`).join(`"${b}"`), text);
    if (out !== text) { writeFileSync(join(d, f), out); console.log(`${dir}: ${f} now refers to the changed library definitions`); }
  }
  const read = (f: string) => (existsSync(join(d, f)) ? parseSaved(readFileSync(join(d, f), "utf8")) : {});
  const r = adoptLibrary(read("code.json"), read("names.default.json"), read("comments.json"));
  if (!r.adopted.length) continue;
  save(join(d, "code.json"), r.code);
  save(join(d, "names.default.json"), r.names);
  if (existsSync(join(d, "comments.json"))) save(join(d, "comments.json"), r.comments);
  console.log(`${dir}: now uses the prelude's ${r.adopted.length} definitions instead of its own copies`);
}
// The editor's saved files the tests open (test/corpus, gzipped) are saved
// programs too, moved onto the new ids the same way.
const corpus = join(here, "../test/corpus");
for (const f of existsSync(corpus) ? readdirSync(corpus).filter((f) => f.endsWith(".json.gz")) : []) {
  const text = gunzipSync(readFileSync(join(corpus, f))).toString("utf8");
  const out = moved.reduce((t, [a, b]) => t.split(`"${a}"`).join(`"${b}"`), text);
  if (out !== text) { writeFileSync(join(corpus, f), gzipSync(out)); console.log(`test/corpus/${f} now refers to the changed library definitions`); }
}
