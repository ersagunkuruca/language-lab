// Programs under the key versions before I4076 wrote, which a tab or a site
// on one still writes, kept each on its own (editor/keptPrograms.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { keyOf, readKept, takeOld } from "../../editor/keptPrograms.ts";

const OLD = "projectional-editor-v5";
type D = { program: string; title: string; code: { nodes: Record<string, number> } };
const store = (room = Infinity) => {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    removeItem: (k: string) => void m.delete(k),
    setItem(k: string, v: string) {
      if ([...m].reduce((n, [x, t]) => n + (x === k ? 0 : t.length), v.length) > room) throw new Error("full");
      m.set(k, v);
    },
  };
};
const p = (program: string, title: string): D => ({ program, title, code: { nodes: { [program]: 1 } } });
const old = (...ds: D[]) => JSON.stringify({ current: ds[0].program, docs: Object.fromEntries(ds.map((d) => [d.program, d])), held: { a: "x", gone: "y" } });
let n = 0;
const take = (s: ReturnType<typeof store>) => takeOld<D>(s as never, () => true, (d) => ({ ...d, program: `copy${++n}`, title: `${d.title} (2)` }));
const titles = (s: ReturnType<typeof store>) => [...readKept<D>(s as never)].map(([k, x]) => `${k} ${x.kept!.doc.title}`).join(", ");

test("the old programs are taken once, in their order, each with its held types", () => {
  const s = store();
  s.setItem(OLD, old(p("b", "B"), p("a", "A")));
  assert.deepEqual(take(s), ["b", "a"]);
  assert.equal(titles(s), "b B, a A");
  assert.deepEqual(readKept<D>(s as never).get("a")!.kept!.held, { a: "x" });
  assert.deepEqual(take(s), []);
  // Deleted here: an older tab that still has it doesn't bring it back…
  s.removeItem(keyOf("a"));
  s.setItem(OLD, old(p("b", "B2"), p("a", "A")));
  assert.deepEqual(take(s), ["b"]);
  assert.equal(titles(s), "b B2");
  // …unless it was edited there.
  s.setItem(OLD, old(p("b", "B2"), p("a", "A2")));
  take(s);
  assert.equal(titles(s), "b B2, a A2");
});

test("one changed here and there is kept twice, and the second follows the older tab", () => {
  const s = store();
  s.setItem(OLD, old(p("a", "A")));
  take(s);
  s.setItem(keyOf("a"), JSON.stringify({ doc: p("a", "Mine"), made: 0 }));
  s.setItem(OLD, old(p("a", "Theirs")));
  take(s);
  assert.match(titles(s), /^a Mine, copy\d+ Theirs \(2\)$/);
  s.setItem(OLD, old(p("a", "Theirs later")));
  take(s);
  assert.match(titles(s), /^a Mine, copy\d+ Theirs \(2\)$/);
  assert.equal(readKept<D>(s as never).size, 2);
  // An older tab's write never drops a program made here.
  s.setItem(keyOf("new"), JSON.stringify({ doc: p("new", "New"), made: 9 }));
  s.setItem(OLD, old(p("z", "Z")));
  take(s);
  assert.match(titles(s), /New/);
});

test("with no room for both, the old key goes; with none at all it stays", () => {
  const text = old(p("a", "A".repeat(500)));
  const s = store(text.length * 1.5);
  s.setItem(OLD, text);
  assert.deepEqual(take(s), ["a"]);
  assert.equal(s.getItem(OLD), null);
  const t = store(text.length);
  t.setItem(OLD, text);
  assert.equal(take(t), null);
  assert.equal(t.getItem(OLD), text);
  assert.equal(titles(t), "");
});
