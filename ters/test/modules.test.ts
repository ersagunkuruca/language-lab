// Signatures and modules: identity by hash, publishing, the prelude, pins,
// incremental checking, helpers kept out of the palette, upgrades, files.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { isPublished, merge, MergeClash, subtree, type Code, type Id, type Node, type NodeOf, type Call, nodeEntries, nodeIds, nodeValues, withNodes } from "../src/model.ts";
import { B } from "../src/prelude.ts";
import { hashDef, hashes } from "../src/hash.ts";
import { hex, sha256 } from "../src/sha256.ts";
import { Lang } from "../src/lang/dsl.ts";
import { fillings, infer } from "../src/lang/infer.ts";
import { CORE, HTML_MODULE, LIBRARY, PRELUDE } from "../src/lang/library.ts";
import { base, baseNames, checkOptions, loadProgram } from "../src/lang/load.ts";
import { addToStore, addVersions, pointsAt, adopt, makeModule, previousVersion, lineagesOf, followed, followsTaken, storeTaken, linesOf, orderFreeHash, publishVersion, shapeOf, replacing, upgradeNames, upgradeOwn, publish, sameAs, sameLines, sameUpToOrder, upgrade, verify, type Module } from "../src/lang/modules.ts";
import { buildPrelude } from "../src/lang/prelude-source.ts";
import { printSaved } from "../src/saved.ts";
import { library as listHelpers } from "../src/lang/programs.ts";
import { atLeastAsGeneral, pinsOf } from "../src/lang/signatures.ts";
import { CheckCache } from "../src/lang/check-cache.ts";
import { runMain } from "../src/lang/run.ts";
import { NUMBER } from "../src/lang/types.ts";
import { ARITH, CONS, INT_OPS, NIL, S, SHOW_ANY } from "../src/lang/std.ts";
import { root } from "../src/io.ts";
import { seeded } from "./helpers.ts";

const prelude = (name: string) => PRELUDE.exports.find((d) => PRELUDE.names[d] === name) ?? PRELUDE.code.defs.find((d) => PRELUDE.names[d] === name)!;

test("sha256 is SHA-256", () => {
  for (const s of ["", "abc", "x".repeat(55), "x".repeat(56), "x".repeat(64), "λ→∀".repeat(40), "y".repeat(1000)]) {
    assert.equal(hex(sha256(s)), createHash("sha256").update(s).digest("hex"));
  }
});

// is even / is odd on Int, written so the group's order is up to whoever
// typed it in.
function evenOdd(evenFirst: boolean) {
  const k = new Lang();
  const [a, b] = evenFirst ? [k.def("is even"), k.def("is odd")] : [k.def("is odd"), k.def("is even")];
  const [even, odd] = evenFirst ? [a, b] : [b, a];
  const step = (other: Id, base: Id) => k.fn(["n"], (n) => k.if(k.call(INT_OPS.less, n, k.int(1)), base, k.call(other, k.call(INT_OPS.sub, n, k.int(1)))));
  k.define(even, step(odd, k.true));
  k.define(odd, step(even, k.false));
  return { code: merge(CORE, k.code), even, odd, names: k.names };
}

test("a recursive group hashes the same whichever member is asked first, or written first", () => {
  const x = evenOdd(true), y = evenOdd(false);
  const ex = hashDef(x.code, x.even), oy = hashDef(y.code, y.odd);
  assert.equal(hashDef(y.code, y.even), ex);
  assert.equal(hashDef(x.code, x.odd), oy);
  assert.notEqual(ex, oy);
});

// A recursive group given by spec: member i is
// `n < 1 ? base[i] : calls[i][0](n - 1) + calls[i][1](n - 1)`, its members
// written in the order `written`, so their ids and places differ.
// The builtins a group uses, all the code its hash reads (CORE is large:
// the exhaustive test below builds 35,000 groups).
const GROUP_OPS: Code = { defs: [], nodes: Object.fromEntries([INT_OPS.less, INT_OPS.add, INT_OPS.sub].map((id) => [id, CORE.nodes[id]])) };
function group(spec: { base: number[]; calls: [number, number][] }, written: number[], name = (i: number) => `m${i}`, under: Code = CORE) {
  const k = new Lang();
  const defs: Id[] = [];
  for (const i of written) defs[i] = k.def(name(i));
  for (const i of written) {
    const [a, b] = spec.calls[i];
    k.define(defs[i], k.fn(["n"], (n) => k.if(k.call(INT_OPS.less, n, k.int(1)), k.int(spec.base[i]),
      k.call(INT_OPS.add, k.call(defs[a], k.call(INT_OPS.sub, n, k.int(1))), k.call(defs[b], k.call(INT_OPS.sub, n, k.int(1)))))));
  }
  return { code: merge(under, k.code), defs, k };
}

// The outside review of 12-20 found members that tie before references are
// followed (f and g below) and yet differ, hashed by whichever was reached
// first: f's hash changed with the member asked about.
test("a recursive group's members that tie at first hash the same whichever member is asked first (canonical labelling)", () => {
  const spec = { base: [1, 1, 2], calls: [[0, 2], [1, 0], [1, 2]] as [number, number][] };
  const seen = new Set<string>();
  for (const written of [[0, 1, 2], [2, 1, 0], [1, 2, 0]]) {
    const { code, defs } = group(spec, written);
    for (const start of defs) {
      const h = hashes(code, [start]);
      seen.add(defs.map((d) => h.get(d)).join(" "));
    }
  }
  assert.equal(seen.size, 1);
  const [f, g, h] = [...seen][0].split(" ");
  assert.ok(f !== g && g !== h && f !== h);
});

// The third outside review (12-20) published f1 and f2, each calling the
// other twice, under one name: they hashed alike, publishing merged them
// into one f calling itself, and verify then hashed that f differently and
// called the module changed. Members that unfold the same are one
// definition, hashed as that one.
test("members that call each other the same way are one definition, and publishing them verifies", () => {
  const { k, defs } = group({ base: [1, 1], calls: [[1, 1], [0, 0]] }, [0, 1], () => "f");
  const r = publishVersion(null, "twins", base(k.code), baseNames(k.names), defs, LIBRARY.code, LIBRARY.pins);
  assert.ok(r.ok, !r.ok ? r.reason : "");
  // One version, in each draft's lineage (I9040): both are offered as it.
  assert.deepEqual(r.added.map((x) => x.lineage), defs);
  assert.equal(new Set(r.added.map((x) => x.version)).size, 1);
  assert.deepEqual(r.module.exports, [r.added[0].version]);
  assert.equal(r.module.code.defs.length, 1);
  assert.equal(verify(r.module, LIBRARY.code, true), null);
  // Unfolding the same, whatever the group's size: one member calling
  // itself, two calling each other, three in a ring.
  const one = group({ base: [1], calls: [[0, 0]] }, [0]);
  const h = hashDef(one.code, one.defs[0]);
  for (const spec of [{ base: [1, 1], calls: [[1, 1], [0, 0]] }, { base: [1, 1, 1], calls: [[1, 1], [2, 2], [0, 0]] }, { base: [1, 1], calls: [[0, 1], [1, 0]] }] as { base: number[]; calls: [number, number][] }[]) {
    const g = group(spec, spec.base.map((_, i) => spec.base.length - 1 - i));
    for (const d of g.defs) assert.equal(hashDef(g.code, d), h, JSON.stringify(spec));
  }
});

// Every group of two and three members (each member's base 1 or 2, and
// which members its two calls go to: 2^n n^(2n) groups, 64 and 5,832), in
// every order of writing: each member's hash is the same, and publishing
// the group gives a module that verifies (members alike share a name, so
// they merge rather than being refused).
const perms = (xs: number[]): number[][] => xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
function* allGroups(n: number) {
  for (let b = 0; b < 2 ** n; b++) for (let c = 0; c < n ** (2 * n); c++) {
    const calls: [number, number][] = [];
    for (let i = 0, x = c; i < n; i++, x = Math.floor(x / (n * n))) calls.push([x % n, Math.floor(x / n) % n]);
    yield { base: Array.from({ length: n }, (_, i) => 1 + ((b >> i) & 1)), calls };
  }
}
test("every group of two or three members hashes the same in every order of writing", () => {
  type Spec = { base: number[]; calls: [number, number][] };
  for (const n of [2, 3]) {
    // Each group is built once, written in member order and asked about
    // member 0 first. Renumbering its members is another group in the list,
    // written in another order and asked from another member: each member
    // must hash as its renumbered self does.
    const seen = new Map<string, string[]>();
    const specs = [...allGroups(n)];
    for (const spec of specs) {
      const { code, defs } = group(spec, defs0(n), undefined, GROUP_OPS);
      const h = hashes(code, [defs[0]]);
      for (const d of defs) if (!h.has(d)) hashes(code, [d], h);
      seen.set(JSON.stringify(spec), defs.map((d) => h.get(d)!));
    }
    for (const spec of specs) for (const p of perms(defs0(n))) {
      const moved: Spec = { base: [], calls: [] };
      spec.base.forEach((b, i) => { moved.base[p[i]] = b; moved.calls[p[i]] = [p[spec.calls[i][0]], p[spec.calls[i][1]]]; });
      const a = seen.get(JSON.stringify(spec))!, b = seen.get(JSON.stringify(moved))!;
      for (let i = 0; i < n; i++) assert.equal(b[p[i]], a[i], `${JSON.stringify(spec)} as ${JSON.stringify(moved)}`);
    }
  }
});

// What publishing gives verifies (the third review's invariant), for every
// group of two members and every tenth of three (all of them take half a
// minute), all named alike so that members alike merge rather than being
// refused.
test("publishing any small recursive group gives a module that verifies", () => {
  for (const [n, every] of [[2, 1], [3, 10]]) for (const [i, spec] of [...allGroups(n)].entries()) {
    if (i % every) continue;
    const { code, k, defs } = group(spec, defs0(n), () => "m");
    const p = publish(code, k.names, defs, CORE);
    assert.ok(p.ok, `${JSON.stringify(spec)}: ${!p.ok && p.reason}`);
    const m = makeModule("g", p.code, p.names, [...new Set(p.published)], p.pins);
    assert.equal(verify(m, CORE), null, JSON.stringify(spec));
  }
});

// Property: random groups, with few bases so that ties (and members alike
// in every way) are common, hash alike however they are written: any order
// of definitions, so other ids, any member asked first.
test("random recursive groups hash the same in any order of writing and asking", () => {
  const rand = seeded(7).int;
  const shuffle = (xs: number[]) => { for (let i = xs.length - 1; i > 0; i--) { const j = rand(i + 1); [xs[i], xs[j]] = [xs[j], xs[i]]; } return xs; };
  // The generator is checked too: an LCG stepped in Float64 gave 199 groups
  // of two members out of 200, and 6 different groups (I9017).
  const sizes = [0, 0, 0, 0, 0, 0], specs = new Set<string>();
  for (let round = 0; round < 200; round++) {
    const size = 2 + rand(4);
    const spec = { base: Array.from({ length: size }, () => 1 + rand(2)), calls: Array.from({ length: size }, () => [rand(size), rand(size)] as [number, number]) };
    sizes[size]++;
    specs.add(JSON.stringify(spec));
    const results = new Set<string>();
    for (let t = 0; t < 6; t++) {
      const { code, defs } = group(spec, shuffle([...defs0(size)]));
      const h = hashes(code, [defs[rand(size)]]);
      for (const d of defs) if (!h.has(d)) hashes(code, [d], h);
      results.add(defs.map((d) => h.get(d)).join(" "));
    }
    assert.equal(results.size, 1, JSON.stringify(spec));
  }
  for (const n of [2, 3, 4, 5]) assert.ok(sizes[n] > 30, `groups of ${n}: ${sizes[n]}`);
  assert.ok(specs.size > 150, `${specs.size} different groups`);
});
const defs0 = (n: number) => Array.from({ length: n }, (_, i) => i);

test("the prelude is what it says it is, and publishing it again gives the same bytes", () => {
  assert.equal(verify(PRELUDE, CORE, true), null);
  // As the saved form prints them (I240: canonical, one node per line).
  assert.equal(printSaved(buildPrelude()), printSaved(PRELUDE));
  for (const d of PRELUDE.code.defs) assert.equal(d, `@${hashDef(LIBRARY.code, d)}`);
});

// SHARING.md §3 (L109): std's ids are lineages, and a change to one of its
// declarations is a new version beside the old, which a module published
// before it is told about by name.
test("a change to a std declaration adds a version and keeps the old, and html, published before it, is told so (L109)", () => {
  const base = merge(CORE, PRELUDE.code);
  assert.equal(verify(HTML_MODULE, base), null);
  const attr = base.nodes["std.attribute"] as NodeOf<"def">;
  const changed: Code = { ...base, nodes: withNodes(base.nodes, { [attr.body!]: { ...base.nodes[attr.body!], unique: "another Attribute" } as Node }) };
  const before = addVersions({}, base, ["std.attribute", "std.list"]);
  const after = addVersions(before, changed, ["std.attribute", "std.list"]);
  assert.equal(after["std.attribute"].length, 2);
  assert.equal(after["std.attribute"][0], before["std.attribute"][0]);
  assert.deepEqual(after["std.list"], before["std.list"]);
  assert.equal(verify(HTML_MODULE, changed), "html was published against another version of std's std.attribute: publish it again (library/build.ts)");
  // An id made by a recipe this version doesn't know is refused as that,
  // not as changed code.
  const d = HTML_MODULE.exports[0], later = `@w${d.slice(1)}`;
  const m: Module = { ...HTML_MODULE, code: { ...HTML_MODULE.code, defs: HTML_MODULE.code.defs.map((x) => (x === d ? later : x)) } };
  assert.match(verify(m, base)!, /is hashed by recipe w, which this version doesn't know/);
});

// SHARING.md §1 (L110): a definition keeps its draft id as its lineage, so
// publishing it again after an edit is its next version, and the module
// keeps the old one and says what replaces what.
test("publishing a draft again after an edit adds a version to its lineage, keeps the old and derives what replaces it (L110)", () => {
  const k = new Lang(LIBRARY.code);
  const area = k.def("area");
  k.define(area, k.fn(["r"], (r) => k.call(B.mul, k.call(B.mul, r, r), k.lit(3))));
  const p1 = publishVersion(null, "shapes", base(k.code), baseNames(k.names), [area], LIBRARY.code, LIBRARY.pins);
  assert.ok(p1.ok);
  const v1 = p1.module.exports[0];
  assert.deepEqual(p1.module.lineages, { [area]: [v1] });
  // Again with nothing changed: nothing added.
  const again = publishVersion(p1.module, "shapes", base(k.code), baseNames(k.names), [area], LIBRARY.code, LIBRARY.pins);
  assert.ok(again.ok);
  assert.deepEqual(again.added, []);
  // The draft edited, then published again.
  k.define(area, k.fn(["r"], (r) => k.call(B.mul, k.call(B.mul, r, r), k.lit(3.14159))));
  const p2 = publishVersion(p1.module, "shapes", base(k.code), baseNames(k.names), [area], LIBRARY.code, LIBRARY.pins);
  assert.ok(p2.ok);
  const m = p2.module, v2 = p2.added[0].version;
  assert.notEqual(v2, v1);
  assert.deepEqual(m.lineages, { [area]: [v1, v2] });
  assert.deepEqual(lineagesOf(m.lineages!, v1), [area]);
  assert.deepEqual(m.exports, [v2]);
  assert.ok(m.code.defs.includes(v1), "the old version stays");
  assert.deepEqual(replacing(m), { [v2]: v1 });
  assert.equal(m.names[v2], "area");
  assert.equal(verify(m, LIBRARY.code, true), null);
  // A program on the first version moves to the second: the same type.
  const u = new Lang(merge(LIBRARY.code, m.code));
  const main = u.def("main");
  u.define(main, u.thunk(() => u.call(v1, u.lit(2))));
  const code = merge(LIBRARY.code, m.code, u.code);
  const up = upgrade(code, v1, replacing(m)[v2] === v1 ? v2 : v1, m.pins);
  assert.ok(up.ok && up.uses === 1);
});

// Fourth outside review (2026-12-26, I9040): a version can be in two
// lineages. B's second version is A's first (both are `x + 1`), and
// found from its version B was taken for A: publishing the same again
// dropped B from the exports, and the log put B's version under A.
const twoAdds = () => {
  const k = new Lang(LIBRARY.code);
  const a = k.def("A"), b = k.def("B");
  const set = (x: number, y: number) => { k.define(a, k.fn(["x"], (v) => k.call(B.add, v, k.lit(x)))); k.define(b, k.fn(["x"], (v) => k.call(B.add, v, k.lit(y)))); };
  const step = (prev: Module | null) => { const r = publishVersion(prev, "adds", base(k.code), baseNames(k.names), [a, b], LIBRARY.code, LIBRARY.pins); assert.ok(r.ok); return r; };
  return { k, a, b, set, step };
};

test("a version two lineages share is each one's: publishing again offers both and adds nothing (I9040)", () => {
  const { a, b, set, step } = twoAdds();
  set(1, 2);
  const v1 = step(null);
  const [h1, h2] = [v1.module.lineages![a][0], v1.module.lineages![b][0]];
  set(3, 1);
  const v2 = step(v1.module);
  const h3 = v2.module.lineages![a][1];
  assert.deepEqual(v2.module.lineages, { [a]: [h1, h3], [b]: [h2, h1] });
  assert.deepEqual(v2.added, [{ lineage: a, version: h3 }, { lineage: b, version: h1 }]);
  assert.deepEqual(new Set(v2.module.exports), new Set([h3, h1]));
  assert.deepEqual(v2.module.offers, [a, b]);
  const again = step(v2.module);
  assert.deepEqual(again.added, []);
  assert.deepEqual(again.module, v2.module);
  // A module saved before `offers` reads its lineages from its exports.
  const { offers: _, ...old } = v2.module;
  assert.deepEqual(step(old).module.exports, v2.module.exports);
});

// publish(publish(M, P), P) = publish(M, P), along edits that make the
// lineages meet: B takes A's old body, the two swap, both go back. (Never
// the same at once: publish refuses two definitions of one content.) A
// publish takes about a second, so the steps are few and chosen.
test("publishing the same program twice is publishing it once, whatever versions the lineages share (I9040)", () => {
  const { a, b, set, step } = twoAdds();
  let m: Module | null = null;
  for (const [x, y] of [[1, 2], [3, 1], [1, 3], [2, 1], [1, 2]]) {
    set(x, y);
    const r = step(m), again = step(r.module);
    assert.deepEqual(again.added, []);
    assert.deepEqual(again.module, r.module);
    m = r.module;
    const ls = m.lineages!;
    // Each lineage's newest is offered, and is its draft as it is now.
    assert.deepEqual(new Set(m.exports), new Set([ls[a].at(-1), ls[b].at(-1)]));
    assert.equal(m.names[ls[b].at(-1)!], "B");
  }
  assert.ok(m!.lineages![a].some((v) => m!.lineages![b].includes(v)));
});

// A program on one of the adds: `main` calls the version `v` with 5, and
// what it gives is read from which version it calls now.
const callerOf = (m: Module, v: Id) => {
  const u = new Lang(merge(LIBRARY.code, m.code));
  const main = u.def("main");
  u.define(main, u.thunk(() => u.call(v, u.lit(5))));
  const own: Code = { nodes: Object.fromEntries(nodeEntries(u.code.nodes).filter(([id]) => !LIBRARY.code.nodes[id] && !m.code.nodes[id])), defs: [main] };
  return { own, called: (o: Code) => [...new Set(nodeValues(o.nodes).flatMap(pointsAt).filter((d) => m.code.defs.includes(d) || /^@/.test(d) && !LIBRARY.code.nodes[d]))] };
};

test("an upgrade moves a use along the lineage it was taken from, once, though its version is another lineage's too (I9041)", () => {
  const { a, b, set, step } = twoAdds();
  set(1, 2);
  const v1 = step(null);
  const [h1, h2] = [v1.module.lineages![a][0], v1.module.lineages![b][0]];
  set(3, 1);
  const m = step(v1.module).module;
  const h3 = m.lineages![a][1];
  // On B's first: to B's second, which is A's first, and no further.
  const { own, called } = callerOf(m, h2);
  const up1 = upgradeOwn(own, [m]);
  assert.deepEqual(up1.moved.map((x) => [x.from, x.to, x.lineage]), [[h2, h1, b]]);
  assert.deepEqual(called(up1.own), [h1]);
  const up2 = upgradeOwn(up1.own, [m], {}, new Set(), up1.follows);
  assert.deepEqual(up2.moved, []);
  assert.deepEqual(up2.refused, []);
  // What it follows is kept in the store, and read from there.
  const store = addToStore(addToStore(null, own, [m]), up1.own, [m], up1.follows);
  assert.deepEqual(Object.values(store.follows!), [b]);
  assert.deepEqual(upgradeOwn(up1.own, [m], {}, new Set(), store.follows).moved, []);
  // Not said, a version both lineages have is never guessed: kept, with why.
  assert.equal(followed(m.lineages!, h1), null);
  const unsaid = upgradeOwn(up1.own, [m], { [a]: "A", [b]: "B" });
  assert.deepEqual(unsaid.moved, []);
  assert.match(unsaid.refused[0].reason, /it is a version of A and B, and which of them it was taken from isn't known/);
  // A program that says it follows A moves on to A's newest.
  const asA = Object.fromEntries(Object.keys(up1.follows).map((id) => [id, a]));
  assert.deepEqual(upgradeOwn(up1.own, [m], {}, new Set(), asA).moved.map((x) => [x.from, x.to]), [[h1, h3]]);
  // Going back: B's version before, not A's.
  assert.equal(previousVersion(store, h1, b), h2);
  assert.equal(previousVersion(store, h1, a), null);
});

// Names are kept by version, so H1 (A's first, B's second) has one: "B".
// A program moving along A from H1 was told "the author renamed B → A".
test("an upgrade reads the names a lineage had, not the name its shared version has now (I9042)", () => {
  const { k, a, b, set, step } = twoAdds();
  set(1, 2);
  const v1 = step(null);
  const h1 = v1.module.lineages![a][0];
  set(3, 1);
  const m = step(v1.module).module;
  assert.deepEqual(m.named, { [a]: ["A", "A"], [b]: ["B", "B"] });
  const { own } = callerOf(m, h1);
  const asA = upgradeOwn(own, [m], {}, new Set(), Object.fromEntries(nodeIds(own.nodes).map((id) => [id, a])));
  assert.equal(asA.moved.length, 1);
  assert.deepEqual(upgradeNames(asA.moved, [m], {}).renamed, []);
  // A rename the author made is still said.
  k.names[a] = "A plus";
  set(4, 1);
  const r = step(m).module;
  assert.deepEqual(r.named![a], ["A", "A", "A plus"]);
  const again = upgradeOwn(asA.own, [r], {}, new Set(), asA.follows);
  assert.deepEqual(upgradeNames(again.moved, [r], {}).renamed, [{ from: "A", to: "A plus" }]);
});

// upgrade(upgrade(P, M), M) = upgrade(P, M) along edits where lineages
// meet, for a program following each lineage: it ends on that lineage's
// newest, whatever the other has.
test("upgrading twice is upgrading once, and ends on the followed lineage's newest (I9041)", () => {
  const { a, b, set, step } = twoAdds();
  set(1, 2);
  let m = step(null).module;
  const follow = { [a]: callerOf(m, m.lineages![a][0]), [b]: callerOf(m, m.lineages![b][0]) };
  // Each says what it follows the first time it upgrades, with nothing to move.
  const start = (l: Id) => { const r = upgradeOwn(follow[l].own, [m]); assert.deepEqual(r.moved, []); return { own: r.own, follows: r.follows }; };
  let at: Record<Id, { own: Code; follows: Record<Id, Id> }> = { [a]: start(a), [b]: start(b) };
  for (const [x, y] of [[3, 1], [1, 3], [2, 1], [1, 2]]) {
    set(x, y);
    m = step(m).module;
    for (const l of [a, b]) {
      const once = upgradeOwn(at[l].own, [m], {}, new Set(), at[l].follows);
      const twice = upgradeOwn(once.own, [m], {}, new Set(), once.follows);
      assert.deepEqual(twice.moved, [], `${x}, ${y}: following ${l === a ? "A" : "B"}`);
      assert.deepEqual(twice.own, once.own);
      assert.deepEqual(follow[l].called(once.own), [m.lineages![l].at(-1)]);
      at = { ...at, [l]: { own: once.own, follows: once.follows } };
    }
  }
});

test("a program with a store of the versions it has had still moves to newer ones (I9052)", () => {
  const { a, b, set, step } = twoAdds();
  set(1, 2);
  let m = step(null).module;
  let { own } = callerOf(m, m.lineages![a][0]);
  // The store is read after the modules, as load.ts and files.ts give them.
  let store = addToStore(null, own, [m]);
  for (const x of [3, 4, 5]) {
    set(x, 2);
    m = step(m).module;
    const up = upgradeOwn(own, [m, store], {}, new Set(), store.follows);
    assert.deepEqual(up.moved.map((y) => [y.to, y.lineage]), [[m.lineages![a].at(-1), a]]);
    store = addToStore(addToStore(store, own, [m, store], up.follows), up.own, [m, store], up.follows);
    own = up.own;
  }
  assert.deepEqual(linesOf([m, store]), { [a]: m.lineages![a], [b]: m.lineages![b] });
  // A module whose history starts later than the program's: its versions last.
  assert.deepEqual(linesOf([{ ...m, lineages: { [a]: ["v2", "v3", "v4"] } }, { ...store, lineages: { [a]: ["v1", "v2"] } }]), { [a]: ["v1", "v2", "v3", "v4"] });
});

test("a use says which lineage it follows when it is written, and only when that is known (I9049)", () => {
  const { a, b, set, step } = twoAdds();
  set(1, 2);
  const m1 = step(null).module;
  const none: Code = { nodes: {}, defs: [] };
  const caller = (m: Module, v: Id) => { const { own } = callerOf(m, v); return { own, at: nodeIds(own.nodes).find((id) => pointsAt(own.nodes[id]).includes(v))! }; };
  // Its version is A's alone: A.
  const first = caller(m1, m1.lineages![a][0]);
  assert.deepEqual(followsTaken(first.own, none, [m1]), { [first.at]: a });
  assert.equal(followsTaken(first.own, none, [m1], { [first.at]: a }), null);
  // B's next is A's first: offered under B's name, so a new use of it is B's.
  set(3, 1);
  const m = step(m1).module, both = m.lineages![b][1];
  assert.equal(m.names[both], "B");
  const use = caller(m, both);
  assert.deepEqual(followsTaken(use.own, none, [m]), { [use.at]: b });
  // One that was there and never said stays unsaid.
  assert.equal(followsTaken(use.own, use.own, [m]), null);
  // A second use beside one that follows A follows A as well, and beside one
  // that never said, nothing.
  const more = caller(m, both), two: Code = { nodes: { ...use.own.nodes, ...more.own.nodes }, defs: [...use.own.defs, ...more.own.defs] };
  assert.notEqual(more.at, use.at);
  assert.deepEqual(followsTaken(two, use.own, [m], { [use.at]: a }), { [use.at]: a, [more.at]: a });
  assert.equal(followsTaken(two, use.own, [m]), null);
  // The store keeps it.
  assert.deepEqual(storeTaken(null, [m], use.own, none, () => use.own)!.follows, { [use.at]: b });
});

test("a published definition that is changed no longer matches its name", () => {
  const map = prelude("map");
  const lit = subtree(PRELUDE.code, prelude("sum")).find((id) => PRELUDE.code.nodes[id].kind === "lit")!;
  const tampered: Module = structuredClone(PRELUDE);
  tampered.code.nodes[lit] = { ...tampered.code.nodes[lit], value: 1 } as never;
  assert.match(verify(tampered, CORE)!, /sum was changed after it was published/);
  // Publishing into the same file keeps the old versions, so the way out is
  // a new file (I9043).
  assert.match(verify(tampered, CORE)!, /Publish it to a new module file \(ters publish -o\), which starts its history again/);
  const stray: Module = structuredClone(PRELUDE);
  stray.code.nodes["@zzz"] = { id: "@zzz", kind: "hole" };
  assert.match(verify(stray, CORE)!, /belongs to no definition/);
  const wrongPin: Module = structuredClone(PRELUDE);
  wrongPin.pins[map] = wrongPin.pins[prelude("sum")];
  assert.match(verify(wrongPin, CORE, true)!, /map isn't pinned to its type/);
});

test("two people who publish the same function publish the same nodes, so their code merges", () => {
  const author = (names: [string, string, string]) => {
    const k = new Lang();
    const f = k.def(names[0]);
    k.define(f, k.fn([names[1], names[2]], (x, y) => k.call(B.add, k.call(B.mul, x, x), y)));
    const p = publish(merge(CORE, k.code), k.names, [f], CORE);
    assert.ok(p.ok);
    return p;
  };
  const a = author(["square plus", "x", "y"]), b = author(["sqp", "a", "b"]);
  if (!a.ok || !b.ok) return;
  assert.deepEqual(a.published, b.published);
  for (const id of subtree(a.code, a.published[0])) assert.deepEqual(a.code.nodes[id], b.code.nodes[id]);
  merge(a.code, b.code); // no clash
  // Drafts with the same content still have different ids, and do clash
  // only when one id names two different nodes.
  const c = new Lang(); c.define(c.def("f"), c.lit(1));
  const d = structuredClone(c.code); d.nodes[d.defs[0]] = { ...d.nodes[d.defs[0]], body: null } as never;
  assert.throws(() => merge(c.code, d), MergeClash);
});

test("publishing needs finished definitions, and takes what they use with them", () => {
  const k = new Lang();
  const helper = k.def("helper"), main = k.def("uses helper");
  k.define(helper, k.fn(["x"], (x) => k.call(B.mul, x, k.lit(2))));
  k.define(main, k.fn(["x"], (x) => k.call(helper, x)));
  const p = publish(merge(CORE, k.code), k.names, [main], CORE);
  assert.ok(p.ok);
  if (p.ok) {
    assert.equal(p.published.length, 2);
    assert.ok(p.published.every(isPublished));
    assert.equal(p.names[p.rename.get(helper)!], "helper");
    assert.equal(p.code.defs.filter(isPublished).length, 2);
  }
  const h = new Lang();
  const unfinished = h.def("unfinished");
  h.define(unfinished, h.fn(["x"], () => h.hole()));
  const r = publish(merge(CORE, h.code), h.names, [unfinished], CORE);
  assert.ok(!r.ok && /has a hole/.test(r.reason));
});

test("publishing refuses two definitions of one content under different names (L223)", () => {
  const k = new Lang();
  const twice = (name: string) => { const d = k.def(name); k.define(d, k.fn(["x"], (x) => k.call(INT_OPS.add, x, k.int(1)))); return d; };
  const a = twice("one more"), b = twice("successor");
  const p = publish(merge(CORE, k.code), k.names, [a, b], CORE);
  assert.ok(!p.ok && /one more and successor have the same content/.test(p.reason));
  const same = new Lang();
  const c = same.def("one more"); same.define(c, same.fn(["x"], (x) => same.call(INT_OPS.add, x, same.int(1))));
  const d = same.def("one more"); same.define(d, same.fn(["x"], (x) => same.call(INT_OPS.add, x, same.int(1))));
  assert.ok(publish(merge(CORE, same.code), same.names, [c, d], CORE).ok);
});

test("the examples use the prelude instead of carrying their own copies", () => {
  for (const name of ["queens", "algebra", "calculus", "backwards", "relations", "physics"]) {
    const p = loadProgram(join(root, "examples", name));
    const own = new Set(p.own.defs.map((d) => p.pres.names[d]));
    for (const lib of ["for each", "map", "keep", "show numbers"]) assert.ok(!own.has(lib), `${name} still has its own ${lib}`);
    assert.ok(nodeValues(p.own.nodes).some((n) => n.kind === "ref" && isPublished(n.target)), `${name} uses nothing published`);
    assert.deepEqual(infer(p.code, p.pres.names, undefined, checkOptions).errors, [], name);
  }
  // and still run
  const q = loadProgram(join(root, "examples", "queens"));
  const lines: string[] = [];
  runMain(q.code, infer(q.code, q.pres.names), q.named("main"), { print: (s) => lines.push(s), names: q.pres.names });
  assert.match(lines[0], /first solution for 8: 3 1 6 2 5 7 4 0/);
});

test("adopt: a copy of a library function becomes a reference to it, and its names stay only where they differ", () => {
  const k = new Lang();
  const { map } = listHelpers(k);
  const main = k.def("main");
  k.define(main, k.thunk(() => k.call(map, k.list(k.lit(1), k.lit(2)), k.fn(["n"], (n) => k.call(B.mul, n, n)))));
  const names = { ...k.names, [map]: "transform" };
  const r = adopt(merge(LIBRARY.code, k.code), names, LIBRARY);
  assert.equal(r.adopted.length, 4);
  assert.ok(!r.code.defs.includes(map));
  assert.equal(r.names[prelude("map")], "transform");
  assert.equal(r.names[prelude("keep")], undefined);
  const info = infer(r.code, baseNames(r.names));
  assert.deepEqual(info.errors, []);
});

// A type is adopted only under the library's name (I578): chomsky's Edge
// record has the shape of the cases module's Collation tailoring, and
// typeset's Totals of another of its types, but each is its own type, as
// sameAs keeps them apart. build.ts rewrote both programs on every run.
test("adopt leaves a program's record of a library type's shape, named otherwise, its own (I578)", () => {
  for (const dir of [join(root, "examples", "chomsky"), join(root, "..", "compiler", "gaps", "typeset")]) {
    const p = loadProgram(dir);
    const r = adopt(p.code, p.pres.names, LIBRARY);
    assert.deepEqual(r.adopted.filter((d) => !isPublished(d)), [], dir);
  }
});

test("sameAs: a draft with a library definition's hash, or another draft's, is shown as the same, and stops on an edit (SHARING.md §7)", () => {
  const k = new Lang();
  const { map } = listHelpers(k);
  const square = k.def("square"), sq = k.def("sq"), cube = k.def("cube");
  k.define(square, k.fn(["n"], (n) => k.call(B.mul, n, n)));
  k.define(sq, k.fn(["x"], (x) => k.call(B.mul, x, x)));
  k.define(cube, k.fn(["x"], (x) => k.call(B.mul, x, k.call(B.mul, x, x))));
  const code = merge(LIBRARY.code, k.code);
  const same = sameAs(code, LIBRARY);
  // Names don't enter the hash: the copy of map is the prelude's map.
  assert.deepEqual(same.get(map)?.library, [prelude("map")]);
  assert.deepEqual(same.get(square)?.drafts, [sq]);
  assert.deepEqual(same.get(sq)?.drafts, [square]);
  assert.equal(same.get(cube), undefined);
  // Nothing is merged: the drafts are still there.
  assert.ok(code.defs.includes(map) && code.defs.includes(sq));
  // Edited into x + x, sq matches nothing, and square nothing either.
  const lam = code.nodes[(code.nodes[sq] as NodeOf<"def">).body!] as NodeOf<"lambda">;
  const op = (code.nodes[lam.body] as Call).fn;
  const edited = { ...code, nodes: withNodes(code.nodes, { [op]: { ...code.nodes[op], target: B.add } as Node }) };
  const after = sameAs(edited, LIBRARY);
  assert.equal(after.get(sq), undefined);
  assert.equal(after.get(square), undefined);
});

// L131 (PORTS-2026-11-01.md §7): the same body with its inputs in another
// order is found, beside the exact matches, and said so; the exact hash
// still tells the two orders apart.
test("sameUpToOrder: a draft that is another with its inputs swapped is found, and said so", () => {
  const k = new Lang();
  const over = k.def("over"), under = k.def("under"), again = k.def("over again"), self = k.def("countdown");
  k.define(over, k.fn(["a", "b"], (a, b) => k.call(B.div, a, k.call(B.add, b, k.lit(1)))));
  k.define(under, k.fn(["b", "a"], (b, a) => k.call(B.div, a, k.call(B.add, b, k.lit(1)))));
  k.define(again, k.fn(["x", "y"], (x, y) => k.call(B.div, x, k.call(B.add, y, k.lit(1)))));
  k.define(self, k.fn(["n", "m"], (n, m) => k.call(self, m, n)));
  const code = merge(LIBRARY.code, k.code), names = { ...LIBRARY.names, ...k.names };
  const exact = sameAs(code, LIBRARY), swapped = sameUpToOrder(code, LIBRARY);
  assert.deepEqual(exact.get(over)?.drafts, [again]);
  assert.deepEqual(swapped.get(over)?.drafts, [under]);
  assert.deepEqual(swapped.get(under)?.drafts, [over, again]);
  assert.equal(swapped.get(again)?.drafts.includes(over), false);
  const memo = new Map<string, string>();
  assert.equal(orderFreeHash(code, over, memo), orderFreeHash(code, under, memo));
  // A recursive one would need its own calls reordered too: left out.
  assert.equal(orderFreeHash(code, self, memo), null);
  const lines = sameLines(code, names, LIBRARY);
  assert.ok(lines.includes("`under` is the same as `over` (yours) and `over again` (yours) with its inputs or operands in another order"), lines.join("\n"));
  assert.ok(lines.includes("`over` is the same as `over again` (yours)"), lines.join("\n"));
});

test("sameUpToOrder: + and Float64's · are sorted, the generic · and − aren't (L132)", () => {
  const k = new Lang();
  const one = k.def("sum of squares"), two = k.def("squares summed"), scaled = k.def("scaled"), scaledToo = k.def("scaled too"), less = k.def("less"), more = k.def("more");
  k.define(one, k.fn(["x", "y"], (x, y) => k.call(ARITH.add, k.call(B.mul, x, x), k.call(B.mul, y, y))));
  k.define(two, k.fn(["x", "y"], (x, y) => k.call(ARITH.add, k.call(B.mul, y, y), k.call(B.mul, x, x))));
  // A matrix's · doesn't commute: m·2 and 2·m stay two definitions.
  k.define(scaled, k.fn(["m"], (m) => k.call(ARITH.mul, m, k.lit(2))));
  k.define(scaledToo, k.fn(["m"], (m) => k.call(ARITH.mul, k.lit(2), m)));
  k.define(less, k.fn(["x"], (x) => k.call(ARITH.sub, x, k.lit(1))));
  k.define(more, k.fn(["x"], (x) => k.call(ARITH.sub, k.lit(1), x)));
  const code = merge(LIBRARY.code, k.code), names = { ...LIBRARY.names, ...k.names };
  const found = sameUpToOrder(code, LIBRARY);
  assert.deepEqual(found.get(one)?.drafts, [two]);
  assert.deepEqual(found.get(two)?.drafts, [one]);
  for (const d of [scaled, scaledToo, less, more]) assert.equal(found.get(d)?.drafts.length ?? 0, 0, names[d]);
  assert.ok(sameLines(code, names, LIBRARY).includes("`sum of squares` is the same as `squares summed` (yours) with its inputs or operands in another order"));
  // The exact hash keeps the order the author wrote.
  assert.equal(sameAs(code, LIBRARY).has(one), false);
});

// R14 §4: only the library's definitions shaped like a draft are hashed,
// so a shape must be the same wherever the hash is: drafts swapped and
// sorted as above, and the library's definitions of one hash.
test("sameAs: one hash, or one up to order, is one shape", () => {
  const k = new Lang();
  const one = k.def("sum of squares"), two = k.def("squares summed"), over = k.def("over"), under = k.def("under");
  k.define(one, k.fn(["x", "y"], (x, y) => k.call(ARITH.add, k.call(B.mul, x, x), k.call(B.mul, y, y))));
  k.define(two, k.fn(["x", "y"], (x, y) => k.call(ARITH.add, k.call(B.mul, y, y), k.call(B.mul, x, x))));
  k.define(over, k.fn(["a", "b"], (a, b) => k.call(B.div, a, k.call(B.add, b, k.lit(1)))));
  k.define(under, k.fn(["b", "a"], (b, a) => k.call(B.div, a, k.call(B.add, b, k.lit(1)))));
  const code = merge(LIBRARY.code, k.code);
  assert.equal(shapeOf(code, one), shapeOf(code, two));
  assert.equal(shapeOf(code, over), shapeOf(code, under));
  assert.notEqual(shapeOf(code, one), shapeOf(code, over));
  const lib = LIBRARY.code, defs = lib.defs.filter((d) => { const n = lib.nodes[d]; return n?.kind === "def" && n.body !== null && lib.nodes[n.body]?.kind !== "typedef"; });
  const memo = hashes(lib, defs), seen = new Map<string, string>();
  for (const d of defs) {
    for (const h of [memo.get(d)!, "free " + orderFreeHash(lib, d, memo)]) {
      if (h === "free null") continue;
      if (seen.has(h)) assert.equal(seen.get(h), shapeOf(lib, d), LIBRARY.names[d]);
      else seen.set(h, shapeOf(lib, d));
    }
  }
});

test("a pin holds a definition's type: a change that breaks it is an error there, not at the callers", () => {
  const k = new Lang();
  const area = k.def("area"), user = k.def("user");
  k.define(area, k.fn(["r"], (r) => k.call(B.mul, r, r)));
  k.define(user, k.thunk(() => k.call(B.add, k.call(area, k.lit(2)), k.lit(1))));
  const code = merge(CORE, k.code);
  const before = infer(code, k.names);
  const pins = pinsOf(before, [area]);
  // the body now returns text
  const body = (code.nodes[area] as { body: Id }).body;
  const lam = code.nodes[body] as { body: Id };
  const changed: Code = { nodes: withNodes(code.nodes, { [lam.body]: { id: lam.body, kind: "lit", value: "big" } }), defs: code.defs };
  const unpinned = infer(changed, k.names);
  assert.ok(unpinned.errors.some((e) => subtree(changed, user).includes(e.id)), "without a pin the caller breaks");
  const pinned = infer(changed, baseNames(k.names), undefined, { pins });
  assert.equal(pinned.errors.length, 1);
  assert.equal(pinned.errors[0].id, area);
  assert.match(pinned.errors[0].message, /area is pinned to \(Float64\) -> Float64, and this makes it \(a\) -> Text/);
  // A body more general than its pin is fine: the pin promises less.
  const id: Code = { nodes: withNodes(code.nodes, { [lam.body]: { id: lam.body, kind: "ref", target: (code.nodes[body] as { params: Id[] }).params[0] } }), defs: code.defs };
  assert.deepEqual(infer(id, k.names, undefined, { pins }).errors, []);
  // Doing more than the pin allows is not.
  const prints: Code = { nodes: withNodes(code.nodes, { [lam.body]: { id: lam.body, kind: "call", fn: "p.f", args: [] }, "p.f": { id: "p.f", kind: "ref", target: S.fail } }), defs: code.defs };
  assert.match(infer(prints, k.names, undefined, { pins }).errors[0]?.message ?? "", /pinned/);
});

// Checking stops at pins (L215d1, check-cache.ts): an edit inside a pinned
// definition that keeps its type checks only its group again, since its
// callers' keys hold its pin; an edit that changes a type checks its
// callers too, and the kept check finds what a whole one finds.
test("checking stops at pins: an edit inside a pinned definition checks only it again", () => {
  const p = loadProgram(join(root, "examples", "algebra"));
  const full = infer(p.code, p.pres.names, undefined, checkOptions);
  const evaluate = p.named("evaluate");
  const pins = { ...checkOptions.pins, ...pinsOf(full, p.own.defs.filter((d) => full.schemes.has(d))) };
  const cache = new CheckCache();
  const opts = { ...checkOptions, pins, cache };
  infer(p.code, p.pres.names, undefined, opts);
  // an edit that keeps the type: a number literal inside evaluate
  const lit = subtree(p.code, evaluate).find((id) => p.code.nodes[id].kind === "lit" && typeof (p.code.nodes[id] as { value: unknown }).value === "number")!;
  const code = { nodes: withNodes(p.code.nodes, { [lit]: { ...p.code.nodes[lit], value: 7 } as never }), defs: p.code.defs };
  const misses = cache.misses;
  const kept = infer(code, p.pres.names, undefined, opts);
  assert.equal(cache.misses - misses, 1);
  assert.deepEqual(kept.errors, infer(code, p.pres.names, undefined, { ...checkOptions, pins }).errors);
  // An edit that changes a type does reach the callers.
  const k = new Lang(LIBRARY.code);
  const f = k.def("f"), g = k.def("g"), h = k.def("h");
  k.define(f, k.fn(["x"], (x) => x));
  k.define(g, k.fn(["x"], (x) => k.call(INT_OPS.add, k.call(f, x), k.int(1))));
  k.define(h, k.thunk(() => k.call(g, k.int(1))));
  const c0 = base(k.code), names = baseNames(k.names);
  const cache2 = new CheckCache();
  infer(c0, names, undefined, { ...checkOptions, cache: cache2 });
  const fl = ((c0.nodes[(c0.nodes[f] as { body: Id }).body]) as { body: Id }).body;
  const c1: Code = { nodes: withNodes(c0.nodes, { [fl]: { id: fl, kind: "lit", value: "text" } }), defs: c0.defs };
  const m2 = cache2.misses;
  const r = infer(c1, names, undefined, { ...checkOptions, cache: cache2 });
  assert.ok(cache2.misses - m2 >= 2, "f and g are checked again");
  assert.deepEqual(r.errors.map((e) => e.id).sort(), infer(c1, names, undefined, checkOptions).errors.map((e) => e.id).sort());
});

test("a module's helpers are used where they are, and never offered in the palette", () => {
  const k = new Lang(LIBRARY.code);
  const main = k.def("main");
  k.define(main, k.thunk(() => k.hole()));
  const code = base(k.code);
  const names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  const hole = nodeValues(k.code.nodes).find((n) => n.kind === "hole")!.id;
  const offered = new Set(fillings(code, info, hole).flatMap((f) => ("target" in f ? [f.target] : [])));
  assert.ok(offered.has(prelude("reverse")));
  assert.ok(!offered.has(prelude("reverse onto")));
  // reverse, which uses the helper, works
  const k2 = new Lang(LIBRARY.code);
  const m2 = k2.def("main");
  k2.define(m2, k2.thunk(() => k2.call(S.print, k2.call(SHOW_ANY, k2.call(prelude("reverse"), k2.list(k2.int(1), k2.int(2), k2.int(3)))))));
  const c2 = base(k2.code);
  const out: string[] = [];
  runMain(c2, infer(c2, baseNames(k2.names), undefined, checkOptions), m2, { print: (s) => out.push(s) });
  assert.deepEqual(out, ["[3, 2, 1]"]);
});

test("upgrade moves a program to a new version only when the type is the same", () => {
  // a second sum, folding the other way: same type (generic, as the
  // prelude's is since L136), different hash
  const k = new Lang(LIBRARY.code);
  const sum2 = k.def("sum");
  k.define(sum2, k.fn(["numbers"], (xs) => k.fold(xs, [
    { variant: NIL, names: [], body: () => k.lit(0) },
    { variant: CONS, names: ["n", "rest"], results: [null, "r"], body: ([n], [, r]) => k.call(ARITH.add, r!, n) },
  ])));
  const half = k.def("half");
  k.define(half, k.fn(["x"], (x) => k.call(B.div, x, k.lit(2))));
  const main = k.def("main");
  k.define(main, k.thunk(() => k.call(S.print, k.call(S.show, k.call(prelude("sum"), k.list(k.lit(1), k.lit(2)))))));
  const p = publish(base(k.code), k.names, [sum2, half], CORE);
  assert.ok(p.ok);
  if (!p.ok) return;
  const pins = { ...LIBRARY.pins, ...p.pins };
  const to = p.rename.get(sum2)!;
  const up = upgrade(p.code, prelude("sum"), to, pins);
  assert.ok(up.ok, up.ok ? "" : (up as { reason?: string }).reason);
  if (up.ok) {
    // main's use, and the library's own (the signals module's DFT sums).
    const inLibrary = nodeValues(LIBRARY.code.nodes).filter((n) => !n.id.startsWith(prelude("sum")) && JSON.stringify(n).includes(`"${prelude("sum")}"`)).length;
    assert.equal(up.uses, 1 + inLibrary);
    const out: string[] = [];
    runMain(up.code, infer(up.code), main, { print: (s) => out.push(s) });
    assert.deepEqual(out, ["3"]);
  }
  const no = upgrade(p.code, prelude("sum"), p.rename.get(half)!, pins, baseNames(p.names));
  assert.ok(!no.ok && /type changed from \(List a\) -> a where a is a Number to \(Float64\) -> Float64/.test(no.reason));
});

// SHARING.md §2 (L111): a new version takes an old one's place when its pin
// is at least as general, so a program on it can't break.
test("a program moves onto a newer version whose pin is at least as general, and stays on one whose pin is narrower (L111)", () => {
  const k = new Lang(LIBRARY.code);
  const twice = k.def("twice");
  const narrow = () => k.fn(["x"], (x) => k.call(B.mul, x, k.lit(2)));
  k.define(twice, narrow());
  const step = (prev: Module | null) => { const r = publishVersion(prev, "doubling", base(k.code), baseNames(k.names), [twice], LIBRARY.code, LIBRARY.pins); assert.ok(r.ok); return r.module; };
  const m1 = step(null), v1 = m1.exports[0];
  // Version 2: the generic +, for every number type.
  k.define(twice, k.fn(["x"], (x) => k.call(ARITH.add, x, x)));
  const m2 = step(m1), v2 = m2.exports[0];
  assert.ok(atLeastAsGeneral(m2.pins[v2], m1.pins[v1]));
  assert.ok(!atLeastAsGeneral(m1.pins[v1], m2.pins[v2]));
  const bob = new Lang(merge(LIBRARY.code, m2.code));
  const main = bob.def("main");
  bob.define(main, bob.thunk(() => bob.call(v1, bob.lit(4))));
  const up = upgradeOwn(bob.code, [m2]);
  assert.deepEqual(up.moved.map((x) => [x.from, x.to]), [[v1, v2]]);
  assert.ok(nodeValues(up.own.nodes).some((n) => n.kind === "ref" && n.target === v2));
  // Version 3: Float64 only again, narrower than version 2: a program on 2 stays.
  k.define(twice, k.fn(["x"], (x) => k.call(B.add, x, x)));
  const m3 = step(m2);
  const stays = upgradeOwn(up.own, [m3], baseNames(m3.names));
  assert.deepEqual(stays.moved, []);
  assert.match(stays.refused[0].reason, /type changed from/);
});

// SHARING.md §5 (L112): a program's names are its own copy. The author's
// renames are one question for the upgrade; the program's renames win.
test("after an upgrade the program keeps its names: the author's renames are said once and taken only when asked (L112)", () => {
  const k = new Lang(LIBRARY.code);
  const sq = k.def("square");
  k.define(sq, k.fn(["x"], (x) => k.call(B.mul, x, x)));
  const step = (prev: Module | null) => { const r = publishVersion(prev, "shapes", base(k.code), baseNames(k.names), [sq], LIBRARY.code, LIBRARY.pins); assert.ok(r.ok); return r.module; };
  const m1 = step(null), v1 = m1.exports[0];
  k.define(sq, k.fn(["x"], (x) => k.call(ARITH.mul, x, x)));
  k.names[sq] = "squared";
  const m2 = step(m1), v2 = m2.exports[0];
  const moved = [{ from: v1, to: v2, uses: 1 }];
  const kept = upgradeNames(moved, [m2], { main: "main" });
  assert.deepEqual(kept.renamed, [{ from: "square", to: "squared" }]);
  assert.equal(kept.names[v2], "square");
  assert.equal(upgradeNames(moved, [m2], {}, true).names[v2], undefined, "taken: the module's name shows");
  // A name the program gave itself stays, and isn't asked about.
  const mine = upgradeNames(moved, [m2], { [v1]: "area" }, true);
  assert.equal(mine.names[v2], "area");
  assert.deepEqual(mine.renamed, []);
});

// SHARING.md §4b (L115): the project keeps every version it has used, so it
// runs when the module is gone, and can go back.
test("a program's store keeps every version it used: it runs without the module, and goes back a version (L115)", () => {
  const k = new Lang(LIBRARY.code);
  const twice = k.def("twice");
  k.define(twice, k.fn(["x"], (x) => k.call(ARITH.add, x, x)));
  const step = (prev: Module | null) => { const r = publishVersion(prev, "doubling", base(k.code), baseNames(k.names), [twice], LIBRARY.code, LIBRARY.pins); assert.ok(r.ok); return r.module; };
  const m1 = step(null), v1 = m1.exports[0];
  k.define(twice, k.fn(["x"], (x) => k.call(ARITH.add, k.call(ARITH.add, x, x), k.lit(0))));
  const m2 = step(m1), v2 = m2.exports[0];
  const bob = new Lang(merge(LIBRARY.code, m2.code));
  const main = bob.def("main");
  bob.define(main, bob.thunk(() => bob.call(S.print, bob.call(SHOW_ANY, bob.call(v1, bob.lit(21))))));
  const up = upgradeOwn(bob.code, [m2]);
  const store = addToStore(addToStore(null, bob.code, [m2]), up.own, [m2]);
  assert.deepEqual(Object.values(store.lineages!), [[v1, v2]]);
  assert.equal(verify(store, LIBRARY.code, true), null);
  // The module gone: the program runs from its store.
  const run = (own: Code) => { const code = base(merge(store.code, own)); const out: string[] = []; runMain(code, infer(code, baseNames(bob.names), undefined, checkOptions), main, { print: (x) => out.push(x) }); return out; };
  assert.deepEqual(run(up.own), ["42"]);
  // And back to version 1.
  assert.equal(previousVersion(store, v2), v1);
  const back = upgrade(merge(store.code, up.own), v2, v1, store.pins);
  assert.ok(back.ok);
  const own = { nodes: Object.fromEntries(nodeEntries(back.code.nodes).filter(([id]) => up.own.nodes[id])), defs: up.own.defs };
  assert.ok(nodeValues(own.nodes).some((n) => n.kind === "ref" && n.target === v1));
  assert.deepEqual(run(own), ["42"]);
});

// SHARING.md §2 (L17): a module's type that changes its fields comes with
// its author's migration, and a program on the old version is moved
// through it: what it builds is migrated, what it reads is the new field.
test("a program on a type whose fields changed moves through the author's migration (L17)", () => {
  const k = new Lang(LIBRARY.code);
  const P = k.type("Point", [], [["point", [["x", () => k.tref(NUMBER)], ["y", () => k.tref(NUMBER)]]]]);
  const norm = k.def("norm");
  const sq = (a: Id) => k.call(B.mul, a, a);
  k.define(norm, k.fn(["p"], (p) => k.call(B.add, sq(k.call(P.f["point.x"], p)), sq(k.call(P.f["point.y"], p)))));
  const step = (prev: Module | null, defs: Id[]) => { const r = publishVersion(prev, "points", base(k.code), baseNames(k.names), defs, LIBRARY.code, LIBRARY.pins); assert.ok(r.ok, r.ok ? "" : r.reason); return r.module; };
  const m1 = step(null, [P.def, norm]);
  const at1 = (name: string) => m1.code.defs.concat(nodeIds(m1.code.nodes)).find((d) => m1.names[d] === name)!;
  const [point1, x1, y1, norm1] = [at1("point"), at1("x"), at1("y"), at1("norm")];
  // Version 2: a third field, and its migration.
  (k as unknown as { known: Code }).known = merge((k as unknown as { known: Code }).known, m1.code);
  const P2 = k.type("Point next", [], [["point", [["x", () => k.tref(NUMBER)], ["y", () => k.tref(NUMBER)], ["z", () => k.tref(NUMBER)]]]]);
  k.code.nodes[P.def] = { ...k.code.nodes[P.def], body: (k.code.nodes[P2.def] as NodeOf<"def">).body } as Node;
  k.code.defs = k.code.defs.filter((d) => d !== P2.def);
  k.define(norm, k.fn(["p"], (p) => k.call(B.add, k.call(B.add, sq(k.call(P2.f["point.x"], p)), sq(k.call(P2.f["point.y"], p))), sq(k.call(P2.f["point.z"], p)))));
  const migrate = k.def("point from version 1");
  k.define(migrate, k.fn(["p"], (p) => k.call(P2.v.point, k.call(x1, p), k.call(y1, p), k.lit(0))));
  const m2 = step(m1, [P.def, norm, migrate]);
  // Bob builds a point and reads its x on version 1.
  const bob = new Lang(merge(LIBRARY.code, m2.code));
  const main = bob.def("main");
  const pt = () => bob.call(point1, bob.lit(3), bob.lit(4));
  bob.define(main, bob.thunk(() => bob.call(S.print, bob.call(SHOW_ANY, bob.list(bob.call(norm1, pt()), bob.call(x1, pt()))))));
  const up = upgradeOwn(bob.code, [m2], baseNames(m2.names));
  assert.deepEqual(up.refused, []);
  assert.equal(up.moved.length, 2);
  const code = base(merge(m2.code, up.own));
  const info = infer(code, baseNames(m2.names, bob.names), undefined, checkOptions);
  assert.deepEqual(info.errors, []);
  const out: string[] = [];
  runMain(code, info, main, { print: (x) => out.push(x) });
  assert.deepEqual(out, ["[25, 3]"]);
  // Without a migration it stays, saying why.
  const m2bare = { ...m2, exports: m2.exports.filter((d) => m2.names[d] !== "point from version 1") };
  assert.match(upgradeOwn(bob.code, [m2bare], baseNames(m2.names)).refused[0].reason, /no migration/);
});

test("a saved file lists what it uses from modules, and opening it without them says which", async () => {
  const { toFile, fromFile } = await import("../src/files.ts");
  const k = new Lang(LIBRARY.code);
  const main = k.def("main");
  k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.call(prelude("length"), k.list(k.lit(1)))))));
  const code = base(k.code);
  const text = toFile({ title: "Uses length", typed: true, code, names: k.names, descriptive: {}, comments: {}, layout: { known: {} }, examples: {} }, LIBRARY.code);
  const file = JSON.parse(text);
  assert.equal(file.version, 2);
  assert.deepEqual(Object.values(file.needs), ["length from prelude"]);
  assert.equal(nodeIds(file.code.nodes).filter(isPublished).length, 0);
  const opened = fromFile(text, () => LIBRARY.code);
  assert.ok(!("error" in opened));
  const without = fromFile(text, () => CORE);
  assert.ok("error" in without && /uses length from prelude, which isn't in any module loaded here/.test(without.error));
});

// A solve given its function's result names the port "out", which is not
// a node: the file must still open.
test("a saved program that solves a function from its result opens again", async () => {
  const { toFile, fromFile } = await import("../src/files.ts");
  const k = new Lang(LIBRARY.code);
  const double = k.def("double");
  k.define(double, k.fn(["x"], (x) => k.call(B.mul, x, k.lit(2))));
  const [x] = (k.code.nodes[(k.code.nodes[double] as { body: Id }).body] as { params: Id[] }).params;
  const half = k.def("half");
  k.define(half, k.fn(["y"], (y) => k.solve(double, { out: y }, { [x]: "x" }, (b) => b[x])));
  const text = toFile({ title: "Half", typed: true, code: base(k.code), names: k.names, descriptive: {}, comments: {}, layout: { known: {} }, examples: {} }, LIBRARY.code);
  const opened = fromFile(text, () => LIBRARY.code);
  assert.ok(!("error" in opened), "error" in opened ? opened.error : "");
});

test("the editor refuses an edit that would change published code", async () => {
  const { changesPublished } = await import("../../editor/typed.ts");
  const code = base({ nodes: {}, defs: [] });
  assert.equal(changesPublished(code), null);
  const lit = subtree(code, prelude("length")).find((id) => code.nodes[id].kind === "lit")!;
  assert.equal(changesPublished({ nodes: withNodes(code.nodes, { [lit]: { ...code.nodes[lit], value: 5 } as never }), defs: code.defs }), prelude("length"));
});

// E254: a saved file carries the modules it uses beyond the library and
// its store; opened where its module has a newer version of what it uses,
// it is offered the move, kept once it checks and runs.
test("a saved file using version 1 of a module's definition, opened with version 2 there, moves onto it (E254)", async () => {
  const { toFile, fromFile, fileModules, upgradeFile, versionOf } = await import("../src/files.ts");
  const k = new Lang(LIBRARY.code);
  const twice = k.def("twice");
  k.define(twice, k.fn(["x"], (x) => k.call(B.mul, x, k.lit(2))));
  const step = (prev: Module | null) => { const r = publishVersion(prev, "doubling", base(k.code), baseNames(k.names), [twice], LIBRARY.code, LIBRARY.pins); assert.ok(r.ok); return r.module; };
  const m1 = step(null), v1 = m1.exports[0];
  k.define(twice, k.fn(["x"], (x) => k.call(ARITH.add, x, x)));
  const m2 = step(m1), v2 = m2.exports[0];
  // Saved on version 1, with the module as it is now.
  const bob = new Lang(merge(LIBRARY.code, m2.code));
  const main = bob.def("main");
  bob.define(main, bob.thunk(() => bob.call(S.print, bob.call(SHOW_ANY, bob.call(v1, bob.lit(21))))));
  const text = toFile({ title: "Doubles", typed: true, code: base(bob.code), names: bob.names, descriptive: {}, comments: {}, layout: { known: {} }, examples: {}, modules: [m2] }, LIBRARY.code);
  const saved = JSON.parse(text);
  assert.equal(nodeIds(saved.code.nodes).filter(isPublished).length, 0, "the module's nodes are in its module, not the program's own");
  assert.deepEqual(Object.values(saved.needs), ["twice from doubling"]);
  const opened = fromFile(text, () => LIBRARY.code);
  assert.ok(!("error" in opened), "error" in opened ? opened.error : "");
  assert.ok(opened.code.nodes[v2], "the module's code is there");
  assert.equal(versionOf(fileModules(opened.file), v1), 1);
  const own = opened.file.code;
  const run = (o: Code) => { const code = base(merge(m2.code, o)); const info = infer(code, baseNames(m2.names, bob.names), undefined, checkOptions); if (info.errors.length) return { error: info.errors[0].message }; const out: string[] = []; runMain(code, info, main, { print: (x) => out.push(x) }); return { out }; };
  const up = upgradeFile(own, opened.file, bob.names, (o) => { const r = run(o); return "error" in r ? r.error ?? "error" : null; });
  assert.ok(up.ok, up.ok ? "" : up.reason);
  assert.deepEqual(up.moved.map((x) => [x.from, x.to, versionOf([m2], x.to)]), [[v1, v2, 2]]);
  assert.deepEqual(run(up.own), { out: ["42"] });
  assert.deepEqual(Object.values(up.store.lineages!), [[v1, v2]]);
  // Saved again: the store goes with it, and opens.
  const again = fromFile(toFile({ title: "Doubles", typed: true, code: { nodes: withNodes(opened.code.nodes, up.own.nodes), defs: opened.code.defs }, names: up.names, descriptive: {}, comments: {}, layout: { known: {} }, examples: {}, modules: [m2], store: up.store }, LIBRARY.code), () => LIBRARY.code);
  assert.ok(!("error" in again) && again.file.store && !upgradeFile(again.file.code, again.file, up.names, () => null).ok, "nothing more to upgrade");
  // A check that fails keeps it where it was.
  const kept = upgradeFile(own, opened.file, bob.names, () => "main fails");
  assert.ok(!kept.ok && kept.reason === "main fails");
  // A module that isn't what it says is refused.
  const bad = JSON.parse(text);
  bad.modules[0].code.nodes[v2] = { ...bad.modules[0].code.nodes[v2], body: bad.modules[0].code.nodes[v1].body };
  const r = fromFile(JSON.stringify(bad), () => LIBRARY.code);
  assert.ok("error" in r && /its module doubling/.test(r.error), "error" in r ? r.error : "opened");
});
