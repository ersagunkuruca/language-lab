// Compiled output built with the site (BACKLOG E245, Ersagun 2026-11-04:
// "can't we have cached builds?"): the build (prebuild.ts) compiles each
// shipped example once and writes what it made to prebuilt/<key>.json
// beside the page, with prebuilt/index.json listing the keys. The key is
// the content hash of what was compiled (hash.ts: a definition's hash
// covers everything it uses), with the pins and what is held in
// Decisions (E292), so an example opened as
// shipped finds its output there, and after an edit that reaches it the
// key changes and the editor compiles as before. Opened from a file or
// with nothing built, there's no index, and every lookup is a miss.
import type { Code, Id } from "../ters/src/model.ts";
import type { Pins } from "../ters/src/lang/signatures.ts";
import { digest, hashes } from "../ters/src/hash.ts";
import { LIBRARY } from "../ters/src/lang/library.ts";

export const prebuiltKey = (kind: string, code: Code, roots: Record<string, Id>, pins: Pins, held: Record<Id, string> = {}): string => {
  const h = hashes(code, Object.values(roots));
  return digest([kind, Object.entries(roots).map(([k, d]) => [k, h.get(d)]), pins, ...(Object.keys(held).length ? [Object.entries(held).sort(([a], [b]) => (a < b ? -1 : 1))] : [])]);
};

// Build targets' answers (whereRuns.ts), for every own definition.
export const wherePrebuiltKey = (code: Code, pins: Pins): string =>
  prebuiltKey("where", code, Object.fromEntries(code.defs.filter((d) => !LIBRARY.code.nodes[d]).map((d) => [d, d])), pins);

let index: Promise<Set<string>> | null = null;
// Opened from disk (file://) the browser blocks the fetch and says so in
// the console (I173), so it isn't asked: every lookup is a miss there.
const fromDisk = typeof location === "object" && location.protocol === "file:";
const keys = (): Promise<Set<string>> => (index ??= fromDisk ? Promise.resolve(new Set<string>()) : fetch("prebuilt/index.json").then((r) => (r.ok ? r.json() : [])).then((ks: string[]) => new Set(ks), () => new Set()));

// Whether the build made something for this key, once the index is in
// (asked for as the editor starts, prebuiltIndex); undefined before.
let known: Set<string> | null = null;
export const prebuiltIndex = (): Promise<Set<string>> => keys().then((ks) => (known = ks));
export const prebuiltHas = (key: string): boolean | undefined => (known ? known.has(key) : undefined);

// What the build made for this key, or null.
export async function prebuilt<T>(key: string): Promise<T | null> {
  try {
    if (!(await keys()).has(key)) return null;
    const r = await fetch(`prebuilt/${key}.json`);
    return r.ok ? ((await r.json()) as T) : null;
  } catch { return null; }
}
