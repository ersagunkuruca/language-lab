// The WebAssembly runtime for Int and Text (docs/design/targets/WASM.md, stage
// W3): small functions written in WebAssembly's own text format, one
// instruction per line, which wasm.ts adds to a module that uses them.
// A tiny assembler turns each line into bytes, so the text a module prints
// is exactly what runs.
//
// Text is an immutable UTF-8 byte array, `(array (mut i8))` (mutable only
// while it's being filled). A character position counts characters, so a
// position is found by walking from the start, as std.ts does for text
// outside the Basic Multilingual Plane; UTF-8's byte order is code-point
// order, so comparing is comparing bytes. An Int is an i31, an i64 in a
// $big, or past that a $huge of 32-bit limbs (W5b); the int64.* functions
// compute on the i64 and trap when the answer doesn't fit, and the int.*
// natives take the limbs then.
//
// The functions match std.ts and text.ts: slice clamps, split is
// JavaScript's (non-overlapping, left to right), show is std.ts's show.

import { MATH } from "./wasm-math.ts";
import { SITES, STOPS } from "./stops.ts";

// A value type, as the runtime functions name them: `text` is a
// reference to a Text (a , I222), `raw` to a plain byte array,
// `list` to a List Text of the module.
// `option` an Optional Text, and `void` a result of nothing.
// `int` an Int (W5): an i31 while it fits in 31 bits, a $big, a $huge;
// `i64` a plain machine word, which the functions below compute with.
// `mag` a big Int's magnitude, an array of 32-bit limbs.
// An array function's (C66) own types: the view, its item, its buffer and the buffer's items.
export type VT = "i32" | "i64" | "int" | "mag" | "f64" | "text" | "raw" | "list" | "option" | "void" | "array" | "item" | "buf" | "items" | "note" | "table" | "key" | "value" | "tstore" | "tkeys" | "tvals" | "tst" | "tpath";

export interface RtFn {
  name: string;
  params: [string, VT][];
  result: VT;
  locals: [string, VT][];
  body: string;
  // Types and functions it refers to besides the text array, and imports.
  uses: string[];
  // The list type `list` stands for, by key (List Text when not given).
  list?: string;
  // An array function's copy (C66): the Array type it is for, by its
  // place in CoreIR.arrays (`array.push.a0`); `list` is then List of its items.
  array?: number;
  // A table function's copy (C63j, wasm-table.ts): the table type, by its
  // place in CoreIR.tables, and the types its body names besides.
  table?: number;
  types?: Record<string, unknown>;
  // A builtin with no answer or one (Choice): it gives its answer and a
  // status, 0 for an answer and 1 for none, as the module's own
  // one-answer functions do (wasm.ts).
  partial?: true;
  // Takes and gives its Ints as they are (int.of …); any other function
  // with an Int is written on i64s and called through a wrapper.
  native?: true;
}

// Immediates each instruction takes.
type Imm = "local" | "func" | "type" | "label" | "labels" | "i32" | "i64" | "f64" | "bt" | "u" | "global";
const OPS: Record<string, [number[], Imm[]]> = {
  "unreachable": [[0x00], []], "block": [[0x02], ["bt"]], "loop": [[0x03], ["bt"]], "if": [[0x04], ["bt"]], "else": [[0x05], []], "end": [[0x0b], []],
  "br": [[0x0c], ["label"]], "br_if": [[0x0d], ["label"]], "br_table": [[0x0e], ["labels"]], "return": [[0x0f], []], "call": [[0x10], ["func"]], "drop": [[0x1a], []], "select": [[0x1b], []],
  "local.get": [[0x20], ["local"]], "local.set": [[0x21], ["local"]], "local.tee": [[0x22], ["local"]],
  "i32.const": [[0x41], ["i32"]], "i64.const": [[0x42], ["i64"]], "f64.const": [[0x44], ["f64"]],
  "i32.eqz": [[0x45], []], "i32.eq": [[0x46], []], "i32.ne": [[0x47], []], "i32.lt_s": [[0x48], []], "i32.lt_u": [[0x49], []], "i32.gt_s": [[0x4a], []], "i32.gt_u": [[0x4b], []],
  "i32.le_s": [[0x4c], []], "i32.le_u": [[0x4d], []], "i32.ge_s": [[0x4e], []], "i32.ge_u": [[0x4f], []],
  "i64.eqz": [[0x50], []], "i64.eq": [[0x51], []], "i64.ne": [[0x52], []], "i64.lt_s": [[0x53], []], "i64.gt_s": [[0x55], []], "i64.le_s": [[0x57], []], "i64.ge_s": [[0x59], []],
  "f64.eq": [[0x61], []], "f64.ne": [[0x62], []], "f64.lt": [[0x63], []], "f64.gt": [[0x64], []], "f64.le": [[0x65], []], "f64.ge": [[0x66], []],
  "i32.add": [[0x6a], []], "i32.sub": [[0x6b], []], "i32.mul": [[0x6c], []], "i32.div_u": [[0x6e], []], "i32.rem_u": [[0x70], []], "i32.and": [[0x71], []], "i32.or": [[0x72], []], "i32.xor": [[0x73], []],
  "i64.add": [[0x7c], []], "i64.sub": [[0x7d], []], "i64.mul": [[0x7e], []], "i64.div_s": [[0x7f], []], "i64.div_u": [[0x80], []], "i64.rem_s": [[0x81], []], "i64.rem_u": [[0x82], []],
  "i64.and": [[0x83], []], "i64.or": [[0x84], []], "i64.xor": [[0x85], []], "i64.shl": [[0x86], []], "i64.shr_s": [[0x87], []], "i64.shr_u": [[0x88], []],
  "i64.lt_u": [[0x54], []], "i64.gt_u": [[0x56], []], "i64.le_u": [[0x58], []], "i64.ge_u": [[0x5a], []],
  "i64.reinterpret_f64": [[0xbd], []], "f64.reinterpret_i64": [[0xbf], []], "f32.reinterpret_i32": [[0xbe], []], "f64.convert_i64_u": [[0xba], []], "i32.shl": [[0x74], []], "i32.clz": [[0x67], []], "i32.shr_u": [[0x76], []], "i32.shr_s": [[0x75], []], "i32.div_s": [[0x6d], []], "i32.rem_s": [[0x6f], []],
  "f64.sqrt": [[0x9f], []], "f64.convert_i32_s": [[0xb7], []], "i32.trunc_f64_s": [[0xaa], []],
  "f64.abs": [[0x99], []], "f64.neg": [[0x9a], []], "f64.floor": [[0x9c], []], "f64.add": [[0xa0], []], "f64.sub": [[0xa1], []], "f64.mul": [[0xa2], []], "f64.div": [[0xa3], []],
  "i32.wrap_i64": [[0xa7], []], "i64.extend_i32_s": [[0xac], []], "i64.extend_i32_u": [[0xad], []], "i64.trunc_f64_s": [[0xb0], []], "f64.convert_i64_s": [[0xb9], []], "f32.demote_f64": [[0xb6], []], "f64.promote_f32": [[0xbb], []],
  // Linear memory (WASI's buffers), aligned naturally, at offset 0.
  "i32.load": [[0x28, 0x02, 0x00], []], "i64.load": [[0x29, 0x03, 0x00], []], "i32.load8_u": [[0x2d, 0x00, 0x00], []],
  "i32.store": [[0x36, 0x02, 0x00], []], "i32.store8": [[0x3a, 0x00, 0x00], []], "memory.size": [[0x3f, 0x00], []], "memory.grow": [[0x40, 0x00], []],
  "f64.load": [[0x2b, 0x03, 0x00], []], "f64.store": [[0x39, 0x03, 0x00], []], "i64.store": [[0x37, 0x03, 0x00], []],
  "i32.trunc_sat_f64_s": [[0xfc, 0x02], []], "i32.trunc_sat_f64_u": [[0xfc, 0x03], []], "i64.trunc_sat_f64_s": [[0xfc, 0x06], []], "i32.rotl": [[0x77], []], "f64.convert_i32_u": [[0xb8], []], "global.get": [[0x23], ["global"]], "global.set": [[0x24], ["global"]],
  "ref.is_null": [[0xd1], []], "ref.eq": [[0xd3], []], "ref.null": [[0xd0], ["type"]],
  "ref.test": [[0xfb, 0x14], ["type"]], "ref.i31": [[0xfb, 0x1c], []], "i31.get_s": [[0xfb, 0x1d], []],
  "struct.new": [[0xfb, 0x00], ["type"]], "struct.get": [[0xfb, 0x02], ["type", "u"]], "struct.set": [[0xfb, 0x05], ["type", "u"]], "ref.cast": [[0xfb, 0x16], ["type"]],
  "array.new_default": [[0xfb, 0x07], ["type"]], "array.new_fixed": [[0xfb, 0x08], ["type", "u"]], "array.get_u": [[0xfb, 0x0d], ["type"]], "array.get": [[0xfb, 0x0b], ["type"]], "array.new": [[0xfb, 0x06], ["type"]],
  "array.set": [[0xfb, 0x0e], ["type"]], "array.len": [[0xfb, 0x0f], []], "array.copy": [[0xfb, 0x11], ["type", "type"]], "array.fill": [[0xfb, 0x10], ["type"]],
};

export interface Resolve {
  // A type by name ($bytes, $list, $list.cons …), as an index.
  type(name: string): number;
  func(name: string): number;
  // A global by name (`reason`).
  global(name: string): number;
  // A memory by name, and where its addresses start in memory 0: $math
  // (wasm-math.ts) sits in WASI's memory, above the fixed area (C193).
  memory(name: string): { index: number; base: number };
  // An address by name, as `i32.const @buf+16`: WASI's buffer.
  at(name: string): number;
  // A block type or local type: bytes and text.
  valtype(t: VT): { bytes: number[]; text: string };
}

const ABSTRACT: Record<string, number> = { i31: -20, eq: -19 };
const u = (n: number): number[] => { const out: number[] = []; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; out.push(b); } while (n); return out; };
const sLeb = (n: bigint): number[] => {
  const out: number[] = [];
  for (;;) { const b = Number(n & 0x7fn); n >>= 7n; if ((n === 0n && !(b & 0x40)) || (n === -1n && b & 0x40)) { out.push(b); return out; } out.push(b | 0x80); }
};

// The function's code (locals and body) as bytes, and its text.
// `at`: the locals of a caller its parameters are, for inlined (G3g).
export function assemble(f: RtFn, r: Resolve, at?: number[]): { code: number[]; wat: string } {
  const names = [...f.params, ...f.locals].map(([n]) => n);
  const out: number[] = [];
  const lines = f.body.split("\n").map((l) => l.replace(/;;.*/, "").trim().replace(/@(\w+)(?:\+(\d+))?/g, (_, n: string, k?: string) => String(r.at(n) + Number(k ?? 0)))).filter(Boolean);
  for (const line of lines) {
    const [op, ...args] = line.split(/\s+/);
    const spec = OPS[op];
    if (!spec) throw new Error(`${f.name}: no instruction ${op}`);
    // A load or store naming its memory and offset: `f64.load $math 8`.
    if (args.length === 2 && /\.(load|store)/.test(op)) {
      const [code, align] = spec[0], { index: m, base } = r.memory(args[0].slice(1));
      out.push(code, m ? align | 0x40 : align, ...(m ? u(m) : []), ...u(base + Number(args[1])));
      continue;
    }
    out.push(...spec[0]);
    spec[1].forEach((kind, i) => {
      const a = args[i];
      if (a === undefined) throw new Error(`${f.name}: ${op} needs ${kind}`);
      switch (kind) {
        case "local": { const j = names.indexOf(a.slice(1)); if (j < 0) throw new Error(`${f.name}: no local ${a}`); out.push(...u(at ? at[j] : j)); break; }
        case "func": out.push(...u(r.func(a.slice(1)))); break;
        case "global": out.push(...u(r.global(a.slice(1)))); break;
        case "type": {
          // An abstract heap type (i31, eq) is written without a $.
          const t = a.startsWith("$") ? r.type(a.slice(1)) : ABSTRACT[a];
          if (t === undefined) throw new Error(`${f.name}: no type ${a}`);
          out.push(...(op === "ref.cast" || op === "ref.null" || op === "ref.test" ? sLeb(BigInt(t)) : u(t)));
          break;
        }
        case "label": case "u": out.push(...u(Number(a))); break;
        case "labels": out.push(...u(args.length - 1), ...args.flatMap((x) => u(Number(x)))); break;
        case "i32": case "i64": out.push(...sLeb(BigInt(a))); break;
        case "f64": out.push(...new Uint8Array(new Float64Array([Number(a)]).buffer)); break;
        case "bt": out.push(...(a === "void" ? [0x40] : r.valtype(a as VT).bytes)); break;
      }
    });
  }
  // Locals in runs of one type.
  const groups: number[][] = [];
  for (const [, t] of f.locals) {
    const b = r.valtype(t).bytes;
    const last = groups[groups.length - 1];
    if (last && last.slice(1).join() === b.join() && last[0] < 127) last[0]++;
    else groups.push([1, ...b]);
  }
  const code = [...u(groups.length), ...groups.flat(), ...out, 0x0b];
  const wat = [
    `  (func $${f.name}${f.params.map(([n, t]) => ` (param $${n} ${r.valtype(t).text})`).join("")} ${f.result === "void" ? (f.partial ? " (result i32)" : "") : ` (result ${r.valtype(f.result).text}${f.partial ? " i32" : ""})`}${f.locals.map(([n, t]) => ` (local $${n} ${r.valtype(t).text})`).join("")}`,
    ...lines.map((l) => {
      const [op, ...args] = l.split(/\s+/);
      if (args.length === 2 && /\.(load|store)/.test(op)) { const { index, base } = r.memory(args[0].slice(1)); return `    ${op}${index ? ` ${args[0]}` : ""} offset=${base + Number(args[1])}`; }
      return `    ${op}${args.length ? " " + args.map((a) => (a === "void" ? "" : /^[a-z][a-z0-9]*$/.test(a) && OPS[op]?.[1].includes("bt") ? `(result ${r.valtype(a as VT).text})` : (op === "ref.test" || op === "ref.cast") && !a.startsWith("(") ? `(ref ${a})` : a)).filter(Boolean).join(" ") : ""}`;
    }),
    "  )",
  ].join("\n");
  return { code, wat };
}

// A small runtime function put in place where it is called with locals
// (G3g): an array's item and length, which V8 doesn't inline (moths on
// WebAssembly, about 10% in calls), as compiled JavaScript reads an array
// in place (core-js.ts). Only a straight run of instructions that reads
// its parameters and sets nothing: its bytes with the caller's locals for
// its parameters, and its text with their names. Prior art: any inliner;
// V8's own inlines bigger functions than these where it does.
const STRAIGHT = /^(if|else|end|block|loop|br|br_if|br_table|return|return_call|return_call_ref|local\.set|local\.tee|unreachable)$/;
export function inlined(f: RtFn, r: Resolve, at: number[], names: string[]): { code: number[]; wat: string[] } | null {
  if (f.locals.length || f.partial || f.native || f.params.length !== at.length) return null;
  const lines = f.body.split("\n").map((l) => l.replace(/;;.*/, "").trim()).filter(Boolean);
  if (lines.length > 12 || lines.some((l) => STRAIGHT.test(l.split(/\s+/)[0]))) return null;
  const { code, wat } = assemble(f, r, at);
  const params = f.params.map(([n]) => n);
  return {
    // No locals' runs (one 0), and no end.
    code: code.slice(1, -1),
    wat: wat.split("\n").slice(1, -1).map((l) => l.trim().replace(/^local\.get \$(\S+)$/, (_, n: string) => `local.get ${names[params.indexOf(n)]}`)),
  };
}

// Instructions for a text constant (array.new_fixed), from its UTF-8 bytes.
export const textBytes = (v: string) => [...new TextEncoder().encode(v)];

// ---- the functions, by name

// Ryū's tables (number.js): for i ≥ 0, 2^(pow5bits(i) − 1 + 125) / 5^i
// rounded up, then 5^i in its top 125 bits, each 128 bits as (low, high)
// 64-bit halves, made here with BigInt and put in the module once.
const POW5_INV_ROWS = 342, POW5_ROWS = 326;
const bitlength = (n: bigint) => n.toString(2).length;
export const POW5: bigint[] = (() => {
  const out: bigint[] = [];
  const half = (v: bigint) => out.push(BigInt.asIntN(64, v & ((1n << 64n) - 1n)), BigInt.asIntN(64, v >> 64n));
  for (let i = 0; i < POW5_INV_ROWS; i++) { const p = 5n ** BigInt(i); half((1n << BigInt(bitlength(p) - 1 + 125)) / p + 1n); }
  for (let i = 0; i < POW5_ROWS; i++) { const p = 5n ** BigInt(i), b = bitlength(p); half(b < 125 ? p << BigInt(125 - b) : p >> BigInt(b - 125)); }
  return out;
})();
// A text constant, one byte per line.
const lit = (t: string) => [...textBytes(t).map((b) => `i32.const ${b}`), `array.new_fixed $bytes ${textBytes(t).length}`].join("\n");
// One digit dropped from vr, vp and vm, keeping the last one and whether those before were zeros.
const drop = ["local.get $vrTZ", "local.get $last", "i32.eqz", "i32.and", "local.set $vrTZ", "local.get $vr", "i64.const 10", "i64.rem_u", "i32.wrap_i64", "local.set $last",
  ...["vr", "vp", "vm"].flatMap((v) => [`local.get $${v}`, "i64.const 10", "i64.div_u", `local.set $${v}`]), "local.get $removed", "i32.const 1", "i32.add", "local.set $removed"].join("\n");

const R: Record<string, Omit<RtFn, "name">> = {
  // a ++ b
  "text.concat": {
    params: [["a", "text"], ["b", "text"]], result: "text", locals: [["r", "text"]], uses: [],
    body: `
      local.get $a
      array.len
      local.get $b
      array.len
      i32.add
      array.new_default $bytes
      local.set $r
      local.get $r
      i32.const 0
      local.get $a
      i32.const 0
      local.get $a
      array.len
      array.copy $bytes $bytes
      local.get $r
      local.get $a
      array.len
      local.get $b
      i32.const 0
      local.get $b
      array.len
      array.copy $bytes $bytes
      local.get $r`,
  },
  // Random under `seeded` (C106): ters/src/lang/random.ts's generator,
  // xoshiro128** (Blackman and Vigna, 2018, public domain) seeded by
  // SplitMix32 (after Steele, Lea and Flood, OOPSLA 2014), its four words
  // in the globals $r0 to $r3, so every target draws the same numbers. A
  // seeded keeps the words it found (rand.s0 to rand.s3, as Float64s) and
  // puts them back after (rand.restore).
  "rand.mix": {
    params: [["x", "i32"]], result: "i32", locals: [], uses: [],
    body: `
      local.get $x
      local.get $x
      i32.const 16
      i32.shr_u
      i32.xor
      i32.const -2048144789
      i32.mul
      local.tee $x
      local.get $x
      i32.const 13
      i32.shr_u
      i32.xor
      i32.const -1028477387
      i32.mul
      local.tee $x
      local.get $x
      i32.const 16
      i32.shr_u
      i32.xor`,
  },
  "rand.seed": {
    params: [["seed", "f64"]], result: "f64", locals: [["z", "i32"], ["y", "f64"]], uses: ["rand.mix"],
    body: `
      ;; JavaScript's ToUint32 of the floor: y − ⌊y / 2^32⌋·2^32, exact
      ;; for every Float64 (C109).
      local.get $seed
      f64.floor
      local.tee $y
      local.get $y
      f64.const 4294967296
      f64.div
      f64.floor
      f64.const 4294967296
      f64.mul
      f64.sub
      i32.trunc_sat_f64_u
      i32.const -1640531527
      i32.add
      local.tee $z
      call $rand.mix
      global.set $r0
      local.get $z
      i32.const -1640531527
      i32.add
      local.tee $z
      call $rand.mix
      global.set $r1
      local.get $z
      i32.const -1640531527
      i32.add
      local.tee $z
      call $rand.mix
      global.set $r2
      local.get $z
      i32.const -1640531527
      i32.add
      local.tee $z
      call $rand.mix
      global.set $r3
      local.get $z
      drop
      f64.const 0`,
  },
  "rand.word": {
    params: [], result: "i32", locals: [["r", "i32"], ["t", "i32"]], uses: [],
    body: `
      global.get $r1
      i32.const 5
      i32.mul
      i32.const 7
      i32.rotl
      i32.const 9
      i32.mul
      local.set $r
      global.get $r1
      i32.const 9
      i32.shl
      local.set $t
      global.get $r2
      global.get $r0
      i32.xor
      global.set $r2
      global.get $r3
      global.get $r1
      i32.xor
      global.set $r3
      global.get $r1
      global.get $r2
      i32.xor
      global.set $r1
      global.get $r0
      global.get $r3
      i32.xor
      global.set $r0
      global.get $r2
      local.get $t
      i32.xor
      global.set $r2
      global.get $r3
      i32.const 11
      i32.rotl
      global.set $r3
      local.get $r`,
  },
  "rand.next": {
    params: [], result: "f64", locals: [], uses: ["rand.word"],
    body: `
      call $rand.word
      i32.const 5
      i32.shr_u
      f64.convert_i32_u
      f64.const 67108864
      f64.mul
      call $rand.word
      i32.const 6
      i32.shr_u
      f64.convert_i32_u
      f64.add
      f64.const 9007199254740992
      f64.div`,
  },
  "rand.s0": { params: [], result: "f64", locals: [], uses: [], body: `
      global.get $r0
      f64.convert_i32_u` },
  "rand.s1": { params: [], result: "f64", locals: [], uses: [], body: `
      global.get $r1
      f64.convert_i32_u` },
  "rand.s2": { params: [], result: "f64", locals: [], uses: [], body: `
      global.get $r2
      f64.convert_i32_u` },
  "rand.s3": { params: [], result: "f64", locals: [], uses: [], body: `
      global.get $r3
      f64.convert_i32_u` },
  // Nobody has seeded the generator (C136): its words are all 0, which
  // seeding never gives.
  "rand.unset": { params: [], result: "i32", locals: [], uses: [], body: `
      global.get $r0
      global.get $r1
      i32.or
      global.get $r2
      i32.or
      global.get $r3
      i32.or
      i32.eqz` },
  // The simulated world's clock and schedule (C413): C's runtime keeps
  // them (c-rt.ts "sim"); on WebAssembly they're a frame on the handler
  // stack (scalar.ts simBegun), so these are never called. C's lowering
  // looks their types up here.
  "sim.begin": { params: [["seed", "f64"]], result: "f64", locals: [], uses: [], body: `
      unreachable` },
  "sim.end": { params: [], result: "f64", locals: [], uses: [], body: `
      unreachable` },
  "rand.restore": {
    params: [["a", "f64"], ["b", "f64"], ["c", "f64"], ["d", "f64"]], result: "f64", locals: [], uses: [],
    body: `
      local.get $a
      i32.trunc_sat_f64_u
      global.set $r0
      local.get $b
      i32.trunc_sat_f64_u
      global.set $r1
      local.get $c
      i32.trunc_sat_f64_u
      global.set $r2
      local.get $d
      i32.trunc_sat_f64_u
      global.set $r3
      f64.const 0`,
  },
  // A Text shown, quoted as JSON.stringify quotes it (run.ts showValue,
  // C102): " and \\ and the controls with a letter (\\b \\f \\n \\r \\t)
  // after a backslash, the other controls as \\u00 and two lowercase hex
  // digits, every other byte as it is. Two passes: the size, then the bytes.
  "text.escape": {
    params: [["c", "i32"]], result: "i32", locals: [], uses: [],
    body: `
      local.get $c
      i32.const 34
      i32.eq
      local.get $c
      i32.const 92
      i32.eq
      i32.or
      if i32
        local.get $c
      else
        local.get $c
        i32.const 8
        i32.eq
        if i32
          i32.const 98
        else
          local.get $c
          i32.const 12
          i32.eq
          if i32
            i32.const 102
          else
            local.get $c
            i32.const 10
            i32.eq
            if i32
              i32.const 110
            else
              local.get $c
              i32.const 13
              i32.eq
              if i32
                i32.const 114
              else
                local.get $c
                i32.const 9
                i32.eq
                if i32
                  i32.const 116
                else
                  i32.const 0
                end
              end
            end
          end
        end
      end`,
  },
  "text.hex": {
    params: [["d", "i32"]], result: "i32", locals: [], uses: [],
    body: `
      local.get $d
      i32.const 48
      i32.add
      local.get $d
      i32.const 87
      i32.add
      local.get $d
      i32.const 10
      i32.lt_u
      select`,
  },
  "text.quoted": {
    params: [["t", "text"]], result: "text", locals: [["i", "i32"], ["n", "i32"], ["c", "i32"], ["e", "i32"], ["r", "text"], ["o", "i32"]], uses: ["text.escape", "text.hex"],
    body: `
      i32.const 2
      local.set $n
      block void
      loop void
        local.get $i
        local.get $t
        array.len
        i32.ge_u
        br_if 1
        local.get $t
        local.get $i
        array.get_u $bytes
        local.tee $c
        call $text.escape
        if i32
          i32.const 2
        else
          i32.const 6
          i32.const 1
          local.get $c
          i32.const 32
          i32.lt_u
          select
        end
        local.get $n
        i32.add
        local.set $n
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br 0
      end
      end
      local.get $n
      array.new_default $bytes
      local.set $r
      local.get $r
      i32.const 0
      i32.const 34
      array.set $bytes
      i32.const 1
      local.set $o
      i32.const 0
      local.set $i
      block void
      loop void
        local.get $i
        local.get $t
        array.len
        i32.ge_u
        br_if 1
        local.get $t
        local.get $i
        array.get_u $bytes
        local.tee $c
        call $text.escape
        local.tee $e
        if void
      local.get $r
      local.get $o
            i32.const 92
      array.set $bytes
      local.get $r
      local.get $o
      i32.const 1
      i32.add
      local.get $e
      array.set $bytes
          local.get $o
          i32.const 2
          i32.add
          local.set $o
        else
          local.get $c
          i32.const 32
          i32.lt_u
          if void
      local.get $r
      local.get $o
            i32.const 92
      array.set $bytes
      local.get $r
      local.get $o
      i32.const 1
      i32.add
      i32.const 117
      array.set $bytes
      local.get $r
      local.get $o
      i32.const 2
      i32.add
      i32.const 48
      array.set $bytes
      local.get $r
      local.get $o
      i32.const 3
      i32.add
      i32.const 48
      array.set $bytes
      local.get $r
      local.get $o
      i32.const 4
      i32.add
      local.get $c
      i32.const 4
      i32.shr_u
      call $text.hex
      array.set $bytes
      local.get $r
      local.get $o
      i32.const 5
      i32.add
      local.get $c
      i32.const 15
      i32.and
      call $text.hex
      array.set $bytes
            local.get $o
            i32.const 6
            i32.add
            local.set $o
          else
      local.get $r
      local.get $o
            local.get $c
      array.set $bytes
            local.get $o
            i32.const 1
            i32.add
            local.set $o
          end
        end
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br 0
      end
      end
      local.get $r
      local.get $o
      i32.const 34
      array.set $bytes
      local.get $r`,
  },
  // The number of characters: the bytes that start one.
  "text.length": {
    params: [["t", "text"]], result: "int", locals: [["i", "i32"], ["n", "i32"]], uses: [],
    body: `
      block void
      loop void
        local.get $i
        local.get $t
        array.len
        i32.ge_u
        br_if 1
        local.get $t
        local.get $i
        array.get_u $bytes
        i32.const 192
        i32.and
        i32.const 128
        i32.ne
        local.get $n
        i32.add
        local.set $n
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br 0
      end
      end
      local.get $n
      i64.extend_i32_u`,
  },
  // Where character k starts, in bytes; the length if there are fewer.
  "text.offset": {
    params: [["t", "text"], ["k", "i32"]], result: "i32", locals: [["i", "i32"], ["c", "i32"]], uses: [],
    body: `
      block void
      loop void
        local.get $i
        local.get $t
        array.len
        i32.ge_u
        br_if 1
        local.get $t
        local.get $i
        array.get_u $bytes
        i32.const 192
        i32.and
        i32.const 128
        i32.ne
        if void
          local.get $c
          local.get $k
          i32.eq
          br_if 2
          local.get $c
          i32.const 1
          i32.add
          local.set $c
        end
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br 0
      end
      end
      local.get $i`,
  },
  // An Int position, clamped to 0 … hi.
  "text.clamp": {
    params: [["x", "i64"], ["hi", "i32"]], result: "i32", locals: [], uses: [],
    body: `
      local.get $x
      i64.const 0
      i64.lt_s
      if i32
        i32.const 0
      else
        local.get $x
        local.get $hi
        i64.extend_i32_u
        i64.gt_s
        if i32
          local.get $hi
        else
          local.get $x
          i32.wrap_i64
        end
      end`,
  },
  // The characters from `from` up to, not including, `to`, clamped (text.ts slice).
  "text.slice": {
    params: [["t", "text"], ["from", "int"], ["to", "int"]], result: "text", locals: [["a", "i32"], ["b", "i32"], ["r", "text"]], uses: ["text.clamp", "text.offset"],
    body: `
      local.get $from
      local.get $t
      array.len
      call $text.clamp
      local.set $a
      local.get $to
      local.get $t
      array.len
      call $text.clamp
      local.set $b
      local.get $b
      local.get $a
      i32.le_u
      if text
        i32.const 0
        array.new_default $bytes
      else
        local.get $t
        local.get $a
        call $text.offset
        local.set $a
        local.get $t
        local.get $b
        call $text.offset
        local.set $b
        local.get $b
        local.get $a
        i32.sub
        array.new_default $bytes
        local.set $r
        local.get $r
        i32.const 0
        local.get $t
        local.get $a
        local.get $b
        local.get $a
        i32.sub
        array.copy $bytes $bytes
        local.get $r
      end`,
  },
  // The same bytes.
  "text.equal": {
    params: [["a", "text"], ["b", "text"]], result: "i32", locals: [["i", "i32"]], uses: [],
    body: `
      local.get $a
      array.len
      local.get $b
      array.len
      i32.ne
      if void
        i32.const 0
        return
      end
      block void
      loop void
        local.get $i
        local.get $a
        array.len
        i32.ge_u
        br_if 1
        local.get $a
        local.get $i
        array.get_u $bytes
        local.get $b
        local.get $i
        array.get_u $bytes
        i32.ne
        if void
          i32.const 0
          return
        end
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br 0
      end
      end
      i32.const 1`,
  },
  // Code-point order, which is UTF-8's byte order.
  "text.less": {
    params: [["a", "text"], ["b", "text"]], result: "i32", locals: [["i", "i32"], ["x", "i32"], ["y", "i32"]], uses: [],
    body: `
      block void
      loop void
        local.get $i
        local.get $a
        array.len
        i32.ge_u
        if void
          local.get $i
          local.get $b
          array.len
          i32.lt_u
          return
        end
        local.get $i
        local.get $b
        array.len
        i32.ge_u
        if void
          i32.const 0
          return
        end
        local.get $a
        local.get $i
        array.get_u $bytes
        local.set $x
        local.get $b
        local.get $i
        array.get_u $bytes
        local.set $y
        local.get $x
        local.get $y
        i32.ne
        if void
          local.get $x
          local.get $y
          i32.lt_u
          return
        end
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br 0
      end
      end
      unreachable`,
  },
  // Decimal digits, as std.ts's show of an Int. Kept at or below zero
  // while dividing, so the smallest i64 has its digits too.
  "int64.show": {
    params: [["n", "i64"]], result: "text", locals: [["m", "i64"], ["buf", "text"], ["i", "i32"], ["r", "text"]], uses: [],
    body: `
      i32.const 20
      array.new_default $bytes
      local.set $buf
      i32.const 20
      local.set $i
      local.get $n
      i64.const 0
      i64.gt_s
      if i64
        i64.const 0
        local.get $n
        i64.sub
      else
        local.get $n
      end
      local.set $m
      loop void
        local.get $i
        i32.const 1
        i32.sub
        local.set $i
        local.get $buf
        local.get $i
        i32.const 48
        i64.const 0
        local.get $m
        i64.const 10
        i64.rem_s
        i64.sub
        i32.wrap_i64
        i32.add
        array.set $bytes
        local.get $m
        i64.const 10
        i64.div_s
        local.tee $m
        i64.eqz
        i32.eqz
        br_if 0
      end
      local.get $n
      i64.const 0
      i64.lt_s
      if void
        local.get $i
        i32.const 1
        i32.sub
        local.set $i
        local.get $buf
        local.get $i
        i32.const 45
        array.set $bytes
      end
      i32.const 20
      local.get $i
      i32.sub
      array.new_default $bytes
      local.set $r
      local.get $r
      i32.const 0
      local.get $buf
      local.get $i
      i32.const 20
      local.get $i
      i32.sub
      array.copy $bytes $bytes
      local.get $r`,
  },
  // On i64s, overflow is a trap: int.add and the rest take the limbs then.
  "int64.add": {
    params: [["a", "i64"], ["b", "i64"]], result: "i64", locals: [["r", "i64"]], uses: [],
    body: `
      local.get $a
      local.get $b
      i64.add
      local.set $r
      local.get $a
      local.get $r
      i64.xor
      local.get $b
      local.get $r
      i64.xor
      i64.and
      i64.const 0
      i64.lt_s
      if void
        unreachable
      end
      local.get $r`,
  },
  "int64.sub": {
    params: [["a", "i64"], ["b", "i64"]], result: "i64", locals: [["r", "i64"]], uses: [],
    body: `
      local.get $a
      local.get $b
      i64.sub
      local.set $r
      local.get $a
      local.get $b
      i64.xor
      local.get $a
      local.get $r
      i64.xor
      i64.and
      i64.const 0
      i64.lt_s
      if void
        unreachable
      end
      local.get $r`,
  },
  // a·b, checked by dividing back (and the one case that division can't see).
  "int64.mul": {
    params: [["a", "i64"], ["b", "i64"]], result: "i64", locals: [["r", "i64"]], uses: [],
    body: `
      local.get $a
      local.get $b
      i64.mul
      local.set $r
      local.get $a
      i64.eqz
      if void
        i64.const 0
        return
      end
      local.get $a
      i64.const -1
      i64.eq
      local.get $b
      i64.const -9223372036854775808
      i64.eq
      i32.and
      if void
        unreachable
      end
      local.get $r
      local.get $a
      i64.div_s
      local.get $b
      i64.ne
      if void
        unreachable
      end
      local.get $r`,
  },
  "int64.neg": {
    params: [["a", "i64"]], result: "i64", locals: [], uses: [],
    body: `
      local.get $a
      i64.const -9223372036854775808
      i64.eq
      if void
        unreachable
      end
      i64.const 0
      local.get $a
      i64.sub`,
  },
  "int64.less": { params: [["a", "i64"], ["b", "i64"]], result: "i32", locals: [], uses: [], body: "local.get $a\nlocal.get $b\ni64.lt_s" },
  "int64.equal": { params: [["a", "i64"], ["b", "i64"]], result: "i32", locals: [], uses: [], body: "local.get $a\nlocal.get $b\ni64.eq" },
  "int64.toNumber": { params: [["a", "i64"]], result: "f64", locals: [], uses: [], body: "local.get $a\nf64.convert_i64_s" },
  "int64.abs": {
    params: [["a", "i64"]], result: "i64", locals: [], uses: ["int64.neg"],
    body: `
      local.get $a
      i64.const 0
      i64.lt_s
      if i64
        local.get $a
        call $int64.neg
      else
        local.get $a
      end`,
  },
  // JavaScript's String of any Float64: the shortest digits that read back
  // as it, laid out as JavaScript lays them out (number.layout). The
  // digits are Ryū's (Ulf Adams, "Ryū: fast float-to-string conversion",
  // PLDI 2018; d2s.c, Apache 2.0 or Boost licence), adapted: its tables
  // are the global $pow5 (POW5 below), its 128-bit products number.mulshift.
  "number.js": {
    params: [["x", "f64"]], result: "text",
    locals: [["bits", "i64"], ["ieeeM", "i64"], ["ieeeE", "i32"], ["e2", "i32"], ["m2", "i64"], ["even", "i32"], ["mv", "i64"], ["mmShift", "i64"],
      ["q", "i32"], ["e10", "i32"], ["k", "i32"], ["i", "i32"], ["row", "i32"], ["j", "i32"], ["vr", "i64"], ["vp", "i64"], ["vm", "i64"],
      ["vmTZ", "i32"], ["vrTZ", "i32"], ["removed", "i32"], ["last", "i32"]],
    uses: ["number.mulshift", "number.pow5factor", "number.layout"],
    body: `
      local.get $x
      local.get $x
      f64.ne
      if void
        ${lit("NaN")}
        return
      end
      local.get $x
      f64.const 0
      f64.eq
      if void
        ${lit("0")}
        return
      end
      ;; the infinities: x − x isn't 0
      local.get $x
      local.get $x
      f64.sub
      f64.const 0
      f64.ne
      if void
        local.get $x
        f64.const 0
        f64.lt
        if text
          ${lit("-Infinity")}
        else
          ${lit("Infinity")}
        end
        return
      end
      ;; x = m2 · 2^e2, and the halfway points to its neighbours (mv ± 2) with two more bits
      local.get $x
      i64.reinterpret_f64
      local.tee $bits
      i64.const 4503599627370495
      i64.and
      local.set $ieeeM
      local.get $bits
      i64.const 52
      i64.shr_u
      i32.wrap_i64
      i32.const 2047
      i32.and
      local.tee $ieeeE
      i32.eqz
      if void
        i32.const -1076
        local.set $e2
        local.get $ieeeM
        local.set $m2
      else
        local.get $ieeeE
        i32.const 1077
        i32.sub
        local.set $e2
        local.get $ieeeM
        i64.const 4503599627370496
        i64.or
        local.set $m2
      end
      local.get $m2
      i64.const 1
      i64.and
      i64.eqz
      local.set $even
      local.get $m2
      i64.const 2
      i64.shl
      local.set $mv
      local.get $ieeeM
      i64.eqz
      i32.eqz
      local.get $ieeeE
      i32.const 1
      i32.le_u
      i32.or
      i64.extend_i32_u
      local.set $mmShift
      ;; to base 10: e10, and the table row and shift for the product
      local.get $e2
      i32.const 0
      i32.ge_s
      if void
        ;; q = log10(2^e2) − (e2 > 3), k = 125 + pow5bits(q) − 1, j = q + k − e2
        local.get $e2
        i32.const 78913
        i32.mul
        i32.const 18
        i32.shr_u
        local.get $e2
        i32.const 3
        i32.gt_s
        i32.sub
        local.tee $q
        local.set $e10
        local.get $q
        i32.const 1217359
        i32.mul
        i32.const 19
        i32.shr_u
        i32.const 125
        i32.add
        local.set $k
        local.get $q
        local.get $k
        i32.add
        local.get $e2
        i32.sub
        local.set $j
        local.get $q
        i32.const 1
        i32.shl
        local.set $row
      else
        ;; q = log10(5^−e2) − (−e2 > 1), i = −e2 − q, k = pow5bits(i) − 125, j = q − k
        i32.const 0
        local.get $e2
        i32.sub
        local.tee $i
        i32.const 732923
        i32.mul
        i32.const 20
        i32.shr_u
        local.get $i
        i32.const 1
        i32.gt_s
        i32.sub
        local.tee $q
        local.get $e2
        i32.add
        local.set $e10
        local.get $i
        local.get $q
        i32.sub
        local.tee $i
        i32.const 1217359
        i32.mul
        i32.const 19
        i32.shr_u
        i32.const 1
        i32.add
        i32.const 125
        i32.sub
        local.set $k
        local.get $q
        local.get $k
        i32.sub
        local.set $j
        local.get $i
        i32.const 1
        i32.shl
        i32.const ${2 * POW5_INV_ROWS}
        i32.add
        local.set $row
      end
      local.get $mv
      local.get $row
      local.get $j
      call $number.mulshift
      local.set $vr
      local.get $mv
      i64.const 2
      i64.add
      local.get $row
      local.get $j
      call $number.mulshift
      local.set $vp
      local.get $mv
      i64.const 1
      i64.sub
      local.get $mmShift
      i64.sub
      local.get $row
      local.get $j
      call $number.mulshift
      local.set $vm
      ;; whether the digits dropped below are all zeros (exact ties)
      local.get $e2
      i32.const 0
      i32.ge_s
      if void
        local.get $q
        i32.const 21
        i32.le_s
        if void
          local.get $mv
          i64.const 5
          i64.rem_u
          i64.eqz
          if void
            local.get $mv
            call $number.pow5factor
            local.get $q
            i32.ge_s
            local.set $vrTZ
          else
            local.get $even
            if void
              local.get $mv
              i64.const 1
              i64.sub
              local.get $mmShift
              i64.sub
              call $number.pow5factor
              local.get $q
              i32.ge_s
              local.set $vmTZ
            else
              local.get $vp
              local.get $mv
              i64.const 2
              i64.add
              call $number.pow5factor
              local.get $q
              i32.ge_s
              i64.extend_i32_u
              i64.sub
              local.set $vp
            end
          end
        end
      else
        local.get $q
        i32.const 1
        i32.le_s
        if void
          i32.const 1
          local.set $vrTZ
          local.get $even
          if void
            local.get $mmShift
            i32.wrap_i64
            local.set $vmTZ
          else
            local.get $vp
            i64.const 1
            i64.sub
            local.set $vp
          end
        else
          local.get $q
          i32.const 63
          i32.lt_s
          if void
            local.get $mv
            i64.const 1
            local.get $q
            i64.extend_i32_u
            i64.shl
            i64.const 1
            i64.sub
            i64.and
            i64.eqz
            local.set $vrTZ
          end
        end
      end
      ;; drop digits while the interval still holds a shorter number
      block void
        loop void
          local.get $vp
          i64.const 10
          i64.div_u
          local.get $vm
          i64.const 10
          i64.div_u
          i64.le_u
          br_if 1
          local.get $vmTZ
          local.get $vm
          i64.const 10
          i64.rem_u
          i64.eqz
          i32.and
          local.set $vmTZ
${drop}
          br 0
        end
      end
      local.get $vmTZ
      if void
        block void
          loop void
            local.get $vm
            i64.const 10
            i64.rem_u
            i64.eqz
            i32.eqz
            br_if 1
${drop}
            br 0
          end
        end
      end
      ;; an exact tie rounds to even
      local.get $vrTZ
      local.get $last
      i32.const 5
      i32.eq
      i32.and
      local.get $vr
      i64.const 1
      i64.and
      i64.eqz
      i32.and
      if void
        i32.const 4
        local.set $last
      end
      local.get $vr
      local.get $vr
      local.get $vm
      i64.eq
      local.get $even
      i32.eqz
      local.get $vmTZ
      i32.eqz
      i32.or
      i32.and
      local.get $last
      i32.const 5
      i32.ge_u
      i32.or
      i64.extend_i32_u
      i64.add
      local.get $e10
      local.get $removed
      i32.add
      local.get $x
      f64.const 0
      f64.lt
      call $number.layout`,
  },
  // (m · the table's 128-bit row) >> j, as Ryū's mulShift64.
  "number.mulshift": {
    params: [["m", "i64"], ["row", "i32"], ["j", "i32"]], result: "i64", locals: [["lo", "i64"], ["hi", "i64"], ["sum", "i64"], ["top", "i64"], ["s", "i64"]], uses: ["number.mulhi"],
    body: `
      global.get $pow5
      local.get $row
      array.get $i64s
      local.set $lo
      global.get $pow5
      local.get $row
      i32.const 1
      i32.add
      array.get $i64s
      local.set $hi
      ;; the product's bits 64 to 191 as top:sum
      local.get $m
      local.get $lo
      call $number.mulhi
      local.get $m
      local.get $hi
      i64.mul
      i64.add
      local.tee $sum
      local.get $m
      local.get $hi
      i64.mul
      i64.lt_u
      i64.extend_i32_u
      local.get $m
      local.get $hi
      call $number.mulhi
      i64.add
      local.set $top
      local.get $j
      i32.const 64
      i32.sub
      i64.extend_i32_u
      local.tee $s
      i64.const 64
      i64.ge_u
      if i64
        local.get $top
        local.get $s
        i64.const 64
        i64.sub
        i64.shr_u
      else
        local.get $s
        i64.eqz
        if i64
          local.get $sum
        else
          local.get $sum
          local.get $s
          i64.shr_u
          local.get $top
          i64.const 64
          local.get $s
          i64.sub
          i64.shl
          i64.or
        end
      end`,
  },
  // The high 64 bits of a · b, unsigned, from 32-bit halves.
  "number.mulhi": {
    params: [["a", "i64"], ["b", "i64"]], result: "i64", locals: [["a0", "i64"], ["a1", "i64"], ["b0", "i64"], ["b1", "i64"], ["p01", "i64"], ["p10", "i64"], ["mid", "i64"]], uses: [],
    body: `
      local.get $a
      i64.const 4294967295
      i64.and
      local.set $a0
      local.get $a
      i64.const 32
      i64.shr_u
      local.set $a1
      local.get $b
      i64.const 4294967295
      i64.and
      local.set $b0
      local.get $b
      i64.const 32
      i64.shr_u
      local.set $b1
      local.get $a0
      local.get $b1
      i64.mul
      local.set $p01
      local.get $a1
      local.get $b0
      i64.mul
      local.set $p10
      local.get $a0
      local.get $b0
      i64.mul
      i64.const 32
      i64.shr_u
      local.get $p01
      i64.const 4294967295
      i64.and
      i64.add
      local.get $p10
      i64.const 4294967295
      i64.and
      i64.add
      local.set $mid
      local.get $a1
      local.get $b1
      i64.mul
      local.get $p01
      i64.const 32
      i64.shr_u
      i64.add
      local.get $p10
      i64.const 32
      i64.shr_u
      i64.add
      local.get $mid
      i64.const 32
      i64.shr_u
      i64.add`,
  },
  // How many times 5 divides v (not 0).
  "number.pow5factor": {
    params: [["v", "i64"]], result: "i32", locals: [["n", "i32"]], uses: [],
    body: `
      block void
        loop void
          local.get $v
          i64.const 5
          i64.rem_u
          i64.eqz
          i32.eqz
          br_if 1
          local.get $v
          i64.const 5
          i64.div_u
          local.set $v
          local.get $n
          i32.const 1
          i32.add
          local.set $n
          br 0
        end
      end
      local.get $n`,
  },
  // Digits d times 10^e as JavaScript's Number::toString lays them out
  // (ECMA-262): n = e + the number of digits; whole up to 21 digits, a
  // point inside, 0.000ddd down to n = −5, else d.ddde±x.
  "number.layout": {
    params: [["d", "i64"], ["e", "i32"], ["neg", "i32"]], result: "text", locals: [["s", "text"], ["k", "i32"], ["n", "i32"], ["out", "text"]], uses: ["int64.show", "text.concat", "text.bytes"],
    body: `
      local.get $d
      call $int64.show
      local.tee $s
      array.len
      local.tee $k
      local.get $e
      i32.add
      local.set $n
      local.get $k
      local.get $n
      i32.le_s
      local.get $n
      i32.const 21
      i32.le_s
      i32.and
      if void
        local.get $s
        i32.const 48
        local.get $n
        local.get $k
        i32.sub
        array.new $bytes
        call $text.concat
        local.set $out
      else
        local.get $n
        i32.const 0
        i32.gt_s
        local.get $n
        i32.const 21
        i32.le_s
        i32.and
        if void
          local.get $s
          i32.const 0
          local.get $n
          call $text.bytes
          i32.const 46
          array.new_fixed $bytes 1
          call $text.concat
          local.get $s
          local.get $n
          local.get $k
          call $text.bytes
          call $text.concat
          local.set $out
        else
          local.get $n
          i32.const -6
          i32.gt_s
          local.get $n
          i32.const 0
          i32.le_s
          i32.and
          if void
            i32.const 48
            i32.const 46
            array.new_fixed $bytes 2
            i32.const 48
            i32.const 0
            local.get $n
            i32.sub
            array.new $bytes
            call $text.concat
            local.get $s
            call $text.concat
            local.set $out
          else
            local.get $s
            i32.const 0
            i32.const 1
            call $text.bytes
            local.set $out
            local.get $k
            i32.const 1
            i32.gt_s
            if void
              local.get $out
              i32.const 46
              array.new_fixed $bytes 1
              call $text.concat
              local.get $s
              i32.const 1
              local.get $k
              call $text.bytes
              call $text.concat
              local.set $out
            end
            ;; e, the sign (+ or −), the exponent's digits
            local.get $out
            i32.const 101
            i32.const 43
            i32.const 2
            local.get $n
            i32.const 1
            i32.lt_s
            i32.mul
            i32.add
            array.new_fixed $bytes 2
            call $text.concat
            local.get $n
            i32.const 1
            i32.sub
            local.tee $n
            i32.const 0
            i32.lt_s
            if void
              i32.const 0
              local.get $n
              i32.sub
              local.set $n
            end
            local.get $n
            i64.extend_i32_u
            call $int64.show
            call $text.concat
            local.set $out
          end
        end
      end
      local.get $neg
      if text
        i32.const 45
        array.new_fixed $bytes 1
        local.get $out
        call $text.concat
      else
        local.get $out
      end`,
  },
  // Bytes a to b of t (the digits above are ASCII).
  "text.bytes": {
    params: [["t", "text"], ["a", "i32"], ["b", "i32"]], result: "text", locals: [["r", "text"]], uses: [],
    body: `
      local.get $b
      local.get $a
      i32.sub
      array.new_default $bytes
      local.tee $r
      i32.const 0
      local.get $t
      local.get $a
      local.get $b
      local.get $a
      i32.sub
      array.copy $bytes $bytes
      local.get $r`,
  },
  // Big Ints (W5b). A magnitude is an (array (mut i32)) of 32-bit limbs,
  // least significant first, with no zero limb at the top (0 is empty).
  // An Int past an i64 is a $huge: its sign (1 for negative) and its
  // magnitude; one that fits stays an i31 or a $big, so each value has one
  // form. Schoolbook arithmetic, as in Knuth's Seminumerical Algorithms
  // (TAOCP vol. 2, 4.3.1); show and read go by 10⁹ at a time.
  "mag.at": {
    params: [["a", "mag"], ["i", "i32"]], result: "i64", locals: [], uses: [],
    body: `
      local.get $i
      local.get $a
      array.len
      i32.lt_u
      if i64
        local.get $a
        local.get $i
        array.get $u32s
        i64.extend_i32_u
      else
        i64.const 0
      end`,
  },
  "mag.trim": {
    params: [["a", "mag"]], result: "mag", locals: [["n", "i32"], ["r", "mag"]], uses: [],
    body: `
      local.get $a
      array.len
      local.set $n
      block void
        loop void
          local.get $n
          i32.eqz
          br_if 1
          local.get $a
          local.get $n
          i32.const 1
          i32.sub
          array.get $u32s
          br_if 1
          local.get $n
          i32.const 1
          i32.sub
          local.set $n
          br 0
        end
      end
      local.get $n
      local.get $a
      array.len
      i32.eq
      if mag
        local.get $a
      else
        local.get $n
        array.new_default $u32s
        local.tee $r
        i32.const 0
        local.get $a
        i32.const 0
        local.get $n
        array.copy $u32s $u32s
        local.get $r
      end`,
  },
  // An unsigned 64-bit u's magnitude.
  "mag.of": {
    params: [["u", "i64"]], result: "mag", locals: [], uses: ["mag.trim"],
    body: `
      local.get $u
      i32.wrap_i64
      local.get $u
      i64.const 32
      i64.shr_u
      i32.wrap_i64
      array.new_fixed $u32s 2
      call $mag.trim`,
  },
  "mag.add": {
    params: [["a", "mag"], ["b", "mag"]], result: "mag", locals: [["n", "i32"], ["i", "i32"], ["r", "mag"], ["carry", "i64"], ["s", "i64"]], uses: ["mag.at", "mag.trim"],
    body: `
      local.get $a
      array.len
      local.tee $n
      local.get $b
      array.len
      local.tee $i
      local.get $n
      local.get $i
      i32.gt_u
      select
      i32.const 1
      i32.add
      local.tee $n
      array.new_default $u32s
      local.set $r
      i32.const 0
      local.set $i
      block void
        loop void
          local.get $i
          local.get $n
          i32.ge_u
          br_if 1
          local.get $a
          local.get $i
          call $mag.at
          local.get $b
          local.get $i
          call $mag.at
          i64.add
          local.get $carry
          i64.add
          local.set $s
          local.get $r
          local.get $i
          local.get $s
          i32.wrap_i64
          array.set $u32s
          local.get $s
          i64.const 32
          i64.shr_u
          local.set $carry
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          br 0
        end
      end
      local.get $r
      call $mag.trim`,
  },
  // a − b, for a ≥ b.
  "mag.sub": {
    params: [["a", "mag"], ["b", "mag"]], result: "mag", locals: [["n", "i32"], ["i", "i32"], ["r", "mag"], ["borrow", "i64"], ["s", "i64"]], uses: ["mag.at", "mag.trim"],
    body: `
      local.get $a
      array.len
      local.tee $n
      array.new_default $u32s
      local.set $r
      block void
        loop void
          local.get $i
          local.get $n
          i32.ge_u
          br_if 1
          local.get $a
          local.get $i
          call $mag.at
          local.get $b
          local.get $i
          call $mag.at
          i64.sub
          local.get $borrow
          i64.sub
          local.tee $s
          i64.const 0
          i64.lt_s
          i64.extend_i32_u
          local.set $borrow
          ;; a negative difference wraps to it plus 2³²
          local.get $r
          local.get $i
          local.get $s
          i32.wrap_i64
          array.set $u32s
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          br 0
        end
      end
      local.get $r
      call $mag.trim`,
  },
  // −1, 0 or 1 as a is less than, equal to or more than b.
  "mag.cmp": {
    params: [["a", "mag"], ["b", "mag"]], result: "i32", locals: [["i", "i32"], ["n", "i32"], ["x", "i32"], ["y", "i32"]], uses: [],
    body: `
      local.get $a
      array.len
      local.tee $i
      local.get $b
      array.len
      local.tee $n
      i32.ne
      if void
        local.get $i
        local.get $n
        i32.lt_u
        if i32
          i32.const -1
        else
          i32.const 1
        end
        return
      end
      block void
        loop void
          local.get $i
          i32.eqz
          br_if 1
          local.get $i
          i32.const 1
          i32.sub
          local.set $i
          local.get $a
          local.get $i
          array.get $u32s
          local.tee $x
          local.get $b
          local.get $i
          array.get $u32s
          local.tee $y
          i32.ne
          if void
            local.get $x
            local.get $y
            i32.lt_u
            if i32
              i32.const -1
            else
              i32.const 1
            end
            return
          end
          br 0
        end
      end
      i32.const 0`,
  },
  "mag.mul": {
    params: [["a", "mag"], ["b", "mag"]], result: "mag", locals: [["la", "i32"], ["lb", "i32"], ["i", "i32"], ["j", "i32"], ["r", "mag"], ["ai", "i64"], ["carry", "i64"], ["t", "i64"]], uses: ["mag.trim"],
    body: `
      local.get $a
      array.len
      local.tee $la
      local.get $b
      array.len
      local.tee $lb
      i32.add
      array.new_default $u32s
      local.set $r
      block void
        loop void
          local.get $i
          local.get $la
          i32.ge_u
          br_if 1
          local.get $a
          local.get $i
          array.get $u32s
          i64.extend_i32_u
          local.set $ai
          i64.const 0
          local.set $carry
          i32.const 0
          local.set $j
          block void
            loop void
              local.get $j
              local.get $lb
              i32.ge_u
              br_if 1
              ;; ai·b[j] + r[i+j] + carry fits in 64 bits
              local.get $ai
              local.get $b
              local.get $j
              array.get $u32s
              i64.extend_i32_u
              i64.mul
              local.get $r
              local.get $i
              local.get $j
              i32.add
              array.get $u32s
              i64.extend_i32_u
              i64.add
              local.get $carry
              i64.add
              local.set $t
              local.get $r
              local.get $i
              local.get $j
              i32.add
              local.get $t
              i32.wrap_i64
              array.set $u32s
              local.get $t
              i64.const 32
              i64.shr_u
              local.set $carry
              local.get $j
              i32.const 1
              i32.add
              local.set $j
              br 0
            end
          end
          local.get $r
          local.get $i
          local.get $lb
          i32.add
          local.get $carry
          i32.wrap_i64
          array.set $u32s
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          br 0
        end
      end
      local.get $r
      call $mag.trim`,
  },
  // a divided by a small d (unsigned, not 0), and what's left.
  "mag.divsmall": {
    params: [["a", "mag"], ["d", "i32"]], result: "mag", locals: [["i", "i32"], ["r", "mag"], ["rem", "i64"], ["cur", "i64"], ["dd", "i64"]], uses: ["mag.trim"],
    body: `
      local.get $d
      i64.extend_i32_u
      local.set $dd
      local.get $a
      array.len
      local.tee $i
      array.new_default $u32s
      local.set $r
      block void
        loop void
          local.get $i
          i32.eqz
          br_if 1
          local.get $i
          i32.const 1
          i32.sub
          local.set $i
          local.get $rem
          i64.const 32
          i64.shl
          local.get $a
          local.get $i
          array.get $u32s
          i64.extend_i32_u
          i64.or
          local.tee $cur
          local.get $dd
          i64.rem_u
          local.set $rem
          local.get $r
          local.get $i
          local.get $cur
          local.get $dd
          i64.div_u
          i32.wrap_i64
          array.set $u32s
          br 0
        end
      end
      local.get $r
      call $mag.trim`,
  },
  "mag.modsmall": {
    params: [["a", "mag"], ["d", "i32"]], result: "i32", locals: [["i", "i32"], ["rem", "i64"], ["dd", "i64"]], uses: [],
    body: `
      local.get $d
      i64.extend_i32_u
      local.set $dd
      local.get $a
      array.len
      local.set $i
      block void
        loop void
          local.get $i
          i32.eqz
          br_if 1
          local.get $i
          i32.const 1
          i32.sub
          local.set $i
          local.get $rem
          i64.const 32
          i64.shl
          local.get $a
          local.get $i
          array.get $u32s
          i64.extend_i32_u
          i64.or
          local.get $dd
          i64.rem_u
          local.set $rem
          br 0
        end
      end
      local.get $rem
      i32.wrap_i64`,
  },
  // a's limbs shifted left by s (0 to 31) into n limbs: Knuth's D1.
  "mag.scaled": {
    params: [["a", "mag"], ["s", "i32"], ["n", "i32"]], result: "mag", locals: [["r", "mag"], ["i", "i32"]], uses: ["mag.at"],
    body: `
      local.get $n
      array.new_default $u32s
      local.set $r
      block void
        loop void
          local.get $i
          local.get $n
          i32.ge_u
          br_if 1
          local.get $r
          local.get $i
          local.get $a
          local.get $i
          call $mag.at
          i64.const 32
          i64.shl
          local.get $a
          local.get $i
          i32.const 1
          i32.sub
          call $mag.at
          i64.or
          local.get $s
          i64.extend_i32_u
          i64.shl
          i64.const 32
          i64.shr_u
          i32.wrap_i64
          array.set $u32s
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          br 0
        end
      end
      local.get $r`,
  },
  // u's quotient by v (rem 0) or its remainder (rem 1), v not 0: Knuth's
  // algorithm D (TAOCP vol. 2, 4.3.1), as Hacker's Delight's divmnu
  // writes it, with 32-bit limbs and 64-bit arithmetic. A one-limb v
  // takes mag.divsmall.
  "mag.divrem": {
    params: [["u", "mag"], ["v", "mag"], ["rem", "i32"]], result: "mag",
    locals: [["m", "i32"], ["n", "i32"], ["s", "i32"], ["j", "i32"], ["i", "i32"], ["un", "mag"], ["vn", "mag"], ["q", "mag"], ["r", "mag"], ["vtop", "i64"], ["vsec", "i64"], ["qhat", "i64"], ["rhat", "i64"], ["p", "i64"], ["t", "i64"], ["k", "i64"]],
    uses: ["mag.at", "mag.trim", "mag.cmp", "mag.of", "mag.divsmall", "mag.modsmall", "mag.scaled"],
    body: `
      local.get $u
      local.get $v
      call $mag.cmp
      i32.const 0
      i32.lt_s
      if void
        local.get $rem
        if mag
          local.get $u
        else
          i32.const 0
          array.new_default $u32s
        end
        return
      end
      local.get $v
      array.len
      local.tee $n
      i32.const 1
      i32.eq
      if void
        local.get $rem
        if mag
          local.get $u
          local.get $v
          i32.const 0
          array.get $u32s
          call $mag.modsmall
          i64.extend_i32_u
          call $mag.of
        else
          local.get $u
          local.get $v
          i32.const 0
          array.get $u32s
          call $mag.divsmall
        end
        return
      end
      local.get $u
      array.len
      local.set $m
      ;; D1: shift so v's top limb has its top bit set.
      local.get $v
      local.get $n
      i32.const 1
      i32.sub
      array.get $u32s
      i32.clz
      local.set $s
      local.get $v
      local.get $s
      local.get $n
      call $mag.scaled
      local.tee $vn
      local.get $n
      i32.const 1
      i32.sub
      array.get $u32s
      i64.extend_i32_u
      local.set $vtop
      local.get $vn
      local.get $n
      i32.const 2
      i32.sub
      array.get $u32s
      i64.extend_i32_u
      local.set $vsec
      local.get $u
      local.get $s
      local.get $m
      i32.const 1
      i32.add
      call $mag.scaled
      local.set $un
      local.get $m
      local.get $n
      i32.sub
      i32.const 1
      i32.add
      array.new_default $u32s
      local.set $q
      local.get $m
      local.get $n
      i32.sub
      local.set $j
      block void
        loop void
          local.get $j
          i32.const 0
          i32.lt_s
          br_if 1
          ;; D3: guess q̂ from the top two limbs, then correct it.
          local.get $un
          local.get $j
          local.get $n
          i32.add
          array.get $u32s
          i64.extend_i32_u
          i64.const 32
          i64.shl
          local.get $un
          local.get $j
          local.get $n
          i32.add
          i32.const 1
          i32.sub
          array.get $u32s
          i64.extend_i32_u
          i64.or
          local.tee $t
          local.get $vtop
          i64.div_u
          local.set $qhat
          local.get $t
          local.get $qhat
          local.get $vtop
          i64.mul
          i64.sub
          local.set $rhat
          block void
            loop void
              local.get $qhat
              i64.const 4294967296
              i64.ge_u
              if i32
                i32.const 1
              else
                local.get $qhat
                local.get $vsec
                i64.mul
                local.get $rhat
                i64.const 32
                i64.shl
                local.get $un
                local.get $j
                local.get $n
                i32.add
                i32.const 2
                i32.sub
                array.get $u32s
                i64.extend_i32_u
                i64.or
                i64.gt_u
              end
              i32.eqz
              br_if 1
              local.get $qhat
              i64.const 1
              i64.sub
              local.set $qhat
              local.get $rhat
              local.get $vtop
              i64.add
              local.tee $rhat
              i64.const 4294967296
              i64.lt_u
              br_if 0
            end
          end
          ;; D4: multiply and subtract.
          i64.const 0
          local.set $k
          i32.const 0
          local.set $i
          block void
            loop void
              local.get $i
              local.get $n
              i32.ge_u
              br_if 1
              local.get $qhat
              local.get $vn
              local.get $i
              array.get $u32s
              i64.extend_i32_u
              i64.mul
              local.set $p
              local.get $un
              local.get $i
              local.get $j
              i32.add
              array.get $u32s
              i64.extend_i32_u
              local.get $k
              i64.sub
              local.get $p
              i64.const 4294967295
              i64.and
              i64.sub
              local.set $t
              local.get $un
              local.get $i
              local.get $j
              i32.add
              local.get $t
              i32.wrap_i64
              array.set $u32s
              local.get $p
              i64.const 32
              i64.shr_u
              local.get $t
              i64.const 32
              i64.shr_s
              i64.sub
              local.set $k
              local.get $i
              i32.const 1
              i32.add
              local.set $i
              br 0
            end
          end
          local.get $un
          local.get $j
          local.get $n
          i32.add
          array.get $u32s
          i64.extend_i32_u
          local.get $k
          i64.sub
          local.set $t
          local.get $un
          local.get $j
          local.get $n
          i32.add
          local.get $t
          i32.wrap_i64
          array.set $u32s
          local.get $q
          local.get $j
          local.get $qhat
          i32.wrap_i64
          array.set $u32s
          ;; D6: q̂ was one too many (rarely): add v back.
          local.get $t
          i64.const 0
          i64.lt_s
          if void
            local.get $q
            local.get $j
            local.get $qhat
            i32.wrap_i64
            i32.const 1
            i32.sub
            array.set $u32s
            i64.const 0
            local.set $k
            i32.const 0
            local.set $i
            block void
              loop void
                local.get $i
                local.get $n
                i32.ge_u
                br_if 1
                local.get $un
                local.get $i
                local.get $j
                i32.add
                array.get $u32s
                i64.extend_i32_u
                local.get $vn
                local.get $i
                array.get $u32s
                i64.extend_i32_u
                i64.add
                local.get $k
                i64.add
                local.set $t
                local.get $un
                local.get $i
                local.get $j
                i32.add
                local.get $t
                i32.wrap_i64
                array.set $u32s
                local.get $t
                i64.const 32
                i64.shr_u
                local.set $k
                local.get $i
                i32.const 1
                i32.add
                local.set $i
                br 0
              end
            end
            local.get $un
            local.get $j
            local.get $n
            i32.add
            local.get $un
            local.get $j
            local.get $n
            i32.add
            array.get $u32s
            local.get $k
            i32.wrap_i64
            i32.add
            array.set $u32s
          end
          local.get $j
          i32.const 1
          i32.sub
          local.set $j
          br 0
        end
      end
      local.get $rem
      i32.eqz
      if void
        local.get $q
        call $mag.trim
        return
      end
      ;; D8: the remainder is un shifted back right by s.
      local.get $n
      array.new_default $u32s
      local.set $r
      i32.const 0
      local.set $i
      block void
        loop void
          local.get $i
          local.get $n
          i32.ge_u
          br_if 1
          local.get $r
          local.get $i
          local.get $un
          local.get $i
          i32.const 1
          i32.add
          call $mag.at
          i64.const 32
          i64.shl
          local.get $un
          local.get $i
          call $mag.at
          i64.or
          local.get $s
          i64.extend_i32_u
          i64.shr_u
          i32.wrap_i64
          array.set $u32s
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          br 0
        end
      end
      local.get $r
      call $mag.trim`,
  },
  // a·m + c, for small m and c (unsigned).
  "mag.muladd": {
    params: [["a", "mag"], ["m", "i32"], ["c", "i32"]], result: "mag", locals: [["n", "i32"], ["i", "i32"], ["r", "mag"], ["carry", "i64"], ["t", "i64"]], uses: ["mag.trim"],
    body: `
      local.get $c
      i64.extend_i32_u
      local.set $carry
      local.get $a
      array.len
      local.tee $n
      i32.const 1
      i32.add
      array.new_default $u32s
      local.set $r
      block void
        loop void
          local.get $i
          local.get $n
          i32.ge_u
          br_if 1
          local.get $a
          local.get $i
          array.get $u32s
          i64.extend_i32_u
          local.get $m
          i64.extend_i32_u
          i64.mul
          local.get $carry
          i64.add
          local.set $t
          local.get $r
          local.get $i
          local.get $t
          i32.wrap_i64
          array.set $u32s
          local.get $t
          i64.const 32
          i64.shr_u
          local.set $carry
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          br 0
        end
      end
      local.get $r
      local.get $n
      local.get $carry
      i32.wrap_i64
      array.set $u32s
      local.get $r
      call $mag.trim`,
  },
  // a · 2^k.
  "mag.shl": {
    params: [["a", "mag"], ["k", "i32"]], result: "mag", locals: [["n", "i32"], ["w", "i32"], ["i", "i32"], ["r", "mag"], ["v", "i64"]], uses: ["mag.trim"],
    body: `
      local.get $k
      i32.const 5
      i32.shr_u
      local.set $w
      local.get $a
      array.len
      local.tee $n
      local.get $w
      i32.add
      i32.const 1
      i32.add
      array.new_default $u32s
      local.set $r
      block void
        loop void
          local.get $i
          local.get $n
          i32.ge_u
          br_if 1
          local.get $a
          local.get $i
          array.get $u32s
          i64.extend_i32_u
          local.get $k
          i32.const 31
          i32.and
          i64.extend_i32_u
          i64.shl
          local.set $v
          local.get $r
          local.get $i
          local.get $w
          i32.add
          local.get $r
          local.get $i
          local.get $w
          i32.add
          array.get $u32s
          local.get $v
          i32.wrap_i64
          i32.or
          array.set $u32s
          local.get $r
          local.get $i
          local.get $w
          i32.add
          i32.const 1
          i32.add
          local.get $v
          i64.const 32
          i64.shr_u
          i32.wrap_i64
          array.set $u32s
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          br 0
        end
      end
      local.get $r
      call $mag.trim`,
  },
  // The Float64 nearest a (ties to even, Infinity past the largest), as
  // JavaScript's Number of a BigInt: its top 64 bits, any bit below
  // kept as the last one, rounded once, then scaled by a power of two.
  "mag.toNumber": {
    params: [["a", "mag"]], result: "f64", locals: [["n", "i32"], ["lz", "i32"], ["i", "i32"], ["top", "i64"], ["lo", "i64"], ["e", "i32"]], uses: ["mag.at"],
    body: `
      local.get $a
      array.len
      local.tee $n
      i32.const 2
      i32.le_u
      if void
        local.get $a
        i32.const 0
        call $mag.at
        local.get $a
        i32.const 1
        call $mag.at
        i64.const 32
        i64.shl
        i64.or
        f64.convert_i64_u
        return
      end
      local.get $a
      local.get $n
      i32.const 1
      i32.sub
      array.get $u32s
      i32.clz
      local.set $lz
      local.get $a
      local.get $n
      i32.const 3
      i32.sub
      call $mag.at
      local.set $lo
      local.get $a
      local.get $n
      i32.const 1
      i32.sub
      call $mag.at
      local.get $lz
      i32.const 32
      i32.add
      i64.extend_i32_u
      i64.shl
      local.get $a
      local.get $n
      i32.const 2
      i32.sub
      call $mag.at
      local.get $lz
      i64.extend_i32_u
      i64.shl
      i64.or
      local.get $lo
      i32.const 32
      local.get $lz
      i32.sub
      i64.extend_i32_u
      i64.shr_u
      i64.or
      local.set $top
      ;; the bits below the top 64: those of lo, and every lower limb
      local.get $lo
      i64.const 1
      i32.const 32
      local.get $lz
      i32.sub
      i64.extend_i32_u
      i64.shl
      i64.const 1
      i64.sub
      i64.and
      i64.eqz
      i32.eqz
      local.set $i
      block void
        loop void
          local.get $i
          br_if 1
          local.get $e
          local.get $n
          i32.const 3
          i32.sub
          i32.ge_u
          br_if 1
          local.get $a
          local.get $e
          array.get $u32s
          i32.const 0
          i32.ne
          local.set $i
          local.get $e
          i32.const 1
          i32.add
          local.set $e
          br 0
        end
      end
      local.get $top
      local.get $i
      i64.extend_i32_u
      i64.or
      f64.convert_i64_u
      local.get $n
      i32.const 5
      i32.shl
      local.get $lz
      i32.sub
      i32.const 64
      i32.sub
      local.tee $e
      i32.const 1023
      i32.gt_s
      if f64
        f64.const 1e308
        f64.const 10
        f64.mul
      else
        local.get $e
        i32.const 1023
        i32.add
        i64.extend_i32_u
        i64.const 52
        i64.shl
        f64.reinterpret_i64
      end
      f64.mul`,
  },
  // a's digits, 10⁹ at a time from the end.
  "mag.show": {
    params: [["a", "mag"]], result: "text", locals: [["m", "mag"], ["c", "i32"], ["out", "text"], ["s", "text"]], uses: ["mag.modsmall", "mag.divsmall", "int64.show", "text.concat"],
    body: `
      local.get $a
      local.set $m
      i32.const 0
      array.new_default $bytes
      local.set $out
      block void
        loop void
          local.get $m
          i32.const 1000000000
          call $mag.modsmall
          local.set $c
          local.get $m
          i32.const 1000000000
          call $mag.divsmall
          local.set $m
          local.get $c
          i64.extend_i32_u
          call $int64.show
          local.set $s
          local.get $m
          array.len
          i32.eqz
          if void
            local.get $s
            local.get $out
            call $text.concat
            local.set $out
            br 2
          end
          i32.const 48
          i32.const 9
          local.get $s
          array.len
          i32.sub
          array.new $bytes
          local.get $s
          call $text.concat
          local.get $out
          call $text.concat
          local.set $out
          br 0
        end
      end
      local.get $out`,
  },
  // Whether x is below 0, and its magnitude.
  "int.negative": {
    params: [["x", "int"]], result: "i32", locals: [], uses: [], native: true,
    body: `
      local.get $x
      ref.test i31
      if i32
        local.get $x
        ref.cast i31
        i31.get_s
        i32.const 0
        i32.lt_s
      else
        local.get $x
        ref.test $big
        if i32
          local.get $x
          ref.cast $big
          struct.get $big 0
          i64.const 0
          i64.lt_s
        else
          local.get $x
          ref.cast $huge
          struct.get $huge 0
        end
      end`,
  },
  "int.mag": {
    params: [["x", "int"]], result: "mag", locals: [["v", "i64"]], uses: ["int.small", "mag.of"], native: true,
    body: `
      local.get $x
      ref.test $huge
      if mag
        local.get $x
        ref.cast $huge
        struct.get $huge 1
      else
        local.get $x
        call $int.small
        local.tee $v
        i64.const 0
        i64.lt_s
        if i64
          i64.const 0
          local.get $v
          i64.sub
        else
          local.get $v
        end
        call $mag.of
      end`,
  },
  // The Int with this sign and magnitude, in its one form.
  "int.norm": {
    params: [["neg", "i32"], ["m", "mag"]], result: "int", locals: [["u", "i64"]], uses: ["mag.at", "int.of"], native: true,
    body: `
      local.get $m
      array.len
      i32.const 2
      i32.le_u
      if void
        local.get $m
        i32.const 0
        call $mag.at
        local.get $m
        i32.const 1
        call $mag.at
        i64.const 32
        i64.shl
        i64.or
        local.set $u
        local.get $neg
        if void
          local.get $u
          i64.const -9223372036854775808
          i64.le_u
          if void
            i64.const 0
            local.get $u
            i64.sub
            call $int.of
            return
          end
        else
          local.get $u
          i64.const 0
          i64.ge_s
          if void
            local.get $u
            call $int.of
            return
          end
        end
      end
      local.get $neg
      local.get $m
      struct.new $huge`,
  },
  // Sign and magnitude plus sign and magnitude.
  "int.addsm": {
    params: [["na", "i32"], ["ma", "mag"], ["nb", "i32"], ["mb", "mag"]], result: "int", locals: [["c", "i32"]], uses: ["mag.add", "mag.sub", "mag.cmp", "int.norm"], native: true,
    body: `
      local.get $na
      local.get $nb
      i32.eq
      if void
        local.get $na
        local.get $ma
        local.get $mb
        call $mag.add
        call $int.norm
        return
      end
      local.get $ma
      local.get $mb
      call $mag.cmp
      local.tee $c
      i32.eqz
      if void
        i32.const 0
        ref.i31
        return
      end
      local.get $c
      i32.const 0
      i32.gt_s
      if int
        local.get $na
        local.get $ma
        local.get $mb
        call $mag.sub
        call $int.norm
      else
        local.get $nb
        local.get $mb
        local.get $ma
        call $mag.sub
        call $int.norm
      end`,
  },
  "int.add": {
    params: [["a", "int"], ["b", "int"]], result: "int", locals: [["x", "i64"], ["y", "i64"], ["r", "i64"]], uses: ["int.small", "int.of", "int.negative", "int.mag", "int.addsm"], native: true,
    body: `
      local.get $a
      ref.test $huge
      local.get $b
      ref.test $huge
      i32.or
      i32.eqz
      if void
        local.get $a
        call $int.small
        local.tee $x
        local.get $b
        call $int.small
        local.tee $y
        i64.add
        local.set $r
        ;; no overflow: the answer has the sign of one of them
        local.get $x
        local.get $r
        i64.xor
        local.get $y
        local.get $r
        i64.xor
        i64.and
        i64.const 0
        i64.ge_s
        if void
          local.get $r
          call $int.of
          return
        end
      end
      local.get $a
      call $int.negative
      local.get $a
      call $int.mag
      local.get $b
      call $int.negative
      local.get $b
      call $int.mag
      call $int.addsm`,
  },
  "int.sub": {
    params: [["a", "int"], ["b", "int"]], result: "int", locals: [["x", "i64"], ["y", "i64"], ["r", "i64"]], uses: ["int.small", "int.of", "int.negative", "int.mag", "int.addsm"], native: true,
    body: `
      local.get $a
      ref.test $huge
      local.get $b
      ref.test $huge
      i32.or
      i32.eqz
      if void
        local.get $a
        call $int.small
        local.tee $x
        local.get $b
        call $int.small
        local.tee $y
        i64.sub
        local.set $r
        local.get $x
        local.get $y
        i64.xor
        local.get $x
        local.get $r
        i64.xor
        i64.and
        i64.const 0
        i64.ge_s
        if void
          local.get $r
          call $int.of
          return
        end
      end
      local.get $a
      call $int.negative
      local.get $a
      call $int.mag
      local.get $b
      call $int.negative
      i32.eqz
      local.get $b
      call $int.mag
      call $int.addsm`,
  },
  "int.mul": {
    params: [["a", "int"], ["b", "int"]], result: "int", locals: [["x", "i64"], ["y", "i64"], ["r", "i64"]], uses: ["int.small", "int.of", "int.negative", "int.mag", "mag.mul", "int.norm"], native: true,
    body: `
      local.get $a
      ref.test i31
      local.get $b
      ref.test i31
      i32.and
      if void
        local.get $a
        call $int.small
        local.get $b
        call $int.small
        i64.mul
        call $int.of
        return
      end
      ;; two i64s whose product fits one: it doesn't when r / x isn't y,
      ;; or x is −1 and y the least i64 (whose quotient traps)
      local.get $a
      ref.test $huge
      local.get $b
      ref.test $huge
      i32.or
      i32.eqz
      if void
        local.get $a
        call $int.small
        local.tee $x
        local.get $b
        call $int.small
        local.tee $y
        i64.mul
        local.set $r
        local.get $x
        i64.eqz
        if void
          i64.const 0
          call $int.of
          return
        end
        local.get $x
        i64.const -1
        i64.eq
        if void
          local.get $y
          i64.const -9223372036854775808
          i64.ne
          if void
            local.get $r
            call $int.of
            return
          end
        else
          local.get $r
          local.get $x
          i64.div_s
          local.get $y
          i64.eq
          if void
            local.get $r
            call $int.of
            return
          end
        end
      end
      local.get $a
      call $int.negative
      local.get $b
      call $int.negative
      i32.xor
      local.get $a
      call $int.mag
      local.get $b
      call $int.mag
      call $mag.mul
      call $int.norm`,
  },
  "int.neg": {
    params: [["a", "int"]], result: "int", locals: [["x", "i64"]], uses: ["int.small", "int.of", "int.norm", "mag.of"], native: true,
    body: `
      local.get $a
      ref.test $huge
      if int
        local.get $a
        ref.cast $huge
        struct.get $huge 0
        i32.eqz
        local.get $a
        ref.cast $huge
        struct.get $huge 1
        call $int.norm
      else
        local.get $a
        call $int.small
        local.tee $x
        i64.const -9223372036854775808
        i64.eq
        if int
          i32.const 0
          local.get $x
          call $mag.of
          struct.new $huge
        else
          i64.const 0
          local.get $x
          i64.sub
          call $int.of
        end
      end`,
  },
  "int.abs": {
    params: [["a", "int"]], result: "int", locals: [], uses: ["int.negative", "int.neg"], native: true,
    body: `
      local.get $a
      call $int.negative
      if int
        local.get $a
        call $int.neg
      else
        local.get $a
      end`,
  },
  "int.less": {
    params: [["a", "int"], ["b", "int"]], result: "i32", locals: [["na", "i32"], ["nb", "i32"], ["c", "i32"]], uses: ["int.small", "int.negative", "int.mag", "mag.cmp"], native: true,
    body: `
      local.get $a
      ref.test $huge
      local.get $b
      ref.test $huge
      i32.or
      i32.eqz
      if void
        local.get $a
        call $int.small
        local.get $b
        call $int.small
        i64.lt_s
        return
      end
      local.get $a
      call $int.negative
      local.tee $na
      local.get $b
      call $int.negative
      local.tee $nb
      i32.ne
      if void
        local.get $na
        return
      end
      local.get $a
      call $int.mag
      local.get $b
      call $int.mag
      call $mag.cmp
      local.set $c
      local.get $na
      if i32
        local.get $c
        i32.const 0
        i32.gt_s
      else
        local.get $c
        i32.const 0
        i32.lt_s
      end`,
  },
  "int.equal": {
    params: [["a", "int"], ["b", "int"]], result: "i32", locals: [], uses: ["int.small", "int.negative", "int.mag", "mag.cmp"], native: true,
    body: `
      local.get $a
      ref.test $huge
      local.get $b
      ref.test $huge
      i32.or
      i32.eqz
      if void
        local.get $a
        call $int.small
        local.get $b
        call $int.small
        i64.eq
        return
      end
      local.get $a
      call $int.negative
      local.get $b
      call $int.negative
      i32.eq
      local.get $a
      call $int.mag
      local.get $b
      call $int.mag
      call $mag.cmp
      i32.eqz
      i32.and`,
  },
  "int.toNumber": {
    params: [["a", "int"]], result: "f64", locals: [], uses: ["int.small", "int.mag", "mag.toNumber"], native: true,
    body: `
      local.get $a
      ref.test $huge
      if f64
        local.get $a
        call $int.mag
        call $mag.toNumber
        f64.const -1
        f64.const 1
        local.get $a
        ref.cast $huge
        struct.get $huge 0
        select
        f64.mul
      else
        local.get $a
        call $int.small
        f64.convert_i64_s
      end`,
  },
  "int.show": {
    params: [["a", "int"]], result: "text", locals: [], uses: ["int.small", "int64.show", "mag.show", "text.concat"], native: true,
    body: `
      local.get $a
      ref.test $huge
      if text
        local.get $a
        ref.cast $huge
        struct.get $huge 0
        if text
          i32.const 45
          array.new_fixed $bytes 1
        else
          i32.const 0
          array.new_default $bytes
        end
        local.get $a
        ref.cast $huge
        struct.get $huge 1
        call $mag.show
        call $text.concat
      else
        local.get $a
        call $int.small
        call $int64.show
      end`,
  },
  // The whole part of x, past 2⁶³ from its bits: its significand moved up.
  "int.wholePart": {
    params: [["x", "f64"]], result: "int", locals: [["y", "f64"], ["bits", "i64"], ["st", "i32"]], uses: ["int64.wholePart", "int.of", "mag.of", "mag.shl", "int.norm"], partial: true, native: true,
    body: `
      local.get $x
      f64.floor
      local.tee $y
      f64.abs
      f64.const 9.2e18
      f64.ge
      local.get $y
      local.get $y
      f64.sub
      f64.const 0
      f64.eq
      i32.and
      if void
        local.get $y
        f64.const 0
        f64.lt
        local.get $y
        i64.reinterpret_f64
        local.tee $bits
        i64.const 4503599627370495
        i64.and
        i64.const 4503599627370496
        i64.or
        call $mag.of
        local.get $bits
        i64.const 52
        i64.shr_u
        i32.wrap_i64
        i32.const 2047
        i32.and
        i32.const 1075
        i32.sub
        call $mag.shl
        call $int.norm
        i32.const 0
        return
      end
      local.get $x
      call $int64.wholePart
      local.set $st
      call $int.of
      local.get $st`,
  },
  // Up to 18 digits as an i64; more, 32 bits at a time.
  "int.read": {
    params: [["t", "text"]], result: "int", locals: [["i", "i32"], ["n", "i32"], ["neg", "i32"], ["c", "i32"], ["m", "mag"], ["st", "i32"]], uses: ["int64.read", "int.of", "mag.muladd", "int.norm"], partial: true, native: true,
    body: `
      local.get $t
      array.len
      local.set $n
      local.get $n
      if void
        local.get $t
        i32.const 0
        array.get_u $bytes
        i32.const 45
        i32.eq
        local.set $neg
      end
      local.get $n
      local.get $neg
      i32.sub
      i32.const 18
      i32.le_u
      if void
        local.get $t
        call $int64.read
        local.set $st
        call $int.of
        local.get $st
        return
      end
      local.get $neg
      local.set $i
      ;; no zeros in front
      local.get $t
      local.get $i
      array.get_u $bytes
      i32.const 48
      i32.eq
      if void
        ref.null eq
        i32.const 1
        return
      end
      i32.const 0
      array.new_default $u32s
      local.set $m
      block void
        loop void
          local.get $i
          local.get $n
          i32.ge_u
          br_if 1
          local.get $t
          local.get $i
          array.get_u $bytes
          i32.const 48
          i32.sub
          local.tee $c
          i32.const 9
          i32.gt_u
          if void
            ref.null eq
            i32.const 1
            return
          end
          local.get $m
          i32.const 10
          local.get $c
          call $mag.muladd
          local.set $m
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          br 0
        end
      end
      local.get $neg
      local.get $m
      call $int.norm
      i32.const 0`,
  },
  // An Int from an i64, and back: an i31 while it fits in 31 bits, else a
  // $big holding the i64 (a $huge has its own, int.norm).
  "int.of": {
    params: [["v", "i64"]], result: "int", locals: [], uses: [], native: true,
    body: `
      local.get $v
      i64.const 1073741824
      i64.add
      i64.const 2147483648
      i64.lt_u
      if int
        local.get $v
        i32.wrap_i64
        ref.i31
      else
        local.get $v
        struct.new $big
      end`,
  },
  "int.small": {
    params: [["x", "int"]], result: "i64", locals: [], uses: [], native: true,
    body: `
      local.get $x
      ref.test i31
      if i64
        local.get $x
        ref.cast i31
        i31.get_s
        i64.extend_i32_s
      else
        local.get $x
        ref.cast $big
        struct.get $big 0
      end`,
  },
  // The host's way to a $huge, which doesn't fit Int.get's i64: its limb
  // count, negative when it's negative (0 when it isn't a $huge), and its
  // limbs; and to make one, limb by limb, least significant first.
  // An Int as an i64, one past an i64 as the nearest end (C101): the
  // Ints a function on i64s takes are positions and codes, where one that
  // big is past every end (slice clamps it, an item there is none).
  "int.clamped": {
    params: [["x", "int"]], result: "i64", locals: [], uses: ["int.small", "int.negative"], native: true,
    body: `
      local.get $x
      ref.test $huge
      if i64
        local.get $x
        call $int.negative
        if i64
          i64.const -9223372036854775808
        else
          i64.const 9223372036854775807
        end
      else
        local.get $x
        call $int.small
      end`,
  },
  "int.limbs": {
    params: [["x", "int"]], result: "i32", locals: [["n", "i32"]], uses: [], native: true,
    body: `
      local.get $x
      ref.test $huge
      if i32
        local.get $x
        ref.cast $huge
        struct.get $huge 1
        array.len
        local.set $n
        i32.const 0
        local.get $n
        i32.sub
        local.get $n
        local.get $x
        ref.cast $huge
        struct.get $huge 0
        select
      else
        i32.const 0
      end`,
  },
  "int.limb": {
    params: [["x", "int"], ["i", "i32"]], result: "i32", locals: [], uses: [], native: true,
    body: `
      local.get $x
      ref.cast $huge
      struct.get $huge 1
      local.get $i
      array.get $u32s`,
  },
  "int.huge": {
    params: [["neg", "i32"], ["n", "i32"]], result: "int", locals: [], uses: [], native: true,
    body: `
      local.get $neg
      local.get $n
      array.new_default $u32s
      struct.new $huge`,
  },
  "int.setLimb": {
    params: [["x", "int"], ["i", "i32"], ["v", "i32"]], result: "void", locals: [], uses: [], native: true,
    body: `
      local.get $x
      ref.cast $huge
      struct.get $huge 1
      local.get $i
      local.get $v
      array.set $u32s`,
  },
  // std.ts's show of a Float64 (floatText): a whole number as its digits,
  // a nonzero one below 1e-6 in size by its shortest digits, any other
  // rounded to 9 places, written as JavaScript writes it: plain decimals
  // of at most 15 digits directly (which is then exactly what JavaScript
  // writes), otherwise by number.js.
  // The shortest digits that read back as it (show exactly).
  "number.exact": { params: [["x", "f64"]], result: "text", locals: [], uses: ["number.js"], body: "local.get $x\ncall $number.js" },
  "number.show": {
    params: [["x", "f64"]], result: "text", locals: [["y", "f64"], ["r", "f64"], ["n", "i64"], ["m", "i64"], ["f", "i64"], ["buf", "text"], ["i", "i32"], ["out", "text"], ["y_text", "text"]],
    uses: ["int64.show", "text.concat", "number.js", "number.tiny"],
    body: `
      ;; A nonzero number smaller than 1e-6 in size: its shortest digits,
      ;; never 0 (L154).
      local.get $x
      f64.const 0
      f64.ne
      local.get $x
      f64.abs
      f64.const 1e-6
      f64.lt
      i32.and
      if void
        local.get $x
        call $number.js
        return
      end
      local.get $x
      f64.floor
      local.get $x
      f64.eq
      if void
        local.get $x
        f64.abs
        f64.const 9007199254740992
        f64.lt
        if void
          local.get $x
          i64.trunc_f64_s
          call $int64.show
          return
        end
        local.get $x
        call $number.js
        return
      end
      local.get $x
      local.get $x
      f64.ne
      if void
        local.get $x
        call $number.js
        return
      end
      ;; Math.round(x·1e9): ties toward +∞
      local.get $x
      f64.const 1e9
      f64.mul
      local.tee $y
      f64.floor
      local.set $r
      local.get $y
      local.get $r
      f64.sub
      f64.const 0.5
      f64.ge
      if void
        local.get $r
        f64.const 1
        f64.add
        local.set $r
      end
      local.get $r
      f64.abs
      f64.const 9.2e18
      f64.ge
      if void
        local.get $r
        f64.const 1e9
        f64.div
        call $number.js
        return
      end
      ;; below 1e-6 (and not 0), JavaScript writes 5.5e-7
      local.get $r
      f64.abs
      f64.const 1000
      f64.lt
      local.get $r
      f64.const 0
      f64.ne
      i32.and
      if void
        local.get $r
        call $number.tiny
        return
      end
      ;; rounded to 0 (x below 5e-10)
      local.get $r
      f64.const 0
      f64.eq
      if void
        i64.const 0
        call $int64.show
        return
      end
      ;; more than 15 digits after the zeros at the end go: JavaScript's
      ;; shortest form may have fewer
      local.get $r
      f64.abs
      i64.trunc_f64_s
      local.set $m
      block void
        loop void
          local.get $m
          i64.const 10
          i64.rem_u
          i64.const 0
          i64.ne
          br_if 1
          local.get $m
          i64.const 10
          i64.div_u
          local.set $m
          br 0
        end
      end
      local.get $m
      i64.const 1000000000000000
      i64.ge_u
      if void
        local.get $r
        f64.const 1e9
        f64.div
        call $number.js
        return
      end
      local.get $r
      i64.trunc_f64_s
      local.tee $n
      i64.const 0
      i64.lt_s
      if i64
        i64.const 0
        local.get $n
        i64.sub
      else
        local.get $n
      end
      local.tee $m
      i64.const 1000000000
      i64.rem_u
      local.set $f
      ;; the whole part, with its sign
      local.get $n
      i64.const 0
      i64.lt_s
      if text
        i32.const 45
        array.new_fixed $bytes 1
      else
        i32.const 0
        array.new_default $bytes
      end
      local.get $m
      i64.const 1000000000
      i64.div_u
      call $int64.show
      call $text.concat
      local.set $out
      local.get $f
      i64.eqz
      if void
        local.get $out
        return
      end
      ;; "." and nine digits, without the zeros at the end
      i32.const 10
      array.new_default $bytes
      local.set $buf
      local.get $buf
      i32.const 0
      i32.const 46
      array.set $bytes
      i32.const 10
      local.set $i
      loop void
        local.get $i
        i32.const 1
        i32.sub
        local.set $i
        local.get $buf
        local.get $i
        local.get $f
        i64.const 10
        i64.rem_u
        i32.wrap_i64
        i32.const 48
        i32.add
        array.set $bytes
        local.get $f
        i64.const 10
        i64.div_u
        local.set $f
        local.get $i
        i32.const 1
        i32.gt_u
        br_if 0
      end
      i32.const 10
      local.set $i
      block void
      loop void
        local.get $buf
        local.get $i
        i32.const 1
        i32.sub
        array.get_u $bytes
        i32.const 48
        i32.ne
        br_if 1
        local.get $i
        i32.const 1
        i32.sub
        local.set $i
        br 0
      end
      end
      local.get $i
      array.new_default $bytes
      local.set $y_text
      local.get $y_text
      i32.const 0
      local.get $buf
      i32.const 0
      local.get $i
      array.copy $bytes $bytes
      local.get $out
      local.get $y_text
      call $text.concat`,
  },
  // r·10⁻⁹ for a whole r of 1 to 999 (and its sign), as JavaScript writes
  // it: r's digits without the zeros at the end, a point after the first,
  // then e-7, e-8 or e-9.
  "number.tiny": {
    params: [["r", "f64"]], result: "text", locals: [["d", "text"], ["n", "i32"], ["out", "text"], ["part", "text"]], uses: ["int64.show", "text.concat"],
    body: `
      local.get $r
      f64.abs
      i64.trunc_f64_s
      call $int64.show
      local.tee $d
      array.len
      local.set $n
      block void
        loop void
          local.get $d
          local.get $n
          i32.const 1
          i32.sub
          array.get_u $bytes
          i32.const 48
          i32.ne
          br_if 1
          local.get $n
          i32.const 1
          i32.sub
          local.set $n
          br 0
        end
      end
      local.get $r
      f64.const 0
      f64.lt
      if text
        i32.const 45
        array.new_fixed $bytes 1
      else
        i32.const 0
        array.new_default $bytes
      end
      local.get $d
      i32.const 0
      array.get_u $bytes
      array.new_fixed $bytes 1
      call $text.concat
      local.set $out
      local.get $n
      i32.const 1
      i32.gt_u
      if void
        local.get $n
        array.new_default $bytes
        local.tee $part
        i32.const 0
        i32.const 46
        array.set $bytes
        local.get $part
        i32.const 1
        local.get $d
        i32.const 1
        local.get $n
        i32.const 1
        i32.sub
        array.copy $bytes $bytes
        local.get $out
        local.get $part
        call $text.concat
        local.set $out
      end
      local.get $out
      i32.const 101
      i32.const 45
      i32.const 58
      local.get $d
      array.len
      i32.sub
      array.new_fixed $bytes 3
      call $text.concat`,
  },
  // IEEE remainder of x by y with x's sign, which is JavaScript's x % y
  // and WebAssembly lacks: adapted from musl's fmod (src/math/fmod.c, MIT
  // licence), shifting y's significand along x's, so it's exact.
  "number.fmod": {
    params: [["x", "f64"], ["y", "f64"]], result: "f64", locals: [["ux", "i64"], ["uy", "i64"], ["ex", "i64"], ["ey", "i64"], ["sx", "i64"], ["i", "i64"]], uses: [],
    body: `
      local.get $x
      i64.reinterpret_f64
      local.tee $ux
      i64.const 52
      i64.shr_u
      i64.const 2047
      i64.and
      local.set $ex
      local.get $y
      i64.reinterpret_f64
      local.tee $uy
      i64.const 52
      i64.shr_u
      i64.const 2047
      i64.and
      local.set $ey
      local.get $ux
      i64.const 63
      i64.shr_u
      local.set $sx
      ;; y zero or NaN, or x infinite or NaN: NaN
      local.get $uy
      i64.const 1
      i64.shl
      i64.eqz
      local.get $y
      local.get $y
      f64.ne
      i32.or
      local.get $ex
      i64.const 2047
      i64.eq
      i32.or
      if void
        local.get $x
        local.get $y
        f64.mul
        local.get $x
        local.get $y
        f64.mul
        f64.div
        return
      end
      ;; |x| <= |y|
      local.get $ux
      i64.const 1
      i64.shl
      local.get $uy
      i64.const 1
      i64.shl
      i64.le_u
      if void
        local.get $ux
        i64.const 1
        i64.shl
        local.get $uy
        i64.const 1
        i64.shl
        i64.eq
        if void
          f64.const 0
          local.get $x
          f64.mul
          return
        end
        local.get $x
        return
      end
      ;; the significands, normalized
      local.get $ex
      i64.eqz
      if void
        local.get $ux
        i64.const 12
        i64.shl
        local.set $i
        block void
          loop void
            local.get $i
            i64.const 63
            i64.shr_u
            i64.eqz
            i32.eqz
            br_if 1
            local.get $ex
            i64.const 1
            i64.sub
            local.set $ex
            local.get $i
            i64.const 1
            i64.shl
            local.set $i
            br 0
          end
        end
        local.get $ux
        i64.const 1
        local.get $ex
        i64.sub
        i64.shl
        local.set $ux
      else
        local.get $ux
        i64.const 4503599627370495
        i64.and
        i64.const 4503599627370496
        i64.or
        local.set $ux
      end
      local.get $ey
      i64.eqz
      if void
        local.get $uy
        i64.const 12
        i64.shl
        local.set $i
        block void
          loop void
            local.get $i
            i64.const 63
            i64.shr_u
            i64.eqz
            i32.eqz
            br_if 1
            local.get $ey
            i64.const 1
            i64.sub
            local.set $ey
            local.get $i
            i64.const 1
            i64.shl
            local.set $i
            br 0
          end
        end
        local.get $uy
        i64.const 1
        local.get $ey
        i64.sub
        i64.shl
        local.set $uy
      else
        local.get $uy
        i64.const 4503599627370495
        i64.and
        i64.const 4503599627370496
        i64.or
        local.set $uy
      end
      ;; x mod y, a bit at a time
      block void
        loop void
          local.get $ex
          local.get $ey
          i64.gt_s
          i32.eqz
          br_if 1
          local.get $ux
          local.get $uy
          i64.sub
          local.tee $i
          i64.const 63
          i64.shr_u
          i64.eqz
          if void
            local.get $i
            i64.eqz
            if void
              f64.const 0
              local.get $x
              f64.mul
              return
            end
            local.get $i
            local.set $ux
          end
          local.get $ux
          i64.const 1
          i64.shl
          local.set $ux
          local.get $ex
          i64.const 1
          i64.sub
          local.set $ex
          br 0
        end
      end
      local.get $ux
      local.get $uy
      i64.sub
      local.tee $i
      i64.const 63
      i64.shr_u
      i64.eqz
      if void
        local.get $i
        i64.eqz
        if void
          f64.const 0
          local.get $x
          f64.mul
          return
        end
        local.get $i
        local.set $ux
      end
      block void
        loop void
          local.get $ux
          i64.const 52
          i64.shr_u
          i64.eqz
          i32.eqz
          br_if 1
          local.get $ux
          i64.const 1
          i64.shl
          local.set $ux
          local.get $ex
          i64.const 1
          i64.sub
          local.set $ex
          br 0
        end
      end
      ;; scaled back, with x's sign
      local.get $ex
      i64.const 0
      i64.gt_s
      if i64
        local.get $ux
        i64.const 4503599627370496
        i64.sub
        local.get $ex
        i64.const 52
        i64.shl
        i64.or
      else
        local.get $ux
        i64.const 1
        local.get $ex
        i64.sub
        i64.shr_u
      end
      local.get $sx
      i64.const 63
      i64.shl
      i64.or
      f64.reinterpret_i64`,
  },
  // An Int in 32 bits (C66c, `shader`), as WGSL and js-scalar.ts hold it:
  // + − × negate and abs past 32 bits spend the fuel, as a budget running
  // out does; a quotient or remainder by 0, a negative power and the whole
  // part of NaN or ∞ set $none, the flag `first` looks at (wasm.ts).
  "int32.iadd": { params: [["a", "i32"], ["b", "i32"]], result: "i32", locals: [["r", "i64"]], uses: [], body: `
      local.get $a
      i64.extend_i32_s
      local.get $b
      i64.extend_i32_s
      i64.add
      local.set $r
      local.get $r
      i64.const 2147483647
      i64.gt_s
      local.get $r
      i64.const -2147483648
      i64.lt_s
      i32.or
      if void
        f64.const -1
        global.set $fuel
      end
      local.get $r
      i32.wrap_i64` },
  "int32.isub": { params: [["a", "i32"], ["b", "i32"]], result: "i32", locals: [["r", "i64"]], uses: [], body: `
      local.get $a
      i64.extend_i32_s
      local.get $b
      i64.extend_i32_s
      i64.sub
      local.set $r
      local.get $r
      i64.const 2147483647
      i64.gt_s
      local.get $r
      i64.const -2147483648
      i64.lt_s
      i32.or
      if void
        f64.const -1
        global.set $fuel
      end
      local.get $r
      i32.wrap_i64` },
  "int32.imul": { params: [["a", "i32"], ["b", "i32"]], result: "i32", locals: [["r", "i64"]], uses: [], body: `
      local.get $a
      i64.extend_i32_s
      local.get $b
      i64.extend_i32_s
      i64.mul
      local.set $r
      local.get $r
      i64.const 2147483647
      i64.gt_s
      local.get $r
      i64.const -2147483648
      i64.lt_s
      i32.or
      if void
        f64.const -1
        global.set $fuel
      end
      local.get $r
      i32.wrap_i64` },
  "int32.ineg": { params: [["a", "i32"]], result: "i32", locals: [["r", "i64"]], uses: [], body: `
      i64.const 0
      local.get $a
      i64.extend_i32_s
      i64.sub
      local.set $r
      local.get $r
      i64.const 2147483647
      i64.gt_s
      local.get $r
      i64.const -2147483648
      i64.lt_s
      i32.or
      if void
        f64.const -1
        global.set $fuel
      end
      local.get $r
      i32.wrap_i64` },
  "int32.iabs": { params: [["a", "i32"]], result: "i32", locals: [["r", "i64"]], uses: [], body: `
      local.get $a
      i64.extend_i32_s
      local.set $r
      local.get $r
      i64.const 0
      i64.lt_s
      if void
        i64.const 0
        local.get $r
        i64.sub
        local.set $r
      end
      local.get $r
      i64.const 2147483647
      i64.gt_s
      local.get $r
      i64.const -2147483648
      i64.lt_s
      i32.or
      if void
        f64.const -1
        global.set $fuel
      end
      local.get $r
      i32.wrap_i64` },
  // Rounded down, as Math.floor(a / b).
  "int32.iquot": { params: [["a", "i32"], ["b", "i32"]], result: "i32", locals: [["r", "i64"]], uses: [], body: `
      local.get $b
      i32.eqz
      if void
        i32.const 1
        global.set $none
        i32.const 0
        return
      end
      local.get $a
      i64.extend_i32_s
      local.get $b
      i64.extend_i32_s
      i64.div_s
      local.set $r
      local.get $a
      local.get $b
      i32.rem_s
      i32.eqz
      i32.eqz
      local.get $a
      i32.const 0
      i32.lt_s
      local.get $b
      i32.const 0
      i32.lt_s
      i32.ne
      i32.and
      if void
        local.get $r
        i64.const 1
        i64.sub
        local.set $r
      end
      local.get $r
      i64.const 2147483647
      i64.gt_s
      local.get $r
      i64.const -2147483648
      i64.lt_s
      i32.or
      if void
        f64.const -1
        global.set $fuel
      end
      local.get $r
      i32.wrap_i64` },
  // The remainder with b's sign.
  "int32.irem": { params: [["a", "i32"], ["b", "i32"]], result: "i32", locals: [["r", "i64"]], uses: [], body: `
      local.get $b
      i32.eqz
      if void
        i32.const 1
        global.set $none
        i32.const 0
        return
      end
      local.get $a
      i64.extend_i32_s
      local.get $b
      i64.extend_i32_s
      i64.rem_s
      local.set $r
      local.get $r
      i64.eqz
      i32.eqz
      local.get $r
      i64.const 0
      i64.lt_s
      local.get $b
      i32.const 0
      i32.lt_s
      i32.ne
      i32.and
      if void
        local.get $r
        local.get $b
        i64.extend_i32_s
        i64.add
        local.set $r
      end
      local.get $r
      i32.wrap_i64` },
  // By squaring, each step an int32 multiply.
  "int32.ipow": { params: [["a", "i32"], ["n", "i32"]], result: "i32", locals: [["r", "i32"], ["b", "i32"]], uses: ["int32.imul"], body: `
      local.get $n
      i32.const 0
      i32.lt_s
      if void
        i32.const 1
        global.set $none
        i32.const 0
        return
      end
      i32.const 1
      local.set $r
      local.get $a
      local.set $b
      block void
        loop void
          local.get $n
          i32.eqz
          br_if 1
          local.get $n
          i32.const 1
          i32.and
          if void
            local.get $r
            local.get $b
            call $int32.imul
            local.set $r
          end
          local.get $n
          i32.const 1
          i32.shr_u
          local.set $n
          local.get $n
          if void
            local.get $b
            local.get $b
            call $int32.imul
            local.set $b
          end
          br 0
        end
      end
      local.get $r` },
  "int32.iwhole": { params: [["x", "f64"]], result: "i32", locals: [["f", "f64"]], uses: [], body: `
      local.get $x
      local.get $x
      f64.sub
      f64.const 0
      f64.ne
      if void
        i32.const 1
        global.set $none
        i32.const 0
        return
      end
      local.get $x
      f64.floor
      local.set $f
      local.get $f
      f64.const -2147483648
      f64.lt
      local.get $f
      f64.const 2147483648
      f64.ge
      i32.or
      if void
        f64.const -1
        global.set $fuel
        i32.const 0
        return
      end
      local.get $f
      i32.trunc_f64_s` },
  // std.ts's mod: ((a % b) + b) % b, the remainder with b's sign.
  "number.mod": {
    params: [["a", "f64"], ["b", "f64"]], result: "f64", locals: [], uses: ["number.fmod"],
    body: "local.get $a\nlocal.get $b\ncall $number.fmod\nlocal.get $b\nf64.add\nlocal.get $b\ncall $number.fmod",
  },
  // For the host, which can't make or read an array itself: a text of n
  // bytes to fill, filling one, and reading one back.
  "text.new": { params: [["n", "i32"]], result: "text", locals: [], uses: [], body: "local.get $n\narray.new_default $bytes" },
  "text.put": { params: [["t", "text"], ["i", "i32"], ["b", "i32"]], result: "i32", locals: [], uses: [], body: "local.get $t\nlocal.get $i\nlocal.get $b\narray.set $bytes\ni32.const 0" },
  // Where the character that starts at byte i (< the size) ends: on over
  // UTF-8's continuation bytes (10xxxxxx).
  "text.after": {
    params: [["t", "text"], ["i", "i32"]], result: "i32", locals: [], uses: [],
    body: `
      block void
        loop void
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          local.get $i
          local.get $t
          array.len
          i32.ge_u
          br_if 1
          local.get $t
          local.get $i
          array.get_u $bytes
          i32.const 192
          i32.and
          i32.const 128
          i32.eq
          br_if 0
        end
      end
      local.get $i`,
  },
  // Where the character that ends at byte i (> 0) starts: back over
  // UTF-8's continuation bytes (10xxxxxx).
  "text.before": {
    params: [["t", "text"], ["i", "i32"]], result: "i32", locals: [], uses: [],
    body: `
      block void
        loop void
          local.get $i
          i32.const 1
          i32.sub
          local.set $i
          local.get $i
          i32.eqz
          br_if 1
          local.get $t
          local.get $i
          array.get_u $bytes
          i32.const 192
          i32.and
          i32.const 128
          i32.eq
          br_if 0
        end
      end
      local.get $i`,
  },
  // Bytes i to i + 3 from w, low byte first (the host fills a text four at a time).
  "text.put4": {
    params: [["t", "text"], ["i", "i32"], ["w", "i32"]], result: "i32", locals: [], uses: [],
    body: [0, 1, 2, 3].map((k) => `local.get $t\nlocal.get $i\ni32.const ${k}\ni32.add\nlocal.get $w\ni32.const ${8 * k}\ni32.shr_u\narray.set $bytes`).join("\n") + "\ni32.const 0",
  },
  "text.size": { params: [["t", "text"]], result: "i32", locals: [], uses: [], body: "local.get $t\narray.len" },
  "text.byte": { params: [["t", "text"], ["i", "i32"]], result: "i32", locals: [], uses: [], body: "local.get $t\nlocal.get $i\narray.get_u $bytes" },
  // range(n): 0, 1, …, n − 1 (std.ts, run.ts), built from the end. Int's and Float64's.
  "int.range": {
    params: [["n", "int"]], result: "list", locals: [["acc", "list"]], uses: ["int.of"], list: "std.list<type.int<>>",
    body: `
      i32.const 0
      struct.new $list.nil
      local.set $acc
      block void
      loop void
        local.get $n
        i64.const 0
        i64.le_s
        br_if 1
        local.get $n
        i64.const 1
        i64.sub
        local.set $n
        i32.const 1
        local.get $n
        call $int.of
        local.get $acc
        struct.new $list.cons
        local.set $acc
        br 0
      end
      end
      local.get $acc`,
  },
  "number.range": {
    params: [["x", "f64"]], result: "list", locals: [["acc", "list"], ["i", "f64"]], uses: [], list: "std.list<type.number<>>",
    body: `
      i32.const 0
      struct.new $list.nil
      local.set $acc
      ;; Array.from({ length: n }): whole, at least 0 (NaN is 0)
      local.get $x
      f64.floor
      local.set $i
      block void
      loop void
        local.get $i
        f64.const 0
        f64.gt
        i32.eqz
        br_if 1
        local.get $i
        f64.const 1
        f64.sub
        local.set $i
        i32.const 1
        local.get $i
        local.get $acc
        struct.new $list.cons
        local.set $acc
        br 0
      end
      end
      local.get $acc`,
  },
  // characters(t): a List Text of its characters, built from the end.
  "text.characters": {
    params: [["t", "text"]], result: "list", locals: [["i", "i32"], ["end", "i32"], ["acc", "list"], ["c", "text"]], uses: [],
    body: `
      i32.const 0
      struct.new $list.nil
      local.set $acc
      local.get $t
      array.len
      local.tee $i
      local.set $end
      block void
      loop void
        local.get $i
        i32.eqz
        br_if 1
        local.get $i
        i32.const 1
        i32.sub
        local.set $i
        local.get $t
        local.get $i
        array.get_u $bytes
        i32.const 192
        i32.and
        i32.const 128
        i32.ne
        if void
          local.get $end
          local.get $i
          i32.sub
          array.new_default $bytes
          local.set $c
          local.get $c
          i32.const 0
          local.get $t
          local.get $i
          local.get $end
          local.get $i
          i32.sub
          array.copy $bytes $bytes
          i32.const 1
          local.get $c
          local.get $acc
          struct.new $list.cons
          local.set $acc
          local.get $i
          local.set $end
        end
        br 0
      end
      end
      local.get $acc`,
  },
  // split(t, by): JavaScript's, the pieces between the matches, left to
  // right without overlapping. The pieces are gathered newest first, then
  // turned around.
  "text.split": {
    params: [["t", "text"], ["by", "text"]], result: "list", locals: [["i", "i32"], ["j", "i32"], ["start", "i32"], ["n", "i32"], ["rev", "list"], ["acc", "list"], ["p", "text"]], uses: ["text.characters"],
    body: `
      local.get $by
      array.len
      local.tee $n
      i32.eqz
      if void
        local.get $t
        call $text.characters
        return
      end
      i32.const 0
      struct.new $list.nil
      local.set $rev
      block void
      loop void
        ;; does by match at i?
        local.get $i
        local.get $n
        i32.add
        local.get $t
        array.len
        i32.gt_u
        br_if 1
        i32.const 0
        local.set $j
        block void
        loop void
          local.get $j
          local.get $n
          i32.ge_u
          br_if 1
          local.get $t
          local.get $i
          local.get $j
          i32.add
          array.get_u $bytes
          local.get $by
          local.get $j
          array.get_u $bytes
          i32.ne
          br_if 1
          local.get $j
          i32.const 1
          i32.add
          local.set $j
          br 0
        end
        end
        local.get $j
        local.get $n
        i32.eq
        if void
          local.get $i
          local.get $start
          i32.sub
          array.new_default $bytes
          local.set $p
          local.get $p
          i32.const 0
          local.get $t
          local.get $start
          local.get $i
          local.get $start
          i32.sub
          array.copy $bytes $bytes
          i32.const 1
          local.get $p
          local.get $rev
          struct.new $list.cons
          local.set $rev
          local.get $i
          local.get $n
          i32.add
          local.tee $i
          local.set $start
        else
          local.get $i
          i32.const 1
          i32.add
          local.set $i
        end
        br 0
      end
      end
      ;; the last piece
      local.get $t
      array.len
      local.get $start
      i32.sub
      array.new_default $bytes
      local.set $p
      local.get $p
      i32.const 0
      local.get $t
      local.get $start
      local.get $t
      array.len
      local.get $start
      i32.sub
      array.copy $bytes $bytes
      i32.const 1
      local.get $p
      local.get $rev
      struct.new $list.cons
      local.set $rev
      ;; turned around
      i32.const 0
      struct.new $list.nil
      local.set $acc
      block void
      loop void
        local.get $rev
        struct.get $list 0
        i32.eqz
        br_if 1
        i32.const 1
        local.get $rev
        ref.cast $list.cons
        struct.get $list.cons 1
        local.get $acc
        struct.new $list.cons
        local.set $acc
        local.get $rev
        ref.cast $list.cons
        struct.get $list.cons 2
        local.set $rev
        br 0
      end
      end
      local.get $acc`,
  },
  // joinAll(parts, by): the parts with `by` between them; the length first.
  "text.joinAll": {
    params: [["l", "list"], ["by", "text"]], result: "text", locals: [["n", "i32"], ["k", "i32"], ["p", "list"], ["r", "text"], ["at", "i32"], ["x", "text"]], uses: [],
    body: `
      local.get $l
      local.set $p
      block void
      loop void
        local.get $p
        struct.get $list 0
        i32.eqz
        br_if 1
        local.get $p
        ref.cast $list.cons
        struct.get $list.cons 1
        array.len
        local.get $n
        i32.add
        local.set $n
        local.get $k
        i32.const 1
        i32.add
        local.set $k
        local.get $p
        ref.cast $list.cons
        struct.get $list.cons 2
        local.set $p
        br 0
      end
      end
      local.get $k
      i32.eqz
      if void
        i32.const 0
        array.new_default $bytes
        return
      end
      local.get $n
      local.get $k
      i32.const 1
      i32.sub
      local.get $by
      array.len
      i32.mul
      i32.add
      array.new_default $bytes
      local.set $r
      local.get $l
      local.set $p
      block void
      loop void
        local.get $p
        ref.cast $list.cons
        struct.get $list.cons 1
        local.set $x
        local.get $r
        local.get $at
        local.get $x
        i32.const 0
        local.get $x
        array.len
        array.copy $bytes $bytes
        local.get $at
        local.get $x
        array.len
        i32.add
        local.set $at
        local.get $p
        ref.cast $list.cons
        struct.get $list.cons 2
        local.tee $p
        struct.get $list 0
        i32.eqz
        br_if 1
        local.get $r
        local.get $at
        local.get $by
        i32.const 0
        local.get $by
        array.len
        array.copy $bytes $bytes
        local.get $at
        local.get $by
        array.len
        i32.add
        local.set $at
        br 0
      end
      end
      local.get $r`,
  },
  // ---- builtins with no answer or one: an answer and a status (0), or a
  // zero and 1. A Choice builtin's status is what wasm.ts branches on.
  // Rounding down, the remainder with the divisor's sign (int.ts).
  "int64.quotient": {
    params: [["a", "i64"], ["b", "i64"]], result: "i64", locals: [["q", "i64"], ["r", "i64"]], uses: [], partial: true,
    body: `
      local.get $b
      i64.eqz
      if void
        i64.const 0
        i32.const 1
        return
      end
      local.get $a
      local.get $b
      i64.div_s ;; the smallest i64 over -1 would trap: int.quotient takes the limbs
      local.set $q
      local.get $a
      local.get $b
      i64.rem_s
      local.tee $r
      i64.const 0
      i64.ne
      local.get $r
      local.get $b
      i64.xor
      i64.const 0
      i64.lt_s
      i32.and
      if void
        local.get $q
        i64.const 1
        i64.sub
        local.set $q
      end
      local.get $q
      i32.const 0`,
  },
  "int64.remainder": {
    params: [["a", "i64"], ["b", "i64"]], result: "i64", locals: [["r", "i64"]], uses: [], partial: true,
    body: `
      local.get $b
      i64.eqz
      if void
        i64.const 0
        i32.const 1
        return
      end
      local.get $a
      local.get $b
      i64.rem_s
      local.tee $r
      i64.const 0
      i64.ne
      local.get $r
      local.get $b
      i64.xor
      i64.const 0
      i64.lt_s
      i32.and
      if i64
        local.get $r
        local.get $b
        i64.add
      else
        local.get $r
      end
      i32.const 0`,
  },
  // and, or and xor ($op 0, 1, 2) of two Ints in two's complement with
  // ones going on forever for a negative, as BigInt's (int.ts bitAnd,
  // C150): on the i64s when neither is a $huge, else limb by limb, each
  // turned to two's complement (~m + 1) as it is read, and back.
  "int.bits": {
    params: [["a", "int"], ["b", "int"], ["op", "i32"]], result: "int", locals: [["x", "i64"], ["y", "i64"], ["v", "i64"], ["na", "i32"], ["nb", "i32"], ["neg", "i32"], ["ma", "mag"], ["mb", "mag"], ["r", "mag"], ["n", "i32"], ["i", "i32"], ["ca", "i64"], ["cb", "i64"], ["cr", "i64"]], uses: ["int.small", "int.of", "int.negative", "int.mag", "int.norm", "mag.at", "mag.trim"], native: true,
    body: `
      local.get $a
      ref.test $huge
      local.get $b
      ref.test $huge
      i32.or
      i32.eqz
      if void
        local.get $a
        call $int.small
        local.set $x
        local.get $b
        call $int.small
        local.set $y
      local.get $op
      i32.eqz
      if i64
        local.get $x
        local.get $y
        i64.and
      else
        local.get $op
        i32.const 1
        i32.eq
        if i64
          local.get $x
          local.get $y
          i64.or
        else
          local.get $x
          local.get $y
          i64.xor
        end
      end
        call $int.of
        return
      end
      local.get $a
      call $int.negative
      local.set $na
      local.get $b
      call $int.negative
      local.set $nb
      local.get $a
      call $int.mag
      local.set $ma
      local.get $b
      call $int.mag
      local.set $mb
      ;; one limb more than the longer, for the sign
      local.get $ma
      array.len
      local.get $mb
      array.len
      local.get $ma
      array.len
      local.get $mb
      array.len
      i32.gt_u
      select
      i32.const 1
      i32.add
      local.tee $n
      array.new_default $u32s
      local.set $r
      local.get $op
      i32.eqz
      if i32
        local.get $na
        local.get $nb
        i32.and
      else
        local.get $op
        i32.const 1
        i32.eq
        if i32
          local.get $na
          local.get $nb
          i32.or
        else
          local.get $na
          local.get $nb
          i32.xor
        end
      end
      local.set $neg
      i64.const 1
      local.set $ca
      i64.const 1
      local.set $cb
      i64.const 1
      local.set $cr
      block void
        loop void
          local.get $i
          local.get $n
          i32.ge_u
          br_if 1
          local.get $ma
          local.get $i
          call $mag.at
          local.set $x
      local.get $na
      if void
        local.get $x
        i64.const 4294967295
        i64.xor
        local.get $ca
        i64.add
        local.tee $x
        i64.const 32
        i64.shr_u
        local.set $ca
        local.get $x
        i64.const 4294967295
        i64.and
        local.set $x
      end
          local.get $mb
          local.get $i
          call $mag.at
          local.set $y
      local.get $nb
      if void
        local.get $y
        i64.const 4294967295
        i64.xor
        local.get $cb
        i64.add
        local.tee $y
        i64.const 32
        i64.shr_u
        local.set $cb
        local.get $y
        i64.const 4294967295
        i64.and
        local.set $y
      end
      local.get $op
      i32.eqz
      if i64
        local.get $x
        local.get $y
        i64.and
      else
        local.get $op
        i32.const 1
        i32.eq
        if i64
          local.get $x
          local.get $y
          i64.or
        else
          local.get $x
          local.get $y
          i64.xor
        end
      end
          local.set $v
      local.get $neg
      if void
        local.get $v
        i64.const 4294967295
        i64.xor
        local.get $cr
        i64.add
        local.tee $v
        i64.const 32
        i64.shr_u
        local.set $cr
        local.get $v
        i64.const 4294967295
        i64.and
        local.set $v
      end
          local.get $r
          local.get $i
          local.get $v
          i32.wrap_i64
          array.set $u32s
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          br 0
        end
      end
      local.get $neg
      local.get $r
      call $mag.trim
      call $int.norm`,
  },
  "int.bitAnd": {
    params: [["a", "int"], ["b", "int"]], result: "int", locals: [], uses: ["int.bits"], native: true,
    body: `
      local.get $a
      local.get $b
      i32.const 0
      call $int.bits`,
  },
  "int.bitOr": {
    params: [["a", "int"], ["b", "int"]], result: "int", locals: [], uses: ["int.bits"], native: true,
    body: `
      local.get $a
      local.get $b
      i32.const 1
      call $int.bits`,
  },
  "int.bitXor": {
    params: [["a", "int"], ["b", "int"]], result: "int", locals: [], uses: ["int.bits"], native: true,
    body: `
      local.get $a
      local.get $b
      i32.const 2
      call $int.bits`,
  },
  // A 32-bit machine word (C150e, machine-words.ts): an i32 holding the
  // bits, read unsigned; as an Int, and from an Int known to fit. Shifted
  // down by an Int n (up when n is negative), its answer kept to 32 bits,
  // as "(x shifted down n) bits and 2³²−1" on the Int.
  "word32.widen": {
    params: [["x", "i32"]], result: "int", locals: [], uses: ["int.of"], native: true,
    body: `
      local.get $x
      i64.extend_i32_u
      call $int.of`,
  },
  "word32.narrow": {
    params: [["x", "int"]], result: "i32", locals: [], uses: ["int.small"], native: true,
    body: `
      local.get $x
      call $int.small
      i32.wrap_i64`,
  },
  // Any Int's low 32 bits, as "x bits and 2³²−1" (two's complement):
  // an i31's or an i64's own, a $huge's lowest limb, negated if it's
  // negative.
  "word32.wrap": {
    params: [["x", "int"]], result: "i32", locals: [], uses: ["int.small", "int.limb", "int.negative"], native: true,
    body: `
      local.get $x
      ref.test $huge
      if i32
        local.get $x
        call $int.negative
        if i32
          i32.const 0
          local.get $x
          i32.const 0
          call $int.limb
          i32.sub
        else
          local.get $x
          i32.const 0
          call $int.limb
        end
      else
        local.get $x
        call $int.small
        i32.wrap_i64
      end`,
  },
  // A 64-bit machine word (C150h) the same way, in an i64: one past 2⁶³
  // is a $huge of two limbs as an Int.
  "word64.widen": {
    params: [["x", "i64"]], result: "int", locals: [["r", "int"]], uses: ["int.of", "int.huge", "int.setLimb"], native: true,
    body: `
      local.get $x
      i64.const 0
      i64.ge_s
      if int
        local.get $x
        call $int.of
      else
        i32.const 0
        i32.const 2
        call $int.huge
        local.set $r
        local.get $r
        i32.const 0
        local.get $x
        i32.wrap_i64
        call $int.setLimb
        local.get $r
        i32.const 1
        local.get $x
        i64.const 32
        i64.shr_u
        i32.wrap_i64
        call $int.setLimb
        local.get $r
      end`,
  },
  // Any Int's low 64 bits (two's complement): a $huge's two lowest limbs,
  // negated if it's negative; an Int known to fit is the same.
  "word64.wrap": {
    params: [["x", "int"]], result: "i64", locals: [["n", "i32"], ["v", "i64"]], uses: ["int.small", "int.limb", "int.limbs"], native: true,
    body: `
      local.get $x
      call $int.limbs
      local.tee $n
      i32.eqz
      if i64
        local.get $x
        call $int.small
      else
        local.get $x
        i32.const 0
        call $int.limb
        i64.extend_i32_u
        local.set $v
        local.get $n
        i32.const 1
        i32.gt_s
        local.get $n
        i32.const -1
        i32.lt_s
        i32.or
        if void
          local.get $v
          local.get $x
          i32.const 1
          call $int.limb
          i64.extend_i32_u
          i64.const 32
          i64.shl
          i64.or
          local.set $v
        end
        local.get $n
        i32.const 0
        i32.lt_s
        if i64
          i64.const 0
          local.get $v
          i64.sub
        else
          local.get $v
        end
      end`,
  },
  "word64.narrow": {
    params: [["x", "int"]], result: "i64", locals: [], uses: ["word64.wrap"], native: true,
    body: `
      local.get $x
      call $word64.wrap`,
  },
  "word64.shiftDown": {
    params: [["x", "i64"], ["n", "int"]], result: "i64", locals: [["k", "i64"]], uses: ["int.clamped"], native: true,
    body: `
      local.get $n
      call $int.clamped
      local.set $k
      local.get $k
      i64.const 64
      i64.ge_s
      local.get $k
      i64.const -64
      i64.le_s
      i32.or
      if i64
        i64.const 0
      else
        local.get $k
        i64.const 0
        i64.ge_s
        if i64
          local.get $x
          local.get $k
          i64.shr_u
        else
          local.get $x
          i64.const 0
          local.get $k
          i64.sub
          i64.shl
        end
      end`,
  },
  "word32.shiftDown": {
    params: [["x", "i32"], ["n", "int"]], result: "i32", locals: [["k", "i64"]], uses: ["int.clamped"], native: true,
    body: `
      local.get $n
      call $int.clamped
      local.set $k
      local.get $k
      i64.const 32
      i64.ge_s
      local.get $k
      i64.const -32
      i64.le_s
      i32.or
      if i32
        i32.const 0
      else
        local.get $k
        i64.const 0
        i64.ge_s
        if i32
          local.get $x
          local.get $k
          i32.wrap_i64
          i32.shr_u
        else
          local.get $x
          i64.const 0
          local.get $k
          i64.sub
          i32.wrap_i64
          i32.shl
        end
      end`,
  },
  // Floor division (int.ts): the i64 way while both fit, but for the
  // smallest i64 over -1, else the limbs; with the signs apart and a
  // remainder, the quotient is one further down.
  // floor(a / 2ⁿ), a negative n shifting up (int.ts shiftDown, C150b):
  // an i64 shift when both fit one and n ≥ 0, else floor division by 2ⁿ
  // (or · 2⁻ⁿ), and past a's last limb only its sign is left.
  // floor(a · b / 2ⁿ) for 0 ≤ n < 64 (wide-products.ts, L89): when a and b
  // fit an i64, their 128-bit product from four 32-bit ones, shifted; when
  // either is past 64 bits, or the answer is, the product and the shift.
  "int.mulShift": {
    params: [["a", "int"], ["b", "int"], ["n", "int"]], result: "int", locals: [["x", "i64"], ["y", "i64"], ["s", "i64"], ["lo", "i64"], ["hi", "i64"], ["p", "i64"], ["q", "i64"], ["r", "i64"]], uses: ["int.small", "int.of", "int.mul", "int.shiftDown"], native: true,
    body: `
      local.get $a
      ref.test $huge
      local.get $b
      ref.test $huge
      i32.or
      i32.eqz
      if void
        local.get $a
        call $int.small
        local.set $x
        local.get $b
        call $int.small
        local.set $y
        local.get $n
        call $int.small
        local.set $s
        local.get $x
        local.get $y
        i64.mul
        local.set $lo
        ;; the unsigned high half: x1·y1 + carries of x0·y1, x1·y0 and x0·y0
        local.get $x
        i64.const 4294967295
        i64.and
        local.get $y
        i64.const 32
        i64.shr_u
        i64.mul
        local.set $p
        local.get $x
        i64.const 32
        i64.shr_u
        local.get $y
        i64.const 4294967295
        i64.and
        i64.mul
        local.set $q
        local.get $x
        i64.const 4294967295
        i64.and
        local.get $y
        i64.const 4294967295
        i64.and
        i64.mul
        i64.const 32
        i64.shr_u
        local.get $p
        i64.const 4294967295
        i64.and
        i64.add
        local.get $q
        i64.const 4294967295
        i64.and
        i64.add
        i64.const 32
        i64.shr_u
        local.get $p
        i64.const 32
        i64.shr_u
        i64.add
        local.get $q
        i64.const 32
        i64.shr_u
        i64.add
        local.get $x
        i64.const 32
        i64.shr_u
        local.get $y
        i64.const 32
        i64.shr_u
        i64.mul
        i64.add
        ;; signed: less y when x < 0, less x when y < 0
        local.get $y
        i64.const 0
        local.get $x
        i64.const 0
        i64.lt_s
        select
        i64.sub
        local.get $x
        i64.const 0
        local.get $y
        i64.const 0
        i64.lt_s
        select
        i64.sub
        local.set $hi
        ;; the low 64 bits of the shifted product, and its sign's check
        local.get $lo
        local.get $lo
        local.get $s
        i64.shr_u
        local.get $hi
        i64.const 64
        local.get $s
        i64.sub
        i64.shl
        i64.or
        local.get $s
        i64.eqz
        select
        local.tee $r
        i64.const 63
        i64.shr_s
        local.get $hi
        local.get $s
        i64.shr_s
        i64.eq
        if void
          local.get $r
          call $int.of
          return
        end
      end
      local.get $a
      local.get $b
      call $int.mul
      local.get $n
      call $int.shiftDown`,
  },
  "int.shiftDown": {
    params: [["a", "int"], ["n", "int"]], result: "int", locals: [["k", "i64"], ["m", "i32"]], uses: ["int.small", "int.of", "int.negative", "int.limbs", "int.quotient", "int.power", "int.mul"], native: true,
    body: `
      local.get $n
      ref.test $huge
      if void
        local.get $n
        call $int.negative
        if void
          unreachable
        end
        i64.const -1
        i64.const 0
        local.get $a
        call $int.negative
        select
        call $int.of
        return
      end
      local.get $n
      call $int.small
      local.set $k
      local.get $k
      i64.const 0
      i64.lt_s
      if void
        local.get $a
        i32.const 2
        ref.i31
        i64.const 0
        local.get $k
        i64.sub
        call $int.of
        call $int.power
        drop
        call $int.mul
        return
      end
      local.get $a
      ref.test $huge
      i32.eqz
      if void
        local.get $a
        call $int.small
        local.get $k
        i64.const 63
        local.get $k
        i64.const 63
        i64.lt_s
        select
        i64.shr_s
        call $int.of
        return
      end
      ;; Past the last limb: only the sign is left.
      local.get $a
      call $int.limbs
      local.tee $m
      i32.const 0
      local.get $m
      i32.sub
      local.get $m
      i32.const 0
      i32.lt_s
      select
      i64.extend_i32_u
      i64.const 32
      i64.mul
      local.get $k
      i64.lt_s
      if void
        i64.const -1
        i64.const 0
        local.get $a
        call $int.negative
        select
        call $int.of
        return
      end
      local.get $a
      i32.const 2
      ref.i31
      local.get $n
      call $int.power
      drop
      call $int.quotient
      drop`,
  },
  "int.quotient": {
    params: [["a", "int"], ["b", "int"]], result: "int", locals: [["st", "i32"], ["na", "i32"], ["nb", "i32"], ["q", "mag"]], uses: ["int.small", "int.of", "int.negative", "int.mag", "int.norm", "int64.quotient", "mag.divrem", "mag.add", "mag.of"], native: true, partial: true,
    body: `
      local.get $a
      ref.test $huge
      local.get $b
      ref.test $huge
      i32.or
      i32.eqz
      if void
        local.get $a
        call $int.small
        i64.const -9223372036854775808
        i64.ne
        local.get $b
        call $int.small
        i64.const -1
        i64.ne
        i32.or
        if void
          local.get $a
          call $int.small
          local.get $b
          call $int.small
          call $int64.quotient
          local.set $st
          call $int.of
          local.get $st
          return
        end
      end
      ;; b is 0 with a past an i64 (C101): no answer, as the i64 way says.
      local.get $b
      call $int.mag
      array.len
      i32.eqz
      if void
        ref.null eq
        i32.const 1
        return
      end
      local.get $a
      call $int.negative
      local.set $na
      local.get $b
      call $int.negative
      local.set $nb
      local.get $a
      call $int.mag
      local.get $b
      call $int.mag
      i32.const 0
      call $mag.divrem
      local.set $q
      local.get $na
      local.get $nb
      i32.ne
      if void
        local.get $a
        call $int.mag
        local.get $b
        call $int.mag
        i32.const 1
        call $mag.divrem
        array.len
        if void
          local.get $q
          i64.const 1
          call $mag.of
          call $mag.add
          local.set $q
        end
      end
      local.get $na
      local.get $nb
      i32.xor
      local.get $q
      call $int.norm
      i32.const 0`,
  },
  // The greatest common divisor of a and b, at least 0 (gcd(0, 0) is 0):
  // Euclid's algorithm (textbook), on i64s while both fit, else on
  // magnitudes with mag.divrem's remainder. For a fraction's lowest terms
  // (std.ts's lowest terms, which the lowering writes with this).
  "int.gcd": {
    params: [["a", "int"], ["b", "int"]], result: "int", locals: [["x", "i64"], ["y", "i64"], ["t", "i64"], ["u", "mag"], ["v", "mag"], ["w", "mag"]], uses: ["int.small", "int.of", "int.mag", "int.norm", "mag.divrem"], native: true,
    body: `
      local.get $a
      ref.test $huge
      local.get $b
      ref.test $huge
      i32.or
      i32.eqz
      if void
        local.get $a
        call $int.small
        local.set $x
        local.get $b
        call $int.small
        local.set $y
        local.get $x
        i64.const -9223372036854775808
        i64.ne
        local.get $y
        i64.const -9223372036854775808
        i64.ne
        i32.and
        if void
          local.get $x
          i64.const 0
          i64.lt_s
          if void
            i64.const 0
            local.get $x
            i64.sub
            local.set $x
          end
          local.get $y
          i64.const 0
          i64.lt_s
          if void
            i64.const 0
            local.get $y
            i64.sub
            local.set $y
          end
          block void
            loop void
              local.get $y
              i64.eqz
              br_if 1
              local.get $x
              local.get $y
              i64.rem_u
              local.set $t
              local.get $y
              local.set $x
              local.get $t
              local.set $y
              br 0
            end
          end
          local.get $x
          call $int.of
          return
        end
      end
      local.get $a
      call $int.mag
      local.set $u
      local.get $b
      call $int.mag
      local.set $v
      block void
        loop void
          local.get $v
          array.len
          i32.eqz
          br_if 1
          local.get $u
          local.get $v
          i32.const 1
          call $mag.divrem
          local.set $w
          local.get $v
          local.set $u
          local.get $w
          local.set $v
          br 0
        end
      end
      i32.const 0
      local.get $u
      call $int.norm`,
  },
  // a over g, g at least 0 and dividing a (int.gcd's); 0 when g is 0.
  "int.exact": {
    params: [["a", "int"], ["g", "int"]], result: "int", locals: [], uses: ["int.small", "int.of", "int.negative", "int.mag", "int.norm", "mag.divrem"], native: true,
    body: `
      local.get $a
      ref.test $huge
      local.get $g
      ref.test $huge
      i32.or
      i32.eqz
      if void
        local.get $g
        call $int.small
        i64.eqz
        if void
          i32.const 0
          ref.i31
          return
        end
        local.get $a
        call $int.small
        local.get $g
        call $int.small
        i64.div_s
        call $int.of
        return
      end
      local.get $a
      call $int.negative
      local.get $a
      call $int.mag
      local.get $g
      call $int.mag
      i32.const 0
      call $mag.divrem
      call $int.norm`,
  },
  // The remainder has b's sign (int.ts).
  "int.remainder": {
    params: [["a", "int"], ["b", "int"]], result: "int", locals: [["st", "i32"], ["r", "mag"]], uses: ["int.small", "int.of", "int.negative", "int.mag", "int.norm", "int64.remainder", "mag.divrem", "mag.sub"], native: true, partial: true,
    body: `
      local.get $a
      ref.test $huge
      local.get $b
      ref.test $huge
      i32.or
      i32.eqz
      if void
        local.get $a
        call $int.small
        local.get $b
        call $int.small
        call $int64.remainder
        local.set $st
        call $int.of
        local.get $st
        return
      end
      ;; b is 0 with a past an i64 (C101): no answer, as the i64 way says.
      local.get $b
      call $int.mag
      array.len
      i32.eqz
      if void
        ref.null eq
        i32.const 1
        return
      end
      local.get $a
      call $int.mag
      local.get $b
      call $int.mag
      i32.const 1
      call $mag.divrem
      local.tee $r
      array.len
      i32.eqz
      if void
        i32.const 0
        ref.i31
        i32.const 0
        return
      end
      local.get $a
      call $int.negative
      local.get $b
      call $int.negative
      i32.ne
      if void
        local.get $b
        call $int.mag
        local.get $r
        call $mag.sub
        local.set $r
      end
      local.get $b
      call $int.negative
      local.get $r
      call $int.norm
      i32.const 0`,
  },
  // By squaring; a is squared only when a higher power is still to come.
  // A power past an i64 has an answer only for 0, 1 and -1 (any other
  // wouldn't fit in memory: a trap).
  "int.power": {
    params: [["a", "int"], ["n", "int"]], result: "int", locals: [["e", "i64"], ["r", "int"], ["x", "i64"]], uses: ["int.small", "int.of", "int.negative", "int.mul", "int.limb"], native: true, partial: true,
    body: `
      local.get $n
      call $int.negative
      if void
        ref.null eq
        i32.const 1
        return
      end
      local.get $n
      ref.test $huge
      if void
        local.get $a
        ref.test $huge
        if void
          unreachable
        end
        local.get $a
        call $int.small
        local.tee $x
        i64.const 0
        i64.eq
        local.get $x
        i64.const 1
        i64.eq
        i32.or
        if void
          local.get $a
          i32.const 0
          return
        end
        local.get $x
        i64.const -1
        i64.ne
        if void
          unreachable
        end
        local.get $n
        i32.const 0
        call $int.limb
        i32.const 1
        i32.and
        if int
          local.get $a
        else
          i32.const 1
          ref.i31
        end
        i32.const 0
        return
      end
      local.get $n
      call $int.small
      local.set $e
      i32.const 1
      ref.i31
      local.set $r
      block void
      loop void
        local.get $e
        i64.eqz
        br_if 1
        local.get $e
        i64.const 1
        i64.and
        i64.eqz
        i32.eqz
        if void
          local.get $r
          local.get $a
          call $int.mul
          local.set $r
        end
        local.get $e
        i64.const 1
        i64.shr_u
        local.tee $e
        i64.eqz
        br_if 1
        local.get $a
        local.get $a
        call $int.mul
        local.set $a
        br 0
      end
      end
      local.get $r
      i32.const 0`,
  },
  // Rounds down; Infinity and NaN have no answer (x − x isn't 0).
  "int64.wholePart": {
    params: [["x", "f64"]], result: "i64", locals: [], uses: [], partial: true,
    body: `
      local.get $x
      local.get $x
      f64.sub
      f64.const 0
      f64.ne
      if void
        i64.const 0
        i32.const 1
        return
      end
      local.get $x
      f64.floor
      i64.trunc_f64_s ;; int.wholePart takes the limbs past 2⁶³
      i32.const 0`,
  },
  // Only what show writes: -?(0|[1-9][0-9]*), not -0. Kept at or below
  // zero while reading, so the smallest i64 reads too.
  "int64.read": {
    params: [["t", "text"]], result: "i64", locals: [["i", "i32"], ["n", "i32"], ["neg", "i32"], ["c", "i32"], ["m", "i64"]], uses: ["int64.mul", "int64.sub", "int64.neg"], partial: true,
    body: `
      local.get $t
      array.len
      local.set $n
      local.get $n
      if void
        local.get $t
        i32.const 0
        array.get_u $bytes
        i32.const 45
        i32.eq
        if void
          i32.const 1
          local.set $neg
          i32.const 1
          local.set $i
        end
      end
      local.get $i
      local.get $n
      i32.ge_u
      if void
        i64.const 0
        i32.const 1
        return
      end
      local.get $t
      local.get $i
      array.get_u $bytes
      i32.const 48
      i32.eq
      if void
        local.get $i
        i32.const 1
        i32.add
        local.get $n
        i32.ne
        local.get $neg
        i32.or
        if void
          i64.const 0
          i32.const 1
          return
        end
      end
      block void
      loop void
        local.get $i
        local.get $n
        i32.ge_u
        br_if 1
        local.get $t
        local.get $i
        array.get_u $bytes
        i32.const 48
        i32.sub
        local.tee $c
        i32.const 9
        i32.gt_u
        if void
          i64.const 0
          i32.const 1
          return
        end
        local.get $m
        i64.const 10
        call $int64.mul
        local.get $c
        i64.extend_i32_u
        call $int64.sub
        local.set $m
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br 0
      end
      end
      local.get $neg
      if i64
        local.get $m
      else
        local.get $m
        call $int64.neg
      end
      i32.const 0`,
  },
  // Each character position where part starts, in order, overlapping ones
  // too (find's answers, scalar.ts): from the end, consed on.
  "text.positions": {
    params: [["t", "text"], ["p", "text"]], result: "list", locals: [["i", "i32"], ["j", "i32"], ["n", "i32"], ["m", "i32"], ["k", "i64"], ["acc", "list"]], uses: ["int.of"], list: "std.list<type.int<>>",
    body: `
      local.get $t
      array.len
      local.set $n
      local.get $p
      array.len
      local.set $m
      block void
      loop void
        local.get $j
        local.get $n
        i32.ge_u
        br_if 1
        local.get $t
        local.get $j
        array.get_u $bytes
        i32.const 192
        i32.and
        i32.const 128
        i32.ne
        i64.extend_i32_u
        local.get $k
        i64.add
        local.set $k
        local.get $j
        i32.const 1
        i32.add
        local.set $j
        br 0
      end
      end
      i32.const 0
      struct.new $list.nil
      local.set $acc
      local.get $n
      i32.const 1
      i32.add
      local.set $i
      block void
      loop void ;; each place i, from n down to 0
        local.get $i
        i32.eqz
        br_if 1
        local.get $i
        i32.const 1
        i32.sub
        local.set $i
        block void ;; not a character's start
        local.get $i
        local.get $n
        i32.lt_u
        if void
          local.get $t
          local.get $i
          array.get_u $bytes
          i32.const 192
          i32.and
          i32.const 128
          i32.eq
          br_if 1
        end
        block void ;; not found at i
          local.get $i
          local.get $m
          i32.add
          local.get $n
          i32.gt_u
          br_if 0
          i32.const 0
          local.set $j
          block void ;; found at i
          loop void
            local.get $j
            local.get $m
            i32.ge_u
            br_if 1
            local.get $t
            local.get $i
            local.get $j
            i32.add
            array.get_u $bytes
            local.get $p
            local.get $j
            array.get_u $bytes
            i32.ne
            br_if 2
            local.get $j
            i32.const 1
            i32.add
            local.set $j
            br 0
          end
          end
          i32.const 1
          local.get $k
          call $int.of
          local.get $acc
          struct.new $list.cons
          local.set $acc
        end
        local.get $k
        i64.const 1
        i64.sub
        local.set $k
        end
        br 0
      end
      end
      local.get $acc`,
  },
  // The first byte where part's bytes start, as characters before it.
  // UTF-8 can't match inside a character, so bytes find what characters do.
  "text.find": {
    params: [["t", "text"], ["p", "text"]], result: "int", locals: [["i", "i32"], ["j", "i32"], ["last", "i32"], ["k", "i32"]], uses: [], partial: true,
    body: `
      local.get $t
      array.len
      local.get $p
      array.len
      i32.sub
      local.set $last
      block void ;; found at i
      loop void
        local.get $i
        local.get $last
        i32.gt_s
        if void
          i64.const 0
          i32.const 1
          return
        end
        i32.const 0
        local.set $j
        block void ;; not at i
        loop void
          local.get $j
          local.get $p
          array.len
          i32.ge_u
          br_if 3
          local.get $t
          local.get $i
          local.get $j
          i32.add
          array.get_u $bytes
          local.get $p
          local.get $j
          array.get_u $bytes
          i32.ne
          br_if 1
          local.get $j
          i32.const 1
          i32.add
          local.set $j
          br 0
        end
        end
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br 0
      end
      end
      i32.const 0
      local.set $j
      block void
      loop void
        local.get $j
        local.get $i
        i32.ge_u
        br_if 1
        local.get $t
        local.get $j
        array.get_u $bytes
        i32.const 192
        i32.and
        i32.const 128
        i32.ne
        local.get $k
        i32.add
        local.set $k
        local.get $j
        i32.const 1
        i32.add
        local.set $j
        br 0
      end
      end
      local.get $k
      i64.extend_i32_u
      i32.const 0`,
  },
  // A one-character text's code point: its first byte says how many bytes
  // the character has, which must be all of them.
  "text.code": {
    params: [["t", "text"]], result: "int", locals: [["n", "i32"], ["c", "i32"], ["k", "i32"], ["i", "i32"]], uses: [], partial: true,
    body: `
      local.get $t
      array.len
      local.tee $n
      i32.eqz
      if void
        i64.const 0
        i32.const 1
        return
      end
      local.get $t
      i32.const 0
      array.get_u $bytes
      local.tee $c
      i32.const 128
      i32.lt_u
      if void
        i32.const 1
        local.set $k
      else
        local.get $c
        i32.const 224
        i32.lt_u
        if void
          i32.const 2
          local.set $k
          local.get $c
          i32.const 31
          i32.and
          local.set $c
        else
          local.get $c
          i32.const 240
          i32.lt_u
          if void
            i32.const 3
            local.set $k
            local.get $c
            i32.const 15
            i32.and
            local.set $c
          else
            i32.const 4
            local.set $k
            local.get $c
            i32.const 7
            i32.and
            local.set $c
          end
        end
      end
      local.get $n
      local.get $k
      i32.ne
      if void
        i64.const 0
        i32.const 1
        return
      end
      i32.const 1
      local.set $i
      block void
      loop void
        local.get $i
        local.get $k
        i32.ge_u
        br_if 1
        local.get $c
        i32.const 6
        i32.shl
        local.get $t
        local.get $i
        array.get_u $bytes
        i32.const 63
        i32.and
        i32.or
        local.set $c
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br 0
      end
      end
      local.get $c
      i64.extend_i32_u
      i32.const 0`,
  },
  // The Float64 a text spells (L176, C108), text.ts's readNumber: a
  // sign, digits with perhaps a point, perhaps an exponent; no answer for
  // anything else or past the largest Float64; -0 reads as 0. The digits
  // are an exact magnitude d, the value d·10^e: for e ≥ 0, d·10^e is made
  // and mag.toNumber rounds it once (ties to even); for e < 0, d·2^s over
  // 10^-e with at least 65 bits and the remainder kept as a last bit, so
  // that rounding is once too, then scaled by 2^-(s+1), exact unless the
  // answer is below the smallest normal Float64. Prior art: Clinger, "How
  // to read floating point numbers accurately" (PLDI 1990), the exact
  // big-number reading.
  // Clinger's fast path first (C223): at most 15 digits and a power of
  // ten up to 10^22 are both exact Float64s, so one IEEE multiply or
  // divide rounds their product or quotient once, as the exact reading
  // would; status 1 when the text isn't so, for the exact reading.
  "text.readNumber.fast": {
    params: [["t", "text"]], result: "f64", partial: true,
    locals: [["n", "i32"], ["i", "i32"], ["c", "i32"], ["neg", "i32"], ["nd", "i32"], ["frac", "i32"], ["e", "i32"], ["eneg", "i32"], ["ed", "i32"], ["w", "i64"], ["x", "f64"], ["p", "f64"]],
    uses: [],
    body: `
      local.get $t
      array.len
      local.tee $n
      i32.eqz
      if void
        f64.const 0
        i32.const 1
        return
      end
      local.get $t
      i32.const 0
      array.get_u $bytes
      local.tee $c
      i32.const 45
      i32.eq
      local.set $neg
      local.get $c
      i32.const 45
      i32.eq
      local.get $c
      i32.const 43
      i32.eq
      i32.or
      local.set $i
      block void
        loop void
          local.get $i
          local.get $n
          i32.ge_u
          br_if 1
          local.get $t
          local.get $i
          array.get_u $bytes
          local.tee $c
          i32.const 46
          i32.eq
          if void
            local.get $frac
            local.get $eneg
            i32.or
            br_if 2
            i32.const 1
            local.set $eneg
            local.get $i
            i32.const 1
            i32.add
            local.set $i
            br 1
          end
          local.get $c
          i32.const 48
          i32.sub
          local.tee $c
          i32.const 9
          i32.gt_u
          br_if 1
          local.get $w
          i64.const 10
          i64.mul
          local.get $c
          i64.extend_i32_u
          i64.add
          local.set $w
          local.get $nd
          i32.const 1
          i32.add
          local.tee $nd
          i32.const 15
          i32.gt_u
          if void
            f64.const 0
            i32.const 1
            return
          end
          local.get $frac
          local.get $eneg
          i32.add
          local.set $frac
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          br 0
        end
      end
      local.get $nd
      i32.eqz
      if void
        f64.const 0
        i32.const 1
        return
      end
      i32.const 0
      local.set $eneg
      local.get $i
      local.get $n
      i32.lt_u
      if void
        local.get $t
        local.get $i
        array.get_u $bytes
        i32.const 32
        i32.or
        i32.const 101
        i32.ne
        if void
          f64.const 0
          i32.const 1
          return
        end
        local.get $i
        i32.const 1
        i32.add
        local.tee $i
        local.get $n
        i32.lt_u
        if void
          local.get $t
          local.get $i
          array.get_u $bytes
          local.tee $c
          i32.const 45
          i32.eq
          local.set $eneg
          local.get $c
          i32.const 45
          i32.eq
          local.get $c
          i32.const 43
          i32.eq
          i32.or
          local.get $i
          i32.add
          local.set $i
        end
        block void
          loop void
            local.get $i
            local.get $n
            i32.ge_u
            br_if 1
            local.get $t
            local.get $i
            array.get_u $bytes
            i32.const 48
            i32.sub
            local.tee $c
            i32.const 9
            i32.gt_u
            br_if 1
            local.get $e
            i32.const 10
            i32.mul
            local.get $c
            i32.add
            local.tee $e
            i32.const 400
            i32.gt_s
            if void
              f64.const 0
              i32.const 1
              return
            end
            local.get $ed
            i32.const 1
            i32.add
            local.set $ed
            local.get $i
            i32.const 1
            i32.add
            local.set $i
            br 0
          end
        end
        local.get $ed
        i32.eqz
        if void
          f64.const 0
          i32.const 1
          return
        end
      end
      local.get $i
      local.get $n
      i32.ne
      if void
        f64.const 0
        i32.const 1
        return
      end
      i32.const 0
      local.get $e
      i32.sub
      local.get $e
      local.get $eneg
      select
      local.get $frac
      i32.sub
      local.tee $e
      i32.const 22
      i32.add
      i32.const 44
      i32.gt_u
      if void
        f64.const 0
        i32.const 1
        return
      end
      f64.const 1
      local.set $p
      i32.const 0
      local.get $e
      i32.sub
      local.get $e
      local.get $e
      i32.const 0
      i32.lt_s
      select
      local.set $c
      block void
        loop void
          local.get $c
          i32.eqz
          br_if 1
          local.get $p
          f64.const 10
          f64.mul
          local.set $p
          local.get $c
          i32.const 1
          i32.sub
          local.set $c
          br 0
        end
      end
      local.get $w
      f64.convert_i64_u
      local.get $p
      f64.mul
      local.get $w
      f64.convert_i64_u
      local.get $p
      f64.div
      local.get $e
      i32.const 0
      i32.ge_s
      select
      local.set $x
      local.get $x
      f64.neg
      local.get $x
      local.get $neg
      local.get $w
      i64.const 0
      i64.ne
      i32.and
      select
      i32.const 0`,
  },
  "text.readNumber": {
    params: [["t", "text"]], result: "f64", partial: true,
    locals: [["n", "i32"], ["i", "i32"], ["c", "i32"], ["neg", "i32"], ["nd", "i32"], ["frac", "i32"], ["e", "i32"], ["eneg", "i32"], ["ed", "i32"], ["d", "mag"], ["p", "mag"], ["u", "mag"], ["q", "mag"], ["r", "mag"], ["s", "i32"], ["x", "f64"], ["fs", "i32"], ["fx", "f64"]],
    uses: ["text.readNumber.fast", "mag.muladd", "mag.of", "mag.shl", "mag.divrem", "mag.toNumber", "mag.cmp", "mag.at"],
    body: `
      local.get $t
      call $text.readNumber.fast
      local.set $fs
      local.set $fx
      local.get $fs
      i32.eqz
      if void
        local.get $fx
        i32.const 0
        return
      end
      local.get $t
      array.len
      local.set $n
      i32.const 0
      array.new_default $u32s
      local.set $d
      local.get $n
      if void
        local.get $t
        i32.const 0
        array.get_u $bytes
        local.tee $c
        i32.const 45
        i32.eq
        local.set $neg
        local.get $c
        i32.const 45
        i32.eq
        local.get $c
        i32.const 43
        i32.eq
        i32.or
        local.set $i
      end
      block void
        loop void
          local.get $i
          local.get $n
          i32.ge_u
          br_if 1
          local.get $t
          local.get $i
          array.get_u $bytes
          i32.const 48
          i32.sub
          local.tee $c
          i32.const 9
          i32.gt_u
          br_if 1
          local.get $d
          i32.const 10
          local.get $c
          call $mag.muladd
          local.set $d
          local.get $nd
          i32.const 1
          i32.add
          local.set $nd
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          br 0
        end
      end
      local.get $i
      local.get $n
      i32.lt_u
      if void
        local.get $t
        local.get $i
        array.get_u $bytes
        i32.const 46
        i32.eq
        if void
          local.get $i
          i32.const 1
          i32.add
          local.set $i
      block void
        loop void
          local.get $i
          local.get $n
          i32.ge_u
          br_if 1
          local.get $t
          local.get $i
          array.get_u $bytes
          i32.const 48
          i32.sub
          local.tee $c
          i32.const 9
          i32.gt_u
          br_if 1
          local.get $d
          i32.const 10
          local.get $c
          call $mag.muladd
          local.set $d
          local.get $nd
          i32.const 1
          i32.add
          local.set $nd
          local.get $frac
          i32.const 1
          i32.add
          local.set $frac
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          br 0
        end
      end
        end
      end
      local.get $nd
      i32.eqz
      if void
        f64.const 0
        i32.const 1
        return
      end
      local.get $i
      local.get $n
      i32.lt_u
      if void
        local.get $t
        local.get $i
        array.get_u $bytes
        i32.const 32
        i32.or
        i32.const 101
        i32.ne
        if void
        f64.const 0
        i32.const 1
        return
        end
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        local.get $i
        local.get $n
        i32.lt_u
        if void
          local.get $t
          local.get $i
          array.get_u $bytes
          local.tee $c
          i32.const 45
          i32.eq
          local.set $eneg
          local.get $c
          i32.const 45
          i32.eq
          local.get $c
          i32.const 43
          i32.eq
          i32.or
          local.get $i
          i32.add
          local.set $i
        end
      block void
        loop void
          local.get $i
          local.get $n
          i32.ge_u
          br_if 1
          local.get $t
          local.get $i
          array.get_u $bytes
          i32.const 48
          i32.sub
          local.tee $c
          i32.const 9
          i32.gt_u
          br_if 1
          local.get $e
          i32.const 10
          i32.mul
          local.get $c
          i32.add
          local.tee $e
          i32.const 100000
          i32.gt_s
          if void
            i32.const 100000
            local.set $e
          end
          local.get $ed
          i32.const 1
          i32.add
          local.set $ed
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          br 0
        end
      end
        local.get $ed
        i32.eqz
        if void
        f64.const 0
        i32.const 1
        return
        end
        local.get $eneg
        if void
          i32.const 0
          local.get $e
          i32.sub
          local.set $e
        end
      end
      local.get $i
      local.get $n
      i32.ne
      if void
        f64.const 0
        i32.const 1
        return
      end
      ;; zero, whatever its sign
      local.get $d
      array.len
      i32.eqz
      if void
        f64.const 0
        i32.const 0
        return
      end
      local.get $e
      local.get $frac
      i32.sub
      local.tee $e
      i32.const 0
      i32.ge_s
      if void
        local.get $e
        i32.const 400
        i32.gt_s
        if void
        f64.const 0
        i32.const 1
        return
        end
        block void
          loop void
            local.get $e
            i32.eqz
            br_if 1
            local.get $d
            i32.const 10
            i32.const 0
            call $mag.muladd
            local.set $d
            local.get $e
            i32.const 1
            i32.sub
            local.set $e
            br 0
          end
        end
        local.get $d
        call $mag.toNumber
        local.tee $x
        local.get $x
        f64.sub
        f64.const 0
        f64.ne
        if void
        f64.const 0
        i32.const 1
        return
        end
      else
        ;; below 10^-400: 0
        i32.const 0
        local.get $e
        i32.sub
        local.tee $e
        local.get $nd
        i32.sub
        i32.const 400
        i32.gt_s
        if void
          f64.const 0
          i32.const 0
          return
        end
        i64.const 1
        call $mag.of
        local.set $p
        block void
          loop void
            local.get $e
            i32.eqz
            br_if 1
            local.get $p
            i32.const 10
            i32.const 0
            call $mag.muladd
            local.set $p
            local.get $e
            i32.const 1
            i32.sub
            local.set $e
            br 0
          end
        end
        local.get $p
        array.len
        local.get $d
        array.len
        i32.sub
        i32.const 32
        i32.mul
        i32.const 96
        i32.add
        local.tee $s
        i32.const 0
        i32.lt_s
        if void
          i32.const 0
          local.set $s
        end
        local.get $d
        local.get $s
        call $mag.shl
        local.tee $u
        local.get $p
        i32.const 0
        call $mag.divrem
        local.set $q
        local.get $u
        local.get $p
        i32.const 1
        call $mag.divrem
        local.set $r
        local.get $q
        i32.const 2
        local.get $r
        array.len
        i32.const 0
        i32.ne
        call $mag.muladd
        call $mag.toNumber
        local.set $x
        local.get $s
        i32.const 1
        i32.add
        local.set $s
        block void
          loop void
            local.get $s
            i32.const 1000
            i32.le_s
            br_if 1
            local.get $x
            i64.const 103582791429521408
            f64.reinterpret_i64
            f64.mul
            local.set $x
            local.get $s
            i32.const 1000
            i32.sub
            local.set $s
            br 0
          end
        end
        local.get $x
        i32.const 1023
        local.get $s
        i32.sub
        i64.extend_i32_u
        i64.const 52
        i64.shl
        f64.reinterpret_i64
        f64.mul
        local.tee $x
        ;; At or below the smallest normal Float64, that was rounded
        ;; twice: the multiple of 2^-1074 nearest d/10^k instead, rounded
        ;; once (ties to even), which is exact as a Float64.
        i64.const 4503599627370496
        f64.reinterpret_i64
        f64.le
        if void
          local.get $d
          i32.const 1074
          call $mag.shl
          local.tee $u
          local.get $p
          i32.const 0
          call $mag.divrem
          local.set $q
          local.get $u
          local.get $p
          i32.const 1
          call $mag.divrem
          i32.const 2
          i32.const 0
          call $mag.muladd
          local.get $p
          call $mag.cmp
          local.tee $c
          i32.const 0
          i32.gt_s
          local.get $c
          i32.eqz
          local.get $q
          i32.const 0
          call $mag.at
          i64.const 1
          i64.and
          i32.wrap_i64
          i32.and
          i32.or
          if void
            local.get $q
            i32.const 1
            i32.const 1
            call $mag.muladd
            local.set $q
          end
          local.get $q
          call $mag.toNumber
          i64.const 103582791429521408
          f64.reinterpret_i64
          f64.mul
          i64.const 4273916046374600704
          f64.reinterpret_i64
          f64.mul
          local.set $x
        end
      end
      local.get $neg
      local.get $x
      f64.const 0
      f64.ne
      i32.and
      if void
        local.get $x
        f64.neg
        local.set $x
      end
      local.get $x
      i32.const 0`,
  },
  // A code point's character in UTF-8; past U+10FFFF, below 0 and the
  // surrogates have none.
  "text.fromCode": {
    params: [["n", "int"]], result: "text", locals: [["c", "i32"]], uses: [], partial: true,
    body: `
      local.get $n
      i64.const 1114111
      i64.gt_u
      if void
        ref.null $bytes
        i32.const 1
        return
      end
      local.get $n
      i32.wrap_i64
      local.tee $c
      i32.const 55296
      i32.sub
      i32.const 2048
      i32.lt_u
      if void
        ref.null $bytes
        i32.const 1
        return
      end
      local.get $c
      i32.const 128
      i32.lt_u
      if text
        local.get $c
        array.new_fixed $bytes 1
      else
        local.get $c
        i32.const 2048
        i32.lt_u
        if text
          local.get $c
          i32.const 6
          i32.shr_u
          i32.const 192
          i32.or
          local.get $c
          i32.const 63
          i32.and
          i32.const 128
          i32.or
          array.new_fixed $bytes 2
        else
          local.get $c
          i32.const 65536
          i32.lt_u
          if text
            local.get $c
            i32.const 12
            i32.shr_u
            i32.const 224
            i32.or
            local.get $c
            i32.const 6
            i32.shr_u
            i32.const 63
            i32.and
            i32.const 128
            i32.or
            local.get $c
            i32.const 63
            i32.and
            i32.const 128
            i32.or
            array.new_fixed $bytes 3
          else
            local.get $c
            i32.const 18
            i32.shr_u
            i32.const 240
            i32.or
            local.get $c
            i32.const 12
            i32.shr_u
            i32.const 63
            i32.and
            i32.const 128
            i32.or
            local.get $c
            i32.const 6
            i32.shr_u
            i32.const 63
            i32.and
            i32.const 128
            i32.or
            local.get $c
            i32.const 63
            i32.and
            i32.const 128
            i32.or
            array.new_fixed $bytes 4
          end
        end
      end
      i32.const 0`,
  },
};

// A function with an Int that isn't native is two: `name.i64`, its body
// on i64s, and `name`, which takes and gives Ints and converts (int.small,
// int.of) around a call to it. Inside the bodies every call is to the i64
// one.

// A byte a slot (L189f2b, as L189f1 in JS and L189f2a in C): an Array of
// Ints made by `array.of` with 16 or more items, all 0 to 255, keeps them
// in a $bytes beside its buffer (the buffer's field 4) and none in $items.
// Reads go through `array.slot`; anything that writes widens the buffer
// back to $items first (`array.widen`), the same values. `byteSlots`
// writes an Int array's functions that way; wasm.ts calls it.
//
// So do 16 or more copies of one such Int (I2031), as counts start: an
// item replaced in place by another such Int is a byte written, unless the
// bytes are a Bytes's own (field 3 is 2, wasm.ts bytesRt).
const BYTE_COPIES = `
      local.get $x
      ref.test i31
      local.get $c
      i64.const 16
      i64.ge_s
      i32.and
      local.get $c
      i64.const 268435456
      i64.le_s
      i32.and
      if void
        local.get $x
        ref.cast i31
        i31.get_s
        i32.const 255
        i32.le_u
        if void
          ref.null $items
          i32.const 0
          local.get $c
          i32.wrap_i64
          i32.const 0
          local.get $x
          ref.cast i31
          i31.get_s
          local.get $c
          i32.wrap_i64
          array.new $bytes
          struct.new $buf
          i32.const 0
          local.get $c
          i32.wrap_i64
          struct.new $arr
          return
        end
      end`;
const BYTE_REPLACE = `
      local.get $a
      struct.get $arr 0
      struct.get $buf 4
      ref.is_null
      i32.eqz
      local.get $a
      struct.get $arr 0
      struct.get $buf 3
      i32.eqz
      i32.and
      local.get $k
      i64.const 0
      i64.ge_s
      i32.and
      local.get $k
      local.get $a
      struct.get $arr 2
      i64.extend_i32_s
      i64.lt_s
      i32.and
      local.get $x
      ref.test i31
      i32.and
      if void
        local.get $x
        ref.cast i31
        i31.get_s
        i32.const 255
        i32.le_u
        if void
          local.get $a
          struct.get $arr 0
          struct.get $buf 4
          local.get $a
          struct.get $arr 1
          local.get $k
          i32.wrap_i64
          i32.add
          local.get $x
          ref.cast i31
          i31.get_s
          array.set $bytes
          local.get $a
          return
        end
      end`;
export function byteSlots(f: RtFn): RtFn {
  const a = f.array;
  if (a === undefined || /^array\.(slot|widen|narrow)\./.test(f.name)) return f;
  let body = f.body.replace(/struct\.new \$buf/g, "ref.null $bytes\nstruct.new $buf");
  const uses = [...f.uses];
  const base = f.name.replace(/\.a\d+(\.i64)?$/, "");
  // (`name` on Ints only calls `name.i64`, which has the work.)
  const given = f.body.includes(`call $${f.name}.i64`);
  if (["array.items", "array.at", "array.get", "array.first"].includes(base) && /struct\.get \$buf 0/.test(body)) {
    // The buffer kept where its items were, and each item read from it.
    body = body.replace(/struct\.get \$arr 0\s*struct\.get \$buf 0([\s\S]*?)array\.get \$items/, `$1call $array.slot.a${a}`);
    uses.push(`array.slot.a${a}`);
  } else if (base === "array.copies" && !given) {
    body = `${BYTE_COPIES}\n${body}`;
  } else if (base === "array.replaceOwned" && !given) {
    body = `${BYTE_REPLACE}\nlocal.get $a\ncall $array.widen.a${a}\n${body}`;
    uses.push(`array.widen.a${a}`);
  } else if (["array.replaceAt", "array.replaceOwned", "array.pushFront", "array.push", "array.pushOwned"].includes(base) && !(given && base === "array.replaceOwned")) {
    body = `local.get $a\ncall $array.widen.a${a}\n${body}`;
    uses.push(`array.widen.a${a}`);
  } else if (base === "array.of") {
    body = `${body}\ncall $array.narrow.a${a}`;
    uses.push(`array.narrow.a${a}`);
  }
  return { ...f, body, uses, locals: f.locals.map(([n, t]) => [n, base === "array.items" && n === "it" ? "array" : t]) };
}

// std's Array (C66): a view, a start and a length, on a buffer with free
// room at both ends ($buf: its items, and the lowest and highest slots in
// use), as compiled JS keeps it (runtime.js, C30d1: Ersagun's two-ended
// array list; deques, gap buffers and Go's slices are the prior art). A
// push writes into the free slot past the view's end when no other view
// has taken it, and copies the view into a new buffer otherwise, so an
// array never changes. One copy of each per item type: `array.push.a0`.
// The copy with item k replaced (C93c), with room on both sides; the
// array as it is where k is outside it.
const REPLACE_COPY = `
      local.get $k
      i64.const 0
      i64.lt_s
      local.get $k
      local.get $a
      struct.get $arr 2
      i64.extend_i32_s
      i64.ge_s
      i32.or
      if void
        local.get $a
        return
      end
      local.get $a
      struct.get $arr 2
      local.set $n
      local.get $n
      i32.const 4
      local.get $n
      i32.const 4
      i32.gt_u
      select
      local.set $room
      ;; at most an eighth of the items, or 2^20 slots, on each side (C305):
      ;; a long array with as many again free on both ends passed what V8 allows
      local.get $room
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      i32.gt_u
      select
      local.get $room
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      i32.gt_u
      select
      i32.lt_u
      select
      local.set $room
      local.get $n
      local.get $room
      i32.const 1
      i32.shl
      i32.add
      array.new_default $items
      local.tee $it
      local.get $room
      local.get $a
      struct.get $arr 0
      struct.get $buf 0
      local.get $a
      struct.get $arr 1
      local.get $n
      array.copy $items $items
      local.get $it
      local.get $room
      local.get $k
      i32.wrap_i64
      i32.add
      local.get $x
      array.set $items
      local.get $it
      local.get $room
      local.get $room
      local.get $n
      i32.add
      i32.const 0
      struct.new $buf
      local.get $room
      local.get $n
      struct.new $arr`;
const ARRAYS: Record<string, Omit<RtFn, "name">> = {
  // An Int array's item i, from its bytes when it has them (L189f2b).
  "array.slot": {
    params: [["a", "array"], ["i", "i32"]], result: "item", locals: [["b", "buf"]], uses: [],
    body: `
      local.get $a
      struct.get $arr 0
      local.tee $b
      struct.get $buf 4
      ref.is_null
      if item
        local.get $b
        struct.get $buf 0
        local.get $i
        array.get $items
      else
        local.get $b
        struct.get $buf 4
        local.get $i
        array.get_u $bytes
        ref.i31
      end`,
  },
  // Its bytes back to items, before anything writes (L189f2b).
  "array.widen": {
    params: [["a", "array"]], result: "void", locals: [["b", "buf"], ["y", "raw"], ["it", "items"], ["n", "i32"], ["i", "i32"]], uses: [],
    body: `
      local.get $a
      struct.get $arr 0
      local.tee $b
      struct.get $buf 4
      local.tee $y
      ref.is_null
      br_if 0
      local.get $y
      array.len
      local.tee $n
      array.new_default $items
      local.set $it
      block void
      loop void
        local.get $i
        local.get $n
        i32.ge_u
        br_if 1
        local.get $it
        local.get $i
        local.get $y
        local.get $i
        array.get_u $bytes
        ref.i31
        array.set $items
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br 0
      end
      end
      local.get $b
      local.get $it
      struct.set $buf 0
      local.get $b
      ref.null $bytes
      struct.set $buf 4
      ;; its items are its own now, though its bytes were a Bytes's
      local.get $b
      local.get $b
      struct.get $buf 3
      i32.const 1
      i32.and
      struct.set $buf 3`,
  },
  // A new Int array of 16 or more items, all 0 to 255, kept as bytes
  // (L189f2b); the slots outside lo to hi are 0.
  "array.narrow": {
    params: [["a", "array"]], result: "array", locals: [["b", "buf"], ["it", "items"], ["y", "raw"], ["lo", "i32"], ["hi", "i32"], ["i", "i32"], ["x", "item"]], uses: [],
    body: `
      local.get $a
      struct.get $arr 0
      local.tee $b
      struct.get $buf 1
      local.set $lo
      local.get $b
      struct.get $buf 2
      local.set $hi
      local.get $hi
      local.get $lo
      i32.sub
      i32.const 16
      i32.lt_s
      if void
        local.get $a
        return
      end
      local.get $b
      struct.get $buf 0
      local.set $it
      local.get $lo
      local.set $i
      block void
      loop void
        local.get $i
        local.get $hi
        i32.ge_u
        br_if 1
        local.get $it
        local.get $i
        array.get $items
        local.tee $x
        ref.test i31
        i32.eqz
        if void
          local.get $a
          return
        end
        local.get $x
        ref.cast i31
        i31.get_s
        i32.const 255
        i32.gt_u
        if void
          local.get $a
          return
        end
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br 0
      end
      end
      local.get $it
      array.len
      array.new_default $bytes
      local.set $y
      local.get $lo
      local.set $i
      block void
      loop void
        local.get $i
        local.get $hi
        i32.ge_u
        br_if 1
        local.get $y
        local.get $i
        local.get $it
        local.get $i
        array.get $items
        ref.cast i31
        i31.get_s
        array.set $bytes
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br 0
      end
      end
      local.get $b
      local.get $y
      struct.set $buf 4
      local.get $b
      ref.null $items
      struct.set $buf 0
      local.get $a`,
  },
  "array.empty": {
    params: [], result: "array", locals: [], uses: [],
    body: `
      i32.const 8
      array.new_default $items
      i32.const 4
      i32.const 4
      i32.const 0
      struct.new $buf
      i32.const 4
      i32.const 0
      struct.new $arr`,
  },
  // A Bytes's items as an Int array (C345): only its shape here; wasm.ts
  // writes it (bytesRt).
  "array.ofBytes": { params: [["b", "Bytes" as VT]], result: "array", locals: [], uses: [], native: true, body: "unreachable" },
  "array.of": {
    params: [["l", "list"]], result: "array", locals: [["n", "i32"], ["p", "list"], ["it", "items"], ["i", "i32"], ["room", "i32"]], uses: [],
    body: `
      local.get $l
      local.set $p
      block void
      loop void
        local.get $p
        struct.get $list 0
        i32.eqz
        br_if 1
        local.get $n
        i32.const 1
        i32.add
        local.set $n
        local.get $p
        ref.cast $list.cons
        struct.get $list.cons 2
        local.set $p
        br 0
      end
      end
      local.get $n
      i32.const 4
      local.get $n
      i32.const 4
      i32.gt_u
      select
      local.set $room
      ;; at most an eighth of the items, or 2^20 slots, on each side (C305):
      ;; a long array with as many again free on both ends passed what V8 allows
      local.get $room
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      i32.gt_u
      select
      local.get $room
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      i32.gt_u
      select
      i32.lt_u
      select
      local.set $room
      local.get $n
      local.get $room
      i32.const 1
      i32.shl
      i32.add
      array.new_default $items
      local.set $it
      local.get $l
      local.set $p
      block void
      loop void
        local.get $p
        struct.get $list 0
        i32.eqz
        br_if 1
        local.get $it
        local.get $room
        local.get $i
        i32.add
        local.get $p
        ref.cast $list.cons
        struct.get $list.cons 1
        array.set $items
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        local.get $p
        ref.cast $list.cons
        struct.get $list.cons 2
        local.set $p
        br 0
      end
      end
      local.get $it
      local.get $room
      local.get $room
      local.get $n
      i32.add
      i32.const 0
      struct.new $buf
      local.get $room
      local.get $n
      struct.new $arr`,
  },
  // `array of range x` (C207v): the Ints 0 … x − 1 written straight into
  // the buffer, no list between, as C's lab_array_range fills it; a range
  // too long for memory a trap.
  "array.range": {
    params: [["x", "int"]], result: "array", locals: [["n", "i32"], ["it", "items"], ["i", "i32"], ["room", "i32"]], uses: [],
    body: `
      local.get $x
      i64.const 0
      i64.le_s
      if void
      else
        local.get $x
        i64.const 268435456
        i64.gt_s
        if void
          unreachable
        end
        local.get $x
        i32.wrap_i64
        local.set $n
      end
      local.get $n
      i32.const 4
      local.get $n
      i32.const 4
      i32.gt_u
      select
      local.set $room
      ;; at most an eighth of the items, or 2^20 slots, on each side (C305):
      ;; a long array with as many again free on both ends passed what V8 allows
      local.get $room
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      i32.gt_u
      select
      local.get $room
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      i32.gt_u
      select
      i32.lt_u
      select
      local.set $room
      local.get $n
      local.get $room
      i32.const 1
      i32.shl
      i32.add
      array.new_default $items
      local.set $it
      block void
      loop void
        local.get $i
        local.get $n
        i32.ge_u
        br_if 1
        local.get $it
        local.get $room
        local.get $i
        i32.add
        local.get $i
        ref.i31
        array.set $items
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br 0
      end
      end
      local.get $it
      local.get $room
      local.get $room
      local.get $n
      i32.add
      i32.const 0
      struct.new $buf
      local.get $room
      local.get $n
      struct.new $arr`,
  },
  // n copies of x (written-arrays.ts).
  "array.copies": {
    params: [["c", "int"], ["x", "item"]], result: "array", locals: [["n", "i32"], ["it", "items"], ["room", "i32"]], uses: [],
    body: `
      local.get $c
      i64.const 0
      i64.le_s
      if void
      else
        local.get $c
        i64.const 268435456
        i64.gt_s
        if void
          unreachable
        end
        local.get $c
        i32.wrap_i64
        local.set $n
      end
      local.get $n
      i32.const 4
      local.get $n
      i32.const 4
      i32.gt_u
      select
      local.set $room
      ;; at most an eighth of the items, or 2^20 slots, on each side (C305):
      ;; a long array with as many again free on both ends passed what V8 allows
      local.get $room
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      i32.gt_u
      select
      local.get $room
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      i32.gt_u
      select
      i32.lt_u
      select
      local.set $room
      local.get $n
      local.get $room
      i32.const 1
      i32.shl
      i32.add
      array.new_default $items
      local.set $it
      local.get $it
      local.get $room
      local.get $x
      local.get $n
      array.fill $items
      local.get $it
      local.get $room
      local.get $room
      local.get $n
      i32.add
      i32.const 0
      struct.new $buf
      local.get $room
      local.get $n
      struct.new $arr`,
  },
  "array.items": {
    params: [["a", "array"]], result: "list", locals: [["it", "items"], ["s", "i32"], ["i", "i32"], ["acc", "list"]], uses: [],
    body: `
      local.get $a
      struct.get $arr 0
      struct.get $buf 0
      local.set $it
      local.get $a
      struct.get $arr 1
      local.set $s
      local.get $a
      struct.get $arr 2
      local.set $i
      i32.const 0
      struct.new $list.nil
      local.set $acc
      block void
      loop void
        local.get $i
        i32.eqz
        br_if 1
        local.get $i
        i32.const 1
        i32.sub
        local.set $i
        i32.const 1
        local.get $it
        local.get $s
        local.get $i
        i32.add
        array.get $items
        local.get $acc
        struct.new $list.cons
        local.set $acc
        br 0
      end
      end
      local.get $acc`,
  },
  "array.length": {
    params: [["a", "array"]], result: "int", locals: [], uses: [],
    body: `
      local.get $a
      struct.get $arr 2
      i64.extend_i32_s`,
  },
  // No answer past the end; an item type's zero, read from a new array of
  // one, stands in for the answer.
  "array.at": {
    params: [["a", "array"], ["k", "int"]], result: "item", locals: [], uses: [], partial: true,
    body: `
      local.get $k
      i64.const 0
      i64.lt_s
      local.get $k
      local.get $a
      struct.get $arr 2
      i64.extend_i32_s
      i64.ge_s
      i32.or
      if void
        i32.const 1
        array.new_default $items
        i32.const 0
        array.get $items
        i32.const 1
        return
      end
      local.get $a
      struct.get $arr 0
      struct.get $buf 0
      local.get $a
      struct.get $arr 1
      local.get $k
      i32.wrap_i64
      i32.add
      array.get $items
      i32.const 0`,
  },
  // The item at k replaced (C93c), in a copy with room on both sides
  // (WebAssembly has no counts to tell it's the one holder); the array
  // as it is outside it.
  "array.replaceAt": {
    params: [["a", "array"], ["k", "int"], ["x", "item"]], result: "array", locals: [["n", "i32"], ["it", "items"], ["room", "i32"]], uses: [],
    body: REPLACE_COPY,
  },
  // The replace on an array nobody else holds (C56, compiler/src/
  // owned-arrays.ts): the slot written in place, unless another view was
  // made on its buffer (a rest, a push into its room: field 3), where it
  // is the copy replaceAt makes.
  "array.replaceOwned": {
    params: [["a", "array"], ["k", "int"], ["x", "item"]], result: "array", locals: [["n", "i32"], ["it", "items"], ["room", "i32"]], uses: [],
    body: `
      local.get $a
      struct.get $arr 0
      struct.get $buf 3
      i32.eqz
      local.get $k
      i64.const 0
      i64.ge_s
      i32.and
      local.get $k
      local.get $a
      struct.get $arr 2
      i64.extend_i32_s
      i64.lt_s
      i32.and
      if void
        local.get $a
        struct.get $arr 0
        struct.get $buf 0
        local.get $a
        struct.get $arr 1
        local.get $k
        i32.wrap_i64
        i32.add
        local.get $x
        array.set $items
        local.get $a
        return
      end` + REPLACE_COPY,
  },
  // Item k where k is known to be in the array (equal and compare's loop).
  "array.get": {
    params: [["a", "array"], ["k", "int"]], result: "item", locals: [], uses: [],
    body: `
      local.get $a
      struct.get $arr 0
      struct.get $buf 0
      local.get $a
      struct.get $arr 1
      local.get $k
      i32.wrap_i64
      i32.add
      array.get $items`,
  },
  // The first item; no answer when empty (C30d), as `at` past the end.
  "array.first": {
    params: [["a", "array"]], result: "item", locals: [], uses: [], partial: true,
    body: `
      local.get $a
      struct.get $arr 2
      i32.eqz
      if void
        i32.const 1
        array.new_default $items
        i32.const 0
        array.get $items
        i32.const 1
        return
      end
      local.get $a
      struct.get $arr 0
      struct.get $buf 0
      local.get $a
      struct.get $arr 1
      array.get $items
      i32.const 0`,
  },
  // The items after the first: a view one later on the same buffer (the
  // empty array's rest is itself).
  "array.rest": {
    params: [["a", "array"]], result: "array", locals: [], uses: [],
    body: `
      local.get $a
      struct.get $arr 2
      i32.eqz
      if void
        local.get $a
        return
      end
      ;; another view on the buffer: a replace in place no longer may
      local.get $a
      struct.get $arr 0
      i32.const 1
      struct.set $buf 3
      local.get $a
      struct.get $arr 0
      local.get $a
      struct.get $arr 1
      i32.const 1
      i32.add
      local.get $a
      struct.get $arr 2
      i32.const 1
      i32.sub
      struct.new $arr`,
  },
  // count items from from, each clamped to the array (C221): a view on
  // the same buffer, which then no longer replaces in place.
  "array.slice": {
    params: [["a", "array"], ["from", "int"], ["count", "int"]], result: "array", locals: [["n", "i64"]], uses: [],
    body: `
      local.get $a
      struct.get $arr 2
      i64.extend_i32_u
      local.set $n
      ;; from in [0, n], count in [0, n - from]
      local.get $from
      i64.const 0
      local.get $from
      i64.const 0
      i64.gt_s
      select
      local.tee $from
      local.get $n
      local.get $from
      local.get $n
      i64.lt_s
      select
      local.set $from
      local.get $count
      i64.const 0
      local.get $count
      i64.const 0
      i64.gt_s
      select
      local.tee $count
      local.get $n
      local.get $from
      i64.sub
      local.tee $n
      local.get $count
      local.get $n
      i64.lt_s
      select
      local.set $count
      local.get $a
      struct.get $arr 0
      i32.const 1
      struct.set $buf 3
      local.get $a
      struct.get $arr 0
      local.get $a
      struct.get $arr 1
      local.get $from
      i32.wrap_i64
      i32.add
      local.get $count
      i32.wrap_i64
      struct.new $arr`,
  },
  // push at the front: into the free slot before the view's start when no
  // other view has taken it, else a copy with room on both sides.
  "array.pushFront": {
    params: [["a", "array"], ["x", "item"]], result: "array", locals: [["b", "buf"], ["s", "i32"], ["n", "i32"], ["it", "items"], ["room", "i32"]], uses: [],
    body: `
      local.get $a
      struct.get $arr 0
      local.set $b
      local.get $a
      struct.get $arr 1
      local.set $s
      local.get $a
      struct.get $arr 2
      local.set $n
      ;; the slot before the start is free and in the buffer: write it
      local.get $s
      local.get $b
      struct.get $buf 1
      i32.eq
      local.get $s
      i32.const 0
      i32.gt_u
      i32.and
      if void
        local.get $b
        struct.get $buf 0
        local.get $s
        i32.const 1
        i32.sub
        local.get $x
        array.set $items
        local.get $b
        local.get $s
        i32.const 1
        i32.sub
        struct.set $buf 1
        local.get $b
        i32.const 1
        struct.set $buf 3
        local.get $b
        local.get $s
        i32.const 1
        i32.sub
        local.get $n
        i32.const 1
        i32.add
        struct.new $arr
        return
      end
      ;; else the view's items into a new buffer, with room on both sides
      local.get $n
      i32.const 4
      local.get $n
      i32.const 4
      i32.gt_u
      select
      local.set $room
      ;; at most an eighth of the items, or 2^20 slots, on each side (C305):
      ;; a long array with as many again free on both ends passed what V8 allows
      local.get $room
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      i32.gt_u
      select
      local.get $room
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      i32.gt_u
      select
      i32.lt_u
      select
      local.set $room
      local.get $n
      local.get $room
      i32.const 1
      i32.shl
      i32.add
      array.new_default $items
      local.tee $it
      local.get $room
      local.get $b
      struct.get $buf 0
      local.get $s
      local.get $n
      array.copy $items $items
      local.get $it
      local.get $room
      i32.const 1
      i32.sub
      local.get $x
      array.set $items
      local.get $it
      local.get $room
      i32.const 1
      i32.sub
      local.get $room
      local.get $n
      i32.add
      i32.const 0
      struct.new $buf
      local.get $room
      i32.const 1
      i32.sub
      local.get $n
      i32.const 1
      i32.add
      struct.new $arr`,
  },
  "array.push": {
    params: [["a", "array"], ["x", "item"]], result: "array", locals: [["b", "buf"], ["s", "i32"], ["n", "i32"], ["e", "i32"], ["it", "items"], ["room", "i32"]], uses: [],
    body: `
      local.get $a
      struct.get $arr 0
      local.set $b
      local.get $a
      struct.get $arr 1
      local.set $s
      local.get $a
      struct.get $arr 2
      local.set $n
      local.get $s
      local.get $n
      i32.add
      local.set $e
      ;; the slot past the end is free and in the buffer: write it
      local.get $e
      local.get $b
      struct.get $buf 2
      i32.eq
      local.get $e
      local.get $b
      struct.get $buf 0
      array.len
      i32.lt_u
      i32.and
      if void
        local.get $b
        struct.get $buf 0
        local.get $e
        local.get $x
        array.set $items
        local.get $b
        local.get $e
        i32.const 1
        i32.add
        struct.set $buf 2
        local.get $b
        i32.const 1
        struct.set $buf 3
        local.get $b
        local.get $s
        local.get $n
        i32.const 1
        i32.add
        struct.new $arr
        return
      end
      ;; else the view's items into a new buffer, with room on both sides
      local.get $n
      i32.const 4
      local.get $n
      i32.const 4
      i32.gt_u
      select
      local.set $room
      ;; at most an eighth of the items, or 2^20 slots, on each side (C305):
      ;; a long array with as many again free on both ends passed what V8 allows
      local.get $room
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      i32.gt_u
      select
      local.get $room
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      local.get $n
      i32.const 3
      i32.shr_u
      i32.const 1048576
      i32.gt_u
      select
      i32.lt_u
      select
      local.set $room
      local.get $n
      local.get $room
      i32.const 1
      i32.shl
      i32.add
      array.new_default $items
      local.tee $it
      local.get $room
      local.get $b
      struct.get $buf 0
      local.get $s
      local.get $n
      array.copy $items $items
      local.get $it
      local.get $room
      local.get $n
      i32.add
      local.get $x
      array.set $items
      local.get $it
      local.get $room
      local.get $room
      local.get $n
      i32.add
      i32.const 1
      i32.add
      i32.const 0
      struct.new $buf
      local.get $room
      local.get $n
      i32.const 1
      i32.add
      struct.new $arr`,
  },
};
// A push onto an array nobody else holds (C327f, holders.ts): as push,
// but its buffer isn't marked as having another view (field 3), since the
// view given isn't read again; a later owned replace then writes in place.
{
  const mark = "\n        local.get $b\n        i32.const 1\n        struct.set $buf 3";
  if (!ARRAYS["array.push"].body.includes(mark)) throw new Error("array.push: no mark to leave out");
  ARRAYS["array.pushOwned"] = { ...ARRAYS["array.push"], body: ARRAYS["array.push"].body.replace(mark, "") };
}
// A shader's arrays (C66c) in WebAssembly: the same Array, its Int an i32
// and no answer the flag $none, as in WGSL and js-scalar.ts. `of` is the
// items written out, k of them (`array.of3.a0`).
const SHADER_ARRAYS: Record<string, Omit<RtFn, "name">> = {
  // A grid's cell, its count and its k-th item (G15b2, scalar.ts
  // shaderFold): a shader's alone (wgsl.ts), never a module's.
  "array.cell": { params: [["a", "array"]], result: "i32", locals: [], uses: [], body: "unreachable" },
  "array.cellCount": { params: [["a", "array"], ["c", "i32"]], result: "i32", locals: [], uses: [], body: "unreachable" },
  "array.cellItem": { params: [["a", "array"], ["c", "i32"], ["k", "i32"]], result: "i32", locals: [], uses: [], body: "unreachable" },
  "array.size32": {
    params: [["a", "array"]], result: "i32", locals: [], uses: [],
    body: `
      local.get $a
      struct.get $arr 2`,
  },
  "array.at32": {
    params: [["a", "array"], ["k", "i32"]], result: "item", locals: [], uses: [],
    body: `
      local.get $k
      local.get $a
      struct.get $arr 2
      i32.ge_u
      if void
        i32.const 1
        global.set $none
        i32.const 1
        array.new_default $items
        i32.const 0
        array.get $items
        return
      end
      local.get $a
      struct.get $arr 0
      struct.get $buf 0
      local.get $a
      struct.get $arr 1
      local.get $k
      i32.add
      array.get $items`,
  },
};
const shaderOf = (k: number): Omit<RtFn, "name"> => ({
  params: Array.from({ length: k }, (_, i) => [`x${i}`, "item"] as [string, VT]), result: "array", locals: [], uses: [],
  body: `
      ${Array.from({ length: k }, (_, i) => `local.get $x${i}`).join("\n      ")}
      array.new_fixed $items ${k}
      i32.const 0
      i32.const ${k}
      i32.const 0
      struct.new $buf
      i32.const 0
      i32.const ${k}
      struct.new $arr`,
});
// ---- Texts as views (I222)
//
// A Text is a $text: a byte array, where in it the text starts and how
// many bytes it has, and how many characters (-1 till counted). A long
// slice is a view on its text's array, so taking the rest of a text is
// constant time, not a copy; a short one is copied, so a few characters
// don't keep a long text alive. The functions that read a text byte by
// byte are written here on views; every other one is written on a plain
// array (`raw`, as R has it) and called through a wrapper that makes each
// text a plain array (copying only a view) and the array it gives a text
// (runtime, `.raw`).
const VIEW = 64;
// Byte k (an i32 expression) of the text whose array and start are in
// locals xb and xo.
const byteOf = (x: string, k: string) => `local.get $${x}b\n${k}\nlocal.get $${x}o\ni32.add\narray.get_u $bytes`;
// Into xb, xo and xn: text x's array, start and size.
const openText = (x: string) => `local.get $${x}\nstruct.get $text 0\nlocal.set $${x}b\nlocal.get $${x}\nstruct.get $text 1\nlocal.set $${x}o\nlocal.get $${x}\nstruct.get $text 2\nlocal.set $${x}n`;
const opened = (x: string): [string, VT][] => [[`${x}b`, "raw"], [`${x}o`, "i32"], [`${x}n`, "i32"]];
// The characters among bytes from to to of x (opened), into local k.
const countChars = (x: string, from: string, to: string, i: string, k: string) => `${from}
local.set $${i}
block void
loop void
  local.get $${i}
  ${to}
  i32.ge_u
  br_if 1
  ${byteOf(x, `local.get $${i}`)}
  i32.const 192
  i32.and
  i32.const 128
  i32.ne
  local.get $${k}
  i32.add
  local.set $${k}
  local.get $${i}
  i32.const 1
  i32.add
  local.set $${i}
  br 0
end
end`;
const V: Record<string, Omit<RtFn, "name">> = {
  // A plain array as a text, and a text as a plain array (its own array
  // when the text is all of it, else a copy).
  // (Null stays null: the stand-in a function with no answer gives.)
  "text.of": { params: [["r", "raw"]], result: "text", locals: [], uses: [], native: true, body: "local.get $r\nref.is_null\nif text\nref.null $text\nelse\nlocal.get $r\ni32.const 0\nlocal.get $r\narray.len\ni32.const -1\nref.null $text\ni32.const 0\ni32.const 0\nstruct.new $text\nend" },
  "text.raw": {
    params: [["t", "text"]], result: "raw", locals: [["r", "raw"], ...opened("t")], uses: [], native: true,
    body: `local.get $t
      ref.is_null
      if void
        ref.null $bytes
        return
      end
      ${openText("t")}
      local.get $to
      i32.eqz
      local.get $tn
      local.get $tb
      array.len
      i32.eq
      i32.and
      if raw
        local.get $tb
      else
        local.get $tn
        array.new_default $bytes
        local.tee $r
        i32.const 0
        local.get $tb
        local.get $to
        local.get $tn
        array.copy $bytes $bytes
        local.get $r
      end`,
  },
  // Bytes a up to b of t: a view when long, a copy when short; k its
  // characters, or -1.
  "text.part": {
    params: [["t", "text"], ["a", "i32"], ["b", "i32"], ["k", "i32"]], result: "text", locals: [["r", "raw"]], uses: [], native: true,
    body: `local.get $b
      local.get $a
      i32.sub
      i32.const ${VIEW}
      i32.lt_u
      if text
        local.get $b
        local.get $a
        i32.sub
        array.new_default $bytes
        local.tee $r
        i32.const 0
        local.get $t
        struct.get $text 0
        local.get $t
        struct.get $text 1
        local.get $a
        i32.add
        local.get $b
        local.get $a
        i32.sub
        array.copy $bytes $bytes
        local.get $r
        i32.const 0
        local.get $b
        local.get $a
        i32.sub
        local.get $k
        ref.null $text
        i32.const 0
        i32.const 0
        struct.new $text
      else
        local.get $t
        struct.get $text 0
        local.get $t
        struct.get $text 1
        local.get $a
        i32.add
        local.get $b
        local.get $a
        i32.sub
        local.get $k
        local.get $t
        struct.get $text 4
        i32.const 0
        i32.const 0
        struct.new $text
      end`,
  },
  // For the host, which can't make or read an array itself: a text of n
  // bytes to fill, filling one, and reading one back.
  "text.new": { params: [["n", "i32"]], result: "text", locals: [], uses: [], body: "local.get $n\narray.new_default $bytes\ni32.const 0\nlocal.get $n\ni32.const -1\nref.null $text\ni32.const 0\ni32.const 0\nstruct.new $text" },
  "text.put": { params: [["t", "text"], ["i", "i32"], ["b", "i32"]], result: "i32", locals: [], uses: [], body: "local.get $t\nstruct.get $text 0\nlocal.get $i\nlocal.get $t\nstruct.get $text 1\ni32.add\nlocal.get $b\narray.set $bytes\ni32.const 0" },
  "text.put4": {
    params: [["t", "text"], ["i", "i32"], ["w", "i32"]], result: "i32", locals: [], uses: [],
    body: [0, 1, 2, 3].map((k) => `local.get $t\nstruct.get $text 0\nlocal.get $i\ni32.const ${k}\ni32.add\nlocal.get $t\nstruct.get $text 1\ni32.add\nlocal.get $w\ni32.const ${8 * k}\ni32.shr_u\narray.set $bytes`).join("\n") + "\ni32.const 0",
  },
  "text.size": { params: [["t", "text"]], result: "i32", locals: [], uses: [], body: "local.get $t\nstruct.get $text 2" },
  "text.byte": { params: [["t", "text"], ["i", "i32"]], result: "i32", locals: [], uses: [], body: "local.get $t\nstruct.get $text 0\nlocal.get $i\nlocal.get $t\nstruct.get $text 1\ni32.add\narray.get_u $bytes" },
  // Where the character that starts at byte i (< the size) ends: on over
  // UTF-8's continuation bytes (10xxxxxx).
  "text.after": {
    params: [["t", "text"], ["i", "i32"]], result: "i32", locals: opened("t"), uses: [],
    body: `${openText("t")}
      block void
        loop void
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          local.get $i
          local.get $tn
          i32.ge_u
          br_if 1
          ${byteOf("t", "local.get $i")}
          i32.const 192
          i32.and
          i32.const 128
          i32.eq
          br_if 0
        end
      end
      local.get $i`,
  },
  // Where the character that ends at byte i (> 0) starts: back over
  // UTF-8's continuation bytes (10xxxxxx).
  "text.before": {
    params: [["t", "text"], ["i", "i32"]], result: "i32", locals: opened("t"), uses: [],
    body: `${openText("t")}
      block void
        loop void
          local.get $i
          i32.const 1
          i32.sub
          local.set $i
          local.get $i
          i32.eqz
          br_if 1
          ${byteOf("t", "local.get $i")}
          i32.const 192
          i32.and
          i32.const 128
          i32.eq
          br_if 0
        end
      end
      local.get $i`,
  },
  // The number of characters, counted once.
  "text.length": {
    params: [["t", "text"]], result: "int", locals: [["i", "i32"], ["k", "i32"], ...opened("t")], uses: [],
    body: `local.get $t
      struct.get $text 3
      local.tee $k
      i32.const 0
      i32.lt_s
      if void
        ${openText("t")}
        i32.const 0
        local.set $k
        ${countChars("t", "i32.const 0", "local.get $tn", "i", "k")}
        local.get $t
        local.get $k
        struct.set $text 3
      end
      local.get $k
      i64.extend_i32_u`,
  },
  // Where character k starts, in bytes from the text's start; its size
  // if there are fewer. Every character a byte, it is k.
  "text.offset": {
    params: [["t", "text"], ["k", "i32"]], result: "i32", locals: [["i", "i32"], ["c", "i32"], ["n", "i32"], ...opened("t")], uses: [],
    body: `${openText("t")}
      local.get $t
      struct.get $text 3
      local.tee $n
      local.get $tn
      i32.eq
      if void
        local.get $k
        local.get $tn
        local.get $k
        local.get $tn
        i32.lt_u
        select
        return
      end
      local.get $k
      local.get $t
      struct.get $text 5
      i32.const 1
      i32.shr_u
      i32.gt_u
      if void
        local.get $t
        struct.get $text 5
        local.set $c
        local.get $t
        struct.get $text 6
        local.set $i
      end
      local.get $n
      i32.const 0
      i32.ge_s
      if void
        local.get $k
        local.get $n
        i32.ge_u
        if void
          local.get $tn
          return
        end
        local.get $n
        local.get $k
        i32.sub
        local.get $k
        local.get $c
        i32.sub
        local.get $c
        local.get $k
        i32.sub
        local.get $k
        local.get $c
        i32.gt_u
        select
        i32.lt_u
        if void
          local.get $n
          local.set $c
          local.get $tn
          local.set $i
        end
      end
      block void
      loop void
        local.get $c
        local.get $k
        i32.le_u
        br_if 1
        loop void
          local.get $i
          i32.const 1
          i32.sub
          local.set $i
          ${byteOf("t", "local.get $i")}
          i32.const 192
          i32.and
          i32.const 128
          i32.eq
          br_if 0
        end
        local.get $c
        i32.const 1
        i32.sub
        local.set $c
        br 0
      end
      end
      block void
      loop void
        local.get $c
        local.get $k
        i32.ge_u
        local.get $i
        local.get $tn
        i32.ge_u
        i32.or
        br_if 1
        block void
        loop void
          local.get $i
          i32.const 1
          i32.add
          local.tee $i
          local.get $tn
          i32.ge_u
          br_if 1
          ${byteOf("t", "local.get $i")}
          i32.const 192
          i32.and
          i32.const 128
          i32.eq
          br_if 0
        end
        end
        local.get $c
        i32.const 1
        i32.add
        local.set $c
        br 0
      end
      end
      local.get $c
      local.get $k
      i32.eq
      if void
        local.get $t
        local.get $c
        struct.set $text 5
        local.get $t
        local.get $i
        struct.set $text 6
      end
      local.get $i`,
  },
  // The characters from \`from\` up to, not including, \`to\`, clamped
  // (text.ts slice). Known in characters, the end past the last one is
  // found without walking the text.
  "text.slice": {
    params: [["t", "text"], ["from", "int"], ["to", "int"]], result: "text", locals: [["a", "i32"], ["b", "i32"], ["k", "i32"], ["n", "i32"], ["i", "i32"], ["j", "i32"]], uses: ["text.clamp", "text.offset", "text.part"],
    body: `local.get $t
      struct.get $text 2
      local.set $n
      local.get $t
      struct.get $text 3
      local.set $k
      local.get $from
      local.get $n
      call $text.clamp
      local.set $a
      local.get $to
      local.get $n
      call $text.clamp
      local.set $b
      local.get $b
      local.get $a
      i32.le_u
      if text
        i32.const 0
        array.new_default $bytes
        i32.const 0
        i32.const 0
        i32.const 0
        ref.null $text
        i32.const 0
        i32.const 0
        struct.new $text
      else
        local.get $t
        local.get $a
        call $text.offset
        local.set $i
        local.get $k
        i32.const 0
        i32.ge_s
        local.get $b
        local.get $k
        i32.ge_u
        i32.and
        if i32
          local.get $n
        else
          local.get $t
          local.get $b
          call $text.offset
        end
        local.set $j
        local.get $i
        i32.eqz
        local.get $j
        local.get $n
        i32.eq
        i32.and
        if text
          local.get $t
        else
          local.get $t
          local.get $i
          local.get $j
          local.get $j
          local.get $n
          i32.lt_u
          if i32
            local.get $b
            local.get $a
            i32.sub
          else
            local.get $k
            local.get $a
            i32.sub
            i32.const -1
            local.get $k
            i32.const 0
            i32.ge_s
            select
          end
          call $text.part
        end
      end`,
  },
  // a ++ b: either, when the other is empty, as it is. A long one goes
  // in an array with as much room again on the shorter side's end, and
  // its fill (the text's field 4: a $text whose fields 1 and 2 are where
  // the array's used bytes start and end) lets a later a ++ b write into
  // that room instead of copying: b after a when a ends where the used
  // bytes end, a before b when b starts where they start. No text sees
  // the bytes outside them, so each text's bytes stay as they were, and
  // building a text a piece at a time copies each byte a few times, not
  // once for every piece after it.
  "text.concat": {
    params: [["a", "text"], ["b", "text"]], result: "text", locals: [["r", "raw"], ["n", "i32"], ["k", "i32"], ["f", "text"], ["c", "i32"], ["s", "i32"], ...opened("a"), ...opened("b")], uses: [],
    body: `${openText("a")}
      ${openText("b")}
      local.get $an
      i32.eqz
      if void
        local.get $b
        return
      end
      local.get $bn
      i32.eqz
      if void
        local.get $a
        return
      end
      local.get $an
      local.get $bn
      i32.add
      local.set $n
      local.get $a
      struct.get $text 3
      local.get $b
      struct.get $text 3
      i32.add
      i32.const -1
      local.get $a
      struct.get $text 3
      local.get $b
      struct.get $text 3
      i32.or
      i32.const 0
      i32.ge_s
      select
      local.set $k
      local.get $n
      i32.const ${VIEW}
      i32.lt_u
      if void
        local.get $n
        array.new_default $bytes
        local.tee $r
        i32.const 0
        local.get $ab
        local.get $ao
        local.get $an
        array.copy $bytes $bytes
        local.get $r
        local.get $an
        local.get $bb
        local.get $bo
        local.get $bn
        array.copy $bytes $bytes
        local.get $r
        i32.const 0
        local.get $n
        local.get $k
        ref.null $text
        i32.const 0
        i32.const 0
        struct.new $text
        return
      end
      local.get $a
      struct.get $text 4
      local.tee $f
      ref.is_null
      i32.eqz
      if void
        local.get $ao
        local.get $an
        i32.add
        local.get $f
        struct.get $text 2
        i32.eq
        local.get $bn
        local.get $ab
        array.len
        local.get $f
        struct.get $text 2
        i32.sub
        i32.le_u
        i32.and
        if void
          local.get $ab
          local.get $f
          struct.get $text 2
          local.get $bb
          local.get $bo
          local.get $bn
          array.copy $bytes $bytes
          local.get $f
          local.get $f
          struct.get $text 2
          local.get $bn
          i32.add
          struct.set $text 2
          local.get $ab
          local.get $ao
          local.get $n
          local.get $k
          local.get $f
          i32.const 0
          i32.const 0
          struct.new $text
          return
        end
      end
      local.get $b
      struct.get $text 4
      local.tee $f
      ref.is_null
      i32.eqz
      if void
        local.get $bo
        local.get $f
        struct.get $text 1
        i32.eq
        local.get $an
        local.get $bo
        i32.le_u
        i32.and
        if void
          local.get $bb
          local.get $bo
          local.get $an
          i32.sub
          local.tee $s
          local.get $ab
          local.get $ao
          local.get $an
          array.copy $bytes $bytes
          local.get $f
          local.get $s
          struct.set $text 1
          local.get $bb
          local.get $s
          local.get $n
          local.get $k
          local.get $f
          i32.const 0
          i32.const 0
          struct.new $text
          return
        end
      end
      local.get $n
      local.get $n
      i32.add
      local.tee $c
      array.new_default $bytes
      local.set $r
      local.get $c
      local.get $n
      i32.sub
      i32.const 0
      local.get $an
      local.get $bn
      i32.lt_u
      select
      local.set $s
      local.get $r
      local.get $s
      local.get $ab
      local.get $ao
      local.get $an
      array.copy $bytes $bytes
      local.get $r
      local.get $s
      local.get $an
      i32.add
      local.get $bb
      local.get $bo
      local.get $bn
      array.copy $bytes $bytes
      local.get $r
      local.get $s
      local.get $n
      local.get $k
      local.get $r
      local.get $s
      local.get $s
      local.get $n
      i32.add
      i32.const -1
      ref.null $text
      i32.const 0
      i32.const 0
      struct.new $text
      i32.const 0
      i32.const 0
      struct.new $text`,
  },
  // Bytes a up to b.
  "text.bytes": { params: [["t", "text"], ["a", "i32"], ["b", "i32"]], result: "text", locals: [], uses: ["text.part"], body: "local.get $t\nlocal.get $a\nlocal.get $b\ni32.const -1\ncall $text.part" },
  // The same bytes.
  // Whether the characters from up to, not including, to are p
  // (text-pieces.ts), read where they lie.
  "text.pieceIs": {
    params: [["t", "text"], ["first", "int"], ["past", "int"], ["p", "text"]], result: "i32", locals: [["a", "i32"], ["z", "i32"], ["i", "i32"], ["j", "i32"], ...opened("t"), ...opened("p")], uses: ["text.clamp", "text.offset"],
    body: `${openText("t")}
      ${openText("p")}
      local.get $first
      local.get $tn
      call $text.clamp
      local.set $a
      local.get $past
      local.get $tn
      call $text.clamp
      local.tee $z
      local.get $a
      i32.gt_u
      if void
        local.get $t
        local.get $a
        call $text.offset
        local.set $i
        local.get $t
        local.get $z
        call $text.offset
        local.set $j
      end
      local.get $j
      local.get $i
      i32.sub
      local.get $pn
      i32.ne
      if void
        i32.const 0
        return
      end
      i32.const 0
      local.set $z
      block void
      loop void
        local.get $z
        local.get $pn
        i32.ge_u
        br_if 1
        ${byteOf("t", "local.get $i\nlocal.get $z\ni32.add")}
        ${byteOf("p", "local.get $z")}
        i32.ne
        if void
          i32.const 0
          return
        end
        local.get $z
        i32.const 1
        i32.add
        local.set $z
        br 0
      end
      end
      i32.const 1`,
  },
  "text.equal": {
    params: [["a", "text"], ["b", "text"]], result: "i32", locals: [["i", "i32"], ...opened("a"), ...opened("b")], uses: [],
    body: `${openText("a")}
      ${openText("b")}
      local.get $an
      local.get $bn
      i32.ne
      if void
        i32.const 0
        return
      end
      block void
      loop void
        local.get $i
        local.get $an
        i32.ge_u
        br_if 1
        ${byteOf("a", "local.get $i")}
        ${byteOf("b", "local.get $i")}
        i32.ne
        if void
          i32.const 0
          return
        end
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br 0
      end
      end
      i32.const 1`,
  },
  // Code-point order, which is UTF-8's byte order.
  "text.less": {
    params: [["a", "text"], ["b", "text"]], result: "i32", locals: [["i", "i32"], ["x", "i32"], ["y", "i32"], ...opened("a"), ...opened("b")], uses: [],
    body: `${openText("a")}
      ${openText("b")}
      block void
      loop void
        local.get $i
        local.get $an
        i32.ge_u
        if void
          local.get $i
          local.get $bn
          i32.lt_u
          return
        end
        local.get $i
        local.get $bn
        i32.ge_u
        if void
          i32.const 0
          return
        end
        ${byteOf("a", "local.get $i")}
        local.set $x
        ${byteOf("b", "local.get $i")}
        local.set $y
        local.get $x
        local.get $y
        i32.ne
        if void
          local.get $x
          local.get $y
          i32.lt_u
          return
        end
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br 0
      end
      end
      unreachable`,
  },
  // The first character position where p starts (no answer when nowhere).
  "text.find": {
    params: [["t", "text"], ["p", "text"]], result: "int", locals: [["i", "i32"], ["j", "i32"], ["last", "i32"], ["k", "i32"], ...opened("t"), ...opened("p")], uses: [], partial: true,
    body: `${openText("t")}
      ${openText("p")}
      local.get $tn
      local.get $pn
      i32.sub
      local.set $last
      block void ;; found at i
      loop void
        local.get $i
        local.get $last
        i32.gt_s
        if void
          i64.const 0
          i32.const 1
          return
        end
        i32.const 0
        local.set $j
        block void ;; not at i
        loop void
          local.get $j
          local.get $pn
          i32.ge_u
          br_if 3
          ${byteOf("t", "local.get $i\nlocal.get $j\ni32.add")}
          ${byteOf("p", "local.get $j")}
          i32.ne
          br_if 1
          local.get $j
          i32.const 1
          i32.add
          local.set $j
          br 0
        end
        end
        local.get $i
        i32.const 1
        i32.add
        local.set $i
        br 0
      end
      end
      ${countChars("t", "i32.const 0", "local.get $i", "j", "k")}
      local.get $k
      i64.extend_i32_u
      i32.const 0`,
  },
  // A one-character text's code point: more than 4 bytes is none (and
  // isn't copied to find that out).
  "text.code": {
    params: [["t", "text"]], result: "int", locals: [], uses: ["text.code.i64.raw", "text.raw"], partial: true,
    body: `local.get $t
      struct.get $text 2
      i32.const 4
      i32.gt_u
      if void
        i64.const 0
        i32.const 1
        return
      end
      local.get $t
      call $text.raw
      call $text.code.i64.raw`,
  },
  // A number read from a text reads only digits, signs (and for a
  // Number, points and e's): a text with any other byte is no number
  // without being copied whole first (the rest of a long text tried as
  // one number, as reading backwards does at each step), and stands in
  // as " ", which each reader refuses.
  "text.numeric": {
    params: [["t", "text"], ["e", "i32"]], result: "raw", locals: [["i", "i32"], ["c", "i32"], ...opened("t")], uses: ["text.raw"],
    body: `${openText("t")}
      block void
        loop void
          local.get $i
          local.get $tn
          i32.ge_u
          br_if 1
          ${byteOf("t", "local.get $i")}
          local.tee $c
          i32.const 48
          i32.sub
          i32.const 10
          i32.lt_u
          local.get $c
          i32.const 45
          i32.eq
          i32.or
          local.get $e
          local.get $c
          i32.const 43
          i32.eq
          local.get $c
          i32.const 46
          i32.eq
          i32.or
          local.get $c
          i32.const 32
          i32.or
          i32.const 101
          i32.eq
          i32.or
          i32.and
          i32.or
          i32.eqz
          if void
            i32.const 32
            array.new_fixed $bytes 1
            return
          end
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          br 0
        end
      end
      local.get $t
      call $text.raw`,
  },
  "int.read": {
    params: [["t", "text"]], result: R["int.read"].result, locals: [], uses: ["text.numeric", "int.read.raw"], partial: true, native: R["int.read"].native,
    body: "local.get $t\ni32.const 0\ncall $text.numeric\ncall $int.read.raw",
  },
  "int64.read": {
    params: [["t", "text"]], result: R["int64.read"].result, locals: [], uses: ["text.numeric", "int64.read.raw"], partial: true, native: R["int64.read"].native,
    body: "local.get $t\ni32.const 0\ncall $text.numeric\ncall $int64.read.raw",
  },
  "text.readNumber": {
    params: [["t", "text"]], result: R["text.readNumber"].result, locals: [], uses: ["text.numeric", "text.readNumber.raw"], partial: true, native: R["text.readNumber"].native,
    body: "local.get $t\ni32.const 1\ncall $text.numeric\ncall $text.readNumber.raw",
  },
};

const hasInt = (f: Omit<RtFn, "name">) => !f.native && [...f.params.map(([, t]) => t), f.result].includes("int");
const raw = (n: string) => { const f = R[n] ?? WASI[n] ?? MATH[n]; return f && hasInt(f) ? `${n}.i64` : n; };
// std's Table's functions (C63h): only their shapes, for the lowering and
// C, whose copies per table type c.ts writes (`tableC`); WebAssembly has
// no table yet.
const TABLES: Record<string, Omit<RtFn, "name" | "body" | "locals" | "uses">> = {
  empty: { params: [], result: "table" },
  put: { params: [["t", "table"], ["k", "key"], ["v", "value"]], result: "table" },
  remove: { params: [["t", "table"], ["k", "key"]], result: "table" },
  putOwned: { params: [["t", "table"], ["k", "key"], ["v", "value"]], result: "table" },
  removeOwned: { params: [["t", "table"], ["k", "key"]], result: "table" },
  has: { params: [["t", "table"], ["k", "key"]], result: "i32" },
  size: { params: [["t", "table"]], result: "int" },
  at: { params: [["t", "table"], ["k", "key"]], result: "value", partial: true },
  entries: { params: [["t", "table"]], result: "list" },
  keys: { params: [["t", "table"]], result: "array" },
};
// A stop's reason to standard error and exit 1 (L125c2), followed by the
// definition it is in when its site has a name (C143b): `sites` are the
// lowering's stop sites, so wasm.ts writes this function for each module.
export function wasiStop(sites: { name?: string }[]): Omit<RtFn, "name"> {
  const named = sites.map((x, j) => [x.name, j] as const).filter((x): x is readonly [string, number] => !!x[0]);
  return {
    params: [["i", "f64"]], result: "f64", locals: [["s", "f64"], ["t", "raw"]], uses: ["wasi.line.raw", "wasi_proc_exit", ...(named.length ? ["text.concat.raw"] : [])],
    body: `
      local.get $i
      f64.const ${SITES}
      f64.div
      f64.floor
      local.tee $s
      f64.const ${SITES}
      f64.mul
      local.get $i
      f64.sub
      f64.neg
      local.set $i
      ${lit(STOPS[0])}
      local.set $t
      ${STOPS.map((why, i) => `local.get $i\n      f64.const ${i}\n      f64.eq\n      if void\n        ${lit(why)}\n        local.set $t\n      end`).join("\n      ")}
      ${named.map(([name, j]) => `local.get $s\n      f64.const ${j + 1}\n      f64.eq\n      if void\n        local.get $t\n        ${lit(` (in ${name})`)}\n        call $text.concat.raw\n        local.set $t\n      end`).join("\n      ")}
      i32.const 2
      local.get $t
      call $wasi.line.raw
      i32.const 1
      call $wasi_proc_exit
      unreachable`,
  };
}

export const runtime = (name: string): RtFn => {
  // A program's own handlers (L213c8): only their shapes here; wasm.ts
  // writes each (`stackRt`), knowing its cases and its effect's number.
  if (/^(hpush|hpop|handler|hnear|hhas|htake|hrest|hgive|hdepth|hcut|hdown|hdrop|hlift|hland|hoff|hon|hfrom|hat|hcatch|hcaught|hcatches|hclear):/.test(name)) return { name, params: [], result: "i32", locals: [], uses: [], body: "unreachable", native: true };
  const tb = /^table\.(\w+)\.t\d+(?:\.e\d+)?(?:\.a(\d+))?$/.exec(name);
  if (tb) {
    if (!TABLES[tb[1]]) throw new Error(`no runtime function ${name}`);
    return { ...TABLES[tb[1]], name, locals: [], uses: [], body: "unreachable", ...(tb[2] !== undefined ? { array: Number(tb[2]) } : {}) };
  }
  // A loop's Ints untagged (C207e, C207i; untagged-ints.ts). On C c.ts
  // prints them; on WebAssembly a loop's values (C207k) call these, which
  // V8 inlines. A $big holds any i64, so an Int is "small" here unless it's
  // a $huge; a value stepped past an i64 gives i64's least, which wasm.ts
  // takes as the round to start again as written. (Counts, i64.add and
  // i64.sub, aren't untagged on WebAssembly.)
  const i64 = /^i64\.(eq|less|add|sub|addv|subv|mulv|and|shr|toNumber|box|unbox|small|start|stride|lit|range|rangeSplit|muladdv|mod|walkIn|walkLen|sum|diff|whole)$/.exec(name);
  if (i64) {
    const op = i64[1];
    // An array walk in range (C336, checked-once.ts; C336b here): n ≤ 0,
    // or its first index p and last p + s·(n − 1) in the array. An array
    // holds under 2³¹ items, so with p in it, s and n − 1 under 2³¹ the
    // last fits an i64; past that it isn't taken.
    if (op === "walkIn") return { name, params: [["a", "array"], ["p", "i64"], ["s", "i64"], ["n", "i64"]], result: "i32", locals: [], uses: [], native: true, body: "unreachable" };
    if (op === "walkLen") return {
      name, params: [["m", "i64"], ["p", "i64"], ["s", "i64"], ["n", "i64"]], result: "i32", locals: [["l", "i64"]], uses: [], native: true,
      body: `local.get $n
i64.const 0
i64.le_s
if void
i32.const 1
return
end
local.get $p
local.get $m
i64.ge_u
local.get $n
i64.const 2147483648
i64.gt_s
i32.or
local.get $s
i64.const 2147483648
i64.add
i64.const 4294967296
i64.ge_u
i32.or
if void
i32.const 0
return
end
local.get $p
local.get $s
local.get $n
i64.const 1
i64.sub
i64.mul
i64.add
local.tee $l
local.get $m
i64.lt_u`,
    };
    // A range's items as one int64 (C207p; C207u on WebAssembly, which
    // splits no choice): its end in the 31 bits above the next item's,
    // and a range whose list wouldn't fit in memory a trap.
    if (op === "range") return {
      name, params: [["x", "f64"]], result: "i64", locals: [["m", "f64"]], uses: [], native: true,
      body: "local.get $x\nlocal.get $x\nf64.ne\nlocal.get $x\nf64.const 0\nf64.le\ni32.or\nif i64\ni64.const 0\nelse\nlocal.get $x\nf64.floor\nlocal.tee $m\nf64.const 2147483647\nf64.gt\nif void\nunreachable\nend\nlocal.get $m\ni64.trunc_f64_s\ni64.const 31\ni64.shl\nend",
    };
    if (op === "rangeSplit") return { name, params: [["x", "f64"]], result: "i64", locals: [], uses: [], native: true, body: "unreachable" };
    // k·x + c tested once (C207q): wasm.ts writes it inline, x a local.
    if (op === "muladdv") return {
      name, params: [["x", "i64"], ["k", "i64"], ["c", "i64"]], result: "i64", locals: [], uses: [], native: true,
      body: "local.get $x\ni64.const 9223372036854775807\nlocal.get $c\ni64.sub\nlocal.get $k\ni64.div_s\ni64.gt_s\nlocal.get $x\ni64.const -9223372036854775808\nlocal.get $c\ni64.sub\nlocal.get $k\ni64.div_s\ni64.lt_s\ni32.or\nif i64\ni64.const -9223372036854775808\nelse\nlocal.get $x\nlocal.get $k\ni64.mul\nlocal.get $c\ni64.add\nend",
    };
    const two: [string, VT][] = [["a", "i64"], ["b", "i64"]];
    const plain: Record<string, [string, VT]> = { eq: ["i64.eq", "i32"], less: ["i64.lt_s", "i32"], and: ["i64.and", "i64"], shr: ["i64.shr_s", "i64"] };
    // A remainder by a positive literal (round 13 P4): floored, as Ints' is.
    if (op === "mod") return { name, params: two, result: "i64", locals: [["r", "i64"]], uses: [], native: true, body: "local.get $a\nlocal.get $b\ni64.rem_s\nlocal.set $r\nlocal.get $r\nlocal.get $b\ni64.add\nlocal.get $r\nlocal.get $r\ni64.const 0\ni64.lt_s\nselect" };
    // C's alone (positions.ts, I3019): a position as an int64, or an Int.
    if (op === "sum" || op === "diff") return { name, params: two, result: "i64", locals: [], uses: [], native: true, body: "unreachable" };
    if (op === "whole") return { name, params: [["a", "i64"]], result: "int", locals: [], uses: [], native: true, body: "unreachable" };
    if (plain[op]) return { name, params: two, result: plain[op][1], locals: [], uses: [], native: true, body: `local.get $a\nlocal.get $b\n${plain[op][0]}` };
    // A count stepped (C207e; C211b on WebAssembly): past 2^62 it stops,
    // as on C, where that many steps never finish in practice.
    if (op === "add" || op === "sub") return {
      name, params: two, result: "i64", locals: [["r", "i64"]], uses: [], native: true,
      body: `local.get $a\nlocal.get $b\ni64.${op}\nlocal.tee $r\ni64.const 4611686018427387904\ni64.add\ni64.const 0\ni64.lt_s\nif void\nunreachable\nend\nlocal.get $r`,
    };
    if (op === "toNumber") return { name, params: [["a", "i64"]], result: "f64", locals: [], uses: [], native: true, body: "local.get $a\nf64.convert_i64_s" };
    if (op === "box") return { name, params: [["a", "i64"]], result: "int", locals: [], uses: ["int.of"], native: true, body: "local.get $a\ncall $int.of" };
    if (op === "unbox") return { name, params: [["x", "int"]], result: "i64", locals: [], uses: ["int.small"], native: true, body: "local.get $x\ncall $int.small" };
    // One to count from, or by (untagged-ints.ts): within 2^61, or 2^31.
    if (op === "start" || op === "stride") {
      const m = op === "start" ? 1n << 61n : 1n << 31n;
      return { name, params: [["x", "int"]], result: "i32", locals: [], uses: ["int.small"], native: true, body: `local.get $x\nref.test $huge\nif i32\ni32.const 0\nelse\nlocal.get $x\ncall $int.small\ni64.const ${m}\ni64.add\ni64.const ${2n * m}\ni64.lt_u\nend` };
    }
    if (op === "small") return { name, params: [["x", "int"]], result: "i32", locals: [], uses: [], native: true, body: "local.get $x\nref.test $huge\ni32.eqz" };
    // a ± b past an i64: the answer's sign is neither's (as int.add).
    if (op === "addv" || op === "subv") return {
      name, params: two, result: "i64", locals: [["r", "i64"]], uses: [], native: true,
      body: `local.get $a\nlocal.get $b\ni64.${op === "addv" ? "add" : "sub"}\nlocal.set $r\nlocal.get $a\nlocal.get $r\ni64.xor\n${op === "addv" ? "local.get $b\nlocal.get $r\ni64.xor" : "local.get $a\nlocal.get $b\ni64.xor"}\ni64.and\ni64.const 0\ni64.lt_s\nif i64\ni64.const -9223372036854775808\nelse\nlocal.get $r\nend`,
    };
    // a · b: exact when both fit 32 bits; otherwise the round as written.
    if (op === "mulv") return {
      name, params: two, result: "i64", locals: [], uses: [], native: true,
      body: "local.get $a\ni64.const 2147483648\ni64.add\ni64.const 4294967296\ni64.lt_u\nlocal.get $b\ni64.const 2147483648\ni64.add\ni64.const 4294967296\ni64.lt_u\ni32.and\nif i64\nlocal.get $a\nlocal.get $b\ni64.mul\nelse\ni64.const -9223372036854775808\nend",
    };
    return { name, params: [], result: ({ toNumber: "f64", box: "int" } as Record<string, VT>)[op] ?? "i64", locals: [], uses: [], body: "unreachable", native: true };
  }
  // An array function's copy for one item type (C66): the template, told which.
  const at = /^(array\.\w+)\.a(\d+)(\.i64)?$/.exec(name);
  // columns.ts's ops (C60 w2): only their shapes here; wasm.ts writes
  // each, knowing the item's fields. None is partial.
  if (at && /^array\.c(new|length|in|get\d+|set[\d_]+)$/.test(at[1])) return { name, params: [], result: "void", locals: [], uses: [], body: "unreachable", array: Number(at[2]), native: true };
  // Arrays made with no list between (written-arrays.ts), as C prints them
  // (I2017): their type alone.
  if (at && /^array\.(ofItems|concat)$/.test(at[1])) return { name, params: [], result: "array", locals: [], uses: [], body: "unreachable", array: Number(at[2]), native: true };
  const of = at && /^array\.of(\d+)$/.exec(at[1]);
  if (at && (of || SHADER_ARRAYS[at[1]])) return { ...(of ? shaderOf(Number(of[1])) : SHADER_ARRAYS[at[1]]), name, array: Number(at[2]) };
  if (at) {
    const f = { ...ARRAYS[at[1]], array: Number(at[2]) };
    if (!ARRAYS[at[1]]) throw new Error(`no runtime function ${name}`);
    if (at[3] || !hasInt(f)) {
      const i64 = (t: VT): VT => (at[3] && t === "int" ? "i64" : t);
      return { ...f, name, params: f.params.map(([n, t]) => [n, i64(t)]), result: i64(f.result) };
    }
    return {
      name, params: f.params, result: f.result, locals: f.partial ? [["st", "i32"]] : [], uses: [`${name}.i64`, "int.clamped", "int.of"], array: f.array, partial: f.partial,
      body: [
        ...f.params.flatMap(([n, t]) => [`local.get $${n}`, ...(t === "int" ? ["call $int.clamped"] : [])]),
        `call $${name}.i64`,
        ...(f.partial ? ["local.set $st"] : []),
        ...(f.result === "int" ? ["call $int.of"] : []),
        ...(f.partial ? ["local.get $st"] : []),
      ].join("\n"),
    };
  }
  // Texts (I222): a function on plain arrays as R has it (`.raw`), one
  // written on views (V) as it is, and any other with a Text through a
  // wrapper.
  if (name.endsWith(".raw") && !V[name]) return rawForm(plain(name.slice(0, -4), false), name);
  const f = plain(name, true);
  if (V[name.endsWith(".i64") ? name.slice(0, -4) : name]) return f;
  // One whose inputs and answer have no Text, making or reading texts
  // inside (a WASI line read, a list of a folder's names): on arrays too.
  if (!hasText(f)) return f.locals.some(([, t]) => t === "text") || /\$bytes|call \$(text|wasi)\./.test(f.body) ? rawForm(f, name) : f;
  return {
    name, params: f.params, result: f.result, locals: f.partial ? [["st", "i32"]] : [], uses: [`${name}.raw`, "text.raw", "text.of"], list: f.list, partial: f.partial, native: true,
    body: [
      ...f.params.flatMap(([n, t]) => [`local.get $${n}`, ...(t === "text" ? ["call $text.raw"] : [])]),
      `call $${name}.raw`,
      ...(f.partial ? ["local.set $st"] : []),
      ...(f.result === "text" ? ["call $text.of"] : []),
      ...(f.partial ? ["local.get $st"] : []),
    ].join("\n"),
  };
};
const hasText = (f: Omit<RtFn, "name">) => [...f.params.map(([, t]) => t), f.result].includes("text");
// A function as R, WASI or MATH has it (view: or V), with its Ints as
// i64s (`.i64`) or through a wrapper.
function plain(name: string, view: boolean): RtFn {
  const base = name.endsWith(".i64") ? name.slice(0, -4) : name;
  const f = (view ? V[base] : undefined) ?? R[base] ?? WASI[base] ?? MATH[base];
  if (!f || (base !== name && !hasInt(f))) throw new Error(`no runtime function ${name}`);
  const body = f.body.replace(/call \$([\w.]+)/g, (_, n: string) => `call $${raw(n)}`), uses = f.uses.map(raw);
  if (base !== name) {
    const i64 = (t: VT): VT => (t === "int" ? "i64" : t);
    return { ...f, name, params: f.params.map(([n, t]) => [n, i64(t)]), result: i64(f.result), body, uses };
  }
  if (!hasInt(f)) return { ...f, name, body, uses };
  return {
    name, params: f.params, result: f.result, locals: f.partial ? [["st", "i32"]] : [], uses: [`${name}.i64`, "int.clamped", "int.of"], list: f.list, partial: f.partial,
    body: [
      ...f.params.flatMap(([n, t]) => [`local.get $${n}`, ...(t === "int" ? ["call $int.clamped"] : [])]),
      `call $${name}.i64`,
      ...(f.partial ? ["local.set $st"] : []),
      ...(f.result === "int" ? ["call $int.of"] : []),
      ...(f.partial ? ["local.get $st"] : []),
    ].join("\n"),
  };
}
// A function as R writes it, on plain arrays: each text a raw, each call
// of a function with a Text that function's `.raw`; where a text goes
// into or comes out of a List Text, an Optional Text or the reason, a
// text made of the array or the array of the text.
const textFn = (n: string) => { if (n.startsWith("wasi_") || n === "text.of" || n === "text.raw") return false; try { return hasText(plain(n, false)); } catch { return false; } };
function rawForm(f: RtFn, name: string): RtFn {
  const r = (t: VT): VT => (t === "text" ? "raw" : t);
  const texts = !f.list;
  const lines = f.body.split("\n").flatMap((l) => {
    const m = /^(\s*)(\S+)\s*(.*)$/.exec(l);
    if (!m) return [l];
    const [, d, op, arg] = m;
    if (op === "call" && textFn(arg.slice(1))) return [`${d}call ${arg}.raw`];
    if ((op === "if" || op === "block" || op === "loop") && arg === "text") return [`${d}${op} raw`];
    if (op === "global.set" && arg === "$reason") return [`${d}call $text.of`, l];
    if (op === "global.get" && arg === "$reason") return [l, `${d}call $text.raw`];
    if (texts && op === "call" && arg === "$TextOption.some") return [`${d}call $text.of`, l];
    if (texts && ((op === "call" && arg === "$TextList.cons") || (op === "struct.new" && arg === "$list.cons"))) return [`${d}local.set $__tail`, `${d}call $text.of`, `${d}local.get $__tail`, l];
    if (texts && op === "struct.get" && arg === "$list.cons 1") return [l, `${d}call $text.raw`];
    return [l];
  });
  const body = lines.join("\n");
  const calls = [...body.matchAll(/call \$([\w.]+)/g)].map((x) => x[1]);
  return {
    ...f, name, params: f.params.map(([n, t]): [string, VT] => [n, r(t)]), result: r(f.result),
    locals: [...f.locals.map(([n, t]): [string, VT] => [n, r(t)]), ...(body.includes("$__tail") ? [["__tail", "list"] as [string, VT]] : [])],
    body, uses: [...new Set([...f.uses.map((n) => (textFn(n) ? `${n}.raw` : n)), ...calls.filter((n) => n === "text.of" || n === "text.raw")])],
  };
}
export const RUNTIME = Object.keys(R);
// Whether WASI's runtime answers this operation of the world (wasm.ts).
export const hasRuntime = (name: string): boolean => name in WASI;

// ---- the world over WASI (docs/design/targets/WASM.md, W3b-2)
//
// For a module run as a WASI command (wasmtime, node:wasi): the world's
// operations written over wasi_snapshot_preview1, as wasm.ts's "world"
// imports are over JavaScript. They give and fail the same way: an
// operation that fails sets the module's `reason` global, worded as Node's
// world (ters/src/lang/world.ts) words it, and gives status 2.
// WASI hands bytes over through linear memory: 0 to 127 is for its small
// results, and 128 on the buffer, grown to fit. Paths are relative to the
// first folder the host gives the program (fd 3), WASI's sandbox.

// The imports used, by WASI's names, with their types.
export const WASI_IMPORTS: Record<string, { params: ("i32" | "i64")[]; result: "i32" | null }> = {
  fd_write: { params: ["i32", "i32", "i32", "i32"], result: "i32" },
  fd_read: { params: ["i32", "i32", "i32", "i32"], result: "i32" },
  fd_close: { params: ["i32"], result: "i32" },
  fd_readdir: { params: ["i32", "i32", "i32", "i64", "i32"], result: "i32" },
  path_open: { params: ["i32", "i32", "i32", "i32", "i32", "i64", "i64", "i32", "i32"], result: "i32" },
  path_filestat_get: { params: ["i32", "i32", "i32", "i32", "i32"], result: "i32" },
  args_sizes_get: { params: ["i32", "i32"], result: "i32" },
  args_get: { params: ["i32", "i32"], result: "i32" },
  environ_sizes_get: { params: ["i32", "i32"], result: "i32" },
  environ_get: { params: ["i32", "i32"], result: "i32" },
  proc_exit: { params: ["i32"], result: null },
  random_get: { params: ["i32", "i32"], result: "i32" },
  clock_time_get: { params: ["i32", "i64", "i32"], result: "i32" },
  poll_oneoff: { params: ["i32", "i32", "i32", "i32"], result: "i32" },
};
// WASI's errors (wasi_snapshot_preview1 errno) and rights.
const E = { ACCES: 2, ISDIR: 31, NOENT: 44, NOTDIR: 54, PERM: 63, NOTCAPABLE: 76 };
const RIGHT = { READ: 0x2, SEEK: 0x4, WRITE: 0x40, READDIR: 0x4000, FILESTAT: 0x200000 };
// Status 2 after a failed open: the result's zero, then the reason.
const failed = (zero: string, path = "local.get $path") => `
  ${zero}
  i32.const 0
  local.get $fd
  i32.sub
  ${path}
  call $wasi.fail
  return`;
// A file opened as a folder or the other way is told apart first, since
// WASI hosts differ in what they say then: Node's world's words.
const open = (oflags: number, rights: number, fdflags: number, zero: string) => `
  local.get $path
  call $wasi.kind
  i32.const ${oflags & 2 ? 1 : 2}
  i32.eq
  if void
    ${zero}
    i32.const ${oflags & 2 ? E.NOTDIR : E.ISDIR}
    local.get $path
    call $wasi.fail
    return
  end
  local.get $path
  i32.const ${oflags}
  i64.const ${rights}
  i32.const ${fdflags}
  call $wasi.open
  local.tee $fd
  i32.const 0
  i32.lt_s
  if void
    ${failed(zero)}
  end`;
const loopTo = (cond: string, body: string) => `
  block void
    loop void
      ${cond}
      br_if 1
      ${body}
      br 0
    end
  end`;

const WASI: Record<string, Omit<RtFn, "name">> = {
  // Memory for n bytes of buffer.
  "wasi.room": {
    params: [["n", "i32"]], result: "void", locals: [["want", "i32"]], uses: [],
    body: `
      local.get $n
      i32.const @buf
      i32.add
      local.tee $want
      memory.size
      i32.const 16
      i32.shl
      i32.gt_u
      if void
        local.get $want
        memory.size
        i32.const 16
        i32.shl
        i32.sub
        i32.const 65535
        i32.add
        i32.const 16
        i32.shr_u
        memory.grow
        drop
      end`,
  },
  // t's bytes into the buffer; how many.
  "wasi.put": {
    params: [["t", "text"]], result: "i32", locals: [["n", "i32"], ["i", "i32"]], uses: ["wasi.room"],
    body: `
      local.get $t
      array.len
      local.tee $n
      call $wasi.room
      ${loopTo("local.get $i\nlocal.get $n\ni32.ge_u", `
      local.get $i
      i32.const @buf
      i32.add
      local.get $t
      local.get $i
      array.get_u $bytes
      i32.store8
      local.get $i
      i32.const 1
      i32.add
      local.set $i`)}
      local.get $n`,
  },
  // The n bytes at p as a text.
  "wasi.take": {
    params: [["p", "i32"], ["n", "i32"]], result: "text", locals: [["r", "text"], ["i", "i32"]], uses: [],
    body: `
      local.get $n
      array.new_default $bytes
      local.set $r
      ${loopTo("local.get $i\nlocal.get $n\ni32.ge_u", `
      local.get $r
      local.get $i
      local.get $p
      local.get $i
      i32.add
      i32.load8_u
      array.set $bytes
      local.get $i
      i32.const 1
      i32.add
      local.set $i`)}
      local.get $r`,
  },
  // All of t to fd; WASI's error, or 0.
  "wasi.write": {
    params: [["fd", "i32"], ["t", "text"]], result: "i32", locals: [["left", "i32"], ["p", "i32"], ["e", "i32"], ["w", "i32"]], uses: ["wasi.put", "wasi_fd_write"],
    body: `
      local.get $t
      call $wasi.put
      local.set $left
      i32.const @buf
      local.set $p
      ${loopTo("local.get $left\ni32.eqz", `
      i32.const 0
      local.get $p
      i32.store
      i32.const 4
      local.get $left
      i32.store
      local.get $fd
      i32.const 0
      i32.const 1
      i32.const 8
      call $wasi_fd_write
      local.tee $e
      if void
        local.get $e
        return
      end
      i32.const 8
      i32.load
      local.set $w
      local.get $p
      local.get $w
      i32.add
      local.set $p
      local.get $left
      local.get $w
      i32.sub
      local.set $left`)}
      i32.const 0`,
  },
  // t and a newline to fd.
  "wasi.line": {
    params: [["fd", "i32"], ["t", "text"]], result: "void", locals: [], uses: ["wasi.write", "text.concat"],
    body: `
      local.get $fd
      local.get $t
      ${lit("\n")}
      call $text.concat
      call $wasi.write
      drop`,
  },
  // The program stops with STOPS[i] (L125c2): its reason to standard
  // error, then exit 1, as an Abort nothing handled does.
  "wasi.stop": wasiStop([]),
  // The fuel, read, and swapped for another (C137c21: the rest of a search
  // run on the budget outside the one it is in).
  "fuel.get": { params: [], result: "f64", locals: [], uses: [], body: "global.get $fuel" },
  "fuel.swap": { params: [["x", "f64"]], result: "f64", locals: [], uses: [], body: "global.get $fuel\nlocal.get $x\nglobal.set $fuel" },
  // A stop with a reason (L51c), as wasi.stop with the program's words.
  "wasi.stopWith": {
    params: [["t", "text"]], result: "f64", locals: [], uses: ["wasi.line", "wasi_proc_exit"],
    body: `
      i32.const 2
      local.get $t
      call $wasi.line
      i32.const 1
      call $wasi_proc_exit
      unreachable`,
  },
  // A seed for Random's generator from the world (C136): four bytes
  // from random_get at address 0.
  "wasi.randomSeed": { params: [], result: "f64", locals: [], uses: ["wasi_random_get"], body: `
      i32.const 0
      i32.const 4
      call $wasi_random_get
      drop
      i32.const 0
      i32.load
      f64.convert_i32_u` },
  // The clock (I226): the realtime clock's nanoseconds at address 0, as
  // whole milliseconds since 1970, as C's lab_world_now and Node's
  // world give it.
  "wasi.now": { params: [], result: "f64", locals: [], uses: ["wasi_clock_time_get"], body: `
      i32.const 0
      i64.const 1000000
      i32.const 0
      call $wasi_clock_time_get
      drop
      i32.const 0
      i64.load
      i64.const 1000000
      i64.div_u
      f64.convert_i64_u` },
  // A wait of so many milliseconds (C44a, as C's lab_world_sleep): one
  // subscription to the monotonic clock, relative, at 0 (48 bytes), its
  // event at 48, the count at 80; none for a wait that isn't after now.
  "wasi.sleep": { params: [["ms", "f64"]], result: "void", locals: [], uses: ["wasi_poll_oneoff"], body: `
      local.get $ms
      f64.const 0
      f64.gt
      if void
        i32.const 0
        i64.const 0
        i64.store
        i32.const 8
        i64.const 0
        i64.store
        i32.const 16
        i32.const 1
        i32.store
        i32.const 24
        local.get $ms
        f64.const 1000000
        f64.mul
        i64.trunc_sat_f64_s
        i64.store
        i32.const 32
        i64.const 0
        i64.store
        i32.const 40
        i64.const 0
        i64.store
        i32.const 0
        i32.const 48
        i32.const 1
        i32.const 80
        call $wasi_poll_oneoff
        drop
      end` },
  // An await of a timer or a ticket at a moment (C44): with no together
  // or race to park in (WebAssembly has no fibers yet, L57), the program
  // sleeps till then, as C's lab__fpark does outside any.
  "fpark": { params: [["at", "f64"]], result: "i32", locals: [], uses: ["wasi.sleep", "wasi.now"], body: `
      local.get $at
      call $wasi.now
      f64.sub
      call $wasi.sleep
      i32.const 0` },
  "wasi.print": { params: [["t", "text"]], result: "void", locals: [], uses: ["wasi.line"], body: "i32.const 1\nlocal.get $t\ncall $wasi.line" },
  "wasi.logLine": { params: [["t", "text"]], result: "void", locals: [], uses: ["wasi.line"], body: "i32.const 2\nlocal.get $t\ncall $wasi.line" },
  "wasi.printError": { params: [["t", "text"]], result: "void", locals: [], uses: ["wasi.line"], body: "i32.const 2\nlocal.get $t\ncall $wasi.line" },
  // Error e on path: its reason, as Node's world gives it, and status 2.
  "wasi.fail": {
    params: [["e", "i32"], ["path", "text"]], result: "i32", locals: [], uses: ["text.concat"],
    body: `
      local.get $e
      i32.const ${E.NOENT}
      i32.eq
      if text
        ${lit("no such file or folder: ")}
        local.get $path
        call $text.concat
      else
        local.get $e
        i32.const ${E.ISDIR}
        i32.eq
        if text
          local.get $path
          ${lit(" is a folder, not a file")}
          call $text.concat
        else
          local.get $e
          i32.const ${E.NOTDIR}
          i32.eq
          if text
            local.get $path
            ${lit(" is not a folder")}
            call $text.concat
          else
            local.get $e
            i32.const ${E.ACCES}
            i32.eq
            local.get $e
            i32.const ${E.PERM}
            i32.eq
            i32.or
            local.get $e
            i32.const ${E.NOTCAPABLE}
            i32.eq
            i32.or
            if text
              ${lit("not allowed to use ")}
              local.get $path
              call $text.concat
            else
              ${lit("could not use ")}
              local.get $path
              call $text.concat
            end
          end
        end
      end
      global.set $reason
      i32.const 2`,
  },
  // A formula kept (C300, I407): it holds while no cell was written since
  // it last ran (at), by the count of writes ($epoch, wasm.ts); so a read
  // of formulas reading formulas runs each once, though a write to any
  // cell runs them all again (C notes the cells each one read).
  "formula.new": { params: [], result: "i32", locals: [], uses: [], body: "i32.const 0" },
  "formula.fresh": { params: [["id", "i32"], ["at", "f64"]], result: "i32", locals: [], uses: [], body: "local.get $at\nglobal.get $epoch\nf64.eq" },
  "formula.begin": { params: [["id", "i32"]], result: "f64", locals: [], uses: [], body: "global.get $epoch" },
  "formula.end": { params: [["id", "i32"]], result: "i32", locals: [], uses: [], body: "i32.const 0" },
  "wasi.reason": { params: [], result: "text", locals: [], uses: [], body: "global.get $reason" },
  // What's at path: 0 nothing, 1 a file (or anything but a folder), 2 a folder.
  "wasi.kind": {
    params: [["path", "text"]], result: "i32", locals: [["n", "i32"]], uses: ["wasi.put", "wasi_path_filestat_get"],
    body: `
      local.get $path
      call $wasi.put
      local.set $n
      i32.const 3
      i32.const 1
      i32.const @buf
      local.get $n
      i32.const 8
      call $wasi_path_filestat_get
      if i32
        i32.const 0
      else
        i32.const 1
        i32.const 24
        i32.load8_u
        i32.const 3
        i32.eq
        i32.add
      end`,
  },
  // path opened from the program's folder: its fd, or minus WASI's error.
  "wasi.open": {
    params: [["path", "text"], ["oflags", "i32"], ["rights", "i64"], ["fdflags", "i32"]], result: "i32", locals: [["n", "i32"], ["e", "i32"]], uses: ["wasi.put", "wasi_path_open"],
    body: `
      local.get $path
      call $wasi.put
      local.set $n
      i32.const 3
      i32.const 1
      i32.const @buf
      local.get $n
      local.get $oflags
      local.get $rights
      i64.const 0
      local.get $fdflags
      i32.const 8
      call $wasi_path_open
      local.tee $e
      if i32
        i32.const 0
        local.get $e
        i32.sub
      else
        i32.const 8
        i32.load
      end`,
  },
  // Everything left on fd into the buffer: how many bytes; WASI's error at 16.
  "wasi.readAll": {
    params: [["fd", "i32"]], result: "i32", locals: [["got", "i32"], ["e", "i32"], ["r", "i32"]], uses: ["wasi.room", "wasi_fd_read"],
    body: `
      i32.const 16
      i32.const 0
      i32.store
      block void
        loop void
          local.get $got
          i32.const 65536
          i32.add
          call $wasi.room
          i32.const 0
          local.get $got
          i32.const @buf
          i32.add
          i32.store
          i32.const 4
          i32.const 65536
          i32.store
          local.get $fd
          i32.const 0
          i32.const 1
          i32.const 8
          call $wasi_fd_read
          local.tee $e
          if void
            i32.const 16
            local.get $e
            i32.store
            br 2
          end
          i32.const 8
          i32.load
          local.tee $r
          i32.eqz
          br_if 1
          local.get $got
          local.get $r
          i32.add
          local.set $got
          br 0
        end
      end
      local.get $got`,
  },
  "wasi.readFile": {
    params: [["path", "text"]], result: "text", partial: true, locals: [["fd", "i32"], ["n", "i32"], ["e", "i32"]], uses: ["wasi.kind", "wasi.open", "wasi.fail", "wasi.readAll", "wasi.take", "wasi_fd_close"],
    body: `
      ${open(0, RIGHT.READ | RIGHT.SEEK | RIGHT.FILESTAT, 0, "ref.null $bytes")}
      local.get $fd
      call $wasi.readAll
      local.set $n
      local.get $fd
      call $wasi_fd_close
      drop
      i32.const 16
      i32.load
      local.tee $e
      if void
        ref.null $bytes
        local.get $e
        local.get $path
        call $wasi.fail
        return
      end
      i32.const @buf
      local.get $n
      call $wasi.take
      i32.const 0`,
  },
  "wasi.readInput": {
    params: [], result: "text", partial: true, locals: [["n", "i32"], ["e", "i32"]], uses: ["wasi.readAll", "wasi.fail", "wasi.take"],
    body: `
      i32.const 0
      call $wasi.readAll
      local.set $n
      i32.const 16
      i32.load
      local.tee $e
      if void
        ref.null $bytes
        local.get $e
        ${lit("standard input")}
        call $wasi.fail
        return
      end
      i32.const @buf
      local.get $n
      call $wasi.take
      i32.const 0`,
  },
  // A byte at a time, so what's after the line stays for the next read.
  // None at the end of the input; a line's \r\n is its end, as Node's world has it.
  "wasi.readLine": {
    params: [], result: "option", partial: true, locals: [["got", "i32"], ["e", "i32"]], uses: ["wasi.room", "wasi.fail", "wasi.take", "wasi_fd_read", "TextOption.none", "TextOption.some"],
    body: `
      block void
        loop void
          local.get $got
          i32.const 1
          i32.add
          call $wasi.room
          i32.const 0
          local.get $got
          i32.const @buf
          i32.add
          i32.store
          i32.const 4
          i32.const 1
          i32.store
          i32.const 0
          i32.const 0
          i32.const 1
          i32.const 8
          call $wasi_fd_read
          local.tee $e
          if void
            ref.null $option
            local.get $e
            ${lit("standard input")}
            call $wasi.fail
            return
          end
          i32.const 8
          i32.load
          i32.eqz
          if void
            local.get $got
            i32.eqz
            if void
              call $TextOption.none
              i32.const 0
              return
            end
            br 2
          end
          local.get $got
          i32.const @buf
          i32.add
          i32.load8_u
          i32.const 10
          i32.eq
          br_if 1
          local.get $got
          i32.const 1
          i32.add
          local.set $got
          br 0
        end
      end
      local.get $got
      if void
        local.get $got
        i32.const 127
        i32.add
        i32.load8_u
        i32.const 13
        i32.eq
        if void
          local.get $got
          i32.const 1
          i32.sub
          local.set $got
        end
      end
      i32.const @buf
      local.get $got
      call $wasi.take
      call $TextOption.some
      i32.const 0`,
  },
  // A file to the platform's app (C311, L283): a WASI command has no way
  // out to one, so it fails with the reason (no such file first, as C's).
  "wasi.openOutside": {
    params: [["path", "text"]], result: "i32", locals: [], uses: ["wasi.kind", "wasi.fail", "text.concat"],
    body: `
      local.get $path
      call $wasi.kind
      i32.eqz
      if i32
        i32.const ${E.NOENT}
        local.get $path
        call $wasi.fail
      else
        ${lit("a WASI command can't open ")}
        local.get $path
        call $text.concat
        ${lit(" in another app: it has no way out to one")}
        call $text.concat
        global.set $reason
        i32.const 2
      end`,
  },
  "wasi.writeFile": {
    params: [["path", "text"], ["t", "text"]], result: "i32", locals: [["fd", "i32"], ["e", "i32"]], uses: ["wasi.kind", "wasi.open", "wasi.fail", "wasi.write", "wasi_fd_close"],
    body: `
      ${open(1 | 8, RIGHT.WRITE | RIGHT.SEEK, 0, "")}
      local.get $fd
      local.get $t
      call $wasi.write
      local.set $e
      local.get $fd
      call $wasi_fd_close
      drop
      local.get $e
      if void
        local.get $e
        local.get $path
        call $wasi.fail
        return
      end
      i32.const 0`,
  },
  "wasi.appendFile": {
    params: [["path", "text"], ["t", "text"]], result: "i32", locals: [["fd", "i32"], ["e", "i32"]], uses: ["wasi.kind", "wasi.open", "wasi.fail", "wasi.write", "wasi_fd_close"],
    body: `
      ${open(1, RIGHT.WRITE, 1, "")}
      local.get $fd
      local.get $t
      call $wasi.write
      local.set $e
      local.get $fd
      call $wasi_fd_close
      drop
      local.get $e
      if void
        local.get $e
        local.get $path
        call $wasi.fail
        return
      end
      i32.const 0`,
  },
  // A file's bytes as they are, and bytes written as a file (C291, as C's
  // world.readBytes): Bytes the module's record of a List Int (its type
  // given by wasm.ts as \$Bytes), its bytes beside the list on WASI (C345):
  // a file's are read into a $bytes, its list left to bytes.list.
  // A Bytes's list (C345), made from its bytes when first read: only its
  // shape here; wasm.ts writes it (bytesRt).
  "bytes.list": { params: [["b", "Bytes" as VT]], result: "list", list: "std.list<type.int<>>", locals: [], uses: [], native: true, body: "unreachable" },
  "wasi.readBytes": {
    params: [["path", "text"]], result: "Bytes" as VT, partial: true, list: "std.list<type.int<>>",
    locals: [["fd", "i32"], ["n", "i32"], ["e", "i32"], ["y", "raw"], ["i", "i32"]],
    uses: ["wasi.kind", "wasi.open", "wasi.fail", "wasi.readAll", "wasi_fd_close"],
    body: `
      ${open(0, RIGHT.READ | RIGHT.SEEK | RIGHT.FILESTAT, 0, "ref.null $Bytes")}
      local.get $fd
      call $wasi.readAll
      local.set $n
      local.get $fd
      call $wasi_fd_close
      drop
      i32.const 16
      i32.load
      local.tee $e
      if void
        ref.null $Bytes
        local.get $e
        local.get $path
        call $wasi.fail
        return
      end
      local.get $n
      array.new_default $bytes
      local.set $y
      ${loopTo("local.get $i\nlocal.get $n\ni32.ge_u", `
      local.get $y
      local.get $i
      local.get $i
      i32.const @buf
      i32.add
      i32.load8_u
      array.set $bytes
      local.get $i
      i32.const 1
      i32.add
      local.set $i`)}
      ref.null $list
      local.get $y
      struct.new $Bytes
      i32.const 0`,
  },
  // A bake's bytes (G16c, docs/design/targets/BAKING.md), as C and
  // compiled JavaScript read them: baked/<key>.bin in the folder the
  // command is given (preopened), behind its header (bake-header.ts:
  // TERSBAKE, version 1, the key's length and the key, the answer's
  // length), or none when there is no such file or its header doesn't
  // match, so the decoder computes the answer as written. Opt: the
  // module's Optional Bytes, wasm.ts gives it.
  "wasi.bakedBytes": {
    params: [["key", "text"]], result: "Opt" as VT, list: "std.list<type.int<>>",
    locals: [["p", "text"], ["fd", "i32"], ["n", "i32"], ["kn", "i32"], ["len", "i32"], ["i", "i32"], ["y", "raw"]],
    uses: ["text.concat", "text.size", "text.byte", "wasi.open", "wasi.readAll", "wasi_fd_close", "BytesOption.none", "BytesOption.some"],
    body: `
      ${lit("baked/")}
      local.get $key
      call $text.concat
      ${lit(".bin")}
      call $text.concat
      local.set $p
      local.get $p
      i32.const 0
      i64.const ${RIGHT.READ | RIGHT.SEEK | RIGHT.FILESTAT}
      i32.const 0
      call $wasi.open
      local.tee $fd
      i32.const 0
      i32.lt_s
      if void
        call $BytesOption.none
        return
      end
      local.get $fd
      call $wasi.readAll
      local.set $n
      local.get $fd
      call $wasi_fd_close
      drop
      local.get $key
      call $text.size
      local.set $kn
      block void
        i32.const 16
        i32.load
        br_if 0
        local.get $n
        local.get $kn
        i32.const 20
        i32.add
        i32.lt_u
        br_if 0
        i32.const @buf
        i64.load
        i64.const 4993156364991874388
        i64.ne
        br_if 0
        i32.const @buf
        i32.const 8
        i32.add
        i32.load
        i32.const 1
        i32.ne
        br_if 0
        i32.const @buf
        i32.const 12
        i32.add
        i32.load
        local.get $kn
        i32.ne
        br_if 0
        ${loopTo("local.get $i\nlocal.get $kn\ni32.ge_u", `
        local.get $i
        i32.const @buf
        i32.add
        i32.const 16
        i32.add
        i32.load8_u
        local.get $key
        local.get $i
        call $text.byte
        i32.ne
        br_if 2
        local.get $i
        i32.const 1
        i32.add
        local.set $i`)}
        local.get $kn
        i32.const @buf
        i32.add
        i32.const 16
        i32.add
        i32.load
        local.tee $len
        local.get $n
        local.get $kn
        i32.const 20
        i32.add
        i32.sub
        i32.ne
        br_if 0
        local.get $len
        array.new_default $bytes
        local.set $y
        i32.const 0
        local.set $i
        ${loopTo("local.get $i\nlocal.get $len\ni32.ge_u", `
        local.get $y
        local.get $i
        local.get $i
        local.get $kn
        i32.add
        i32.const @buf
        i32.add
        i32.const 20
        i32.add
        i32.load8_u
        array.set $bytes
        local.get $i
        i32.const 1
        i32.add
        local.set $i`)}
        ref.null $list
        local.get $y
        struct.new $Bytes
        call $BytesOption.some
        return
      end
      call $BytesOption.none`,
  },
  // A bake's words (G16c), as the C world reads them: so many bytes from a
  // position, little-endian, 0 outside the bytes (its Ints are i64s, as
  // every runtime function's are, below). A baked answer's bytes
  // are stored side by side; bytes made as a list are walked.
  "wasi.bakedWord": {
    params: [["b", "Bytes" as VT], ["p", "i64"], ["n", "i32"]], result: "i64", list: "std.list<type.int<>>",
    locals: [["y", "raw"], ["l", "list"], ["nil", "i32"], ["j", "i32"], ["q", "i64"], ["w", "i64"]],
    uses: ["bytes.list", "int.small", "IntList.nil", "IntList.case", "IntList.cons.head", "IntList.cons.tail"],
    body: `
      local.get $b
      struct.get $Bytes 1
      local.tee $y
      ref.is_null
      if void
        local.get $b
        call $bytes.list
        local.set $l
        call $IntList.nil
        call $IntList.case
        local.set $nil
        block void
        loop void
          local.get $l
          call $IntList.case
          local.get $nil
          i32.eq
          local.get $q
          local.get $p
          local.get $n
          i64.extend_i32_u
          i64.add
          i64.ge_s
          i32.or
          br_if 1
          local.get $q
          local.get $p
          i64.ge_s
          if void
            local.get $w
            local.get $l
            call $IntList.cons.head
            call $int.small
            i64.const 255
            i64.and
            local.get $q
            local.get $p
            i64.sub
            i64.const 8
            i64.mul
            i64.shl
            i64.or
            local.set $w
          end
          local.get $l
          call $IntList.cons.tail
          local.set $l
          local.get $q
          i64.const 1
          i64.add
          local.set $q
          br 0
        end
        end
        local.get $w
        return
      end
      block void
      loop void
        local.get $j
        local.get $n
        i32.ge_s
        br_if 1
        local.get $p
        local.get $j
        i64.extend_i32_u
        i64.add
        local.tee $q
        i64.const 0
        i64.ge_s
        local.get $q
        local.get $y
        array.len
        i64.extend_i32_u
        i64.lt_s
        i32.and
        if void
          local.get $w
          local.get $y
          local.get $q
          i32.wrap_i64
          array.get_u $bytes
          i64.extend_i32_u
          local.get $j
          i32.const 8
          i32.mul
          i64.extend_i32_u
          i64.shl
          i64.or
          local.set $w
        end
        local.get $j
        i32.const 1
        i32.add
        local.set $j
        br 0
      end
      end
      local.get $w`,
  },
  "wasi.bakedInt32": {
    params: [["b", "Bytes" as VT], ["p", "int"]], result: "int", locals: [], uses: ["wasi.bakedWord"],
    body: `
      local.get $b
      local.get $p
      i32.const 4
      call $wasi.bakedWord
      i32.wrap_i64
      i64.extend_i32_s`,
  },
  // Infinities and NaN, which a finite Float64 never is, read as 0, as
  // the prelude's readers read them.
  "wasi.bakedFloat32": {
    params: [["b", "Bytes" as VT], ["p", "int"]], result: "f64", locals: [["x", "f64"]], uses: ["wasi.bakedWord"],
    body: `
      local.get $b
      local.get $p
      i32.const 4
      call $wasi.bakedWord
      i32.wrap_i64
      f32.reinterpret_i32
      f64.promote_f32
      local.tee $x
      local.get $x
      f64.sub
      f64.const 0
      f64.eq
      if f64
        local.get $x
      else
        f64.const 0
      end`,
  },
  "wasi.bakedFloat64": {
    params: [["b", "Bytes" as VT], ["p", "int"]], result: "f64", locals: [["x", "f64"]], uses: ["wasi.bakedWord"],
    body: `
      local.get $b
      local.get $p
      i32.const 8
      call $wasi.bakedWord
      f64.reinterpret_i64
      local.tee $x
      local.get $x
      f64.sub
      f64.const 0
      f64.eq
      if f64
        local.get $x
      else
        f64.const 0
      end`,
  },
  // A file handed to the person and one they choose (L271a), as world.ts
  // on the command line: an offered file written in the folder the
  // command runs in, under its name alone ("file" when it has none); asking
  // for one fails, with no one there to choose.
  "wasi.offerFile": {
    params: [["name", "text"], ["b", "Bytes" as VT]], result: "i32", list: "std.list<type.int<>>",
    locals: [["end", "i32"], ["start", "i32"], ["i", "i32"], ["t", "text"]],
    uses: ["text.size", "text.byte", "text.new", "text.put", "wasi.writeBytes"],
    body: `
      local.get $name
      call $text.size
      local.set $end
      block void
        loop void
          local.get $end
          i32.eqz
          br_if 1
          local.get $name
          local.get $end
          i32.const 1
          i32.sub
          call $text.byte
          i32.const 47
          i32.ne
          br_if 1
          local.get $end
          i32.const 1
          i32.sub
          local.set $end
          br 0
        end
      end
      local.get $end
      local.set $start
      block void
        loop void
          local.get $start
          i32.eqz
          br_if 1
          local.get $name
          local.get $start
          i32.const 1
          i32.sub
          call $text.byte
          i32.const 47
          i32.eq
          br_if 1
          local.get $start
          i32.const 1
          i32.sub
          local.set $start
          br 0
        end
      end
      local.get $end
      local.get $start
      i32.eq
      if text
        ${lit("file")}
      else
        local.get $end
        local.get $start
        i32.sub
        call $text.new
        local.set $t
        block void
          loop void
            local.get $start
            local.get $i
            i32.add
            local.get $end
            i32.ge_u
            br_if 1
            local.get $t
            local.get $i
            local.get $name
            local.get $start
            local.get $i
            i32.add
            call $text.byte
            call $text.put
            drop
            local.get $i
            i32.const 1
            i32.add
            local.set $i
            br 0
          end
        end
        local.get $t
      end
      local.get $b
      call $wasi.writeBytes`,
  },
  // Asking for a permission (L236): on the command line the person who
  // ran the program has granted what it does already, as C's (c-rt.ts
  // world.askPermission with no asker) and compiled JS's answer: yes.
  "wasi.askPermission": { params: [["what", "text"]], result: "i32", locals: [], uses: [], body: "i32.const 1" },
  "wasi.askForFile": {
    params: [["kinds", "text"]], result: "Bytes" as VT, partial: true, list: "std.list<type.int<>>", locals: [], uses: [],
    body: `
      ref.null $Bytes
      ${lit("there's no one to choose a file on the command line: read one with read bytes")}
      global.set $reason
      i32.const 2`,
  },
  "wasi.writeBytes": {
    params: [["path", "text"], ["b", "Bytes" as VT]], result: "i32", list: "std.list<type.int<>>",
    locals: [["fd", "i32"], ["e", "i32"], ["n", "i32"], ["nil", "i32"], ["l", "list"], ["p", "i32"], ["w", "i32"]],
    uses: ["wasi.kind", "wasi.open", "wasi.fail", "wasi.room", "wasi_fd_write", "wasi_fd_close", "int.small", "IntList.nil", "IntList.case", "IntList.cons.head", "IntList.cons.tail", "bytes.list"],
    body: `
      ${open(1 | 8, RIGHT.WRITE | RIGHT.SEEK, 0, "")}
      call $IntList.nil
      call $IntList.case
      local.set $nil
      local.get $b
      call $bytes.list
      local.set $l
      ${loopTo("local.get $l\ncall $IntList.case\nlocal.get $nil\ni32.eq", `
      local.get $n
      i32.const 1
      i32.add
      call $wasi.room
      i32.const @buf
      local.get $n
      i32.add
      local.get $l
      call $IntList.cons.head
      call $int.small
      i32.wrap_i64
      i32.store8
      local.get $n
      i32.const 1
      i32.add
      local.set $n
      local.get $l
      call $IntList.cons.tail
      local.set $l`)}
      i32.const @buf
      local.set $p
      ${loopTo("local.get $n\ni32.eqz", `
      i32.const 0
      local.get $p
      i32.store
      i32.const 4
      local.get $n
      i32.store
      local.get $fd
      i32.const 0
      i32.const 1
      i32.const 8
      call $wasi_fd_write
      local.tee $e
      if void
        local.get $fd
        call $wasi_fd_close
        drop
        local.get $e
        local.get $path
        call $wasi.fail
        return
      end
      i32.const 8
      i32.load
      local.set $w
      local.get $p
      local.get $w
      i32.add
      local.set $p
      local.get $n
      local.get $w
      i32.sub
      local.set $n`)}
      local.get $fd
      call $wasi_fd_close
      drop
      i32.const 0`,
  },
  // A file's kind, size and time last changed (C310, as world.ts answers
  // file info): path_filestat_get not following a link, so a link is a
  // link. Its File info, Instant and File kind given by wasm.ts as $Info,
  // $Instant and $Kind, its size an Int (wasm.ts drops int.of where the
  // field is an i64). Modified in ms first, then seconds, as Node's mtimeMs.
  "wasi.fileInfo": {
    params: [["path", "text"]], result: "Info" as VT, partial: true,
    locals: [["n", "i32"], ["e", "i32"], ["ft", "i32"], ["ns", "i64"]],
    uses: ["wasi.put", "wasi.fail", "wasi_path_filestat_get", "int.of"],
    body: `
      local.get $path
      call $wasi.put
      local.set $n
      i32.const 3
      i32.const 0
      i32.const @buf
      local.get $n
      i32.const 8
      call $wasi_path_filestat_get
      local.tee $e
      if void
        ref.null $Info
        local.get $e
        local.get $path
        call $wasi.fail
        return
      end
      i32.const 24
      i32.load8_u
      local.set $ft
      local.get $ft
      i32.const 4
      i32.eq
      if i32
        i32.const 0
      else
        local.get $ft
        i32.const 3
        i32.eq
        if i32
          i32.const 1
        else
          i32.const 2
          i32.const 3
          local.get $ft
          i32.const 7
          i32.eq
          select
        end
      end
      local.set $ft
      block Kind
        local.get $ft
        i32.eqz
        if void
          i32.const 0
          struct.new $Kind.c0
          br 1
        end
        local.get $ft
        i32.const 1
        i32.eq
        if void
          i32.const 1
          struct.new $Kind.c1
          br 1
        end
        local.get $ft
        i32.const 2
        i32.eq
        if void
          i32.const 2
          struct.new $Kind.c2
          br 1
        end
        i32.const 3
        struct.new $Kind.c3
      end
      i32.const 40
      i64.load
      call $int.of
      i32.const 56
      i64.load
      local.tee $ns
      i64.const 1000000000
      i64.div_u
      f64.convert_i64_u
      f64.const 1000
      f64.mul
      local.get $ns
      i64.const 1000000000
      i64.rem_u
      f64.convert_i64_u
      f64.const 1000000
      f64.div
      f64.add
      f64.const 1000
      f64.div
      struct.new $Instant
      struct.new $Info
      i32.const 0`,
  },
  "wasi.fileExists": {
    params: [["path", "text"]], result: "i32", locals: [["n", "i32"]], uses: ["wasi.put", "wasi_path_filestat_get"],
    body: `
      local.get $path
      call $wasi.put
      local.set $n
      i32.const 3
      i32.const 1
      i32.const @buf
      local.get $n
      i32.const 8
      call $wasi_path_filestat_get
      i32.eqz`,
  },
  // Which of the bytes at a (an of them) and at b comes first: -1, 0 or 1.
  "wasi.compare": {
    params: [["a", "i32"], ["an", "i32"], ["b", "i32"], ["bn", "i32"]], result: "i32", locals: [["i", "i32"], ["x", "i32"], ["y", "i32"]], uses: [],
    body: `
      block void
        loop void
          local.get $i
          local.get $an
          i32.ge_u
          local.get $i
          local.get $bn
          i32.ge_u
          i32.or
          br_if 1
          local.get $a
          local.get $i
          i32.add
          i32.load8_u
          local.set $x
          local.get $b
          local.get $i
          i32.add
          i32.load8_u
          local.set $y
          local.get $x
          local.get $y
          i32.ne
          if void
            i32.const 1
            i32.const -1
            local.get $x
            local.get $y
            i32.gt_u
            select
            return
          end
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          br 0
        end
      end
      local.get $an
      local.get $bn
      i32.gt_u
      local.get $an
      local.get $bn
      i32.lt_u
      i32.sub`,
  },
  // A folder's names but . and .., sorted (as Node's world sorts them,
  // which for UTF-8 is byte order). WASI gives them in no order: the list
  // is built from its end, each time the greatest name before the last one taken.
  "wasi.listFolder": {
    params: [["path", "text"]], result: "list", partial: true,
    locals: [["fd", "i32"], ["e", "i32"], ["size", "i32"], ["used", "i32"], ["p", "i32"], ["n", "i32"], ["best", "i32"], ["bn", "i32"], ["last", "i32"], ["ln", "i32"], ["l", "list"]],
    uses: ["wasi.kind", "wasi.open", "wasi.fail", "wasi.room", "wasi.compare", "wasi.take", "wasi_fd_readdir", "wasi_fd_close", "TextList.nil", "TextList.cons"],
    body: `
      ${open(2, RIGHT.READDIR, 0, "ref.null $list")}
      i32.const 4096
      local.set $size
      block void
        loop void
          local.get $size
          call $wasi.room
          local.get $fd
          i32.const @buf
          local.get $size
          i64.const 0
          i32.const 8
          call $wasi_fd_readdir
          local.tee $e
          if void
            local.get $fd
            call $wasi_fd_close
            drop
            ref.null $list
            local.get $e
            local.get $path
            call $wasi.fail
            return
          end
          i32.const 8
          i32.load
          local.tee $used
          local.get $size
          i32.lt_u
          br_if 1
          local.get $size
          i32.const 2
          i32.mul
          local.set $size
          br 0
        end
      end
      local.get $fd
      call $wasi_fd_close
      drop
      call $TextList.nil
      local.set $l
      i32.const -1
      local.set $last
      block void
        loop void
          i32.const -1
          local.set $best
          i32.const 0
          local.set $p
          block void
            loop void
              local.get $p
              i32.const 24
              i32.add
              local.get $used
              i32.gt_u
              br_if 1
              local.get $p
              i32.const @buf+16
              i32.add
              i32.load
              local.set $n
              ;; skip . and ..
              local.get $p
              i32.const @buf+24
              i32.add
              i32.load8_u
              i32.const 46
              i32.eq
              local.get $n
              i32.const 1
              i32.eq
              local.get $n
              i32.const 2
              i32.eq
              local.get $p
              i32.const @buf+25
              i32.add
              i32.load8_u
              i32.const 46
              i32.eq
              i32.and
              i32.or
              i32.and
              i32.eqz
              if void
                ;; before the last taken, and after the best so far
                local.get $last
                i32.const 0
                i32.lt_s
                if i32
                  i32.const 1
                else
                  local.get $p
                  i32.const @buf+24
                  i32.add
                  local.get $n
                  local.get $last
                  i32.const @buf+24
                  i32.add
                  local.get $ln
                  call $wasi.compare
                  i32.const 0
                  i32.lt_s
                end
                if void
                  local.get $best
                  i32.const 0
                  i32.lt_s
                  if i32
                    i32.const 1
                  else
                    local.get $p
                    i32.const @buf+24
                    i32.add
                    local.get $n
                    local.get $best
                    i32.const @buf+24
                    i32.add
                    local.get $bn
                    call $wasi.compare
                    i32.const 0
                    i32.gt_s
                  end
                  if void
                    local.get $p
                    local.set $best
                    local.get $n
                    local.set $bn
                  end
                end
              end
              local.get $p
              i32.const 24
              i32.add
              local.get $n
              i32.add
              local.set $p
              br 0
            end
          end
          local.get $best
          i32.const 0
          i32.lt_s
          br_if 1
          local.get $best
          i32.const @buf+24
          i32.add
          local.get $bn
          call $wasi.take
          local.get $l
          call $TextList.cons
          local.set $l
          local.get $best
          local.set $last
          local.get $bn
          local.set $ln
          br 0
        end
      end
      local.get $l
      i32.const 0`,
  },
  // An environment variable (L253): the value after "name=" among the
  // ones the host gives, or none.
  "wasi.environmentVariable": {
    params: [["name", "text"]], result: "option", locals: [["count", "i32"], ["i", "i32"], ["p", "i32"], ["n", "i32"], ["j", "i32"], ["ok", "i32"], ["len", "i32"]], uses: ["wasi.room", "wasi.take", "wasi_environ_sizes_get", "wasi_environ_get", "TextOption.none", "TextOption.some"],
    body: `
      i32.const 0
      i32.const 4
      call $wasi_environ_sizes_get
      drop
      i32.const 0
      i32.load
      local.tee $count
      i32.const 4
      i32.mul
      i32.const 4
      i32.load
      i32.add
      call $wasi.room
      i32.const @buf
      i32.const @buf
      local.get $count
      i32.const 4
      i32.mul
      i32.add
      call $wasi_environ_get
      drop
      local.get $name
      array.len
      local.set $n
      ${loopTo("local.get $i\nlocal.get $count\ni32.ge_u", `
      local.get $i
      i32.const 4
      i32.mul
      i32.const @buf
      i32.add
      i32.load
      local.set $p
      i32.const 1
      local.set $ok
      i32.const 0
      local.set $j
      ${loopTo("local.get $j\nlocal.get $n\ni32.ge_u\nlocal.get $ok\ni32.eqz\ni32.or", `
      local.get $p
      local.get $j
      i32.add
      i32.load8_u
      local.get $name
      local.get $j
      array.get_u $bytes
      i32.ne
      if void
        i32.const 0
        local.set $ok
      end
      local.get $j
      i32.const 1
      i32.add
      local.set $j`)}
      local.get $ok
      if void
        local.get $p
        local.get $n
        i32.add
        i32.load8_u
        i32.const 61
        i32.eq
        if void
          local.get $p
          local.get $n
          i32.add
          i32.const 1
          i32.add
          local.set $p
          i32.const 0
          local.set $len
          ${loopTo("local.get $p\nlocal.get $len\ni32.add\ni32.load8_u\ni32.eqz", `
          local.get $len
          i32.const 1
          i32.add
          local.set $len`)}
          local.get $p
          local.get $len
          call $wasi.take
          call $TextOption.some
          return
        end
      end
      local.get $i
      i32.const 1
      i32.add
      local.set $i`)}
      call $TextOption.none`,
  },
  // An environment variable's value, empty when there is none (my time
  // zone and my locale read theirs as C's do).
  "wasi.env": {
    params: [["name", "text"]], result: "text", locals: [["count", "i32"], ["i", "i32"], ["p", "i32"], ["n", "i32"], ["j", "i32"], ["ok", "i32"], ["len", "i32"]], uses: ["wasi.room", "wasi.take", "wasi_environ_sizes_get", "wasi_environ_get"], list: "std.list<type.int<>>",
    body: `
      i32.const 0
      i32.const 4
      call $wasi_environ_sizes_get
      drop
      i32.const 0
      i32.load
      local.tee $count
      i32.const 4
      i32.mul
      i32.const 4
      i32.load
      i32.add
      call $wasi.room
      i32.const @buf
      i32.const @buf
      local.get $count
      i32.const 4
      i32.mul
      i32.add
      call $wasi_environ_get
      drop
      local.get $name
      array.len
      local.set $n
      ${loopTo("local.get $i\nlocal.get $count\ni32.ge_u", `
      local.get $i
      i32.const 4
      i32.mul
      i32.const @buf
      i32.add
      i32.load
      local.set $p
      i32.const 1
      local.set $ok
      i32.const 0
      local.set $j
      ${loopTo("local.get $j\nlocal.get $n\ni32.ge_u\nlocal.get $ok\ni32.eqz\ni32.or", `
      local.get $p
      local.get $j
      i32.add
      i32.load8_u
      local.get $name
      local.get $j
      array.get_u $bytes
      i32.ne
      if void
        i32.const 0
        local.set $ok
      end
      local.get $j
      i32.const 1
      i32.add
      local.set $j`)}
      local.get $ok
      if void
        local.get $p
        local.get $n
        i32.add
        i32.load8_u
        i32.const 61
        i32.eq
        if void
          local.get $p
          local.get $n
          i32.add
          i32.const 1
          i32.add
          local.set $p
          i32.const 0
          local.set $len
          ${loopTo("local.get $p\nlocal.get $len\ni32.add\ni32.load8_u\ni32.eqz", `
          local.get $len
          i32.const 1
          i32.add
          local.set $len`)}
          local.get $p
          local.get $len
          call $wasi.take
          return
        end
      end
      local.get $i
      i32.const 1
      i32.add
      local.set $i`)}
      ${lit("")}`,
  },

  // The person's time zone (C315), as C's world.myTimeZone on Linux: TZ
  // without a leading ":", what follows "zoneinfo/" in it, none for a
  // path elsewhere; UTC's other names and none are UTC. A WASI host gives
  // no /etc/localtime, so TZ alone.
  "wasi.myTimeZone": {
    params: [], result: "text", list: "std.list<type.int<>>", locals: [["t", "text"], ["n", "i32"], ["s", "i32"], ["i", "i32"], ["u", "text"]], uses: ["wasi.env", "text.size", "text.byte", "text.new", "text.put", "text.equal"],
    body: `
      ${lit("TZ")}
      call $wasi.env
      local.tee $t
      call $text.size
      local.set $n
      local.get $n
      if void
        local.get $t
        i32.const 0
        call $text.byte
        i32.const 58
        i32.eq
        local.set $s
      end
      local.get $s
      local.set $i
      ${loopTo("local.get $i\ni32.const 9\ni32.add\nlocal.get $n\ni32.gt_u", `
      ${[..."zoneinfo/"].map((c, j) => `local.get $t
local.get $i
i32.const ${j}
i32.add
call $text.byte
i32.const ${c.charCodeAt(0)}
i32.eq`).join("\n") + "\ni32.and".repeat(8)}
      if void
        local.get $i
        i32.const 9
        i32.add
        local.set $s
        local.get $n
        local.set $i
      end
      local.get $i
      i32.const 1
      i32.add
      local.set $i`)}
      local.get $s
      local.get $n
      i32.lt_u
      if void
        local.get $t
        local.get $s
        call $text.byte
        i32.const 47
        i32.eq
        if void
          local.get $n
          local.set $s
        end
      end
      local.get $n
      local.get $s
      i32.sub
      call $text.new
      local.set $u
      i32.const 0
      local.set $i
      ${loopTo("local.get $s\nlocal.get $i\ni32.add\nlocal.get $n\ni32.ge_u", `
      local.get $u
      local.get $i
      local.get $t
      local.get $s
      local.get $i
      i32.add
      call $text.byte
      call $text.put
      drop
      local.get $i
      i32.const 1
      i32.add
      local.set $i`)}
      local.get $u
      call $text.size
      i32.eqz
      ${["Etc/UTC", "Etc/UCT", "Etc/GMT", "Etc/GMT0", "Etc/GMT+0", "Etc/GMT-0", "Etc/Universal", "Etc/Zulu", "Etc/Greenwich", "GMT", "GMT0", "GMT+0", "GMT-0", "UCT", "Universal", "Zulu", "Greenwich"].map((z) => `local.get $u\n${lit(z)}\ncall $text.equal\ni32.or`).join("\n")}
      if text
        ${lit("UTC")}
      else
        local.get $u
      end`,
  },
  // The person's locale (C315), as C's world.myLocale on Linux: LC_ALL,
  // then LC_MESSAGES, then LANG, up to its "." or "@", "_" as "-"; C,
  // POSIX and none are en-US. wasm.ts makes the Locale of it.
  "wasi.myLocale": {
    params: [], result: "text", list: "std.list<type.int<>>", locals: [["t", "text"], ["n", "i32"], ["c", "i32"], ["b", "i32"], ["u", "text"]], uses: ["wasi.env", "text.size", "text.byte", "text.new", "text.put", "text.equal"],
    body: `
      ${lit("LC_ALL")}
      call $wasi.env
      local.tee $t
      call $text.size
      i32.eqz
      if void
        ${lit("LC_MESSAGES")}
        call $wasi.env
        local.set $t
      end
      local.get $t
      call $text.size
      i32.eqz
      if void
        ${lit("LANG")}
        call $wasi.env
        local.set $t
      end
      ${loopTo("local.get $n\nlocal.get $t\ncall $text.size\ni32.ge_u", `
      local.get $t
      local.get $n
      call $text.byte
      local.tee $c
      i32.const 46
      i32.eq
      local.get $c
      i32.const 64
      i32.eq
      i32.or
      br_if 1
      local.get $n
      i32.const 1
      i32.add
      local.set $n`)}
      local.get $n
      call $text.new
      local.set $u
      i32.const 0
      local.set $c
      ${loopTo("local.get $c\nlocal.get $n\ni32.ge_u", `
      local.get $u
      local.get $c
      local.get $t
      local.get $c
      call $text.byte
      local.tee $b
      i32.const 95
      i32.eq
      if i32
        i32.const 45
      else
        local.get $b
      end
      call $text.put
      drop
      local.get $c
      i32.const 1
      i32.add
      local.set $c`)}
      local.get $u
      call $text.size
      i32.eqz
      local.get $u
      ${lit("C")}
      call $text.equal
      i32.or
      local.get $u
      ${lit("POSIX")}
      call $text.equal
      i32.or
      if text
        ${lit("en-US")}
      else
        local.get $u
      end`,
  },
  // The program's arguments after its own name, as a List Text.
  "wasi.args": {
    params: [], result: "list", locals: [["argc", "i32"], ["i", "i32"], ["p", "i32"], ["n", "i32"], ["l", "list"]], uses: ["wasi.room", "wasi.take", "wasi_args_sizes_get", "wasi_args_get", "TextList.nil", "TextList.cons"],
    body: `
      i32.const 0
      i32.const 4
      call $wasi_args_sizes_get
      drop
      i32.const 0
      i32.load
      local.tee $argc
      i32.const 4
      i32.mul
      i32.const 4
      i32.load
      i32.add
      call $wasi.room
      i32.const @buf
      i32.const @buf
      local.get $argc
      i32.const 4
      i32.mul
      i32.add
      call $wasi_args_get
      drop
      call $TextList.nil
      local.set $l
      local.get $argc
      local.set $i
      ${loopTo("local.get $i\ni32.const 1\ni32.le_u", `
      local.get $i
      i32.const 1
      i32.sub
      local.tee $i
      i32.const 4
      i32.mul
      i32.const @buf
      i32.add
      i32.load
      local.set $p
      i32.const 0
      local.set $n
      ${loopTo("local.get $p\nlocal.get $n\ni32.add\ni32.load8_u\ni32.eqz", `
      local.get $n
      i32.const 1
      i32.add
      local.set $n`)}
      local.get $p
      local.get $n
      call $wasi.take
      local.get $l
      call $TextList.cons
      local.set $l`)}
      local.get $l`,
  },
};
