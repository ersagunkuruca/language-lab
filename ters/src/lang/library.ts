// The modules every program is loaded with, on top of the builtins and std.
// Browser-safe (the editor uses it), so modules come in as JSON imports,
// their literals' digits read as values (saved.ts).

import prelude0 from "../../library/prelude.json" with { type: "json" };
import vectors0 from "../../library/vectors.json" with { type: "json" };
import html0 from "../../library/html.json" with { type: "json" };
import trees0 from "../../library/trees.json" with { type: "json" };
import steady0 from "../../library/steady.json" with { type: "json" };
import cases0 from "../../library/cases.json" with { type: "json" };
import numbers0 from "../../library/numbers.json" with { type: "json" };
import signals0 from "../../library/signals.json" with { type: "json" };
import tunings0 from "../../library/tunings.json" with { type: "json" };
import sounds0 from "../../library/sounds.json" with { type: "json" };
import spaces0 from "../../library/spaces.json" with { type: "json" };
import { readSaved } from "../saved.ts";
import { merge, type Code, type Id, nodeEntries, nodeIds } from "../model.ts";
import { fillLater } from "./ports.ts";
import { WHOLE_LITERALS } from "./infer.ts";
import { INT_CASES } from "./int-cases-ids.ts";
import { layer, type Comments, type Names } from "../presentation.ts";
import { prelude, preludeNames } from "../prelude.ts";
import { adopt, library, type Module } from "./modules.ts";
import { checkOnce } from "./infer.ts";
import { SMART, std, stdNames } from "./std.ts";
import { NOTES } from "./notes.ts";
import { declarePureHosts } from "./hosts.ts";
import { LIBRARY_HOSTS } from "../../library/hosts.ts";

export const PRELUDE = readSaved(prelude0) as unknown as Module;
export const VECTORS = readSaved(vectors0) as unknown as Module;
export const HTML_MODULE = readSaved(html0) as unknown as Module;
// The trees for Map and Set: nothing offered, only representation rows
// (map-tree.ts).
export const TREES = readSaved(trees0) as unknown as Module;
// sin, cos, exp and log with the same bits everywhere (steady-source.ts).
export const STEADY = readSaved(steady0) as unknown as Module;
// uppercase and lowercase over the Unicode case tables, for the targets
// with no host to ask (cases-source.ts, L214e2).
export const CASES = readSaved(cases0) as unknown as Module;
// The number types written in the language (numbers-source.ts, L207):
// Dual so far.
export const NUMBERS = readSaved(numbers0) as unknown as Module;
// The numbers module's types and their one case, by name (their ids are
// their hashes): the first of each kind and name.
const numbersNamed = new Map<string, Id>();
for (const d of nodeIds(NUMBERS.code.nodes)) { const k = `${NUMBERS.code.nodes[d].kind} ${NUMBERS.names[d]}`; if (NUMBERS.names[d] !== undefined && !numbersNamed.has(k)) numbersNamed.set(k, d); }
const numbersNode = (kind: string, name: string) => numbersNamed.get(`${kind} ${name}`)!;
export const DUAL_V = numbersNode("variant", "dual"), DUAL_TYPE = numbersNode("def", "Dual");
export const COMPLEX_V = numbersNode("variant", "complex");
export const COMPLEX_TYPE = numbersNode("def", "Complex");
export const FIXED_V = numbersNode("variant", "fixed"), FIXED_TYPE = numbersNode("def", "Fixed");
export const RATIO_V = numbersNode("variant", "ratio"), RATIONAL_TYPE = numbersNode("def", "Rational");
// Its case is private (L207f4): a program makes a fraction this way.
SMART[RATIO_V] = "fraction or as fraction";
// Float32 (L286): a value is made by as float32 or a literal, which round.
export const FLOAT32_V = numbersNode("variant", "float32"), FLOAT32_TYPE = numbersNode("def", "Float32");
SMART[FLOAT32_V] = "as float32";
// std's Nat (L249): zero | succ(pred: Nat), stored as an Int by default.
export const NAT_TYPE = numbersNode("def", "Nat"), NAT_V = { zero: numbersNode("variant", "zero"), succ: numbersNode("variant", "succ") } as const;
WHOLE_LITERALS.add(NAT_TYPE);
Object.assign(INT_CASES, { type: numbersNode("def", "Int as data"), from: numbersNode("variant", "from"), minus: numbersNode("variant", "minus one minus"), fromFn: numbersNode("def", "from (Int)"), minusFn: numbersNode("def", "minus one minus (Int)"), natural: numbersNode("def", "natural") });
export const MAT_V = { 2: numbersNode("variant", "mat2"), 3: numbersNode("variant", "mat3"), 4: numbersNode("variant", "mat4") } as const;
// FFT, windows, correlation and peaks on the numbers module's Complex
// (signals-source.ts, L272).
export const SIGNALS = readSaved(signals0) as unknown as Module;
// Tunings, cents and a tuner's reading (tunings-source.ts, L273).
export const TUNINGS = readSaved(tunings0) as unknown as Module;
// A sound as a WAV file and back (sound-files-source.ts, L271b).
export const SOUNDS = readSaved(sounds0) as unknown as Module;
// What is only partly known, held as a value (spaces-source.ts, L424c).
export const SPACES = readSaved(spaces0) as unknown as Module;
SMART[nodeIds(SPACES.code.nodes).find((d) => SPACES.code.nodes[d].kind === "variant")!] = "space where";
export const MODULES: Module[] = [PRELUDE, VECTORS, HTML_MODULE, TREES, STEADY, CASES, NUMBERS, SIGNALS, TUNINGS, SOUNDS, SPACES];
export const CORE: Code = merge(prelude, std);
// Every program is checked on top of the library, so the trees (about
// 1,500 nodes nobody edits) aren't in it: they're merged in only when a
// representation of theirs is chosen (library-reps.ts). In it, each check
// in the editor walked them, the palette once per candidate (4 to 5 times
// slower, C53).
const lib = library(CORE, layer<Names>(preludeNames, stdNames), MODULES.filter((m) => m !== TREES));
// The builtins' and std's plain notes (notes.ts) beside the modules' own.
// reps: the trees' rows, then the modules' (Nat's, the numbers module's).
export const LIBRARY = { ...lib, comments: { ...NOTES, ...lib.comments }, reps: [...(TREES.representations ?? []), ...lib.reps] };
// The library's host ways for its pure definitions, by id (L206).
export const UNHOSTED = declarePureHosts(LIBRARY_HOSTS, LIBRARY.code.defs, LIBRARY.names);
// Checked once, under every program that leaves it as it is (L216); and
// so is the copy the compilers read, its uses with no body filled (C161).
const filledLib = fillLater(LIBRARY.code);
checkOnce(LIBRARY.code, LIBRARY.names, () => [filledLib()]);

// A program's own part: what isn't in the library.
export const ownPart = (code: Code): Code => ({
  nodes: Object.fromEntries(nodeEntries(code.nodes).filter(([id]) => !LIBRARY.code.nodes[id])),
  defs: code.defs.filter((d) => !LIBRARY.code.nodes[d]),
});

// A program's own code with its copies of library definitions replaced by
// the library's (modules.ts, adopt).
export function adoptLibrary(own: Code, names: Names, comments: Comments = {}): { code: Code; names: Names; comments: Comments; adopted: Id[] } {
  const r = adopt(merge(LIBRARY.code, own), names, LIBRARY, comments);
  return { ...r, code: ownPart(r.code) };
}
