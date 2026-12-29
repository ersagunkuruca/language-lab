// The library's check, kept on disk between processes (I193). Checking
// the library takes about 1.4 s and every process did it first: each
// `ters run`, `ters check`, the MCP and every test file. The first process
// to check it writes the result to .lab/ (git ignores it), and the others
// read it back: the library's skeleton, and its whole check when a node
// inside a definition is asked for (infer.ts libraryLater).
//
// A kept check is found by what it was of: the library's code, the
// options it was checked with, and the checker's own source (the files
// it imports), so a change to any of them makes a new one. Only a few are
// kept; the oldest go. LAB_NO_LIBRARY_STORE=1 turns it off.

import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { deserialize, serialize } from "node:v8";
import type { Code, Id } from "../model.ts";
import { nodeEntries, nodesUnder } from "../model.ts";
import { bundle, bundleHash, keptDir, root } from "../io.ts";
import { keepLibraryChecks, type Info, type LibraryCheck, type LibraryStore, type Options } from "./infer.ts";
import type { Closed, GroupStore } from "./check-cache.ts";
import { Subst } from "./types.ts";
import { LIBRARY } from "./library.ts";
import { filledLibrary } from "./ports.ts";
import { keepAcrossRuns, type Keeper } from "./kept.ts";

const DIR = keptDir;
// (Tests check with several options, so a few of each are kept.)
const KEEP = 12;

// A library check, and what kept.ts keeps (modules.ts's hashes), depend
// only on this file and what it imports, every one in turn (66 of src/'s
// 128 files, and invertible/'s): a change to the rest (a page's printer,
// the evaluator's tracer) keeps them (I193h). Found by reading the
// imports, a few ms.
const graphs = new Map<string, string>();
const checkerHash = () => graphHash(join(root, "src", "lang", "library-store.ts"));
export function graphHash(entry: string): string {
  // Bundled, the one file is every source (I272).
  if (bundle) return bundleHash();
  const had = graphs.get(entry);
  if (had) return had;
  // Its files, with their sizes and times, as the last run found them
  // (reading and hashing them all took 60 ms of each start): none changed
  // since, and the hash is the same.
  const known = join(DIR, `sources-${basename(entry)}.json`), stamp = (f: string) => { const s = statSync(f); return `${s.size} ${s.mtimeMs}`; };
  let out: string | undefined;
  try {
    const was = JSON.parse(readFileSync(known, "utf8")) as { entry: string; hash: string; files: [string, string][] };
    if (was.entry === entry && was.files.every(([f, at]) => stamp(f) === at)) out = was.hash;
  } catch { /* not kept yet, or a file is gone */ }
  if (!out) {
    // (Stamped before they are read: one written meanwhile is read again.)
    const h = createHash("sha1"), files: [string, string][] = [];
    for (const [f, { text, at }] of graphFiles(entry, stamp)) { h.update(f.slice(root.length)); h.update(text); files.push([f, at]); }
    out = h.digest("hex");
    try {
      mkdirSync(DIR, { recursive: true });
      const tmp = `${known}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ entry, hash: out, files }));
      renameSync(tmp, known);
    } catch { /* read again next time */ }
  }
  graphs.set(entry, out);
  return out;
}
// The files a kept check depends on: the entry and what it imports, in turn
// (test/library-store.test.ts holds them to esbuild's own import graph).
export const checkerFiles = () => [...graphFiles(join(root, "src", "lang", "library-store.ts")).keys()];
// Each with its text, and `stamp` of it before it was read.
function graphFiles(entry: string, stamp: (f: string) => string = () => ""): Map<string, { text: string; at: string }> {
  const seen = new Map<string, { text: string; at: string }>();
  const go = (f: string) => {
    if (seen.has(f)) return;
    const at = stamp(f), text = readFileSync(f, "utf8");
    seen.set(f, { text, at });
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*["'](\.[^"']+)["']/g)) {
      const t = resolve(dirname(f), m[1]);
      try { if (statSync(t).isFile()) go(t); } catch { /* not a file of ours */ }
    }
  };
  go(entry);
  return seen;
}

const codes = new WeakMap<Code, string>();
// The library, and the library filled, are made from its files and the
// checker's source alone: found by the files' names, sizes and times, not a
// hash of their 43k nodes written out (70 ms each start).
let files: string | undefined;
export const libraryFiles = () => {
  if (files) return files;
  if (bundle) return (files = bundleHash());
  const dir = join(root, "library"), h = createHash("sha1");
  for (const f of readdirSync(dir).sort()) { const s = statSync(join(dir, f)); h.update(`${f} ${s.size} ${s.mtimeMs}\n`); }
  return (files = h.digest("hex"));
};
const codeHash = (code: Code) => {
  if (code === LIBRARY.code) return `library ${libraryFiles()}`;
  if (code === filledLibrary()) return `filled library ${libraryFiles()}`;
  let k = codes.get(code);
  if (!k) { const h = createHash("sha1"); h.update(JSON.stringify(code.defs)); h.update(JSON.stringify(nodesUnder(code.nodes) ? Object.fromEntries(nodeEntries(code.nodes)) : code.nodes)); codes.set(code, (k = h.digest("hex"))); }
  return k;
};
const ids = (xs: Iterable<Id> | undefined) => (xs ? [...xs].sort() : null);
const keyOf = (lib: Code, opts: Options, pins: [Id, unknown][], kind: LibraryCheck) => {
  const h = createHash("sha1");
  h.update(checkerHash());
  h.update(codeHash(lib));
  h.update(JSON.stringify([ids(opts.hidden), ids(opts.insiders), ids(opts.library), pins]));
  return `${kind}-${h.digest("hex").slice(0, 20)}`;
};
const fileOf = (lib: Code, opts: Options, pins: [Id, unknown][], kind: LibraryCheck) => join(DIR, `library-${keyOf(lib, opts, pins, kind)}.v8`);

// Each definition group's check (check-cache.ts) kept on disk by its key's
// hash (I193i): a key names the layer it was checked over by that layer's
// keptAs, so it holds the checker's source and the library too. A few
// thousand are kept; the oldest go now and then.
const GROUPS = join(DIR, "groups"), KEEP_GROUPS = 8000;
const groupFile = (key: string) => join(GROUPS, `${createHash("sha1").update(key).digest("hex").slice(0, 24)}.v8`);
export const groupStore: GroupStore = {
  load(key) { try { return deserialize(readFileSync(groupFile(key))) as Closed; } catch { return undefined; } },
  save(key, c) {
    try {
      mkdirSync(GROUPS, { recursive: true });
      const file = groupFile(key), tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, serialize(c));
      renameSync(tmp, file);
      if (Math.random() < 0.01) {
        const kept = readdirSync(GROUPS);
        if (kept.length > KEEP_GROUPS) for (const { f } of kept.map((f) => ({ f, t: statSync(join(GROUPS, f)).mtimeMs })).sort((a, b) => b.t - a.t).slice(KEEP_GROUPS / 2)) rmSync(join(GROUPS, f), { force: true });
      }
    } catch { /* checked again next time */ }
  },
};

// The chooser's decisions (library-reps.ts, L280b) kept on disk by their
// key, which names the program but for its literals, and the chooser's
// source with what it imports: a decision of another chooser isn't read.
const DECIDED = join(DIR, "decided"), KEEP_DECIDED = 2000;
// A decision names the library's rows by their place: those too.
let chooser: string | undefined;
const chooserHash = () => chooser ??= createHash("sha1").update(graphHash(join(root, "src", "lang", "library-reps.ts"))).update(JSON.stringify(LIBRARY.reps.map((r) => [r.of, r.name, r.def]))).digest("hex");
const decidedFile = (key: string) => join(DECIDED, `${createHash("sha1").update(chooserHash()).update(key).digest("hex").slice(0, 24)}.json`);
export const decidedStore: { load(key: string): unknown; save(key: string, d: unknown): void } = {
  load(key) { try { return JSON.parse(readFileSync(decidedFile(key), "utf8")); } catch { return undefined; } },
  save(key, d) {
    try {
      mkdirSync(DECIDED, { recursive: true });
      const file = decidedFile(key), tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(d));
      renameSync(tmp, file);
      if (Math.random() < 0.02) {
        const kept = readdirSync(DECIDED);
        if (kept.length > KEEP_DECIDED) for (const { f } of kept.map((f) => ({ f, t: statSync(join(DECIDED, f)).mtimeMs })).sort((a, b) => b.t - a.t).slice(KEEP_DECIDED / 2)) rmSync(join(DECIDED, f), { force: true });
      }
    } catch { /* decided again next time */ }
  },
};

// A Subst's hooks are the check's own functions: a check over the library
// sets its own (infer.ts), so the library's are left out and the defaults
// stand in.
const HOOKS = ["plainArgs", "recordFields", "waits", "tupleOf", "trials"];


export const libraryStore: LibraryStore = {
  load(lib, opts, pins, kind) {
    let bytes: Buffer;
    try { bytes = readFileSync(fileOf(lib, opts, pins, kind)); } catch { return undefined; }
    try {
      const info = deserialize(bytes) as Info;
      info.subst = Object.assign(new Subst(), info.subst);
      info.options = opts;
      info.keptAs = keyOf(lib, opts, pins, kind);
      return info;
    } catch { return undefined; }
  },
  save(lib, opts, pins, info, kind) {
    try {
      const subst = Object.fromEntries(Object.entries(info.subst).filter(([k]) => !HOOKS.includes(k)));
      const bytes = serialize({ ...info, subst, options: undefined });
      mkdirSync(DIR, { recursive: true });
      const file = fileOf(lib, opts, pins, kind), tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, bytes);
      renameSync(tmp, file);
      info.keptAs = keyOf(lib, opts, pins, kind);
      keepOld(`library-${kind}-`);
    } catch { /* a check not kept is checked again next time */ }
  },
};

// The rest worked out from the library alone (kept.ts), each kept the
// same way, found by its name, the library's code and the checker's source.
const keepOld = (prefix: string) => {
  const kept = readdirSync(DIR).filter((f) => f.startsWith(prefix) && f.endsWith(".v8")).map((f) => ({ f, t: statSync(join(DIR, f)).mtimeMs })).sort((a, b) => b.t - a.t);
  for (const { f } of kept.slice(KEEP)) rmSync(join(DIR, f), { force: true });
};
export const keeper: Keeper = (name, of, make, source, also) => {
  const h = createHash("sha1");
  h.update(checkerHash());
  if (source) h.update(graphHash(fileURLToPath(source)));
  if (also) h.update(also);
  h.update(codeHash(of));
  const file = join(DIR, `${name}-${h.digest("hex").slice(0, 20)}.v8`);
  try { return deserialize(readFileSync(file)); } catch { /* not kept yet */ }
  const out = make();
  try {
    mkdirSync(DIR, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, serialize(out));
    renameSync(tmp, file);
    keepOld(`${name}-`);
  } catch { /* made again next time */ }
  return out;
};

if (!process.env.LAB_NO_LIBRARY_STORE) { keepLibraryChecks(libraryStore); keepAcrossRuns(keeper); }
