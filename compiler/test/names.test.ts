// Names are presentation (I9015): a program whose every definition, input,
// case and field is called something else is the same program. So generated
// programs (fuzz-programs.ts) and examples are renamed (renamed.ts: to new
// words, to the library's names, to a few names many things share), and what
// they do must not change: the evaluator's answers, compiled JavaScript's,
// WebAssembly's and C's, and the ids their definitions are published under.
// Nor may the order the definitions are written in. A program that prints
// its own cases prints their new names; new words are read back first.
//
// SEED=n renames another generated program; the examples are four a run,
// others each time (SWEEP_AT).
//
// Prior art: metamorphic testing (Chen, Cheung and Yiu, 1998), a change to
// the input whose effect on the output is known; for compilers, Le, Afshari
// and Su, "Compiler validation via equivalence modulo inputs" (PLDI 2014).

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashes } from "../../ters/src/hash.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { baseNames, checkOptions } from "../../ters/src/lang/load.ts";
import type { Id } from "../../ters/src/model.ts";
import { capped } from "../../ters/test/helpers.ts";
import { program } from "./fuzz-programs.ts";
import { INPUTS, compare, type Program } from "./fuzz-compare.ts";
import { MADE, WAYS, renamed } from "./renamed.ts";
import { programs, runAll } from "./branches-programs.ts";

const SEED = Number(process.env.SEED ?? 1), AT = Number(process.env.SWEEP_AT) || 0;

test("a generated program renamed, or written in another order, says the same on every engine and publishes the same", async () => {
  const p = program(SEED, 6, INPUTS.map(([, , xs]) => xs)), library = baseNames({});
  const own = Object.keys(p.names).filter((id) => library[id] === undefined);
  const published = (q: Program) => { const h = hashes(q.code, q.own); return p.own.map((d) => h.get(d)); };
  // Each engine against the evaluator, and the evaluator's own answers.
  const said = async (q: Program, how: string) => {
    assert.deepEqual(q.info.errors.map((e) => e.message), [], how);
    assert.deepEqual(published(q), published(p), `${how}: the ids it publishes`);
    const { differ, want } = await compare(q, SEED, undefined, 0);
    assert.deepEqual(differ.map((d) => d.text), [], how);
    return want;
  };
  const want = await said(p, "as written");
  for (const way of WAYS) {
    const { names, back } = renamed(p.names, own, way, SEED);
    const got = await said({ ...p, names, info: infer(p.code, names, undefined, checkOptions) }, way);
    // Under the other two a name read back could be several things'.
    if (way === "fresh") assert.deepEqual(got.map((xs) => xs.map((v) => (typeof v === "string" ? back(v) : v))), want, way);
  }
  const mine = new Set<Id>(p.own), code = { ...p.code, defs: [...p.code.defs.filter((d) => !mine.has(d)), ...p.code.defs.filter((d) => mine.has(d)).reverse()] };
  assert.deepEqual(await said({ ...p, code, info: infer(code, p.names, undefined, checkOptions) }, "reversed"), want, "reversed");
});

// The compiler makes some functions once and finds them again by name
// (scalar.ts helperAt): a program's own called the same was taken for one,
// and `together` ran it in place of its queue (I9061).
test("a program's functions named as the compiler's own still run in together and race", () => {
  // The last is simulated's.
  const simulated = programs.find(([, , defs]) => defs?.[0]?.[2].startsWith("simulated("))!;
  // What the others print is the same whichever timer is ready first, as
  // it isn't what is asked here: every branch waits, and is gone on with.
  const waits: (typeof programs)[number] = ["[[3, 1], [4, 2]]\n", "print(show(together([() => together([() => slow(3.0), () => slow(1.0)]), () => together([() => slow(4.0), () => slow(2.0)])])))"];
  for (const name of MADE) runAll([name === "sim world" ? simulated : waits], (names) => Object.fromEntries(Object.entries(names).map(([id, n]) => [id, n === "main" ? n : name])));
});

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts"), examples = join(import.meta.dirname, "../../ters/examples");
// Those that need nothing on their command line.
const plain = readdirSync(examples, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
  .filter((n) => ["names.default.json", "names.short.json"].some((f) => existsSync(join(examples, n, f))));

test("examples renamed run and compile as they did", () => {
  const dir = mkdtempSync(join(tmpdir(), "renamed-"));
  const run = (args: string[]) => { const r = spawnSync(process.execPath, args, { cwd: dir, input: "", encoding: "utf8", timeout: 60000, maxBuffer: 2 ** 28 }); return r.error || r.signal ? null : { out: r.stdout, code: r.status, err: r.stderr }; };
  // EXAMPLES=a,b runs just those.
  (process.env.EXAMPLES?.split(",") ?? capped(plain, 4)).forEach((name, i) => {
    const way = WAYS[(AT + i) % WAYS.length], at = join(dir, name);
    cpSync(join(examples, name), at, { recursive: true });
    const file = join(at, ["names.default.json", "names.short.json"].find((f) => existsSync(join(at, f)))!);
    const names = JSON.parse(readFileSync(file, "utf8")) as Record<Id, string>;
    const was = run([lab, "run", join(examples, name)]);
    writeFileSync(file, JSON.stringify(renamed(names, Object.keys(names), way, AT + 1).names));
    const now = run([lab, "run", at]);
    if (!was || !now) return;
    // What it prints may hold its own names; that it runs may not depend on them.
    assert.equal(now.code, was.code, `${name}, ${way}: ${now.err}`);
    if (now.code !== 0 || now.out.startsWith("<!doctype html>")) return;
    const mjs = join(dir, `${name}.mjs`), made = run([lab, "compile", at, "-o", mjs]);
    assert.equal(made?.code, 0, `${name}, ${way}, compiling: ${made?.err}`);
    const compiled = run([mjs]);
    if (compiled) assert.deepEqual(compiled, now, `${name}, ${way}, compiled`);
  });
});
