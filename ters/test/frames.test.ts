// Frames drawn on the CPU (BACKLOG G9b, docs/design/targets/FRAMES.md): a
// canvas's `render` gives a Frame of passes and draws, each draw a mesh,
// its instances and a vertex and a fragment function, and raster.ts fills
// the triangles the vertex functions place. Small frames, checked pixel by
// pixel against answers worked out by hand.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { makeRunner, type Value } from "../src/lang/run.ts";
import { B } from "../src/prelude.ts";
import { FRAME_OPS, FRAME_V } from "../src/lang/std.ts";
import { NUMBER } from "../src/lang/types.ts";
import { evaluatorCall } from "../src/lang/html.ts";
import { cssColour, outlineOf, pickedAt, pickedOf, rasterize, type Image } from "../src/lang/raster.ts";
import { renderFrame, fits, type Shown } from "../src/lang/frame-render.ts";
import { merge, type Id } from "../src/model.ts";
import { deadline, OutOfSteps } from "../src/lang/over.ts";

// A program with a corner (x, y), a clip-space point and a colour of its
// own, and the frame `main` builds from `draws`.
function program(build: (k: Lang, t: Types) => { main: Id }) {
  const k = new Lang(LIBRARY.code);
  const num = () => k.tref(NUMBER);
  const corner = k.type("Corner2", [], [["corner2", [["x", num], ["y", num]]]]);
  const point = k.type("Point4", [], [["point4", [["x", num], ["y", num], ["z", num], ["w", num]]]]);
  const colour = k.type("Colour", [], [["colour", [["red", num], ["green", num], ["blue", num]]]]);
  const t: Types = {
    corner: (x, y) => k.call(corner.v.corner2, k.lit(x), k.lit(y)),
    cx: (c) => k.call(corner.f["corner2.x"], c),
    cy: (c) => k.call(corner.f["corner2.y"], c),
    point: (x, y, z) => k.call(point.v.point4, x, y, z, k.lit(1)),
    colour: (r, g, b) => k.call(colour.v.colour, r, g, b),
    corner2: (x, y) => k.call(corner.v.corner2, x, y),
    // Two triangles over the square from (−1, −1) to (1, 1).
    square: () => k.call(FRAME_V.mesh, k.list(t.corner(-1, -1), t.corner(1, -1), t.corner(1, 1), t.corner(-1, 1)), k.list(...[0, 1, 2, 0, 2, 3].map((i) => k.int(i)))),
    pass: (clear, depth, ...draws) => k.call(FRAME_V.pass, k.x(FRAME_V.screen), k.lit(clear), depth ? k.true : k.false, k.list(...draws)),
  };
  const { main } = build(k, t);
  const code = merge(LIBRARY.code, k.code), names = { ...LIBRARY.names, ...k.names };
  const info = infer(code, names);
  const r = makeRunner(code, info, { print: () => {} });
  return { info, names, frame: () => [...r.call(r.value(main))][0] as Value };
}
interface Types {
  corner: (x: number, y: number) => Id; cx: (c: Id) => Id; cy: (c: Id) => Id;
  point: (x: Id, y: Id, z: Id) => Id; colour: (r: Id, g: Id, b: Id) => Id; corner2: (x: Id, y: Id) => Id;
  square: () => Id; pass: (clear: string, depth: boolean, ...draws: Id[]) => Id;
}
const px = (img: Image, x: number, y: number) => [...img.rgba.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

test("a square of one colour fills the canvas, and the clear colour shows where nothing is drawn", () => {
  const { info, frame } = program((k, t) => {
    // Instances: how far right each copy is, in clip units; half the
    // square's width, so the first fills the canvas and the second only
    // its right half.
    const vertex = k.fn(["shift", "c"], (s, c) => k.call(FRAME_V.placed, t.point(k.call(B.add, t.cx(c), s), t.cy(c), k.lit(0.5)), k.lit(0)));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(FRAME_V.frame, k.list(t.pass("#000", false,
      k.call(FRAME_OPS.draw, t.square(), k.list(k.lit(1)), vertex, k.fn(["_"], () => t.colour(k.lit(1), k.lit(0), k.lit(0)))))))));
    return { main };
  });
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const img = rasterize(frame(), 8, 4, evaluatorCall);
  // Shifted right by 1 (half the canvas): the left half is the clear colour.
  assert.deepEqual(px(img, 1, 1), [0, 0, 0, 255]);
  assert.deepEqual(px(img, 3, 2), [0, 0, 0, 255]);
  assert.deepEqual(px(img, 4, 0), [255, 0, 0, 255]);
  assert.deepEqual(px(img, 7, 3), [255, 0, 0, 255]);
});

test("with depth the nearer draw shows, whichever is drawn last; without, the last one", () => {
  const two = (depth: boolean) => program((k, t) => {
    const at = (z: number) => k.fn(["_", "c"], (_, c) => k.call(FRAME_V.placed, t.point(t.cx(c), t.cy(c), k.lit(z)), k.lit(0)));
    const paint = (r: number, b: number) => k.fn(["_"], () => t.colour(k.lit(r), k.lit(0), k.lit(b)));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(FRAME_V.frame, k.list(t.pass("#000", depth,
      k.call(FRAME_OPS.draw, t.square(), k.list(k.unitValue), at(0.2), paint(1, 0)),
      k.call(FRAME_OPS.draw, t.square(), k.list(k.unitValue), at(0.6), paint(0, 1)))))));
    return { main };
  });
  assert.deepEqual(px(rasterize(two(true).frame(), 4, 4, evaluatorCall), 2, 2), [255, 0, 0, 255], "the red one is nearer");
  assert.deepEqual(px(rasterize(two(false).frame(), 4, 4, evaluatorCall), 2, 2), [0, 0, 255, 255], "drawn last, the blue one");
});

test("a see-through draw (a colour with alpha) is tested against depth but writes none, so one behind it drawn later still shows (G26)", () => {
  const { info, frame } = program((k, t) => {
    const num = () => k.tref(NUMBER);
    const tint = k.type("Tint", [], [["tint", [["red", num], ["green", num], ["blue", num], ["alpha", num]]]]);
    const at = (z: number) => k.fn(["_", "c"], (_, c) => k.call(FRAME_V.placed, t.point(t.cx(c), t.cy(c), k.lit(z)), k.lit(0)));
    const paint = (r: number, g: number, b: number) => k.fn(["_"], () => t.colour(k.lit(r), k.lit(g), k.lit(b)));
    const glass = (r: number, g: number, b: number) => k.fn(["_"], () => k.call(tint.v.tint, k.lit(r), k.lit(g), k.lit(b), k.lit(0.5)));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(FRAME_V.frame, k.list(t.pass("#000", true,
      k.call(FRAME_OPS.draw, t.square(), k.list(k.unitValue), at(0.6), paint(1, 0, 0)),
      k.call(FRAME_OPS.draw, t.square(), k.list(k.unitValue), at(0.2), glass(0, 0, 1)),
      k.call(FRAME_OPS.draw, t.square(), k.list(k.unitValue), at(0.4), glass(0, 1, 0)),
      k.call(FRAME_OPS.draw, t.square(), k.list(k.unitValue), at(0.8), glass(1, 1, 1)))))));
    return { main };
  });
  assert.deepEqual(info.errors.map((e) => e.message), []);
  // Red, half blue over it, then half green (behind the blue, which wrote
  // no depth) over both; the white is behind the red, which did.
  assert.deepEqual(px(rasterize(frame(), 4, 4, evaluatorCall), 2, 2), [64, 128, 64, 255]);
});

test("what the vertex carries is put between the corners: a ramp from left to right", () => {
  const { info, frame } = program((k, t) => {
    // Carried: how far across, 0 at the left edge and 1 at the right.
    const vertex = k.fn(["_", "c"], (_, c) => k.call(FRAME_V.placed, t.point(t.cx(c), t.cy(c), k.lit(0.5)), k.call(B.div, k.call(B.add, t.cx(c), k.lit(1)), k.lit(2))));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(FRAME_V.frame, k.list(t.pass("#000", false,
      k.call(FRAME_OPS.draw, t.square(), k.list(k.unitValue), vertex, k.fn(["across"], (a) => t.colour(a, a, a))))))));
    return { main };
  });
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const img = rasterize(frame(), 4, 1, evaluatorCall);
  // Pixel centres at 1/8, 3/8, 5/8 and 7/8 of the way across.
  assert.deepEqual([0, 1, 2, 3].map((x) => px(img, x, 0)[0]), [1, 3, 5, 7].map((n) => Math.round(n / 8 * 255)));
});

test("draws of different instance types go in one list, and a fragment must give a record of Float64s", () => {
  const ok = program((k, t) => {
    const flat = (z: number) => k.fn(["_", "c"], (_, c) => k.call(FRAME_V.placed, t.point(t.cx(c), t.cy(c), k.lit(z)), k.lit(0)));
    const red = k.fn(["_"], () => t.colour(k.lit(1), k.lit(0), k.lit(0)));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(FRAME_V.frame, k.list(t.pass("#000", true,
      k.call(FRAME_OPS.draw, t.square(), k.list(k.lit(1), k.lit(2)), flat(0.2), red),
      k.call(FRAME_OPS.draw, t.square(), k.list(k.lit("a text")), flat(0.4), red))))));
    return { main };
  });
  assert.deepEqual(ok.info.errors.map((e) => e.message), []);
  const bad = program((k, t) => {
    const flat = k.fn(["_", "c"], (_, c) => k.call(FRAME_V.placed, t.point(t.cx(c), t.cy(c), k.lit(0)), k.lit(0)));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(FRAME_V.frame, k.list(t.pass("#000", false,
      k.call(FRAME_OPS.draw, t.square(), k.list(k.lit(1)), flat, k.fn(["_"], () => k.lit("red"))))))));
    return { main };
  });
  assert.ok(bad.info.errors.some((e) => /Float64/.test(e.message)), bad.info.errors.map((e) => e.message).join("; "));
});

// G10: a pass into a texture, and a later pass's fragment reading it.
// The texture is 2 by 1: red, then green where the square shifted right
// by 1 covers its right half. The screen, 4 by 2, is one square whose
// fragment samples the texture across, at its height's middle: kept to
// the edge at the ends, a mix between.
// G11: the same texture as an image put there by a copy pass.
const sampling = (order: "written" | "read first" | "copied", texels = 2) => program((k, t) => {
  const glow = () => k.call(FRAME_V.texture, k.lit("glow"), k.int(2), k.int(1));
  const shifted = k.fn(["shift", "c"], (s, c) => k.call(FRAME_V.placed, t.point(k.call(B.add, t.cx(c), s), t.cy(c), k.lit(0.5)), k.lit(0)));
  const texel = (r: number, g: number) => k.call(FRAME_V.texel, k.lit(r), k.lit(g), k.lit(0), k.lit(1));
  const image = k.call(FRAME_V.image, k.int(2), k.int(1), k.list(...[texel(1, 0), texel(0, 1)].slice(0, texels)));
  const into = order === "copied" ? k.call(FRAME_V.copy, image, glow())
    : k.call(FRAME_V.pass, glow(), k.lit("#ff0000"), k.false, k.list(k.call(FRAME_OPS.draw, t.square(), k.list(k.lit(1)), shifted, k.fn(["_"], () => t.colour(k.lit(0), k.lit(1), k.lit(0))))));
  const across = k.fn(["_", "c"], (_, c) => k.call(FRAME_V.placed, t.point(t.cx(c), t.cy(c), k.lit(0.5)), k.call(B.add, k.call(B.mul, t.cx(c), k.lit(0.5)), k.lit(0.5))));
  const read = k.fn(["u"], (u) => k.call(FRAME_OPS.sampled, glow(), t.corner2(u, k.lit(0.5))));
  const onto = t.pass("#000", false, k.call(FRAME_OPS.draw, t.square(), k.list(k.lit(0)), across, read));
  const main = k.def("main");
  k.define(main, k.thunk(() => k.call(FRAME_V.frame, order !== "read first" ? k.list(into, onto) : k.list(onto, into))));
  return { main };
});
for (const order of ["written", "copied"] as const) test(`a texture ${order === "written" ? "a pass draws" : "a copy pass fills from an image"} is sampled by a later pass, between texels and kept to its edges`, () => {
  const { info, frame } = sampling(order);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const img = rasterize(frame(), 4, 2, evaluatorCall);
  assert.deepEqual(px(img, 0, 0), [255, 0, 0, 255]);
  assert.deepEqual(px(img, 1, 1), [191, 64, 0, 255]);
  assert.deepEqual(px(img, 2, 0), [64, 191, 0, 255]);
  assert.deepEqual(px(img, 3, 1), [0, 255, 0, 255]);
});
test("a texture read before a pass of the frame draws it is refused with its name", () => {
  const { frame } = sampling("read first");
  assert.throws(() => rasterize(frame(), 4, 2, evaluatorCall), /"glow" is read before a pass of this frame draws it/);
});

test("an image whose texels aren't its width by its height is refused", () => {
  const { frame } = sampling("copied", 1);
  assert.throws(() => rasterize(frame(), 4, 2, evaluatorCall), /an image 2 by 1 has 2 texels, not 1/);
});

test("CSS colours as a clear colour", () => {
  assert.deepEqual(cssColour("#f00"), [1, 0, 0, 1]);
  assert.deepEqual(cssColour("#0b1220").map((x) => Math.round(x * 255)), [11, 18, 32, 255]);
  assert.deepEqual(cssColour("rgba(0, 0, 0, 0.35)"), [0, 0, 0, 0.35]);
});

// G9d: the flock drawn with data (examples/flock-frame-page). Its first
// frame, interpreted: the night sky round the box, the floor under it,
// and birds over the floor.
test("the flock page's first frame: sky, floor and birds", async () => {
  const { loadProgram } = await import("../src/lang/load.ts");
  const { join } = await import("node:path");
  const p = loadProgram(join(import.meta.dirname, "../examples/flock-frame-page"));
  const info = infer(p.code, p.pres.names, undefined, p.options);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const named = (n: string) => p.own.defs.find((d) => p.pres.names[d] === n)!;
  const r = makeRunner(p.code, info, { print: () => {} });
  const sky = r.value(named("start sky"));
  // Its bird and its floor, from the files beside it (G11).
  const { readFileSync } = await import("node:fs");
  const file = (f: string) => readFileSync(join(import.meta.dirname, "../examples/flock-frame-page", f), "utf8");
  const floor = [...r.call(r.value(named("ppm image")), file("floor.ppm"))][0] as Value;
  const bird = [...r.call(r.value(named("obj mesh")), file("bird.obj"))][0] as Value;
  const frame = [...r.call(r.value(named("frame of")), sky, bird, floor)][0] as Value;
  const img = rasterize(frame, 64, 60, evaluatorCall);
  const colours = new Set<string>();
  for (let i = 0; i < img.rgba.length; i += 4) colours.add(img.rgba.slice(i, i + 3).join(","));
  assert.deepEqual(px(img, 0, 0), [11, 18, 32, 255], "the clear colour");
  // The floor's two tiles, from floor.ppm, the far ones faded: its darker
  // tile as it is, and some of its lighter.
  assert.ok(colours.has("14,22,38"), "the floor's darker tile");
  assert.ok([...colours].some((c) => { const [r, g, b] = c.split(",").map(Number); return r < 31 && b > 50 && b <= 70 && g < 45; }), "the floor's lighter tile");
  // Birds: something pale (red above 150) in the picture.
  assert.ok([...colours].some((c) => Number(c.split(",")[0]) > 150), "birds");
});

// The flock page's lists are arrays, its frame's image too (G11, the
// stage 2 round): an Image holds a List the runtime reads, and before it
// was read as the runtime's (library-reps.ts RUNTIME_READ) the whole
// program's lists stayed List, the birds read by position a walk each
// (1.3 s a frame, not 12 ms).
test("the flock page's lists are arrays, with an image in its frame", async () => {
  const { loadProgram } = await import("../src/lang/load.ts");
  const { withLibraryRepresentations } = await import("../src/lang/library-reps.ts");
  const { join } = await import("node:path");
  const p = loadProgram(join(import.meta.dirname, "../examples/flock-frame-page"));
  const info = infer(p.code, p.pres.names, undefined, p.options);
  const main = p.own.defs.find((d) => p.pres.names[d] === "main")!;
  const c = withLibraryRepresentations(p.code, info, p.pres.names, main, p.own.defs);
  assert.ok(c.chosen.some((x) => x.startsWith("List as array of List")), c.chosen.join(", "));
});

// G21b (SCENE-VIEW.md): a pick is the frame drawn again at one pixel,
// keeping which instance of which draw the pixel shows.
test("a pixel picks the instance it shows: by place, by depth, and nothing where nothing is drawn", () => {
  const { frame } = program((k, t) => {
    // Half the square's width each: shifted right by 1, the right half; by −1, the left.
    const vertex = k.fn(["shift", "c"], (s, c) => k.call(FRAME_V.placed, t.point(k.call(B.add, k.call(B.div, t.cx(c), k.lit(2)), k.call(B.div, s, k.lit(2))), t.cy(c), k.lit(0.5)), k.lit(0)));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(FRAME_V.frame, k.list(t.pass("#000", false,
      k.call(FRAME_OPS.draw, t.square(), k.list(k.lit(1), k.lit(-1)), vertex, k.fn(["_"], () => t.colour(k.lit(1), k.lit(0), k.lit(0)))))))));
    return { main };
  });
  const f = frame();
  const at = (x: number, y: number) => { const p = pickedAt(f, 8, 4, x, y, evaluatorCall); return p && [p.pass, p.draw, p.instance, p.item]; };
  assert.deepEqual(at(6, 1), [0, 0, 0, 1], "the right half is the first instance, shifted by 1");
  assert.deepEqual(at(1, 2), [0, 0, 1, -1], "the left half is the second");
  assert.equal(at(8, 0), null, "off the canvas");
  // The pick agrees with the picture: every red pixel picks something.
  const img = rasterize(f, 8, 4, evaluatorCall);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) assert.equal(at(x, y) !== null, px(img, x, y)[0] === 255, `pixel ${x}, ${y}`);
  // Its outline (G21d2): the instance's triangles in pixels, the right half.
  const tris = outlineOf(f, 8, 4, { pass: 0, draw: 0, instance: 0 }, evaluatorCall)!;
  assert.ok(tris.length >= 2);
  const xs = tris.flat().map((p) => p[0]), ys = tris.flat().map((p) => p[1]);
  assert.deepEqual([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], [4, 8, 0, 4]);
  assert.equal(outlineOf(f, 8, 4, { pass: 0, draw: 0, instance: 2 }, evaluatorCall), null, "no third instance");
  assert.equal(outlineOf(f, 8, 4, { pass: 1, draw: 0, instance: 0 }, evaluatorCall), null, "no second pass");
  // An item of the list a draw is over, picked without a click (G22d).
  const list = pickedAt(f, 8, 4, 6, 1, evaluatorCall)!.list;
  const chosen = pickedOf(f, list, 1)!;
  assert.deepEqual([chosen.pass, chosen.draw, chosen.instance, chosen.item], [0, 0, 1, -1]);
  assert.equal(pickedOf(f, list, 5), null, "past its end");
  assert.equal(pickedOf(f, [] as never, 0), null, "a list no draw is over");

  const two = (depth: boolean) => program((k, t) => {
    const place = (z: number) => k.fn(["_", "c"], (_, c) => k.call(FRAME_V.placed, t.point(k.call(B.div, t.cx(c), k.lit(2)), k.call(B.div, t.cy(c), k.lit(2)), k.lit(z)), k.lit(0)));
    const paint = k.fn(["_"], () => t.colour(k.lit(1), k.lit(1), k.lit(1)));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(FRAME_V.frame, k.list(t.pass("#000", depth,
      k.call(FRAME_OPS.draw, t.square(), k.list(k.unitValue), place(0.2), paint),
      k.call(FRAME_OPS.draw, t.square(), k.list(k.unitValue), place(0.6), paint))))));
    return { main };
  }).frame();
  assert.equal(pickedAt(two(true), 4, 4, 2, 2, evaluatorCall)?.draw, 0, "with depth, the nearer draw");
  assert.equal(pickedAt(two(false), 4, 4, 2, 2, evaluatorCall)?.draw, 1, "without, the one drawn last");
  assert.equal(pickedAt(two(true), 4, 4, 0, 0, evaluatorCall), null, "the clear colour picks nothing");
});

// G21c: a canvas that renders keeps its latest frame and that frame's pick,
// for the editor's Pick; a draw over a list kept on the GPU is passed by
// and named.
test("a rendered canvas keeps its frame's pick, and a list on the GPU is named, not read", () => {
  const { frame } = program((k, t) => {
    const vertex = k.fn(["_", "c"], (_, c) => k.call(FRAME_V.placed, t.point(t.cx(c), t.cy(c), k.lit(0.5)), k.lit(0)));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(FRAME_V.frame, k.list(t.pass("#000", false,
      k.call(FRAME_OPS.draw, t.square(), k.list(k.lit(7)), vertex, k.fn(["_"], () => t.colour(k.lit(1), k.lit(0), k.lit(0)))))))));
    return { main };
  });
  const f = frame();
  const canvas = {} as Parameters<typeof renderFrame>[0];
  renderFrame(canvas, f, evaluatorCall);
  const shown = (canvas as unknown as { tersFrame?: Shown }).tersFrame;
  assert.ok(shown, "the canvas keeps its frame");
  assert.equal(shown.frame, f);
  assert.equal(shown.pick(2, 2, 4, 4, [])?.item, 7);
  // The same draw over a list kept on the GPU (gpu-device.ts GpuItems).
  const d = (f as unknown as { fields: Value[] }).fields[0];
  const onGpu = JSON.parse(JSON.stringify({})) as Value;
  (onGpu as unknown as { onGpu: true }).onGpu = true;
  const pass = (d as unknown as { fields: Value[] }).fields[0] as unknown as { fields: Value[] };
  const draw = ((pass.fields[3] as unknown as { fields: Value[] }).fields[0]) as unknown as { fields: Value[] };
  const kept = { ...f as object, fields: [{ ...(d as object), fields: [{ ...pass, fields: [pass.fields[0], pass.fields[1], pass.fields[2], { ...(pass.fields[3] as object), fields: [{ ...draw, fields: [draw.fields[0], onGpu, ...draw.fields.slice(2)] }, (pass.fields[3] as unknown as { fields: Value[] }).fields[1]] }] }, (d as unknown as { fields: Value[] }).fields[1]] }] } as unknown as Value;
  const unread: { pass: number; draw: number }[] = [];
  assert.equal(pickedAt(kept, 4, 4, 2, 2, evaluatorCall, unread), null);
  assert.deepEqual(unread, [{ pass: 0, draw: 0 }]);
  assert.throws(() => rasterize(kept, 4, 4, evaluatorCall), /kept on the GPU/, "drawing it on the CPU says why");
});

// I400: a frame that runs out of its time on the CPU is drawn next at half
// the size, scaled up to the canvas.
test("a CPU frame that runs out of time is drawn next smaller and scaled up", () => {
  const { frame } = program((k, t) => {
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(FRAME_V.frame, k.list(t.pass("#000", false,
      k.call(FRAME_OPS.draw, t.square(), k.list(k.unitValue), k.fn(["_", "c"], (_, c) => k.call(FRAME_V.placed, t.point(t.cx(c), t.cy(c), k.lit(0.5)), k.lit(0))), k.fn(["_"], () => t.colour(k.lit(1), k.lit(0), k.lit(0)))))))));
    return { main };
  });
  const f = frame();
  const drawn: string[] = [];
  const context = (name: string) => ({
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (img: { width: number; height: number; data: Uint8ClampedArray }) => drawn.push(`${name} ${img.width}×${img.height} ${img.data[0]}`),
    drawImage: (_: unknown, x: number, y: number, w: number, h: number) => drawn.push(`scaled to ${w}×${h}`),
  });
  const canvas = { width: 8, height: 6, getContext: () => context("canvas"), ownerDocument: { createElement: () => ({ getContext: () => context("small") }) } } as unknown as Parameters<typeof renderFrame>[0];
  const outOfTime: typeof evaluatorCall = () => { throw new Error("out of time"); };
  // It says it can be drawn again smaller, and the page runs it again (html.ts watch).
  assert.throws(() => renderFrame(canvas, f, outOfTime), (e: Error & { again?: boolean }) => /out of time/.test(e.message) && e.again === true);
  renderFrame(canvas, f, evaluatorCall);
  assert.deepEqual(drawn, ["small 4×3 255", "scaled to 8×6"]);
});

// I9002: where frames have a time, a canvas's first ones are small and grow
// while the next size fits, not whole and halved by running out of the time.
test("whether a CPU frame of more pixels fits the page's time", () => {
  assert.ok(fits(1000, 100, 4, () => assert.fail("not asked")));
  assert.ok(!fits(1000, 340, 4, () => 1), "Lights and panes stays at an eighth");
  assert.ok(fits(1000, 200, 4, () => 180), "one whose corners are most of it grows");
});
test("a canvas's CPU frames grow to its size within the page's time", async () => {
  const { frame } = program((k, t) => {
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(FRAME_V.frame, k.list(t.pass("#000", false,
      k.call(FRAME_OPS.draw, t.square(), k.list(k.unitValue), k.fn(["_", "c"], (_, c) => k.call(FRAME_V.placed, t.point(t.cx(c), t.cy(c), k.lit(0.5)), k.lit(0))), k.fn(["_"], () => t.colour(k.lit(1), k.lit(1), k.lit(1)))))))));
    return { main };
  });
  const f = frame(), drawn: number[] = [];
  const context = { createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), putImageData: (img: { width: number }) => drawn.push(img.width), drawImage: () => {} };
  const canvas = { width: 80, height: 40, getContext: () => context, ownerDocument: { createElement: () => ({ getContext: () => context }) } } as unknown as Parameters<typeof renderFrame>[0];
  // A tenth of a ms a pixel, 0.3 s whole, and 20 ms once, the first time.
  let clock = 0, cold = 20;
  const now = performance.now;
  performance.now = () => clock;
  const slow: typeof evaluatorCall = (fn, ...args) => { clock += 0.1 + cold; cold = 0; return evaluatorCall(fn, ...args); };
  try {
    await new Promise<void>((done) => {
      const draw = () => { renderFrame(canvas, f, slow, draw, 1000); if (drawn.at(-1) === 80) done(); };
      draw();
    });
  } finally { performance.now = now; }
  assert.deepEqual(drawn, [10, 20, 40, 80]);
});

// I9001: compiled fragments spend no steps, so the page's deadline is asked
// a row at a time; a frame past it stops there, not at its end.
test("a CPU frame stops at the page's deadline, a row at a time", () => {
  const { frame } = program((k, t) => {
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(FRAME_V.frame, k.list(t.pass("#000", false,
      k.call(FRAME_OPS.draw, t.square(), k.list(k.unitValue), k.fn(["_", "c"], (_, c) => k.call(FRAME_V.placed, t.point(t.cx(c), t.cy(c), k.lit(0.5)), k.lit(0))), k.fn(["_"], () => t.colour(k.lit(1), k.lit(0), k.lit(0)))))))));
    return { main };
  });
  const f = frame();
  let shaded = 0, rows = 0;
  const counted: typeof evaluatorCall = (fn, ...args) => { shaded++; return evaluatorCall(fn, ...args); };
  const was = deadline.over;
  deadline.over = () => ++rows > 3;
  try { assert.throws(() => rasterize(f, 20, 20, counted), OutOfSteps); } finally { deadline.over = was; }
  assert.ok(shaded > 0 && shaded <= 3 * 20, `${shaded} pixels shaded before it stopped`);
  assert.equal(rasterize(f, 20, 20, evaluatorCall).rgba[0], 255, "with no deadline it draws");
});
