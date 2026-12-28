// A store of cached queries: the engine of the incremental compiler (C415,
// docs/design/targets/QUERIES-2026-12-20.md, step 1). A query is a pure
// function of a key. While it runs, every query it asks is recorded, so
// after an edit the store knows which answers can still stand:
//
// - An input is a query whose answers are set from outside (`set`), as an
//   edit sets a definition's nodes. Setting a new answer starts a revision.
// - An answer from an earlier revision stands when everything it asked
//   still answers the same, checked in the order it was asked. The first
//   that changed ends the check and the query runs again.
// - A query that runs again and gives an equal answer hasn't changed, so
//   what asked it stands (early cutoff).
//
// A query must read everything that can change through the store, and must
// not change an answer it was given. `checking` (TERS_CHECK_QUERIES=1)
// runs every query whose answer stood again and throws where the two differ.
//
// Queries that ask each other in a circle throw: a recursive group of
// definitions is one key, worked out to a fixed point inside its query.
//
// Prior art: the red-green algorithm of rustc's query system and Salsa
// (revisions, answers checked on demand), Adapton (Hammer, Phang, Hicks and
// Foster, PLDI 2014), and "Build systems à la carte" (Mokhov, Mitchell and
// Peyton Jones, ICFP 2018) for early cutoff.

export interface Query<K, V> {
  readonly name: string;
  readonly run: ((key: K) => V) | null;
  readonly same: (a: V, b: V) => boolean;
}
export function query<K, V>(name: string, run: (key: K) => V, same: (a: V, b: V) => boolean = alike): Query<K, V> {
  return { name, run, same };
}
// An input's answer is undefined until it is set.
export function input<K, V>(name: string, same: (a: V | undefined, b: V | undefined) => boolean = alike): Query<K, V | undefined> {
  return { name, run: null, same };
}

interface Entry {
  readonly q: Query<any, any>;
  readonly key: unknown;
  // Whether `value` is an answer: not before the first run, after a run
  // that threw, or once dropped.
  has: boolean;
  value: unknown;
  // The revision the answer last changed in, and the last it was known to
  // stand in.
  changed: number;
  checked: number;
  asked: Entry[];
  running: boolean;
}

export class Queries {
  private revision = 1;
  private entries = new Map<Query<any, any>, Map<unknown, Entry>>();
  // The queries running now, innermost last, each with what it asked.
  private stack: { e: Entry; asked: Set<Entry> }[] = [];
  private checking: boolean;
  // Whether answers stand at all (kept.ts TERS_KEEP_NOTHING).
  keep = true;
  // How many times each query ran, by name.
  readonly runs = new Map<string, number>();

  constructor(checking = typeof process !== "undefined" && !!process.env?.TERS_CHECK_QUERIES) { this.checking = checking; }

  set<K, V>(q: Query<K, V | undefined>, key: K, value: V | undefined): void {
    if (q.run) throw new Error(`${q.name} works its answers out: only an input is set`);
    if (this.stack.length) throw new Error(`${q.name} set while ${this.stack.at(-1)!.e.q.name} runs`);
    const e = this.entry(q, key);
    if (q.same(e.value as V | undefined, value)) return;
    e.value = value;
    e.changed = ++this.revision;
  }

  get<K, V>(q: Query<K, V>, key: K): V {
    const e = this.entry(q, key);
    // Recorded before it runs: a query that catches what this one throws
    // read that too.
    this.stack.at(-1)?.asked.add(e);
    this.refresh(e);
    return e.value as V;
  }

  // Whether a query runs now: an input can't be set.
  get busy(): boolean { return this.stack.length > 0; }

  // Forgets everything, inputs too.
  clear(): void {
    if (this.busy) throw new Error("the store emptied while a query runs");
    this.entries.clear();
  }

  // Drops the answers not asked for in the last `revisions` revisions.
  drop(revisions: number): void {
    if (this.busy) throw new Error("answers dropped while a query runs");
    for (const of of this.entries.values()) for (const [key, e] of of) {
      if (!e.q.run || e.checked >= this.revision - revisions) continue;
      // Whatever still holds the entry finds no answer in it and runs again.
      e.has = false; e.value = undefined; e.asked = [];
      of.delete(key);
    }
  }
  // How many answers are kept, inputs included.
  get size(): number { let n = 0; for (const of of this.entries.values()) n += of.size; return n; }

  private entry(q: Query<any, any>, key: unknown): Entry {
    let of = this.entries.get(q);
    if (!of) this.entries.set(q, (of = new Map()));
    let e = of.get(key);
    if (!e) of.set(key, (e = { q, key, has: !q.run, value: undefined, changed: 0, checked: 0, asked: [], running: false }));
    return e;
  }

  // Makes the entry's answer one of this revision.
  private refresh(e: Entry): void {
    if (!e.q.run || (this.keep && e.has && e.checked === this.revision)) return;
    if (e.running) throw new Error(`queries ask each other in a circle: ${this.circle(e)}`);
    if (this.keep && e.has && this.stands(e)) {
      e.checked = this.revision;
      if (this.checking) this.check(e);
      return;
    }
    const { value, asked } = this.run(e);
    if (!e.has || !e.q.same(e.value, value)) { e.value = value; e.changed = this.revision; }
    e.has = true;
    e.asked = asked;
    e.checked = this.revision;
  }

  private stands(e: Entry): boolean {
    e.running = true;
    try {
      for (const a of e.asked) {
        // One with no answer threw when it was asked, or was dropped.
        if (!a.has) return false;
        try { this.refresh(a); }
        // What it throws now, the query that asked meets when it runs.
        catch { return false; }
        if (a.changed > e.checked) return false;
      }
      return true;
    } finally { e.running = false; }
  }

  private run(e: Entry): { value: unknown; asked: Entry[] } {
    const asked = new Set<Entry>();
    this.stack.push({ e, asked });
    e.running = true;
    this.runs.set(e.q.name, (this.runs.get(e.q.name) ?? 0) + 1);
    try { return { value: e.q.run!(e.key), asked: [...asked] }; }
    catch (x) { e.has = false; e.value = undefined; e.asked = []; throw x; }
    finally { e.running = false; this.stack.pop(); }
  }

  private check(e: Entry): void {
    const was = e.value, before = this.runs.get(e.q.name)!;
    const { value } = this.run(e);
    this.runs.set(e.q.name, before);
    if (!e.q.same(was, value)) throw new Error(`${e.q.name}(${String(e.key)}) kept an answer that a new run doesn't give: it reads something not asked of the store`);
  }

  private circle(e: Entry): string {
    const names = this.stack.map((s) => s.e), from = names.indexOf(e);
    return [...names.slice(Math.max(from, 0)), e].map((x) => `${x.q.name}(${String(x.key)})`).join(", ");
  }
}

// Equal answers: the same value, or arrays, plain objects, maps and sets
// holding equal ones (a map or set in the same order, since order can show).
export function alike(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const p = Object.getPrototypeOf(a);
  if (p !== Object.getPrototypeOf(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => alike(x, (b as unknown[])[i]));
  if (a instanceof Map || a instanceof Set) return a.size === (b as Set<unknown>).size && alike([...a], [...(b as Set<unknown>)]);
  if (p !== Object.prototype && p !== null) return false;
  const ks = Object.keys(a);
  return ks.length === Object.keys(b).length && ks.every((k) => Object.hasOwn(b, k) && alike((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
