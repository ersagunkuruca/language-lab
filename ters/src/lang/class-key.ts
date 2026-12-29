// A program as a pass that never reads the numbers, texts or truth values
// written in it sees it (the incremental compile, plan doc "Incremental
// compile after edits"): every node but the library's as the library has
// it, a number only by whether it is whole, its sign and whether it is 0
// (what the check may tell from it), no text or truth value. A pass keeps
// what it found by this and what else it reads (the check's options), so
// an edit of a number (the editor's drag) finds it again.
import { changedOwn, nodeValues, sameValue, type Code, type Id, type Node, type NodeOf } from "../model.ts";
import { LIBRARY } from "./library.ts";
import { sameValueReads, valueRead } from "./value-reads.ts";

// The key is a digest: each node's text hashed to 128 bits and the hashes
// added, so a program that differs from the last one in a few nodes has its
// key from the last one's by taking those nodes' hashes out and putting the
// new ones in (written whole, machine's key was a megabyte, made twice a
// body's edit). The order the nodes are listed in isn't read: two programs
// with the same nodes are the same program.
type Sum = [number, number, number, number];
type Kept = { code: Code; key: string; sum: Sum; lits: Set<Id> };
// The last key made for each `also`: a program that differs from the one
// it was made for only in some literals' values, each in the class it had
// and none read for its value, has that key (machine's number edit walked
// all its nodes for it, 12 ms).
const last = new Map<string, Kept>();

export function classKey(code: Code, also: unknown): string {
  const alsoText = typeof also === "string" ? also : JSON.stringify(also), was = last.get(alsoText);
  const changed = was && changedOwn(was.code.nodes, code.nodes);
  if (was && changed && sameClasses(was.code, code, changed)) {
    sameValueReads(was.code, code);
    last.set(alsoText, { ...was, code });
    return was.key;
  }
  const { sum, lits } = was && changed ? edited(was, code, changed) : summed(code);
  // (A literal a pass reads the value of, by its value: value-reads.ts.
  // Which are read may change with what is around them, so each is read
  // again.)
  const read = valueRead(code), all: Sum = [...sum];
  for (const id of lits) {
    const n = code.nodes[id] as NodeOf<"lit">;
    add(all, hashOf(JSON.stringify(read(id) ? n : { ...n, value: litClass(n.value) })), 1);
  }
  const key = `[${JSON.stringify(code.defs)},${all.map((x) => (x >>> 0).toString(36)).join(".")},${alsoText}]`;
  if (last.size >= 16 && !last.has(alsoText)) last.clear();
  last.set(alsoText, { code, key, sum, lits });
  return key;
}
const litClass = (v: unknown) => (typeof v === "number" ? (Object.is(v, -0) ? "-0" : `${Number.isInteger(v) ? "i" : "f"}${Math.sign(v)}`) : typeof v);
function sameClasses(a: Code, b: Code, changed: Id[]): boolean {
  if (a === b) return true;
  if (a.defs !== b.defs && (a.defs.length !== b.defs.length || a.defs.some((d, i) => d !== b.defs[i]))) return false;
  const read = valueRead(a);
  return changed.every((id) => {
    const x = a.nodes[id], y = b.nodes[id];
    return x?.kind === "lit" && y?.kind === "lit" && !read(id) && litClass(x.value) === litClass(y.value) && sameValue({ ...x, value: y.value }, y);
  });
}

// Every node but the library's: its literals listed, the rest summed.
function summed(code: Code): { sum: Sum; lits: Set<Id> } {
  const sum: Sum = [0, 0, 0, 0], lits = new Set<Id>();
  // Listed as model.ts lists a version's nodes (TERS_CHECK_NODES refuses `in`).
  for (const n of nodeValues(code.nodes)) if (LIBRARY.code.nodes[n.id] !== n) put(sum, lits, n, 1);
  return { sum, lits };
}
function edited(was: Kept, code: Code, changed: Id[]): { sum: Sum; lits: Set<Id> } {
  const sum: Sum = [...was.sum], lits = new Set(was.lits);
  for (const id of changed) {
    const a = was.code.nodes[id], b = code.nodes[id], lib = LIBRARY.code.nodes[id];
    if (a && a !== lib) put(sum, lits, a, -1);
    if (b && b !== lib) put(sum, lits, b, 1);
  }
  return { sum, lits };
}
function put(sum: Sum, lits: Set<Id>, n: Node, by: 1 | -1): void {
  if (n.kind === "lit") { if (by > 0) lits.add(n.id); else lits.delete(n.id); return; }
  let h = nodeHash.get(n);
  if (!h) nodeHash.set(n, (h = hashOf(JSON.stringify(n))));
  add(sum, h, by);
}
const add = (sum: Sum, h: Sum, by: 1 | -1): void => { for (let i = 0; i < 4; i++) sum[i] = (sum[i] + by * h[i]) | 0; };
const nodeHash = new WeakMap<Node, Sum>();
// A text's 128 bits: four 32-bit lanes, each its own multiplier, mixed
// into one another at the end. Adapted from cyrb128 by bryc
// (https://github.com/bryc/code, public domain).
function hashOf(s: string): Sum {
  let a = 1779033703, b = -1150833019, c = 1013904242, d = -1521486534;
  for (let i = 0; i < s.length; i++) {
    const k = s.charCodeAt(i);
    a = b ^ Math.imul(a ^ k, 597399067);
    b = c ^ Math.imul(b ^ k, 2869860233);
    c = d ^ Math.imul(c ^ k, 951274213);
    d = a ^ Math.imul(d ^ k, 2716044179);
  }
  a = Math.imul(c ^ (a >>> 18), 597399067);
  b = Math.imul(d ^ (b >>> 22), 2869860233);
  c = Math.imul(a ^ (c >>> 17), 951274213);
  d = Math.imul(b ^ (d >>> 19), 2716044179);
  a ^= b ^ c ^ d;
  return [a, b ^ a, c ^ a, d ^ a];
}

// The check's options as a key reads them: its cache left out, sets in order.
// Each option written out once for the value it holds (options are values,
// made anew and never changed: the library's pins, 230 kB written out, are
// the same object in every compile's options).
const optionText = new WeakMap<object, string>();
const textOf = (v: unknown) => JSON.stringify(v, (k, x) => (k === "cache" ? undefined : x instanceof Set ? [...x].sort() : x));
export const optionsText = (o: unknown): string => {
  if (!o || typeof o !== "object") return JSON.stringify(o ?? {});
  const parts: string[] = [];
  for (const [k, v] of Object.entries(o)) {
    if (k === "cache" || v === undefined || typeof v === "function" || typeof v === "symbol") continue;
    let t = v && typeof v === "object" ? optionText.get(v) : undefined;
    if (t === undefined) { t = textOf(v); if (v && typeof v === "object") optionText.set(v, t); }
    parts.push(`${JSON.stringify(k)}:${t}`);
  }
  // The same text as the last time, as the same string: a key read
  // through a Map (classKey's) is hashed once (machine's 300 kB, 5 ms a
  // time).
  const was = textsMade.find((m) => m.parts.length === parts.length && m.parts.every((x, i) => x === parts[i]));
  if (was) return was.text;
  const text = `{${parts.join(",")}}`;
  textsMade.unshift({ parts, text });
  textsMade.length = Math.min(textsMade.length, 8);
  return text;
};
const textsMade: { parts: string[]; text: string }[] = [];
// Two checks' options the same as optionsText reads them, an option held
// by both not written out (the library's pins, a few hundred kilobytes).
export function sameOptions(a: object | undefined, b: object | undefined): boolean {
  const x = (a ?? {}) as Record<string, unknown>, y = (b ?? {}) as Record<string, unknown>;
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
    if (k === "cache" || x[k] === y[k]) continue;
    if (optionsText({ [k]: x[k] }) !== optionsText({ [k]: y[k] })) return false;
  }
  return true;
}
