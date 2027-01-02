// The commands of ters (cli/ters.ts says what each does).
import { reachedImplementing } from "../src/lang/reached.ts";
import { showTypeWithUnits } from "../src/lang/unit-types.ts";
import type { Plugin } from "esbuild";
import { gradeMistakes } from "../src/lang/grades.ts";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { idsSeeded, nodesOfKindIn, merge, nodeEntries, nodeIds, nodeValues, parentLookup, withNodes, type Code, type Id } from "../src/model.ts";
import type { Names } from "../src/presentation.ts";
import { fromFile } from "../src/files.ts";
import { conflictMarkersAt, markersMessage, parseSaved, printSaved, ProgramFileError, readJsonFile, readSaved } from "../src/saved.ts";
// A program file that can't be read (git's conflict markers in it, I270)
// is said as the reason, wherever it is read, not as a stack. So is any
// file or address a command was given and can't use (I3043).
const unusable = (e: unknown): string | null => {
  const x = e as { code?: string; path?: string; message?: string; cause?: { message?: string; code?: string } } | null;
  const why = ({ ENOENT: "there's no such file or folder", EISDIR: "it is a folder, and a file is needed", ENOTDIR: "a part of the path is a file, not a folder", EACCES: "it isn't allowed", EPERM: "it isn't allowed", EROFS: "the disk is read-only", ENOSPC: "the disk is full" } as Record<string, string>)[x?.code ?? ""];
  return why && x?.path ? `can't use ${x.path}: ${why}` : null;
};
for (const ev of ["uncaughtException", "unhandledRejection"] as const) process.on(ev, (e: unknown) => {
  if (e instanceof ProgramFileError) { process.stderr.write(`ters: ${e.message}\n`); process.exit(2); }
  const why = unusable(e);
  if (why) { process.stderr.write(`ters: ${why}\n`); process.exit(2); }
  console.error(e);
  process.exit(1);
});
import { cacheChecks, infer, type Info, type Options } from "../src/lang/infer.ts";
// Where a run stopped at a hole, said instead of a stack (I923): a match
// read from text without a case for one of its type's cases has a hole
// there, and `ters run` printed the evaluator's stack.
function holeSaid(code: Code, names: Names, at: Id): string {
  const up = parentLookup(code);
  let def: Id | undefined, arm: Id | undefined;
  for (let x: Id | undefined = at; x !== undefined; x = up(x)) {
    const n = code.nodes[x];
    if (!arm && n?.kind === "arm" && n.body === at) arm = x;
    if (code.defs.includes(x)) { def = x; break; }
  }
  const name = def ? names[def] ?? "a definition" : "main";
  const variant = arm ? (code.nodes[arm] as { variant?: Id }).variant : undefined;
  if (variant && names[variant]) return `the program reached a hole: ${name}'s match has no case for ${names[variant]} yet. Write that case, or an otherwise case for the rest`;
  return `the program reached a hole in ${name}: fill it before running`;
}
import { CheckCache } from "../src/lang/check-cache.ts";
import { decidedStore, groupStore } from "../src/lang/library-store.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { addToStore, followed, lineagesOf, linesOf, pointsAt, previousVersion, publishVersion, sameLines, upgrade, upgradeNames, upgradeOwn, verify, withModulesHeld, type Module } from "../src/lang/modules.ts";
import { base, baseNames, loadProgram, optionsWith, programModules, programStore } from "../src/lang/load.ts";
import { Aborted, equal, mainProblem, pageProblem, runMain, runProgram, showerFor, valueMain, type Value, type World } from "../src/lang/run.ts";
import { Cells } from "../src/lang/cells.ts";
import { evaluatorCall, htmlText } from "../src/lang/html.ts";
import { showType, STRING, type Type } from "../src/lang/types.ts";
import { Lang } from "../src/lang/dsl.ts";
import { HTML_V, S, SHOW_ANY } from "../src/lang/std.ts";
import { FALSE } from "../src/lang/std-ids.ts";
import { PRELUDE_DEFS } from "../src/lang/prelude-ids.ts";
import { choose, representationsIn as declaredIn, type Representation } from "../src/lang/represent.ts";
import { raisedText, withWorkedOutCosts } from "../src/lang/job-cost.ts";
import { allowedOnly, nodeWorld } from "../src/lang/world.ts";
import { readLog, replaying, type LogEntry } from "../src/lang/worldlog.ts";
import { execFileSync } from "node:child_process";
import { appFolder } from "./app.ts";
import { readWav, writeWav } from "./wav.ts";
import { represented as representedOr, type Program } from "./represented.ts";
import { HELD, choiceLines, choicesPath, oldChoicesPath, choicesText, readChoices, staleChoices, heldOf, heldAndPicked, heldPlaces, heldWarnings, type HeldPlaces, NONE_HELD, measuredIn, measuredOf, measuring, nearLines, bakeLines, heldBakes, placeLines, scheduleLines, withinLines, threadLines, storageLines } from "./choices.ts";
import { keepOutput, keepRun, keptOutput, keptRun, outputKey, runKey, type KeptOutput } from "./run-store.ts";
import { keepDecisionsIn, storedRows, type DecidedStore } from "../src/lang/library-reps.ts";
import { audioProblem, BLOCK, playBlocks, playStereoBlocks, RATE, soundStereo } from "../src/lang/audio.ts";
import { bundle } from "../src/io.ts";
import { answersAgain, checkedTests, checksAgain, compiledValue, mainCall, mainDiffers, runMainIn, runTests, savedFrom, testsIn, type Again, type Called, type Failure, type Saved } from "../src/lang/tests.ts";
import { representationLaws } from "../src/lang/rep-laws.ts";
import { embeddingLaws } from "../src/lang/embed-laws.ts";
import { answeredEffects, answerSupports, cHostHas, cHostInput, jsHostHas } from "../src/lang/supports.ts";
import { nativeViews } from "../src/lang/native-views.ts";
import { effectOfOperation, hostCName, hostSkeleton, hostSkeletonC, hostSkeletonJava, ownOperations, type Hosts } from "../src/lang/hosts.ts";
import { evaluatorHash, readKept, resultKeys, writeKept } from "./checks.ts";
import { append, logFile, readLog as readLineageLog, readLogFile, signingKey } from "./logs.ts";
// The compilers, and what imports them, read only for a command that
// compiles: `ters check` and the module commands start without them
// (I193: Node reading the compiler's sources was a third of a check).
// A check of a program with its choices beside it lowers it too, for the
// placements' entries (L280a, L280h).
const checksChoices = process.argv[2] === "check" && !!process.argv[3] && (existsSync(choicesPath(process.argv[3])) || existsSync(oldChoicesPath(process.argv[3])));
const compiles = checksChoices || !["check", "hosts", "publish", "broken", "fetch", "diff", "merge", "git-diff", "git-setup"].includes(process.argv[2] ?? "");
const { pageDocument } = compiles ? await import("../src/lang/page.ts") : ({} as typeof import("../src/lang/page.ts"));
const { CFLAGS, emitC } = compiles ? await import("../../compiler/src/c.ts") : ({} as typeof import("../../compiler/src/c.ts"));
const { emitWasm } = compiles ? await import("../../compiler/src/wasm.ts") : ({} as typeof import("../../compiler/src/wasm.ts"));
const { mapsInPlaceCounted, ownedArrays } = compiles ? await import("../../compiler/src/owned-arrays.ts") : ({} as typeof import("../../compiler/src/owned-arrays.ts"));
const { consLoops } = compiles ? await import("../../compiler/src/cons-loops.ts") : ({} as typeof import("../../compiler/src/cons-loops.ts"));
const { arrayOffsets } = compiles ? await import("../../compiler/src/array-offsets.ts") : ({} as typeof import("../../compiler/src/array-offsets.ts"));
const { keptItems } = compiles ? await import("../../compiler/src/kept-items.ts") : ({} as typeof import("../../compiler/src/kept-items.ts"));
const { deepLoops } = compiles ? await import("../../compiler/src/deep-loops.ts") : ({} as typeof import("../../compiler/src/deep-loops.ts"));
const { ownedTables } = compiles ? await import("../../compiler/src/owned-tables.ts") : ({} as typeof import("../../compiler/src/owned-tables.ts"));
const { itemReads } = compiles ? await import("../../compiler/src/item-reads.ts") : ({} as typeof import("../../compiler/src/item-reads.ts"));
const { intArgs } = compiles ? await import("../../compiler/src/int-args.ts") : ({} as typeof import("../../compiler/src/int-args.ts"));
const { i31Ranges } = compiles ? await import("../../compiler/src/int-ranges.ts") : ({} as typeof import("../../compiler/src/int-ranges.ts"));
const { columns } = compiles ? await import("../../compiler/src/columns.ts") : ({} as typeof import("../../compiler/src/columns.ts"));
const { countedPositions } = compiles ? await import("../../compiler/src/positions.ts") : ({} as typeof import("../../compiler/src/positions.ts"));
const { inlineCalls } = compiles ? await import("../../compiler/src/inline-small.ts") : ({} as typeof import("../../compiler/src/inline-small.ts"));
const { ownPushes, ownedPerValue, sharedHolders } = compiles ? await import("../../compiler/src/holders.ts") : ({} as typeof import("../../compiler/src/holders.ts"));
const { chosenParts } = compiles ? await import("../../compiler/src/chosen-parts.ts") : ({} as typeof import("../../compiler/src/chosen-parts.ts"));
const { callParts } = compiles ? await import("../../compiler/src/call-parts.ts") : ({} as typeof import("../../compiler/src/call-parts.ts"));
const { loopRecords } = compiles ? await import("../../compiler/src/loop-records.ts") : ({} as typeof import("../../compiler/src/loop-records.ts"));
const { closureParts } = compiles ? await import("../../compiler/src/closure-parts.ts") : ({} as typeof import("../../compiler/src/closure-parts.ts"));
const { loopPuts } = compiles ? await import("../../compiler/src/loop-puts.ts") : ({} as typeof import("../../compiler/src/loop-puts.ts"));
const { narrowLoops } = compiles ? await import("../../compiler/src/narrow-loops.ts") : ({} as typeof import("../../compiler/src/narrow-loops.ts"));
const { lateChecks } = compiles ? await import("../../compiler/src/late-checks.ts") : ({} as typeof import("../../compiler/src/late-checks.ts"));
const { checkedOnce } = compiles ? await import("../../compiler/src/checked-once.ts") : ({} as typeof import("../../compiler/src/checked-once.ts"));
const { untaggedLoops, untaggedFunctions } = compiles ? await import("../../compiler/src/untagged-ints.ts") : ({} as typeof import("../../compiler/src/untagged-ints.ts"));
const { earlyAnd } = compiles ? await import("../../compiler/src/early-and.ts") : ({} as typeof import("../../compiler/src/early-and.ts"));
const { roundTrips } = compiles ? await import("../../compiler/src/round-trips.ts") : ({} as typeof import("../../compiler/src/round-trips.ts"));
const { copiedArrays, writtenArrays } = compiles ? await import("../../compiler/src/written-arrays.ts") : ({} as typeof import("../../compiler/src/written-arrays.ts"));
const { answering } = compiles ? await import("../../compiler/src/answering.ts") : ({} as typeof import("../../compiler/src/answering.ts"));
const { rangeChoices, rangeArrays } = compiles ? await import("../../compiler/src/range-choices.ts") : ({} as typeof import("../../compiler/src/range-choices.ts"));
const { parallelColumnMaps } = compiles ? await import("../../compiler/src/par-columns.ts") : ({} as typeof import("../../compiler/src/par-columns.ts"));
const { intoAsSets, ownedRecords } = compiles ? await import("../../compiler/src/owned-records.ts") : ({} as typeof import("../../compiler/src/owned-records.ts"));
const { lowerScalar } = compiles ? await import("../../compiler/src/scalar.ts") : ({} as typeof import("../../compiler/src/scalar.ts"));
const { Aborted: CoreAborted, FAIL, Unsupported, codeLines, coreCall, coreMap, coreModule, hostOpsOf, loadCoreJs, lowerCore, plainValue, printedMain, runCoreMain, runPrintedMain } = compiles ? await import("../../compiler/src/core-js.ts") : ({} as typeof import("../../compiler/src/core-js.ts"));
const { withInverses } = compiles ? await import("../../compiler/src/inverses.ts") : ({} as typeof import("../../compiler/src/inverses.ts"));
const { hoistInvariants } = compiles ? await import("../../compiler/src/hoist.ts") : ({} as typeof import("../../compiler/src/hoist.ts"));
const { withOperationLambdas } = compiles ? await import("../../compiler/src/operation-values.ts") : ({} as typeof import("../../compiler/src/operation-values.ts"));
const { withEvidence } = compiles ? await import("../../compiler/src/evidence.ts") : ({} as typeof import("../../compiler/src/evidence.ts"));
const { withSearches } = compiles ? await import("../../compiler/src/searches.ts") : ({} as typeof import("../../compiler/src/searches.ts"));
const { withCharacterMaps } = compiles ? await import("../../compiler/src/character-maps.ts") : ({} as typeof import("../../compiler/src/character-maps.ts"));
const { recordings, webCorePage, folderFiles } = compiles ? await import("./web.ts") : ({} as typeof import("./web.ts"));
const { androidHostsC, nativeAppFolder } = compiles ? await import("./native-app.ts") : ({} as typeof import("./native-app.ts"));
const { iosAppFolder } = compiles ? await import("./ios-app.ts") : ({} as typeof import("./ios-app.ts"));
const { macosAppFolder } = compiles ? await import("./macos-app.ts") : ({} as typeof import("./macos-app.ts"));
const { windowsAppFolder } = compiles ? await import("./windows-app.ts") : ({} as typeof import("./windows-app.ts"));
import { nativePageReport } from "./native-check.ts";
const { soundOf, stereoSoundOf } = compiles ? await import("./sound.ts") : ({} as typeof import("./sound.ts"));

const USAGE = `ters: the command line for Ters, the language
usage:
  ters run <program> [arguments…]        run main, compiled through the core IR, or with the evaluator when it
                                        doesn't compile (a page prints as static HTML)
    [--evaluator]                       with the evaluator always
    [--replay log.json]                 answering from a run's log of the world's answers, such as a compiled
                                        program writes when TERS_LOG=log.json is set
  ters compile <program> [-o out.mjs]    compile to a JavaScript module that runs main, through the core IR,
                                        as WebAssembly and C are
  ters native <program> [-o out]         compile to a native program through C, with $CC (default cc)
  ters allocations <program> [args…]     run it once as ters native compiles it, on one thread, and print (on standard
                                        error) where it made cells and copied arrays, how often, and why
    [--all]                             every place, not only those with 1% or more
  ters wasi <program> [-o out.wasm]      compile to a WASI command: WebAssembly with GC (wasmtime, Node's WASI)
  ters check <program>                   type-check, and list the definitions and their types; with <program>.decisions
                                        beside it, its entries the compiler would now pick otherwise (stale) or adds (new)
  ters decisions <program> [--main name] write the compiler's decisions for main to <program>.decisions (L280a)
                                        (an entry with "held" before it is kept, and every compile stores
                                        its type so, where that keeps the meaning: L280c)
    [--measure args…]                   main run with args first, its types' jobs counted (L280d); a page
    [--measure --frames n]              given n frames of a clock at 60 a second (default 120), or with
                                        --replay the events its log holds
  ters choices <program>                 decisions' old name, kept for scripts that call it
  ters qasm <program> --main f [--bits n] [--unroll n] [-o out.qasm]
                                        f as a reversible circuit in OpenQASM 3: X, CNOT and Toffoli gates,
                                        its Ints n bits wide (default 8), scratch qubits uncomputed and reused;
                                        a loop on an input unrolled n deep, a qubit "deeper" set past that
  ters hosts <program> [--c|--android]   print a hosts/js.js answering the program's own effects, to start from;
                                        with --c a hosts/c.c, for ters native (FOREIGN.md); with --android a
                                        hosts/android.java, for ters build-native-app
  ters test <program> [--fresh]          run each definition that performs Check, check each accepted answer in examples.json
    [--compiled]                        and each representation's jobs against its type's through meaning;
                                        an unchanged test's result is kept by hash (.lab/checks.json), --fresh runs it again;
                                        --compiled: each accepted answer again, compiled to JavaScript through the core IR
  ters build-web <program> [-o app.html]  one HTML file running the page main returns, from the core IR
  ters build-app <program> [-o folder]   that page as an app for phones: a PWA in folder/www, and a Capacitor project
  ters build-native-app <program> [-o folder]  that page as a native Android app, no webview: its C and Android's
                                        own views, a Gradle project (gradle assembleDebug builds the APK);
                                        --ios: an iPhone app on UIKit's views instead (sh build.sh on a Mac)
                                        --macos: a Mac app on AppKit's views (sh build.sh on a Mac)
                                        --windows: a Windows app drawn with Direct2D (build.bat, MinGW-w64's gcc)
  ters mcp [program]                     an MCP server over stdio: an LLM views, edits, runs and tests programs
  ters publish <program> <name…> [-o module.json]
                                        publish the named definitions, and the drafts they use, as their next
                                        versions in a module (default <program>.module.json): the old versions
                                        stay, and each keeps its draft's id as its lineage (SHARING.md §1)
  ters broken <module.json> <name> <n> <reason…> [--key file]
                                        mark version n of name broken in the module's log, signed with your key
                                        (default ~/.lab/key.pem, made on first use); ters publish signs each new
                                        version into the same log, and ters upgrade warns and won't move to it (§4)
  ters fetch <program> <url or path>     a module from any host into the program's modules folder, every definition
                                        checked by its hash, and its log beside it by its author's key (§4)
  ters diff <before> <after>             what changed between two versions of a program, by definition and line,
                                        following each node by its id (DIFF.md); given two saved files, a code.json
                                        or a side table, what changed in it by id
  ters diff [program] --from REV [--to REV]
                                        the same against a git revision (to the working tree, or to REV); with no
                                        program, every program folder that changed between them
  ters merge <base> <ours> <theirs> [path]
                                        merge two versions of a program file id by id, into ours; exits 1 with the
                                        conflicts, ours kept (git's merge driver, merge.ters.driver)
  ters conflicts [program]               what a merge of program files left unresolved, from git's index: each
                                        conflict by definition, with ours' and theirs' text
  ters git-setup                         this clone's git shows program files with ters diff (git diff, git show
                                        --ext-diff, git log -p --ext-diff) and merges them id by id (DIFF.md)
  ters git-diff <path> <old> <old-hex> <old-mode> <new> <new-hex> <new-mode>
                                        git's external diff driver for a program file (diff.ters.command, set by
                                        git-setup): ters diff of the two versions, the files beside them included
  ters downgrade <program> <name>        move what the program calls name back to the version before, from its
                                        store (store.json, every version it has used, kept by upgrade and
                                        downgrade, so it runs when a module's file is gone; §4b)
  ters upgrade <program> [--take-names]  move a program onto the newest versions of what it uses from the
                                        modules in its modules folder, where each new pin is at least as
                                        general as the old, and keep it only if its tests still pass (§2);
                                        its names stay its own unless --take-names takes the author's (§5)
    [--follow use=lineage]              each use of a version two lineages share follows the one named, as
                                        the module names it (kept in its store; I9049)
  ters render <program> in.wav [-o out.wav] [--block n] [--compiled]
                                        play the sound main makes over a WAV file, n samples a block (default 128);
                                        without one, --seconds s [--rate r] plays it over s seconds of silence
options:
  --main <name>    the entry point (default: main)
  --as-defined     ignore the program's representations and run the definitions as written
  --allow <list>   ters run answers only these: network, files, environment (its variables),
                   fetch=host (the network for one host);
                   without it a run reaches everything
A program is a file saved by the editor, or a folder like examples/sort.`;


// What the logs beside a program's modules say (L114a): versions marked
// broken, and each lineage's author. A log that doesn't check out is
// refused whole, and said.
function moduleLogs(dir: string, store: Module | null): { broken: Record<Id, string>; authors: Record<Id, string> } {
  const at = join(dir, "modules"), out = { broken: {} as Record<Id, string>, authors: {} as Record<Id, string> };
  if (!existsSync(at)) return out;
  for (const f of readdirSync(at).filter((x) => x.endsWith(".json") && !x.endsWith(".log.json")).sort()) {
    const r = readLineageLog(readLogFile(join(at, f)), store?.authors ?? {});
    if (r.problem) { console.log(`warn   modules/${f}'s log is refused: ${r.problem}`); continue; }
    Object.assign(out.broken, r.broken);
    for (const [l, k] of Object.entries(r.authors)) out.authors[l] ??= k;
  }
  return out;
}

function fail(message: string): never {
  process.stderr.write(`ters: ${message}\n`);
  process.exit(2);
}

// Each definition group's check kept on disk (I193i): a program's
// unchanged definitions aren't checked again by the next command.
if (!process.env.LAB_NO_LIBRARY_STORE) cacheChecks(new CheckCache(4000, groupStore));
// And the chooser's decisions (L280b): the program's representations
// picked again only where it changed but for its literals.
if (!process.env.LAB_NO_LIBRARY_STORE && !process.env.TERS_KEEP_NOTHING) keepDecisionsIn(decidedStore as DecidedStore);

// A program's representations, each job's cost worked out from its
// definition where that is more than it declares (L247).
function representationsIn(code: Code, info: Info, names: Names, defs: Id[]): Representation[] {
  return withWorkedOutCosts(code, info, declaredIn(code, info, names, defs), LIBRARY.reps);
}

// A program's type errors, each by the definition it is in.
function errorLines(p: Program): string[] {
  const up = parentLookup(p.code), defs = new Set(p.code.defs);
  return p.info.errors.map((e) => {
    let d: Id | undefined = e.id;
    while (d !== undefined && !defs.has(d)) d = up(d);
    return `${p.names[e.id] ?? (d && p.names[d]) ?? e.id}: ${e.message}`;
  });
}

function load(path: string): Program {
  if (!existsSync(path)) fail(`no such program: ${path}`);
  if (statSync(path).isDirectory()) {
    const p = loadProgram(path);
    const info = infer(p.code, p.pres.names, undefined, p.options);
    return { title: basename(resolve(path)), code: p.code, own: p.own.defs, names: p.pres.names, info, reps: representationsIn(p.code, info, p.pres.names, p.own.defs), options: p.options };
  }
  // opened on top of the modules, as the editor does
  const r = fromFile(readFileSync(path, "utf8"), () => LIBRARY.code);
  if ("error" in r) fail(`can't open ${path}: ${r.error}`);
  const names = baseNames(r.file.names);
  // The file's own pins too (L173c), as the editor checks it.
  const options = optionsWith(r.file.signatures);
  const info = infer(r.code, names, undefined, options);
  return { title: r.file.title, code: r.code, own: r.file.code.defs, names, info, reps: representationsIn(r.code, info, names, r.file.code.defs), options };
}

// Each definition with an accepted answer as the core IR's JavaScript
// prints it (T7e), called on the evaluator's values, which it takes as
// they are; its first answer, or none.
function compiledAnswers(p: Program, saved: Record<Id, Saved[]>) {
  const defs = p.own.filter((d) => (saved[d] ?? []).some((x) => x.answer !== undefined));
  if (!defs.length) return [];
  let ir: ReturnType<typeof lowerCore>, fns: ((...xs: unknown[]) => unknown)[];
  try { ir = lowerCore(p.code, p.info, p.names, defs); fns = loadCoreJs(ir, { print: () => {}, world: nodeWorld() }); }
  catch (e) { const why = `didn't lower (${(e as Error).message})`; return answersAgain(p.code, p.info, p.names, defs, saved, () => why); }
  return answersAgain(p.code, p.info, p.names, defs, saved, (d) => {
    const why = ir.refused.get(d);
    if (why) return why;
    const i = ir.funcs.findIndex((g) => g.def === d && !g.inner);
    if (i < 0) return "isn't among the compiled functions";
    if (ir.funcs[i].multi) return "gives several answers, which a call from here doesn't take yet";
    return (args): Called => {
      try { return { value: fns[i](...args.map(compiledValue)) as Value }; } catch (e) {
        if (e === FAIL) return { none: true };
        throw e instanceof Error ? e : new Error(String((e as { reason?: unknown }).reason ?? e));
      }
    };
  });
}

// main's accepted answers (T7e16), main compiled to JavaScript through
// the core IR and run in each recorded world, as the evaluator's run is.
function compiledMains(p: Program, saved: Record<Id, Saved[]>): Again[] {
  // A main that is a value prints it, as run.ts runProgram does (T7e15).
  const shown = showerFor(p.code, p.info, p.names);
  const valueOf = (ir: ReturnType<typeof lowerCore>, d: Id, print: (l: string) => void, world: World): number => {
    const fi = ir.funcs.findIndex((g) => g.def === d && !g.inner && !g.budgeted);
    const v = loadCoreJs(ir, { print, names: p.names, world } as never)[fi]();
    print(typeof v === "string" ? v : shown(plainValue(v) as Value, true));
    return 0;
  };
  return p.own.filter((d) => (saved[d] ?? []).some((x) => x.main)).map((d) => {
    const name = p.names[d] ?? d;
    let ir: ReturnType<typeof lowerCore>;
    const { q, root } = valueMain(p.info, d) ? { q: p, root: d } : startOf(p, d);
    try { ir = lowerCore(q.code, q.info, q.names, [root]); } catch (e) { return { def: d, name, cases: 0, failures: [], skipped: `didn't lower (${(e as Error).message})` }; }
    const why = ir.refused.get(root);
    if (why) return { def: d, name, cases: 0, failures: [], skipped: why };
    const failures: Failure[] = [];
    let cases = 0;
    try {
      for (const s of saved[d] ?? []) {
        if (!s.main) continue;
        cases++;
        const m = s.main;
        const got = runMainIn(p.code, p.info, p.names, d, m, {}, (world, print) => (valueMain(p.info, d) ? valueOf(ir, d, print, world) : runCoreMain(ir, q.names[root] ?? name, m.arguments, { print, names: q.names, world } as never)));
        const what = mainDiffers(got, m);
        if (what.length) failures.push({ inputs: [mainCall(m)], what });
      }
    } catch (e) { return { def: d, name, cases, failures, error: (e as Error).message }; }
    return { def: d, name, cases, failures };
  });
}

// Each test of the program's own, as the core IR's JavaScript runs it
// (T7e2): its checked definition (tests.ts checkedTests), called on the
// inputs the evaluator's run uses; the first expect that failed, or none.
function compiledChecks(p: Program, saved: Record<Id, Saved[]>) {
  const tests = testsIn(p.info, p.own);
  if (!tests.length) return [];
  const c = checkedTests(p.code, p.names, tests);
  let ir: ReturnType<typeof lowerCore>, fns: ((...xs: unknown[]) => unknown)[];
  try {
    const info = infer(c.code, c.names, undefined, p.info.options);
    if (info.errors.length) throw new Error(info.errors[0].message);
    ir = lowerCore(c.code, info, c.names, [...c.wrappers.values()]);
    fns = loadCoreJs(ir, { print: () => {}, world: nodeWorld() });
  } catch (e) { const why = `didn't lower (${(e as Error).message})`; return checksAgain(p.code, p.info, p.names, tests, saved, () => why); }
  return checksAgain(p.code, p.info, p.names, tests, saved, (d) => {
    const w = c.wrappers.get(d);
    if (!w) return "isn't a function written in place";
    const why = ir.refused.get(w);
    if (why) return why;
    const i = ir.funcs.findIndex((g) => g.def === w && !g.inner);
    if (i < 0) return "isn't among the compiled functions";
    if (ir.funcs[i].multi) return "searches, and a search's paths aren't taken from here yet";
    return (args): Called => {
      try { return { value: fns[i](...args.map(compiledValue)) as Value }; } catch (e) {
        if (e === FAIL) return { none: true };
        throw e instanceof Error ? e : new Error(String((e as { reason?: unknown }).reason ?? e));
      }
    };
  });
}

function represented(p: Program, main: Id, hostMaps: boolean, tables = false, sound = false, dataKeys = false, threads = false): Program {
  try { return representedOr(p, main, hostMaps, tables, sound, dataKeys, threads); } catch (e) { fail((e as Error).message); }
}

// The program lowered for C and WebAssembly (ters native, ters wasi):
// inverse(f, …) of a named f, as the core IR's JavaScript has it (a
// printer's by its reader written out, C110 s7c), since they can't solve;
// a main that is a value prints it, as ters run does; the host answers an
// effect the program never handles itself, and one it handles is on the
// handler stack (L213c4), as effects' Ask is. In WebAssembly a replace in
// an array nobody else holds, and a record rebuilt from one nobody else
// holds, are written in place (C56), as in compiled JavaScript; C knows
// arrays from its counts. In C a map whose function only computes shares
// its items out on threads (L101, c.ts `par:map`).
// `page`: main gives Html, mounted rather than printed (C199c).
// The ids its passes make drawn the same way each build (model.ts
// idsSeeded), so a place C's threads run (threadLines) is about the same
// node in `ters check`, `ters decisions` and `ters native`, and a held
// one is found again.
function nativeLowered(main: Id, wasm = false, page = false, from: Program = p) {
  return idsSeeded(`native ${main} ${wasm} ${page}`, () => nativeLoweredNow(main, wasm, page, from));
}
function nativeLoweredNow(main: Id, wasm: boolean, page: boolean, from: Program) {
  // Work that is the same for every call of a lambda done once, before it
  // (hoist.ts, C81; here since I3022), in what main reaches.
  const h = process.env.TERS_NO_NATIVE_HOIST ? from : hoistInvariants(from.code, from.info, from.names, new Set(reachedImplementing(from.code, [main], from.info).defs));
  const q00 = withInverses(h.code, h.info, h.names, [main]);
  // An operation with an effect given as a value, the lambda calling it (C235).
  const q01 = withOperationLambdas(q00.code, q00.info, q00.names);
  // A map over a text's characters, a fold over them (C239).
  const q0 = withCharacterMaps(q01.code, q01.info, q01.names);
  const { q: q1, root } = page ? { q: q0, root: main } : startOf(q0, main);
  // C's together, race and simulated on the shared scheduler, not fibers
  // (effects steps 4c2 to 4d).
  const lowerQ = (q: typeof q1) => {
    const handled = new Set(nodesOfKindIn(q.code.nodes, "arm").flatMap((n) => (n.kind === "arm" ? [n.variant] : [])));
    const hosted = new Set(ownOperations(q.code).flatMap((op) => (handled.has(op) ? [] : effectOfOperation(q.code, op) ?? [])));
    return lowerScalar(q.code, q.info, q.names, [root], { data: true, dataKeys: true, releases: true, handlers: true, hosted, threads: !wasm, cells: true, closureArgs: true, baked: true, ...(wasm ? {} : { draws: true as const }) });
  };
  // Handlers whose cases answer in place, passed as values (evidence.ts);
  // where the target then refuses main (simulated's world on WebAssembly,
  // whose finish uses its effect again), the program as written.
  // Searches whose paths act made plain first (searches.ts), so their
  // handlers are passed as values too.
  const q2 = withSearches(q1.code, q1.info, q1.names, [root]);
  let q = withEvidence(q2.code, q2.info, q2.names, [root]);
  let lowered = lowerQ(q);
  if (q.code !== q1.code && !lowered.funcs.some((g) => g.def === root && !g.inner)) {
    q = q1;
    lowered = lowerQ(q1);
  }
  // A map writes into the array it was given (C60 c2): in place where
  // nothing else counts it.
  // An array a function walks by its rests, read by position, with no
  // view made a step (C196 on JavaScript; G3a here).
  if (!process.env.NO_OFFSETS) arrayOffsets(lowered, { ints: true });
  // `keep` over an array's items a loop pushing the kept ones (G1b1).
  if (!process.env.NO_KEPT_ITEMS) keptItems(lowered, { ints: true });
  if (!wasm) {
    mapsInPlaceCounted(lowered);
    // And an array of records whose loops read and write it field by
    // field, so on C, each field in its slot (columns.ts).
    ownedRecords(lowered, q.code, q.info, q.names, root);
    columns(lowered, lowered.funcs.flatMap((g, i) => (g.def === root && !g.inner ? [i] : [])));
    // Functions calling each other last, one loop (I5000): C's compiler
    // makes a last call a jump only where the one called takes no more on
    // the stack than its caller was given, so fannkuch's three kept a frame
    // a round and ran out of stack.
    // (Which of them may have no answer is asked of what they do, I2027.)
    if (!process.env.NO_ANSWERING) answering(lowered);
    if (!process.env.NO_INLINE_CALLS) inlineCalls(lowered, () => false, true);
    // And a small function replacing items of a loop's array, in that loop
    // (I2003).
    if (!process.env.NO_LOOP_PUTS) loopPuts(lowered);
    // And a loop's counting Ints as plain int64s (C207e, untagged-ints.ts).
    untaggedLoops(lowered);
    // And a function only computing on Ints, called (round 13 P4).
    if (!process.env.NO_UNTAGGED_FNS) untaggedFunctions(lowered);
    // And such a loop calling such a function without their checks, where
    // its counts are small (I2005).
    if (!process.env.NO_NARROW_LOOPS) narrowLoops(lowered);
    // And a number compared with a small one checked finite only where it
    // isn't below it (I2007).
    if (!process.env.NO_LATE_CHECKS) lateChecks(lowered);
    // And an array walk's range checked once as it starts (C336).
    if (!process.env.NO_CHECKED_ONCE) checkedOnce(lowered, lowered.funcs.map((_, i) => i));
    // And a loop folding a Bool with `and` stopping once it's false (C207m).
    if (!process.env.NO_EARLY_AND) earlyAnd(lowered);
    // And a choice over a range's items as one int64, no list (C207p).
    if (!process.env.NO_RANGE_CHOICES) rangeChoices(lowered);
    // And an array read at a sum of a loop's counts (I3019). After the
    // passes that look for the Ints' own sums.
    if (!process.env.TERS_NO_COUNTED_POSITIONS) countedPositions(lowered);
    // And such a map stepping slot by slot on the threads (par-columns.ts).
    parallelColumnMaps(lowered);
  }
  // On WebAssembly (no counts), a map writes into its array where every
  // array of its type has one holder, as on JavaScript (owned-arrays.ts).
  if (wasm) {
    // A function going down an array item by item, a loop (C222): its
    // stack holds some thousands of frames. Consing and `and` carried
    // along (cons-loops.ts), the rest with its frames on the heap
    // (deep-loops.ts).
    if (!process.env.NO_CONS_LOOPS) consLoops(lowered);
    if (!process.env.NO_DEEP_LOOPS) deepLoops(lowered);
    // An array made a list only to be an array again is that array. Before
    // what is written in place is settled, since the copy is then not made.
    if (!process.env.TERS_NO_ROUND_TRIPS) roundTrips(lowered);
    writtenArrays(lowered, true);
    copiedArrays(lowered);
    // The passes from here to columns read one holders() (sharedHolders).
    const roots = lowered.funcs.flatMap((g, i) => (g.def === root && !g.inner ? [i] : []));
    const shared = sharedHolders(lowered, roots);
    ownedArrays(lowered, root, true, shared);
    // And each other replace or push whose array has one holder, decided
    // per value (holders.ts, C327f), as on JavaScript.
    if (!process.env.NO_HOLDERS) ownedPerValue(lowered, roots, shared);
    ownedRecords(lowered, q.code, q.info, q.names, root, shared);
    // An item leaving whole made from its columns where it's read, as on
    // JavaScript (whole, C362): the moths' `item at` in their flock.
    columns(lowered, roots, { plain: true, whole: !process.env.NO_WHOLE_COLUMNS });
    ownPushes(lowered);
    // A record read only by its parts, as its parts, as on JavaScript
    // (chosen-parts.ts; C327g): a zipped fold's pair, no struct made.
    if (!process.env.NO_CHOSEN_PARTS) chosenParts(lowered);
    // Records given to calls and given back by them as their parts
    // (call-parts.ts, C388): the flock's sums, no struct for each
    // neighbour met; then a loop's record made afresh each round. Not
    // chosen-parts again: it read strings' FFT twiddles field by field,
    // each read bounds-checked again, 30% slower (C390).
    if (!process.env.NO_CALL_PARTS && callParts(lowered)) loopRecords(lowered);
    // A closure given to a function made for it, as its captures (C327e).
    if (!process.env.NO_CLOSURE_PARTS) closureParts(lowered);
    intoAsSets(lowered);
    // A loop computing on Ints alone, with them as i64s (C207k).
    untaggedLoops(lowered, true);
    // And a function only computing on Ints, called (round 13 P4).
    if (!process.env.NO_UNTAGGED_FNS) untaggedFunctions(lowered);
    // An array walk's range checked once as it starts (C336b).
    if (!process.env.NO_CHECKED_ONCE) checkedOnce(lowered, lowered.funcs.map((_, i) => i), { lengths: true });
    // A choice over a range's items as one i64, no list (C207u).
    if (!process.env.NO_RANGE_CHOICES) rangeChoices(lowered);
    // And `array of range x` of Ints filled with no list (C207v).
    if (!process.env.NO_RANGE_ARRAYS) rangeArrays(lowered);
    // A table nobody else holds changed in place, no version made, as on
    // JavaScript (owned-tables.ts, C58p).
    if (!process.env.NO_OWN_TABLES) ownedTables(lowered, root);
    // Functions calling each other last are one loop where they never fail,
    // as natively (answering.ts, I2031).
    if (!process.env.NO_ANSWERING) answering(lowered);
    if (!process.env.NO_INLINE_CALLS) inlineCalls(lowered, () => false, true);
    // `item at` put in place, its stand-in made only past the end, as
    // natively (C268, item-reads.ts).
    if (!process.env.NO_ITEM_READS) itemReads(lowered);
    // An Int operation's inputs as locals, so its i31 case is inlined
    // (int-args.ts, C361).
    if (!process.env.NO_INT_ARGS) intArgs(lowered);
    // And one whose inputs and answer are known to be i31s asks nothing of
    // them (int-ranges.ts, I2037).
    if (!process.env.NO_INT_RANGES) i31Ranges(lowered, new Set(roots));
  }
  return { lowered, root };
}

// A program whose main is a value, with a main that prints it (`ters
// native`): a Text as it is, anything else as show shows it.
function printingMain(q: { code: Code; info: Info; names: Names }, main: Id): { q: { code: Code; info: Info; names: Names }; root: Id } {
  const k = new Lang(q.code), t = q.info.typeOf.get(main);
  const root = k.def("main printed");
  const text = t?.t === "con" && t.id === STRING;
  k.define(root, k.thunk(() => k.call(S.print, text ? k.x(main) : k.call(SHOW_ANY, k.x(main)))));
  const code = { nodes: withNodes(q.code.nodes, k.code.nodes), defs: [...q.code.defs, ...k.code.defs] }, names = { ...q.names, ...k.names };
  return { q: { code, info: infer(code, names, undefined, q.info.options), names }, root };
}

// A program whose main takes the arguments and leaves open what they are,
// `main(arguments) = print("a")`, with a main that gives it texts: nothing
// compiled could tell what its list is of, and the build failed (I2039).
// And one that never answers, `main() = abort("no")`, leaves open what it
// gives: as an exit code, which it never comes to (I3043).
function startOf(q: { code: Code; info: Info; names: Names }, main: Id): { q: { code: Code; info: Info; names: Names }; root: Id } {
  if (valueMain(q.info, main)) return printingMain(q, main);
  const open = (x: Type): boolean => x.t === "var" || (x.t === "con" && x.args.some(open));
  const t = q.info.typeOf.get(main), z = t && q.info.subst.zonk(t);
  if (z?.t !== "fn" || z.params.length > 1) return { q, root: main };
  const takes = z.params.length === 1 && open(z.params[0]), never = z.ret.t === "var";
  if (!takes && !never) return { q, root: main };
  const k = new Lang(q.code), root = k.def(`${q.names[main] ?? "main"} given texts`), given = (...xs: Id[]) => (never ? k.if(k.x(FALSE), k.int(0), k.call(main, ...xs)) : k.call(main, ...xs));
  k.define(root, !z.params.length ? k.thunk(() => given()) : k.fn(["arguments"], (xs) => given(takes ? k.call(PRELUDE_DEFS.map, xs, k.fn(["t"], (x) => k.call(S.concat, x, k.lit("")))) : xs)));
  const code = { nodes: withNodes(q.code.nodes, k.code.nodes), defs: [...q.code.defs, ...k.code.defs] }, names = { ...q.names, ...k.names };
  return { q: { code, info: infer(code, names, undefined, q.info.options), names }, root };
}

// `ters run` takes a page too: it prints, once, as static HTML.
let staticPage = false;
function entry(p: Program, name: string, web = false): Id {
  const errors = p.info.errors;
  if (errors.length) fail(`${p.title} has ${errors.length} error${errors.length === 1 ? "" : "s"}:\n${errorLines(p).map((l) => `  ${l}`).join("\n")}`);
  const def = p.own.find((d) => p.names[d] === name);
  if (!def) fail(`${p.title} has no definition named ${name}`);
  if (!web && !pageProblem(p.info, def, p.names)) { staticPage = true; return def; }
  if (!web && valueMain(p.info, def)) return def;
  // The program's own effects, when its host file for this command is
  // there (FOREIGN.md): hosts/c.c for a native program, else hosts/js.js.
  // A native app's main may ask hosts/c.c or hosts/android.java as it
  // builds its page (C204).
  const files = asNative ? ["c.c"] : command === "build-native-app" ? ["c.c", "android.java"] : ["js.js"];
  const hasHosts = existsSync(path) && statSync(path).isDirectory() && files.some((f) => existsSync(join(path, "hosts", f)));
  const hosted = new Set(hasHosts ? ownOperations(p.code).flatMap((op) => effectOfOperation(p.code, op) ?? []) : []);
  const problem = web ? pageProblem(p.info, def, p.names, command === "build-native-app" ? hosted : new Set()) : mainProblem(p.info, def, p.names, hosted);
  if (problem) fail(`${name} can't be ${web ? "a page" : "run from the command line"}: ${problem}`);
  return def;
}

// The bundle keeps a module only when something in it is used (C82). The
// runtime imports run.ts for show and compare, run.ts imports arith.ts,
// and arith.ts imports the library, whose module code reads every
// published definition (prelude.json, trees.json: 3.4 MB of sheet's
// bundle, most of its start-up). None of this checkout's modules is
// imported for what it does on loading, so each is marked as having no
// side effects there, and the bundler drops what the program never calls.
const onlyWhatIsUsed: Plugin = {
  name: "only what is used",
  setup(build) {
    const marked = Symbol("resolved");
    build.onResolve({ filter: /^(\.\.?)?\// }, async (a) => {
      if (a.pluginData === marked || a.kind === "entry-point") return undefined;
      // A path to a file that is there is that file: asking esbuild again
      // for each of a bundle's thousands of imports took 7 of 9 s (I193n).
      const there = resolve(a.resolveDir, a.path);
      if (existsSync(there) && statSync(there).isFile()) return { path: there, sideEffects: false };
      const r = await build.resolve(a.path, { importer: a.importer, resolveDir: a.resolveDir, kind: a.kind, pluginData: marked });
      return r.errors.length || r.external ? undefined : { path: r.path, sideEffects: false };
    });
  },
};

const argv = process.argv.slice(2);
let mainName = "main";
const defined = argv.indexOf("--as-defined");
if (defined >= 0) argv.splice(defined, 1);
const at = argv.indexOf("--main");
if (at >= 0) { mainName = argv[at + 1] ?? fail("--main needs a name"); argv.splice(at, 2); }
// `--allow network,files,fetch=host`: answer only these world effects
// (E229b). Without it the run reaches everything, as before.
const allowAt = argv.indexOf("--allow");
let allow: string[] | null = null;
if (allowAt >= 0) { allow = (argv[allowAt + 1] ?? fail("--allow needs a list, such as network,files")).split(",").filter(Boolean); argv.splice(allowAt, 2); }
// `--replay log.json`: answer from a run's log of the world's answers
// (L186), such as a compiled program writes with TERS_LOG set (C172a).
const replayAt = argv.indexOf("--replay");
let replay: LogEntry[] | null = null;
if (replayAt >= 0) { const log = readFileSync(argv[replayAt + 1] ?? fail("--replay needs a log file"), "utf8"); try { replay = readLog(log); } catch { fail(`${argv[replayAt + 1]} isn't a log of a run, as TERS_LOG=log.json writes one`); } argv.splice(replayAt, 2); }
// A replay checks each write against the log and does none, but the
// lines a run prints to stderr are still printed, as the run printed them.
const replayed = (log: LogEntry[]): World => {
  const real = nodeWorld(), r = replaying(log, real) as unknown as Record<string, (...a: unknown[]) => unknown>;
  const shown = (op: "error" | "log") => (...a: unknown[]) => { r[op](...a); return (real[op] as (...x: unknown[]) => unknown)(...a); };
  return { ...r, error: shown("error"), log: shown("log") } as unknown as World;
};
// `--evaluator`: run on the evaluator even when main compiles (L118c).
const evalAt = argv.indexOf("--evaluator");
if (evalAt >= 0) argv.splice(evalAt, 1);
const world = () => (replay ? replayed(replay) : allow ? allowedOnly(nodeWorld(), allow) : nodeWorld());
// `--all`: every place, not only those that made 1% or more.
const everyPlace = argv[0] === "allocations" && argv.includes("--all");
if (everyPlace) argv.splice(argv.indexOf("--all"), 1);
const [command, path, ...rest] = argv;
// Compiled as `ters native` compiles it, to be run here (cli/allocations.ts).
const asNative = command === "native" || command === "allocations";
// ters as one file (cli/bundle.ts, I272) runs, checks, tests, diffs and
// merges, and compiles to C and WebAssembly; a JavaScript module or a page
// bundles the runtime's own sources, which only a checkout has.
if (bundle && ["compile", "build-web", "build-app"].includes(command))
  fail(`ters ${command} needs a language-lab checkout (node language-lab/ters/cli/ters.ts ${command} …): it bundles the runtime's sources, which this one-file ters doesn't carry`);
// An MCP server for an LLM to read, change and run programs (mcp/server.ts).
if (command === "mcp") { (await import("../mcp/server.ts")).serve(path); await new Promise(() => {}); }
// git's diff driver for program files, and the setup that names it (git-diff.ts, DIFF.md "In git").
// What an unfinished merge of program files left to resolve, from git's
// index (conflicts.ts, I267).
if (command === "conflicts") {
  const { gitConflicts } = await import("./conflicts.ts");
  try { process.stdout.write(await gitConflicts(path) + "\n"); } catch (e) { fail((e as Error).message); }
  process.exit(0);
}
if (command === "git-diff" || command === "git-setup") {
  const { gitDiff, gitSetup } = await import("./git-diff.ts");
  if (command === "git-diff" && path === undefined) fail("git-diff takes what git gives its diff driver: a path, then each version's file, hash and mode (ters git-setup sets it up)");
  process.stdout.write(command === "git-diff" ? await gitDiff([path, ...rest].filter((x): x is string => x !== undefined)) : gitSetup() + "\n");
  process.exit(0);
}
// Program files compared and merged id by id (merge-files.ts, L113).
if (command === "diff" || command === "merge") {
  const { diffLines } = await import("../src/merge-files.ts");
  const json = (f: string | undefined) => {
    if (!f || !existsSync(f)) return undefined;
    const text = readFileSync(f, "utf8"), marked = conflictMarkersAt(text);
    if (marked !== null) fail(markersMessage(f, marked));
    try { return parseSaved(text); } catch { fail(`${f} isn't JSON`); }
  };
  // A side that isn't there is nothing to git; a path that isn't is a slip.
  for (const f of command === "merge" ? rest.slice(0, 2) : rest[0] && !path.startsWith("-") && !rest.some((a) => a === "--from" || a === "--to") ? [path, rest[0]] : []) if (!existsSync(f)) fail(`no such ${command === "merge" ? "file" : "program"}: ${f}`);
  if (command === "diff") {
    // A program against a git revision (E255b, DIFF.md): `--from REV`, and
    // `--to REV` (else the working tree). With no program, every program
    // folder (one with a code.json) that changed between the two.
    const args = [path, ...rest].filter((x): x is string => x !== undefined);
    const flag = (f: string) => { const i = args.indexOf(f); if (i < 0) return undefined; const v = args[i + 1] ?? fail(`${f} needs a revision`); args.splice(i, 2); return v; };
    const from = flag("--from"), to = flag("--to");
    if (from !== undefined || to !== undefined) {
      const { Session } = await import("../mcp/session.ts");
      const { diffPrograms, diffText } = await import("../src/diff.ts");
      const { mkdtempSync } = await import("node:fs");
      const { tmpdir } = await import("node:os");
      const { execFileSync } = await import("node:child_process");
      const git = (...a: string[]) => execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 30 });
      let top: string;
      try { top = git("rev-parse", "--show-toplevel").trim(); } catch { fail("--from and --to need a git repository"); }
      const rel = (dir: string) => relative(top, resolve(dir)).split(sep).join("/");
      // The folder as it is at rev, written out to read as any folder; null
      // where it has no code.json then.
      // `folder`: where it is in that revision, relative to the top (a
      // moved program's old place, I268).
      const at = (dir: string, rev: string | undefined, folder = rel(dir)): string | null => {
        if (rev === undefined) return existsSync(join(dir, "code.json")) ? dir : null;
        const out = mkdtempSync(join(tmpdir(), "ters-diff-"));
        let any = false;
        for (const f of ["code.json", "names.default.json", "comments.json", "signatures.json"]) {
          try { writeFileSync(join(out, f), execFileSync("git", ["show", `${rev}:${folder}/${f}`], { cwd: top, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 30 })); if (f === "code.json") any = true; } catch { /* not in that version */ }
        }
        return any ? out : null;
      };
      // Program folders git found moved between the two (its renames, -M):
      // each new place's old one, so a moved program is diffed against
      // itself, not read as all added (I268).
      const moved = new Map<string, string>();
      for (const line of git("diff", "--name-status", "-M", ...(from ? [from] : []), ...(to ? [to] : []), "--", ".").split("\n")) {
        const [status, was, now] = line.split("\t");
        if (status?.startsWith("R") && now && /(^|\/)(code|names\.default|comments|signatures)\.json$/.test(now)) moved.set(now.replace(/\/?[^/]+$/, "") || ".", was.replace(/\/?[^/]+$/, "") || ".");
      }
      const version = (f: string) => { const v = new Session(f); return { code: v.code, own: v.own, names: v.allNames, comments: v.comments, info: v.info, style: v.pres().style }; };
      const empty = { code: base({ nodes: {}, defs: [] }), own: [], names: {}, comments: {}, info: null, style: { view: "blocks", notation: {} } };
      const one = (dir: string): string => {
        const was = moved.get(rel(dir));
        const a = at(dir, from, was), b = at(dir, to);
        if (!a && !b) fail(`${dir} has no code.json in either version`);
        const text = diffText(diffPrograms(a ? version(a) : empty, b ? version(b) : empty));
        return (was ? `moved from ${was}\n` : "") + (text || "no changes");
      };
      let dirs: string[];
      if (args.length) dirs = [args[0]];
      else {
        const files = git("diff", "--name-only", ...(from ? [from] : []), ...(to ? [to] : []), "--", ".").split("\n").filter(Boolean);
        dirs = [...new Set(files.filter((f) => /(^|\/)(code|names\.default|comments)\.json$/.test(f)).map((f) => f.replace(/\/[^/]+$/, "")))].map((d) => join(top, d));
        if (!dirs.length) { process.stdout.write("no program changed\n"); process.exit(0); }
      }
      process.stdout.write(dirs.map((d) => (dirs.length > 1 ? `== ${rel(d)}\n` : "") + one(d)).join("\n\n") + "\n");
      process.exit(0);
    }
    if (!path || !rest[0]) fail("diff needs two versions: before and after, or --from REV");
    // Two programs (folders, or files the editor saves): by definition, each
    // one's view lines matched by node id (DIFF.md, E255a). Two other JSON
    // files (a code.json, a side table): the summary by id (L113).
    const isProgram = (f: string) => existsSync(f) && (statSync(f).isDirectory() || (() => { try { return "format" in JSON.parse(readFileSync(f, "utf8")); } catch { return false; } })());
    if (isProgram(path) && isProgram(rest[0])) {
      const { Session } = await import("../mcp/session.ts");
      const { diffPrograms, diffText } = await import("../src/diff.ts");
      const version = (f: string) => { const v = new Session(f); return { code: v.code, own: v.own, names: v.allNames, comments: v.comments, info: v.info, style: v.pres().style }; };
      const text = diffText(diffPrograms(version(path), version(rest[0])));
      process.stdout.write(text ? text + "\n" : "no changes\n");
      process.exit(0);
    }
    const beside = join(dirname(rest[0]), "names.default.json");
    const lines = diffLines(json(path), json(rest[0]), basename(rest[0]) === "code.json" && existsSync(beside) ? json(beside) : {});
    process.stdout.write(lines.length ? lines.join("\n") + "\n" : "no changes\n");
    process.exit(0);
  }
  const [ours, theirs, shown] = rest;
  if (!path || !ours || !theirs) fail("merge needs base, ours and theirs (git passes %O %A %B)");
  const o = json(ours), t = json(theirs);
  // Nodes the merge left in no definition taken out (I265), and its
  // conflicts said by definition with each side's text (conflicts.ts).
  const { conflictReport } = await import("./conflicts.ts");
  const r = await conflictReport(json(path), o, t, shown ?? ours, shown ? dirname(resolve(shown)) : undefined);
  // git reads the result from ours' file.
  writeFileSync(ours, printSaved(r.merged));
  if (!r.conflicts.length) process.exit(0);
  // Said again from git's index until the file is added (I267).
  process.stderr.write(`ters: ${r.lines.join("\n")}\n  (\`ters conflicts\` says these again until the file is added)\n`);
  process.exit(1);
}
// A module from any host, into a program's modules folder (SHARING.md §4,
// L114b): a URL or a path. Code fetched by hash checks itself, so where it
// came from needn't be trusted: verify rehashes every definition, and its
// log, fetched beside it, must be signed by the authors the program took.
if (command === "fetch") {
  const url = rest[0];
  if (!path || !url) fail("fetch needs a program folder and a module's URL or path");
  const get = async (u: string): Promise<string | null> => {
    if (/^https?:\/\//.test(u)) { const r = await fetch(u).catch((e: Error & { cause?: Error }) => fail(`can't fetch ${u}: ${e.cause?.message ?? e.message}`)); return r.ok ? await r.text() : null; }
    return existsSync(u) ? readFileSync(u, "utf8") : null;
  };
  const text = (await get(url)) ?? fail(`nothing at ${url}`);
  let m: Module;
  try { m = parseSaved(text); } catch { fail(`${url} isn't a module`); }
  const wrong = verify(m, LIBRARY.code);
  if (wrong) fail(`${url} isn't what it says: ${wrong}`);
  const logText = await get(url.replace(/\.json$/, "") + ".log.json");
  const log = logText ? JSON.parse(logText) : [];
  const store = programStore(path);
  const r = readLineageLog(log, store?.authors ?? {});
  if (r.problem) fail(`${url}'s log is refused: ${r.problem}`);
  const file = basename(url.replace(/[?#].*$/, ""));
  mkdirSync(join(path, "modules"), { recursive: true });
  writeFileSync(join(path, "modules", file), printSaved(m));
  if (log.length) writeFileSync(join(path, "modules", logFile(file)), JSON.stringify(log, null, 2) + "\n");
  const ls = m.lineages ?? {};
  // In the module's order of definitions, not its file's order of keys
  // (a saved file sorts them, I240).
  const at = new Map(m.code.defs.map((d, i) => [d, i])), pos = (vs: string[]) => at.get(vs.at(-1)!) ?? Infinity;
  console.log(`fetched ${m.title}: ${m.code.defs.length} definitions checked by hash${Object.keys(ls).length ? `, ${Object.values(ls).sort((a, b) => pos(a) - pos(b)).map((vs) => `${m.names[vs.at(-1)!] ?? vs.at(-1)} at version ${vs.length}`).join(", ")}` : ""}${log.length ? `, its log signed by its author${Object.keys(r.broken).length ? ` (${Object.keys(r.broken).length} marked broken)` : ""}` : ", no log"}; ters upgrade moves the program onto it`);
  process.exit(0);
}
// A version marked broken in a module's log (SHARING.md §4, L114a).
if (command === "broken") {
  const [name, n, ...why] = rest.filter((a, i, xs) => a !== "--key" && xs[i - 1] !== "--key");
  const ki = rest.indexOf("--key");
  if (!path || !name || !n || !why.length) fail("broken needs a module file, a name, a version number and a reason");
  if (existsSync(path) && statSync(path).isDirectory()) fail(`${path} is a folder; broken takes a module file, as ters publish writes one`);
  const m = readSaved(readJsonFile<Module>(path, readFileSync(path, "utf8")));
  if (!m?.code || !m.names) fail(`${path} isn't a module`);
  const lineages = m.lineages ?? {};
  const l = Object.keys(lineages).find((x) => lineages[x].some((v) => m.names[v] === name)) ?? fail(`${path} has no lineage named ${name}`);
  const v = lineages[l][Number(n) - 1] ?? fail(`${name} has ${lineages[l].length} version${lineages[l].length === 1 ? "" : "s"}`);
  const log = append(readLogFile(path), signingKey(ki >= 0 ? rest[ki + 1] : undefined), { kind: "broken", lineage: l, version: v, reason: why.join(" ") });
  const r = readLineageLog(log);
  if (r.problem) fail(`the log refuses it: ${r.problem}`);
  writeFileSync(logFile(path), JSON.stringify(log, null, 2) + "\n");
  console.log(`${name} version ${n} marked broken`);
  process.exit(0);
}
if (!command || command === "help" || command === "--help" || !path) {
  process.stdout.write(USAGE + "\n");
  process.exit(command && command !== "help" && command !== "--help" ? 2 : 0);
}

// A flag these commands don't know is a slip, not something to leave out:
// `--Main f` compiled main (I3043).
const FLAGS: Record<string, string[]> = { compile: [], native: [], wasi: [], check: [], "build-web": [], "build-app": [], "build-native-app": ["--ios", "--macos", "--windows"], hosts: ["--c", "--android"], test: ["--fresh", "--compiled"], qasm: ["--bits", "--unroll"] };
const strange = FLAGS[command] && rest.find((a, i) => a.startsWith("-") && a !== "-o" && rest[i - 1] !== "-o" && rest[i - 1] !== "--bits" && rest[i - 1] !== "--unroll" && !FLAGS[command].includes(a));
if (strange) fail(`${command} has no ${strange}${FLAGS[command].length ? `; it has ${FLAGS[command].join(", ")}` : ""}. ters help lists every command's`);

// The host's answers to the program's own effects (FOREIGN.md, L69a):
// hosts/js.js beside the program, if it has one.
const hostFile = existsSync(path) && statSync(path).isDirectory() ? join(path, "hosts", "js.js") : "";
const hosts: Hosts | undefined = hostFile && existsSync(hostFile) ? (await import(pathToFileURL(resolve(hostFile)).href).catch((e: Error) => fail(`${hostFile} doesn't load: ${e.message}`))).default : undefined;
// Each `supports(f)` answered for this command's platform and folded
// (supports.ts, L234): hosts/c.c for ters native, it or hosts/android.java
// (its methods named as c.c's functions) for the native app, nothing
// beside the program's own handlers for WebAssembly, which takes no host
// file yet, and hosts/js.js for the rest.
// Only for what runs or builds: a check sees both branches.
function answeredHere(q: Program): Program {
  if (!["run", "compile", "native", "allocations", "wasi", "build-web", "build-app", "build-native-app"].includes(command)) return q;
  const hostText = (f: string) => { const at = existsSync(path) && statSync(path).isDirectory() ? join(path, "hosts", f) : ""; return at && existsSync(at) ? readFileSync(at, "utf8") : ""; };
  const app = command === "build-native-app" ? hostText("c.c") + (rest.includes("--windows") ? "" : "\n" + hostText(rest.includes("--ios") ? "ios.m" : rest.includes("--macos") ? "macos.m" : "android.java")) : "";
  const has = asNative ? cHostHas(hostText("c.c"))
    : command === "build-native-app" ? cHostHas(app)
    : command === "wasi" ? () => false
    : jsHostHas(hosts);
  const asked = answerSupports(q.code, q.info, answeredEffects(q.code, has));
  // A view of the platform's own, as the element the shell draws it in
  // (native-views.ts, L235).
  const code = command === "build-native-app" ? nativeViews(asked ?? q.code, q.names, has, cHostInput(app, "height")) ?? asked : asked;
  if (!code) return q;
  const info = infer(code, q.names, undefined, q.options);
  return { ...q, code, info, reps: representationsIn(code, info, q.names, q.own) };
}
// The rows a person held in the program's choices (L280c): every compile
// stores those types so.
const choicesFile = choicesPath(path);
const readFrom = existsSync(choicesFile) ? choicesFile : existsSync(oldChoicesPath(path)) ? oldChoicesPath(path) : null;
// The decisions its modules' authors held about their own (L280i) too.
const writtenChoices = withModulesHeld(readFrom ? readChoices(readFileSync(readFrom, "utf8")) : [], existsSync(path) && statSync(path).isDirectory() ? programModules(path) : []);
const heldHere = (() => { try { return heldOf(writtenChoices); } catch (e) { fail((e as Error).message); } })();
// And the placements held on the main thread (L280h), for every lowering.
const placesHeld = heldPlaces(writtenChoices), holdsPlaces = Object.values(placesHeld).some((xs) => xs.length);
const onMainThread = async (h: HeldPlaces) => { const s = await import("../../compiler/src/scalar.ts"); s.keepOnMainThread(h.js, h.c); s.shareAlways(h.workers, h.threads, h.page, h.runs, h.cRuns, h.pool); s.holdNeighbours(h.near); (await import("../../compiler/src/gpu-maps.ts")).allowClose(h.close); (await import("../../compiler/src/gpu-resident.ts")).holdOnCpu(h.cpu); const d = await import("../../compiler/src/gpu-draws.ts"); d.holdUnculled(h.unculled); d.holdEveryItem(h.everyItem); };
if (holdsPlaces) await onMainThread(placesHeld);
const answered = answeredHere(load(path)), measuredHere = (() => { try { return measuredOf(answered, writtenChoices); } catch (e) { fail((e as Error).message); } })();
const loaded = { ...answered, ...(heldHere.size ? { held: heldHere } : {}), ...(measuredHere.size ? { measured: measuredHere } : {}) };
const main = command === "run" || command === "compile" || command === "decisions" || command === "choices" || asNative || command === "wasi" || command === "build-web" || command === "build-app" || command === "build-native-app" ? entry(loaded, mainName, command.startsWith("build-")) : "";
// A run of a program lowered before reads it back (run-store.ts, I264):
// lowering is most of a run, and the same program lowers the same way.
const runKeyed = command === "run" && main && defined < 0 && !heldHere.size && !holdsPlaces && !staticPage && evalAt < 0 && !hosts && !valueMain(loaded.info, main) ? runKey(loaded.code, loaded.names, loaded.options, main) : "";
const kept = runKeyed ? keptRun(runKeyed) : undefined;
// And what `ters compile`, `ters native` or `ters wasi` made of it, kept
// (run-store.ts KeptOutput): a rerun with nothing changed skips choosing
// and lowering. Its key holds what else the output is a function of: the
// command and its flags but the file written, the decisions, the hosts,
// the C compiler's settings, whether esbuild bundles, the TERS_ switches
// the passes read (TERS_WASM_NAMES, TERS_RECHECK).
const outputKeyed = (command === "compile" || command === "native" || command === "wasi") && main && defined < 0 && !process.env.TERS_NO_KEPT_OUTPUT && !process.env.TERS_COUNT_MAKES ? (() => {
  const o = rest.indexOf("-o"), flags = rest.filter((_, i) => o < 0 || (i !== o && i !== o + 1));
  const dir = existsSync(path) && statSync(path).isDirectory() ? path : "";
  const host = (f: string) => (f && existsSync(f) ? readFileSync(f, "utf8") : null);
  const esbuildHere = command === "compile" ? existsSync(resolve(import.meta.dirname, "../node_modules/esbuild")) : null;
  return outputKey(runKey(loaded.code, loaded.names, loaded.options, main), [command, flags, writtenChoices, staticPage, hostFile ? host(hostFile) : null, dir ? host(join(dir, "hosts", "c.c")) : null, process.env.CC ?? null, esbuildHere, Object.keys(process.env).filter((k) => k.startsWith("TERS_")).sort().map((k) => [k, process.env[k]])]);
})() : "";
const keptOut: KeptOutput | undefined = outputKeyed ? keptOutput(outputKeyed) : undefined;
const representedHere = () => represented(loaded, main, !asNative && command !== "wasi" && command !== "build-native-app", asNative || command === "wasi" || command === "build-native-app", false, asNative || command === "wasi" || command === "build-native-app", asNative || command === "build-native-app");
const p = main && defined < 0 && !kept && !keptOut ? representedHere() : loaded;
// A page or app bundles the same file into its script (L69a3).
const pageHost = hostFile && existsSync(hostFile) ? resolve(hostFile) : undefined;
// The program's page, for `ters build-web` and `ters build-app`, printed
// from the core IR (C137c9).
async function pageFile(): Promise<string> {
  // The files beside its tables, carried (G11a).
  const files = existsSync(path) && statSync(path).isDirectory() ? folderFiles(path, p.code) : undefined;
  try {
    // And the answers it reads back baked (G16d), each file carried.
    const b = await bakedHere(p, main), { keptBytes } = await import("../src/lang/browser.ts");
    const baked = Object.entries(b.files).map(([f, x]) => [f, keptBytes(x)] as const);
    return await webCorePage(p.title, b.code, b.info, p.names, main, pageHost, undefined, baked.length ? { ...files, ...Object.fromEntries(baked) } : files);
  } catch (e) { fail((e as Error).message.replace(/^(ters|lab): /, "")); }
}
// A page's bakes (G16d, BAKING.md): each answer main reaches that a file
// could hold, baked where reading it back pays, or as held; the bakes and
// weighings made before read back (G16d2).
const bakesHeld = heldBakes(writtenChoices);
async function bakedHere(q: { code: Code; info: Info; names: Names }, root: Id) {
  const { bakedPage } = await import("../../compiler/src/bake-file.ts"), { bakeStore } = await import("./bake-store.ts");
  return bakedPage(q.code, q.info, q.names, root, q.info.options, bakesHeld, bakeStore());
}

// Where a page's handler's maps may run (L280a's placement entries):
// from the program lowered as it is compiled.
async function places(q: { code: Code; info: Info; names: Names }, root: Id): Promise<string[]> {
  const { lowerCore: lower } = await import("../../compiler/src/core-js.ts"), { gpuMaps } = await import("../../compiler/src/gpu-maps.ts"), { keptOnGpu } = await import("../../compiler/src/gpu-resident.ts"), { cullable, griddable } = await import("../../compiler/src/gpu-draws.ts");
  let ir: ReturnType<typeof lower>;
  try { ir = lower(q.code, q.info, q.names, [root]); } catch { return []; }
  // Each site with a kernel, and those whose kernel is only close (G12).
  const kernels = Object.entries(ir.awayMaps ? gpuMaps(ir, "all") : {});
  const sites = (close: boolean) => new Set(kernels.filter(([, k]) => !!k.close === close).map(([s]) => Number(s)));
  // And the lists that may stay on the GPU between ticks (G13b), found
  // with nothing held on the CPU: an entry held so is still written.
  const resident = ir.awayMaps ? keptOnGpu(ir, gpuMaps(ir), new Set()).resident.fields : [];
  // And the draws the page may cull (G14b2), found with none held whole.
  // And the within reach calls read by a grid (G15b2b), found with none
  // held to every item.
  return [...placeLines(ir, sites(false), q.names, undefined, root, sites(true), resident, cullable(ir)), ...nearLines(ir, q.names), ...withinLines(q.code, griddable(ir), q.names)];
}
// And where a command-line program's work runs in C (`ters native`): on
// its threads, the program stored as C stores it.
function cPlaces(root: Id): string[] {
  if (staticPage) return [];
  try {
    const c = representedOr(loaded, root, false, true, false, true, true);
    return threadLines(nativeLowered(root, false, false, c).lowered, c.names, root);
  } catch { return []; }
}

switch (command) {
  case "run": {
    if (staticPage) {
      try {
      // Every text, part and attribute called once, and the handlers left
      // out: server-side rendering without a server.
      // Through the core IR, as `ters build-web` makes it (C186: agent's
      // first frame took minutes on the evaluator); the evaluator where
      // main doesn't lower, with the program's own hosts, or --evaluator.
      if (evalAt < 0 && !hosts) {
        const ir = lowerCore(p.code, p.info, p.names, [main]);
        const fi = ir.funcs.findIndex((g) => g.def === main && !g.inner && !g.budgeted);
        if (!ir.refused.get(main) && fi >= 0) {
          try {
            const cells = new Cells(equal);
            const page = loadCoreJs(ir, { print: (s: string) => console.error(s), cells, world: world() } as never)[fi]() as Value;
            process.stdout.write(pageDocument(p.title, htmlText(page, coreCall)));
            break;
          } catch (e) { if (!(e instanceof Unsupported)) throw e; }
        }
      }
      const cells = new Cells(equal);
      const page = runMain(p.code, p.info, main, { print: (s) => console.error(s), names: p.names, cells, world: world(), hosts });
      process.stdout.write(pageDocument(p.title, htmlText(page, evaluatorCall)));
      break;
      } catch (e) {
        // An abort nothing handled (a file the page reads isn't there) is
        // said as its reason, as a compiled main says it.
        if (!(e instanceof Aborted || (compiles && e instanceof CoreAborted))) throw e;
        console.error(String(e.reason));
        process.exitCode = 1;
        break;
      }
    }
    // Through the core IR's JavaScript when main lowers (L118c): tens of
    // times faster than the evaluator on a long run. The evaluator when it
    // doesn't, when the program has its own hosts, for a main that is a
    // value (printed as the evaluator shows it), or with --evaluator.
    if (evalAt < 0 && !hosts && !valueMain(p.info, main)) {
      const { q, root } = kept ? { q: p, root: main } : startOf(p, main);
      const ir = kept ? undefined : lowerCore(q.code, q.info, q.names, [root]);
      if (kept || !ir!.refused.get(root)) {
        let wrote = false;
        const lowered = kept ?? { ...printedMain(ir!, q.names[root] ?? "main"), names: q.names };
        if (!kept && runKeyed) keepRun(runKeyed, lowered);
        const rt = { print: (s: string) => { wrote = true; console.log(s); }, names: lowered.names, world: world() };
        try {
          // A derivative's printed code needs the check's types (Printed
          // `checked`), which the lowered program has.
          process.exitCode = ir && lowered.printed.checked ? runCoreMain(ir, q.names[root] ?? "main", rest, rt as never) : runPrintedMain(lowered, rest, rt as never);
          break;
        } catch (e) {
          // A part the printed code doesn't have yet: the evaluator, if
          // nothing was printed. (A world effect done before it is done again.)
          if (!(e instanceof Unsupported) || wrote) throw e;
        }
      }
    }
    {
      const q = kept ? representedHere() : p;
      try { process.exitCode = runProgram(q.code, q.info, main, rest, { print: (s) => console.log(s), names: q.names, world: world(), hosts }); }
      catch (e) {
        // Text read by a printer run backwards (descent.ts) takes the stack
        // for each level of nesting, some 150 of JSON (I3038).
        if (e instanceof RangeError && /call stack/.test(e.message)) fail("out of stack: something here is nested too deeply for the evaluator (a program built with ters native or ters compile goes deeper)");
        const at = (e as { hole?: Id }).hole; if (!at) throw e; process.stderr.write(`ters: ${holeSaid(q.code, q.names, at)}\n`); process.exitCode = 1;
      }
    }
    break;
  }
  case "compile": {
    const o = rest.indexOf("-o");
    const out = o >= 0 ? rest[o + 1] ?? fail("-o needs a file") : `${basename(resolve(path)).replace(/\.json$/, "")}.mjs`;
    // One file with the runtime in it, so it runs anywhere Node does and
    // starts fast; without esbuild (a dev dependency), a module that
    // imports the runtime from this checkout.
    const esbuild = await import("esbuild").catch(() => null);
    // Printed from the core IR (C137c5), which WebAssembly and C print too.
    const source = (inCheckout: boolean): string => {
      if (keptOut?.text !== undefined) { map = keptOut.map ?? null; return keptOut.text; }
      const text = made(inCheckout);
      if (outputKeyed) keepOutput(outputKeyed, { text, map });
      return text;
    };
    const made = (inCheckout: boolean): string => {
      // Only what main reaches (C168): a definition nothing calls isn't
      // compiled, so an unreached solve doesn't bring in the node table.
      // A main that is a value (a Text, say) is printed, as `ters run`,
      // `ters wasi` and `ters native` print it: compiled as it was, its
      // value was dropped and nothing printed.
      const { q, root } = staticPage ? { q: p, root: main } : startOf(p, main);
      const lowered = lowerCore(q.code, q.info, q.names, [root]);
      const why = lowered.refused.get(root);
      if (why) fail(`${p.names[main] ?? "main"} doesn't compile to JavaScript: it ${why}`);
      const here = (f: string) => resolve(import.meta.dirname, f).replaceAll("\\", "/");
      // Its hosts/js.js, bundled in or imported from beside the program (C137d5).
      const host = pageHost ? { file: inCheckout ? pathToFileURL(pageHost).href : pageHost, ops: hostOpsOf(p.code, p.names) } : undefined;
      map = coreMap(lowered, !!host);
      return coreModule(lowered, q.names[root] ?? "main", here("../../compiler/src/core-rt.ts"), here("../src/lang/world.ts"), host);
    };
    // Beside the module, its map (C143c): ids only, the editor and tools
    // join the names.
    let map: object | null = null, printed = "";
    if (esbuild) {
      await esbuild.build({
        stdin: { contents: (printed = source(false)), resolveDir: import.meta.dirname, sourcefile: basename(out), loader: "js" },
        bundle: true, platform: "node", format: "esm", outfile: out, logLevel: "warning",
        banner: { js: `// ${p.title}, compiled by ters (ters/cli/ters.ts), with its runtime. Run: node <this file> [arguments…]` },
        plugins: [onlyWhatIsUsed],
      });
    } else {
      writeFileSync(out, (printed = source(true)));
      process.stderr.write("ters: esbuild isn't installed (npm install in ters/), so the output imports the runtime from this checkout\n");
    }
    // Each function's lines in the module as written (C143e).
    if (map) writeFileSync(`${out}.map.json`, `${JSON.stringify({ ...map, lines: codeLines(printed, readFileSync(out, "utf8")) }, null, 1)}\n`);
    process.stderr.write(`ters: wrote ${out}${map ? ` (and ${out}.map.json)` : ""}; run it with: node ${out} [arguments…]\n`);
    break;
  }
  case "native": {
    // The program as one C file, then built by the system's C compiler
    // with the flags that keep the evaluator's numbers (compiler/src/c.ts).
    const o = rest.indexOf("-o");
    const out = o >= 0 ? rest[o + 1] ?? fail("-o needs a file") : basename(resolve(path)).replace(/\.json$/, "");
    // Its own effects' operations nothing handles, from hosts/c.c (L69b1).
    const cHost = existsSync(path) && statSync(path).isDirectory() ? join(path, "hosts", "c.c") : "";
    const hosts = { ops: hostOpsOf(p.code, p.names), c: cHost && existsSync(cHost) ? readFileSync(cHost, "utf8") : undefined };
    let c: string;
    if (keptOut?.text !== undefined) c = keptOut.text;
    else {
      const { lowered, root } = nativeLowered(main);
      try { c = emitC(lowered, { main: root, hosts }).c; } catch (e) { fail((e as Error).message); }
      if (outputKeyed) keepOutput(outputKeyed, { text: c });
    }
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(`${out}.c`, c);
    // On Windows (C296) MinGW-w64's gcc or llvm-mingw's: one .exe with
    // nothing beside it (-static), threads that reserve a large stack as
    // they do elsewhere (c.ts PTHREAD_STACK).
    const win = process.platform === "win32";
    const cc = process.env.CC ?? (win ? "gcc" : "cc"), flags = [...CFLAGS, "-pthread", ...(win ? ["-static", "-Wl,--stack,0x40000000"] : []), "-o", out, `${out}.c`, "-lm"];
    try { execFileSync(cc, flags, { stdio: "inherit" }); } catch {
      fail(`wrote ${out}.c, but ${cc} didn't build it; build it with: cc ${flags.join(" ")}`);
    }
    process.stderr.write(`ters: wrote ${out} (and ${out}.c); run it with: ${out.includes("/") ? out : `./${out}`} [arguments…]\n`);
    break;
  }
  case "allocations": {
    // The program as `ters native` compiles it, counters put in, run once
    // with these arguments; then where it made cells and copied arrays.
    if (staticPage) fail(`${mainName} is a page; ters allocations runs a command-line program`);
    const cHost = existsSync(path) && statSync(path).isDirectory() ? join(path, "hosts", "c.c") : "";
    const hosts = { ops: hostOpsOf(p.code, p.names), c: cHost && existsSync(cHost) ? readFileSync(cHost, "utf8") : undefined };
    const { lowered, root } = nativeLowered(main);
    let made: ReturnType<typeof emitC>;
    try { made = emitC(lowered, { main: root, hosts, counted: true }); } catch (e) { fail((e as Error).message); }
    const { allocationsReport, runCounted } = await import("./allocations.ts");
    let ran: ReturnType<typeof runCounted>;
    try { ran = runCounted(made.c, rest); } catch (e) { fail((e as Error).message); }
    process.stderr.write(allocationsReport({ title: p.title, args: rest, counts: ran.counts, notes: made.notes!, arrays: lowered.arrays, names: p.names, own: new Set(loaded.own), picked: new Set((p.picks ?? []).map((x) => x.of)), storage: storageLines(loaded, main, p.picks ?? []), all: everyPlace }));
    process.exitCode = ran.status;
    break;
  }
  case "wasi": {
    // The program as a WASI command: WebAssembly with GC, its console and
    // files over wasi_snapshot_preview1 (compiler/src/wasm.ts), lowered as
    // ters native lowers it.
    const o = rest.indexOf("-o");
    const out = o >= 0 ? rest[o + 1] ?? fail("-o needs a file") : `${basename(resolve(path)).replace(/\.json$/, "")}.wasm`;
    // The answers it reads back baked (G16c, BAKING.md), as build-web and
    // the desktop apps bake them: each file in baked/ beside the module,
    // which it reads from the folder it is given (--dir .).
    let baked: Record<string, Uint8Array> = {}, from: Program = p;
    try {
      const b = await bakedHere(p, main);
      if (Object.keys(b.files).length) { baked = b.files; from = { ...p, code: b.code, info: b.info }; }
    } catch (e) { fail((e as Error).message.replace(/^(ters|lab): /, "")); }
    for (const [file, x] of Object.entries(baked)) { mkdirSync(join(dirname(out), dirname(file)), { recursive: true }); writeFileSync(join(dirname(out), file), x); }
    let bytes: Uint8Array;
    if (keptOut?.bytes) bytes = keptOut.bytes;
    else {
      const { lowered, root } = nativeLowered(main, true, false, from);
      if (!lowered.funcs.some((f) => f.def === root && !f.inner)) fail(`main isn't in WebAssembly: it ${lowered.refused.get(root as never) ?? "isn't lowered"}`);
      let m: ReturnType<typeof emitWasm>;
      try { m = emitWasm(lowered, { wasi: true, main: root }); } catch (e) { fail((e as Error).message); }
      bytes = m.bytes;
      // The places that make structs, counted (TERS_COUNT_MAKES, C327g).
      if (m.made) writeFileSync(`${out}.made.json`, JSON.stringify(m.made) + "\n");
      if (outputKeyed) keepOutput(outputKeyed, { bytes });
    }
    writeFileSync(out, bytes);
    process.stderr.write(`ters: wrote ${out}${Object.keys(baked).length ? ` and ${Object.keys(baked).join(", ")} beside it` : ""}; run it with: wasmtime -W gc=y,function-references=y,tail-call=y --dir . ${out} [arguments…]\n`);
    break;
  }
  case "build-web": {
    const o = rest.indexOf("-o");
    const out = o >= 0 ? rest[o + 1] ?? fail("-o needs a file") : `${basename(resolve(path)).replace(/\.json$/, "")}.html`;
    writeFileSync(out, await pageFile());
    // A recording the page plays, from the program's folder (AUDIO.md).
    const copied = recordings(p.code).filter((f) => existsSync(join(path, f)) && statSync(path).isDirectory());
    for (const f of copied) copyFileSync(join(path, f), join(dirname(out), f));
    process.stderr.write(`ters: wrote ${out}${copied.length ? ` and ${copied.join(", ")} beside it` : ""}; open it in a browser${copied.length ? " (from a web server: a page opened as a file can't fetch its recordings)" : ""}\n`);
    break;
  }
  case "build-app": {
    const o = rest.indexOf("-o");
    const out = o >= 0 ? rest[o + 1] ?? fail("-o needs a folder") : basename(resolve(path)).replace(/\.json$/, "");
    // Its page as `ters build-web` makes it: from the core IR (C137d24).
    for (const [file, x] of Object.entries(appFolder(p.title, await pageFile()))) {
      mkdirSync(dirname(join(out, file)), { recursive: true });
      writeFileSync(join(out, file), x);
    }
    process.stderr.write(`ters: wrote ${out}/; put ${out}/www on an HTTPS host to install it, or see ${out}/README.md for Android and iOS\n`);
    break;
  }
  case "build-native-app": {
    // The page as C (C199c, NATIVE-APPS.md), mounted on Android's views.
    const o = rest.indexOf("-o");
    const out = o >= 0 ? rest[o + 1] ?? fail("-o needs a folder") : `${basename(resolve(path)).replace(/\.json$/, "")}-${rest.includes("--ios") ? "ios" : rest.includes("--macos") ? "macos" : rest.includes("--windows") ? "windows" : "android"}`;
    // What the native page can't show (C205): refused where it would mean
    // something else, listed where it is only left out.
    const said = nativePageReport(p.code, main);
    if (said.refused.length) fail(`${p.title}'s page has what a native page can't show: ${said.refused.join(", ")}`);
    if (said.leftOut.length) process.stderr.write(`ters: left out of the native page (it shows the same without them, only plainer): ${said.leftOut.join("; ")}\n`);
    // Its own effects' operations nothing handles (C204): from hosts/c.c as
    // ters native has them, and from hosts/android.java, through JNI.
    const own = (f: string) => { const at = existsSync(path) && statSync(path).isDirectory() ? join(path, "hosts", f) : ""; return at && existsSync(at) ? readFileSync(at, "utf8") : undefined; };
    // --ios (C199e): an iPhone app of the same C on UIKit's views
    // (cli/ios-app.ts); its own effects from hosts/c.c only.
    // --macos (C295): a Mac app of the same C on AppKit's views
    // (cli/macos-app.ts), its own effects from hosts/c.c only.
    // --windows (C297): a Windows app of the same C on one window drawn
    // with Direct2D (cli/windows-app.ts), its own effects from hosts/c.c.
    const ios = rest.includes("--ios"), macos = rest.includes("--macos"), windows = rest.includes("--windows");
    const cHost = own("c.c"), java = ios || macos || windows ? undefined : own("android.java"), objc = ios ? own("ios.m") : undefined, ops = hostOpsOf(p.code, p.names);
    let fromJava = "";
    try { fromJava = java ? androidHostsC(Object.values(ops).filter((h) => h.out.k !== "view" && (!cHost || !new RegExp(`\\b${hostCName(h.op)}\\s*\\(`).test(cHost))), java) : ""; } catch (e) { fail((e as Error).message); }
    const hosts = { ops, c: cHost || fromJava ? [cHost ?? "", fromJava].join("\n") : undefined };
    // On a desktop, the answers it reads back baked (G29f5, BAKING.md), as
    // build-web bakes them: each file beside the app, where the C looks.
    let baked: Record<string, Uint8Array> = {}, from: Program = p;
    if (macos || windows) {
      try {
        const b = await bakedHere(p, main);
        if (Object.keys(b.files).length) { baked = b.files; from = { ...p, code: b.code, info: b.info }; }
      } catch (e) { fail((e as Error).message.replace(/^(ters|lab): /, "")); }
    }
    const { lowered, root } = nativeLowered(main, false, true, from);
    let c: string;
    try { c = emitC(lowered, { main: root, page: "ui", hosts }).c; } catch (e) { fail((e as Error).message); }
    // The views hosts/ios.m draws (L235), each a function of its inputs
    // giving a UIView, which Screen.m calls by name.
    const iosViews = Object.values(ops).filter((h) => h.out.k === "view" && objc && new RegExp(`\\b${hostCName(h.op)}\\s*\\(`).test(objc)).map((h) => ({ name: hostCName(h.op), ins: h.ins.map((x) => x.k) }));
    // Its sound (C217): the C plays its blocks when the page listens; the
    // app asks for the microphone if the page names one, and carries the
    // recordings it names from the program's folder, as build-web does.
    const sound = c.includes("ters_sound_play(") ? {
      mic: nodesOfKindIn(p.code.nodes, "ref").some((n) => n.kind === "ref" && n.target === HTML_V.microphone),
      files: Object.fromEntries(recordings(p.code).filter((f) => statSync(path).isDirectory() && existsSync(join(path, f))).map((f) => [f, new Uint8Array(readFileSync(join(path, f)))])),
    } : undefined;
    for (const [file, x] of Object.entries(windows ? windowsAppFolder(p.title, c, sound, baked) : macos ? macosAppFolder(p.title, c, sound, baked) : ios ? iosAppFolder(p.title, c, objc, iosViews, sound) : nativeAppFolder(p.title, c, java, sound))) {
      mkdirSync(dirname(join(out, file)), { recursive: true });
      writeFileSync(join(out, file), x);
    }
    if (windows) process.stderr.write(`ters: wrote ${out}/; build the app there with MinGW-w64's gcc: build.bat on Windows, sh build.sh elsewhere (see ${out}/README.md)\n`);
    else if (macos) process.stderr.write(`ters: wrote ${out}/; build the app there on a Mac with: sh build.sh (see ${out}/README.md)\n`);
    else process.stderr.write(ios ? `ters: wrote ${out}/; build the simulator's app there on a Mac with: sh build.sh (see ${out}/README.md)\n` : `ters: wrote ${out}/; build the APK there with: gradle assembleDebug (see ${out}/README.md)\n`);
    break;
  }
  case "render": {
    const named = loaded.own.find((d) => loaded.names[d] === mainName) ?? fail(`${loaded.title} has no definition named ${mainName}`);
    // Stored as `ters compile` stores it, with the sound as the root (C137
    // s1), compiled or not, so the evaluator plays what is compiled (C197).
    const p = defined < 0 ? represented(loaded, named, true, false, true) : loaded, def = named;
    // Checked as written: stored, its blocks may be arrays (C196).
    if (loaded.info.errors.length) fail(`${loaded.title} has errors; ters check lists them`);
    const problem = audioProblem(loaded.info, def, loaded.names);
    if (problem) fail(`${mainName} can't be a sound: ${problem}`);
    const option = (flag: string) => { const at = rest.indexOf(flag); if (at < 0) return undefined; const v = rest[at + 1] ?? fail(`${flag} needs a value`); rest.splice(at, 2); return v; };
    const out = option("-o"), size = Number(option("--block") ?? BLOCK), compiled = rest.includes("--compiled");
    // With no WAV file, so many seconds of silence in (--seconds, at
    // --rate): a sound with no input, such as a metronome (L268).
    const seconds = option("--seconds"), rate = option("--rate");
    const input = rest.find((a) => !a.startsWith("--"));
    if (!Number.isInteger(size) || size < 2 || size % 2) fail("--block takes an even number of samples, 2 or more");
    let wav: { rate: number; samples: ArrayLike<number> };
    if (input === undefined) {
      if (seconds === undefined) fail("render needs a WAV file to play the sound over, or --seconds for silence");
      const r = Number(rate ?? RATE), n = Number(seconds) * r;
      if (!(r > 0) || !Number.isInteger(r)) fail("--rate takes a whole number of samples a second");
      if (!(n >= 0)) fail("--seconds takes a number of seconds");
      wav = { rate: r, samples: new Float64Array(Math.round(n)) };
    } else {
      if (seconds !== undefined || rate !== undefined) fail("--seconds and --rate are for a render without a WAV file");
      try { wav = readWav(readFileSync(input)); } catch (e) { fail(`${input}: ${(e as Error).message}`); }
    }
    // --compiled: the core IR's JavaScript (C137d3). A sound in stereo
    // (L270) plays a file's first two channels (a mono file on both) and
    // writes two.
    const way = compiled ? "core" : "evaluator";
    const stereo = soundStereo(loaded.info, def);
    const chans = (wav as { channels?: ArrayLike<number>[] }).channels;
    const played = stereo
      ? playStereoBlocks(await stereoSoundOf(p, def, way), wav.samples, chans?.[1] ?? wav.samples, size, wav.rate)
      : playBlocks(await soundOf(p, def, way), wav.samples, size, wav.rate);
    const to = out ?? (input ?? mainName).replace(/(\.wav)?$/i, ".out.wav");
    writeFileSync(to, writeWav({ rate: wav.rate, samples: played.out, channels: "right" in played ? [played.out, played.right as Float64Array] : undefined }));
    if (played.silent.length) process.stderr.write(`ters: ${played.silent.length} block${played.silent.length === 1 ? "" : "s"} played silence, the first (block ${played.silent[0].block}) because ${played.silent[0].why}\n`);
    process.stderr.write(`ters: wrote ${to}, ${(wav.samples.length / wav.rate).toFixed(2)} s at ${wav.rate} Hz\n`);
    break;
  }
  case "qasm": {
    // The named function as a reversible circuit in OpenQASM 3 (C210,
    // compiler/src/qasm.ts): its Ints `--bits` wide, uncomputed after.
    const named = p.own.find((d) => p.names[d] === mainName) ?? fail(`${p.title} has no definition named ${mainName}`);
    if (p.info.errors.length) fail(`${p.title} has errors; ters check lists them`);
    const b = rest.indexOf("--bits"), bits = b >= 0 ? Number(rest[b + 1]) : 8;
    if (!Number.isInteger(bits) || bits < 1 || bits > 64) fail("--bits needs a whole number from 1 to 64");
    const u = rest.indexOf("--unroll"), unroll = u >= 0 ? Number(rest[u + 1]) : undefined;
    if (unroll !== undefined && (!Number.isInteger(unroll) || unroll < 0)) fail("--unroll needs a whole number, 0 or more");
    const { printQasm } = await import("../../compiler/src/qasm.ts");
    const lambda = p.code.nodes[(p.code.nodes[named] as { body?: Id }).body ?? ""] as { params?: Id[] } | undefined;
    let q: string;
    try { q = printQasm(lowerScalar(p.code, p.info, p.names, [named], { shader: true }), named, bits, (lambda?.params ?? []).map((x) => p.names[x] ?? x), { unroll }).text; } catch (e) { fail(`${mainName} has no circuit: ${(e as Error).message}`); }
    const o = rest.indexOf("-o");
    if (o >= 0) writeFileSync(rest[o + 1] ?? fail("-o needs a file"), q); else process.stdout.write(q);
    break;
  }
  // `choices` is its name before 2026-11-23.
  case "decisions": case "choices": {
    // With --measure (L280d), main run as written with the arguments
    // after it, its types' jobs counted; else the measured entries kept.
    const m = rest.indexOf("--measure");
    let measured = measuredIn(writtenChoices);
    if (m >= 0 && staticPage) {
      // A page (L280d): drawn into a document of no browser, then given
      // its frames, or with --replay the events a run of it logged.
      const args = rest.slice(m + 1), f = args.indexOf("--frames"), frames = f >= 0 ? Number(args[f + 1]) : 120, counting = measuring(loaded, main, p.picks ?? []);
      if (!Number.isInteger(frames) || frames < 0) fail("--frames needs a whole number, 0 or more");
      const { showPage } = await import("../src/lang/page.ts"), { fakeDoc } = await import("../src/lang/fake-dom.ts");
      const kept = new Map<string, string>(), store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k), get length() { return kept.size; }, key: (i: number) => [...kept.keys()][i] ?? null };
      // Its clock 60 frames a second, from a fixed time, however long a
      // frame takes here.
      let next: (() => void)[] = [], at = Date.UTC(2026, 0, 1);
      // Its frame handlers' frames (html.ts everyFrame) from the same.
      const raf = (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
      (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = (g: (ms: number) => void) => { next.push(() => g(at)); return 0; };
      try {
        const page = showPage({ code: loaded.code, info: loaded.info, names: loaded.names, main, program: mainName, doc: fakeDoc(), store, console: { log() {}, error() {} }, frame: (g) => next.push(g), time: () => at, measure: counting.measure, ...(replay ? { replay } : {}) });
        (page.root as { connected?: boolean }).connected = true;
        for (let i = 0; !replay && i < frames && next.length; i++) { const now = next; next = []; at += 1000 / 60; for (const g of now) g(); }
        page.stop();
      } catch (e) { fail(`the run to measure stopped: ${(e as Error).message}`); } finally { (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = raf; }
      measured = counting.lines(args, replay ? "the events of its log" : `${frames} ${frames === 1 ? "frame" : "frames"}`);
    } else if (m >= 0) {
      const args = rest.slice(m + 1), counting = measuring(loaded, main, p.picks ?? []);
      try { runProgram(loaded.code, loaded.info, main, args, { print: () => {}, names: loaded.names, world: world(), hosts, measure: counting.measure }); } catch (e) { fail(`the run to measure stopped: ${(e as Error).message}`); }
      measured = counting.lines(args);
    }
    writeFileSync(choicesFile, choicesText(mainName, heldAndPicked(writtenChoices, [...choiceLines(loaded, main, p.picks ?? []), ...scheduleLines(p, main), ...await places(p, main), ...cPlaces(main), ...(staticPage ? bakeLines((await bakedHere(p, main)).weighed) : []), ...measured].sort())));
    // What was just measured picked from: the picks above read the
    // measurements written before, so they are made again from these.
    const was = measuredIn(writtenChoices);
    if (m >= 0 && (was.length !== measured.length || was.some((l, i) => l !== measured[i]))) {
      const raw = process.argv.slice(2);
      execFileSync(process.execPath, [...process.execArgv, process.argv[1], ...raw.slice(0, raw.indexOf("--measure"))], { stdio: "inherit" });
      break;
    }
    console.log(`wrote ${choicesFile}`);
    break;
  }
  case "check": {
    for (const l of errorLines(p)) console.log(`error  ${l}`);
    // A part read that is always 0, a wrong grade (GRADES.md, L43e).
    const wrongGrades = p.info.errors.length ? [] : gradeMistakes(p.code, p.info, p.own);
    for (const g of wrongGrades) console.log(`error  ${p.names[g.def] ?? g.def}: ${g.message}`);
    for (const d of p.own) {
      const t = p.info.typeOf.get(d);
      console.log(`${p.names[d] ?? d} : ${t ? showTypeWithUnits(p.code, d, t, p.names) : "(a type)"}`);
    }
    // Drafts the same as a library definition or another draft, by hash
    // (SHARING.md §7): said, never merged, and not an error.
    for (const l of sameLines(p.code, p.names, LIBRARY)) console.log(`same   ${l}`);
    // How main stores each type the program writes representations for:
    // the compiler's choice, never the program's (REPRESENTATIONS.md).
    const start = p.own.find((d) => p.names[d] === mainName);
    for (const r of p.reps) for (const x of r.raised ?? []) console.log(raisedText(r, x, p.names));
    const rows = storedRows(p.code, p.own, p.reps);
    if (start && !p.info.errors.length) for (const of of new Set(rows.map((r) => r.of))) {
      const c = choose(p.code, start, rows.filter((r) => r.of === of));
      console.log(`${p.names[of] ?? of} is stored as ${c.rep.name}, the cheapest for the jobs ${mainName} uses`);
    }
    // The choices kept beside the program (L280a), against the picks made now.
    // A held entry the compiler, choosing alone, would pick otherwise is
    // said (L280c, rule 3), and kept.
    if (start && !p.info.errors.length && writtenChoices.length) {
      const now = represented(loaded, start, true);
      // A page's main as `ters decisions` reads it (entry): no C places.
      if (!pageProblem(p.info, start, p.names)) staticPage = true;
      for (const l of staleChoices(writtenChoices, [...choiceLines(loaded, start, now.picks ?? []), ...scheduleLines(now, start), ...await places(now, start), ...cPlaces(start)].sort())) console.log(l);
      if (heldHere.size || holdsPlaces) {
        const alone = represented({ ...loaded, held: undefined }, start, true);
        // Where the compiler alone would run the work held on the main thread.
        if (holdsPlaces) await onMainThread(NONE_HELD);
        const placedAlone = holdsPlaces ? [...await places(alone, start), ...cPlaces(start)] : [];
        if (holdsPlaces) await onMainThread(placesHeld);
        for (const l of heldWarnings(writtenChoices, [...choiceLines(loaded, start, alone.picks ?? []), ...placedAlone])) console.log(l);
      }
    }
    process.exitCode = p.info.errors.length || wrongGrades.length ? 1 : 0;
    break;
  }
  case "publish": {
    // The named definitions as the next versions in a module file (L110).
    const o = rest.indexOf("-o");
    const out = o >= 0 ? rest[o + 1] ?? fail("-o needs a file") : `${resolve(path).replace(/[\\/]$/, "").replace(/\.json$/, "")}.module.json`;
    const wanted = rest.filter((_, i) => o < 0 || (i !== o && i !== o + 1));
    const ki = wanted.indexOf("--key");
    const keyFile = ki >= 0 ? wanted.splice(ki, 2)[1] : undefined;
    if (!wanted.length) fail("publish needs the names of the definitions to publish");
    if (p.info.errors.length) fail(`${p.title} has errors; ters check says which`);
    const defs = wanted.map((n) => p.own.find((d) => p.names[d] === n) ?? fail(`${p.title} has no definition named ${n}`));
    const prev = existsSync(out) ? parseSaved<Module>(readFileSync(out, "utf8")) : null;
    // The decisions held about what it publishes go with it (L280i).
    const heldFile = [choicesPath(path), oldChoicesPath(path)].find((f) => existsSync(f));
    const held = heldFile ? readChoices(readFileSync(heldFile, "utf8")).filter((l) => l.startsWith(HELD)) : [];
    const r = publishVersion(prev, prev?.title ?? p.title, p.code, p.names, defs, LIBRARY.code, LIBRARY.pins, {}, held);
    if (!r.ok) fail(r.reason);
    const wrong = verify(r.module, LIBRARY.code);
    if (wrong) fail(`the module isn't what it says: ${wrong}`);
    writeFileSync(out, printSaved(r.module));
    const lineages = r.module.lineages ?? {};
    // Each new version said current in the module's log, signed (L114a).
    if (r.added.length) {
      const key = signingKey(keyFile);
      let log = readLogFile(out);
      for (const { lineage: l, version: v } of r.added) {
        const i = lineages[l].indexOf(v);
        log = append(log, key, { kind: "current", lineage: l, version: v, ...(i > 0 ? { was: lineages[l][i - 1] } : {}) });
      }
      writeFileSync(logFile(out), JSON.stringify(log, null, 2) + "\n");
    }
    for (const { lineage: l, version: v } of r.added) console.log(`${p.names[l] ?? r.module.names[v] ?? v}: version ${lineages[l].indexOf(v) + 1}, ${v}`);
    if (!r.added.length) console.log("nothing changed since the last publish");
    break;
  }
  case "upgrade":
  case "downgrade": {
    // The program onto its modules' newest versions (L111), or back to the
    // version before (L115), kept only if it still checks and its tests
    // pass. Every version it had stays in its store either way.
    const up = command === "upgrade";
    if (!statSync(path).isDirectory()) fail(`${command} takes a program folder, whose modules folder holds what it uses`);
    const store0 = programStore(path);
    const modules = [...programModules(path), ...(store0 ? [store0] : [])];
    if (!existsSync(join(path, "code.json"))) fail(`${path} has no program in it (no code.json)`);
    const own = parseSaved<Code>(readFileSync(join(path, "code.json"), "utf8"));
    let r: ReturnType<typeof upgradeOwn>;
    // What the modules' authors say in their logs (L114a): a used version
    // marked broken is said, and isn't moved to.
    const logs = moduleLogs(path, store0);
    const usedNow = new Set(nodeValues(own.nodes).flatMap(pointsAt));
    for (const [v, why] of Object.entries(logs.broken)) if (usedNow.has(v)) console.log(`warn   ${p.names[v] ?? v} (${v}) is marked broken by its author: ${why}`);
    let follows = store0?.follows ?? {};
    // --follow use=lineage (I9049): which lineage the program's uses of a
    // version two lineages share follow, said by the program's name for the
    // use and the module's name for the lineage, kept in the store.
    for (let i = rest.indexOf("--follow"); i >= 0; i = rest.indexOf("--follow", i + 1)) {
      const [use, line] = (rest[i + 1] ?? "").split("=").map((x) => x.trim());
      if (!use || !line) fail("--follow takes what the program calls a use and the lineage it follows, as name=lineage");
      const all = linesOf(modules);
      const lineName = (l: string) => modules.map((m) => m.named?.[l]?.at(-1) || m.names[all[l].at(-1)!]).find(Boolean) ?? l;
      const v = [...usedNow].find((d) => p.names[d] === use && lineagesOf(all, d).length) ?? fail(`${p.title} uses nothing named ${use} from its modules`);
      const ls = lineagesOf(all, v), l = ls.find((x) => lineName(x) === line) ?? fail(`${use} is a version of ${ls.map(lineName).sort().join(" and ")}, not of ${line}`);
      follows = { ...follows, ...Object.fromEntries(nodeValues(own.nodes).filter((n) => pointsAt(n).includes(v)).map((n) => [n.id, l])) };
    }
    if (up) { r = upgradeOwn(own, modules, p.names, new Set(Object.keys(logs.broken)), follows); follows = r.follows; }
    else {
      const name = rest.find((a) => !a.startsWith("--")) ?? fail("downgrade needs the name of what to move back");
      const used = new Set(nodeValues(own.nodes).flatMap(pointsAt));
      const current = [...used].find((d) => p.names[d] === name && store0 && lineagesOf(store0.lineages ?? {}, d).length) ?? fail(`${p.title} uses nothing named ${name} that its store has versions of`);
      // Along the lineage its uses follow (I9041).
      const said = new Set(nodeValues(own.nodes).filter((n) => pointsAt(n).includes(current)).map((n) => follows[n.id]).filter(Boolean));
      const back = previousVersion(store0!, current, said.size === 1 ? [...said][0] : undefined) ?? fail(`the store has no version of ${name} before this one${said.size > 1 ? " that all its uses follow" : ""}`);
      const pins = Object.assign({}, ...modules.map((m) => m.pins));
      const u = upgrade(merge(...modules.map((m) => m.code), own), current, back, pins, p.names);
      if (!u.ok) fail(`${name} can't go back: ${u.reason}`);
      const ids = new Set(nodeIds(own.nodes));
      r = { own: { nodes: Object.fromEntries(nodeEntries(u.code.nodes).filter(([id]) => ids.has(id))), defs: own.defs }, moved: [{ from: current, to: back, uses: u.uses }], refused: [], follows };
    }
    for (const x of r.refused) console.log(x.from === x.to ? `kept   ${p.names[x.from] ?? x.from}: ${x.reason}${/isn't known/.test(x.reason) ? ` (say which with --follow ${p.names[x.from] ?? x.from}=<lineage>)` : ""}` : `kept   ${p.names[x.from] ?? x.from}: the newest version can't take its place, ${x.reason}`);
    if (!r.moved.length) {
      // What its uses follow is kept even when nothing moved (I9041), so a
      // version a lineage shares later is still known as the one it took.
      if (up && JSON.stringify(follows) !== JSON.stringify(store0?.follows ?? {})) writeFileSync(join(path, "store.json"), printSaved(addToStore(store0, own, modules, follows)));
      if (!r.refused.length) console.log("nothing to upgrade");
      process.exitCode = r.refused.length ? 1 : 0;
      break;
    }
    const code = base(merge(...modules.map((m) => m.code), r.own));
    const info = infer(code, p.names, undefined, p.options as Options);
    if (info.errors.length) fail(`after the ${command}, ${info.errors.length} error${info.errors.length === 1 ? "" : "s"}:\n${info.errorLines(p).map((l) => `  ${l}`).join("\n")}\nnothing written`);
    const file = join(path, "examples.json");
    const saved = existsSync(file) ? savedFrom(JSON.parse(readFileSync(file, "utf8"))) : {};
    const failed = runTests(code, info, p.names, own.defs, saved, { world: nodeWorld(), hosts }).filter((t) => t.error || t.failures.length);
    if (failed.length) fail(`after the ${command}, ${failed.map((t) => t.name).join(", ")} fail${failed.length === 1 ? "s" : ""} (ters test says how); nothing written`);
    writeFileSync(join(path, "code.json"), printSaved(r.own));
    // Both versions into the store (SHARING.md §4b, L115).
    const stored = addToStore(addToStore(store0, own, modules, follows), r.own, modules, follows);
    // The authors' keys pinned the first time the program took a lineage.
    const authors = { ...logs.authors, ...(store0?.authors ?? {}) };
    writeFileSync(join(path, "store.json"), printSaved(Object.keys(authors).length ? { ...stored, authors } : stored));
    // The program's names stay its own (L112): the author's renames are
    // said once, and taken only with --take-names; going back takes the
    // names that version had.
    const namesFile = join(path, "names.default.json");
    const ownNames = existsSync(namesFile) ? JSON.parse(readFileSync(namesFile, "utf8")) as Names : {};
    const take = !up || rest.includes("--take-names");
    const nn = upgradeNames(r.moved, modules, ownNames, take);
    if (JSON.stringify(nn.names) !== JSON.stringify(ownNames)) writeFileSync(namesFile, printSaved(nn.names));
    if (up && nn.renamed.length) console.log(`names  the author renamed ${nn.renamed.map((x) => `${x.from} → ${x.to}`).join(", ")}: ${take ? "taken" : "your names kept (--take-names takes theirs)"}`);
    for (const m of r.moved) {
      const ls = linesOf(modules);
      const l = m.lineage ?? followed(ls, m.to);
      const n = l ? ls[l].indexOf(m.to) + 1 : 0;
      console.log(`moved  ${nn.names[m.to] ?? p.names[m.to] ?? m.to} to version ${n} (${m.uses} use${m.uses === 1 ? "" : "s"})`);
    }
    break;
  }
  case "hosts": {
    // --android: a hosts/android.java, for ters build-native-app (C204).
    process.stdout.write(rest.includes("--c") ? hostSkeletonC(p.code, p.names, p.own) : rest.includes("--android") ? hostSkeletonJava(p.code, p.names, p.own, "app.ters.page") : hostSkeleton(p.code, p.names, p.own));
    break;
  }
  case "test": {
    // Accepted answers first, then saved inputs (examples.json, the editor's Run), then small values.
    const file = join(path, "examples.json");
    const saved = existsSync(file) && statSync(path).isDirectory() ? savedFrom(JSON.parse(readFileSync(file, "utf8"))) : {};
    for (const l of errorLines(p)) console.log(`error  ${l}`);
    // A test whose key is kept isn't run again (T7c).
    const keys = p.info.errors.length ? new Map<Id, string>() : resultKeys(p.code, p.info, p.own, saved, evaluatorHash());
    const kept = rest.includes("--fresh") ? {} : readKept();
    const old = new Map(p.own.filter((d) => kept[keys.get(d) ?? ""]).map((d) => [d, { def: d, ...kept[keys.get(d)!], kept: true }]));
    // main's accepted answers on the program as ters run runs it, after the
    // chooser (T7e15e): numbers' main counts in Peano Nat as defined.
    const mainDef = p.own.find((d) => p.names[d] === mainName && (saved[d] ?? []).some((x) => x.main));
    let mains: Program | undefined;
    if (mainDef && !p.info.errors.length && defined < 0) { try { mains = representedOr(p, mainDef, true); } catch { /* as defined */ } }
    const ran = p.info.errors.length ? [] : runTests(p.code, p.info, p.names, p.own.filter((d) => !old.has(d)), saved, { world: nodeWorld(), hosts }, mains);
    const results = [...ran, ...old.values()].sort((a, b) => p.own.indexOf(a.def) - p.own.indexOf(b.def));
    if (ran.some((r) => keys.has(r.def))) {
      const now = readKept();
      for (const { def, ...r } of ran) if (keys.has(def)) now[keys.get(def)!] = r;
      writeKept(now);
    }
    for (const r of results) {
      if (r.error) console.log(`✗ ${r.name}: ${r.error}`);
      else if (!r.failures.length) console.log(`✓ ${r.name} (${r.cases} case${r.cases === 1 ? "" : "s"}${"kept" in r ? ", unchanged since it last ran" : ""})`);
      for (const f of r.failures.slice(0, 3)) console.log(`✗ ${r.name}(${f.inputs.join(", ")}): ${f.what.join("; ")}`);
      if (r.failures.length > 3) console.log(`  … and ${r.failures.length - 3} more`);
    }
    // --compiled: the accepted answers again, compiled to JavaScript through
    // the core IR, which must give them too (T7e), and each test, run
    // compiled under a handler of its Check (T7e2); a definition that
    // doesn't lower is said, not failed.
    const again = rest.includes("--compiled") && !p.info.errors.length ? [...compiledAnswers(p, saved), ...compiledChecks(p, saved), ...compiledMains(mains ?? p, saved)] : [];
    for (const r of again) {
      if (r.skipped) console.log(`– ${r.name} compiled: not checked, it ${r.skipped}`);
      else if (r.error) console.log(`✗ ${r.name} compiled: ${r.error}`);
      else if (!r.failures.length) console.log(`✓ ${r.name} compiled (${r.cases} case${r.cases === 1 ? "" : "s"})`);
      for (const f of r.failures.slice(0, 3)) console.log(`✗ ${r.name} compiled(${f.inputs.join(", ")}): ${f.what.join("; ")}`);
    }
    // The program's own representations: each job agrees with its type's through meaning (L108d).
    const laws = p.info.errors.length ? [] : representationLaws(p.code, p.info, p.names, p.reps);
    for (const l of laws) {
      if (!l.failures.length) console.log(`✓ ${l.rep}'s ${l.job} agrees through its meaning (${l.cases} case${l.cases === 1 ? "" : "s"})`);
      for (const f of l.failures.slice(0, 3)) console.log(`✗ ${l.rep}'s ${l.job}(${f.inputs.join(", ")}): ${f.what}`);
      if (l.failures.length > 3) console.log(`  … and ${l.failures.length - 3} more`);
    }
    // The program's own embeddings keep + − · and < (L208b).
    const near = LIBRARY.code.defs.find((d) => LIBRARY.names[d] === "near");
    const embedded = p.info.errors.length ? [] : embeddingLaws(p.code, p.info, p.names, new Set(p.own), near);
    for (const l of embedded) {
      if (l.error) console.log(`✗ ${l.name}: ${l.error}`);
      else if (!l.failures.length) console.log(`✓ ${l.embedding} keeps ${l.law} (${l.cases} case${l.cases === 1 ? "" : "s"})`);
      for (const f of l.failures.slice(0, 3)) console.log(`✗ ${l.embedding} doesn't keep ${l.law} at ${f.inputs.join(", ")}`);
    }
    laws.push(...embedded.map((l) => ({ rep: l.embedding, job: l.law, cases: l.cases, failures: l.error ? [{ inputs: [], what: l.error }] : l.failures.map((f) => ({ inputs: f.inputs, what: f.what.join("; ") })) })));
    if (!results.length && !laws.length && !p.info.errors.length) console.log("no tests: a test is a definition that performs Check (expect), or an accepted answer in examples.json");
    process.exitCode = p.info.errors.length || [...results, ...again].some((r) => r.error || r.failures.length) || laws.some((l) => l.failures.length) ? 1 : 0;
    break;
  }
  default:
    fail(`unknown command ${command}\n${USAGE}`);
}
