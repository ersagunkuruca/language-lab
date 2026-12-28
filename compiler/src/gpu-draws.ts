// A page's draws on the GPU (BACKLOG G9c, docs/design/targets/FRAMES.md):
// for each `draw(mesh, instances, vertex, fragment)` the lowering met
// (scalar.ts `drawSites`), its two functions printed as one WGSL module, a
// vertex stage and a fragment stage, where the shader lowering takes them.
// The page's runtime (gpu-frame.ts) keeps a pipeline per site and draws
// the mesh once per instance; a site not here is drawn on the CPU
// (raster.ts), as is any draw where there is no WebGPU.
//
// Each function is lifted to a definition taking what it read of the
// place it was written after its own inputs, as gpu-maps.ts lifts a map's,
// so `bird corner(view)` and a lambda reading `view` are both a function
// of (instance, corner, view). The compiled draw is given the same values
// in the same order after its site (scalar.ts), and they go into one
// uniform. Every value crosses as 4-byte words, a leaf each: a Float64 as
// an f32, an Int as an i32, a Bool as 0 or 1, a record as its fields'
// leaves in order. The instances and the mesh's corners each go to one
// storage buffer of such words, an instance or a corner after another;
// the vertex stage takes its instance at `instance_index` and its corner
// at `vertex_index`, the mesh's triangles being the index buffer.
//
// What the vertex function carries goes to the fragment stage as one
// varying per leaf: a Float64 put between the corners in perspective, as
// raster.ts does, anything else the first corner's (`flat`). A fragment
// with no answer is `discard`; a corner with no answer is placed at NaN,
// which GPUs drop (raster.ts drops its triangles).
//
// A captured pass target (G10) is a texture the draw samples: it crosses
// as no words, its number among the draw's textures stands for it in the
// shader (scalar.ts lowers a Target there as that Float64), and
// `sampled(t, across)` reads texture t with the linear sampler kept to its
// edges at binding 3, the k-th texture at binding 4 + k (gpu-frame.ts
// binds the one its pass drew).

import { heldSetting } from "../../ters/src/kept.ts";
import type { Code, Id } from "../../ters/src/model.ts";
import { withNodes } from "../../ters/src/model.ts";
import type { Info } from "../../ters/src/lang/infer.ts";
import { ARRAY, NUMBER, type Type } from "../../ters/src/lang/types.ts";
import { LIST, TARGET, TRUE } from "../../ters/src/lang/std-ids.ts";
import { HeldSet } from "../../ters/src/lang/prelude-ids.ts";
import type { Names } from "../../ters/src/presentation.ts";
import { isArray, isRecord, kids, lowerScalar, type CoreIR, type LType, type RType, type SExpr, type SFunc } from "./scalar.ts";
import { emitWgsl, vectorWidth } from "./wgsl.ts";

// The leaves and the site, as the runtime reads them (gpu-frame.ts).
import type { Leaf, Site as DrawSite, Word } from "../../ters/src/lang/gpu-frame.ts";
export type { DrawSite, Leaf, Word };

// A value's leaves, or null when it isn't made of Float64s, Ints, Bools
// and records of them.
export function leavesOf(t: LType, path: number[] = []): Leaf[] | null {
  if (t === "f64") return [{ path, kind: "f32" }];
  if (t === "int32") return [{ path, kind: "i32" }];
  if (t === "i32") return [{ path, kind: "bool" }];
  if (!isRecord(t) || t.mutable) return null;
  const out: Leaf[] = [];
  for (let j = 0; j < t.fields.length; j++) {
    const l = leavesOf(t.fields[j].t, [...path, j]);
    if (!l) return null;
    out.push(...l);
  }
  return out;
}

type Structs = Map<string, { name: string; fields: string[] }>;
// WGSL for a value of type t made from its leaves, `leaf(k, kind)` the
// k-th as a value of its own WGSL type.
function rebuilt(t: LType, structs: Structs, leaf: (k: number, kind: Word) => string, at: { k: number } = { k: 0 }): string {
  if (t === "f64") return leaf(at.k++, "f32");
  if (t === "int32") return leaf(at.k++, "i32");
  if (t === "i32") return leaf(at.k++, "bool");
  const r = t as RType, s = structs.get(r.key);
  if (!s) throw new Error(`no WGSL type for ${r.name}`);
  return `${s.name}(${r.fields.map((f) => rebuilt(f.t, structs, leaf, at)).join(", ")})`;
}
// The k-th of all the leaves: its word among those that cross, or 0.
const only = (all: Leaf[], kept: Leaf[], word: (k: number) => string) => (k: number, kind: Word) => {
  const j = kept.indexOf(all[k]);
  return j < 0 ? zero(kind) : fromWord(word)(j, kind);
};
// A leaf from the k-th u32 of a buffer.
const fromWord = (word: (k: number) => string) => (k: number, kind: Word) => (kind === "f32" ? `bitcast<f32>(${word(k)})` : kind === "i32" ? `bitcast<i32>(${word(k)})` : `(${word(k)} != 0u)`);
// WGSL reading field j of e, a value of record type t.
const field = (e: string, t: RType, j: number, structs: Structs) => `${e}.${structs.get(t.key)!.fields[j]}`;
// WGSL reading a leaf of e, of type t.
function leafAt(e: string, t: LType, path: number[], structs: Structs): string {
  let x = e, ty = t;
  for (const j of path) { x = field(x, ty as RType, j, structs); ty = (ty as RType).fields[j].t; }
  return x;
}

// The parts of input `param` of funcs[fi] it reads: each a path of
// fields, [] for the whole; through the calls it is handed to, as it is.
// null where it goes anywhere else (a closure, a record made of it).
export function readPaths(funcs: SFunc[], fi: number, param: number, seen = new Set<string>()): number[][] | null {
  const key = `${fi}:${param}`;
  if (seen.has(key)) return [[]];
  seen.add(key);
  const out: number[][] = [];
  let whole = false;
  const walk = (e: SExpr): void => {
    if (whole) return;
    // A chain of fields from the input.
    const path: number[] = [];
    let x: SExpr = e;
    while (x.k === "get") { path.unshift(x.i); x = x.rec; }
    if (x.k === "local" && x.i === param) { out.push(path); return; }
    if (e.k === "call" && !e.cps) {
      e.args.forEach((a, j) => {
        if (a.k === "local" && a.i === param) {
          const inner = readPaths(funcs, e.fn, j, seen);
          if (!inner) whole = true; else out.push(...inner);
        } else walk(a);
      });
      return;
    }
    // Bound to another local: that local's reads too, by its lets.
    if (e.k === "let" && e.value.k === "local" && e.value.i === param) { whole = true; return; }
    kids(e).forEach(walk);
  };
  walk(funcs[fi].body);
  return whole ? null : out;
}
// The leaves a set of read paths reaches.
const reached = (leaves: Leaf[], paths: number[][] | null): Leaf[] => (paths === null ? leaves : leaves.filter((l) => paths.some((p) => p.every((x, j) => l.path[j] === x) || l.path.every((x, j) => p[j] === x))));
const zero = (kind: Word) => (kind === "f32" ? "0.0" : kind === "i32" ? "0i" : "false");

// Whether e reads binder b.
const reads = (nodes: Code["nodes"], e: Id, b: Id): boolean => {
  const n = nodes[e];
  if (!n) return false;
  if (n.kind === "ref") return n.target === b;
  return Object.values(n).some((v) => (typeof v === "string" && v !== e && v !== n.kind && nodes[v] && nodes[v].kind !== "def" && reads(nodes, v, b)) || (Array.isArray(v) && v.some((x) => typeof x === "string" && nodes[x] && reads(nodes, x, b))) || (v && typeof v === "object" && !Array.isArray(v) && Object.values(v).some((x) => typeof x === "string" && nodes[x] && reads(nodes, x, b))));
};
const NUMBER_T: Type = { t: "con", id: NUMBER, args: [] };

// Each site's packing as JavaScript (G8, gpu-frame.ts Pack): a loop over
// the items writing each leaf where put would, reading its path directly
// (a compiled record's `fK`, else the evaluator's `fields[K]`), each part
// of a path read once. The object literal the page script hands
// pageDraws.
export function packsOf(sites: Record<number, DrawSite>): string {
  const one = (leaves: Leaf[]): string => {
    const names = new Map<string, string>([["", "v"]]);
    const lines: string[] = [];
    const at = (path: number[]): string => {
      const key = path.join(".");
      let name = names.get(key);
      if (name) return name;
      const outer = at(path.slice(0, -1)), k = path[path.length - 1];
      name = `p${names.size}`;
      names.set(key, name);
      lines.push(`const ${name} = ${outer}.f${k} ?? ${outer}.fields[${k}];`);
      return name;
    };
    leaves.forEach((l, k) => {
      // A Float32 compiled code holds as its number (C373): the step into
      // its field is the number itself.
      const last = l.path.length - 1, outer = l.kind === "f32" && last >= 0 ? at(l.path.slice(0, -1)) : "";
      const x = l.kind === "f32" && last >= 0 ? `(typeof ${outer} === "number" ? ${outer} : ${outer}.f${l.path[last]} ?? ${outer}.fields[${l.path[last]}])` : at(l.path);
      lines.push(l.kind === "f32" ? `f[a + ${k}] = ${x};` : l.kind === "i32" ? `n[a + ${k}] = Number(${x});` : `n[a + ${k}] = ${x} === true || ${x}?.tag === ${JSON.stringify(TRUE)} ? 1 : 0;`);
    });
    return `(xs, f, n) => { for (let i = 0, a = 0; i < xs.length; i++, a += ${leaves.length}) { const v = xs[i]; ${lines.join(" ")} } }`;
  };
  return `{ ${Object.entries(sites).map(([k, s]) => `${JSON.stringify(k)}: { instance: ${one(s.instance)}, corner: ${one(s.corner)} }`).join(", ")} }`;
}

// `whole`: the draws whose instances may be a list kept on the GPU (G13,
// gpu-resident.ts), laid out as a kernel's answers are, every leaf of an
// instance: such a site says that layout as `kept`.
// `unculled`: the draws held drawn whole (below). `everyItem`: the
// within reach calls held to every item, no grid (below).
export function gpuDraws(ir: CoreIR, whole: ReadonlySet<number> = new Set(), unculled: ReadonlySet<Id> = heldWhole, everyItem: ReadonlySet<Id> = heldEveryItem): { sites: Record<number, DrawSite>; refused: Map<number, string> } {
  const sites: Record<number, DrawSite> = {}, refused = new Map<number, string>();
  for (const d of ir.drawSites ?? []) {
    try { sites[d.site] = drawSite(ir, d.site, d.vertex, d.fragment, d.caps, whole.has(d.site), unculled.has(d.at), everyItem); }
    catch (e) { refused.set(d.site, e instanceof Error ? e.message : String(e)); }
  }
  return { sites, refused };
}

// The draws a person held unculled (the program's decisions, `none`,
// G14b2), by the draw's call: every instance drawn, none skipped.
let heldWhole: ReadonlySet<Id> = new Set();
export function holdUnculled(at: Iterable<Id>) { heldWhole = new HeldSet(at); heldSetting("unculled", heldWhole); }
// The draws the page may cull (CULLING.md), by the draw's call, found with
// none held: an entry held so is still written.
export const cullable = (ir: CoreIR): Id[] => {
  const sites = gpuDraws(ir, new Set(), new Set()).sites;
  return (ir.drawSites ?? []).filter((d) => sites[d.site]?.cull).map((d) => d.at);
};
// The within reach calls a person held to every item (the program's
// decisions, `every item`, G15b2b): a draw's fold over them reads every
// item, no grid.
let heldEveryItem: ReadonlySet<Id> = new Set();
export function holdEveryItem(at: Iterable<Id>) { heldEveryItem = new HeldSet(at); heldSetting("every item", heldEveryItem); }
// The within reach calls whose folds a draw reads by a grid, found with
// none held: an entry held so is still written.
export const griddable = (ir: CoreIR): Id[] => [...new Set(Object.values(gpuDraws(ir, new Set(), new Set(), new Set()).sites).flatMap((s) => (s.grids ?? []).map((g) => g.call)))];

// The items a grid's cell holds the indices of (G15b2): a cell with more
// reads every item.
export const GRID_CAP = 32;

// Where a cull pass binds its flags and its job in a draw sampling
// textures (4 + k for texture k stays below it); 3 and 4 otherwise.
// ters/src/lang/gpu-frame.ts binds them there too.
export const CULL_PAST_TEXTURES = 14;
// Whether WGSL function `from` calls `name`, itself or through the
// functions it calls, read from the module's text.
function reaches(wgsl: string, from: string, name: string): boolean {
  const bodies = new Map<string, string>();
  for (const m of wgsl.matchAll(/^fn ([A-Za-z_][A-Za-z0-9_]*)\(/gm)) {
    const end = wgsl.indexOf("\n}", m.index!);
    bodies.set(m[1], wgsl.slice(m.index! + m[0].length, end < 0 ? undefined : end));
  }
  const seen = new Set<string>(), todo = [from];
  while (todo.length) {
    const f = todo.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    for (const c of (bodies.get(f) ?? "").matchAll(/([A-Za-z_][A-Za-z0-9_]*)\(/g)) {
      if (c[1] === name) return true;
      if (bodies.has(c[1])) todo.push(c[1]);
    }
  }
  return false;
}

function drawSite(ir: CoreIR, site: number, vertex: Id, fragment: Id, caps: Id[], whole = false, unculled = false, everyItem: ReadonlySet<Id> = new Set()): DrawSite {
  const zonk = (x: Id) => { const y = ir.info.typeOf.get(x); return y && ir.info.subst.zonk(y); };
  const capTypes = caps.map(zonk);
  if (capTypes.some((t) => !t)) throw new Error("reads a value whose type isn't known");
  // The captured targets, in binding order: textures it samples.
  const textures = capTypes.flatMap((t, i) => (t!.t === "con" && t!.id === TARGET ? [i] : []));
  // The captured Arrays (G15a1, LIGHTS.md), and Lists, which a shader
  // holds as arrays (G15a2): each a storage buffer, its size read as the
  // shader runs, so one pipeline serves any length.
  const lists = capTypes.flatMap((t, i) => (t!.t === "con" && (t!.id === ARRAY || t!.id === LIST) ? [i] : []));
  let nodes = ir.code.nodes;
  const typeOf = new Map(ir.info.typeOf);
  const defs: Id[] = [];
  // Each function lifted: (its inputs…, what it read…) ↦ it applied to its
  // inputs. A lambda written there keeps its body; anything else (a call
  // giving a function, a definition) is called with the inputs.
  let unread = false;
  const lift = (e: Id, which: string, arity: number): Id => {
    const t = zonk(e);
    if (t?.t !== "fn" || t.params.length !== arity) throw new Error(`its ${which} function isn't a function of ${arity} inputs`);
    const lam = nodes[e], id = `draw.${site}.${which}` as Id, lifted = `${id}.λ` as Id;
    let params: Id[], body: Id;
    let given = t.params;
    if (lam?.kind === "lambda" && lam.params.length === arity) {
      ({ params, body } = lam);
      // An instance the vertex function doesn't read (the floor drawn
      // once for the whole state) crosses as nothing: a Float64 stands in.
      if (which === "vertex" && !reads(nodes, body, params[0])) { given = [NUMBER_T, ...t.params.slice(1)]; unread = true; }
    }
    else {
      params = t.params.map((_, j) => `${id}.in${j}` as Id);
      const refs = params.map((p) => `${p}.ref` as Id), call = `${id}.call` as Id;
      nodes = withNodes(nodes, { ...Object.fromEntries(params.map((p) => [p, { id: p, kind: "binder" as const }])), ...Object.fromEntries(refs.map((r, j) => [r, { id: r, kind: "ref" as const, target: params[j] }])), [call]: { id: call, kind: "call", fn: e, args: refs } });
      params.forEach((p, j) => { typeOf.set(p, t.params[j]); typeOf.set(refs[j], t.params[j]); });
      typeOf.set(call, t.ret);
      body = call;
    }
    nodes = withNodes(nodes, { [lifted]: { id: lifted, kind: "lambda", params: [...params, ...caps], body }, [id]: { id, kind: "def", body: lifted } });
    const ft: Type = { t: "fn", params: [...given, ...(capTypes as Type[])], ret: t.ret, eff: { effs: [], tail: null } };
    typeOf.set(id, ft).set(lifted, ft);
    defs.push(id);
    return id;
  };
  const vId = lift(vertex, "vertex", 2), fId = lift(fragment, "fragment", 1);
  const code: Code = { ...ir.code, defs: [...ir.code.defs, ...defs], nodes };
  const info: Info = { ...ir.info, typeOf };
  const names = { ...(ir as { names?: Names }).names, [vId]: `draw ${site} vertex`, [fId]: `draw ${site} fragment` } as Names;
  const l = lowerScalar(code, info, names, defs, { records: true, shader: true, reached: true, everyItem });
  for (const [id, which] of [[vId, "vertex"], [fId, "fragment"]] as const) if (l.refused.has(id)) throw new Error(`its ${which} function ${l.refused.get(id)}`);
  const vi = l.funcs.findIndex((g) => g.def === vId && !g.inner), fi = l.funcs.findIndex((g) => g.def === fId && !g.inner);
  const vf = l.funcs[vi], ff = l.funcs[fi];
  // Each entry's array inputs, the captured Arrays it is given (buffer r
  // as the size -1 - r).
  const givenTo = (fn: number, from: number) => l.funcs[fn].params.flatMap((t, j) => (!isArray(t) ? [] : j >= from && lists.includes(j - from) ? [-1 - lists.indexOf(j - from)] : [NaN]));
  const given = lists.length ? { entries: new Map([[vi, givenTo(vi, 2)], [fi, givenTo(fi, 1)]].filter(([, xs]) => (xs as number[]).length) as [number, number[]][]), at: (r: number) => `lab_list${r}_at`, length: (r: number) => `lab_list${r}_len()` } : undefined;
  const sh = emitWgsl(l, given ? { given } : {});
  const vEntry = sh.entries.get(vi), fEntry = sh.entries.get(fi);
  if (!vEntry) throw new Error(`its vertex function ${sh.refused.get(vId) ?? "can't run on the GPU"}`);
  if (!fEntry) throw new Error(`its fragment function ${sh.refused.get(fId) ?? "can't run on the GPU"}`);
  const structs = sh.structs;
  // The inputs' leaves: the instance, the corner, then each value read.
  const [it, ct] = vf.params, capLs = vf.params.slice(2);
  const allInstance = unread ? [] : leavesOf(it), allCorner = leavesOf(ct), capLeaves = capLs.map((t, i) => (textures.includes(i) || lists.includes(i) ? [] : leavesOf(t)));
  const listLeaves = lists.map((i) => { const t = capLs[i]; return isArray(t) ? leavesOf(t.item) : null; });
  if (listLeaves.some((x) => !x)) throw new Error("reads an Array whose items aren't Float64s, Ints, Bools or records of them");
  // Only what the vertex function reads of an instance and of a corner
  // crosses (G8): the rest is 0 in the shader.
  const instance = allInstance && reached(allInstance, readPaths(l.funcs, vi, 0)), corner = allCorner && reached(allCorner, readPaths(l.funcs, vi, 1));
  if (!instance) throw new Error("its instances aren't records of Float64s, Ints and Bools");
  if (!corner) throw new Error("its mesh's corners aren't records of Float64s, Ints and Bools");
  if (capLeaves.some((x) => !x)) throw new Error("reads a value that isn't Float64s, Ints, Bools or records of them");
  // The placed corner: its position (2 to 4 Float64s, or one record of
  // them) and what it carries.
  const placed = vf.result;
  if (!isRecord(placed) || placed.fields.length !== 2) throw new Error("its vertex function doesn't give a placed corner");
  const pos = placed.fields[0].t, carriedT = placed.fields[1].t;
  const width = vectorWidth(pos) || (isRecord(pos) && pos.fields.length >= 2 && pos.fields.length <= 4 && pos.fields.every((x) => x.t === "f64") ? pos.fields.length : 0);
  if (!width) throw new Error("its corners' positions aren't 2 to 4 Float64s");
  const carried = leavesOf(carriedT);
  if (!carried) throw new Error("what its vertex function carries isn't Float64s, Ints, Bools or records of them");
  // The fragment takes what the vertex carries, leaf for leaf; a number
  // nothing fixed (`placed(p, 0)`) may be an Int on one side and a Float64
  // on the other, and is converted.
  const taken = leavesOf(ff.params[0]);
  if (!taken || taken.length !== carried.length || taken.some((x, k) => x.path.join() !== carried[k].path.join() || (x.kind === "bool") !== (carried[k].kind === "bool"))) throw new Error("its fragment function takes something other than what the vertex carries");
  const colourT = ff.result;
  const colour = isRecord(colourT) && (colourT.fields.length === 3 || colourT.fields.length === 4) && colourT.fields.every((x) => x.t === "f64") ? colourT.fields.length as 3 | 4 : null;
  if (!colour) throw new Error("its fragment function doesn't give a colour of 3 or 4 Float64s");

  const words = capLeaves.reduce((n, x) => n + x!.length, 0);
  const capWord = (k: number) => `lab_caps[${k >> 2}].${"xyzw"[k & 3]}`;
  const at = { k: 0 };
  const capsWgsl = capLs.flatMap((t, i) => (lists.includes(i) ? [] : [textures.includes(i) ? `${textures.indexOf(i)}.0` : rebuilt(t, structs, fromWord(capWord), at)]));
  // Buffer r: its length, then each item's leaves.
  const wgslType = (t: LType) => (t === "f64" ? "f32" : t === "int32" ? "i32" : t === "i32" ? "bool" : structs.get((t as RType).key)?.name ?? "f32");
  const listing = lists.map((i, r) => {
    const item = (capLs[i] as { item: LType }).item, n = listLeaves[r]!.length;
    return `
@group(0) @binding(${16 + r}) var<storage, read> lab_list${r}: array<u32>;
fn lab_list${r}_len() -> i32 { return i32(lab_list${r}[0]); }
fn lab_list${r}_at(i: i32) -> ${wgslType(item)} { return ${rebuilt(item, structs, fromWord((k) => `lab_list${r}[1u + u32(i) * ${n}u + ${k}u]`))}; }`;
  }).join("");
  // A grid over a list's items by place (G15b2, LIGHTS.md), where a fold
  // over the items that reach here reads only those filed in here's cell
  // (wgsl.ts grids): its header (columns, rows, the low corner, cells per
  // unit, as words 0 to 5), then each cell's count and the first GRID_CAP
  // items' indices, in order. A cell holding more, or no cell at all (no
  // columns: few items, or places not finite), reads every item. Built
  // on the GPU when the list changes: one thread finds where the items'
  // reach spans, then a thread a cell files the items whose reach, a
  // little widened, overlaps it.
  const gridded = [...(sh.grids ?? [])].filter(([, g]) => g.place && g.reach);
  const head = (r: number) => `lab_gridr${r}`;
  const gridding = [...(sh.grids ?? [])].map(([r, g]) => {
    const ok = !!(g.place && g.reach), two = g.dims === 2, C = GRID_CAP + 1, b = head(r);
    const word = (k: number) => `bitcast<f32>(${b}[${k}u])`;
    const cellOf = (x: string, j: number) => `clamp(i32(floor((${x} - ${word(2 + j)}) * ${word(4 + j)})), 0i, i32(${b}[${j}u]) - 1i)`;
    return `
@group(0) @binding(${24 + r}) var<storage, read> ${b}: array<u32>;
fn lab_grid${r}_cell(x: f32${two ? ", y: f32" : ""}) -> i32 {
  ${ok ? `if (${b}[0] == 0u) { return -1i; }
  return ${two ? `${cellOf("y", 1)} * i32(${b}[0]) + ` : ""}${cellOf("x", 0)};` : "return -1i;"}
}
fn lab_grid${r}_count(c: i32) -> i32 {
  if (c < 0i) { return lab_list${r}_len(); }
  let n = ${b}[8u + u32(c) * ${C}u];
  if (n > ${GRID_CAP}u) { return lab_list${r}_len(); }
  return i32(n);
}
fn lab_grid${r}_item(c: i32, k: i32) -> i32 {
  if (c < 0i) { return k; }
  if (${b}[8u + u32(c) * ${C}u] > ${GRID_CAP}u) { return k; }
  return i32(${b}[8u + u32(c) * ${C}u + 1u + u32(k)]);
}`;
  }).join("");
  const building = () => gridded.map(([r, g]) => {
    const two = g.dims === 2, C = GRID_CAP + 1, w = `lab_grid${r}`, v = two ? "vec2f" : "f32";
    const placeOf = `${two ? `let q = ${g.place}(it); let p = vec2f(${leafAt("q", g.at, [0], structs)}, ${leafAt("q", g.at, [1], structs)});` : `let p = ${g.place}(it);`} let rr = abs(${g.reach}(it)) * 1.0001 + 1.0e-7;`;
    const fin = (x: string) => (two ? `all(${x} == ${x}) && all(abs(${x}) < vec2f(3.0e38))` : `${x} == ${x} && abs(${x}) < 3.0e38`);
    return `
@group(0) @binding(${24 + r}) var<storage, read_write> ${w}: array<u32>;
@compute @workgroup_size(1) fn ${w}_bounds() {
${start}  let n = lab_list${r}_len();
  var lo = ${v}(3.0e38);
  var hi = ${v}(-3.0e38);
  var fine = n > 0i;
  for (var i = 0i; i < n; i++) {
    let it = lab_list${r}_at(i);
    ${placeOf}
    lo = min(lo, p - rr); hi = max(hi, p + rr);
    if (!(${fin("p - rr")} && ${fin("p + rr")})) { fine = false; }
  }
  if (!fine) { ${w}[0] = 0u; return; }
  let span = max(hi - lo, ${v}(1.0e-30));
  ${two ? `let scale = vec2f(f32(${w}[0]), f32(${w}[1])) / span;
  ${w}[2] = bitcast<u32>(lo.x); ${w}[3] = bitcast<u32>(lo.y); ${w}[4] = bitcast<u32>(scale.x); ${w}[5] = bitcast<u32>(scale.y);` : `let scale = f32(${w}[0]) / span;
  ${w}[2] = bitcast<u32>(lo); ${w}[3] = 0u; ${w}[4] = bitcast<u32>(scale); ${w}[5] = 0u;`}
}
@compute @workgroup_size(64) fn ${w}_main(@builtin(global_invocation_id) lab_g: vec3u) {
${start}  let sx = ${w}[0];
  let sy = ${w}[1];
  let c = lab_g.x;
  if (c >= sx * sy) { return; }
  let here = vec2i(i32(c % sx), i32(c / sx));
  let lo = vec2f(bitcast<f32>(${w}[2]), bitcast<f32>(${w}[3]));
  let scale = vec2f(bitcast<f32>(${w}[4]), bitcast<f32>(${w}[5]));
  let last = vec2i(i32(sx) - 1i, i32(sy) - 1i);
  let base = 8u + c * ${C}u;
  let n = lab_list${r}_len();
  var count = 0u;
  for (var i = 0i; i < n; i++) {
    let it = lab_list${r}_at(i);
    ${placeOf}
    let a = clamp(vec2i(floor((${two ? "p" : "vec2f(p, 0.0)"} - rr - lo) * scale)), vec2i(0i), last);
    let b = clamp(vec2i(floor((${two ? "p" : "vec2f(p, 0.0)"} + rr - lo) * scale)), vec2i(0i), last);
    if (all(a <= here) && all(here <= b)) {
      if (count < ${GRID_CAP}u) { ${w}[base + 1u + count] = u32(i); }
      count++;
    }
  }
  ${w}[base] = count;
}`;
  }).join("");
  const readLists = lists.map((_, r) => ` _ = lab_list${r}[0];`).join("") + [...(sh.grids ?? [])].map(([r]) => ` _ = ${head(r)}[0];`).join("");
  if (sh.wgsl.includes("lab_sampled(") && !textures.length) throw new Error("samples a texture it doesn't capture (sampled reads a pass's target the draw's function was written beside)");
  // Texture t at a place across it, between its four nearest texels (the
  // sampler's), at its full size (level 0), so either stage may read it.
  const sampling = textures.length ? `
@group(0) @binding(3) var lab_sampler: sampler;
${textures.map((_, k) => `@group(0) @binding(${4 + k}) var lab_tex${k}: texture_2d<f32>;`).join("\n")}
fn lab_sampled(t: f32, u: f32, v: f32) -> vec4f {
${textures.slice(1).map((_, j) => `  if (t == ${j + 1}.0) { return textureSampleLevel(lab_tex${j + 1}, lab_sampler, vec2f(u, v), 0.0); }\n`).join("")}  return textureSampleLevel(lab_tex0, lab_sampler, vec2f(u, v), 0.0);
}` : "";
  const nI = instance.length, nC = corner.length;
  // A list kept on the GPU holds every leaf of an instance (G13c): bound,
  // the vertex reads the leaves it needs where they sit in it, by
  // constants the pipeline sets; an ordinary list sends only those.
  const kept = whole && !unread && nI ? { leaves: allInstance!, places: instance.map((x) => allInstance!.indexOf(x)) } : undefined;
  const instWord = (j: number) => (kept ? `lab_inst[lab_it * lab_iw + lab_i${j}]` : `lab_inst[lab_it * ${nI}u + ${j}u]`);
  const fuel = sh.wgsl.includes("var<private> lab_fuel"), none = sh.wgsl.includes("var<private> lab_none");
  const start = `${fuel ? "  lab_fuel = 1.0e30;\n" : ""}${none ? "  lab_none = false;\n" : ""}`;
  // One varying per carried leaf.
  const vary = carried.map((x, j) => `  ${x.kind === "f32" ? "" : "@interpolate(flat) "}@location(${j}) c${j}: ${x.kind === "f32" ? "f32" : x.kind === "i32" ? "i32" : "u32"},`);
  const posPart = (j: number) => `${leafAt("p", placed, [0], structs)}.${structs.get((pos as RType).key)!.fields[j]}`;
  const clip = `vec4f(${posPart(0)}, ${posPart(1)}, ${width > 2 ? posPart(2) : "0.0"}, ${width > 3 ? posPart(3) : "1.0"})`;
  const carry = carried.map((x, j) => {
    const e = leafAt(`${leafAt("p", placed, [1], structs)}`, carriedT, x.path, structs);
    return `  o.c${j} = ${x.kind === "bool" ? `select(0u, 1u, ${e})` : e};`;
  });
  const v = rebuilt(ff.params[0], structs, (j, kind) => (kind === "bool" ? `(o.c${j} != 0u)` : kind === carried[j].kind ? `o.c${j}` : `${kind}(o.c${j})`));
  const k = ["x", "y", "z", "w"].slice(0, colour).map((_, j) => leafAt("k", colourT, [j], structs));
  // The placed corner of instance lab_it at corner lab_vi.
  const placing = `${start}  let p = ${vEntry}(${[unread ? "0.0" : rebuilt(it, structs, only(allInstance!, instance, instWord)), rebuilt(ct, structs, only(allCorner!, corner, (j) => `lab_corner[lab_vi * ${nC}u + ${j}u]`)), ...capsWgsl].join(", ")});`;
  const gaveNone = fuel || none ? [fuel ? "lab_fuel < 0.0" : "", none ? "lab_none" : ""].filter(Boolean).join(" || ") : "";
  // Culling (G14b, CULLING.md): for each instance, whether some corner of
  // its mesh is inside every plane of the clip volume taken one at a time,
  // that is, whether no one plane has every corner outside it. A corner
  // that gives no position (out of fuel) is outside every plane, as it
  // draws nothing. Not for a draw of one instance. A draw sampling
  // textures is culled when its vertex doesn't sample (G18a: the drops'
  // fragment reads the probes); the pass's two bindings then sit past the
  // textures, at CULL_PAST_TEXTURES.
  const cull = !unread && !unculled && (!textures.length || (4 + textures.length <= CULL_PAST_TEXTURES && !reaches(sh.wgsl, vEntry, "lab_sampled")));
  const cb = textures.length ? CULL_PAST_TEXTURES : 3;
  const culling = cull ? `
@group(0) @binding(${cb}) var<storage, read_write> lab_kept: array<u32>;
struct LabCull { n: u32, corners: u32 }
@group(0) @binding(${cb + 1}) var<uniform> lab_cull: LabCull;
@compute @workgroup_size(64) fn lab_cull_main(@builtin(global_invocation_id) lab_g: vec3u) {
  _ = lab_caps[0]; _ = lab_inst[0]; _ = lab_corner[0];${readLists}
  let lab_it = lab_g.x + lab_g.y * 65535u * 64u;
  if (lab_it >= lab_cull.n) { return; }
  var lab_out = 63u;
  for (var lab_vi = 0u; lab_vi < lab_cull.corners; lab_vi++) {
${placing.replace(/^/gm, "  ")}
    let q = ${clip};
    var b = 0u;
    if (q.x < -q.w) { b |= 1u; } if (q.x > q.w) { b |= 2u; } if (q.y < -q.w) { b |= 4u; } if (q.y > q.w) { b |= 8u; } if (q.z < 0.0) { b |= 16u; } if (q.z > q.w) { b |= 32u; }
${gaveNone ? `    if (${gaveNone}) { b = 63u; }
` : ""}    lab_out &= b;
  }
  lab_kept[lab_it] = select(0u, 1u, lab_out == 0u);
}` : "";
  const wgsl = `${sh.wgsl}
@group(0) @binding(0) var<uniform> lab_caps: array<vec4u, ${Math.max(1, Math.ceil(words / 4))}>;
@group(0) @binding(1) var<storage, read> lab_inst: array<u32>;
@group(0) @binding(2) var<storage, read> lab_corner: array<u32>;${listing}${gridding}${kept ? `\noverride lab_iw: u32 = ${nI}u;${instance.map((_, j) => `\noverride lab_i${j}: u32 = ${j}u;`).join("")}` : ""}${sampling}
struct LabPlaced {
  @builtin(position) position: vec4f,
${vary.join("\n")}
}
@vertex fn lab_vs(@builtin(vertex_index) lab_vi: u32, @builtin(instance_index) lab_ii: u32) -> LabPlaced {
  // Every binding read, so the layout made from the module has all three.
  _ = lab_caps[0]; _ = lab_inst[0]; _ = lab_corner[0];${readLists}
  let lab_it = lab_ii; // drawn
${placing}
  var o: LabPlaced;
  o.position = ${clip};
${carry.join("\n")}
${gaveNone ? `  if (${gaveNone}) { var nan = 0x7fc00000u; o.position = vec4f(bitcast<f32>(nan)); }\n` : ""}  return o;
}
@fragment fn lab_fs(o: LabPlaced) -> @location(0) vec4f {
${lists.length ? `  // Every Array in the layout, read or not.\n ${readLists}\n` : ""}${textures.length ? `  // The sampler and every texture in the layout, read or not.\n  _ = lab_sampler;${textures.map((_, k) => ` _ = lab_tex${k};`).join("")}\n` : ""}${start}  let k = ${fEntry}(${[v, ...capsWgsl].join(", ")});
${fuel || none ? `  if (${[fuel ? "lab_fuel < 0.0" : "", none ? "lab_none" : ""].filter(Boolean).join(" || ")}) { discard; }\n` : ""}  return vec4f(${k[0]}, ${k[1]}, ${k[2]}, ${colour === 4 ? k[3] : "1.0"});
}${culling}${building()}
`;
  return { wgsl, caps: capLeaves as Leaf[][], instance, corner, colour, vertex, ...(textures.length ? { textures } : {}), ...(kept ? { kept } : {}), ...(cull ? { cull: true as const } : {}), ...(lists.length ? { lists: lists.map((cap, r) => ({ cap, leaves: listLeaves[r]! })) } : {}), ...(gridded.length ? { grids: gridded.map(([r, g]) => ({ list: r, dims: g.dims, cap: GRID_CAP, call: g.call })) } : {}) };
}
