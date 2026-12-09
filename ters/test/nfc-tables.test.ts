// The NFC tables (C409, nfc-tables.ts): saved for the host's Unicode
// version, and UAX #15's algorithm over them gives the host's NFC for
// every code point, alone and among marks, and for random text of the
// characters the tables name.

import { test } from "node:test";
import assert from "node:assert/strict";
import saved from "../library/nfc.json" with { type: "json" };
import { nfcBy, type SavedNfc } from "../src/lang/nfc-tables.ts";

const t = saved as SavedNfc;
const version = (v: string) => v.split(".").map(Number).reduce((a, x) => a * 1000 + x, 0);
const host = process.versions.unicode ?? "";
const sameHost = t.unicode === host;

// As the grapheme tables: read off the newest Node the project runs on; an
// older host only checks the version.
test("the NFC tables are no older than the host's Unicode version", () => {
  assert.ok(version(t.unicode) >= version(host), `Node's Unicode moved on (${t.unicode} → ${host}): run \`node library/nfc.ts\``);
});

test("NFC by the tables is the host's", { skip: sameHost ? false : `the host's Unicode is ${host}, the tables' ${t.unicode}` }, () => {
  const wrong: string[] = [];
  const check = (s: string) => { if (nfcBy(t, s) !== s.normalize("NFC") && wrong.length < 10) wrong.push(JSON.stringify(s)); };
  for (let c = 0; c <= 0x10ffff; c++) {
    if (c >= 0xd800 && c <= 0xdfff) continue;
    const s = String.fromCodePoint(c);
    check(s); check(s.normalize("NFD")); check("a" + s + "́"); check(s + "̖́ͅ");
  }
  const pool = [...new Set([...t.decompositions.flatMap(([c, d]) => [c, ...d]), ...t.classes.map(([c]) => c), 0x1100, 0x1161, 0x11a8, 0xac00, 0xac01, 0x61, 0x20])];
  let seed = 1;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let i = 0; i < 100000; i++) check(String.fromCodePoint(...Array.from({ length: 1 + rnd(6) }, () => pool[rnd(pool.length)])));
  assert.deepEqual(wrong, []);
});
