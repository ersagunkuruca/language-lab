// Bytes (L189): whole numbers 0 to 255, checked when made, and UTF-8 written
// in the language (RFC 3629). The evaluator and compiled JavaScript agree
// with the host's TextEncoder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { compiledDefs } from "../../compiler/src/core-js.ts";
import type { Id } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { Aborted, runMain } from "../src/lang/run.ts";
import { S, SHOW_ANY } from "../src/lang/std.ts";

const lib = (name: string) => LIBRARY.modules.flatMap((m) => m.exports).find((d) => LIBRARY.names[d] === name)!;

function program(body: (k: Lang) => Id) {
  const k = new Lang(LIBRARY.code);
  const main = k.def("main");
  k.define(main, k.thunk(() => k.call(SHOW_ANY, body(k))));
  const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  return { code, names, info, main };
}
const ran = (p: ReturnType<typeof program>) => runMain(p.code, p.info, p.main, { print: () => {}, names: p.names });
async function both(body: (k: Lang) => Id) {
  const p = program(body);
  const v = ran(p);
  const defs = compiledDefs(p.code, p.info, p.names, ["main"]) as unknown as Record<string, () => unknown>;
  assert.equal(typeof defs.main === "function" ? defs.main() : defs.main, v);
  return v;
}
const ints = (k: Lang, xs: number[]) => k.listOf(...xs.map((x) => k.int(x)));
const text = "hé€😀";

// Reading back what was written is a law in the prelude (T7e4,
// prelude-laws.test.ts and its compiled twin): `text of utf8 undoes utf8
// of`, `bytes of base64 undoes base64 of`, `bytes of hex undoes hex of`.
test("utf8 of gives the host's UTF-8 bytes, one to four a character, and text of utf8 reads them", async () => {
  const want = `[${[...new TextEncoder().encode(text)].join(", ")}]`;
  assert.equal(await both((k) => k.call(lib("byte items"), k.call(lib("utf8 of"), k.lit(text)))), want);
  assert.equal(await both((k) => k.call(lib("byte count"), k.call(lib("utf8 of"), k.lit(text)))), "10");
  assert.equal(await both((k) => k.call(lib("text of utf8"), k.call(lib("bytes of"), ints(k, [104, 105])))), '"hi"');
});

test("bytes of stops on an item that isn't a byte, and text of utf8 on bytes that aren't UTF-8", async () => {
  const stops = (body: (k: Lang) => Id, why: RegExp) => assert.throws(() => ran(program(body)), (e: unknown) => e instanceof Aborted && why.test(String((e as Aborted).message ?? e)));
  stops((k) => k.call(lib("byte items"), k.call(lib("bytes of"), ints(k, [1, 300]))), /every item is a byte/);
  stops((k) => k.call(lib("text of utf8"), k.call(lib("bytes of"), ints(k, [0x80]))), /a following byte where a character starts/);
  stops((k) => k.call(lib("text of utf8"), k.call(lib("bytes of"), ints(k, [0xc3]))), /end inside a character/);
  // A `/`, a NUL and U+FFFF each spelled a byte too long (RFC 3629, I1607).
  for (const long of [[0xc0, 0xaf], [0xc0, 0x80], [0xc1, 0xbf], [0xe0, 0x80, 0x80], [0xe0, 0x9f, 0xbf], [0xf0, 0x8f, 0xbf, 0xbf]]) stops((k) => k.call(lib("text of utf8"), k.call(lib("bytes of"), ints(k, long))), /spelled in more bytes than it needs/);
  // The first character of each length still reads.
  for (const [first, text] of [[[0xc2, 0x80], "\u0080"], [[0xe0, 0xa0, 0x80], "\u0800"], [[0xf0, 0x90, 0x80, 0x80], "\u{10000}"]] as [number[], string][]) assert.equal(await both((k) => k.call(lib("text of utf8"), k.call(lib("bytes of"), ints(k, first)))), JSON.stringify(text));
});

test("base64 of and hex of match Node's Buffer, and hex is read in capitals too (L189d)", async () => {
  for (const n of [0, 1, 2, 3, 4, 5, 6, 7]) {
    const xs = Array.from({ length: n }, (_, i) => (i * 97 + 200) % 256);
    const bytes = (k: Lang) => k.call(lib("bytes of"), ints(k, xs));
    assert.equal(await both((k) => k.call(lib("base64 of"), bytes(k))), JSON.stringify(Buffer.from(xs).toString("base64")));
    assert.equal(await both((k) => k.call(lib("hex of"), bytes(k))), JSON.stringify(Buffer.from(xs).toString("hex")));
    assert.equal(await both((k) => k.call(lib("byte items"), k.call(lib("bytes of hex"), k.lit(Buffer.from(xs).toString("hex").toUpperCase())))), `[${xs.join(", ")}]`);
  }
  const p = program((k) => k.call(lib("byte items"), k.call(lib("bytes of hex"), k.lit("abc"))));
  assert.throws(() => runMain(p.code, p.info, p.main, { print: () => {}, names: p.names }), /bytes of hex/);
});

// An = was passed over wherever it stood, and what came after it read as
// other bytes: two texts one after the other gave 102, 6, 96.
test("bytes of base64 takes = only as the last group's filling, or left out (I2079)", async () => {
  const read = (t: string) => both((k) => k.call(lib("byte items"), k.call(lib("bytes of base64"), k.lit(t))));
  for (const [t, want] of [["", "[]"], ["Zg==", "[102]"], ["Zg", "[102]"], ["Zm8=", "[102, 111]"], ["Zm8", "[102, 111]"], ["Zm9v", "[102, 111, 111]"]]) assert.equal(await read(t), want, t);
  for (const bad of ["Zg==Zg==", "=Zg=", "Zg=", "Zm9v=", "Z", "====", "=", "Zm8=Zm8="]) await assert.rejects(read(bad), (e: unknown) => e instanceof Aborted && /with = at the end/.test(String((e as Aborted).message ?? e)), bad);
});

// L375: byte items run backwards built Bytes of any items asked for
// ([1, 300] gave a byte of 300). The search keeps Bytes it builds to the
// type's rule, as it does a date (L374).
test("bytes the search builds from their items keep the type's rule (L375)", () => {
  const made = (xs: number[]) => ran(program((k) => k.call(lib("map"), k.call(S.all, k.thunk(() => k.call(lib("inverse"), k.fn(["b"], (b) => k.call(lib("byte items"), b)), ints(k, xs)))), lib("hex of"))));
  assert.equal(made([1, 255]), '["01ff"]');
  assert.equal(made([]), '[""]');
  for (const bad of [[1, 300], [-1], [0, 256, 0]]) assert.equal(made(bad), "[]", String(bad));
});

// L376: hex of, base64 of and their readers run backwards listed nothing,
// and utf8 of run backwards never ended. Each is its other backwards.
test("hex, base64 and UTF-8 run backwards as their readers (L376)", () => {
  const all = (f: string, y: (k: Lang) => Id, shown: string) => ran(program((k) => k.call(lib("map"), k.call(S.all, k.thunk(() => k.call(lib("inverse"), k.fn(["x"], (x) => k.call(lib(f), x)), y(k)))), k.fn(["x"], (x) => (shown ? k.call(lib(shown), x) : x)))));
  const bytes = (xs: number[]) => (k: Lang) => k.call(lib("bytes of"), ints(k, xs));
  assert.equal(all("hex of", (k) => k.lit("0aff"), "byte items"), "[[10, 255]]");
  // Capitals read as hex, and no bytes' hex has them.
  for (const bad of ["0AFF", "0af", "zz"]) assert.equal(all("hex of", (k) => k.lit(bad), "byte items"), "[]", bad);
  assert.equal(all("bytes of hex", bytes([10, 255]), ""), '["0aff"]');
  assert.equal(all("base64 of", (k) => k.lit("aGk="), "byte items"), "[[104, 105]]");
  for (const bad of ["aGk", "aGl=", "a?k="]) assert.equal(all("base64 of", (k) => k.lit(bad), "byte items"), "[]", bad);
  assert.equal(all("bytes of base64", bytes([104, 105]), ""), '["aGk="]');
  assert.equal(all("utf8 of", bytes([...new TextEncoder().encode(text)]), ""), JSON.stringify([text]));
  assert.equal(all("utf8 of", bytes([255, 104]), ""), "[]");
  assert.equal(all("text of utf8", (k) => k.lit("hé"), "byte items"), "[[104, 195, 169]]");
});
