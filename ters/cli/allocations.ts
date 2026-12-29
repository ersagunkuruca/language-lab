// `ters allocations`: a program built with its allocations and copies
// counted (compiler/src/allocations.ts), run once, and the report.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CFLAGS } from "../../compiler/src/c.ts";
import { doing, holdersOf, readCounts, typeSaid, workFor, type Count, type Notes, type Why } from "../../compiler/src/allocations.ts";
import { type AType, type SFunc } from "../../compiler/src/scalar.ts";
import type { Id } from "../src/model.ts";
import { LIBRARY, TREES } from "../src/lang/library.ts";
import { writtenAs } from "../src/lang/prelude-ids.ts";
import type { Names } from "../src/presentation.ts";

// Built in a folder of its own, taken away after. One thread: the counts
// are then every place's, and the same each run. What the program prints
// goes where it would.
export function runCounted(c: string, args: string[]): { counts: Count[]; status: number } {
  const dir = mkdtempSync(join(tmpdir(), "ters-allocations-")), exe = join(dir, process.platform === "win32" ? "p.exe" : "p"), to = join(dir, "counts");
  try {
    writeFileSync(join(dir, "p.c"), c);
    const win = process.platform === "win32", cc = process.env.CC ?? (win ? "gcc" : "cc");
    try { execFileSync(cc, [...CFLAGS, "-pthread", ...(win ? ["-static", "-Wl,--stack,0x40000000"] : []), "-o", exe, join(dir, "p.c"), "-lm"], { stdio: "inherit" }); } catch { throw new Error(`${cc} didn't build the counted program`); }
    const r = spawnSync(exe, args, { stdio: "inherit", env: { ...process.env, TERS_WORKERS: "0", TERS_NOTES: to } });
    if (r.error) throw r.error;
    if (!existsSync(to)) throw new Error(`the program ended before its counts were written${r.signal ? ` (${r.signal})` : ""}`);
    return { counts: readCounts(readFileSync(to, "utf8")), status: r.status ?? 1 };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const n = (x: number) => x.toLocaleString("en-US");
const times = (x: number, one: string) => `${n(x)} ${one}${x === 1 ? "" : one.endsWith("y") ? "" : "s"}`;
const size = (b: number) => (b < 1024 ? `${b} B` : b < 1024 ** 2 ? `${(b / 1024).toFixed(1)} KB` : b < 1024 ** 3 ? `${(b / 1024 ** 2).toFixed(1)} MB` : `${(b / 1024 ** 3).toFixed(1)} GB`);

const WHY_SAID: Partial<Record<Why, string>> = {
  held: "something else still held the array, so it was changed in a copy",
  wider: "the array was kept in bytes, and the new item doesn't fit in one",
  taken: "another array had already used the room beside it",
  full: "the array was full, so it moved to one with more room, as a growing array does",
  empty: "it starts from an empty array",
  forever: "the array is a definition's value, kept for the whole run, so it was changed in a copy",
  reuse: "the cell it was made from is still held elsewhere, so it couldn't be used again",
};

interface Row { where: string; what: string; made: number; bytes: number; copies: number; items: number; why: Map<string, number>; places: number; for: Set<string> }

export function allocationsReport(o: { title: string; args: string[]; counts: Count[]; notes: Notes; arrays: AType[]; names: Names; own: ReadonlySet<Id>; picked: ReadonlySet<Id>; storage: string[]; all?: boolean }): string {
  // The definition's name, a library one's or a compiler's copy's too.
  const named = (d: Id) => { for (const x of [d, writtenAs(d)]) { const s = o.names[x] ?? LIBRARY.names[x] ?? TREES.names?.[x]; if (s) return s; } return undefined; };
  // (An interface's implementation has its type's name.)
  const name = (f: SFunc) => ((x: string) => (/^[A-Z]/.test(x) ? `the implementation for ${x}` : x))(named(f.def) ?? f.name.replace(/^@\w+/, (d) => named(d) ?? d).split(/[.·]| counted$/)[0]);
  const isOwn = (f: SFunc) => o.own.has(f.def) || o.own.has(writtenAs(f.def));
  const worksFor = workFor(o.notes.funcs, isOwn);
  // Places that read the same are one row.
  const rows = new Map<string, Row>();
  for (const c of o.counts) {
    const at = o.notes.places[c.place - 1];
    const where = at ? name(at.f) : "", what = at ? doing(at.e, o.arrays) : "outside any definition (the arguments, the runtime's own)";
    const users = at && !isOwn(at.f) ? worksFor(at.f).map(name).filter((x) => x !== where) : [];
    for (const copied of [true, false]) {
    if (!(copied ? c.copies : c.made - c.copies)) continue;
    const key = `${copied} ${where}: ${what}`;
    const row = rows.get(key) ?? { where, what, made: 0, bytes: 0, copies: 0, items: 0, why: new Map(), places: 0, for: new Set() };
    rows.set(key, row);
    row.made += copied ? c.copies : c.made - c.copies; row.bytes += copied ? c.copied : c.bytes - c.copied; row.places++;
    if (copied) { row.copies += c.copies; row.items += c.items; }
    for (const u of users) row.for.add(u);
    const say = (s: string, k: number) => { row.why.set(s, (row.why.get(s) ?? 0) + k); };
    for (const [w, k] of Object.entries(c.why) as [Why, number][]) {
      if (!k || !WHY_SAID[w] || copied === (w === "reuse" || w === "empty")) continue;
      const who = at && w === "held" ? holdersOf(o.notes, at, name) : [];
      say(WHY_SAID[w] + (who.length ? `: ${who.slice(0, 3).join("; or ")}` : ""), k);
    }
    // What isn't a copy: a value on the heap at all.
    if (copied) continue;
    if (at?.e.k === "closure") say("it may be kept after the call that made it returns, so it can't stay in that call's frame", c.made);
    else if (at && (at.e.k === "new" || at.e.k === "list") && !c.why.reuse) say(o.picked.has(at.e.t.def) ? `this ${typeSaid(at.e.t)} is left as written, in linked cells` : `${typeSaid(at.e.t)} has cases, so each value with something in it is a cell of its own`, c.made);
    }
  }
  const all = [...rows.values()], made = all.reduce((k, r) => k + r.made, 0), bytes = all.reduce((k, r) => k + r.bytes, 0), copies = all.reduce((k, r) => k + r.copies, 0), items = all.reduce((k, r) => k + r.items, 0);
  const lines = [`${[o.title, ...o.args].join(" ")}: ${times(made, "allocation")}, ${size(bytes)} in all; ${copies ? `${n(copies)} of them ${copies === 1 ? "an array copied" : "arrays copied"}, ${times(items, "item")}` : "no array copied"}.`, "Compiled as ters native compiles it, run on one thread."];
  const section = (head: string, rs: Row[], count: (r: Row) => number, line: (r: Row) => string) => {
    if (!rs.length) return;
    rs.sort((a, b) => count(b) - count(a) || b.bytes - a.bytes);
    // A row counts by how many it made or by its bytes.
    const shown = rs.filter((r) => o.all || count(r) * 100 >= made || r.bytes * 100 >= bytes);
    lines.push("", head);
    for (const r of shown) {
      const who = [...r.for];
      lines.push(`  ${line(r)}`, `    ${r.where ? `${r.where} ` : ""}${r.what}${r.places > 1 ? ` (${r.places} places)` : ""}${who.length ? `, for ${who.slice(0, 3).join(", ")}${who.length > 3 ? ` and ${who.length - 3} more` : ""}` : ""}`);
      for (const [w, k] of [...r.why].sort((a, b) => b[1] - a[1])) lines.push(`      why${r.why.size > 1 ? ` (${n(k)})` : ""}: ${w}`);
    }
    const left = rs.length - shown.length;
    if (left) { const rest = rs.filter((r) => !shown.includes(r)); lines.push(`  ${times(left, "smaller row")} not shown: ${n(rest.reduce((k, r) => k + count(r), 0))} in all (--all shows them)`); }
  };
  section("Arrays copied", all.filter((r) => r.copies), (r) => r.copies, (r) => `${times(r.copies, "time")}, ${times(r.items, "item")}, ${size(r.bytes)}`);
  section("Made new", all.filter((r) => !r.copies), (r) => r.made, (r) => `${times(r.made, "time")}, ${size(r.bytes)}`);
  if (o.storage.length) lines.push("", "How its types are kept", ...o.storage);
  return `${lines.join("\n")}\n`;
}
