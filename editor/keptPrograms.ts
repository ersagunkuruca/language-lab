// The programs this browser keeps, each under a key of its own (I4076), so a
// tab writes only what was changed in it. All of them were under one key
// before (OLD), which each tab wrote whole at every edit: a program another
// tab had made since was dropped.
import { digest } from "../ters/src/hash.ts";
import type { Pins } from "../ters/src/lang/signatures.ts";

const OLD = "projectional-editor-v5";
const KEY = `${OLD}:`;
// What was taken from OLD, by program: its digest there, the program it is
// kept as, and that one's digest then.
const TAKEN = `${OLD}-taken`;
export const keyOf = (program: string) => KEY + program;
export const programOf = (key: string | null) => (key?.startsWith(KEY) ? key.slice(KEY.length) : null);
export const isOld = (key: string | null) => key === OLD;

// `held`: the types held in it (main.ts). `made`: programs of your own are
// listed in the order they were made.
export type Kept<D> = { doc: D; held?: Pins; made?: number };
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
type Old<D> = { current?: string; docs?: Record<string, D>; held?: Pins };

const readJson = <T>(text: string | null): T | null => { try { return JSON.parse(text ?? "null"); } catch { return null; } };

export function readKept<D>(store: Store): Map<string, { text: string; kept: Kept<D> | null }> {
  const out: [string, { text: string; kept: Kept<D> | null }][] = [];
  for (let i = 0; i < store.length; i++) {
    const p = programOf(store.key(i)), text = p === null ? null : store.getItem(keyOf(p));
    if (p !== null && text !== null) out.push([p, { text, kept: readJson<Kept<D>>(text) }]);
  }
  return new Map(out.sort(([a, x], [b, y]) => (x.kept?.made ?? 0) - (y.kept?.made ?? 0) || (a < b ? -1 : 1)));
}

// Programs under the old key, which a tab or a site on an older version still
// writes, kept each on its own: those not taken before, or changed there
// since. One changed here too since is taken as another program (`copy`), so
// neither is lost, and what changes there after goes to that one. Returns what it wrote, or null when there was no room.
export function takeOld<D extends { program: string; title?: string }>(store: Store, usable: (program: string, d: D) => boolean, copy: (d: D, from: string) => D): string[] | null {
  const text = store.getItem(OLD), old = readJson<Old<D>>(text);
  if (!old?.docs) return [];
  const was = readJson<Record<string, [from: string, as: string, kept: string]>>(store.getItem(TAKEN)) ?? {}, now = { ...was }, put: [string, string][] = [];
  Object.entries(old.docs).forEach(([p, d], made) => {
    if (!d || !usable(p, d)) return;
    const nodes = (d as { code?: { nodes?: object } }).code?.nodes ?? {};
    const held = Object.fromEntries(Object.entries(old.held ?? {}).filter(([id]) => id in nodes));
    const from = digest([d, held]), [last, as = p, kept] = was[p] ?? [];
    if (last === from) return;
    const here = store.getItem(keyOf(as));
    // One kept as a copy before keeps its title.
    const title = as === p ? {} : { title: readJson<Kept<D>>(here)?.doc.title };
    const to = here !== null && digest(here) !== kept ? copy(d, from) : { ...d, program: as, ...title };
    const t = JSON.stringify({ doc: to, held, made } satisfies Kept<D>);
    put.push([keyOf(to.program), t]);
    now[p] = [from, to.program, digest(t)];
  });
  if (!put.length) return [];
  const write = () => { for (const [k, t] of put) store.setItem(k, t); store.setItem(TAKEN, JSON.stringify(now)); };
  try { write(); }
  catch {
    // Twice in a full store: the old ones go, as all of them are in `put` or
    // were taken before. Put back if there is still no room.
    store.removeItem(OLD);
    try { write(); } catch { for (const [k] of put) store.removeItem(k); store.setItem(OLD, text!); return null; }
  }
  return put.map(([k]) => programOf(k)!);
}
// The program open when it was last written: main.ts's OPEN says it since.
export const oldCurrent = (store: Store): string | undefined => readJson<Old<unknown>>(store.getItem(OLD))?.current;
