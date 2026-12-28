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
// A cell given more than KERNEL_CAP items, or places that aren't finite,
// reads every item, as a draw's does: slower, never another answer.
//
// Filing particles into cells by atomic counts is Simon Green's (Particle
// Simulation using CUDA, NVIDIA, 2010).

import type { Leaf } from "./gpu-draws.ts";

export const KERNEL_CAP = 96;
// Where a kernel binds its list and the list's grid, and where the grid's
// passes bind it to write, and the items' span.
export const LIST_AT = 6, GRID_AT = 7, FILED_AT = 8, SPAN_AT = 9;

// WGSL reading a grid over list r: the cell of a place, how many items it
// has, and its k-th. Its header is the columns and rows (0 columns: no
// grid), the low corner and the cells per unit, words 0 to 5; from word 8
// each cell's count, then up to `cap` items' places in the list.
export function gridReads(r: number, binding: number, name: string, cap: number, two: boolean, ok = true): string {
  const C = cap + 1, word = (k: number) => `bitcast<f32>(${name}[${k}u])`;
  const cellOf = (x: string, j: number) => `clamp(i32(floor((${x} - ${word(2 + j)}) * ${word(4 + j)})), 0i, i32(${name}[${j}u]) - 1i)`;
  return `
@group(0) @binding(${binding}) var<storage, read> ${name}: array<u32>;
fn lab_grid${r}_cell(x: f32${two ? ", y: f32" : ""}) -> i32 {
  ${ok ? `if (${name}[0] == 0u) { return -1i; }
  return ${two ? `${cellOf("y", 1)} * i32(${name}[0]) + ` : ""}${cellOf("x", 0)};` : "return -1i;"}
}
fn lab_grid${r}_count(c: i32) -> i32 {
  if (c < 0i) { return lab_list${r}_len(); }
  let n = ${name}[8u + u32(c) * ${C}u];
  if (n > ${cap}u) { return lab_list${r}_len(); }
  return i32(n);
}
fn lab_grid${r}_item(c: i32, k: i32) -> i32 {
  if (c < 0i) { return k; }
  if (${name}[8u + u32(c) * ${C}u] > ${cap}u) { return k; }
  return i32(${name}[8u + u32(c) * ${C}u + 1u + u32(k)]);
}`;
}

// The list a kernel reads: which of what its function captured it is, its
// items' leaves, and its grid's passes, where a fold reads it by one.
export interface KernelList { cap: number; item: Leaf[]; grid?: { cap: number } }

// The passes filing list 0 into its grid, entries of the kernel's own
// module (each entry's layout has only what it binds; there the grid's
// words are atomics). `place` and `reach`: the program's functions of an
// item; `parts`: a place's numbers as WGSL reads of `q`. The buffer's
// length says how many cells fit.
export function gridPasses(place: string, reach: string, parts: string[], start: string): string {
  const two = parts.length === 2, C = KERNEL_CAP + 1;
  return `
@group(0) @binding(${FILED_AT}) var<storage, read_write> lab_grid: array<atomic<u32>>;
@group(0) @binding(${SPAN_AT}) var<storage, read_write> lab_span: array<atomic<u32>, 6>;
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
fn lab_word(k: u32) -> f32 { return bitcast<f32>(atomicLoad(&lab_grid[k])); }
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
  if (lab_job.list == 0u || atomicLoad(&lab_span[5]) != 0u) { atomicStore(&lab_grid[0], 0u); return; }
  let lo = vec2f(-lab_unkey(atomicLoad(&lab_span[0])), -lab_unkey(atomicLoad(&lab_span[1])));
  let hi = vec2f(lab_unkey(atomicLoad(&lab_span[2])), lab_unkey(atomicLoad(&lab_span[3])));
  let span = max(hi - lo, vec2f(1.0e-30));
  let most = f32((arrayLength(&lab_grid) - 8u) / ${C}u);
  let side = max(lab_unkey(atomicLoad(&lab_span[4])), ${two ? "sqrt(span.x) * sqrt(span.y / most)" : "span.x / most"});
  let sx = clamp(floor(span.x / side), 1.0, most);
  let sy = ${two ? "clamp(floor(span.y / side), 1.0, floor(most / sx))" : "1.0"};
  atomicStore(&lab_grid[0], u32(sx));
  atomicStore(&lab_grid[1], u32(sy));
  atomicStore(&lab_grid[2], bitcast<u32>(lo.x));
  atomicStore(&lab_grid[3], bitcast<u32>(lo.y));
  atomicStore(&lab_grid[4], bitcast<u32>(sx / span.x));
  atomicStore(&lab_grid[5], bitcast<u32>(${two ? "sy / span.y" : "0.0"}));
}
fn lab_cells() -> u32 { return atomicLoad(&lab_grid[0]) * atomicLoad(&lab_grid[1]); }
@compute @workgroup_size(64) fn lab_clear(@builtin(global_invocation_id) g: vec3u) {
  if (g.x < lab_cells()) { atomicStore(&lab_grid[8u + g.x * ${C}u], 0u); }
}
@compute @workgroup_size(64) fn lab_file(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x + g.y * 65535u * 64u;
  let sx = i32(atomicLoad(&lab_grid[0]));
  if (i >= lab_job.list || sx == 0i) { return; }
  let a = lab_reach(i);
  let last = vec2i(sx - 1i, i32(atomicLoad(&lab_grid[1])) - 1i);
  let lo = vec2f(lab_word(2u), lab_word(3u));
  let scale = vec2f(lab_word(4u), lab_word(5u));
  let first = clamp(vec2i(floor((a.p - a.r - lo) * scale)), vec2i(0i), last);
  let past = clamp(vec2i(floor((a.p + a.r - lo) * scale)), vec2i(0i), last);
  for (var y = first.y; y <= past.y; y++) {
    for (var x = first.x; x <= past.x; x++) {
      let c = 8u + u32(y * sx + x) * ${C}u;
      let k = atomicAdd(&lab_grid[c], 1u);
      if (k < ${KERNEL_CAP}u) { atomicStore(&lab_grid[c + 1u + k], i); }
    }
  }
}
@compute @workgroup_size(64) fn lab_sort(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= lab_cells()) { return; }
  let c = 8u + g.x * ${C}u;
  let n = atomicLoad(&lab_grid[c]);
  if (n > ${KERNEL_CAP}u) { return; }
  var xs: array<u32, ${KERNEL_CAP}>;
  for (var i = 0u; i < n; i++) {
    let x = atomicLoad(&lab_grid[c + 1u + i]);
    var j = i;
    while (j > 0u && xs[j - 1u] > x) { xs[j] = xs[j - 1u]; j--; }
    xs[j] = x;
  }
  for (var i = 0u; i < n; i++) { atomicStore(&lab_grid[c + 1u + i], xs[i]); }
}
`;
}
