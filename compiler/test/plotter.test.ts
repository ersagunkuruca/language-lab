// plotter (compiler/gaps/plotter), GAPS.md round 30's program: filled
// outlines on Fixed numbers, coverage by scanlines, and the canvas written
// as a PNG with its CRC-32s (Word32) and Adler-32 through write bytes. The
// evaluator, the core IR's module and the hand-written ideal must print
// the same, exit the same way and write the same bytes.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { join } from "node:path";
import { folder, scene, ways } from "../gaps/plotter.ts";

const w = await ways();
const all = (args: string[], files: Record<string, string>, slow = false) => {
  const want = w.ideal(args, files);
  for (const way of slow ? (["core"] as const) : (["evaluator", "core"] as const)) assert.deepEqual(w[way](args, files), want, way);
  return want;
};
const sample = readFileSync(join(folder, "scene.txt"), "utf8");

test("plotter: the sample scene, and a PNG that reads back", () => {
  const r = all(["scene.txt", "out.png"], { "scene.txt": sample });
  assert.equal(r.code, 0);
  assert.deepEqual(r.out.slice(0, 8), [
    "plotter: 48 x 32, 5 colours, 5 shapes",
    "line 10: grass, nonzero, 18 edges, 760 pixels",
    "line 17: sun, nonzero, 64 edges, 160 pixels",
    "line 20: frame, evenodd, 4 edges, 144 pixels",
    "line 30: glass, nonzero, 2 edges, 120 pixels",
    "line 32: ribbon, nonzero, 66 edges, 122 pixels",
    "painted 1101 of 1536 pixels",
    "wrote out.png: 6244 bytes, the pixels' crc32 11d9d60b",
  ]);
  assert.match(r.out[8], /^credits: coverage by scanlines/);
  const png = Buffer.from(r.wrote["out.png"], "hex");
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = png.subarray(8 + 25 + 8, 8 + 25 + 8 + png.readUInt32BE(8 + 25));
  const raw = inflateSync(idat);
  assert.equal(raw.length, 32 * (1 + 4 * 48));
  // The pixel in the middle of the window's glass: glass over the background.
  const at = (x: number, y: number) => [...raw.subarray(y * 193 + 1 + 4 * x, y * 193 + 5 + 4 * x)];
  assert.deepEqual(at(12, 11), [161, 202, 233, 255]);
  assert.deepEqual(at(0, 0), [230, 240, 255, 255]);
});

test("plotter: made-up scenes", () => {
  for (const seed of [1, 2, 3]) all(["s", "o.png"], { s: scene(16, 4, seed) });
  for (const seed of [4, 5]) all(["s", "o.png"], { s: scene(40, 10, seed) }, true);
});

test("plotter: what goes wrong, and the exit codes", () => {
  const no = { out: [], wrote: {} };
  assert.deepEqual(all([], {}), { ...no, err: ["usage: plotter scene.txt out.png"], code: 2 });
  assert.deepEqual(all(["nope", "o"], {}), { ...no, err: ["plotter: no such file or folder: nope"], code: 1 });
  const err = (text: string) => all(["s", "o"], { s: text }).err;
  const sized = "size 8 8\ncolour ink 1 2 3 255\n";
  assert.deepEqual(err(""), ["plotter: the scene has no size"]);
  assert.deepEqual(err("size 0 8\n"), ["plotter: line 1: a size is from 1 to 4096 each way"]);
  assert.deepEqual(err("size 8 8\nsize 8 8\n"), ["plotter: line 2: size again"]);
  assert.deepEqual(err("size 8 x8\n"), ["plotter: line 1: not a whole number: x8"]);
  assert.deepEqual(err(sized + "colour sky 1 2 256 4\n"), ["plotter: line 3: a colour's parts are whole numbers from 0 to 255"]);
  assert.deepEqual(err(sized + "fill sky nonzero\n"), ["plotter: line 3: no colour named sky"]);
  assert.deepEqual(err(sized + "fill ink odd\n"), ["plotter: line 3: a fill's rule is nonzero or evenodd"]);
  assert.deepEqual(err(sized + "fill ink nonzero\nfill ink nonzero\n"), ["plotter: line 4: a fill inside a fill (begun on line 3)"]);
  assert.deepEqual(err(sized + "fill ink nonzero\nmove 1 1\n"), ["plotter: line 3: a fill is not ended"]);
  assert.deepEqual(err(sized + "line 1 1\n"), ["plotter: line 3: move, line, curve and close go inside a fill"]);
  assert.deepEqual(err(sized + "end\n"), ["plotter: line 3: end without a fill"]);
  assert.deepEqual(err(sized + "circle ink 1 1.5.5 2\n"), ["plotter: line 3: not a number: 1.5.5"]);
  assert.deepEqual(err(sized + "rect sky 1 1 2 -x\n"), ["plotter: line 3: not a number: -x"]);
  assert.deepEqual(err(sized + "rect sky 1 1 2 2\n"), ["plotter: line 3: no colour named sky"]);
  for (const bad of ["move 1\n", "fill ink\n", "draw 1 2\n", "colour ink 1 2 3\n"]) assert.deepEqual(err(sized + bad), ["plotter: line 3: expected size, background, colour, fill, end, move, line, curve, close, circle or rect"]);
});

test("plotter: rules, see-through colours and shapes past the edges", () => {
  // A square drawn twice the same way: nonzero fills it, even-odd leaves it empty.
  const twice = (rule: string) => all(["s", "o"], { s: `size 4 4\ncolour ink 0 0 0 128\nfill ink ${rule}\nmove 0 0\nline 4 0\nline 4 4\nline 0 4\nmove 0 0\nline 4 0\nline 4 4\nline 0 4\nend\nrect ink -2 -2 3 3.5\ncircle ink 4 4 0.25\n` });
  assert.equal(twice("nonzero").out[1], "line 3: ink, nonzero, 4 edges, 16 pixels");
  assert.equal(twice("evenodd").out[1], "line 3: ink, evenodd, 4 edges, 0 pixels");
  assert.equal(twice("evenodd").out[2], "line 13: ink, nonzero, 2 edges, 2 pixels");
});

// Zeros in front of digits, in the whole part or the fraction: read whole
// number reads only the way show writes a number, so the program read
// "1.0625" as 1 and "01.5" as 0.5, and the hand JS didn't (I9050).
test("plotter: numbers with zeros in front read as written (I9050)", () => {
  const at = (x: string) => all(["s", "o"], { s: `size 4 4\ncolour ink 0 0 0 255\nfill ink nonzero\nmove 0 0\nline 4 0\nline 4 4\nline ${x} 3.5\nend\n` });
  assert.notDeepEqual(at("1.0625").wrote, at("1").wrote);
  assert.deepEqual(at("01.0625").wrote, at("1.0625").wrote);
  assert.deepEqual(at("1.06250").wrote, at("1.0625").wrote);
});

// The picture of a shape, not of how its outline is written (fourth outside
// review, 2026-12-26, I9045). The three ways agreeing can't show these:
// they shared a crossing that rounded the product before dividing, so a
// straight edge split at its exact middle moved a pixel by 16 levels.
const pixels = (s: string) => {
  const r = all(["s", "o"], { s });
  const png = Buffer.from(r.wrote["o"], "hex");
  return inflateSync(png.subarray(8 + 25 + 8, 8 + 25 + 8 + png.readUInt32BE(8 + 25)));
};
const filled = (size: string, rule: string, paths: [number, number][][], colour = "0 0 0 255") =>
  `size ${size}\ncolour ink ${colour}\nfill ink ${rule}\n${paths.map((p) => p.map(([x, y], i) => `${i ? "line" : "move"} ${x} ${y}`).join("\n")).join("\n")}\nend\n`;

test("plotter: a straight edge split at its middle draws the same (I9045)", () => {
  // The review's scene: one pixel, an edge one step from level.
  const y0 = "0.12499999976716935634613037109375", y1 = "0.12500000023283064365386962890625";
  const one = (mid: string) => `size 1 1\ncolour ink 0 0 0 255\nfill ink nonzero\nmove 0 ${y0}\n${mid}line 0.5 ${y1}\nline 0 1\nend\n`;
  assert.deepEqual(pixels(one("line 0.25 0.125\n")), pixels(one("")));
  // And edges of every slope, each split at its middle.
  const shape: [number, number][] = [[0.5, 0.25], [7.75, 1.125], [6.375, 7.5], [1.0625, 5.5]];
  const split = shape.flatMap((p, i) => { const q = shape[(i + 1) % shape.length]; return [p, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] as [number, number]]; });
  assert.deepEqual(pixels(filled("8 8", "nonzero", [split])), pixels(filled("8 8", "nonzero", [shape])));
});

test("plotter: reversed, started elsewhere, moved by whole pixels or under a clear shape, the picture stays (I9045)", () => {
  const shape: [number, number][] = [[0.5, 0.25], [5.75, 1.125], [4.375, 5.5], [1.0625, 3.5]];
  const hole: [number, number][] = [[2, 2], [3.5, 2.25], [3, 3.25]];
  const base = pixels(filled("8 8", "nonzero", [shape, hole]));
  // Every contour reversed: the winding changes sign, nonzero doesn't see it.
  assert.deepEqual(pixels(filled("8 8", "nonzero", [[...shape].reverse(), [...hole].reverse()])), base);
  // Started at another corner.
  assert.deepEqual(pixels(filled("8 8", "nonzero", [[...shape.slice(2), ...shape.slice(0, 2)], hole])), base);
  // Moved by (2, 1): the same rows and columns, moved.
  const moved = pixels(filled("8 8", "nonzero", [shape, hole].map((p) => p.map(([x, y]) => [x + 2, y + 1] as [number, number]))));
  const at = (raw: Buffer, x: number, y: number) => [...raw.subarray(y * 33 + 1 + 4 * x, y * 33 + 5 + 4 * x)];
  for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) assert.deepEqual(at(moved, x + 2, y + 1), at(base, x, y), `${x}, ${y}`);
  // A shape of a colour that can't be seen, drawn over it: the same bytes.
  const clear = filled("8 8", "nonzero", [shape, hole]) + "colour none 255 0 0 0\nfill none nonzero\nmove 0 0\nline 8 0\nline 8 8\nend\n";
  assert.deepEqual(pixels(clear), base);
});
