import { nodesOfKindIn, children, type Code, type Id, type Node, nodeValues } from "../model.ts";

// The prelude definitions the passes and the solver find by name
// (arith.ts preludeDef): fractions' and grammars' pieces, `inverse`,
// `together`, `map` and `flat map` (fuse-walks.ts; the trees module's for arrays too, C42), `keep` and `any pass`, `within reach` and `reaches` (fuse-steps.ts), a bake's decoder's (G16, BAKING.md), and the checks a printer's arms make (descent.ts), and the steps of a list used as a set (list-sets.ts). A table,
// so that a compiled program that solves doesn't carry the library (library/prelude.json, 4 MB) to look them up
// (C137d2); test/prelude-ids.test.ts checks it against the prelude.
// A library type's private constructor the solver keeps the rule of
// (relate.ts KEPT): Float32's, whose value is one a binary32 has.
// test/prelude-ids.test.ts checks it against the numbers module.
export const FLOAT32_VARIANT = "@02krlon2v897orsah3uj5pv1tl:2";
// The type a number left open is made where it holds a fraction (arith.ts
// `otherwise`), which the check asks what its operations do (infer.ts,
// I415); test/prelude-ids.test.ts checks it against library.ts.
export const RATIONAL_TYPE_ID = "@erq1bu3m1gdebubj54lbg0tv7n";

export const PRELUDE_DEFS: Readonly<Record<string, string>> = {
 "add fractions": "@ub0q9rs5ueslvltp68n4uir06e",
 "subtract fractions": "@742rd72u123rn8bbi5joeje9kc",
 "multiply fractions": "@rtrjti8un0sg0cir8eu5uok2ji",
 "divide fractions": "@0p0sbgebatsa353k3sice2jumo",
 "negate fraction": "@eppaub2taguojmq48plarj5fov",
 "power of fraction": "@jtodb430pp0flrm9becu04k7qd",
 "fraction less than": "@182j6c81nfun7a5sadds2plafu",
 "mod of fractions": "@fnsn9jkekvjk7l1os71u4k0sp7",
 "mod of ints": "@gb9f4f7vhc0km98e8qi3me99oc",
 "rational literal": "@1oifcj7epdceiptk7pi6dqjm7d",
 "spaced": "@73jvjh0jhh9419otae0ldk6jb1",
 "optional parens": "@9hjf7ci8fb8h0lvmnpjq3go6a2",
 "inverse": "@c8c8umeg8tfsrur401k166n204",
 "sort": "@ffvjl4eq3ftk38cuspridvto96",
 "reverse": "@egedg16di7hp3kq2u7ghqi8dbd",
 "repeated": "@irism94h4628kck5lvrg8jo5as",
 "whole part of fraction": "@ist8a4u0gusgkjj4k9t1g2f87c",
 "whole part of algebraic": "@bnem12ch8p37vq8m7qkp1ccmgd",
 "as fraction": "@117pvcli1limoj5jhaupu3pln1",
 "show decimals of fraction": "@h1nqedmj39sgc212sedtf058a0",
 "show decimals of int": "@sl2ll0kn1hqo9mirno42oghpno",
 "show decimals of algebraic": "@1nrqsrpjm7p78fcd3o7cqihljs",
 "show decimals": "@n8k2p29uuh2482t3t1tcqddoj0",
 "read fraction": "@bs7f05il5gq3u72pdj8roeub6u",
 "read int": "@7t6115qjeno6auoqakiebg8s60",
 "read float32": "@o7ibquru9rtcpkq2roq8ukfebn",
 "as float32": "@dhp838kpkoji1ddpgf63e6i0nt",
 "read algebraic": "@nsutgbortsmj6stutkt9tmpc6o",
 "floor of fraction": "@64vce7bonag3kbvnatsnftjci3",
 "floor of algebraic": "@oqf7og65od2jllc6c01p9ssci2",
 "round": "@9lh3ekoipmgeh52ud4kbsimfc6",
 "has key": "@lc9gr1r4jre13s5m1pu4gashgj",
 "starts with": "@31u9lao3nsinfas8l79mbl5i5j",
 "ends with": "@5spbl9n0242le2go76pak262k3",
 "contains text": "@jlusj9pahb8jugi95l7c09o6tn",
 "date text": "@3ocku6i2rgmm849mu8ptrv3osm",
 "date read": "@4qetcnooqesmt5eg06h3u6kke1",
 "time text": "@a497sm0mi6enaft1btld07p2m6",
 "time read": "@p5n63bfvt939jnuhts8a2pfckd",
 "seconds of day": "@13umq8bgl00dvfol98hcrvitg9",
 "time of seconds": "@2b5ekg52hqfr1gec79sl67hh2o",
 "day number": "@3odk99ftbkh7s97uvvv288fpqj",
 "json printed": "@lbkcgn451b4auso0nobllg552m",
 "json read": "@83dbjde226vdfqdfp8687afi3t",
 "date year": "@rh5r2fmc1rcjranmbg2ufo7qs7",
 "date of day number": "@h4rl8subbd4pecr860ov6gvbep",
 "hex of": "@eql9sok9cm4dmm6a541e48vb9d",
 "bytes of hex": "@367qg7p3tegl027lc95l3l9k18",
 "base64 of": "@ms9r2jm9h6hhtivmdh08e2npvj",
 "bytes of base64": "@1phh30fpc3tcip4tt8j9b9336p",
 "utf8 of": "@atapm06lljumhq92fumkvge5ps",
 "text of utf8": "@t9ggs0n7osdpnbqtgps9952ptl",
 "instant text": "@92cuhi7kh7uikbftkv4eamup0u",
 "instant read": "@bgsho62ni9j4hgc4vadfd8hhck",
 "duration text": "@23fc6i3gcf7dh6jl19j6sq9pbt",
 "duration read": "@b7dd4p4vfsc630jqmd32fpum4d",
 "csv printed": "@e2mg6v3g7lcjgim6558dmg1o7f",
 "csv rows": "@cts9af36tq0a7hq767qovbqpng",
 "divided or": "@no6atci7fqgfpmm1c8bj00gvg3",
 "instant at": "@t1ou64cl7avac07nm62aru3tjc",
 "merge maps": "@fib8ofgd99nagdvl5avsbqnibn",
 "add item": "@mqlp0j7psgdbb4tsh7952j5jh6",
 "flatten": "@9jf2t6u7u41ic33e26eotbapan",
 "matrix of rows": "@apiasllmenocb8teg19uuqtej5",
 "transposed": "@mhiur7jcl5cp6vc2lnqr49122n",
 "padded start": "@p9oec8ns0priahlo1970brkupl",
 "padded end": "@adaj9q1ooe34kuk98lmdsju99l",
 "has item": "@3dgh95hgsvuaeji4luu1mq1imc",
 "empty set": "@2bjqjakvffvpmuq0eckueaa9j3",
 "contains": "@cjrjs4jets8sk57qb33a3abuji",
 "value at": "@3c7r8ujk3ii28tegpnpo8f02l5",
 "drop": "@dt2075i1us8bjg5lbfu671c4g3",
 "item at": "@k8goc3glumjd1d6t7gejcpupa9",
 "after prefix": "@resu20vgihfnqi04h0qu9cnp5v",
 "copies": "@m4qu3h549ak79a6maqs1g9pc3i",
 "ascii lowercase": "@n58n0psu4gm2r12rl3bh6qp2t1",
 "ascii uppercase": "@56o2pfe0n315brvod5p69gdb1j",
 "as map": "@0g331hr3hu2cfmis11qhp41fsg",
 "as set": "@s54g8h3d0cjeq6okqqpqb3clmf",
 "set difference": "@eg6c46p7btfojen28h4gjld1np",
 "set intersection": "@81gqm8pi7ueqhtap0ol2h0nrcg",
 "smallest item": "@a6o1slg5nfaa5k649cepbhegof",
 "largest item": "@l4r9llkui0ttoje9bv6ci94m5q",
 "smallest key": "@eocjqjkkqpf37csfu127nl3mt9",
 "largest key": "@649pc2u0aim1kk4c93qokf1l54",
 "map size": "@nn39irhpmvt7ana9g9leo86a88",
 "set size": "@pqn498b0mmfeu7u24t4b02rslk",
 "remove key": "@chhe5ip7c93q4vnmukpr3ui14n",
 "remove item": "@bm180rr26nm2i4rbvv9nfare56",
 "together": "@itjv59ukquomaul72mk3k83l6d",
 "entries of": "@2ucg4r9kivjv90bmpf9s0jmp97",
 "items of": "@i5c1pt4unvtl8ib8rer8neg2lj",
 "clifford exp": "@dsqcritfkvflm6de60bkt262ss",
 "attempt": "@unfjip4h2nee7n6lfol4hj1d9c",
 "with state": "@go4eqh5o6pvomac0lnut74mvc3",
 "map": "@9902gjnadddgv3jrh6ir29nf4q",
 "flat map": "@h7nla8kekh6mepta8fskumeb6k",
 "array map": "@dom7ap03ujn65jk9krb3tv2v60",
 "array map in order": "@j58ais3q5gd77evdolu1r49i4g",
 "within reach": "@g2dkdj8j0fuvjgit9bjek588ph",
 "reaches": "@eljkn8ookbj22jg4gqb4efj9r3",
 "baked bytes": "@g1hbp8b9vbm2pc1i1l4fltj8e4",
 "baked int32 at": "@1requi9aebh4dhs7lrdh2hiros",
 "baked float32 at": "@shctligt0i36ejatl5ls2vvpps",
 "baked float64 at": "@6md7ee9in12i5kpov5sh90c3a4",
 "keep": "@17uq2ffqdsbb6kikljtkeco9v1",
 "any pass": "@7nfnenoqt4fflsckoqd4d37ei9",
 "all pass": "@ku5ojesmoico158dp65r5o0q8f",
 "first where": "@v6mnt13ndlbrsgos2r5ntqt875",
 "is letter": "@3ghl6cjivv5vaeuti6ht2gip8a",
 "is digit": "@kns2kgot84jr2lfre0vbl00j9q",
 // A list's length: never negative, and a list written out is as long as it reads (signs.ts, L262).
 "length": "@ms3a2v8ka09mr0hqvm9t2d4mq4",
 // The hash table's and the tree's own (map-tree.ts): a fold counting into a Map (C42h, compiler/src/fold-chunks.ts).
 "table update at": "@2f49k3phcb0lql07k7s8lsddrt",
 "empty table map": "@2ac3041v7ff1m3s6jg9dv2mlr2",
 "tree update at": "@m27ijt6mg7dri1hdqciqmrmtti",
 // A stored list's length, and a tree stored from a list as written (list-tree.ts, array-list.ts):
 // signs.ts reads them as length and the list (L262 on a rewrite, C229).
 "list tree size": "@9tr8nkpb80jja1s9st7gis58h7",
 "array length of": "@oq7cmip86uql4l57vvvt6lchaa",
 "list tree of list": "@b553mah4ocs7975ee8hlq561ho",
 // Its items as a list again (compiler/src/round-trips.ts, I1613).
 "items of list tree": "@p5abnthsha88b3pr857m69kci6",
 "empty tree": "@lk05v4r73jribg05qiim03a90j",
 // Items added to a set's tree: a page's view adds only new items (memo-calls.ts addedMemoFuncs, C354d).
 "set tree added all": "@4du5lh6blcc7vqgsvk4hou4sab",
 // The trees a Map and a Set are stored as (map-tree.ts), whose nodes hold their size (TREE_SIZES).
 "Map tree": "@p9rseik1jjr9eq5ir8ehhlt035",
 "Set tree": "@6oq1tkustaa02pvgr5nh90a5ci",
 "List tree": "@spf0qr4su3s0sod256s29bqac8",
 // The cast to Int, which the counting check reads through (counting.ts, L296).
 "as int": "@abqlat6k981or4fqubgh003t47",
 // At most so many items, for a count written as a number (represent.ts freshUses, C234).
 "take": "@3ejt3neud5q32mrols3nn7tu58",
 // Appends onto what a loop carries, an array's own (C234).
 "append": "@c9sa21p6t34r9bf9cjcm8h2101",
 // One item at the end, what cons-onto.ts adds each item with (C250).
 "added at end": "@clvlk6m2ke027pdc01b5rs0rqv",
 // Two lists side by side, a fold over which reads both arrays in place (compiler/src/scalar.ts zippedItems, C275).
 "zipped": "@u6ulqtprp7t04gefhq2qrf9fqi",
 // A map over a list numbered that replaces one item, read as replace at (compiler/src/replace-reads.ts, C330).
 "numbered": "@ssemhlqkj8mqo139vtu32vk2ji",
 "replace at": "@35sedp97bd5r0h3hrka4eg489k",
 "range from": "@b79rmbj8j5i50lftl5a2gocpm7",
 "copies onto": "@lpu26arappadbp2jc1ka4qe3e7",
 "reverse onto": "@9q8d7m9gld6fvdr2gj63v34sgq",
 // Neighbours on a grid's lists, which C and WebAssembly write by hand (compiler/src/c.ts gridC, wasm.ts gridWat, C293).
 "grid found": "@becuel3pf83eurot308g7d1sd8",
 // A sorted list read only for its first item: the first by key, no sort (compiler/src/first-sorted.ts, C356).
 "sort by": "@4l62j5aicjlm3r2cpt832t7v88",
 "first by key": "@oo937jjod1tpn9v8v72s2nt1ve",
 // One pair of axes' products, every item's sum (contracted), which C works several sums at once (C306).
 "strided products": "@f997trq640jda04gv9sf8mte6k",
 // A pool's systems told which shapes of item they touch, so a pool stored as a table per shape walks only those (compiler/src/pool-shapes.ts, G4).
 "empty pool": "@72l9amq9f5hssrffvbjf886nla",
 "updated in pool": "@i2s51728ap7jn6705g66r170f2",
 "kept in pool": "@kolb4t333sebqjr07brfv68qng",
 "pool items": "@l2rmhls0bj2hgeuji6gc73k43j",
 "Pool shape": "@g85mk8301e0gmghq3bpn733rin",
 "empty pool shaped": "@5lrliatuthoqk9ol59csopo0th",
 "pool items shaped": "@hebhtqnmb66pstc0akscfm009d",
 "updated in pool shaped": "@ce3trnak21krduqd46qpr6rs08",
 "updated in pool keeping shapes": "@sourjqqk9f7cleioikprjit5at",
 "kept in pool shaped": "@39bkrvt7phn9gj5h61qdociqu7",
};

// Which field of a Map's or a Set's node is its size, by the node's case
// (I2036). It is the count of nodes in memory under it, itself among them:
// only the library's own functions make a node, and none puts one in a tree
// twice (a union adds item by item). So a pass may take it for a small Int
// whatever the program does. A list's tree is NOT here: a list appended to
// itself shares its nodes, so 60 doublings make a size no small Int holds.
// test/prelude-ids.test.ts checks each.
export const TREE_SIZES: ReadonlyMap<string, number> = new Map([[`${PRELUDE_DEFS["Map tree"]}:5`, 0], [`${PRELUDE_DEFS["Set tree"]}:4`, 0]]);

// A definition copied by a pass (library-reps.ts copies the library's list
// functions a program's lists as arrays reach, C93; not rep-split.ts's, whose
// copies on a split's side may take a list one way and give it another), by its copy's id: the passes
// that know a definition by its id (pure-branches.ts) know its copies too.
// A copy's id is made from its original's id and what it copies (I264), so
// one table serves every program in a process.
export const COPIED_FROM = new Map<string, string>();
export const originalOf = (id: string): string => COPIED_FROM.get(id) ?? id;
// And rep-split.ts's, whose copies on a split's side may take a list one
// way and give it another: known only where what they give is no list
// (all pass, any pass).
export const SPLIT_COPIED_FROM = new Map<string, string>();
// And arith.ts's copies of a generic definition at its types ("strided
// products at Float64"), by the copy's id: a printer that writes one
// definition by hand at a type (c.ts stridedProductsC) knows it so.
export const TYPED_COPY_OF = new Map<string, string>();
// And stage.ts's copies of a definition with some inputs' data put in
// ("clifford exp at Flat's algebra"), by the copy's id: it takes fewer
// inputs than its original.
export const STAGED_FROM = new Map<string, string>();
// The definition a copy came from, through every kind of copy: what a pass
// that knows a library definition's rule asks, never its name, which a
// program's own may share (I9072).
export const writtenAs = (id: string): string => {
  for (let n = 0; n < 16; n++) { const up = STAGED_FROM.get(id) ?? TYPED_COPY_OF.get(id) ?? COPIED_FROM.get(id); if (up === undefined) break; id = up; }
  return id;
};
export const typedOriginalOf = (id: string): string => {
  for (let n = 0; n < 16; n++) { const up = TYPED_COPY_OF.get(id) ?? COPIED_FROM.get(id); if (up === undefined) break; id = up; }
  return id;
};
// And each node of library-reps.ts's copies, by its copy's id: what the
// compiler's decisions are about (L280a), a placement's node or a call
// of neighbours, is the node as written, so an entry a module's author
// held about a definition the program's lists reach is the copy's too
// (L280i).
export const NODE_COPIED_FROM = new Map<string, string>();
export const writtenAt = (id: string): string => { for (let i = 0, at = NODE_COPIED_FROM.get(id); at !== undefined && i < 64; i++, at = NODE_COPIED_FROM.get(id)) id = at; return id; };
// A set or map of what was held, by the node as written, that knows its
// copies too.
export class HeldSet<K extends string> extends Set<K> { override has(k: K): boolean { return super.has(k) || super.has(writtenAt(k) as K); } }
export class HeldMap<K extends string, V> extends Map<K, V> { override has(k: K): boolean { return super.has(k) || super.has(writtenAt(k) as K); } override get(k: K): V | undefined { return super.get(k) ?? super.get(writtenAt(k) as K); } }

// Rational's case and type, read off negate fraction's own match (L207f2,
// L207f4), so the passes that know a fraction's rule (relate.ts's fraction
// relation, signs.ts's positive bottom, tests.ts's small values) name no
// number type of the library's. Undefined without the library.
// The last answer is kept with the nodes it was read from, and stands for
// another program with those same node objects (E103: each offer of the
// palette is a program of its own, and the two scans of every node were a
// tenth of a hole's offers).
const fractions = new WeakMap<Code, { variant: Id; type: Id } | null>();
let lastFraction: { read: [Id, Node | undefined][]; found: { variant: Id; type: Id } | null } | undefined;
export function fractionCase(code: Code): { variant: Id; type: Id } | undefined {
  if (!fractions.has(code) && lastFraction && lastFraction.read.every(([id, n]) => code.nodes[id] === n)) fractions.set(code, lastFraction.found);
  if (!fractions.has(code)) {
    let found: { variant: Id; type: Id } | null = null;
    const read: [Id, Node | undefined][] = [];
    // Off the first of the fraction operations the program holds, as each
    // matches its first fraction first: a compiled module ships only those
    // it reaches (larder's multiply fractions, I373).
    let n: Node | undefined;
    for (const name of ["negate fraction", "multiply fractions", "add fractions", "subtract fractions", "divide fractions", "power of fraction"] as const) {
      n = code.nodes[PRELUDE_DEFS[name]];
      read.push([PRELUDE_DEFS[name], n]);
      if (n) break;
    }
    const todo = n?.kind === "def" && n.body ? [n.body] : [];
    for (let id; !found && (id = todo.pop());) {
      const x = code.nodes[id];
      read.push([id, x]);
      if (!x) continue;
      if (x.kind === "arm") {
        // A module's type is the definition whose body is the typedef: found
        // among the definitions, all top-level (model.ts ownerOfTypeParts),
        // else among every node (L266: two scans of each program checked).
        const typeOf = (d: Node | undefined) => { const b = d?.kind === "def" && d.body ? code.nodes[d.body] : undefined; return b?.kind === "typedef" && b.variants.includes(x.variant) ? b : undefined; };
        const owner = code.defs.map((id) => code.nodes[id]).find((d) => typeOf(d));
        const t = owner ? typeOf(owner) : nodesOfKindIn(code.nodes, "typedef").find((d) => d.kind === "typedef" && d.variants.includes(x.variant));
        const d = owner ?? (t && nodesOfKindIn(code.nodes, "def").find((d) => d.kind === "def" && d.body === t.id));
        if (t) found = { variant: x.variant, type: d?.id ?? t.id };
        if (t && d) read.push([t.id, t], [d.id, d]);
        else read.length = 0;
      } else todo.push(...children(x));
    }
    // None of them held (a compiled program's solver is handed only what
    // its solves reach: show of as fraction, I425): Rational itself, if
    // the program holds it.
    if (!found) {
      const d = code.nodes[RATIONAL_TYPE_ID], t = d?.kind === "def" && d.body ? code.nodes[d.body] : undefined;
      read.push([RATIONAL_TYPE_ID, d]);
      if (t?.kind === "typedef" && t.variants.length === 1) { found = { variant: t.variants[0], type: RATIONAL_TYPE_ID }; read.push([t.id, t]); }
    }
    fractions.set(code, found);
    // Kept only when the answer names what it read: a typedef found with
    // no definition over it could gain one elsewhere.
    lastFraction = found && read.length ? { read, found } : undefined;
  }
  return fractions.get(code) ?? undefined;
}
// The list's definitions relate.ts runs backwards by rules of their own
// (bodyOf there), which an array's versions don't meet (C402, C405), and
// the map's and the set's, which a hash table's don't (I444). The chooser
// keeps those types as written where a search reaches one
// (library-reps.ts), and a compiled solve of one isn't taken for one with
// a single answer by its code's mode: the rule may give several.
export const RULED_LIST_DEFS = ["take", "drop", "reverse", "reverse onto", "sort", "sort by", "repeated", "after prefix", "keep", "flat map", "flatten", "length", "item at", "replace at", "zipped", "range from", "append", "map", "numbered", "copies", "copies onto", "largest item", "smallest item", "matrix of rows", "transposed"];
export const RULED_KEYED_DEFS = ["has key", "has item", "add item", "remove item", "remove key", "value at", "as map", "as set", "largest key", "smallest key", "map size", "set size", "merge maps", "set difference", "set intersection"];

// A library job the compiler may do by another definition, given the same
// answers where it does (library-reps.ts treesFor brings both): the map in
// order by the map from the back, where its function only computes
// (scalar.ts, C408).
export const STANDS_IN: Readonly<Record<string, string>> = { [PRELUDE_DEFS["array map in order"]!]: PRELUDE_DEFS["array map"]! };
