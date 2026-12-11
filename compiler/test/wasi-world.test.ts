// The person's time zone and locale, and asking for a permission, in a
// WASI command (I481): they had no WASI runtime function, so a program
// using them didn't build ("no runtime function wasi.myTimeZone"). They
// read the environment as C's do on Linux (c-rt.ts world.myTimeZone,
// world.myLocale), and a permission is granted, as on C's command line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { closeSync, mkdtempSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WASI } from "node:wasi";
import { spawnSync } from "node:child_process";
import { infer } from "../../ters/src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../../ters/src/lang/load.ts";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { ASK_PERMISSION_OP, MY_LOCALE_OP, MY_ZONE_OP, S, SHOW_ANY } from "../../ters/src/lang/std.ts";
import { lowerScalar } from "../src/scalar.ts";
import { emitWasm } from "../src/wasm.ts";
import { wasiImports } from "../src/wasi-imports.ts";

const k = new Lang();
const main = k.def("main");
k.define(main, k.thunk(() => k.seq(
  k.call(S.print, k.call(MY_ZONE_OP)),
  k.call(S.print, k.call(SHOW_ANY, k.call(MY_LOCALE_OP))),
  k.call(S.print, k.call(SHOW_ANY, k.call(ASK_PERMISSION_OP, k.lit("camera")))),
)));
const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);

const run = async (env: Record<string, string>) => {
  const l = lowerScalar(code, info, names, [main], { data: true, releases: true, handlers: true, threads: false, cells: true, closureArgs: true });
  const m = emitWasm(l, { wasi: true, main });
  const dir = mkdtempSync(join(tmpdir(), "world-wasi-")), of = join(dir, "out.txt"), fd = openSync(of, "w");
  const w = new WASI({ version: "preview1", args: ["p"], env, preopens: { ".": dir }, stdout: fd, stderr: fd, returnOnExit: true });
  const status = w.start(new WebAssembly.Instance(await WebAssembly.compile(m.bytes), wasiImports(w)));
  closeSync(fd);
  return [readFileSync(of, "utf8"), status];
};

test("my time zone, my locale and ask permission in a WASI command, from its environment", async () => {
  assert.deepEqual(info.errors.map((e) => e.message), []);
  for (const [env, zone, locale] of [
    [{}, "UTC", "en-US"],
    [{ TZ: ":Europe/Istanbul", LANG: "tr_TR.UTF-8" }, "Europe/Istanbul", "tr-TR"],
    [{ TZ: "/usr/share/zoneinfo/Asia/Tokyo", LC_ALL: "de_DE@euro", LANG: "fr_FR" }, "Asia/Tokyo", "de-DE"],
    [{ TZ: "Etc/UTC", LC_ALL: "", LC_MESSAGES: "C", LANG: "fr_FR" }, "UTC", "en-US"],
    [{ TZ: "/etc/mine", LANG: "POSIX" }, "UTC", "en-US"],
    [{ TZ: "America/New_York", LANG: "pt_BR" }, "America/New_York", "pt-BR"],
  ] as [Record<string, string>, string, string][]) {
    assert.deepEqual(await run(env), [`${zone}\nlocale("${locale}")\ntrue\n`, 0], JSON.stringify(env));
  }
});

// A time zone's offset needs zone data, which WASI hasn't: the command is
// refused by what it asks the world for, not "no runtime function
// wasi.zoneOffset" (found by compiling every example, folders).
test("a WASI command asking for a zone's offset is refused by name", () => {
  const ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), out = join(mkdtempSync(join(tmpdir(), "zone-wasi-")), "f.wasm");
  const r = spawnSync(process.execPath, [ters, "wasi", join(import.meta.dirname, "../../ters/examples/folders"), "-o", out], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /it asks the world for zone offset, which WASI has no way to answer/);
});
