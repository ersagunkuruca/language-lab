// Case, graphemes and collation on C and WebAssembly (L214e5): the cases
// module's `table uppercase`, `table lowercase`, `table graphemes` and
// `table collated` run where a use of uppercase, lowercase, graphemes or
// collate is, and print what the evaluator prints, in English and Turkish
// (and collation in a few more, L214e5b4).

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { base, baseNames } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { runProgram } from "../../ters/src/lang/run.ts";
import { LOCALE_V, ORDER_V, S, TEXT_OPS } from "../../ters/src/lang/std.ts";
import { SHOW_ANY } from "../../ters/src/lang/std-ids.ts";
import { lowerScalar } from "../src/scalar.ts";
import { emitC } from "../src/c.ts";
import { emitWasm, runMain } from "../src/wasm.ts";
import { compile, skip } from "./c-harness.ts";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

// Pairs collate orders, each in a locale with a tailoring and in root.
const PAIRS: [string, string, string][] = [["çay", "cevap", "tr"], ["ıl", "il", "tr"], ["ñu", "nz", "es"], ["бык", "bus", "ru"], ["łza", "lza", "pl"], ["cote", "côte", "en"], ["ärm", "zon", "sv"]];
// Texts joined from two pieces, so the whole isn't NFC where the pieces
// are: `normalized` composes them (C409).
const JOINED: [string, string][] = [["e", "\u0301"], ["a", "\u0323\u0302"], ["\u1100", "\u1161\u11a8"], ["\u212b", "\u0316"], ["q", "\u0307\u0323"], ["\u1ea1", "\u0302 \u0f73"], ["ﬃ plain", ""], ["\u0345", "\u03b1\u0313\u0300"]];
const LINES = ["Hello, World", "straße", "İstanbul DIŞ ıi Iİ", "ΟΔΟΣ ΟΔΟΣ. Σ ΑΣ", "ǅungla ﬃ", "é 👍🏽 🇹🇷 각"];

function program() {
  const k = new Lang();
  const main = k.def("main");
  const loc = (tag: string) => k.call(LOCALE_V, k.lit(tag));
  k.define(main, k.thunk(() => k.seq(...LINES.flatMap((l) => [
    ...["en", "tr"].flatMap((tag) => [
      k.call(S.print, k.call(TEXT_OPS.uppercase, k.lit(l), loc(tag))),
      k.call(S.print, k.call(TEXT_OPS.lowercase, k.lit(l), loc(tag)))]),
    k.call(S.print, k.call(TEXT_OPS.joinAll, k.call(TEXT_OPS.graphemes, k.lit(l)), k.lit("|"))),
    // grapheme count too, the length of `table graphemes` (it was refused).
    k.call(S.print, k.call(SHOW_ANY, k.call(TEXT_OPS.graphemeCount, k.lit(l)))),
  ]), ...JOINED.flatMap(([a, b]) => [k.call(S.print, k.call(TEXT_OPS.normalized, k.text(k.lit(a), k.lit(b)))),
    k.call(S.print, k.call(SHOW_ANY, k.call(TEXT_OPS.length, k.call(TEXT_OPS.normalized, k.text(k.lit(a), k.lit(b))))))]),
  ...PAIRS.flatMap(([a, b, tag]) => [tag, "und"].map((t) => k.call(S.print, k.match(k.call(TEXT_OPS.collate, k.lit(a), k.lit(b), loc(t)), [
    { variant: ORDER_V.before, names: [], body: () => k.lit(`${a} < ${b} in ${t}`) },
    { variant: ORDER_V.same, names: [], body: () => k.lit(`${a} = ${b} in ${t}`) },
    { variant: ORDER_V.after, names: [], body: () => k.lit(`${a} > ${b} in ${t}`) },
  ])))))));
  const code = base(k.code), names = { ...baseNames(), ...k.names };
  return { code, names, info: infer(code, names), main };
}

function evaluator(p: ReturnType<typeof program>): string {
  const out: string[] = [];
  runProgram(p.code, p.info, p.main, [], { print: (l) => out.push(l), names: p.names });
  return out.map((l) => `${l}\n`).join("");
}


test("C runs the cases module's uppercase, lowercase, graphemes and normalized, as the evaluator does", { skip }, () => {
  const p = program();
  assert.deepEqual(p.info.errors.map((e) => e.message), []);
  const exe = compile(emitC(lowerScalar(p.code, p.info, p.names, [p.main], { data: true }), { main: p.main }).c);
  const r = spawnSync(exe, [], { maxBuffer: 1 << 24 });
  assert.equal(r.status, 0, r.stderr.toString());
  assert.equal(r.stdout.toString(), evaluator(p));
});

test("WebAssembly runs them too", async () => {
  const p = program();
  const l = lowerScalar(p.code, p.info, p.names, [p.main], { data: true });
  assert.equal(l.refused.get(p.main), undefined);
  const out: string[] = [];
  assert.equal(await runMain(l, emitWasm(l), "main", [], { print: (s) => out.push(s) }), 0);
  assert.equal(out.map((x) => `${x}\n`).join(""), evaluator(p));
});

// collated given to sort with, as `ters wasi` builds it (I446): the
// library's `collated` kept its type, which `table collated`'s Diverge
// isn't in, so its closure gave a status sort with's type didn't take and
// the module failed to load ("call[1] expected type (ref null 39)").
test("sort with collated(locale) loads and runs on WebAssembly (I446)", () => {
  const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
  const dir = join(mkdtempSync(join(tmpdir(), "collated-wasi-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: 'print(show(sort with(["b", "A", "c"], collated(locale("en")))))\nprint(show(sort with(["dağ", "çay", "cam"], collated(locale("tr")))))' });
  const wasm = join(dir, "..", "p.wasm");
  const b = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
  assert.equal(b.status, 0, b.stderr);
  const w = spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", `import { WASI } from "node:wasi"; import { readFileSync } from "node:fs"; import { wasiImports } from ${JSON.stringify(join(import.meta.dirname, "../src/wasi-imports.ts"))}; const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true }); process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(process.argv[1])), wasiImports(w)));`, wasm], { encoding: "utf8" });
  assert.equal(w.stdout, '["A", "b", "c"]\n["cam", "çay", "dağ"]\n', w.stderr);
});
