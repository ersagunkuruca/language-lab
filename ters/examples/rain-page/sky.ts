// Makes rain-page's two pictures of what lies behind the glass, sky.ppm
// and view.ppm, from Greg Zaal's Rooitou Park HDRI (Poly Haven, CC0:
// https://polyhaven.com/a/rooitou_park, its 1k .hdr). Run once by hand:
//   node examples/rain-page/sky.ts rooitou_park_1k.hdr
//
// Both are seen from behind the window, which looks a little left of the
// sun and 5° up. sky.ppm is every direction a drop can bend the light
// from: 200° across (−100° to 100° from straight ahead) and 140° up
// (−60° to 80°), one texel a degree, its longitude and latitude in the
// window's own frame. view.ppm is the window's own view, 75° across,
// 128 by 96 texels, blurred a little, as behind a glass the eye is
// focused on.
//
// The HDRI's light is unclipped (the sun is tens of thousands of times the
// sky). A PPM's texels are 0 to 255, so each part c is kept as
// s = √(c / (1 + c)) (255 s, at most 254): the page gives c back as
// s² / (1 − s²), the sun clipped near 127 times a bright sky's 1.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const YAW = (0.42 - 0.5) * 2 * Math.PI, PITCH = (5 * Math.PI) / 180;

// Radiance's RGBE format, run-length encoded by scanline (Greg Ward's).
function readHdr(path: string): { width: number; height: number; rgb: Float32Array } {
  const data = readFileSync(path);
  let p = data.indexOf("\n\n") + 2;
  const line = data.subarray(p, data.indexOf("\n", p)).toString().split(" ");
  const height = Number(line[1]), width = Number(line[3]);
  p = data.indexOf("\n", p) + 1;
  const rgb = new Float32Array(width * height * 3), row = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    if (data[p] !== 2 || data[p + 1] !== 2) throw new Error("only run-length encoded scanlines are read");
    p += 4;
    for (let c = 0; c < 4; c++) for (let x = 0; x < width;) {
      let n = data[p++];
      if (n > 128) { n -= 128; row.fill(data[p++], c * width + x, c * width + x + n); }
      else { row.set(data.subarray(p, p + n), c * width + x); p += n; }
      x += n;
    }
    for (let x = 0; x < width; x++) {
      const e = row[3 * width + x], f = e ? 2 ** (e - 136) : 0;
      for (let c = 0; c < 3; c++) rgb[(y * width + x) * 3 + c] = row[c * width + x] * f;
    }
  }
  return { width, height, rgb };
}

const hdr = readHdr(process.argv[2]);
// The HDRI's light coming from a direction in the window's frame (x right,
// y up, z out through the glass), between its four nearest texels.
function light(x: number, y: number, z: number): number[] {
  const y1 = y * Math.cos(PITCH) + z * Math.sin(PITCH), z1 = z * Math.cos(PITCH) - y * Math.sin(PITCH);
  const x2 = x * Math.cos(YAW) + z1 * Math.sin(YAW), z2 = z1 * Math.cos(YAW) - x * Math.sin(YAW);
  const u = (0.5 + Math.atan2(x2, z2) / (2 * Math.PI)) * hdr.width - 0.5;
  const v = (0.5 - Math.atan2(y1, Math.hypot(x2, z2)) / Math.PI) * hdr.height - 0.5;
  const u0 = Math.floor(u), v0 = Math.floor(v), fu = u - u0, fv = v - v0;
  const at = (i: number, j: number, c: number) => hdr.rgb[((Math.min(hdr.height - 1, Math.max(0, j)) * hdr.width) + ((i % hdr.width) + hdr.width) % hdr.width) * 3 + c];
  return [0, 1, 2].map((c) => (at(u0, v0, c) * (1 - fu) + at(u0 + 1, v0, c) * fu) * (1 - fv) + (at(u0, v0 + 1, c) * (1 - fu) + at(u0 + 1, v0 + 1, c) * fu) * fv);
}

function ppm(name: string, width: number, height: number, texel: (i: number, j: number) => number[], comment: string) {
  const lines = ["P3", `# ${comment}`, `${width} ${height}`, "255"];
  for (let j = 0; j < height; j++) {
    const row: string[] = [];
    for (let i = 0; i < width; i++) row.push(texel(i, j).map((c) => Math.min(254, Math.round(255 * Math.sqrt(Math.max(0, c) / (1 + Math.max(0, c)))))).join(" "));
    lines.push(row.join("  "));
  }
  writeFileSync(join(import.meta.dirname, name), lines.join("\n") + "\n");
}

const rad = Math.PI / 180;
ppm("sky.ppm", 200, 140, (i, j) => {
  const lam = (-100 + i + 0.5) * rad, phi = (80 - j - 0.5) * rad;
  return light(Math.cos(phi) * Math.sin(lam), Math.sin(phi), Math.cos(phi) * Math.cos(lam));
}, "Behind rain-page's glass, from Greg Zaal's Rooitou Park (Poly Haven, CC0): -100 to 100 degrees across, 80 to -60 up; each part s of a light c is sqrt(c / (1 + c)). Made by sky.ts.");

const W = 128, H = 96, t = Math.tan(37.5 * rad);
const sharp = Array.from({ length: W * H }, (_, k) => light(((k % W + 0.5) / W * 2 - 1) * t, (1 - (Math.floor(k / W) + 0.5) / H * 2) * t * 0.75, 1));
// A small Gaussian blur (σ one texel), across and then up.
const blurred = (img: number[][], dx: number, dy: number) => img.map((_, k) => {
  const i = k % W, j = Math.floor(k / W), out = [0, 0, 0];
  let total = 0;
  for (let d = -3; d <= 3; d++) {
    const w = Math.exp(-(d * d) / 2), a = Math.min(W - 1, Math.max(0, i + d * dx)), b = Math.min(H - 1, Math.max(0, j + d * dy));
    total += w;
    for (let c = 0; c < 3; c++) out[c] += w * img[b * W + a][c];
  }
  return out.map((c) => c / total);
});
const soft = blurred(blurred(sharp, 1, 0), 0, 1);
ppm("view.ppm", W, H, (i, j) => soft[j * W + i], "The view through rain-page's glass, 75 degrees across, from Greg Zaal's Rooitou Park (Poly Haven, CC0), blurred; each part s of a light c is sqrt(c / (1 + c)). Made by sky.ts.");
