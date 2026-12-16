// Lights and panes as it was on 2026-12-15 (compiler/test/programs/lights-gpu, G28b): tinted panes at their
// depths and sparks among them, each lamp's shadow map keeping the panes'
// depth and tint. Interpreted here: the panes and sparks, the passes, and
// light through a pane coloured by it. These were rain-page's fronds tests
// (G26b, G15c) until the rain split (G28).

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { infer } from "../src/lang/infer.ts";
import { loadProgram } from "../src/lang/load.ts";
import { makeRunner, type Value } from "../src/lang/run.ts";
import { evaluatorCall } from "../src/lang/html.ts";
import { rasterize } from "../src/lang/raster.ts";
import { FALSE, FRAME_V } from "../src/lang/std.ts";
import { listOf } from "../src/lang/std-values.ts";

const p = loadProgram(join(import.meta.dirname, "../../compiler/test/programs/lights-gpu"));
// The back wall's lightmap and the pillars' field traced small: the
// evaluator takes about 25 ms a texel, and no test here reads them.
for (const [n, v] of [["wall width", 16], ["wall height", 12], ["field width", 16], ["field height", 12]] as const) {
  const d = p.own.defs.find((d) => p.pres.names[d] === n)!;
  (p.code.nodes[(p.code.nodes[d] as { body: string }).body] as { value: number }).value = v;
}
const info = infer(p.code, p.pres.names, undefined, p.options);
const named = (n: string) => p.own.defs.find((d) => p.pres.names[d] === n)!;
const r = makeRunner(p.code, info, { print: () => {} });
const call = (f: string, ...xs: Value[]) => [...r.call(r.value(named(f)), ...xs)][0] as Value;
type Rec = { fields: Value[] };
const num = (v: Value) => (typeof v === "number" ? v : (v as Rec).fields[0] as number);
const items = (l: Value) => { const out: Rec[] = []; for (let c = l as Rec; c.fields.length; c = c.fields[1] as Rec) out.push(c.fields[0] as Rec); return out; };
const no = { tag: FALSE, fields: [] } as unknown as Value;
const frame = call("frame of", r.value(named("start room"))) as Rec;
const passes = items(frame.fields[0]).filter((p) => (p as unknown as { tag: string }).tag === FRAME_V.pass);

test("lights: checked; panes at their depths, farthest first, with the sparks among them (G26b)", () => {
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const panes = items(call("panes at", 0));
  assert.equal(panes.length, 12);
  // How far back: panes from 0.54 to 0.92, made farthest first so each is
  // drawn over those behind it; sparks 0.3 to 0.9.
  const far = panes.map((f) => num(f.fields[1]));
  for (const f of far) assert.ok(f >= 0.5 && f <= 0.93);
  for (let i = 1; i < far.length; i++) assert.ok(far[i] < far[i - 1]);
  const sparks = items(call("sparks at", 0));
  assert.equal(sparks.length, 60);
  for (const f of sparks) assert.ok(num(f.fields[2]) >= 0.3 && num(f.fields[2]) <= 0.9);
  assert.ok(sparks.some((f) => num(f.fields[2]) < 0.4) && sparks.some((f) => num(f.fields[2]) > 0.8));
  const pass = passes.at(-1)!;
  assert.equal(items(pass.fields[3]).length, 3, "room, panes, sparks");
});

test("lights: each lamp's shadow map keeps the panes' depth and tint, and colours the light through them (G15c)", () => {
  // Three shadow maps, one a lamp, then the picture.
  const into = passes.map((p) => p.fields[0] as unknown as { tag: string; fields: Value[] });
  assert.deepEqual(into.map((t) => (t.tag === FRAME_V.texture ? String(t.fields[0]) : "screen")), ["shadow one", "shadow two", "shadow three", "screen"]);
  // A shadow map keeps the panes' depth from its lamp: some texels nearer than the front.
  const one = rasterize({ ...frame, fields: [listOf([passes[0]])] } as unknown as Value, 48, 36, evaluatorCall).rgba;
  let near = 0;
  for (let i = 0; i < one.length; i += 4) if (one[i] < 250) near++;
  assert.ok(near > 20, `${near} texels with a pane`);
  // With the maps kept empty (no pane in the way of any lamp) the panes
  // are lit by white light: the light through a nearer pane is dimmer.
  const empty = { ...frame, fields: [listOf(items(frame.fields[0]).map((p) => (passes.slice(0, 3).includes(p) ? { ...p, fields: [p.fields[0], p.fields[1], p.fields[2], listOf([])] } : p)))] };
  const a = rasterize(frame as unknown as Value, 32, 24, evaluatorCall).rgba, b = rasterize(empty as unknown as Value, 32, 24, evaluatorCall).rgba;
  let darker = 0, lighter = 0;
  for (let i = 0; i < a.length; i += 4) { const da = a[i] + a[i + 1] + a[i + 2], db = b[i] + b[i + 1] + b[i + 2]; if (da < db) darker++; if (da > db) lighter++; }
  assert.ok(darker > 20 && darker > 2 * lighter, `${darker} darker, ${lighter} lighter in shadow`);
});

test("lights: the lamps hang in front of the panes, so each pane colours their light on the back wall", () => {
  // The wall alone (the room's draw, the panes and sparks left out), with
  // the shadow maps as made and kept empty: where a pane is in a lamp's way
  // the wall's light is coloured, so the two differ in hue, not only in how bright.
  const only = (f: Rec, maps: boolean) => ({ ...f, fields: [listOf(items(f.fields[0]).map((p) => p === passes.at(-1) ? { ...p, fields: [p.fields[0], p.fields[1], p.fields[2], listOf([items(p.fields[3])[0]])] } : !maps && passes.slice(0, 3).includes(p) ? { ...p, fields: [p.fields[0], p.fields[1], p.fields[2], listOf([])] } : p))] });
  const a = rasterize(only(frame, true) as unknown as Value, 32, 24, evaluatorCall).rgba, b = rasterize(only(frame, false) as unknown as Value, 32, 24, evaluatorCall).rgba;
  let tinted = 0;
  for (let i = 0; i < a.length; i += 4) { const ra = a[i] / (a[i + 2] + 1), rb = b[i] / (b[i + 2] + 1); if (Math.abs(ra - rb) > 0.15 && b[i] + b[i + 1] + b[i + 2] > 60) tinted++; }
  assert.ok(tinted > 20, `${tinted} wall pixels coloured by a pane`);
});

test("lights: each lamp travels on its own slow path", () => {
  const start = r.value(named("start room")) as Rec;
  const at = (k: number, t: number) => (call("lamp place", start.fields[2 + k], k + 1, t, no) as Rec).fields.map(num);
  for (const k of [0, 1, 2]) {
    const [x0, y0] = at(k, 0), [x1, y1] = at(k, 600), [x2, y2] = at(k, 1200);
    assert.ok(Math.hypot(x1 - x0, y1 - y0) > 0.05 && Math.hypot(x2 - x1, y2 - y1) > 0.05, `lamp ${k + 1} moves: ${[x0, y0, x1, y1, x2, y2].map((x) => x.toFixed(2))}`);
    for (const [x, y] of [at(k, 0), at(k, 600), at(k, 1200), at(k, 3000)]) assert.ok(x >= 0.03 && x <= 0.97 && y >= 0.05 && y <= 0.95);
  }
});

test("lights: dragging takes the nearest lamp and moves it, and it goes on from where it is left (G28d)", () => {
  const start = r.value(named("start room")) as Rec;
  const v = (x: Rec) => x as unknown as Value;
  const place = (room: Rec, k: number) => (call("lamp place", room.fields[2 + k], k + 1, room.fields[1], no) as Rec).fields.map(num);
  // Down on lamp one where its path has taken it (on a 640 × 480 canvas),
  // then moved to the top middle and lifted.
  const [ox, oy] = place(start, 0);
  const down = call("touched", v(start), ox * 640, (1 - oy) * 480) as Rec;
  assert.equal(num(down.fields[5]), 1);
  const moved = call("lifted", call("moved", v(down), 320, 0.15 * 480)) as Rec;
  assert.equal(num(moved.fields[5]), 0);
  assert.deepEqual(place(moved, 0).map((x) => x.toFixed(2)), ["0.50", "0.85"]);
  assert.deepEqual([place(moved, 1), place(moved, 2)], [place(start, 1), place(start, 2)]);
  // Moving with the pointer up moves no lamp.
  assert.deepEqual(place(call("moved", v(moved), 10, 10) as Rec, 0), place(moved, 0));
  // Its light follows it: the wall right of the pillars, where it hung, is
  // darker with the lamp moved away.
  const lit = (room: Rec) => { const img = rasterize(call("frame of", v(room)), 32, 24, evaluatorCall).rgba; let t = 0; for (let y = 6; y < 12; y++) for (let x = 24; x < 30; x++) t += img[(y * 32 + x) * 4]; return t; };
  assert.ok(lit(moved) < 0.8 * lit(start), `${lit(moved)} with the lamp moved, ${lit(start)} where it hung`);
});
