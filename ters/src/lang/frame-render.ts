// A frame rendered on a canvas (G9b, FRAMES.md): with WebGPU where the
// compiled page printed a site for every draw (gpu-frame.ts), else on the
// CPU (raster.ts). Given to html.ts (useRender) by a page that renders.

import { fromList, META, type Data, type Value } from "./run-values.ts";
import type { El, Mount } from "./html.ts";
import { instanceOf, outlineOf, pickedAt, pickedOf, rasterize, type Picked } from "./raster.ts";
import { GpuFrames, sitedOf } from "./gpu-frame.ts";
import { drawnOnGpu } from "./gpu-device.ts";
import { FRAME_V } from "./std-ids.ts";

// A canvas renders with WebGPU when every draw of its first frame has a
// site the compiled page printed (gpu-frame.ts), and with raster.ts on the
// CPU otherwise: a canvas keeps the one kind of context it first gave. While
// WebGPU starts, the latest frame waits and is drawn once it can be.
// `scale`: on the CPU, how many of the canvas's pixels one drawn pixel
// covers on each side. A frame that runs out of its time (the editor's
// second) is drawn next at half the size and scaled up (I400: Lights and
// panes took 1.6 to 2.1 s a frame without WebGPU and never drew; the cost
// goes with the pixels).
const rendering = new WeakMap<El, { gpu: GpuFrames | null | "opening"; latest: Value | null; scale: number }>();
// Every draw with a site (a copy pass has none to have).
const listed = (v: Value): Value[] => (Array.isArray(v) ? v : fromList(v));
// A Float32 that compiled code holds as its number (C373) is its own field.
const fieldOf = (o: Value, i: number): Value => (typeof o === "number" ? o : (o as unknown as Record<string, Value>)[`f${i}`] ?? (o as Data).fields[i]);
const allSited = (frame: Value) => listed(fieldOf(frame, 0)).every((p) => (p as Data).tag === FRAME_V.copy || listed(fieldOf(p, 3)).every((d) => sitedOf(d as Data)));
// A pick, with the node of the draw's vertex function when it's known: a
// compiled draw's site names it, the evaluator's closure is its lambda.
export type ShownPick = Picked & { vertexNode?: string };
export interface Shown {
  frame: Value;
  pick: (x: number, y: number, width: number, height: number, unread: { pass: number; draw: number }[]) => ShownPick | null;
  // A picked instance's triangles in this frame, in pixels (G21d2).
  outline: (at: { pass: number; draw: number; instance: number }, width: number, height: number) => [number, number][][] | null;
  // The instance itself, read again from this frame (G22b).
  item: (at: { pass: number; draw: number; instance: number }) => Value | undefined;
  // An item of a list the frame draws, picked as a click on it (G22d).
  pickItem: (list: Value, instance: number) => ShownPick | null;
}
const vertexNode = (d: Data): string | undefined => {
  const site = sitedOf(d)?.site, f = d.fields[2] as unknown;
  const meta = typeof f === "function" ? (f as unknown as Record<symbol, { lambda?: string } | undefined>)[META] : undefined;
  return site?.vertex ?? meta?.lambda;
};
export function renderFrame(e: El, v: Value | null, call: Mount["call"], redraw?: () => void): void {
  if (v === null) return;
  let r = rendering.get(e);
  if (!r) {
    r = { gpu: null, latest: null, scale: 1 };
    rendering.set(e, r);
    if ((globalThis.navigator as Navigator | undefined)?.gpu && allSited(v)) {
      const state = r;
      state.gpu = "opening";
      void GpuFrames.open(e as unknown as HTMLCanvasElement).catch(() => null).then((g) => {
        state.gpu = g;
        // Lists may stay on the GPU only while the frames draw there (G13b).
        drawnOnGpu(!!g);
        // Drawn again by the page, within its time, where it can be: a
        // frame then drawn on the CPU (no adapter) is one the page's time
        // stops (I9001).
        if (state.latest !== null) { if (redraw) redraw(); else renderFrame(e, state.latest, call); }
      });
    }
  }
  r.latest = v;
  // The latest frame, and its pick, on the canvas for the editor's Pick to
  // draw again at a pixel (G21c, SCENE-VIEW.md). The pick is this module's:
  // a compiled page runs with a runtime of its own, whose textures
  // (frame-textures.ts) the editor's copy of raster.ts wouldn't see.
  const frame = v;
  (e as unknown as { tersFrame?: Shown }).tersFrame = { frame, pick: (x, y, width, height, unread) => {
    const p = pickedAt(frame, width, height, x, y, call, unread);
    return p && { ...p, vertexNode: vertexNode(p.drawn) };
  }, outline: (at, width, height) => outlineOf(frame, width, height, at, call), item: (at) => instanceOf(frame, at), pickItem: (list, instance) => {
    const p = pickedOf(frame, list, instance);
    return p && { ...p, vertexNode: vertexNode(p.drawn) };
  } };
  if (r.gpu === "opening") return;
  if (r.gpu && r.gpu.draw(v, sitedOf) !== false) return;
  const c = e.getContext?.("2d");
  if (!c?.createImageData || !c.putImageData || v === null) return;
  const w = e.width || 300, h = e.height || 150;
  // Smaller needs somewhere to draw it first, to scale up from.
  const doc = (e as unknown as { ownerDocument?: { createElement?: (t: string) => unknown } }).ownerDocument;
  const small = c.drawImage && doc?.createElement ? () => doc.createElement!("canvas") as HTMLCanvasElement : null;
  const s = small ? r.scale : 1, sw = Math.max(1, Math.round(w / s)), sh = Math.max(1, Math.round(h / s));
  let img: ReturnType<typeof rasterize>;
  try { img = rasterize(v, sw, sh, call); } catch (err) {
    // Out of its time, it says it can be drawn again smaller (html.ts watch).
    if (small && r.scale < 8 && err && typeof err === "object") { r.scale *= 2; (err as { again?: boolean }).again = true; }
    throw err;
  }
  if (s === 1) {
    const out = c.createImageData(w, h);
    out.data.set(img.rgba);
    c.putImageData(out, 0, 0);
    return;
  }
  const into = small!();
  into.width = sw, into.height = sh;
  const ic = into.getContext("2d")!, out = ic.createImageData(sw, sh);
  out.data.set(img.rgba);
  ic.putImageData(out, 0, 0);
  c.imageSmoothingEnabled = true;
  c.drawImage!(into, 0, 0, w, h);
}

