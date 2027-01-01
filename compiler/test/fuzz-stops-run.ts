// One program of many cases (fuzz-stops-programs.ts), run by the evaluator, as
// compiled JavaScript, C and WebAssembly: what each case printed, and whether
// it stopped. Gives the cases that differ. TARGETS=compile (or native, wasi)
// runs only that target; KEEP=folder keeps what was built.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { makeRunner } from "../../ters/src/lang/run.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";
import { HELPERS, type Case } from "./fuzz-stops-programs.ts";

const ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), node = process.execPath;
const TARGETS = process.env.TARGETS?.split(",");
const word = (i: number) => `case ${[...String(i)].map((c) => "abcdefghij"[Number(c)]).join("")}`;

// Why it stopped: compiled code says in which definition too, and a stop
// met running backwards is printed with where it was thrown.
// Which of several stops is met first isn't promised (SPEC §8.4): a list
// made and added up in one walk meets the last item's. REASONS=1 compares them.
const why = (x: string) => !process.env.REASONS ? "" : (/^NotInvertible \[Error\]: (.*)$/m.exec(x)?.[1] ?? x).trimEnd().replace(/ \(in [^()]*(\([^()]*\)[^()]*)*\)$/, "");

export async function differing(cases: Case[], name: string): Promise<string[]> {
  const top = mkdtempSync(join(tmpdir(), "fuzz-stops-")), dir = join(top, "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (tool: string, args: Record<string, unknown>) => {
    const r = call(tool, args), which = r.error && /Give `as` \((.*?)\)/.exec(r.text);
    if (which) for (const as of which[1].split('" or "').map((x) => x.replaceAll('"', ""))) if (!call(tool, { ...args, as }).error) return;
    assert.ok(!r.error, `${name}, ${JSON.stringify(args)}: ${r.text}`);
  };
  ask("open", { path: dir });
  for (const [fn, params] of HELPERS) ask("define", { name: fn, kind: "function", params });
  for (const [fn, , text] of HELPERS) ask("replace", { at: fn, find: "□", text });
  const given = ["ws", "z", "y", "w"];
  cases.forEach(({ text }, i) => { ask("define", { name: word(i), kind: "function", params: given }); ask("replace", { at: word(i), find: "□", text });
    ask("define", { name: `try ${word(i)}`, kind: "function", params: ["k"] }); ask("replace", { at: `try ${word(i)}`, find: "□", text: `ws = [show(k)]; z = zero(ws); y = as float64(10 ^ 200 + z); w = as float64(3 + z); show(${word(i)}(ws, z, y, w))` }); });
  let made = false;
  const main = (which: number[]) => {
    if (made) ask("remove", { at: "main" });
    made = true;
    ask("define", { name: "main", kind: "function", params: ["arguments"] });
    ask("replace", { at: "main", find: "□", text: `k = length(item at(arguments, 0, "")); print("go"); ${which.map((i) => `if k = ${i} then print(try ${word(i)}(k)) else `).join("")}print("none")` });
  };
  main(cases.map((_, i) => i));

  const p = loadProgram(dir), info = infer(p.code, p.pres.names, undefined, p.options);
  assert.deepEqual(info.errors.map((e) => e.message), [], `${name}`);
  const wanted = cases.map((_, i) => {
    const out: string[] = ["go"], r = makeRunner(p.code, info, { print: (x: string) => { out.push(x); }, names: p.pres.names });
    try { for (const v of r.call(r.value(p.named(`try ${word(i)}`)!), i)) { out.push(String(v)); break; } }
    catch (e) { assert.ok(!(e instanceof TypeError), String(e)); out.push(`[stopped] ${why((e as Error).message)}`); }
    return out.join("\n");
  });

  const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" }, at = (x: string) => join(top, x), host = at("run.mjs");
  writeFileSync(host, `import { readFileSync } from "node:fs"; import { WASI } from "node:wasi"; ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p", ...process.argv.slice(3)], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(await WebAssembly.compile(readFileSync(process.argv[2])), wasiImports(w)));
`);
  const said = (cmd: string[]) => new Promise<string>((done) => {
    const c = spawn(cmd[0], cmd.slice(1), { env: { ...process.env, TERS_WORKERS: "3" }, timeout: 60_000 });
    let out = "", err = "";
    c.stdout.setEncoding("utf8").on("data", (s) => { out += s; });
    c.stderr.setEncoding("utf8").on("data", (s) => { err += s; });
    c.on("close", (code, signal) => done(signal || code !== 0 && code !== 1 || /unreachable|RangeError|TypeError|ReferenceError|CompileError|illegal cast|out of bounds/.test(err) ? `crashed: ${signal ?? code} ${err.slice(0, 300)}` : out.trimEnd() + (code ? `\n[stopped] ${why(err)}` : "")));
  });
  const differ: string[] = [];
  for (const [how, file, run] of [["compile", "o.mjs", [node]], ["native", "exe", []], ["wasi", "o.wasm", [node, "--no-warnings", host]]] as [string, string, string[]][]) {
    if (TARGETS && !TARGETS.includes(how)) continue;
    const built = (from: string, to: string) => new Promise<string>((done) => {
      const c = spawn(node, [ters, how, from, "-o", to], { env, stdio: ["ignore", "ignore", "pipe"] });
      let err = "";
      c.stderr.setEncoding("utf8").on("data", (s) => { err += s; });
      c.on("close", (code) => done(code ? err || "failed" : ""));
    });
    // Where this target can't compile them all together, each is built
    // alone, and one it says it can't compile is left out.
    const whole = !(await built(dir, at(file)));
    const out: string[] = [];
    for (let i = 0; i < cases.length; i += 4) await Promise.all(cases.slice(i, i + 4).map(async ({ text, kind }, j) => {
      let from = at(file);
      if (!whole) {
        const alone = at(`alone-${j}`);
        from = at(`alone-${j}-${file}`);
        mkdirSync(alone, { recursive: true });
        main([i + j]);
        cpSync(dir, alone, { recursive: true });
        const why = await built(alone, from);
        if (why) {
          out.push(`${text}: ${why}`);
          if (!/^ters: main isn't /.test(why)) differ.push(`${name}, ${word(i + j)}, ${how}, ${kind}: ${text}\n  not built: ${why.slice(0, 400)}`);
          return;
        }
      }
      const got = await said([...run, from, "x".repeat(i + j)]);
      if (got !== wanted[i + j]) differ.push(`${name}, ${word(i + j)}, ${how}, ${kind}: ${text}\n  is ${JSON.stringify(wanted[i + j])}\n  gave ${JSON.stringify(got)}`);
    }));
    if (!whole) main(cases.map((_, i) => i));
    assert.ok(/^(given|kept)/.test(name) || out.length <= cases.length / 2, `${name}, ${how}: left out ${out.join("; ")}`);
    if (process.env.WHY) console.error(how, out.join("\n"));
  }
  if (process.env.KEEP) cpSync(top, process.env.KEEP, { recursive: true });
  return differ;
}
