import { CONS, NIL } from "./std-ids.ts";

// A page's one WebGPU device (G13, docs/design/targets/GPU-DATA.md): the
// maps' kernels (compiler/src/branches-rt.ts) and the frames' draws
// (gpu-frame.ts) ask for it here, so a buffer one makes the other can bind.
// Null where there is no WebGPU, or no adapter or device. Asked for once.

// What of WebGPU this asks for, typed loosely: the compiler's runtime has
// no DOM types.
interface Gpu { requestAdapter(): Promise<{ requestDevice(): Promise<unknown> } | null> }
let device: Promise<unknown> | undefined;
export function pageDevice<D>(): Promise<D | null> {
  device ??= (async () => {
    const gpu = (globalThis as { navigator?: { gpu?: Gpu } }).navigator?.gpu;
    const adapter = await gpu?.requestAdapter().catch(() => null);
    const dev = await adapter?.requestDevice().catch(() => null);
    if (!dev) return null;
    // A shader or pipeline the device refused says why on the console.
    (dev as { addEventListener?(t: string, f: (e: { error: { message: string } }) => void): void }).addEventListener?.("uncapturederror", (e) => console.error(`WebGPU: ${e.error.message}`));
    return dev;
  })();
  return device as Promise<D | null>;
}

// Whether the page's frames draw with WebGPU (gpu-frame.ts, once opened):
// only then may a list stay on the GPU, a draw its only reader there.
let frames = false;
export const framesOnGpu = () => frames;
export const drawnOnGpu = (on: boolean) => { frames = on; };

// A list kept on the GPU between ticks (G13b, GPU-DATA.md): the buffer of
// its items' words, `words` an item, `n` items. A kernel takes its buffer
// as its items and a draw as its instances; nothing on the CPU reads its
// items, but a test or a value viewer may await `items()`, which maps the
// buffer back. Never equal to another: each tick's is new.
//
// Its buffer goes back to its kernel (`back`) once no cell holds it and
// no handler runs (G27b), so the next tick writes into the one before last
// and the page makes no buffer a tick. Between events only cells hold such
// a list: the compiler keeps it there only when nothing else holding it
// outlives the handler (gpu-resident.ts). Its `items()` then refuse.
interface Freed { destroy(): void }
// Lists that may go back: how many are made and not gone, and those made
// or whose last cell let go since the last quiet moment (one a handler
// made and gave to the next kernel, never a cell's, among them).
let live = 0, unsure = false;
const loose = new Set<GpuItems>();
const freed = typeof FinalizationRegistry === "undefined" ? null : new FinalizationRegistry<Freed>((b) => b.destroy());
export class GpuItems {
  readonly onGpu = true;
  readonly buffer: unknown;
  readonly n: number;
  readonly words: number;
  readonly items: () => Promise<unknown[]>;
  // How many cells hold it, and whether its buffer went back.
  cells = 0;
  gone = false;
  private readonly back?: (buffer: unknown) => void;
  // A list made on the GPU (C376b): made again as written, for a frame
  // drawn without WebGPU, which can't wait for `items()`.
  readonly cpu?: () => unknown;
  constructor(buffer: unknown, n: number, words: number, items: () => Promise<unknown[]>, back?: (buffer: unknown) => void, cpu?: () => unknown) {
    this.buffer = buffer; this.n = n; this.words = words; this.back = back; this.cpu = cpu;
    this.items = () => (this.gone ? Promise.reject(new Error("a list kept on the GPU was written over: no cell holds it")) : items());
    freed?.register(this, buffer as Freed, this);
    if (back) { live++; loose.add(this); }
  }
  // Its buffer to its kernel, the collector's hold on it let go.
  giveBack(): void {
    if (this.gone || !this.back) return;
    this.gone = true;
    live--;
    freed?.unregister(this);
    this.back(this.buffer);
  }
}
// The kept lists in a value a cell holds: through records (their fields,
// a JavaScript class's f0, f1, …, or `fields`), never into a list or
// another case's value, which can't hold one (gpu-resident.ts). A value
// too big to look through, or a function, which may capture one, and
// nothing goes back from then on.
const LOOK = 4096;
function keptIn(v: unknown, into: Set<GpuItems>): void {
  const todo: unknown[] = [v], seen = new Set<object>();
  for (let x; todo.length;) {
    x = todo.pop();
    if (typeof x === "function") { if (!(x as unknown as Record<symbol, unknown>)[Symbol.for("ters.cell")]) unsure = true; continue; }
    if (typeof x !== "object" || x === null || seen.has(x)) continue;
    if (x instanceof GpuItems) { into.add(x); continue; }
    if (Array.isArray(x) || ArrayBuffer.isView(x) || x instanceof ArrayBuffer || x instanceof Map || x instanceof Set) continue;
    // A list's cell, or another case's value (compiled code's `$c`).
    const tag = (x as { tag?: unknown }).tag;
    if (tag === CONS || tag === NIL || (x as { $c?: unknown }).$c !== undefined) continue;
    seen.add(x);
    if (seen.size > LOOK) { unsure = true; return; }
    const fs = (x as { fields?: unknown }).fields;
    if (Array.isArray(fs)) todo.push(...fs);
    for (const k in x) if (k !== "fields") todo.push((x as Record<string, unknown>)[k]);
  }
}
// A cell's value `was` replaced by `now`.
export function cellHolds(was: unknown, now: unknown): void {
  if (!live || unsure) return;
  const a = new Set<GpuItems>(), b = new Set<GpuItems>();
  if (was !== undefined) keptIn(was, a);
  keptIn(now, b);
  for (const g of b) if (!a.has(g)) g.cells++;
  for (const g of a) if (!b.has(g) && --g.cells === 0) loose.add(g);
}
// No handler runs (cells.ts flush): every list no cell holds goes back.
export function cellsQuiet(): void {
  if (!loose.size) return;
  const gs = [...loose];
  loose.clear();
  if (unsure) return;
  for (const g of gs) if (g.cells === 0) g.giveBack();
}
export const isGpuItems = (x: unknown): x is GpuItems => x instanceof GpuItems;
