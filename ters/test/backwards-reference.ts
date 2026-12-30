// Random questions asked backwards (backwards-questions.ts), of this tree
// and of an older one: an answer breaks a law, or the older search found an
// answer this one doesn't, ended where this one doesn't, or left out a claim
// this one makes. The laws alone miss a rule gone from relate.ts, as an
// answer left open is no wrong one (I4004).
//
//   node ters/test/backwards-reference.ts [--ref commit] [--seed n] [--minutes n] [--from n]
//
// Tonight's seed is the days since 1970, as the other random runs'. A search
// that gives fewer answers on purpose is in DONE.md, and the next night
// compares with it. Sixty questions a process, as each program made is kept.
//
// Influence: compiler/test/fuzz-reference.ts, which says whose idea it is.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { askAll, MOST_STEPS, question, worse } from "./backwards-questions.ts";

const EACH = 60, BATCH = 20;
type Says = ReturnType<typeof askAll>;
const argv = process.argv.slice(2);
const option = (name: string) => { const i = argv.indexOf(`--${name}`); return i < 0 ? undefined : argv[i + 1]; };
const seed = Number(option("seed") ?? Math.floor(Date.now() / 86_400_000));

if (option("ask") !== undefined) {
  // A process of its own: questions from --ask on, with --most steps, as JSON.
  const from = Number(option("ask")), only = process.env.ONLY ? new Set<string>(JSON.parse(process.env.ONLY)) : undefined;
  const all: Says = { asked: [], wrong: [] };
  for (let i = from; i < from + EACH; i += BATCH) {
    const r = askAll(Array.from({ length: BATCH }, (_, j) => question(seed, i + j)), Number(option("most") ?? MOST_STEPS), only);
    all.asked.push(...r.asked);
    all.wrong.push(...r.wrong);
  }
  console.log(JSON.stringify(all));
} else {
  const top = resolve(import.meta.dirname, "../.."), ref = option("ref"), minutes = Number(option("minutes") ?? 10);
  const say = (line: string) => { console.log(line); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`); };
  if (argv.includes("--ref") && !ref) { say("--ref names no commit (a shallow clone has none a day old)"); process.exit(1); }
  const ask = (tree: string, from: number, most = MOST_STEPS, only?: string[]): Says | string => {
    const r = spawnSync(process.execPath, ["ters/test/backwards-reference.ts", "--seed", String(seed), "--ask", String(from), "--most", String(most)],
      { cwd: tree, encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, ...(only ? { ONLY: JSON.stringify(only) } : {}) } });
    try { return JSON.parse(r.stdout) as Says; } catch { return (r.stderr || "").split("\n").find((l) => /Error/.test(l)) ?? `exit ${r.status}`; }
  };
  const copy = ref ? mkdtempSync(join(tmpdir(), "backwards-reference-")) : "";
  const start = Date.now(), found: string[] = [];
  let first = -1; // where the first sixty with something wrong start
  let from = Number(option("from") ?? 0), asked = 0, ended = 0, compared = 0;
  try {
    if (ref) {
      execFileSync("git", ["worktree", "add", "-q", "--detach", copy, ref], { cwd: top, stdio: "ignore" });
      if (existsSync(join(top, "ters/node_modules"))) symlinkSync(join(top, "ters/node_modules"), join(copy, "ters/node_modules"), "dir");
      for (const f of ["backwards-questions.ts", "backwards-reference.ts"]) copyFileSync(join(import.meta.dirname, f), join(copy, "ters/test", f));
    }
    do {
      const now = ask(top, from);
      if (typeof now === "string") { found.push(`questions ${from} to ${from + EACH - 1} didn't run: ${now}`); first = first < 0 ? from : first; break; }
      asked += now.asked.length;
      ended += now.asked.filter((a) => a.ended).length;
      found.push(...now.wrong);
      const then = ref ? ask(copy, from) : undefined;
      if (typeof then === "string") say(`questions ${from} to ${from + EACH - 1} don't run at ${ref}: ${then}`);
      else if (then) {
        compared += then.asked.length;
        // Asked again with more steps, as a search that got a little longer is no worse.
        const maybe = worse(now.asked, then.asked).map((w) => w.what);
        const longer = maybe.length ? ask(top, from, 4 * MOST_STEPS, maybe) : undefined;
        if (typeof longer === "string") found.push(`questions ${from} to ${from + EACH - 1} didn't run with more steps: ${longer}`);
        else if (longer) found.push(...worse(longer.asked, then.asked).map((w) => `${w.what} ${w.how} (it did at ${ref})`));
      }
      if (found.length && first < 0) first = from;
      from += EACH;
    } while (Date.now() - start < minutes * 60_000);
  } finally {
    if (ref) {
      execFileSync("git", ["worktree", "remove", "--force", copy], { cwd: top, stdio: "ignore" });
      rmSync(copy, { recursive: true, force: true });
    }
  }
  say(`Backwards, seed ${seed}: ${asked} questions asked, ${ended} of them to the end${ref ? `, ${compared} compared with ${ref}` : ""}; ${found.length} wrong`);
  for (const f of found.slice(0, 40)) say(`  ${f}`);
  if (found.length) say(`The first again: node ters/test/backwards-reference.ts --seed ${seed} --from ${first} --minutes 0${ref ? ` --ref ${ref}` : ""}`);
  process.exit(found.length ? 1 : 0);
}
