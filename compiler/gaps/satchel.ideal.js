#!/usr/bin/env node
// satchel, written by hand: the JavaScript the compiler should aim to
// produce for compiler/gaps/satchel (GAPS.md round 31). The same program,
// with the same reports, the same archive to the byte and the same exit
// codes:
// - a file becomes literals and copies of earlier bytes (Jacob Ziv and
//   Abraham Lempel, "A universal algorithm for sequential data
//   compression", 1977): the longest repeat among the 32 nearest places
//   with the same three bytes, put off by a byte when the next place has a
//   longer one, as zlib does (Jean-loup Gailly and Mark Adler);
// - tokens go into deflate blocks (RFC 1951, Phil Katz's format), each
//   split in halves while that is shorter, and written as they are, by the
//   fixed codes or by codes of their own: Huffman's ("A method for the
//   construction of minimum-redundancy codes", 1952) kept to 15 bits by
//   package-merge (Lawrence Larmore and Daniel Hirschberg, "A fast
//   algorithm for optimal length-limited Huffman codes", JACM 37(3), 1990);
// - the archive is a ZIP (PKWARE, APPNOTE.TXT), with CRC-32 by a table of
//   256 remainders (Dilip V. Sarwate, CACM 31(8), 1988).
//
// Bytes are Uint8Arrays, tokens two typed arrays, and code trees one
// Int32Array of pairs. `io` is the world: readBytes and writeBytes (which
// throw an Error when they can't), print and printError.
//
// Run: node compiler/gaps/satchel.ideal.js pack out.zip files…

import { fileURLToPath } from "node:url";

class Abort extends Error {}
const abort = (why) => { throw new Abort(why); };

const crcTable = new Uint32Array(256);
for (let b = 0; b < 256; b++) { let c = b; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; crcTable[b] = c; }
function crc32(d) {
  let c = -1;
  for (let i = 0; i < d.length; i++) c = crcTable[(c ^ d[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

const lengthBase = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const lengthExtra = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const distBase = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const distExtra = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const lengthSlot = new Uint8Array(259), distSlot = new Uint8Array(32769);
for (let i = 0; i < 29; i++) lengthSlot.fill(i, lengthBase[i]);
for (let i = 0; i < 30; i++) distSlot.fill(i, distBase[i]);
const sizeOrder = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

// ---- Repeats ----
// The last place with each three bytes, plus 1; all 0 between files.
let heads;
function tokens(d) {
  const n = d.length, lens = new Uint16Array(n), vals = new Uint16Array(n), before = new Int32Array(n);
  heads ??= new Int32Array(1 << 24);
  const key = (i) => d[i] | d[i + 1] << 8 | d[i + 2] << 16;
  for (let i = 0; i + 2 < n; i++) { const k = key(i); before[i] = heads[k] - 1; heads[k] = i + 1; }
  for (let i = 0; i + 2 < n; i++) heads[key(i)] = 0;
  let dist = 0;
  const best = (i) => {
    let len = 0;
    if (i + 2 >= n) return 0;
    const limit = Math.min(258, n - i);
    for (let c = before[i], tries = 32; c >= 0 && tries > 0 && i - c <= 32768 && len < limit; c = before[c], tries--) {
      if (d[c + len] !== d[i + len]) continue;
      let k = 0;
      while (k < limit && d[c + k] === d[i + k]) k++;
      if (k > len) { len = k; dist = i - c; }
    }
    return len;
  };
  let count = 0, i = 0, len = best(0), at = dist;
  while (i < n) {
    const next = len > 63 ? 0 : best(i + 1);
    if (len < 3 || len < next) { vals[count++] = d[i++]; len = next; at = dist; }
    else { lens[count] = len; vals[count++] = at - 1; i += len; len = best(i); at = dist; }
  }
  return { lens, vals, count };
}

// ---- Codes ----
// The sizes of the best code for these counts with none over the limit.
function sizesFor(counts, limit) {
  const n = counts.length, sizes = new Uint8Array(n), used = [];
  for (let s = 0; s < n; s++) if (counts[s]) used.push(s);
  if (used.length < 2) { sizes[used[0] ?? 0] = 1; return sizes; }
  const leaves = used.map((s) => ({ w: counts[s], s, a: null, b: null })).sort((x, y) => x.w - y.w);
  let ps = leaves;
  for (let k = 1; k < limit; k++) {
    const next = [];
    let l = 0;
    for (let i = 0; i + 1 < ps.length; i += 2) {
      const w = ps[i].w + ps[i + 1].w;
      while (l < leaves.length && leaves[l].w <= w) next.push(leaves[l++]);
      next.push({ w, s: -1, a: ps[i], b: ps[i + 1] });
    }
    while (l < leaves.length) next.push(leaves[l++]);
    ps = next;
  }
  const count = (p) => { while (p.s < 0) { count(p.a); p = p.b; } sizes[p.s]++; };
  for (let i = 0; i < 2 * leaves.length - 2; i++) count(ps[i]);
  return sizes;
}
// The codes some sizes stand for, each back to front (RFC 1951, 3.2.2).
function codesOf(sizes) {
  const next = new Int32Array(17), codes = new Int32Array(sizes.length);
  for (const z of sizes) if (z) next[z + 1]++;
  for (let z = 1; z < 17; z++) next[z] = (next[z - 1] + next[z]) << 1;
  // next[z] is now the first code of size z.
  for (let s = 0; s < sizes.length; s++) {
    const z = sizes[s];
    if (!z) continue;
    let c = next[z]++, r = 0;
    for (let k = 0; k < z; k++) { r = r << 1 | c & 1; c >>>= 1; }
    codes[s] = r;
  }
  return codes;
}
const trimmed = (xs, least) => { let n = xs.length; while (n > least && !xs[n - 1]) n--; return xs.slice(0, n); };
const fixedLits = new Uint8Array(288).fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280).fill(8, 280), fixedDists = new Uint8Array(30).fill(5);
const fixedLitCodes = codesOf(fixedLits), fixedDistCodes = codesOf(fixedDists);

// ---- Blocks ----
function headerOf(ls, ds) {
  const all = [...ls, ...ds], steps = [];
  for (let i = 0; i < all.length;) {
    const v = all[i];
    let n = 1;
    while (all[i + n] === v) n++;
    i += n;
    if (v) {
      steps.push([v, 0, 0]);
      for (n--; n > 2;) { const k = Math.min(n, 6); steps.push([16, k - 3, 2]); n -= k; }
    } else for (; n > 2;) { const k = Math.min(n, 138); steps.push(k > 10 ? [18, k - 11, 7] : [17, k - 3, 3]); n -= k; }
    for (; n > 0; n--) steps.push([v, 0, 0]);
  }
  const counts = new Array(19).fill(0);
  for (const s of steps) counts[s[0]]++;
  const sizes = sizesFor(counts, 7), order = trimmed(sizeOrder.map((s) => sizes[s]), 4);
  let bits = 14 + 3 * order.length;
  for (const s of steps) bits += sizes[s[0]] + s[2];
  return { steps, sizes, order, bits };
}
function blockOf(t, from, to, start) {
  const lits = new Int32Array(286), dists = new Int32Array(30);
  let n = 0;
  for (let i = from; i < to; i++) {
    const len = t.lens[i];
    if (len) { lits[257 + lengthSlot[len]]++; dists[distSlot[t.vals[i] + 1]]++; n += len; } else { lits[t.vals[i]]++; n++; }
  }
  lits[256]++;
  const ls = trimmed(sizesFor(lits, 15), 257), ds = trimmed(sizesFor(dists, 15), 1), h = headerOf(ls, ds);
  const body = (ls, ds) => {
    let b = 3;
    for (let s = 0; s < 286; s++) if (lits[s]) b += lits[s] * (ls[s] + (s < 257 ? 0 : lengthExtra[s - 257]));
    for (let s = 0; s < 30; s++) if (dists[s]) b += dists[s] * (ds[s] + distExtra[s]);
    return b;
  };
  let bits = body(fixedLits, fixedDists), kind = "f";
  const own = h.bits + body(ls, ds);
  if (own < bits) { bits = own; kind = "d"; }
  if (n <= 65535 && 42 + 8 * n < bits) { bits = 42 + 8 * n; kind = "s"; }
  return { from, to, start, n, kind, bits, ls, ds, h };
}
function divided(t, from, to, start) {
  const whole = blockOf(t, from, to, start), count = to - from;
  if (count < 4096) return [whole];
  const half = from + (count >> 1);
  let mid = start;
  for (let i = from; i < half; i++) mid += t.lens[i] || 1;
  const bs = [...divided(t, from, half, start), ...divided(t, half, to, mid)];
  return bs.reduce((n, b) => n + b.bits, 0) < whole.bits ? bs : [whole];
}

function deflated(d) {
  const t = tokens(d), bs = divided(t, 0, t.count, 0);
  const out = new Uint8Array(((bs.reduce((n, b) => n + b.bits, 0) + 7) >> 3) + 8);
  let held = 0, count = 0, p = 0;
  const put = (v, n) => { held |= v << count; count += n; while (count > 7) { out[p++] = held; held >>>= 8; count -= 8; } };
  const align = () => { if (count) { out[p++] = held; held = count = 0; } };
  bs.forEach((b, i) => {
    put(i === bs.length - 1 ? 1 : 0, 1);
    if (b.kind === "s") {
      put(0, 2); align();
      put(b.n, 16); put(65535 - b.n, 16);
      out.set(d.subarray(b.start, b.start + b.n), p); p += b.n;
      return;
    }
    put(b.kind === "f" ? 1 : 2, 2);
    let ls = fixedLits, ds = fixedDists, lc = fixedLitCodes, dc = fixedDistCodes;
    if (b.kind === "d") {
      ({ ls, ds } = b); lc = codesOf(ls); dc = codesOf(ds);
      const { steps, sizes, order } = b.h, cs = codesOf(sizes);
      put(ls.length - 257, 5); put(ds.length - 1, 5); put(order.length - 4, 4);
      for (const z of order) put(z, 3);
      for (const [s, v, n] of steps) { put(cs[s], sizes[s]); put(v, n); }
    }
    for (let j = b.from; j < b.to; j++) {
      const len = t.lens[j], v = t.vals[j];
      if (!len) { put(lc[v], ls[v]); continue; }
      const l = lengthSlot[len], k = distSlot[v + 1];
      put(lc[257 + l], ls[257 + l]); put(len - lengthBase[l], lengthExtra[l]);
      put(dc[k], ds[k]); put(v + 1 - distBase[k], distExtra[k]);
    }
    put(lc[256], ls[256]);
  });
  align();
  return { bytes: out.subarray(0, p), kinds: bs.map((b) => b.kind).join("") };
}

// ---- Unpacking ----
// A tree as pairs, for the bits 0 and 1: ~symbol, a pair's place, or 0 for no code.
function treeOf(sizes) {
  const codes = codesOf(sizes), t = [0, 0, 0];
  // t[2] is the root's own slot, so a code of a whole tree fits the same way.
  let root = 0;
  for (let s = 0; s < sizes.length; s++) {
    if (!sizes[s]) continue;
    let c = codes[s], at = 2;
    for (let k = 0; k < sizes[s]; k++) {
      if (t[at] < 0) abort("more codes than fit");
      if (t[at] === 0) { t[at] = t.length; t.push(0, 0); }
      at = t[at] + (c & 1); c >>>= 1;
    }
    if (t[at] !== 0) abort("more codes than fit");
    t[at] = ~s;
  }
  root = t[2];
  return { t: Int32Array.from(t), root };
}
let fixedTrees;
function inflated(d) {
  const end = 8 * d.length;
  let out = new Uint8Array(Math.max(64, d.length * 4)), n = 0, p = 0;
  const room = (k) => { if (n + k > out.length) { const o = new Uint8Array(2 * (n + k)); o.set(out.subarray(0, n)); out = o; } };
  const bits = (k) => {
    const i = p >> 3, v = (d[i] | d[i + 1] << 8 | d[i + 2] << 16) >> (p & 7) & ((1 << k) - 1);
    p += k;
    if (p > end) abort("its data ends early");
    return v;
  };
  const symbol = ({ t, root }) => {
    let at = root;
    if (at === 0) abort("a code that stands for nothing");
    for (;;) {
      if (p >= end) abort("its data ends early");
      const v = t[at + (d[p >> 3] >> (p & 7) & 1)];
      p++;
      if (v < 0) return ~v;
      if (v === 0) abort("a code that stands for nothing");
      at = v;
    }
  };
  const codes = (lt, dt) => {
    for (;;) {
      const s = symbol(lt);
      if (s < 256) { if (n === out.length) room(1); out[n++] = s; continue; }
      if (s === 256) return;
      if (s > 285) abort("a length that is never used");
      const len = lengthBase[s - 257] + bits(lengthExtra[s - 257]), k = symbol(dt);
      if (k > 29) abort("a distance that is never used");
      const back = distBase[k] + bits(distExtra[k]);
      if (back > n) abort("a copy from before its start");
      room(len);
      for (let j = 0; j < len; j++, n++) out[n] = out[n - back];
    }
  };
  for (let final = 0; !final;) {
    final = bits(1);
    const kind = bits(2);
    if (kind === 0) {
      const i = (p + 7) >> 3, k = (d[i] | d[i + 1] << 8) >>> 0, not = d[i + 2] | d[i + 3] << 8;
      p = 8 * (i + 4 + k);
      if (i + 4 + k > d.length) abort("its data ends early");
      if (k + not !== 65535) abort("a stored block's length doesn't match");
      room(k); out.set(d.subarray(i + 4, i + 4 + k), n); n += k;
    } else if (kind === 1) {
      fixedTrees ??= [treeOf(fixedLits), treeOf(fixedDists)];
      codes(fixedTrees[0], fixedTrees[1]);
    } else if (kind === 2) {
      const nl = 257 + bits(5), nd = 1 + bits(5), nc = 4 + bits(4), order = new Uint8Array(19);
      for (let i = 0; i < nc; i++) order[sizeOrder[i]] = bits(3);
      const t = treeOf(order), sizes = [];
      while (sizes.length < nl + nd) {
        const s = symbol(t);
        if (s < 16) { sizes.push(s); continue; }
        const v = s === 16 ? sizes.at(-1) ?? 0 : 0;
        for (let k = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); k > 0; k--) sizes.push(v);
      }
      if (sizes.length > nl + nd) abort("more code sizes than it said");
      codes(treeOf(sizes.slice(0, nl)), treeOf(sizes.slice(nl)));
    } else abort("a kind of block that isn't used");
  }
  return out.subarray(0, n);
}

// ---- The archive ----
const utf8 = new TextEncoder(), fromUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
function safeName(t) {
  if (t === "") abort("a file with no name");
  if (t.startsWith("/") || t.includes("\\") || t.split("/").some((w) => w === "" || w === "." || w === "..")) abort("not a name that stays inside a folder: " + t);
  return t;
}
function archive(es) {
  let size = 22;
  for (const e of es) size += 76 + 2 * e.nameBytes.length + e.packed.length;
  const z = new Uint8Array(size), v = new DataView(z.buffer);
  let p = 0;
  const w2 = (n) => { v.setUint16(p, n, true); p += 2; }, w4 = (n) => { v.setUint32(p, n, true); p += 4; }, put = (b) => { z.set(b, p); p += b.length; };
  const shared = (e) => { w2(20); w2(2048); w2(e.method); w2(0); w2(33); w4(e.crc); w4(e.packed.length); w4(e.size); w2(e.nameBytes.length); w2(0); };
  for (const e of es) { e.offset = p; w4(0x04034b50); shared(e); put(e.nameBytes); put(e.packed); }
  const dir = p;
  for (const e of es) { w4(0x02014b50); w2(20); shared(e); p += 10; w4(e.offset); put(e.nameBytes); }
  const end = p;
  w4(0x06054b50); w4(0); w2(es.length); w2(es.length); w4(end - dir); w4(dir);
  return z;
}
function listing(d) {
  const b = (i) => d[i] ?? 0, u2 = (i) => b(i) | b(i + 1) << 8, u4 = (i) => (u2(i) | u2(i + 2) << 16) >>> 0;
  let e = d.length - 22;
  for (;; e--) {
    if (e < 0 || d.length - e > 65557) abort("not a ZIP archive");
    if (u4(e) === 0x06054b50 && e + 22 + u2(e + 20) === d.length) break;
  }
  const files = [];
  for (let i = u4(e + 16), left = u2(e + 10); left > 0; left--) {
    if (i + 46 > d.length || u4(i) !== 0x02014b50) abort("its directory is damaged");
    const n = u2(i + 28), nameBytes = new Uint8Array(n);
    nameBytes.set(d.subarray(i + 46, i + 46 + n));
    let name;
    try { name = fromUtf8.decode(nameBytes); } catch { abort("a name in it isn't UTF-8"); }
    files.push({ name, flags: u2(i + 8), method: u2(i + 10), crc: u4(i + 16), packed: u4(i + 20), size: u4(i + 24), offset: u4(i + 42) });
    i += 46 + n + u2(i + 30) + u2(i + 32);
  }
  const packedBytes = (f) => {
    const i = f.offset, start = i + 30 + u2(i + 26) + u2(i + 28);
    if (u4(i) !== 0x04034b50 || start + f.packed > d.length) abort("its header is damaged");
    return d.subarray(start, start + f.packed);
  };
  return { files, packedBytes };
}
function verified(z, f) {
  if (f.flags & 1) abort("it is encrypted");
  const b = f.method === 0 ? z.packedBytes(f) : f.method === 8 ? inflated(z.packedBytes(f)) : abort("its method isn't known: " + f.method);
  if (b.length !== f.size) abort(`its size is ${b.length}, not ${f.size}`);
  if (crc32(b) !== f.crc) abort("its CRC-32 doesn't match");
  return b;
}

// ---- The program ----
const percent = (a, b) => b === 0 ? 100 : Math.floor((200 * a + b) / (2 * b));
const credits = "credits: ZIP (PKWARE), deflate (RFC 1951, Phil Katz's format), repeats after Lempel and Ziv (1977) put off by a byte as zlib does (Gailly and Adler), Huffman's codes (1952) kept to 15 bits by Larmore and Hirschberg's package-merge (1990), CRC-32 by table after Sarwate (1988)";

function pack(out, names, io) {
  const twice = names.find((n, i) => names.indexOf(n, i + 1) > 0);
  if (twice !== undefined && twice !== "") abort("the same file twice: " + twice);
  const es = names.map((name) => {
    const d = io.readBytes(safeName(name)), f = d.length ? deflated(d) : { bytes: d, kinds: "" }, shorter = f.bytes.length < d.length;
    return { name, nameBytes: utf8.encode(name), method: shorter ? 8 : 0, crc: crc32(d), size: d.length, packed: shorter ? f.bytes : d, kinds: f.kinds };
  });
  const z = archive(es);
  io.writeBytes(out, z);
  for (const e of es) io.print(`  ${e.name}: ${e.size} to ${e.packed.length} bytes, ${percent(e.packed.length, e.size)}%${e.method ? ", blocks " + e.kinds : ", stored"}`);
  io.print(`packed ${es.length} files into ${out}, ${z.length} bytes`);
  io.print(credits);
}
function list(path, io) {
  const { files } = listing(io.readBytes(path));
  io.print("      size    packed         crc-32    name");
  for (const f of files) io.print(`${String(f.size).padStart(10)}${String(f.packed).padStart(10)}${(percent(f.packed, f.size) + "%").padStart(6)}  ${f.crc.toString(16).padStart(8, "0")}  ${f.name}`);
  io.print(`${files.length} files, ${files.reduce((n, f) => n + f.size, 0)} bytes`);
  io.print(credits);
}
function each(path, use, io) {
  const z = listing(io.readBytes(path));
  let bad = 0;
  for (const f of z.files) {
    try { use(f, verified(z, f)); io.print(`  ${f.name}: ok`); }
    catch (e) { bad++; io.print(`  ${f.name}: ${e.message}`); }
  }
  if (bad) abort(`${bad} of ${z.files.length} files are damaged`);
  io.print(`${z.files.length} files ok`);
  io.print(credits);
}

export function satchel(args, io) {
  const [c, a = "", b = ""] = args, n = args.length;
  let run;
  if (c === "pack" && n > 2) run = () => pack(a, args.slice(2), io);
  else if (c === "list" && n === 2) run = () => list(a, io);
  else if (c === "check" && n === 2) run = () => each(a, () => {}, io);
  else if (c === "unpack" && n === 3) run = () => each(a, (f, bytes) => io.writeBytes(b + "/" + safeName(f.name), bytes), io);
  else { io.printError("usage: satchel pack out.zip files… | list a.zip | check a.zip | unpack a.zip folder"); return 2; }
  try { run(); return 0; } catch (e) { io.printError("satchel: " + e.message); return 1; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { readFileSync, writeFileSync } = await import("node:fs");
  process.exitCode = satchel(process.argv.slice(2), { readBytes: (p) => readFileSync(p), writeBytes: (p, b) => writeFileSync(p, b), print: (s) => console.log(s), printError: (s) => console.error(s) });
}
