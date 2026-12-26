// A frame drawn on the CPU (BACKLOG G9b, docs/design/targets/FRAMES.md):
// the reference a GPU's drawing is checked against, and what draws a frame
// where there is no WebGPU. Each draw's vertex function places each corner
// of its mesh for each instance, in clip space (x, y from −1 to 1, y up; z
// from 0 to 1, near to far; w for perspective), and each triangle is filled
// pixel by pixel, at pixel centres: what the vertex functions carried is
// put between the corners in perspective, and the fragment function gives
// the pixel's colour. A pass with depth keeps the nearest pixel; a draw
// whose colour has an alpha is see-through: tested against the depth, but
// writing none, so what is drawn after it and behind it still shows
// (G26, as engines draw their transparent queue). This is
// the triangle setup of every rasterizer (Pineda's edge functions, 1988),
// with WebGPU's conventions, so the two draw the same frame.
//
// Kept simple on purpose: a triangle with a corner behind the eye (w ≤ 0)
// isn't drawn rather than clipped.
// A corner or a pixel with no answer (a fragment's Choice that gave none)
// is left out, as a shader's `discard` leaves one out.

import { fromList, type Data, type Value } from "./run-values.ts";
import { deadline, OutOfSteps } from "./over.ts";
import { NoValue } from "./cells.ts";
import { FRAME_V, TRUE } from "./std-ids.ts";
import { withTextures, type Texture } from "./frame-textures.ts";

export interface Image { width: number; height: number; rgba: Uint8ClampedArray }

type Call = (f: Value, ...args: Value[]) => Value;

// A field of a record, the evaluator's (fields) or compiled code's (f0, f1, …).
const part = (o: Value, i: number): Value => {
  const r = o as unknown as Record<string, Value>;
  return r[`f${i}`] ?? (o as Data).fields[i];
};
// The items of a list, the evaluator's or compiled code's, or an array.
// A list's items: an array as it is, a list over one (bytes.ts ItemsList)
// or an array value (array-view.ts ArrayView) read out, told apart by
// shape as gpu-frame.ts's are; any other list walked.
const items = (v: Value): Value[] => {
  if (Array.isArray(v)) return v;
  const o = v as unknown as { items?: () => Value[]; buf?: { items: Value[] }; start?: number; n?: number; onGpu?: true; cpu?: () => Value };
  // A list made on the GPU (C376b) is made again here, as written.
  if (o.onGpu && o.cpu) return items(o.cpu());
  if (o.onGpu) throw new Error("a list kept on the GPU has no items on the CPU");
  if (typeof o.items === "function") return o.items();
  if (o.buf && typeof o.n === "number") return o.buf.items.slice(o.start!, o.start! + o.n);
  return fromList(v);
};
// The Float64s of a record of Float64s (a Vec3, a Colour), in order.
function floats(v: Value, out: number[] = []): number[] {
  if (typeof v === "number") { out.push(v); return out; }
  if (typeof v !== "object" || v === null) return out;
  const d = v as Data;
  if (Array.isArray(d.fields)) { for (const f of d.fields) floats(f, out); return out; }
  for (let i = 0; `f${i}` in (v as object); i++) floats(part(v, i), out);
  return out;
}
// What a vertex function carried, with its Float64s replaced by xs in
// order (the corners' put between); anything else as the first corner's.
function rebuilt(v: Value, xs: number[], at = { i: 0 }): Value {
  if (typeof v === "number") return xs[at.i++];
  if (typeof v !== "object" || v === null) return v;
  const d = v as Data;
  if (Array.isArray(d.fields)) return { tag: d.tag, fields: d.fields.map((f) => rebuilt(f, xs, at)) } as unknown as Value;
  const o = Object.assign(Object.create(Object.getPrototypeOf(v)), v) as Record<string, Value>;
  for (let i = 0; `f${i}` in o; i++) o[`f${i}`] = rebuilt(o[`f${i}`], xs, at);
  return o as unknown as Value;
}

// A CSS colour as red, green, blue and alpha from 0 to 1: #rgb, #rrggbb,
// #rrggbbaa, rgb() and rgba(). Anything else is black.
export function cssColour(t: string): [number, number, number, number] {
  const s = t.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join("") : hex[1];
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
    return [n(0), n(2), n(4), h.length === 8 ? n(6) : 1];
  }
  const f = /^rgba?\(([^)]*)\)$/i.exec(s);
  if (f) {
    const p = f[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (p.length >= 3 && p.slice(0, 3).every(Number.isFinite)) return [p[0] / 255, p[1] / 255, p[2] / 255, Number.isFinite(p[3]) ? p[3] : 1];
  }
  return [0, 0, 0, 1];
}

// A call's answer, or undefined when it has none (html.ts's NoAnswer, a
// formula's NoValue).
const answer = (call: Call, f: Value, ...xs: Value[]): Value | undefined => {
  try { return call(f, ...xs); } catch (e) { if (e instanceof NoValue || (e instanceof Error && e.message === "no value")) return undefined; throw e; }
};

// The frame's passes drawn in order: each into the screen's image or into
// a texture of its own size, which a later pass's fragment reads with
// `sampled` (frame-textures.ts, G10).
export function rasterize(frame: Value, width: number, height: number, call: Call): Image {
  return drawn(frame, width, height, call, null);
}

// What a pixel shows, picked (G21b, docs/design/editor/SCENE-VIEW.md): the
// frame drawn once more, only at that pixel, keeping which instance of
// which draw the pixel's colour came from, so a pick never disagrees with
// the picture. Depth, a fragment with no answer and the vertex functions'
// own placing count as they do when drawing; a fragment whose alpha is 0
// shows nothing, so picks nothing. A pass into a texture is drawn as ever
// (a later fragment may read it) and never picked. x and y are the pixel's
// column and row, from the top left.
// `list`: the draw's instances, as the frame held them (G21d: found again in
// the page's state by identity); `drawn`: the draw itself.
export interface Picked { pass: number; draw: number; instance: number; item: Value; list: Value; drawn: Data }
interface Pick { x: number; y: number; hit: Picked | null; pass: number; draw: number; unread: { pass: number; draw: number }[] }
export function pickedAt(frame: Value, width: number, height: number, x: number, y: number, call: Call, unread: { pass: number; draw: number }[] = []): Picked | null {
  if (!(x >= 0 && x < width && y >= 0 && y < height)) return null;
  const pick: Pick = { x: Math.floor(x), y: Math.floor(y), hit: null, pass: 0, draw: 0, unread };
  drawn(frame, width, height, call, pick);
  return pick.hit;
}

// The picked instance's outline in a frame (G21d2): its triangles in
// pixels, y down, from the vertex function alone, so a new frame's outline
// costs one instance's corners. Null where the frame has no such instance,
// draws it into a texture, or keeps its list on the GPU.
// The draw of a frame over this list, by identity (G22d): an item chosen
// from the state's list is picked as a click on it would be.
export function pickedOf(frame: Value, list: Value, instance: number): Picked | null {
  const passes = items(part(frame, 0));
  for (let p = 0; p < passes.length; p++) {
    const pass = passes[p] as Data;
    if (pass.tag === FRAME_V.copy || (part(pass, 0) as Data).tag === FRAME_V.texture) continue;
    const ds = items(part(pass, 3));
    for (let k = 0; k < ds.length; k++) {
      const d = ds[k] as Data;
      if (d.fields[1] !== list) continue;
      let it: Value | undefined;
      try { it = items(list)[instance]; } catch { return null; }
      return it === undefined ? null : { pass: p, draw: k, instance, item: it, list, drawn: d };
    }
  }
  return null;
}

// The instance at a pick's place in a frame (G22b), or undefined.
export function instanceOf(frame: Value, at: { pass: number; draw: number; instance: number }): Value | undefined {
  const pass = items(part(frame, 0))[at.pass] as Data | undefined;
  if (!pass || pass.tag === FRAME_V.copy) return undefined;
  const d = items(part(pass, 3))[at.draw] as Data | undefined;
  try { return d && items(d.fields[1])[at.instance]; } catch { return undefined; }
}

export function outlineOf(frame: Value, width: number, height: number, at: { pass: number; draw: number; instance: number }, call: Call): [number, number][][] | null {
  const pass = items(part(frame, 0))[at.pass] as Data | undefined;
  if (!pass || pass.tag === FRAME_V.copy || (part(pass, 0) as Data).tag === FRAME_V.texture) return null;
  const d = items(part(pass, 3))[at.draw] as Data | undefined;
  if (!d) return null;
  const [mesh, instances, vertex] = d.fields;
  let it: Value | undefined;
  try { it = items(instances)[at.instance]; } catch { return null; }
  if (it === undefined) return null;
  const placed = items(part(mesh, 0)).map((c) => {
    const pl = answer(call, vertex, it, c);
    if (pl === undefined) return null;
    const pos = floats(part(pl, 0)), w = pos.length >= 4 ? pos[3] : 1;
    return w > 0 ? [(pos[0] / w + 1) / 2 * width, (1 - pos[1] / w) / 2 * height] as [number, number] : null;
  });
  const tris = items(part(mesh, 1)).map(Number), out: [number, number][][] = [];
  for (let t = 0; t + 2 < tris.length; t += 3) {
    const tri = [placed[tris[t]], placed[tris[t + 1]], placed[tris[t + 2]]];
    if (tri.every((p) => p && Number.isFinite(p[0]) && Number.isFinite(p[1]))) out.push(tri as [number, number][]);
  }
  return out;
}

function drawn(frame: Value, width: number, height: number, call: Call, pick: Pick | null): Image {
  const screen = { width, height, colour: new Float64Array(width * height * 4) };
  const textures = new Map<string, Texture>();
  withTextures(textures, () => {
    let passAt = -1;
    for (const pass of items(part(frame, 0))) {
      passAt++;
      if ((pass as Data).tag === FRAME_V.copy) { const [name, t] = copied(pass); textures.set(name, t); continue; }
      const into = part(pass, 0) as Data;
      const t = into.tag === FRAME_V.texture ? { width: Math.max(1, Number(part(into, 1))), height: Math.max(1, Number(part(into, 2))) } : null;
      const target = t ? { ...t, colour: new Float64Array(t.width * t.height * 4) } : screen;
      const [r, g, b, a] = cssColour(String(part(pass, 1)));
      for (let p = 0; p < target.width * target.height; p++) target.colour.set([r, g, b, a], p * 4);
      const tested = (part(pass, 2) as Data).tag === TRUE || (part(pass, 2) as unknown) === true;
      const depth = tested ? new Float64Array(target.width * target.height).fill(1) : null;
      items(part(pass, 3)).forEach((d, k) => {
        if (pick) { pick.pass = passAt; pick.draw = k; }
        drawOne(d as Data, target.width, target.height, call, target.colour, depth, t ? null : pick);
      });
      // Kept as a texture is stored: each part from 0 to 1.
      if (t) { for (let i = 0; i < target.colour.length; i++) target.colour[i] = Math.min(1, Math.max(0, target.colour[i])); textures.set(String(part(into, 0)), target); }
    }
  });
  if (pick) return { width, height, rgba: new Uint8ClampedArray(0) };
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < screen.colour.length; i++) rgba[i] = Math.round(Math.min(1, Math.max(0, screen.colour[i])) * 255);
  return { width, height, rgba };
}

// A copy pass (G11): the texture its target names holds the image, at the
// image's own size, each part kept from 0 to 1 as a texture keeps it.
export function copied(pass: Value): [string, Texture] {
  const image = part(pass, 0), into = part(pass, 1) as Data;
  if (into.tag !== FRAME_V.texture) throw new Error("copy puts an image into a texture, not the screen");
  const width = Number(part(image, 0)), height = Number(part(image, 1)), texels = items(part(image, 2));
  if (!(width >= 1 && height >= 1) || texels.length !== width * height) throw new Error(`an image ${width} by ${height} has ${width * height} texels, not ${texels.length}`);
  const colour = new Float64Array(width * height * 4);
  texels.forEach((t, i) => { for (let k = 0; k < 4; k++) colour[i * 4 + k] = Math.min(1, Math.max(0, Number(part(t, k)))); });
  return [String(part(into, 0)), { width, height, colour }];
}

interface Placed { x: number; y: number; z: number; w: number; carried: Value; leaves: number[] }

function drawOne(d: Data, width: number, height: number, call: Call, colour: Float64Array, depth: Float64Array | null, pick: Pick | null): void {
  const [mesh, instances, vertex, fragment] = d.fields;
  const corners = items(part(mesh, 0)), tris = items(part(mesh, 1)).map(Number);
  let at = -1, listed: Value[];
  // A list kept on the GPU (G13b) has no items here: a pick passes it by,
  // naming the draw (SCENE-VIEW.md).
  try { listed = items(instances); } catch (e) { if (!pick) throw e; pick.unread.push({ pass: pick.pass, draw: pick.draw }); return; }
  for (const it of listed) {
    at++;
    const hit = pick ? () => { pick.hit = { pass: pick.pass, draw: pick.draw, instance: at, item: it, list: instances, drawn: d }; } : null;
    // Each corner placed once for this instance.
    const placed: (Placed | null)[] = corners.map((c) => {
      const pl = answer(call, vertex, it, c);
      if (pl === undefined) return null;
      const pos = floats(part(pl, 0));
      const carried = part(pl, 1);
      const w = pos.length >= 4 ? pos[3] : 1;
      return { x: pos[0], y: pos[1], z: pos[2] ?? 0, w, carried, leaves: floats(carried) };
    });
    for (let t = 0; t + 2 < tris.length; t += 3) {
      const [a, b, c] = [placed[tris[t]], placed[tris[t + 1]], placed[tris[t + 2]]];
      if (a && b && c && a.w > 0 && b.w > 0 && c.w > 0) triangle(a, b, c, width, height, call, fragment, colour, depth, pick, hit);
    }
  }
}

function triangle(a: Placed, b: Placed, c: Placed, width: number, height: number, call: Call, fragment: Value, colour: Float64Array, depth: Float64Array | null, pick: Pick | null = null, hit: (() => void) | null = null): void {
  // In pixels, y down, with z and 1/w kept for depth and perspective.
  const screen = (p: Placed) => ({ x: (p.x / p.w + 1) / 2 * width, y: (1 - p.y / p.w) / 2 * height, z: p.z / p.w, q: 1 / p.w });
  const A = screen(a), B = screen(b), C = screen(c);
  const area = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
  if (area === 0 || !Number.isFinite(area)) return;
  let x0 = Math.max(0, Math.floor(Math.min(A.x, B.x, C.x))), x1 = Math.min(width - 1, Math.ceil(Math.max(A.x, B.x, C.x)));
  let y0 = Math.max(0, Math.floor(Math.min(A.y, B.y, C.y))), y1 = Math.min(height - 1, Math.ceil(Math.max(A.y, B.y, C.y)));
  if (pick) {
    // Only the picked pixel, and no fragment asked where the box misses it.
    if (pick.x < x0 || pick.x > x1 || pick.y < y0 || pick.y > y1) return;
    x0 = x1 = pick.x; y0 = y1 = pick.y;
  }
  const n = a.leaves.length;
  const leaves = new Array<number>(n);
  for (let y = y0; y <= y1; y++) {
  // A page's deadline, a row at a time: compiled fragments spend no steps,
  // so a frame too big for its time ran to its end (I9001: Lights and
  // panes without WebGPU, 7.7 s a frame, twice before I400's smaller size).
  if (!pick && deadline.over?.()) throw new OutOfSteps();
  for (let x = x0; x <= x1; x++) {
    const px = x + 0.5, py = y + 0.5;
    // How much of each corner is at the pixel's centre.
    const wa = ((B.x - px) * (C.y - py) - (B.y - py) * (C.x - px)) / area;
    const wb = ((C.x - px) * (A.y - py) - (C.y - py) * (A.x - px)) / area;
    const wc = 1 - wa - wb;
    if (wa < 0 || wb < 0 || wc < 0) continue;
    const z = wa * A.z + wb * B.z + wc * C.z;
    if (z < 0 || z > 1) continue;
    const at = y * width + x;
    if (depth && !(z < depth[at])) continue;
    // In perspective: each corner's share over its w, then over their sum.
    const qa = wa * A.q, qb = wb * B.q, qc = wc * C.q, q = qa + qb + qc;
    for (let i = 0; i < n; i++) leaves[i] = (qa * a.leaves[i] + qb * (b.leaves[i] ?? 0) + qc * (c.leaves[i] ?? 0)) / q;
    const shade = answer(call, fragment, n ? rebuilt(a.carried, leaves) : a.carried);
    if (shade === undefined) continue;
    const k = floats(shade);
    const alpha = k.length >= 4 ? Math.min(1, Math.max(0, k[3])) : 1;
    if (hit) { if (alpha > 0) hit(); if (depth) depth[at] = z; continue; }
    for (let i = 0; i < 3; i++) colour[at * 4 + i] = alpha * (k[i] ?? 0) + (1 - alpha) * colour[at * 4 + i];
    colour[at * 4 + 3] = alpha + (1 - alpha) * colour[at * 4 + 3];
    if (depth && k.length < 4) depth[at] = z;
  }
  }
}
