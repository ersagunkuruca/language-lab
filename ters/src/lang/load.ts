// Loading a typed program: its code.json on top of the builtins, the
// standard library and the modules (library.ts), with their names
// underneath its own, and their pins and hidden helpers for the checker.

import { join } from "node:path";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { merge, onLayer, type Code, type Id } from "../model.ts";
import { layer, type Names, type Presentation, type Style } from "../presentation.ts";
import { STYLES } from "../styles.ts";
import type { Options } from "./infer.ts";
import type { Pins } from "./signatures.ts";
import { LIBRARY, NUMBERS, PRELUDE, TREES } from "./library.ts";
import { ProgramFileError, readJsonFile, readSaved } from "../saved.ts";
import { verify, type Module } from "./modules.ts";
// The library's check kept on disk between processes (I193).
import "./library-store.ts";

// A saved file, its number literals' digits read as values (saved.ts).
const read = <T>(path: string, fallback: T): T => (existsSync(path) ? readSaved(readJsonFile<T>(path, readFileSync(path, "utf8"))) : fallback);

// The library as a program's layer, its names and the checker's options:
// in base.ts, which the browser reaches too (carried-reps.ts).
import { base, baseNames, checkOptions } from "./base.ts";
export { base, baseNames, checkOptions };

// The checker's options for a program with pins of its own (signatures.ts):
// a folder's signatures.json, a saved file's `signatures`.
export const optionsWith = (pins: Pins | undefined): Options => (pins && Object.keys(pins).length ? { ...checkOptions, pins: { ...LIBRARY.pins, ...pins } } : checkOptions);

// The modules a program folder uses beyond the library: every file in its
// `modules` folder, such as `ters publish` writes (SHARING.md, L111), each
// checked to be what it says.
export function programModules(dir: string): Module[] {
  const at = join(dir, "modules");
  if (!existsSync(at)) return [];
  return readdirSync(at).filter((f) => f.endsWith(".json") && !f.endsWith(".log.json")).sort().map((f) => readModule(join(at, f), `modules/${f}`));
}
const readModule = (path: string, shown: string): Module => {
  const m = readSaved(readJsonFile<Module>(path, readFileSync(path, "utf8")));
  const wrong = verify(m, LIBRARY.code);
  if (wrong) throw new ProgramFileError(`${shown}: ${wrong}`);
  return m;
};
// The program's store (SHARING.md §4b, L115): every version it has used,
// kept with it, so it opens when a module's file is gone.
export function programStore(dir: string): Module | null {
  const at = join(dir, "store.json");
  return existsSync(at) ? readModule(at, "store.json") : null;
}

// A program folder's own definitions: none where it has no code.json yet.
export function ownCode(dir: string): Code {
  const at = join(dir, "code.json"), own = read<Code>(at, { nodes: {}, defs: [] });
  if (!own || typeof own.nodes !== "object" || !own.nodes || !Array.isArray(own.defs)) throw new ProgramFileError(`${at} isn't a program: it has no nodes and defs`);
  return own;
}

export function loadProgram(dir: string, style = "blocks") {
  // A folder that isn't there is a mistake, not an empty program: read
  // relative to another working directory, a test found no laws (I297).
  if (!existsSync(dir)) throw new ProgramFileError(`no such program folder: ${dir}`);
  const own = ownCode(dir);
  const store = programStore(dir);
  const modules = [...programModules(dir), ...(store ? [store] : [])];
  // Its own pins, beside code.json as the editor's file keeps them (L173c),
  // over its modules'.
  const pins = { ...Object.assign({}, ...modules.map((m) => m.pins)), ...read<Pins>(join(dir, "signatures.json"), {}) } as Pins;
  const code = base(modules.length ? merge(...modules.map((m) => m.code), own) : own);
  // A program with name layers of its own and no default (quadratic: short
  // and descriptive) reads in its short names, as the editor opens it.
  const pres: Presentation = {
    names: baseNames(...modules.map((m) => m.names), read<Names>(join(dir, existsSync(join(dir, "names.default.json")) ? "names.default.json" : "names.short.json"), {})),
    comments: { ...LIBRARY.comments, ...read(join(dir, "comments.json"), {}) },
    hints: read(join(dir, "hints.json"), {}),
    style: STYLES[style] ?? { view: "blocks", notation: {} },
  };
  // Finding a def by name is a search through a names layer, which is all
  // an entry point is. The program's own definitions first, then the
  // modules'.
  const named = (name: string): Id => {
    const id = own.defs.find((d) => pres.names[d] === name) ?? code.defs.find((d) => pres.names[d] === name);
    if (!id) throw new Error(`no definition named ${name}`);
    return id;
  };
  // A module's helpers are hidden, as the library's are.
  const offered = new Set(modules.flatMap((m) => m.exports));
  const hidden = modules.flatMap((m) => m.code.defs.filter((d) => !offered.has(d)));
  const options = optionsWith(pins);
  return { code, own, pres, named, pins, modules, options: hidden.length ? { ...options, hidden: new Set([...(options.hidden ?? []), ...hidden]) } : options };
}
