#!/usr/bin/env node
// marks, written by hand: the JavaScript the compiler should aim to produce
// for compiler/gaps/marks (GAPS.md round 29). The same program, with the
// same output, warnings and exit codes:
// - a subset of Markdown read as CommonMark reads it (John MacFarlane, the
//   CommonMark spec, https://spec.commonmark.org): ATX headings, paragraphs,
//   bullet and ordered lists, block quotes, fenced code, thematic breaks,
//   and inlines for backslash escapes, code spans, strong and emphasis,
//   inline, full, collapsed and shortcut reference links, and footnotes
//   (as GitHub's Markdown has them). Simpler than the spec: no nesting of
//   blocks, the first closer wins for spans, and no lazy lines;
// - the program streams lines through a blocks stage to a render stage
//   with pipes (after Kammar, Lindley and Oury, "Handlers in action", ICFP
//   2013) and answers the renderer's lookups with handlers over State
//   (Plotkin and Pretnar, "Handlers of algebraic effects", ESOP 2009).
//   Here both are plain calls: each line goes to the blocks stage, and a
//   block, once finished, is rendered at once; the state is one object.
//
// `io` is the world: readFile (which throws an Error when it can't), print
// and printError.
//
// Run: node compiler/gaps/marks.ideal.js document.md

import { fileURLToPath } from "node:url";

const CREDITS = "<!-- credits: blocks and inlines after CommonMark (John MacFarlane), pipes after Kammar, Lindley and Oury (2013), state after Plotkin and Pretnar (2009) -->";

function esc(s) {
  let out = "", from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const r = c === 38 ? "&amp;" : c === 60 ? "&lt;" : c === 62 ? "&gt;" : c === 34 ? "&quot;" : null;
    if (r !== null) { out += s.slice(from, i) + r; from = i + 1; }
  }
  return from === 0 ? s : out + s.slice(from);
}

// What a render needs: the definitions, the state the handlers keep, and
// where its warnings say they are.
class Doc {
  constructor(defs) {
    this.defs = defs;
    this.used = 0; this.usedNames = new Set();
    this.cited = []; this.citedAt = new Map();
    this.slugs = new Set(); this.entries = [];
    this.warnings = [];
    this.at = "";
  }
  warn(w) { this.warnings.push(this.at + w); }
  linkTo(name) {
    const k = asciiLower(name);
    this.used++; this.usedNames.add(k);
    return this.defs.refs.get(k);
  }
  noteNumber(name) {
    const i = this.citedAt.get(name);
    if (i !== undefined) return i;
    if (!this.defs.notes.has(name)) return undefined;
    this.cited.push(name); this.citedAt.set(name, this.cited.length);
    return this.cited.length;
  }
  headingId(t, lv) {
    let base = "";
    for (const c of asciiLower(t)) {
      if ((c >= "a" && c <= "z") || (c >= "0" && c <= "9")) base += c;
      else if (c === " " || c === "-") base += "-";
    }
    if (base === "") base = "section";
    let id = base;
    for (let k = 2; this.slugs.has(id); k++) id = base + "-" + k;
    this.slugs.add(id);
    this.entries.push({ lv, id, title: esc(t.replace(/[*`[\]]/g, "")) });
    return id;
  }

  // A run of text as HTML: escapes, code spans, strong and emphasis, links
  // and footnote references.
  inline(s) {
    let out = "", i = 0;
    const n = s.length;
    while (i < n) {
      const c = s[i];
      if (c === "\\") {
        if (i + 1 >= n) { out += "\\"; i++; } else { out += esc(s[i + 1]); i += 2; }
      } else if (c === "`") {
        const j = s.indexOf("`", i + 1);
        if (j < 0) { out += "`"; i++; } else { out += "<code>" + esc(s.slice(i + 1, j)) + "</code>"; i = j + 1; }
      } else if (c === "*") {
        if (s[i + 1] === "*") {
          const j = s.indexOf("**", i + 2);
          if (j < 0) { out += "**"; i += 2; } else { out += "<strong>" + this.inline(s.slice(i + 2, j)) + "</strong>"; i = j + 2; }
        } else {
          const j = s.indexOf("*", i + 1);
          if (j < 0) { out += "*"; i++; } else { out += "<em>" + this.inline(s.slice(i + 1, j)) + "</em>"; i = j + 1; }
        }
      } else if (c === "[") {
        const j = s.indexOf("]", i + 1);
        if (j < 0) { out += "["; i++; continue; }
        const label = s.slice(i + 1, j);
        i = j + 1;
        if (label[0] === "^") {
          const name = label.slice(1), k = this.noteNumber(name);
          if (k === undefined) { this.warn("no footnote named " + name); out += "[^" + esc(name) + "]"; }
          else out += `<sup><a href="#fn-${k}">${k}</a></sup>`;
        } else if (s[i] === "(") {
          const e = s.indexOf(")", i + 1);
          if (e < 0) out += "[" + this.inline(label) + "]";
          else { out += this.anchor(s.slice(i + 1, e), label); i = e + 1; }
        } else if (s[i] === "[") {
          const e = s.indexOf("]", i + 1);
          if (e < 0) { out += "[" + this.inline(label) + "]"; continue; }
          const ref = s.slice(i + 1, e), name = ref === "" ? label : ref;
          i = e + 1;
          const url = this.linkTo(name);
          if (url === undefined) { this.warn("no link named " + name); out += "[" + this.inline(label) + "][" + esc(ref) + "]"; }
          else out += this.anchor(url, label);
        } else {
          const url = this.linkTo(label);
          out += url === undefined ? "[" + this.inline(label) + "]" : this.anchor(url, label);
        }
      } else {
        let j = i + 1;
        while (j < n && !"\\`*[".includes(s[j])) j++;
        out += esc(s.slice(i, j)); i = j;
      }
    }
    return out;
  }
  anchor(url, label) { return `<a href="${esc(url)}">${this.inline(label)}</a>`; }

  html(b) {
    this.at = `line ${b.line}: `;
    switch (b.kind) {
      case "heading": { const id = this.headingId(b.text, b.level); return `<h${b.level} id="${id}">${this.inline(b.text)}</h${b.level}>`; }
      case "para": return "<p>" + this.inline(b.text) + "</p>";
      case "ulist": return "<ul>\n" + this.items(b.items) + "\n</ul>";
      case "olist": return "<ol" + (b.start === 1 ? "" : ` start="${b.start}"`) + ">\n" + this.items(b.items) + "\n</ol>";
      case "quote": return "<blockquote><p>" + this.inline(b.text) + "</p></blockquote>";
      case "code": return "<pre><code>" + b.lines.map(esc).join("\n") + "</code></pre>";
      case "rule": return "<hr>";
    }
  }
  items(is) { return is.map((i) => "<li>" + this.inline(i) + "</li>").join("\n"); }
}

function asciiLower(s) { return s.replace(/[A-Z]+/g, (m) => m.toLowerCase()); }

// The block each kind of line opens, for the lines that go on one.
const OPENS = { ul: "ulist", ol: "olist", quote: "quote" };

const isDef = (t) => t[0] === "[" && t.indexOf("]: ") > 1;

// What a line is: [kind, level or number, rest].
function kindOf(t) {
  let blank = true;
  for (let i = 0; i < t.length; i++) if (t[i] !== " ") { blank = false; break; }
  if (blank) return ["blank"];
  if (t.startsWith("```")) return ["fence"];
  if (isDef(t)) return ["def"];
  if (t.startsWith("### ")) return ["head", 3, t.slice(4)];
  if (t.startsWith("## ")) return ["head", 2, t.slice(3)];
  if (t.startsWith("# ")) return ["head", 1, t.slice(2)];
  if (t === "---") return ["rule"];
  if (t.startsWith("> ")) return ["quote", 0, t.slice(2)];
  if (t === ">") return ["quote", 0, ""];
  if (t.startsWith("- ")) return ["ul", 0, t.slice(2)];
  const dot = t.indexOf(". ");
  if (dot > 0 && /^[0-9]+$/.test(t.slice(0, dot))) return ["ol", Number(t.slice(0, dot)), t.slice(dot + 2)];
  return ["text"];
}

function render(text, io) {
  const lines = text.split("\n");
  // The definitions, outside code blocks; a name defined again is warned of.
  const refs = new Map(), refLines = [], notes = new Map(), noteLines = [], warnings = [];
  let inCode = false;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i];
    if (t.startsWith("```")) { inCode = !inCode; continue; }
    if (inCode || !isDef(t)) continue;
    const pos = t.indexOf("]: "), name = t.slice(1, pos), target = t.slice(pos + 3);
    const [map, list, what, key] = name[0] === "^" ? [notes, noteLines, "footnote", name.slice(1)] : [refs, refLines, "link", asciiLower(name)];
    const first = list.find((p) => p[0] === key);
    if (first) warnings.push(`line ${i + 1}: ${what} ${key} is defined again (first on line ${first[1]})`);
    else { map.set(key, target); list.push([key, i + 1]); }
  }
  const doc = new Doc({ refs, notes });
  doc.warnings = warnings;

  // The blocks, each rendered as soon as it is finished.
  let open = null;
  const emit = (b) => io.print(doc.html(b));
  const flush = () => {
    if (open === null) return;
    const o = open; open = null;
    switch (o.kind) {
      case "para": emit({ kind: "para", text: o.acc.join(" "), line: o.line }); break;
      case "quote": emit({ kind: "quote", text: o.acc.join(" "), line: o.line }); break;
      case "ulist": emit({ kind: "ulist", items: o.acc, line: o.line }); break;
      case "olist": emit({ kind: "olist", items: o.acc, start: o.start, line: o.line }); break;
      case "code": doc.warnings.push(`line ${o.line}: a code block is not closed`); emit({ kind: "code", lines: o.acc, line: o.line }); break;
    }
  };
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i], num = i + 1;
    if (open !== null && open.kind === "code") {
      if (t.startsWith("```")) { const o = open; open = null; emit({ kind: "code", lines: o.acc, line: o.line }); }
      else open.acc.push(t);
      continue;
    }
    const k = kindOf(t);
    if (open !== null) {
      const goesOn = open.kind === "para" ? k[0] === "text" : open.kind === OPENS[k[0]];
      if (goesOn) { open.acc.push(open.kind === "para" ? t : k[2]); continue; }
      flush();
    }
    switch (k[0]) {
      case "fence": open = { kind: "code", acc: [], line: num }; break;
      case "head": emit({ kind: "heading", level: k[1], text: k[2], line: num }); break;
      case "rule": emit({ kind: "rule", line: num }); break;
      case "quote": case "ul": open = { kind: k[0] === "ul" ? "ulist" : "quote", acc: [k[2]], line: num }; break;
      case "ol": open = { kind: "olist", acc: [k[2]], start: k[1], line: num }; break;
      case "text": open = { kind: "para", acc: [t], line: num }; break;
    }
  }
  flush();

  // The footnotes cited so far, in order, then what was never used.
  const cited = doc.cited.slice();
  if (cited.length > 0) {
    io.print('<section class="footnotes">\n<ol>');
    cited.forEach((name, i) => {
      doc.at = `line ${noteLines.find((p) => p[0] === name)[1]}: `;
      io.print(`<li id="fn-${i + 1}">${doc.inline(notes.get(name))}</li>`);
    });
    io.print("</ol>\n</section>");
  }
  for (const [k, n] of refLines) if (!doc.usedNames.has(k)) doc.warnings.push(`line ${n}: link ${k} is never used`);
  for (const [k, n] of noteLines) if (!doc.citedAt.has(k)) doc.warnings.push(`line ${n}: footnote ${k} is never used`);

  // The contents, the warnings and a summary.
  if (doc.entries.length > 0) {
    io.print("<nav>");
    for (const e of doc.entries) io.print(`<a class="h${e.lv}" href="#${e.id}">${e.title}</a>`);
    io.print("</nav>");
  }
  for (const w of doc.warnings) io.printError("marks: " + w);
  io.print(`<!-- ${doc.entries.length} headings, ${doc.cited.length} footnotes, ${doc.used} links, ${doc.warnings.length} warnings -->`);
  io.print(CREDITS);
}

export function marks(args, io) {
  if (args.length !== 1) { io.printError("usage: marks document.md"); return 2; }
  let text;
  try { text = io.readFile(args[0]); } catch (e) { io.printError("marks: " + e.message); return 1; }
  render(text, io);
  return 0;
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
  process.exitCode = marks(process.argv.slice(2), io);
}
