// A list a page's kernel reads beside its item (G32): a map whose
// function captured one list, as a liquid's grain captured all the grains
// it may feel. The list is bound as its items' words, a list kept on the
// GPU as its own buffer (gpu-resident.ts), and its length is the job's
// fourth word. A fold over the items within reach of a place reads those
// filed in the place's cell of a grid, as a draw's does (G15b2,
// gpu-draws.ts), so the function is the same one, in the list's order.
//
// A draw's grid is filed by a thread a cell reading every item, which is
// enough for a room's sparks; a kernel's list is long and moves each run,
// so its grid is filed by a thread an item, in five passes:
//   bounds  where the items' reach spans, and the longest reach;
//   size    how many cells: each at least the longest reach wide, so an
//           item is in at most 3 by 3 of them, and no more than fit;
//   clear   each cell's count 0;
//   file    each item into the cells its reach overlaps, wherever the
//           cell's atomic count says;
//   sort    each cell's items back into the list's order, which the
//           counts, taken in any order, lost.
// The counts lie side by side, then each cell's items: the two are bound
// apart, so that only the counts are atomics, and so is a copy of the
// grid's header. An atomic load every thread makes of one word waits its
// turn: on a graphics card (an RTX 40) those took two thirds of a liquid's
// frame of 131,072 grains. The sort is Shell's, a third of the time there
// of an insertion sort.
//
// A map that leaves alone what its list is filed by, as finding how crowded
// each grain is leaves the grains where they are, answers with a list the
// same grid serves: a next map filing by the same functions reads that
// grid again (G35, `as` and `keeps`; branches-rt.ts `filed`).
//
// Items near one another in the tank come to lie anywhere in the list, and
// a graphics card reads scattered words several times slower than words in
// a row. So a kernel whose answers stay on the GPU works through its list
// laid out by place (G36): `lab_order` says which item lies at each slot
// and at which slot each item lies, the kernel reads a copy laid out so,
// its grid naming slots, still in the list's order, and writes each answer
// at its item's own place in the list. Any order gives the same answers,
// so it is worked out again, from the cells the items lie in, only every
// LAID runs: each cell's items counted, the counts summed, 64 to a block
// and those to blocks again, into where each cell starts.
//
// A cell given more than KERNEL_CAP items, or places that aren't finite,
// reads every item, as a draw's does: slower, never another answer.
//
// Filing particles into cells by atomic counts is Simon Green's (Particle
// Simulation using CUDA, NVIDIA, 2010).

import type { Leaf } from "./gpu-draws.ts";
import { kids, type CoreIR, type SExpr } from "./scalar.ts";

export const KERNEL_CAP = 96;
// Where a kernel binds its list and the list's grid; where the grid's
// passes bind its header and counts to write (the size pass, all of it),
// the items' span with the header's copy, and the cells' items.
export const LIST_AT = 6, GRID_AT = 7, FILED_AT = 8, SPAN_AT = 9, ITEMS_AT = 10;
// Where a kernel binds its list's order (any buffer, where it isn't laid
// out by place), its passes the copy laid out, the cells' counts and sums,
// and the order to write.
export const ORDER_AT = 11, COPY_AT = 12, TALLY_AT = 13, ORDERED_AT = 14;
// The sums' levels, each a word for 64 of the one before, and where each
// starts: as many cells as fit 128 MiB (branches-rt.ts `listed`).
const LEVELS = [5440 * 64, 5440, 128, 4], LEVEL_AT = LEVELS.map((_, i) => LEVELS.slice(0, i).reduce((a, b) => a + b, 0));

// WGSL reading a grid over list r: the cell of a place, how many items it
// has, and its k-th. Its header is the columns and rows (0 columns: no
// grid), the low corner and the cells per unit, words 0 to 5; from word 8
// each cell's count, then up to `cap` items' places in the list; or,
// `apart`, every cell's count and then every cell's items.
export function gridReads(r: number, binding: number, name: string, cap: number, two: boolean, ok = true, apart = false): string {
  const C = cap + 1, every = apart ? "lab_slot(k)" : "k", count = apart ? `${name}[8u + u32(c)]` : `${name}[8u + u32(c) * ${C}u]`, word = (k: number) => `bitcast<f32>(${name}[${k}u])`;
  const cellOf = (x: string, j: number) => `clamp(i32(floor((${x} - ${word(2 + j)}) * ${word(4 + j)})), 0i, i32(${name}[${j}u]) - 1i)`;
  return `
@group(0) @binding(${binding}) var<storage, read> ${name}: array<u32>;
fn lab_grid${r}_cell(x: f32${two ? ", y: f32" : ""}) -> i32 {
  ${ok ? `if (${name}[0] == 0u) { return -1i; }
  return ${two ? `${cellOf("y", 1)} * i32(${name}[0]) + ` : ""}${cellOf("x", 0)};` : "return -1i;"}
}
fn lab_grid${r}_count(c: i32) -> i32 {
  if (c < 0i) { return lab_list${r}_len(); }
  let n = ${count};
  if (n > ${cap}u) { return lab_list${r}_len(); }
  return i32(n);
}
${apart ? `fn lab_slot(k: i32) -> i32 { if (lab_job.spent == 2u) { return i32(lab_order[lab_job.list + u32(k)]); } return k; }
` : ""}fn lab_grid${r}_item(c: i32, k: i32) -> i32 {
  if (c < 0i) { return ${every}; }
  if (${count} > ${cap}u) { return ${every}; }
  return i32(${name}[${apart ? `8u + (arrayLength(&${name}) - 8u) / ${C}u + u32(c) * ${cap}u + u32(k)` : `8u + u32(c) * ${C}u + 1u + u32(k)`}]);
}`;
}

// The list a kernel reads: which of what its function captured it is, its
// items' leaves, and its grid's passes, where a fold reads it by one: `as`
// a number the same for grids filed by the same functions, `keeps` where
// the kernel's answers would be filed as its items were.
export interface KernelList { cap: number; item: Leaf[]; grid?: { cap: number; as: number; keeps?: true } }

// Which of its item's parts a function answers with as they were given: a
// place among the item's fields, a record's fields each, or null, not one.
type Part = { path: number[] } | Part[] | null;
const spread = (p: Part, n: number): Part[] => (p && "path" in p ? Array.from({ length: n }, (_, i) => ({ path: [...p.path, i] })) : p ?? Array.from({ length: n }, () => null));
// What function fn answers with, given item as its first parameter, and
// (`read`) the item's parts it looks into rather than hands on.
function partsOf(ir: CoreIR, fn: number, read: (at: number[]) => void): Part {
  const looked = (p: Part): void => { if (p && "path" in p) read(p.path); else p?.forEach(looked); };
  // A choice between two answers: where they are the same part, that one;
  // where not, both are looked into.
  const either = (a: Part, b: Part): Part => {
    if (a && b && "path" in a && "path" in b && a.path.join() === b.path.join()) return a;
    if (a && b && !("path" in a && "path" in b)) { const n = "path" in a ? (b as Part[]).length : a.length, x = spread(a, n), y = spread(b, n); return x.map((p, i) => either(p, y[i])); }
    looked(a); looked(b);
    return null;
  };
  const going = new Set<string>(), done = new Map<string, Part>();
  const called = (fn: number, xs: Part[]): Part => {
    const key = `${fn}:${JSON.stringify(xs)}`;
    if (done.has(key)) return done.get(key)!;
    // Round again (a loop): what goes in is taken as looked into.
    if (going.has(key) || going.size > 200) { xs.forEach(looked); return null; }
    going.add(key);
    const r = value(ir.funcs[fn].body, [...xs]);
    going.delete(key);
    done.set(key, r);
    return r;
  };
  const value = (e: SExpr, env: Part[]): Part => {
    switch (e.k) {
      case "local": return env[e.i] ?? null;
      case "let": env[e.i] = value(e.value, env); return value(e.body, env);
      case "if": { looked(value(e.cond, env)); return either(value(e.then, [...env]), value(e.else, [...env])); }
      case "make": return e.args.map((a) => value(a, env));
      case "get": { const r = value(e.rec, env); return spread(r, e.t.fields.length)[e.i] ?? null; }
      case "call": return called(e.fn, e.args.map((a) => value(a, env)));
      default: for (const k of kids(e)) looked(value(k, [...env])); return null;
    }
  };
  return called(fn, [{ path: [] }]);
}
// Whether a map's answers (function fn's) are filed as its items were:
// what the place and the reach read of an item, the map leaves alone.
export function keepsGrid(ir: CoreIR, fn: number, filing: number[]): boolean {
  const reads: number[][] = [];
  for (const f of filing) { const p = partsOf(ir, f, (at) => reads.push(at)); const all = (x: Part): void => { if (x && "path" in x) reads.push(x.path); else x?.forEach(all); }; all(p); }
  const answer = partsOf(ir, fn, () => undefined);
  return reads.every((at) => {
    let p = answer;
    for (const [d, i] of at.entries()) { if (p && "path" in p) return p.path.join() === at.slice(0, d).join(); p = p?.[i] ?? null; }
    const same = (x: Part, at: number[]): boolean => !!x && ("path" in x ? x.path.join() === at.join() : x.every((y, i) => same(y, [...at, i])));
    return same(p, at);
  });
}
// A module's functions `roots` and all they name, named in the order they
// are met: the same text where two modules file a grid the same way. A
// second name for a parameter (`let l2 = p0;`), which one module may have
// where the other doesn't, reads as the first (G38).
export function filingText(wgsl: string, roots: string[]): string {
  const parts = new Map([...wgsl.matchAll(/^(?:fn|struct) (\w+)[^]*?\n\}/gm)].map((m) => [m[1], m[0]]));
  const plain = (text: string): string => {
    const second = /^ *let (l\d+) = (p\d+);\n/m.exec(text);
    return second ? plain(text.replace(second[0], "").replace(new RegExp(`\\b${second[1]}\\b`, "g"), second[2])) : text;
  };
  const met = [...roots], out: string[] = [];
  for (let i = 0; i < met.length; i++) out.push(plain(parts.get(met[i]) ?? "").replace(/\b[A-Za-z_]\w*/g, (w) => { if (!parts.has(w)) return w; if (!met.includes(w)) met.push(w); return `$${met.indexOf(w)}`; }));
  return out.join("\n");
}

// The passes filing list 0 into its grid, entries of the kernel's own
// module (each entry's layout has only what it binds). `place` and
// `reach`: the program's functions of an item; `parts`: a place's numbers
// as WGSL reads of `q`; `words`: an item's. The buffer's length says how
// many cells fit.
export function gridPasses(place: string, reach: string, parts: string[], start: string, words: number): string {
  const two = parts.length === 2, C = KERNEL_CAP + 1;
  return `
@group(0) @binding(${FILED_AT}) var<storage, read_write> lab_grid: array<atomic<u32>>;
@group(0) @binding(${SPAN_AT}) var<storage, read_write> lab_span: array<atomic<u32>, 12>;
// The same words as an entry that shares none of them reads them: the
// header from word 6 of the span's, and the counts.
@group(0) @binding(${SPAN_AT}) var<storage, read> lab_head: array<u32, 12>;
@group(0) @binding(${FILED_AT}) var<storage, read_write> lab_counts: array<u32>;
@group(0) @binding(${ITEMS_AT}) var<storage, read_write> lab_items: array<u32>;
@group(0) @binding(${COPY_AT}) var<storage, read_write> lab_copy: array<u32>;
@group(0) @binding(${TALLY_AT}) var<storage, read_write> lab_tally: array<atomic<u32>>;
@group(0) @binding(${TALLY_AT}) var<storage, read_write> lab_sums: array<u32>;
@group(0) @binding(${ORDERED_AT}) var<storage, read_write> lab_ordered: array<u32>;
// A number as a u32 in the same order, 0 below them all: so a maximum
// starts from a cleared buffer.
fn lab_key(x: f32) -> u32 { let b = bitcast<u32>(x); return select(b | 0x80000000u, ~b, (b >> 31u) == 1u); }
fn lab_unkey(k: u32) -> f32 { return bitcast<f32>(select(~k, k & 0x7fffffffu, (k >> 31u) == 1u)); }
struct LabReach { p: vec2f, r: f32 }
fn lab_reach(i: u32) -> LabReach {
${start}  let it = lab_list0_at(i32(i));
  let q = ${place}(it);
  let p = vec2f(${parts[0]}, ${two ? parts[1] : "0.0"});
  return LabReach(p, abs(${reach}(it)) * 1.0001 + 1.0e-7);
}
fn lab_word(k: u32) -> f32 { return bitcast<f32>(lab_head[6u + k]); }
fn lab_header(k: u32, x: u32) { atomicStore(&lab_grid[k], x); atomicStore(&lab_span[6u + k], x); }
@compute @workgroup_size(64) fn lab_bounds(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x + g.y * 65535u * 64u;
  if (i >= lab_job.list) { return; }
  let a = lab_reach(i);
  if (!(all(abs(a.p) < vec2f(1.0e30)) && a.r < 1.0e30)) { atomicMax(&lab_span[5], 1u); return; }
  atomicMax(&lab_span[0], lab_key(-(a.p.x - a.r)));
  atomicMax(&lab_span[1], lab_key(-(a.p.y - a.r)));
  atomicMax(&lab_span[2], lab_key(a.p.x + a.r));
  atomicMax(&lab_span[3], lab_key(a.p.y + a.r));
  atomicMax(&lab_span[4], lab_key(a.r));
}
@compute @workgroup_size(1) fn lab_size() {
  if (lab_job.list == 0u || atomicLoad(&lab_span[5]) != 0u) { lab_header(0u, 0u); return; }
  let lo = vec2f(-lab_unkey(atomicLoad(&lab_span[0])), -lab_unkey(atomicLoad(&lab_span[1])));
  let hi = vec2f(lab_unkey(atomicLoad(&lab_span[2])), lab_unkey(atomicLoad(&lab_span[3])));
  let span = max(hi - lo, vec2f(1.0e-30));
  let most = f32((arrayLength(&lab_grid) - 8u) / ${C}u);
  let side = max(lab_unkey(atomicLoad(&lab_span[4])), ${two ? "sqrt(span.x) * sqrt(span.y / most)" : "span.x / most"});
  let sx = clamp(floor(span.x / side), 1.0, most);
  let sy = ${two ? "clamp(floor(span.y / side), 1.0, floor(most / sx))" : "1.0"};
  lab_header(0u, u32(sx));
  lab_header(1u, u32(sy));
  lab_header(2u, bitcast<u32>(lo.x));
  lab_header(3u, bitcast<u32>(lo.y));
  lab_header(4u, bitcast<u32>(sx / span.x));
  lab_header(5u, bitcast<u32>(${two ? "sy / span.y" : "0.0"}));
}
fn lab_cells() -> u32 { return lab_head[6] * lab_head[7]; }
@compute @workgroup_size(64) fn lab_clear(@builtin(global_invocation_id) g: vec3u) {
  if (g.x < lab_cells()) { lab_counts[8u + g.x] = 0u; }
}
@compute @workgroup_size(64) fn lab_file(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x + g.y * 65535u * 64u;
  let sx = i32(lab_head[6]);
  if (i >= lab_job.list || sx == 0i) { return; }
  let a = lab_reach(i);
  let last = vec2i(sx - 1i, i32(lab_head[7]) - 1i);
  let lo = vec2f(lab_word(2u), lab_word(3u));
  let scale = vec2f(lab_word(4u), lab_word(5u));
  let first = clamp(vec2i(floor((a.p - a.r - lo) * scale)), vec2i(0i), last);
  let past = clamp(vec2i(floor((a.p + a.r - lo) * scale)), vec2i(0i), last);
  for (var y = first.y; y <= past.y; y++) {
    for (var x = first.x; x <= past.x; x++) {
      let c = u32(y * sx + x);
      let k = atomicAdd(&lab_grid[8u + c], 1u);
      if (k < ${KERNEL_CAP}u) { lab_items[c * ${KERNEL_CAP}u + k] = i; }
    }
  }
}
@compute @workgroup_size(64) fn lab_sort(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= lab_cells()) { return; }
  let c = g.x * ${KERNEL_CAP}u;
  let n = lab_counts[8u + g.x];
  if (n == 0u || n > ${KERNEL_CAP}u) { return; }
  var xs: array<u32, ${KERNEL_CAP}>;
  for (var i = 0u; i < n; i++) { xs[i] = lab_items[c + i]; }
${[23, 10, 4, 1].map((h) => `  for (var i = ${h}u; i < n; i++) {
    let x = xs[i];
    var j = i;
    while (j >= ${h}u) {
      let y = xs[j - ${h}u];
      if (y < x) { break; }
      xs[j] = y;
      j -= ${h}u;
    }
    xs[j] = x;
  }
`).join("")}  for (var i = 0u; i < n; i++) { lab_items[c + i] = u32(lab_slot(i32(xs[i]))); }
}
// The list laid out by place (G36).
@compute @workgroup_size(64) fn lab_gather(@builtin(global_invocation_id) g: vec3u) {
  let s = g.x + g.y * 65535u * 64u;
  if (s >= lab_job.list) { return; }
  let i = lab_order[s];
  for (var j = 0u; j < ${words}u; j++) { lab_copy[s * ${words}u + j] = lab_list0[i * ${words}u + j]; }
}
fn lab_home(i: u32) -> u32 {
  let size = vec2i(i32(lab_head[6]), i32(lab_head[7]));
  if (size.x == 0i) { return 0u; }
  let c = clamp(vec2i(floor((lab_reach(i).p - vec2f(lab_word(2u), lab_word(3u))) * vec2f(lab_word(4u), lab_word(5u)))), vec2i(0i), size - 1i);
  return u32(c.y * size.x + c.x);
}
@compute @workgroup_size(64) fn lab_count(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x + g.y * 65535u * 64u;
  if (i < lab_job.list) { atomicAdd(&lab_tally[lab_home(i)], 1u); }
}
${[0, 1, 2].map((l) => `@compute @workgroup_size(64) fn lab_up${l}(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= ${LEVELS[l] / 64}u) { return; }
  var sum = 0u;
  for (var j = 0u; j < 64u; j++) { sum += lab_sums[${LEVEL_AT[l]}u + g.x * 64u + j]; }
  lab_sums[${LEVEL_AT[l + 1]}u + g.x] = sum;
}
@compute @workgroup_size(64) fn lab_down${l}(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= ${LEVELS[l] / 64}u) { return; }
  var sum = ${l === 2 ? `select(0u, lab_sums[${LEVEL_AT[3]}u], g.x == 1u)` : `lab_sums[${LEVEL_AT[l + 1]}u + g.x]`};
  for (var j = 0u; j < 64u; j++) {
    let at = ${LEVEL_AT[l]}u + g.x * 64u + j;
    let n = lab_sums[at];
    lab_sums[at] = sum;
    sum += n;
  }
}
`).join("")}@compute @workgroup_size(64) fn lab_place(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x + g.y * 65535u * 64u;
  if (i >= lab_job.list) { return; }
  let s = atomicAdd(&lab_tally[lab_home(i)], 1u);
  lab_ordered[s] = i;
  lab_ordered[lab_job.list + i] = s;
}
`;
}
