// The programs in test/assumed/, each aimed at one thing the compiler takes
// for granted (docs/design/targets/ASSUMED-FACTS.md lists them): compiled
// JavaScript, C and WebAssembly must say what the evaluator says. Each was
// kept because it notices a fault planted in that fact, or asks for a case
// at its edge.
//
// A program's file holds `# ` comments, types (`type T = case(…) | …`) and
// functions (`name(inputs) = text`, going on over indented lines), and
// definitions with no inputs (`name = text`). A
// comment's `(decision: tree of List)` holds that representation of List.
// No constant may be worked out while building, so numbers come from the
// length of the arguments, which are absent, but for stops.txt.
//
// assumed-programs.test.ts runs every other one, from the first, and
// assumed-programs-2.test.ts the rest, each under the time a test file may
// take.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";
import { freed, raced, skip } from "./c-harness.ts";

const ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), at = join(import.meta.dirname, "assumed"), node = process.execPath;
// On four threads (threads*.txt), however few cores there are.
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1", TERS_WORKERS: "3" };

function write(file: string, dir: string): void {
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const types: { name: string; cases: string[] }[] = [], defs: { name: string; params?: string[]; text: string }[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (line.startsWith("#") || !line.trim()) continue;
    const t = /^type (\w[\w ]*?) = (.*)$/.exec(line), d = /^([\w ]+?)\(([^)]*)\) = (.*)$/.exec(line), v = /^(\w[\w ]*) = (.*)$/.exec(line);
    if (t) types.push({ name: t[1], cases: t[2].split(" | ") });
    else if (d) defs.push({ name: d[1], params: d[2].split(",").map((s) => s.trim()).filter(Boolean), text: d[3] });
    else if (v) defs.push({ name: v[1], text: v[2] });
    else defs[defs.length - 1].text += "\n" + line.replace(/^ {2}/, "");
  }
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, `${JSON.stringify(args)}: ${r.text}`); };
  ask("open", { path: dir });
  for (const { name, cases: [first, ...more] } of types) { ask("define", { name, kind: "type", first }); for (const c of more) ask("add_case", { at: name, case: c }); }
  for (const { name, params } of defs) ask("define", params ? { name, kind: "function", params } : { name, kind: "value" });
  for (const { name, text } of defs) ask("replace", { at: name, find: "□", text });
}

// What a program prints, and `[stopped]` where it stopped; one that a signal
// ended (a crash) says which.
const said = (cmd: string, args: string[]) => new Promise<{ out: string; err: string; ok: boolean }>((done) => {
  const p = spawn(cmd, args, { env, timeout: 120_000 });
  let out = "", err = "";
  p.stdout.setEncoding("utf8").on("data", (s) => { out += s; });
  p.stderr.setEncoding("utf8").on("data", (s) => { err += s; });
  p.on("close", (code, signal) => done({ out: out.trimEnd() + (code === 0 ? "" : code === 1 ? "[stopped]" : `[ended: ${code ?? signal}]`), err: err.slice(-600), ok: code === 0 }));
});

// Every other program, from the first (half 0) or the second (half 1).
export function runHalf(half: 0 | 1): void {
  for (const f of readdirSync(at).filter((x) => x.endsWith(".txt")).sort().filter((_, i) => i % 2 === half)) {
    const name = basename(f, ".txt"), file = join(at, f), head = readFileSync(file, "utf8");
    test(`${name}: ${/^# ([^:.]*)/.exec(head)![1]}`, { skip }, async () => {
      const top = mkdtempSync(join(tmpdir(), `assumed-${name}-`)), dir = join(top, "prog"), out = (x: string) => join(top, x), host = out("run.mjs");
      write(file, dir);
      const held = /\(decision: ([^)]*)\)/.exec(head.replace(/\n# /g, " "))?.[1];
      if (held) {
        const r = await said(node, [ters, "decisions", dir]), d = out("prog.decisions"), was = readFileSync(d, "utf8");
        const now = was.replace(/^(std\.list representation: .*?)as (?:[^;\n]*? of List|List as written)/m, `held $1as ${held}`);
        assert.ok(r.ok && now.includes(`as ${held}`) && now.includes("held std.list"), `no ${held} in:\n${was}`);
        writeFileSync(d, now);
      }
      writeFileSync(host, `import { readFileSync } from "node:fs"; import { WASI } from "node:wasi"; ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p", ...process.argv.slice(3)], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(await WebAssembly.compile(readFileSync(process.argv[2])), wasiImports(w)));
`);
      // stops.txt has a case for each number of letters it is given.
      const inputs = name === "stops" ? Array.from({ length: 11 }, (_, i) => (i ? ["x".repeat(i)] : [])) : [[]];
      const each = async (cmd: string, args: string[]) => { const all: string[] = []; for (const i of inputs) all.push((await said(cmd, [...args, ...i])).out); return all.join("\n"); };
      const targets: [string, string, string[]][] = [["compile", "o.mjs", [node]], ["native", "exe", []], ["wasi", "o.wasm", [node, "--no-warnings", host]]];
      const [want, ...got] = await Promise.all([each(node, [ters, "run", "--evaluator", dir]), ...targets.map(async ([how, o, run]) => {
        const b = await said(node, [ters, how, dir, "-o", out(o)]);
        assert.ok(b.ok, `${how}: ${b.err}`);
        const [cmd, ...args] = [...run, out(o)];
        return each(cmd, args);
      })]);
      if (name !== "stops") assert.ok(!want.includes("[stopped]") && want.length > 20, `the evaluator: ${want}`);
      targets.forEach(([how], i) => assert.equal(got[i], want, how));
      if (name.startsWith("threads")) assert.deepEqual(raced(readFileSync(out("exe.c"), "utf8")) ?? [], []);
      if (name === "threads-handed") {
        const c = readFileSync(out("exe.c"), "utf8"), lent = (f: string) => c.includes(` lab_${f}_b(`);
        assert.deepEqual(freed(c) ?? { said: "", live: 0 }, { said: "", live: 0 });
        // Handed the pair, each of these may change what it takes out in place; one that only reads is lent it.
        assert.deepEqual(["left_over", "bids_of", "slots_of", "deep", "one", "count_of"].filter(lent), ["count_of"]);
      }
      rmSync(top, { recursive: true, force: true });
    });
  }
}
