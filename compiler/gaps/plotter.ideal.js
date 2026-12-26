#!/usr/bin/env node
// plotter, written by hand: the JavaScript the compiler should aim to
// produce for compiler/gaps/plotter (GAPS.md round 30). The same program,
// with the same report, the same PNG to the byte and the same exit codes:
// - outlines of lines and quadratic curves, each curve split at its middle
//   until it is flat (de Casteljau's construction), filled by the nonzero
//   or even-odd rule as PostScript fills are; a circle is eight quadratic
//   curves whose control points are where the tangents at their ends
//   meet;
// - coverage from four scanlines through each row of pixels, each span's
//   share of a pixel added up exactly in steps of 2⁻³² (the language's
//   Fixed), and painted with source over (Porter and Duff, "Compositing
//   digital images", SIGGRAPH 1984) in whole numbers;
// - the canvas written as a PNG (W3C, PNG Specification): a zlib stream
//   (RFC 1950) of stored deflate blocks (RFC 1951) with its Adler-32 (Mark
//   Adler), and each chunk's CRC-32 by a table of 256 remainders (Dilip V.
//   Sarwate, "Computation of cyclic redundancy checks via table look-up",
//   CACM 31(8), 1988).
//
// Fixed numbers are held as their steps in a plain JS number, which is
// exact while a value stays under 2⁵³ steps (2²¹ pixels, which the scenes
// here never reach); a product or quotient of two goes through BigInt, as
// floor(a · b / 2³²) and floor(a · 2³² / b) need up to 2⁸⁸.
//
// `io` is the world: readFile (which throws an Error when it can't),
// writeBytes, print and printError.
//
// Run: node compiler/gaps/plotter.ideal.js scene.txt out.png

import { fileURLToPath } from "node:url";

const ONE = 2 ** 32;
const TOLERANCE = 268435456, DIAGONAL = 3037000499, TANGENT = 1779033703;
const CREDITS = "credits: coverage by scanlines with the nonzero and even-odd rules as PostScript fills; curves split at their middle (de Casteljau); source over after Porter and Duff (1984); PNG (W3C), zlib (RFC 1950) and stored deflate (RFC 1951); CRC-32 by table after Sarwate (1988); Adler-32 after Mark Adler";

class Abort { constructor(why) { this.why = why; } }
const abort = (why) => { throw new Abort(why); };
const at = (n) => `line ${n}: `;

const mulFix = (a, b) => Number((BigInt(a) * BigInt(b)) >> 32n);
function divFix(a, b) {
  const n = BigInt(a) << 32n, d = BigInt(b);
  let q = n / d;
  if ((n % d !== 0n) && ((n < 0n) !== (d < 0n))) q -= 1n;
  return Number(q);
}
function floorDiv(n, d) {
  let q = n / d;
  if ((n % d !== 0n) && ((n < 0n) !== (d < 0n))) q -= 1n;
  return Number(q);
}
const half = (x) => Math.floor(x / 2);
const floorOf = (x) => Math.floor(x / ONE);

const allDigits = (t) => t.length > 0 && /^[0-9]+$/.test(t);
const wholeOf = (w, n) => (allDigits(w) ? Number(w) : abort(at(n) + "not a whole number: " + w));
function fixedOf(w, n) {
  const neg = w.startsWith("-"), body = neg ? w.slice(1) : w;
  const d = body.indexOf("."), dot = d < 0 ? body.length : d;
  const whole = body.slice(0, dot), frac = body.slice(dot + 1);
  if (!(allDigits(whole) && (dot === body.length || allDigits(frac)))) abort(at(n) + "not a number: " + w);
  const steps = Number(BigInt(whole) << 32n) + (frac.length === 0 ? 0 : Number((BigInt(frac) << 32n) / 10n ** BigInt(frac.length)));
  return neg ? -steps : steps;
}
const partOf = (w, n) => (allDigits(w) && !(Number(w) > 255) ? Number(w) : abort(at(n) + "a colour's parts are whole numbers from 0 to 255"));

// An edge is [x0, y0, x1, y1, wind], top to bottom.
function edgeOf(out, ax, ay, bx, by) {
  if (ay === by) return;
  out.push(ay < by ? [ax, ay, bx, by, 1] : [bx, by, ax, ay, -1]);
}
function flattened(out, ax, ay, kx, ky, bx, by, depth) {
  const mx = half(ax + bx), my = half(ay + by);
  if (depth === 10 || !(TOLERANCE < Math.abs(kx - mx) + Math.abs(ky - my))) return edgeOf(out, ax, ay, bx, by);
  const akx = half(ax + kx), aky = half(ay + ky), kbx = half(kx + bx), kby = half(ky + by);
  const cx = half(akx + kbx), cy = half(aky + kby);
  flattened(out, ax, ay, akx, aky, cx, cy, depth + 1);
  flattened(out, cx, cy, kbx, kby, bx, by, depth + 1);
}
function circleEdges(x, y, r) {
  const s = mulFix(DIAGONAL, r), t = mulFix(TANGENT, r), out = [];
  const ps = [[x + r, y], [x + s, y + s], [x, y + r], [x - s, y + s], [x - r, y], [x - s, y - s], [x, y - r], [x + s, y - s], [x + r, y]];
  const ks = [[x + r, y + t], [x + t, y + r], [x - t, y + r], [x - r, y + t], [x - r, y - t], [x - t, y - r], [x + t, y - r], [x + r, y - t]];
  for (let i = 0; i < 8; i++) flattened(out, ps[i][0], ps[i][1], ks[i][0], ks[i][1], ps[i + 1][0], ps[i + 1][1], 0);
  return out;
}

const EXPECTED = "expected size, background, colour, fill, end, move, line, curve, close, circle or rect";
const OUTSIDE = "move, line, curve and close go inside a fill";

function readScene(text) {
  const sc = { width: 0, height: 0, back: [255, 255, 255, 255], paints: new Map(), shapes: [] };
  let path = null;
  const noColour = (n, nm) => abort(at(n) + "no colour named " + nm);
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const n = i + 1, t = lines[i], c = t.indexOf("#");
    const ws = (c < 0 ? t : t.slice(0, c)).split(" ").filter((w) => w !== "");
    const k = ws.length, w0 = ws[0];
    const word = (j) => ws[j] ?? "", coord = (j) => fixedOf(word(j), n);
    if (k === 0) continue;
    if (w0 === "size" && k === 3) {
      const w = wholeOf(word(1), n), h = wholeOf(word(2), n);
      if (w < 1 || h < 1 || w > 4096 || h > 4096) abort(at(n) + "a size is from 1 to 4096 each way");
      if (sc.width > 0) abort(at(n) + "size again");
      sc.width = w; sc.height = h;
    } else if (w0 === "background" && k === 4) {
      sc.back = [partOf(word(1), n), partOf(word(2), n), partOf(word(3), n), 255];
    } else if (w0 === "colour" && k === 6) {
      sc.paints.set(word(1), [partOf(word(2), n), partOf(word(3), n), partOf(word(4), n), partOf(word(5), n)]);
    } else if (w0 === "fill" && k === 3) {
      if (path) abort(at(n) + `a fill inside a fill (begun on line ${path.line})`);
      if (!sc.paints.has(word(1))) noColour(n, word(1));
      const rule = word(2) === "nonzero" ? "nonzero" : word(2) === "evenodd" ? "evenodd" : abort(at(n) + "a fill's rule is nonzero or evenodd");
      path = { name: word(1), rule, line: n, x: 0, y: 0, ox: 0, oy: 0, drawn: false, edges: [] };
    } else if (w0 === "end" && k === 1) {
      if (!path) abort(at(n) + "end without a fill");
      if (path.drawn) edgeOf(path.edges, path.x, path.y, path.ox, path.oy);
      sc.shapes.push({ name: path.name, rule: path.rule, edges: path.edges, line: path.line });
      path = null;
    } else if ((w0 === "move" || w0 === "line") && k === 3) {
      const x = coord(1), y = coord(2);
      if (!path) abort(at(n) + OUTSIDE);
      if (w0 === "move") {
        if (path.drawn) edgeOf(path.edges, path.x, path.y, path.ox, path.oy);
        path.x = path.ox = x; path.y = path.oy = y; path.drawn = false;
      } else {
        edgeOf(path.edges, path.x, path.y, x, y);
        path.x = x; path.y = y; path.drawn = true;
      }
    } else if (w0 === "curve" && k === 5) {
      const kx = coord(1), ky = coord(2), x = coord(3), y = coord(4);
      if (!path) abort(at(n) + OUTSIDE);
      flattened(path.edges, path.x, path.y, kx, ky, x, y, 0);
      path.x = x; path.y = y; path.drawn = true;
    } else if (w0 === "close" && k === 1) {
      if (!path) abort(at(n) + OUTSIDE);
      if (path.drawn) edgeOf(path.edges, path.x, path.y, path.ox, path.oy);
      path.x = path.ox; path.y = path.oy; path.drawn = false;
    } else if (w0 === "circle" && k === 5) {
      if (!sc.paints.has(word(1))) noColour(n, word(1));
      const x = coord(2), y = coord(3), r = coord(4);
      sc.shapes.push({ name: word(1), rule: "nonzero", edges: circleEdges(x, y, r), line: n });
    } else if (w0 === "rect" && k === 6) {
      const ax = coord(2), ay = coord(3), cx = ax + coord(4), cy = ay + coord(5);
      if (!sc.paints.has(word(1))) noColour(n, word(1));
      const edges = [];
      edgeOf(edges, ax, ay, cx, ay); edgeOf(edges, cx, ay, cx, cy); edgeOf(edges, cx, cy, ax, cy); edgeOf(edges, ax, cy, ax, ay);
      sc.shapes.push({ name: word(1), rule: "nonzero", edges, line: n });
    } else abort(at(n) + EXPECTED);
  }
  if (path) abort(at(path.line) + "a fill is not ended");
  if (sc.width === 0) abort("the scene has no size");
  return sc;
}

// Each shape painted in turn on an RGBA canvas; `painted` marks the pixels
// any shape put a colour on.
function paintAll(sc) {
  const W = sc.width, H = sc.height, px = new Uint8Array(W * H * 4), painted = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) px.set(sc.back, i * 4);
  const cover = new Float64Array(W + 1), xs = [], winds = [], order = [];
  const tallies = [];
  for (const sh of sc.shapes) {
    const es = sh.edges;
    if (es.length === 0) { tallies.push([0, 0]); continue; }
    let lo = es[0][1], hi = es[0][3];
    for (const e of es) { if (e[1] < lo) lo = e[1]; if (e[3] > hi) hi = e[3]; }
    const top = Math.max(0, floorOf(lo)), bottom = Math.min(H, -floorOf(-hi));
    const [pr, pg, pb, pa] = sc.paints.get(sh.name);
    const evenodd = sh.rule === "evenodd";
    let count = 0;
    for (let y = top; y < bottom; y++) {
      cover.fill(0);
      let minX = W, maxX = -1;
      for (let k = 0; k < 4; k++) {
        const sy = y * ONE + (2 * k + 1) * 536870912;
        xs.length = winds.length = order.length = 0;
        for (const e of es) {
          if (!(sy < e[1]) && sy < e[3]) {
            // In steps, multiplied before dividing: nothing rounds before
            // the one division (I9045).
            xs.push(e[0] + floorDiv(BigInt(e[2] - e[0]) * BigInt(sy - e[1]), BigInt(e[3] - e[1])));
            winds.push(e[4]); order.push(order.length);
          }
        }
        order.sort((a, b) => xs[a] - xs[b]);
        let wn = 0, start = 0;
        for (const i of order) {
          const was = evenodd ? (wn & 1) !== 0 : wn !== 0;
          wn += winds[i];
          const now = evenodd ? (wn & 1) !== 0 : wn !== 0;
          if (now && !was) start = xs[i];
          else if (was && !now) {
            const a = Math.max(start, 0), b = Math.min(xs[i], W * ONE);
            if (!(a < b)) continue;
            for (let x = floorOf(a), left = x * ONE; left < b; x++, left += ONE) {
              cover[x] += Math.min(b, left + ONE) - Math.max(a, left);
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
            }
          }
        }
      }
      for (let x = minX; x <= maxX; x++) {
        const c8 = Math.floor(cover[x] * 255 / 17179869184);
        if (c8 === 0) continue;
        const i = (y * W + x) * 4, ae = Math.floor((c8 * pa + 127) / 255), na = 255 - ae;
        px[i] = Math.floor((pr * ae + px[i] * na + 127) / 255);
        px[i + 1] = Math.floor((pg * ae + px[i + 1] * na + 127) / 255);
        px[i + 2] = Math.floor((pb * ae + px[i + 2] * na + 127) / 255);
        px[i + 3] = ae + Math.floor((na * px[i + 3] + 127) / 255);
        painted[y * W + x] = 1;
        count++;
      }
    }
    tallies.push([es.length, count]);
  }
  let total = 0;
  for (let i = 0; i < W * H; i++) total += painted[i];
  return { px, tallies, total };
}

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let b = 0; b < 256; b++) {
    let c = b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    t[b] = c;
  }
  return t;
})();
function crc32(bytes, from, to) {
  let c = -1;
  for (let i = from; i < to; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function adler32(bytes) {
  let a = 1, b = 0;
  for (let i = 0; i < bytes.length; i++) { a = (a + bytes[i]) % 65521; b = (b + a) % 65521; }
  return (b * 65536 + a) >>> 0;
}

// The PNG: signature, IHDR, one IDAT of stored blocks, IEND.
function png(W, H, lines) {
  const blocks = Math.max(1, Math.ceil(lines.length / 65535));
  const zlen = 2 + lines.length + 5 * blocks + 4;
  const out = new Uint8Array(8 + 25 + 12 + zlen + 12);
  const v = new DataView(out.buffer);
  out.set([137, 80, 78, 71, 13, 10, 26, 10]);
  let p = 8;
  const chunk = (kind, write, len) => {
    v.setUint32(p, len); out.set([...kind].map((c) => c.charCodeAt(0)), p + 4);
    write(p + 8);
    v.setUint32(p + 8 + len, crc32(out, p + 4, p + 8 + len));
    p += 12 + len;
  };
  chunk("IHDR", (q) => { v.setUint32(q, W); v.setUint32(q + 4, H); out.set([8, 6, 0, 0, 0], q + 8); }, 13);
  chunk("IDAT", (q) => {
    out[q++] = 120; out[q++] = 1;
    for (let from = 0; ; from += 65535) {
      const n = Math.min(65535, lines.length - from), last = from + n >= lines.length;
      out[q++] = last ? 1 : 0; out[q++] = n & 255; out[q++] = n >> 8; out[q++] = (65535 - n) & 255; out[q++] = (65535 - n) >> 8;
      out.set(lines.subarray(from, from + n), q); q += n;
      if (last) break;
    }
    v.setUint32(q, adler32(lines));
  }, zlen);
  chunk("IEND", () => {}, 0);
  return out;
}

function plot(path, outPath, io) {
  let text;
  try { text = io.readFile(path); } catch (e) { abort(e.message); }
  const sc = readScene(text);
  const W = sc.width, H = sc.height, { px, tallies, total } = paintAll(sc);
  const lines = new Uint8Array(H * (1 + 4 * W));
  for (let y = 0; y < H; y++) lines.set(px.subarray(y * W * 4, (y + 1) * W * 4), y * (1 + 4 * W) + 1);
  const bytes = png(W, H, lines);
  io.writeBytes(outPath, bytes);
  io.print(`plotter: ${W} x ${H}, ${sc.paints.size} colours, ${sc.shapes.length} shapes`);
  sc.shapes.forEach((sh, i) => io.print(`line ${sh.line}: ${sh.name}, ${sh.rule}, ${tallies[i][0]} edges, ${tallies[i][1]} pixels`));
  io.print(`painted ${total} of ${W * H} pixels`);
  io.print(`wrote ${outPath}: ${bytes.length} bytes, the pixels' crc32 ${crc32(lines, 0, lines.length).toString(16).padStart(8, "0")}`);
  io.print(CREDITS);
}

export function plotter(args, io) {
  if (args.length !== 2) { io.printError("usage: plotter scene.txt out.png"); return 2; }
  try { plot(args[0], args[1], io); return 0; } catch (e) {
    if (!(e instanceof Abort)) throw e;
    io.printError("plotter: " + e.why);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fs = await import("node:fs");
  const io = {
    readFile: (p) => {
      try { return fs.readFileSync(p, "utf8"); } catch (e) { throw e.code === "ENOENT" ? new Error(`no such file or folder: ${p}`) : e; }
    },
    writeBytes: (p, b) => fs.writeFileSync(p, b),
    print: (s) => console.log(s),
    printError: (s) => console.error(s),
  };
  process.exitCode = plotter(process.argv.slice(2), io);
}
