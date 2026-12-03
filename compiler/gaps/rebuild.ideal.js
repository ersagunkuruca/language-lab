#!/usr/bin/env node
// rebuild, written by hand: the JavaScript the compiler should aim to produce
// for compiler/gaps/rebuild (GAPS.md round 26). The same program, with the
// same output and exit codes:
// - the modules are put in an order where each comes after what it
//   imports, a layer at a time (Kahn, "Topological sorting of large
//   networks", CACM 5(11), 1962);
// - each module has three values: its interface (the public words of its
//   source), its object (its source with its imports' interfaces) and its
//   link (its object with its imports' links), hashed with Adler-32 (Mark
//   Adler, RFC 1950) over character codes;
// - the program keeps them as Cells formulas, which the runtime computes
//   again only when a cell they read has changed (Milo's Reactively). Here
//   a step's edits mark the sources they change, and one pass in the order
//   of building computes a value again only when something it reads has
//   changed, stopping where a value comes out the same: a build system's
//   early cutoff (Mokhov, Mitchell and Peyton Jones, "Build systems à la
//   carte", ICFP 2018).
//
// `io` is the world: readFile (which throws an Error when it can't), print
// and printError. A failure becomes the program's Abort.
//
// Run: node compiler/gaps/rebuild.ideal.js project.txt

import { fileURLToPath } from "node:url";

class Abort { constructor(why) { this.why = why; } }
const abort = (why) => { throw new Abort(why); };

// ---- Reading the project ----
const words = (line) => line.split(" ").filter((w) => w !== "");
const badLine = (n) => abort(`line ${n}: expected source, module, target, edit or build`);
function entryOf(ws, n) {
  const [w, ...rest] = ws;
  switch (w) {
    case "source":
      if (rest.length === 0) badLine(n);
      return { kind: "source", name: rest[0], words: rest.slice(1), line: n };
    case "module":
      if (rest.length < 2) badLine(n);
      return { kind: "module", m: { name: rest[0], source: rest[1], imports: rest.slice(2), line: n } };
    case "target":
      if (rest.length !== 1) badLine(n);
      return { kind: "target", name: rest[0], line: n };
    case "edit":
      if (rest.length === 0) badLine(n);
      return { kind: "edit", e: { source: rest[0], words: rest.slice(1), line: n } };
    case "build":
      if (rest.length !== 0) badLine(n);
      return { kind: "build", line: n };
    default:
      return badLine(n);
  }
}

function projectOf(text) {
  const es = [], lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const ws = words(lines[i]);
    if (ws.length === 0 || lines[i].startsWith("#")) continue;
    es.push(entryOf(ws, i + 1));
  }
  const srcs = es.filter((e) => e.kind === "source");
  const mods = es.filter((e) => e.kind === "module").map((e) => e.m);
  const ts = es.filter((e) => e.kind === "target");
  const srcNames = new Set(srcs.map((s) => s.name)), modNames = new Set(mods.map((m) => m.name));
  for (const s of srcs) {
    const f = srcs.find((o) => o.name === s.name);
    if (f.line !== s.line) abort(`line ${s.line}: source ${s.name} again (first on line ${f.line})`);
  }
  for (const m of mods) {
    const f = mods.find((o) => o.name === m.name);
    if (f.line !== m.line) abort(`line ${m.line}: module ${m.name} again (first on line ${f.line})`);
    if (!srcNames.has(m.source)) abort(`line ${m.line}: ${m.source} isn't a source`);
    for (const i of m.imports) if (!modNames.has(i)) abort(`line ${m.line}: ${i} isn't a module`);
  }
  for (const t of ts) {
    const f = ts.find((o) => o.name === t.name);
    if (f.line !== t.line) abort(`line ${t.line}: target ${t.name} again (first on line ${f.line})`);
    if (!modNames.has(t.name)) abort(`line ${t.line}: ${t.name} isn't a module`);
  }
  const steps = [];
  let pending = [];
  for (const e of es) {
    if (e.kind === "edit") pending.push(e.e);
    else if (e.kind === "build") { steps.push({ changes: pending, line: e.line }); pending = []; }
  }
  if (pending.length) abort(`line ${pending[0].line}: an edit after the last build`);
  for (const st of steps) for (const e of st.changes) if (!srcNames.has(e.source)) abort(`line ${e.line}: ${e.source} isn't a source`);
  if (mods.length === 0) abort("the project has no modules");
  if (ts.length === 0) abort("the project has no targets");
  // Kahn's order, a layer at a time, in the order the modules are written.
  const placed = new Set(), order = [];
  let left = mods;
  while (left.length) {
    const now = left.filter((m) => m.imports.every((i) => placed.has(i)));
    if (now.length === 0) abort("modules import each other: " + left.map((m) => m.name).join(", "));
    left = left.filter((m) => !m.imports.every((i) => placed.has(i)));
    for (const m of now) { placed.add(m.name); order.push(m); }
  }
  return { sources: srcs.map((s) => [s.name, s.words]), modules: order, targets: ts.map((t) => t.name), steps };
}

// ---- Hashing ----
let segmenter;
function codes(t) {
  // Codes of the text's characters (graphemes); one of more than one code
  // point has none, and counts as 0, as the program's `first(character
  // code(c), else 0)`.
  if (!/[^\x00-\x7f]/.test(t)) { const out = new Array(t.length); for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i); return out; }
  segmenter ??= new Intl.Segmenter("en", { granularity: "grapheme" });
  return [...segmenter.segment(t)].map(({ segment: s }) => ([...s].length === 1 ? s.codePointAt(0) : 0));
}
function adler(t) {
  let a = 1, b = 0;
  for (const c of codes(t)) { a = (a + c) % 65521; b = (b + a) % 65521; }
  return b * 65536 + a;
}
const hex = (n) => n.toString(16).padStart(8, "0");
const isPublic = (w) => { const c = [...w][0] ?? ""; return "A" <= c && c <= "Z"; };
const iface = (ws) => [...new Set(ws.filter(isPublic))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const objectHash = (ws, apis) => adler(ws.join(" ") + "|" + apis.map((a) => a.join(" ")).join(";"));
const linkHash = (obj, links) => adler(String(obj) + ":" + links.join(","));
const sameWords = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// ---- The report ----
function report(p, io) {
  const mods = p.modules, N = mods.length;
  io.print(`${p.sources.length} sources, ${N} modules, ${p.targets.length} targets, ${p.steps.length} steps`);
  io.print("order: " + mods.map((m) => m.name).join(", "));
  const index = new Map(mods.map((m, i) => [m.name, i]));
  const src = new Map(p.sources);
  const imps = mods.map((m) => m.imports.map((i) => index.get(i)));
  let apis = new Array(N), objs = new Array(N), links = new Array(N);
  for (let i = 0; i < N; i++) {
    const ws = src.get(mods[i].source);
    apis[i] = iface(ws);
    objs[i] = objectHash(ws, imps[i].map((j) => apis[j]));
    links[i] = linkHash(objs[i], imps[i].map((j) => links[j]));
  }
  io.print(`build 0: ${N} modules built`);
  const targets = () => "  " + p.targets.map((t) => `${t} ${hex(links[index.get(t)])}`).join(", ");
  io.print(targets());
  const listed = (ns) => (ns.length ? ns.join(", ") : "none");
  const apiC = new Uint8Array(N), objC = new Uint8Array(N), linkC = new Uint8Array(N);
  p.steps.forEach((st, k) => {
    const touched = new Set();
    for (const e of st.changes) {
      if (!sameWords(src.get(e.source), e.words)) touched.add(e.source);
      src.set(e.source, e.words);
    }
    apiC.fill(0); objC.fill(0); linkC.fill(0);
    for (let i = 0; i < N; i++) {
      const own = touched.has(mods[i].source);
      if (own) { const a = iface(src.get(mods[i].source)); if (!sameWords(a, apis[i])) { apis[i] = a; apiC[i] = 1; } }
      if (own || imps[i].some((j) => apiC[j])) {
        const o = objectHash(src.get(mods[i].source), imps[i].map((j) => apis[j]));
        if (o !== objs[i]) { objs[i] = o; objC[i] = 1; }
      }
      if (objC[i] || imps[i].some((j) => linkC[j])) {
        const l = linkHash(objs[i], imps[i].map((j) => links[j]));
        if (l !== links[i]) { links[i] = l; linkC[i] = 1; }
      }
    }
    const which = (c) => listed(mods.filter((_, i) => c[i]).map((m) => m.name));
    io.print(`step ${k + 1} (line ${st.line}): edited ${listed([...new Set(st.changes.map((e) => e.source))])}`);
    io.print("  interfaces changed: " + which(apiC));
    io.print("  objects changed: " + which(objC));
    io.print("  links changed: " + which(linkC));
    io.print(targets());
  });
  // The last build again from scratch.
  let same = true;
  const a2 = new Array(N), o2 = new Array(N), l2 = new Array(N);
  for (let i = 0; i < N; i++) {
    const ws = src.get(mods[i].source);
    a2[i] = iface(ws);
    o2[i] = objectHash(ws, imps[i].map((j) => a2[j]));
    l2[i] = linkHash(o2[i], imps[i].map((j) => l2[j]));
    same &&= sameWords(a2[i], apis[i]) && o2[i] === objs[i] && l2[i] === links[i];
  }
  io.print("the last build, checked from scratch: " + (same ? "the same" : "DIFFERENT"));
  io.print("credits: reading on demand after Reactively (Milo), Kahn (1962) for the order, Adler-32 (Mark Adler) for the hashes");
}

export function rebuild(args, io) {
  if (args.length !== 1) { io.printError("usage: rebuild project.txt"); return 2; }
  try {
    let text;
    try { text = io.readFile(args[0]); } catch (e) { throw new Abort(e.message); }
    report(projectOf(text), io);
    return 0;
  } catch (e) {
    if (!(e instanceof Abort)) throw e;
    io.printError("rebuild: " + e.why);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fs = await import("node:fs");
  const io = {
    readFile: (p) => {
      try { return fs.readFileSync(p, "utf8"); } catch (e) { throw e.code === "ENOENT" ? new Error(`no such file or folder: ${p}`) : e; }
    },
    print: (s) => console.log(s),
    printError: (s) => console.error(s),
  };
  process.exitCode = rebuild(process.argv.slice(2), io);
}
