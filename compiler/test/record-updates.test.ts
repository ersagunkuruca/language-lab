// Records with Maps in them, updated in place where nobody else holds what
// is changed (OB1: record-updates.ts, and holders.ts's fields lent). An
// update in place of a Map somebody still holds is a silent wrong answer,
// so random programs pass a record along from change to change, and now and
// then read a field of an older version after the change, or go on from
// one: each compiled target has to say what the evaluator says.
// A longer run: SEED=<n> ROUNDS=<programs> node --test test/record-updates.test.ts

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";
import { skip } from "./c-harness.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const TYPES: [string, string, string[]][] = [
  ["Side", "left", ["right", "middle"]],
  // a and b are looked up only (hash tables), o and p kept in order (trees).
  ["Shelf", "shelf(a: Map Int Int, b: Map Int Int, o: Map (Int, Int) Int, p: Map (Int, Int) Int, n: Int, at: Side, log: Text)", []],
];
const FIXED: [string, string[], string][] = [
  ["next side", ["k"], "match k\n  left → right\n  right → middle\n  middle → left"],
  ["part", ["s", "k"], "match k\n  left → s.a\n  right → s.b\n  middle → s.a"],
  ["with part", ["s", "k", "m"], "match k\n  left → shelf(m, s.b, s.o, s.p, s.n, s.at, s.log)\n  right → shelf(s.a, m, s.o, s.p, s.n, s.at, s.log)\n  middle → shelf(m, s.b, s.o, s.p, s.n + 1, s.at, s.log)"],
  // The same shape with its inputs the other way round, and by a Bool.
  ["row", ["o", "s"], "if o then s.o else s.p"],
  ["with row", ["m", "o", "s"], "if o then shelf(s.a, s.b, m, s.p, s.n, s.at, s.log) else shelf(s.a, s.b, s.o, m, s.n, s.at, s.log)"],
  ["with b", ["s", "m"], "shelf(s.a, m, s.o, s.p, s.n, s.at, s.log)"],
  ["with o", ["s", "m"], "shelf(s.a, s.b, m, s.p, s.n, s.at, s.log)"],
  ["told", ["s", "k"], "shelf(s.a, s.b, s.o, s.p, s.n + 1, k, s.log)"],
  // Each side, one for the other.
  ["swapped", ["s"], "shelf(s.b, s.a, s.p, s.o, s.n, next side(s.at), s.log)"],
  ["noted", ["s", "text"], "shelf(s.a, s.b, s.o, s.p, s.n, s.at, s.log ++ text ++ \";\")"],
  // (With no function capturing the Map, so it is only read.)
  ["at key", ["m", "i"], "show(first(value at(m, i), else 0 - 1)) ++ \",\""],
  ["seen", ["m"], "at key(m, 0) ++ at key(m, 1) ++ at key(m, 2) ++ at key(m, 3) ++ at key(m, 4) ++ at key(m, 5)"],
  ["in order", ["m", "i"], "show(first(value at(m, tuple(i, 1)), else 0 - 1)) ++ \",\""],
  ["lined", ["m"], "k = first(smallest key(m), else tuple(0 - 1, 0 - 1)); show(map size(m)) ++ \":\" ++ show(k.first) ++ \"/\" ++ show(k.second) ++ \":\" ++ in order(m, 0) ++ in order(m, 1) ++ in order(m, 2) ++ in order(m, 3)"],
  ["said", ["s"], "seen(s.a) ++ \" \" ++ seen(s.b) ++ \" \" ++ lined(s.o) ++ \" \" ++ lined(s.p) ++ \" \" ++ show(s.n) ++ \" \" ++ s.log"],
];

// Mulberry32.
const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const FUNCS = 5;
function program(seed: number): [string, string[], string][] {
  const r = random(seed), pick = <T>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
  // How often a change starts from an older version or puts one side's Map
  // on another too, and an older one is read after:
  // never in half of the programs, where every Map has one holder, but for
  // one side kept across one change and read after it in every other one:
  // where much is shared, a wrong "nobody else holds it" can't show.
  const older = [0, 0.04, 0, 0.12][seed % 4];
  const keptIn = seed % 4 === 2 ? Math.floor(r() * FUNCS) : -1;
  const out: [string, string[], string][] = [];
  for (let f = 0; f < FUNCS; f++) {
    const vars = ["s"], last = () => vars[vars.length - 1], any = () => (r() < older ? pick(vars) : last());
    const side = (s: string): string => pick(["k", "k", "e", `${s}.at`, "left", "right", "middle"]);
    const int = (s: string): string => pick(["i", "i", "v", "0", "3", "remainder(i + v, 6)", `first(value at(part(${s}, ${side(s)}), i), else 2)`, `first(value at(${s}.b, v), else 1)`, `${s}.n`]);
    // Beside a second change in the same expression: one side read after
    // the other is changed keeps the one before.
    const num = (s: string): string => (older ? int(s) : pick(["i", "v", "0", "3", "remainder(i + v, 6)", `${s}.n`]));
    const row = (s: string): string => pick(["o", "o", "q"]);
    // A change of version s.
    const change = (s: string): string => {
      const k = side(s), k2 = r() < older * 2 ? side(s) : k, o = row(s), o2 = r() < older * 2 ? row(s) : o, from = r() < older ? pick(vars) : s;
      // (b changed twice from the same version, one lost, is shared too.)
      const other = older ? k : pick(["left", "middle"]);
      switch (Math.floor(r() * 12)) {
        case 0: case 1: case 2: return `with part(${s}, ${k}, put(part(${from}, ${k2}), ${int(s)}, ${int(s)}))`;
        case 3: return `with part(${s}, ${k}, remove key(part(${from}, ${k2}), ${int(s)}))`;
        case 4: return `with row(put(row(${o2}, ${from}), tuple(${int(s)}, 1), ${int(s)}), ${o}, ${s})`;
        case 5: return `with row(remove key(row(${o2}, ${from}), tuple(${int(s)}, 1)), ${o}, ${s})`;
        case 6: case 7: return `with b(with part(${s}, ${other}, put(part(${s}, ${other}), ${num(s)}, ${num(s)})), ${pick(["put", "put", "remove key"]) === "put" ? `put(${from}.b, ${num(s)}, ${num(s)})` : `remove key(${from}.b, ${num(s)})`})`;
        case 8: return `with o(${older ? `with row(put(row(${o}, ${s}), tuple(${num(s)}, 1), ${num(s)}), ${o}, ${s})` : `with part(${s}, ${k}, put(part(${s}, ${k}), ${num(s)}, ${num(s)}))`}, remove key(${from}.o, tuple(${num(s)}, 1)))`;
        case 9: return pick([`told(${s}, ${side(s)})`, `swapped(${s})`]);
        case 10: return `(if ${row(s)} then ${change(s)} else ${r() < 0.5 ? s : change(s)})`;
        default: return f ? `f${Math.floor(r() * f)}(${s}, ${side(s)}, ${row(s)}, ${int(s)}, ${int(s)})` : `with b(${s}, put(${from}.b, ${int(s)}, 7))`;
      }
    };
    const lets: string[] = [];
    for (let j = 0, n = 2 + Math.floor(r() * 4); j < n; j++) {
      const was = any(), old = pick(vars), next = change(was);
      if (f === keptIn && j === 0) {
        const k = pick(["k", "e", `${was}.at`]);
        lets.push(`kept = part(${was}, ${k})`, `w0 = noted(with part(${was}, ${k}, ${pick(["put", "remove key"]) === "put" ? `put(part(${was}, ${k}), i, v)` : `remove key(part(${was}, ${k}), i)`}), seen(kept))`);
      } else lets.push(`w${j} = ${r() < older * 2 ? `noted(${next}, ${pick([`seen(${old}.a)`, `seen(${old}.b)`, `seen(part(${old}, ${side(old)}))`, `lined(${old}.o)`, `lined(${old}.p)`])})` : next}`);
      vars.push(`w${j}`);
    }
    out.push([`f${f}`, ["s", "k", "o", "i", "v"], `e = next side(k); q = i < v; ${lets.join("; ")}; ${last()}`]);
  }
  return out;
}

const SEED = Number(process.env.SEED ?? 1), ROUNDS = Number(process.env.ROUNDS ?? 3);
test("records with Maps, older versions read after a change: every target says what the evaluator says", { skip }, () => {
  for (let seed = SEED; seed < SEED + ROUNDS; seed++) {
    const at = mkdtempSync(join(tmpdir(), "record-updates-")), dir = join(at, "shelves");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, `seed ${seed}, ${JSON.stringify(args)}: ${r.text}`); };
    ask("open", { path: dir });
    for (const [name, first, cases] of TYPES) { ask("define", { name, kind: "type", first }); for (const c of cases) ask("add_case", { at: name, case: c }); }
    const defs = [...FIXED, ...program(seed)];
    // One record goes from round to round, what it holds said each time.
    defs.push(["took", ["s", "k", "o", "i", "v", "which"], Array.from({ length: FUNCS - 1 }, (_, f) => `if which = ${f} then f${f}(s, k, o, i, v) else `).join("") + `f${FUNCS - 1}(s, k, o, i, v)`]);
    defs.push(["rounds", ["s", "k", "o", "i", "v", "n", "text"], `line = text ++ said(s) ++ "\\n"; if n = 0 then line else rounds(took(s, k, o, i, v, remainder(n, ${FUNCS})), next side(k), n < 9, remainder(i * 5 + n, 6), remainder(v * 3 + i + 1, 7), n - 1, line)`]);
    // (To read, where one fails.)
    writeFileSync(join(at, "source.txt"), defs.map(([name, params, text]) => `${name}(${params.join(", ")}) = ${text}`).join("\n"));
    for (const [name, params] of defs) ask("define", { name, kind: "function", params });
    for (const [name, , text] of defs) ask("replace", { at: name, find: "□", text });
    ask("define", { name: "main", kind: "function", params: ["arguments"] });
    ask("replace", { at: "main", find: "□", text: `print(rounds(shelf(empty map, empty map, empty map, empty map, length(join all(arguments, "")), left, ""), left, 1 = 1, 1, 2, 40, ""))` });
    const run = (command: string, args: string[]) => { const r = spawnSync(command, args, { encoding: "utf8", cwd: at }); assert.equal(r.status, 0, `seed ${seed} in ${dir}: ${command} ${args.join(" ")}\n${r.stderr}`); return r.stdout.trim(); };
    const ters = (...args: string[]) => run(process.execPath, [lab, ...args]);
    const want = ters("run", "--evaluator", dir);
    assert.ok(want.split("\n").length > 40 - 1, want);
    ters("compile", dir, "-o", join(at, "p.mjs")); ters("native", dir, "-o", join(at, "p")); ters("wasi", dir, "-o", join(at, "p.wasm"));
    writeFileSync(join(at, "run.mjs"), `import { readFileSync } from "node:fs"; import { WASI } from "node:wasi"; ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
w.start(new WebAssembly.Instance(await WebAssembly.compile(readFileSync(process.argv[2])), wasiImports(w)));`);
    const said = { JavaScript: run(process.execPath, [join(at, "p.mjs")]), native: run(join(at, "p"), []), WebAssembly: run(process.execPath, ["--no-warnings", join(at, "run.mjs"), join(at, "p.wasm")]) };
    for (const [target, got] of Object.entries(said)) assert.equal(got, want, `seed ${seed} in ${dir}: ${target}`);
  }
});
