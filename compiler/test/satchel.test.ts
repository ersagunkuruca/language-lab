// satchel (compiler/gaps/satchel), GAPS.md round 31's program: a ZIP
// archiver with deflate both ways, over Bytes, Arrays, Maps and a bit
// reader on State. The evaluator, the core IR's module and the
// hand-written ideal must print the same, exit the same way and write the
// same bytes, and Node's zlib must read what they write and be read back.

import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync, inflateRawSync, constants } from "node:zlib";
import { data, ways, type Files } from "../gaps/satchel.ts";

const w = await ways();
const all = (args: string[], files: Files, slow = false) => {
  const want = w.ideal(args, files);
  for (const way of slow ? (["core"] as const) : (["evaluator", "core"] as const)) assert.deepEqual(w[way](args, files), want, way);
  return want;
};
const bytes = (hex: string) => new Uint8Array(Buffer.from(hex, "hex"));
const text = (s: string) => new TextEncoder().encode(s);
// A file's deflated bytes, from its own header, and an archive of one file
// whose bytes were deflated elsewhere, put where satchel's own were.
const deflated = (z: Uint8Array) => { const v = Buffer.from(z), at = 30 + v.readUInt16LE(26); return v.subarray(at, at + v.readUInt32LE(18)); };
const holding = (packed: Uint8Array, method: number, d: Uint8Array) => {
  const z = Buffer.from(bytes(w.ideal(["pack", "z", "d"], { d }).wrote.z)), at = 31, end = at + z.readUInt32LE(18), dir = z.subarray(end);
  const head = z.subarray(0, at);
  for (const [b, i] of [[head, 0], [dir, 2]] as const) { b.writeUInt16LE(method, 8 + i); b.writeUInt32LE(packed.length, 18 + i); }
  dir.writeUInt32LE(at + packed.length, dir.length - 6);
  return new Uint8Array(Buffer.concat([head, packed, dir]));
};

test("satchel: packed, listed, checked and unpacked", () => {
  const files = { "notes.txt": text("the cat sat on the mat, the cat sat on the hat\n".repeat(4)), "sub/ünï": data("noise", 60), empty: new Uint8Array(0) };
  const r = all(["pack", "z", ...Object.keys(files)], files);
  assert.equal(r.code, 0);
  assert.deepEqual(r.out.slice(0, 4), ["  notes.txt: 188 to 31 bytes, 16%, blocks f", "  sub/ünï: 60 to 60 bytes, 100%, stored", "  empty: 0 to 0 bytes, 100%, stored", "packed 3 files into z, 387 bytes"]);
  assert.match(r.out[4], /^credits: ZIP \(PKWARE\), deflate/);
  const z = bytes(r.wrote.z);
  assert.deepEqual(new Uint8Array(inflateRawSync(deflated(z))), files["notes.txt"]);
  assert.equal(all(["list", "z"], { z }).out.length, 6);
  assert.deepEqual(all(["check", "z"], { z }).out.slice(0, 4), ["  notes.txt: ok", "  sub/ünï: ok", "  empty: ok", "3 files ok"]);
  assert.deepEqual(all(["unpack", "z", "to"], { z }).wrote, Object.fromEntries(Object.entries(files).map(([n, b]) => ["to/" + n, Buffer.from(b).toString("hex")])));
});

test("satchel: blocks of every kind, which zlib reads", () => {
  for (const [kind, size, seed, blocks] of [["text", 30000, 1, /^d+$/], ["mixed", 60000, 2, /^dssd$/], ["text", 100, 1, /^d$/]] as const) {
    const d = data(kind, size, seed), r = all(["pack", "z", "d"], { d }, true), z = bytes(r.wrote.z);
    assert.match(/blocks (\w+)/.exec(r.out[0])![1], blocks);
    assert.deepEqual(new Uint8Array(inflateRawSync(deflated(z))), d);
    assert.equal(all(["check", "z"], { z }, true).code, 0);
  }
});

test("satchel: what zlib writes is read back", () => {
  for (const [i, d] of [data("text", 300), data("mixed", 400, 3)].entries()) for (const strategy of [constants.Z_DEFAULT_STRATEGY, constants.Z_FIXED, constants.Z_HUFFMAN_ONLY]) {
    const z = holding(deflateRawSync(d, { level: 9, strategy }), 8, d);
    assert.deepEqual(all(["unpack", "z", "to"], { z }, i > 0).wrote, { "to/d": Buffer.from(d).toString("hex") });
  }
  const d = data("text", 200), z = holding(deflateRawSync(d, { level: 0 }), 8, d);
  assert.equal(all(["check", "z"], { z }).code, 0);
});

test("satchel: archives damaged a bit at a time say the same", () => {
  let r = 7;
  const rnd = (n: number) => (r = (r * 48271) % 2147483647) % n, d = data("text", 2000), z = bytes(w.ideal(["pack", "z", "d"], { d }).wrote.z), said = new Set<string>();
  for (let i = 0; i < 120; i++) {
    const y = z.slice();
    y[31 + rnd(i % 2 ? 60 : z.length - 31)] ^= 1 << rnd(8);
    const got = all(["check", "z"], { z: y }, i % 20 > 0);
    for (const l of got.out) said.add(l.replace(/^ {2}d: /, "").replace(/\d+/g, "n"));
  }
  assert.ok(said.size > 5, [...said].join("; "));
});

test("satchel: what goes wrong, and the exit codes", () => {
  const d = text("x"), err = (args: string[], files: Files = { d }) => { const r = all(args, files); return [r.code, ...r.err]; };
  const usage = "usage: satchel pack out.zip files… | list a.zip | check a.zip | unpack a.zip folder";
  for (const args of [[], ["pack", "z"], ["list"], ["unpack", "z"], ["pick", "z", "d"]]) assert.deepEqual(err(args), [2, usage]);
  assert.deepEqual(err(["pack", "z", "nope"]), [1, "satchel: no such file or folder: nope"]);
  assert.deepEqual(err(["pack", "z", "d", "d"]), [1, "satchel: the same file twice: d"]);
  for (const name of ["/d", "../d", "a//d", "a\\d", "./d"]) assert.deepEqual(err(["pack", "z", name]), [1, "satchel: not a name that stays inside a folder: " + name]);
  assert.deepEqual(err(["list", "d"]), [1, "satchel: not a ZIP archive"]);
  // An archive whose names lead out of the folder isn't unpacked there.
  const z = Buffer.from(bytes(w.ideal(["pack", "z", "abcd"], { abcd: d }).wrote.z));
  z.write("../d", 30, "latin1"); z.write("../d", z.length - 26, "latin1");
  const r = all(["unpack", "z", "to"], { z: new Uint8Array(z) });
  assert.deepEqual(r, { out: ["  ../d: not a name that stays inside a folder: ../d"], err: ["satchel: 1 of 1 files are damaged"], code: 1, wrote: {} });
});
